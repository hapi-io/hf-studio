# HF Studio — Project Overview

*(Umbrella platform **HF Studio** featuring **HF Frame**; previously **HF Fig** prior to Stage 14.3 and **Figmi** prior to Stage 03)*

## Overview
**HF Studio** is an independently engineered creative workspace platform whose public homepage lives at `/`. Its first available application is **HF Frame** (formerly **HF Fig**), a web-based vector and interface design editor inspired by Figma's UI3 dark workspace. Planned suite applications (`HF Deck`, `HF Sketch`, `HF Doc`, `HF Cut`) are listed strictly as **`Coming soon`** and are not implemented.

## Brand Hierarchy
- **HF Studio** — Umbrella platform and public-facing brand (`/`, unified `/files` All Projects hub, separate logo `/assets/hf-studio-logo.png`).
- **HF Frame** — Available design editor (`/files/frame/` workspace, `/files/frame/:uuid` canonical editor, separate logo `/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png`).
- **Future Products (`Coming soon`, not implemented)**: `HF Cut` (`/files/cut/`), `HF Deck` (`/files/deck/`), `HF Sketch` (`/files/sketch/`), `HF Doc` (`/files/doc/`).

## Main Objectives
- Deliver a self-hosted creative workspace under **HF Studio**, led by **HF Frame**'s UI3 dark editor layout, interaction patterns, and workflow responsiveness.
- Render all server-side HTML through **EJS** templates served by **Express.js**.
- Power all frontend interactivity using modular **Vanilla JavaScript ES Modules**, **HTML5**, **CSS3**, **SVG**, and **HTML Canvas** with zero frontend build tools or frameworks.
- Maintain a framework-agnostic normalized **Document Engine** (`packages/document-engine/`) shared directly between Express server routes and native browser ES Modules.
- Persist user accounts, sessions, folders, document metadata, pages, audit logs, and binary asset references in **SQLite (`better-sqlite3`)** via **Drizzle ORM** and local filesystem storage.

## Fixed Technology Stack
- **Runtime**: Node.js `v22.24.0` active in AI Studio Preview (`engines.node >= 22.0.0`, `better-sqlite3 13.2.0`); target STB HG680P ARM/Linux runs **`Node.js 26.15.1`** (full `v1.0.0` app execution on physical HG680P hardware pending owner verification).
- **Backend**: Express.js 4 (JavaScript ES Modules)
- **View Engine**: EJS 7 (server-side HTML rendering)
- **Frontend**: HTML5, CSS3 (custom CSS variables, no CSS frameworks), Vanilla JavaScript ES Modules, SVG, HTML Canvas
- **Database**: SQLite (`better-sqlite3`) + Drizzle ORM + versioned SQL migrations (`drizzle-kit`, 4 applied migrations `0000`–`0004`)
- **Storage**: SQLite (`/app/applet/storage/hf-studio.db`) + local filesystem (`storage/documents`, `storage/assets`, `storage/thumbnails`, `storage/backups`). For self-hosted deployment, configure `HF_STUDIO_DB_PATH` and `HF_STUDIO_STORAGE_DIR` on persistent volumes decoupled from container lifecycle (legacy `HF_FIG_*` / `FIGMI_DB_PATH` fallbacks supported; see [docs/DATABASE.md](./DATABASE.md)).

## Project Constraints
- Must run on a single port (`3000`) directly via `node server.js`.
- **Prohibited technologies**: React, Vue, Angular, Svelte, Next.js, Nuxt, Astro, Vite, Webpack, Tailwind CSS, Bootstrap, jQuery, or any frontend framework/build tool.
- Must progress incrementally stage-by-stage with user approval between stages.
- Every functional control must perform a real action; visual placeholders must be clearly distinguished from implemented engine features.

## Current Development Status (`package.json: 1.0.0`, 2026-12-30)
- **Approved**: `STAGE 00` through `STAGE 14.1`, [`STAGE 14.3`](./stages/STAGE-14.3.md) through [`STAGE 14.8`](./stages/STAGE-14.8.md), [`STAGE 16.2`](./stages/STAGE-16.2.md)–[`STAGE 16.4`](./stages/STAGE-16.4.md), and [`STAGE 17 — QUALITY ASSURANCE`](./stages/STAGE-17.md).
- **Ready for Review**: `STAGE 14.2 — WORKSPACE UX REFINEMENT` (`0.15.0`).
- **Implementation Partially Complete — Runtime Migration Pending**:
  - [`STAGE 18.6`](./stages/STAGE-18.6.md) (Image Editing & Crop Tools + Top Navigation Refinement; Preview runtime `v22.24.0` vs target `26.15.1` coexists cleanly via `engines.node >= 22.0.0`).
