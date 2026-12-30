import test from 'node:test';
import assert from 'node:assert/strict';
import { getDatabase } from '../apps/server/src/database/client.js';
import { stripStaleLandingFragment } from '../apps/web/public/js/core/urlCleanup.js';
import {
  TestHttpClient,
  bootstrapAdminClient,
  provisionAndSignInUser,
  withIsolatedServer,
} from './helpers/testServer.js';

test('Stage 10.6.2 Refresh Preservation: all 9 authenticated routes return 200 with zero redirect & zero mutation on repeated GET/refresh', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const admin = await bootstrapAdminClient(baseUrl);

    const { data: folderRes } = await admin.apiJson('/api/folders', {
      method: 'POST',
      json: { name: 'Product Systems' },
    });
    const folder = folderRes.folder;

    const { data: projRes } = await admin.apiJson('/api/projects', {
      method: 'POST',
      json: { title: 'Dashboard Kit', folderId: folder.id, template: 'blank' },
    });
    const project = projRes.project;

    const { sqlite } = getDatabase();
    const initialDocCount = sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c;
    const initialRev = sqlite.prepare('SELECT revision FROM documents WHERE id = ?').get(project.id).revision;

    const escapedRecent = admin.workspaceUrls.recent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const routesToPreserve = [
      { path: admin.workspaceUrls.root, expected: /All Projects/ },
      { path: admin.workspaceUrls.recent, expected: /Recent/ },
      { path: admin.workspaceUrls.trash, expected: /Trash/ },
      { path: admin.workspaceUrls.settings, expected: /Account Settings/ },
      { path: folder.url, expected: /Product Systems/ },
      { path: project.editorUrl, expected: /Dashboard Kit/ },
      {
        path: `${project.editorUrl}?from=${encodeURIComponent(admin.workspaceUrls.recent)}`,
        expected: new RegExp(`"backToFilesUrl":"${escapedRecent}"`),
      },
      { path: '/admin', expected: /Admin Console/ },
      { path: '/admin/users', expected: /Users/ },
    ];

    // Direct GET + simulated refresh (manual redirect check proves zero redirect to /files/recent)
    for (const check of routesToPreserve) {
      for (let cycle = 1; cycle <= 2; cycle += 1) {
        const res = await admin.request(check.path, { redirect: 'manual' });
        assert.equal(res.status, 200, `${check.path} (cycle ${cycle}) must return HTTP 200, not redirect`);
        assert.equal(res.headers.get('location'), null, `${check.path} (cycle ${cycle}) must have no Location header`);
        assert.match(res.headers.get('cache-control') || '', /no-store/i);
        const html = await res.text();
        assert.match(html, check.expected, `${check.path} (cycle ${cycle}) must render expected page content`);
        assert.ok(html.includes('/static/js/core/urlCleanup.js'), `${check.path} must load urlCleanup.js`);
        assert.equal(html.includes('#capabilities'), false, `${check.path} must not contain #capabilities`);
      }
    }

    // Confirm GET /files/:userId/new and un-scoped /files/new return 404 and create no project or redirect
    const newFormRes = await admin.request(admin.workspaceUrls.newProject, { redirect: 'manual' });
    assert.equal(newFormRes.status, 404);
    assert.equal(newFormRes.headers.get('location'), null);

    // Zero duplicate documents and revision unchanged after repeated refreshes
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c, initialDocCount);
    assert.equal(sqlite.prepare('SELECT revision FROM documents WHERE id = ?').get(project.id).revision, initialRev);
  });
});

