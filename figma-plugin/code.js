'use strict';

// PixelLens Official-API Companion Figma Plugin
// Builds 100% native editable Auto Layout FRAMEs (incl. WRAP), TEXT, SVG vectors,
// gradients, shadows, blurs, independent radii/borders, and IMAGE fills.

figma.showUI(__html__, { width: 400, height: 580, themeColors: true });

const WEIGHT_STYLE = {
  100: 'Thin', 200: 'Extra Light', 300: 'Light', 400: 'Regular',
  500: 'Medium', 600: 'Semi Bold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black'
};

const loadedFonts = new Map();
async function resolveFont(family, weight, italic, rtl) {
  const fam = family || (rtl ? 'Noto Sans Arabic' : 'Inter');
  const styleBase = WEIGHT_STYLE[Math.round((weight || 400) / 100) * 100] || 'Regular';
  const styleTry = italic ? [`${styleBase} Italic`, styleBase, 'Italic', 'Regular'] : [styleBase, 'Regular'];
  const famTry = rtl ? [fam, 'Noto Sans Arabic', 'Noto Sans Hebrew', 'Inter'] : [fam, 'Inter'];

  for (const f of famTry) {
    for (const s of styleTry) {
      const key = `${f}::${s}`;
      if (loadedFonts.has(key)) {
        const hit = loadedFonts.get(key);
        if (hit) return hit;
        continue;
      }
      try {
        await figma.loadFontAsync({ family: f, style: s });
        const fontName = { family: f, style: s };
        loadedFonts.set(key, fontName);
        return fontName;
      } catch (_) {
        loadedFonts.set(key, null);
      }
    }
  }
  await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
  return { family: 'Inter', style: 'Regular' };
}

function decodeDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:[^;]+;base64,(.+)$/);
  if (!m) return null;
  if (typeof figma.base64Decode === 'function') return figma.base64Decode(m[1]);
  const bin = atob(m[1]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function gradientTransform(angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [
    [c, s, 0.5 - c * 0.5 - s * 0.5],
    [-s, c, 0.5 + s * 0.5 - c * 0.5]
  ];
}

function normRgb(c) {
  if (!c) return { r: 0, g: 0, b: 0 };
  const scale = (c.r > 1 || c.g > 1 || c.b > 1) ? 255 : 1;
  const cl = v => Math.max(0, Math.min(1, Number(v || 0) / scale));
  return { r: cl(c.r), g: cl(c.g), b: cl(c.b) };
}
function normAlpha(a) {
  return a != null ? Math.max(0, Math.min(1, Number(a))) : 1;
}

function buildFills(fillsSpec) {
  const out = [];
  for (const f of fillsSpec || []) {
    if (f.type === 'SOLID' && f.color) {
      out.push({
        type: 'SOLID',
        color: normRgb(f.color),
        opacity: normAlpha(f.color.a)
      });
    } else if ((f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL') && Array.isArray(f.stops) && f.stops.length >= 2) {
      out.push({
        type: f.type,
        gradientTransform: f.type === 'GRADIENT_LINEAR' ? gradientTransform(f.angle || 180) : [[1, 0, 0], [0, 1, 0]],
        gradientStops: f.stops.map(st => {
          const rgb = normRgb(st.color);
          return {
            position: Math.max(0, Math.min(1, st.position)),
            color: { r: rgb.r, g: rgb.g, b: rgb.b, a: normAlpha(st.color && st.color.a) }
          };
        })
      });
    } else if (f.type === 'IMAGE' && f.dataUrl) {
      try {
        const bytes = decodeDataUrl(f.dataUrl);
        if (bytes && bytes.length > 0) {
          const img = figma.createImage(bytes);
          out.push({ type: 'IMAGE', scaleMode: f.scaleMode === 'FIT' ? 'FIT' : 'FILL', imageHash: img.hash });
        }
      } catch (_) {}
    }
  }
  return out;
}

function buildEffects(effectsSpec) {
  const out = [];
  for (const e of effectsSpec || []) {
    if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
      out.push({
        type: e.type,
        visible: true,
        blendMode: 'NORMAL',
        color: { r: e.color.r, g: e.color.g, b: e.color.b, a: e.color.a != null ? e.color.a : 0.25 },
        offset: { x: e.x || 0, y: e.y || 0 },
        radius: Math.max(0, e.radius || 0),
        spread: e.spread || 0
      });
    } else if (e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR') {
      out.push({ type: e.type, visible: true, radius: Math.max(0, e.radius || 0) });
    }
  }
  return out;
}

function applyRadii(node, radii) {
  if (!Array.isArray(radii) || radii.length !== 4) return;
  const [tl, tr, br, bl] = radii.map(v => Math.max(0, v || 0));
  if (tl === tr && tr === br && br === bl) {
    if (tl > 0) node.cornerRadius = tl;
  } else {
    node.topLeftRadius = tl;
    node.topRightRadius = tr;
    node.bottomRightRadius = br;
    node.bottomLeftRadius = bl;
  }
}

function applyStrokes(node, strokesSpec) {
  if (!Array.isArray(strokesSpec) || !strokesSpec.length) return;
  const st = strokesSpec[0];
  node.strokes = [{
    type: 'SOLID',
    color: normRgb(st.color),
    opacity: normAlpha(st.color && st.color.a)
  }];
  node.strokeAlign = 'INSIDE';
  if (Array.isArray(st.weights) && st.weights.length === 4) {
    const [t, r, b, l] = st.weights.map(v => Math.max(0, v || 0));
    if (t === r && r === b && b === l) node.strokeWeight = t;
    else {
      node.strokeTopWeight = t;
      node.strokeRightWeight = r;
      node.strokeBottomWeight = b;
      node.strokeLeftWeight = l;
    }
  }
}

let createdCount = 0;

const VALID_PRIMARY_ALIGN = new Set(['MIN', 'MAX', 'CENTER', 'SPACE_BETWEEN']);
const VALID_COUNTER_ALIGN = new Set(['MIN', 'MAX', 'CENTER', 'BASELINE']);
const VALID_TEXT_ALIGN = new Set(['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED']);
const VALID_TEXT_CASE = new Set(['ORIGINAL', 'UPPER', 'LOWER', 'TITLE', 'SMALL_CAPS', 'SMALL_CAPS_FORCED']);
const VALID_TEXT_DEC = new Set(['NONE', 'UNDERLINE', 'STRIKETHROUGH']);
const VALID_BLEND = new Set([
  'NORMAL', 'DARKEN', 'MULTIPLY', 'LINEAR_BURN', 'COLOR_BURN', 'LIGHTEN', 'SCREEN',
  'LINEAR_DODGE', 'COLOR_DODGE', 'OVERLAY', 'SOFT_LIGHT', 'HARD_LIGHT', 'DIFFERENCE',
  'EXCLUSION', 'HUE', 'SATURATION', 'COLOR', 'LUMINOSITY'
]);
const normNum = (v, fb = 0) => { const n = Number(v); return Number.isFinite(n) ? n : fb; };
function normPrimaryAlign(v) {
  const s = String(v || 'MIN').toUpperCase().replace(/-/g, '_');
  if (VALID_PRIMARY_ALIGN.has(s)) return s;
  if (/START|TOP|LEFT/.test(s)) return 'MIN';
  if (/END|BOTTOM|RIGHT/.test(s)) return 'MAX';
  if (/MID|CENTER/.test(s)) return 'CENTER';
  if (/SPACE|BETWEEN|AROUND|EVENLY/.test(s)) return 'SPACE_BETWEEN';
  return 'MIN';
}
function normCounterAlign(v, layoutMode) {
  const s = String(v || 'MIN').toUpperCase().replace(/-/g, '_');
  let out = 'MIN';
  if (VALID_COUNTER_ALIGN.has(s)) out = s;
  else if (/END|BOTTOM|RIGHT/.test(s)) out = 'MAX';
  else if (/MID|CENTER/.test(s)) out = 'CENTER';
  else if (/BASE/.test(s)) out = 'BASELINE';
  if (out === 'BASELINE' && layoutMode !== 'HORIZONTAL') return 'MIN';
  return out;
}
function normTextAlign(v) {
  const s = String(v || 'LEFT').toUpperCase();
  if (VALID_TEXT_ALIGN.has(s)) return s;
  if (s === 'START') return 'LEFT';
  if (s === 'END') return 'RIGHT';
  if (s === 'JUSTIFY') return 'JUSTIFIED';
  return 'LEFT';
}
function normTextCase(v) {
  const s = String(v || 'ORIGINAL').toUpperCase().replace(/-/g, '_');
  if (VALID_TEXT_CASE.has(s)) return s;
  if (s === 'UPPERCASE') return 'UPPER';
  if (s === 'LOWERCASE') return 'LOWER';
  if (s === 'CAPITALIZE') return 'TITLE';
  return 'ORIGINAL';
}
function normTextDec(v) {
  const s = String(v || 'NONE').toUpperCase().replace(/-/g, '_');
  if (VALID_TEXT_DEC.has(s)) return s;
  if (/LINE_THROUGH|STRIKE/.test(s)) return 'STRIKETHROUGH';
  if (/UNDER/.test(s)) return 'UNDERLINE';
  return 'NONE';
}
function normBlend(v) {
  const s = String(v || 'NORMAL').toUpperCase().replace(/-/g, '_');
  return VALID_BLEND.has(s) ? s : 'NORMAL';
}
function normOpacity(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
}

async function buildNode(spec, parent, parentHasAutoLayout) {
  if (!spec) return null;
  const w = Math.max(1, normNum(spec.w, 1));
  const h = Math.max(1, normNum(spec.h, 1));
  let node;

  if (spec.type === 'SVG') {
    try {
      node = figma.createNodeFromSvg(spec.svg);
      node.resize(w, h);
    } catch (_) {
      node = figma.createRectangle();
      node.resize(w, h);
      node.fills = [{ type: 'SOLID', color: { r: 0.9, g: 0.91, b: 0.92 } }];
    }
    node.name = spec.name || 'SVG';
    if (spec.opacity != null) node.opacity = normOpacity(spec.opacity);
  } else if (spec.type === 'RECTANGLE') {
    node = figma.createRectangle();
    node.name = spec.name || 'Image';
    node.resize(w, h);
    node.fills = buildFills(spec.fills);
    applyRadii(node, spec.cornerRadii);
    if (spec.effects && spec.effects.length) node.effects = buildEffects(spec.effects);
    if (spec.opacity != null) node.opacity = normOpacity(spec.opacity);
  } else if (spec.type === 'TEXT') {
    node = figma.createText();
    node.name = spec.name || 'Text';
    const fontName = await resolveFont(spec.fontFamily, spec.fontWeight, spec.italic, spec.rtl);
    node.fontName = fontName;
    node.characters = spec.characters != null ? String(spec.characters) : '';
    node.fontSize = Math.max(1, normNum(spec.fontSize, 16));
    const lh = normNum(spec.lineHeight, 0);
    if (lh > 0) node.lineHeight = { value: lh, unit: 'PIXELS' };
    if (spec.letterSpacing != null && Number.isFinite(Number(spec.letterSpacing))) {
      node.letterSpacing = { value: Number(spec.letterSpacing), unit: 'PIXELS' };
    }
    node.textAlignHorizontal = normTextAlign(spec.textAlignHorizontal);
    const tc = normTextCase(spec.textCase);
    if (tc !== 'ORIGINAL') node.textCase = tc;
    const td = normTextDec(spec.textDecoration);
    if (td !== 'NONE') node.textDecoration = td;
    node.fills = [{
      type: 'SOLID',
      color: normRgb(spec.color),
      opacity: normAlpha(spec.color && spec.color.a)
    }];
    // Apply rich multi-style inline text runs (colors, weights, fonts, sizes, decorations)
    if (Array.isArray(spec.styledRuns) && spec.styledRuns.length > 0) {
      for (const rn of spec.styledRuns) {
        if (rn.end <= rn.start) continue;
        try {
          const rf = await resolveFont(rn.fontFamily, rn.fontWeight, rn.italic, spec.rtl);
          node.setRangeFontName(rn.start, rn.end, rf);
          if (rn.fontSize) node.setRangeFontSize(rn.start, rn.end, Math.max(1, normNum(rn.fontSize, 16)));
          if (rn.color) {
            node.setRangeFills(rn.start, rn.end, [{
              type: 'SOLID',
              color: normRgb(rn.color),
              opacity: normAlpha(rn.color.a)
            }]);
          }
          const rd = normTextDec(rn.decoration);
          if (rd !== 'NONE') node.setRangeTextDecoration(rn.start, rn.end, rd);
        } catch (_) {}
      }
    } else if (Array.isArray(spec.runs) && spec.runs.length > 1) {
      let cursor = 0;
      for (const run of spec.runs) {
        const len = run.text.length;
        if (run.font && run.font !== spec.fontFamily && len > 0) {
          const rf = await resolveFont(run.font, spec.fontWeight, spec.italic, false);
          try { node.setRangeFontName(cursor, cursor + len, rf); } catch (_) {}
        }
        cursor += len;
      }
    }
    const chars = node.characters;
    const isShortSingleLine = chars.length > 0 && chars.length <= 24 && !chars.includes('\n') && h <= node.fontSize * 1.95;
    if (spec.wrapMode === 'HEIGHT' && !isShortSingleLine) {
      node.resize(Math.max(1, w), Math.max(1, h));
      node.textAutoResize = 'HEIGHT';
    } else {
      node.textAutoResize = 'WIDTH_AND_HEIGHT';
    }
  } else {
    // FRAME with native Auto Layout when layoutMode !== 'NONE'
    node = figma.createFrame();
    node.name = spec.name || 'Frame';
    node.resize(w, h);
    node.fills = buildFills(spec.fills);
    applyStrokes(node, spec.strokes);
    applyRadii(node, spec.cornerRadii);
    if (spec.effects && spec.effects.length) node.effects = buildEffects(spec.effects);
    if (spec.opacity != null) node.opacity = normOpacity(spec.opacity);
    const bm = normBlend(spec.blendMode);
    if (bm !== 'NORMAL') node.blendMode = bm;
    node.clipsContent = Boolean(spec.clipsContent);

    const lm = String(spec.layoutMode || 'NONE').toUpperCase();
    const hasAL = lm === 'HORIZONTAL' || lm === 'VERTICAL';
    if (hasAL) {
      node.layoutMode = lm;
      // Preserve exact browser container width; only hug vertically when explicitly requested
      node.primaryAxisSizingMode = lm === 'HORIZONTAL' ? 'FIXED' : (spec.sizingV === 'HUG' ? 'AUTO' : 'FIXED');
      node.counterAxisSizingMode = lm === 'HORIZONTAL' ? (spec.sizingV === 'HUG' ? 'AUTO' : 'FIXED') : 'FIXED';
      if (String(spec.layoutWrap || '').toUpperCase() === 'WRAP') {
        node.layoutWrap = 'WRAP';
        node.counterAxisSpacing = Math.max(0, normNum(spec.counterAxisSpacing, 0));
      }
      node.itemSpacing = Math.max(0, normNum(spec.itemSpacing, 0));
      node.paddingTop = Math.max(0, normNum(spec.paddingTop, 0));
      node.paddingRight = Math.max(0, normNum(spec.paddingRight, 0));
      node.paddingBottom = Math.max(0, normNum(spec.paddingBottom, 0));
      node.paddingLeft = Math.max(0, normNum(spec.paddingLeft, 0));
      node.primaryAxisAlignItems = normPrimaryAlign(spec.primaryAxisAlignItems);
      node.counterAxisAlignItems = normCounterAlign(spec.counterAxisAlignItems, lm);
    }

    for (const ch of spec.children || []) {
      await buildNode(ch, node, hasAL);
    }
  }

  createdCount++;
  parent.appendChild(node);

  // Critical Figma API ordering: positioning & FILL sizing MUST be set AFTER appendChild
  if (parentHasAutoLayout) {
    if (spec.layoutPositioning === 'ABSOLUTE') {
      node.layoutPositioning = 'ABSOLUTE';
      node.x = spec.x || 0;
      node.y = spec.y || 0;
    } else {
      try {
        if (spec.sizingH === 'FILL') node.layoutSizingHorizontal = 'FILL';
        else if (spec.sizingH === 'HUG' && (node.type === 'TEXT' || node.layoutMode !== 'NONE')) node.layoutSizingHorizontal = 'HUG';
        if (spec.sizingV === 'FILL') node.layoutSizingVertical = 'FILL';
        else if (spec.sizingV === 'HUG' && (node.type === 'TEXT' || node.layoutMode !== 'NONE')) node.layoutSizingVertical = 'HUG';
      } catch (_) {}
    }
  } else {
    node.x = spec.x || 0;
    node.y = spec.y || 0;
  }

  return node;
}

function parseCssColor(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split('').map(ch => ch + ch).join('');
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i);
  if (rgb) {
    return {
      r: Math.max(0, Math.min(1, Number(rgb[1]) / 255)),
      g: Math.max(0, Math.min(1, Number(rgb[2]) / 255)),
      b: Math.max(0, Math.min(1, Number(rgb[3]) / 255)),
      a: rgb[4] != null ? Math.max(0, Math.min(1, Number(rgb[4]))) : 1
    };
  }
  return null;
}

