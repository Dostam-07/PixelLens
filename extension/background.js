'use strict';

// PixelLens — MV3 Background Service Worker (clean-room, zero telemetry, zero licensing lock)

const RESTRICTED_URL =
  /^(chrome|chrome-extension|chrome-search|chrome-untrusted|edge|brave|opera|vivaldi|arc|about|devtools|view-source):|^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)\//i;

const POPUP_PAGE = 'permissions.html';
const fromPermissionsPage = sender =>
  sender.id === chrome.runtime.id && String(sender.url || '').startsWith(chrome.runtime.getURL(POPUP_PAGE));

// Tab-scoped session DNR rules to permit Responsive Mode / viewport-replay iframes
const ruleIdForTab = tabId => tabId + 1;

function allowFramingInTab(tabId) {
  const id = ruleIdForTab(tabId);
  return chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [
      {
        id,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' },
            { header: 'frame-options', operation: 'remove' }
          ]
        },
        condition: {
          resourceTypes: ['sub_frame'],
          tabIds: [tabId]
        }
      }
    ]
  });
}

function disallowFramingInTab(tabId) {
  return chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [ruleIdForTab(tabId)]
  });
}

chrome.tabs.onRemoved.addListener(tabId => {
  disallowFramingInTab(tabId).catch(() => {});
});

// Offscreen document saver lifecycle
let saverPromise = null;
function ensureOffscreenSaver() {
  if (!chrome.offscreen) return Promise.reject(new Error('Offscreen API unavailable'));
  if (!saverPromise) {
    saverPromise = (async () => {
      const hasDoc = chrome.runtime.getContexts
        ? (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0
        : false;
      if (!hasDoc) {
        await chrome.offscreen.createDocument({
          url: 'save.html',
          reasons: ['BLOBS'],
          justification: 'Save exported files, screenshots, and ZIP archives requested by the user.'
        });
      }
    })().catch(err => {
      saverPromise = null;
      if (/single offscreen/i.test(String(err && err.message))) return;
      throw err;
    });
  }
  return saverPromise;
}

// Optional local file:// / page HTML fetch (used for native-JS viewport replay on file:// dashboards)
async function fetchHtmlText(url) {
  let parsed;
  try { parsed = new URL(url); } catch (_) { return { ok: false }; }
  const isFile = parsed.protocol === 'file:';
  if (!isFile && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false };
  if (!isFile && !(await chrome.permissions.contains({ origins: [`${parsed.origin}/*`] }))) {
    return { ok: false, needs: parsed.origin };
  }
  try {
    const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(8000) });
    if (!res.ok && !isFile) return { ok: false };
    const text = await res.text();
    if (!text || text.length > 6 * 1024 * 1024) return { ok: false };
    return { ok: true, text };
  } catch (_) {
    return { ok: false };
  }
}

// Optional cross-origin stylesheet / image proxy
async function fetchStylesheet(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    return { ok: false };
  }
  const isFile = parsed.protocol === 'file:';
  if (!isFile && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false };
  if (!isFile && !(await chrome.permissions.contains({ origins: [`${parsed.origin}/*`] }))) {
    return { ok: false, needs: parsed.origin };
  }
  try {
    const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(10000) });
    if (!res.ok && !isFile) return { ok: false };
    const type = res.headers.get('content-type') || '';
    if (!isFile && type && !/css|text\/plain/i.test(type)) return { ok: false };
    const text = await res.text();
    if (text.length > 8 * 1024 * 1024) return { ok: false };
    return { ok: true, text };
  } catch (_) {
    return { ok: false };
  }
}

function guessImageMime(url) {
  const clean = String(url || '').split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith('.svg')) return 'image/svg+xml';
  if (clean.endsWith('.png')) return 'image/png';
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg';
  if (clean.endsWith('.webp')) return 'image/webp';
  if (clean.endsWith('.gif')) return 'image/gif';
  if (clean.endsWith('.avif')) return 'image/avif';
  if (clean.endsWith('.ico')) return 'image/x-icon';
  return '';
}

async function fetchImageData(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    return { ok: false };
  }
  const isFile = parsed.protocol === 'file:';
  if (!isFile && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false };
  if (!isFile && !(await chrome.permissions.contains({ origins: [`${parsed.origin}/*`] }))) {
    return { ok: false, needs: parsed.origin };
  }
  try {
    const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(12000) });
    if (!res.ok && !isFile) return { ok: false };
    const rawType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const type = /^image\//.test(rawType) ? rawType : guessImageMime(url);
    if (!/^image\//.test(type)) return { ok: false };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > 25 * 1024 * 1024) return { ok: false };
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return { ok: true, data: `data:${type};base64,${btoa(bin)}` };
  } catch (_) {
    return { ok: false };
  }
}

