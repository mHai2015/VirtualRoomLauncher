"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { startGame } = require("./game-launch.cjs");
const { createHash } = require("node:crypto");
const { Feed } = require("./feed.cjs");
const { install, cleanup, validateManifest } = require("./installer.cjs");
const { PlatformClient } = require("./platform-client.cjs");
const { PrivateTransfer } = require("./private-delivery.cjs");

const signInScreens = new Map([["signIn", "login"], ["register", "register"], ["recover", "recover"]]);

class Library {
  constructor(context) {
    this.context = context;
    this.trust = context.trust;
    this.root = context.root;
    this.config = context.config;
    if (this.config.gameDelivery !== undefined && !this.config.accountServer) throw new Error("delivery_configuration");
    this.account = this.config.accountServer === undefined ? null : new PlatformClient(context);
    this.privateGames = Boolean(this.account?.policy);
    const source = this.config.launcherSource === undefined && !this.privateGames
      ? this.config.source : this.config.launcherSource;
    this.feed = context.testAccounts || (this.privateGames && !source) ? null : new Feed(context.base, source);
    this.installed = new Map();
    this.processes = new Map();
    this.checking = false;
    this.offline = true;
    this.error = context.application.warning;
    this.job = null;
    fs.mkdirSync(this.root, { recursive: true });
    this.settingsFile = path.join(this.root, "preferences.json");
    this.cacheFile = path.join(this.root, this.privateGames ? "launcher-catalog.json" : "catalog.json");
    this.settings = { autoGame: true, autoLauncher: true, ...this.trust.read(this.settingsFile, {}) };
    this.payload = { games: [] };
    try {
      const cache = this.feed && this.trust.read(this.cacheFile);
      if (cache) this.setCatalog(cache);
    } catch (error) { this.error = error.message; }

    if (context.testAccounts) return;
    for (const item of fs.readdirSync(this.root, { withFileTypes: true })) {
      const id = item.name;
      if (!item.isDirectory() || !this.trust.token.test(id) || id === "launcher") continue;
      try {
        const record = this.trust.read(this.file(id, "active.json"));
        if (!record) continue;
        const previous = this.trust.receipt(context, id, record);
        validateManifest(previous.data);
        this.installed.set(id, previous);
        const pid = this.trust.read(this.file(id, "running.json"))?.pid;
        if (Number.isSafeInteger(pid) && pid > 0) this.processes.set(id, pid);
      } catch (error) { this.error = id + ": " + error.message; }
    }
  }

  file(id, name = "") { return path.join(this.root, id, name); }

  async initialize() {
    await this.account?.initialize();
    return this.check();
  }

  loadPreferences() {
    const profile = this.account?.profile;
    if (!this.account || this.preferenceProfile === profile) return;
    this.preferenceProfile = profile;
    const dir = profile || this.root;
    fs.mkdirSync(dir, { recursive: true });
    this.settingsFile = path.join(dir, "preferences.json");
    this.settings = { autoLauncher: true, autoGame: true, ...this.trust.read(this.settingsFile, {}) };
  }

  anyRunning() {
    return Array.from(this.processes.keys()).some(id => this.running(id));
  }

  async authorize(id, operation, epoch, expected) {
    const account = this.account;
    if (!account || id === "launcher") return;
    account.guard(epoch);
    await account.sync();
    account.guard(epoch);
    if (!account.session || account.offline || !account.items.get(id)?.rights[operation]) {
      if (!account.error) account.error = "access_denied";
      if (account.error === "maintenance") throw new Error("maintenance");
      throw new Error("Game authorization required.");
    }
    if (this.privateGames && (!expected || this.releases(id)[0]?.sha256 !== expected.sha256)) {
      throw new Error("release_changed");
    }
  }

  setCatalog(catalog) {
    const payload = this.trust.verifyCatalog(this.config, catalog);
    if (this.privateGames && payload.games.some(game => game.id !== "launcher")) {
      throw new Error("delivery_configuration");
    }
    this.payload = payload;
    this.catalog = catalog;
  }

  game(id) {
    if (this.privateGames && id !== "launcher") return this.account.delivery?.approved.get(id);
    return this.payload.games.find(g => g.id === id);
  }
  releases(id) { return this.trust.releases(this.config, this.game(id)); }

