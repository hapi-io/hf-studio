import { computeNodeVisualBounds } from './nodeRenderer.js';

const DEFAULT_CELL_SIZE = 256;

function cellKey(cx, cy) {
  return `${cx}:${cy}`;
}

/**
 * Build a uniform-grid spatial index for fast broad-phase point & viewport queries.
 * Preserves original node order index so callers can preserve DEC-010 stacking order.
 * @param {Array<Record<string, any>>} nodes
 * @param {{ cellSize?: number, includeHidden?: boolean }} [options]
 */
export function buildSpatialIndex(nodes, options = {}) {
  const cellSize = Math.max(32, Number(options.cellSize) || DEFAULT_CELL_SIZE);
  const includeHidden = Boolean(options.includeHidden);
  const cells = new Map();
  const entries = [];

  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { cellSize, cells, entries };
  }

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (!node || (!includeHidden && node.visible === false)) continue;
    const bounds = computeNodeVisualBounds(node);
    if (!bounds) continue;

    const entry = { node, bounds, order: i };
    entries.push(entry);

    const minCx = Math.floor(bounds.minX / cellSize);
    const maxCx = Math.floor(bounds.maxX / cellSize);
    const minCy = Math.floor(bounds.minY / cellSize);
    const maxCy = Math.floor(bounds.maxY / cellSize);

    // Guard against degenerate extreme coordinates creating excessive bucket fanout
    if ((maxCx - minCx) * (maxCy - minCy) > 1024) {
      let fallback = cells.get('__global__');
      if (!fallback) {
        fallback = [];
        cells.set('__global__', fallback);
      }
      fallback.push(entry);
      continue;
    }

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const key = cellKey(cx, cy);
        let bucket = cells.get(key);
        if (!bucket) {
          bucket = [];
          cells.set(key, bucket);
        }
        bucket.push(entry);
      }
    }
  }

  return { cellSize, cells, entries };
}

/**
 * Query candidate entries intersecting a document-space point.
 * Returns candidates sorted by original order ascending (DEC-010 front-to-back).
 */
export function querySpatialIndexPoint(index, point, padding = 0) {
  if (!index?.cells || !point) return [];
  const px = Number(point.x ?? 0);
  const py = Number(point.y ?? 0);
  const pad = Math.max(0, Number(padding) || 0);

  const minX = px - pad;
  const maxX = px + pad;
  const minY = py - pad;
  const maxY = py + pad;

  const minCx = Math.floor(minX / index.cellSize);
  const maxCx = Math.floor(maxX / index.cellSize);
  const minCy = Math.floor(minY / index.cellSize);
  const maxCy = Math.floor(maxY / index.cellSize);

  const seen = new Set();
  const hits = [];

  const scanBucket = (bucket) => {
    if (!bucket) return;
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i];
      if (seen.has(entry.order)) continue;
      const b = entry.bounds;
      if (b.maxX >= minX && b.minX <= maxX && b.maxY >= minY && b.minY <= maxY) {
        seen.add(entry.order);
        hits.push(entry);
      }
    }
  };

  scanBucket(index.cells.get('__global__'));
  for (let cy = minCy; cy <= maxCy; cy += 1) {
    for (let cx = minCx; cx <= maxCx; cx += 1) {
      scanBucket(index.cells.get(cellKey(cx, cy)));
    }
  }

  hits.sort((a, b) => a.order - b.order);
  return hits;
}

/**
 * Query candidate entries intersecting a document-space rectangle `{ minX, minY, maxX, maxY }`.
 */
export function querySpatialIndexBounds(index, rect) {
  if (!index?.cells || !rect) return [];
  const minCx = Math.floor(rect.minX / index.cellSize);
  const maxCx = Math.floor(rect.maxX / index.cellSize);
  const minCy = Math.floor(rect.minY / index.cellSize);
  const maxCy = Math.floor(rect.maxY / index.cellSize);

  if ((maxCx - minCx) * (maxCy - minCy) > 1024) {
    return index.entries.filter((entry) => {
      const b = entry.bounds;
      return b.maxX >= rect.minX && b.minX <= rect.maxX && b.maxY >= rect.minY && b.minY <= rect.maxY;
    });
  }

  const seen = new Set();
  const hits = [];

  const scanBucket = (bucket) => {
    if (!bucket) return;
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i];
      if (seen.has(entry.order)) continue;
      const b = entry.bounds;
      if (b.maxX >= rect.minX && b.minX <= rect.maxX && b.maxY >= rect.minY && b.minY <= rect.maxY) {
        seen.add(entry.order);
        hits.push(entry);
      }
    }
  };

  scanBucket(index.cells.get('__global__'));
  for (let cy = minCy; cy <= maxCy; cy += 1) {
    for (let cx = minCx; cx <= maxCx; cx += 1) {
      scanBucket(index.cells.get(cellKey(cx, cy)));
    }
  }

  hits.sort((a, b) => a.order - b.order);
  return hits;
}
