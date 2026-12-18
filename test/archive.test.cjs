'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { keygen, inspectCatalog, publish, setListed, archiveGame, restoreGame } = require('../tools/publish.cjs');

const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const chunk = text => 'chunks/' + sha(text);

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-archive-'));
  t.after(() => {
    assert.equal(path.dirname(temp), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('vr-archive-'));
    fs.rmSync(temp, { recursive: true, force: true });
  });

  const key = path.join(temp, 'keys', 'operator.pem');
  const pinned = path.join(temp, 'public.pem');
  keygen({ private: key, public: pinned });
  const publicKey = fs.readFileSync(pinned);
  const out = path.join(temp, 'feed');
  const directory = path.join(temp, '離線備份 Night Sky');
  const options = { key, publicKey, out, directory, id: 'night-sky' };
  function build(id, binaries, settings = {}) {
    const source = fs.mkdtempSync(path.join(temp, 'package-'));
    const files = id === 'launcher' ? ['app/main.cjs', 'ui/index.html'] : ['play.exe', 'map.pak', 'art.pak', 'ui.pak'];
    binaries.forEach((data, i) => {
      const file = path.join(source, files[i]);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
    });
    return publish({ ...options, id, source, entry: files[0], platform: 'windows', channel: 'stable',
      build: 1, version: '1.0.0', ...settings }).release;
  }
  const read = () => inspectCatalog({ out, publicKey });
  const hide = (id = options.id) => setListed({ ...options, id, listed: false });
  return { options, read, build, hide };
}

test('archive holds every build independently and reclaims only exclusive objects', t => {
  const { options, build, read, hide } = fixture(t);
  const { id, out, publicKey } = options;
  build('launcher', ['bootstrap', 'shared-ui']);
  build('ocean', ['ocean-app', 'shared-map']);
  build('meadow', ['meadow-app', 'shared-art']);
  hide('meadow');
  const releases = [
    build(id, ['first', 'shared-map', 'shared-art', 'shared-ui'], { base: true }),
    build(id, ['latest', 'shared-map'], { build: 2, version: '1.1.0' }),
    build(id, ['native'], { platform: 'linux', channel: 'beta' })
  ];
  hide();
  const before = read();
  const progress = [];
  const result = archiveGame({ ...options, expectedRevision: before.revision, onProgress: step => progress.push(step) });
  const { directory, bytes } = result;
  const archived = read().payload;
  const game = archived.unlisted.find(g => g.id === id);
  assert.deepEqual(archived.games, before.payload.games);
  assert.deepEqual(archived.unlisted[0], before.payload.unlisted[0]);
  assert.equal(path.dirname(directory), fs.realpathSync(options.directory));
  assert.equal(path.basename(directory), game.archive.folder);
  assert.ok(game.archive.folder.startsWith(id + '-'));
  assert.ok(Number.isFinite(Date.parse(game.archive.createdAt)));
  assert.ok(!JSON.stringify(archived).includes('離線備份'));
  assert.ok(!JSON.stringify(archived).includes('operator.pem'));
  const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'archive.json')));
  assert.ok(crypto.verify(null, Buffer.from(JSON.stringify(receipt.payload)), publicKey,
    Buffer.from(receipt.signature, 'base64')));
  assert.deepEqual(receipt.payload.game, game);

  const exclusive = [...releases.map(r => r.manifest), ...['first', 'latest', 'native'].map(chunk)];
  const shared = ['shared-map', 'shared-art', 'shared-ui'].map(chunk);
  for (const item of [...exclusive, ...shared]) {
    const data = fs.readFileSync(path.join(directory, item));
    assert.equal(sha(data), path.basename(item, '.json'));
    assert.equal(fs.existsSync(path.join(out, item)), shared.includes(item));
  }
  for (const other of ['bootstrap', 'ocean-app', 'meadow-app']) {
    assert.ok(!fs.existsSync(path.join(directory, chunk(other))));
    assert.ok(fs.existsSync(path.join(out, chunk(other))));
  }
  const sum = items => items.reduce((n, item) => n + fs.statSync(path.join(directory, item)).size, 0);
  assert.equal(result.removedBytes, sum(exclusive));
  assert.equal(result.cleanupFailures, 0);
  assert.equal(bytes, sum([...exclusive, ...shared]));
  assert.deepEqual(progress.at(-1), { done: bytes, total: bytes });

  // A different removable drive or mount point must work without editing the feed.
  const relocated = path.join(path.dirname(options.directory), 'alternate', game.archive.folder);
  fs.cpSync(directory, relocated, { recursive: true });
  const restored = restoreGame({ ...options, directory: relocated });
  assert.equal(restored.bytes, bytes);
  assert.equal(restored.removedBytes, 0);
  assert.deepEqual(read().payload, before.payload);
  for (const item of [...exclusive, ...shared]) {
    assert.deepEqual(fs.readFileSync(path.join(out, item)), fs.readFileSync(path.join(relocated, item)));
  }
  setListed({ ...options, listed: true });
  assert.deepEqual(read().payload.games.find(g => g.id === id).releases, releases);
});

