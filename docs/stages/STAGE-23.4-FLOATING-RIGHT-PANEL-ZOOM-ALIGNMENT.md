# STAGE 23.4 — HF Frame Identical Floating Right Panel, Editor Position Stability & Zoom Alignment

- **Release Line:** `HF Studio v1.0.0`
- **Date:** `2026-12-30`
- **Status:** **`Implementation Complete — Pending Owner Verification`**
- **Dependencies:** Stage 23, Stage 23.1, Stage 23.2, Stage 23.3 *(all preserved at `Implementation Complete — Pending Owner Verification`)*
- **Scope Constraints:** Focused exclusively on HF Frame conditional right-panel parity, zero-shift editor/canvas stability when collapsing the left panel, and bottom-right Zoom Options alignment. Zero branding changes, zero Web to Frame / HF Capture changes, zero API/database changes, zero new npm dependencies, zero modifications to pre-existing tests.

---

## 1. Objectives

1. **Identical Floating Right Panel:** Reuse the exact same `#right-inspector-panel` DOM/markup, width (`244px`), full workspace height (`860px` at `1440×900`), `panel-header`, typography (`12px DM Sans`), padding, `1px solid rgba(255, 255, 255, 0.08)` left border, zero border-radius, zero float shadow, tabs (`Frame` / `Prototype`), layer properties, controls, and scroll behavior as Full mode — **without** injecting duplicate `.floating-layers-*` sections or adding desktop toggle/collapse/expand/close buttons. Only CSS positioning (`position: static` vs `position: absolute`) and visibility differ.
2. **Mode A — Left Panel NOT Collapsed (`workspaceCollapsed === false`):** Preserve the normal docked Full-mode layout. Floating overlay mode, desktop `Layers` trigger, and desktop close button are strictly hidden.
3. **Mode B — Left Panel Collapsed (`workspaceCollapsed === true`) + Zero Editor/Canvas Shift:** Hide the left rail, left sidebar, and docked right inspector visually while preserving exact flex slot geometry (`0.00px` delta on workspace, canvas viewport, canvas surface, bottom toolbar, and Zoom Options). Clicking contextual **`Layers`** opens the identical right panel as a floating overlay (`1196, 40, 244×860`, `0,0,0,0` delta vs Full mode).
4. **Deterministic Auto-Close & Interaction Safety:** Keep the floating overlay open for all internal interactions (tabs, properties, numeric inputs, portaled `.hf-select-listbox` / `.export-options-popover` / `.context-menu` popovers, non-focusable button clicks where `document.activeElement` resets to `document.body`, and re-clicking `Layers`). Auto-close cleanly on outside click, tool switch, focus moving outside to non-panel controls, `Escape`, or expanding the left panel — always preserving `state.selectedLayerId`.
5. **Zoom Options Alignment:** Align `.hf-fig-canvas-viewport .canvas-quick-zoom` identically with `.floating-bottom-toolbar` (`bottom: 12px`, `44px` height on desktop/tablet, `42px` at `<= 520px`, `0/0/0` inline delta, `8px` clean stack at `@container (max-width: 560px)`).

---

## 2. Root Cause Analysis

### Root Cause #1 — Editor & Canvas Position Shift on Left Panel Collapse
1. **Flex slot removal via `display: none`:** Collapsing `.hf-fig-tool-rail` (`56px`) and `.hf-fig-sidebar` (`240px`) previously removed `296px` of left flex width (plus `1px` resizer track), causing `#canvas-viewport` (`flex: 1`) and `ResizeObserver` / `canvasEngine.setViewportSize` to shift left and expand unpredictably across the workspace.
2. **Hidden resizer 1px track collapse (`reset.css`):** Even after switching collapsed desktop panels to `visibility: hidden`, `workspaceLayout.js` sets `leftResizer.hidden = true` and `rightResizer.hidden = true`. Because `apps/web/public/css/reset.css` enforces `[hidden] { display: none !important; }`, each `.panel-resizer` (`width: 5px; margin: 0 -2px;` = `1px` flex-flow footprint) collapsed to `0px`, shifting the canvas by `dx: -1px, dw: +2px` (or `+1px` with floating right open).
3. **Absolute overlay un-reserved slot:** Switching `#right-inspector-panel` to `position: absolute` inside `.is-workspace-collapsed.is-floating-right-open` removed it from normal flex flow unless the right slot width was explicitly reserved via CSS custom property `--hf-fig-collapsed-right-slot`.

