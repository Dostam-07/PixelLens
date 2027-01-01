// Bridge + MCP stdio smoke check (Node 22+, zero npm dependencies).
// Usage: node tests/run-mcp-check.js
const path = require('path');
const { spawn } = require('child_process');
const { createBridgeServer, resetAgentContextForTests } = require('../bridge/server.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function startMcp(port) {
  const child = spawn(process.execPath, [path.resolve(__dirname, '..', 'bridge', 'mcp.js')], {
    env: { ...process.env, PIXELLENS_PORT: String(port) },
    stdio: ['pipe', 'pipe', 'pipe']
  });
  let buf = '';
  const pending = new Map();
  let id = 0;
  child.stdout.on('data', chunk => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_) { continue; }
      if (msg.id != null && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    }
  });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const msgId = ++id;
    const timer = setTimeout(() => { pending.delete(msgId); reject(new Error(`MCP timeout for ${method}`)); }, 15000);
    pending.set(msgId, msg => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: msgId, method, params }) + '\n');
  });
  const callRaw = async (name, args = {}) => {
    const res = await rpc('tools/call', { name, arguments: args });
    if (res.error) throw new Error(res.error.message);
    const text = (res.result?.content || []).map(c => c.text || '').join('\n');
    return { text, isError: Boolean(res.result?.isError), result: res.result };
  };
  const call = async (name, args = {}) => {
    const res = await callRaw(name, args);
    if (res.isError) throw new Error(res.text);
    return res;
  };
  const close = () => { try { child.kill(); } catch (_) {} };
  return { rpc, call, callRaw, close };
}

