import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDatabase } from '../apps/server/src/database/client.js';
import {
  sanitizeNextUrl,
  sanitizeWorkspaceReturnUrl,
} from '../apps/server/src/middleware/auth.js';
import { updateManagedUser } from '../apps/server/src/services/adminService.js';
import { createEventBus } from '../apps/web/public/js/core/eventBus.js';
import {
  TestHttpClient,
  bootstrapAdminClient,
  provisionAndSignInUser,
  withIsolatedServer,
} from './helpers/testServer.js';

test('Stage 10.6 Redirect Sanitization: allows safe internal paths and blocks open redirects & dangerous URLs', () => {
  const sampleUserUuid = '11111111-1111-4111-8111-111111111111';
  const otherUserUuid = '22222222-2222-4222-8222-222222222222';
  const sampleFolderUuid = '33333333-3333-4333-8333-333333333333';
  const sampleDocUuid = '44444444-4444-4444-8444-444444444444';

  // Valid internal paths
  assert.equal(sanitizeNextUrl(`/files/${sampleUserUuid}`), `/files/${sampleUserUuid}`);
  assert.equal(sanitizeNextUrl(`/files/${sampleUserUuid}/recent`), `/files/${sampleUserUuid}/recent`);
  assert.equal(sanitizeNextUrl(`/files/${sampleUserUuid}/trash?layout=list`), `/files/${sampleUserUuid}/trash?layout=list`);
  assert.equal(sanitizeNextUrl(`/files/${sampleUserUuid}/folder/${sampleFolderUuid}`), `/files/${sampleUserUuid}/folder/${sampleFolderUuid}`);
  assert.equal(sanitizeNextUrl(`/files/${sampleUserUuid}/frame/${sampleDocUuid}?from=${encodeURIComponent(`/files/${sampleUserUuid}/recent`)}`), `/files/${sampleUserUuid}/frame/${sampleDocUuid}?from=${encodeURIComponent(`/files/${sampleUserUuid}/recent`)}`);
  assert.equal(sanitizeNextUrl('/admin/users'), '/admin/users');

  // Fragment stripped cleanly (prevents /#capabilities-like bounce)
  assert.equal(sanitizeNextUrl(`/files/${sampleUserUuid}/recent#capabilities`), `/files/${sampleUserUuid}/recent`);

  // Invalid / external / protocol-relative / control-char / disallowed auth routes rejected
  const badUrls = [
    '',
    '   ',
    null,
    undefined,
    '/',
    '/#capabilities',
    '/?foo=bar',
    'https://evil.example/files',
    'http://evil.example',
    '//evil.example/files',
    '/\\evil.example',
    '/%2f/evil.example',
    '/%2Fevil.example',
    '/%5cevil.example',
    'javascript:alert(1)',
    'data:text/html,hi',
    '/files\r\nSet-Cookie: evil=1',
    '/files\nLocation: https://evil.example',
    '/login',
    '/login?next=/files',
    '/logout',
    '/setup',
    '/api/projects',
  ];

  for (const bad of badUrls) {
    assert.equal(sanitizeNextUrl(bad, `/files/${sampleUserUuid}/recent`), `/files/${sampleUserUuid}/recent`, `Expected rejection for ${String(bad)}`);
  }

  // Workspace return URL strict whitelist (scoped to matching userId)
  const defaultWs = `/files/${sampleUserUuid}`;
  assert.equal(sanitizeWorkspaceReturnUrl(`/files/${sampleUserUuid}`, defaultWs, sampleUserUuid), `/files/${sampleUserUuid}`);
  assert.equal(sanitizeWorkspaceReturnUrl(`/files/${sampleUserUuid}/recent`, defaultWs, sampleUserUuid), `/files/${sampleUserUuid}/recent`);
  assert.equal(sanitizeWorkspaceReturnUrl(`/files/${sampleUserUuid}/recent?layout=list`, defaultWs, sampleUserUuid), `/files/${sampleUserUuid}/recent?layout=list`);
  assert.equal(sanitizeWorkspaceReturnUrl(`/files/${sampleUserUuid}/folder/${sampleFolderUuid}`, defaultWs, sampleUserUuid), `/files/${sampleUserUuid}/folder/${sampleFolderUuid}`);
  assert.equal(sanitizeWorkspaceReturnUrl(`/files/${sampleUserUuid}/trash/folder/${sampleFolderUuid}`, defaultWs, sampleUserUuid), `/files/${sampleUserUuid}/trash/folder/${sampleFolderUuid}`);
  assert.equal(sanitizeWorkspaceReturnUrl(`/files/${sampleUserUuid}/trash`, defaultWs, sampleUserUuid), `/files/${sampleUserUuid}/trash`);
  assert.equal(sanitizeWorkspaceReturnUrl(`/files/${otherUserUuid}/recent`, defaultWs, sampleUserUuid), defaultWs);
  assert.equal(sanitizeWorkspaceReturnUrl('/files/recent', defaultWs, sampleUserUuid), defaultWs);
  assert.equal(sanitizeWorkspaceReturnUrl('/', defaultWs, sampleUserUuid), defaultWs);
  assert.equal(sanitizeWorkspaceReturnUrl('/admin', defaultWs, sampleUserUuid), defaultWs);
  assert.equal(sanitizeWorkspaceReturnUrl('https://evil.example', defaultWs, sampleUserUuid), defaultWs);
  assert.equal(sanitizeWorkspaceReturnUrl(`/files/${sampleUserUuid}/frame/${sampleDocUuid}`, defaultWs, sampleUserUuid), defaultWs);
});

