"use strict";

// Portable handoff inventory. Hashes are computed from the delivered sibling, not from Git.
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const root = path.resolve(__dirname, "..");
const files = {};
function visit(relative) {
  if (path.basename(relative) === ".DS_Store") return;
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
  if (["node_modules", "dist", "feed", ".local", ".git"].includes(name)) continue;
  if (name !== "publisher.pem" && (name.endsWith(".pem") || name.startsWith(".env"))) continue;
  visit(name);
}
if (fs.existsSync(path.join(root, "feed/catalog.json"))) visit("feed/catalog.json");
if (fs.existsSync(path.join(root, "dist"))) {
  for (const entry of fs.readdirSync(path.join(root, "dist")).sort()) {
    if (entry.endsWith(".zip") || /^(win32|darwin|linux)-/.test(entry)) visit("dist/" + entry);
  }
}
console.log(JSON.stringify({ project: "VirtualRoomLauncher", algorithm: "sha256", files }, null, 2));
