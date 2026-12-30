# PixelLens Local Bridge (`127.0.0.1:4789`)

Optional zero-dependency, loopback-only Node.js server enabling two workflows:
1. **1-Click Chrome → Figma Push:** Open the PixelLens dock in Chrome (`Alt+R`), choose **`⋯ → Push to Figma Plugin`**, then click **Pull** inside the Figma Plugin.
2. **Direct URL / Localhost Capture:** Enter any `http://localhost:PORT` or `https://...` URL inside the Figma Plugin's **URL / Local** tab (defaults to `1920×1080`, uses your installed Chrome/Edge/Brave binary in headless mode).

## Start
```bash
node bridge/server.js
```

## Security
- Binds strictly to **`127.0.0.1`** (never exposed on LAN or internet).
- Rejects `file://`, `chrome://`, and non-HTTP(S) URLs.
- In-memory payloads auto-expire after 5 minutes.
- Zero telemetry, zero external calls.
