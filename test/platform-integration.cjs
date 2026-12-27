"use strict";

// Optional two-repository contract test. Only temporary accounts, keys and inert game files are used.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { spawn, execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const trust = require("../runtime.cjs");
const { Library } = require("../app/library.cjs");
const { keygen, publish } = require("../tools/publish.cjs");

const services = path.resolve(__dirname, "../../VirtualRoomServices");
const python = process.env.VRL_PYTHON || (process.platform === "win32" ? "python" : "python3");
const platform = trust.platform;
const gameEntry = {
  windows: "MyVirtualRoom/Binaries/Win64/MyVirtualRoom.exe",
  macos: "MyVirtualRoom.app/Contents/MacOS/MyVirtualRoom",
  linux: "MyVirtualRoom/Binaries/Linux/MyVirtualRoom"
}[platform];

for (const stage of ["P0", "P1", "P2"]) test(stage +
  " browser registration, claim, second-game grant, revocation and empty library over HTTP", { timeout: 60000 }, async t => {
  const privateMode = stage !== "P0";
  const sso = stage === "P2";
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "vrl-contract-"));
  const db = path.join(base, "test.sqlite3");
  const key = path.join(base, "key.pem");
  const publicFile = path.join(base, "public.pem");
  keygen({ private: key, public: publicFile });
  const source = path.join(base, "game");
  const out = path.join(base, "feed");
  const policy = path.join(base, "policy.json");
  const publicKey = fs.readFileSync(publicFile);
  const channel = "development";
  const environment = "development";
  const approve = (productId, status, build = 1) => require("../tools/delivery.cjs").approveDelivery({
    policy, source: out, publicKey, environment, productId, os: platform, arch: process.arch, channel, build, status,
    launchMode: sso ? "sso" : "legacy"
  });
  fs.mkdirSync(source);
  for (const id of ["myvirtualroom", "secondgame"]) {
    const entry = sso ? gameEntry : "inert";
    fs.mkdirSync(path.dirname(path.join(source, entry)), { recursive: true });
    fs.writeFileSync(path.join(source, entry), "fixture-" + id);
    publish({ source, out, id, key, title: id, entry, platform, channel, build: 1, version: "1" });
  }
  const configFile = path.join(base, "delivery.json");
  if (privateMode) {
    fs.writeFileSync(configFile, JSON.stringify({ environment, publicKey: publicFile, feed: out, policy }));
    approve("myvirtualroom", "active");
    approve("secondgame", "active");
  }
  const child = spawn(python, ["-B", "-c", `
import json, secrets, sys
from pathlib import Path
sys.path.insert(0, "Accounts")
from server import Accounts, Server
products = json.loads(Path("products.example.json").read_text("utf-8"))
for product in products.values():
    product["targets"][0]["arch"] = sys.argv[2]
    product["targets"][0]["os"] = sys.argv[4]
games = {"SecondGame": {"slots":3, "name":"Second", "key":secrets.token_urlsafe(40)}}
accounts = Accounts(Path(sys.argv[1]), secrets.token_urlsafe(40), games=games, products=products)
from delivery_store import DeliveryStore
delivery = DeliveryStore(sys.argv[3]) if sys.argv[3] else None
with Server(("127.0.0.1", 0), accounts, delivery=delivery) as server:
    print(server.server_port, flush=True)
    server.serve_forever()
`, db, process.arch, privateMode ? configFile : "", platform], { cwd: services, windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
  t.after(async () => {
    if (child.exitCode === null && !child.signalCode && child.pid) {
      const stopped = once(child, "exit");
      child.kill();
      await stopped;
    }
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  });
  const port = await Promise.race([
    once(child.stdout, "data").then(([data]) => Number(data.toString().trim())),
    once(child, "exit").then(() => { throw new Error("VirtualRoomServices stopped"); })
  ]);
  const origin = "http://127.0.0.1:" + port;

  const password = randomBytes(32).toString("hex");
  let user, browserError;
  async function openExternal(url) {
    try {
      const page = await fetch(url);
      assert.equal(page.status, 200);
      const cookie = page.headers.get("set-cookie").split(";")[0];
      const csrf = (await page.text()).match(/name="csrf" value="([^"]+)"/)[1];
      const approval = await fetch(origin + "/oauth/authorize", {
        method: "POST", headers: { Cookie: cookie, Origin: origin }, redirect: "manual",
        body: new URLSearchParams({ username: user, password, csrf })
      });
      assert.equal(approval.status, 303);
      const next = new URL(approval.headers.get("location"));
      assert.equal(next.hostname, "127.0.0.1");
      assert.equal((await fetch(next)).status, 200);
    } catch (error) { browserError = error; throw error; }
  }

  const config = { source: "feed", channel: "development", accountServer: origin, platform,
    publicKey: fs.readFileSync(publicFile), build: 2, version: "1.1.0" };
  if (privateMode) Object.assign(config, { source: "unreachable", launcherSource: null,
    gameDelivery: { environment, objectOrigin: origin } });
  const lib = new Library({ config, base, trust, root: path.join(base, "test profiles"),
    application: { build: 2 }, electron: { shell: { openExternal } } });
  await lib.initialize();
  const ids = () => lib.state().games.map(g => g.id);
  async function login(username, screen = "register") {
    user = username;
    await lib.action(screen, "zh-Hant", false);
    await lib.account.operation;
    if (browserError) throw browserError;
    assert.equal(lib.account.error, "");
    assert.equal(lib.state().platformAccount.username, username);
    assert.ok(!JSON.stringify(lib.state()).includes(lib.account.session.access_token));
  }
  function admin(version, grant) {
    execFileSync(python, ["-B", "-c", `
import sys
sys.path.insert(0, "AccountAdmin")
from store import AdminStore
AdminStore(sys.argv[1]).set_entitlement(sys.argv[2], "SecondGame", int(sys.argv[3]), sys.argv[4]=="true", "QA")
`, db, lib.account.session.accountId, String(version), String(grant)], { cwd: services, windowsHide: true });
  }
  await login("testerA");
  assert.deepEqual(ids(), []);
  await lib.action("claim", "myvirtualroom");
  assert.deepEqual(ids(), ["myvirtualroom"]);
  await lib.action("install", "myvirtualroom");
  await lib.task;
  assert.ok(lib.state().games[0].installed, lib.state().error);
  if (sso) {
    // Replace only the signed inert fixture's process. Send the real grant through
    // an inherited stdin pipe and let a stand-in UE client redeem it over HTTP.
    let finished;
    const simulate = t.mock.method(require("node:child_process"), "spawn", (file, args, options) => {
      assert.ok(file.endsWith(path.normalize(gameEntry)));
      assert.equal(args[0], "127.0.0.1:7777");
      assert.ok(args[1].startsWith("-UserDir=") && args[1].includes("test profiles"));
      assert.deepEqual(args.slice(2), ["-VRSLaunchPipe"]);
      assert.equal(options.env.MVR_ACCOUNTS_URL, origin + "/v1");
      const processStub = spawn(process.execPath, ["-e", `
        (async () => {
          let input = "";
          for await (const chunk of process.stdin) input += chunk;
          const {code, productId, build, serviceGameId} = JSON.parse(input);
          const url = process.env.MVR_ACCOUNTS_URL + "/games/" + serviceGameId;
          const exchange = () => fetch(url + "/launch/exchange", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({code, productId, build})
          });
          const response = await exchange();
          if (!response.ok || (await exchange()).ok) throw new Error();
          const {session,accountId} = await response.json();
          const characters = await fetch(url + "/characters", {headers: {Authorization:"Bearer " + session}});
          if (!characters.ok || !accountId || !session) throw new Error();
        })().catch(() => {process.exitCode = 1;});
      `], { ...options, windowsHide: true });
      finished = once(processStub, "exit");
      return processStub;
    });
    assert.ok(lib.state().games[0].singleSignOn);
    await lib.action("play", "myvirtualroom");
    assert.equal(simulate.mock.callCount(), 1);
    assert.equal((await finished)[0], 0);
    simulate.mock.restore();
  }
  if (privateMode) {
    const request = { productId: "myvirtualroom", operation: "repair", environment, channel,
      os: platform, arch: process.arch, build: 1 };
    const post = (route, body) => lib.account.authorized("/v1/launcher/downloads" + route,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const grant = await post("", request);
    const url = new URL(grant.manifest.url);
    assert.equal((await fetch(url)).status, 200);
    url.pathname = url.pathname.replace(/objects\/[0-9a-f]{32}/, "objects/invalid");
    assert.equal((await fetch(url)).status, 403);
    const other = JSON.parse(fs.readFileSync(path.join(out, "catalog.json"))).payload.games.find(g => g.id === "secondgame");
    const foreign = JSON.parse(fs.readFileSync(path.join(out, other.releases[0].manifest))).files[0].chunks;
    await assert.rejects(post("/" + grant.id + "/objects", { hashes: foreign }), e => e.status === 403);
    approve("myvirtualroom", "stopped");
    await lib.check(false);
    assert.ok(lib.state().games[0].rights.repair);
    await lib.action("repair", "myvirtualroom");
    await lib.task;
    assert.equal(lib.state().error, "");
    approve("myvirtualroom", "withdrawn");
    await lib.check(false);
    assert.equal(lib.state().games[0].rights.play, false);
    await assert.rejects(post("", request), e => e.status === 403);
    approve("myvirtualroom", "active");
  }
  await lib.action("signOut");
  assert.deepEqual(ids(), []);
  await login("testerB");
  admin(0, true);
  await lib.check(false);
  assert.deepEqual(ids(), ["secondgame"]);
  await assert.rejects(lib.action("play", "myvirtualroom"));
  admin(1, false);
  await lib.action("install", "secondgame");
  await lib.task;
  assert.equal(lib.installed.has("secondgame"), false);
  assert.equal(lib.state().games[0].reason, "entitlement_revoked");
  admin(2, true);
  await lib.check(false);
  assert.ok(lib.state().games[0].rights.install);
  await lib.action("signOut");
  await login("testerC");
  assert.deepEqual(ids(), []);
  await lib.action("signOut");
  await login("testerA", "signIn");
  assert.deepEqual(ids(), ["myvirtualroom"]);
  assert.ok(lib.state().games[0].installed);
  await lib.action("signOut");
});
