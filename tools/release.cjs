#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { platform, token } = require('../runtime.cjs');
const { accountOrigin } = require('../app/browser-login.cjs');
const { worldAddress } = require('../app/game-launch.cjs');
const { planFeed, validateOnlineSource } = require('./release-feed.cjs');
const { prepareShell } = require('./release-shell.cjs');
const { writeZip } = require('./release-zip.cjs');

const project = path.resolve(__dirname, '..');
const binaries = { windows: 'VirtualRoomLauncher.exe', macos: 'VirtualRoomLauncher.app', linux: './VirtualRoomLauncher' };

function playerGuide(config, online, games) {
  const launch = binaries[platform];
  const instructions = [
    'VirtualRoomLauncher ' + config.version + '  |  ' + platform + ' ' + process.arch + '  |  ' + config.channel,
    '',
    '請先完整解壓縮至一般資料夾，再執行 ' + launch + '。請勿從壓縮檔內直接啟動。',
    '先在瀏覽器登入帳戶，再從個人庫選取遊戲並安裝。登入、安裝及遊玩需連線至帳戶服務。',
    online ? '安裝與更新需要網路連線。按「檢查更新」可取得新發行的遊戲。'
      : '請保留同一層的 feed 資料夾。此包為離線快照，後續新版本請向發行者索取新版完整包。',
    '',
    'Extract the entire ZIP into a normal folder before running ' + launch + '.',
    'Sign in through your browser and install from your library. The account service must be reachable even for a local snapshot.',
    online ? 'Connect to the Internet and use Check for updates to refresh the catalog.'
      : 'Keep the feed folder. This offline snapshot requires a new package for future releases.',
    ''
  ];
  if (config.gameDelivery) {
    instructions.push('遊戲由帳戶服務授權下載。此安裝包不含遊戲檔案。',
      'Authorized downloads only. No game files are bundled.');
  } else {
    instructions.push('Package contents, subject to account access / 打包內容，仍須帳戶授權', ...games.map(id => '  ' + id));
    if (!games.length) instructions.unshift('PREVIEW ONLY / 空目錄測試版，沒有可安裝的遊戲。', '');
  }
  if (config.accountServer?.startsWith('http:')) {
    instructions.unshift('LOCAL TEST / 本機測試 · Start VirtualRoomServices on this computer. 需在本機啟動帳戶服務。', '');
  }
  return instructions.join('\r\n') + '\r\n';
}

function settings(root, override, remote) {
  const config = remote ?? JSON.parse(fs.readFileSync(path.join(root, 'launcher.json'), 'utf8'));
  if (!platform || typeof config.version !== 'string' || !/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/.test(config.version) ||
      typeof config.channel !== 'string' || !token.test(config.channel) ||
      !Number.isSafeInteger(config.build) || config.build < 1) throw new Error('Invalid launcher version, build or channel');
  if (config.gameDelivery !== undefined) {
    if (override !== undefined) throw new Error('Private builds cannot override the game source.');
    const accountServer = accountOrigin(config.accountServer);
    const objectOrigin = accountOrigin(config.gameDelivery?.objectOrigin);
    const environment = config.gameDelivery?.environment;
    if (!['development', 'staging', 'production'].includes(environment)) throw new Error('Invalid environment');
    const local = environment === 'development' && config.channel === 'development';
    if (!local) {
      validateOnlineSource(accountServer);
      validateOnlineSource(objectOrigin);
    }
    const launcherSource = config.launcherSource === null && local ? null : validateOnlineSource(config.launcherSource);
    // Whitelist only public settings. Never include the private feed path or provider secrets.
    return { target: launcherSource, config: { version: config.version, build: config.build,
      channel: config.channel, accountServer, launcherSource, gameDelivery: { environment, objectOrigin },
      ...(remote && { ssoGames: remote.ssoGames }),
      ...(config.worldAddress !== undefined && { worldAddress: worldAddress(config.worldAddress, local) }) } };
  }
  const source = override ?? config.source;
  if (typeof source !== 'string' || !source.trim()) throw new Error('Missing release source');
  const online = /^https:\/\//i.test(source);
  if (!online && source.includes('://')) throw new Error('Use a local feed directory or public HTTPS source');
  const target = online ? validateOnlineSource(source) : path.resolve(root, source);
  // Config is relative to bootstrap.cjs, not the executable or current directory.
  const relative = platform === 'macos' ? '../../../../feed' : '../../feed';
  const accountServer = accountOrigin(config.accountServer);
  if (accountServer?.startsWith('http:') && (online || config.channel !== 'development')) {
    throw new Error('公開發行前請將 launcher.json 的 accountServer 設成已部署的 HTTPS 帳戶服務。');
  }
  return { target, config: { version: config.version, build: config.build, channel: config.channel, accountServer,
    source: online ? target : relative } };
}

