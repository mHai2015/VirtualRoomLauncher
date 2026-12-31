#!/usr/bin/env node
'use strict';

// Keep command line arguments and legacy JavaScript exports stable.
const { parseArgs } = require('node:util');
const api = require('../publishing/release.cjs');
const { platform } = require('../runtime.cjs');
const { buildRelease } = api;

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, 'allow-empty': { type: 'boolean' }, help: { type: 'boolean' }
  } });
  if (values.help) {
    console.log('node tools/release.cjs [--source <local-feed | https://host/path/>] [--allow-empty]');
    console.log('Defaults to launcher.json. Writes the current OS build under dist/releases/.');
    return;
  }
  console.log('VirtualRoomLauncher / ' + platform + ' ' + process.arch + ' · 正在檢查發行來源…');
  let last = -1;
  const result = await buildRelease({
    source: values.source, allowEmpty: values['allow-empty'],
    onProgress({ done, total }) {
      const step = Math.floor(done * 10 / total);
      if (step > last) console.log('ZIP ' + step * 10 + '%');
      last = step;
    }
  });
  if (!result.games.length && !result.privateDelivery) console.warn('PREVIEW ONLY / 目前沒有可安裝的上架遊戲。');
  console.log(result.privateDelivery ? 'Private downloads / 私有下載' : result.online ? 'HTTPS' : 'Offline',
    '| Bundled games:', result.online ? '0' : result.games.join(', ') || '0');
  console.log('ZIP:', result.file);
  console.log('SHA-256:', result.sha256);
  console.log('Checksum:', result.checksumFile);
}

module.exports = api;
if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
