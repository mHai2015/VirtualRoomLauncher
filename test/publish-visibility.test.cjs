'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { keygen, inspectCatalog, preview, publish, setListed } = require('../tools/publish.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-publisher-'));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('launcher-publisher-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const key = path.join(root, 'private.pem');
  const pinned = path.join(root, 'public.pem');
  keygen({ private: key, public: pinned });
  const publicKey = fs.readFileSync(pinned);
  const out = path.join(root, 'nested', 'feed');
  const source = path.join(root, 'package');
  const entry = 'game.exe';
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, entry), 'game');
  const options = { out, key, publicKey, source, entry, id: 'meadow', title: '草原',
    platform: 'windows', channel: 'development', version: '1.0.0', build: 5 };
  const file = path.join(out, 'catalog.json');
  return { options, file, read: () => inspectCatalog({ out, publicKey }) };
}

test('preview filters the inventory without writing, pins the key and detects changed source files', t => {
  const { options, read } = fixture(t);
  const { out, source, entry } = options;
  assert.deepEqual(read(), { payload: { schema: 1, games: [] }, revision: 'empty' });
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => preview({ ...options, publicKey: other }), /does not match/);
  assert.throws(() => preview({ ...options, mode: 'update' }), /does not exist/);
  assert.throws(() => preview({ ...options, entry: '../game.exe' }), /Missing/);
  assert.throws(() => preview({ ...options, out: path.join(source, 'feed') }), /disjoint/);
  fs.writeFileSync(path.join(source, 'game.PDB'), 'not included');
  const first = preview(options);
  assert.equal(first.size, 4);
  assert.equal(first.fileCount, 1);
  assert.equal(first.entry, entry);
  assert.equal(fs.existsSync(path.dirname(out)), false);
  assert.equal(fs.existsSync(path.join(source, 'feed')), false);

  fs.writeFileSync(path.join(source, 'notes'), 'more!');
  assert.throws(() => publish({ ...options, expectedSourceRevision: first.sourceRevision }), /Source changed/);
  assert.equal(read().revision, 'empty');
  const current = preview(options);
  const progress = [];
  const { release } = publish({ ...options, expectedSourceRevision: current.sourceRevision,
    mode: 'create', expectedRevision: 'empty', onProgress: data => progress.push(data) });
  assert.deepEqual(progress, [{ done: 4, total: 9 }, { done: 9, total: 9 }]);
  assert.equal(release.size, current.size);
  assert.equal(current.fileCount, 2);
});

test('all writers respect catalog revisions, lock ownership and build order per release lane', t => {
  const { options, file, read } = fixture(t);
  publish(options);
  const first = read();
  assert.equal(first.revision, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  const next = { ...options, build: 6, expectedRevision: first.revision };
  assert.throws(() => preview({ ...next, mode: 'create' }), /already exists/);
  assert.throws(() => publish({ ...options, build: 4 }), /increase/);
  const lock = path.join(options.out, '.publish.lock');
  fs.writeFileSync(lock, 'other writer');
  assert.throws(() => publish(next), /EEXIST/);
  assert.throws(() => setListed({ ...next, listed: false }), /EEXIST/);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'other writer');
  fs.unlinkSync(lock);
  assert.deepEqual(read(), first);
  publish({ ...next, channel: 'beta', build: 1, mode: 'update' });
  const second = read();
  assert.throws(() => preview(next), /Catalog changed/);
  assert.throws(() => publish(next), /Catalog changed/);
  assert.throws(() => setListed({ ...next, listed: false }), /Catalog changed/);
  assert.throws(() => setListed({ ...options, id: 'launcher', listed: false }), /reserved/);
  assert.throws(() => setListed({ ...options, id: 'unknown', listed: false }), /not found/);
  assert.equal(fs.existsSync(lock), false);
  assert.deepEqual(read(), second);
});

test('CLI unlist and relist preserve all builds, channels, other games and the launcher', t => {
  const { options, read } = fixture(t);
  const { source, key, out, id } = options;
  const otherSource = path.join(path.dirname(source), 'payload');
  fs.mkdirSync(path.join(otherSource, 'app'), { recursive: true });
  fs.mkdirSync(path.join(otherSource, 'ui'));
  fs.writeFileSync(path.join(otherSource, 'app/main.cjs'), 'fixture');
  fs.writeFileSync(path.join(otherSource, 'ui/index.html'), 'fixture');
  publish({ ...options, source: otherSource, id: 'launcher', entry: 'app/main.cjs' });
  publish({ ...options, id: 'room' });
  publish({ ...options, base: true });
  publish({ ...options, build: 6 });
  publish({ ...options, channel: 'beta' });
  const before = read();
  const cli = command => execFileSync(process.execPath, [path.join(__dirname, '../tools/publish.cjs'),
    command, '--id', id, '--out', out, '--key', key]);
  cli('unlist');
  const hidden = read();
  assert.deepEqual(hidden.payload.games, before.payload.games.slice(0, 2));
  assert.deepEqual(hidden.payload.unlisted, before.payload.games.slice(2));
  assert.throws(() => publish({ ...options, build: 7 }), /unlisted/);
  assert.throws(() => setListed({ ...options, listed: false }), /not found/);
  publish({ ...options, id: 'room', build: 6 });
  const room = read().payload.games[1];
  cli('relist');
  assert.deepEqual(read().payload.games, [before.payload.games[0], room, before.payload.games[2]]);
  assert.equal(read().payload.unlisted, undefined);
});

test('damaged manifests and chunks block restoration and leave the signed archive untouched', t => {
  const { options, read } = fixture(t);
  const { release, manifest } = publish(options);
  setListed({ ...options, listed: false });
  const hidden = read();
  for (const relative of [release.manifest, 'chunks/' + manifest.files[0].chunks[0]]) {
    const file = path.join(options.out, relative);
    const original = fs.readFileSync(file);
    fs.writeFileSync(file, 'corrupt');
    assert.throws(() => setListed({ ...options, listed: true }), /corrupt/i);
    assert.deepEqual(read(), hidden);
    fs.writeFileSync(file, original);
  }
  setListed({ ...options, listed: true });
  assert.deepEqual(read().payload.games, hidden.payload.unlisted);
});

test('archives require valid signatures and IDs unique across active and unlisted titles', t => {
  const { options, file, read } = fixture(t);
  const { catalog } = publish(options);
  catalog.payload.unlisted = catalog.payload.games;
  fs.writeFileSync(file, JSON.stringify(catalog));
  assert.throws(read, /verify existing/);
  assert.throws(() => setListed({ ...options, listed: false }), /verify existing/);
  catalog.signature = crypto.sign(null, Buffer.from(JSON.stringify(catalog.payload)),
    fs.readFileSync(options.key)).toString('base64');
  fs.writeFileSync(file, JSON.stringify(catalog));
  assert.throws(read, /duplicate/);
  assert.throws(() => publish({ ...options, build: 6 }), /duplicate/);
});
