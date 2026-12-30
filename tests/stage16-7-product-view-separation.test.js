import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { getDatabase } from '../apps/server/src/database/client.js';
import {
  TestHttpClient,
  bootstrapAdminClient,
  extractUserUuidFromLocation,
  withIsolatedServer,
} from './helpers/testServer.js';

const STUDIO_LOGO = '/assets/hf-studio-logo.png';
const FRAME_LOGO = '/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png';

const STAGE_16_7_TEMPLATES = [
  'apps/web/views/pages/files.ejs',
  'apps/web/views/pages/products/frame.ejs',
  'apps/web/views/partials/workspace-create-menu.ejs',
  'apps/web/views/partials/workspace-explorer.ejs',
  'apps/web/views/partials/workspace-modals.ejs',
  'apps/web/views/partials/workspace-context-menus.ejs',
];

async function provisionStandardUser(adminClient, baseUrl, {
  username,
  email,
  displayName,
  password,
}) {
  const createRes = await adminClient.postForm('/admin/users/create', {
    username,
    email,
    displayName,
    role: 'user',
    temporaryPassword: `Init-${password}`,
  });
  assert.equal(createRes.status, 201);

  const client = new TestHttpClient(baseUrl);
  await client.refreshCsrf('/login');
  const loginRes = await client.postForm('/login', {
    identifier: username,
    password: `Init-${password}`,
  });
  assert.equal(loginRes.status, 302);
  const userUuid = extractUserUuidFromLocation(loginRes.headers.get('location') || '');
  assert.ok(userUuid, 'Expected user-scoped redirect location after login');
  client.setUserUuid(userUuid);
  await client.getHtml(client.workspaceUrls.settings);
  const pwRes = await client.postForm(client.workspaceUrls.settingsPassword, {
    currentPassword: `Init-${password}`,
    newPassword: password,
    confirmPassword: password,
  });
  assert.equal(pwRes.status, 200);
  return client;
}

