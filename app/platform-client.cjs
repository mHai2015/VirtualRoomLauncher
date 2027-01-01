"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { accountOrigin, browserLogin, clientId } = require("./browser-login.cjs");
const { deliveryConfig, verifyDelivery } = require("./private-delivery.cjs");

const product = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const hash = input => createHash("sha256").update(input).digest("hex");
const authError = (message, status = 0) => Object.assign(new Error(message), { status });

function parseLibrary(data) {
  if (!Array.isArray(data?.items) || !Array.isArray(data.claimable)) throw authError("service_offline");
  const seen = new Set();
  function item(row) {
    const id = row?.productId;
    if (typeof id !== "string" || !product.test(id) || id === "launcher" || seen.has(id) ||
        typeof row.title !== "string" || !row.title || row.title.length > 200) throw authError("service_offline");
    seen.add(id);
    return { productId: id, title: row.title };
  }
  const items = new Map();
  for (const row of data.items) {
    const game = item(row);
    game.reason = typeof row.reason === "string" ? row.reason : "";
    game.approvedBuild = row.approvedBuild;
    game.launchMode = row.launchMode === undefined ? "legacy" : row.launchMode;
    game.serviceGameId = row.serviceGameId;
    game.rights = {};
    for (const operation of ["install", "update", "repair", "play"]) {
      game.rights[operation] = row.rights?.[operation] === true;
    }
    items.set(game.productId, game);
  }
  return { items, claimable: data.claimable.map(item) };
}

// Confidential data stays in the main process. Never serialize this object to IPC.
class PlatformClient {
  constructor(context) {
    this.origin = accountOrigin(context.config.accountServer);
    this.context = context;
    this.policy = deliveryConfig(context.config);
    this.vault = context.testAccounts || context.qaLogin ? undefined : context.electron?.safeStorage;
    this.directory = path.join(context.root, ".accounts", hash(this.origin));
    this.tokenFile = path.join(this.directory, "session.bin");
    this.query = new URLSearchParams({ os: context.config.platform, arch: process.arch, channel: context.config.channel });
    this.rememberAvailable = false;
    this.error = "";
    this.offline = false;
    this.epoch = 0;
    this.items = new Map();
    this.claimable = [];
  }

  get profile() {
    return this.session ? path.join(this.directory, hash(this.session.accountId)) : null;
  }

  snapshot() {
    return {
      signedIn: !!this.session && !this.pending, username: this.session?.username || "", server: this.origin,
      ...(this.context.qaLogin && { lanQA: true }),
      restoring: !!this.pending && this.restoring,
      busy: !!this.pending, error: this.error, offline: this.offline,
      rememberAvailable: this.rememberAvailable, claimable: this.offline ? [] : this.claimable
    };
  }

