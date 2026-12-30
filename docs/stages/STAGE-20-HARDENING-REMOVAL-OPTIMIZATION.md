# STAGE 20 — Production Hardening, Complete Agent Removal & Client-Side Performance Optimization

- **Stage ID**: `STAGE-20`
- **Status**: `Implementation Complete — Pending Owner Manual Verification`
- **Dependencies**: Stage `00`–`19.8`
- **Package Version**: `0.16.0` (zero new npm dependencies, zero destructive database migrations, zero document schema changes)
- **Active Runtime Verified**: `Node.js v22.24.0`, `SQLite 3.54.1` (`better-sqlite3 13.2.0`), `Express 4`, `EJS 7`, `bun.lock`

---

## 1. Executive Summary

Stage 20 executes three unified technical objectives to prepare **HF Studio** (featuring **HF Frame**) for **Stage 21 — Stable Release (`HF Studio v1.0.0`)**:

1. **Production Hardening & Final Quality Assurance** — Closed real 5xx error/details leakage sinks, added query-parameter secret redaction in 5xx logs, added CSP `worker-src 'self'`, restricted `/packages` static exposure strictly to browser ESM `.js` runtime modules under `/packages/<pkg>/src/**/*.js`, enabled `dotfiles: 'deny'`, added HTTP timeouts + `unhandledRejection`/`uncaughtException` handlers + re-entrancy-safe graceful shutdown with WAL checkpointing, added targeted rate limiters for document saves and asset/font uploads, and eliminated remaining client `innerHTML` assignment in `admin.js`.
2. **Complete Removal of Cancelled Agent Product** — Removed the remaining UI tab, panel, SVG icon, and dead CSS for the cancelled AI Design Agent product, deleted empty leftover `apps/web/docs-content/` directories, updated regression tests to forbid reintroduction, and removed Agent from the active roadmap while preserving unrelated identifiers (`userAgent`, `dragenter`, HTTP `agent: false`, AI Studio platform references, Web to Frame, and historical cancellation records).
3. **Client-Side Processing & Rendering Optimization** — Benchmarked before and after (`scripts/bench-stage20.js`), eliminated redundant `JSON.parse`/`JSON.stringify` round-trips in autosave, added content-fingerprint deduplication for automatic saves (sync for `< 80,000` chars to avoid microtask lag, Web Worker offloaded for `>= 80,000` chars), added a reusable single-worker client with timeout/cancellation/fallback/cleanup, added a strictly scoped temporary IndexedDB draft recovery cache (hard no-op in Demo and read-only modes), added a uniform-grid spatial broad-phase index (`@hf-fig/canvas-engine`), and added fast AABB quick-reject before Bézier subdivision in vector hit testing.

---

## 2. Roadmap Alignment

- **Stage 20** — Production Hardening, Complete Agent Removal & Client-Side Performance Optimization (`Implementation Complete — Pending Owner Manual Verification`)
- **Stage 21** — Stable Release (`HF Studio v1.0.0`) (`Planned`, no Beta milestone)
- **Stage 22** — Documentation Center & Complete User Guides (`Planned` — not implemented in Stage 20)
- **Cancelled Product**: AI Design Agent is permanently cancelled (historical decision preserved; removed from active roadmap and codebase; no replacement planned).

---

## 3. Production Hardening Audit & Fixes

