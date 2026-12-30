import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import {
  bootstrapAdminClient,
  createAuthenticatedEditorProject,
  extractUserUuidFromLocation,
  TestHttpClient,
  withIsolatedServer,
} from './helpers/testServer.js';
import { getDatabase } from '../apps/server/src/database/client.js';
import { createDocumentEngine } from '../packages/document-engine/src/index.js';
import { createHistoryManager } from '../packages/editor-core/src/history/index.js';
import { createSelectionEngine } from '../packages/editor-core/src/selection/selectionEngine.js';
import {
  DIAGNOSTIC_CATEGORIES,
  WEB_TO_FRAME_LIMITS,
  analyzeResponsiveComparison,
  buildCapturePackage,
  computeSha256Hex,
  mapCssFontFamily,
  parseCssBoxShadows,
  parseCssColor,
  parseCssLinearGradient,
  placeWebToFrameNodes,
  reconstructWebToFrameDocument,
  validateCapturePackage,
} from '../packages/editor-core/src/webToFrame/index.js';
import {
  isRestrictedIpAddress,
  validatePublicWebUrl,
} from '../apps/server/src/services/webToFrame/urlValidator.js';
import {
  clearAllWebToFramePreviewSessions,
  confirmWebToFrameImport,
  createWebToFramePreviewFromPackage,
  deleteWebToFramePreview,
} from '../apps/server/src/services/webToFrame/importService.js';

// Tiny valid 1x1 PNG buffer (red pixel)
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SAMPLE_PNG_BUFFER = Buffer.from(SAMPLE_PNG_BASE64, 'base64');

const SAMPLE_SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><circle cx="24" cy="24" r="20" fill="#22c55e"/></svg>';
const SAMPLE_SVG_BUFFER = Buffer.from(SAMPLE_SVG_TEXT, 'utf8');
const SAMPLE_JPEG_DATA_URI = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

async function makeStage19Package({
  sourceUrl = 'https://fixture.example.com/',
  pageTitle = 'Simple Studio Site',
  desktopNodes = [],
  mobileNodes = null,
  documentHeight = 900,
  rawDocumentHeight = 900,
  truncatedHeight = false,
  includeSvg = false,
  includePng = true,
  includeScreenshots = true,
  iframePlaceholders = [],
  diagnostics = [],
} = {}) {
  const pngBytes = new Uint8Array(SAMPLE_PNG_BUFFER);
  const svgBytes = new Uint8Array(SAMPLE_SVG_BUFFER);
  const assets = [];
  if (includePng) {
    assets.push({
      id: 'ext_hero_png',
      url: 'https://fixture.example.com/img/hero.png',
      fileName: 'hero.png',
      mimeType: 'image/png',
      byteSize: pngBytes.length,
      sha256: await computeSha256Hex(pngBytes),
      dataBase64: SAMPLE_PNG_BASE64,
    });
  }
  if (includeSvg) {
    assets.push({
      id: 'ext_icon_svg',
      url: 'https://fixture.example.com/img/icon.svg',
      fileName: 'icon.svg',
      mimeType: 'image/svg+xml',
      byteSize: svgBytes.length,
      sha256: await computeSha256Hex(svgBytes),
      dataBase64: SAMPLE_SVG_BUFFER.toString('base64'),
    });
  }

  return buildCapturePackage({
    sourceUrl,
    pageTitle,
    adapter: { id: 'hf-capture-extension', version: '1.0.0', userAgent: 'TestAgent/1.0' },
    viewports: {
      desktop: {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
        finalUrl: sourceUrl,
        pageTitle,
        pageBackgroundColor: 'rgb(15, 23, 42)',
        rawDocumentHeight,
        documentHeight,
        truncatedHeight,
        domTruncated: false,
        screenshotDataUri: includeScreenshots ? SAMPLE_JPEG_DATA_URI : null,
        nodes: desktopNodes,
        svgPayloads: [],
        fontsDetected: ['Inter'],
        fontFaces: [],
        fontStylesheetUrls: [],
        loadedFontFamilies: [],
      },
      mobile: mobileNodes
        ? {
          width: 390,
          height: 844,
          deviceScaleFactor: 2,
          mobile: true,
          finalUrl: sourceUrl,
          pageTitle,
          pageBackgroundColor: 'rgb(15, 23, 42)',
          rawDocumentHeight: 1400,
          documentHeight: 1400,
          truncatedHeight: false,
          domTruncated: false,
          screenshotDataUri: includeScreenshots ? SAMPLE_JPEG_DATA_URI : null,
          nodes: mobileNodes,
          svgPayloads: [],
          fontsDetected: ['Inter'],
          fontFaces: [],
          fontStylesheetUrls: [],
          loadedFontFamilies: [],
        }
        : null,
    },
    assets,
    fonts: [],
    iframePlaceholders,
    diagnostics,
  });
}

