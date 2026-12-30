import { performance } from 'node:perf_hooks';
import { registerHooks } from 'node:module';
import path from 'node:path';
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

const { NODE_TYPES, createDocumentEngine } = await import('../packages/document-engine/src/index.js');
const { hitTestPage } = await import('../packages/canvas-engine/src/hitTest.js');
const { renderPageTree } = await import('../packages/canvas-engine/src/pageRenderer.js');

const MODE = process.argv[2] || 'baseline';

function createNoopCtx() {
  return {
    save() {},
    restore() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    quadraticCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    roundRect() {},
    fill() {},
    stroke() {},
    clip() {},
    translate() {},
    rotate() {},
    scale() {},
    setTransform() {},
    transform() {},
    setLineDash() {},
    fillText() {},
    measureText(text) {
      return { width: String(text || '').length * 7 };
    },
    drawImage() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
  };
}

function buildScenarioDocument(name, { frameCount = 1, childrenPerFrame = 20, vectorRatio = 0, rotationRatio = 0 } = {}) {
  const engine = createDocumentEngine();
  const doc = engine.createDocument({ id: `doc_bench_${name}`, name: `Bench ${name}` });
  const page = engine.createPage(doc.id, { id: `page_bench_${name}`, name: 'Page 1', setActive: true });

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
      name: `Frame ${f + 1}`,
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
          name: `Vector ${idx + 1}`,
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
          name: `Layer ${idx + 1}`,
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

  return { engine, doc, page, totalNodes, bounds: { maxX: cols * (frameW + gap), maxY: Math.ceil(frameCount / cols) * (frameH + gap) } };
}

function measureMs(fn, iterations = 1) {
  const start = performance.now();
  let last;
  for (let i = 0; i < iterations; i += 1) {
    last = fn(i);
  }
  const totalMs = performance.now() - start;
  return { totalMs, avgMs: totalMs / iterations, last };
}

const scenarios = [
  { name: 'small_21', opts: { frameCount: 1, childrenPerFrame: 20 } },
  { name: 'medium_260', opts: { frameCount: 10, childrenPerFrame: 25, rotationRatio: 0.25 } },
  { name: 'large_1040', opts: { frameCount: 40, childrenPerFrame: 25, rotationRatio: 0.25 } },
  { name: 'vectors_520', opts: { frameCount: 20, childrenPerFrame: 25, vectorRatio: 0.5, rotationRatio: 0.2 } },
];

const results = [];
for (const scenario of scenarios) {
  const built = buildScenarioDocument(scenario.name, scenario.opts);
  const { engine, doc, page, totalNodes } = built;
  const ctx = createNoopCtx();
  const tree = engine.getReadonlyNodeTree(page.id);
  const camera = { x: 0, y: 0, zoom: 1 };
  const viewport = { width: 1440, height: 900, dpr: 2, pixelWidth: 2880, pixelHeight: 1800 };

  // 1. Serialization (old double round-trip vs direct string embed)
  const serLegacy = measureMs(() => {
    const serialized = engine.serializeDocument(doc.id);
    const snapshot = JSON.parse(serialized);
    return JSON.stringify({ expectedRevision: 1, snapshot }).length;
  }, 5);

  const serDirect = measureMs(() => {
    const serialized = engine.serializeDocument(doc.id);
    return `{"expectedRevision":1,"snapshot":${serialized}}`.length;
  }, 5);

  // 2. Hit testing (100 probes across canvas including empty space and dense areas)
  const hitRes = measureMs((i) => {
    const px = (i * 113) % Math.max(400, built.bounds.maxX);
    const py = (i * 97) % Math.max(300, built.bounds.maxY);
    return hitTestPage(engine, page.id, { x: px, y: py }, { branches: tree });
  }, 100);

  // 3. Canvas render pass (viewport-culled Canvas 2D)
  const renderRes = measureMs(() => renderPageTree(ctx, {
    page,
    tree,
    documentEngine: engine,
    camera,
    viewport,
    showFrameLabels: true,
  }), 10);

  // 4. Optional spatial index benchmark (available in optimized run)
  let spatialStats = null;
  if (MODE === 'optimized') {
    try {
      const { buildSpatialIndex, querySpatialIndexPoint } = await import('../packages/canvas-engine/src/spatialIndex.js');
      const flat = engine.getReadonlyFlatNodeTree(page.id).map((entry) => entry.node);
      const buildRes = measureMs(() => buildSpatialIndex(flat, { cellSize: 256 }), 5);
      const index = buildRes.last;
      const queryRes = measureMs((i) => {
        const px = (i * 113) % Math.max(400, built.bounds.maxX);
        const py = (i * 97) % Math.max(300, built.bounds.maxY);
        return querySpatialIndexPoint(index, { x: px, y: py }).length;
      }, 100);
      spatialStats = {
        buildAvgMs: Number(buildRes.avgMs.toFixed(3)),
        queryAvgMs: Number(queryRes.avgMs.toFixed(4)),
        cellCount: index.cells.size,
      };
    } catch {
      spatialStats = null;
    }
  }

  results.push({
    scenario: scenario.name,
    nodes: totalNodes,
    payloadBytes: serDirect.last,
    serializeDoubleTripMs: Number(serLegacy.avgMs.toFixed(3)),
    serializeDirectEmbedMs: Number(serDirect.avgMs.toFixed(3)),
    hitTestAvgMs: Number(hitRes.avgMs.toFixed(4)),
    renderAvgMs: Number(renderRes.avgMs.toFixed(3)),
    renderedNodes: renderRes.last?.renderedNodes ?? 0,
    ...(spatialStats ? { spatialIndex: spatialStats } : {}),
  });
}

console.log(JSON.stringify({
  mode: MODE,
  nodeVersion: process.version,
  heapUsedMb: Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2)),
  results,
}, null, 2));
