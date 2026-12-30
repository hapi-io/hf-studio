import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeEffectivePanelWidths,
  initWorkspacePanels,
} from '../apps/web/public/js/core/workspaceLayout.js';

function readText(relPath) {
  return fs.readFileSync(path.resolve(relPath), 'utf8');
}

function createEmitter() {
  const map = new Map();
  return {
    on(evt, fn) {
      if (!map.has(evt)) map.set(evt, new Set());
      map.get(evt).add(fn);
      return () => map.get(evt)?.delete(fn);
    },
    emit(evt, payload) {
      for (const fn of map.get(evt) || []) fn(payload);
    },
    addEventListener(evt, fn) {
      this.on(evt, fn);
    },
    removeEventListener(evt, fn) {
      map.get(evt)?.delete(fn);
    },
    dispatch(evt, payload) {
      this.emit(evt, payload);
    },
  };
}

class MockClassList {
  constructor() {
    this.set = new Set();
  }
  add(...names) {
    for (const n of names) this.set.add(n);
  }
  remove(...names) {
    for (const n of names) this.set.delete(n);
  }
  toggle(name, force) {
    const next = force === undefined ? !this.set.has(name) : Boolean(force);
    if (next) this.set.add(name);
    else this.set.delete(name);
    return next;
  }
  contains(name) {
    return this.set.has(name);
  }
}

function createMockElement(tag = 'div', attrs = {}) {
  const emitter = createEmitter();
  const styles = new Map();
  const attrMap = new Map(Object.entries(attrs));
  let focused = false;
  const children = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    classList: new MockClassList(),
    dataset: {},
    hidden: false,
    focused: false,
    children,
    style: {
      setProperty(k, v) { styles.set(k, v); },
      getPropertyValue(k) { return styles.get(k) || ''; },
    },
    setAttribute(k, v) { attrMap.set(k, String(v)); },
    getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
    addEventListener(e, fn) { emitter.on(e, fn); },
    removeEventListener(e, fn) { emitter.removeEventListener(e, fn); },
    dispatch(e, payload = {}) { emitter.emit(e, payload); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    contains(other) { return other === el || children.has(other); },
    focus() { focused = true; el.focused = true; if (globalThis.document) globalThis.document.activeElement = el; },
    wasFocused() { return focused; },
    getBoundingClientRect() { return { width: 56, height: 400 }; },
    setPointerCapture() {},
    releasePointerCapture() {},
    hasPointerCapture() { return false; },
  };
  return el;
}

