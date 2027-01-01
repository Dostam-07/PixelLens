# PixelLens Local Bridge (`127.0.0.1:4789`)

Optional zero-dependency, loopback-only Node.js server enabling two workflows:
1. **1-Click Chrome → Figma Push:** Open the PixelLens dock in Chrome (`Alt+R`), choose **`⋯ → Push to Figma Plugin`**, then click **Pull** inside the Figma Plugin.
2. **Direct URL / Localhost Capture:** Enter any `http://localhost:PORT` or `https://...` URL inside the Figma Plugin's **URL / Local** tab (defaults to `1920×1080`, uses your installed Chrome/Edge/Brave binary in headless mode).

## Start
```bash
node bridge/server.js
```

Open **http://127.0.0.1:4789/** in a browser for the local Bridge dashboard: live status, queued Figma payload, latest Agent Context summary, MCP tools and endpoint reference.

## MCP Server (AI agents)
Exposes the local bridge to MCP clients (Claude Code, Cursor, Windsurf, Cline, Continue) over stdio with zero npm dependencies:

```bash
node bridge/mcp.js
```

Typical MCP config entry:

```json
{
  "mcpServers": {
    "pixel-lens": {
      "command": "node",
      "args": ["C:/path/to/PixelLens/bridge/mcp.js"]
    }
  }
}
```

Workflow:
1. Start `node bridge/server.js`.
2. Open PixelLens in Chrome and click **⋯ → Send context to Agent (MCP)** (or **Page → Overview → Send to Agent**).
3. Your MCP client can call:
   - `pixel_lens_health`
   - `pixel_lens_get_context` (`section`: `all`, `page`, `selection`, `design`, `accessibility`, `css`, `siteCapture`)
   - `pixel_lens_get_accessibility`
   - `pixel_lens_get_design_system` (`format`: `markdown`, `tokens`, `agents`, `prompt`, `css`, `tailwind4`, `tailwind3`, `scss`, `ts`, `shadcn`, `dtcg`)
   - `pixel_lens_get_qa_summary`
   - `pixel_lens_capture_url`
   - `pixel_lens_pull_figma`

Pushed agent context expires after 15 minutes. Use `PIXELLENS_PORT` to change the bridge port (default `4789`).

## Security
- Binds strictly to **`127.0.0.1`** (never exposed on LAN or internet).
- MCP server reads only from the local bridge and never uploads context to an external server.
- Rejects `file://`, `chrome://`, and non-HTTP(S) URLs.
- In-memory payloads auto-expire after 5 minutes.
- Zero telemetry, zero external calls.
