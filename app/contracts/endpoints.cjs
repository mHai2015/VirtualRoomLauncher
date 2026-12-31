"use strict";

const net = require("node:net");

function accountOrigin(input) {
  const url = new URL(input);
  const local = url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password ||
      url.search || url.hash || url.pathname !== "/" || ![url.origin, url.origin + "/"].includes(input)) {
    throw new Error("Expected a canonical HTTPS account origin or local development server.");
  }
  return url.origin;
}

// Only host:port is allowed here. UE treats a '?' suffix as travel options and
// interprets arguments starting with '-' as command-line switches.
function worldAddress(value, development) {
  if (value === undefined && development) return "127.0.0.1:7777";
  const match = typeof value === "string" && /^([a-zA-Z0-9.-]{1,253}):([1-9][0-9]{0,4})$/.exec(value);
  if (!match || Number(match[2]) > 65535) throw new Error("world_invalid");
  const host = match[1].toLowerCase();
  const dns = /[a-z]/.test(host) && host.split(".").every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  if ((!dns && !net.isIPv4(host)) || (!development && (host === "localhost" || host.startsWith("127.")))) {
    throw new Error("world_invalid");
  }
  return value;
}

module.exports = { accountOrigin, worldAddress };
