#!/usr/bin/env node
'use strict';

// Offline publisher. The feed contains only signed metadata and immutable, content-addressed data.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { validateManifest } = require('../app/installer.cjs');
const { token, verifyCatalog } = require('../runtime.cjs');
const storage = require('./game-archive.cjs');

const CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_CATALOG = 4 * 1024 * 1024;
const MAX_MANIFEST = 64 * 1024 * 1024;
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const bytes = data => Buffer.from(JSON.stringify(data));
const privateHeader = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

function keygen({ private: secret, public: pinned }) {
  ensure(secret && pinned && path.resolve(secret) !== path.resolve(pinned), 'Choose distinct --private and --public files');
  ensure(!fs.existsSync(secret) && !fs.existsSync(pinned), 'Refusing to overwrite a key');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  for (const file of [secret, pinned]) fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(secret, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  fs.writeFileSync(pinned, publicKey.export({ type: 'spki', format: 'pem' }), { flag: 'wx' });
}

function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function directory(root) {
  fs.mkdirSync(root, { recursive: true });
  ensure(!fs.lstatSync(root).isSymbolicLink(), 'Linked output directory: ' + root);
  return fs.realpathSync(root);
}

function atomicWrite(file, buffer) {
  const tmp = file + '.' + crypto.randomUUID() + '.part';
  fs.writeFileSync(tmp, buffer, { flag: 'wx' });
  try {
    fs.renameSync(tmp, file);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

// Never trust a pre-existing blob by name alone. An incomplete feed must not be signed.
function putObject(root, buffer, suffix = '') {
  const digest = hash(buffer);
  const file = path.join(root, digest + suffix);
  if (fs.existsSync(file)) {
    const stat = fs.lstatSync(file);
    ensure(stat.isFile() && stat.size === buffer.length && hash(fs.readFileSync(file)) === digest,
      'Corrupt existing object: ' + file);
  } else {
    atomicWrite(file, buffer);
  }
  return digest;
}

function excluded(name) {
  return /^(?:\.git|\.svn|\.ssh|\.aws|\.env(?:\..*)?|\.npmrc|\.DS_Store|Thumbs\.db|UserEngine\.ini|Saved|Intermediate|DerivedDataCache|__pycache__|Manifest_(?:DebugFiles|NonUFSFiles|UFSFiles)_.*\.txt)$/i.test(name)
    || /\.(?:pdb|dSYM|tmp|part|bak|log|key|pem|p8|p12|pfx|jks|keystore|sqlite3?(?:-.*)?|db(?:-.*)?|pyc)$/i.test(name);
}

function* walk(root, prefix = '') {
  for (const name of fs.readdirSync(root).sort()) {
    if (excluded(name)) continue;
    const absolute = path.join(root, name);
    const relative = prefix + name;
    const stat = fs.lstatSync(absolute);
    if (stat.isDirectory()) yield* walk(absolute, relative + '/');
    else {
      ensure(stat.isFile(), 'Unsafe link or non-file: ' + relative);
      yield { absolute, relative, stat };
    }
  }
}

function packageFile(file, entry, chunksRoot, buffer, advance) {
  const { absolute, relative, stat } = file;
  const digest = crypto.createHash('sha256');
  const chunks = [];
  const fd = fs.openSync(absolute, 'r');
  try {
    const opened = fs.fstatSync(fd);
    ensure(stat.ino === opened.ino && stat.dev === opened.dev, 'File changed: ' + relative);
    for (let offset = 0; offset < stat.size; offset += CHUNK_SIZE) {
      const chunk = buffer.subarray(0, Math.min(CHUNK_SIZE, stat.size - offset));
      let filled = 0;
      while (filled < chunk.length) {
        const count = fs.readSync(fd, chunk, filled, chunk.length - filled, offset + filled);
        ensure(count, 'Truncated source: ' + relative);
        filled += count;
      }
      if (offset === 0) {
        ensure(!privateHeader.test(chunk.subarray(0, 16384).toString('latin1')), 'Private key detected in ' + relative);
      }
      digest.update(chunk);
      chunks.push(putObject(chunksRoot, chunk));
      advance(chunk.length);
    }
    const after = fs.fstatSync(fd);
    ensure(stat.size === after.size && stat.mtimeMs === after.mtimeMs, 'Source changed: ' + relative);
  } finally {
    fs.closeSync(fd);
  }
  return {
    path: relative, size: stat.size, sha256: digest.digest('hex'), chunks,
    executable: relative === entry || Boolean(stat.mode & 0o111)
  };
}

// Resolve existing parents even if the destination has not been created yet.
// A read-only preview must never create the output directory or any lock files.
function outputPath(folder) {
  ensure(typeof folder === 'string' && folder, 'Required: --out');
  const resolved = path.resolve(folder);
  const stat = fs.lstatSync(resolved, { throwIfNoEntry: false });
  if (stat) {
    ensure(stat.isDirectory(), 'Invalid or linked output directory: ' + resolved);
    return fs.realpathSync(resolved);
  }
  const parent = path.dirname(resolved);
  ensure(parent !== resolved, 'Missing output drive');
  return path.join(outputPath(parent), path.basename(resolved));
}

function inspectCatalog({ out, publicKey }) {
  const file = path.join(outputPath(out), 'catalog.json');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { payload: { schema: 1, games: [] }, revision: 'empty' };
  ensure(stat.isFile() && stat.size <= MAX_CATALOG, 'Invalid catalog file');
  const raw = fs.readFileSync(file);
  let payload;
  try {
    payload = verifyCatalog({ publicKey }, JSON.parse(raw));
  } catch (error) {
    throw new Error('Cannot verify existing catalog: ' + error.message);
  }

  // Older clients read only games. The same signature also covers the archives.
  const ids = new Set(payload.games.map(g => g.id));
  ensure(payload.games.every(game => game.archive === undefined), 'Listed games cannot be archived');
  ensure(payload.unlisted === undefined || Array.isArray(payload.unlisted), 'Invalid archive');
  for (const game of payload.unlisted ?? []) {
    ensure(typeof game?.id === 'string' && token.test(game.id) && game.id !== 'launcher' &&
      !ids.has(game.id) && typeof game.title === 'string' && Array.isArray(game.releases) &&
      game.releases.length > 0, 'Invalid or duplicate unlisted game');
    storage.checkMarker(game);
    ids.add(game.id);
  }
  return { payload, revision: hash(raw) };
}

function signingContext(options) {
  ensure(options.key, 'Required: --key');
  const out = outputPath(options.out);
  let secret, key;
  try {
    secret = fs.realpathSync(options.key);
    const stat = fs.statSync(secret);
    ensure(stat.isFile() && stat.size < 16384, 'Invalid key file');
    key = crypto.createPrivateKey(fs.readFileSync(secret));
  } catch {
    // File-system errors can contain the private path. Keep it out of GUI responses.
    throw new Error('Cannot read the signing key. Check the selected Ed25519 private key.');
  }
  ensure(!isInside(out, secret), 'Keep the signing key outside the feed');
  ensure(key.asymmetricKeyType === 'ed25519', 'Expected an Ed25519 private key');
  const publicKey = crypto.createPublicKey(key);
  if (options.publicKey !== undefined) {
    ensure(publicKey.equals(crypto.createPublicKey(options.publicKey)), 'Signing key does not match publisher');
  }
  return { out, secret, key, publicKey: publicKey.export({ type: 'spki', format: 'pem' }) };
}

function snapshot(context, expectedRevision) {
  const { payload, revision } = inspectCatalog(context);
  ensure(expectedRevision === undefined || revision === expectedRevision, 'Catalog changed. Refresh and try again.');
  return payload;
}

// All writers use the same exclusive lock and recheck the browser's snapshot
// after acquiring it. Only a validated, signed catalog can replace the old one.
function changeCatalog(options, change) {
  const context = signingContext(options);
  const { key, out, publicKey } = context;
  directory(out);
  const lock = path.join(out, '.publish.lock');
  const handle = fs.openSync(lock, 'wx');
  try {
    const payload = snapshot(context, options.expectedRevision);
    const { afterCommit, ...result } = change(payload, context) ?? {};
    const signature = crypto.sign(null, bytes(payload), key).toString('base64');
    const catalog = { payload, signature };
    const catalogBytes = bytes(catalog);
    ensure(catalogBytes.length <= MAX_CATALOG, 'Catalog exceeds launcher 4 MiB limit');
    verifyCatalog({ publicKey }, catalog);
    atomicWrite(path.join(out, 'catalog.json'), catalogBytes);
    // Reclaim exclusive objects only after committing, before releasing the lock.
    return { catalog, ...result, ...afterCommit?.() };
  } finally {
    fs.closeSync(handle);
    fs.unlinkSync(lock);
  }
}

function prepareRelease(options, payload, { out, secret }) {
  const { id, platform, channel = 'stable', version, base = false, mode } = options;
  const build = Number(options.build);
  ensure(options.source && options.entry, 'Required: --source --entry');
  ensure(typeof id === 'string' && token.test(id) && typeof channel === 'string' && token.test(channel),
    'Invalid id or channel');
  ensure(!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id), 'Reserved Windows directory name');
  ensure(['windows', 'macos', 'linux'].includes(platform), 'Invalid platform');
  ensure(version && typeof version === 'string' && /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/.test(version), 'Invalid version');
  ensure(Number.isSafeInteger(build) && build > 0 && typeof base === 'boolean', 'Invalid build or base');
  const entry = options.entry.replaceAll('\\', '/');
  if (id === 'launcher') ensure(entry === 'app/main.cjs', 'Launcher entry must be app/main.cjs');

  ensure(mode === undefined || mode === 'create' || mode === 'update', 'Invalid publish mode');
  ensure(!payload.unlisted?.some(g => g.id === id), 'Game is unlisted. Relist it before publishing another build.');
  let game = payload.games.find(g => g.id === id);
  ensure(mode !== 'create' || !game, 'Game ID already exists');
  ensure(mode !== 'update' || game, 'Game ID does not exist');
  if (!game) {
    game = { id, title: id, description: '', releases: [] };
    payload.games.push(game);
  }
  if (options.title !== undefined) game.title = options.title.trim();
  if (options.description !== undefined) game.description = options.description.trim();
  ensure(game.title.length > 0, 'Empty title');
  const lane = game.releases.filter(r => r.platform === platform && r.channel === channel);
  ensure(!lane.some(r => r.build === build), 'Build already published for this platform/channel');
  ensure(!lane.some(r => r.build > build), 'Build must increase for this platform/channel');

  const source = fs.realpathSync(options.source);
  ensure(!isInside(source, out) && !isInside(out, source), 'Source and feed must be disjoint');
  ensure(!isInside(source, secret), 'Keep the signing key outside the source');
  const sourceFiles = [...walk(source)];
  ensure(sourceFiles.some(f => f.relative === entry && f.stat.size > 0), 'Missing or empty entry: ' + entry);
  if (id === 'launcher') {
    ensure(sourceFiles.some(f => f.relative === 'ui/index.html') &&
      sourceFiles.every(f => /^(app|ui)\//.test(f.relative)), 'Use the launcher dist/payload directory');
  }
  const size = sourceFiles.reduce((sum, f) => sum + f.stat.size, 0);
  ensure(Number.isSafeInteger(size), 'Invalid source size');
  const sourceRevision = hash(bytes(sourceFiles.map(({ absolute, stat }) => [absolute, stat.size, stat.mtimeMs, stat.ino])));
  ensure(options.expectedSourceRevision === undefined || options.expectedSourceRevision === sourceRevision,
    'Source changed. Preview the package again.');
  const metadata = { schema: 1, id, platform, channel, build, version, entry };
  return { game, lane, metadata, sourceFiles, size, sourceRevision, base };
}

function preview(options) {
  const context = signingContext(options);
  const payload = snapshot(context, options.expectedRevision);
  const { metadata, sourceFiles, size, sourceRevision } = prepareRelease(options, payload, context);
  // Validate the inventory with the installer's own path and collision rules.
  // File contents and final hashes are checked during the actual publication.
  const empty = hash('');
  const files = sourceFiles.map(f => ({ path: f.relative, size: 0, executable: false, sha256: empty, chunks: [] }));
  validateManifest({ ...metadata, files });
  return { fileCount: files.length, size, entry: metadata.entry, sourceRevision };
}

function publish(options) {
  return changeCatalog(options, (payload, context) => {
    const { game, lane, metadata, sourceFiles, size, base } = prepareRelease(options, payload, context);
    const { platform, channel, build, version, entry } = metadata;
    const chunks = directory(path.join(context.out, 'chunks'));
    const buffer = Buffer.allocUnsafe(CHUNK_SIZE);
    let done = 0;
    function advance(length) {
      done += length;
      options.onProgress?.({ done, total: size });
    }
    const files = sourceFiles.map(f => packageFile(f, entry, chunks, buffer, advance));
    const manifest = validateManifest({ ...metadata, files });
    const manifestBytes = bytes(manifest);
    ensure(manifestBytes.length <= MAX_MANIFEST, 'Manifest exceeds launcher 64 MiB limit');
    const sha256 = putObject(directory(path.join(context.out, 'manifests')), manifestBytes, '.json');
    const release = { platform, channel, build, version, base, size, manifest: 'manifests/' + sha256 + '.json', sha256 };
    if (base) for (const prior of lane) prior.base = false;
    game.releases.push(release);
    return { manifest, release };
  });
}

// Moving and restoring share the same lock and stale-catalog guard as publish.
function migrate(options, restoring) {
  const { id, directory: folder, onProgress } = options;
  ensure(typeof id === 'string' && token.test(id) && id !== 'launcher', 'Invalid or reserved game id');
  ensure(typeof folder === 'string' && folder.trim(), 'Required: --directory');
  return changeCatalog(options, (payload, context) => {
    const game = payload.unlisted?.find(item => item.id === id);
    ensure(game, 'Only unlisted games can be archived or restored');
    const location = outputPath(folder);
    ensure(!isInside(context.out, location) && !isInside(location, context.out),
      'Archive directory and feed must be disjoint');
    return restoring ? storage.restore(context, game, location, onProgress)
      : storage.archive(context, payload, game, location, onProgress);
  });
}

const archiveGame = options => migrate(options, false);
const restoreGame = options => migrate(options, true);

function setListed(options) {
  const { id, listed } = options;
  ensure(typeof id === 'string' && token.test(id) && id !== 'launcher', 'Invalid or reserved game id');
  ensure(typeof listed === 'boolean', 'Expected listed to be a boolean');
  return changeCatalog(options, (payload, { out }) => {
    const archive = payload.unlisted ?? [];
    const from = listed ? archive : payload.games;
    const to = listed ? payload.games : archive;
    const index = from.findIndex(game => game.id === id);
    ensure(index !== -1, listed ? 'Unlisted game not found' : 'Listed game not found');
    const [game] = from.splice(index, 1);
    ensure(!game.archive, 'Restore the archived game before relisting');
    if (listed) storage.verifyLocalGame(out, game, options.onProgress);
    to.push(game);
    if (archive.length) payload.unlisted = archive;
    else delete payload.unlisted;
  });
}

function cli([command, ...args]) {
  const flags = {
    keygen: 'private public',
    publish: 'key out source id title description platform channel build version entry',
    unlist: 'key out id',
    relist: 'key out id',
    archive: 'key out id directory',
    restore: 'key out id directory'
  };
  ensure(Object.hasOwn(flags, command), 'Use keygen, publish, unlist, relist, archive or restore. See docs/Publishing.md.');
  const options = Object.fromEntries(flags[command].split(' ').map(name => [name, { type: 'string' }]));
  if (command === 'publish') options.base = { type: 'boolean' };
  const { values } = parseArgs({ args, options });
  if (command === 'keygen') {
    keygen(values);
    console.log('Created Ed25519 signing pair. Keep the private file outside the feed.');
  } else if (command === 'publish') {
    const { manifest, release } = publish(values);
    console.log('Published', manifest.id, manifest.platform, manifest.channel, 'build', manifest.build,
      '| files:', manifest.files.length, '| bytes:', release.size, '|', release.manifest);
  } else if (command === 'archive' || command === 'restore') {
    const result = command === 'archive' ? archiveGame(values) : restoreGame(values);
    console.log(command === 'archive' ? 'Archived' : 'Restored (still unlisted)', values.id,
      '| directory:', result.directory, '| bytes:', result.bytes, '| reclaimed:', result.removedBytes);
    if (result.cleanupFailures) console.warn('Source objects retained after cleanup errors:', result.cleanupFailures);
  } else {
    setListed({ ...values, listed: command === 'relist' });
    console.log(command === 'relist' ? 'Relisted' : 'Unlisted', values.id);
  }
}

module.exports = { keygen, inspectCatalog, preview, publish, setListed, archiveGame, restoreGame };
if (require.main === module) {
  try { cli(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
