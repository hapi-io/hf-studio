import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeEffectivePanelWidths,
  initWorkspacePanels,
} from '../apps/web/public/js/core/workspaceLayout.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeClassList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    contains: (name) => set.has(name),
    toggle: (name, force) => {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
  };
}

function makeEl(tag = 'div', rect = null) {
  const listeners = new Map();
  const attrs = new Map();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    classList: makeClassList(),
    dataset: {},
    style: {
      props: new Map(),
      setProperty(k, v) { this.props.set(k, String(v)); },
      getPropertyValue(k) { return this.props.get(k) || ''; },
      removeProperty(k) { this.props.delete(k); },
    },
    hidden: false,
    children,
    parentElement: null,
    textContent: '',
    focused: false,
    getBoundingClientRect() {
      return rect || { left: 0, top: 0, width: 0, height: 0 };
    },
    appendChild(child) {
      if (child) {
        child.parentElement = el;
        children.push(child);
      }
      return child;
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return children.some((c) => typeof c.contains === 'function' && c.contains(target));
    },
    closest() {
      return null;
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      const payload = {
        target: el,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.stopped = true; },
        ...event,
      };
      for (const fn of listeners.get(type) || []) {
        fn(payload);
      }
      return payload;
    },
    focus() { el.focused = true; },
    querySelector() { return null; },
  };
  return el;
}

function makeBus() {
  const map = new Map();
  return {
    on(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
      return () => map.get(type)?.delete(fn);
    },
    emit(type, payload) {
      for (const fn of map.get(type) || []) fn(payload);
    },
  };
}

