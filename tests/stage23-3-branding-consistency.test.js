import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildHfCaptureZipArchive,
} from '../apps/server/src/services/webToFrame/hfCaptureArchive.js';
import { parseZipArchive } from '../packages/editor-core/src/dev/zipBuilder.js';
import {
  bootstrapAdminClient,
  withIsolatedServer,
} from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const STUDIO_LOGO = '/assets/hf-studio-logo.png';
const STUDIO_FAVICON_BUSTED = '/assets/hf-studio-logo.png?v=23.3.0';
const FRAME_LOGO = '/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png';

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${filePath} must be a valid PNG`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function extractHead(html) {
  const match = /<head>([\s\S]*?)<\/head>/i.exec(html);
  assert.ok(match, 'HTML must contain a <head> block');
  return match[1];
}

test('Stage 23.3: HF Capture manifest, popup, icons, and Web to Frame card use official HF Studio logo', () => {
  const extDir = path.join(ROOT_DIR, 'extensions', 'hf-capture');
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'HF Capture');
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'storage']);
  assert.equal(manifest.host_permissions, undefined);

  for (const size of [16, 32, 48, 128]) {
    const iconRel = manifest.icons?.[String(size)];
    assert.equal(iconRel, `assets/icon-${size}.png`, `manifest.icons[${size}] must point to assets/icon-${size}.png`);
    const dims = readPngSize(path.join(extDir, iconRel));
    assert.equal(dims.width, size, `${iconRel} width must equal ${size}`);
    assert.equal(dims.height, size, `${iconRel} height must equal ${size}`);
  }
  for (const size of [16, 32, 48]) {
    assert.equal(manifest.action?.default_icon?.[String(size)], `assets/icon-${size}.png`);
  }

  const popupHtml = fs.readFileSync(path.join(extDir, 'popup', 'popup.html'), 'utf8');
  assert.ok(popupHtml.includes('src="../assets/icon-48.png"'), 'Popup must display official HF Studio icon');
  assert.ok(popupHtml.includes('<strong>HF Capture</strong>'), 'Popup must retain HF Capture name');
  assert.ok(!popupHtml.includes('hfc-brand-dot'), 'Generic dot logo must be removed from popup');

  const popupCss = fs.readFileSync(path.join(extDir, 'popup', 'popup.css'), 'utf8');
  assert.ok(popupCss.includes('.hfc-brand-logo'));
  assert.ok(!popupCss.includes('.hfc-brand-dot'));
  assert.ok(popupCss.includes('@media (prefers-color-scheme: light)'), 'Popup must support light theme');

  const leftSidebar = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/views/partials/left-sidebar.ejs'), 'utf8');
  assert.ok(leftSidebar.includes('class="wtf-ext-logo"'), 'Web to Frame HF Capture card must render HF Studio logo');
  assert.ok(leftSidebar.includes(STUDIO_FAVICON_BUSTED));
  assert.ok(leftSidebar.includes('HF Capture Extension'));
  assert.doesNotMatch(leftSidebar, /\bstyle\s*=/i);

  const archive = buildHfCaptureZipArchive();
  const names = new Set(parseZipArchive(archive.buffer).map((e) => e.name));
  for (const size of [16, 32, 48, 128]) {
    assert.ok(names.has(`hf-capture/assets/icon-${size}.png`), `ZIP must bundle icon-${size}.png`);
  }
});

test('Stage 23.3: All /files/* pages use HF Studio favicon while HF Frame editor/share/player keep HF Frame favicon', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const admin = await bootstrapAdminClient(baseUrl, {
      username: 'stage233test',
      email: 'stage233@hf-studio.local',
      displayName: 'Stage 23.3 Test',
      password: 'AdminPassword123!',
    });

    const folderRes = await admin.apiJson('/api/folders', { method: 'POST', json: { name: 'Brand Folder' } });
    assert.equal(folderRes.res.status, 201);
    const folder = folderRes.data.folder;

    const projRes = await admin.apiJson('/api/projects', { method: 'POST', json: { title: 'Brand Canvas', template: 'blank' } });
    assert.equal(projRes.res.status, 201);
    const proj = projRes.data.project;

    const ws = admin.workspaceUrls;
    const filesRoutes = [
      `${ws.root}`,
      `${ws.root}?layout=grid`,
      `${ws.root}?layout=list`,
      `${ws.frame}`,
      `${ws.recent}`,
      `${ws.trash}`,
      `${ws.settings}`,
      folder.url,
    ];

    for (const route of filesRoutes) {
      const { res, text } = await admin.getHtml(route);
      assert.equal(res.status, 200, `${route} must return 200`);
      const head = extractHead(text);
      assert.ok(head.includes(`<link rel="icon" type="image/png" href="${STUDIO_FAVICON_BUSTED}" />`), `${route} must emit HF Studio favicon`);
      assert.ok(head.includes(`<link rel="shortcut icon" type="image/png" href="${STUDIO_FAVICON_BUSTED}" />`), `${route} must emit HF Studio shortcut icon`);
      assert.ok(head.includes(`<link rel="apple-touch-icon" href="${STUDIO_FAVICON_BUSTED}" />`), `${route} must emit HF Studio apple-touch-icon`);
      assert.ok(head.includes('<meta property="og:site_name" content="HF Studio" />'), `${route} og:site_name must be HF Studio`);
      assert.ok(head.includes(`<meta property="og:image" content="${STUDIO_LOGO}" />`), `${route} og:image must be HF Studio logo`);
      assert.ok(!head.includes(FRAME_LOGO), `${route} <head> must not contain HF Frame favicon/emblem`);
    }

    // HF Frame editor & demo must KEEP HF Frame favicon
    for (const editorRoute of [`${ws.frameBase}/${proj.urlId}`, '/demo/frame']) {
      const { res, text } = await admin.getHtml(editorRoute);
      assert.equal(res.status, 200, `${editorRoute} must return 200`);
      const head = extractHead(text);
      assert.ok(head.includes(`<link rel="icon" type="image/png" href="${FRAME_LOGO}" />`), `${editorRoute} must preserve HF Frame favicon`);
      assert.ok(head.includes('<meta property="og:site_name" content="HF Frame" />'), `${editorRoute} must preserve HF Frame site name`);
    }

    // Landing & docs remain HF Studio (check public / unauthenticated to avoid logged-in 302 redirect)
    for (const platformRoute of ['/', '/docs/web-to-frame']) {
      const res = await fetch(`${baseUrl}${platformRoute}`, { redirect: 'manual' });
      const text = await res.text();
      assert.equal(res.status, 200, `${platformRoute} must return 200`);
      const head = extractHead(text);
      assert.ok(head.includes(`<link rel="icon" type="image/png" href="${STUDIO_LOGO}" />`), `${platformRoute} must keep HF Studio favicon`);
    }
  });
});
