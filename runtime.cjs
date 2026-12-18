"use strict";

// This is the small trust boundary bundled with Electron. Release code lives in app/ and ui/.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const platform = { win32: "windows", darwin: "macos", linux: "linux" }[process.platform];
const token = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const hex = /^[a-f0-9]{64}$/;
const version = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;
const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");

function read(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

function save(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + "." + crypto.randomUUID() + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600, flush: true });
  fs.renameSync(temp, file);
}

function verifyCatalog(config, catalog) {
  const payload = catalog?.payload;
  const key = crypto.createPublicKey(config.publicKey);
  if (key.asymmetricKeyType !== "ed25519" || !payload || typeof catalog.signature !== "string" ||
      !crypto.verify(null, Buffer.from(JSON.stringify(payload)), key, Buffer.from(catalog.signature, "base64"))) {
    throw new Error("Catalog signature verification failed.");
  }
  if (payload.schema !== 1 || !Array.isArray(payload.games)) throw new Error("Unknown catalog format.");
  const ids = new Set();
  for (const game of payload.games) {
    if (typeof game.id !== "string" || !token.test(game.id) || ids.has(game.id) ||
        typeof game.title !== "string" || !Array.isArray(game.releases)) throw new Error("Invalid catalog entry.");
    ids.add(game.id);
    const builds = new Set();
    for (const r of game.releases) {
      const unique = [r.platform, r.channel, r.build].join("/");
      if (!["windows", "macos", "linux"].includes(r.platform) || !token.test(r.channel) ||
          typeof r.version !== "string" || !version.test(r.version) || builds.has(unique) ||
          !Number.isSafeInteger(r.build) || r.build < 1 || !Number.isSafeInteger(r.size) || r.size < 0 ||
          !hex.test(r.sha256) || r.manifest !== "manifests/" + r.sha256 + ".json") {
        throw new Error("Invalid release metadata.");
      }
      builds.add(unique);
    }
  }
  return payload;
}

function releases(config, game) {
  return (game?.releases || []).filter(r => r.platform === config.platform && r.channel === config.channel)
    .sort((a, b) => b.build - a.build);
}

function verifyManifest(config, payload, id, bytes) {
  const game = payload.games.find(g => g.id === id);
  const digest = sha(bytes);
  const release = releases(config, game).find(r => r.sha256 === digest);
  if (!release) throw new Error("Manifest hash or platform mismatch: " + id);
  const data = JSON.parse(bytes.toString("utf8"));
  if (data.schema !== 1 || data.id !== id || data.platform !== release.platform ||
      data.channel !== release.channel || data.version !== release.version || data.build !== release.build ||
      !Array.isArray(data.files) || data.files.reduce((n, f) => n + f.size, 0) !== release.size) {
    throw new Error("Release does not match its manifest.");
  }
  return { data, game, release };
}

function receipt(context, id, record) {
  const payload = verifyCatalog(context.config, record.catalog);
  const signed = verifyManifest(context.config, payload, id, Buffer.from(record.manifest, "base64"));
  if (!/^[a-f0-9]{24}-[a-f0-9]{12}$/.test(record.folder)) throw new Error("Invalid installation path.");
  const dir = path.join(context.root, id, "releases", record.folder);
  return { ...signed, dir };
}

// Before importing an updated application, verify every file, reject extra modules,
// and never let a modified pointer select an unsigned entry point.
function verifiedApplication(context, record) {
  const { dir, data } = receipt(context, "launcher", record);
  if (data.entry !== "app/main.cjs" || data.build <= context.config.build) throw new Error("Invalid launcher entry.");
  const expected = new Map(data.files.map(f => [f.path, f.sha256]));
  if (!expected.has(data.entry) || !expected.has("ui/index.html")) throw new Error("Incomplete launcher.");
  function visit(folder, prefix) {
    if (fs.lstatSync(folder).isSymbolicLink()) throw new Error("Unexpected directory link.");
    for (const file of fs.readdirSync(folder, { withFileTypes: true })) {
      const name = prefix + file.name;
      const full = path.join(folder, file.name);
      if (file.isDirectory()) visit(full, name + "/");
      else if (!file.isFile() || !expected.has(name) || sha(fs.readFileSync(full)) !== expected.get(name)) {
        throw new Error("Launcher integrity check failed: " + name);
      } else expected.delete(name);
    }
  }
  visit(dir, "");
  if (expected.size) throw new Error("Missing launcher files.");
  return { dir, build: data.build, version: data.version };
}

function chooseApplication(context) {
  const folder = path.join(context.root, "launcher");
  const active = path.join(folder, "active.json");
  const pending = path.join(folder, "pending.json");
  const trial = path.join(folder, "trial.json");
  const blocked = path.join(folder, "failed.json");
  let current = { dir: context.base, build: context.config.build, version: context.config.version };
  let warning = "";
  try {
    const record = read(active);
    if (record) current = verifiedApplication(context, record);
  } catch (error) { warning = error.message; }

  // A trial left over after a crash never displaced the last working application.
  if (fs.existsSync(trial)) {
    warning = "The launcher update failed to start. Restored the previous version.";
    fs.renameSync(trial, blocked);
  }
  let isTrial = false;
  if (fs.existsSync(pending)) {
    fs.renameSync(pending, trial);
    try {
      const candidate = verifiedApplication(context, read(trial));
      if (candidate.build <= current.build) throw new Error("Launcher update is not newer.");
      current = candidate;
      isTrial = true;
    } catch (error) {
      warning = error.message;
      fs.renameSync(trial, blocked);
    }
  }
  let failedBuild = 0;
  try { failedBuild = receipt(context, "launcher", read(blocked)).release.build; } catch {}
  const commit = () => {
    if (!isTrial) return;
    fs.renameSync(trial, active);
    fs.rmSync(blocked, { force: true });
    isTrial = false;
  };
  return { ...current, warning, failedBuild, isTrial, commit };
}

module.exports = { platform, token, read, save, verifyCatalog, releases, verifyManifest, receipt, chooseApplication };
