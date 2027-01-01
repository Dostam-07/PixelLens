(() => {
  'use strict';
  if (window.PLDesign) return;

  const U = window.PLUtils;

  function collectCssVars(doc = document) {
    const base = {};
    const dark = {};
    const light = {};
    const readable = sh => {
      if (window.PLExport && window.PLExport.readable) return window.PLExport.readable(sh);
      try { return sh.cssRules; } catch (_) { return null; }
    };

    function walk(rules, media = '') {
      if (!rules) return;
      for (const r of rules) {
        if (r.type === 4 && r.cssRules) { walk(r.cssRules, `${media} ${r.media.mediaText}`.trim()); continue; }
        if (r.cssRules && r.type !== 1) { walk(r.cssRules, media); continue; }
        if (r.type !== 1 || !r.selectorText) continue;
        const sel = r.selectorText;
        const isDark = /prefers-color-scheme:\s*dark/i.test(media) || /(^|[\s,])(\.dark|\[data-theme=["']?dark)/i.test(sel);
        const isLight = /prefers-color-scheme:\s*light/i.test(media) || /(^|[\s,])(\.light|\[data-theme=["']?light)/i.test(sel);
        const isRoot = /(:root|\bhtml\b|\bbody\b)/i.test(sel) || isDark || isLight;
        if (!isRoot) continue;
        for (let i = 0; i < r.style.length; i++) {
          const name = r.style[i];
          if (!name.startsWith('--') || /^--(pl-|tw-|sr-)/i.test(name)) continue;
          const val = r.style.getPropertyValue(name).trim();
          if (!val) continue;
          if (isDark) dark[name] = val;
          else if (isLight) light[name] = val;
          else base[name] = val;
        }
      }
    }

    for (const sh of [...(doc.styleSheets || []), ...(doc.adoptedStyleSheets || [])]) {
      const href = sh.href || '';
      if (!sh.disabled && !/^chrome-extension:\/\//i.test(href)) walk(readable(sh));
    }
    return { base, dark, light };
  }

  function stateRulesIndex(doc = document) {
    const out = [];
    const STATE_DEFS = [
      [':hover', 'hover'], [':focus-visible', 'focus'], [':focus-within', 'focus-within'],
      [':focus', 'focus'], [':active', 'active'], [':disabled', 'disabled'], ['[disabled]', 'disabled'],
      ['[data-loading]', 'loading'], ['[aria-busy="true"]', 'loading'], ['.is-loading', 'loading'], ['.loading', 'loading'],
      ['[data-error]', 'error'], ['[aria-invalid="true"]', 'error'], ['.is-error', 'error'], ['.error', 'error']
    ].map(([lit, state]) => ({ state, re: new RegExp(lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') }));
    const readable = sh => {
      if (window.PLExport && window.PLExport.readable) return window.PLExport.readable(sh);
      try { return sh.cssRules; } catch (_) { return null; }
    };
    function walk(rules) {
      if (!rules) return;
      for (const r of rules) {
        if (r.cssRules && r.type !== 1) { walk(r.cssRules); continue; }
        if (r.type !== 1 || !r.selectorText) continue;
        for (const part of r.selectorText.split(',')) {
          let state = '';
          for (const def of STATE_DEFS) { def.re.lastIndex = 0; if (def.re.test(part)) { state = def.state; break; } }
          if (!state || /::/.test(part)) continue;
          let base = part;
          for (const def of STATE_DEFS) { def.re.lastIndex = 0; base = base.replace(def.re, ''); }
          base = base.trim();
          if (!base || base === '*') continue;
          const props = {};
          for (let i = 0; i < r.style.length; i++) {
            const p = r.style[i];
            if (/^(background|color|border|box-shadow|opacity|transform|outline|text-decoration)/.test(p)) {
              props[p] = r.style.getPropertyValue(p).trim();
            }
          }
          if (Object.keys(props).length) out.push({ base, state, props });
        }
      }
    }
    for (const sh of [...(doc.styleSheets || []), ...(doc.adoptedStyleSheets || [])]) {
      const href = sh.href || '';
      if (!/^chrome-extension:\/\//i.test(href)) walk(readable(sh));
    }
    return out.slice(0, 1200);
  }

  function extract(doc = document, win = doc.defaultView || window) {
    const gcs = el => win.getComputedStyle(el);
    const vw = win.innerWidth || doc.documentElement.clientWidth || 1440;
    const bodyCs = gcs(doc.body);
    const bodyBg = U.parseColor(bodyCs.backgroundColor);
    const rootBg = U.parseColor(gcs(doc.documentElement).backgroundColor);
    const rootCanvas = U.blendOver(rootBg || { r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }, rootBg?.a || 0);
    const canvas = U.blendOver(bodyBg || { r: 0, g: 0, b: 0 }, rootCanvas, bodyBg?.a || 0);
    const scheme = U.luminance(canvas) < 0.2 ? 'dark' : 'light';

    const colorsMap = new Map();
    const fontsMap = new Map();
    const typeMap = new Map();
    const spacingMap = new Map();
    const radiiMap = new Map();
    const shadowsMap = new Map();
    const comps = [];
    const rules = stateRulesIndex(doc);

    const els = doc.body.getElementsByTagName('*');
    const limit = Math.min(els.length, 5000);
    for (let i = 0; i < limit; i++) {
      const el = els[i];
      if (U.isOwnUi(el)) continue;
      const tag = el.tagName;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|META|LINK)$/.test(tag)) continue;
      const cs = gcs(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;

      const addColor = (raw, role) => {
        const c = U.parseColor(raw);
        if (!c || c.a <= 0.02) return;
        const hex = U.toHex(c);
        const cur = colorsMap.get(hex) || { hex, c, count: 0, roles: new Set() };
        cur.count++;
        cur.roles.add(role);
        colorsMap.set(hex, cur);
      };
      addColor(cs.backgroundColor, 'bg');
      addColor(cs.color, 'text');
      if (parseFloat(cs.borderTopWidth) > 0) addColor(cs.borderTopColor, 'border');

      // Direct text -> typography & fonts
      let hasText = false;
      let textSample = '';
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.textContent.trim()) {
          hasText = true;
          textSample = n.textContent.trim().slice(0, 44);
          break;
        }
      }
      if (hasText && tag !== 'svg') {
        const fam = (cs.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim();
        const size = Math.round(parseFloat(cs.fontSize) * 10) / 10;
        const weight = parseInt(cs.fontWeight, 10) || 400;
        const lh = cs.lineHeight === 'normal' ? Math.round(size * 1.2 * 10) / 10 : Math.round(parseFloat(cs.lineHeight) * 10) / 10;
        if (fam) {
          const fc = fontsMap.get(fam) || { name: fam, count: 0, weights: new Set() };
          fc.count += textSample.length;
          fc.weights.add(weight);
          fontsMap.set(fam, fc);
          const tk = `${fam}|${size}|${weight}`;
          const tc = typeMap.get(tk) || { fam, family: cs.fontFamily, size, weight, lh, letterSpacing: cs.letterSpacing,
            count: 0, heading: /^H[1-6]$/.test(tag), sample: textSample };
          tc.count += textSample.length;
          typeMap.set(tk, tc);
        }
      }

      // Spacing
      for (const sp of [cs.paddingTop, cs.paddingLeft, cs.gap, cs.rowGap]) {
        const v = Math.round(parseFloat(sp));
        if (v >= 2 && v <= 160) spacingMap.set(v, (spacingMap.get(v) || 0) + 1);
      }

      // Radii
      const rad = Math.round(parseFloat(cs.borderTopLeftRadius));
      if (rad > 0 && rad < 9999) {
        const key = rad >= Math.min(r.width, r.height) / 2 - 1 ? 9999 : rad;
        radiiMap.set(key, (radiiMap.get(key) || 0) + 1);
      }

      // Shadows
      if (cs.boxShadow && cs.boxShadow !== 'none') {
        shadowsMap.set(cs.boxShadow, (shadowsMap.get(cs.boxShadow) || 0) + 1);
      }

      // Components discovery
      if (comps.length < 18) {
        const isBtn = (tag === 'BUTTON' || el.getAttribute('role') === 'button' || (tag === 'A' && r.height >= 26 && r.height <= 64 && parseFloat(cs.paddingLeft) >= 8 && el.textContent.trim().length <= 36));
        const isInput = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) && el.type !== 'hidden' && r.width >= 80;
        if (isBtn || isInput) {
          const states = {};
          for (const ru of rules) {
            try {
              if (el.matches(ru.base)) states[ru.state] = { ...(states[ru.state] || {}), ...ru.props };
            } catch (_) {}
          }
          comps.push({
            kind: isBtn ? 'button' : 'input',
            tag: tag.toLowerCase(),
            label: (el.textContent || el.placeholder || '').trim().slice(0, 32),
            height: Math.round(r.height),
            bg: U.toHex(U.parseColor(cs.backgroundColor)),
            color: U.toHex(U.parseColor(cs.color)),
            radius: rad >= Math.min(r.width, r.height) / 2 - 1 ? 'full' : `${rad}px`,
            fontSize: `${Math.round(parseFloat(cs.fontSize))}px`,
            fontWeight: cs.fontWeight,
            states
          });
        }
      }
    }

    const palette = [...colorsMap.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 28)
      .map(item => ({ name: U.colorName(item.c), hex: item.hex, count: item.count, roles: [...item.roles] }));

    const fonts = [...fontsMap.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 6)
      .map(f => ({ name: f.name, weights: [...f.weights].sort((a, b) => a - b) }));

    const typeScale = [...typeMap.values()]
      .sort((a, b) => (b.heading - a.heading) || b.size - a.size || b.count - a.count)
      .slice(0, 14)
      .map(t => {
        const role = t.size >= 48 ? 'display' : t.size >= 30 ? 'headline' : t.size >= 22 ? 'title' : t.size >= 16 ? 'body-lg' : t.size >= 14 ? 'body' : 'caption';
        return { ...t, role };
      });

    const spacingVals = [...spacingMap.entries()].sort((a, b) => b[1] - a[1]);
    const totalSp = spacingVals.reduce((s, [, n]) => s + n, 0) || 1;
    const shareOf = step => spacingVals.filter(([v]) => v % step === 0).reduce((s, [, n]) => s + n, 0) / totalSp;
    const gridBase = shareOf(8) >= 0.6 ? 8 : shareOf(4) >= 0.7 ? 4 : 0;
    const spacing = spacingVals.slice(0, 12).map(([v]) => v).sort((a, b) => a - b);

    const radii = [...radiiMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([v]) => v).sort((a, b) => a - b);
    const shadows = [...shadowsMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([v]) => v);

    // Sections blueprint
    const sections = [];
    for (const el of doc.querySelectorAll('header, nav, main > section, section, footer')) {
      if (U.isOwnUi(el) || sections.length >= 16) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 40 || r.width < 120) continue;
      const h = el.querySelector('h1, h2, h3');
      const role = el.tagName === 'HEADER' ? 'Top bar' : el.tagName === 'FOOTER' ? 'Footer' : (r.top < 200 && el.querySelector('h1')) ? 'Hero' : 'Section';
      sections.push({ role, tag: el.tagName.toLowerCase(), height: Math.round(r.height), heading: h ? h.textContent.trim().slice(0, 48) : '' });
    }

    // Icon library detection (10 libraries)
    const iconLibs = new Set();
    const htmlStr = doc.documentElement.className + ' ' + [...doc.querySelectorAll('link[href], script[src]')].map(n => n.href || n.src || '').join(' ');
    if (/lucide/i.test(htmlStr) || doc.querySelector('svg.lucide')) iconLibs.add('Lucide');
    if (/feather/i.test(htmlStr) || doc.querySelector('svg.feather')) iconLibs.add('Feather');
    if (/remixicon|ri-/i.test(htmlStr) || doc.querySelector('[class^="ri-"]')) iconLibs.add('Remix Icon');
    if (/bootstrap-icons|bi-/i.test(htmlStr) || doc.querySelector('[class^="bi-"]')) iconLibs.add('Bootstrap Icons');
    if (/tabler-icons/i.test(htmlStr) || doc.querySelector('svg.icon-tabler')) iconLibs.add('Tabler Icons');
    if (/material-symbols/i.test(htmlStr) || doc.querySelector('.material-symbols-outlined')) iconLibs.add('Material Symbols');
    if (/fontawesome|font-awesome/i.test(htmlStr) || doc.querySelector('.fa-solid,.fa-regular')) iconLibs.add('Font Awesome');
    if (/phosphor/i.test(htmlStr)) iconLibs.add('Phosphor');
    if (/heroicons/i.test(htmlStr)) iconLibs.add('Heroicons');
    if (/iconify/i.test(htmlStr) || doc.querySelector('iconify-icon')) iconLibs.add('Iconify');

    // Breakpoints & responsive font-size CSS rule replay (768px & 390px)
    const bpMap = new Map();
    const respType = [];
    const readable = sh => (window.PLExport && window.PLExport.readable) ? window.PLExport.readable(sh) : (() => { try { return sh.cssRules; } catch (_) { return null; } })();
    function walkMeta(rs, media = '') {
      if (!rs) return;
      for (const ru of rs) {
        if (ru.type === 4 && ru.cssRules) {
          const mt = ru.media.mediaText || '';
          const m = mt.match(/(min|max)-width:\s*([\d.]+)(px|em|rem)/i);
          if (m) {
            const px = Math.round(parseFloat(m[2]) * (/em/i.test(m[3]) ? 16 : 1));
            if (px >= 320 && px <= 2560) bpMap.set(px, (bpMap.get(px) || 0) + 1);
          }
          walkMeta(ru.cssRules, `${media} ${mt}`.trim());
        } else if (ru.type === 1 && media && ru.style && ru.style.fontSize && respType.length < 16) {
          const maxM = media.match(/max-width:\s*([\d.]+)px/i);
          const minM = media.match(/min-width:\s*([\d.]+)px/i);
          if (maxM || minM) respType.push({ sel: ru.selectorText, media, size: ru.style.fontSize });
        }
      }
    }
    for (const sh of [...(doc.styleSheets || []), ...(doc.adoptedStyleSheets || [])]) {
      const href = sh.href || '';
      if (!/^chrome-extension:\/\//i.test(href)) walkMeta(readable(sh));
    }
    const breakpoints = [...bpMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([px]) => px).sort((a, b) => a - b);

    // Motion & transitions summary
    const transitions = new Map();
    for (let i = 0; i < Math.min(els.length, 2000); i++) {
      const el = els[i];
      if (U.isOwnUi(el)) continue;
      const td = gcs(el).transitionDuration;
      if (td && td !== '0s') {
        const te = gcs(el).transitionTimingFunction || 'ease';
        const k = `${td} ${te}`.slice(0, 64);
        transitions.set(k, (transitions.get(k) || 0) + 1);
      }
    }
    const motion = [...transitions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([v]) => v);
    const liveAnims = (doc.getAnimations ? doc.getAnimations() : []).length;

    const cssVars = collectCssVars(doc);
    const loc = win.location || location;
    const siteName = (doc.title || loc.hostname).split(/[|–—·]/)[0].trim().slice(0, 48) || loc.hostname;

    return {
      siteName,
      url: loc.href,
      host: loc.hostname,
      viewport: vw,
      scheme,
      canvasHex: U.toHex(canvas),
      palette,
      fonts,
      typeScale,
      gridBase,
      spacing,
      radii,
      shadows,
      comps,
      sections,
      iconLibs: [...iconLibs],
      breakpoints,
      respType,
      motion,
      liveAnims,
      cssVars
    };
  }

  function designTokens(m, maxColors = 28, maxType = 14, maxComps = 18) {
    const key = s => String(s || 'token').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'token';
    const unique = (map, name, value) => {
      let k = key(name), i = 2;
      while (Object.hasOwn(map, k)) k = `${key(name)}-${i++}`;
      map[k] = value; return k;
    };
    const colors = { canvas: m.canvasHex };
    const ink = m.palette.find(c => c.roles.includes('text'));
    if (ink) colors.ink = ink.hex;
    const accent = m.palette.find(c => {
      const rgb = U.parseColor(c.hex);
      return rgb && Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b) > 35;
    });
    if (accent) colors.primary = accent.hex;
    for (const c of m.palette.slice(0, maxColors)) {
      if (!Object.values(colors).includes(c.hex)) unique(colors, c.name, c.hex);
    }
    const typography = {};
    for (const t of m.typeScale.slice(0, maxType)) {
      const type = { fontFamily: t.family || t.fam, fontSize: `${t.size}px`, fontWeight: t.weight,
        lineHeight: `${t.lh}px` };
      if (t.letterSpacing && t.letterSpacing !== 'normal') type.letterSpacing = t.letterSpacing;
      unique(typography, t.role, type);
    }
    const rounded = {}, spacing = {};
    for (const r of m.radii) rounded[r === 9999 ? 'full' : `radius-${r}`] = `${r}px`;
    for (const s of m.spacing) spacing[`space-${s}`] = `${s}px`;
    const motion = {};
    for (const [i, value] of (m.motion || []).slice(0, 6).entries()) {
      const match = value.match(/^([\d.]+)(ms|s)\s+(.+)$/);
      if (match) motion[`transition-${i + 1}`] = { duration: `${Math.round(Number(match[1]) * (match[2] === 's' ? 1000 : 1))}ms`, timingFunction: match[3] };
    }
    const components = {};
    for (const [i, c] of m.comps.slice(0, maxComps).entries()) {
      const name = `${key(c.kind)}-${i + 1}`;
      components[name] = { backgroundColor: c.bg, textColor: c.color, height: `${c.height}px`,
        rounded: c.radius === 'full' ? '9999px' : c.radius };
      for (const state of ['hover', 'active']) {
        if (!c.states[state]) continue;
        const props = {}, css = c.states[state];
        for (const [from, to] of [['background-color', 'backgroundColor'], ['background', 'backgroundColor'], ['color', 'textColor']]) {
          const color = U.parseColor(css[from]);
          if (color && color.a > 0.02) props[to] = U.toHex(color);
        }
        if (Object.keys(props).length) components[`${name}-${state}`] = props;
      }
    }
    return { version: 'alpha', name: m.siteName, description: `Design tokens measured from ${m.host}.`,
      ...Object.fromEntries(Object.entries({ colors, typography, rounded, spacing, motion, components }).filter(([, v]) => Object.keys(v).length)) };
  }

  // JSON-quoted scalars are valid YAML and keep page titles and font names safe.
  function tokenYaml(value, indent = 0) {
    return Object.entries(value).map(([k, v]) => {
      const safeKey = /^[a-z][a-z0-9-]*$/.test(k) ? k : JSON.stringify(k);
      const prefix = ' '.repeat(indent) + `${safeKey}:`;
      return v && typeof v === 'object' ? `${prefix}\n${tokenYaml(v, indent + 2)}` : `${prefix} ${JSON.stringify(v)}`;
    }).join('\n');
  }

  function markdown(m, budgetBytes = 52 * 1024) {
    const slug = m.siteName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'site';
    const build = (maxColors, maxType, maxComps, maxVars) => {
      const pal = m.palette.slice(0, maxColors);
      const ty = m.typeScale.slice(0, maxType);
      const cs = m.comps.slice(0, maxComps);
      const vars = Object.entries(m.cssVars.base).slice(0, maxVars);
      const verifyPayload = JSON.stringify({
        bg: m.canvasHex,
        fonts: m.fonts.map(f => f.name),
        type: ty.slice(0, 6).map(t => [t.role, t.size, t.weight])
      });

      const lines = [
        '---',
        tokenYaml(designTokens(m, maxColors, maxType, maxComps)),
        '---',
        '',
        `# ${m.siteName} — Design System`,
        '',
        `> Measured locally by PixelLens on ${m.url} (${m.viewport}px viewport, ${m.scheme} theme).`,
        '',
        '## How to use this file',
        '1. Use only the measured tokens below — never invent arbitrary colors or font sizes.',
        '2. Implement hover, focus, focus-within, active, disabled, loading and error states for all interactive controls.',
        '3. Check `prefers-reduced-motion: reduce` and maintain >= 4.5:1 body text contrast.',
        '',
        '## Colors',
        '| Name | Hex | Roles | Uses |',
        '| :--- | :--- | :--- | ---: |',
        ...pal.map(c => `| \`${c.name}\` | \`${c.hex}\` | ${c.roles.join(', ')} | ${c.count} |`),
        '',
        '## Typography',
        ...m.fonts.map(f => `- **${f.name}** — weights: ${f.weights.join(', ')}`),
        '',
        '| Role | Family | Size | Weight | Line Height | Sample |',
        '| :--- | :--- | ---: | ---: | ---: | :--- |',
        ...ty.map(t => `| \`${t.role}\` | ${t.fam} | ${t.size}px | ${t.weight} | ${t.lh}px | ${t.sample.replace(/\|/g, '/')} |`),
        '',
        '## Layout & Spacing',
        `- **Detected grid base:** ${m.gridBase ? `${m.gridBase}px` : 'free-form'}`,
        `- **Spacing scale (px):** ${m.spacing.join(', ') || 'none'}`,
        `- **Border radii:** ${m.radii.map(r => r === 9999 ? 'full (9999px)' : `${r}px`).join(', ') || 'none'}`,
        ...(m.breakpoints?.length ? [`- **Breakpoints (px):** ${m.breakpoints.join(', ')}`] : []),
        ...(m.iconLibs?.length ? [`- **Icon libraries:** ${m.iconLibs.join(', ')}`] : []),
        '',
        ...(m.respType?.length ? ['### Responsive Typography Rules', ...m.respType.slice(0, 8).map(rt => `- \`${rt.sel}\` @ \`${rt.media}\` → \`font-size: ${rt.size}\``), ''] : []),
        '## Motion & Micro-interactions',
        `- **Active animations detected:** ${m.liveAnims || 0}`,
        ...(m.motion?.length ? m.motion.map(tr => `- Transition: \`${tr}\``) : ['- No non-zero CSS transitions sampled.']),
        '',
        ...(Object.keys(m.cssVars.dark || {}).length ? [
          '### Dark Mode Token Overrides',
          '| Token | Dark Value |',
          '| :--- | :--- |',
          ...Object.entries(m.cssVars.dark).slice(0, 14).map(([k, v]) => `| \`${k}\` | \`${v}\` |`),
          ''
        ] : []),
        '## Elevation & Shadows',
        ...(m.shadows.length ? m.shadows.map(s => `- \`${s}\``) : ['- No box shadows detected.']),
        '',
        '## Components',
        ...(cs.length ? cs.map(c => {
          const stText = Object.entries(c.states).map(([k, v]) => `  - \`:${k}\`: ${Object.entries(v).map(([p, val]) => `\`${p}: ${val}\``).join(', ')}`).join('\n');
          return `### ${c.kind} (\`${c.tag}\` — ${c.label || 'control'})\n- Height: \`${c.height}px\`, bg: \`${c.bg}\`, color: \`${c.color}\`, radius: \`${c.radius}\`, font: \`${c.fontSize} / ${c.fontWeight}\`${stText ? '\n' + stText : ''}`;
        }) : ['- No interactive component candidates detected.']),
        '',
        '## Page Blueprint',
        ...(m.sections.length ? m.sections.map((s, i) => `${i + 1}. **${s.role}** (\`<${s.tag}>\`, ~${s.height}px)${s.heading ? ` — "${s.heading}"` : ''}`) : ['- Single-container page']),
        '',
        ...(vars.length ? ['## CSS Variables (Sample)', '```css', ':root {', ...vars.map(([k, v]) => `  ${k}: ${v};`), '}', '```', ''] : []),
        '## Quick Start (Tailwind v4)',
        '```css',
        '@theme {',
        ...pal.slice(0, 12).map((c, i) => `  --color-token-${i + 1}: ${c.hex};`),
        '}',
        '```',
        '',
        '## Verify your build',
        'Run in DevTools Console on your built page:',
        '```js',
        `(() => { const E = ${verifyPayload}; const bg = getComputedStyle(document.body).backgroundColor; console.log({ expectedBg: E.bg, actualBg: bg, loadedFonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family) }); })();`,
        '```',
        '',
        '**Done checklist**',
        '- [ ] Colors match measured tokens above.',
        '- [ ] Focus-visible styles exist on every clickable control.',
        '- [ ] Zero horizontal overflow at 1440px, 768px, and 390px.',
        '- [ ] Body text contrast >= 4.5:1.',
        '- [ ] Reduced motion respected.',
        '',
        '## Use as a Claude Code Skill',
        `Save to \`.claude/skills/${slug}-design/SKILL.md\`:`,
        '```markdown',
        '---',
        `name: ${slug}-design`,
        `description: Builds UI matching ${m.siteName} tokens measured from ${m.host}`,
        '---',
        '1. Read `DESIGN.md` at project root before writing UI code.',
        '2. Use only measured palette, font, spacing, and radius tokens.',
        '3. Verify layout at 1440px, 768px, and 390px with no overflow.',
        '```'
      ];
      return lines.join('\n');
    };

    const enc = new TextEncoder();
    const tiers = [
      [28, 14, 18, 40],
      [20, 10, 10, 20],
      [14, 8, 6, 0],
      [10, 6, 4, 0]
    ];
    for (const args of tiers) {
      const md = build(...args);
      if (enc.encode(md).length <= budgetBytes) return md;
    }
    const compact = build(8, 5, 3, 0);
    if (enc.encode(compact).length <= budgetBytes) return compact;
    return ['---', tokenYaml(designTokens(m, 8, 5, 0)), '---', '', `# ${m.siteName} — Design System`, '',
      'Design tokens measured by PixelLens. Roles are inferred from the current page.'].join('\n');
  }

  async function exportTokensZip(m) {
    const files = [];
    const modes = Object.keys(m.cssVars.dark).length
      ? [['light', { ...m.cssVars.base, ...m.cssVars.light }], ['dark', { ...m.cssVars.base, ...m.cssVars.dark }]]
      : [['default', m.cssVars.base]];

    for (const [mode, map] of modes) {
      const tokens = {};
      for (const [k, v] of Object.entries(map)) {
        const c = U.parseColor(v);
        const name = k.replace(/^--/, '').replace(/[^a-zA-Z0-9_-]/g, '-');
        if (c) tokens[name] = { $type: 'color', $value: U.toHex(c) };
        else if (/^-?[\d.]+px$/.test(v)) tokens[name] = { $type: 'dimension', $value: v };
        else tokens[name] = { $type: 'string', $value: v };
      }
      files.push({
        name: `${mode}.tokens.json`,
        blob: new Blob([JSON.stringify(tokens, null, 2)], { type: 'application/json' })
      });
    }
    const zip = await U.buildZip(files);
    await U.saveBlob(zip, `${m.host.replace(/[^a-z0-9.-]/gi, '-')}-tokens.zip`);
  }

  // Consolidates the entire design system (DESIGN.md, W3C tokens, mode variables, CSS, swatch SVG, summary, optional Auto-Layout JSON) into one ZIP
  async function exportAllDesignZip(m, md, tokens, extras = {}) {
    const slug = (m.host || 'site').replace(/[^a-z0-9.-]/gi, '-');
    const fullMd = md || markdown(m);
    const fullTokens = tokens || designTokens(m);
    const files = [
      { name: 'DESIGN.md', blob: new Blob([fullMd], { type: 'text/markdown;charset=utf-8' }) },
      { name: 'tokens/design-tokens.json', blob: new Blob([JSON.stringify(fullTokens, null, 2)], { type: 'application/json' }) }
    ];

    const modes = Object.keys((m.cssVars && m.cssVars.dark) || {}).length
      ? [['light', { ...m.cssVars.base, ...m.cssVars.light }], ['dark', { ...m.cssVars.base, ...m.cssVars.dark }]]
      : [['default', (m.cssVars && m.cssVars.base) || {}]];

    const cssChunks = [];
    for (const [mode, map] of modes) {
      const modeTokens = {};
      const lines = [];
      for (const [k, v] of Object.entries(map)) {
        const c = U.parseColor(v);
        const name = k.replace(/^--/, '').replace(/[^a-zA-Z0-9_-]/g, '-');
        if (c) modeTokens[name] = { $type: 'color', $value: U.toHex(c) };
        else if (/^-?[\d.]+px$/.test(v)) modeTokens[name] = { $type: 'dimension', $value: v };
        else modeTokens[name] = { $type: 'string', $value: v };
        lines.push(`  ${k}: ${v};`);
      }
      files.push({
        name: `tokens/${mode}.tokens.json`,
        blob: new Blob([JSON.stringify(modeTokens, null, 2)], { type: 'application/json' })
      });
      if (lines.length) {
        cssChunks.push(mode === 'dark' ? `.dark, [data-theme="dark"] {\n${lines.join('\n')}\n}` : `:root {\n${lines.join('\n')}\n}`);
      }
    }
    if (cssChunks.length) {
      files.push({ name: 'tokens/variables.css', blob: new Blob([cssChunks.join('\n\n') + '\n'], { type: 'text/css' }) });
    }

    // Visual swatch SVG (importable straight into Figma)
    const colorEntries = Object.entries(fullTokens.colors || {});
    if (colorEntries.length && typeof U.paletteToCode === 'function') {
      const swatchList = colorEntries.slice(0, 24).map(([name, hex]) => ({ name, hex }));
      const svg = U.paletteToCode(swatchList, 'figma');
      if (svg) files.push({ name: 'tokens/palette.svg', blob: new Blob([svg], { type: 'image/svg+xml' }) });
    }

    const summary = {
      siteName: m.siteName,
      url: m.url,
      host: m.host,
      viewport: m.viewport,
      colorScheme: m.scheme,
      fonts: m.fonts,
      shadows: m.shadows,
      breakpoints: m.breakpoints,
      iconLibraries: m.iconLibs,
      sections: m.sections,
      exportedAt: new Date().toISOString()
    };
    files.push({ name: 'design-summary.json', blob: new Blob([JSON.stringify(summary, null, 2)], { type: 'application/json' }) });

    if (extras && extras.layoutJson) {
      files.push({ name: 'layout/page.pixellens.json', blob: new Blob([extras.layoutJson], { type: 'application/json' }) });
    }

    const zip = await U.buildZip(files);
    const filename = `${slug}-design-system.zip`;
    await U.saveBlob(zip, filename);
    return { filename, fileCount: files.length, sizeBytes: zip.size };
  }

  function exportKey(s, fallback = 'token') {
    return String(s || fallback).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || fallback;
  }

  function rgbToOklch(c) {
    if (!c) return 'oklch(0% 0 0)';
    const lin = v => {
      const x = clamp01(v / 255);
      return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    const r = lin(c.r), g = lin(c.g), b = lin(c.b);
    const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
    const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
    const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
    const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
    const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
    const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
    const b_ = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
    const C = Math.sqrt(a * a + b_ * b_);
    let H = Math.atan2(b_, a) * 180 / Math.PI;
    if (H < 0) H += 360;
    return `oklch(${(L * 100).toFixed(2)}% ${C.toFixed(4)} ${H.toFixed(2)})`;
  }

  function clamp01(v) { return Math.max(0, Math.min(1, v)); }

  function hexToHslChannels(hex) {
    const c = U.parseColor(hex);
    if (!c) return '0 0% 0%';
    const { h, s, l } = U.rgbToHsl(c);
    return `${h} ${s}% ${l}%`;
  }

  function betterTextOn(hex) {
    const c = U.parseColor(hex);
    if (!c) return '#FFFFFF';
    const white = U.contrastRatio({ r: 255, g: 255, b: 255, a: 1 }, c);
    const black = U.contrastRatio({ r: 0, g: 0, b: 0, a: 1 }, c);
    return white >= black ? '#FFFFFF' : '#000000';
  }

  function semanticColors(m) {
    const palette = m.palette || [];
    const byRole = role => palette.find(c => c.roles.includes(role));
    const accent = palette.find(c => {
      const rgb = U.parseColor(c.hex);
      return rgb && Math.max(rgb.r, rgb.g, rgb.b) - Math.min(rgb.r, rgb.g, rgb.b) > 35;
    });
    const ink = byRole('text') || palette.find(c => U.contrastRatio(U.parseColor(c.hex) || { r: 0, g: 0, b: 0 }, U.parseColor(m.canvasHex) || { r: 255, g: 255, b: 255 }) >= 4.5);
    const border = byRole('border');
    const neutral = palette.find(c => {
      const rgb = U.parseColor(c.hex);
      if (!rgb) return false;
      const max = Math.max(rgb.r, rgb.g, rgb.b), min = Math.min(rgb.r, rgb.g, rgb.b);
      return max - min < 28 && c.hex !== m.canvasHex;
    });
    const destructive = palette.find(c => {
      const rgb = U.parseColor(c.hex);
      if (!rgb) return false;
      return rgb.r > rgb.g + 35 && rgb.r > rgb.b + 20;
    });
    return {
      background: m.canvasHex,
      foreground: ink ? ink.hex : (m.scheme === 'dark' ? '#FFFFFF' : '#000000'),
      primary: accent ? accent.hex : (ink ? ink.hex : m.canvasHex),
      'primary-foreground': betterTextOn(accent ? accent.hex : (ink ? ink.hex : m.canvasHex)),
      secondary: neutral ? neutral.hex : (border ? border.hex : m.canvasHex),
      'secondary-foreground': betterTextOn(neutral ? neutral.hex : (border ? border.hex : m.canvasHex)),
      muted: neutral ? neutral.hex : (border ? border.hex : m.canvasHex),
      'muted-foreground': ink ? ink.hex : (m.scheme === 'dark' ? '#A1A1AA' : '#52525B'),
      accent: accent ? accent.hex : (ink ? ink.hex : m.canvasHex),
      'accent-foreground': betterTextOn(accent ? accent.hex : (ink ? ink.hex : m.canvasHex)),
      border: border ? border.hex : (neutral ? neutral.hex : (ink ? ink.hex : m.canvasHex)),
      input: border ? border.hex : (neutral ? neutral.hex : (ink ? ink.hex : m.canvasHex)),
      ring: accent ? accent.hex : (ink ? ink.hex : m.canvasHex),
      destructive: destructive ? destructive.hex : (accent ? accent.hex : (ink ? ink.hex : m.canvasHex)),
      'destructive-foreground': betterTextOn(destructive ? destructive.hex : (accent ? accent.hex : (ink ? ink.hex : m.canvasHex)))
    };
  }

  function buildDtcg(m, baseTokens) {
    const t = baseTokens || designTokens(m, 28, 14, 18);
    const out = {
      $schema: 'https://design-tokens.github.io/community-group/format/',
      color: { $type: 'color' },
      typography: {},
      spacing: { $type: 'dimension' },
      radius: { $type: 'dimension' },
      shadow: { $type: 'string' },
      breakpoint: { $type: 'dimension' },
      transition: {}
    };
    for (const [name, hex] of Object.entries(t.colors || {})) out.color[exportKey(name, 'color')] = { $value: hex };
    for (const [name, spec] of Object.entries(t.typography || {})) {
      const value = { fontFamily: spec.fontFamily, fontSize: spec.fontSize, fontWeight: spec.fontWeight, lineHeight: spec.lineHeight };
      if (spec.letterSpacing) value.letterSpacing = spec.letterSpacing;
      out.typography[exportKey(name, 'type')] = { $type: 'typography', $value: value };
    }
    for (const [name, val] of Object.entries(t.spacing || {})) out.spacing[exportKey(name, 'space')] = { $value: val };
    for (const [name, val] of Object.entries(t.rounded || {})) out.radius[exportKey(name, 'radius')] = { $value: val };
    for (const [i, val] of (m.shadows || []).slice(0, 8).entries()) out.shadow[`shadow-${i + 1}`] = { $value: val };
    for (const bp of (m.breakpoints || []).slice(0, 12)) out.breakpoint[`bp-${bp}`] = { $value: `${bp}px` };
    for (const [name, spec] of Object.entries(t.motion || {})) out.transition[exportKey(name, 'transition')] = { $type: 'string', $value: `${spec.duration} ${spec.timingFunction}` };
    for (const k of ['typography', 'spacing', 'radius', 'shadow', 'breakpoint', 'transition']) {
      if (Object.keys(out[k]).filter(x => x !== '$type').length === 0) delete out[k];
    }
    return out;
  }

  function buildCssVariables(m, baseTokens) {
    const t = baseTokens || designTokens(m, 28, 14, 18);
    const lines = [':root {'];
    for (const [name, val] of Object.entries(t.colors || {})) lines.push(`  --color-${exportKey(name)}: ${val};`);
    (m.fonts || []).slice(0, 8).forEach((f, i) => lines.push(`  --font-${i === 0 ? 'body' : `font-${i + 1}`}: ${JSON.stringify(f.name)}, sans-serif;`));
    for (const [name, val] of Object.entries(t.typography || {})) {
      const k = exportKey(name, 'type');
      lines.push(`  --text-${k}: ${val.fontSize};`);
      lines.push(`  --text-${k}-line-height: ${val.lineHeight};`);
      lines.push(`  --font-weight-${k}: ${val.fontWeight};`);
      if (val.letterSpacing) lines.push(`  --tracking-${k}: ${val.letterSpacing};`);
    }
    for (const [name, val] of Object.entries(t.spacing || {})) lines.push(`  --${exportKey(name)}: ${val};`);
    for (const [name, val] of Object.entries(t.rounded || {})) lines.push(`  --radius-${exportKey(name)}: ${val};`);
    (m.shadows || []).slice(0, 8).forEach((val, i) => lines.push(`  --shadow-${i + 1}: ${val};`));
    for (const [name, val] of Object.entries(t.motion || {})) lines.push(`  --${exportKey(name)}: ${val.duration} ${val.timingFunction};`);
    const rawBase = Object.entries((m.cssVars && m.cssVars.base) || {}).filter(([k]) => !/^--(pl-|tw-|sr-)/i.test(k));
    if (rawBase.length) {
      lines.push('  /* Original page variables */');
      for (const [k, v] of rawBase) lines.push(`  ${k}: ${v};`);
    }
    lines.push('}');
    const dark = Object.entries((m.cssVars && m.cssVars.dark) || {});
    if (dark.length) {
      lines.push('', '.dark, [data-theme="dark"] {');
      for (const [k, v] of dark) lines.push(`  ${k}: ${v};`);
      lines.push('}');
    }
    return lines.join('\n') + '\n';
  }

  function buildTailwind4Theme(m, baseTokens) {
    const t = baseTokens || designTokens(m, 28, 14, 18);
    const lines = ['@theme {'];
    const colorMap = { ...(t.colors || {}), ...semanticColors(m) };
    for (const [name, val] of Object.entries(colorMap)) {
      const c = U.parseColor(val);
      lines.push(`  --color-${exportKey(name)}: ${c ? rgbToOklch(c) : val};`);
    }
    (m.fonts || []).slice(0, 8).forEach((f, i) => lines.push(`  --font-${i === 0 ? 'body' : `font-${i + 1}`}: ${JSON.stringify(f.name)}, sans-serif;`));
    for (const [name, val] of Object.entries(t.typography || {})) {
      const k = exportKey(name, 'type');
      lines.push(`  --text-${k}: ${val.fontSize};`);
      lines.push(`  --text-${k}--line-height: ${val.lineHeight};`);
      lines.push(`  --text-${k}--font-weight: ${val.fontWeight};`);
    }
    for (const [name, val] of Object.entries(t.spacing || {})) lines.push(`  --spacing-${exportKey(name)}: ${val};`);
    for (const [name, val] of Object.entries(t.rounded || {})) lines.push(`  --radius-${exportKey(name)}: ${val};`);
    (m.shadows || []).slice(0, 8).forEach((val, i) => lines.push(`  --shadow-${i + 1}: ${val};`));
    lines.push('}');
    return lines.join('\n') + '\n';
  }

  function buildTailwind3Config(m, baseTokens) {
    const t = baseTokens || designTokens(m, 28, 14, 18);
    const colors = {};
    for (const [name, val] of Object.entries({ ...(t.colors || {}), ...semanticColors(m) })) colors[exportKey(name)] = val;
    const fontFamily = {};
    (m.fonts || []).slice(0, 8).forEach((f, i) => { fontFamily[i === 0 ? 'body' : `font-${i + 1}`] = [f.name, 'sans-serif']; });
    const fontSize = {};
    for (const [name, val] of Object.entries(t.typography || {})) {
      const k = exportKey(name, 'type');
      fontSize[k] = [val.fontSize, { lineHeight: val.lineHeight, fontWeight: String(val.fontWeight) }];
    }
    const spacing = {};
    for (const [name, val] of Object.entries(t.spacing || {})) spacing[exportKey(name).replace(/^space-/, '')] = val;
    const borderRadius = {};
    for (const [name, val] of Object.entries(t.rounded || {})) borderRadius[exportKey(name).replace(/^radius-(?:\d+-)?/, '') || exportKey(name)] = val;
    const boxShadow = {};
    (m.shadows || []).slice(0, 8).forEach((val, i) => { boxShadow[String(i + 1)] = val; });
    const config = { theme: { extend: { colors, fontFamily, fontSize, spacing, borderRadius, boxShadow } } };
    return `/** @type {import('tailwindcss').Config} */\nmodule.exports = ${JSON.stringify(config, null, 2)};\n`;
  }

  function buildScss(m, baseTokens) {
    const t = baseTokens || designTokens(m, 28, 14, 18);
    const lines = ['// Design tokens measured by PixelLens from ' + m.host];
    for (const [name, val] of Object.entries({ ...(t.colors || {}), ...semanticColors(m) })) lines.push(`$color-${exportKey(name)}: ${val};`);
    (m.fonts || []).slice(0, 8).forEach((f, i) => lines.push(`$font-${i === 0 ? 'body' : `font-${i + 1}`}: ${JSON.stringify(f.name)}, sans-serif;`));
    for (const [name, val] of Object.entries(t.typography || {})) {
      const k = exportKey(name, 'type');
      lines.push(`$text-${k}: ${val.fontSize};`);
      lines.push(`$text-${k}-line-height: ${val.lineHeight};`);
      lines.push(`$font-weight-${k}: ${val.fontWeight};`);
    }
    for (const [name, val] of Object.entries(t.spacing || {})) lines.push(`$${exportKey(name).replace(/^space-/, 'space-')}: ${val};`);
    for (const [name, val] of Object.entries(t.rounded || {})) lines.push(`$radius-${exportKey(name).replace(/^radius-/, '')}: ${val};`);
    (m.shadows || []).slice(0, 8).forEach((val, i) => lines.push(`$shadow-${i + 1}: ${val};`));
    for (const [name, val] of Object.entries(t.motion || {})) lines.push(`$${exportKey(name)}: ${val.duration} ${val.timingFunction};`);
    return lines.join('\n') + '\n';
  }

  function buildTypeScriptTokens(m, baseTokens) {
    const t = baseTokens || designTokens(m, 28, 14, 18);
    const semantic = semanticColors(m);
    const out = {
      meta: { name: m.siteName, host: m.host, url: m.url, scheme: m.scheme, viewport: m.viewport },
      colors: { ...(t.colors || {}), ...semantic },
      typography: t.typography || {},
      spacing: t.spacing || {},
      radius: t.rounded || {},
      shadows: m.shadows || [],
      breakpoints: m.breakpoints || [],
      motion: t.motion || {},
      components: t.components || {}
    };
    return `// Generated by PixelLens from ${m.url}\nexport const tokens = ${JSON.stringify(out, null, 2)} as const;\n\nexport type DesignTokens = typeof tokens;\nexport default tokens;\n`;
  }

  function buildShadcnTheme(m, baseTokens) {
    const t = baseTokens || designTokens(m, 28, 14, 18);
    const s = semanticColors(m);
    const radiusRaw = (m.radii || []).find(r => r > 0 && r < 9999);
    const radius = radiusRaw ? `${Math.min(0.75, Math.max(0.125, radiusRaw / 16)).toFixed(3)}rem` : '0.5rem';
    const vars = ['background', 'foreground', 'card', 'card-foreground', 'popover', 'popover-foreground', 'primary', 'primary-foreground', 'secondary', 'secondary-foreground', 'muted', 'muted-foreground', 'accent', 'accent-foreground', 'destructive', 'destructive-foreground', 'border', 'input', 'ring'];
    const lines = [':root {'];
    for (const name of vars) {
      let val = s[name];
      if (name === 'card' || name === 'popover') val = s.background;
      if (name === 'card-foreground' || name === 'popover-foreground') val = s.foreground;
      lines.push(`  --${name}: ${hexToHslChannels(val)};`);
    }
    lines.push(`  --radius: ${radius};`);
    lines.push('  --font-sans: ' + JSON.stringify((m.fonts && m.fonts[0] && m.fonts[0].name) || 'system-ui') + ', sans-serif;');
    lines.push('}');
    return lines.join('\n') + '\n';
  }

  function buildAgentsMd(m, md) {
    const tokens = designTokens(m, 28, 14, 18);
    const semantic = semanticColors(m);
    const pal = m.palette.slice(0, 12);
    const ty = m.typeScale.slice(0, 8);
    const lines = [
      `# AGENTS.md — PixelLens design handoff`,
      '',
      `Project: **${m.siteName}** (${m.url})`,
      `Measured locally on ${m.viewport}px viewport in ${m.scheme} mode.`,
      '',
      '## Required design rules',
      '- Read `DESIGN.md` before changing UI code.',
      '- Use only the measured colors, type sizes, spacing, radii, and shadows below. Do not invent arbitrary values.',
      '- Match the measured component states (hover, focus, active, disabled) and keep focus-visible styles.',
      '- Preserve >= 4.5:1 body text contrast and respect `prefers-reduced-motion: reduce`.',
      '- Check layouts at 1440px, 768px, and 390px with zero horizontal overflow.',
      '',
      '## Semantic colors',
      '| Role | Value |',
      '| :--- | :--- |',
      ...['background', 'foreground', 'primary', 'primary-foreground', 'secondary', 'muted', 'muted-foreground', 'border', 'destructive'].map(k => `| \`${k}\` | \`${semantic[k]}\` |`),
      '',
      '## Measured palette',
      '| Name | Hex | Roles | Uses |',
      '| :--- | :--- | :--- | ---: |',
      ...pal.map(c => `| \`${c.name}\` | \`${c.hex}\` | ${c.roles.join(', ')} | ${c.count} |`),
      '',
      '## Typography',
      ...m.fonts.map(f => `- **${f.name}** — weights: ${f.weights.join(', ')}`),
      '',
      '| Role | Family | Size | Weight | Line Height |',
      '| :--- | :--- | ---: | ---: | ---: |',
      ...ty.map(t => `| \`${t.role}\` | ${t.fam} | ${t.size}px | ${t.weight} | ${t.lh}px |`),
      '',
      `## Spacing & layout`,
      `- Grid base: ${m.gridBase ? `${m.gridBase}px` : 'free-form'}`,
      `- Spacing scale: ${m.spacing.join(', ') || 'none'}`,
      `- Radius scale: ${m.radii.map(r => r === 9999 ? 'full' : `${r}px`).join(', ') || 'none'}`,
      ...(m.breakpoints.length ? [`- Breakpoints: ${m.breakpoints.map(b => `${b}px`).join(', ')}`] : []),
      ...(m.iconLibs.length ? [`- Icon libraries: ${m.iconLibs.join(', ')}`] : []),
      '',
      '## Component rules',
      ...(m.comps.length ? m.comps.slice(0, 10).map(c => `- **${c.kind}** (${c.label || 'control'}): height \`${c.height}px\`, bg \`${c.bg}\`, text \`${c.color}\`, radius \`${c.radius}\`, type \`${c.fontSize}/${c.fontWeight}\`${Object.keys(c.states).length ? `; states: ${Object.keys(c.states).join(', ')}` : ''}`) : ['- No interactive component candidates detected.']),
      '',
      '## Token summary',
      '```json',
      JSON.stringify(tokens, null, 2),
      '```',
      '',
      'When unsure, copy values from `DESIGN.md` instead of approximating.'
    ];
    return lines.join('\n') + '\n';
  }

  function buildAiPrompt(m, md) {
    const semantic = semanticColors(m);
    const pal = m.palette.slice(0, 10);
    const ty = m.typeScale.slice(0, 6);
    const lines = [
      `Build a production UI that visually matches **${m.siteName}** (${m.host}) using the measured design system below.`,
      '',
      'Rules:',
      '1. Use the measured colors, typography, spacing, radii, and shadows — do not invent replacement values.',
      '2. Reproduce interactive states (hover, focus, active, disabled) and keep accessible focus-visible outlines.',
      '3. Keep body text contrast >= 4.5:1 and respect prefers-reduced-motion.',
      '4. Verify responsive behavior at 1440px, 768px, and 390px with no horizontal overflow.',
      '',
      'Palette:',
      ...pal.map(c => `- ${c.name}: ${c.hex} (${c.roles.join(', ')})`),
      '',
      'Semantic mapping:',
      ...Object.entries(semantic).slice(0, 12).map(([k, v]) => `- ${k}: ${v}`),
      '',
      'Typography:',
      ...m.fonts.map(f => `- ${f.name} (weights ${f.weights.join(', ')})`),
      ...ty.map(t => `- ${t.role}: ${t.fam} ${t.size}px / ${t.weight} / ${t.lh}px`),
      '',
      `Layout: grid ${m.gridBase ? m.gridBase + 'px' : 'free-form'}; spacing ${m.spacing.join(', ')}; radii ${m.radii.map(r => r === 9999 ? 'full' : r + 'px').join(', ')}${m.breakpoints.length ? `; breakpoints ${m.breakpoints.join(', ')}px` : ''}.`,
      '',
      'Component examples:',
      ...(m.comps.length ? m.comps.slice(0, 8).map(c => `- ${c.kind} (${c.label || 'control'}): bg ${c.bg}, text ${c.color}, height ${c.height}px, radius ${c.radius}, type ${c.fontSize}/${c.fontWeight}${Object.keys(c.states).length ? `, states ${Object.keys(c.states).join('/')}` : ''}`) : ['- none detected']),
      '',
      'Use `DESIGN.md` in the repository as the source of truth for full details.'
    ];
    return lines.join('\n') + '\n';
  }

  function exportFormats(m, md, tokens) {
    const baseTokens = tokens || designTokens(m, 28, 14, 18);
    const fullMd = md || markdown(m);
    const mkFile = (label, file, mime, text) => ({ label, file, mime, text });
    return {
      agents: mkFile('AGENTS.md', 'AGENTS.md', 'text/markdown;charset=utf-8', buildAgentsMd(m, fullMd)),
      prompt: mkFile('AI Build Prompt', 'design-prompt.md', 'text/markdown;charset=utf-8', buildAiPrompt(m, fullMd)),
      dtcg: mkFile('W3C DTCG JSON', 'design-tokens.dtcg.json', 'application/json', JSON.stringify(buildDtcg(m, baseTokens), null, 2) + '\n'),
      css: mkFile('CSS Variables', 'tokens.css', 'text/css;charset=utf-8', buildCssVariables(m, baseTokens)),
      tailwind4: mkFile('Tailwind v4 @theme (OKLCH)', 'tailwind.theme.css', 'text/css;charset=utf-8', buildTailwind4Theme(m, baseTokens)),
      tailwind3: mkFile('Tailwind v3 config', 'tailwind.config.js', 'application/javascript;charset=utf-8', buildTailwind3Config(m, baseTokens)),
      scss: mkFile('SCSS Variables', '_tokens.scss', 'text/x-scss;charset=utf-8', buildScss(m, baseTokens)),
      ts: mkFile('TypeScript Tokens', 'tokens.ts', 'text/typescript;charset=utf-8', buildTypeScriptTokens(m, baseTokens)),
      shadcn: mkFile('shadcn/ui Theme', 'shadcn-theme.css', 'text/css;charset=utf-8', buildShadcnTheme(m, baseTokens))
    };
  }

  window.PLDesign = { extract, markdown, designTokens, exportTokensZip, exportAllDesignZip, exportFormats, _stateRules: stateRulesIndex, version: 4 };
})();
