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
  return {
    viewport: {
      id: isMobile ? 'mobile' : 'desktop',
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: vp.deviceScaleFactor || (isMobile ? 2 : 1),
      mobile: Boolean(isMobile),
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

  const stagedAssets = [];
  const stagedFonts = [];
  const assetIdByUrl = new Map();
  let totalBytes = 0;

  for (const asset of validation.decodedAssets) {
    const tempAssetId = generateEntityId('wtfa');
    const buffer = Buffer.from(asset.bytes);
    totalBytes += buffer.length;
    const entry = {
      tempAssetId,
      kind: 'image',
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      byteSize: buffer.length,
      width: asset.width,
      height: asset.height,
      sha256: asset.sha256,
      sourceUrl: asset.url,
      buffer,
    };
    stagedAssets.push(entry);
    if (asset.url) {
      assetIdByUrl.set(asset.url, {
        assetId: tempAssetId,
        fileName: asset.fileName,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
      });
    }
  }

  const importedFontFamilies = [];
  for (const font of validation.decodedFonts) {
    const tempAssetId = generateEntityId('wtff');
    const buffer = Buffer.from(font.bytes);
    totalBytes += buffer.length;
    stagedFonts.push({
      tempAssetId,
      kind: 'font',
      family: font.family,
      weight: font.weight || '400',
      style: font.style || 'normal',
      unicodeRange: font.unicodeRange || '',
      fileName: font.fileName,
      mimeType: font.mimeType,
      byteSize: buffer.length,
      sha256: font.sha256,
      sourceUrl: font.url,
      buffer,
    });
    if (!importedFontFamilies.some((fam) => fam.toLowerCase() === font.family.toLowerCase())) {
      importedFontFamilies.push(font.family);
    }
  }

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
    failedUrls: new Set(),
    diagnostics,
    stats,
    totalBytes,
  };
}