(async () => {
  resetAgentContextForTests();
  const server = createBridgeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const mcp = startMcp(port);
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: Boolean(ok), detail: detail || '' }); };
  try {
    const init = await mcp.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'check', version: '1' } });
    check('mcp_initialize', init.result?.serverInfo?.name === 'pixel-lens-mcp' && init.result?.capabilities?.tools, init.result?.serverInfo?.name);

    const list = await mcp.rpc('tools/list');
    const names = (list.result?.tools || []).map(t => t.name);
    check('mcp_tools_list', ['pixel_lens_health', 'pixel_lens_get_context', 'pixel_lens_get_accessibility', 'pixel_lens_get_design_system', 'pixel_lens_get_qa_summary', 'pixel_lens_capture_url', 'pixel_lens_pull_figma'].every(n => names.includes(n)), names.join(','));

    const dashRes = await fetch(`${base}/`);
    const dashHtml = await dashRes.text();
    check('bridge_dashboard_served', dashRes.ok && /PixelLens Bridge/.test(dashHtml) && /Agent Context/.test(dashHtml) && /MCP Tools/.test(dashHtml) && /prefers-reduced-motion/.test(dashHtml), `bytes=${dashHtml.length}`);

    const health1 = await mcp.call('pixel_lens_health');
    const h1 = JSON.parse(health1.text);
    check('bridge_health_no_context', h1.ok === true && h1.hasAgentContext === false, `hasAgentContext=${h1.hasAgentContext}`);

    const noCtx = await mcp.callRaw('pixel_lens_get_context');
    check('mcp_context_missing_is_actionable', noCtx.isError && /No PixelLens page context/i.test(noCtx.text), noCtx.text.slice(0, 80));

    const sampleContext = {
      version: 1,
      kind: 'page',
      generatedAt: new Date().toISOString(),
      page: { url: 'https://example.test/pricing', title: 'Example Pricing', viewport: { width: 1440, height: 900 }, scheme: 'dark', overflow: { overflow: true, delta: 24, scrollWidth: 1464, viewportWidth: 1440 } },
      selection: { selector: '#cta', tag: 'button', text: 'Start free', box: { x: 10, y: 20, width: 120, height: 44 }, styles: { color: 'rgb(255, 255, 255)', 'background-color': 'rgb(37, 99, 235)' }, matchedRules: [] },
      design: { tokens: { colors: { primary: '#2563EB' } }, designMd: '# Example Pricing — Design System', exportFormats: { agents: { text: '# AGENTS.md — Example Pricing' }, css: { text: ':root { --color-primary: #2563EB; }' } } },
      accessibility: { score: 82, counts: { error: 1, warning: 2, info: 0 }, contrast: { failed: 1, passed: 20, review: 0 }, findings: [{ severity: 'error', category: 'Contrast', message: 'Text contrast 3.1:1 fails AA', selector: '.muted' }] },
      css: { counts: { stylesheets: 2, rules: 412, mediaRules: 5, fontFaces: 1, keyframes: 2, blocked: 0 }, breakpoints: [{ px: 768, count: 2, minCount: 2, maxCount: 0 }], variableCount: 1, variables: { base: { '--brand': '#2563EB' }, light: {}, dark: {} } },
      siteCapture: { pages: [{ url: 'https://example.test/pricing', status: 'ok', colors: 5, fonts: 1 }], palette: [{ name: 'blue-600', hex: '#2563EB' }], fonts: [{ name: 'Inter', weights: [400, 700] }], breakpoints: [768] },
      liveEdits: { active: true, url: 'https://example.test/pricing', selected: '#cta', changes: [{ selector: '#cta', property: 'background-color', before: 'rgb(37, 99, 235)', after: '#111827' }] },
      visualDiff: { pct: 2.4, changed: 100, covered: 4166, width: 1440, height: 900, bbox: { x: 10, y: 20, width: 120, height: 44 }, reference: 'pricing.png' }
    };
    const postRes = await fetch(`${base}/agent/context`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sampleContext) });
    const postJson = await postRes.json();
    check('bridge_agent_context_post', postRes.ok && postJson.ok === true && postJson.kind === 'page', JSON.stringify(postJson));

    const health2 = JSON.parse((await mcp.call('pixel_lens_health')).text);
    check('bridge_health_has_context', health2.hasAgentContext === true, `hasAgentContext=${health2.hasAgentContext}`);

    const ctxRes = await mcp.call('pixel_lens_get_context', { section: 'selection' });
    const ctx = JSON.parse(ctxRes.text);
    check('mcp_get_context_section', ctx.section === 'selection' && ctx.data.selector === '#cta', ctx.data?.selector);

    const a11y = JSON.parse((await mcp.call('pixel_lens_get_accessibility')).text);
    check('mcp_get_accessibility', a11y.score === 82 && a11y.findings?.[0]?.selector === '.muted', `score=${a11y.score}`);

    const dsMd = (await mcp.call('pixel_lens_get_design_system', { format: 'markdown' })).text;
    const dsAgents = (await mcp.call('pixel_lens_get_design_system', { format: 'agents' })).text;
    check('mcp_get_design_system_formats', /^# Example Pricing/.test(dsMd) && /^# AGENTS\.md/.test(dsAgents), `${dsMd.length}/${dsAgents.length}`);

    const summaryRes = await mcp.call('pixel_lens_get_qa_summary');
    check('mcp_get_qa_summary', /Accessibility/.test(summaryRes.text) && /Overflow/.test(summaryRes.text) && /Live Edit|Selected Element/.test(summaryRes.text) && /Score: 82\/100/.test(summaryRes.text), summaryRes.text.slice(0, 60));

    const pull = JSON.parse((await mcp.call('pixel_lens_pull_figma')).text);
    check('mcp_pull_figma_empty_ok', pull.ok === true && pull.data === null, JSON.stringify(pull));

    const badTool = await mcp.callRaw('pixel_lens_get_design_system', { format: 'nope' });
    check('mcp_unknown_format_error', badTool.isError && /unavailable/i.test(badTool.text), badTool.text);
  } catch (err) {
    check('mcp_test_exception', false, String(err && err.stack || err));
  } finally {
    mcp.close();
    resetAgentContextForTests();
    await new Promise(resolve => server.close(resolve));
  }
  const failed = checks.filter(c => !c.ok);
  console.log(JSON.stringify({ passed: checks.length - failed.length, failed: failed.length, checks }, null, 2));
  process.exitCode = failed.length ? 1 : 0;
})();
