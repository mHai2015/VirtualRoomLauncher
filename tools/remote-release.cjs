#!/usr/bin/env node
'use strict';

// Keep command line arguments and legacy JavaScript exports stable.
const { parseArgs } = require('node:util');
const api = require('../publishing/remote-release.cjs');
const fs = require('node:fs');
const { remoteRelease } = api;
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
function check(ok, message) { if (!ok) throw new Error(message); }

async function main() {
  const { values } = parseArgs({ options: {
    profile: { type: 'string' }, feed: { type: 'string' }, policy: { type: 'string' },
    products: { type: 'string' }, mode: { type: 'string' }
  } });
  check(values.profile && values.feed && values.policy, 'Required: --profile FILE --feed PATH --policy FILE');
  const result = await remoteRelease({ profile: read(values.profile), policy: values.policy, feed: values.feed,
    products: values.products ? read(values.products) : undefined, mode: values.mode });
  console.log(JSON.stringify(result, null, 2));
}

module.exports = api;
if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
