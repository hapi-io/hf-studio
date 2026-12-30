# HF Capture (Manifest V3 Browser Extension)

![HF Studio logo](./assets/icon-48.png)

**HF Capture** (`v1.0.0`) captures the active desktop Chrome or Chromium tab into a versioned **HF Studio Capture Package** (`.hf-capture.json`, schema `hf-frame-capture-package` `1.0.0`) for deterministic, zero-AI reconstruction inside **HF Frame**. Its visual logo uses the official **HF Studio** emblem (`assets/icon-16.png`, `icon-32.png`, `icon-48.png`, `icon-128.png`).

Using browser-side capture removes the requirement for server-side headless Chromium inside HF Studio.

## Manual Installation (Developer Mode)

1. Open Chrome or Chromium and navigate to `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select the `extensions/hf-capture` folder from this repository.
5. Pin **HF Capture** to your toolbar for quick access.

## Usage Workflow

1. Open the page you want to import in your desktop browser.
2. Click the **HF Capture** toolbar icon.
3. Review the active tab URL and any sensitive-page warnings.
4. *(Optional)* Enter your HF Studio server URL and click **Check** to verify compatibility (`GET /api/web-to-frame/compatibility`).
5. Click **Capture Active Page**. (Capture never runs automatically.)
6. Review node, image, iframe placeholder counts, package size, diagnostics, and SHA-256 digest.
7. Click **Download `.hf-capture.json`**, then open **HF Frame → Web to Frame** (Demo or authenticated workspace) and choose **Import Capture Package**.
   - Direct extension upload requires a matching same-origin CSRF session on HF Studio; downloading `.hf-capture.json` works seamlessly for both Demo and authenticated workspaces without weakening server CSRF protection.
   - If a direct upload fails or times out, click **Retry Upload** to resend the retained in-memory package without re-capturing.

## Permissions & Privacy

| Permission | Purpose |
| --- | --- |
| `activeTab` | Inspect the active tab only after you click the extension icon |
| `scripting` | Inject `content/captureExtractor.js` strictly when you click **Capture Active Page** |
| `storage` | Remember your configured HF Studio server URL locally |

**Not requested / never collected:** No `<all_urls>`, no `cookies`, no `tabs`, no `webRequest`, no background capture, no passwords, no form input values, no `localStorage`/`sessionStorage`, and no unrelated browser tabs.

## Known Limitations

- Cross-origin images without CORS headers are logged in `diagnostics` rather than embedded.
- `<iframe>`, `<video>`, `<audio>`, `<canvas>`, `<object>`, and `<embed>` elements are captured as safe static placeholders.
- Protected browser pages (`chrome://`, `file://`, extension pages) cannot be scripted.
- Resource limits enforced by both the extension and server validator: max `600` DOM nodes, max depth `24`, max `40` images (`2 MiB` each), max `16` fonts (`2 MiB` each), max `12 MiB` combined binary payload, max `15 MiB` package JSON.
