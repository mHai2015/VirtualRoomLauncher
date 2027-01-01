'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createAdminServer } = require('../tools/admin.cjs');
const { keygen } = require('../tools/publish.cjs');

// Exercise the HTTP boundary and real signing worker with an isolated feed.
// The picker is synthetic. No native dialogs or installed games are involved.
async function fixture(t, unlocked = false) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vr-admin-'));
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    assert.equal(path.dirname(temp), path.resolve(os.tmpdir()));
    assert.ok(path.basename(temp).startsWith('vr-admin-'));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, 'launcher');
  const key = path.join(temp, 'operator-private.pem');
  const other = path.join(temp, 'other-private.pem');
  keygen({ private: key, public: path.join(root, 'publisher.pem') });
  keygen({ private: other, public: path.join(temp, 'other-public.pem') });
  fs.writeFileSync(path.join(root, 'launcher.json'), JSON.stringify({ source: 'feed', channel: 'development' }));
  const draft = {
    mode: 'create', id: 'canopy', title: '樹冠之上', description: 'A test build', platform: 'windows',
    channel: 'development', version: '1.0.0', build: 1, base: true,
    source: path.join(temp, 'Staged Game'), entry: 'Game/Canopy.exe'
  };
  const file = path.join(draft.source, draft.entry);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'test');
  const picks = [];
  const app = await createAdminServer({ root, key: unlocked ? key : undefined, picker: async () => picks.shift() });
  server = app.server;
  const { origin, token } = app;

  async function request(action, data = {}, headers = {}) {
    return fetch(origin + '/api/' + action, {
      method: 'POST', headers: {
        Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers
      }, body: JSON.stringify(data)
    });
  }

  async function post(action, data, reject = false) {
    const response = await request(action, data);
    const text = await response.text();
    assert.ok(!text.includes(token) && !/PRIVATE KEY|operator-private\.pem|other-private\.pem/.test(text));
    const result = JSON.parse(text);
    if (reject) {
      assert.ok(response.status >= 400 && response.status < 500, action + ' should be rejected');
      assert.ok(result.error);
    } else assert.ok(response.ok, action + ' failed: ' + result.error);
    return result;
  }

  async function run(action, data, expected = 'done') {
    let job = await post(action, data);
    const deadline = Date.now() + 10000;
    while (job.state === 'running' && Date.now() < deadline) {
      await delay(15);
      job = await post('job');
    }
    assert.equal(job.state, expected, job.error);
    return job;
  }

  return { app, request, post, run, picks, key, other, draft, file, catalog: path.join(root, 'feed/catalog.json') };
}

test('admin binds to loopback, serves only UI assets and requires the same origin and session', async t => {
  const { app, request } = await fixture(t, true);
  assert.equal(app.server.address().address, '127.0.0.1');
  const page = await fetch(app.origin);
  assert.ok(page.ok);
  const html = await page.text();
  assert.ok(!html.includes(app.token) && !html.includes('PRIVATE KEY'));
  for (const route of ['/operator-private.pem', '/tools/admin/service.cjs', '/launcher.json']) {
    const response = await fetch(app.origin + route);
    assert.equal(response.status, 404);
    await response.text();
  }
  for (const headers of [{ Origin: 'https://example.invalid' }, { Origin: '' }, { Authorization: '' },
    { Authorization: 'Bearer invalid' }, { 'Content-Type': 'text/plain' }]) {
    const response = await request('state', {}, headers);
    assert.ok(response.status >= 400 && response.status < 500);
    assert.ok(!(await response.text()).includes('canSign'));
  }
});

test('delivery API rejects mismatched remote channels and legacy approvals without trusting the browser', async t => {
  const { post, run, draft } = await fixture(t, true);
  draft.channel = 'beta';
  draft.revision = (await post('state')).revision;
  const { ticket } = await post('preview', draft);
  await run('publish', { ticket });
  const { revision, delivery } = await post('state');
  const data = { id: draft.id, confirm: draft.id, os: draft.platform, arch: 'x64', channel: draft.channel,
    revision, policyRevision: 'empty', build: 1, status: 'active' };
  for (const [environment, launchMode, reason] of [
    ['production', 'sso', /stable/], ['staging', 'legacy', /單點登入/]
  ]) {
    const policy = delivery.find(row => row.environment === environment);
    const failed = await run('delivery', { ...data, environment, launchMode, remoteChannel: 'beta' }, 'failed');
    assert.match(failed.error, reason);
    assert.equal(fs.existsSync(policy.policy), false);
  }
  await run('delivery', { ...data, environment: 'staging', launchMode: 'sso' });
});

test('picker enforces pinned signing identity, relative entries and revocation of a pending review', async t => {
  const { post, picks, key, other, file, draft } = await fixture(t);
  const state = await post('state');
  assert.equal(state.canSign, false);
  assert.equal(state.channel, draft.channel);
  draft.revision = state.revision;
  await post('preview', draft, true);
  const selectKey = () => post('browse', { kind: 'key' });
  const entry = { kind: 'entry', source: draft.source };
  picks.push('', other, key, other, file, key);
  assert.ok((await selectKey()).canceled);
  await post('browse', { kind: 'key' }, true);
  assert.equal((await post('state')).canSign, false);
  assert.ok((await selectKey()).canSign);
  await post('browse', entry, true);
  assert.equal((await post('browse', entry)).path, draft.entry);
  const { ticket } = await post('preview', draft);
  assert.equal((await post('lock')).canSign, false);
  assert.ok((await selectKey()).canSign);
  await post('publish', { ticket }, true);
  assert.deepEqual((await post('state')).games, []);
});

