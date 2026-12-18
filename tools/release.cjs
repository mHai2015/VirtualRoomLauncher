#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { platform, token } = require('../runtime.cjs');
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
    '在「全部遊戲」選取遊戲並按「安裝遊戲」。介面語言可在 Settings → Language 設定。',
    online ? '安裝與更新需要網路連線。按「檢查更新」可取得新發行的遊戲。'
      : '請保留同一層的 feed 資料夾。此包為離線快照，後續新版本請向發行者索取新版完整包。',
    '',
    'Extract the entire ZIP into a normal folder before running ' + launch + '.',
    'Select a title under All games and click Install. Keep the extracted folder together.',
    online ? 'Connect to the Internet and use Check for updates to refresh the catalog.'
      : 'Keep the feed folder. This offline snapshot requires a new package for future releases.',
    '', 'Games at build time / 打包時可安裝的遊戲', ...games.map(id => '  ' + id)
  ];
  if (!games.length) instructions.unshift('PREVIEW ONLY / 空目錄測試版，沒有可安裝的遊戲。', '');
  return instructions.join('\r\n') + '\r\n';
}

function settings(root, override) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'launcher.json'), 'utf8'));
  if (!platform || typeof config.version !== 'string' || !/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/.test(config.version) ||
      typeof config.channel !== 'string' || !token.test(config.channel) ||
      !Number.isSafeInteger(config.build) || config.build < 1) throw new Error('Invalid launcher version, build or channel');
  const source = override ?? config.source;
  if (typeof source !== 'string' || !source.trim()) throw new Error('Missing release source');
  const online = /^https:\/\//i.test(source);
  if (!online && source.includes('://')) throw new Error('Use a local feed directory or public HTTPS source');
  const target = online ? validateOnlineSource(source) : path.resolve(root, source);
  // Config is relative to bootstrap.cjs, not the executable or current directory.
  const relative = platform === 'macos' ? '../../../../feed' : '../../feed';
  return { target, config: { version: config.version, build: config.build, channel: config.channel,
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

async function buildRelease({ root = project, source, expectedRevision, allowEmpty = false, onProgress } = {}) {
  root = fs.realpathSync(root);
  const { target, config } = settings(root, source);
  // Re-export only the public key. No publisher private key is required for either mode.
  const key = crypto.createPublicKey(fs.readFileSync(path.join(root, 'publisher.pem')));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected Ed25519 publisher.pem');
  const publicKey = key.export({ type: 'spki', format: 'pem' });
  const { games, online, entries, revision } = await planFeed({
    source: target, platform, channel: config.channel, publicKey, expectedRevision, allowEmpty
  });
  const output = outputFolder(root);
  const kind = (online ? 'Online' : 'Offline') + (games.length ? '' : '-Preview');
  const stamp = new Date().toISOString().replace(/[-:.]/g, '');
  const filename = ['VirtualRoomLauncher', config.version, 'b' + config.build, platform, process.arch,
    config.channel, kind, stamp, crypto.randomBytes(3).toString('hex')].join('-') + '.zip';
  const file = path.join(output, filename);
  const checksumFile = file + '.sha256';
  const shell = prepareShell(root, config, publicKey);
  const temp = path.join(output, '.' + crypto.randomUUID() + '.part');
  let checksumWritten = false;
  try {
    const items = [...shell.entries, { name: 'README.txt', data: playerGuide(config, online, games) }, ...entries];
    const zip = await writeZip(temp, items.map(item => ({ ...item, name: 'VirtualRoomLauncher/' + item.name })), onProgress);
    if (!online) {
      // Do not finish a stale ZIP if an operator delisted or replaced a game during compression.
      const latest = fs.readFileSync(path.join(target, 'catalog.json'));
      if (crypto.createHash('sha256').update(latest).digest('hex') !== revision) {
        throw new Error('Catalog changed. Refresh and try again.');
      }
    }
    fs.writeFileSync(checksumFile, zip.sha256 + '  ' + filename + '\n', { flag: 'wx', flush: true });
    checksumWritten = true;
    fs.renameSync(temp, file);
    return { file, checksumFile, ...zip, games, online };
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
  if (!result.games.length) console.warn('PREVIEW ONLY / 目前沒有可安裝的上架遊戲。');
  console.log(result.online ? 'HTTPS' : 'Offline', '| Games:', result.games.join(', ') || '0');
  console.log('ZIP:', result.file);
  console.log('SHA-256:', result.sha256);
  console.log('Checksum:', result.checksumFile);
}

module.exports = { buildRelease };
if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
