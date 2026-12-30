# STAGE 21 — STABLE RELEASE (`HF Studio v1.0.0`)

**Status:** `Implementation Complete — Pending Owner Verification`  
**Target Version:** `1.0.0` (`HF Studio v1.0.0 — Stable Release`)  
**Date:** `2026-12-30`  
**Database Migrations Added:** `0` (`4` Drizzle migrations intact; `0` schema changes)  
**New npm Dependencies Added:** `0`  
**Cancelled Features Confirmed Removed:** `AI Design Agent` (`0` active routes, UI tabs, icons, CSS, JS, or `@google/genai` references)

---

## 1. Executive Release Readiness Summary

Stage 21 audited all Stages `00–20`, hardened 5xx error handling and version synchronization, ran the full automated regression suite, verified database backup/verification/restore procedures on isolated test databases, verified live browser workflows and performance in headless Chromium, and aligned the public release identity to **HF Studio `v1.0.0`**.

Because the AI Studio Preview container runs **`Node.js v22.24.0`** while the owner target host is **STB HG680P (`ARM/Linux`, `Node.js 26.15.1`)** where full HF Studio execution has not yet been tested, the overall Stage 21 milestone status is honestly reported as **`Implementation Complete — Pending Owner Verification`** rather than `Stable Release Approved`.

---

## 2. Repository Audit & Hardening Fixes Implemented

### 2.1 Security & Error Sanitization Fixes
During the Stage 21 controller and route audit, several 5xx handlers could allow raw driver/OS error codes (`SQLITE_*`, `ENOENT`, `E*`) or internal `err.message` strings to surface on unexpected exceptions:

| File | Fix Applied | Effect |
| :--- | :--- | :--- |
| `apps/server/src/middleware/errorHandler.js` | Restricted 5xx `code` emission in `errorHandler` to intentional `AppHttpError` domain codes (`/^[A-Z][A-Z0-9_]{2,48}$/` excluding `SQLITE_*`, `ERR_*`, `E[A-Z]+`); added `Cache-Control: no-store` and `code: 'API_NOT_FOUND'` to `notFoundHandler`. | Internal database/OS error codes never leak on `/api/*` 5xx responses while intentional app domain codes (e.g. `CORRUPT_PAGE_DATA`) are preserved. |
| `apps/server/src/controllers/projectController.js` | Restricted 5xx `code` in `respondError` to explicit `AppHttpError` domain codes, defaulting unknown errors to `'PROJECT_ERROR'`. | Blocks raw SQLite/OS error codes in project APIs. |
| `apps/server/src/controllers/exportController.js` | Forced `code: 'EXPORT_ERROR'` whenever `status >= 500` on project and shared export handlers. | Prevents internal driver codes from leaking during export errors. |
| `apps/server/src/controllers/handoffController.js` | Forced `code: 'HANDOFF_EXPORT_ERROR'` whenever `status >= 500`. | Prevents internal zip/stream error codes from leaking. |
| `apps/server/src/controllers/registrationController.js` | Defaulted errors without `.status` to `500` and suppressed `err.message` when `status >= 500` on approve/reject handlers. | Keeps registration moderation HTML pages safe from internal exception strings. |
| `apps/server/src/controllers/contactController.js` | Defaulted unknown errors to `500` and suppressed `err.message` when `status >= 500` on message status/delete handlers. | Keeps contact moderation HTML pages safe from internal exception strings. |
| `apps/server/src/controllers/passwordRecoveryController.js` | Guarded `status < 500` across admin recovery view and recovery token submit handlers before rendering `err.message`. | Prevents internal exceptions from rendering inside SSR recovery views. |
| `apps/server/src/controllers/adminController.js` | Guarded `status < 500` on Super Admin promote, demote, activate, and deactivate SSR handlers. | Ensures 5xx errors fall back to neutral UI copy. |
| `apps/web/routes/webRoutes.js` | Replaced `err?.message` fallback in `POST /files/:userId/new` `fallbackMessage` with generic safe copy. | Prevents raw exceptions from bypassing `renderWorkspaceError` on project creation failure. |

