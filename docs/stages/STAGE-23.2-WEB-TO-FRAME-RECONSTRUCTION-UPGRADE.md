# STAGE 23.2 — Web to Frame Reconstruction Engine, SVG Icon Fidelity & Mobile Import

- **Release:** `HF Studio v1.0.0`
- **Status:** `Implementation Complete — Pending Owner Verification`
- **Date:** `2026-12-30`
- **Scope:** Deterministic Web to Frame reconstruction engine (`packages/editor-core/src/webToFrame/`), HF Capture MV3 extension (`extensions/hf-capture/`), Import Preview modal (`apps/web/views/components/web-to-frame-modal.ejs`, `apps/web/public/js/editor/webToFrame.js`), and client-side Web Worker pipeline (`apps/web/public/js/core/computeWorker.js`, `apps/web/public/js/core/workerClient.js`).
- **Constraints Preserved:** Zero AI/LLM/Vision API dependency; zero database schema migrations; zero new npm dependencies; unchanged CSP policy and minimal MV3 extension permissions (`activeTab`, `scripting`, `storage`); backward compatible with `.hf-capture.json` `v1.0.0`; Stage 23 and Stage 23.1 status preserved unchanged as `Implementation Complete — Pending Owner Verification`.

---

## 1. Purpose & Scope

Stage 23.2 upgrades the deterministic **Web to Frame** pipeline to improve vector icon fidelity, CSS/typography reconstruction accuracy, actual-viewport Desktop and Mobile capture workflows, Import Preview usability, and client-side responsiveness without shifting authoritative validation or persistence away from the server.

All changes remain strictly deterministic and non-AI:
- No external AI, LLM, or vision services are called.
- No server-side Chromium/headless browser runtime is reintroduced.
- No database tables, columns, or migrations are added or altered.
- No runtime privileges or extension permissions are expanded.

---

## 2. SVG Vector Reconstruction & Icon Font Fidelity

### A. Root Cause of Previous Placeholder Boxes
Before Stage 23.2, captured `svgPayloads` were not consistently wired end-to-end into reconstruction, and SVG nodes whose vector markup could not be extracted fell back to opaque gray rectangles labeled `"SVG Graphic"`. This masked failed extractions as generic shapes instead of either preserving genuine vector assets or reporting an explicit unavailable state.

