# Stage 19.4 — Web to Frame Architecture Refactor, HF Capture Extension & Public UI Refinement

- **Status:** `Implementation Complete — Manual Visual Verification Pending`
- **Project Version:** `0.16.0` (unchanged)
- **Active Runtime:** `Node.js v22.24.0` (`package.json` `engines.node` remains `>=22.0.0`, unchanged)
- **Database Migrations:** `0` (existing SQLite schema & Drizzle migrations untouched)
- **New npm Dependencies:** `0`
- **AI / LLM / Vision APIs:** `0` (strictly deterministic reconstruction; **Stage 20 — AI Design Agent System** remains `Deferred — Future Development`)

## 1. Architecture Overview (5 Separated Responsibilities)

Stage 19.4 refactors **only** the Web to Frame subsystem so the standard workflow no longer requires server-side headless Chromium:

1. **Capture Adapter (Browser Side):** `extensions/hf-capture/` — Manifest V3 Chrome/Chromium desktop extension capturing the active tab strictly on explicit user click.
2. **Versioned Capture Package:** `packages/editor-core/src/webToFrame/capturePackage.js` — format `hf-frame-capture-package` v`1.0.0` (`.hf-capture.json`), explicitly distinct from Demo document packages (`hf-frame-demo-package` / `.hf-frame.json`), with canonical SHA-256 payload integrity and resource limits.
3. **Authoritative Package Validator:** `packages/editor-core/src/webToFrame/packageValidator.js` — pure runtime-agnostic validator rejecting invalid formats/versions, missing/tampered SHA-256 digests, duplicate/cyclic nodes, excessive depth/node counts, forbidden tags (`SCRIPT`, `OBJECT`, `EMBED`, `APPLET`, `BASE`), dangerous CSS expressions, unsafe URL schemes, path traversal filenames, spoofed binaries, executable headers (`MZ`, ELF, ZIP, WASM, Mach-O), unsafe SVGs, and prototype-pollution keys.
4. **Capture Adapter & Deterministic Reconstruction Engine:** `apps/server/src/services/webToFrame/captureAdapter.js` adapts validated packages into the existing pure `packages/editor-core/src/webToFrame/layoutReconstructor.js` engine (zero Chrome extension API dependencies).
5. **Standalone Document Builder:** `apps/server/src/services/webToFrame/documentBuilder.js` handles entity remapping, `validateSerializedDocument()`, atomic SQLite `tx.immediate()` commits with disk rollback (`new-document` & `current-page`), and zero-SQLite-write Demo Workspace packaging.

Legacy server-side Chromium capture (`apps/server/src/services/webToFrame/captureEngine.js`), `createWebToFramePreview()`, and the `POST /api/web-to-frame/preview` / `POST /api/demo/web-to-frame/preview` endpoints have been **completely removed**. Zero server-side Chromium installation is required. Pure zero-Chromium utility modules `urlValidator.js` and `assetExtractor.js` are retained without any runtime caller solely because Stage 19/19.1 unit tests exercise their pure helper functions (`isRestrictedIpAddress`, `validatePublicWebUrl`, `resolveAssetUrl`, `parseFontFaceRulesFromCss`).

## 2. Server Endpoints

