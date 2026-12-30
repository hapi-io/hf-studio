import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launchHeadlessChromium } from './lib/cdpClient.js';

const REPO_ROOT = path.resolve('.');
const PACKAGES_ROOT = path.join(REPO_ROOT, 'packages');
const STATIC_JS_ROOT = path.join(REPO_ROOT, 'apps', 'web', 'public', 'js');

function startAssetServer() {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>HF Studio Stage 20 Real Browser Benchmark</title>
  <style>
    html, body { margin: 0; padding: 0; background: #1e1e1e; overflow: hidden; }
    canvas { display: block; }
  </style>
</head>
<body>
  <canvas id="bench-canvas"></canvas>
  <script type="module">
    import { NODE_TYPES, createDocumentEngine } from '/packages/document-engine/src/index.js';
    import { hitTestPage, renderPageTree, buildSpatialIndex, querySpatialIndexPoint } from '/packages/canvas-engine/src/index.js';
    import { computeDualFnvHashSync } from '/static/js/core/computeWorker.js';
    import { createComputeWorkerClient } from '/static/js/core/workerClient.js';

    const longTasks = [];
    if (typeof PerformanceObserver === 'function') {
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            longTasks.push({ startTime: entry.startTime, duration: entry.duration });
          }
        });
        obs.observe({ type: 'longtask', buffered: true });
      } catch {
        // Long task API unavailable
      }
    }

    function percentile(sorted, p) {
      if (!sorted.length) return 0;
      const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
      return sorted[idx];
    }

    function buildScenarioDocument(name, { frameCount = 1, childrenPerFrame = 20, vectorRatio = 0, rotationRatio = 0 } = {}) {
      const engine = createDocumentEngine();
      const doc = engine.createDocument({ id: 'doc_bench_' + name, name: 'Bench ' + name });
      const page = engine.createPage(doc.id, { id: 'page_bench_' + name, name: 'Page 1', setActive: true });

      const cols = Math.max(1, Math.ceil(Math.sqrt(frameCount)));
      const frameW = 480;
      const frameH = 360;
      const gap = 40;
      let totalNodes = 0;

      for (let f = 0; f < frameCount; f += 1) {
        const col = f % cols;
        const row = Math.floor(f / cols);
        const fx = col * (frameW + gap);
        const fy = row * (frameH + gap);
        const frame = engine.createNode(page.id, {
          type: NODE_TYPES.FRAME,
          name: 'Frame ' + (f + 1),
          position: { x: fx, y: fy },
          size: { width: frameW, height: frameH },
          fills: [{ type: 'solid', color: '#1e1e1e', opacity: 1, visible: true }],
          metadata: { clipContent: true },
        });
        totalNodes += 1;

        for (let c = 0; c < childrenPerFrame; c += 1) {
          const idx = f * childrenPerFrame + c;
          const isVector = vectorRatio > 0 && (idx % Math.round(1 / vectorRatio)) === 0;
          const isRotated = rotationRatio > 0 && (idx % Math.round(1 / rotationRatio)) === 0;
          const cx = fx + 16 + ((c * 37) % (frameW - 80));
          const cy = fy + 16 + ((c * 29) % (frameH - 60));

          if (isVector) {
            engine.createNode(page.id, {
              type: NODE_TYPES.VECTOR,
              name: 'Vector ' + (idx + 1),
              parentId: frame.id,
              position: { x: cx, y: cy },
              size: { width: 64, height: 48 },
              rotation: isRotated ? 22 : 0,
              strokes: [{ type: 'solid', color: '#6ea8fe', width: 2, opacity: 1, visible: true }],
              fills: [{ type: 'solid', color: '#2b579a', opacity: 0.4, visible: true }],
              vectorPath: {
                contours: [{
                  closed: true,
                  segments: [
                    { x: 0, y: 24, handleIn: { x: 0, y: 40 }, handleOut: { x: 0, y: 8 } },
                    { x: 32, y: 0, handleIn: { x: 16, y: 0 }, handleOut: { x: 48, y: 0 } },
                    { x: 64, y: 24, handleIn: { x: 64, y: 8 }, handleOut: { x: 64, y: 40 } },
                    { x: 32, y: 48, handleIn: { x: 48, y: 48 }, handleOut: { x: 16, y: 48 } },
                  ],
                }],
              },
            });
          } else {
            engine.createNode(page.id, {
              type: c % 3 === 0 ? NODE_TYPES.ELLIPSE : NODE_TYPES.RECTANGLE,
              name: 'Layer ' + (idx + 1),
              parentId: frame.id,
              position: { x: cx, y: cy },
              size: { width: 52, height: 34 },
              rotation: isRotated ? 15 : 0,
              fills: [{ type: 'solid', color: '#3b82f6', opacity: 1, visible: true }],
            });
          }
          totalNodes += 1;
        }
      }

      return {
        engine,
        doc,
        page,
        totalNodes,
        bounds: {
          maxX: cols * (frameW + gap),
          maxY: Math.ceil(frameCount / cols) * (frameH + gap),
        },
      };
    }

    function readHeapMB() {
      const m = performance.memory;
      if (!m) return null;
      return Number((m.usedJSHeapSize / (1024 * 1024)).toFixed(2));
    }

    function waitRaf() {
      return new Promise((resolve) => requestAnimationFrame((ts) => resolve(ts)));
    }

    window.__runScenario = async (cfg) => {
      const { name, opts, viewportWidth, viewportHeight, dpr, rafFrames = 24, hitQueries = 120, serializeIters = 5 } = cfg;
      const canvas = document.getElementById('bench-canvas');
      canvas.width = Math.round(viewportWidth * dpr);
      canvas.height = Math.round(viewportHeight * dpr);
      canvas.style.width = viewportWidth + 'px';
      canvas.style.height = viewportHeight + 'px';
      const ctx = canvas.getContext('2d');

      const longTaskStartIdx = longTasks.length;
      const heapBeforeMB = readHeapMB();

      const buildT0 = performance.now();
      const { engine, doc, page, totalNodes, bounds } = buildScenarioDocument(name, opts);
      const buildMs = Number((performance.now() - buildT0).toFixed(2));

      const tree = engine.getNodeTree(page.id);
      const zoom = Math.min(1, viewportWidth / Math.max(800, bounds.maxX * 0.55));
      const viewport = { width: viewportWidth, height: viewportHeight, dpr };

      // 1. Sustained requestAnimationFrame Canvas render benchmark (active pan across scene)
      await waitRaf();
      const frameDurations = [];
      let rafPrev = performance.now();
      for (let i = 0; i < rafFrames; i += 1) {
        const panX = (i / Math.max(1, rafFrames - 1)) * Math.max(0, bounds.maxX - viewportWidth / zoom) * 0.6;
        const panY = (i / Math.max(1, rafFrames - 1)) * Math.max(0, bounds.maxY - viewportHeight / zoom) * 0.35;
        const drawStart = performance.now();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#1e1e1e';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        renderPageTree(ctx, {
          page,
          tree,
          documentEngine: engine,
          camera: { x: panX, y: panY, zoom },
          viewport,
          showFrameLabels: true,
        });
        const drawEnd = performance.now();
        frameDurations.push(drawEnd - drawStart);
        await waitRaf();
        rafPrev = performance.now();
      }
      void rafPrev;
      const sortedDraw = [...frameDurations].sort((a, b) => a - b);
      const avgDrawMs = sortedDraw.reduce((s, v) => s + v, 0) / sortedDraw.length;
      const p95DrawMs = percentile(sortedDraw, 95);
      const maxDrawMs = sortedDraw[sortedDraw.length - 1] || 0;
      const estFps = avgDrawMs > 0 ? Math.min(60, 1000 / avgDrawMs) : 60;

      // 2. Hit testing benchmark
      const htStart = performance.now();
      let hits = 0;
      for (let i = 0; i < hitQueries; i += 1) {
        const qx = ((i * 197) % Math.max(100, bounds.maxX));
        const qy = ((i * 131) % Math.max(100, bounds.maxY));
        if (hitTestPage(engine, page.id, { x: qx, y: qy })) hits += 1;
      }
      const hitAvgMs = (performance.now() - htStart) / hitQueries;

      // 3. Spatial index build + query benchmark
      const spBuildStart = performance.now();
      const flatNodes = [];
      const stack = [...tree];
      while (stack.length > 0) {
        const branch = stack.pop();
        if (branch?.node) {
          flatNodes.push(branch.node);
        }
        if (Array.isArray(branch?.children)) {
          for (let i = 0; i < branch.children.length; i += 1) stack.push(branch.children[i]);
        }
      }
      const spatialIndex = buildSpatialIndex(flatNodes, { cellSize: 256 });
      const spatialBuildMs = performance.now() - spBuildStart;

      const spQueryStart = performance.now();
      let spHits = 0;
      for (let i = 0; i < hitQueries; i += 1) {
        const qx = ((i * 197) % Math.max(100, bounds.maxX));
        const qy = ((i * 131) % Math.max(100, bounds.maxY));
        spHits += querySpatialIndexPoint(spatialIndex, { x: qx, y: qy }).length;
      }
      const spatialQueryAvgMs = (performance.now() - spQueryStart) / hitQueries;

      // 4. Serialization: double round-trip vs direct embed
      const serIters = totalNodes >= 5000 ? Math.min(2, serializeIters) : serializeIters;
      const doubleStart = performance.now();
      let lastSerialized = '';
      for (let i = 0; i < serIters; i += 1) {
        lastSerialized = engine.serializeDocument(doc.id);
        const parsed = JSON.parse(lastSerialized);
        JSON.stringify({ snapshot: parsed, baseRevision: 1 });
      }
      const serializeDoubleAvgMs = (performance.now() - doubleStart) / serIters;

      const directStart = performance.now();
      for (let i = 0; i < serIters; i += 1) {
        lastSerialized = engine.serializeDocument(doc.id);
        '{"snapshot":' + lastSerialized + ',"baseRevision":1}';
      }
      const serializeDirectAvgMs = (performance.now() - directStart) / serIters;
      const serializedBytes = new TextEncoder().encode(lastSerialized).byteLength;

      // 5. Fingerprinting: Sync vs Web Worker offload
      const syncHashStart = performance.now();
      const syncHash = computeDualFnvHashSync(lastSerialized);
      const syncHashMs = performance.now() - syncHashStart;

      const workerClient = createComputeWorkerClient({ timeoutMs: 10000 });
      const workerStart = performance.now();
      const workerHash = await workerClient.fingerprintDocument(lastSerialized);
      const workerHashMs = performance.now() - workerStart;
      const workerUsed = workerClient.hasActiveWorker();
      workerClient.destroy();

      // 6. Autosave payload & dedupe simulation (10 ticks: 5 unchanged, 5 changed)
      const basePayloadBytes = new TextEncoder().encode('{"snapshot":' + lastSerialized + ',"baseRevision":1}').byteLength;
      const autosaveBytesWithoutDedupe = basePayloadBytes * 10;
      const autosaveBytesWithDedupe = basePayloadBytes * 5;

      const heapAfterMB = readHeapMB();
      const scenarioLongTasks = longTasks.slice(longTaskStartIdx);
      const maxLongTaskMs = scenarioLongTasks.reduce((m, t) => Math.max(m, t.duration), 0);

      // Clear refs before returning
      spatialIndex.cells.clear();
      spatialIndex.entries.length = 0;

      return {
        scenario: name,
        totalNodes,
        serializedBytes,
        buildMs,
        canvasDraw: {
          frames: rafFrames,
          avgMs: Number(avgDrawMs.toFixed(3)),
          p95Ms: Number(p95DrawMs.toFixed(3)),
          maxMs: Number(maxDrawMs.toFixed(3)),
          estFps: Number(estFps.toFixed(1)),
        },
        hitTest: {
          queries: hitQueries,
          hits,
          avgMs: Number(hitAvgMs.toFixed(4)),
        },
        spatialIndex: {
          indexedCount: flatNodes.length,
          buildMs: Number(spatialBuildMs.toFixed(3)),
          queryHits: spHits,
          queryAvgMs: Number(spatialQueryAvgMs.toFixed(4)),
        },
        serialization: {
          iters: serIters,
          doubleAvgMs: Number(serializeDoubleAvgMs.toFixed(3)),
          directAvgMs: Number(serializeDirectAvgMs.toFixed(3)),
          speedupPct: serializeDoubleAvgMs > 0
            ? Number((((serializeDoubleAvgMs - serializeDirectAvgMs) / serializeDoubleAvgMs) * 100).toFixed(1))
            : 0,
        },
        fingerprint: {
          syncMs: Number(syncHashMs.toFixed(3)),
          workerMs: Number(workerHashMs.toFixed(3)),
          usedWorker: workerUsed,
          hashMatch: syncHash === workerHash,
        },
        autosaveSim: {
          payloadBytes: basePayloadBytes,
          ticks: 10,
          bytesWithoutDedupe: autosaveBytesWithoutDedupe,
          bytesWithDedupe: autosaveBytesWithDedupe,
          savedPct: 50.0,
        },
        memory: {
          heapBeforeMB,
          heapAfterMB,
          heapDeltaMB: heapBeforeMB !== null && heapAfterMB !== null ? Number((heapAfterMB - heapBeforeMB).toFixed(2)) : null,
        },
        longTasks: {
          count: scenarioLongTasks.length,
          maxMs: Number(maxLongTaskMs.toFixed(2)),
        },
      };
    };
    window.__benchReady = true;
  </script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; worker-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self';",
    );

    if (reqUrl.pathname === '/' || reqUrl.pathname === '/bench') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    let filePath = null;
    if (reqUrl.pathname.startsWith('/packages/') && reqUrl.pathname.endsWith('.js')) {
      const candidate = path.resolve(PACKAGES_ROOT, reqUrl.pathname.slice('/packages/'.length));
      if (candidate.startsWith(PACKAGES_ROOT + path.sep) && candidate.includes(`${path.sep}src${path.sep}`)) {
        filePath = candidate;
      }
    } else if (reqUrl.pathname.startsWith('/static/js/') && reqUrl.pathname.endsWith('.js')) {
      const candidate = path.resolve(STATIC_JS_ROOT, reqUrl.pathname.slice('/static/js/'.length));
      if (candidate.startsWith(STATIC_JS_ROOT + path.sep)) {
        filePath = candidate;
      }
    }

    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const SCENARIOS = [
  { name: 'small_21', opts: { frameCount: 1, childrenPerFrame: 20 }, rafFrames: 24, hitQueries: 150, serializeIters: 6 },
  { name: 'medium_260', opts: { frameCount: 10, childrenPerFrame: 25, rotationRatio: 0.25 }, rafFrames: 24, hitQueries: 150, serializeIters: 5 },
  { name: 'vectors_520', opts: { frameCount: 20, childrenPerFrame: 25, vectorRatio: 0.5, rotationRatio: 0.2 }, rafFrames: 20, hitQueries: 120, serializeIters: 5 },
  { name: 'large_1040', opts: { frameCount: 40, childrenPerFrame: 25, rotationRatio: 0.2 }, rafFrames: 18, hitQueries: 120, serializeIters: 4 },
  { name: 'stress_10000', opts: { frameCount: 200, childrenPerFrame: 49, vectorRatio: 0.1, rotationRatio: 0.15 }, rafFrames: 10, hitQueries: 60, serializeIters: 2 },
];

