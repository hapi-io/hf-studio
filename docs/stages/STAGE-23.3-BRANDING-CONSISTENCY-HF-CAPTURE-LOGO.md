# STAGE 23.3 — HF Studio Branding Consistency & HF Capture Logo Update

- **Release Line:** `HF Studio v1.0.0`
- **Date:** `2026-12-30`
- **Status:** **`Implementation Complete — Pending Owner Verification`**
- **Dependencies:** Stage 23, Stage 23.1, Stage 23.2 *(all preserved at `Implementation Complete — Pending Owner Verification`)*
- **Scope Constraints:** Zero new npm dependencies; zero database/schema/API changes; zero Manifest V3 permission changes (`activeTab`, `scripting`, `storage`, zero `host_permissions`); zero capture-engine, ZIP-builder, or import-pipeline behavior changes.

---

## 1. Objectives

1. Fix the browser favicon, `shortcut icon`, `apple-touch-icon`, `og:site_name`, `og:image`, and stale page titles on `/files/` and all `/files/*` derived routes so they consistently carry **HF Studio** branding rather than **HF Frame**.
2. Unify **HF Capture**'s visual logo with the official **HF Studio** emblem across the extension popup, Manifest V3 icons, Web to Frame **HF Capture Extension** card, documentation, and SVG illustration — while preserving the **HF Capture** name and all extension behavior.
3. Keep **HF Frame** branding intact on editor, demo editor, share view, and prototype player routes.

---

## 2. Root Cause Analysis

### Root Cause #1 — `/files/*` Favicon & Branding Metadata Inheritance
- `apps/web/views/layouts/head.ejs` defaulted `ogSiteName` to `'HF Frame'` and `brandImage` (driving `<link rel="icon">`, `og:image`, and `twitter:image`) to `/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png` whenever `isLandingPage` was false and no explicit `brandImage` local was passed.
- Other HF Studio sections (`admin`, `auth`, `docs`, `contact`, `registration`, `passwordRecovery`, `shareController`, `errorHandler`) already passed `brandImage: '/assets/hf-studio-logo.png'` explicitly, whereas `/files/*` views (`pages/files.ejs`, `pages/settings.ejs`, `pages/products/frame.ejs`, `renderWorkspaceError`, and `renderSettingsPage`) omitted it and inherited the HF Frame default.
- Seven `/files/*` route titles in `apps/web/routes/webRoutes.js` still ended with `— HF Frame` (Trash, Folder Not Found ×4, Trashed Folder, Folder Workspace).
- `layouts/head.ejs` also lacked `<link rel="shortcut icon">` and `<link rel="apple-touch-icon">` links and an optional `faviconUrl` parameter for versioned cache busting.

### Root Cause #2 — HF Capture Logo Inconsistency
- `extensions/hf-capture/manifest.json` declared no `icons` or `action.default_icon`.
- `extensions/hf-capture/popup/popup.html` rendered a generic CSS gradient dot (`.hfc-brand-dot`) instead of the official HF Studio logo, and `popup.css` only defined dark-theme colors.
- The **HF Capture Extension** card in `apps/web/views/partials/left-sidebar.ejs` rendered plain text with no logo.
- The `webtoframe-capture` inline SVG diagram in `apps/web/views/partials/docs-illustrations/group-styling-assets.ejs` rendered `2 · HF Capture` without the HF Studio logo.
- `docs/guides/HF-CAPTURE-SETUP.md` and `extensions/hf-capture/README.md` lacked the official HF Studio logo image and MV3 icon asset documentation.

---

## 3. Platform Branding Hierarchy

| Context | Identity | Favicon / Emblem Asset | Cache Strategy |
| :--- | :--- | :--- | :--- |
| Platform root (`/`), Auth, Registration, Contact, Admin, Docs, Errors | **HF Studio** | `/assets/hf-studio-logo.png` | Existing un-versioned URL preserved (`max-age=300, must-revalidate`) for test-contract compatibility |
| Files workspace (`/files/:userId/*`, grid, list, folder, recent, trash, frame workspace, settings, workspace errors) | **HF Studio** | `/assets/hf-studio-logo.png?v=23.3.0` (`icon`, `shortcut icon`, `apple-touch-icon`) | Versioned immutable URL (`?v=23.3.0`) |
| HF Frame editor (`/files/:userId/frame/:uuid`), Demo (`/demo/frame`), Share view, Prototype player | **HF Frame** | `/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png` | Existing un-versioned URL preserved |
| HF Capture extension (name unchanged) | **HF Capture** with **HF Studio** logo | `extensions/hf-capture/assets/icon-{16,32,48,128}.png` (derived from official `/public/assets/hf-studio-logo.png`) | Bundled via existing `hfCaptureArchive.js` `assets/*.png` allowlist |
| Web to Frame **HF Capture Extension** card & docs SVG | **HF Capture** with **HF Studio** logo | `/assets/hf-studio-logo.png?v=23.3.0` | Versioned immutable URL (`?v=23.3.0`) |

