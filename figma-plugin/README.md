# PixelLens Auto-Layout Importer (Figma Plugin)

Companion Figma Plugin built strictly on the official Figma Plugin API. Converts PixelLens captures, ZIP bundles, SVGs, and images into editable native **Figma Auto Layout** frames (`HORIZONTAL`, `VERTICAL`, `WRAP`), editable text, vector SVGs, gradients, shadows, blurs, independent corner radii/borders, and embedded images.

## Install in Figma Desktop
*Release package:* download `releases/PixelLens-v1.1.0.zip` and unzip it first; the plugin lives in `figma-plugin/`.

1. Open **Figma Desktop**.
2. Go to **Plugins → Development → Import plugin from manifest…**.
3. Select `figma-plugin/manifest.json`.

## Tabs & Workflows
- **Import:** Paste `.pixellens.json`, `.pixellens-system.json` or `<svg>`, or drag & drop `.zip`, `.pixellens.json`, `.pixellens-system.json`, `.svg`, `.png`, or `.jpg` files. Supports offline ZIP extraction, lossless auto-tiling for images > `4000px`, and **Pull** from the optional local bridge.
- **Design System import:** A `*.pixellens-system.json` from PixelLens Site Capture creates a new **Design System** page with Variables (colors, spacing, radii), Paint Styles, Text Styles, color swatches, typography samples, and component variants.
- **Image → AL:** Convert screenshots or UI images into editable Auto Layout frames offline via recursive XY-cut (or optionally with your own Ollama / Gemini / OpenAI API key).
- **URL / Local:** Capture `http://localhost:PORT` or public URLs directly into Figma (default `1920×1080`) using the optional local bridge (`node bridge/server.js`).

## Usage
1. Open the PixelLens capture dock in Chrome (`Alt+R`).
2. Open **`⋯`** and choose **Copy Auto-Layout JSON**, **Download `.pixellens.json`**, or **Push to Figma Plugin**.
3. Paste/load into this plugin inside Figma and click **Import to Figma**.
