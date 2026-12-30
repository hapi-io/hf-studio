import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  createInitialDocument,
} = await import('../packages/document-engine/src/index.js');
const { createHistoryManager } = await import('../packages/editor-core/src/index.js');
const { createEventBus } = await import('../apps/web/public/js/core/eventBus.js');
const { initAutosave } = await import('../apps/web/public/js/core/autosave.js');
const { createWorkspaceBackend } = await import('../apps/web/public/js/core/workspaceBackend.js');
const { getDatabase } = await import('../apps/server/src/database/client.js');
const { TestHttpClient, bootstrapAdminClient, withIsolatedServer } = await import('./helpers/testServer.js');

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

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

test('Stage 19.5 (1) — Obsolete Demo IndexedDB, switcher, banner, and package files removed from disk and client sources', () => {
  const removedFiles = [
    'apps/web/views/components/demo-switcher-modal.ejs',
    'apps/web/public/js/components/demoSwitcher.js',
    'apps/web/public/js/core/demoIndexedDb.js',
    'apps/web/public/js/core/demoPackage.js',
  ];
  for (const rel of removedFiles) {
    assert.equal(fs.existsSync(path.join(ROOT_DIR, rel)), false, `${rel} must be deleted`);
  }

  // Ensure client JS uses zero indexedDB or demo package references
  const clientFilesToCheck = [
    'apps/web/public/js/core/app.js',
    'apps/web/public/js/core/workspaceBackend.js',
    'apps/web/public/js/core/autosave.js',
    'apps/web/public/js/core/keyboard.js',
    'apps/web/public/js/core/thumbnailGenerator.js',
    'apps/web/public/js/components/toolbar.js',
    'apps/web/public/js/components/shareDialog.js',
    'apps/web/public/js/components/fontManager.js',
    'apps/web/public/js/editor/webToFrame.js',
  ];
  for (const rel of clientFilesToCheck) {
    const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.equal(/\bindexedDB\s*\.|IDBFactory|demoIndexedDb/i.test(src), false, `${rel} must not use IndexedDB APIs`);
    assert.equal(/\.hf-frame\.json/.test(src), false, `${rel} must not reference .hf-frame.json`);
    assert.equal(/open-demo-switcher|export-demo-package|import-demo-package/.test(src), false, `${rel} must not reference removed Demo commands`);
  }
});

test('Stage 19.5 (2) — Demo SSR HTML strips forbidden menus/banner/switcher while keeping authenticated workspace full-featured', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const admin = await bootstrapAdminClient(baseUrl);
    const visitor = new TestHttpClient(baseUrl);

    const { res: demoRes, text: demoHtml } = await visitor.getHtml('/demo/frame');
    assert.equal(demoRes.status, 200);
    assert.match(demoRes.headers.get('cache-control') || '', /no-store/i);
    assert.match(demoRes.headers.get('content-security-policy') || '', /script-src 'self'/);

    // Session-only metadata & badge & status pill
    assert.ok(demoHtml.includes('"isDemo":true'));
    assert.ok(demoHtml.includes('"storageMode":"demo"'));
    assert.ok(demoHtml.includes('"sessionOnly":true'));
    assert.ok(demoHtml.includes('Demo · Session Only'));
    assert.ok(demoHtml.includes('Session only · Not saved'));
    assert.ok(demoHtml.includes('data-save-state="session"'));

    // Forbidden Demo menus, banner, and switcher controls MUST NOT appear
    for (const forbidden of [
      'New blank demo document',
      'Demo Documents...',
      'Export .hf-frame.json Package...',
      'Import .hf-frame.json Package...',
      'Save changes now',
      'demo-notice-banner',
      'Demo Docs & Export',
      'demo-docs-btn',
      'demo-switcher-modal',
      'action:open-demo-switcher',
      'action:export-demo-package',
      'action:import-demo-package',
      'demoExportBtn',
      'data-action="export-demo-package"',
      'Demo · Local Storage',
    ]) {
      assert.equal(demoHtml.includes(forbidden), false, `/demo/frame must not contain "${forbidden}"`);
    }

    // Allowed safe starter pages & Web to Frame current-page guidance present
    assert.ok(demoHtml.includes('"name":"Page 1"'));
    assert.ok(demoHtml.includes('"name":"Page 2"'));
    assert.ok(demoHtml.includes('"name":"Page 3"'));

    // Authenticated editor preserves project management & save actions intact
    await admin.refreshCsrf('/files/recent');
    const createRes = await admin.apiJson('/api/projects', {
      method: 'POST',
      json: { title: 'Stage 19.5 Auth Parity Doc', product: 'frame' },
    });
    assert.equal(createRes.res.status, 201);
    const editorUrl = createRes.data.project.editorUrl;
    const { res: authEditorRes, text: authEditorHtml } = await admin.getHtml(editorUrl);
    assert.equal(authEditorRes.status, 200);
    assert.ok(authEditorHtml.includes('New design project'), 'Authenticated editor keeps New design project menu item');
    assert.ok(authEditorHtml.includes('Save changes now'), 'Authenticated editor keeps Save changes now menu item');
    assert.equal(authEditorHtml.includes('Demo · Session Only'), false, 'Authenticated editor is not Demo');
  });
});

