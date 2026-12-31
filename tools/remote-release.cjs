#!/usr/bin/env node
'use strict';

// Offline validation and the admin worker share this path. The player receives
// only pinned public settings, never a policy, private feed, or authoring paths.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const { token, platform } = require('../runtime.cjs');
const { worldAddress, requireSsoEntry } = require('../app/game-launch.cjs');
const { readPolicy, verifyFiles } = require('./delivery.cjs');
const { validateOnlineSource } = require('./release-feed.cjs');
const { buildRelease, outputFolder, settings } = require('./release.cjs');

const project = path.resolve(__dirname, '..');
const lanes = new Map([['staging', 'beta'], ['production', 'stable']]);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
function check(condition, message) {
  if (!condition) throw new Error(message);
}

function fields(value, allowed) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key)), '設定只可包含規定的公開欄位。');
}

function parseProfile(root, profile) {
  fields(profile, ['environment', 'channel', 'accountServer', 'objectOrigin', 'launcherSource', 'games']);
  const { environment, channel, accountServer, objectOrigin, launcherSource, games } = profile;
  check(lanes.has(environment) && channel === lanes.get(environment), '請使用 staging / beta 或 production / stable。');
  check(Array.isArray(games) && games.length && games.length <= 256, '請提供要核對的遊戲及版本。');
  check(typeof launcherSource === 'string' && launcherSource === validateOnlineSource(launcherSource) &&
    /^\/(?:[A-Za-z0-9._-]+\/)*$/.test(new URL(launcherSource).pathname), '請使用以 / 結尾的標準 HTTPS 更新目錄。');

  const routes = Object.create(null);
  const serviceIds = new Set();
  for (const game of games) {
    fields(game, ['productId', 'serviceGameId', 'build', 'entry', 'mode', 'worldAddress']);
    const { productId, serviceGameId, build, entry, mode } = game;
    check(typeof productId === 'string' && token.test(productId) && productId !== 'launcher' &&
      typeof serviceGameId === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(serviceGameId) &&
      !Object.hasOwn(routes, productId) && !serviceIds.has(serviceGameId) &&
      Number.isSafeInteger(build) && build > 0, '遊戲識別碼重複、格式錯誤或 Build 無效。');
    check(typeof entry === 'string' && /^([A-Za-z][A-Za-z0-9_]*)\/Binaries\/Win64\/\1(?:-Win64-Shipping)?\.exe$/.test(entry) &&
      (environment !== 'production' || entry.endsWith('-Win64-Shipping.exe')),
      '請指定 Win64 原生執行檔，正式環境需使用 Shipping。');
    requireSsoEntry(productId, 'windows', entry);
    const route = { serviceGameId, entry, mode };
    if (mode === 'dedicated') {
      check(typeof game.worldAddress === 'string', '請填寫專服位址。');
      route.worldAddress = worldAddress(game.worldAddress, false);
      validateOnlineSource('https://' + route.worldAddress);
    } else {
      check(mode === 'local' && productId !== 'myvirtualroom' && !Object.hasOwn(game, 'worldAddress'),
        '請指定遊戲連線模式，MyVirtualRoom 需要專服。');
    }
    routes[productId] = route;
    serviceIds.add(serviceGameId);
  }

  const { version, build } = read(path.join(root, 'launcher.json'));
  const { config } = settings(root, undefined, { version, build, accountServer, launcherSource, channel,
    gameDelivery: { environment, objectOrigin }, ssoGames: routes });
  return config;
}

async function remoteRelease({ root = project, profile, feed, policy, products, mode = 'check', onProgress }) {
  check(['check', 'export', 'zip'].includes(mode), '發行操作無效。');
  const config = parseProfile(root, profile);
  const { environment, channel, games } = profile;
  const publicKey = fs.readFileSync(path.join(root, 'publisher.pem'), 'utf8');
  check(/^-----BEGIN PUBLIC KEY-----/.test(publicKey) && crypto.createPublicKey(publicKey).asymmetricKeyType === 'ed25519',
    '需要 Ed25519 發行公鑰。');
  const current = () => readPolicy({ policy, publicKey, environment });
  const { releases, revision, catalog } = current();
  const targets = releases.filter(row => row.os === 'windows' && row.arch === 'x64' &&
    row.channel === channel && row.status !== 'withdrawn');
  check(targets.length === games.length, '請逐一設定該環境及頻道所有已核准或停售的 Windows x64 遊戲。');
  const builds = games.map(({ productId, serviceGameId, build, entry }) => {
    const row = targets.find(target => target.productId === productId);
    check(row?.build === build && row.launchMode === 'sso', productId + ' 未核准指定 Build 或尚未啟用 SSO。');
    if (products !== undefined) {
      const product = products?.[serviceGameId];
      check(product?.productId === productId && Array.isArray(product.targets) && product.targets.some(item =>
        item.os === 'windows' && item.arch === 'x64' && item.channel === channel),
      productId + ' 與服務端 products.json 的遊戲映射或目標不符。');
    }
    const { entrySha256 } = verifyFiles(feed, catalog, row, environment, onProgress, entry);
    return { productId, build, status: row.status, entry, entrySha256 };
  });

  const beforeCommit = () => check(current().revision === revision, '政策已變更，請重新檢查。');
  beforeCommit();
  const result = { mode, environment, channel, builds, policySha256: revision, productsChecked: products !== undefined };
  if (mode === 'zip') {
    check(platform === 'windows' && process.arch === 'x64', '請在 Windows x64 發行機產生 ZIP。');
    const zip = await buildRelease({ root, remote: config, beforeCommit, onProgress });
    return { ...result, ...zip };
  }
  if (mode === 'export') {
    const folder = fs.mkdtempSync(path.join(outputFolder(root), environment + '-'));
    result.file = path.join(folder, 'launcher.json');
    fs.writeFileSync(result.file, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', flush: true });
  }
  return result;
}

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

module.exports = { parseProfile, remoteRelease };
if (require.main === module) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
