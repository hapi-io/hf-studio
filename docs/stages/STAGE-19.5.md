# Stage 19.5 — HF Frame Demo Session-Only Guided Sandbox

- **Status:** `Implementation Complete — Manual Visual Verification Pending`
- **Project Version:** `0.16.0` (unchanged)
- **Active Runtime:** `Node.js v22.24.0` (`package.json` `engines.node` remains `>=22.0.0`, unchanged)
- **Database Migrations:** `0` (existing SQLite schema & Drizzle migrations untouched)
- **New npm Dependencies:** `0`
- **AI / LLM / Vision APIs:** `0`

## 1. Overview & Goals

Stage 19.5 converts public **HF Frame Demo** (`/demo/frame`) from an `IndexedDB`-backed multi-document workspace into a **Session-only Guided Sandbox**:

- Visitors can immediately try HF Frame editing tools (canvas drawing, layers, inspector, typography, prototype preview, dev inspect, and Web to Frame single-page insertion) with zero login required.
- Demo is **not** a free document workspace: document creation, multi-document switching, persistent storage, `.hf-frame.json` export/import, autosave/manual save, and persistent custom font uploads are **completely removed** across both frontend and backend.
- Authenticated HF Studio workspaces (`/files*`, `/files/frame/:uuid`, `/api/projects*`, `/api/assets*`, `/api/web-to-frame/*`) retain 100% of their capabilities untouched.

## 2. Session-Only Memory & Browser Lifecycle

- **Volatile In-Tab Memory:** Active edits, selection/history state, document rename (`doc:renamed`), and ephemeral session images (`sessionAssets` / `objectUrlCache` `Map` inside `workspaceBackend.js`) exist strictly in active browser tab JavaScript memory for the current page load.
- **Zero Client Persistence:** Obsolete modules `demoIndexedDb.js`, `demoPackage.js`, `demoSwitcher.js`, and `demo-switcher-modal.ejs` are deleted. `/demo/frame` performs zero writes or reads against `IndexedDB`, `localStorage`, `sessionStorage`, or the Cache API.
- **Clean Reset on Reload / Reopen:** `GET /demo/frame` sets `Cache-Control: private, no-store` and `Pragma: no-cache`, serving a fresh clean starter document containing exact starter pages `Page 1`, `Page 2`, and `Page 3`. Reloading or reopening `/demo/frame` starts cleanly from the initial starter document; closing the browser tab releases the volatile JS memory under the browser's normal tab/heap lifecycle without leaving persistent Demo records on disk or in browser storage.
- **No Unsaved-Save Warnings:** `autosave.js` short-circuits cleanly in Demo mode (`Session only · Not saved`, `data-save-state="session"`), triggers zero network requests, and does not register a `beforeunload` prompt. `Ctrl/Cmd+S` displays a session-only informational toast without attempting persistence.

## 3. UI Removals & Adjustments (`/demo/frame`)

- **Topbar & Main Menu (`topbar.ejs`, `toolbar.js`, `keyboard.js`):**
  - Completely removed from Demo: `New blank demo document`, `Demo Documents...`, `Export .hf-frame.json Package...`, `Import .hf-frame.json Package...`, `Save changes now` (`Ctrl+S`), and the `.demo-docs-btn` button.
  - Updated Demo topbar badge to `Demo · Session Only` and status pill to `Session only · Not saved`.
- **Demo Mode Banner (`index.ejs`, `app.js`, `editor.css`):** Removed `.demo-notice-banner` (including `Demo Docs & Export`, `Sign in`, `Dismiss`, and dismiss-state logic).
- **Demo Switcher Modal:** Removed `demo-switcher-modal.ejs` and `demoSwitcher.js`.
- **Share Dialog (`share-dialog.ejs`, `shareDialog.js`):** Removed `Export .hf-frame.json Package` button and updated notice copy to reflect the active-tab session-only sandbox.
- **Font Manager (`font-manager-modal.ejs`, `fontManager.js`):** Retains rendering and listing of built-in font families and starter document fonts, while disabling custom font file upload inputs/buttons and delete controls in Demo mode.
- **Web to Frame (`web-to-frame-modal.ejs`, `webToFrame.js`):** Retains Stage 19.4 `.hf-capture.json` ingestion and interactive preview (`Insert into Current Page` into volatile session memory), while hiding and blocking `"Create New HF Frame Document"` (`mode: 'new-document'`).

