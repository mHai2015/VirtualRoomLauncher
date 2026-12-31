"use strict";

const { BLOCK, MAX_CATALOG, MAX_MANIFEST } = require("./contracts/release-v1.cjs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");

// Both transports expose the identical immutable content-addressed objects.
// A local source supports offline distribution without a web server.
class Feed {
  constructor(base, source) {
    if (!source) throw new Error("No update source configured.");
    if (/^https:\/\//i.test(source)) {
      this.url = new URL(source.endsWith("/") ? source : source + "/");
      if (this.url.username || this.url.password || this.url.search || this.url.hash) {
        throw new Error("Expected a public HTTPS directory.");
      }
    } else {
      if (source.includes("://")) throw new Error("Use HTTPS or a local directory.");
      this.local = path.resolve(base, source);
    }
  }

  async read(key, signal) {
    if (!/^(catalog\.json|chunks\/[0-9a-f]{64}|manifests\/[0-9a-f]{64}\.json)$/.test(key)) {
      throw new Error("Invalid feed object.");
    }
    signal?.throwIfAborted();
    const limit = key === "catalog.json" ? MAX_CATALOG : key.startsWith("manifests/") ? MAX_MANIFEST : BLOCK;
    if (this.local) {
      const file = path.join(this.local, key);
      if ((await fs.stat(file)).size > limit) throw new Error("Oversized local release object.");
      return fs.readFile(file, { signal });
    }
    for (let attempt = 0; ; attempt++) {
      const timeout = AbortSignal.timeout(key === "catalog.json" ? 10000 : 60000);
      const request = signal ? AbortSignal.any([signal, timeout]) : timeout;
      try {
        const response = await fetch(new URL(key, this.url), {
          redirect: "error", cache: "no-store", signal: request
        });
        if (!response.ok) throw new Error("Release server returned HTTP " + response.status);
        const parts = [];
        let size = 0;
        for await (const part of response.body) {
          size += part.length;
          if (size > limit) throw new Error("Oversized release object.");
          parts.push(part);
        }
        return Buffer.concat(parts);
      } catch (error) {
        if (attempt >= 2 || signal?.aborted || key === "catalog.json") throw error;
        await wait(500 * (attempt + 1), undefined, { signal });
      }
    }
  }
}

module.exports = { Feed };
