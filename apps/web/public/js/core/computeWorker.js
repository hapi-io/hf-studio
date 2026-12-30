/**
 * Dedicated HF Frame background compute worker (zero DOM access).
 * Handles CPU-bound non-security tasks off the main thread:
 * - Fast dual-32-bit FNV-1a document fingerprinting for autosave deduplication
 * - Spatial grid bucket indexing for large node sets
 * - Serialized snapshot structural validation & counts
 */

const cancelledIds = new Set();

export function computeDualFnvHashSync(input) {
  const str = typeof input === 'string' ? input : String(input ?? '');
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x01000193 >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (code + (i & 0xff)) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${str.length.toString(36)}:${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function validateSerializedSnapshotSync(rawJson) {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { valid: false, error: 'Empty snapshot payload.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { valid: false, error: 'Invalid JSON snapshot.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'Snapshot root must be an object.' };
  }
  const pageCount = Array.isArray(parsed.pages) ? parsed.pages.length : 0;
  let nodeCount = Array.isArray(parsed.nodes) ? parsed.nodes.length : 0;
  if (Array.isArray(parsed.pages)) {
    for (let i = 0; i < parsed.pages.length; i += 1) {
      const p = parsed.pages[i];
      if (Array.isArray(p?.nodes)) {
        nodeCount += p.nodes.length;
      }
    }
  }
  return {
    valid: true,
    pageCount,
    nodeCount,
    byteLength: rawJson.length,
    fingerprint: computeDualFnvHashSync(rawJson),
  };
}

export function computeSpatialGridSync(items, cellSize = 256) {
  const safeCell = Math.max(32, Number(cellSize) || 256);
  const buckets = {};
  if (!Array.isArray(items)) return { cellSize: safeCell, buckets, count: 0 };

  let count = 0;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item || typeof item.id !== 'string') continue;
    const minX = Number(item.minX ?? 0);
    const minY = Number(item.minY ?? 0);
    const maxX = Number(item.maxX ?? minX);
    const maxY = Number(item.maxY ?? minY);
    const minCx = Math.floor(minX / safeCell);
    const maxCx = Math.floor(maxX / safeCell);
    const minCy = Math.floor(minY / safeCell);
    const maxCy = Math.floor(maxY / safeCell);

    if ((maxCx - minCx) * (maxCy - minCy) > 1024) {
      if (!buckets.__global__) buckets.__global__ = [];
      buckets.__global__.push(item.id);
      count += 1;
      continue;
    }

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const key = `${cx}:${cy}`;
        if (!buckets[key]) buckets[key] = [];
        buckets[key].push(item.id);
      }
    }
    count += 1;
  }

  return { cellSize: safeCell, buckets, count };
}

function handleMessage(event) {
  const msg = event?.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'CANCEL' && msg.requestId !== undefined) {
    cancelledIds.add(msg.requestId);
    return;
  }

  const { requestId, type, payload } = msg;
  if (requestId === undefined || cancelledIds.has(requestId)) {
    cancelledIds.delete(requestId);
    return;
  }

  try {
    let result;
    switch (type) {
      case 'FINGERPRINT_DOCUMENT':
        result = { hash: computeDualFnvHashSync(payload?.text ?? '') };
        break;
      case 'VALIDATE_SERIALIZED_SNAPSHOT':
        result = validateSerializedSnapshotSync(payload?.text ?? '');
        break;
      case 'COMPUTE_SPATIAL_BOUNDS':
        result = computeSpatialGridSync(payload?.items, payload?.cellSize);
        break;
      default:
        globalThis.postMessage({
          requestId,
          ok: false,
          error: `Unsupported worker task: ${String(type)}`,
        });
        return;
    }

    if (cancelledIds.has(requestId)) {
      cancelledIds.delete(requestId);
      return;
    }

    globalThis.postMessage({ requestId, ok: true, result });
  } catch (err) {
    cancelledIds.delete(requestId);
    globalThis.postMessage({
      requestId,
      ok: false,
      error: err instanceof Error ? err.message : 'Worker computation failed.',
    });
  }
}

if (typeof globalThis.postMessage === 'function' && typeof globalThis.document === 'undefined' && typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('message', handleMessage);
}
