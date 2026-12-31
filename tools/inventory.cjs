"use strict";

// Source handoff only. Never index local deliveries or abandoned installation fixtures.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const root = path.resolve(__dirname, "..");
const files = {};
function visit(relative) {
  if (path.basename(relative) === ".DS_Store" || /^test\/publish-test-/.test(relative)) return;
  const file = path.join(root, relative);
  const stat = fs.lstatSync(file);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(file).sort()) visit(relative ? relative + "/" + name : name);
  } else if (stat.isFile()) {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 512);
    const fd = fs.openSync(file, "r");
    try {
      let count;
      while ((count = fs.readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, count));
    } finally { fs.closeSync(fd); }
    files[relative] = hash.digest("hex");
  }
}
for (const name of fs.readdirSync(root).sort()) {
  if (["node_modules", "dist", "feed", "preview-feed", ".local", ".git"].includes(name)) continue;
  if (name.startsWith(".installer-test-")) continue;
  if (name !== "publisher.pem" && (/\.(pem|key|pfx|p12|log|zip|zip\.sha256)$/i.test(name) || name.startsWith(".env"))) continue;
  visit(name);
}
console.log(JSON.stringify({ project: "VirtualRoomLauncher", algorithm: "sha256", files }, null, 2));