test('Stage 10.6 Auth Routing & Refresh Consistency: /, /login, return URLs, refresh across all pages & expired/disabled sessions', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    // 1. Unauthenticated visitor on / sees public landing page (no-store)
    const anonHome = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(anonHome.status, 200);
    assert.match(anonHome.headers.get('cache-control') || '', /no-store/i);
    const anonHomeHtml = await anonHome.text();
    assert.match(anonHomeHtml, /One Workspace\./);

    // 2a. Legacy un-scoped /files* paths strictly return 404 (no redirect to /login)
    for (const legacyPath of ['/files', '/files/recent', '/files/trash', '/files/settings']) {
      const legacyRes = await fetch(`${baseUrl}${legacyPath}`, { redirect: 'manual' });
      assert.equal(legacyRes.status, 404, `Expected strict 404 on un-scoped ${legacyPath}`);
      assert.equal(legacyRes.headers.get('location'), null);
    }

    // 2b. Unauthenticated access to user-scoped workspace & /admin redirects to /login with safe return URL
    const sampleUserUuid = '00000000-0000-4000-8000-000000000099';
    for (const protectedPath of [
      `/files/${sampleUserUuid}`,
      `/files/${sampleUserUuid}/recent`,
      `/files/${sampleUserUuid}/trash`,
      '/admin',
    ]) {
      const res = await fetch(`${baseUrl}${protectedPath}`, { redirect: 'manual' });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), `/login?next=${encodeURIComponent(protectedPath)}#`);
    }

    // Bootstrap admin
    const admin = await bootstrapAdminClient(baseUrl);
    const adminRecent = admin.workspaceUrls.recent;
    const adminTrash = admin.workspaceUrls.trash;

    // 3. Authenticated admin opening / redirects straight to /files/<uuid>/recent#
    const authHome = await admin.request('/', { redirect: 'manual' });
    assert.equal(authHome.status, 302);
    assert.equal(authHome.headers.get('location'), `${adminRecent}#`);
    assert.match(authHome.headers.get('cache-control') || '', /no-store/i);

    // 4. Fresh login with no next param -> /files/<uuid>/recent#
    const freshLogin = new TestHttpClient(baseUrl);
    await freshLogin.refreshCsrf('/login');
    const loginNoNext = await freshLogin.postForm('/login', {
      identifier: 'admin',
      password: 'AdminPass123!',
    });
    assert.equal(loginNoNext.status, 302);
    assert.equal(loginNoNext.headers.get('location'), `${adminRecent}#`);

    // 5. Login with valid own-user internal return URL honors it (with explicit empty fragment)
    const validNextClient = new TestHttpClient(baseUrl);
    await validNextClient.refreshCsrf(`/login?next=${encodeURIComponent(adminTrash)}`);
    const loginValidNext = await validNextClient.postForm('/login', {
      identifier: 'admin',
      password: 'AdminPass123!',
      next: adminTrash,
    });
    assert.equal(loginValidNext.status, 302);
    assert.equal(loginValidNext.headers.get('location'), `${adminTrash}#`);

    // 6. Login with malicious/external/protocol-relative return URL falls back to /files/<uuid>/recent#
    const evilNextClient = new TestHttpClient(baseUrl);
    await evilNextClient.refreshCsrf('/login?next=https%3A%2F%2Fevil.example');
    const loginEvilNext = await evilNextClient.postForm('/login', {
      identifier: 'admin',
      password: 'AdminPass123!',
      next: '//evil.example/phish',
    });
    assert.equal(loginEvilNext.status, 302);
    assert.equal(loginEvilNext.headers.get('location'), `${adminRecent}#`);

    // Create a folder and a project to test refresh consistency across every route
    const { data: folderRes } = await admin.apiJson('/api/folders', {
      method: 'POST',
      json: { name: 'UI Systems' },
    });
    const folder = folderRes.folder;

    const { data: projRes } = await admin.apiJson('/api/projects', {
      method: 'POST',
      json: { title: 'Untitled', folderId: folder.id, template: 'blank' },
    });
    const project = projRes.project;

    // 7. Refreshing each route renders that exact page with HTTP 200 and no landing-page Home link
    const pagesToRefresh = [
      { url: admin.workspaceUrls.root, pattern: /All Projects/ },
      { url: adminRecent, pattern: /Recent/ },
      { url: adminTrash, pattern: /Trash/ },
      { url: folder.url, pattern: /UI Systems/ },
      { url: project.editorUrl, pattern: /hf-frame-project-meta/ },
      { url: '/admin', pattern: /Admin Console/ },
      { url: '/admin/users', pattern: /Users/ },
    ];

    for (const check of pagesToRefresh) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const { res, text } = await admin.getHtml(check.url);
        assert.equal(res.status, 200, `${check.url} refresh #${attempt + 1} must return 200`);
        assert.match(res.headers.get('cache-control') || '', /no-store/i);
        assert.match(text, check.pattern, `${check.url} refresh #${attempt + 1} must keep active page`);
        assert.equal(text.includes('href="/#capabilities"'), false);
        assert.equal(text.includes('href="#capabilities"'), false);
        if (check.url.startsWith('/files') && !check.url.includes('/frame/')) {
          assert.equal(text.includes('>Home</a>'), false, 'Workspace sidebar must not link back to landing page');
        }
      }
    }

    // Opening project from Recent and Folder preserves exact backToFilesUrl
    const projectUrlId = project.urlId || project.id.replace(/^doc_/, '');
    const frameBase = admin.workspaceUrls.frameBase;
    const { text: recentHtml } = await admin.getHtml(adminRecent);
    assert.ok(
      recentHtml.includes(`${frameBase}/${projectUrlId}?from=${encodeURIComponent(adminRecent)}`),
      'Recent list must preserve ?from=/files/<uuid>/recent on project links',
    );
    const { text: editorFromRecent } = await admin.getHtml(
      `${frameBase}/${projectUrlId}?from=${encodeURIComponent(adminRecent)}`,
    );
    assert.equal(editorFromRecent.includes('class="topbar-back-link"'), false);
    assert.ok(editorFromRecent.includes(`"backToFilesUrl":"${adminRecent}"`));

    const folderFrom = folder.url;
    const { text: folderHtml } = await admin.getHtml(folderFrom);
    assert.ok(
      folderHtml.includes(`${frameBase}/${projectUrlId}?from=${encodeURIComponent(folderFrom)}`),
      'Folder view must preserve ?from=/files/<uuid>/folder/:uuid on project links',
    );
    const { text: editorFromFolder } = await admin.getHtml(
      `${frameBase}/${projectUrlId}?from=${encodeURIComponent(folderFrom)}`,
    );
    assert.equal(editorFromFolder.includes('class="topbar-back-link"'), false);
    assert.ok(editorFromFolder.includes(`"backToFilesUrl":"${folderFrom}"`));

    // Malicious ?from= is neutralized to safe default folder/files path
    const { text: editorBadFrom } = await admin.getHtml(
      `${frameBase}/${projectUrlId}?from=${encodeURIComponent('https://evil.example')}`,
    );
    assert.equal(editorBadFrom.includes('class="topbar-back-link"'), false);
    assert.ok(editorBadFrom.includes(`"backToFilesUrl":"${folderFrom}"`));

    // 8. Expired session cannot access protected pages or APIs
    const { sqlite } = getDatabase();
    const expiredClient = new TestHttpClient(baseUrl);
    await expiredClient.refreshCsrf('/login');
    await expiredClient.postForm('/login', {
      identifier: 'admin',
      password: 'AdminPass123!',
    });
    const adminRow = sqlite.prepare('SELECT id FROM users WHERE username = ?').get('admin');
    const latestSession = sqlite
      .prepare('SELECT id FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(adminRow.id);
    sqlite.prepare('UPDATE user_sessions SET expires_at = ? WHERE id = ?').run(Date.now() - 10_000, latestSession.id);

    const expiredWeb = await expiredClient.request(adminRecent, { redirect: 'manual' });
    assert.equal(expiredWeb.status, 302);
    assert.equal(expiredWeb.headers.get('location'), `/login?next=${encodeURIComponent(adminRecent)}#`);
    const expiredApi = await expiredClient.apiJson('/api/projects');
    assert.equal(expiredApi.res.status, 401);

    // 9. Disabled user cannot access protected pages with an existing session
    const userClient = await provisionAndSignInUser(admin, baseUrl, {
      username: 'tempuser',
      email: 'tempuser@hf-fig.local',
      displayName: 'Temp User',
      password: 'TempPassword123!',
    });
    const tempRow = sqlite.prepare('SELECT id FROM users WHERE username = ?').get('tempuser');
    updateManagedUser({ actorUserId: adminRow.id, targetUserId: tempRow.id, status: 'disabled' });
    const disabledWeb = await userClient.request(userClient.workspaceUrls.root, { redirect: 'manual' });
    assert.equal(disabledWeb.status, 302);
    assert.equal(disabledWeb.headers.get('location'), `/login?next=${encodeURIComponent(userClient.workspaceUrls.root)}#`);
  });
});

