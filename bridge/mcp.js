#!/usr/bin/env node
'use strict';

// PixelLens MCP server (stdio, zero npm dependencies).
// Exposes the local PixelLens bridge (127.0.0.1:4789) to MCP clients such as
// Claude Code, Cursor, Windsurf, Cline and Continue.
//
// Start the bridge first:  node bridge/server.js
// Then run MCP:            node bridge/mcp.js
//
// Protocol: newline-delimited JSON-RPC 2.0 over stdin/stdout.

const readline = require('readline');

const PORT = Number(process.env.PIXELLENS_PORT) || 4789;
const BASE = `http://127.0.0.1:${PORT}`;
const SERVER_VERSION = '1.0.0';

async function bridgeRequest(pathname, options = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${pathname}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      signal: AbortSignal.timeout(Number(options.timeoutMs) || 60000)
    });
  } catch (err) {
    throw new Error(`PixelLens bridge is not reachable at ${BASE}. Start it with: node bridge/server.js (${err && err.message || err})`);
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  if (!res.ok) {
    const msg = data && data.error ? data.error : `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

async function getContext() {
  const res = await bridgeRequest('/agent/context');
  if (!res || !res.data) {
    throw new Error('No PixelLens page context received yet. Open the dock in Chrome, then use ⋯ → Send context to Agent (MCP) or Page → Overview → Send to Agent. Make sure node bridge/server.js is running.');
  }
  return res;
}

function clip(value, max = 120000) {
  if (typeof value !== 'string') return value;
  return value.length > max ? `${value.slice(0, max)}\n…[truncated ${value.length - max} chars]` : value;
}

function qaSummary(context, wrapper) {
  const lines = [];
  lines.push(`# PixelLens QA Summary`);
  lines.push(`Page: ${context.page?.title || '(untitled)'} — ${context.page?.url || ''}`);
  lines.push(`Viewport: ${context.page?.viewport?.width || '?'}×${context.page?.viewport?.height || '?'}${context.page?.scheme ? ` (${context.page.scheme})` : ''}`);
  lines.push(`Context kind: ${context.kind || 'page'} · age: ${Math.round((wrapper.ageMs || 0) / 1000)}s`);
  lines.push('');
  const ov = context.page?.overflow;
  lines.push(`## Overflow`);
  lines.push(ov ? (ov.overflow ? `Horizontal overflow: +${ov.delta}px (${ov.scrollWidth}px page in ${ov.viewportWidth}px viewport)` : 'No horizontal overflow at current viewport.') : 'Not measured.');
  lines.push('');
  const a = context.accessibility;
  if (a) {
    lines.push(`## Accessibility`);
    lines.push(`Score: ${a.score}/100 — ${a.counts?.error || 0} errors, ${a.counts?.warning || 0} warnings, ${a.counts?.info || 0} info`);
    if (a.contrast) lines.push(`Contrast: ${a.contrast.failed} below AA · ${a.contrast.passed} pass · ${a.contrast.review} need review`);
    (a.findings || []).slice(0, 12).forEach(f => lines.push(`- [${String(f.severity || '').toUpperCase()}] ${f.category}: ${f.message}${f.selector ? ` (\`${f.selector}\`)` : ''}`));
    if ((a.findings || []).length > 12) lines.push(`- …${a.findings.length - 12} more findings in pixel_lens_get_accessibility`);
  } else lines.push('## Accessibility\nNot included in this context.');
  lines.push('');
  if (context.selection) {
    lines.push(`## Selected Element`);
    lines.push(`Selector: \`${context.selection.selector}\` (${context.selection.tag})`);
    if (context.selection.text) lines.push(`Text: ${context.selection.text}`);
    const st = context.selection.styles || {};
    Object.entries(st).slice(0, 18).forEach(([k, v]) => { if (v && v !== 'none' && v !== 'normal') lines.push(`- ${k}: ${v}`); });
    lines.push('');
  }
  if (context.css) {
    lines.push(`## CSS Overview`);
    const c = context.css.counts || {};
    lines.push(`Rules: ${c.rules || 0} · @media: ${c.mediaRules || 0} · @font-face: ${c.fontFaces || 0} · keyframes: ${c.keyframes || 0}`);
    if (context.css.breakpoints?.length) lines.push(`Breakpoints: ${context.css.breakpoints.map(b => `${b.px}px`).join(', ')}`);
    lines.push(`CSS variables: ${context.css.variableCount || 0}`);
    lines.push('');
  }
  if (context.siteCapture) {
    lines.push(`## Site Capture`);
    lines.push(`Merged pages: ${(context.siteCapture.pages || []).filter(p => p.status === 'ok').length}/${(context.siteCapture.pages || []).length}`);
    lines.push(`Colors: ${(context.siteCapture.palette || []).length} · Fonts: ${(context.siteCapture.fonts || []).length} · Breakpoints: ${(context.siteCapture.breakpoints || []).join(', ') || 'none'}`);
    lines.push('');
  }
  lines.push('Use pixel_lens_get_context / pixel_lens_get_design_system for full tokens and export formats.');
  return lines.join('\n');
}

const TOOLS = [
  {
    name: 'pixel_lens_health',
    description: 'Check whether the local PixelLens bridge is running and whether a page context is queued.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'pixel_lens_get_context',
    description: 'Get the latest page context sent from the PixelLens Chrome extension (page, selection, design tokens, accessibility, CSS, site capture).',
    inputSchema: {
      type: 'object',
      properties: {
        section: { type: 'string', enum: ['all', 'page', 'selection', 'design', 'accessibility', 'css', 'siteCapture'], default: 'all', description: 'Limit output to one section' },
        max_chars: { type: 'number', default: 120000, description: 'Truncate long text output' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'pixel_lens_get_accessibility',
    description: 'Get the latest Accessibility Audit report (score, counts, findings) sent from the extension.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'pixel_lens_get_design_system',
    description: 'Get the measured DTCG tokens, DESIGN.md and export formats (AGENTS.md, Tailwind v4, CSS variables, etc.) from the latest extension context.',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['markdown', 'tokens', 'agents', 'prompt', 'css', 'tailwind4', 'tailwind3', 'scss', 'ts', 'shadcn', 'dtcg'], default: 'markdown', description: 'Which design system output to return' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'pixel_lens_get_qa_summary',
    description: 'Get a concise Markdown QA summary combining overflow, accessibility, selected element, CSS overview and site capture status.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'pixel_lens_capture_url',
    description: 'Capture any http(s)/file URL into PixelLens Auto-Layout JSON using the local bridge headless browser (Node 22+).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'http://, https:// or file:// URL' },
        width: { type: 'number', default: 1920 },
        height: { type: 'number', default: 1080 },
        waitMs: { type: 'number', default: 1800 }
      },
      required: ['url'],
      additionalProperties: false
    }
  },
  {
    name: 'pixel_lens_pull_figma',
    description: 'Pull the latest PixelLens capture payload queued for the Figma plugin.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

async function callTool(name, args = {}) {
  if (name === 'pixel_lens_health') return await bridgeRequest('/health');
  if (name === 'pixel_lens_get_context') {
    const wrapper = await getContext();
    const section = args.section || 'all';
    if (section === 'all') return { receivedAt: wrapper.receivedAt, ageMs: wrapper.ageMs, data: JSON.parse(clip(JSON.stringify(wrapper.data), Number(args.max_chars) || 120000)) };
    const value = wrapper.data[section];
    if (value === undefined) throw new Error(`Context has no section "${section}". Use section "all" to inspect available sections.`);
    return { receivedAt: wrapper.receivedAt, ageMs: wrapper.ageMs, section, data: value };
  }
  if (name === 'pixel_lens_get_accessibility') {
    const wrapper = await getContext();
    if (!wrapper.data.accessibility) throw new Error('Accessibility report was not included in the last context push. Open Page → A11y, then send context again.');
    return wrapper.data.accessibility;
  }
  if (name === 'pixel_lens_get_design_system') {
    const wrapper = await getContext();
    const design = wrapper.data.design;
    if (!design) throw new Error('Design system was not included in the last context push.');
    const format = args.format || 'markdown';
    if (format === 'markdown') return clip(design.designMd || '', 120000);
    if (format === 'tokens') return design.tokens;
    const file = design.exportFormats?.[format];
    if (!file) throw new Error(`Export format "${format}" is unavailable in this context.`);
    return clip(file.text || '', 120000);
  }
  if (name === 'pixel_lens_get_qa_summary') {
    const wrapper = await getContext();
    return qaSummary(wrapper.data, wrapper);
  }
  if (name === 'pixel_lens_capture_url') {
    if (!args.url) throw new Error('url is required');
    const body = JSON.stringify({
      url: String(args.url),
      width: Number(args.width) || 1920,
      height: Number(args.height) || 1080,
      waitMs: Number(args.waitMs) || 1800
    });
    return await bridgeRequest('/capture', { method: 'POST', body, timeoutMs: 90000 });
  }
  if (name === 'pixel_lens_pull_figma') return await bridgeRequest('/pull');
  throw new Error(`Unknown tool: ${name}`);
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  try {
    if (method === 'initialize') {
      if (!isNotification) send({
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: (params && params.protocolVersion) || '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'pixel-lens-mcp', version: SERVER_VERSION },
          instructions: 'PixelLens local design inspection tools. Start bridge/server.js, then use the PixelLens Chrome extension ⋯ → Send context to Agent (MCP) before calling context/report tools.'
        }
      });
      return;
    }
    if (method === 'notifications/initialized' || method === 'initialized') return;
    if (method === 'ping') { if (!isNotification) send({ jsonrpc: '2.0', id, result: {} }); return; }
    if (method === 'tools/list') {
      if (!isNotification) send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }
    if (method === 'tools/call') {
      const name = params && params.name;
      const args = (params && params.arguments) || {};
      try {
        const result = await callTool(name, args);
        send({
          jsonrpc: '2.0', id,
          result: {
            content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }],
            isError: false
          }
        });
      } catch (err) {
        send({
          jsonrpc: '2.0', id,
          result: { content: [{ type: 'text', text: `Error: ${err && err.message || err}` }], isError: true }
        });
      }
      return;
    }
    if (!isNotification) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err) {
    if (!isNotification) send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(err && err.message || err) } });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); } catch (_) {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  if (Array.isArray(msg)) msg.forEach(handleMessage);
  else handleMessage(msg);
});
