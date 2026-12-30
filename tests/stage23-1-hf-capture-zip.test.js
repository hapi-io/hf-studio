import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseZipArchive } from '../packages/editor-core/src/dev/zipBuilder.js';
import {
  buildHfCaptureZipArchive,
  getHfCaptureExtensionMeta,
} from '../apps/server/src/services/webToFrame/hfCaptureArchive.js';
import { TestHttpClient, withIsolatedServer } from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const EXT_DIR = path.join(ROOT_DIR, 'extensions', 'hf-capture');
const EXPECTED_FILES = [
  'hf-capture/manifest.json',
  'hf-capture/assets/icon-128.png',
  'hf-capture/assets/icon-16.png',
  'hf-capture/assets/icon-32.png',
  'hf-capture/assets/icon-48.png',
  'hf-capture/background/service-worker.js',
  'hf-capture/content/captureExtractor.js',
  'hf-capture/lib/packageBuilder.js',
  'hf-capture/popup/popup.css',
  'hf-capture/popup/popup.html',
  'hf-capture/popup/popup.js',
];

function readCanonicalManifest() {
  return JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8'));
}

test('Stage 23.1: hfCaptureArchive builds reproducible allowlisted MV3 ZIP matching manifest.json', () => {
  const manifest = readCanonicalManifest();
  const archiveA = buildHfCaptureZipArchive();
  const archiveB = buildHfCaptureZipArchive();

  assert.equal(archiveA.version, manifest.version);
  assert.equal(archiveA.manifestVersion, 3);
  assert.equal(archiveA.rootFolder, 'hf-capture');
  assert.equal(archiveA.fileName, `hf-capture-v${manifest.version}.zip`);
  assert.equal(archiveA.sha256, archiveB.sha256, 'ZIP archive must be byte-for-byte reproducible');
  assert.ok(archiveA.buffer.equals(archiveB.buffer));

  const computedHash = crypto.createHash('sha256').update(archiveA.buffer).digest('hex');
  assert.equal(archiveA.sha256, computedHash);
  assert.ok(archiveA.buffer[0] === 0x50 && archiveA.buffer[1] === 0x4b, 'ZIP must start with PK magic bytes');

  const meta = getHfCaptureExtensionMeta();
  assert.equal(meta.available, true);
  assert.equal(meta.version, manifest.version);
  assert.equal(meta.manifestVersion, 3);
  assert.equal(meta.fileName, archiveA.fileName);
  assert.equal(meta.downloadUrl, '/api/web-to-frame/hf-capture.zip');
  assert.equal(meta.sha256, archiveA.sha256);

  const parsedEntries = parseZipArchive(archiveA.buffer);
  const entryNames = parsedEntries.map((e) => e.name).sort();
  assert.deepEqual(entryNames, [...EXPECTED_FILES].sort());

  for (const name of entryNames) {
    assert.ok(name.startsWith('hf-capture/'), `Entry must reside inside hf-capture/: ${name}`);
    assert.ok(!name.includes('..'), `Entry must not contain traversal: ${name}`);
    assert.ok(!name.includes('node_modules'), `Entry must not include node_modules: ${name}`);
    assert.ok(!name.includes('.git'), `Entry must not include .git: ${name}`);
    assert.ok(!name.endsWith('README.md'), `Entry must exclude internal README.md: ${name}`);
    assert.ok(!/\.(test|spec|map|tmp|log|bak)$/i.test(name), `Entry must exclude dev/test file: ${name}`);
  }

  const archivedManifestEntry = parsedEntries.find((e) => e.name === 'hf-capture/manifest.json');
  assert.ok(archivedManifestEntry);
  const archivedManifest = JSON.parse(archivedManifestEntry.text);
  assert.equal(archivedManifest.manifest_version, 3);
  assert.equal(archivedManifest.version, manifest.version);
  assert.deepEqual(archivedManifest.permissions, ['activeTab', 'scripting', 'storage']);
  assert.equal(archivedManifest.host_permissions, undefined, 'Must not widen host_permissions');
});

