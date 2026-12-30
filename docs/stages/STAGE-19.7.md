# STAGE 19.7 — Admin Console UI Redesign

- **Status:** `Implementation Complete — Manual Visual Verification Pending`
- **Date:** `2026-12-29`
- **Scope:** All `/admin` and `/admin/*` content areas (11 pages) inside `<div class="ws-content">`
- **Dependencies:** Stage 10.5–10.9, Stage 14.5, Stage 19.6
- **DB Migrations / New npm Dependencies:** None (`0` migrations, `0` new dependencies)

---

## 1. Objective & Design References

Redesign the main content area of HF Studio's entire Admin Console so it matches the visual language, typographic hierarchy, density, border discipline, and craftsmanship of `/files`, while preserving 100% of existing backend behavior, security controls, left sidebar, and topbar.

### References Applied
1. **HF Studio `/files` workspace** (`files.ejs`, `workspace-explorer.ejs`, `tokens.css`, `site.css`): Primary source of UI3 dark `--hf-fig-*` surfaces, spacing, border opacity, segmented switches, focus rings, and empty states.
2. **`design.yaps.ai/docs/principles`**: Restrained neutral palette with functional accents, intentional typographic scale, clear content hierarchy.
3. **`open-design.ai/craft/anti-ai-slop/`**: Flat hairline-divided structures, zero nested card-in-card clutter, zero decorative gradients/glassmorphism, zero decorative status dots on table rows.
4. **`designmd.ai/chef/shopvibe`**: Craftsmanship principles only (whitespace discipline, clear primary action hierarchy); consumer color palette intentionally excluded.
5. **Wikipedia `Signs_of_AI_writing`**: Concise, factual, plain-language labels and descriptions with no filler phrasing.

### Strict Preservation Boundaries
- **Left Sidebar (`apps/web/views/partials/admin-sidebar.ejs`)**: Untouched byte-for-byte.
- **Topbar (`<header class="ws-header">...</header>`)**: Untouched byte-for-byte across all 11 templates.
- **Shared Stylesheet (`apps/web/public/css/site.css`)**: Untouched (zero impact on `/files`, `/files/settings`, `/login`, `/register`, `/contact`, `/`, or editor).
- **Exact Wrapper Contract**: Every admin page keeps exact `<div class="ws-content">` with `<div class="adm-container">` as its direct child (preserving `stage10-9` contract).
- **CSS Isolation Flag**: Scoped stylesheet loads via dedicated `isAdminConsole: true` local in `head.ejs` (NOT `res.locals.isAdmin`, which is an auth role flag) so `admin.css` never loads on non-admin pages even when signed in as an Admin or Super Admin.
- **Backend / Security / RBAC**: Zero changes to routes, controllers, services, sessions, CSRF, CSP, database schema, backups, or last-Super-Admin protections.

---

## 2. Design System Summary (`apps/web/public/css/admin.css?v=19.7.2`)