### B. Real Vector Extraction (Inline SVG, Sprite/`<use>`, CSS `mask-image`)
Extraction and staging now preserve real sanitized SVG vectors end-to-end:
- **Inline `<svg>` (`captureExtractor.js`):** Clones the DOM element, strips unsafe tags (`script`, `foreignObject`, `iframe`, `object`, `embed`) and `on*`/unsafe `href` attributes, inlines computed presentation attributes (`fill`, `stroke`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`, `stroke-dasharray`, `fill-opacity`, `stroke-opacity`, `fill-rule`, `clip-rule`, `opacity`, `stop-color`), resolves `currentColor` to its computed RGB value, guarantees `xmlns` and `viewBox` (falling back to `getBBox()` or element dimensions), and preserves `preserveAspectRatio` plus accessible labels (`aria-label`, `data-lucide`, `data-icon`, `title`, `<title>`, icon class, or `id`).
- **SVG Sprite & `<use>` References:** Resolves internal `#id` references inside the SVG or current document and fetches same-origin external sprite files (3-second timeout, `credentials: 'omit'`, 512 KB cap, XML check via `DOMParser`, cached in `spriteCache`). Cross-origin or unreachable sprites emit diagnostic `SVG_SPRITE_FETCH_FAILED`.
- **CSS `mask-image` / `-webkit-mask-image` Icons:** Decodes `data:image/svg+xml` URLs or fetches same-origin SVG mask assets (3-second timeout, `credentials: 'omit'`), tints them using the computed `backgroundColor` or `color`, and registers them as `kind: 'css-mask'`.
- **Content-Hash Deduplication & Staging (`packageValidator.js`, `layoutReconstructor.js`):** The extension deduplicates captured SVGs by sanitized markup (`svgKeyByMarkup`). During reconstruction, only **referenced** `svgKey`s (from `node.svgKey` or `node.maskIcon.svgKey`) are staged and deduplicated by SHA-256 content hash (`assetByHash`), recording `svgAssetsStaged` and `svgAssetsDeduplicated` metrics. Inline SVGs have a dedicated payload ceiling (`MAX_SVG_PAYLOADS: 240`, `MAX_SINGLE_SVG_BYTES: 256 KiB`) separate from the raster asset cap (`MAX_ASSETS: 80`), all bounded within `MAX_TOTAL_BINARY_BYTES: 12 MiB`.
- **Native HF Frame Representation:** Successfully staged SVGs become native `RECTANGLE` nodes with `IMAGE` fills (`image/svg+xml`, `scaleMode: 'FIT'`), `metadata.sourceTag: 'svg' | 'svg-mask' | 'svg-img'`, and `metadata.svg.extractionStatus: 'vector-svg'`.

### C. Honest `Unavailable SVG · …` Fallback
When an SVG cannot be extracted or fetched (for example, blocked cross-origin sprite or missing payload), the engine no longer emits a solid gray `"SVG Graphic"` box. Instead, it creates a hollow dashed placeholder (`RECTANGLE`, `fills: []`, stroke `#94A3B8`, width `1`, opacity `0.75`, `align: 'INSIDE'`, `dashPattern: [3, 2]`), named `Unavailable SVG · <label>` (truncated to 80 characters), tagged with `metadata.sourceTag: 'svg-missing'` and `metadata.svg.extractionStatus: 'unavailable'`, and records diagnostic `SVG_EXTRACTION_FAILED`.

### D. Icon Font Reconstruction & Glyph Metadata
Pseudo-element icon glyphs (`::before` / `::after`) matching `ICON_FONT_RE` (covering Font Awesome, Bootstrap Icons, Material Icons/Symbols, Ionicons, IcoMoon, Dashicons, Glyphicon, Lucide, Feather, Remixicon, Tabler Icons, Phosphor, Heroicon, Octicon, and Codicon) or Private Use Area Unicode code points (`U+E000..U+F8FF`, `U+F0000..U+FFFFD`) are reconstructed as native `TEXT` nodes containing the glyph character. Each node stores `metadata.sourceTag: 'icon-font'` and `metadata.iconFont` (`family`, `codePoint`, `pseudo`, `extractionStatus`). If the underlying font asset is unavailable, the engine records diagnostic `ICON_FONT_UNAVAILABLE`.

---

## 3. CSS Fidelity, Borders & Typography

### A. Modern CSS Color, Gradient, Background, Transform & Stroke Support
Implemented in `packages/editor-core/src/webToFrame/colorAndStyle.js` and consumed by `layoutReconstructor.js`:
- **`oklch()` and `oklab()` Colors:** Parsed and converted to sRGB hex + opacity via `oklabToSrgb255` alongside existing hex, `rgb`/`rgba`, `hsl`/`hsla`, and `color(srgb ...)` support.
- **`radial-gradient(...)` Fills:** Parsed via `parseCssRadialGradients` into native `GRADIENT_RADIAL` fills (supporting `circle`, `ellipse`, `closest-side`, `farthest-side`, `farthest-corner`, and `at <x> <y>` positions). Unsupported gradient forms (`conic-gradient`, `repeating-radial-gradient`, `repeating-conic-gradient`) record `UNSUPPORTED_GRADIENT` / `GRADIENT_APPROXIMATED` diagnostics rather than failing silently.
- **`background-repeat`:** `repeat`, `repeat-x`, and `repeat-y` map `IMAGE` fill `scaleMode` to `'TILE'`.
- **2D Rotation (`transform`):** `parseCssTransform2D` extracts rotation angles from `matrix(a, b, c, d, tx, ty)` (`atan2(b, a)`) and `rotate(...)` (`deg`, `rad`, `grad`, `turn`) into node `rotation` degrees (ignoring values below `0.05°`).
- **Stroke `dashPattern`:** `parseCssBorderStyleDashPattern` translates `dashed` to `[max(4, w*3), max(3, w*2)]` and `dotted` to `[w, max(2, w*1.6)]`.
- **Non-Uniform `cornerRadii`:** `parseCssUniformBorderRadius` computes an averaged `cornerRadius` for the current node schema while preserving exact per-corner values (`{ tl, tr, br, bl }`) in `metadata.cornerRadii` whenever corners differ (`max - min > 1` and `avg > 0`).

### B. Single-Side Borders & Vertical Border Alignment Fix
`extractBorderSides` distinguishes uniform 4-sided borders (applied directly as the node stroke) from partial or single-side borders. Partial/single-side borders are emitted via `emitEdgeBorderLines` as crisp native `LINE` nodes (`align: 'CENTER'`, `metadata: { sourceTag: 'border-side', borderSide: s.side }`).

During the final audit, vertical border (`left` / `right`) coordinates were aligned with the Canvas renderer's stroke center line:
- **`left`:** `lx = bx + s.width / 2`, `ly = by`, `lw = 0`, `lh = Math.max(1, bh)`, `rotation = 0`.
- **`right`:** `lx = bx + bw - s.width / 2`, `ly = by`, `lw = 0`, `lh = Math.max(1, bh)`, `rotation = 0`.
- **`top`:** `lx = bx`, `ly = by + s.width / 2`, `lw = Math.max(1, bw)`, `lh = 0`, `rotation = 0`.
- **`bottom`:** `lx = bx`, `ly = by + bh - s.width / 2`, `lw = Math.max(1, bw)`, `lh = 0`, `rotation = 0`.

### C. Custom Font Extraction & Embedding (`WOFF2`, `WOFF`, `TTF`, `OTF`)
`captureExtractor.js` collects loaded `document.fonts` families, font stylesheet URLs, and accessible `@font-face` rules before layout measurement and extraction:
- Ranks font formats by preference: `woff2` (4) > `woff` (3) > `truetype`/`opentype`/`ttf`/`otf` (2).
- Fetches same-origin or CORS-accessible font binaries (`credentials: 'omit'`, 5-second timeout) and verifies magic bytes (`wOF2`, `wOFF`, `OTTO`, TTF `00 01 00 00` / `true`).
- Enforces `MAX_FONTS: 16`, `MAX_SINGLE_FONT_BYTES: 2 MiB`, and `MAX_TOTAL_BINARY_BYTES: 12 MiB`.
- Retains metadata for blocked cross-origin fonts so missing-font diagnostics and editing locks remain honest.

---

## 4. Desktop & Mobile Capture + Responsive Comparison

### A. Capture Mode & Actual Viewport Metadata
The **HF Capture** popup (`extensions/hf-capture/popup/popup.html`, `popup.js`) introduces a **Capture Mode** radio selector (`Desktop` / `Mobile`) alongside an actual viewport readout (`width×height @ dpr DPR`).
- Auto-selects `Mobile` if `innerWidth <= 640`, and shows a hint/warning if `Mobile` mode is chosen while the browser viewport is wider than `640px`.
- Records `captureMode`, `scrollX`, `scrollY`, `documentWidth`, `deviceScaleFactor`, and `responsiveMeta` (`hasViewportMeta`, `detectedBreakpoints`, `orientation`, and `emulatedByExtension: false`).
- Explicitly documents that HF Capture reads **actual browser viewport dimensions** and performs **no device emulation**; users resize the window or use browser DevTools Device Mode before capturing a Mobile viewport.

### B. Breakpoint Detection
`captureExtractor.js` evaluates `window.matchMedia('(min-width: <bp>px)')` across `[360, 390, 430, 640, 768, 1024, 1280, 1440, 1920]` and stores up to the 4 highest matching thresholds (`detectedBreakpoints.slice(-4)`).

### C. Combined Desktop + Mobile Capture Slots
- The popup tracks separate `Desktop` and `Mobile` capture slots (`capturedState.desktop` / `capturedState.mobile`), automatically resetting them when `sourceUrl` changes.
- When both slots are populated, `assets`, `fonts`, `iframePlaceholders`, and `diagnostics` are merged by key into a single `.hf-capture.json` download (`<host>.hf-capture.json`), while single-viewport captures download as `<host>-desktop.hf-capture.json` or `<host>-mobile.hf-capture.json`.
- `analyzeResponsiveComparison` computes structural differences between Desktop and Mobile captures (`HEIGHT_EXPANSION`, `VISIBILITY_SHIFT`, `FLEX_REFLOW`, `GRID_REFLOW`, `NAV_SHIFT`, `TYPOGRAPHY_SHIFT`, `BREAKPOINTS_DETECTED`) and always includes a `LIMITATION_NOTE` stating that HF Frame stores Desktop and Mobile as **separate pages** within a single document rather than native runtime media-query breakpoints.

---

## 5. Import Preview Redesign

`apps/web/views/components/web-to-frame-modal.ejs` and `apps/web/public/js/editor/webToFrame.js` were streamlined to dedicate full visual focus to the reconstructed canvas:
- **Removed:** `Side-by-Side`, `Native Frame`, `Reference` compare-mode switches, the `Reference Capture` pane (`data-wtf-compare-mode`, `data-wtf-ref-img`, `wtf-pane-reference`), and their unused handlers/styles.
- **Full-Focus Preview Pane:** Displays **Reconstructed HF Frame** directly with live canvas rendering and inline zoom controls (`−`, `Fit`, `100%`, `+`; custom zoom clamped between `0.2` and `2.0` in `0.15` steps).
- **Add Viewport:** Adds an `Add Viewport (.hf-capture.json)` merge control inside the preview toolbar allowing users to combine a second viewport file after opening the first capture (recomputing the canonical SHA-256 `payloadSha256` digest after merge).
- **Retained Controls & Panels:**
  - Viewport selector: `Desktop` / `Mobile`.
  - Extraction statistics strip: `Nodes`, `SVGs`, `Fonts`, `Assets`, `Text`, `Images`.
  - Right sidebar tabs: `Layers` (up to 300 preview rows), `Diagnostics` (grouped into `Fonts`, `Layout`, `Effects`, `Motion`, `Embedded Content`, `Assets`, `Capture`, `Validation`, `General` across 4 categories), and `Responsive`.
  - Footer controls: `Document Title`, `Cancel`, `Insert into Current Page`, and `Create New HF Frame Document` (hidden/unavailable in Demo session-only mode).

---

## 6. Client-Side Web Worker Architecture & Responsibility Split

### A. Pipeline Separation
| Layer | Responsibilities |
| --- | --- |
| **Client (Web Worker: `/static/js/core/computeWorker.js`)** | Handles `PROCESS_CAPTURE_PACKAGE` off the main thread (zero DOM access): package validation, referenced asset/SVG/font staging and SHA-256 deduplication, deterministic document snapshot reconstruction, and responsive comparison generation. |
| **Client (Main Thread: `webToFrame.js`, `workerClient.js`)** | File selection, merging optional second viewport, progress UI & cancellation, live `CanvasEngine` preview rendering, zoom controls, sidebar tabs, and resource cleanup. |
| **Server (`captureAdapter.js`, `webToFrameController.js`, `importService.js`)** | Authentication/Demo guards, CSRF/Origin checks, rate limiting, authoritative re-validation (`requireIntegrityHash: true`) on the **original raw package** sent at confirm time, document ownership enforcement, and atomic database persistence. |

### B. Cancellation, Resource Cleanup & Fallback
- **Cancellation:** Clicking **Cancel** during processing calls `abortActiveWorker()`, which terminates the active Worker immediately and resets modal state. Requests also enforce a 30-second timeout.
- **Cleanup:** Closing or discarding the preview invokes `releasePreviewResources()` to destroy the preview canvas engine and invalidate cached image resources; temporary object URLs created for ZIP downloads are revoked after 1 second.
- **Main-Thread Fallback:** If `Worker` is unavailable or fails to initialize, `webToFrame.js` automatically falls back to `runMainThreadFallback()` so import preview remains functional.

---

## 7. Security, Limits & Backward Compatibility

### A. Security Posture
- **Extension Permissions:** Strictly unchanged — `["activeTab", "scripting", "storage"]`, with no `host_permissions`, no `<all_urls>`, and no cookie/credential collection.
- **SVG Sanitization:** Unsafe elements (`script`, `foreignObject`, `iframe`, `object`, `embed`), `on*` event attributes, and unsafe URLs are stripped before embedding.
- **DOM Safety & CSP:** `webToFrame.js` avoids `innerHTML`; existing strict Content Security Policy headers remain intact.
- **Authoritative Server Verification:** Client-side Web Worker processing is strictly for preview responsiveness; final `POST /api/web-to-frame/package` + `POST /api/web-to-frame/confirm` writes always re-validate the raw payload server-side with `requireIntegrityHash: true`.

### B. Current Capture Package Limits (`CAPTURE_PACKAGE_LIMITS` & `HF_CAPTURE_LIMITS`)
- `MAX_DOM_NODES`: **1,200** per viewport
- `MAX_DOM_DEPTH`: **30**
- `MAX_VIEWPORTS`: **2** (`desktop`, `mobile`)
- `MAX_ASSETS`: **80** raster/embedded image assets (`MAX_SINGLE_ASSET_BYTES`: **2 MiB**)
- `MAX_SVG_PAYLOADS`: **240** (`MAX_SINGLE_SVG_BYTES`: **256 KiB**)
- `MAX_FONTS`: **16** (`MAX_SINGLE_FONT_BYTES`: **2 MiB**)
- `MAX_TOTAL_BINARY_BYTES`: **12 MiB** combined assets + fonts
- `MAX_PACKAGE_JSON_BYTES`: **15 MiB**
- `MAX_IFRAME_PLACEHOLDERS`: **40**
- `MAX_DIAGNOSTICS`: **200**
- `MAX_DOCUMENT_HEIGHT`: **12,000 px** (extractor default `MAX_HEIGHT`: `8,000 px`)

### C. Backward Compatibility (`v1.0.0`)
Existing `.hf-capture.json` (`hf-frame-capture-package` `v1.0.0`) archives created before Stage 23.2 remain compatible. Optional Stage 23.2 fields (`svgPayloads`, `svgMeta`, `iconFont`, `maskIcon`, `responsiveMeta`, `captureMode`, `scrollX`, `scrollY`, `documentWidth`) default safely during validation (`responsiveMeta.emulatedByExtension` defaults to `false`).

---

## 8. Verification Results & Known Limitations

### A. Automated Verification Summary (Reported from Implementation Run)
- **Automated Tests (Stage 19–23.2, including new `tests/stage23-2-web-to-frame-upgrade.test.js`):** **`53/53` PASS**.
- **JavaScript Syntax Check:** **`309` JS modules** verified clean.
- **Applet Build:** **PASS**.
- **AI Dependencies:** **0** (deterministic reconstruction only).
- **Database Schema Migrations:** **0**.

### B. Honest Limitations & Pending Verification
- **Headless Browser Visual Check Not Run:** Chromium/Chrome was unavailable in the Stage 23.2 implementation environment, so real cross-viewport visual rendering across live websites still requires manual verification in a desktop/mobile browser.
- **Not Pixel-Perfect:** Reconstructed layers approximate complex web layouts deterministically. Cross-origin assets without CORS headers, unsupported CSS effects (e.g., `conic-gradient`, repeating radial/conic gradients), and unavailable icon/custom fonts are reported transparently in `Diagnostics` or rendered with explicit placeholders (`Unavailable SVG · …`).
- **Separate Desktop/Mobile Pages:** HF Frame does not yet have native runtime breakpoint/media-query layout rules; combined Desktop + Mobile captures are stored as separate pages within a single document alongside a `Responsive` comparison summary.
- **Live `/docs/web-to-frame` SSR Content:** The server-rendered in-app Documentation Center entry (`apps/server/src/services/docsCatalog.js` and `apps/web/views/partials/docs-illustrations/group-styling-assets.ejs`) still reflects the pre-Stage 23.2 Import Preview layout (`Side-by-Side` / `Native Frame` / `Reference Capture`). Updating those application source files was intentionally excluded from the documentation-only Stage 23.2-DOCS pass and should be addressed in a future code pass.
- **Direct Extension Upload Limits Unchanged:** Direct `Check` and `Upload to Demo` buttons inside the popup remain constrained by design due to missing `host_permissions`, CORS headers, and same-origin CSRF checks (see [`HF-CAPTURE-SETUP.md`](../guides/HF-CAPTURE-SETUP.md)).
- **Owner Sign-Off Pending:** Status remains **`Implementation Complete — Pending Owner Verification`**.
