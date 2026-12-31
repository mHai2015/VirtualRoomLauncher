#!/usr/bin/env node
'use strict';

// Operator-owned, local policy. Only immutable releases from a verified
// publisher catalog can be selected. The signing key is never loaded here.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { token, verifyCatalog, verifyManifest } = require('../runtime.cjs');
const { inspectCatalog } = require('./publish.cjs');
const { verifyLocalGame, readConfigFile } = require('./game-archive.cjs');
const { requireSsoEntry } = require('../app/game-launch.cjs');

const environments = ['development', 'staging', 'production'];
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const lane = row => [row.productId, row.os, row.arch, row.channel].join('/');
const maxBytes = 1536 * 1024; // Leave room for individual rights in a 2 MiB library response.

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function releaseRow({ productId, os, arch, channel, build, status }) {
  check(typeof productId === 'string' && token.test(productId) && productId !== 'launcher' &&
    typeof channel === 'string' && token.test(channel) && Number.isSafeInteger(build) && build > 0 &&
    ['windows', 'macos', 'linux'].includes(os) && ['x64', 'arm64', 'arm', 'ia32'].includes(arch) &&
    ['active', 'stopped', 'withdrawn'].includes(status), '請檢查遊戲、平台、架構、頻道、Build 與發行狀態。');
  return { productId, os, arch, channel, build, status };
}

function findBuild(catalog, row) {
  const game = catalog.payload.games.find(g => g.id === row.productId);
  return game?.releases.find(r => r.platform === row.os && r.channel === row.channel && r.build === row.build);
}

// Reject symlinks, including the environment directory itself. The HTTP
// boundary never accepts a policy path supplied by the browser.
function policyPath(policy, environment) {
  check(environments.includes(environment), '發行環境無效。');
  let target = path.resolve(policy);
  // macOS spells the system temporary directories /var and /tmp. Resolve only
  // those OS aliases before comparing with the real feed and checking parents.
  if (process.platform === 'darwin') {
    const alias = target.match(/^\/(?:var|tmp)(?=\/)/)?.[0];
    if (alias && fs.realpathSync(alias) === '/private' + alias) target = '/private' + target;
  }
  check(path.basename(target) === 'policy.json', '政策檔案必須命名為 policy.json。');
  for (let dir = path.dirname(target); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const entry = stat(dir);
    check(!entry || entry.isDirectory(), '政策路徑包含連結或非目錄。');
  }
  return target;
}

function readPolicy({ policy, publicKey, environment }) {
  const target = policyPath(policy, environment);
  const entry = stat(target);
  if (!entry) return { releases: [], revision: 'empty' };
  check(entry.isFile() && entry.size <= maxBytes, '政策檔案無效。');
  const raw = fs.readFileSync(target);
  const data = JSON.parse(raw);
  check(data?.schema === 1 && data.environment === environment && Array.isArray(data.releases) &&
    Object.keys(data).length === 4, '既有政策格式或環境不符，未覆蓋檔案。');
  verifyCatalog({ publicKey }, data.catalog);
  const seen = new Set();
  for (const row of data.releases) {
    releaseRow(row);
    const sso = row.launchMode === 'sso';
    check(sso ? typeof row.launchRevision === 'string' && /^[0-9a-f]{32}$/.test(row.launchRevision)
      : row.launchMode === undefined || row.launchMode === 'legacy', '政策中的登入模式或版本識別無效。');
    check(Object.keys(row).length === (sso ? 8 : row.launchMode === undefined ? 6 : 7) && !seen.has(lane(row)) &&
      (row.status === 'withdrawn' || findBuild(data.catalog, row)), '政策含有重複或無法對應的版本。');
    seen.add(lane(row));
  }
  return { ...data, revision: digest(raw) };
}

function verifyFiles(source, catalog, row, environment, onProgress, expectedEntry) {
  const release = findBuild(catalog, row);
  check(release, '簽署目錄找不到指定的已上架版本。');
  // Reuse archive verification for path, size, SHA-256 and manifest checks.
  verifyLocalGame(source, { id: row.productId, releases: [release] }, onProgress);
  const raw = fs.readFileSync(path.join(source, release.manifest));
  const { data } = verifyManifest(release, catalog.payload, row.productId, raw);
  if (expectedEntry !== undefined) check(data.entry === expectedEntry, 'SSO 入口與已核准的遊戲清單不符。');
  let legacy = false;
  for (const file of data.files) {
    if (expectedEntry !== undefined) {
      if (/\.(?:ini|cfg|json|toml|ya?ml)$/i.test(file.path)) {
        const text = readConfigFile(source, file);
        check(!/(?:https?|wss?):\/\/(?:localhost\b|127\.|0\.0\.0\.0\b|10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|\[::1\])/i.test(text) &&
          !/-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/.test(text),
          '遊戲設定中含有本機服務網址或私鑰標記，請先重建。');
      }
      check(!/(^|\/)(?:Saved|SaveGames|Backups?|[^/]*\.(?:sav|bak|dmp|log))(?:\/|$)/i.test(file.path) &&
        !(environment === 'production' && /\.pdb$/i.test(file.path)),
        '遠端封裝含執行紀錄、備份或本機存檔，請重新建置。');
    }
    check(!/(^|\/)(?:\.env[^/]*|\.git|\.ssh|\.aws|VirtualRoomServices|credentials(?:\.json)?|[^/]*\.(?:db|sqlite3?|key|pem|pfx|p12)(?:-.*)?)(?:\/|$)/i.test(file.path),
      '封裝包含可能的私鑰、憑證或資料庫，請重新建置客戶端。');
    if (/(^|\/)LocalAccounts(?:\/|$)/i.test(file.path)) legacy = true;
  }
  check(!legacy || (environment === 'development' && row.channel === 'development' && row.launchMode === 'legacy'),
    'LocalAccounts 僅可在本機 development 測試，請先重建乾淨客戶端。');
  if (row.launchMode === 'sso') {
    try { requireSsoEntry(row.productId, row.os, data.entry); }
    catch { throw new Error('單點登入需選用 UE 遊戲執行檔。Windows 請選 MyVirtualRoom/Binaries/Win64/ 下的遊戲程式。'); }
  }
  return { legacy, entrySha256: data.files.find(file => file.path === data.entry).sha256 };
}

