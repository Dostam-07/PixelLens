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
      if (it.kind === 'json' && it.data && it.data.root) {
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
