'use strict';

// Compatibility adapter for the existing CLI, HTTP server and integrations.
const fs = require('node:fs');
const path = require('node:path');
const { createPublishingSession } = require('../../publishing/session.cjs');
const { pickPath } = require('../pick-path.cjs');

function createService({ picker = pickPath, ...settings }) {
  const keys = path.resolve(settings.root, '../MyVirtualRoom/Saved/LauncherPrivate');
  return createPublishingSession({
    ...settings,
    // Only the legacy desktop adapter assumes sibling source checkouts.
    deliveryRoot: settings.deliveryRoot || path.resolve(settings.root, '../VirtualRoomServices/Delivery'),
    picker(kind, initial) {
      return picker(kind, kind === 'key' && fs.existsSync(keys) ? keys : initial);
    }
  });
}

module.exports = { createService };
