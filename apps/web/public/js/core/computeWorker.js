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

let cachedWtfModulePromise = null;
function loadWtfEngineModule() {
  if (!cachedWtfModulePromise) {
    cachedWtfModulePromise = import('/packages/editor-core/src/webToFrame/index.js');
  }
  return cachedWtfModulePromise;
}

function normalizeVpForWorker(vp, defaultSourceUrl, isMobile) {
  if (!vp) return null;
  const labelPrefix = isMobile ? 'Mobile' : 'Desktop';
  return {
    viewport: {
      id: isMobile ? 'mobile' : 'desktop',
      label: `${labelPrefix} (${vp.width}×${vp.height})`,
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: vp.deviceScaleFactor || (isMobile ? 2 : 1),
      mobile: Boolean(isMobile),
      captureMode: vp.captureMode || (isMobile ? 'mobile' : 'desktop'),
      scrollX: Number.isFinite(Number(vp.scrollX)) ? Number(vp.scrollX) : 0,
      scrollY: Number.isFinite(Number(vp.scrollY)) ? Number(vp.scrollY) : 0,
      documentWidth: Number.isFinite(Number(vp.documentWidth)) ? Number(vp.documentWidth) : vp.width,
      responsiveMeta: vp.responsiveMeta || null,
    },
    finalUrl: vp.finalUrl || defaultSourceUrl,
    pageTitle: vp.pageTitle || '',
    pageBackgroundColor: vp.pageBackgroundColor || 'rgb(255, 255, 255)',
    rawDocumentHeight: vp.rawDocumentHeight || vp.documentHeight || vp.height,
    documentHeight: vp.documentHeight || vp.height,
    truncatedHeight: Boolean(vp.truncatedHeight),
    domTruncated: Boolean(vp.domTruncated),
    screenshotDataUri: null,
    nodes: vp.nodes || [],
    svgPayloads: vp.svgPayloads || [],
    fontsDetected: vp.fontsDetected || [],
    fontFaces: vp.fontFaces || [],
    fontStylesheetUrls: vp.fontStylesheetUrls || [],
    loadedFontFamilies: vp.loadedFontFamilies || [],
  };
}

function deriveTitleForWorker(pkg) {
  const raw = String(
    pkg?.pageTitle
    || pkg?.viewports?.desktop?.pageTitle
    || pkg?.viewports?.mobile?.pageTitle
    || '',
  ).trim();
  if (raw) return raw.slice(0, 120);
  try {
    return new URL(pkg.sourceUrl).hostname.replace(/^www\./i, '').slice(0, 120) || 'Web Import';
  } catch {
    return 'Web Import';
  }
}

