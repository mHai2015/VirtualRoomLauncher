'use strict';

// A cold archive contains one complete game, including any chunks shared with
// other games. Only object names derived from verified SHA-256 values are used.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { validateManifest } = require('../app/contracts/manifest.cjs');
const { verifyManifest } = require('../runtime.cjs');

const { BLOCK, MAX_MANIFEST } = require('../app/contracts/release-v1.cjs');
const MAX_RECEIPT = 5 * 1024 * 1024;
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const encode = data => Buffer.from(JSON.stringify(data));
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function checkMarker(game) {
  const marker = game.archive;
  if (marker === undefined) return;
  check(typeof marker?.folder === 'string' && marker.folder.startsWith(game.id + '-') &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(marker.folder.slice(game.id.length + 1)) &&
    typeof marker.createdAt === 'string' && Number.isFinite(Date.parse(marker.createdAt)), 'Invalid archive marker');
}

function checkedFolder(root, name, create = false) {
  const folder = path.join(root, name);
  if (create && !stat(folder)) fs.mkdirSync(folder, { mode: 0o700 });
  check(stat(folder)?.isDirectory(), 'Missing or linked archive directory: ' + name);
  return folder;
}

function readObject(root, object) {
  const file = path.join(checkedFolder(root, object.dir), object.name);
  const info = stat(file);
  check(info?.isFile() && info.size === object.size, 'Missing or corrupt object: ' + object.name);
  const data = fs.readFileSync(file);
  check(digest(data) === object.sha256, 'Corrupt object: ' + object.name);
  return data;
}

// Inspect every historical release, not only the current OS, channel or base.
// The signed manifest determines object ownership. A missing reference must
// abort collection before any source objects can be removed.
function objectsFor(root, game) {
  const objects = new Map();
  check(game.releases.length, 'No builds to archive');
  for (const release of game.releases) {
    const hash = release.sha256;
    check(/^[0-9a-f]{64}$/.test(hash) && release.manifest === 'manifests/' + hash + '.json',
      'Invalid archived manifest path');
    const name = hash + '.json';
    const info = stat(path.join(checkedFolder(root, 'manifests'), name));
    check(info?.isFile() && info.size <= MAX_MANIFEST, 'Missing or invalid manifest: ' + name);
    const manifest = { dir: 'manifests', name, sha256: hash, size: info.size };
    const raw = readObject(root, manifest);
    const { data } = verifyManifest(release, { games: [game] }, game.id, raw);
    objects.set(name, manifest);
    for (const file of validateManifest(data).files) {
      file.chunks.forEach((sha256, index) => {
        const size = Math.min(BLOCK, file.size - index * BLOCK);
        const previous = objects.get(sha256);
        check(!previous || previous.size === size, 'Conflicting chunk sizes');
        objects.set(sha256, { dir: 'chunks', name: sha256, sha256, size });
      });
    }
  }
  return objects;
}

function verifyLocalGame(root, game, onProgress) {
  const chunks = [...objectsFor(root, game).values()].filter(item => item.dir === 'chunks');
  let done = 0;
  for (const item of chunks) {
    readObject(root, item);
    onProgress?.({ done: ++done, total: chunks.length });
  }
}

// Used only for small, loose configuration files in an authenticated manifest.
function readConfigFile(root, file) {
  check(file.size <= 8 * 1024 * 1024, 'Configuration file exceeds the remote inspection limit');
  const parts = file.chunks.map((name, i) => readObject(root, {
    dir: 'chunks', name, sha256: name, size: Math.min(BLOCK, file.size - i * BLOCK)
  }));
  const bytes = Buffer.concat(parts);
  check(bytes.length === file.size && digest(bytes) === file.sha256, 'Configuration digest mismatch');
  return bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf16le' : 'utf8');
}

// Publish a complete, flushed file or leave the existing destination intact.
// A restore can retry after interruption and reuse already verified objects.
function writeNew(file, data) {
  const tmp = file + '.' + crypto.randomUUID() + '.part';
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    check(!stat(file), 'Destination already exists');
    fs.renameSync(tmp, file);
  } finally {
    if (stat(tmp)) fs.unlinkSync(tmp);
  }
}