  running(id) {
    if (!this.processes.has(id)) return false;
    try {
      process.kill(this.processes.get(id), 0); // Existence check only, including after launcher restart.
    } catch (error) {
      if (error.code === "ESRCH") this.processes.delete(id);
    }
    return this.processes.has(id);
  }

  state() {
    this.loadPreferences();
    const account = this.account;
    const { application } = this.context;
    const launcher = this.releases("launcher")[0];
    const games = [];
    // Installed files are shared on the device. Only server-approved rows belong to the personal shelf.
    const ids = account ? new Set(account.items.keys()) :
      new Set([...this.payload.games.map(g => g.id), ...this.installed.keys()]);
    ids.delete("launcher");
    for (const id of ids) {
      const active = this.installed.get(id);
      const access = account?.items.get(id);
      const game = this.game(id) || active?.game || access;
      const releases = this.releases(id);
      const latest = releases[0];
      const conflict = this.privateGames && active && latest && active.release.build >= latest.build &&
        active.release.sha256 !== latest.sha256;
      const base = account ? latest : releases.find(r => r.base) || latest;
      const rights = access && {
        install: !!latest && !account.offline && access.rights.install,
        update: !!latest && !account.offline && access.rights.update,
        repair: !!latest && !account.offline && access.rights.repair,
        play: !!latest && !conflict && !account.offline && access.rights.play
      };
      games.push({
        id, title: access?.title || game.title, description: game.description || "",
        ...(access?.launchMode === "sso" && { singleSignOn: true }),
        ...(access && { rights, reason: account.offline ? "service_offline" :
          access.reason || (conflict ? "release_changed" : latest ? "" : "release_unavailable") }),
        installed: Boolean(active), available: Boolean(latest) && (!rights || Object.values(rights).some(Boolean)),
        version: active?.release.version || "",
        latest: latest?.version || "", baseVersion: base?.version || "",
        size: latest?.size ?? active?.release.size ?? 0, running: this.running(id),
        updateAvailable: Boolean(active && latest?.build > active.release.build && (!rights || rights.update))
      });
    }
    return {
      ...(account && { platformAccount: { ...account.snapshot(),
        installed: Array.from(this.installed, ([id, entry]) => ({
          id, title: entry.game.title, running: this.running(id)
        })) } }),
      platform: this.config.platform, channel: this.config.channel,
      autoLauncher: !!this.feed && this.settings.autoLauncher, autoGame: this.settings.autoGame,
      launcher: { version: application.version, latest: launcher?.version || application.version,
        disabled: !this.feed,
        updateAvailable: Boolean(launcher && launcher.build > application.build) },
      games, checking: this.checking, offline: this.offline, error: this.error,
      job: this.job && { ...this.job }, libraryPath: this.root
    };
  }

  async refresh() {
    this.checking = true;
    try {
      await this.account?.sync();
      if (!this.feed) {
        this.offline = false;
        return;
      }
      const catalog = JSON.parse(await this.feed.read("catalog.json"));
      this.setCatalog(catalog);
      this.trust.save(this.cacheFile, catalog);
      this.offline = false;
    } catch (error) {
      this.offline = true;
      this.error = error.message;
    } finally { this.checking = false; }
  }

  async check(automatic = true) {
    if (this.checking || this.job) return;
    await this.refresh();
    if (!automatic || this.job) return;
    this.autoUpdate();
  }

  autoUpdate() {
    if (this.checking || this.job || (this.offline && !this.privateGames) || this.account?.pending) return;
    const state = this.state();
    if (!this.offline && state.autoLauncher && state.launcher.updateAvailable &&
        this.releases("launcher")[0].build !== this.context.application.failedBuild &&
        !this.anyRunning() && !this.account?.pending) {
      this.begin("launcher", "launcher");
      return;
    }
    if (state.autoGame) {
      const ids = state.games.filter(g => !g.running && g.updateAvailable).map(g => g.id);
      if (ids.length) this.begin("update", ids[0], false, ids.slice(1));
    }
  }

