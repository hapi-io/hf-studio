import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import {
  buildSpatialIndex,
  querySpatialIndexPoint,
  querySpatialIndexBounds,
  isPointInNode,
} from '../packages/canvas-engine/src/index.js';
import { detectClientCapabilities } from '../apps/web/public/js/core/capabilities.js';
import {
  computeDualFnvHashSync,
  validateSerializedSnapshotSync,
  computeSpatialGridSync,
} from '../apps/web/public/js/core/computeWorker.js';
import { createComputeWorkerClient } from '../apps/web/public/js/core/workerClient.js';
import { createLocalDraftCache } from '../apps/web/public/js/core/localDraftCache.js';
import { initAutosave } from '../apps/web/public/js/core/autosave.js';
import { errorHandler } from '../apps/server/src/middleware/errorHandler.js';
import {
  bootstrapAdminClient,
  createAuthenticatedEditorProject,
  withIsolatedServer,
} from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('Stage 20 Security: static package allowlist, CSP worker-src, dotfiles, health, and no Agent UI/endpoints', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    // 1. Health endpoint
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, 'ok');

    // 2. CSP includes worker-src 'self' and does NOT forbid iframe embedding
    const landingRes = await fetch(`${baseUrl}/`);
    assert.equal(landingRes.status, 200);
    const csp = String(landingRes.headers.get('content-security-policy') || '');
    assert.match(csp, /worker-src\s+'self'/);
    assert.equal(csp.includes("frame-ancestors 'none'"), false);
    assert.equal(String(landingRes.headers.get('x-frame-options') || '').toUpperCase() === 'DENY', false);
    const landingBody = await landingRes.text();
    assert.equal(landingBody.includes('AI Design Agent'), false);
    assert.equal(landingBody.includes('data-leftnav-tab="agent"'), false);

    // 3. /packages serves browser ESM source files but blocks package.json and non-JS files
    const allowedPkg = await fetch(`${baseUrl}/packages/document-engine/src/index.js`);
    assert.equal(allowedPkg.status, 200);
    assert.match(String(allowedPkg.headers.get('content-type') || ''), /javascript/);

    const blockedManifest = await fetch(`${baseUrl}/packages/document-engine/package.json`);
    assert.equal(blockedManifest.status, 404);

    const blockedTraversal = await fetch(`${baseUrl}/packages/document-engine/src/../../package.json`);
    assert.equal(blockedTraversal.status, 404);

    const blockedDotfile = await fetch(`${baseUrl}/static/.env`);
    assert.equal(blockedDotfile.status, 404);

    // 4. Demo workspace renders without Agent UI
    const demoRes = await fetch(`${baseUrl}/demo/frame`);
    assert.equal(demoRes.status, 200);
    const demoBody = await demoRes.text();
    assert.equal(demoBody.includes('data-leftnav-tab="agent"'), false);
    assert.equal(demoBody.includes('id="leftnav-panel-agent"'), false);
    assert.equal(demoBody.includes('data-agent-panel-root'), false);
    assert.equal(demoBody.includes('ico-agent'), false);
    assert.equal(demoBody.includes('AI Design Agent'), false);
    assert.equal(demoBody.includes('Gemini API'), false);

    // 5. Authenticated editor renders without Agent UI and passes CSP worker-src
    const client = await bootstrapAdminClient(baseUrl);
    const project = await createAuthenticatedEditorProject(client, { title: 'Stage20 Check', template: 'showcase' });
    const { res: editorRes, text: editorHtml } = await client.getHtml(project.editorUrl);
    assert.equal(editorRes.status, 200);
    assert.match(String(editorRes.headers.get('content-security-policy') || ''), /worker-src\s+'self'/);
    assert.equal(editorHtml.includes('data-leftnav-tab="agent"'), false);
    assert.equal(editorHtml.includes('id="leftnav-panel-agent"'), false);
    assert.equal(editorHtml.includes('data-agent-panel-root'), false);
    assert.equal(editorHtml.includes('ico-agent'), false);
    assert.equal(editorHtml.includes('AI Design Agent'), false);
    assert.equal(editorHtml.includes('Gemini API'), false);

    // 6. Cancelled Agent API route does not exist (GET 404; unauth POST blocked by CSRF 403; authed POST 404)
    const agentApi = await fetch(`${baseUrl}/api/agent`);
    assert.equal(agentApi.status, 404);
    const agentPostUnauth = await fetch(`${baseUrl}/api/agent/chat`, { method: 'POST' });
    assert.equal(agentPostUnauth.status, 403);
    const agentPostAuthed = await client.apiJson('/api/agent/chat', { method: 'POST', json: {} });
    assert.equal(agentPostAuthed.res.status, 404);
  });
});

