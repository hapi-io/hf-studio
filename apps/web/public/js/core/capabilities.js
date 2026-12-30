/**
 * Feature-based browser capability detection (zero user-agent sniffing).
 * Used to gracefully enable optional accelerators (Web Workers, IndexedDB recovery cache)
 * while maintaining full Canvas 2D compatibility across low-RAM and older browsers.
 */
export function detectClientCapabilities(env = globalThis) {
  const nav = env?.navigator || null;
  const win = env?.window || env || null;

  const hasWorker = typeof env?.Worker === 'function';
  const hasOffscreenCanvas = typeof env?.OffscreenCanvas === 'function';
  const hasIndexedDB = Boolean(env?.indexedDB);
  const hasWebAssembly = typeof env?.WebAssembly === 'object' && typeof env?.WebAssembly?.compile === 'function';
  const hasWebGPU = Boolean(nav && 'gpu' in nav);

  let hasWebGL2 = false;
  try {
    hasWebGL2 = typeof env?.WebGL2RenderingContext === 'function';
  } catch {
    hasWebGL2 = false;
  }

  const devicePixelRatio = (() => {
    const dpr = Number(win?.devicePixelRatio ?? 1);
    return Number.isFinite(dpr) && dpr > 0 ? Math.min(3, dpr) : 1;
  })();

  const hardwareConcurrency = (() => {
    const cores = Number(nav?.hardwareConcurrency ?? 0);
    return Number.isFinite(cores) && cores > 0 ? Math.floor(cores) : 2;
  })();

  const deviceMemoryGb = (() => {
    const mem = Number(nav?.deviceMemory ?? 0);
    return Number.isFinite(mem) && mem > 0 ? mem : null;
  })();

  let prefersReducedMotion = false;
  try {
    if (typeof win?.matchMedia === 'function') {
      prefersReducedMotion = Boolean(win.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
    }
  } catch {
    prefersReducedMotion = false;
  }

  const isConstrainedDevice = (deviceMemoryGb !== null && deviceMemoryGb <= 4) || hardwareConcurrency <= 2;

  return Object.freeze({
    hasWorker,
    hasOffscreenCanvas,
    hasIndexedDB,
    hasWebAssembly,
    hasWebGL2,
    hasWebGPU,
    devicePixelRatio,
    hardwareConcurrency,
    deviceMemoryGb,
    prefersReducedMotion,
    isConstrainedDevice,
    recommendedDprCap: isConstrainedDevice ? Math.min(2, devicePixelRatio) : Math.min(3, devicePixelRatio),
    useWorkerOffload: hasWorker && hardwareConcurrency >= 2,
  });
}
