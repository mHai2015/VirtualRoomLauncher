'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const { Readable } = require('node:stream');
const crypto = require('node:crypto');
const { inflateRawSync } = require('node:zlib');
const { buildRelease } = require('../tools/release.cjs');
const { remoteRelease } = require('../tools/remote-release.cjs');
const { approveDelivery } = require('../tools/delivery.cjs');
const { keygen, publish, setListed } = require('../tools/publish.cjs');
const { Library } = require('../app/library.cjs');
const trust = require('../runtime.cjs');

// Use small, inert runtime stand-ins. macOS requires a genuine signed framework.
const desktop = process.platform === 'win32' || process.platform === 'linux';
const run = (title, fn) => test(title, { skip: !desktop }, fn);
function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vrl-release-test-'));
  t.after(() => {
    assert.equal(path.dirname(temp), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('vrl-release-test-'));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, 'source');
  const version = '1.2.3';
  const runtime = path.join(root, 'dist', process.platform + '-' + process.arch);
  const dir = path.join(root, 'dist/releases');
  fs.mkdirSync(path.join(runtime, 'locales'), { recursive: true });
  const binary = process.platform === 'win32' ? 'VirtualRoomLauncher.exe' : 'VirtualRoomLauncher';
  const files = [binary, 'LICENSE', 'LICENSES.chromium.html', 'chrome_100_percent.pak', 'chrome_200_percent.pak',
    'icudtl.dat', 'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader_icd.json',
    'd3dcompiler_47.dll', 'dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll', 'vk_swiftshader.dll', 'vulkan-1.dll',
    'libffmpeg.so', 'libvk_swiftshader.so', 'libvulkan.so.1', 'chrome_crashpad_handler', 'chrome-sandbox', 'locales/en-US.pak'];
  for (const name of files) fs.writeFileSync(path.join(runtime, name), 'runtime');
  fs.writeFileSync(path.join(runtime, 'version'), require('../package.json').devDependencies.electron);
  for (const name of ['bootstrap.cjs', 'runtime.cjs', 'package.json', 'app', 'ui']) {
    fs.cpSync(path.join(__dirname, '..', name), path.join(root, name), { recursive: true });
  }
  for (const folder of [runtime, path.join(root, 'ui'), path.join(root, 'app')]) {
    fs.writeFileSync(path.join(folder, 'never-ship.pem'), 'unrelated file');
  }
  fs.writeFileSync(path.join(root, 'launcher.json'), JSON.stringify({
    channel: 'development', version, build: 3, source: 'local-data', ignored: 'do not include',
    accountServer: 'https://accounts.example.org'
  }));
  const key = path.join(temp, 'test.pem');
  keygen({ private: key, public: path.join(root, 'publisher.pem') });
  const source = path.join(temp, 'build');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'sample'), 'game');
  const out = path.join(root, 'local-data');
  const options = { id: 'sample', title: 'My Game', key, out, source, entry: 'sample',
    platform: trust.platform, channel: 'development', version: '1.0', build: 1 };
  const { manifest } = publish(options);
  return { temp, root, options, dir, manifest, binary };
}