test('Stage 20 Security: errorHandler redacts sensitive query params and sanitizes 5xx API responses', () => {
  const req = {
    originalUrl: '/api/projects/test?token=my-secret-token&auth=bearer-secret&api_key=xyz999&keep=ok',
    path: '/api/projects/test',
    method: 'PUT',
    get: () => 'application/json',
  };
  let statusCode = 0;
  let jsonBody = null;
  const headers = {};
  const res = {
    headersSent: false,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(code) { statusCode = code; return this; },
    json(payload) { jsonBody = payload; return this; },
  };
  const origError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const internalErr = new Error('SQLITE_CANTOPEN: /var/private/secret.db');
    internalErr.status = 500;
    internalErr.details = { path: '/var/private/secret.db' };
    errorHandler(internalErr, req, res, () => {});
  } finally {
    console.error = origError;
  }

  assert.equal(statusCode, 500);
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(typeof jsonBody.error, 'string');
  assert.equal(jsonBody.error.includes('SQLITE_CANTOPEN'), false);
  assert.equal(jsonBody.error.includes('/var/private'), false);
  assert.equal('details' in jsonBody, false);
  const logLine = logged.join(' ');
  assert.equal(logLine.includes('my-secret-token'), false);
  assert.equal(logLine.includes('bearer-secret'), false);
  assert.equal(logLine.includes('xyz999'), false);
  assert.equal(logLine.includes('keep=ok'), true);
  assert.match(logLine, /REDACTED|redacted/);
});

test('Stage 20 Security & Agent Removal: static source assertions for rate limiters, innerHTML removal, and clean templates', () => {
  const apiRoutesSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/server/src/routes/apiRoutes.js'), 'utf8');
  assert.match(apiRoutesSrc, /documentSaveRateLimiter/);
  assert.match(apiRoutesSrc, /assetUploadRateLimiter/);

  const adminJsSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/js/pages/admin.js'), 'utf8');
  assert.equal(adminJsSrc.includes('.innerHTML'), false, 'admin.js must not assign or read innerHTML');

  const adminCtrlSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/server/src/controllers/adminController.js'), 'utf8');
  assert.match(adminCtrlSrc, /status < 500 && err\.message/);

  const authCtrlSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/server/src/controllers/authController.js'), 'utf8');
  assert.match(authCtrlSrc, /status < 500 && err\.message/);

  const toolRailSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/views/partials/tool-rail.ejs'), 'utf8');
  assert.equal(toolRailSrc.includes('agent'), false);

  const sidebarSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/views/partials/left-sidebar.ejs'), 'utf8');
  assert.equal(sidebarSrc.includes('data-agent-panel-root'), false);
  assert.equal(sidebarSrc.includes('AI Design Agent'), false);

  const spriteSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/views/partials/svg-sprite.ejs'), 'utf8');
  assert.equal(spriteSrc.includes('ico-agent'), false);

  const editorCssSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/css/editor.css'), 'utf8');
  assert.equal(editorCssSrc.includes('.nav-empty-'), false);
  assert.equal(editorCssSrc.includes('.nav-status-'), false);
  assert.equal(editorCssSrc.includes('.nav-example'), false);

  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/server/src/app.js'), 'utf8');
  assert.match(appSrc, /dotfiles:\s*'deny'/);
  assert.match(appSrc, /\[a-z0-9-\]\+\\\/src\\\/\.\+\\\.js\$/i);

  const indexSrc = fs.readFileSync(path.join(ROOT_DIR, 'apps/server/src/index.js'), 'utf8');
  assert.match(indexSrc, /requestTimeout/);
  assert.match(indexSrc, /headersTimeout/);
  assert.match(indexSrc, /unhandledRejection/);
  assert.match(indexSrc, /uncaughtException/);
});

