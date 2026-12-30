# STAGE 23 — Files, Sharing, Admin & HF Frame Responsive Refinement

- **Release:** `HF Studio v1.0.0`
- **Status:** `Implementation Complete — Pending Owner Verification`
- **Date:** `2026-12-30`
- **Scope:** Files (`/files`, `/files/*`), Sharing (`/share`, `/share/*`), HF Frame & Prototypes (editor, Dev Mode, modals, preview/player), and Admin (`/admin`, `/admin/*`).
- **Constraints Preserved:** Zero global redesign; zero changes to landing page (`/`), Documentation Center (`/docs`, `/docs/*`), authentication pages (`/login`, `/register`, `/contact`, `/forgot-password`, `/reset-password`, `/setup`), error pages, DB schema/migrations, RBAC, CSRF, session handling, or npm dependencies.

## 1. Summary of Responsive Changes

### A. Files & Settings (`/files`, `/files/*`)
- Added shared, CSP-clean slide-over drawer controller (`apps/web/public/js/components/workspaceDrawer.js`) with backdrop scrim, close button, Escape key handling, focus restoration, and desktop resize auto-close.
- Updated `workspace-sidebar.ejs`, `workspace-explorer.ejs`, `files.ejs`, `settings.ejs`, `products/frame.ejs`, `files.js`, and scoped Stage 23 rules in `site.css`:
  - Sidebar collapses to an accessible mobile/tablet drawer (`<= 960px`).
  - Header and filter/sort toolbars wrap cleanly without clipping across `360px`–`1440px`.
  - List view transforms into readable stacked cards below `680px` using CSS `::before` labels (`td:nth-child(4)::before { content: 'Type'; }`), preserving bare `<td>Folder</td>` / `<td>HF Frame</td>` SSR output contracts.
  - Modals clamp cleanly inside dynamic viewport bounds (`100dvh`) with internal scrolling and wrapping footers.
  - Added `prefers-reduced-motion: reduce` guards.

### B. Admin Console (`/admin`, `/admin/*`)
- Applied the shared `workspaceDrawer.js` mobile drawer pattern across all 11 Admin routes (`admin-sidebar.ejs`, `admin.js`, `admin.css`, and all `admin-*.ejs` pages).
- Added `.adm-responsive-table` + `data-label` stacked mobile card layout for data tables (`users`, `super-admins`, `registration-requests`, `messages`, `password-recovery-requests`).
- Kept the Dashboard KPI strip as a compact `2×2` grid on mobile (`<= 560px`) and aligned `.adm-queue-row` status/chevron pairs on one scan line with `white-space: nowrap; flex-shrink: 0;`.
- Preserved all RBAC, CSRF, session, audit logging, and backend logic untouched.

### C. HF Frame Editor, Dev Mode & Modals
- Added mutually exclusive `<= 900px` mobile slide-over drawers for Left Sidebar and Right Inspector (`index.ejs`, `topbar.ejs`, `left-sidebar.ejs`, `right-inspector.ejs`, `workspaceLayout.js`), complete with scrim, close buttons, Escape handling, and automatic left-drawer opening when selecting a left-rail tab on narrow screens.
- Guarded `document?.addEventListener?.` / `removeEventListener?.` in `workspaceLayout.js` for lightweight unit-test DOM mocks.
- Fixed cascade ordering in `editor.css` so `.workspace-toggle-btn` hides cleanly at `<= 900px` (avoiding overlap over the horizontal ruler while keeping desktop collapse behavior untouched).
- Fixed cascade ordering in `site.css` (loaded after `editor.css` for `cssScope: 'editor'`) by scoping `.hf-fig-topbar .autosave-indicator { display: none; }` at `<= 640px`, eliminating title/badge collision on narrow mobile viewports.
- Updated `bottomToolbar.js` to account for stacked quick-zoom layout on narrow viewports.
- Constrained `.context-menu`, `.toolbar-group-menu`, `.toolbar-overflow-menu`, `.hf-fig-modal`, `.share-dialog`, `.wtf-modal`, and `.font-manager-modal` within `100vw` / `100dvh` with internal scrolling.
- Refined Dev Mode narrow stacked layout inside `@media (max-width: 740px)` in `developer-mode.css` without altering desktop Dev Mode.

