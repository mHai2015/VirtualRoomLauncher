'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { approveDelivery, readPolicy } = require('../tools/delivery.cjs');
const { keygen, publish } = require('../tools/publish.cjs');
const { createService } = require('../tools/admin/service.cjs');

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vrl-policy-'));
  t.after(() => {
    assert.equal(path.dirname(temp), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('vrl-policy-'));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, 'launcher');
  const source = path.join(temp, 'build');
  const feed = path.join(root, 'feed');
  const deliveryRoot = path.join(temp, 'control');
  const policy = path.join(deliveryRoot, 'development', 'policy.json');
  const key = path.join(temp, 'test.pem');
  const publicFile = path.join(root, 'publisher.pem');
  keygen({ private: key, public: publicFile });
  fs.writeFileSync(path.join(root, 'launcher.json'), JSON.stringify({
    source: 'feed', channel: 'development', gameDelivery: { environment: 'development' }
  }));
  fs.mkdirSync(source);
  function stage(id, build, out = feed, channel = 'development') {
    fs.writeFileSync(path.join(source, 'inert'), id + build);
    return publish({ key, out, source, id, title: id, channel, version: String(build),
      build, platform: 'windows', entry: 'inert' });
  }
  const options = { publicKey: fs.readFileSync(publicFile), source: feed, policy, environment: 'development',
    productId: 'meadow', os: 'windows', arch: 'x64', channel: 'development', build: 1, status: 'active' };
  return { root, key, publicFile, feed, source, policy, deliveryRoot, stage, options };
}

test('approve an exact build, preserve other targets and stop or withdraw without changing the feed', t => {
  const { stage, options, feed, policy } = fixture(t);
  stage('meadow', 1);
  stage('meadow', 2);
  stage('pond', 1);
  const before = fs.readFileSync(path.join(feed, 'catalog.json'));
  const first = approveDelivery(options);
  assert.equal(first.build, 1);
  assert.equal(first.legacy, false);
  approveDelivery({ ...options, productId: 'pond' });
  assert.throws(() => approveDelivery({ ...options, expectedPolicyRevision: first.revision }), /政策已變更/);
  assert.throws(() => approveDelivery({ ...options, expectedRevision: 'outdated' }), /Catalog changed/);
  approveDelivery({ ...options, build: 2 });
  assert.throws(() => approveDelivery(options), /降低/);
  for (const status of ['stopped', 'withdrawn', 'active']) {
    approveDelivery({ ...options, status, build: 2 });
    const current = readPolicy(options);
    assert.deepEqual(current.releases.map(r => [r.productId, r.build, r.status]),
      [['pond', 1, 'active'], ['meadow', 2, status]]);
  }
  assert.deepEqual(fs.readFileSync(path.join(feed, 'catalog.json')), before);
  assert.ok(!fs.readFileSync(policy, 'utf8').includes('PRIVATE KEY'));
});

test('reject unknown targets, altered signed releases, corrupt chunks and policy collisions atomically', t => {
  const { stage, options, feed, policy, root } = fixture(t);
  const first = stage('meadow', 1);
  const next = stage('meadow', 2);
  for (const invalid of [{ build: 3 }, { os: 'linux' }, { arch: 'any' }, { productId: 'launcher' },
    { channel: 'stable' }, { status: 'withdrawn' }, { environment: '../x' }, { policy: path.join(feed, 'policy.json') },
    { policy: path.join(root, 'launcher.json') }]) {
    assert.throws(() => approveDelivery({ ...options, ...invalid }));
    assert.equal(fs.existsSync(policy), false);
  }
  approveDelivery(options);
  const keep = fs.readFileSync(policy);
  assert.throws(() => approveDelivery({ ...options, environment: 'production' }), /既有政策/);
  fs.writeFileSync(path.join(feed, 'chunks', next.manifest.files[0].chunks[0]), 'corrupt');
  assert.throws(() => approveDelivery({ ...options, build: 2 }), /Corrupt|corrupt/);
  const rival = path.join(root, 'other-feed');
  stage('meadow', 1, rival);
  const altered = JSON.parse(fs.readFileSync(path.join(rival, 'catalog.json')));
  altered.payload.games[0].title = 'unsigned change';
  fs.writeFileSync(path.join(rival, 'catalog.json'), JSON.stringify(altered));
  assert.throws(() => approveDelivery({ ...options, source: rival }), /signature/);
  assert.deepEqual(fs.readFileSync(policy), keep);
  fs.unlinkSync(path.join(feed, 'chunks', first.manifest.files[0].chunks[0]));
  assert.equal(approveDelivery({ ...options, status: 'withdrawn' }).status, 'withdrawn');
  assert.deepEqual(fs.readdirSync(path.dirname(policy)), ['policy.json']);
});