export async function processCapturePackageInWorker(rawPackage, {
  requireIntegrityHash = false,
  wtfModule = null,
} = {}) {
  const mod = wtfModule || await loadWtfEngineModule();
  const {
    DIAGNOSTIC_CATEGORIES,
    validateCapturePackage,
    stageValidatedPackageAssets,
    reconstructWebToFrameDocument,
  } = mod;

  const validation = await validateCapturePackage(rawPackage, { requireIntegrityHash });
  if (!validation.valid || !validation.normalizedPackage) {
    const first = validation.errors?.[0];
    return {
      ok: false,
      error: first?.message || 'Capture package failed validation.',
      code: first?.code || 'INVALID_CAPTURE_PACKAGE',
      errors: (validation.errors || []).slice(0, 20),
      warnings: (validation.warnings || []).slice(0, 20),
    };
  }

  const pkg = validation.normalizedPackage;
  let assetSeq = 0;
  let fontSeq = 0;
  const staged = await stageValidatedPackageAssets({
    normalizedPackage: pkg,
    decodedAssets: validation.decodedAssets,
    decodedFonts: validation.decodedFonts,
    createAssetId: (kind) => (kind === 'font' ? `wtff_${++fontSeq}` : `wtfa_${++assetSeq}`),
  });

  const desktopCapture = normalizeVpForWorker(pkg.viewports.desktop, pkg.sourceUrl, false);
  const mobileCapture = normalizeVpForWorker(pkg.viewports.mobile, pkg.sourceUrl, true);
  const defaultTitle = deriveTitleForWorker(pkg);

  const assetDiagnostics = [
    ...(pkg.diagnostics || []).map((d) => ({
      category: d.category || DIAGNOSTIC_CATEGORIES.UNSUPPORTED,
      code: d.code || 'CAPTURE_NOTE',
      message: d.message,
      group: 'Capture',
    })),
    ...(validation.warnings || []).map((w) => ({
      category: DIAGNOSTIC_CATEGORIES.APPROXIMATED,
      code: w.code,
      message: w.message,
      group: 'Validation',
    })),
    ...(staged.diagnostics || []),
    ...(pkg.iframePlaceholders || []).map((iframe) => ({
      category: DIAGNOSTIC_CATEGORIES.UNSUPPORTED,
      code: 'IFRAME_PLACEHOLDER',
      message: `Embedded iframe (${iframe.src || iframe.title || 'inline frame'}) preserved as a placeholder.`,
      group: 'Embedded Content',
    })),
  ];

  const reconstructed = reconstructWebToFrameDocument({
    title: defaultTitle,
    sourceUrl: pkg.sourceUrl,
    desktopCapture,
    mobileCapture,
    assetIdByUrl: staged.assetIdByUrl,
    assetDiagnostics,
    importedFontFamilies: staged.importedFontFamilies,
    stagedFonts: staged.stagedFonts,
    failedAssetUrls: staged.failedUrls,
    assetStats: {
      sourceMode: 'client-worker',
      assetsImported: staged.stagedAssets.length,
      svgAssetsStaged: staged.stats.svgAssetsStaged,
      svgAssetsDeduplicated: staged.stats.svgAssetsDeduplicated,
      fontsImported: staged.stagedFonts.length,
      integrityVerified: Boolean(validation.integrity?.verified),
      formatCounts: staged.stagedAssets.reduce((acc, a) => {
        acc[a.mimeType] = (acc[a.mimeType] || 0) + 1;
        return acc;
      }, {}),
    },
  });

  return {
    ok: true,
    sourceUrl: pkg.sourceUrl,
    defaultTitle,
    integrity: validation.integrity,
    viewports: {
      desktop: desktopCapture ? {
        width: desktopCapture.viewport.width,
        height: desktopCapture.viewport.height,
        documentHeight: desktopCapture.documentHeight,
        deviceScaleFactor: desktopCapture.viewport.deviceScaleFactor,
        captureMode: desktopCapture.viewport.captureMode,
        responsiveMeta: desktopCapture.viewport.responsiveMeta,
      } : null,
      mobile: mobileCapture ? {
        width: mobileCapture.viewport.width,
        height: mobileCapture.viewport.height,
        documentHeight: mobileCapture.documentHeight,
        deviceScaleFactor: mobileCapture.viewport.deviceScaleFactor,
        captureMode: mobileCapture.viewport.captureMode,
        responsiveMeta: mobileCapture.viewport.responsiveMeta,
      } : null,
    },
    snapshot: reconstructed.serializedSnapshot,
    pagesSummary: reconstructed.pagesSummary,
    totals: {
      ...reconstructed.totals,
      assetCount: staged.stagedAssets.length,
      fontCount: staged.stagedFonts.length,
    },
    diagnostics: reconstructed.diagnostics,
    responsive: reconstructed.responsive,
    assetStats: reconstructed.assetStats,
    assets: staged.stagedAssets.map((a) => ({
      id: a.tempAssetId,
      fileName: a.fileName,
      mimeType: a.mimeType,
      byteSize: a.byteSize,
      width: a.width,
      height: a.height,
      sha256: a.sha256,
      sourceUrl: a.sourceUrl,
      bytes: a.bytes,
    })),
    fonts: staged.stagedFonts.map((f) => ({
      id: f.tempAssetId,
      assetId: f.tempAssetId,
      family: f.family,
      weight: f.weight,
      style: f.style,
      unicodeRange: f.unicodeRange,
      fileName: f.fileName,
      mimeType: f.mimeType,
      byteSize: f.byteSize,
      sha256: f.sha256,
      sourceUrl: f.sourceUrl,
      bytes: f.bytes,
    })),
    missingFonts: reconstructed.missingFonts,
  };
}

async function handleMessage(event) {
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
      case 'PROCESS_CAPTURE_PACKAGE':
        result = await processCapturePackageInWorker(payload?.capturePackage, {
          requireIntegrityHash: Boolean(payload?.requireIntegrityHash),
        });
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
