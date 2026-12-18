'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const threads = require('node:worker_threads');
const { keygen, publish, setListed } = require('../tools/publish.cjs');

// Exercise the boundary between the browser API and the packager. Capture the
// worker request so tests never download remote data or use a real runtime.
test('ZIP jobs are read-only, exclusive and never accept signing keys or arbitrary server paths', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-zip-admin-'));
  t.after(() => {
    assert.equal(path.dirname(temp), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('vr-zip-admin-'));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, 'launcher');
  const out = path.join(root, 'feed');
  const key = path.join(temp, 'signing.pem');
  keygen({ private: key, public: path.join(root, 'publisher.pem') });
  function configure(source) {
    fs.writeFileSync(path.join(root, 'launcher.json'), JSON.stringify({
      source, channel: 'development', version: '1.0.0', build: 1
    }));
  }
  const requests = [];
  const finish = [];
  t.mock.method(threads, 'Worker', function (file, { workerData }) {
    const worker = new EventEmitter();
    requests.push(workerData);
    finish.push(async () => {
      worker.emit('message', { progress: { done: 20, total: 20 } });
      worker.emit('message', { result: { file: 'test.zip' } });
      await new Promise(resolve => setImmediate(resolve));
    });
    return worker;
  });
  const { createService } = require('../tools/admin/service.cjs');
  configure('https://downloads.example.org/games');
  const web = createService({ root });
  const state = await web.handle('state');
  assert.equal(state.zip.onlineSource, 'https://downloads.example.org/games/');
  assert.equal(state.zip.onlineOnly, true);
  assert.equal(state.canSign, false);
  await assert.rejects(web.handle('browse', { kind: 'key' }));
  await assert.rejects(web.handle('zip', { mode: 'offline', revision: state.revision }));
  for (const source of ['https://127.0.0.1/', 'https://localhost', 'file:///tmp/', 'https://a:b@cdn.example.org',
    '/private/folder', 'http://cdn.example.org', 'https://cdn.example.org/?secret=1']) {
    await assert.rejects(web.handle('zip', { mode: 'online', source }));
  }
  const job = await web.handle('zip', { mode: 'online', source: state.zip.onlineSource, key, out: '/invalid' });
  assert.equal(job.state, 'running');
  await assert.rejects(web.handle('zip', { mode: 'online', source: state.zip.onlineSource }));
  assert.deepEqual(requests.shift(), { action: 'zip', options: {
    root, id: 'VirtualRoomLauncher', source: state.zip.onlineSource
  } });
  await finish.shift()();
  assert.equal((await web.handle('job')).state, 'done');
  assert.equal(fs.existsSync(out), false);

  configure('feed');
  const service = createService({ root });
  await assert.rejects(service.handle('zip', { mode: 'offline', revision: 'empty' }));
  const source = path.join(temp, 'game');
  fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'run'), 'synthetic test');
  const opts = { id: 'canopy', key, out, source, entry: 'run', platform: state.platform, version: '1', build: 1 };
  publish({ ...opts, channel: 'stable' });
  const before = await service.handle('state');
  await assert.rejects(service.handle('zip', { mode: 'offline', revision: before.revision }));
  publish({ ...opts, channel: 'development' });
  await assert.rejects(service.handle('zip', { mode: 'offline', revision: before.revision }));
  const { revision } = await service.handle('state');
  await service.handle('zip', { mode: 'offline', revision, source: temp, key, allowEmpty: true, output: temp });
  assert.deepEqual(requests.shift(), { action: 'zip', options: {
    root, id: 'VirtualRoomLauncher', source: out, expectedRevision: revision
  } });
  await finish.shift()();
  assert.equal((await service.handle('state')).revision, revision);
  setListed({ key, out, id: opts.id, listed: false });
  const hidden = await service.handle('state');
  await assert.rejects(service.handle('zip', { mode: 'offline', revision: hidden.revision }));
  assert.equal(requests.length, 0);
});
