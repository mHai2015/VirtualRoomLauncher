'use strict';

const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const draft = $('#draft').elements;
const confirmInput = $('#decision').elements.namedItem('confirm');
const directoryInput = $('#archive-directory');
const platformName = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
const token = location.hash.slice(1) || sessionStorage.getItem('session');
if (token) sessionStorage.setItem('session', token);
history.replaceState(null, '', '/');

const icons = {
  search: 'M16 16l5 5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
  refresh: 'M3 4v6h6 M4 9a8.5 8.5 0 1 1 0 6',
  plus: 'M5 12h14 M12 5v14',
  x: 'M5 5l14 14 M5 19 19 5',
  folder: 'M2 19V5a1 1 0 0 1 1-1h6l3 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z',
  layers: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  key: 'M10 11a6 6 0 1 1 4 4l-2 2h-2v2H8v2H3v-4z M16 8h.1',
  parcel: 'M3 7 12 2l9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5v4',
  archive: 'M3 3h18v5H3z M5 8v12h14V8 M12 11v6 M9 14l3 3 3-3',
  restore: 'M3 3h18v5H3z M5 8v12h14V8 M12 11v6 M9 14l3-3 3 3',
  upload: 'M12 15V3 M6 9l6-6 6 6 M3 15v5h18v-5'
};
for (const item of all('[data-icon]')) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', icons[item.dataset.icon]);
  svg.append(path);
  item.append(svg);
}

let state;
let selected;
let filter = 'all';
let editing;
let decision;
let busy = false;

function node(tag, value, className) {
  const item = document.createElement(tag);
  if (value !== undefined) item.textContent = value;
  if (className) item.className = className;
  return item;
}

function size(bytes) {
  const scale = Math.min(4, Math.max(0, Math.floor(Math.log2(bytes || 1) / 10)));
  return Number((bytes / 1024 ** scale).toFixed(2)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][scale];
}

