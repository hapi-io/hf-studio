export const WORKSPACE_PANEL_STORAGE_KEY = 'hf-fig.workspace.panels';

export const PANEL_LIMITS = {
  left: { defaultWidth: 240, min: 180, max: 420 },
  right: { defaultWidth: 244, min: 200, max: 420 },
  minCanvasWidth: 320,
  desktopRailWidth: 56,
  compactRailWidth: 44,
  smallViewportBreakpoint: 740,
  mobileDrawerBreakpoint: 900,
};

export function clampPanelWidth(value, min, max, fallback) {
  if (value === null || value === undefined || typeof value === 'boolean') return fallback;
  if (typeof value === 'string' && value.trim() === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(Math.max(min, Math.min(max, num)));
}

export function loadWorkspacePanelWidths(storage) {
  const defaults = {
    leftWidth: PANEL_LIMITS.left.defaultWidth,
    rightWidth: PANEL_LIMITS.right.defaultWidth,
  };
  if (!storage || typeof storage.getItem !== 'function') {
    return defaults;
  }

  try {
    const raw = storage.getItem(WORKSPACE_PANEL_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;

    return {
      leftWidth: clampPanelWidth(
        parsed.leftWidth,
        PANEL_LIMITS.left.min,
        PANEL_LIMITS.left.max,
        defaults.leftWidth,
      ),
      rightWidth: clampPanelWidth(
        parsed.rightWidth,
        PANEL_LIMITS.right.min,
        PANEL_LIMITS.right.max,
        defaults.rightWidth,
      ),
    };
  } catch {
    return defaults;
  }
}

export function saveWorkspacePanelWidths(storage, { leftWidth, rightWidth }) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    const safeLeft = clampPanelWidth(
      leftWidth,
      PANEL_LIMITS.left.min,
      PANEL_LIMITS.left.max,
      PANEL_LIMITS.left.defaultWidth,
    );
    const safeRight = clampPanelWidth(
      rightWidth,
      PANEL_LIMITS.right.min,
      PANEL_LIMITS.right.max,
      PANEL_LIMITS.right.defaultWidth,
    );
    storage.setItem(
      WORKSPACE_PANEL_STORAGE_KEY,
      JSON.stringify({ leftWidth: safeLeft, rightWidth: safeRight }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes rendered left/right panel widths clamped to the available viewport
 * so the canvas always retains a usable minimum width without mutating saved preferences.
 */
export function computeEffectivePanelWidths({
  leftWidth = PANEL_LIMITS.left.defaultWidth,
  rightWidth = PANEL_LIMITS.right.defaultWidth,
  viewportWidth = 1280,
  railWidth = PANEL_LIMITS.desktopRailWidth,
  collapsed = false,
} = {}) {
  const safeLeft = clampPanelWidth(
    leftWidth,
    PANEL_LIMITS.left.min,
    PANEL_LIMITS.left.max,
    PANEL_LIMITS.left.defaultWidth,
  );
  const safeRight = clampPanelWidth(
    rightWidth,
    PANEL_LIMITS.right.min,
    PANEL_LIMITS.right.max,
    PANEL_LIMITS.right.defaultWidth,
  );

  if (collapsed) {
    const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
    const maxRight = Math.max(
      PANEL_LIMITS.right.min,
      Math.min(PANEL_LIMITS.right.max, safeViewport - 24),
    );
    return {
      leftWidth: 0,
      rightWidth: Math.round(Math.max(PANEL_LIMITS.right.min, Math.min(maxRight, safeRight))),
      maxLeft: PANEL_LIMITS.left.max,
      maxRight: Math.round(maxRight),
      minLeft: PANEL_LIMITS.left.min,
      minRight: PANEL_LIMITS.right.min,
      hideRightOnNarrow: false,
    };
  }

  const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const safeRail = Number.isFinite(railWidth) && railWidth >= 0 ? railWidth : PANEL_LIMITS.desktopRailWidth;
  const hideRightOnNarrow = safeViewport <= PANEL_LIMITS.smallViewportBreakpoint;

  if (hideRightOnNarrow) {
    const maxLeft = Math.max(
      140,
      Math.min(PANEL_LIMITS.left.max, safeViewport - safeRail - Math.min(PANEL_LIMITS.minCanvasWidth, Math.max(180, safeViewport - safeRail - 140))),
    );
    const minLeft = Math.min(PANEL_LIMITS.left.min, maxLeft);
    return {
      leftWidth: Math.round(Math.max(minLeft, Math.min(maxLeft, safeLeft))),
      rightWidth: safeRight,
      maxLeft: Math.round(maxLeft),
      maxRight: PANEL_LIMITS.right.max,
      minLeft: Math.round(minLeft),
      minRight: PANEL_LIMITS.right.min,
      hideRightOnNarrow: true,
    };
  }

  const maxTotalPanels = Math.max(
    PANEL_LIMITS.left.min + PANEL_LIMITS.right.min,
    safeViewport - safeRail - PANEL_LIMITS.minCanvasWidth,
  );

  let effectiveLeft = safeLeft;
  let effectiveRight = safeRight;
  if (effectiveLeft + effectiveRight > maxTotalPanels) {
    const overflow = (effectiveLeft + effectiveRight) - maxTotalPanels;
    const rightShrinkRoom = Math.max(0, effectiveRight - PANEL_LIMITS.right.min);
    const shrinkRight = Math.min(rightShrinkRoom, Math.ceil(overflow * 0.55));
    effectiveRight -= shrinkRight;

    const remainingOverflow = overflow - shrinkRight;
    if (remainingOverflow > 0) {
      const leftShrinkRoom = Math.max(0, effectiveLeft - PANEL_LIMITS.left.min);
      const shrinkLeft = Math.min(leftShrinkRoom, remainingOverflow);
      effectiveLeft -= shrinkLeft;
      const stillOver = remainingOverflow - shrinkLeft;
      if (stillOver > 0) {
        effectiveRight = Math.max(PANEL_LIMITS.right.min, effectiveRight - stillOver);
      }
    }
  }

  const maxLeft = Math.max(PANEL_LIMITS.left.min, Math.min(PANEL_LIMITS.left.max, maxTotalPanels - effectiveRight));
  const maxRight = Math.max(PANEL_LIMITS.right.min, Math.min(PANEL_LIMITS.right.max, maxTotalPanels - effectiveLeft));

  return {
    leftWidth: Math.round(effectiveLeft),
    rightWidth: Math.round(effectiveRight),
    maxLeft: Math.round(maxLeft),
    maxRight: Math.round(maxRight),
    minLeft: PANEL_LIMITS.left.min,
    minRight: PANEL_LIMITS.right.min,
    hideRightOnNarrow: false,
  };
}

function getSafeStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage;
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

const INTERACTIVE_POPOVER_SELECTOR = [
  '.dropdown-menu',
  '.custom-select-menu',
  '.hf-select-listbox',
  '.color-picker-popover',
  '.export-options-popover',
  '.context-menu',
  '.hf-context-menu',
  '.hf-modal-backdrop',
  '[data-component="modal"]',
  '[data-component="context-menu"]',
  '[data-component="tooltip"]',
  '[data-component="custom-select"]',
  '[data-component="font-manager-modal"]',
  '.hf-fig-tooltip',
].join(', ');

function safeClosest(target, selector) {
  if (!target || typeof target.closest !== 'function') return null;
  try {
    return target.closest(selector);
  } catch {
    return null;
  }
}

function safeContains(container, target) {
  if (!container || !target || typeof container.contains !== 'function') return false;
  try {
    return container.contains(target);
  } catch {
    return false;
  }
}

export function initWorkspacePanels({
  state,
  bus,
  storage,
  onLayoutChange,
} = {}) {
  const workspaceEl = document.querySelector('[data-component="workspace"]');
  const railEl = document.querySelector('[data-component="left-nav"]');
  const sidebarEl = document.querySelector('[data-component="left-sidebar"]');
  const inspectorEl = document.querySelector('[data-component="right-inspector"]');
  const leftResizer = document.querySelector('[data-panel-resizer="left"]');
  const rightResizer = document.querySelector('[data-panel-resizer="right"]');
  const toggleButton = document.querySelector('[data-action="toggle-workspace"]');
  const mobileLeftBtn = document.querySelector('[data-action="toggle-mobile-left-panel"]');
  const layersTriggerBtns = Array.from(
    document.querySelectorAll('[data-action="toggle-mobile-right-panel"], [data-layers-overlay-trigger]') || [],
  ).filter((el, idx, arr) => arr.indexOf(el) === idx);
  const mobileLeftCloseBtns = Array.from(document.querySelectorAll('[data-action="close-mobile-left-panel"]') || []);
  const mobileRightCloseBtns = Array.from(document.querySelectorAll('[data-action="close-mobile-right-panel"]') || []);
  const mobileScrim = document.querySelector('[data-workspace-mobile-scrim]');
  const appRootEl = document.querySelector('.hf-fig-app');

  const safeStorage = getSafeStorage(storage);
  const saved = loadWorkspacePanelWidths(safeStorage);
  state.leftPanelWidth = saved.leftWidth;
  state.rightPanelWidth = saved.rightWidth;
  if (typeof state.workspaceCollapsed !== 'boolean') {
    state.workspaceCollapsed = false;
  }
  state.floatingRightPanelOpen = false;

  let activeDrag = null;
  let mobileLeftOpen = false;
  let mobileRightOpen = false;
  let lastViewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;
  let lastNarrowHidden = false;
  let collapsedRightSlotWidth = null;
  let wasMobileViewport = lastViewportWidth <= PANEL_LIMITS.mobileDrawerBreakpoint;

  function isMobileDrawerViewport() {
    const w = typeof window !== 'undefined' ? window.innerWidth : lastViewportWidth;
    return w <= PANEL_LIMITS.mobileDrawerBreakpoint;
  }

  function isDevStackedViewport() {
    const w = typeof window !== 'undefined' ? window.innerWidth : lastViewportWidth;
    return Boolean(appRootEl?.classList?.contains('is-dev-mode') && w <= PANEL_LIMITS.smallViewportBreakpoint);
  }

  function measureDockedRightSlotWidth(fallbackRightWidth) {
    if (
      inspectorEl
      && typeof inspectorEl.getBoundingClientRect === 'function'
      && !inspectorEl.classList?.contains('is-floating-overlay')
    ) {
      const inspRect = inspectorEl.getBoundingClientRect();
      const resizerRect = rightResizer && typeof rightResizer.getBoundingClientRect === 'function'
        ? rightResizer.getBoundingClientRect()
        : null;
      const resizerFlowWidth = resizerRect && resizerRect.width > 0 ? Math.max(0, resizerRect.width - 4) : 1;
      if (Number.isFinite(inspRect?.width) && inspRect.width > 0) {
        return Math.round((inspRect.width + resizerFlowWidth) * 100) / 100;
      }
    }
    return Math.round(fallbackRightWidth + 1);
  }

  function applyCollapsedRightSlot() {
    if (!workspaceEl?.style || typeof workspaceEl.style.setProperty !== 'function') return;
    if (state.workspaceCollapsed && Number.isFinite(collapsedRightSlotWidth) && collapsedRightSlotWidth > 0) {
      workspaceEl.style.setProperty('--hf-fig-collapsed-right-slot', `${collapsedRightSlotWidth}px`);
    } else if (typeof workspaceEl.style.removeProperty === 'function') {
      workspaceEl.style.removeProperty('--hf-fig-collapsed-right-slot');
    } else {
      workspaceEl.style.setProperty('--hf-fig-collapsed-right-slot', '');
    }
  }

  function isTargetInsideFloatingContext(target) {
    if (!target) return false;
    if (safeContains(inspectorEl, target)) return true;
    if (safeContains(rightResizer, target)) return true;
    for (const btn of layersTriggerBtns) {
      if (safeContains(btn, target)) return true;
    }
    if (safeClosest(target, INTERACTIVE_POPOVER_SELECTOR)) return true;
    if (target.dataset?.layersOverlayTrigger !== undefined) return true;
    if (safeClosest(target, '[data-layers-overlay-trigger]')) return true;
    return false;
  }

  function syncRightPanelPresentation({ notify = true } = {}) {
    const collapsed = Boolean(state.workspaceCollapsed);
    const inMobile = isMobileDrawerViewport();
    const inDevStacked = isDevStackedViewport();

    // Floating overlay mode is strictly active ONLY when left workspace is collapsed on desktop (>900px).
    const floatingActive = collapsed && Boolean(state.floatingRightPanelOpen) && !inMobile && !inDevStacked;
    if ((!collapsed || inMobile || inDevStacked) && state.floatingRightPanelOpen) {
      state.floatingRightPanelOpen = false;
    }

    workspaceEl?.classList?.toggle('is-floating-right-open', floatingActive);
    inspectorEl?.classList?.toggle('is-floating-overlay', floatingActive);
    rightResizer?.classList?.toggle('is-floating-resizer', floatingActive);

    if (inDevStacked) {
      inspectorEl?.classList?.remove?.('is-collapsed');
      if (rightResizer) rightResizer.hidden = true;
    } else if (inMobile) {
      inspectorEl?.classList?.remove?.('is-collapsed');
      if (rightResizer) rightResizer.hidden = true;
    } else if (collapsed) {
      inspectorEl?.classList?.toggle('is-collapsed', !floatingActive);
      if (rightResizer) rightResizer.hidden = !floatingActive;
    } else {
      // Mode A: Normal docked layout
      inspectorEl?.classList?.remove?.('is-collapsed');
      if (rightResizer) rightResizer.hidden = lastNarrowHidden;
    }

    applyCollapsedRightSlot();

    const triggerExpanded = inMobile ? mobileRightOpen : floatingActive;
    for (const btn of layersTriggerBtns) {
      btn.setAttribute('aria-expanded', String(triggerExpanded));
      btn.classList?.toggle('is-active', triggerExpanded);
    }

    if (notify) {
      notifyLayoutChange();
    }
  }

  function syncMobileDrawer({ notify = true } = {}) {
    const inMobile = isMobileDrawerViewport();
    const inDevStacked = isDevStackedViewport();
    const viewportChangedMode = inMobile !== wasMobileViewport;

    if (viewportChangedMode) {
      wasMobileViewport = inMobile;
      mobileLeftOpen = false;
      mobileRightOpen = false;
      if (inMobile) {
        state.floatingRightPanelOpen = false;
      }
    }

    if (!inMobile) {
      mobileLeftOpen = false;
      mobileRightOpen = false;
    }

    workspaceEl?.classList?.toggle('is-mobile-left-open', inMobile && mobileLeftOpen);
    workspaceEl?.classList?.toggle('is-mobile-right-open', inMobile && !inDevStacked && mobileRightOpen);
    mobileLeftBtn?.setAttribute?.('aria-expanded', String(inMobile && mobileLeftOpen));
    mobileLeftBtn?.classList?.toggle('is-active', inMobile && mobileLeftOpen);

    const scrimVisible = inMobile && !inDevStacked && (mobileLeftOpen || mobileRightOpen);
    if (mobileScrim) {
      mobileScrim.hidden = !scrimVisible;
    }

    syncRightPanelPresentation({ notify: false });
    if (notify) {
      notifyLayoutChange();
    }
  }

  function setMobileDrawer(nextDrawer) {
    if (!isMobileDrawerViewport()) {
      mobileLeftOpen = false;
      mobileRightOpen = false;
      syncMobileDrawer({ notify: false });
      return;
    }
    mobileLeftOpen = nextDrawer === 'left';
    mobileRightOpen = nextDrawer === 'right';
    syncMobileDrawer({ notify: true });
  }

  function openFloatingRightPanel() {
    if (!state.workspaceCollapsed || isMobileDrawerViewport() || isDevStackedViewport()) {
      return false;
    }
    if (state.floatingRightPanelOpen) {
      return true;
    }
    if (!Number.isFinite(collapsedRightSlotWidth) || collapsedRightSlotWidth <= 0) {
      collapsedRightSlotWidth = measureDockedRightSlotWidth(state.rightPanelWidth);
    }
    state.floatingRightPanelOpen = true;
    applyCollapsedRightSlot();
    applyWidths();
    syncRightPanelPresentation({ notify: true });
    bus?.emit('right-panel:visibility-changed', { open: true, mode: 'floating' });
    return true;
  }

  function closeFloatingRightPanel({ focusTrigger = false } = {}) {
    if (!state.floatingRightPanelOpen) return false;
    if (activeDrag?.side === 'right') {
      finishDrag(null, true);
    }
    state.floatingRightPanelOpen = false;
    syncRightPanelPresentation({ notify: true });
    bus?.emit('right-panel:visibility-changed', { open: false, mode: 'floating' });
    if (focusTrigger) {
      layersTriggerBtns[0]?.focus?.();
    }
    return true;
  }

  function handleLayersTriggerClick() {
    if (isMobileDrawerViewport()) {
      setMobileDrawer(mobileRightOpen ? null : 'right');
      return;
    }
    // In collapsed desktop mode, clicking Layers opens the floating overlay (NOT a manual toggle-close button).
    if (state.workspaceCollapsed) {
      openFloatingRightPanel();
    }
  }

  function getRailWidth() {
    if (railEl && typeof railEl.getBoundingClientRect === 'function') {
      const w = railEl.getBoundingClientRect().width;
      if (Number.isFinite(w) && w > 0) return w;
    }
    return lastViewportWidth <= 640 ? PANEL_LIMITS.compactRailWidth : PANEL_LIMITS.desktopRailWidth;
  }

  function notifyLayoutChange() {
    if (typeof onLayoutChange === 'function') {
      onLayoutChange();
    }
    bus?.emit('workspace:layout-changed', {
      collapsed: state.workspaceCollapsed,
      floatingRightPanelOpen: Boolean(state.floatingRightPanelOpen),
      leftWidth: state.leftPanelWidth,
      rightWidth: state.rightPanelWidth,
    });
  }

  function applyWidths() {
    lastViewportWidth = typeof window !== 'undefined' ? window.innerWidth : lastViewportWidth;
    const effective = computeEffectivePanelWidths({
      leftWidth: state.leftPanelWidth,
      rightWidth: state.rightPanelWidth,
      viewportWidth: lastViewportWidth,
      railWidth: getRailWidth(),
      collapsed: state.workspaceCollapsed,
    });
    lastNarrowHidden = Boolean(effective.hideRightOnNarrow);

    if (workspaceEl && workspaceEl.style && typeof workspaceEl.style.setProperty === 'function') {
      if (!state.workspaceCollapsed) {
        workspaceEl.style.setProperty('--hf-fig-sidebar-width', `${effective.leftWidth}px`);
      }
      workspaceEl.style.setProperty('--hf-fig-inspector-width', `${effective.rightWidth}px`);
      workspaceEl.classList.toggle('is-right-narrow-hidden', !state.workspaceCollapsed && effective.hideRightOnNarrow);
    }

    if (leftResizer) {
      leftResizer.setAttribute('aria-valuemin', String(effective.minLeft));
      leftResizer.setAttribute('aria-valuemax', String(effective.maxLeft));
      leftResizer.setAttribute('aria-valuenow', String(state.workspaceCollapsed ? state.leftPanelWidth : effective.leftWidth));
    }

    if (rightResizer) {
      const shouldHideRight = isMobileDrawerViewport()
        || isDevStackedViewport()
        || (state.workspaceCollapsed ? !state.floatingRightPanelOpen : effective.hideRightOnNarrow);
      rightResizer.hidden = shouldHideRight;
      rightResizer.setAttribute('aria-valuemin', String(effective.minRight));
      rightResizer.setAttribute('aria-valuemax', String(effective.maxRight));
      rightResizer.setAttribute('aria-valuenow', String(effective.rightWidth));
    }

    return effective;
  }

  function syncCollapseState({ notify = true } = {}) {
    const collapsed = Boolean(state.workspaceCollapsed);
    if (!collapsed) {
      state.floatingRightPanelOpen = false;
    }

    appRootEl?.classList?.toggle('is-workspace-collapsed', collapsed);
    workspaceEl?.classList?.toggle('is-workspace-collapsed', collapsed);
    railEl?.classList?.toggle('is-collapsed', collapsed);
    sidebarEl?.classList?.toggle('is-collapsed', collapsed);

    if (leftResizer) leftResizer.hidden = collapsed;

    const label = collapsed ? 'Expand workspace' : 'Collapse workspace';
    const iconHref = collapsed ? '#ico-sidebar-expand' : '#ico-sidebar';
    if (toggleButton) {
      toggleButton.setAttribute('aria-expanded', String(!collapsed));
      toggleButton.setAttribute('aria-label', label);
      toggleButton.dataset.tooltip = label;
      toggleButton.dataset.tooltipPlacement = collapsed ? 'right' : 'bottom';
      const useEl = toggleButton.querySelector?.('use');
      if (useEl && typeof useEl.setAttribute === 'function') {
        useEl.setAttribute('href', iconHref);
      }
      bus?.emit('tooltip:refresh', { target: toggleButton });
    }

    applyWidths();
    syncRightPanelPresentation({ notify: false });
    if (notify) {
      notifyLayoutChange();
    }
  }

  function setCollapsed(nextCollapsed) {
    const target = Boolean(nextCollapsed);
    if (state.workspaceCollapsed === target) return;
    if (activeDrag) finishDrag(null, true);
    if (target) {
      const docked = computeEffectivePanelWidths({
        leftWidth: state.leftPanelWidth,
        rightWidth: state.rightPanelWidth,
        viewportWidth: typeof window !== 'undefined' ? window.innerWidth : lastViewportWidth,
        railWidth: getRailWidth(),
        collapsed: false,
      });
      collapsedRightSlotWidth = measureDockedRightSlotWidth(docked.rightWidth);
    } else {
      collapsedRightSlotWidth = null;
    }
    state.workspaceCollapsed = target;
    state.floatingRightPanelOpen = false;
    syncCollapseState({ notify: true });
  }

  function toggleCollapsed() {
    setCollapsed(!state.workspaceCollapsed);
  }

  function setPanelWidth(side, nextWidth, { persist = true } = {}) {
    const effective = computeEffectivePanelWidths({
      leftWidth: state.leftPanelWidth,
      rightWidth: state.rightPanelWidth,
      viewportWidth: typeof window !== 'undefined' ? window.innerWidth : lastViewportWidth,
      railWidth: getRailWidth(),
      collapsed: state.workspaceCollapsed,
    });

    if (side === 'left') {
      state.leftPanelWidth = clampPanelWidth(
        nextWidth,
        effective.minLeft,
        effective.maxLeft,
        PANEL_LIMITS.left.defaultWidth,
      );
    } else if (side === 'right') {
      state.rightPanelWidth = clampPanelWidth(
        nextWidth,
        effective.minRight,
        effective.maxRight,
        PANEL_LIMITS.right.defaultWidth,
      );
    }

    applyWidths();
    if (persist) {
      saveWorkspacePanelWidths(safeStorage, {
        leftWidth: state.leftPanelWidth,
        rightWidth: state.rightPanelWidth,
      });
    }
    notifyLayoutChange();
  }

  function acquireCapture(target, pointerId) {
    if (target && typeof target.setPointerCapture === 'function') {
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // Fallback smoothly when capture is unavailable
      }
    }
  }

  function releaseCapture(target, pointerId) {
    if (target && typeof target.releasePointerCapture === 'function') {
      try {
        if (target.hasPointerCapture?.(pointerId)) {
          target.releasePointerCapture(pointerId);
        }
      } catch {
        // Already released
      }
    }
  }

  function finishDrag(event, cancelled = false) {
    if (!activeDrag) return;
    if (event && event.pointerId !== activeDrag.pointerId) return;

    const drag = activeDrag;
    activeDrag = null;
    releaseCapture(drag.handle, drag.pointerId);
    drag.handle.classList.remove('is-active');
    workspaceEl?.classList.remove('is-resizing');

    if (cancelled) {
      if (drag.side === 'left') {
        state.leftPanelWidth = drag.startWidth;
      } else {
        state.rightPanelWidth = drag.startWidth;
      }
      applyWidths();
      notifyLayoutChange();
      return;
    }

    saveWorkspacePanelWidths(safeStorage, {
      leftWidth: state.leftPanelWidth,
      rightWidth: state.rightPanelWidth,
    });
    notifyLayoutChange();
  }

  function startDrag(side, handle, event) {
    if (event.button !== 0) return;
    if (side === 'left' && state.workspaceCollapsed) return;
    if (side === 'right' && state.workspaceCollapsed && !state.floatingRightPanelOpen) return;
    event.preventDefault();
    event.stopPropagation();

    if (activeDrag) finishDrag(null, true);

    const startWidth = side === 'left' ? state.leftPanelWidth : state.rightPanelWidth;
    activeDrag = {
      side,
      handle,
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth,
    };

    handle.classList.add('is-active');
    workspaceEl?.classList.add('is-resizing');
    acquireCapture(handle, event.pointerId);
  }

  const onPointerMove = (event) => {
    if (!activeDrag || event.pointerId !== activeDrag.pointerId) return;
    event.preventDefault();
    const deltaX = event.clientX - activeDrag.startX;
    const rawNext = activeDrag.side === 'left'
      ? activeDrag.startWidth + deltaX
      : activeDrag.startWidth - deltaX;
    setPanelWidth(activeDrag.side, rawNext, { persist: false });
  };

  const onPointerUp = (event) => finishDrag(event, false);
  const onPointerCancel = (event) => finishDrag(event, true);
  const onLostPointerCapture = (event) => {
    if (activeDrag && event.pointerId === activeDrag.pointerId) {
      finishDrag(event, true);
    }
  };
  const onWindowBlur = () => {
    if (activeDrag) finishDrag(null, true);
  };
  const onWindowResize = () => {
    if (state.workspaceCollapsed && !isMobileDrawerViewport() && !isDevStackedViewport()) {
      const docked = computeEffectivePanelWidths({
        leftWidth: state.leftPanelWidth,
        rightWidth: state.rightPanelWidth,
        viewportWidth: typeof window !== 'undefined' ? window.innerWidth : lastViewportWidth,
        railWidth: getRailWidth(),
        collapsed: false,
      });
      collapsedRightSlotWidth = Math.round(docked.rightWidth + 1);
      if (workspaceEl?.style && typeof workspaceEl.style.setProperty === 'function') {
        workspaceEl.style.setProperty('--hf-fig-sidebar-width', `${docked.leftWidth}px`);
      }
      applyCollapsedRightSlot();
    }
    applyWidths();
    syncMobileDrawer({ notify: false });
    notifyLayoutChange();
  };

  const onMobileLeftToggle = () => setMobileDrawer(mobileLeftOpen ? null : 'left');
  const onMobileLeftClose = () => {
    mobileLeftOpen = false;
    syncMobileDrawer({ notify: true });
  };
  const onMobileRightClose = () => {
    mobileRightOpen = false;
    syncMobileDrawer({ notify: true });
  };
  const onScrimClick = () => {
    mobileLeftOpen = false;
    mobileRightOpen = false;
    syncMobileDrawer({ notify: true });
  };

  const onInspectorWheel = (event) => {
    event.stopPropagation();
  };

  const onDocumentPointerDown = (event) => {
    if (!state.workspaceCollapsed || !state.floatingRightPanelOpen) return;
    if (isMobileDrawerViewport() || isDevStackedViewport()) return;
    if (activeDrag?.side === 'right') return;
    if (isTargetInsideFloatingContext(event.target)) return;
    closeFloatingRightPanel({ focusTrigger: false });
  };

  const onDocumentFocusIn = (event) => {
    if (!state.workspaceCollapsed || !state.floatingRightPanelOpen) return;
    if (isMobileDrawerViewport() || isDevStackedViewport()) return;
    if (activeDrag?.side === 'right') return;
    if (!event.target || event.target === document.body || event.target === document.documentElement) return;
    if (isTargetInsideFloatingContext(event.target)) return;
    closeFloatingRightPanel({ focusTrigger: false });
  };

  const onKeyDown = (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (state.openMenu) return;
    if (state.textEditor?.isEditing?.()) return;
    if (state.prototypePreviewOpen || state.shareDialogOpen) return;

    const modalEl = document.querySelector?.('.hf-modal-backdrop:not([hidden]), [data-component="modal"]:not([hidden])');
    if (modalEl) return;

    if (mobileLeftOpen || mobileRightOpen) {
      event.preventDefault();
      mobileLeftOpen = false;
      mobileRightOpen = false;
      syncMobileDrawer({ notify: true });
      return;
    }

    if (state.workspaceCollapsed && state.floatingRightPanelOpen && !isDevStackedViewport()) {
      event.preventDefault();
      closeFloatingRightPanel({ focusTrigger: true });
    }
  };

  const onResizerKeyDown = (side) => (event) => {
    if (side === 'left' && state.workspaceCollapsed) return;
    if (side === 'right' && state.workspaceCollapsed && !state.floatingRightPanelOpen) return;
    const step = event.shiftKey ? 48 : 16;
    const current = side === 'left' ? state.leftPanelWidth : state.rightPanelWidth;
    const limits = PANEL_LIMITS[side];
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setPanelWidth(side, side === 'left' ? current - step : current + step);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setPanelWidth(side, side === 'left' ? current + step : current - step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setPanelWidth(side, limits.min);
    } else if (event.key === 'End') {
      event.preventDefault();
      setPanelWidth(side, limits.max);
    }
  };

  const onLeftDown = (e) => startDrag('left', leftResizer, e);
  const onRightDown = (e) => startDrag('right', rightResizer, e);
  const onLeftDblClick = () => setPanelWidth('left', PANEL_LIMITS.left.defaultWidth);
  const onRightDblClick = () => setPanelWidth('right', PANEL_LIMITS.right.defaultWidth);
  const onLeftKey = onResizerKeyDown('left');
  const onRightKey = onResizerKeyDown('right');
  const onToggleClick = () => bus?.emit('workspace:toggle-collapse');

  leftResizer?.addEventListener('pointerdown', onLeftDown);
  leftResizer?.addEventListener('dblclick', onLeftDblClick);
  leftResizer?.addEventListener('keydown', onLeftKey);
  rightResizer?.addEventListener('pointerdown', onRightDown);
  rightResizer?.addEventListener('dblclick', onRightDblClick);
  rightResizer?.addEventListener('keydown', onRightKey);

  inspectorEl?.addEventListener?.('wheel', onInspectorWheel);
  toggleButton?.addEventListener('click', onToggleClick);
  mobileLeftBtn?.addEventListener('click', onMobileLeftToggle);
  for (const btn of layersTriggerBtns) {
    btn.addEventListener('click', handleLayersTriggerClick);
  }
  mobileScrim?.addEventListener('click', onScrimClick);
  for (const btn of mobileLeftCloseBtns) {
    btn.addEventListener('click', onMobileLeftClose);
  }
  for (const btn of mobileRightCloseBtns) {
    btn.addEventListener('click', onMobileRightClose);
  }
  document?.addEventListener?.('pointerdown', onDocumentPointerDown);
  document?.addEventListener?.('focusin', onDocumentFocusIn);
  document?.addEventListener?.('keydown', onKeyDown);

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('lostpointercapture', onLostPointerCapture, { capture: true });
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('resize', onWindowResize);

  const onTransitionEnd = (event) => {
    if (event.propertyName === 'width' || event.propertyName === 'opacity') {
      notifyLayoutChange();
    }
  };
  workspaceEl?.addEventListener('transitionend', onTransitionEnd);

  const unsubs = [
    bus?.on('workspace:toggle-collapse', toggleCollapsed),
    bus?.on('workspace:set-collapsed', ({ collapsed } = {}) => setCollapsed(collapsed)),
    bus?.on('layers-overlay:open', openFloatingRightPanel),
    bus?.on('layers-overlay:close', () => closeFloatingRightPanel({ focusTrigger: false })),
    bus?.on('tool:select', ({ tool } = {}) => {
      if (state.workspaceCollapsed && state.floatingRightPanelOpen && tool && tool !== state.activeTool) {
        closeFloatingRightPanel({ focusTrigger: false });
      }
    }),
    bus?.on('dev:mode-changed', () => syncMobileDrawer({ notify: false })),
    bus?.on('tabs:changed', ({ group } = {}) => {
      if (group === 'leftnav') {
        if (isMobileDrawerViewport()) {
          setMobileDrawer('left');
        } else if (state.workspaceCollapsed) {
          setCollapsed(false);
        }
      }
    }),
  ].filter(Boolean);

  syncCollapseState({ notify: false });
  syncMobileDrawer({ notify: false });

  function destroy() {
    leftResizer?.removeEventListener('pointerdown', onLeftDown);
    leftResizer?.removeEventListener('dblclick', onLeftDblClick);
    leftResizer?.removeEventListener('keydown', onLeftKey);
    rightResizer?.removeEventListener('pointerdown', onRightDown);
    rightResizer?.removeEventListener('dblclick', onRightDblClick);
    rightResizer?.removeEventListener('keydown', onRightKey);
    inspectorEl?.removeEventListener?.('wheel', onInspectorWheel);
    toggleButton?.removeEventListener('click', onToggleClick);
    mobileLeftBtn?.removeEventListener('click', onMobileLeftToggle);
    for (const btn of layersTriggerBtns) {
      btn.removeEventListener('click', handleLayersTriggerClick);
    }
    mobileScrim?.removeEventListener('click', onScrimClick);
    for (const btn of mobileLeftCloseBtns) {
      btn.removeEventListener('click', onMobileLeftClose);
    }
    for (const btn of mobileRightCloseBtns) {
      btn.removeEventListener('click', onMobileRightClose);
    }
    document?.removeEventListener?.('pointerdown', onDocumentPointerDown);
    document?.removeEventListener?.('focusin', onDocumentFocusIn);
    document?.removeEventListener?.('keydown', onKeyDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('lostpointercapture', onLostPointerCapture, { capture: true });
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('resize', onWindowResize);
    workspaceEl?.removeEventListener('transitionend', onTransitionEnd);
    for (const unsub of unsubs) {
      if (typeof unsub === 'function') unsub();
    }
  }

  return {
    toggleCollapsed,
    setCollapsed,
    openFloatingRightPanel,
    closeFloatingRightPanel,
    setPanelWidth,
    applyWidths,
    destroy,
  };
}