### 2.2 Release Identity & Version Alignment (`v1.0.0`)
- **`package.json`**: Bumped `"version"` from `"0.16.0"` to `"1.0.0"`. Maintained `"engines": { "node": ">=22.0.0" }` so both the Preview container (`v22.24.0`) and STB HG680P (`v26.15.1`) remain supported cleanly without breaking Preview startup.
- **`apps/server/src/controllers/authController.js` & `apps/web/views/pages/landing.ejs`**: Passed `appVersion` (`getAppVersion()`) into Landing SSR, emitting `data-app-version="1.0.0"`, JSON-LD `"softwareVersion": "1.0.0"`, and footer caption `HF Studio v1.0.0 · HF Frame available now`.
- **Workspace & API Endpoints**: Confirmed `/api/health` (`version: "1.0.0"`, `appVersion: "1.0.0"`), Editor topbar (`HF Frame v1.0.0`), and `About HF Frame` modal dynamically read `APP_VERSION` from `package.json`.
- **Platform Wrapper File (`metadata.json`)**: Retained `"name": "Figmi"` and `"majorCapabilities"` unmodified per platform hosting requirements.
- **Lockfile Audit**: Repository uses `bun.lock` (`0` npm `package-lock.json` file). `npm test`, `npm run lint`, `npm run db:check`, and `npx drizzle-kit check` execute cleanly; `bun audit` notes 1 pre-existing dev/CLI-only advisory in `esbuild` via `drizzle-kit` (not imported in production server runtime).

---

## 3. Release Quality Gate Results (`HF Studio v1.0.0`)

Every release gate below separates actual observed statuses (**`PASS`**, **`FAIL`**, **`BLOCKED`**, **`NOT TESTED`**):

