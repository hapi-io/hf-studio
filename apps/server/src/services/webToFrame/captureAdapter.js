/**
 * Stage 19.4 — Capture Package Adapter
 *
 * Translates a validated versioned Browser Capture Package (`hf-frame-capture-package`)
 * into the deterministic reconstruction input contract used by
 * `packages/editor-core/src/webToFrame/layoutReconstructor.js`.
 *
 * Zero server-side Chromium usage. Zero Chrome extension API dependencies. Zero AI/LLM calls.
 */

import {
  DIAGNOSTIC_CATEGORIES,
  stageValidatedPackageAssets,
  validateCapturePackage,
} from '../../../../../packages/editor-core/src/webToFrame/index.js';
import { AppHttpError, generateEntityId } from '../../security/crypto.js';
import { sanitizeProjectTitle } from '../projectService.js';

function deriveTitle(normalizedPackage) {
  const pkgTitle = String(normalizedPackage?.pageTitle || '').trim();
  const desktopTitle = String(normalizedPackage?.viewports?.desktop?.pageTitle || '').trim();
  const mobileTitle = String(normalizedPackage?.viewports?.mobile?.pageTitle || '').trim();
  const raw = pkgTitle || desktopTitle || mobileTitle;
  if (raw) {
    return sanitizeProjectTitle(raw, 'Web Import');
  }
  try {
    const parsed = new URL(normalizedPackage.sourceUrl);
    return sanitizeProjectTitle(parsed.hostname.replace(/^www\./i, ''), 'Web Import');
  } catch {
    return 'Web Import';
  }
}

function normalizeViewportForReconstructor(vp, defaultSourceUrl, isMobile) {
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
    screenshotDataUri: vp.screenshotDataUri || null,
    nodes: vp.nodes || [],
    svgPayloads: vp.svgPayloads || [],
    fontsDetected: vp.fontsDetected || [],
    fontFaces: vp.fontFaces || [],
    fontStylesheetUrls: vp.fontStylesheetUrls || [],
    loadedFontFamilies: vp.loadedFontFamilies || [],
  };
}

/**
 * Authoritatively validate an incoming browser capture package and adapt it into
 * staged asset/font buffers + normalized captures ready for deterministic reconstruction.
 */
export async function adaptValidatedCapturePackage(rawPackage, { requireIntegrityHash = true } = {}) {
  const validation = await validateCapturePackage(rawPackage, { requireIntegrityHash });
  if (!validation.valid || !validation.normalizedPackage) {
    const firstError = validation.errors[0];
    const isTooLarge = validation.errors.some((e) => (
      e.code === 'ASSET_TOO_LARGE'
      || e.code === 'TOTAL_BINARY_BYTES_EXCEEDED'
      || e.code === 'NODE_COUNT_EXCEEDED'
      || e.code === 'ASSET_COUNT_EXCEEDED'
      || e.code === 'FONT_COUNT_EXCEEDED'
    ));
    throw new AppHttpError(
      isTooLarge ? 413 : 400,
      firstError?.message || 'Capture package failed validation.',
      firstError?.code || 'INVALID_CAPTURE_PACKAGE',
      {
        validationErrors: validation.errors.slice(0, 20),
        validationWarnings: validation.warnings.slice(0, 20),
      },
    );
  }

  const pkg = validation.normalizedPackage;
  const captures = {
    desktop: normalizeViewportForReconstructor(pkg.viewports.desktop, pkg.sourceUrl, false),
    mobile: normalizeViewportForReconstructor(pkg.viewports.mobile, pkg.sourceUrl, true),
  };

  const staged = await stageValidatedPackageAssets({
    normalizedPackage: pkg,
    decodedAssets: validation.decodedAssets,
    decodedFonts: validation.decodedFonts,
    createAssetId: (prefix) => generateEntityId(prefix === 'font' ? 'wtff' : 'wtfa'),
  });

  const stagedAssets = staged.stagedAssets.map((a) => ({
    ...a,
    buffer: Buffer.from(a.bytes),
  }));
  const stagedFonts = staged.stagedFonts.map((f) => ({
    ...f,
    buffer: Buffer.from(f.bytes),
  }));
  const assetIdByUrl = staged.assetIdByUrl;
  const importedFontFamilies = staged.importedFontFamilies;
  const totalBytes = staged.totalBytes;

  const diagnostics = [];
  for (const d of pkg.diagnostics || []) {
    diagnostics.push({
      category: d.category || DIAGNOSTIC_CATEGORIES.UNSUPPORTED,
      code: d.code || 'CAPTURE_NOTE',
      message: d.message,
      group: 'Capture',
    });
  }
  for (const w of validation.warnings || []) {
    diagnostics.push({
      category: DIAGNOSTIC_CATEGORIES.APPROXIMATED,
      code: w.code,
      message: w.message,
      group: 'Validation',
    });
  }
  for (const d of staged.diagnostics || []) {
    diagnostics.push(d);
  }
  for (const iframe of pkg.iframePlaceholders || []) {
    diagnostics.push({
      category: DIAGNOSTIC_CATEGORIES.UNSUPPORTED,
      code: 'IFRAME_PLACEHOLDER',
      message: `Embedded iframe (${iframe.src || iframe.title || 'inline frame'}) preserved as a placeholder.`,
      group: 'Interactive',
    });
  }

  const stats = {
    sourceMode: 'capture-package',
    adapterId: pkg.adapter.id,
    adapterVersion: pkg.adapter.version,
    schemaVersion: pkg.schemaVersion,
    integrityVerified: Boolean(validation.integrity?.verified),
    payloadSha256: validation.integrity?.payloadSha256 || null,
    assetsImported: stagedAssets.length,
    svgAssetsStaged: staged.stats.svgAssetsStaged,
    svgAssetsDeduplicated: staged.stats.svgAssetsDeduplicated,
    fontsImported: stagedFonts.length,
    iframePlaceholders: (pkg.iframePlaceholders || []).length,
    totalBinaryBytes: totalBytes,
    imageNodes: 0,
  };

  return {
    sourceUrl: pkg.sourceUrl,
    defaultTitle: deriveTitle(pkg),
    adapterVersion: `${pkg.adapter.id}@${pkg.adapter.version}`,
    schemaVersion: pkg.schemaVersion,
    integrity: validation.integrity,
    captures,
    stagedAssets,
    stagedFonts,
    assetIdByUrl,
    importedFontFamilies,
    failedUrls: staged.failedUrls,
    diagnostics,
    stats,
    totalBytes,
  };
}
