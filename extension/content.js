(() => {
  'use strict';

  const U = window.PLUtils;
  const DISPOSE_EVENT = 'pl-toolkit:dispose';
  if (window.__plLoaded && window.__plAlive && window.__plAlive()) {
    if (window.__plToggle) window.__plToggle();
    return;
  }
  document.dispatchEvent(new CustomEvent(DISPOSE_EVENT));
  window.__plLoaded = true;
  window.__plAlive = () => {
    try { return Boolean(chrome.runtime && chrome.runtime.id); } catch (_) { return false; }
  };

  // Shadow DOM host isolates PixelLens UI from every page's stylesheets (global
  // button/div/[role] rules and pseudo-elements cannot reach inside a shadow tree).
  try { document.getElementById('pl-root')?.remove(); } catch (_) {}
  const uiHost = document.createElement('div');
  uiHost.id = 'pl-root';
  uiHost.style.setProperty('all', 'initial', 'important');
  for (const [k, v] of Object.entries({ position: 'fixed', left: '0', top: '0', width: '0', height: '0', overflow: 'visible', display: 'block', 'z-index': '2147483647', direction: 'ltr', 'unicode-bidi': 'normal' })) {
    uiHost.style.setProperty(k, v, 'important');
  }
  const uiRoot = uiHost.attachShadow({ mode: 'open' });
  window.__plHost = uiHost;
  window.__plShadowRoot = uiRoot;
  const deepActive = () => {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  };
  // Page-level dynamic effects (outlines, side-panel padding, scrollbar hiding) use a
  // constructable stylesheet so strict page CSPs (style-src 'none' / no unsafe-inline) cannot block them.
  const adoptDocStyle = (doc, cssText) => {
    try {
      const SheetCtor = (doc.defaultView && doc.defaultView.CSSStyleSheet) || CSSStyleSheet;
      const sheet = new SheetCtor();
      sheet.replaceSync(cssText);
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
      return {
        remove() {
          try { doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(s => s !== sheet); } catch (_) {}
        }
      };
    } catch (_) {
      const st = doc.createElement('style');
      st.textContent = cssText;
      (doc.head || doc.documentElement).appendChild(st);
      return { remove() { try { st.remove(); } catch (_) {} } };
    }
  };
  const __plCssText = window.__PL_CSS_TEXT || '';
  if (__plCssText) {
    let cssApplied = false;
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(__plCssText);
      uiRoot.adoptedStyleSheets = [sheet];
      cssApplied = true;
    } catch (_) {}
    if (!cssApplied) {
      try { const st = document.createElement('style'); st.textContent = __plCssText; uiRoot.appendChild(st); } catch (_) {}
    }
  }

  // ── Runtime State ──────────────────────────────────────────────
  const S = {
    active: false,
    mode: 'inspect', // 'inspect' | 'measure' | 'figma' | 'imagepal'
    paused: false,
    curEl: null,
    selectedEl: null,
    refEl: null,
    panelOpen: false,
    panelTab: 'element',
    pageView: 'overview',
    panelWidth: 400,
    colorFmt: 'hex',
    exportFmt: 'tailwind',
    unit: 'px',
    snapOn: true,
    nbrLock: false,
    outlineOn: false,
    guides: [],
    focusedGuide: null,
    dockPos: null,
    auditStep: 4,
    auditHlVal: null,
    contrastPick: null,
    cbMode: null,
    siteCapture: null,
    editOpen: false,
    gridOn: false,
    grid: { type: 'columns', count: 12, margin: 40, gutter: 20, size: 16, color: '#0D99FF', opacity: 15 },
    grids: [], gridIndex: 0,
    respOpen: false,
    respUrl: null,
    respZoom: 0.6,
    respSync: true,
    respDevices: [
      { name: 'Phone', width: 390, height: 844 },
      { name: 'Tablet', width: 768, height: 1024 },
      { name: 'Desktop', width: 1920, height: 1080 }
    ]
  };

  const DEVICE_PRESETS = [
    ['iPhone 17 Pro', 402, 874], ['iPhone 17 Pro Max', 440, 956], ['iPhone 16', 393, 852],
    ['iPhone 16 Plus', 430, 932], ['iPhone 12–15', 390, 844], ['iPhone SE', 375, 667],
    ['Galaxy S24/S25', 360, 780], ['Galaxy S25 Ultra', 412, 883], ['Pixel 9', 412, 915],
    ['Pixel 9 Pro XL', 448, 997], ['Android Compact', 360, 800], ['Android Large', 412, 915],
    ['iPad mini', 768, 1024], ['iPad Air 11"', 820, 1180], ['iPad Pro 11"', 834, 1194],
    ['iPad Pro 13"', 1024, 1366], ['Galaxy Tab S', 800, 1280],
    ['Laptop 1366×768', 1366, 768], ['Laptop 1440×900', 1440, 900], ['Laptop 1536×864', 1536, 864],
    ['Desktop 1280×800', 1280, 800], ['Desktop Full HD', 1920, 1080]
  ];

  let pinnedCards = [];
  let fontBoxes = [];
  let toastTimer = null;
  let lastExport = null;
  let annotateModal = null;
  let annotateState = null;
  let annotateCaptureBusy = false;
  let siteCaptureToken = 0;
  let diffState = null;
  let liveEditState = null;
  let curCursor = { x: 0, y: 0 };

  // Load persisted preferences
  try {
    chrome.storage.local.get(['pl_panel_width', 'pl_export_fmt', 'pl_grid', 'pl_grids', 'pl_grid_index', 'pl_dock_pos', 'pl_unit']).then(r => {
      if (r.pl_panel_width) S.panelWidth = U.clamp(Number(r.pl_panel_width) || 400, 300, 800);
      if (r.pl_export_fmt) S.exportFmt = r.pl_export_fmt;
      if (['px', 'rem', '%'].includes(r.pl_unit)) S.unit = r.pl_unit;
      if (r.pl_dock_pos && Number.isFinite(r.pl_dock_pos.x) && Number.isFinite(r.pl_dock_pos.y)) {
        S.dockPos = { x: r.pl_dock_pos.x, y: r.pl_dock_pos.y };
        applyDockPos(S.dockPos);
      }
      if (r.pl_grid && typeof r.pl_grid === 'object') S.grid = { ...S.grid, ...r.pl_grid };
      S.grids = Array.isArray(r.pl_grids) && r.pl_grids.length ? r.pl_grids.slice(0, 8).map(g => ({ ...S.grid, ...g })) : [S.grid];
      S.gridIndex = U.clamp(Number(r.pl_grid_index) || 0, 0, S.grids.length - 1);
      S.grid = S.grids[S.gridIndex];
      syncGridPop(); renderGrid();
      document.documentElement.style.setProperty('--pl-sp-width', `${S.panelWidth}px`);
      uiHost.style.setProperty('--pl-sp-width', `${S.panelWidth}px`);
    }).catch(() => {});
  } catch (_) {}

  // ── Build Core DOM ─────────────────────────────────────────────
  const mk = (tag, id, cls) => {
    const el = document.createElement(tag);
    if (id) el.id = id;
    if (cls) el.className = cls;
    return el;
  };

  const bmOverlay = mk('div', 'pl-bm-overlay');
  const bmMargin = mk('div', 'pl-bm-margin');
  const bmBorder = mk('div', 'pl-bm-border');
  const bmPadding = mk('div', 'pl-bm-padding');
  const bmContent = mk('div', 'pl-bm-content');
  const bmBadge = mk('div', 'pl-bm-badge');
  bmOverlay.append(bmMargin, bmBorder, bmPadding, bmContent, bmBadge);

  const distOverlay = mk('div', 'pl-dist-overlay');
  const distRef = mk('div', 'pl-dist-ref', 'pl-dist-box');
  const distHov = mk('div', 'pl-dist-hov', 'pl-dist-box');
  const distLines = mk('div', 'pl-dist-lines');
  distOverlay.append(distRef, distHov, distLines);

  const rulers = mk('div', 'pl-rulers');
  const rCorner = mk('div', 'pl-ruler-corner'); rCorner.textContent = 'px';
  const rH = mk('canvas', 'pl-ruler-h');
  const rV = mk('canvas', 'pl-ruler-v');
  rulers.append(rCorner, rH, rV);

  const lgOverlay = mk('div', 'pl-lg-overlay');
  const panel = mk('div', 'pl-panel'); panel.style.display = 'none';
  const toastEl = mk('div', 'pl-toast');
  const ICONS = {
    annotate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    diff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="12" height="12" rx="2"/><rect x="9" y="8" width="12" height="12" rx="2"/><path d="M9 14h4"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M18 7h2M4 12h2M10 12h10M4 17h7M15 17h5"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="13" cy="17" r="2"/></svg>',
    report: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/><path d="m9 15 2 2 4-4"/></svg>',
    inspect: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V6a2 2 0 0 1 2-2h3"/><path d="M15 4h3a2 2 0 0 1 2 2v3"/><path d="M20 15v3a2 2 0 0 1-2 2h-3"/><path d="M9 20H6a2 2 0 0 1-2-2v-3"/><path d="m10 10 8 3.2-3.4.9-.9 3.4Z" fill="currentColor" stroke="none"/></svg>',
    measure: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 7v4M11 7v3M15 7v4M19 7v3"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/></svg>',
    picker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.7"/><path d="M3.5 17.5l5-4.5 4 3.5 3-2.5 5 4"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    figma: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5.5A3.5 3.5 0 0 1 8.5 2H12v7H8.5A3.5 3.5 0 0 1 5 5.5Z"/><path d="M12 2h3.5a3.5 3.5 0 1 1 0 7H12V2Z"/><circle cx="15.5" cy="12.5" r="3.5"/><path d="M5 19.5A3.5 3.5 0 0 1 8.5 16H12v3.5a3.5 3.5 0 1 1-7 0Z"/><path d="M5 12.5A3.5 3.5 0 0 1 8.5 9H12v7H8.5A3.5 3.5 0 0 1 5 12.5Z"/></svg>',
    responsive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="14" height="11" rx="2"/><path d="M6 19h6M9 15v4"/><rect x="17" y="9" width="5" height="10" rx="1.2"/></svg>',
    panel: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5.5v13l11-6.5Z"/></svg>',
    hide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    power: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/></svg>',
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>',
    grip: '<svg viewBox="0 0 12 16" fill="currentColor"><circle cx="3.5" cy="3" r="1.3"/><circle cx="8.5" cy="3" r="1.3"/><circle cx="3.5" cy="8" r="1.3"/><circle cx="8.5" cy="8" r="1.3"/><circle cx="3.5" cy="13" r="1.3"/><circle cx="8.5" cy="13" r="1.3"/></svg>',
    outline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="3 2"/><rect x="7" y="8" width="10" height="8" rx="1"/></svg>',
    contrast: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none"/></svg>',
    help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 1 1 3.9 2.2c-.9.5-1.4 1.1-1.4 2.1v.3"/><circle cx="12" cy="17" r=".8" fill="currentColor" stroke="none"/></svg>'
  };

  let colorTool = 'eyedropper';
  try { chrome.storage.local.get('pl_color_tool').then(r => { if (r.pl_color_tool) colorTool = r.pl_color_tool; }).catch(() => {}); } catch (_) {}

  // Figma tray / native-schema onboarding state
  let figmaCaptures = [];
  let figmaBusy = false;
  let pendingFigmaTarget = null;
  const figmaTray = mk('div', 'pl-fig-tray');
  const schemaPrompt = mk('div', 'pl-schema-prompt');
  const figSizePop = mk('div', 'pl-fig-size-pop');
  const figMorePop = mk('div', 'pl-fig-more-pop');
  let figmaSizeKind = 'desktop';
  let figmaCustomW = 1920, figmaCustomH = 1080;
  let figmaTrayExpanded = false;
  let progHideTimer = null;

  const tt = (title, key) => `<span class="pl-dock-label" aria-hidden="true">${title}</span><span class="pl-tt" aria-hidden="true">${title}${key ? `<kbd>${key}</kbd>` : ''}</span>`;
  const restoreBtn = mk('button', 'pl-dock-restore');
  restoreBtn.innerHTML = `<span style="display:inline-flex;width:14px;height:14px;align-items:center">${ICONS.inspect}</span><span>Show Dock</span><kbd style="font:600 9.5px ui-monospace,monospace;opacity:.7;padding:1px 4px;border-radius:4px;background:rgba(255,255,255,.1)">H</kbd>`;

  const colorMenu = mk('div', 'pl-color-menu');
  colorMenu.setAttribute('role', 'menu');
  colorMenu.innerHTML = `
    <button role="menuitemradio" data-ctool="eyedropper"><span class="pl-cm-check">${ICONS.check}</span><span class="pl-cm-ic">${ICONS.picker}</span><span class="pl-cm-lbl">Pick color</span><kbd>C</kbd></button>
    <button role="menuitemradio" data-ctool="imagepal"><span class="pl-cm-check">${ICONS.check}</span><span class="pl-cm-ic">${ICONS.image}</span><span class="pl-cm-lbl">Colors from image</span><kbd>Shift+C</kbd></button>
    <button role="menuitem" data-ctool="contrastpair"><span class="pl-cm-check"></span><span class="pl-cm-ic">${ICONS.contrast}</span><span class="pl-cm-lbl">Contrast pair</span><kbd>2-pick</kbd></button>
  `;

  const toolbar = mk('div', 'pl-toolbar');
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'PixelLens tools');
  toolbar.innerHTML = `
    <button data-act="inspect" aria-label="Inspector">${ICONS.inspect}${tt('Inspect', '1')}</button>
    <button data-act="measure" aria-label="Measure">${ICONS.measure}${tt('Measure', 'M')}</button>
    <div class="pl-split">
      <button data-act="grid" aria-label="Layout grid">${ICONS.grid}${tt('Grid', 'G')}</button>
      <button class="pl-more" data-act="grid-opts" aria-label="Grid settings">${ICONS.chev}${tt('Grid settings', 'Shift+G')}</button>
    </div>
    <div class="pl-split">
      <button data-act="color" aria-label="Pick colors">${ICONS.picker}${tt('Color', 'C')}</button>
      <button class="pl-more" data-act="color-menu" aria-label="Color tools">${ICONS.chev}${tt('Color tools')}</button>
    </div>
    <button data-act="responsive" aria-label="Responsive mode">${ICONS.responsive}${tt('Responsive', 'R')}</button>
    <button data-act="outlines" aria-label="Element outlines">${ICONS.outline}${tt('Outlines', 'Shift+O')}</button>
    <button data-act="annotate" aria-label="Annotate screenshot">${ICONS.annotate}${tt('Annotate', '')}</button>
    <button data-act="diff" aria-label="Visual diff">${ICONS.diff}${tt('Visual Diff', '')}</button>
    <button data-act="edit" aria-label="Live edit">${ICONS.edit}${tt('Live Edit', '')}</button>
    <button data-act="report" aria-label="QA report">${ICONS.report}${tt('QA Report', '')}</button>
    <button data-act="sidepanel" aria-label="Side panel">${ICONS.panel}${tt('Panel', 'O')}</button>
    <span class="pl-sep"></span>
    <button data-act="help" aria-label="Keyboard shortcuts">${ICONS.help}${tt('Shortcuts', '?')}</button>
    <button data-act="pause" aria-label="Pause">${ICONS.pause}${tt('Pause', 'P')}</button>
    <button data-act="quit" aria-label="Quit">${ICONS.power}${tt('Quit', 'Esc')}</button>
    <button data-act="hide" aria-label="Hide dock">${ICONS.hide}${tt('Hide dock', 'H')}</button>
  `;

  const lgPop = mk('div', 'pl-lg-pop');
  lgPop.innerHTML = `
    <div class="pl-sp-sec-title"><span>Layout Grid</span><button class="pl-btn" id="pl-lg-close">✕</button></div>
    <div style="display:flex;gap:5px;align-items:center;margin:6px 0">
      <select id="pl-lg-layer" aria-label="Grid layer" style="flex:1"></select>
      <button class="pl-btn" id="pl-lg-add" title="Add grid">+</button>
      <button class="pl-btn" id="pl-lg-remove" title="Remove grid">−</button>
    </div>
    <label>Show this grid <input id="pl-lg-enabled" type="checkbox"></label>
    <button class="pl-btn pl-btn-primary" id="pl-lg-auto" style="width:100%;margin:4px 0 4px">Auto-detect Site Grid</button>
    <div style="display:flex;gap:4px;margin-bottom:6px">
      <button class="pl-btn" id="pl-lg-rhythm" style="flex:1">Rhythm (4/8px)</button>
      <button class="pl-btn" id="pl-lg-base" style="flex:1">Baseline</button>
    </div>
    <label>Type <select id="pl-lg-type"><option value="columns">Columns</option><option value="rows">Rows</option><option value="grid">Square Grid</option></select></label>
    <label>Count <input id="pl-lg-count" type="number" min="1" max="64"></label>
    <label>Size (px) <input id="pl-lg-size" type="number" min="2" max="500"></label>
    <label>Margin (px) <input id="pl-lg-margin" type="number" min="0" max="1000"></label>
    <label>Gutter (px) <input id="pl-lg-gutter" type="number" min="0" max="500"></label>
    <label>Color <input id="pl-lg-color" type="color"></label>
    <div id="pl-lg-hsv" style="margin:4px 0 6px;user-select:none">
      <canvas id="pl-lg-sv" width="184" height="92" style="width:100%;height:92px;border-radius:6px;border:1px solid rgba(255,255,255,0.16);cursor:crosshair;display:block"></canvas>
      <input id="pl-lg-hue" type="range" min="0" max="360" value="204" style="width:100%;margin-top:4px;accent-color:#7c3aed">
    </div>
    <label>Format <select id="pl-lg-cfmt"><option value="hex">HEX</option><option value="rgb">RGB</option><option value="hsl">HSL</option><option value="hsb">HSB</option></select></label>
    <div id="pl-lg-cval" style="font:10.5px ui-monospace,monospace;color:#93c5fd;text-align:right;margin-bottom:4px"></div>
    <label>Opacity (%) <input id="pl-lg-opacity" type="number" min="1" max="100"></label>
  `;

  const figmaBar = mk('div', 'pl-figma-bar');
  const FIG_IC = {
    desktop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    tablet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2.5"/><path d="M12 18h.01"/></svg>',
    mobile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M12 18h.01"/></svg>',
    page: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>',
    select: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3H3v2M9 3h2M15 3h2M21 5V3h-2M3 9v2M3 15v2M5 21H3v-2M9 21h2M21 9v2"/><path d="m13 13 7 3-3 1-1 3Z" fill="currentColor" stroke="none"/></svg>',
    down: '<svg class="pl-fig-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  };
  figmaBar.setAttribute('role', 'group');
  figmaBar.setAttribute('aria-label', 'PixelLens capture dock');
  figmaBar.innerHTML = `
    <div class="pl-fig-actions">
      <div id="pl-dock-grip" role="button" tabindex="0" title="Drag dock · Double-click to reset" aria-label="Drag dock">${ICONS.grip}</div>
      <button id="pl-fig-size-btn" title="Choose page capture viewport" aria-expanded="false" aria-controls="pl-fig-size-pop">${FIG_IC.desktop}<span id="pl-fig-size-lbl">Desktop</span>${FIG_IC.down}</button>
      <button id="pl-fig-select" aria-label="Select element" aria-pressed="false">${FIG_IC.select}<span>Select element</span></button>
      <button id="pl-fig-kiwi" aria-label="Copy page to Figma">${ICONS.figma}<span>Copy page to Figma</span></button>
      <button id="pl-fig-more-btn" aria-label="More export options" title="More export options" aria-expanded="false" aria-controls="pl-fig-more-pop">${FIG_IC.more}</button>
    </div>
    <div class="pl-fig-footer">
      <span id="pl-fig-status" role="status"></span>
      <progress id="pl-fig-progress" aria-label="Capture progress" max="100" hidden></progress>
      <button id="pl-vp-chip" type="button" title="Viewport presets" aria-expanded="false" aria-controls="pl-vp-pop">${window.innerWidth} × ${window.innerHeight}</button>
      <button id="pl-fig-mini" aria-controls="pl-fig-tray" aria-expanded="false"></button>
      <button id="pl-fig-tools" aria-expanded="false" aria-controls="pl-toolbar">Tools${FIG_IC.down}</button>
    </div>`;
  figmaBar.append(toolbar);
  const figStatus = figmaBar.querySelector('#pl-fig-status');
  const figProgress = figmaBar.querySelector('#pl-fig-progress');
  const figTools = figmaBar.querySelector('#pl-fig-tools');
  const figSelect = figmaBar.querySelector('#pl-fig-select');
  const figCopy = figmaBar.querySelector('#pl-fig-kiwi');
  const captureHint = `In Figma, paste with ${/mac/i.test(navigator.platform) ? '\u2318V' : 'Ctrl+V'}`;
  figSizePop.innerHTML = `
    <button data-fsize="live">${FIG_IC.page}<span>Current viewport</span></button>
    <button data-fsize="desktop" class="pl-active">${FIG_IC.desktop}<span>Desktop</span><span class="pl-fig-dim">1920×1080</span></button>
    <button data-fsize="tablet">${FIG_IC.tablet}<span>Tablet</span><span class="pl-fig-dim">820×1180</span></button>
    <button data-fsize="mobile">${FIG_IC.mobile}<span>Mobile</span><span class="pl-fig-dim">390×844</span></button>
    <button data-fsize="custom">${FIG_IC.page}<span>Custom…</span><span class="pl-fig-dim" id="pl-fig-custom-dim">1920×1080</span></button>
    <div class="pl-fig-custom-row" id="pl-fig-custom-row">
       <input id="pl-fig-w" type="number" value="1920" min="200" max="4000" aria-label="Width">
      <span style="color:#71717a">×</span>
       <input id="pl-fig-h" type="number" value="1080" min="200" max="8000" aria-label="Height">
      <button id="pl-fig-custom-apply" style="margin-left:auto;background:#7c3aed;color:#fff;padding:5px 10px;border-radius:7px;font-weight:700">Set</button>
    </div>
  `;
  figMorePop.innerHTML = `
    <button id="pl-fig-push"><span>Push to Figma Plugin</span><span class="pl-fig-pop-sub">Bridge</span></button>
    <button id="pl-fig-json"><span>Copy Auto-Layout JSON</span><span class="pl-fig-pop-sub">Plugin</span></button>
    <button id="pl-fig-dl"><span>Download .pixellens.json</span><span class="pl-fig-pop-sub">File</span></button>
    <div class="pl-fig-pop-sep"></div>
    <button id="pl-fig-page"><span>Copy Layered SVG</span><span class="pl-fig-pop-sub">SVG</span></button>
    <button id="pl-fig-save-svg"><span>Save .svg File</span><span class="pl-fig-pop-sub">File</span></button>
    <button id="pl-fig-annotate"><span>Annotate screenshot</span><span class="pl-fig-pop-sub">PNG</span></button>
    <button id="pl-fig-site"><span>Capture site…</span><span class="pl-fig-pop-sub">Multi-page</span></button>
    <button id="pl-fig-agent"><span>Send context to Agent (MCP)</span><span class="pl-fig-pop-sub">Local bridge</span></button>
    <button id="pl-fig-diff"><span>Visual diff…</span><span class="pl-fig-pop-sub">Overlay QA</span></button>
    <button id="pl-fig-edit"><span>Live edit…</span><span class="pl-fig-pop-sub">Temporary CSS</span></button>
    <button id="pl-fig-report"><span>QA report…</span><span class="pl-fig-pop-sub">Export</span></button>
    <div class="pl-fig-pop-sep"></div>
    <button id="pl-fig-schema"><span>Native Auto Layout…</span><span class="pl-fig-pop-sub">⚙</span></button>
  `;

  const sidePanel = mk('div', 'pl-sidepanel');
  sidePanel.innerHTML = `
    <div id="pl-sp-resizer"></div>
    <div class="pl-sp-head">
      <div class="pl-sp-tabs">
        <button data-tab="element" class="pl-active">Element</button>
        <button data-tab="page">Page</button>
      </div>
      <div style="display:flex;gap:4px">
        <button class="pl-btn" id="pl-sp-dock" title="Dock left / right">⇄</button>
        <button class="pl-btn" id="pl-sp-close">✕</button>
      </div>
    </div>
    <div class="pl-sp-cta-wrap">
      <button id="pl-sp-design-cta" type="button" title="Open DESIGN.md & download consolidated design system ZIP">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>
        <span>Get DESIGN.md</span>
      </button>
    </div>
    <div class="pl-sp-subtabs" id="pl-sp-subtabs" style="display:none">
      <button data-pv="overview" class="pl-active">Overview</button>
      <button data-pv="colors">Colors</button>
      <button data-pv="css">CSS</button>
      <button data-pv="contrast">Contrast</button>
      <button data-pv="a11y">A11y</button>
      <button data-pv="fonts">Fonts</button>
      <button data-pv="media">Media</button>
      <button data-pv="anims">Anims</button>
    </div>
    <div class="pl-sp-body" id="pl-sp-body"></div>
  `;

  const imgPalModal = mk('div', 'pl-imgpal');
  const dsModal = mk('div', 'pl-ds-modal');
  const assetModal = mk('div', 'pl-asset-preview');
  const fontModal = mk('div', 'pl-font-details');
  const xpModal = mk('div', 'pl-xp-modal');
  const siteModal = mk('div', 'pl-site-modal');
  const diffModal = mk('div', 'pl-diff-modal');
  const editModal = mk('div', 'pl-edit-modal');
  const reportModal = mk('div', 'pl-report-modal');
  const diffLayer = mk('div', 'pl-diff-layer');
  const diffImg = mk('img', 'pl-diff-img');
  diffImg.alt = '';
  diffLayer.appendChild(diffImg);
  const fontTrackBar = mk('div', 'pl-font-track-bar');
  const paHover = mk('div', 'pl-pa-hover');
  const paSpot = mk('div', 'pl-pa-spot');
  const respStage = mk('div', 'pl-resp-stage');
  const vpPop = mk('div', 'pl-vp-pop');
  const measureStrip = mk('div', 'pl-measure-strip');
  measureStrip.setAttribute('role', 'toolbar');
  measureStrip.setAttribute('aria-label', 'Measure controls');
  measureStrip.innerHTML = `
    <div class="pl-ms-seg" role="group" aria-label="Units">
      <button data-unit="px" class="pl-active">px</button>
      <button data-unit="rem">rem</button>
      <button data-unit="%">%</button>
    </div>
    <span class="pl-ms-sep"></span>
    <button class="pl-ms-btn" data-mact="inspect" title="Pin box-model card">Inspect</button>
    <button class="pl-ms-btn" data-mact="nbr" title="Show neighbour distances">Neighbours <kbd>N</kbd></button>
    <span class="pl-ms-sep"></span>
    <button class="pl-ms-btn" data-mact="vguide" title="Add vertical guide">V guide <kbd>V</kbd></button>
    <button class="pl-ms-btn" data-mact="hguide" title="Add horizontal guide">H guide <kbd>⇧H</kbd></button>
    <button class="pl-ms-btn pl-active" data-mact="snap" title="Snap guides & ruler to edges">Snap <kbd>S</kbd></button>
    <button class="pl-ms-btn" data-mact="clear" id="pl-ms-clear" style="display:none" title="Remove all guides">Clear</button>
  `;
  const hintPill = mk('div', 'pl-hint-pill');
  const guideLayer = mk('div', 'pl-guide-layer');
  const dragRuler = mk('div', 'pl-drag-ruler');
  const dragRulerLbl = mk('div', 'pl-drag-ruler-lbl');
  dragRuler.appendChild(dragRulerLbl);
  const contrastBar = mk('div', 'pl-contrast-bar');
  const helpModal = mk('div', 'pl-help-modal');
  const auditHlLayer = mk('div', 'pl-audit-hl-layer');
  const scanLine = mk('div', 'pl-scan-line');

  document.documentElement.appendChild(uiHost);
  uiRoot.append(bmOverlay, distOverlay, rulers, lgOverlay, auditHlLayer, guideLayer, dragRuler, scanLine, panel, colorMenu, lgPop, vpPop, measureStrip, hintPill, figmaBar, figSizePop, figMorePop, figmaTray, schemaPrompt, sidePanel, imgPalModal, dsModal, siteModal, diffLayer, diffModal, editModal, reportModal, assetModal, fontModal, xpModal, contrastBar, helpModal, fontTrackBar, paHover, paSpot, respStage, restoreBtn, toastEl);
  function syncProgressOffset() {
    const barHeight = figmaBar.style.display === 'flex' ? (figmaBar.offsetHeight || 50) : 0;
    const trayOpen = figmaTray.style.display === 'flex';
    const trayOffset = trayOpen ? ((figmaTray.offsetHeight || 72) + 10) : 0;
    for (const el of [figmaTray, schemaPrompt]) {
      el.style.setProperty('--pl-figbar-height', `${barHeight}px`);
      el.style.setProperty('--pl-figtray-height', `${trayOffset}px`);
    }
    positionMeasureStrip();
  }
  const figmaSizes = typeof ResizeObserver === 'function' ? new ResizeObserver(syncProgressOffset) : null;
  if (figmaSizes) {
    figmaSizes.observe(figmaBar);
    figmaSizes.observe(figmaTray);
  }

  function showProgressHud(pct, label) {
    clearTimeout(progHideTimer);
    const p = U.clamp(Math.round(Number(pct) || 0), 0, 100);
    const text = label || 'Copying…';
    figStatus.dataset.state = 'busy';
    figStatus.textContent = `${p}% · ${text}`;
    figProgress.value = p;
    figProgress.hidden = false;
    if (p > 4 && p < 95) {
      scanLine.style.display = 'block';
      scanLine.style.top = `${Math.round((p / 100) * Math.max(100, window.innerHeight - 2))}px`;
    } else scanLine.style.display = 'none';
  }

  function finishProgressHud(text, kind = 'done', ms = 3600) {
    clearTimeout(progHideTimer);
    figProgress.hidden = true;
    scanLine.style.display = 'none';
    figStatus.dataset.state = kind;
    figStatus.textContent = kind === 'done' ? `100% · ${text}` : text;
    progHideTimer = setTimeout(resetCaptureStatus, ms);
  }

  function resetCaptureStatus() {
    clearTimeout(progHideTimer);
    figProgress.hidden = true;
    scanLine.style.display = 'none';
    delete figStatus.dataset.state;
    figStatus.textContent = S.mode === 'figma' ? 'Click an element to copy it. Esc cancels.' : captureHint;
  }

  // ── Toast & Toolbar Sync ───────────────────────────────────────
  function showToast(text, ms = 2200) {
    toastEl.textContent = text;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, ms);
  }

  function syncToolbar() {
    toolbar.querySelectorAll('button[data-act]').forEach(btn => {
      const a = btn.dataset.act;
      const on =
        (a === 'inspect' && S.mode === 'inspect') ||
        (a === 'measure' && S.mode === 'measure') ||
        (a === 'grid' && S.gridOn) ||
        (a === 'color' && S.mode === 'imagepal') ||
        (a === 'figma' && S.mode === 'figma') ||
        (a === 'responsive' && S.respOpen) ||
        (a === 'outlines' && S.outlineOn) ||
        (a === 'diff' && diffModal.style.display === 'flex') ||
        (a === 'edit' && S.editOpen) ||
        (a === 'report' && reportModal.style.display === 'flex') ||
        (a === 'sidepanel' && S.panelOpen) ||
        (a === 'help' && helpModal.style.display === 'flex') ||
        (a === 'pause' && S.paused);
      btn.classList.toggle('pl-active', on);
      if (['inspect', 'measure', 'grid', 'figma', 'responsive', 'outlines', 'diff', 'edit', 'report', 'sidepanel', 'help', 'pause'].includes(a)) {
        btn.setAttribute('aria-pressed', String(on));
      }
      if (a === 'pause') {
        btn.innerHTML = `${S.paused ? ICONS.play : ICONS.pause}${tt(S.paused ? 'Resume' : 'Pause', 'P')}`;
        btn.setAttribute('aria-label', S.paused ? 'Resume' : 'Pause');
      }
      if (a === 'color') {
        const isImg = colorTool === 'imagepal';
        btn.innerHTML = `${isImg ? ICONS.image : ICONS.picker}${tt(isImg ? 'Image color' : 'Color', isImg ? 'Shift+C' : 'C')}`;
        btn.setAttribute('aria-label', isImg ? 'Colors from image' : 'Pick colors');
      }
      if (a === 'grid-opts') btn.setAttribute('aria-expanded', String(lgPop.style.display === 'block'));
      if (a === 'color-menu') btn.setAttribute('aria-expanded', String(colorMenu.style.display === 'flex'));
    });
    figmaBar.querySelectorAll('svg').forEach(svg => { svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false'); });
    figSelect.setAttribute('aria-pressed', String(S.mode === 'figma'));
    panel.style.pointerEvents = S.paused ? 'auto' : 'none';
    colorMenu.querySelectorAll('button[data-ctool]').forEach(b => {
      const active = b.dataset.ctool === colorTool;
      b.classList.toggle('pl-active', active);
      b.setAttribute('aria-checked', String(active));
    });
    syncMeasureStrip();
    syncVpChip();
  }

  // ── Box Model & Floating Card ──────────────────────────────────
  function renderBoxModel(el) {
    if (!el || U.isOwnUi(el)) { bmOverlay.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const mt = Math.max(0, parseFloat(cs.marginTop) || 0), mr = Math.max(0, parseFloat(cs.marginRight) || 0), mb = Math.max(0, parseFloat(cs.marginBottom) || 0), ml = Math.max(0, parseFloat(cs.marginLeft) || 0);
    const bt = Math.max(0, parseFloat(cs.borderTopWidth) || 0), br = Math.max(0, parseFloat(cs.borderRightWidth) || 0), bb = Math.max(0, parseFloat(cs.borderBottomWidth) || 0), bl = Math.max(0, parseFloat(cs.borderLeftWidth) || 0);
    const pt = Math.max(0, parseFloat(cs.paddingTop) || 0), pr = Math.max(0, parseFloat(cs.paddingRight) || 0), pb = Math.max(0, parseFloat(cs.paddingBottom) || 0), pl = Math.max(0, parseFloat(cs.paddingLeft) || 0);

    const ring = (node, x, y, w, h, t, ri, b, l) => {
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
      node.style.width = `${Math.max(0, w)}px`;
      node.style.height = `${Math.max(0, h)}px`;
      node.style.borderWidth = `${t}px ${ri}px ${b}px ${l}px`;
      node.style.display = (t + ri + b + l) > 0 ? 'block' : 'none';
    };
    ring(bmMargin, r.left - ml, r.top - mt, r.width + ml + mr, r.height + mt + mb, mt, mr, mb, ml);
    ring(bmBorder, r.left, r.top, r.width, r.height, bt, br, bb, bl);
    ring(bmPadding, r.left + bl, r.top + bt, r.width - bl - br, r.height - bt - bb, pt, pr, pb, pl);
    bmContent.style.left = `${r.left + bl + pl}px`;
    bmContent.style.top = `${r.top + bt + pt}px`;
    bmContent.style.width = `${Math.max(0, r.width - bl - br - pl - pr)}px`;
    bmContent.style.height = `${Math.max(0, r.height - bt - bb - pt - pb)}px`;
    bmContent.style.display = 'block';

    bmBadge.textContent = `${U.selectorOf(el)} · ${Math.round(r.width)} × ${Math.round(r.height)}`;
    bmBadge.style.left = `${U.clamp(r.left, 8, window.innerWidth - 220)}px`;
    bmBadge.style.top = `${r.top > 28 ? r.top - 26 : r.bottom + 6}px`;
    bmOverlay.style.display = 'block';
  }

  function cardHtml(el, pinned = false) {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const fgColor = U.parseColor(cs.color);
    const fg = U.formatColor(fgColor, S.colorFmt);
    const rawBg = U.parseColor(cs.backgroundColor);
    const bgInfo = U.effectiveBackdropInfo(el);
    const effBgHex = bgInfo.color ? U.formatColor(bgInfo.color, S.colorFmt) : '';
    let bgDisplay = 'transparent';
    let bgCopy = '';
    if (cs.backgroundImage && cs.backgroundImage !== 'none' && /gradient\(/i.test(cs.backgroundImage)) {
      const m = cs.backgroundImage.match(/(rgba?\([^)]+\)|hsla?\([^)]+\)|oklch\([^)]+\)|oklab\([^)]+\)|lab\([^)]+\)|lch\([^)]+\)|color\([^)]+\)|#[0-9a-f]{3,8})/i);
      const sw = m ? U.formatColor(m[1], 'hex') : '';
      bgDisplay = `<span class="pl-swatch" style="background:${U.escAttr(cs.backgroundImage)}"></span>gradient${sw ? ` (${U.escHtml(sw)})` : ''}`;
      bgCopy = cs.backgroundImage;
    } else if (rawBg && rawBg.a >= 0.996) {
      bgCopy = U.formatColor(rawBg, S.colorFmt);
      bgDisplay = `<span class="pl-swatch" style="background:${U.escAttr(U.toHex(rawBg))}"></span>${U.escHtml(bgCopy)}`;
    } else if (rawBg && bgInfo.color) {
      const rawFmt = U.formatColor(rawBg, S.colorFmt);
      bgCopy = rawFmt;
      bgDisplay = `<span class="pl-swatch" style="background:${U.escAttr(U.toHex(bgInfo.color))}"></span>${U.escHtml(rawFmt)} <span style="color:#94a3b8">→ ${U.escHtml(effBgHex)}</span>`;
    } else if (bgInfo.color) {
      bgCopy = effBgHex;
      bgDisplay = `<span class="pl-swatch" style="background:${U.escAttr(U.toHex(bgInfo.color))}"></span>${U.escHtml(effBgHex)} <span style="color:#64748b">(eff)</span>`;
    } else if (cs.backgroundImage && cs.backgroundImage !== 'none') {
      bgDisplay = 'image';
    }
    const ctr = U.textContrast(el);
    const fInfo = U.resolveFontStack(el);
    const font = fInfo.family || (cs.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim();
    const lh = cs.lineHeight === 'normal' ? 'auto' : cs.lineHeight;
    const rad = Math.round(parseFloat(cs.borderTopLeftRadius) || 0);
    const bw = Math.round(parseFloat(cs.borderTopWidth) || 0);
    const bc = bw > 0 ? U.parseColor(cs.borderTopColor) : null;
    const bcFmt = bc ? U.formatColor(bc, S.colorFmt) : '';
    const vars = [];
    const seenVar = new Set();
    const addVar = name => {
      if (!name || !name.startsWith('--') || name.startsWith('--pl-') || seenVar.has(name) || vars.length >= 3) return;
      const v = cs.getPropertyValue(name).trim();
      if (!v) return;
      seenVar.add(name);
      vars.push(`${name}: ${v}`);
    };
    try {
      const readable = sh => (window.PLExport && window.PLExport.readable) ? window.PLExport.readable(sh) : (() => { try { return sh.cssRules; } catch (_) { return null; } })();
      const walkVars = rs => {
        for (const ru of rs || []) {
          if (vars.length >= 3) return;
          if (ru.cssRules && ru.type !== 1) { walkVars(ru.cssRules); continue; }
          if (ru.type !== 1 || !ru.style || !ru.selectorText) continue;
          let matches = false;
          try { matches = /(:root|\bhtml\b|\bbody\b)/i.test(ru.selectorText) || el.matches(ru.selectorText); } catch (_) {}
          if (!matches) continue;
          for (let i = 0; i < ru.style.length; i++) {
            const p = ru.style[i];
            if (p.startsWith('--') && !p.startsWith('--pl-')) addVar(p);
            if (vars.length >= 3) break;
          }
        }
      };
      for (const sh of [...(document.styleSheets || []), ...(document.adoptedStyleSheets || [])]) {
        try { if (!sh.disabled) walkVars(readable(sh)); } catch (_) {}
        if (vars.length >= 3) break;
      }
    } catch (_) {}
    if (!vars.length && el.style) {
      for (let i = 0; i < el.style.length; i++) addVar(el.style[i]);
    }
    const varText = vars.join(' · ');
    const mt = Math.round(parseFloat(cs.marginTop) || 0), mr = Math.round(parseFloat(cs.marginRight) || 0);
    const mb = Math.round(parseFloat(cs.marginBottom) || 0), ml = Math.round(parseFloat(cs.marginLeft) || 0);
    const bt = Math.round(parseFloat(cs.borderTopWidth) || 0), br = Math.round(parseFloat(cs.borderRightWidth) || 0);
    const bb = Math.round(parseFloat(cs.borderBottomWidth) || 0), bl = Math.round(parseFloat(cs.borderLeftWidth) || 0);
    const pt = Math.round(parseFloat(cs.paddingTop) || 0), pr = Math.round(parseFloat(cs.paddingRight) || 0);
    const pb = Math.round(parseFloat(cs.paddingBottom) || 0), pl = Math.round(parseFloat(cs.paddingLeft) || 0);
    const zc = v => v === 0 ? ' z' : '';
    let fontHeroHtml = '';
    let pinBmHtml = '';
    if (pinned) {
      const fInfo = U.resolveFontStack(el);
      const stackHtml = (fInfo.stack || []).map(it =>
        `<span class="${it.state === 'used' ? 'pl-used' : (it.state === 'missing' ? 'pl-missing' : '')}">${U.escHtml(it.name)}</span>`
      ).join(', ');
      fontHeroHtml = `
        <div class="pl-font-hero">
          <div class="pl-aa-tile" style="font-family:${U.escAttr(cs.fontFamily)};font-weight:${U.escAttr(cs.fontWeight)};font-style:${U.escAttr(cs.fontStyle)}">Aa</div>
          <div style="min-width:0;flex:1">
            <div style="font:700 13px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#f8fafc;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${U.escHtml(fInfo.family)}</div>
            <div style="font:500 10.5px/1.3 ui-monospace,Consolas,monospace;color:#94a3b8;margin-top:2px">${U.escHtml(cs.fontSize)} · ${U.escHtml(cs.fontWeight)} · ${U.escHtml(lh)}</div>
            <span class="pl-font-src">${U.escHtml(fInfo.source)}</span>
          </div>
        </div>
        ${stackHtml ? `<div class="pl-font-stack">${stackHtml}</div>` : ''}`;
      pinBmHtml = `
        <div class="pl-pin-bm" title="Margin / Border / Padding / Content">
          <span class="pl-pin-bm-v t${zc(mt)}">${mt}</span><span class="pl-pin-bm-v b${zc(mb)}">${mb}</span><span class="pl-pin-bm-v l${zc(ml)}">${ml}</span><span class="pl-pin-bm-v r${zc(mr)}">${mr}</span>
          <div class="pl-pin-bm-b">
            <span class="pl-pin-bm-v t${zc(bt)}">${bt}</span><span class="pl-pin-bm-v b${zc(bb)}">${bb}</span><span class="pl-pin-bm-v l${zc(bl)}">${bl}</span><span class="pl-pin-bm-v r${zc(br)}">${br}</span>
            <div class="pl-pin-bm-p">
              <span class="pl-pin-bm-v t${zc(pt)}">${pt}</span><span class="pl-pin-bm-v b${zc(pb)}">${pb}</span><span class="pl-pin-bm-v l${zc(pl)}">${pl}</span><span class="pl-pin-bm-v r${zc(pr)}">${pr}</span>
              <div class="pl-pin-bm-c">${Math.round(r.width)} × ${Math.round(r.height)}</div>
            </div>
          </div>
        </div>
        <div class="pl-pin-bm-cap">Margin · Border · Padding · Content</div>`;
    }
    return `
      <div class="pl-card-head${pinned ? ' pl-pin-head' : ''}">
        <span class="pl-card-sel">${U.escHtml(U.selectorOf(el))}</span>
        <span style="display:inline-flex;align-items:center;gap:6px">
          ${pinned ? '' : '<span class="pl-card-hint">Space to pin</span>'}
          <span class="pl-card-dim">${Math.round(r.width)}×${Math.round(r.height)}</span>
          ${pinned ? '<button class="pl-pin-close" title="Remove">×</button>' : ''}
        </span>
      </div>
      ${fontHeroHtml}
      ${pinBmHtml}
      <div class="pl-card-row"><span class="pl-card-k">Box Model</span><span class="pl-card-v">${Math.round(r.width)}×${Math.round(r.height)} · ${U.escHtml(cs.boxSizing)}</span></div>
      <div class="pl-card-row"><span class="pl-card-k">Display</span><span class="pl-card-v">${U.escHtml(cs.display)} · ${rad}px r · ${bw}px b${bcFmt ? ` <span class="pl-swatch" style="background:${U.escAttr(U.toHex(bc))}"></span>` : ''}</span></div>
      ${pinned ? '' : `<div class="pl-card-row"><span class="pl-card-k">Margin</span><span class="pl-card-v">${mt} ${mr} ${mb} ${ml}</span></div>
      <div class="pl-card-row"><span class="pl-card-k">Padding</span><span class="pl-card-v">${pt} ${pr} ${pb} ${pl}</span></div>
      <div class="pl-card-row"><span class="pl-card-k">Font</span><span class="pl-card-v" data-cp="${U.escAttr(`${font} ${cs.fontSize}/${cs.fontWeight}`)}">${U.escHtml(font)} ${cs.fontSize}/${cs.fontWeight}</span></div>`}
      <div class="pl-card-row"><span class="pl-card-k">Line / Align</span><span class="pl-card-v">${U.escHtml(lh)} / ${U.escHtml(cs.textAlign)}</span></div>
      <div class="pl-card-row"><span class="pl-card-k">Color</span><span class="pl-card-v${pinned ? ' pl-copyable' : ''}" data-cp="${U.escAttr(fg)}">${fg ? `<span class="pl-swatch" style="background:${U.escAttr(fgColor ? U.toHex(fgColor) : fg)}"></span>${U.escHtml(fg)}` : 'transparent'}</span></div>
      <div class="pl-card-row"><span class="pl-card-k">Bg</span><span class="pl-card-v${pinned ? ' pl-copyable' : ''}" data-cp="${U.escAttr(bgCopy)}">${bgDisplay}</span></div>
      ${ctr ? `<div class="pl-card-row"><span class="pl-card-k">Contrast</span><span class="pl-card-v ${ctr.cls}">${ctr.ratio.toFixed(2)}:1 (${ctr.label})</span></div>` : ''}
      ${varText ? `<div class="pl-card-row"><span class="pl-card-k">CSS vars</span><span class="pl-card-v${pinned ? ' pl-copyable' : ''}" data-cp="${U.escAttr(varText)}">${U.escHtml(varText)}</span></div>` : ''}
      ${pinned ? '<div class="pl-card-actions"><button data-card-figma="1">Copy for Figma</button></div>' : ''}
    `;
  }

  function positionFloatingPanel(x, y) {
    const pw = 256, ph = panel.offsetHeight || 140;
    const left = x + 18 + pw > window.innerWidth ? x - pw - 14 : x + 18;
    const top = y + 18 + ph > window.innerHeight ? y - ph - 14 : y + 18;
    panel.style.left = `${U.clamp(left, 8, window.innerWidth - pw - 8)}px`;
    panel.style.top = `${U.clamp(top, 8, window.innerHeight - ph - 8)}px`;
  }

  // ── Distance Measurement & Rulers ──────────────────────────────
  function drawRulers(cx, cy) {
    if (S.mode !== 'measure' || !S.active) { rulers.style.display = 'none'; return; }
    rulers.style.display = 'block';
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth - 18;
    const h = window.innerHeight - 18;
    rH.width = w * dpr; rH.height = 18 * dpr; rH.style.width = `${w}px`; rH.style.height = '18px';
    rV.width = 18 * dpr; rV.height = h * dpr; rV.style.width = '18px'; rV.style.height = `${h}px`;

    const ch = rH.getContext('2d');
    ch.scale(dpr, dpr);
    ch.fillStyle = '#0f1117'; ch.fillRect(0, 0, w, 18);
    ch.strokeStyle = 'rgba(255,255,255,0.28)'; ch.fillStyle = 'rgba(255,255,255,0.65)'; ch.font = '9px ui-monospace, monospace';
    for (let x = 0; x < w; x += 10) {
      const th = x % 100 === 0 ? 10 : x % 50 === 0 ? 6 : 4;
      ch.beginPath(); ch.moveTo(x + 0.5, 18); ch.lineTo(x + 0.5, 18 - th); ch.stroke();
      if (x % 100 === 0 && x > 0) ch.fillText(String(x), x + 2, 10);
    }
    ch.strokeStyle = '#3b82f6'; ch.lineWidth = 1.5;
    ch.beginPath(); ch.moveTo(cx - 18, 0); ch.lineTo(cx - 18, 18); ch.stroke();

    const cv = rV.getContext('2d');
    cv.scale(dpr, dpr);
    cv.fillStyle = '#0f1117'; cv.fillRect(0, 0, 18, h);
    cv.strokeStyle = 'rgba(255,255,255,0.28)'; cv.fillStyle = 'rgba(255,255,255,0.65)'; cv.font = '9px ui-monospace, monospace';
    for (let y = 0; y < h; y += 10) {
      const tw = y % 100 === 0 ? 10 : y % 50 === 0 ? 6 : 4;
      cv.beginPath(); cv.moveTo(18, y + 0.5); cv.lineTo(18 - tw, y + 0.5); cv.stroke();
      if (y % 100 === 0 && y > 0) {
        cv.save(); cv.translate(10, y + 2); cv.rotate(Math.PI / 2); cv.fillText(String(y), 0, 0); cv.restore();
      }
    }
    cv.strokeStyle = '#3b82f6'; cv.lineWidth = 1.5;
    cv.beginPath(); cv.moveTo(0, cy - 18); cv.lineTo(18, cy - 18); cv.stroke();
  }

  function rootFontPx() { return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16; }

  function renderDistances(ref, hov, isLocked = false) {
    distLines.innerHTML = '';
    if (!ref || !hov || ref === hov) { distOverlay.style.display = 'none'; return; }
    distOverlay.style.display = 'block';
    const a = ref.getBoundingClientRect();
    const b = hov.getBoundingClientRect();
    const rootPx = rootFontPx();
    const setBox = (n, r) => { n.style.left = `${r.left}px`; n.style.top = `${r.top}px`; n.style.width = `${r.width}px`; n.style.height = `${r.height}px`; };
    setBox(distRef, a);
    setBox(distHov, b);
    distRef.classList.toggle('pl-ref-locked', isLocked);

    const addExt = (x1, y1, x2, y2) => {
      const ex = mk('div', '', `pl-dist-ext ${Math.abs(y1 - y2) < 1 ? 'h' : 'v'}`);
      if (Math.abs(y1 - y2) < 1) {
        const w = Math.abs(x2 - x1); if (w < 2) return;
        ex.style.cssText = `left:${Math.min(x1, x2)}px;top:${y1}px;width:${w}px;`;
      } else {
        const h = Math.abs(y2 - y1); if (h < 2) return;
        ex.style.cssText = `left:${x1}px;top:${Math.min(y1, y2)}px;height:${h}px;`;
      }
      distLines.appendChild(ex);
    };

    const addSeg = (x1, y1, x2, y2, val, basePx = 0) => {
      if (val < 1) return;
      const line = mk('div', '', 'pl-dist-line');
      if (Math.abs(y1 - y2) < 1) {
        line.style.cssText = `left:${Math.min(x1,x2)}px;top:${y1}px;width:${Math.abs(x2-x1)}px;height:1px;`;
      } else {
        line.style.cssText = `left:${x1}px;top:${Math.min(y1,y2)}px;width:1px;height:${Math.abs(y2-y1)}px;`;
      }
      const lbl = mk('div', '', 'pl-dist-label');
      lbl.textContent = U.formatUnit(val, S.unit, rootPx, basePx || (Math.abs(y1 - y2) < 1 ? window.innerWidth : window.innerHeight));
      lbl.style.left = `${(x1 + x2) / 2}px`;
      lbl.style.top = `${(y1 + y2) / 2}px`;
      distLines.append(line, lbl);
    };

    const disjointX = a.right <= b.left || b.right <= a.left;
    const disjointY = a.bottom <= b.top || b.bottom <= a.top;
    if (disjointX) {
      const x1 = a.right <= b.left ? a.right : b.right;
      const x2 = a.right <= b.left ? b.left : a.left;
      const midY = disjointY ? (a.top + a.height / 2) : ((Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2);
      addSeg(x1, midY, x2, midY, x2 - x1, window.innerWidth);
      if (disjointY) {
        const nearB = a.bottom <= b.top ? b.top : b.bottom;
        addExt(x2, midY, x2, nearB);
      }
    }
    if (disjointY) {
      const y1 = a.bottom <= b.top ? a.bottom : b.bottom;
      const y2 = a.bottom <= b.top ? b.top : a.top;
      const midX = disjointX ? (a.left + a.width / 2) : ((Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2);
      addSeg(midX, y1, midX, y2, y2 - y1, window.innerHeight);
      if (disjointX) {
        const nearB = a.right <= b.left ? b.left : b.right;
        addExt(midX, y2, nearB, y2);
      }
    }
    if (!disjointX && !disjointY) {
      const outer = (a.width * a.height >= b.width * b.height) ? a : b;
      const inner = outer === a ? b : a;
      const mx = inner.left + inner.width / 2;
      const my = inner.top + inner.height / 2;
      addSeg(mx, outer.top, mx, inner.top, inner.top - outer.top, outer.height);
      addSeg(mx, inner.bottom, mx, outer.bottom, outer.bottom - inner.bottom, outer.height);
      addSeg(outer.left, my, inner.left, my, inner.left - outer.left, outer.width);
      addSeg(inner.right, my, outer.right, my, outer.right - inner.right, outer.width);
    }
  }

  function renderNeighbourDistances(el) {
    distLines.innerHTML = '';
    if (!el || U.isOwnUi(el)) { distOverlay.style.display = 'none'; return; }
    distOverlay.style.display = 'block';
    const r = el.getBoundingClientRect();
    const pr = (el.parentElement && el.parentElement !== document.documentElement) ? el.parentElement.getBoundingClientRect() : new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    const setBox = (n, rc) => { n.style.left = `${rc.left}px`; n.style.top = `${rc.top}px`; n.style.width = `${rc.width}px`; n.style.height = `${rc.height}px`; };
    setBox(distRef, r);
    setBox(distHov, pr);
    const rootPx = rootFontPx();
    const addSeg = (x1, y1, x2, y2, val, basePx) => {
      if (val < 1) return;
      const line = mk('div', '', 'pl-dist-line');
      if (Math.abs(y1 - y2) < 1) line.style.cssText = `left:${Math.min(x1,x2)}px;top:${y1}px;width:${Math.abs(x2-x1)}px;height:1.5px;`;
      else line.style.cssText = `left:${x1}px;top:${Math.min(y1,y2)}px;width:1.5px;height:${Math.abs(y2-y1)}px;`;
      const lbl = mk('div', '', 'pl-dist-label');
      lbl.textContent = U.formatUnit(val, S.unit, rootPx, basePx);
      lbl.style.left = `${(x1 + x2) / 2}px`; lbl.style.top = `${(y1 + y2) / 2}px`;
      distLines.append(line, lbl);
    };
    let best = { t: pr.top, b: pr.bottom, l: pr.left, r: pr.right };
    const sibs = el.parentElement ? [...el.parentElement.children] : [];
    for (const sib of sibs) {
      if (sib === el || U.isOwnUi(sib)) continue;
      const sr = sib.getBoundingClientRect();
      if (sr.width < 1 || sr.height < 1) continue;
      const ox = sr.left < r.right && sr.right > r.left;
      const oy = sr.top < r.bottom && sr.bottom > r.top;
      if (ox && sr.bottom <= r.top && sr.bottom > best.t) best.t = sr.bottom;
      if (ox && sr.top >= r.bottom && sr.top < best.b) best.b = sr.top;
      if (oy && sr.right <= r.left && sr.right > best.l) best.l = sr.right;
      if (oy && sr.left >= r.right && sr.left < best.r) best.r = sr.left;
    }
    const mx = r.left + r.width / 2, my = r.top + r.height / 2;
    addSeg(mx, best.t, mx, r.top, r.top - best.t, pr.height);
    addSeg(mx, r.bottom, mx, best.b, best.b - r.bottom, pr.height);
    addSeg(best.l, my, r.left, my, r.left - best.l, pr.width);
    addSeg(r.right, my, best.r, my, best.r - r.right, pr.width);
  }

  // ── Clean-Room QA Controls: Drag Dock, Viewport Chip, Sub-Strip, Guides, Ruler, Outlines, Contrast Pair, Help ──
  let hintTimer = null;
  function showHint(html, ms = 3600) {
    hintPill.innerHTML = html;
    const topDock = figmaBar.classList.contains('pl-top-dock');
    const barR = figmaBar.getBoundingClientRect();
    const stripH = measureStrip.style.display === 'flex' ? (measureStrip.offsetHeight + 8) : 0;
    hintPill.style.top = topDock ? `${Math.round(barR.bottom + stripH + 8)}px` : 'auto';
    hintPill.style.bottom = topDock ? 'auto' : `${Math.round(window.innerHeight - barR.top + stripH + 8)}px`;
    hintPill.style.display = 'inline-flex';
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => { hintPill.style.display = 'none'; }, ms);
  }

  function applyDockPos(pos) {
    if (!pos) {
      figmaBar.style.left = '';
      figmaBar.style.top = '';
      figmaBar.style.bottom = '';
      figmaBar.style.transform = '';
      figmaBar.classList.remove('pl-top-dock');
      positionMeasureStrip();
      return;
    }
    const w = figmaBar.offsetWidth || 472;
    const h = figmaBar.offsetHeight || 96;
    const x = U.clamp(Math.round(pos.x), 8, Math.max(8, window.innerWidth - w - 8));
    const y = U.clamp(Math.round(pos.y), 8, Math.max(8, window.innerHeight - h - 8));
    figmaBar.style.left = `${x}px`;
    figmaBar.style.top = `${y}px`;
    figmaBar.style.bottom = 'auto';
    figmaBar.style.transform = 'none';
    figmaBar.classList.toggle('pl-top-dock', y < window.innerHeight * 0.35);
    positionMeasureStrip();
  }

  function positionPopToDock(popEl, leftPx, widthHint = 220) {
    const barR = figmaBar.getBoundingClientRect();
    const topDock = figmaBar.classList.contains('pl-top-dock');
    popEl.style.left = `${U.clamp(Math.round(leftPx), 10, Math.max(10, window.innerWidth - widthHint - 10))}px`;
    if (topDock) {
      popEl.style.top = `${Math.round(barR.bottom + 8)}px`;
      popEl.style.bottom = 'auto';
    } else {
      popEl.style.bottom = `${Math.round(window.innerHeight - barR.top + 8)}px`;
      popEl.style.top = 'auto';
    }
  }

  function positionMeasureStrip() {
    if (measureStrip.style.display !== 'flex') return;
    const barR = figmaBar.getBoundingClientRect();
    const topDock = figmaBar.classList.contains('pl-top-dock');
    const centerX = barR.left + barR.width / 2;
    const sw = measureStrip.offsetWidth || 460;
    measureStrip.style.left = `${U.clamp(Math.round(centerX), Math.round(sw / 2) + 8, Math.max(Math.round(sw / 2) + 8, window.innerWidth - Math.round(sw / 2) - 8))}px`;
    if (topDock) {
      measureStrip.style.top = `${Math.round(barR.bottom + 8)}px`;
      measureStrip.style.bottom = 'auto';
    } else {
      measureStrip.style.bottom = `${Math.round(window.innerHeight - barR.top + 8)}px`;
      measureStrip.style.top = 'auto';
    }
  }

  function syncMeasureStrip() {
    const show = S.active && S.mode === 'measure' && figmaBar.style.display === 'flex';
    measureStrip.style.display = show ? 'flex' : 'none';
    if (!show) return;
    measureStrip.querySelectorAll('[data-unit]').forEach(b => b.classList.toggle('pl-active', b.dataset.unit === S.unit));
    measureStrip.querySelector('[data-mact="nbr"]')?.classList.toggle('pl-active', S.nbrLock);
    measureStrip.querySelector('[data-mact="snap"]')?.classList.toggle('pl-active', S.snapOn);
    const clr = measureStrip.querySelector('#pl-ms-clear');
    if (clr) { clr.style.display = S.guides.length ? 'inline-flex' : 'none'; clr.textContent = `Clear (${S.guides.length})`; }
    positionMeasureStrip();
  }

  function cycleUnit() {
    const order = ['px', 'rem', '%'];
    S.unit = order[(order.indexOf(S.unit) + 1) % order.length];
    try { chrome.storage.local.set({ pl_unit: S.unit }); } catch (_) {}
    syncMeasureStrip();
    renderGuides();
    if (S.mode === 'measure' && S.nbrLock && (S.refEl || S.curEl)) renderNeighbourDistances(S.refEl || S.curEl);
    else if (S.mode === 'measure' && S.refEl && S.curEl) renderDistances(S.refEl, S.curEl);
    showToast(`Units: ${S.unit}`);
  }

  const VP_PRESET_GROUPS = [
    ['Phone', [['iPhone 15', 390, 844], ['iPhone SE', 375, 667], ['Pixel 9', 412, 915]]],
    ['Tablet', [['iPad mini', 768, 1024], ['iPad Air', 820, 1180], ['iPad Pro 13"', 1024, 1366]]],
    ['Desktop', [['Full HD (Default)', 1920, 1080], ['Laptop 1440', 1440, 900], ['Laptop 1366', 1366, 768]]],
    ['Tailwind Breakpoints', [['sm', 640, 800], ['md', 768, 1024], ['lg', 1024, 768], ['xl', 1280, 800], ['2xl', 1536, 864]]]
  ];

  function syncVpChip() {
    const chip = figmaBar.querySelector('#pl-vp-chip');
    if (chip) chip.textContent = `${window.innerWidth} × ${window.innerHeight}`;
  }

  function openVpPop(anchor) {
    const show = vpPop.style.display !== 'flex';
    closeFigPopovers();
    colorMenu.style.display = 'none';
    lgPop.style.display = 'none';
    if (!show) { vpPop.style.display = 'none'; anchor.setAttribute('aria-expanded', 'false'); return; }
    vpPop.innerHTML = VP_PRESET_GROUPS.map(([grp, items]) =>
      `<div class="pl-vp-grp">${grp}</div>` +
      items.map(([name, w, h]) => `<button type="button" data-vp="${w}x${h}"><span>${U.escHtml(name)}</span><span class="pl-vp-d">${w}×${h}</span></button>`).join('')
    ).join('');
    vpPop.querySelectorAll('[data-vp]').forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      const [w, h] = b.dataset.vp.split('x').map(Number);
      vpPop.style.display = 'none';
      anchor.setAttribute('aria-expanded', 'false');
      if (S.respDevices) {
        if (!S.respDevices.some(d => d.width === w && d.height === h)) S.respDevices.push({ name: `${w}×${h}`, width: w, height: h });
      }
      openResponsive();
      showToast(`Opened Responsive Mode with ${w}×${h}`);
    }));
    const r = anchor.getBoundingClientRect();
    positionPopToDock(vpPop, r.left - 40, 246);
    vpPop.style.display = 'flex';
    anchor.setAttribute('aria-expanded', 'true');
  }

  // Dock grip drag + double-click reset
  const dockGrip = figmaBar.querySelector('#pl-dock-grip');
  dockGrip?.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    closeFigPopovers(); vpPop.style.display = 'none'; colorMenu.style.display = 'none'; lgPop.style.display = 'none';
    const br = figmaBar.getBoundingClientRect();
    const ox = e.clientX - br.left;
    const oy = e.clientY - br.top;
    const move = ev => {
      S.dockPos = { x: ev.clientX - ox, y: ev.clientY - oy };
      applyDockPos(S.dockPos);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      if (S.dockPos) { try { chrome.storage.local.set({ pl_dock_pos: S.dockPos }); } catch (_) {} }
      syncProgressOffset();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
  dockGrip?.addEventListener('dblclick', e => {
    e.stopPropagation();
    S.dockPos = null;
    try { chrome.storage.local.remove('pl_dock_pos'); } catch (_) {}
    applyDockPos(null);
    syncProgressOffset();
    showToast('Dock reset to bottom-center');
  });
  figmaBar.querySelector('#pl-vp-chip')?.addEventListener('click', e => {
    e.stopPropagation();
    openVpPop(e.currentTarget);
  });

  // Measure sub-strip actions
  measureStrip.addEventListener('click', e => {
    e.stopPropagation();
    const ub = e.target.closest('[data-unit]');
    if (ub) {
      S.unit = ub.dataset.unit;
      try { chrome.storage.local.set({ pl_unit: S.unit }); } catch (_) {}
      syncMeasureStrip(); renderGuides();
      if (S.nbrLock && (S.refEl || S.curEl)) renderNeighbourDistances(S.refEl || S.curEl);
      else if (S.refEl && S.curEl) renderDistances(S.refEl, S.curEl);
      return;
    }
    const mb = e.target.closest('[data-mact]');
    if (!mb) return;
    const a = mb.dataset.mact;
    if (a === 'inspect') {
      const target = S.refEl || S.curEl;
      if (!target) { showToast('Hover or click an element first'); return; }
      const prev = S.curEl; S.curEl = target; pinCurrent(); S.curEl = prev;
    } else if (a === 'nbr') {
      S.nbrLock = !S.nbrLock;
      if (S.nbrLock && (S.refEl || S.curEl)) renderNeighbourDistances(S.refEl || S.curEl);
      else distOverlay.style.display = 'none';
      syncMeasureStrip();
    } else if (a === 'vguide') addGuide('v', Math.round(window.innerWidth / 2));
    else if (a === 'hguide') addGuide('h', Math.round(window.innerHeight / 2));
    else if (a === 'snap') { S.snapOn = !S.snapOn; syncMeasureStrip(); showToast(S.snapOn ? 'Edge snap on' : 'Edge snap off'); }
    else if (a === 'clear') { clearGuides(); }
  });

  // Element Outlines (Shift+O)
  let outlineStyleHandle = null;
  function setOutlines(on) {
    S.outlineOn = Boolean(on);
    if (outlineStyleHandle) { outlineStyleHandle.remove(); outlineStyleHandle = null; }
    if (S.outlineOn) {
      outlineStyleHandle = adoptDocStyle(document, `
        body *:not(#pl-figma-bar,#pl-figma-bar *,#pl-sidepanel,#pl-sidepanel *,#pl-measure-strip,#pl-measure-strip *,#pl-guide-layer,#pl-guide-layer *,#pl-panel,#pl-panel *,.pl-pinned-card,.pl-pinned-card *,#pl-help-modal,#pl-help-modal *,#pl-vp-pop,#pl-vp-pop *,#pl-contrast-bar,#pl-contrast-bar *) { outline: 1px solid rgba(59,130,246,0.34) !important; outline-offset: -1px !important; }
        body :is(h1,h2,h3,h4,h5,h6,p,span,a,li,label,small,strong,em):not(#pl-figma-bar *,#pl-sidepanel *,.pl-pinned-card *) { outline-color: rgba(236,72,153,0.52) !important; }
        body :is(img,svg,video,picture,canvas,iframe):not(#pl-figma-bar *,#pl-sidepanel *,.pl-pinned-card *) { outline-color: rgba(16,185,129,0.68) !important; }
        body :is(button,input,select,textarea,form):not(#pl-figma-bar *,#pl-sidepanel *,.pl-pinned-card *) { outline: 1.5px solid rgba(245,158,11,0.88) !important; outline-offset: 1px !important; }
      `);
    }
    syncToolbar();
  }

  // Draggable Guides & Edge Snap
  let nextGuideId = 1;
  function collectSnapEdges(axis) {
    const edges = axis === 'v' ? [0, Math.round(window.innerWidth / 2), window.innerWidth] : [0, Math.round(window.innerHeight / 2), window.innerHeight];
    if (!S.snapOn) return edges;
    const els = document.body.querySelectorAll('header,nav,main,section,article,aside,footer,h1,h2,h3,button,img,div,a');
    let count = 0;
    for (const el of els) {
      if (count > 220 || U.isOwnUi(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12 || r.bottom < 0 || r.top > window.innerHeight) continue;
      count++;
      if (axis === 'v') edges.push(Math.round(r.left), Math.round(r.right));
      else edges.push(Math.round(r.top), Math.round(r.bottom));
    }
    return edges;
  }

  function snapValue(val, edges, threshold = 6) {
    if (!S.snapOn) return val;
    let best = val, bestD = threshold + 0.01;
    for (const e of edges) {
      const d = Math.abs(e - val);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  function addGuide(axis, pos) {
    const g = { id: nextGuideId++, axis, pos: Math.round(pos) };
    S.guides.push(g);
    S.focusedGuide = g.id;
    renderGuides();
    syncMeasureStrip();
    showHint(`<kbd>Arrow</kbd> nudge 1px · <kbd>Shift</kbd> 10px · <kbd>Del</kbd> remove`, 2800);
  }

  function clearGuides() {
    S.guides = [];
    S.focusedGuide = null;
    renderGuides();
    syncMeasureStrip();
  }

  function renderGuides() {
    guideLayer.innerHTML = '';
    if (!S.active || !S.guides.length) return;
    const rootPx = rootFontPx();
    for (const g of S.guides) {
      const el = mk('div', '', `pl-guide ${g.axis}${S.focusedGuide === g.id ? ' pl-focus' : ''}`);
      el.dataset.gid = String(g.id);
      if (g.axis === 'v') el.style.left = `${g.pos}px`;
      else el.style.top = `${g.pos}px`;
      const lbl = mk('div', '', 'pl-guide-lbl');
      lbl.textContent = U.formatUnit(g.pos, S.unit, rootPx, g.axis === 'v' ? window.innerWidth : window.innerHeight);
      el.appendChild(lbl);
      el.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        S.focusedGuide = g.id;
        const edges = collectSnapEdges(g.axis);
        const move = ev => {
          const raw = g.axis === 'v' ? ev.clientX : ev.clientY;
          const max = g.axis === 'v' ? window.innerWidth : window.innerHeight;
          g.pos = U.clamp(snapValue(raw, edges), 0, max);
          renderGuides();
        };
        const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
        renderGuides();
      });
      guideLayer.appendChild(el);
    }
    // Live gap lines between adjacent same-axis guides
    for (const axis of ['v', 'h']) {
      const sorted = S.guides.filter(g => g.axis === axis).sort((a, b) => a.pos - b.pos);
      for (let i = 0; i < sorted.length - 1; i++) {
        const p1 = sorted[i].pos, p2 = sorted[i + 1].pos, gap = p2 - p1;
        if (gap < 8) continue;
        const gl = mk('div', '', 'pl-guide-gap-line');
        const lb = mk('div', '', 'pl-guide-gap-lbl');
        const mid = (p1 + p2) / 2;
        if (axis === 'v') {
          const y = Math.round(window.innerHeight * 0.42);
          gl.style.cssText = `left:${p1}px;top:${y}px;width:${gap}px;height:1px;`;
          lb.style.cssText = `left:${mid}px;top:${y}px;`;
        } else {
          const x = Math.round(window.innerWidth * 0.42);
          gl.style.cssText = `left:${x}px;top:${p1}px;width:1px;height:${gap}px;`;
          lb.style.cssText = `left:${x}px;top:${mid}px;`;
        }
        lb.textContent = U.formatUnit(gap, S.unit, rootPx, axis === 'v' ? window.innerWidth : window.innerHeight);
        guideLayer.append(gl, lb);
      }
    }
  }

  // Drag-to-draw snapping ruler box
  let rulerDrag = null;
  function startDragRuler(e) {
    if (e.button !== 0 || S.mode !== 'measure' || S.paused || U.isOwnUi(e.target) || S.respOpen) return;
    const xEdges = collectSnapEdges('v'), yEdges = collectSnapEdges('h');
    const sx = snapValue(e.clientX, xEdges), sy = snapValue(e.clientY, yEdges);
    rulerDrag = { sx, sy, moved: false };
    const move = ev => {
      if (!rulerDrag) return;
      const dx = Math.abs(ev.clientX - sx), dy = Math.abs(ev.clientY - sy);
      if (dx < 10 && dy < 10 && !rulerDrag.moved) return;
      rulerDrag.moved = true;
      const ex = snapValue(ev.clientX, xEdges), ey = snapValue(ev.clientY, yEdges);
      const l = Math.min(sx, ex), t = Math.min(sy, ey), w = Math.abs(ex - sx), h = Math.abs(ey - sy);
      dragRuler.style.display = 'block';
      dragRuler.style.left = `${l}px`; dragRuler.style.top = `${t}px`;
      dragRuler.style.width = `${w}px`; dragRuler.style.height = `${h}px`;
      const rp = rootFontPx();
      dragRulerLbl.textContent = `${U.formatUnit(w, S.unit, rp, window.innerWidth)} × ${U.formatUnit(h, S.unit, rp, window.innerHeight)}`;
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      if (rulerDrag && rulerDrag.moved) {
        dragRuler._justDragged = true;
        setTimeout(() => { dragRuler._justDragged = false; }, 120);
      }
      rulerDrag = null;
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }

  // 2-Color Contrast Pair Picker
  function renderContrastBar(c1, c2, stepMsg) {
    contrastBar.style.display = 'flex';
    const ratio = c1 && c2 ? U.contrastRatio(c1, c2) : null;
    const badge = ratio ? U.wcagBadge(ratio) : null;
    const h1 = c1 ? U.toHex(c1) : null, h2 = c2 ? U.toHex(c2) : null;
    contrastBar.innerHTML = `
      <span class="pl-cb-sw" style="background:${h1 || 'transparent'}"></span>
      <span style="font:600 11px ui-monospace,monospace">${h1 || '—'}</span>
      <span style="color:#64748b">vs</span>
      <span class="pl-cb-sw" style="background:${h2 || 'transparent'}"></span>
      <span style="font:600 11px ui-monospace,monospace">${h2 || '—'}</span>
      ${ratio ? `<strong style="color:#f8fafc">${ratio.toFixed(2)}:1</strong><span class="${badge.cls}" style="font-size:11px">${badge.label}</span>` : `<span style="color:#94a3b8;font-size:11px">${U.escHtml(stepMsg || 'Pick colors')}</span>`}
      <button type="button" id="pl-cb-repick">Pick</button>
      ${ratio ? `<button type="button" id="pl-cb-copy">Copy</button>` : ''}
      <button type="button" id="pl-cb-close">✕</button>
    `;
    contrastBar.querySelector('#pl-cb-close')?.addEventListener('click', () => { contrastBar.style.display = 'none'; S.contrastPick = null; });
    contrastBar.querySelector('#pl-cb-repick')?.addEventListener('click', openContrastPair);
    contrastBar.querySelector('#pl-cb-copy')?.addEventListener('click', () => {
      const txt = `${h1} on ${h2}: ${ratio.toFixed(2)}:1 (${badge.label})`;
      U.copyText(txt); showToast(`Copied ${txt}`);
    });
  }

  async function openContrastPair() {
    S.contrastPick = { step: 1, c1: null, c2: null };
    if (window.EyeDropper) {
      try {
        renderContrastBar(null, null, 'Pick foreground color…');
        const r1 = await new EyeDropper().open();
        const c1 = U.parseColor(r1.sRGBHex);
        renderContrastBar(c1, null, 'Now pick background color…');
        const r2 = await new EyeDropper().open();
        const c2 = U.parseColor(r2.sRGBHex);
        S.contrastPick = null;
        renderContrastBar(c1, c2);
        return;
      } catch (_) {
        S.contrastPick = null;
        contrastBar.style.display = 'none';
        return;
      }
    }
    renderContrastBar(null, null, 'Click element 1 (foreground)…');
  }

  // Shortcuts Help Modal (?)
  function openHelpModal(force) {
    const show = typeof force === 'boolean' ? force : helpModal.style.display !== 'flex';
    if (!show) { helpModal.style.display = 'none'; syncToolbar(); return; }
    const sec = (title, rows) => `<div class="pl-help-sec">${title}</div>${rows.map(([k, l]) => `<div class="pl-help-row"><span>${l}</span><kbd>${k}</kbd></div>`).join('')}`;
    helpModal.innerHTML = `<div class="pl-help-card" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <strong style="font-size:15px">PixelLens Shortcuts</strong>
        <button class="pl-btn" id="pl-help-close" type="button">✕</button>
      </div>
      <div class="pl-help-grid">
        <div>
          ${sec('Core Tools', [['1', 'Inspector mode'], ['M', 'Measure mode + ruler'], ['G / ⇧G', 'Toggle grid / Grid settings'], ['C / ⇧C', 'Eyedropper / Image palette'], ['F / ⇧F', 'Select element / Copy page'], ['R', 'Responsive mode'], ['O', 'Side panel (DESIGN.md)'], ['⇧O', 'Color-coded element outlines']])}
          ${sec('Dock & Session', [['H', 'Hide / show dock'], ['P', 'Pause / resume'], ['?', 'Toggle shortcuts modal'], ['Esc', 'Close top layer / quit']])}
        </div>
        <div>
          ${sec('Measure & Guides', [['U', 'Cycle units (px / rem / %)'], ['N', 'Toggle Neighbours spacing'], ['Alt (hold)', 'Parent spacing in Measure'], ['V', 'Add vertical guide'], ['⇧H', 'Add horizontal guide'], ['S', 'Toggle guide & ruler snap'], ['Arrows / ⇧', 'Nudge focused guide 1 / 10px'], ['Del / Bksp', 'Delete focused guide']])}
          ${sec('Inspect', [['Space', 'Pin card (Aa + box model)'], ['↑ / ↓', 'Parent / child element']])}
        </div>
      </div>
    </div>`;
    helpModal.style.display = 'flex';
    helpModal.querySelector('#pl-help-close')?.addEventListener('click', () => openHelpModal(false));
    syncToolbar();
  }
  helpModal.addEventListener('click', e => { if (e.target === helpModal) openHelpModal(false); });

  // ── Accessibility Audit & Color-Blindness Simulation ─────────
  const A11Y_CATS = {
    contrast: 'Contrast', alt: 'Alt text', headings: 'Headings', forms: 'Form labels',
    controls: 'Controls', touch: 'Touch targets', landmarks: 'Landmarks & ARIA'
  };
  const CB_FILTERS = {
    protanopia: '0.567 0.433 0 0 0  0.558 0.442 0 0 0  0 0.242 0.758 0 0  0 0 0 1 0',
    deuteranopia: '0.625 0.375 0 0 0  0.700 0.300 0 0 0  0 0.300 0.700 0 0  0 0 0 1 0',
    tritanopia: '0.950 0.050 0 0 0  0 0.433 0.567 0 0  0 0.475 0.525 0 0  0 0 0 1 0',
    achromatopsia: '0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0.299 0.587 0.114 0 0  0 0 0 1 0'
  };

  function clearColorBlind() {
    if (document.body) document.body.style.filter = S._cbPrevFilter || '';
    document.getElementById('pl-cb-svg')?.remove();
    S.cbMode = null;
    delete S._cbPrevFilter;
  }

  function applyColorBlindness(mode) {
    if (!mode || mode === 'normal' || !CB_FILTERS[mode]) { clearColorBlind(); return; }
    if (!S.cbMode) S._cbPrevFilter = document.body ? document.body.style.filter : '';
    let svg = document.getElementById('pl-cb-svg');
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'pl-cb-svg';
      svg.setAttribute('aria-hidden', 'true');
      svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
      svg.innerHTML = `<defs>${Object.entries(CB_FILTERS).map(([k, matrix]) => `<filter id="pl-cb-${k}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${matrix}"/></filter>`).join('')}</defs>`;
      document.documentElement.appendChild(svg);
    }
    S.cbMode = mode;
    document.body.style.setProperty('filter', `url(#pl-cb-${mode})`, 'important');
  }

  function a11yVisible(el) {
    if (!el || !el.isConnected || U.isOwnUi(el)) return false;
    if (el.matches('script,style,template,noscript,meta,link,head,title')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    if (el.checkVisibility && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) === false) return false;
    return el.getClientRects().length > 0;
  }

  function a11yAccessibleName(el) {
    const bits = [];
    const add = v => { const s = String(v || '').replace(/\s+/g, ' ').trim(); if (s) bits.push(s); };
    if (el.getAttribute) {
      add(el.getAttribute('aria-label'));
      const lb = el.getAttribute('aria-labelledby');
      if (lb) for (const id of lb.split(/\s+/)) add(document.getElementById(id)?.textContent);
      if (el.getAttribute('title')) add(el.getAttribute('title'));
    }
    if (el.tagName === 'IMG') add(el.getAttribute('alt'));
    if (el.labels && el.labels.length) for (const label of el.labels) add(label.textContent);
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes((el.type || '').toLowerCase())) add(el.value);
    if (['BUTTON', 'A', 'SUMMARY'].includes(el.tagName) || el.isContentEditable) add(el.innerText || el.textContent);
    el.querySelectorAll?.('img[alt]')?.forEach(img => add(img.getAttribute('alt')));
    el.querySelectorAll?.('svg title')?.forEach(t => add(t.textContent));
    return bits.join(' ').replace(/\s+/g, ' ').trim();
  }

  function a11yFocusable() {
    const sel = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"], audio[controls], video[controls]';
    const nodes = [...document.querySelectorAll(sel)].filter(el =>
      !U.isOwnUi(el) && !el.disabled && el.tabIndex >= 0 && a11yVisible(el) && !el.closest('[aria-hidden="true"]')
    );
    const order = new Map(nodes.map((n, i) => [n, i]));
    return nodes.sort((a, b) => {
      const pa = a.tabIndex > 0 ? a.tabIndex : Infinity;
      const pb = b.tabIndex > 0 ? b.tabIndex : Infinity;
      if (pa !== pb) return pa - pb;
      return order.get(a) - order.get(b);
    });
  }

  function scanA11yPage() {
    const findings = [];
    const add = (category, severity, rule, message, el, detail = '') => {
      if (findings.length >= 420) return;
      const text = el ? (el.getAttribute?.('aria-label') || el.getAttribute?.('alt') || el.textContent || el.tagName || '').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
      findings.push({ category, severity, rule, message, selector: el ? U.selectorOf(el) : '', text, detail, el: el || null });
    };

    // 1. Contrast
    const contrastResults = [];
    const limit = 5000;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode: el => U.isOwnUi(el) || el.matches('script,style,template,noscript,select,svg')
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    let el, visited = 0;
    while (visited < limit && (el = walker.nextNode())) {
      visited++;
      const text = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.nodeValue).join(' ').trim();
      if (!text || !el.getClientRects().length || el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) continue;
      const css = getComputedStyle(el);
      if (css.visibility !== 'visible' || Number(css.opacity) === 0) continue;
      contrastResults.push({ el, text: text.replace(/\s+/g, ' ').slice(0, 90), contrast: U.textContrast(el) });
    }
    const contrastFails = contrastResults.filter(r => r.contrast?.label === 'Fail');
    const contrastUnknown = contrastResults.filter(r => !r.contrast).length;
    for (const r of contrastFails.slice(0, 80)) {
      const need = r.contrast.isLarge ? '3:1' : '4.5:1';
      add('contrast', 'error', 'contrast-aa', `Text contrast ${r.contrast.ratio.toFixed(2)}:1 fails AA (needs ${need})`, r.el, r.text);
    }

    // 2. Alt text
    for (const img of [...document.querySelectorAll('img, input[type="image"], area[href], [role="img"]')].slice(0, 2000)) {
      if (!a11yVisible(img)) continue;
      if (img.tagName === 'IMG') {
        if (!img.hasAttribute('alt')) add('alt', 'error', 'alt-missing', 'Image is missing an alt attribute', img, img.currentSrc || img.src || '');
        else {
          const alt = img.getAttribute('alt').trim();
          if (alt && (/\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(alt) || /^(image|photo|picture|img|screenshot)[-_ ]?\d*$/i.test(alt) || /^(img|dsc|pxl)[-_ ]?\d+\.?/i.test(alt))) {
            add('alt', 'warning', 'alt-generic', `Image alt text looks like a filename or placeholder (“${alt.slice(0, 40)}”)`, img, alt);
          }
        }
      } else if (!a11yAccessibleName(img)) {
        add('alt', 'error', 'alt-goal', 'Graphic has no accessible name', img, img.getAttribute('src') || '');
      }
    }
    [...document.querySelectorAll('svg')].slice(0, 1000).forEach(svg => {
      if (U.isOwnUi(svg) || !a11yVisible(svg)) return;
      const hidden = svg.getAttribute('aria-hidden') === 'true' || svg.closest('[aria-hidden="true"]');
      const named = svg.getAttribute('aria-label') || svg.querySelector('title') || svg.getAttribute('role') === 'presentation' || svg.getAttribute('focusable') === 'false';
      if (!hidden && !named && svg.querySelector('circle,path,rect')) {
        add('alt', 'warning', 'svg-unnamed', 'Visible SVG icon has no title, aria-label, or aria-hidden', svg, (svg.getAttribute('class') || '').slice(0, 60));
      }
    });

    // 3. Headings
    const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')].slice(0, 2000).filter(a11yVisible);
    const h1s = headings.filter(h => h.tagName === 'H1' || (h.getAttribute('role') === 'heading' && h.getAttribute('aria-level') === '1'));
    if (!headings.length) add('headings', 'warning', 'heading-none', 'Page has no headings', null, 'Add a logical heading outline');
    if (headings.length && !h1s.length) add('headings', 'warning', 'heading-no-h1', 'Page is missing an H1 heading', null, 'Use exactly one primary heading');
    if (h1s.length > 1) h1s.slice(1).forEach(h => add('headings', 'warning', 'heading-multi-h1', `Multiple H1 headings found (${h1s.length})`, h, h.textContent.trim().slice(0, 60)));
    let prevLevel = 0;
    headings.forEach(h => {
      let level = /^H[1-6]$/.test(h.tagName) ? Number(h.tagName[1]) : U.clamp(Number(h.getAttribute('aria-level')) || 2, 1, 6);
      const txt = (h.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt) add('headings', 'warning', 'heading-empty', `Empty heading (h${level})`, h, '');
      if (prevLevel && level > prevLevel + 1) add('headings', 'warning', 'heading-skip', `Heading level jumps from h${prevLevel} to h${level}`, h, txt.slice(0, 60));
      prevLevel = level;
    });

    // 4. Form labels
    const fields = [...document.querySelectorAll('input, select, textarea')].slice(0, 2000).filter(el => {
      if (!a11yVisible(el) || el.disabled) return false;
      const t = (el.getAttribute('type') || '').toLowerCase();
      return !['hidden', 'button', 'submit', 'reset', 'image'].includes(t);
    });
    for (const field of fields) {
      if (!a11yAccessibleName(field)) add('forms', 'error', 'label-missing', 'Form field has no accessible label', field, field.getAttribute('placeholder') || field.getAttribute('name') || field.id || '');
    }

    // 5. Interactive controls
    const controls = [...document.querySelectorAll('button, a[href], [role="button"], [role="link"], summary')].slice(0, 2000).filter(el => a11yVisible(el) && !el.disabled);
    for (const c of controls) {
      if (!a11yAccessibleName(c)) add('controls', 'error', 'control-unnamed', `${c.tagName === 'A' ? 'Link' : c.tagName === 'BUTTON' ? 'Button' : 'Interactive control'} has no accessible name`, c, c.getAttribute('href') || '');
    }

    // 6. Touch targets
    const interactives = [...document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])')].slice(0, 3000).filter(el => a11yVisible(el) && !el.disabled && !el.closest('[aria-hidden="true"]'));
    for (const it of interactives) {
      const r = it.getBoundingClientRect();
      if (r.width < 44 || r.height < 44) {
        add('touch', 'warning', 'touch-target', `Touch target is ${Math.round(r.width)}×${Math.round(r.height)}px (min 44×44px)`, it, `${Math.round(r.width)}×${Math.round(r.height)}px`);
      }
    }

    // 7. Landmarks & ARIA basics
    if (!document.querySelector('main, [role="main"]')) add('landmarks', 'warning', 'landmark-main', 'Page has no main landmark', null, 'Add <main> or role="main" around the primary content');
    const positiveTab = [...document.querySelectorAll('[tabindex]')].filter(el => Number(el.getAttribute('tabindex')) > 0 && a11yVisible(el) && !U.isOwnUi(el));
    positiveTab.slice(0, 20).forEach(el => add('landmarks', 'warning', 'tabindex-positive', `Positive tabindex (${el.getAttribute('tabindex')}) overrides natural tab order`, el, U.selectorOf(el)));
    const hiddenFocus = [...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')].slice(0, 2000).filter(el => a11yVisible(el) && !U.isOwnUi(el) && !el.disabled && el.tabIndex >= 0 && el.closest('[aria-hidden="true"]'));
    hiddenFocus.slice(0, 20).forEach(el => add('landmarks', 'warning', 'aria-hidden-focus', 'Focusable element is inside aria-hidden="true"', el, U.selectorOf(el)));
    const focusables = a11yFocusable();

    const counts = { error: 0, warning: 0, info: 0 };
    const byCategory = {};
    for (const f of findings) {
      counts[f.severity] = (counts[f.severity] || 0) + 1;
      const c = byCategory[f.category] || (byCategory[f.category] = { errors: 0, warnings: 0, issues: 0 });
      c.issues++;
      if (f.severity === 'error') c.errors++; else if (f.severity === 'warning') c.warnings++;
    }
    let penalty = 0;
    for (const f of findings) penalty += f.severity === 'error' ? 6 : f.severity === 'warning' ? 2 : 0;
    const score = Math.max(0, Math.round(100 - Math.min(100, penalty)));
    return {
      url: location.href, title: document.title || location.hostname, viewport: window.innerWidth, scheme: (() => {
        const bg = U.parseColor(getComputedStyle(document.body).backgroundColor);
        return bg && U.luminance(bg) < 0.2 ? 'dark' : 'light';
      })(),
      score, counts, byCategory, findings,
      contrast: { total: contrastResults.length, failed: contrastFails.length, passed: contrastResults.length - contrastFails.length - contrastUnknown, review: contrastUnknown },
      tabOrder: focusables.map((el, i) => ({ index: i + 1, el, selector: U.selectorOf(el), label: a11yAccessibleName(el).slice(0, 60) })),
      generatedAt: new Date().toISOString()
    };
  }

  function serializeA11yReport(report) {
    return {
      url: report.url, title: report.title, viewport: report.viewport, scheme: report.scheme,
      score: report.score, counts: report.counts, contrast: report.contrast,
      categories: Object.fromEntries(Object.entries(report.byCategory).map(([k, v]) => [A11Y_CATS[k] || k, v])),
      findings: report.findings.map(f => ({ category: A11Y_CATS[f.category] || f.category, severity: f.severity, rule: f.rule, message: f.message, selector: f.selector, text: f.text, detail: f.detail })),
      generatedAt: report.generatedAt
    };
  }

  function a11yReportMarkdown(report) {
    const data = serializeA11yReport(report);
    const lines = [
      `# Accessibility Audit — ${data.title}`,
      '',
      `- **URL:** ${data.url}`,
      `- **Viewport:** ${data.viewport}px (${data.scheme})`,
      `- **Score:** ${data.score}/100`,
      `- **Summary:** ${data.counts.error || 0} errors · ${data.counts.warning || 0} warnings · ${data.counts.info || 0} info`,
      `- **Contrast:** ${data.contrast.failed} below AA · ${data.contrast.passed} pass · ${data.contrast.review} need review`,
      `- **Generated:** ${data.generatedAt}`,
      '',
      '## Findings',
      ...(data.findings.length ? data.findings.map(f => `- **[${f.severity.toUpperCase()}] ${f.category}: ${f.message}**\n  - Rule: \`${f.rule}\`\n  - Selector: \`${f.selector || 'n/a'}\`${f.detail ? `\n  - Detail: ${f.detail}` : ''}`) : ['- No automated issues found.']),
      '',
      '> Automated local checks only — manual keyboard, screen-reader, and real-device testing are still recommended.'
    ];
    return lines.join('\n') + '\n';
  }

  function a11yReportHtml(report) {
    const data = serializeA11yReport(report);
    const esc = U.escHtml;
    const chips = Object.entries(data.categories).map(([name, c]) => `<span class="chip ${c.errors ? 'err' : c.warnings ? 'warn' : 'ok'}">${esc(name)}: ${c.errors} errors · ${c.warnings} warnings</span>`).join('');
    const rows = data.findings.map(f => `<tr><td><span class="sev ${esc(f.severity)}">${esc(f.severity)}</span></td><td>${esc(f.category)}</td><td>${esc(f.message)}${f.detail ? `<br><small>${esc(f.detail)}</small>` : ''}</td><td><code>${esc(f.selector)}</code></td></tr>`).join('');
    return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Accessibility Audit — ${esc(data.title)}</title><style>body{font:14px/1.5 system-ui,sans-serif;margin:32px;color:#111}h1{margin:0 0 8px}table{border-collapse:collapse;width:100%;margin-top:18px}td,th{border:1px solid #d5d9e2;padding:7px;text-align:left;vertical-align:top}code{font-size:11px;overflow-wrap:anywhere}.chip{display:inline-block;padding:4px 8px;border-radius:999px;margin:3px;font-size:12px}.err{background:#fee2e2;color:#991b1b}.warn{background:#fef3c7;color:#92400e}.ok{background:#dcfce7;color:#166534}.sev{font-weight:700;text-transform:uppercase;font-size:10px}.sev.error{color:#b91c1c}.sev.warning{color:#b45309}.meta{color:#555}</style></head><body><h1>Accessibility Audit — ${esc(data.title)}</h1><p class="meta">${esc(data.url)} · ${data.viewport}px (${esc(data.scheme)}) · generated ${esc(data.generatedAt)}</p><p><strong>Score: ${data.score}/100</strong> — ${data.counts.error || 0} errors, ${data.counts.warning || 0} warnings, ${data.counts.info || 0} info; contrast: ${data.contrast.failed} below AA, ${data.contrast.passed} pass, ${data.contrast.review} need review.</p><div>${chips}</div><table><thead><tr><th>Severity</th><th>Category</th><th>Finding</th><th>Selector</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No automated issues found.</td></tr>'}</tbody></table><p class="meta">Automated local checks only — manual keyboard, screen-reader, and real-device testing are still recommended.</p></body></html>`;
  }

  // Off-grid Audit Scanner & Live Highlights
  function clearAuditHighlights() {
    auditHlLayer.innerHTML = '';
    S.auditHlVal = null;
  }

  function scanOffGrid(step = 4) {
    const props = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'rowGap', 'columnGap', 'borderTopLeftRadius'];
    const map = new Map();
    const els = document.body.querySelectorAll('*');
    let scanned = 0;
    for (const el of els) {
      if (scanned >= 1500 || U.isOwnUi(el)) continue;
      if (el.matches('script,style,template,noscript,svg,path,meta,link')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      scanned++;
      const cs = getComputedStyle(el);
      for (const p of props) {
        const raw = parseFloat(cs[p]);
        if (!Number.isFinite(raw) || raw <= 1) continue;
        const v = Math.round(raw);
        if (!U.isOffGrid(v, step)) continue;
        const rec = map.get(v) || { val: v, count: 0, els: [] };
        rec.count++;
        if (rec.els.length < 40 && !rec.els.includes(el)) rec.els.push(el);
        map.set(v, rec);
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 10);
  }

  // ── Layout Grid ────────────────────────────────────────────────
  function saveGridSettings() {
    if (!S.grids.length) S.grids = [S.grid];
    try { chrome.storage.local.set({ pl_grid: S.grid, pl_grids: S.grids, pl_grid_index: S.gridIndex }); } catch (_) {}
  }

  function renderGrid() {
    if (!S.active || !S.gridOn || S.respOpen) { lgOverlay.style.display = 'none'; return; }
    lgOverlay.style.display = 'block';
    lgOverlay.innerHTML = '';
    lgOverlay.style.backgroundImage = 'none';
    for (const grid of (S.grids.length ? S.grids : [S.grid])) {
    if (grid.enabled === false) continue;
    const c = U.parseColor(grid.color) || { r: 13, g: 153, b: 255 };
    const fill = `rgba(${c.r},${c.g},${c.b},${U.clamp(grid.opacity, 1, 100) / 100})`;
    if (grid.type === 'grid') {
      const layer = mk('div');
      const sz = U.clamp(Number(grid.size) || 16, 4, 200);
      layer.style.cssText = `position:absolute;inset:0;background-image:linear-gradient(to right,${fill} 1px,transparent 1px),linear-gradient(to bottom,${fill} 1px,transparent 1px);background-size:${sz}px ${sz}px;`;
      lgOverlay.appendChild(layer);
      continue;
    }
    const isCol = grid.type === 'columns';
    const count = U.clamp(Number(grid.count) || 12, 1, 64);
    const margin = Math.max(0, Number(grid.margin) || 0);
    const gutter = Math.max(0, Number(grid.gutter) || 0);
    const wrap = mk('div');
    wrap.style.cssText = isCol
      ? `position:absolute;inset:0 ${margin}px;display:grid;grid-template-columns:repeat(${count},1fr);gap:${gutter}px;`
      : `position:absolute;inset:${margin}px 0;display:grid;grid-template-rows:repeat(${count},1fr);gap:${gutter}px;`;
    for (let i = 0; i < count; i++) {
      const track = mk('div');
      track.style.background = fill;
      wrap.appendChild(track);
    }
    lgOverlay.appendChild(wrap);
    }
  }

  function formatLgColor(hex, fmt) {
    const c = U.parseColor(hex) || { r: 13, g: 153, b: 255, a: 1 };
    if (fmt === 'rgb') return `rgb(${c.r}, ${c.g}, ${c.b})`;
    if (fmt === 'hsl' || fmt === 'hsb') {
      const r = c.r / 255, g = c.g / 255, b = c.b / 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
      let h = 0;
      if (d) {
        if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
        else if (mx === g) h = ((b - r) / d + 2) * 60;
        else h = ((r - g) / d + 4) * 60;
      }
      if (fmt === 'hsb') {
        const s = mx ? (d / mx) * 100 : 0;
        return `hsb(${Math.round(h)}, ${Math.round(s)}%, ${Math.round(mx * 100)}%)`;
      }
      const l = (mx + mn) / 2;
      const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
      return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
    }
    return U.toHex(c, false).toUpperCase();
  }

  function syncGridPop() {
    if (!S.grids.length) S.grids = [S.grid];
    const layers = lgPop.querySelector('#pl-lg-layer');
    layers.innerHTML = S.grids.map((g, i) => `<option value="${i}">Grid ${i + 1} · ${U.escHtml(g.type)}</option>`).join('');
    layers.value = String(S.gridIndex);
    lgPop.querySelector('#pl-lg-enabled').checked = S.grid.enabled !== false;
    lgPop.querySelector('#pl-lg-add').disabled = S.grids.length >= 8;
    lgPop.querySelector('#pl-lg-remove').disabled = S.grids.length <= 1;
    lgPop.querySelector('#pl-lg-type').value = S.grid.type;
    lgPop.querySelector('#pl-lg-count').value = S.grid.count;
    lgPop.querySelector('#pl-lg-size').value = S.grid.size;
    lgPop.querySelector('#pl-lg-margin').value = S.grid.margin;
    lgPop.querySelector('#pl-lg-gutter').value = S.grid.gutter;
    lgPop.querySelector('#pl-lg-color').value = S.grid.color;
    lgPop.querySelector('#pl-lg-opacity').value = S.grid.opacity;
    const fmtEl = lgPop.querySelector('#pl-lg-cfmt');
    const cval = lgPop.querySelector('#pl-lg-cval');
    if (fmtEl && cval) cval.textContent = formatLgColor(S.grid.color, fmtEl.value);
  }

  function detectSiteRhythm() {
    const vals = [];
    const els = document.body.getElementsByTagName('*');
    for (let i = 0; i < Math.min(els.length, 700) && vals.length < 2500; i++) {
      const el = els[i];
      if (U.isOwnUi(el)) continue;
      const cs = getComputedStyle(el);
      for (const p of ['paddingTop','paddingRight','paddingBottom','paddingLeft','marginTop','marginBottom','gap']) {
        const v = parseFloat(cs[p]);
        if (v >= 2 && v <= 256 && Math.abs(v - Math.round(v)) < 0.2) vals.push(Math.round(v));
      }
    }
    const share = unit => vals.length ? vals.filter(v => v % unit === 0).length / vals.length : 0;
    const unit = share(8) >= 0.55 ? 8 : share(4) >= 0.6 ? 4 : share(5) >= 0.6 ? 5 : 10;
    S.grid.type = 'grid';
    S.grid.size = unit;
    saveGridSettings();
    syncGridPop(); renderGrid();
    showToast(`Detected ${unit}px spacing rhythm (${vals.length} samples)`);
  }

  function detectBaselineGrid() {
    const votes = new Map();
    const ps = [...document.querySelectorAll('p')].filter(p => !U.isOwnUi(p)).slice(0, 60);
    for (const p of ps) {
      const cs = getComputedStyle(p);
      const lh = Math.round(parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 16) * 1.5);
      if (lh >= 8 && lh <= 80) {
        const w = Math.max(1, (p.textContent || '').trim().length);
        votes.set(lh, (votes.get(lh) || 0) + w);
      }
    }
    let best = 24, bestV = 0;
    for (const [k, v] of votes.entries()) if (v > bestV) { best = k; bestV = v; }
    S.grid.type = 'rows';
    S.grid.size = 1;
    S.grid.gutter = Math.max(1, best - 1);
    S.grid.count = Math.min(64, Math.max(12, Math.floor(window.innerHeight / best)));
    saveGridSettings();
    syncGridPop(); renderGrid();
    showToast(`Detected ${best}px baseline grid`);
  }
  function detectSiteGrid() {
    const vw = window.innerWidth;
    const els = document.body.getElementsByTagName('*');
    const marginVotes = new Map();
    const colVotes = new Map();
    const gapVotes = new Map();
    for (let i = 0; i < Math.min(els.length, 6000); i++) {
      const el = els[i];
      if (U.isOwnUi(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < vw * 0.45 || r.height < 16) continue;
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed' || cs.visibility === 'hidden') continue;
      const ml = Math.round(r.left);
      const mr = Math.round(vw - r.right);
      if (ml >= 8 && Math.abs(ml - mr) <= 4) {
        const w = 1 + Math.min(r.height, 3000) / 300;
        marginVotes.set(ml, (marginVotes.get(ml) || 0) + w);
      }
      if (/grid/.test(cs.display) && cs.gridTemplateColumns && cs.gridTemplateColumns !== 'none') {
        const tracks = cs.gridTemplateColumns.split(/\s+/).map(parseFloat).filter(n => n > 0);
        if (tracks.length >= 2 && tracks.length <= 24) {
          colVotes.set(tracks.length, (colVotes.get(tracks.length) || 0) + 1);
          const gp = Math.round(parseFloat(cs.columnGap) || 0);
          if (gp > 0 && gp <= 100) gapVotes.set(gp, (gapVotes.get(gp) || 0) + 1);
        }
      }
    }
    const topKey = (m, def) => {
      let best = def, bestV = 0;
      for (const [k, v] of m.entries()) if (v > bestV) { bestV = v; best = k; }
      return best;
    };
    let count = topKey(colVotes, 12);
    if (count < 12 && (12 % count === 0)) count = 12;
    S.grid.type = 'columns';
    S.grid.count = count;
    S.grid.margin = topKey(marginVotes, 40);
    S.grid.gutter = topKey(gapVotes, 24);
    saveGridSettings();
    syncGridPop();
    renderGrid();
    showToast(`Detected ${S.grid.count} cols · ${S.grid.margin}px margin · ${S.grid.gutter}px gutter`);
  }

  let lgH = 204, lgS = 0.95, lgV = 1;
  function hsvToHex(h, s, v) {
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    const hx = n => Math.round((n + m) * 255).toString(16).padStart(2, '0');
    return `#${hx(r)}${hx(g)}${hx(b)}`;
  }
  function hexToHsv(hex) {
    const c = U.parseColor(hex) || { r: 13, g: 153, b: 255, a: 1 };
    const r = c.r / 255, g = c.g / 255, b = c.b / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d) {
      if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (mx === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return { h, s: mx ? d / mx : 0, v: mx };
  }
  function drawSvCanvas() {
    const cv = lgPop.querySelector('#pl-lg-sv');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    ctx.fillStyle = `hsl(${Math.round(lgH)}, 100%, 50%)`;
    ctx.fillRect(0, 0, w, h);
    const wg = ctx.createLinearGradient(0, 0, w, 0);
    wg.addColorStop(0, 'rgba(255,255,255,1)'); wg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = wg; ctx.fillRect(0, 0, w, h);
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, 'rgba(0,0,0,0)'); bg.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    const cx = lgS * w, cy = (1 - lgV) * h;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, 6.2, 0, Math.PI * 2); ctx.stroke();
  }
  const svCanvas = lgPop.querySelector('#pl-lg-sv');
  const hueInput = lgPop.querySelector('#pl-lg-hue');
  const applyHsv = () => {
    S.grid.color = hsvToHex(lgH, lgS, lgV);
    lgPop.querySelector('#pl-lg-color').value = S.grid.color;
    saveGridSettings();
    drawSvCanvas(); syncGridPop(); renderGrid();
  };
  let svDrag = false;
  const pickSv = e => {
    const r = svCanvas.getBoundingClientRect();
    lgS = U.clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
    lgV = U.clamp(1 - (e.clientY - r.top) / Math.max(1, r.height), 0, 1);
    applyHsv();
  };
  svCanvas.addEventListener('pointerdown', e => { svDrag = true; svCanvas.setPointerCapture(e.pointerId); pickSv(e); });
  svCanvas.addEventListener('pointermove', e => { if (svDrag) pickSv(e); });
  svCanvas.addEventListener('pointerup', () => { svDrag = false; });
  hueInput.addEventListener('input', e => { lgH = Number(e.target.value); applyHsv(); });

  lgPop.querySelector('#pl-lg-close').addEventListener('click', () => { lgPop.style.display = 'none'; });
  lgPop.querySelector('#pl-lg-layer').addEventListener('change', e => {
    S.gridIndex = Number(e.target.value); S.grid = S.grids[S.gridIndex];
    saveGridSettings(); syncGridPop(); renderGrid();
  });
  lgPop.querySelector('#pl-lg-add').addEventListener('click', () => {
    if (!S.grids.length) S.grids = [S.grid];
    if (S.grids.length >= 8) return;
    S.grids.push({ ...S.grid, type: 'grid', size: 8, color: '#FF7545', enabled: true });
    S.gridIndex = S.grids.length - 1; S.grid = S.grids[S.gridIndex];
    saveGridSettings(); syncGridPop(); renderGrid();
  });
  lgPop.querySelector('#pl-lg-remove').addEventListener('click', () => {
    if (S.grids.length <= 1) return;
    S.grids.splice(S.gridIndex, 1); S.gridIndex = Math.min(S.gridIndex, S.grids.length - 1);
    S.grid = S.grids[S.gridIndex]; saveGridSettings(); syncGridPop(); renderGrid();
  });
  lgPop.querySelector('#pl-lg-enabled').addEventListener('change', e => {
    S.grid.enabled = e.target.checked; saveGridSettings(); renderGrid();
  });
  lgPop.querySelector('#pl-lg-auto').addEventListener('click', detectSiteGrid);
  lgPop.querySelector('#pl-lg-rhythm').addEventListener('click', detectSiteRhythm);
  lgPop.querySelector('#pl-lg-base').addEventListener('click', detectBaselineGrid);
  lgPop.querySelector('#pl-lg-cfmt').addEventListener('change', () => syncGridPop());
  ['type', 'count', 'size', 'margin', 'gutter', 'color', 'opacity'].forEach(k => {
    lgPop.querySelector(`#pl-lg-${k}`).addEventListener('input', e => {
      S.grid[k] = (k === 'type' || k === 'color') ? e.target.value : Number(e.target.value);
      if (k === 'color') {
        const hsv = hexToHsv(S.grid.color);
        lgH = hsv.h; lgS = hsv.s; lgV = hsv.v;
        hueInput.value = String(Math.round(lgH));
        drawSvCanvas();
      }
      saveGridSettings();
      syncGridPop();
      renderGrid();
    });
  });
  (() => { const hsv = hexToHsv(S.grid.color); lgH = hsv.h; lgS = hsv.s; lgV = hsv.v; hueInput.value = String(Math.round(lgH)); drawSvCanvas(); })();

  // ── Eyedropper & Median Cut Image Palette ──────────────────────
  async function runEyedropper() {
    if (!window.EyeDropper) { showToast('EyeDropper not supported in this browser'); return; }
    try {
      const res = await new EyeDropper().open();
      const hex = res.sRGBHex.toUpperCase();
      await U.copyText(hex);
      showToast(`Copied ${hex}`);
    } catch (_) {}
  }

  function showImagePalette(imgEl) {
    try {
      const c = document.createElement('canvas');
      const maxEdge = 120;
      const nw = imgEl.naturalWidth || imgEl.width || 120;
      const nh = imgEl.naturalHeight || imgEl.height || 120;
      const scale = Math.min(1, maxEdge / Math.max(nw, nh));
      c.width = Math.max(1, Math.round(nw * scale));
      c.height = Math.max(1, Math.round(nh * scale));
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(imgEl, 0, 0, c.width, c.height);
      const colors = U.extractPalette(ctx.getImageData(0, 0, c.width, c.height), 10);
      if (!colors.length) { showToast('No colors extracted'); return; }

      let fmt = 'css';
      const renderModal = () => {
        const code = U.paletteToCode(colors, fmt);
        imgPalModal.style.display = 'flex';
        imgPalModal.innerHTML = `
          <div class="pl-modal-card" role="dialog" aria-modal="true" aria-label="Image color palette">
            <div class="pl-sp-sec-title"><span>Image Color Palette (Median Cut)</span><button class="pl-btn" id="pl-ip-close" aria-label="Close image palette">✕</button></div>
            <div class="pl-swatch-grid">${colors.map(col => `
              <button class="pl-swatch-tile" data-hex="${col.hex}">
                <span class="pl-swatch-chip" style="background:${col.hex}"></span>
                <span><strong>${col.hex}</strong> · ${col.pct}</span>
              </button>`).join('')}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${['css','tailwind4','tailwind3','json','figma'].map(f => `<button class="pl-btn ${fmt===f?'pl-btn-primary':''}" data-fmt="${f}">${f}</button>`).join('')}
              <button class="pl-btn pl-btn-primary" id="pl-ip-copy" style="margin-left:auto">Copy Code</button>
            </div>
            <pre class="pl-code">${U.escHtml(code)}</pre>
          </div>`;
        imgPalModal.querySelector('#pl-ip-close').addEventListener('click', () => { imgPalModal.style.display = 'none'; });
        imgPalModal.querySelectorAll('[data-hex]').forEach(b => b.addEventListener('click', () => { U.copyText(b.dataset.hex); showToast(`Copied ${b.dataset.hex}`); }));
        imgPalModal.querySelectorAll('[data-fmt]').forEach(b => b.addEventListener('click', () => { fmt = b.dataset.fmt; renderModal(); }));
        imgPalModal.querySelector('#pl-ip-copy').addEventListener('click', () => { U.copyText(code); showToast(`Copied ${fmt} palette`); });
      };
      renderModal();
    } catch (_) {
      showToast('Image blocked by CORS — allow host access or try another image');
    }
  }

  // ── Copy to Figma (Clean-Room Editable Layered SVG + Viewport Replay) ──
  function figmaTargetSize() {
    // Always treat Desktop as 1920x1080 (skip iframe replay when live window is already ~1920px wide)
    if (figmaSizeKind === 'desktop') return Math.abs(window.innerWidth - 1920) <= 4 ? null : { w: 1920, h: 1080 };
    if (figmaSizeKind === 'tablet') return { w: 820, h: 1180 };
    if (figmaSizeKind === 'mobile') return { w: 390, h: 844 };
    if (figmaSizeKind === 'custom') return {
      w: U.clamp(Number(figmaCustomW) || 1920, 200, 4000),
      h: U.clamp(Number(figmaCustomH) || 1080, 200, 8000)
    };
    return null;
  }

  function closeFigPopovers() {
    const open = figSizePop.style.display === 'flex' ? figSizePop : figMorePop;
    const trigger = open === figSizePop ? '#pl-fig-size-btn' : '#pl-fig-more-btn';
    if (open.contains(deepActive())) figmaBar.querySelector(trigger).focus();
    figSizePop.style.display = 'none';
    figMorePop.style.display = 'none';
    vpPop.style.display = 'none';
    figmaBar.querySelector('#pl-fig-size-btn')?.setAttribute('aria-expanded', 'false');
    figmaBar.querySelector('#pl-fig-more-btn')?.setAttribute('aria-expanded', 'false');
    figmaBar.querySelector('#pl-vp-chip')?.setAttribute('aria-expanded', 'false');
  }

  function syncFigSizeBtn() {
    const labelMap = { live: 'Current', desktop: 'Desktop', tablet: 'Tablet', mobile: 'Mobile', custom: `${figmaCustomW}×${figmaCustomH}` };
    const iconKey = ['live', 'custom'].includes(figmaSizeKind) ? 'page' : figmaSizeKind;
    const btn = figmaBar.querySelector('#pl-fig-size-btn');
    if (btn) btn.innerHTML = `${FIG_IC[iconKey]}<span id="pl-fig-size-lbl">${U.escHtml(labelMap[figmaSizeKind] || 'Desktop')}</span>${FIG_IC.down}`;
    figSizePop.querySelectorAll('button[data-fsize]').forEach(b => {
      const active = b.dataset.fsize === figmaSizeKind;
      b.classList.toggle('pl-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    const cd = figSizePop.querySelector('#pl-fig-custom-dim');
    if (cd) cd.textContent = `${figmaCustomW}×${figmaCustomH}`;
    const crow = figSizePop.querySelector('#pl-fig-custom-row');
    if (crow) crow.style.display = figmaSizeKind === 'custom' ? 'flex' : 'none';
  }

  figmaBar.querySelector('#pl-fig-size-btn').addEventListener('click', e => {
    e.stopPropagation();
    const show = figSizePop.style.display !== 'flex';
    closeFigPopovers();
    if (show) {
      syncFigSizeBtn();
      const r = e.currentTarget.getBoundingClientRect();
      positionPopToDock(figSizePop, r.left, 224);
      figSizePop.style.display = 'flex';
      e.currentTarget.setAttribute('aria-expanded', 'true');
      figSizePop.querySelector('.pl-active')?.focus();
    }
  });

  figSizePop.querySelectorAll('button[data-fsize]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    figmaSizeKind = b.dataset.fsize;
    syncFigSizeBtn();
    if (figmaSizeKind === 'custom') figSizePop.querySelector('#pl-fig-w').focus();
    else { closeFigPopovers(); figmaBar.querySelector('#pl-fig-size-btn').focus(); }
  }));
  figSizePop.querySelector('#pl-fig-custom-apply').addEventListener('click', e => {
    e.stopPropagation();
    figmaCustomW = U.clamp(Number(figSizePop.querySelector('#pl-fig-w').value) || 1920, 200, 4000);
    figmaCustomH = U.clamp(Number(figSizePop.querySelector('#pl-fig-h').value) || 1080, 200, 8000);
    figmaSizeKind = 'custom';
    syncFigSizeBtn();
    closeFigPopovers();
    figmaBar.querySelector('#pl-fig-size-btn').focus();
  });

  figmaBar.querySelector('#pl-fig-more-btn').addEventListener('click', e => {
    e.stopPropagation();
    const show = figMorePop.style.display !== 'flex';
    closeFigPopovers();
    if (show) {
      const r = e.currentTarget.getBoundingClientRect();
      positionPopToDock(figMorePop, r.right - 224, 228);
      figMorePop.style.display = 'flex';
      e.currentTarget.setAttribute('aria-expanded', 'true');
      figMorePop.querySelector('button')?.focus();
    }
  });

  function setElementCapture(on) {
    closeFigPopovers();
    S.mode = on ? 'figma' : 'idle';
    if (on) {
      if (S.respOpen) closeResponsive();
      S.paused = false;
      setDockVisible(true);
    }
    for (const overlay of [panel, bmOverlay, distOverlay, rulers]) overlay.style.display = 'none';
    resetCaptureStatus();
    syncToolbar();
  }

  function combineSvgTexts(list) {
    const groups = [];
    let x = 0, totalW = 0, maxH = 1;
    for (const [index, e] of list.entries()) {
      const m = /<svg[^>]*>([\s\S]*)<\/svg>/i.exec(String(e.svg || ''));
      if (!m) continue;
      const w = Math.max(1, Number(e.width) || 1024), h = Math.max(1, Number(e.height) || 768);
      const prefix = `capture-${index}-`;
      const content = m[1].replace(/(\s)id="([^"]+)"/g, (_, space, id) => `${space}id="${prefix}${id}"`)
        .replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${prefix}${id})`)
        .replace(/((?:xlink:)?href=")#([^"]+)"/g, (_, attr, id) => `${attr}#${prefix}${id}"`);
      groups.push(`<g transform="translate(${Math.round(x)},0)">${content}</g>`);
      x += w + 24;
      totalW += w + 24;
      maxH = Math.max(maxH, h);
    }
    if (!groups.length) return '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(totalW)}" height="${Math.round(maxH)}" viewBox="0 0 ${Math.round(totalW)} ${Math.round(maxH)}">${groups.join('')}</svg>`;
  }

  async function makeCaptureThumb() {
    const uiNodes = [figmaBar, figmaTray, schemaPrompt, scanLine, toastEl, panel, vpPop, measureStrip, hintPill, guideLayer, dragRuler, contrastBar, helpModal, auditHlLayer];
    const prev = uiNodes.map(n => n.style.visibility);
    uiNodes.forEach(n => { n.style.visibility = 'hidden'; });
    try {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const shot = await U.sendMsg({ type: 'PL_CAPTURE_TAB', format: 'jpeg', quality: 55 });
      const url = shot && (shot.url || shot.dataUrl);
      if (!url) return null;
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const c = document.createElement('canvas'); c.width = 132; c.height = 80;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.68);
    } catch (_) {
      return null;
    } finally {
      uiNodes.forEach((n, i) => { n.style.visibility = prev[i]; });
    }
  }

  function syncMiniThumb() {
    const mini = figmaBar.querySelector('#pl-fig-mini');
    const count = figmaCaptures.length;
    mini.textContent = `${count} capture${count === 1 ? '' : 's'}`;
    mini.disabled = !count;
    mini.setAttribute('aria-expanded', String(count > 0 && figmaTrayExpanded));
  }

  figmaBar.querySelector('#pl-fig-mini').addEventListener('click', e => {
    e.stopPropagation();
    closeFigPopovers();
    figmaTrayExpanded = !figmaTrayExpanded;
    renderFigmaTray();
  });

  function renderFigmaTray() {
    syncMiniThumb();
    if (!figmaCaptures.length || !figmaTrayExpanded || figmaBar.style.display !== 'flex') { figmaTray.style.display = 'none'; syncProgressOffset(); return; }
    figmaTray.style.display = 'flex';
    figmaTray.innerHTML = `<span class="pl-fig-tray-label">Captures</span>` + figmaCaptures.map((c, i) => `
      <div class="pl-fig-thumb">
        <button type="button" class="pl-fig-thumb-copy" data-cap="${i}" aria-label="Copy ${U.escAttr(c.label)} to Figma">
          ${c.thumb ? `<img src="${U.escAttr(c.thumb)}" alt="">` : `<span class="pl-fig-thumb-empty">${U.escHtml(c.kind)}</span>`}
          <span class="pl-fig-thumb-name">${U.escHtml(c.label)}</span>
        </button>
        <button class="pl-fig-thumb-rm" data-rm="${i}" title="Remove" aria-label="Remove capture">×</button>
      </div>`).join('') + (figmaCaptures.length >= 2
        ? `<button class="pl-fig-copyall" id="pl-fig-copyall">Copy all (${figmaCaptures.length})</button>` : '') +
      `<button class="pl-fig-tray-clear" id="pl-fig-tray-clear" title="Clear captures">✕</button>`;
    figmaTray.querySelectorAll('[data-cap]').forEach(el => el.addEventListener('click', async e => {
      if (e.target.closest('[data-rm]')) return;
      const c = figmaCaptures[Number(el.dataset.cap)];
      if (!c) return;
      const ok = c.html ? await U.copyHtml(c.html, ' ') : await U.copyText(c.svg || '');
      finishProgressHud(ok ? `Copied. ${captureHint}.` : 'Clipboard write failed', ok ? 'done' : 'err');
    }));
    figmaTray.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      figmaCaptures.splice(Number(b.dataset.rm), 1);
      if (!figmaCaptures.length) figmaTrayExpanded = false;
      renderFigmaTray();
    }));
    figmaTray.querySelector('#pl-fig-tray-clear')?.addEventListener('click', () => { figmaCaptures = []; figmaTrayExpanded = false; renderFigmaTray(); });
    figmaTray.querySelector('#pl-fig-copyall')?.addEventListener('click', copyAllCaptures);
    syncProgressOffset();
  }

  async function pushFigmaCapture(entry) {
    try {
      const thumb = await makeCaptureThumb();
      figmaCaptures.push({ ...entry, thumb, at: Date.now() });
      if (figmaCaptures.length > 8) figmaCaptures.shift();
      renderFigmaTray();
    } catch (_) {}
  }

  async function copyAllCaptures() {
    if (figmaBusy) return;
    if (!window.PLKiwi) await U.sendMsg({ type: 'PL_LOAD_FIGMA' });
    const savedSchema = (await chrome.storage.local.get('pl_user_figma_schema')).pl_user_figma_schema;
    if (savedSchema && savedSchema.schemaDeflatedB64 && window.PLKiwi && figmaCaptures.every(c => c.payload)) {
      try {
        const enc = await window.PLKiwi.composeNative(figmaCaptures.map(c => c.payload), savedSchema, 120);
        const ok = await U.copyHtml(enc.html, ' ');
        finishProgressHud(ok ? `Copied all ${figmaCaptures.length} captures. ${captureHint}.` : 'Clipboard write failed', ok ? 'done' : 'err');
        return;
      } catch (err) {
        finishProgressHud(`Copy all failed: ${(err && err.message) || err}`, 'err');
        return;
      }
    }
    if (figmaCaptures.some(c => !c.svg)) {
      finishProgressHud('These captures use different formats. Re-copy them as SVG to combine them.', 'warn');
      return;
    }
    const combined = combineSvgTexts(figmaCaptures);
    const ok = combined ? await U.copyText(combined) : false;
    finishProgressHud(ok ? `Copied all ${figmaCaptures.length} captures. ${captureHint}.` : 'Could not copy the combined SVG.', ok ? 'done' : 'err');
  }

  function showSchemaPrompt(target) {
    pendingFigmaTarget = target || document.body;
    const render = () => {
      schemaPrompt.innerHTML = `<span>Experimental native Auto Layout needs a one-time setup. SVG was copied for this capture.</span>
        <button id="pl-schema-connect">Connect Figma</button>
        <button id="pl-schema-later">Not now</button>`;
      schemaPrompt.style.display = 'flex';
      schemaPrompt.querySelector('#pl-schema-connect').onclick = () => {
        schemaPrompt.style.display = 'none';
        openKiwiSchemaSetup(() => {
          const t = pendingFigmaTarget;
          pendingFigmaTarget = null;
          if (t) runFigmaCopy(t, 'kiwi', false);
        });
      };
      schemaPrompt.querySelector('#pl-schema-later').onclick = () => {
        schemaPrompt.style.display = 'none';
        try { chrome.storage.local.set({ pl_schema_prompt_dismissed: true }); } catch (_) {}
      };
    };
    try {
      chrome.storage.local.get('pl_schema_prompt_dismissed').then(r => { if (!r.pl_schema_prompt_dismissed) render(); }).catch(render);
    } catch (_) { render(); }
  }

  async function openKiwiSchemaSetup(onReady) {
    if (!window.PLKiwi) await U.sendMsg({ type: 'PL_LOAD_FIGMA' });
    const st = await chrome.storage.local.get(['pl_user_figma_schema', 'pl_native_kiwi_enabled']);
    const existing = st.pl_user_figma_schema;
    const nativeEnabled = Boolean(st.pl_native_kiwi_enabled);
    dsModal.style.display = 'flex';
    dsModal.innerHTML = `
      <div class="pl-modal-card" role="dialog" aria-modal="true" aria-label="Native Auto Layout setup" style="width:min(540px,92vw)">
        <div class="pl-sp-sec-title"><span>Native Auto Layout · Experimental</span><button class="pl-btn" id="pl-kw-close" aria-label="Close setup">✕</button></div>
        <p style="margin:0;color:#cbd5e1;font-size:12.5px">Quick Copy defaults to verified <strong>editable layered SVG</strong> so Ctrl+V always renders cleanly in Figma. Enable experimental native <code>fig-kiwi</code> below only if you want Quick Copy to emit native Auto Layout directly (or use <strong>Push / Plugin / JSON</strong> for guaranteed native Auto Layout).</p>
        ${existing ? `<div style="font-size:11.5px;color:#86efac">Saved schema: v${existing.version} (${(existing.sizeBytes / 1024).toFixed(1)} KB)</div>` : ''}
        <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:#e2e8f0;cursor:pointer">
          <input type="checkbox" id="pl-kw-enable" ${nativeEnabled ? 'checked' : ''} ${existing ? '' : 'disabled'}>
          Use experimental native <code>fig-kiwi</code> for Quick Copy
        </label>
        <ol style="margin:0;padding-left:18px;color:#94a3b8;font-size:12px;line-height:1.6">
          <li>Open any file in <strong>Figma</strong>, select any single rectangle, and press <strong>Ctrl+C</strong>.</li>
          <li>Click <strong>Read My Clipboard</strong> below (or press Ctrl+V in the box).</li>
        </ol>
        <textarea id="pl-kw-paste" placeholder="Optional: press Ctrl+V here after copying a shape in Figma" style="width:100%;height:76px;border-radius:8px;border:1px solid rgba(148,163,184,0.24);background:#0b1222;color:#cbd5e1;padding:8px;font:11px ui-monospace,monospace"></textarea>
        <div id="pl-kw-status" style="font-size:11.5px;color:#93c5fd"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="pl-btn pl-btn-primary" id="pl-kw-read">Read My Clipboard</button>
          <button class="pl-btn" id="pl-kw-save">Use Pasted HTML</button>
          ${existing ? `<button class="pl-btn" id="pl-kw-clear" style="margin-left:auto;color:#fca5a5">Reset to SVG</button>` : ''}
        </div>
        <p style="margin:0;color:#64748b;font-size:11px">Saved only inside your browser (<code>chrome.storage.local</code>). Never transmitted anywhere.</p>
      </div>`;
    const status = dsModal.querySelector('#pl-kw-status');
    const enableBox = dsModal.querySelector('#pl-kw-enable');
    if (enableBox) enableBox.onchange = async () => {
      await chrome.storage.local.set({ pl_native_kiwi_enabled: Boolean(enableBox.checked) });
      status.style.color = '#86efac';
      status.textContent = enableBox.checked
        ? 'Native fig-kiwi enabled for Quick Copy. If Figma shows a blank frame, turn this off.'
        : 'Quick Copy set to reliable editable SVG.';
    };
    const clearBtn = dsModal.querySelector('#pl-kw-clear');
    if (clearBtn) clearBtn.onclick = async () => {
      await chrome.storage.local.remove(['pl_user_figma_schema', 'pl_native_kiwi_enabled']);
      status.style.color = '#fbbf24';
      status.textContent = 'Reset complete — Quick Copy now uses reliable editable SVG.';
      clearBtn.remove();
      if (enableBox) { enableBox.checked = false; enableBox.disabled = true; }
    };
    const saveHtml = async html => {
      try {
        const info = window.PLKiwi.extractSchemaFromClipboardHtml(html);
        await chrome.storage.local.set({ pl_user_figma_schema: info, pl_native_kiwi_enabled: true });
        try { await chrome.storage.local.remove('pl_schema_prompt_dismissed'); } catch (_) {}
        dsModal.style.display = 'none';
        showToast(`Saved your Figma schema v${info.version} (${(info.sizeBytes / 1024).toFixed(1)} KB) — native Auto Layout enabled!`, 3800);
        if (onReady) onReady(info);
      } catch (err) {
        status.style.color = '#f87171';
        status.textContent = err && err.message ? err.message : 'Could not parse Figma clipboard data.';
      }
    };
    dsModal.querySelector('#pl-kw-close').onclick = () => { dsModal.style.display = 'none'; };
    dsModal.querySelector('#pl-kw-read').onclick = async () => {
      try {
        const items = await navigator.clipboard.read();
        for (const it of items) {
          if (it.types.includes('text/html')) {
            const html = await (await it.getType('text/html')).text();
            return saveHtml(html);
          }
        }
        status.style.color = '#f87171';
        status.textContent = 'Clipboard has no HTML payload — copy any shape in Figma first.';
      } catch (_) {
        status.style.color = '#f87171';
        status.textContent = 'Clipboard read blocked — click inside the box above and press Ctrl+V.';
      }
    };
    dsModal.querySelector('#pl-kw-paste').addEventListener('paste', e => {
      const html = e.clipboardData && e.clipboardData.getData('text/html');
      if (html) { e.preventDefault(); saveHtml(html); }
    });
    dsModal.querySelector('#pl-kw-save').onclick = () => saveHtml(dsModal.querySelector('#pl-kw-paste').value);
  }

  figmaBar.querySelector('#pl-fig-kiwi').addEventListener('click', () => { closeFigPopovers(); runFigmaCopy(document.body, 'kiwi', false); });
  figSelect.addEventListener('click', () => { if (!figmaBusy) setElementCapture(S.mode !== 'figma'); });
  figMorePop.querySelector('#pl-fig-push').addEventListener('click', () => { closeFigPopovers(); runFigmaCopy(document.body, 'push', false); });
  figMorePop.querySelector('#pl-fig-json').addEventListener('click', () => { closeFigPopovers(); runFigmaCopy(document.body, 'json', false); });
  figMorePop.querySelector('#pl-fig-dl').addEventListener('click', () => { closeFigPopovers(); runFigmaCopy(document.body, 'json', true); });
  figMorePop.querySelector('#pl-fig-page').addEventListener('click', () => { closeFigPopovers(); runFigmaCopy(document.body, 'svg', false); });
  figMorePop.querySelector('#pl-fig-save-svg').addEventListener('click', () => { closeFigPopovers(); runFigmaCopy(document.body, 'svg', true); });
  figMorePop.querySelector('#pl-fig-annotate').addEventListener('click', () => { closeFigPopovers(); captureForAnnotate(); });
  figMorePop.querySelector('#pl-fig-site').addEventListener('click', () => { closeFigPopovers(); openSiteCapture(); });
  figMorePop.querySelector('#pl-fig-agent').addEventListener('click', () => { closeFigPopovers(); pushAgentContext('page'); });
  figMorePop.querySelector('#pl-fig-diff').addEventListener('click', () => { closeFigPopovers(); openVisualDiff(); });
  figMorePop.querySelector('#pl-fig-edit').addEventListener('click', () => { closeFigPopovers(); openLiveEdit(); });
  figMorePop.querySelector('#pl-fig-report').addEventListener('click', () => { closeFigPopovers(); openQaReport(); });
  figMorePop.querySelector('#pl-fig-schema').addEventListener('click', () => { closeFigPopovers(); openKiwiSchemaSetup(null); });

  // Dual-backdrop (white + black) straight-alpha screenshot recovery for cross-origin tainted media
  async function shootManyTainted(els, recoverAlpha) {
    if (!els || !els.length || typeof recoverAlpha !== 'function') return [];
    const results = new Array(els.length).fill(null);
    const uiNodes = [bmOverlay, distOverlay, rulers, lgOverlay, panel, colorMenu, lgPop, vpPop, measureStrip, hintPill, guideLayer, dragRuler, contrastBar, helpModal, auditHlLayer, scanLine, figmaBar, figmaTray, schemaPrompt, sidePanel, toastEl];
    const prevVisibility = uiNodes.map(n => n.style.visibility);
    uiNodes.forEach(n => { n.style.visibility = 'hidden'; });
    const stage = document.createElement('div');
    stage.id = 'pl-alpha-stage';
    stage.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;pointer-events:none;';
    uiRoot.appendChild(stage);
    const lastShot = { t: 0 };
    const snap = async () => {
      const wait = Math.max(0, 580 - (Date.now() - lastShot.t));
      if (wait) await U.sleep(wait);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      lastShot.t = Date.now();
      const res = await U.sendMsg({ type: 'PL_CAPTURE_TAB', format: 'png' });
      const shotUrl = res && (res.url || res.dataUrl);
      if (!shotUrl) return null;
      const img = new Image();
      await new Promise((res2, rej2) => { img.onload = res2; img.onerror = rej2; img.src = shotUrl; });
      return img;
    };
    try {
      for (let i = 0; i < els.length; i++) {
        const srcEl = els[i];
        const r = srcEl.getBoundingClientRect();
        const rw = Math.round(U.clamp(r.width, 12, window.innerWidth - 32));
        const rh = Math.round(U.clamp(r.height, 12, window.innerHeight - 32));
        const clone = srcEl.cloneNode(true);
        clone.style.cssText = `width:${rw}px;height:${rh}px;margin:0;position:static;opacity:1;visibility:visible;transform:none;object-fit:${getComputedStyle(srcEl).objectFit || 'fill'};`;
        stage.innerHTML = '';
        stage.style.background = '#ffffff';
        stage.appendChild(clone);
        const wImg = await snap();
        if (!wImg) continue;
        stage.style.background = '#000000';
        const bImg = await snap();
        if (!bImg) continue;
        const dpr = wImg.naturalWidth / Math.max(1, window.innerWidth);
        const cr = clone.getBoundingClientRect();
        const sx = Math.max(0, Math.round(cr.left * dpr));
        const sy = Math.max(0, Math.round(cr.top * dpr));
        const sw = Math.max(1, Math.min(wImg.naturalWidth - sx, Math.round(cr.width * dpr)));
        const sh = Math.max(1, Math.min(wImg.naturalHeight - sy, Math.round(cr.height * dpr)));
        const cw = document.createElement('canvas'); cw.width = sw; cw.height = sh;
        const wCtx = cw.getContext('2d'); wCtx.drawImage(wImg, sx, sy, sw, sh, 0, 0, sw, sh);
        const cb = document.createElement('canvas'); cb.width = sw; cb.height = sh;
        const bCtx = cb.getContext('2d'); bCtx.drawImage(bImg, sx, sy, sw, sh, 0, 0, sw, sh);
        const outRgba = recoverAlpha(wCtx.getImageData(0, 0, sw, sh).data, bCtx.getImageData(0, 0, sw, sh).data);
        const co = document.createElement('canvas'); co.width = sw; co.height = sh;
        co.getContext('2d').putImageData(new ImageData(outRgba, sw, sh), 0, 0);
        results[i] = co.toDataURL('image/png');
      }
    } catch (_) {}
    finally {
      stage.remove();
      uiNodes.forEach((n, i) => { n.style.visibility = prevVisibility[i]; });
    }
    return results;
  }

  // Screenshot a live cross-origin <iframe> (e.g. map/dashboard) or blank WebGL <canvas>
  // by scrolling it cleanly into view, hiding PixelLens UI, and cropping its exact DPR rect.
  const embedShotState = { last: 0 };
  async function captureLiveEmbeds(el) {
    if (!el || !el.isConnected) return null;
    const origY = window.scrollY;
    const uiNodes = [bmOverlay, distOverlay, rulers, lgOverlay, panel, colorMenu, lgPop, figmaBar, figSizePop, figMorePop, figmaTray, schemaPrompt, sidePanel, restoreBtn, paHover, paSpot, respStage, toastEl];
    const prevVisibility = uiNodes.map(n => n.style.visibility);
    const hiddenFixed = [];
    try {
      uiNodes.forEach(n => { n.style.visibility = 'hidden'; });
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const wait = Math.max(0, 560 - (Date.now() - embedShotState.last));
      if (wait) await U.sleep(wait);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      await U.sleep(el.tagName === 'IFRAME' ? 350 : 120);
      // Hide site fixed/sticky headers, cookie bars, and floating widgets AFTER scroll settles
      // so scroll-activated sticky navbars never stamp across captured maps/iframes/canvases!
      try {
        const allEls = document.getElementsByTagName('*');
        for (let i = 0; i < Math.min(allEls.length, 6000); i++) {
          const n = allEls[i];
          if (U.isOwnUi(n) || n === el || n.contains(el) || el.contains(n)) continue;
          const pos = getComputedStyle(n).position;
          if (pos === 'fixed' || pos === 'sticky') {
            hiddenFixed.push([n, n.style.getPropertyValue('visibility'), n.style.getPropertyPriority('visibility')]);
            n.style.setProperty('visibility', 'hidden', 'important');
          }
        }
        await new Promise(r => requestAnimationFrame(r));
      } catch (_) {}
      embedShotState.last = Date.now();
      const res = await U.sendMsg({ type: 'PL_CAPTURE_TAB', format: 'png' });
      const shotUrl = res && (res.url || res.dataUrl);
      if (!shotUrl) return null;
      const img = new Image();
      await new Promise((res2, rej2) => { img.onload = res2; img.onerror = rej2; img.src = shotUrl; });
      const r = el.getBoundingClientRect();
      const dpr = img.naturalWidth / Math.max(1, window.innerWidth);
      const vx0 = Math.max(0, r.left), vy0 = Math.max(0, r.top);
      const vx1 = Math.min(window.innerWidth, r.right), vy1 = Math.min(window.innerHeight, r.bottom);
      if (vx1 - vx0 < 20 || vy1 - vy0 < 20) return null;
      const sx = Math.round(vx0 * dpr), sy = Math.round(vy0 * dpr);
      const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round((vx1 - vx0) * dpr)));
      const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round((vy1 - vy0) * dpr)));
      const maxW = 1440;
      const sc = Math.min(1, maxW / sw);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(sw * sc));
      c.height = Math.max(1, Math.round(sh * sc));
      c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    } catch (_) {
      return null;
    } finally {
      for (let i = hiddenFixed.length - 1; i >= 0; i--) {
        const [n, prev, prio] = hiddenFixed[i];
        if (prev) n.style.setProperty('visibility', prev, prio || '');
        else n.style.removeProperty('visibility');
      }
      window.scrollTo({ top: origY, behavior: 'instant' });
      await new Promise(r => requestAnimationFrame(r));
      uiNodes.forEach((n, i) => { n.style.visibility = prevVisibility[i]; });
    }
  }

  async function tryAutoReadFigmaSchema() {
    try {
      if (!navigator.clipboard || !navigator.clipboard.read) return null;
      if (!window.PLKiwi) await U.sendMsg({ type: 'PL_LOAD_FIGMA' });
      const items = await navigator.clipboard.read();
      for (const it of items) {
        if (it.types.includes('text/html')) {
          const html = await (await it.getType('text/html')).text();
          if (html && html.includes('<!--(figma)')) {
            const info = window.PLKiwi.extractSchemaFromClipboardHtml(html);
            await chrome.storage.local.set({ pl_user_figma_schema: info });
            return info;
          }
        }
      }
    } catch (_) {}
    return null;
  }

  // An iframe replay can fire 'load' before a SPA has rendered anything.
  // Use innerText (excludes <script>/<style>!) so we don't falsely treat an unbooted app shell as ready.
  async function waitForFrameReady(fr, timeout = 8000, settleMs = 650) {
    const t0 = Date.now();
    let lastH = -1, stableAt = 0;
    while (Date.now() - t0 < timeout) {
      try {
        const d = fr.contentDocument;
        if (d && d.readyState === 'complete' && d.body) {
          const visibleText = (d.body.innerText || '').trim();
          const hasMedia = d.body.querySelector('img[src],svg,canvas,video');
          if (visibleText.length > 20 || (visibleText.length > 0 && hasMedia) || (settleMs <= 300 && (visibleText.length > 0 || hasMedia))) {
            const h = Math.max(d.documentElement.scrollHeight || 0, d.body.scrollHeight || 0);
            if (h !== lastH) { lastH = h; stableAt = Date.now(); }
            else if (Date.now() - stableAt >= settleMs) {
              if (d.fonts && d.fonts.ready) await Promise.race([d.fonts.ready, U.sleep(800)]);
              return true;
            }
          }
        }
      } catch (_) {}
      await U.sleep(150);
    }
    return false;
  }

  // Auth-gated / 100vh internal-scroll SPA shells (Notion, Slack, Linear, Discord, Gmail, Figma, etc.)
  // fail or render blank/login inside a sandboxed replay iframe — always capture the live authenticated tab!
  const SPA_APP_HOST_RE = /(?:^|\.)(?:notion\.so|notion\.site|slack\.com|linear\.app|discord\.com|mail\.google\.com|docs\.google\.com|drive\.google\.com|figma\.com|miro\.com|canva\.com|airtable\.com|asana\.com|trello\.com|outlook\.live\.com|outlook\.office\.com|teams\.microsoft\.com|github\.dev|vscode\.dev|clickup\.com|monday\.com|excalidraw\.com)$/i;
  function isLockedAppShell() {
    if (SPA_APP_HOST_RE.test(location.hostname || '')) return true;
    try {
      const hcs = getComputedStyle(document.documentElement);
      const bcs = getComputedStyle(document.body);
      const locked = (hcs.overflowY === 'hidden' || bcs.overflowY === 'hidden') &&
        document.documentElement.scrollHeight <= window.innerHeight + 48;
      if (locked) return true;
      // Also detect fixed full-viewport workspace shells where body height collapses to 0
      if (document.body.getBoundingClientRect().height < 80 && document.body.children.length > 0) return true;
    } catch (_) {}
    return false;
  }

  // Universal safety net: if a page is canvas-rendered (Figma/Miro/Docs/WebGL), closed Shadow DOM,
  // or cross-origin framed so DOM capture yields zero visible content, wrap a crisp lossless tab
  // snapshot in a valid pasteable <svg> so NOTHING ever pastes as a blank screen in Figma.
  async function captureVisualFallbackSvg() {
    const uiNodes = [bmOverlay, distOverlay, rulers, lgOverlay, panel, colorMenu, lgPop, figmaBar, figSizePop, figMorePop, figmaTray, schemaPrompt, sidePanel, paSpot, toastEl];
    const prevVisibility = uiNodes.map(n => n.style.visibility);
    try {
      uiNodes.forEach(n => { n.style.visibility = 'hidden'; });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const shot = await U.sendMsg({ type: 'PL_CAPTURE_TAB', format: 'png' });
      const dataUrl = shot && (shot.url || shot.dataUrl);
      if (!dataUrl) return null;
      const w = Math.max(1, Math.round(window.innerWidth));
      const h = Math.max(1, Math.round(window.innerHeight));
      const esc = U.escAttr(dataUrl);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image x="0" y="0" width="${w}" height="${h}" href="${esc}" preserveAspectRatio="xMidYMid slice"/></svg>`;
      return { svg, width: w, height: h, nodes: 1, painted: true, visualFallback: true, diag: { rootTag: 'VIEWPORT', w, h, nodes: 1, texts: 0, imgs: 1, vectors: 0, rects: 0 } };
    } catch (_) {
      return null;
    } finally {
      uiNodes.forEach((n, i) => { n.style.visibility = prevVisibility[i]; });
    }
  }

  async function runFigmaCopy(target, format = 'kiwi', download = false) {
    if (figmaBusy) return;
    figmaBusy = true;
    figCopy.setAttribute('aria-disabled', 'true');
    figSelect.setAttribute('aria-disabled', 'true');
    if (S.mode === 'figma') setElementCapture(false);
    try { return await performFigmaCopy(target, format, download); }
    catch (err) {
      finishProgressHud(`Export failed: ${err?.message || err}`, 'err', 4800);
    } finally {
      figmaBusy = false;
      figCopy.removeAttribute('aria-disabled');
      figSelect.removeAttribute('aria-disabled');
    }
  }

  async function performFigmaCopy(target, format = 'kiwi', download = false) {
    let isKiwi = format === 'kiwi';
    const isPush = format === 'push';
    const isJson = format === 'json' || isPush;
    let savedSchema = null;
    const captureLabel = (target === document.body || target === document.documentElement)
      ? (location.hostname || 'Whole page')
      : String(U.selectorOf(target || document.body) || 'Element').slice(0, 28);
    if (isKiwi) {
      const cfg = await chrome.storage.local.get(['pl_user_figma_schema', 'pl_native_kiwi_enabled']);
      savedSchema = cfg.pl_user_figma_schema;
      // Only use experimental native fig-kiwi when the user explicitly opted in via ⚙.
      // Otherwise copy guaranteed, visually-verified editable layered SVG immediately.
      if (!cfg.pl_native_kiwi_enabled || !savedSchema || !savedSchema.schemaDeflatedB64) {
        isKiwi = false;
      }
    }
    const sz = figmaTargetSize();
    const lockedApp = target === document.body && isLockedAppShell();
    const hasLiveCrossEmbed = target === document.body && [...document.querySelectorAll('iframe')].some(el => {
      if (U.isOwnUi(el)) return false;
      const r = el.getBoundingClientRect();
      return r.width >= 80 && r.height >= 60 && el.src && /^https?:\/\//i.test(el.src);
    });
    closeFigPopovers();
    const onProgress = (pct, label) => showProgressHud(pct, sz ? `[${sz.w}px] ${label}` : label);
    showProgressHud(2, sz ? `Preparing ${sz.w}×${sz.h} viewport…` : lockedApp ? 'Capturing live app workspace…' : 'Starting capture…');
    let res = null;
    let captureSource = 'live';

    const buildReplaySrcdoc = () => {
      const headParts = [`<base href="${U.escAttr(location.href)}">`];
      for (const node of document.head.querySelectorAll('link[rel="stylesheet"], style')) {
        if (node.id && node.id.startsWith('pl-')) continue;
        headParts.push(node.outerHTML);
      }
      // Also copy any runtime-inserted CSS rules that aren't serialized in <style>.textContent
      const extraCss = [];
      for (const sh of document.styleSheets) {
        if (sh.href || (sh.ownerNode && sh.ownerNode.id && sh.ownerNode.id.startsWith('pl-'))) continue;
        try {
          if (sh.ownerNode && sh.ownerNode.textContent && sh.ownerNode.textContent.trim()) continue;
          const rules = [...(sh.cssRules || [])].map(r => r.cssText).join('\n');
          if (rules) extraCss.push(rules);
        } catch (_) {}
      }
      if (extraCss.length) headParts.push(`<style>${extraCss.join('\n')}</style>`);
      const bodyClone = document.body.cloneNode(true);
      // Snapshot live <canvas> elements (Chart.js/Recharts/etc.) into <img> so they survive viewport replay
      try {
        const liveCvs = document.body.querySelectorAll('canvas');
        const cloneCvs = bodyClone.querySelectorAll('canvas');
        for (let i = 0; i < Math.min(liveCvs.length, cloneCvs.length); i++) {
          const lc = liveCvs[i]; const r = lc.getBoundingClientRect();
          if (r.width < 10 || r.height < 10) continue;
          const png = lc.toDataURL('image/png');
          const img = document.createElement('img');
          img.src = png; img.style.cssText = lc.style.cssText; img.className = lc.className;
          img.style.width = `${Math.round(r.width)}px`; img.style.height = `${Math.round(r.height)}px`;
          cloneCvs[i].replaceWith(img);
        }
      } catch (_) {}
      // Resolve loaded <img> src/currentSrc to absolute URLs so blob: replay never breaks relative assets
      try {
        const liveImgs = document.body.querySelectorAll('img');
        const cloneImgs = bodyClone.querySelectorAll('img');
        for (let i = 0; i < Math.min(liveImgs.length, cloneImgs.length); i++) {
          const src = liveImgs[i].currentSrc || liveImgs[i].src;
          if (src) { cloneImgs[i].setAttribute('src', src); cloneImgs[i].removeAttribute('srcset'); }
        }
      } catch (_) {}
      // Preserve live form control values/checked state (dashboards, search bars, filters)
      try {
        const liveCtrls = document.body.querySelectorAll('input, textarea, select');
        const cloneCtrls = bodyClone.querySelectorAll('input, textarea, select');
        for (let i = 0; i < Math.min(liveCtrls.length, cloneCtrls.length); i++) {
          const lc = liveCtrls[i], cc = cloneCtrls[i];
          if (lc.tagName === 'TEXTAREA') cc.textContent = lc.value;
          else if (lc.tagName === 'SELECT') {
            [...cc.options].forEach((o, j) => { if (j === lc.selectedIndex) o.setAttribute('selected', ''); else o.removeAttribute('selected'); });
          } else if (lc.type === 'checkbox' || lc.type === 'radio') {
            if (lc.checked) cc.setAttribute('checked', ''); else cc.removeAttribute('checked');
          } else cc.setAttribute('value', lc.value);
        }
      } catch (_) {}
      bodyClone.querySelectorAll('[id^="pl-"], .pl-pinned-card, .pl-font-box, .pl-audit-box, .pl-guide, script').forEach(n => n.remove());
      const htmlAttrs = [...document.documentElement.attributes].map(a => `${a.name}="${U.escAttr(a.value)}"`).join(' ');
      const bodyAttrs = [...document.body.attributes].map(a => `${a.name}="${U.escAttr(a.value)}"`).join(' ');
      return `<!doctype html><html ${htmlAttrs}><head><meta charset="utf-8">${headParts.join('')}</head><body ${bodyAttrs}>${bodyClone.innerHTML}</body></html>`;
    };

    const injectBaseHref = (html) => {
      const baseTag = `<base href="${U.escAttr(location.href)}">`;
      if (/<base\b/i.test(html)) return html;
      if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, m => `${m}${baseTag}`);
      return `<!doctype html><html><head>${baseTag}</head>${html}</html>`;
    };

    const runInReplayFrame = async (fr, mode) => {
      fr.style.cssText = `position:fixed;left:0;top:0;width:${sz.w}px;height:${sz.h}px;max-width:none;min-width:0;border:0;opacity:0.001;pointer-events:none;z-index:-1;background:#fff;overflow:hidden;`;
      document.documentElement.appendChild(fr);
      try {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, mode === 'srcdoc-static' ? 4000 : 12000);
          fr.addEventListener('load', () => { clearTimeout(t); resolve(); }, { once: true });
          fr.addEventListener('error', reject, { once: true });
        });
        showProgressHud(14, `Loading ${sz.w}×${sz.h} (${mode})…`);
        await waitForFrameReady(fr, mode === 'srcdoc-static' ? 2000 : 7000, mode === 'srcdoc-static' ? 250 : 650);
        // Same-origin src / srcdoc frames receive injected engine via background script
        await U.sendMsg({ type: 'PL_LOAD_FIGMA_FRAMES' });
        const fw = fr.contentWindow;
        const fd = fr.contentDocument;
        if (!fw || !fd || !fd.body) return null;
        if (!fw.PLFigma) {
          // Wait briefly if executeScript just finished dispatching
          await U.sleep(250);
        }
        if (!fw.PLFigma) return null;
        const out = (isJson || isKiwi)
          ? await fw.PLFigma.captureLayoutJson(fd.body, { rtlShapes: isKiwi, onProgress })
          : await fw.PLFigma.captureSvg(fd.body, { onProgress });
        const emptyLayout = (isJson || isKiwi) && (!out?.payload?.root || !Array.isArray(out.payload.root.children) || !out.payload.root.children.length);
        if (out && (Number(out.nodes) < 2 || out.painted === false || emptyLayout)) return null;
        return out;
      } catch (_) {
        return null;
      } finally {
        fr.remove();
      }
    };

    if (sz && target === document.body) {
      await U.sendMsg({ type: 'PL_ALLOW_FRAMING' });
      try {
        const isHttp = /^https?:$/i.test(location.protocol);
        const isFile = location.protocol === 'file:';
        // 1) http(s): try live src iframe first (runs JS & media queries natively at exact sz.w × sz.h)
        if (isHttp && !hasLiveCrossEmbed && !lockedApp) {
          const fr = mk('iframe');
          fr.src = location.href;
          res = await runInReplayFrame(fr, 'src');
          if (res) captureSource = `iframe-${sz.w}`;
        }
        // 2) file:// local HTML/CSS/JS dashboards: load pristine HTML into srcdoc (same-origin!)
        // so JS-driven bubble charts, carousels, maps & mobile navbars compute cleanly at sz.w × sz.h!
        if (!res && isFile) {
          try {
            const raw = await U.sendMsg({ type: 'PL_HTML_FETCH', url: location.href });
            if (raw && raw.ok && raw.text && /<body/i.test(raw.text)) {
              const frFile = mk('iframe');
              frFile.srcdoc = injectBaseHref(raw.text);
              res = await runInReplayFrame(frFile, 'srcdoc-live');
              if (res) captureSource = `file-srcdoc-${sz.w}`;
            }
          } catch (_) {}
        }
        // 3) Universal fallback: static DOM+CSS srcdoc replay (works for strict headers, SPAs, and snapshots!)
        if (!res) {
          const html = buildReplaySrcdoc();
          const fr2 = mk('iframe');
          fr2.srcdoc = html;
          res = await runInReplayFrame(fr2, 'srcdoc-static');
          if (res) captureSource = `srcdoc-${sz.w}`;
        }
      } finally {
        U.sendMsg({ type: 'PL_DISALLOW_FRAMING' });
      }
    }
    if (!res) {
      if (!window.PLFigma || (isKiwi && !window.PLKiwi)) await U.sendMsg({ type: 'PL_LOAD_FIGMA' });
      if (!window.PLFigma || (isKiwi && !window.PLKiwi)) { finishProgressHud('Failed to load Figma engine', 'err'); return; }
      res = (isJson || isKiwi)
        ? await window.PLFigma.captureLayoutJson(target || document.body, { shootMany: shootManyTainted, shootEmbeds: captureLiveEmbeds, rtlShapes: isKiwi, onProgress })
        : await window.PLFigma.captureSvg(target || document.body, { shootEmbeds: captureLiveEmbeds, onProgress });
    }
    const fellBackToLive = Boolean(sz && target === document.body && captureSource === 'live');
    try {
      console.info('[PixelLens] Quick Copy', { mode: isKiwi ? 'kiwi' : isJson ? 'json' : 'svg', targetViewport: sz, source: captureSource, ...(res && res.diag ? res.diag : { nodes: res && res.nodes, painted: res && res.painted }) });
    } catch (_) {}
    if (!isKiwi && !isJson && (!res?.svg || res.painted === false || (res.diag && res.diag.texts === 0 && res.diag.imgs === 0 && res.diag.vectors === 0))) {
      // Ultimate guarantee: never paste blank on canvas/protected/closed-Shadow-DOM apps!
      showProgressHud(90, 'Capturing full-view visual snapshot…');
      const snap = await captureVisualFallbackSvg();
      if (snap && snap.svg) {
        res = snap;
        captureSource = 'visual-fallback';
      } else if (!res?.svg || res.painted === false) {
        finishProgressHud('No visible content captured. Try Select element.', 'warn', 4800);
        return;
      }
    }
    if (isKiwi) {
      try {
        showProgressHud(94, 'Encoding native Figma layers…');
        if (!window.PLKiwi) await U.sendMsg({ type: 'PL_LOAD_FIGMA' });
        const enc = await window.PLKiwi.encodeLayoutToClipboardHtml(res.payload, savedSchema);
        if (!res.payload?.root || !enc || !enc.html || enc.nodes < 1) throw new Error('empty payload');
        showProgressHud(98, 'Writing to clipboard…');
        const ok = await U.copyHtml(enc.html, ' ');
        if (!ok) throw new Error('clipboard write failed');
        finishProgressHud(`Copied. ${captureHint}.`, 'done', 4000);
        if (ok) await pushFigmaCapture({
          label: captureLabel, kind: 'kiwi', nodes: enc.nodes, html: enc.html,
          payload: res.payload, width: Number(res.payload && res.payload.width) || 1024,
          height: Number(res.payload && res.payload.height) || 768
        });
      } catch (err) {
        showProgressHud(20, 'Switching to editable SVG…');
        return performFigmaCopy(target, 'svg', false);
      }
      return;
    }
    if (isPush) {
      showProgressHud(95, 'Sending to Figma Plugin bridge…');
      const pr = await U.sendMsg({ type: 'PL_BRIDGE_PUSH', payload: res.payload });
      finishProgressHud(
        pr && pr.ok
          ? `Pushed ${res.nodes} layers — click Pull in Figma Plugin.`
          : 'Local bridge offline — run: node bridge\\server.js',
        pr && pr.ok ? 'done' : 'warn', 4500
      );
    } else if (download && isJson) {
      const fname = `${location.hostname.replace(/[^a-z0-9.-]/gi, '-')}.pixellens.json`;
      await U.saveBlob(new Blob([res.json], { type: 'application/json' }), fname);
      finishProgressHud(`Saved ${fname} (${res.nodes} layers)`, 'done', 4200);
    } else if (download && !isJson) {
      if (!res.svg || res.nodes < 1) { finishProgressHud('No visible SVG content to save', 'warn'); return; }
      const fname = `${location.hostname.replace(/[^a-z0-9.-]/gi, '-') || 'page'}.svg`;
      const ok = await U.saveBlob(new Blob([res.svg], { type: 'image/svg+xml' }), fname);
      finishProgressHud(ok ? `Saved ${fname}` : 'SVG download failed', ok ? 'done' : 'err', 4200);
    } else if (isJson) {
      showProgressHud(97, 'Copying Auto-Layout JSON…');
      const kb = (res.json.length / 1024).toFixed(0);
      const ok = await U.copyText(res.json);
      finishProgressHud(
        !ok ? 'Clipboard write failed — click page and retry'
          : `Copied ${kb} KB (${res.nodes} layers) — paste in Plugin.`,
        ok ? 'done' : 'err', 4500
      );
    } else {
      if (!res.svg || res.nodes < 1 || !/<(?:text|rect|path|image|line|polygon|circle|ellipse|polyline|use)\b/i.test(res.svg)) {
        finishProgressHud('No visible content captured. Try Select element.', 'warn', 4500);
        return;
      }
      showProgressHud(97, 'Copying to clipboard…');
      const ok = await U.copyText(res.svg);
      const lowContent = res.diag && res.diag.texts === 0 && res.diag.imgs === 0 && res.diag.vectors === 0;
      finishProgressHud(
        !ok ? 'Clipboard write failed — click once on the page and retry'
          : res.visualFallback
            ? `Copied visual snapshot. ${captureHint}.`
            : fellBackToLive
              ? `Copied live ${res.width}×${res.height} (could not resize to ${sz.w}px).`
              : lowContent
                ? `Copied ${res.width}×${res.height} (${res.nodes} shapes, 0 text/images)`
                : `Copied ${res.width}×${res.height}. ${captureHint}.`,
        !ok ? 'err' : (lowContent || fellBackToLive) && !res.visualFallback ? 'warn' : 'done',
        (lowContent || res.visualFallback || fellBackToLive) ? 4800 : 3800
      );
      if (ok) {
        await pushFigmaCapture({
          label: captureLabel, kind: 'svg', nodes: res.nodes, svg: res.svg,
          width: Number(res.width) || 1024, height: Number(res.height) || 768
        });
      }
    }
    if (res.needsOrigins && res.needsOrigins.length) {
      U.sendMsg({ type: 'PL_REQUEST_HOSTS', origins: res.needsOrigins, purpose: 'images' });
    }
  }

  // ── Side Panel: Element Tab & Page Tab ─────────────────────────
  let fixedBarRestores = [];
  let fitStyleHandle = null;
  function fitFixedElements(on) {
    if (!on) {
      if (fitStyleHandle) { fitStyleHandle.remove(); fitStyleHandle = null; }
      for (let i = fixedBarRestores.length - 1; i >= 0; i--) {
        const [el, props] = fixedBarRestores[i];
        for (const [p, v] of Object.entries(props)) {
          if (v) el.style.setProperty(p, v);
          else el.style.removeProperty(p);
        }
      }
      fixedBarRestores = [];
      return;
    }
    fitFixedElements(false);
    const w = Math.round(Math.max(300, sidePanel.getBoundingClientRect().width || 420));
    const isLeft = sidePanel.classList.contains('pl-dock-left');
    fitStyleHandle = adoptDocStyle(document, isLeft
      ? `html { --pl-sp-width: ${w}px; } body { padding-left: ${w}px !important; transition: padding-left .15s ease; }`
      : `html { --pl-sp-width: ${w}px; } body { padding-right: ${w}px !important; transition: padding-right .15s ease; }`);
    uiHost.style.setProperty('--pl-sp-width', `${w}px`);
    const vw = window.innerWidth;
    const all = document.body.getElementsByTagName('*');
    for (let i = 0; i < Math.min(all.length, 4000); i++) {
      const el = all[i];
      if (U.isOwnUi(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 16) continue;
      if (isLeft) {
        if (r.left > 24) continue;
        fixedBarRestores.push([el, { 'max-width': el.style.maxWidth, left: el.style.left, width: el.style.width }]);
        if (r.right >= vw - 24 && r.width >= vw * 0.7) {
          el.style.setProperty('width', `${Math.max(240, vw - w)}px`, 'important');
          el.style.setProperty('max-width', `${Math.max(240, vw - w)}px`, 'important');
          el.style.setProperty('left', `${w}px`, 'important');
        } else {
          el.style.setProperty('left', `${Math.round((parseFloat(cs.left) || 0) + w)}px`, 'important');
        }
      } else {
        if (r.right < vw - 24) continue;
        fixedBarRestores.push([el, { 'max-width': el.style.maxWidth, right: el.style.right, width: el.style.width }]);
        if (r.left <= 24 && r.width >= vw * 0.7) {
          el.style.setProperty('width', `${Math.max(240, vw - w)}px`, 'important');
          el.style.setProperty('max-width', `${Math.max(240, vw - w)}px`, 'important');
          el.style.setProperty('right', `${w}px`, 'important');
        } else {
          const curRight = parseFloat(cs.right) || 0;
          el.style.setProperty('right', `${Math.round(curRight + w)}px`, 'important');
        }
      }
    }
  }

  async function renderSidePanel() {
    if (!(S.panelTab === 'page' && S.pageView === 'a11y')) clearColorBlind();
    clearAuditHighlights();
    if (!S.panelOpen) { sidePanel.style.display = 'none'; fitFixedElements(false); return; }
    sidePanel.style.display = 'flex';
    fitFixedElements(window.innerWidth > 640);
    sidePanel.querySelectorAll('.pl-sp-tabs button').forEach(b => b.classList.toggle('pl-active', b.dataset.tab === S.panelTab));
    const subtabs = sidePanel.querySelector('#pl-sp-subtabs');
    subtabs.style.display = S.panelTab === 'page' ? 'flex' : 'none';
    subtabs.querySelectorAll('button').forEach(b => {
      const active = b.dataset.pv === S.pageView;
      b.classList.toggle('pl-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    const body = sidePanel.querySelector('#pl-sp-body');

    if (S.panelTab === 'element') {
      await renderElementTab(body);
    } else {
      await renderPageTab(body);
    }
  }

  function collectElementColors(el) {
    const out = [], seen = new Set();
    const add = (label, raw) => {
      const c = U.parseColor(raw);
      if (!c || c.a <= 0.01) return;
      const hex = U.toHex(c, c.a < 0.996).toUpperCase();
      if (seen.has(hex)) return;
      seen.add(hex);
      out.push({ hex, label });
    };
    if (!el) return out;
    const addNode = n => {
      const cs = getComputedStyle(n);
      add('Text', cs.color);
      add('Background', cs.backgroundColor);
      if ((parseFloat(cs.borderTopWidth) || 0) > 0) add('Border', cs.borderTopColor);
      if (cs.fill && cs.fill !== 'none') add('SVG fill', cs.fill);
      if (cs.stroke && cs.stroke !== 'none') add('SVG stroke', cs.stroke);
      const gradColors = String(cs.backgroundImage || '').match(/(#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\))/gi) || [];
      gradColors.forEach(v => add('Gradient', v));
    };
    addNode(el);
    const all = el.querySelectorAll('*');
    for (let i = 0; i < Math.min(all.length, 200) && out.length < 24; i++) {
      if (!U.isOwnUi(all[i])) addNode(all[i]);
    }
    return out;
  }

  function readableStyleSheets() {
    const out = [];
    for (const sh of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
      try {
        const rules = window.PLExport && window.PLExport.readable
          ? window.PLExport.readable(sh)
          : sh.cssRules;
        if (rules) out.push(rules);
      } catch (_) {}
    }
    return out;
  }

  function keyframesCss(name) {
    const clean = String(name || '').trim();
    if (!clean || clean === 'none') return '';
    let found = '';
    const walk = rules => {
      for (const rule of rules || []) {
        if (rule.type === 7 && rule.name === clean) {
          found = rule.cssText || [...rule.cssRules].map(r => `${r.keyText} { ${r.style.cssText} }`).join('\n');
        } else if (rule.cssRules) walk(rule.cssRules);
        if (found) return;
      }
    };
    readableStyleSheets().forEach(walk);
    return found;
  }

  function easingCurveSvg(timing) {
    const preset = {
      linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1],
      'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1],
      'ease-in-out': [0.42, 0, 0.58, 1]
    }[String(timing || '').trim()];
    const nums = preset || (String(timing).match(/-?[\d.]+/g) || []).slice(0, 4).map(Number);
    const [x1, y1, x2, y2] = preset || (nums.length === 4 && nums.every(Number.isFinite) ? nums : [0.25, 0.1, 0.25, 1]);
    const X = v => U.round1(4 + v * 56), Y = v => U.round1(28 - v * 24);
    return `<svg width="64" height="32" viewBox="0 0 64 32" aria-label="easing curve" style="vertical-align:middle">
      <rect x="4" y="4" width="56" height="24" rx="3" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.12)"/>
      <path d="M${X(x1)} ${Y(y1)} L${X(x2)} ${Y(y2)}" stroke="rgba(148,163,184,0.35)" stroke-width="1"/>
      <path d="M4 28 C ${X(x1)} ${Y(y1)}, ${X(x2)} ${Y(y2)}, 60 4" fill="none" stroke="#38bdf8" stroke-width="2"/>
    </svg>`;
  }

  function collectElementAnimations(el) {
    if (!el) return { anims: [], transitions: [], states: [] };
    const cs = getComputedStyle(el);
    const split = v => String(v || '').split(',').map(s => s.trim());
    const names = split(cs.animationName).filter(n => n && n !== 'none');
    const dur = split(cs.animationDuration), del = split(cs.animationDelay),
      ease = split(cs.animationTimingFunction), iter = split(cs.animationIterationCount),
      dir = split(cs.animationDirection), fill = split(cs.animationFillMode);
    const anims = names.map((name, i) => ({
      source: 'CSS', name,
      duration: dur[i % dur.length] || dur[0] || '0s',
      delay: del[i % del.length] || del[0] || '0s',
      easing: ease[i % ease.length] || ease[0] || 'ease',
      iterations: iter[i % iter.length] || iter[0] || '1',
      direction: dir[i % dir.length] || dir[0] || 'normal',
      fill: fill[i % fill.length] || fill[0] || 'none',
      keyframes: keyframesCss(name)
    }));
    const running = el.getAnimations
      ? el.getAnimations({ subtree: true })
      : (document.getAnimations ? document.getAnimations().filter(a => a.effect && a.effect.target && (el === a.effect.target || el.contains(a.effect.target))) : []);
    running.forEach(a => {
      const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : {};
      const name = a.animationName || a.id || 'WAAPI';
      if (anims.some(x => x.name === name)) return;
      const kfs = a.effect && a.effect.getKeyframes ? a.effect.getKeyframes() : [];
      anims.push({
        source: 'WAAPI', name,
        duration: `${Math.round(Number(t.duration) || 0)}ms`,
        delay: `${Math.round(Number(t.delay) || 0)}ms`,
        easing: t.easing || 'linear', iterations: String(t.iterations || 1),
        direction: 'normal', fill: t.fill || 'both',
        keyframes: JSON.stringify(kfs, null, 2)
      });
    });
    const tProps = split(cs.transitionProperty), tDur = split(cs.transitionDuration),
      tEase = split(cs.transitionTimingFunction), tDel = split(cs.transitionDelay);
    const transitions = tProps.filter(p => p && p !== 'all' && p !== 'none').map((p, i) => ({
      property: p, duration: tDur[i % tDur.length] || '0s',
      easing: tEase[i % tEase.length] || 'ease', delay: tDel[i % tDel.length] || '0s'
    }));
    const states = [];
    for (const pseudo of ['hover', 'focus', 'active']) {
      const decls = [];
      const walk = rules => {
        for (const rule of rules || []) {
          if (!rule.selectorText || !rule.style) { if (rule.cssRules) walk(rule.cssRules); continue; }
          for (const part of rule.selectorText.split(',')) {
            const base = part.trim().replace(new RegExp(`:${pseudo}(?=[\\s:.\[>]|$)`, 'g'), '');
            if (base !== part.trim()) {
              try { if (el.matches(base)) decls.push(rule.style.cssText); } catch (_) {}
            }
          }
          if (rule.cssRules) walk(rule.cssRules);
        }
      };
      readableStyleSheets().forEach(walk);
      if (decls.length) states.push({ pseudo, css: [...new Set(decls)].slice(0, 6).join('\n') });
    }
    return { anims: anims.slice(0, 30), transitions: transitions.slice(0, 12), states };
  }

  function replayElementAnimations(el) {
    if (!el) return;
    let played = 0;
    try {
      const all = el.getAnimations ? el.getAnimations({ subtree: true }) : [];
      all.forEach(a => { try { a.cancel(); a.play(); played++; } catch (_) {} });
    } catch (_) {}
    if (!played) {
      const prev = el.style.animationName;
      el.style.animationName = 'none';
      void el.offsetWidth;
      el.style.animationName = prev;
    }
    showToast(`Replayed ${played || 'CSS'} animation(s)`);
  }

  function elementAnimationBrief(el, info) {
    const lines = [`# Animations on ${U.selectorOf(el)}`, ''];
    lines.push('## CSS animations / playing now');
    if (!info.anims.length) lines.push('(none detected)');
    info.anims.forEach(a => lines.push(`- ${a.name} (${a.source}) · duration ${a.duration} · delay ${a.delay} · easing ${a.easing} · iterations ${a.iterations} · direction ${a.direction} · fill ${a.fill}`, '### Keyframes', '```css', a.keyframes || '(keyframes unavailable)', '```'));
    lines.push('', '## Transitions');
    info.transitions.forEach(t => lines.push(`- ${t.property}: ${t.duration} ${t.easing} delay ${t.delay}`));
    if (!info.transitions.length) lines.push('(none detected)');
    lines.push('', '## State styles');
    info.states.forEach(s => lines.push(`### :${s.pseudo}`, '```css', s.css, '```'));
    if (!info.states.length) lines.push('(none detected)');
    return lines.join('\n');
  }

  async function renderElementTab(body) {
    const el = S.selectedEl;
    if (!el) {
      body.innerHTML = `<div class="pl-sp-sec"><div class="pl-sp-sec-title">No element selected</div><p style="margin:0;color:#94a3b8">Click any element in Inspect mode (<kbd>1</kbd>) to inspect styles, preview, and export code.</p></div>`;
      return;
    }
    if (!window.PLExport) await U.sendMsg({ type: 'PL_LOAD_EXPORT' });
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const animInfo = collectElementAnimations(el);
    let exportHtml = '';
    if (window.PLExport) {
      const prep = await window.PLExport.prepare(document);
      lastExport = window.PLExport.build(el);
      const code = lastExport.text(S.exportFmt);
      const m = await lastExport.measure();
      const scoreBadge = m.score >= 97 ? '#4ade80' : m.score >= 90 ? '#fbbf24' : '#f87171';
      exportHtml = `
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Export Code</span><span style="color:${scoreBadge}">${m.score}% match</span></div>
          <div class="pl-preview-box"><iframe id="pl-xp-frame"></iframe></div>
          <div style="display:flex;gap:4px;flex-wrap:wrap">
            ${lastExport.formats.map(f => `<button class="pl-btn ${S.exportFmt===f?'pl-btn-primary':''}" data-xp-fmt="${f}">${f}</button>`).join('')}
          </div>
          <div style="display:flex;gap:6px">
            <button class="pl-btn pl-btn-primary" id="pl-xp-copy" style="flex:1">Copy ${S.exportFmt}</button>
            <button class="pl-btn" id="pl-xp-full">Preview</button>
            <button class="pl-btn" id="pl-xp-dl">Save</button>
          </div>
          ${prep.needs && prep.needs.length ? `<button class="pl-btn" id="pl-xp-grant">Allow CSS from ${prep.needs.length} host(s)</button>` : ''}
          <pre class="pl-code">${U.escHtml(code.slice(0, 14000))}</pre>
        </div>`;
    }

    const elText = (el.innerText || '').trim().slice(0, 600);
    const elFg = U.formatColor(cs.color, S.colorFmt);
    const elRawBg = U.parseColor(cs.backgroundColor);
    const elEffBg = U.effectiveBackdrop(el);
    const elBg = elRawBg ? U.formatColor(elRawBg, S.colorFmt) : (elEffBg ? `${U.formatColor(elEffBg, S.colorFmt)} (eff)` : 'transparent');
    const elFont = U.resolveFontStack(el).family || (cs.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim();
    const computedLines = ['width','height','display','padding','margin','font-family','font-size','font-weight','line-height','letter-spacing','color','background-color','border-radius','box-shadow']
      .map(p => `${p}: ${cs.getPropertyValue(p)};`).join('\n');
    const getMatchedSourceCss = target => {
      const blocks = [];
      const readable = sh => (window.PLExport && window.PLExport.readable) ? window.PLExport.readable(sh) : (() => { try { return sh.cssRules; } catch (_) { return null; } })();
      const walk = rs => {
        if (!rs || blocks.length >= 24) return;
        for (const ru of rs) {
          if (ru.cssRules && ru.type !== 1) { walk(ru.cssRules); continue; }
          if (ru.type !== 1 || !ru.selectorText) continue;
          try { if (target.matches(ru.selectorText)) blocks.push(`${ru.selectorText} {\n  ${ru.style.cssText.replace(/;\s*/g, ';\n  ').trim()}\n}`); } catch (_) {}
        }
      };
      for (const sh of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) walk(readable(sh));
      if (target.style && target.style.cssText) blocks.push(`element.style {\n  ${target.style.cssText}\n}`);
      return blocks.join('\n\n') || '/* No matching readable rules found */';
    };
    let cssMode = 'computed';
    const elImgs = [...el.querySelectorAll('img,svg,video')].filter(n => !U.isOwnUi(n)).slice(0, 12);
    const cssProps = ['width','height','display','padding','margin','font-family','font-size','font-weight','line-height','letter-spacing','color','background-color','border-radius','box-shadow'];
    const getTailwindCss = () => {
      const cls = [];
      const add = (p, val) => { if (val && val !== 'none' && val !== 'normal' && val !== '0px' && val !== 'rgba(0, 0, 0, 0)') cls.push(`${p}-[${String(val).replace(/\s+/g, '_')}]`); };
      if (cs.display && cs.display !== 'block') cls.push(cs.display === 'flex' ? 'flex' : cs.display === 'grid' ? 'grid' : cs.display === 'inline-flex' ? 'inline-flex' : cs.display);
      add('w', `${Math.round(r.width)}px`); add('h', `${Math.round(r.height)}px`);
      add('p', cs.padding); add('m', cs.margin);
      add('text', cs.fontSize); add('font', cs.fontWeight);
      add('leading', cs.lineHeight); add('tracking', cs.letterSpacing);
      const fgH = U.formatColor(cs.color, 'hex'); if (fgH) cls.push(`text-[${fgH}]`);
      const bgH = U.formatColor(cs.backgroundColor, 'hex'); if (bgH) cls.push(`bg-[${bgH}]`);
      add('rounded', cs.borderRadius);
      return `className="${cls.join(' ')}"`;
    };
    const getReactStyle = () => {
      const camel = p => p.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      const lines = cssProps.map(p => {
        const v = cs.getPropertyValue(p).trim();
        return v ? `  ${camel(p)}: ${JSON.stringify(v)},` : null;
      }).filter(Boolean);
      return `style={{\n${lines.join('\n')}\n}}`;
    };

    body.innerHTML = `
      <div class="pl-sp-sec">
        <div class="pl-sp-sec-title"><span>${U.escHtml(U.selectorOf(el))}</span><span>${Math.round(r.width)} × ${Math.round(r.height)}</span></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="pl-btn" id="pl-copy-sel">Copy Selector</button>
          <button class="pl-btn pl-btn-primary" id="pl-copy-figma-kiwi" title="Copy using the selected Figma format">Quick Copy</button>
          <button class="pl-btn" id="pl-copy-figma-json">For Plugin</button>
          <button class="pl-btn" id="pl-copy-figma-el">SVG</button>
        </div>
      </div>
      <div class="pl-sp-sec">
        <div class="pl-sp-sec-title"><span>Box Model</span><span>${Math.round(r.width)} × ${Math.round(r.height)}</span></div>
        <div class="pl-card-row"><span class="pl-card-k">Content</span><span class="pl-card-v">${Math.max(0, Math.round(r.width - (parseFloat(cs.borderLeftWidth)||0) - (parseFloat(cs.borderRightWidth)||0) - (parseFloat(cs.paddingLeft)||0) - (parseFloat(cs.paddingRight)||0)))} × ${Math.max(0, Math.round(r.height - (parseFloat(cs.borderTopWidth)||0) - (parseFloat(cs.borderBottomWidth)||0) - (parseFloat(cs.paddingTop)||0) - (parseFloat(cs.paddingBottom)||0)))}</span></div>
        <div class="pl-card-row"><span class="pl-card-k">Padding</span><span class="pl-card-v">${Math.round(parseFloat(cs.paddingTop)||0)} ${Math.round(parseFloat(cs.paddingRight)||0)} ${Math.round(parseFloat(cs.paddingBottom)||0)} ${Math.round(parseFloat(cs.paddingLeft)||0)}</span></div>
        <div class="pl-card-row"><span class="pl-card-k">Border</span><span class="pl-card-v">${Math.round(parseFloat(cs.borderTopWidth)||0)} ${Math.round(parseFloat(cs.borderRightWidth)||0)} ${Math.round(parseFloat(cs.borderBottomWidth)||0)} ${Math.round(parseFloat(cs.borderLeftWidth)||0)}</span></div>
        <div class="pl-card-row"><span class="pl-card-k">Margin</span><span class="pl-card-v">${Math.round(parseFloat(cs.marginTop)||0)} ${Math.round(parseFloat(cs.marginRight)||0)} ${Math.round(parseFloat(cs.marginBottom)||0)} ${Math.round(parseFloat(cs.marginLeft)||0)}</span></div>
        <div class="pl-card-row"><span class="pl-card-k">Sizing</span><span class="pl-card-v">${U.escHtml(cs.boxSizing)} · ${U.escHtml(cs.display)}</span></div>
      </div>
      ${exportHtml}
      <div class="pl-sp-sec">
        <div class="pl-sp-sec-title"><span>Typography</span><span>${U.escHtml(cs.fontSize)} / ${U.escHtml(cs.fontWeight)}</span></div>
        <div style="font-family:'${U.escAttr(elFont)}',sans-serif;font-size:${U.clamp(parseFloat(cs.fontSize)||16,12,28)}px;font-weight:${cs.fontWeight};padding:6px 8px;border-radius:7px;background:rgba(255,255,255,0.04);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${U.escHtml(elFont)} — Aa Bb Cc 0123</div>
      </div>
      <div class="pl-sp-sec" id="pl-el-anim-sec">
        <div class="pl-sp-sec-title"><span>Animations (${animInfo.anims.length})</span>
          <div style="display:flex;gap:4px">
            <button class="pl-btn" id="pl-el-anim-replay">Replay</button>
            <button class="pl-btn" id="pl-el-anim-rescan">Rescan</button>
            <button class="pl-btn pl-btn-primary" id="pl-el-anim-copy-all">Copy for AI</button>
          </div>
        </div>
        ${animInfo.anims.length ? animInfo.anims.map((a, i) => `
          <div class="pl-anim-card" data-el-anim="${i}" style="padding:7px;border-radius:8px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);margin-bottom:5px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
              <strong>${U.escHtml(a.name)}</strong>
              <button class="pl-btn" data-el-anim-copy="${i}">Copy AI</button>
            </div>
            <div style="color:#94a3b8;font-size:10.5px">${U.escHtml(a.source)} · ${U.escHtml(a.duration)} · delay ${U.escHtml(a.delay)} · ×${U.escHtml(a.iterations)} · ${U.escHtml(a.direction)} · ${U.escHtml(a.fill)}</div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:4px">${easingCurveSvg(a.easing)}<code style="font-size:10px;color:#93c5fd">${U.escHtml(a.easing)}</code></div>
            <details style="margin-top:4px"><summary style="cursor:pointer;font-size:10px;color:#93c5fd">Keyframes</summary><pre class="pl-code" style="max-height:120px;white-space:pre-wrap">${U.escHtml(a.keyframes || '/* no keyframes found */')}</pre></details>
          </div>`).join('') : '<p style="margin:0;color:#94a3b8">No animations on this element. Press Rescan after hovering or pausing the toolkit.</p>'}
        ${animInfo.transitions.length ? `<div style="margin-top:8px"><strong style="font-size:11px">Transitions</strong>${animInfo.transitions.map(t => `<div class="pl-card-row"><span class="pl-card-k">${U.escHtml(t.property)}</span><span class="pl-card-v">${U.escHtml(t.duration)} · ${U.escHtml(t.easing)} · ${U.escHtml(t.delay)}</span></div>`).join('')}</div>` : ''}
        ${animInfo.states.length ? `<div style="margin-top:8px"><strong style="font-size:11px">State styles</strong>${animInfo.states.map(s => `<details style="margin-top:4px"><summary style="cursor:pointer;font-size:10.5px;color:#93c5fd">:${U.escHtml(s.pseudo)}</summary><pre class="pl-code" style="white-space:pre-wrap">${U.escHtml(s.css)}</pre></details>`).join('')}</div>` : ''}
      </div>
      <div class="pl-sp-sec">
        <div class="pl-sp-sec-title"><span>Colors</span>
          <select id="pl-el-cfmt" class="pl-btn" style="padding:2px 6px;background:#1e293b;color:#f8fafc">
            <option value="hex" ${S.colorFmt==='hex'?'selected':''}>HEX</option>
            <option value="hexa" ${S.colorFmt==='hexa'?'selected':''}>HEXA</option>
            <option value="rgb" ${S.colorFmt==='rgb'?'selected':''}>RGB</option>
            <option value="rgba" ${S.colorFmt==='rgba'?'selected':''}>RGBA</option>
            <option value="hsl" ${S.colorFmt==='hsl'?'selected':''}>HSL</option>
            <option value="hsla" ${S.colorFmt==='hsla'?'selected':''}>HSLA</option>
          </select>
        </div>
        <div class="pl-card-row"><span class="pl-card-k">Text</span><span class="pl-card-v">${elFg ? `<span class="pl-swatch" style="background:${U.escAttr(elFg)}"></span>${U.escHtml(elFg)}` : 'transparent'}</span></div>
        <div class="pl-card-row"><span class="pl-card-k">Background</span><span class="pl-card-v">${elBg ? `<span class="pl-swatch" style="background:${U.escAttr(elBg)}"></span>${U.escHtml(elBg)}` : 'transparent'}</span></div>
        ${(() => {
          const all = collectElementColors(el);
          return all.length ? `<div class="pl-swatch-grid" style="margin-top:8px">${all.map(c => `<button class="pl-swatch-tile" data-el-color="${U.escAttr(U.formatColor(c.hex, S.colorFmt))}" title="${U.escAttr(c.label)}"><span class="pl-swatch-chip" style="background:${U.escAttr(c.hex)}"></span><span><strong>${U.escHtml(U.formatColor(c.hex, S.colorFmt))}</strong><br><span style="color:#94a3b8;font-size:9px">${U.escHtml(c.label)}</span></span></button>`).join('')}</div>` : '';
        })()}
      </div>
      ${elImgs.length ? `<div class="pl-sp-sec"><div class="pl-sp-sec-title"><span>Element Assets (${elImgs.length})</span></div><div class="pl-asset-grid">${elImgs.map(n => {
        if (n.tagName === 'VIDEO') {
          const vsrc = n.currentSrc || n.src || (n.querySelector('source') && n.querySelector('source').src) || '';
          return `<div class="pl-asset-card">${n.poster ? `<img src="${U.escAttr(n.poster)}" alt="">` : `<video src="${U.escAttr(vsrc)}" muted style="max-height:60px"></video>`}<span class="pl-badge">VIDEO</span></div>`;
        }
        const u = n.tagName === 'IMG' ? (n.currentSrc || n.src) : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(n))}`;
        return `<div class="pl-asset-card"><img src="${U.escAttr(u)}" alt=""><span class="pl-badge">${n.tagName}</span></div>`;
      }).join('')}</div></div>` : ''}
      ${elText ? `<div class="pl-sp-sec"><div class="pl-sp-sec-title"><span>Text Content</span><button class="pl-btn" id="pl-copy-txt">Copy</button></div><pre class="pl-code" style="max-height:90px;white-space:pre-wrap">${U.escHtml(elText)}</pre></div>` : ''}
      <div class="pl-sp-sec">
        <div class="pl-sp-sec-title"><span>CSS Inspector</span><button class="pl-btn" id="pl-copy-css">Copy</button></div>
        <div style="display:flex;gap:4px;flex-wrap:wrap">
          <button class="pl-btn pl-btn-primary" data-cmode="computed">Computed</button>
          <button class="pl-btn" data-cmode="source">Source Rules</button>
          <button class="pl-btn" data-cmode="tailwind">Tailwind</button>
          <button class="pl-btn" data-cmode="react">React</button>
        </div>
        <pre class="pl-code" id="pl-css-out">${U.escHtml(computedLines)}</pre>
      </div>
    `;

    const frame = body.querySelector('#pl-xp-frame');
    if (frame && lastExport) {
      const w = lastExport.model.width;
      const h = lastExport.model.height;
      const scale = Math.min(1, (body.clientWidth - 46) / Math.max(1, w));
      frame.style.width = `${w}px`; frame.style.height = `${h}px`;
      frame.style.transform = `scale(${scale})`;
      lastExport.renderIntoIframe(frame);
    }

    body.querySelector('#pl-copy-sel')?.addEventListener('click', () => { U.copyText(U.selectorOf(el, true)); showToast('Copied selector'); });
    body.querySelector('#pl-copy-figma-kiwi')?.addEventListener('click', () => runFigmaCopy(el, 'kiwi', false));
    body.querySelector('#pl-copy-figma-json')?.addEventListener('click', () => runFigmaCopy(el, 'json', false));
    body.querySelector('#pl-copy-figma-el')?.addEventListener('click', () => runFigmaCopy(el, 'svg', false));
    body.querySelector('#pl-copy-css')?.addEventListener('click', () => {
      const txt = body.querySelector('#pl-css-out')?.textContent || computedLines;
      U.copyText(txt); showToast(`Copied ${cssMode} CSS`);
    });
    body.querySelectorAll('[data-cmode]').forEach(b => b.addEventListener('click', () => {
      cssMode = b.dataset.cmode;
      body.querySelectorAll('[data-cmode]').forEach(x => x.classList.toggle('pl-btn-primary', x === b));
      const out = body.querySelector('#pl-css-out');
      if (out) out.textContent = cssMode === 'source' ? getMatchedSourceCss(el) : cssMode === 'tailwind' ? getTailwindCss() : cssMode === 'react' ? getReactStyle() : computedLines;
    }));
    body.querySelector('#pl-copy-txt')?.addEventListener('click', () => { U.copyText(elText); showToast('Copied text'); });
    body.querySelector('#pl-el-cfmt')?.addEventListener('change', e => { S.colorFmt = e.target.value; renderElementTab(body); });
    body.querySelectorAll('[data-el-color]').forEach(b => b.addEventListener('click', () => { U.copyText(b.dataset.elColor); showToast(`Copied ${b.dataset.elColor}`); }));
    body.querySelector('#pl-el-anim-replay')?.addEventListener('click', () => replayElementAnimations(el));
    body.querySelector('#pl-el-anim-rescan')?.addEventListener('click', () => renderElementTab(body));
    body.querySelector('#pl-el-anim-copy-all')?.addEventListener('click', () => { U.copyText(elementAnimationBrief(el, animInfo)); showToast('Copied animation brief'); });
    body.querySelectorAll('[data-el-anim-copy]').forEach(b => b.addEventListener('click', () => {
      const a = animInfo.anims[Number(b.dataset.elAnimCopy)];
      if (!a) return;
      U.copyText(elementAnimationBrief(el, { anims: [a], transitions: [], states: [] }));
      showToast(`Copied ${a.name} brief`);
    }));
    body.querySelector('#pl-xp-full')?.addEventListener('click', () => {
      if (!lastExport) return;
      let zoom = 0.75;
      let vp = 'desktop';
      const sizes = {
        desktop: [Number(lastExport.model.width) || 1024, Number(lastExport.model.height) || 768],
        tablet: [768, 1024],
        phone: [390, 844]
      };
      const drawModal = () => {
        const [vw, vh] = sizes[vp];
        xpModal.style.display = 'flex';
          const pvBg = U.effectiveBackdrop(el);
          const pvHex = pvBg ? U.toHex(pvBg, false) : '#1e293b';
          xpModal.innerHTML = `<div class="pl-modal-card" role="dialog" aria-modal="true" aria-label="Export live preview" style="width:min(1040px,95vw)">
          <div class="pl-sp-sec-title"><span>Export Live Preview · ${vp} ${vw}×${vh} (${Math.round(zoom*100)}%)</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${['phone','tablet','desktop'].map(k => `<button class="pl-btn ${vp===k?'pl-btn-primary':''}" data-xpm-vp="${k}">${k}</button>`).join('')}
              <button class="pl-btn" id="pl-xpm-out">−</button>
              <button class="pl-btn" id="pl-xpm-in">+</button>
              <button class="pl-btn" id="pl-xpm-close" aria-label="Close preview">✕</button>
            </div>
          </div>
          <div style="overflow:auto;max-height:74vh;background:#1e293b;padding:12px;border-radius:10px">
            <iframe id="pl-xpm-frame" style="width:${vw}px;height:${vh}px;border:0;transform:scale(${zoom});transform-origin:0 0;background:${pvHex}"></iframe>
          </div>
        </div>`;
        lastExport.renderIntoIframe(xpModal.querySelector('#pl-xpm-frame'));
        xpModal.querySelector('#pl-xpm-close').addEventListener('click', () => { xpModal.style.display = 'none'; });
        xpModal.querySelectorAll('[data-xpm-vp]').forEach(b => b.addEventListener('click', () => { vp = b.dataset.xpmVp; drawModal(); }));
        xpModal.querySelector('#pl-xpm-out').addEventListener('click', () => { zoom = U.clamp(zoom - 0.15, 0.25, 2); drawModal(); });
        xpModal.querySelector('#pl-xpm-in').addEventListener('click', () => { zoom = U.clamp(zoom + 0.15, 0.25, 2); drawModal(); });
      };
      drawModal();
    });
    body.querySelectorAll('[data-xp-fmt]').forEach(b => b.addEventListener('click', () => {
      S.exportFmt = b.dataset.xpFmt;
      try { chrome.storage.local.set({ pl_export_fmt: S.exportFmt }); } catch (_) {}
      renderElementTab(body);
    }));
    body.querySelector('#pl-xp-copy')?.addEventListener('click', () => { U.copyText(lastExport.text(S.exportFmt)); showToast(`Copied ${S.exportFmt} code`); });
    body.querySelector('#pl-xp-dl')?.addEventListener('click', () => {
      const f = lastExport.file(S.exportFmt);
      U.saveBlob(new Blob([f.text], { type: f.mime }), f.name);
      showToast(`Saved ${f.name}`);
    });
    body.querySelector('#pl-xp-grant')?.addEventListener('click', async () => {
      const prep = await window.PLExport.prepare(document);
      U.sendMsg({ type: 'PL_REQUEST_HOSTS', origins: prep.needs, purpose: 'styles' });
    });
  }

  function scanCssSheetInfo() {
    const vars = { base: {}, light: {}, dark: {} };
    const bpMap = new Map();
    const counts = { stylesheets: 0, rules: 0, mediaRules: 0, fontFaces: 0, keyframes: 0, blocked: 0 };
    const readable = sh => {
      if (window.PLExport && window.PLExport.readable) return window.PLExport.readable(sh);
      try { return sh.cssRules; } catch (_) { return null; }
    };
    const addBreakpoints = mediaText => {
      if (!mediaText) return;
      const re = /(min|max)-width:\s*([\d.]+)(px|em|rem)/gi;
      let m;
      while ((m = re.exec(mediaText))) {
        const px = Math.round(parseFloat(m[2]) * (/em/i.test(m[3]) ? 16 : 1));
        if (px < 240 || px > 4000) continue;
        const rec = bpMap.get(px) || { px, count: 0, minCount: 0, maxCount: 0 };
        rec.count++;
        if (m[1].toLowerCase() === 'min') rec.minCount++; else rec.maxCount++;
        bpMap.set(px, rec);
      }
    };
    function walk(rs, media = '') {
      if (!rs) return;
      for (const r of rs) {
        if (!r) continue;
        if (r.type === 4 && r.cssRules) {
          counts.mediaRules++;
          const mt = r.media?.mediaText || '';
          addBreakpoints(mt);
          walk(r.cssRules, `${media} ${mt}`.trim());
          continue;
        }
        if (r.type === 5 || r.constructor?.name === 'CSSFontFaceRule') { counts.fontFaces++; continue; }
        if (r.type === 7 || r.constructor?.name === 'CSSKeyframesRule') { counts.keyframes++; continue; }
        if (r.cssRules && r.type !== 1) { walk(r.cssRules, media); continue; }
        if (r.type !== 1 || !r.selectorText) continue;
        counts.rules++;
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
          (isDark ? vars.dark : isLight ? vars.light : vars.base)[name] = val;
        }
      }
    }
    const isOwnSheet = sh => {
      try {
        const href = sh.href || sh.ownerNode?.href || '';
        if (/^chrome-extension:\/\//i.test(href)) return true;
        if (String(sh.ownerNode?.id || '').startsWith('pl-')) return true;
      } catch (_) {}
      return false;
    };
    const sheets = [...(document.styleSheets || []), ...(document.adoptedStyleSheets || [])].filter(sh => !isOwnSheet(sh));
    counts.stylesheets = sheets.length;
    for (const sh of sheets) {
      if (sh.disabled) continue;
      const rs = readable(sh);
      if (!rs) { counts.blocked++; continue; }
      try { walk(rs); } catch (_) {}
    }
    let rootCs = null;
    try { rootCs = getComputedStyle(document.documentElement); } catch (_) {}
    const resolved = {};
    for (const kind of ['base', 'light', 'dark']) {
      resolved[kind] = Object.fromEntries(Object.entries(vars[kind]).map(([k, v]) => {
        let computed = v;
        if (kind !== 'dark' && rootCs) { try { computed = rootCs.getPropertyValue(k).trim() || v; } catch (_) {} }
        return [k, { raw: v, resolved: computed }];
      }));
    }
    return {
      vars: resolved,
      breakpoints: [...bpMap.values()].sort((a, b) => a.px - b.px),
      counts
    };
  }

  function collectMatchedCssRules(target) {
    const blocks = [];
    const readable = sh => (window.PLExport && window.PLExport.readable) ? window.PLExport.readable(sh) : (() => { try { return sh.cssRules; } catch (_) { return null; } })();
    const walk = (rs, media = '') => {
      for (const ru of rs || []) {
        if (blocks.length >= 40) return;
        if (ru.cssRules && ru.type !== 1) {
          const mt = ru.type === 4 ? `${media} ${ru.media?.mediaText || ''}`.trim() : media;
          walk(ru.cssRules, mt);
          continue;
        }
        if (ru.type !== 1 || !ru.selectorText) continue;
        try {
          if (!target.matches(ru.selectorText)) continue;
          const props = [];
          for (let i = 0; i < ru.style.length; i++) {
            const p = ru.style[i];
            props.push(`  ${p}: ${ru.style.getPropertyValue(p)};`);
          }
          if (props.length) blocks.push(`${media ? `@media ${media} ` : ''}${ru.selectorText} {\n${props.join('\n')}\n}`);
        } catch (_) {}
      }
    };
    for (const sh of [...(document.styleSheets || []), ...(document.adoptedStyleSheets || [])]) {
      if (sh.disabled) continue;
      try {
        const href = sh.href || sh.ownerNode?.href || '';
        if (/^chrome-extension:\/\//i.test(href) || String(sh.ownerNode?.id || '').startsWith('pl-')) continue;
      } catch (_) {}
      try { walk(readable(sh)); } catch (_) {}
    }
    if (target.style && target.style.cssText) blocks.push(`/* element.style */\n${target.style.cssText.replace(/;\s*/g, ';\n')}`);
    return blocks;
  }

  async function openResponsiveAt(width, height) {
    if (S.mode === 'figma') setElementCapture(false);
    const w = U.clamp(Math.round(Number(width) || 1024), 200, 3840);
    const h = U.clamp(Math.round(Number(height) || Math.min(1080, Math.max(600, Math.round(w * 0.75)))), 200, 3840);
    S.respOpen = true;
    frameInspectState = null;
    S.respUrl = location.href;
    S.respDevices = [{ name: `Breakpoint ${w}px`, width: w, height: h }];
    S.respZoom = 0.75;
    await U.sendMsg({ type: 'PL_ALLOW_FRAMING' });
    renderResponsive();
    syncToolbar();
    renderGrid();
  }

  function detectTech() {
    const urls = [...document.querySelectorAll('script[src], link[href]')].map(n => (n.src || n.href || '').toLowerCase());
    performance.getEntriesByType('resource').forEach(e => urls.push(e.name.toLowerCase()));
    const has = sub => urls.some(u => u.includes(sub));
    const found = [];
    if (document.getElementById('__NEXT_DATA__') || document.getElementById('__next') || has('/_next/')) found.push('Next.js');
    if (found.includes('Next.js') || document.querySelector('[data-reactroot]') || has('react-dom')) found.push('React');
    if (document.querySelector('[data-v-app]') || has('/vue.') || has('/vue@')) found.push('Vue.js');
    if (document.querySelector('[ng-version],[ng-app]')) found.push('Angular');
    if (has('tailwind') || getComputedStyle(document.documentElement).getPropertyValue('--tw-ring-offset-width')) found.push('Tailwind CSS');
    if (document.querySelector('meta[name="generator"][content*="WordPress"]') || has('wp-content')) found.push('WordPress');
    if (has('google-analytics') || has('googletagmanager')) found.push('Google Analytics');
    if (has('cloudflare') || has('/cdn-cgi/')) found.push('Cloudflare');
    if (has('hubspot') || has('hs-scripts')) found.push('HubSpot');
    if (has('adsbygoogle') || has('doubleclick.net')) found.push('Google Ads');
    if (has('core-js')) found.push('core-js');
    return found;
  }

  async function renderPageTab(body) {
    if (S.pageView === 'a11y') {
      clearAuditHighlights();
      const report = scanA11yPage();
      const data = serializeA11yReport(report);
      const scoreCls = report.score >= 90 ? 'pl-a11y-good' : report.score >= 70 ? 'pl-a11y-mid' : 'pl-a11y-bad';
      const catOrder = Object.keys(A11Y_CATS);
      const shown = report.findings.slice(0, 80);
      const sims = [['normal', 'Normal'], ['protanopia', 'Protanopia'], ['deuteranopia', 'Deuteranopia'], ['tritanopia', 'Tritanopia'], ['achromatopsia', 'Achromatopsia']];
      body.innerHTML = `
        <section class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Accessibility audit</span><button type="button" class="pl-btn" id="pl-a11y-rescan">Rescan</button></div>
          <div class="pl-a11y-score ${scoreCls}"><strong>${report.score}</strong><span>/100</span><div>${report.counts.error || 0} errors · ${report.counts.warning || 0} warnings</div></div>
          <div class="pl-a11y-cats">${catOrder.map(k => { const c = report.byCategory[k]; if (!c) return ''; return `<span class="pl-a11y-cat ${c.errors ? 'err' : c.warnings ? 'warn' : 'ok'}">${A11Y_CATS[k]} <b>${c.issues}</b></span>`; }).join('')}</div>
          <div class="pl-contrast-note">Contrast: ${report.contrast.failed} below AA · ${report.contrast.passed} pass · ${report.contrast.review} need review. Automated local checks only — manual keyboard and screen-reader testing still matter.</div>
        </section>
        <section class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Findings (${report.findings.length})</span><button type="button" class="pl-btn" id="pl-a11y-taborder">Show tab order</button></div>
          ${shown.length ? shown.map((f, i) => `<button type="button" class="pl-contrast-row pl-a11y-row" data-a11y-index="${i}">
            <span><strong><span class="pl-a11y-sev ${f.severity}">${f.severity}</span> ${U.escHtml(A11Y_CATS[f.category] || f.category)}</strong><small>${U.escHtml(f.message)}</small><small class="pl-a11y-sel">${U.escHtml(f.selector || f.text || '')}</small></span>
          </button>`).join('') : '<div class="pl-contrast-note">No automated issues found.</div>'}
          ${report.findings.length > shown.length ? `<div class="pl-contrast-note">Showing ${shown.length} of ${report.findings.length} findings. Export the report for the complete list.</div>` : ''}
        </section>
        <section class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Color vision</span><span style="color:#94a3b8;font-size:10px">live preview</span></div>
          <div class="pl-a11y-sims">${sims.map(([id, label]) => `<button type="button" class="pl-btn ${((!S.cbMode && id === 'normal') || S.cbMode === id) ? 'pl-btn-primary' : ''}" data-cb="${id}">${label}</button>`).join('')}</div>
          <div class="pl-contrast-note">Simulation filters the live page only; PixelLens controls stay readable.</div>
        </section>
        <section class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Export report</span></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <select id="pl-a11y-fmt" class="pl-btn" style="background:#1e293b;color:#f8fafc;flex:1">
              <option value="md">Markdown</option><option value="json">JSON</option><option value="html">HTML</option>
            </select>
            <button type="button" class="pl-btn" id="pl-a11y-copy">Copy</button>
            <button type="button" class="pl-btn pl-btn-primary" id="pl-a11y-dl">Download</button>
          </div>
        </section>`;
      body.querySelector('#pl-a11y-rescan').addEventListener('click', () => { renderPageTab(body); body.querySelector('#pl-a11y-rescan')?.focus(); });
      body.querySelectorAll('[data-a11y-index]').forEach(btn => btn.addEventListener('click', () => {
        const target = report.findings[Number(btn.dataset.a11yIndex)]?.el;
        if (!target || !target.isConnected) { showToast('Element is no longer on the page. Rescan to update.'); return; }
        if (window.innerWidth <= 640) {
          S.panelOpen = false;
          renderSidePanel();
          syncToolbar();
          if (figmaBar.style.display === 'flex') figTools.focus({ preventScroll: true });
        }
        target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const r = target.getBoundingClientRect();
        clearTimeout(paSpot._plContrastTimer);
        paSpot.style.cssText = `display:block;left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;`;
        paSpot._plContrastTimer = setTimeout(() => { paSpot.style.display = 'none'; }, 2200);
      }));
      let tabOrderOn = false;
      body.querySelector('#pl-a11y-taborder')?.addEventListener('click', e => {
        tabOrderOn = !tabOrderOn;
        clearAuditHighlights();
        if (tabOrderOn) {
          report.tabOrder.slice(0, 100).forEach(item => {
            if (!item.el.isConnected) return;
            const r = item.el.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) return;
            const badge = mk('div', '', 'pl-a11y-numbox');
            badge.dataset.n = String(item.index);
            badge.title = item.label || item.selector;
            badge.style.cssText = `left:${Math.max(0, r.left)}px;top:${Math.max(0, r.top)}px;width:${r.width}px;height:${r.height}px;`;
            auditHlLayer.appendChild(badge);
          });
          showToast(`Showing tab order for ${Math.min(report.tabOrder.length, 100)} element(s)`);
        }
        e.currentTarget.classList.toggle('pl-btn-primary', tabOrderOn);
      });
      body.querySelectorAll('[data-cb]').forEach(btn => btn.addEventListener('click', () => {
        const mode = btn.dataset.cb === 'normal' ? null : btn.dataset.cb;
        if ((!mode && !S.cbMode) || (mode && S.cbMode === mode)) clearColorBlind();
        else applyColorBlindness(mode);
        body.querySelectorAll('[data-cb]').forEach(b => {
          const id = b.dataset.cb;
          b.classList.toggle('pl-btn-primary', id === 'normal' ? !S.cbMode : S.cbMode === id);
        });
      }));
      const reportText = fmt => fmt === 'json' ? JSON.stringify(data, null, 2) + '\n' : fmt === 'html' ? a11yReportHtml(report) : a11yReportMarkdown(report);
      const fileBase = (location.hostname || 'page').replace(/[^a-z0-9.-]/gi, '-');
      body.querySelector('#pl-a11y-copy')?.addEventListener('click', async () => {
        const fmt = body.querySelector('#pl-a11y-fmt').value;
        const ok = await U.copyText(reportText(fmt));
        showToast(ok ? `Copied ${fmt.toUpperCase()} accessibility report` : 'Copy failed');
      });
      body.querySelector('#pl-a11y-dl')?.addEventListener('click', async () => {
        const fmt = body.querySelector('#pl-a11y-fmt').value;
        const mime = fmt === 'json' ? 'application/json' : fmt === 'html' ? 'text/html;charset=utf-8' : 'text/markdown;charset=utf-8';
        const ext = fmt === 'md' ? 'md' : fmt;
        const ok = await U.saveBlob(new Blob([reportText(fmt)], { type: mime }), `${fileBase}-accessibility.${ext}`);
        showToast(ok ? `Saved accessibility.${ext}` : 'Download failed');
      });
      return;
    }
    if (S.pageView === 'css') {
      const info = scanCssSheetInfo();
      const groups = [
        ['base', 'Base', info.vars.base],
        ['light', 'Light overrides', info.vars.light],
        ['dark', 'Dark overrides', info.vars.dark]
      ].filter(([, , obj]) => Object.keys(obj).length);
      const totalVars = groups.reduce((n, [, , obj]) => n + Object.keys(obj).length, 0);
      const bpList = info.breakpoints.map(b => ({
        ...b,
        label: [b.minCount ? `≥${b.px}px` : '', b.maxCount ? `≤${b.px}px` : ''].filter(Boolean).join(' / ') || `${b.px}px`
      }));
      const selEl = S.selectedEl && S.selectedEl.isConnected ? S.selectedEl : null;
      const matchedBlocks = selEl ? collectMatchedCssRules(selEl) : [];
      const cssText = groups.map(([kind, , obj]) => {
        const selector = kind === 'base' ? ':root' : kind === 'dark' ? '.dark, [data-theme="dark"]' : '.light, [data-theme="light"]';
        return `${selector} {\n${Object.entries(obj).map(([name, item]) => `  ${name}: ${item.raw};`).join('\n')}\n}`;
      }).join('\n\n') + (groups.length ? '\n' : '');
      const overflow = (() => {
        try {
          const vw = window.innerWidth;
          const sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth || 0);
          return { overflow: sw > vw + 2, sw, vw };
        } catch (_) { return null; }
      })();
      const varRow = (name, item) => {
        const c = U.parseColor(item.resolved || item.raw);
        const valText = item.resolved && item.resolved !== item.raw ? `${item.raw} → ${item.resolved}` : item.raw;
        return `<button type="button" class="pl-var-row" data-var-copy="var(${U.escAttr(name)})" data-var-search="${U.escAttr((name + ' ' + item.raw + ' ' + (item.resolved || '')).toLowerCase())}" title="Copy var(${U.escAttr(name)})">
          <span class="pl-var-name">${U.escHtml(name)}</span>
          ${c ? `<span class="pl-var-chip" style="background:${U.escAttr(U.toHex(c))}"></span>` : ''}
          <span class="pl-var-val">${U.escHtml(valText)}</span>
        </button>`;
      };
      body.innerHTML = `
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Stylesheet overview</span><span>${info.counts.stylesheets} sheet${info.counts.stylesheets === 1 ? '' : 's'}</span></div>
          <div class="pl-stat-row">
            <span class="pl-badge">${info.counts.rules} rules</span>
            <span class="pl-badge">${info.counts.mediaRules} @media</span>
            <span class="pl-badge">${info.counts.fontFaces} @font-face</span>
            <span class="pl-badge">${info.counts.keyframes} keyframes</span>
            ${overflow ? `<span class="pl-badge ${overflow.overflow ? 'pl-badge-bad' : 'pl-badge-ok'}">${overflow.overflow ? `Overflow +${overflow.sw - overflow.vw}px` : 'No horizontal overflow'}</span>` : ''}
          </div>
          ${info.counts.blocked ? `<div class="pl-contrast-note">${info.counts.blocked} stylesheet(s) were cross-origin and could not be read directly.</div>` : ''}
        </div>
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Breakpoints (${bpList.length})</span>${bpList.length ? '<button type="button" class="pl-btn" id="pl-css-bp-resp">Open Responsive</button>' : ''}</div>
          ${bpList.length ? `<div class="pl-bp-list">${bpList.map(b => `<button type="button" class="pl-btn pl-bp-chip" data-css-bp="${b.px}" title="Open Responsive at ${b.px}px (${b.count} rule${b.count === 1 ? '' : 's'})">${U.escHtml(b.label)}</button>`).join('')}</div>` : '<div class="pl-contrast-note">No readable @media width breakpoints found in stylesheets.</div>'}
        </div>
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>CSS Variables (${totalVars})</span><button type="button" class="pl-btn" id="pl-css-copy-vars" ${totalVars ? '' : 'disabled'}>Copy CSS</button></div>
          ${totalVars ? `<input id="pl-css-var-search" class="pl-input" type="search" placeholder="Filter variables…" aria-label="Filter CSS variables">
          <div id="pl-css-vars-list">${groups.map(([kind, label, obj]) => `<div class="pl-var-group" data-var-group="${kind}"><div class="pl-var-group-title">${label} (${Object.keys(obj).length})</div>${Object.entries(obj).map(([name, item]) => varRow(name, item)).join('')}</div>`).join('')}</div>` : '<div class="pl-contrast-note">No root-level CSS custom properties detected.</div>'}
        </div>
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Matched Rules</span>${selEl ? '<button type="button" class="pl-btn" id="pl-css-copy-rules">Copy</button>' : ''}</div>
          ${selEl ? `<div class="pl-contrast-note">Selected: <code>${U.escHtml(U.selectorOf(selEl))}</code>${matchedBlocks.length ? '' : ' — no matching stylesheet rules found.'}</div>${matchedBlocks.length ? `<pre class="pl-code" style="max-height:240px">${U.escHtml(matchedBlocks.join('\n\n'))}</pre>` : ''}` : '<div class="pl-contrast-note">Select an element with the Inspector (<kbd>1</kbd>), then reopen this tab to list its matching stylesheet rules.</div>'}
        </div>`;
      body.querySelectorAll('[data-css-bp]').forEach(btn => btn.addEventListener('click', () => {
        openResponsiveAt(Number(btn.dataset.cssBp));
      }));
      body.querySelector('#pl-css-bp-resp')?.addEventListener('click', () => {
        openResponsive();
      });
      body.querySelector('#pl-css-var-search')?.addEventListener('input', e => {
        const q = e.target.value.trim().toLowerCase();
        body.querySelectorAll('.pl-var-group').forEach(group => {
          let visible = 0;
          group.querySelectorAll('.pl-var-row').forEach(row => {
            const match = !q || (row.dataset.varSearch || '').includes(q);
            row.style.display = match ? '' : 'none';
            if (match) visible++;
          });
          group.style.display = visible ? '' : 'none';
        });
      });
      body.querySelector('#pl-css-copy-vars')?.addEventListener('click', () => {
        if (!cssText) return;
        U.copyText(cssText);
        showToast(`Copied ${totalVars} CSS variable(s)`);
      });
      body.querySelectorAll('[data-var-copy]').forEach(btn => btn.addEventListener('click', () => {
        U.copyText(btn.dataset.varCopy);
        showToast(`Copied ${btn.dataset.varCopy}`);
      }));
      body.querySelector('#pl-css-copy-rules')?.addEventListener('click', () => {
        if (!matchedBlocks.length) return;
        U.copyText(matchedBlocks.join('\n\n'));
        showToast(`Copied ${matchedBlocks.length} matched rule(s)`);
      });
      return;
    }
    if (S.pageView === 'contrast') {
      const results = [], limit = 5000, shown = 100;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
        acceptNode: el => U.isOwnUi(el) || el.matches('script,style,template,noscript,select,svg')
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
      });
      let el, visited = 0;
      while (visited < limit && (el = walker.nextNode())) {
        visited++;
        const text = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.nodeValue).join(' ').trim();
        if (!text || !el.getClientRects().length || el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) continue;
        const css = getComputedStyle(el);
        if (css.visibility !== 'visible' || Number(css.opacity) === 0) continue;
        results.push({ el, text: text.replace(/\s+/g, ' ').slice(0, 90), contrast: U.textContrast(el) });
      }
      const failures = results.filter(r => r.contrast?.label === 'Fail').length;
      const unknown = results.filter(r => !r.contrast).length;
      const order = contrast => contrast?.label === 'Fail' ? 0 : contrast ? 2 : 1;
      results.sort((a, b) => order(a.contrast) - order(b.contrast) || (a.contrast?.ratio ?? 0) - (b.contrast?.ratio ?? 0));
      const capped = visited === limit && !!walker.nextNode();
      body.innerHTML = `<section class="pl-sp-sec">
        <div class="pl-sp-sec-title"><span>Text contrast</span><button type="button" class="pl-btn" id="pl-contrast-rescan">Rescan</button></div>
        <div id="pl-contrast-summary" role="status">${failures} below AA &middot; ${results.length - failures - unknown} meet AA &middot; ${unknown} need review</div>
        <div class="pl-contrast-note">Estimates for page text on solid backgrounds, not a full WCAG audit. Images, gradients, and overlapping layers may need manual review.${capped ? ` Scanned the first ${limit} elements.` : ''}${results.length > shown ? ` Showing ${shown} of ${results.length} text elements.` : ''}</div>
        ${results.slice(0, shown).map(({ el, text, contrast }, i) => `<button type="button" class="pl-contrast-row" data-contrast-index="${i}">
          <span><strong>${U.escHtml(text)}</strong><small>${U.escHtml(U.selectorOf(el))}</small></span>
          <span class="${contrast?.cls || ''}">${contrast ? `${contrast.ratio.toFixed(2)}:1 &middot; ${contrast.label}` : 'Needs review'}</span>
        </button>`).join('') || '<div class="pl-contrast-note">No visible text elements found.</div>'}
      </section>`;
      body.querySelector('#pl-contrast-rescan').addEventListener('click', () => {
        renderPageTab(body);
        body.querySelector('#pl-contrast-rescan').focus();
      });
      body.querySelectorAll('[data-contrast-index]').forEach(btn => btn.addEventListener('click', () => {
        const target = results[Number(btn.dataset.contrastIndex)].el;
        if (!target.isConnected) { showToast('Text is no longer on the page. Rescan to update.'); return; }
        if (window.innerWidth <= 640) {
          S.panelOpen = false;
          renderSidePanel();
          syncToolbar();
          if (figmaBar.style.display === 'flex') figTools.focus({ preventScroll: true });
        }
        target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const r = target.getBoundingClientRect();
        clearTimeout(paSpot._plContrastTimer);
        paSpot.style.cssText = `display:block;left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;`;
        paSpot._plContrastTimer = setTimeout(() => { paSpot.style.display = 'none'; }, 2200);
      }));
    } else if (S.pageView === 'overview') {
      const getMeta = sel => document.querySelector(sel)?.getAttribute('content') || '';
      const ogImg = getMeta('meta[property="og:image:secure_url"]') || getMeta('meta[property="og:image"]') || getMeta('meta[name="twitter:image"]');
      const ogTitle = getMeta('meta[property="og:title"]') || getMeta('meta[name="twitter:title"]') || document.title;
      const ogDesc = getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]') || getMeta('meta[name="twitter:description"]');
      const socialCards = [
        { key: 'Facebook', img: getMeta('meta[property="og:image:secure_url"]') || getMeta('meta[property="og:image"]'), title: getMeta('meta[property="og:title"]') || document.title, desc: getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]') },
        { key: 'LinkedIn', img: getMeta('meta[property="og:image:secure_url"]') || getMeta('meta[property="og:image"]'), title: getMeta('meta[property="og:title"]') || document.title, desc: getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]') },
        { key: 'X', img: getMeta('meta[name="twitter:image"]') || getMeta('meta[property="og:image"]'), title: getMeta('meta[name="twitter:title"]') || getMeta('meta[property="og:title"]') || document.title, desc: getMeta('meta[name="twitter:description"]') || getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]') }
      ];
      const metaBlock = [
        `<title>${document.title}</title>`,
        getMeta('meta[name="description"]') ? `<meta name="description" content="${getMeta('meta[name="description"]')}">` : '/* description missing */',
        document.querySelector('link[rel="canonical"]')?.href ? `<link rel="canonical" href="${document.querySelector('link[rel="canonical"]').href}">` : '/* canonical missing */',
        getMeta('meta[property="og:title"]') ? `<meta property="og:title" content="${getMeta('meta[property="og:title"]')}">` : '',
        getMeta('meta[property="og:image"]') ? `<meta property="og:image" content="${getMeta('meta[property="og:image"]')}">` : ''
      ].filter(Boolean).join('\n');

      const res = performance.getEntriesByType('resource');
      const buckets = { doc: 0, img: 0, script: 0, style: 0, font: 0, other: 0 };
      const nav = performance.getEntriesByType('navigation')[0];
      buckets.doc = nav ? (nav.transferSize || nav.encodedBodySize || 0) : document.documentElement.outerHTML.length;
      for (const e of res) {
        const sz = e.transferSize || e.encodedBodySize || e.decodedBodySize || 0;
        const t = e.initiatorType;
        if (t === 'img' || /\.(png|jpe?g|webp|svg|gif|avif)(\?|$)/i.test(e.name)) buckets.img += sz;
        else if (t === 'script' || /\.m?js(\?|$)/i.test(e.name)) buckets.script += sz;
        else if (t === 'css' || /\.css(\?|$)/i.test(e.name)) buckets.style += sz;
        else if (/\.(woff2?|ttf|otf)(\?|$)/i.test(e.name)) buckets.font += sz;
        else buckets.other += sz;
      }
      const totalBytes = Object.values(buckets).reduce((a, b) => a + b, 0) || 1;
      const bColors = { doc: '#f87171', img: '#fb923c', script: '#fbbf24', style: '#60a5fa', font: '#34d399', other: '#94a3b8' };
      const tech = detectTech();
      body.innerHTML = `
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Site Capture</span><span style="display:inline-flex;gap:5px"><button type="button" class="pl-btn" id="pl-send-agent">Send to Agent</button><button type="button" class="pl-btn pl-btn-primary" id="pl-open-site-capture">Capture site…</button></span></div>
          <div class="pl-contrast-note">${S.siteCapture ? `Last scan: ${S.siteCapture.pages.filter(p => p.status === 'ok').length} page(s) merged · ${S.siteCapture.unified.palette.length} colors · ${S.siteCapture.unified.fonts.length} fonts` : 'Scan same-origin pages on this site and merge their colors, type, spacing, and tokens into one design system.'}</div>
        </div>
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>QA Tools</span></div>
          <div class="pl-site-actions wrap">
            <button type="button" class="pl-btn" id="pl-open-visual-diff">Visual Diff</button>
            <button type="button" class="pl-btn" id="pl-open-live-edit">Live Edit</button>
            <button type="button" class="pl-btn pl-btn-primary" id="pl-open-qa-report">QA Report</button>
          </div>
        </div>
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Social Preview</span><span style="color:#94a3b8;font-size:10px">Facebook · LinkedIn · X</span></div>
          <div class="pl-social-grid">${socialCards.map((c, i) => `
            <div class="pl-social-card">
              <div class="pl-social-head">${U.escHtml(c.key)}</div>
              ${c.img ? `<img src="${U.escAttr(c.img)}" alt="${U.escAttr(c.key)} preview" loading="lazy">` : '<div class="pl-social-empty">No image meta</div>'}
              <strong>${U.escHtml(c.title)}</strong>
              <span>${U.escHtml(c.desc || 'No description meta')}</span>
              <button class="pl-btn" data-social-img="${i}" ${c.img ? '' : 'disabled'}>Copy image</button>
            </div>`).join('')}</div>
        </div>
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Page Weight</span><span>${(totalBytes / 1024).toFixed(1)} KB (${res.length} files)</span></div>
          <div class="pl-weight-bar">${Object.entries(buckets).filter(([,v])=>v>0).map(([k,v])=>`<div title="${k}: ${(v/1024).toFixed(1)}KB" style="width:${Math.max(2, (v/totalBytes)*100)}%;background:${bColors[k]}"></div>`).join('')}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;font-size:10px;color:#94a3b8">${Object.entries(buckets).filter(([,v])=>v>0).map(([k,v])=>`<span><span class="pl-swatch" style="background:${bColors[k]}"></span>${k} ${(v/1024).toFixed(0)}K</span>`).join('')}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px">${tech.map(t => `<span class="pl-badge">${U.escHtml(t)}</span>`).join('') || '<span style="color:#94a3b8">No signatures matched</span>'}</div>
        </div>
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Meta Tags</span><button class="pl-btn" id="pl-copy-meta">Copy</button></div>
          <pre class="pl-code">${U.escHtml(metaBlock)}</pre>
        </div>
        <div class="pl-sp-sec" id="pl-offgrid-sec">
          <div class="pl-sp-sec-title">
            <span>Off-grid Audit</span>
            <span style="display:inline-flex;gap:4px">
              <button type="button" class="pl-btn ${S.auditStep === 4 ? 'pl-btn-primary' : ''}" data-og-step="4">4px</button>
              <button type="button" class="pl-btn ${S.auditStep === 8 ? 'pl-btn-primary' : ''}" data-og-step="8">8px</button>
            </span>
          </div>
          <div id="pl-offgrid-list"></div>
        </div>`;
      const ogList = body.querySelector('#pl-offgrid-list');
      const renderOffGrid = () => {
        const items = scanOffGrid(S.auditStep);
        if (!items.length) { ogList.innerHTML = `<div class="pl-contrast-note">All scanned spacing & radii align to the ${S.auditStep}px grid.</div>`; return; }
        ogList.innerHTML = items.map(it => `<button type="button" class="pl-contrast-row" data-og-val="${it.val}">
          <span><strong>${it.val}px</strong> <small>(${it.count} uses)</small></span>
          <span class="pl-offgrid-badge">off ${S.auditStep}px</span>
        </button>`).join('');
        ogList.querySelectorAll('[data-og-val]').forEach(btn => btn.addEventListener('click', () => {
          const val = Number(btn.dataset.ogVal);
          if (S.auditHlVal === val) { clearAuditHighlights(); return; }
          clearAuditHighlights();
          S.auditHlVal = val;
          const match = items.find(i => i.val === val);
          if (!match) return;
          for (const el of match.els) {
            if (!el.isConnected) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            const bx = mk('div', '', 'pl-audit-box');
            bx.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`;
            auditHlLayer.appendChild(bx);
          }
          if (match.els[0]?.isConnected) match.els[0].scrollIntoView({ block: 'center', behavior: 'instant' });
          showToast(`Highlighted ${match.els.length} element(s) using ${val}px`);
        }));
      };
      renderOffGrid();
      body.querySelectorAll('[data-og-step]').forEach(btn => btn.addEventListener('click', () => {
        S.auditStep = Number(btn.dataset.ogStep);
        clearAuditHighlights();
        body.querySelectorAll('[data-og-step]').forEach(b => b.classList.toggle('pl-btn-primary', Number(b.dataset.ogStep) === S.auditStep));
        renderOffGrid();
      }));
      body.querySelector('#pl-open-site-capture')?.addEventListener('click', openSiteCapture);
      body.querySelector('#pl-send-agent')?.addEventListener('click', () => pushAgentContext('page'));
      body.querySelector('#pl-open-visual-diff')?.addEventListener('click', openVisualDiff);
      body.querySelector('#pl-open-live-edit')?.addEventListener('click', openLiveEdit);
      body.querySelector('#pl-open-qa-report')?.addEventListener('click', openQaReport);
      body.querySelector('#pl-copy-meta')?.addEventListener('click', () => { U.copyText(metaBlock); showToast('Copied meta tags'); });
      body.querySelectorAll('[data-social-img]').forEach(b => b.addEventListener('click', async () => {
        const c = socialCards[Number(b.dataset.socialImg)];
        if (!c || !c.img) return;
        try {
          const r = await fetch(c.img, { mode: 'cors', credentials: 'omit' });
          const blob = await r.blob();
          const bmp = await createImageBitmap(blob);
          const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
          cv.getContext('2d').drawImage(bmp, 0, 0);
          const png = await new Promise(res => cv.toBlob(res, 'image/png'));
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
          showToast(`Copied ${c.key} image as PNG`);
        } catch (_) {
          await U.copyText(c.img);
          showToast(`Copied ${c.key} image URL`);
        }
      }));
      return;
    }

    if (S.pageView === 'colors') {
      const seen = new Map();
      const els = document.body.getElementsByTagName('*');
      for (let i = 0; i < Math.min(els.length, 4000) && seen.size < 36; i++) {
        const el = els[i];
        if (U.isOwnUi(el)) continue;
        const cs = getComputedStyle(el);
        for (const raw of [cs.color, cs.backgroundColor, parseFloat(cs.borderTopWidth) > 0 ? cs.borderTopColor : null]) {
          const c = U.parseColor(raw);
          if (!c || c.a <= 0.02) continue;
          const hex = U.toHex(c);
          if (!seen.has(hex)) seen.set(hex, { hex, c, name: U.colorName(c) });
        }
      }
      const list = [...seen.values()];
      body.innerHTML = `
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Page Palette (${list.length})</span><button class="pl-btn pl-btn-primary" id="pl-open-dmd">Get DESIGN.md</button></div>
          <div class="pl-swatch-grid">${list.map(it => `<button class="pl-swatch-tile" data-hex="${it.hex}" title="${U.escAttr(it.name)}"><span class="pl-swatch-chip" style="background:${it.hex}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><strong>${it.hex}</strong><br><span style="color:#94a3b8;font-size:9.5px">${it.name}</span></span></button>`).join('')}</div>
          ${(() => {
            const SHADES = [50,100,200,300,400,500,600,700,800,900,950];
            const slices = new Map();
            for (const it of list) {
              const c = U.parseColor(it.hex); if (!c) continue;
              const r = c.r / 255, g = c.g / 255, b = c.b / 255;
              const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
              const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
              let h = 0;
              if (d) { if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60; else if (mx === g) h = ((b - r) / d + 2) * 60; else h = ((r - g) / d + 4) * 60; }
              const bucket = s < 0.08 ? -1 : Math.floor(h / 20);
              const shadeIdx = U.clamp(Math.round((1 - l) * (SHADES.length - 1)), 0, SHADES.length - 1);
              const row = slices.get(bucket) || new Array(SHADES.length).fill(null);
              if (!row[shadeIdx]) row[shadeIdx] = it.hex;
              slices.set(bucket, row);
            }
            const rowsHtml = [...slices.entries()].sort((a, b) => a[0] - b[0]).map(([b, row]) => {
              const lbl = b < 0 ? 'Neutral' : `${b * 20}°`;
              return `<div style="display:grid;grid-template-columns:46px repeat(11,1fr);gap:2px;align-items:center"><span style="font-size:9px;color:#94a3b8">${lbl}</span>${row.map((hex, si) => hex ? `<button data-hex="${hex}" title="${lbl} ${SHADES[si]}: ${hex}" style="height:14px;border-radius:3px;border:1px solid rgba(255,255,255,0.12);background:${hex};cursor:pointer;padding:0"></button>` : `<span style="height:14px;border-radius:3px;background:rgba(255,255,255,0.03)"></span>`).join('')}</div>`;
            }).join('');
            return `<details style="margin-top:6px"><summary style="cursor:pointer;font-size:11px;color:#93c5fd">18-Hue × Shade Matrix (50–950)</summary><div style="display:flex;flex-direction:column;gap:3px;margin-top:6px"><div style="display:grid;grid-template-columns:46px repeat(11,1fr);gap:2px;font-size:8px;color:#64748b;text-align:center"><span></span>${SHADES.map(sh => `<span>${sh}</span>`).join('')}</div>${rowsHtml}</div></details>`;
          })()}
          <div style="display:flex;gap:6px">
            <select id="pl-pal-fmt" class="pl-btn" style="background:#1e293b;color:#f8fafc;flex:1">
              <option value="css">CSS Variables</option>
              <option value="tailwind4">Tailwind v4 (@theme)</option>
              <option value="tailwind3">Tailwind v3</option>
              <option value="json">W3C Design Tokens JSON</option>
              <option value="figma">Figma Swatches SVG</option>
            </select>
            <button class="pl-btn pl-btn-primary" id="pl-copy-all-vars">Copy</button>
          </div>
        </div>`;
      body.querySelectorAll('[data-hex]').forEach(b => b.addEventListener('click', () => { U.copyText(b.dataset.hex); showToast(`Copied ${b.dataset.hex}`); }));
      body.querySelector('#pl-copy-all-vars')?.addEventListener('click', () => {
        const fmt = body.querySelector('#pl-pal-fmt').value;
        U.copyText(U.paletteToCode(list, fmt));
        showToast(`Copied ${fmt} palette`);
      });
      body.querySelector('#pl-open-dmd')?.addEventListener('click', openDesignMdModal);
      return;
    }

    if (S.pageView === 'fonts') {
      const fams = new Map();
      const els = document.body.getElementsByTagName('*');
      for (let i = 0; i < Math.min(els.length, 12000); i++) {
        const el = els[i];
        if (U.isOwnUi(el) || el.tagName === 'SVG') continue;
        let hasText = false;
        for (const ch of el.childNodes) if (ch.nodeType === 3 && ch.textContent.trim()) { hasText = true; break; }
        if (!hasText) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || !el.getClientRects().length) continue;
        const name = U.estimateFontFamily(cs, el.textContent);
        if (!name) continue;
        const cur = fams.get(name) || { name, weights: new Set(), count: 0 };
        cur.weights.add(cs.fontWeight); cur.count++;
        fams.set(name, cur);
      }
      const list = [...fams.values()].sort((a, b) => b.count - a.count).slice(0, 50);
      const gfRes = await U.sendMsg({ type: 'PL_GOOGLE_FONTS', names: list.map(f => f.name) });
      const gfMap = (gfRes && gfRes.found) || {};
      body.innerHTML = `<div class="pl-sp-sec"><div class="pl-sp-sec-title"><span>Fonts (${list.length})</span><button class="pl-btn" id="pl-clear-track">Clear Track</button></div><p>Estimated from font metrics. Individual glyphs may use fallbacks.</p>` +
        list.map((f, idx) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.06)">
            <div><strong>${U.escHtml(f.name)}</strong> ${gfMap[f.name] ? '<span class="pl-badge">Google</span>' : ''}<div style="color:#94a3b8;font-size:10.5px">${f.count} nodes · w: ${[...f.weights].sort().join(', ')}</div></div>
            <div style="display:flex;gap:4px">
              <button class="pl-btn" data-track="${U.escAttr(f.name)}">Track</button>
              <button class="pl-btn" data-fdet="${idx}">Details</button>
            </div>
          </div>`).join('') + '</div>';
      body.querySelectorAll('[data-track]').forEach(b => b.addEventListener('click', () => trackFont(b.dataset.track)));
      body.querySelector('#pl-clear-track')?.addEventListener('click', clearFontTrack);
      body.querySelectorAll('[data-fdet]').forEach(b => b.addEventListener('click', () => {
        const f = list[Number(b.dataset.fdet)];
        const gfName = gfMap[f.name];
        const link = gfName
          ? `https://fonts.google.com/specimen/${encodeURIComponent(gfName).replace(/%20/g,'+')}`
          : `https://www.google.com/search?q=${encodeURIComponent(`"${f.name}" font`)}`;
        fontModal.style.display = 'flex';
        const glyphs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%&*()_+-=[]{}|;:,.<>?/';
        const ffRules = [];
        try {
          for (const sh of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
            let rs; try { rs = sh.cssRules; } catch (_) { continue; }
            for (const ru of rs || []) {
              if (ru.type === 5 && (ru.style.fontFamily || '').toLowerCase().includes(f.name.toLowerCase())) {
                ffRules.push(`@font-face {\n  font-family: ${ru.style.fontFamily};\n  font-weight: ${ru.style.fontWeight || 'normal'};\n  font-style: ${ru.style.fontStyle || 'normal'};\n  font-display: ${ru.style.fontDisplay || 'auto'};\n}`);
              }
            }
          }
        } catch (_) {}
        fontModal.innerHTML = `<div class="pl-modal-card" role="dialog" aria-modal="true" aria-label="Font details">
          <div class="pl-sp-sec-title"><span>${U.escHtml(f.name)}</span><button class="pl-btn" id="pl-fm-close" aria-label="Close font details">✕</button></div>
          <div style="display:flex;gap:6px;align-items:center">
            <button class="pl-btn pl-btn-primary" data-fmtab="type">Type</button>
            <button class="pl-btn" data-fmtab="glyphs">Glyphs</button>
            <button class="pl-btn" data-fmtab="styles">Styles (${ffRules.length})</button>
            <a class="pl-btn pl-btn-primary" style="margin-left:auto" href="${link}" target="_blank" rel="noopener">${gfName ? 'Open in Google Fonts' : 'Search Font'}</a>
          </div>
          <div id="pl-fm-type">
            <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
              <input id="pl-fm-sz" type="range" min="12" max="140" value="36" style="flex:1">
              <span id="pl-fm-szv">36px</span>
            </div>
            <div id="pl-fm-prev" contenteditable="true" style="font-family:'${U.escAttr(f.name)}',sans-serif;font-size:36px;padding:12px;border-radius:8px;background:rgba(255,255,255,0.04);min-height:90px">The quick brown fox jumps over the lazy dog 0123456789</div>
          </div>
          <div id="pl-fm-glyphs" style="display:none;grid-template-columns:repeat(auto-fill,minmax(30px,1fr));gap:4px;max-height:240px;overflow:auto;font-family:'${U.escAttr(f.name)}',sans-serif">
            ${[...glyphs].map(ch => `<div style="display:grid;place-items:center;height:30px;border-radius:6px;background:rgba(255,255,255,0.05);font-size:15px">${U.escHtml(ch)}</div>`).join('')}
          </div>
          <pre id="pl-fm-styles" class="pl-code" style="display:none;max-height:240px">${U.escHtml(ffRules.length ? ffRules.join('\n\n') : `/* No readable @font-face rules found for ${f.name} */\n/* Weights observed on page: ${[...f.weights].sort().join(', ')} */`)}</pre>
          <div style="color:#94a3b8;font-size:11.5px">Weights used: ${[...f.weights].sort().join(', ')} · Nodes: ${f.count}</div>
        </div>`;
        fontModal.querySelector('#pl-fm-close').addEventListener('click', () => { fontModal.style.display = 'none'; });
        fontModal.querySelectorAll('[data-fmtab]').forEach(tb => tb.addEventListener('click', () => {
          const id = tb.dataset.fmtab;
          fontModal.querySelectorAll('[data-fmtab]').forEach(x => x.classList.toggle('pl-btn-primary', x === tb));
          fontModal.querySelector('#pl-fm-type').style.display = id === 'type' ? 'block' : 'none';
          fontModal.querySelector('#pl-fm-glyphs').style.display = id === 'glyphs' ? 'grid' : 'none';
          fontModal.querySelector('#pl-fm-styles').style.display = id === 'styles' ? 'block' : 'none';
        }));
        fontModal.querySelector('#pl-fm-sz').addEventListener('input', e => {
          fontModal.querySelector('#pl-fm-prev').style.fontSize = `${e.target.value}px`;
          fontModal.querySelector('#pl-fm-szv').textContent = `${e.target.value}px`;
        });
      }));
      return;
    }

    if (S.pageView === 'media') {
      const imgs = U.collectPageAssets();
      body.innerHTML = `
        <div class="pl-sp-sec">
          <div class="pl-sp-sec-title"><span>Media (${imgs.length})</span><button class="pl-btn pl-btn-primary" id="pl-zip-media">Download ZIP</button></div>
          <p>Includes CSS background images. Up to 300 assets per scan.</p>
          <div class="pl-asset-grid">${imgs.map((a, idx) => `
            <div class="pl-asset-card">
              <img data-prev="${idx}" src="${U.escAttr(a.type==='VIDEO'?(a.poster||''):a.url)}" alt="" style="cursor:pointer">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span class="pl-badge">${a.hidden ? 'Hidden' : a.type}</span>
                <button class="pl-btn" data-download-asset="${idx}">Save</button>
                ${a.type === 'SVG' ? `<button class="pl-btn" data-cp-svg="${idx}">SVG</button>` : ''}
              </div>
            </div>`).join('')}
          </div>
        </div>`;
      body.querySelectorAll('[data-prev]').forEach(im => im.addEventListener('click', () => {
        const a = imgs[Number(im.dataset.prev)];
        assetModal.style.display = 'flex';
        assetModal.innerHTML = `<div class="pl-modal-card" role="dialog" aria-modal="true" aria-label="Asset preview">
          <div class="pl-sp-sec-title"><span>${U.escHtml(a.name || U.realFileName(a.url))}</span><button class="pl-btn" id="pl-am-close" aria-label="Close asset preview">✕</button></div>
          ${a.type==='VIDEO' ? `<video src="${U.escAttr(a.url)}" controls style="max-height:60vh;width:100%"></video>` : `<img src="${U.escAttr(a.url)}" style="max-height:60vh;object-fit:contain;background:#07090e;border-radius:8px">`}
        </div>`;
        assetModal.querySelector('#pl-am-close').addEventListener('click', () => { assetModal.style.display = 'none'; });
      }));
      body.querySelectorAll('[data-cp-svg]').forEach(b => b.addEventListener('click', () => { U.copyText(imgs[Number(b.dataset.cpSvg)].raw); showToast('Copied SVG'); }));
      async function assetFile(a, idx) {
        if (a.type === 'SVG') return { name: a.name, blob: new Blob([a.raw], { type: 'image/svg+xml' }) };
        let blob;
        try {
          const r = await fetch(a.url, { mode: 'cors', credentials: 'omit' });
          if (!r.ok) throw new Error('Asset could not be downloaded');
          blob = await r.blob();
        } catch (err) {
          const result = await U.sendMsg({ type: 'PL_IMG_FETCH', url: a.url });
          if (!result?.ok || !result.data) throw err;
          blob = await (await fetch(result.data)).blob();
        }
        const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/gif': 'gif', 'video/mp4': 'mp4' })[blob.type.split(';')[0]] || 'bin';
        return { name: a.name || U.realFileName(a.url, `asset-${idx + 1}.${ext}`), blob };
      }
      body.querySelectorAll('[data-download-asset]').forEach(b => b.addEventListener('click', async () => {
        const idx = Number(b.dataset.downloadAsset);
        try { const file = await assetFile(imgs[idx], idx); await U.saveBlob(file.blob, file.name); showToast('Asset saved'); }
        catch (_) { showToast('This asset could not be downloaded'); }
      }));
      body.querySelector('#pl-zip-media')?.addEventListener('click', async () => {
        showToast('Packing ZIP…', 4000);
        const files = [];
        for (let i = 0; i < imgs.length; i++) {
          const a = imgs[i];
          try { files.push(await assetFile(a, i)); } catch (_) {}
        }
        if (!files.length) { showToast('No readable assets to zip'); return; }
        await U.saveBlob(await U.buildZip(files), `${location.hostname}-media.zip`);
        showToast(`Saved ${files.length} of ${imgs.length} files in ZIP`);
      });
      return;
    }

    if (S.pageView === 'anims') {
      const anims = [];
      const seen = new Set();
      const grab = () => {
        (document.getAnimations ? document.getAnimations() : []).forEach(a => {
          if (anims.length >= 60) return;
          const el = a.effect && a.effect.target;
          if (!el || U.isOwnUi(el)) return;
          const r = el.getBoundingClientRect();
          if (r.width < 24 && r.height < 24) return;
          const timing = a.effect.getComputedTiming ? a.effect.getComputedTiming() : {};
          const name = a.animationName || a.id || 'WAAPI';
          const dur = Number(timing.duration) || 0;
          const delay = Number(timing.delay) || 0;
          // Filter out slideshow timer bars (thin & >= 2.5s) and tiny spinners
          if (Math.min(r.width, r.height) <= 6 && dur >= 2500) return;
          if (Math.max(r.width, r.height) < 32 && timing.iterations === Infinity && /spin|rotat|turn/i.test(name)) return;
          const sigKey = `${el.parentElement ? el.parentElement.tagName : 'root'}:${name}:${dur}`;
          const elKey = `${sigKey}:${el.getAttribute('class') || ''}:${Math.round(r.top)}:${Math.round(r.left)}`;
          if (seen.has(elKey)) return;
          seen.add(elKey);
          const kfs = a.effect.getKeyframes ? a.effect.getKeyframes() : [];
          const cs = getComputedStyle(el);
          const vars = {};
          const mVars = [...new Set((JSON.stringify(kfs).match(/--[\w-]+/g) || []))].slice(0, 8);
          mVars.forEach(vn => { const vv = cs.getPropertyValue(vn).trim(); if (vv) vars[vn] = vv; });
          const existing = anims.find(x => x.sigKey === sigKey && x.elParent === el.parentElement);
          if (existing) {
            existing.members++;
            existing.delays.push(delay);
            return;
          }
          anims.push({
            sigKey, el, elParent: el.parentElement, members: 1, delays: [delay],
            tag: U.selectorOf(el), name, duration: dur,
            easing: timing.easing || 'linear', iterations: timing.iterations,
            timeline: a.timeline && a.timeline !== document.timeline ? 'scroll-linked' : 'time',
            kfs, vars
          });
        });
      };
      grab();
      const cards = anims.slice(0, 30);
      const staggerOf = a => {
        if (a.members < 2) return '';
        const ds = [...a.delays].sort((x, y) => x - y);
        const diffs = [];
        for (let i = 1; i < ds.length; i++) diffs.push(Math.round(ds[i] - ds[i - 1]));
        if (diffs.every(d => d === 0)) return `${a.members}× simultaneous`;
        if (diffs.every(d => Math.abs(d - diffs[0]) <= 10)) return `${a.members}× staggered (+${diffs[0]}ms)`;
        return `${a.members}× staggered`;
      };
      body.innerHTML = `<div class="pl-sp-sec"><div class="pl-sp-sec-title"><span>Animations (${cards.length}/30)</span><div style="display:flex;gap:4px"><button class="pl-btn" id="pl-pa-scan">Scan Page</button><button class="pl-btn pl-btn-primary" id="pl-pa-all">Copy All</button></div></div>` +
        (cards.length ? cards.map((a, i) => `
          <div data-pacard="${i}" style="padding:7px;border-radius:8px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);cursor:pointer">
            <div style="display:flex;justify-content:space-between;align-items:center"><strong>${U.escHtml(a.name)}</strong><button class="pl-btn" data-pa="${i}">Copy AI</button></div>
            <div style="color:#94a3b8;font-size:10.5px">${U.escHtml(a.tag)} · ${a.duration}ms · ${U.escHtml(a.easing)}${a.timeline === 'scroll-linked' ? ' · scroll' : ''}${staggerOf(a) ? ` · ${staggerOf(a)}` : ''}</div>
          </div>`).join('') : '<p style="margin:0;color:#94a3b8">No active animations visible yet. Click "Scan Page" to sweep behind a frozen screenshot.</p>') + '</div>';
      const briefOf = a => {
        const stag = staggerOf(a);
        const varBlock = Object.keys(a.vars).length ? `\n### CSS variables\n${Object.entries(a.vars).map(([k,v])=>`- \`${k}: ${v}\``).join('\n')}` : '';
        return `# Animation: ${a.name}\n- Element: \`${a.tag}\`\n- Trigger: \`${a.timeline}\`\n- Duration: \`${a.duration}ms\`\n- Easing: \`${a.easing}\`\n- Iterations: \`${a.iterations}\`${stag ? `\n- Grouping: \`${stag}\`` : ''}\n\`\`\`json\n${JSON.stringify(a.kfs, null, 2)}\n\`\`\`${varBlock}`;
      };
      body.querySelectorAll('[data-pacard]').forEach(card => {
        const a = cards[Number(card.dataset.pacard)];
        card.addEventListener('pointerenter', () => {
          if (!a.el || !a.el.isConnected) return;
          const r = a.el.getBoundingClientRect();
          paHover.style.cssText = `display:block;left:${r.left - 2}px;top:${r.top - 2}px;width:${r.width + 4}px;height:${r.height + 4}px;`;
        });
        card.addEventListener('pointerleave', () => { paHover.style.display = 'none'; });
        card.addEventListener('click', e => {
          if (e.target.closest('[data-pa]') || !a.el || !a.el.isConnected) return;
          a.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          setTimeout(() => {
            const r = a.el.getBoundingClientRect();
            paSpot.style.cssText = `display:block;left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;`;
            setTimeout(() => { paSpot.style.display = 'none'; }, 2400);
          }, 300);
        });
      });
      body.querySelectorAll('[data-pa]').forEach(b => b.addEventListener('click', () => { U.copyText(briefOf(cards[Number(b.dataset.pa)])); showToast('Copied animation brief'); }));
      body.querySelector('#pl-pa-all')?.addEventListener('click', () => { U.copyText(cards.map(briefOf).join('\n\n---\n\n')); showToast('Copied all animations'); });
      body.querySelector('#pl-pa-scan')?.addEventListener('click', async () => {
        const shot = await U.sendMsg({ type: 'PL_CAPTURE_TAB', format: 'jpeg', quality: 85 });
        let freeze = null;
        if (shot && shot.url) {
          freeze = mk('img', 'pl-anim-freeze'); freeze.src = shot.url; uiRoot.appendChild(freeze);
        }
        const hideSb = adoptDocStyle(document, 'html{scrollbar-color:transparent transparent!important}html::-webkit-scrollbar{display:none!important}');
        let aborted = false;
        const onUser = e => { if (e.isTrusted && !U.isOwnUi(e.target)) aborted = true; };
        ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach(ev => window.addEventListener(ev, onUser, { capture: true, passive: true }));
        const y0 = window.scrollY;
        const step = Math.max(300, Math.round(window.innerHeight * 0.9));
        try {
          for (let y = 0; y <= document.documentElement.scrollHeight && !aborted; y += step) {
            window.scrollTo({ top: y, behavior: 'instant' });
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            await U.sleep(45);
            grab();
          }
          window.scrollTo({ top: y0, behavior: 'instant' });
          let stable = 0, lastY = -1;
          for (let i = 0; i < 15 && stable < 3; i++) {
            await U.sleep(40);
            if (Math.abs(window.scrollY - lastY) <= 1) stable++; else stable = 0;
            lastY = window.scrollY;
            window.scrollTo({ top: y0, behavior: 'instant' });
          }
        } finally {
          ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach(ev => window.removeEventListener(ev, onUser, true));
          hideSb.remove();
          if (freeze) freeze.remove();
        }
        showToast(aborted ? `Scan stopped — found ${anims.length} group(s)` : `Scanned page — found ${anims.length} group(s)`);
        renderPageTab(body);
      });
    }
  }

  let fontTrackTargets = [];
  let fontTrackIdx = 0;
  function clearFontTrack() {
    fontBoxes.forEach(b => b.remove());
    fontBoxes = [];
    fontTrackTargets = [];
    fontTrackBar.style.display = 'none';
  }
  function focusTracked(idx) {
    if (!fontTrackTargets.length) return;
    fontTrackIdx = (idx + fontTrackTargets.length) % fontTrackTargets.length;
    const el = fontTrackTargets[fontTrackIdx];
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const counter = fontTrackBar.querySelector('#pl-ft-cnt');
    if (counter) counter.textContent = `${fontTrackIdx + 1} / ${fontTrackTargets.length}`;
    const r = el.getBoundingClientRect();
    paSpot.style.display = 'block';
    paSpot.style.cssText = `display:block;left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px;`;
    setTimeout(() => { paSpot.style.display = 'none'; }, 1600);
  }
  function trackFont(family) {
    clearFontTrack();
    const els = document.body.getElementsByTagName('*');
    for (let i = 0; i < els.length && fontBoxes.length < 300; i++) {
      const el = els[i];
      if (U.isOwnUi(el)) continue;
      const cs = getComputedStyle(el);
      for (const ch of el.childNodes) {
        if (ch.nodeType === 3 && ch.textContent.trim()) {
          if (U.estimateFontFamily(cs, el.textContent).toLowerCase() !== family.toLowerCase()) continue;
          fontTrackTargets.push(el);
          const rg = document.createRange(); rg.selectNodeContents(ch);
          for (const rc of rg.getClientRects()) {
            const box = mk('div', '', 'pl-font-box');
            box.style.cssText = `left:${rc.left}px;top:${rc.top}px;width:${rc.width}px;height:${rc.height}px;`;
            uiRoot.appendChild(box);
            fontBoxes.push(box);
          }
          break;
        }
      }
    }
    if (!fontTrackTargets.length) { showToast(`No text runs found for ${family}`); return; }
    fontTrackBar.style.display = 'inline-flex';
    fontTrackBar.innerHTML = `<span>${U.escHtml(family)}</span><span id="pl-ft-cnt" style="color:#c4b5fd">1 / ${fontTrackTargets.length}</span><button class="pl-btn" id="pl-ft-prev">↑</button><button class="pl-btn" id="pl-ft-next">↓</button><button class="pl-btn" id="pl-ft-close">✕</button>`;
    fontTrackBar.querySelector('#pl-ft-prev').onclick = () => focusTracked(fontTrackIdx - 1);
    fontTrackBar.querySelector('#pl-ft-next').onclick = () => focusTracked(fontTrackIdx + 1);
    fontTrackBar.querySelector('#pl-ft-close').onclick = clearFontTrack;
  }

  async function openDesignMdModal() {
    if (!window.PLDesign) await U.sendMsg({ type: 'PL_LOAD_DESIGN' });
    if (!window.PLDesign) { showToast('Failed to load DESIGN.md engine'); return; }
    let model, md, tokens;
    try {
      model = window.PLDesign.extract();
      md = window.PLDesign.markdown(model);
      tokens = window.PLDesign.designTokens(model);
    } catch (_) { showToast('Could not generate DESIGN.md on this page'); return; }
    const previousFocus = deepActive();
    const tabs = [['all', 'All'], ['colors', 'Colors'], ['typography', 'Fonts'], ['spacing', 'Spacing'],
      ['rounded', 'Radius'], ['shadows', 'Shadows'], ['components', 'Components'], ['exports', 'Exports']];
    const byteSize = new TextEncoder().encode(md).length;
    dsModal.style.display = 'flex';
    dsModal.innerHTML = `
      <div class="pl-modal-card pl-design-card" role="dialog" aria-modal="true" aria-label="DESIGN.md">
        <div class="pl-design-head">
          <div><strong>DESIGN.md</strong><div class="pl-design-sub">${U.escHtml(model.siteName)} · ${(byteSize / 1024).toFixed(1)} KB</div></div>
          <button class="pl-btn" id="pl-ds-close" aria-label="Close DESIGN.md">✕</button>
        </div>
        <div class="pl-design-tabs" role="tablist" aria-label="Design tokens">
          ${tabs.map(([id, label], i) => `<button role="tab" id="pl-design-tab-${id}" aria-controls="pl-design-preview" data-design-tab="${id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${label}</button>`).join('')}
        </div>
        <div class="pl-design-preview" id="pl-design-preview" role="tabpanel" tabindex="0" aria-labelledby="pl-design-tab-all"></div>
        <div class="pl-design-actions">
          <button class="pl-btn pl-ds-all-btn" id="pl-ds-all">Download All Design (.zip)</button>
          <button class="pl-btn pl-btn-primary" id="pl-ds-copy">Copy DESIGN.md</button>
          <button class="pl-btn" id="pl-ds-dl">Download DESIGN.md</button>
          <button class="pl-btn" id="pl-ds-zip">Tokens ZIP</button>
        </div>
        <div class="pl-design-status" role="status" aria-live="polite"></div>
      </div>`;
    const preview = dsModal.querySelector('.pl-design-preview');
    const status = dsModal.querySelector('.pl-design-status');
    const buttons = [...dsModal.querySelectorAll('[data-design-tab]')];
    const esc = U.escHtml;
    const row = (name, value, swatch = '') => `<div class="pl-design-row">${swatch}<span>${esc(name)}</span><code>${esc(value)}</code></div>`;
    const exportFormats = window.PLDesign.exportFormats ? window.PLDesign.exportFormats(model, md, tokens) : {};
    const exportKeys = Object.keys(exportFormats);
    let exportKey = exportKeys.includes('agents') ? 'agents' : exportKeys[0];
    function selectTab(id, focus = false) {
      preview.setAttribute('aria-labelledby', `pl-design-tab-${id}`);
      for (const b of buttons) {
        const selected = b.dataset.designTab === id;
        b.setAttribute('aria-selected', String(selected));
        b.tabIndex = selected ? 0 : -1;
        if (selected && focus) b.focus();
      }
      if (id === 'all') preview.innerHTML = `<pre class="pl-code">${esc(md)}</pre>`;
      else if (id === 'exports') {
        if (!exportKeys.length) { preview.innerHTML = '<p>Export formats are not available.</p>'; return; }
        const active = exportFormats[exportKey] || exportFormats[exportKeys[0]];
        preview.innerHTML = `<div class="pl-export-wrap">
          <div class="pl-export-row">
            <select id="pl-export-fmt" class="pl-btn" aria-label="Export format">${exportKeys.map(k => `<option value="${esc(k)}" ${k === exportKey ? 'selected' : ''}>${esc(exportFormats[k].label)}</option>`).join('')}</select>
            <button class="pl-btn pl-btn-primary" id="pl-export-copy">Copy</button>
            <button class="pl-btn" id="pl-export-dl">Download</button>
          </div>
          <div class="pl-export-meta">${esc(active.file)} · ${((new TextEncoder().encode(active.text).length) / 1024).toFixed(1)} KB · local only</div>
          <pre class="pl-code">${esc(active.text)}</pre>
        </div>`;
        preview.querySelector('#pl-export-fmt').addEventListener('change', e => {
          exportKey = e.target.value;
          selectTab('exports');
          preview.querySelector('#pl-export-fmt')?.focus();
        });
        preview.querySelector('#pl-export-copy').onclick = async () => {
          const ok = await U.copyText(active.text);
          status.textContent = ok ? `${active.label} copied to clipboard.` : 'Copy failed.';
          showToast(ok ? `Copied ${active.label}` : 'Copy failed');
        };
        preview.querySelector('#pl-export-dl').onclick = async () => {
          try {
            await U.saveBlob(new Blob([active.text], { type: active.mime }), active.file);
            status.textContent = `Downloaded ${active.file}.`;
            showToast(`Saved ${active.file}`);
          } catch (_) {
            status.textContent = `Could not save ${active.file}.`;
          }
        };
      }
      else if (id === 'shadows') preview.innerHTML = model.shadows.length
        ? model.shadows.map((v, i) => row(`Shadow ${i + 1}`, v)).join('') : '<p>No shadows detected.</p>';
      else {
        const values = tokens[id] || {};
        preview.innerHTML = Object.keys(values).length ? Object.entries(values).map(([name, value]) => {
          if (id === 'colors') return row(name, value, `<i class="pl-design-swatch" style="background:${esc(value)}"></i>`);
          return row(name, typeof value === 'object' ? Object.entries(value).map(([k, v]) => `${k}: ${v}`).join(' · ') : value);
        }).join('') : '<p>No tokens detected in this category.</p>';
      }
      preview.scrollTop = 0;
    }
    buttons.forEach((b, i) => {
      b.onclick = () => selectTab(b.dataset.designTab);
      b.onkeydown = e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const next = buttons[(i + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
        selectTab(next.dataset.designTab, true);
      };
    });
    selectTab('all');
    const close = () => {
      dsModal.style.display = 'none';
      dsModal.onclick = null;
      dsModal.onkeydown = null;
      dsModal._plDesignClose = null;
      if (previousFocus && previousFocus.isConnected) previousFocus.focus();
    };
    dsModal._plDesignClose = close;
    dsModal.onclick = e => { if (e.target === dsModal) close(); };
    dsModal.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key === 'Tab') {
        const items = [...dsModal.querySelectorAll('button:not([disabled]), select:not([disabled]), [tabindex="0"]')].filter(el => el.tabIndex >= 0);
        if (e.shiftKey && deepActive() === items[0]) { e.preventDefault(); items.at(-1).focus(); }
        else if (!e.shiftKey && deepActive() === items.at(-1)) { e.preventDefault(); items[0].focus(); }
      }
    };
    dsModal.querySelector('#pl-ds-close').onclick = close;
    dsModal.querySelector('#pl-ds-copy').onclick = async e => {
      const button = e.currentTarget;
      const ok = await U.copyText(md);
      button.textContent = ok ? '✓ Copied' : 'Copy DESIGN.md';
      status.textContent = ok ? 'DESIGN.md copied to clipboard.' : 'Copy failed. Select the text in All to copy it manually.';
      if (!ok) selectTab('all');
      else setTimeout(() => { button.textContent = 'Copy DESIGN.md'; }, 2200);
    };
    dsModal.querySelector('#pl-ds-dl').onclick = async e => {
      const button = e.currentTarget;
      button.disabled = true;
      status.textContent = 'Starting download…';
      const result = await U.sendMsg({ type: 'PL_DOWNLOAD_DESIGN', text: md });
      status.textContent = result && result.ok ? 'Download started. Check your browser downloads for DESIGN.md.'
        : 'Download could not start. Try Copy DESIGN.md or reload the extension.';
      button.disabled = false;
    };
    dsModal.querySelector('#pl-ds-all').onclick = async e => {
      const button = e.currentTarget;
      const origLabel = button.textContent;
      button.disabled = true;
      button.textContent = 'Bundling…';
      status.textContent = 'Consolidating DESIGN.md, tokens, CSS, swatches & layout into one ZIP…';
      try {
        let layoutJson = null;
        try {
          if (!window.PLFigma) await U.sendMsg({ type: 'PL_LOAD_FIGMA' });
          if (window.PLFigma && typeof window.PLFigma.captureLayoutJson === 'function') {
            const cap = await window.PLFigma.captureLayoutJson(document.body);
            if (cap && cap.json) layoutJson = cap.json;
          }
        } catch (_) {}
        const res = await window.PLDesign.exportAllDesignZip(model, md, tokens, { layoutJson });
        const kb = (res.sizeBytes / 1024).toFixed(1);
        status.textContent = `Downloaded ${res.filename} (${res.fileCount} files · ${kb} KB)!`;
        showToast(`Saved ${res.filename} (${res.fileCount} files)`, 3200);
      } catch (err) {
        status.textContent = `Bundle export failed: ${(err && err.message) || 'Unknown error'}`;
      } finally {
        button.disabled = false;
        button.textContent = origLabel;
      }
    };
    dsModal.querySelector('#pl-ds-zip').onclick = async () => {
      try { await window.PLDesign.exportTokensZip(model); status.textContent = 'Token ZIP export requested.'; }
      catch (_) { status.textContent = 'Token ZIP export failed.'; }
    };
    dsModal.querySelector('#pl-ds-close').focus();
  }

  // ── Local MCP / Agent Context ─────────────────────────────────
  async function buildAgentContext(kind = 'page') {
    let model = null, md = null, tokens = null, formats = null;
    if (!window.PLDesign) await U.sendMsg({ type: 'PL_LOAD_DESIGN' });
    if (window.PLDesign) {
      try {
        model = window.PLDesign.extract();
        md = window.PLDesign.markdown(model);
        tokens = window.PLDesign.designTokens(model, 28, 14, 18);
        if (window.PLDesign.exportFormats) {
          const rawFormats = window.PLDesign.exportFormats(model, md, tokens);
          formats = Object.fromEntries(Object.entries(rawFormats).map(([k, v]) => [k, {
            label: v.label, file: v.file, mime: v.mime, text: String(v.text || '').slice(0, 60000)
          }]));
        }
      } catch (_) {}
    }
    let a11y = null;
    try { a11y = serializeA11yReport(scanA11yPage()); } catch (_) {}
    const cssInfo = scanCssSheetInfo();
    const variables = { base: {}, light: {}, dark: {} };
    for (const kindName of ['base', 'light', 'dark']) {
      for (const [name, item] of Object.entries(cssInfo.vars[kindName] || {}).slice(0, 250)) {
        variables[kindName][name] = item.resolved || item.raw;
      }
    }
    let selection = null;
    if (S.selectedEl && S.selectedEl.isConnected) {
      const el = S.selectedEl;
      try {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const styleProps = ['display', 'position', 'width', 'height', 'padding', 'margin', 'gap', 'flex-direction', 'justify-content', 'align-items', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'color', 'background-color', 'border', 'border-radius', 'box-shadow', 'opacity', 'overflow'];
        selection = {
          selector: U.selectorOf(el),
          tag: el.tagName.toLowerCase(),
          text: (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 300),
          box: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
          styles: Object.fromEntries(styleProps.map(p => [p, cs.getPropertyValue(p).trim()])),
          matchedRules: collectMatchedCssRules(el).slice(0, 18)
        };
      } catch (_) {}
    }
    const vw = window.innerWidth;
    const sw = Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0);
    const overflow = { overflow: sw > vw + 2, scrollWidth: sw, viewportWidth: vw, delta: Math.max(0, sw - vw) };
    let siteCapture = null;
    if (S.siteCapture) {
      const u = S.siteCapture.unified;
      let siteTokens = null;
      try { if (window.PLDesign) siteTokens = window.PLDesign.designTokens(u, 28, 14, 18); } catch (_) {}
      siteCapture = {
        pages: S.siteCapture.pages,
        palette: (u.palette || []).slice(0, 32),
        fonts: (u.fonts || []).slice(0, 8),
        typeScale: (u.typeScale || []).slice(0, 16).map(t => ({ role: t.role, family: t.fam, size: t.size, weight: t.weight, lineHeight: t.lh })),
        spacing: u.spacing, radii: u.radii, shadows: u.shadows, breakpoints: u.breakpoints,
        gridBase: u.gridBase,
        tokens: siteTokens
      };
    }
    const liveEdits = typeof getLiveEditAgentSnapshot === 'function' ? getLiveEditAgentSnapshot() : null;
    return {
      version: 1,
      kind,
      generatedAt: new Date().toISOString(),
      page: {
        url: location.href,
        title: document.title,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        scheme: model?.scheme || null,
        overflow
      },
      selection,
      design: model ? { tokens, designMd: md, exportFormats: formats } : null,
      accessibility: a11y,
      css: {
        counts: cssInfo.counts,
        breakpoints: cssInfo.breakpoints,
        variableCount: Object.values(variables).reduce((n, obj) => n + Object.keys(obj).length, 0),
        variables
      },
      siteCapture,
      liveEdits,
      visualDiff: diffState && diffState.lastDiff ? {
        pct: Number(diffState.lastDiff.pct.toFixed(2)),
        changed: diffState.lastDiff.changed,
        covered: diffState.lastDiff.covered,
        width: diffState.lastDiff.width,
        height: diffState.lastDiff.height,
        bbox: diffState.lastDiff.bbox,
        reference: diffState.name,
        at: new Date(diffState.lastDiff.at).toISOString()
      } : null
    };
  }

  async function pushAgentContext(kind = 'page') {
    try {
      const payload = await buildAgentContext(kind);
      const res = await U.sendMsg({ type: 'PL_AGENT_PUSH', payload });
      if (res && res.ok) {
        showToast('Sent live page context to local bridge — your MCP agent can read it now', 3800);
      } else {
        showToast('Local bridge offline — run: node bridge/server.js', 3800);
      }
      return res;
    } catch (err) {
      showToast(`Agent push failed: ${(err && err.message) || err}`, 3600);
      return { ok: false, error: String(err && err.message || err) };
    }
  }

  // ── Visual Diff Overlay & Pixel Comparison ───────────────────
  function loadDiffImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image could not be loaded'));
      img.src = url;
    });
  }

  function applyDiffOverlay() {
    if (!diffState || !diffState.img) {
      diffLayer.style.display = 'none';
      return;
    }
    diffImg.src = diffState.dataUrl;
    diffImg.style.left = `${diffState.offsetX}px`;
    diffImg.style.top = `${diffState.offsetY}px`;
    diffImg.style.width = `${Math.max(20, Math.round(diffState.naturalW * diffState.scale))}px`;
    diffImg.style.height = 'auto';
    diffImg.style.opacity = String(diffState.opacity);
    diffImg.style.mixBlendMode = diffState.blend;
    diffLayer.style.display = diffState.visible ? 'block' : 'none';
  }

  function closeVisualDiff() {
    if (diffState && diffState.previewUrl) {
      try { URL.revokeObjectURL(diffState.previewUrl); } catch (_) {}
    }
    diffState = null;
    diffLayer.style.display = 'none';
    diffImg.removeAttribute('src');
    diffModal.style.display = 'none';
    diffModal.innerHTML = '';
    diffModal.onclick = null;
    syncToolbar();
  }

  async function loadDiffReference(name, dataUrl) {
    const img = await loadDiffImage(dataUrl);
    if (diffState && diffState.previewUrl) { try { URL.revokeObjectURL(diffState.previewUrl); } catch (_) {} }
    const fit = Math.min(1, window.innerWidth / Math.max(1, img.naturalWidth));
    diffState = {
      name: name || 'reference',
      dataUrl,
      img,
      naturalW: img.naturalWidth,
      naturalH: img.naturalHeight,
      scale: fit >= 0.999 ? 1 : Math.round(fit * 1000) / 1000,
      opacity: 0.5,
      blend: 'normal',
      offsetX: 0,
      offsetY: 0,
      visible: true,
      lastDiff: null,
      previewUrl: null
    };
    applyDiffOverlay();
    syncVisualDiffSheet();
    return diffState;
  }

  function syncVisualDiffSheet() {
    if (!diffModal || diffModal.style.display !== 'flex') return;
    const s = diffState;
    const setVal = (id, val) => { const el = diffModal.querySelector(id); if (el && deepActive() !== el) el.value = val; };
    const setText = (id, val) => { const el = diffModal.querySelector(id); if (el) el.textContent = val; };
    if (!s) {
      setText('#pl-diff-filename', 'No reference image loaded');
      const cap = diffModal.querySelector('#pl-diff-capture');
      if (cap) cap.disabled = true;
      diffLayer.style.display = 'none';
      return;
    }
    setText('#pl-diff-filename', `${s.name} · ${s.naturalW} × ${s.naturalH}px`);
    setVal('#pl-diff-opacity', Math.round(s.opacity * 100));
    setText('#pl-diff-opacity-val', `${Math.round(s.opacity * 100)}%`);
    setVal('#pl-diff-scale', Math.round(s.scale * 1000) / 10);
    setVal('#pl-diff-x', Math.round(s.offsetX));
    setVal('#pl-diff-y', Math.round(s.offsetY));
    const blend = diffModal.querySelector('#pl-diff-blend'); if (blend) blend.value = s.blend;
    const vis = diffModal.querySelector('#pl-diff-visible'); if (vis) vis.checked = s.visible;
    const cap = diffModal.querySelector('#pl-diff-capture'); if (cap) cap.disabled = false;
    applyDiffOverlay();
  }

  function openVisualDiff() {
    diffModal.style.display = 'flex';
    syncToolbar();
    diffModal.onclick = e => { if (e.target === diffModal) closeVisualDiff(); };
    diffModal.innerHTML = `<div class="pl-modal-card pl-diff-card" role="dialog" aria-modal="true" aria-label="Visual Diff">
      <div class="pl-sp-sec-title"><span>Visual Diff</span><button type="button" class="pl-btn" id="pl-diff-close" aria-label="Close visual diff">✕</button></div>
      <div class="pl-contrast-note">Load a Figma export or screenshot, align it over the live page, then capture a local pixel-diff report. Nothing leaves your browser.</div>
      <div class="pl-diff-form">
        <label class="pl-field">Reference image (PNG, JPG, WebP) <input type="file" id="pl-diff-file" accept="image/png,image/jpeg,image/webp"></label>
        <div class="pl-contrast-note" id="pl-diff-filename">No reference image loaded</div>
        <div class="pl-diff-grid">
          <label class="pl-field">Blend
            <select id="pl-diff-blend">
              <option value="normal">Overlay (opacity)</option>
              <option value="difference">Difference</option>
              <option value="exclusion">Exclusion</option>
            </select>
          </label>
          <label class="pl-field">Scale % <input type="number" id="pl-diff-scale" min="10" max="400" step="1" value="100"></label>
          <label class="pl-field">Offset X <input type="number" id="pl-diff-x" step="1" value="0"></label>
          <label class="pl-field">Offset Y <input type="number" id="pl-diff-y" step="1" value="0"></label>
          <label class="pl-field pl-diff-wide">Opacity <span class="pl-diff-range"><input type="range" id="pl-diff-opacity" min="0" max="100" value="50"><span id="pl-diff-opacity-val">50%</span></span></label>
          <label class="pl-check pl-diff-wide"><input type="checkbox" id="pl-diff-visible" checked> Show overlay on page</label>
        </div>
        <div class="pl-site-actions">
          <button type="button" class="pl-btn pl-btn-primary" id="pl-diff-capture" disabled>Capture diff report</button>
          <button type="button" class="pl-btn" id="pl-diff-reset">Reset alignment</button>
        </div>
        <div class="pl-site-status" id="pl-diff-status" role="status" aria-live="polite"></div>
        <div id="pl-diff-result" class="pl-diff-result" hidden>
          <div id="pl-diff-summary"></div>
          <img id="pl-diff-preview" alt="Visual diff preview">
          <div class="pl-site-actions">
            <button type="button" class="pl-btn pl-btn-primary" id="pl-diff-dl">Download diff PNG</button>
            <button type="button" class="pl-btn" id="pl-diff-annotate">Open in Annotator</button>
          </div>
        </div>
      </div>
    </div>`;
    const status = diffModal.querySelector('#pl-diff-status');
    diffModal.querySelector('#pl-diff-close').onclick = closeVisualDiff;
    diffModal.querySelector('#pl-diff-file').addEventListener('change', async e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = () => reject(new Error('Could not read image file'));
          r.readAsDataURL(file);
        });
        await loadDiffReference(file.name, dataUrl);
        status.textContent = 'Reference loaded. Adjust blend, opacity, scale or offset to align it with the page.';
      } catch (err) {
        status.textContent = `Could not load image: ${(err && err.message) || err}`;
      }
    });
    const onInput = () => {
      if (!diffState) return;
      diffState.blend = diffModal.querySelector('#pl-diff-blend').value;
      diffState.opacity = U.clamp(Number(diffModal.querySelector('#pl-diff-opacity').value) / 100, 0, 1);
      diffState.scale = U.clamp(Number(diffModal.querySelector('#pl-diff-scale').value) / 100, 0.1, 4);
      diffState.offsetX = Number(diffModal.querySelector('#pl-diff-x').value) || 0;
      diffState.offsetY = Number(diffModal.querySelector('#pl-diff-y').value) || 0;
      diffState.visible = diffModal.querySelector('#pl-diff-visible').checked;
      diffModal.querySelector('#pl-diff-opacity-val').textContent = `${Math.round(diffState.opacity * 100)}%`;
      applyDiffOverlay();
    };
    ['#pl-diff-blend', '#pl-diff-opacity', '#pl-diff-scale', '#pl-diff-x', '#pl-diff-y', '#pl-diff-visible'].forEach(sel => {
      const el = diffModal.querySelector(sel);
      el.addEventListener('input', onInput);
      el.addEventListener('change', onInput);
    });
    diffModal.querySelector('#pl-diff-reset').onclick = () => {
      if (!diffState) return;
      const fit = Math.min(1, window.innerWidth / Math.max(1, diffState.naturalW));
      diffState.scale = fit >= 0.999 ? 1 : Math.round(fit * 1000) / 1000;
      diffState.offsetX = 0; diffState.offsetY = 0; diffState.opacity = 0.5; diffState.blend = 'normal'; diffState.visible = true;
      syncVisualDiffSheet();
      status.textContent = 'Alignment reset.';
    };
    diffModal.querySelector('#pl-diff-capture').onclick = () => captureVisualDiff();
    diffModal.querySelector('#pl-diff-dl').onclick = async () => {
      if (!diffState?.lastDiff?.blob) return;
      const slug = location.hostname.replace(/[^a-z0-9.-]/gi, '-') || 'page';
      const ok = await U.saveBlob(diffState.lastDiff.blob, `${slug}-visual-diff.png`);
      status.textContent = ok ? `Saved ${slug}-visual-diff.png.` : 'Download failed.';
    };
    diffModal.querySelector('#pl-diff-annotate').onclick = async () => {
      if (!diffState?.lastDiff?.blob) return;
      const dataUrl = await blobToDataUrl(diffState.lastDiff.blob);
      closeVisualDiff();
      await openAnnotator(dataUrl, 'visual-diff.png');
    };
    syncVisualDiffSheet();
    diffModal.querySelector('#pl-diff-close').focus();
  }

  async function captureVisualDiff() {
    if (!diffState || !diffState.img) return null;
    const status = diffModal.querySelector('#pl-diff-status');
    if (status) status.textContent = 'Capturing live page…';
    const uiNodes = [bmOverlay, distOverlay, rulers, lgOverlay, auditHlLayer, guideLayer, dragRuler, scanLine, panel, colorMenu, lgPop, vpPop, measureStrip, hintPill, figmaBar, figSizePop, figMorePop, figmaTray, schemaPrompt, sidePanel, imgPalModal, dsModal, siteModal, diffLayer, diffModal, assetModal, fontModal, xpModal, contrastBar, helpModal, fontTrackBar, paHover, paSpot, respStage, restoreBtn, toastEl].filter(Boolean);
    const prev = uiNodes.map(n => n.style.visibility);
    uiNodes.forEach(n => { n.style.visibility = 'hidden'; });
    let shotUrl = null;
    try {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const shot = await U.sendMsg({ type: 'PL_CAPTURE_TAB', format: 'png' });
      shotUrl = shot && (shot.url || shot.dataUrl);
    } finally {
      uiNodes.forEach((n, i) => { n.style.visibility = prev[i]; });
    }
    if (!shotUrl) {
      if (status) status.textContent = 'Could not capture the current tab.';
      return null;
    }
    const liveImg = await loadDiffImage(shotUrl);
    const W = liveImg.naturalWidth || liveImg.width;
    const H = liveImg.naturalHeight || liveImg.height;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(liveImg, 0, 0, W, H);
    const liveData = ctx.getImageData(0, 0, W, H);
    const factor = W / Math.max(1, window.innerWidth);
    const refCanvas = document.createElement('canvas'); refCanvas.width = W; refCanvas.height = H;
    const rctx = refCanvas.getContext('2d', { willReadFrequently: true });
    rctx.imageSmoothingQuality = 'high';
    rctx.drawImage(diffState.img, diffState.offsetX * factor, diffState.offsetY * factor,
      diffState.naturalW * diffState.scale * factor, diffState.naturalH * diffState.scale * factor);
    const refData = rctx.getImageData(0, 0, W, H);
    const outImg = ctx.createImageData(W, H);
    const out = outImg.data;
    let changed = 0, covered = 0;
    let minX = W, minY = H, maxX = -1, maxY = -1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const ra = refData.data[i + 3];
        if (ra < 12) {
          const g = Math.round((liveData.data[i] * 0.3 + liveData.data[i + 1] * 0.59 + liveData.data[i + 2] * 0.11) * 0.55);
          out[i] = g; out[i + 1] = g; out[i + 2] = g; out[i + 3] = 255;
          continue;
        }
        covered++;
        const dr = Math.abs(liveData.data[i] - refData.data[i]);
        const dg = Math.abs(liveData.data[i + 1] - refData.data[i + 1]);
        const db = Math.abs(liveData.data[i + 2] - refData.data[i + 2]);
        if (dr + dg + db > 50) {
          changed++;
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          out[i] = Math.min(255, 150 + dr * 2); out[i + 1] = Math.min(255, 45 + dg); out[i + 2] = Math.min(255, 45 + db); out[i + 3] = 255;
        } else {
          const g = Math.round((liveData.data[i] * 0.3 + liveData.data[i + 1] * 0.59 + liveData.data[i + 2] * 0.11) * 0.7);
          out[i] = g; out[i + 1] = g; out[i + 2] = g; out[i + 3] = 255;
        }
      }
    }
    const outCanvas = document.createElement('canvas'); outCanvas.width = W; outCanvas.height = H;
    outCanvas.getContext('2d').putImageData(outImg, 0, 0);
    const blob = await new Promise(res => outCanvas.toBlob(res, 'image/png'));
    if (!blob) { if (status) status.textContent = 'Could not encode diff image.'; return null; }
    if (diffState.previewUrl) { try { URL.revokeObjectURL(diffState.previewUrl); } catch (_) {} }
    const previewUrl = URL.createObjectURL(blob);
    const pct = covered ? (changed / covered * 100) : 0;
    const bbox = maxX >= 0 ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null;
    diffState.previewUrl = previewUrl;
    diffState.lastDiff = { blob, previewUrl, pct, changed, covered, width: W, height: H, bbox, at: Date.now() };
    const resultEl = diffModal.querySelector('#pl-diff-result');
    if (resultEl) {
      resultEl.hidden = false;
      diffModal.querySelector('#pl-diff-summary').textContent = `${pct.toFixed(2)}% changed · ${changed} of ${covered} covered pixels differ${bbox ? ` · change box ${bbox.width}×${bbox.height} at (${bbox.x}, ${bbox.y})` : ''}`;
      diffModal.querySelector('#pl-diff-preview').src = previewUrl;
    }
    if (status) status.textContent = `Diff ready — ${pct.toFixed(2)}% of covered pixels changed.`;
    return diffState.lastDiff;
  }

  // ── Live Edit Mode (temporary on-page changes) ────────────────
  function openLiveEdit() {
    if (S.editOpen) { editModal.style.display = 'flex'; return; }
    if (S.mode === 'figma') setElementCapture(false);
    S.mode = 'inspect';
    S.paused = false;
    S.editOpen = true;
    if (!liveEditState) {
      liveEditState = {
        originals: new Map(),
        applied: [],
        undone: [],
        currentEl: S.selectedEl && S.selectedEl.isConnected ? S.selectedEl : null,
        moveX: 0,
        moveY: 0,
        syncing: false
      };
    } else if (S.selectedEl && S.selectedEl.isConnected) {
      liveEditState.currentEl = S.selectedEl;
    }
    editModal.style.display = 'flex';
    editModal.onclick = e => { if (e.target === editModal) closeLiveEdit(); };
    renderLiveEditSheet();
    refreshLiveEditSelection();
    renderLiveEditDiff();
    syncToolbar();
    showToast(liveEditState.applied.length ? 'Live Edit: your edits are still on the page until refresh or Restore page' : 'Live Edit: click an element on the page, then change values', 3200);
  }

  function restoreAllLiveEdits() {
    if (!liveEditState) return;
    for (const [el, orig] of liveEditState.originals.entries()) {
      if (!el || !el.isConnected) continue;
      if (orig.style === null || orig.style === undefined) el.removeAttribute('style');
      else el.setAttribute('style', orig.style);
      if (orig.text !== undefined && el.children.length === 0) el.textContent = orig.text;
    }
    liveEditState.originals.clear();
    liveEditState.applied = [];
    liveEditState.undone = [];
  }

  function closeLiveEdit() {
    if (!S.editOpen && editModal.style.display === 'none') return;
    const hadEdits = Boolean(liveEditState && liveEditState.applied.length);
    S.editOpen = false;
    // Keep liveEditState and the DOM changes: edits stay on the page until
    // the user clicks Restore page or refreshes/navigates the tab.
    editModal.style.display = 'none';
    editModal.innerHTML = '';
    editModal.onclick = null;
    syncToolbar();
    if (hadEdits && S.active) showToast('Live edits stay on the page until refresh or Restore page', 3000);
  }

  function captureLiveOriginal(el) {
    if (!liveEditState || liveEditState.originals.has(el)) return;
    liveEditState.originals.set(el, {
      style: el.getAttribute('style'),
      text: el.children.length === 0 ? el.textContent : undefined
    });
  }

  function recordLiveChange(el, prop, before, after, applyFn, revertFn) {
    if (!liveEditState) return;
    captureLiveOriginal(el);
    liveEditState.applied.push({
      el, selector: U.selectorOf(el), prop, before, after, applyFn, revertFn
    });
    liveEditState.undone = [];
    renderLiveEditDiff();
  }

  function applyLiveStyle(prop, value) {
    if (!liveEditState || !liveEditState.currentEl) return;
    const el = liveEditState.currentEl;
    captureLiveOriginal(el);
    const before = el.style.getPropertyValue(prop);
    const after = value === '' || value == null ? '' : String(value);
    if (before === after) return;
    const applyFn = () => { if (after === '') el.style.removeProperty(prop); else el.style.setProperty(prop, after); };
    const revertFn = () => { if (before) el.style.setProperty(prop, before); else el.style.removeProperty(prop); };
    applyFn();
    recordLiveChange(el, prop, before, after, applyFn, revertFn);
  }

  function applyLiveText(value) {
    if (!liveEditState || !liveEditState.currentEl) return;
    const el = liveEditState.currentEl;
    if (el.children.length > 0) return;
    captureLiveOriginal(el);
    const before = el.textContent;
    const after = String(value);
    if (before === after) return;
    const applyFn = () => { el.textContent = after; };
    const revertFn = () => { el.textContent = before; };
    applyFn();
    recordLiveChange(el, 'text', before, after, applyFn, revertFn);
  }

  function undoLiveEdit() {
    if (!liveEditState || !liveEditState.applied.length) return;
    const c = liveEditState.applied.pop();
    c.revertFn();
    liveEditState.undone.push(c);
    renderLiveEditDiff();
  }

  function redoLiveEdit() {
    if (!liveEditState || !liveEditState.undone.length) return;
    const c = liveEditState.undone.pop();
    c.applyFn();
    liveEditState.applied.push(c);
    renderLiveEditDiff();
  }

  function resetLiveElement() {
    if (!liveEditState || !liveEditState.currentEl) return;
    const el = liveEditState.currentEl;
    const orig = liveEditState.originals.get(el);
    const kept = [];
    for (let i = liveEditState.applied.length - 1; i >= 0; i--) {
      const c = liveEditState.applied[i];
      if (c.el === el) c.revertFn(); else kept.unshift(c);
    }
    liveEditState.applied = kept;
    liveEditState.undone = [];
    if (orig) {
      if (orig.style === null || orig.style === undefined) el.removeAttribute('style');
      else el.setAttribute('style', orig.style);
      if (orig.text !== undefined && el.children.length === 0) el.textContent = orig.text;
      liveEditState.originals.delete(el);
    }
    refreshLiveEditSelection();
    renderLiveEditDiff();
  }

  function revertLiveChangeAt(index) {
    if (!liveEditState) return;
    const c = liveEditState.applied[index];
    if (!c) return;
    c.revertFn();
    liveEditState.applied.splice(index, 1);
    liveEditState.undone = [];
    renderLiveEditDiff();
    refreshLiveEditSelection();
  }

  function hexForInput(raw) {
    const c = U.parseColor(raw);
    if (!c || c.a < 0.02) return '#000000';
    return U.toHex(c, false);
  }

  function refreshLiveEditSelection() {
    if (!S.editOpen || !liveEditState || editModal.style.display !== 'flex') return;
    const el = S.selectedEl && S.selectedEl.isConnected ? S.selectedEl : null;
    liveEditState.currentEl = el;
    liveEditState.moveX = 0;
    liveEditState.moveY = 0;
    liveEditState.syncing = true;
    const sheet = editModal;
    const selName = sheet.querySelector('#pl-ed-sel');
    const sizeEl = sheet.querySelector('#pl-ed-size');
    const disable = !el;
    sheet.querySelectorAll('[data-ed-prop]').forEach(input => { input.disabled = disable; });
    const textInput = sheet.querySelector('#pl-ed-text');
    if (!el) {
      if (selName) selName.textContent = 'Click any element on the page';
      if (sizeEl) sizeEl.textContent = '';
      if (textInput) { textInput.disabled = true; textInput.value = ''; textInput.placeholder = 'Text-only elements'; }
      setLiveEditDiffButtons();
      liveEditState.syncing = false;
      return;
    }
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (selName) selName.textContent = `${U.selectorOf(el)} · ${el.tagName.toLowerCase()}`;
    if (sizeEl) sizeEl.textContent = `${Math.round(r.width)} × ${Math.round(r.height)}px`;
    const setVal = (sel, val) => { const i = sheet.querySelector(sel); if (i) i.value = val; };
    setVal('#pl-ed-bg', hexForInput(cs.backgroundColor));
    setVal('#pl-ed-color', hexForInput(cs.color));
    setVal('#pl-ed-font-size', Math.round(parseFloat(cs.fontSize) || 16));
    const fw = parseInt(cs.fontWeight, 10) || 400;
    const fwSel = sheet.querySelector('#pl-ed-font-weight');
    if (fwSel) {
      const wanted = String([100,200,300,400,500,600,700,800,900].reduce((a, b) => Math.abs(b - fw) < Math.abs(a - fw) ? b : a, 400));
      if ([...fwSel.options].some(o => o.value === wanted)) fwSel.value = wanted;
    }
    const pxNum = v => Math.round(parseFloat(v) || 0);
    setVal('#pl-ed-padding', pxNum(cs.paddingTop));
    setVal('#pl-ed-margin', pxNum(cs.marginTop));
    setVal('#pl-ed-gap', pxNum(cs.gap === 'normal' ? 0 : cs.gap));
    setVal('#pl-ed-radius', pxNum(cs.borderTopLeftRadius));
    setVal('#pl-ed-width', Math.round(r.width));
    setVal('#pl-ed-height', Math.round(r.height));
    setVal('#pl-ed-move-x', 0);
    setVal('#pl-ed-move-y', 0);
    const op = Math.round((Number(cs.opacity) || 1) * 100);
    setVal('#pl-ed-opacity', op);
    sheet.querySelector('#pl-ed-opacity-val').textContent = `${op}%`;
    if (textInput) {
      const textOnly = el.children.length === 0;
      textInput.disabled = !textOnly;
      textInput.value = textOnly ? (el.textContent || '') : '';
      textInput.placeholder = textOnly ? 'Element text' : 'Text edit only for text-only elements';
    }
    liveEditState.syncing = false;
    setLiveEditDiffButtons();
  }

  function liveEditCssDiff() {
    if (!liveEditState || !liveEditState.applied.length) return '';
    const groups = new Map();
    const textNotes = [];
    for (const c of liveEditState.applied) {
      if (c.prop === 'text') { textNotes.push(`/* ${c.selector} text: ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)} */`); continue; }
      if (!groups.has(c.el)) groups.set(c.el, { selector: c.selector, props: new Map() });
      groups.get(c.el).props.set(c.prop, c.after);
    }
    const blocks = [...groups.values()].map(g => `${g.selector} {\n${[...g.props].map(([p, v]) => `  ${p}: ${v};`).join('\n')}\n}`);
    return `/* PixelLens Live Edit — preview-only changes on ${location.hostname} */\n${textNotes.join('\n')}${textNotes.length ? '\n' : ''}${blocks.join('\n\n')}${blocks.length ? '\n' : ''}`;
  }

  function liveEditTailwindDiff() {
    if (!liveEditState || !liveEditState.applied.length) return '';
    const map = {
      'background-color': v => `bg-[${v}]`, color: v => `text-[${v}]`, 'font-size': v => `text-[${v}]`,
      'font-weight': v => `font-[${v}]`, padding: v => `p-[${v}]`, margin: v => `m-[${v}]`, gap: v => `gap-[${v}]`,
      'border-radius': v => `rounded-[${v}]`, opacity: v => `opacity-[${v}]`, width: v => `w-[${v}]`, height: v => `h-[${v}]`,
      transform: v => `[transform:${String(v).replace(/\s+/g, '_')}]`
    };
    const groups = new Map();
    for (const c of liveEditState.applied) {
      if (c.prop === 'text') continue;
      const fn = map[c.prop];
      if (!fn) continue;
      if (!groups.has(c.el)) groups.set(c.el, { selector: c.selector, classes: [] });
      const g = groups.get(c.el);
      const cls = fn(c.after);
      if (!g.classes.includes(cls)) g.classes.push(cls);
    }
    return [...groups.values()].map(g => `${g.selector}: className="${g.classes.join(' ')}"`).join('\n');
  }

  function liveEditPrompt() {
    if (!liveEditState || !liveEditState.applied.length) return 'No live edits recorded.';
    const lines = [`I made temporary visual edits in PixelLens Live Edit on ${location.href}.`, 'Apply equivalent code changes:', ''];
    for (const c of liveEditState.applied) {
      lines.push(`- \`${c.selector}\`: change \`${c.prop}\` from \`${c.before || 'unset'}\` to \`${c.after}\``);
    }
    lines.push('', 'Keep these edits consistent with the existing design tokens and responsive breakpoints.');
    return lines.join('\n');
  }

  function setLiveEditDiffButtons() {
    if (!liveEditState) return;
    const sheet = editModal;
    const u = sheet.querySelector('#pl-ed-undo'); if (u) u.disabled = !liveEditState.applied.length;
    const r = sheet.querySelector('#pl-ed-redo'); if (r) r.disabled = !liveEditState.undone.length;
    const hasSel = Boolean(liveEditState.currentEl);
    const re = sheet.querySelector('#pl-ed-reset-el'); if (re) re.disabled = !hasSel;
    const ra = sheet.querySelector('#pl-ed-reset-all'); if (ra) ra.disabled = !liveEditState.applied.length;
    const n = sheet.querySelector('#pl-ed-count'); if (n) n.textContent = String(liveEditState.applied.length);
  }

  function renderLiveEditDiff() {
    if (!liveEditState || editModal.style.display !== 'flex') return;
    const list = editModal.querySelector('#pl-ed-diff');
    if (!list) return;
    list.innerHTML = liveEditState.applied.length ? liveEditState.applied.map((c, i) => `<button type="button" class="pl-ed-row" data-ed-revert="${i}" title="Revert this change"><span><strong>${U.escHtml(c.selector)}</strong><small>${U.escHtml(c.prop)}: ${U.escHtml(String(c.before || '∅'))} → ${U.escHtml(String(c.after))}</small></span><span>↺</span></button>`).join('') : '<div class="pl-contrast-note">No changes yet. Click an element and adjust a field above.</div>';
    list.querySelectorAll('[data-ed-revert]').forEach(btn => btn.addEventListener('click', () => revertLiveChangeAt(Number(btn.dataset.edRevert))));
    setLiveEditDiffButtons();
  }

  function renderLiveEditSheet() {
    editModal.innerHTML = `<div class="pl-modal-card pl-edit-card" role="dialog" aria-modal="true" aria-label="Live Edit">
      <div class="pl-sp-sec-title"><span>Live Edit</span><button type="button" class="pl-btn" id="pl-ed-close" aria-label="Close live edit">✕</button></div>
      <div class="pl-contrast-note">Edits stay on this page until you click <b>Restore page</b> or refresh/navigate the tab — even after closing PixelLens or this sheet. Click any element to select it, then change values.</div>
      <div class="pl-ed-selected"><strong id="pl-ed-sel">Click any element on the page</strong><span id="pl-ed-size"></span></div>
      <div class="pl-ed-form">
        <label class="pl-field">Text content <textarea id="pl-ed-text" rows="2" placeholder="Text-only elements"></textarea></label>
        <div class="pl-diff-grid">
          <label class="pl-field">Background <input type="color" id="pl-ed-bg" data-ed-prop="background-color"></label>
          <label class="pl-field">Text color <input type="color" id="pl-ed-color" data-ed-prop="color"></label>
          <label class="pl-field">Font size (px) <input type="number" id="pl-ed-font-size" data-ed-prop="font-size" min="4" max="300" step="1"></label>
          <label class="pl-field">Font weight <select id="pl-ed-font-weight" data-ed-prop="font-weight">${[300,400,500,600,700,800,900].map(w => `<option value="${w}">${w}</option>`).join('')}</select></label>
          <label class="pl-field">Padding (px) <input type="number" id="pl-ed-padding" data-ed-prop="padding" step="1"></label>
          <label class="pl-field">Margin (px) <input type="number" id="pl-ed-margin" data-ed-prop="margin" step="1"></label>
          <label class="pl-field">Gap (px) <input type="number" id="pl-ed-gap" data-ed-prop="gap" step="1"></label>
          <label class="pl-field">Radius (px) <input type="number" id="pl-ed-radius" data-ed-prop="border-radius" step="1"></label>
          <label class="pl-field">Width (px) <input type="number" id="pl-ed-width" data-ed-prop="width" step="1"></label>
          <label class="pl-field">Height (px) <input type="number" id="pl-ed-height" data-ed-prop="height" step="1"></label>
          <label class="pl-field">Move X (px) <input type="number" id="pl-ed-move-x" step="1" value="0"></label>
          <label class="pl-field">Move Y (px) <input type="number" id="pl-ed-move-y" step="1" value="0"></label>
          <label class="pl-field pl-diff-wide">Opacity <span class="pl-diff-range"><input type="range" id="pl-ed-opacity" min="0" max="100" value="100"><span id="pl-ed-opacity-val">100%</span></span></label>
        </div>
        <div class="pl-site-actions">
          <button type="button" class="pl-btn" id="pl-ed-undo" disabled>Undo</button>
          <button type="button" class="pl-btn" id="pl-ed-redo" disabled>Redo</button>
          <button type="button" class="pl-btn" id="pl-ed-reset-el">Reset element</button>
          <button type="button" class="pl-btn" id="pl-ed-reset-all">Restore page</button>
        </div>
        <div class="pl-sp-sec-title"><span>Changes (<span id="pl-ed-count">0</span>)</span></div>
        <div id="pl-ed-diff" class="pl-ed-diff"></div>
        <div class="pl-site-actions wrap">
          <button type="button" class="pl-btn" id="pl-ed-copy-css">Copy CSS diff</button>
          <button type="button" class="pl-btn" id="pl-ed-copy-tailwind">Copy Tailwind</button>
          <button type="button" class="pl-btn pl-btn-primary" id="pl-ed-copy-prompt">Copy AI prompt</button>
        </div>
        <div class="pl-site-status" id="pl-ed-status" role="status" aria-live="polite"></div>
      </div>
    </div>`;
    const sheet = editModal;
    const status = sheet.querySelector('#pl-ed-status');
    sheet.querySelector('#pl-ed-close').onclick = closeLiveEdit;
    sheet.querySelector('#pl-ed-text').addEventListener('change', e => {
      applyLiveText(e.target.value);
      status.textContent = 'Text updated (temporary until close/reload).';
    });
    const numberSuffix = { 'font-size': 'px', padding: 'px', margin: 'px', gap: 'px', 'border-radius': 'px', width: 'px', height: 'px' };
    sheet.querySelectorAll('[data-ed-prop]').forEach(input => {
      input.addEventListener('change', e => {
        const prop = e.target.dataset.edProp;
        let val = e.target.value;
        if (numberSuffix[prop]) {
          if (val === '') { applyLiveStyle(prop, ''); return; }
          val = `${Number(val) || 0}${numberSuffix[prop]}`;
        }
        applyLiveStyle(prop, val);
        status.textContent = 'Change applied (temporary until close/reload).';
      });
    });
    const opInput = sheet.querySelector('#pl-ed-opacity');
    opInput.addEventListener('input', e => { sheet.querySelector('#pl-ed-opacity-val').textContent = `${e.target.value}%`; });
    opInput.addEventListener('change', e => { applyLiveStyle('opacity', String(U.clamp(Number(e.target.value) / 100, 0, 1))); status.textContent = 'Opacity applied (temporary).'; });
    const moveX = sheet.querySelector('#pl-ed-move-x');
    const moveY = sheet.querySelector('#pl-ed-move-y');
    const syncMove = () => {
      if (!liveEditState || !liveEditState.currentEl) return;
      liveEditState.moveX = Number(moveX.value) || 0;
      liveEditState.moveY = Number(moveY.value) || 0;
      applyLiveStyle('transform', `translate(${liveEditState.moveX}px, ${liveEditState.moveY}px)`);
      status.textContent = 'Move applied (temporary).';
    };
    moveX.addEventListener('change', syncMove);
    moveY.addEventListener('change', syncMove);
    sheet.querySelector('#pl-ed-undo').onclick = undoLiveEdit;
    sheet.querySelector('#pl-ed-redo').onclick = redoLiveEdit;
    sheet.querySelector('#pl-ed-reset-el').onclick = () => { resetLiveElement(); status.textContent = 'Selected element restored.'; };
    sheet.querySelector('#pl-ed-reset-all').onclick = () => { restoreAllLiveEdits(); refreshLiveEditSelection(); renderLiveEditDiff(); status.textContent = 'Page restored to original.'; showToast('Page restored to original'); };
    sheet.querySelector('#pl-ed-copy-css').onclick = async () => {
      const css = liveEditCssDiff();
      if (!css) { status.textContent = 'No changes to copy.'; return; }
      const ok = await U.copyText(css);
      status.textContent = ok ? 'CSS diff copied.' : 'Copy failed.';
      showToast(ok ? 'Copied CSS diff' : 'Copy failed');
    };
    sheet.querySelector('#pl-ed-copy-tailwind').onclick = async () => {
      const tw = liveEditTailwindDiff();
      if (!tw) { status.textContent = 'No Tailwind-style changes to copy.'; return; }
      const ok = await U.copyText(tw);
      status.textContent = ok ? 'Tailwind diff copied.' : 'Copy failed.';
      showToast(ok ? 'Copied Tailwind diff' : 'Copy failed');
    };
    sheet.querySelector('#pl-ed-copy-prompt').onclick = async () => {
      const prompt = liveEditPrompt();
      const ok = await U.copyText(prompt);
      status.textContent = ok ? 'AI prompt copied.' : 'Copy failed.';
      showToast(ok ? 'Copied AI prompt' : 'Copy failed');
    };
    renderLiveEditDiff();
  }

  function getLiveEditAgentSnapshot() {
    if (!liveEditState) return null;
    return {
      active: Boolean(S.editOpen),
      url: location.href,
      selected: liveEditState.currentEl ? U.selectorOf(liveEditState.currentEl) : null,
      changes: liveEditState.applied.map(c => ({ selector: c.selector, property: c.prop, before: c.before, after: c.after }))
    };
  }

  // ── Unified QA Report ─────────────────────────────────────────
  function closeQaReport() {
    reportModal.style.display = 'none';
    reportModal.innerHTML = '';
    reportModal.onclick = null;
    syncToolbar();
  }

  async function buildQaReport() {
    const context = await buildAgentContext('report');
    return {
      version: 1,
      generatedAt: new Date().toISOString(),
      page: context.page,
      selection: context.selection,
      accessibility: context.accessibility,
      css: context.css,
      siteCapture: context.siteCapture,
      liveEdits: context.liveEdits,
      visualDiff: context.visualDiff
    };
  }

  function qaReportMarkdown(r) {
    const lines = [
      `# PixelLens QA Report — ${r.page?.title || '(untitled)'}`,
      '',
      `- **URL:** ${r.page?.url || ''}`,
      `- **Viewport:** ${r.page?.viewport?.width || '?'}×${r.page?.viewport?.height || '?'}${r.page?.scheme ? ` (${r.page.scheme})` : ''}`,
      `- **Generated:** ${r.generatedAt}`,
      '',
      '## Overview'
    ];
    const ov = r.page?.overflow;
    lines.push(ov ? (ov.overflow ? `- **Overflow:** horizontal overflow +${ov.delta}px (${ov.scrollWidth}px page in ${ov.viewportWidth}px viewport)` : '- **Overflow:** none at current viewport') : '- **Overflow:** not measured');
    if (r.accessibility) lines.push(`- **Accessibility score:** ${r.accessibility.score}/100 (${r.accessibility.counts?.error || 0} errors, ${r.accessibility.counts?.warning || 0} warnings)`);
    if (r.css) lines.push(`- **CSS:** ${r.css.counts?.rules || 0} rules · ${r.css.counts?.mediaRules || 0} @media · ${(r.css.breakpoints || []).length} breakpoints · ${r.css.variableCount || 0} variables`);
    if (r.siteCapture) lines.push(`- **Site capture:** ${(r.siteCapture.pages || []).filter(p => p.status === 'ok').length}/${(r.siteCapture.pages || []).length} pages merged · ${(r.siteCapture.palette || []).length} colors · ${(r.siteCapture.fonts || []).length} fonts`);
    if (r.visualDiff) lines.push(`- **Visual diff:** ${r.visualDiff.pct}% of covered pixels changed (${r.visualDiff.changed} of ${r.visualDiff.covered})`);
    if (r.liveEdits?.changes?.length) lines.push(`- **Live edits:** ${r.liveEdits.changes.length} temporary change(s)`);
    lines.push('');
    if (r.accessibility) {
      const a = r.accessibility;
      lines.push('## Accessibility');
      lines.push(`Score: ${a.score}/100 — ${a.counts?.error || 0} errors · ${a.counts?.warning || 0} warnings · ${a.counts?.info || 0} info`);
      if (a.contrast) lines.push(`Contrast: ${a.contrast.failed} below AA · ${a.contrast.passed} pass · ${a.contrast.review} need review`);
      (a.findings || []).slice(0, 60).forEach(f => lines.push(`- **[${String(f.severity || '').toUpperCase()}] ${f.category}: ${f.message}**${f.selector ? ` — \`${f.selector}\`` : ''}${f.detail ? ` — ${f.detail}` : ''}`));
      if ((a.findings || []).length > 60) lines.push(`- …${a.findings.length - 60} more findings`);
      lines.push('');
    }
    if (r.css) {
      lines.push('## CSS & Breakpoints');
      const c = r.css.counts || {};
      lines.push(`- Stylesheets: ${c.stylesheets || 0} · Rules: ${c.rules || 0} · @media: ${c.mediaRules || 0} · @font-face: ${c.fontFaces || 0} · Keyframes: ${c.keyframes || 0}`);
      lines.push(`- Breakpoints: ${(r.css.breakpoints || []).map(b => `${b.px}px`).join(', ') || 'none'}`);
      lines.push(`- CSS variables: ${r.css.variableCount || 0}`);
      const baseVars = Object.entries(r.css.variables?.base || {}).slice(0, 30);
      if (baseVars.length) {
        lines.push('- Base variables: ' + baseVars.map(([k, v]) => `\`${k}: ${v}\``).join(', '));
      }
      lines.push('');
    }
    if (r.siteCapture) {
      const s = r.siteCapture;
      lines.push('## Site Capture');
      lines.push(`Pages: ${(s.pages || []).map(p => `${p.status === 'ok' ? 'OK' : p.status.toUpperCase()} ${p.url}`).join('; ')}`);
      lines.push(`Merged palette: ${(s.palette || []).slice(0, 12).map(c => `${c.name} ${c.hex}`).join(', ') || 'none'}`);
      lines.push(`Fonts: ${(s.fonts || []).map(f => f.name).join(', ') || 'none'}`);
      lines.push(`Breakpoints: ${(s.breakpoints || []).map(b => b + 'px').join(', ') || 'none'}`);
      lines.push('');
    }
    if (r.visualDiff) {
      const d = r.visualDiff;
      lines.push('## Visual Diff');
      lines.push(`- Reference: ${d.reference || 'reference'}`);
      lines.push(`- Changed: ${d.pct}% of covered pixels (${d.changed} / ${d.covered})`);
      if (d.bbox) lines.push(`- Change box: ${d.bbox.width}×${d.bbox.height} at (${d.bbox.x}, ${d.bbox.y})`);
      lines.push('');
    }
    if (r.liveEdits?.changes?.length) {
      lines.push('## Live Edit Changes');
      r.liveEdits.changes.forEach(c => lines.push(`- \`${c.selector}\`: \`${c.property}\` from \`${c.before || 'unset'}\` to \`${c.after}\``));
      lines.push('');
    }
    if (r.selection) {
      lines.push('## Selected Element');
      lines.push(`- Selector: \`${r.selection.selector}\` (${r.selection.tag})`);
      lines.push(`- Box: ${r.selection.box.width}×${r.selection.box.height} at (${r.selection.box.x}, ${r.selection.box.y})`);
      if (r.selection.text) lines.push(`- Text: ${r.selection.text}`);
      lines.push('');
    }
    lines.push('> Automated local checks only — manual keyboard, screen-reader, and real-device testing are still recommended.');
    return lines.join('\n') + '\n';
  }

  function qaReportHtml(r) {
    const esc = U.escHtml;
    const md = qaReportMarkdown(r);
    const a = r.accessibility;
    const chips = [
      a ? `Accessibility ${a.score}/100` : null,
      r.page?.overflow?.overflow ? `Overflow +${r.page.overflow.delta}px` : 'No overflow',
      r.css ? `${r.css.counts?.rules || 0} CSS rules` : null,
      r.visualDiff ? `Visual diff ${r.visualDiff.pct}%` : null,
      r.liveEdits?.changes?.length ? `${r.liveEdits.changes.length} live edits` : null,
      r.siteCapture ? `${(r.siteCapture.pages || []).filter(p => p.status === 'ok').length} pages merged` : null
    ].filter(Boolean);
    return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>PixelLens QA Report — ${esc(r.page?.title || '')}</title><style>body{font:14px/1.55 system-ui,sans-serif;margin:32px auto;max-width:960px;padding:0 18px;color:#111}h1{margin:0 0 6px}.chips{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.chip{padding:4px 9px;border-radius:999px;background:#eef2ff;border:1px solid #c7d2fe;font-size:12px}.meta{color:#555}.section{margin-top:22px}pre{white-space:pre-wrap;background:#f8fafc;border:1px solid #d5d9e2;border-radius:10px;padding:14px;font:12px/1.5 ui-monospace,monospace}table{border-collapse:collapse;width:100%;margin-top:8px}td,th{border:1px solid #d5d9e2;padding:6px;text-align:left}code{font-size:11px}</style></head><body><h1>PixelLens QA Report — ${esc(r.page?.title || '(untitled)')}</h1><p class="meta">${esc(r.page?.url || '')} · ${r.page?.viewport?.width || '?'}×${r.page?.viewport?.height || '?'} · generated ${esc(r.generatedAt)}</p><div class="chips">${chips.map(c => `<span class="chip">${esc(c)}</span>`).join('')}</div><div class="section"><pre>${esc(md)}</pre></div></body></html>`;
  }

  async function openQaReport() {
    reportModal.style.display = 'flex';
    syncToolbar();
    reportModal.onclick = e => { if (e.target === reportModal) closeQaReport(); };
    reportModal.innerHTML = `<div class="pl-modal-card pl-report-card" role="dialog" aria-modal="true" aria-label="QA Report">
      <div class="pl-sp-sec-title"><span>QA Report</span><button type="button" class="pl-btn" id="pl-rep-close" aria-label="Close QA report">✕</button></div>
      <div class="pl-contrast-note">Combines accessibility, CSS/breakpoints, overflow, visual diff, live edits, selected element, and site capture into one local report.</div>
      <div class="pl-site-status" id="pl-rep-status" role="status" aria-live="polite">Building report…</div>
      <div class="pl-rep-preview" id="pl-rep-preview"><pre class="pl-code"></pre></div>
      <div class="pl-site-actions wrap">
        <button type="button" class="pl-btn" id="pl-rep-refresh">Rescan</button>
        <select id="pl-rep-fmt" class="pl-btn" style="background:#1e293b;color:#f8fafc"><option value="md">Markdown</option><option value="html">HTML</option><option value="json">JSON</option></select>
        <button type="button" class="pl-btn" id="pl-rep-copy">Copy</button>
        <button type="button" class="pl-btn pl-btn-primary" id="pl-rep-dl">Download</button>
        <button type="button" class="pl-btn" id="pl-rep-agent">Send to Agent (MCP)</button>
      </div>
    </div>`;
    const status = reportModal.querySelector('#pl-rep-status');
    const preview = reportModal.querySelector('#pl-rep-preview');
    const fmtSel = reportModal.querySelector('#pl-rep-fmt');
    let report = null;
    const renderText = () => {
      if (!report) return '';
      const fmt = fmtSel.value;
      if (fmt === 'json') return JSON.stringify(report, null, 2) + '\n';
      if (fmt === 'html') return qaReportHtml(report);
      return qaReportMarkdown(report);
    };
    const renderPreview = () => {
      const fmt = fmtSel.value;
      const txt = renderText();
      preview.innerHTML = `<pre class="pl-code">${U.escHtml(fmt === 'html' ? txt.slice(0, 22000) : txt.slice(0, 40000))}</pre>`;
      status.textContent = report ? `Report ready — ${fmt === 'json' ? 'JSON' : fmt === 'html' ? 'HTML' : 'Markdown'} · ${(new TextEncoder().encode(txt).length / 1024).toFixed(1)} KB` : 'No report data.';
    };
    const rebuild = async () => {
      status.textContent = 'Building report…';
      try { report = await buildQaReport(); renderPreview(); }
      catch (err) { report = null; status.textContent = `Could not build report: ${(err && err.message) || err}`; preview.innerHTML = ''; }
    };
    reportModal.querySelector('#pl-rep-close').onclick = closeQaReport;
    reportModal.querySelector('#pl-rep-refresh').onclick = rebuild;
    fmtSel.addEventListener('change', renderPreview);
    reportModal.querySelector('#pl-rep-copy').onclick = async () => {
      if (!report) return;
      const ok = await U.copyText(renderText());
      status.textContent = ok ? 'Report copied to clipboard.' : 'Copy failed.';
      showToast(ok ? 'Copied QA report' : 'Copy failed');
    };
    reportModal.querySelector('#pl-rep-dl').onclick = async () => {
      if (!report) return;
      const fmt = fmtSel.value;
      const ext = fmt === 'md' ? 'md' : fmt;
      const mime = fmt === 'json' ? 'application/json' : fmt === 'html' ? 'text/html;charset=utf-8' : 'text/markdown;charset=utf-8';
      const slug = (location.hostname || 'page').replace(/[^a-z0-9.-]/gi, '-');
      const ok = await U.saveBlob(new Blob([renderText()], { type: mime }), `${slug}-qa-report.${ext}`);
      status.textContent = ok ? `Saved ${slug}-qa-report.${ext}.` : 'Download failed.';
    };
    reportModal.querySelector('#pl-rep-agent').onclick = async () => {
      status.textContent = 'Sending report context to local bridge…';
      const res = await pushAgentContext('report');
      status.textContent = res && res.ok ? 'Sent QA context to local bridge — your MCP agent can read it now.' : 'Local bridge offline — run: node bridge/server.js';
    };
    reportModal.querySelector('#pl-rep-close').focus();
    await rebuild();
  }

  // ── Multi-page Site Capture ───────────────────────────────────
  function closeSiteCapture() {
    siteCaptureToken++;
    siteModal.style.display = 'none';
    siteModal.innerHTML = '';
    siteModal.onclick = null;
  }

  function openSiteCapture() {
    siteCaptureToken++;
    siteModal.style.display = 'flex';
    siteModal.onclick = e => { if (e.target === siteModal) closeSiteCapture(); };
    renderSiteCaptureForm();
  }

  function renderSiteCaptureForm() {
    siteModal.innerHTML = `<div class="pl-modal-card pl-site-card" role="dialog" aria-modal="true" aria-label="Capture site">
      <div class="pl-sp-sec-title"><span>Capture site</span><button type="button" class="pl-btn" id="pl-site-close" aria-label="Close site capture">✕</button></div>
      <div class="pl-contrast-note">Scan same-origin pages and merge colors, typography, spacing, radii, breakpoints and CSS variables into one design system. Pages load one at a time in a hidden frame; nothing leaves your browser.</div>
      <div class="pl-site-form">
        <label class="pl-check"><input type="checkbox" id="pl-site-links" checked> Follow same-origin links on this page</label>
        <label class="pl-check"><input type="checkbox" id="pl-site-sitemap-auto" checked> Try /sitemap.xml if available</label>
        <label class="pl-field">Max pages <input type="number" id="pl-site-max" min="1" max="15" value="5"></label>
        <label class="pl-field">Sitemap URL (optional) <input type="text" id="pl-site-sitemap" placeholder="https://site.com/sitemap.xml"></label>
        <label class="pl-field">Extra URLs (one per line) <textarea id="pl-site-urls" rows="3" placeholder="https://site.com/pricing"></textarea></label>
      </div>
      <div class="pl-contrast-note">Skipped automatically: login, logout, signup, cart, checkout, account, admin, password, download links, file assets, mailto/tel/javascript links.</div>
      <div class="pl-site-actions">
        <button type="button" class="pl-btn" id="pl-site-cancel">Cancel</button>
        <button type="button" class="pl-btn pl-btn-primary" id="pl-site-start">Start scan</button>
      </div>
      <div class="pl-site-status" id="pl-site-status" role="status"></div>
    </div>`;
    siteModal.querySelector('#pl-site-close').onclick = closeSiteCapture;
    siteModal.querySelector('#pl-site-cancel').onclick = closeSiteCapture;
    siteModal.querySelector('#pl-site-start').onclick = startSiteCaptureFromForm;
    siteModal.querySelector('#pl-site-close').focus();
  }

  function normalizeSiteUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim(), location.href);
      if (!/^https?:$/.test(u.protocol) && u.protocol !== location.protocol) return null;
      if (u.origin !== location.origin && !(u.protocol === 'file:' && location.protocol === 'file:')) return null;
      u.hash = '';
      return u.href;
    } catch (_) { return null; }
  }

  function discoverSiteLinks() {
    const cur = location.href.split('#')[0];
    const skipRe = /(?:^|[\/._-])(login|logout|signin|signout|signup|register|cart|checkout|account|admin|password|reset|delete|remove|download|wp-admin|wp-login)(?:[\/._-]|$)/i;
    const fileRe = /\.(?:png|jpe?g|gif|webp|svg|ico|pdf|zip|rar|7z|mp4|mp3|wav|css|js|json|xml|txt|csv|docx?|xlsx?|pptx?)(?:$|\?)/i;
    const out = [];
    for (const a of document.querySelectorAll('a[href]')) {
      if (U.isOwnUi(a) || a.hasAttribute('download')) continue;
      let u;
      try { u = new URL(a.href, location.href); } catch (_) { continue; }
      if (!/^https?:$/.test(u.protocol) && u.protocol !== location.protocol) continue;
      if (u.origin !== location.origin && !(u.protocol === 'file:' && location.protocol === 'file:')) continue;
      u.hash = '';
      if (u.href === cur) continue;
      if (skipRe.test(u.pathname + u.search)) continue;
      if (fileRe.test(u.pathname)) continue;
      out.push(u.href);
      if (out.length >= 80) break;
    }
    return [...new Set(out)];
  }

  async function fetchSitemapUrls(sitemapUrl) {
    const res = await fetch(sitemapUrl, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const locsOf = t => [...String(t).matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map(m => m[1].replace(/&amp;/g, '&').trim());
    if (/<sitemapindex/i.test(text)) {
      const out = [];
      for (const child of locsOf(text).slice(0, 3)) {
        if (out.length >= 40) break;
        try {
          const r = await fetch(child, { credentials: 'same-origin' });
          if (!r.ok) continue;
          out.push(...locsOf(await r.text()));
        } catch (_) {}
      }
      return out;
    }
    return locsOf(text);
  }

  function loadSiteFrame(iframe, url, timeout = 15000) {
    return new Promise(resolve => {
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        iframe.onload = null;
        iframe.onerror = null;
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), timeout);
      iframe.onload = () => {
        try {
          const cur = iframe.contentWindow?.location?.href || '';
          if (cur === 'about:blank' && url !== 'about:blank') return;
        } catch (_) {}
        finish(true);
      };
      iframe.onerror = () => finish(false);
      try { iframe.src = url; } catch (_) { finish(false); }
    });
  }

  function mergeSiteModels(models) {
    const first = models[0].model;
    const colorMap = new Map(), fontMap = new Map(), typeMap = new Map();
    const spMap = new Map(), radMap = new Map(), shMap = new Map(), compMap = new Map();
    const bpSet = new Set(), iconSet = new Set(), motionMap = new Map(), respMap = new Map(), sections = [];
    const cssVars = { base: {}, light: {}, dark: {} };
    const gridCounts = new Map();
    for (const { url, model } of models) {
      (model.palette || []).forEach(c => {
        const cur = colorMap.get(c.hex) || { name: c.name, hex: c.hex, count: 0, roles: new Set() };
        cur.count += c.count || 1;
        (c.roles || []).forEach(role => cur.roles.add(role));
        colorMap.set(c.hex, cur);
      });
      (model.fonts || []).forEach(f => {
        const cur = fontMap.get(f.name) || { name: f.name, weights: new Set(), count: 0 };
        (f.weights || []).forEach(weight => cur.weights.add(weight));
        cur.count += 1;
        fontMap.set(f.name, cur);
      });
      (model.typeScale || []).forEach(t => {
        const key = `${t.fam}|${t.size}|${t.weight}`;
        const cur = typeMap.get(key) || { ...t, count: 0 };
        cur.count += t.count || 1;
        cur.heading = Boolean(cur.heading || t.heading);
        if (!cur.sample && t.sample) cur.sample = t.sample;
        typeMap.set(key, cur);
      });
      (model.spacing || []).forEach(v => spMap.set(v, (spMap.get(v) || 0) + 1));
      (model.radii || []).forEach(v => radMap.set(v, (radMap.get(v) || 0) + 1));
      (model.shadows || []).forEach(v => shMap.set(v, (shMap.get(v) || 0) + 1));
      (model.comps || []).forEach(c => {
        const key = `${c.kind}|${c.label}|${c.height}|${c.bg}|${c.color}`;
        if (!compMap.has(key)) compMap.set(key, c);
      });
      (model.breakpoints || []).forEach(v => bpSet.add(v));
      (model.iconLibs || []).forEach(v => iconSet.add(v));
      (model.motion || []).forEach(v => motionMap.set(v, (motionMap.get(v) || 0) + 1));
      (model.respType || []).forEach(rt => {
        const key = `${rt.sel}|${rt.media}|${rt.size}`;
        if (!respMap.has(key)) respMap.set(key, rt);
      });
      (model.sections || []).forEach(sec => { if (sections.length < 24) sections.push({ ...sec, page: url }); });
      for (const kind of ['base', 'light', 'dark']) Object.assign(cssVars[kind], model.cssVars?.[kind] || {});
      gridCounts.set(model.gridBase, (gridCounts.get(model.gridBase) || 0) + 1);
    }
    const gridBase = [...gridCounts.entries()].filter(([g]) => g > 0).sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
    const palette = [...colorMap.values()].sort((a, b) => b.count - a.count).slice(0, 32)
      .map(c => ({ name: c.name, hex: c.hex, count: c.count, roles: [...c.roles] }));
    const fonts = [...fontMap.values()].sort((a, b) => b.count - a.count).slice(0, 8)
      .map(f => ({ name: f.name, weights: [...f.weights].sort((a, b) => a - b) }));
    const typeScale = [...typeMap.values()].sort((a, b) => (b.heading - a.heading) || b.size - a.size || b.count - a.count).slice(0, 16)
      .map(t => {
        const role = t.size >= 48 ? 'display' : t.size >= 30 ? 'headline' : t.size >= 22 ? 'title' : t.size >= 16 ? 'body-lg' : t.size >= 14 ? 'body' : 'caption';
        return { ...t, role };
      });
    const spacing = [...spMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([v]) => v).sort((a, b) => a - b);
    const radii = [...radMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([v]) => v).sort((a, b) => a - b);
    const shadows = [...shMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([v]) => v);
    return {
      ...first,
      siteName: first.siteName,
      host: first.host,
      url: location.href,
      palette, fonts, typeScale, gridBase, spacing, radii, shadows,
      comps: [...compMap.values()].slice(0, 18),
      sections,
      iconLibs: [...iconSet],
      breakpoints: [...bpSet].sort((a, b) => a - b),
      respType: [...respMap.values()].slice(0, 16),
      motion: [...motionMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([v]) => v),
      liveAnims: models.reduce((n, { model }) => n + (model.liveAnims || 0), 0),
      cssVars,
      pages: models.map(({ url, model }) => ({
        url, title: model.siteName, palette: model.palette.length, fonts: model.fonts.length, typeScale: model.typeScale.length
      }))
    };
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function siteReportCsv(result) {
    const { pages, unified } = result;
    const rows = [['type', 'key', 'value', 'notes']];
    rows.push(['site', 'name', unified.siteName, unified.url]);
    rows.push(['site', 'pages', pages.filter(p => p.status === 'ok').length, `${pages.length} attempted`]);
    unified.palette.forEach(c => rows.push(['color', c.name, c.hex, `${c.count} uses; ${c.roles.join(' ')}`]));
    unified.fonts.forEach(f => rows.push(['font', f.name, f.weights.join(' '), '']));
    unified.typeScale.forEach(t => rows.push(['typography', t.role, `${t.fam} ${t.size}px / ${t.weight}`, `line-height ${t.lh}px; ${t.sample || ''}`]));
    unified.spacing.forEach(v => rows.push(['spacing', `${v}px`, `${v}px`, '']));
    unified.radii.forEach(v => rows.push(['radius', v === 9999 ? 'full' : `${v}px`, v === 9999 ? '9999px' : `${v}px`, '']));
    unified.breakpoints.forEach(v => rows.push(['breakpoint', `${v}px`, `${v}px`, '']));
    pages.forEach(p => rows.push(['page', p.title || p.url, p.status, p.status === 'ok' ? `${p.colors} colors, ${p.fonts} fonts` : (p.error || '') + ' — ' + p.url]));
    return rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n';
  }

  function renderSiteProgress(pages, label) {
    siteModal.innerHTML = `<div class="pl-modal-card pl-site-card" role="dialog" aria-modal="true" aria-label="Capture site progress">
      <div class="pl-sp-sec-title"><span>Capture site</span><button type="button" class="pl-btn" id="pl-site-close" aria-label="Close site capture">✕</button></div>
      <div class="pl-site-progress-title">${U.escHtml(label)}</div>
      <div class="pl-site-pages">${pages.map(p => `<div class="pl-site-page ${p.status}"><span class="pl-site-status">${U.escHtml(p.status)}</span><span class="pl-site-url">${U.escHtml(p.title || p.url)}<small>${U.escHtml(p.url)}</small></span><span>${p.status === 'ok' ? `${p.colors} colors · ${p.fonts} fonts` : U.escHtml(p.error || '')}</span></div>`).join('')}</div>
      <div class="pl-site-actions"><button type="button" class="pl-btn" id="pl-site-cancel-scan">Cancel scan</button></div>
    </div>`;
    siteModal.querySelector('#pl-site-close').onclick = closeSiteCapture;
    siteModal.querySelector('#pl-site-cancel-scan').onclick = closeSiteCapture;
  }

  function renderSiteCaptureError(pages) {
    siteModal.innerHTML = `<div class="pl-modal-card pl-site-card" role="dialog" aria-modal="true" aria-label="Capture site failed">
      <div class="pl-sp-sec-title"><span>Capture site</span><button type="button" class="pl-btn" id="pl-site-close" aria-label="Close site capture">✕</button></div>
      <div class="pl-contrast-note">No pages could be read. Same-origin pages that block framing with X-Frame-Options or CSP cannot be scanned.</div>
      <div class="pl-site-pages">${pages.map(p => `<div class="pl-site-page ${p.status}"><span class="pl-site-status">${U.escHtml(p.status)}</span><span class="pl-site-url">${U.escHtml(p.url)}</span><span>${U.escHtml(p.error || '')}</span></div>`).join('')}</div>
      <div class="pl-site-actions"><button type="button" class="pl-btn" id="pl-site-close2">Close</button><button type="button" class="pl-btn pl-btn-primary" id="pl-site-again">Scan again</button></div>
    </div>`;
    siteModal.querySelector('#pl-site-close').onclick = closeSiteCapture;
    siteModal.querySelector('#pl-site-close2').onclick = closeSiteCapture;
    siteModal.querySelector('#pl-site-again').onclick = renderSiteCaptureForm;
  }

  function renderSiteResults(result) {
    const { pages, unified } = result;
    const ok = pages.filter(p => p.status === 'ok').length;
    const slug = (unified.host || 'site').replace(/[^a-z0-9.-]/gi, '-');
    siteModal.innerHTML = `<div class="pl-modal-card pl-site-card" role="dialog" aria-modal="true" aria-label="Site capture results">
      <div class="pl-sp-sec-title"><span>Site capture result</span><button type="button" class="pl-btn" id="pl-site-close" aria-label="Close site capture">✕</button></div>
      <div class="pl-stat-row">
        <span class="pl-badge pl-badge-ok">${ok} page${ok === 1 ? '' : 's'} merged</span>
        <span class="pl-badge">${unified.palette.length} colors</span>
        <span class="pl-badge">${unified.fonts.length} fonts</span>
        <span class="pl-badge">${unified.typeScale.length} type styles</span>
        <span class="pl-badge">${unified.breakpoints.length} breakpoints</span>
      </div>
      <div class="pl-site-pages">${pages.map(p => `<div class="pl-site-page ${p.status}"><span class="pl-site-status">${U.escHtml(p.status)}</span><span class="pl-site-url">${U.escHtml(p.title || p.url)}<small>${U.escHtml(p.url)}</small></span><span>${p.status === 'ok' ? `${p.colors} colors · ${p.fonts} fonts` : U.escHtml(p.error || '')}</span></div>`).join('')}</div>
      <div class="pl-contrast-note">Unified system: ${unified.palette.length} colors · ${unified.fonts.length} fonts · ${unified.typeScale.length} type styles · grid ${unified.gridBase ? unified.gridBase + 'px' : 'free-form'}${unified.breakpoints.length ? ` · breakpoints ${unified.breakpoints.join(', ')}px` : ''}.</div>
      <div class="pl-site-actions wrap">
        <button type="button" class="pl-btn pl-btn-primary" id="pl-site-dl-md">Download DESIGN.md</button>
        <button type="button" class="pl-btn" id="pl-site-copy-md">Copy DESIGN.md</button>
        <button type="button" class="pl-btn" id="pl-site-dl-agents">Download AGENTS.md</button>
        <button type="button" class="pl-btn" id="pl-site-dl-json">JSON report</button>
        <button type="button" class="pl-btn" id="pl-site-dl-csv">CSV report</button>
        <button type="button" class="pl-btn" id="pl-site-dl-system">Figma System JSON</button>
        <button type="button" class="pl-btn" id="pl-site-dl-zip">All Design ZIP</button>
        <button type="button" class="pl-btn" id="pl-site-send-agent">Send to Agent (MCP)</button>
        <button type="button" class="pl-btn" id="pl-site-again">Scan again</button>
      </div>
      <div class="pl-site-status" id="pl-site-status" role="status" aria-live="polite"></div>
    </div>`;
    const status = siteModal.querySelector('#pl-site-status');
    const getMd = () => window.PLDesign.markdown(unified);
    const getTokens = () => window.PLDesign.designTokens(unified, 28, 14, 18);
    siteModal.querySelector('#pl-site-close').onclick = closeSiteCapture;
    siteModal.querySelector('#pl-site-again').onclick = renderSiteCaptureForm;
    siteModal.querySelector('#pl-site-send-agent').onclick = async () => {
      status.textContent = 'Sending site capture context to local bridge…';
      const res = await pushAgentContext('site');
      status.textContent = res && res.ok ? 'Sent site capture context to local bridge — your MCP agent can read it now.' : 'Local bridge offline — run: node bridge/server.js';
    };
    siteModal.querySelector('#pl-site-dl-md').onclick = async () => {
      try {
        const md = getMd();
        const okSave = await U.saveBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${slug}-site-design.md`);
        status.textContent = okSave ? `Saved ${slug}-site-design.md (${(new TextEncoder().encode(md).length / 1024).toFixed(1)} KB).` : 'Download failed.';
      } catch (err) { status.textContent = `Failed: ${err && err.message || err}`; }
    };
    siteModal.querySelector('#pl-site-copy-md').onclick = async () => {
      const okCopy = await U.copyText(getMd());
      status.textContent = okCopy ? 'DESIGN.md copied to clipboard.' : 'Copy failed.';
      showToast(okCopy ? 'Copied unified DESIGN.md' : 'Copy failed');
    };
    siteModal.querySelector('#pl-site-dl-agents').onclick = async () => {
      try {
        const md = getMd();
        const formats = window.PLDesign.exportFormats ? window.PLDesign.exportFormats(unified, md, getTokens()) : {};
        if (!formats.agents) { status.textContent = 'AGENTS.md export is unavailable.'; return; }
        const okSave = await U.saveBlob(new Blob([formats.agents.text], { type: 'text/markdown;charset=utf-8' }), `${slug}-AGENTS.md`);
        status.textContent = okSave ? `Saved ${slug}-AGENTS.md.` : 'Download failed.';
      } catch (err) { status.textContent = `Failed: ${err && err.message || err}`; }
    };
    siteModal.querySelector('#pl-site-dl-json').onclick = async () => {
      try {
        const report = {
          site: { name: unified.siteName, host: unified.host, url: unified.url, generatedAt: new Date().toISOString() },
          pages, tokens: getTokens(), cssVars: unified.cssVars, breakpoints: unified.breakpoints
        };
        const okSave = await U.saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `${slug}-site-report.json`);
        status.textContent = okSave ? `Saved ${slug}-site-report.json.` : 'Download failed.';
      } catch (err) { status.textContent = `Failed: ${err && err.message || err}`; }
    };
    siteModal.querySelector('#pl-site-dl-csv').onclick = async () => {
      try {
        const okSave = await U.saveBlob(new Blob([siteReportCsv(result)], { type: 'text/csv;charset=utf-8' }), `${slug}-site-report.csv`);
        status.textContent = okSave ? `Saved ${slug}-site-report.csv.` : 'Download failed.';
      } catch (err) { status.textContent = `Failed: ${err && err.message || err}`; }
    };
    siteModal.querySelector('#pl-site-dl-system').onclick = async () => {
      try {
        const system = {
          format: 'pixellens-system',
          version: 1,
          name: unified.siteName,
          host: unified.host,
          url: unified.url,
          generatedAt: new Date().toISOString(),
          scheme: unified.scheme,
          gridBase: unified.gridBase,
          colors: (unified.palette || []).map(c => ({ name: c.name, hex: c.hex, roles: c.roles, count: c.count })),
          fonts: unified.fonts || [],
          typeScale: unified.typeScale || [],
          spacing: unified.spacing || [],
          radii: unified.radii || [],
          shadows: unified.shadows || [],
          breakpoints: unified.breakpoints || [],
          components: unified.comps || [],
          cssVars: unified.cssVars || { base: {}, light: {}, dark: {} },
          pages: pages.map(p => ({ url: p.url, title: p.title, status: p.status }))
        };
        const okSave = await U.saveBlob(new Blob([JSON.stringify(system, null, 2)], { type: 'application/json' }), `${slug}-pixellens-system.json`);
        status.textContent = okSave ? `Saved ${slug}-pixellens-system.json — import it in the Figma plugin for variables, styles and components.` : 'Download failed.';
      } catch (err) { status.textContent = `Failed: ${err && err.message || err}`; }
    };
    siteModal.querySelector('#pl-site-dl-zip').onclick = async e => {
      const btn = e.currentTarget;
      const orig = btn.textContent;
      btn.disabled = true; btn.textContent = 'Bundling…';
      status.textContent = 'Building unified DESIGN.md, tokens, CSS and swatches ZIP…';
      try {
        const md = getMd();
        const tokens = getTokens();
        const res = await window.PLDesign.exportAllDesignZip(unified, md, tokens);
        status.textContent = `Downloaded ${res.filename} (${res.fileCount} files · ${(res.sizeBytes / 1024).toFixed(1)} KB).`;
        showToast(`Saved ${res.filename}`, 3200);
      } catch (err) {
        status.textContent = `Bundle export failed: ${err && err.message || err}`;
      } finally { btn.disabled = false; btn.textContent = orig; }
    };
  }

  async function startSiteCaptureFromForm() {
    const max = U.clamp(Number(siteModal.querySelector('#pl-site-max')?.value) || 5, 1, 15);
    const follow = Boolean(siteModal.querySelector('#pl-site-links')?.checked);
    const trySitemap = Boolean(siteModal.querySelector('#pl-site-sitemap-auto')?.checked);
    const manualSitemap = siteModal.querySelector('#pl-site-sitemap')?.value.trim() || '';
    const extraRaw = siteModal.querySelector('#pl-site-urls')?.value || '';
    const token = ++siteCaptureToken;
    if (!window.PLDesign) await U.sendMsg({ type: 'PL_LOAD_DESIGN' });
    if (!window.PLDesign) { showToast('Failed to load DESIGN.md engine'); return; }
    const urls = [];
    const pushUrl = raw => { const u = normalizeSiteUrl(raw); if (u && !urls.includes(u)) urls.push(u); };
    pushUrl(location.href);
    if (follow) discoverSiteLinks().forEach(pushUrl);
    extraRaw.split(/\r?\n/).forEach(line => { if (line.trim()) pushUrl(line); });
    if (manualSitemap || trySitemap) {
      try {
        const smUrl = manualSitemap ? normalizeSiteUrl(manualSitemap) : (location.origin && location.origin !== 'null' ? new URL('/sitemap.xml', location.origin).href : null);
        if (smUrl) {
          const smUrls = await fetchSitemapUrls(smUrl);
          smUrls.forEach(pushUrl);
        }
      } catch (_) {}
    }
    const targets = urls.slice(0, max);
    if (!targets.length) { showToast('No same-origin URLs to scan'); renderSiteCaptureForm(); return; }
    const pages = targets.map(url => ({ url, title: '', status: 'queued', colors: 0, fonts: 0, error: '' }));
    renderSiteProgress(pages, `0 / ${targets.length} queued`);
    const models = [];
    const iframe = document.createElement('iframe');
    iframe.className = 'pl-site-frame';
    iframe.setAttribute('aria-hidden', 'true');
    const capW = U.clamp(Math.min(1440, Math.max(1024, window.innerWidth || 1280)), 1024, 1440);
    iframe.style.cssText = `position:fixed;left:-12000px;top:0;width:${capW}px;height:900px;border:0;opacity:0;pointer-events:none;`;
    document.documentElement.appendChild(iframe);
    try {
      for (let i = 0; i < targets.length; i++) {
        if (token !== siteCaptureToken) return;
        const page = pages[i];
        page.status = 'scanning';
        renderSiteProgress(pages, `${i + 1} / ${targets.length} scanning ${new URL(page.url).pathname || '/'}`);
        try {
          const loaded = await loadSiteFrame(iframe, page.url, 15000);
          if (!loaded) throw new Error('Page did not load');
          const win = iframe.contentWindow;
          const doc = iframe.contentDocument;
          if (!doc || !doc.body) throw new Error('Blocked or cross-origin page');
          await U.sleep(450);
          try { if (win.document.fonts && win.document.fonts.ready) await Promise.race([win.document.fonts.ready, U.sleep(1200)]); } catch (_) {}
          if (token !== siteCaptureToken) return;
          const model = window.PLDesign.extract(doc, win);
          models.push({ url: page.url, model });
          page.status = 'ok';
          page.title = model.siteName;
          page.colors = model.palette.length;
          page.fonts = model.fonts.length;
        } catch (err) {
          page.status = 'failed';
          page.error = String(err && err.message || err).slice(0, 90);
        }
        renderSiteProgress(pages, `${i + 1} / ${targets.length} done`);
      }
    } finally {
      iframe.remove();
    }
    if (token !== siteCaptureToken) return;
    if (!models.length) { renderSiteCaptureError(pages); return; }
    const unified = mergeSiteModels(models);
    const result = { pages, unified, models };
    S.siteCapture = result;
    renderSiteResults(result);
    showToast(`Merged ${models.length} page(s) · ${unified.palette.length} colors`, 3600);
  }

  // ── Screenshot Annotator & Redaction ──────────────────────────
  function closeAnnotator() {
    if (annotateModal) { annotateModal.remove(); annotateModal = null; }
    annotateState = null;
  }

  async function captureForAnnotate() {
    if (annotateCaptureBusy) return;
    annotateCaptureBusy = true;
    const uiNodes = [bmOverlay, distOverlay, rulers, lgOverlay, panel, colorMenu, lgPop, vpPop, measureStrip, hintPill,
      guideLayer, dragRuler, scanLine, figmaBar, figSizePop, figMorePop, figmaTray, schemaPrompt, sidePanel, imgPalModal,
      dsModal, assetModal, fontModal, xpModal, contrastBar, helpModal, fontTrackBar, paHover, paSpot, respStage, restoreBtn,
      toastEl, auditHlLayer, annotateModal].filter(Boolean);
    const prev = uiNodes.map(n => n.style.visibility);
    uiNodes.forEach(n => { n.style.visibility = 'hidden'; });
    try {
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const shot = await U.sendMsg({ type: 'PL_CAPTURE_TAB', format: 'png' });
      const url = shot && (shot.url || shot.dataUrl);
      if (!url) { showToast('Could not capture the tab'); return; }
      const name = `${(location.hostname || 'page').replace(/[^a-z0-9.-]/gi, '-')}-annotated.png`;
      await openAnnotator(url, name);
    } catch (err) {
      showToast(`Screenshot failed: ${(err && err.message) || err}`);
    } finally {
      uiNodes.forEach((n, i) => { n.style.visibility = prev[i]; });
      annotateCaptureBusy = false;
    }
  }

  function openAnnotator(dataUrl, fileName = 'pixel-lens-screenshot.png') {
    closeAnnotator();
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try { buildAnnotator(img); resolve(true); }
        catch (err) { console.error('[PixelLens] annotator failed', err); showToast('Could not open annotator'); resolve(false); }
      };
      img.onerror = () => { showToast('Could not load screenshot'); resolve(false); };
      img.src = dataUrl;
    });

    function buildAnnotator(img) {
      const baseCanvas = document.createElement('canvas');
      baseCanvas.width = img.naturalWidth || img.width || 1;
      baseCanvas.height = img.naturalHeight || img.height || 1;
      baseCanvas.getContext('2d').drawImage(img, 0, 0);
      const W = baseCanvas.width, H = baseCanvas.height;
      const measureCtx = document.createElement('canvas').getContext('2d') || baseCanvas.getContext('2d');
      const state = {
        baseCanvas, width: W, height: H, fileName, layers: [], selectedId: null,
        tool: 'rect', color: '#ff3b30', strokeWidth: 4, textValue: 'Label', stepNext: 1,
        zoom: 1, fit: 1, history: [], future: [], idSeq: 1, drag: null
      };
      annotateState = state;
      const TOOLS = [
        ['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['arrow', 'Arrow'], ['line', 'Line'],
        ['pencil', 'Pencil'], ['highlight', 'Highlight'], ['text', 'Text'], ['step', 'Step number'],
        ['redact', 'Redact'], ['blur', 'Blur'], ['pixelate', 'Pixelate']
      ];
      const modal = mk('div', 'pl-annot-modal');
      annotateModal = modal;
      modal.innerHTML = `<div class="pl-annot-card" role="dialog" aria-modal="true" aria-label="Screenshot annotator" tabindex="-1">
        <div class="pl-annot-head"><div><strong>Annotate screenshot</strong><span class="pl-annot-sub">${W} × ${H} px · local only · redaction is baked into exported PNG</span></div><button class="pl-btn" id="pl-annot-close" aria-label="Close annotator">✕</button></div>
        <div class="pl-annot-tools" role="toolbar" aria-label="Annotation tools">
          <div class="pl-annot-toolgroup" id="pl-annot-tools">${TOOLS.map(([id, label]) => `<button type="button" class="pl-btn ${id === 'rect' ? 'pl-btn-primary' : ''}" data-tool="${id}" title="${label}">${label}</button>`).join('')}</div>
          <span class="pl-annot-sep"></span>
          <label class="pl-annot-field">Color <input type="color" id="pl-annot-color" value="#ff3b30" aria-label="Annotation color"></label>
          <label class="pl-annot-field">Size <input type="number" id="pl-annot-width" min="1" max="40" value="4" aria-label="Stroke or text size"></label>
          <label class="pl-annot-field">Text <input type="text" id="pl-annot-text" maxlength="80" value="Label" aria-label="Text label"></label>
          <span class="pl-annot-sep"></span>
          <button type="button" class="pl-btn" id="pl-annot-undo" title="Undo (Ctrl+Z)" disabled>↶</button>
          <button type="button" class="pl-btn" id="pl-annot-redo" title="Redo (Ctrl+Shift+Z)" disabled>↷</button>
          <span class="pl-annot-sep"></span>
          <button type="button" class="pl-btn" id="pl-annot-zoom-out" title="Zoom out">−</button>
          <span id="pl-annot-zoom-lbl" class="pl-annot-zoom">100%</span>
          <button type="button" class="pl-btn" id="pl-annot-zoom-in" title="Zoom in">+</button>
          <button type="button" class="pl-btn" id="pl-annot-fit" title="Fit to window">Fit</button>
        </div>
        <div class="pl-annot-main">
          <div class="pl-annot-stage" id="pl-annot-stage"><canvas id="pl-annot-canvas"></canvas></div>
          <aside class="pl-annot-side">
            <div class="pl-sp-sec-title"><span>Layers</span><span id="pl-annot-count">0</span></div>
            <div id="pl-annot-layers" class="pl-annot-layers"></div>
            <div class="pl-annot-actions">
              <button type="button" class="pl-btn" id="pl-annot-dup">Duplicate</button>
              <button type="button" class="pl-btn" id="pl-annot-lock">Lock</button>
              <button type="button" class="pl-btn" id="pl-annot-up" title="Bring forward">↑</button>
              <button type="button" class="pl-btn" id="pl-annot-down" title="Send backward">↓</button>
              <button type="button" class="pl-btn" id="pl-annot-del">Delete</button>
            </div>
          </aside>
        </div>
        <div class="pl-annot-foot">
          <div class="pl-annot-status" id="pl-annot-status" role="status" aria-live="polite">Drag on the screenshot to draw. Select a layer to move, resize, lock, or delete it.</div>
          <div class="pl-annot-actions">
            <button type="button" class="pl-btn" id="pl-annot-copy">Copy PNG</button>
            <button type="button" class="pl-btn pl-btn-primary" id="pl-annot-dl">Download PNG</button>
          </div>
        </div>
      </div>`;
      uiRoot.appendChild(modal);
      modal.style.display = 'flex';

      const canvas = modal.querySelector('#pl-annot-canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      const status = modal.querySelector('#pl-annot-status');
      const colorInput = modal.querySelector('#pl-annot-color');
      const widthInput = modal.querySelector('#pl-annot-width');
      const textInput = modal.querySelector('#pl-annot-text');
      const undoBtn = modal.querySelector('#pl-annot-undo');
      const redoBtn = modal.querySelector('#pl-annot-redo');
      const lockBtn = modal.querySelector('#pl-annot-lock');
      state.fit = Math.min(1, (window.innerWidth * 0.62) / W, (window.innerHeight * 0.66) / H) || 1;

      const uid = () => state.idSeq++;
      const selectedLayer = () => state.layers.find(l => l.id === state.selectedId) || null;
      const scaleNow = () => state.fit * state.zoom;
      const rgba = (hex, alpha) => {
        const c = U.parseColor(hex) || { r: 0, g: 0, b: 0 };
        return `rgba(${c.r},${c.g},${c.b},${alpha})`;
      };
      function beginChange() {
        state.history.push(JSON.stringify(state.layers));
        if (state.history.length > 40) state.history.shift();
        state.future = [];
        syncButtons();
      }
      function syncButtons() {
        undoBtn.disabled = !state.history.length;
        redoBtn.disabled = !state.future.length;
        const sel = selectedLayer();
        lockBtn.textContent = sel?.locked ? 'Unlock' : 'Lock';
      }
      function syncZoom() {
        const s = scaleNow();
        canvas.style.width = `${Math.max(40, Math.round(W * s))}px`;
        canvas.style.height = `${Math.max(40, Math.round(H * s))}px`;
        modal.querySelector('#pl-annot-zoom-lbl').textContent = `${Math.round(s * 100)}%`;
      }
      function ensureTextSize(l) {
        const size = Math.max(8, Number(l.fontSize) || 20);
        measureCtx.font = `700 ${size}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
        l.fontSize = size;
        l.w = Math.max(24, Math.ceil(measureCtx.measureText(String(l.text || 'Label')).width) + 12);
        l.h = Math.ceil(size * 1.35);
      }
      function bboxOf(l) {
        if (l.type === 'text') { ensureTextSize(l); return { x: l.x, y: l.y, w: l.w, h: l.h }; }
        if (l.type === 'step') return { x: l.x - l.r, y: l.y - l.r, w: l.r * 2, h: l.r * 2 };
        if (l.points && l.points.length) {
          const xs = l.points.map(p => p.x), ys = l.points.map(p => p.y);
          const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys);
          return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
        }
        return { x: Math.min(l.x, l.x + l.w), y: Math.min(l.y, l.y + l.h), w: Math.abs(l.w), h: Math.abs(l.h) };
      }
      function drawLayer(g, l) {
        const color = l.color || '#000';
        const lw = Math.max(1, Number(l.width) || 4);
        g.save();
        g.lineCap = 'round'; g.lineJoin = 'round';
        if (l.type === 'rect') {
          g.fillStyle = rgba(color, 0.12); g.fillRect(l.x, l.y, l.w, l.h);
          g.strokeStyle = color; g.lineWidth = lw; g.strokeRect(l.x, l.y, l.w, l.h);
        } else if (l.type === 'ellipse') {
          const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
          g.beginPath(); g.ellipse(cx, cy, Math.abs(l.w) / 2, Math.abs(l.h) / 2, 0, 0, Math.PI * 2);
          g.fillStyle = rgba(color, 0.12); g.fill();
          g.strokeStyle = color; g.lineWidth = lw; g.stroke();
        } else if (l.type === 'line' || l.type === 'arrow') {
          const pts = l.points || [];
          if (pts.length >= 2) {
            const a = pts[0], b = pts[pts.length - 1];
            g.strokeStyle = color; g.lineWidth = lw; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
            if (l.type === 'arrow') {
              const ang = Math.atan2(b.y - a.y, b.x - a.x), head = Math.max(10, lw * 3.2);
              g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x - head * Math.cos(ang - Math.PI / 7), b.y - head * Math.sin(ang - Math.PI / 7));
              g.moveTo(b.x, b.y); g.lineTo(b.x - head * Math.cos(ang + Math.PI / 7), b.y - head * Math.sin(ang + Math.PI / 7)); g.stroke();
            }
          }
        } else if (l.type === 'pencil' || l.type === 'highlight') {
          const pts = l.points || [];
          if (pts.length) {
            g.strokeStyle = l.type === 'highlight' ? rgba(color, 0.32) : color;
            g.lineWidth = l.type === 'highlight' ? Math.max(12, lw * 4) : lw;
            g.lineCap = l.type === 'highlight' ? 'square' : 'round';
            g.beginPath(); g.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
            if (pts.length === 1) g.lineTo(pts[0].x + 0.1, pts[0].y + 0.1);
            g.stroke();
          }
        } else if (l.type === 'text') {
          ensureTextSize(l);
          const size = l.fontSize;
          g.font = `700 ${size}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`;
          g.textBaseline = 'top';
          g.lineWidth = Math.max(2, size / 7); g.strokeStyle = 'rgba(0,0,0,0.72)'; g.strokeText(String(l.text || 'Label'), l.x, l.y);
          g.fillStyle = color; g.fillText(String(l.text || 'Label'), l.x, l.y);
        } else if (l.type === 'step') {
          const r = Math.max(8, l.r || 14);
          g.beginPath(); g.arc(l.x, l.y, r, 0, Math.PI * 2); g.fillStyle = color; g.fill();
          g.strokeStyle = '#fff'; g.lineWidth = Math.max(1.5, r / 8); g.stroke();
          g.fillStyle = '#fff'; g.font = `800 ${Math.max(11, r * 1.05)}px system-ui, sans-serif`;
          g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(l.n || 1), l.x, l.y + 1);
        } else if (l.type === 'redact') {
          g.fillStyle = color; g.fillRect(l.x, l.y, l.w, l.h);
        } else if (l.type === 'blur') {
          g.beginPath(); g.rect(l.x, l.y, l.w, l.h); g.clip();
          g.filter = `blur(${Math.max(4, l.blur || 14)}px)`; g.drawImage(state.baseCanvas, 0, 0); g.filter = 'none';
        } else if (l.type === 'pixelate') {
          const block = Math.max(6, l.block || 14);
          const sw = Math.max(1, Math.round(l.w / block)), sh = Math.max(1, Math.round(l.h / block));
          const tmp = document.createElement('canvas'); tmp.width = sw; tmp.height = sh;
          const tg = tmp.getContext('2d'); tg.imageSmoothingEnabled = true;
          tg.drawImage(state.baseCanvas, l.x, l.y, l.w, l.h, 0, 0, sw, sh);
          g.beginPath(); g.rect(l.x, l.y, l.w, l.h); g.clip();
          g.imageSmoothingEnabled = false; g.drawImage(tmp, 0, 0, sw, sh, l.x, l.y, l.w, l.h);
        }
        g.restore();
      }
      function drawSelection(g) {
        const sel = selectedLayer();
        if (!sel) return;
        const box = bboxOf(sel), s = scaleNow();
        g.save();
        g.strokeStyle = '#38bdf8'; g.lineWidth = 1.6 / s; g.setLineDash([5 / s, 4 / s]);
        g.strokeRect(box.x - 2 / s, box.y - 2 / s, box.w + 4 / s, box.h + 4 / s);
        if (!sel.locked) {
          const hs = 9 / s;
          g.fillStyle = '#fff'; g.strokeStyle = '#0284c7'; g.setLineDash([]); g.lineWidth = 1.5 / s;
          g.fillRect(box.x + box.w - hs / 2, box.y + box.h - hs / 2, hs, hs);
          g.strokeRect(box.x + box.w - hs / 2, box.y + box.h - hs / 2, hs, hs);
        }
        g.restore();
      }
      function renderCanvas() {
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(state.baseCanvas, 0, 0);
        for (const l of state.layers) drawLayer(ctx, l);
        drawSelection(ctx);
      }
      function renderExportCanvas() {
        const out = document.createElement('canvas'); out.width = W; out.height = H;
        const g = out.getContext('2d');
        g.drawImage(state.baseCanvas, 0, 0);
        for (const l of state.layers) drawLayer(g, l);
        return out;
      }
      function layerLabel(l) {
        const names = { rect: 'Rectangle', ellipse: 'Ellipse', arrow: 'Arrow', line: 'Line', pencil: 'Pencil', highlight: 'Highlighter', text: 'Text', step: `Step ${l.n || 1}`, redact: 'Redact', blur: 'Blur', pixelate: 'Pixelate' };
        return names[l.type] || l.type;
      }
      function renderLayers() {
        const list = modal.querySelector('#pl-annot-layers');
        if (!state.layers.length) list.innerHTML = '<div class="pl-annot-empty">No annotations yet.</div>';
        else list.innerHTML = [...state.layers].reverse().map(l => `<button type="button" class="pl-annot-layer ${l.id === state.selectedId ? 'pl-active' : ''}" data-layer="${l.id}"><span>${U.escHtml(layerLabel(l))}</span><span>${l.locked ? '🔒' : ''}</span></button>`).join('');
        list.querySelectorAll('[data-layer]').forEach(b => b.addEventListener('click', () => {
          state.selectedId = Number(b.dataset.layer);
          renderLayers(); renderCanvas(); syncButtons();
        }));
        modal.querySelector('#pl-annot-count').textContent = String(state.layers.length);
        const sel = selectedLayer();
        if (sel && sel.type === 'text' && deepActive() !== textInput) textInput.value = sel.text || 'Label';
        if (sel && !sel.locked && deepActive() !== colorInput && sel.type !== 'blur' && sel.type !== 'pixelate') colorInput.value = sel.color || state.color;
        syncButtons();
      }
      function updateToolButtons() {
        modal.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('pl-btn-primary', b.dataset.tool === state.tool));
      }
      function toImage(e) {
        const r = canvas.getBoundingClientRect();
        return { x: (e.clientX - r.left) * (W / Math.max(1, r.width)), y: (e.clientY - r.top) * (H / Math.max(1, r.height)) };
      }
      function hitLayer(x, y) {
        const pad = 6 / scaleNow();
        for (let i = state.layers.length - 1; i >= 0; i--) {
          const l = state.layers[i];
          if (l.type === 'step') {
            if (Math.hypot(x - l.x, y - l.y) <= Math.max(8, l.r) + pad) return l;
          } else {
            const b = bboxOf(l);
            if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad) return l;
          }
        }
        return null;
      }
      function nearHandle(x, y, l) {
        const b = bboxOf(l), pad = 12 / scaleNow();
        return Math.abs(x - (b.x + b.w)) <= pad && Math.abs(y - (b.y + b.h)) <= pad;
      }
      function moveLayerTo(l, orig, dx, dy) {
        if (l.points) l.points = orig.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
        else { l.x = orig.x + dx; l.y = orig.y + dy; }
      }
      function resizeLayerTo(l, orig, p) {
        if (l.type === 'step') { l.r = Math.max(10, Math.hypot(p.x - l.x, p.y - l.y)); return; }
        if (l.points) {
          if (l.type === 'line' || l.type === 'arrow') {
            const pts = orig.points.map(pt => ({ ...pt }));
            if (pts.length === 1) pts.push({ ...p }); else pts[pts.length - 1] = { x: p.x, y: p.y };
            l.points = pts; return;
          }
          const b = bboxOf(orig);
          const sx = (p.x - orig.points[0].x) / Math.max(1, (b.x + b.w) - orig.points[0].x || 1);
          const sy = (p.y - orig.points[0].y) / Math.max(1, (b.y + b.h) - orig.points[0].y || 1);
          l.points = orig.points.map(pt => ({
            x: orig.points[0].x + (pt.x - orig.points[0].x) * (Number.isFinite(sx) ? sx : 1),
            y: orig.points[0].y + (pt.y - orig.points[0].y) * (Number.isFinite(sy) ? sy : 1)
          }));
          return;
        }
        if (l.type === 'text') {
          const b = bboxOf(orig);
          const ratio = Math.max(0.2, (p.x - orig.x) / Math.max(1, b.w));
          l.fontSize = U.clamp(Math.round((orig.fontSize || 20) * ratio), 8, 240);
          ensureTextSize(l); return;
        }
        l.x = Math.min(orig.x, p.x); l.y = Math.min(orig.y, p.y);
        l.w = Math.max(4, Math.abs(p.x - orig.x)); l.h = Math.max(4, Math.abs(p.y - orig.y));
      }
      function offsetLayer(l, dx, dy) {
        if (l.points) l.points = l.points.map(p => ({ x: p.x + dx, y: p.y + dy }));
        else { l.x += dx; l.y += dy; }
      }

      syncZoom();
      renderCanvas();
      renderLayers();
      updateToolButtons();

      let drag = null;
      canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        const p = toImage(e);
        const sel = selectedLayer();
        if (sel && !sel.locked && nearHandle(p.x, p.y, sel)) {
          beginChange();
          drag = { mode: 'resize', layer: sel, start: p, orig: JSON.parse(JSON.stringify(sel)) };
          try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          return;
        }
        const hit = hitLayer(p.x, p.y);
        if (hit) {
          state.selectedId = hit.id;
          if (!hit.locked) {
            beginChange();
            drag = { mode: 'move', layer: hit, start: p, orig: JSON.parse(JSON.stringify(hit)) };
            try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          }
          renderLayers(); renderCanvas(); syncButtons();
          return;
        }
        beginChange();
        const tool = state.tool;
        const layer = { id: uid(), type: tool, color: ['redact', 'blur', 'pixelate'].includes(tool) ? '#000000' : state.color, width: state.strokeWidth, locked: false };
        if (tool === 'text') {
          layer.text = state.textValue || 'Label';
          layer.x = p.x; layer.y = p.y;
          layer.fontSize = Math.max(16, state.strokeWidth * 4);
          layer.color = state.color;
          ensureTextSize(layer);
          state.layers.push(layer); state.selectedId = layer.id;
          renderLayers(); renderCanvas(); syncButtons();
          status.textContent = 'Text layer added. Edit the Text field to change it.';
          return;
        }
        if (tool === 'step') {
          layer.type = 'step'; layer.x = p.x; layer.y = p.y;
          layer.r = Math.max(12, state.strokeWidth * 3);
          layer.n = state.stepNext++; layer.color = state.color;
          state.layers.push(layer); state.selectedId = layer.id;
          renderLayers(); renderCanvas(); syncButtons();
          return;
        }
        if (['line', 'arrow', 'pencil', 'highlight'].includes(tool)) {
          layer.points = [{ x: p.x, y: p.y }];
          if (tool === 'highlight') layer.color = state.color;
        } else {
          layer.x = p.x; layer.y = p.y; layer.w = 0; layer.h = 0;
          if (tool === 'blur') layer.blur = 14;
          if (tool === 'pixelate') layer.block = 14;
        }
        state.layers.push(layer); state.selectedId = layer.id;
        drag = { mode: 'draw', layer, start: p };
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        renderCanvas(); syncButtons();
      });
      canvas.addEventListener('pointermove', e => {
        if (!drag) return;
        const p = toImage(e);
        const l = drag.layer;
        if (drag.mode === 'draw') {
          if (l.points) {
            if (l.type === 'pencil' || l.type === 'highlight') {
              const last = l.points[l.points.length - 1];
              if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1.5) l.points.push({ x: p.x, y: p.y });
            } else {
              if (l.points.length === 1) l.points.push({ x: p.x, y: p.y }); else l.points[1] = { x: p.x, y: p.y };
            }
          } else {
            l.x = Math.min(drag.start.x, p.x); l.y = Math.min(drag.start.y, p.y);
            l.w = Math.abs(p.x - drag.start.x); l.h = Math.abs(p.y - drag.start.y);
          }
        } else if (drag.mode === 'move') moveLayerTo(l, drag.orig, p.x - drag.start.x, p.y - drag.start.y);
        else if (drag.mode === 'resize') resizeLayerTo(l, drag.orig, p);
        renderCanvas();
      });
      function endDrag() {
        if (!drag) return;
        const d = drag;
        drag = null;
        const l = d.layer;
        if (d.mode === 'draw') {
          let tooSmall = false;
          if (l.points) tooSmall = l.type === 'line' || l.type === 'arrow' ? l.points.length < 2 || Math.hypot(l.points[1].x - l.points[0].x, l.points[1].y - l.points[0].y) < 3 : l.points.length < 2;
          else tooSmall = l.w < 3 || l.h < 3;
          if (tooSmall) {
            state.layers = state.layers.filter(x => x !== l);
            state.selectedId = state.layers.length ? state.layers[state.layers.length - 1].id : null;
          }
        }
        renderLayers(); renderCanvas(); syncButtons();
      }
      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);

      modal.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => {
        state.tool = b.dataset.tool;
        updateToolButtons();
        const hints = { redact: 'Redact: drag over sensitive data. Exported pixels are replaced.', blur: 'Blur: drag over sensitive data. Blur is baked into the PNG.', pixelate: 'Pixelate: drag over sensitive data. Mosaic is baked into the PNG.', text: 'Text: click where the label should go, then edit the Text field.', step: 'Step number: click to place the next numbered marker.' };
        status.textContent = hints[state.tool] || 'Drag on the screenshot to draw.';
      }));
      colorInput.addEventListener('change', e => {
        state.color = e.target.value;
        const sel = selectedLayer();
        if (sel && !sel.locked && sel.type !== 'blur' && sel.type !== 'pixelate') {
          beginChange(); sel.color = state.color; renderCanvas();
        }
      });
      widthInput.addEventListener('change', e => {
        const val = U.clamp(Number(e.target.value) || 4, 1, 40);
        widthInput.value = String(val);
        state.strokeWidth = val;
        const sel = selectedLayer();
        if (sel && !sel.locked) {
          beginChange();
          if (sel.type === 'text') { sel.fontSize = Math.max(12, val * 4); ensureTextSize(sel); }
          else if (sel.type === 'step') sel.r = Math.max(10, val * 3);
          else sel.width = val;
          renderCanvas();
        }
      });
      textInput.addEventListener('input', e => { state.textValue = e.target.value; });
      textInput.addEventListener('change', e => {
        const val = e.target.value || 'Label';
        state.textValue = val;
        const sel = selectedLayer();
        if (sel && sel.type === 'text' && !sel.locked) {
          beginChange(); sel.text = val; ensureTextSize(sel); renderLayers(); renderCanvas();
        }
      });
      modal.querySelector('#pl-annot-undo').addEventListener('click', undo);
      modal.querySelector('#pl-annot-redo').addEventListener('click', redo);
      function undo() {
        if (!state.history.length) return;
        state.future.push(JSON.stringify(state.layers));
        state.layers = JSON.parse(state.history.pop());
        if (!selectedLayer()) state.selectedId = state.layers.length ? state.layers[state.layers.length - 1].id : null;
        renderLayers(); renderCanvas(); syncButtons();
      }
      function redo() {
        if (!state.future.length) return;
        state.history.push(JSON.stringify(state.layers));
        state.layers = JSON.parse(state.future.pop());
        if (!selectedLayer()) state.selectedId = state.layers.length ? state.layers[state.layers.length - 1].id : null;
        renderLayers(); renderCanvas(); syncButtons();
      }
      modal.querySelector('#pl-annot-zoom-in').addEventListener('click', () => { state.zoom = U.clamp(state.zoom * 1.25, 0.25, 4); syncZoom(); renderCanvas(); });
      modal.querySelector('#pl-annot-zoom-out').addEventListener('click', () => { state.zoom = U.clamp(state.zoom / 1.25, 0.25, 4); syncZoom(); renderCanvas(); });
      modal.querySelector('#pl-annot-fit').addEventListener('click', () => { state.zoom = 1; syncZoom(); renderCanvas(); });
      function deleteSelected() {
        const sel = selectedLayer();
        if (!sel) { status.textContent = 'Select a layer first.'; return; }
        if (sel.locked) { status.textContent = 'Unlock the layer before deleting it.'; return; }
        beginChange();
        state.layers = state.layers.filter(l => l !== sel);
        state.selectedId = state.layers.length ? state.layers[state.layers.length - 1].id : null;
        renderLayers(); renderCanvas(); syncButtons();
      }
      modal.querySelector('#pl-annot-dup').addEventListener('click', () => {
        const sel = selectedLayer();
        if (!sel) { status.textContent = 'Select a layer first.'; return; }
        beginChange();
        const copy = JSON.parse(JSON.stringify(sel));
        copy.id = uid(); copy.locked = false; offsetLayer(copy, 14, 14);
        state.layers.push(copy); state.selectedId = copy.id;
        renderLayers(); renderCanvas(); syncButtons();
      });
      modal.querySelector('#pl-annot-lock').addEventListener('click', () => {
        const sel = selectedLayer();
        if (!sel) { status.textContent = 'Select a layer first.'; return; }
        beginChange(); sel.locked = !sel.locked;
        renderLayers(); renderCanvas(); syncButtons();
      });
      modal.querySelector('#pl-annot-up').addEventListener('click', () => {
        const sel = selectedLayer();
        if (!sel) return;
        const i = state.layers.indexOf(sel);
        if (i < state.layers.length - 1) { beginChange(); [state.layers[i], state.layers[i + 1]] = [state.layers[i + 1], state.layers[i]]; renderLayers(); renderCanvas(); }
      });
      modal.querySelector('#pl-annot-down').addEventListener('click', () => {
        const sel = selectedLayer();
        if (!sel) return;
        const i = state.layers.indexOf(sel);
        if (i > 0) { beginChange(); [state.layers[i], state.layers[i - 1]] = [state.layers[i - 1], state.layers[i]]; renderLayers(); renderCanvas(); }
      });
      modal.querySelector('#pl-annot-del').addEventListener('click', deleteSelected);
      async function getExportBlob() {
        const out = renderExportCanvas();
        return await new Promise(res => out.toBlob(res, 'image/png'));
      }
      modal.querySelector('#pl-annot-copy').addEventListener('click', async () => {
        try {
          const blob = await getExportBlob();
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          status.textContent = 'Copied annotated PNG to clipboard.';
          showToast('Copied annotated PNG');
        } catch (_) {
          status.textContent = 'Clipboard write blocked — use Download PNG instead.';
        }
      });
      modal.querySelector('#pl-annot-dl').addEventListener('click', async () => {
        try {
          const blob = await getExportBlob();
          const ok = await U.saveBlob(blob, fileName || 'pixel-lens-screenshot.png');
          status.textContent = ok ? `Saved ${fileName || 'pixel-lens-screenshot.png'}.` : 'Download failed.';
          showToast(ok ? `Saved ${fileName || 'pixel-lens-screenshot.png'}` : 'Download failed');
        } catch (_) {
          status.textContent = 'Download failed.';
        }
      });
      modal.querySelector('#pl-annot-close').addEventListener('click', closeAnnotator);
      modal.addEventListener('click', e => { if (e.target === modal) closeAnnotator(); });
      modal.addEventListener('keydown', e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAnnotator(); return; }
        if (U.isTypingTarget(e.target)) return;
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
        else if (e.key === 'Delete' || e.key === 'Backspace') { if (selectedLayer()) { e.preventDefault(); deleteSelected(); } }
      });
      modal.querySelector('#pl-annot-close').focus();
    }
  }

  // ── Responsive Mode ────────────────────────────────────────────
  let respCaptureToken = 0;
  let respCaptureCardEl = null;
  let frameInspectState = null;
  let frameMeasureOverlay = null;

  function frameRectOnScreen(frame, rect) {
    const f = frame.getBoundingClientRect();
    const sx = f.width / Math.max(1, frame.clientWidth), sy = f.height / Math.max(1, frame.clientHeight);
    return { left: f.left + rect.left * sx, right: f.left + rect.right * sx,
      top: f.top + rect.top * sy, bottom: f.top + rect.bottom * sy };
  }

  function showFrameMeasurements(first, second) {
    const sameFrame = first.frame === second.frame;
    const a = first.el.getBoundingClientRect(), b = second.el.getBoundingClientRect();
    const segments = U.measureRectGaps(sameFrame ? a : frameRectOnScreen(first.frame, a),
      sameFrame ? b : frameRectOnScreen(second.frame, b));
    if (frameMeasureOverlay) frameMeasureOverlay.remove();
    const overlay = mk('div', '', 'pl-frame-measure-overlay');
    frameMeasureOverlay = overlay;
    overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
    const frame = first.frame, f = frame.getBoundingClientRect();
    const sx = f.width / Math.max(1, frame.clientWidth), sy = f.height / Math.max(1, frame.clientHeight);
    const project = (x, y) => sameFrame ? [f.left + x * sx, f.top + y * sy] : [x, y];
    for (const seg of segments) {
      const [x1, y1] = project(seg.x1, seg.y1), [x2, y2] = project(seg.x2, seg.y2);
      const line = mk('div', '', 'pl-dist-line');
      line.style.cssText = Math.abs(y2 - y1) < 0.1
        ? `left:${Math.min(x1,x2)}px;top:${y1}px;width:${Math.abs(x2-x1)}px;height:2px;`
        : `left:${x1}px;top:${Math.min(y1,y2)}px;width:2px;height:${Math.abs(y2-y1)}px;`;
      const label = mk('div', '', 'pl-dist-label');
      label.textContent = `${Math.round(seg.distance)}px${sameFrame ? '' : ' screen'}`;
      label.style.left = `${(x1+x2)/2}px`; label.style.top = `${(y1+y2)/2}px`;
      overlay.append(line, label);
    }
    uiRoot.appendChild(overlay);
    setTimeout(() => { overlay.remove(); if (frameMeasureOverlay === overlay) frameMeasureOverlay = null; }, 3500);
    showToast(segments.length ? 'Edge distances shown' : 'Elements overlap or share an edge');
  }

  function blobToDataUrl(blob) {
    return new Promise(resolve => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => resolve('');
      r.readAsDataURL(blob);
    });
  }

  function startRespCaptureCard(title) {
    respCaptureToken++;
    const token = respCaptureToken;
    if (respCaptureCardEl) respCaptureCardEl.remove();
    const card = mk('div', 'pl-resp-capture-card');
    card.innerHTML = `<div class="pl-cap-head"><strong>${U.escHtml(title)}</strong><button data-cap-cancel>Cancel</button></div>
      <div class="pl-cap-status">Capturing full pages…</div>`;
    uiRoot.appendChild(card);
    respCaptureCardEl = card;
    card.querySelector('[data-cap-cancel]').onclick = () => {
      respCaptureToken++;
      card.remove();
      respCaptureCardEl = null;
      showToast('Capture cancelled');
    };
    return { card, token, alive: () => respCaptureToken === token };
  }

  function finishRespCaptureCard(screens, files, ctx, title) {
    if (!ctx.alive()) return;
    const card = ctx.card;
    card.innerHTML = `<div class="pl-cap-head"><strong>${U.escHtml(title)}</strong><button data-cap-close>✕</button></div>
      <div class="pl-cap-grid">${screens.map(s => `<div class="pl-cap-shot"><img src="${U.escAttr(s.url)}" alt="${U.escAttr(s.label)}"><span>${U.escHtml(s.label)}</span></div>`).join('')}</div>
      <div class="pl-cap-status">${screens.length} screen(s) · ${files.length} file(s)</div>
      <div class="pl-cap-actions">
        <button class="pl-cap-primary" data-cap-download>Download all</button>
        <button data-cap-figma>Copy for Figma</button>
        ${screens[0]?.url ? '<button data-cap-annotate>Annotate</button>' : ''}
      </div>`;
    card.querySelector('[data-cap-close]').onclick = () => { card.remove(); if (respCaptureCardEl === card) respCaptureCardEl = null; };
    card.querySelector('[data-cap-annotate]')?.addEventListener('click', () => {
      const s = screens[0];
      if (!s || !s.url) return;
      const name = `${String(s.label || 'screen').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-annotated.png`;
      openAnnotator(s.url, name);
    });
    card.querySelector('[data-cap-download]').onclick = async () => {
      if (files.length === 1) { await U.saveBlob(files[0].blob, files[0].name); showToast(`Saved ${files[0].name}`); return; }
      await U.saveBlob(await U.buildZip(files), `${location.hostname || 'screens'}-screens.zip`);
      showToast(`Saved ${files.length} files in ZIP`);
    };
    card.querySelector('[data-cap-figma]').onclick = async () => {
      const gap = 80;
      let ox = 0;
      const maxH = Math.max(1, ...screens.map(s => s.height));
      const groups = screens.map(s => {
        const g = `<g id="${U.escAttr(s.label)}"><image x="${Math.round(ox)}" y="0" width="${s.width}" height="${s.height}" href="${U.escAttr(s.url)}"/></g>`;
        ox += s.width + gap;
        return g;
      });
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(ox - gap)}" height="${maxH}" viewBox="0 0 ${Math.round(ox - gap)} ${Math.round(maxH)}">${groups.join('')}</svg>`;
      const ok = await U.copyText(svg);
      showToast(ok ? `Copied ${screens.length} screen(s) for Figma` : 'Clipboard write failed');
    };
  }

  async function openResponsive() {
    if (S.mode === 'figma') setElementCapture(false);
    S.respOpen = true;
    frameInspectState = null;
    await U.sendMsg({ type: 'PL_ALLOW_FRAMING' });
    renderResponsive();
    syncToolbar();
    renderGrid();
  }

  function closeResponsive() {
    S.respOpen = false;
    frameInspectState = null;
    if (frameMeasureOverlay) { frameMeasureOverlay.remove(); frameMeasureOverlay = null; }
    respStage.style.display = 'none';
    respStage.innerHTML = '';
    if (respCaptureCardEl) { respCaptureCardEl.remove(); respCaptureCardEl = null; }
    U.sendMsg({ type: 'PL_DISALLOW_FRAMING' });
    syncToolbar();
    renderGrid();
  }

  function responsiveDeviceIcon(d) {
    const kind = d.width <= 500 ? 'phone' : (d.width <= 1100 ? 'tablet' : 'desktop');
    const shape = kind === 'phone'
      ? '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>'
      : kind === 'tablet'
        ? '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 18h2"/>'
        : '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 20h8M12 17v3"/>';
    return `<span class="pl-resp-icon" title="${kind}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">${shape}</svg></span>`;
  }

  function renderResponsive() {
    const baseUrl = S.respUrl || location.href;
    const bps = scanCssSheetInfo().breakpoints.slice(0, 12);
    frameInspectState = null;
    if (frameMeasureOverlay) { frameMeasureOverlay.remove(); frameMeasureOverlay = null; }
    respStage.style.display = 'flex';
    respStage.innerHTML = `
      <div id="pl-resp-head">
        <strong>Responsive</strong>
        <input id="pl-resp-url" type="text" value="${U.escAttr(baseUrl)}" title="Navigate all devices (Enter)">
        <button class="pl-btn" id="pl-resp-reload" title="Reload every device">Reload</button>
        <select id="pl-resp-add" class="pl-btn" style="color:#f8fafc;background:#1e293b">
          <option value="">+ Add Device…</option>
          ${DEVICE_PRESETS.map(([n,w,h]) => `<option value="${n}|${w}|${h}">${n} (${w}×${h})</option>`).join('')}
        </select>
        <input id="pl-resp-cw" type="number" value="375" min="200" max="3840" title="Custom Width">
        <input id="pl-resp-ch" type="number" value="667" min="200" max="3840" title="Custom Height">
        <button class="pl-btn" id="pl-resp-cadd">+ Custom</button>
        <button class="pl-btn" id="pl-resp-zm-out">−</button>
        <span>${Math.round(S.respZoom * 100)}%</span>
        <button class="pl-btn" id="pl-resp-zm-in">+</button>
        <button class="pl-btn" id="pl-resp-fit" title="Fit all devices">Fit</button>
        <button class="pl-btn ${S.respSync?'pl-btn-primary':''}" id="pl-resp-sync">Sync</button>
        <button class="pl-btn pl-btn-primary" id="pl-resp-cap">Capture All ZIP</button>
        <button class="pl-btn" id="pl-resp-kiwi" title="Experimental native clipboard output">Native Multi-Frame · experimental</button>
        <button class="pl-btn" id="pl-resp-svg">Copy SVG for Figma</button>
        <button class="pl-btn" id="pl-resp-close" style="margin-left:auto">Close (Esc)</button>
      </div>
      <div id="pl-resp-bar2">
        <span id="pl-resp-overflow-summary" role="status">Overflow: checking frames…</span>
        <span id="pl-resp-bps">${bps.length ? `<span class="pl-resp-bps-label">Breakpoints:</span>${bps.map(b => `<button type="button" class="pl-btn pl-bp-chip" data-resp-bp="${b.px}" title="Add a ${b.px}px device">${b.px}px</button>`).join('')}` : '<span style="color:#64748b">No @media breakpoints detected</span>'}</span>
        <button type="button" class="pl-btn" id="pl-resp-check-overflow">Recheck overflow</button>
      </div>
      <div id="pl-resp-body">
        ${S.respDevices.map((d, idx) => `
          <div class="pl-resp-dev">
            <div class="pl-resp-dev-head">
              ${responsiveDeviceIcon(d)}
              <span class="pl-resp-name"><strong>${U.escHtml(d.name)}</strong> · <span class="pl-resp-dims">${d.width}×${d.height}</span></span>
              <button class="pl-btn pl-resp-icon-btn" data-shot="${idx}" title="Full-page screenshot of this device">${ICONS.image}</button>
              <button class="pl-btn pl-resp-icon-btn" data-rot="${idx}" title="Rotate portrait / landscape">⟳</button>
              <button class="pl-btn pl-resp-icon-btn" data-rm="${idx}" title="Remove device">✕</button>
            </div>
            <div class="pl-resp-frame-wrap" style="width:${Math.round(d.width*S.respZoom)}px;height:${Math.round(d.height*S.respZoom)}px">
              <iframe src="${U.escAttr(baseUrl)}" style="width:${d.width}px;height:${d.height}px;transform:scale(${S.respZoom})"></iframe>
              <button class="pl-resize-handle pl-resize-x" data-resize="x" title="Resize width" aria-label="Resize width"></button>
              <button class="pl-resize-handle pl-resize-y" data-resize="y" title="Resize height" aria-label="Resize height"></button>
              <button class="pl-resize-handle pl-resize-xy" data-resize="xy" title="Resize width and height" aria-label="Resize width and height"></button>
            </div>
          </div>`).join('')}
      </div>`;

    const overflowResults = [];
    function inspectOverflowInfo(fr, d) {
      try {
        const doc = fr.contentDocument;
        const w = fr.contentWindow;
        if (!doc || !doc.body || !w) return null;
        const vw = Math.max(1, Number(d.width) || w.innerWidth || 1);
        const sw = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth || 0);
        const overflow = sw > vw + 5;
        const offenders = [];
        if (overflow) {
          const seen = new Set();
          const all = doc.body.querySelectorAll('*');
          for (let i = 0; i < Math.min(all.length, 3500) && offenders.length < 6; i++) {
            const el = all[i];
            if (!el || el.matches('script,style,meta,link,template')) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) continue;
            if (rect.right > vw + 2 || rect.left < -2) {
              const sel = U.selectorOf(el);
              if (sel && !seen.has(sel)) { seen.add(sel); offenders.push(sel); }
            }
          }
        }
        return { overflow, scrollWidth: sw, viewportWidth: vw, delta: Math.max(0, sw - vw), offenders };
      } catch (_) { return null; }
    }
    function updateOverflowBadge(fr, info) {
      const head = fr.closest('.pl-resp-dev')?.querySelector('.pl-resp-dev-head .pl-resp-name');
      if (!head) return;
      head.querySelector('.pl-overflow-badge')?.remove();
      if (info?.overflow) {
        const badge = document.createElement('span');
        badge.className = 'pl-overflow-badge';
        badge.textContent = `Overflow +${info.delta}px`;
        badge.title = info.offenders.length ? `Overflowing: ${info.offenders.join(', ')}` : `Page is ${info.scrollWidth}px wide in ${info.viewportWidth}px`;
        badge.style.cursor = 'pointer';
        badge.addEventListener('click', e => {
          e.stopPropagation();
          showToast(info.offenders.length ? `Overflowing: ${info.offenders.slice(0, 3).join(', ')}` : `Page is ${info.scrollWidth}px wide in ${info.viewportWidth}px`, 4600);
        });
        head.appendChild(document.createTextNode(' '));
        head.appendChild(badge);
      }
    }
    function updateOverflowSummary() {
      const el = respStage.querySelector('#pl-resp-overflow-summary');
      if (!el) return;
      const total = S.respDevices.length;
      const checked = overflowResults.filter(Boolean).length;
      const bad = overflowResults.filter(x => x?.overflow).length;
      if (!checked) { el.textContent = 'Overflow: checking frames…'; return; }
      el.textContent = bad ? `Overflow: ${bad} of ${total} device${total === 1 ? '' : 's'}` : `Overflow: none in ${checked} checked device${checked === 1 ? '' : 's'}`;
      el.classList.toggle('pl-resp-overflow-bad', bad > 0);
      el.title = overflowResults.map((x, i) => x ? `${S.respDevices[i]?.name || 'device'}: ${x.overflow ? `+${x.delta}px — ${x.offenders.join(', ')}` : 'ok'}` : '').filter(Boolean).join('\n');
    }
    function refreshOverflowFor(fr, d, idx) {
      if (!fr.isConnected) return;
      const info = inspectOverflowInfo(fr, d);
      overflowResults[idx] = info;
      updateOverflowBadge(fr, info);
      updateOverflowSummary();
    }
    function checkAllOverflow() {
      [...respStage.querySelectorAll('iframe')].forEach((fr, i) => refreshOverflowFor(fr, S.respDevices[i], i));
    }
    window.__plRespOverflow = { check: checkAllOverflow, results: () => overflowResults };

    respStage.querySelector('#pl-resp-close').addEventListener('click', closeResponsive);
    respStage.querySelectorAll('[data-resp-bp]').forEach(btn => btn.addEventListener('click', () => {
      const w = Number(btn.dataset.respBp);
      if (!w || S.respDevices.some(d => d.width === w)) { showToast(`${w}px device is already open`); return; }
      S.respDevices.push({ name: `BP ${w}`, width: w, height: Math.min(1080, Math.max(600, Math.round(w * 0.75))) });
      renderResponsive();
    }));
    respStage.querySelector('#pl-resp-check-overflow')?.addEventListener('click', () => {
      checkAllOverflow();
      showToast('Overflow rechecked', 1800);
    });
    respStage.querySelectorAll('[data-resize]').forEach(handle => {
      const dev = handle.closest('.pl-resp-dev'), wrap = handle.parentElement, fr = wrap.querySelector('iframe');
      const index = [...respStage.querySelectorAll('.pl-resp-dev')].indexOf(dev), d = S.respDevices[index];
      const apply = (w, h) => {
        d.width = U.clamp(Math.round(w), 200, 3840); d.height = U.clamp(Math.round(h), 200, 3840);
        fr.style.width = `${d.width}px`; fr.style.height = `${d.height}px`;
        wrap.style.width = `${Math.round(d.width * S.respZoom)}px`; wrap.style.height = `${Math.round(d.height * S.respZoom)}px`;
        dev.querySelector('.pl-resp-dims').textContent = `${d.width}×${d.height}`;
      };
      handle.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        const x = e.clientX, y = e.clientY, w = d.width, h = d.height, axis = handle.dataset.resize;
        handle.setPointerCapture(e.pointerId);
        const move = ev => apply(w + (axis.includes('x') ? (ev.clientX - x) / S.respZoom : 0), h + (axis.includes('y') ? (ev.clientY - y) / S.respZoom : 0));
        const end = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('lostpointercapture', end);
          setTimeout(() => refreshOverflowFor(fr, S.respDevices[index], index), 120);
        };
        handle.addEventListener('pointermove', move); handle.addEventListener('lostpointercapture', end);
      });
      handle.addEventListener('keydown', e => {
        const axis = handle.dataset.resize, step = e.shiftKey ? 50 : 10;
        if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        apply(d.width + (axis.includes('x') ? e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0 : 0),
          d.height + (axis.includes('y') ? e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0 : 0));
      });
    });
    respStage.querySelector('#pl-resp-url').addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      let val = e.target.value.trim();
      if (!val) return;
      if (!/^https?:\/\//i.test(val)) val = 'https://' + val;
      try {
        const url = new URL(val);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid address');
        val = url.href;
      } catch (_) { showToast('Enter a valid web address'); return; }
      S.respUrl = val;
      e.target.value = val;
      frameInspectState = null;
      respStage.querySelectorAll('iframe').forEach(fr => { fr.src = val; });
      showToast(`Navigating all devices to ${val}`);
    });
    respStage.querySelector('#pl-resp-reload')?.addEventListener('click', () => {
      respStage.querySelectorAll('iframe').forEach(fr => { try { fr.src = fr.src; } catch (_) {} });
      showToast('Reloaded every device');
    });
    respStage.querySelector('#pl-resp-fit')?.addEventListener('click', () => {
      const n = Math.max(1, S.respDevices.length);
      const totalW = S.respDevices.reduce((s, d) => s + d.width, 0) + 24 * (n - 1);
      const maxH = Math.max(300, ...S.respDevices.map(d => d.height)) + 70;
      S.respZoom = U.clamp(Math.min((window.innerWidth - 60) / totalW, (window.innerHeight - 190) / maxH), 0.25, 1.5);
      renderResponsive();
      showToast(`Fit ${Math.round(S.respZoom * 100)}%`);
    });
    respStage.querySelector('#pl-resp-zm-out').addEventListener('click', () => { S.respZoom = U.clamp(S.respZoom - 0.1, 0.25, 1.5); renderResponsive(); });
    respStage.querySelector('#pl-resp-zm-in').addEventListener('click', () => { S.respZoom = U.clamp(S.respZoom + 0.1, 0.25, 1.5); renderResponsive(); });
    respStage.querySelector('#pl-resp-sync').addEventListener('click', () => { S.respSync = !S.respSync; renderResponsive(); });
    respStage.querySelector('#pl-resp-add').addEventListener('change', e => {
      if (!e.target.value) return;
      const [name, w, h] = e.target.value.split('|');
      S.respDevices.push({ name, width: Number(w), height: Number(h) });
      renderResponsive();
    });
    respStage.querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => {
      S.respDevices.splice(Number(b.dataset.rm), 1);
      renderResponsive();
    }));
    respStage.querySelectorAll('[data-rot]').forEach(b => b.addEventListener('click', () => {
      const d = S.respDevices[Number(b.dataset.rot)];
      if (!d) return;
      [d.width, d.height] = [d.height, d.width];
      renderResponsive();
    }));
    respStage.querySelectorAll('[data-shot]').forEach(b => b.addEventListener('click', () => captureOneScreen(Number(b.dataset.shot))));
    respStage.querySelector('#pl-resp-cadd').addEventListener('click', () => {
      const w = U.clamp(Number(respStage.querySelector('#pl-resp-cw').value) || 375, 200, 3840);
      const h = U.clamp(Number(respStage.querySelector('#pl-resp-ch').value) || 667, 200, 3840);
      S.respDevices.push({ name: 'Custom', width: w, height: h });
      renderResponsive();
    });
    async function captureOneScreen(idx) {
      const d = S.respDevices[idx];
      const dev = respStage.querySelectorAll('.pl-resp-dev')[idx];
      const fr = dev && dev.querySelector('iframe');
      if (!d || !fr) return;
      const ctx = startRespCaptureCard(`${d.name} · full page`);
      showToast('Capturing full page…', 8000);
      try {
        const shots = await captureFullFrame(fr, d.name);
        if (!ctx.alive()) return;
        if (!shots.length) { showToast('Capture failed'); ctx.card.remove(); respCaptureCardEl = null; return; }
        const files = shots.map(s => ({ name: s.name, blob: s.blob }));
        const screens = [{ label: d.name, url: await blobToDataUrl(shots[0].blob), width: shots[0].width, height: shots[0].height }];
        finishRespCaptureCard(screens, files, ctx, `${d.name} · full page`);
      } catch (e) {
        ctx.card.remove();
        respCaptureCardEl = null;
        showToast(`Capture failed: ${(e && e.message) || e}`);
      }
    }

    async function captureFullFrame(fr, label) {
      window.__plCaptureState = { stage: 'start', label };
      const w = fr.contentWindow;
      const doc = fr.contentDocument;
      if (!w || !doc) return [];

      // Hide ALL PixelLens chrome & isolate the iframe cleanly at (0,0) so NO dock, card header, border, or scrollbar leaks into any slice!
      const uiNodes = [toolbar, toastEl, figmaBar, sidePanel, panel, lgPop, colorMenu];
      const prevUi = uiNodes.map(n => n.style.display);
      uiNodes.forEach(n => { n.style.display = 'none'; });

      const respBar = respStage.querySelector('.pl-resp-bar');
      const prevBarDisp = respBar ? respBar.style.display : '';
      if (respBar) respBar.style.display = 'none';

      const prevFrCss = fr.style.cssText;
      const prevParent = fr.parentElement;
      const prevNext = fr.nextSibling;

      const stageBgCol = (() => {
        const b = U.parseColor(getComputedStyle(doc.body).backgroundColor) || U.parseColor(getComputedStyle(doc.documentElement).backgroundColor);
        return (b && b.a > 0.01) ? U.toHex(b, false) : (U.effectiveBackdrop(doc.body) ? U.toHex(U.effectiveBackdrop(doc.body), false) : '#121212');
      })();
      const stageWrap = document.createElement('div');
      stageWrap.style.cssText = `position:fixed;inset:0;z-index:2147483647;background:${stageBgCol};overflow:hidden;pointer-events:none;`;
      const devW = Math.max(240, parseFloat(fr.style.width) || fr.offsetWidth || 1920);
      const devH = Math.max(300, parseFloat(fr.style.height) || fr.offsetHeight || 1080);
      const fitScale = Math.min(1, window.innerWidth / devW, window.innerHeight / devH);
      stageWrap.appendChild(fr);
      fr.style.cssText = `position:fixed;left:0;top:0;width:${devW}px;height:${devH}px;border:0;margin:0;border-radius:0;box-shadow:none;transform-origin:0 0;transform:scale(${fitScale});background:${stageBgCol};`;
      uiRoot.appendChild(stageWrap);

      const hideStyle = adoptDocStyle(doc, 'html,body,*{scrollbar-width:none!important;scrollbar-color:transparent transparent!important}html::-webkit-scrollbar,body::-webkit-scrollbar,*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}');

      // Neutralize sticky & track fixed elements inside the isolated iframe
      const saved = [];
      const topFixed = [];
      const botFixed = [];
      const vh = w.innerHeight || devH || 1;
      for (const el of doc.body.getElementsByTagName('*')) {
        const cs = w.getComputedStyle(el);
        if (cs.position === 'sticky') {
          saved.push([el, el.style.position]);
          el.style.position = 'relative';
        } else if (cs.position === 'fixed') {
          const rect = el.getBoundingClientRect();
          if (rect.height < vh * 0.85) {
            if (rect.top + rect.height / 2 < vh / 2) topFixed.push([el, el.style.visibility]);
            else botFixed.push([el, el.style.visibility]);
          }
        }
      }
      botFixed.forEach(([el]) => { el.style.visibility = 'hidden'; });

      const y0 = w.scrollY;
      window.__plCaptureState.stage = 'raf1';
      // Use the parent window's rAF: re-parenting the iframe can suspend its own rAF.
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      window.__plCaptureState.stage = 'raf1-done';
      const frRect = fr.getBoundingClientRect();
      const totalH = Math.max(vh, doc.documentElement.scrollHeight);
      const maxScrollY = Math.max(0, totalH - vh);
      const step = Math.max(120, Math.round(vh * 0.88));
      const tiles = [];
      let lastCapturedY = -1;

      try {
        for (let y = 0; y <= maxScrollY + step && tiles.length < 36; y += step) {
          const targetY = Math.min(y, maxScrollY);
          if (tiles.length > 0 && Math.abs(targetY - lastCapturedY) <= 1) break;
          const isFirst = tiles.length === 0;
          const isLast = targetY >= maxScrollY - 1;
          if (!isFirst) topFixed.forEach(([el]) => { el.style.visibility = 'hidden'; });
          if (isLast) botFixed.forEach(([el, prev]) => { el.style.visibility = prev; });
          w.scrollTo({ top: targetY, behavior: 'instant' });
          window.__plCaptureState.stage = 'tile-raf';
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          window.__plCaptureState.stage = 'tile-sleep';
          await U.sleep(580); // Respect captureVisibleTab rate limit
          window.__plCaptureState.stage = 'tile-shot';
          const shot = await U.sendMsg({ type: 'PL_CAPTURE_TAB', format: 'png' });
          if (!shot || !shot.url) break;
          window.__plCaptureState.stage = 'tile-decode';
          const img = new Image();
          img.src = shot.url;
          await img.decode().catch(() => {});
          window.__plCaptureState.stage = 'tile-decoded';
          // Compute true DPR directly from actual screenshot pixel width!
          const trueDpr = img.width / Math.max(1, window.innerWidth);
          const sx = Math.max(0, Math.round(frRect.left * trueDpr));
          const sy = Math.max(0, Math.round(frRect.top * trueDpr));
          const sw = Math.max(1, Math.min(img.width - sx, Math.floor(frRect.width * trueDpr) - 1));
          const sh = Math.max(1, Math.min(img.height - sy, Math.floor(frRect.height * trueDpr) - 1));
          if (sw <= 4 || sh <= 4) break;
          const c = document.createElement('canvas');
          c.width = sw; c.height = sh;
          c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
          tiles.push({ y: targetY, canvas: c });
          lastCapturedY = targetY;
          if (isLast) break;
        }
      } finally {
        saved.forEach(([el, pos]) => { el.style.position = pos; });
        topFixed.forEach(([el, vis]) => { el.style.visibility = vis; });
        botFixed.forEach(([el, vis]) => { el.style.visibility = vis; });
        hideStyle.remove();
        w.scrollTo({ top: y0, behavior: 'instant' });
        fr.style.cssText = prevFrCss;
        if (prevParent) prevParent.insertBefore(fr, prevNext || null);
        stageWrap.remove();
        if (respBar) respBar.style.display = prevBarDisp;
        uiNodes.forEach((n, i) => { n.style.display = prevUi[i]; });
      }

      window.__plCaptureState.stage = `stitch:${tiles.length}`;
      if (!tiles.length) return [];
      // Seam-verified vertical stitching with strict delta guard (prevents striped footer overlaps)
      const MAX_H = 16000;
      const cw = tiles[0].canvas.width;
      const ch = tiles[0].canvas.height;
      const scale = ch / vh;
      const placements = [{ canvas: tiles[0].canvas, dstY: 0 }];
      let cursorY = ch;
      for (let i = 1; i < tiles.length; i++) {
        const prev = tiles[i - 1];
        const cur = tiles[i];
        const rawDelta = Math.round((cur.y - prev.y) * scale);
        const estOverlap = Math.max(0, ch - rawDelta);
        let drawY = cursorY - estOverlap;
        if (estOverlap >= 16) {
          const seam = U.findSeamRow(prev.canvas, cur.canvas, Math.min(ch - 8, estOverlap + 24), estOverlap);
          if (seam.score < 12 && Math.abs(seam.offset - estOverlap) <= 24) {
            drawY = cursorY - seam.offset;
          }
        }
        placements.push({ canvas: cur.canvas, dstY: Math.max(0, drawY) });
        cursorY = Math.max(cursorY, drawY + ch);
      }

      const outBlobs = [];
      const slug = label.replace(/[^a-z0-9]+/gi, '-');
      for (let pStart = 0, part = 1; pStart < cursorY; pStart += MAX_H, part++) {
        const pH = Math.min(MAX_H, cursorY - pStart);
        const sheet = document.createElement('canvas');
        sheet.width = cw; sheet.height = pH;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = stageBgCol; sctx.fillRect(0, 0, cw, pH);
        for (const pl of placements) {
          const dy = pl.dstY - pStart;
          if (dy + pl.canvas.height <= 0 || dy >= pH) continue;
          sctx.drawImage(pl.canvas, 0, dy);
        }
        const png = await U.encodeCanvasPng(sheet);
        outBlobs.push({ name: cursorY > MAX_H ? `${slug}-part${part}.png` : `${slug}.png`, blob: png, width: cw, height: pH });
      }
      return outBlobs;
    }

    respStage.querySelector('#pl-resp-cap').addEventListener('click', async () => {
      const ctx = startRespCaptureCard('Capture all · full pages');
      showToast('Capturing all screens…', 10000);
      await U.sendMsg({ type: 'PL_LOAD_FIGMA' });
      await U.sendMsg({ type: 'PL_LOAD_FIGMA_FRAMES' });
      const files = [], screens = [];
      for (const fr of respStage.querySelectorAll('iframe')) {
        if (!ctx.alive()) return;
        const dev = fr.closest('.pl-resp-dev');
        const label = dev?.querySelector('.pl-resp-name strong')?.textContent || 'screen';
        const slug = label.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
        try {
          if (fr.contentWindow && fr.contentWindow.PLFigma && fr.contentDocument && fr.contentDocument.body) {
            const cap = await fr.contentWindow.PLFigma.captureLayoutJson(fr.contentDocument.body);
            if (cap && cap.json) files.push({ name: `${slug}.pixellens.json`, blob: new Blob([cap.json], { type: 'application/json' }) });
          }
        } catch (_) {}
        if (!ctx.alive()) return;
        try {
          const stitched = await captureFullFrame(fr, label);
          stitched.forEach((s, i) => {
            files.push({ name: s.name, blob: s.blob });
            if (i === 0) screens.push({ label, url: null, width: s.width, height: s.height, blob: s.blob });
          });
        } catch (_) {}
      }
      if (!ctx.alive()) return;
      if (!files.length) { showToast('No same-origin frames could be captured'); ctx.card.remove(); respCaptureCardEl = null; return; }
      for (const s of screens) s.url = await blobToDataUrl(s.blob);
      if (!ctx.alive()) return;
      finishRespCaptureCard(screens, files, ctx, 'Capture all · full pages');
      showToast(`Captured ${screens.length} screen(s) and ${files.length} file(s)`, 4200);
    });
    respStage.querySelector('#pl-resp-kiwi').addEventListener('click', async () => {
      const savedSchema = (await chrome.storage.local.get('pl_user_figma_schema')).pl_user_figma_schema;
      if (!savedSchema || !savedSchema.schemaDeflatedB64) {
        return openKiwiSchemaSetup(null);
      }
      showToast('Encoding multi-frame Figma Auto Layout…', 6000);
      await U.sendMsg({ type: 'PL_LOAD_FIGMA' });
      await U.sendMsg({ type: 'PL_LOAD_FIGMA_FRAMES' });
      const payloads = [];
      for (const fr of respStage.querySelectorAll('iframe')) {
        try {
          if (fr.contentWindow && fr.contentWindow.PLFigma && fr.contentDocument && fr.contentDocument.body) {
            const cap = await fr.contentWindow.PLFigma.captureLayoutJson(fr.contentDocument.body, { rtlShapes: true });
            if (cap && cap.payload) payloads.push(cap.payload);
          }
        } catch (_) {}
      }
      if (!payloads.length) { showToast('No same-origin frames could be captured'); return; }
      try {
        const enc = await window.PLKiwi.composeNative(payloads, savedSchema, 120);
        await U.copyHtml(enc.html, ' ');
        showToast(`Copied ${payloads.length} side-by-side viewports (${enc.nodes} layers) — Ctrl+V in Figma!`, 4200);
      } catch (err) {
        showToast(`Multi-frame encode error: ${(err && err.message) || err}`);
      }
    });
    respStage.querySelector('#pl-resp-svg').addEventListener('click', async () => {
      showToast('Building side-by-side Figma SVG…', 6000);
      const screens = [];
      for (const fr of respStage.querySelectorAll('iframe')) {
        const card = fr.closest('.pl-resp-dev');
        const label = card?.querySelector('strong')?.textContent || 'screen';
        try {
          const stitched = await captureFullFrame(fr, label);
          if (stitched.length) {
            const url = await new Promise(res => {
              const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(stitched[0].blob);
            });
            screens.push({ label, url, width: stitched[0].width, height: stitched[0].height });
          }
        } catch (_) {}
      }
      if (!screens.length) { showToast('Capture failed'); return; }
      const gap = 80;
      let ox = 0;
      const maxH = Math.max(...screens.map(s => s.height));
      const groups = screens.map(s => {
        const g = `<g id="${U.escAttr(s.label)}"><image x="${ox}" y="0" width="${s.width}" height="${s.height}" href="${s.url}"/></g>`;
        ox += s.width + gap;
        return g;
      });
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${ox - gap}" height="${maxH}" viewBox="0 0 ${ox - gap} ${maxH}">${groups.join('')}</svg>`;
      await U.copyText(svg);
      showToast(`Copied ${screens.length} full-page screen(s) SVG for Figma`);
    });

    // Scroll + Click + Input sync & overflow badge across same-origin iframes
    const frames = [...respStage.querySelectorAll('iframe')];
    let suppress = 0;
    frames.forEach((fr, fi) => {
      fr.addEventListener('load', () => {
        try {
          const w = fr.contentWindow;
          const doc = fr.contentDocument;
          // Overflow checks run after layout settles (and can be re-run manually).
          setTimeout(() => refreshOverflowFor(fr, S.respDevices[fi], fi), 500);
          // Inspect / measure directly inside a device frame
          doc.addEventListener('click', ev => {
            if (!S.active || S.paused || (S.mode !== 'inspect' && S.mode !== 'measure')) return;
            const target = ev.target && ev.target.nodeType === 1 ? ev.target : ev.target && ev.target.parentElement;
            if (!target || (target.closest && target.closest('[id^="pl-"], [class^="pl-"], [class*=" pl-"]'))) return;
            ev.preventDefault();
            ev.stopPropagation();
            const ir = target.getBoundingClientRect();
            const frRect = fr.getBoundingClientRect();
            const scale = S.respZoom || 1;
            const x = frRect.left + ir.left * scale;
            const y = frRect.top + ir.top * scale;
            if (S.mode === 'inspect') {
              panel.innerHTML = cardHtml(target, false);
              panel.style.display = 'block';
              positionFloatingPanel(x, y);
            } else {
              if (!frameInspectState) {
                frameInspectState = { frame: fr, el: target };
                showToast('Reference set — click another element to measure');
                return;
              }
              if (frameInspectState.el === target && frameInspectState.frame === fr) return;
              if (frameInspectState.el.isConnected && frameInspectState.frame.isConnected) {
                showFrameMeasurements(frameInspectState, { frame: fr, el: target });
              } else showToast('Reference is no longer on the page');
              frameInspectState = null;
            }
          }, true);
          w.addEventListener('scroll', () => {
            if (!S.respSync || Date.now() < suppress) return;
            suppress = Date.now() + 250;
            const max = Math.max(1, doc.documentElement.scrollHeight - w.innerHeight);
            const ratio = w.scrollY / max;
            frames.forEach(other => {
              if (other === fr) return;
              try {
                const ow = other.contentWindow;
                const omax = Math.max(1, ow.document.documentElement.scrollHeight - ow.innerHeight);
                ow.scrollTo(0, ratio * omax);
              } catch (_) {}
            });
          }, { passive: true });
          // Trusted click mirroring across same-origin iframes (by id/aria-label/selector)
          doc.addEventListener('click', ev => {
            if (!S.respSync || !ev.isTrusted) return;
            const ctrl = ev.target.closest('button,[role="button"],[role="tab"],summary,a');
            if (!ctrl) return;
            if (ctrl.tagName === 'A' && ctrl.getAttribute('href') && !/^#/.test(ctrl.getAttribute('href'))) return;
            const sel = ctrl.id ? `#${CSS.escape(ctrl.id)}` : ctrl.getAttribute('aria-label') ? `${ctrl.tagName.toLowerCase()}[aria-label="${ctrl.getAttribute('aria-label').replace(/"/g,'\\"')}"]` : null;
            if (!sel) return;
            frames.forEach(other => {
              if (other === fr) return;
              try {
                const twin = other.contentDocument.querySelector(sel);
                if (twin) twin.click();
              } catch (_) {}
            });
          }, true);
          // React-safe input value mirroring
          doc.addEventListener('input', ev => {
            if (!S.respSync || !ev.isTrusted || !ev.target.name) return;
            const sel = `${ev.target.tagName.toLowerCase()}[name="${ev.target.name}"]`;
            frames.forEach(other => {
              if (other === fr) return;
              try {
                const twin = other.contentDocument.querySelector(sel);
                if (!twin) return;
                const proto = Object.getPrototypeOf(twin);
                const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                if (setter) setter.call(twin, ev.target.value);
                else twin.value = ev.target.value;
                twin.dispatchEvent(new Event('input', { bubbles: true }));
              } catch (_) {}
            });
          }, true);
        } catch (_) {}
      });
    });
    setTimeout(checkAllOverflow, 1800);
  }

  // ── Toolbar Clicks & Split Menus ───────────────────────────────
  colorMenu.addEventListener('click', e => {
    const b = e.target.closest('button[data-ctool]');
    if (!b) return;
    const pick = b.dataset.ctool;
    colorMenu.style.display = 'none';
    if (pick === 'contrastpair') { openContrastPair(); syncToolbar(); return; }
    colorTool = pick;
    try { chrome.storage.local.set({ pl_color_tool: colorTool }); } catch (_) {}
    if (colorTool === 'imagepal') { S.mode = 'imagepal'; showToast('Click any image on the page'); }
    else runEyedropper();
    syncToolbar();
  });

  function setToolsOpen(open) {
    toolbar.style.display = open ? 'flex' : 'none';
    figTools.setAttribute('aria-expanded', String(open));
    if (!open) { colorMenu.style.display = 'none'; lgPop.style.display = 'none'; }
    syncToolbar();
    syncProgressOffset();
  }
  figTools.addEventListener('click', () => {
    closeFigPopovers();
    setToolsOpen(toolbar.style.display !== 'flex');
  });

  function setDockVisible(visible) {
    figmaBar.style.display = visible ? 'flex' : 'none';
    restoreBtn.style.display = !visible && S.active ? 'inline-flex' : 'none';
    if (!visible) {
      closeFigPopovers();
      setToolsOpen(false);
      figmaTrayExpanded = false;
    }
    renderFigmaTray();
  }

  toolbar.addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    closeFigPopovers();
    if (act !== 'color-menu') colorMenu.style.display = 'none';
    if (act !== 'grid-opts' && act !== 'grid') lgPop.style.display = 'none';
    if (['inspect', 'measure', 'color'].includes(act) && S.mode === 'figma') setElementCapture(false);

    if (act === 'inspect') { S.mode = 'inspect'; S.paused = false; dragRuler.style.display = 'none'; dragRuler._justDragged = false; showHint('<kbd>Space</kbd> pin card · <kbd>↑/↓</kbd> parent/child'); }
    else if (act === 'measure') {
      S.mode = S.mode === 'measure' ? 'inspect' : 'measure'; S.paused = false;
      distOverlay.style.display = 'none'; dragRuler.style.display = 'none'; dragRuler._justDragged = false;
      drawRulers(curCursor.x, curCursor.y);
      if (S.mode === 'measure') showHint('Drag to measure · Hold <kbd>Alt</kbd> for parent · <kbd>U</kbd> units');
    }
    else if (act === 'grid') { S.gridOn = !S.gridOn; renderGrid(); }
    else if (act === 'grid-opts') {
      const show = lgPop.style.display !== 'block';
      if (show) {
        syncGridPop();
        const r = btn.getBoundingClientRect();
        lgPop.style.left = `${U.clamp(r.left + r.width / 2, 146, window.innerWidth - 146)}px`;
        if (figmaBar.classList.contains('pl-top-dock')) { lgPop.style.top = `${Math.round(figmaBar.getBoundingClientRect().bottom + 8)}px`; lgPop.style.bottom = 'auto'; }
        else { lgPop.style.bottom = `${window.innerHeight - figmaBar.getBoundingClientRect().top + 8}px`; lgPop.style.top = 'auto'; }
        lgPop.style.display = 'block';
        if (!S.gridOn) { S.gridOn = true; renderGrid(); }
      } else lgPop.style.display = 'none';
    }
    else if (act === 'color') {
      if (colorTool === 'imagepal') { S.mode = S.mode === 'imagepal' ? 'inspect' : 'imagepal'; if (S.mode === 'imagepal') showToast('Click any image to extract its palette'); }
      else runEyedropper();
    }
    else if (act === 'color-menu') {
      const show = colorMenu.style.display !== 'flex';
      colorMenu.style.display = show ? 'flex' : 'none';
      if (show) {
        const r = btn.getBoundingClientRect();
        colorMenu.style.left = `${U.clamp(r.left + r.width / 2, 128, window.innerWidth - 128)}px`;
        if (figmaBar.classList.contains('pl-top-dock')) { colorMenu.style.top = `${Math.round(figmaBar.getBoundingClientRect().bottom + 8)}px`; colorMenu.style.bottom = 'auto'; }
        else { colorMenu.style.bottom = `${window.innerHeight - figmaBar.getBoundingClientRect().top + 8}px`; colorMenu.style.top = 'auto'; }
      }
    }
    else if (act === 'responsive') { S.respOpen ? closeResponsive() : openResponsive(); }
    else if (act === 'outlines') { setOutlines(!S.outlineOn); showToast(S.outlineOn ? 'Outlines on (Shift+O)' : 'Outlines off'); }
    else if (act === 'annotate') { captureForAnnotate(); }
    else if (act === 'diff') { diffModal.style.display === 'flex' ? closeVisualDiff() : openVisualDiff(); }
    else if (act === 'edit') { S.editOpen ? closeLiveEdit() : openLiveEdit(); }
    else if (act === 'report') { reportModal.style.display === 'flex' ? closeQaReport() : openQaReport(); }
    else if (act === 'help') { openHelpModal(); }
    else if (act === 'sidepanel') { S.panelOpen = !S.panelOpen; renderSidePanel(); }
    else if (act === 'pause') { S.paused = !S.paused; showToast(S.paused ? 'Paused (P)' : 'Resumed (P)'); }
    else if (act === 'hide') { if (S.mode === 'figma') setElementCapture(false); setDockVisible(false); restoreBtn.focus(); }
    else if (act === 'quit') deactivate();
    syncToolbar();
  });
  toolbar.addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...toolbar.querySelectorAll('button')].filter(b => b.getClientRects().length && !b.disabled);
    const index = buttons.indexOf(e.target);
    if (index < 0 || !buttons.length) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 :
      (index + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  restoreBtn.addEventListener('click', () => { setDockVisible(true); figTools.focus(); });

  sidePanel.querySelector('#pl-sp-design-cta').addEventListener('click', openDesignMdModal);
  sidePanel.querySelector('#pl-sp-dock').addEventListener('click', () => {
    sidePanel.classList.toggle('pl-dock-left');
    if (S.panelOpen) fitFixedElements(true);
  });
  sidePanel.querySelector('#pl-sp-close').addEventListener('click', () => { S.panelOpen = false; renderSidePanel(); syncToolbar(); });
  sidePanel.querySelectorAll('.pl-sp-tabs button').forEach(b => b.addEventListener('click', () => { S.panelTab = b.dataset.tab; renderSidePanel(); }));
  sidePanel.querySelectorAll('.pl-sp-subtabs button').forEach(b => b.addEventListener('click', () => { S.pageView = b.dataset.pv; renderSidePanel(); }));
  for (const overlay of [imgPalModal, assetModal, fontModal, xpModal]) {
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.style.display = 'none'; });
  }

  // Side panel resizer
  const resizer = sidePanel.querySelector('#pl-sp-resizer');
  resizer.addEventListener('mousedown', e => {
    e.preventDefault();
    const move = ev => {
      const raw = sidePanel.classList.contains('pl-dock-left') ? ev.clientX : (window.innerWidth - ev.clientX);
      S.panelWidth = U.clamp(raw, 300, Math.min(800, window.innerWidth * 0.6));
      document.documentElement.style.setProperty('--pl-sp-width', `${S.panelWidth}px`);
      uiHost.style.setProperty('--pl-sp-width', `${S.panelWidth}px`);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      if (S.panelOpen) fitFixedElements(true);
      try { chrome.storage.local.set({ pl_panel_width: S.panelWidth }); } catch (_) {}
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });

  // ── Page Pointer & Keyboard Events ─────────────────────────────
  function targetUnder(x, y) {
    const stack = U.deepElementsFromPoint(x, y);
    return stack.find(el => !U.isOwnUi(el) && el.tagName !== 'HTML') || null;
  }

  function onMouseMove(e) {
    if (!S.active || S.paused || S.respOpen) return;
    curCursor = { x: e.clientX, y: e.clientY };
    const el = targetUnder(e.clientX, e.clientY);
    if (!el) return;
    S.curEl = el;
    if (S.mode === 'measure') {
      drawRulers(e.clientX, e.clientY);
      bmOverlay.style.display = 'none';
      if (e.altKey && el.parentElement && el.parentElement !== document.documentElement) {
        renderDistances(el.parentElement, el, false);
      } else if (S.nbrLock) {
        distRef.classList.toggle('pl-ref-locked', Boolean(S.refEl));
        renderNeighbourDistances(S.refEl || el);
      } else if (S.refEl && S.refEl !== el) {
        renderDistances(S.refEl, el, true);
      } else {
        // Figma-style instant spacing on hover (even before locking a reference!)
        distRef.classList.toggle('pl-ref-locked', Boolean(S.refEl === el));
        renderNeighbourDistances(el);
      }
      panel.style.display = 'none';
    } else if (S.mode === 'inspect' || S.mode === 'figma' || S.mode === 'imagepal') {
      rulers.style.display = 'none';
      distOverlay.style.display = 'none';
      renderBoxModel(el);
      if (S.mode === 'inspect') {
        panel.innerHTML = cardHtml(el);
        panel.style.display = 'block';
        positionFloatingPanel(e.clientX, e.clientY);
      } else panel.style.display = 'none';
    }
  }

  function onClick(e) {
    if (!S.active || S.respOpen) return;
    if (!U.isOwnUi(e.target)) {
      closeFigPopovers();
      if (colorMenu.style.display === 'flex') { colorMenu.style.display = 'none'; syncToolbar(); }
      if (lgPop.style.display === 'block') { lgPop.style.display = 'none'; syncToolbar(); }
    }
    if (S.paused || (S.mode === 'idle' && !S.contrastPick) || U.isOwnUi(e.target)) return;
    if (dragRuler._justDragged) return;
    const el = targetUnder(e.clientX, e.clientY);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    if (S.contrastPick) {
      const cs = getComputedStyle(el);
      const fg = U.parseColor(cs.color);
      const bg = U.effectiveBackdrop(el);
      if (S.contrastPick.step === 1) {
        S.contrastPick.c1 = fg; S.contrastPick.step = 2;
        renderContrastBar(fg, null, 'Click element 2 (background)…');
      } else {
        const c1 = S.contrastPick.c1;
        S.contrastPick = null;
        renderContrastBar(c1, bg);
      }
      return;
    }
    if (S.mode === 'figma') {
      runFigmaCopy(el);
    } else if (S.mode === 'imagepal') {
      const img = el.tagName === 'IMG' ? el : el.querySelector('img');
      if (img) showImagePalette(img);
      else showToast('Click an <img> element');
      S.mode = 'inspect'; syncToolbar();
    } else if (S.mode === 'measure') {
      if (S.refEl === el) {
        S.refEl = null;
        distRef.classList.remove('pl-ref-locked');
        renderNeighbourDistances(el);
        showToast('Reference unlocked');
      } else {
        S.refEl = el;
        distRef.classList.add('pl-ref-locked');
        renderNeighbourDistances(el);
        showToast('Reference locked — hover another element (click again or Esc to unlock)');
      }
    } else {
      S.selectedEl = el;
      if (S.panelOpen && S.panelTab === 'element') renderSidePanel();
      if (S.editOpen) refreshLiveEditSelection();
    }
  }

  function pinCurrent() {
    if (!S.curEl) return;
    const pinnedEl = S.curEl;
    const card = mk('div', '', 'pl-pinned-card');
    card.innerHTML = cardHtml(pinnedEl, true);
    const r = pinnedEl.getBoundingClientRect();
    card.style.left = `${U.clamp(r.right + 10, 12, window.innerWidth - 270)}px`;
    card.style.top = `${U.clamp(r.top, 12, window.innerHeight - 200)}px`;
    card.querySelector('.pl-pin-close')?.addEventListener('click', e => {
      e.stopPropagation(); card.remove(); pinnedCards = pinnedCards.filter(c => c !== card);
    });
    card.querySelectorAll('[data-cp]').forEach(v => v.addEventListener('click', e => {
      e.stopPropagation();
      const t = v.dataset.cp;
      if (t) { U.copyText(t); showToast(`Copied ${t}`); }
    }));
    card.querySelector('[data-card-figma]')?.addEventListener('click', e => {
      e.stopPropagation();
      if (!pinnedEl.isConnected) { showToast('Pinned element is no longer on the page'); return; }
      runFigmaCopy(pinnedEl, 'kiwi', false);
    });
    // Draggable header
    const head = card.querySelector('.pl-pin-head');
    head?.addEventListener('mousedown', e => {
      if (e.target.closest('.pl-pin-close')) return;
      e.preventDefault();
      const ox = e.clientX - card.offsetLeft;
      const oy = e.clientY - card.offsetTop;
      const move = ev => {
        card.style.left = `${U.clamp(ev.clientX - ox, 4, window.innerWidth - card.offsetWidth - 4)}px`;
        card.style.top = `${U.clamp(ev.clientY - oy, 4, window.innerHeight - card.offsetHeight - 4)}px`;
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    });
    uiRoot.appendChild(card);
    pinnedCards.push(card);
  }

  function onKeyDown(e) {
    const realTarget = (e.composedPath && e.composedPath()[0]) || e.target;
    if (annotateModal && annotateModal.style.display !== 'none') {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAnnotator(); }
      return;
    }
    if (siteModal.style.display === 'flex') {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSiteCapture(); }
      return;
    }
    if (diffModal.style.display === 'flex') {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeVisualDiff(); }
      return;
    }
    if (reportModal.style.display === 'flex') {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeQaReport(); }
      return;
    }
    if (!S.active || (U.isTypingTarget(realTarget) && e.key !== 'Escape')) return;
    if (U.isOwnUi(realTarget) && (e.key === ' ' || e.key === 'Enter')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (S.editOpen) { closeLiveEdit(); return; }
      if (helpModal.style.display === 'flex') { openHelpModal(false); return; }
      if (contrastBar.style.display === 'flex') { contrastBar.style.display = 'none'; S.contrastPick = null; return; }
      if (S.auditHlVal !== null) { clearAuditHighlights(); return; }
      if (S.focusedGuide != null) { S.focusedGuide = null; renderGuides(); return; }
      if (dragRuler.style.display === 'block') { dragRuler.style.display = 'none'; dragRuler._justDragged = false; return; }
      if (S.mode === 'measure' && S.refEl) { S.refEl = null; distRef.classList.remove('pl-ref-locked'); distOverlay.style.display = 'none'; return; }
      if (figSizePop.style.display === 'flex' || figMorePop.style.display === 'flex' || vpPop.style.display === 'flex') {
        const trigger = figmaBar.querySelector(vpPop.style.display === 'flex' ? '#pl-vp-chip' : (figSizePop.style.display === 'flex' ? '#pl-fig-size-btn' : '#pl-fig-more-btn'));
        closeFigPopovers(); trigger?.focus(); return;
      }
      if (colorMenu.style.display === 'flex') { colorMenu.style.display = 'none'; return; }
      if (xpModal.style.display === 'flex') { xpModal.style.display = 'none'; return; }
      if (fontModal.style.display === 'flex') { fontModal.style.display = 'none'; return; }
      if (assetModal.style.display === 'flex') { assetModal.style.display = 'none'; return; }
      if (S.mode === 'figma') { setElementCapture(false); figSelect.focus(); return; }
      if (figmaTrayExpanded) { figmaTrayExpanded = false; renderFigmaTray(); figmaBar.querySelector('#pl-fig-mini').focus(); return; }
        if (dsModal.style.display === 'flex') {
          if (dsModal._plDesignClose) dsModal._plDesignClose();
          else dsModal.style.display = 'none';
          return;
        }
      if (siteModal.style.display === 'flex') { closeSiteCapture(); return; }
      if (imgPalModal.style.display === 'flex') { imgPalModal.style.display = 'none'; return; }
      if (lgPop.style.display === 'block') { lgPop.style.display = 'none'; return; }
      if (S.respOpen) { closeResponsive(); return; }
      if (pinnedCards.length) { pinnedCards.pop().remove(); return; }
      if (S.panelOpen) { S.panelOpen = false; renderSidePanel(); syncToolbar(); return; }
      if (toolbar.style.display === 'flex') { setToolsOpen(false); figTools.focus(); return; }
      deactivate();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Focused guide nudge & delete
    if (S.focusedGuide != null && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete', 'Backspace'].includes(e.key)) {
      const g = S.guides.find(x => x.id === S.focusedGuide);
      if (g) {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          S.guides = S.guides.filter(x => x.id !== g.id);
          S.focusedGuide = null;
          renderGuides(); syncMeasureStrip(); return;
        }
        const delta = e.shiftKey ? 10 : 1;
        if (g.axis === 'v' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          g.pos = U.clamp(g.pos + (e.key === 'ArrowRight' ? delta : -delta), 0, window.innerWidth);
          renderGuides(); return;
        }
        if (g.axis === 'h' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          g.pos = U.clamp(g.pos + (e.key === 'ArrowDown' ? delta : -delta), 0, window.innerHeight);
          renderGuides(); return;
        }
      }
    }
    if (e.key === '?') { e.preventDefault(); openHelpModal(); return; }
    if (S.mode === 'figma' && ['Digit1', 'KeyM', 'KeyC', 'KeyH'].includes(e.code)) setElementCapture(false);
    if (U.keyIs(e, 'Digit1')) { S.mode = 'inspect'; dragRuler.style.display = 'none'; dragRuler._justDragged = false; syncToolbar(); showHint('<kbd>Space</kbd> pin card · <kbd>↑/↓</kbd> parent/child'); }
    else if (U.keyIs(e, 'KeyM')) { S.mode = S.mode === 'measure' ? 'inspect' : 'measure'; dragRuler.style.display = 'none'; dragRuler._justDragged = false; drawRulers(curCursor.x, curCursor.y); syncToolbar(); if (S.mode === 'measure') showHint('Drag to measure · Hold <kbd>Alt</kbd> for parent · <kbd>U</kbd> units'); }
    else if (U.keyIs(e, 'KeyU') && S.mode === 'measure') { cycleUnit(); }
    else if (U.keyIs(e, 'KeyN') && S.mode === 'measure') { S.nbrLock = !S.nbrLock; if (S.nbrLock && (S.refEl || S.curEl)) renderNeighbourDistances(S.refEl || S.curEl); else distOverlay.style.display = 'none'; syncMeasureStrip(); }
    else if (U.keyIs(e, 'KeyV')) { addGuide('v', curCursor.x || Math.round(window.innerWidth / 2)); }
    else if (U.keyIs(e, 'KeyS') && (S.mode === 'measure' || S.guides.length)) { S.snapOn = !S.snapOn; syncMeasureStrip(); showToast(S.snapOn ? 'Edge snap on' : 'Edge snap off'); }
    else if (U.keyIs(e, 'KeyG')) {
      if (e.shiftKey) { syncGridPop(); lgPop.style.display = lgPop.style.display === 'block' ? 'none' : 'block'; }
      else { S.gridOn = !S.gridOn; renderGrid(); syncToolbar(); }
    }
    else if (U.keyIs(e, 'KeyC')) {
      if (e.shiftKey) { S.mode = 'imagepal'; showToast('Click an image to extract its palette'); syncToolbar(); }
      else runEyedropper();
    }
    else if (U.keyIs(e, 'KeyF')) {
      if (e.shiftKey) runFigmaCopy(document.body);
      else if (!figmaBusy) setElementCapture(S.mode !== 'figma');
    }
    else if (U.keyIs(e, 'KeyR')) { S.respOpen ? closeResponsive() : openResponsive(); }
    else if (U.keyIs(e, 'KeyO')) {
      if (e.shiftKey) { setOutlines(!S.outlineOn); showToast(S.outlineOn ? 'Outlines on (Shift+O)' : 'Outlines off'); }
      else { S.panelOpen = !S.panelOpen; renderSidePanel(); syncToolbar(); }
    }
    else if (U.keyIs(e, 'KeyP')) { S.paused = !S.paused; showToast(S.paused ? 'Paused' : 'Resumed'); syncToolbar(); }
    else if (U.keyIs(e, 'KeyH')) {
      if (e.shiftKey) addGuide('h', curCursor.y || Math.round(window.innerHeight / 2));
      else setDockVisible(figmaBar.style.display !== 'flex');
    }
    else if (e.code === 'Space' && S.mode === 'inspect') { e.preventDefault(); pinCurrent(); }
    else if (e.code === 'ArrowUp' && S.mode !== 'idle' && !U.isOwnUi(realTarget) && S.curEl?.parentElement) { e.preventDefault(); S.curEl = S.curEl.parentElement; renderBoxModel(S.curEl); }
    else if (e.code === 'ArrowDown' && S.mode !== 'idle' && !U.isOwnUi(realTarget) && S.curEl?.firstElementChild) { e.preventDefault(); S.curEl = S.curEl.firstElementChild; renderBoxModel(S.curEl); }
  }

  function onResize() {
    syncVpChip();
    if (S.dockPos) applyDockPos(S.dockPos);
    positionMeasureStrip();
    if (S.guides.length) renderGuides();
  }

  function activate(mode = 'idle') {
    S.active = true;
    if ((mode === 'figma-page' || mode === 'figma-element') && S.respOpen) closeResponsive();
    S.mode = ['inspect', 'measure'].includes(mode) ? mode : 'idle';
    S.paused = false;
    for (const overlay of [panel, bmOverlay, distOverlay, rulers]) overlay.style.display = 'none';
    setDockVisible(true);
    if (S.dockPos) applyDockPos(S.dockPos);
    if (S.mode !== 'idle') setToolsOpen(true);
    if (!figmaBusy) resetCaptureStatus();
    syncToolbar();
    document.addEventListener('mousemove', onMouseMove, true);
    document.addEventListener('mousedown', startDragRuler, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onResize);
    if (mode === 'figma-element' && !figmaBusy) setElementCapture(true);
    if (mode === 'figma-page') runFigmaCopy(document.body);
  }

  function deactivate() {
    S.active = false;
    schemaPrompt.style.display = 'none';
    S.respOpen && closeResponsive();
    clearFontTrack();
    clearColorBlind();
    setOutlines(false);
    clearGuides();
    clearAuditHighlights();
    dragRuler.style.display = 'none';
    hintPill.style.display = 'none';
    measureStrip.style.display = 'none';
    contrastBar.style.display = 'none'; S.contrastPick = null;
    helpModal.style.display = 'none';
    vpPop.style.display = 'none';
    pinnedCards.forEach(c => c.remove()); pinnedCards = [];
    bmOverlay.style.display = 'none';
    distOverlay.style.display = 'none';
    rulers.style.display = 'none';
    lgOverlay.style.display = 'none';
    lgPop.style.display = 'none';
    colorMenu.style.display = 'none';
    panel.style.display = 'none';
    setDockVisible(false);
    resetCaptureStatus();
    sidePanel.style.display = 'none';
    fitFixedElements(false);
    imgPalModal.style.display = 'none';
    if (dsModal._plDesignClose) dsModal._plDesignClose();
    else dsModal.style.display = 'none';
    assetModal.style.display = 'none';
    fontModal.style.display = 'none';
    xpModal.style.display = 'none';
    closeAnnotator();
    closeSiteCapture();
    closeVisualDiff();
    closeLiveEdit();
    closeQaReport();
    closeFigPopovers();
    paHover.style.display = 'none';
    paSpot.style.display = 'none';
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('mousedown', startDragRuler, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('resize', onResize);
  }

  function toggle() { S.active ? deactivate() : activate(); }
  window.__plToggle = toggle;
  window.__plResponsiveTest = {
    open(url) { S.active = true; S.respOpen = true; frameInspectState = null; if (url) S.respUrl = new URL(url, location.href).href; renderResponsive(); syncToolbar(); },
    close: closeResponsive
  };
  window.__plAnnotatorTest = {
    open: openAnnotator,
    close: closeAnnotator,
    state: () => annotateState
  };
  window.__plSiteCaptureTest = {
    open: openSiteCapture,
    close: closeSiteCapture,
    merge: mergeSiteModels,
    discover: discoverSiteLinks,
    state: () => S.siteCapture
  };
  window.__plVisualDiffTest = {
    open: openVisualDiff,
    close: closeVisualDiff,
    load: loadDiffReference,
    capture: captureVisualDiff,
    state: () => diffState
  };
  window.__plLiveEditTest = {
    open: openLiveEdit,
    close: closeLiveEdit,
    state: () => liveEditState,
    flags: () => ({ active: S.active, paused: S.paused, mode: S.mode, respOpen: S.respOpen, editOpen: S.editOpen, panelOpen: S.panelOpen })
  };
  window.__plQaReportTest = {
    open: openQaReport,
    close: closeQaReport,
    build: buildQaReport
  };
  window.__plAgentTest = {
    build: buildAgentContext,
    push: pushAgentContext
  };

  const onMsg = (msg, sender, reply) => {
    if (!msg) return false;
    if (msg.type === 'PL_TOGGLE') { toggle(); reply({ active: S.active }); return false; }
    if (msg.type === 'PL_ACTIVATE') { activate(msg.mode); reply({ active: true }); return false; }
    if (msg.type === 'PL_HOSTS_GRANTED') {
      if (window.PLExport) window.PLExport.forget();
      if (S.panelOpen) renderSidePanel();
      reply({ ok: true });
      return false;
    }
    return false;
  };
  chrome.runtime.onMessage.addListener(onMsg);

  function dispose() {
    deactivate();
    figmaSizes?.disconnect();
    try { chrome.runtime.onMessage.removeListener(onMsg); } catch (_) {}
    [bmOverlay, distOverlay, rulers, lgOverlay, auditHlLayer, guideLayer, dragRuler, scanLine, panel, colorMenu, lgPop, vpPop, measureStrip, hintPill, figmaBar, figSizePop, figMorePop, figmaTray, schemaPrompt, sidePanel, imgPalModal, dsModal, assetModal, fontModal, xpModal, contrastBar, helpModal, fontTrackBar, paHover, paSpot, respStage, restoreBtn, toastEl].forEach(n => n.remove());
    try { uiHost.remove(); } catch (_) {}
    window.__plShadowRoot = null;
    document.removeEventListener(DISPOSE_EVENT, dispose);
    clearInterval(orphanTimer);
  }
  document.addEventListener(DISPOSE_EVENT, dispose);
  const orphanTimer = setInterval(() => {
    if (!window.__plAlive()) dispose();
  }, 2000);
})();
