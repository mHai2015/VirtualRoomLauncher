'use strict';

const path = require('node:path');
const { environments, readPolicy, approveDelivery } = require('./delivery.cjs');
const { REMOTE_CHANNELS, validateRemoteCandidate } = require('../app/contracts/release-v1.cjs');

// A local policy can be used directly by a development server, copied elsewhere,
// or never activated. Only a server can report what it has actually loaded.
// These fields are for management views, never part of a signed file.
function localView(value) {
  return { ...value, scope: 'local', deployment: 'unknown' };
}

function localPolicies({ deliveryRoot, publicKey, feed }) {
  // A trusted operator may supply --delivery-root. No request can change it.
  if (typeof deliveryRoot !== 'string' || !deliveryRoot.trim()) throw new Error('Missing deliveryRoot');
  const base = path.resolve(deliveryRoot);

  function file(environment) {
    if (!environments.includes(environment)) throw new Error('發行環境無效。');
    return path.join(base, environment, 'policy.json');
  }

  function list() {
    return environments.map(environment => {
      const policy = file(environment);
      try {
        const { revision, releases } = readPolicy({ policy, publicKey, environment });
        const view = localView({ policy, environment, revision, releases });
        if (Object.hasOwn(REMOTE_CHANNELS, environment)) {
          view.remoteChannel = REMOTE_CHANNELS[environment];
          // A cutover problem must not hide the very rows that need repair.
          try {
            for (const row of releases) validateRemoteCandidate(row, environment);
          } catch (error) { view.candidateError = error.message; }
        }
        return view;
      } catch (error) {
        return localView({ policy, environment, error: error.message, releases: [] });
      }
    });
  }

  function approval(id, data, catalogRevision) {
    if (id === 'launcher' || data.confirm !== id) throw new Error('確認文字與遊戲 ID 不符。');
    const policy = file(data.environment);
    if (data.revision !== catalogRevision || typeof data.policyRevision !== 'string') {
      throw new Error('發行目錄已有變更，請重新整理。');
    }
    // Copy only reviewed fields. The worker verifies both revisions again under lock.
    return {
      id, productId: id, source: feed, publicKey, policy, environment: data.environment,
      os: data.os, arch: data.arch, channel: data.channel, build: data.build, status: data.status,
      launchMode: data.launchMode, expectedRevision: catalogRevision,
      expectedPolicyRevision: data.policyRevision
    };
  }

  function requireWithdrawn(id) {
    for (const entry of list()) {
      if (entry.error) throw new Error('請先修復無法讀取的本機下載政策。');
      if (entry.releases.some(row => row.productId === id && row.status !== 'withdrawn')) {
        throw new Error('請先在「私有下載」將此遊戲的各環境及平台硬下架。');
      }
    }
  }

  return { file, list, approval, requireWithdrawn };
}

// The local writer remains shared with the CLI. It never performs deployment.
function approveLocal(options) {
  return localView(approveDelivery(options));
}

module.exports = { localPolicies, approveLocal };