function outputFolder(root) {
  let folder = root;
  for (const name of ['dist', 'releases']) {
    folder = path.join(folder, name);
    if (!fs.existsSync(folder)) fs.mkdirSync(folder);
    if (!fs.lstatSync(folder).isDirectory()) throw new Error('Invalid distribution folder: ' + folder);
  }
  return folder;
}

async function buildRelease({ root = project, source, expectedRevision, allowEmpty = false, onProgress,
  remote, beforeCommit } = {}) {
  root = fs.realpathSync(root);
  const { target, config } = settings(root, source, remote);
  // Re-export only the public key. No publisher private key is required for either mode.
  const key = crypto.createPublicKey(fs.readFileSync(path.join(root, 'publisher.pem')));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 publisher.pem');
  const publicKey = key.export({ type: 'spki', format: 'pem' });
  const privateDelivery = !!config.gameDelivery;
  const { games, online, entries, revision } = privateDelivery && !target ?
    { games: [], online: true, entries: [] } : await planFeed({
    source: target, platform, channel: config.channel, publicKey, expectedRevision,
    launcherOnly: privateDelivery, requireLauncher: !!remote, allowEmpty: privateDelivery || allowEmpty
  });
  const output = outputFolder(root);
  const kind = privateDelivery ? 'Private-' + config.gameDelivery.environment :
    (online ? 'Online' : 'Offline') + (games.length ? '' : '-Preview');
  const stamp = new Date().toISOString().replace(/[-:.]/g, '');
  const filename = ['VirtualRoomLauncher', config.version, 'b' + config.build, platform, process.arch,
    config.channel, kind, stamp, crypto.randomBytes(3).toString('hex')].join('-') + '.zip';
  const file = path.join(output, filename);
  const checksumFile = file + '.sha256';
  const shell = prepareShell(root, config, publicKey);
  const temp = path.join(output, '.' + crypto.randomUUID() + '.part');
  let checksumWritten = false;
  try {
    // Record the exact EXE for the operator's Authenticode check. The ZIP writer
    // verifies this digest again while copying, catching a changed runtime.
    let launcherSha256;
    if (remote) {
      const executable = shell.entries.find(item => item.name === 'VirtualRoomLauncher.exe');
      const digest = crypto.createHash('sha256');
      for await (const block of fs.createReadStream(executable.file)) digest.update(block);
      launcherSha256 = executable.sha256 = digest.digest('hex');
    }
    const items = [...shell.entries, { name: 'README.txt', data: playerGuide(config, online, games) }, ...entries];
    const zip = await writeZip(temp, items.map(item => ({ ...item, name: 'VirtualRoomLauncher/' + item.name })), onProgress);
    if (!online) {
      // Do not finish a stale ZIP if an operator delisted or replaced a game during compression.
      const latest = fs.readFileSync(path.join(target, 'catalog.json'));
      if (crypto.createHash('sha256').update(latest).digest('hex') !== revision) {
        throw new Error('Catalog changed. Refresh and try again.');
      }
    }
    beforeCommit?.();
    fs.writeFileSync(checksumFile, zip.sha256 + '  ' + filename + '\n', { flag: 'wx', flush: true });
    checksumWritten = true;
    fs.renameSync(temp, file);
    return { file, checksumFile, ...zip, games, online, privateDelivery, ...(remote && { launcherSha256 }) };
  } catch (error) {
    if (checksumWritten) fs.rmSync(checksumFile, { force: true });
    fs.rmSync(temp, { force: true });
    throw error;
  } finally {
    shell.cleanup?.();
  }
}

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

module.exports = { buildRelease, outputFolder, settings };
if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
