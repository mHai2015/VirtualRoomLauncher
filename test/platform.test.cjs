"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { accountOrigin, browserLogin } = require("../app/browser-login.cjs");
const { PlatformClient, parseLibrary } = require("../app/platform-client.cjs");
const { Library } = require("../app/library.cjs");
const { publish, keygen } = require("../tools/publish.cjs");
const trust = require("../runtime.cjs");

const allow = { install: true, play: true, update: true, repair: true };
const owned = { title: "Sample", productId: "sample", rights: allow };
const token = () => crypto.randomBytes(32).toString("base64url");
const grant = () => ({ access_token: token(), refresh_token: token(), username: "player",
  accountId: "test-player", expires_in: 600 });

function project(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "vrl-account-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const key = path.join(base, "signing.pem");
  const pub = path.join(base, "publisher.pem");
  keygen({ private: key, public: pub });
  const config = { accountServer: "https://accounts.example.org", source: "feed", platform: "windows",
    publicKey: fs.readFileSync(pub), channel: "development", build: 2, version: "1.1.0" };
  const context = { base, root: path.join(base, "library"), trust, config, application: { build: 2 } };
  function release(id, build, isBase = false) {
    const source = path.join(base, id);
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, "game"), String(build));
    publish({ key, source, out: path.join(base, "feed"), id, entry: "game", title: id,
      version: "1.0." + build, build, platform: config.platform, channel: config.channel, base: isBase });
  }
  return { context, release };
}

test("only fixed service origins and strict product IDs are accepted", () => {
  for (const bad of ["file:///login", "http://example.org", "https://example.org/redirect", "https://x@y",
    "https://a.test?state=1", "http://127.0.0.1.evil.test"]) assert.throws(() => accountOrigin(bad));
  assert.equal(accountOrigin("http://127.0.0.1:8765/"), "http://127.0.0.1:8765");
  for (const productId of ["launcher", "../../config", "MyGame"]) {
    assert.throws(() => parseLibrary({ items: [{ ...owned, productId }], claimable: [] }));
  }
  assert.throws(() => parseLibrary({ items: [owned], claimable: [owned] }));
  assert.equal(parseLibrary({ items: [{...owned, rights: {play: "true"}}], claimable: [] })
    .items.get("sample").rights.play, false);
});

test("browser callback ignores an incorrect state and binds the PKCE verifier to this attempt", async () => {
  let query;
  const code = token();
  const reply = await browserLogin({
    origin: "https://accounts.example.org", lang: "en", screen: "login", signal: AbortSignal.timeout(5000),
    open: async url => {
      query = new URL(url).searchParams;
      const callback = query.get("redirect_uri") + "?code=" + code + "&state=";
      assert.equal((await fetch(callback + "wrong")).status, 400);
      assert.equal((await fetch(callback + query.get("state"))).status, 200);
    }
  });
  assert.equal(reply.code, code);
  assert.equal(query.get("code_challenge"), crypto.createHash("sha256").update(reply.code_verifier).digest("base64url"));
});

test("only OS-encrypted refresh credentials survive, with a single rotation on concurrent expiry", async t => {
  const { context } = project(t);
  let saved;
  const cipher = crypto.randomBytes(64);
  context.electron = { safeStorage: {
    isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => "gnome_libsecret",
    encryptStringAsync: async value => { saved = value; return cipher; },
    decryptStringAsync: async bytes => { assert.deepEqual(bytes, cipher); return { result: saved }; }
  } };
  const client = new PlatformClient(context);
  await client.initialize();
  let previous;
  let exchanges = 0;
  const exchange = async (route, body) => {
    if (previous) assert.equal(body.refresh_token, previous.refresh_token);
    exchanges++;
    previous = grant();
    return previous;
  };
  client.form = exchange;
  await client.exchange({}, true, client.epoch);
  assert.ok(!fs.readFileSync(client.tokenFile, "utf8").includes(previous.refresh_token));
  const restored = new PlatformClient(context);
  restored.form = exchange;
  restored.request = async () => ({ items: [owned], claimable: [] });
  await restored.initialize();
  assert.equal(restored.snapshot().username, "player");
  assert.equal(exchanges, 2);
  restored.session.expires = 0;
  await Promise.all([restored.sync(), restored.sync(), restored.authorized("/v1/launcher/library")]);
  assert.equal(exchanges, 3);
  assert.ok(!JSON.stringify(restored.snapshot()).includes(previous.access_token));
  restored.form = async () => ({});
  await restored.signOut();
  assert.ok(!fs.existsSync(restored.tokenFile));
  assert.equal(restored.items.size, 0);
});