test('Stage 23.4: CSS & EJS contracts define floating right panel, Layer toggle, and aligned zoom bar', () => {
  const tokensCss = readText('apps/web/public/css/tokens.css');
  const layoutCss = readText('apps/web/public/css/layout.css');
  const editorCss = readText('apps/web/public/css/editor.css');
  const shareCss = readText('apps/web/public/css/share-player.css');
  const devCss = readText('apps/web/public/css/developer-mode.css');
  const indexEjs = readText('apps/web/views/pages/index.ejs');
  const topbarEjs = readText('apps/web/views/partials/topbar.ejs');
  const inspectorEjs = readText('apps/web/views/partials/right-inspector.ejs');

  assert.match(tokensCss, /--hf-fig-bottom-bar-height:\s*44px;/);
  assert.match(layoutCss, /\.hf-fig-inspector\s*\{[\s\S]*position:\s*absolute;/);
  assert.match(layoutCss, /\.hf-fig-workspace\.is-right-panel-closed\s+\.hf-fig-inspector/);
  assert.doesNotMatch(layoutCss, /\.hf-fig-workspace\.is-workspace-collapsed\s+\.hf-fig-inspector/);
  assert.match(layoutCss, /\.topbar-layer-toggle-btn/);
  assert.match(layoutCss, /\.panel-close-btn/);
  assert.match(editorCss, /--hf-fig-bottom-bar-height:\s*42px;/);
  assert.match(shareCss, /\.hf-fig-canvas-viewport\s+\.canvas-quick-zoom\s*\{[\s\S]*bottom:\s*var\(--hf-fig-space-3\);[\s\S]*height:\s*var\(--hf-fig-bottom-bar-height\);/);
  assert.doesNotMatch(shareCss, /@media\s*\(max-width:\s*1080px\)/);
  assert.match(shareCss, /@container\s*\(max-width:\s*560px\)/);
  assert.match(devCss, /\.hf-fig-app\.is-dev-mode\s+\.hf-fig-inspector\s*\{[\s\S]*position:\s*static;/);

  assert.match(indexEjs, /aria-controls="left-nav-panel left-sidebar-panel"/);
  assert.match(topbarEjs, /data-right-panel-toggle/);
  assert.match(topbarEjs, /class="topbar-layer-toggle-btn"/);
  assert.match(topbarEjs, /data-action="toggle-mobile-right-panel"/);
  assert.match(inspectorEjs, /data-right-panel-close/);
  assert.match(inspectorEjs, /data-action="close-mobile-right-panel"/);
});

test('Stage 23.4: Floating right panel visibility and resize stay independent of workspace collapse', () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  const winEmitter = createEmitter();
  const docEmitter = createEmitter();

  const workspaceEl = createMockElement('div');
  const railEl = createMockElement('nav');
  const sidebarEl = createMockElement('aside');
  const inspectorEl = createMockElement('aside');
  const inspectorChild = createMockElement('input');
  inspectorEl.children.add(inspectorChild);
  const leftResizer = createMockElement('div');
  const rightResizer = createMockElement('div');
  const toggleBtn = createMockElement('button');
  const toggleIconUse = createMockElement('use');
  toggleBtn.querySelector = (sel) => (sel === 'use' ? toggleIconUse : null);
  const layerToggleBtn = createMockElement('button');
  const closeRightBtn = createMockElement('button');
  const scrimEl = createMockElement('div');
  scrimEl.hidden = true;
  const appRootEl = createMockElement('div');

  const selectorMap = {
    '[data-component="workspace"]': workspaceEl,
    '[data-component="left-nav"]': railEl,
    '[data-component="left-sidebar"]': sidebarEl,
    '[data-component="right-inspector"]': inspectorEl,
    '[data-panel-resizer="left"]': leftResizer,
    '[data-panel-resizer="right"]': rightResizer,
    '[data-action="toggle-workspace"]': toggleBtn,
    '[data-action="toggle-mobile-left-panel"]': null,
    '[data-workspace-mobile-scrim]': scrimEl,
    '.hf-fig-app': appRootEl,
  };

  globalThis.window = {
    innerWidth: 1440,
    addEventListener: (e, fn) => winEmitter.on(e, fn),
    removeEventListener: (e, fn) => winEmitter.removeEventListener(e, fn),
  };
  globalThis.document = {
    activeElement: null,
    querySelector: (sel) => selectorMap[sel] ?? null,
    querySelectorAll: (sel) => {
      if (sel.includes('toggle-mobile-right-panel')) return [layerToggleBtn];
      if (sel.includes('close-mobile-right-panel')) return [closeRightBtn];
      return [];
    },
    addEventListener: (e, fn) => docEmitter.on(e, fn),
    removeEventListener: (e, fn) => docEmitter.removeEventListener(e, fn),
  };

  try {
    const bus = createEmitter();
    const state = {
      workspaceCollapsed: false,
      rightPanelOpen: true,
      selectedLayerId: 'node-rect-primary-btn',
      zoom: 0.74,
    };

    const api = initWorkspacePanels({ state, bus, storage: null });

    // Collapse left workspace: right panel stays OPEN and resizable!
    toggleBtn.dispatch('click', {});
    assert.equal(state.workspaceCollapsed, true);
    assert.equal(workspaceEl.classList.contains('is-workspace-collapsed'), true);
    assert.equal(railEl.classList.contains('is-collapsed'), true);
    assert.equal(sidebarEl.classList.contains('is-collapsed'), true);
    assert.equal(leftResizer.hidden, true);
    assert.equal(state.rightPanelOpen, true);
    assert.equal(inspectorEl.classList.contains('is-collapsed'), false);
    assert.equal(inspectorEl.classList.contains('is-panel-hidden'), false);
    assert.equal(workspaceEl.classList.contains('is-right-panel-closed'), false);
    assert.equal(rightResizer.hidden, false);

    // Resizing right panel while workspace is collapsed works
    rightResizer.dispatch('keydown', { key: 'ArrowLeft', shiftKey: false, preventDefault() {} });
    assert.equal(state.rightPanelWidth, 260);

    // Close right panel via Layer button: left workspace stays collapsed
    layerToggleBtn.dispatch('click', {});
    assert.equal(state.rightPanelOpen, false);
    assert.equal(workspaceEl.classList.contains('is-right-panel-closed'), true);
    assert.equal(rightResizer.hidden, true);
    assert.equal(state.workspaceCollapsed, true);

    // Re-open right panel via Layer button
    layerToggleBtn.dispatch('click', {});
    assert.equal(state.rightPanelOpen, true);
    assert.equal(workspaceEl.classList.contains('is-right-panel-closed'), false);
    assert.equal(state.selectedLayerId, 'node-rect-primary-btn');

    // Escape closes right panel when focus is inside inspector and restores focus to Layer button
    globalThis.document.activeElement = inspectorChild;
    docEmitter.emit('keydown', { key: 'Escape', defaultPrevented: false, preventDefault() {} });
    assert.equal(state.rightPanelOpen, false);
    assert.equal(layerToggleBtn.wasFocused(), true);

    // Open on desktop -> shrink to mobile (auto-closes overlay) -> expand back to desktop (restores open)
    layerToggleBtn.dispatch('click', {});
    assert.equal(state.rightPanelOpen, true);
    globalThis.window.innerWidth = 390;
    winEmitter.emit('resize', {});
    assert.equal(state.rightPanelOpen, false);
    globalThis.window.innerWidth = 1280;
    winEmitter.emit('resize', {});
    assert.equal(state.rightPanelOpen, true);

    // Left panel width is unaffected by floating right panel width
    const eff = computeEffectivePanelWidths({
      leftWidth: 320,
      rightWidth: 360,
      viewportWidth: 1024,
      railWidth: 56,
      collapsed: false,
    });
    assert.equal(eff.leftWidth, 320);
    assert.equal(eff.rightWidth, 360);
    assert.equal(eff.hideRightOnNarrow, false);

    api.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