function locked(file, operation) {
  const lock = fs.openSync(file, 'wx', 0o600);
  try { return operation(); }
  finally { fs.closeSync(lock); fs.unlinkSync(file); }
}

function approveDelivery(options) {
  const { publicKey, environment, expectedRevision, expectedPolicyRevision, onProgress } = options;
  const next = releaseRow(options);
  const source = fs.realpathSync(options.source);
  const policy = policyPath(options.policy, environment);
  const relative = path.relative(source, policy);
  check(relative.startsWith('..' + path.sep) || path.isAbsolute(relative), '政策必須保存在發行目錄之外。');
  fs.mkdirSync(path.dirname(policy), { recursive: true, mode: 0o700 });
  return locked(path.join(source, '.publish.lock'), () => locked(policy + '.lock', () => {
    const prior = readPolicy({ policy, publicKey, environment });
    check(expectedPolicyRevision === undefined || prior.revision === expectedPolicyRevision,
      '政策已變更，請重新整理。');
    const { revision } = inspectCatalog({ out: source, publicKey });
    check(expectedRevision === undefined || revision === expectedRevision, 'Catalog changed');
    const previous = prior.releases.find(row => lane(row) === lane(next));
    check(!previous || previous.build <= next.build, '不可降低已核准的 Build。請使用遞增版本回退。');
    check(next.status === 'active' || previous?.build === next.build, '停售或硬下架只能操作已核准版本。');
    const same = previous?.build === next.build;
    const currentMode = previous?.launchMode ?? 'legacy';
    // The service latches SSO for the entire product, including new targets and
    // builds. Still let the operator retire an old, unmigrated target as-is.
    const requiresSso = next.status === 'active' &&
      prior.releases.some(row => row.productId === next.productId && row.launchMode === 'sso');
    const mode = options.launchMode === undefined ? (requiresSso ? 'sso' : currentMode) : options.launchMode;
    check(['sso', 'legacy'].includes(mode), '登入模式無效。');
    check(next.status === 'active' || currentMode === mode, '停售或硬下架時不可修改登入模式。');
    check(!requiresSso || mode === 'sso', '此遊戲已啟用單點登入，後續版本與其他平台均無法停用。');
    next.launchMode = mode;
    if (mode === 'sso') {
      // Restore after withdrawal must not revive tickets or sessions from before it.
      const restoring = previous?.status === 'withdrawn' && next.status === 'active';
      next.launchRevision = same && currentMode === mode && !restoring
        ? previous.launchRevision : crypto.randomBytes(16).toString('hex');
    }
    const releases = prior.releases.filter(row => lane(row) !== lane(next));
    releases.push(next);
    // Withdrawing must still work if a chunk is lost or compromised.
    let catalog = prior.catalog;
    let legacy = false;
    if (next.status === 'active') {
      const raw = fs.readFileSync(path.join(source, 'catalog.json'));
      check(digest(raw) === revision, 'Catalog changed');
      catalog = JSON.parse(raw);
      verifyCatalog({ publicKey }, catalog);
      for (const row of prior.releases) {
        const older = findBuild(prior.catalog, row);
        const current = findBuild(catalog, row);
        if (row.status !== 'withdrawn' && lane(row) !== lane(next)) {
          check(current, '目錄缺少其他已核准版本，請先處理該遊戲的硬下架。');
        }
        if (current && older) check(current.sha256 === older.sha256, '已核准的 Build 不可重新指派。');
      }
      if (previous?.build === next.build) check(findBuild(prior.catalog, previous), '請使用新的 Build。');
      legacy = verifyFiles(source, catalog, next, environment, onProgress).legacy;
      check(environment !== 'production' || mode === 'sso', '正式環境必須使用單點登入。');
    }
    const data = JSON.stringify({ schema: 1, environment, catalog, releases }) + '\n';
    check(Buffer.byteLength(data) <= maxBytes, '政策檔案過大。');
    const temp = policy + '.' + crypto.randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, data, { flag: 'wx', mode: 0o600, flush: true });
      check(readPolicy({ policy, publicKey, environment }).revision === prior.revision, '政策已變更，請重新整理。');
      fs.renameSync(temp, policy);
    } finally { fs.rmSync(temp, { force: true }); }
    // Keep the operator's configured spelling in admin responses.
    return { ...next, policy: path.resolve(options.policy), environment, revision: digest(data), legacy };
  }));
}

function main() {
  const names = ['source', 'public-key', 'policy', 'environment', 'product', 'os', 'arch', 'channel', 'build', 'status'];
  const { values } = parseArgs({ options: Object.fromEntries([...names, 'launch-mode'].map(name => [name, { type: 'string' }])) });
  check(names.every(name => values[name]), 'Required options: --' + names.join(' --'));
  const result = approveDelivery({ ...values, productId: values.product, build: Number(values.build),
    publicKey: fs.readFileSync(values['public-key']), launchMode: values['launch-mode'] });
  if (result.legacy) console.error('LocalAccounts 僅供本機測試，請勿發布給外部玩家。');
  console.log(JSON.stringify(result));
}

module.exports = { approveDelivery, readPolicy, environments, verifyFiles };
if (require.main === module) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