test('Stage 16.7 static: view hierarchy, valid EJS includes, standalone frame.ejs, and strict CSP hygiene', () => {
  // 1. Expected directory layout exists and no placeholder product templates are created
  assert.equal(fs.existsSync(path.resolve('apps/web/views/pages/files.ejs')), true);
  assert.equal(fs.existsSync(path.resolve('apps/web/views/pages/products/frame.ejs')), true);
  for (const futureProd of ['cut', 'deck', 'sketch', 'doc']) {
    assert.equal(
      fs.existsSync(path.resolve(`apps/web/views/pages/products/${futureProd}.ejs`)),
      false,
      `Must not create placeholder template for ${futureProd}`,
    );
  }

  // 2. frame.ejs is standalone and does NOT include pages/files.ejs
  const frameSrc = fs.readFileSync(path.resolve('apps/web/views/pages/products/frame.ejs'), 'utf8');
  assert.doesNotMatch(frameSrc, /include\s*\([^)]*files\.ejs|include\s*\([^)]*pages\/files/, 'frame.ejs must not wrap pages/files.ejs');

  // 3. Every include() across Stage 16.7 templates resolves to a real .ejs file
  const includeRe = /include\(\s*['"]([^'"]+)['"]/g;
  for (const rel of STAGE_16_7_TEMPLATES) {
    const abs = path.resolve(rel);
    const src = fs.readFileSync(abs, 'utf8');
    let match;
    let count = 0;
    while ((match = includeRe.exec(src)) !== null) {
      count += 1;
      const target = match[1];
      const resolved = path.resolve(path.dirname(abs), target.endsWith('.ejs') ? target : `${target}.ejs`);
      assert.equal(fs.existsSync(resolved), true, `Broken EJS include "${target}" in ${rel} (resolved to ${resolved})`);
    }
    if (rel.includes('/pages/')) {
      assert.ok(count > 0, `Expected page template ${rel} to include shared layouts/partials`);
    }

    // 4. CSP hygiene: zero inline style= or on*= event handlers
    assert.doesNotMatch(src, /\bstyle\s*=/i, `${rel} must not contain inline style=`);
    assert.doesNotMatch(src, /\bon[a-z]+\s*=/i, `${rel} must not contain inline on*= handler`);
  }
});

test('Stage 16.7 integration: route-to-template mapping, locals, workspace features, auth, ownership, and CSP headers', async () => {
  const renders = [];
  const origRender = express.response.render;
  express.response.render = function patchedRender(view, options, callback) {
    renders.push({
      path: this.req?.originalUrl || this.req?.path || '',
      view,
      locals: options && typeof options === 'object' ? { ...options } : {},
    });
    return origRender.call(this, view, options, callback);
  };

  try {
    await withIsolatedServer(async ({ baseUrl }) => {
      const admin = await bootstrapAdminClient(baseUrl, {
        username: 'stage167admin',
        email: 'admin167@hf-studio.local',
        displayName: 'Stage 16.7 Admin',
        password: 'AdminPassword123!',
      });

      const alice = await provisionStandardUser(admin, baseUrl, {
        username: 'alice167',
        email: 'alice167@hf-studio.local',
        displayName: 'Alice Frame',
        password: 'AlicePassword123!',
      });
      const bob = await provisionStandardUser(admin, baseUrl, {
        username: 'bob167',
        email: 'bob167@hf-studio.local',
        displayName: 'Bob Private',
        password: 'BobPassword123!',
      });

      // Seed folders & projects
      const folderRes = await alice.apiJson('/api/folders', {
        method: 'POST',
        json: { name: 'Design Systems' },
      });
      assert.equal(folderRes.res.status, 201);
      const folder = folderRes.data.folder;

      const projAlphaRes = await alice.apiJson('/api/projects', {
        method: 'POST',
        json: { title: 'Alpha Frame Project', template: 'blank' },
      });
      assert.equal(projAlphaRes.res.status, 201);
      const projAlpha = projAlphaRes.data.project;

      const projBetaRes = await alice.apiJson('/api/projects', {
        method: 'POST',
        json: { title: 'Beta Frame Canvas', template: 'blank' },
      });
      assert.equal(projBetaRes.res.status, 201);
      const projBeta = projBetaRes.data.project;

      const bobProjRes = await bob.apiJson('/api/projects', {
        method: 'POST',
        json: { title: 'Bob Secret Frame' },
      });
      assert.equal(bobProjRes.res.status, 201);
      const bobProj = bobProjRes.data.project;

      // Insert a non-Frame deck record to prove strict filtering inside frame.ejs
      const { sqlite } = getDatabase();
      const fakeDeckId = 'doc_16700000-0000-4000-8000-000000000001';
      const now = Date.now();
      sqlite.prepare(
        `INSERT INTO documents (
          id, user_id, folder_id, slug, title, status, schema_version,
          active_page_id, metadata_json, revision, thumbnail_path,
          is_trashed, trashed_at, last_opened_at, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, 'draft', 1, NULL, ?, 1, NULL, 0, NULL, NULL, ?, ?)`,
      ).run(fakeDeckId, projAlpha.userId, fakeDeckId, 'Hidden Deck Spec', JSON.stringify({ product: 'deck' }), now, now);

      const snapshotTablesBefore = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((r) => r.name);

      const wsAlice = alice.workspaceUrls;
      const wsBob = bob.workspaceUrls;

      // 1. Unauthenticated redirects preserved on all user-scoped routes; legacy un-scoped /files/* returns 404
      for (const unauthUrl of [wsAlice.root, wsAlice.frame, wsAlice.frameBase, `${wsAlice.frameBase}/${projAlpha.urlId}`]) {
        const res = await fetch(`${baseUrl}${unauthUrl}`, { redirect: 'manual' });
        assert.equal(res.status, 302, `${unauthUrl} must redirect unauthenticated users`);
        assert.match(res.headers.get('location') || '', /^\/login\?next=/);
        assert.ok(res.headers.get('content-security-policy'), `${unauthUrl} must keep CSP header`);
      }
      for (const legacyUnauth of ['/files', '/files/frame', '/files/frame/']) {
        const res = await fetch(`${baseUrl}${legacyUnauth}`, { redirect: 'manual' });
        assert.equal(res.status, 404, `Legacy un-scoped ${legacyUnauth} must return 404`);
        assert.equal(res.headers.get('location'), null);
      }

      // 2. GET /files/:userId renders pages/files.ejs
      renders.length = 0;
      const filesRes = await alice.getHtml(wsAlice.root);
      assert.equal(filesRes.res.status, 200);
      assert.ok(filesRes.res.headers.get('content-security-policy'));
      assert.equal(renders.at(-1)?.view, 'pages/files');
      assert.equal(renders.at(-1)?.locals.isProductRoute, false);
      assert.ok(filesRes.text.includes('data-dropdown-id="workspace-product-filter"'));
      assert.ok(filesRes.text.includes('Alpha Frame Project'));
      assert.ok(filesRes.text.includes('Hidden Deck Spec'));
      assert.ok(!filesRes.text.includes('Bob Secret Frame'));
      assert.ok(filesRes.text.includes(STUDIO_LOGO));
      assert.ok(filesRes.text.includes(FRAME_LOGO));

      // 3. GET /files/:userId/frame/ renders pages/products/frame.ejs with full required locals
      renders.length = 0;
      const frameSlashRes = await alice.getHtml(wsAlice.frame);
      assert.equal(frameSlashRes.res.status, 200);
      assert.ok(frameSlashRes.res.headers.get('content-security-policy'));
      const frameRender = renders.at(-1);
      assert.equal(frameRender?.view, 'pages/products/frame');
      for (const key of [
        'title', 'heading', 'subtitle', 'view', 'activeFolder', 'breadcrumbs',
        'folders', 'hierarchyFolders', 'explorerFolders', 'projects',
        'trashedCount', 'sortOptions', 'activeSortMeta', 'filters',
        'studioBrand', 'studioProducts', 'productCounts', 'activeProductId',
        'activeProductMeta', 'isProductRoute',
      ]) {
        assert.ok(Object.prototype.hasOwnProperty.call(frameRender.locals, key), `Missing local "${key}" on frame.ejs`);
      }
      assert.equal(frameRender.locals.activeProductId, 'frame');
      assert.equal(frameRender.locals.isProductRoute, true);
      assert.equal(frameRender.locals.activeProductMeta.id, 'frame');
      assert.equal(frameRender.locals.heading, 'HF Frame');
      assert.ok(frameSlashRes.text.includes(FRAME_LOGO));
      assert.ok(frameSlashRes.text.includes(STUDIO_LOGO));
      assert.ok(frameSlashRes.text.includes('data-ws-product="frame"'));
      assert.ok(frameSlashRes.text.includes('data-ws-product-route="1"'));
      assert.ok(frameSlashRes.text.includes('data-dropdown-id="workspace-create"'));
      assert.ok(frameSlashRes.text.includes('data-dropdown-id="workspace-sort"'));
      assert.ok(frameSlashRes.text.includes('data-ws-layout-option="grid"'));
      assert.ok(frameSlashRes.text.includes('data-ws-layout-option="list"'));
      assert.ok(frameSlashRes.text.includes('data-ws-context-menu="project"'));
      assert.ok(frameSlashRes.text.includes('data-ws-context-menu="folder"'));
      assert.ok(frameSlashRes.text.includes('data-ws-context-menu="multi"'));
      assert.ok(frameSlashRes.text.includes('Design Systems'));
      assert.ok(frameSlashRes.text.includes('Alpha Frame Project'));
      assert.ok(frameSlashRes.text.includes('Beta Frame Canvas'));
      assert.ok(!frameSlashRes.text.includes('Hidden Deck Spec'), 'Non-Frame project must be excluded from /files/:userId/frame/');
      assert.ok(!frameSlashRes.text.includes('Bob Secret Frame'), 'Other user project must not leak into /files/:userId/frame/');
      assert.ok(!frameSlashRes.text.includes('data-dropdown-id="workspace-product-filter"'), 'Hub product filter dropdown must not appear on /files/:userId/frame/');

      // 4. GET /files/:userId/frame preserves trailing-slash behavior (200 OK -> pages/products/frame.ejs)
      renders.length = 0;
      const frameNoSlashRes = await alice.request(wsAlice.frameBase, { redirect: 'manual' });
      assert.equal(frameNoSlashRes.status, 200);
      assert.equal(renders.at(-1)?.view, 'pages/products/frame');

      // 5. Search, sort, and Grid/List work on /files/:userId/frame/
      const frameSearch = await alice.getHtml(`${wsAlice.frame}?q=Alpha&sort=name-desc&layout=list`);
      assert.equal(frameSearch.res.status, 200);
      assert.equal(renders.at(-1)?.view, 'pages/products/frame');
      assert.ok(frameSearch.text.includes('Filtered by &ldquo;Alpha&rdquo;'));
      assert.ok(frameSearch.text.includes('Alpha Frame Project'));
      assert.ok(!frameSearch.text.includes('Beta Frame Canvas'));
      assert.ok(frameSearch.text.includes('data-ws-project-list'));
      assert.ok(frameSearch.text.includes(`href="${wsAlice.frame}?layout=list&amp;sort=name-desc"`));
      assert.ok(frameSearch.text.includes(`href="${wsAlice.frame}?layout=grid&amp;sort=name-desc&amp;q=Alpha"`));

      // 6. GET /files/:userId/frame/:uuid still renders pages/index.ejs
      renders.length = 0;
      const editorRes = await alice.getHtml(`${wsAlice.frameBase}/${projAlpha.urlId}?from=${encodeURIComponent(wsAlice.frame)}`);
      assert.equal(editorRes.res.status, 200);
      assert.ok(editorRes.res.headers.get('content-security-policy'));
      assert.equal(renders.at(-1)?.view, 'pages/index');
      assert.ok(editorRes.text.includes('hf-frame-project-meta'));
      assert.ok(editorRes.text.includes(`"backToFilesUrl":"${wsAlice.frame}"`));

      // 7. Legacy /files/design/:uuid returns strict 404 (zero redirects); uppercase UUID normalizes cleanly
      const legacyDesign = await alice.request(`/files/design/${projAlpha.urlId}`, { redirect: 'manual' });
      assert.equal(legacyDesign.status, 404);
      assert.equal(legacyDesign.headers.get('location'), null);

      const upperUuid = projAlpha.urlId.toUpperCase();
      const upperRedirect = await alice.request(`${wsAlice.frameBase}/${upperUuid}`, { redirect: 'manual' });
      assert.equal(upperRedirect.status, 302);
      assert.equal(upperRedirect.headers.get('location'), `${wsAlice.frameBase}/${projAlpha.urlId}#`);

      // 8. Secondary user-scoped workspace routes render pages/files.ejs
      for (const route of [`${wsAlice.root}?product=frame`, wsAlice.recent, wsAlice.trash, folder.url, wsAlice.cut]) {
        renders.length = 0;
        const pageRes = await alice.getHtml(route);
        assert.equal(pageRes.res.status, 200, `${route} must return 200`);
        assert.equal(renders.at(-1)?.view, 'pages/files', `${route} must continue rendering pages/files.ejs`);
      }

      // 9. Strict user-scoped & ownership isolation: Bob gets 403 on Alice's workspace URL and 404 on Alice's project inside his own workspace
      const bobCrossWorkspace = await bob.request(`${wsAlice.frameBase}/${projAlpha.urlId}`);
      assert.equal(bobCrossWorkspace.status, 403);
      const bobCrossProject = await bob.request(`${wsBob.frameBase}/${projAlpha.urlId}`);
      assert.equal(bobCrossProject.status, 404);
      const bobFramePage = await bob.getHtml(wsBob.frame);
      assert.equal(bobFramePage.res.status, 200);
      assert.ok(bobFramePage.text.includes('Bob Secret Frame'));
      assert.ok(!bobFramePage.text.includes('Alpha Frame Project'));

      // 10. Error fallback on /files/:userId/frame/ renders pages/products/frame.ejs
      renders.length = 0;
      const errRes = await alice.postForm(wsAlice.newFolder, {
        name: '',
        parentId: '',
        returnTo: wsAlice.frame,
      });
      assert.ok(errRes.status >= 400 && errRes.status < 500);
      assert.equal(renders.at(-1)?.view, 'pages/products/frame');
      assert.equal(renders.at(-1)?.locals.isProductRoute, true);
      assert.equal(renders.at(-1)?.locals.activeProductId, 'frame');
      const errHtml = await errRes.text();
      assert.ok(errHtml.includes('data-ws-ssr-error'));

      // 11. Zero database schema change
      const snapshotTablesAfter = sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((r) => r.name);
      assert.deepEqual(snapshotTablesAfter, snapshotTablesBefore);

      // Keep reference to bobProj so unused warning never triggers
      assert.ok(bobProj.id);
    });
  } finally {
    express.response.render = origRender;
  }
});
