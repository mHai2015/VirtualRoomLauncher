'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const contract = require('../app/contracts/release-v1.cjs');
const { payload, application } = require('../publishing/player-files.cjs');

const root = path.resolve(__dirname, '..');

test('installer, publisher and legacy CLI use the same release modules', () => {
  assert.equal(require('../runtime.cjs').token.source, contract.TOKEN.source);
  assert.equal(require('../app/installer.cjs').validateManifest, require('../app/contracts/manifest.cjs').validateManifest);
  for (const name of ['delivery', 'game-archive', 'publish', 'release', 'release-feed', 'release-shell',
    'release-zip', 'remote-release']) {
    assert.equal(require('../tools/' + name + '.cjs'), require('../publishing/' + name + '.cjs'));
  }
});

test('v1 admission keeps builds in a single lane and production requires SSO', () => {
  const row = { productId: 'meadow', os: 'windows', channel: 'stable', arch: 'x64', build: 3, status: 'active' };
  const identity = contract.validateApproval(row, 'development');
  assert.equal(identity, 'meadow/windows/x64/stable');
  assert.throws(() => contract.validateApproval(row, 'production'));
  assert.equal(contract.validateApproval({ ...row, status: 'withdrawn' }, 'production'), identity);
  const sso = { ...row, build: 4, launchMode: 'sso', launchRevision: 'ab'.repeat(16) };
  assert.equal(contract.validateApproval(sso, 'production'), identity);
  assert.throws(() => contract.validateApproval({ ...sso, launchRevision: '' }, 'production'));
  assert.throws(() => contract.requireSsoEntry('myvirtualroom', 'windows', 'MyVirtualRoom.exe'));
});

test('player file list includes all runtime dependencies and no operator code', () => {
  const files = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const name = dir + '/' + entry.name;
      if (entry.isDirectory()) visit(name);
      else files.push(name);
    }
  }
  visit('app');
  visit('ui');
  assert.deepEqual([...payload].sort(), files.sort());
  assert.deepEqual(application, ['bootstrap.cjs', 'runtime.cjs', ...payload]);
  for (const name of payload.filter(name => name.endsWith('.cjs'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, name), 'utf8'), /require\(['"][^'"]*\/(?:tools|publishing)\//);
  }
});
