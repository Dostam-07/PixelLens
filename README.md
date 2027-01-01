<div align="center">

<img src="extension/icons/icon128.png" width="96" height="96" alt="PixelLens Logo" />

# PixelLens

**Inspect any website. Measure spacing like Figma. Audit colors, accessibility & off-grid layouts. Extract CSS variables, breakpoints & multi-page design systems. Export code, `DESIGN.md`, `AGENTS.md` & tokens. Copy live pages, screenshots, or localhost apps straight into Figma Auto Layout.**

Open-source, zero-dependency, zero-telemetry Chrome Extension (MV3) + companion Figma Plugin (with Image → Auto Layout) + optional local bridge.

[![Release 2](https://img.shields.io/badge/Release-2%20%C2%B7%20v1.1.0-8B5CF6)](https://github.com/Dostam-07/PixelLens/releases/download/v1.1.0/PixelLens-v1.1.0.zip)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-34A853?logo=googlechrome&logoColor=white)](extension/manifest.json)
[![Figma Plugin API](https://img.shields.io/badge/Figma-Plugin%20API-F24E1E?logo=figma&logoColor=white)](figma-plugin/manifest.json)
[![Zero Telemetry](https://img.shields.io/badge/Telemetry-0%20Bytes-10B981)](#privacy--security)
[![No Paywall](https://img.shields.io/badge/Price-100%25%20Free-8B5CF6)](#license)

<br />

<img src="assets/hero-banner.png" alt="PixelLens v1.1.0 draggable dark-glass dock and Measure sub-strip on the Acme UI demo page" width="100%" />

</div>

---

## Download — Release 2 (v1.1.0)

**Download the ready-to-install package:** [`PixelLens-v1.1.0.zip`](https://github.com/Dostam-07/PixelLens/releases/download/v1.1.0/PixelLens-v1.1.0.zip) *(SHA-256 in [`releases/SHA256SUMS.txt`](releases/SHA256SUMS.txt))*

The ZIP contains the Chrome extension (`extension/`), companion Figma plugin (`figma-plugin/`), optional local bridge (`bridge/`), README, LICENSE and CHANGELOG.

> **Release 2 includes everything from Release 1** plus the **Accessibility Audit, CSS & Breakpoints panel, Responsive overflow checks, Multi-page Site Capture, Screenshot Annotator, expanded Exports and unified right-side sheets** described below.

1. Download and unzip the package.
2. Open `chrome://extensions` in Chrome, Edge, Brave, Arc or Vivaldi, enable **Developer mode**, click **Load unpacked**, and select the **`extension/`** folder.
3. Pin **PixelLens** and press **`Alt+R`** (or click the icon) on any webpage.
4. *(Optional)* In Figma Desktop, choose **Plugins → Development → Import plugin from manifest…** and select **`figma-plugin/manifest.json`**.
5. *(Optional)* Run `node bridge/server.js` from the unzipped folder for the local bridge (requires Node 22+).

---

## Draggable Dock & Measure Strip

Precision OLED dark-glass dock with zero overflow, tactile control hierarchy, a 6-dot **drag grip** (double-click to reset, auto-flips popovers and sub-strips downward near the top edge), inline **live viewport chip** (`Phone` / `Tablet` / `Desktop` / Tailwind `sm`–`2xl` presets), a single-row **Tools** bar, and a contextual **Measure Sub-Strip**.

<p align="center">
  <img src="assets/dock-redesign.png" alt="PixelLens redesigned bottom dock with drag grip, Desktop selector, Select element, luminous lavender Copy page to Figma CTA, overflow button flush inside border, live viewport chip, single-row Tools bar, Measure sub-strip, and hint pill" width="76%" />
</p>

---

## Release 3 — Unreleased (Current Source)

New local workflow tools now in the source tree (not in the `v1.1.0` archive yet):

- **Works on Every Site — Shadow DOM Isolated UI:** the entire PixelLens UI (dock, toolbars, side panel, modals, pinned cards, guides and overlays) now lives inside its own Shadow DOM (`#pl-root`) with an isolated constructable stylesheet, so page CSS — global `button` / `div` / `[role="button"]` rules and pseudo-elements such as full-size `button::after` layers — can no longer tint, cover or break the extension on heavy sites. UI and dynamic page effects also use constructable stylesheets, so strict `Content-Security-Policy` pages cannot block them.
- **Local MCP server (`bridge/mcp.js`) + Agent Bridge:** start `node bridge/server.js`, use **⋯ → Send context to Agent (MCP)** or **Page → Overview → Send to Agent**, then connect Claude Code / Cursor / Windsurf / Cline / Continue to `node bridge/mcp.js`. Tools: `pixel_lens_health`, `pixel_lens_get_context`, `pixel_lens_get_accessibility`, `pixel_lens_get_design_system`, `pixel_lens_get_qa_summary`, `pixel_lens_capture_url`, `pixel_lens_pull_figma`.
- **Visual Diff:** **Tools → Visual Diff**, `⋯ → Visual Diff…`, or **Page → Overview → Visual Diff** — load a Figma export/screenshot, overlay it over the live page (opacity / difference / exclusion), align scale and offset, capture a pixel diff report, download diff PNG, or open it in the annotator.
- **Live Edit:** **Tools → Live Edit**, `⋯ → Live Edit…`, or **Page → Overview → Live Edit** — click any element and temporarily edit text, colors, typography, padding/margin/gap/radius, width/height, move X/Y and opacity. Undo/redo, per-change revert, reset element, restore page, copy CSS diff, Tailwind classes, or AI prompt. Edits stay on the page until you click **Restore page** or refresh/navigate — even if you close Live Edit or close PixelLens.
- **Unified QA Report:** **Tools → QA Report**, `⋯ → QA report…`, or **Page → Overview → QA Report** — combines Accessibility, CSS/breakpoints, overflow, visual diff, live edits, selected element and Site Capture into one Markdown / HTML / JSON report; copy, download, or send to Agent.
- **Figma System JSON import:** Site Capture results can now download `*.pixellens-system.json`; import it in the Figma plugin to create Variables (colors/spacing/radii), Paint Styles, Text Styles, and component variants, plus a visual design-system sheet.

---

## What's New in Release 2 (v1.1.0)

All secondary surfaces now use the **same right-side sheet pattern** as the Side Panel — no more mixed centered popups, right drawers and floating dialogs. Every sheet slides from the right, closes with `Esc` or a backdrop click, and keeps the same header/action layout.

<p align="center">
  <img src="assets/demo.gif" alt="PixelLens feature tour showing Accessibility Audit, CSS panel, Exports sheet, Screenshot Annotator, Site Capture results, and Responsive overflow checks" width="90%" />
  <br /><sub><b>Feature tour</b> — Accessibility Audit → CSS panel → Exports → Annotator → Site Capture → Responsive overflow</sub>
</p>

### Accessibility Audit (`Page → A11y`)

- Score card with error/warning counts and category chips
- Checks: contrast, alt text, heading hierarchy, form labels, control names, touch targets (44×44px), landmarks/ARIA basics, positive tabindex and focusable `aria-hidden` elements
- Click a finding to scroll + highlight the element
- **Show tab order** overlay with numbered markers
- Live color-vision simulation: Protanopia, Deuteranopia, Tritanopia, Achromatopsia
- Export report as Markdown, JSON or HTML

<p align="center">
  <img src="assets/qa-a11y-audit.png" alt="PixelLens Accessibility Audit panel showing score, contrast/alt/touch findings, tab order button and color vision controls" width="100%" />
</p>

### CSS Variables, Rules & Breakpoints (`Page → CSS`)

- Stylesheet overview: rules, `@media`, `@font-face`, keyframes, current viewport overflow
- Extracted breakpoints with clickable `≥` / `≤` chips that open Responsive at that width
- CSS custom properties grouped into Base / Light overrides / Dark overrides, with resolved values, color swatches, filter search and click-to-copy `var(--name)`
- Matched stylesheet rules for the selected element + Copy CSS

<p align="center">
  <img src="assets/qa-css-panel.png" alt="PixelLens CSS panel showing stylesheet overview, breakpoint chips, CSS variables with swatches and matched rules" width="100%" />
</p>

### Responsive Mode — Breakpoints & Overflow Checks

- Second toolbar lists detected page breakpoints — click a chip to add a device at that width
- Overflow summary across devices + per-device `Overflow +Npx` badges with offending selectors
- **Recheck overflow** button and automatic checks after frame loads/resizes

<p align="center">
  <img src="assets/qa-responsive-overflow.png" alt="PixelLens Responsive Mode with breakpoint chips, overflow summary and red overflow badges on Phone and Tablet devices" width="100%" />
</p>

### Screenshot Annotator & Redaction

- Open from **Tools → Annotate**, `⋯ → Annotate screenshot`, or responsive capture results
- Tools: Rectangle, Ellipse, Arrow, Line, Pencil, Highlighter, Text, Step number, Redact, Blur, Pixelate
- Layers panel: select, duplicate, lock/unlock, reorder, delete; drag to move/resize
- Undo/redo, zoom/fit, Copy PNG, Download PNG
- Redaction is baked into exported pixels (blur, pixelate and solid blocks replace the underlying content)

<p align="center">
  <img src="assets/qa-annotator.png" alt="PixelLens Screenshot Annotator showing rectangle, arrow, text label, step marker, redaction box and layers panel" width="100%" />
</p>

### Expanded Exports & AI Handoff (`DESIGN.md → Exports`)

- `AGENTS.md`, AI Build Prompt
- W3C DTCG JSON, CSS variables, Tailwind v4 `@theme` in OKLCH, Tailwind v3 config
- SCSS variables, TypeScript tokens, shadcn/ui theme
- Semantic color roles derived from measured colors; all generated locally

<p align="center">
  <img src="assets/qa-exports-sheet.png" alt="PixelLens DESIGN.md Exports right-side sheet showing AGENTS.md preview and copy/download actions" width="100%" />
</p>

### Multi-page Site Capture (`⋯ → Capture site…` or `Page → Overview`)

- Scans same-origin pages one at a time in a hidden frame — current page + links, sitemap, or extra URLs (max 1–15)
- Skips auth/logout/signup/cart/checkout/account/admin/password/download/file links
- Merges palette, fonts, type scale, spacing, radii, shadows, components, sections, icon libraries, breakpoints, motion and CSS variables
- Results sheet exports unified `DESIGN.md`, `AGENTS.md`, JSON report, CSV report, or All Design ZIP
- Same-origin only; pages blocked by framing headers are listed as failed

<p align="center">
  <img src="assets/site-capture.gif" alt="PixelLens Multi-page Site Capture flow: form, scanning progress, and merged results sheet" width="90%" />
  <br /><sub><b>Site Capture flow</b> — form → scanning → merged results & export actions</sub>
</p>

<p align="center">
  <img src="assets/qa-site-capture.png" alt="PixelLens Site Capture results sheet showing 3 merged pages, 15 colors, 3 fonts, breakpoints and export buttons" width="100%" />
</p>

---

## Figma-Style Measure & Live Design QA

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/qa-measure-mode.png" alt="PixelLens Measure mode showing locked REF badge on Get Started button, 64px and 596px spacing pills, perpendicular dashed guide extensions, rulers, and Measure sub-strip" />
      <br /><sub><b>Figma-style Measure Mode (<code>M</code>)</b> — instant hover spacing, <code>REF</code> lock, dashed diagonal extensions, <code>px/rem/%</code>, guides &amp; snap</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/qa-inspect-pinned.png" alt="PixelLens Inspect mode showing hollow box-model rings preserving dark and gradient colors, effective Bg hex, and pinned card with Aa glyph tile, struck-through missing font fallback, and visual Box-Model diagram" />
      <br /><sub><b>Inspect &amp; Pinned Card (<code>1</code> / <code>Space</code>)</b> — hollow box-model rings, true CSS Color 4 &amp; effective <code>Bg</code>, <code>Aa</code> font stack &amp; box model</sub>
    </td>
  </tr>
</table>

---

## Real-World Example: `apple.com` → Editable Figma Output

Side-by-side comparison captured from live **`apple.com`** at **`1920 × 1080` Desktop** (`Frame · 1920 × 6201`, **`178 texts · 13 images · 22 vectors · 0 overflow`**).

<p align="center">
  <img src="assets/example-apple-compare.png" alt="Side-by-side comparison of live apple.com at 1920x1080 Desktop and PixelLens captured editable SVG inside a Figma-style canvas preview" width="100%" />
</p>

> **Transparency note:** The right pane renders the exact editable `<svg>` produced by PixelLens inside a Figma-style canvas preview frame (with Google Fonts `Inter` loaded to match Figma's built-in `Inter`), not a screenshot taken inside the Figma Desktop application itself.

---

## Highlights

- **Works on Every Site — Shadow DOM Isolated UI & CSP Safe:** the whole UI renders inside a Shadow DOM host (`#pl-root`) with its stylesheet adopted through a constructable stylesheet. Host page CSS and pseudo-elements cannot leak in, inherited properties are reset, and strict `style-src` CSPs cannot block the UI, Element Outlines, Side Panel padding or scrollbar hiding. CSS is bundled by `node scripts/sync-css.js` into `extension/content-css.js` and injected automatically.
- **Draggable Capture-First Dock:**
  - Drag anywhere using the left 6-dot grip; double-click resets to bottom-center (`pl_dock_pos` persisted). Automatically adds `.pl-top-dock` and flips tooltips, popovers, and the Measure strip downward when parked near the top of the screen.
  - Inline live **viewport chip** (`1920 × 1080`) opens quick **Phone**, **Tablet**, **Desktop**, and **Tailwind Breakpoint** (`sm 640` – `2xl 1536`) presets.
  - Open **Tools** for a crisp single-row bar: Inspect, Measure, Grid, Color, Responsive, Outlines (`Shift+O`), Panel, Shortcuts (`?`), Pause, Quit, and Hide.
- **True CSS Color 4 Accuracy & Hollow Box-Model Overlay:**
  - Accurately parses `lab()`, `oklch()`, `oklab()`, `lch()`, `color(display-p3 ...)`, `color-mix()`, `hsl()`, `rgb()`, and hex — using relative-color opaque sampling (`rgb(from ... r g b / 1)`) so low-alpha colors never suffer 8-bit premultiplied cyan/dark drift, while rejecting unresolved `var(...)` tokens.
  - **Hollow CSS border-width rings** for margin, border, and padding eliminate double-stacked translucent haze so dark and gradient pages stay 100% color-true while inspecting.
  - Shows **effective composited `Bg`** (`(eff)` when transparent, `raw → composited` when translucent, plus gradient and border swatches) and **opacity-scoped WCAG 2.1 contrast**.
- **Figma-Style Measure (`M`), Guides & Design QA:**
  - **Instant spacing on hover** even before locking a reference — plus click to lock **`REF`** (solid rose outline + `REF` pill) with **perpendicular dashed guide extensions** on diagonally offset elements. Press `Esc` or click again to unlock without quitting.
  - Contextual **Measure Sub-Strip**: switch units (`px` | `rem` | `%` via `U`), pin `Inspect` card, toggle **Neighbours** (`N`), add **vertical (`V`) / horizontal (`Shift+H`) draggable magenta guides** with live gap labels between adjacent guides, arrow-key nudge (`1px` / `Shift+10px`), `Delete` to remove, **edge snap** (`S`), and **drag-to-draw snapping ruler box** (`≥ 10px`).
  - **Color-coded Element Outlines (`Shift+O`):** blue layout containers, pink text, green media, amber interactive controls.
  - **2-Color Contrast Pair Eyedropper:** inside the Color split menu — uses `EyeDropper` (with click-element computed-color fallback) to report exact WCAG ratio and `AAA` / `AA` / `AA Large` / `Fail` badge.
  - **Upgraded Pinned Cards (`Space`):** `"Aa"` glyph tile, font source badge (`Google Fonts`, `Bunny Fonts`, `Adobe Fonts`, `next/font`, `System UI`, `Installed font`, `Web font`), **struck-through missing fallback stack**, and nested visual **Box-Model Diagram**.
  - **Off-grid Audit (`Page → Overview`):** scans padding, margin, gap, and border-radius against `4px` or `8px` grids and highlights every matching outlier live on the page.
  - **`?` Shortcuts Modal:** clean 2-column keyboard reference accessible from anywhere.
- **Copy to Figma That Works Everywhere:**
  - Right-click any webpage → **PixelLens → Copy page to Figma** or **Select element to copy**, even before opening the dock.
  - CSS stacking-context paint order, live cross-origin map/WebGL `<canvas>` capture, scroll-reveal & animation recovery (`.pin-spacer` / `.aos-init` collapse & restore), locked `100vh` SPA support, smart `document.fonts` matching, and multi-capture **Copy all (N)** tray.
- **Inspector (`1`), Side Panel (`O`), Responsive Mode (`R`), Media & Animations:**
  - **Page → Contrast:** scans visible text across the page, sorts lowest ratios first, and clicks straight to highlight on page.
  - **Page → A11y / CSS / Overview:** full accessibility audit, CSS variables + breakpoints + matched rules + overflow checks, and multi-page Site Capture with unified exports.
  - **Uniform right-side sheets:** Side Panel, `DESIGN.md`/Exports, Help, Image Palette, Font Details, Asset Preview, Live Export Preview, Screenshot Annotator and Site Capture all share the same slide-from-right pattern.
  - **5-format code export** (`Tailwind`, `HTML`, `React` with `.map()` list folding, `Vue` with `v-for` folding, and `Elementor` widgets) with live preview and **60/40 Geometry/Style Match Score**.
  - Prominent **`Get DESIGN.md`** CTA + consolidated **Download All Design (`.zip`)**.
  - **Layout Grid (`G`)**: columns, rows, square grid, **Auto-detect Site Grid**, **Rhythm (4/8px)**, **Baseline**, and custom HSV/HSB picker.
  - **22 responsive device presets** (default Desktop **`1920×1080`**), synced scroll/click/input, **Capture All ZIP**, and multi-frame Figma export.
  - **Page Fonts** (1,961 Google Fonts catalog, Track highlights, Type/Glyphs/Styles modal), **Page Colors** (18-hue × 50–950 shade matrix), **Media** (visible + hidden + `<video>` + ZIP), and **Animations** (scroll sweep, stagger deltas, Copy for AI).

---

## Image → Figma Auto Layout

The redesigned Figma-native companion plugin ([`figma-plugin/`](figma-plugin/README.md)) converts any screenshot (`PNG`, `JPG`, `WebP`) or `.zip` export into editable native **Figma Auto Layout** frames (`HORIZONTAL`, `VERTICAL`, `HUG`, `gap`, `padding`, nested cards) — with a dark Figma-matched UI, pre-filled `(Recommended)` model dropdown, live progress bar, elapsed timer, and **`Stop`** button.

<p align="center">
  <img src="assets/plugin-ui.png" alt="PixelLens Figma-native plugin UI showing Image to Auto Layout tab with Gemini model dropdown, refresh button, file preview card, progress bar, and Stop button" width="380" />
</p>

| Engine | Best for | Recommended Default | Output |
| :--- | :--- | :--- | :--- |
| **Offline XY-Cut** | Instant layout slicing (`< 1s`) | Zero key, 100% offline | Nested Auto Layout frames + cropped image slices *(no OCR)* |
| **Gemini Vision** | Full-page screenshots, fast & high output | `gemini-3.5-flash-lite` *(64K out, live `↻` list)* | Editable `TEXT` + `FRAME` + cropped photos |
| **OpenAI Vision** | High-accuracy screenshots | `gpt-4.1-mini` *(32K out, `gpt-5` option)* | Editable `TEXT` + `FRAME` + cropped photos |
| **Local Ollama Vision** | Free local text & layout extraction | `llama3.2-vision` (`http://localhost:11434`) | Editable `TEXT` + `FRAME` + cropped photos |

- **Smart full-page slicing:** Tall screenshots (`height > 1.45 × width`) automatically slice on flat horizontal background gutters (~`2200px` desktop, ~`950px` mobile) and stack inside one full-height `VERTICAL` Auto Layout frame.
- **Built for reliability & speed:** Low-thinking mode (`MINIMAL` / `LOW`), hard `65s` per-band timeout with **`Stop`** cancellation, automatic retry + fallback (`gemini-3.5-flash-lite → gemini-3.1-flash-lite → gemini-3.8-flash`) on `503`/`429`/`404`, **`safeParseVisionJson()`** auto-repair, and graceful per-band image fallback.
- **Clean Figma output:** `HUG` vertical Auto Layout sizing, short single-line `WIDTH_AND_HEIGHT` text labels, strict enum/RGB/crop validation, automatic `≤ 4000 px` lossless image tiling, and `.pixellens.json` preference inside `.zip` archives.

> **Tip:** For **1:1 pixel accuracy** on any website or `localhost` app you can open in Chrome, use **Quick Copy**, **Push to Figma Plugin**, or the **URL / Local** tab (reads the real DOM directly). Use **Image → AL** for flat screenshots/mockups with no live URL. API keys stay strictly in Figma's local `clientStorage`.

---

## Local Bridge (`bridge/server.js`)

Run the optional zero-dependency loopback server to connect Chrome, local dev servers (`localhost`), and hosted websites straight to Figma Desktop:

```bash
node bridge/server.js
```

Listens strictly on **`http://localhost:4789`** (bound to `127.0.0.1` — requires **Node 22+** for built-in WebSocket CDP capture).

| Workflow | How it works |
| :--- | :--- |
| **1-Click Chrome → Figma Push/Pull** | Open the PixelLens dock, choose **⋯ → Push to Figma Plugin**, then click **Pull** in the Figma Plugin (`POST /push` → `GET /pull`, expires after 5 min). |
| **Direct URL / Localhost / `file://` Import** | Open the plugin's **URL / Local** tab, enter any `http://localhost:PORT`, `https://`, or `file://` URL, choose **`Desktop (1920×1080)`**, `Tablet (820×1180)`, or `Mobile (390×844)`, and click **Import URL** (`POST /capture`). |
| **Electron / Desktop App Capture** | Launch any Electron or Chromium desktop app with `--remote-debugging-port=9222`, list its windows via `GET /targets?port=9222`, and capture any live window via `POST /attach` (`{ "port": 9222 }`) — leaves the running app untouched. |
| **Health Check** | `GET /health` reports bridge status, headless Chrome/Edge availability, and whether a pushed payload is queued. |

---

## More Screenshots

<p align="center">
  <img src="assets/sidepanel-designmd.png" alt="PixelLens v1.1.0 Inspector pinned card and Side Panel on the Acme UI demo page showing 18.88:1 AAA contrast, 108x41 box model, Aa glyph tile, CSS inspector, and GET DESIGN.MD CTA" width="92%" />
  <br /><sub><b>Inspector &amp; Side Panel (Acme UI demo)</b> — pinned card (<code>18.88:1 AAA</code>), <code>Aa</code> glyph tile, visual box model, live CSS inspector &amp; <b>GET DESIGN.MD</b></sub>
</p>

---

## Simple Test Checklist

1. **Reload the extension:** open `chrome://extensions` → find PixelLens → click the reload ↻ icon. Open any webpage and press **`Alt+R`**.
2. **Annotator:** open **Tools → Annotate** (or `⋯ → Annotate screenshot`). Draw a rectangle, place a Step number, select **Redact** and drag over some text, then click **Download PNG**. Confirm the redacted area is black/obscured in the downloaded image. Check that the sheet slides from the right and closes with `Esc` or a backdrop click.
3. **Accessibility:** press **`O`** → **Page** → **A11y**. Run the scan, click a finding (it should jump + highlight on the page), click **Show tab order**, try **Deuteranopia** then **Normal**, and click **Copy** with Markdown selected.
4. **CSS & Breakpoints:** go to **Page → CSS**. Check the Breakpoints chips, CSS Variables colors/swatches, type in the variable filter, click one variable to copy `var(--name)`, and click a breakpoint chip to open Responsive at that width. Select an element first with Inspect (`1`) to see Matched Rules.
5. **Responsive overflow:** press **`R`**, check the extra bar with detected breakpoints, click **Recheck overflow**, and click a red **Overflow +Npx** badge to see the offending selectors.
6. **Exports:** click **Get DESIGN.md** → **Exports** tab. Pick `AGENTS.md`, `Tailwind v4 @theme (OKLCH)`, `shadcn/ui Theme`, etc. and test Copy / Download.
7. **Site Capture:** go to **Page → Overview** → **Capture site…**. Keep **Follow same-origin links** checked, set **Max pages** to 3, click **Start scan**. Check the page list, then test **Download DESIGN.md**, **Download AGENTS.md**, **JSON report**, **CSV report**, **Figma System JSON**, and **All Design ZIP**. Uses same-origin pages only; a site that blocks iframes will show failed pages — that is expected.
8. **Visual Diff:** open `⋯ → Visual Diff…`, choose a screenshot/Figma export, adjust opacity/scale/offset, click **Capture diff report**, then try **Download diff PNG** and **Open in Annotator**.
9. **Live Edit:** open **Tools → Live Edit** (or `⋯ → Live Edit…`), click an element on the page, change Background/Padding/Text, test **Undo / Redo**, **Copy CSS diff**, **Copy CSS/AI prompt**, **Reset element**, and **Restore page**. Close the sheet or close PixelLens and confirm the edit stays on the page; reopen Live Edit and click **Restore page** to return to the original.
10. **QA Report:** open `⋯ → QA report…`, switch Markdown/HTML/JSON, then test **Copy**, **Download**, and **Send to Agent (MCP)**.
11. **MCP Agent:** in one terminal run `node bridge/server.js`; in another run `node bridge/mcp.js` (or configure it in your MCP client). In Chrome click **Page → Overview → Send to Agent**, then call `pixel_lens_get_qa_summary` or `pixel_lens_get_context` from the agent.
12. **Figma System JSON:** run Site Capture, click **Figma System JSON**, then import the downloaded `*-pixellens-system.json` in the Figma plugin's Import tab; it should create a new Design System page with Variables, Styles, swatches, type samples and component variants.
13. **Works everywhere (UI isolation):** open a site with heavy global CSS such as `groq.com`, press `Alt+R`, and confirm the dark dock renders normally (no page colours bleeding into the dock or buttons, no stray pseudo-element overlays). On a strict-CSP page, check **Tools → Outlines** and the **Side Panel** still style the page.

---

## Quick Start

### 1. Chrome Extension (Required)
**From the release package:** download [`PixelLens-v1.1.0.zip`](https://github.com/Dostam-07/PixelLens/releases/download/v1.1.0/PixelLens-v1.1.0.zip), unzip it, then load the `extension/` folder.

**Or from source:**
1. Clone this repository:
   ```bash
   git clone https://github.com/Dostam-07/PixelLens.git
   ```
2. Open Chrome (or Edge, Brave, Arc, Vivaldi) and go to `chrome://extensions`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the **`extension/`** folder.
5. Pin **PixelLens** and press **`Alt+R`** (or click the icon) on any webpage.

### 2. Companion Figma Plugin (Optional — Native Auto Layout & ZIP/Image Import)
1. Open **Figma Desktop**.
2. Go to **Plugins → Development → Import plugin from manifest…**.
3. Select **`figma-plugin/manifest.json`**.
4. In Chrome, open the PixelLens dock and choose **`⋯`** → **Copy Auto-Layout JSON** (or **Download `.pixellens.json`**) → paste/drop into the plugin and click **Import to Figma**.

### 3. Local Bridge (Optional — 1-Click Push/Pull & Localhost Capture)
```bash
node bridge/server.js
```
Runs strictly on **`http://localhost:4789`** (bound to `127.0.0.1`) with zero npm dependencies. Click **`⋯ → Push to Figma Plugin`** in Chrome and **Pull** in Figma, or enter any `http://localhost:PORT` or `https://` URL inside the plugin's **URL / Local** tab. *(Requires Node 22+ for headless URL capture.)*

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Alt+R` | Toggle PixelLens on the active tab |
| `1` | Element Inspector |
| `Space` | Pin card (`Aa` glyph tile, font stack & box-model diagram) |
| `↑` / `↓` | Move to parent / child element |
| `M` | Figma-style Measure Mode + rulers + contextual sub-strip |
| `U` | Cycle Measure units (`px` / `rem` / `%`) |
| `N` | Toggle Neighbours spacing (Measure mode) |
| `Alt` (hold) | Show parent spacing (Measure mode) |
| `V` / `Shift+H` | Add vertical / horizontal draggable guide |
| `S` | Toggle guide & drag-ruler edge snap |
| `Arrows` / `Shift+Arrows` | Nudge focused guide by `1px` / `10px` |
| `Delete` / `Backspace` | Delete focused guide |
| `G` / `Shift+G` | Toggle Layout Grid / Grid Settings |
| `C` / `Shift+C` | Eyedropper / Colors from Image (plus Contrast pair in menu) |
| `F` / `Shift+F` | Toggle element selection / Copy full page to Figma |
| `R` | Responsive Mode (22 presets) |
| `O` | Toggle Side Panel (`Get DESIGN.md` + Off-grid Audit) |
| `Shift+O` | Toggle color-coded Element Outlines |
| `P` | Pause / Resume inspection |
| `H` | Hide / Show dock |
| `?` | Toggle Shortcuts Help Modal |
| `Esc` | Close top layer / unlock `REF` / quit PixelLens |

---

## Project Structure

```text
.
├── extension/        # Chrome Extension (Manifest V3, zero dependencies)
│   ├── icons/        # 16/32/48/128px PNG icons & favicon
│   ├── background.js # Service worker (injection, DNR, CORS proxy, tab capture)
│   ├── content.js    # Draggable dock, Measure/guides, overlays, Side Panel, Responsive Mode (Shadow DOM isolated)
│   ├── content.css   # Scoped #pl-* OLED dark glass styling
│   ├── content-css.js # Generated shadow-root stylesheet text (node scripts/sync-css.js)
│   ├── figma-engine.js
│   ├── kiwi-writer.js
│   ├── export-engine.js
│   ├── design-md-engine.js
│   ├── utils.js      # CSS Color 4 parser, opacity-aware contrast, font-stack & unit helpers
│   ├── google-fonts.json
│   ├── permissions.html / .js
│   ├── save.html / .js
│   └── manifest.json
├── figma-plugin/     # Official Figma Plugin API companion (Auto Layout, ZIP, Image→AL, URL)
│   ├── manifest.json # Allows localhost:4789 bridge, localhost:11434 Ollama, Gemini/OpenAI
│   ├── code.js       # Native Auto Layout, TEXT, SVG, effects, and large-image tiling builder
│   ├── image-layout.js # Offline XY-Cut & optional Vision AI screenshot→Auto Layout engine
│   ├── ui.html       # Import, Image → AL, and URL / Local tabs
│   └── README.md
├── bridge/           # Optional loopback Node.js server (http://localhost:4789)
│   ├── server.js     # /health, /push, /pull, /agent/context, headless CDP /capture
│   ├── mcp.js        # Zero-dependency MCP stdio server for AI coding agents
│   └── README.md
├── scripts/
│   └── build-release.js # Zero-dependency release ZIP builder
├── releases/         # Downloadable release archives + SHA-256 checksums
├── tests/            # Self-test fixtures, site-capture fixtures, MCP check & smoke runners
├── assets/           # README screenshots & demo GIFs
├── CHANGELOG.md      # Release notes
├── LICENSE           # MIT License
└── README.md
```

---

## Privacy & Security

- **Zero telemetry, zero accounts, zero paywalls.** Everything runs locally in your browser.
- **No external servers required.** Optional cross-origin stylesheet/image fetches request explicit host permission only when needed.
- **Optional local bridge** binds strictly to `127.0.0.1`, accepts only HTTP(S) URLs, and expires in-memory payloads after 5 minutes.
- **Native `fig-kiwi` clipboard mode** is opt-in under **`⋯ → Native Auto Layout…`** and stores no embedded proprietary schema; it uses only a schema you capture locally in your own browser.

---

## Contributing

Issues and pull requests are welcome!
- Check syntax across scripts:
  ```bash
  node --check extension/content.js extension/figma-engine.js extension/kiwi-writer.js extension/export-engine.js extension/design-md-engine.js extension/utils.js extension/background.js
  ```
  After editing `extension/content.css`, regenerate the shadow-root CSS bundle:
  ```bash
  node scripts/sync-css.js
  ```
- Build a release package (reads the version from `extension/manifest.json`):
  ```bash
  node scripts/build-release.js
  ```
- Keep new UI strictly scoped under `#pl-*` / `.pl-*` selectors and zero-dependency inside `extension/` and `bridge/`.

## License

Released under the [MIT License](LICENSE).
