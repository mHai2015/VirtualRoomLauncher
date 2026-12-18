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
    uninstalling: ["Uninstalling", "解除安裝中"]
  };

  let zh = false;
  try { zh = localStorage.getItem("vr-language") === "zh-Hant"; } catch { /* in-memory preference */ }
  const t = key => words[key]?.[zh ? 1 : 0] || "";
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
  let loading = false;
  let generation = 0;
  let actionError = "";
  let connectionError = "";
  let toastTimer;
  let requestedCheck = false;

  function translate() {
    const language = zh ? "zh-Hant" : "en";
    document.documentElement.lang = language;
    $("#language").value = language;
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

  function status(game) {
    if (state.job?.id === game.id) return state.job.paused ? "paused" : tasks[state.job.kind];
    if (game.running) return "running";
    if (!game.available && !game.installed) return "unavailable";
    if (!game.installed) return "available";
    return game.updateAvailable ? "updateAvailable" : "installed";
  }

  function gameTitle(game) {
    return game.id === "myvirtualroom" ? "My Virtual Room" : game.title;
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
      $("#empty-title").textContent = t(query ? "empty" : onlyInstalled ? "none" : state.checking ? "loading" : "noCatalog");
      $("#reset").hidden = !query && !onlyInstalled;
      $("#reset").textContent = t("reset");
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
    $("#genre").textContent = t(room ? "genre" : "genreDefault");
    $("#title").textContent = gameTitle(game);
    $("#description").textContent = room ? t("story") : game.description;
    $("#platform").textContent = platformName[state.platform] || state.platform;
    $("#version-label").textContent = t(game.installed ? "version" : "latest");
    $("#version").textContent = updating ? game.version + " → " + game.latest : (game.version || game.latest || "—");
    $("#size").textContent = game.available || game.size ? bytes(game.size) : "—";

    const primary = $("#primary");
    const action = game.installed ? "play" : "install";
    const disabled = !game.installed && !game.available;
    const caption = active || game.running || disabled ? status(game) : updating ? "updatePlay" : action;
    button(primary, active ? "download" : disabled ? "screen" : game.installed ? "play" : "download", t(caption));
    primary.dataset.action = action;
    primary.disabled = locked || disabled;
    primary.title = job && !active ? t("actionsBusy") : "";
    $("#update").hidden = !updating || active;
    $("#update").disabled = locked;
    $("#manage").hidden = !game.installed;
    $("#manage").disabled = locked;
    const base = game.baseVersion;
    $("#install-note").hidden = game.installed || !game.available || !base || base === game.latest;
    const nextStep = state.autoGame ? (zh ? "自動更新至 " : "auto-update to ") : (zh ? "可更新至 " : "update available: ");
    $("#install-note").textContent = (zh ? "先安裝 " : "Install ") + base + " · " + nextStep + game.latest;
  }

  function renderLauncher() {
    const app = state.launcher;
    const downloading = state.job?.id === "launcher";
    const self = t("launcher") + " " + app.version;
    const note = downloading ? t(state.job.paused ? "paused" : "updating") :
      state.checking ? t("checking") : app.updateAvailable ? t("updateAvailable") + " · " + app.latest :
      state.offline ? t("offline") : t("current");
    $("#offline").hidden = !state.offline;
    $("#launcher-version").textContent = $("#self-version").textContent = self;
    $("#launcher-status").textContent = $("#self-status").textContent = note;
    $("#launcher-status").classList.toggle("active", app.updateAvailable);
    $("#refresh span").textContent = t(state.checking ? "checking" : "check");
    label($("#refresh"), $("#refresh span").textContent);
    $("#refresh").disabled = pending || state.checking || Boolean(state.job);
    const control = $("#self-update");
    control.dataset.action = app.updateAvailable ? "updateLauncher" : "check";
    control.textContent = t(app.updateAvailable ? "updateLauncher" : state.checking ? "checking" : "check");
    control.disabled = $("#refresh").disabled;
    $("#folder").textContent = state.libraryPath;
    for (const key of ["autoGame", "autoLauncher"]) {
      if (!pending) $("#" + key).checked = state[key];
      $("#" + key).disabled = pending;
    }
  }

  function renderJob() {
    const job = state.job;
    $("footer").hidden = !job;
    if (!job) return;
    const game = state.games.find(item => item.id === job.id);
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
    const issue = connectionError || actionError || state?.error;
    $("#error-box").hidden = !issue;
    $("#error").textContent = issue || "";
    if (!state) return;
    renderLauncher();
    renderList();
    renderJob();
    const current = state.games.find(item => item.id === managed);
    const locked = pending || state.checking || !!state.job || !current?.installed || current.running;
    $("#remove").disabled = $('[data-action="uninstall"]').disabled = locked;
    $('[data-action="repair"]').disabled = locked || !current?.available;
  }

  let booted = false;
  async function poll() {
    if (loading) return;
    loading = true;
    const expected = generation;
    try {
      const snapshot = await window.launcher.state();
      if (expected !== generation) return;
      if ((snapshot.error && snapshot.error !== state?.error) || (snapshot.job && !state?.job)) {
        document.querySelector("dialog[open]")?.close();
        if (snapshot.error) $("main").scrollTop = 0;
      }
      connectionError = "";
      state = snapshot;
      if (requestedCheck && !state.checking && !pending) {
        if (!state.error && !state.offline) toast(t("checked"));
        requestedCheck = false;
      }
    } catch {
      connectionError = t("disconnected");
    } finally {
      loading = false;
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
    if (pending) return;
    pending = true;
    generation++;
    actionError = "";
    render();
    try {
      await window.launcher.action(name, id, value);
      if (name === "check") requestedCheck = true;
    } catch (error) {
      actionError = error.message || t("disconnected");
      document.querySelector("dialog[open]")?.close();
      $("main").scrollTop = 0;
    } finally {
      pending = false;
      generation++;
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
    const action = target.dataset.action;
    if (!action) return;
    target.closest("dialog")?.close();
    let id = "";
    if (["pause", "resume", "cancel"].includes(action)) id = state.job?.id || "";
    if (["repair", "uninstall"].includes(action)) id = managed;
    if (["install", "update", "play"].includes(action)) id = selected;
    if (action === "updateLauncher") id = "launcher";
    act(action, id);
  });
  $("#dismiss").onclick = () => {
    actionError = "";
    if (state?.error) act("dismiss");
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
  $("#settings").onclick = $("#launcher").onclick = () => $("#options").showModal();
  for (const key of ["autoGame", "autoLauncher"]) {
    $("#" + key).onchange = event => act(key, "", event.target.checked);
  }
  $("#language").onchange = event => {
    zh = event.target.value === "zh-Hant";
    try { localStorage.setItem("vr-language", event.target.value); } catch { /* in-memory preference */ }
    translate();
    render();
  };
  $("#query").oninput = render;
  $("#all").onclick = () => { onlyInstalled = false; render(); };
  $("#installed").onclick = () => { onlyInstalled = true; render(); };
  $("#reset").onclick = () => { $("#query").value = ""; onlyInstalled = false; render(); };
  all(".shots button").forEach((el, i) => el.onclick = () => showPicture(i));
  $("#prev").onclick = () => showPicture(picture - 1);
  $("#next").onclick = () => showPicture(picture + 1);
  document.addEventListener("keydown", event => {
    if ($("#viewer").open) {
      if (event.key === "ArrowLeft") showPicture(picture - 1);
      if (event.key === "ArrowRight") showPicture(picture + 1);
    } else if (!document.querySelector("dialog[open]") && (event.metaKey || event.ctrlKey) && event.key === "f") {
      event.preventDefault();
      $("#query").select();
    }
  });
  translate();
  poll();
  setInterval(poll, 550);
})();
