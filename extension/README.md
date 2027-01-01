# PixelLens — Chrome Extension (Manifest V3)

Zero-dependency, open-source, privacy-first Chrome extension for inspecting CSS, measuring spacing, previewing responsive screens, exporting code & `DESIGN.md`, and copying live web pages into Figma.

## Install (Developer Mode)
*Release package:* download `releases/PixelLens-v1.1.0.zip`, unzip it, and select the extracted `extension/` folder below.

1. Open Chrome (or Edge, Brave, Arc, Vivaldi) and visit `chrome://extensions`.
2. Turn **Developer mode** ON (top right).
3. Click **Load unpacked**.
4. Select this `extension/` folder.
5. Pin **PixelLens** and press **`Alt+R`** (or click the extension icon) on any webpage.

## Files
- `manifest.json` — MV3 manifest (`activeTab`, `scripting`, `declarativeNetRequestWithHostAccess`, `storage`, `downloads`, `offscreen`, optional `http/https` host access)
- `background.js` — Service worker for lazy script injection, tab-scoped DNR rules, CORS fetches, offscreen saves, and tab capture
- `content.js` / `content.css` — Capture dock with inline progress, overlays, Side Panel, Responsive Mode, and modals; the whole UI lives in a Shadow DOM host (`#pl-root`) so page CSS cannot leak into it
- `content-css.js` — Generated copy of `content.css` adopted into the Shadow DOM (run `node scripts/sync-css.js` after editing the CSS)
- `figma-engine.js` — Layered SVG & Auto-Layout JSON exporter (stacking-context order, Shadow DOM, `display: contents`, live iframe/WebGL map capture, AOS/scroll-reveal freeze, font weight clamping, `<input>`/`<textarea>`/`<select>` values)
- `kiwi-writer.js` — Optional native Figma clipboard encoder (opt-in via `⋯ → Native Auto Layout…`, uses a locally stored user-supplied schema)
- `export-engine.js` — 5-format code exporter (`Tailwind`, `HTML`, `React`, `Vue`, `Elementor`) with live preview and 60/40 match score
- `design-md-engine.js` — `DESIGN.md`, `SKILL.md`, tokens ZIP, and consolidated All-Design ZIP generator
- `utils.js` — Colors, WCAG 2.1 contrast, Median Cut palette extraction, CRC32 STORE ZIP writer, Shadow DOM helpers
- `save.html` / `save.js` — Offscreen document saver for large exports
- `permissions.html` / `permissions.js` — Optional cross-origin host-permission prompt
- `google-fonts.json` — Public Google Fonts catalog (1,961 families)
- `icons/` & `favicon.ico` — Extension icon and favicon