- **Implementation Complete — Manual Visual Verification Pending (`15`–`19.8`)**:
  - [`STAGE 15`](./stages/STAGE-15.md) *(incl. `15.8` & `15.9`)*, [`STAGE 16.5`–`16.7`](./stages/STAGE-16.md), [`STAGE 18`](./stages/STAGE-18.md), [`STAGE 18.5`](./stages/STAGE-18.5.md), [`STAGE 19`–`19.3`](./stages/STAGE-19-WEB-TO-FRAME.md), [`STAGE 19.4`](./stages/STAGE-19.4.md), [`STAGE 19.5`](./stages/STAGE-19.5.md), [`STAGE 19.6`](./stages/STAGE-19.6.md), [`STAGE 19.7`](./stages/STAGE-19.7.md), [`STAGE 19.8`](./stages/STAGE-19.8.md).
- **Implementation Complete — Pending Owner Verification (`20`–`22.3`)**:
  - [`STAGE 20 — PRODUCTION HARDENING, COMPLETE AGENT REMOVAL & CLIENT-SIDE PERFORMANCE OPTIMIZATION`](./stages/STAGE-20-HARDENING-REMOVAL-OPTIMIZATION.md) (`AI Design Agent` permanently removed).
  - [`STAGE 21 — STABLE RELEASE (HF Studio v1.0.0)`](./stages/STAGE-21-STABLE-RELEASE.md) (**`1.0.0`**, comprehensive 5xx sanitization, version alignment, isolated backup/restore verified, Chromium benchmark `60 fps` up to `1,040` nodes, HG680P staging checklist ready).
  - [`STAGE 22 — DOCUMENTATION CENTER & COMPLETE USER GUIDES`](./stages/STAGE-22-DOCUMENTATION-CENTER.md) (**`1.0.0`**, **`3/3`** Stage 22 PASS, **`393/394`** full suite PASS [sole failure: pre-existing Stage 18.6 `engines.node` check], **`298` JS modules** clean, Chromium + screenshot verified; public `/docs` & `/docs/:slug`, `7` categories / `18` guides / `50` unique SVG & Canvas illustrations, UI3 Dark/Light toggle, real-time Search Modal, zero internal leakage).
  - [`STAGE 22.1 — LIVE DEMO EXPERIENCE & DOCUMENTATION DESIGN REFINEMENT`](./stages/STAGE-22.1-DEMO-DOCS-REFINEMENT.md) (**`1.0.0`**, **`8/8`** Stage 22/22.1/Landing/19.4 PASS, **`394/395`** full suite PASS [sole failure: pre-existing Stage 18.6 `engines.node` check], **`300` JS modules** clean, Chromium CDP + screenshot verified; two-tier Live Demo Product Selector modal, direct `/demo/frame` links on Application Ecosystem & Featured App, `/#applications` anchor clearance, `/docs` bottom `Live Demo ->` link, UI3 Dark/Light & anti-AI-slop refinement).
  - [`STAGE 22.2 — AUTHENTICATION BRANDING REFINEMENT & UI CONSISTENCY`](./stages/STAGE-22.2-UI-CONSISTENCY-AND-FEEDBACK.md) (**`1.0.0`**, **`12/12`** Stage 22.2 & regression PASS, **`397/398`** full suite PASS [sole failure: pre-existing Stage 18.6 `engines.node` check], **`302` JS modules** clean, `87/87` EJS compile & CSP clean, Chromium CDP before/after verified; shared `auth-brand-link.ejs`, enlarged borderless `56×56` / `48×48` mobile `/assets/hf-studio-logo.png`, landing/modal/feedback regression-verified intact).
  - [`STAGE 22.3 — APPLICATION ECOSYSTEM ANCHOR & SCROLL POSITION FIX`](./stages/STAGE-22.3-APPLICATION-ANCHOR-POSITION-FIX.md) (**`1.0.0`**, **`11/11`** Stage 22.3 & regression PASS, **`400/401`** full suite PASS [sole failure: pre-existing Stage 18.6 `engines.node` check], **`304` JS modules** clean, `87/87` EJS compile & CSP clean, Chromium CDP verified; single `scroll-padding-top` offset replacing duplicate `scroll-margin-top`, dynamic header-height & font/load hash reconciliation, `pushState`/`popstate`/`hashchange` scroll restoration).
- **Master Context**: See [docs/FULL/MASTER-PROJECT-CONTEXT.md](./FULL/MASTER-PROJECT-CONTEXT.md)
- **Cumulative Record**: See [docs/FULL/FULL-PROJECT.md](./FULL/FULL-PROJECT.md) and [docs/FULL/README.md](./FULL/README.md)