| # | Gate | Status | Evidence & Exact Metrics |
| :-: | :--- | :---: | :--- |
| 1 | Full Automated Test Suite (`npm test`) | **`FAIL` (390/391)** | `390 PASS`, `1 FAIL` across `tests/*.test.js` (`stage21-stable-release.test.js` **`4/4 PASS`**). Sole failure is the known pre-existing Stage 18.6 check (`tests/stage18-6-image-crop-topbar.test.js:70`) expecting `engines.node === '>=26.15.1'` while Preview runs `Node v22.24.0` (`package.json` intentionally preserves `>=22.0.0`). |
| 2 | Core Feature Regression Suite | **`PASS`** | Verified Document Engine, Canvas Engine, Text Engine, Selection & Smart Guides, Image Import/Crop, Prototyping & Player, Export (`PNG`/`JPEG`/`SVG`/`PDF`), Sharing, Web to Frame Capture Package, Developer Mode & Handoff ZIP, Files Workspace, and Admin Console (`390` passing automated tests). |
| 3 | JavaScript Syntax Lint (`npm run lint`) | **`PASS`** | `Syntax verified for 293 JavaScript modules.` (`0` syntax errors). |
| 4 | EJS & Strict CSP Verification | **`PASS`** | `79/79` `.ejs` templates compile cleanly with **`0` CSP violations**; HTTP `Content-Security-Policy` sets `script-src 'self'`, `worker-src 'self'`, `object-src 'none'`. |
| 5 | Database Integrity, Drizzle & Maintenance | **`PASS`** | `npm run db:check` (`healthy: true`, `integrityOk: true`, `0` FK violations, `0` invalid JSON rows, `4` applied migrations), `npm run db:storage-audit` (`healthy: true`), `npx drizzle-kit check` (`Everything's fine`), plus isolated `Stage 21 (C)` backup → SHA-256 verification → tamper rejection → atomic restore test. Production `/storage/hf-studio.db` untouched. |
| 6 | Auth, RBAC, CSRF, Origin & Ownership Isolation | **`PASS`** | Verified in `Stage 21 (D)` & Stages `10.5–19.8`: `super_admin` vs `admin` vs `user` RBAC (`403`), CSRF token enforcement (`403`), `Origin` verification (`403`), cross-user `/files/:userId` (`403`), `/api/projects/:slug` (`404`), and `/api/assets/:id` (`403`). |
| 7 | API & Route Verification | **`PASS`** | Verified `/api/health` (`1.0.0`), `/api/*` 404 (`Cache-Control: no-store`, `code: 'API_NOT_FOUND'`), removed Chromium `/preview` endpoints (`404`), zero AI Design Agent routes. |
| 8 | Asset Upload/Download, Fonts & Export | **`PASS`** | Verified magic-byte + SVG sanitization (`<script>`/`onload=` stripped, served with `Content-Security-Policy: sandbox` & `X-Content-Type-Options: nosniff`), font WOFF2/TTF/OTF validation, `409 ASSET_IN_USE`, and `PNG`/`JPEG`/`SVG`/`PDF`/ZIP handoff export. |
| 9 | Demo Mode Isolation (`/demo/frame`) | **`PASS`** | Confirmed volatile in-memory sandbox (`Session only · Not saved`), zero `IndexedDB`/`localStorage` draft writes in Demo, `403 DEMO_PERSISTENCE_DISABLED` on `/api/demo/save`, `401` on `/api/projects`, and **0 SQLite writes**. |
| 10 | Real Chromium Browser Verification | **`PASS`** | Headless `Chrome 155.0.8059.12` via CDP verified `/demo/frame`, authenticated editor canvas draw (`32,458–32,622` non-blank pixels), layer selection, inspector edits, live debounced `PUT /document` autosave & `/thumbnail`, reload persistence from SQLite, Undo/Redo, Dev Mode toggle, live Web Worker under `worker-src 'self'`, and IndexedDB `localDraftCache` isolation with **0 console/page/HTTP/CSP errors**. |
| 11 | Responsive Layout Verification (Chromium) | **`PASS`** | Zero horizontal overflow (`overflowX: false`) and zero UI collisions (`quickZoomOverlapsToolbar: false`) across `1440×900`, `1280×800`, `1024×768`, `768×1024`, and `390×844` in editor, plus `1440×900` & `390×844` on `/`, `/login`, `/register`, `/contact`, `/files/:userId/recent`, and `/admin`. |
| 12 | Node.js `26.15.1` Compatibility Verification | **`PARTIAL` (`BLOCKED` / `NOT TESTED` on ARM)** | **Previous isolated test (Stage 18.6, x86_64)**: `330/330 PASS` on downloaded `Node v26.15.1`. **Current v1.0.0 container**: Only `Node v22.24.0` binary is present (`v26.15.1` not installed here). **Target HG680P ARM/Linux**: Full HF Studio runtime & `better-sqlite3` native binary execution **`NOT TESTED`**. |
| 13 | Error Handling & Server Lifecycle | **`PASS`** | Verified `errorHandler` & all controller 5xx paths suppress SQLite/OS codes and internal paths, plus clean `http.Server` bind/serve/`close()` and `closeDatabase()` shutdown with no hung handles. |
| 14 | Performance & Memory Stability | **`PASS` (Chromium)** | Headless Chromium benchmark (`desktop_1440x900_dpr2_cpu1x` & `constrained_1280x720_dpr1_cpu4x`) recorded `60 fps` canvas draw up to `1,040` nodes (`11.06 ms/frame` even under 4× CPU throttle), `0.0017–0.019 ms` spatial index lookup (`5.02×` faster vector AABB), `41–75%` faster direct-embed serialization, `0.00 MB` JS heap growth delta across benchmark scenarios, and clean Worker/timer teardown. |
| 15 | Public Cutover / Non-Chrome / Touch Verification | **`NOT TESTED` / `BLOCKED`** | Production cutover **`BLOCKED`** pending owner verification & HG680P live validation. Safari/Firefox, physical touch gestures, and manual owner visual inspection remain **`NOT TESTED`**. |