  async action(name, id = "", value = null) {
    const account = this.account;
    if (name === "dismiss") { this.error = ""; if (account) account.error = ""; return; }
    if (account && (name === "signOut" || name === "cancelSignIn")) {
      if (name === "cancelSignIn" && !account.pending) return;
      if (this.anyRunning() || this.launching) { account.error = "close_game"; return; }
      if (this.job && !["launcher", "uninstall"].includes(this.job.kind)) {
        this.queue = [];
        this.playAfter = false;
        this.abort?.abort("cancel");
        if (this.job.paused) this.job = null;
      }
      this.error = "";
      await account.signOut();
      return;
    }
    if (account && signInScreens.has(name)) {
      if (this.anyRunning() || this.launching) { account.error = "close_game"; return; }
      if (this.job || account.session || account.pending) return;
      account.authenticate(signInScreens.get(name), id === "zh-Hant" ? id : "en", value === true);
      account.operation = account.operation.then(() => {
        if (account.session && !account.offline) this.autoUpdate();
      }).catch(error => { this.error = error.message; });
      return;
    }
    if (account && name === "claim") return account.claim(id);
    this.loadPreferences();
    if (name === "autoGame" || name === "autoLauncher") {
      if (typeof value !== "boolean") throw new Error("Expected a preference.");
      this.settings[name] = value;
      this.trust.save(this.settingsFile, this.settings);
      return;
    }
    if (["pause", "cancel", "resume"].includes(name)) {
      if (!this.job || this.job.kind === "uninstall") return;
      if (name === "resume" && this.job.paused) {
        this.job.paused = false;
        this.execute();
      } else if (name === "cancel" && this.job.paused) {
        this.job = null;
      } else if (name !== "resume" && !this.job.paused) {
        this.abort.abort(name);
      }
      return;
    }
    if (this.checking || this.job) throw new Error("Another task is in progress.");
    this.error = "";
    if (name === "check") {
      if (account && !account.session && !account.pending) return this.initialize();
      return this.check();
    }
    if (name === "updateLauncher") {
      if (!this.state().launcher.updateAvailable) throw new Error("Launcher is current.");
      if (this.anyRunning()) throw new Error("Close the game before updating the launcher.");
      return this.begin("launcher", "launcher");
    }
    const epoch = account?.epoch;
    if (typeof id !== "string" || id === "launcher" ||
        !(name === "uninstall" ? this.installed.has(id) : this.state().games.some(g => g.id === id))) {
      throw new Error("Unknown game.");
    }
    if (this.running(id)) throw new Error("Close the game first.");
    const active = this.installed.get(id);
    if (name === "install" && !active && this.releases(id).length) return this.begin(name, id);
    if (!active) throw new Error("No installation for this platform.");
    if (name === "uninstall") {
      this.job = { id, kind: "uninstall", done: 0, total: 0, paused: false };
      try {
        await cleanup(this.file(id));
        fs.rmSync(this.file(id, "active.json"), { force: true });
        this.installed.delete(id);
      } finally { this.job = null; }
      return;
    }
    if (name === "play") {
      await this.refresh();
      if (account) {
        account.guard(epoch);
        if (!this.releases(id).length || !account.items.get(id)?.rights.play || account.offline) {
          if (!account.error) account.error = "access_denied";
          return;
        }
      }
      if (this.releases(id)[0]?.build > active.release.build) return this.begin("update", id, true);
      this.checking = true;
      try { await this.launch(id, epoch); } finally { this.checking = false; }
      return;
    }
    if (name === "repair" || name === "update") {
      const latest = this.releases(id)[0];
      if (latest && (latest.build > active.release.build || (name === "repair" && latest.build === active.release.build))) {
        return this.begin(name, id);
      }
    }
    throw new Error("No applicable release.");
  }

  begin(kind, id, play = false, queue = []) {
    this.jobEpoch = this.account?.epoch;
    this.job = { id, kind, done: 0, total: 0, paused: false };
    this.playAfter = play;
    this.queue = queue;
    this.execute();
  }

  execute() {
    const { id, kind } = this.job;
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.task = this.perform(signal).then(async () => {
      if (kind === "launcher") {
        this.job = null;
        this.context.restart();
        return;
      }
      if (this.playAfter) await this.launch(id, this.jobEpoch);
      this.job = null;
      if (this.queue.length) this.begin("update", this.queue[0], false, this.queue.slice(1));
    }).catch(error => {
      if (signal.reason === "pause" && (kind === "launcher" || this.jobEpoch === this.account?.epoch)) this.job.paused = true;
      else {
        this.job = null;
        if (!signal.aborted) this.error = error.message;
      }
    });
  }