async function importDesignSystem(data) {
  const name = data.name || data.host || 'Site Design System';
  const page = figma.createPage();
  page.name = `Design System — ${name}`;
  figma.currentPage = page;
  let count = 0;
  const darkBg = { r: 0.035, g: 0.043, b: 0.063, a: 1 };
  const sheet = figma.createFrame();
  sheet.name = `Design System — ${name}`;
  sheet.clipsContent = false;
  sheet.fills = [{ type: 'SOLID', color: darkBg }];
  sheet.resize(920, 800);
  const textWhite = { r: 0.97, g: 0.98, b: 0.99, a: 1 };
  const textMuted = { r: 0.58, g: 0.64, b: 0.72, a: 1 };

  async function addText(str, opts = {}) {
    try {
      const t = figma.createText();
      const family = opts.family || 'Inter';
      const font = await resolveFont(family, opts.weight || 400, false, /Arabic|Hebrew/i.test(family));
      t.fontName = font;
      t.characters = String(str == null ? '' : str);
      t.fontSize = Number(opts.size) || 14;
      t.fills = [{ type: 'SOLID', color: opts.color || textWhite }];
      if (opts.width) { try { t.textAutoResize = 'HEIGHT'; t.resize(opts.width, Math.max(16, t.height)); } catch (_) {} }
      sheet.appendChild(t);
      t.x = opts.x || 0; t.y = opts.y || 0;
      count++;
      return t;
    } catch (_) { return null; }
  }

  // Variables: colors, spacing, radii
  try {
    if (figma.variables && typeof figma.variables.createVariableCollection === 'function') {
      const coll = figma.variables.createVariableCollection(`PixelLens — ${name}`);
      const modeId = coll.defaultModeId || (coll.modes && coll.modes[0] && coll.modes[0].modeId);
      if (modeId && typeof coll.renameMode === 'function') {
        try { coll.renameMode(modeId, data.scheme === 'dark' ? 'Measured Dark' : 'Measured'); } catch (_) {}
      }
      for (const c of (data.colors || []).slice(0, 60)) {
        try {
          const rgb = parseCssColor(c.hex);
          if (!rgb) continue;
          const v = figma.variables.createVariable(`color/${c.name || c.hex || 'color'}`, coll, 'COLOR');
          v.setValueForMode(modeId, { r: rgb.r, g: rgb.g, b: rgb.b, a: 1 });
          count++;
        } catch (_) {}
      }
      for (const s of (data.spacing || []).slice(0, 24)) {
        try {
          const v = figma.variables.createVariable(`spacing/${s}`, coll, 'FLOAT');
          v.setValueForMode(modeId, Number(s));
          count++;
        } catch (_) {}
      }
      for (const r of (data.radii || []).slice(0, 12)) {
        try {
          const v = figma.variables.createVariable(`radius/${r === 9999 ? 'full' : r}`, coll, 'FLOAT');
          v.setValueForMode(modeId, Number(r === 9999 ? 9999 : r));
          count++;
        } catch (_) {}
      }
    }
  } catch (_) {}

  // Paint styles
  for (const c of (data.colors || []).slice(0, 60)) {
    try {
      const rgb = parseCssColor(c.hex);
      if (!rgb) continue;
      const st = figma.createPaintStyle();
      st.name = `PixelLens/${name}/color/${c.name || c.hex}`;
      st.paints = [{ type: 'SOLID', color: { r: rgb.r, g: rgb.g, b: rgb.b }, opacity: rgb.a }];
      count++;
    } catch (_) {}
  }

  // Text styles
  for (const t of (data.typeScale || []).slice(0, 18)) {
    try {
      const st = figma.createTextStyle();
      st.name = `PixelLens/${name}/type/${t.role || 'text'}/${t.size || 16}`;
      const font = await resolveFont(t.fam || t.family || 'Inter', Number(t.weight) || 400, false, /Arabic|Hebrew/i.test(t.fam || ''));
      st.fontName = font;
      st.fontSize = Number(t.size) || 16;
      if (Number(t.lh)) st.lineHeight = { unit: 'PIXELS', value: Number(t.lh) };
      const ls = String(t.letterSpacing || '');
      if (ls && ls !== 'normal' && /^-?[\d.]+px$/i.test(ls)) st.letterSpacing = { unit: 'PIXELS', value: parseFloat(ls) };
      count++;
    } catch (_) {}
  }

  // Cover + color swatches + typography samples
  await addText(name, { x: 32, y: 28, size: 30, weight: 800, color: textWhite, family: 'Inter' });
  await addText(`Measured by PixelLens · ${data.host || ''} · ${(data.colors || []).length} colors · ${(data.fonts || []).length} fonts`, { x: 32, y: 70, size: 11, weight: 400, color: textMuted, family: 'Inter' });
  await addText('COLOR VARIABLES & STYLES', { x: 32, y: 108, size: 10, weight: 700, color: textMuted, family: 'Inter' });
  const colors = (data.colors || []).slice(0, 24);
  let swY = 132;
  colors.forEach((c, i) => {
    try {
      const rgb = parseCssColor(c.hex);
      if (!rgb) return;
      const rect = figma.createRectangle();
      rect.resize(64, 64);
      rect.cornerRadius = 10;
      rect.fills = [{ type: 'SOLID', color: { r: rgb.r, g: rgb.g, b: rgb.b }, opacity: rgb.a }];
      sheet.appendChild(rect);
      const col = i % 8, row = Math.floor(i / 8);
      rect.x = 32 + col * 108;
      rect.y = swY + row * 96;
      addText(c.hex || '', { x: rect.x, y: rect.y + 68, size: 9, weight: 500, color: textMuted, family: 'Inter' });
      addText(c.name || '', { x: rect.x, y: rect.y + 80, size: 8, weight: 400, color: textMuted, family: 'Inter', width: 84 });
      count++;
    } catch (_) {}
  });
  let cursorY = swY + Math.max(1, Math.ceil(colors.length / 8)) * 96 + 24;
  await addText('TYPOGRAPHY STYLES', { x: 32, y: cursorY, size: 10, weight: 700, color: textMuted, family: 'Inter' });
  cursorY += 26;
  for (const t of (data.typeScale || []).slice(0, 10)) {
    const size = Math.max(11, Math.min(44, Number(t.size) || 16));
    await addText(`${t.role || 'text'} · ${t.size}px / ${t.weight || 400} · ${t.fam || ''}`, { x: 32, y: cursorY + (size > 24 ? 8 : 2), size: 10, weight: 500, color: textMuted, family: 'Inter', width: 280 });
    await addText(t.sample || 'Aa Bb Cc 0123', { x: 330, y: cursorY, size, weight: Number(t.weight) || 400, family: t.fam || 'Inter', color: textWhite });
    cursorY += Math.max(34, size * 1.35);
  }
  cursorY += 20;
  await addText('COMPONENTS & VARIANTS', { x: 32, y: cursorY, size: 10, weight: 700, color: textMuted, family: 'Inter' });
  cursorY += 28;

  const comps = (data.components || []).slice(0, 9);
  for (let i = 0; i < comps.length; i++) {
    const comp = comps[i];
    try {
      const states = [['Default', comp.bg || '#2563EB', comp.color || '#FFFFFF']];
      const addState = (key, label) => {
        const s = comp.states && comp.states[key];
        if (!s) return;
        const bg = parseCssColor(s['background-color'] || s.background) || parseCssColor(comp.bg) || { r: 0.15, g: 0.39, b: 0.92, a: 1 };
        const fg = parseCssColor(s.color || '') || parseCssColor(comp.color) || { r: 1, g: 1, b: 1, a: 1 };
        states.push([label, `rgb(${Math.round(bg.r * 255)}, ${Math.round(bg.g * 255)}, ${Math.round(bg.b * 255)})`, `rgb(${Math.round(fg.r * 255)}, ${Math.round(fg.g * 255)}, ${Math.round(fg.b * 255)})`]);
      };
      addState('hover', 'Hover');
      addState('active', 'Active');
      const variants = [];
      for (const [stateLabel, bgHex, fgHex] of states) {
        const v = figma.createComponent();
        v.name = `State=${stateLabel}`;
        v.resize(180, Math.max(30, Number(comp.height) || 40));
        const rad = comp.radius === 'full' ? 9999 : (parseFloat(comp.radius) || 8);
        v.cornerRadius = Math.min(9999, Math.max(0, rad));
        const bgRgb = parseCssColor(bgHex) || { r: 0.15, g: 0.39, b: 0.92, a: 1 };
        v.fills = [{ type: 'SOLID', color: { r: bgRgb.r, g: bgRgb.g, b: bgRgb.b }, opacity: bgRgb.a }];
        v.layoutMode = 'HORIZONTAL';
        v.primaryAxisSizingMode = 'FIXED';
        v.counterAxisSizingMode = 'FIXED';
        v.primaryAxisAlignItems = 'CENTER';
        v.counterAxisAlignItems = 'CENTER';
        sheet.appendChild(v);
        const label = figma.createText();
        const font = await resolveFont(comp.fontFamily || 'Inter', parseInt(comp.fontWeight, 10) || 600, false, false);
        label.fontName = font;
        label.characters = comp.label || comp.kind || 'Button';
        label.fontSize = parseFloat(comp.fontSize) || 14;
        const fgRgb = parseCssColor(fgHex) || { r: 1, g: 1, b: 1, a: 1 };
        label.fills = [{ type: 'SOLID', color: { r: fgRgb.r, g: fgRgb.g, b: fgRgb.b }, opacity: fgRgb.a }];
        v.appendChild(label);
        variants.push(v);
        count++;
      }
      let compNode = variants[0];
      if (variants.length > 1) {
        try { compNode = figma.combineAsVariants(variants, sheet); } catch (_) {}
      }
      if (compNode) {
        compNode.name = `${comp.kind || 'component'} / ${comp.label || 'control'}`;
        compNode.x = 32 + (i % 3) * 220;
        compNode.y = cursorY + Math.floor(i / 3) * 100;
      }
    } catch (_) {}
  }
  const compRows = Math.ceil(Math.max(1, comps.length) / 3);
  cursorY += compRows * 100 + 30;
  sheet.resize(920, Math.max(620, cursorY));
  return { sheet, page, count };
}

