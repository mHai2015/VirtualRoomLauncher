'use strict';

// ZIP/ZIP64 for the publisher only. Patch local headers after streaming each
// file so native extractors never need to guess where an entry ends.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { crc32, createDeflateRaw } = require('node:zlib');
const { pipeline } = require('node:stream/promises');

const MAX16 = 0xffff;
const MAX32 = 0xffffffff;
const BLOCK = 512 * 1024;
const UTF8 = 0x800;
const DOS_DATE = 33; // 1980-01-01, independent of the build machine and time zone.
const FILE = 0o100000;
const FOLDER = 0o040000;
const LINK = 0o120000;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function prepare(entries) {
  const files = new Set();
  const folders = new Set();
  const names = new Set();
  return entries.map(({ name, file, data, size, mode, sha256 }) => {
    check(typeof name === 'string' && name.isWellFormed(), 'Invalid ZIP name');
    const directory = name.endsWith('/');
    const parts = (directory ? name.slice(0, -1) : name).split('/');
    for (const part of parts) {
      check(part && !/[. ]$|[<>:"\\|?*\x00-\x1f]/.test(part) &&
        !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(part),
        'Unsafe ZIP path: ' + name);
    }
    // Catch collisions even on case-insensitive and Unicode-normalizing hosts.
    const key = parts.join('/').normalize('NFC').toUpperCase();
    check(!names.has(key) && (directory || !folders.has(key)), 'Duplicate ZIP path: ' + name);
    names.add(key);
    if (!directory) files.add(key);
    for (let parent = path.posix.dirname(key); parent !== '.'; parent = path.posix.dirname(parent)) {
      check(!files.has(parent), 'ZIP file used as a directory: ' + name);
      folders.add(parent);
    }
    const label = Buffer.from(name);
    check(label.length <= MAX16, 'ZIP path too long');
    const info = file === undefined ? null : fs.lstatSync(file);
    if (info) {
      check(path.isAbsolute(file) && info.isFile() && data === undefined && !directory, 'Invalid ZIP source: ' + name);
    } else {
      if (directory && data === undefined) data = '';
      check(Buffer.isBuffer(data) || typeof data === 'string', 'Missing ZIP data: ' + name);
      if (typeof data === 'string') data = Buffer.from(data);
    }
    const length = info ? info.size : data.length;
    check(Number.isSafeInteger(length) && (size === undefined || size === length), 'ZIP size mismatch: ' + name);
    check(sha256 === undefined || (typeof sha256 === 'string' && /^[0-9a-f]{64}$/i.test(sha256)), 'Invalid SHA-256');
    mode ??= info?.mode ?? (directory ? 0o755 : 0o644);
    const type = (mode & 0o170000) || (directory ? FOLDER : FILE);
    check(directory ? type === FOLDER && length === 0 : type === FILE || type === LINK, 'Invalid ZIP type: ' + name);
    if (type === LINK) {
      check(!info && length > 0, 'ZIP links require explicit target data');
      const target = data.toString('utf8');
      const resolved = path.posix.join(path.posix.dirname(name), target);
      check(!/[\\:\x00-\x1f]/.test(target) && !target.startsWith('/') && resolved !== '..' &&
        !resolved.startsWith('../'), 'Unsafe ZIP symlink: ' + name);
    }
    const method = type === FILE && length && !/\.(png|jpg|jpeg|zip|webp|mp3|mp4|webm|ogg)$/i.test(name) ? 8 : 0;
    return { name, label, info, file, data, length, mode: type | (mode & 0o777), directory, method, sha256 };
  });
}

// ZIP64 extra values must appear in exactly the order of their corresponding
// sentinel fields. A large offset does not require large size fields.
function header(item, central) {
  const { label, method, offset, length, compressed, crc, large } = item;
  const wideOffset = offset >= MAX32;
  const extra = large ? [length, compressed] : [];
  if (central && wideOffset) extra.push(offset);
  const extraBytes = extra.length ? 4 + extra.length * 8 : 0;
  const fixed = central ? 46 : 30;
  const buffer = Buffer.alloc(fixed + label.length + extraBytes);
  buffer.writeUInt32LE(central ? 0x02014b50 : 0x04034b50, 0);
  if (central) buffer.writeUInt16LE(0x032d, 4); // Unix, ZIP 4.5.
  const base = central ? 6 : 4;
  buffer.writeUInt16LE(large || wideOffset ? 45 : 20, base);
  buffer.writeUInt16LE(UTF8, base + 2);
  buffer.writeUInt16LE(method, base + 4);
  buffer.writeUInt16LE(DOS_DATE, base + 8);
  buffer.writeUInt32LE(crc, base + 10);
  buffer.writeUInt32LE(large ? MAX32 : compressed, base + 14);
  buffer.writeUInt32LE(large ? MAX32 : length, base + 18);
  buffer.writeUInt16LE(label.length, base + 22);
  buffer.writeUInt16LE(extraBytes, base + 24);
  if (central) {
    buffer.writeUInt32LE(item.mode * 65536 + (item.directory ? 16 : 0), 38);
    buffer.writeUInt32LE(wideOffset ? MAX32 : offset, 42);
  }
  label.copy(buffer, fixed);
  if (extraBytes) {
    const pos = fixed + label.length;
    buffer.writeUInt16LE(1, pos);
    buffer.writeUInt16LE(extraBytes - 4, pos + 2);
    extra.forEach((value, i) => buffer.writeBigUInt64LE(BigInt(value), pos + 4 + i * 8));
  }
  return buffer;
}

function endRecords(start, length, count, wide) {
  const zip64 = wide || count >= MAX16 || start >= MAX32 || length >= MAX32;
  const pos = zip64 ? 76 : 0;
  const buffer = Buffer.alloc(pos + 22);
  if (zip64) {
    buffer.writeUInt32LE(0x06064b50, 0);
    buffer.writeBigUInt64LE(44n, 4);
    buffer.writeUInt16LE(0x032d, 12);
    buffer.writeUInt16LE(45, 14);
    buffer.writeBigUInt64LE(BigInt(count), 24);
    buffer.writeBigUInt64LE(BigInt(count), 32);
    buffer.writeBigUInt64LE(BigInt(length), 40);
    buffer.writeBigUInt64LE(BigInt(start), 48);
    buffer.writeUInt32LE(0x07064b50, 56);
    buffer.writeBigUInt64LE(BigInt(start + length), 64);
    buffer.writeUInt32LE(1, 72);
  }
  buffer.writeUInt32LE(0x06054b50, pos);
  buffer.writeUInt16LE(Math.min(MAX16, count), pos + 8);
  buffer.writeUInt16LE(Math.min(MAX16, count), pos + 10);
  buffer.writeUInt32LE(Math.min(MAX32, length), pos + 12);
  buffer.writeUInt32LE(Math.min(MAX32, start), pos + 16);
  return buffer;
}

function* blocks(item) {
  const { name, file, info, data, length } = item;
  if (!info) {
    for (let i = 0; i < length; i += BLOCK) yield data.subarray(i, i + BLOCK);
    return;
  }
  const fd = fs.openSync(file, 'r');
  try {
    const opened = fs.fstatSync(fd);
    check(opened.isFile() && opened.dev === info.dev && opened.ino === info.ino, 'ZIP source replaced: ' + name);
    let read = 0;
    while (read < length) {
      const buffer = Buffer.allocUnsafe(Math.min(BLOCK, length - read));
      const n = fs.readSync(fd, buffer);
      check(n > 0, 'Truncated ZIP source: ' + name);
      read += n;
      yield buffer.subarray(0, n);
    }
    const after = fs.fstatSync(fd);
    check(after.size === length && after.mtimeMs === info.mtimeMs, 'ZIP source changed: ' + name);
  } finally {
    fs.closeSync(fd);
  }
}

function writeAt(fd, pos, data) {
  for (let i = 0; i < data.length;) {
    const n = fs.writeSync(fd, data, i, data.length - i, pos + i);
    check(n > 0, 'Unable to write ZIP');
    i += n;
  }
}

async function writeZip(file, entries, onProgress) {
  const items = prepare(entries);
  const total = items.reduce((sum, item) => sum + item.length, 0);
  check(Number.isSafeInteger(total), 'ZIP is too large');
  let pos = 0;
  let done = 0;
  const fd = fs.openSync(file, 'wx+');
  const append = data => {
    writeAt(fd, pos, data);
    pos += data.length;
  };
  try {
    for (const item of items) {
      item.offset = pos;
      // Reserve ZIP64 slots before compression, allowing room for DEFLATE
      // overhead on an incompressible file just below 4 GiB.
      item.large = item.length >= MAX32 * 0.99;
      pos += 30 + item.label.length + (item.large ? 20 : 0);
      const start = pos;
      const hash = item.sha256 && createHash('sha256');
      item.crc = 0;
      function* source() {
        for (const block of blocks(item)) {
          hash?.update(block);
          item.crc = crc32(block, item.crc);
          done += block.length;
          onProgress?.({ done, total });
          yield block;
        }
      }
      if (item.method === 8) {
        await pipeline(source(), createDeflateRaw({ level: 3, chunkSize: 128 * 1024 }), async compressed => {
          for await (const block of compressed) append(block);
        });
      } else {
        for (const block of source()) append(block);
      }
      check(!hash || hash.digest('hex') === item.sha256.toLowerCase(), 'ZIP SHA-256 mismatch: ' + item.name);
      item.compressed = pos - start;
      writeAt(fd, item.offset, header(item, false));
    }
    const start = pos;
    for (const item of items) append(header(item, true));
    append(endRecords(start, pos - start, items.length, items.some(item => item.large)));
    fs.fsyncSync(fd);
    // The checksum must include patched local headers. Read back in bounded blocks.
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(BLOCK);
    for (let i = 0; i < pos;) {
      const n = fs.readSync(fd, buffer, 0, Math.min(BLOCK, pos - i), i);
      check(n > 0, 'Truncated ZIP output');
      hash.update(buffer.subarray(0, n));
      i += n;
    }
    return { sha256: hash.digest('hex'), size: pos };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { writeZip };
