import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as wtfEngine from '../packages/editor-core/src/webToFrame/index.js';
import {
  buildCapturePackage,
  computeSha256Hex,
  parseCssColor,
  parseCssRadialGradients,
  parseCssTransform2D,
  extractBorderSides,
  parseCssUniformBorderRadius,
  reconstructWebToFrameDocument,
  stageValidatedPackageAssets,
  validateCapturePackage,
} from '../packages/editor-core/src/webToFrame/index.js';
import { adaptValidatedCapturePackage } from '../apps/server/src/services/webToFrame/captureAdapter.js';
import { processCapturePackageInWorker } from '../apps/web/public/js/core/computeWorker.js';
import { buildHfCapturePackage } from '../extensions/hf-capture/lib/packageBuilder.js';

const ROOT = process.cwd();
const ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#0f172a" stroke-width="2"><path d="M5 12h14"/><path d="M12 5l7 7-7 7"/></svg>';
const ICON_SVG_2 = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="#2563eb"><circle cx="12" cy="12" r="9"/></svg>';
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('Stage 23.2 SVG Fidelity: inline svgPayloads are staged, SHA-256 deduplicated, and reconstructed as real vector IMAGE fills', async () => {
  const pkg = await buildCapturePackage({
    sourceUrl: 'https://example.com/icons',
    pageTitle: 'SVG Icon Suite',
    viewports: {
      desktop: {
        width: 1440,
        height: 900,
        documentHeight: 900,
        mobile: false,
        finalUrl: 'https://example.com/icons',
        pageTitle: 'SVG Icon Suite',
        nodes: [
          {
            captureId: 'n_icon_1',
            parentCaptureId: '__ROOT__',
            tag: 'SVG',
            svgKey: 'svg_arrow_1',
            ariaLabel: 'arrow-right',
            rect: { x: 24, y: 24, width: 24, height: 24 },
            styles: { opacity: '1', color: 'rgb(15, 23, 42)' },
            svgMeta: { kind: 'inline-svg', viewBox: '0 0 24 24', resolvedColor: 'rgb(15, 23, 42)', label: 'arrow-right', extractionStatus: 'vector-svg' },
          },
          {
            captureId: 'n_icon_2',
            parentCaptureId: '__ROOT__',
            tag: 'SVG',
            svgKey: 'svg_arrow_dup',
            ariaLabel: 'arrow-right-duplicate',
            rect: { x: 64, y: 24, width: 24, height: 24 },
            styles: { opacity: '1', color: 'rgb(15, 23, 42)' },
          },
          {
            captureId: 'n_icon_3',
            parentCaptureId: '__ROOT__',
            tag: 'SVG',
            svgKey: 'svg_circle_blue',
            rect: { x: 104, y: 24, width: 20, height: 20 },
            styles: { opacity: '1' },
          },
          {
            captureId: 'n_icon_missing',
            parentCaptureId: '__ROOT__',
            tag: 'SVG',
            ariaLabel: 'broken-sprite',
            rect: { x: 144, y: 24, width: 16, height: 16 },
            styles: { opacity: '1' },
            svgMeta: { kind: 'sprite-use', extractionStatus: 'unavailable', reason: 'Cross-origin sprite blocked.' },
          },
        ],
        svgPayloads: [
          { svgKey: 'svg_arrow_1', markup: ICON_SVG, width: 24, height: 24, name: 'arrow-right', viewBox: '0 0 24 24' },
          { svgKey: 'svg_arrow_dup', markup: ICON_SVG, width: 24, height: 24, name: 'arrow-right' },
          { svgKey: 'svg_circle_blue', markup: ICON_SVG_2, width: 20, height: 20, name: 'circle-blue' },
          { svgKey: 'svg_unreferenced', markup: ICON_SVG_2, width: 20, height: 20, name: 'unused' },
        ],
      },
    },
  });

  const adapted = await adaptValidatedCapturePackage(pkg);
  // Two unique referenced SVGs (arrow deduped, unreferenced skipped)
  assert.equal(adapted.stagedAssets.length, 2);
  assert.equal(adapted.stats.svgAssetsStaged, 2);
  assert.equal(adapted.stats.svgAssetsDeduplicated, 1);
  assert.ok(adapted.assetIdByUrl.has('svg_arrow_1'));
  assert.ok(adapted.assetIdByUrl.has('svg_arrow_dup'));
  assert.equal(
    adapted.assetIdByUrl.get('svg_arrow_1').assetId,
    adapted.assetIdByUrl.get('svg_arrow_dup').assetId,
  );

  const built = reconstructWebToFrameDocument({
    title: 'SVG Icon Suite',
    sourceUrl: pkg.sourceUrl,
    desktopCapture: adapted.captures.desktop,
    assetIdByUrl: adapted.assetIdByUrl,
    assetDiagnostics: adapted.diagnostics,
  });

  const nodes = built.serializedSnapshot.nodes;
  const arrowNode = nodes.find((n) => n.name === 'SVG · arrow-right');
  const circleNode = nodes.find((n) => n.name === 'circle-blue');
  const missingNode = nodes.find((n) => n.name === 'Unavailable SVG · broken-sprite');

  assert.ok(arrowNode, 'arrow SVG node should preserve accessible name');
  assert.equal(arrowNode.fills[0].type, 'IMAGE');
  assert.equal(arrowNode.fills[0].scaleMode, 'FIT');
  assert.equal(arrowNode.metadata.svg.extractionStatus, 'vector-svg');

  assert.ok(circleNode, 'circle SVG node should be reconstructed');
  assert.equal(circleNode.fills[0].type, 'IMAGE');

  assert.ok(missingNode, 'missing SVG must be clearly labeled Unavailable SVG');
  assert.equal(missingNode.fills.length, 0, 'missing SVG must NOT become a solid gray square');
  assert.ok(missingNode.strokes[0].dashPattern, 'missing SVG should use dashed outline');
  assert.equal(missingNode.metadata.svg.extractionStatus, 'unavailable');
  assert.equal(built.totals.svgCount, 3);
  assert.equal(nodes.some((n) => n.name === 'SVG Graphic'), false);
});