| Area | Finding | Resolution | File(s) |
| :--- | :--- | :--- | :--- |
| Error Leakage (5xx) | Non-production `errorHandler` and several controllers forwarded raw `err.message` or `err.details` on `>= 500` responses | Unconditionally sanitized 5xx API messages to catalog/generic messages, omitted `details` on `>= 500`, preserved safe uppercase domain codes (`CORRUPT_PAGE_DATA`), set `Cache-Control: no-store` | `apps/server/src/middleware/errorHandler.js`, `apps/server/src/controllers/{assetController,projectController,thumbnailController,webToFrameController,shareController,adminController,authController}.js` |
| Log Secret Redaction | 5xx error logs recorded raw `req.originalUrl` query strings | Added `redactSensitiveUrl()` redacting `token\|secret\|password\|passwd\|auth\|csrf\|key\|sig` query parameters before logging | `apps/server/src/middleware/errorHandler.js` |
| CSP & Workers | Missing `worker-src` directive for dedicated Web Worker offload | Added `worker-src 'self'` while preserving iframe preview compatibility (did **not** add `frame-ancestors 'none'` or `X-Frame-Options: DENY`) | `apps/server/src/middleware/auth.js` |
| Admin Error Status | `requireAdmin` forbidden page omitted explicit `statusCode: 403` | Passed explicit `statusCode: 403` | `apps/server/src/middleware/auth.js` |
| Static Exposure | `/packages` served non-JS files including `package.json`; dotfiles were not explicitly denied | Added `dotfiles: 'deny'` globally and restricted `/packages` strictly to `/^\/[a-z0-9-]+\/src\/.+\.js$/i` (returns `404` otherwise, while keeping browser ESM imports working) | `apps/server/src/app.js` |
| Runtime Timeouts & Shutdown | Missing explicit HTTP timeouts, global rejection/exception handlers, and re-entrancy-safe shutdown | Set `requestTimeout = 30_000`, `headersTimeout = 35_000`, `keepAliveTimeout = 65_000`; added `unhandledRejection`/`uncaughtException` handlers, `closeIdleConnections()` on fatal exception, 10s unref force-exit timer, and sanitized bootstrap error logging | `apps/server/src/index.js` |
| SQLite Reliability | Needed tuned temp/cache pragmas, explicit diagnostics, and passive WAL checkpoint on shutdown | Added `temp_store = MEMORY`, `cache_size = -16000`; exposed read-only `journalMode` & `busyTimeout` in `getDatabaseDiagnostics()`; added `wal_checkpoint(PASSIVE)` inside `closeDatabase()`. Zero destructive migrations | `apps/server/src/database/client.js` |
| Mutation Rate Limiting | Document save and asset/font upload endpoints lacked dedicated rate limits | Added `documentSaveRateLimiter` (180/min per user) on `PUT /api/projects/:slug/document` and `assetUploadRateLimiter` (60/min per user) on `POST /api/projects/:slug/assets` and `POST /api/projects/:slug/fonts` | `apps/server/src/routes/apiRoutes.js` |
| Client DOM Safety | `admin.js` used `innerHTML` to swap server-rendered search result fragments | Replaced with `document.importNode` + `replaceChildren` (zero `.innerHTML` sinks remaining in `admin.js`) | `apps/web/public/js/pages/admin.js` |