test('Stage 19.5 (3) — Backend enforces 403 Demo session-only rejections, zero SQLite writes, and 401 on authenticated APIs', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const { sqlite } = getDatabase();
    const countsBefore = getSqliteTableCounts(sqlite);

    const visitor = new TestHttpClient(baseUrl);
    await visitor.refreshCsrf('/demo/frame');

    const actionDisabledEndpoints = [
      ['GET', '/api/demo/documents'],
      ['POST', '/api/demo/documents', { title: 'Blocked' }],
      ['POST', '/api/demo/projects', { title: 'Blocked' }],
      ['POST', '/api/demo/import', { format: 'hf-frame-demo-package' }],
      ['GET', '/api/demo/export'],
      ['POST', '/api/demo/package/import', {}],
      ['POST', '/api/demo/package/export', {}],
    ];
    for (const [method, endpoint, body] of actionDisabledEndpoints) {
      const { res, data } = await visitor.apiJson(endpoint, { method, json: body });
      assert.equal(res.status, 403, `${method} ${endpoint} expected 403, got ${res.status}`);
      assert.equal(data.code, 'DEMO_ACTION_NOT_AVAILABLE', `${method} ${endpoint} wrong error code`);
    }

    const persistenceDisabledEndpoints = [
      ['PUT', '/api/demo/save', { snapshot: {} }],
      ['POST', '/api/demo/assets', { fileName: 'a.png' }],
      ['POST', '/api/demo/fonts', { family: 'Test' }],
      ['DELETE', '/api/demo/fonts/ast_1'],
      ['PUT', '/api/demo/thumbnail', { dataUrl: '' }],
      ['POST', '/api/demo/web-to-frame/confirm', { previewId: 'wtfp_1', mode: 'new-document' }],
    ];
    for (const [method, endpoint, body] of persistenceDisabledEndpoints) {
      const { res, data } = await visitor.apiJson(endpoint, { method, json: body });
      assert.equal(res.status, 403, `${method} ${endpoint} expected 403, got ${res.status}`);
      assert.equal(data.code, 'DEMO_PERSISTENCE_DISABLED', `${method} ${endpoint} wrong error code`);
    }

    // Demo Web to Frame rejects creating a new document (both 403 DEMO_ACTION_NOT_AVAILABLE)
    const demoNewDocRes = await visitor.apiJson('/api/demo/web-to-frame/package', {
      method: 'POST',
      json: { previewId: 'wtfp_any', mode: 'new-document' },
    });
    assert.equal(demoNewDocRes.res.status, 403);
    assert.equal(demoNewDocRes.data.code, 'DEMO_ACTION_NOT_AVAILABLE');

    // Legacy preview endpoint remains 404
    const legacyPreview = await visitor.apiJson('/api/demo/web-to-frame/preview', {
      method: 'POST',
      json: { url: 'https://example.com' },
    });
    assert.equal(legacyPreview.res.status, 404);

    // Unauthenticated access to authenticated endpoints returns 401
    for (const [method, endpoint, body] of [
      ['GET', '/api/documents'],
      ['GET', '/api/projects'],
      ['POST', '/api/projects', { title: 'Unauth' }],
      ['GET', '/api/assets/ast_test'],
      ['POST', '/api/web-to-frame/confirm', { previewId: 'x' }],
    ]) {
      const { res } = await visitor.apiJson(endpoint, { method, json: body });
      assert.equal(res.status, 401, `Unauth ${method} ${endpoint} expected 401, got ${res.status}`);
    }

    assert.deepEqual(getSqliteTableCounts(sqlite), countsBefore, 'Demo & unauth probes must cause zero SQLite writes');
  });
});

