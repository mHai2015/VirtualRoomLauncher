"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { Library } = require("../app/library.cjs");
const trust = require("../runtime.cjs");
const { keygen, publish, setListed } = require("../tools/publish.cjs");

test("delisting hides a second game after refresh, preserves installed copies and allows relisting", async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "launcher-delisting-"));
  t.after(() => {
    assert.equal(path.dirname(base), path.resolve(os.tmpdir()));
    assert.ok(path.basename(base).startsWith("launcher-delisting-"));
    fs.rmSync(base, { recursive: true, force: true });
  });
  const key = path.join(base, "private.pem");
  const pinned = path.join(base, "public.pem");
  keygen({ private: key, public: pinned });
  const out = path.join(base, "feed");
  const config = { platform: "windows", source: "feed", channel: "development",
    version: "1.0.0", build: 1, publicKey: fs.readFileSync(pinned, "utf8") };
  function open(profile) {
    const context = { base, root: path.join(base, profile), trust, config };
    return new Library({ ...context, application: trust.chooseApplication(context) });
  }
  function add(id, title) {
    const source = path.join(base, "staged", id);
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, "game.exe"), title);
    publish({ id, title, key, out, source, entry: "game.exe", platform: config.platform,
      channel: config.channel, version: "1.0.0", build: 1, base: true });
  }
  async function refresh(client) {
    await client.check();
    assert.equal(client.state().offline, false, client.error);
    assert.equal(client.job, null);
  }
  async function install(client, id) {
    await client.action("install", id);
    await client.task;
    assert.ok(client.installed.has(id), client.error);
  }

  const first = "myvirtualroom";
  const second = "tide-garden";
  add(first, "My Virtual Room");
  const owner = open("owner");
  await refresh(owner);
  await install(owner, first);
  const original = owner.state().games[0];
  add(second, "Tide Garden");
  await refresh(owner);
  await install(owner, second);
  const installed = owner.state().games.find(game => game.id === second);
  const visitor = open("visitor");
  await refresh(visitor);
  assert.ok(visitor.state().games.some(game => game.id === second && game.available));

  setListed({ key, out, id: second, listed: false });
  await refresh(visitor);
  assert.deepEqual(visitor.state().games.map(game => game.id), [first]);
  await assert.rejects(visitor.action("install", second), /Unknown game/);
  assert.deepEqual(open("visitor").state().games, visitor.state().games);

  await refresh(owner);
  // A restart reads the new catalog cache and the original signed installation receipt.
  const restarted = open("owner");
  assert.deepEqual(restarted.state().games, [original, {
    ...installed, available: false, latest: "", baseVersion: "", updateAvailable: false
  }]);
  await assert.rejects(restarted.action("update", second), /No applicable release/);
  await assert.rejects(restarted.action("repair", second), /No applicable release/);
  // The fixture is plain text. Verify Play delegates to the retained copy without spawning it.
  const launch = t.mock.method(restarted, "launch", async id => {
    assert.equal(id, second);
    const { data, dir } = restarted.installed.get(id);
    assert.equal(fs.readFileSync(path.join(dir, data.entry), "utf8"), "Tide Garden");
  });
  await restarted.action("play", second);
  assert.equal(launch.mock.callCount(), 1);
  await restarted.action("uninstall", second);
  assert.deepEqual(open("owner").state().games, [original]);
  await assert.rejects(restarted.action("install", second), /Unknown game/);

  setListed({ key, out, id: second, listed: true });
  await refresh(restarted);
  await install(restarted, second);
  assert.deepEqual(open("owner").state().games, [original, installed]);
});