---

## 4. Official Asset & MV3 Icon Generation

- **Source Asset:** `/public/assets/hf-studio-logo.png` (`1024×1024`, 8-bit RGBA sRGB, transparent corners, visual bounds `624×673` ribbon "S").
- **Derived MV3 Icons** (trimmed with `-fuzz 2% -trim +repage`, resized with Lanczos, gentle unsharp, centered on transparent square, PNG32 stripped):
  - `extensions/hf-capture/assets/icon-16.png` — `16×16` (`843` bytes)
  - `extensions/hf-capture/assets/icon-32.png` — `32×32` (`2,467` bytes)
  - `extensions/hf-capture/assets/icon-48.png` — `48×48` (`4,444` bytes)
  - `extensions/hf-capture/assets/icon-128.png` — `128×128` (`14,564` bytes)
- All 4 icons are automatically included in `GET /api/web-to-frame/hf-capture.zip` because `apps/server/src/services/webToFrame/hfCaptureArchive.js` already allowlists `assets/*.png`. No changes to `hfCaptureArchive.js` were required.

---

## 5. Summary of Changed & Created Files

### Created
- `extensions/hf-capture/assets/icon-16.png`
- `extensions/hf-capture/assets/icon-32.png`
- `extensions/hf-capture/assets/icon-48.png`
- `extensions/hf-capture/assets/icon-128.png`
- `tests/stage23-3-branding-consistency.test.js`
- `docs/stages/STAGE-23.3-BRANDING-CONSISTENCY-HF-CAPTURE-LOGO.md`
- `docs/verification/stage-23.3/*` (`before-*.png`, `before-report.json`, `after-*.png`, `after-report.json`, `after-hf-capture-icons-sheet.png` — 31 files total)

### Modified
- `apps/web/views/layouts/head.ejs` — Root-cause fix: defaults `ogSiteName` & `brandImage` to `HF Studio` unless `resolvedCssScope` is `['editor', 'share', 'player']`; adds optional `faviconUrl`, `<link rel="shortcut icon">`, and `<link rel="apple-touch-icon">`.
- `apps/web/views/pages/files.ejs` — Explicitly passes `HF Studio` branding and `faviconUrl: '/assets/hf-studio-logo.png?v=23.3.0'`.
- `apps/web/views/pages/settings.ejs` — Explicitly passes `HF Studio` branding and `faviconUrl: '/assets/hf-studio-logo.png?v=23.3.0'`.
- `apps/web/views/pages/products/frame.ejs` — Explicitly passes `HF Studio` branding and `faviconUrl: '/assets/hf-studio-logo.png?v=23.3.0'`.
- `apps/web/routes/webRoutes.js` — Passes `HF Studio` branding & `?v=23.3.0` favicon in `renderWorkspaceError` and `renderSettingsPage`; updates 7 stale `/files/*` titles from `— HF Frame` to `— HF Studio`.
- `extensions/hf-capture/manifest.json` — Declares `"icons"` (`16`, `32`, `48`, `128`) and `"action.default_icon"` (`16`, `32`, `48`); permissions and `name: "HF Capture"` unchanged.
- `extensions/hf-capture/popup/popup.html` — Replaces generic `.hfc-brand-dot` with `<img class="hfc-brand-logo" src="../assets/icon-48.png" alt="HF Studio" width="20" height="20" />` while keeping `<strong>HF Capture</strong>`.
- `extensions/hf-capture/popup/popup.css` — Adds `.hfc-brand-logo` (`20×20`, `object-fit: contain`), `--header-bg`, and `@media (prefers-color-scheme: light)` theme tokens.
- `apps/web/views/partials/left-sidebar.ejs` — Wraps `HF Capture Extension` title in `.wtf-ext-brand` with `<img class="wtf-ext-logo" src="/assets/hf-studio-logo.png?v=23.3.0" alt="" width="18" height="18" aria-hidden="true" />`.
- `apps/web/public/css/editor.css` — Adds `.wtf-ext-brand` and `.wtf-ext-logo` styles (`18×18`, `object-fit: contain`, ellipsis title truncation).
- `apps/web/views/partials/docs-illustrations/group-styling-assets.ejs` — Adds `<image href="/assets/hf-studio-logo.png?v=23.3.0" x="334" y="36" width="18" height="18" preserveAspectRatio="xMidYMid meet" />` beside `2 · HF Capture` inside `webtoframe-capture`.
- `docs/guides/HF-CAPTURE-SETUP.md` — Adds official HF Studio logo header, updates `Icons` audit row, and lists `assets/icon-{16,32,48,128}.png` in the ZIP tree.
- `extensions/hf-capture/README.md` — Adds `![HF Studio logo](./assets/icon-48.png)` and states that HF Capture uses the official HF Studio emblem.
- `tests/stage23-1-hf-capture-zip.test.js` — Updates the strict `EXPECTED_FILES` allowlist from 7 to 11 entries solely to include the 4 new official MV3 icon PNGs (`hf-capture/assets/icon-{16,32,48,128}.png`); all security/allowlist checks remain enforced.
- `docs/ROADMAP.md` & `docs/CHANGELOG.md` — Records Stage 23.3 while preserving Stage 23, 23.1, and 23.2 status.