function transfer(source, target, objects, onProgress) {
  let total = 0;
  for (const item of objects.values()) total += item.size;
  check(Number.isSafeInteger(total), 'Invalid archive size');
  let done = 0;
  for (const item of objects.values()) {
    const data = readObject(source, item);
    const dest = path.join(checkedFolder(target, item.dir, true), item.name);
    if (!stat(dest)) writeNew(dest, data);
    // Read the destination back, including shared objects already in the feed.
    readObject(target, item);
    done += item.size;
    onProgress?.({ done, total });
  }
  return total;
}

function receipt(game) {
  return { schema: 1, kind: 'virtual-room-game-archive', game };
}

function verifyReceipt(folder, game, publicKey) {
  const file = path.join(folder, 'archive.json');
  const info = stat(file);
  check(info?.isFile() && info.size <= MAX_RECEIPT, 'Missing or invalid archive.json');
  const { payload, signature } = JSON.parse(fs.readFileSync(file, 'utf8'));
  check(typeof signature === 'string' && JSON.stringify(payload) === JSON.stringify(receipt(game)) &&
    crypto.verify(null, encode(payload), publicKey, Buffer.from(signature, 'base64')),
    'Archive signature or game identity mismatch');
}

// Called ONLY after the signed feed has switched, with its writer lock held.
// Cleanup failures are warnings. At this point the archive is authoritative.
function reclaim(out, folder, exclusive, game, publicKey) {
  let removedBytes = 0;
  let cleanupFailures = 0;
  try {
    verifyReceipt(folder, game, publicKey);
  } catch {
    return { removedBytes, cleanupFailures: exclusive.size };
  }
  for (const item of exclusive.values()) {
    try {
      // Keep the source copy if removable storage disappeared or contents changed.
      readObject(folder, item);
      readObject(out, item);
      fs.unlinkSync(path.join(out, item.dir, item.name));
      removedBytes += item.size;
    } catch {
      cleanupFailures++;
    }
  }
  return { removedBytes, cleanupFailures };
}

function archive({ out, key, publicKey }, payload, game, parent, onProgress) {
  check(!game.archive, 'Game is already archived');
  const objects = objectsFor(out, game);
  const exclusive = new Map(objects);
  for (const other of [...payload.games, ...(payload.unlisted ?? [])]) {
    if (other === game || other.archive) continue;
    for (const name of objectsFor(out, other).keys()) exclusive.delete(name);
  }

  const name = game.id + '-' + crypto.randomUUID();
  game.archive = { folder: name, createdAt: new Date().toISOString() };
  const folder = path.join(parent, name);
  const staging = folder + '.partial';
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  check(stat(parent)?.isDirectory() && !stat(folder), 'Invalid archive destination');
  fs.mkdirSync(staging, { mode: 0o700 });
  // A failed copy is isolated under a unique .partial name. No catalog or
  // original data is changed until the complete archive has been verified.
  const bytes = transfer(out, staging, objects, onProgress);
  const description = receipt(game);
  const signature = crypto.sign(null, encode(description), key).toString('base64');
  writeNew(path.join(staging, 'archive.json'), encode({ payload: description, signature }));
  fs.renameSync(staging, folder);
  verifyReceipt(folder, game, publicKey);
  return {
    directory: folder, bytes,
    afterCommit: () => reclaim(out, folder, exclusive, game, publicKey)
  };
}

function restore({ out, publicKey }, game, folder, onProgress) {
  check(game.archive, 'Game is not archived');
  check(stat(folder)?.isDirectory(), 'Expected an existing archive directory');
  verifyReceipt(folder, game, publicKey);
  const bytes = transfer(folder, out, objectsFor(folder, game), onProgress);
  // Restoration does not imply permission to publish. Keep the offline copy.
  delete game.archive;
  return { directory: folder, bytes, removedBytes: 0, cleanupFailures: 0 };
}

module.exports = { archive, restore, checkMarker, verifyLocalGame, objectsFor, readConfigFile };
