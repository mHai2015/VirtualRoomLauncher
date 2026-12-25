"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { Library } = require("../app/library.cjs");
const { publish, keygen } = require("../tools/publish.cjs");
const trust = require("../runtime.cjs");

function project(t, files = 3) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "vr-private-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const key = path.join(base, "key.pem");
  const pub = path.join(base, "publisher.pem");
  keygen({ private: key, public: pub });
  const accountServer = "https://accounts.example.org";
  const objectOrigin = "https://objects.example.org";
  const config = { accountServer, platform: "windows", channel: "development", publicKey: fs.readFileSync(pub),
    source: "legacy", launcherSource: null, gameDelivery: { environment: "development", objectOrigin } };
  const context = { base, config, trust, root: path.join(base, "library"), application: { build: 3 } };
  const source = path.join(base, "game");
  const out = path.join(base, "feed");
  fs.mkdirSync(source);
  for (let i = 1; i < files; i++) fs.writeFileSync(path.join(source, "data" + i), "sample-" + i);
  const rights = { install: true, play: true, update: true, repair: true };
  const row = { productId: "mygame", title: "Demo", approvedBuild: 1, rights };
  const api = { items: [row], claimable: [], delivery: { environment: "development" } };
  for (const build of [1, 2, 3]) {
    fs.writeFileSync(path.join(source, "game"), "build" + build);
    publish({ key, source, out, id: row.productId, title: row.title, platform: config.platform, channel: config.channel,
      build, version: String(build), entry: "game" });
  }
  api.delivery.catalog = trust.read(path.join(out, "catalog.json"));
  const batches = [];
  const opens = [];
  const reads = [];
  const lib = new Library(context);
  lib.account.session = { accountId: "player", access_token: "example", expires: Date.now() + 600000 };
  const hooks = {};
  const ticket = crypto.randomBytes(16).toString("hex");
  function object(sha256, manifest = false) {
    const key = manifest ? "manifests/" + sha256 + ".json" : "chunks/" + sha256;
    const url = objectOrigin + "/games/" + key + "?X-Amz-Signature=" + ticket;
    return { url: hooks.url?.(url) || url, sha256, size: fs.statSync(path.join(out, key)).size };
  }
  lib.account.request = async (route, options) => {
    if (route.startsWith("/v1/launcher/library?")) return structuredClone(api);
    const body = JSON.parse(options.body);
    if (route === "/v1/launcher/downloads") {
      opens.push(body);
      const match = api.delivery.catalog.payload.games[0].releases.find(release => release.build === body.build);
      return { id: ticket, build: body.build, manifest: object(match.sha256, true) };
    }
    assert.equal(route, "/v1/launcher/downloads/" + ticket + "/objects");
    batches.push(body.hashes);
    hooks.batch?.();
    return { objects: body.hashes.map(hash => object(hash)) };
  };
  t.mock.method(global, "fetch", async (url, options) => {
    reads.push({ url, options });
    const key = new URL(url).pathname.split("/").slice(-2).join("/");
    const data = fs.readFileSync(path.join(out, key));
    return (await hooks.read?.(key, data)) || new Response(data);
  });
  async function run(action) {
    await lib.action(action, row.productId);
    await lib.task;
  }
  return { context, row, api, batches, opens, reads, lib, hooks, ticket, run };
}

test("private install picks the exact approval, batches 32 missing objects and reuses verified files", async t => {
  const { context, row, batches, opens, reads, lib, ticket, run } = project(t, 35);
  row.approvedBuild = 2;
  await lib.initialize();
  assert.equal(lib.state().games[0].latest, "2");
  assert.ok(lib.state().launcher.disabled);
  await run("install");
  assert.equal(lib.error, "");
  assert.deepEqual(opens, [{ productId: "mygame", operation: "install", os: "windows",
    arch: process.arch, channel: "development", environment: "development", build: 2 }]);
  assert.deepEqual(batches.map(b => b.length), [32, 3]);
  for (const { options } of reads) {
    assert.equal(options.headers, undefined);
    assert.equal(options.redirect, "error");
    assert.equal(options.credentials, "omit");
  }
  const receipt = fs.readFileSync(lib.file("mygame", "active.json"), "utf8");
  assert.ok(!receipt.includes(ticket) && !JSON.stringify(lib.state()).includes(ticket));
  assert.equal(new Library(context).installed.get("mygame").release.build, 2);
  row.approvedBuild = 3;
  await lib.check(false);
  await run("update");
  assert.equal(lib.installed.get("mygame").release.build, 3);
  assert.deepEqual(batches.map(b => b.length), [32, 3, 1]);
  await run("repair");
  assert.equal(opens.at(-1).operation, "repair");
  assert.equal(batches.length, 3);
});

