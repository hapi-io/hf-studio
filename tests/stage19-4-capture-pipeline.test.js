import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  CAPTURE_PACKAGE_FORMAT,
  CAPTURE_PACKAGE_LIMITS,
  CAPTURE_PACKAGE_SCHEMA_VERSION,
  buildCapturePackage,
  computeSha256Hex,
  validateCapturePackage,
} from '../packages/editor-core/src/webToFrame/index.js';
import {
  buildHfCapturePackage,
  detectSensitivePageWarnings,
  sanitizeServerUrl,
} from '../extensions/hf-capture/lib/packageBuilder.js';
import { STUDIO_PRODUCTS } from '../packages/shared/src/products.js';
import { getDatabase } from '../apps/server/src/database/client.js';
import { clearAllWebToFramePreviewSessions } from '../apps/server/src/services/webToFrame/importService.js';
import { TestHttpClient, extractUserUuidFromText, withIsolatedServer } from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

// Minimal valid 1x1 PNG binary (base64)
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_PNG_BYTES = new Uint8Array(Buffer.from(TINY_PNG_BASE64, 'base64'));
const TINY_SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24" fill="#0d99ff"/></svg>';
const TINY_SVG_BASE64 = Buffer.from(TINY_SVG_TEXT, 'utf8').toString('base64');

async function makeSampleCapturePackage(overrides = {}) {
  const pngHash = await computeSha256Hex(TINY_PNG_BYTES);
  const svgBytes = new TextEncoder().encode(TINY_SVG_TEXT);
  const svgHash = await computeSha256Hex(svgBytes);

  const base = {
    sourceUrl: 'https://example.com/landing',
    pageTitle: 'Example Capture Page',
    adapter: { id: 'hf-capture-extension', version: '1.0.0', userAgent: 'TestAgent/1.0' },
    viewports: {
      desktop: {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
        finalUrl: 'https://example.com/landing',
        pageTitle: 'Example Capture Page',
        pageBackgroundColor: 'rgb(15, 23, 42)',
        rawDocumentHeight: 900,
        documentHeight: 900,
        truncatedHeight: false,
        domTruncated: false,
        screenshotDataUri: null,
        nodes: [
          {
            captureId: 'cap_1',
            parentCaptureId: '__ROOT__',
            tag: 'HEADER',
            idAttr: 'hero',
            className: 'hero-bar',
            alt: '',
            imageUrl: '',
            imageCandidates: [],
            zIndexNumeric: 1,
            rect: { x: 0, y: 0, width: 1440, height: 120 },
            styles: {
              display: 'flex',
              flexDirection: 'row',
              backgroundColor: 'rgb(30, 41, 59)',
              color: 'rgb(255, 255, 255)',
              fontFamily: 'Inter, sans-serif',
              fontSize: '20px',
              fontWeight: '700',
            },
            textRuns: [
              { text: 'Hello Capture', rect: { x: 32, y: 40, width: 180, height: 28 } },
            ],
          },
          {
            captureId: 'cap_2',
            parentCaptureId: 'cap_1',
            tag: 'IMG',
            idAttr: 'logo',
            className: '',
            alt: 'Brand',
            imageUrl: 'https://example.com/logo.png',
            imageCandidates: ['https://example.com/logo.png'],
            zIndexNumeric: 2,
            rect: { x: 24, y: 24, width: 64, height: 64 },
            styles: { display: 'block', objectFit: 'contain' },
            textRuns: [],
          },
        ],
        svgPayloads: [
          { svgKey: 'svg_1', markup: TINY_SVG_TEXT, width: 24, height: 24 },
        ],
        fontsDetected: ['Inter'],
        fontFaces: [],
        fontStylesheetUrls: [],
        loadedFontFamilies: [],
      },
      mobile: null,
    },
    assets: [
      {
        id: 'ext_ast_1',
        url: 'https://example.com/logo.png',
        fileName: 'logo.png',
        mimeType: 'image/png',
        byteSize: TINY_PNG_BYTES.length,
        sha256: pngHash,
        dataBase64: TINY_PNG_BASE64,
      },
      {
        id: 'ext_ast_2',
        url: 'https://example.com/badge.svg',
        fileName: 'badge.svg',
        mimeType: 'image/svg+xml',
        byteSize: svgBytes.length,
        sha256: svgHash,
        dataBase64: TINY_SVG_BASE64,
      },
    ],
    fonts: [],
    iframePlaceholders: [
      {
        captureId: 'cap_iframe_1',
        src: 'https://embed.example.org/widget',
        title: 'Embedded Widget',
        reason: 'Cross-origin iframe replaced with placeholder.',
        rect: { x: 40, y: 180, width: 320, height: 200 },
      },
    ],
    diagnostics: [
      { category: 'unsupported', code: 'IFRAME_PLACEHOLDER', message: 'Embedded iframe captured as placeholder.' },
    ],
    ...overrides,
  };

  return buildCapturePackage(base);
}

