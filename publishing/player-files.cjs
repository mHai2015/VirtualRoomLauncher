'use strict';

// One allowlist for self-update payloads, portable builds and the player ZIP.
const fs = require('node:fs');
const path = require('node:path');

// Keep this list in sync with bootstrap.cjs and the files referenced by ui/.
const payload = ['app/contracts/release-v1.cjs', 'app/contracts/release-v1.json',
  'app/contracts/endpoints.cjs', 'app/contracts/manifest.cjs',
  'app/browser-login.cjs', 'app/platform-client.cjs', 'app/private-delivery.cjs', 'app/game-launch.cjs',
  'app/main.cjs', 'app/preload.cjs', 'app/feed.cjs', 'app/installer.cjs', 'app/library.cjs',
  'ui/index.html', 'ui/bridge.js', 'ui/launcher.css', 'ui/launcher.js', 'ui/valley.svg',
  'ui/QingquanOcean-Island.png', 'ui/QingquanOcean-Walking.png',
  'ui/QingquanValley-FromRefuge.png', 'ui/T_FieldJournal.png'];

const application = ['bootstrap.cjs', 'runtime.cjs', ...payload];

function regular(root, relative) {
  const file = path.join(root, relative);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ||
      path.relative(fs.realpathSync(root), fs.realpathSync(file)) !== path.normalize(relative)) {
    throw new Error('Missing or linked release file: ' + relative);
  }
  return file;
}

module.exports = { application, payload, regular };
