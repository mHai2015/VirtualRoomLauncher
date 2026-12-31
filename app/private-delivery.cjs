"use strict";

// A grant is scoped to one operation, one account generation and one immutable
// release. Never put object URLs in the job, renderer, logs or installation receipt.
const { setTimeout: wait } = require("node:timers/promises");
const { accountOrigin } = require("./contracts/endpoints.cjs");
const { ENVIRONMENTS, LAUNCH_MODES, BLOCK, MAX_MANIFEST } = require("./contracts/release-v1.cjs");

const downloads = "/v1/launcher/downloads";
const ticket = /^[0-9a-f]{32}$/;
const fail = (message = "delivery_invalid") => { throw new Error(message); };

function deliveryConfig(config) {
  const delivery = config.gameDelivery;
  if (delivery === undefined) return null;
  if (!config.accountServer || !ENVIRONMENTS.includes(delivery?.environment)) {
    fail("delivery_configuration");
  }
  const origin = accountOrigin(delivery.objectOrigin);
  if (delivery.environment !== "development" &&
      (origin.startsWith("http:") || accountOrigin(config.accountServer).startsWith("http:"))) {
    fail("delivery_configuration");
  }
  return { environment: delivery.environment, origin };
}

// Enabling private delivery at either end requires a matching peer. A stale
// configuration must not quietly switch an account back to public game files.
function verifyDelivery(client, data, items) {
  if (!client.policy && data === undefined) {
    if ([...items.values()].some(item => item.launchMode !== "legacy")) fail();
    return null;
  }
  if (!client.policy || data?.environment !== client.policy.environment) fail("delivery_configuration");
  const { config, trust } = client.context;
  const { catalog } = data;
  let payload;
  try {
    payload = catalog === null ? { games: [] } : trust.verifyCatalog(config, catalog);
  } catch { fail(); }
  const approved = new Map();
  for (const [id, item] of items) {
    if (item.approvedBuild === null && !Object.values(item.rights).some(Boolean)) continue;
    if (!LAUNCH_MODES.includes(item.launchMode) ||
        (client.policy.environment === "production" && item.launchMode !== "sso") ||
        (item.launchMode === "sso" && (typeof item.serviceGameId !== "string" ||
          !/^[A-Za-z0-9_-]{1,48}$/.test(item.serviceGameId)))) fail();
    const game = payload.games.find(candidate => candidate.id === id);
    const release = trust.releases(config, game).find(candidate => candidate.build === item.approvedBuild);
    if (!release) fail();
    approved.set(id, { ...game, releases: [release] });
  }
  return { approved, catalog, payload };
}

function descriptor(item, origin, hash, manifest = false) {
  if (item?.sha256 !== hash || typeof item.url !== "string" || !Number.isSafeInteger(item.size) ||
      item.size < 1 || item.size > (manifest ? MAX_MANIFEST : BLOCK)) fail();
  let url;
  try { url = new URL(item.url); } catch { fail(); }
  const key = manifest ? "manifests/" + hash + ".json" : "chunks/" + hash;
  if (url.origin !== origin || url.username || url.password || url.hash ||
      item.url !== origin + url.pathname + url.search || !url.pathname.endsWith("/" + key)) fail();
  const prefix = url.pathname.slice(0, -(key.length + 1));
  const local = /^\/v1\/launcher\/objects\/[0-9a-f]{32}$/.test(prefix) && !url.search;
  const bucket = url.protocol === "https:" && /^\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(prefix)
    && url.searchParams.has("X-Amz-Signature");
  if (!local && !bucket) fail();
  return item;
}

async function backoff(header, signal) {
  let delay = 1000;
  if (header) delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  // Do not retry before a long server cooldown or leave a task blocked indefinitely.
  if (!Number.isFinite(delay) || delay > 60000) fail("rate_limited");
  await wait(Math.max(250, delay), undefined, { signal });
}