async function api(action, data = {}) {
  const response = await fetch('/api/' + action, {
    method: 'POST', body: JSON.stringify(data),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function explain(text) {
  const hints = [
    ['Failed to fetch', '本機後台連線中斷。請檢查終端機並重新開啟網址。'],
    ['Source changed', '封裝已變更，請重新檢查封裝。'],
    ['Catalog changed', '發行目錄已有變更，請重新整理。'],
    ['Archive directory and feed', '存檔位置必須與發行目錄分開，兩者不可相同或互相包含。'],
    ['Expected an existing archive directory', '找不到存檔資料夾。請確認磁碟已連接並選擇完整的存檔路徑。'],
    ['Missing or invalid archive.json', '請選取直接包含 archive.json 的存檔資料夾。'],
    ['Archive signature or game identity mismatch', '存檔簽章或遊戲記錄不符。請核對資料夾名稱與版本。'],
    ['Missing or linked archive directory', '找不到必要的資料夾或遇到連結。請核對清單與下載區塊。'],
    ['Missing or corrupt object', '缺少發行檔案或內容已損毀。請檢查來源及存檔備份。'],
    ['Corrupt object', '檔案雜湊驗證失敗。請從可信備份還原檔案。'],
    ['ENOSPC', '磁碟空間不足。請確認發行目錄及存檔磁碟有足夠空間。'],
    ['Missing or empty entry', '找不到啟動檔或檔案為空，請使用相對於封裝目錄的路徑。'],
    ['Source and feed must be disjoint', '請選擇獨立的封裝目錄，與發行目錄分開存放。'],
    ['Invalid version', '版本須以英文字母或數字開頭，可包含 . + _ - 及英數字。'],
    ['Cannot verify existing catalog', '目錄驗簽或格式檢查失敗，請確認公鑰與目錄來源，勿手動修改 JSON。'],
    ['Cannot read the signing key', '無法讀取私鑰。請鎖定簽署後重新選擇私鑰。'],
    ['Keep the signing key', '私鑰必須存放在封裝與發行目錄之外。']
  ];
  return hints.find(([prefix]) => text.startsWith(prefix))?.[1] || text;
}

function message(text, error = false) {
  const banner = $('#message');
  banner.hidden = !text;
  banner.classList.remove('warning');
  banner.classList.toggle('error', error);
  banner.textContent = text;
  if (text) banner.scrollIntoView({ block: 'nearest' });
}

async function run(task) {
  if (busy) return;
  busy = true;
  message('');
  for (const el of all('dialog .error')) el.hidden = true;
  const modal = $('dialog[open]');
  if (modal) modal.setAttribute('aria-busy', 'true');
  try {
    await task();
  } catch (error) {
    const text = explain(error.message);
    const problem = $('dialog[open] .error');
    if (problem) {
      problem.hidden = false;
      problem.textContent = text;
      problem.scrollIntoView({ block: 'nearest' });
    } else message(text, true);
  } finally {
    busy = false;
    modal?.removeAttribute('aria-busy');
  }
}

function current() {
  return state.games.find(game => game.id === selected);
}

function statusLabel(game) {
  if (game.archive) return '已封存';
  return game.listed ? '已上架' : '已下架';
}

// A stored game is still unlisted and should remain visible in both filters.
function matchesStatus(game) {
  if (filter === 'archived') return Boolean(game.archive);
  return filter === 'all' || game.listed === (filter === 'live');
}

function renderList() {
  const query = $('#search').value.toLowerCase().trim();
  const games = state.games.filter(g => matchesStatus(g) &&
    [g.id, g.title].some(s => s.toLowerCase().includes(query)));
  for (const tab of all('[data-filter]')) tab.setAttribute('aria-pressed', tab.dataset.filter === filter);
  $('#count').textContent = state.games.length;
  if (!games.some(g => g.id === selected)) selected = games[0]?.id;
  const list = $('#games');
  list.replaceChildren();
  if (!games.length) list.append(node('p', state.games.length ? '沒有符合的遊戲' : '目錄空白'));
  for (const item of games) {
    const button = node('button');
    button.setAttribute('aria-current', item.id === selected);
    button.title = item.title + ' · ' + item.id;
    const room = item.id === 'myvirtualroom';
    const shade = ['amber', 'lilac', ''][item.id.charCodeAt(0) % 3];
    const avatar = node('b', room ? '' : Array.from(item.title)[0]?.toUpperCase(), room ? 'room' : shade);
    avatar.setAttribute('aria-hidden', 'true');
    const title = node('span', item.title);
    title.append(node('small', statusLabel(item) + ' · ' + item.releases.length + ' 個版本'));
    button.append(avatar, title, node('i', '', item.archive ? 'archived' : item.listed ? 'live' : ''));
    button.onclick = () => {
      selected = item.id;
      renderList();
      $('#games [aria-current=true]')?.focus({ preventScroll: true });
    };
    list.append(button);
  }
  $('#empty').hidden = Boolean(selected);
  $('#empty h1').textContent = state.games.length ? '沒有符合的遊戲' : '尚無遊戲';
  $('#empty p').textContent = state.games.length ? '請調整搜尋文字或上架狀態。'
    : state.revision === 'empty' ? '此處尚無 catalog.json。若已有遊戲，請先還原完整發行目錄。首次發行請選「新增遊戲」。'
      : '使用「新增遊戲」選擇第一份封裝。';
  if (state.zip.onlineOnly) {
    $('#empty h1').textContent = '產生連線安裝包';
    $('#empty p').textContent = '點「發行 ZIP」打包啟動器。管理遊戲請以 --out 指定已同步的本機目錄。';
  }
  $('#detail').hidden = !selected;
  if (selected) renderDetail(current());
}

function renderDetail(game) {
  const archived = Boolean(game.archive);
  $('#hero').classList.toggle('room', game.id === 'myvirtualroom');
  $('#badge').classList.toggle('live', game.listed);
  $('#badge').classList.toggle('archived', archived);
  $('#badge').textContent = statusLabel(game);
  $('#title').textContent = game.title;
  $('#game-id').textContent = game.id;
  $('#description').textContent = game.description;
  $('#description').hidden = !game.description;
  $('#release').hidden = !game.listed;
  $('#visibility').hidden = archived;
  $('#archive').hidden = game.listed || archived;
  $('#restore').hidden = !archived;
  $('#archive-info').hidden = !archived;
  if (archived) {
    const date = $('#archive-date');
    date.dateTime = game.archive.createdAt;
    date.textContent = '封存於 ' + new Date(game.archive.createdAt).toLocaleString('zh-Hant');
    $('#archive-folder').textContent = game.archive.folder;
  }
  $('#visibility').textContent = game.listed ? '下架遊戲' : '重新上架';
  $('#visibility').className = game.listed ? 'danger' : 'primary';
  $('#impact').textContent = archived
    ? '遊戲仍維持下架。請先從下列存檔還原所有版本，再決定是否重新上架。'
    : game.listed ? '目錄下架會影響所有平台與頻道。請先逐一確認各遠端服務已硬下架。若只想阻止新領取，請用停售。'
      : '所有版本都在本機發行目錄。可遷移到其他目錄保存，或直接重新上架。';
  $('#versions').textContent = game.releases.length;
  const rows = $('#history');
  rows.replaceChildren();
  const order = release => release.platform + '/' + release.channel;
  const seen = new Set();
  const releases = [...game.releases].sort((a, b) => order(a).localeCompare(order(b)) || b.build - a.build);
  for (const release of releases) {
    const row = node('tr');
    const version = node('td', release.version);
    if (!seen.has(order(release))) version.append(node('span', '最新', 'latest'));
    seen.add(order(release));
    if (release.base) version.append(node('span', '基礎版'));
    row.append(version, node('td', platformName[release.platform]), node('td', release.channel),
      node('td', release.build), node('td', size(release.size)));
    rows.append(row);
  }
  const builds = $('#delivery-build');
  const previous = builds.value;
  builds.replaceChildren(...releases.map(release => new Option([
    platformName[release.platform], release.channel, release.version, 'Build ' + release.build
  ].join(' · '), release.sha256)));
  if (releases.some(r => r.sha256 === previous)) builds.value = previous;
  renderDelivery();
}

const policyLabels = { active: '本機已核准', stopped: '本機已停售', withdrawn: '本機已硬下架' };
const loginLabels = { sso: '單點登入', legacy: '遊戲內登入' };
const policyHints = {
  active: '允許符合資格的玩家領取和下載。請確認處理器架構與實際封裝一致。若含 LocalAccounts，僅限本機開發測試。',
  stopped: '停止新領取，已持有的玩家仍可安裝、更新和遊玩。',
  withdrawn: '停止此目標的新領取、下載授權、更新及從啟動器遊玩。已發出的短效連結到期前仍可能有效。保留檔案與玩家資料。'
};

function deliverySelection() {
  const game = current();
  const release = game.releases.find(r => r.sha256 === $('#delivery-build').value);
  const policy = state.delivery.find(p => p.environment === $('#environment').value);
  const arch = $('#architecture').value;
  const targets = policy.releases.filter(r => r.productId === game.id);
  const approved = targets.find(r => r.os === release?.platform && r.channel === release.channel && r.arch === arch);
  return { game, release, policy, arch, targets, approved };
}

function renderDelivery(keepMode = false) {
  const { game, release, policy, arch, targets, approved } = deliverySelection();
  const same = approved && release?.build === approved.build;
  const select = $('#launch-mode');
  const requiresSso = targets.some(row => row.launchMode === 'sso');
  const wrongChannel = policy.remoteChannel && release && release.channel !== policy.remoteChannel;
  select.disabled = Boolean(policy.remoteChannel || requiresSso);
  if (select.disabled) select.value = 'sso';
  else if (keepMode !== true) select.value = approved ? (approved.launchMode || 'legacy') : 'sso';
  const modeChange = same && (approved.launchMode || 'legacy') !== select.value;
  const note = $('#delivery-state');
  note.dataset.status = policy.error || wrongChannel ? 'error' : approved?.status || '';
  note.textContent = policy.error || (approved
    ? policyLabels[approved.status] + ' · Build ' + approved.build + ' · ' + arch + '　服務套用政策後，' + policyHints[approved.status]
    : '此目標尚未在本機核准。請核對簽署版本、平台、頻道及實際封裝架構。');
  if (wrongChannel) {
    note.textContent += ' ' + policy.environment + ' 只可核准 ' + policy.remoteChannel + ' 頻道。';
  } else if (!policy.error && requiresSso) {
    note.textContent += ' 此遊戲所有平台與頻道均須單點登入。尚未遷移的版本無法遊玩。';
  }
  $('#delivery-path').textContent = policy.policy;
  const revision = $('#policy-revision');
  revision.hidden = !policy.revision || policy.revision === 'empty';
  revision.textContent = revision.hidden ? '' : '本機政策 SHA-256 · ' + policy.revision;
  if (state.qaRevision && policy.environment === 'staging') {
    revision.hidden = false;
    revision.textContent = (state.qaRevision === policy.revision
      ? '與開啟時的 Windows Docker 政策一致' : '本機候選與開啟時的 Windows Docker 政策不同') +
      ' · SSH 核對摘要 ' + state.qaRevision;
  }
  $('#approve').disabled = Boolean(policy.error || wrongChannel || !release || !game.listed || release.build < approved?.build ||
    (same && approved.status === 'active' && !modeChange));
  $('#approve').textContent = same && approved.status !== 'active' ? '恢復供應' : '核准版本';
  $('#stop-sale').disabled = !same || approved.status !== 'active';
  $('#withdraw').disabled = !same || approved.status === 'withdrawn';
  $('#delivery-targets').replaceChildren(...targets.map(row => {
    const button = node('button', [platformName[row.os], row.arch, row.channel,
      'Build ' + row.build, loginLabels[row.launchMode || 'legacy'], policyLabels[row.status]].join(' · '));
    const match = game.releases.find(r => r.platform === row.os && r.channel === row.channel && r.build === row.build);
    button.disabled = !match;
    button.setAttribute('aria-pressed', Boolean(same && row === approved));
    button.onclick = () => {
      $('#delivery-build').value = match.sha256;
      $('#architecture').value = row.arch;
      renderDelivery();
    };
    return button;
  }));
}

function reviewDelivery(status, label) {
  const { game, release, policy, arch, targets, approved } = deliverySelection();
  const launchMode = status === 'active' ? $('#launch-mode').value : (approved.launchMode || 'legacy');
  const enablingSso = status === 'active' && launchMode === 'sso' && !targets.some(row => row.launchMode === 'sso');
  const hint = enablingSso ? '服務讀取政策後，此遊戲的所有平台與頻道都必須使用單點登入。舊版遊戲內登入會失效，硬下架也不會解除限制。'
    : policyHints[status];
  showDecision('delivery', [
    ['遊戲', game.title + ' · ' + game.id], ['本機政策環境', policy.environment],
    ['平台與頻道', [platformName[release.platform], arch, release.channel].join(' · ')],
    ['登入方式', loginLabels[launchMode]],
    ['版本', release.version + ' · Build ' + release.build], ['清單 SHA-256', release.sha256], ['政策檔案', policy.policy]
  ], '本次只更新本機政策，線上狀態未知。' + hint, { id: game.id, revision: state.revision, status, environment: policy.environment,
    os: release.platform, arch, channel: release.channel, build: release.build, launchMode, policyRevision: policy.revision }, label);
}

function renderKey() {
  $('#identity').textContent = state.canSign ? '可簽署發行' : '簽署已鎖定';
  $('#key').textContent = state.canSign ? '鎖定簽署' : '選擇發行私鑰';
  $('#fingerprint').textContent = '公鑰指紋  ' + state.fingerprint.slice(0, 16);
  $('#fingerprint').title = state.fingerprint;
  $('#sign-hint').hidden = state.canSign;
}

async function unlock() {
  if (state.canSign) return true;
  const result = await api('browse', { kind: 'key' });
  if (result.canceled) return false;
  state.canSign = result.canSign;
  renderKey();
  return true;
}

async function refresh(resume = true) {
  const first = !state;
  state = await api('state');
  if (first && state.zip.arch) $('#architecture').value = state.zip.arch;
  if (first && state.qaRevision) {
    $('#environment').value = 'staging';
    $('#architecture').value = 'x64';
    $('#delivery-heading').textContent = '私有下載 · Windows Docker 測試服';
  }
  $('#zip').disabled = false;
  $('#remote-release').disabled = state.zip.onlineOnly || !state.zip.privateDelivery;
  $('#add').disabled = $('#key').disabled = state.zip.onlineOnly;
  $('#feed-label').textContent = state.qaRevision ? 'Windows Docker 發行鏡像' :
    state.zip.onlineOnly ? '公開發行目錄' : '本機發行目錄';
  $('#feed').textContent = state.feed ?? (state.zip.onlineSource || '請在「發行 ZIP」中指定網址。');
  $('#channel').textContent = state.channel;
  $('#scope').textContent = state.qaRevision ? '已經由 SSH 核對測試服。此處更改只寫入隔離候選，部署後才會生效。' :
    state.zip.onlineOnly ? '目前僅提供連線打包，不會建立本機目錄。' : state.zip.privateDelivery
    ? '簽署版本後，請在私有下載區核准對應的 Build。只有服務端啟用的政策會影響玩家。' : state.custom
    ? '此目錄與啟動器來源分開。部署時先同步區塊和清單，最後切換 catalog.json。'
    : '啟動器成功重新整理後生效。此工具只寫入本機，不會上傳。';
  renderKey();
  renderList();
  if (resume && state.job?.state === 'running') await follow(state.job);
  else if (resume && state.job?.action === 'zip' && state.job.state === 'done') zipResult(state.job.result);
}

function updateZipMode() {
  const restricted = state.zip.privateDelivery;
  $('#zip-private').hidden = !restricted;
  $('.zip-modes').hidden = restricted;
  if (restricted) {
    $('#zip-private').textContent = '私有下載 · ' + state.zip.environment +
      '　ZIP 僅含啟動器。玩家登入後由帳戶服務提供已核准遊戲。' +
      (state.zip.local ? '目前使用本機帳戶服務，限開發機測試。' : '');
    $('#zip-local').hidden = $('#zip-web').hidden = true;
    $('#zip-offline').disabled = $('#zip-online').disabled = $('#zip-source').disabled = true;
    $('#zip-build').disabled = false;
    return;
  }
  const online = $('#zip-online').checked;
  $('#zip-local').hidden = online;
  $('#zip-web').hidden = !online;
  $('#zip-source').required = online;
  $('#zip-source').disabled = !online;
  $('#zip-build').disabled = online ? !$('#zip-source').value.trim() : !$('#zip-empty').hidden;
  $('#zip-dialog .error').hidden = true;
}

function openZip() {
  const { version, build, arch, onlineSource, onlineOnly } = state.zip;
  $('#zip-platform').textContent = platformName[state.platform] + ' · ' + arch;
  $('#zip-version').textContent = [version, build && 'Build ' + build, state.channel].filter(Boolean).join(' · ');
  $('#zip-offline').disabled = onlineOnly;
  $('#zip-offline').checked = !state.remote;
  $('#zip-online').checked = state.remote;
  $('#zip-source').value = onlineSource;
  const eligible = state.games.filter(game => game.listed && game.releases.some(release =>
    release.platform === state.platform && release.channel === state.channel));
  $('#zip-count').textContent = '可安裝的上架遊戲 · ' + eligible.length + ' 款';
  $('#zip-games').replaceChildren(...eligible.map(game => node('span', game.title)));
  $('#zip-empty').hidden = eligible.length > 0;
  updateZipMode();
  $('#zip-dialog').showModal();
}

function zipResult({ file, checksumFile, sha256, size: bytes, online, games, privateDelivery, environment, launcherSha256 }) {
  message(privateDelivery ? '私有下載啟動器已產生 · ' + size(bytes) + ' · 不含遊戲本體'
    : (online ? '連線' : '離線') + '安裝包已產生 · ' + size(bytes) + ' · 可安裝 ' + games.length + ' 款遊戲');
  const summary = node('dl');
  const entries = [['ZIP', file], ['校驗檔', checksumFile], ['ZIP SHA-256', sha256]];
  if (launcherSha256) entries.push(['EXE SHA-256', launcherSha256]);
  for (const [key, value] of entries) {
    const detail = node('dd');
    detail.append(node('code', value));
    summary.append(node('dt', key), detail);
  }
  $('#message').append(summary, node('p', environment
    ? environment + ' 候選包。尚未發佈，請先核對 Windows 簽章和遠端登入。'
    : privateDelivery && state.zip.local
    ? '僅供開發機測試。請先啟動本機帳戶服務。' : '請將 ZIP 及校驗檔提供給玩家。解壓縮整個資料夾後即可啟動。'));
}

function lane() {
  return (editing?.releases || []).filter(r => r.platform === draft.platform.value && r.channel === draft.channel.value);
}

function suggest() {
  const releases = lane();
  const max = Math.max(0, ...releases.map(r => r.build));
  draft.build.min = draft.build.value = String(max + 1);
  draft.base.checked = !max;
  const channel = draft.channel.value === state.channel ? '' : ' 此頻道與目前啟動器設定不同。';
  $('#build-help').textContent = (max ? '目前最高 Build 為 ' + max + '，請使用更大的整數。' : '此平台和頻道的首個 Build 可從 1 開始。') + channel;
}

function openEditor(game) {
  editing = game;
  $('#draft').reset();
  $('#edit-title').textContent = game ? '發佈新版本' : '新增遊戲';
  draft.title.value = game?.title || '';
  draft.namedItem('id').value = game?.id || '';
  draft.namedItem('id').readOnly = Boolean(game);
  draft.description.value = game?.description || '';
  draft.platform.value = state.platform;
  draft.channel.value = state.channel;
  draft.version.value = game ? '' : '1.0.0';
  suggest();
  $('#editor').showModal();
}

function isTransfer(action) {
  return action === 'archive' || action === 'restore';
}

function updateConfirmation() {
  const { action, params } = decision;
  const wrongId = action !== 'publish' && confirmInput.value !== params.id;
  const invalidPath = isTransfer(action) && (!directoryInput.value.trim() || /[\r\n]/.test(directoryInput.value));
  $('#commit').disabled = wrongId || invalidPath;
}

function showDecision(action, items, explanation, params, label) {
  decision = { action, params };
  const publishing = action === 'publish';
  const transfer = isTransfer(action);
  const remove = (action === 'visibility' && !params.listed) || params.status === 'withdrawn';
  $('#confirm-title').textContent = label;
  $('#summary').replaceChildren();
  for (const [key, value] of items) $('#summary').append(node('dt', key), node('dd', value));
  $('#consequence').textContent = explanation;
  $('#storage').hidden = !transfer;
  directoryInput.required = transfer;
  directoryInput.value = '';
  $('#directory-label').textContent = action === 'archive' ? '存檔位置（上層目錄）' : '存檔資料夾';
  $('#type-label').hidden = publishing;
  confirmInput.required = !publishing;
  confirmInput.value = '';
  $('#prompt').textContent = publishing ? '' : '請輸入遊戲 ID「' + params.id + '」確認操作';
  $('#commit').className = remove ? 'danger' : 'primary';
  $('#commit').textContent = {
    publish: '確認發佈', visibility: remove ? '確認下架' : '確認重新上架',
    archive: '確認遷移', restore: '確認還原', delivery: '確認' + label
  }[action];
  updateConfirmation();
  $('#back').textContent = publishing ? '返回修改' : '取消';
  $('#confirm').showModal();
  if (transfer) directoryInput.focus();
  else if (!publishing) confirmInput.focus();
}

async function preview() {
  const data = Object.fromEntries(new FormData($('#draft')));
  const existing = state.games.find(g => g.id === data.id);
  if (existing?.archive) throw new Error('這個 ID 已封存。請先從存檔還原並重新上架，再發佈新版本。');
  if (existing && !editing) throw new Error('這個 ID 已存在。請在遊戲目錄選取該遊戲並發佈新版本，已下架的遊戲請先重新上架。');
  if (data.id === 'launcher') throw new Error('launcher 是保留 ID，請換一個名稱。');
  if (!await unlock()) return;
  data.base = draft.base.checked;
  data.build = Number(data.build);
  data.mode = editing ? 'update' : 'create';
  data.revision = state.revision;
  $('#preview').textContent = '正在檢查…';
  let result;
  try {
    result = await api('preview', data);
  } finally {
    $('#preview').textContent = '檢查封裝';
  }
  const base = lane().find(r => r.base);
  const items = [
    ['遊戲', data.title + ' · ' + data.id],
    ['版本', data.version + ' · Build ' + data.build],
    ['平台與頻道', platformName[data.platform] + ' / ' + data.channel],
    ['首次安裝', data.base || !base ? '本次版本' : base.version + ' · Build ' + base.build],
    ['封裝目錄', data.source], ['啟動檔', result.entry],
    ['收錄內容', result.fileCount + ' 個檔案 · ' + size(result.size)], ['寫入目錄', state.feed]
  ];
  const mismatch = data.channel !== state.channel ? '此頻道與目前的 ' + state.channel + ' 設定不同。' : '';
  const common = editing ? '名稱與簡介由所有平台共用。' : '';
  showDecision('publish', items, mismatch + common + '確認後將分塊、簽署並更新本機目錄。預覽有效期為 10 分鐘。',
    { ticket: result.ticket }, '確認發佈內容');
}

async function changeVisibility() {
  const game = current();
  if (!await unlock()) return;
  const text = game.listed
    ? '所有平台和頻道都會從本機簽署目錄下架，版本與檔案保留。工具無法查詢遠端，請先逐一確認各遠端服務已硬下架。'
    : '將驗證所有已保留的版本和下載區塊，成功後恢復原有平台和頻道。';
  showDecision('visibility', [
    ['遊戲', game.title], ['遊戲 ID', game.id], ['受影響版本', game.releases.length], ['寫入目錄', state.feed]
  ], text, { id: game.id, listed: !game.listed, revision: state.revision }, game.listed ? '下架遊戲' : '重新上架');
}

async function transfer(action) {
  const game = current();
  if (!await unlock()) return;
  const restoring = action === 'restore';
  const items = [
    ['遊戲', game.title + ' · ' + game.id], ['涵蓋版本', '所有平台與頻道，共 ' + game.releases.length + ' 個版本'],
    [restoring ? '還原至' : '移出來源', state.feed]
  ];
  if (restoring) items.push(['存檔名稱', game.archive.folder]);
  const text = restoring
    ? '選取上列存檔資料夾。驗證通過後，所有版本將複製回發行目錄。原存檔會保留，遊戲仍維持下架。'
    : '請先確認所有遠端服務已停止提供這些版本。選擇發行目錄以外的位置後，系統會建立子資料夾，驗證存檔並移除本機專用檔案，保留共用區塊。日後重新上架前須先還原。';
  showDecision(action, items, text, { id: game.id, revision: state.revision }, restoring ? '從存檔還原' : '遷移存檔');
}

function transferResult(job) {
  const { directory, bytes, removedBytes, cleanupFailures } = job.result;
  const summary = job.action === 'archive'
    ? '已封存 ' + size(bytes) + '。發行目錄已移除 ' + size(removedBytes) + ' 的專用檔案。請記下存檔位置。'
    : '已還原 ' + size(bytes) + '，遊戲仍維持下架。原存檔保留在下列位置。';
  message(job.id + ' ' + summary);
  const banner = $('#message');
  banner.append(node('code', directory));
  if (cleanupFailures) {
    banner.classList.add('warning');
    banner.append(node('strong', '目錄已更新，但有 ' + cleanupFailures + ' 個專用檔案尚未清除。請檢查權限或檔案占用情況，勿手動刪除共用區塊。'));
  }
}

async function follow(job) {
  const task = job.task;
  const modal = $('#progress');
  const publishing = job.action === 'publish';
  const operation = {
    delivery: '正在檢查版本並更新下載政策',
    remote: '正在核對遠端發行設定與遊戲物件',
    zip: '正在驗證並產生 ZIP',
    publish: '正在分塊與簽署', visibility: '正在驗證並更新目錄',
    archive: '正在遷移並驗證存檔', restore: '正在驗證並還原存檔'
  }[job.action];
  $('#operation').textContent = operation + ' · ' + job.id;
  $('#progress-help').textContent = job.action === 'remote'
    ? '請保留終端機視窗。只檢查已核准的 Windows x64 版本，不會修改政策。'
    : job.action === 'zip'
    ? '請保留終端機視窗。打包完成後會顯示檔案位置與 SHA-256。'
    : job.action === 'delivery' ? '完成檢查後才會替換本機政策。'
    : '請保留終端機視窗，完成簽署後才會切換目錄。';
  modal.showModal();
  try {
    while (job.state === 'running') {
      const bar = $('progress');
      if (job.total) bar.value = job.done / job.total * 100;
      else bar.removeAttribute('value');
      $('#amount').textContent = !job.total ? '準備中…' : !['visibility', 'delivery'].includes(job.action)
        ? size(job.done) + ' / ' + size(job.total) : job.done + ' / ' + job.total + ' 個區塊';
      await new Promise(resolve => setTimeout(resolve, 350));
      job = await api('job');
      if (job.task !== task) throw new Error('已有另一筆操作，請重新整理確認結果。');
    }
  } finally {
    modal.close();
  }
  if (job.state !== 'done') throw new Error(job.error || '無法確認操作結果，請重新整理。');
  for (const dialog of all('dialog[open]')) dialog.close();
  if (job.action === 'zip') return zipResult(job.result);
  if (job.action === 'remote') {
    const { environment, channel, mode, file, builds } = job.result;
    if (mode === 'zip') return zipResult(job.result);
    message(environment + ' / ' + channel + ' · ' + builds.length + ' 款遊戲通過離線檢查。' +
      (file ? '設定已匯出至 ' + file : '未連線、未修改政策或玩家設定。'));
    for (const item of builds) {
      $('#message').append(node('p', item.productId + ' · Build ' + item.build + ' · 入口 SHA-256'),
        node('code', item.entrySha256));
    }
    return;
  }
  selected = job.id;
  $('#search').value = '';
  filter = 'all';
  await refresh(false);
  if (job.action === 'delivery') {
    const { environment, status, build, legacy } = job.result;
    message([job.id, environment, 'Build ' + build, policyLabels[status]].join(' · ') +
      '。線上狀態未知，請另行部署並核對服務端。' + (legacy ? '此版本含有 LocalAccounts，僅供本機測試。' : ''));
    return;
  }
  if (isTransfer(job.action)) return transferResult(job);
  const done = publishing ? '已簽署 Build ' + job.result.build : job.result.listed ? '已在本機目錄重新上架' : '已從本機目錄下架';
  message(job.id + ' ' + done + '。' + (state.zip.privateDelivery ? '請核對私有下載的核准版本。'
    : state.custom ? '請依序部署到玩家使用的來源。' : '請在啟動器檢查更新。'));
}

$('#search').oninput = () => { if (state) renderList(); };
for (const button of all('[data-filter]')) button.onclick = () => {
  filter = button.dataset.filter;
  if (state) renderList();
};
$('#refresh').onclick = () => run(() => refresh());
const remoteForm = $('#remote-form');
function remoteTargets() {
  const environment = remoteForm.elements.environment.value;
  const policy = state.delivery.find(value => value.environment === environment);
  const channel = policy?.remoteChannel;
  remoteForm.dataset.revision = policy?.revision || '';
  const rows = policy?.releases.filter(row => row.os === 'windows' && row.arch === 'x64' &&
    row.channel === channel && row.status !== 'withdrawn') || [];
  // Do not carry staging URLs into a production export (or vice versa).
  for (const input of all('#remote-form input[type=url]')) input.value = '';
  $('#remote-games').replaceChildren();
  const valid = rows.length && !policy.candidateError;
  $('#remote-hint').textContent = policy?.error || policy?.candidateError || (!rows.length
    ? '請先在「私有下載」核准此環境與頻道的單點登入版本。'
    : '核對 ' + rows.length + ' 款 SSO 遊戲。請勿填入憑證、一次性網址或密碼。');
  for (const button of all('#remote-form .actions button')) {
    button.disabled = !valid || (button.value === 'zip' && (state.platform !== 'windows' || state.zip.arch !== 'x64'));
  }
  if (!valid) return;
  for (const row of rows) {
    const fieldset = node('fieldset');
    fieldset.dataset.product = row.productId;
    fieldset.dataset.build = row.build;
    fieldset.append(node('legend', row.productId + ' · Build ' + row.build + ' · ' + policyLabels[row.status]));
    function add(title, name, element = node('input')) {
      const label = node('label', title);
      element.name = name;
      element.required = true;
      label.append(element);
      fieldset.append(label);
      return element;
    }
    const name = new Map([['myvirtualroom', 'MyVirtualRoom'], ['magictower3d', 'MagicTower3D'],
      ['mahjong3d', 'Mahjong3D']]).get(row.productId);
    add('服務端遊戲 ID', 'serviceGameId').value = name || '';
    const entry = add('原生遊戲入口', 'entry');
    if (name) entry.value = name + '/Binaries/Win64/' + name + (channel === 'stable' ? '-Win64-Shipping.exe' : '.exe');
    const mode = add('連線模式', 'mode', node('select'));
    mode.add(new Option('專用伺服器', 'dedicated'));
    if (row.productId !== 'myvirtualroom') mode.add(new Option('遊戲自行處理連線', 'local'));
    const world = add('遊戲世界位址', 'worldAddress');
    world.placeholder = 'world.example.org:7777';
    mode.onchange = () => { world.parentNode.hidden = world.disabled = mode.value === 'local'; };
    $('#remote-games').append(fieldset);
  }
}
remoteForm.elements.environment.onchange = remoteTargets;
$('#remote-release').onclick = () => run(async () => {
  const policy = state.delivery.find(item => item.environment === remoteForm.elements.environment.value);
  if (!policy?.revision || remoteForm.dataset.revision !== policy.revision) remoteTargets();
  $('#remote-dialog').showModal();
});
remoteForm.onsubmit = event => {
  event.preventDefault();
  const mode = event.submitter?.value || 'check';
  run(async () => {
    const { environment, accountServer, objectOrigin, launcherSource } = remoteForm.elements;
    const games = all('#remote-games fieldset').map(fieldset => {
      const game = { productId: fieldset.dataset.product, build: Number(fieldset.dataset.build) };
      for (const input of fieldset.elements) {
        if (!input.disabled) game[input.name] = input.value.trim();
      }
      return game;
    });
    const policy = state.delivery.find(item => item.environment === environment.value);
    const profile = { environment: environment.value, channel: policy.remoteChannel,
      accountServer: accountServer.value.trim(), objectOrigin: objectOrigin.value.trim(),
      launcherSource: launcherSource.value.trim(), games };
    await follow(await api('remote', { profile, mode }));
  });
};
$('#zip').onclick = () => run(openZip);
$('#zip-offline').onchange = $('#zip-online').onchange = $('#zip-source').oninput = updateZipMode;
$('#zip-form').onsubmit = event => {
  event.preventDefault();
  if ($('#zip-build').disabled) return;
  run(async () => {
    const data = state.zip.privateDelivery ? { mode: 'private' } : Object.fromEntries(new FormData($('#zip-form')));
    await follow(await api('zip', { ...data, revision: state.revision }));
  });
};
$('#key').onclick = () => run(async () => {
  if (!state.canSign) return unlock();
  await api('lock');
  state.canSign = false;
  renderKey();
});
$('#add').onclick = () => run(() => openEditor());
$('#release').onclick = () => run(() => openEditor(current()));
$('#environment').onchange = $('#architecture').onchange = $('#delivery-build').onchange = renderDelivery;
$('#launch-mode').onchange = () => renderDelivery(true);
for (const [id, status] of [['approve', 'active'], ['stop-sale', 'stopped'], ['withdraw', 'withdrawn']]) {
  const button = $('#' + id);
  button.onclick = () => run(() => reviewDelivery(status, button.textContent));
}
$('#visibility').onclick = () => run(changeVisibility);
$('#archive').onclick = () => run(() => transfer('archive'));
$('#restore').onclick = () => run(() => transfer('restore'));
$('#browse-directory').onclick = () => run(async () => {
  const result = await api('browse', { kind: decision.action });
  if (result.canceled) return;
  directoryInput.value = result.path;
  directoryInput.oninput();
  confirmInput.focus();
});
draft.platform.onchange = draft.channel.oninput = suggest;
for (const button of all('[data-pick]')) button.onclick = () => run(async () => {
  const kind = button.dataset.pick;
  if (kind === 'entry' && !draft.source.value) throw new Error('請先選擇封裝目錄。');
  const result = await api('browse', { kind, source: draft.source.value });
  if (!result.canceled) {
    if (kind === 'source' && draft.source.value !== result.path) draft.entry.value = '';
    draft[kind].value = result.path;
  }
});
for (const button of all('.close')) button.onclick = () => {
  if (!busy) button.closest('dialog').close();
};
for (const modal of all('dialog')) modal.oncancel = event => { if (busy) event.preventDefault(); };
$('#draft').onsubmit = event => {
  event.preventDefault();
  run(preview);
};
confirmInput.oninput = updateConfirmation;
directoryInput.oninput = () => {
  // Changing the location invalidates any previously typed consent.
  confirmInput.value = '';
  updateConfirmation();
};
$('#decision').onsubmit = event => {
  event.preventDefault();
  if ($('#commit').disabled) return;
  run(async () => {
    const { action, params } = decision;
    const request = { ...params, confirm: confirmInput.value };
    if (isTransfer(action)) request.directory = directoryInput.value;
    const task = await api(action, request);
    $('#confirm').close();
    await follow(task);
  });
};
run(() => refresh());
