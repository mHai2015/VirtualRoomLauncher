"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Writable } = require("node:stream");
const childProcess = require("node:child_process");
const test = require("node:test");
const { gameEnvironment, requireSsoEntry, startGame, worldAddress } = require("../app/game-launch.cjs");

const entry = "MyVirtualRoom/Binaries/Win64/MyVirtualRoom.exe";
const code = "x".repeat(43);
const serviceGameId = "MyVirtualRoom";
const id = "myvirtualroom";

function setup(t) {
  const calls = [];
  const grant = { code, expiresIn: 60, serviceGameId, ignored: "do not send" };
  const item = { productId: id, launchMode: "sso", approvedBuild: 3, serviceGameId, rights: { play: true } };
  const account = {
    origin: "http://127.0.0.1:18765", policy: { environment: "development" },
    query: new URLSearchParams({ os: "windows", arch: "x64", channel: "development" }),
    session: { access_token: "no-token" }, items: new Map([[id, item]]), epoch: 1,
    guard(epoch) { if (this.epoch !== epoch) throw new Error("session_expired"); },
    async authorized(route, options) { calls.push({ route, body: JSON.parse(options.body) }); return grant; }
  };
  const config = { platform: "windows", worldAddress: "127.0.0.1:8888" };
  const release = { build: 3, sha256: "a".repeat(64) };
  const child = new EventEmitter();
  let sent = "";
  child.stdin = new Writable({ write(chunk, encoding, done) { sent += chunk.toString(); done(); } });
  child.unref = () => {};
  const launch = t.mock.method(childProcess, "spawn", () => {
    queueMicrotask(() => child.emit("spawn"));
    return child;
  });
  const args = ["-UserDir=C:\\Game folder\\Player 1"];
  const run = () => startGame({ executable: entry, args, account, epoch: 1, config, id, data: { entry },
    release, onSpawn: () => {} });
  return { account, config, calls, launch, run, item, grant, release, sent: () => sent };
}

test("one scoped grant reaches stdin only, with the world address first", async t => {
  const { calls, grant, release, launch, sent, run } = setup(t);
  await run();
  assert.deepEqual(calls, [{ route: "/v1/launcher/launches", body: { productId: id, ...release,
    environment: "development", os: "windows", arch: "x64", channel: "development" } }]);
  assert.equal(launch.mock.callCount(), 1);
  const invocation = launch.mock.calls[0].arguments;
  const [file, args, options] = invocation;
  assert.equal(file, entry);
  assert.deepEqual(args, ["127.0.0.1:8888", "-UserDir=C:\\Game folder\\Player 1", "-VRSLaunchPipe"]);
  assert.deepEqual(options.stdio, ["pipe", "ignore", "ignore"]);
  assert.equal(options.env.MVR_ACCOUNTS_URL, "http://127.0.0.1:18765/v1");
  assert.equal(options.shell, false);
  assert.ok(!JSON.stringify(invocation).includes(grant.code));
  assert.ok(!JSON.stringify(invocation).includes("no-token"));
  assert.equal(sent(), JSON.stringify({ code, productId: id, build: 3, serviceGameId }) + "\n");
});

test("reject wrong game, malformed grant, non-current session or denied authorization before spawn", async t => {
  const { grant, run, launch, account } = setup(t);
  grant.serviceGameId = "Other";
  await assert.rejects(run(), /sso_denied/);
  grant.serviceGameId = serviceGameId;
  grant.code = "malformed\n";
  await assert.rejects(run(), /sso_denied/);
  account.authorized = async () => { throw Object.assign(new Error("not returned"), { status: 409 }); };
  await assert.rejects(run(), /release_changed/);
  account.authorized = async () => { account.epoch++; return { ...grant, code }; };
  await assert.rejects(run(), /session_expired/);
  assert.equal(launch.mock.callCount(), 0);
});

test("legacy games start with no codes, UE flags or private input", async t => {
  const { calls, launch, run, item } = setup(t);
  item.launchMode = "legacy";
  await run();
  assert.equal(calls.length, 0);
  const [, args, options] = launch.mock.calls[0].arguments;
  assert.equal(options.stdio, "ignore");
  assert.equal(options.env.MVR_ACCOUNTS_URL, undefined);
  assert.deepEqual(args, ["-UserDir=C:\\Game folder\\Player 1"]);
});

test("launch failures never reflect process errors, operator environment or secrets", async t => {
  const { launch, run } = setup(t);
  launch.mock.mockImplementation(() => { throw new Error(code); });
  await assert.rejects(run(), err => err.message === "game_start_failed");
  const env = gameEnvironment({ SystemRoot: "system", Path: "bin", MVR_WORLD_KEY: "private",
    VRS_R2_READ_SECRET_ACCESS_KEY: "private", OTHER_WORLD_KEY: "private", AWS_PROFILE: "private",
    MVR_ACCOUNTS_URL: "untrusted", NODE_OPTIONS: "--inspect", LD_PRELOAD: "injected" });
  assert.deepEqual(env, { SystemRoot: "system", Path: "bin" });
});