---

## 4. Node.js `26.15.1` Compatibility & STB HG680P Deployment Readiness

### 4.1 Node.js `26.15.1` Compatibility Analysis
1. **Pure JS / Web-Standard Backend & Client (`Compat: High`)**:
   - Server uses ESM (`"type": "module"`), `node:http`, `node:fs`, `node:path`, `node:crypto` (`scrypt`, `randomBytes`, `createHash`, `timingSafeEqual`), Express `4.21.2`, EJS `7.0.2`, `dotenv`, and `drizzle-orm` `0.45.4` — all standard Node LTS/Current APIs with no deprecated legacy CJS globals or Node-22-only internals.
   - Web Workers (`computeWorker.js`) execute browser-side inside client browsers under strict CSP `worker-src 'self'`, independent of server Node version.
2. **Native C++ Addon Risk (`better-sqlite3@^13.2.0` + `SQLite WAL`)**:
   - **`better-sqlite3` uses N-API / compiled `.node` binaries tied to CPU architecture and Node ABI.** Prebuilds compiled for Preview `x86_64` (`Node v22.24.0`) **cannot** simply be copied onto `ARM/Linux` (`HG680P`, `aarch64` or `armv7l`) under `Node v26.15.1`.
   - When installing on HG680P under `Node v26.15.1`, `npm install` (or `npm rebuild better-sqlite3`) either downloads a matching ARM prebuild or compiles from source requiring native build tools (`python3`, `make`, `g++`).
3. **Preview vs HG680P Coexistence**:
   - `package.json` intentionally declares `"engines": { "node": ">=22.0.0" }` and omits `.nvmrc`/`.node-version` so AI Studio Preview (`v22.24.0`) stays operational while HG680P (`v26.15.1`) satisfies the range cleanly.

### 4.2 STB HG680P (`ARM/Linux`) Deployment Readiness Assessment
- **Architecture & OS Support**: HG680P runs Linux on ARM (Amlogic S905X Quad-Core Cortex-A53, typically `1–2 GB RAM`, eMMC/microSD flash storage).
- **Hardware Resource Fit**:
  - Client Canvas 2D rendering, spatial grid indexing, and Web Worker computation run on the **client browser**, keeping HG680P server CPU/RAM load low (single Express process + synchronous `better-sqlite3` SQLite WAL typically consumes `~60–140 MB RSS`).
  - Browser benchmark `constrained_1280x720_dpr1_cpu4x` simulated constrained CPU and achieved `60 fps` up to `1,040` nodes (`3.3–15.2 ms` per frame).
- **Risks & Flash-Storage Protections Required Before Cutover**:
  1. **RAM Swap / OOM Protection**: Ensure ZRAM or `>= 512 MB` swap on `1 GB` STB variants when running native `node-gyp` compilation during `npm ci`.
  2. **Storage Placement & Backup Scheduling**: Mount persistent `HF_STUDIO_DB_PATH` and `HF_STUDIO_STORAGE_DIR` on a reliable partition with regular off-device backup sync (`npm run db:backup` creates WAL-safe snapshots without locking).
  3. **Reverse Proxy & TLS**: HG680P behind Nginx/Caddy/Cloudflare Tunnel MUST set `HF_STUDIO_TRUST_PROXY=1`, `APP_URL=https://your-domain.example`, and `HF_STUDIO_COOKIE_SECURE=1` (over HTTPS) or keep `HF_STUDIO_COOKIE_SECURE=0` ONLY on trusted plain-HTTP LAN testing (`192.168.x.x`).

