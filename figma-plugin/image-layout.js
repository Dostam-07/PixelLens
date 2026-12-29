(() => {
  'use strict';

  // Clean-room Image -> Auto Layout engine for PixelLens Figma Plugin
  // 1) Offline deterministic recursive XY-Cut segmentation (zero API key, < 1s)
  // 2) Optional Bring-Your-Own Vision AI (local Ollama or user's Gemini/OpenAI key)

  function colorDist(r1, g1, b1, r2, g2, b2) {
    const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  function sampleBorderColor(rgba, W, H, x0, y0, x1, y1) {
    const rs = [], gs = [], bs = [];
    const stepX = Math.max(1, Math.floor((x1 - x0) / 40));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 40));
    const push = (x, y) => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const idx = (y * W + x) * 4;
      if (rgba[idx + 3] < 20) return;
      rs.push(rgba[idx]); gs.push(rgba[idx + 1]); bs.push(rgba[idx + 2]);
    };
    // Sample 1px outside the trimmed box when available so tight card rows detect the true surrounding canvas background!
    const ox0 = Math.max(0, x0 - 1), oy0 = Math.max(0, y0 - 1);
    const ox1 = Math.min(W - 1, x1), oy1 = Math.min(H - 1, y1);
    for (let x = ox0; x <= ox1; x += stepX) { push(x, oy0); push(x, oy1); }
    for (let y = oy0; y <= oy1; y += stepY) { push(ox0, y); push(ox1, y); }
    if (!rs.length) return { r: 255, g: 255, b: 255 };
    return { r: median(rs), g: median(gs), b: median(bs) };
  }

  function regionVariance(rgba, W, x0, y0, x1, y1, bg) {
    const stepX = Math.max(1, Math.floor((x1 - x0) / 36));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 36));
    let fg = 0, total = 0;
    for (let y = y0; y < y1; y += stepY) {
      for (let x = x0; x < x1; x += stepX) {
        const i = (y * W + x) * 4;
        if (rgba[i + 3] < 20) continue;
        total++;
        if (colorDist(rgba[i], rgba[i + 1], rgba[i + 2], bg.r, bg.g, bg.b) > 22) fg++;
      }
    }
    return total ? fg / total : 0;
  }

  function findBands(isContent, start, end, minGap, minBand) {
    const bands = [];
    let inBand = false, bStart = 0, gapRun = 0;
    for (let i = start; i < end; i++) {
      if (isContent[i - start]) {
        if (!inBand) { inBand = true; bStart = i; }
        gapRun = 0;
      } else if (inBand) {
        gapRun++;
        if (gapRun >= minGap) {
          const bEnd = i - gapRun + 1;
          if (bEnd - bStart >= minBand) bands.push([bStart, bEnd]);
          inBand = false;
          gapRun = 0;
        }
      }
    }
    if (inBand) {
      const bEnd = end - gapRun;
      if (bEnd - bStart >= minBand) bands.push([bStart, bEnd]);
    }
    return bands;
  }

  // Tightly trim background border pixels around a box
  function trimBox(rgba, W, x0, y0, x1, y1, bg, tol = 20) {
    const rowHas = y => {
      const step = Math.max(1, Math.floor((x1 - x0) / 80));
      for (let x = x0; x < x1; x += step) {
        const i = (y * W + x) * 4;
        if (rgba[i + 3] >= 20 && colorDist(rgba[i], rgba[i + 1], rgba[i + 2], bg.r, bg.g, bg.b) > tol) return true;
      }
      return false;
    };
    const colHas = x => {
      const step = Math.max(1, Math.floor((y1 - y0) / 80));
      for (let y = y0; y < y1; y += step) {
        const i = (y * W + x) * 4;
        if (rgba[i + 3] >= 20 && colorDist(rgba[i], rgba[i + 1], rgba[i + 2], bg.r, bg.g, bg.b) > tol) return true;
      }
      return false;
    };
    while (y0 < y1 - 2 && !rowHas(y0)) y0++;
    while (y1 > y0 + 2 && !rowHas(y1 - 1)) y1--;
    while (x0 < x1 - 2 && !colHas(x0)) x0++;
    while (x1 > x0 + 2 && !colHas(x1 - 1)) x1--;
    return [x0, y0, x1, y1];
  }

  // Pure-RGBA recursive XY-Cut segmentation (callable directly in Node unit tests!)
  function segmentRgba(rgba, W, H, opts = {}) {
    const maxDepth = opts.maxDepth || 5;
    const minGap = opts.minGap || Math.max(4, Math.round(Math.min(W, H) * 0.012));
    const minSize = opts.minSize || 12;
    let idCounter = 0;

    function split(x0, y0, x1, y1, depth) {
      const bw = x1 - x0, bh = y1 - y0;
      const bg = sampleBorderColor(rgba, W, H, x0, y0, x1, y1);
      const fills = [{ type: 'SOLID', color: { r: bg.r / 255, g: bg.g / 255, b: bg.b / 255, a: 1 } }];

      if (depth >= maxDepth || bw < minSize * 2 || bh < minSize * 2) {
        return {
          type: 'RECTANGLE', name: `Region ${++idCounter}`,
          x: x0, y: y0, w: Math.max(1, bw), h: Math.max(1, bh),
          crop: { x: x0, y: y0, w: Math.max(1, bw), h: Math.max(1, bh) },
          fills, cornerRadii: [0, 0, 0, 0], layoutPositioning: 'AUTO'
        };
      }

      // 1) Horizontal projection (rows)
      const rowHas = new Uint8Array(bh);
      const sx = Math.max(1, Math.floor(bw / 160));
      for (let y = y0; y < y1; y++) {
        let diff = 0, tot = 0;
        for (let x = x0; x < x1; x += sx) {
          const i = (y * W + x) * 4;
          if (rgba[i + 3] < 20) continue;
          tot++;
          if (colorDist(rgba[i], rgba[i + 1], rgba[i + 2], bg.r, bg.g, bg.b) > 20) diff++;
        }
        rowHas[y - y0] = (tot && diff / tot > 0.01) ? 1 : 0;
      }
      const rows = findBands(rowHas, y0, y1, minGap, minSize);

      // 2) Vertical projection (columns)
      const colHas = new Uint8Array(bw);
      const sy = Math.max(1, Math.floor(bh / 160));
      for (let x = x0; x < x1; x++) {
        let diff = 0, tot = 0;
        for (let y = y0; y < y1; y += sy) {
          const i = (y * W + x) * 4;
          if (rgba[i + 3] < 20) continue;
          tot++;
          if (colorDist(rgba[i], rgba[i + 1], rgba[i + 2], bg.r, bg.g, bg.b) > 20) diff++;
        }
        colHas[x - x0] = (tot && diff / tot > 0.01) ? 1 : 0;
      }
      const cols = findBands(colHas, x0, x1, minGap, minSize);

      // Prefer splitting into multiple rows or columns
      const tryRows = rows.length >= 2;
      const tryCols = cols.length >= 2;

      if (tryRows || tryCols) {
        // Choose axis with more bands (tie-break to vertical rows for natural web layout)
        const useRows = tryRows && (!tryCols || rows.length >= cols.length);
        const bands = useRows ? rows : cols;
        const children = [];
        for (const [b0, b1] of bands) {
          const [cx0, cy0, cx1, cy1] = useRows
            ? trimBox(rgba, W, x0, b0, x1, b1, bg)
            : trimBox(rgba, W, b0, y0, b1, y1, bg);
          if (cx1 - cx0 >= minSize && cy1 - cy0 >= minSize) {
            children.push(split(cx0, cy0, cx1, cy1, depth + 1));
          }
        }
        if (children.length >= 2) {
          const gaps = [];
          for (let i = 1; i < children.length; i++) {
            const g = useRows
              ? (children[i].y - (children[i - 1].y + children[i - 1].h))
              : (children[i].x - (children[i - 1].x + children[i - 1].w));
            if (g > 0) gaps.push(g);
          }
          const pt = Math.max(0, children[0].y - y0);
          const pl = Math.max(0, children[0].x - x0);
          const last = children[children.length - 1];
          const pb = Math.max(0, y1 - (last.y + last.h));
          const pr = Math.max(0, x1 - (last.x + last.w));
          // Convert child coords to parent-relative
          children.forEach(ch => { ch.x -= x0; ch.y -= y0; });
          return {
            type: 'FRAME',
            name: depth === 0 ? 'Screenshot Layout' : (useRows ? 'Section' : 'Row'),
            x: x0, y: y0, w: bw, h: bh,
            layoutMode: useRows ? 'VERTICAL' : 'HORIZONTAL',
            layoutWrap: 'NO_WRAP',
            itemSpacing: Math.round(median(gaps) || minGap),
            paddingTop: useRows ? Math.round(pt) : Math.round(Math.min(...children.map(c => c.y))),
            paddingLeft: useRows ? Math.round(Math.min(...children.map(c => c.x))) : Math.round(pl),
            paddingBottom: useRows ? Math.round(pb) : Math.max(0, Math.round(bh - Math.max(...children.map(c => c.y + c.h)))),
            paddingRight: useRows ? Math.max(0, Math.round(bw - Math.max(...children.map(c => c.x + c.w)))) : Math.round(pr),
            primaryAxisAlignItems: 'MIN',
            counterAxisAlignItems: 'MIN',
            sizingH: 'FIXED',
            sizingV: 'FIXED',
            clipsContent: false,
            fills,
            cornerRadii: [0, 0, 0, 0],
            children
          };
        }
      }

      // Single tight inner content region? Recurse once if significant margin around it
      const [tx0, ty0, tx1, ty1] = trimBox(rgba, W, x0, y0, x1, y1, bg);
      const shrink = ((bw - (tx1 - tx0)) > minGap * 2) || ((bh - (ty1 - ty0)) > minGap * 2);
      if (shrink && (tx1 - tx0) >= minSize * 2 && (ty1 - ty0) >= minSize * 2 && depth + 1 < maxDepth) {
        const inner = split(tx0, ty0, tx1, ty1, depth + 1);
        const padT = ty0 - y0, padL = tx0 - x0, padB = y1 - ty1, padR = x1 - tx1;
        inner.x = padL; inner.y = padT;
        return {
          type: 'FRAME', name: `Card ${++idCounter}`,
          x: x0, y: y0, w: bw, h: bh,
          layoutMode: 'VERTICAL', layoutWrap: 'NO_WRAP', itemSpacing: 0,
          paddingTop: Math.round(padT), paddingLeft: Math.round(padL),
          paddingBottom: Math.round(padB), paddingRight: Math.round(padR),
          primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN',
          sizingH: 'FIXED', sizingV: 'HUG', clipsContent: false,
          fills, cornerRadii: [depth > 0 ? 8 : 0, depth > 0 ? 8 : 0, depth > 0 ? 8 : 0, depth > 0 ? 8 : 0],
          children: [inner]
        };
      }

      // Leaf image region
      const dens = regionVariance(rgba, W, x0, y0, x1, y1, bg);
      return {
        type: 'RECTANGLE',
        name: dens > 0.08 ? `Image ${++idCounter}` : `Block ${++idCounter}`,
        x: x0, y: y0, w: Math.max(1, bw), h: Math.max(1, bh),
        crop: dens > 0.03 ? { x: x0, y: y0, w: Math.max(1, bw), h: Math.max(1, bh) } : null,
        fills, cornerRadii: [0, 0, 0, 0], layoutPositioning: 'AUTO'
      };
    }

    const root = split(0, 0, W, H, 0);
    return {
      format: 'pixellens-figma',
      version: 2,
      title: opts.title || 'Image Auto Layout',
      width: W,
      height: H,
      root
    };
  }

  // Browser helper: decodes screenshot, segments via XY-Cut, embeds cropped high-res fills
  async function imageToLayoutJson(dataUrl, title = 'Image Auto Layout') {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
    const origW = img.naturalWidth, origH = img.naturalHeight;
    const scale = Math.min(1, 900 / Math.max(origW, origH));
    const aw = Math.max(16, Math.round(origW * scale));
    const ah = Math.max(16, Math.round(origH * scale));
    const c = document.createElement('canvas');
    c.width = aw; c.height = ah;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, aw, ah);
    const rgba = ctx.getImageData(0, 0, aw, ah).data;

    const layout = segmentRgba(rgba, aw, ah, { title });
    const sx = origW / aw, sy = origH / ah;

    // Rescale coordinates back to original resolution & embed cropped PNG fills
    const cropCanvas = document.createElement('canvas');
    const cropCtx = cropCanvas.getContext('2d');
    function hydrate(node) {
      node.x = Math.round(node.x * sx);
      node.y = Math.round(node.y * sy);
      node.w = Math.max(1, Math.round(node.w * sx));
      node.h = Math.max(1, Math.round(node.h * sy));
      if (node.type === 'FRAME') {
        node.itemSpacing = Math.round((node.itemSpacing || 0) * (node.layoutMode === 'HORIZONTAL' ? sx : sy));
        node.paddingTop = Math.round((node.paddingTop || 0) * sy);
        node.paddingBottom = Math.round((node.paddingBottom || 0) * sy);
        node.paddingLeft = Math.round((node.paddingLeft || 0) * sx);
        node.paddingRight = Math.round((node.paddingRight || 0) * sx);
      }
      if (node.crop) {
        const cx = Math.max(0, Math.round(node.crop.x * sx));
        const cy = Math.max(0, Math.round(node.crop.y * sy));
        const cw = Math.min(origW - cx, Math.max(1, Math.round(node.crop.w * sx)));
        const ch = Math.min(origH - cy, Math.max(1, Math.round(node.crop.h * sy)));
        // Cap individual crop to Figma's 4000px max side cleanly
        const cs = Math.min(1, 3800 / Math.max(cw, ch));
        cropCanvas.width = Math.max(1, Math.round(cw * cs));
        cropCanvas.height = Math.max(1, Math.round(ch * cs));
        cropCtx.drawImage(img, cx, cy, cw, ch, 0, 0, cropCanvas.width, cropCanvas.height);
        node.fills = [{ type: 'IMAGE', dataUrl: cropCanvas.toDataURL('image/png'), scaleMode: 'FILL' }];
        delete node.crop;
      }
      if (Array.isArray(node.children)) node.children.forEach(hydrate);
    }
    hydrate(layout.root);
    layout.width = origW;
    layout.height = origH;
    return layout;
  }

  // Optional BYO Vision AI converter (local Ollama, or user's own Gemini / OpenAI key)
  function buildVisionPrompt(w, h, bandIdx, totalBands, strictRetry) {
    const bandNote = totalBands > 1
      ? `This image is horizontal slice ${bandIdx + 1} of ${totalBands} from a full-page website screenshot (${w}x${h} px). Reconstruct EVERY element visible inside THIS slice faithfully.`
      : `Reconstruct EVERY element visible inside this ${w}x${h} px UI screenshot faithfully.`;
    const retryNote = strictRetry
      ? `\nCRITICAL RETRY: Your previous response returned almost no editable TEXT layers. Do NOT return a giant cropBox of the screenshot! Transcribe every visible headline, subtitle, nav link, paragraph, price, badge, FAQ item, and button label as real "type":"TEXT" nodes.`
      : '';
    return `${bandNote}
Output ONLY a strict JSON object matching this exact schema (NO markdown fences, NO commentary, pure JSON only):
{"format":"pixellens-figma","version":2,"title":"Screen","width":${w},"height":${h},"root":{"type":"FRAME","name":"Section ${bandIdx + 1}","x":0,"y":0,"w":${w},"h":${h},"layoutMode":"VERTICAL","itemSpacing":16,"paddingTop":24,"paddingRight":24,"paddingBottom":24,"paddingLeft":24,"primaryAxisAlignItems":"MIN","counterAxisAlignItems":"MIN","fills":[{"type":"SOLID","color":{"r":1,"g":1,"b":1,"a":1}}],"children":[...]}}

Strict reconstruction rules:
1. Root "w" MUST be ${w} and "h" MUST be ${h}. Match every element's real pixel width, height, padding, gap, alignment, background color/gradient, border, and corner radius. ALWAYS preserve the ACTUAL background color of the UI (dark, colored, or gradient) — do NOT default to white!
2. Every heading, paragraph, nav item, label, price, bullet, FAQ question, and button text MUST be an editable "type":"TEXT" node:
   {"type":"TEXT","name":"Headline","x":0,"y":0,"w":600,"h":48,"characters":"Exact visible text","fontFamily":"Inter","fontSize":40,"fontWeight":700,"lineHeight":48,"textAlignHorizontal":"LEFT","wrapMode":"HEIGHT","color":{"r":0.06,"g":0.09,"b":0.16,"a":1}}
   (fontWeight: 400/500/600/700/800; color RGB values MUST be floats 0..1; textAlignHorizontal: "LEFT"|"CENTER"|"RIGHT").
3. Every navbar, section, card, pricing tier, accordion row, button, pill, input, and divider MUST be a "type":"FRAME" with layoutMode "HORIZONTAL" | "VERTICAL" | "NONE", realistic itemSpacing, paddingTop/Right/Bottom/Left, fills, optional strokes [{"color":{"r":0,"g":0,"b":0,"a":0.1},"weights":[1,1,1,1]}], and cornerRadii [tl,tr,br,bl].
4. Use "type":"RECTANGLE" with "cropBox":{"x":0..1,"y":0..1,"w":0..1,"h":0..1} (normalized 0..1 relative to THIS ${w}x${h} slice, strictly 0 <= x+w <= 1 and 0 <= y+h <= 1) ONLY for real photographs, user avatars, brand icons, or complex artwork. Crop TIGHTLY to the photo/avatar bounds — never include neighboring text, headers, or footers inside a cropBox!
5. Emit each visible card, heading, or paragraph EXACTLY ONCE — do NOT duplicate cards. Ignore any browser scrollbar on the right edge. Give single-line labels, prices, buttons, and footer headings generous width so words never wrap mid-word.${retryNote}`;
  }

  // Find clean flat horizontal cut rows so tall full-page screenshots slice cleanly between sections
  function computeBandCuts(img, targetBandH) {
    const W = img.naturalWidth, H = img.naturalHeight;
    if (H <= Math.round(W * 1.45)) return [[0, H]];
    const probeW = Math.min(320, W);
    const scale = probeW / W;
    const probeH = Math.max(1, Math.round(H * scale));
    const c = document.createElement('canvas');
    c.width = probeW; c.height = probeH;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, probeW, probeH);
    const rgba = ctx.getImageData(0, 0, probeW, probeH).data;

    const rowEnergy = new Float32Array(probeH);
    for (let y = 0; y < probeH; y++) {
      let sum = 0;
      const base = y * probeW * 4;
      for (let x = 2; x < probeW - 14; x += 2) {
        const i = base + x * 4, j = base + (x + 2) * 4;
        sum += Math.abs(rgba[i] - rgba[j]) + Math.abs(rgba[i + 1] - rgba[j + 1]) + Math.abs(rgba[i + 2] - rgba[j + 2]);
      }
      rowEnergy[y] = sum;
    }

    const cuts = [0];
    const searchRad = Math.round(220 * scale);
    let y = targetBandH;
    while (y < H - Math.round(targetBandH * 0.45)) {
      const py = Math.round(y * scale);
      const lo = Math.max(Math.round((cuts[cuts.length - 1] + 450) * scale), py - searchRad);
      const hi = Math.min(probeH - Math.round(250 * scale), py + searchRad);
      let bestPy = py, bestE = Infinity;
      for (let k = lo; k <= hi; k++) {
        // Average 3 adjacent rows for a true gutter instead of a 1px gap
        const e = (rowEnergy[Math.max(0, k - 1)] + rowEnergy[k] + rowEnergy[Math.min(probeH - 1, k + 1)]) / 3;
        if (e < bestE) { bestE = e; bestPy = k; }
      }
      const cutY = Math.round(bestPy / scale);
      if (cutY <= cuts[cuts.length - 1] + 300) break;
      cuts.push(cutY);
      y = cutY + targetBandH;
    }
    cuts.push(H);
    const bands = [];
    for (let i = 0; i < cuts.length - 1; i++) bands.push([cuts[i], cuts[i + 1]]);
    return bands;
  }

  function countNodeKinds(node, out = { frames: 0, texts: 0, crops: 0, maxCropAreaRatio: 0 }, totalArea = 1) {
    if (!node) return out;
    if (node.type === 'TEXT') out.texts++;
    else if (node.type === 'FRAME') out.frames++;
    if (node.cropBox) {
      out.crops++;
      const b = node.cropBox;
      const ar = (b.w > 1 || b.h > 1) ? ((b.w * b.h) / Math.max(1, totalArea)) : (b.w * b.h);
      if (ar > out.maxCropAreaRatio) out.maxCropAreaRatio = ar;
    }
    if (Array.isArray(node.children)) node.children.forEach(ch => countNodeKinds(ch, out, totalArea));
    return out;
  }

  function rescaleNodeTree(node, sx, sy) {
    if (!node || (Math.abs(sx - 1) < 0.02 && Math.abs(sy - 1) < 0.02)) return;
    if (typeof node.x === 'number') node.x = Math.round(node.x * sx);
    if (typeof node.y === 'number') node.y = Math.round(node.y * sy);
    if (typeof node.w === 'number') node.w = Math.max(1, Math.round(node.w * sx));
    if (typeof node.h === 'number') node.h = Math.max(1, Math.round(node.h * sy));
    if (node.type === 'FRAME') {
      if (typeof node.paddingTop === 'number') node.paddingTop = Math.round(node.paddingTop * sy);
      if (typeof node.paddingBottom === 'number') node.paddingBottom = Math.round(node.paddingBottom * sy);
      if (typeof node.paddingLeft === 'number') node.paddingLeft = Math.round(node.paddingLeft * sx);
      if (typeof node.paddingRight === 'number') node.paddingRight = Math.round(node.paddingRight * sx);
      if (typeof node.itemSpacing === 'number') node.itemSpacing = Math.round(node.itemSpacing * (node.layoutMode === 'HORIZONTAL' ? sx : sy));
    }
    if (node.type === 'TEXT' && typeof node.fontSize === 'number') {
      node.fontSize = Math.max(8, Math.round(node.fontSize * sy));
      if (typeof node.lineHeight === 'number') node.lineHeight = Math.round(node.lineHeight * sy);
    }
    if (Array.isArray(node.children)) node.children.forEach(ch => rescaleNodeTree(ch, sx, sy));
  }

  // Robust LLM JSON parser: repairs trailing commas, raw newlines/control chars,
  // unclosed strings, and truncated trailing objects so one syntax glitch never loses a conversion.
  function safeParseVisionJson(rawText) {
    const cleaned = String(rawText || '').replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
    if (!cleaned) throw new Error('Vision model returned an empty response.');
    const start = cleaned.indexOf('{');
    if (start < 0) throw new Error('Vision model did not return JSON.');
    let src = cleaned.slice(start);
    const tryParse = s => { try { return JSON.parse(s); } catch (_) { return null; } };

    // 1. Direct parse
    let parsed = tryParse(src);
    if (parsed) return parsed;

    // 2. Trim anything after last '}' and clean common LLM mistakes
    const lastBrace = src.lastIndexOf('}');
    const sanitize = s => {
      let out = '', inStr = false, esc = false;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i], code = s.charCodeAt(i);
        if (inStr) {
          if (esc) { out += ch; esc = false; continue; }
          if (ch === '\\') { out += ch; esc = true; continue; }
          if (ch === '"') { out += ch; inStr = false; continue; }
          if (code === 10) { out += '\\n'; continue; }
          if (code === 13) { out += '\\r'; continue; }
          if (code === 9) { out += '\\t'; continue; }
          if (code < 32) continue;
          out += ch;
        } else {
          if (ch === '"') { out += ch; inStr = true; continue; }
          out += ch;
        }
      }
      return out.replace(/,\s*([}\]])/g, '$1');
    };

    const sane = sanitize(src);
    parsed = tryParse(sane);
    if (parsed) return parsed;
    if (lastBrace > 0) {
      parsed = tryParse(sanitize(src.slice(0, lastBrace + 1)));
      if (parsed) return parsed;
    }

    // 3. Auto-close truncated JSON tail: walk valid prefix stack and close open brackets/braces
    const stack = [];
    let inStr = false, esc = false;
    let lastCompleteIdx = -1;
    for (let i = 0; i < sane.length; i++) {
      const ch = sane[i];
      if (inStr) {
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{' || ch === '[') { stack.push(ch); continue; }
      if (ch === '}' || ch === ']') {
        if ((ch === '}' && stack[stack.length - 1] === '{') || (ch === ']' && stack[stack.length - 1] === '[')) {
          stack.pop();
          lastCompleteIdx = i;
        }
      }
    }
    if (lastCompleteIdx > 0) {
      let prefix = sane.slice(0, lastCompleteIdx + 1).replace(/,\s*$/, '');
      const rem = [];
      let is2 = false, e2 = false;
      for (let i = 0; i < prefix.length; i++) {
        const ch = prefix[i];
        if (is2) { if (e2) e2 = false; else if (ch === '\\') e2 = true; else if (ch === '"') is2 = false; continue; }
        if (ch === '"') is2 = true;
        else if (ch === '{') rem.push('}');
        else if (ch === '[') rem.push(']');
        else if ((ch === '}' || ch === ']') && rem.length) rem.pop();
      }
      parsed = tryParse((prefix + rem.reverse().join('')).replace(/,\s*([}\]])/g, '$1'));
      if (parsed) return parsed;
    }

    throw new Error('Vision model returned malformed JSON — retrying smaller/simpler slice.');
  }

  async function callVisionApi(bandDataUrl, prompt, opts) {
    const provider = opts.provider || 'ollama';
    const b64 = String(bandDataUrl).split(',')[1] || '';
    const mime = (String(bandDataUrl).match(/^data:([^;]+)/) || [])[1] || 'image/jpeg';
    const timeoutMs = opts.timeoutMs || 65000;
    const withTimeout = async (url, init) => {
      const ctrl = new AbortController();
      const onExtAbort = () => ctrl.abort();
      if (opts.signal) {
        if (opts.signal.aborted) throw new Error('Cancelled.');
        opts.signal.addEventListener('abort', onExtAbort, { once: true });
      }
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        return await fetch(url, { ...init, signal: ctrl.signal });
      } catch (err) {
        if (opts.signal && opts.signal.aborted) throw new Error('Cancelled.');
        if (err && err.name === 'AbortError') throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
        throw err;
      } finally {
        clearTimeout(t);
        if (opts.signal) opts.signal.removeEventListener('abort', onExtAbort);
      }
    };
    let text = '';

    if (provider === 'ollama') {
      const base = String(opts.ollamaUrl || 'http://localhost:11434').replace('://127.0.0.1', '://localhost').replace(/\/+$/, '');
      const res = await withTimeout(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: opts.model || 'llama3.2-vision',
          stream: false,
          format: 'json',
          messages: [{ role: 'user', content: prompt, images: [b64] }]
        })
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const j = await res.json();
      text = j && j.message ? j.message.content : '';
    } else if (provider === 'gemini') {
      if (!opts.apiKey) throw new Error('Enter your Gemini API key first.');
      const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
      const primary = opts.model || 'gemini-3.5-flash-lite';
      const fallbackPool = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'];
      const modelQueue = [primary, ...fallbackPool.filter(m => m !== primary)];
      let lastErr = null;
      for (let mi = 0; mi < modelQueue.length; mi++) {
        const model = modelQueue[mi];
        let useThinking = true;
        for (let attempt = 0; attempt < 2; attempt++) {
          const genCfg = { responseMimeType: 'application/json', maxOutputTokens: 32768 };
          if (useThinking && /gemini-3/i.test(model)) {
            genCfg.thinkingConfig = { thinkingLevel: /flash-lite/i.test(model) ? 'MINIMAL' : 'LOW' };
          }
          let res;
          try {
            res = await withTimeout(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(opts.apiKey)}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: b64 } }] }],
                generationConfig: genCfg
              })
            });
          } catch (netErr) {
            if (opts.signal && opts.signal.aborted) throw netErr;
            lastErr = netErr;
            if (attempt === 0) { onProgress(`${model} timed out — switching to faster model…`); break; }
            break;
          }
          const j = await res.json().catch(() => ({}));
          if (res.ok) {
            const cand = j?.candidates?.[0];
            text = cand?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('') || '';
            lastErr = null;
            break;
          }
          const msg = j?.error?.message || res.statusText;
          // If the model doesn't support thinkingConfig, retry cleanly without it once
          if (res.status === 400 && /thinking/i.test(msg) && useThinking) {
            useThinking = false;
            attempt--;
            continue;
          }
          lastErr = new Error(`Gemini HTTP ${res.status} (${model}): ${msg}`);
          const retryable = res.status === 503 || res.status === 429 || res.status === 500;
          if (!retryable && res.status !== 404) throw lastErr;
          if (retryable && attempt === 0) {
            const waitMs = res.status === 429 ? 2500 : 1200;
            onProgress(`${model} busy (${res.status}) — retrying in ${(waitMs / 1000).toFixed(1)}s…`);
            await new Promise(r => setTimeout(r, waitMs));
            continue;
          }
          if (mi < modelQueue.length - 1) {
            onProgress(`${model} unavailable (${res.status}) — switching to ${modelQueue[mi + 1]}…`);
          }
          break;
        }
        if (!lastErr && text) break;
      }
      if (lastErr) throw lastErr;
    } else if (provider === 'openai') {
      if (!opts.apiKey) throw new Error('Enter your OpenAI API key first.');
      const model = opts.model || 'gpt-4.1-mini';
      const res = await withTimeout('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify({
          model,
          max_completion_tokens: /gpt-5/i.test(model) ? 32768 : 16384,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: bandDataUrl } }] }]
        })
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}: ${j?.error?.message || res.statusText}`);
      const choice = j?.choices?.[0];
      text = choice?.message?.content || '';
    } else {
      throw new Error(`Unknown provider: ${provider}`);
    }

    const layout = safeParseVisionJson(text);
    if (!layout || !layout.root) throw new Error('Vision model returned invalid layout JSON.');
    return layout;
  }

  async function visionToLayoutJson(dataUrl, opts) {
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
    const origW = img.naturalWidth, origH = img.naturalHeight;

    // Balanced slices: ~2200px for 1920px desktop, ~950px for 390px mobile so cards aren't duplicated
    const targetBandH = origW <= 600
      ? Math.max(850, Math.min(1100, Math.round(origW * 2.4)))
      : Math.min(2200, Math.max(1100, Math.round(origW * 1.15)));
    const bands = computeBandCuts(img, targetBandH);
    const bandCv = document.createElement('canvas');
    const bandCtx = bandCv.getContext('2d');
    const cropCv = document.createElement('canvas');
    const cropCtx = cropCv.getContext('2d');
    const sectionNodes = [];
    let totalTexts = 0, totalFrames = 0, totalImages = 0, fallbackBands = 0;

    for (let bi = 0; bi < bands.length; bi++) {
      if (opts.signal && opts.signal.aborted) throw new Error('Cancelled.');
      const [y0, y1] = bands[bi];
      const bh = Math.max(1, y1 - y0);
      // Fast crisp 1200px JPEG upload cuts latency & token bloat dramatically
      const apiScale = Math.min(1, 1200 / origW);
      bandCv.width = Math.max(1, Math.round(origW * apiScale));
      bandCv.height = Math.max(1, Math.round(bh * apiScale));
      bandCtx.drawImage(img, 0, y0, origW, bh, 0, 0, bandCv.width, bandCv.height);
      const bandUrl = bandCv.toDataURL('image/jpeg', 0.80);

      if (bands.length > 1) onProgress(`Section ${bi + 1}/${bands.length} · reconstructing…`, bi / bands.length);
      else onProgress(`Reconstructing editable layers…`, 0.25);

      let layout = null;
      let stats = { frames: 0, texts: 0, crops: 0, maxCropAreaRatio: 0 };
      try {
        layout = await callVisionApi(bandUrl, buildVisionPrompt(origW, bh, bi, bands.length, false), opts);
        stats = countNodeKinds(layout.root, undefined, origW * bh);
        if (stats.texts === 0 && stats.maxCropAreaRatio >= 0.85) {
          onProgress(`Section ${bi + 1}/${bands.length} · retrying for editable text…`, (bi + 0.4) / bands.length);
          const retry = await callVisionApi(bandUrl, buildVisionPrompt(origW, bh, bi, bands.length, true), opts);
          const rStats = countNodeKinds(retry.root, undefined, origW * bh);
          if (rStats.texts > stats.texts || rStats.maxCropAreaRatio < stats.maxCropAreaRatio) {
            layout = retry; stats = rStats;
          }
        }
      } catch (bandErr) {
        if (opts.signal && opts.signal.aborted) throw bandErr;
        if (bands.length === 1) throw bandErr;
        // Graceful fallback: keep the remaining reconstructed sections intact!
        fallbackBands++;
        onProgress(`Section ${bi + 1}/${bands.length} fell back to image (${bandErr.message})`, (bi + 1) / bands.length);
        layout = { root: { type: 'RECTANGLE', name: `Section ${bi + 1} (image)`, x: 0, y: y0, w: origW, h: bh, cropBox: { x: 0, y: 0, w: 1, h: 1 } } };
        stats = { frames: 0, texts: 0, crops: 1, maxCropAreaRatio: 1 };
      }

      // Rescale root coordinates if the model returned normalized or different coordinate dimensions
      const root = layout.root;
      if (root.w > 0 && root.h > 0 && (Math.abs(root.w - origW) > origW * 0.08 || Math.abs(root.h - bh) > bh * 0.08)) {
        rescaleNodeTree(root, origW / root.w, bh / root.h);
      }
      root.x = 0; root.y = y0; root.w = origW; root.h = bh;
      // Let reconstructed VERTICAL Auto Layout sections hug their actual rendered text height
      // so wrapped text pushes siblings down cleanly instead of overlapping cards below.
      const markHug = n => {
        if (!n || n.type !== 'FRAME') return;
        const lm = String(n.layoutMode || '').toUpperCase();
        if (lm === 'VERTICAL' && Array.isArray(n.children) && n.children.length > 0 && !n.clipsContent) {
          n.sizingV = 'HUG';
        }
        if (Array.isArray(n.children)) n.children.forEach(markHug);
      };
      markHug(root);
      if (bands.length > 1) root.name = `Section ${bi + 1}`;

      // Slice real cropBox photos from the FULL-RESOLUTION band inside original img!
      function fillBandCrops(node) {
        if (node.cropBox) {
          const b = node.cropBox;
          const isPx = b.x > 1 || b.y > 1 || b.w > 1 || b.h > 1;
          const bx = isPx ? b.x : b.x * origW;
          const by = isPx ? b.y : b.y * bh;
          const bw = isPx ? b.w : b.w * origW;
          const bh2 = isPx ? b.h : b.h * bh;
          const x = Math.max(0, Math.min(origW - 1, Math.round(bx)));
          const y = Math.max(0, Math.min(bh - 1, Math.round(by)));
          const w = Math.min(origW - x, Math.max(1, Math.round(bw)));
          const h = Math.min(bh - y, Math.max(1, Math.round(bh2)));
          const cs = Math.min(1, 3800 / Math.max(w, h));
          cropCv.width = Math.max(1, Math.round(w * cs));
          cropCv.height = Math.max(1, Math.round(h * cs));
          cropCtx.drawImage(img, x, y0 + y, w, h, 0, 0, cropCv.width, cropCv.height);
          node.fills = [{ type: 'IMAGE', dataUrl: cropCv.toDataURL('image/png'), scaleMode: 'FILL' }];
          delete node.cropBox;
        }
        if (Array.isArray(node.children)) node.children.forEach(fillBandCrops);
      }
      fillBandCrops(root);
      totalTexts += stats.texts;
      totalFrames += stats.frames;
      totalImages += stats.crops;
      sectionNodes.push(root);

      if (bi < bands.length - 1) await new Promise(r => setTimeout(r, 600));
    }

    const finalRoot = sectionNodes.length === 1
      ? sectionNodes[0]
      : {
          type: 'FRAME', name: opts.title || 'Full Page Design',
          x: 0, y: 0, w: origW, h: origH,
          layoutMode: 'VERTICAL', layoutWrap: 'NO_WRAP',
          itemSpacing: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
          primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN',
          sizingH: 'FIXED', sizingV: 'HUG', clipsContent: false,
          fills: sectionNodes[0].fills && sectionNodes[0].fills.length ? sectionNodes[0].fills : [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }],
          children: sectionNodes
        };

    return {
      format: 'pixellens-figma',
      version: 2,
      title: opts.title || 'Screenshot Design',
      width: origW,
      height: origH,
      stats: { bands: bands.length, texts: totalTexts, frames: totalFrames, images: totalImages, fallbackBands },
      root: finalRoot
    };
  }

  window.PLImageLayout = { segmentRgba, imageToLayoutJson, visionToLayoutJson, safeParseVisionJson, version: 2 };
})();
