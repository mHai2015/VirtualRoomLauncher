'use strict';

// Keep large package scans and hashing off the loopback HTTP server's event loop.
const { parentPort, workerData } = require('node:worker_threads');
const { preview, publish, setListed, archiveGame, restoreGame } = require('../publish.cjs');

const { action, options } = workerData;
let last = 0;
function onProgress({ done, total }) {
  const now = Date.now();
  if (now - last >= 150 || done === total) {
    parentPort.postMessage({ progress: { done, total } });
    last = now;
  }
}

async function run() {
  if (action === 'remote') {
    const { remoteRelease } = require('../remote-release.cjs');
    parentPort.postMessage({ result: await remoteRelease({ ...options, onProgress }) });
    return;
  }
  if (action === 'delivery') {
    const { approveDelivery } = require('../delivery.cjs');
    parentPort.postMessage({ result: approveDelivery({ ...options, onProgress }) });
    return;
  }
  if (action === 'zip') {
    const { buildRelease } = require('../release.cjs');
    const { file, checksumFile, sha256, size, games, online, privateDelivery } = await buildRelease({ ...options, onProgress });
    parentPort.postMessage({ result: { file, checksumFile, sha256, size, games, online, privateDelivery } });
    return;
  }
  if (action === 'preview') {
    parentPort.postMessage({ result: preview(options) });
  } else if (action === 'publish') {
    const { release } = publish({ ...options, onProgress });
    parentPort.postMessage({ result: { build: release.build } });
  } else if (action === 'visibility') {
    setListed({ ...options, onProgress });
    parentPort.postMessage({ result: { listed: options.listed } });
  } else if (action === 'archive' || action === 'restore') {
    const transfer = action === 'archive' ? archiveGame : restoreGame;
    const { directory, bytes, removedBytes, cleanupFailures } = transfer({ ...options, onProgress });
    parentPort.postMessage({ result: { directory, bytes, removedBytes, cleanupFailures } });
  } else {
    throw new Error('Unknown publishing operation');
  }
}

run().catch(error => {
  const message = error.code === 'EEXIST' && error.path?.endsWith('.publish.lock')
    ? '發行目錄已鎖定。請先確認其他發行工作已結束。' : error.message;
  parentPort.postMessage({ error: message });
});
