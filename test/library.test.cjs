"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const trust = require("../runtime.cjs");
const { keygen, publish } = require("../tools/publish.cjs");
const { Library } = require("../app/library.cjs");
const { Feed } = require("../app/feed.cjs");

function fixture(t, platform = "windows") {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "VirtualRoom fixture "));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const key = path.join(base, "private.pem");
  const pinned = path.join(base, "public.pem");
  keygen({ private: key, public: pinned });
  const config = { platform, source: "feed", channel: "stable", version: "1.0.0", build: 1,
    publicKey: fs.readFileSync(pinned, "utf8") };
  const context = { base, root: path.join(base, "data"), trust, config, restarted: false };
  context.restart = () => { context.restarted = true; };
  const out = path.join(base, "feed");
  function release(build, options = {}) {
    const source = path.join(base, "incoming", String(build));
    const launcher = options.id === "launcher";
    const entry = launcher ? "app/main.cjs" : "bin/game";
    fs.mkdirSync(path.join(source, path.dirname(entry)), { recursive: true });
    fs.writeFileSync(path.join(source, entry), "payload" + build);
    if (launcher) {
      fs.mkdirSync(path.join(source, "ui"));
      fs.writeFileSync(path.join(source, "ui/index.html"), "Trial renderer");
    }
    return publish({ id: "sample", build, version: "1.0." + build, key, out, source, entry, platform, ...options });
  }
  function open() {
    context.application = trust.chooseApplication(context);
    return new Library(context);
  }
  return { release, open, context, out };
}

for (const platform of ["windows", "macos", "linux"]) {
  test(platform + " selects its own base build, updates, repairs and uninstalls without deleting saves", async t => {
    const { release, open } = fixture(t, platform);
    release(1, { base: true });
    release(2);
    release(3, { channel: "beta" });
    release(4, { platform: platform === "linux" ? "windows" : "linux" });
    const lib = open();
    await lib.action("autoGame", "", false);
    await lib.check();
    await lib.action("install", "sample");
    await lib.task;
    assert.equal(lib.state().games[0].version, "1.0.1");
    assert.equal(lib.state().games[0].latest, "1.0.2");
    assert.ok(lib.state().games[0].updateAvailable);
    const save = lib.file("sample", "progress");
    fs.writeFileSync(save, "save");
    await lib.action("update", "sample");
    await lib.task;
    const active = open();
    assert.equal(active.state().games[0].version, "1.0.2");
    assert.equal(active.state().autoGame, false);
    fs.writeFileSync(path.join(active.installed.get("sample").dir, "bin/game"), "corrupt");
    await active.action("repair", "sample");
    await active.task;
    assert.equal(fs.readFileSync(path.join(active.installed.get("sample").dir, "bin/game"), "utf8"), "payload2");
    await active.action("uninstall", "sample");
    assert.equal(open().state().games[0].installed, false);
    assert.equal(fs.readFileSync(save, "utf8"), "save");
  });
}

test("tampered feed and failed update preserve the last verified game", async t => {
  const { release, open, out } = fixture(t);
  release(1);
  const lib = open();
  await lib.check();
  await lib.action("install", "sample");
  await lib.task;
  const next = release(2);
  const file = path.join(out, "catalog.json");
  fs.writeFileSync(file, JSON.stringify(next.catalog).replace("sample", "changed"));
  await lib.check();
  assert.ok(lib.state().offline);
  assert.match(lib.error, /signature/);
  assert.equal(open().state().games[0].version, "1.0.1");
  fs.writeFileSync(file, JSON.stringify(next.catalog));
  fs.appendFileSync(path.join(out, next.release.manifest), " ");
  await lib.action("check");
  await lib.task;
  assert.match(lib.error, /hash/);
  assert.equal(open().state().games[0].version, "1.0.1");
});

test("automatic application trial requires confirmation, manual retry works, and a failed boot rolls back", async t => {
  const { release, open, context } = fixture(t);
  release(2, { id: "launcher" });
  const lib = open();
  await lib.check();
  await lib.task;
  assert.ok(context.restarted);
  const next = open();
  assert.equal(next.state().launcher.version, "1.0.2");
  assert.equal(next.state().games.length, 0);
  assert.equal(context.application.isTrial, true);
  const rollback = open(); // Simulate a crash before commit.
  assert.equal(rollback.state().launcher.version, "1.0.0");
  await rollback.check();
  assert.equal(rollback.job, null);
  await rollback.action("updateLauncher");
  await rollback.task;
  open();
  context.application.commit();
  assert.equal(open().state().launcher.version, "1.0.2");
  fs.appendFileSync(path.join(context.application.dir, "app/main.cjs"), "invalid");
  assert.equal(open().state().launcher.version, "1.0.0");
  assert.match(context.application.warning, /integrity/);
});

test("an opted-out launcher checks without applying, and an unsupported game cannot be installed", async t => {
  const { release, open } = fixture(t);
  release(1, { platform: "macos" });
  release(2, { id: "launcher" });
  const lib = open();
  await lib.action("autoLauncher", "", false);
  await lib.check();
  assert.equal(lib.state().launcher.updateAvailable, true);
  assert.equal(lib.job, null);
  assert.equal(lib.state().games[0].available, false);
  await assert.rejects(lib.action("install", "sample"), /platform/);
});

test("feed rejects unencrypted remote sources, path traversal and redirecting a release", async () => {
  assert.throws(() => new Feed(".", "http://example.invalid/"), /HTTPS/);
  const feed = new Feed(".", "https://example.invalid/");
  await assert.rejects(feed.read("../catalog.json"), /Invalid/);
  await assert.rejects(feed.read("https://example.invalid/chunks/other"), /Invalid/);
});
