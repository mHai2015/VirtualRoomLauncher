'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: sleep } = require('node:timers/promises');
const { PlatformClient } = require('../app/platform-client.cjs');
const { keygen, publish } = require('../tools/publish.cjs');
const { approveDelivery } = require('../tools/delivery.cjs');
const { createService } = require('../tools/admin/service.cjs');
const { remoteRelease, parseProfile } = require('../tools/remote-release.cjs');
const sample = require('../docs/remote-release.example.json');

function fixture(t, extra) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vrl-remote-'));
  t.after(() => {
    assert.equal(path.dirname(temp), path.resolve(os.tmpdir()));
    assert.match(path.basename(temp), /^vrl-remote-/);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, 'launcher');
  const deliveryRoot = path.join(temp, 'control');
  const policy = path.join(deliveryRoot, 'staging', 'policy.json');
  const feed = path.join(root, 'feed');
  const key = path.join(temp, 'test.pem');
  const pinned = path.join(root, 'publisher.pem');
  keygen({ private: key, public: pinned });
  const localFile = path.join(root, 'launcher.json');
  fs.writeFileSync(localFile, JSON.stringify({ source: 'feed', channel: 'development', version: '1.0',
    build: 1, accountServer: 'http://127.0.0.1:8765', gameDelivery: { environment: 'development' },
    secret: 'never export me', worldAddress: '127.0.0.1:7777' }));
  const profile = structuredClone(sample);
  const products = {};
  for (const { productId, serviceGameId, build, entry } of profile.games) {
    const source = path.join(temp, productId);
    fs.mkdirSync(path.dirname(path.join(source, entry)), { recursive: true });
    fs.writeFileSync(path.join(source, entry), 'inert-stand-in');
    if (extra) fs.writeFileSync(path.join(source, extra), 'Accounts=http://127.0.0.1:8765');
    publish({ key, out: feed, source, id: productId, title: productId, build, entry,
      platform: 'windows', channel: 'beta', version: '1.0' });
    const target = { os: 'windows', arch: 'x64', channel: 'beta' };
    products[serviceGameId] = { productId, targets: [target] };
    approveDelivery({ ...target, policy, source: feed, publicKey: fs.readFileSync(pinned), environment: 'staging',
      productId, build, status: 'active', launchMode: 'sso' });
  }
  return { root, deliveryRoot, feed, policy, profile, localFile, products };
}

test('remote profile rejects local endpoints, hidden credentials, wrong lanes and unsafe native entries', () => {
  const root = path.resolve(__dirname, '..');
  for (const invalid of [
    { accountServer: 'http://localhost:8765' }, { accountServer: 'https://10.0.0.1' },
    { objectOrigin: 'https://cdn.example.org/bucket/' }, { objectOrigin: 'https://localhost' },
    { launcherSource: 'https://user:pass@example.org/' }, { launcherSource: 'https://updates.example.org/x?token=' },
    { launcherSource: null }, { channel: 'stable' }, { environment: 'development' }, { privateKey: 'path' },
    { games: [sample.games[0], sample.games[0]] }, { games: [] }
  ]) assert.throws(() => parseProfile(root, { ...sample, ...invalid }));
  for (const invalid of [{ entry: 'wrapper.exe' }, { entry: 'Game/Binaries/Win64/Other.exe' },
    { worldAddress: 'localhost:7777' }, { worldAddress: '10.0.0.1:7777' },
    { worldAddress: 'game.example.org:7777?token=x' }, { mode: 'local' }, { mode: 'unknown' }]) {
    assert.throws(() => parseProfile(root, { ...sample, games: [{ ...sample.games[0], ...invalid }] }));
  }
  const prod = { ...structuredClone(sample), environment: 'production', channel: 'stable' };
  assert.throws(() => parseProfile(root, prod), /Shipping/);
  for (const game of prod.games) game.entry = game.entry.replace('.exe', '-Win64-Shipping.exe');
  assert.equal(parseProfile(root, prod).gameDelivery.environment, 'production');
});

test('offline export contains only remote public settings and leaves policies and development config intact', async t => {
  const opts = fixture(t);
  const previous = [opts.localFile, opts.policy, path.join(opts.feed, 'catalog.json')].map(file =>
    [file, fs.readFileSync(file)]);
  const result = await remoteRelease(opts);
  assert.equal(result.productsChecked, true);
  assert.equal(result.builds.length, 2);
  assert.equal(result.builds[0].entrySha256, crypto.createHash('sha256').update('inert-stand-in').digest('hex'));
  assert.ok(!fs.existsSync(path.join(opts.root, 'dist')));
  const { file } = await remoteRelease({ ...opts, mode: 'export' });
  const raw = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /127\.0\.0|never export me|PRIVATE KEY|feed|local-data/);
  const config = JSON.parse(raw);
  assert.equal(config.ssoGames.myvirtualroom.worldAddress, opts.profile.games[0].worldAddress);
  assert.equal(config.ssoGames.magictower3d.worldAddress, undefined);
  assert.equal(config.ssoGames.magictower3d.mode, 'local');
  assert.equal(config.accountServer, opts.profile.accountServer);
  for (const [name, expected] of previous) assert.deepEqual(fs.readFileSync(name), expected);
});