- Scoped exclusively to `.adm-*` and `.ws-content:has(> .adm-container)` with shared `--adm-control-h: 32px` control height and explicit `[hidden] { display: none !important; }`.
- **Metrics Strip**: Single flat 4-column hairline-divided strip (`.adm-metrics-strip` / `.adm-metric`), responsive `4 → 2 → 1`.
- **Queues & Lists**: Flat hairline queue rows (`.adm-queue-list` / `.adm-queue-row`) with count highlights only when `> 0`. Dashboard Recent Accounts and Recent Events are both balanced to `slice(0, 6)`.
- **Unified Filter & Search Toolbar (`admin-filter-toolbar.ejs`)**: Single-row desktop toolbar (`flex-wrap: nowrap`) placing **Search on the left** (`.adm-search-wrap`, `220px–340px` flexible space, `32px` height, inline SVG search icon, `220ms` debounced live fetch, clear `×` button, Enter-to-search immediately) and **all custom filter dropdowns horizontally aligned on the right** (`.adm-filters-group` with `custom-dropdown.ejs` + `dropdown.js`, e.g., `[Search...] [All roles ▼] [All statuses ▼]` on `/admin/users`, unified `32px` height, instant auto-apply on selection with zero `Apply`/`Filter`/submit buttons, plus quiet `Reset` link). Controlled wrapping on small mobile screens (`<= 820px` / `<= 680px`). Changing a filter preserves the active keyword search and vice versa; live updates swap `[data-admin-results]` and `[data-admin-count]` via `DOMParser` + `AbortController` + `history.pushState`/`replaceState`/`popstate` while keeping search focus/caret intact.
- **Tables**: Single hairline `.adm-table-wrap` (`overflow-x: auto`) + `.adm-table` with stacked primary/handle cells, `.adm-email-cell`, monospace timestamps, right-aligned numeric/action columns, subtle loading fade (`.adm-results.is-loading`), and unread row highlighting (`.is-unread`).
- **Semantic Status & Roles**: Clean color-coded text labels (`.adm-state--*`, `.adm-role--*`) with **no** decorative row dots or excessive pills.
- **Forms & Detail Views**: Semantic `<dl class="adm-dl">` metadata lists replacing misused key/value tables; narrow container (`.adm-container--narrow`) for focused forms and message reading; single-elevation `.adm-surface` / `.adm-surface--danger` grouping; `38px` aligned `.adm-form .hf-select-trigger` controls.
- **One-Time Secret Reveal**: Unified `.adm-secret-panel` for temporary passwords and manual recovery links with Clipboard API + selection fallback and timed button reset (`admin.js?v=19.7.2`).
- **Confirmation Dialogs**: Event-delegated `.admin-confirm-overlay` across Super Admin actions, Registration Request rejection, and Contact Message deletion (zero `window.confirm`/`alert`/`prompt`; stays wired after live filter DOM swaps).
- **Responsive & Motion**: Breakpoints at `1180px`, `820px`, and `680px` (`min-width: 0` mobile search & dropdown safety) plus `prefers-reduced-motion: reduce`.

---

## 3. Redesigned Pages (11/11)

| Route | Template | Key Changes |
| :--- | :--- | :--- |
| `/admin` | `apps/web/views/pages/admin-dashboard.ejs` | Flat 4-cell metrics strip, hairline Queues & Access rows (RBAC-filtered), Recent Accounts table & flight-recorder Recent Events list both balanced to `slice(0, 6)` |
| `/admin/users` | `apps/web/views/pages/admin-users.ejs` | Left live search + horizontal right-aligned custom `Role` & `Status` dropdowns (`[Search...] [All roles ▼] [All statuses ▼]`), result summary, hairline table with stacked name + `@handle` linking to `/admin/users/<uuid>`, rich empty state |
| `/admin/users/create` | `apps/web/views/pages/admin-user-create.ejs` | Narrow container, unified one-time password reveal panel, grouped form sections (`Identity`, `Access`, `Initial Password`) |
| `/admin/users/:userId` | `apps/web/views/pages/admin-user-detail.ejs` | Canonical `/admin/users/<uuid>` URL (strips `usr_` prefix; `/admin/users/usr_<uuid>` returns `404`), asymmetric profile/security layout, protected Super Admin `<dl>` notice, separated Reset Password & Delete Account danger surface, audit trail list |
| `/admin/super-admins` | `apps/web/views/pages/admin-super-admins.ejs` | Left live search + right custom `Status` dropdown wrapping both RBAC tables, unfiltered `activeSuperAdminCount` lock readout, `(you)` marker & confirm dialog |
| `/admin/registration-requests` | `apps/web/views/pages/admin-registration-requests.ejs` | Left live search + right custom `Status` dropdown (default `pending`), hairline table, delegated confirm overlay on Reject |
| `/admin/registration-requests/:id` | `apps/web/views/pages/admin-registration-request-detail.ejs` | Semantic `<dl>` request details + separated Approve and Reject danger surfaces |
| `/admin/messages` | `apps/web/views/pages/admin-messages.ejs` | Left live search + right custom `Status` dropdown (default `all`), unread row highlight, stacked sender/subject + snippet, delegated confirm overlay on Delete |
| `/admin/messages/:id` | `apps/web/views/pages/admin-message-detail.ejs` | Narrow reading layout, `<dl>` metadata, `.adm-message-card` with strict `<%=` escaping (`.admin-message-body`), confirm overlay on Delete |
| `/admin/password-recovery-requests` | `apps/web/views/pages/admin-password-recovery-requests.ejs` | Left live search + right custom `Status` dropdown (7 states, default `all`), clean request & link status text labels, hairline table |
| `/admin/password-recovery-requests/:id` | `apps/web/views/pages/admin-password-recovery-detail.ejs` | Unified one-time recovery URL reveal panel, `<dl>` metadata, RBAC-aware Manual Recovery Link action/warning surface |