test('Stage 10.6.2 Auth, RBAC, Expired Session, Legacy 404 & No Redirect Loops', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const admin = await bootstrapAdminClient(baseUrl);
    const member = await provisionAndSignInUser(admin, baseUrl, {
      username: 'member1',
      email: 'member1@hf-fig.local',
      displayName: 'Member One',
      password: 'MemberPassword123!',
    });

    // 1. Authenticated user on GET / redirects once to /files/:userId/recent# (no loop)
    const rootRes = await admin.request('/', { redirect: 'manual' });
    assert.equal(rootRes.status, 302);
    assert.equal(rootRes.headers.get('location'), `${admin.workspaceUrls.recent}#`);
    const followRoot = await admin.request(admin.workspaceUrls.recent, { redirect: 'manual' });
    assert.equal(followRoot.status, 200);
    assert.equal(followRoot.headers.get('location'), null);

    // 2. Non-admin cannot access /admin or /admin/users (returns 403, not redirected)
    for (const adminPath of ['/admin', '/admin/users']) {
      const denied = await member.request(adminPath, { redirect: 'manual' });
      assert.equal(denied.status, 403, `Non-admin must get 403 on ${adminPath}`);
      assert.equal(denied.headers.get('location'), null);
    }

    // 3. Expired session redirects to /login?next=<encodedPath># (never /files/.../recent)
    const { sqlite } = getDatabase();
    const expiredClient = new TestHttpClient(baseUrl);
    await expiredClient.refreshCsrf('/login');
    await expiredClient.postForm('/login', {
      identifier: 'member1',
      password: 'MemberPassword123!',
    });
    const memberRow = sqlite.prepare('SELECT id FROM users WHERE username = ?').get('member1');
    const latestSession = sqlite
      .prepare('SELECT id FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(memberRow.id);
    sqlite.prepare('UPDATE user_sessions SET expires_at = ? WHERE id = ?').run(Date.now() - 5_000, latestSession.id);

    for (const p of [member.workspaceUrls.trash, member.workspaceUrls.settings]) {
      const res = await expiredClient.request(p, { redirect: 'manual' });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), `/login?next=${encodeURIComponent(p)}#`);
    }

    // 4. Legacy un-scoped project/design URLs strictly return 404 (no redirect); user-scoped canonical URL serves 200
    const now = Date.now();
    const legacyUuid = '00001062-0000-4000-8000-000000001062';
    const legacyId = `doc_${legacyUuid}`;
    const legacySlug = 'untitled-legacy-1062';
    sqlite
      .prepare(
        `INSERT INTO documents (id, user_id, slug, title, status, schema_version, active_page_id, metadata_json, revision, is_trashed, created_at, updated_at)
         VALUES (?, ?, ?, 'Legacy Doc', 'draft', 1, 'page_leg_1062', '{}', 2, 0, ?, ?)`,
      )
      .run(legacyId, memberRow.id, legacySlug, now, now);
    sqlite
      .prepare(
        `INSERT INTO pages (id, document_id, name, sort_order, background_color, nodes_json, metadata_json, created_at, updated_at)
         VALUES ('page_leg_1062', ?, 'Page 1', 0, '#3A3A3A', '[]', '{}', ?, ?)`,
      )
      .run(legacyId, now, now);

    const legacyRes = await member.request(`/files/project/${legacySlug}?from=${encodeURIComponent(member.workspaceUrls.trash)}`, { redirect: 'manual' });
    assert.equal(legacyRes.status, 404);
    assert.equal(legacyRes.headers.get('location'), null);

    const oldDesignRes = await member.request(`/files/design/${legacyUuid}?from=${encodeURIComponent(member.workspaceUrls.trash)}`, { redirect: 'manual' });
    assert.equal(oldDesignRes.status, 404);
    assert.equal(oldDesignRes.headers.get('location'), null);

    const canonicalRes = await member.request(`${member.workspaceUrls.frameBase}/${legacyUuid}?from=${encodeURIComponent(member.workspaceUrls.trash)}`, { redirect: 'manual' });
    assert.equal(canonicalRes.status, 200);
    assert.equal(canonicalRes.headers.get('location'), null);
    const canonicalHtml = await canonicalRes.text();
    assert.match(canonicalHtml, /Legacy Doc/);
    assert.ok(canonicalHtml.includes(`"backToFilesUrl":"${member.workspaceUrls.trash}"`));
    assert.equal(canonicalHtml.includes('class="topbar-back-link"'), false);

    // 5. Public landing page retains section anchors and omits urlCleanup.js
    const landingRes = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(landingRes.status, 200);
    const landingHtml = await landingRes.text();
    assert.ok(landingHtml.includes('href="#platform"'));
    assert.ok(landingHtml.includes('id="platform"'));
    assert.equal(landingHtml.includes('/static/js/core/urlCleanup.js'), false);
  });
});

test('Stage 10.6.2 Fragment Cleanup Preserves Pathname, Multi-Param Query Strings & Custom Fragments', () => {
  function runWithUrl(rawUrl) {
    const parsed = new URL(rawUrl);
    let replacedUrl = null;
    const mockWin = {
      location: {
        href: parsed.href,
        pathname: parsed.pathname,
        search: parsed.search,
        hash: parsed.hash,
      },
      history: {
        replaceState(_state, _title, url) {
          replacedUrl = url;
        },
      },
    };
    const changed = stripStaleLandingFragment(mockWin);
    return { changed, replacedUrl };
  }

  // Preserves exact pathname and multi-param query string when stripping #capabilities
  const res1 = runWithUrl('https://app.example/files/project/doc_abc123?from=%2Ffiles%2Frecent&view=design#capabilities');
  assert.equal(res1.changed, true);
  assert.equal(res1.replacedUrl, '/files/project/doc_abc123?from=%2Ffiles%2Frecent&view=design');

  // Preserves exact pathname and query string when stripping trailing empty #
  const res2 = runWithUrl('https://app.example/files/trash?q=logo&layout=list#');
  assert.equal(res2.changed, true);
  assert.equal(res2.replacedUrl, '/files/trash?q=logo&layout=list');

  // Does not touch custom fragments not on the landing-only list
  const res3 = runWithUrl('https://app.example/files/project/doc_abc123?from=%2Ffiles#layer-panel');
  assert.equal(res3.changed, false);
  assert.equal(res3.replacedUrl, null);
});