test('system temp paths do not allow linked policy directories or policies under the feed',
  { skip: process.platform !== 'darwin' }, t => {
    const { stage, options, deliveryRoot, feed } = fixture(t);
    stage('meadow', 1);
    fs.mkdirSync(deliveryRoot);
    fs.symlinkSync(feed, path.join(deliveryRoot, 'development'));
    assert.throws(() => approveDelivery(options), /包含連結/);
    assert.throws(() => approveDelivery({ ...options, policy: path.join(feed, 'policy.json') }), /之外/);
    assert.equal(fs.existsSync(path.join(feed, 'policy.json')), false);
  });

test('legacy account code stays local and cannot be approved for staging or production', t => {
  const { stage, options, deliveryRoot, source } = fixture(t);
  fs.mkdirSync(path.join(source, 'LocalAccounts'));
  fs.writeFileSync(path.join(source, 'LocalAccounts', 'entry.py'), 'pass');
  stage('meadow', 1);
  assert.equal(approveDelivery(options).legacy, true);
  for (const environment of ['staging', 'production']) {
    const policy = path.join(deliveryRoot, environment, 'policy.json');
    assert.throws(() => approveDelivery({ ...options, environment, policy }), /LocalAccounts/);
    assert.equal(fs.existsSync(policy), false);
  }
});

test('delivery CLI verifies the publisher and refuses a replacement of an approved build', t => {
  const { stage, source, options, root, publicFile, policy, feed } = fixture(t);
  stage('meadow', 1);
  const output = execFileSync(process.execPath, [path.resolve(__dirname, '../tools/delivery.cjs'),
    '--source', feed, '--public-key', publicFile, '--policy', policy, '--environment', 'development',
    '--product', 'meadow', '--os', 'windows', '--arch', 'x64', '--channel', 'development',
    '--build', '1', '--status', 'active']);
  assert.equal(JSON.parse(output).status, 'active');
  const other = path.join(root, 'rival');
  fs.writeFileSync(path.join(source, 'new-file'), 'different bytes');
  stage('meadow', 1, other);
  assert.throws(() => approveDelivery({ ...options, source: other }), /重新指派/);
});

test('SSO revisions survive stop-sale and rotate after withdrawal or a new build', t => {
  const { stage, options, deliveryRoot, feed } = fixture(t);
  stage('meadow', 1);
  stage('meadow', 2);
  const first = approveDelivery({ ...options, launchMode: 'sso' });
  assert.match(first.launchRevision, /^[0-9a-f]{32}$/);
  assert.throws(() => approveDelivery({ ...options, launchMode: 'legacy' }), /停用/);
  assert.equal(approveDelivery({ ...options, status: 'stopped' }).launchRevision, first.launchRevision);
  assert.equal(approveDelivery(options).launchRevision, first.launchRevision);
  approveDelivery({ ...options, status: 'withdrawn' });
  const restored = approveDelivery(options);
  assert.notEqual(restored.launchRevision, first.launchRevision);
  const second = approveDelivery({ ...options, launchMode: 'sso', build: 2 });
  assert.notEqual(second.launchRevision, restored.launchRevision);
  stage('meadow', 1, feed, 'stable');
  const prod = { ...options, environment: 'production', channel: 'stable', policy: path.join(deliveryRoot, 'production', 'policy.json') };
  assert.throws(() => approveDelivery(prod), /正式環境/);
  assert.equal(approveDelivery({ ...prod, launchMode: 'sso' }).launchMode, 'sso');
});

test('delivery CLI rejects mixed channels and non-SSO remote approvals without changing the policy', t => {
  const { stage, feed, publicFile, options, deliveryRoot } = fixture(t);
  stage('meadow', 1);
  for (const [environment, channel] of [['staging', 'beta'], ['production', 'stable']]) {
    stage('meadow', 1, feed, channel);
    const policy = path.join(deliveryRoot, environment, 'policy.json');
    const cli = (lane, mode) => spawnSync(process.execPath, [path.resolve(__dirname, '../tools/delivery.cjs'),
      '--source', feed, '--public-key', publicFile, '--policy', policy, '--environment', environment,
      '--product', 'meadow', '--os', 'windows', '--arch', 'x64', '--channel', lane,
      '--launch-mode', mode, '--build', '1', '--status', 'active'], { encoding: 'utf8' });
    const legacy = cli(channel, 'legacy');
    assert.equal(legacy.status, 1);
    assert.match(legacy.stderr, /單點登入/);
    assert.equal(fs.existsSync(policy), false);
    approveDelivery({ ...options, policy, channel, environment, launchMode: 'sso' });
    const before = fs.readFileSync(policy);
    const mixed = cli('development', 'sso');
    assert.equal(mixed.status, 1);
    assert.match(mixed.stderr, new RegExp(channel));
    assert.deepEqual(fs.readFileSync(policy), before);
  }
});

