import {
  CAPTURE_PACKAGE_FILE_EXTENSION,
  CAPTURE_PACKAGE_FORMAT,
  CAPTURE_PACKAGE_LIMITS,
  CAPTURE_PACKAGE_MIN_EXTENSION_VERSION,
  CAPTURE_PACKAGE_SCHEMA_VERSION,
  CAPTURE_PACKAGE_SUPPORTED_VERSIONS,
  WEB_TO_FRAME_LIMITS,
  reconstructWebToFrameDocument,
} from '../../../../../packages/editor-core/src/webToFrame/index.js';
import { AppHttpError, generateEntityId } from '../../security/crypto.js';
import { sanitizeProjectTitle } from '../projectService.js';
import { adaptValidatedCapturePackage } from './captureAdapter.js';
import {
  buildAndPersistCurrentPageImport,
  buildAndPersistNewDocument,
  buildDemoPackagePayload,
} from './documentBuilder.js';
import { getHfCaptureExtensionMeta } from './hfCaptureArchive.js';

const previewSessions = new Map();

function pruneExpiredSessions(now = Date.now()) {
  for (const [id, session] of previewSessions.entries()) {
    if (!session || session.expiresAt <= now) {
      previewSessions.delete(id);
    }
  }
}

function enforceUserSessionQuota(userId) {
  const userSessions = [];
  for (const session of previewSessions.values()) {
    if (session.userId === userId) {
      userSessions.push(session);
    }
  }
  userSessions.sort((a, b) => a.createdAt - b.createdAt);
  while (userSessions.length >= WEB_TO_FRAME_LIMITS.MAX_PREVIEW_SESSIONS_PER_USER) {
    const oldest = userSessions.shift();
    if (oldest) {
      previewSessions.delete(oldest.previewId);
    }
  }
}

function formatPreviewResponse(session, { assetUrlPrefix = '/api/web-to-frame/previews' } = {}) {
  const resolvedPrefix = session?.isDemo
    ? '/api/demo/web-to-frame/previews'
    : assetUrlPrefix;
  return {
    previewId: session.previewId,
    sourceMode: session.sourceMode || 'capture-package',
    schemaVersion: session.schemaVersion || null,
    integrity: session.integrity || null,
    sourceUrl: session.sourceUrl,
    defaultTitle: session.defaultTitle,
    browserVersion: session.browserVersion,
    blockedRequestCount: session.blockedRequestCount,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    screenshots: {
      desktop: session.captures?.desktop?.screenshotDataUri || null,
      mobile: session.captures?.mobile?.screenshotDataUri || null,
    },
    viewports: {
      desktop: session.captures?.desktop
        ? {
          width: session.captures.desktop.viewport.width,
          height: session.captures.desktop.viewport.height,
          documentHeight: session.captures.desktop.documentHeight,
          finalUrl: session.captures.desktop.finalUrl,
        }
        : null,
      mobile: session.captures?.mobile
        ? {
          width: session.captures.mobile.viewport.width,
          height: session.captures.mobile.viewport.height,
          documentHeight: session.captures.mobile.documentHeight,
          finalUrl: session.captures.mobile.finalUrl,
        }
        : null,
    },
    snapshot: session.reconstructed.serializedSnapshot,
    pagesSummary: session.reconstructed.pagesSummary,
    totals: {
      ...session.reconstructed.totals,
      assetCount: session.stagedAssets.length,
      fontCount: session.stagedFonts.length,
      totalAssetBytes: session.totalAssetBytes,
    },
    assetStats: session.assetStats || null,
    assets: session.stagedAssets.map((a) => ({
      id: a.tempAssetId,
      fileName: a.fileName,
      mimeType: a.mimeType,
      byteSize: a.byteSize,
      previewUrl: `${resolvedPrefix}/${encodeURIComponent(session.previewId)}/assets/${encodeURIComponent(a.tempAssetId)}`,
    })),
    fonts: session.stagedFonts.map((f) => ({
      id: f.tempAssetId,
      family: f.family,
      weight: f.weight,
      style: f.style,
      unicodeRange: f.unicodeRange,
      fileName: f.fileName,
      mimeType: f.mimeType,
      byteSize: f.byteSize,
      previewUrl: `${resolvedPrefix}/${encodeURIComponent(session.previewId)}/assets/${encodeURIComponent(f.tempAssetId)}`,
    })),
    diagnostics: session.reconstructed.diagnostics,
    responsive: session.reconstructed.responsive,
    layerTree: session.reconstructed.layerTree,
  };
}