test('Stage 23.1: ZIP extracts cleanly into hf-capture/ ready for Chrome/Edge Load unpacked', () => {
  const archive = buildHfCaptureZipArchive();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-capture-extract-'));
  try {
    const zipPath = path.join(tmpDir, archive.fileName);
    const outDir = path.join(tmpDir, 'extracted');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(zipPath, archive.buffer);

    execFileSync('python3', ['-m', 'zipfile', '-e', zipPath, outDir]);

    const extractedRoot = path.join(outDir, 'hf-capture');
    assert.ok(fs.statSync(extractedRoot).isDirectory());
    for (const rel of EXPECTED_FILES) {
      const target = path.join(outDir, rel);
      assert.ok(fs.existsSync(target), `Extracted file missing: ${rel}`);
      if (target.endsWith('.js')) {
        execFileSync(process.execPath, ['--check', target]);
      }
    }

    const extractedManifest = JSON.parse(
      fs.readFileSync(path.join(extractedRoot, 'manifest.json'), 'utf8')
    );
    assert.equal(extractedManifest.manifest_version, 3);
    assert.ok(fs.existsSync(path.join(extractedRoot, extractedManifest.background.service_worker)));
    assert.ok(fs.existsSync(path.join(extractedRoot, extractedManifest.action.default_popup)));
    assert.equal(fs.existsSync(path.join(extractedRoot, 'README.md')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Stage 23.1: public HTTP download endpoint serves safe ZIP headers, ETag 304, and status metadata', async () => {
  const manifest = readCanonicalManifest();
  await withIsolatedServer(async ({ baseUrl }) => {
    const client = new TestHttpClient(baseUrl);

    // Unauthenticated download succeeds with strict headers
    const zipRes = await client.request('/api/web-to-frame/hf-capture.zip');
    assert.equal(zipRes.status, 200);
    assert.equal(zipRes.headers.get('content-type'), 'application/zip');
    assert.equal(
      zipRes.headers.get('content-disposition'),
      `attachment; filename="hf-capture-v${manifest.version}.zip"`
    );
    assert.equal(zipRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(zipRes.headers.get('x-hf-capture-version'), manifest.version);
    const etag = zipRes.headers.get('etag');
    const shaHeader = zipRes.headers.get('x-hf-capture-sha256');
    assert.ok(etag && etag.length > 8);
    assert.ok(shaHeader && /^[0-9a-f]{64}$/.test(shaHeader));

    const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
    assert.equal(
      crypto.createHash('sha256').update(zipBytes).digest('hex'),
      shaHeader
    );
    const parsed = parseZipArchive(zipBytes);
    assert.deepEqual(parsed.map((e) => e.name).sort(), [...EXPECTED_FILES].sort());

    // Conditional request returns 304 Not Modified
    const cachedRes = await client.request('/api/web-to-frame/hf-capture.zip', {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(cachedRes.status, 304);

    // Traversal query attempts cannot read other repository files
    const traversalRes = await client.request('/api/web-to-frame/hf-capture.zip?file=../../package.json');
    assert.equal(traversalRes.status, 200);
    const traversalBytes = new Uint8Array(await traversalRes.arrayBuffer());
    assert.equal(
      crypto.createHash('sha256').update(traversalBytes).digest('hex'),
      shaHeader
    );

    // Direct access to arbitrary repo paths remains blocked
    const directPkgRes = await client.request('/api/web-to-frame/../../package.json');
    assert.ok(directPkgRes.status === 404 || directPkgRes.status === 400);

    // Compatibility & demo status endpoints return live version metadata matching manifest.json
    const compatRes = await client.request('/api/web-to-frame/compatibility');
    assert.equal(compatRes.status, 200);
    const compatData = await compatRes.json();
    assert.equal(compatData.hfCapture?.available, true);
    assert.equal(compatData.hfCapture?.version, manifest.version);
    assert.equal(compatData.hfCapture?.manifestVersion, 3);
    assert.equal(compatData.hfCapture?.downloadUrl, '/api/web-to-frame/hf-capture.zip');

    const demoStatusRes = await client.request('/api/demo/web-to-frame/status');
    assert.equal(demoStatusRes.status, 200);
    const demoStatusData = await demoStatusRes.json();
    assert.equal(demoStatusData.hfCapture?.available, true);
    assert.equal(demoStatusData.hfCapture?.version, manifest.version);

    // Demo HF Frame SSR includes Download HF Capture button & guide without requiring login
    const { res: demoPageRes, text: demoHtml } = await client.getHtml('/demo/frame');
    assert.equal(demoPageRes.status, 200);
    assert.ok(demoHtml.includes('data-wtf-download-ext'));
    assert.ok(demoHtml.includes('Download HF Capture'));
    assert.ok(demoHtml.includes('chrome://extensions'));
    assert.ok(demoHtml.includes('edge://extensions'));
  });
});

test('Stage 23.1: UI templates, client script, CSS, and setup guide meet CSP, version, and contract rules', () => {
  const sidebarEjs = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/views/partials/left-sidebar.ejs'), 'utf8');
  const webToFrameJs = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/js/editor/webToFrame.js'), 'utf8');
  const editorCss = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/css/editor.css'), 'utf8');
  const guideMd = fs.readFileSync(path.join(ROOT_DIR, 'docs/guides/HF-CAPTURE-SETUP.md'), 'utf8');

  // Strict CSP & existing Stage 14.7 / 19.4 contracts
  assert.ok(!/\bstyle\s*=/.test(sidebarEjs), 'left-sidebar.ejs must not have inline style attributes');
  assert.ok(!/\bon[a-z]+\s*=/i.test(sidebarEjs), 'left-sidebar.ejs must not have inline event handlers');
  assert.ok(!/\bReplace\b/.test(sidebarEjs), 'left-sidebar.ejs must keep Replace omitted');
  assert.ok(!/\bChromium\b/.test(sidebarEjs), 'left-sidebar.ejs must keep Chromium omitted');
  assert.ok(!/v1\.0\.0/.test(sidebarEjs), 'Extension version must come dynamically from manifest.json, not hardcoded');
  assert.ok(sidebarEjs.includes('#ico-download'));
  assert.ok(sidebarEjs.includes('data-wtf-download-ext'));
  assert.ok(sidebarEjs.includes('data-wtf-download-feedback'));
  assert.ok(sidebarEjs.includes('data-wtf-ext-guide'));
  assert.ok(sidebarEjs.includes('chrome://extensions'));
  assert.ok(sidebarEjs.includes('edge://extensions'));
  assert.ok(sidebarEjs.includes('not published on Chrome Web Store or Edge Add-ons'));
  assert.ok(sidebarEjs.includes('Stage 23'));

  // Client validates ZIP content type & PK magic bytes safely
  assert.ok(webToFrameJs.includes('handleDownloadExtension'));
  assert.ok(webToFrameJs.includes('application/zip'));
  assert.ok(webToFrameJs.includes('0x50') && webToFrameJs.includes('0x4b'));
  assert.ok(!/innerHTML/.test(webToFrameJs), 'webToFrame.js must not use innerHTML');

  // CSS defines mobile touch target & keeps Stage 23 trailing rule intact
  assert.ok(editorCss.includes('.wtf-download-btn'));
  assert.ok(editorCss.includes('.wtf-ext-feedback.is-error'));
  assert.ok(editorCss.includes('.wtf-ext-feedback.is-success'));

  // Single canonical guide updated (no duplicate setup guide)
  assert.ok(guideMd.includes('Download HF Capture'));
  assert.ok(guideMd.includes('/api/web-to-frame/hf-capture.zip'));
  assert.ok(guideMd.includes('chrome://extensions'));
  assert.ok(guideMd.includes('edge://extensions'));
  const guidesDir = fs.readdirSync(path.join(ROOT_DIR, 'docs/guides'));
  const captureGuides = guidesDir.filter((f) => /capture/i.test(f));
  assert.deepEqual(captureGuides, ['HF-CAPTURE-SETUP.md']);
});