### Root Cause #2 — Floating Panel Drift & Popover False Closes
- A prior compact floating-card design introduced floating border-radius, float shadow, inset gaps (`12px` top/right/bottom), and an injected `.floating-layers-section` block that diverged from Full mode.
- Portaled UI dropdowns (`.hf-select-listbox`, `.export-options-popover`, `.context-menu`) live outside `#right-inspector-panel` in DOM order, and clicking non-focusable controls can return `focusin` to `document.body`/`document.documentElement`; without guarding those, outside-click/focus detection could falsely close the overlay.

### Root Cause #3 — Zoom Options Misalignment (`before-report.json`)
- `.floating-bottom-toolbar` (`bottom: 12px`, `44px` height, `--hf-fig-bg-toolbar`, `--hf-fig-border-default`, `--hf-fig-radius-lg`, `--hf-fig-shadow-float`) differed from `.canvas-quick-zoom` (`bottom: 10px`, `32px` height, darker surface, smaller radius/shadow) and stacked prematurely at `@container (max-width: 680px)` / `<= 1080px`.

---

## 3. Technical Architecture & State Management

### Layout Stability & Identical Floating Right Panel (`workspaceLayout.js`, `layout.css`, `right-inspector.ejs`)
- **Zero-shift desktop collapse (`@media (min-width: 901px)`):**
  - `.hf-fig-workspace.is-workspace-collapsed` preserves `.hf-fig-tool-rail`, `.hf-fig-sidebar`, and non-floating `.hf-fig-inspector` flex slots via `display: flex; visibility: hidden; opacity: 0; pointer-events: none; transition: none;`.
  - Compensates hidden `1px` left/right resizer flow footprints via `padding-left: 1px; padding-right: 1px;` on `.hf-fig-workspace.is-workspace-collapsed`.
  - Measures docked slot width dynamically via `measureDockedRightSlotWidth()` (`inspRect.width + resizerFlowWidth`, fallback `fallbackRightWidth + 1`) and stores `--hf-fig-collapsed-right-slot` on `#workspace-root` via `applyCollapsedRightSlot()`. `.hf-fig-workspace.is-workspace-collapsed.is-floating-right-open` applies `padding-right: var(--hf-fig-collapsed-right-slot, calc(var(--hf-fig-inspector-width) + 1px))`, keeping `#canvas-viewport` locked at exact Full-mode coordinates (`297, 40, 898×860`).
- **Identical Floating Overlay:**
  - Removed `.floating-layers-section` / `[data-floating-layers-list]` from `right-inspector.ejs`, `layout.css`, and `workspaceLayout.js`.
  - `.hf-fig-workspace.is-workspace-collapsed.is-floating-right-open .hf-fig-inspector.is-floating-overlay` positions the existing `#right-inspector-panel` with `position: absolute; top: 0; right: 0; bottom: 0; width: var(--hf-fig-inspector-width); background-color: var(--hf-fig-bg-panel); border: none; border-left: var(--hf-fig-border-width) solid var(--hf-fig-border-subtle); border-radius: 0; box-shadow: none; transition: none;` and aligns `.panel-resizer-right.is-floating-resizer` at `top: 0; bottom: 0; right: calc(var(--hf-fig-inspector-width) - 2px);`.
  - Contextual `.topbar-layers-trigger` appears strictly in Mode B (idempotent open-only trigger on desktop); zero desktop toggle/collapse/expand/close buttons exist (`.panel-mobile-close-btn` remains strictly mobile/drawer `@media (max-width: 900px)`).