async function requestHostOrigins(origins, tabId, purpose) {
  const list = [...new Set(Array.isArray(origins) ? origins : [])]
    .filter(o => /^https?:\/\/[^/\s]+$/.test(o))
    .slice(0, 8);
  if (!list.length) return { ok: false };
  try {
    const missing = [];
    for (const o of list) {
      if (!(await chrome.permissions.contains({ origins: [`${o}/*`] }))) missing.push(o);
    }
    if (!missing.length) return { ok: true, alreadyGranted: true };
    await chrome.storage.session.set({
      plHostGrant: { origins: missing, tabId, purpose: purpose === 'images' ? 'images' : 'styles' }
    });
  } catch (_) {
    await chrome.storage.session.set({
      plHostGrant: { origins: list, tabId, purpose: purpose === 'images' ? 'images' : 'styles' }
    });
  }
  await chrome.windows.create({
    url: chrome.runtime.getURL(POPUP_PAGE),
    type: 'popup',
    width: 440,
    height: 400,
    focused: true
  });
  return { ok: true };
}

async function notifyHostsGranted() {
  const { plHostGrant } = await chrome.storage.session.get('plHostGrant');
  await chrome.storage.session.remove('plHostGrant');
  if (plHostGrant && typeof plHostGrant.tabId === 'number') {
    chrome.tabs.sendMessage(plHostGrant.tabId, { type: 'PL_HOSTS_GRANTED' }).catch(() => {});
  }
}

// Lazy module injection helper
async function injectFiles(tabId, frameId, files, allFrames = false) {
  const target = allFrames
    ? { tabId, allFrames: true }
    : { tabId, frameIds: [frameId || 0] };
  try {
    await chrome.scripting.executeScript({ target, files });
    return { ok: true };
  } catch (err) {
    if (!allFrames) {
      await new Promise(r => setTimeout(r, 250));
      try {
        await chrome.scripting.executeScript({ target, files });
        return { ok: true };
      } catch (err2) {
        return { ok: false, error: String(err2 && err2.message || err2).slice(0, 200) };
      }
    }
    return { ok: false, error: String(err && err.message || err).slice(0, 200) };
  }
}

// Dynamic injection on click / command
async function runPixelLens(tab, mode) {
  if (!tab || !tab.id) return;
  if (tab.url && RESTRICTED_URL.test(tab.url)) return;
  const msg = mode ? { type: 'PL_ACTIVATE', mode } : { type: 'PL_TOGGLE' };
  try {
    await chrome.tabs.sendMessage(tab.id, msg);
  } catch (_) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content-css.js', 'utils.js', 'content.js']
      });
      await chrome.tabs.sendMessage(tab.id, { type: 'PL_ACTIVATE', mode }).catch(() => {});
    } catch (err) {
      console.warn('[PixelLens] Injection failed:', err);
    }
  }
}

chrome.action.onClicked.addListener(tab => runPixelLens(tab));

const captureMenus = [
  ['figma-page', 'Copy page to Figma'],
  ['figma-element', 'Select element to copy']
];
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const [id, title] of captureMenus) {
      chrome.contextMenus.create({ id, title, contexts: ['all'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    }
  });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (captureMenus.some(([id]) => id === info.menuItemId)) runPixelLens(tab, info.menuItemId);
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'inspect' && command !== 'measure') return;
  const target = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  runPixelLens(target, command);
});

// Full public Google Fonts catalog (loaded once from packaged extension/google-fonts.json; zero network calls)
let googleFontsMapPromise = null;
function loadGoogleFontsMap() {
  if (!googleFontsMapPromise) {
    googleFontsMapPromise = (async () => {
      try {
        const res = await fetch(chrome.runtime.getURL('google-fonts.json'));
        const list = await res.json();
        const m = new Map();
        for (const fam of list) {
          const s = String(fam || '').trim();
          if (s) m.set(s.toLowerCase(), s);
        }
        return m;
      } catch (_) {
        return new Map([
          ['inter', 'Inter'], ['roboto', 'Roboto'], ['open sans', 'Open Sans'],
          ['lato', 'Lato'], ['montserrat', 'Montserrat'], ['poppins', 'Poppins'],
          ['jetbrains mono', 'JetBrains Mono'], ['space grotesk', 'Space Grotesk'],
          ['dm sans', 'DM Sans'], ['plus jakarta sans', 'Plus Jakarta Sans'],
          ['noto sans arabic', 'Noto Sans Arabic'], ['noto sans hebrew', 'Noto Sans Hebrew']
        ]);
      }
    })();
  }
  return googleFontsMapPromise;
}

