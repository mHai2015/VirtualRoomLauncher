'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { inspectCatalog } = require('../publish.cjs');
const { environments, readPolicy } = require('../delivery.cjs');
const { validateOnlineSource } = require('../release-feed.cjs');
const { pickPath } = require('../pick-path.cjs');

const platform = { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform];
const workerFile = path.join(__dirname, 'worker.cjs');

function ensure(value, message) {
  if (!value) throw new Error(message);
}

function field(value, length, required = true) {
  ensure(typeof value === 'string' && value.length <= length && !value.includes('\0')
    && (!required || value.trim()), '欄位格式或長度無效。');
  return value.trim();
}

function execute(action, options, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, { workerData: { action, options } });
    worker.on('message', message => {
      if (message.progress) onProgress(message.progress);
      else if (message.error) reject(new Error(message.error));
      else resolve(message.result);
    });
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('發行工作未正常完成，請重新整理並檢查目錄。')));
  });
}

// One operator, one local feed, one pending review. Only the server holds signing paths.
// Neither the HTTP client nor catalog metadata can change the feed or trust anchor.
function createService({ root, out, key, deliveryRoot, picker = pickPath }) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'launcher.json'), 'utf8'));
  if (config.gameDelivery && config.source === undefined) config.source = 'feed';
  const publicKey = fs.readFileSync(path.join(root, 'publisher.pem'), 'utf8');
  const pinned = crypto.createPublicKey(publicKey);
  ensure(pinned.asymmetricKeyType === 'ed25519', 'publisher.pem 必須是 Ed25519 公鑰。');
  const fingerprint = crypto.createHash('sha256').update(pinned.export({ type: 'spki', format: 'der' })).digest('hex');
  const remote = /^https:\/\//i.test(config.source);
  // Never assume a local mirror exists just because the launcher uses HTTPS.
  // Without --out, a remote configuration can only build online ZIPs.
  const onlineOnly = remote && !out;
  const privateDelivery = config.gameDelivery !== undefined;
  const policyRoot = path.resolve(deliveryRoot || path.join(root, '../VirtualRoomServices/Delivery'));
  const policyFile = environment => path.join(policyRoot, environment, 'policy.json');
  function policies() {
    return environments.map(environment => {
      const policy = policyFile(environment);
      try {
        const { revision, releases } = readPolicy({ policy, publicKey, environment });
        return { policy, environment, revision, releases };
      } catch (error) {
        return { policy, environment, error: error.message, releases: [] };
      }
    });
  }
  const feed = onlineOnly ? null : out ? path.resolve(out) : path.resolve(root, config.source);
  const read = () => onlineOnly ? { payload: { games: [] }, revision: 'remote' } : inspectCatalog({ out: feed, publicKey });
  let onlineSource = '';
  if (remote) {
    try { onlineSource = validateOnlineSource(config.source); }
    catch { /* Never echo unsafe configured URLs or credentials into the page. */ }
  }
  const custom = remote || path.relative(feed, path.resolve(root, config.source)) !== '';
  let secret, review, busy = false, job = null;

  function selectKey(file) {
    let privateKey;
    try {
      const stat = fs.statSync(file);
      ensure(stat.isFile() && stat.size < 16384, 'Invalid signing key');
      privateKey = crypto.createPrivateKey(fs.readFileSync(file));
    } catch {
      throw new Error('無法讀取發行私鑰。請選擇正確的 Ed25519 私鑰檔案。');
    }
    ensure(crypto.createPublicKey(privateKey).equals(pinned), '私鑰與 publisher.pem 不符，未切換簽署身分。');
    secret = path.resolve(file);
    review = null;
  }
  if (key && !onlineOnly) selectKey(key);

  function snapshot() {
    const { payload, revision } = read();
    const entries = (items, listed) => items.filter(item => item.id !== 'launcher')
      .map(({ id, title, description, releases, archive }) => {
        const game = { id, title, description, releases, listed };
        if (!listed && archive) game.archive = { folder: archive.folder, createdAt: archive.createdAt };
        return game;
      });
    return {
      games: [...entries(payload.games, true), ...entries(payload.unlisted ?? [], false)],
      feed, custom, remote, revision, fingerprint, platform, channel: config.channel,
      delivery: onlineOnly ? [] : policies(),
      zip: { onlineOnly, onlineSource, arch: process.arch, version: config.version, build: config.build,
        privateDelivery, environment: config.gameDelivery?.environment, local: config.accountServer?.startsWith('http:') },
      canSign: Boolean(secret), job
    };
  }

  async function browse({ kind, source }) {
    ensure(['key', 'source', 'entry', 'archive', 'restore'].includes(kind), '未知的選擇器。');
    const keys = path.resolve(root, '../MyVirtualRoom/Saved/LauncherPrivate');
    let initial = kind === 'key' && fs.existsSync(keys) ? keys : path.dirname(root);
    if (kind === 'entry') {
      initial = fs.realpathSync(field(source, 32768));
      ensure(fs.statSync(initial).isDirectory(), '請先選擇封裝目錄。');
    }
    const file = await picker(kind, initial);
    if (!file) return { canceled: true };
    if (kind === 'key') {
      selectKey(file);
      return { canSign: true };
    }
    if (kind !== 'entry') return { path: file };
    const entry = path.relative(initial, fs.realpathSync(file));
    ensure(entry && !path.isAbsolute(entry) && entry !== '..' && !entry.startsWith('..' + path.sep),
      '啟動檔必須在所選封裝目錄內。');
    return { path: entry.split(path.sep).join('/') };
  }

  function start(action, options) {
    const current = { task: crypto.randomUUID(), id: options.id, action, state: 'running', done: 0, total: 0 };
    job = current;
    execute(action, options, progress => Object.assign(current, progress))
      .then(result => Object.assign(current, { state: 'done', result }))
      .catch(error => Object.assign(current, { state: 'failed', error: error.message }));
    return current;
  }

  async function handle(action, data) {
    if (action === 'state') return snapshot();
    if (action === 'job') return job || {};
    ensure(!busy && job?.state !== 'running', '正在執行其他操作。');
    busy = true;
    try {
      // This read-only operation never forwards a signing path, arbitrary output
      // directory or any client-supplied packaging switches to the worker.
      if (action === 'remote') {
        ensure(privateDelivery && !onlineOnly, '請先指定本機私有下載鏡像。');
        const environment = data.profile?.environment;
        ensure(['staging', 'production'].includes(environment) && ['check', 'export', 'zip'].includes(data.mode),
          '請指定遠端發行環境與操作。');
        return start(action, { root, id: 'VirtualRoomLauncher', feed, policy: policyFile(environment),
          profile: data.profile, mode: data.mode });
      }
      if (action === 'zip') {
        if (privateDelivery) {
          ensure(data.mode === 'private' && !data.source, '私有下載模式只提供啟動器 ZIP。');
          return start(action, { root, id: 'VirtualRoomLauncher' });
        }
        ensure(['offline', 'online'].includes(data.mode), '請選擇離線或連線安裝包。');
        if (data.mode === 'online') {
          const source = validateOnlineSource(field(data.source, 2048));
          return start(action, { root, id: 'VirtualRoomLauncher', source });
        }
        ensure(!onlineOnly, '離線打包請先以 --out 指定已同步的本機發行目錄。');
        const { payload, revision } = read();
        ensure(data.revision === revision, '發行目錄已有變更，請重新整理。');
        ensure(payload.games.some(game => game.id !== 'launcher' && game.releases.some(release =>
          release.platform === platform && release.channel === config.channel)), '本機目錄沒有可安裝的上架遊戲。');
        return start(action, { root, id: 'VirtualRoomLauncher', source: feed, expectedRevision: revision });
      }
      ensure(!onlineOnly, '管理遊戲請先以 --out 指定已同步的本機發行目錄。');
      if (action === 'browse') return await browse(data);
      if (action === 'lock') {
        secret = review = null;
        return { canSign: false };
      }
      // Policy changes select already signed releases. The operator needs write
      // access to the local policy folder, never the publisher's private key.
      if (action === 'delivery') {
        const id = field(data.id, 64);
        ensure(id !== 'launcher' && data.confirm === id, '確認文字與遊戲 ID 不符。');
        ensure(environments.includes(data.environment), '發行環境無效。');
        ensure(data.revision === read().revision && typeof data.policyRevision === 'string',
          '發行目錄已有變更，請重新整理。');
        review = null;
        return start(action, { id, productId: id, source: feed, publicKey,
          policy: policyFile(data.environment), environment: data.environment,
          os: data.os, arch: data.arch, channel: data.channel, build: data.build, status: data.status,
          launchMode: data.launchMode,
          expectedRevision: data.revision, expectedPolicyRevision: data.policyRevision });
      }
      ensure(secret, '請先選擇發行私鑰。');
      if (action === 'publish') {
        ensure(review && review.ticket === data.ticket && Date.now() < review.until,
          '預覽已失效，請重新檢查封裝。');
        const { options } = review;
        review = null;
        return start('publish', options);
      }
      const id = field(data.id, 64);
      ensure(id !== 'launcher', '啟動器本身請用專用發行指令。');
      const { payload, revision } = read();
      ensure(data.revision === revision, '發行目錄已有變更，請重新整理。');
      const common = { key: secret, out: feed, publicKey, id, expectedRevision: data.revision };
      const unlisted = payload.unlisted?.find(game => game.id === id);
      if (action === 'archive' || action === 'restore') {
        ensure(data.confirm === id, '確認文字與遊戲 ID 不符。');
        ensure(unlisted, '只能對已下架的遊戲執行存檔或還原。');
        ensure(action === 'archive' ? !unlisted.archive : unlisted.archive,
          action === 'archive' ? '此遊戲已封存。' : '此遊戲尚未封存。');
        const directory = field(data.directory, 32768);
        // A Windows root-relative path would fall back to the server's current drive.
        ensure(path.isAbsolute(directory) && (process.platform !== 'win32' || path.parse(directory).root.length > 1),
          '請選擇存檔目錄或輸入完整絕對路徑。');
        review = null;
        return start(action, { ...common, directory });
      }
      if (action === 'visibility') {
        ensure(typeof data.listed === 'boolean' && data.confirm === id, '確認文字與遊戲 ID 不符。');
        if (!data.listed) {
          for (const entry of policies()) {
            ensure(!entry.error, '請先修復無法讀取的下載政策。');
            ensure(!entry.releases.some(row => row.productId === id && row.status !== 'withdrawn'),
              '請先在「私有下載」將此遊戲的各環境及平台硬下架。');
          }
        }
        ensure(!unlisted?.archive, '請先從存檔還原，再重新上架。');
        review = null;
        return start(action, { ...common, listed: data.listed });
      }
      ensure(action === 'preview', '未知的操作。');
      review = null;
      ensure(['create', 'update'].includes(data.mode) && typeof data.base === 'boolean'
        && Number.isSafeInteger(data.build), '請檢查版本欄位。');
      const options = {
        ...common, mode: data.mode, title: field(data.title, 120), description: field(data.description, 1000, false),
        platform: field(data.platform, 12), channel: field(data.channel, 64), build: data.build,
        version: field(data.version, 64), base: data.base, source: path.resolve(field(data.source, 32768)),
        entry: field(data.entry, 32768)
      };
      const result = await execute('preview', options);
      options.expectedSourceRevision = result.sourceRevision;
      const ticket = crypto.randomUUID();
      review = { ticket, options, until: Date.now() + 10 * 60 * 1000 };
      return { ticket, fileCount: result.fileCount, size: result.size, entry: result.entry };
    } finally {
      busy = false;
    }
  }

  return { handle, feed: feed ?? '僅可產生連線安裝包。管理遊戲請以 --out 指定已同步的本機發行目錄。' };
}

module.exports = { createService };