test('preflight fails closed on mismatched games, revisions, policies, products and corrupted chunks', async t => {
  const opts = fixture(t);
  await assert.rejects(remoteRelease({ ...opts, products: {} }), /products/);
  const [one, two] = opts.profile.games;
  for (const games of [[one], [one, { ...two, build: 7 }], [one, { ...two, entry: 'App/Binaries/Win64/App.exe' }]]) {
    await assert.rejects(remoteRelease({ ...opts, profile: { ...opts.profile, games } }));
  }
  const dir = path.join(opts.feed, 'chunks');
  fs.writeFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'tampered');
  await assert.rejects(remoteRelease(opts), /corrupt/i);
});

test('preflight validates every non-withdrawn lane before choosing Windows x64 builds', async t => {
  const opts = fixture(t);
  const { policy, feed, root, profile, deliveryRoot } = opts;
  const { productId, build, entry } = profile.games[0];
  const temp = path.dirname(root);
  publish({ key: path.join(temp, 'test.pem'), out: feed, source: path.join(temp, productId),
    id: productId, title: productId, build, entry, platform: 'windows', channel: 'development', version: '1.0' });

  // A legacy operator could approve a real, signed development build alongside both beta games.
  const old = JSON.parse(fs.readFileSync(policy));
  old.catalog = JSON.parse(fs.readFileSync(path.join(feed, 'catalog.json')));
  const extra = { ...old.releases[0], channel: 'development' };
  old.releases.push(extra);
  fs.writeFileSync(policy, JSON.stringify(old));
  for (const mode of ['check', 'export', 'zip']) {
    await assert.rejects(remoteRelease({ ...opts, mode }), /beta/);
  }
  assert.equal(fs.existsSync(path.join(root, 'dist')), false);
  const { handle } = createService({ root, deliveryRoot });
  const staging = (await handle('state')).delivery.find(p => p.environment === 'staging');
  assert.equal(staging.remoteChannel, 'beta');
  assert.match(staging.candidateError, /beta/);
  assert.equal(staging.releases.length, 3);

  // A stopped non-x64 lane is still live for previous owners, so it must use SSO as well.
  Object.assign(extra, { channel: 'beta', arch: 'arm64', status: 'stopped', launchMode: 'legacy' });
  delete extra.launchRevision;
  fs.writeFileSync(policy, JSON.stringify(old));
  await assert.rejects(remoteRelease(opts), /單點登入/);
  // An operator can repair that target in place, or retire it while preserving its legacy mode.
  const fix = { ...extra, policy, source: feed, publicKey: fs.readFileSync(path.join(root, 'publisher.pem')),
    environment: 'staging' };
  approveDelivery({ ...fix, status: 'active', launchMode: 'sso' });
  assert.equal((await remoteRelease(opts)).builds.length, 2);
  assert.equal((await handle('state')).delivery.find(p => p.environment === 'staging').candidateError, undefined);
  extra.channel = 'development';
  fs.writeFileSync(policy, JSON.stringify(old));
  const retired = approveDelivery({ ...fix, channel: extra.channel, status: 'withdrawn' });
  assert.equal(retired.launchMode, 'legacy');
  assert.equal((await remoteRelease(opts)).builds.length, 2);
});

test('remote preflight rejects player save data even if placed inside an otherwise signed package', async t => {
  await assert.rejects(remoteRelease(fixture(t, 'player.sav')), /存檔/);
  await assert.rejects(remoteRelease(fixture(t, 'DefaultGame.ini')), /本機服務/);
});

test('admin worker never accepts operator-supplied filesystem overrides', async t => {
  const { root, deliveryRoot, profile } = fixture(t);
  const service = createService({ root, deliveryRoot });
  await assert.rejects(service.handle('remote', { profile: { environment: '../' }, mode: 'check' }));
  let job = await service.handle('remote', { profile, mode: 'check', feed: 'other', policy: 'other' });
  for (let i = 0; i < 250 && job.state === 'running'; i++) {
    await sleep(20);
    job = await service.handle('job', {});
  }
  assert.equal(job.state, 'done', job.error);
  assert.equal(job.result.builds.length, 2);
});

test('503 maintenance is distinguished from other unavailable or malformed responses', async t => {
  const client = new PlatformClient({ root: __dirname, config: { accountServer: sample.accountServer } });
  let body = JSON.stringify({ error: 'maintenance' });
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 503 }));
  await assert.rejects(client.request('/v1/ready'), { message: 'maintenance', status: 503 });
  for (body of ['bad gateway', '{"error":"unavailable"}', ' '.repeat(4097) + '{"error":"maintenance"}']) {
    await assert.rejects(client.request('/v1/ready'), /service_offline/);
  }
});