function makeSimpleFixtureNodes() {
  return [
    {
      captureId: 'hero_sec',
      parentCaptureId: '__ROOT__',
      tag: 'SECTION',
      idAttr: 'hero',
      className: 'hero',
      zIndexNumeric: 0,
      rect: { x: 0, y: 0, width: 1440, height: 320 },
      styles: { backgroundColor: 'rgb(17, 24, 39)', borderBottom: '2px solid rgb(13, 153, 255)' },
      textRuns: [],
    },
    {
      captureId: 'hero_h1',
      parentCaptureId: 'hero_sec',
      tag: 'H1',
      zIndexNumeric: 1,
      rect: { x: 40, y: 40, width: 520, height: 48 },
      styles: { fontFamily: 'Georgia, serif', fontSize: '36px', fontWeight: '700', color: 'rgb(255, 255, 255)' },
      textRuns: [{ text: 'Hello HF Frame', rect: { x: 40, y: 40, width: 520, height: 48 } }],
    },
    {
      captureId: 'hero_hr',
      parentCaptureId: 'hero_sec',
      tag: 'HR',
      className: 'divider',
      zIndexNumeric: 0,
      rect: { x: 40, y: 100, width: 480, height: 2 },
      styles: { borderTop: '1px solid rgb(71, 85, 105)' },
      textRuns: [],
    },
    {
      captureId: 'hero_p',
      parentCaptureId: 'hero_sec',
      tag: 'P',
      zIndexNumeric: 1,
      rect: { x: 40, y: 120, width: 520, height: 28 },
      styles: { fontFamily: 'Georgia, serif', fontSize: '16px', color: 'rgb(203, 213, 225)' },
      textRuns: [{ text: 'Deterministic web capture without AI.', rect: { x: 40, y: 120, width: 520, height: 28 } }],
    },
    {
      captureId: 'hero_img',
      parentCaptureId: 'hero_sec',
      tag: 'IMG',
      alt: 'HeroGraphic',
      imageUrl: 'https://fixture.example.com/img/hero.png',
      zIndexNumeric: 2,
      rect: { x: 40, y: 168, width: 64, height: 64 },
      styles: { display: 'block' },
      textRuns: [],
    },
  ];
}

function makeComplexFixtureNodes(isMobile = false) {
  const width = isMobile ? 390 : 1440;
  const cols = isMobile ? 1 : 3;
  const nodes = [
    {
      captureId: isMobile ? 'm_topbar' : 'topbar',
      parentCaptureId: '__ROOT__',
      tag: 'HEADER',
      className: 'topbar',
      zIndexNumeric: 10,
      rect: { x: 0, y: 0, width, height: 64 },
      styles: {
        position: 'sticky',
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        backgroundImage: 'linear-gradient(90deg, rgb(29, 78, 216), rgb(14, 165, 233))',
      },
      textRuns: [{ text: 'Brand Logo', rect: { x: 32, y: 20, width: 120, height: 24 } }],
    },
    {
      captureId: isMobile ? 'm_grid' : 'grid',
      parentCaptureId: '__ROOT__',
      tag: 'MAIN',
      className: 'grid',
      zIndexNumeric: 1,
      rect: { x: 0, y: 64, width, height: isMobile ? 1200 : 520 },
      styles: {
        display: 'grid',
        gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, 1fr)',
        gap: '16px',
      },
      textRuns: [],
    },
  ];
  for (let i = 0; i < 6; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cardId = `${isMobile ? 'm_' : ''}card_${i}`;
    const cardX = 24 + col * 420;
    const cardY = 88 + row * 220;
    nodes.push({
      captureId: cardId,
      parentCaptureId: isMobile ? 'm_grid' : 'grid',
      tag: 'ARTICLE',
      className: 'card',
      zIndexNumeric: 1,
      rect: { x: cardX, y: cardY, width: isMobile ? 342 : 400, height: 200 },
      styles: { backgroundColor: 'rgb(30, 41, 59)', borderRadius: '12px', boxShadow: '0px 8px 20px 0px rgba(0, 0, 0, 0.35)' },
      textRuns: [{ text: `Feature Card ${i + 1}`, rect: { x: cardX + 16, y: cardY + 16, width: 220, height: 24 } }],
    });
    nodes.push({
      captureId: `${cardId}_img`,
      parentCaptureId: cardId,
      tag: 'IMG',
      alt: `Card ${i + 1}`,
      imageUrl: 'https://fixture.example.com/img/hero.png',
      zIndexNumeric: 2,
      rect: { x: cardX + 16, y: cardY + 64, width: 120, height: 80 },
      styles: { display: 'block' },
      textRuns: [],
    });
  }
  return nodes;
}

