'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { keygen, publish } = require('../tools/publish.cjs');

const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const tool = path.resolve(__dirname, '../tools/publish.cjs');

function fixture(t, cli = false) {
  const root = fs.mkdtempSync(path.join(__dirname, 'publish-test-'));
  t.after(() => {
    assert.equal(path.dirname(root), __dirname);
    assert.ok(path.basename(root).startsWith('publish-test-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const keys = { private: path.join(root, 'private.pem'), public: path.join(root, 'public.pem') };
  if (cli) execFileSync(process.execPath, [tool, 'keygen', '--private', keys.private, '--public', keys.public]);
  else keygen(keys);
  const opts = {
    key: keys.private, out: path.join(root, 'feed'), source: path.join(root, 'UE stage'),
    id: 'room', title: 'My Virtual Room', description: '小屋', entry: 'Room/Binaries/room.exe',
    platform: 'windows', channel: 'stable', version: '1.0.0', build: 1
  };
  const write = (name, contents) => {
    const file = path.join(opts.source, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  write(opts.entry, 'test fixture');
  return { root, keys, opts, write, catalog: () => fs.readFileSync(path.join(opts.out, 'catalog.json')) };
}

test('publish CLI signs catalog, hashes raw manifest and excludes development artifacts', t => {
  const { keys, opts, write, catalog } = fixture(t, true);
  for (const name of ['Room/Saved/Config/a.ini', 'Room/debug.PDB', 'UserEngine.ini', '.env.local',
    'private.pem', 'game.sqlite3-wal', 'a.tmp', 'Manifest_DebugFiles_Win64.txt']) write(name, 'local only');
  write('Room/空檔', '');
  const args = Object.entries(opts).flatMap(([key, value]) => ['--' + key, String(value)]);
  execFileSync(process.execPath, [tool, 'publish', ...args, '--base']);
  const { payload, signature } = JSON.parse(catalog());
  assert.equal(payload.games[0].description, '小屋');
  assert.ok(crypto.verify(null, Buffer.from(JSON.stringify(payload)), fs.readFileSync(keys.public),
    Buffer.from(signature, 'base64')));
  const release = payload.games[0].releases[0];
  assert.equal(release.base, true);
  const raw = fs.readFileSync(path.join(opts.out, release.manifest));
  assert.equal(hash(raw), release.sha256);
  const { files } = JSON.parse(raw);
  assert.deepEqual(files.map(f => f.path), [opts.entry, 'Room/空檔']);
  assert.equal(files[0].executable, true);
  assert.deepEqual(files[1].chunks, []);
  assert.equal(files[1].sha256, hash(''));
  assert.equal(release.size, 12);
});

test('4 MiB chunks deduplicate across builds and reassemble byte-for-byte', t => {
  const { opts, write } = fixture(t);
  const prefix = Buffer.alloc(4 * 1024 * 1024, 0xaa);
  write('game.ucas', Buffer.concat([prefix, Buffer.from('old')]));
  const a = publish({ ...opts, base: true });
  const updated = Buffer.concat([prefix, Buffer.from('new!')]);
  write('game.ucas', updated);
  const b = publish({ ...opts, build: 2, version: '1.1.0' });
  const [first, second] = [a, b].map(r => r.manifest.files.find(f => f.path === 'game.ucas'));
  assert.equal(first.chunks[0], hash(prefix));
  assert.equal(first.chunks[0], second.chunks[0]);
  assert.notEqual(first.chunks[1], second.chunks[1]);
  const chunks = path.join(opts.out, 'chunks');
  assert.equal(fs.readdirSync(chunks).length, 4);
  assert.deepEqual(Buffer.concat(second.chunks.map(c => fs.readFileSync(path.join(chunks, c)))), updated);
  assert.equal(second.sha256, hash(updated));
  assert.deepEqual(b.catalog.payload.games[0].releases.map(r => r.base), [true, false]);
});

test('retain separate channel, platform and game histories with one base per lane', t => {
  const { opts, write, catalog } = fixture(t);
  publish({ ...opts, base: true });
  publish({ ...opts, base: true, channel: 'beta' });
  const mac = 'Room.app/Contents/MacOS/Room';
  write(mac, 'native binary');
  publish({ ...opts, platform: 'macos', entry: mac });
  publish({ ...opts, id: 'example', platform: 'linux' });
  const { payload } = publish({ ...opts, build: 2, base: true }).catalog;
  assert.equal(payload.games.length, 2);
  assert.deepEqual(payload.games[0].releases.map(r => r.base), [false, true, false, true]);
  const before = catalog();
  assert.throws(() => publish(opts), /already published/);
  assert.deepEqual(catalog(), before);
});

test('reject key replacement, feed tampering, linked directories and escaped paths', t => {
  const { opts, keys, write, catalog, root } = fixture(t);
  assert.throws(() => keygen(keys), /overwrite/);
  assert.throws(() => publish({ ...opts, entry: '../room.exe' }), /Missing/);
  assert.throws(() => publish({ ...opts, out: opts.source }), /disjoint/);
  const link = path.join(opts.source, 'escape');
  const other = path.join(root, 'outside');
  fs.mkdirSync(other);
  try {
    fs.symlinkSync(other, link, 'junction');
    assert.throws(() => publish(opts), /Unsafe link/);
    fs.unlinkSync(link);
  } catch (error) {
    if (error.code !== 'EPERM' || error.syscall !== 'symlink') throw error;
    // Restricted Windows runners can prohibit junctions. Inject the same lstat result.
    t.diagnostic('Runner blocked junction creation. Testing the symbolic-link branch with a stub.');
    write('escape', 'fixture');
    const real = fs.lstatSync;
    const mock = t.mock.method(fs, 'lstatSync', (file, ...args) =>
      file === link ? { isDirectory: () => false, isFile: () => false } : real(file, ...args));
    assert.throws(() => publish(opts), /Unsafe link/);
    mock.mock.restore();
  }
  publish(opts);
  write('old-backup.txt', '-----BEGIN PRIVATE KEY-----');
  assert.throws(() => publish({ ...opts, build: 2 }), /Private key/);
  const original = JSON.parse(catalog());
  original.payload.games[0].title = 'Edited';
  fs.writeFileSync(path.join(opts.out, 'catalog.json'), JSON.stringify(original));
  assert.throws(() => publish({ ...opts, build: 2 }), /verify existing/);
});

test('publish only staged launcher app and ui, fail without replacing catalog on corrupt chunk', t => {
  const { opts, write, catalog } = fixture(t);
  const launcher = { ...opts, id: 'launcher', entry: 'app/main.cjs', source: path.join(opts.source, 'payload') };
  write('payload/app/main.cjs', 'module.exports = {};');
  assert.throws(() => publish(launcher), /launcher dist/);
  write('payload/ui/index.html', 'Virtual Room');
  const result = publish(launcher);
  const before = catalog();
  fs.writeFileSync(path.join(opts.out, 'chunks', result.manifest.files[0].chunks[0]), 'broken');
  assert.throws(() => publish({ ...launcher, build: 2 }), /Corrupt/);
  assert.deepEqual(catalog(), before);
});