test("local account tests sync rights without reading feeds, remembered tokens or installed games", async t => {
  const { context, release } = project(t);
  release("sample", 1);
  context.testAccounts = true;
  context.electron = { safeStorage: { isAsyncEncryptionAvailable: async () => true } };
  const lib = new Library(context);
  await lib.initialize();
  assert.equal(lib.feed, null);
  assert.equal(lib.state().platformAccount.rememberAvailable, false);
  assert.equal(lib.state().launcher.disabled, true);
  lib.account.session = grant();
  lib.account.request = async () => ({ items: [owned], claimable: [] });
  await lib.check();
  assert.deepEqual(lib.state().games.map(game => game.id), ["sample"]);
  assert.equal(lib.state().games[0].available, false);
  await assert.rejects(lib.action("install", "sample"));
});

test("private shelf intersects signed releases, blocks stale access and cancels auto-updates on revocation", async t => {
  const { context, release } = project(t);
  release("sample", 1, true);
  release("sample", 2);
  release("private", 1);
  const lib = new Library(context);
  await lib.initialize();
  assert.deepEqual(lib.state().games, []);
  await assert.rejects(lib.action("install", "private"));
  const account = lib.account;
  account.session = grant();
  let allowed = true;
  account.request = async () => ({ items: allowed ? [owned] : [], claimable: [] });
  await lib.check(false);
  assert.deepEqual(lib.state().games.map(game => game.id), ["sample"]);
  await lib.action("install", "sample");
  await lib.task;
  assert.equal(lib.installed.get("sample").release.build, 2);
  release("sample", 3);
  const oldRead = lib.feed.read.bind(lib.feed);
  lib.feed.read = async (key, signal) => {
    if (key.startsWith("chunks/")) allowed = false;
    return oldRead(key, signal);
  };
  await lib.check();
  await lib.task;
  assert.equal(lib.installed.get("sample").release.build, 2);
  assert.deepEqual(lib.state().games, []);
  assert.equal(lib.state().platformAccount.installed.length, 1);
  await assert.rejects(lib.action("play", "sample"));
  await lib.action("uninstall", "sample");
  assert.equal(lib.installed.size, 0);
});

test("offline state is read-only and a delayed response cannot cross a sign-out", async t => {
  const { context, release } = project(t);
  release("sample", 1);
  const lib = new Library(context);
  const client = lib.account;
  client.session = grant();
  client.request = async () => ({ items: [owned], claimable: [] });
  await lib.refresh();
  await lib.action("autoGame", "", false);
  client.request = async () => { throw new Error("offline"); };
  await lib.refresh();
  assert.equal(lib.state().games[0].rights.install, false);
  await lib.action("install", "sample");
  await lib.task;
  assert.equal(lib.installed.size, 0);
  let finish;
  client.form = async () => ({});
  client.request = () => new Promise(resolve => { finish = resolve; });
  const sync = client.sync();
  await lib.action("signOut");
  client.session = { ...grant(), accountId: "second" };
  finish({ items: [owned], claimable: [] });
  await sync;
  assert.equal(lib.state().autoGame, true);
  assert.deepEqual(lib.state().games, []);
});