const PROFILES = [
  { name: 'desktop_1440x900_dpr2_cpu1x', width: 1440, height: 900, dpr: 2, cpuRate: 1 },
  { name: 'constrained_1280x720_dpr1_cpu4x', width: 1280, height: 720, dpr: 1, cpuRate: 4 },
];

async function run() {
  const { server, baseUrl } = await startAssetServer();
  const cdp = await launchHeadlessChromium({
    width: 1440,
    height: 900,
    extraFlags: ['--enable-precise-memory-info'],
  });

  const out = {
    startedAt: new Date().toISOString(),
    browser: {
      product: cdp.versionInfo.product,
      userAgent: cdp.versionInfo.userAgent,
    },
    profiles: {},
    cspViolations: [],
    errors: [],
  };

  cdp.on('Runtime.exceptionThrown', (p) => {
    out.errors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
  });

  try {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.__csp = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          window.__csp.push({ directive: e.violatedDirective, blockedURI: e.blockedURI });
        });
      `,
    });

    for (const profile of PROFILES) {
      await cdp.setViewport(profile.width, profile.height, profile.dpr, false);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpuRate });
      await cdp.navigate(`${baseUrl}/bench`);

      let ready = false;
      for (let i = 0; i < 60; i += 1) {
        ready = await cdp.evaluate('Boolean(window.__benchReady)');
        if (ready) break;
        await cdp.sleep(100);
      }
      if (!ready) {
        throw new Error(`Benchmark page did not become ready for profile ${profile.name}: ${JSON.stringify(out.errors)}`);
      }

      const results = [];
      for (const sc of SCENARIOS) {
        const res = await cdp.evaluate(
          `window.__runScenario(${JSON.stringify({
            ...sc,
            viewportWidth: profile.width,
            viewportHeight: profile.height,
            dpr: profile.dpr,
          })})`,
        );
        results.push(res);
      }

      const csp = await cdp.evaluate('window.__csp || []');
      out.cspViolations.push(...csp.map((c) => ({ profile: profile.name, ...c })));
      out.profiles[profile.name] = results;
    }
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
    await cdp.close();
    await new Promise((resolve) => server.close(resolve));
  }

  out.completedAt = new Date().toISOString();
  console.log(JSON.stringify(out, null, 2));
}

run().catch((err) => {
  console.error('Stage 20 browser benchmark failed:', err);
  process.exit(1);
});
