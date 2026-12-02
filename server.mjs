import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCollector } from './collector.mjs';
import { createInterface } from 'node:readline';
import { createUpdater } from './updater.mjs';

if (process.env.TOKIMI_DESKTOP === '1') {
  await new Promise((resolve, reject) => {
    const input = createInterface({ input: process.stdin });
    let complete = false;
    const timer = setTimeout(() => { input.close(); reject(new Error('Tokimi 啟動握手逾時。')); }, 10000);
    input.once('line', line => {
      complete = true;
      clearTimeout(timer);
      input.close();
      if (line === 'TOKIMI_JOB_READY') resolve();
      else reject(new Error('Tokimi 啟動握手不正確。'));
    });
    input.once('close', () => { if (!complete) { clearTimeout(timer); reject(new Error('Tokimi 啟動握手已中斷。')); } });
  });
}

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.CCUSAGE_GUI_PORT || 18521);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('無效的本機連接埠。');
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const files = new Map([['/', ['index.html', 'text/html']], ['/app.css', ['app.css', 'text/css']], ['/app.mjs', ['app.mjs', 'text/javascript']], ['/update-ui.mjs', ['update-ui.mjs', 'text/javascript']], ['/usage-core.mjs', ['usage-core.mjs', 'text/javascript']], ['/export.mjs', ['export.mjs', 'text/javascript']], ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]]);
const collectUsage = createCollector({ projectRoot: root });
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const updater = createUpdater({ currentVersion: version, stagingDir: process.env.TOKIMI_UPDATE_DIR, autoInstall: process.env.TOKIMI_DESKTOP === '1' && !!process.env.TOKIMI_UPDATE_DIR });

function reply(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  if (!allowedHosts.has(req.headers.host) || (req.headers.origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin)) || req.headers['sec-fetch-site'] === 'cross-site') return reply(res, 403, { error: '僅允許本機介面存取。' });
  try {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.method === 'POST' && ['/api/update/check', '/api/update/install'].includes(url.pathname)) {
      if (req.headers.origin !== `http://${req.headers.host}` || req.headers['x-tokimi-update'] !== '1' || req.headers['content-type'] !== 'application/json' || req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) > 2) return reply(res, 403, { error: '請從 Tokimi 介面操作更新。' });
      try { return reply(res, 200, await (url.pathname.endsWith('/check') ? updater.check() : updater.install())); }
      catch (error) { return reply(res, 409, { error: error.message }); }
    }
    if (req.method !== 'GET') return reply(res, 405, { error: '不支援此操作。' });
    if (url.pathname === '/api/update/status') return reply(res, 200, await updater.getStatus());
    if (url.pathname === '/api/health') return reply(res, 200, { app: 'ccusage-local-gui', version, projectRoot: root, desktop: process.env.TOKIMI_DESKTOP === '1', pid: process.pid });
    if (url.pathname === '/api/usage') {
      try { return reply(res, 200, await collectUsage(url.searchParams.get('refresh') === '1')); }
      catch (e) { return reply(res, 503, { error: e.message }); }
    }
    const entry = files.get(url.pathname);
    if (!entry) return reply(res, 404, { error: '找不到此頁面。' });
    const content = await readFile(path.join(root, entry[0]));
    res.writeHead(200, { 'Content-Type': `${entry[1]}; charset=utf-8` });
    res.end(content);
  } catch { reply(res, 500, { error: '本機服務發生錯誤，請重新開啟。' }); }
});
server.requestTimeout = 130000;
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `連接埠 ${port} 已被使用。` : e.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Tokimi：http://127.0.0.1:${port}`);
  if (process.env.TOKIMI_UPDATE_DIR && process.env.TOKIMI_UPDATE_CHECK !== '0') void updater.check();
});
