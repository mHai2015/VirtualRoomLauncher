"use strict";

// Assemble only the trusted shell and runtime payload. No signing keys, tests,
// publishing tools or node_modules are distributed to players.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const { payload: playerFiles, regular } = require("../publishing/player-files.cjs");
const target = process.argv[2];
const manifest = require("../package.json");
const config = require("../launcher.json");
const dist = path.join(root, "dist");
const copy = (name, dest) => fs.cpSync(path.join(root, name), path.join(dest, name), {
  recursive: true, force: false, errorOnExist: true
});

function payload(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of playerFiles) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(regular(root, name), target, fs.constants.COPYFILE_EXCL);
  }
}

function shell(dir, standalone) {
  payload(dir);
  for (const file of ["bootstrap.cjs", "runtime.cjs", "publisher.pem"]) copy(file, dir);
  const { name, productName, main, version } = manifest;
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, productName, main, version }));
  const source = /^https:\/\//i.test(config.source) ? config.source :
    standalone ? "feed" : path.relative(dir, path.resolve(root, config.source)).split(path.sep).join("/");
  fs.writeFileSync(path.join(dir, "launcher.json"), JSON.stringify({ ...config, source }, null, 2));
  if (standalone && source === "feed" && !config.gameDelivery) {
    // Cross packages contain the signed list. Publish matching platform builds via HTTPS.
    fs.mkdirSync(path.join(dir, "feed"));
    fs.copyFileSync(path.resolve(root, config.source, "catalog.json"), path.join(dir, "feed/catalog.json"));
  }
}

function bundle() {
  fs.mkdirSync(dist, { recursive: true });
  const platform = process.platform;
  const mac = platform === "darwin";
  const name = target === "--payload" ? "payload" : target === "--shell" ? "shell" : platform + "-" + process.arch;
  const out = path.join(dist, name);
  if (fs.existsSync(out)) throw new Error("Output already exists. Move this build aside first: " + out);
  if (target === "--payload") payload(out);
  else if (target === "--shell") shell(out, true);
  else {
    const runtime = path.join(root, "node_modules/electron/dist");
    if (!fs.existsSync(runtime)) execFileSync(process.execPath, [path.join(root, "node_modules/electron/install.js")], { stdio: "inherit" });
    fs.cpSync(runtime, out, { recursive: true, verbatimSymlinks: true,
      filter: file => path.basename(file) !== "default_app.asar" });
    if (mac) {
      const app = path.join(out, "VirtualRoomLauncher.app");
      fs.renameSync(path.join(out, "Electron.app"), app);
      shell(path.join(app, "Contents/Resources/app"), false);
      const plist = path.join(app, "Contents/Info.plist");
      for (const [key, value] of Object.entries({
        CFBundleName: "VirtualRoomLauncher", CFBundleDisplayName: "VirtualRoom Launcher",
        CFBundleIdentifier: "com.virtualroom.launcher", CFBundleShortVersionString: config.version
      })) execFileSync("/usr/libexec/PlistBuddy", ["-c", "Set :" + key + " " + value, plist]);
      execFileSync("codesign", ["--force", "--deep", "--sign", "-", app]);
    } else {
      const ext = platform === "win32" ? ".exe" : "";
      fs.renameSync(path.join(out, "electron" + ext), path.join(out, "VirtualRoomLauncher" + ext));
      shell(path.join(out, "resources/app"), false);
    }
  }
  console.log("Built", out);
}

bundle();