test('Stage 10.6 Permanent Project Identity: rename keeps URL stable, legacy routes return 404, isolation & autosave intact', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const admin = await bootstrapAdminClient(baseUrl);
    const alice = await provisionAndSignInUser(admin, baseUrl, {
      username: 'alice',
      email: 'alice@hf-fig.local',
      displayName: 'Alice',
      password: 'AlicePassword123!',
    });
    const bob = await provisionAndSignInUser(admin, baseUrl, {
      username: 'bob',
      email: 'bob@hf-fig.local',
      displayName: 'Bob',
      password: 'BobPassword123!',
    });

    // New project gets permanent doc_<uuid> URL independent of initial title "Untitled"
    const { res: createRes, data: created } = await alice.apiJson('/api/projects', {
      method: 'POST',
      json: { title: 'Untitled', template: 'blank' },
    });
    assert.equal(createRes.status, 201);
    const proj = created.project;
    assert.match(proj.id, /^doc_[0-9a-f-]+$/);
    const projUrlId = proj.id.replace(/^doc_/, '');
    assert.equal(proj.slug, proj.id);
    assert.equal(created.editorUrl, `${alice.workspaceUrls.frameBase}/${projUrlId}`);
    assert.equal(proj.editorUrl.includes('untitled'), false);

    // Rename project via form action -> title updates, permanent ID/slug/URL do NOT change
    await alice.getHtml(alice.workspaceUrls.root);
    const renameFormRes = await alice.postForm(`${alice.workspaceUrls.projectBase}/${proj.id}/rename`, {
      title: 'HF Brand System',
      returnTo: alice.workspaceUrls.recent,
    });
    assert.equal(renameFormRes.status, 302);
    assert.equal(renameFormRes.headers.get('location'), alice.workspaceUrls.recent);

    const { res: afterRenameRes, data: afterRename } = await alice.apiJson(`/api/projects/${proj.id}`);
    assert.equal(afterRenameRes.status, 200);
    assert.equal(afterRename.project.title, 'HF Brand System');
    assert.equal(afterRename.project.id, proj.id);
    assert.equal(afterRename.project.slug, proj.id);
    assert.equal(afterRename.project.editorUrl, `${alice.workspaceUrls.frameBase}/${projUrlId}`);
    // Stage 12.1: rename is a metadata mutation and does NOT increment content revision.
    assert.equal(afterRename.project.revision, 1);

    // Autosave keeps working seamlessly after rename using permanent ID URL
    const { res: saveRes, data: saved } = await alice.apiJson(`/api/projects/${proj.id}/document`, {
      method: 'PUT',
      json: {
        expectedRevision: afterRename.project.revision,
        snapshot: afterRename.document,
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saved.id, proj.id);
    assert.equal(saved.revision, 2);
    assert.equal(saved.editorUrl, `${alice.workspaceUrls.frameBase}/${projUrlId}`);

    // Seed a legacy project with old title-based slug (e.g. untitled-49bbdd22) owned by Alice
    const { sqlite } = getDatabase();
    const aliceRow = sqlite.prepare('SELECT id FROM users WHERE username = ?').get('alice');
    const now = Date.now();
    const legacyUuid = '00000000-0000-4000-8000-000000000001';
    const legacyId = `doc_${legacyUuid}`;
    const legacySlug = 'untitled-49bbdd22';
    sqlite
      .prepare(
        `INSERT INTO documents (id, user_id, slug, title, status, schema_version, active_page_id, metadata_json, revision, is_trashed, created_at, updated_at)
         VALUES (?, ?, ?, 'HF Project', 'draft', 1, 'page_legacy_1', '{}', 4, 0, ?, ?)`,
      )
      .run(legacyId, aliceRow.id, legacySlug, now, now);
    sqlite
      .prepare(
        `INSERT INTO pages (id, document_id, name, sort_order, background_color, nodes_json, metadata_json, created_at, updated_at)
         VALUES ('page_legacy_1', ?, 'Page 1', 0, '#3A3A3A', '[]', '{}', ?, ?)`,
      )
      .run(legacyId, now, now);

    const beforeDocCount = sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c;

    // Legacy un-scoped project URL strictly returns 404 (no redirect); user-scoped canonical URL serves 200
    const legacyWeb = await alice.request(`/files/project/${legacySlug}?from=${encodeURIComponent(alice.workspaceUrls.recent)}`, { redirect: 'manual' });
    assert.equal(legacyWeb.status, 404);
    assert.equal(legacyWeb.headers.get('location'), null);

    const legacyFrameWeb = await alice.request(`/files/frame/${legacyUuid}`, { redirect: 'manual' });
    assert.equal(legacyFrameWeb.status, 404);
    assert.equal(legacyFrameWeb.headers.get('location'), null);

    // Canonical user-scoped URL renders cleanly with saved data and zero duplicate rows created
    const { res: canonRes, text: canonHtml } = await alice.getHtml(`${alice.workspaceUrls.frameBase}/${legacyUuid}?from=${encodeURIComponent(alice.workspaceUrls.recent)}`);
    assert.equal(canonRes.status, 200);
    assert.match(canonHtml, /HF Project/);
    assert.match(canonHtml, />Saved<\/span>/);
    assert.equal(/Saved · r4/.test(canonHtml), false);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c, beforeDocCount);

    // API lookup still accepts legacy slug for backward compatibility
    const { res: legacyApiRes, data: legacyApi } = await alice.apiJson(`/api/projects/${legacySlug}`);
    assert.equal(legacyApiRes.status, 200);
    assert.equal(legacyApi.project.id, legacyId);
    assert.equal(legacyApi.project.editorUrl, `${alice.workspaceUrls.frameBase}/${legacyUuid}`);

    // Cross-user ownership isolation: Bob gets 403 on Alice's workspace scope and 404 on own scope / API
    assert.equal((await bob.request(`${alice.workspaceUrls.frameBase}/${projUrlId}`)).status, 403);
    assert.equal((await bob.request(`${bob.workspaceUrls.frameBase}/${projUrlId}`)).status, 404);
    assert.equal((await bob.request(`${bob.workspaceUrls.frameBase}/${legacyUuid}`)).status, 404);
    assert.equal((await bob.apiJson(`/api/projects/${proj.id}`)).res.status, 404);
    assert.equal((await bob.apiJson(`/api/projects/${legacySlug}`)).res.status, 404);
    assert.equal(
      (await bob.apiJson(`/api/projects/${proj.id}`, { method: 'PATCH', json: { title: 'Nope' } })).res.status,
      404,
    );
  });
});

