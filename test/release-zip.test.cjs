'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { crc32, inflateRawSync } = require('node:zlib');
const { writeZip } = require('../tools/release-zip.cjs');

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-zip-'));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('launcher-zip-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  return file => path.join(root, file);
}

test('ZIP preserves UTF-8, executable and link attributes, offsets, CRC and content', async t => {
  const file = fixture(t);
  const data = randomBytes(2 * 1024 * 1024 + 32);
  const source = file('source');
  const output = file('bundle.zip');
  fs.writeFileSync(source, data);
  const entries = [
    { name: 'Launcher/', mode: 0o40755 },
    { name: 'Launcher/啟動器', file: source, sha256: hash(data), size: data.length, mode: 0o755 },
    { name: 'Launcher/ui/title.png', data: Buffer.from('PNG') },
    { name: 'Launcher/title', data: 'ui/title.png', mode: 0o120777 },
    { name: 'Launcher/empty', data: '' }
  ];
  const progress = [];
  const result = await writeZip(output, entries, p => progress.push(p));
  const raw = fs.readFileSync(output);
  assert.deepEqual(result, { size: raw.length, sha256: hash(raw) });
  const total = data.length + 3 + Buffer.byteLength(entries[3].data);
  assert.deepEqual(progress.at(-1), { done: total, total });
  assert.ok(progress.length > 3);
  const end = raw.length - 22;
  assert.equal(raw.readUInt32LE(end), 0x06054b50);
  assert.equal(raw.readUInt16LE(end + 10), entries.length);
  let pos = raw.readUInt32LE(end + 16);
  for (const entry of entries) {
    assert.equal(raw.readUInt32LE(pos), 0x02014b50);
    assert.equal(raw.readUInt16LE(pos + 8), 0x0800);
    const nameSize = raw.readUInt16LE(pos + 28);
    assert.equal(raw.toString('utf8', pos + 46, pos + 46 + nameSize), entry.name);
    const local = raw.readUInt32LE(pos + 42);
    assert.equal(raw.readUInt32LE(local), 0x04034b50);
    assert.equal(raw.toString('utf8', local + 30, local + 30 + nameSize), entry.name);
    const packed = raw.readUInt32LE(pos + 20);
    assert.equal(raw.readUInt32LE(local + 18), packed);
    const start = local + 30 + nameSize;
    const compressed = raw.subarray(start, start + packed);
    const content = raw.readUInt16LE(pos + 10) === 8 ? inflateRawSync(compressed) : compressed;
    assert.deepEqual(content, entry.file ? data : Buffer.from(entry.data || ''));
    assert.equal(raw.readUInt32LE(local + 14), crc32(content));
    assert.equal(raw.readUInt32LE(pos + 16), crc32(content));
    assert.equal(raw.readUInt32LE(pos + 24), content.length);
    const mode = raw.readUInt16LE(pos + 40);
    assert.equal(mode, entry.file ? 0o100755 : entry.mode || 0o100644);
    pos += 46 + nameSize;
  }
  assert.equal(pos, end);
  await assert.rejects(writeZip(output, entries), { code: 'EEXIST' });
  assert.equal(hash(fs.readFileSync(output)), result.sha256);
});

test('ZIP rejects unsafe names, escaping symlinks, directory sources and changed data', async t => {
  const file = fixture(t);
  const output = file('invalid.zip');
  const row = name => ({ name, data: 'a' });
  for (const name of ['', '..', 'a/../b', '/abs', 'x\\z', 'C:/x', 'a:alt', 'NUL.txt', 'x//z']) {
    await assert.rejects(writeZip(output, [row(name)]), /Unsafe/);
  }
  for (const pair of [['a', 'A'], ['a/b', 'a'], ['a', 'a/b'], ['é', 'e\u0301']]) {
    await assert.rejects(writeZip(output, pair.map(row)), /Duplicate|directory/);
  }
  const link = { name: 'a/b', mode: 0o120777 };
  await assert.rejects(writeZip(output, [{ ...link, data: '../../etc' }]), /Unsafe/);
  await assert.rejects(writeZip(output, [{ ...link, data: '/etc' }]), /Unsafe/);
  await assert.rejects(writeZip(output, [{ name: 'a', file: __dirname }]), /source/);
  await assert.rejects(writeZip(output, [{ ...row('a'), size: 123 }]), /size/);
  await assert.rejects(writeZip(output, [{ ...row('a'), sha256: hash('different') }]), /SHA-256/);
});

test('ZIP64 stores a full entry count beyond the legacy 16-bit limit', async t => {
  const output = fixture(t)('many.zip');
  const entries = Array.from({ length: 65536 }, (_, i) => ({ name: 'data/' + i, data: '' }));
  await writeZip(output, entries);
  const raw = fs.readFileSync(output);
  const end = raw.length - 22;
  const locator = end - 20;
  assert.equal(raw.readUInt16LE(end + 10), 65535);
  assert.equal(raw.readUInt32LE(locator), 0x07064b50);
  const record = Number(raw.readBigUInt64LE(locator + 8));
  assert.equal(raw.readUInt32LE(record), 0x06064b50);
  assert.equal(raw.readBigUInt64LE(record + 32), 65536n);
  const directory = Number(raw.readBigUInt64LE(record + 48));
  assert.equal(raw.readUInt32LE(directory), 0x02014b50);
  assert.equal(directory + Number(raw.readBigUInt64LE(record + 40)), record);
});