async function readObject(item, signal) {
  // Never route this request through PlatformClient.authorized. The object host
  // has no business receiving the player's platform token, even on loopback.
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    let response;
    try {
      response = await fetch(item.url, {
        redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(90000)])
      });
      if (response.status === 200) {
        const length = response.headers.get("Content-Length");
        if (length !== null && Number(length) !== item.size) {
          await response.body?.cancel();
          fail();
        }
        let total = 0;
        const parts = [];
        for await (const part of response.body) {
          total += part.length;
          if (total > item.size) fail();
          parts.push(part);
        }
        if (total !== item.size) fail();
        return Buffer.concat(parts, total);
      }
      await response.body?.cancel();
    } catch (error) {
      signal.throwIfAborted();
      if (error.message === "delivery_invalid") throw error;
      // Native HTTP errors may contain the signed URL. Never pass them through.
      if (attempt) fail("delivery_offline");
      await wait(500, undefined, { signal });
      continue;
    }
    if (response.status === 403 || response.status === 410) return null;
    if (response.status === 429) {
      if (attempt) fail("rate_limited");
      await backoff(response.headers.get("Retry-After"), signal);
    } else if (!attempt && response.status >= 500) {
      await wait(500, undefined, { signal });
    } else fail("delivery_offline");
  }
}

class PrivateTransfer {
  constructor(client, epoch, productId, operation, release, signal) {
    this.client = client;
    this.epoch = epoch;
    this.release = release;
    this.signal = signal;
    this.request = { productId, operation, ...Object.fromEntries(client.query),
      environment: client.policy.environment, build: release.build };
    this.urls = new Map();
    this.remaining = new Set();
  }

  async post(route, body) {
    for (let attempt = 0; ; attempt++) {
      this.signal.throwIfAborted();
      this.client.guard(this.epoch);
      try {
        return await this.client.authorized(route, { method: "POST", signal: this.signal,
          headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      } catch (error) {
        this.signal.throwIfAborted();
        if (error.status === 409) fail("release_changed");
        if (error.status !== 429 || attempt) throw error;
        await backoff(error.retryAfter, this.signal);
      }
    }
  }

  async open() {
    const result = await this.post(downloads, this.request);
    if (typeof result?.id !== "string" || !ticket.test(result.id) || result.build !== this.release.build) fail();
    this.id = result.id;
    this.urls.clear();
    return descriptor(result.manifest, this.client.policy.origin, this.release.sha256, true);
  }

  async manifest() {
    for (let attempt = 0; attempt < 2; attempt++) {
      const data = await readObject(await this.open(), this.signal);
      if (data) return data;
    }
    fail("delivery_offline");
  }

  prepare(missing) {
    this.remaining = new Set(missing);
  }

  async batch(hash) {
    const hashes = [hash];
    for (const next of this.remaining) {
      if (next !== hash) hashes.push(next);
      if (hashes.length === 32) break;
    }
    let result;
    try {
      result = await this.post(downloads + "/" + this.id + "/objects", { hashes });
    } catch (error) {
      if (error.status !== 410) throw error;
      await this.open();
      result = await this.post(downloads + "/" + this.id + "/objects", { hashes });
    }
    if (!Array.isArray(result?.objects) || result.objects.length !== hashes.length) fail();
    const requested = new Set(hashes);
    this.urls.clear();
    for (const item of result.objects) {
      if (!requested.delete(item?.sha256)) fail();
      this.urls.set(item.sha256, descriptor(item, this.client.policy.origin, item.sha256));
    }
  }

  async chunk(hash) {
    for (let attempt = 0; attempt < 2; attempt++) {
      this.client.guard(this.epoch);
      if (!this.urls.has(hash)) await this.batch(hash);
      const data = await readObject(this.urls.get(hash), this.signal);
      if (data) {
        this.remaining.delete(hash);
        return data;
      }
      this.urls.clear();
    }
    fail("delivery_offline");
  }
}

module.exports = { deliveryConfig, verifyDelivery, PrivateTransfer };
