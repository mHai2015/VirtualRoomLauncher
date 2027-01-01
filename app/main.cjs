"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Library } = require("./library.cjs");
const { cleanup } = require("./installer.cjs");

async function start(context) {
  const { app, BrowserWindow, ipcMain, session, protocol, net } = context.electron;
  if (!context.config.accountServer) throw new Error("Configure accountServer in launcher.json or install the new desktop package.");
  const library = new Library(context);
  const ui = path.join(context.application.dir, "ui");
  const home = "room://launcher/index.html";
  protocol.handle("room", request => {
    const url = new URL(request.url);
    if (url.host !== "launcher" || !/^\/[a-z0-9_-]+\.(html|css|js|svg|png|webp)$/i.test(url.pathname)) {
      return new Response("Not found", { status: 404 });
    }
    return net.fetch(pathToFileURL(path.join(ui, url.pathname.slice(1))).href);
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _p, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  const win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 840, minHeight: 620, show: false,
    backgroundColor: "#081317", autoHideMenuBar: true, title: "VirtualRoom Launcher",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false
    }
  });
  if (process.platform !== "darwin") win.removeMenu();
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", event => event.preventDefault());
  const checkSender = event => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== home) throw new Error("Untrusted launcher window.");
  };
  let ready = false;
  ipcMain.handle("room:state", event => {
    checkSender(event);
    return library.state();
  });
  ipcMain.handle("room:ready", event => {
    checkSender(event);
    if (!ready) {
      context.ready();
      ready = true;
      library.initialize().catch(error => { library.error = error.message; });
    }
  });
  ipcMain.handle("room:action", (event, name, id, value) => {
    checkSender(event);
    return library.action(name, id, value);
  });

  function refresh() {
    library.check().catch(error => { library.error = error.message; });
  }
  app.on("second-instance", () => {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  // Interrupted transfers are verified and resumed on the next install or update.
  app.on("before-quit", () => {
    library.abort?.abort("cancel");
    library.account.pending?.abort();
  });
  app.on("window-all-closed", () => app.quit());
  if (!context.application.isTrial) {
    await cleanup(library.file("launcher"), [context.application.dir], { keepStaging: true }).catch(error => {
      library.error = error.message;
    });
  }
  await win.loadURL(home);
  if (context.testAccounts) win.setTitle("VirtualRoom Launcher · TEST · 127.0.0.1:18765");
  if (context.qaLogin) win.setTitle("VirtualRoom Launcher · Windows Docker · staging / beta");
  win.show();
  setInterval(refresh, 30 * 60 * 1000).unref();
  setInterval(() => {
    if (ready && library.account && !library.account.pending) void library.account.sync();
  }, 5 * 60 * 1000).unref();
}

module.exports = { start };
