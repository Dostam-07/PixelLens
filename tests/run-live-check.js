// Live smoke check: inject the capture engine into any URL and verify it
// produces a non-empty Figma payload (no extension install required).
// Usage: node tests/run-live-check.js [url]
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const URL = process.argv[2] || 'https://example.com/';
const root = path.resolve(__dirname, '..');
const scripts = ['utils.js', 'figma-engine.js'].map(f =>
  fs.readFileSync(path.join(root, 'extension', f), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(resolve => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const httpGet = url => new Promise((resolve, reject) => {
  require('http').get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => resolve(d)); }).on('error', reject);
});

(async () => {
  const debugPort = await freePort();
  const candidates = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
  const chrome = candidates.find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
  if (!chrome) throw new Error('Chrome/Edge not found');
  const profile = path.join(os.tmpdir(), `pl-livecheck-${Date.now()}`);
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const cleanup = () => {
    try { child.kill(); } catch (_) {}
    try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (_) {}
  };
  try {
    let target = null;
    for (let i = 0; i < 120 && !target; i++) {
      await sleep(250);
      try {
        const ts = JSON.parse(await httpGet(`http://127.0.0.1:${debugPort}/json`));
        target = ts.find(t => t.type === 'page' && t.url === 'about:blank');
      } catch (_) {}
    }
    if (!target) throw new Error('no page target');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const send = (method, params = {}) => new Promise(res => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async expression => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.error) throw new Error(JSON.stringify(r.error));
      return r.result && r.result.result && r.result.result.value;
    };

    const prelude = `window.chrome = window.chrome || { runtime: {} };`;
    for (const src of [prelude, ...scripts]) await send('Page.addScriptToEvaluateOnNewDocument', { source: src });
    await send('Page.enable');
    await send('Page.navigate', { url: URL });

    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) { await sleep(500); ready = (await evaluate('document.readyState')) === 'complete'; }
    await sleep(2500); // let SPA hydration / lazy sections settle

    const out = await evaluate(`(async () => {
      const t0 = Date.now();
      const svg = await window.PLFigma.captureSvg(document.body);
      const layout = await window.PLFigma.captureLayoutJson(document.body);
      return {
        url: location.href,
        title: document.title,
        domNodes: document.body.getElementsByTagName('*').length,
        svgNodes: svg.nodes, svgBytes: svg.svg.length,
        layoutNodes: layout.nodes, jsonBytes: layout.json.length,
        sampleText: (document.body.innerText || '').trim().slice(0, 160),
        ms: Date.now() - t0
      };
    })()`);
    console.log(JSON.stringify(out, null, 2));
    const ok = out && out.svgNodes > 20 && out.layoutNodes > 20 && out.svgBytes > 5000 && out.jsonBytes > 5000;
    process.exitCode = ok ? 0 : 1;
    ws.close();
  } finally { cleanup(); }
})().catch(e => { console.error('LIVE CHECK FAILED:', e && e.stack || e); process.exitCode = 1; });
