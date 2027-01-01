"use strict";

const fs = require("node:fs");
const path = require("node:path");
const electron = require("electron");
const { app, dialog, protocol } = electron;
const trust = require("./runtime.cjs");

// The local account service has no signed feed or persistent player database.
// Keep its profile and single-instance lock separate from the desktop release.
const testAccounts = !app.isPackaged && process.argv.includes("--test-accounts");
const lan = !app.isPackaged && process.platform === "darwin" && !testAccounts &&
  process.argv.includes("--lan-qa") ? require("./Start/macOS/lan-qa.cjs") : null;
app.setName(lan ? "VirtualRoomLauncher LAN" : testAccounts ? "VirtualRoomLauncher Test" : "VirtualRoomLauncher");
const qa = lan?.prepare(app, __dirname);
if (testAccounts) {
  const profile = path.join(__dirname, ".local", "test-profile");
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath("userData", profile);
  app.setPath("sessionData", profile);
}
if (process.platform === "win32") app.setAppUserModelId("com.virtualroom.launcher");
protocol.registerSchemesAsPrivileged([
  { scheme: "room", privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

async function boot() {
  const base = __dirname;
  let config = trust.read(path.join(base, "launcher.json"));
  if (!trust.platform || !config || !trust.token.test(config.channel) || !Number.isSafeInteger(config.build)) {
    throw new Error("Unsupported platform or invalid launcher.json.");
  }
  if (testAccounts) {
    config = { version: config.version + " · TEST", build: config.build,
      accountServer: "http://127.0.0.1:18765", channel: "development" };
  }
  if (qa) {
    config = { version: config.version + " · Windows Docker", build: config.build,
      accountServer: qa.accountServer, gameDelivery: qa.gameDelivery, channel: qa.channel,
      launcherSource: null, publicKey: qa.publicKey };
  } else config.publicKey = fs.readFileSync(path.join(base, "publisher.pem"), "utf8");
  config.platform = trust.platform;
  const root = path.join(app.getPath("userData"), "library", config.channel);
  const restart = () => { app.relaunch(); app.exit(0); };
  const context = { trust, base, root, config, electron, restart, testAccounts };
  if (qa) context.qaLogin = (url, signal) => lan.loginWindow(electron, qa.ca, url, signal);
  const application = testAccounts || qa
    ? { dir: base, version: config.version, build: config.build, commit() {} }
    : trust.chooseApplication(context);
  context.application = application;
  let watchdog;
  if (application.isTrial) watchdog = setTimeout(restart, 30000);
  context.ready = () => {
    application.commit();
    clearTimeout(watchdog);
  };
  try {
    await require(path.join(application.dir, "app/main.cjs")).start(context);
  } catch (error) {
    if (application.isTrial) return restart();
    throw error;
  }
}

if (app.requestSingleInstanceLock()) {
  app.whenReady().then(boot).catch(error => {
    dialog.showErrorBox("VirtualRoom Launcher", error.message);
    app.exit(1);
  });
} else app.quit();
