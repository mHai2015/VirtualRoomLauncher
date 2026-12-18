"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { Feed } = require("./feed.cjs");
const { install, cleanup, validateManifest } = require("./installer.cjs");

class Library {
  constructor(context) {
    this.context = context;
    this.trust = context.trust;
    this.root = context.root;
    this.config = context.config;
    this.feed = new Feed(context.base, this.config.source);
    this.installed = new Map();
    this.processes = new Map();
    this.checking = false;
    this.offline = true;
    this.error = context.application.warning;
    this.job = null;
    fs.mkdirSync(this.root, { recursive: true });
    this.settingsFile = path.join(this.root, "preferences.json");
    this.cacheFile = path.join(this.root, "catalog.json");
    this.settings = { autoGame: true, autoLauncher: true, ...this.trust.read(this.settingsFile, {}) };
    this.payload = { games: [] };
    try {
      const cache = this.trust.read(this.cacheFile);
      if (cache) this.setCatalog(cache);
    } catch (error) { this.error = error.message; }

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

  setCatalog(catalog) {
    const payload = this.trust.verifyCatalog(this.config, catalog);
    this.payload = payload;
    this.catalog = catalog;
  }

  game(id) { return this.payload.games.find(g => g.id === id); }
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
    const { application } = this.context;
    const launcher = this.releases("launcher")[0];
    const games = [];
    const ids = new Set([...this.payload.games.map(g => g.id), ...this.installed.keys()]);
    ids.delete("launcher");
    for (const id of ids) {
      const active = this.installed.get(id);
      const game = this.game(id) || active.game;
      const releases = this.releases(id);
      const latest = releases[0];
      const base = releases.find(r => r.base) || latest;
      games.push({
        id, title: game.title, description: game.description || "",
        installed: Boolean(active), available: Boolean(latest), version: active?.release.version || "",
        latest: latest?.version || "", baseVersion: base?.version || "",
        size: latest?.size ?? active?.release.size ?? 0, running: this.running(id),
        updateAvailable: Boolean(active && latest?.build > active.release.build)
      });
    }
    return {
      platform: this.config.platform, channel: this.config.channel,
      autoLauncher: this.settings.autoLauncher, autoGame: this.settings.autoGame,
      launcher: { version: application.version, latest: launcher?.version || application.version,
        updateAvailable: Boolean(launcher && launcher.build > application.build) },
      games, checking: this.checking, offline: this.offline, error: this.error,
      job: this.job && { ...this.job }, libraryPath: this.root
    };
  }

  async refresh() {
    this.checking = true;
    try {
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
    if (!automatic || this.offline || this.job) return;
    const state = this.state();
    if (state.autoLauncher && state.launcher.updateAvailable &&
        this.releases("launcher")[0].build !== this.context.application.failedBuild &&
        !state.games.some(g => g.running)) {
      this.begin("launcher", "launcher");
      return;
    }
    if (state.autoGame) {
      const ids = state.games.filter(g => !g.running && g.updateAvailable).map(g => g.id);
      if (ids.length) this.begin("update", ids[0], false, ids.slice(1));
    }
  }

  async action(name, id = "", value = null) {
    if (name === "dismiss") { this.error = ""; return; }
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
    if (name === "check") return this.check();
    if (name === "updateLauncher") {
      if (!this.state().launcher.updateAvailable) throw new Error("Launcher is current.");
      if (this.state().games.some(g => g.running)) throw new Error("Close the game before updating the launcher.");
      return this.begin("launcher", "launcher");
    }
    if (typeof id !== "string" || id === "launcher" || !this.state().games.some(g => g.id === id)) {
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
      if (this.releases(id)[0]?.build > active.release.build) return this.begin("update", id, true);
      this.checking = true;
      try { await this.launch(id); } finally { this.checking = false; }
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
      if (this.playAfter) await this.launch(id);
      this.job = null;
      if (this.queue.length) this.begin("update", this.queue[0], false, this.queue.slice(1));
    }).catch(error => {
      if (signal.reason === "pause") this.job.paused = true;
      else {
        this.job = null;
        if (!signal.aborted) this.error = error.message;
      }
    });
  }

  async perform(signal) {
    const { id, kind } = this.job;
    const releases = this.releases(id);
    const base = kind === "install" && releases.find(r => r.base);
    await this.stage(id, base || releases[0], signal);
    if (base && this.settings.autoGame && base.build < releases[0].build) {
      this.job.kind = "update";
      await this.stage(id, releases[0], signal);
    }
  }

  async stage(id, release, signal) {
    const bytes = await this.feed.read(release.manifest, signal);
    const signed = this.trust.verifyManifest(this.config, this.payload, id, bytes);
    const root = this.file(id);
    const self = id === "launcher";
    const previous = self ? this.context.application.dir : this.installed.get(id)?.dir;
    const dir = await install({
      root, previous, manifest: signed.data, signal,
      fetchChunk: (hash, cancel) => this.feed.read("chunks/" + hash, cancel),
      onProgress: progress => Object.assign(this.job, progress)
    });
    signal.throwIfAborted();
    const record = { folder: path.basename(dir), manifest: bytes.toString("base64"), catalog: this.catalog };
    this.trust.save(this.file(id, self ? "pending.json" : "active.json"), record);
    if (self) return;
    this.installed.set(id, { ...signed, dir });
    // The old version is no longer referenced only after the atomic pointer swap.
    await cleanup(root, [dir]);
  }

  async launch(id) {
    const { data, dir } = this.installed.get(id);
    const entry = path.join(dir, data.entry);
    const target = data.files.find(file => file.path === data.entry);
    const real = await fs.promises.realpath(entry);
    if (path.relative(await fs.promises.realpath(dir), real) !== path.normalize(data.entry)) {
      throw new Error("Invalid game entry. Repair the installation.");
    }
    const hash = createHash("sha256");
    for await (const part of fs.createReadStream(real)) hash.update(part);
    if (hash.digest("hex") !== target.sha256) throw new Error("Game file changed. Repair the installation.");
    const args = [];
    if (id === "myvirtualroom") {
      const user = this.file(id, "userdata");
      fs.mkdirSync(user, { recursive: true });
      args.push("-UserDir=" + user);
    }
    const child = spawn(real, args, { cwd: path.dirname(real), shell: false, stdio: "ignore", detached: true });
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("spawn", () => {
        this.processes.set(id, child.pid);
        child.unref();
        resolve();
      });
    });
    const marker = this.file(id, "running.json");
    this.trust.save(marker, { pid: child.pid });
    child.once("exit", code => {
      if (this.processes.get(id) !== child.pid) return;
      this.processes.delete(id);
      fs.rmSync(marker, { force: true });
      if (code) this.error = "Game exited with code " + code;
    });
  }
}

module.exports = { Library };