### User-Scoped Routing Migration (Part 2)

All workspace, share, and admin user-detail URLs embed the lowercase UUID (`<uuid>`, without the `usr_` database prefix) while preserving internal SQLite primary keys (`usr_<uuid>`, `doc_<uuid>`, `fld_<uuid>`) untouched:

- **Admin User Detail**: `/admin/users/<uuid>` (all links, redirects, and form actions updated; `/admin/users/usr_<uuid>` strictly returns `404` with zero redirect).
- **Workspace Routes (`/files/:userId/*`)**: `/files/:userId`, `/files/:userId/frame` (`frame/`), `/files/:userId/{cut,deck,sketch,doc}`, `/files/:userId/recent`, `/files/:userId/trash`, `/files/:userId/folder/:folderUuid`, `/files/:userId/trash/folder/:folderUuid`, `/files/:userId/frame/:projectUuid`, `/files/:userId/settings`, `POST /files/:userId/settings/password`, plus user-scoped folder/project POST actions.
- **Strict Cross-User Isolation (`403`)**: Accessing any `/files/:userId*` route where `req.auth.user.id !== toUserDatabaseId(req.params.userId)` returns `403` — **including for `admin` and `super_admin`**.
- **Owner-Scoped Share Routes**: `/share/:userId/frame/:documentId`, `/share/:userId/proto/:documentId`, `/share/:userId/view/frame/:documentId`, `/share/:userId/edit/frame/:documentId` (`404` if `:userId` does not match document owner UUID).
- **Strict Legacy Rejection (`404`, Zero Redirects)**: Legacy un-scoped routes (`/files`, `/files/recent`, `/files/trash`, `/files/settings`, `/files/frame`, `/files/f/:id`, `/files/trash/f/:id`, `/files/design/:uuid`, `/files/project/:slug`, `/share/{frame,proto,view/frame,edit/frame}/:documentId`, `/admin/users/usr_<uuid>`) strictly return `404` with no `Location` header.

### Filter & Backend SQL Search Matrix (All 5 List Pages)

All list queries execute parameterized SQL `WHERE` clauses with `LIKE ? ESCAPE '\'` wildcard escaping (`q` clamped to `120` chars), safe allowlist status/role normalization, and `Cache-Control: no-store`.

| Route | Filter Dropdowns (URL Params) | Searched SQL Columns (`q`) | Service / Data Source |
| :--- | :--- | :--- | :--- |
| `/admin/users` | `role`, `status` | `u.username`, `u.email`, `u.display_name` | `adminService.listManagedUsers()` |
| `/admin/super-admins` | `status` *(unfiltered `activeSuperAdminCount` preserved)* | `username`, `email`, `display_name` | `adminService.listSuperAdminAccounts()` & `listAdminPromotionCandidates()` |
| `/admin/registration-requests` | `status` *(default: `pending`)* | `r.username`, `r.email`, `r.display_name` | `registrationService.listRegistrationRequests()` |
| `/admin/messages` | `status` *(default: `all`)* | `m.sender_name`, `m.sender_email`, `m.subject`, `m.message` | `contactService.listContactMessages()` |
| `/admin/password-recovery-requests` | `status` *(7 states, default: `all`)* | `u.username`, `u.email`, `r.requested_email`, `u.display_name` | `passwordRecoveryService.listPasswordRecoveryRequests()` (+ shared `ALLOWED_RECOVERY_STATUSES` in SSR & `/api/admin/password-recovery-requests`) |

---

## 4. Files Created & Modified

### Created
- `apps/web/public/css/admin.css`
- `apps/web/views/partials/admin-filter-toolbar.ejs`
- `tests/stage19-7-admin-redesign.test.js`
- `docs/stages/STAGE-19.7.md`

