import fs from 'node:fs';
import path from 'node:path';
import { launchHeadlessChromium } from './lib/cdpClient.js';
import {
  bootstrapAdminClient,
  createAuthenticatedEditorProject,
  withIsolatedServer,
} from '../tests/helpers/testServer.js';

const SCREENSHOT_DIR = process.env.STAGE20_SCREENSHOT_DIR
  || '/.aistudio/artifacts/brain/v1/default/aistudio_build/cd806bfb-9036-48b7-a05b-c2ad9a957700/stage20-screenshots';

function attachDiagnostics(cdp, label) {
  const diagnostics = {
    label,
    consoleErrors: [],
    pageExceptions: [],
    failedRequests: [],
    cspViolations: [],
  };

  const offConsole = cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      const msg = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      diagnostics.consoleErrors.push(msg);
    }
  });
  const offExc = cdp.on('Runtime.exceptionThrown', (params) => {
    diagnostics.pageExceptions.push(
      params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'Uncaught exception',
    );
  });
  const offFail = cdp.on('Network.loadingFailed', (params) => {
    if (!params.canceled) {
      diagnostics.failedRequests.push(`${params.type}: ${params.errorText}`);
    }
  });
  const offResp = cdp.on('Network.responseReceived', (params) => {
    const status = params.response?.status || 0;
    const url = params.response?.url || '';
    if (status >= 400 && !url.includes('favicon')) {
      diagnostics.failedRequests.push(`HTTP ${status}: ${url}`);
    }
  });

  const detach = () => {
    offConsole();
    offExc();
    offFail();
    offResp();
  };

  return { diagnostics, detach };
}