## 4. Backend Enforcement & Endpoint Matrix

| Endpoint / Operation | Demo Behavior | Response | SQLite Writes |
| :--- | :--- | :--- | :--- |
| `GET /demo/frame` | Public starter sandbox (`Page 1`–`Page 3`, `"sessionOnly":true`, `no-store`) | `200 OK` | `0` |
| `GET /api/demo/web-to-frame/status` | Reports standard Capture Package availability (`zeroAi: true`) | `200 OK` | `0` |
| `POST /api/demo/web-to-frame/package-upload` | Validates `.hf-capture.json` into visitor-scoped RAM preview | `201 Created` | `0` |
| `POST /api/demo/web-to-frame/package` *(current-page)* | Packages reconstructed nodes/assets for in-memory current-page insert | `200 OK` | `0` |
| `POST /api/demo/web-to-frame/package` (`mode: 'new-document'`) | Explicitly blocked | `403 DEMO_ACTION_NOT_AVAILABLE` | `0` |
| `POST /api/demo/web-to-frame/confirm` | Explicitly blocked (no DB confirm in Demo) | `403 DEMO_PERSISTENCE_DISABLED` | `0` |
| `POST /api/demo/web-to-frame/preview` | Legacy Chromium capture removed | `404 Not Found` | `0` |
| `GET/POST/ALL /api/demo/documents*`, `/projects*`, `/import*`, `/export*`, `/package/{import,export}` | Document management & `.hf-frame.json` import/export rejected | `403 DEMO_ACTION_NOT_AVAILABLE` | `0` |
| `ALL /api/demo/save*`, `/assets*`, `/fonts*`, `/thumbnail*` | Persistence endpoints rejected | `403 DEMO_PERSISTENCE_DISABLED` | `0` |
| Unauthenticated `/api/documents`, `/api/projects*`, `/api/assets*`, `/api/web-to-frame/confirm` | Requires authenticated user session | `401 Unauthorized` | `0` |

## 5. Demo vs Authenticated Workspace Matrix

| Capability | Demo Sandbox (`/demo/frame`) | Authenticated Workspace (`/files/frame/:uuid`) |
| :--- | :--- | :--- |
| Access | Public (no login) | Authenticated session required |
| Starter / Document Lifecycle | Single fixed starter document (`Page 1`, `Page 2`, `Page 3`); resets on reload | Multi-project CRUD, folders, trash, persistent SQLite + asset storage |
| Saving & Persistence | Disabled (`Session only · Not saved`, zero IndexedDB/localStorage/SQLite) | Automatic revision-checked autosave & `Ctrl/Cmd+S` (`PUT /api/projects/:slug/document`) |
| Portable `.hf-frame.json` | Removed | Full authenticated workspace export/import tools preserved |
| Custom Font Upload / Delete | Disabled (`403 DEMO_PERSISTENCE_DISABLED`); built-in & starter fonts usable | Full project font upload/SHA-256 dedup/delete (`409 ASSET_IN_USE`) |
| Web to Frame | `.hf-capture.json` → preview → **Insert into Current Page** only (in-memory) | Full **Insert into Current Page** + **Create New HF Frame Document** |

## 6. Automated & Browser Verification Summary

- **`tests/stage19-5-demo-session-sandbox.test.js` (`4/4` PASS)** & updated **`tests/stage19-3-typography-demo-workspace.test.js` (`5/5` PASS)** & **`tests/stage19-4-capture-pipeline.test.js` (`3/3` PASS)**: Verified removed files, zero IndexedDB/package code paths, SSR stripping + `"sessionOnly":true`, `Cache-Control: no-store`, `403 DEMO_ACTION_NOT_AVAILABLE` & `403 DEMO_PERSISTENCE_DISABLED` enforcement (fixing Express 4 `/*` route matching), `401` on authenticated APIs, zero SQLite writes, Undo/Redo, autosave no-op, and authenticated editor feature parity.
- **Full `npm test` (`354/360` PASS):** Zero regressions introduced by Stage 19.5 (only 6 pre-existing superseded landing/static-cache/`engines.node` tests fail).
- **Build, Lint & CSP:** `compile_applet`, `lint_applet`, `65/65` EJS views (`CSP_CLEAN`), `db:check`, `storage-audit`, and live headless Chromium verification on `/demo/frame` verified cleanly (see [`TESTING.md`](../TESTING.md) for run metrics).
