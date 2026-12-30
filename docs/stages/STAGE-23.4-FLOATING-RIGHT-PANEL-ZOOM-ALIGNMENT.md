# STAGE 23.4 — HF Frame Floating Right Panel & Zoom Controls Alignment

- **Release Line:** `HF Studio v1.0.0`
- **Date:** `2026-12-30`
- **Status:** **`Implementation Complete — Pending Owner Verification`**
- **Dependencies:** Stage 23, Stage 23.1, Stage 23.2, Stage 23.3 *(all preserved at `Implementation Complete — Pending Owner Verification`)*
- **Scope Constraints:** Focused exclusively on HF Frame workspace layout, floating right panel state/UI, and bottom-right Zoom Options alignment. Zero branding changes, zero Web to Frame / HF Capture changes, zero API/database changes, zero new npm dependencies.

---

## 1. Objectives

1. Decouple HF Frame's right inspector panel visibility and resizing from the left workspace collapse state so collapsing the workspace no longer hides or collapses the right panel.
2. Convert the right inspector into a floating overlay card positioned on the right edge of the workspace so opening, closing, or resizing it never shifts or resizes the canvas, bottom toolbar, or Zoom Options.
3. Provide a persistent, accessible **`Layer`** toggle button (desktop/tablet/mobile) and close button (`×`), plus `Escape` keyboard dismissal and focus restoration.
4. Align bottom-right **Zoom Options** (`.canvas-quick-zoom`) vertically and visually with the bottom toolbar (`.floating-bottom-toolbar`) across desktop, laptop, and tablet viewports (`0.0px` delta), and keep mobile (`<= 560px` container) stacked cleanly without overlap.

---

## 2. Root Cause Analysis

### Root Cause #1 — Right Panel Coupled to Workspace Collapse
- `apps/web/public/js/core/workspaceLayout.js` previously toggled `inspectorEl.classList.toggle('is-collapsed', collapsed)` and hid `rightResizer` inside `syncCollapseState()` whenever `state.workspaceCollapsed` became `true`.
- `apps/web/public/css/layout.css` hid `.hf-fig-inspector` and `.panel-resizer` under `.hf-fig-workspace.is-workspace-collapsed`, and rendered `.hf-fig-inspector` as an in-flow flex sibling that consumed horizontal workspace width and shifted the canvas on open/close.
- `apps/web/views/pages/index.ejs` linked `workspace-toggle-btn` `aria-controls` to `right-inspector-panel` in addition to `left-nav-panel` and `left-sidebar-panel`.
- Desktop viewports (`> 900px`) had no visible toggle button to reopen the right panel when closed, and the inspector close `×` button was hidden above `900px`.

### Root Cause #2 — Zoom Options Misalignment
Measured directly in Chromium (`before-report.json`):
1. **Different `bottom` offset:** `.floating-bottom-toolbar` used `bottom: var(--hf-fig-space-3)` (`12px`), while `.canvas-quick-zoom` used `bottom: var(--hf-fig-space-25)` (`10px`) → `bottomDelta: +2px`.
2. **Different height & padding:** `.floating-bottom-toolbar` was `44px` tall (`32px` tool button + `5px` vertical padding + `1px` border), while `.canvas-quick-zoom` was `32px` tall (`24px` button + `3px` vertical padding + `1px` border) → `heightDelta: -12px`, `centerYDelta: +8px`.
3. **Different surface chrome:** `.canvas-quick-zoom` used `rgba(44,44,44,0.92)`, `--hf-fig-border-subtle`, `--hf-fig-radius-md`, and `--hf-fig-shadow-sm` instead of matching the bottom toolbar's `--hf-fig-bg-toolbar`, `--hf-fig-border-default`, `--hf-fig-radius-lg`, and `--hf-fig-shadow-float`.
4. **Premature stacking breakpoints:** `share-player.css` stacked `.canvas-quick-zoom` to `bottom: 66px` under `@media (max-width: 1080px)` and `@container (max-width: 680px)` (causing `bottomDelta: -54px` and `centerYDelta: -48px` on `1024×768` and `768×1024`). `bottomToolbar.js` mirrored that same `vpWidth <= 680 || window.innerWidth <= 1080` threshold.

---

## 3. Technical Architecture & State Management

