"use strict";

const childProcess = require("node:child_process");
const { worldAddress } = require("./contracts/endpoints.cjs");
const { requireSsoEntry } = require("./contracts/release-v1.cjs");
const path = require("node:path");

// The launcher may have been started from an operator's shell. Preserve display,
// locale and OS runtime settings, leaving service, SDK and cloud credentials behind.
const allowedVariables = new Set([
  "ALLUSERSPROFILE", "APPDATA", "COMMONPROGRAMFILES", "COMMONPROGRAMFILES(X86)", "COMPUTERNAME", "COMSPEC",
  "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "NUMBER_OF_PROCESSORS", "OS", "PATH", "PATHEXT",
  "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)",
  "PROGRAMW6432", "PUBLIC", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "TMP", "USERNAME", "USERPROFILE", "WINDIR",
  "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LANGUAGE", "TZ", "DISPLAY", "WAYLAND_DISPLAY",
  "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME",
  "XDG_DATA_DIRS", "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "PULSE_SERVER",
  "SDL_AUDIODRIVER", "DRI_PRIME", "__NV_PRIME_RENDER_OFFLOAD", "__GLX_VENDOR_LIBRARY_NAME"
]);

function gameEnvironment(source = process.env) {
  return Object.fromEntries(Object.entries(source).filter(([name]) =>
    allowedVariables.has(name.toUpperCase()) || /^LC_(?:ALL|CTYPE|MESSAGES|NUMERIC|TIME)$/.test(name)));
}

async function requestLaunch(account, epoch, item, release) {
  account.guard(epoch);
  const { productId, serviceGameId } = item;
  const { build, sha256 } = release;
  let grant;
  try {
    grant = await account.authorized("/v1/launcher/launches", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productId, ...Object.fromEntries(account.query),
        environment: account.policy.environment, build, sha256 })
    });
  } catch (error) {
    if (error.message === "maintenance") throw new Error("maintenance");
    if (error.status === 409) throw new Error("release_changed");
    if (error.status === 429) throw new Error("rate_limited");
    throw new Error("sso_denied");
  }
  account.guard(epoch);
  const current = account.items.get(productId);
  if (!account.session || account.offline || current?.launchMode !== "sso" || !current.rights.play ||
      current.approvedBuild !== build || current.serviceGameId !== serviceGameId ||
      typeof serviceGameId !== "string" || !/^[A-Za-z0-9_-]{1,48}$/.test(serviceGameId) ||
      grant?.serviceGameId !== serviceGameId || typeof grant.code !== "string" ||
      !/^[a-zA-Z0-9_-]{43}$/.test(grant.code) || grant.expiresIn !== 60) throw new Error("sso_denied");

  // Construct the exact private envelope. Do not forward unrelated response fields.
  return Buffer.from(JSON.stringify({ code: grant.code, productId, build, serviceGameId }) + "\n", "utf8");
}

async function startGame({ executable, args, config, account, epoch, id, data, release, onSpawn }) {
  const item = account?.items.get(id);
  const sso = item?.launchMode === "sso";
  const env = gameEnvironment();
  let envelope;
  // A remote distribution pins each route independently of the network catalog.
  // Reject a remapped service, a wrapper or a legacy downgrade before asking for a code.
  const routes = config.ssoGames;
  const route = routes && Object.hasOwn(routes, id) && routes[id];
  if (routes !== undefined && (!route || !sso || route.serviceGameId !== item.serviceGameId ||
      route.entry !== data.entry || config.platform !== "windows")) throw new Error("sso_entry");
  if (sso) {
    requireSsoEntry(id, config.platform, data.entry);
    if (route) {
      if (route.mode === "dedicated") {
        // A pinned route must supply its own address, even on an isolated workstation.
        if (typeof route.worldAddress !== "string") throw new Error("world_invalid");
        const localDevelopment = account.policy.environment === "development" &&
          /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):[0-9]+$/.test(account.origin);
        const address = worldAddress(route.worldAddress, localDevelopment);
        // A positional UE travel URL connects during startup. The remote MyVirtualRoom
        // client must first exchange its grant and prepare encrypted ClientTravel.
        if (id === "myvirtualroom") args.push("-VRSWorld=" + address);
        else args.unshift(address);
      } else if (route.mode !== "local") throw new Error("world_invalid");
    } else if (id === "myvirtualroom") {
      const development = account.policy.environment === "development";
      args.unshift(worldAddress(config.worldAddress, development));
      if (development && /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(account.origin)) {
        env.MVR_ACCOUNTS_URL = account.origin + "/v1";
      }
    }
    args.push("-VRSLaunchPipe");
    envelope = await requestLaunch(account, epoch, item, release);
  }

  try {
    account?.guard(epoch);
    const child = childProcess.spawn(executable, args, { cwd: path.dirname(executable), shell: false,
      stdio: sso ? ["pipe", "ignore", "ignore"] : "ignore", detached: true, env });
    await new Promise((resolve, reject) => {
      // Never surface spawn or stream exceptions with arbitrary OS data to IPC.
      const failed = () => reject(new Error("game_start_failed"));
      child.once("error", failed);
      child.stdin?.on("error", failed);
      child.once("spawn", () => {
        try {
          onSpawn(child);
          child.unref();
          if (sso) child.stdin.end(envelope, error => error ? failed() : resolve());
          else resolve();
        } catch {
          child.stdin?.destroy();
          failed();
        }
      });
    });
  } catch {
    throw new Error("game_start_failed");
  } finally {
    envelope?.fill(0);
  }
}

module.exports = { startGame, requireSsoEntry, worldAddress, gameEnvironment };
