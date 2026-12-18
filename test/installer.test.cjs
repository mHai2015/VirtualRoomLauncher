"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { validateManifest, install, removeRelease, cleanup } = require("../app/installer.cjs");

const BLOCK = 4 * 1024 * 1024;
const sha = data => createHash("sha256").update(data).digest("hex");

async function sandbox(t) {
  const base = await fs.mkdtemp(path.join(process.cwd(), ".installer-test-"));
  t.after(async () => {
    assert.equal(path.dirname(await fs.realpath(base)), await fs.realpath(process.cwd()));
    assert.match(path.basename(base), /^\.installer-test-[a-zA-Z0-9]{6}$/);
    await fs.rm(base, { recursive: true, force: true, maxRetries: 2 });
  });
  return path.join(base, "Game Storage", "my-game");
}

function release(root, data = { "bin/Game": "v1" }, build = 1, platform = "windows") {
  const chunks = new Map();
  const requests = [];
  const entry = Object.keys(data)[0];
  const files = Object.entries(data).map(([file, blob]) => {
    const bytes = Buffer.from(blob);
    const hashes = [];
    for (let offset = 0; offset < bytes.length; offset += BLOCK) {
      const chunk = bytes.subarray(offset, offset + BLOCK);
      const hash = sha(chunk);
      chunks.set(hash, chunk);
      hashes.push(hash);
    }
    return { path: file, size: bytes.length, sha256: sha(bytes), chunks: hashes, executable: file === entry };
  });
  const manifest = { schema: 1, id: "my-game", platform, channel: "stable",
    build, version: "1.0." + build, entry, files };
  const fetchChunk = async (hash, signal) => {
    signal?.throwIfAborted();
    requests.push(hash);
    return chunks.get(hash);
  };
  return { root, manifest, requests, fetchChunk };
}

test("manifest rejects malformed metadata, traversal, platform aliases and path collisions", () => {
  const { manifest } = release(".");
  assert.equal(validateManifest(manifest), manifest);
  for (const name of ["", "/root", "../a", "a/..", "a//b", "a/./b", "a/../b", "a\\b", "C:foo",
    "D:/Game", "\\\\server\\share", "NUL", "bin/CON.txt", "trailing.", "bad /ok", "abc\0def", "bin/game",
    "bin", "bin/Game/DLL"]) {
    const extra = { ...manifest.files[0], path: name };
    assert.throws(() => validateManifest({ ...manifest, files: [...manifest.files, extra] }), /path|directory/);
  }
  for (const change of [{ id: "../" }, { build: -5 }, { entry: "no-entry" }, { channel: "" },
    { version: 12 }, { platform: "other" }, { files: [] }]) {
    assert.throws(() => validateManifest({ ...manifest, ...change }));
  }
  assert.throws(() => validateManifest({ ...manifest, files: [{ ...manifest.files[0], chunks: [] }] }));
});

test("installs platform entries, Unicode, empty files and applies POSIX executable permissions", async t => {
  const root = await sandbox(t);
  for (const platform of ["windows", "macos", "linux"]) {
    const name = { windows: "統一/Game.exe", macos: "Game.app/Contents/MacOS/Game", linux: "bin/Game" }[platform];
    const data = release(root, { [name]: "game", "data/empty": "" }, 1, platform);
    const events = [];
    const dir = await install({ ...data, onProgress: event => events.push(event) });
    assert.equal(path.dirname(dir), path.join(root, "releases"));
    assert.equal(await fs.readFile(path.join(dir, name), "utf8"), "game");
    assert.equal((await fs.stat(path.join(dir, "data/empty"))).size, 0);
    if (process.platform !== "win32") {
      assert.equal((await fs.stat(path.join(dir, name))).mode & 0o111, 0o111);
      assert.equal((await fs.stat(path.join(dir, "data/empty"))).mode & 0o111, 0);
    }
    assert.deepEqual(events.at(-1), { done: 4, total: 4 });
    await removeRelease(root, dir);
    await assert.rejects(fs.stat(dir), { code: "ENOENT" });
  }
});

test("resumes by verifying each staged chunk, refetches only corrupt or missing bytes", async t => {
  const root = await sandbox(t);
  const binary = Buffer.concat([Buffer.alloc(BLOCK, 1), Buffer.alloc(BLOCK, 2), Buffer.from("end")]);
  const data = release(root, { "game.bin": binary });
  const ctrl = new AbortController();
  const onProgress = ({ done }) => { if (done >= 2 * BLOCK) ctrl.abort(); };
  await assert.rejects(install({ ...data, signal: ctrl.signal, onProgress }), { name: "AbortError" });
  const [key] = (await fs.readdir(path.join(root, "staging"))).filter(n => !n.endsWith(".json"));
  const stage = path.join(root, "staging", key, "game.bin");
  const fd = await fs.open(stage, "r+");
  try { await fd.write(Buffer.from("corrupt"), 0, 7, BLOCK); } finally { await fd.close(); }
  data.requests.length = 0;
  const dir = await install(data);
  assert.deepEqual(data.requests, data.manifest.files[0].chunks.slice(1));
  assert.deepEqual(await fs.readFile(path.join(dir, "game.bin")), binary);
});