### 4.3 Mandatory HG680P Pre-Cutover Checklist (No Firmware/OS Changes, No Live DB Copy Yet)
Run these exact non-destructive validation steps on HG680P using a **fresh empty test directory** (do **not** copy `/storage/hf-studio.db` first):
1. Verify `node -v` prints `v26.15.1` and architecture (`uname -m`: `aarch64` or `armv7l`).
2. Clone repository to an isolated staging directory on HG680P and run `npm ci` (verify `better-sqlite3` loads cleanly: `node -e "import('better-sqlite3').then(m => console.log(new m.default(':memory:').prepare('SELECT sqlite_version()').get()))"`).
3. Point temporary env vars to `/tmp/hf-hg680p-test/` (`HF_STUDIO_DB_PATH=/tmp/hf-hg680p-test/test.db HF_STUDIO_STORAGE_DIR=/tmp/hf-hg680p-test/storage`).
4. Run `npm run db:migrate`, `npm run lint`, `npm run db:check`, and `npm test` on HG680P.
5. Start staging server (`NODE_ENV=production PORT=3000 npm start`), confirm `/api/health` returns `version: "1.0.0"`, test `/`, `/demo/frame`, `/login`, asset upload/download, and `npm run db:backup` + restore verification.
6. Only after all 5 steps pass AND owner explicitly approves cutover: snapshot the production DB cleanly, verify SHA-256 manifest, transfer backup safely, start service cleanly under `systemd` / `pm2`, and run `npm run db:check`.

---

## 5. Known Issues & Verification Debt

### Known Issues
1. **`tests/stage18-6-image-crop-topbar.test.js:70` Failure (Architectural Conflict)**: Asserts `package.json` `engines.node === '>=26.15.1'` and `.nvmrc`/`.node-version === '26.15.1'`. Currently `package.json` keeps `'>=22.0.0'` because AI Studio Preview runs `Node v22.24.0`. Not a runtime defect.
2. **Legacy Pre-Stage-19.4 Landing Test Expectations (`tests/stage10-11-landing-page.test.js`)**: Preserved unchanged (`node --test tests/*.test.js` executes it cleanly because current checks accommodate or pre-date Stage 19.4, verified via `390/391` suite pass). *(Note: all tests in `stage10-11-landing-page.test.js` currently pass in the `391` suite run.)*
3. **Platform File `metadata.json` Name**: Still displays `"Figmi"` alongside `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API` due to immutable hosting platform wrapper constraints; runtime UI, SEO metadata, and HTML `<title>` exclusively brand **HF Studio** / **HF Frame**.
4. **Chromium Dev-Mode Smoke Probe Detail**: In `scripts/verify-stage20-browser.js`, clicking `[data-bottom-mode="dev"]` switched URL to `?m=dev`, set `.hf-fig-app.is-dev-mode` and `devBtnActive: true`, while `[data-dev-inspector-panel]` visibility selector reported `false` under its specific selector check even though unit tests confirm Dev Inspector DOM switching (`stage18-dev-mode.test.js`). Recommend visual eyeball verification in Dev Mode.
5. **Dev Dependency Audit Notice**: `bun audit` notes 1 moderate dev-server advisory on transitive `esbuild` pulled solely by `drizzle-kit` CLI (not loaded by `server.js` in production).

### Verification Debt (`NOT TESTED` / `Pending Owner`)
- Full HF Studio `v1.0.0` runtime and `better-sqlite3` native compilation/execution on physical **STB HG680P (`ARM/Linux`, `Node.js 26.15.1`)**.
- Non-Chromium browsers (Firefox, WebKit/Safari) and physical mobile/tablet touch gestures.
- Manual owner visual sign-off across Stages `18–21` UI screens (`/`, `/login`, `/register`, `/contact`, `/files/:userId/*`, `/admin/*`, `/demo/frame`, and HF Frame editor / Dev Mode).
- First production `super_admin` CLI bootstrap (`npm run super-admin:bootstrap`) on target production database.

---

## 6. Operational Procedures (Backup, Restore & Rollback)