// Parse the small test archive directly so a bare Node checkout can exercise
// package -> relocation -> signed catalog -> installation without a ZIP utility.
function unpack(result, dest) {
  const raw = fs.readFileSync(result.file);
  assert.equal(result.size, raw.length);
  const digest = crypto.createHash('sha256').update(raw).digest('hex');
  assert.equal(fs.readFileSync(result.checksumFile, 'utf8'), digest + '  ' + path.basename(result.file) + '\n');
  let pos = 0;
  while (raw.readUInt32LE(pos) === 0x04034b50) {
    const length = raw.readUInt16LE(pos + 26);
    const name = raw.toString('utf8', pos + 30, pos + 30 + length);
    const start = pos + 30 + length + raw.readUInt16LE(pos + 28);
    const end = start + raw.readUInt32LE(pos + 18);
    const data = raw.subarray(start, end);
    const file = path.resolve(dest, name);
    assert.ok(file.startsWith(dest + path.sep));
    assert.ok(!/never-ship|node_modules|release\.cjs|tools\/|test\//.test(name));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, raw.readUInt16LE(pos + 8) === 8 ? inflateRawSync(data) : data);
    pos = end;
  }
  assert.equal(raw.readUInt32LE(pos), 0x02014b50);
  return path.join(dest, 'VirtualRoomLauncher');
}

run('an extracted offline release installs after the publisher directory moves', async t => {
  const { root, temp, binary } = fixture(t);
  const result = await buildRelease({ root });
  assert.deepEqual(result.games, ['sample']);
  const folder = unpack(result, path.join(temp, '玩家 電腦'));
  fs.renameSync(root, root + '-moved');
  assert.ok(fs.existsSync(path.join(folder, binary)));
  const base = path.join(folder, 'resources/app');
  const config = JSON.parse(fs.readFileSync(path.join(base, 'launcher.json')));
  assert.equal(config.ignored, undefined);
  assert.equal(config.accountServer, 'https://accounts.example.org');
  assert.equal(typeof require(path.join(base, 'app/main.cjs')).start, 'function');
  assert.equal(fs.existsSync(path.join(base, 'publishing')), false);
  assert.equal(fs.existsSync(path.join(base, 'tools')), false);
  assert.ok(fs.existsSync(path.join(base, 'app/platform-client.cjs')));
  assert.ok(fs.existsSync(path.join(base, 'app/browser-login.cjs')));
  assert.equal(path.resolve(base, config.source), path.join(folder, 'feed'));
  config.platform = trust.platform;
  config.publicKey = fs.readFileSync(path.join(base, 'publisher.pem'));
  const context = { trust, base, root: path.join(temp, 'library'), config };
  context.application = trust.chooseApplication(context);
  const library = new Library(context);
  // Offline refers to the game files. Grant the fixture product on the account side.
  library.account.session = { accountId: 'test', expires: Date.now() + 60000 };
  library.account.request = async () => ({
    items: [{ productId: 'sample', title: 'My Game', rights: { install: true } }], claimable: []
  });
  await library.refresh();
  assert.equal(library.state().offline, false);
  await library.action('install', 'sample');
  await library.task;
  assert.equal(library.state().games[0].version, '1.0');
});

run('private ZIP excludes the game feed, secrets and local paths even with published games', async t => {
  const { root, temp } = fixture(t);
  const settings = path.join(root, 'launcher.json');
  const cfg = JSON.parse(fs.readFileSync(settings));
  cfg.launcherSource = null;
  cfg.worldAddress = '127.0.0.1:7777';
  cfg.gameDelivery = { environment: 'development', objectOrigin: cfg.accountServer, secret: 'never-copy' };
  fs.writeFileSync(settings, JSON.stringify(cfg));
  const result = await buildRelease({ root });
  assert.equal(result.privateDelivery, true);
  const folder = unpack(result, path.join(temp, 'player'));
  assert.equal(fs.existsSync(path.join(folder, 'feed')), false);
  const base = path.join(folder, 'resources/app');
  const shipped = JSON.parse(fs.readFileSync(path.join(base, 'launcher.json')));
  assert.equal(shipped.gameDelivery.secret, undefined);
  assert.equal(shipped.source, undefined);
  assert.equal(shipped.gameDelivery.objectOrigin, cfg.accountServer);
  assert.equal(shipped.worldAddress, cfg.worldAddress);
  assert.ok(fs.existsSync(path.join(base, 'app/game-launch.cjs')));
  assert.ok(fs.existsSync(path.join(base, 'app/private-delivery.cjs')));
  await assert.rejects(buildRelease({ root, source: 'local-data' }), /cannot override/);
  cfg.gameDelivery.environment = 'production';
  fs.writeFileSync(settings, JSON.stringify(cfg));
  await assert.rejects(buildRelease({ root }), /HTTPS/);
});

run('online release pins its publisher and carries only the canonical HTTPS source', async t => {
  const { root, temp, options } = fixture(t);
  t.mock.method(https, 'get', (url, opts, receive) => {
    assert.equal(url.href, 'https://cdn.example.org/releases/catalog.json');
    const response = Readable.from([fs.readFileSync(path.join(options.out, 'catalog.json'))]);
    response.statusCode = 200;
    queueMicrotask(() => receive(response));
    return response;
  });
  const result = await buildRelease({ root, source: 'https://cdn.example.org/releases' });
  const folder = unpack(result, path.join(temp, 'player'));
  assert.equal(result.online, true);
  assert.equal(fs.existsSync(path.join(folder, 'feed')), false);
  const config = JSON.parse(fs.readFileSync(path.join(folder, 'resources/app/launcher.json')));
  assert.equal(config.source, 'https://cdn.example.org/releases/');
  assert.deepEqual(fs.readFileSync(path.join(folder, 'resources/app/publisher.pem')), fs.readFileSync(path.join(root, 'publisher.pem')));
});

test('Windows remote candidate requires a matching signed launcher-only feed and isolates game data', {
  skip: process.platform !== 'win32' || process.arch !== 'x64'
}, async t => {
  const { root, temp, options } = fixture(t);
  const profile = structuredClone(require('../docs/remote-release.example.json'));
  profile.games.length = 1;
  const { productId, build, entry } = profile.games[0];
  const { environment, channel } = profile;
  fs.mkdirSync(path.dirname(path.join(options.source, entry)), { recursive: true });
  fs.writeFileSync(path.join(options.source, entry), 'inert game');
  publish({ ...options, entry, channel, build, id: productId });
  const policy = path.join(temp, 'control', 'policy.json');
  approveDelivery({ policy, environment, source: options.out, productId, build, os: 'windows', arch: 'x64',
    channel, status: 'active', launchMode: 'sso', publicKey: fs.readFileSync(path.join(root, 'publisher.pem')) });
  const remote = { root, profile, feed: options.out, policy, mode: 'zip' };
  let online = options.out;
  t.mock.method(https, 'get', (url, opts, receive) => {
    assert.equal(url.href, profile.launcherSource + 'catalog.json');
    const response = Readable.from([fs.readFileSync(path.join(online, 'catalog.json'))]);
    response.statusCode = 200;
    queueMicrotask(() => receive(response));
    return response;
  });
  await assert.rejects(remoteRelease(remote), /game metadata/);
  online = path.join(temp, 'public-updates');
  const source = path.join(temp, 'payload');
  for (const file of ['app/main.cjs', 'ui/index.html']) {
    fs.mkdirSync(path.dirname(path.join(source, file)), { recursive: true });
    fs.writeFileSync(path.join(source, file), 'launcher only');
  }
  const launcher = { ...options, source, out: online, id: 'launcher', entry: 'app/main.cjs' };
  publish(launcher);
  await assert.rejects(remoteRelease(remote), /launcher/);
  publish({ ...launcher, channel });
  const candidate = await remoteRelease(remote);
  assert.equal(candidate.launcherSha256, crypto.createHash('sha256').update('runtime').digest('hex'));
  const folder = unpack(candidate, path.join(temp, 'player'));
  const raw = fs.readFileSync(path.join(folder, 'resources/app/launcher.json'), 'utf8');
  const config = JSON.parse(raw);
  assert.equal(config.ssoGames[productId].entry, entry);
  assert.equal(config.accountServer, profile.accountServer);
  assert.equal(config.launcherSource, profile.launcherSource);
  assert.equal(config.gameDelivery.objectOrigin, profile.objectOrigin);
  assert.doesNotMatch(raw, /development|127\.0\.0|local-data|never-ship/);
  assert.ok(!fs.existsSync(path.join(folder, 'feed')));
  assert.ok(!fs.existsSync(path.join(folder, 'resources/app/app/never-ship.pem')));
});

run('stale catalogs and corrupt chunks cannot produce a distributable file', async t => {
  const { root, options, dir, manifest } = fixture(t);
  let changed = false;
  await assert.rejects(buildRelease({ root, onProgress() {
    if (changed) return;
    changed = true;
    setListed({ ...options, listed: false });
  } }), /Catalog changed/);
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(buildRelease({ root }), { code: 'NO_GAMES' });
  const preview = await buildRelease({ root, allowEmpty: true });
  assert.match(preview.file, /Preview/);
  const existing = fs.readdirSync(dir);
  setListed({ ...options, listed: true });
  fs.writeFileSync(path.join(options.out, 'chunks', manifest.files[0].chunks[0]), 'fake');
  await assert.rejects(buildRelease({ root }), /SHA-256 mismatch/);
  assert.deepEqual(fs.readdirSync(dir), existing);
});
