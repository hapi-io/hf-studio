import { detectClientCapabilities } from './capabilities.js';

const DEFAULT_WORKER_URL = '/static/js/core/computeWorker.js';
const DEFAULT_TASK_TIMEOUT_MS = 5000;
const WORKER_OFFLOAD_MIN_CHARS = 80_000;

function computeDualFnvHashFallback(input) {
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

function validateSnapshotFallback(rawJson) {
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
      if (Array.isArray(parsed.pages[i]?.nodes)) {
        nodeCount += parsed.pages[i].nodes.length;
      }
    }
  }
  return {
    valid: true,
    pageCount,
    nodeCount,
    byteLength: rawJson.length,
    fingerprint: computeDualFnvHashFallback(rawJson),
  };
}

/**
 * Reusable single-worker client with request cancellation, timeout protection,
 * explicit cleanup (`destroy()`), and automatic synchronous fallback.
 */
export function createComputeWorkerClient({
  workerUrl = DEFAULT_WORKER_URL,
  workerFactory = null,
  timeoutMs = DEFAULT_TASK_TIMEOUT_MS,
  capabilities = detectClientCapabilities(),
} = {}) {
  let worker = null;
  let workerFailed = false;
  let destroyed = false;
  let nextRequestId = 1;
  const pending = new Map();

  function ensureWorker() {
    if (destroyed || workerFailed) return null;
    if (worker) return worker;
    if (!workerFactory && !capabilities.useWorkerOffload) return null;

    try {
      worker = typeof workerFactory === 'function'
        ? workerFactory(workerUrl)
        : new Worker(workerUrl, { type: 'module' });

      if (typeof worker.addEventListener === 'function') {
        worker.addEventListener('message', handleWorkerMessage);
        worker.addEventListener('error', handleWorkerError);
      } else {
        worker.onmessage = handleWorkerMessage;
        worker.onerror = handleWorkerError;
      }
      return worker;
    } catch {
      workerFailed = true;
      worker = null;
      return null;
    }
  }

  function clearPendingEntry(requestId) {
    const entry = pending.get(requestId);
    if (!entry) return null;
    pending.delete(requestId);
    if (entry.timer) clearTimeout(entry.timer);
    return entry;
  }

  function handleWorkerMessage(event) {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    const entry = clearPendingEntry(msg.requestId);
    if (!entry) return;
    if (msg.ok) {
      entry.resolve(msg.result);
    } else {
      entry.reject(new Error(msg.error || 'Worker task failed.'));
    }
  }

  function handleWorkerError(err) {
    workerFailed = true;
    const oldWorker = worker;
    worker = null;
    if (oldWorker && typeof oldWorker.terminate === 'function') {
      try {
        oldWorker.terminate();
      } catch {
        // ignore termination errors
      }
    }
    const entries = Array.from(pending.values());
    pending.clear();
    for (const entry of entries) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(err instanceof Error ? err : new Error('Worker encountered an error.'));
    }
  }

  function runTask(type, payload, fallbackFn) {
    if (destroyed) {
      return Promise.resolve(fallbackFn());
    }
    const activeWorker = ensureWorker();
    if (!activeWorker) {
      return Promise.resolve(fallbackFn());
    }

    const requestId = nextRequestId;
    nextRequestId += 1;

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const entry = clearPendingEntry(requestId);
        if (!entry) return;
        try {
          activeWorker.postMessage({ type: 'CANCEL', requestId });
        } catch {
          // ignore
        }
        resolve(fallbackFn());
      }, timeoutMs);

      pending.set(requestId, {
        timer,
        resolve,
        reject: () => resolve(fallbackFn()),
      });

      try {
        activeWorker.postMessage({ requestId, type, payload });
      } catch {
        clearPendingEntry(requestId);
        resolve(fallbackFn());
      }
    });
  }

  function cancelPending(requestId) {
    const entry = clearPendingEntry(requestId);
    if (!entry) return false;
    if (worker) {
      try {
        worker.postMessage({ type: 'CANCEL', requestId });
      } catch {
        // ignore
      }
    }
    return true;
  }

  function fingerprintDocument(serializedText) {
    const text = typeof serializedText === 'string' ? serializedText : String(serializedText ?? '');
    // Avoid worker message clone overhead on small payloads; offload large documents
    if (text.length < WORKER_OFFLOAD_MIN_CHARS) {
      return Promise.resolve(computeDualFnvHashFallback(text));
    }
    return runTask(
      'FINGERPRINT_DOCUMENT',
      { text },
      () => ({ hash: computeDualFnvHashFallback(text) }),
    ).then((res) => res?.hash || computeDualFnvHashFallback(text));
  }

  function validateSerializedSnapshot(serializedText) {
    const text = typeof serializedText === 'string' ? serializedText : String(serializedText ?? '');
    if (text.length < WORKER_OFFLOAD_MIN_CHARS) {
      return Promise.resolve(validateSnapshotFallback(text));
    }
    return runTask(
      'VALIDATE_SERIALIZED_SNAPSHOT',
      { text },
      () => validateSnapshotFallback(text),
    );
  }

  function computeSpatialGrid(items, cellSize = 256) {
    return runTask(
      'COMPUTE_SPATIAL_BOUNDS',
      { items, cellSize },
      () => {
        const buckets = {};
        const safeCell = Math.max(32, Number(cellSize) || 256);
        let count = 0;
        for (const item of items || []) {
          if (!item || typeof item.id !== 'string') continue;
          const minCx = Math.floor(Number(item.minX ?? 0) / safeCell);
          const maxCx = Math.floor(Number(item.maxX ?? 0) / safeCell);
          const minCy = Math.floor(Number(item.minY ?? 0) / safeCell);
          const maxCy = Math.floor(Number(item.maxY ?? 0) / safeCell);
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
      },
    );
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (const entry of pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.resolve(null);
    }
    pending.clear();
    if (worker) {
      if (typeof worker.removeEventListener === 'function') {
        worker.removeEventListener('message', handleWorkerMessage);
        worker.removeEventListener('error', handleWorkerError);
      }
      if (typeof worker.terminate === 'function') {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
      }
      worker = null;
    }
  }

  return {
    fingerprintDocument,
    validateSerializedSnapshot,
    computeSpatialGrid,
    cancelPending,
    destroy,
    isDestroyed: () => destroyed,
    hasActiveWorker: () => Boolean(worker),
    getPendingCount: () => pending.size,
  };
}
