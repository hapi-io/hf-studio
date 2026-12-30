import crypto from 'node:crypto';
import { ENV } from '../config/env.js';
import { isRequestHttps } from '../middleware/auth.js';
import { timingSafeEqualStrings } from '../security/crypto.js';
import {
  confirmWebToFrameImport,
  createDemoWebToFramePackage,
  createWebToFramePreviewFromPackage,
  deleteWebToFramePreview,
  getWebToFrameCompatibility,
  getWebToFramePreview,
  getWebToFramePreviewAsset,
  getWebToFrameStatus,
} from '../services/webToFrame/importService.js';
import { buildHfCaptureZipArchive } from '../services/webToFrame/hfCaptureArchive.js';

const DEMO_VISITOR_COOKIE = 'hf_demo_preview_tok';
const DEMO_VISITOR_ID_RE = /^dv_[a-z0-9-]{8,64}$/i;
const DEMO_TOKEN_SECRET = crypto
  .createHash('sha256')
  .update(
    process.env.HF_STUDIO_SESSION_SECRET
      || ENV.BOOTSTRAP_SECRET
      || crypto.randomBytes(32).toString('hex'),
    'utf8',
  )
  .digest();

function signDemoVisitorId(visitorId) {
  return crypto.createHmac('sha256', DEMO_TOKEN_SECRET).update(String(visitorId)).digest('hex');
}

function readVerifiedDemoVisitorId(req) {
  const raw = req.cookies?.[DEMO_VISITOR_COOKIE];
  if (typeof raw !== 'string' || !raw.includes('.')) return null;
  const dotIdx = raw.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const visitorId = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  if (!DEMO_VISITOR_ID_RE.test(visitorId) || !/^[a-f0-9]{64}$/i.test(sig)) {
    return null;
  }
  const expectedSig = signDemoVisitorId(visitorId);
  return timingSafeEqualStrings(sig.toLowerCase(), expectedSig.toLowerCase()) ? visitorId : null;
}

function appendDemoVisitorCookie(req, res, visitorId) {
  const signed = `${visitorId}.${signDemoVisitorId(visitorId)}`;
  const isHttps = isRequestHttps(req);
  const parts = [
    `${DEMO_VISITOR_COOKIE}=${encodeURIComponent(signed)}`,
    'Path=/',
    'Max-Age=3600',
    'HttpOnly',
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  const cookieStr = parts.join('; ');
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

function requireDemoVisitorOwnerKey(req, res) {
  const visitorId = readVerifiedDemoVisitorId(req);
  if (!visitorId) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(403).json({
      error: 'Missing or invalid Demo preview session token.',
      code: 'DEMO_VISITOR_TOKEN_INVALID',
    });
    return null;
  }
  return { visitorId, ownerKey: `demo:${visitorId}` };
}

function respondError(res, err) {
  const status = typeof err?.status === 'number' ? err.status : 500;
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(status).json({
    error: status >= 500 ? 'Web to Frame request failed.' : (err?.message || 'Web to Frame request failed.'),
    code: status >= 500 ? 'WEB_TO_FRAME_ERROR' : (err?.code || 'WEB_TO_FRAME_ERROR'),
    ...(status < 500 && err?.details ? { details: err.details } : {}),
  });
}

export function apiGetWebToFrameStatus(_req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).json(getWebToFrameStatus());
}

export function apiGetWebToFrameCompatibility(_req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(getWebToFrameCompatibility());
}