async function checkGoogleFonts(names) {
  const map = await loadGoogleFontsMap();
  const found = {};
  (Array.isArray(names) ? names : []).slice(0, 60).forEach(raw => {
    const s = String(raw || '').trim();
    const low = s.toLowerCase();
    const norm = low.replace(/[\s_-]+(variable|var|vf|web|regular|text|display)$/, '').trim();
    const hit = map.get(low) || map.get(norm);
    if (hit) found[raw] = hit;
  });
  return { ok: true, found, total: map.size };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  if (msg.type === 'PL_HOSTS_GRANTED') {
    if (!fromPermissionsPage(sender)) return false;
    notifyHostsGranted().then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
  }

  const tabId = sender.tab && sender.tab.id;
  if (typeof tabId !== 'number') return false;

  if (msg.type === 'PL_DOWNLOAD_DESIGN') {
    const download = async () => {
      if (typeof msg.text !== 'string') throw new Error('Missing Markdown content');
      const bytes = new TextEncoder().encode(msg.text);
      if (!bytes.length || bytes.length > 52 * 1024) throw new Error('Invalid Markdown size');
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const id = await chrome.downloads.download({
        url: `data:text/markdown;charset=utf-8;base64,${btoa(binary)}`,
        filename: 'DESIGN.md', conflictAction: 'uniquify', saveAs: false
      });
      return { ok: true, id };
    };
    download().then(sendResponse, err => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }

  if (msg.type === 'PL_GOOGLE_FONTS') {
    checkGoogleFonts(msg.names).then(sendResponse, () => sendResponse({ ok: false, found: {} }));
    return true;
  }

  if (msg.type === 'PL_BRIDGE_PUSH') {
    fetch('http://127.0.0.1:4789/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg.payload),
      signal: AbortSignal.timeout(8000)
    })
      .then(async r => sendResponse({ ok: r.ok, status: r.status }))
      .catch(err => sendResponse({ ok: false, error: err && err.message || 'Bridge offline' }));
    return true;
  }

  if (msg.type === 'PL_AGENT_PUSH') {
    const port = Number(msg.port) || 4789;
    fetch(`http://127.0.0.1:${port}/agent/context`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg.payload),
      signal: AbortSignal.timeout(10000)
    })
      .then(async r => sendResponse({ ok: r.ok, status: r.status, body: await r.text().catch(() => '') }))
      .catch(err => sendResponse({ ok: false, error: err && err.message || 'Bridge offline' }));
    return true;
  }

  if (msg.type === 'PL_CSS_FETCH') {
    fetchStylesheet(msg.url).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'PL_HTML_FETCH') {
    fetchHtmlText(msg.url).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'PL_IMG_FETCH') {
    fetchImageData(msg.url).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'PL_REQUEST_HOSTS') {
    requestHostOrigins(msg.origins, tabId, msg.purpose).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'PL_LOAD_EXPORT') {
    injectFiles(tabId, sender.frameId, ['export-engine.js']).then(sendResponse);
    return true;
  }

  if (msg.type === 'PL_LOAD_DESIGN') {
    injectFiles(tabId, sender.frameId, ['export-engine.js', 'figma-engine.js', 'design-md-engine.js']).then(sendResponse);
    return true;
  }

  if (msg.type === 'PL_LOAD_FIGMA') {
    injectFiles(tabId, sender.frameId, ['figma-engine.js', 'kiwi-writer.js']).then(sendResponse);
    return true;
  }

  if (msg.type === 'PL_LOAD_FIGMA_FRAMES') {
    injectFiles(tabId, sender.frameId, ['utils.js', 'figma-engine.js', 'kiwi-writer.js'], true).then(sendResponse);
    return true;
  }

  if (msg.type === 'PL_CAPTURE_TAB') {
    const q = Math.round(Number(msg.quality));
    const opts = msg.format === 'png'
      ? { format: 'png' }
      : { format: 'jpeg', quality: q >= 50 && q <= 100 ? q : 92 };
    chrome.tabs.captureVisibleTab(sender.tab.windowId, opts).then(
      url => sendResponse({ url }),
      () => sendResponse({ url: null })
    );
    return true;
  }

  if (msg.type === 'PL_SAVER_READY') {
    saverPromise = null;
    ensureOffscreenSaver().then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
  }

  if (msg.type === 'PL_ALLOW_FRAMING') {
    allowFramingInTab(tabId).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
  }

  if (msg.type === 'PL_DISALLOW_FRAMING') {
    disallowFramingInTab(tabId).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
  }

  return false;
});
