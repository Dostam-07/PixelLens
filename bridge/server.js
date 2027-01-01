'use strict';

// PixelLens Local Bridge Server (zero external npm dependencies, loopback-only)
// Binds strictly to 127.0.0.1:4789 — enables:
//   1) 1-click Chrome Extension -> Figma Plugin push (works on localhost & auth-gated apps)
//   2) Direct URL capture (http://, https://, or file://) via installed Chrome/Edge headless CDP
//   3) Direct attach to running Electron / Chromium / WebView apps via --remote-debugging-port

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.PIXELLENS_PORT) || 4789;
const HOST = '127.0.0.1';
const EXT_DIR = path.resolve(__dirname, '..', 'extension');
const DASHBOARD_PATH = path.join(__dirname, 'dashboard.html');
const MAX_BODY = 50 * 1024 * 1024; // 50 MB
let dashboardHtmlCache = null;

let queuedPayload = null;
let queuedAt = 0;
let agentContext = null;
let agentContextAt = 0;
const AGENT_CONTEXT_TTL = 15 * 60 * 1000;

function findBrowserBinary() {
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe'
      ]
    : process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return candidates.find(p => p && fs.existsSync(p)) || null;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', ch => {
      total += ch.length;
      if (total > MAX_BODY) { req.destroy(); reject(new Error('Payload exceeds 50 MB limit')); return; }
      chunks.push(ch);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function injectAndCaptureOnWs(pageWs, width, height, waitMs, navigateUrl) {
  const ws = new WebSocket(pageWs);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  try {
    let msgId = 1;
    const pending = new Map();
    ws.onmessage = ev => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && pending.has(msg.id)) {
          const { res, rej } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        }
      } catch (_) {}
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = msgId++;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await send('Runtime.enable');
    if (navigateUrl) {
      await send('Page.enable');
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width <= 500 });
      await send('Page.navigate', { url: navigateUrl });
      await send('Runtime.evaluate', {
        expression: `(async () => {
          if (document.readyState !== 'complete') {
            await new Promise(res => {
              const t = setTimeout(res, 10000);
              window.addEventListener('load', () => { clearTimeout(t); res(); }, { once: true });
            });
          }
          if (document.fonts && document.fonts.ready) {
            await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 1500))]);
          }
        })()`,
        awaitPromise: true,
        returnByValue: true
      }).catch(() => {});
      await new Promise(r => setTimeout(r, Math.max(800, Math.min(8000, waitMs || 1800))));
    }

    const utilsSrc = fs.readFileSync(path.join(EXT_DIR, 'utils.js'), 'utf8');
    const figmaSrc = fs.readFileSync(path.join(EXT_DIR, 'figma-engine.js'), 'utf8');
    await send('Runtime.evaluate', { expression: utilsSrc });
    await send('Runtime.evaluate', { expression: figmaSrc });
    const evalRes = await send('Runtime.evaluate', {
      expression: `(async () => { const r = await window.PLFigma.captureLayoutJson(document.body); return JSON.stringify(r.payload); })()`,
      awaitPromise: true,
      returnByValue: true
    });
    if (evalRes.exceptionDetails) {
      throw new Error(evalRes.exceptionDetails.text || 'Page capture failed.');
    }
    return JSON.parse(evalRes.result.value);
  } finally {
    try { ws.close(); } catch (_) {}
  }
}

async function listCdpTargets(port) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new Error('Invalid loopback CDP port.');
  const res = await fetch(`http://127.0.0.1:${p}/json/list`, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}`);
  const list = await res.json();
  return list
    .filter(t => t && (t.type === 'page' || t.type === 'webview') && t.webSocketDebuggerUrl)
    .map(t => ({ id: t.id, type: t.type, title: t.title || '', url: t.url || '', webSocketDebuggerUrl: t.webSocketDebuggerUrl }));
}

async function attachCdpAndCapture(port, targetId) {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Node 22+ is required for built-in WebSocket CDP attach.');
  }
  const targets = await listCdpTargets(port);
  if (!targets.length) throw new Error(`No inspectable Electron/Chromium windows found on 127.0.0.1:${port}.`);
  const pick = (targetId && targets.find(t => t.id === targetId)) || targets[0];
  return injectAndCaptureOnWs(pick.webSocketDebuggerUrl, 0, 0, 0, null);
}

async function captureUrlViaCdp(targetUrl, width, height, waitMs) {
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:') {
    throw new Error('Only http://, https://, and file:// URLs are allowed.');
  }
  const bin = findBrowserBinary();
  if (!bin) throw new Error('No Chrome/Edge binary found. Use the Chrome extension Push button instead.');
  if (typeof globalThis.WebSocket !== 'function') {
    throw new Error('Node 22+ is required for built-in WebSocket CDP capture.');
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixellens-cdp-'));
  const proc = spawn(bin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${tmpDir}`,
    `--window-size=${width},${height}`,
    '--remote-debugging-port=0',
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = '';
      const t = setTimeout(() => reject(new Error('Timed out starting headless browser.')), 12000);
      proc.stderr.on('data', d => {
        buf += d.toString();
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) { clearTimeout(t); resolve(m[1]); }
      });
      proc.on('exit', code => { clearTimeout(t); reject(new Error(`Browser exited early (${code})`)); });
    });

    const port = new URL(wsUrl).port;
    const targets = await listCdpTargets(port);
    const pageWs = (targets[0] && targets[0].webSocketDebuggerUrl) || wsUrl;
    return await injectAndCaptureOnWs(pageWs, width, height, waitMs, targetUrl);
  } finally {
    try { proc.kill(); } catch (_) {}
    setTimeout(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {} }, 300);
  }
}

