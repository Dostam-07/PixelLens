(() => {
  'use strict';
  if (window.PLExport) return;

  const U = window.PLUtils;
  const fetchedSheets = new Map();
  const sheetNeeds = new Map();

  const EXPORT_PROPS = [
    'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index',
    'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height',
    'box-sizing', 'overflow', 'overflow-x', 'overflow-y',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'flex', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
    'justify-content', 'align-items', 'align-self', 'align-content', 'gap', 'row-gap', 'column-gap',
    'grid-template-columns', 'grid-template-rows', 'grid-column', 'grid-row', 'place-items',
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
    'text-align', 'text-transform', 'text-decoration', 'white-space', 'word-break', 'color',
    'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
    'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
    'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
    'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
    'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
    'box-shadow', 'opacity', 'transform', 'transform-origin', 'filter', 'backdrop-filter',
    'cursor', 'transition', 'animation'
  ];

  const MEASURE_PROPS = [
    'color', 'background-color', 'font-size', 'font-weight', 'font-family',
    'line-height', 'border-top-left-radius', 'opacity', 'display'
  ];

  const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
  const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template']);
  const MAX_NODES = 1200;

  function readable(sheet) {
    try { if (sheet.cssRules) return sheet.cssRules; } catch (_) {}
    const cached = sheet.href ? fetchedSheets.get(sheet.href) : null;
    return cached && cached.cssRules ? cached.cssRules : null;
  }

  function forget() {
    for (const [k, v] of fetchedSheets.entries()) if (!v) fetchedSheets.delete(k);
    sheetNeeds.clear();
  }

  async function prepare(doc = document) {
    const sheets = [...(doc.styleSheets || [])];
    const missing = [];
    await Promise.all(sheets.map(async sh => {
      if (!sh.href) return;
      if (/fonts\.googleapis\.com|use\.typekit\.net|fonts\.bunny\.net/.test(sh.href)) return;
      try { void sh.cssRules; return; } catch (_) {}
      if (fetchedSheets.has(sh.href)) {
        const need = sheetNeeds.get(sh.href);
        if (need) missing.push(need);
        return;
      }
      fetchedSheets.set(sh.href, null);
      let text = null;
      try {
        const r = await fetch(sh.href, { mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(4000) });
        if (r.ok) text = await r.text();
      } catch (_) {}
      if (text == null) {
        const via = await U.sendMsg({ type: 'PL_CSS_FETCH', url: sh.href });
        if (via && via.ok && via.text) text = via.text;
        else if (via && via.needs) {
          sheetNeeds.set(sh.href, via.needs);
          missing.push(via.needs);
        }
      }
      if (text != null) {
        try {
          const copy = new CSSStyleSheet({ baseURL: sh.href });
          copy.replaceSync(text);
          fetchedSheets.set(sh.href, copy);
          sheetNeeds.delete(sh.href);
        } catch (_) {}
      }
    }));
    return { needs: [...new Set(missing)] };
  }

  function absUrl(u) {
    try { return new URL(u, location.href).href; } catch (_) { return u; }
  }

  function compactProp(k, v) {
    if (!v || v === 'none' || v === 'normal' || v === 'auto') return v;
    if (/color/i.test(k)) {
      const c = U.parseColor(v);
      if (c) return U.toHex(c);
    }
    return v.replace(/\s+/g, ' ').trim();
  }

  function diffStyles(el, parentCs) {
    const cs = getComputedStyle(el);
    const out = {};
    for (const p of EXPORT_PROPS) {
      const val = cs.getPropertyValue(p);
      if (!val) continue;
      if (p === 'transition' && /^all 0s|^none/.test(val)) continue;
      if (p === 'animation' && /^none/.test(val)) continue;
      if (p === 'opacity' && val === '1') continue;
      if (p === 'position' && val === 'static') continue;
      if (p === 'z-index' && val === 'auto') continue;
      if (p === 'box-shadow' && val === 'none') continue;
      if (p === 'filter' && val === 'none') continue;
      if (p === 'backdrop-filter' && val === 'none') continue;
      if (p === 'transform' && val === 'none') continue;
      if (p === 'background-image' && val === 'none') continue;
      if (p === 'background-color' && /rgba\(\d+,\s*\d+,\s*\d+,\s*0\)/.test(val)) continue;
      if (/^border-(top|right|bottom|left)-style$/.test(p) && val === 'none') continue;
      if (/^border-(top|right|bottom|left)-width$/.test(p) && val === '0px') continue;
      if (/^border-.*-radius$/.test(p) && val === '0px') continue;
      if (/^(margin|padding)-/.test(p) && val === '0px') continue;
      if (parentCs && /^(font-|color|line-height|letter-spacing|text-align|text-transform|white-space|word-break|cursor)/.test(p)) {
        if (parentCs.getPropertyValue(p) === val && el.parentElement) continue;
      }
      out[p] = compactProp(p, val);
    }
    // Fold uniform border
    if (
      out['border-top-width'] &&
      out['border-top-width'] === out['border-right-width'] &&
      out['border-top-width'] === out['border-bottom-width'] &&
      out['border-top-width'] === out['border-left-width'] &&
      out['border-top-color'] === out['border-right-color'] &&
      out['border-top-style'] === out['border-right-style']
    ) {
      out.border = `${out['border-top-width']} ${out['border-top-style'] || 'solid'} ${out['border-top-color'] || ''}`.trim();
      ['top', 'right', 'bottom', 'left'].forEach(s => {
        delete out[`border-${s}-width`];
        delete out[`border-${s}-style`];
        delete out[`border-${s}-color`];
      });
    }
    // Fold uniform border-radius
    const rs = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(c => out[`border-${c}-radius`] || '0px');
    if (rs.some(v => v !== '0px') && rs.every(v => v === rs[0])) {
      out['border-radius'] = rs[0];
      ['top-left', 'top-right', 'bottom-right', 'bottom-left'].forEach(c => delete out[`border-${c}-radius`]);
    }
    // Fold margin/padding
    for (const box of ['margin', 'padding']) {
      const t = out[`${box}-top`] || '0px';
      const r = out[`${box}-right`] || '0px';
      const b = out[`${box}-bottom`] || '0px';
      const l = out[`${box}-left`] || '0px';
      if ([t, r, b, l].some(v => v !== '0px')) {
        if (t === r && r === b && b === l) out[box] = t;
        else if (t === b && r === l) out[box] = `${t} ${r}`;
        else out[box] = `${t} ${r} ${b} ${l}`;
        ['top', 'right', 'bottom', 'left'].forEach(s => delete out[`${box}-${s}`]);
      }
    }
    return out;
  }

  function collectStates(el, rulesIndex) {
    const states = {};
    for (const rule of rulesIndex) {
      if (!rule.state || !rule.base) continue;
      let match = false;
      try { match = el.matches(rule.base); } catch (_) {}
      if (!match) continue;
      states[rule.state] = states[rule.state] || {};
      for (const [k, v] of rule.decls) states[rule.state][k] = v;
    }
    return states;
  }

  function indexStateRules(doc = document) {
    const out = [];
    const STATE_RE = /:(hover|focus-visible|focus|active)(?![\w-])/;
    function walk(rules) {
      if (!rules) return;
      for (const r of rules) {
        if (r.cssRules && r.type !== 1) { walk(r.cssRules); continue; }
        if (r.type !== 1 || !r.selectorText) continue;
        for (const part of r.selectorText.split(',')) {
          const m = part.match(STATE_RE);
          if (!m) continue;
          const base = part.replace(/:(hover|focus-visible|focus-within|focus|active)(?![\w-])/g, '').trim();
          if (!base || base === '*' || /::/.test(base)) continue;
          const decls = [];
          for (let i = 0; i < r.style.length; i++) {
            const p = r.style[i];
            if (/^(color|background|border|box-shadow|opacity|transform|outline|text-decoration)/.test(p)) {
              decls.push([p, r.style.getPropertyValue(p)]);
            }
          }
          if (decls.length) out.push({ base, state: m[1], decls });
        }
      }
    }
    for (const sh of [...(doc.styleSheets || []), ...(doc.adoptedStyleSheets || [])]) {
      walk(readable(sh));
    }
    return out.slice(0, 800);
  }

  function slugClass(el, fallback, used) {
    let base = '';
    if (el.classList) {
      for (const c of el.classList) {
        if (/^[a-zA-Z][a-zA-Z0-9_-]{2,28}$/.test(c) && !/^(pl-|css-|sc-|jsx-)/.test(c)) {
          base = c.toLowerCase().replace(/[^a-z0-9-]/g, '-');
          break;
        }
      }
    }
    if (!base) base = fallback;
    let name = base;
    let n = 2;
    while (used.has(name)) name = `${base}-${n++}`;
    used.add(name);
    return name;
  }

  function toTailwindToken(k, v) {
    const arb = s => String(s).trim().replace(/"/g, "'").replace(/_/g, '\\_').replace(/\s+/g, '_');
    const pxNum = s => {
      const m = String(s).match(/^(-?[\d.]+)px$/);
      return m ? parseFloat(m[1]) : null;
    };
    const space = s => {
      const n = pxNum(s);
      if (n === 0) return '0';
      if (n === 1) return 'px';
      if (n !== null && (n / 4) % 0.5 === 0 && n >= 0 && n <= 384) return String(n / 4);
      return `[${arb(s)}]`;
    };
    const map = {
      display: { flex: 'flex', 'inline-flex': 'inline-flex', grid: 'grid', block: 'block', inline: 'inline', 'inline-block': 'inline-block', none: 'hidden' },
      position: { relative: 'relative', absolute: 'absolute', fixed: 'fixed', sticky: 'sticky' },
      'flex-direction': { row: 'flex-row', column: 'flex-col', 'row-reverse': 'flex-row-reverse', 'column-reverse': 'flex-col-reverse' },
      'flex-wrap': { wrap: 'flex-wrap', nowrap: 'flex-nowrap' },
      'justify-content': { 'flex-start': 'justify-start', 'flex-end': 'justify-end', center: 'justify-center', 'space-between': 'justify-between', 'space-around': 'justify-around', 'space-evenly': 'justify-evenly' },
      'align-items': { 'flex-start': 'items-start', 'flex-end': 'items-end', center: 'items-center', stretch: 'items-stretch', baseline: 'items-baseline' },
      'text-align': { left: 'text-left', center: 'text-center', right: 'text-right', justify: 'text-justify' },
      'text-transform': { uppercase: 'uppercase', lowercase: 'lowercase', capitalize: 'capitalize' },
      'font-style': { italic: 'italic' },
      'font-weight': { '100': 'font-thin', '200': 'font-extralight', '300': 'font-light', '400': 'font-normal', '500': 'font-medium', '600': 'font-semibold', '700': 'font-bold', '800': 'font-extrabold', '900': 'font-black' },
      overflow: { hidden: 'overflow-hidden', auto: 'overflow-auto', scroll: 'overflow-scroll', clip: 'overflow-clip' }
    };
    if (map[k] && map[k][v]) return map[k][v];
    if (k === 'width') return v === '100%' ? 'w-full' : `w-${space(v)}`;
    if (k === 'height') return v === '100%' ? 'h-full' : `h-${space(v)}`;
    if (k === 'gap') return `gap-${space(v)}`;
    if (k === 'row-gap') return `gap-y-${space(v)}`;
    if (k === 'column-gap') return `gap-x-${space(v)}`;
    if (k === 'padding') {
      const p = v.split(' ');
      if (p.length === 1) return `p-${space(p[0])}`;
      if (p.length === 2) return `py-${space(p[0])} px-${space(p[1])}`;
      return `p-[${arb(v)}]`;
    }
    if (k === 'margin') {
      const p = v.split(' ');
      if (p.length === 1) return `m-${space(p[0])}`;
      if (p.length === 2) return `my-${space(p[0])} mx-${space(p[1])}`;
      return `m-[${arb(v)}]`;
    }
    if (k === 'padding-top') return `pt-${space(v)}`;
    if (k === 'padding-right') return `pr-${space(v)}`;
    if (k === 'padding-bottom') return `pb-${space(v)}`;
    if (k === 'padding-left') return `pl-${space(v)}`;
    if (k === 'margin-top') return `mt-${space(v)}`;
    if (k === 'margin-right') return `mr-${space(v)}`;
    if (k === 'margin-bottom') return `mb-${space(v)}`;
    if (k === 'margin-left') return `ml-${space(v)}`;
    if (k === 'color') return `text-[${arb(v)}]`;
    if (k === 'background-color') return `bg-[${arb(v)}]`;
    if (k === 'font-size') return `text-[${arb(v)}]`;
    if (k === 'border-radius') return v === '9999px' ? 'rounded-full' : `rounded-[${arb(v)}]`;
    if (k === 'opacity') return `opacity-[${arb(v)}]`;
    return `[${k}:${arb(v)}]`;
  }

  function cleanInlineSvg(svgEl) {
    const clone = svgEl.cloneNode(true);
    clone.querySelectorAll('script, style, foreignObject').forEach(n => n.remove());
    clone.querySelectorAll('[id]').forEach(() => {});
    clone.querySelectorAll('use').forEach(u => {
      const href = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
      if (href.startsWith('#')) {
        const ref = document.getElementById(href.slice(1));
        if (ref) {
          const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          g.innerHTML = ref.innerHTML;
          u.replaceWith(g);
        }
      }
    });
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return clone.outerHTML;
  }

  function shapeOfNode(n) {
    if (!n || n.text != null) return 'TXT';
    if (n.rawSvg) return `SVG:${n.rawSvg.length}`;
    const ak = Object.keys(n.attrs || {}).sort().join(',');
    const ch = (n.children || []).map(shapeOfNode).join('|');
    return `${n.tag}[${ak}](${ch})`;
  }

  // Deep multi-field extractor across identical-shape sibling trees
  function collectFields(nodes, path = 'r', out = []) {
    const first = nodes[0];
    if (!first) return out;
    if (first.text != null) {
      const vals = nodes.map(n => n.text.trim());
      if (new Set(vals).size > 1) out.push({ path, kind: 'text', key: `text${out.length + 1}`, vals });
      return out;
    }
    if (first.rawSvg) return out;
    for (const attr of ['src', 'href', 'alt', 'placeholder']) {
      if (first.attrs && first.attrs[attr] !== undefined) {
        const vals = nodes.map(n => (n.attrs && n.attrs[attr]) || '');
        if (new Set(vals).size > 1) out.push({ path, kind: 'attr', attr, key: attr === 'src' ? `img${out.length + 1}` : attr === 'href' ? `link${out.length + 1}` : `${attr}${out.length + 1}`, vals });
      }
    }
    const chLen = (first.children || []).length;
    for (let c = 0; c < chLen; c++) {
      collectFields(nodes.map(n => n.children[c]), `${path}.${c}`, out);
    }
    return out;
  }

  function foldRuns(children, mode) {
    const out = [];
    const dataDecls = [];
    let listIdx = 1;
    let i = 0;
    while (i < children.length) {
      const ch = children[i];
      if (!ch || ch.text != null || ch.rawSvg) { out.push({ kind: 'single', node: ch }); i++; continue; }
      const sig = shapeOfNode(ch);
      let j = i + 1;
      while (j < children.length && children[j] && shapeOfNode(children[j]) === sig) j++;
      if (j - i >= 3) {
        const group = children.slice(i, j);
        const fields = collectFields(group);
        const varName = `items${listIdx++}`;
        if (fields.length > 0) {
          const rows = group.map((_, gi) => {
            const obj = {};
            fields.forEach(f => { obj[f.key] = f.vals[gi]; });
            return obj;
          });
          const half = rows.length / 2;
          const isMarquee = rows.length % 2 === 0 && rows.slice(0, half).every((r, k) => JSON.stringify(r) === JSON.stringify(rows[half + k]));
          const baseRows = isMarquee ? rows.slice(0, half) : rows;
          dataDecls.push(`const ${varName} = ${JSON.stringify(baseRows, null, 2)};${isMarquee ? ' // duplicated marquee' : ''}`);
          const fieldMap = new Map();
          fields.forEach(f => {
            const key = f.kind === 'attr' ? `${f.path}@${f.attr}` : f.path;
            fieldMap.set(key, f.key);
          });
          out.push({ kind: 'loop', node: group[0], varName, count: group.length, isMarquee, fields, fieldMap, mode });
        } else {
          out.push({ kind: 'loop', node: group[0], varName, count: group.length, isMarquee: false, fields: [], fieldMap: new Map(), mode });
        }
        i = j;
      } else {
        out.push({ kind: 'single', node: ch });
        i++;
      }
    }
    return { items: out, dataDecls };
  }

  function renderBoundNode(node, clsFn, opts, indent, path, fieldMap) {
    const pad = '  '.repeat(indent);
    if (node.text != null) {
      const bound = fieldMap.get(path);
      if (bound) return `${pad}${opts.mode === 'react' ? `{item.${bound}}` : `{{ item.${bound} }}`}`;
      return `${pad}${opts.escapeText(node.text)}`;
    }
    if (node.rawSvg) return `${pad}${node.rawSvg}`;
    const attrParts = [];
    const cls = clsFn(node);
    if (cls) attrParts.push(`${opts.clsAttr}="${U.escAttr(cls)}"`);
    if (path === 'r') attrParts.push(opts.mode === 'react' ? 'key={i}' : ':key="i"');
    for (const [k, v] of Object.entries(node.attrs || {})) {
      const name = opts.attrMap ? (opts.attrMap[k] || k) : k;
      const bound = fieldMap.get(`${path}@${k}`);
      if (bound) attrParts.push(opts.mode === 'react' ? `${name}={item.${bound}}` : `:${name}="item.${bound}"`);
      else attrParts.push(`${name}="${U.escAttr(v)}"`);
    }
    const open = `<${node.tag}${attrParts.length ? ' ' + attrParts.join(' ') : ''}`;
    if (VOID_TAGS.has(node.tag)) return `${pad}${open}${opts.selfClose ? ' />' : '>'}`;
    if (!node.children.length) return `${pad}${open}></${node.tag}>`;
    if (node.children.length === 1 && node.children[0].text != null) {
      const inner = renderBoundNode(node.children[0], clsFn, opts, 0, `${path}.0`, fieldMap).trim();
      return `${pad}${open}>${inner}</${node.tag}>`;
    }
    const inner = node.children.map((c, ci) => renderBoundNode(c, clsFn, opts, indent + 1, `${path}.${ci}`, fieldMap)).join('\n');
    return `${pad}${open}>\n${inner}\n${pad}</${node.tag}>`;
  }

  function renderFrameworkMarkup(node, clsFn, opts, indent, dataDecls) {
    const pad = '  '.repeat(indent);
    if (node.text != null) return `${pad}${opts.escapeText(node.text)}`;
    if (node.rawSvg) return `${pad}${node.rawSvg}`;

    const attrParts = [];
    const cls = clsFn(node);
    if (cls) attrParts.push(`${opts.clsAttr}="${U.escAttr(cls)}"`);
    for (const [k, v] of Object.entries(node.attrs || {})) {
      const name = opts.attrMap ? (opts.attrMap[k] || k) : k;
      attrParts.push(`${name}="${U.escAttr(v)}"`);
    }
    const open = `<${node.tag}${attrParts.length ? ' ' + attrParts.join(' ') : ''}`;
    if (VOID_TAGS.has(node.tag)) return `${pad}${open}${opts.selfClose ? ' />' : '>'}`;
    if (!node.children.length) return `${pad}${open}></${node.tag}>`;
    if (node.children.length === 1 && node.children[0].text != null) {
      return `${pad}${open}>${opts.escapeText(node.children[0].text)}</${node.tag}>`;
    }

    const folded = foldRuns(node.children, opts.mode);
    dataDecls.push(...folded.dataDecls);
    const inner = folded.items.map(item => {
      if (item.kind === 'single') return renderFrameworkMarkup(item.node, clsFn, opts, indent + 1, dataDecls);
      const hasFields = item.fields.length > 0;
      if (opts.mode === 'react') {
        const expr = hasFields
          ? (item.isMarquee ? `[...${item.varName}, ...${item.varName}]` : item.varName)
          : `Array.from({ length: ${item.count} })`;
        const body = renderBoundNode(item.node, clsFn, opts, indent + 2, 'r', item.fieldMap);
        return `${pad}  {${expr}.map((item, i) => (\n${body}\n${pad}  ))}`;
      }
      const vfor = hasFields
        ? (item.isMarquee ? `v-for="(item, i) in [...${item.varName}, ...${item.varName}]"` : `v-for="(item, i) in ${item.varName}"`)
        : `v-for="(_, i) in ${item.count}"`;
      const rawBody = renderBoundNode(item.node, clsFn, opts, indent + 1, 'r', item.fieldMap);
      const withVfor = rawBody.replace(/^(\s*<[\w-]+)/, `$1 ${vfor}`);
      return withVfor;
    }).join('\n');
    return `${pad}${open}>\n${inner}\n${pad}</${node.tag}>`;
  }

  function snapshot(root) {
    const used = new Set();
    const nodes = [];
    const rootRect = root.getBoundingClientRect();
    const stateRules = indexStateRules(document);
    let count = 0;

    function walk(el, parentCs, depth) {
      if (count >= MAX_NODES || !el || el.nodeType !== 1 || U.isOwnUi(el)) return null;
      const tag = el.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag)) return null;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return null;

      const idx = count++;
      const rect = el.getBoundingClientRect();
      const styles = diffStyles(el, depth === 0 ? null : parentCs);
      if (depth === 0 && (styles.position === 'absolute' || styles.position === 'fixed')) {
        styles.position = 'relative';
        delete styles.top; delete styles.right; delete styles.bottom; delete styles.left;
      }

      const attrs = {};
      for (const a of ['href', 'src', 'alt', 'type', 'placeholder', 'value', 'role', 'aria-label', 'viewBox', 'width', 'height']) {
        if (el.hasAttribute(a)) {
          let val = el.getAttribute(a);
          if (a === 'href') val = /^javascript:/i.test(val) ? '#' : absUrl(val);
          if (a === 'src') val = absUrl(val);
          attrs[a] = val;
        }
      }

      const cls = slugClass(el, tag, used);
      const node = {
        idx,
        tag,
        cls,
        styles,
        states: collectStates(el, stateRules),
        attrs,
        children: [],
        rawSvg: tag === 'svg' ? cleanInlineSvg(el) : null,
        measure: {
          x: rect.left - rootRect.left,
          y: rect.top - rootRect.top,
          w: rect.width,
          h: rect.height,
          shown: rect.width > 1 && rect.height > 1,
          props: {}
        }
      };
      for (const mp of MEASURE_PROPS) node.measure.props[mp] = cs.getPropertyValue(mp);
      nodes.push(node);

      if (tag === 'svg') return node;
      if (tag === 'canvas') {
        try {
          if (rect.width * rect.height <= 1500000) {
            node.tag = 'img';
            node.attrs = { src: el.toDataURL('image/png'), alt: '' };
          }
        } catch (_) {}
        return node;
      }

      for (const ch of el.childNodes) {
        if (ch.nodeType === 3) {
          const txt = ch.textContent.replace(/\s+/g, ' ');
          if (txt.trim()) node.children.push({ text: txt });
        } else if (ch.nodeType === 1) {
          const cNode = walk(ch, cs, depth + 1);
          if (cNode) node.children.push(cNode);
        }
      }
      return node;
    }

    const tree = walk(root, null, 0);
    const parentBg = U.effectiveBackdrop(root.parentElement || document.body) || { r: 255, g: 255, b: 255, a: 1 };
    return {
      source: location.href,
      width: Math.max(1, Math.round(rootRect.width)),
      height: Math.max(1, Math.round(rootRect.height)),
      viewport: window.innerWidth,
      backdrop: U.toHex(parentBg),
      tree,
      nodes
    };
  }

  function renderCss(model) {
    const lines = [
      `/* Exported by PixelLens from ${model.source} */`,
      `.${model.tree.cls}, .${model.tree.cls} * { box-sizing: border-box; }`
    ];
    for (const n of model.nodes) {
      const decls = Object.entries(n.styles).map(([k, v]) => `  ${k}: ${v};`);
      if (decls.length) lines.push(`.${n.cls} {\n${decls.join('\n')}\n}`);
      for (const [st, obj] of Object.entries(n.states || {})) {
        const sdecls = Object.entries(obj).map(([k, v]) => `  ${k}: ${v};`);
        if (sdecls.length) lines.push(`.${n.cls}:${st} {\n${sdecls.join('\n')}\n}`);
      }
    }
    return lines.join('\n\n');
  }

  function renderHtmlMarkup(node, clsFn, opts = {}, indent = 0) {
    const pad = '  '.repeat(indent);
    if (node.text != null) return `${pad}${opts.escapeText ? opts.escapeText(node.text) : U.escHtml(node.text)}`;
    if (node.rawSvg) return `${pad}${node.rawSvg}`;

    const attrParts = [];
    const cls = clsFn(node);
    if (cls) attrParts.push(`${opts.clsAttr || 'class'}="${U.escAttr(cls)}"`);
    if (opts.addIdx) attrParts.push(`data-pl="${node.idx}"`);
    for (const [k, v] of Object.entries(node.attrs || {})) {
      const name = opts.attrMap ? (opts.attrMap[k] || k) : k;
      attrParts.push(`${name}="${U.escAttr(v)}"`);
    }
    const open = `<${node.tag}${attrParts.length ? ' ' + attrParts.join(' ') : ''}`;
    if (VOID_TAGS.has(node.tag)) return `${pad}${open}${opts.selfClose ? ' />' : '>'}`;
    if (!node.children.length) return `${pad}${open}></${node.tag}>`;
    if (node.children.length === 1 && node.children[0].text != null) {
      const t = opts.escapeText ? opts.escapeText(node.children[0].text) : U.escHtml(node.children[0].text);
      return `${pad}${open}>${t}</${node.tag}>`;
    }
    const inner = node.children.map(ch => renderHtmlMarkup(ch, clsFn, opts, indent + 1)).join('\n');
    return `${pad}${open}>\n${inner}\n${pad}</${node.tag}>`;
  }

  function twClassesOf(node) {
    const out = [];
    for (const [k, v] of Object.entries(node.styles || {})) {
      out.push(toTailwindToken(k, v));
    }
    for (const [st, obj] of Object.entries(node.states || {})) {
      for (const [k, v] of Object.entries(obj)) out.push(`${st}:${toTailwindToken(k, v)}`);
    }
    return [...new Set(out)].join(' ');
  }

  function componentName(model) {
    const base = (model.tree.cls || 'Section').replace(/[^a-zA-Z0-9]+/g, ' ').trim();
    const pascal = base.split(/\s+/).map(w => w[0].toUpperCase() + w.slice(1)).join('');
    return /^[A-Z]/.test(pascal) ? pascal : `Section${pascal}`;
  }

  function build(root) {
    const model = snapshot(root);
    const name = componentName(model);

    const htmlBody = () => renderHtmlMarkup(model.tree, n => n.cls);
    const htmlCss = () => renderCss(model);
    const htmlFull = () => `<style>\n${htmlCss()}\n</style>\n\n${htmlBody()}`;
    const tailwindBody = () => renderHtmlMarkup(model.tree, twClassesOf);
    const jsxAttrMap = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', readonly: 'readOnly', maxlength: 'maxLength', colspan: 'colSpan', rowspan: 'rowSpan', viewBox: 'viewBox' };

    const formats = {
      tailwind: () => tailwindBody(),
      html: () => htmlFull(),
      react: () => {
        const decls = [];
        const jsx = renderFrameworkMarkup(model.tree, twClassesOf, {
          mode: 'react',
          clsAttr: 'className',
          selfClose: true,
          attrMap: jsxAttrMap,
          escapeText: t => U.escHtml(t).replace(/\{/g, "{'{'}").replace(/\}/g, "{'}'}")
        }, 2, decls);
        const top = decls.length ? `${decls.join('\n')}\n\n` : '';
        return `${top}export default function ${name}() {\n  return (\n${jsx}\n  );\n}\n`;
      },
      vue: () => {
        const decls = [];
        const tpl = renderFrameworkMarkup(model.tree, twClassesOf, {
          mode: 'vue',
          clsAttr: 'class',
          attrMap: null,
          escapeText: t => U.escHtml(t).replace(/\{\{/g, "{{ '{{' }}")
        }, 1, decls);
        const script = decls.length ? `\n<script setup>\n${decls.join('\n')}\n</script>\n` : '';
        return `<template>\n${tpl}\n</template>${script}\n`;
      },
      elementor: () => {
        const uid = () => Math.random().toString(16).slice(2, 9);
        const zeroPad = { unit: 'px', top: '0', right: '0', bottom: '0', left: '0', isLinked: true };
        const edge = (v, d = '0') => ({ unit: 'px', top: String(parseFloat(v) || 0), right: String(parseFloat(v) || 0), bottom: String(parseFloat(v) || 0), left: String(parseFloat(v) || 0), isLinked: true });
        const textOf = n => (n.children || []).map(c => typeof c === 'string' ? c : (c.text || textOf(c))).join(' ').replace(/\s+/g, ' ').trim();
        const size = v => ({ unit: 'px', size: String(Math.round(parseFloat(v) || 0)) });
        const widget = (widgetType, settings = {}) => ({ id: uid(), elType: 'widget', widgetType, isInner: false, settings, elements: [] });
        const container = (settings = {}) => ({ id: uid(), elType: 'container', isInner: false, settings: { flex_direction: 'column', ...settings }, elements: [] });
        let nativeCount = 0;
        const mapNode = n => {
          if (!n) return null;
          if (typeof n === 'string') return widget('text-editor', { editor: `<p>${n}</p>` });
          const st = n.styles || {};
          const common = {
            text_color: st.color || '',
            background_color: st['background-color'] || '',
            typography_font_size: size(st['font-size'] || '16px'),
            typography_font_weight: st['font-weight'] || '',
            border_radius: edge(st['border-radius']),
            padding: edge(st.padding),
            margin: edge(st.margin)
          };
          const text = textOf(n);
          if (/^h[1-6]$/i.test(n.tag)) { nativeCount++; return widget('heading', { ...common, title: text || 'Heading', tag: n.tag.toLowerCase(), header_size: n.tag.toUpperCase() }); }
          if (n.tag === 'img' || n.rawSvg) { nativeCount++; return widget('image', { image: { url: (n.attrs && n.attrs.src) || '', id: 0 }, alt: (n.attrs && n.attrs.alt) || '', caption: text }); }
          if (n.tag === 'button' || (n.tag === 'a' && /button|btn/i.test(n.cls || ''))) {
            nativeCount++;
            return widget('button', { ...common, text: text || 'Button', link: { url: (n.attrs && n.attrs.href) || '#', is_external: '', nofollow: '' } });
          }
          if (n.tag === 'hr') { nativeCount++; return widget('divider', {}); }
          if (['p', 'li', 'blockquote', 'span', 'strong', 'em', 'small', 'label'].includes(n.tag)) {
            nativeCount++;
            return widget('text-editor', { ...common, editor: `<${n.tag}>${U.escHtml(text)}</${n.tag}>` });
          }
          if (['div', 'section', 'main', 'header', 'footer', 'article', 'aside', 'nav', 'ul', 'ol'].includes(n.tag)) {
            const c = container(common);
            c.elements = (n.children || []).map(mapNode).filter(Boolean);
            if (!c.elements.length && text) c.elements.push(widget('text-editor', { editor: `<p>${U.escHtml(text)}</p>` }));
            if (!c.elements.length) c.elements.push(widget('html', { html: renderHtmlMarkup(n, x => x.cls) }));
            return c;
          }
          return widget('html', { html: renderHtmlMarkup(n, x => x.cls) });
        };
        const rootEl = container({ padding: zeroPad });
        rootEl.elements = (model.tree.children || []).map(mapNode).filter(Boolean);
        if (!rootEl.elements.length) rootEl.elements.push(widget('html', { html: htmlFull() }));
        return JSON.stringify({
          content: [{
            id: uid(), elType: 'section', isInner: false,
            settings: { layout: 'full_width', gap: 'no', padding: zeroPad },
            elements: [{
              id: uid(), elType: 'column', isInner: false,
              settings: { _column_size: 100, _inline_size: null, padding: zeroPad },
              elements: [rootEl]
            }]
          }],
          page_settings: [], version: '0.4',
          title: `${name} (PixelLens · ${nativeCount} native widgets)`,
          type: 'section'
        }, null, 2);
      }
    };

    function renderIntoIframe(frame) {
      const doc = frame.contentDocument;
      doc.open();
      doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
      doc.close();
      const sheet = new frame.contentWindow.CSSStyleSheet();
      sheet.replaceSync(`html,body{margin:0;padding:0;background:${model.backdrop};width:${model.width}px;}\n${htmlCss()}`);
      doc.adoptedStyleSheets = [sheet];
      doc.body.innerHTML = renderHtmlMarkup(model.tree, n => n.cls, { addIdx: true });
      doc.addEventListener('click', e => e.preventDefault(), true);
    }

    async function measure() {
      const wrap = document.createElement('div');
      wrap.id = 'pl-xp-measure';
      wrap.style.cssText = `position:fixed;left:-100000px;top:0;width:${model.width}px;height:${model.height + 120}px;pointer-events:none;opacity:0;`;
      const frame = document.createElement('iframe');
      frame.style.cssText = `width:${model.width}px;height:${model.height + 120}px;border:0;`;
      wrap.appendChild(frame);
      document.documentElement.appendChild(wrap);

      try {
        let lastScore = 0;
        let lastMisses = [];
        let pinned = 0;
        const scoreOnce = async () => {
          renderIntoIframe(frame);
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const doc = frame.contentDocument;
          const rootEl = doc.querySelector('[data-pl="0"]');
          if (!rootEl) return { score: 0, misses: [] };
          const rr = rootEl.getBoundingClientRect();
          let total = 0, weight = 0;
          const misses = [];
          for (const n of model.nodes) {
            if (!n.measure.shown) continue;
            const el = doc.querySelector(`[data-pl="${n.idx}"]`);
            if (!el) continue;
            const r = el.getBoundingClientRect();
            const cs = doc.defaultView.getComputedStyle(el);
            const area = Math.sqrt(Math.max(1, n.measure.w * n.measure.h));
            const tolW = Math.max(1.5, n.measure.w * 0.01);
            const tolH = Math.max(1.5, n.measure.h * 0.01);
            const dx = Math.abs((r.left - rr.left) - n.measure.x);
            const dy = Math.abs((r.top - rr.top) - n.measure.y);
            const dw = Math.abs(r.width - n.measure.w);
            const dh = Math.abs(r.height - n.measure.h);
            const geoOk = (dx <= tolW ? 1 : 0) + (dy <= tolH ? 1 : 0) + (dw <= tolW ? 1 : 0) + (dh <= tolH ? 1 : 0);
            let stOk = 0;
            for (const mp of MEASURE_PROPS) {
              const a = n.measure.props[mp];
              const b = cs.getPropertyValue(mp);
              if (/color/.test(mp)) {
                const ca = U.parseColor(a), cb = U.parseColor(b);
                if ((!ca && !cb) || (ca && cb && U.toHex(ca) === U.toHex(cb))) stOk++;
              } else if (/^-?\d/.test(a) && /^-?\d/.test(b)) {
                if (Math.abs(parseFloat(a) - parseFloat(b)) <= 0.6) stOk++;
              } else if (a === b) stOk++;
            }
            total += (0.6 * (geoOk / 4) + 0.4 * (stOk / MEASURE_PROPS.length)) * area;
            weight += area;
            if (geoOk < 4 && (dw > tolW || dh > tolH)) misses.push(n);
          }
          return { score: weight ? Math.min(100, Math.round((total / weight) * 1000) / 10) : 100, misses };
        };

        // Initial score + up to 2 auto-pinning repair passes
        for (let pass = 0; pass <= 2; pass++) {
          const res = await scoreOnce();
          lastScore = res.score;
          lastMisses = res.misses;
          if (!res.misses.length || pass === 2) break;
          for (const n of res.misses) {
            if (/^(span|svg|img|video|iframe|canvas|picture)$/.test(n.tag)) continue;
            n.styles.width = `${Math.round(n.measure.w * 10) / 10}px`;
            n.styles.height = `${Math.round(n.measure.h * 10) / 10}px`;
            pinned++;
          }
        }
        return { score: lastScore, misses: lastMisses.map(n => n.cls).slice(0, 8), pinned };
      } finally {
        wrap.remove();
      }
    }

    function file(fmt) {
      const ext = fmt === 'react' ? 'jsx' : fmt === 'vue' ? 'vue' : fmt === 'elementor' ? 'elementor.json' : 'html';
      const mime = fmt === 'elementor' ? 'application/json' : fmt === 'react' ? 'text/javascript' : fmt === 'vue' ? 'text/plain' : 'text/html';
      let text = formats[fmt]();
      if (fmt === 'tailwind') {
        text = `<!doctype html>\n<html><head><meta charset="utf-8"><script src="https://cdn.tailwindcss.com"></script></head><body style="margin:0;background:${model.backdrop}">\n${text}\n</body></html>`;
      } else if (fmt === 'html') {
        text = `<!doctype html>\n<html><head><meta charset="utf-8"><style>body{margin:0;background:${model.backdrop}}</style></head><body>\n${text}\n</body></html>`;
      }
      return { name: `${model.tree.cls}.${ext}`, mime, text };
    }

    return {
      model,
      formats: ['tailwind', 'html', 'react', 'vue', 'elementor'],
      text: fmt => formats[fmt](),
      file,
      measure,
      renderIntoIframe,
      componentName: () => name
    };
  }

  window.PLExport = { build, prepare, forget, readable, _test: { foldRuns, shapeOfNode, renderFrameworkMarkup, toTailwindToken }, version: 2 };
})();
