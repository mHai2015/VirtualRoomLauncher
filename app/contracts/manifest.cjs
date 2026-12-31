"use strict";

const path = require("node:path");
const { BLOCK, SCHEMA, TOKEN: ID, PLATFORMS } = require("./release-v1.cjs");
const HASH = /^[0-9a-f]{64}$/;
const matches = (pattern, text) => typeof text === "string" && pattern.test(text);

function validPart(part) {
  return part && !/[. ]$|[<>:"\\|?*\x00-\x1f]/.test(part)
    && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(part);
}

function validateManifest(m) {
  if (m?.schema !== SCHEMA || !matches(ID, m.id) || !matches(ID, m.channel)
    || !PLATFORMS.includes(m.platform)
    || !matches(/^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/, m.version)
    || !Number.isSafeInteger(m.build) || m.build < 1 || !Array.isArray(m.files)) {
    throw new Error("Invalid release manifest.");
  }

  let total = 0;
  const names = new Set();
  const folders = new Set();
  for (const f of m.files) {
    if (typeof f?.path !== "string" || !f.path.split("/").every(validPart)
      || !Number.isSafeInteger(f.size) || f.size < 0 || typeof f.executable !== "boolean"
      || !matches(HASH, f.sha256) || !Array.isArray(f.chunks)
      || f.chunks.length !== Math.ceil(f.size / BLOCK)
      || !f.chunks.every(digest => matches(HASH, digest))) {
      throw new Error("Unsafe path or malformed file in manifest.");
    }
    const name = f.path.normalize("NFC").toUpperCase();
    if (names.has(name) || folders.has(name)) throw new Error("Duplicate path in manifest.");
    names.add(name);
    for (let dir = path.posix.dirname(name); dir !== "."; dir = path.posix.dirname(dir)) {
      if (names.has(dir)) throw new Error("File used as directory in manifest.");
      folders.add(dir);
    }
    total += f.size;
  }
  if (!Number.isSafeInteger(total) || !m.files.some(f => f.path === m.entry)) {
    throw new Error("Invalid release size or missing entry point.");
  }
  return m;
}

module.exports = { validateManifest };