test('Stage 20 Client Perf: detectClientCapabilities uses feature checks without UA sniffing', () => {
  const lowRam = detectClientCapabilities({
    navigator: { hardwareConcurrency: 2, deviceMemory: 2 },
    window: { devicePixelRatio: 3 },
  });
  assert.equal(lowRam.isConstrainedDevice, true);
  assert.equal(lowRam.recommendedDprCap, 2);
  assert.equal(lowRam.useWorkerOffload, false);

  const desktop = detectClientCapabilities({
    Worker: function MockWorker() {},
    OffscreenCanvas: function MockOffscreen() {},
    indexedDB: {},
    WebAssembly: { compile() {} },
    navigator: { hardwareConcurrency: 8, deviceMemory: 16, gpu: {} },
    window: { devicePixelRatio: 2 },
  });
  assert.equal(desktop.isConstrainedDevice, false);
  assert.equal(desktop.hasWorker, true);
  assert.equal(desktop.hasOffscreenCanvas, true);
  assert.equal(desktop.hasIndexedDB, true);
  assert.equal(desktop.hasWebAssembly, true);
  assert.equal(desktop.hasWebGPU, true);
  assert.equal(desktop.useWorkerOffload, true);
});

test('Stage 20 Client Perf: computeWorker pure helpers and workerClient offload/cancel/fallback/destroy', async () => {
  const sampleJson = JSON.stringify({ pages: [{ nodes: [{ id: 'a' }, { id: 'b' }] }], nodes: [{ id: 'c' }] });
  const hashA = computeDualFnvHashSync(sampleJson);
  const hashB = computeDualFnvHashSync(sampleJson);
  const hashC = computeDualFnvHashSync(`${sampleJson} `);
  assert.equal(hashA, hashB);
  assert.notEqual(hashA, hashC);

  const validation = validateSerializedSnapshotSync(sampleJson);
  assert.equal(validation.valid, true);
  assert.equal(validation.pageCount, 1);
  assert.equal(validation.nodeCount, 3);

  const invalid = validateSerializedSnapshotSync('{bad json');
  assert.equal(invalid.valid, false);

  const grid = computeSpatialGridSync([
    { id: 'n1', minX: 10, minY: 10, maxX: 50, maxY: 50 },
    { id: 'huge', minX: -50000, minY: -50000, maxX: 50000, maxY: 50000 },
  ], 256);
  assert.equal(grid.count, 2);
  assert.deepEqual(grid.buckets['0:0'], ['n1']);
  assert.deepEqual(grid.buckets.__global__, ['huge']);

  // Mock worker verifying offload for >=80k chars, cancellation, and destroy()
  let terminated = false;
  const messages = [];
  const listeners = new Map();
  const client = createComputeWorkerClient({
    workerFactory: () => ({
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type) { listeners.delete(type); },
      postMessage(msg) {
        messages.push(msg);
        if (msg.type === 'FINGERPRINT_DOCUMENT') {
          queueMicrotask(() => {
            listeners.get('message')?.({
              data: { requestId: msg.requestId, ok: true, result: { hash: 'worker-hash-123' } },
            });
          });
        }
      },
      terminate() { terminated = true; },
    }),
    timeoutMs: 80,
  });

  const smallHash = await client.fingerprintDocument('small-doc');
  assert.equal(smallHash, computeDualFnvHashSync('small-doc'));
  assert.equal(client.hasActiveWorker(), false, 'Small payloads must skip worker spawn');

  const bigDoc = 'x'.repeat(85_000);
  const bigHash = await client.fingerprintDocument(bigDoc);
  assert.equal(bigHash, 'worker-hash-123');
  assert.equal(client.hasActiveWorker(), true);

  // Timeout fallback when worker does not reply to COMPUTE_SPATIAL_BOUNDS
  const fallbackGrid = await client.computeSpatialGrid([{ id: 'f1', minX: 0, minY: 0, maxX: 20, maxY: 20 }], 256);
  assert.equal(fallbackGrid.count, 1);
  assert.ok(messages.some((m) => m.type === 'CANCEL'), 'Timed-out task must send CANCEL message');

  client.destroy();
  assert.equal(terminated, true);
  assert.equal(client.isDestroyed(), true);
  assert.equal(client.hasActiveWorker(), false);
  assert.equal(client.getPendingCount(), 0);
});