test("remote routes pin native entry, SSO and service before issuing a grant", async t => {
  const { run, account, config, calls, launch, item } = setup(t);
  const route = { mode: "dedicated", serviceGameId, worldAddress: "realm.example.org:7778", entry };
  config.ssoGames = {};
  await assert.rejects(run(), /sso_entry/);
  config.ssoGames[id] = { ...route, entry: "wrapper.exe" };
  await assert.rejects(run(), /sso_entry/);
  config.ssoGames[id] = { ...route, serviceGameId: "Other" };
  await assert.rejects(run(), /sso_entry/);
  config.ssoGames[id] = route;
  item.launchMode = "legacy";
  await assert.rejects(run(), /sso_entry/);
  assert.equal(calls.length, 0);
  item.launchMode = "sso";
  account.policy.environment = "staging";
  await run();
  const [, args, options] = launch.mock.calls[0].arguments;
  assert.deepEqual(args, ["-UserDir=C:\\Game folder\\Player 1", "-VRSWorld=" + route.worldAddress, "-VRSLaunchPipe"]);
  assert.equal(options.env.MVR_ACCOUNTS_URL, undefined);
});

for (const mode of ["dedicated", "local"]) test("other remote games preserve " + mode + " arguments", async t => {
  const { account, config, grant, item, launch, release } = setup(t);
  const productId = "secondgame";
  const native = "SecondGame/Binaries/Win64/SecondGame.exe";
  grant.serviceGameId = "SecondGame";
  account.items.set(productId, { ...item, productId, serviceGameId: grant.serviceGameId });
  account.policy.environment = "production";
  const route = { serviceGameId: grant.serviceGameId, entry: native, mode };
  if (mode === "dedicated") route.worldAddress = "realm.example.org:7778";
  config.ssoGames = { [productId]: route };
  await startGame({ executable: native, args: [], account, epoch: 1, config, id: productId,
    data: { entry: native }, release, onSpawn: () => {} });
  const expected = mode === "dedicated" ? [route.worldAddress, "-VRSLaunchPipe"] : ["-VRSLaunchPipe"];
  assert.deepEqual(launch.mock.calls[0].arguments[1], expected);
});

test("maintenance never spawns a game or forwards the unavailable response", async t => {
  const { account, launch, run } = setup(t);
  account.authorized = async () => { throw Object.assign(new Error("maintenance"), { status: 503 }); };
  await assert.rejects(run(), /maintenance/);
  assert.equal(launch.mock.callCount(), 0);
});

test("world addresses are bare host:port values and only UE inner binaries receive the pipe", () => {
  for (const invalid of ["host:", "-log:9999", "127.0.0.1:0", "host:70000", "host:99?option",
    "host:80 -flag", "some/host:88", "https://games.example.org:443", "127.0.0.256:7777", "127.0.0.1:7777"]) {
    assert.throws(() => worldAddress(invalid, false), /world_invalid/);
  }
  assert.equal(worldAddress(undefined, true), "127.0.0.1:7777");
  assert.equal(worldAddress("game.example.org:7777", false), "game.example.org:7777");
  assert.throws(() => requireSsoEntry(id, "windows", "MyVirtualRoom.exe"), /sso_entry/);
  assert.doesNotThrow(() => requireSsoEntry(id, "windows", entry));
  assert.doesNotThrow(() => requireSsoEntry(id, "windows", entry.replace(".exe", "-Win64-Shipping.exe")));
});


test("pinned development routes allow an explicit local world only for a local development account", async t => {
  const { account, config, grant, item, launch, release, calls } = setup(t);
  const productId = "testarena";
  const native = "TestArena/Binaries/Win64/TestArena.exe";
  grant.serviceGameId = "TestArena";
  account.items.set(productId, { ...item, productId, serviceGameId: grant.serviceGameId });
  const route = { mode: "dedicated", entry: native, serviceGameId: grant.serviceGameId };
  config.ssoGames = { [productId]: route };
  const start = () => startGame({ executable: native, args: [], account, epoch: 1, config, id: productId,
    data: { entry: native }, release, onSpawn: () => {} });
  await assert.rejects(start(), /world_invalid/);
  route.worldAddress = "127.0.0.1:7777";
  for (const environment of ["staging", "production"]) {
    account.policy.environment = environment;
    await assert.rejects(start(), /world_invalid/);
  }
  account.policy.environment = "development";
  account.origin = "https://test.example.org";
  await assert.rejects(start(), /world_invalid/);
  assert.equal(calls.length, 0);
  account.origin = "http://127.0.0.1:8765";
  await start();
  assert.deepEqual(launch.mock.calls[0].arguments[1], [route.worldAddress, "-VRSLaunchPipe"]);
});
