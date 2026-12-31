#!/usr/bin/env node
'use strict';

// Keep command line arguments and legacy JavaScript exports stable.
const { parseArgs } = require('node:util');
const api = require('../publishing/delivery.cjs');
const fs = require('node:fs');
const { approveDelivery } = api;
function check(ok, message) { if (!ok) throw new Error(message); }

function main() {
  const names = ['source', 'public-key', 'policy', 'environment', 'product', 'os', 'arch', 'channel', 'build', 'status'];
  const { values } = parseArgs({ options: Object.fromEntries([...names, 'launch-mode'].map(name => [name, { type: 'string' }])) });
  check(names.every(name => values[name]), 'Required options: --' + names.join(' --'));
  const result = approveDelivery({ ...values, productId: values.product, build: Number(values.build),
    publicKey: fs.readFileSync(values['public-key']), launchMode: values['launch-mode'] });
  if (result.legacy) console.error('LocalAccounts 僅供本機測試，請勿發布給外部玩家。');
  console.log(JSON.stringify(result));
}

module.exports = api;
if (require.main === module) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