### Dependency Audit Summary (`bun audit`)
- **1 moderate dev/CLI advisory**: `esbuild@0.25.12, 0.18.20, 0.28.2` via `drizzle-kit > esbuild` (`GHSA-67mh-4wv8-2f99`, applies to esbuild's local dev server). HF Studio runs Express in production and does **not** expose esbuild's dev server.

### Existing Controls Verified Intact
- Parameterized SQL queries throughout (`?` placeholders; allowlist identifier quoting in maintenance scripts).
- EJS `<script type="application/json">` escaping (`.replace(/</g, '\\u003c')`).
- Async `crypto.scrypt` password hashing, HTTP-only session cookies, CSRF tokens + Origin checks, RBAC isolation (`user` / `admin` / `super_admin`), ownership isolation, Demo mode `403` write blocks, and optimistic `409 REVISION_CONFLICT` guards.

---

## 4. Complete Removal of Cancelled Agent Product

Removed:
- Tool rail tab (`data-leftnav-tab="agent"`) from `apps/web/views/partials/tool-rail.ejs` (now 2 active tabs: `Files` and `Web`).
- Sidebar panel (`#leftnav-panel-agent`, `data-agent-panel-root`, `AI Design Agent`, `Gemini API Not connected`) from `apps/web/views/partials/left-sidebar.ejs`.
- SVG symbol (`#ico-agent`) from `apps/web/views/partials/svg-sprite.ejs`.
- Dead CSS rules (`.nav-empty-*`, `.nav-status-*`, `.nav-example*`, `.nav-status-state.is-ready/.is-unavailable`) from `apps/web/public/css/editor.css`.
- Empty leftover directories `apps/web/docs-content/sections` and `apps/web/docs-content`.
- Active Agent roadmap proposals in `README.md`, `docs/ROADMAP.md`, `docs/FULL/FULL-ROADMAP.md`, `docs/PROJECT.md`, `docs/FULL/MASTER-PROJECT-CONTEXT.md`.

Updated / added regression tests:
- `tests/navigation-toolbar.test.js` — asserts 2 active tabs (`Files` & `Web`) and zero Agent markup/icon/copy.
- `tests/stage14-2-workspace-ux.test.js` — asserts `agentIdx === -1` and `filesIdx < htmlIdx`.
- `tests/stage20-hardening-perf.test.js` — verifies landing, `/demo/frame`, authenticated editor, templates, CSS, and `/api/agent*` endpoints contain zero Agent product surface (`GET /api/agent` → `404`, unauth `POST /api/agent/chat` → `403` CSRF, authed `POST /api/agent/chat` → `404`).

Repository-wide grep verified zero remaining cancelled Agent product code (unrelated matches preserved: `userAgent`, `dragenter`, HTTP `agent: false`, `magenta`, `TestAgent/1.0`, AI Studio references, Web to Frame, historical cancellation notes).

---

## 5. Client-Side Processing Architecture & Benchmark Results

### Implemented Modules
- **`packages/canvas-engine/src/spatialIndex.js`** (exported from `@hf-fig/canvas-engine`): Uniform-grid broad-phase spatial index (`buildSpatialIndex`, `querySpatialIndexPoint`, `querySpatialIndexBounds`) preserving `DEC-010` stacking order and routing degenerate extreme coordinates to `__global__`.
- **`packages/canvas-engine/src/hitTest.js`**: Fast padded AABB quick-reject in `isPointInNode()` before `hitTestVectorPath()` Bézier subdivision.
- **`apps/web/public/js/core/capabilities.js`**: Feature-based browser capability detection (`detectClientCapabilities`, zero user-agent sniffing, DPR cap for constrained devices).
- **`apps/web/public/js/core/computeWorker.js`**: Zero-DOM Web Worker handling `FINGERPRINT_DOCUMENT`, `VALIDATE_SERIALIZED_SNAPSHOT`, `COMPUTE_SPATIAL_BOUNDS`, and `CANCEL`.
- **`apps/web/public/js/core/workerClient.js`**: Reusable single-worker client with `80,000`-char offload threshold, timeout protection, cancellation, automatic synchronous fallback, and explicit `destroy()`.
- **`apps/web/public/js/core/localDraftCache.js`**: Scoped temporary IndexedDB recovery cache (`${userScope}:${documentId}`), strictly disabled in Demo and read-only modes, cleared upon confirmed server save or deduplication hit, gracefully degrading if IndexedDB is unavailable.
- **`apps/web/public/js/core/autosave.js`**: Direct JSON snapshot embedding (eliminates redundant `JSON.parse` + `JSON.stringify`), dual-32-bit FNV-1a content-fingerprint deduplication on automatic/conditional saves (synchronous for `< 80,000` chars to avoid microtask gap before `fetch()`, Worker-offloaded for `>= 80,000` chars; explicit `flush()` forces a save for backward compatibility), temporary `localDraftCache` persistence/cleanup, `409 REVISION_CONFLICT` lock preserved, and complete `destroy()` cleanup.

### Repeatable Benchmark (`node scripts/bench-stage20.js`)

Environment: `Node.js v22.24.0` (mock Canvas 2D context for render pass timing).

| Scenario | Nodes | Payload | Serialize Double-Trip (Baseline → Opt) | Serialize Direct-Embed (Baseline → Opt) | Hit Test Avg (Baseline → Opt) | Render Avg (Baseline → Opt) | Rendered (Culled) | Spatial Index Build / Query |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `small_21` | 21 | 11,882 B | 0.799 → 1.036 ms | 0.506 → **0.295 ms** | 0.0265 → 0.0304 ms | 0.669 → 0.718 ms | 21 / 21 | 0.117 ms / **0.0078 ms** |
| `medium_260` | 260 | 143,314 B | 4.900 → 4.679 ms | 2.231 → **2.433 ms** | 0.0435 → **0.0300 ms** | 1.138 → 1.297 ms | 177 / 260 | 0.463 ms / **0.0092 ms** |
| `large_1040` | 1,040 | 573,087 B | 20.957 → 20.032 ms | 9.423 → **8.842 ms** (**~2.27× faster**) | 0.0129 → 0.0145 ms | 0.842 → 1.049 ms | 186 / 1,040 | 3.930 ms / **0.0066 ms** |
| `vectors_520` | 520 | 414,998 B | 15.351 → 13.919 ms | 5.064 → **4.366 ms** (**~3.19× faster**) | **0.4198 → 0.0836 ms** (**5.02× faster, -80.1%**) | 2.656 → 3.424 ms | 186 / 520 | 1.078 ms / **0.0045 ms** |

Memory footprint (`process.memoryUsage().heapUsed`): `17.85 MB` baseline → `18.89 MB` optimized (`+1.04 MB`).

### WASM / WebGL / WebGPU Evaluation
- **Canvas 2D retained as baseline**: Viewport culling already renders only `186 / 1,040` nodes in `~1.05 ms` (well inside the `16.6 ms` 60 FPS frame budget), and `vectors_520` hit testing dropped to `0.0836 ms` via AABB quick-reject.
- **WASM / WebGL / WebGPU deferred as future candidates**: Adding a WASM toolchain or WebGPU/WebGL renderer now would introduce cross-browser fallback complexity and build tooling with no measured bottleneck on current workloads. Re-evaluate only if real profiling shows sustained frame drops on `10,000+` node documents or heavy planar Boolean operations.

---

## 6. Verification Results

- **`npm run lint` (`scripts/check-syntax.js`)**: **PASS** — `Syntax verified for 292 JavaScript modules.` (up from `282`; includes Stage 20 verification/benchmark tooling).
- **`node --test tests/stage20-hardening-perf.test.js`**: **PASS (`9/9`)**.
- **Regressions Caught & Fixed During Verification**:
  - `stage10-5-files-autosave.test.js` & `stage12-2-thumbnails.test.js`: Fixed async microtask gap before `fetch()` by hashing `< 80,000` char payloads synchronously, and kept explicit `flush()` forcing a save while `flushIfNeeded()`/`scheduleSave()` deduplicate unchanged payloads.
  - `stage11-database-persistence.test.js`: Preserved safe uppercase domain error codes (`CORRUPT_PAGE_DATA`) on 5xx JSON responses in `projectController.js` while keeping `error` sanitized and `details` omitted.
  - `workerClient.js`: Removed `timer.unref()` so timeout fallback promises settle reliably in both browser and Node runtimes.
  - `thumbnailRenderer.js` (`BUG-20-V3`): Handled async `generatePayload()` via thenable check so synchronous callers keep immediate single-flight `AbortController` semantics (`stage12-2-thumbnails.test.js` passes) while async browser callers resolve before upload (`HTTP 200` instead of `400`).
- **Full `npm test`**:
  - On Preview **`Node.js v22.24.0`**: **`387` tests — `386` PASS, `1` pre-existing FAIL, `0` new regressions** (`73,844.99 ms`).
  - On Staging **`Node.js v26.15.1`**: **`387` tests — `386` PASS, `1` pre-existing FAIL, `0` new regressions** (`49,153.33 ms`).
  - **Pre-existing failure (out of scope)**: `tests/stage18-6-image-crop-topbar.test.js:66:1` expects `package.json` `engines.node` `>=26.15.1` plus `.nvmrc`/`.node-version`, while `package.json` remains honestly at `>=22.0.0` matching the active Preview runtime `Node.js v22.24.0`. Do not bump `engines.node` above the active runtime without completing hosting migration.
- **`node scripts/db-maintenance.js check`**: **PASS** on Preview DB (`270,336` bytes, untouched, all 3 backups + `legacy-hf-fig-db` intact) — `0` null owners, `0` orphan `activePageId`s, `0` cross-user violations, `0` FK violations, `0` invalid JSON payloads.
- **`compile_applet` & `lint_applet`**: **PASS** (`Syntax verified for 292 JavaScript modules.`).

---

## 7. Real Browser Visual Verification (`HeadlessChrome/155.0.8059.12`)

Executed via zero-dependency CDP client (`scripts/lib/cdpClient.js` + `scripts/verify-stage20-browser.js`) against an isolated temporary server and SQLite database:
- **Browser**: `HeadlessChrome/155.0.8059.12` (Linux x86_64 gVisor, `/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell`).
- **Demo `/demo/frame`**: `ready: true`, `nonBlankPixels: 32,622`, `leftTabs: ["file", "html-to-design"]`, zero Agent UI/panel/icon/copy, status `"Session only · Not saved"`, nudge `0 → 1`, Undo `0`, Redo `1`, **`indexedDbNames: []`**, **`postEditIndexedDbNames: []`**, **`draftCacheCreatedAfterEdit: false`**, **`sqliteDocumentsCount: 0`**, **`sqliteUsersCount: 0`**, **`0` console/page/network/CSP errors**.
- **Authenticated HF Frame**: `ready: true`, `nonBlankPixels: 32,458`, zero Agent UI, Inspector commits (`focus` + `input` + `Enter` + `blur`: `x: 0→25`, `w: 1440→1460`, `rotation: 0→15`), real `PUT /document` autosave (`16,690` bytes, `hasSnapshot: true`, status `"Saved"`), Undo `15→0` / Redo `0→15`, reload SQLite persistence verified (`x: "25"`, `w: "1460"`, `r: "15"`), Frame ↔ Dev Mode toggle (`[data-bottom-mode="dev"]` → `?m=dev`, Dev Inspector rendered rotated `15°` frame with exact `1643.19 × 1247.21px` box size → `[data-bottom-mode="design"]`), thumbnail uploads **`3/3 HTTP 200`** (`8,972` bytes each, `hasDataBase64: true`), **`0` console/page/network/CSP errors**.
- **Live Web Worker under `worker-src 'self'` CSP**: `hasActiveWorker: true`, `hashMatch: true`, `workerElapsedMs: 17 ms`, `validationValid: true`, `spatialCount: 2`, forced fallback `fallbackMatch: true` (`fallbackUsedWorker: false`), `destroyedCleanly: true`, **`cspViolationsAfterWorker: []`**.
- **Authenticated IndexedDB `localDraftCache`**: `enabled: true`, `saved: true`, `loadedMatch: true`, `isolatedNull: true` (cross-user isolation verified), `cleared: true`, `afterClearNull: true`.
- **Responsive Geometry (`overflowX: false` & `quickZoomOverlapsToolbar: false`)**: Verified across `1440×900`, `1280×800`, `1024×768`, `768×1024`, and `390×844` (screenshots visually inspected).

### Real Bugs Discovered & Fixed in Browser Verification
| ID | Symptom | Root Cause | Fix |
| :--- | :--- | :--- | :--- |
| `BUG-20-V1` | `.canvas-quick-zoom` overlapped `.floating-bottom-toolbar` at `1024×768`, `768×1024`, and `390×844` | Both were anchored to bottom edge of narrow `.hf-fig-canvas-viewport` with no stacking breakpoint | Added `container-type: inline-size` on `.hf-fig-canvas-viewport` (`layout.css`) and repositioned `.hf-fig-canvas-viewport .canvas-quick-zoom` to `bottom: 66px` under `@container (max-width: 680px)` and `@media (max-width: 1080px)` (`share-player.css`). Verified `quickZoomOverlapsToolbar: false` across all 5 viewports |
| `BUG-20-V2` | Canvas-drawn `Hero Landing · 1440 × 900` overlapped HTML selection pill `Hero Landing` on initial load | `initViewport()` called `measureAndResize()` without syncing initial `selectionEngine.getSelectedNodeIds()` into `canvasEngine` | Added `canvasEngine.setSelectedNodeIds?.(selectionEngine.getSelectedNodeIds?.() || [])` before initial `measureAndResize()` (`viewport.js`). Visually verified clean pill with zero duplicate text |
| `BUG-20-V3` | Every thumbnail `PUT /api/projects/:slug/thumbnail` failed with `HTTP 400 INVALID_THUMBNAIL_DATA` | `createThumbnailScheduler` in `thumbnailRenderer.js` called async `generatePayload(snapshot)` without awaiting the Promise, sending `{"sourceRevision":1}` | Added thenable-safe await (`rawPayload && typeof rawPayload.then === 'function' ? await rawPayload : rawPayload`) in `thumbnailRenderer.js`. Preserves sync abort test semantics AND uploads valid `8,972`-byte thumbnails (`HTTP 200`) |

---

## 8. Real Browser Performance Benchmark (`scripts/bench-stage20-browser.js`)

Environment: `HeadlessChrome/155.0.8059.12` on Linux x86_64 gVisor (`4` vCPU, `4 GiB` RAM). Real `<canvas>` 2D + `requestAnimationFrame` + `PerformanceObserver` (`longtask`) + real Web Worker (`worker-src 'self'`). **Clearly separated from Node.js mock-canvas benchmark in Section 5.**

### Profile A — Desktop (`1440×900`, DPR `2`, CPU `1×`)
| Scenario | Nodes | Payload | Draw Avg / P95 | Est. FPS | Hit Test Avg | Spatial Build / Query | Serialize Double → Direct | FP Sync / Worker (Used) | Long Tasks (Max) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `small_21` | 21 | 11,848 B | 2.387 / 1.2 ms | 60.0 | 0.0380 ms | 0.5 / 0.0060 ms | 1.183 → **0.133 ms** (**-88.7%**) | 2.4 / 3.6 ms (`false`) | 3 (97 ms) |
| `medium_260` | 260 | 143,280 B | 2.462 / 5.3 ms | 60.0 | 0.0580 ms | 0.4 / 0.0020 ms | 4.560 → **1.600 ms** (**-64.9%**) | 0.6 / 17.5 ms (`true`) | 0 (0 ms) |
| `vectors_520` | 520 | 414,964 B | 4.815 / 7.1 ms | 60.0 | 0.2525 ms | 1.7 / 0.0017 ms | 8.840 → **4.260 ms** (**-51.8%**) | 1.9 / 23.5 ms (`true`) | 1 (105 ms) |
| `large_1040` | 1,040 | 573,003 B | 4.544 / 12.4 ms | 60.0 | 0.1708 ms | 3.7 / 0.0025 ms | 11.200 → **3.175 ms** (**-71.7%**) | 2.5 / 21.4 ms (`true`) | 1 (90 ms) |
| `stress_10000` | 10,000 | 6,064,524 B | 36.490 / 99.3 ms | 27.4 | 3.7150 ms | 21.6 / **0.0233 ms** | 155.250 → **62.100 ms** (**-60.0%**) | 31.5 / 62.3 ms (`true`) | 11 (783 ms) |

### Profile B — Constrained Emulation (`1280×720`, DPR `1`, CDP CPU `4×` Throttle — *NOT physical hardware*)
| Scenario | Nodes | Payload | Draw Avg / P95 | Est. FPS | Hit Test Avg | Spatial Build / Query | Serialize Double → Direct | FP Sync / Worker (Used) | Long Tasks (Max) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `small_21` | 21 | 11,848 B | 3.521 / 6.4 ms | 60.0 | 0.0760 ms | 2.8 / 0.0233 ms | 1.533 → **0.617 ms** (**-59.8%**) | 2.5 / 2.5 ms (`false`) | 1 (72 ms) |
| `medium_260` | 260 | 143,280 B | 8.083 / 19.2 ms | 60.0 | 0.3313 ms | 4.1 / 0.0080 ms | 23.420 → **12.900 ms** (**-44.9%**) | 1.9 / 22.0 ms (`true`) | 3 (256 ms) |
| `vectors_520` | 520 | 414,964 B | 16.155 / 33.4 ms | 60.0 | 1.0208 ms | 12.5 / 0.0217 ms | 72.760 → **35.060 ms** (**-51.8%**) | 13.2 / 34.2 ms (`true`) | 18 (710 ms) |
| `large_1040` | 1,040 | 573,003 B | 11.417 / 22.0 ms | 60.0 | 0.9175 ms | 9.6 / 0.0008 ms | 78.575 → **18.600 ms** (**-76.3%**) | 10.7 / 46.0 ms (`true`) | 2 (551 ms) |
| `stress_10000` | 10,000 | 6,064,524 B | 156.110 / 339.3 ms | 6.4 | 18.8983 ms | 50.2 / **0.0283 ms** | 704.700 → **278.100 ms** (**-60.5%**) | 143.8 / **98.8 ms** (`true`) | 11 (3,579 ms) |

- **Autosave dedupe simulation (10 ticks: 5 unchanged / 5 mutated)**: Saves **50.0%** of bytes (`60.6 MB → 30.3 MB` on `stress_10000`, `5.73 MB → 2.87 MB` on `large_1040`).
- **CSP violations / errors**: `0` / `0`.
- **Transparent Comparison vs Node.js Benchmark (Section 5)**:
  - Real Chromium V8 direct-embed speedup is **44.9%–88.7% faster** across every scenario (stronger than Node.js mock timings).
  - At `10,000` nodes, `spatialIndex` point query is **159× faster** on desktop (`0.0233 ms` vs `3.715 ms`) and **668× faster** under `4×` CPU throttling (`0.0283 ms` vs `18.898 ms`).
  - On `143–573 KB` payloads, cold Web Worker spawn (`17.5–46 ms`) is slower wall-clock than sync FNV-1a (`0.6–13.2 ms`), though on `stress_10000` constrained `4×` CPU the Worker is **both faster (`98.8 ms` vs `143.8 ms`) and non-blocking**.
  - **Known measurement limitations**: (1) `performance.memory.usedJSHeapSize` stayed quantized at `9.54 MB` in HeadlessChrome 155 (Chromium memory reporting quantization; does not prove zero allocation). (2) Constrained profile is software CDP `4×` CPU throttling on Linux gVisor, not physical low-RAM mobile/tablet devices or real Safari/Firefox engines.

---

## 9. Node.js 26.15.1 Hosting Audit, Staging Verification & Migration Runbook

### Hosting Capability Audit
- **Google AI Studio Preview**: Platform-controlled `GOOGLE_RUNTIME=nodejs22`, active runtime **`Node.js v22.24.0`**. It **cannot** be upgraded to `v26.15.1` inside Preview, and `package.json` `engines.node` remains honestly `>=22.0.0` (never faked to satisfy `tests/stage18-6-image-crop-topbar.test.js:66`).

### Isolated Staging Verification (`Node.js v26.15.1`)
- Downloaded official `node-v26.15.1-linux-x64.tar.gz` into `/tmp/node26-staging` and verified official SHA-256 (`1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd: OK`).
- Verified live staging server process on port `3026` with isolated staging DB (`/tmp/hf-studio-staging-db/hf-studio.sqlite`) and staging storage:
  - Runtime: **`v26.15.1`**, ABI **`147`**, V8 **`14.6.202.34-node.59`**, OpenSSL **`3.5.10`**, `linux-x64`.
  - Native module **`better-sqlite3`**: Loaded cleanly with **`SQLite 3.54.1`**, `journal_mode: wal`, `busy_timeout: 5000`, `foreign_keys: 1`, `synchronous: 1`.
  - `GET /api/health`: `200`, `runtime.nodeVersion: "v26.15.1"`, `appliedMigrations: 6`, `tableCount: 10`, CSP includes `worker-src 'self'`, `X-Content-Type-Options: nosniff`.
  - Security & routes: `/packages/canvas-engine/src/index.js` → `200`, `/packages/canvas-engine/package.json` → `404`, `/static/js/core/computeWorker.js` → `200`, Demo `/api/demo/{save,assets,thumbnail}` → `403`, missing CSRF → `403`.
  - `npm run lint` (`v26.15.1`): **PASS (`292` JS modules)**.
  - `node scripts/db-maintenance.js check` (`v26.15.1`, staging DB): **PASS** (`0` FK violations, `0` invalid JSON, `0` consistency errors).
  - Full `npm test` (`v26.15.1`): **`386/387` PASS** (sole failure: `tests/stage18-6-image-crop-topbar.test.js:66` expecting `engines.node >=26.15.1`).

### Production Deployment, Backup & Rollback Procedure (Target Node.js 26.15.1 Host)
1. **Pre-cutover Backup**: Run `npm run db:backup` on the current host, verify `.manifest.json` checksum, copy backup + `storage/assets` + `storage/thumbnails` to off-host storage.
2. **Provision Staging/Target Host**: Install Node.js `v26.15.1` (SHA-256 verified), set `NODE_ENV=production`, `PORT`, `HF_STUDIO_DB_PATH`, `HF_STUDIO_STORAGE_DIR`, `HF_STUDIO_BACKUP_DIR`, and session/origin env vars. Run `npm ci` (or `bun install --frozen-lockfile`) so `better-sqlite3` matches ABI `147`.
3. **Pre-flight Validation**: Run `node -v` (confirm `v26.15.1`), `npm run lint`, `npm test`, and `node scripts/db-maintenance.js check` against a copied snapshot of the production DB. Only after production host runs `v26.15.1` should `package.json` `engines.node` be updated to `>=26.15.1` (along with `.nvmrc` and `.node-version`).
4. **Cutover**: Put reverse proxy in brief maintenance mode, run final passive/truncate WAL checkpoint (`closeDatabase()` via graceful `SIGTERM`), sync DB + storage, start `node apps/server/src/index.js`, confirm `GET /api/health` returns `runtime.nodeVersion: "v26.15.1"`, verify login, save, thumbnail `200`, and Demo `403`, then reopen traffic.
5. **Rollback**: Stop the `v26.15.1` process, restore the pre-cutover `v22` backup snapshot (only if incompatible writes occurred) and storage directory, switch reverse proxy back to the `Node.js v22.24.0` instance, and verify `GET /api/health` + `db-maintenance.js check`.

---

## 10. Sign-off Status

**`Implementation Complete — Pending Owner Manual Verification`**. Remaining blockers before marking Stage 20 `Approved` and starting Stage 21 (`HF Studio v1.0.0`):
1. Owner manual review of the updated UI screenshots / live Preview UX across physical devices (mobile/tablet/desktop) and non-Chromium browsers (Safari/Firefox).
2. Provisioning an external production/staging host running **`Node.js v26.15.1`** (Preview remains `v22.24.0`) and updating `engines.node` / `.nvmrc` / `.node-version` only after cutover.
3. Resolving the single dev-only `esbuild` advisory when `drizzle-kit` upgrades upstream.

Stage 20 is **not** marked `Approved` pending owner approval. Stage 21 (`HF Studio v1.0.0`) and Stage 22 (`Documentation Center`) remain `Planned`.
