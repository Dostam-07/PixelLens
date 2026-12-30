(() => {
  'use strict';
  if (window.PLUtils) return;

  // ── Shared DOM & Messaging Utilities ────────────────────────────
  function sendMsg(msg) {
    try {
      if (!chrome.runtime || !chrome.runtime.id) return Promise.resolve(null);
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch (_) {
      return Promise.resolve(null);
    }
  }

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escAttr(s) {
    return escHtml(s).replace(/'/g, '&#39;');
  }

  function round1(v) {
    return Math.round(v * 10) / 10;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }

  function isOwnUi(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id && el.id.startsWith('pl-')) return true;
    if (el.classList && [...el.classList].some(c => String(c).startsWith('pl-'))) return true;
    return Boolean(el.closest && el.closest('[id^="pl-"], [class^="pl-"], [class*=" pl-"]'));
  }

  function isTypingTarget(t) {
    let cur = t;
    while (cur && cur.shadowRoot && cur.shadowRoot.activeElement) {
      cur = cur.shadowRoot.activeElement;
    }
    if (!cur) return false;
    return Boolean(cur.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(cur.tagName));
  }

  function keyIs(e, code) {
    if (/^Key[A-Z]$/.test(code) && /^[a-z]$/i.test(e.key)) {
      return e.key.toLowerCase() === code.slice(3).toLowerCase();
    }
    return e.code === code;
  }

  function selectorOf(el, escape = false) {
    if (!el || !el.tagName) return '';
    let s = el.tagName.toLowerCase();
    const id = typeof el.id === 'string' ? el.id : '';
    if (id) s += '#' + (escape && window.CSS && CSS.escape ? CSS.escape(id) : id);
    if (el.classList && typeof el.classList.length === 'number') {
      const cls = [];
      for (let i = 0; i < el.classList.length && cls.length < 5; i++) {
        const c = el.classList[i];
        if (!c || c.startsWith('pl-')) continue;
        cls.push(escape && window.CSS && CSS.escape ? CSS.escape(c) : c);
      }
      if (cls.length) s += '.' + cls.join('.');
    }
    return s;
  }

  function deepElementsFromPoint(x, y, root = document, out = [], seen = new Set()) {
    let list;
    try {
      list = root.elementsFromPoint ? root.elementsFromPoint(x, y) : [];
    } catch (_) {
      list = [];
    }
    for (const el of list) {
      if (!el || seen.has(el)) continue;
      seen.add(el);
      if (el.shadowRoot) deepElementsFromPoint(x, y, el.shadowRoot, out, seen);
      out.push(el);
    }
    return out;
  }

  // ── Color Parsing & Formatting ─────────────────────────────────
  const colorCache = new Map();
  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = 1;
  probeCanvas.height = 1;
  const probeCtx = probeCanvas.getContext('2d', { willReadFrequently: true });

  function parseAlpha(str) {
    const mSlash = str.match(/\/\s*(\d*\.?\d+)(%?)\s*\)\s*$/);
    if (mSlash) return mSlash[2] ? parseFloat(mSlash[1]) / 100 : parseFloat(mSlash[1]);
    const mComma = str.match(/^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*(\d*\.?\d+)(%?)\s*\)\s*$/i);
    if (mComma) return mComma[2] ? parseFloat(mComma[1]) / 100 : parseFloat(mComma[1]);
    return 1;
  }

  function canvasSampleColor(cssColor) {
    if (!probeCtx) return null;
    try {
      probeCtx.clearRect(0, 0, 1, 1);
      probeCtx.fillStyle = '#010203';
      probeCtx.fillStyle = cssColor;
      const f1 = probeCtx.fillStyle;
      probeCtx.fillStyle = '#fefdfc';
      probeCtx.fillStyle = cssColor;
      const f2 = probeCtx.fillStyle;
      if (f1 !== f2) return null; // Rejected silently by Canvas
      probeCtx.fillRect(0, 0, 1, 1);
      return probeCtx.getImageData(0, 0, 1, 1).data;
    } catch (_) {
      return null;
    }
  }

  function parseColor(raw) {
    if (!raw) return null;
    const key = String(raw).trim();
    if (!key || key === 'transparent' || key === 'none' || /\bvar\s*\(/i.test(key)) return null;
    if (colorCache.has(key)) return colorCache.get(key);
    if (colorCache.size > 1000) colorCache.clear();

    let res = null;
    const mHex = key.match(/^#([0-9a-f]{3,8})$/i);
    if (mHex) {
      let h = mHex[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
      if (h.length === 6 || h.length === 8) {
        const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
        if (a > 0.002) {
          res = {
            r: parseInt(h.slice(0, 2), 16),
            g: parseInt(h.slice(2, 4), 16),
            b: parseInt(h.slice(4, 6), 16),
            a: Math.round(a * 1000) / 1000
          };
        }
      }
    } else {
      const mRgb = key.match(/^rgba?\(\s*([\d.]+)(%?)\s*[,\s]\s*([\d.]+)(%?)\s*[,\s]\s*([\d.]+)(%?)(?:\s*[,/]\s*(\d*\.?\d+)(%?))?\s*\)$/i);
      if (mRgb) {
        const r = mRgb[2] ? parseFloat(mRgb[1]) * 2.55 : parseFloat(mRgb[1]);
        const g = mRgb[4] ? parseFloat(mRgb[3]) * 2.55 : parseFloat(mRgb[3]);
        const b = mRgb[6] ? parseFloat(mRgb[5]) * 2.55 : parseFloat(mRgb[5]);
        const a = mRgb[7] != null ? (mRgb[8] ? parseFloat(mRgb[7]) / 100 : parseFloat(mRgb[7])) : 1;
        if (a > 0.002) {
          res = {
            r: clamp(Math.round(r), 0, 255),
            g: clamp(Math.round(g), 0, 255),
            b: clamp(Math.round(b), 0, 255),
            a: Math.round(clamp(a, 0, 1) * 1000) / 1000
          };
        }
      } else if (window.CSS && CSS.supports && CSS.supports('color', key) && probeCtx) {
        const d = canvasSampleColor(key);
        if (d) {
          const parsedA = parseAlpha(key);
          const effA = d[3] < 255 ? Math.min(1, parsedA < 0.999 ? parsedA : d[3] / 255) : parsedA;
          if (effA > 0.002) {
            let r = d[0], g = d[1], b = d[2];
            // Avoid 8-bit premultiplied-alpha RGB drift on translucent CSS Color 4 values (e.g. lab(100% 0 0 / 0.1))
            if (effA < 0.996 && CSS.supports('color', `rgb(from ${key} r g b / 1)`)) {
              const op = canvasSampleColor(`rgb(from ${key} r g b / 1)`);
              if (op && op[3] === 255) { r = op[0]; g = op[1]; b = op[2]; }
            }
            res = { r, g, b, a: Math.round(clamp(effA, 0, 1) * 1000) / 1000 };
          }
        }
      }
    }

    colorCache.set(key, res);
    return res;
  }

  function toHex(c, withAlpha = true) {
    if (!c) return 'transparent';
    const h = n => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0').toUpperCase();
    const base = `#${h(c.r)}${h(c.g)}${h(c.b)}`;
    if (withAlpha && c.a != null && c.a < 0.996) return base + h(c.a * 255);
    return base;
  }

  function rgbToHsl(c) {
    const r = c.r / 255;
    const g = c.g / 255;
    const b = c.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    const d = max - min;
    if (d !== 0) {
      s = d / (1 - Math.abs(2 * l - 1));
      switch (max) {
        case r: h = ((g - b) / d) % 6; break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h = Math.round(h * 60);
      if (h < 0) h += 360;
    }
    return { h, s: Math.round(s * 100), l: Math.round(l * 100) };
  }

  function formatColor(raw, fmt = 'hex') {
    const c = typeof raw === 'string' ? parseColor(raw) : raw;
    if (!c) return '';
    if (fmt === 'hexa') return toHex(c, true);
    if (fmt === 'rgba') return `rgba(${c.r}, ${c.g}, ${c.b}, ${round1(c.a != null ? c.a : 1)})`;
    if (fmt === 'hsla') {
      const { h, s, l } = rgbToHsl(c);
      return `hsla(${h}, ${s}%, ${l}%, ${round1(c.a != null ? c.a : 1)})`;
    }
    if (fmt === 'rgb') {
      return c.a < 0.996 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${round1(c.a)})` : `rgb(${c.r}, ${c.g}, ${c.b})`;
    }
    if (fmt === 'hsl') {
      const { h, s, l } = rgbToHsl(c);
      return c.a < 0.996 ? `hsl(${h} ${s}% ${l}% / ${round1(c.a)})` : `hsl(${h} ${s}% ${l}%)`;
    }
    return toHex(c);
  }

  // Updated WCAG 2.1 linear threshold (0.04045)
  function luminance(c) {
    const ch = [c.r, c.g, c.b].map(v => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }

  function blendOver(top, base, alpha) {
    const a = clamp(alpha, 0, 1);
    return {
      r: Math.round(top.r * a + base.r * (1 - a)),
      g: Math.round(top.g * a + base.g * (1 - a)),
      b: Math.round(top.b * a + base.b * (1 - a)),
      a: 1
    };
  }

  function contrastRatio(fg, bg) {
    const l1 = luminance(fg);
    const l2 = luminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function effectiveBackdropInfo(el) {
    const layers = [];
    let cur = el;
    let sourceEl = null;
    for (let i = 0; i < 60 && cur && cur.nodeType === 1; i++) {
      const cs = getComputedStyle(cur);
      if (cs.backgroundImage && cs.backgroundImage !== 'none' && /gradient|url\(/.test(cs.backgroundImage)) {
        return { color: null, el: cur, bgImage: cs.backgroundImage, layers };
      }
      const c = parseColor(cs.backgroundColor);
      if (c) {
        if (!sourceEl) sourceEl = cur;
        layers.push({ c, el: cur });
        if (c.a >= 0.996) break;
      }
      cur = cur.parentElement;
    }
    const refFg = el && el.nodeType === 1 ? parseColor(getComputedStyle(el).color) : null;
    const isDarkScheme = typeof document !== 'undefined' &&
      /dark/.test(getComputedStyle(document.documentElement).colorScheme || '') &&
      refFg && luminance(refFg) > 0.65;
    let acc = isDarkScheme ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) {
      acc = blendOver(layers[i].c, acc, layers[i].c.a);
    }
    return { color: acc, el: sourceEl, bgImage: null, layers };
  }

  function effectiveBackdrop(el) {
    return effectiveBackdropInfo(el).color;
  }

  function wcagBadge(ratio, isLarge = false) {
    if (ratio >= 7) return { label: 'AAA', cls: 'pl-wcag-aaa' };
    if (ratio >= 4.5) return { label: 'AA', cls: 'pl-wcag-aa' };
    if (isLarge && ratio >= 3) return { label: 'AA Large', cls: 'pl-wcag-aa' };
    return { label: 'Fail', cls: 'pl-wcag-fail' };
  }

  function textContrast(el) {
    const cs = getComputedStyle(el);
    const fg = parseColor(cs.color);
    const info = effectiveBackdropInfo(el);
    const bg = info.color;
    if (!fg || !bg) return null;
    // Only apply opacity from el up to (not including/past) the element that paints its own opaque bg,
    // because an ancestor opacity fades BOTH fg and bg together as one composited layer.
    let op = 1;
    let cur = el;
    const stopEl = info.el;
    for (let i = 0; i < 12 && cur && cur.nodeType === 1; i++) {
      if (stopEl && cur === stopEl && stopEl !== el) break;
      op *= parseFloat(getComputedStyle(cur).opacity) || 1;
      if (stopEl && cur === stopEl) break;
      cur = cur.parentElement;
    }
    const blended = blendOver(fg, bg, fg.a * op);
    const ratio = contrastRatio(blended, bg);
    const size = parseFloat(cs.fontSize) || 16;
    const weight = parseInt(cs.fontWeight, 10) || 400;
    const isLarge = size >= 24 || (size >= 18.66 && weight >= 700);
    return { ratio, fg: blended, bg, isLarge, ...wcagBadge(ratio, isLarge) };
  }

  // ── Clipboard Helpers ──────────────────────────────────────────
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(String(text));
      return true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = String(text);
      ta.readOnly = true;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) {}
      ta.remove();
      return ok;
    }
  }

  async function copyHtml(html, plain = ' ') {
    html = String(html);
    try {
      if (navigator.clipboard && typeof ClipboardItem === 'function') {
        // Figma reads the HTML flavour. Do NOT also offer a text/plain placeholder:
        // some paste targets pick text/plain first and end up pasting nothing.
        await navigator.clipboard.write([
          new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }) })
        ]);
        return true;
      }
    } catch (_) {}
    // Fallback needs a real focused selection; without it execCommand('copy') is a no-op.
    const active = document.activeElement;
    const sel = window.getSelection ? window.getSelection() : null;
    const saved = sel ? Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i)) : [];
    let ta = null;
    const onCopy = e => {
      e.clipboardData.setData('text/html', html);
      e.clipboardData.setData('text/plain', plain);
      e.preventDefault();
    };
    try {
      document.addEventListener('copy', onCopy, true);
      ta = document.createElement('textarea');
      ta.value = plain || ' ';
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.documentElement.appendChild(ta);
      ta.select();
      return !!document.execCommand('copy');
    } catch (_) {
      return false;
    } finally {
      document.removeEventListener('copy', onCopy, true);
      if (ta) ta.remove();
      try {
        if (sel) { sel.removeAllRanges(); saved.forEach(r => sel.addRange(r)); }
        if (active && active !== document.body && active.focus) active.focus({ preventScroll: true });
      } catch (_) {}
    }
  }

  // ── Pure-JS IEEE 802.3 CRC32 & STORE ZIP Writer ────────────────
  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32Bytes(bytes, prev = 0xffffffff) {
    let c = prev;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return c;
  }

  async function crc32Blob(blob) {
    let c = 0xffffffff;
    const chunk = 4 * 1024 * 1024;
    for (let off = 0; off < blob.size; off += chunk) {
      const buf = new Uint8Array(await blob.slice(off, off + chunk).arrayBuffer());
      c = crc32Bytes(buf, c);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function dosTimeDate(date = new Date()) {
    const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((date.getSeconds() >> 1) & 31);
    const dt = (((date.getFullYear() - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
    return { time, dt };
  }

  async function buildZip(files) {
    // files: Array<{ name: string, blob: Blob }>
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    const { time, dt } = dosTimeDate();

    for (const f of files) {
      const nameBytes = enc.encode(f.name);
      const blob = f.blob instanceof Blob ? f.blob : new Blob([f.blob]);
      const crc = await crc32Blob(blob);
      const size = blob.size;

      const lfh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true);      // STORE
      lv.setUint16(10, time, true);
      lv.setUint16(12, dt, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lfh.set(nameBytes, 30);

      parts.push(lfh, blob);

      const cdh = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, time, true);
      cv.setUint16(14, dt, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cdh.set(nameBytes, 46);
      central.push(cdh);

      offset += lfh.length + size;
    }

    const cdStart = offset;
    let cdSize = 0;
    for (const c of central) { parts.push(c); cdSize += c.length; }

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdStart, true);
    parts.push(eocd);

    return new Blob(parts, { type: 'application/zip' });
  }

  // ── Offscreen Chunked File Saver ───────────────────────────────
  function bytesToBase64(bytes) {
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  async function saveBlob(blob, filename) {
    const ready = await sendMsg({ type: 'PL_SAVER_READY' });
    if (ready && ready.ok) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const partSize = 6 * 1024 * 1024;
      const count = Math.max(1, Math.ceil(blob.size / partSize));
      let ok = true;
      for (let i = 0; i < count; i++) {
        const buf = new Uint8Array(await blob.slice(i * partSize, (i + 1) * partSize).arrayBuffer());
        const res = await sendMsg({
          type: 'PL_SAVE_PART',
          id,
          index: i,
          count,
          name: filename,
          mime: blob.type || 'application/octet-stream',
          b64: bytesToBase64(buf)
        });
        if (!res || !res.ok) { ok = false; break; }
      }
      if (ok) return true;
    }
    // Fallback anchor download
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }

  // ── Median Cut Image Palette Quantizer ─────────────────────────
  function extractPalette(imageData, want = 10) {
    const data = imageData.data;
    const bins = new Map();
    let totalOpaque = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let bin = bins.get(key);
      if (!bin) {
        bin = { r: 0, g: 0, b: 0, n: 0, rq: r >> 3, gq: g >> 3, bq: b >> 3 };
        bins.set(key, bin);
      }
      bin.r += r; bin.g += g; bin.b += b; bin.n++;
      totalOpaque++;
    }
    if (!totalOpaque) return [];

    function makeBox(items) {
      let r0 = 31, r1 = 0, g0 = 31, g1 = 0, b0 = 31, b1 = 0, n = 0;
      for (const it of items) {
        if (it.rq < r0) r0 = it.rq; if (it.rq > r1) r1 = it.rq;
        if (it.gq < g0) g0 = it.gq; if (it.gq > g1) g1 = it.gq;
        if (it.bq < b0) b0 = it.bq; if (it.bq > b1) b1 = it.bq;
        n += it.n;
      }
      const vol = (r1 - r0 + 1) * (g1 - g0 + 1) * (b1 - b0 + 1);
      return { items, r0, r1, g0, g1, b0, b1, n, vol };
    }

    const boxes = [makeBox([...bins.values()])];
    while (boxes.length < want) {
      const prioritizePop = boxes.length < want * 0.6;
      let bestIdx = -1;
      let bestScore = -1;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].items.length < 2) continue;
        const sc = prioritizePop ? boxes[i].n : boxes[i].n * boxes[i].vol;
        if (sc > bestScore) { bestScore = sc; bestIdx = i; }
      }
      if (bestIdx < 0) break;
      const box = boxes.splice(bestIdx, 1)[0];
      const dr = box.r1 - box.r0;
      const dg = box.g1 - box.g0;
      const db = box.b1 - box.b0;
      const ch = dr >= dg && dr >= db ? 'rq' : dg >= db ? 'gq' : 'bq';
      box.items.sort((a, b) => a[ch] - b[ch]);
      let acc = 0;
      let split = 0;
      for (let i = 0; i < box.items.length - 1; i++) {
        acc += box.items[i].n;
        split = i;
        if (acc >= box.n / 2) break;
      }
      boxes.push(makeBox(box.items.slice(0, split + 1)), makeBox(box.items.slice(split + 1)));
    }

    const dist = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
    let rawColors = boxes.map(box => {
      let peak = box.items[0];
      for (const it of box.items) if (it.n > peak.n) peak = it;
      const pc = { r: peak.r / peak.n, g: peak.g / peak.n, b: peak.b / peak.n };
      let r = 0, g = 0, b = 0, n = 0;
      for (const it of box.items) {
        const ic = { r: it.r / it.n, g: it.g / it.n, b: it.b / it.n };
        if (dist(pc, ic) <= 20) { r += it.r; g += it.g; b += it.b; n += it.n; }
      }
      return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), a: 1, n: box.n };
    }).sort((a, b) => b.n - a.n);

    // Merge close colors
    const merged = [];
    for (const c of rawColors) {
      const hit = merged.find(m => dist(m, c) < 22);
      if (hit) {
        const tot = hit.n + c.n;
        hit.r = Math.round((hit.r * hit.n + c.r * c.n) / tot);
        hit.g = Math.round((hit.g * hit.n + c.g * c.n) / tot);
        hit.b = Math.round((hit.b * hit.n + c.b * c.n) / tot);
        hit.n = tot;
      } else {
        merged.push({ ...c });
      }
    }
    merged.sort((a, b) => b.n - a.n);

    // Anti-aliasing blend pruning for low-share colors lying on segment between two stronger colors
    const pointSegDist = (p, a, b) => {
      const abx = b.r - a.r, aby = b.g - a.g, abz = b.b - a.b;
      const lenSq = abx * abx + aby * aby + abz * abz;
      if (lenSq < 1) return dist(p, a);
      const t = clamp(((p.r - a.r) * abx + (p.g - a.g) * aby + (p.b - a.b) * abz) / lenSq, 0, 1);
      return Math.hypot(p.r - (a.r + t * abx), p.g - (a.g + t * aby), p.b - (a.b + t * abz));
    };
    const pruned = [];
    for (let i = 0; i < merged.length; i++) {
      const c = merged[i];
      const share = c.n / totalOpaque;
      if (share < 0.06 && pruned.length >= 2) {
        let blended = false;
        for (let a = 0; a < pruned.length && !blended; a++) {
          for (let b = a + 1; b < pruned.length; b++) {
            if (pointSegDist(c, pruned[a], pruned[b]) < 22) { blended = true; break; }
          }
        }
        if (blended) continue;
      }
      pruned.push(c);
    }

    return pruned
      .filter((c, i) => i < 2 || c.n / totalOpaque >= 0.01)
      .slice(0, want)
      .map(c => {
        const share = c.n / totalOpaque;
        const hex = toHex(c, false);
        const ink = luminance(c) > 0.4 ? '#0b0d12' : '#ffffff';
        return { ...c, hex, share, pct: share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`, ink };
      });
  }

  // ── Streaming PNG Encoder (native CompressionStream deflate) ───
  function pngChunk(type, data) {
    const typeBytes = new Uint8Array([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)]);
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    out.set(typeBytes, 4);
    out.set(data, 8);
    let c = crc32Bytes(typeBytes, 0xffffffff);
    c = crc32Bytes(data, c);
    dv.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0, false);
    return out;
  }

  async function encodeCanvasPng(canvas) {
    if (typeof CompressionStream === 'undefined') {
      return await new Promise(r => canvas.toBlob(r, 'image/png'));
    }
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const stride = w * 4;
    const bandRows = Math.max(16, Math.min(h, Math.floor((8 * 1024 * 1024) / Math.max(1, stride))));
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter();
    const idatPromise = new Response(cs.readable).arrayBuffer();
    let prev = new Uint8Array(stride);

    for (let y = 0; y < h; y += bandRows) {
      const rows = Math.min(bandRows, h - y);
      const rgba = ctx.getImageData(0, y, w, rows).data;
      const filtered = new Uint8Array(rows * (stride + 1));
      for (let r = 0; r < rows; r++) {
        const srcOff = r * stride;
        const dstOff = r * (stride + 1);
        filtered[dstOff] = 2; // Up filter
        for (let x = 0; x < stride; x++) {
          filtered[dstOff + 1 + x] = (rgba[srcOff + x] - prev[x]) & 0xff;
        }
        prev = rgba.subarray(srcOff, srcOff + stride);
      }
      await writer.write(filtered);
    }
    await writer.close();
    const zbytes = new Uint8Array(await idatPromise);

    const ihdr = new Uint8Array(13);
    const iv = new DataView(ihdr.buffer);
    iv.setUint32(0, w, false);
    iv.setUint32(4, h, false);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    return new Blob([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zbytes), pngChunk('IEND', new Uint8Array(0))], { type: 'image/png' });
  }

  // ── Seam Row Matcher (for full-page screenshot stitching) ──────
  // Searches candidate overlap heights cand in [minOv..ov] comparing the bottom
  // `cand` rows of prevCanvas against the top `cand` rows of nextCanvas.
  function findSeamRow(prevCanvas, nextCanvas, maxOverlapPx, expectedOverlapPx = null) {
    const w = Math.min(prevCanvas.width, nextCanvas.width);
    const ov = Math.max(8, Math.min(maxOverlapPx, prevCanvas.height, nextCanvas.height));
    const sampleW = Math.min(200, w);
    const stepX = Math.max(1, Math.floor(w / sampleW));
    const pCtx = prevCanvas.getContext('2d', { willReadFrequently: true });
    const nCtx = nextCanvas.getContext('2d', { willReadFrequently: true });
    const pData = pCtx.getImageData(0, prevCanvas.height - ov, w, ov).data;
    const nData = nCtx.getImageData(0, 0, w, ov).data;

    const minOv = Math.max(4, expectedOverlapPx ? Math.floor(expectedOverlapPx * 0.5) : 4);
    let bestCand = expectedOverlapPx != null ? clamp(expectedOverlapPx, minOv, ov) : Math.floor(ov / 2);
    let bestScore = Infinity;

    for (let cand = minOv; cand <= ov; cand++) {
      const stripRows = Math.min(cand, 16);
      const stepY = Math.max(1, Math.floor(cand / stripRows));
      let sum = 0;
      let cnt = 0;
      for (let k = 0; k < cand; k += stepY) {
        const pBase = (ov - cand + k) * w * 4;
        const nBase = k * w * 4;
        for (let x = 0; x < w; x += stepX) {
          const pi = pBase + x * 4;
          const ni = nBase + x * 4;
          sum += Math.abs(pData[pi] - nData[ni]) + Math.abs(pData[pi + 1] - nData[ni + 1]) + Math.abs(pData[pi + 2] - nData[ni + 2]);
          cnt++;
        }
      }
      const avg = cnt ? sum / (cnt * 3) : 255;
      if (avg < bestScore - 1e-6 || (Math.abs(avg - bestScore) <= 1e-6 && expectedOverlapPx != null && Math.abs(cand - expectedOverlapPx) < Math.abs(bestCand - expectedOverlapPx))) {
        bestScore = avg;
        bestCand = cand;
      }
    }
    return { offset: bestCand, score: bestScore };
  }

  function realFileName(url, fallback = 'asset') {
    try {
      const u = new URL(url, location.href);
      const inner = u.searchParams.get('url');
      const path = inner ? new URL(inner, location.href).pathname : u.pathname;
      const base = decodeURIComponent(path.split('/').pop() || '');
      if (/\.[a-z0-9]{2,5}$/i.test(base)) return base.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_');
    } catch (_) {}
    return fallback;
  }

  function paletteToCode(colors, format = 'css') {
    const entries = colors.map((c, i) => ({ name: `color-${i + 1}`, hex: typeof c === 'string' ? c : c.hex }));
    if (format === 'tailwind4') {
      return `@theme {\n${entries.map(e => `  --color-${e.name}: ${e.hex};`).join('\n')}\n}`;
    }
    if (format === 'tailwind3') {
      return `colors: {\n${entries.map(e => `  '${e.name}': '${e.hex}',`).join('\n')}\n}`;
    }
    if (format === 'json') {
      const obj = { color: {} };
      entries.forEach(e => { obj.color[e.name] = { $value: e.hex, $type: 'color' }; });
      return JSON.stringify(obj, null, 2);
    }
    if (format === 'figma') {
      const w = entries.length * 136 - 16;
      const rects = entries.map((e, i) =>
        `  <rect x="${i * 136}" y="0" width="120" height="120" rx="16" fill="${e.hex}"/>`
      ).join('\n');
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="120" viewBox="0 0 ${w} 120">\n${rects}\n</svg>`;
    }
    return `:root {\n${entries.map(e => `  --${e.name}: ${e.hex};`).join('\n')}\n}`;
  }

  // ── Hue/Shade Color Naming ─────────────────────────────────────
  const HUE_NAMES = [
    [15, 'red'], [35, 'orange'], [48, 'amber'], [65, 'yellow'], [100, 'lime'],
    [150, 'green'], [172, 'teal'], [195, 'cyan'], [215, 'sky'], [242, 'blue'],
    [262, 'indigo'], [284, 'violet'], [308, 'purple'], [336, 'pink'], [355, 'rose'], [361, 'red']
  ];
  const SHADE_STOPS = [[97,50],[93,100],[86,200],[76,300],[64,400],[52,500],[42,600],[34,700],[26,800],[18,900],[10,950]];

  function colorName(c) {
    const { h, s, l } = rgbToHsl(c);
    if (l >= 97 && s <= 15) return 'white';
    if (l <= 5 && s <= 15) return 'black';
    let fam = 'gray';
    if (s >= 12) {
      fam = (HUE_NAMES.find(([lim]) => h < lim) || [361, 'red'])[1];
    }
    let best = SHADE_STOPS[0][1];
    let bestD = 999;
    for (const [tl, sh] of SHADE_STOPS) {
      const d = Math.abs(l - tl);
      if (d < bestD) { bestD = d; best = sh; }
    }
    return `${fam}-${best}`;
  }

  // Distances between rectangle edges, in the coordinate system of the inputs.
  function measureRectGaps(a, b) {
    const segments = [];
    const add = (x1, y1, x2, y2) => {
      const distance = Math.abs(x2 - x1) + Math.abs(y2 - y1);
      if (distance > 0.1) segments.push({ x1, y1, x2, y2, distance });
    };
    const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    if (overlapX < 0) {
      const y = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
      add(a.right < b.left ? a.right : b.right, y, a.right < b.left ? b.left : a.left, y);
    }
    if (overlapY < 0) {
      const x = (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
      add(x, a.bottom < b.top ? a.bottom : b.bottom, x, a.bottom < b.top ? b.top : a.top);
    }
    if (overlapX >= 0 && overlapY >= 0) {
      const [outer, inner] = (a.right - a.left) * (a.bottom - a.top) >= (b.right - b.left) * (b.bottom - b.top) ? [a, b] : [b, a];
      if (inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom) {
        const x = (inner.left + inner.right) / 2, y = (inner.top + inner.bottom) / 2;
        add(outer.left, y, inner.left, y); add(inner.right, y, outer.right, y);
        add(x, outer.top, x, inner.top); add(x, inner.bottom, x, outer.bottom);
      }
    }
    return segments;
  }

  function cssImageUrls(value) {
    const urls = [];
    const re = /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi;
    for (const m of String(value || '').matchAll(re)) {
      const url = (m[1] ?? m[2] ?? m[3]).trim().replace(/\\(["'()\\])/g, '$1');
      if (url) urls.push(url);
    }
    return urls;
  }

  function collectPageAssets(root = document) {
    const assets = [], seen = new Set();
    const add = (url, type, extra = {}) => {
      if (!url || seen.has(url) || assets.length >= 300) return;
      seen.add(url);
      assets.push({ url, type, ...extra });
    };
    for (const el of root.querySelectorAll('img,svg,video')) {
      if (isOwnUi(el)) continue;
      if (el.tagName.toLowerCase() === 'img') {
        const hidden = !el.getClientRects().length || el.offsetWidth === 0;
        if (!hidden || Math.max(el.naturalWidth || 0, el.width || 0) >= 80) add(el.currentSrc || el.src, 'IMG', { hidden });
      } else if (el.tagName.toLowerCase() === 'svg' && !el.parentElement?.closest('svg')) {
        const raw = new XMLSerializer().serializeToString(el);
        add(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(raw)}`, 'SVG', { raw, name: `vector-${assets.length + 1}.svg` });
      } else if (el.tagName.toLowerCase() === 'video') {
        const url = el.currentSrc || el.src || el.querySelector('source')?.src;
        if (url && !url.startsWith('blob:')) add(url, 'VIDEO', { poster: el.poster || '', name: realFileName(url, `video-${assets.length + 1}.mp4`) });
      }
    }
    const elements = root.querySelectorAll('*');
    for (let i = 0; i < Math.min(elements.length, 12000) && assets.length < 300; i++) {
      const el = elements[i];
      if (isOwnUi(el)) continue;
      for (const url of cssImageUrls(getComputedStyle(el).backgroundImage)) add(url, 'BACKGROUND');
    }
    return assets;
  }

  // CSS does not expose the exact font used for each glyph. Compare canvas
  // metrics with generic fallbacks to estimate which family is available.
  const fontAvailability = new Map();
  function estimateFontFamily(css, text = 'BESbswy 0123456789') {
    const families = String(css.fontFamily || '').match(/"[^"]*"|'[^']*'|[^,]+/g) || [];
    const generic = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong)$/i;
    const sample = (String(text).trim() + ' BESbswy 0123456789').slice(0, 64);
    const ctx = document.createElement('canvas').getContext('2d');
    for (const raw of families) {
      const name = raw.trim().replace(/^['"]|['"]$/g, '');
      if (!name) continue;
      if (generic.test(name)) return name;
      const key = [name, css.fontStyle, css.fontWeight, sample].join('|');
      if (!fontAvailability.has(key)) {
        const width = family => { ctx.font = `${css.fontStyle || 'normal'} ${css.fontWeight || 400} 72px ${family}`; return ctx.measureText(sample).width; };
        const quoted = JSON.stringify(name);
        const available = ['monospace', 'serif', 'sans-serif'].some(fallback => Math.abs(width(`${quoted},${fallback}`) - width(fallback)) > 0.1);
        fontAvailability.set(key, available);
      }
      if (fontAvailability.get(key)) return name;
    }
    return families[0]?.trim().replace(/^['"]|['"]$/g, '') || 'sans-serif';
  }

  function formatUnit(px, unit = 'px', rootPx = 16, basePx = 0) {
    const v = Number(px) || 0;
    if (unit === 'rem') return `${+(v / Math.max(1, rootPx || 16)).toFixed(3)}rem`;
    if (unit === '%' && basePx > 0) return `${+(v / basePx * 100).toFixed(1)}%`;
    return `${Math.round(v)}px`;
  }

  function isOffGrid(px, step = 4) {
    const v = Math.abs(Math.round(Number(px) || 0));
    if (v <= 1) return false;
    return v % step !== 0;
  }

  const SYSTEM_FONT_NAMES = new Set(['-apple-system', 'blinkmacsystemfont', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded']);
  const GENERIC_FONT_NAMES = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'math', 'emoji', 'fangsong']);

  function detectWebFontSource(name, doc = document) {
    const low = String(name || '').toLowerCase();
    try {
      for (const ln of doc.querySelectorAll('link[rel="stylesheet"][href]')) {
        const href = String(ln.href || '');
        if (/fonts\.(googleapis|bunny)\.(com|net)/i.test(href)) {
          const dec = decodeURIComponent(href).toLowerCase().replace(/\+/g, ' ');
          if (dec.includes(low)) return /bunny/i.test(href) ? 'Bunny Fonts' : 'Google Fonts';
        }
      }
      if (/^__.+_[a-f0-9]{5,}$/i.test(name)) return 'next/font';
      if (doc.querySelector('link[href*="use.typekit.net"], script[src*="use.typekit.net"]')) return 'Adobe Fonts';
    } catch (_) {}
    return 'Web font';
  }

  function cleanFontLabel(name) {
    const m = String(name || '').match(/^__(.+?)(?:_Fallback)?_[a-f0-9]{5,}$/i);
    return (m ? m[1].replace(/_/g, ' ') : String(name || '')).replace(/^['"]|['"]$/g, '').trim();
  }

  function resolveFontStack(el) {
    if (!el || el.nodeType !== 1) return { family: 'sans-serif', source: 'Browser default', usedIndex: -1, stack: [] };
    const cs = getComputedStyle(el);
    const rawList = (String(cs.fontFamily || '').match(/"[^"]*"|'[^']*'|[^,]+/g) || []).map(s => s.trim().replace(/^['"]+|['"]+$/g, '').trim()).filter(Boolean);
    const loadedSet = new Set();
    try {
      if (el.ownerDocument && el.ownerDocument.fonts) {
        for (const ff of el.ownerDocument.fonts) {
          if (ff.status === 'loaded') loadedSet.add(String(ff.family || '').replace(/^['"]|['"]$/g, '').trim().toLowerCase());
        }
      }
    } catch (_) {}
    const usedName = estimateFontFamily(cs, (el.innerText || el.textContent || '').trim().slice(0, 24) || 'Hamburgefonstiv');
    const usedLow = usedName.toLowerCase();
    let usedIndex = rawList.findIndex(n => n.toLowerCase() === usedLow);
    if (usedIndex < 0 && loadedSet.size) usedIndex = rawList.findIndex(n => loadedSet.has(n.toLowerCase()));
    if (usedIndex < 0 && rawList.length) usedIndex = 0;

    const stack = rawList.map((raw, i) => {
      const clean = cleanFontLabel(raw);
      return { name: clean, raw, state: i < usedIndex ? 'missing' : (i === usedIndex ? 'used' : 'fallback') };
    });
    const activeRaw = rawList[usedIndex] || usedName;
    const activeLow = activeRaw.toLowerCase();
    let source = 'Installed font';
    if (SYSTEM_FONT_NAMES.has(activeLow)) source = 'System UI';
    else if (GENERIC_FONT_NAMES.has(activeLow)) source = 'Generic fallback';
    else if (loadedSet.has(activeLow) || /^__.+_[a-f0-9]{5,}$/i.test(activeRaw)) source = detectWebFontSource(activeRaw, el.ownerDocument || document);
    return { family: cleanFontLabel(activeRaw) || usedName, source, usedIndex, stack };
  }

  window.PLUtils = {
    cssImageUrls, collectPageAssets, estimateFontFamily, resolveFontStack, formatUnit, isOffGrid,
    measureRectGaps,
    sendMsg, escHtml, escAttr, round1, clamp, sleep,
    isOwnUi, isTypingTarget, keyIs, selectorOf, deepElementsFromPoint,
    parseColor, toHex, rgbToHsl, formatColor, luminance, blendOver,
    contrastRatio, effectiveBackdrop, effectiveBackdropInfo, wcagBadge, textContrast, colorName,
    copyText, copyHtml, buildZip, saveBlob, crc32Blob, encodeCanvasPng, findSeamRow, realFileName,
    extractPalette, paletteToCode
  };
})();
