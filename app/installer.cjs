"use strict";

// The caller verifies the publisher signature, serializes operations per root and
// switches its active pointer only after install() returns a complete directory.
const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { createHash, randomBytes } = require("node:crypto");

const BLOCK = 4 * 1024 * 1024;
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HASH = /^[0-9a-f]{64}$/;
const RELEASE = /^[0-9a-f]{24}-[0-9a-f]{12}$/;
const STAGE = /^[0-9a-f]{24}$/;
const sha = data => createHash("sha256").update(data).digest("hex");
const matches = (pattern, text) => typeof text === "string" && pattern.test(text);

function validPart(part) {
  return part && !/[. ]$|[<>:"\\|?*\x00-\x1f]/.test(part)
    && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(part);
}

function validateManifest(m) {
  if (m?.schema !== 1 || !matches(ID, m.id) || !matches(ID, m.channel)
    || !["windows", "macos", "linux"].includes(m.platform)
    || !matches(/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/, m.version)
    || !Number.isSafeInteger(m.build) || m.build < 1 || !Array.isArray(m.files)) {
    throw new Error("Invalid release manifest.");
  }

  let total = 0;
  const names = new Set();
  const folders = new Set();
  for (const f of m.files) {
    if (typeof f?.path !== "string" || !f.path.split("/").every(validPart)
      || !Number.isSafeInteger(f.size) || f.size < 0 || typeof f.executable !== "boolean"
      || !matches(HASH, f.sha256) || !Array.isArray(f.chunks)
      || f.chunks.length !== Math.ceil(f.size / BLOCK)
      || !f.chunks.every(digest => matches(HASH, digest))) {
      throw new Error("Unsafe path or malformed file in manifest.");
    }
    const name = f.path.normalize("NFC").toUpperCase();
    if (names.has(name) || folders.has(name)) throw new Error("Duplicate path in manifest.");
    names.add(name);
    for (let dir = path.posix.dirname(name); dir !== "."; dir = path.posix.dirname(dir)) {
      if (names.has(dir)) throw new Error("File used as directory in manifest.");
      folders.add(dir);
    }
    total += f.size;
  }
  if (!Number.isSafeInteger(total) || !m.files.some(f => f.path === m.entry)) {
    throw new Error("Invalid release size or missing entry point.");
  }
  return m;
}

async function inspect(name) {
  try {
    const item = await fs.lstat(name);
    if (item.isSymbolicLink() || (item.isFile() && item.nlink !== 1)) {
      throw new Error("Linked file or directory in launcher storage.");
    }
    return item;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Check each component before descending. Only the caller-provided root's parent
// is trusted. Never follow a junction from a game directory into another tree.
async function directory(name, create = false) {
  const stat = await inspect(name);
  if (stat && !stat.isDirectory()) throw new Error("Expected a launcher directory.");
  if (!stat && create) await fs.mkdir(name, { mode: 0o700 });
  return Boolean(stat || create);
}

async function locate(base, relative, create = false) {
  const parts = relative.split("/");
  let parent = base;
  for (const part of parts.slice(0, -1)) {
    parent = path.join(parent, part);
    if (!await directory(parent, create)) return null;
  }
  const file = path.join(parent, parts.at(-1));
  const stat = await inspect(file);
  if (stat && !stat.isFile()) throw new Error("Expected a regular file.");
  return stat || create ? { file, stat } : null;
}

async function openRegular(item, write = false) {
  let flags = (write ? constants.O_RDWR : constants.O_RDONLY) | (constants.O_NOFOLLOW || 0);
  if (!item.stat) flags |= constants.O_CREAT | constants.O_EXCL;
  const fd = await fs.open(item.file, flags, 0o600);
  try {
    const s = await fd.stat();
    if (!s.isFile() || s.nlink !== 1 || (item.stat && (s.dev !== item.stat.dev || s.ino !== item.stat.ino))) {
      throw new Error("Installer path changed during access.");
    }
    return fd;
  } catch (error) {
    await fd.close();
    throw error;
  }
}

// The adjacent inventory is outside the executable tree. Its digest identifies
// compatible partial data and prevents unintended cleanup using a damaged list.
async function inventory(dir) {
  const item = await locate(path.dirname(dir), path.basename(dir) + ".json");
  if (!item) return null;
  if (item.stat.size > 64 * 1024 * 1024) throw new Error("Oversized installation inventory.");
  const fd = await openRegular(item);
  try {
    const text = await fd.readFile("utf8");
    if (sha(text).slice(0, 24) !== path.basename(dir).slice(0, 24)) {
      throw new Error("Invalid installation inventory.");
    }
    return validateManifest(JSON.parse(text));
  } finally {
    await fd.close();
  }
}

// Save the inventory first. An incomplete write must never become the only
// descriptor of an in-progress download or a completed executable directory.
async function register(dir, text) {
  const file = dir + ".json";
  const temp = file + "." + randomBytes(8).toString("hex") + ".tmp";
  const handle = await fs.open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (await inspect(file)) throw new Error("Release inventory already exists.");
    await fs.rename(temp, file);
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

async function readBytes(fd, offset, length) {
  const buf = Buffer.allocUnsafe(length);
  let pos = 0;
  while (pos < length) {
    const { bytesRead } = await fd.read(buf, pos, length - pos, offset + pos);
    if (!bytesRead) return null;
    pos += bytesRead;
  }
  return buf;
}

async function writeBytes(fd, offset, bytes) {
  let pos = 0;
  while (pos < bytes.length) {
    const { bytesWritten } = await fd.write(bytes, pos, bytes.length - pos, offset + pos);
    if (!bytesWritten) throw new Error("Could not write the downloaded file.");
    pos += bytesWritten;
  }
}

// For private transfers, request batches only for blocks missing from resumable
// data and the previous release. The assembly pass verifies both sources again
// and can request an extra block if the disk changed between passes.
async function missingChunks(manifest, stage, previous, reusable, signal) {
  const missing = new Set();
  for (const file of manifest.files) {
    signal?.throwIfAborted();
    const partial = await locate(stage, file.path);
    const source = reusable.has(file.path) ? await locate(previous, file.path) : null;
    const inputs = [];
    try {
      for (const item of [partial, source]) {
        if (item) inputs.push({ size: item.stat.size, handle: await openRegular(item) });
      }
      for (const [i, hash] of file.chunks.entries()) {
        signal?.throwIfAborted();
        const offset = i * BLOCK;
        const length = Math.min(BLOCK, file.size - offset);
        let found = false;
        for (const { size, handle } of inputs) {
          if (offset + length > size) continue;
          const bytes = await readBytes(handle, offset, length);
          if (bytes && sha(bytes) === hash) { found = true; break; }
        }
        if (!found) missing.add(hash);
      }
    } finally {
      await Promise.all(inputs.map(item => item.handle.close()));
    }
  }
  return missing;
}

async function buildFile(file, target, source, { fetchChunk, signal }, advance) {
  const out = await openRegular(target, true);
  let old;
  try {
    if (source) old = await openRegular(source);
    for (const [index, digest] of file.chunks.entries()) {
      signal?.throwIfAborted();
      const offset = index * BLOCK;
      const length = Math.min(BLOCK, file.size - offset);
      const partial = target.stat?.size >= offset + length && await readBytes(out, offset, length);
      if (!partial || sha(partial) !== digest) {
        let bytes = old && await readBytes(old, offset, length);
        if (!bytes || sha(bytes) !== digest) {
          bytes = await fetchChunk(digest, signal);
          if (!Buffer.isBuffer(bytes) || bytes.length !== length || sha(bytes) !== digest) {
            throw new Error("Chunk verification failed: " + file.path);
          }
        }
        signal?.throwIfAborted();
        await writeBytes(out, offset, bytes);
      }
      advance(length);
    }

    // Read back the assembled file. A valid list of chunks alone does not
    // establish their order or the hash of the final byte sequence.
    await out.truncate(file.size);
    const hash = createHash("sha256");
    for (let pos = 0; pos < file.size; pos += BLOCK) {
      signal?.throwIfAborted();
      const bytes = await readBytes(out, pos, Math.min(BLOCK, file.size - pos));
      if (!bytes) throw new Error("Truncated file: " + file.path);
      hash.update(bytes);
    }
    if (hash.digest("hex") !== file.sha256) throw new Error("File verification failed: " + file.path);
    if (process.platform !== "win32") await out.chmod(file.executable ? 0o755 : 0o644);
    await out.sync();
  } finally {
    await Promise.all([out.close(), old?.close()]);
  }
}

async function checkSpace(stage, manifest, total, signal) {
  let needed = total;
  const expected = new Map(manifest.files.map(f => [f.path.normalize("NFC"), f.size]));
  // Do not publish extraneous files (including libraries) added to a paused job.
  async function visit(relative) {
    for (const name of await fs.readdir(path.join(stage, relative))) {
      signal?.throwIfAborted();
      const file = relative ? relative + "/" + name : name;
      const stat = await inspect(path.join(stage, file));
      if (stat?.isDirectory()) await visit(file);
      else if (stat?.isFile() && expected.has(file.normalize("NFC"))) {
        needed -= Math.min(expected.get(file.normalize("NFC")), stat.size);
      } else throw new Error("Unexpected file in staging directory.");
    }
  }
  await visit("");
  const { bavail, bsize } = await fs.statfs(stage, { bigint: true });
  if (BigInt(needed) > bavail * bsize) {
    throw Object.assign(new Error("Not enough free disk space for this release."), { code: "ENOSPC" });
  }
}

function managedRelease(root, dir) {
  return typeof dir === "string" && path.isAbsolute(dir) && RELEASE.test(path.basename(dir))
    && !dir.split(/[\\/]/).includes("..")
    && path.relative(path.join(root, "releases"), path.dirname(dir)) === "";
}

// A repair follows exactly the same transaction as an update, even at the same
// build number. It never overwrites or hard-links files in the active release.
async function install(options) {
  const { previous, signal, onProgress } = options;
  const manifest = validateManifest(options.manifest);
  signal?.throwIfAborted();
  const root = path.resolve(options.root);
  await fs.mkdir(path.dirname(root), { recursive: true });
  await directory(root, true);
  await directory(path.join(root, "staging"), true);
  await directory(path.join(root, "releases"), true);

  const text = JSON.stringify(manifest);
  const key = sha(text).slice(0, 24);
  const stage = path.join(root, "staging", key);
  if (!await inventory(stage)) {
    if (await inspect(stage)) throw new Error("Unknown staging directory.");
    await register(stage, text);
  }
  await directory(stage, true);

  const total = manifest.files.reduce((sum, f) => sum + f.size, 0);
  let done = 0;
  onProgress?.({ done, total });
  await checkSpace(stage, manifest, total, signal);
  const prior = managedRelease(root, previous) && await directory(previous) && await inventory(previous);
  const reusable = new Set(prior ? prior.files.map(f => f.path) : []);
  if (options.prepareChunks) {
    options.prepareChunks(await missingChunks(manifest, stage, previous, reusable, signal));
  }
  for (const f of manifest.files) {
    signal?.throwIfAborted();
    const target = await locate(stage, f.path, true);
    const source = reusable.has(f.path) ? await locate(previous, f.path) : null;
    await buildFile(f, target, source, options, length => {
      done += length;
      onProgress?.({ done, total });
    });
  }
  signal?.throwIfAborted();
  const dest = path.join(root, "releases", key + "-" + randomBytes(6).toString("hex"));
  if (await inspect(dest)) throw new Error("Release path already exists.");
  await register(dest, text);
  signal?.throwIfAborted();
  await fs.rename(stage, dest);
  await fs.unlink(stage + ".json");
  return dest;
}

async function removeManaged(dir) {
  const list = await inventory(dir);
  if (!list) return;
  if (await directory(dir)) {
    // Preflight all paths, then remove only registered files and empty parents.
    // Saves, user settings and any other unregistered contents stay untouched.
    const files = [];
    const parents = new Set([dir]);
    for (const f of list.files) {
      const item = await locate(dir, f.path);
      if (item) files.push(item.file);
      let parent = dir;
      for (const part of f.path.split("/").slice(0, -1)) {
        parent = path.join(parent, part);
        parents.add(parent);
      }
    }
    for (const file of files) await fs.unlink(file);
    for (const parent of [...parents].reverse()) {
      try {
        await fs.rmdir(parent);
      } catch (error) {
        if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) throw error;
      }
    }
  }
  await fs.unlink(dir + ".json");
}

async function removeRelease(root, absoluteDir) {
  if (!managedRelease(root, absoluteDir)) throw new Error("Invalid release directory.");
  if (await directory(root) && await directory(path.join(root, "releases"))) {
    await removeManaged(absoluteDir);
  }
}

async function cleanup(root, keepDirs = [], { keepStaging = false } = {}) {
  if (!await directory(root)) return;
  for (const [name, pattern] of [["releases", RELEASE], ["staging", STAGE]]) {
    if (keepStaging && name === "staging") continue;
    const base = path.join(root, name);
    if (!await directory(base)) continue;
    for (const entry of await fs.readdir(base)) {
      if (!entry.endsWith(".json") || !pattern.test(entry.slice(0, -5))) continue;
      const dir = path.join(base, entry.slice(0, -5));
      if (!keepDirs.some(keep => path.relative(keep, dir) === "")) await removeManaged(dir);
    }
  }
}

module.exports = { validateManifest, install, removeRelease, cleanup };