test('review binds one build, detects changed files and requires explicit visibility confirmation', async t => {
  const { post, run, draft, file, catalog } = await fixture(t, true);
  draft.revision = (await post('state')).revision;
  await post('preview', { ...draft, id: 'launcher' }, true);
  const preview = await post('preview', draft);
  assert.equal(preview.fileCount, 1);
  assert.equal(preview.size, 4);
  assert.equal(preview.entry, draft.entry);
  assert.ok(!fs.existsSync(catalog));
  fs.appendFileSync(file, ' changed');
  await run('publish', { ticket: preview.ticket }, 'failed');
  assert.ok(!fs.existsSync(catalog));
  await post('publish', { ticket: preview.ticket }, true);

  const { ticket } = await post('preview', draft);
  await post('publish', { ticket: 'invalid' }, true);
  await run('publish', { ticket, id: 'substituted', build: 99 });
  await post('publish', { ticket }, true);
  const state = await post('state');
  assert.equal(state.games.length, 1);
  assert.equal(state.games[0].id, draft.id);
  assert.equal(state.games[0].releases[0].build, draft.build);
  assert.equal(state.games[0].listed, true);

  const hide = { id: draft.id, confirm: draft.id, listed: false, revision: state.revision };
  await post('visibility', { ...hide, confirm: 'wrong' }, true);
  await post('visibility', { ...hide, revision: draft.revision }, true);
  assert.equal((await post('state')).revision, state.revision);
  await run('visibility', hide);
  const archived = await post('state');
  assert.equal(archived.games[0].listed, false);
  await post('visibility', { ...hide, listed: true }, true);
  await run('visibility', { ...hide, listed: true, revision: archived.revision });
  assert.deepEqual((await post('state')).games, state.games);

  // The envelope can change without invalidating the signed payload. The job
  // must still refuse to publish against a revision different from the review.
  const update = { ...draft, mode: 'update', version: '1.1.0', build: 2, base: false,
    revision: (await post('state')).revision };
  const stale = await post('preview', update);
  fs.appendFileSync(catalog, '\n');
  await run('publish', { ticket: stale.ticket }, 'failed');
  const fresh = await post('state');
  assert.deepEqual(fresh.games, state.games);
  const next = await post('preview', { ...update, revision: fresh.revision });
  await run('publish', { ticket: next.ticket });
  assert.deepEqual((await post('state')).games[0].releases.map(r => r.build), [1, 2]);

  const tampered = JSON.parse(fs.readFileSync(catalog));
  tampered.payload.games[0].title = 'Unsigned edit';
  fs.writeFileSync(catalog, JSON.stringify(tampered));
  await post('state', {}, true);
});

test('admin archives only confirmed unlisted games and restores without relisting', async t => {
  const { draft, post, run, picks, catalog } = await fixture(t, true);
  const directory = path.join(path.dirname(draft.source), '舊遊戲 & 備份');
  const { id } = draft;
  const preview = await post('preview', { ...draft, revision: (await post('state')).revision });
  await run('publish', { ticket: preview.ticket });
  const listed = await post('state');
  const request = { id, confirm: id, directory, revision: listed.revision };
  await post('archive', request, true);
  await run('visibility', { ...request, listed: false });
  await post('archive', request, true);

  const hidden = await post('state');
  request.revision = hidden.revision;
  await post('archive', { ...request, confirm: 'wrong' }, true);
  await post('archive', { ...request, directory: '../relative' }, true);
  await post('restore', request, true);
  assert.ok(!fs.existsSync(directory));
  picks.push('', directory);
  assert.deepEqual(await post('browse', { kind: 'archive' }), { canceled: true });
  assert.deepEqual(await post('browse', { kind: 'archive' }), { path: directory });
  const archived = await run('archive', request);
  const result = archived.result;
  assert.deepEqual(Object.keys(result).sort(), ['bytes', 'cleanupFailures', 'directory', 'removedBytes']);
  assert.ok(result.bytes > 0 && result.removedBytes > 0);
  assert.equal(result.cleanupFailures, 0);
  assert.equal(archived.done, result.bytes);
  assert.equal(archived.total, result.bytes);
  const stored = await post('state');
  const game = stored.games[0];
  assert.equal(game.listed, false);
  assert.deepEqual(Object.keys(game.archive).sort(), ['createdAt', 'folder']);
  assert.equal(game.archive.folder, path.basename(result.directory));
  assert.equal(path.dirname(result.directory), fs.realpathSync(directory));
  assert.ok(fs.existsSync(path.join(result.directory, 'archive.json')));
  assert.ok(!fs.readFileSync(catalog, 'utf8').includes('舊遊戲'));

  request.revision = stored.revision;
  await post('archive', request, true);
  await post('visibility', { ...request, listed: true }, true);
  await run('restore', request, 'failed'); // A parent folder cannot identify a signed archive.
  assert.equal((await post('state')).revision, stored.revision);
  picks.push(result.directory);
  request.directory = (await post('browse', { kind: 'restore' })).path;
  await post('restore', { ...request, confirm: '' }, true);
  const restored = await run('restore', request);
  assert.equal(restored.result.bytes, result.bytes);
  assert.equal(restored.result.removedBytes, 0);
  assert.ok(fs.existsSync(path.join(result.directory, 'archive.json')));
  const local = await post('state');
  assert.deepEqual(local.games, hidden.games);
  await run('visibility', { id, confirm: id, listed: true, revision: local.revision });
  assert.deepEqual((await post('state')).games, listed.games);
  await post('lock');
  await post('archive', { ...request, revision: listed.revision }, true);
});
