'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createPublishingSession } = require('../publishing/session.cjs');
const { createService } = require('../tools/admin/service.cjs');
const { keygen, publish } = require('../tools/publish.cjs');

function fixture(t) {
  const base = fs.realpathSync(os.tmpdir());
  const temp = fs.mkdtempSync(path.join(base, 'vrl-publishing-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(temp)), base);
    assert.ok(path.basename(temp).startsWith('vrl-publishing-'));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, 'launcher');
  const key = path.join(temp, 'test.pem');
  keygen({ private: key, public: path.join(root, 'publisher.pem') });
  fs.writeFileSync(path.join(root, 'launcher.json'), JSON.stringify({
    source: 'feed', channel: 'development', gameDelivery: { environment: 'development' }
  }));
  return { temp, root, key };
}

test('the publishing session runs without desktop capabilities and preserves the legacy local layout', async t => {
  const { root, temp } = fixture(t);
  assert.throws(() => createPublishingSession({ root }), /deliveryRoot/);
  const deliveryRoot = path.join(temp, 'VirtualRoomServices', 'Delivery');
  const session = createPublishingSession({ root, deliveryRoot });
  const state = await session.handle('state');
  assert.deepEqual(state, await createService({ root }).handle('state'));
  for (const target of state.delivery) {
    assert.equal(target.policy, path.join(temp, 'VirtualRoomServices', 'Delivery', target.environment, 'policy.json'));
    assert.equal(target.scope, 'local');
    assert.equal(target.deployment, 'unknown');
    assert.equal(target.revision, 'empty');
  }
  assert.equal(fs.existsSync(path.join(temp, 'VirtualRoomServices')), false);
  await assert.rejects(session.handle('browse', { kind: 'key' }), /選擇器/);
  await assert.rejects(session.handle('delivery', { id: 'sample', confirm: 'sample', environment: '../outside' }), /環境/);
});

test('local approval pins operator paths and keeps deployment metadata out of policy v1', async t => {
  const { root, temp, key } = fixture(t);
  const source = path.join(temp, 'synthetic');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'inert'), 'test');
  publish({ key, out: path.join(root, 'feed'), source, id: 'sample', title: 'Sample', version: '1',
    platform: 'windows', channel: 'development', build: 1, entry: 'inert' });

  const deliveryRoot = path.join(temp, 'private policies');
  const { handle } = createPublishingSession({ root, deliveryRoot });
  const { revision } = await handle('state');
  const outside = path.join(temp, 'outside');
  const request = { id: 'sample', confirm: 'sample', environment: 'development',
    os: 'windows', arch: 'x64', channel: 'development', build: 1, status: 'active',
    launchMode: 'sso', revision, policyRevision: 'empty',
    policy: outside, deliveryRoot: outside, source: outside, deployment: 'active', scope: 'remote' };
  let job = await handle('delivery', request);
  const deadline = Date.now() + 10000;
  while (job.state === 'running' && Date.now() < deadline) {
    await delay(20);
    job = await handle('job');
  }
  assert.equal(job.state, 'done', job.error);
  assert.equal(job.result.scope, 'local');
  assert.equal(job.result.deployment, 'unknown');
  assert.equal(fs.existsSync(outside), false);
  const file = path.join(deliveryRoot, 'development', 'policy.json');
  const bytes = fs.readFileSync(file);
  assert.deepEqual(Object.keys(JSON.parse(bytes)).sort(), ['catalog', 'environment', 'releases', 'schema']);
  const view = (await handle('state')).delivery.find(entry => entry.environment === 'development');
  assert.equal(view.deployment, 'unknown');
  assert.equal(view.revision, crypto.createHash('sha256').update(bytes).digest('hex'));
  assert.equal(view.revision, job.result.revision);
  assert.equal(view.releases[0].status, 'active');
  assert.equal(view.releases[0].build, 1);
});