test('operator picker supports the nested game checkout without opening a key', async t => {
  const { root } = fixture(t);
  const keys = path.join(path.dirname(root), 'Unreal Projects', 'MyVirtualRoom', 'Saved', 'LauncherPrivate');
  fs.mkdirSync(keys, { recursive: true });
  let initial;
  const { handle } = createService({ root, picker: (kind, folder) => { initial = folder; } });
  assert.deepEqual(await handle('browse', { kind: 'key' }), { canceled: true });
  assert.equal(initial, keys);
});

test('SSO follows the product across builds and targets even after withdrawal', t => {
  const { stage, options, policy, publicFile, feed } = fixture(t);
  stage('meadow', 1);
  stage('meadow', 2);
  stage('pond', 1);
  const oldTarget = { ...options, arch: 'ia32' };
  const newTarget = { ...options, arch: 'arm64' };
  approveDelivery(oldTarget);
  approveDelivery({ ...options, launchMode: 'sso' });
  approveDelivery({ ...options, status: 'withdrawn' });
  const previous = fs.readFileSync(policy);
  for (const row of [{ ...options, build: 2 }, oldTarget, newTarget]) {
    assert.throws(() => approveDelivery({ ...row, launchMode: 'legacy' }), /停用/);
    assert.deepEqual(fs.readFileSync(policy), previous);
  }
  // Retiring a legacy target must not relabel that binary as SSO-capable.
  assert.equal(approveDelivery({ ...oldTarget, status: 'withdrawn' }).launchMode, 'legacy');
  assert.equal(approveDelivery(newTarget).launchMode, 'sso');
  const output = execFileSync(process.execPath, [path.resolve(__dirname, '../tools/delivery.cjs'),
    '--source', feed, '--public-key', publicFile, '--policy', policy, '--environment', 'development',
    '--product', 'meadow', '--os', 'windows', '--arch', 'x64', '--channel', 'development',
    '--build', '2', '--status', 'active']);
  assert.equal(JSON.parse(output).launchMode, 'sso');
  assert.equal(approveDelivery({ ...options, productId: 'pond' }).launchMode, 'legacy');
});

test('a signed bootstrap wrapper is insufficient for MyVirtualRoom single sign-on', t => {
  const { stage, options } = fixture(t);
  stage('myvirtualroom', 1);
  assert.throws(() => approveDelivery({ ...options, productId: 'myvirtualroom', launchMode: 'sso' }), /UE/);
});

test('admin worker pins policy output, requires confirmation and blocks premature archive or public ZIP', async t => {
  const { stage, root, key, options, policy, deliveryRoot } = fixture(t);
  stage('meadow', 1);
  const { handle } = createService({ root, key, deliveryRoot });
  const state = await handle('state');
  assert.equal(state.zip.privateDelivery, true);
  assert.equal(state.delivery[0].policy, policy);
  for (const mode of ['offline', 'online']) await assert.rejects(handle('zip', { mode }), /私有下載/);
  const request = { ...options, policy: path.join(root, 'other.json'), id: 'meadow', revision: state.revision,
    policyRevision: 'empty', confirm: 'meadow', launchMode: 'sso' };
  await assert.rejects(handle('delivery', { ...request, confirm: '' }), /確認文字/);
  await assert.rejects(handle('delivery', { ...request, environment: '../outside' }), /環境/);
  let job = await handle('delivery', request);
  for (let n = 0; job.state === 'running' && n < 250; n++) {
    await delay(20);
    job = await handle('job');
  }
  assert.equal(job.state, 'done', job.error);
  assert.equal(job.result.policy, policy);
  assert.equal(job.result.launchMode, 'sso');
  assert.equal(fs.existsSync(request.policy), false);
  await assert.rejects(handle('visibility', { ...request, listed: false }), /硬下架/);
});

test('pre-SSO production policies remain readable and revocable, never reactivated as legacy', t => {
  const { stage, options, policy } = fixture(t);
  stage('meadow', 1);
  approveDelivery(options);
  const old = JSON.parse(fs.readFileSync(policy));
  old.environment = 'production';
  delete old.releases[0].launchMode;
  fs.writeFileSync(policy, JSON.stringify(old));
  const production = { ...options, environment: 'production' };
  assert.equal(readPolicy(production).releases[0].status, 'active');
  assert.throws(() => approveDelivery(production), /單點登入/);
  assert.equal(approveDelivery({ ...production, status: 'withdrawn' }).status, 'withdrawn');
  assert.throws(() => approveDelivery(production), /單點登入/);
});
