// Phase 0 regression runner: static server + headless Chrome + CDP clipboard permission.
// Usage: node tests/run-selftest.js
const http = require('http');
const net = require('net');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]);
  const file = path.resolve(root, '.' + rel);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }).end(data);
  });
});

const get = url => new Promise((resolve, reject) => {
  http.get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => resolve(d)); }).on('error', reject);
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(resolve => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

(async () => {
  const cssSource = fs.readFileSync(path.join(root, 'extension', 'content.css'), 'utf8');
  const cssBundle = fs.readFileSync(path.join(root, 'extension', 'content-css.js'), 'utf8');
  if (!cssBundle.includes(JSON.stringify(cssSource))) {
    throw new Error('extension/content-css.js is stale; run `node scripts/sync-css.js`');
  }
  const [port, debugPort] = [await freePort(), await freePort()];
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${port}`;

  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ].filter(Boolean);
  const chrome = candidates.find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
  if (!chrome) throw new Error('Chrome/Edge executable not found; set CHROME_PATH');

  const profile = path.join(os.tmpdir(), `pl-selftest-${Date.now()}`);
  const child = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    `--unsafely-treat-insecure-origin-as-secure=${origin}`,
    `${origin}/tests/selftest.html`
  ], { stdio: 'ignore' });

  const cleanup = () => {
    try { child.kill(); } catch (_) {}
    try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (_) {}
    try { server.close(); } catch (_) {}
  };

  try {
    let target = null, lastErr = '', urls = [];
    for (let i = 0; i < 120 && !target; i++) {
      await sleep(250);
      try {
        const targets = JSON.parse(await get(`http://127.0.0.1:${debugPort}/json`));
        urls = targets.map(t => t.url);
        target = targets.find(t => t.type === 'page' && t.url.includes('/tests/selftest.html'));
      } catch (e) { lastErr = e.message; }
    }
    if (!target) throw new Error(`self-test page never appeared in CDP targets (debug ${debugPort}; err=${lastErr}; urls=${JSON.stringify(urls)})`);

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = e => {
      const msg = JSON.parse(e.data);
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    };
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    const send = (method, params = {}) => new Promise(resolve => {
      const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params }));
    });

    await send('Browser.grantPermissions', {
      origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite']
    });

    const expression = `new Promise(resolve => {
      const tick = () => {
        if (window.__SELFTEST__) return resolve(window.__SELFTEST__);
        setTimeout(tick, 100);
      };
      tick();
    })`;
    let out = null;
    for (let attempt = 0; attempt < 3 && !out; attempt++) {
      const r = await send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true, userGesture: true
      });
      if (r.error) {
        const msg = JSON.stringify(r.error);
        if (/Execution context was destroyed/i.test(msg) && attempt < 2) { await sleep(900); continue; }
        throw new Error(msg);
      }
      out = r.result && r.result.result && r.result.result.value;
      if (!out && attempt < 2) await sleep(900);
    }
    if (!out) throw new Error('no self-test result after retries');
    if (!out.failed) {
      for (const width of [320, 390, 480, 768, 1440]) {
        // Resize after the functional checks so their desktop fixture coordinates are stable.
        const resize = await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        if (resize.error) throw new Error(JSON.stringify(resize.error));
        const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
          const dock = (window.__plShadowRoot || document).querySelector('#pl-figma-bar');
          const tools = dock.querySelector('#pl-fig-tools');
          if (tools.getAttribute('aria-expanded') === 'false') tools.click();
          const bounds = dock.getBoundingClientRect();
          const buttons = [...dock.querySelectorAll('button')].filter(b => b.getClientRects().length);
          return Math.round(innerWidth) === ${width} && bounds.left >= 0 && bounds.right <= innerWidth && buttons.length > 8 && buttons.every(b => {
            const rect = b.getBoundingClientRect();
            return rect.left >= bounds.left && rect.right <= bounds.right;
          });
        })()` });
        const ok = r.result?.result?.value === true;
        out.results.push({ name: `dock_fits_${width}px`, ok, detail: 'All expanded dock controls fit in the viewport' });
        if (ok) out.passed++; else out.failed++;
      }
    }
    console.log(JSON.stringify(out, null, 2));
    process.exitCode = out.failed ? 1 : 0;
    ws.close();
  } finally {
    cleanup();
  }
})().catch(e => {
  console.error('SELFTEST RUNNER FAILED:', e && e.stack || e);
  try { server.close(); } catch (_) {}
  process.exitCode = 1;
});
