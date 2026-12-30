import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve('.');
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('/packages/')) {
      return {
        url: pathToFileURL(path.resolve(REPO_ROOT, specifier.slice(1))).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const {
  NODE_TYPES,
  createDocumentEngine,
  validateSerializedDocument,
} = await import('../packages/document-engine/src/index.js');
const {
  collectDocumentMissingFonts,
  computeTextLayout,
  createCanvasTextMeasurer,
  deriveTextLayerName,
  doesFontDescriptorMatch,
  getNodeTextData,
  getStyleStateForRange,
  getTextNodeMissingFonts,
  getTextRangeMissingFonts,
  isFontDescriptorAvailable,
  MIXED_RUN_STYLE,
  normalizeTextData,
  normalizeTextRuns,
  registerCustomFontFamilies,
  resolveFontStack,
  resolveTextFill,
  splitTextSliceIntoStyledSegments,
  updateTextCharacters,
  updateTextRangeStyle,
  hexToRgba,
} = await import('../packages/text-engine/src/index.js');
const {
  capturePropertySnapshot,
  computeScrubbedValue,
  convertPropertySnapshotToPatches,
  formatPropertyNumber,
  getPrimaryStroke,
  getSharedPropertyState,
  getSharedPropertyStates,
  applyPropertyUpdate,
  restorePropertySnapshot,
  HISTORY_COMMAND_TYPES,
  captureNodePatchSnapshots,
  capturePagePatchSnapshot,
  recordNodePatchIfChanged,
  recordPagePatchIfChanged,
  mapCssFontFamily,
  reconstructWebToFrameDocument,
} = await import('../packages/editor-core/src/index.js');
const { createEventBus } = await import('../apps/web/public/js/core/eventBus.js');
const { createTextEditor } = await import('../apps/web/public/js/editor/textEditor.js');
const { initInspector } = await import('../apps/web/public/js/components/inspector.js');
const { createWorkspaceBackend } = await import('../apps/web/public/js/core/workspaceBackend.js');
const { buildCapturePackage } = await import('../packages/editor-core/src/webToFrame/index.js');
import { getDatabase } from '../apps/server/src/database/client.js';
import {
  clearAllWebToFramePreviewSessions,
  confirmWebToFrameImport,
  createDemoWebToFramePackage,
  createWebToFramePreviewFromPackage,
} from '../apps/server/src/services/webToFrame/importService.js';
import {
  TestHttpClient,
  bootstrapAdminClient,
  withIsolatedServer,
} from './helpers/testServer.js';

const SAMPLE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);

function createMockClassList(el) {
  const classes = new Set();
  return {
    add(...names) { for (const n of names) if (n) classes.add(n); },
    remove(...names) { for (const n of names) classes.delete(n); },
    contains(n) { return classes.has(n); },
    toggle(n, force) {
      if (force === undefined) {
        if (classes.has(n)) { classes.delete(n); return false; }
        classes.add(n);
        return true;
      }
      if (force) classes.add(n);
      else classes.delete(n);
      return Boolean(force);
    },
    get value() { return [...classes].join(' '); },
  };
}

function createMockElement(tagName = 'div', attrs = {}) {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  const el = {
    tagName: String(tagName).toUpperCase(),
    dataset: { ...(attrs.dataset || {}) },
    style: { setProperty(k, v) { this[k] = v; } },
    hidden: Boolean(attrs.hidden),
    disabled: Boolean(attrs.disabled),
    value: attrs.value ?? '',
    placeholder: '',
    textContent: '',
    checked: Boolean(attrs.checked),
    indeterminate: false,
    options: [],
    selectionStart: 0,
    selectionEnd: 0,
    scrollTop: 0,
    scrollLeft: 0,
    children,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const event = evt || { type: '' };
      if (!event.target) event.target = el;
      for (const fn of listeners.get(event.type) || []) {
        fn(event);
      }
      return !event.defaultPrevented;
    },
    setAttribute(k, v) { attributes.set(k, String(v)); },
    getAttribute(k) { return attributes.get(k) ?? null; },
    appendChild(child) {
      children.push(child);
      if (el.tagName === 'SELECT' && child?.tagName === 'OPTION') {
        el.options.push(child);
      }
      return child;
    },
    replaceChildren(...items) {
      children.length = 0;
      for (const item of items) children.push(item);
    },
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    focus() {},
    select() {},
    setSelectionRange(s, e) {
      this.selectionStart = s;
      this.selectionEnd = e;
    },
  };
  el.classList = createMockClassList(el);
  return el;
}

