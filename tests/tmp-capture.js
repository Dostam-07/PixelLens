// Scratch debug harness: load a URL in headless Chrome, inject the PixelLens
// engine, dump DOM diagnostics and capture output for debugging.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const URL = process.argv[2] || 'https://dashboard.shikshagraha.org/';
const MODE = process.argv[3] || 'probe'; // probe | dump | capture
const OUT = process.argv[4] || path.join(__dirname, 'tmp-capture-out');
const root = path.resolve(__dirname, '..');
const scripts = ['utils.js', 'figma-engine.js'].map(f => fs.readFileSync(path.join(root, 'extension', f), 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const httpGet = url => new Promise((resolve, reject) => { require('http').get(url, r => { let d = ''; r.on('data', c => d += c); r.on('end', () => resolve(d)); }).on('error', reject); });

(async () => {
  const debugPort = await freePort();
  const candidates = [process.env.CHROME_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
  const chrome = candidates.find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
  if (!chrome) throw new Error('Chrome/Edge not found');
  const profile = path.join(os.tmpdir(), `pl-debug-${Date.now()}`);
  const child = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--window-size=1920,1080', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const cleanup = () => { try { child.kill(); } catch (_) {} try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (_) {} };
  try {
    let target = null;
    for (let i = 0; i < 120 && !target; i++) {
      await sleep(250);
      try { const ts = JSON.parse(await httpGet(`http://127.0.0.1:${debugPort}/json`)); target = ts.find(t => t.type === 'page' && t.url === 'about:blank'); } catch (_) {}
    }
    if (!target) throw new Error('no page target');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let id = 0; const pending = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const send = (method, params = {}) => new Promise(res => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async expression => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, timeout: 300000 });
      if (r.error) throw new Error(JSON.stringify(r.error));
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 1000));
      return r.result && r.result.result && r.result.result.value;
    };
    const prelude = `window.chrome = window.chrome || { runtime: {} };`;
    for (const src of [prelude, ...scripts]) await send('Page.addScriptToEvaluateOnNewDocument', { source: src });
    await send('Page.enable');
    await send('Page.navigate', { url: URL });
    let ready = false;
    for (let i = 0; i < 120 && !ready; i++) { await sleep(500); ready = (await evaluate('document.readyState')) === 'complete'; }
    await sleep(6000);

    if (MODE === 'probe') {
      const out = await evaluate(`(() => {
        const text = (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 1200);
        const svgs = [...document.querySelectorAll('svg')].slice(0, 40).map((s, i) => ({
          i, cls: s.getAttribute('class'), w: Math.round(s.getBoundingClientRect().width),
          h: Math.round(s.getBoundingClientRect().height), vb: s.getAttribute('viewBox'),
          paths: s.querySelectorAll('path').length, uses: s.querySelectorAll('use').length,
          imgs: s.querySelectorAll('image').length,
          html: s.outerHTML.slice(0, 260)
        }));
        const imgs = [...document.querySelectorAll('img')].slice(0, 20).map(im => ({ src: (im.currentSrc || im.src || '').slice(0, 120), w: im.naturalWidth, cls: im.className && im.className.baseVal }));
        const anchors = [...document.querySelectorAll('a')].map(a => ({ t: (a.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 90), h: a.href })).filter(a => a.h || a.t);
        const matches = [...document.querySelectorAll('body *')].filter(el => el.children.length === 0 && /eco|dharma|climate|samvaad/i.test(el.textContent || '')).slice(0, 30).map(el => ({ tag: el.tagName, cls: (el.getAttribute('class') || '').slice(0, 80), text: (el.textContent || '').trim().slice(0, 120) }));
        return { url: location.href, title: document.title, text, svgCount: document.querySelectorAll('svg').length, svgs, imgs, anchors, matches };
      })()`);
      fs.writeFileSync(OUT + '-probe.json', JSON.stringify(out, null, 2));
      console.log(JSON.stringify(out, null, 2).slice(0, 14000));
    } else if (MODE === 'dump') {
      const out = await evaluate(`(() => ({ url: location.href, html: document.documentElement.outerHTML }))()`);
      fs.writeFileSync(OUT + '-dom.html', out.html);
      console.log('url', out.url, 'html bytes', out.html.length, '->', OUT + '-dom.html');
    } else if (MODE === 'capture') {
      const out = await evaluate(`(async () => {
        const svg = await window.PLFigma.captureSvg(document.body);
        const layout = await window.PLFigma.captureLayoutJson(document.body);
        return { url: location.href, svg: svg.svg, nodes: svg.nodes, diag: svg.diag, json: layout.json };
      })()`);
      fs.writeFileSync(OUT + '.svg', out.svg);
      fs.writeFileSync(OUT + '.json', typeof out.json === 'string' ? out.json : JSON.stringify(out.json));
      console.log('url', out.url, 'nodes', out.nodes, 'svg bytes', out.svg.length, 'diag', JSON.stringify(out.diag));
    }
    ws.close();
  } finally { cleanup(); }
})().catch(e => { console.error('DEBUG FAILED:', e && e.stack || e); process.exitCode = 1; });