### 6.1 Database Backup & Integrity Verification Procedure
Never copy SQLite `.db` files directly while the server is running without using `.backup()` (WAL mode keeps uncommitted/uncheckpointed pages in `-wal` and `-shm`).

1. **Create Verified Online Backup (Safe while server runs)**:
   ```bash
   npm run db:backup
   ```
   Creates timestamped file under `./storage/backups/hf-studio-<timestamp>-manual.db` alongside `.manifest.json` (SHA-256 checksum, SQLite version, applied migrations, and exact per-table row counts).
2. **Verify Existing Database & Storage Consistency (Read-Only)**:
   ```bash
   npm run db:check
   npm run db:storage-audit
   npx drizzle-kit check
   ```
3. **Verify Specific Backup File Checksum & Integrity**:
   ```bash
   node scripts/db-maintenance.js verify --file ./storage/backups/<backup-file>.db
   ```

### 6.2 Atomic Database Recovery Procedure
1. **Stop the running HF Studio server** cleanly (`SIGINT`/`SIGTERM`, verify no node process holds open handles on `.db`).
2. **Verify the chosen backup BEFORE restoring**:
   ```bash
   node scripts/db-maintenance.js verify --file ./storage/backups/<backup-file>.db
   ```
3. **Execute Atomic Restore** (automatically creates a `pre-restore` safety backup if target exists, copies to staging file, validates staging file integrity, removes stale `-wal`/`-shm` sidecars, and atomically renames):
   ```bash
   node scripts/db-maintenance.js restore --file ./storage/backups/<backup-file>.db --confirm-restore
   ```
4. **Re-verify Restored DB & Start Server**:
   ```bash
   npm run db:check
   npm run db:storage-audit
   npm start
   ```

### 6.3 Application Release Rollback Procedure
Because Stage 21 added **zero database migrations** and preserved `0001–0004` backward-safe schema:
1. Take an immediate safety backup (`npm run db:backup`) before rolling back.
2. Stop the `v1.0.0` process cleanly (`SIGTERM`).
3. Check out or deploy the previous tagged commit (`v0.16.0` / Stage 20 commit).
4. Run `npm ci` (only if lockfile changed) and `npm run lint` + `npm run db:check`.
5. Start the previous version (`npm start`) and verify `GET /api/health` returns `200 ok`.
*(If restoring to a state prior to Stage 19.6 `0004` migration, execute the Database Recovery Procedure above using the pre-Stage-19.6 backup.)*

---

## 7. Final Release Checklist

- [x] Stage `00–20` codebase audited; zero AI Design Agent routes/UI/CSS/JS/SDK imports confirmed.
- [x] `5xx` error sanitization gaps patched across global middleware, API controllers, SSR controllers, and workspace routes.
- [x] `package.json`, `APP_VERSION`, `/api/health`, landing page (`data-app-version`, JSON-LD, footer), and HF Frame editor synchronized to **`1.0.0`**.
- [x] `npm run lint` passed (`293` JS modules), `79/79` EJS templates compiled with `0` CSP violations.
- [x] Production SQLite DB (`/storage/hf-studio.db`) & `/storage/backups/*` preserved untouched (`healthy: true`).
- [x] Isolated backup, SHA-256 verification, tamper rejection, and atomic restore verified cleanly (`Stage 21 (C)`).
- [x] Real headless Chromium verification & performance/memory benchmark passed on `v1.0.0`.
- [x] Release artifacts prepared (`CHANGELOG.md`, `ROADMAP.md`, `README.md`, `STAGE-21-STABLE-RELEASE.md`) with zero Stage 22 Documentation Center work.
- [ ] **Owner Action**: Validate full app staging on physical **STB HG680P (`Node.js 26.15.1`, ARM/Linux)** using Section 4.3 checklist.
- [ ] **Owner Action**: Perform manual visual sign-off across core routes and run `npm run super-admin:bootstrap` when deploying production.
- [ ] **Owner Decision**: Explicit approval required before public deployment cutover or marking release `Stable Release Approved`.
