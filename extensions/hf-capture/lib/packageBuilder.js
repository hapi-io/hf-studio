/**
 * HF Capture — Pure Capture Package Builder
 *
 * Produces schema-valid `hf-frame-capture-package` v1.0.0 envelopes with
 * deterministic SHA-256 integrity hashes. Zero Chrome API dependencies so it
 * runs identically inside Chrome MV3 and Node.js automated tests.
 */

export const HF_CAPTURE_ADAPTER_ID = 'hf-capture-extension';
export const HF_CAPTURE_ADAPTER_VERSION = '1.0.0';
export const HF_CAPTURE_FORMAT = 'hf-frame-capture-package';
export const HF_CAPTURE_SCHEMA_VERSION = '1.0.0';

export const HF_CAPTURE_LIMITS = Object.freeze({
  MAX_DOM_NODES: 1200,
  MAX_DOM_DEPTH: 30,
  MAX_ASSETS: 80,
  MAX_FONTS: 16,
  MAX_SINGLE_ASSET_BYTES: 2 * 1024 * 1024,
  MAX_SINGLE_FONT_BYTES: 2 * 1024 * 1024,
  MAX_TOTAL_BINARY_BYTES: 12 * 1024 * 1024,
  MAX_SVG_PAYLOADS: 240,
  MAX_IFRAME_PLACEHOLDERS: 40,
  MAX_DIAGNOSTICS: 200,
  MAX_TITLE_LENGTH: 240,
  MAX_URL_LENGTH: 2048,
});