  async request(route, options = {}) {
    const timeout = AbortSignal.timeout(12000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let response;
    try {
      response = await fetch(this.origin + route, { ...options, signal, redirect: "error", cache: "no-store" });
      if (response.ok || response.status === 503) {
        if (response.status === 204) return {};
        const chunks = [];
        let length = 0;
        // The signed catalog alone may be 4 MiB, in addition to account rights.
        const limit = response.status === 503 ? 4096 :
          (route.startsWith("/v1/launcher/library?") ? 8 : 2) * 1024 ** 2;
        for await (const bytes of response.body) {
          length += bytes.length;
          if (length > limit) throw new Error();
          chunks.push(bytes);
        }
        const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (response.ok) return data;
        if (data?.error === "maintenance") throw authError("maintenance", 503);
      }
    } catch (error) {
      if (error?.status === 503) throw error;
      throw authError("service_offline");
    }
    await response.body?.cancel().catch(() => {});
    const status = response.status;
    if (status === 429) throw Object.assign(authError("rate_limited", status),
      { retryAfter: response.headers.get("Retry-After") });
    if (status >= 500 || status === 404) throw authError("service_offline", status);
    throw authError(status === 401 ? "session_expired" : "access_denied", status);
  }

  form(route, body, signal) {
    return this.request(route, { method: "POST", body: new URLSearchParams({ client_id: clientId, ...body }), signal });
  }

  // Only a rotating refresh token, encrypted by the OS, may survive a restart.
  async initialize() {
    try {
      this.rememberAvailable = !!(await this.vault?.isAsyncEncryptionAvailable()) &&
        (process.platform !== "linux" || ["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]
          .includes(this.vault.getSelectedStorageBackend()));
    } catch { this.rememberAvailable = false; }
    if (this.pending || this.session || !fs.existsSync(this.tokenFile)) return;
    if (!this.rememberAvailable) { this.error = "storage_unavailable"; return; }
    this.authenticate("restore", "en", true);
    await this.operation;
  }

  async exchange(body, remember, epoch, signal) {
    const result = await this.form("/oauth/token", body, signal);
    this.guard(epoch);
    if (!["access_token", "refresh_token", "accountId", "username"].every(key =>
      typeof result?.[key] === "string" && result[key].length > 0 && result[key].length <= 1024) ||
      !Number.isSafeInteger(result.expires_in) || result.expires_in <= 0 ||
      (this.session && result.accountId !== this.session.accountId)) throw authError("session_expired", 401);

    this.session = { ...result, expires: Date.now() + result.expires_in * 1000, remember };
    if (remember && this.rememberAvailable) {
      try {
        const secret = JSON.stringify({ origin: this.origin, token: result.refresh_token });
        const encrypted = await this.vault.encryptStringAsync(secret);
        this.guard(epoch);
        fs.mkdirSync(this.directory, { recursive: true });
        this.context.trust.save(this.tokenFile, { encrypted: encrypted.toString("base64") });
      } catch {
        this.guard(epoch);
        this.forget();
        this.error = "storage_unavailable";
      }
    }
  }

  guard(epoch) {
    if (epoch !== this.epoch) throw authError("session_expired");
  }

  forget() {
    try { fs.rmSync(this.tokenFile, { force: true }); } catch { this.error = "storage_unavailable"; }
  }

  authenticate(screen, lang, remember) {
    if (this.session || this.pending) return;
    const epoch = ++this.epoch;
    const controller = new AbortController();
    this.restoring = screen === "restore";
    this.error = "";
    this.pending = controller;
    this.operation = this.connect(screen, lang, remember, epoch, controller.signal).catch(error => {
      if (epoch !== this.epoch) return;
      if (screen === "restore" && (error.status === 400 || error.status === 401 || error.status === 403)) {
        this.forget();
        this.error = "session_expired";
      } else {
        this.error = ["maintenance", "rate_limited", "service_offline", "login_timeout", "storage_unavailable"].includes(error.message)
          ? error.message : "login_failed";
      }
      this.offline = ["service_offline", "maintenance"].includes(this.error);
    }).finally(() => {
      if (epoch === this.epoch) this.pending = null;
    });
  }

  async connect(screen, lang, remember, epoch, signal) {
    let body;
    if (screen === "restore") {
      try {
        const saved = this.context.trust.read(this.tokenFile);
        const { result } = await this.vault.decryptStringAsync(Buffer.from(saved.encrypted, "base64"));
        const secret = JSON.parse(result);
        if (secret.origin !== this.origin || typeof secret.token !== "string") throw new Error();
        body = { grant_type: "refresh_token", refresh_token: secret.token };
      } catch { throw authError("storage_unavailable"); }
    } else {
      this.forget();
      // Report an unreachable server in the launcher instead of waiting for a browser timeout.
      await this.request("/v1/launcher/health", { signal });
      body = await browserLogin({ origin: this.origin, lang, screen, signal,
        open: this.context.qaLogin || (url => this.context.electron.shell.openExternal(url)) });
    }
    this.guard(epoch);
    await this.exchange(body, remember, epoch, signal);
    await this.sync();
  }

  reset() {
    this.epoch++;
    this.pending?.abort();
    this.pending = null;
    this.session = null;
    this.renewal = null;
    this.syncing = null;
    this.items.clear();
    this.delivery = null;
    this.claimable = [];
    this.offline = false;
    this.error = "";
    this.forget();
  }

  async signOut() {
    const token = this.session?.refresh_token;
    this.reset();
    const epoch = this.epoch;
    if (token) {
      try { await this.form("/oauth/revoke", { token }, AbortSignal.timeout(3500)); }
      catch { if (this.epoch === epoch) this.error = "logout_offline"; }
    }
  }

  // Serialize rotation. A concurrent 401 must not spend the same refresh token twice.
  async renew(epoch) {
    this.guard(epoch);
    if (!this.renewal) {
      this.renewal = this.exchange({ grant_type: "refresh_token", refresh_token: this.session.refresh_token },
        this.session.remember, epoch).catch(error => {
        if ([400,401,403].includes(error.status)) throw authError("session_expired", 401);
        throw error;
      }).finally(() => {
        if (epoch === this.epoch) this.renewal = null;
      });
    }
    await this.renewal;
  }

  async authorized(route, options = {}) {
    const epoch = this.epoch;
    if (!this.session) throw authError("session_expired");
    try {
      if (Date.now() >= this.session.expires - 30000) await this.renew(epoch);
      for (let i = 0; i < 2; i++) {
        this.guard(epoch);
        const used = this.session.access_token;
        try {
          const result = await this.request(route, { ...options,
            headers: { ...options.headers, Authorization: "Bearer " + used } });
          this.guard(epoch);
          return result;
        } catch (error) {
          if (error.status !== 401 || i) throw error;
          this.guard(epoch);
          if (this.session.access_token === used) await this.renew(epoch);
        }
      }
    } catch (error) {
      if (this.epoch === epoch && (error.status === 401 ||
          ([400,403].includes(error.status) && route.startsWith("/v1/launcher/library")))) {
        this.reset();
        this.error = "session_expired";
      }
      throw error;
    }
  }

  async sync() {
    if (!this.session) return;
    const epoch = this.epoch;
    if (!this.syncing) {
      this.syncing = this.authorized("/v1/launcher/library?" + this.query).then(data => {
        this.guard(epoch);
        const { items, claimable } = parseLibrary(data);
        this.delivery = verifyDelivery(this, data.delivery, items);
        this.items = items;
        this.claimable = claimable;
        this.offline = false;
        if (["maintenance", "service_offline", "rate_limited", "access_denied", "delivery_configuration", "delivery_invalid"]
          .includes(this.error)) this.error = "";
      }).catch(error => {
        if (epoch === this.epoch) {
          this.offline = true;
          this.error = ["maintenance", "rate_limited", "delivery_configuration", "delivery_invalid"].includes(error.message)
            ? error.message : "service_offline";
        }
      }).finally(() => { if (epoch === this.epoch) this.syncing = null; });
    }
    await this.syncing;
  }

  async claim(productId) {
    const epoch = this.epoch;
    if (!this.session || this.offline || !this.claimable.some(row => row.productId === productId)) return;
    this.error = "";
    try {
      await this.authorized("/v1/launcher/claims", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId, ...(this.policy && Object.fromEntries(this.query)) }) });
      this.guard(epoch);
      if (this.syncing) await this.syncing;
      if (epoch === this.epoch) await this.sync();
    } catch (error) {
      if (epoch === this.epoch) this.error = ["service_offline", "maintenance"].includes(error.message)
        ? error.message : "claim_failed";
    }
  }
}

module.exports = { PlatformClient, parseLibrary };