test('Stage 19 SSRF & URL Validator rejects private/internal/metadata/bad-scheme URLs', async () => {
  const blockedInputs = [
    '',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,<script>alert(1)</script>',
    'ftp://example.com/file',
    'https://user:pass@example.com/',
    'http://localhost/',
    'http://127.0.0.1/',
    'http://10.0.0.1/',
    'http://172.16.0.5/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://service.local/',
    'http://internal-db/',
    'http://[::1]/',
    'http://[fe80::1]/',
    'http://[fc00::1]/',
    'http://[::ffff:127.0.0.1]/',
    'https://example.com:8443/custom-port',
    'not-a-valid-url',
    'http://',
    `https://example.com/${'a'.repeat(2100)}`,
  ];

  for (const url of blockedInputs) {
    await assert.rejects(() => validatePublicWebUrl(url), (err) => err && err.status >= 400);
  }

  // Simulated DNS rebinding: public hostname resolves to private IP 10.20.0.5 -> must reject
  await assert.rejects(
    () => validatePublicWebUrl('https://rebind.example.com/', {
      lookupFn: async () => [{ address: '10.20.0.5', family: 4 }],
    }),
    (err) => err.code === 'SSRF_BLOCKED_RESOLVED_IP',
  );

  // Valid public hostname resolving to public IP passes and pins address
  const ok = await validatePublicWebUrl('https://example.com/page?a=1', {
    lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
  });
  assert.equal(ok.pinnedAddress.address, '93.184.216.34');
  assert.equal(ok.normalizedUrl, 'https://example.com/page?a=1');

  assert.equal(isRestrictedIpAddress('127.0.0.1'), true);
  assert.equal(isRestrictedIpAddress('::ffff:192.168.0.1'), true);
  assert.equal(isRestrictedIpAddress('93.184.216.34'), false);
});

