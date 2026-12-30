/**
 * Stage 19.4 — Versioned Browser Capture Package Schema
 *
 * Distinct from the Demo document package (`hf-frame-demo-package`).
 * Produced by the HF Capture browser extension (or compatible capture adapters),
 * validated authoritatively by the HF Studio server, and fed into the
 * deterministic reconstruction engine without requiring server-side Chromium.
 */

export const CAPTURE_PACKAGE_FORMAT = 'hf-frame-capture-package';
export const CAPTURE_PACKAGE_SCHEMA_VERSION = '1.0.0';
export const CAPTURE_PACKAGE_MAJOR_VERSION = 1;
export const CAPTURE_PACKAGE_SUPPORTED_VERSIONS = Object.freeze(['1.0.0']);
export const CAPTURE_PACKAGE_FILE_EXTENSION = '.hf-capture.json';
export const CAPTURE_PACKAGE_MIN_EXTENSION_VERSION = '1.0.0';

export const CAPTURE_PACKAGE_LIMITS = Object.freeze({
  MAX_PACKAGE_JSON_BYTES: 15 * 1024 * 1024, // 15 MiB JSON ceiling (fits inside 16 MiB route parser)
  MAX_DOM_NODES: 1200,
  MAX_DOM_DEPTH: 30,
  MAX_VIEWPORTS: 2,
  MAX_VIEWPORT_DIMENSION: 8000,
  MAX_DOCUMENT_HEIGHT: 12000,
  MAX_ASSETS: 80,
  MAX_FONTS: 16,
  MAX_SINGLE_ASSET_BYTES: 2 * 1024 * 1024, // 2 MiB per image
  MAX_SINGLE_FONT_BYTES: 2 * 1024 * 1024, // 2 MiB per font
  MAX_TOTAL_BINARY_BYTES: 12 * 1024 * 1024, // 12 MiB combined assets + fonts
  MAX_SVG_PAYLOADS: 240,
  MAX_SINGLE_SVG_BYTES: 256 * 1024,
  MAX_IFRAME_PLACEHOLDERS: 40,
  MAX_DIAGNOSTICS: 200,
  MAX_URL_LENGTH: 2048,
  MAX_TITLE_LENGTH: 240,
  MAX_TEXT_LENGTH: 20000,
  MAX_FILENAME_LENGTH: 160,
  MAX_STYLE_VALUE_LENGTH: 4096,
  MAX_SCREENSHOT_DATA_URI_BYTES: 3 * 1024 * 1024,
});

export const CAPTURE_ALLOWED_IMAGE_MIMES = Object.freeze([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/svg+xml',
]);

export const CAPTURE_ALLOWED_FONT_MIMES = Object.freeze([
  'font/woff2',
  'font/woff',
  'font/ttf',
  'font/otf',
]);

export const CAPTURE_FORBIDDEN_DOM_TAGS = Object.freeze(new Set([
  'SCRIPT',
  'NOSCRIPT',
  'OBJECT',
  'EMBED',
  'APPLET',
  'BASE',
]));

/**
 * Pure cross-runtime SHA-256 hex digest helper (Node.js 22+ & Chrome MV3 Web Crypto).
 */
export async function computeSha256Hex(input) {
  const bytes = input instanceof Uint8Array
    ? input
    : new TextEncoder().encode(String(input ?? ''));
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle?.digest) {
    throw new Error('Web Crypto SHA-256 is unavailable in this runtime.');
  }
  const digest = await cryptoObj.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Deterministic payload representation for package-level SHA-256 integrity verification.
 * Excludes the `integrity` envelope itself so the digest can be computed and verified identically
 * across the HF Capture extension and the HF Studio server validator.
 */