### Independent State (`state.js` & `workspaceLayout.js`)
- **`state.workspaceCollapsed`** (`boolean`, default `false`): Controls left workspace chrome only (`#left-nav-panel`, `#left-sidebar-panel`, `.panel-resizer-left`).
- **`state.rightPanelOpen`** (`boolean`, default `true` on desktop `> 900px`, `false` on mobile `<= 900px`): Controls the floating right inspector (`#right-inspector-panel`, `.panel-resizer-right`) independently.
- **`lastDesktopRightOpen`**: Preserves the user's desktop right-panel visibility preference when resizing down to `<= 900px` and restores it cleanly when expanding back above `900px`.
- **Single Source of Truth:** Both desktop and mobile toggles share `[data-action="toggle-mobile-right-panel"]` / `[data-right-panel-toggle]` and synchronize `aria-expanded`, `aria-label`, and `.is-active`.
- **Floating Resize:** `.panel-resizer-right` is absolutely positioned flush with the left edge of the floating panel and remains active whenever `state.rightPanelOpen` is `true`, even while `state.workspaceCollapsed` is `true`.
- **Accessibility & Event Safety:**
  - `Escape` closes the right panel when focus is inside `#right-inspector-panel` (or on mobile drawer viewports) as long as no modal, menu, text editor, prototype preview, or share dialog is active, restoring focus to the **`Layer`** toggle button.
  - Only `wheel` propagation is stopped on `#right-inspector-panel`; `click`/`pointerdown`/`mousedown` continue to bubble normally to `document` listeners (`contextMenu`, `tooltip`, `open-font-manager`) while never reaching sibling `.hf-fig-canvas-viewport`.
- **Dev Mode Preservation:** At `<= 740px`, `developer-mode.css` resets floating positioning/shadow/radius so Dev Mode's stacked mobile layout stays intact and hides the `Layer` toggle button.

### Zoom Options Alignment (`tokens.css`, `share-player.css`, `editor.css`, `bottomToolbar.js`)
- Added shared `--hf-fig-bottom-bar-height: 44px` (`42px` inside `@media (max-width: 520px)`).
- Matched `.hf-fig-canvas-viewport .canvas-quick-zoom` (`bottom`, `height`, `padding`, `border`, `border-radius`, `background-color`, `box-shadow`, and `.quick-zoom-btn` vertical centering) identically to `.floating-bottom-toolbar`. Base `.canvas-quick-zoom` for `share-view.ejs` remains untouched.
- Replaced premature `@media (max-width: 1080px)` and `@container (max-width: 680px)` stacking with `@container (max-width: 560px)` (synced in `bottomToolbar.js`), placing stacked mobile Zoom Options at `bottom: calc(var(--hf-fig-space-3) + var(--hf-fig-bottom-bar-height) + var(--hf-fig-space-2))`.

---

## 4. Changed & Created Files

### Created
- `tests/stage23-4-floating-inspector-zoom.test.js`
- `docs/stages/STAGE-23.4-FLOATING-RIGHT-PANEL-ZOOM-ALIGNMENT.md`
- `docs/verification/stage-23.4/*` (`before-*.png`, `before-report.json`, `after-*.png`, `after-report.json` — 18 files total)

### Modified
- `apps/web/public/css/tokens.css` — Added `--hf-fig-bottom-bar-height: 44px;`.
- `apps/web/public/js/core/state.js` — Added independent `rightPanelOpen: true`.
- `apps/web/views/pages/index.ejs` — Updated `workspace-toggle-btn` `aria-controls` to `"left-nav-panel left-sidebar-panel"`.
- `apps/web/views/partials/topbar.ejs` — Upgraded right-panel toggle to persistent **`Layer`** button (icon + label on desktop, compact `32×32` icon on mobile `<= 900px`).
- `apps/web/views/partials/right-inspector.ejs` — Exposed close `×` button across desktop and mobile (`panel-close-btn`, `data-right-panel-close`).
- `apps/web/public/css/layout.css` — Converted `.hf-fig-inspector` and `.panel-resizer-right` to independent floating overlay elements; added `.topbar-layer-toggle-btn` and `.panel-close-btn` styles; refined `<= 900px` floating drawer geometry.
- `apps/web/public/css/editor.css` — Aligned collapsed toggle inset to `12px`, compacted floating inspector header padding/gap, and synced `--hf-fig-bottom-bar-height: 42px` at `<= 520px`.
- `apps/web/public/css/share-player.css` — Matched `.hf-fig-canvas-viewport .canvas-quick-zoom` visually and geometrically to `.floating-bottom-toolbar`; replaced `1080px`/`680px` stacking with `@container (max-width: 560px)`.
- `apps/web/public/css/developer-mode.css` — Reset floating styles and hid `Layer` toggle inside Dev Mode `<= 740px` stacked layout.
- `apps/web/public/js/components/bottomToolbar.js` — Synced `quickZoomStacked` threshold to `vpWidth <= 560`.
- `apps/web/public/js/core/workspaceLayout.js` — Decoupled right panel visibility/resize from workspace collapse, added `lastDesktopRightOpen` restore across viewport transitions, `Escape` close + focus restoration, and `wheel` propagation stop.
- `docs/ROADMAP.md` & `docs/CHANGELOG.md` — Recorded Stage 23.4 while preserving all prior stage statuses.