export function apiDownloadHfCaptureZip(req, res) {
  try {
    const archive = buildHfCaptureZipArchive();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.setHeader('ETag', archive.etag);
    res.setHeader('X-HF-Capture-Version', archive.version);
    res.setHeader('X-HF-Capture-SHA256', archive.sha256);

    const ifNoneMatch = typeof req.headers?.['if-none-match'] === 'string'
      ? req.headers['if-none-match'].trim()
      : '';
    if (ifNoneMatch && ifNoneMatch === archive.etag) {
      res.status(304).end();
      return;
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${archive.fileName}"`);
    res.setHeader('Content-Length', String(archive.byteSize));
    res.status(200).send(archive.buffer);
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(500).json({
      error: 'HF Capture extension archive is currently unavailable.',
      code: err?.code === 'HF_CAPTURE_ARCHIVE_ERROR' ? err.code : 'HF_CAPTURE_ARCHIVE_ERROR',
    });
  }
}

export async function apiIngestWebToFramePackage(req, res) {
  try {
    const rawPackage = req.body?.capturePackage || req.body?.package || req.body;
    const preview = await createWebToFramePreviewFromPackage({
      userId: req.auth.user.id,
      rawPackage,
      isDemo: false,
      requireIntegrityHash: true,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(201).json(preview);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiGetWebToFramePreview(req, res) {
  try {
    const preview = getWebToFramePreview({
      userId: req.auth.user.id,
      previewId: req.params.previewId,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(preview);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiGetWebToFramePreviewAsset(req, res) {
  try {
    const asset = getWebToFramePreviewAsset({
      userId: req.auth.user.id,
      previewId: req.params.previewId,
      assetId: req.params.assetId,
    });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (asset.mimeType === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    res.type(asset.mimeType || 'application/octet-stream');
    res.status(200).send(asset.buffer);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiDeleteWebToFramePreview(req, res) {
  try {
    const result = deleteWebToFramePreview({
      userId: req.auth.user.id,
      previewId: req.params.previewId,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(result);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiConfirmWebToFrameImport(req, res) {
  try {
    const result = confirmWebToFrameImport({
      userId: req.auth.user.id,
      previewId: req.body?.previewId,
      mode: req.body?.mode,
      title: req.body?.title,
      folderId: req.body?.folderId,
      targetProjectSlug: req.body?.targetProjectSlug,
      targetPageId: req.body?.targetPageId,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(201).json(result);
  } catch (err) {
    respondError(res, err);
  }
}

// ===================================================================
// Public Demo Workspace Web to Frame Endpoints (zero SQLite writes)
// ===================================================================

export function apiDemoGetWebToFrameStatus(_req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(200).json(getWebToFrameStatus());
}

export async function apiDemoIngestWebToFramePackage(req, res) {
  try {
    let visitorId = readVerifiedDemoVisitorId(req);
    if (!visitorId) {
      visitorId = `dv_${crypto.randomUUID()}`;
      appendDemoVisitorCookie(req, res, visitorId);
    }

    const rawPackage = req.body?.capturePackage || req.body?.package || req.body;
    const preview = await createWebToFramePreviewFromPackage({
      userId: `demo:${visitorId}`,
      rawPackage,
      isDemo: true,
      requireIntegrityHash: true,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(201).json(preview);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiDemoGetWebToFramePreview(req, res) {
  const ctx = requireDemoVisitorOwnerKey(req, res);
  if (!ctx) return;
  try {
    const preview = getWebToFramePreview({
      userId: ctx.ownerKey,
      previewId: req.params.previewId,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(preview);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiDemoGetWebToFramePreviewAsset(req, res) {
  const ctx = requireDemoVisitorOwnerKey(req, res);
  if (!ctx) return;
  try {
    const asset = getWebToFramePreviewAsset({
      userId: ctx.ownerKey,
      previewId: req.params.previewId,
      assetId: req.params.assetId,
    });
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (asset.mimeType === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    res.type(asset.mimeType || 'application/octet-stream');
    res.status(200).send(asset.buffer);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiDemoDeleteWebToFramePreview(req, res) {
  const ctx = requireDemoVisitorOwnerKey(req, res);
  if (!ctx) return;
  try {
    const result = deleteWebToFramePreview({
      userId: ctx.ownerKey,
      previewId: req.params.previewId,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(result);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiDemoPackageWebToFrame(req, res) {
  if (req.body?.mode === 'new-document') {
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(403).json({
      error: 'Creating new Demo documents is not available in Session-Only Demo mode.',
      code: 'DEMO_ACTION_NOT_AVAILABLE',
    });
    return;
  }
  const ctx = requireDemoVisitorOwnerKey(req, res);
  if (!ctx) return;
  try {
    const pkg = createDemoWebToFramePackage({
      visitorId: ctx.visitorId,
      previewId: req.body?.previewId,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(pkg);
  } catch (err) {
    respondError(res, err);
  }
}

export function apiDemoRejectActionDisabled(_req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(403).json({
    error: 'Document creation, switching, and package import/export are not available in Session-Only Demo mode.',
    code: 'DEMO_ACTION_NOT_AVAILABLE',
  });
}

export function apiDemoRejectPersistenceDisabled(_req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.status(403).json({
    error: 'Saving documents, assets, or custom fonts is disabled in Session-Only Demo mode.',
    code: 'DEMO_PERSISTENCE_DISABLED',
  });
}