  async perform(signal) {
    const { id, kind } = this.job;
    const releases = this.releases(id);
    const base = kind === "install" && !this.account && releases.find(r => r.base);
    await this.stage(id, base || releases[0], signal);
    if (base && this.settings.autoGame && base.build < releases[0].build) {
      this.job.kind = "update";
      await this.stage(id, releases[0], signal);
    }
  }

  async stage(id, release, signal) {
    if (!release) throw new Error("release_changed");
    // UI visibility is advisory. Check again at every automatic/manual transfer boundary.
    await this.authorize(id, this.job.kind, this.jobEpoch, release);
    signal.throwIfAborted();
    const self = id === "launcher";
    const delivery = this.privateGames && !self ? this.account.delivery : null;
    const transfer = delivery && new PrivateTransfer(this.account, this.jobEpoch, id, this.job.kind, release, signal);
    const bytes = transfer ? await transfer.manifest() : await this.feed.read(release.manifest, signal);
    signal.throwIfAborted();
    // The original developer-signed catalog must be retained verbatim in the
    // receipt. Only the approved manifest in that catalog is eligible to install.
    const { payload, catalog } = delivery || this;
    const signed = this.trust.verifyManifest(this.config, payload, id, bytes);
    if (signed.release.sha256 !== release.sha256) throw new Error("delivery_invalid");
    const root = this.file(id);
    const previous = self ? this.context.application.dir : this.installed.get(id)?.dir;
    const dir = await install({
      root, previous, manifest: signed.data, signal,
      prepareChunks: transfer && (missing => transfer.prepare(missing)),
      fetchChunk: transfer ? hash => transfer.chunk(hash) : (hash, cancel) => this.feed.read("chunks/" + hash, cancel),
      onProgress: progress => Object.assign(this.job, progress)
    });
    signal.throwIfAborted();
    await this.authorize(id, this.job.kind, this.jobEpoch, release);
    signal.throwIfAborted();
    const record = { folder: path.basename(dir), manifest: bytes.toString("base64"), catalog };
    this.trust.save(this.file(id, self ? "pending.json" : "active.json"), record);
    if (self) return;
    this.installed.set(id, { ...signed, dir });
    // The old version is no longer referenced only after the atomic pointer swap.
    await cleanup(root, [dir]);
  }

  async launch(id, epoch) {
    this.launching = true;
    try { await this.launchChecked(id, epoch); }
    finally { this.launching = false; }
  }

  async launchChecked(id, epoch) {
    const { data, dir, release } = this.installed.get(id);
    const entry = path.join(dir, data.entry);
    const target = data.files.find(file => file.path === data.entry);
    const real = await fs.promises.realpath(entry);
    if (path.relative(await fs.promises.realpath(dir), real) !== path.normalize(data.entry)) {
      throw new Error("Invalid game entry. Repair the installation.");
    }
    const hash = createHash("sha256");
    for await (const part of fs.createReadStream(real)) hash.update(part);
    if (hash.digest("hex") !== target.sha256) throw new Error("Game file changed. Repair the installation.");
    await this.authorize(id, "play", epoch, release);
    const args = [];
    if (id === "myvirtualroom" || Object.hasOwn(this.config.ssoGames ?? {}, id)) {
      const user = this.account ? path.join(this.account.profile, "userdata", id) : this.file(id, "userdata");
      fs.mkdirSync(user, { recursive: true });
      args.push("-UserDir=" + user);
    }
    const marker = this.file(id, "running.json");
    await startGame({ executable: real, args, config: this.config, account: this.account,
      epoch, id, data, release, onSpawn: child => {
        this.processes.set(id, child.pid);
        child.once("exit", code => {
          if (this.processes.get(id) !== child.pid) return;
          this.processes.delete(id);
          try { fs.rmSync(marker, { force: true }); } catch { this.error = "game_start_failed"; }
          if (code) this.error = "Game exited with code " + code;
        });
        this.trust.save(marker, { pid: child.pid });
      }
    });
  }
}

module.exports = { Library };