## Active Database Baseline Decision (Stage 11.2 — Opsi B)
- On `2026-12-28`, the project owner explicitly accepted the current active database **`/app/applet/storage/hf-fig.db`** as the **new baseline** for HF Fig (`DEC-022` — Accepted).
- Development continued in a forked/rematerialized GitHub environment where the `storage/` directory was excluded by `.gitignore`. The historical snapshot recorded in an earlier environment (`2 users`, `2 folders`, `6 documents`, `6 pages`) was **not found** in this workspace and is **not** restored.
- Stage 11.1 proved that the active database was initialized fresh at `2026-12-28T10:44:33.646Z` before Stage 11 started; Stage 11 migration `0003` did **not** cause data loss.
- Verified baseline counts: `1` active admin user, `0` user sessions, `0` folders, `0` documents, `0` pages, `0` assets, `2` audit logs (`bootstrap_admin`, `login_success`), `4` applied migrations (`0000`–`0003`).
- Verified pre-Stage-11 online backup: `storage/backups/hf-fig-2026-12-28T11-01-33-399Z-pre-stage11.db` (`176128` bytes, SHA-256 `7113f9f126f9f3e349611ad52d62ddbbb322fd75c662ce97478c22b30785e4ad`).

## Active Database Post-Migration Snapshot (Stage 14.3 — `storage/hf-studio.db`)
- Migrated safely from `storage/hf-fig.db` to **`/app/applet/storage/hf-studio.db`** via online SQLite backup (`storage/backups/hf-fig-2026-12-28T17-36-58-501Z-pre-stage14-3-migration.db`, SHA-256 `c10994910fed871ed44e080c63f81548f3710dd326af111b5dc8d0610bc270bb`); legacy files archived in `storage/backups/legacy-hf-fig-db/`.
- Verified counts (identical row-content hashes across source, backup, and destination): `1` admin (`hfplays`), `0` sessions, `0` folders, `1` document (`doc_020601ab-e706-408f-bf94-01b6ddd4c708`, `"Untitled"`), `1` page (`"Page 1"`), `0` assets, `2` audit logs, `4` applied migrations (`0000`–`0003`).

## Completed Capabilities (through Stage 14.7 — pending manual visual review)
- Pure Node.js + Express.js + EJS + Vanilla JS ES Modules architecture on port `3000` under **HF Studio** (`/assets/hf-studio-logo.png`) featuring **HF Frame** (`/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png`).
- Multi-user authentication (`scrypt`, HTTP-only `hf_studio_sid` sessions, CSRF/Origin, CSP, rate limiting), **HF Studio**-branded Admin Console (`/admin*`, `All Projects` shortcut), simplified workspace sidebar (`All Projects`, `Recent`, `Trash`, `Folders`), unified **`+ Create`** dropdown (`HF Frame` available, `HF Cut`/`HF Deck`/`HF Sketch`/`HF Doc` disabled `Coming Soon`, `Folder`, zero fake `Import`), toolbar **`Product Filter`** dropdown (`[Product Filter ▼] [Alphabetical ▼] [Grid] [List]` on `/files` preserving `layout`/`sort`/`q` with selectable `Coming Soon` filtering), unified **All Projects** Files Workspace (`/files`, `/files/frame/`, honest Coming Soon `/files/{cut,deck,sketch,doc}/`, canonical `/files/frame/:uuid` & `/files/folder/:uuid`, legacy `302` redirects for `/files/design/:uuid` & `/files/project/:slug`), and redesigned dark-neutral public landing page (`/`).
- Normalized **Document Engine** (`@hf-fig/document-engine`), pure **Text Engine** (`@hf-fig/text-engine`), **Canvas Engine** (`@hf-fig/canvas-engine`, `DEC-010` index `0` frontmost), **Selection, Search & Editor Core** (`@hf-fig/editor-core`), unified **Pages & Layers Panel** with full-width **HF Frame Unified Sidebar Search** (`sidebarSearch.js`, Find-only 8-category filter dropdown, cross-page non-mutating search, collapsed-ancestor reveal & Canvas viewport navigation), **Properties Panel**, and transactional **Undo/Redo** history.
- Stage 11 SQLite & persistence extensions: additive index migration `0003`, maintenance/backup/verify/restore CLI (`maintenance.js`, `scripts/db-maintenance.js`, `db:check`, `db:backup`), `projectService.js` transaction/validation hardening, and protected raster asset APIs (`GET/POST /api/projects/:slug/assets`, `GET/DELETE /api/assets/:id`) with strict MIME/magic-byte/conflict checks, `2 MiB` cap, Unix & Windows path-traversal guards, legacy `user_id = NULL` owner fallback, rollback orphan cleanup, and reference-counted deletion.

## Known Limitations
- Historical database (`2 users / 2 folders / 6 documents / 6 pages`) from the prior environment is not present and has not been recovered.
- Historical FK `ON DELETE` drift from `0001_overrated_husk.sql` (`NO ACTION` vs schema `RESTRICT`/`SET NULL`) is retained intentionally without destructive table rebuilds (`DEC-021`) and enforced atomically in service transactions.
- `Node.js v26.15.1 LTS` runtime migration is pending (read-only container; active runtime is `v22.24.0`).
- Headless Chromium automated verification is available and passed for Stage 15.8 and Stage 15.9, but owner-performed manual visual approval remains pending before Stage 15 can be marked `Approved`.