function requireOwnedSession(userId, previewId) {
  pruneExpiredSessions();
  const cleanId = typeof previewId === 'string' ? previewId.trim() : '';
  if (!cleanId) {
    throw new AppHttpError(400, 'Preview ID is required.', 'INVALID_PREVIEW_ID');
  }
  const session = previewSessions.get(cleanId);
  if (!session) {
    throw new AppHttpError(404, 'Web to Frame preview session was not found or expired.', 'PREVIEW_NOT_FOUND');
  }
  if (session.userId !== userId) {
    throw new AppHttpError(403, 'Forbidden preview session access.', 'FORBIDDEN_PREVIEW');
  }
  return session;
}

export function getWebToFrameCompatibility() {
  return {
    format: CAPTURE_PACKAGE_FORMAT,
    schemaVersion: CAPTURE_PACKAGE_SCHEMA_VERSION,
    supportedSchemaVersions: CAPTURE_PACKAGE_SUPPORTED_VERSIONS,
    fileExtension: CAPTURE_PACKAGE_FILE_EXTENSION,
    minExtensionVersion: CAPTURE_PACKAGE_MIN_EXTENSION_VERSION,
    standardMode: 'capture-package',
    chromiumRequired: false,
    zeroAi: true,
    limits: CAPTURE_PACKAGE_LIMITS,
    hfCapture: getHfCaptureExtensionMeta(),
  };
}

export function getWebToFrameStatus() {
  return {
    available: true,
    standardMode: 'capture-package',
    chromiumRequired: false,
    packageFormat: CAPTURE_PACKAGE_FORMAT,
    packageSchemaVersion: CAPTURE_PACKAGE_SCHEMA_VERSION,
    packageFileExtension: CAPTURE_PACKAGE_FILE_EXTENSION,
    transport: 'capture-package',
    zeroAi: true,
    limits: WEB_TO_FRAME_LIMITS,
    packageLimits: CAPTURE_PACKAGE_LIMITS,
    hfCapture: getHfCaptureExtensionMeta(),
    reason: null,
  };
}

/**
 * Stage 19.4 Standard Pipeline (Zero Server-Side Chromium):
 * Capture Package -> Authoritative Validator -> Capture Adapter ->
 * Deterministic Reconstruction Engine -> Owner-Scoped Preview Session.
 */