test('Stage 19.4 (A/B): Capture Package schema & authoritative validator enforce integrity and security', async () => {
  const validPkg = await makeSampleCapturePackage();
  assert.equal(validPkg.format, CAPTURE_PACKAGE_FORMAT);
  assert.equal(validPkg.schemaVersion, CAPTURE_PACKAGE_SCHEMA_VERSION);
  assert.notEqual(validPkg.format, 'hf-frame-demo-package');

  const ok = await validateCapturePackage(validPkg);
  assert.equal(ok.valid, true, JSON.stringify(ok.errors));
  assert.equal(ok.integrity.verified, true);
  assert.equal(ok.decodedAssets.length, 2);

  // Reject Demo document package (.hf-frame.json)
  const demoMismatch = await validateCapturePackage({ format: 'hf-frame-demo-package', schemaVersion: 1 });
  assert.equal(demoMismatch.valid, false);
  assert.equal(demoMismatch.errors[0].code, 'WRONG_PACKAGE_FORMAT');

  // Reject incompatible major schema version
  const badVer = await validateCapturePackage({ ...validPkg, schemaVersion: '2.0.0' });
  assert.equal(badVer.valid, false);
  assert.equal(badVer.errors[0].code, 'INCOMPATIBLE_SCHEMA_VERSION');

  // Reject tampered integrity SHA-256
  const tampered = JSON.parse(JSON.stringify(validPkg));
  tampered.sourceUrl = 'https://evil.example.com/other';
  const tamperedRes = await validateCapturePackage(tampered);
  assert.equal(tamperedRes.valid, false);
  assert.ok(tamperedRes.errors.some((e) => e.code === 'INTEGRITY_HASH_MISMATCH'));

  // Reject missing integrity hash
  const noHash = JSON.parse(JSON.stringify(validPkg));
  delete noHash.integrity;
  const noHashRes = await validateCapturePackage(noHash);
  assert.equal(noHashRes.valid, false);
  assert.ok(noHashRes.errors.some((e) => e.code === 'MISSING_INTEGRITY_HASH'));

  // Reject duplicate captureId
  const dupNodePkg = await makeSampleCapturePackage();
  dupNodePkg.viewports.desktop.nodes.push({ ...dupNodePkg.viewports.desktop.nodes[0] });
  const dupRes = await validateCapturePackage(dupNodePkg, { requireIntegrityHash: false });
  assert.equal(dupRes.valid, false);
  assert.ok(dupRes.errors.some((e) => e.code === 'DUPLICATE_NODE_ID'));

  // Reject cyclic parent chain
  const cyclicPkg = JSON.parse(JSON.stringify(validPkg));
  cyclicPkg.viewports.desktop.nodes[0].parentCaptureId = 'cap_2';
  cyclicPkg.viewports.desktop.nodes[1].parentCaptureId = 'cap_1';
  const cyclicRes = await validateCapturePackage(cyclicPkg, { requireIntegrityHash: false });
  assert.equal(cyclicRes.valid, false);
  assert.ok(cyclicRes.errors.some((e) => e.code === 'NODE_CYCLE_DETECTED'));

  // Reject excessive depth
  const deepNodes = [];
  for (let i = 0; i < CAPTURE_PACKAGE_LIMITS.MAX_DOM_DEPTH + 3; i += 1) {
    deepNodes.push({
      captureId: `d_${i}`,
      parentCaptureId: i === 0 ? '__ROOT__' : `d_${i - 1}`,
      tag: 'DIV',
      rect: { x: 0, y: 0, width: 100, height: 100 },
      styles: {},
      textRuns: [],
    });
  }
  const deepPkg = await makeSampleCapturePackage({
    viewports: {
      desktop: { ...validPkg.viewports.desktop, nodes: deepNodes, svgPayloads: [] },
      mobile: null,
    },
  });
  const deepRes = await validateCapturePackage(deepPkg);
  assert.equal(deepRes.valid, false);
  assert.ok(deepRes.errors.some((e) => e.code === 'NODE_DEPTH_EXCEEDED'));

  // Reject forbidden SCRIPT tag and dangerous CSS
  const badDomPkg = JSON.parse(JSON.stringify(validPkg));
  badDomPkg.viewports.desktop.nodes[0].tag = 'SCRIPT';
  badDomPkg.viewports.desktop.nodes[1].styles.backgroundImage = 'url(javascript:alert(1))';
  const badDomRes = await validateCapturePackage(badDomPkg, { requireIntegrityHash: false });
  assert.equal(badDomRes.valid, false);
  assert.ok(badDomRes.errors.some((e) => e.code === 'FORBIDDEN_DOM_TAG'));
  assert.ok(badDomRes.errors.some((e) => e.code === 'DANGEROUS_CSS_VALUE'));

  // Reject path traversal filename, fake PNG signature, and executable MZ payload
  const badAssetsPkg = JSON.parse(JSON.stringify(validPkg));
  badAssetsPkg.assets = [
    {
      id: 'bad_path',
      url: 'https://example.com/a.png',
      fileName: '../evil.png',
      mimeType: 'image/png',
      byteSize: TINY_PNG_BYTES.length,
      dataBase64: TINY_PNG_BASE64,
    },
    {
      id: 'bad_exec',
      url: 'https://example.com/b.png',
      fileName: 'b.png',
      mimeType: 'image/png',
      byteSize: 4,
      dataBase64: Buffer.from([0x4d, 0x5a, 0x90, 0x00]).toString('base64'),
    },
    {
      id: 'bad_svg',
      url: 'https://example.com/c.svg',
      fileName: 'c.svg',
      mimeType: 'image/svg+xml',
      byteSize: 40,
      dataBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64'),
    },
  ];
  const badAssetsRes = await validateCapturePackage(badAssetsPkg, { requireIntegrityHash: false });
  assert.equal(badAssetsRes.valid, false);
  assert.ok(badAssetsRes.errors.some((e) => e.code === 'PATH_TRAVERSAL_FILENAME'));
  assert.ok(badAssetsRes.errors.some((e) => e.code === 'EXECUTABLE_ASSET_REJECTED'));
  assert.ok(badAssetsRes.errors.some((e) => e.code === 'UNSAFE_SVG_CONTENT'));

  // Reject prototype pollution keys
  const polluted = JSON.parse('{"format":"hf-frame-capture-package","schemaVersion":"1.0.0","__proto__":{"polluted":true}}');
  const pollutedRes = await validateCapturePackage(polluted);
  assert.equal(pollutedRes.valid, false);
  assert.equal(pollutedRes.errors[0].code, 'FORBIDDEN_PROPERTY_KEY');
});