figma.ui.onmessage = async msg => {
  if (!msg) return;
  if (msg.type === 'LOAD_SETTINGS') {
    const s = (await figma.clientStorage.getAsync('pixellens_settings')) || {};
    figma.ui.postMessage({ type: 'SETTINGS', data: s });
    return;
  }
  if (msg.type === 'SAVE_SETTINGS') {
    await figma.clientStorage.setAsync('pixellens_settings', msg.data || {});
    return;
  }
  try {
    createdCount = 0;
    const imported = [];
    const items = msg.type === 'IMPORT_BATCH'
      ? (msg.items || [])
      : msg.type === 'IMPORT'
        ? [{ kind: 'json', name: msg.data && msg.data.title, data: msg.data }]
        : [];

    if (!items.length) return;
    let cursorX = 0;
    const GAP = 80;

    for (const it of items) {
      let node = null;
      if (it.kind === 'system' && it.data) {
        try {
          const sys = await importDesignSystem(it.data);
          if (sys && sys.sheet) { node = sys.sheet; createdCount += sys.count; }
        } catch (sysErr) {
          figma.notify(`Design system import skipped: ${sysErr.message || sysErr}`);
        }
      } else if (it.kind === 'json' && it.data && it.data.root) {
        node = await buildNode(it.data.root, figma.currentPage, false);
        if (node) node.name = it.name || it.data.title || node.name || 'Imported Design';
      } else if (it.kind === 'svg' && it.svg) {
        node = figma.createNodeFromSvg(it.svg);
        if (node) { node.name = it.name || 'SVG Asset'; createdCount++; }
      } else if (it.kind === 'tiled-image' && Array.isArray(it.tiles) && it.tiles.length) {
        const wrap = figma.createFrame();
        wrap.name = it.name || 'Image';
        wrap.clipsContent = true;
        wrap.fills = [];
        wrap.resize(Math.max(1, it.width), Math.max(1, it.height));
        for (const t of it.tiles) {
          try {
            const bytes = decodeDataUrl(t.dataUrl);
            if (!bytes || !bytes.length) continue;
            const img = figma.createImage(bytes);
            const rect = figma.createRectangle();
            rect.name = t.name || 'Slice';
            rect.resize(Math.max(1, t.w), Math.max(1, t.h));
            rect.x = t.x || 0;
            rect.y = t.y || 0;
            rect.fills = [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: img.hash }];
            wrap.appendChild(rect);
            createdCount++;
          } catch (_) {}
        }
        figma.currentPage.appendChild(wrap);
        node = wrap;
        createdCount++;
      } else if (it.kind === 'image' && it.dataUrl) {
        try {
          const bytes = decodeDataUrl(it.dataUrl);
          if (bytes && bytes.length > 0) {
            const img = figma.createImage(bytes);
            const sz = typeof img.getSizeAsync === 'function'
              ? await img.getSizeAsync()
              : { width: it.width || 400, height: it.height || 300 };
            const rect = figma.createRectangle();
            rect.resize(Math.max(1, sz.width), Math.max(1, sz.height));
            rect.name = it.name || 'Image';
            rect.fills = [{ type: 'IMAGE', scaleMode: 'FIT', imageHash: img.hash }];
            figma.currentPage.appendChild(rect);
            node = rect;
            createdCount++;
          }
        } catch (imgErr) {
          figma.notify(`Skipped ${it.name || 'image'}: ${imgErr.message || imgErr}`);
        }
      }
      if (node) {
        node.x = cursorX;
        node.y = 0;
        cursorX += Math.max(1, node.width || 400) + GAP;
        imported.push(node);
      }
    }

    if (imported.length) {
      const totalW = cursorX - GAP;
      const maxH = Math.max(...imported.map(n => n.height || 0));
      const baseX = Math.round(figma.viewport.center.x - totalW / 2);
      const baseY = Math.round(figma.viewport.center.y - maxH / 2);
      for (const n of imported) { n.x += baseX; n.y += baseY; }
      figma.currentPage.selection = imported;
      figma.viewport.scrollAndZoomIntoView(imported);
    }
    figma.ui.postMessage({ type: 'DONE', nodes: createdCount, count: imported.length });
  } catch (err) {
    figma.ui.postMessage({ type: 'ERROR', error: String(err && err.message || err) });
  }
};