function createInspectorMockDom() {
  const registry = new Map();
  const reg = (selector, el) => {
    registry.set(selector, el);
    return el;
  };

  const propInputs = [
    ['x', 'x'],
    ['y', 'y'],
    ['rotation', 'rotation'],
    ['w', 'w'],
    ['h', 'h'],
    ['corner-radius', 'corner-radius'],
    ['opacity', 'opacity'],
    ['fill-opacity', 'fill-opacity'],
    ['stroke-width', 'stroke-width'],
    ['font-size', 'font-size'],
    ['line-height', 'line-height'],
    ['letter-spacing', 'letter-spacing'],
    ['paragraph-spacing', 'paragraph-spacing'],
  ];

  for (const [propInput] of propInputs) {
    reg(`[data-prop-input="${propInput}"]`, createMockElement('input', { dataset: { propInput } }));
    reg(`[data-prop-wrap="${propInput}"]`, createMockElement('div', { dataset: { propWrap: propInput } }));
  }

  for (const sel of ['font-family', 'font-weight', 'text-transform']) {
    const el = createMockElement('select', { dataset: { propSelect: sel } });
    if (sel === 'font-family') {
      for (const fam of ['Inter', 'Arial', 'sans-serif']) {
        el.appendChild(Object.assign(createMockElement('option'), { value: fam, textContent: fam }));
      }
    } else if (sel === 'font-weight') {
      for (const w of ['400', '500', '700']) {
        el.appendChild(Object.assign(createMockElement('option'), { value: w, textContent: w }));
      }
    } else {
      for (const t of ['none', 'uppercase']) {
        el.appendChild(Object.assign(createMockElement('option'), { value: t, textContent: t }));
      }
    }
    reg(`[data-prop-select="${sel}"]`, el);
  }

  for (const grp of ['auto-resize', 'font-style', 'text-align', 'vertical-align', 'text-decoration']) {
    const groupEl = createMockElement('div', { dataset: { propGroup: grp } });
    const btns = [];
    const values = grp === 'font-style' ? ['normal', 'italic'] : ['left', 'center'];
    for (const v of values) {
      btns.push(createMockElement('button', { dataset: { propChoice: `${grp.replace(/-([a-z])/g, (_, c) => c.toUpperCase())}:${v}` } }));
    }
    groupEl.querySelectorAll = () => btns;
    reg(`[data-prop-group="${grp}"]`, groupEl);
  }

  const fillControl = createMockElement('div', { dataset: { component: 'color-control', colorKey: 'fill' } });
  const strokeControl = createMockElement('div', { dataset: { component: 'color-control', colorKey: 'stroke' } });
  const pageBgControl = createMockElement('div', { dataset: { component: 'color-control', colorKey: 'page-bg' } });
  const hexMap = new Map([
    [fillControl, createMockElement('input', { dataset: { colorHex: '' } })],
    [strokeControl, createMockElement('input', { dataset: { colorHex: '' } })],
    [pageBgControl, createMockElement('input', { dataset: { colorHex: '' } })],
  ]);
  for (const [ctrl, hexInput] of hexMap) {
    ctrl.querySelector = (q) => (q === '.color-hex-input' || q === '[data-color-hex]' ? hexInput : null);
    ctrl.querySelectorAll = () => [];
    ctrl._hexInput = hexInput;
  }

  reg('[data-component="color-control"][data-color-key="fill"]', fillControl);
  reg('[data-component="color-control"][data-color-key="stroke"]', strokeControl);
  reg('[data-component="color-control"][data-color-key="page-bg"]', pageBgControl);

  reg('[data-missing-font-panel]', createMockElement('div', { hidden: true }));
  reg('[data-missing-font-summary]', createMockElement('span'));
  reg('[data-action="import-missing-font"]', createMockElement('button'));
  reg('[data-field="selected-node-label"]', createMockElement('span'));
  reg('[data-prop-input="stroke-visible"]', createMockElement('input'));
  reg('[data-prop-input="clip-content"]', createMockElement('input'));

  const prevDoc = globalThis.document;
  globalThis.document = {
    activeElement: null,
    hidden: false,
    body: createMockElement('body'),
    documentElement: { clientWidth: 1280, clientHeight: 800 },
    createElement(tag) { return createMockElement(tag); },
    createDocumentFragment() {
      return { children: [], appendChild(c) { this.children.push(c); return c; } };
    },
    createTextNode(t) { return { textContent: t }; },
    querySelector(sel) { return registry.get(sel) || null; },
    querySelectorAll(sel) {
      if (sel === '[data-text-only-section], [data-text-only-row]') return [];
      if (sel === '[data-section-id]') return [];
      if (sel === '[data-prop-field]') return [];
      if (sel === '[data-component="color-control"]') return [fillControl, strokeControl, pageBgControl];
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
  };

  return {
    registry,
    fillControl,
    strokeControl,
    restore() {
      globalThis.document = prevDoc;
    },
  };
}

function getSqliteTableCounts(sqlite) {
  return {
    users: sqlite.prepare('SELECT COUNT(*) AS c FROM users').get().c,
    documents: sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c,
    pages: sqlite.prepare('SELECT COUNT(*) AS c FROM pages').get().c,
    assets: sqlite.prepare('SELECT COUNT(*) AS c FROM assets').get().c,
    user_sessions: sqlite.prepare('SELECT COUNT(*) AS c FROM user_sessions').get().c,
    audit_logs: sqlite.prepare('SELECT COUNT(*) AS c FROM audit_logs').get().c,
  };
}

test('Stage 19.3 Part B1 — exact font preservation, descriptor matching, and missing-font metadata fidelity', () => {
  // Descriptor matching handles variable font weight ranges & style checks
  assert.equal(doesFontDescriptorMatch(
    { family: 'Acme Sans', weight: 600, style: 'normal' },
    { family: 'Acme Sans', weight: '400 700', style: 'normal' },
  ), true);
  assert.equal(doesFontDescriptorMatch(
    { family: 'Acme Sans', weight: 600, style: 'italic' },
    { family: 'Acme Sans', weight: '400 700', style: 'normal' },
  ), false);

  // preserveMissingFamily keeps unavailable brand family + records fallback + resolvedFontFamily
  const missingMap = mapCssFontFamily('"HF Display", Arial, sans-serif', [], {
    preserveMissingFamily: true,
    weight: 700,
    style: 'normal',
  });
  assert.equal(missingMap.fontFamily, 'HF Display');
  assert.equal(missingMap.isCustomFont, true);
  assert.equal(missingMap.missing, true);
  assert.equal(missingMap.missingReason, 'font_unavailable');
  assert.equal(missingMap.fallbackFontFamily, 'Arial');
  assert.ok(missingMap.declaredFontFamily.includes('HF Display'));

  // Weight mismatch against staged font triggers weight_or_style_mismatch
  const weightMismatch = mapCssFontFamily('"Brand Variable", sans-serif', ['Brand Variable'], {
    preserveMissingFamily: true,
    stagedFonts: [{ family: 'Brand Variable', weight: '400', style: 'normal' }],
    weight: 800,
    style: 'normal',
  });
  assert.equal(weightMismatch.fontFamily, 'Brand Variable');
  assert.equal(weightMismatch.missing, true);
  assert.equal(weightMismatch.missingReason, 'weight_or_style_mismatch');

  // Reconstruct Web to Frame document with 1 missing font heading & 1 healthy Inter body
  const capture = {
    finalUrl: 'https://typography.example.test/',
    pageTitle: 'Type Fidelity',
    pageBackgroundColor: '#FFFFFF',
    documentHeight: 600,
    rawDocumentHeight: 600,
    viewport: { id: 'desktop', label: 'Desktop (1440×900)', width: 1440, height: 900 },
    nodes: [
      {
        captureId: 'h1',
        parentCaptureId: '__ROOT__',
        tag: 'H1',
        rect: { x: 80, y: 60, width: 640, height: 72 },
        styles: {
          fontFamily: '"Missing Display", Georgia, serif',
          resolvedFontFamily: 'Missing Display',
          fontSize: '48px',
          fontWeight: '700',
          fontStyle: 'italic',
          lineHeight: '54px',
          letterSpacing: '-0.8px',
          fontVariationSettings: '"wght" 700, "opsz" 48',
          color: '#111827',
        },
        textRuns: [{ text: 'Missing Display Hero', rect: { x: 80, y: 60, width: 520, height: 54 } }],
      },
      {
        captureId: 'p1',
        parentCaptureId: '__ROOT__',
        tag: 'P',
        rect: { x: 80, y: 150, width: 560, height: 48 },
        styles: {
          fontFamily: 'Inter, sans-serif',
          resolvedFontFamily: 'Inter',
          fontSize: '16px',
          fontWeight: '400',
          fontStyle: 'normal',
          lineHeight: '24px',
          letterSpacing: '0px',
          color: '#374151',
        },
        textRuns: [{ text: 'Available Inter Paragraph', rect: { x: 80, y: 150, width: 220, height: 24 } }],
      },
    ],
  };

  const reconstructed = reconstructWebToFrameDocument({
    sourceUrl: 'https://typography.example.test/',
    desktopCapture: capture,
    assetIdByUrl: new Map(),
    failedAssetUrls: new Set(),
    importedFontFamilies: [],
    stagedFonts: [],
  });

  const engine = createDocumentEngine();
  engine.deserializeDocument(reconstructed.serializedSnapshot);
  const pageId = reconstructed.serializedSnapshot.document.activePageId;
  const nodes = engine.flattenNodeTree(pageId).map((e) => e.node);
  const headingNode = nodes.find((n) => n.type === NODE_TYPES.TEXT && n.text.characters.includes('Missing Display'));
  const bodyNode = nodes.find((n) => n.type === NODE_TYPES.TEXT && n.text.characters.includes('Available Inter'));

  assert.ok(headingNode);
  assert.equal(headingNode.text.fontFamily, 'Missing Display');
  assert.equal(headingNode.text.isCustomFont, true);
  assert.equal(headingNode.text.fontWeight, 700);
  assert.equal(headingNode.text.fontStyle, 'italic');
  assert.equal(headingNode.metadata.fontInfo.missing, true);
  assert.equal(headingNode.metadata.fontInfo.lineHeightPx, 54);
  assert.equal(headingNode.metadata.fontInfo.fontVariationSettings, '"wght" 700, "opsz" 48');
  assert.equal(headingNode.metadata.fontInfo.fallbackFontFamily, 'Georgia');

  assert.ok(bodyNode);
  assert.equal(bodyNode.text.fontFamily, 'Inter');
  assert.equal(bodyNode.metadata.fontInfo.missing, false);

  const docMissing = collectDocumentMissingFonts(engine, { documentId: reconstructed.serializedSnapshot.document.id });
  assert.equal(docMissing.length, 1);
  assert.equal(reconstructed.missingFonts.length, 1);
  assert.equal(docMissing[0].family, 'Missing Display');
  assert.equal(docMissing[0].weight, 700);
  assert.equal(docMissing[0].style, 'italic');
  assert.ok(docMissing[0].nodeIds.includes(headingNode.id));
});

test('Stage 19.3 Part B2 — descriptor-level missing font editing lock in textEditor and inspector', () => {
  registerCustomFontFamilies(['Locked Display', 'Loaded Custom']);
  const engine = createDocumentEngine();
  const doc = engine.createDocument({
    name: 'Missing Font Lock Test',
    metadata: {
      customFonts: [
        { assetId: 'ast_loaded', family: 'Loaded Custom', weight: '400', style: 'normal' },
      ],
    },
  });
  const page = engine.createPage(doc.id, { name: 'Page 1' });

  const wholeLockedNode = engine.createNode(page.id, {
    type: NODE_TYPES.TEXT,
    name: 'Missing Title',
    position: { x: 20, y: 20 },
    size: { width: 220, height: 48 },
    fills: [{ type: 'SOLID', visible: true, color: '#111111', opacity: 1 }],
    text: normalizeTextData({
      characters: 'Locked Headline',
      fontFamily: 'Missing Brand',
      isCustomFont: true,
      fontWeight: 700,
      fontStyle: 'italic',
      fontSize: 28,
    }, { allowCustomFont: true }),
  });

  const mixedNode = engine.createNode(page.id, {
    type: NODE_TYPES.TEXT,
    name: 'Mixed Node',
    position: { x: 20, y: 90 },
    size: { width: 260, height: 40 },
    fills: [{ type: 'SOLID', visible: true, color: '#111111', opacity: 1 }],
    text: normalizeTextData({
      characters: 'Brand Ready',
      fontFamily: 'Inter',
      fontSize: 18,
      runs: [
        { start: 0, end: 5, fontFamily: 'Missing Brand', isCustomFont: true, fontWeight: 700, color: '#FF0000' },
        { start: 5, end: 11, fontFamily: 'Inter', fontWeight: 400, color: '#111111' },
      ],
    }, { allowCustomFont: true }),
  });

  const healthyNode = engine.createNode(page.id, {
    type: NODE_TYPES.TEXT,
    name: 'Healthy Node',
    position: { x: 20, y: 150 },
    size: { width: 200, height: 32 },
    fills: [{ type: 'SOLID', visible: true, color: '#222222', opacity: 1 }],
    text: normalizeTextData({ characters: 'Fully Editable', fontFamily: 'Loaded Custom', isCustomFont: true }),
  });

  // Font status check handles failed FontFace status even if present in customFonts metadata
  const failedStatusCheck = isFontDescriptorAvailable(
    { family: 'Loaded Custom', weight: 400, style: 'normal' },
    [{ assetId: 'ast_loaded', family: 'Loaded Custom', weight: '400', style: 'normal' }],
    { getDescriptorStatus: () => 'failed' },
  );
  assert.equal(failedStatusCheck.available, false);
  assert.equal(failedStatusCheck.status, 'failed');

  // Mixed-run descriptor detection isolates missing vs healthy ranges
  const mixedWhole = getTextNodeMissingFonts(mixedNode, doc.metadata.customFonts);
  assert.equal(mixedWhole.locked, true);
  assert.deepEqual(mixedWhole.affectedRunIndices, [0]);
  assert.equal(getTextRangeMissingFonts(mixedNode, 0, 5, doc.metadata.customFonts).locked, true);
  assert.equal(getTextRangeMissingFonts(mixedNode, 5, 11, doc.metadata.customFonts).locked, false);

  // textEditor blocks whole-locked node and protects missing run inside mixed node
  const bus = createEventBus();
  const blockedEvents = [];
  bus.on('inspector:missing-font-blocked', (payload) => blockedEvents.push(payload));

  let selectedIds = [wholeLockedNode.id];
  const selectionEngine = {
    isSelected: (id) => selectedIds.includes(id),
    select: (id) => { selectedIds = [id]; bus.emit('selection:select', { selectedIds }); },
    selectMultiple: (ids) => { selectedIds = [...ids]; },
    clear: () => { selectedIds = []; },
    getSelectedNodeIds: () => [...selectedIds],
    getSelectedNodes: () => selectedIds.map((id) => engine.getNode(id)).filter(Boolean),
  };

  const fakeInput = createMockElement('textarea');
  const fakeOverlay = createMockElement('div', { hidden: true });
  const textEditor = createTextEditor({
    state: { engine, documentId: doc.id, activePageId: page.id, historyManager: null },
    bus,
    canvasEngine: {
      getCamera: () => ({ x: 0, y: 0, zoom: 1 }),
      documentToViewport: (p) => p,
      setEditingTextNodeId() {},
      requestRender() {},
    },
    selectionEngine,
    overlayEl: fakeOverlay,
    inputEl: fakeInput,
    textOps: {
      computeTextLayout,
      createCanvasTextMeasurer,
      deriveTextLayerName,
      getNodeTextData,
      getTextNodeMissingFonts,
      getTextRangeMissingFonts,
      hexToRgba,
      normalizeTextRuns,
      resolveFontStack,
      resolveTextFill,
      splitTextSliceIntoStyledSegments,
      updateTextCharacters,
    },
  });

  // Whole-locked node refuses startEditing
  assert.equal(textEditor.startEditing(wholeLockedNode.id), false);
  assert.equal(blockedEvents.length, 1);
  assert.equal(blockedEvents[0].missingDescriptors[0].family, 'Missing Brand');

  // Partially locked mixed node opens in healthy region, blocks beforeinput on missing range, allows edit in healthy range
  selectedIds = [mixedNode.id];
  assert.equal(textEditor.startEditing(mixedNode.id), true);
  fakeInput.setSelectionRange(1, 3);
  let prevented = false;
  fakeInput.dispatchEvent({
    type: 'beforeinput',
    inputType: 'insertText',
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true, 'beforeinput inside missing-font run must be prevented');

  // Simulated direct value mutation overlapping missing range is rolled back by onInput diff guard
  fakeInput.value = 'Xrand Ready';
  fakeInput.dispatchEvent({ type: 'input' });
  assert.equal(engine.getNode(mixedNode.id).text.characters, 'Brand Ready');
  assert.equal(fakeInput.value, 'Brand Ready');

  // Editing healthy range (" Ready" -> " Ready!") succeeds cleanly
  fakeInput.setSelectionRange(11, 11);
  let healthyPrevented = false;
  fakeInput.dispatchEvent({
    type: 'beforeinput',
    inputType: 'insertText',
    preventDefault() { healthyPrevented = true; },
  });
  assert.equal(healthyPrevented, false);
  fakeInput.value = 'Brand Ready!';
  fakeInput.dispatchEvent({ type: 'input' });
  assert.equal(engine.getNode(mixedNode.id).text.characters, 'Brand Ready!');
  textEditor.commitEdit();

  // Inspector UI disables typography + fillColor/fillOpacity for locked node while leaving geometry & stroke editable
  const mockDom = createInspectorMockDom();
  try {
    const state = {
      engine,
      documentId: doc.id,
      activePageId: page.id,
      selectionEngine,
      selectedNodeIds: [wholeLockedNode.id],
      textEditor: null,
      isReadOnly: false,
    };
    selectedIds = [wholeLockedNode.id];

    const openFontEvents = [];
    bus.on('action:open-font-manager', (payload) => openFontEvents.push(payload));

    const inspector = initInspector({
      state,
      bus,
      propertyOps: {
        MIXED_VALUE: '__mixed__',
        MIXED_RUN_STYLE,
        applyPropertyUpdate,
        capturePropertySnapshot,
        computeScrubbedValue,
        formatPropertyNumber,
        getPrimaryStroke,
        getSharedPropertyState,
        getSharedPropertyStates,
        getStyleStateForRange,
        getTextNodeMissingFonts,
        getTextRangeMissingFonts,
        restorePropertySnapshot,
        updateTextRangeStyle,
      },
      historyOps: {
        HISTORY_COMMAND_TYPES,
        captureNodePatchSnapshots,
        capturePagePatchSnapshot,
        convertPropertySnapshotToPatches,
        recordNodePatchIfChanged,
        recordPagePatchIfChanged,
      },
    });

    const bannerEl = mockDom.registry.get('[data-missing-font-panel]');
    const summaryEl = mockDom.registry.get('[data-missing-font-summary]');
    const fontFamilySel = mockDom.registry.get('[data-prop-select="font-family"]');
    const fontSizeInput = mockDom.registry.get('[data-prop-input="font-size"]');
    const fillOpacityInput = mockDom.registry.get('[data-prop-input="fill-opacity"]');
    const xInput = mockDom.registry.get('[data-prop-input="x"]');
    const yInput = mockDom.registry.get('[data-prop-input="y"]');
    const wInput = mockDom.registry.get('[data-prop-input="w"]');
    const hInput = mockDom.registry.get('[data-prop-input="h"]');
    const rotationInput = mockDom.registry.get('[data-prop-input="rotation"]');
    const opacityInput = mockDom.registry.get('[data-prop-input="opacity"]');
    const importBtn = mockDom.registry.get('[data-action="import-missing-font"]');

    assert.equal(bannerEl.hidden, false);
    assert.ok(summaryEl.textContent.includes('Missing Brand'));
    assert.equal(fontFamilySel.disabled, true);
    assert.equal(fontSizeInput.disabled, true);
    assert.equal(fillOpacityInput.disabled, true);
    assert.equal(mockDom.fillControl._hexInput.disabled, true);

    // Transform geometry and overall opacity remain unlocked
    assert.equal(xInput.disabled, false);
    assert.equal(yInput.disabled, false);
    assert.equal(wInput.disabled, false);
    assert.equal(hInput.disabled, false);
    assert.equal(rotationInput.disabled, false);
    assert.equal(opacityInput.disabled, false);

    // Clicking Import Missing Font emits prefill descriptor
    importBtn.dispatchEvent({ type: 'click' });
    assert.equal(openFontEvents.length, 1);
    assert.equal(openFontEvents[0].family, 'Missing Brand');
    assert.equal(openFontEvents[0].weight, 700);
    assert.equal(openFontEvents[0].style, 'italic');

    // Selecting healthy node immediately unlocks all controls and hides missing font banner
    selectedIds = [healthyNode.id];
    bus.emit('selection:changed', { selectedIds });
    assert.equal(bannerEl.hidden, true);
    assert.equal(fontFamilySel.disabled, false);
    assert.equal(fontSizeInput.disabled, false);
    assert.equal(mockDom.fillControl._hexInput.disabled, false);

    // Installing Missing Brand font unlocks wholeLockedNode immediately on fonts:updated
    selectedIds = [wholeLockedNode.id];
    bus.emit('selection:changed', { selectedIds });
    assert.equal(fontSizeInput.disabled, true);

    const updatedDoc = engine.getDocument(doc.id);
    engine.updateDocument(doc.id, {
      metadata: {
        ...updatedDoc.metadata,
        customFonts: [
          ...updatedDoc.metadata.customFonts,
          { assetId: 'ast_missing_now_loaded', family: 'Missing Brand', weight: '700', style: 'italic' },
        ],
      },
    });
    bus.emit('fonts:updated');
    assert.equal(bannerEl.hidden, true);
    assert.equal(fontSizeInput.disabled, false);
    assert.equal(textEditor.startEditing(wholeLockedNode.id), true);
    textEditor.cancelEdit();
    inspector.destroy();
  } finally {
    textEditor.destroy();
    mockDom.restore();
  }
});

test('Stage 19.3 Part C (Stage 19.5 Session-Only Sandbox) — pure in-memory Demo backend without IndexedDB or .hf-frame.json', async () => {
  const engine = createDocumentEngine();
  const doc = engine.createDocument({
    id: 'demo-sandbox-test',
    name: 'HF Frame Demo',
    metadata: {
      customFonts: [
        { assetId: 'ast_starter_font', family: 'Acme Demo', weight: '400', style: 'normal' },
      ],
    },
  });
  const page = engine.createPage(doc.id, { name: 'Page 1' });
  engine.createNode(page.id, {
    type: NODE_TYPES.TEXT,
    name: 'Title',
    position: { x: 10, y: 10 },
    size: { width: 120, height: 32 },
    fills: [{ type: 'SOLID', visible: true, color: '#FFFFFF', opacity: 1 }],
    text: normalizeTextData({ characters: 'Acme', fontFamily: 'Acme Demo', isCustomFont: true }, { allowCustomFont: true }),
  });

  const prevDoc = globalThis.document;
  globalThis.document = {
    getElementById(id) {
      if (id === 'hf-frame-project-meta') {
        return { textContent: JSON.stringify({ id: 'demo-sandbox-test', isDemo: true, storageMode: 'demo', sessionOnly: true }) };
      }
      return null;
    },
    querySelector() { return null; },
  };

  try {
    const backend = createWorkspaceBackend({ state: { engine, documentId: doc.id, projectAssets: [] } });
    assert.equal(backend.isDemoMode(), true);
    assert.equal(backend.isDemoSessionOnly(), true);

    // Ephemeral session image storage works in memory only
    const uploaded = await backend.uploadImageAsset({
      fileName: 'hero.png',
      mimeType: 'image/png',
      bytes: SAMPLE_PNG,
      width: 120,
      height: 80,
    });
    assert.equal(uploaded.ok, true);
    assert.equal(uploaded.sessionOnly, true);
    const storedBytes = await backend.getAssetBytes(uploaded.asset.id);
    assert.deepEqual(Buffer.from(storedBytes), SAMPLE_PNG);

    // Built-in & starter fonts remain listed, while persistent font upload/remove/save are disabled
    const fonts = await backend.listFonts();
    assert.ok(fonts.builtIn.some((f) => f.family === 'Inter'));
    assert.equal(fonts.custom[0].family, 'Acme Demo');
    assert.equal(fonts.custom[0].usedInDocument, true);

    const fontUploadRes = await backend.uploadFont({ fileName: 'X.woff2', family: 'X', dataBase64: 'AAAA' });
    assert.equal(fontUploadRes.status, 403);
    assert.equal(fontUploadRes.code, 'DEMO_PERSISTENCE_DISABLED');

    const saveRes = await backend.saveDocument(JSON.parse(engine.serializeDocument(doc.id)));
    assert.equal(saveRes.status, 403);
    assert.equal(saveRes.code, 'DEMO_PERSISTENCE_DISABLED');

    await assert.rejects(
      () => backend.commitDemoWebToFramePackage({ importedPagesNodes: [] }, { mode: 'new-document' }),
      (err) => err?.code === 'DEMO_ACTION_NOT_AVAILABLE',
    );
  } finally {
    globalThis.document = prevDoc;
  }
});

test('Stage 19.3 Part C & D — public /demo/frame and /api/demo/web-to-frame/* security, CSP, visitor isolation & zero SQLite writes', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const admin = await bootstrapAdminClient(baseUrl);
    const { sqlite } = getDatabase();
    const countsBefore = getSqliteTableCounts(sqlite);

    // Public anonymous visitor hits `/` and `/demo/frame`
    const visitor = new TestHttpClient(baseUrl);
    const { res: landingRes, text: landingHtml } = await visitor.getHtml('/');
    assert.equal(landingRes.status, 200);
    assert.ok(landingHtml.includes('href="/demo/frame"'), 'Landing page must link to /demo/frame');

    const { res: demoRes, text: demoHtml } = await visitor.getHtml('/demo/frame');
    assert.equal(demoRes.status, 200);
    assert.ok(demoHtml.includes('data-stage="STAGE-10.5"'));
    assert.ok(demoHtml.includes('id="hf-frame-initial-document"'));
    assert.ok(demoHtml.includes('"isDemo":true'));
    assert.ok(demoHtml.includes('"storageMode":"demo"'));
    assert.ok(demoHtml.includes('data-field="demo-badge"'));
    assert.ok(!/\son[a-z]+\s*=/i.test(demoHtml), '/demo/frame must contain zero inline event handlers');
    assert.ok(!/\sstyle\s*=/i.test(demoHtml), '/demo/frame must contain zero inline style attributes');
    assert.ok(
      !/<script(?![^>]*\bsrc=)(?![^>]*\btype="application\/json")/i.test(demoHtml),
      '/demo/frame must contain zero executable inline <script> tags',
    );
    assert.match(demoRes.headers.get('content-security-policy') || '', /script-src 'self'/);

    // Status endpoint works without authentication
    const { res: statusRes, data: statusData } = await visitor.apiJson('/api/demo/web-to-frame/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusData.zeroAi, true);

    // Legacy server-side Chromium preview endpoint must be removed (404)
    const removedDemoPreviewRes = await visitor.apiJson('/api/demo/web-to-frame/preview', {
      method: 'POST',
      json: { url: 'https://example.com' },
    });
    assert.equal(removedDemoPreviewRes.res.status, 404);

    // CSRF required on POST /api/demo/web-to-frame/package-upload
    const noCsrfRes = await visitor.apiJson('/api/demo/web-to-frame/package-upload', {
      method: 'POST',
      csrfToken: '',
      json: { capturePackage: {} },
    });
    assert.equal(noCsrfRes.res.status, 403);

    // Another visitor without matching hf_demo_preview_tok gets 403
    const visitorB = new TestHttpClient(baseUrl);
    await visitorB.getHtml('/demo/frame');
    const crossPackageRes = await visitorB.apiJson('/api/demo/web-to-frame/package', {
      method: 'POST',
      json: { previewId: 'wtfp_nonexistent' },
    });
    assert.equal(crossPackageRes.res.status, 403);
    assert.equal(crossPackageRes.data.code, 'DEMO_VISITOR_TOKEN_INVALID');

    // Confirm SQLite DB had zero writes from all demo page + status + CSRF/SSRF requests
    const countsAfter = getSqliteTableCounts(sqlite);
    assert.deepEqual(countsAfter, countsBefore, 'Public demo routes must perform ZERO SQLite writes');

    // Admin reference ensures standard authenticated baseline unaffected
    const { res: filesRes } = await admin.getHtml(admin.workspaceUrls.root);
    assert.equal(filesRes.status, 200);
  });
});