### D. Sharing & Prototypes (`/share`, `/share/*`, Preview & Player)
- Added mutually exclusive `<= 900px` mobile drawers + scrim to standalone `share-view.ejs` / `shareView.js` (and removed unused `rightInspectorEl` variable).
- Added mobile flows overlay drawer + scrim + auto-collapse on `<= 768px` to `prototype-player.ejs` / `prototypePlayer.js`.
- Lowered minimum fit/overlay clamp bounds (`160px` stage floor, `120×100` overlay floor) and responsive viewport padding in both `prototypePlayer.js` and `prototypePreview.js`.
- Fixed source-order cascade in `share-player.css` by placing `.proto-player-topbar` responsive wrapping rules after the base `height: 46px` declaration so wrapped controls (`Back`, `Restart`, `Fit to screen`, `Copy link`, `Open design`) are never clipped beneath `.proto-player-body`.
- Added `prefers-reduced-motion: reduce` guards.

## 2. Verification Results

- **Syntax Check (`npm run lint`)**: **`305` JS modules** syntax clean.
- **Stage 23 Automated Test (`tests/stage23-responsive.test.js`)**: **`3/3` PASS** (strict CSP check across 23 scoped EJS templates, drawer hook contracts, cascade isolation & `prefers-reduced-motion`, prototype dimension clamps, and live SSR checks across Files, Admin, HF Frame, Sharing, Prototype, and public out-of-scope routes).
- **Targeted Regression Checks**:
  - `tests/stage10-8-files-workspace.test.js`, `tests/stage10-10-multiselect-url-identity.test.js`, `tests/stage12-2-thumbnails.test.js`, `tests/stage14-4-multi-product-workspace.test.js`, `tests/stage23-responsive.test.js`: **`43/43` PASS**.
  - `tests/workspace-panels.test.js`: **`4/4` PASS**.
- **Full Suite (`npm test`)**: **`403/404` PASS** (sole failure: pre-existing Stage 18.6 `engines.node` check expecting `>=26.15.1` while Preview `package.json` uses `>=22.0.0` on active `Node.js v22.24.0`).
- **Headless Chromium CDP Audit**:
  - Tested **`129` route × viewport checks** across `1440×900`, `1280×800`, `1024×768`, `820×900`, `768×1024`, `560×800`, `430×932`, `390×844`, and `360×800`.
  - Verified **`0` horizontal overflows**, **`0` CSP violations**, **`0` clipped modals**, **`0` console errors**, and **`0` uncaught page exceptions**.
  - Visually inspected desktop, tablet, and mobile screenshots including post-fix checks for `admin-dash` (`360px`), `frame-editor` (`360px`), `share-dialog` (`360px`), `dev-mode` (`360px`), `proto-player` (`390px`), `share-view` owner (`390px`), and `share-view` guest (`360px`).
  - Out-of-scope routes (`/`, `/docs`, `/login`, `/register`, `/contact`) passed overflow and CSP checks with zero regressions.

## 3. Transparent Limitations & Pre-Existing Notes

- **External Design References:** The external reference URLs listed in the brief (`https://design.yaps.ai/docs/principles`, `https://open-design.ai/craft/anti-ai-slop/`, `https://designmd.ai/chef/shopvibe`, `https://en.wikipedia.org/wiki/Signs_of_AI_writing`) were not fetched or verified directly in this session. Refinement relied on core responsive UI3 Dark design principles (hierarchy, deliberate adaptation, readability, touch targets, restrained decoration, and minimal text clutter).
- **Pre-existing Unauthenticated Probe:** During the logged-out guest `/share/:userId/view/frame/:docId` browser check, Chromium recorded one `HTTP 401` on `/api/web-to-frame/status` (expected unauthenticated access boundary; unrelated to Stage 23 responsive layout).
- **Pre-existing Baseline Test:** Stage 18.6 `engines.node` check (`>=26.15.1` vs `>=22.0.0`) remains untouched per scope boundaries.
- **Owner Sign-off Pending:** Real-device touch verification and explicit owner approval are pending before updating status to `Approved`.