test('Stage 19 pure CSS parser & deterministic layout reconstructor honors DEC-010 & schema', () => {
  assert.deepEqual(parseCssColor('rgba(13, 153, 255, 0.5)'), {
    color: '#0D99FF',
    opacity: 0.5,
    isTransparent: false,
  });
  assert.deepEqual(parseCssColor('transparent'), {
    color: '#000000',
    opacity: 0,
    isTransparent: true,
  });

  const grad = parseCssLinearGradient('linear-gradient(90deg, rgb(255, 0, 0), rgb(0, 0, 255))');
  assert.equal(grad?.type, 'GRADIENT_LINEAR');
  assert.equal(grad?.stops.length, 2);

  const shadows = parseCssBoxShadows('0px 8px 20px 0px rgba(0, 0, 0, 0.35)');
  assert.equal(shadows.length, 1);
  assert.equal(shadows[0].type, 'DROP_SHADOW');
  assert.equal(shadows[0].blur, 20);

  assert.equal(mapCssFontFamily('"Fira Code", monospace').fontFamily, 'monospace');
  assert.equal(mapCssFontFamily('Inter, sans-serif').fontFamily, 'Inter');

  // Reconstruct synthetic captures and assert DEC-010 ordering & responsive comparison
  const assetMap = new Map([['https://example.com/a.png', { assetId: 'tmp_ast_1', mimeType: 'image/png', fileName: 'a.png' }]]);
  const desktopCapture = {
    viewport: { id: 'desktop', label: 'Desktop (1440×900)', width: 1440, height: 900 },
    pageTitle: 'Unit Test Site',
    finalUrl: 'https://example.com/',
    pageBackgroundColor: 'rgb(255, 255, 255)',
    documentHeight: 900,
    rawDocumentHeight: 900,
    nodes: [
      {
        captureId: 'c1',
        parentCaptureId: '__ROOT__',
        tag: 'DIV',
        zIndexNumeric: 1,
        rect: { x: 0, y: 0, width: 1200, height: 200 },
        styles: { display: 'flex', flexDirection: 'row', backgroundColor: 'rgb(17, 24, 39)' },
        textRuns: [],
      },
      {
        captureId: 'c2',
        parentCaptureId: '__ROOT__',
        tag: 'IMG',
        imageUrl: 'https://example.com/a.png',
        zIndexNumeric: 5,
        rect: { x: 20, y: 20, width: 200, height: 120 },
        styles: {},
        textRuns: [],
      },
      {
        captureId: 'c3',
        parentCaptureId: 'c1',
        tag: 'H1',
        zIndexNumeric: 0,
        rect: { x: 20, y: 20, width: 300, height: 40 },
        styles: { fontSize: '32px', fontFamily: 'CustomUnknown, sans-serif', color: 'rgb(255, 255, 255)' },
        textRuns: [{ text: 'Front Heading', rect: { x: 20, y: 20, width: 300, height: 40 } }],
      },
      {
        captureId: 'c4',
        parentCaptureId: '__ROOT__',
        tag: 'IFRAME',
        zIndexNumeric: 0,
        rect: { x: 0, y: 300, width: 300, height: 150 },
        styles: {},
        textRuns: [],
      },
    ],
  };
  const mobileCapture = {
    viewport: { id: 'mobile', label: 'Mobile (390×844)', width: 390, height: 844 },
    pageTitle: 'Unit Test Site',
    finalUrl: 'https://example.com/',
    pageBackgroundColor: 'rgb(255, 255, 255)',
    documentHeight: 1400,
    rawDocumentHeight: 1400,
    nodes: [
      {
        captureId: 'm1',
        parentCaptureId: '__ROOT__',
        tag: 'DIV',
        zIndexNumeric: 0,
        rect: { x: 0, y: 0, width: 390, height: 400 },
        styles: { display: 'flex', flexDirection: 'column', backgroundColor: 'rgb(17, 24, 39)' },
        textRuns: [],
      },
    ],
  };

  const recon = reconstructWebToFrameDocument({
    title: 'Unit Recon',
    sourceUrl: 'https://example.com/',
    desktopCapture,
    mobileCapture,
    assetIdByUrl: assetMap,
  });

  assert.equal(recon.pagesSummary.length, 2);
  assert.ok(recon.totals.nodeCount >= 6);
  assert.ok(recon.totals.textCount >= 1);
  assert.ok(recon.totals.imageCount >= 1);

  const engine = createDocumentEngine();
  engine.deserializeDocument(recon.serializedSnapshot);
  const desktopRoot = engine.getNode(recon.pagesSummary[0].rootFrameId);
  assert.ok(desktopRoot);
  // DEC-010: highest zIndex (c2 img, z=5) sits at childIds[0] (frontmost), c1 (z=1) behind it, iframe placeholder frame included
  assert.equal(desktopRoot.childIds.length, 3);
  assert.equal(engine.getNode(desktopRoot.childIds[0]).metadata.sourceTag, 'img');
  assert.ok(desktopRoot.childIds.some((cid) => engine.getNode(cid)?.metadata?.sourceTag === 'iframe'));

  // Honest diagnostics include isolated IFRAME placeholder & font fallback & responsive diff
  assert.ok(recon.diagnostics.some((d) => d.category === DIAGNOSTIC_CATEGORIES.UNSUPPORTED && d.code === 'IFRAME_PLACEHOLDER'));
  assert.ok(recon.diagnostics.some((d) => d.category === DIAGNOSTIC_CATEGORIES.APPROXIMATED && d.code === 'FONT_FALLBACK'));
  const resp = analyzeResponsiveComparison(desktopCapture, mobileCapture);
  assert.equal(resp.compared, true);
  assert.ok(resp.differences.some((d) => d.type === 'FLEX_REFLOW'));
});

