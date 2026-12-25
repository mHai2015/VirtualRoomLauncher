#!/usr/bin/env node
'use strict';

const { execFile } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { createService } = require('./admin/service.cjs');

const assets = new Map([
  ['/', ['admin/index.html', 'text/html; charset=utf-8']],
  ['/admin.css', ['admin/admin.css', 'text/css; charset=utf-8']],
  ['/admin.js', ['admin/admin.js', 'text/javascript; charset=utf-8']],
  ['/valley.svg', ['../ui/valley.svg', 'image/svg+xml']],
  ['/journal.png', ['../ui/T_FieldJournal.png', 'image/png']]
]);

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > 128 * 1024) throw new Error('請求超過長度限制。');
    chunks.push(part);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('需要 JSON 物件。');
  return data;
}

async function createAdminServer(options = {}) {
  const root = path.resolve(options.root || path.join(__dirname, '..'));
  const service = createService({ ...options, root });
  const token = randomBytes(32).toString('hex');
  let origin;
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const send = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      if ('http://' + req.headers.host !== origin) return send(403, { error: 'Invalid host' });
      const asset = assets.get(req.url);
      if (req.method === 'GET' && asset) {
        const bytes = fs.readFileSync(path.join(__dirname, asset[0]));
        res.writeHead(200, { 'Content-Type': asset[1] });
        return res.end(bytes);
      }
      if (req.method !== 'POST' || !req.url.startsWith('/api/')) return send(404, { error: 'Not found' });
      if (req.headers.origin !== origin || req.headers.authorization !== 'Bearer ' + token ||
          req.headers['content-type']?.split(';')[0] !== 'application/json') {
        return send(403, { error: '工作階段無效，請從發行工具的終端機重新開啟網址。' });
      }
      const result = await service.handle(req.url.slice(5), await body(req));
      send(200, result);
    } catch (error) {
      send(400, { error: error.message });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = 'http://127.0.0.1:' + server.address().port;
  // The fragment is never sent in HTTP requests. The page immediately removes it.
  return { server, origin, token, url: origin + '/#' + token, feed: service.feed };
}

function openWindow(url) {
  const [file, ...args] = process.platform === 'win32'
    ? [path.join(process.env.SystemRoot, 'System32/rundll32.exe'), 'url.dll,FileProtocolHandler', url]
    : [process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', url];
  execFile(file, args, { windowsHide: true }, error => {
    if (error) console.error('請手動開啟上方網址。');
  });
}

async function main() {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, key: { type: 'string' }, 'no-open': { type: 'boolean' },
    'delivery-root': { type: 'string' }
  } });
  const { url, feed } = await createAdminServer({ ...values, deliveryRoot: values['delivery-root'] });
  console.log('Virtual Room Launcher  /  本機發行中心\n' + feed);
  console.log('僅供本機使用，請勿分享網址。完成工作後按 Ctrl+C 關閉。\n' + url);
  if (!values['no-open']) openWindow(url);
}

module.exports = { createAdminServer };
if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