---

## 5. Browser Verification (Chromium CDP `155.0.8059.12`)

Before/after screenshots and JSON reports saved in [`docs/verification/stage-23.4/`](../verification/stage-23.4/).

- **Console Errors / Failed Requests / Overflow:** `0` console errors, `0` failed requests, `overflowX: false` across all 10 after-state captures.
- **Scenario A (Workspace Collapsed):**
  - `inspectorStayedOpenOnCollapse: true`
  - `closedOnlyRightPanel: true`
  - `reopenedWithLayerBtn: true`
  - `viewportWidthDeltaToggleWhileCollapsed: 0` / `viewportXDeltaToggleWhileCollapsed: 0`
  - `escapeClosedFocusedPanel: true` / `escapeRestoredFocusToLayerBtn: true`
- **Scenario B (Edit Layer & Zoom Controls):**
  - Selected `Primary Button (rectangle)` (`X: 120` → edited to `200`), switched to `Display Headline (text)`, switched back → `X` remained `200`.
  - Quick Zoom controls: `74%` → Zoom In `93%` → Zoom Out `74%` → Fit `74%`.
- **Scenario C (Open/Close/Reopen Panel):**
  - `viewportWidthDeltaOnClose: 0`, `viewportXDeltaOnClose: 0`, `toolbarCenterYDeltaOnClose: 0`, `zoomCenterYDeltaOnClose: 0`, `viewportWidthDeltaOnReopen: 0`.
- **Scenario D (Zoom Options Alignment):**

| Viewport | `tb` (`h / bottom / centerY`) | `qz` (`h / bottom / centerY`) | `bottomDelta` | `centerYDelta` | `heightDelta` | `inlineGap` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `1440×900` (expanded & collapsed) | `44 / 888 / 866` | `44 / 888 / 866` | **`0`** | **`0`** | **`0`** | `265.5` / `414` |
| `1280×800` | `44 / 788 / 766` | `44 / 788 / 766` | **`0`** | **`0`** | **`0`** | `185.5` |
| `1024×768` | `44 / 756 / 734` | `44 / 756 / 734` | **`0`** | **`0`** | **`0`** | `57.5` |
| `768×1024` | `44 / 1012 / 990` | `44 / 1012 / 990` | **`0`** | **`0`** | **`0`** | `50` |
| `390×844` (stacked `< 560px`) | `42 / 832 / 811` | `42 / 782 / 761` | `-50` (8px gap above) | `-50` | **`0`** | stacked |

---

## 6. Automated Test Results

- **Build (`npm run build`):** PASS.
- **Stage 23.4 Test (`tests/stage23-4-floating-inspector-zoom.test.js`):** **`2/2` PASS**.
- **Full Suite (`npm test`):** **`412/417` PASS** (`5` failures — **none** caused by regressions; all 5 are pre-existing or superseded docked-panel test contracts kept **unmodified** per repository rules):
  1. `tests/navigation-toolbar.test.js:186` — expects old `aria-controls="left-nav-panel left-sidebar-panel right-inspector-panel"` (superseded: collapse toggle now controls left chrome only).
  2. `tests/stage18-5-ui-refinement.test.js:667` — expects docked narrow `rightWidth <= 304` (superseded: floating right panel clamps independently to `viewportWidth - 24`).
  3. `tests/workspace-panels.test.js:209` — expects docked `leftWidth + rightWidth <= 960 - 56 - minCanvasWidth` (superseded: floating overlay takes `0px` of flex space).
  4. `tests/workspace-panels.test.js:334` — expects coupled collapse `inspectorEl.classList.contains('is-collapsed') === true` (superseded: Stage 23.4 requires independent right panel visibility).
  5. `tests/stage18-6-image-crop-topbar.test.js` — pre-existing Preview `engines.node` mismatch (`>=22.0.0` vs `>=26.15.1`).

---

## 7. Known Limitations / Pending Manual Verification

1. **Authenticated Server Autosave Persistence Check:** Browser verification ran on `/demo/frame` (session-only sandbox). Layer edits persisted cleanly in-memory across layer switches; authenticated SQLite autosave persistence was not exercised directly in headless Chromium (covered by existing automated persistence suites).
2. **Real-Device Touch & Trackpad Feel:** Mobile drawer slide/scroll ergonomics, trackpad scroll inside the floating inspector, and Dev Mode `<= 740px` stacked visual check on real phones/tablets remain pending manual review.
3. **Owner Sign-Off:** Explicit visual approval and STB HG680P (`Node.js 26.15.1`) sign-off remain pending.

---

**Stage 23.4 Status: `Implementation Complete — Pending Owner Verification`**
