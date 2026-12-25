'use strict';

// Only the desktop runtime and the player's application belong in a release.
// Do not recursively archive a working dist/ or a developer's resource tree.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const common = ['version', 'LICENSE', 'LICENSES.chromium.html'];
const chromium = ['chrome_100_percent.pak', 'chrome_200_percent.pak', 'icudtl.dat',
  'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader_icd.json'];
const libraries = {
  win32: ['d3dcompiler_47.dll', 'dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll',
    'vk_swiftshader.dll', 'vulkan-1.dll'],
  linux: ['libffmpeg.so', 'libvk_swiftshader.so', 'libvulkan.so.1',
    'chrome_crashpad_handler', 'chrome-sandbox']
};

// Keep this list in sync with bootstrap.cjs and the files referenced by ui/.
const application = ['bootstrap.cjs', 'runtime.cjs',
  'app/browser-login.cjs', 'app/platform-client.cjs', 'app/private-delivery.cjs', 'app/game-launch.cjs',
  'app/main.cjs', 'app/preload.cjs', 'app/feed.cjs', 'app/installer.cjs', 'app/library.cjs',
  'ui/index.html', 'ui/bridge.js', 'ui/launcher.css', 'ui/launcher.js', 'ui/valley.svg',
  'ui/QingquanOcean-Island.png', 'ui/QingquanOcean-Walking.png',
  'ui/QingquanValley-FromRefuge.png', 'ui/T_FieldJournal.png'];

function regular(root, relative) {
  const file = path.join(root, relative);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ||
      path.relative(fs.realpathSync(root), fs.realpathSync(file)) !== path.normalize(relative)) {
    throw new Error('Missing or linked release file: ' + relative);
  }
  return file;
}

function runtimeFor(root, version) {
  const candidates = [
    [path.join(root, 'node_modules/electron/dist'), false],
    [path.join(root, 'dist', process.platform + '-' + process.arch), true]
  ];
  for (const [folder, bundled] of candidates) {
    if (!fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) continue;
    const file = path.join(folder, 'version');
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ||
        fs.readFileSync(file, 'utf8').trim() !== version) continue;
    const name = (bundled ? 'VirtualRoomLauncher' : 'electron') + (process.platform === 'win32' ? '.exe' : '');
    if (process.platform === 'darwin') {
      // Start from the original Electron.app, never from an edited app bundle.
      if (!bundled && fs.lstatSync(path.join(folder, 'Electron.app'))?.isDirectory()) return { folder };
    } else if (fs.existsSync(path.join(folder, name))) return { folder, name };
  }
  throw new Error('找不到目前平台的 Electron ' + version +
    '。請在發行機執行 npm ci 和 node node_modules/electron/install.js，然後重新打包。');
}

function shellFiles(root, config, publicKey, pkg) {
  const metadata = { name: pkg.name, productName: pkg.productName, version: config.version, main: 'bootstrap.cjs' };
  return [
    ...application.map(name => ({ name, file: regular(root, name) })),
    { name: 'publisher.pem', data: publicKey },
    { name: 'package.json', data: JSON.stringify(metadata) },
    { name: 'launcher.json', data: JSON.stringify(config, null, 2) }
  ];
}

// Frameworks contain real symlinks and empty localization directories. Preserve
// both, along with executable bits, after updating and signing the app bundle.
function macEntries(folder, prefix, entries) {
  for (const part of fs.readdirSync(folder).sort()) {
    const file = path.join(folder, part);
    const name = prefix + part;
    const stat = fs.lstatSync(file);
    const mode = stat.mode;
    if (stat.isSymbolicLink()) entries.push({ name, mode, data: fs.readlinkSync(file) });
    else if (stat.isDirectory()) {
      entries.push({ name: name + '/', mode });
      macEntries(file, name + '/', entries);
    } else if (stat.isFile()) entries.push({ name, mode, file });
    else throw new Error('Unexpected macOS runtime file: ' + name);
  }
}

function macShell(folder, files, version, entries) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vrl-release-'));
  const cleanup = () => fs.rmSync(temp, { force: true, recursive: true });
  try {
    const app = path.join(temp, 'VirtualRoomLauncher.app');
    const base = path.join(app, 'Contents/Resources/app');
    fs.cpSync(path.join(folder, 'Electron.app'), app, { recursive: true, verbatimSymlinks: true,
      filter: file => !['default_app.asar', '.DS_Store'].includes(path.basename(file)) });
    for (const item of files) {
      const dest = path.join(base, item.name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, item.data ?? fs.readFileSync(item.file), { flag: 'wx' });
    }
    const plist = path.join(app, 'Contents/Info.plist');
    for (const [key, value] of Object.entries({
      CFBundleName: 'VirtualRoomLauncher', CFBundleDisplayName: 'VirtualRoom Launcher',
      CFBundleIdentifier: 'com.virtualroom.launcher', CFBundleShortVersionString: version
    })) execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :' + key + ' ' + value, plist]);
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app]);
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
    macEntries(app, 'VirtualRoomLauncher.app/', entries);
    return { entries, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

function prepareShell(root, config, publicKey) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const runtime = runtimeFor(root, pkg.devDependencies.electron);
  const files = shellFiles(root, config, publicKey, pkg);
  const runtimeFile = name => ({ name, file: regular(runtime.folder, name) });
  const entries = common.map(runtimeFile);
  if (process.platform === 'darwin') return macShell(runtime.folder, files, config.version, entries);

  const executable = process.platform === 'win32' ? 'VirtualRoomLauncher.exe' : 'VirtualRoomLauncher';
  entries.push({ name: executable, file: regular(runtime.folder, runtime.name), mode: 0o100755 });
  for (const name of [...chromium, ...libraries[process.platform]]) {
    const item = runtimeFile(name);
    if (['chrome_crashpad_handler', 'chrome-sandbox'].includes(name)) item.mode = 0o100755;
    entries.push(item);
  }
  const locales = fs.readdirSync(path.join(runtime.folder, 'locales')).filter(name => /^[a-zA-Z0-9_-]+\.pak$/.test(name));
  if (!locales.includes('en-US.pak')) throw new Error('Missing Electron locales');
  entries.push(...locales.sort().map(name => runtimeFile('locales/' + name)));
  entries.push(...files.map(item => ({ ...item, name: 'resources/app/' + item.name })));
  return { entries };
}

module.exports = { prepareShell };