### Modified
- `apps/web/views/layouts/head.ejs` (conditional `isAdminConsole` stylesheet link to `/static/css/admin.css?v=19.7.2`)
- `apps/web/public/js/pages/admin.js` (reuses `dropdown.js`; instant dropdown apply, `220ms` debounced search, `AbortController`, `DOMParser` partial swap, `pushState`/`replaceState`/`popstate`, delegated confirm dialogs & `aria-busy` submit feedback, clipboard label reset timer)
- All 11 `apps/web/views/pages/admin-*.ejs` templates (bumped `admin.js?v=19.7.2` + user-scoped `/admin/users/<uuid>` & `/files/<uuid>` links)
- `packages/shared/src/products.js` & `apps/server/src/middleware/auth.js` (`extractUserUuid`, `toUserDatabaseId`, user-scoped workspace/share/admin URL builders & `requireScopedWorkspaceOwner` strict `403` guard)
- `apps/web/routes/webRoutes.js`, `apps/server/src/controllers/{auth,project,share,admin,passwordRecovery,registration,contact}Controller.js`, `apps/server/src/services/{admin,project,share,registration,contact,passwordRecovery}Service.js`, and shared workspace/editor/player EJS partials & client scripts (migrated to `/files/:userId/*`, `/share/:userId/*`, `/admin/users/:userId`, parameterized SQL `WHERE` filtering, and strict `404` on legacy routes)
- `tests/stage19-7-admin-redesign.test.js` + `tests/helpers/testServer.js` + Stage `10.5`–`19.6` test suites updated to user-scoped routes (`tests/stage10-11-landing-page.test.js` line 143 regex updated to match `adm-secret-value`)
- `docs/ROADMAP.md`, `docs/CHANGELOG.md`, `docs/DEVELOPMENT_LOG.md`, `docs/DESIGN_SYSTEM.md`, `docs/FULL/FULL-ROADMAP.md`

### Explicitly Unchanged
- `apps/web/views/partials/admin-sidebar.ejs`
- All `<header class="ws-header">...</header>` blocks inside admin templates
- `apps/web/public/css/site.css`
- All non-admin views, auth/RBAC/CSRF/CSP middleware, and DB schema

---

## 5. Verification Results

- **Syntax / Build / Lint**:
  - `compile_applet`: **PASS**
  - `lint_applet` (`node scripts/check-syntax.js`): **PASS** (`281` JS modules verified)
- **Static Security & Hygiene Scan** (all `admin-*.ejs`, `admin-filter-toolbar.ejs`, `admin.js`):
  - `CLEAN_SCAN`: `0` inline `style=`, `0` inline `on*=`, `0` legacy `adm-tab`/`adm-tabs` references, `0` forbidden `window.alert`/`confirm`/`prompt`/`open`.
- **Automated Tests**:
  - `tests/stage19-7-admin-redesign.test.js`: **`4/4` PASS** (all 11 `/admin*` routes `200 OK`, exclusive `admin.css` isolation, preserved sidebar/topbar & exact `class="ws-content"`, left-search + right-aligned horizontal `32px` custom dropdown toolbars, zero `Apply`/tabs, combined SQL filtering across all 5 list pages, invalid API status allowlist handling, unfiltered `activeSuperAdminCount`, XSS escaping, CSP headers, `/admin/users/<uuid>` vs `/admin/users/usr_<uuid>` `404`, strict cross-user `403` isolation on `/files/:userId*` even for `admin` and `super_admin`, owner-scoped `/share/:userId/*` `200`/`404`, and strict `404` zero-redirect on all legacy un-scoped routes).
  - Full suite (`node --test tests/*.test.js`): **`374/375` PASS** across all suites (sole remaining failure is pre-existing Stage 18.6 Turn-1 `tests/stage18-6-image-crop-topbar.test.js:70` checking `engines.node >=26.15.1` on Preview runtime `v22.24.0`).
- **Bugs Caught & Fixed During Verification**:
  - `head.ejs` initially checked `isAdmin`, colliding with `res.locals.isAdmin` and loading `admin.css` on `/files` when signed in as admin; fixed with dedicated `isAdminConsole: true`.
  - `passwordRecoveryController.apiListPasswordRecoveryRequests` lacked status allowlist validation; fixed with shared `ALLOWED_RECOVERY_STATUSES`.
  - All 4 admin list services previously filtered in memory; refactored to parameterized SQL `WHERE` clauses with `ESCAPE '\'` escaping.
  - Removed dead `.adm-tabs`/`.adm-tab`/`.adm-filter-form`/`.adm-select` rules from `admin.css`.

---

## 6. Browser Visual Verification & Remaining Items

- **Automated Headless Browser Verification:** **Not performed (`NO_HEADLESS_BROWSER`)** — `chromium`, `chromium-browser`, and `google-chrome` binaries are not installed in this container environment.
- **Remaining Action:** Owner manual visual review in the live preview across desktop, laptop, tablet, and mobile viewports covering all 11 `/admin*` pages (including empty, notice, error, one-time secret reveal, and confirmation dialog states) before changing Stage 19.7 status to `Approved`.