- **Deterministic Auto-Close:**
  - `INTERACTIVE_POPOVER_SELECTOR` includes `.hf-select-listbox`, `.export-options-popover`, and `.context-menu` alongside `[role="dialog"]`, `[role="listbox"]`, `[role="menu"]`, and `.color-popover` / `.popover`.
  - `onDocumentFocusIn` ignores `document.body` and `document.documentElement` fallback focus targets while still closing cleanly when focus moves to external chrome outside the panel/resizer/trigger.
  - Preserves tool-switch auto-close (`tool:select`), `Escape` edit-cancel safety, expand cleanup (`setCollapsed(false)`), and `state.selectedLayerId`.

### Zoom Options Alignment (`tokens.css`, `share-player.css`, `editor.css`, `bottomToolbar.js`)
- Shared `--hf-fig-bottom-bar-height: 44px` (`42px` at `<= 520px`) aligns `.hf-fig-canvas-viewport .canvas-quick-zoom` identically with `.floating-bottom-toolbar` (`0/0/0` delta inline; `8px` clean stack at `@container (max-width: 560px)` synced with `bottomToolbar.js`). Base `.canvas-quick-zoom` for `share-view.ejs` remains untouched.

---

## 4. Changed & Created Files

### Created
- `tests/stage23-4-floating-inspector-zoom.test.js`
- `docs/stages/STAGE-23.4-FLOATING-RIGHT-PANEL-ZOOM-ALIGNMENT.md`
- `docs/verification/stage-23.4/*` (before/after PNG captures & JSON reports — 18 files)

### Modified
- `apps/web/public/css/layout.css` — Desktop `visibility: hidden` slot preservation + `1px` resizer compensation + `--hf-fig-collapsed-right-slot` reservation + full-height Full-identical floating overlay CSS + removal of `.floating-layers-*` rules + mobile `<= 900px` drawer preservation.
- `apps/web/public/js/core/workspaceLayout.js` — Added `measureDockedRightSlotWidth()` & `applyCollapsedRightSlot()`, synced `onWindowResize` fallback (`docked.rightWidth + 1`) & `--hf-fig-sidebar-width`, expanded `INTERACTIVE_POPOVER_SELECTOR`, added `document.body`/`document.documentElement` `focusin` guard, and removed duplicate `renderFloatingLayersList()`.
- `apps/web/views/partials/right-inspector.ejs` — Removed `.floating-layers-section` / `[data-floating-layers-list]`; kept mobile-only `.panel-mobile-close-btn` (`<= 900px`) and identical Full-mode DOM.
- `apps/web/public/css/tokens.css`, `apps/web/public/css/editor.css`, `apps/web/public/css/share-player.css`, `apps/web/public/css/developer-mode.css`, `apps/web/public/js/components/bottomToolbar.js`, `apps/web/public/js/core/state.js`, `apps/web/views/pages/index.ejs`, `apps/web/views/partials/topbar.ejs` — Floating state key, contextual topbar `Layers` trigger, Dev Mode stacking isolation, and Zoom Options alignment tokens/styles.
- `docs/ROADMAP.md` & `docs/CHANGELOG.md` — Updated Stage 23.4 summary while keeping Stage 21–23.4 at `Implementation Complete — Pending Owner Verification`.

---

## 5. Geometry, Style Parity & Browser Verification (Chromium CDP)

Artifacts saved in [`docs/verification/stage-23.4/`](../verification/stage-23.4/).

- **Console Errors / Failed Requests / Horizontal Overflow:** `0` console errors, `0` failed requests, `overflowX: false` across all 10 captures; `hasInjectedFloatingLayers: false`.

### Editor, Canvas & Inspector Bounding-Box Comparison (`1440×900`, `/demo/frame`)