test("expired session and signed URL renew, corruption never replaces a verified version", async t => {
  const { lib, row, hooks, opens, run, batches } = project(t);
  await lib.initialize();
  hooks.batch = () => {
    delete hooks.batch;
    throw Object.assign(new Error("expired"), { status: 410 });
  };
  let chunks = 0;
  hooks.read = key => {
    if (key.startsWith("chunks/") && ++chunks === 2) return new Response(null, { status: 403 });
  };
  await run("install");
  assert.equal(opens.length, 2);
  assert.deepEqual(batches.map(group => group.length), [3, 3, 2]);
  assert.equal(lib.installed.get("mygame").release.build, 1);
  const receipt = fs.readFileSync(lib.file("mygame", "active.json"), "utf8");
  row.approvedBuild = 2;
  await lib.check(false);
  hooks.read = (key, data) => key.startsWith("chunks/") ? new Response(Buffer.alloc(data.length)) : null;
  await run("update");
  assert.match(lib.error, /verification failed/);
  assert.equal(fs.readFileSync(lib.file("mygame", "active.json"), "utf8"), receipt);
  assert.equal(lib.installed.get("mygame").release.build, 1);
});

test("private mode fails closed on a missing policy, wrong environment or untrusted signed catalog", async t => {
  const { context, lib, api, reads } = project(t);
  const delivery = api.delivery;
  for (const value of [undefined, { ...delivery, environment: "production" },
    { ...delivery, catalog: { ...delivery.catalog, signature: "invalid" } }]) {
    api.delivery = value;
    await lib.refresh();
    assert.equal(lib.account.offline, true);
    await assert.rejects(lib.action("install", "mygame"));
    assert.equal(reads.length, 0);
  }
  delete context.config.gameDelivery;
  delete context.config.launcherSource;
  const legacy = new Library(context);
  legacy.account.session = lib.account.session;
  legacy.account.request = async () => ({ ...api, delivery });
  await legacy.account.sync();
  assert.equal(legacy.account.error, "delivery_configuration");
});

test("signed URL cannot change host, key or credentials and errors contain no download secrets", async t => {
  const { lib, hooks, run, reads, ticket } = project(t);
  await lib.initialize();
  for (const rewrite of [url => url.replace("objects.", "other."), url => url.replace("https:", "http:"),
    url => url.replace("https://", "https://test@"), url => url.replace("manifests/", "bad/"),
    url => url.replace("games/", "games/../games/"), url => url + "#private"]) {
    hooks.url = rewrite;
    await run("install");
    assert.equal(lib.error, "delivery_invalid");
    assert.equal(reads.length, 0);
  }
  hooks.url = url => url.replace("/games/", "/v1/launcher/objects/" + ticket + "/").split("?")[0];
  await run("install");
  assert.equal(lib.installed.get("mygame").release.build, 1);
  assert.ok(!JSON.stringify(lib.state()).includes(ticket));
});

test("a policy change or sign-out mid-transfer cannot activate or auto-launch the new build", async t => {
  const { lib, row, hooks, run } = project(t);
  await lib.initialize();
  await run("install");
  row.approvedBuild = 2;
  await lib.check(false);
  hooks.read = key => { if (key.startsWith("chunks/")) row.approvedBuild = 3; };
  await run("update");
  assert.equal(lib.error, "release_changed");
  assert.equal(lib.installed.get("mygame").release.build, 1);
  let launched = false;
  lib.launch = async () => { launched = true; };
  lib.account.form = async () => ({});
  hooks.read = async key => {
    if (key.startsWith("chunks/")) await lib.action("signOut");
  };
  await run("play");
  assert.equal(lib.installed.get("mygame").release.build, 1);
  assert.equal(lib.state().games.length, 0);
  assert.equal(launched, false);
});

test("launcher updates use a signed public launcher-only feed without an account", async t => {
  const { context, api } = project(t);
  const source = path.join(context.base, "payload");
  fs.mkdirSync(path.join(source, "app"), { recursive: true });
  fs.mkdirSync(path.join(source, "ui"));
  fs.writeFileSync(path.join(source, "app", "main.cjs"), "fixture");
  fs.writeFileSync(path.join(source, "ui", "index.html"), "test");
  publish({ source, key: path.join(context.base, "key.pem"), out: path.join(context.base, "public"),
    id: "launcher", title: "Launcher", platform: "windows", channel: "development",
    build: 4, version: "1.3.0", entry: "app/main.cjs" });
  context.config.launcherSource = "public";
  const lib = new Library(context);
  await lib.check(false);
  assert.ok(lib.state().launcher.updateAvailable);
  assert.ok(!lib.account.session);
  assert.deepEqual(lib.state().games, []);
  assert.throws(() => lib.setCatalog(api.delivery.catalog), /delivery_configuration/);
  assert.equal(lib.game("mygame"), undefined);
});

test("429 backs off for a short wait and leaves long cooldowns to the user", async t => {
  const { lib, hooks, run, batches } = project(t);
  await lib.initialize();
  hooks.batch = () => {
    delete hooks.batch;
    throw Object.assign(new Error("rate_limited"), { status: 429, retryAfter: "0" });
  };
  await run("install");
  assert.equal(batches.length, 2);
  assert.equal(lib.installed.get("mygame").release.build, 1);
  hooks.read = () => new Response(null, { status: 429, headers: { "Retry-After": "120" } });
  await run("repair");
  assert.equal(lib.error, "rate_limited");
  assert.equal(lib.installed.get("mygame").release.build, 1);
});
