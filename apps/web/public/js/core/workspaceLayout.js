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
    return {
      leftWidth: 0,
      rightWidth: safeRight,
      maxLeft: PANEL_LIMITS.left.max,
      maxRight: Math.round(Math.max(PANEL_LIMITS.right.min, Math.min(PANEL_LIMITS.right.max, (Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280) - 24))),
      minLeft: PANEL_LIMITS.left.min,
      minRight: PANEL_LIMITS.right.min,
      hideRightOnNarrow: false,
    };
  }

  const safeViewport = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const safeRail = Number.isFinite(railWidth) && railWidth >= 0 ? railWidth : PANEL_LIMITS.desktopRailWidth;
  // Floating right inspector overlays the canvas without consuming flex layout space.
  const maxLeft = Math.max(
    140,
    Math.min(PANEL_LIMITS.left.max, safeViewport - safeRail - Math.min(PANEL_LIMITS.minCanvasWidth, Math.max(220, safeViewport - safeRail - 140))),
  );
  const minLeft = Math.min(PANEL_LIMITS.left.min, maxLeft);
  const effectiveLeft = Math.max(minLeft, Math.min(maxLeft, safeLeft));

  const maxRight = Math.max(
    PANEL_LIMITS.right.min,
    Math.min(PANEL_LIMITS.right.max, safeViewport - 24),
  );
  const effectiveRight = Math.max(PANEL_LIMITS.right.min, Math.min(maxRight, safeRight));

  return {
    leftWidth: Math.round(effectiveLeft),
    rightWidth: Math.round(effectiveRight),
    maxLeft: Math.round(maxLeft),
    maxRight: Math.round(maxRight),
    minLeft: Math.round(minLeft),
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
  const rightPanelToggleBtns = Array.from(
    document.querySelectorAll('[data-action="toggle-mobile-right-panel"], [data-right-panel-toggle]') || [],
  ).filter((el, idx, arr) => arr.indexOf(el) === idx);
  const mobileLeftCloseBtns = Array.from(document.querySelectorAll('[data-action="close-mobile-left-panel"]') || []);
  const rightPanelCloseBtns = Array.from(
    document.querySelectorAll('[data-action="close-mobile-right-panel"], [data-right-panel-close]') || [],
  ).filter((el, idx, arr) => arr.indexOf(el) === idx);
  const mobileScrim = document.querySelector('[data-workspace-mobile-scrim]');
  const appRootEl = document.querySelector('.hf-fig-app');

  const safeStorage = getSafeStorage(storage);
  const saved = loadWorkspacePanelWidths(safeStorage);
  state.leftPanelWidth = saved.leftWidth;
  state.rightPanelWidth = saved.rightWidth;
  if (typeof state.workspaceCollapsed !== 'boolean') {
    state.workspaceCollapsed = false;
  }

  let activeDrag = null;
  let mobileLeftOpen = false;
  let lastViewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280;
  let wasMobileViewport = lastViewportWidth <= PANEL_LIMITS.mobileDrawerBreakpoint;

  if (typeof state.rightPanelOpen !== 'boolean') {
    state.rightPanelOpen = !wasMobileViewport;
  } else if (wasMobileViewport && state.rightPanelOpen === true) {
    // On initial narrow mobile load, start with the canvas unobstructed.
    state.rightPanelOpen = false;
  }
  let lastDesktopRightOpen = wasMobileViewport ? true : Boolean(state.rightPanelOpen);

  function isMobileDrawerViewport() {
    const w = typeof window !== 'undefined' ? window.innerWidth : lastViewportWidth;
    return w <= PANEL_LIMITS.mobileDrawerBreakpoint;
  }

  function isDevStackedViewport() {
    const w = typeof window !== 'undefined' ? window.innerWidth : lastViewportWidth;
    return Boolean(appRootEl?.classList?.contains('is-dev-mode') && w <= PANEL_LIMITS.smallViewportBreakpoint);
  }

  function syncRightPanelState({ notify = true } = {}) {
    const inMobile = isMobileDrawerViewport();
    const inDevStacked = isDevStackedViewport();
    const rightOpen = inDevStacked ? true : Boolean(state.rightPanelOpen);

    workspaceEl?.classList?.toggle('is-right-panel-closed', !rightOpen);
    inspectorEl?.classList?.toggle('is-panel-hidden', !rightOpen);
    // Keep legacy is-collapsed off the floating panel unless explicitly closed via right panel state.
    inspectorEl?.classList?.remove?.('is-collapsed');
    workspaceEl?.classList?.toggle('is-mobile-right-open', inMobile && !inDevStacked && rightOpen);

    if (rightResizer) {
      rightResizer.hidden = !rightOpen || inMobile;
    }

    const toggleLabel = rightOpen ? 'Hide Layer properties panel' : 'Show Layer properties panel';
    for (const btn of rightPanelToggleBtns) {
      btn.setAttribute('aria-expanded', String(rightOpen));
      btn.setAttribute('aria-label', toggleLabel);
      btn.classList?.toggle('is-active', rightOpen);
    }

    const scrimVisible = inMobile && !inDevStacked && (mobileLeftOpen || rightOpen);
    if (mobileScrim) {
      mobileScrim.hidden = !scrimVisible;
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
      if (inMobile) {
        // Switching from desktop to mobile: remember desktop preference and avoid auto-covering mobile canvas.
        lastDesktopRightOpen = Boolean(state.rightPanelOpen);
        state.rightPanelOpen = false;
      } else {
        // Switching back to desktop: restore user's desktop right panel state.
        mobileLeftOpen = false;
        state.rightPanelOpen = Boolean(lastDesktopRightOpen);
      }
    }

    if (!inMobile) {
      mobileLeftOpen = false;
    }

    workspaceEl?.classList?.toggle('is-mobile-left-open', inMobile && mobileLeftOpen);
    mobileLeftBtn?.setAttribute?.('aria-expanded', String(inMobile && mobileLeftOpen));
    mobileLeftBtn?.classList?.toggle('is-active', inMobile && mobileLeftOpen);

    const scrimVisible = inMobile && !inDevStacked && (mobileLeftOpen || Boolean(state.rightPanelOpen));
    if (mobileScrim) {
      mobileScrim.hidden = !scrimVisible;
    }

    syncRightPanelState({ notify: false });
    if (notify) {
      notifyLayoutChange();
    }
  }

  function setMobileDrawer(nextDrawer) {
    if (!isMobileDrawerViewport()) {
      mobileLeftOpen = false;
      syncMobileDrawer({ notify: false });
      return;
    }
    if (nextDrawer === 'left') {
      mobileLeftOpen = true;
      state.rightPanelOpen = false;
    } else if (nextDrawer === 'right') {
      mobileLeftOpen = false;
      state.rightPanelOpen = true;
    } else {
      mobileLeftOpen = false;
      state.rightPanelOpen = false;
    }
    syncMobileDrawer({ notify: true });
  }

  function setRightPanelOpen(nextOpen, { focusToggle = false } = {}) {
    const inDevStacked = isDevStackedViewport();
    if (inDevStacked) {
      syncRightPanelState({ notify: false });
      return;
    }
    const target = Boolean(nextOpen);
    if (target === false && activeDrag?.side === 'right') {
      finishDrag(null, true);
    }
    if (state.rightPanelOpen === target && !focusToggle) return;
    state.rightPanelOpen = target;
    if (!isMobileDrawerViewport()) {
      lastDesktopRightOpen = target;
    } else if (target) {
      // On narrow mobile screens, keep left drawer closed when opening floating right panel.
      mobileLeftOpen = false;
      workspaceEl?.classList?.remove('is-mobile-left-open');
      mobileLeftBtn?.setAttribute?.('aria-expanded', 'false');
      mobileLeftBtn?.classList?.remove('is-active');
    }

    syncRightPanelState({ notify: true });
    bus?.emit('right-panel:visibility-changed', { open: target });

    if (!target && focusToggle) {
      rightPanelToggleBtns[0]?.focus?.();
    }
  }

  function toggleRightPanel() {
    setRightPanelOpen(!state.rightPanelOpen);
  }

  function toggleMobileDrawer(side) {
    if (side === 'right') {
      toggleRightPanel();
      return;
    }
    setMobileDrawer(mobileLeftOpen ? null : 'left');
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
      rightPanelOpen: state.rightPanelOpen,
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

    if (workspaceEl && workspaceEl.style && typeof workspaceEl.style.setProperty === 'function') {
      if (!state.workspaceCollapsed) {
        workspaceEl.style.setProperty('--hf-fig-sidebar-width', `${effective.leftWidth}px`);
      }
      workspaceEl.style.setProperty('--hf-fig-inspector-width', `${effective.rightWidth}px`);
      workspaceEl.classList.remove('is-right-narrow-hidden');
    }

    if (leftResizer) {
      leftResizer.setAttribute('aria-valuemin', String(effective.minLeft));
      leftResizer.setAttribute('aria-valuemax', String(effective.maxLeft));
      leftResizer.setAttribute('aria-valuenow', String(state.workspaceCollapsed ? state.leftPanelWidth : effective.leftWidth));
    }

    if (rightResizer) {
      rightResizer.setAttribute('aria-valuemin', String(effective.minRight));
      rightResizer.setAttribute('aria-valuemax', String(effective.maxRight));
      rightResizer.setAttribute('aria-valuenow', String(effective.rightWidth));
    }

    return effective;
  }

  function syncCollapseState({ notify = true } = {}) {
    const collapsed = Boolean(state.workspaceCollapsed);

    workspaceEl?.classList.toggle('is-workspace-collapsed', collapsed);
    railEl?.classList.toggle('is-collapsed', collapsed);
    sidebarEl?.classList.toggle('is-collapsed', collapsed);
    // Keep right inspector strictly independent of left workspace collapse.
    inspectorEl?.classList?.remove?.('is-collapsed');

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
    syncRightPanelState({ notify: false });
    if (notify) {
      notifyLayoutChange();
    }
  }

  function setCollapsed(nextCollapsed) {
    const target = Boolean(nextCollapsed);
    if (state.workspaceCollapsed === target) return;
    if (activeDrag?.side === 'left') finishDrag(null, true);
    state.workspaceCollapsed = target;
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
      collapsed: false,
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
    if (side === 'right' && !state.rightPanelOpen) return;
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
    applyWidths();
    syncMobileDrawer({ notify: false });
    notifyLayoutChange();
  };

  const onMobileLeftToggle = () => toggleMobileDrawer('left');
  const onRightPanelToggle = () => toggleRightPanel();
  const onMobileLeftClose = () => {
    mobileLeftOpen = false;
    syncMobileDrawer({ notify: true });
  };
  const onRightPanelClose = () => setRightPanelOpen(false, { focusToggle: true });
  const onScrimClick = () => {
    if (mobileLeftOpen) {
      mobileLeftOpen = false;
    }
    if (isMobileDrawerViewport() && state.rightPanelOpen) {
      state.rightPanelOpen = false;
    }
    syncMobileDrawer({ notify: true });
  };

  const onInspectorWheel = (event) => {
    event.stopPropagation();
  };

  const onKeyDown = (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (state.openMenu) return;
    if (state.textEditor?.isEditing?.()) return;
    if (state.prototypePreviewOpen || state.shareDialogOpen) return;

    const modalEl = document.querySelector?.('.hf-modal-backdrop:not([hidden]), [data-component="modal"]:not([hidden])');
    if (modalEl) return;

    if (mobileLeftOpen) {
      event.preventDefault();
      mobileLeftOpen = false;
      syncMobileDrawer({ notify: true });
      return;
    }

    if (state.rightPanelOpen && !isDevStackedViewport()) {
      const focusInsideInspector = Boolean(
        inspectorEl
        && typeof inspectorEl.contains === 'function'
        && document.activeElement
        && inspectorEl.contains(document.activeElement),
      );
      if (isMobileDrawerViewport() || focusInsideInspector) {
        event.preventDefault();
        setRightPanelOpen(false, { focusToggle: true });
      }
    }
  };

  const onResizerKeyDown = (side) => (event) => {
    if (side === 'left' && state.workspaceCollapsed) return;
    if (side === 'right' && !state.rightPanelOpen) return;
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
  for (const btn of rightPanelToggleBtns) {
    btn.addEventListener('click', onRightPanelToggle);
  }
  mobileScrim?.addEventListener('click', onScrimClick);
  for (const btn of mobileLeftCloseBtns) {
    btn.addEventListener('click', onMobileLeftClose);
  }
  for (const btn of rightPanelCloseBtns) {
    btn.addEventListener('click', onRightPanelClose);
  }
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
    bus?.on('right-panel:toggle', toggleRightPanel),
    bus?.on('right-panel:set-open', ({ open } = {}) => setRightPanelOpen(open)),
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
    for (const btn of rightPanelToggleBtns) {
      btn.removeEventListener('click', onRightPanelToggle);
    }
    mobileScrim?.removeEventListener('click', onScrimClick);
    for (const btn of mobileLeftCloseBtns) {
      btn.removeEventListener('click', onMobileLeftClose);
    }
    for (const btn of rightPanelCloseBtns) {
      btn.removeEventListener('click', onRightPanelClose);
    }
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
    toggleRightPanel,
    setRightPanelOpen,
    setPanelWidth,
    applyWidths,
    destroy,
  };
}