test('only unlisted games can move, using separate paths, the trusted key, current revision and writer lock', t => {
  const { options, build, read, hide } = fixture(t);
  const { id, out } = options;
  build(id, ['play']);
  const listed = read();
  assert.throws(() => archiveGame(options), /unlisted/i);
  assert.deepEqual(read(), listed);
  hide();
  const hidden = read();
  assert.throws(() => archiveGame({ ...options, expectedRevision: listed.revision }), /changed/i);
  assert.throws(() => archiveGame({ ...options, id: 'launcher' }), /reserved/i);
  assert.throws(() => archiveGame({ ...options, id: 'unknown' }), /unlisted/i);
  assert.throws(() => restoreGame(options), /not archived/i);
  for (const directory of [out, path.join(out, 'archive'), path.dirname(out)]) {
    assert.throws(() => archiveGame({ ...options, directory }), /disjoint/i);
  }
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => archiveGame({ ...options, publicKey: other }), /does not match/i);
  const lock = path.join(out, '.publish.lock');
  fs.writeFileSync(lock, 'publishing');
  assert.throws(() => archiveGame(options), /EEXIST/);
  assert.equal(fs.readFileSync(lock, 'utf8'), 'publishing');
  fs.unlinkSync(lock);
  assert.deepEqual(read(), hidden);
  assert.ok(!fs.existsSync(options.directory));
  const { directory } = archiveGame(options);
  const archived = read();
  assert.throws(() => archiveGame(options), /already archived/i);
  assert.throws(() => setListed({ ...options, listed: true }), /restore/i);
  assert.throws(() => restoreGame({ ...options, directory, expectedRevision: hidden.revision }), /changed/i);
  assert.deepEqual(read(), archived);
});

test('missing objects, unknown ownership and interrupted transfer leave original catalog and files in place', t => {
  const { options, build, read, hide } = fixture(t);
  const { out, id } = options;
  const first = build(id, ['game', 'world']);
  const second = build('player', ['other', 'world']);
  hide();
  const before = read();
  for (const relative of [first.manifest, second.manifest, chunk('game')]) {
    const file = path.join(out, relative);
    const bytes = fs.readFileSync(file);
    fs.unlinkSync(file);
    assert.throws(() => archiveGame(options), /missing/i);
    assert.deepEqual(read(), before);
    fs.writeFileSync(file, bytes);
  }
  assert.throws(() => archiveGame({ ...options, onProgress() { throw new Error('disk removed'); } }), /disk removed/);
  assert.deepEqual(read(), before);
  assert.ok(!fs.existsSync(path.join(out, '.publish.lock')));
  for (const relative of [first.manifest, second.manifest, chunk('world'), chunk('game'), chunk('other')]) {
    assert.equal(sha(fs.readFileSync(path.join(out, relative))), path.basename(relative, '.json'));
  }
  setListed({ ...options, listed: true });
});

