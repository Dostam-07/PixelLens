(() => {
  'use strict';
  if (window.PLFigma && window.PLFigma.version === 4) return;

  const U = window.PLUtils;
  const MAX_NODES = 15000;
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'BASE', 'TITLE', 'HEAD',
    'SOURCE', 'TRACK', 'PARAM', 'DATALIST', 'OPTION', 'OPTGROUP'
  ]);
  const INLINE_TAGS = new Set(['SPAN', 'STRONG', 'B', 'EM', 'I', 'MARK', 'SMALL', 'CODE', 'A', 'BR', 'ABBR', 'TIME', 'SUB', 'SUP']);
  const FONT_ALIAS = {
    'sf pro': 'Inter', 'sf pro display': 'Inter', 'sf pro text': 'Inter', '-apple-system': 'Inter',
    'blinkmacsystemfont': 'Inter', 'segoe ui': 'Inter', 'system-ui': 'Inter', 'ui-sans-serif': 'Inter',
    'helvetica neue': 'Inter', 'helvetica': 'Arimo', 'arial': 'Arimo', 'liberation sans': 'Arimo',
    'times new roman': 'Tinos', 'times': 'Tinos', 'georgia': 'Gelasio', 'ui-serif': 'Lora',
    'cambria': 'Caladea', 'calibri': 'Carlito', 'verdana': 'Open Sans', 'tahoma': 'Roboto',
    'trebuchet ms': 'Cabin', 'palatino': 'EB Garamond', 'garamond': 'EB Garamond',
    'courier new': 'Cousine', 'courier': 'Cousine', 'menlo': 'JetBrains Mono',
    'sf mono': 'JetBrains Mono', 'ui-monospace': 'JetBrains Mono', 'consolas': 'Roboto Mono', 'monaco': 'Roboto Mono',
    'geist': 'Inter', 'geist sans': 'Inter', 'geist mono': 'JetBrains Mono',
    'inter variable': 'Inter', 'inter var': 'Inter',
    'sans-serif': 'Inter', 'serif': 'Lora', 'monospace': 'Roboto Mono',
    'cursive': 'Caveat', 'fantasy': 'Oswald', 'ui-rounded': 'Nunito',
    'apple arabic': 'Noto Sans Arabic', 'geeza pro': 'Noto Sans Arabic', 'noto naskh arabic': 'Noto Sans Arabic',
    'arial hebrew': 'Noto Sans Hebrew', 'sf hebrew': 'Noto Sans Hebrew',
    'thonburi': 'Noto Sans Thai', 'kohinoor devanagari': 'Noto Sans Devanagari',
    'hiragino sans': 'Noto Sans JP', 'yu gothic': 'Noto Sans JP', 'apple sd gothic neo': 'Noto Sans KR',
    'pingfang sc': 'Noto Sans SC', 'microsoft yahei': 'Noto Sans SC'
  };
  const SCRIPT_FALLBACKS = [
    [/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/, 'Noto Sans Arabic', true],
    [/[\u0590-\u05FF]/, 'Noto Sans Hebrew', true],
    [/[\u0E00-\u0E7F]/, 'Noto Sans Thai', false],
    [/[\u0900-\u097F]/, 'Noto Sans Devanagari', false],
    [/[\u3040-\u30FF]/, 'Noto Sans JP', false],
    [/[\uAC00-\uD7AF]/, 'Noto Sans KR', false],
    [/[\u4E00-\u9FFF]/, 'Noto Sans SC', false]
  ];

  function mapFont(rawStack, sampleText = '') {
    const first = String(rawStack || 'Inter').split(',')[0].replace(/['"]/g, '').trim();
    const clean = first.replace(/^__(.+?)(?:_Fallback)?_[0-9a-f]{4,12}$/i, '$1').replace(/_/g, ' ').trim();
    const low = clean.toLowerCase();
    const aliased = FONT_ALIAS[low] || clean || 'Inter';
    if (sampleText && (aliased === 'Inter' || aliased === 'Arimo' || aliased === 'sans-serif')) {
      for (const [re, fallback] of SCRIPT_FALLBACKS) {
        if (re.test(sampleText)) return fallback;
      }
    }
    return aliased;
  }

  // Inspect document.fonts once per capture so variable/web font weights clamp to real loaded cuts
  // (e.g. Comfortaa only ships 300..700 — emitting 800 makes Figma fall back to a wrong font/weight!).
  function buildLoadedFontMap() {
    const map = new Map();
    try {
      if (!document.fonts) return map;
      for (const ff of document.fonts) {
        if (ff.status !== 'loaded') continue;
        const fam = String(ff.family || '').replace(/['"]/g, '').trim();
        if (!fam) continue;
        const low = fam.toLowerCase();
        const parts = String(ff.weight || '400').trim().split(/\s+/).map(p => {
          if (p === 'normal') return 400;
          if (p === 'bold') return 700;
          return parseInt(p, 10) || 400;
        });
        const lo = Math.min(...parts), hi = Math.max(...parts);
        const cur = map.get(low) || { family: fam, min: lo, max: hi, hasItalic: false };
        cur.min = Math.min(cur.min, lo);
        cur.max = Math.max(cur.max, hi);
        if (/italic|oblique/i.test(String(ff.style || ''))) cur.hasItalic = true;
        map.set(low, cur);
      }
    } catch (_) {}
    return map;
  }

  function resolveFontSpec(nodeCs, rawText, loadedFonts) {
    const estimated = U.estimateFontFamily ? U.estimateFontFamily(nodeCs, rawText) : '';
    const stackFirst = String(nodeCs.fontFamily || 'Inter').split(',')[0].replace(/['"]/g, '').trim();
    const cleanedFirst = stackFirst.replace(/^__(.+?)(?:_Fallback)?_[0-9a-f]{4,12}$/i, '$1').replace(/_/g, ' ').trim();
    const pickRaw = (estimated && !FONT_ALIAS[cleanedFirst.toLowerCase()] && !(loadedFonts && loadedFonts.has(cleanedFirst.toLowerCase())))
      ? estimated
      : nodeCs.fontFamily;
    let family = mapFont(pickRaw, rawText);
    const snapped = Math.min(900, Math.max(100, Math.round((parseInt(nodeCs.fontWeight, 10) || 400) / 100) * 100));
    let weight = snapped;
    const hit = loadedFonts && loadedFonts.get(family.toLowerCase());
    if (hit) {
      family = hit.family;
      weight = Math.min(hit.max, Math.max(hit.min, snapped));
    }
    const italic = /italic|oblique/i.test(String(nodeCs.fontStyle || ''));
    return { family, weight, italic };
  }

  function applyTextTransform(txt, transform) {
    if (!txt) return '';
    if (transform === 'uppercase') return txt.toUpperCase();
    if (transform === 'lowercase') return txt.toLowerCase();
    if (transform === 'capitalize') return txt.replace(/\b([a-z\u00C0-\u024F])/g, (_, ch) => ch.toUpperCase());
    return txt;
  }

  // Resolve computed border-radius corners to pixels. Percentage radii like
  // border-radius:50% (circles) arrive as raw floats that Figma clamps to
  // rounded rectangles; convert them against the element's own box.
  function resolveCornerRadii(cs, w, h) {
    const px = (val, span) => {
      const v = String(val || '').trim().split(/\s+/)[0] || '';
      if (!v) return 0;
      if (v.endsWith('%')) return (parseFloat(v) / 100) * span;
      return parseFloat(v) || 0;
    };
    const span = Math.min(w, h);
    return [
      px(cs.borderTopLeftRadius, span),
      px(cs.borderTopRightRadius, span),
      px(cs.borderBottomRightRadius, span),
      px(cs.borderBottomLeftRadius, span)
    ];
  }

  // Clean-room live canvas font metric matcher: compares rendered width of actual font vs mapped Figma font
  // Adjusts letterSpacing (Latin, clamped ±5%) or fontSize scale (Arabic/cursive, [0.90, 1.04]) without breaking joins
  const fontMetricCache = new Map();
  function measureFontAdjustment(rawStack, mappedFont, fontSize, weight, sampleText) {
    const isArabic = /[\u0600-\u06FF]/.test(sampleText || '');
    const key = `${rawStack}|${mappedFont}|${weight}|${isArabic ? 'ar' : 'lt'}`;
    if (fontMetricCache.has(key)) return fontMetricCache.get(key);
    let adj = { letterSpacingDelta: 0, fontSizeScale: 1 };
    if (typeof document === 'undefined' || !mappedFont || String(rawStack || '').toLowerCase().includes(mappedFont.toLowerCase())) {
      fontMetricCache.set(key, adj);
      return adj;
    }
    try {
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d');
      const probe = isArabic ? 'مرحبا بكم في عالم التصميم' : 'Hamburgefonstiv 0123456789';
      ctx.font = `${weight || 400} 100px ${rawStack}`;
      const wSrc = ctx.measureText(probe).width;
      ctx.font = `${weight || 400} 100px "${mappedFont}", sans-serif`;
      const wDst = ctx.measureText(probe).width;
      if (wSrc > 10 && wDst > 10) {
        const ratio = wSrc / wDst;
        if (isArabic) {
          adj = { letterSpacingDelta: 0, fontSizeScale: U.clamp(ratio, 0.90, 1.04) };
        } else {
          const perChar = ((wSrc - wDst) / probe.length) * ((fontSize || 16) / 100);
          const cap = (fontSize || 16) * 0.05;
          adj = { letterSpacingDelta: U.round1(U.clamp(perChar, -cap, cap)), fontSizeScale: 1 };
        }
      }
    } catch (_) {}
    fontMetricCache.set(key, adj);
    return adj;
  }

  // Straight-alpha recovery math for dual-backdrop (white + black) screenshot pairs
  function recoverAlphaFromBlackWhite(whiteRgba, blackRgba) {
    const n = Math.min(whiteRgba.length, blackRgba.length);
    const out = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i += 4) {
      const dr = whiteRgba[i] - blackRgba[i];
      const dg = whiteRgba[i + 1] - blackRgba[i + 1];
      const db = whiteRgba[i + 2] - blackRgba[i + 2];
      const a = U.clamp(1 - (dr + dg + db) / (3 * 255), 0, 1);
      if (a <= 0.004) {
        out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
      } else {
        out[i] = Math.round(U.clamp(blackRgba[i] / a, 0, 255));
        out[i + 1] = Math.round(U.clamp(blackRgba[i + 1] / a, 0, 255));
        out[i + 2] = Math.round(U.clamp(blackRgba[i + 2] / a, 0, 255));
        out[i + 3] = Math.round(a * 255);
      }
    }
    return out;
  }

  // Baseline from real font metrics + CSS half-leading (replaces the old 0.85em guess)
  const baselineCache = new Map();
  function textBaselineOffset(cs, fontSize, weight, family) {
    const size = Math.max(1, Number(fontSize) || 16);
    const key = `${family}|${weight}|${size}|${cs && cs.lineHeight}`;
    if (baselineCache.has(key)) return baselineCache.get(key);
    let offset = size * 0.85;
    try {
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d');
      ctx.font = `${weight || 400} ${size}px ${family || 'sans-serif'}`;
      const m = ctx.measureText('Hxg');
      const ascent = m.fontBoundingBoxAscent || m.actualBoundingBoxAscent || size * 0.8;
      const descent = m.fontBoundingBoxDescent || m.actualBoundingBoxDescent || size * 0.2;
      const lh = cs && cs.lineHeight && cs.lineHeight !== 'normal'
        ? (parseFloat(cs.lineHeight) || size * 1.2)
        : size * 1.2;
      offset = ascent + Math.max(0, (lh - (ascent + descent)) / 2);
    } catch (_) {}
    baselineCache.set(key, offset);
    return offset;
  }

  // Range rectangles describe the font box, while Figma positions a text layer
  // from its line box. Keep these two coordinate systems separate.
  const rangeMetricCache = new Map();
  function rangeTextMetrics(cs) {
    const size = Math.max(1, parseFloat(cs.fontSize) || 16);
    const key = [cs.fontStyle, cs.fontWeight, size, cs.fontFamily, cs.lineHeight].join('|');
    if (rangeMetricCache.has(key)) return rangeMetricCache.get(key);
    let ascent = size * 0.8, descent = size * 0.2;
    try {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = `${cs.fontStyle || 'normal'} ${cs.fontWeight || 400} ${size}px ${cs.fontFamily || 'sans-serif'}`;
      const m = ctx.measureText('Hxg');
      ascent = m.fontBoundingBoxAscent || m.actualBoundingBoxAscent || ascent;
      descent = m.fontBoundingBoxDescent || m.actualBoundingBoxDescent || descent;
    } catch (_) {}
    const lineHeight = cs.lineHeight === 'normal' ? ascent + descent : (parseFloat(cs.lineHeight) || ascent + descent);
    const result = { ascent, descent, lineHeight, halfLeading: (lineHeight - ascent - descent) / 2 };
    rangeMetricCache.set(key, result);
    return result;
  }

  // Merge matching scanlines into rectangles for portable Figma clipboard shapes.
  function textShapeRectangles(ctx, width, height, scale) {
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const filled = (x, y) => x < width && pixels[(y * width + x) * 4 + 3] >= 112;
    const rects = []; let active = new Map();
    for (let y = 0; y < height; y++) {
      const next = new Map();
      for (let x = 0; x < width;) {
        if (!filled(x, y)) { x++; continue; }
        const start = x;
        while (filled(x, y)) x++;
        const key = `${start},${x}`, rect = active.get(key) || { x: start / scale, y: y / scale, w: (x - start) / scale, h: 0 };
        rect.h += 1 / scale; next.set(key, rect);
        if (!active.has(key)) rects.push(rect);
      }
      active = next;
    }
    return rects;
  }

  // Export the browser's actual visual lines. A range covering an element can
  // include inline element boxes and multiple baselines, so measure text nodes
  // individually. Absolute line layers prevent Figma from rewrapping them.
  function visualTextLines(node, originX, originY, clipRect = null, shapeBudget = null, loadedFonts = null) {
    const raw = node.textContent || '';
    if (!raw.trim() || !node.parentElement) return [];
    const cs = getComputedStyle(node.parentElement);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) <= 0.01) return [];
    const metrics = rangeTextMetrics(cs);
    const size = parseFloat(cs.fontSize) || 16;
    const color = U.parseColor(cs.color) || { r: 17, g: 24, b: 39, a: 1 };
    let decoration = cs.textDecorationLine;
    for (let el = node.parentElement; (!decoration || decoration === 'none') && el && el.parentElement; el = el.parentElement) {
      decoration = getComputedStyle(el.parentElement).textDecorationLine;
    }
    const range = document.createRange();
    const lines = [];
    const add = (start, end, rect) => {
      if (!rect || rect.width <= 0.1 || rect.height <= 0.1) return;
      if (clipRect && (rect.right <= clipRect.left || rect.left >= clipRect.right ||
        rect.bottom <= clipRect.top || rect.top >= clipRect.bottom)) return;
      const source = raw.slice(start, end);
      const whitespace = !source.trim();
      let line = lines.find(l => Math.abs(l.top - rect.top) < 1);
      if (!line) {
        if (whitespace) return;
        line = { top: rect.top, left: rect.left, right: rect.right, text: '' };
        lines.push(line);
      }
      const text = /^(pre|pre-wrap|break-spaces)$/.test(cs.whiteSpace)
        ? source.replace(/\t/g, '    ').replace(/[\r\n]/g, '') : source.replace(/\s+/g, ' ');
      line.text += text;
      if (!whitespace) {
        line.left = Math.min(line.left, rect.left);
        line.right = Math.max(line.right, rect.right);
      }
    };
    const tokens = /\s+|[^\s]+/gu;
    let match;
    while ((match = tokens.exec(raw))) {
      const start = match.index, end = start + match[0].length;
      range.setStart(node, start); range.setEnd(node, end);
      const rects = [...range.getClientRects()].filter(r => r.width > 0.1 && r.height > 0.1);
      if (rects.length <= 1) { add(start, end, rects[0]); continue; }
      // Long words, bidirectional runs and explicit line breaks can span rects.
      let pos = start;
      for (const char of Array.from(match[0])) {
        range.setStart(node, pos); range.setEnd(node, pos + char.length);
        add(pos, pos + char.length, [...range.getClientRects()].find(r => r.width > 0.1 && r.height > 0.1));
        pos += char.length;
      }
    }
    const fontSpec = resolveFontSpec(cs, raw, loadedFonts);
    const family = fontSpec.family;
    const rtl = cs.direction === 'rtl';
    const rtlContext = /[\u0590-\u08FF]/.test(raw) || rtl || !!node.parentElement.closest('[dir="rtl"]') ||
      !!(node.parentElement.parentElement && getComputedStyle(node.parentElement.parentElement).direction === 'rtl');
    return lines.map(line => {
      const text = applyTextTransform(line.text.trim(), cs.textTransform);
      let shapeFallback = null;
      if (shapeBudget && shapeBudget.remaining > 0 && rtlContext && text) {
        // Figma clipboard imports can reshape or invert RTL text. Preserve the
        // browser's shaping as grouped shapes for native clipboard output.
        try {
          const w = Math.max(1, line.right - line.left), h = Math.max(1, metrics.lineHeight), pad = 3, scale = 2;
          if ((w + pad * 2) * (h + pad * 2) * scale * scale > 2000000) throw new Error('Text shape limit');
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil((w + pad * 2) * scale); canvas.height = Math.ceil((h + pad * 2) * scale);
          const ctx = canvas.getContext('2d'); ctx.scale(scale, scale);
          ctx.font = `${cs.fontStyle || 'normal'} ${cs.fontWeight || 400} ${size}px ${cs.fontFamily}`;
          ctx.direction = cs.direction; ctx.textAlign = rtl ? 'right' : 'left'; ctx.textBaseline = 'alphabetic';
          if ('letterSpacing' in ctx) ctx.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
          ctx.fillStyle = '#000';
          ctx.fillText(text, rtl ? w + pad : pad, pad + metrics.halfLeading + metrics.ascent);
          const rects = textShapeRectangles(ctx, canvas.width, canvas.height, scale);
          if (rects.length && rects.length <= Math.min(2500, shapeBudget.remaining)) {
            shapeFallback = { rects, w: canvas.width / scale, h: canvas.height / scale, dx: -pad, dy: -pad };
            shapeBudget.remaining -= rects.length;
          }
        } catch (_) {}
      }
      return {
        type: 'TEXT', name: text.slice(0, 28),
        x: U.round1(line.left - originX),
        y: U.round1(line.top - metrics.halfLeading - originY),
        w: U.round1(Math.max(1, line.right - line.left)),
        h: U.round1(Math.max(1, metrics.lineHeight)),
        layoutPositioning: 'ABSOLUTE', visualLine: true,
        characters: text, fontFamily: family, fontWeight: fontSpec.weight,
        italic: fontSpec.italic, fontSize: size, lineHeight: metrics.lineHeight,
        letterSpacing: cs.letterSpacing === 'normal' ? 0 : (parseFloat(cs.letterSpacing) || 0),
        textAlignHorizontal: 'LEFT', rtl, shapeFallback,
        textCase: 'ORIGINAL',
        textDecoration: /line-through/.test(decoration) ? 'STRIKETHROUGH' : /underline/.test(decoration) ? 'UNDERLINE' : 'NONE',
        color: { r: color.r / 255, g: color.g / 255, b: color.b / 255, a: color.a },
        runs: splitMixedScript(text, family, rtl), wrapMode: 'WIDTH_AND_HEIGHT'
      };
    }).filter(line => line?.characters);
  }

  function escXml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function splitTop(str) {
    const out = [];
    let d = 0, cur = '';
    for (const ch of String(str || '')) {
      if (ch === '(') d++;
      else if (ch === ')') d--;
      if (ch === ',' && d === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function parseGradient(bgImg) {
    if (!bgImg) return null;
    for (const layer of splitTop(bgImg)) {
      const lm = layer.match(/^linear-gradient\(([\s\S]+)\)$/i);
      if (lm) {
        const parts = splitTop(lm[1]);
        if (parts.length < 2) continue;
        let angle = 180, startIdx = 0;
        if (/deg|rad|turn|grad|^to\s/i.test(parts[0])) {
          startIdx = 1;
          const am = parts[0].match(/(-?[\d.]+)(deg|rad|turn|grad)/i);
          if (am) {
            const v = parseFloat(am[1]);
            const u = am[2].toLowerCase();
            angle = u === 'rad' ? (v * 180) / Math.PI : u === 'turn' ? v * 360 : u === 'grad' ? v * 0.9 : v;
          } else if (/to top right/i.test(parts[0])) angle = 45;
          else if (/to bottom right/i.test(parts[0])) angle = 135;
          else if (/to bottom left/i.test(parts[0])) angle = 225;
          else if (/to top left/i.test(parts[0])) angle = 315;
          else if (/to right/i.test(parts[0])) angle = 90;
          else if (/to left/i.test(parts[0])) angle = 270;
          else if (/to top/i.test(parts[0])) angle = 0;
        }
        const stopParts = parts.slice(startIdx);
        const stops = stopParts.map((sp, i) => {
          const pct = sp.match(/(-?[\d.]+)%/);
          const colStr = sp.replace(/\s+-?[\d.]+(%|px)(\s+-?[\d.]+(%|px))?\s*$/, '').trim();
          const c = U.parseColor(colStr);
          if (!c) return null;
          return {
            position: pct ? U.clamp(parseFloat(pct[1]) / 100, 0, 1) : i / Math.max(1, stopParts.length - 1),
            color: { r: c.r / 255, g: c.g / 255, b: c.b / 255, a: c.a }
          };
        }).filter(Boolean);
        if (stops.length >= 2) return { type: 'GRADIENT_LINEAR', angle, stops };
      }
      const rm = layer.match(/^radial-gradient\(([\s\S]+)\)$/i);
      if (rm) {
        const parts = splitTop(rm[1]);
        const startIdx = /circle|ellipse|at\s|closest|farthest/i.test(parts[0]) ? 1 : 0;
        const stopParts = parts.slice(startIdx);
        const stops = stopParts.map((sp, i) => {
          const pct = sp.match(/(-?[\d.]+)%/);
          const colStr = sp.replace(/\s+-?[\d.]+(%|px)(\s+-?[\d.]+(%|px))?\s*$/, '').trim();
          const c = U.parseColor(colStr);
          if (!c) return null;
          return {
            position: pct ? U.clamp(parseFloat(pct[1]) / 100, 0, 1) : i / Math.max(1, stopParts.length - 1),
            color: { r: c.r / 255, g: c.g / 255, b: c.b / 255, a: c.a }
          };
        }).filter(Boolean);
        if (stops.length >= 2) return { type: 'GRADIENT_RADIAL', angle: 0, stops };
      }
    }
    return null;
  }

  function extractBgUrl(bgImg) {
    if (!bgImg || bgImg === 'none') return null;
    const m = bgImg.match(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s]+))\s*\)/i);
    if (!m) return null;
    try { return new URL(m[1] || m[2] || m[3], location.href).href; } catch (_) { return null; }
  }

  function evalBgDim(tok, containerSize, layerSize) {
    if (!tok) return 0;
    const s = String(tok).trim().toLowerCase();
    if (s === 'left' || s === 'top') return 0;
    if (s === 'right' || s === 'bottom') return containerSize - layerSize;
    if (s === 'center') return (containerSize - layerSize) / 2;
    const calcM = s.match(/^calc\(\s*([+-]?[\d.]+%?)\s*([+-])\s*([+-]?[\d.]+px)\s*\)$/);
    if (calcM) {
      const base = calcM[1].endsWith('%') ? (parseFloat(calcM[1]) / 100) * (containerSize - layerSize) : parseFloat(calcM[1]);
      const delta = parseFloat(calcM[3]) || 0;
      return calcM[2] === '-' ? base - delta : base + delta;
    }
    if (s.endsWith('%')) return (parseFloat(s) / 100) * (containerSize - layerSize);
    if (s.endsWith('px')) return parseFloat(s);
    return 0;
  }

  function parseBgPositionPair(rawPos) {
    const t = String(rawPos || '0% 0%').trim();
    const toks = [];
    let cur = '', depth = 0;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (/\s/.test(ch) && depth === 0) {
        if (cur) { toks.push(cur); cur = ''; }
      } else cur += ch;
    }
    if (cur) toks.push(cur);
    // Normalize 4-value syntax (e.g. right 24px top 12px) or 2-value syntax
    if (toks.length === 4) {
      const sideX = toks[0] === 'right' ? `calc(100% - ${toks[1]})` : (toks[0] === 'left' ? toks[1] : toks[0]);
      const sideY = toks[2] === 'bottom' ? `calc(100% - ${toks[3]})` : (toks[2] === 'top' ? toks[3] : toks[2]);
      return [sideX, sideY];
    }
    return [toks[0] || '0%', toks[1] || '50%'];
  }

  function extractBgLayers(cs) {
    const rawImg = cs.backgroundImage;
    if (!rawImg || rawImg === 'none') return [];
    const imgs = splitTop(rawImg);
    const sizes = splitTop(cs.backgroundSize || 'auto');
    const positions = splitTop(cs.backgroundPosition || '0% 0%');
    const out = [];
    for (let i = 0; i < imgs.length; i++) {
      const u = extractBgUrl(imgs[i]);
      if (!u) continue;
      out.push({
        url: u,
        size: (sizes[i % sizes.length] || 'auto').trim(),
        position: (positions[i % positions.length] || '0% 0%').trim()
      });
    }
    return out.reverse(); // CSS paints first layer on top, last layer underneath
  }

  async function measureDataUrlSize(dataUrl) {
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
      return { nw: img.naturalWidth || 0, nh: img.naturalHeight || 0 };
    } catch (_) {
      return { nw: 0, nh: 0 };
    }
  }

  function gradientSvgDef(grad, id) {
    if (!grad) return null;
    const stops = grad.stops.map(s => {
      const hex = U.toHex({ r: Math.round(s.color.r * 255), g: Math.round(s.color.g * 255), b: Math.round(s.color.b * 255), a: 1 }, false);
      return `<stop offset="${(s.position * 100).toFixed(1)}%" stop-color="${hex}"${s.color.a < 0.996 ? ` stop-opacity="${s.color.a.toFixed(2)}"` : ''}/>`;
    }).join('');
    if (grad.type === 'GRADIENT_RADIAL') {
      return `<radialGradient id="${id}" cx="50%" cy="50%" r="60%">${stops}</radialGradient>`;
    }
    const rad = ((grad.angle - 90) * Math.PI) / 180;
    return `<linearGradient id="${id}" x1="${(50 - Math.cos(rad) * 50).toFixed(1)}%" y1="${(50 - Math.sin(rad) * 50).toFixed(1)}%" x2="${(50 + Math.cos(rad) * 50).toFixed(1)}%" y2="${(50 + Math.sin(rad) * 50).toFixed(1)}%">${stops}</linearGradient>`;
  }

  function parseEffectsList(cs) {
    const effects = [];
    if (cs.boxShadow && cs.boxShadow !== 'none') {
      for (const s of splitTop(cs.boxShadow)) {
        const inset = /\binset\b/i.test(s);
        const colM = s.match(/(rgba?\([^)]+\)|hsla?\([^)]+\)|#[0-9a-f]{3,8})/i);
        const nums = s.replace(/(rgba?\([^)]+\)|hsla?\([^)]+\)|#[0-9a-f]{3,8}|\binset\b)/ig, '').trim().match(/-?[\d.]+px/g);
        if (!nums || nums.length < 2) continue;
        const c = colM ? U.parseColor(colM[1]) : { r: 0, g: 0, b: 0, a: 0.2 };
        if (!c) continue;
        effects.push({
          type: inset ? 'INNER_SHADOW' : 'DROP_SHADOW',
          x: parseFloat(nums[0]) || 0,
          y: parseFloat(nums[1]) || 0,
          radius: Math.max(0, parseFloat(nums[2]) || 0),
          spread: parseFloat(nums[3]) || 0,
          color: { r: c.r / 255, g: c.g / 255, b: c.b / 255, a: c.a }
        });
      }
    }
    const fb = cs.filter && cs.filter.match(/blur\(([\d.]+)px\)/i);
    if (fb) effects.push({ type: 'LAYER_BLUR', radius: parseFloat(fb[1]) * 2 });
    const bb = (cs.backdropFilter || cs.webkitBackdropFilter || '').match(/blur\(([\d.]+)px\)/i);
    if (bb) effects.push({ type: 'BACKGROUND_BLUR', radius: parseFloat(bb[1]) * 2 });
    return effects;
  }

  function dropShadowSvgDef(effects, id) {
    const ds = (effects || []).find(e => e.type === 'DROP_SHADOW' && (Math.abs(e.x) > 0.05 || Math.abs(e.y) > 0.05 || e.radius > 0.1));
    if (!ds) return null;
    const hex = U.toHex({ r: Math.round(ds.color.r * 255), g: Math.round(ds.color.g * 255), b: Math.round(ds.color.b * 255), a: 1 }, false);
    return `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="${ds.x}" dy="${ds.y}" stdDeviation="${(ds.radius / 2).toFixed(1)}" flood-color="${hex}" flood-opacity="${ds.color.a.toFixed(2)}"/></filter>`;
  }

  // Normalize non-standard image MIME types (SVG data URLs, application/octet-stream, WebP, AVIF)
  // into crisp PNG (alpha) or JPEG (opaque) so Figma's SVG importer NEVER drops embedded images!
  async function normalizeDataUrlForSvg(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return dataUrl;
    if (/^data:image\/(?:png|jpeg|jpg|gif);/i.test(dataUrl)) return dataUrl;
    if (typeof Image === 'undefined' || typeof document === 'undefined') return dataUrl;
    try {
      const isSvg = /^data:image\/svg\+xml;/i.test(dataUrl);
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
      const nw = img.naturalWidth || 0, nh = img.naturalHeight || 0;
      if (nw < 1 || nh < 1) return dataUrl;
      const maxW = 1920;
      // Rasterize tiny SVGs (icons/logos) at 2x-4x so they stay razor-sharp inside Figma
      const up = isSvg && nw < 400 ? Math.min(4, Math.max(2, Math.ceil(400 / Math.max(nw, nh)))) : 1;
      const s = Math.min(up, maxW / nw);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(nw * s));
      c.height = Math.max(1, Math.round(nh * s));
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, c.width, c.height);
      if (isSvg) return c.toDataURL('image/png');
      let hasAlpha = false;
      try {
        const probeW = Math.min(64, c.width), probeH = Math.min(64, c.height);
        const t = document.createElement('canvas'); t.width = probeW; t.height = probeH;
        const tCtx = t.getContext('2d', { willReadFrequently: true });
        tCtx.drawImage(c, 0, 0, probeW, probeH);
        const px = tCtx.getImageData(0, 0, probeW, probeH).data;
        for (let i = 3; i < px.length; i += 4) { if (px[i] < 250) { hasAlpha = true; break; } }
      } catch (_) {}
      return hasAlpha ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.88);
    } catch (_) {
      return dataUrl;
    }
  }

  // Image / Video / Canvas / Background URL -> base64 PNG/JPEG
  async function urlToDataUrl(url, cache) {
    if (!url) return null;
    if (url.startsWith('data:')) {
      if (cache && cache.has(url)) return cache.get(url);
      const norm = await normalizeDataUrlForSvg(url);
      if (cache) cache.set(url, norm);
      return norm;
    }
    if (cache.has(url)) return cache.get(url);
    cache.set(url, null);
    // Try direct fetch (CORS)
    try {
      const r = await fetch(url, { mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const blob = await r.blob();
        if (blob.size <= 4 * 1024 * 1024) {
          const raw = await new Promise(res => {
            const fr = new FileReader();
            fr.onload = () => res(fr.result);
            fr.onerror = () => res(null);
            fr.readAsDataURL(blob);
          });
          if (raw) {
            const data = await normalizeDataUrlForSvg(raw);
            cache.set(url, data);
            return data;
          }
        }
      }
    } catch (_) {}
    // Fallback to extension worker fetch (requires optional host perm)
    try {
      const via = await U.sendMsg({ type: 'PL_IMG_FETCH', url });
      if (via && via.ok && via.data) {
        const data = await normalizeDataUrlForSvg(via.data);
        cache.set(url, data);
        return data;
      }
    } catch (_) {}
    return null;
  }

  function canvasHasInk(el) {
    try {
      const s = 16;
      const t = document.createElement('canvas');
      t.width = s; t.height = s;
      const ctx = t.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(el, 0, 0, s, s);
      const px = ctx.getImageData(0, 0, s, s).data;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 4) return true;
      return false;
    } catch (_) {
      return false;
    }
  }

  // Crop an oversized raster image dataUrl to the exact visible intersection inside clipRect
  // so Figma's imported bounding box NEVER expands outside the viewport or tile edges.
  async function cropDataUrlToClip(dataUrl, x, y, w, h, cx0, cy0, cx1, cy1, par) {
    if (!dataUrl || typeof Image === 'undefined' || typeof document === 'undefined') {
      return { dataUrl, x: Math.max(cx0, x), y: Math.max(cy0, y), w: Math.min(cx1, x + w) - Math.max(cx0, x), h: Math.min(cy1, y + h) - Math.max(cy0, y) };
    }
    const ix0 = Math.max(cx0, x), iy0 = Math.max(cy0, y);
    const ix1 = Math.min(cx1, x + w), iy1 = Math.min(cy1, y + h);
    const iw = ix1 - ix0, ih = iy1 - iy0;
    if (iw <= 0.5 || ih <= 0.5) return null;
    if (Math.abs(ix0 - x) <= 1 && Math.abs(iy0 - y) <= 1 && Math.abs(iw - w) <= 1 && Math.abs(ih - h) <= 1) {
      return { dataUrl, x, y, w, h };
    }
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
      const natW = img.naturalWidth || 0, natH = img.naturalHeight || 0;
      if (natW < 2 || natH < 2) return { dataUrl, x: ix0, y: iy0, w: iw, h: ih };
      const isMeet = /meet/i.test(par || '');
      const scale = isMeet ? Math.min(w / natW, h / natH) : Math.max(w / natW, h / natH);
      const drawW = natW * scale, drawH = natH * scale;
      const drawX = x + (w - drawW) / 2;
      const drawY = y + (h - drawH) / 2;
      const sx = Math.max(0, (ix0 - drawX) / scale);
      const sy = Math.max(0, (iy0 - drawY) / scale);
      const sr = Math.min(natW, (ix1 - drawX) / scale);
      const sb = Math.min(natH, (iy1 - drawY) / scale);
      const sw = Math.max(1, sr - sx), sh = Math.max(1, sb - sy);
      // Destination rect inside the cropped tile (accounts for any transparent margin in 'meet' mode)
      const dx0 = Math.max(0, drawX + sx * scale - ix0);
      const dy0 = Math.max(0, drawY + sy * scale - iy0);
      const dw = Math.min(iw - dx0, sw * scale);
      const dh = Math.min(ih - dy0, sh * scale);
      const maxOut = 1440;
      const outScale = Math.min(1, maxOut / Math.max(1, Math.round(iw)));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(iw * outScale));
      c.height = Math.max(1, Math.round(ih * outScale));
      const ctx = c.getContext('2d');
      ctx.drawImage(img, sx, sy, sw, sh, dx0 * outScale, dy0 * outScale, dw * outScale, dh * outScale);
      const isJpeg = /^data:image\/jpeg/i.test(dataUrl);
      return {
        dataUrl: isJpeg ? c.toDataURL('image/jpeg', 0.88) : c.toDataURL('image/png'),
        x: U.round1(ix0), y: U.round1(iy0), w: U.round1(iw), h: U.round1(ih)
      };
    } catch (_) {
      return { dataUrl, x: U.round1(ix0), y: U.round1(iy0), w: U.round1(iw), h: U.round1(ih) };
    }
  }

  async function mediaElToDataUrl(el, cache, missingOrigins) {
    const tag = el.tagName;
    if (tag === 'CANVAS') {
      try {
        if (!canvasHasInk(el)) return null;
        return el.toDataURL('image/png');
      } catch (_) { return null; }
    }
    if (tag === 'VIDEO') {
      // Wait briefly if lazy video hasn't decoded its frame yet, then capture live frame
      if (el.readyState < 2 && (el.currentSrc || el.src || el.querySelector('source'))) {
        try {
          el.muted = true;
          if (el.preload === 'none') el.preload = 'auto';
          if (el.readyState === 0) el.load();
          await Promise.race([
            new Promise(res => {
              el.addEventListener('loadeddata', res, { once: true });
              el.addEventListener('canplay', res, { once: true });
              el.addEventListener('error', res, { once: true });
            }),
            U.sleep(1400)
          ]);
        } catch (_) {}
      }
      // If parked at t=0 and potentially black/shared intro frame, peek slightly ahead if seekable
      if (el.readyState >= 2 && el.currentTime < 0.05 && Number.isFinite(el.duration) && el.duration > 0.5) {
        try {
          const prevT = el.currentTime;
          el.currentTime = Math.min(0.25, el.duration * 0.1);
          await Promise.race([
            new Promise(res => el.addEventListener('seeked', res, { once: true })),
            U.sleep(450)
          ]);
          const maxW = 1280;
          const s = Math.min(1, maxW / Math.max(1, el.videoWidth));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(el.videoWidth * s));
          c.height = Math.max(1, Math.round(el.videoHeight * s));
          c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
          const frame = c.toDataURL('image/jpeg', 0.88);
          try { el.currentTime = prevT; } catch (_) {}
          return frame;
        } catch (_) {}
      }
      if (el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0) {
        try {
          const maxW = 1280;
          const s = Math.min(1, maxW / el.videoWidth);
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(el.videoWidth * s));
          c.height = Math.max(1, Math.round(el.videoHeight * s));
          c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
          return c.toDataURL('image/jpeg', 0.88);
        } catch (_) {}
      }
      if (el.poster) {
        const p = await urlToDataUrl(el.poster, cache);
        if (p) return p;
      }
      return null;
    }
    // IMG element
    if (el.complete && el.naturalWidth > 0) {
      try {
        const maxW = 1440;
        const s = Math.min(1, maxW / el.naturalWidth);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(el.naturalWidth * s));
        c.height = Math.max(1, Math.round(el.naturalHeight * s));
        c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
        const srcUrl = el.currentSrc || el.src || '';
        return /\.jpe?g(?:[?#]|$)/i.test(srcUrl) ? c.toDataURL('image/jpeg', 0.85) : c.toDataURL('image/png');
      } catch (_) {}
    }
    const src = el.currentSrc || el.src;
    const data = await urlToDataUrl(src, cache);
    if (!data && src && /^https?:\/\//i.test(src)) {
      try {
        const orig = new URL(src).origin;
        if (orig !== location.origin) missingOrigins.add(orig);
      } catch (_) {}
    }
    return data;
  }

  // Prepare page for faithful full-page capture:
  // 1) Convert position: sticky -> relative
  // External SVG sprite sheet loader (max 6 sheets, 4s timeout, 3 MB cap)
  const spriteDocCache = new Map();
  async function loadSvgSprites(root) {
    const uses = [...root.querySelectorAll('use')].slice(0, 200);
    const urls = [];
    for (const u of uses) {
      const ref = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
      if (!ref || ref.startsWith('#')) continue;
      const hashIdx = ref.indexOf('#');
      if (hashIdx <= 0) continue;
      try {
        const abs = new URL(ref.slice(0, hashIdx), location.href).href;
        if (!urls.includes(abs) && urls.length < 6) urls.push(abs);
      } catch (_) {}
    }
    await Promise.all(urls.map(async url => {
      if (spriteDocCache.has(url)) return;
      try {
        const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(4000) });
        if (!res.ok) { spriteDocCache.set(url, null); return; }
        const txt = await res.text();
        if (txt.length > 3 * 1024 * 1024) { spriteDocCache.set(url, null); return; }
        spriteDocCache.set(url, new DOMParser().parseFromString(txt, 'image/svg+xml'));
      } catch (_) {
        spriteDocCache.set(url, null);
      }
    }));
  }

  function inlineExternalUseRefs(svgClone) {
    for (const u of [...svgClone.querySelectorAll('use')]) {
      const ref = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
      const hashIdx = ref.indexOf('#');
      if (hashIdx < 0) continue;
      const frag = ref.slice(hashIdx + 1);
      if (!frag) continue;
      let target = null;
      if (hashIdx === 0) {
        target = document.getElementById(frag);
      } else {
        try {
          const abs = new URL(ref.slice(0, hashIdx), location.href).href;
          const doc = spriteDocCache.get(abs);
          if (doc) target = doc.getElementById(frag);
        } catch (_) {}
      }
      if (!target) continue;
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      const vb = target.getAttribute('viewBox');
      if (vb && !svgClone.getAttribute('viewBox')) svgClone.setAttribute('viewBox', vb);
      for (const ch of target.childNodes) g.appendChild(ch.cloneNode(true));
      ['x','y','width','height','fill','stroke','transform'].forEach(a => {
        const v = u.getAttribute(a);
        if (v && a !== 'x' && a !== 'y') g.setAttribute(a, v);
      });
      u.replaceWith(g);
    }
  }

  // Two-pass CSS ::before / ::after + counter()/counters()/attr() materializer
  function resolveCssContent(raw, el, counters) {
    if (!raw || raw === 'none' || raw === 'normal' || raw === 'open-quote' || raw === 'close-quote') return '';
    let out = '';
    const tokenRe = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|attr\(\s*([\w-]+)\s*\)|counters\(\s*([\w-]+)\s*,\s*(?:"([^"]*)"|'([^']*)')(?:\s*,\s*[\w-]+)?\s*\)|counter\(\s*([\w-]+)(?:\s*,\s*[\w-]+)?\s*\)/g;
    let m;
    while ((m = tokenRe.exec(raw))) {
      if (m[1] != null || m[2] != null) {
        out += (m[1] ?? m[2]).replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\\(.)/g, '$1');
      } else if (m[3]) {
        out += el.getAttribute(m[3]) || '';
      } else if (m[4]) {
        const sep = m[5] ?? m[6] ?? '.';
        out += (counters[m[4]] || [0]).join(sep);
      } else if (m[7]) {
        const arr = counters[m[7]];
        out += arr && arr.length ? String(arr[arr.length - 1]) : '0';
      }
    }
    return out;
  }

  function materializePseudos(root) {
    const inserted = [];
    const hiddenBefore = [];
    const hiddenAfter = [];
    const counters = {};
    const applyCounterOps = (cs, prop, isReset) => {
      const val = cs.getPropertyValue(prop);
      if (!val || val === 'none') return;
      for (const tok of val.trim().matchAll(/([\w-]+)(?:\s+(-?\d+))?/g)) {
        const name = tok[1];
        const num = tok[2] != null ? parseInt(tok[2], 10) : (isReset ? 0 : 1);
        if (isReset) {
          counters[name] = [num];
        } else {
          if (!counters[name]) counters[name] = [0];
          counters[name][counters[name].length - 1] += num;
        }
      }
    };
    const pending = [];
    const els = [root, ...root.getElementsByTagName('*')].slice(0, 6000);
    for (const el of els) {
      if (U.isOwnUi(el) || SKIP_TAGS.has(el.tagName)) continue;
      if (el.dataset && el.dataset.plPseudo) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none') continue;
      applyCounterOps(cs, 'counter-reset', true);
      applyCounterOps(cs, 'counter-increment', false);
      for (const which of ['::before', '::after']) {
        const pcs = getComputedStyle(el, which);
        if (!pcs || pcs.display === 'none' || pcs.visibility === 'hidden') continue;
        const txt = resolveCssContent(pcs.content, el, counters);
        const hasBg = pcs.backgroundColor && pcs.backgroundColor !== 'rgba(0, 0, 0, 0)' && pcs.backgroundColor !== 'transparent';
        const hasImg = pcs.backgroundImage && pcs.backgroundImage !== 'none';
        const bw = (parseFloat(pcs.width) || 0) >= 1 && (parseFloat(pcs.height) || 0) >= 1;
        if (!txt && !(bw && (hasBg || hasImg))) continue;
        // Skip empty decorative pseudo-elements inside flex/grid/summary rows where they shift layout
        const parentDisp = cs.display;
        if (pcs.position !== 'absolute' && pcs.position !== 'fixed' && (el.tagName === 'SUMMARY' || (!txt && (/flex|grid/.test(parentDisp) || el.querySelector(':scope > svg'))))) continue;
        pending.push({ el, which, pcs, txt });
      }
    }
    for (const { el, which, pcs, txt } of pending) {
      const span = document.createElement('span');
      span.dataset.plPseudo = which;
      span.setAttribute('aria-hidden', 'true');
      span.textContent = txt;
      const copyProps = ['display','position','top','right','bottom','left','width','height','min-width','min-height','padding','margin','flex','flex-shrink','align-self','justify-self','justify-content','align-items','place-items','grid-column','grid-row','color','background-color','background-image','background-size','border','border-radius','font-family','font-size','font-weight','font-style','line-height','letter-spacing','text-align','text-transform','white-space','opacity','transform','vertical-align','box-shadow'];
      for (const p of copyProps) {
        const v = pcs.getPropertyValue(p);
        if (v) span.style.setProperty(p, v);
      }
      if (pcs.position === 'static' && !txt) span.style.setProperty('pointer-events', 'none');
      // CRITICAL: suppress the original CSS ::before / ::after while our real <span> stands in for it,
      // otherwise flex/grid rows (e.g. numbered step lists!) get TWO counters and crush text into 28px columns!
      if (which === '::before') {
        el.setAttribute('data-pl-hide-before', '1');
        hiddenBefore.push(el);
        el.insertBefore(span, el.firstChild);
      } else {
        el.setAttribute('data-pl-hide-after', '1');
        hiddenAfter.push(el);
        el.appendChild(span);
      }
      inserted.push(span);
    }
    return () => {
      for (let i = inserted.length - 1; i >= 0; i--) inserted[i].remove();
      for (const el of hiddenBefore) el.removeAttribute('data-pl-hide-before');
      for (const el of hiddenAfter) el.removeAttribute('data-pl-hide-after');
    };
  }

  // 2) Step-scroll behind quiet pause so lazy imgs & IntersectionObserver reveals trigger
  // 3) Finish active Web Animations
  // 4) Rescue below-the-fold scroll-reveal opacity: 0 blocks cleanly
  // 5) Materialize CSS ::before / ::after + counter()/attr()
  // Lazy images often start loading only after the scroll pass; wait for them to settle.
  async function waitForImages(root, timeout = 3000) {
    try {
      const imgs = [...root.querySelectorAll('img')].filter(img => !img.complete);
      if (!imgs.length) return;
      const all = Promise.all(imgs.map(img => new Promise(resolve => {
        let done = false;
        const finish = () => { if (done) return; done = true; resolve(); };
        img.addEventListener('load', finish, { once: true });
        img.addEventListener('error', finish, { once: true });
        if (img.decode) img.decode().then(finish, finish);
        if (img.complete) finish();
      })));
      await Promise.race([all, U.sleep(timeout)]);
    } catch (_) {}
  }

  async function preparePageForCapture(root, onProgress) {
    const emitProg = (pct, label) => {
      if (typeof onProgress === 'function') {
        try { onProgress(Math.max(1, Math.min(99, Math.round(pct))), label); } catch (_) {}
      }
    };
    const restores = [];
    const addedClasses = [];
    const saveStyle = (el, prop) => restores.push([el, prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
    const isFull = root === document.body || root === document.documentElement;
    const origY = window.scrollY;

    emitProg(4, 'Preparing page & loading fonts…');
    // Wait for fonts
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, U.sleep(1500)]);
    }

    // Freeze CSS transitions so AOS / reveal overrides snap to final visible state instantly
    // (without this, setting opacity:1 starts a 1s transition and getComputedStyle still reads 0!).
    let freezeStyle = null;
    try {
      freezeStyle = document.createElement('style');
      freezeStyle.id = 'pl-cap-freeze';
      freezeStyle.textContent = '*, *::before, *::after { transition: none !important; transition-duration: 0s !important; transition-delay: 0s !important; animation-delay: 0s !important; scroll-behavior: auto !important; } [data-pl-hide-before]::before { content: none !important; display: none !important; } [data-pl-hide-after]::after { content: none !important; display: none !important; }';
      (document.head || document.documentElement).appendChild(freezeStyle);
    } catch (_) {}

    const isLockedShell = isFull && (
      document.documentElement.scrollHeight <= window.innerHeight + 40 &&
      (getComputedStyle(document.documentElement).overflowY === 'hidden' || getComputedStyle(document.body).overflowY === 'hidden')
    );
    let expandedInnerScroller = false;
    if (isFull && isLockedShell) {
      // Unroll dominant inner scroll container (PWAs, Electron apps, Slack, Notion, dashboards)
      let best = null, bestExtra = 0;
      const scan = root.getElementsByTagName('*');
      for (let i = 0; i < Math.min(scan.length, 4000); i++) {
        const el = scan[i];
        if (U.isOwnUi(el) || el === document.body || el === document.documentElement) continue;
        const cs = getComputedStyle(el);
        if (!/(auto|scroll)/.test(cs.overflowY)) continue;
        const extra = el.scrollHeight - el.clientHeight;
        if (extra < 60 || el.clientWidth < window.innerWidth * 0.4 || el.clientHeight < window.innerHeight * 0.3) continue;
        if (extra > bestExtra) { best = el; bestExtra = extra; }
      }
      if (best) {
        expandedInnerScroller = true;
        emitProg(18, 'Expanding scrollable app pane…');
        let cur = best;
        for (let k = 0; k < 20 && cur && cur.nodeType === 1; k++) {
          saveStyle(cur, 'height'); saveStyle(cur, 'max-height'); saveStyle(cur, 'overflow'); saveStyle(cur, 'overflow-y');
          cur.style.setProperty('height', 'auto', 'important');
          cur.style.setProperty('max-height', 'none', 'important');
          cur.style.setProperty('overflow-y', 'visible', 'important');
          if (cur === document.documentElement) break;
          cur = cur.parentElement;
        }
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        await waitForImages(root, 2000);
      }
    }
    if (isFull && !isLockedShell) {
      const step = Math.max(400, Math.round(window.innerHeight * 0.85));
      const maxY = Math.min(document.documentElement.scrollHeight, 18000);
      const totalSteps = Math.max(1, Math.floor(maxY / step) + 1);
      let stepIdx = 0;
      for (let y = 0; y <= maxY; y += step) {
        stepIdx++;
        emitProg(8 + (stepIdx / totalSteps) * 20, `Scanning page ${y} / ${maxY}px…`);
        window.scrollTo({ top: y, behavior: 'instant' });
        await new Promise(r => requestAnimationFrame(r));
        await U.sleep(70);
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      emitProg(28, 'Waiting for images & media…');
      await U.sleep(300);
      await waitForImages(root, 3000);
    }

    emitProg(32, 'Finishing animations & reveals…');
    // Activate AOS elements that still haven't triggered .aos-animate
    try {
      for (const el of root.querySelectorAll('.aos-init:not(.aos-animate), [data-aos]:not(.aos-animate)')) {
        if (U.isOwnUi(el)) continue;
        el.classList.add('aos-animate');
        addedClasses.push([el, 'aos-animate']);
      }
    } catch (_) {}

    // Skip finishing animations inside rotators/tabs/headers/closed accordions so active screen state is preserved
    try {
      for (const a of (document.getAnimations ? document.getAnimations() : [])) {
        const tgt = a.effect && a.effect.target;
        if (tgt && tgt.closest && tgt.closest('header,nav,[aria-live],[role="tabpanel"],details:not([open])')) continue;
        const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
        if (t && Number.isFinite(t.iterations) && t.duration > 0 && t.duration < 4000) {
          try { a.finish(); } catch (_) {}
        }
      }
    } catch (_) {}

    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

    // Collapse scroll-pinned animation spacer runways (GSAP ScrollTrigger .pin-spacer,
    // ScrollMagic .scrollmagic-pin-spacer, and empty sticky scrollytelling tracks) so static
    // captures never leave giant blank vertical holes where scroll animations used to scrub.
    try {
      for (const sp of root.querySelectorAll('.pin-spacer, .scrollmagic-pin-spacer, [class*="pin-spacer"]')) {
        if (U.isOwnUi(sp)) continue;
        const sr = sp.getBoundingClientRect();
        const kids = [...sp.children].filter(c => c.nodeType === 1 && !U.isOwnUi(c) && getComputedStyle(c).display !== 'none');
        if (!kids.length) continue;
        const maxChildH = Math.max(...kids.map(c => c.getBoundingClientRect().height));
        const scs = getComputedStyle(sp);
        const padV = (parseFloat(scs.paddingTop) || 0) + (parseFloat(scs.paddingBottom) || 0);
        if (sr.height > maxChildH + 40 || padV > 40) {
          saveStyle(sp, 'padding-top'); saveStyle(sp, 'padding-bottom');
          saveStyle(sp, 'height'); saveStyle(sp, 'min-height');
          sp.style.setProperty('padding-top', '0', 'important');
          sp.style.setProperty('padding-bottom', '0', 'important');
          sp.style.setProperty('height', 'auto', 'important');
          sp.style.setProperty('min-height', '0', 'important');
          for (const ch of kids) {
            const ccs = getComputedStyle(ch);
            if (ccs.position === 'fixed' || ccs.position === 'sticky' || (ccs.transform && /matrix|translate/.test(ccs.transform))) {
              saveStyle(ch, 'position'); saveStyle(ch, 'top'); saveStyle(ch, 'left'); saveStyle(ch, 'transform');
              ch.style.setProperty('position', 'relative', 'important');
              ch.style.setProperty('top', 'auto', 'important');
              ch.style.setProperty('left', 'auto', 'important');
              ch.style.setProperty('transform', 'none', 'important');
            }
          }
        }
      }
    } catch (_) {}

    // Neutralize sticky headers, collapse empty sticky scroll-runway wrappers, AND safely reveal
    // scroll-reveal / mid-fade animated blocks (never touches hover-card backfaces, absolute slides,
    // headers, navs, or closed FAQ accordions!)
    const REVEAL_RE = /(aos-init|wow|reveal|elementor-invisible|framer-appear|scroll-reveal|fade-in|gsap-reveal|animate-on-scroll)/i;
    const all = root.getElementsByTagName('*');
    for (let i = 0; i < Math.min(all.length, 12000); i++) {
      const el = all[i];
      if (U.isOwnUi(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'sticky') {
        const er = el.getBoundingClientRect();
        const par = el.parentElement;
        if (par && par !== document.body && par !== document.documentElement) {
          const pcs = getComputedStyle(par);
          const pr = par.getBoundingClientRect();
          const visSibs = [...par.children].filter(c => c !== el && c.nodeType === 1 && !U.isOwnUi(c) && getComputedStyle(c).display !== 'none' && c.getBoundingClientRect().height > 30);
          if (!visSibs.length && pr.height > er.height * 1.6 + 200 && !/row/.test(pcs.flexDirection || '')) {
            saveStyle(par, 'height'); saveStyle(par, 'min-height'); saveStyle(par, 'padding-bottom');
            par.style.setProperty('height', 'auto', 'important');
            par.style.setProperty('min-height', '0', 'important');
            par.style.setProperty('padding-bottom', '0', 'important');
          }
        }
        saveStyle(el, 'position');
        el.style.position = 'relative';
      }
      const op = parseFloat(cs.opacity);
      const hasRevealClass = REVEAL_RE.test(String(el.className || '')) || el.hasAttribute('data-aos') || el.hasAttribute('data-reveal') || el.hasAttribute('data-scroll');
      const isFaded = op <= 0.05 || (hasRevealClass && op < 0.99);
      const isHiddenReveal = hasRevealClass && cs.visibility === 'hidden';
      if ((isFaded || isHiddenReveal) && cs.display !== 'none' && (cs.visibility !== 'hidden' || isHiddenReveal)) {
        if (cs.position === 'absolute' || cs.position === 'fixed') continue;
        if (el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden="true"],[hidden],[inert],[role="dialog"],[role="menu"],[role="tooltip"],[role="tabpanel"],[aria-live],details:not([open]),button')) continue;
        const r = el.getBoundingClientRect();
        const docTop = r.top + window.scrollY;
        if (!hasRevealClass && docTop < window.innerHeight * 0.75) continue;
        const hasContent = el.textContent.trim().length > 0 || el.querySelector('img,video,svg,iframe,canvas');
        if (hasRevealClass || (r.width >= 40 && r.height >= 20)) {
          // Never force-reveal a giant dark modal/scrim backdrop with no real content
          const bgC = U.parseColor(cs.backgroundColor);
          const isDarkScrim = r.width >= window.innerWidth * 0.65 && r.height >= window.innerHeight * 0.55 && bgC && bgC.r < 40 && bgC.g < 40 && bgC.b < 40 && bgC.a >= 0.25 && el.textContent.trim().length < 24;
          if (isDarkScrim) continue;
          if (hasContent) {
            saveStyle(el, 'opacity'); saveStyle(el, 'transform'); saveStyle(el, 'visibility');
            el.style.setProperty('opacity', '1', 'important');
            el.style.setProperty('visibility', 'visible', 'important');
            if (/translate|matrix/.test(cs.transform)) el.style.setProperty('transform', 'none', 'important');
          }
        }
      }
    }

    if (isFull && (!isLockedShell || expandedInnerScroller)) window.scrollTo({ top: 0, behavior: 'instant' });
    emitProg(35, 'Resolving icons & pseudo-elements…');
    await new Promise(r => requestAnimationFrame(r));
    const restorePseudos = materializePseudos(root);
    await loadSvgSprites(root);

    return () => {
      restorePseudos();
      for (let i = addedClasses.length - 1; i >= 0; i--) {
        addedClasses[i][0].classList.remove(addedClasses[i][1]);
      }
      for (let i = restores.length - 1; i >= 0; i--) {
        const [el, prop, prev, prio] = restores[i];
        if (prev) el.style.setProperty(prop, prev, prio || '');
        else el.style.removeProperty(prop);
      }
      if (freezeStyle) freezeStyle.remove();
      if (isFull && (!isLockedShell || expandedInnerScroller)) window.scrollTo({ top: origY, behavior: 'instant' });
    };
  }

  function sanitizeSvgId(raw) {
    return String(raw || 'layer')
      .trim()
      .replace(/\s*\/\s*/g, '-of-')
      .replace(/:\s*/g, '-')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'layer';
  }

  function nameOf(el) {
    const tag = el.tagName.toLowerCase();
    const label = el.getAttribute('aria-label') || el.id || '';
    if (label) return label.slice(0, 32);
    if (el.classList && el.classList.length) return `${tag}.${el.classList[0]}`.slice(0, 32);
    return tag;
  }

  // Check if an element contains ONLY text + inline phrasing children (so we can emit ONE unified editable TEXT layer!)
  function isPureTextBlock(el) {
    if (!el || el.nodeType !== 1 || el.children.length === 0 || el.shadowRoot || el.tagName === 'SLOT') return false;
    const tag = el.tagName;
    if (!/^(P|H1|H2|H3|H4|H5|H6|LI|BLOCKQUOTE|FIGCAPTION|LABEL|LEGEND|CAPTION|BUTTON|A|DT|DD|SPAN|STRONG|EM)$/.test(tag)) return false;
    let hasText = false;
    for (const ch of el.childNodes) {
      if (ch.nodeType === 3) {
        if (ch.textContent.trim()) hasText = true;
      } else if (ch.nodeType === 1) {
        if (ch.tagName === 'SLOT' || ch.shadowRoot) return false;
        if (!INLINE_TAGS.has(ch.tagName)) return false;
        const ccs = getComputedStyle(ch);
        if (ch.tagName !== 'BR') {
          const bg = U.parseColor(ccs.backgroundColor);
          const bw = parseFloat(ccs.borderTopWidth) || 0;
          if (bg || bw > 0 || parseFloat(ccs.opacity) < 0.995 || ccs.transform !== 'none' ||
            ccs.position === 'absolute' || ccs.position === 'fixed' || !['inline', 'contents'].includes(ccs.display)) return false;
          if (ch.textContent.trim()) hasText = true;
        }
        if (ch.children.length && !isPureTextBlock(ch)) return false;
      }
    }
    return hasText;
  }

  function collectTextRuns(el, ox, oy) {
    const runs = [];
    let full = '';
    const walk = node => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 3) {
          const t = ch.textContent.replace(/\s+/g, ' ');
          if (!t) continue;
          const pcs = getComputedStyle(node);
          const col = U.parseColor(pcs.color) || { r: 17, g: 24, b: 39, a: 1 };
          const text = (!full ? t.trimStart() : t);
          if (!text) continue;
          runs.push({
            start: full.length,
            end: full.length + text.length,
            text,
            fontFamily: mapFont(pcs.fontFamily),
            fontSize: parseFloat(pcs.fontSize) || 16,
            fontWeight: parseInt(pcs.fontWeight, 10) || 400,
            italic: pcs.fontStyle === 'italic',
            color: { r: col.r / 255, g: col.g / 255, b: col.b / 255, a: col.a },
            decoration: /underline/.test(pcs.textDecorationLine) ? 'UNDERLINE' : /line-through/.test(pcs.textDecorationLine) ? 'STRIKETHROUGH' : 'NONE'
          });
          full += text;
        } else if (ch.nodeType === 1) {
          if (ch.tagName === 'BR') {
            full += '\n';
          } else {
            walk(ch);
          }
        }
      }
    };
    walk(el);
    full = full.trimEnd();
    if (runs.length) {
      runs[runs.length - 1].end = Math.min(runs[runs.length - 1].end, full.length);
    }
    // Compute actual rendered bounding rect across all text
    const rg = document.createRange();
    rg.selectNodeContents(el);
    const rects = [...rg.getClientRects()].filter(q => q.width > 0.5 && q.height > 0.5);
    const r = el.getBoundingClientRect();
    const x0 = rects.length ? Math.min(...rects.map(q => q.left)) : r.left;
    const y0 = rects.length ? Math.min(...rects.map(q => q.top)) : r.top;
    const x1 = rects.length ? Math.max(...rects.map(q => q.right)) : r.right;
    const y1 = rects.length ? Math.max(...rects.map(q => q.bottom)) : r.bottom;
    return {
      text: full,
      runs: runs.filter(rn => rn.end > rn.start),
      rect: { x: U.round1(x0 - ox), y: U.round1(y0 - oy), w: U.round1(Math.max(1, x1 - x0)), h: U.round1(Math.max(1, y1 - y0)) },
      lines: Math.max(1, new Set(rects.map(q => Math.round(q.top / 4))).size)
    };
  }

  function splitMixedScript(text, defaultFont, rtl) {
    if (!rtl) return [{ text, font: defaultFont, dir: null }];
    const re = /[A-Za-z0-9][A-Za-z0-9._:/+\- ]*/g;
    const runs = [];
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) runs.push({ text: text.slice(last, m.index), font: defaultFont, dir: 'rtl' });
      runs.push({ text: m[0], font: 'Inter', dir: 'ltr' });
      last = m.index + m[0].length;
    }
    if (last < text.length) runs.push({ text: text.slice(last), font: defaultFont, dir: 'rtl' });
    return runs.length ? runs : [{ text, font: defaultFont, dir: 'rtl' }];
  }

  // Strict screen-visibility helpers (copy ONLY what is actually painted on screen)
  function isClosedDetailsChild(el) {
    const det = el.parentElement && el.parentElement.closest('details:not([open])');
    if (!det) return false;
    const sum = el.closest('summary');
    return !(sum && sum.parentElement === det);
  }
  function intersectRect(a, b) {
    if (!a) return b;
    if (!b) return a;
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right);
    const bottom = Math.min(a.bottom, b.bottom);
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
  function clipForElement(prevClip, r, cs, depth) {
    if (depth === 0) return prevClip;
    const clipX = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
    const clipY = cs.overflowY === 'hidden' || cs.overflowY === 'clip';
    if (!clipX && !clipY) return prevClip;
    const box = {
      left: clipX ? r.left : -1e9,
      right: clipX ? r.right : 1e9,
      top: clipY ? r.top : -1e9,
      bottom: clipY ? r.bottom : 1e9
    };
    return intersectRect(prevClip, box);
  }
  function inlineComputedSvgStyles(liveSvg, clonedSvg) {
    const SHAPE_TAGS = new Set(['svg', 'path', 'circle', 'ellipse', 'rect', 'polygon', 'polyline', 'line', 'text', 'tspan', 'g']);
    const paintToSvg = raw => {
      if (!raw || raw === 'none') return { color: 'none', opacity: null };
      if (/^url\(/i.test(raw)) return { color: raw, opacity: null };
      const c = U.parseColor(raw);
      if (!c) return { color: null, opacity: null };
      return { color: U.toHex(c, false), opacity: c.a < 0.996 ? c.a : null };
    };
    const walkPair = (src, dst) => {
      if (!src || !dst || src.nodeType !== 1 || dst.nodeType !== 1) return;
      const tag = src.tagName.toLowerCase();
      if (tag === 'style') { dst.remove(); return; }
      if (SHAPE_TAGS.has(tag)) {
        const cs = getComputedStyle(src);
        if (cs.display === 'none' || cs.visibility === 'hidden') {
          dst.setAttribute('display', 'none');
          return;
        }
        if (tag !== 'g' && tag !== 'svg') {
          const fill = paintToSvg(cs.fill);
          if (fill.color !== null) dst.setAttribute('fill', fill.color);
          const fOp = parseFloat(cs.fillOpacity);
          const effFOp = fill.opacity !== null ? fill.opacity * (Number.isFinite(fOp) ? fOp : 1) : fOp;
          if (Number.isFinite(effFOp) && effFOp < 0.996) dst.setAttribute('fill-opacity', effFOp.toFixed(3));
          const stroke = paintToSvg(cs.stroke);
          if (stroke.color !== null) dst.setAttribute('stroke', stroke.color);
          const sw = parseFloat(cs.strokeWidth);
          if (stroke.color && stroke.color !== 'none' && Number.isFinite(sw)) dst.setAttribute('stroke-width', String(U.round1(sw)));
          const sOp = parseFloat(cs.strokeOpacity);
          const effSOp = stroke.opacity !== null ? stroke.opacity * (Number.isFinite(sOp) ? sOp : 1) : sOp;
          if (Number.isFinite(effSOp) && effSOp < 0.996) dst.setAttribute('stroke-opacity', effSOp.toFixed(3));
          if (cs.strokeLinecap && cs.strokeLinecap !== 'butt') dst.setAttribute('stroke-linecap', cs.strokeLinecap);
          if (cs.strokeLinejoin && cs.strokeLinejoin !== 'miter') dst.setAttribute('stroke-linejoin', cs.strokeLinejoin);
          if (cs.strokeDasharray && cs.strokeDasharray !== 'none') dst.setAttribute('stroke-dasharray', cs.strokeDasharray);
          if (tag === 'text' || tag === 'tspan') {
            if (cs.fontFamily) dst.setAttribute('font-family', cs.fontFamily.split(',')[0].replace(/['"]/g, '').trim() || 'Inter');
            if (cs.fontSize) dst.setAttribute('font-size', cs.fontSize);
            if (cs.fontWeight) dst.setAttribute('font-weight', cs.fontWeight);
            if (cs.textAnchor && cs.textAnchor !== 'start') dst.setAttribute('text-anchor', cs.textAnchor);
          }
        }
        const op = parseFloat(cs.opacity);
        if (Number.isFinite(op) && op < 0.996) dst.setAttribute('opacity', op.toFixed(3));
      }
      const sKids = src.children || [];
      const dKids = [...(dst.children || [])];
      const len = Math.min(sKids.length, dKids.length);
      for (let i = 0; i < len; i++) walkPair(sKids[i], dKids[i]);
    };
    walkPair(liveSvg, clonedSvg);
  }

  function serializeSvgChildren(svgEl) {
    const ser = new XMLSerializer();
    let out = '';
    for (const ch of svgEl.childNodes) {
      if (ch.nodeType === 1 || ch.nodeType === 3) out += ser.serializeToString(ch);
    }
    return out;
  }
  function getRenderChildNodes(el) {
    if (!el) return [];
    const raw = (el.shadowRoot && el.shadowRoot.childNodes && el.shadowRoot.childNodes.length)
      ? [...el.shadowRoot.childNodes]
      : [...el.childNodes];
    const out = [];
    for (const ch of raw) {
      if (ch && ch.nodeType === 1 && ch.tagName === 'SLOT' && typeof ch.assignedNodes === 'function') {
        const assigned = ch.assignedNodes({ flatten: true });
        if (assigned && assigned.length) { out.push(...assigned); continue; }
      }
      out.push(ch);
    }
    return out;
  }

  function createsStackingContext(cs, parentIsFlexOrGrid) {
    const pos = cs.position;
    if (cs.zIndex !== 'auto' && (pos !== 'static' || parentIsFlexOrGrid)) return true;
    if (parseFloat(cs.opacity) < 0.995) return true;
    if (cs.transform && cs.transform !== 'none') return true;
    if (cs.isolation === 'isolate') return true;
    if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') return true;
    if (cs.filter && cs.filter !== 'none') return true;
    if ((cs.backdropFilter || cs.webkitBackdropFilter) && (cs.backdropFilter || cs.webkitBackdropFilter) !== 'none') return true;
    if (cs.clipPath && cs.clipPath !== 'none') return true;
    if (pos === 'fixed' || pos === 'sticky') return true;
    return false;
  }

  // Max z-index visible outside a non-stacking-context wrapper (e.g. apple.com's .tile-content
  // has position:relative; z-index:auto while its children have z-index:2/3 above the absolute photo).
  // Ignore tiny controls (e.g. a 36px play/pause button inside a 1920px video backdrop) so they never
  // drag the whole opaque backdrop over sibling text!
  function maxExposedZ(el, parentIsFlexOrGrid, rootArea = 0, depth = 0) {
    if (!el || el.nodeType !== 1 || depth > 4 || SKIP_TAGS.has(el.tagName)) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return null;
    const r = el.getBoundingClientRect();
    const area = Math.max(0, r.width * r.height);
    const refArea = depth === 0 ? area : rootArea;
    const isSelfSC = createsStackingContext(cs, parentIsFlexOrGrid);
    if (cs.zIndex !== 'auto' && (cs.position !== 'static' || parentIsFlexOrGrid)) {
      if (depth > 0 && refArea > 40000 && area < refArea * 0.08) return null;
      const z = parseInt(cs.zIndex, 10);
      return Number.isFinite(z) ? z : 0;
    }
    if (isSelfSC) return null;
    const fg = /flex|grid/.test(cs.display);
    let best = null;
    for (const ch of getRenderChildNodes(el)) {
      if (ch.nodeType !== 1) continue;
      const cz = maxExposedZ(ch, fg, refArea, depth + 1);
      if (cz !== null && (best === null || cz > best)) best = cz;
    }
    return best;
  }

  function sortNodesByPaintOrder(nodes, parentCs) {
    if (!nodes || nodes.length < 2) return nodes;
    const parentFG = parentCs ? /flex|grid/.test(parentCs.display) : false;
    const entries = nodes.map((node, domIdx) => {
      if (!node || node.nodeType !== 1) return { node, domIdx, bucket: 1, z: 0 };
      const cs = getComputedStyle(node);
      const pos = cs.position;
      const hasExplicitZ = cs.zIndex !== 'auto' && (pos !== 'static' || parentFG);
      const explicitZ = hasExplicitZ ? (parseInt(cs.zIndex, 10) || 0) : null;
      const exposedZ = (!hasExplicitZ && !createsStackingContext(cs, parentFG)) ? maxExposedZ(node, parentFG) : null;
      const effZ = explicitZ !== null ? explicitZ : exposedZ;
      let bucket = 1, z = 0;
      if (effZ !== null && effZ < 0) { bucket = 0; z = effZ; }
      else if (effZ !== null && effZ > 0) { bucket = 3; z = effZ; }
      else if (pos !== 'static' || hasExplicitZ || createsStackingContext(cs, parentFG)) { bucket = 2; z = 0; }
      else if (cs.float && cs.float !== 'none') { bucket = 2; z = 0; }
      return { node, domIdx, bucket, z };
    });
    entries.sort((a, b) => (a.bucket - b.bucket) || (a.z - b.z) || (a.domIdx - b.domIdx));
    return entries.map(e => e.node);
  }

  function resolveCurrentColor(markup, cs) {
    if (!/currentColor/i.test(markup)) return markup;
    const fg = U.parseColor(cs.color) || { r: 17, g: 24, b: 39, a: 1 };
    return markup.replace(/currentColor/gi, U.toHex(fg, false));
  }

  // ── 1. Improved Editable Layered SVG Exporter ──────────────────
  async function captureSvg(root, opts = {}) {
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const emitProg = (pct, label) => {
      if (onProgress) { try { onProgress(Math.max(1, Math.min(99, Math.round(pct))), label); } catch (_) {} }
    };
    const restore = await preparePageForCapture(root, onProgress);
    const shootEmbeds = typeof opts.shootEmbeds === 'function' ? opts.shootEmbeds : null;
    const loadedFonts = buildLoadedFontMap();
    const totalMedia = Math.max(1, root.querySelectorAll('img,video,canvas,iframe').length);
    const seenFonts = new Set();
    let mediaDone = 0;
    try {
      emitProg(38, loadedFonts.size ? `Picking fonts (${loadedFonts.size} loaded)…` : 'Scanning layers & layout…');
      const rootRect = root.getBoundingClientRect();
      const isFullRootEl = root === document.body || root === document.documentElement;
      const rootCs = getComputedStyle(root);
      const docOverflowHidden = isFullRootEl && (
        getComputedStyle(document.documentElement).overflowY === 'hidden' || rootCs.overflowY === 'hidden'
      );
      const ox = isFullRootEl ? 0 : rootRect.left;
      const oy = isFullRootEl ? 0 : rootRect.top;
      const width = Math.max(1, Math.round(isFullRootEl ? Math.max(rootRect.width, window.innerWidth) : rootRect.width));
      const rootFooterBottom = (() => {
        if (!isFullRootEl) return 0;
        let maxB = 0;
        const nodes = root.querySelectorAll('footer, section, main, [class*="footer" i]');
        for (const n of nodes) {
          if (U.isOwnUi(n)) continue;
          const r = n.getBoundingClientRect();
          if (r.height > 10) maxB = Math.max(maxB, r.bottom + window.scrollY);
        }
        return maxB;
      })();
      const height = Math.max(1, Math.round(
        isFullRootEl
          ? (docOverflowHidden ? Math.max(rootRect.height, window.innerHeight) : Math.max(rootRect.height, document.documentElement.scrollHeight, document.body.scrollHeight, rootFooterBottom, window.innerHeight))
          : rootRect.height
      ));

      const defs = [];
      const usedSvgIds = new Map();
      const uniqSvgId = raw => {
        const base = sanitizeSvgId(raw);
        const n = (usedSvgIds.get(base) || 0) + 1;
        usedSvgIds.set(base, n);
        return n === 1 ? base : `${base}-${n}`;
      };
      const layers = [];
      const imgCache = new Map();
      const missingOrigins = new Set();
      let count = 0;

      async function walk(el, depth, clipRect, fixedClipRect = null) {
        if (count >= MAX_NODES || !el || el.nodeType !== 1 || U.isOwnUi(el)) return '';
        if (SKIP_TAGS.has(el.tagName) || isClosedDetailsChild(el)) return '';
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) return '';

        // display: contents has a 0x0 rect — unwrap straight to its children (super common in Notion/Slack/Radix/React!)
        if (cs.display === 'contents') {
          const parts = [];
          for (const ch of getRenderChildNodes(el)) {
            if (ch.nodeType === 1) {
              const c = await walk(ch, depth, clipRect, fixedClipRect);
              if (c) parts.push(c);
            }
          }
          return parts.join('\n');
        }

        // A position:fixed descendant escapes ancestor overflow:hidden unless an ancestor created a containing block.
        const effClip = (depth > 0 && cs.position === 'fixed') ? fixedClipRect : clipRect;
        const r = el.getBoundingClientRect();
        const clipX = depth > 0 && (cs.overflowX === 'hidden' || cs.overflowX === 'clip');
        const clipY = depth > 0 && (cs.overflowY === 'hidden' || cs.overflowY === 'clip');
        const isZeroBox = r.width < 0.5 || r.height < 0.5;
        if (isZeroBox) {
          // Only drop zero-size nodes that actually clip or have no children; keep overflow:visible anchors (React portals/overlays)!
          if (clipX || clipY || !getRenderChildNodes(el).some(ch => ch.nodeType === 1)) return '';
          const parts = [];
          for (const ch of sortNodesByPaintOrder(getRenderChildNodes(el), cs)) {
            if (ch.nodeType === 1) {
              const c = await walk(ch, depth + 1, effClip, fixedClipRect);
              if (c) parts.push(c);
            }
          }
          return parts.join('\n');
        }

        // Strict per-axis clip intersection: overflow-x: hidden must NEVER drop vertically taller children!
        const vis = effClip ? intersectRect(effClip, r) : r;
        if (vis.width < 1.5 || vis.height < 1.5) return '';
        const isClipper = clipX || clipY;
        if ((clipX && r.width < 2) || (clipY && r.height < 2)) return '';
        const nextClip = clipForElement(effClip, r, cs, depth);
        const createsCBForFixed = depth > 0 && (
          (cs.transform && cs.transform !== 'none') ||
          (cs.filter && cs.filter !== 'none') ||
          (cs.perspective && cs.perspective !== 'none') ||
          /paint|layout|strict|content/.test(cs.contain || '')
        );
        const nextFixedClip = createsCBForFixed ? nextClip : fixedClipRect;

        count++;
        const idNum = count;
        const x = U.round1(r.left - ox);
        const y = U.round1(r.top - oy);
        const w = U.round1(r.width);
        const h = U.round1(r.height);
        // Active SVG-space clip box (clamps emitted geometry so Figma's selection box never overflows!)
        const activeClip = effClip ? {
          x0: effClip.left - ox, y0: effClip.top - oy,
          x1: effClip.right - ox, y1: effClip.bottom - oy
        } : { x0: 0, y0: 0, x1: width, y1: height };
        const rx0 = Math.max(activeClip.x0, x), ry0 = Math.max(activeClip.y0, y);
        const rx1 = Math.min(activeClip.x1, x + w), ry1 = Math.min(activeClip.y1, y + h);
        const rw = U.round1(rx1 - rx0), rh = U.round1(ry1 - ry0);
        const cx = U.round1(rx0), cy = U.round1(ry0);
        const op = parseFloat(cs.opacity);
        const opAttr = op < 0.995 ? ` opacity="${op.toFixed(2)}"` : '';
        const out = [];

        const bg = U.parseColor(cs.backgroundColor);
        const grad = parseGradient(cs.backgroundImage);
        const bgLayers = extractBgLayers(cs);
        const effects = parseEffectsList(cs);
        const filtDef = dropShadowSvgDef(effects, `pl-sh-${idNum}`);
        // Per-side border handling: NEVER draw a full 4-sided box for border-top/border-bottom dividers!
        const bTop = parseFloat(cs.borderTopWidth) || 0;
        const bRight = parseFloat(cs.borderRightWidth) || 0;
        const bBottom = parseFloat(cs.borderBottomWidth) || 0;
        const bLeft = parseFloat(cs.borderLeftWidth) || 0;
        const cTop = bTop > 0 ? U.parseColor(cs.borderTopColor) : null;
        const cRight = bRight > 0 ? U.parseColor(cs.borderRightColor) : null;
        const cBottom = bBottom > 0 ? U.parseColor(cs.borderBottomColor) : null;
        const cLeft = bLeft > 0 ? U.parseColor(cs.borderLeftColor) : null;
        const hexTop = cTop ? U.toHex(cTop, false) : '';
        const uniformBorder = bTop > 0 && cTop &&
          bTop === bRight && bTop === bBottom && bTop === bLeft &&
          cRight && cBottom && cLeft &&
          U.toHex(cRight, false) === hexTop && U.toHex(cBottom, false) === hexTop && U.toHex(cLeft, false) === hexTop &&
          Math.abs((cRight.a ?? 1) - (cTop.a ?? 1)) < 0.02 && Math.abs((cBottom.a ?? 1) - (cTop.a ?? 1)) < 0.02 && Math.abs((cLeft.a ?? 1) - (cTop.a ?? 1)) < 0.02;
        const hasAnySideBorder = !uniformBorder && Boolean(cTop || cRight || cBottom || cLeft);
        const rad = Math.min(rw / 2, rh / 2, resolveCornerRadii(cs, rw, rh)[0]);
        const rx = rad > 0.5 ? ` rx="${U.round1(rad)}" ry="${U.round1(rad)}"` : '';

        // Clipping for overflow hidden / clip (supports X-only, Y-only, and XY clippers!)
        let clipAttr = '';
        if (isClipper) {
          const cpX0 = clipX ? cx : activeClip.x0;
          const cpY0 = clipY ? cy : activeClip.y0;
          const cpX1 = clipX ? cx + rw : activeClip.x1;
          const cpY1 = clipY ? cy + rh : activeClip.y1;
          defs.push(`<clipPath id="pl-cp-${idNum}"><rect x="${U.round1(cpX0)}" y="${U.round1(cpY0)}" width="${U.round1(Math.max(1, cpX1 - cpX0))}" height="${U.round1(Math.max(1, cpY1 - cpY0))}"${clipX && clipY ? rx : ''}/></clipPath>`);
          clipAttr = ` clip-path="url(#pl-cp-${idNum})"`;
        }

        const isEmptyViewportDarkScrim = (cs.position === 'fixed' || cs.position === 'absolute') &&
          bg && bg.r < 45 && bg.g < 45 && bg.b < 45 && bg.a >= 0.12 && bg.a <= 0.92 &&
          w >= window.innerWidth * 0.8 && h >= window.innerHeight * 0.6 &&
          !el.querySelector('img,svg,video,canvas,input,textarea,select,button') &&
          (el.textContent || '').trim().length < 24;
        if (!isEmptyViewportDarkScrim && (bg || grad || uniformBorder) && rw > 0.5 && rh > 0.5) {
          let fill = 'none', fOp = '';
          if (grad) {
            defs.push(gradientSvgDef(grad, `pl-gr-${idNum}`));
            fill = `url(#pl-gr-${idNum})`;
          } else if (bg) {
            fill = U.toHex(bg, false);
            if (bg.a < 0.996) fOp = ` fill-opacity="${bg.a.toFixed(2)}"`;
          }
          let fAttr = '';
          if (filtDef) { defs.push(filtDef); fAttr = ` filter="url(#pl-sh-${idNum})"`; }
          const stroke = uniformBorder
            ? ` stroke="${hexTop}" stroke-width="${bTop}"${(cTop.a ?? 1) < 0.996 ? ` stroke-opacity="${cTop.a.toFixed(2)}"` : ''}`
            : '';
          // Native <circle> only for square 50%/9999px circles; <ellipse> only for explicit percentage ovals (border-radius: 50%);
          // wide px pills (e.g. border-radius: 9999px on buttons/dropdowns) MUST stay <rect rx="h/2" ry="h/2"> stadium pills!
          // IMPORTANT: always evaluate shape geometry on the TRUE unclipped box (x, y, w, h) and apply a <clipPath>
          // when crossing activeClip, so partially clipped circles NEVER squish into distorted tall ovals!
          const uRad = Math.min(w / 2, h / 2, resolveCornerRadii(cs, w, h)[0]);
          const uRx = uRad > 0.5 ? ` rx="${U.round1(uRad)}" ry="${U.round1(uRad)}"` : '';
          const rawRadTok = String(cs.borderTopLeftRadius || '').trim().split(/\s+/)[0] || '';
          const isPctOval = rawRadTok.endsWith('%') && parseFloat(rawRadTok) >= 49;
          const isSquare = Math.abs(w - h) <= 2;
          const isFullRad = uRad >= Math.min(w, h) / 2 - 1.5 && w >= 4 && h >= 4;
          const crossesClip = x < activeClip.x0 - 0.5 || y < activeClip.y0 - 0.5 || x + w > activeClip.x1 + 0.5 || y + h > activeClip.y1 + 0.5;
          let shapeClip = clipAttr;
          if (crossesClip && !shapeClip) {
            defs.push(`<clipPath id="pl-ec-${idNum}"><rect x="${cx}" y="${cy}" width="${rw}" height="${rh}"/></clipPath>`);
            shapeClip = ` clip-path="url(#pl-ec-${idNum})"`;
          }
          if (isFullRad && isSquare) {
            const ecx = U.round1(x + w / 2), ecy = U.round1(y + h / 2);
            out.push(`  <circle cx="${ecx}" cy="${ecy}" r="${U.round1((w + h) / 4)}" fill="${fill}"${fOp}${stroke}${fAttr}${shapeClip}/>`);
          } else if (isFullRad && isPctOval) {
            const ecx = U.round1(x + w / 2), ecy = U.round1(y + h / 2);
            out.push(`  <ellipse cx="${ecx}" cy="${ecy}" rx="${U.round1(w / 2)}" ry="${U.round1(h / 2)}" fill="${fill}"${fOp}${stroke}${fAttr}${shapeClip}/>`);
          } else if (crossesClip) {
            out.push(`  <rect x="${x}" y="${y}" width="${w}" height="${h}"${uRx} fill="${fill}"${fOp}${stroke}${fAttr}${shapeClip}/>`);
          } else {
            out.push(`  <rect x="${cx}" y="${cy}" width="${rw}" height="${rh}"${rx} fill="${fill}"${fOp}${stroke}${fAttr}/>`);
          }
        }
        if (hasAnySideBorder) {
          const emitSide = (x1, y1, x2, y2, sw, col) => {
            if (!col || sw <= 0) return;
            const lx1 = Math.max(activeClip.x0, Math.min(activeClip.x1, x1));
            const lx2 = Math.max(activeClip.x0, Math.min(activeClip.x1, x2));
            const ly1 = Math.max(activeClip.y0, Math.min(activeClip.y1, y1));
            const ly2 = Math.max(activeClip.y0, Math.min(activeClip.y1, y2));
            if (Math.abs(lx2 - lx1) < 0.5 && Math.abs(ly2 - ly1) < 0.5) return;
            const sOp = (col.a ?? 1) < 0.996 ? ` stroke-opacity="${col.a.toFixed(2)}"` : '';
            out.push(`  <line x1="${U.round1(lx1)}" y1="${U.round1(ly1)}" x2="${U.round1(lx2)}" y2="${U.round1(ly2)}" stroke="${U.toHex(col, false)}" stroke-width="${sw}"${sOp}/>`);
          };
          if (cTop && y >= activeClip.y0 - bTop && y <= activeClip.y1 + bTop) emitSide(x, y + bTop / 2, x + w, y + bTop / 2, bTop, cTop);
          if (cRight && x + w >= activeClip.x0 - bRight && x + w <= activeClip.x1 + bRight) emitSide(x + w - bRight / 2, y, x + w - bRight / 2, y + h, bRight, cRight);
          if (cBottom && y + h >= activeClip.y0 - bBottom && y + h <= activeClip.y1 + bBottom) emitSide(x, y + h - bBottom / 2, x + w, y + h - bBottom / 2, bBottom, cBottom);
          if (cLeft && x >= activeClip.x0 - bLeft && x <= activeClip.x1 + bLeft) emitSide(x + bLeft / 2, y, x + bLeft / 2, y + h, bLeft, cLeft);
        }

        if (bgLayers.length) {
          let bgClipAdded = false;
          for (const layer of bgLayers) {
            const dataUrl = await urlToDataUrl(layer.url, imgCache);
            if (!dataUrl) continue;
            const szLow = layer.size.toLowerCase();
            if (szLow === 'cover' || szLow === 'contain') {
              const par = szLow === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice';
              const cropped = await cropDataUrlToClip(dataUrl, x, y, w, h, activeClip.x0, activeClip.y0, activeClip.x1, activeClip.y1, par);
              if (cropped) out.push(`  <image x="${cropped.x}" y="${cropped.y}" width="${cropped.w}" height="${cropped.h}" href="${escXml(cropped.dataUrl)}" preserveAspectRatio="none"${clipAttr}/>`);
            } else {
              const { nw, nh } = await measureDataUrlSize(dataUrl);
              const aspect = (nw > 0 && nh > 0) ? (nw / nh) : 1;
              const [swTok, shTok] = layer.size.split(/\s+/);
              let lw = 0, lh = 0;
              if (!swTok || swTok === 'auto') lw = 0;
              else if (swTok.endsWith('%')) lw = (parseFloat(swTok) / 100) * w;
              else lw = parseFloat(swTok) || 0;
              if (!shTok || shTok === 'auto') lh = 0;
              else if (shTok.endsWith('%')) lh = (parseFloat(shTok) / 100) * h;
              else lh = parseFloat(shTok) || 0;
              if (lw > 0 && lh === 0) lh = lw / aspect;
              else if (lh > 0 && lw === 0) lw = lh * aspect;
              else if (lw === 0 && lh === 0) { lw = nw || w; lh = nh || h; }
              const [pxTok, pyTok] = parseBgPositionPair(layer.position);
              const lx = x + evalBgDim(pxTok, w, lw);
              const ly = y + evalBgDim(pyTok, h, lh);
              if (lx + lw < activeClip.x0 || lx > activeClip.x1 || ly + lh < activeClip.y0 || ly > activeClip.y1) continue;
              const layerClip = clipAttr || ` clip-path="url(#pl-bgc-${idNum})"`;
              if (!clipAttr && !bgClipAdded) { defs.push(`<clipPath id="pl-bgc-${idNum}"><rect x="${cx}" y="${cy}" width="${rw}" height="${rh}"${rx}/></clipPath>`); bgClipAdded = true; }
              out.push(`  <image x="${U.round1(lx)}" y="${U.round1(ly)}" width="${U.round1(lw)}" height="${U.round1(lh)}" href="${escXml(dataUrl)}" preserveAspectRatio="xMidYMid meet"${layerClip}/>`);
            }
          }
        }

        if (el.tagName.toLowerCase() === 'svg') {
          if (rw <= 0.5 || rh <= 0.5) return '';
          const clone = el.cloneNode(true);
          inlineComputedSvgStyles(el, clone);
          inlineExternalUseRefs(clone);
          const vb = clone.getAttribute('viewBox') || el.getAttribute('viewBox') || `0 0 ${w} ${h}`;
          const inner = resolveCurrentColor(serializeSvgChildren(clone), cs);
          let svgClip = opAttr;
          if (rx0 > x + 0.5 || ry0 > y + 0.5 || rx1 < x + w - 0.5 || ry1 < y + h - 0.5) {
            defs.push(`<clipPath id="pl-sc-${idNum}"><rect x="${cx}" y="${cy}" width="${rw}" height="${rh}"/></clipPath>`);
            svgClip += ` clip-path="url(#pl-sc-${idNum})"`;
          }
          out.push(`  <svg x="${cx}" y="${cy}" width="${rw}" height="${rh}" viewBox="${escXml(vb)}" preserveAspectRatio="xMidYMid meet"${opAttr}>${inner}</svg>`);
          return `<g id="${escXml(uniqSvgId(nameOf(el)))}"${svgClip}>\n${out.join('\n')}\n</g>`;
        }

        if (el.tagName === 'IFRAME') {
          if (w < 60 || h < 40 || rw <= 1 || rh <= 1) return '';
          mediaDone++;
          emitProg(40 + Math.min(1, mediaDone / totalMedia) * 44, 'Capturing live map / embed…');
          const srcUrl = el.src || '';
          const dataUrl = shootEmbeds ? await shootEmbeds(el) : null;
          if (dataUrl) {
            const cropped = await cropDataUrlToClip(dataUrl, x, y, w, h, activeClip.x0, activeClip.y0, activeClip.x1, activeClip.y1, 'xMidYMid slice');
            if (cropped) {
              const wasCropped = cropped.dataUrl !== dataUrl;
              if (rad > 0.5 && !clipAttr && !wasCropped) {
                defs.push(`<clipPath id="pl-ic-${idNum}"><rect x="${cropped.x}" y="${cropped.y}" width="${cropped.w}" height="${cropped.h}"${rx}/></clipPath>`);
                clipAttr = ` clip-path="url(#pl-ic-${idNum})"`;
              }
              const imgTag = `  <image x="${cropped.x}" y="${cropped.y}" width="${cropped.w}" height="${cropped.h}" href="${escXml(cropped.dataUrl)}" preserveAspectRatio="${wasCropped ? 'none' : 'xMidYMid slice'}"${clipAttr}/>`;
              out.push(/^https?:\/\//i.test(srcUrl) ? `  <a href="${escXml(srcUrl)}" target="_blank">${imgTag}</a>` : imgTag);
            }
          } else {
            let host = 'Embedded content';
            try { if (srcUrl) host = new URL(srcUrl).hostname; } catch (_) {}
            out.push(`  <rect x="${cx}" y="${cy}" width="${rw}" height="${rh}"${rx} fill="#F3F4F6" stroke="#D1D5DB" stroke-width="1"/>`);
            out.push(`  <text x="${U.round1(cx + rw / 2)}" y="${U.round1(cy + rh / 2)}" text-anchor="middle" font-family="Inter" font-size="14" font-weight="500" fill="#4B5563">${escXml(host)}</text>`);
          }
          return `<g id="${escXml(uniqSvgId(`EMBED-${nameOf(el)}`))}"${opAttr}>\n${out.join('\n')}\n</g>`;
        }

        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
          const isPass = el.tagName === 'INPUT' && el.type === 'password';
          const isCheck = el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio' || el.type === 'hidden');
          if (!isCheck) {
            let txt = '';
            let isPlaceholder = false;
            if (el.tagName === 'SELECT') {
              txt = el.options && el.selectedIndex >= 0 ? (el.options[el.selectedIndex].text || '') : '';
            } else if (isPass) {
              txt = '•'.repeat(Math.min(20, (el.value || '').length));
            } else if (el.value) {
              txt = String(el.value);
            } else if (el.placeholder) {
              txt = String(el.placeholder);
              isPlaceholder = true;
            }
            if (txt.trim()) {
              const spec = resolveFontSpec(cs, txt, loadedFonts);
              const nSize = parseFloat(cs.fontSize) || 14;
              const pl = parseFloat(cs.paddingLeft) || 8;
              const pt = parseFloat(cs.paddingTop) || 0;
              const fg = isPlaceholder ? { r: 148, g: 163, b: 184, a: 1 } : (U.parseColor(cs.color) || { r: 17, g: 24, b: 39, a: 1 });
              const ty = el.tagName === 'TEXTAREA'
                ? U.round1(y + pt + nSize * 1.1)
                : U.round1(y + h / 2 + nSize * 0.35);
              out.push(`  <text x="${U.round1(x + pl)}" y="${ty}" font-family="${escXml(spec.family)}" font-size="${U.round1(nSize)}" font-weight="${spec.weight}" fill="${U.toHex(fg, false)}">${escXml(txt.trim().slice(0, 140))}</text>`);
            }
          }
          return out.length ? `<g id="${escXml(uniqSvgId(nameOf(el)))}"${opAttr}${clipAttr}>\n${out.join('\n')}\n</g>` : '';
        }

        if (el.tagName === 'IMG' || el.tagName === 'VIDEO' || el.tagName === 'CANVAS') {
          const isVid = el.tagName === 'VIDEO';
          mediaDone++;
          emitProg(40 + Math.min(1, mediaDone / totalMedia) * 44, `Capturing ${isVid ? 'video' : el.tagName === 'CANVAS' ? 'canvas' : 'images'} (${mediaDone}/${totalMedia})…`);
          let dataUrl = await mediaElToDataUrl(el, imgCache, missingOrigins);
          if (!dataUrl && (el.tagName === 'CANVAS' || el.tagName === 'IMG') && shootEmbeds && w >= 16 && h >= 16) {
            dataUrl = await shootEmbeds(el);
          }
          const videoSrc = isVid ? (el.currentSrc || el.src || (el.querySelector('source') && el.querySelector('source').src) || '') : '';
          if (dataUrl) {
            const par = cs.objectFit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice';
            const cropped = await cropDataUrlToClip(dataUrl, x, y, w, h, activeClip.x0, activeClip.y0, activeClip.x1, activeClip.y1, par);
            if (cropped) {
              const wasCropped = cropped.dataUrl !== dataUrl;
              if (rad > 0.5 && !clipAttr && !wasCropped) {
                defs.push(`<clipPath id="pl-ic-${idNum}"><rect x="${cropped.x}" y="${cropped.y}" width="${cropped.w}" height="${cropped.h}"${rx}/></clipPath>`);
                clipAttr = ` clip-path="url(#pl-ic-${idNum})"`;
              }
              const imgTag = `  <image x="${cropped.x}" y="${cropped.y}" width="${cropped.w}" height="${cropped.h}" href="${escXml(cropped.dataUrl)}" preserveAspectRatio="${wasCropped ? 'none' : par}"${clipAttr}/>`;
              if (isVid && /^https?:\/\//i.test(videoSrc)) {
                out.push(`  <a href="${escXml(videoSrc)}" target="_blank">${imgTag}</a>`);
              } else {
                out.push(imgTag);
              }
            }
          } else if (rw > 0.5 && rh > 0.5) {
            out.push(`  <rect x="${cx}" y="${cy}" width="${rw}" height="${rh}"${rx} fill="#E5E7EB"/>`);
          }
          // Show subtle play pill badge only for interactive player videos (controls or non-backdrop),
          // never covering full-bleed silent hero background loops like apple.com's autoplay banners.
          const isBgLoop = (el.hasAttribute('muted') || el.muted) && (el.hasAttribute('loop') || el.loop || (w >= 900 && !el.hasAttribute('controls')));
          if (isVid && !isBgLoop && w >= 60 && h >= 40) {
            const bx = U.round1(x + w - 34), by = U.round1(y + h - 26);
            out.push(`  <g id="video-badge"><rect x="${bx}" y="${by}" width="26" height="18" rx="9" fill="#000000" fill-opacity="0.62"/><polygon points="${U.round1(bx + 10)},${U.round1(by + 5)} ${U.round1(bx + 10)},${U.round1(by + 13)} ${U.round1(bx + 18)},${U.round1(by + 9)}" fill="#FFFFFF"/></g>`);
          }
          const layerLabel = isVid ? `VIDEO-${U.realFileName(videoSrc || 'video.mp4', 'video.mp4')}` : nameOf(el);
          return `<g id="${escXml(uniqSvgId(layerLabel))}"${opAttr}>\n${out.join('\n')}\n</g>`;
        }

        const isRtl = cs.direction === 'rtl';
        const font = mapFont(cs.fontFamily);
        const fSize = parseFloat(cs.fontSize) || 16;
        const fWeight = parseInt(cs.fontWeight, 10) || 400;
        const fg = U.parseColor(cs.color) || { r: 17, g: 24, b: 39, a: 1 };
        const lsVal = cs.letterSpacing && cs.letterSpacing !== 'normal' ? ` letter-spacing="${U.round1(parseFloat(cs.letterSpacing) || 0)}"` : '';
        const textAlign = cs.textAlign || 'left';

        // Split text node into exact browser-wrapped visual lines via word-range rects
        function emitWrappedTextNode(textNode, nodeCs, ox2, oy2) {
          const rawFull = textNode.textContent;
          if (!rawFull || !rawFull.trim()) return [];
          const spec = resolveFontSpec(nodeCs, rawFull, loadedFonts);
          if (!seenFonts.has(spec.family)) {
            seenFonts.add(spec.family);
            if (seenFonts.size <= 4) emitProg(40 + Math.min(1, mediaDone / totalMedia) * 44, `Matching font: ${spec.family}…`);
          }
          const nSize = parseFloat(nodeCs.fontSize) || 16;
          const nColor = U.parseColor(nodeCs.color) || { r: 17, g: 24, b: 39, a: 1 };
          const nLs = nodeCs.letterSpacing && nodeCs.letterSpacing !== 'normal' ? ` letter-spacing="${U.round1(parseFloat(nodeCs.letterSpacing) || 0)}"` : '';
          const nWs = nodeCs.wordSpacing && nodeCs.wordSpacing !== 'normal' && Math.abs(parseFloat(nodeCs.wordSpacing) || 0) > 0.1 ? ` word-spacing="${U.round1(parseFloat(nodeCs.wordSpacing) || 0)}"` : '';
          const nStyle = spec.italic ? ' font-style="italic"' : '';
          const nDec = /line-through/.test(nodeCs.textDecorationLine) ? ' text-decoration="line-through"' : /underline/.test(nodeCs.textDecorationLine) ? ' text-decoration="underline"' : '';
          const nRtl = nodeCs.direction === 'rtl';
          const nAlign = nodeCs.textAlign || 'left';
          const anchor = nAlign === 'center' ? 'middle' : (nAlign === 'right' || nAlign === 'end' || (nRtl && nAlign === 'start')) ? 'end' : 'start';

          const lines = [];
          const rg = document.createRange();
          const wordRe = /\S+/g;
          let m;
          while ((m = wordRe.exec(rawFull))) {
            rg.setStart(textNode, m.index);
            rg.setEnd(textNode, m.index + m[0].length);
            const rects = [...rg.getClientRects()].filter(tr => tr.width > 0.3 && tr.height > 0.3);
            if (!rects.length) continue;
            const wr = rects[0];
            const midY = wr.top + wr.height / 2;
            const last = lines[lines.length - 1];
            if (last && Math.abs(midY - last.midY) < Math.max(4, wr.height * 0.45)) {
              last.words.push(m[0]);
              last.left = Math.min(last.left, wr.left);
              last.right = Math.max(last.right, wr.right);
              last.top = Math.min(last.top, wr.top);
            } else {
              lines.push({ midY, top: wr.top, left: wr.left, right: wr.right, words: [m[0]] });
            }
          }
          return lines.filter(ln => {
            const c = nextClip || effClip;
            if (!c) return true;
            const lh = Math.max(8, nSize * 1.15);
            const ovY = Math.min(c.bottom, ln.top + lh) - Math.max(c.top, ln.top);
            const ovX = Math.min(c.right, ln.right) - Math.max(c.left, ln.left);
            return ovY >= lh * 0.45 && ovX >= 2;
          }).map(ln => {
            const lineTxt = applyTextTransform(ln.words.join(' '), nodeCs.textTransform);
            const tx = anchor === 'middle' ? U.round1((ln.left + ln.right) / 2 - ox2) : anchor === 'end' ? U.round1(ln.right - ox2) : U.round1(ln.left - ox2);
            // Range.top is already the font-box top. Adding half-leading here
            // would shift SVG text down a second time.
            const base = rangeTextMetrics(nodeCs).ascent;
            const ty = U.round1(ln.top - oy2 + (Number.isFinite(base) ? base : nSize * 0.85));
            return `  <text x="${tx}" y="${ty}" text-anchor="${anchor}"${nLs}${nWs}${nStyle}${nDec}${nRtl ? ' direction="rtl"' : ''} font-family="${escXml(spec.family)}" font-size="${U.round1(nSize)}" font-weight="${spec.weight}" fill="${U.toHex(nColor, false)}">${escXml(lineTxt)}</text>`;
          });
        }

        // Emit exact visual lines for pure text blocks (prevents card overflow & keeps inline strike/colors separate!)
        if (isPureTextBlock(el)) {
          const walkText = (node) => {
            if (node.nodeType === 3) {
              const pcs = node.parentElement ? getComputedStyle(node.parentElement) : cs;
              emitWrappedTextNode(node, pcs, ox, oy).forEach(t => out.push(t));
            } else if (node.nodeType === 1 && !SKIP_TAGS.has(node.tagName)) {
              const ccs = getComputedStyle(node);
              if (ccs.display === 'none' || ccs.visibility === 'hidden' || parseFloat(ccs.opacity) <= 0.01) return;
              for (const sub of node.childNodes) walkText(sub);
            }
          };
          walkText(el);
          return out.length ? `<g id="${escXml(uniqSvgId(nameOf(el)))}"${opAttr}${clipAttr}>\n${out.join('\n')}\n</g>` : '';
        }

        for (const ch of sortNodesByPaintOrder(getRenderChildNodes(el), cs)) {
          if (ch.nodeType === 3) {
            emitWrappedTextNode(ch, cs, ox, oy).forEach(t => out.push(t));
          } else if (ch.nodeType === 1) {
            const childSvg = await walk(ch, depth + 1, nextClip, nextFixedClip);
            if (childSvg) out.push(childSvg);
          }
        }

        if (!out.length) return '';
        return `<g id="${escXml(uniqSvgId(nameOf(el)))}"${opAttr}${clipAttr}>\n${out.join('\n')}\n</g>`;
      }

      const rootClip = isFullRootEl ? { left: 0, top: 0, right: width, bottom: height, width, height } : null;
      const content = await walk(root, 0, rootClip, rootClip);
      emitProg(88, `Packing ${count} editable layers…`);
      if (content) {
        if (isFullRootEl) {
          defs.push(`<clipPath id="pl-root-cp"><rect x="0" y="0" width="${width}" height="${height}"/></clipPath>`);
          layers.push(`<g id="Page" clip-path="url(#pl-root-cp)">\n${content}\n</g>`);
        } else {
          layers.push(content);
        }
      }

      // Resolve the REAL background color or gradient (dark, colored, or light — never blindly white!)
      const isDarkUi = (() => {
        const docCs = getComputedStyle(document.documentElement);
        const rCs = getComputedStyle(root);
        const fg = U.parseColor(rCs.color);
        return /dark/.test(docCs.colorScheme || '') && fg && U.luminance(fg) > 0.65;
      })();
      const bgFallback = isDarkUi ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
      const rootGrad = parseGradient(getComputedStyle(root).backgroundImage) ||
        (isFullRootEl ? parseGradient(getComputedStyle(document.documentElement).backgroundImage) : null);
      const explicitRootBg = U.parseColor(getComputedStyle(root).backgroundColor) ||
        (isFullRootEl ? U.parseColor(getComputedStyle(document.documentElement).backgroundColor) : null);
      const bg = U.effectiveBackdrop(root) || explicitRootBg || bgFallback;
      let bgRect;
      if (rootGrad && (!explicitRootBg || explicitRootBg.a < 0.99)) {
        defs.push(gradientSvgDef(rootGrad, 'pl-root-bg-grad'));
        bgRect = `<rect id="Background" x="0" y="0" width="${width}" height="${height}" fill="url(#pl-root-bg-grad)"/>`;
      } else {
        bgRect = `<rect id="Background" x="0" y="0" width="${width}" height="${height}" fill="${U.toHex(bg, false)}"/>`;
      }
      const svg = [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
        defs.length ? `<defs>\n${defs.join('\n')}\n</defs>` : '',
        bgRect,
        layers.join('\n'),
        '</svg>'
      ].filter(Boolean).join('\n');

      const textCount = ((content || '').match(/<text\b/gi) || []).length;
      const imgCount = ((content || '').match(/<image\b/gi) || []).length;
      const vecCount = ((content || '').match(/<(?:path|line|polygon|circle|ellipse|polyline|use)\b/gi) || []).length;
      const rectCount = ((content || '').match(/<rect\b/gi) || []).length;
      const isFullRoot = root === document.body || root === document.documentElement;
      const hasNonRect = textCount > 0 || imgCount > 0 || vecCount > 0;
      const painted = !!content && (hasNonRect || (isFullRoot ? rectCount >= 3 : rectCount >= 1));
      const diag = { rootTag: root.tagName, w: width, h: height, nodes: count, texts: textCount, imgs: imgCount, vectors: vecCount, rects: rectCount };
      return { svg, width, height, nodes: count, painted, diag, needsOrigins: [...missingOrigins] };
    } finally {
      restore();
    }
  }

  // ── 2. Exact-Fidelity Auto-Layout JSON Exporter (for Figma Plugin) ──
  const BLEND_MAP = {
    normal: 'NORMAL', multiply: 'MULTIPLY', screen: 'SCREEN', overlay: 'OVERLAY',
    darken: 'DARKEN', lighten: 'LIGHTEN', 'color-dodge': 'COLOR_DODGE', 'color-burn': 'COLOR_BURN',
    'hard-light': 'HARD_LIGHT', 'soft-light': 'SOFT_LIGHT', difference: 'DIFFERENCE',
    exclusion: 'EXCLUSION', hue: 'HUE', saturation: 'SATURATION', color: 'COLOR', luminosity: 'LUMINOSITY'
  };

  function mapPrimaryAlign(jc) {
    if (/space-between|space-around|space-evenly/.test(jc)) return 'SPACE_BETWEEN';
    if (/center/.test(jc)) return 'CENTER';
    if (/end/.test(jc)) return 'MAX';
    return 'MIN';
  }
  function mapCounterAlign(ai) {
    if (/center/.test(ai)) return 'CENTER';
    if (/end/.test(ai)) return 'MAX';
    if (/baseline/.test(ai)) return 'BASELINE';
    return 'MIN';
  }

  // Simulation-verified Auto Layout:
  // 1) Lifts small overlapping sibling badges/overlays to layoutPositioning: 'ABSOLUTE'
  // 2) Simulates predicted child positions via padding/gap/align and verifies max error
  //    (main <= 2.2px, cross <= 2.6px); falls back to layoutMode: 'NONE' if violated.
  function simulateLayout(flow, mode, pad, gap, pAlign, cAlign, frameW, frameH) {
    if (!flow.length || flow.length > 200) return true;
    const horiz = mode === 'HORIZONTAL';
    const sorted = [...flow].sort((a, b) => horiz ? (a.x - b.x) : (a.y - b.y));
    const mainStart = horiz ? pad.l : pad.t;
    const mainEnd = horiz ? pad.r : pad.b;
    const crossStart = horiz ? pad.t : pad.l;
    const crossEnd = horiz ? pad.b : pad.r;
    const frameMain = horiz ? frameW : frameH;
    const frameCross = horiz ? frameH : frameW;
    const availMain = Math.max(0, frameMain - mainStart - mainEnd);
    const availCross = Math.max(0, frameCross - crossStart - crossEnd);
    const totalKids = sorted.reduce((s, k) => s + (horiz ? k.w : k.h), 0);
    const effGap = (pAlign === 'SPACE_BETWEEN' && sorted.length > 1)
      ? Math.max(0, (availMain - totalKids) / (sorted.length - 1))
      : gap;
    const usedMain = totalKids + effGap * Math.max(0, sorted.length - 1);
    let cursor = mainStart;
    if (pAlign === 'CENTER') cursor += (availMain - usedMain) / 2;
    else if (pAlign === 'MAX') cursor += availMain - usedMain;

    let maxMainErr = 0, maxCrossErr = 0;
    for (const k of sorted) {
      const km = horiz ? k.w : k.h;
      const kc = horiz ? k.h : k.w;
      const actualM = horiz ? k.x : k.y;
      const actualC = horiz ? k.y : k.x;
      let predC = crossStart;
      if (cAlign === 'CENTER') predC += (availCross - kc) / 2;
      else if (cAlign === 'MAX') predC += availCross - kc;
      maxMainErr = Math.max(maxMainErr, Math.abs(actualM - cursor));
      maxCrossErr = Math.max(maxCrossErr, Math.abs(actualC - predC));
      cursor += km + effGap;
    }
    return maxMainErr <= 2.2 && maxCrossErr <= 2.6;
  }

  function inferSafeLayout(el, cs, kids, frameW = 0, frameH = 0) {
    const NONE = { layoutMode: 'NONE', layoutWrap: 'NO_WRAP', itemSpacing: 0, counterAxisSpacing: 0, primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN', fellBack: true };
    // Measured text lines are positioned in the browser's coordinate space.
    // A flow layout here would omit their space and reposition other children.
    if (kids.some(k => k.type === 'TEXT' && k.visualLine)) return NONE;
    const flow = kids.filter(k => k.layoutPositioning !== 'ABSOLUTE');
    if (!flow.length) return NONE;
    const d = cs.display;
    const isFlex = d === 'flex' || d === 'inline-flex';
    const isGrid = d === 'grid' || d === 'inline-grid';

    // Lift overlapping smaller siblings to ABSOLUTE instead of abandoning Auto Layout on the frame
    if (flow.length >= 2) {
      for (let i = 0; i < flow.length; i++) {
        for (let j = i + 1; j < flow.length; j++) {
          const a = flow[i], b = flow[j];
          if (a.layoutPositioning === 'ABSOLUTE' || b.layoutPositioning === 'ABSOLUTE') continue;
          const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
          const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          if (ox > 4 && oy > 4) {
            const areaA = Math.max(1, a.w * a.h), areaB = Math.max(1, b.w * b.h);
            const overlapArea = ox * oy;
            if (overlapArea / Math.min(areaA, areaB) > 0.04) {
              const smaller = areaA <= areaB ? a : b;
              smaller.layoutPositioning = 'ABSOLUTE';
            }
          }
        }
      }
    }

    const activeFlow = kids.filter(k => k.layoutPositioning !== 'ABSOLUTE');
    if (!activeFlow.length) return NONE;
    const pad = {
      t: Math.max(0, parseFloat(cs.paddingTop) || 0),
      r: Math.max(0, parseFloat(cs.paddingRight) || 0),
      b: Math.max(0, parseFloat(cs.paddingBottom) || 0),
      l: Math.max(0, parseFloat(cs.paddingLeft) || 0)
    };

    if (isFlex) {
      const horiz = cs.flexDirection.startsWith('row');
      const wrap = cs.flexWrap === 'wrap' || cs.flexWrap === 'wrap-reverse' ? 'WRAP' : 'NO_WRAP';
      const itemSpacing = Math.max(0, U.round1(parseFloat(horiz ? cs.columnGap : cs.rowGap) || parseFloat(cs.gap) || 0));
      const counterAxisSpacing = Math.max(0, U.round1(parseFloat(horiz ? cs.rowGap : cs.columnGap) || 0));
      const pAlign = mapPrimaryAlign(cs.justifyContent || '');
      const cAlign = mapCounterAlign(cs.alignItems || '');
      const mode = horiz ? 'HORIZONTAL' : 'VERTICAL';
      const ok = wrap !== 'WRAP' && (!frameW || simulateLayout(activeFlow, mode, pad, itemSpacing, pAlign, cAlign, frameW, frameH));
      if (!ok) return NONE;
      return { layoutMode: mode, layoutWrap: wrap, itemSpacing, counterAxisSpacing, primaryAxisAlignItems: pAlign, counterAxisAlignItems: cAlign, fellBack: false };
    }

    if (isGrid && activeFlow.length >= 2) {
      const cols = cs.gridTemplateColumns && cs.gridTemplateColumns !== 'none'
        ? cs.gridTemplateColumns.split(/\s+/).filter(Boolean).length
        : 1;
      const horiz = cols > 1;
      const wrap = horiz && activeFlow.length > cols ? 'WRAP' : 'NO_WRAP';
      const itemSpacing = Math.max(0, U.round1(parseFloat(horiz ? cs.columnGap : cs.rowGap) || parseFloat(cs.gap) || 0));
      const counterAxisSpacing = Math.max(0, U.round1(parseFloat(horiz ? cs.rowGap : cs.columnGap) || 0));
      const pAlign = mapPrimaryAlign(cs.justifyContent || cs.justifyItems || '');
      const cAlign = mapCounterAlign(cs.alignItems || '');
      const mode = horiz ? 'HORIZONTAL' : 'VERTICAL';
      const ok = wrap !== 'WRAP' && (!frameW || simulateLayout(activeFlow, mode, pad, itemSpacing, pAlign, cAlign, frameW, frameH));
      if (!ok) return NONE;
      return { layoutMode: mode, layoutWrap: wrap, itemSpacing, counterAxisSpacing, primaryAxisAlignItems: pAlign, counterAxisAlignItems: cAlign, fellBack: false };
    }

    return NONE;
  }

  async function captureLayoutJson(root, opts = {}) {
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const emitProg = (pct, label) => {
      if (onProgress) { try { onProgress(Math.max(1, Math.min(99, Math.round(pct))), label); } catch (_) {} }
    };
    const restore = await preparePageForCapture(root, onProgress);
    const shootMany = typeof opts.shootMany === 'function' ? opts.shootMany : null;
    const shootEmbeds = typeof opts.shootEmbeds === 'function' ? opts.shootEmbeds : null;
    const loadedFonts = buildLoadedFontMap();
    const totalMedia = Math.max(1, root.querySelectorAll('img,video,canvas,iframe').length);
    let mediaDone = 0;
    const taintedEls = [];
    const shapeBudget = opts.rtlShapes ? { remaining: 12000 } : null;
    try {
      const rootRect = root.getBoundingClientRect();
      const isFullRootEl = root === document.body || root === document.documentElement;
      const rootCs = getComputedStyle(root);
      const docOverflowHidden = isFullRootEl && (
        getComputedStyle(document.documentElement).overflowY === 'hidden' || rootCs.overflowY === 'hidden'
      );
      const ox = isFullRootEl ? 0 : rootRect.left;
      const oy = isFullRootEl ? 0 : rootRect.top;
      const rootW = Math.max(1, Math.round(isFullRootEl ? Math.max(rootRect.width, window.innerWidth) : rootRect.width));
      const rootH = Math.max(1, Math.round(
        isFullRootEl
          ? (docOverflowHidden ? Math.max(rootRect.height, window.innerHeight) : Math.max(rootRect.height, document.documentElement.scrollHeight, window.innerHeight))
          : rootRect.height
      ));
      const imgCache = new Map();
      const missingOrigins = new Set();
      let count = 0;

      async function walk(el, parentRect, depth, clipRect, fixedClipRect = null) {
        if (count >= MAX_NODES || !el || el.nodeType !== 1 || U.isOwnUi(el)) return null;
        if (SKIP_TAGS.has(el.tagName) || isClosedDetailsChild(el)) return null;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) return null;
        if (cs.display === 'contents') {
          const flat = [];
          for (const ch of getRenderChildNodes(el)) {
            if (ch.nodeType === 1) {
              const kn = await walk(ch, parentRect, depth, clipRect, fixedClipRect);
              if (Array.isArray(kn)) flat.push(...kn);
              else if (kn) flat.push(kn);
            }
          }
          return flat;
        }
        const effClip = (depth > 0 && cs.position === 'fixed') ? fixedClipRect : clipRect;
        const r = el.getBoundingClientRect();
        const clipX = depth > 0 && (cs.overflowX === 'hidden' || cs.overflowX === 'clip');
        const clipY = depth > 0 && (cs.overflowY === 'hidden' || cs.overflowY === 'clip');
        if (r.width < 0.5 || r.height < 0.5) {
          if (clipX || clipY || !getRenderChildNodes(el).some(ch => ch.nodeType === 1)) return null;
          const flat = [];
          for (const ch of sortNodesByPaintOrder(getRenderChildNodes(el), cs)) {
            if (ch.nodeType === 1) {
              const kn = await walk(ch, parentRect, depth + 1, effClip, fixedClipRect);
              if (Array.isArray(kn)) flat.push(...kn);
              else if (kn) flat.push(kn);
            }
          }
          return flat;
        }
        const vis = effClip ? intersectRect(effClip, r) : r;
        if (vis.width < 1.5 || vis.height < 1.5) return null;
        if ((clipX && r.width < 2) || (clipY && r.height < 2)) return null;
        const nextClip = clipForElement(effClip, r, cs, depth);
        const createsCBForFixed = depth > 0 && (
          (cs.transform && cs.transform !== 'none') ||
          (cs.filter && cs.filter !== 'none') ||
          (cs.perspective && cs.perspective !== 'none') ||
          /paint|layout|strict|content/.test(cs.contain || '')
        );
        const nextFixedClip = createsCBForFixed ? nextClip : fixedClipRect;
        count++;

        const isAbs = depth > 0 && (cs.position === 'absolute' || cs.position === 'fixed');
        const x = U.round1(r.left - (parentRect ? parentRect.left : ox));
        const y = U.round1(r.top - (parentRect ? parentRect.top : oy));
        const w = U.round1(r.width);
        const h = U.round1(r.height);
        const op = parseFloat(cs.opacity) < 0.995 ? parseFloat(cs.opacity) : 1;

        if (el.tagName.toLowerCase() === 'svg') {
          const clone = el.cloneNode(true);
          clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
          clone.setAttribute('width', String(w));
          clone.setAttribute('height', String(h));
          inlineComputedSvgStyles(el, clone);
          inlineExternalUseRefs(clone);
          const resolvedSvg = resolveCurrentColor(clone.outerHTML, cs);
          return { type: 'SVG', name: nameOf(el), x, y, w, h, layoutPositioning: isAbs ? 'ABSOLUTE' : 'AUTO', opacity: op, svg: resolvedSvg };
        }

        if (el.tagName === 'IFRAME') {
          if (w < 60 || h < 40) return null;
          mediaDone++;
          emitProg(40 + Math.min(1, mediaDone / totalMedia) * 44, 'Capturing live map / embed…');
          const dataUrl = shootEmbeds ? await shootEmbeds(el) : null;
          return {
            type: 'RECTANGLE', name: `EMBED: ${nameOf(el)}`, x, y, w, h,
            layoutPositioning: isAbs ? 'ABSOLUTE' : 'AUTO', opacity: op,
            cornerRadii: resolveCornerRadii(cs, w, h),
            fills: dataUrl
              ? [{ type: 'IMAGE', dataUrl, scaleMode: 'FILL' }]
              : [{ type: 'SOLID', color: { r: 0.95, g: 0.96, b: 0.97, a: 1 } }],
            effects: parseEffectsList(cs)
          };
        }

        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
          const isPass = el.tagName === 'INPUT' && el.type === 'password';
          const isCheck = el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio' || el.type === 'hidden');
          const bgFill = [];
          const bgCol = U.parseColor(cs.backgroundColor);
          if (bgCol) bgFill.push({ type: 'SOLID', color: { r: bgCol.r / 255, g: bgCol.g / 255, b: bgCol.b / 255, a: bgCol.a } });
          const strokes = [];
          const bw = parseFloat(cs.borderTopWidth) || 0;
          if (bw > 0) {
            const bc = U.parseColor(cs.borderTopColor);
            if (bc) strokes.push({ color: { r: bc.r / 255, g: bc.g / 255, b: bc.b / 255, a: bc.a }, weights: [bw, bw, bw, bw] });
          }
          const kids = [];
          if (!isCheck) {
            let txt = '', isPlaceholder = false;
            if (el.tagName === 'SELECT') txt = el.options && el.selectedIndex >= 0 ? (el.options[el.selectedIndex].text || '') : '';
            else if (isPass) txt = '•'.repeat(Math.min(20, (el.value || '').length));
            else if (el.value) txt = String(el.value);
            else if (el.placeholder) { txt = String(el.placeholder); isPlaceholder = true; }
            if (txt.trim()) {
              const spec = resolveFontSpec(cs, txt, loadedFonts);
              const nSize = parseFloat(cs.fontSize) || 14;
              const fg = isPlaceholder ? { r: 148, g: 163, b: 184, a: 1 } : (U.parseColor(cs.color) || { r: 17, g: 24, b: 39, a: 1 });
              kids.push({
                type: 'TEXT', name: txt.trim().slice(0, 28),
                x: Math.max(4, parseFloat(cs.paddingLeft) || 8),
                y: el.tagName === 'TEXTAREA' ? (parseFloat(cs.paddingTop) || 8) : Math.max(0, (h - nSize * 1.2) / 2),
                w: Math.max(10, w - 16), h: Math.max(12, nSize * 1.3),
                layoutPositioning: 'ABSOLUTE', characters: txt.trim().slice(0, 140),
                fontFamily: spec.family, fontWeight: spec.weight, italic: spec.italic,
                fontSize: nSize, lineHeight: nSize * 1.25, letterSpacing: 0,
                textAlignHorizontal: 'LEFT', textCase: 'ORIGINAL', textDecoration: 'NONE',
                color: { r: fg.r / 255, g: fg.g / 255, b: fg.b / 255, a: fg.a },
                wrapMode: 'WIDTH_AND_HEIGHT'
              });
            }
          }
          return {
            type: 'FRAME', name: nameOf(el), x, y, w, h,
            layoutPositioning: isAbs ? 'ABSOLUTE' : 'AUTO', layoutMode: 'NONE', layoutWrap: 'NO_WRAP',
            itemSpacing: 0, counterAxisSpacing: 0, primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN',
            paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
            sizingH: 'FIXED', sizingV: 'FIXED', clipsContent: true, opacity: op, blendMode: 'NORMAL',
            cornerRadii: resolveCornerRadii(cs, w, h),
            fills: bgFill, strokes, effects: parseEffectsList(cs), children: kids
          };
        }

        if (el.tagName === 'IMG' || el.tagName === 'VIDEO' || el.tagName === 'CANVAS') {
          mediaDone++;
          emitProg(40 + Math.min(1, mediaDone / totalMedia) * 44, `Capturing ${el.tagName === 'VIDEO' ? 'video' : el.tagName === 'CANVAS' ? 'canvas' : 'images'} (${mediaDone}/${totalMedia})…`);
          let dataUrl = await mediaElToDataUrl(el, imgCache, missingOrigins);
          if (!dataUrl && (el.tagName === 'CANVAS' || el.tagName === 'IMG') && shootEmbeds && w >= 16 && h >= 16) {
            dataUrl = await shootEmbeds(el);
          }
          const node = {
            type: 'RECTANGLE', name: nameOf(el), x, y, w, h,
            layoutPositioning: isAbs ? 'ABSOLUTE' : 'AUTO', opacity: op,
            cornerRadii: [
              parseFloat(cs.borderTopLeftRadius) || 0, parseFloat(cs.borderTopRightRadius) || 0,
              parseFloat(cs.borderBottomRightRadius) || 0, parseFloat(cs.borderBottomLeftRadius) || 0
            ],
            fills: dataUrl
              ? [{ type: 'IMAGE', dataUrl, scaleMode: cs.objectFit === 'contain' ? 'FIT' : 'FILL' }]
              : [{ type: 'SOLID', color: { r: 0.9, g: 0.91, b: 0.92, a: 1 } }],
            effects: parseEffectsList(cs)
          };
          if (!dataUrl && shootMany && w >= 12 && h >= 12) {
            taintedEls.push({ el, node, scaleMode: cs.objectFit === 'contain' ? 'FIT' : 'FILL' });
          }
          return node;
        }

        const fills = [];
        const bgCol = U.parseColor(cs.backgroundColor);
        if (bgCol) fills.push({ type: 'SOLID', color: { r: bgCol.r / 255, g: bgCol.g / 255, b: bgCol.b / 255, a: bgCol.a } });
        const grad = parseGradient(cs.backgroundImage);
        if (grad) fills.push(grad);
        const bgUrl = extractBgUrl(cs.backgroundImage);
        if (bgUrl) {
          const bgData = await urlToDataUrl(bgUrl, imgCache);
          if (bgData) fills.push({ type: 'IMAGE', dataUrl: bgData, scaleMode: cs.backgroundSize === 'contain' ? 'FIT' : 'FILL' });
        }

        const bWidths = [
          parseFloat(cs.borderTopWidth) || 0, parseFloat(cs.borderRightWidth) || 0,
          parseFloat(cs.borderBottomWidth) || 0, parseFloat(cs.borderLeftWidth) || 0
        ];
        const maxBw = Math.max(...bWidths);
        const strokes = [];
        if (maxBw > 0) {
          const sideProp = ['borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor'][bWidths.indexOf(maxBw)];
          const bc = U.parseColor(cs[sideProp]);
          if (bc) strokes.push({ color: { r: bc.r / 255, g: bc.g / 255, b: bc.b / 255, a: bc.a }, weights: bWidths });
        }

        const kids = [];
        // Preserve the browser's line breaks and inline baselines. Combining
        // wrapped or mixed-size text into one Figma box changes its geometry.
        if (isPureTextBlock(el)) {
          const collect = node => {
            if (node.nodeType === 3) kids.push(...visualTextLines(node, r.left, r.top, nextClip, shapeBudget, loadedFonts));
            else if (node.nodeType === 1 && !SKIP_TAGS.has(node.tagName) && node.tagName !== 'BR') {
              const style = getComputedStyle(node);
              if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) <= 0.01) return;
              for (const child of node.childNodes) collect(child);
            }
          };
          for (const child of el.childNodes) collect(child);
        } else {
          const orderedKids = sortNodesByPaintOrder(getRenderChildNodes(el), cs);
          for (const ch of orderedKids) {
            if (ch.nodeType === 3) {
              kids.push(...visualTextLines(ch, r.left, r.top, nextClip, shapeBudget, loadedFonts));
            } else if (ch.nodeType === 1) {
              const kn = await walk(ch, r, depth + 1, nextClip, nextFixedClip);
              if (Array.isArray(kn)) kids.push(...kn);
              else if (kn) kids.push(kn);
            }
          }
        }

        const layout = inferSafeLayout(el, cs, kids, w, h);
        const pt = Math.max(0, U.round1(parseFloat(cs.paddingTop) || 0));
        const pr = Math.max(0, U.round1(parseFloat(cs.paddingRight) || 0));
        const pb = Math.max(0, U.round1(parseFloat(cs.paddingBottom) || 0));
        const pl = Math.max(0, U.round1(parseFloat(cs.paddingLeft) || 0));

        return {
          type: 'FRAME', name: nameOf(el), x, y, w, h,
          layoutPositioning: isAbs ? 'ABSOLUTE' : 'AUTO',
          layoutMode: layout.layoutMode,
          layoutWrap: layout.layoutWrap,
          itemSpacing: layout.itemSpacing,
          counterAxisSpacing: layout.counterAxisSpacing,
          primaryAxisAlignItems: layout.primaryAxisAlignItems,
          counterAxisAlignItems: layout.counterAxisAlignItems,
          paddingTop: pt, paddingRight: pr, paddingBottom: pb, paddingLeft: pl,
          sizingH: 'FIXED', sizingV: 'FIXED',
          clipsContent: depth === 0 || cs.overflowX !== 'visible' || cs.overflowY !== 'visible',
          opacity: op,
          blendMode: BLEND_MAP[cs.mixBlendMode] || 'NORMAL',
          cornerRadii: [
            parseFloat(cs.borderTopLeftRadius) || 0, parseFloat(cs.borderTopRightRadius) || 0,
            parseFloat(cs.borderBottomRightRadius) || 0, parseFloat(cs.borderBottomLeftRadius) || 0
          ],
          fills, strokes, effects: parseEffectsList(cs), children: kids
        };
      }

      const rootClipL = isFullRootEl ? { left: 0, top: 0, right: rootW, bottom: rootH, width: rootW, height: rootH } : null;
      const treeRaw = await walk(root, null, 0, rootClipL, rootClipL);
      emitProg(88, `Packing ${count} Auto-Layout layers…`);
      const tree = Array.isArray(treeRaw) ? {
        type: 'FRAME', name: nameOf(root), x: 0, y: 0, w: rootW, h: rootH,
        layoutPositioning: 'AUTO', layoutMode: 'NONE', layoutWrap: 'NO_WRAP',
        itemSpacing: 0, counterAxisSpacing: 0, primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN',
        paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
        sizingH: 'FIXED', sizingV: 'FIXED', clipsContent: true, opacity: 1, blendMode: 'NORMAL',
        cornerRadii: [0, 0, 0, 0], fills: [], strokes: [], effects: [], children: treeRaw
      } : treeRaw;
      if (tree && isFullRootEl) {
        tree.w = Math.max(tree.w || 0, rootW);
        tree.h = Math.max(tree.h || 0, rootH);
        // Preserve html/effective dark or colored background when <body> itself is transparent
        if (!Array.isArray(tree.fills) || !tree.fills.length) {
          const docCs = getComputedStyle(document.documentElement);
          const docGrad = parseGradient(docCs.backgroundImage);
          const docBg = U.parseColor(docCs.backgroundColor);
          const effBg = U.effectiveBackdrop(root);
          const fg = U.parseColor(getComputedStyle(root).color);
          const darkFallback = /dark/.test(docCs.colorScheme || '') && fg && U.luminance(fg) > 0.65
            ? { r: 18, g: 18, b: 18, a: 1 } : null;
          const solidBg = (docBg && docBg.a > 0.01) ? docBg : effBg || darkFallback;
          const rootFills = [];
          if (solidBg) rootFills.push({ type: 'SOLID', color: { r: solidBg.r / 255, g: solidBg.g / 255, b: solidBg.b / 255, a: solidBg.a != null ? solidBg.a : 1 } });
          if (docGrad) rootFills.push(docGrad);
          if (rootFills.length) tree.fills = rootFills;
        }
      }
      // Optional dual-backdrop straight-alpha screenshot recovery for cross-origin tainted media
      if (shootMany && taintedEls.length) {
        try {
          const recovered = await shootMany(taintedEls.slice(0, 24).map(t => t.el), recoverAlphaFromBlackWhite);
          taintedEls.slice(0, 24).forEach((t, i) => {
            if (recovered && recovered[i]) {
              t.node.fills = [{ type: 'IMAGE', dataUrl: recovered[i], scaleMode: t.scaleMode }];
            }
          });
        } catch (_) {}
      }
      const payload = {
        format: 'pixellens-figma',
        version: 2,
        source: location.href,
        title: document.title || location.hostname,
        width: rootW,
        height: rootH,
        root: tree
      };
      const countLeaves = (n, acc) => {
        if (!n) return acc;
        if (n.type === 'TEXT') acc.texts++;
        else if (n.type === 'SVG') acc.vectors++;
        else if (n.type === 'RECTANGLE') acc.rects++;
        else if (n.type === 'FRAME' && Array.isArray(n.children)) n.children.forEach(c => countLeaves(c, acc));
        return acc;
      };
      const leaves = countLeaves(tree, { texts: 0, vectors: 0, rects: 0 });
      const isFullRoot = root === document.body || root === document.documentElement;
      const painted = Boolean(tree) && (leaves.texts > 0 || leaves.vectors > 0 || (isFullRoot ? (leaves.rects >= 2 || count >= 4) : count >= 1));
      const diag = { rootTag: root.tagName, w: payload.width, h: payload.height, nodes: count, ...leaves };
      return { payload, json: JSON.stringify(payload), nodes: count, painted, diag, needsOrigins: [...missingOrigins] };
    } finally {
      restore();
    }
  }

  window.PLFigma = {
    captureSvg, captureLayoutJson, mapFont,
    _recoverAlpha: recoverAlphaFromBlackWhite,
    _simulateLayout: simulateLayout,
    _resolveCssContent: resolveCssContent,
    _splitMixedScript: splitMixedScript,
    _textBaselineOffset: textBaselineOffset, _visualTextLines: visualTextLines,
    version: 4
  };
})();
