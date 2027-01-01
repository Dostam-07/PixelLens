# Changelog

## Release 1 — v1.0.0

First downloadable PixelLens release. The release archive (`releases/PixelLens-v1.0.0.zip`) contains the Chrome extension, the companion Figma plugin, the optional local bridge, and the docs.

### Highlights
- **Draggable dark-glass dock** with 6-dot grip, live viewport chip, Tailwind breakpoint presets, single-row Tools bar, and contextual Measure sub-strip.
- **CSS Color 4 accuracy**: `lab()`, `oklch()`, `oklab()`, `lch()`, `color(display-p3 …)`, `color-mix()`, `hsl()`, `rgb()`, and hex, plus opacity-aware WCAG 2.1 contrast.
- **Figma-style Measure mode** (`M`): hover spacing, `REF` lock, `px` / `rem` / `%` units, neighbours, draggable vertical/horizontal guides, edge snap, and drag rulers.
- **Element inspector** (`1`): hollow box-model rings, effective `Bg`, font-source badges, missing font fallback, pinned cards (`Space`), and color-coded outlines (`Shift+O`).
- **Copy to Figma**: editable layered SVG / Auto Layout capture, right-click page and element capture, multi-capture tray, and native kiwi clipboard support.
- **Page tools**: Side Panel (`O`), 5-format code export (`Tailwind`, `HTML`, `React`, `Vue`, `Elementor`) with 60/40 match score, `DESIGN.md` + consolidated ZIP download, 22 responsive presets, layout grids, colors, fonts, media, animations, and off-grid audit.
- **Companion Figma plugin**: import captures, SVGs, ZIP bundles, and screenshots into native Auto Layout frames (offline XY-cut or optional Gemini / OpenAI / Ollama vision).
- **Optional local bridge**: zero-dependency loopback server on `127.0.0.1:4789` for 1-click Chrome → Figma push/pull and direct URL/localhost capture.

### Notes
- Chrome extension: unzip the release archive, open `chrome://extensions`, enable Developer mode, and choose **Load unpacked** → `extension/`.
- Figma plugin: **Plugins → Development → Import plugin from manifest…** → `figma-plugin/manifest.json`.
- Local bridge requires Node 22+.