export function buildCanonicalIntegrityPayload(pkg) {
  const source = pkg && typeof pkg === 'object' ? pkg : {};
  const viewports = source.viewports && typeof source.viewports === 'object'
    ? source.viewports
    : {};
  const canonicalViewport = (vp) => {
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
    format: String(source.format || ''),
    schemaVersion: String(source.schemaVersion || ''),
    capturedAt: String(source.capturedAt || ''),
    sourceUrl: String(source.sourceUrl || ''),
    pageTitle: String(source.pageTitle || ''),
    adapter: {
      id: String(source.adapter?.id || ''),
      version: String(source.adapter?.version || ''),
    },
    viewports: {
      desktop: canonicalViewport(viewports.desktop),
      mobile: canonicalViewport(viewports.mobile),
    },
    assets: Array.isArray(source.assets)
      ? source.assets.map((a) => ({
        id: String(a?.id || ''),
        url: String(a?.url || ''),
        mimeType: String(a?.mimeType || ''),
        byteSize: Number(a?.byteSize) || 0,
        sha256: String(a?.sha256 || '').toLowerCase(),
      }))
      : [],
    fonts: Array.isArray(source.fonts)
      ? source.fonts.map((f) => ({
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

/**
 * Check whether a package schemaVersion string is compatible with this server build.
 */
export function isCapturePackageVersionCompatible(version) {
  if (typeof version !== 'string') return false;
  const trimmed = version.trim();
  if (!/^\d+\.\d+\.\d+$/.test(trimmed)) return false;
  const [major] = trimmed.split('.').map(Number);
  return major === CAPTURE_PACKAGE_MAJOR_VERSION;
}

/**
 * Construct a versioned Capture Package envelope from captured viewport data,
 * asset entries, font entries, iframe placeholders, and diagnostics.
 */
export async function buildCapturePackage({
  sourceUrl,
  pageTitle = '',
  adapter = { id: 'hf-capture-extension', version: '1.0.0' },
  capturedAt = new Date().toISOString(),
  viewports = {},
  assets = [],
  fonts = [],
  iframePlaceholders = [],
  diagnostics = [],
  limits = CAPTURE_PACKAGE_LIMITS,
} = {}) {
  const desktop = viewports.desktop || null;
  const mobile = viewports.mobile || null;
  const nodeCount = (desktop?.nodes?.length || 0) + (mobile?.nodes?.length || 0);
  const totalBinaryBytes = [
    ...assets,
    ...fonts,
  ].reduce((sum, item) => sum + (Number(item?.byteSize) || 0), 0);

  const basePkg = {
    format: CAPTURE_PACKAGE_FORMAT,
    schemaVersion: CAPTURE_PACKAGE_SCHEMA_VERSION,
    capturedAt: String(capturedAt),
    sourceUrl: String(sourceUrl || ''),
    pageTitle: String(pageTitle || '').slice(0, CAPTURE_PACKAGE_LIMITS.MAX_TITLE_LENGTH),
    adapter: {
      id: String(adapter?.id || 'hf-capture-extension'),
      version: String(adapter?.version || '1.0.0'),
      userAgent: typeof adapter?.userAgent === 'string' ? adapter.userAgent.slice(0, 240) : '',
    },
    viewports: {
      desktop,
      mobile,
    },
    assets,
    fonts,
    iframePlaceholders,
    diagnostics,
    limits: {
      maxDomNodes: limits.MAX_DOM_NODES ?? CAPTURE_PACKAGE_LIMITS.MAX_DOM_NODES,
      maxDomDepth: limits.MAX_DOM_DEPTH ?? CAPTURE_PACKAGE_LIMITS.MAX_DOM_DEPTH,
      maxAssets: limits.MAX_ASSETS ?? CAPTURE_PACKAGE_LIMITS.MAX_ASSETS,
      maxFonts: limits.MAX_FONTS ?? CAPTURE_PACKAGE_LIMITS.MAX_FONTS,
      maxSingleAssetBytes: limits.MAX_SINGLE_ASSET_BYTES ?? CAPTURE_PACKAGE_LIMITS.MAX_SINGLE_ASSET_BYTES,
      maxTotalBinaryBytes: limits.MAX_TOTAL_BINARY_BYTES ?? CAPTURE_PACKAGE_LIMITS.MAX_TOTAL_BINARY_BYTES,
    },
    stats: {
      nodeCount,
      assetCount: assets.length,
      fontCount: fonts.length,
      iframeCount: iframePlaceholders.length,
      totalBinaryBytes,
    },
  };

  const payloadSha256 = await computeSha256Hex(buildCanonicalIntegrityPayload(basePkg));

  return {
    ...basePkg,
    integrity: {
      algorithm: 'SHA-256',
      payloadSha256,
      assetCount: assets.length,
      fontCount: fonts.length,
      nodeCount,
      totalBinaryBytes,
    },
  };
}