test('Stage 19.5 (4) — Session-only editing, Undo/Redo, autosave no-op, starter reset, and backend isolation', async () => {
  const engine = createDocumentEngine();
  const doc = createInitialDocument(engine);
  const starter = JSON.parse(engine.serializeDocument(doc.id));
  assert.equal(starter.pages.length, 3);
  assert.deepEqual(starter.pages.map((p) => p.name), ['Page 1', 'Page 2', 'Page 3']);

  const history = createHistoryManager({ engine, documentId: doc.id });

  const page1Id = starter.pages[0].id;
  let createdNode = null;
  history.execute({
    type: 'CREATE_NODE',
    description: 'Create Session Rect',
    undo() {
      if (createdNode) engine.deleteNode(createdNode.id);
    },
    redo() {
      if (!createdNode) {
        createdNode = engine.createNode(page1Id, {
          type: NODE_TYPES.RECTANGLE,
          name: 'Session Rect',
          position: { x: 40, y: 40 },
          size: { width: 120, height: 80 },
          fills: [{ type: 'SOLID', visible: true, color: '#0D99FF', opacity: 1 }],
        });
      } else {
        engine.createNode(page1Id, { ...createdNode });
      }
    },
  });
  assert.ok(engine.getNode(createdNode.id));
  assert.equal(history.canUndo(), true);
  history.undo();
  assert.equal(engine.getNode(createdNode.id), null);
  history.redo();
  assert.ok(engine.getNode(createdNode.id));

  // Autosave in Demo stays session-only without dirtying or triggering fetch/beforeunload
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  let beforeUnloadAdded = false;
  let fetchCalled = false;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('fetch should not be called by Demo autosave');
  };
  const indicatorEl = { dataset: {} };
  const statusEl = { textContent: '' };
  globalThis.document = {
    getElementById(id) {
      if (id === 'hf-frame-project-meta') {
        return { textContent: JSON.stringify({ id: starter.document.id, isDemo: true, storageMode: 'demo', sessionOnly: true }) };
      }
      return null;
    },
    querySelector(sel) {
      if (sel === '[data-component="autosave-indicator"]') return indicatorEl;
      if (sel === '[data-field="autosave-status"]') return statusEl;
      return null;
    },
    addEventListener() {},
  };
  globalThis.window = {
    addEventListener(type) {
      if (type === 'beforeunload') beforeUnloadAdded = true;
    },
  };

  try {
    const bus = createEventBus();
    const backend = createWorkspaceBackend({ state: { engine, documentId: starter.document.id }, bus });
    const autosave = initAutosave({
      state: { engine, documentId: starter.document.id, workspaceBackend: backend },
      bus,
    });
    assert.equal(autosave.isDemoSessionOnly(), true);
    assert.equal(indicatorEl.dataset.saveState, 'session');
    assert.equal(statusEl.textContent, 'Session only · Not saved');
    autosave.markDirty();
    assert.equal(autosave.isDirty(), false);
    assert.equal(await autosave.flush(), true);
    assert.equal(beforeUnloadAdded, false, 'Session-only Demo must not attach beforeunload prompt');
    assert.equal(fetchCalled, false, 'Session-only Demo must not hit autosave network endpoints');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.fetch = prevFetch;
  }
});
