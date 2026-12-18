'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dns = require('node:dns');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const test = require('node:test');
const { keygen, publish, setListed, archiveGame } = require('../tools/publish.cjs');
const { planFeed, validateOnlineSource } = require('../tools/release-feed.cjs');
const { Feed } = require('../app/feed.cjs');
const trust = require('../runtime.cjs');

function fixture(t) {
  const parent = os.tmpdir();
  const root = fs.mkdtempSync(path.join(parent, 'release-plan-'));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(parent));
    assert.ok(path.basename(root).startsWith('release-plan-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const key = path.join(root, 'sign.pem');
  const publisher = path.join(root, 'public.pem');
  const out = path.join(root, 'feed');
  const source = path.join(root, 'game');
  const platform = 'windows';
  const channel = 'stable';
  keygen({ private: key, public: publisher });
  const config = { source: out, publicKey: fs.readFileSync(publisher), platform, channel };
  fs.mkdirSync(source);
  const build = (id, contents, extra = {}) => {
    const entry = 'game.exe';
    fs.writeFileSync(path.join(source, entry), contents);
    return publish({ key, out, source, entry, id, platform, channel, version: '1.0', build: 1, ...extra });
  };
  function launcher() {
    const folder = path.join(root, 'launcher');
    for (const name of ['app/main.cjs', 'ui/index.html']) {
      fs.mkdirSync(path.join(folder, path.dirname(name)), { recursive: true });
      fs.writeFileSync(path.join(folder, name), name);
    }
    return build('launcher', '', { source: folder, entry: 'app/main.cjs' });
  }
  const hide = id => setListed({ key, out, id, listed: false });
  const archive = id => archiveGame({ key, out, id, directory: path.join(root, 'archive') });
  const catalog = () => fs.readFileSync(path.join(out, 'catalog.json'));
  return { config, root, out, build, launcher, hide, archive, catalog };
}

test('offline plan keeps original signature and only matching listed content, deduplicated across games and builds', async t => {
  const { config, root, out, build, launcher, hide, archive, catalog } = fixture(t);
  const base = build('alpha', 'v1', { base: true });
  const latest = build('alpha', 'v2', { build: 2 });
  const shared = build('beta', 'v2');
  build('alpha', 'linux', { platform: 'linux' });
  build('alpha', 'dev', { channel: 'development' });
  build('hidden', 'private');
  build('cold', 'removed');
  hide('hidden');
  hide('cold');
  archive('cold');
  const update = launcher();
  fs.writeFileSync(path.join(out, 'chunks', 'a'.repeat(64)), 'orphan');
  fs.writeFileSync(path.join(out, 'unrelated.pem'), 'excluded');

  const { entries, games, revision, online } = await planFeed(config);
  assert.equal(online, false);
  assert.deepEqual(games, ['alpha', 'beta']);
  const raw = catalog();
  assert.equal(revision, crypto.createHash('sha256').update(raw).digest('hex'));
  assert.deepEqual(entries.find(e => e.name === 'feed/catalog.json').data, raw);
  const expected = new Set(['feed/catalog.json']);
  for (const release of [base, latest, shared, update]) {
    expected.add('feed/' + release.release.manifest);
    for (const item of release.manifest.files) {
      for (const hash of item.chunks) expected.add('feed/chunks/' + hash);
    }
  }
  assert.equal(entries.length, expected.size);
  assert.deepEqual(new Set(entries.map(e => e.name)), expected);

  // Recreate a portable layout using only the plan. The player then resolves
  // the same signed base and update manifests in a completely different folder.
  const destination = path.join(root, '玩家 目錄');
  for (const entry of entries) {
    const target = path.join(destination, entry.name);
    const bytes = entry.data ?? fs.readFileSync(entry.file);
    assert.equal(entry.size, bytes.length);
    assert.equal(entry.sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
  }
  const feed = new Feed(destination, 'feed');
  const payload = trust.verifyCatalog(config, JSON.parse(await feed.read('catalog.json')));
  for (const { release, manifest } of [base, latest, shared, update]) {
    const bytes = await feed.read(release.manifest);
    assert.deepEqual(trust.verifyManifest(config, payload, manifest.id, bytes).data, manifest);
  }
});

test('empty or launcher-only catalog requires explicit permission, with no delisted game files', async t => {
  const { config, build, launcher, hide } = fixture(t);
  build('old', 'private');
  hide('old');
  await assert.rejects(planFeed(config), { code: 'NO_GAMES' });
  const empty = await planFeed({ ...config, allowEmpty: true });
  assert.deepEqual(empty.entries.map(e => e.name), ['feed/catalog.json']);
  assert.deepEqual(empty.games, []);
  launcher();
  await assert.rejects(planFeed(config), { code: 'NO_GAMES' });
  const withUpdate = await planFeed({ ...config, allowEmpty: true });
  assert.deepEqual(withUpdate.games, []);
  assert.ok(withUpdate.entries.some(e => e.name.startsWith('feed/chunks/')));
  build('elsewhere', 'macos', { platform: 'macos' });
  await assert.rejects(planFeed(config), { code: 'NO_GAMES' });
});

test('local plans reject stale snapshots, tampered metadata, linked folders and incomplete downloads', async t => {
  const { config, out, build, catalog } = fixture(t);
  const { manifest, release } = build('alpha', 'test');
  const { revision } = await planFeed(config);
  build('beta', 'new-game');
  await assert.rejects(planFeed({ ...config, expectedRevision: revision }), /changed/i);
  const folder = path.join(out, 'chunks');
  const original = fs.lstatSync;
  const mock = t.mock.method(fs, 'lstatSync', (file, options) => file === folder
    ? { isSymbolicLink: () => true, isDirectory: () => false } : original(file, options));
  await assert.rejects(planFeed(config), /linked/i);
  mock.mock.restore();
  const chunk = path.join(folder, manifest.files[0].chunks[0]);
  fs.writeFileSync(chunk, 'truncated download');
  await assert.rejects(planFeed(config), /invalid release object/i);
  fs.writeFileSync(chunk, 'test');
  fs.writeFileSync(path.join(out, release.manifest), 'damaged');
  await assert.rejects(planFeed(config), /corrupt/i);
  const forged = JSON.parse(catalog());
  forged.payload.games[0].title = 'changed';
  fs.writeFileSync(path.join(out, 'catalog.json'), JSON.stringify(forged));
  await assert.rejects(planFeed(config), /signature/i);
});

test('online plan reads only the direct HTTPS catalog, checks publisher and leaves no embedded feed', async t => {
  const { config, build, catalog } = fixture(t);
  build('alpha', 'game');
  const source = 'https://cdn.example.org/games';
  let raw = catalog();
  let statusCode = 200;
  const get = t.mock.method(https, 'get', (url, options, respond) => {
    assert.equal(url.href, source + '/catalog.json');
    assert.equal(options.agent, false);
    assert.equal(typeof options.lookup, 'function');
    const response = Readable.from([raw]);
    response.statusCode = statusCode;
    respond(response);
    return new EventEmitter();
  });
  const options = { ...config, source };
  const plan = await planFeed(options);
  assert.equal(get.mock.callCount(), 1);
  assert.deepEqual(plan.entries, []);
  assert.deepEqual(plan.games, ['alpha']);
  assert.equal(plan.online, true);
  assert.equal(plan.revision, crypto.createHash('sha256').update(raw).digest('hex'));
  await assert.rejects(planFeed({ ...options, channel: 'development' }), { code: 'NO_GAMES' });
  raw = Buffer.from(JSON.stringify({ payload: JSON.parse(raw).payload, signature: '' }));
  await assert.rejects(planFeed(options), /signature/i);
  raw = Buffer.alloc(4 * 1024 * 1024 + 1);
  await assert.rejects(planFeed(options), /oversized/i);
  statusCode = 302;
  await assert.rejects(planFeed(options), /HTTP 302/);
  assert.equal(get.mock.callCount(), 5);
});

test('HTTPS socket lookup rejects private and mixed DNS answers at connection time', async t => {
  const { config, build, catalog } = fixture(t);
  build('alpha', 'game');
  const options = { ...config, source: 'https://cdn.example.org/games' };
  const publicIP = { family: 4, address: '8.8.8.8' };
  let records = [publicIP];
  const lookup = t.mock.method(dns, 'lookup', (host, query, callback) => {
    assert.equal(host, 'cdn.example.org');
    assert.equal(query.all, true);
    queueMicrotask(() => callback(null, records));
  });
  let all = false;
  t.mock.method(https, 'get', (url, opts, respond) => {
    const req = new EventEmitter();
    opts.lookup(url.hostname, { all }, (error, address, family) => {
      if (error) return req.emit('error', error);
      assert.deepEqual(all ? address : [{ address, family }], [publicIP]);
      const response = Readable.from([catalog()]);
      response.statusCode = 200;
      respond(response);
    });
    return req;
  });
  await planFeed(options);
  all = true;
  await planFeed(options);
  records = [{ family: 6, address: '::ffff:127.0.0.1' }];
  await assert.rejects(planFeed(options), /公開網路/);
  records = [publicIP, { family: 4, address: '192.168.1.52' }];
  await assert.rejects(planFeed(options), /公開網路/);
  assert.equal(lookup.mock.callCount(), 4);
});

test('reject private or malformed download addresses before any request', async t => {
  const get = t.mock.method(https, 'get', () => { throw new Error('Unexpected network request'); });
  assert.equal(validateOnlineSource('https://CDN.example.org/Updates'), 'https://cdn.example.org/Updates/');
  assert.equal(validateOnlineSource('https://[2606:4700:4700::1111]/'), 'https://[2606:4700:4700::1111]/');
  for (const source of [
    'http://cdn.example.org', 'https://admin:pass@cdn.example.org', 'https://cdn.example.org/?key=123',
    'https://cdn.example.org/#test', 'https://cdn.example.org/catalog.json', 'https://foo..bar',
    'https:///games', 'https://localhost', 'https://LOCALHOST.', 'https://dev.local', 'https://a.localhost',
    'https://127.0.0.1:8080', 'https://127.1', 'https://0x7f000001', 'https://10.1.2.3',
    'https://192.168.1.1', 'https://172.16.1.1', 'https://169.254.169.254',
    'https://[::1]', 'https://[::ffff:127.0.0.1]', 'https://[fd00::1]', 'https://[fe80::1]'
  ]) {
    await assert.rejects(planFeed({ source, platform: 'windows', channel: 'stable' }), /HTTPS/, source);
  }
  assert.equal(get.mock.callCount(), 0);
});
