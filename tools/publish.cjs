#!/usr/bin/env node
'use strict';

// Keep command line arguments and legacy JavaScript exports stable.
const { parseArgs } = require('node:util');
const api = require('../publishing/publish.cjs');
const { keygen, publish, setListed, archiveGame, restoreGame } = api;
function ensure(ok, message) { if (!ok) throw new Error(message); }

function cli([command, ...args]) {
  const flags = {
    keygen: 'private public',
    publish: 'key out source id title description platform channel build version entry',
    unlist: 'key out id',
    relist: 'key out id',
    archive: 'key out id directory',
    restore: 'key out id directory'
  };
  ensure(Object.hasOwn(flags, command), 'Use keygen, publish, unlist, relist, archive or restore. See docs/Publishing.md.');
  const options = Object.fromEntries(flags[command].split(' ').map(name => [name, { type: 'string' }]));
  if (command === 'publish') options.base = { type: 'boolean' };
  const { values } = parseArgs({ args, options });
  if (command === 'keygen') {
    keygen(values);
    console.log('Created Ed25519 signing pair. Keep the private file outside the feed.');
  } else if (command === 'publish') {
    const { manifest, release } = publish(values);
    console.log('Published', manifest.id, manifest.platform, manifest.channel, 'build', manifest.build,
      '| files:', manifest.files.length, '| bytes:', release.size, '|', release.manifest);
  } else if (command === 'archive' || command === 'restore') {
    const result = command === 'archive' ? archiveGame(values) : restoreGame(values);
    console.log(command === 'archive' ? 'Archived' : 'Restored (still unlisted)', values.id,
      '| directory:', result.directory, '| bytes:', result.bytes, '| reclaimed:', result.removedBytes);
    if (result.cleanupFailures) console.warn('Source objects retained after cleanup errors:', result.cleanupFailures);
  } else {
    setListed({ ...values, listed: command === 'relist' });
    console.log(command === 'relist' ? 'Relisted' : 'Unlisted', values.id);
  }
}

module.exports = api;
if (require.main === module) {
  try { cli(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