test('Stage 19.4 (C): HF Capture MV3 manifest uses minimal permissions and produces server-valid packages', async () => {
  const manifestPath = path.join(ROOT_DIR, 'extensions', 'hf-capture', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'HF Capture');
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.host_permissions, undefined);
  assert.ok(!manifest.permissions.includes('cookies'));
  assert.ok(!manifest.permissions.includes('tabs'));
  assert.ok(!manifest.permissions.includes('webRequest'));

  // Verify extension packageBuilder output passes authoritative server validator
  const sample = await makeSampleCapturePackage();
  const extPkg = await buildHfCapturePackage({
    sourceUrl: sample.sourceUrl,
    pageTitle: sample.pageTitle,
    desktop: sample.viewports.desktop,
    assets: sample.assets,
    iframePlaceholders: sample.iframePlaceholders,
    diagnostics: sample.diagnostics,
  });
  const check = await validateCapturePackage(extPkg);
  assert.equal(check.valid, true, JSON.stringify(check.errors));

  // Verify server URL check and sensitive page warnings
  assert.equal(sanitizeServerUrl('https://studio.example.com/').valid, true);
  assert.equal(sanitizeServerUrl('javascript:alert(1)').valid, false);
  assert.equal(sanitizeServerUrl('https://user:pass@studio.example.com').valid, false);

  const warnings = detectSensitivePageWarnings({ url: 'https://bank.example/checkout', hasPasswordField: true });
  assert.ok(warnings.length >= 2);
  assert.ok(warnings.some((w) => w.toLowerCase().includes('password')));

  // Verify core reconstruction & adapter modules do NOT depend on Chrome extension APIs
  const pureFiles = [
    'apps/server/src/services/webToFrame/captureAdapter.js',
    'apps/server/src/services/webToFrame/documentBuilder.js',
    'packages/editor-core/src/webToFrame/layoutReconstructor.js',
    'packages/editor-core/src/webToFrame/packageValidator.js',
  ];
  for (const rel of pureFiles) {
    const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.ok(!/\bchrome\.(?:runtime|tabs|scripting|storage)\b/.test(src), `${rel} must not use Chrome extension APIs`);
  }
});