function createFakeIndexedDB() {
  const store = new Map();
  const makeRequest = (fn) => {
    const req = { result: undefined, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
    queueMicrotask(() => fn(req));
    return req;
  };
  return {
    _store: store,
    open() {
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore() {},
        close() {},
        transaction() {
          const tx = { oncomplete: null, onerror: null, onabort: null };
          tx.objectStore = () => ({
            put(record) {
              store.set(record.key, record);
              queueMicrotask(() => tx.oncomplete?.());
            },
            get(key) {
              return makeRequest((req) => {
                req.result = store.get(key);
                req.onsuccess?.();
              });
            },
            delete(key) {
              store.delete(key);
              queueMicrotask(() => tx.oncomplete?.());
            },
          });
          return tx;
        },
      };
      return makeRequest((req) => {
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
    },
  };
}

test('Stage 20 Client Perf: localDraftCache strictly disables in Demo/read-only and scopes keys by user+doc', async () => {
  const fakeIdb = createFakeIndexedDB();

  const demoCache = createLocalDraftCache({
    userScope: 'user-a',
    documentId: 'doc-1',
    isDemo: true,
    indexedDBRef: fakeIdb,
  });
  assert.equal(demoCache.enabled, false);
  assert.equal(await demoCache.saveDraft({ serializedSnapshot: '{}', baseRevision: 1, hash: 'h1' }), false);
  assert.equal(fakeIdb._store.size, 0);

  const readOnlyCache = createLocalDraftCache({
    userScope: 'user-a',
    documentId: 'doc-1',
    isReadOnly: true,
    indexedDBRef: fakeIdb,
  });
  assert.equal(readOnlyCache.enabled, false);

  const userACache = createLocalDraftCache({
    userScope: 'user-a',
    documentId: 'doc-1',
    indexedDBRef: fakeIdb,
  });
  const userBCache = createLocalDraftCache({
    userScope: 'user-b',
    documentId: 'doc-1',
    indexedDBRef: fakeIdb,
  });
  assert.equal(await userACache.saveDraft({ serializedSnapshot: '{"v":1}', baseRevision: 3, hash: 'ha' }), true);
  assert.equal(await userBCache.readDraft(), null, 'Different account must not read another user draft');
  const recA = await userACache.readDraft();
  assert.equal(recA.serializedSnapshot, '{"v":1}');
  assert.equal(recA.baseRevision, 3);
  assert.equal(await userACache.clearDraft(), true);
  assert.equal(await userACache.readDraft(), null);
  userACache.close();
  userBCache.close();
});

test('Stage 20 Client Perf: spatialIndex preserves DEC-010 order and hitTest AABB quick-reject stays accurate', () => {
  const nodes = [
    { id: 'front', type: 'rectangle', position: { x: 100, y: 100 }, size: { width: 120, height: 80 }, rotation: 0, visible: true },
    { id: 'back', type: 'rectangle', position: { x: 120, y: 120 }, size: { width: 120, height: 80 }, rotation: 0, visible: true },
    { id: 'far', type: 'rectangle', position: { x: 4000, y: 4000 }, size: { width: 80, height: 80 }, rotation: 0, visible: true },
    { id: 'hidden', type: 'rectangle', position: { x: 100, y: 100 }, size: { width: 100, height: 100 }, rotation: 0, visible: false },
    {
      id: 'vec',
      type: 'vector',
      position: { x: 500, y: 500 },
      size: { width: 100, height: 100 },
      rotation: 0,
      visible: true,
      fills: [{ type: 'solid', color: '#112233', opacity: 1, visible: true }],
      vectorPath: {
        contours: [
          {
            closed: true,
            segments: [
              { x: 0, y: 0, handleIn: null, handleOut: null },
              { x: 100, y: 0, handleIn: null, handleOut: null },
              { x: 100, y: 100, handleIn: null, handleOut: null },
              { x: 0, y: 100, handleIn: null, handleOut: null },
            ],
          },
        ],
      },
    },
  ];

  const idx = buildSpatialIndex(nodes, { cellSize: 256 });
  const hits = querySpatialIndexPoint(idx, { x: 150, y: 150 });
  assert.deepEqual(hits.map((h) => h.node.id), ['front', 'back']);

  const rectHits = querySpatialIndexBounds(idx, { minX: 480, minY: 480, maxX: 620, maxY: 620 });
  assert.deepEqual(rectHits.map((h) => h.node.id), ['vec']);

  // Distant point rejected quickly, interior point still hits accurately
  assert.equal(isPointInNode({ x: 0, y: 0 }, nodes[4]), false);
  assert.equal(isPointInNode({ x: 550, y: 550 }, nodes[4]), true);

  // Rotated rectangle hit accuracy preserved (center is 250,210)
  const rotated = { id: 'rot', type: 'rectangle', position: { x: 200, y: 200 }, size: { width: 100, height: 20 }, rotation: 45, visible: true };
  assert.equal(isPointInNode({ x: 250, y: 210 }, rotated), true);
  assert.equal(isPointInNode({ x: 500, y: 500 }, rotated), false);
});

test('Stage 20 Client Perf: autosave direct-embeds snapshot, deduplicates unchanged saves, locks on 409, and destroys cleanly', async () => {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevFetch = globalThis.fetch;

  const metaPayload = {
    id: 'proj-stage20',
    slug: 'proj-stage20',
    revision: 4,
    saveEndpoint: '/api/projects/proj-stage20/document',
    currentUserUuid: 'u-stage20',
    isDemo: false,
    isReadOnly: false,
    canEdit: true,
  };

  const indicator = { dataset: {} };
  const statusEl = { textContent: '' };
  const winListeners = new Map();
  const docListeners = new Map();

  globalThis.document = {
    title: 'Test — HF Frame',
    visibilityState: 'visible',
    getElementById(id) {
      if (id === 'hf-frame-project-meta') return { textContent: JSON.stringify(metaPayload) };
      return null;
    },
    querySelector(sel) {
      if (sel === 'meta[name="csrf-token"]') return { getAttribute: () => 'csrf-abc' };
      if (sel === '[data-component="autosave-indicator"]') return indicator;
      if (sel === '[data-field="autosave-status"]') return statusEl;
      return null;
    },
    addEventListener(type, fn) { docListeners.set(type, fn); },
    removeEventListener(type) { docListeners.delete(type); },
  };
  globalThis.window = {
    addEventListener(type, fn) { winListeners.set(type, fn); },
    removeEventListener(type) { winListeners.delete(type); },
    location: { pathname: '/editor/proj-stage20', search: '', reload() {}, href: '' },
  };

  let snapshotString = JSON.stringify({ schemaVersion: 1, name: 'Doc', pages: [{ id: 'p1', nodes: [] }] });
  const fetchCalls = [];
  let nextResponse = { ok: true, status: 200, json: async () => ({ revision: 5 }) };
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return nextResponse;
  };

  const events = new Map();
  const bus = {
    on(evt, fn) { events.set(evt, fn); },
    emit() {},
  };

  try {
    const autosave = initAutosave({
      state: {
        documentId: 'doc-1',
        engine: {
          serializeDocument: () => snapshotString,
          getDocument: () => ({ name: 'Doc' }),
        },
      },
      bus,
    });

    // Wait one microtask so initial hash finishes resolving
    await new Promise((r) => setTimeout(r, 10));

    // Unchanged document marked dirty (e.g. undo back to saved state) skips redundant PUT on flushIfNeeded
    autosave.markDirty();
    const skipped = await autosave.flushIfNeeded();
    assert.equal(skipped, true);
    assert.equal(fetchCalls.length, 0);

    // Mutate snapshot -> direct-embeds JSON without double round-trip
    snapshotString = JSON.stringify({ schemaVersion: 1, name: 'Doc v2', pages: [{ id: 'p1', nodes: [{ id: 'n1' }] }] });
    autosave.markDirty();
    const saved = await autosave.flushIfNeeded();
    assert.equal(saved, true);
    assert.equal(fetchCalls.length, 1);
    const parsedBody = JSON.parse(fetchCalls[0].init.body);
    assert.equal(parsedBody.expectedRevision, 4);
    assert.equal(parsedBody.snapshot.name, 'Doc v2');
    assert.equal(autosave.getRevision(), 5);

    // Same snapshot again -> deduplicated by flushIfNeeded
    autosave.markDirty();
    const deduped = await autosave.flushIfNeeded();
    assert.equal(deduped, true);
    assert.equal(fetchCalls.length, 1);

    // 409 REVISION_CONFLICT locks autosave
    snapshotString = JSON.stringify({ schemaVersion: 1, name: 'Doc v3', pages: [{ id: 'p1', nodes: [{ id: 'n2' }] }] });
    nextResponse = { ok: false, status: 409, json: async () => ({ code: 'REVISION_CONFLICT' }) };
    const conflictResult = await autosave.flush();
    assert.equal(conflictResult, false);
    assert.equal(autosave.isConflictLocked(), true);
    assert.equal(indicator.dataset.saveState, 'conflict');

    // Destroy cleans up all listeners
    assert.ok(winListeners.has('beforeunload'));
    assert.ok(winListeners.has('pagehide'));
    assert.ok(docListeners.has('visibilitychange'));
    autosave.destroy();
    assert.equal(winListeners.size, 0);
    assert.equal(docListeners.size, 0);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.fetch = prevFetch;
  }
});

test('Stage 20 Repo Sanity: database integrity check script passes without errors', () => {
  const out = execFileSync(process.execPath, ['scripts/db-maintenance.js', 'check'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
  });
  assert.match(out, /ok|"status":\s*"ok"|Integrity|integrity/i);
});