---

## 6. Verification Results

### Automated Checks
- **EJS Compilation:** `87/87` templates compiled cleanly.
- **Build / Syntax Check (`npm run build`):** PASS (`Syntax verified`).
- **New Branding Test (`tests/stage23-3-branding-consistency.test.js`):** **`2/2` PASS** (verifies manifest, PNG dimensions/headers, popup logo & light theme, Web to Frame card logo, ZIP bundling, `/files/*` HF Studio favicons & metadata, preserved HF Frame editor/share/player favicons, and landing/docs HF Studio favicons).
- **Full Test Suite (`npm test`):** **`414/415` PASS** (`1` fail: pre-existing `Stage 18.6: Version management & Node.js 26.15.1 migration configs are synchronized`, expecting `>=26.15.1` while Preview `package.json` uses `>=22.0.0` on active `Node.js v22.24.0`).

### Headless Chromium CDP Verification (`155.0.8059.12`)
Captured **15 after-state screenshots** (plus 14 before-state screenshots) in [`docs/verification/stage-23.3/`](../verification/stage-23.3/), with `after-report.json` confirming:
- **`consoleErrors: []`**
- **`failedRequests: []`**
- **`brokenImgs: []`**
- **`overflowX: false`** across all 15 captures.

Verified surfaces:
- **Files routes (`HF Studio` favicon `?v=23.3.0`, `shortcut icon`, `apple-touch-icon`, `og:site_name: "HF Studio"`):** Grid Desktop, List Desktop, Frame Workspace, Settings, Recent, Trash, Grid Mobile.
- **HF Frame routes (preserved `HF Frame` emblem):** Authenticated Editor Desktop, Demo Web to Frame Desktop & Mobile.
- **Web to Frame **HF Capture Extension** card:** `18×18` official HF Studio logo rendered from `1024×1024` natural image on both Desktop and Mobile (`0` clipping/overflow).
- **Docs Web to Frame:** Dark & Light themes with `HF Studio` favicon and logo inside `webtoframe-capture` SVG diagram.
- **HF Capture Popup:** Dark & Light themes via local read-only HTTP server (`20×20` logo rendered from `48×48` `../assets/icon-48.png`).
- **MV3 Icon Sheet (`after-hf-capture-icons-sheet.png`):** `16×16`, `32×32`, `48×48`, and `128×128` inspected on both Dark and Light backgrounds — sharp, centered, transparent, zero white box or clipping.

---

## 7. Known Limitations / Pending Manual Verification

1. **Chrome/Edge `Load unpacked` Runtime Check:** Headless shell (`chromium_headless_shell`) previewed `popup.html` via a local read-only HTTP server rather than as an installed `chrome-extension://` unpacked extension. Actual Chrome/Edge toolbar icon sharpness, pinned extension icon rendering, and live active-tab popup invocation still require manual verification.
2. **Real-Device Mobile Browser Tab Favicon Check:** Responsive mobile viewports were verified via Chromium CDP, not on physical iOS Safari / Android Chrome home-screen/tab-bar rendering.
3. **Environment & Owner Sign-Off:** STB HG680P (`Node.js 26.15.1`) deployment check and explicit owner visual approval remain pending.

---

**Stage 23.3 Status: `Implementation Complete — Pending Owner Verification`**