test('Stage 10.6 Editor Exit Navigation: awaits flushIfNeeded() and returns to preserved workspace origin', async () => {
  const rawToolbar = await readFile(path.resolve('apps/web/public/js/components/toolbar.js'), 'utf8');
  const sharedUrl = pathToFileURL(path.resolve('packages/shared/src/index.js')).href;
  const dropdownUrl = pathToFileURL(path.resolve('apps/web/public/js/components/dropdown.js')).href;
  const bottomToolbarUrl = pathToFileURL(path.resolve('apps/web/public/js/components/bottomToolbar.js')).href;
  const shareUrlsUrl = pathToFileURL(path.resolve('apps/web/public/js/core/shareUrls.js')).href;
  const rewritten = rawToolbar
    .replace("'/packages/shared/src/index.js'", JSON.stringify(sharedUrl))
    .replace("'./dropdown.js'", JSON.stringify(dropdownUrl))
    .replace("'./bottomToolbar.js'", JSON.stringify(bottomToolbarUrl))
    .replace("'../core/shareUrls.js'", JSON.stringify(shareUrlsUrl));
  const dataUrl = `data:text/javascript;base64,${Buffer.from(rewritten).toString('base64')}`;
  const { initToolbar } = await import(dataUrl);

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  const menuListeners = {};
  const triggerEl = {
    setAttribute: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    focus: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 32, width: 100, height: 32 }),
  };
  const backMenuItem = {
    dataset: { menuAction: 'back-to-files' },
    textContent: 'Back to workspace files',
    getAttribute: () => null,
    disabled: false,
  };
  const menuEl = {
    hidden: true,
    dataset: {},
    style: {},
    classList: { contains: () => false, add: () => {}, remove: () => {} },
    querySelectorAll: () => [backMenuItem],
    addEventListener: (type, fn) => {
      menuListeners[type] = fn;
    },
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ width: 200, height: 120 }),
  };
  const dropdownEl = {
    dataset: { dropdownId: 'main-menu' },
    contains: () => false,
    querySelector: (sel) => {
      if (sel === '[data-menu-trigger]') return triggerEl;
      if (sel === '[data-dropdown-menu]') return menuEl;
      return null;
    },
  };
  const projectMetaEl = {
    textContent: JSON.stringify({
      id: 'doc_123',
      slug: 'doc-123',
      revision: 1,
      title: 'Initial',
      backToFilesUrl: '/files/f/fld_design_kit_abc',
    }),
  };

  globalThis.document = {
    getElementById: (id) => (id === 'hf-frame-project-meta' ? projectMetaEl : null),
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === '[data-component="dropdown"]' ? [dropdownEl] : []),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 720,
    location: { href: '/files/project/doc_123' },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    const events = [];
    const bus = createEventBus();
    const state = {
      activeTool: 'move',
      historyManager: { getHistoryState: () => ({ canUndo: false, canRedo: false }) },
      autosave: {
        flushIfNeeded: async (opts) => {
          events.push({ action: 'flush', opts });
          await new Promise((resolve) => setTimeout(resolve, 10));
          events.push({ action: 'flush-done' });
          return true;
        },
      },
    };

    initToolbar({ state, bus });
    assert.equal(typeof menuListeners.click, 'function');

    menuEl.hidden = false;
    menuListeners.click({
      preventDefault: () => {},
      target: {
        closest: (sel) => (sel.includes('menuitem') || sel.includes('data-menu-action') ? backMenuItem : null),
      },
    });
    assert.equal(globalThis.window.location.href, '/files/project/doc_123', 'Must wait for flush before navigating');

    await new Promise((resolve) => setTimeout(resolve, 35));
    assert.deepEqual(events, [
      { action: 'flush', opts: { keepalive: true } },
      { action: 'flush-done' },
    ]);
    assert.equal(globalThis.window.location.href, '/files/f/fld_design_kit_abc');
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