function resetAgentContextForTests() {
  agentContext = null;
  agentContextAt = 0;
}

function createBridgeServer() {
  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      res.end();
      return;
    }

    const url = new URL(req.url, `http://${HOST}:${PORT}`);

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      try {
        if (!dashboardHtmlCache) dashboardHtmlCache = fs.readFileSync(DASHBOARD_PATH, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(dashboardHtmlCache);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: `Dashboard unavailable: ${err.message}` });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      const bin = findBrowserBinary();
      sendJson(res, 200, {
        ok: true,
        headlessAvailable: Boolean(bin),
        hasQueued: Boolean(queuedPayload && Date.now() - queuedAt < 300000),
        hasAgentContext: Boolean(agentContext && Date.now() - agentContextAt < AGENT_CONTEXT_TTL)
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/agent/context') {
      try {
        const raw = await readBody(req);
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          sendJson(res, 400, { ok: false, error: 'Expected a JSON object with page context' });
          return;
        }
        agentContext = data;
        agentContextAt = Date.now();
        sendJson(res, 200, { ok: true, receivedAt: new Date(agentContextAt).toISOString(), kind: data.kind || null });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/agent/context') {
      if (!agentContext || Date.now() - agentContextAt > AGENT_CONTEXT_TTL) {
        if (agentContext && Date.now() - agentContextAt > AGENT_CONTEXT_TTL) {
          agentContext = null;
          agentContextAt = 0;
        }
        sendJson(res, 200, { ok: true, data: null, stale: true });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        data: agentContext,
        ageMs: Date.now() - agentContextAt,
        receivedAt: new Date(agentContextAt).toISOString()
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/push') {
      try {
        const raw = await readBody(req);
        const data = JSON.parse(raw);
        if (!data || data.format !== 'pixellens-figma' || !data.root) {
          sendJson(res, 400, { ok: false, error: 'Expected pixellens-figma payload' });
          return;
        }
        queuedPayload = data;
        queuedAt = Date.now();
        sendJson(res, 200, { ok: true, queued: true });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/pull') {
      if (queuedPayload && Date.now() - queuedAt < 300000) {
        const data = queuedPayload;
        queuedPayload = null;
        sendJson(res, 200, { ok: true, data });
      } else {
        queuedPayload = null;
        sendJson(res, 200, { ok: true, data: null });
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/targets') {
      try {
        const targets = await listCdpTargets(url.searchParams.get('port'));
        sendJson(res, 200, { ok: true, targets: targets.map(({ id, type, title, url: tUrl }) => ({ id, type, title, url: tUrl })) });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/attach') {
      try {
        const body = JSON.parse(await readBody(req));
        const data = await attachCdpAndCapture(body.port || 9222, body.targetId || '');
        sendJson(res, 200, { ok: true, data });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/capture') {
      try {
        const body = JSON.parse(await readBody(req));
        const targetUrl = String(body.url || '').trim();
        const width = Math.max(320, Math.min(2560, Number(body.width) || 1920));
        const height = Math.max(320, Math.min(4000, Number(body.height) || 1080));
        const waitMs = Number(body.waitMs) || 1800;
        const data = await captureUrlViaCdp(targetUrl, width, height, waitMs);
        sendJson(res, 200, { ok: true, data });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  });
}

if (require.main === module) {
  const srv = createBridgeServer();
  srv.listen(PORT, HOST, () => {
    const bin = findBrowserBinary();
    console.log(`PixelLens Bridge listening on http://${HOST}:${PORT}`);
    console.log(`Dashboard: http://${HOST}:${PORT}/`);
    console.log(`Headless browser: ${bin || 'not found (extension Push still works!)'}`);
  });
}

module.exports = { createBridgeServer, findBrowserBinary, resetAgentContextForTests };