test('Stage 19.4 (D/E/F/G): Zero-Chromium package ingestion, Demo isolation, landing cleanup, Demo selector, and login regression', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const client = new TestHttpClient(baseUrl);
    clearAllWebToFramePreviewSessions();

    // 1. Compatibility & status endpoints declare zero-Chromium standard mode
    const compatRes = await client.request('/api/web-to-frame/compatibility');
    assert.equal(compatRes.status, 200);
    const compat = await compatRes.json();
    assert.equal(compat.format, CAPTURE_PACKAGE_FORMAT);
    assert.equal(compat.schemaVersion, CAPTURE_PACKAGE_SCHEMA_VERSION);
    assert.equal(compat.chromiumRequired, false);
    assert.equal(compat.standardMode, 'capture-package');
    assert.equal(compat.zeroAi, true);

    // Verify compatibility response omits removed legacy server capture field
    assert.equal(compat.legacyServerCaptureAvailable, undefined);

    // 2. Public Landing page disclosures removed, header spacing fixed, Demo Product Selector wired
    const { res: landingRes, text: landingHtml } = await client.getHtml('/');
    assert.equal(landingRes.status, 200);
    assert.ok(!landingHtml.includes('id="architecture"'));
    assert.ok(!landingHtml.includes('href="#architecture"'));
    assert.ok(!landingHtml.includes('Self-hosted architecture'));
    assert.ok(!landingHtml.includes('HF_STUDIO_DB_PATH'));
    assert.ok(!landingHtml.includes('HF_STUDIO_STORAGE_DIR'));
    assert.ok(!landingHtml.includes('better-sqlite3'));
    assert.ok(!landingHtml.includes('Drizzle ORM'));
    assert.ok(!landingHtml.includes('HTML Canvas 2D'));
    assert.ok(!landingHtml.includes('/files/frame/:id'));
    assert.ok(!landingHtml.includes('HttpOnly cookies'));
    assert.ok(landingHtml.includes('data-stage="STAGE-19.4"'));
    assert.ok(landingHtml.includes('data-lp-demo-open'));
    assert.ok(landingHtml.includes('id="lp-demo-product-modal"'));
    assert.ok(landingHtml.includes('/assets/hf-studio-logo.png'));
    assert.ok(landingHtml.includes('/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png'));
    assert.ok(landingHtml.includes('Try Demo'));
    for (const monogram of ['CU', 'DE', 'SK', 'DO']) {
      assert.ok(landingHtml.includes(`>${monogram}<`), `Landing suite row missing monogram ${monogram}`);
    }
    assert.ok(!/<a[^>]+href="\/demo\/frame"[^>]*>\s*(?:Try\s+)?Live Demo\s*<\/a>/i.test(landingHtml));

    // Verify all STUDIO_PRODUCTS appear inside the Demo selector with only HF Frame enabled
    for (const product of STUDIO_PRODUCTS) {
      assert.ok(landingHtml.includes(`data-lp-demo-product="${product.id}"`), `Missing selector entry for ${product.id}`);
    }
    assert.ok(landingHtml.includes('href="/demo/frame"'));
    assert.ok(landingHtml.includes('Coming Soon'));

    // Verify header Demo/Login gap and UI3 Dark studio token alignment in landing.css
    const landingCss = fs.readFileSync(path.join(ROOT_DIR, 'apps', 'web', 'public', 'css', 'landing.css'), 'utf8');
    const headerActionsBlock = landingCss.match(/\.lp-header-actions\s*\{[^}]*\}/);
    assert.ok(headerActionsBlock && /gap\s*:\s*(?:10|12)px/.test(headerActionsBlock[0]), '.lp-header-actions must define gap spacing');
    assert.ok(landingCss.includes('--hf-fig-bg-app') || landingCss.includes('#1e1e1e'), 'landing.css must align with HF Studio UI3 Dark surface tokens');

    // Verify legacy Chromium capture engine is removed from disk & UI panel/JS
    assert.equal(
      fs.existsSync(path.join(ROOT_DIR, 'apps', 'server', 'src', 'services', 'webToFrame', 'captureEngine.js')),
      false,
      'Legacy captureEngine.js must be deleted',
    );
    const leftSidebarEjs = fs.readFileSync(path.join(ROOT_DIR, 'apps', 'web', 'views', 'partials', 'left-sidebar.ejs'), 'utf8');
    assert.ok(!/Legacy URL Capture/i.test(leftSidebarEjs));
    assert.ok(!leftSidebarEjs.includes('wtf-url-input'));
    assert.ok(!/Capture &amp; Preview URL|Capture & Preview URL/i.test(leftSidebarEjs));
    assert.ok(!/Chromium/i.test(leftSidebarEjs));
    assert.ok(leftSidebarEjs.includes('data-wtf-dropzone'));
    assert.ok(leftSidebarEjs.includes('Import Capture Package'));

    const wtfClientJs = fs.readFileSync(path.join(ROOT_DIR, 'apps', 'web', 'public', 'js', 'editor', 'webToFrame.js'), 'utf8');
    assert.ok(!wtfClientJs.includes('validateClientWebUrl'));
    assert.ok(!wtfClientJs.includes('handleFormSubmit'));
    assert.ok(!/\/api\/(?:demo\/)?web-to-frame\/preview['"`]/.test(wtfClientJs));
    assert.ok(!/Zero-Chromium/i.test(wtfClientJs));

    // 3. Demo package upload & packaging performs ZERO SQLite writes
    const { sqlite } = getDatabase();
    const countRows = () => ({
      docs: sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c,
      pages: sqlite.prepare('SELECT COUNT(*) AS c FROM pages').get().c,
      assets: sqlite.prepare('SELECT COUNT(*) AS c FROM assets').get().c,
      users: sqlite.prepare('SELECT COUNT(*) AS c FROM users').get().c,
    });
    const beforeDemo = countRows();

    const pkg = await makeSampleCapturePackage();
    await client.refreshCsrf('/');

    // Legacy server-side capture endpoint must return 404 (checked with valid CSRF so router is reached)
    const removedDemoPrev = await client.request('/api/demo/web-to-frame/preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({ url: 'https://example.com' }),
    });
    assert.equal(removedDemoPrev.status, 404);

    // Missing CSRF must be rejected
    const badCsrfRes = await client.request('/api/demo/web-to-frame/package-upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capturePackage: pkg }),
    });
    assert.equal(badCsrfRes.status, 403);

    // Valid Demo upload succeeds without Chromium
    const demoUpRes = await client.request('/api/demo/web-to-frame/package-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({ capturePackage: pkg }),
    });
    assert.equal(demoUpRes.status, 201);
    const demoPreview = await demoUpRes.json();
    assert.equal(demoPreview.sourceMode, 'capture-package');
    assert.equal(demoPreview.integrity?.verified, true);
    assert.ok(demoPreview.previewId);
    assert.ok(demoPreview.totals.nodeCount >= 1);
    assert.equal(demoPreview.totals.assetCount, 2);

    const demoPkgRes = await client.request('/api/demo/web-to-frame/package', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({ previewId: demoPreview.previewId }),
    });
    assert.equal(demoPkgRes.status, 200);
    const demoPayload = await demoPkgRes.json();
    assert.equal(demoPayload.mode, 'demo-package');
    assert.equal(demoPayload.assets.length, 2);
    assert.deepEqual(countRows(), beforeDemo, 'Demo capture package workflow must perform zero SQLite writes');

    // 4. Unauthenticated access to authenticated package endpoint returns 401
    const unauthPkgRes = await client.request('/api/web-to-frame/package', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({ capturePackage: pkg }),
    });
    assert.equal(unauthPkgRes.status, 401);

    // 5. Minimalist /login page keeps full auth structure, accessibility, and zero clutter
    const { res: loginRes, text: loginHtml } = await client.getHtml('/login');
    assert.equal(loginRes.status, 200);
    assert.ok(loginHtml.includes('action="/login"'));
    assert.ok(loginHtml.includes('name="_csrf"'));
    assert.ok(loginHtml.includes('name="next"'));
    assert.ok(loginHtml.includes('name="identifier"'));
    assert.ok(loginHtml.includes('name="password"'));
    assert.ok(loginHtml.includes('data-toggle-password="login-password"'));
    assert.ok(loginHtml.includes('data-toggle-icon'));
    assert.ok(loginHtml.includes('Sign in to HF Studio'));
    assert.ok(loginHtml.includes('Sign In'));
    assert.ok(loginHtml.includes('class="login-brand-link" href="/"'));
    assert.ok(loginHtml.includes('/assets/hf-studio-logo.png'));
    assert.ok(loginHtml.includes('aria-label="Username or email"'));
    assert.ok(loginHtml.includes('aria-label="Password"'));
    assert.ok(!loginHtml.includes('auth-topbar'));
    assert.ok(!/Back to Home/i.test(loginHtml));
    assert.ok(!/Continue with Google|Login with Google/i.test(loginHtml));
    assert.ok(!/<label\b/i.test(loginHtml));
    assert.ok(!/Reset password/i.test(loginHtml));
    assert.match(loginHtml, /No account\?\s*<a href="\/register">Create One<\/a>/);
    assert.ok(!/\sstyle\s*=/i.test(loginHtml));
    assert.ok(!/\son[a-z]+\s*=/i.test(loginHtml));
    assert.match(loginHtml, /\/static\/css\/site\.css\?v=[a-zA-Z0-9._-]+/, '/login must load cache-busted site.css');
    const loginSvgs = loginHtml.match(/<svg\b[^>]*>/gi) || [];
    assert.ok(loginSvgs.length >= 4, 'Expected inline SVG icons for fields and password toggle');
    for (const svgTag of loginSvgs) {
      assert.match(svgTag, /\bwidth="\d+"/, `SVG missing explicit width attribute: ${svgTag}`);
      assert.match(svgTag, /\bheight="\d+"/, `SVG missing explicit height attribute: ${svgTag}`);
    }

    // Bootstrap first admin account
    await client.refreshCsrf('/setup');
    const setupBody = new URLSearchParams({
      _csrf: client.csrfToken,
      username: 'owner194',
      email: 'owner194@example.com',
      displayName: 'Owner 19.4',
      password: 'StrongPassword!194',
      confirmPassword: 'StrongPassword!194',
    });
    const setupRes = await client.request('/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: setupBody.toString(),
    });
    assert.equal(setupRes.status, 302);
    const setupLanding = await client.getHtml(setupRes.headers.get('location') || '/admin');
    assert.equal(setupLanding.res.status, 200);
    const setupUuid = extractUserUuidFromText(setupLanding.text);
    assert.ok(setupUuid, 'Expected user UUID in setup landing page');
    client.setUserUuid(setupUuid);

    // Authenticated status check
    const statusRes = await client.request('/api/web-to-frame/status');
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.standardMode, 'capture-package');
    assert.equal(statusJson.chromiumRequired, false);
    assert.equal(statusJson.legacyServerCaptureAvailable, undefined);

    // Refresh CSRF after session creation
    await client.refreshCsrf(client.workspaceUrls.recent);

    const removedAuthPrev = await client.request('/api/web-to-frame/preview', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({ url: 'https://example.com' }),
    });
    assert.equal(removedAuthPrev.status, 404);

    // Cross-origin Origin rejected
    const crossOriginRes = await client.request('/api/web-to-frame/package', {
      method: 'POST',
      origin: 'https://evil.example.com',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({ capturePackage: pkg }),
    });
    assert.equal(crossOriginRes.status, 403);

    // Valid authenticated package upload & atomic confirm persist new document
    const authUpRes = await client.request('/api/web-to-frame/package', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({ capturePackage: pkg }),
    });
    assert.equal(authUpRes.status, 201);
    const authPreview = await authUpRes.json();
    assert.equal(authPreview.sourceMode, 'capture-package');
    assert.ok(authPreview.previewId);

    const confirmRes = await client.request('/api/web-to-frame/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({
        previewId: authPreview.previewId,
        mode: 'new-document',
        title: 'Stage 19.4 Imported Page',
      }),
    });
    assert.equal(confirmRes.status, 201);
    const confirmed = await confirmRes.json();
    assert.equal(confirmed.mode, 'new-document');
    assert.match(confirmed.editorUrl, new RegExp(`^/files/${setupUuid}/frame/[a-z0-9-]+$`, 'i'));
    assert.equal(confirmed.assetCount, 2);

    // Invalid tampered package returns 400
    const badPkg = JSON.parse(JSON.stringify(pkg));
    badPkg.pageTitle = 'Tampered Title';
    const rejectRes = await client.request('/api/web-to-frame/package', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': client.csrfToken,
      },
      body: JSON.stringify({ capturePackage: badPkg }),
    });
    assert.equal(rejectRes.status, 400);
    const rejectJson = await rejectRes.json();
    assert.equal(rejectJson.code, 'INTEGRITY_HASH_MISMATCH');

    clearAllWebToFramePreviewSessions();
  });
});