test("delta update and repair reuse verified blocks and never overwrite earlier releases", async t => {
  const root = await sandbox(t);
  const block = Buffer.alloc(BLOCK, 12);
  const old = await install(release(root, { game: Buffer.concat([block, Buffer.from("v1")]), readme: "same" }));
  const payload = Buffer.concat([block, Buffer.from("v2")]);
  const data = release(root, { game: payload, readme: "same" }, 2);
  const dir = await install({ ...data, previous: old });
  assert.deepEqual(data.requests, [sha("v2")]);
  assert.equal((await fs.readFile(path.join(old, "game"))).subarray(BLOCK).toString(), "v1");
  await fs.writeFile(path.join(dir, "readme"), "corrupt");
  data.requests.length = 0;
  const repaired = await install({ ...data, previous: dir, repair: true });
  assert.notEqual(repaired, dir);
  assert.deepEqual(data.requests, [sha("same")]);
  assert.equal(await fs.readFile(path.join(dir, "readme"), "utf8"), "corrupt");
  assert.equal(await fs.readFile(path.join(repaired, "readme"), "utf8"), "same");
  assert.deepEqual(await fs.readFile(path.join(repaired, "game")), payload);
});

test("bad chunk or final file digest cannot publish a release or modify the prior one", async t => {
  const root = await sandbox(t);
  const previous = await install(release(root));
  const data = release(root, { "bin/Game": "v2" }, 2);
  await assert.rejects(install({ ...data, previous, fetchChunk: async () => Buffer.from("v3") }), /Chunk verification/);
  data.manifest.files[0].sha256 = sha("wrong");
  await assert.rejects(install({ ...data, previous }), /File verification/);
  assert.equal(await fs.readFile(path.join(previous, "bin/Game"), "utf8"), "v1");
  await cleanup(root, [previous]);
  assert.deepEqual(await fs.readdir(path.join(root, "staging")), []);
  assert.equal((await fs.readdir(path.join(root, "releases"))).length, 2);
});

test("cleanup preserves saves, unrelated folders and explicitly retained releases", async t => {
  const root = await sandbox(t);
  const old = await install(release(root));
  const dir = await install(release(root));
  const saved = path.join(old, "bin", "Saved", "progress.sav");
  await fs.mkdir(path.dirname(saved));
  await fs.writeFile(saved, "keep");
  const unknown = path.join(root, "releases", "a".repeat(24) + "-" + "b".repeat(12));
  await fs.mkdir(unknown);
  await fs.writeFile(path.join(unknown, "note.txt"), "keep");
  await fs.writeFile(path.join(root, "active.json"), "keep");
  await assert.rejects(removeRelease(root, path.dirname(root)), /Invalid release/);
  await cleanup(root, [dir]);
  await assert.rejects(fs.stat(path.join(old, "bin/Game")), { code: "ENOENT" });
  await removeRelease(root, old); // idempotent
  for (const file of [saved, path.join(unknown, "note.txt"), path.join(root, "active.json")]) {
    assert.equal(await fs.readFile(file, "utf8"), "keep");
  }
  assert.equal(await fs.readFile(path.join(dir, "bin/Game"), "utf8"), "v1");
});

test("staging and cleanup reject links without modifying the destination", async t => {
  const root = await sandbox(t);
  const outside = path.join(path.dirname(root), "user");
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(outside, "Game"), "precious");
  const old = await install(release(root));
  await fs.rename(path.join(old, "bin"), path.join(old, "original"));
  await fs.symlink(outside, path.join(old, "bin"), "junction");
  await assert.rejects(removeRelease(root, old), /Linked/);
  const data = release(root);
  await assert.rejects(install({ ...data, fetchChunk: async () => { throw new Error("offline"); } }), /offline/);
  const key = (await fs.readdir(path.join(root, "staging"))).find(n => n.endsWith(".json")).slice(0, -5);
  const partial = path.join(root, "staging", key, "bin", "Game");
  await fs.unlink(partial);
  await fs.link(path.join(outside, "Game"), partial);
  await assert.rejects(install(data), /Linked/);
  assert.equal(await fs.readFile(path.join(outside, "Game"), "utf8"), "precious");
});

test("insufficient disk space is detected before downloading", async t => {
  const data = release(await sandbox(t));
  t.mock.method(fs, "statfs", async () => ({ bavail: 0n, bsize: 4096n }));
  await assert.rejects(install(data), { code: "ENOSPC" });
  assert.deepEqual(data.requests, []);
});

test("interrupted inventory writes do not poison retries and damaged lists cannot drive deletion", async t => {
  const data = release(await sandbox(t));
  const fault = t.mock.method(fs, "rename", async () => { throw new Error("interrupted"); });
  await assert.rejects(install(data), /interrupted/);
  fault.mock.restore();
  assert.deepEqual(await fs.readdir(path.join(data.root, "staging")), []);
  const dir = await install(data);
  await fs.writeFile(dir + ".json", "{}");
  await assert.rejects(removeRelease(data.root, dir), /Invalid installation inventory/);
  assert.equal(await fs.readFile(path.join(dir, "bin/Game"), "utf8"), "v1");
});
