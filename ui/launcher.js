"use strict";

(() => {
  const $ = selector => document.querySelector(selector);
  const all = selector => document.querySelectorAll(selector);
  const icons = {
    search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5",
    layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
    settings: "M10 2h4l.7 2.7 1.8 1 2.6-.7 2 3.5-1.9 2v3l1.9 2-2 3.5-2.6-.7-1.8 1L14 22h-4l-.7-2.7-1.8-1-2.6.7-2-3.5 1.9-2v-3l-1.9-2 2-3.5 2.6.7 1.8-1zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
    sync: "M3 4v6h6m12 10v-6h-6M3 10a9 9 0 0 1 17-2M21 14a9 9 0 0 1-17 2",
    screen: "M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M12 17v4m-5 0h10",
    drive: "M2 14h20v5q0 1-1 1H3q-1 0-1-1V14l3-9h14l3 9m-16 3h.5m3 0h.5",
    chevron: "m9 6 6 6-6 6",
    offline: "M3 3l18 18M2 9q2-2 5-2m5-1q6 0 10 3M5 13q3-2 6-2m5 0 3 2M9 17q3-2 6 0m-3 3h.1",
    warning: "M12 3 2 21h20ZM12 10v4m0 3v.5",
    close: "M6 6l12 12M6 18 18 6",
    expand: "M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5",
    download: "M12 3v12M7 10l5 5 5-5M3 15v4q0 2 2 2h14q2 0 2-2v-4",
    play: "M7 4v16l13-8Z",
    pause: "M8 5v14M16 5v14",
    more: "M5 12h.1M12 12h.1M19 12h.1",
    shield: "M12 2q5 3 9 3v6q0 6-9 11-9-5-9-11V5q4 0 9-3M8 12l3 3 5-6",
    globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c6 5 6 15 0 20-6-5-6-15 0-20",
    external: "M8 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3M13 3h8v8M21 3 10 14",
    exit: "M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M10 12h11m-5-5 5 5-5 5",
    down: "m6 9 6 6 6-6",
    gift: "M2 8h20v4H2ZM4 12v9h16v-9M12 8v13m0-13C8-4-2 8 12 8c4-12 14 0 0 0",
    trash: "M3 6h18M5 6l1 15h12l1-15M9 6V3h6v3m-5 4v7m4-7v7"
  };

  // Only hardcoded paths are used for SVG. Catalog values are always text.
  function draw(icon, name) {
    if (icon.dataset.drawn === name) return;
    icon.dataset.drawn = name;
    icon.setAttribute("aria-hidden", "true");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", icons[name]);
    if (name === "more") path.setAttribute("stroke-width", "4");
    if (name === "play") path.setAttribute("fill", "currentColor");
    svg.append(path);
    icon.replaceChildren(svg);
  }
  all("[data-icon]").forEach(icon => draw(icon, icon.dataset.icon));

  const words = {
    library: ["Library", "遊戲庫"], all: ["All games", "全部遊戲"], installed: ["Installed", "已安裝"],
    search: ["Search games", "搜尋遊戲"], empty: ["No matching games", "找不到相符的遊戲"],
    none: ["No games installed", "還沒有安裝遊戲"], noCatalog: ["No games available", "目前沒有可用的遊戲"],
    loading: ["Loading library…", "正在載入遊戲庫…"], reset: ["Show all games", "顯示全部遊戲"],
    settings: ["Settings", "設定"], language: ["Language", "介面語言"], offline: ["Offline", "離線"],
    launcher: ["Launcher", "啟動器"], check: ["Check for updates", "檢查更新"], checking: ["Checking…", "正在檢查…"],
    checked: ["Update check complete", "已完成更新檢查"], current: ["Up to date", "已是最新版本"],
    autoGame: ["Automatically update games", "自動更新遊戲"], autoLauncher: ["Automatically update launcher", "自動更新啟動器"],
    updateLauncher: ["Update & restart", "更新並重新啟動"], updateAvailable: ["Update available", "有可用更新"],
    folder: ["Game library location", "遊戲庫位置"], platform: ["Platform", "平台"], size: ["Game size", "遊戲大小"],
    latest: ["Latest version", "最新版本"], version: ["Installed version", "已安裝版本"], screens: ["Screenshots", "遊戲畫面"],
    genre: ["Multiplayer RPG", "多人角色扮演"], genreDefault: ["Game library", "遊戲庫"],
    story: ["Wake in a strange cottage with no memory of how you got there. Follow the clues, gather your party and explore Qingquan Valley.", "在陌生的小屋中醒來，過去的記憶已一片空白。循著屋內的線索，與夥伴一同探索青泉谷。"],
    available: ["Not installed", "未安裝"], unavailable: ["Unavailable on this platform", "此平台尚未提供"],
    install: ["Install", "安裝遊戲"], play: ["Play", "開始遊戲"], updatePlay: ["Update & play", "更新並開始遊戲"],
    update: ["Update", "僅更新"], manage: ["Manage game", "管理遊戲"], running: ["Running", "遊戲執行中"],
    installing: ["Installing", "安裝中"], updating: ["Updating", "更新中"], repairing: ["Repairing", "修復中"],
    repair: ["Verify & repair", "驗證並修復"], uninstall: ["Uninstall", "解除安裝"],
    confirm: ["Uninstall game?", "確定要解除安裝嗎？"], confirmText: ["This will remove the game files from this device.", "這會移除此裝置上的遊戲檔案。"],
    pause: ["Pause", "暫停"], paused: ["Paused", "已暫停"], resume: ["Resume", "繼續"],
    cancel: ["Cancel", "取消"], cancelJob: ["Cancel transfer", "取消傳輸"], close: ["Close", "關閉"], dismiss: ["Dismiss", "關閉訊息"],
    prev: ["Previous screenshot", "上一張"], next: ["Next screenshot", "下一張"],
    valley: ["Qingquan Valley", "青泉谷"], village: ["The village well", "聚落水井"], island: ["Qingquan Island", "青泉島"],
    disconnected: ["Cannot connect to the launcher.", "無法連接至啟動器。"],
    actionsBusy: ["Wait for the current transfer to finish.", "請等候目前的傳輸完成。"],
    uninstalling: ["Uninstalling", "解除安裝中"],
    account: ["VirtualRoom account", "VirtualRoom 帳戶"],
    welcome: ["Welcome", "歡迎回來"],
    signInHelp: ["Sign in with your browser to access your game library.", "透過瀏覽器登入，開啟你的個人遊戲庫。"],
    waiting: ["Check your browser", "請前往瀏覽器"],
    waitingHelp: ["Finish in your browser, then return here. You can cancel and try again if the window didn't open.", "完成瀏覽器中的步驟後，請回到這裡。若視窗未開啟，請取消後再試。"],
    restoring: ["Signing in…", "正在登入…"],
    restoringHelp: ["Reconnecting to your account on this device.", "正在恢復此裝置上的登入狀態。"],
    browserSignIn: ["Sign in with browser", "使用瀏覽器登入"],
    qaSignIn: ["Sign in to test server", "登入測試服"],
    qaHelp: ["Windows Docker · Use a test account only. Games are listed for this Mac.", "Windows Docker · 請使用測試帳戶。遊戲庫只列出支援此 Mac 的版本。"],
    qaWaiting: ["Test account sign-in", "測試帳戶登入"],
    qaWaitingHelp: ["Complete sign-in in the separate test window.", "請在獨立的測試視窗內完成登入。"],
    qaSession: ["Test sign-in lasts until you quit.", "測試版關閉後會清除登入狀態。"],
    register: ["Create an account", "建立帳戶"], recover: ["Forgot password?", "忘記密碼？"],
    remember: ["Keep me signed in", "保持登入"],
    signOut: ["Sign out", "登出"], switchAccount: ["Switch account", "切換帳戶"],
    freeGames: ["Free games", "免費遊戲"], claim: ["Add to library", "加入遊戲庫"],
    claimHelp: ["Add a game to your account, then install it from your library.", "先將遊戲加入帳戶，再從遊戲庫安裝。"],
    claimed: ["Added to your library", "已加入個人遊戲庫"],
    thisDevice: ["This device", "此裝置"], manageLocal: ["Manage files", "管理檔案"],
    deviceHelp: ["Installed files on this device are shared. Sign in to play games you own.", "此裝置上的安裝檔案可共用。登入後即可遊玩你已擁有的遊戲。"],
    sharedWarning: ["Other accounts using this installation will also need to reinstall.", "共用此安裝的其他帳戶也需要重新安裝。"],
    emptyLibrary: ["Your library is empty", "你的遊戲庫還是空的"],
    emptyHelp: ["Games will appear here when you have access.", "取得遊戲使用權後，遊戲會顯示在這裡。"],
    emptyOffer: ["Choose a free game to start your collection.", "選擇一款免費遊戲，開始建立你的收藏。"],
    retry: ["Try again", "重試"], syncFailed: ["Couldn't sync your library", "無法同步你的遊戲庫"],
    locked: ["Unavailable", "暫時無法使用"],
    service_offline: ["Can't reach the account service. Check your connection and try again.", "無法連線至帳戶服務。請檢查網路連線後重試。"],
    maintenance: ["Service maintenance is in progress. Try again later.", "服務維護中，請稍後再試。"],
    session_expired: ["Your session has expired. Please sign in again.", "登入狀態已過期，請重新登入。"],
    login_failed: ["Couldn't sign in. Please try again.", "登入失敗，請再試一次。"],
    login_timeout: ["Sign-in timed out. Please try again.", "登入逾時，請重新登入。"],
    claim_failed: ["Couldn't add this game. Refresh your library and try again.", "無法加入此遊戲，請重新整理遊戲庫後再試。"],
    close_game: ["Close the running game before you sign out.", "請先關閉執行中的遊戲再登出。"],
    storage_unavailable: ["Secure storage isn't available. Sign-in lasts for this session only.", "裝置無法使用安全儲存空間，關閉啟動器後須重新登入。"],
    access_denied: ["This account doesn't have access.", "此帳戶沒有使用權限。"],
    account_suspended: ["This account is suspended.", "此帳戶已暫停使用。"],
    rate_limited: ["Too many requests. Please wait a moment and try again.", "操作過於頻繁，請稍後再試。"],
    entitlement_revoked: ["Access to this game was revoked.", "此遊戲的使用權已撤銷。"],
    entitlement_expired: ["Access to this game has expired.", "此遊戲的使用權已過期。"],
    logout_offline: ["Signed out here. Couldn't reach the server to revoke the session.", "已在此裝置登出，但無法連線至伺服器撤銷工作階段。"],
    platform_unavailable: ["This game isn't available for your platform.", "此遊戲尚未支援你的平台。"],
    channel_unavailable: ["This game isn't available on this release channel.", "目前的發行頻道未提供此遊戲。"],
    delivery_configuration: ["The download service doesn't match this launcher. Check the edition and environment.", "下載服務與啟動器不相符。請確認版本和環境。"],
    delivery_invalid: ["Download verification failed. Your current installation is unchanged.", "下載驗證失敗。已保留目前安裝的版本。"],
    delivery_offline: ["Download interrupted. Retry to resume from verified files.", "下載中斷。重試時會接續已驗證的檔案。"],
    sso: ["Single sign-on", "單點登入"],
    sso_entry: ["The approved game entry cannot receive a sign-in code. Contact the publisher.", "核准版本無法接收啟動碼，請聯絡發行者。"],
    sso_denied: ["Could not sign in to the game. Refresh your library and try again.", "無法登入遊戲。請重新整理遊戲庫後再試。"],
    world_invalid: ["Check the game server address in launcher.json.", "請檢查 launcher.json 的遊戲伺服器位址。"],
    game_start_failed: ["The game could not start. Verify the installation and try again.", "遊戲啟動失敗。請驗證安裝後再試。"],
    release_changed: ["The approved build has changed. Check for updates again.", "核准版本已變更。請重新檢查更新。"],
    manualLauncher: ["Manual launcher updates", "手動更新啟動器"],
    release_unavailable: ["No compatible release is available right now.", "目前沒有可安裝的相容版本。"]
  };

  let zh = false;
  try { zh = localStorage.getItem("vr-language") === "zh-Hant"; } catch { /* in-memory preference */ }
  const t = key => words[key]?.[zh ? 1 : 0] || "";
  const offlineReason = () => state.platformAccount?.error === "maintenance" ? "maintenance" : "service_offline";
  const platformName = { windows: "Windows", macos: "macOS", linux: "Linux" };
  const shots = ["valley", "village", "island"];
  const tasks = { install: "installing", update: "updating", repair: "repairing", launcher: "updating", uninstall: "uninstalling" };
  let state;
  let selected = "";
  let managed = "";
  let onlyInstalled = false;
  let lastList = "";
  let picture = 0;
  let pending = false;
  let loading = null;
  let generation = 0;
  let actionError = "";
  let connectionError = "";
  let toastTimer;
  let requestedCheck = false;
  let previousRows = "";

  // Polling also runs while the system browser owns focus. Preserve button
  // focus, unsaved form choices, and status announcements between snapshots.
  function text(selector, value) {
    const node = $(selector);
    if (node.textContent !== value) node.textContent = value;
  }

  function explain(code, fallback) {
    return Object.hasOwn(words, code) ? t(code) : t(fallback);
  }

  function translate() {
    const language = zh ? "zh-Hant" : "en";
    document.documentElement.lang = language;
    $("#language").value = language;
    $("#login-language span").textContent = zh ? "English" : "正體中文";
    label($("#login-language"), $("#login-language span").textContent);
    all("[data-t]").forEach(el => el.textContent = t(el.dataset.t));
    all("[data-label]").forEach(el => label(el, t(el.dataset.label)));
    $("#query").placeholder = t("search");
    $("#query").setAttribute("aria-label", t("search"));
    $("#games").setAttribute("aria-label", t("library"));
    label($("#settings"), t("settings"));
    all(".shots button").forEach((el, index) => label(el, t(shots[index])));
  }

  function label(el, text) {
    el.title = text;
    el.setAttribute("aria-label", text);
  }

  function button(el, name, text) {
    if (!el.firstElementChild) el.append(document.createElement("i"), document.createElement("span"));
    draw(el.firstElementChild, name);
    if (el.lastElementChild.textContent !== text) el.lastElementChild.textContent = text;
  }

  function bytes(value) {
    if (!Number.isFinite(value) || value < 0) return "—";
    const scale = Math.min(4, Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)));
    return (value / 1024 ** scale).toFixed(scale === 0 ? 0 : 1) + " " + ["B", "KB", "MB", "GB", "TB"][scale];
  }

  function toast(message) {
    clearTimeout(toastTimer);
    $("#toast").textContent = message;
    $("#toast").hidden = false;
    toastTimer = setTimeout(() => $("#toast").hidden = true, 3000);
  }

  // Installation files are shared on a device. The separate device manager
  // never infers ownership or lets a signed-out player start the executable.
  function renderAccountRows(account) {
    const offers = account.signedIn ? account.claimable || [] : [];
    const installed = account.installed || [];
    const key = JSON.stringify([zh, offers, installed]);
    if (previousRows !== key) {
      previousRows = key;
      const row = (game, kind) => {
        const line = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = gameTitle(game);
        const control = document.createElement("button");
        control.className = "secondary";
        control.textContent = t(kind);
        if (kind === "claim") {
          control.dataset.action = "claim";
          control.dataset.product = game.productId;
        } else {
          control.classList.add("danger");
          control.onclick = () => {
            managed = game.id;
            $("#device").close();
            $("#confirm .game-name").textContent = name.textContent;
            render();
            $("#confirm").showModal();
          };
        }
        line.append(name, control);
        return line;
      };
      $("#offers").replaceChildren(...offers.map(game => row(game, "claim")));
      $("#local-games").replaceChildren(...installed.map(game => row(game, "uninstall")));
    }
    if (!offers.length && $("#claims").open) $("#claims").close();
    $("#claim-open").hidden = !offers.length;
    $("#claim-open").disabled = pending || account.busy || account.offline;
    all("#offers button").forEach(el => el.disabled = $("#claim-open").disabled);
    $("#no-local-games").hidden = !!installed.length;
    all("#local-games button").forEach((el, i) => {
      el.disabled = pending || state.checking || !!state.job || installed[i].running;
    });
  }

  function renderAccount() {
    const account = state.platformAccount;
    const welcome = account && !account.signedIn;
    $("#welcome").hidden = $("#login-language").hidden = !welcome;
    $("aside").hidden = !!welcome;
    $("#account").hidden = !account?.signedIn;
    $("#device-row").hidden = $("#shared-warning").hidden = !account;
    if (!account) return;
    text("#server", account.lanQA ? "Windows Docker · staging / beta" : account.server || "");
    renderAccountRows(account);
    if (welcome) {
      $("#empty").hidden = $("article").hidden = true;
      const restoring = account.busy && account.restoring;
      text("#welcome-title", t(restoring ? "restoring" : account.busy ? (account.lanQA ? "qaWaiting" : "waiting") : "welcome"));
      text("#welcome-detail", t(account.lanQA ? (account.busy ? "qaWaitingHelp" : "qaHelp") :
        restoring ? "restoringHelp" : account.busy ? "waitingHelp" : "signInHelp"));
      text("#sign-in span", t(account.lanQA ? "qaSignIn" : "browserSignIn"));
      $("#credentials").hidden = !!account.busy;
      $("#cancel-sign-in").hidden = !account.busy;
      $("#cancel-sign-in").disabled = pending;
      all("[data-auth]").forEach(el => el.disabled = pending || !!state.job);
      $("#remember").disabled = !account.rememberAvailable || pending;
      if (!account.rememberAvailable) $("#remember").checked = false;
      $("#remember-note").hidden = !!account.rememberAvailable;
      text("#remember-note", t(account.lanQA ? "qaSession" : "storage_unavailable"));
      text("#welcome-version span", $("#self-version").textContent + " · " + $("#self-status").textContent);
    }
    const user = account.signedIn ? account.username || "" : "";
    all(".username").forEach(el => { if (el.textContent !== user) el.textContent = user; });
    all(".avatar").forEach(el => {
      const initial = Array.from(user || "")[0]?.toUpperCase() || "";
      if (el.textContent !== initial) el.textContent = initial;
    });
    label($("#account"), t("account") + " · " + user);
    const running = account.installed?.some(game => game.running) || state.games.some(game => game.running);
    $("#sign-out").disabled = $("#switch-account").disabled = pending || !!running;
    $("#account-locked").hidden = !running;
  }

  function can(game, action) {
    if (!state.platformAccount) return true;
    return !!state.platformAccount.signedIn && !state.platformAccount.offline && game?.rights?.[action] === true;
  }

  function status(game) {
    if (state.job?.id === game.id) return state.job.paused ? "paused" : tasks[state.job.kind];
    if (game.running) return "running";
    if (!can(game, game.installed ? "play" : "install")) return "locked";
    if (!game.available && !game.installed) return "unavailable";
    if (!game.installed) return "available";
    return game.updateAvailable ? "updateAvailable" : "installed";
  }

  function gameTitle(game) {
    return (game.id || game.productId) === "myvirtualroom" ? "My Virtual Room" : game.title;
  }

  function renderList() {
    const query = $("#query").value.trim().toLowerCase();
    const games = state.games.filter(game => (!onlyInstalled || game.installed) &&
      [game.title, gameTitle(game), game.id].some(name => name.toLowerCase().includes(query)));
    const game = games.find(item => item.id === selected) || games[0];
    if (game) selected = game.id;
    $("#count").textContent = String(games.length);
    $("#all").setAttribute("aria-pressed", String(!onlyInstalled));
    $("#installed").setAttribute("aria-pressed", String(onlyInstalled));
    // Progress polling must not replace the active button or steal focus from the search input.
    const key = JSON.stringify([zh, games.map(item => [item.id, item.title])]);
    if (key !== lastList) {
      lastList = key;
      $("#games").replaceChildren(...games.map(item => {
        const row = document.createElement("button");
        const thumb = document.createElement("span");
        thumb.setAttribute("aria-hidden", "true");
        thumb.className = "thumb";
        if (item.id === "myvirtualroom") thumb.classList.add("room");
        else thumb.textContent = Array.from(item.title)[0] || "•";
        const text = document.createElement("span");
        const title = document.createElement("strong");
        title.textContent = gameTitle(item);
        row.title = gameTitle(item);
        text.append(title, document.createElement("small"));
        row.append(thumb, text);
        row.onclick = () => { selected = item.id; $("main").scrollTop = 0; render(); };
        return row;
      }));
    }
    all("#games button").forEach((row, index) => {
      const item = games[index];
      const subtitle = row.querySelector("small");
      row.setAttribute("aria-current", String(item.id === selected));
      subtitle.textContent = t(status(item));
      subtitle.classList.toggle("active", item.installed || state.job?.id === item.id);
    });
    $("#empty").hidden = Boolean(game);
    $("article").hidden = !game;
    if (game) renderGame(game);
    else {
      const account = state.platformAccount;
      const empty = account && !query && !onlyInstalled && !state.checking;
      const retry = empty && account.offline;
      const offer = empty && !retry && !!account.claimable?.length;
      draw($("#empty > i"), retry ? "offline" : offer ? "gift" : empty ? "layers" : "search");
      text("#empty-title", t(empty ? retry ? "syncFailed" : "emptyLibrary" :
        query ? "empty" : onlyInstalled ? "none" : state.checking ? "loading" : "noCatalog"));
      $("#empty-detail").hidden = !empty;
      text("#empty-detail", t(retry ? offlineReason() : offer ? "emptyOffer" : "emptyHelp"));
      $("#browse-free").hidden = !offer;
      $("#browse-free").disabled = $("#claim-open").disabled;
      $("#reset").hidden = !retry && !query && !onlyInstalled;
      $("#reset").disabled = !!retry && $("#refresh").disabled;
      text("#reset", t(retry ? "retry" : "reset"));
    }
  }

  function renderGame(game) {
    const room = game.id === "myvirtualroom";
    const job = state.job;
    const active = job?.id === game.id;
    const locked = pending || state.checking || Boolean(job) || game.running;
    const updating = game.installed && game.updateAvailable;
    $("article").classList.toggle("room", room);
    $("#gallery").hidden = !room;
    $("#genre").textContent = t(room ? "genre" : "genreDefault") + (game.singleSignOn ? " · " + t("sso") : "");
    $("#title").textContent = gameTitle(game);
    $("#description").textContent = room ? t("story") : game.description || "";
    $("#platform").textContent = platformName[state.platform] || state.platform;
    $("#version-label").textContent = t(game.installed ? "version" : "latest");
    $("#version").textContent = updating ? game.version + " → " + game.latest : (game.version || game.latest || "—");
    $("#size").textContent = game.available || game.size ? bytes(game.size) : "—";

    const primary = $("#primary");
    const action = game.installed ? "play" : "install";
    const disabled = (!game.installed && !game.available) || !can(game, action) || (updating && !can(game, "update"));
    const caption = active || game.running ? status(game) : disabled ? (state.platformAccount ? "locked" : status(game)) :
      updating ? "updatePlay" : action;
    button(primary, active ? "download" : disabled ? "screen" : game.installed ? "play" : "download", t(caption));
    primary.dataset.action = action;
    primary.disabled = locked || disabled;
    primary.title = job && !active ? t("actionsBusy") : "";
    $("#update").hidden = !updating || active;
    $("#update").disabled = locked || !can(game, "update");
    $("#manage").hidden = !game.installed;
    $("#manage").disabled = locked;
    const base = game.baseVersion;
    const reason = state.platformAccount?.offline ? offlineReason() : game.reason;
    $("#rights-note").hidden = !state.platformAccount || (!disabled && !reason);
    text("#rights-note", explain(reason, "access_denied"));
    $("#install-note").hidden = disabled || game.installed || !game.available || !base || base === game.latest;
    const nextStep = state.autoGame ? (zh ? "自動更新至 " : "auto-update to ") : (zh ? "可更新至 " : "update available: ");
    $("#install-note").textContent = (zh ? "先安裝 " : "Install ") + base + " · " + nextStep + game.latest;
  }

  function renderLauncher() {
    const app = state.launcher;
    const downloading = state.job?.id === "launcher";
    const self = t("launcher") + " " + app.version;
    const note = app.disabled ? t("manualLauncher") : downloading ? t(state.job.paused ? "paused" : "updating") :
      state.checking ? t("checking") : app.updateAvailable ? t("updateAvailable") + " · " + app.latest :
      state.offline ? t("offline") : t("current");
    $("#offline").hidden = !state.offline && !state.platformAccount?.offline;
    $("#launcher-version").textContent = $("#self-version").textContent = self;
    $("#launcher-status").textContent = $("#self-status").textContent = note;
    $("#launcher-status").classList.toggle("active", app.updateAvailable);
    $("#refresh span").textContent = t(state.checking ? "checking" : "check");
    label($("#refresh"), $("#refresh span").textContent);
    $("#refresh").disabled = pending || state.checking || Boolean(state.job) || !!state.platformAccount?.busy;
    const control = $("#self-update");
    control.hidden = !!app.disabled;
    control.dataset.action = app.updateAvailable ? "updateLauncher" : "check";
    control.textContent = t(app.updateAvailable ? "updateLauncher" : state.checking ? "checking" : "check");
    control.disabled = $("#refresh").disabled;
    $("#folder").textContent = state.libraryPath;
    for (const key of ["autoGame", "autoLauncher"]) {
      if (!pending) $("#" + key).checked = state[key];
      $("#" + key).disabled = pending || (key === "autoLauncher" && !!app.disabled);
    }
  }

  function renderJob() {
    const job = state.job;
    $("footer").hidden = !job;
    if (!job) return;
    const game = state.games.find(item => item.id === job.id) ||
      state.platformAccount?.installed?.find(item => item.id === job.id);
    $("#transfer-name").textContent = t(job.paused ? "paused" : tasks[job.kind]) + " · " + (game ? gameTitle(game) : t("launcher"));
    const progress = $("#bar");
    progress.setAttribute("aria-label", $("#transfer-name").textContent);
    const pct = Math.min(100, Math.max(0, job.done * 100 / job.total));
    if (job.total) progress.value = pct;
    else progress.removeAttribute("value");
    $("#amount").textContent = job.total ? bytes(job.done) + " / " + bytes(job.total) + "  ·  " + Math.floor(pct) + "%" : "…";
    button($("#pause"), job.paused ? "play" : "pause", t(job.paused ? "resume" : "pause"));
    $("#pause").dataset.action = job.paused ? "resume" : "pause";
    all("footer button").forEach(el => {
      el.hidden = job.kind === "uninstall";
      el.disabled = pending;
    });
  }

  function render() {
    const account = state?.platformAccount;
    const transferIssue = /^(?:Chunk verification failed|File verification failed|Manifest hash or platform mismatch):/
      .test(state?.error) ? t("delivery_invalid") : state?.error;
    const issue = connectionError || actionError || (account?.error && explain(account.error, "login_failed")) ||
      (transferIssue && (explain(transferIssue) || transferIssue));
    $("#error-box").hidden = !issue;
    text("#error", issue || "");
    if (!state) return;
    renderLauncher();
    renderAccount();
    if (!account || account.signedIn) renderList();
    renderJob();
    const current = state.games.find(item => item.id === managed);
    const local = account?.installed?.find(item => item.id === managed);
    const locked = pending || state.checking || !!state.job || current?.running || local?.running;
    $("#remove").disabled = locked || !current?.installed;
    $('[data-action="uninstall"]').disabled = locked || (!local && !current?.installed);
    $('[data-action="repair"]').disabled = locked || !current?.installed || !current?.available || !can(current, "repair");
  }

  // An account change invalidates the old selection, search, and any open
  // confirmation, even if both players happen to own the same product.
  function clearAccountView() {
    all("dialog[open]").forEach(dialog => dialog.close());
    selected = managed = lastList = previousRows = actionError = "";
    $("#query").value = "";
    $("#remember").checked = false;
    onlyInstalled = false;
    requestedCheck = false;
    $("#games").replaceChildren();
    $("#toast").hidden = true;
    $("main").scrollTop = 0;
    all(".game-name,#title,#description,#transfer-name,#version,#install-note").forEach(node => node.textContent = "");
  }

  let booted = false;
  async function poll() {
    if (loading) return loading;
    const snapshotTask = updateSnapshot();
    loading = snapshotTask;
    try { await snapshotTask; } finally { loading = null; }
  }

  async function updateSnapshot() {
    const expected = generation;
    try {
      const snapshot = await window.launcher.state();
      if (expected !== generation) return;
      const account = snapshot.platformAccount;
      if (state && (account?.signedIn !== state.platformAccount?.signedIn || account?.username !== state.platformAccount?.username)) {
        clearAccountView();
      }
      if ((snapshot.error && snapshot.error !== state?.error) || (snapshot.job && !state?.job)
          || (account?.error && account.error !== state?.platformAccount?.error)) {
        document.querySelector("dialog[open]")?.close();
        if (snapshot.error || account?.error) $("main").scrollTop = 0;
      }
      connectionError = "";
      state = snapshot;
      if (requestedCheck && !state.checking && !pending) {
        if (!state.error && !state.offline && !account?.error && !account?.offline) toast(t("checked"));
        requestedCheck = false;
      }
    } catch {
      connectionError = t("disconnected");
    } finally {
      if (expected === generation) {
        render();
        if (!booted && state && !connectionError) {
          await window.launcher.ready();
          booted = true;
        }
      }
    }
  }

  async function act(name, id = "", value = null) {
    if (pending) return false;
    pending = true;
    generation++;
    actionError = "";
    render();
    try {
      await window.launcher.action(name, id, value);
      if (name === "check") requestedCheck = true;
      if (name === "claim") {
        selected = id;
        $("#query").value = "";
        onlyInstalled = false;
      }
      return true;
    } catch (error) {
      // Electron may prefix IPC exceptions with the method name.
      const code = error.message?.split(": ").at(-1);
      actionError = t(code) || error.message || t("disconnected");
      if (name === "claim") actionError = explain(error.message, "claim_failed");
      document.querySelector("dialog[open]")?.close();
      $("main").scrollTop = 0;
      return false;
    } finally {
      pending = false;
      generation++;
      // A poll sent before the action may still be in flight. Its stale
      // response must not suppress the new one used when switching accounts.
      if (loading) await loading;
      await poll();
      render();
    }
  }

  function showPicture(index) {
    picture = (index + shots.length) % shots.length;
    $("#large-image").src = all(".shots img")[picture].src;
    $("#large-image").alt = t(shots[picture]);
    $("#caption").textContent = t(shots[picture]) + "  ·  " + (picture + 1) + " / " + shots.length;
    if (!$("#viewer").open) $("#viewer").showModal();
  }

  if (!window.launcher) return;
  document.addEventListener("click", event => {
    const target = event.target.closest("button");
    if (!target || target.disabled) return;
    if (target.hasAttribute("data-close")) target.closest("dialog")?.close();
    if (target.dataset.auth) {
      act(target.dataset.auth, document.documentElement.lang, $("#remember").checked);
      return;
    }
    const action = target.dataset.action;
    if (!action) return;
    target.closest("dialog")?.close();
    let id = "";
    if (["pause", "resume", "cancel"].includes(action)) id = state.job?.id || "";
    if (["repair", "uninstall"].includes(action)) id = managed;
    if (["install", "update", "play"].includes(action)) id = selected;
    if (action === "updateLauncher") id = "launcher";
    if (action === "claim") {
      const product = target.dataset.product;
      act(action, product).then(ok => {
        if (ok && state.games.some(game => game.id === product)) toast(t("claimed"));
      });
      return;
    }
    act(action, id);
  });
  $("#dismiss").onclick = () => {
    actionError = "";
    if (state?.error || state?.platformAccount?.error) act("dismiss");
    else render();
  };
  $("#manage").onclick = () => {
    managed = selected;
    all(".game-name").forEach(el => el.textContent = $("#title").textContent);
    render();
    $("#tools").showModal();
  };
  $("#remove").onclick = () => {
    $("#tools").close();
    $("#confirm").showModal();
  };
  $("#settings").onclick = $("#launcher").onclick = $("#welcome-version").onclick = () => $("#options").showModal();
  $("#account").onclick = () => $("#profile").showModal();
  $("#claim-open").onclick = $("#browse-free").onclick = () => $("#claims").showModal();
  $("#manage-local").onclick = $("#device-open").onclick = () => {
    $("#options").close();
    $("#device").showModal();
  };
  $("#switch-account").onclick = async () => {
    $("#profile").close();
    $("#remember").checked = false;
    const ok = await act("signOut");
    if (ok && !state.platformAccount?.signedIn && !state.platformAccount?.error) {
      act("signIn", document.documentElement.lang, false);
    }
  };
  for (const key of ["autoGame", "autoLauncher"]) {
    $("#" + key).onchange = event => act(key, "", event.target.checked);
  }
  function setLanguage(language) {
    zh = language === "zh-Hant";
    try { localStorage.setItem("vr-language", language); } catch { /* in-memory preference */ }
    translate();
    render();
  }
  $("#language").onchange = event => setLanguage(event.target.value);
  $("#login-language").onclick = () => setLanguage(zh ? "en" : "zh-Hant");
  $("#query").oninput = render;
  $("#all").onclick = () => { onlyInstalled = false; render(); };
  $("#installed").onclick = () => { onlyInstalled = true; render(); };
  $("#reset").onclick = () => {
    if (!$("#query").value.trim() && !onlyInstalled && state?.platformAccount?.offline) act("check");
    else { $("#query").value = ""; onlyInstalled = false; render(); }
  };
  all(".shots button").forEach((el, i) => el.onclick = () => showPicture(i));
  $("#prev").onclick = () => showPicture(picture - 1);
  $("#next").onclick = () => showPicture(picture + 1);
  document.addEventListener("keydown", event => {
    if ($("#viewer").open) {
      if (event.key === "ArrowLeft") showPicture(picture - 1);
      if (event.key === "ArrowRight") showPicture(picture + 1);
    } else if ($("aside").hidden === false && !document.querySelector("dialog[open]") && (event.metaKey || event.ctrlKey) && event.key === "f") {
      event.preventDefault();
      $("#query").select();
    }
  });
  translate();
  poll();
  setInterval(poll, 550);
})();