test('Stage 19 API security, auth, CSRF, and legacy preview route removal', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const anon = new TestHttpClient(baseUrl);
    const { res: anonStatus } = await anon.apiJson('/api/web-to-frame/status');
    assert.equal(anonStatus.status, 401);

    const userA = await bootstrapAdminClient(baseUrl, { username: 'usera', email: 'a@hf.local' });

    // Status endpoint returns zero-AI, zero-Chromium capture-package availability
    const { res: statusRes, data: statusData } = await userA.apiJson('/api/web-to-frame/status');
    assert.equal(statusRes.status, 200);
    assert.equal(statusData.zeroAi, true);
    assert.equal(statusData.available, true);
    assert.equal(statusData.chromiumRequired, false);
    assert.equal(statusData.standardMode, 'capture-package');

    // Legacy server-side Chromium capture endpoint must be removed (404)
    const { res: removedPreview } = await userA.apiJson('/api/web-to-frame/preview', {
      method: 'POST',
      json: { url: 'https://example.com' },
    });
    assert.equal(removedPreview.status, 404);

    // Missing CSRF token must fail 403 on standard capture-package endpoint
    const badCsrf = await userA.apiJson('/api/web-to-frame/package', {
      method: 'POST',
      csrfToken: 'invalid-csrf',
      json: { capturePackage: {} },
    });
    assert.equal(badCsrf.res.status, 403);
  });
});

