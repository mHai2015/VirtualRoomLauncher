"use strict";

// First-party public desktop client. Only the system browser sees credentials.
const http = require("node:http");
const { randomBytes, createHash } = require("node:crypto");

const clientId = "virtualroom-launcher";

function accountOrigin(input) {
  const url = new URL(input);
  const local = url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password ||
      url.search || url.hash || url.pathname !== "/" || ![url.origin, url.origin + "/"].includes(input)) {
    throw new Error("Expected a canonical HTTPS account origin or local development server.");
  }
  return url.origin;
}

async function browserLogin({ origin, screen, lang, signal, open }) {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(32).toString("base64url");
  const server = http.createServer({ requestTimeout: 5000, headersTimeout: 5000 });
  const controller = new AbortController();
  const stop = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(180000)]);
  try {
    signal.throwIfAborted();
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    stop.throwIfAborted();
    const host = "127.0.0.1:" + server.address().port;
    const redirect = "http://" + host + "/callback";
    const url = new URL("/oauth/authorize", accountOrigin(origin));
    url.search = new URLSearchParams({
      client_id: clientId, response_type: "code", redirect_uri: redirect,
      code_challenge_method: "S256", code_challenge: challenge, state, screen, lang
    }).toString();

    return await new Promise((resolve, reject) => {
      stop.addEventListener("abort", () => reject(new Error("login_timeout")), { once: true });
      let done = false;
      server.on("request", (req, res) => {
        const headers = {
          "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Connection": "close",
          "Content-Type": "text/plain; charset=utf-8", "Content-Security-Policy": "default-src 'none'"
        };
        const fail = () => res.writeHead(400, headers).end("Invalid response.");
        if (done || req.method !== "GET" || req.headers.host !== host ||
            !req.url.startsWith("/callback?") || req.url.length > 2048) return fail();
        const params = new URLSearchParams(req.url.slice(10));
        const code = params.get("code");
        if (params.getAll("state").length !== 1 || params.get("state") !== state ||
            params.getAll("code").length !== 1 || !/^[A-Za-z0-9_-]{32,256}$/.test(code || "") ||
            params.has("error") || (params.has("iss") && params.get("iss") !== origin)) return fail();

        done = true;
        const message = lang === "zh-Hant" ? "已收到授權。請返回 VirtualRoomLauncher，可關閉此頁。" :
          "Authorization received. Return to VirtualRoomLauncher. You can close this tab.";
        res.writeHead(200, headers).end(message, () => resolve({
          grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect
        }));
      });
      Promise.resolve(open(url.href)).catch(() => reject(new Error("login_failed")));
    });
  } finally {
    controller.abort();
    server.close();
    server.closeAllConnections();
  }
}

module.exports = { accountOrigin, browserLogin, clientId };