| State | `canvasViewport` (`x, y, w×h`) | `inspector` (`x, y, w×h`) | `bottomToolbar` | `quickZoom` | Delta vs Mode A (`dx, dy, dw, dh`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **A — Expanded (Full Mode)** | `297, 40, 898×860` | `1196, 40, 244×860` | `558, 844, 376×44` | `1077, 844, 106×44` | Baseline |
| **B — Left Panel Collapsed** | `297, 40, 898×860` | Hidden (`visibility: hidden`) | `558, 844, 376×44` | `1077, 844, 106×44` | **`0, 0, 0, 0`** (all editor surfaces) |
| **C — Collapsed + `Layers` Floating Open** | `297, 40, 898×860` | `1196, 40, 244×860` | `558, 844, 376×44` | `1077, 844, 106×44` | **`0, 0, 0, 0`** (canvas & inspector) |
| **E — Expand Back to Full Mode** | `297, 40, 898×860` | `1196, 40, 244×860` | `558, 844, 376×44` | `1077, 844, 106×44` | **`0, 0, 0, 0`** |

- **12/12 Computed Style Parity (`inspectorStyleMatchesFull` in `after-report.json`):** `backgroundColor` (`rgb(44, 44, 44)`), `borderLeft` (`1px solid rgba(255, 255, 255, 0.08)`), `borderTop`, `borderRight`, `borderBottom`, `borderRadius` (`0px`), `boxShadow` (`none`), `fontSize` (`12px`), `fontFamily`, `padding` (`0px`), `headerHeight` (`38px`), and `headerPadding` (`0px 6px 0px 8px`) match 100% identically (`layersBtnDisplay: "flex"` only in Mode B; `closeBtnDisplay: "none"` across all desktop scenarios A/B/C/E).
- **Scenarios D (Interaction & Auto-Close):** Switching `Prototype`/`Frame` tabs (`tabProtoOpen: true`), re-clicking `Layers` (`reclickLayersStillOpen: true`), and editing `Primary Button` `X: 120 → 210` (`afterEditOpen: true`) all kept the panel open; outside topbar click (`closedOnOutsideTopbar: true`), empty collapsed left workspace click (`closedOnLeftEmptyClick: true`), and `Escape` (`floatingOpen: false, focusedLayers: true`) closed cleanly while preserving `Primary Button (rectangle)` (`X: 210`). Zoom `+`/`-`/`Fit` verified (`57% → 72% → 57%`).
- **Scenario F (Responsive & Zoom Alignment):**

| Viewport | `bottomToolbar` (`h / bottom`) | `quickZoom` (`h / bottom`) | `bottomDelta / centerYDelta / heightDelta` | Alignment Mode |
| :--- | :---: | :---: | :---: | :---: |
| `1440×900` (A, B, C, E) | `44 / 888` | `44 / 888` | `0 / 0 / 0` | inline (`gap: 143px`) |
| `1280×800` | `44 / 788` | `44 / 788` | `0 / 0 / 0` | inline (`gap: 63px`) |
| `1024×768` (expanded & collapsed) | `44 / 756` | `44 / 704` | `-52 / -52 / 0` | stacked `8px` above |
| `768×1024` (drawer closed & open) | `44 / 1012` | `44 / 1012` | `0 / 0 / 0` | inline (`gap: 50px`) |
| `390×844` (drawer closed & open) | `42 / 832` | `42 / 782` | `-50 / -50 / 0` | stacked `8px` above |

---

## 6. Automated Test Results

- **`npm run build`:** PASS (`311` JavaScript modules clean).
- **Stage 23.4 + Targeted Suites (`stage23-4`, `workspace-panels`, `navigation-toolbar`, `stage23-responsive`, `stage18-5-ui-refinement`):** **`16/16` PASS** (zero old tests modified).
- **Full Suite (`npm test`):** **`416/417` PASS** (sole failure: pre-existing `tests/stage18-6-image-crop-topbar.test.js` Preview `engines.node` mismatch `>=22.0.0` vs `>=26.15.1`).

---

## 7. Known Limitations / Pending Manual Verification

1. **Authenticated SQLite Autosave:** Browser verification ran on `/demo/frame` (volatile in-memory sandbox). Edits persisted cleanly in memory across outside closes; authenticated SQLite autosave was not tested directly in headless Chromium.
2. **Real-Device Touch, Trackpad & Dev Mode `<= 740px`:** Physical mobile drawer touch gestures, trackpad scrolling inside the floating overlay, and Dev Mode `<= 740px` manual checks remain pending.
3. **Owner Sign-Off & Target Hardware:** Explicit owner approval and STB HG680P (`Node.js 26.15.1`) verification remain pending.

---

**Stage 23.4 Status: `Implementation Complete — Pending Owner Verification`**