export async function createWebToFramePreviewFromPackage({
  userId,
  rawPackage,
  isDemo = false,
  requireIntegrityHash = true,
} = {}) {
  if (!userId) {
    throw new AppHttpError(401, 'Authentication required.', 'UNAUTHORIZED');
  }

  pruneExpiredSessions();

  const adapted = await adaptValidatedCapturePackage(rawPackage, { requireIntegrityHash });
  const reconstructed = reconstructWebToFrameDocument({
    title: adapted.defaultTitle,
    sourceUrl: adapted.sourceUrl,
    desktopCapture: adapted.captures.desktop || null,
    mobileCapture: adapted.captures.mobile || null,
    assetIdByUrl: adapted.assetIdByUrl,
    assetDiagnostics: adapted.diagnostics,
    importedFontFamilies: adapted.importedFontFamilies,
    stagedFonts: adapted.stagedFonts,
    failedAssetUrls: adapted.failedUrls,
    assetStats: adapted.stats,
  });

  const now = Date.now();
  const previewId = generateEntityId('wtf');
  const allStagedForPreview = [...adapted.stagedAssets, ...adapted.stagedFonts];
  const session = {
    previewId,
    userId,
    isDemo: Boolean(isDemo || String(userId).startsWith('demo:')),
    sourceMode: 'capture-package',
    schemaVersion: adapted.schemaVersion,
    integrity: adapted.integrity,
    sourceUrl: adapted.sourceUrl,
    defaultTitle: adapted.defaultTitle,
    browserVersion: adapted.adapterVersion,
    blockedRequestCount: 0,
    captures: adapted.captures,
    stagedAssets: adapted.stagedAssets,
    stagedFonts: adapted.stagedFonts,
    stagedAssetsById: new Map(allStagedForPreview.map((a) => [a.tempAssetId, a])),
    totalAssetBytes: adapted.totalBytes,
    assetStats: adapted.stats,
    reconstructed,
    createdAt: now,
    expiresAt: now + WEB_TO_FRAME_LIMITS.PREVIEW_SESSION_TTL_MS,
  };

  enforceUserSessionQuota(userId);
  previewSessions.set(previewId, session);

  return formatPreviewResponse(session);
}

export function getWebToFramePreview({ userId, previewId } = {}) {
  const session = requireOwnedSession(userId, previewId);
  return formatPreviewResponse(session);
}

export function getWebToFramePreviewAsset({ userId, previewId, assetId } = {}) {
  const session = requireOwnedSession(userId, previewId);
  const cleanAssetId = typeof assetId === 'string' ? assetId.trim() : '';
  const asset = session.stagedAssetsById.get(cleanAssetId);
  if (!asset) {
    throw new AppHttpError(404, 'Preview asset not found.', 'PREVIEW_ASSET_NOT_FOUND');
  }
  return asset;
}

export function deleteWebToFramePreview({ userId, previewId } = {}) {
  const session = requireOwnedSession(userId, previewId);
  previewSessions.delete(session.previewId);
  return {
    deleted: true,
    previewId: session.previewId,
  };
}

/**
 * Commit a previewed Web to Frame reconstruction via the standalone Document Builder.
 * Supports `mode: 'new-document'` (default) and `mode: 'current-page'`.
 */
export function confirmWebToFrameImport({
  userId,
  previewId,
  mode = 'new-document',
  title = '',
  folderId = null,
  targetProjectSlug = '',
  targetPageId = '',
} = {}) {
  if (String(userId || '').startsWith('demo:')) {
    throw new AppHttpError(403, 'Demo previews cannot be saved to server workspace.', 'DEMO_SERVER_WRITE_BLOCKED');
  }
  const session = requireOwnedSession(userId, previewId);
  const normalizedMode = mode === 'current-page' ? 'current-page' : 'new-document';

  const result = normalizedMode === 'current-page'
    ? buildAndPersistCurrentPageImport({
      userId,
      session,
      targetProjectSlug,
      targetPageId,
    })
    : buildAndPersistNewDocument({
      userId,
      session,
      title,
      folderId,
    });

  previewSessions.delete(session.previewId);
  return result;
}

/**
 * Package a visitor-owned Demo Web to Frame preview via the standalone Document Builder.
 * Performs ZERO SQLite database writes and ZERO server disk writes.
 */
export function createDemoWebToFramePackage({ visitorId, previewId } = {}) {
  if (!visitorId) {
    throw new AppHttpError(403, 'Demo visitor session required.', 'DEMO_VISITOR_REQUIRED');
  }
  const ownerKey = `demo:${visitorId}`;
  const session = requireOwnedSession(ownerKey, previewId);
  if (!session.isDemo) {
    throw new AppHttpError(403, 'Forbidden preview session access.', 'FORBIDDEN_PREVIEW');
  }

  const pkg = buildDemoPackagePayload(session);
  previewSessions.delete(session.previewId);
  return pkg;
}

export function clearAllWebToFramePreviewSessions() {
  previewSessions.clear();
}