test('Stage 19.3 Part E — Capture Package Web to Frame ingestion, typography fidelity, and Demo package extraction', async () => {
  clearAllWebToFramePreviewSessions();

  const makeViewport = (isMobile) => ({
    width: isMobile ? 390 : 1440,
    height: isMobile ? 844 : 900,
    deviceScaleFactor: isMobile ? 2 : 1,
    mobile: isMobile,
    finalUrl: 'https://fixture.example.com/',
    pageTitle: 'Stage 19.3 Typography Fixture',
    pageBackgroundColor: 'rgb(15, 23, 42)',
    rawDocumentHeight: 900,
    documentHeight: 900,
    truncatedHeight: false,
    domTruncated: false,
    screenshotDataUri: null,
    nodes: [
      {
        captureId: `${isMobile ? 'm_' : ''}header`,
        parentCaptureId: '__ROOT__',
        tag: 'HEADER',
        rect: { x: 0, y: 0, width: isMobile ? 390 : 1440, height: 64 },
        styles: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: 'rgb(30, 41, 59)' },
        textRuns: [],
      },
      {
        captureId: `${isMobile ? 'm_' : ''}brand`,
        parentCaptureId: `${isMobile ? 'm_' : ''}header`,
        tag: 'SPAN',
        rect: { x: 24, y: 20, width: 120, height: 24 },
        styles: { fontFamily: 'Arial, sans-serif', fontSize: '16px', fontWeight: '700', color: 'rgb(248, 250, 252)' },
        textRuns: [{ text: 'HF Brand', rect: { x: 24, y: 20, width: 120, height: 24 } }],
      },
      {
        captureId: `${isMobile ? 'm_' : ''}nav_docs`,
        parentCaptureId: `${isMobile ? 'm_' : ''}header`,
        tag: 'A',
        rect: { x: 200, y: 22, width: 60, height: 20 },
        styles: { fontFamily: '"Courier New", monospace', fontSize: '14px', fontWeight: '700', letterSpacing: '0.6px', color: 'rgb(147, 197, 253)' },
        textRuns: [{ text: 'Docs', rect: { x: 200, y: 22, width: 60, height: 20 } }],
      },
      {
        captureId: `${isMobile ? 'm_' : ''}main`,
        parentCaptureId: '__ROOT__',
        tag: 'MAIN',
        rect: { x: 0, y: 64, width: isMobile ? 390 : 960, height: 420 },
        styles: { display: 'block', backgroundColor: 'rgb(15, 23, 42)' },
        textRuns: [],
      },
      {
        captureId: `${isMobile ? 'm_' : ''}h1`,
        parentCaptureId: `${isMobile ? 'm_' : ''}main`,
        tag: 'H1',
        rect: { x: 48, y: 112, width: isMobile ? 300 : 720, height: 56 },
        styles: {
          fontFamily: '"Acme Fixture Display", Georgia, serif',
          fontSize: '44px',
          fontWeight: '700',
          fontStyle: 'italic',
          lineHeight: '52px',
          letterSpacing: '-0.5px',
          color: 'rgb(248, 250, 252)',
        },
        textRuns: [{ text: 'Editorial Typography Benchmark', rect: { x: 48, y: 112, width: isMobile ? 300 : 720, height: 56 } }],
      },
      {
        captureId: `${isMobile ? 'm_' : ''}lead`,
        parentCaptureId: `${isMobile ? 'm_' : ''}main`,
        tag: 'P',
        className: 'lead',
        rect: { x: 48, y: 186, width: isMobile ? 300 : 720, height: 56 },
        styles: {
          fontFamily: 'Georgia, serif',
          fontSize: '18px',
          fontWeight: '400',
          lineHeight: '28px',
          color: 'rgb(203, 213, 225)',
        },
        textRuns: [{ text: 'Deterministic layout and exact font metadata preservation across desktop and mobile viewports.', rect: { x: 48, y: 186, width: isMobile ? 300 : 720, height: 56 } }],
      },
    ],
    svgPayloads: [],
    fontsDetected: ['Acme Fixture Display', 'Georgia'],
    fontFaces: [],
    fontStylesheetUrls: [],
    loadedFontFamilies: ['Georgia'],
  });

  await withIsolatedServer(async () => {
    try {
      const { sqlite } = getDatabase();
      const countsBefore = getSqliteTableCounts(sqlite);

      const visitorId = 'dv_stage193-test-visitor-01';
      const capturePackage = await buildCapturePackage({
        sourceUrl: 'https://fixture.example.com/',
        pageTitle: 'Stage 19.3 Typography Fixture',
        adapter: { id: 'hf-capture-extension', version: '1.0.0', userAgent: 'TestAgent/1.0' },
        viewports: {
          desktop: makeViewport(false),
          mobile: makeViewport(true),
        },
        assets: [],
        fonts: [],
        iframePlaceholders: [],
        diagnostics: [],
      });

      const preview = await createWebToFramePreviewFromPackage({
        userId: `demo:${visitorId}`,
        rawPackage: capturePackage,
        isDemo: true,
      });

      assert.equal(preview.sourceUrl, 'https://fixture.example.com/');
      assert.equal(preview.pagesSummary.length, 2);
      assert.ok(preview.totals.textCount >= 4);
      assert.ok(
        (preview.assets || []).every((a) => String(a.previewUrl || '').includes('/api/demo/web-to-frame/previews/')),
        'demo preview asset URLs must target /api/demo/web-to-frame/previews/*',
      );

      // Server-side SQLite confirm endpoint must reject demo: visitor keys
      assert.throws(
        () => confirmWebToFrameImport({
          userId: `demo:${visitorId}`,
          previewId: preview.previewId,
          mode: 'new-document',
        }),
        (err) => err?.status === 403 && err?.code === 'DEMO_SERVER_WRITE_BLOCKED',
      );

      // Package into self-contained Demo Workspace JSON payload without touching SQLite
      const pkg = createDemoWebToFramePackage({
        visitorId,
        previewId: preview.previewId,
      });
      assert.equal(pkg.mode, 'demo-package');
      assert.equal(pkg.importedPagesNodes.length, 2);
      const schemaCheck = validateSerializedDocument(pkg.snapshot);
      assert.equal(schemaCheck.valid, true);

      const reconEngine = createDocumentEngine();
      reconEngine.deserializeDocument(pkg.snapshot);
      const desktopPage = pkg.snapshot.pages[0];
      const desktopNodes = reconEngine.flattenNodeTree(desktopPage.id).map((e) => e.node);

      const h1Node = desktopNodes.find((n) => n.type === NODE_TYPES.TEXT && n.text.characters.includes('Editorial Typography Benchmark'));
      const leadNode = desktopNodes.find((n) => n.type === NODE_TYPES.TEXT && n.text.characters.includes('Deterministic layout'));
      assert.ok(h1Node, 'Headline node must be reconstructed');
      assert.ok(leadNode, 'Lead paragraph node must be reconstructed');

      // Exact typography preservation: missing unavailable custom family retained + Georgia fallback recorded
      assert.equal(h1Node.text.fontFamily, 'Acme Fixture Display');
      assert.equal(h1Node.text.fontWeight, 700);
      assert.equal(h1Node.text.fontStyle, 'italic');
      assert.equal(h1Node.text.fontSize, 44);
      assert.equal(h1Node.metadata.fontInfo.missing, true);
      assert.equal(h1Node.metadata.fontInfo.lineHeightPx, 52);

      // Healthy paragraph node has Georgia & valid bounding box strictly below heading
      assert.equal(leadNode.text.fontFamily, 'Georgia');
      assert.equal(leadNode.metadata.fontInfo.missing, false);
      assert.ok(h1Node.size.width > 100 && h1Node.size.height > 30);
      assert.ok(leadNode.position.y >= h1Node.position.y + 40, 'Paragraph must sit below heading without overlap');

      assert.ok(
        pkg.missingFonts.some((m) => m.family === 'Acme Fixture Display' && m.weight === 700 && m.style === 'italic'),
        'Document missingFonts summary must report Acme Fixture Display (700 italic)',
      );

      // Zero SQLite writes occurred during capture or demo packaging
      const countsAfter = getSqliteTableCounts(sqlite);
      assert.deepEqual(countsAfter, countsBefore, 'Demo capture and packaging must never write to SQLite');
    } finally {
      clearAllWebToFramePreviewSessions();
    }
  });
});
