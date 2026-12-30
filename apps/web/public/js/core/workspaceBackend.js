import { renderPageTree } from '/packages/canvas-engine/src/index.js';
import {
  DEFAULT_EXPORT_BACKGROUND,
  EXPORT_FORMATS,
  buildHandoffBundle,
  buildPdfFromJpegBytes,
  generateSvgForExport,
  getExportFormatMeta,
  packageHandoffBundleAsZip,
  placeWebToFrameNodes,
  resolveExportOutputDimensions,
  sanitizeExportFileName,
} from '/packages/editor-core/src/index.js';
import { awaitPendingCustomFonts, loadCustomFonts } from './fontLoader.js';

const BUILT_IN_FONT_FAMILIES = [
  'Inter',
  'DM Sans',
  'Plus Jakarta Sans',
  'JetBrains Mono',
  'Arial',
  'Helvetica',
  'Georgia',
  'Times New Roman',
  'Courier New',
  'sans-serif',
  'serif',
  'monospace',
];

const MAX_SESSION_ASSET_BYTES = 2 * 1024 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return new Uint8Array(0);
}

function generateSessionEntityId(prefix = 'sess') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function decodeBase64Bytes(rawBase64) {
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    return new Uint8Array(0);
  }
  let b64 = rawBase64.trim();
  const dataMatch = /^data:[^;]+;base64,([\s\S]+)$/i.exec(b64);
  if (dataMatch) b64 = dataMatch[1].trim();
  const compact = b64.replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0 || !BASE64_RE.test(compact)) {
    return new Uint8Array(0);
  }
  if (typeof Buffer === 'function') {
    return new Uint8Array(Buffer.from(compact, 'base64'));
  }
  const bin = atob(compact);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function collectUsedFontFamilies(snapshot) {
  const used = new Set();
  const nodes = [];
  if (Array.isArray(snapshot?.nodes)) {
    nodes.push(...snapshot.nodes);
  }
  for (const page of snapshot?.pages || []) {
    if (Array.isArray(page?.nodes)) {
      nodes.push(...page.nodes);
    }
  }
  for (const node of nodes) {
    if (!node || node.type !== 'TEXT' || !node.text) continue;
    if (typeof node.text.fontFamily === 'string' && node.text.fontFamily.trim()) {
      used.add(node.text.fontFamily.trim().toLowerCase());
    }
    if (Array.isArray(node.text.runs)) {
      for (const run of node.text.runs) {
        if (run && typeof run.fontFamily === 'string' && run.fontFamily.trim()) {
          used.add(run.fontFamily.trim().toLowerCase());
        }
      }
    }
  }
  return used;
}

function readProjectMetaDom() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
  const el = document.getElementById('hf-frame-project-meta');
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent);
  } catch {
    return null;
  }
}

function writeProjectMetaDom(patch) {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return null;
  const el = document.getElementById('hf-frame-project-meta');
  if (!el) return null;
  let current = {};
  try {
    current = el.textContent ? JSON.parse(el.textContent) : {};
  } catch {
    current = {};
  }
  const next = { ...current, ...patch };
  el.textContent = JSON.stringify(next);
  return next;
}

function readCsrfToken() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return '';
  return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
}

function canvasToBlobPromise(canvas, mimeType, quality) {
  return new Promise((resolve, reject) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      try {
        const dataUrl = canvas.toDataURL(mimeType, quality);
        const bytes = decodeBase64Bytes(dataUrl);
        resolve(new Blob([bytes], { type: mimeType }));
      } catch (err) {
        reject(err);
      }
      return;
    }
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to encode raster export image.'));
      }
    }, mimeType, quality);
  });
}

function collectExportRenderTree(engine, target) {
  const page = target.pageId ? engine.getPage(target.pageId) : null;
  const fullTree = target.pageId ? engine.getNodeTree(target.pageId) : [];
  if (target.kind === 'page' || target.nodeIds.length === 0) {
    return { page, renderTree: fullTree };
  }
  const idSet = new Set(target.nodeIds);
  const matched = [];
  const walk = (branches) => {
    for (const b of branches) {
      if (idSet.has(b?.node?.id)) {
        matched.push(b);
        continue;
      }
      walk(b.children || []);
    }
  };
  walk(fullTree);
  return { page, renderTree: matched };
}

