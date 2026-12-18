"use strict";

const fs = require("node:fs");
const path = require("node:path");
const electron = require("electron");
const { app, dialog, protocol } = electron;
const trust = require("./runtime.cjs");

app.setName("VirtualRoomLauncher");
app.setAppUserModelId("com.virtualroom.launcher");
protocol.registerSchemesAsPrivileged([
  { scheme: "room", privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

async function boot() {
  const base = __dirname;
  const config = trust.read(path.join(base, "launcher.json"));
  if (!trust.platform || !config || !trust.token.test(config.channel) || !Number.isSafeInteger(config.build)) {
    throw new Error("Unsupported platform or invalid launcher.json.");
  }
  config.platform = trust.platform;
  config.publicKey = fs.readFileSync(path.join(base, "publisher.pem"), "utf8");
  const root = path.join(app.getPath("userData"), "library", config.channel);
  const restart = () => { app.relaunch(); app.exit(0); };
  const context = { trust, base, root, config, electron, restart };
  const application = trust.chooseApplication(context);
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
