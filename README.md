<div align="center">

<img src="extension/icons/icon128.png" width="96" height="96" alt="PixelLens Logo" />

# PixelLens

**Inspect any website. Measure spacing. Export code & `DESIGN.md`. Copy live pages, screenshots, or localhost apps straight into Figma Auto Layout.**

Open-source, zero-dependency, zero-telemetry Chrome Extension (MV3) + companion Figma Plugin (with Image → Auto Layout) + optional local bridge.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-34A853?logo=googlechrome&logoColor=white)](extension/manifest.json)
[![Figma Plugin API](https://img.shields.io/badge/Figma-Plugin%20API-F24E1E?logo=figma&logoColor=white)](figma-plugin/manifest.json)
[![Zero Telemetry](https://img.shields.io/badge/Telemetry-0%20Bytes-10B981)](#privacy--security)
[![No Paywall](https://img.shields.io/badge/Price-100%25%20Free-8B5CF6)](#license)

<br />

<img src="assets/hero-banner.png" alt="PixelLens running live on apple.com with minimal obsidian glass dock and Figma capture bar" width="100%" />

</div>

---

## Live Workflow Demo

From one icon-only floating dock on live **`apple.com`**: pick a viewport (`Desktop 1920×1080`, `Tablet 820×1180`, `Mobile 390×844`, or `Custom`), click **Entire page** or **Select element**, watch real-time **1–100%** capture progress across animations, fonts, images, and maps, then press **`Ctrl+V`** straight in Figma.

<p align="center">
  <img src="assets/demo.gif" alt="PixelLens live capture progress HUD animation on apple.com from 16% to 91%, green copied toast, and captures tray" width="92%" />
</p>

---

## Real-World Example: `apple.com` → Editable Figma Output

Side-by-side comparison captured from live **`apple.com`** at **`1920 × 1080` Desktop** (`Frame · 1920 × 6201`, **`178 texts · 13 images · 22 vectors · 0 overflow`**).

<p align="center">
  <img src="assets/example-apple-compare.png" alt="Side-by-side comparison of live apple.com at 1920x1080 Desktop and PixelLens captured editable SVG inside a Figma-style canvas preview" width="100%" />
</p>

> **Transparency note:** The right pane renders the exact editable `<svg>` produced by PixelLens inside a Figma-style canvas preview frame (with Google Fonts `Inter` loaded to match Figma's built-in `Inter`), not a screenshot taken inside the Figma Desktop application itself.

---

## Highlights

- **Minimal Obsidian Glass Dock:** Compact icon-only floating toolbar (`Inspect`, `Measure`, `Grid ⌄`, `Color ⌄`, `Figma`, `Responsive`, `Panel` | `Pause`, `Quit`, `Hide`) with hover tooltips and keyboard shortcuts.
- **Copy to Figma That Works Everywhere:**
  - **Entire page** or **Select element** directly from the clean Figma bar, with live **1–100%** progress ring & stage labels.
  - **CSS stacking-context paint order** (`z-index` + non-stacking-context wrappers like hero product tiles on `apple.com` keep headlines and CTAs crisply above full-bleed photos/videos).
  - **Live cross-origin map & WebGL `<canvas>` capture** (`<iframe>` maps, embedded dashboards, and `preserveDrawingBuffer: false` canvases).
  - **Scroll-reveal & animation recovery** (temporarily freezes CSS transitions, activates `.aos-init` → `.aos-animate`, and rescues mid-fade sections so nothing leaves blank vertical gaps).
  - **Locked `100vh` SPA support** (unwraps `display: contents` & zero-size anchors, handles collapsed `0px` `body` workspaces, escapes `position: fixed` clipping, captures `<input>`/`<textarea>`/`<select>` values, and falls back to a crisp lossless visual snapshot for pure `<canvas>` apps so nothing ever pastes blank).
  - **Smart font matching** (reads live `document.fonts` weight ranges to clamp unsupported cuts, maps CSS generics like `monospace → Roboto Mono`, strips Next.js `_Fallback` suffixes, preserves italics & `text-transform`, and supports multi-script/RTL text).
  - **Multi-capture tray:** Mini thumbnail pill expands to view captures and run **Copy all (N)** side-by-side.
- **Official-API Companion Figma Plugin (`figma-plugin/`):**
  - Import `.pixellens.json`, `<svg>`, `.zip`, `.png`, or `.jpg` offline into **native Figma Auto Layout** (`HORIZONTAL`, `VERTICAL`, `WRAP`, `gap`, `padding`, `HUG`/`FILL`/`FIXED`, `ABSOLUTE`, editable text, gradients, shadows/blurs, independent borders/radii).
  - **Lossless auto-tiling** for images larger than `4000px`.
  - **Image → Auto Layout** (offline recursive XY-cut, plus optional BYO Ollama / Gemini / OpenAI Vision).
  - **URL / Localhost Import** via the optional zero-dependency local bridge (`bridge/server.js`).
- **Element Inspector (`1`) & Side Panel (`O`):**
  - Box-model overlay, computed/source/Tailwind/React CSS, CSS variables, WCAG 2.1 contrast (`AAA`, `AA`, `AA Large`, `Fail`), `Space` to pin multiple cards, `↑`/`↓` parent/child traversal, and open Shadow DOM traversal.
  - **5-format code export** (`Tailwind`, `HTML`, `React` with `.map()` list folding, `Vue` with `v-for` folding, and `Elementor` widgets) with live preview and **60/40 Geometry/Style Match Score**.
  - Prominent **`Get DESIGN.md`** CTA + consolidated **Download All Design (`.zip`)** bundling tokens, breakpoints, hover/focus/active states, typography, `SKILL.md`, and assets.
- **Measure (`M`), Layout Grid (`G`), Colors (`C`), Responsive Mode (`R`), Media & Animations:**
  - Disjoint & nested gap measurements + DPR-scaled page rulers.
  - Columns, rows, square grid, **Auto-detect Site Grid**, **Rhythm (4/8px)**, **Baseline**, and custom HSV/HSB picker.
  - Native `EyeDropper` + Median Cut image palette extractor (`CSS vars`, `Tailwind v4/v3`, `JSON`, `Figma`).
  - **22 responsive device presets** (default Desktop **`1920×1080`**), synced scroll/click/input, per-frame camera/rotate/inspect/measure, **Capture All ZIP**, and multi-frame Figma export.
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

- **Smart full-page slicing:** Tall screenshots (`height > 1.45 × width`) automatically slice on flat horizontal background gutters (~`2200px` desktop, ~`950px` mobile) so text and cards aren't cut mid-line, then stack inside one full-height `VERTICAL` Auto Layout frame.
- **Built for reliability & speed:** Fast low-thinking mode (`MINIMAL` / `LOW`), hard `65s` per-band timeout with **`Stop`** cancellation, automatic retry + fallback (`gemini-3.5-flash-lite → gemini-3.1-flash-lite → gemini-3.8-flash`) on `503`/`429`/`404`, **`safeParseVisionJson()`** auto-repair for malformed/truncated JSON, and graceful per-band image fallback so one hiccup never discards the whole page.
- **Clean Figma output:** `HUG` vertical Auto Layout sizing prevents overlapping sections, short single-line labels keep `WIDTH_AND_HEIGHT` sizing (no mid-word wraps), and strict enum/RGB/crop validation keeps every Figma Plugin API call error-free.
- **Large images (> 4000 px) & ZIPs:** Automatically slices oversized images into lossless `≤ 4000 px` tiles and prefers `.pixellens.json` native Auto Layout payloads inside `.zip` archives.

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
| **1-Click Chrome → Figma Push/Pull** | Open any tab (including auth-gated apps), press `F → ⋯ → Push to Figma Plugin`, then click **Pull** in the Figma Plugin (`POST /push` → `GET /pull`, expires after 5 min). |
| **Direct URL / Localhost Import** | Open the plugin's **URL / Local** tab, enter any `http://localhost:PORT` or `https://` URL, choose **`Desktop (1920×1080)`**, `Tablet (820×1180)`, or `Mobile (390×844)`, and click **Import URL** (`POST /capture`). |
| **Health Check** | `GET /health` reports bridge status, headless Chrome/Edge availability, and whether a pushed payload is queued. |

**How URL capture works:** Launches your installed Chrome/Edge headless, waits for `document.readyState === 'complete'` and `document.fonts.ready`, injects `extension/utils.js` + `extension/figma-engine.js`, captures native Auto Layout JSON (`pixellens-figma`), and builds editable frames in Figma.

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="assets/figma-progress-hud.png" alt="Live 1-100% Capture Progress HUD on apple.com" />
      <br /><sub><b>Live 1–100% capture HUD (<code>apple.com</code>)</b> — real-time ring, stage &amp; bar</sub>
    </td>
    <td align="center" width="50%">
      <img src="assets/figma-done-tray.png" alt="Success Check Pill and Captures Tray with apple.com and shikshagraha.org" />
      <br /><sub><b>Zero-overlap tray (<code>apple.com</code> &amp; <code>shikshagraha.org</code>)</b> — green check toast + Copy all (2)</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="assets/sidepanel-designmd.png" alt="Inspector card and Side Panel on live stripe.com showing WCAG 6.19:1 AA contrast, Box Model, 100% Match Tailwind export, and Get DESIGN.md CTA" width="92%" />
      <br /><sub><b>Inspector &amp; Side Panel (<code>stripe.com</code>)</b> — live element card (<code>6.19:1 AA</code>), box model, <b>100% Match</b> Tailwind export &amp; <b>GET DESIGN.MD</b></sub>
    </td>
  </tr>
</table>

---

## Quick Start

### 1. Chrome Extension (Required)
1. Clone this repository:
   ```bash
   git clone https://github.com/<your-username>/pixellens.git
   ```
2. Open Chrome (or Edge, Brave, Arc, Vivaldi) and go to `chrome://extensions`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the **`extension/`** folder.
5. Pin **PixelLens** and press **`Alt+R`** (or click the icon) on any webpage.

### 2. Companion Figma Plugin (Optional — Native Auto Layout & ZIP/Image Import)
1. Open **Figma Desktop**.
2. Go to **Plugins → Development → Import plugin from manifest…**.
3. Select **`figma-plugin/manifest.json`**.
4. In Chrome, press **`F`** → **`⋯`** → **Copy Auto-Layout JSON** (or **Download `.pixellens.json`**) → paste/drop into the plugin and click **Import to Figma**.

### 3. Local Bridge (Optional — 1-Click Push/Pull & Localhost Capture)
```bash
node bridge/server.js
```
Runs strictly on **`http://localhost:4789`** (bound to `127.0.0.1`) with zero npm dependencies. Click **`⋯ → Push to Figma Plugin`** in Chrome and **Pull** in Figma, or enter any `http://localhost:PORT` or `https://` URL inside the plugin's **URL / Local** tab. *(Requires Node 22+ for headless URL capture; see [Local Bridge](#local-bridge-bridgeserverjs) above.)*

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Alt+R` | Toggle PixelLens on the active tab |
| `1` | Element Inspector |
| `Space` | Pin hovered element card (`Esc` removes) |
| `↑` / `↓` | Move to parent / child element |
| `M` | Distance Measurement & Rulers |
| `G` / `Shift+G` | Toggle Layout Grid / Grid Settings |
| `C` / `Shift+C` | Eyedropper / Colors from Image |
| `F` / `Shift+F` | Open Figma Bar / Quick Copy full page |
| `R` | Responsive Mode (22 presets) |
| `O` | Toggle Side Panel (`Get DESIGN.md`) |
| `P` | Pause / Resume inspection |
| `H` | Hide / Show dock |
| `Esc` | Close active popover, modal, or PixelLens |

---

## Project Structure

```text
.
├── extension/        # Chrome Extension (Manifest V3, zero dependencies)
│   ├── icons/        # 16/32/48/128px PNG icons & favicon
│   ├── background.js # Service worker (injection, DNR, CORS proxy, tab capture)
│   ├── content.js    # Floating dock, overlays, Figma bar, HUD, Side Panel, Responsive
│   ├── content.css   # Scoped #pl-* dark glass styling
│   ├── figma-engine.js
│   ├── kiwi-writer.js
│   ├── export-engine.js
│   ├── design-md-engine.js
│   ├── utils.js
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
│   ├── server.js     # /health, /push, /pull, and headless CDP /capture endpoints
│   └── README.md
├── tests/            # Self-test fixture & headless smoke runners
├── assets/           # README screenshots & animated demo GIF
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
- Keep new UI strictly scoped under `#pl-*` / `.pl-*` selectors and zero-dependency inside `extension/` and `bridge/`.

## License

Released under the [MIT License](LICENSE).#   P i x e l L e n s  
 