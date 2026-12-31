'use strict';

const crypto = require('node:crypto');
const dns = require('node:dns');
const fs = require('node:fs');
const https = require('node:https');
const net = require('node:net');
const path = require('node:path');
const trust = require('../runtime.cjs');
const { MAX_CATALOG, PLATFORMS } = require('../app/contracts/release-v1.cjs');
const { objectsFor } = require('./game-archive.cjs');

// Catch local/test addresses accidentally configured as public download sites.
// Validate literal addresses after WHATWG URL normalization (including e.g. 127.1).
// Domain names are resolved by the socket's own lookup callback below.
const reserved = new net.BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3]
]) reserved.addSubnet(ip, bits);
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [ip, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  reserved.addSubnet(ip, bits, 'ipv6');
}

function publicAddress(ip) {
  if (net.isIPv4(ip)) return !reserved.check(ip);
  return net.isIPv6(ip) && globalV6.check(ip, 'ipv6') && !reserved.check(ip, 'ipv6');
}

function publicHost(name) {
  const host = name.replace(/\.$/, '');
  if (host.startsWith('[')) return publicAddress(host.slice(1, -1));
  if (net.isIPv4(host)) return publicAddress(host);
  return host.length <= 253 && host.includes('.') &&
    !/\.(?:localhost|local|localdomain|internal|home\.arpa)$/.test(host) &&
    host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

function validateOnlineSource(source) {
  const reason = '請填寫公開 HTTPS 發行目錄，不可含帳密、查詢參數、片段或 catalog.json 檔名。';
  if (typeof source !== 'string' || !/^https:\/\/[^/]/i.test(source) || /[\s\\?#]/.test(source) ||
      /:$|@/.test(source.split('/')[2]) || !URL.canParse(source)) throw new Error(reason);
  const url = new URL(source);
  if (!publicHost(url.hostname) || url.port === '0' || /\/catalog\.json\/*$/i.test(url.pathname)) {
    throw new Error(reason);
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

// Resolve once at connection time. The socket receives only these checked
// addresses while retaining the original hostname for TLS verification.
function lookupPublic(host, options, callback) {
  dns.lookup(host, { ...options, all: true }, (error, records) => {
    if (error) return callback(error);
    if (!records.length || records.some(item => !publicAddress(item.address))) {
      return callback(new Error('HTTPS 發行站必須解析到公開網路位址。'));
    }
    if (options.all) return callback(null, records);
    callback(null, records[0].address, records[0].family);
  });
}

// Publisher input can name a new server. Use a fresh connection with a bounded
// body and no redirects, without changing the transport in existing clients.
function readOnlineCatalog(source) {
  return new Promise((resolve, reject) => {
    const options = { agent: false, lookup: lookupPublic, signal: AbortSignal.timeout(10000) };
    const request = https.get(new URL('catalog.json', source), options, response => {
      response.once('error', reject);
      if (response.statusCode !== 200) {
        response.destroy();
        return reject(new Error('Release server returned HTTP ' + response.statusCode));
      }
      const parts = [];
      let size = 0;
      response.on('data', part => {
        size += part.length;
        if (size > MAX_CATALOG) {
          response.destroy();
          return reject(new Error('Oversized remote catalog'));
        }
        parts.push(part);
      });
      response.once('end', () => resolve(Buffer.concat(parts)));
    });
    request.once('error', reject);
  });
}

function checkFolder(folder) {
  if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Missing or linked feed folder: ' + folder);
  }
}

// Only follow the signed release graph. Never recursively zip the publisher's
// feed, which can also contain delisted games, orphan chunks and temporary files.
function appendObjects(entries, source, selected) {
  const seen = new Map();
  if (selected.length) checkFolder(path.join(source, 'chunks'));
  for (const game of selected) {
    // Reuse the archive verifier: it authenticates each manifest, validates
    // installation paths and computes chunk sizes from the signed metadata.
    for (const object of objectsFor(source, game).values()) {
      const name = 'feed/' + object.dir + '/' + object.name;
      if (seen.has(name)) {
        if (seen.get(name) !== object.size) throw new Error('Conflicting chunk sizes: ' + name);
        continue;
      }
      const file = path.join(source, object.dir, object.name);
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.size !== object.size) throw new Error('Missing or invalid release object: ' + name);
      // The ZIP writer checks the digest while streaming, including any late changes.
      entries.push({ name, file, size: object.size, sha256: object.sha256 });
      seen.set(name, object.size);
    }
  }
}

async function planFeed({ source, publicKey, platform, channel, launcherOnly = false, requireLauncher = false,
  allowEmpty = false, expectedRevision }) {
  if (!PLATFORMS.includes(platform) || typeof channel !== 'string' || !trust.token.test(channel)) {
    throw new Error('Invalid release platform or channel');
  }
  if (typeof source !== 'string') throw new Error('Missing release source');
  const online = !path.isAbsolute(source);
  if (online) {
    source = validateOnlineSource(source);
  } else {
    source = path.resolve(source);
    checkFolder(source);
    const file = fs.lstatSync(path.join(source, 'catalog.json'), { throwIfNoEntry: false });
    if (file?.size > MAX_CATALOG) throw new Error('Oversized local release object.');
    if (!file?.isFile()) {
      throw new Error('Missing or linked feed/catalog.json');
    }
  }
  const raw = online ? await readOnlineCatalog(source) : await fs.promises.readFile(path.join(source, 'catalog.json'));
  if (raw.length > MAX_CATALOG) throw new Error('Oversized release catalog.');
  const revision = crypto.createHash('sha256').update(raw).digest('hex');
  if (expectedRevision !== undefined && revision !== expectedRevision) {
    throw new Error('Catalog changed. Refresh and try again.');
  }
  const config = { platform, channel, publicKey };
  const payload = trust.verifyCatalog(config, JSON.parse(raw));
  if (launcherOnly && [...payload.games, ...(payload.unlisted || [])].some(game => game.id !== 'launcher')) {
    throw new Error('The public launcher update feed must not contain game metadata.');
  }
  const selected = payload.games.map(game => ({ ...game, releases: trust.releases(config, game) }))
    .filter(game => game.releases.length);
  const games = selected.filter(game => game.id !== 'launcher').map(game => game.id);
  if (requireLauncher && !selected.some(game => game.id === 'launcher')) {
    throw new Error('公開更新目錄沒有符合目標平台和頻道的 launcher 版本。');
  }
  if (!games.length && allowEmpty !== true) {
    const error = new Error('目前沒有符合 ' + platform + ' / ' + channel +
      ' 的已上架遊戲。請先在發行中心上架相符版本，或明確選擇只打包啟動器。');
    error.code = 'NO_GAMES';
    throw error;
  }

  const entries = [];
  if (!online) {
    // Preserve the exact signed envelope, including metadata for other platforms.
    entries.push({ name: 'feed/catalog.json', data: raw, size: raw.length, sha256: revision });
    appendObjects(entries, source, selected);
  }
  return { entries, games, revision, online };
}

module.exports = { planFeed, validateOnlineSource };
