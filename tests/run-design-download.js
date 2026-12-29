// Run with Node 24+ on Windows. Uses an isolated browser profile and extension copy.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const value = await fn(); if (value) return value; } catch (_) {}
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
async function main() {
  const candidates = [process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
  let browser;
  for (const candidate of candidates) {
    try { await fs.access(candidate); browser = candidate; break; } catch (_) {}
  }
  if (!browser) throw new Error('Set CHROME_PATH to an extension-capable browser');
  const tempRoot = await fs.realpath(os.tmpdir());
  const temp = await fs.mkdtemp(path.join(tempRoot, 'pl-design-test-'));
  const extension = path.join(temp, 'extension');
  const profile = path.join(temp, 'profile');
  const downloads = path.join(temp, 'downloads');
  let child;
  const sample = '---\nversion: "alpha"\ncolors:\n  ink: "#123456"\n---\n\n# Test\n';
  try {
    await fs.cp(path.resolve(__dirname, '../extension'), extension, { recursive: true });
    await fs.mkdir(path.join(profile, 'Default'), { recursive: true });
    await fs.mkdir(downloads);
    await fs.writeFile(path.join(profile, 'Default', 'Preferences'), JSON.stringify({
      download: { default_directory: downloads, prompt_for_download: false }
    }));
    await fs.writeFile(path.join(extension, 'test-download.html'),
      '<!doctype html><title>Download test</title><script src="test-download.js"></script>');
    await fs.writeFile(path.join(extension, 'test-download.js'), `
      chrome.runtime.sendMessage({type:'PL_DOWNLOAD_DESIGN', text:${JSON.stringify(sample)}})
        .then(result => { window.__downloadResult = result; })
        .catch(error => { window.__downloadResult = {ok:false, error:String(error)}; });
    `);
    child = spawn(browser, ['--headless=new', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', 'about:blank'],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    let seq = 0;
    const pending = new Map();
    let buffer = '';
    child.stdio[4].on('data', chunk => {
      buffer += chunk.toString();
      let end;
      while ((end = buffer.indexOf('\0')) !== -1) {
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
      }
    });
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Browser did not respond to ${method}`)); }, 15000);
      pending.set(id, message => { clearTimeout(timer); message.error ? reject(new Error(message.error.message)) : resolve(message.result); });
      child.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
    });
    const { id } = await send('Extensions.loadUnpacked', { path: extension });
    const { targetId } = await send('Target.createTarget', { url: `chrome-extension://${id}/test-download.html` });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const result = await waitFor(async () => (await send('Runtime.evaluate', {
      expression: 'window.__downloadResult', returnByValue: true
    }, sessionId)).result?.value, 'download response');
    assert.equal(result.ok, true, result.error);
    const file = path.join(downloads, 'DESIGN.md');
    await waitFor(async () => (await fs.readFile(file, 'utf8')) === sample, 'downloaded file');
    console.log('Verified real browser download of DESIGN.md with matching contents.');
  } finally {
    if (child && child.exitCode === null) {
      const closed = new Promise(resolve => child.once('close', resolve));
      child.kill();
      await Promise.race([closed, sleep(3000)]);
    }
    const resolved = await fs.realpath(temp);
    if (path.dirname(resolved) === tempRoot && path.basename(resolved).startsWith('pl-design-test-')) {
      await fs.rm(resolved, { recursive: true, force: true }).catch(() => {});
    }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
