# HF Studio

**HF Studio** is an independent, self-hosted creative workspace platform whose first available application is **HF Frame** (formerly **HF Fig** / **Figmi**), a web-based vector and interface design editor built directly on Node.js, Express, server-rendered EJS templates, native CSS, Vanilla JavaScript ES Modules, SVG, and SQLite with Drizzle ORM.

Planned suite applications (**HF Deck**, **HF Sketch**, **HF Doc**, **HF Cut**) are listed as **Coming soon** and are not implemented yet.

## Technology Stack

- **Release**: **`HF Studio v1.0.0`** (`Implementation Complete — Pending Owner Verification`)
- **Runtime**: Node.js `v22.24.0` active in AI Studio Preview (`engines.node >=22.0.0`); target STB HG680P ARM/Linux runs **`Node.js 26.15.1`** (x86_64 isolated `v26.15.1` passed `330/330` in Stage 18.6; full `v1.0.0` app execution on physical HG680P ARM hardware pending owner verification)
- **Backend**: Express.js (`apps/server`)
- **Templates & Frontend**: EJS + HTML5 + Native CSS3 + Vanilla JS ES Modules (`apps/web`)
- **Document Engine**: Framework-agnostic normalized document, page, and node-tree engine (`packages/document-engine`)
- **Canvas Engine**: Isolated HTML Canvas 2D engine with unified camera, DPR transforms, adaptive grid, shape rendering, and hit testing (`packages/canvas-engine`)
- **Database & Migrations**: SQLite (`better-sqlite3`, `./storage/hf-studio.db`) + Drizzle ORM (`database/schema`, `database/migrations`)

> Zero frontend frameworks or build tools are used (no React, Vue, Vite, Webpack, Tailwind CSS, or TypeScript).

## Getting Started

```bash
npm run db:migrate
npm run build
npm test
npm start
```

The application serves on `http://localhost:3000`. Configure persistent paths with `HF_STUDIO_DB_PATH` and `HF_STUDIO_STORAGE_DIR` (legacy `HF_FIG_*` fallbacks supported; see `.env.example` and [`docs/DATABASE.md`](docs/DATABASE.md)).

### Super Administrator Bootstrap
To initialize the first `super_admin` account (which has exclusive authority over Registration Requests, Contact Messages, and user moderation without altering pre-existing `admin` accounts), execute the server-side bootstrap command:

```bash
SUPER_ADMIN_USERNAME="<username>" \
SUPER_ADMIN_EMAIL="<email>" \
SUPER_ADMIN_DISPLAY_NAME="Super Administrator" \
SUPER_ADMIN_PASSWORD="<password-min-8-chars>" \
npm run super-admin:bootstrap
```
See [`docs/stages/STAGE-19.6.md`](docs/stages/STAGE-19.6.md) for full operational instructions, environment variables, and the audited emergency recovery procedure.

## Project Documentation

- Roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md) · Cumulative Roadmap: [`docs/FULL/FULL-ROADMAP.md`](docs/FULL/FULL-ROADMAP.md)
- Changelog: [`docs/CHANGELOG.md`](docs/CHANGELOG.md)
- Stage 19.6 Report (`Implementation Complete — First Super Admin Bootstrap Execution Pending`): [`docs/stages/STAGE-19.6.md`](docs/stages/STAGE-19.6.md)
- Stage 18.6 Report (`Implementation Partially Complete — Runtime Migration Pending`): [`docs/stages/STAGE-18.6.md`](docs/stages/STAGE-18.6.md)
- Stage 18.5 Report (`Implementation Complete — Manual Visual Verification Pending`): [`docs/stages/STAGE-18.5.md`](docs/stages/STAGE-18.5.md)
- Stage 18 Report (`Implementation Complete — Manual Visual Verification Pending`): [`docs/stages/STAGE-18.md`](docs/stages/STAGE-18.md)
- Stage 17 QA Report (`Approved`): [`docs/stages/STAGE-17.md`](docs/stages/STAGE-17.md)
- Stage 19 — Web to Frame (`Implementation Complete — Manual Visual Verification Pending`): [`docs/stages/STAGE-19-WEB-TO-FRAME.md`](docs/stages/STAGE-19-WEB-TO-FRAME.md) *(zero-AI deterministic Chromium capture & reconstruction; **`334/334` tests PASS**, `59` suites, `251` JS modules, `63/63` EJS views `CSP_CLEAN`; supersedes historical HTML-to-Design draft [`STAGE-18-HTML-TO-DESIGN.md`](docs/stages/STAGE-18-HTML-TO-DESIGN.md))*
- Stage 19.1 — Web to Frame Refinement (`Implementation Complete — Manual Visual Verification Pending`): [`docs/stages/STAGE-19.1-WEB-TO-FRAME-REFINEMENT.md`](docs/stages/STAGE-19.1-WEB-TO-FRAME-REFINEMENT.md) *(relative URL resolution, native `image/avif`, custom WOFF2 fonts & variable weight dedup, native rich text runs, Grid/Sticky/Fixed/Filter metadata, deduplicated diagnostics; **`254` JS modules**, **`63/63` EJS `CSP_CLEAN`**, live `games.hfplays.com` verified)*
- Stage 19.2 — Universal Font Import, Rich Text Color Editing & Web Reconstruction Fidelity (`Implementation Complete — Manual Visual Verification Pending`): [`docs/stages/STAGE-19.2-UNIVERSAL-FONT-RICH-TEXT-FIDELITY.md`](docs/stages/STAGE-19.2-UNIVERSAL-FONT-RICH-TEXT-FIDELITY.md) *(universal WOFF2/WOFF/TTF/OTF font manager API & handoff `@font-face`, 7 generic CSS fonts, mirrored rich-text live editor backdrop, HSL/HSLA & complex/repeating/multi-layer gradients, `IFRAME` placeholders, `backdrop-filter: blur()` fallback, grouped diagnostics; **`342/343` tests**, **`256` JS modules**)*
- Stage 19.3 — Web to Frame Typography Fidelity & HF Frame Demo Workspace (`Implementation Complete — Manual Visual Verification Pending`): [`docs/stages/STAGE-19.3-TYPOGRAPHY-DEMO-WORKSPACE.md`](docs/stages/STAGE-19.3-TYPOGRAPHY-DEMO-WORKSPACE.md) *(exact computed/variable typography preservation, descriptor-level missing font editing lock, zero-login `/demo/frame` IndexedDB workspace + `.hf-frame.json` packages + visitor-scoped `/api/demo/web-to-frame/*`, zero SQLite writes; **`5/5`** Stage 19.3 PASS, **`347/348`** tests, **`262` JS modules**)*
- Stage 19.4 — Web to Frame Architecture Refactor, HF Capture Extension & Public UI Refinement (`Implementation Complete — Manual Visual Verification Pending`): [`docs/stages/STAGE-19.4.md`](docs/stages/STAGE-19.4.md) *(5-stage Capture Package pipeline with legacy server-side Chromium capture & `/preview` endpoints completely removed, authoritative validator, standalone Document Builder, MV3 **HF Capture** extension [`extensions/hf-capture/README.md`](extensions/hf-capture/README.md), refined UI3 Dark Web to Frame dropzone panel, UI3 Dark-aligned landing page, `STUDIO_PRODUCTS` Demo selector modal, header spacing fix, and `/login` compatibility)*
- Stage 20 — Production Hardening, Complete Agent Removal & Client-Side Performance Optimization (`Implementation Complete — Pending Owner Manual Verification`): [`docs/stages/STAGE-20-HARDENING-REMOVAL-OPTIMIZATION.md`](docs/stages/STAGE-20-HARDENING-REMOVAL-OPTIMIZATION.md) *(AI Design Agent permanently cancelled and removed from codebase & active roadmap; **`386/387`** tests [1 pre-existing `engines.node` check], **`289` JS modules** clean)*
- Stage 21 — Stable Release (`HF Studio v1.0.0`, `Implementation Complete — Pending Owner Verification`): [`docs/stages/STAGE-21-STABLE-RELEASE.md`](docs/stages/STAGE-21-STABLE-RELEASE.md) *(Release audit, 5xx sanitization hardening, `1.0.0` version synchronization, backup/restore & HG680P ARM/Linux deployment readiness runbooks; **`390/391`** tests, **`293` JS modules** clean, **`79/79` EJS `CSP_CLEAN`**, real Chromium & benchmark verified)*
- Stage 22 — Documentation Center & Complete User Guides (`Implementation Complete — Pending Owner Verification`): [`docs/stages/STAGE-22-DOCUMENTATION-CENTER.md`](docs/stages/STAGE-22-DOCUMENTATION-CENTER.md) *(Public `/docs` & `/docs/:slug` user guides across `7` categories, `18` articles, `50` coding-graphics SVG/Canvas illustrations, UI3 Dark/Light Color Mode, real-time Search Modal, zero internal leakage; **`3/3` Stage 22 PASS**, **`393/394`** full suite [1 pre-existing `engines.node` conflict], **`298` JS modules** clean, Chromium & visual screenshot verified)*
- Stage 22.1 — Live Demo Experience & Documentation Design Refinement (`Implementation Complete — Pending Owner Verification`): [`docs/stages/STAGE-22.1-DEMO-DOCS-REFINEMENT.md`](docs/stages/STAGE-22.1-DEMO-DOCS-REFINEMENT.md) *(Two-tier Live Demo Product Selector modal, direct `/demo/frame` links in Application Ecosystem & Featured App, `/#applications` anchor clearance, `/docs` bottom `Live Demo ->` link to `/#applications`, UI3 Dark/Light & anti-AI-slop refinement; **`8/8`** Stage 22/22.1/Landing/19.4 PASS, **`394/395`** full suite [1 pre-existing `engines.node` conflict], **`300` JS modules** clean, Chromium CDP & visual screenshot verified)*
- Stage 22.2 — Authentication Branding Refinement & UI Consistency (`Implementation Complete — Pending Owner Verification`): [`docs/stages/STAGE-22.2-UI-CONSISTENCY-AND-FEEDBACK.md`](docs/stages/STAGE-22.2-UI-CONSISTENCY-AND-FEEDBACK.md) *(Shared `auth-brand-link.ejs` partial across auth & unified error pages, enlarged borderless `56×56` / `48×48` mobile `/assets/hf-studio-logo.png`, landing/modal/feedback regression checks intact; **`12/12`** targeted/regression PASS, **`397/398`** full suite [1 pre-existing `engines.node` conflict], **`302` JS modules** clean, Chromium CDP before/after verified)*
- Stage 22.3 — Application Ecosystem Anchor & Scroll Position Fix (`Implementation Complete — Pending Owner Verification`): [`docs/stages/STAGE-22.3-APPLICATION-ANCHOR-POSITION-FIX.md`](docs/stages/STAGE-22.3-APPLICATION-ANCHOR-POSITION-FIX.md) *(Single `scroll-padding-top` offset replacing duplicate `.lp-scroll-anchor scroll-margin-top`, dynamic header height & font/load hash reconciliation, and `pushState`/`popstate`/`hashchange` scroll restoration; **`11/11`** targeted/regression PASS, **`400/401`** full suite [1 pre-existing `engines.node` conflict], **`304` JS modules** clean, Chromium CDP verified across `1440`/`1280`/`768`/`390` + drawers & Back/Forward)*
- Stage 23 — Files, Sharing, Admin & HF Frame Responsive Refinement (`Implementation Complete — Pending Owner Verification`): [`docs/stages/STAGE-23-RESPONSIVE-FILES-SHARE-ADMIN-HFFRAME.md`](docs/stages/STAGE-23-RESPONSIVE-FILES-SHARE-ADMIN-HFFRAME.md) *(Scoped mobile slide-over drawers, stacked card tables, `2×2` Admin KPI grid, constrained `100dvh` modals/menus, and cascade fixes across Files, Settings, Admin 11 routes, HF Frame editor/Dev Mode, Share Viewer & Prototype Player; **`3/3`** Stage 23 PASS, **`403/404`** full suite [1 pre-existing `engines.node` conflict], **`305` JS modules** clean, Chromium CDP verified `129` route × viewport checks from `1440×900` to `360×800`)*
- Master Context: [`docs/FULL/MASTER-PROJECT-CONTEXT.md`](docs/FULL/MASTER-PROJECT-CONTEXT.md)
- Full Documentation Index: [`docs/FULL/README.md`](docs/FULL/README.md)
- Stage 14.3–15 Reports: [`STAGE-14.3.md`](docs/stages/STAGE-14.3.md), [`STAGE-14.4.md`](docs/stages/STAGE-14.4.md), [`STAGE-14.5.md`](docs/stages/STAGE-14.5.md), [`STAGE-14.6.md`](docs/stages/STAGE-14.6.md), [`STAGE-14.7.md`](docs/stages/STAGE-14.7.md), [`STAGE-14.8.md`](docs/stages/STAGE-14.8.md), [`STAGE-15.md`](docs/stages/STAGE-15.md)
- Release Target: **Beta Release has been removed from the roadmap.** Stages 21 (`HF Studio v1.0.0`), 22 (`/docs`), 22.1 (Live Demo & Docs refinement), 22.2 (Auth branding refinement), 22.3 (Application Ecosystem anchor fix), and 23 (Files, Sharing, Admin & HF Frame responsive refinement) remain **`Implementation Complete — Pending Owner Verification`**, awaiting owner visual sign-off and HG680P deployment approval. The AI Design Agent product is permanently cancelled.

