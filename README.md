<div align="center">

<img src="extension/icons/icon128.png" width="96" height="96" alt="PixelLens Logo" />

# PixelLens

**Inspect any website. Measure spacing like Figma. Audit colors & off-grid layouts. Export code & `DESIGN.md`. Copy live pages, screenshots, or localhost apps straight into Figma Auto Layout.**

Open-source, zero-dependency, zero-telemetry Chrome Extension (MV3) + companion Figma Plugin (with Image → Auto Layout) + optional local bridge.

[![Release 1](https://img.shields.io/badge/Release-1%20%C2%B7%20v1.0.0-8B5CF6)](https://github.com/Dostam-07/PixelLens/raw/main/releases/PixelLens-v1.0.0.zip)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-34A853?logo=googlechrome&logoColor=white)](extension/manifest.json)
[![Figma Plugin API](https://img.shields.io/badge/Figma-Plugin%20API-F24E1E?logo=figma&logoColor=white)](figma-plugin/manifest.json)
[![Zero Telemetry](https://img.shields.io/badge/Telemetry-0%20Bytes-10B981)](#privacy--security)
[![No Paywall](https://img.shields.io/badge/Price-100%25%20Free-8B5CF6)](#license)

<br />

<img src="assets/hero-banner.png" alt="PixelLens v1.0.0 draggable dark-glass dock and Measure sub-strip on the Acme UI demo page" width="100%" />

</div>

---

## Download — Release 1 (v1.0.0)

**Download the ready-to-install package:** [`PixelLens-v1.0.0.zip`](https://github.com/Dostam-07/PixelLens/raw/main/releases/PixelLens-v1.0.0.zip) *(SHA-256 in [`releases/SHA256SUMS.txt`](releases/SHA256SUMS.txt))*

The ZIP contains the Chrome extension (`extension/`), companion Figma plugin (`figma-plugin/`), optional local bridge (`bridge/`), README, LICENSE and CHANGELOG.

1. Download and unzip the package.
2. Open `chrome://extensions` in Chrome, Edge, Brave, Arc or Vivaldi, enable **Developer mode**, click **Load unpacked**, and select the **`extension/`** folder.
3. Pin **PixelLens** and press **`Alt+R`** (or click the icon) on any webpage.
4. *(Optional)* In Figma Desktop, choose **Plugins → Development → Import plugin from manifest…** and select **`figma-plugin/manifest.json`**.
5. *(Optional)* Run `node bridge/server.js` from the unzipped folder for the local bridge (requires Node 22+).

---

## Release 1 Dock & Measure Strip

Precision OLED dark-glass dock with zero overflow, tactile control hierarchy, a 6-dot **drag grip** (double-click to reset, auto-flips popovers and sub-strips downward near the top edge), inline **live viewport chip** (`Phone` / `Tablet` / `Desktop` / Tailwind `sm`–`2xl` presets), a single-row **Tools** bar, and a contextual **Measure Sub-Strip**.

<p align="center">
  <img src="assets/dock-redesign.png" alt="PixelLens redesigned bottom dock with drag grip, Desktop selector, Select element, luminous lavender Copy page to Figma CTA, overflow button flush inside border, live viewport chip, single-row Tools bar, Measure sub-strip, and hint pill" width="76%" />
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
  <img src="assets/sidepanel-designmd.png" alt="PixelLens v1.0.0 Inspector pinned card and Side Panel on the Acme UI demo page showing 18.88:1 AAA contrast, 108x41 box model, Aa glyph tile, CSS inspector, and GET DESIGN.MD CTA" width="92%" />
  <br /><sub><b>Inspector &amp; Side Panel (Acme UI demo)</b> — pinned card (<code>18.88:1 AAA</code>), <code>Aa</code> glyph tile, visual box model, live CSS inspector &amp; <b>GET DESIGN.MD</b></sub>
</p>

---

## Quick Start

### 1. Chrome Extension (Required)
**From the release package:** download [`PixelLens-v1.0.0.zip`](https://github.com/Dostam-07/PixelLens/raw/main/releases/PixelLens-v1.0.0.zip), unzip it, then load the `extension/` folder.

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
│   ├── content.js    # Draggable dock, Measure/guides, overlays, Side Panel, Responsive Mode
│   ├── content.css   # Scoped #pl-* OLED dark glass styling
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
│   ├── server.js     # /health, /push, /pull, and headless CDP /capture endpoints
│   └── README.md
├── scripts/
│   └── build-release.js # Zero-dependency release ZIP builder
├── releases/         # Downloadable release archives + SHA-256 checksums
├── tests/            # Self-test fixture & headless smoke runners
├── assets/           # README screenshots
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
- Build a release package (reads the version from `extension/manifest.json`):
  ```bash
  node scripts/build-release.js
  ```
- Keep new UI strictly scoped under `#pl-*` / `.pl-*` selectors and zero-dependency inside `extension/` and `bridge/`.

## License

Released under the [MIT License](LICENSE).