| Method | Path | Protection | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/web-to-frame/compatibility` | Public, `no-store` | Returns package format, supported versions, min extension version, limits, `chromiumRequired: false`, `zeroAi: true`. |
| `GET` | `/api/web-to-frame/status` | Auth + `requirePasswordChanged` | Reports `standardMode: 'capture-package'`, `available: true`, `chromiumRequired: false`, `transport: 'capture-package'`, `zeroAi: true`. |
| `POST` | `/api/web-to-frame/package` | Auth + `requirePasswordChanged` + CSRF + Origin + Rate Limit + `16 MiB` scoped JSON | Validates `.hf-capture.json`, reconstructs deterministically, creates owner-scoped preview session. |
| `POST` | `/api/web-to-frame/confirm` | Auth + `requirePasswordChanged` + CSRF + Origin + Rate Limit | Commits preview via standalone Document Builder (`new-document` or `current-page`). |
| `POST` | `/api/demo/web-to-frame/package-upload` | Visitor HMAC cookie + CSRF + Origin + Rate Limit + `16 MiB` scoped JSON | Validates & reconstructs package for Demo Workspace with **zero SQLite writes**. |
| `POST` | `/api/demo/web-to-frame/package` | Visitor HMAC cookie + CSRF + Origin + Rate Limit | Returns reconstructed Demo package + base64 assets/fonts for IndexedDB (**zero SQLite writes**). |

## 3. HF Capture Browser Extension (`extensions/hf-capture/`)

- **Manifest V3**, zero external dependencies, Vanilla JS ES modules.
- **Minimal Permissions:** `activeTab`, `scripting`, `storage` only. No `<all_urls>`, `cookies`, `tabs`, or `webRequest`.
- **Privacy:** Explicit click-only capture, sensitive-page warnings (password inputs, checkout/auth URLs, protected browser schemes), zero cookie/token/password/form-value collection, safe static iframe placeholders.
- **Workflow & Reliability:** Configurable HF Studio server URL + compatibility check, review panel (nodes, images, iframe placeholders, size, diagnostics, SHA-256 preview), **Download `.hf-capture.json`** (seamless for both Demo and authenticated imports without weakening server CSRF), and direct upload with timeout & **Retry Upload** reusing the retained in-memory package without re-capturing.
- **Manual Unpacked Install:** See [`extensions/hf-capture/README.md`](../../extensions/hf-capture/README.md).

## 4. Public UI & Web to Frame Panel Refinements

- **Web to Frame Sidebar Panel (`left-sidebar.ejs`, `editor.css`, `webToFrame.js`):** Removed `Legacy URL Capture (Optional)`, `#wtf-url-input`, viewport checkboxes, `Capture & Preview URL`, and Chromium/SHA-256/schema technical labels. Replaced with a clean UI3 Dark dropzone/file-picker workflow (`data-wtf-dropzone`, `data-wtf-package-input`), selected-file row with ellipsis truncation and clear button, subtle hairline `Package Ready` status strip, and a plain 2-step guide.
- **Landing Page Visual Identity Alignment (`/`):** Mapped `--lp-*` variables directly to HF Studio's UI3 Dark tokens (`--hf-fig-*` / `#1e1e1e`–`#3a3a3a`, `#0d99ff`), added a subtle dot-grid hero backdrop matching `.auth-shell`, aligned hero/showcase SVG colors with the editor palette, preserved the existing **HF Studio** and **HF Frame** logo assets, removed technical `"HttpOnly cookies"` wording, and refined the Platform Suite section (`HF Frame` = Available + `Try Demo` modal trigger; `HF Cut`/`HF Deck`/`HF Sketch`/`HF Doc` = monograms `CU`/`DE`/`SK`/`DO`, `Coming soon`). Removed `#architecture` and public tech-stack/env-var/route disclosures.
- **Demo Product Selector Modal:** Every Demo CTA (header, mobile drawer, hero, suite row) opens an accessible modal (`role="dialog"`, focus trap, Escape, backdrop click, focus restoration, zero inline handlers) driven by `STUDIO_PRODUCTS`. Only `HF Frame` navigates to `/demo/frame`; `HF Cut`, `HF Deck`, `HF Sketch`, and `HF Doc` are disabled `Coming Soon`.
- **Header Spacing Fix:** Added `gap: 12px;` to `.lp-header-actions` in `apps/web/public/css/landing.css`.
- **Login Page (`/login`):** Already uses `tokens.css` + `site.css` cleanly and preserves 100% of `POST /login`, `_csrf`, `next`, fields, password toggle, single-submit guard, errors, rate limiting, and session handling.

## 5. Defect Found & Fixed During Verification

- **`captureAdapter.js` `failedUrls` Type Bug:** Changed `failedUrls: []` to `failedUrls: new Set()` so `layoutReconstructor.js` calling `failedAssetUrls.has(...)` never throws a `TypeError` when a Capture Package references an image URL absent from its bundled assets.

## 6. Limitations & Verification Notes

- **Automated Verification:** Stage 19–19.4 suites **`21/21` PASS**; `navigation-toolbar.test.js` **`3/3` PASS**; full `npm test` **`348/351` PASS** prior to the 1-line `navigation-toolbar.test.js` selector update (leaving **`349/351`** with only the 2 known conflicts below); **`270` JS modules** syntax clean; **`66/66` EJS views** compiled with `0` CSP issues; `AI_SDK_CLEAN`; `db:check` & `db:storage-audit` `healthy: true`; live HTTP routes return `200` with CSP headers and removed `POST /api/{,demo/}web-to-frame/preview` endpoints return `404`.
- **Manual Browser Verification Pending:** Interactive visual inspection (screenshots/layout) of `/`, the refined Web to Frame sidebar panel, the Demo Product Selector modal, `.lp-header-actions` spacing, `/login`, and unpacked Chrome installation of `extensions/hf-capture/` were **not** performed inside the headless container.
- **HG680P Hardware Suitability:** Removing server-side Chromium eliminates Chromium RAM/CPU overhead on low-spec hosts conceptually, **however no physical HG680P ARM hardware benchmarks were executed.**
- **Pre-existing / Legacy Tests Note:** `tests/stage18-6-image-crop-topbar.test.js:70` expects `engines.node >= 26.15.1` while `package.json` remains `>=22.0.0` (preserved by design). `tests/stage10-11-landing-page.test.js` asserts superseded Stage 10.11 landing disclosures (`#architecture`, `HF_STUDIO_DB_PATH`, `data-stage="STAGE-14.3"`); it was left unmodified rather than weakened so the owner can review the conflict explicitly.