test('Stage 23.2 CSS Fidelity: oklch/oklab colors, radial gradients, single-side borders, dash patterns, rotation, and cornerRadii', () => {
  const oklch = parseCssColor('oklch(0.62 0.21 255 / 0.85)');
  assert.ok(oklch && !oklch.isTransparent);
  assert.match(oklch.color, /^#[0-9A-F]{6}$/);
  assert.ok(Math.abs(oklch.opacity - 0.85) < 0.02);

  const oklab = parseCssColor('oklab(0.5 0.1 -0.1)');
  assert.ok(oklab && /^#[0-9A-F]{6}$/.test(oklab.color));

  const radial = parseCssRadialGradients('radial-gradient(circle at 30% 40%, #3b82f6 0%, #1e1b4b 100%)');
  assert.equal(radial.fills.length, 1);
  assert.equal(radial.fills[0].type, 'GRADIENT_RADIAL');

  const rot = parseCssTransform2D('matrix(0.7071, 0.7071, -0.7071, 0.7071, 0, 0)');
  assert.ok(Math.abs(rot.rotateDeg - 45) < 0.2);

  const singleBorder = extractBorderSides({
    borderBottomWidth: '2px',
    borderBottomStyle: 'dashed',
    borderBottomColor: 'rgb(59, 130, 246)',
  });
  assert.equal(singleBorder.isUniformAllSides, false);
  assert.equal(singleBorder.isSingleHorizontalLine, true);
  assert.equal(singleBorder.sides.length, 1);
  assert.ok(Array.isArray(singleBorder.sides[0].dashPattern));

  const radii = parseCssUniformBorderRadius({
    borderTopLeftRadius: '16px',
    borderTopRightRadius: '16px',
    borderBottomRightRadius: '4px',
    borderBottomLeftRadius: '4px',
  }, 120, 60);
  assert.equal(radii.approximatedNonUniform, true);
  assert.deepEqual(radii.cornerRadii, { tl: 16, tr: 16, br: 4, bl: 4 });

  // Verify single-side header border emits a LINE node, not a 4-sided stroke
  const built = reconstructWebToFrameDocument({
    title: 'CSS Fidelity Test',
    sourceUrl: 'https://example.com',
    desktopCapture: {
      viewport: { id: 'desktop', label: 'Desktop (1440×900)', width: 1440, height: 900 },
      documentHeight: 900,
      pageBackgroundColor: 'rgb(255, 255, 255)',
      nodes: [
        {
          captureId: 'header_1',
          parentCaptureId: '__ROOT__',
          tag: 'HEADER',
          className: 'site-header',
          rect: { x: 0, y: 0, width: 1440, height: 64 },
          styles: {
            display: 'flex',
            backgroundImage: 'radial-gradient(circle at center, #ffffff 0%, #f1f5f9 100%)',
            borderBottomWidth: '1px',
            borderBottomStyle: 'solid',
            borderBottomColor: 'rgb(226, 232, 240)',
            transform: 'rotate(0deg)',
          },
          textRuns: [{ text: 'Brand', rect: { x: 24, y: 20, width: 60, height: 24 } }],
        },
        {
          captureId: 'badge_rot',
          parentCaptureId: '__ROOT__',
          tag: 'DIV',
          className: 'rotated-badge',
          rect: { x: 100, y: 120, width: 80, height: 32 },
          styles: {
            backgroundColor: 'oklch(0.62 0.21 255)',
            transform: 'rotate(15deg)',
            borderTopLeftRadius: '12px',
            borderTopRightRadius: '12px',
            borderBottomRightRadius: '2px',
            borderBottomLeftRadius: '2px',
          },
          textRuns: [],
        },
        {
          captureId: 'icon_fa',
          parentCaptureId: '__ROOT__',
          tag: 'SPAN',
          ariaLabel: 'search',
          rect: { x: 220, y: 20, width: 18, height: 18 },
          iconFont: { family: 'Font Awesome 6 Free', glyph: '\uf002', codePoint: 'U+F002', color: '#0f172a', size: 16, weight: '900' },
          styles: { fontFamily: 'Font Awesome 6 Free', color: '#0f172a', fontSize: '16px' },
          textRuns: [],
        },
      ],
    },
  });

  const allNodes = built.serializedSnapshot.nodes;
  const headerNode = allNodes.find((n) => n.name === 'header.site-header');
  assert.ok(headerNode);
  assert.equal(headerNode.strokes.length, 0, 'single-side border must not apply to all 4 sides');
  assert.ok(headerNode.fills.some((f) => f.type === 'GRADIENT_RADIAL'));

  const borderLine = allNodes.find((n) => n.metadata?.sourceTag === 'border-side' && n.metadata?.borderSide === 'bottom');
  assert.ok(borderLine, 'header border-bottom should be emitted as a crisp LINE node');

  const badgeNode = allNodes.find((n) => n.name === 'div.rotated-badge');
  assert.ok(badgeNode);
  assert.equal(badgeNode.rotation, 15);
  assert.deepEqual(badgeNode.metadata.cornerRadii, { tl: 12, tr: 12, br: 2, bl: 2 });

  const iconNode = allNodes.find((n) => n.metadata?.sourceTag === 'icon-font');
  assert.ok(iconNode);
  assert.equal(iconNode.type, 'TEXT');
  assert.equal(iconNode.metadata.iconFont.codePoint, 'U+F002');
});

test('Stage 23.2 Mobile + Desktop Viewports & Worker Processing across diverse viewports', async () => {
  const pngBytes = Buffer.from(TINY_PNG_B64, 'base64');
  const pngHash = await computeSha256Hex(new Uint8Array(pngBytes));

  const pkg = await buildHfCapturePackage({
    sourceUrl: 'https://example.com/responsive',
    pageTitle: 'Responsive Demo',
    desktop: {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
      captureMode: 'desktop',
      scrollX: 0,
      scrollY: 0,
      documentWidth: 1920,
      documentHeight: 1400,
      responsiveMeta: { hasViewportMeta: true, detectedBreakpoints: ['>=1440px', '>=1920px'], emulatedByExtension: false, orientation: 'landscape' },
      finalUrl: 'https://example.com/responsive',
      pageTitle: 'Responsive Demo',
      nodes: [
        { captureId: 'd_nav', parentCaptureId: '__ROOT__', tag: 'NAV', className: 'desktop-nav', rect: { x: 0, y: 0, width: 1920, height: 64 }, styles: { display: 'flex', flexDirection: 'row' }, textRuns: [] },
        { captureId: 'd_h1', parentCaptureId: '__ROOT__', tag: 'H1', rect: { x: 80, y: 120, width: 600, height: 64 }, styles: { fontSize: '48px', fontWeight: '700' }, textRuns: [{ text: 'Hello Desktop', rect: { x: 80, y: 120, width: 320, height: 56 } }] },
        { captureId: 'd_grid', parentCaptureId: '__ROOT__', tag: 'DIV', className: 'cards', rect: { x: 80, y: 220, width: 1200, height: 400 }, styles: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr' }, textRuns: [] },
        { captureId: 'd_img', parentCaptureId: '__ROOT__', tag: 'IMG', imageUrl: 'https://example.com/hero.png', rect: { x: 80, y: 650, width: 400, height: 250 }, styles: { objectFit: 'cover' }, textRuns: [] },
        { captureId: 'd_svg', parentCaptureId: '__ROOT__', tag: 'SVG', svgKey: 'svg_shared', rect: { x: 16, y: 16, width: 24, height: 24 }, styles: { opacity: '1' }, textRuns: [] },
      ],
      svgPayloads: [{ svgKey: 'svg_shared', markup: ICON_SVG, width: 24, height: 24, name: 'menu-arrow' }],
    },
    mobile: {
      width: 390,
      height: 844,
      deviceScaleFactor: 3,
      mobile: true,
      captureMode: 'mobile',
      scrollX: 0,
      scrollY: 0,
      documentWidth: 390,
      documentHeight: 2200,
      responsiveMeta: { hasViewportMeta: true, detectedBreakpoints: ['>=360px', '>=390px'], emulatedByExtension: false, orientation: 'portrait' },
      finalUrl: 'https://example.com/responsive',
      pageTitle: 'Responsive Demo',
      nodes: [
        { captureId: 'm_h1', parentCaptureId: '__ROOT__', tag: 'H1', rect: { x: 16, y: 90, width: 358, height: 44 }, styles: { fontSize: '30px', fontWeight: '700' }, textRuns: [{ text: 'Hello Mobile', rect: { x: 16, y: 90, width: 220, height: 38 } }] },
        { captureId: 'm_col', parentCaptureId: '__ROOT__', tag: 'DIV', className: 'stack', rect: { x: 16, y: 160, width: 358, height: 600 }, styles: { display: 'flex', flexDirection: 'column' }, textRuns: [] },
        { captureId: 'm_svg', parentCaptureId: '__ROOT__', tag: 'SVG', svgKey: 'svg_shared', rect: { x: 16, y: 16, width: 24, height: 24 }, styles: { opacity: '1' }, textRuns: [] },
      ],
      svgPayloads: [{ svgKey: 'svg_shared', markup: ICON_SVG, width: 24, height: 24, name: 'menu-arrow' }],
    },
    assets: [{
      id: 'ext_ast_1',
      url: 'https://example.com/hero.png',
      fileName: 'hero.png',
      mimeType: 'image/png',
      byteSize: pngBytes.byteLength,
      sha256: pngHash,
      dataBase64: TINY_PNG_B64,
    }],
  });

  const workerResult = await processCapturePackageInWorker(pkg, {
    requireIntegrityHash: true,
    wtfModule: wtfEngine,
  });

  assert.equal(workerResult.ok, true);
  assert.equal(workerResult.pagesSummary.length, 2);
  assert.equal(workerResult.pagesSummary[0].name, 'Desktop (1920×1080)');
  assert.equal(workerResult.pagesSummary[1].name, 'Mobile (390×844)');
  assert.equal(workerResult.viewports.desktop.responsiveMeta.emulatedByExtension, false);
  assert.equal(workerResult.viewports.mobile.deviceScaleFactor, 3);
  assert.equal(workerResult.totals.svgCount, 2);
  assert.equal(workerResult.totals.assetCount, 2, '1 PNG + 1 deduped SVG shared across Desktop and Mobile');
  assert.equal(workerResult.responsive.compared, true);
  assert.ok(workerResult.responsive.differences.some((d) => d.type === 'HEIGHT_EXPANSION'));
  assert.ok(workerResult.responsive.differences.some((d) => d.type === 'FLEX_REFLOW'));
  assert.ok(workerResult.responsive.differences.some((d) => d.type === 'TYPOGRAPHY_SHIFT'));
  assert.ok(workerResult.responsive.differences.some((d) => d.type === 'NAV_SHIFT'));
  assert.ok(workerResult.responsive.differences.some((d) => d.type === 'LIMITATION_NOTE'));
});

test('Stage 23.2 Import Preview Cleanup & Security Invariants', async () => {
  const modalHtml = fs.readFileSync(path.join(ROOT, 'apps/web/views/components/web-to-frame-modal.ejs'), 'utf8');
  const wtfJs = fs.readFileSync(path.join(ROOT, 'apps/web/public/js/editor/webToFrame.js'), 'utf8');
  const editorCss = fs.readFileSync(path.join(ROOT, 'apps/web/public/css/editor.css'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extensions/hf-capture/manifest.json'), 'utf8'));

  // Removed compare modes & Reference Capture
  for (const forbidden of ['Side-by-Side', 'Native Frame', 'Reference Capture', 'data-wtf-compare-mode', 'data-wtf-ref-img', 'wtf-pane-reference']) {
    assert.equal(modalHtml.includes(forbidden), false, `modal should not contain "${forbidden}"`);
  }
  // Kept required modal controls
  for (const required of ['Reconstructed HF Frame', 'data-wtf-view-vp="desktop"', 'data-wtf-view-vp="mobile"', 'Layers', 'Diagnostics', 'Responsive', 'Document Title', 'Cancel', 'Insert into Current Page', 'Create New HF Frame Document']) {
    assert.ok(modalHtml.includes(required), `modal should retain "${required}"`);
  }

  assert.equal(editorCss.includes('data-compare-mode='), false, 'dead compare-mode CSS should be removed');
  assert.equal(editorCss.includes('.wtf-ref-img'), false, 'dead reference image CSS should be removed');
  assert.equal(wtfJs.includes('innerHTML'), false, 'webToFrame.js must not use innerHTML');
  assert.equal(wtfJs.includes('setCompareMode'), false, 'dead setCompareMode must be removed');
  assert.equal(wtfJs.includes('activeCompareMode'), false, 'dead activeCompareMode must be removed');

  // Extension permissions remain strictly scoped
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.host_permissions, undefined);

  // Security: dangerous SVG script payload is sanitized/rejected
  const unsafePkg = await buildCapturePackage({
    sourceUrl: 'https://example.com/xss',
    pageTitle: 'Unsafe Test',
    viewports: {
      desktop: {
        width: 1280,
        height: 720,
        documentHeight: 720,
        mobile: false,
        finalUrl: 'https://example.com/xss',
        pageTitle: 'Unsafe Test',
        nodes: [{ captureId: 'n1', parentCaptureId: '__ROOT__', tag: 'SVG', svgKey: 'svg_xss', rect: { x: 0, y: 0, width: 24, height: 24 }, styles: {} }],
        svgPayloads: [{ svgKey: 'svg_xss', markup: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><path d="M0 0h10"/></svg>', width: 24, height: 24 }],
      },
    },
  });
  const validated = await validateCapturePackage(unsafePkg);
  assert.equal(validated.valid, true);
  // Sanitized payload must not contain <script> or onload
  const savedSvg = validated.normalizedPackage.viewports.desktop.svgPayloads[0];
  if (savedSvg) {
    assert.doesNotMatch(savedSvg.markup, /<script|onload=/i);
  }
});

test('Stage 23.2 Backward Compatibility: v1.0.0 capture packages without optional metadata validate cleanly', async () => {
  const legacyPkg = await buildCapturePackage({
    sourceUrl: 'https://legacy.example.com',
    pageTitle: 'Legacy Page',
    viewports: {
      desktop: {
        width: 1440,
        height: 900,
        documentHeight: 900,
        mobile: false,
        finalUrl: 'https://legacy.example.com',
        pageTitle: 'Legacy Page',
        nodes: [
          { captureId: 'l1', parentCaptureId: '__ROOT__', tag: 'DIV', rect: { x: 0, y: 0, width: 200, height: 40 }, styles: { backgroundColor: 'rgb(255, 255, 255)' }, textRuns: [{ text: 'Legacy', rect: { x: 10, y: 10, width: 80, height: 20 } }] },
        ],
        svgPayloads: [],
      },
    },
  });

  const result = await validateCapturePackage(legacyPkg);
  assert.equal(result.valid, true);
  assert.equal(result.normalizedPackage.viewports.desktop.responsiveMeta.emulatedByExtension, false);
  const staged = await stageValidatedPackageAssets({
    normalizedPackage: result.normalizedPackage,
    decodedAssets: result.decodedAssets,
    decodedFonts: result.decodedFonts,
  });
  assert.equal(staged.stagedAssets.length, 0);
});