test('Stage 23.4 — Identical full-height floating panel CSS, reserved desktop collapse slots, no extra buttons, and Zoom alignment', () => {
  const tokensCss = read('apps/web/public/css/tokens.css');
  const layoutCss = read('apps/web/public/css/layout.css');
  const sharePlayerCss = read('apps/web/public/css/share-player.css');
  const indexEjs = read('apps/web/views/pages/index.ejs');
  const topbarEjs = read('apps/web/views/partials/topbar.ejs');
  const inspectorEjs = read('apps/web/views/partials/right-inspector.ejs');
  const bottomToolbarJs = read('apps/web/public/js/components/bottomToolbar.js');

  assert.match(tokensCss, /--hf-fig-bottom-bar-height:\s*44px;/);
  assert.match(indexEjs, /aria-controls="left-nav-panel left-sidebar-panel right-inspector-panel"/);

  // Topbar Layers trigger is contextual (hidden in expanded desktop layout; no permanent desktop toggle class)
  assert.doesNotMatch(topbarEjs, /topbar-layer-toggle-btn/);
  assert.match(topbarEjs, /class="icon-btn topbar-mobile-panel-btn topbar-layers-trigger"/);
  assert.match(topbarEjs, /data-layers-overlay-trigger/);

  // Right inspector markup is 100% identical between Full mode and Floating mode:
  // NO desktop close button and NO custom injected floating-layers-section
  assert.doesNotMatch(inspectorEjs, /panel-close-btn/);
  assert.doesNotMatch(inspectorEjs, /data-right-panel-close/);
  assert.doesNotMatch(inspectorEjs, /floating-layers-section/);
  assert.doesNotMatch(inspectorEjs, /data-floating-layers-list/);
  assert.match(inspectorEjs, /class="icon-btn panel-mobile-close-btn"/);

  // No custom floating-layers-* CSS remains
  assert.doesNotMatch(layoutCss, /\.floating-layers-/);

  // Desktop collapse (>900px) preserves exact flex slot geometry (visibility: hidden, NOT display: none)
  assert.match(
    layoutCss,
    /@media\s*\(min-width:\s*901px\)[\s\S]*\.hf-fig-workspace\.is-workspace-collapsed\s+\.hf-fig-tool-rail,[\s\S]*visibility:\s*hidden;[\s\S]*pointer-events:\s*none;/,
  );
  assert.match(
    layoutCss,
    /\.hf-fig-workspace\.is-workspace-collapsed\.is-floating-right-open\s*\{[\s\S]*padding-right:\s*var\(--hf-fig-collapsed-right-slot/,
  );

  // Floating overlay matches Full mode identically: full height (top/right/bottom: 0), border-radius: 0, box-shadow: none, border-left only
  const floatingBlock = layoutCss.match(
    /\.hf-fig-workspace\.is-workspace-collapsed\.is-floating-right-open\s+\.hf-fig-inspector\.is-floating-overlay\s*\{[^}]*\}/,
  )?.[0] || '';
  assert.match(floatingBlock, /position:\s*absolute;/);
  assert.match(floatingBlock, /top:\s*0;/);
  assert.match(floatingBlock, /right:\s*0;/);
  assert.match(floatingBlock, /bottom:\s*0;/);
  assert.match(floatingBlock, /border-radius:\s*0;/);
  assert.match(floatingBlock, /box-shadow:\s*none;/);
  assert.match(floatingBlock, /border-left:/);

  // Mode A base inspector stays docked
  const baseInspectorBlock = layoutCss.match(/\.hf-fig-inspector\s*\{[^}]*\}/)?.[0] || '';
  assert.doesNotMatch(baseInspectorBlock, /position:\s*absolute/);
  assert.match(baseInspectorBlock, /border-left:/);

  // Zoom Options shares bottom/height/chrome tokens with bottom toolbar and stacks only at <= 560px container
  assert.match(
    sharePlayerCss,
    /\.hf-fig-canvas-viewport\s+\.canvas-quick-zoom\s*\{[\s\S]*bottom:\s*var\(--hf-fig-space-3\);[\s\S]*height:\s*var\(--hf-fig-bottom-bar-height\);/,
  );
  assert.match(sharePlayerCss, /@container\s*\(max-width:\s*560px\)/);
  assert.match(bottomToolbarJs, /vpWidth\s*<=\s*560/);
});

test('Stage 23.4 — Two-mode workspaceLayout reserves right slot width, opens identical overlay via Layers, ignores body focusin, and auto-closes cleanly', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  const docListeners = new Map();
  const winListeners = new Map();
  const appRootEl = makeEl('div');
  const workspaceEl = makeEl('div');
  const railEl = makeEl('nav', { left: 0, top: 0, width: 56, height: 860 });
  const sidebarEl = makeEl('aside', { left: 56, top: 0, width: 240, height: 860 });
  const inspectorEl = makeEl('aside', { left: 1195, top: 0, width: 245, height: 860 });
  const innerPropInput = makeEl('input');
  inspectorEl.appendChild(innerPropInput);
  const leftResizer = makeEl('div', { left: 294, top: 0, width: 5, height: 860 });
  const rightResizer = makeEl('div', { left: 1193, top: 0, width: 5, height: 860 });
  const toggleBtn = makeEl('button');
  toggleBtn.appendChild(makeEl('use'));
  const layersBtn = makeEl('button');
  layersBtn.dataset.layersOverlayTrigger = '';
  const canvasEl = makeEl('main');
  const bodyEl = makeEl('body');
  const htmlEl = makeEl('html');

  const qMap = {
    '.hf-fig-app': appRootEl,
    '[data-component="workspace"]': workspaceEl,
    '[data-component="left-nav"]': railEl,
    '[data-component="left-sidebar"]': sidebarEl,
    '[data-component="right-inspector"]': inspectorEl,
    '[data-panel-resizer="left"]': leftResizer,
    '[data-panel-resizer="right"]': rightResizer,
    '[data-action="toggle-workspace"]': toggleBtn,
  };

  globalThis.document = {
    body: bodyEl,
    documentElement: htmlEl,
    activeElement: null,
    querySelector: (sel) => qMap[sel] || null,
    querySelectorAll: (sel) => (sel.includes('data-layers-overlay-trigger') ? [layersBtn] : []),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };

  globalThis.window = {
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
  };

  const emitDoc = (type, event = {}) => {
    const payload = {
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...event,
    };
    for (const fn of docListeners.get(type) || []) fn(payload);
    return payload;
  };

  try {
    const bus = makeBus();
    const state = {
      activeTool: 'move',
      workspaceCollapsed: false,
      floatingRightPanelOpen: false,
      leftPanelWidth: 240,
      rightPanelWidth: 244,
      selectedLayerId: 'node-btn',
    };

    const api = initWorkspacePanels({ state, bus, storage: null });

    // Mode A: expanded -> docked normal layout
    assert.equal(inspectorEl.classList.contains('is-collapsed'), false);
    assert.equal(inspectorEl.classList.contains('is-floating-overlay'), false);
    assert.equal(appRootEl.classList.contains('is-workspace-collapsed'), false);
    assert.equal(workspaceEl.style.getPropertyValue('--hf-fig-collapsed-right-slot'), '');

    // Docked width clamping preserves minCanvasWidth when expanded
    const docked = computeEffectivePanelWidths({
      leftWidth: 420,
      rightWidth: 420,
      viewportWidth: 960,
      railWidth: 56,
      collapsed: false,
    });
    assert.ok(docked.leftWidth + docked.rightWidth <= 960 - 56 - 320);

    // Mode B: collapse -> snapshots exact right slot (245 + 1 = 246px) & hides panels without dropping selection
    api.setCollapsed(true);
    assert.equal(appRootEl.classList.contains('is-workspace-collapsed'), true);
    assert.equal(workspaceEl.classList.contains('is-workspace-collapsed'), true);
    assert.equal(workspaceEl.style.getPropertyValue('--hf-fig-collapsed-right-slot'), '246px');
    assert.equal(inspectorEl.classList.contains('is-collapsed'), true);
    assert.equal(inspectorEl.classList.contains('is-floating-overlay'), false);
    assert.equal(state.floatingRightPanelOpen, false);

    // Clicking Layers auto-opens identical floating overlay
    layersBtn.dispatch('click');
    assert.equal(state.floatingRightPanelOpen, true);
    assert.equal(workspaceEl.classList.contains('is-floating-right-open'), true);
    assert.equal(inspectorEl.classList.contains('is-floating-overlay'), true);
    assert.equal(inspectorEl.classList.contains('is-collapsed'), false);
    assert.equal(rightResizer.hidden, false);

    // Re-clicking Layers does NOT act as a toggle-close button
    layersBtn.dispatch('click');
    assert.equal(state.floatingRightPanelOpen, true);

    // Inside click & body focusin keep panel open
    emitDoc('pointerdown', { target: innerPropInput });
    emitDoc('focusin', { target: bodyEl });
    assert.equal(state.floatingRightPanelOpen, true);

    // Portaled custom dropdown listbox click keeps panel open
    const portaledListbox = makeEl('div');
    portaledListbox.closest = (sel) => (sel.includes('.hf-select-listbox') ? portaledListbox : null);
    emitDoc('pointerdown', { target: portaledListbox });
    assert.equal(state.floatingRightPanelOpen, true);

    // Wheel inside floating panel stops propagation to canvas
    const wheelEvent = inspectorEl.dispatch('wheel');
    assert.equal(wheelEvent.stopped, true);

    // Outside click auto-closes floating overlay while preserving selectedLayerId and slot width
    emitDoc('pointerdown', { target: canvasEl });
    assert.equal(state.floatingRightPanelOpen, false);
    assert.equal(inspectorEl.classList.contains('is-collapsed'), true);
    assert.equal(inspectorEl.classList.contains('is-floating-overlay'), false);
    assert.equal(workspaceEl.style.getPropertyValue('--hf-fig-collapsed-right-slot'), '246px');
    assert.equal(state.selectedLayerId, 'node-btn');

    // Tool switch closes floating overlay
    layersBtn.dispatch('click');
    assert.equal(state.floatingRightPanelOpen, true);
    bus.emit('tool:select', { tool: 'rectangle' });
    assert.equal(state.floatingRightPanelOpen, false);

    // Escape closes floating overlay and restores focus to Layers trigger
    layersBtn.dispatch('click');
    layersBtn.focused = false;
    emitDoc('keydown', { key: 'Escape' });
    assert.equal(state.floatingRightPanelOpen, false);
    assert.equal(layersBtn.focused, true);

    // Expanding left panel stops floating mode, clears reserved slot var, and restores Mode A docked layout
    layersBtn.dispatch('click');
    assert.equal(state.floatingRightPanelOpen, true);
    api.setCollapsed(false);
    assert.equal(state.floatingRightPanelOpen, false);
    assert.equal(appRootEl.classList.contains('is-workspace-collapsed'), false);
    assert.equal(workspaceEl.classList.contains('is-workspace-collapsed'), false);
    assert.equal(workspaceEl.style.getPropertyValue('--hf-fig-collapsed-right-slot'), '');
    assert.equal(inspectorEl.classList.contains('is-floating-overlay'), false);
    assert.equal(inspectorEl.classList.contains('is-collapsed'), false);
    assert.equal(state.selectedLayerId, 'node-btn');

    api.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