test('cross-game, forged and corrupt archives cannot replace a signed entry', t => {
  const { options, build, read, hide } = fixture(t);
  const release = build(options.id, ['game', 'world']);
  build('other', ['other']);
  hide();
  hide('other');
  const { directory } = archiveGame(options);
  const other = archiveGame({ ...options, id: 'other' });
  const before = read();
  assert.throws(() => restoreGame({ ...options, directory: other.directory }));
  assert.deepEqual(read(), before);
  for (const relative of ['archive.json', release.manifest, chunk('world')]) {
    const file = path.join(directory, relative);
    const bytes = fs.readFileSync(file);
    if (relative === 'archive.json') {
      const receipt = JSON.parse(bytes);
      receipt.signature = Buffer.alloc(64).toString('base64');
      fs.writeFileSync(file, JSON.stringify(receipt));
    } else {
      fs.writeFileSync(file, Buffer.alloc(bytes.length, 0x61));
    }
    assert.throws(() => restoreGame({ ...options, directory }), /signature|corrupt/i);
    assert.deepEqual(read(), before);
    fs.writeFileSync(file, bytes);
  }
  restoreGame({ ...options, directory });
  setListed({ ...options, listed: true });
  assert.equal(read().payload.games[0].id, options.id);
});

test('a failed catalog swap keeps sources, and cleanup warnings preserve a recoverable archive', t => {
  const { options, build, read, hide } = fixture(t);
  const { out, id } = options;
  const release = build(id, ['only-copy']);
  hide();
  const before = read();
  const catalog = path.join(fs.realpathSync(out), 'catalog.json');
  const originalRename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === catalog) throw new Error('catalog unavailable');
    originalRename(from, to);
  });
  assert.throws(() => archiveGame(options), /catalog unavailable/);
  fail.mock.restore();
  assert.deepEqual(read(), before);
  const retained = path.join(fs.realpathSync(out), chunk('only-copy'));
  assert.ok(fs.existsSync(retained));
  assert.ok(fs.existsSync(path.join(out, release.manifest)));

  const originalUnlink = fs.unlinkSync;
  const busy = t.mock.method(fs, 'unlinkSync', file => {
    if (file === retained) throw new Error('busy');
    originalUnlink(file);
  });
  const { directory, cleanupFailures } = archiveGame(options);
  busy.mock.restore();
  assert.equal(cleanupFailures, 1);
  assert.ok(fs.existsSync(retained));
  assert.equal(read().payload.unlisted[0].archive.folder, path.basename(directory));
  restoreGame({ ...options, directory });
  assert.deepEqual(read().payload, before.payload);
});

test('loss of the signed receipt at commit prevents cleanup of original objects', t => {
  const { options, build, read, hide } = fixture(t);
  const release = build(options.id, ['retained']);
  hide();
  const originalRename = fs.renameSync;
  const swap = t.mock.method(fs, 'renameSync', (from, to) => {
    originalRename(from, to);
    if (path.basename(to) === 'catalog.json') {
      const { folder } = read().payload.unlisted[0].archive;
      fs.renameSync(path.join(options.directory, folder, 'archive.json'),
        path.join(options.directory, folder, 'offline.json'));
    }
  });
  const result = archiveGame(options);
  swap.mock.restore();
  assert.equal(result.removedBytes, 0);
  assert.ok(result.cleanupFailures > 0);
  assert.ok(fs.existsSync(path.join(options.out, release.manifest)));
  assert.ok(fs.existsSync(path.join(options.out, chunk('retained'))));
});

test('CLI archive and restore preserve an existing destination and require a separate relist', t => {
  const { options, build, read, hide } = fixture(t);
  const { id, key, out, directory } = options;
  build(id, ['CLI']);
  hide();
  const before = read();
  fs.mkdirSync(directory);
  const existing = path.join(directory, 'unrelated.txt');
  fs.writeFileSync(existing, 'do not overwrite');
  const run = (action, folder) => execFileSync(process.execPath, [path.join(__dirname, '../tools/publish.cjs'),
    action, '--id', id, '--key', key, '--out', out, '--directory', folder], { windowsHide: true });
  run('archive', directory);
  const archive = path.join(directory, read().payload.unlisted[0].archive.folder);
  run('restore', archive);
  assert.deepEqual(read().payload, before.payload);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'do not overwrite');
  assert.ok(fs.existsSync(path.join(archive, 'archive.json')));
});