test('Stage 19 Capture Package ingestion, asset sanitization, deduplication, preview cancel, atomic confirm, ownership, and 1-step Undo/Redo', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const ownerA = await bootstrapAdminClient(baseUrl, { username: 'ownera', email: 'ownera@hf.local' });

    // Create User B via canonical admin route to test cross-user ownership isolation
    await ownerA.refreshCsrf('/admin/users/create');
    const createUserRes = await ownerA.postForm('/admin/users/create', {
      username: 'userb',
      email: 'userb@hf.local',
      displayName: 'User B',
      temporaryPassword: 'UserBPass123!',
      role: 'user',
    });
    assert.equal(createUserRes.status, 201);

    const userB = new TestHttpClient(baseUrl);
    await userB.refreshCsrf('/login');
    const loginB = await userB.postForm('/login', { identifier: 'userb', password: 'UserBPass123!' });
    assert.ok([302, 303].includes(loginB.status));
    const userUuidB = extractUserUuidFromLocation(loginB.headers.get('location'));
    assert.ok(userUuidB, 'Expected user-scoped redirect location for userb');
    userB.setUserUuid(userUuidB);
    await userB.refreshCsrf(userB.workspaceUrls.settingsForcePasswordChange);
    const pwdRes = await userB.postForm(userB.workspaceUrls.settingsPassword, {
      currentPassword: 'UserBPass123!',
      newPassword: 'UserBStrong456!',
      confirmPassword: 'UserBStrong456!',
    });
    assert.equal(pwdRes.status, 200);
    await userB.refreshCsrf(userB.workspaceUrls.root);

    const { sqlite } = getDatabase();
    const rowA = sqlite.prepare('SELECT id FROM users WHERE username = ?').get('ownera');
    const rowB = sqlite.prepare('SELECT id FROM users WHERE username = ?').get('userb');
    assert.ok(rowA?.id && rowB?.id);

    // Verify validator rejects malicious SVG script/onclick XSS payloads
    const xssPkg = await makeStage19Package({
      sourceUrl: 'https://fixture.example.com/xss.html',
      pageTitle: 'XSS Fixture',
      desktopNodes: makeSimpleFixtureNodes(),
      includeSvg: false,
    });
    const badSvgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onclick="alert(1)"><script>window.__xss=1</script><circle cx="24" cy="24" r="20" fill="#22c55e"/></svg>', 'utf8');
    xssPkg.assets.push({
      id: 'ext_xss_svg',
      url: 'https://fixture.example.com/img/xss.svg',
      fileName: 'xss.svg',
      mimeType: 'image/svg+xml',
      byteSize: badSvgBytes.length,
      sha256: await computeSha256Hex(new Uint8Array(badSvgBytes)),
      dataBase64: badSvgBytes.toString('base64'),
    });
    const xssCheck = await validateCapturePackage(xssPkg, { requireIntegrityHash: false });
    assert.equal(xssCheck.valid, false);
    assert.ok(xssCheck.errors.some((e) => e.code === 'UNSAFE_SVG_CONTENT'));

    // 1. Ingest complex multi-viewport fixture via Capture Package pipeline
    const complexPkg = await makeStage19Package({
      sourceUrl: 'https://fixture.example.com/complex.html',
      pageTitle: 'Complex Fixture Website',
      desktopNodes: makeComplexFixtureNodes(false),
      mobileNodes: makeComplexFixtureNodes(true),
      includeSvg: true,
      iframePlaceholders: [
        {
          captureId: 'cap_iframe_1',
          src: 'https://example.com/embed',
          title: 'Embedded',
          reason: 'Cross-origin iframe replaced with placeholder.',
          rect: { x: 24, y: 600, width: 300, height: 100 },
        },
      ],
      diagnostics: [
        { category: 'failedExtraction', code: 'UPSTREAM_HTTP_ERROR', message: 'Broken image skipped.' },
      ],
    });
    const preview1 = await createWebToFramePreviewFromPackage({
      userId: rowA.id,
      rawPackage: complexPkg,
    });

    assert.ok(preview1.previewId);
    assert.equal(preview1.screenshots.desktop?.startsWith('data:image/jpeg;base64,'), true);
    assert.equal(preview1.screenshots.mobile?.startsWith('data:image/jpeg;base64,'), true);
    assert.equal(preview1.pagesSummary.length, 2);
    assert.ok(preview1.totals.nodeCount >= 12);
    assert.ok(preview1.totals.textCount >= 6);
    // 6 identical hero.png cards deduplicated -> 1 raster PNG + 1 sanitized SVG = 2 unique staged assets!
    assert.equal(preview1.assets.length, 2);
    const svgAssetMeta = preview1.assets.find((a) => a.mimeType === 'image/svg+xml');
    assert.ok(svgAssetMeta);

    // Verify honest diagnostics for failed extraction, iframe, grid, and responsive comparison
    assert.ok(preview1.diagnostics.some((d) => d.category === 'failedExtraction'));
    assert.ok(preview1.diagnostics.some((d) => d.category === 'unsupported' && d.code === 'IFRAME_PLACEHOLDER'));
    assert.ok(preview1.diagnostics.some((d) => d.category === 'approximated' && d.code === 'CSS_GRID_POSITIONED'));
    assert.equal(preview1.responsive.compared, true);

    // 2. Preview state did NOT write to DB or storage/assets yet
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c, 0);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM assets').get().c, 0);

    // 3. Cross-user isolation via HTTP API: User B cannot view, read preview asset, delete, or confirm User A's preview
    const getAsB = await userB.apiJson(`/api/web-to-frame/previews/${encodeURIComponent(preview1.previewId)}`);
    assert.equal(getAsB.res.status, 403);
    const assetAsB = await userB.request(`/api/web-to-frame/previews/${encodeURIComponent(preview1.previewId)}/assets/${encodeURIComponent(svgAssetMeta.id)}`);
    assert.equal(assetAsB.status, 403);
    const delAsB = await userB.apiJson(`/api/web-to-frame/previews/${encodeURIComponent(preview1.previewId)}`, { method: 'DELETE' });
    assert.equal(delAsB.res.status, 403);
    const confirmAsB = await userB.apiJson('/api/web-to-frame/confirm', {
      method: 'POST',
      json: { previewId: preview1.previewId, mode: 'new-document', title: 'Stolen' },
    });
    assert.equal(confirmAsB.res.status, 403);

    // 4. Owner A CAN inspect transient SVG preview asset and gets CSP sandbox header + no script/onclick XSS
    const svgPreviewRes = await ownerA.request(svgAssetMeta.previewUrl);
    assert.equal(svgPreviewRes.status, 200);
    assert.match(svgPreviewRes.headers.get('content-security-policy') || '', /sandbox/);
    const svgBody = await svgPreviewRes.text();
    assert.equal(svgBody.includes('<script'), false);
    assert.equal(svgBody.includes('onclick'), false);

    // 5. Cancel preview -> deletes session cleanly, zero DB/storage orphans
    const delAsA = await ownerA.apiJson(`/api/web-to-frame/previews/${encodeURIComponent(preview1.previewId)}`, { method: 'DELETE' });
    assert.equal(delAsA.res.status, 200);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c, 0);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM assets').get().c, 0);

    // 6. Long page capture respects MAX_PAGE_CAPTURE_HEIGHT cap and documents truncation
    const longPkg = await makeStage19Package({
      sourceUrl: 'https://fixture.example.com/long.html',
      pageTitle: 'Long Page',
      desktopNodes: makeSimpleFixtureNodes(),
      documentHeight: WEB_TO_FRAME_LIMITS.MAX_PAGE_CAPTURE_HEIGHT,
      rawDocumentHeight: 9000,
      truncatedHeight: true,
      includePng: false,
    });
    const longPreview = await createWebToFramePreviewFromPackage({
      userId: rowA.id,
      rawPackage: longPkg,
    });
    assert.equal(longPreview.viewports.desktop.documentHeight, WEB_TO_FRAME_LIMITS.MAX_PAGE_CAPTURE_HEIGHT);
    assert.ok(longPreview.diagnostics.some((d) => d.code === 'PAGE_HEIGHT_CAPPED'));
    deleteWebToFramePreview({ userId: rowA.id, previewId: longPreview.previewId });

    // 7. Full confirm flow -> New HF Frame Document persisted + reloadable + assets readable
    const simplePkg = await makeStage19Package({
      sourceUrl: 'https://fixture.example.com/',
      pageTitle: 'Simple Studio Site',
      desktopNodes: makeSimpleFixtureNodes(),
      mobileNodes: makeSimpleFixtureNodes(),
      includePng: true,
    });
    const simplePreview = await createWebToFramePreviewFromPackage({
      userId: rowA.id,
      rawPackage: simplePkg,
    });

    const confirmNew = await ownerA.apiJson('/api/web-to-frame/confirm', {
      method: 'POST',
      json: { previewId: simplePreview.previewId, mode: 'new-document', title: 'Captured Simple Site' },
    });
    assert.equal(confirmNew.res.status, 201);
    assert.equal(confirmNew.data.mode, 'new-document');
    const createdSlug = confirmNew.data.project.slug;
    const editorUrl = confirmNew.data.editorUrl;
    assert.match(editorUrl, new RegExp(`^/files/${ownerA.userUuid}/frame/[0-9a-f-]+$`));

    // Verify project loads in editor HTTP route cleanly, contains native nodes + valid asset API
    const editorGet = await ownerA.getHtml(editorUrl);
    assert.equal(editorGet.res.status, 200);
    assert.match(editorGet.text, /Captured Simple Site/);

    const projApi = await ownerA.apiJson(`/api/projects/${encodeURIComponent(createdSlug)}`);
    assert.equal(projApi.res.status, 200);
    assert.equal(projApi.data.project.revision, 1);

    const projAssets = await ownerA.apiJson(`/api/projects/${encodeURIComponent(createdSlug)}/assets`);
    assert.equal(projAssets.res.status, 200);
    assert.equal(projAssets.data.count, 1);
    const savedAssetId = projAssets.data.assets[0].id;
    const savedAssetRes = await ownerA.request(projAssets.data.assets[0].url);
    assert.equal(savedAssetRes.status, 200);
    const userBAssetRead = await userB.request(projAssets.data.assets[0].url);
    assert.equal(userBAssetRead.status, 403);

    // Referenced asset cannot be deleted while referenced by an imported IMAGE fill -> 409 ASSET_IN_USE
    const delInUseAsset = await ownerA.apiJson(
      `/api/assets/${encodeURIComponent(savedAssetId)}`,
      { method: 'DELETE' },
    );
    assert.equal(delInUseAsset.res.status, 409);

    // Verify 409 revision conflict & clean autosave work on imported document
    const badSave = await ownerA.apiJson(`/api/projects/${encodeURIComponent(createdSlug)}/document`, {
      method: 'PUT',
      json: { expectedRevision: 99, snapshot: projApi.data.document },
    });
    assert.equal(badSave.res.status, 409);

    // Empty HTML page gracefully captures root page without crashing
    const emptyPkg = await makeStage19Package({
      sourceUrl: 'https://fixture.example.com/empty.html',
      pageTitle: 'Empty Page',
      desktopNodes: [],
      includePng: false,
    });
    const emptyPreview = await createWebToFramePreviewFromPackage({
      userId: rowA.id,
      rawPackage: emptyPkg,
    });
    assert.equal(emptyPreview.pagesSummary.length, 1);
    assert.ok(emptyPreview.totals.nodeCount >= 1);
    deleteWebToFramePreview({ userId: rowA.id, previewId: emptyPreview.previewId });

    // 8. Current-page mode + single atomic Undo/Redo + autosave verification
    const hostProj = await createAuthenticatedEditorProject(ownerA, { title: 'Host Canvas Project', template: 'blank' });
    const hostDetail = await ownerA.apiJson(`/api/projects/${encodeURIComponent(hostProj.slug)}`);
    const hostEngine = createDocumentEngine();
    hostEngine.deserializeDocument(hostDetail.data.document);
    const hostDocId = hostDetail.data.document.document.id;
    const hostPageId = hostDetail.data.document.document.activePageId;

    const simpleDesktopPkg = await makeStage19Package({
      sourceUrl: 'https://fixture.example.com/',
      pageTitle: 'Simple Studio Site',
      desktopNodes: makeSimpleFixtureNodes(),
      includePng: true,
    });
    const previewForPage = await createWebToFramePreviewFromPackage({
      userId: rowA.id,
      rawPackage: simpleDesktopPkg,
    });

    const confirmCurrent = await ownerA.apiJson('/api/web-to-frame/confirm', {
      method: 'POST',
      json: {
        previewId: previewForPage.previewId,
        mode: 'current-page',
        targetProjectSlug: hostProj.slug,
        targetPageId: hostPageId,
      },
    });
    assert.equal(confirmCurrent.res.status, 201);
    assert.equal(confirmCurrent.data.mode, 'current-page');
    assert.equal(confirmCurrent.data.uploadedAssets.length, 1);

    const history = createHistoryManager();
    const selEngine = createSelectionEngine({ documentEngine: hostEngine, documentId: hostDocId });
    const placed = placeWebToFrameNodes({
      documentEngine: hostEngine,
      documentId: hostDocId,
      targetPageId: hostPageId,
      importedPagesNodes: confirmCurrent.data.importedPagesNodes,
      anchorPosition: { x: 100, y: 120 },
      historyManager: history,
      selectionEngine: selEngine,
    });
    assert.equal(placed.placed, true);
    assert.ok(placed.totalNodes >= 5);
    assert.equal(hostEngine.getPage(hostPageId).rootNodeIds.length, 1);

    // 1-step Undo removes the entire imported Web to Frame subtree cleanly
    assert.equal(history.canUndo(), true);
    history.undo();
    assert.equal(hostEngine.getPage(hostPageId).rootNodeIds.length, 0);

    // 1-step Redo restores the full subtree cleanly & saves cleanly with revision 1 -> 2
    assert.equal(history.canRedo(), true);
    history.redo();
    assert.equal(hostEngine.getPage(hostPageId).rootNodeIds.length, 1);

    const snapshotAfterRedo = JSON.parse(hostEngine.serializeDocument(hostDocId));
    const saveOk = await ownerA.apiJson(`/api/projects/${encodeURIComponent(hostProj.slug)}/document`, {
      method: 'PUT',
      json: { expectedRevision: 1, snapshot: snapshotAfterRedo },
    });
    assert.equal(saveOk.res.status, 200);
    assert.equal(saveOk.data.revision, 2);

    // Stale revision 1 now triggers 409 REVISION_CONFLICT
    const saveStale = await ownerA.apiJson(`/api/projects/${encodeURIComponent(hostProj.slug)}/document`, {
      method: 'PUT',
      json: { expectedRevision: 1, snapshot: snapshotAfterRedo },
    });
    assert.equal(saveStale.res.status, 409);

    // Verify atomic disk rollback check if confirmWebToFrameImport receives invalid folderId
    const badFolderPrev = await createWebToFramePreviewFromPackage({
      userId: rowA.id,
      rawPackage: simplePkg,
    });
    const assetsDir = `${process.env.STORAGE_DIR || `${sqlite.name}/../storage`}/assets`;
    const filesBeforeFail = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).length : 0;
    assert.throws(
      () => confirmWebToFrameImport({
        userId: rowA.id,
        previewId: badFolderPrev.previewId,
        mode: 'new-document',
        folderId: 'nonexistent-folder-id',
      }),
      (err) => err.code === 'FOLDER_NOT_FOUND',
    );
    const filesAfterFail = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).length : 0;
    assert.equal(filesAfterFail, filesBeforeFail);
    deleteWebToFramePreview({ userId: rowA.id, previewId: badFolderPrev.previewId });
    clearAllWebToFramePreviewSessions();
  });
});