async function waitForEditorReady(cdp, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ready = await cdp.evaluate(`Boolean(document.querySelector('[data-canvas-surface]') && document.querySelectorAll('[data-layer-id]').length > 0 && !document.body.classList.contains('is-loading'))`);
    if (ready) return true;
    await cdp.sleep(150);
  }
  return false;
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const report = {
    startedAt: new Date().toISOString(),
    browser: null,
    demo: {},
    authenticated: {},
    worker: {},
    indexedDb: {},
    responsive: {},
    screenshots: [],
    errors: [],
  };

  await withIsolatedServer(async ({ baseUrl, tempRoot }) => {
    const dbPath = path.join(tempRoot, 'hf-fig-test.db');
    const cdp = await launchHeadlessChromium({ width: 1440, height: 900 });
    try {
      report.browser = {
        product: cdp.versionInfo.product,
        userAgent: cdp.versionInfo.userAgent,
        protocolVersion: cdp.versionInfo.protocolVersion,
      };

      // Instrument CSP violations across navigations
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
          window.__cspViolations = [];
          document.addEventListener('securitypolicyviolation', (e) => {
            window.__cspViolations.push({
              directive: e.violatedDirective,
              blockedURI: e.blockedURI,
              sourceFile: e.sourceFile,
              lineNumber: e.lineNumber,
            });
          });
        `,
      });

      // ================================================================
      // 1. DEMO HF FRAME VERIFICATION (/demo/frame)
      // ================================================================
      const demoDiag = attachDiagnostics(cdp, 'demo');
      const demoUrl = `${baseUrl}/demo/frame`;
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(demoUrl);
      const demoReady = await waitForEditorReady(cdp);
      await cdp.sleep(600);

      const demoChecks = await cdp.evaluate(`(async () => {
        const canvas = document.querySelector('[data-canvas-surface]');
        let nonBlankPixels = 0;
        if (canvas && canvas.width > 0 && canvas.height > 0) {
          const ctx = canvas.getContext('2d');
          const data = ctx.getImageData(0, 0, Math.min(canvas.width, 600), Math.min(canvas.height, 400)).data;
          const baseR = data[0], baseG = data[1], baseB = data[2];
          for (let i = 0; i < data.length; i += 16) {
            if (Math.abs(data[i] - baseR) > 3 || Math.abs(data[i + 1] - baseG) > 3 || Math.abs(data[i + 2] - baseB) > 3) {
              nonBlankPixels += 1;
            }
          }
        }
        const leftTabs = Array.from(document.querySelectorAll('[data-leftnav-tab]')).map((el) => el.getAttribute('data-leftnav-tab'));
        const statusText = document.querySelector('[data-field="autosave-status"]')?.textContent?.trim() || '';
        const metaRaw = document.getElementById('hf-frame-project-meta')?.textContent || '{}';
        const meta = JSON.parse(metaRaw);
        const layerCount = document.querySelectorAll('[data-layer-id]').length;
        const dbs = (typeof indexedDB.databases === 'function') ? await indexedDB.databases() : [];
        const hasDraftCacheDb = dbs.some((d) => d && d.name === 'hf_studio_draft_cache_v1');
        return {
          title: document.title,
          canvasSize: canvas ? { width: canvas.width, height: canvas.height } : null,
          nonBlankPixels,
          leftTabs,
          hasAgentTab: Boolean(document.querySelector('[data-leftnav-tab="agent"]')),
          hasAgentPanel: Boolean(document.getElementById('leftnav-panel-agent') || document.querySelector('[data-agent-panel-root]')),
          hasAgentIcon: Boolean(document.getElementById('ico-agent')),
          hasAgentCopy: document.body.innerText.includes('AI Design Agent') || document.body.innerText.includes('Gemini API'),
          statusText,
          storageMode: meta.storageMode,
          isDemo: meta.isDemo,
          layerCount,
          indexedDbNames: dbs.map((d) => d?.name),
          hasDraftCacheDb,
          cspViolations: window.__cspViolations || [],
        };
      })()`);

      const demoDesktopPath = path.join(SCREENSHOT_DIR, 'demo-desktop-1440x900.png');
      await cdp.screenshot(demoDesktopPath);
      report.screenshots.push(demoDesktopPath);

      // Select a layer in Demo sidebar and verify inspector updates
      const demoSelect = await cdp.evaluate(`(() => {
        const firstLayer = document.querySelector('[data-layer-id]');
        if (!firstLayer) return { selected: false };
        firstLayer.click();
        return {
          selected: true,
          layerId: firstLayer.getAttribute('data-layer-id'),
          xVal: document.querySelector('[data-prop-input="x"]')?.value ?? null,
          yVal: document.querySelector('[data-prop-input="y"]')?.value ?? null,
          wVal: document.querySelector('[data-prop-input="w"]')?.value ?? null,
          hVal: document.querySelector('[data-prop-input="h"]')?.value ?? null,
        };
      })()`);
      await cdp.sleep(250);

      // Nudge with keyboard ArrowRight in Demo, verify X changes, then Undo (Ctrl+Z) and Redo (Ctrl+Y)
      const demoCanvasRect = await cdp.evaluate(`(() => {
        const el = document.querySelector('[data-canvas-surface]');
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      await cdp.keyPress('ArrowRight', { code: 'ArrowRight', windowsVirtualKeyCode: 39 });
      await cdp.sleep(150);
      const afterDemoNudgeX = await cdp.evaluate(`document.querySelector('[data-prop-input="x"]')?.value ?? null`);
      await cdp.keyPress('z', { code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90 });
      await cdp.sleep(150);
      const afterDemoUndoX = await cdp.evaluate(`document.querySelector('[data-prop-input="x"]')?.value ?? null`);
      await cdp.keyPress('y', { code: 'KeyY', modifiers: 2, windowsVirtualKeyCode: 89 });
      await cdp.sleep(150);
      const afterDemoRedoX = await cdp.evaluate(`document.querySelector('[data-prop-input="x"]')?.value ?? null`);

      // Check Demo did NOT create localDraftCache IndexedDB even after mutations
      await cdp.sleep(400);
      const demoPostEditDbs = await cdp.evaluate(`(async () => {
        const dbs = (typeof indexedDB.databases === 'function') ? await indexedDB.databases() : [];
        return dbs.map((d) => d?.name);
      })()`);

      // Check SQLite row counts stayed zero for demo edits
      const { getDatabase, closeDatabase } = await import('../apps/server/src/database/client.js');
      const prevDbPath = process.env.HF_STUDIO_DB_PATH;
      process.env.HF_STUDIO_DB_PATH = dbPath;
      // Query using better-sqlite3 directly to avoid disturbing global singleton
      const Database = (await import('better-sqlite3')).default;
      const roDb = new Database(dbPath, { readonly: true });
      const demoDocCountBeforeAuth = roDb.prepare('SELECT COUNT(*) AS c FROM documents').get().c;
      const demoUserCountBeforeAuth = roDb.prepare('SELECT COUNT(*) AS c FROM users').get().c;
      roDb.close();
      if (prevDbPath === undefined) delete process.env.HF_STUDIO_DB_PATH;
      else process.env.HF_STUDIO_DB_PATH = prevDbPath;
      void getDatabase;
      void closeDatabase;

      // Demo tablet screenshot
      await cdp.setViewport(768, 1024, 1, false);
      await cdp.sleep(300);
      const demoTabletPath = path.join(SCREENSHOT_DIR, 'demo-tablet-768x1024.png');
      await cdp.screenshot(demoTabletPath);
      report.screenshots.push(demoTabletPath);

      demoDiag.detach();
      report.demo = {
        ready: demoReady,
        ...demoChecks,
        canvasCenter: demoCanvasRect,
        selection: demoSelect,
        nudgeUndoRedo: {
          beforeX: demoSelect.xVal,
          afterNudgeX: afterDemoNudgeX,
          afterUndoX: afterDemoUndoX,
          afterRedoX: afterDemoRedoX,
        },
        postEditIndexedDbNames: demoPostEditDbs,
        draftCacheCreatedAfterEdit: demoPostEditDbs.includes('hf_studio_draft_cache_v1'),
        sqliteDocumentsCount: demoDocCountBeforeAuth,
        sqliteUsersCount: demoUserCountBeforeAuth,
        diagnostics: demoDiag.diagnostics,
      };

      // ================================================================
      // 2. AUTHENTICATED HF FRAME WORKSPACE VERIFICATION
      // ================================================================
      const client = await bootstrapAdminClient(baseUrl);
      const project = await createAuthenticatedEditorProject(client, {
        title: 'Stage 20 Visual Check',
        template: 'showcase',
      });

      // Inject authenticated session cookie into Chromium via CDP Network.setCookie
      const parsedBase = new URL(baseUrl);
      for (const [name, value] of client.cookies.entries()) {
        await cdp.send('Network.setCookie', {
          name,
          value,
          domain: parsedBase.hostname,
          path: '/',
        });
      }

      // Track real PUT /document autosave and /thumbnail requests
      const autosaveRequests = [];
      const thumbnailRequests = [];
      const thumbReqMap = new Map();
      const offReq = cdp.on('Network.requestWillBeSent', (params) => {
        const url = String(params.request?.url || '');
        if (params.request?.method === 'PUT' && url.includes('/document')) {
          autosaveRequests.push({
            url,
            bytes: Buffer.byteLength(params.request.postData || '', 'utf8'),
            hasSnapshot: String(params.request.postData || '').includes('"snapshot"'),
          });
        } else if (params.request?.method === 'PUT' && url.includes('/thumbnail')) {
          thumbReqMap.set(params.requestId, {
            url,
            bytes: Buffer.byteLength(params.request.postData || '', 'utf8'),
            hasDataBase64: String(params.request.postData || '').includes('"dataBase64"'),
          });
        }
      });
      const offThumbResp = cdp.on('Network.responseReceived', (params) => {
        const entry = thumbReqMap.get(params.requestId);
        if (entry) {
          entry.status = params.response?.status;
          thumbnailRequests.push(entry);
          thumbReqMap.delete(params.requestId);
        }
      });

      const authDiag = attachDiagnostics(cdp, 'authenticated');
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}${project.editorUrl}`);
      const authReady = await waitForEditorReady(cdp);
      await cdp.sleep(800);

      const authInitial = await cdp.evaluate(`(() => {
        const canvas = document.querySelector('[data-canvas-surface]');
        let nonBlankPixels = 0;
        if (canvas && canvas.width > 0 && canvas.height > 0) {
          const ctx = canvas.getContext('2d');
          const data = ctx.getImageData(0, 0, Math.min(canvas.width, 600), Math.min(canvas.height, 400)).data;
          const baseR = data[0], baseG = data[1], baseB = data[2];
          for (let i = 0; i < data.length; i += 16) {
            if (Math.abs(data[i] - baseR) > 3 || Math.abs(data[i + 1] - baseG) > 3 || Math.abs(data[i + 2] - baseB) > 3) {
              nonBlankPixels += 1;
            }
          }
        }
        const meta = JSON.parse(document.getElementById('hf-frame-project-meta')?.textContent || '{}');
        return {
          title: document.title,
          url: location.href,
          canvasSize: canvas ? { width: canvas.width, height: canvas.height } : null,
          nonBlankPixels,
          leftTabs: Array.from(document.querySelectorAll('[data-leftnav-tab]')).map((el) => el.getAttribute('data-leftnav-tab')),
          hasAgentTab: Boolean(document.querySelector('[data-leftnav-tab="agent"]')),
          hasAgentPanel: Boolean(document.getElementById('leftnav-panel-agent') || document.querySelector('[data-agent-panel-root]')),
          hasAgentIcon: Boolean(document.getElementById('ico-agent')),
          layerCount: document.querySelectorAll('[data-layer-id]').length,
          autosaveStatus: document.querySelector('[data-field="autosave-status"]')?.textContent?.trim() || '',
          revision: meta.revision,
          currentUserUuid: meta.currentUserUuid,
          projectId: meta.id,
          cspViolations: window.__cspViolations || [],
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
        };
      })()`);

      const authDesktopPath = path.join(SCREENSHOT_DIR, 'auth-frame-1440x900.png');
      await cdp.screenshot(authDesktopPath);
      report.screenshots.push(authDesktopPath);

      // Select a layer -> verify Properties panel populates, test edit X/Y/W/R, drag, Undo/Redo, and real Autosave
      const pickLayer = await cdp.evaluate(`(() => {
        const layers = Array.from(document.querySelectorAll('[data-layer-id]'));
        const target = layers.find((el) => el.getAttribute('data-node-type') === 'RECTANGLE')
          || layers.find((el) => el.getAttribute('data-node-type') === 'FRAME')
          || layers[0];
        if (!target) return null;
        target.click();
        return {
          id: target.getAttribute('data-layer-id'),
          type: target.getAttribute('data-node-type'),
          name: target.textContent?.trim() || '',
        };
      })()`);
      await cdp.sleep(250);

      const propsBefore = await cdp.evaluate(`({
        x: document.querySelector('[data-prop-input="x"]')?.value ?? null,
        y: document.querySelector('[data-prop-input="y"]')?.value ?? null,
        w: document.querySelector('[data-prop-input="w"]')?.value ?? null,
        h: document.querySelector('[data-prop-input="h"]')?.value ?? null,
        r: document.querySelector('[data-prop-input="rotation"]')?.value ?? null,
      })`);

      // Capture screenshot with layer selected (showing selection overlay + active Inspector)
      const authSelectedPath = path.join(SCREENSHOT_DIR, 'auth-selected-1440x900.png');
      await cdp.screenshot(authSelectedPath);
      report.screenshots.push(authSelectedPath);

      // Edit X, W, Rotation via real Inspector focus + input + Enter + blur events
      const afterInspectorEdits = await cdp.evaluate(`((before) => {
        const setInput = (sel, val) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          el.focus();
          el.value = String(val);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
          el.blur();
          return true;
        };
        const nextX = Math.round(Number(before.x || 0)) + 25;
        const nextW = Math.max(40, Math.round(Number(before.w || 100)) + 20);
        const nextR = Math.round(Number(before.r || 0)) + 15;
        const xOk = setInput('[data-prop-input="x"]', nextX);
        const wOk = setInput('[data-prop-input="w"]', nextW);
        const rOk = setInput('[data-prop-input="rotation"]', nextR);
        return {
          xOk, wOk, rOk,
          expected: { x: String(nextX), w: String(nextW), r: String(nextR) },
          actual: {
            x: document.querySelector('[data-prop-input="x"]')?.value ?? null,
            w: document.querySelector('[data-prop-input="w"]')?.value ?? null,
            r: document.querySelector('[data-prop-input="rotation"]')?.value ?? null,
          },
          autosaveStatus: document.querySelector('[data-field="autosave-status"]')?.textContent?.trim() || '',
        };
      })(${JSON.stringify(propsBefore)})`);

      // Wait for debounced autosave PUT (700ms debounce + round-trip) and thumbnail upload (2400ms debounce)
      await cdp.sleep(3200);

      const autosaveAfterEdit = await cdp.evaluate(`document.querySelector('[data-field="autosave-status"]')?.textContent?.trim() || ''`);
      const requestsAfterEdit = autosaveRequests.length;

      // Test Undo (Ctrl+Z) x1 & Redo (Ctrl+Shift+Z) x1
      const rBeforeUndo = await cdp.evaluate(`document.querySelector('[data-prop-input="rotation"]')?.value ?? null`);
      await cdp.keyPress('z', { code: 'KeyZ', modifiers: 2, windowsVirtualKeyCode: 90 });
      await cdp.sleep(250);
      const rAfterUndo = await cdp.evaluate(`document.querySelector('[data-prop-input="rotation"]')?.value ?? null`);
      await cdp.keyPress('z', { code: 'KeyZ', modifiers: 10, windowsVirtualKeyCode: 90 });
      await cdp.sleep(250);
      const rAfterRedo = await cdp.evaluate(`document.querySelector('[data-prop-input="rotation"]')?.value ?? null`);

      // Wait for autosave after redo
      await cdp.sleep(1500);

      // Test real Developer Mode toggle ([data-bottom-mode="dev"] <-> [data-bottom-mode="design"])
      const modeSwitchResult = await cdp.evaluate(`(() => {
        const devBtn = document.querySelector('[data-bottom-mode="dev"]');
        if (!devBtn) return { found: false };
        devBtn.click();
        return {
          found: true,
          url: location.href,
          activeBottomMode: document.querySelector('.hf-fig-app')?.classList.contains('is-dev-mode') ? 'dev' : 'design',
          devBtnActive: devBtn.getAttribute('aria-pressed') === 'true' || devBtn.classList.contains('is-active'),
          devPanelVisible: Boolean(document.querySelector('[data-dev-inspector-panel]:not([hidden]), .dev-inspector-panel:not([hidden]), [data-dev-panel]:not([hidden])')),
        };
      })()`);
      await cdp.sleep(450);
      const authDevPath = path.join(SCREENSHOT_DIR, 'auth-dev-mode-1440x900.png');
      await cdp.screenshot(authDevPath);
      report.screenshots.push(authDevPath);

      // Switch back to Frame mode
      const backToFrame = await cdp.evaluate(`(() => {
        const frameBtn = document.querySelector('[data-bottom-mode="design"]');
        if (!frameBtn) return { found: false };
        frameBtn.click();
        return {
          found: true,
          url: location.href,
          isDevMode: document.querySelector('.hf-fig-app')?.classList.contains('is-dev-mode') || false,
        };
      })()`);
      await cdp.sleep(300);

      // Test real Web Worker execution inside Chromium under live CSP `worker-src 'self'`
      report.worker = await cdp.evaluate(`(async () => {
        const { createComputeWorkerClient } = await import('/static/js/core/workerClient.js');
        const { computeDualFnvHashSync } = await import('/static/js/core/computeWorker.js');
        const client = createComputeWorkerClient({ timeoutMs: 2500 });
        const bigPayload = 'A'.repeat(120_000);
        const expectedHash = computeDualFnvHashSync(bigPayload);
        const t0 = performance.now();
        const workerHash = await client.fingerprintDocument(bigPayload);
        const workerElapsedMs = Number((performance.now() - t0).toFixed(2));
        const hasActiveWorker = client.hasActiveWorker();

        const snapshotPayload = JSON.stringify({ pages: [{ nodes: [{ id: 'a' }, { id: 'b' }] }] }).padEnd(85_000, ' ');
        const validation = await client.validateSerializedSnapshot(snapshotPayload);

        const spatialGrid = await client.computeSpatialGrid([
          { id: 'n1', minX: 10, minY: 10, maxX: 80, maxY: 80 },
          { id: 'n2', minX: 400, minY: 400, maxX: 520, maxY: 520 },
        ], 256);

        // Verify fallback when Worker is unavailable (capabilities forced false)
        const fallbackClient = createComputeWorkerClient({
          capabilities: { useWorkerOffload: false, hasWorker: false },
        });
        const fallbackHash = await fallbackClient.fingerprintDocument(bigPayload);
        const fallbackUsedWorker = fallbackClient.hasActiveWorker();
        fallbackClient.destroy();

        client.destroy();
        return {
          workerSupported: typeof Worker === 'function',
          hasActiveWorker,
          hashMatch: workerHash === expectedHash,
          workerElapsedMs,
          validationValid: validation?.valid,
          validationNodeCount: validation?.nodeCount,
          spatialCount: spatialGrid?.count,
          fallbackMatch: fallbackHash === expectedHash,
          fallbackUsedWorker,
          destroyedCleanly: client.isDestroyed() && !client.hasActiveWorker() && client.getPendingCount() === 0,
          cspViolationsAfterWorker: window.__cspViolations || [],
        };
      })()`);

      // Test real IndexedDB localDraftCache inside authenticated Chromium
      report.indexedDb = await cdp.evaluate(`(async () => {
        const { createLocalDraftCache } = await import('/static/js/core/localDraftCache.js');
        const cache = createLocalDraftCache({
          userScope: 'browser-test-user',
          documentId: 'browser-test-doc',
          isDemo: false,
          isReadOnly: false,
        });
        const saved = await cache.saveDraft({ serializedSnapshot: '{"hello":"world"}', baseRevision: 7, hash: 'h7' });
        const loaded = await cache.readDraft();
        const otherUser = createLocalDraftCache({
          userScope: 'other-user',
          documentId: 'browser-test-doc',
          isDemo: false,
          isReadOnly: false,
        });
        const isolated = await otherUser.readDraft();
        const cleared = await cache.clearDraft();
        const afterClear = await cache.readDraft();
        cache.close();
        otherUser.close();
        return {
          enabled: cache.enabled,
          saved,
          loadedMatch: loaded?.serializedSnapshot === '{"hello":"world"}' && loaded?.baseRevision === 7,
          isolatedNull: isolated === null,
          cleared,
          afterClearNull: afterClear === null,
        };
      })()`);

      // Reload page to verify real SQLite persistence of our edited node!
      await cdp.navigate(`${baseUrl}${project.editorUrl}`);
      await waitForEditorReady(cdp);
      await cdp.sleep(500);
      const afterReload = await cdp.evaluate(`((id) => {
        const el = document.querySelector(\`[data-layer-id="\${id}"]\`);
        if (el) el.click();
        return {
          found: Boolean(el),
          x: document.querySelector('[data-prop-input="x"]')?.value ?? null,
          w: document.querySelector('[data-prop-input="w"]')?.value ?? null,
          r: document.querySelector('[data-prop-input="rotation"]')?.value ?? null,
        };
      })(${JSON.stringify(pickLayer?.id || '')})`);

      // Responsive layout checks (1440×900, 1280×800, 1024×768, 768×1024, 390×844) + toolbar/zoom overlap geometry check
      for (const vp of [
        { name: 'desktop_1440x900', w: 1440, h: 900, mobile: false },
        { name: 'laptop_1280x800', w: 1280, h: 800, mobile: false },
        { name: 'narrow_1024x768', w: 1024, h: 768, mobile: false },
        { name: 'tablet_768x1024', w: 768, h: 1024, mobile: false },
        { name: 'mobile_390x844', w: 390, h: 844, mobile: true },
      ]) {
        await cdp.setViewport(vp.w, vp.h, 1, vp.mobile);
        await cdp.sleep(300);
        const layout = await cdp.evaluate(`({
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          canvasRect: (() => {
            const c = document.querySelector('[data-canvas-surface]');
            if (!c) return null;
            const r = c.getBoundingClientRect();
            return { width: Math.round(r.width), height: Math.round(r.height) };
          })(),
          quickZoomOverlapsToolbar: (() => {
            const t = document.querySelector('.floating-bottom-toolbar')?.getBoundingClientRect();
            const z = document.querySelector('.canvas-quick-zoom')?.getBoundingClientRect();
            if (!t || !z || t.width === 0 || z.width === 0) return false;
            return !(z.right <= t.left || z.left >= t.right || z.bottom <= t.top || z.top >= t.bottom);
          })(),
        })`);
        if (vp.name !== 'desktop_1440x900') {
          const shot = path.join(SCREENSHOT_DIR, `auth-${vp.name}.png`);
          await cdp.screenshot(shot);
          report.screenshots.push(shot);
        }
        report.responsive[vp.name] = layout;
      }

      offReq();
      offThumbResp();
      authDiag.detach();

      report.authenticated = {
        ready: authReady,
        initial: authInitial,
        pickedLayer: pickLayer,
        propsBefore,
        afterInspectorEdits,
        autosaveAfterEdit,
        autosaveRequests: {
          countAfterFirstEdit: requestsAfterEdit,
          total: autosaveRequests.length,
          samples: autosaveRequests,
        },
        thumbnailRequests,
        undoRedo: {
          rBeforeUndo,
          rAfterUndo,
          rAfterRedo,
        },
        modeSwitch: {
          toDev: modeSwitchResult,
          backToFrame,
        },
        afterReload,
        diagnostics: authDiag.diagnostics,
      };
    } finally {
      await cdp.close();
    }
  });

  report.completedAt = new Date().toISOString();
  console.log(JSON.stringify(report, null, 2));
}

run().catch((err) => {
  console.error('Stage 20 browser verification failed:', err);
  process.exit(1);
});
