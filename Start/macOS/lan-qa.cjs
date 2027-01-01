"use strict";

// Only loaded by the Mac source checkout. The signed release still uses the system browser.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const tls = require("node:tls");
const origin = "https://localhost:18443";

function pinnedFile(directory, file, sha) {
  const bytes = fs.readFileSync(path.join(directory, file));
  if (crypto.createHash("sha256").update(bytes).digest("hex") !== sha) {
    throw new Error("Windows Docker 測試憑證或發行公鑰不符。");
  }
  return bytes.toString("ascii");
}

function prepare(app, base) {
  const directory = path.resolve(base, "../VirtualRoomServices/.local/lan-qa");
  const pins = JSON.parse(fs.readFileSync(path.join(directory, "connection.json"), "utf8"));
  const ca = pinnedFile(directory, "root.crt", pins.ca);
  const publicKey = pinnedFile(directory, "publisher.pem", pins.publisher);
  const profile = path.join(base, ".local", "lan-qa", pins.ca);
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath("userData", profile);
  app.setPath("sessionData", profile);
  require("node:dns").setDefaultResultOrder("ipv4first");
  tls.setDefaultCACertificates([ca]);
  return { ca, publicKey, accountServer: origin, channel: "beta", launcherSource: null,
    gameDelivery: { environment: "staging", objectOrigin: origin } };
}

function verifiedLeaf(ca) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host: "127.0.0.1", port: 18443, servername: "localhost",
      ca, rejectUnauthorized: true }, () => {
      const leaf = socket.getPeerX509Certificate();
      socket.end();
      if (leaf?.checkHost("localhost")) resolve(leaf.fingerprint256);
      else reject(new Error("QA certificate mismatch"));
    });
    socket.setTimeout(7000, () => socket.destroy(new Error("QA TLS timeout")));
    socket.on("error", reject);
  });
}

function navigation(start) {
  const url = new URL(start);
  const callback = url.searchParams.get("redirect_uri");
  const state = url.searchParams.get("state");
  const authorize = u => u.origin === origin && u.pathname === "/oauth/authorize" &&
    !u.username && !u.password && !u.hash;
  if (!authorize(url) || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/callback$/.test(callback) || !state) {
    throw new Error("Unexpected QA authorization endpoint");
  }
  return (target, method) => {
    try {
      const next = new URL(target);
      if (authorize(next)) return method === "GET" || method === "POST";
      return method === "GET" && next.href.startsWith(callback + "?") &&
        next.searchParams.get("state") === state && next.searchParams.getAll("state").length === 1;
    } catch { return false; }
  };
}

async function loginWindow(electron, ca, url, signal) {
  const allowed = navigation(url);
  const leaf = await verifiedLeaf(ca);
  signal.throwIfAborted();
  const { BrowserWindow, session } = electron;
  const isolated = session.fromPartition("vrqa-" + crypto.randomUUID(), { cache: false });
  await isolated.setProxy({ mode: "direct" });
  signal.throwIfAborted();
  isolated.setPermissionRequestHandler((_wc, _p, respond) => respond(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on("will-download", event => event.preventDefault());
  isolated.setCertificateVerifyProc(({ hostname, certificate }, done) => {
    let match = false;
    try {
      match = hostname === "localhost" && new crypto.X509Certificate(certificate.data).fingerprint256 === leaf;
    } catch { /* Reject unreadable certificates. */ }
    done(match ? 0 : -2);
  });
  isolated.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: details.resourceType !== "mainFrame" || !allowed(details.url, details.method) });
  });
  const win = new BrowserWindow({
    width: 510, height: 735, title: "Windows Docker · 測試帳戶", show: false,
    parent: BrowserWindow.getFocusedWindow() || undefined,
    webPreferences: { session: isolated, sandbox: true, contextIsolation: true, javascript: false,
      nodeIntegration: false, webviewTag: false, devTools: false, spellcheck: false }
  });
  win.on("page-title-updated", event => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  signal.addEventListener("abort", close, { once: true });
  return new Promise((resolve, reject) => {
    win.once("closed", () => {
      signal.removeEventListener("abort", close);
      isolated.setCertificateVerifyProc(null);
      isolated.webRequest.onBeforeRequest(null);
      void isolated.clearStorageData().catch(() => {});
      if (signal.aborted) resolve();
      else reject(new Error("Login closed"));
    });
    win.loadURL(url).then(() => { if (!win.isDestroyed()) win.show(); }).catch(close);
  });
}

module.exports = { prepare, loginWindow, navigation, verifiedLeaf };