export async function sha256Hex(input) {
  const bytes = input instanceof Uint8Array
    ? input
    : new TextEncoder().encode(String(input ?? ''));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < view.length; i += 1) {
    out += view[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function buildCanonicalPayload(pkg) {
  const viewports = pkg?.viewports || {};
  const canonVp = (vp) => {
    if (!vp || typeof vp !== 'object') return null;
    return {
      width: Number(vp.width) || 0,
      height: Number(vp.height) || 0,
      deviceScaleFactor: Number(vp.deviceScaleFactor) || 1,
      mobile: Boolean(vp.mobile),
      finalUrl: String(vp.finalUrl || ''),
      pageTitle: String(vp.pageTitle || ''),
      pageBackgroundColor: String(vp.pageBackgroundColor || ''),
      documentHeight: Number(vp.documentHeight) || 0,
      nodeCount: Array.isArray(vp.nodes) ? vp.nodes.length : 0,
      svgCount: Array.isArray(vp.svgPayloads) ? vp.svgPayloads.length : 0,
      nodeIds: Array.isArray(vp.nodes) ? vp.nodes.map((n) => String(n?.captureId || '')) : [],
    };
  };

  return JSON.stringify({
    format: String(pkg?.format || ''),
    schemaVersion: String(pkg?.schemaVersion || ''),
    capturedAt: String(pkg?.capturedAt || ''),
    sourceUrl: String(pkg?.sourceUrl || ''),
    pageTitle: String(pkg?.pageTitle || ''),
    adapter: {
      id: String(pkg?.adapter?.id || ''),
      version: String(pkg?.adapter?.version || ''),
    },
    viewports: {
      desktop: canonVp(viewports.desktop),
      mobile: canonVp(viewports.mobile),
    },
    assets: Array.isArray(pkg?.assets)
      ? pkg.assets.map((a) => ({
        id: String(a?.id || ''),
        url: String(a?.url || ''),
        mimeType: String(a?.mimeType || ''),
        byteSize: Number(a?.byteSize) || 0,
        sha256: String(a?.sha256 || '').toLowerCase(),
      }))
      : [],
    fonts: Array.isArray(pkg?.fonts)
      ? pkg.fonts.map((f) => ({
        id: String(f?.id || ''),
        family: String(f?.family || ''),
        weight: String(f?.weight || '400'),
        style: String(f?.style || 'normal'),
        mimeType: String(f?.mimeType || ''),
        byteSize: Number(f?.byteSize) || 0,
        sha256: String(f?.sha256 || '').toLowerCase(),
      }))
      : [],
  });
}

export function sanitizeServerUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { valid: false, error: 'Enter your HF Studio server URL.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Server URL must start with http:// or https://.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'Only http:// and https:// server URLs are supported.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Server URL cannot contain embedded credentials.' };
  }
  return { valid: true, url: parsed.origin + parsed.pathname.replace(/\/+$/, '') };
}

export function detectSensitivePageWarnings({ url = '', hasPasswordField = false, hasPaymentField = false } = {}) {
  const warnings = [];
  const lowerUrl = String(url).toLowerCase();
  if (/^(?:chrome|chrome-extension|edge|brave|about|file):/.test(lowerUrl)) {
    warnings.push('This is a browser-internal or local file page and cannot be captured by HF Capture.');
  }
  if (hasPasswordField) {
    warnings.push('Password input detected on this page. Input values and credentials are never captured.');
  }
  if (hasPaymentField || /\b(checkout|billing|payment|bank|login|signin|sign-in|account|auth|oauth)\b/.test(lowerUrl)) {
    warnings.push('This page may contain sensitive account or payment details. Review the captured summary before uploading.');
  }
  return warnings;
}

export async function buildHfCapturePackage({
  sourceUrl,
  pageTitle = '',
  desktop = null,
  mobile = null,
  assets = [],
  fonts = [],
  iframePlaceholders = [],
  diagnostics = [],
  capturedAt = new Date().toISOString(),
  userAgent = '',
} = {}) {
  const safeAssets = assets.slice(0, HF_CAPTURE_LIMITS.MAX_ASSETS);
  const safeFonts = fonts.slice(0, HF_CAPTURE_LIMITS.MAX_FONTS);
  const safeIframes = iframePlaceholders.slice(0, HF_CAPTURE_LIMITS.MAX_IFRAME_PLACEHOLDERS);
  const safeDiagnostics = diagnostics.slice(0, HF_CAPTURE_LIMITS.MAX_DIAGNOSTICS);

  const nodeCount = (desktop?.nodes?.length || 0) + (mobile?.nodes?.length || 0);
  const totalBinaryBytes = [...safeAssets, ...safeFonts].reduce(
    (sum, item) => sum + (Number(item?.byteSize) || 0),
    0,
  );

  const basePkg = {
    format: HF_CAPTURE_FORMAT,
    schemaVersion: HF_CAPTURE_SCHEMA_VERSION,
    capturedAt: String(capturedAt),
    sourceUrl: String(sourceUrl || '').slice(0, HF_CAPTURE_LIMITS.MAX_URL_LENGTH),
    pageTitle: String(pageTitle || '').slice(0, HF_CAPTURE_LIMITS.MAX_TITLE_LENGTH),
    adapter: {
      id: HF_CAPTURE_ADAPTER_ID,
      version: HF_CAPTURE_ADAPTER_VERSION,
      userAgent: String(userAgent || '').slice(0, 240),
    },
    viewports: {
      desktop,
      mobile,
    },
    assets: safeAssets,
    fonts: safeFonts,
    iframePlaceholders: safeIframes,
    diagnostics: safeDiagnostics,
    limits: {
      maxDomNodes: HF_CAPTURE_LIMITS.MAX_DOM_NODES,
      maxDomDepth: HF_CAPTURE_LIMITS.MAX_DOM_DEPTH,
      maxAssets: HF_CAPTURE_LIMITS.MAX_ASSETS,
      maxFonts: HF_CAPTURE_LIMITS.MAX_FONTS,
      maxSingleAssetBytes: HF_CAPTURE_LIMITS.MAX_SINGLE_ASSET_BYTES,
      maxTotalBinaryBytes: HF_CAPTURE_LIMITS.MAX_TOTAL_BINARY_BYTES,
    },
    stats: {
      nodeCount,
      assetCount: safeAssets.length,
      fontCount: safeFonts.length,
      iframeCount: safeIframes.length,
      totalBinaryBytes,
    },
  };

  const payloadSha256 = await sha256Hex(buildCanonicalPayload(basePkg));

  return {
    ...basePkg,
    integrity: {
      algorithm: 'SHA-256',
      payloadSha256,
      assetCount: safeAssets.length,
      fontCount: safeFonts.length,
      nodeCount,
      totalBinaryBytes,
    },
  };
}
