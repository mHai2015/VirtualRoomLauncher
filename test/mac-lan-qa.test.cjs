"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { navigation, prepare } = require("../Start/macOS/lan-qa.cjs");

const auth = "https://localhost:18443/oauth/authorize";
const cb = "http://127.0.0.1:54543/callback";
const url = auth + "?" + new URLSearchParams({ redirect_uri: cb, state: "nonce" });

test("Mac Docker login only accepts the pinned origin and current loopback callback", () => {
  const allow = navigation(url);
  assert.ok(allow(url, "GET"));
  assert.ok(allow(auth, "POST"));
  assert.ok(allow(cb + "?state=nonce&code=demo", "GET"));
  for (const dest of [auth + "/other", auth.replace("https:", "http:"), auth.replace("localhost", "example.org"),
    auth.replace("localhost", "x@localhost"), auth.replace("18443", "8443"), cb + "?state=bad",
    cb + "?state=nonce&state=other", cb + "2?state=nonce", cb.replace("54543", "1234") + "?state=nonce"]) {
    assert.equal(allow(dest, "GET"), false);
  }
  assert.equal(allow(cb + "?state=nonce", "POST"), false);
  assert.throws(() => navigation(url.replace("127.0.0.1", "example.org")));
});

test("A mismatched Docker CA cannot select a launcher profile or alter trust", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vr-qa-invalid-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, "VirtualRoomServices/.local/lan-qa");
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "connection.json"), JSON.stringify({ ca: "0".repeat(64) }));
  fs.writeFileSync(path.join(directory, "root.crt"), "not a trusted CA");
  assert.throws(() => prepare({ setPath: () => assert.fail() }, path.join(root, "VirtualRoomLauncher")), /憑證/);
});