export function createWorkspaceBackend({ state, bus } = {}) {
  const initialMeta = readProjectMetaDom() || {};
  const demoMode = Boolean(initialMeta.storageMode === 'demo' || initialMeta.isDemo === true);

  // Strict in-memory only asset cache for the active browser tab session (ZERO IndexedDB/localStorage/SQLite).
  const sessionAssets = new Map();
  const objectUrlCache = new Map();

  function isDemoMode() {
    return demoMode;
  }

  function getMeta() {
    const meta = readProjectMetaDom() || {};
    const projectKey = (typeof meta.id === 'string' && meta.id.trim())
      ? meta.id.trim()
      : (typeof meta.slug === 'string' && meta.slug.trim() ? meta.slug.trim() : '');
    return { ...meta, projectKey };
  }

  function revokeCachedAssetUrls(assetId = null) {
    if (assetId) {
      const url = objectUrlCache.get(assetId);
      if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
      objectUrlCache.delete(assetId);
      return;
    }
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const url of objectUrlCache.values()) {
        URL.revokeObjectURL(url);
      }
    }
    objectUrlCache.clear();
  }

  async function getAssetBytes(assetId) {
    if (!demoMode || !assetId) return null;
    const rec = sessionAssets.get(String(assetId).trim());
    return rec?.bytes ? toUint8Array(rec.bytes) : null;
  }

  async function getAssetObjectUrl(assetId) {
    if (!demoMode || !assetId) return null;
    const cleanId = String(assetId).trim();
    if (objectUrlCache.has(cleanId)) {
      return objectUrlCache.get(cleanId);
    }
    const rec = sessionAssets.get(cleanId);
    if (!rec?.bytes || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') {
      return null;
    }
    const blob = new Blob([toUint8Array(rec.bytes)], { type: rec.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    objectUrlCache.set(cleanId, url);
    return url;
  }

  async function loadCurrentDocumentFonts() {
    const docMeta = state?.engine?.getDocument?.(state?.documentId)?.metadata;
    const customFonts = Array.isArray(docMeta?.customFonts) ? docMeta.customFonts : [];
    if (customFonts.length === 0) return { loaded: 0, failed: 0 };

    return loadCustomFonts(customFonts, {
      baseUrl: '/api/assets',
      assetBytesLoader: demoMode ? (assetId) => getAssetBytes(assetId) : null,
      onLoad: () => {
        state?.canvasEngine?.requestRender?.();
        bus?.emit?.('fonts:loaded', { families: customFonts.map((f) => f.family) });
      },
    });
  }

  async function hydrateDemoWorkspace() {
    if (!demoMode) return null;
    revokeCachedAssetUrls();
    sessionAssets.clear();
    if (state) {
      state.activeProjectKey = getMeta().projectKey || state.documentId || 'demo-sandbox';
      state.projectAssets = [];
    }
    await loadCurrentDocumentFonts();
    return null;
  }

  async function saveDocument(snapshot, { expectedRevision = null, keepalive = false } = {}) {
    if (demoMode) {
      return {
        ok: false,
        status: 403,
        code: 'DEMO_PERSISTENCE_DISABLED',
        error: 'Saving documents is disabled in Demo mode.',
      };
    }

    const meta = getMeta();
    const saveEndpoint = (typeof meta.saveEndpoint === 'string' && meta.saveEndpoint.startsWith('/api/'))
      ? meta.saveEndpoint
      : `/api/projects/${encodeURIComponent(meta.projectKey)}/document`;

    const response = await fetch(saveEndpoint, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': readCsrfToken(),
      },
      body: JSON.stringify({
        expectedRevision,
        snapshot,
      }),
      keepalive,
    });
    const payload = await response.json().catch(() => ({}));
    return {
      ok: response.ok,
      status: response.status,
      ...payload,
    };
  }

  async function renameDocument(nextTitle) {
    const meta = getMeta();
    if (demoMode) {
      const clean = String(nextTitle || '').trim().replace(/\s+/g, ' ').slice(0, 120);
      if (!clean) {
        return { ok: false, status: 400, code: 'VALIDATION_ERROR', error: 'Document name cannot be empty.' };
      }
      writeProjectMetaDom({ title: clean });
      return { ok: true, title: clean, sessionOnly: true };
    }

    const response = await fetch(`/api/projects/${encodeURIComponent(meta.projectKey)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': readCsrfToken(),
      },
      body: JSON.stringify({ title: nextTitle }),
    });
    const payload = await response.json().catch(() => ({}));
    const serverTitle = (
      typeof payload?.project?.title === 'string' && payload.project.title.trim()
        ? payload.project.title.trim()
        : (typeof payload?.title === 'string' && payload.title.trim() ? payload.title.trim() : nextTitle)
    );
    return {
      ok: response.ok,
      status: response.status,
      title: serverTitle,
      error: payload?.error,
      code: payload?.code,
    };
  }

  async function listFonts() {
    const meta = getMeta();
    if (demoMode) {
      const liveSnapshot = state?.engine && state?.documentId
        ? JSON.parse(state.engine.serializeDocument(state.documentId))
        : null;
      const usedFamilies = collectUsedFontFamilies(liveSnapshot);
      const rawCustom = Array.isArray(liveSnapshot?.document?.metadata?.customFonts)
        ? liveSnapshot.document.metadata.customFonts
        : [];
      const custom = rawCustom
        .filter((f) => f && typeof f.family === 'string' && f.family.trim())
        .map((f) => ({
          assetId: f.assetId || null,
          family: f.family.trim(),
          format: f.format || 'FONT',
          mimeType: f.mimeType || 'font/woff2',
          weight: String(f.weight || '400'),
          style: f.style === 'italic' ? 'italic' : 'normal',
          unicodeRange: typeof f.unicodeRange === 'string' ? f.unicodeRange : '',
          fileName: f.fileName || '',
          byteSize: Number(f.byteSize || 0),
          source: 'custom',
          origin: f.origin || 'document',
          usedInDocument: usedFamilies.has(f.family.trim().toLowerCase()),
          url: null,
          storageMode: 'demo',
        }));

      const builtIn = BUILT_IN_FONT_FAMILIES.map((family) => ({
        family,
        format: 'SYSTEM',
        mimeType: null,
        weight: '100 900',
        style: 'normal / italic',
        source: 'built-in',
        origin: 'system',
        usedInDocument: usedFamilies.has(family.toLowerCase()),
        assetId: null,
        url: null,
      }));
      return { ok: true, builtIn, custom };
    }

    const res = await fetch(`/api/projects/${encodeURIComponent(meta.projectKey)}/fonts`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, ...data };
  }

  async function uploadFont({ fileName, family, weight, style, mimeType, dataBase64 } = {}) {
    if (demoMode) {
      return {
        ok: false,
        status: 403,
        code: 'DEMO_PERSISTENCE_DISABLED',
        error: 'Custom font import is disabled in Demo mode. Sign in to upload persistent fonts.',
      };
    }

    const meta = getMeta();
    const res = await fetch(`/api/projects/${encodeURIComponent(meta.projectKey)}/fonts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRF-Token': readCsrfToken(),
      },
      body: JSON.stringify({
        fileName,
        family,
        weight,
        style,
        mimeType: mimeType || '',
        dataBase64,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, ...data };
  }

  async function removeFont(assetId) {
    if (demoMode) {
      return {
        ok: false,
        status: 403,
        code: 'DEMO_PERSISTENCE_DISABLED',
        error: 'Removing custom fonts is disabled in Demo mode.',
      };
    }

    const meta = getMeta();
    const res = await fetch(
      `/api/projects/${encodeURIComponent(meta.projectKey)}/fonts/${encodeURIComponent(assetId)}`,
      {
        method: 'DELETE',
        headers: {
          Accept: 'application/json',
          'X-CSRF-Token': readCsrfToken(),
        },
      },
    );
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, ...data };
  }

  async function uploadImageAsset({ fileName, mimeType, bytes, dataBase64, width = null, height = null } = {}) {
    const meta = getMeta();
    if (demoMode) {
      const rawBytes = bytes ? toUint8Array(bytes) : decodeBase64Bytes(dataBase64);
      if (rawBytes.length === 0 || rawBytes.length > MAX_SESSION_ASSET_BYTES) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_ASSET',
          error: 'Image asset must be non-empty and under 2 MB.',
        };
      }
      const assetId = generateSessionEntityId('sess_img');
      const assetRecord = {
        id: assetId,
        documentId: state?.documentId || meta.projectKey || 'demo-sandbox',
        kind: 'image',
        fileName: String(fileName || 'image.png').slice(0, 140),
        mimeType: mimeType || 'image/png',
        byteSize: rawBytes.byteLength,
        width: Number.isFinite(Number(width)) ? Number(width) : null,
        height: Number.isFinite(Number(height)) ? Number(height) : null,
        bytes: rawBytes,
        createdAt: Date.now(),
      };
      sessionAssets.set(assetId, assetRecord);
      return {
        ok: true,
        sessionOnly: true,
        asset: {
          id: assetRecord.id,
          documentId: assetRecord.documentId,
          fileName: assetRecord.fileName,
          mimeType: assetRecord.mimeType,
          byteSize: assetRecord.byteSize,
          width: assetRecord.width,
          height: assetRecord.height,
          createdAt: assetRecord.createdAt,
        },
      };
    }

    const res = await fetch(`/api/projects/${encodeURIComponent(meta.projectKey)}/assets`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': readCsrfToken(),
      },
      body: JSON.stringify({
        fileName,
        mimeType,
        dataBase64,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, ...data };
  }

  async function listImageAssets() {
    const meta = getMeta();
    if (demoMode) {
      const out = [];
      for (const a of sessionAssets.values()) {
        if (a.kind !== 'image') continue;
        const objectUrl = await getAssetObjectUrl(a.id);
        out.push({
          id: a.id,
          documentId: a.documentId,
          fileName: a.fileName,
          mimeType: a.mimeType,
          byteSize: a.byteSize,
          width: a.width,
          height: a.height,
          url: objectUrl,
          createdAt: a.createdAt,
        });
      }
      return out;
    }

    if (!meta?.id || meta?.isSharedEditor) return [];
    const res = await fetch(`/api/projects/${encodeURIComponent(meta.id)}/assets`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data.assets) ? data.assets : [];
  }

  async function saveThumbnail(payload) {
    if (demoMode) {
      return {
        ok: false,
        status: 403,
        code: 'DEMO_PERSISTENCE_DISABLED',
        error: 'Thumbnail persistence is disabled in Demo mode.',
      };
    }
    const meta = getMeta();
    const response = await fetch(`/api/projects/${encodeURIComponent(meta.projectKey)}/thumbnail`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': readCsrfToken(),
      },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    return {
      ok: response.ok,
      status: response.status,
      ...body,
    };
  }

  async function exportTargetClientSide(engine, target, setting, { imageProvider = null } = {}) {
    await awaitPendingCustomFonts(2500);
    const meta = getExportFormatMeta(setting.format);
    if (!meta) throw new Error('Unsupported export format.');

    const fileName = sanitizeExportFileName(target.name || getMeta()?.title || 'Export', {
      suffix: setting.suffix,
      extension: meta.extension,
    });

    if (setting.format === EXPORT_FORMATS.SVG) {
      const svgString = generateSvgForExport(engine, target, setting);
      return {
        blob: new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' }),
        fileName,
        mimeType: 'image/svg+xml',
      };
    }

    const baseDims = resolveExportOutputDimensions(target.bounds, setting);
    const canvas = document.createElement('canvas');
    canvas.width = baseDims.width;
    canvas.height = baseDims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable for export.');

    const wantsBg = !setting.transparent || !meta.supportsTransparency;
    if (wantsBg) {
      ctx.fillStyle = setting.backgroundColor || DEFAULT_EXPORT_BACKGROUND;
      ctx.fillRect(0, 0, baseDims.width, baseDims.height);
    } else {
      ctx.clearRect(0, 0, baseDims.width, baseDims.height);
    }

    const bw = Math.max(1, target.bounds.width);
    const bh = Math.max(1, target.bounds.height);
    const uniformScale = Math.min(baseDims.width / bw, baseDims.height / bh);
    const drawW = bw * uniformScale;
    const drawH = bh * uniformScale;
    const padX = (baseDims.width - drawW) / 2;
    const padY = (baseDims.height - drawH) / 2;
    const { page, renderTree } = collectExportRenderTree(engine, target);

    renderPageTree(ctx, {
      page,
      tree: renderTree,
      documentEngine: engine,
      camera: {
        x: target.bounds.x - padX / uniformScale,
        y: target.bounds.y - padY / uniformScale,
        zoom: uniformScale,
      },
      viewport: {
        width: baseDims.width,
        height: baseDims.height,
        dpr: 1,
      },
      showFrameLabels: false,
      imageProvider,
    });

    if (setting.format === EXPORT_FORMATS.PDF) {
      const jpegBlob = await canvasToBlobPromise(canvas, 'image/jpeg', 0.92);
      const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
      const pdfBytes = buildPdfFromJpegBytes({
        jpegBytes,
        pixelWidth: baseDims.width,
        pixelHeight: baseDims.height,
        pageWidthPt: target.bounds.width,
        pageHeightPt: target.bounds.height,
      });
      return {
        blob: new Blob([pdfBytes], { type: 'application/pdf' }),
        fileName,
        mimeType: 'application/pdf',
      };
    }

    const rasterMime = setting.format === EXPORT_FORMATS.JPEG ? 'image/jpeg' : 'image/png';
    const quality = Number.isFinite(setting.quality) ? setting.quality : 0.92;
    const blob = await canvasToBlobPromise(canvas, rasterMime, quality);
    return { blob, fileName, mimeType: rasterMime };
  }

  async function buildDemoHandoffZipBlob(engine, documentId, { pageId, nodeIds, projectTitle, assetsList = [] } = {}) {
    const assetBytesMap = new Map();
    const includedAssetIds = new Set();
    let allDocAssets = assetsList;

    if (demoMode && sessionAssets.size > 0) {
      const imgList = [];
      for (const r of sessionAssets.values()) {
        if (r.kind === 'image') {
          imgList.push({
            id: r.id,
            fileName: r.fileName,
            mimeType: r.mimeType,
            byteSize: r.byteSize,
            width: r.width,
            height: r.height,
          });
        }
        if (r.bytes) {
          assetBytesMap.set(r.id, toUint8Array(r.bytes));
          includedAssetIds.add(r.id);
        }
      }
      if (imgList.length > 0) {
        allDocAssets = imgList;
      }
    }

    const bundle = buildHandoffBundle(engine, documentId, {
      pageId,
      nodeIds,
      assets: allDocAssets,
      includedAssetIds,
      projectTitle,
    });
    const zipBytes = packageHandoffBundleAsZip(bundle, assetBytesMap);
    return new Blob([zipBytes], { type: 'application/zip' });
  }

  async function commitDemoWebToFramePackage(packagePayload, { mode = 'current-page' } = {}) {
    if (!demoMode) {
      const err = new Error('Session-only Demo commit cannot run outside Demo mode.');
      err.code = 'DEMO_ACTION_NOT_AVAILABLE';
      throw err;
    }
    if (mode !== 'current-page') {
      const err = new Error('Creating new Demo documents is disabled in Session-Only Demo mode.');
      err.code = 'DEMO_ACTION_NOT_AVAILABLE';
      throw err;
    }

    const assetsList = Array.isArray(packagePayload?.assets) ? packagePayload.assets : [];
    const fontsList = Array.isArray(packagePayload?.fonts) ? packagePayload.fonts : [];
    const assetIdMap = new Map();
    const addedImages = [];
    const addedFonts = [];

    for (const img of assetsList) {
      if (!img?.dataBase64) continue;
      const bytes = decodeBase64Bytes(img.dataBase64);
      if (bytes.length === 0 || bytes.length > MAX_SESSION_ASSET_BYTES) continue;
      const assetId = generateSessionEntityId('sess_img');
      const rec = {
        id: assetId,
        documentId: state?.documentId || 'demo-sandbox',
        kind: 'image',
        fileName: String(img.fileName || 'web-asset.png').slice(0, 140),
        mimeType: img.mimeType || 'image/png',
        byteSize: bytes.byteLength,
        width: img.width ?? null,
        height: img.height ?? null,
        bytes,
        createdAt: Date.now(),
      };
      sessionAssets.set(assetId, rec);
      assetIdMap.set(img.assetId || img.id, assetId);
      addedImages.push({
        id: rec.id,
        documentId: rec.documentId,
        fileName: rec.fileName,
        mimeType: rec.mimeType,
        byteSize: rec.byteSize,
        width: rec.width,
        height: rec.height,
      });
    }

    for (const font of fontsList) {
      if (!font?.dataBase64 || !font?.family) continue;
      const bytes = decodeBase64Bytes(font.dataBase64);
      if (bytes.length === 0 || bytes.length > MAX_SESSION_ASSET_BYTES) continue;
      const fontAssetId = generateSessionEntityId('sess_fnt');
      sessionAssets.set(fontAssetId, {
        id: fontAssetId,
        documentId: state?.documentId || 'demo-sandbox',
        kind: 'font',
        fileName: font.fileName || `${font.family}.woff2`,
        mimeType: font.mimeType || 'font/woff2',
        byteSize: bytes.byteLength,
        bytes,
        createdAt: Date.now(),
      });
      if (font.assetId) assetIdMap.set(font.assetId, fontAssetId);
      addedFonts.push({
        assetId: fontAssetId,
        family: font.family,
        weight: font.weight || '400',
        style: font.style || 'normal',
        unicodeRange: font.unicodeRange || '',
        mimeType: font.mimeType || 'font/woff2',
        fileName: font.fileName || `${font.family}.woff2`,
        byteSize: bytes.byteLength,
        origin: 'web-to-frame',
        binaryBytes: bytes,
      });
    }

    const importedPagesNodes = JSON.parse(JSON.stringify(packagePayload.importedPagesNodes || []));
    for (const pg of importedPagesNodes) {
      for (const node of pg.nodes || []) {
        for (const fill of node.fills || []) {
          if (fill?.type === 'IMAGE' && fill.assetId && assetIdMap.has(fill.assetId)) {
            fill.assetId = assetIdMap.get(fill.assetId);
          }
        }
      }
    }

    if (addedImages.length > 0) {
      state.projectAssets = [...addedImages, ...(state.projectAssets || [])];
      state.imageCache?.preloadAssets?.(addedImages);
      bus?.emit?.('assets:updated', { assets: state.projectAssets });
    }
    if (addedFonts.length > 0) {
      await loadCustomFonts(addedFonts, {
        assetBytesLoader: (assetId) => getAssetBytes(assetId),
        onLoad: () => state?.canvasEngine?.requestRender?.(),
      });
    }

    const activeDoc = state.engine?.getDocument?.(state.documentId);
    const anchor = typeof state.getViewportCenterDocPoint === 'function'
      ? state.getViewportCenterDocPoint()
      : { x: 100, y: 100 };

    const placed = placeWebToFrameNodes({
      documentEngine: state.engine,
      documentId: state.documentId,
      targetPageId: activeDoc?.activePageId,
      importedPagesNodes,
      anchorPosition: {
        x: Math.round((anchor?.x ?? 100) - 200),
        y: Math.round((anchor?.y ?? 100) - 120),
      },
      historyManager: state.historyManager,
      selectionEngine: state.selectionEngine,
    });

    if (placed.placed) {
      state.canvasEngine?.requestRender?.();
      bus?.emit?.('layer:structure-changed', { action: 'web-to-frame', ids: placed.nodeIds });
      bus?.emit?.('tool:select', { tool: 'move' });
    }
    return { mode: 'current-page', placed };
  }

  return {
    isDemoMode,
    isDemoSessionOnly: () => demoMode,
    getMeta,
    updateMeta: writeProjectMetaDom,
    hydrateDemoWorkspace,
    loadCurrentDocumentFonts,
    saveDocument,
    renameDocument,
    listFonts,
    uploadFont,
    removeFont,
    uploadImageAsset,
    listImageAssets,
    getAssetBytes,
    getAssetObjectUrl,
    saveThumbnail,
    exportTargetClientSide,
    buildDemoHandoffZipBlob,
    commitDemoWebToFramePackage,
  };
}
