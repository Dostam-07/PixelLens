# Changelog

## Unreleased — Release 3 (current source)

- **Works on every site (Shadow DOM isolation):** the whole PixelLens UI now renders inside a closed-off Shadow DOM host (`#pl-root`) with its stylesheet adopted through a constructable stylesheet, so site CSS (global `button`/`div`/`[role]` rules and pseudo-elements such as groq.com's full-size `button::after`) can no longer tint, cover or break the dock, panels or modals. Dynamic page effects (Element Outlines, Side Panel padding, scrollbar hiding) now use constructable stylesheets too, so strict `Content-Security-Policy` pages cannot block them. `extension/content-css.js` bundles `content.css` for the shadow root — regenerate it with `node scripts/sync-css.js` after editing CSS.
- **Local MCP server (`bridge/mcp.js`) and `/agent/context` bridge API:** extension can push live page context (design tokens/DESIGN.md/exports, accessibility report, CSS variables/breakpoints, selected element, site capture, live edits, visual diff summary) to the local bridge; MCP clients get tools for health, context, accessibility, design system formats, QA summary, URL capture and Figma pull.
- **Send to Agent (MCP):** added in ⋯ menu, Page → Overview, Site Capture results, and QA Report.
- **Visual Diff:** **Tools bar**, `⋯` menu, and Overview entry; right-side sheet with reference image upload, overlay/difference/exclusion blend, opacity, scale, offsets, visibility toggle, local pixel diff capture, diff PNG download, and open-in-annotator.
- **Live Edit:** **Tools bar**, `⋯` menu, and Overview entry; temporary on-page editor sheet with element selection, text editing, color/typography/spacing/radius/size/move/opacity controls, undo/redo, per-change revert, reset element/page, copy CSS diff, copy Tailwind, and copy AI prompt. Edits stay on the page until Restore page or refresh/navigation, even after closing Live Edit or closing PixelLens.
- **Unified QA Report:** **Tools bar**, `⋯` menu, and Overview entry; combined Markdown/HTML/JSON report covering accessibility, CSS/breakpoints, overflow, visual diff, live edits, selected element and site capture; copy, download, or send to agent.
- **Figma System JSON import:** Site Capture exports `*.pixellens-system.json`; the Figma plugin imports it into a new Design System page with Variables, Paint Styles, Text Styles, color swatches, typography samples and component variants.
- **Tests:** extended browser self-test suite and added `tests/run-mcp-check.js` for the bridge + MCP stdio server.
- **Shared UI design system:** the extension dock / side panel / sheets (`extension/content.css`), the Figma plugin window (`figma-plugin/ui.html`) and the bridge dashboard (`bridge/dashboard.html`) now use the same dark slate-navy tokens (`#0b1222` / `#0f172a` / `#1b2336` / `#334155`), IBM Plex Sans + JetBrains Mono stacks, brand-violet primary actions (`#7c3aed`, lavender dock CTA) and green / amber / red reserved for status. The plugin gained tab/tabpanel ARIA wiring and the bridge dashboard highlights the section in view.

## Release 2 — v1.1.0

Release package: `releases/PixelLens-v1.1.0.zip`. Includes everything from Release 1 plus the accessibility audit, CSS/breakpoints panel, responsive overflow checks, screenshot annotator, expanded exports, multi-page site capture and unified right-side sheets.

- **Uniform UI:** Side Panel, `DESIGN.md`/Exports, Help, Image Palette, Font Details, Asset Preview, Live Export Preview, Screenshot Annotator, and Site Capture now share one right-side sheet pattern with consistent animation, backdrop close, and Esc handling.
- **Accessibility Audit (`Page → A11y`):** score card, contrast, alt text, heading hierarchy, form labels, control names, touch targets, landmarks/ARIA basics, tab-order overlay, color-vision simulation, and Markdown/JSON/HTML report export.
- **Screenshot Annotator & Redaction:** rectangle, ellipse, arrow, line, pencil, highlighter, text, step numbers, redact/blur/pixelate, layers, undo/redo, zoom, Copy PNG / Download PNG.
- **Expanded Exports:** `AGENTS.md`, AI Build Prompt, W3C DTCG JSON, CSS variables, Tailwind v4 `@theme` (OKLCH), Tailwind v3 config, SCSS, TypeScript tokens, shadcn/ui theme.
- **CSS variables, rules & breakpoints (`Page → CSS`):** stylesheet overview, breakpoint chips, Base/Light/Dark CSS custom properties with search/copy, matched rules for selected element, current viewport overflow summary.
- **Responsive overflow checks:** breakpoint quick-add chips, per-device overflow badges with offending selectors, overflow summary, Recheck overflow button.
- **Multi-page Site Capture:** same-origin page scanning in a hidden frame, link/sitemap/extra URL discovery, merged design tokens/model, unified DESIGN.md, AGENTS.md, JSON/CSV reports, and All Design ZIP export.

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
