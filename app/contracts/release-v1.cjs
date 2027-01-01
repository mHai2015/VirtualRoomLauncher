"use strict";

// Pure release contract. Keep this module independent of Electron, UI, keys and player storage.
// The JSON snapshot is pinned at build time and checked against VirtualRoomServices.
const spec = require("./release-v1.json");
if (spec.name !== "virtualroom.release" || spec.version !== 1 || spec.schema !== 1) {
  throw new Error("Unsupported release contract.");
}
const SCHEMA = spec.schema;
const ENVIRONMENTS = Object.freeze(spec.environments);
const PLATFORMS = Object.freeze(spec.platforms);
const ARCHES = Object.freeze(spec.architectures);
const STATUSES = Object.freeze(spec.statuses);
const LAUNCH_MODES = Object.freeze(spec.launchModes);
const REMOTE_CHANNELS = Object.freeze(spec.remoteChannels);
const TARGET = Object.freeze(spec.target);
const TOKEN = new RegExp("^" + spec.token + "$");
const REVISION = new RegExp("^" + spec.revision + "$");
const { chunkBytes: BLOCK, manifestBytes: MAX_MANIFEST, catalogBytes: MAX_CATALOG,
  policyWriteBytes: MAX_POLICY } = spec.limits;

// The build selects a version within a target. It never creates a second target.
function lane(row) {
  return TARGET.map(field => row[field]).join("/");
}

function releaseRow({ productId, os, arch, channel, build, status }) {
  if (typeof productId !== "string" || !TOKEN.test(productId) || productId === spec.reservedProduct ||
      typeof channel !== "string" || !TOKEN.test(channel) || !Number.isSafeInteger(build) || build < 1 ||
      !PLATFORMS.includes(os) || !ARCHES.includes(arch) || !STATUSES.includes(status)) {
    throw new Error("請檢查遊戲、平台、架構、頻道、Build 與發行狀態。");
  }
  return { productId, os, arch, channel, build, status };
}

// Older operators can have legacy production rows on disk. They must still be
// able to inspect and retire them without granting a new launch.
function parseApproval(row, environment) {
  releaseRow(row);
  const mode = row.launchMode === undefined ? "legacy" : row.launchMode;
  if (!ENVIRONMENTS.includes(environment) || !LAUNCH_MODES.includes(mode) ||
      (mode === "sso" && (typeof row.launchRevision !== "string" || !REVISION.test(row.launchRevision))) ||
      (mode !== "sso" && Object.hasOwn(row, "launchRevision"))) {
    throw new Error("政策中的登入模式或版本識別無效。");
  }
  return lane(row);
}

function validateApproval(row, environment) {
  const target = parseApproval(row, environment);
  if (environment === "production" && row.status !== "withdrawn" && row.launchMode !== "sso") {
    throw new Error("正式環境必須使用單點登入。");
  }
  return target;
}

// Remote cutovers apply to the entire policy, including stopped releases.
// Keep legacy policies readable so an operator can withdraw an invalid lane.
function validateRemoteCandidate(row, environment) {
  const target = validateApproval(row, environment);
  if (!Object.hasOwn(REMOTE_CHANNELS, environment)) throw new Error("遠端發行環境無效。");
  const channel = REMOTE_CHANNELS[environment];
  if (row.status !== "withdrawn" && (row.channel !== channel || row.launchMode !== "sso")) {
    throw new Error(target + " 不符合 " + environment + " 的發行要求。請使用 " + channel + " 頻道及單點登入，或將此目標硬下架。");
  }
  return target;
}

// UE bootstrap wrappers can close stdin before the game consumes the SSO code.
function requireSsoEntry(id, platform, entry) {
  if (!Object.hasOwn(spec.ssoEntries, id)) return;
  const entries = spec.ssoEntries[id];
  if (!Object.hasOwn(entries, platform) || typeof entry !== "string" ||
      !new RegExp("^" + entries[platform] + "$").test(entry)) throw new Error("sso_entry");
}

module.exports = { SCHEMA, ENVIRONMENTS, PLATFORMS, ARCHES, STATUSES, LAUNCH_MODES, REMOTE_CHANNELS, TARGET,
  TOKEN, BLOCK, MAX_MANIFEST, MAX_CATALOG, MAX_POLICY, lane, releaseRow, parseApproval, validateApproval,
  validateRemoteCandidate, requireSsoEntry };
