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
      if (!sh.disabled) walk(readable(sh));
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
    for (const sh of [...(doc.styleSheets || []), ...(doc.adoptedStyleSheets || [])]) walk(readable(sh));
    return out.slice(0, 1200);
  }

  function extract() {
    const vw = window.innerWidth;
    const bodyCs = getComputedStyle(document.body);
    const bodyBg = U.parseColor(bodyCs.backgroundColor);
    const rootBg = U.parseColor(getComputedStyle(document.documentElement).backgroundColor);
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
    const rules = stateRulesIndex(document);

    const els = document.body.getElementsByTagName('*');
    const limit = Math.min(els.length, 5000);
    for (let i = 0; i < limit; i++) {
      const el = els[i];
      if (U.isOwnUi(el)) continue;
      const tag = el.tagName;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|META|LINK)$/.test(tag)) continue;
      const cs = getComputedStyle(el);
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
    for (const el of document.querySelectorAll('header, nav, main > section, section, footer')) {
      if (U.isOwnUi(el) || sections.length >= 16) continue;
      const r = el.getBoundingClientRect();
      if (r.height < 40 || r.width < 120) continue;
      const h = el.querySelector('h1, h2, h3');
      const role = el.tagName === 'HEADER' ? 'Top bar' : el.tagName === 'FOOTER' ? 'Footer' : (r.top < 200 && el.querySelector('h1')) ? 'Hero' : 'Section';
      sections.push({ role, tag: el.tagName.toLowerCase(), height: Math.round(r.height), heading: h ? h.textContent.trim().slice(0, 48) : '' });
    }

    // Icon library detection (10 libraries)
    const iconLibs = new Set();
    const htmlStr = document.documentElement.className + ' ' + [...document.querySelectorAll('link[href], script[src]')].map(n => n.href || n.src || '').join(' ');
    if (/lucide/i.test(htmlStr) || document.querySelector('svg.lucide')) iconLibs.add('Lucide');
    if (/feather/i.test(htmlStr) || document.querySelector('svg.feather')) iconLibs.add('Feather');
    if (/remixicon|ri-/i.test(htmlStr) || document.querySelector('[class^="ri-"]')) iconLibs.add('Remix Icon');
    if (/bootstrap-icons|bi-/i.test(htmlStr) || document.querySelector('[class^="bi-"]')) iconLibs.add('Bootstrap Icons');
    if (/tabler-icons/i.test(htmlStr) || document.querySelector('svg.icon-tabler')) iconLibs.add('Tabler Icons');
    if (/material-symbols/i.test(htmlStr) || document.querySelector('.material-symbols-outlined')) iconLibs.add('Material Symbols');
    if (/fontawesome|font-awesome/i.test(htmlStr) || document.querySelector('.fa-solid,.fa-regular')) iconLibs.add('Font Awesome');
    if (/phosphor/i.test(htmlStr)) iconLibs.add('Phosphor');
    if (/heroicons/i.test(htmlStr)) iconLibs.add('Heroicons');
    if (/iconify/i.test(htmlStr) || document.querySelector('iconify-icon')) iconLibs.add('Iconify');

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
    for (const sh of [...(document.styleSheets || []), ...(document.adoptedStyleSheets || [])]) walkMeta(readable(sh));
    const breakpoints = [...bpMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([px]) => px).sort((a, b) => a - b);

    // Motion & transitions summary
    const transitions = new Map();
    for (let i = 0; i < Math.min(els.length, 2000); i++) {
      const el = els[i];
      if (U.isOwnUi(el)) continue;
      const td = getComputedStyle(el).transitionDuration;
      if (td && td !== '0s') {
        const te = getComputedStyle(el).transitionTimingFunction || 'ease';
        const k = `${td} ${te}`.slice(0, 64);
        transitions.set(k, (transitions.get(k) || 0) + 1);
      }
    }
    const motion = [...transitions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([v]) => v);
    const liveAnims = (document.getAnimations ? document.getAnimations() : []).length;

    const cssVars = collectCssVars(document);
    const siteName = (document.title || location.hostname).split(/[|–—·]/)[0].trim().slice(0, 48) || location.hostname;

    return {
      siteName,
      url: location.href,
      host: location.hostname,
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

  window.PLDesign = { extract, markdown, designTokens, exportTokensZip, exportAllDesignZip, _stateRules: stateRulesIndex, version: 3 };
})();
