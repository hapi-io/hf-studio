import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  bootstrapAdminClient,
  createAuthenticatedEditorProject,
  provisionAndSignInUser,
  TestHttpClient,
  withIsolatedServer,
} from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('Stage 19.7 Admin Console Redesign: all 11 admin routes load admin.css, preserve sidebar/topbar & exact ws-content, and stay CSP clean', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const superClient = await bootstrapAdminClient(baseUrl, {
      username: 'sa197',
      email: 'sa197@hf-studio.local',
      displayName: 'Super Admin 197',
    });

    // Seed a standard user, a registration request, a contact message, and a password recovery request
    await superClient.getHtml('/admin/users/create');
    const createRes = await superClient.postForm('/admin/users/create', {
      username: 'member197',
      email: 'member197@hf-studio.local',
      displayName: 'Member One Nine Seven',
      role: 'user',
    });
    assert.equal(createRes.status, 201);
    const createHtml = await createRes.text();
    assert.match(createHtml, /data-one-time-password-box/);
    assert.match(createHtml, /class="adm-secret-panel"/);
    assert.match(createHtml, /class="adm-secret-value"/);

    // Extract user ID from link in create response (UUID only, zero usr_ prefix)
    const userIdMatch = createHtml.match(/href="\/admin\/users\/((?!create")[^"/?#]+)"/);
    assert.ok(userIdMatch, 'Expected user detail link after creation');
    const memberId = userIdMatch[1];
    assert.equal(/^usr_/i.test(memberId), false, 'Admin user detail URL must not include usr_ prefix');
    assert.match(memberId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

    // Public registration request
    const regPage = await fetch(`${baseUrl}/register`);
    assert.equal(regPage.status, 200);
    const regHtml = await regPage.text();
    const regCookie = regPage.headers.getSetCookie?.() || [];
    const regCsrf = (regHtml.match(/name="_csrf" value="([^"]+)"/) || [])[1];
    const regToken = (regHtml.match(/name="_formToken" value="([^"]+)"/) || [])[1];
    await new Promise((r) => setTimeout(r, 950));
    const regSubmit = await fetch(`${baseUrl}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: baseUrl,
        Cookie: regCookie.map((c) => c.split(';')[0]).join('; '),
      },
      body: new URLSearchParams({
        _csrf: regCsrf,
        _formToken: regToken,
        displayName: 'Applicant 197',
        username: 'applicant197',
        email: 'applicant197@hf-studio.local',
        password: 'ValidPassword123!',
        confirmPassword: 'ValidPassword123!',
        website: '',
      }),
      redirect: 'manual',
    });
    assert.ok([200, 201, 302].includes(regSubmit.status));

    // Public contact message
    const contactPage = await fetch(`${baseUrl}/contact`);
    assert.equal(contactPage.status, 200);
    const contactHtml = await contactPage.text();
    const contactCookie = contactPage.headers.getSetCookie?.() || [];
    const contactCsrf = (contactHtml.match(/name="_csrf" value="([^"]+)"/) || [])[1];
    const contactToken = (contactHtml.match(/name="_formToken" value="([^"]+)"/) || [])[1];
    await new Promise((r) => setTimeout(r, 950));
    const contactSubmit = await fetch(`${baseUrl}/contact`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: baseUrl,
        Cookie: contactCookie.map((c) => c.split(';')[0]).join('; '),
      },
      body: new URLSearchParams({
        _csrf: contactCsrf,
        _formToken: contactToken,
        name: 'Sender 197',
        email: 'sender197@hf-studio.local',
        subject: 'Design Audit <script>alert(1)</script>',
        message: 'Testing Stage 19.7 escaping and detail layout.',
        company: '',
      }),
      redirect: 'manual',
    });
    assert.ok([200, 201, 302].includes(contactSubmit.status));

    // Public password recovery request
    const forgotPage = await fetch(`${baseUrl}/forgot-password`);
    assert.equal(forgotPage.status, 200);
    const forgotHtml = await forgotPage.text();
    const forgotCookie = forgotPage.headers.getSetCookie?.() || [];
    const forgotCsrf = (forgotHtml.match(/name="_csrf" value="([^"]+)"/) || [])[1];
    const forgotToken = (forgotHtml.match(/name="_formToken" value="([^"]+)"/) || [])[1];
    await new Promise((r) => setTimeout(r, 950));
    const forgotSubmit = await fetch(`${baseUrl}/forgot-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: baseUrl,
        Cookie: forgotCookie.map((c) => c.split(';')[0]).join('; '),
      },
      body: new URLSearchParams({
        _csrf: forgotCsrf,
        _formToken: forgotToken,
        email: 'member197@hf-studio.local',
        company: '',
      }),
      redirect: 'manual',
    });
    assert.ok([200, 201, 302].includes(forgotSubmit.status));

    // Resolve seeded detail IDs from list pages
    const { text: regListHtml } = await superClient.getHtml('/admin/registration-requests?status=all');
    const regId = (regListHtml.match(/href="\/admin\/registration-requests\/([^"/?#]+)"/) || [])[1];
    assert.ok(regId, 'Expected seeded registration request ID');

    const { text: msgListHtml } = await superClient.getHtml('/admin/messages');
    const msgId = (msgListHtml.match(/href="\/admin\/messages\/([^"/?#]+)"/) || [])[1];
    assert.ok(msgId, 'Expected seeded contact message ID');

    const { text: recListHtml } = await superClient.getHtml('/admin/password-recovery-requests');
    const recId = (recListHtml.match(/href="\/admin\/password-recovery-requests\/([^"/?#]+)"/) || [])[1];
    assert.ok(recId, 'Expected seeded password recovery request ID');

    const routes = [
      '/admin',
      '/admin/users',
      '/admin/users/create',
      `/admin/users/${memberId}`,
      '/admin/super-admins',
      '/admin/registration-requests',
      `/admin/registration-requests/${regId}`,
      '/admin/messages',
      `/admin/messages/${msgId}`,
      '/admin/password-recovery-requests',
      `/admin/password-recovery-requests/${recId}`,
    ];

    for (const route of routes) {
      const { res, text: html } = await superClient.getHtml(route);
      assert.equal(res.status, 200, `${route} should return 200 OK`);

      // Scoped admin stylesheet loaded
      assert.match(html, /href="\/static\/css\/admin\.css\?v=19\.7\.2"/, `${route} must load admin.css?v=19.7.2`);
      // Exact preserved shell, sidebar, topbar, and ws-content contract
      assert.ok(html.includes('class="workspace-shell"'), `${route} must keep .workspace-shell`);
      assert.ok(html.includes('class="ws-sidebar"'), `${route} must keep .ws-sidebar`);
      assert.ok(html.includes('class="ws-header"'), `${route} must keep .ws-header`);
      assert.ok(html.includes('class="ws-content"'), `${route} must keep exact class="ws-content"`);
      assert.ok(html.includes('class="adm-container'), `${route} must render inside .adm-container`);

      // Zero legacy admin panel classes or segmented tabs inside ws-content
      const wsContent = html.slice(html.indexOf('class="ws-content"'));
      for (const legacy of ['admin-panel', 'admin-stats-grid', 'admin-super-banner', 'status-tag', 'secret-reveal-box', 'admin-secret-box']) {
        assert.equal(wsContent.includes(legacy), false, `${route} must not contain legacy class "${legacy}"`);
      }
      assert.equal(/\badm-tabs?\b/.test(wsContent), false, `${route} must not contain segmented tab classes`);

      // CSP & inline hygiene
      assert.equal(/\sstyle="/i.test(html), false, `${route} must have zero inline style=`);
      assert.equal(/\son[a-z]+="/i.test(html), false, `${route} must have zero inline event handlers`);
      const csp = res.headers.get('content-security-policy') || '';
      assert.match(csp, /script-src 'self'/);
      assert.equal(csp.includes('unsafe-inline'), false);
    }

    // Verify XSS escaping on contact message detail
    const { text: msgDetailHtml } = await superClient.getHtml(`/admin/messages/${msgId}`);
    assert.equal(msgDetailHtml.includes('<script>alert(1)</script>'), false);
    assert.ok(msgDetailHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(msgDetailHtml.includes('class="admin-message-body"'));

    // Verify confirm overlay & scripts present on registration list, messages list, message detail, super-admins
    for (const overlayRoute of [
      '/admin/super-admins',
      '/admin/registration-requests',
      '/admin/messages',
      `/admin/messages/${msgId}`,
    ]) {
      const { text: ovHtml } = await superClient.getHtml(overlayRoute);
      assert.ok(ovHtml.includes('data-admin-confirm-overlay'), `${overlayRoute} must include confirm dialog overlay`);
      assert.ok(ovHtml.includes('/static/js/pages/admin.js?v=19.7.2'), `${overlayRoute} must load admin.js?v=19.7.2`);
    }

    // Verify non-admin pages do NOT load admin.css
    const { text: filesHtml } = await superClient.getHtml(superClient.workspaceUrls.root);
    assert.equal(filesHtml.includes('/static/css/admin.css'), false, 'workspace root must NOT load admin.css');
    const { text: settingsHtml } = await superClient.getHtml(superClient.workspaceUrls.settings);
    assert.equal(settingsHtml.includes('/static/css/admin.css'), false, 'workspace settings must NOT load admin.css');
    const landingRes = await fetch(`${baseUrl}/`);
    const landingHtml = await landingRes.text();
    assert.equal(landingHtml.includes('/static/css/admin.css'), false, '/ must NOT load admin.css');

    // Verify admin.css static endpoint resolves 200 OK
    const cssRes = await fetch(`${baseUrl}/static/css/admin.css?v=19.7.2`);
    assert.equal(cssRes.status, 200);
    const cssText = await cssRes.text();
    assert.match(cssText, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });
});

test('Stage 19.7 Refinement: custom dropdown toolbars, rightmost search, zero Apply/tabs, and real backend SQL filtering', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const superClient = await bootstrapAdminClient(baseUrl, {
      username: 'sa_filter_root',
      email: 'sa_filter_root@hf-studio.local',
      displayName: 'Root Super Admin',
    });

    // Seed diverse accounts: active admin, disabled user, active user with literal underscore
    await superClient.getHtml('/admin/users/create');
    const r1 = await superClient.postForm('/admin/users/create', {
      username: 'alpha_admin',
      email: 'alpha_admin@hf-studio.local',
      displayName: 'Alpha Admin',
      role: 'admin',
    });
    assert.equal(r1.status, 201);

    const r2 = await superClient.postForm('/admin/users/create', {
      username: 'beta_user',
      email: 'beta_user@hf-studio.local',
      displayName: 'Beta Member',
      role: 'user',
    });
    assert.equal(r2.status, 201);
    const r2Html = await r2.text();
    const betaId = (r2Html.match(/href="\/admin\/users\/((?!create")[^"/?#]+)"/) || [])[1];
    assert.ok(betaId);

    const r3 = await superClient.postForm('/admin/users/create', {
      username: 'gamma_user',
      email: 'gamma_user@hf-studio.local',
      displayName: 'Gamma Active',
      role: 'user',
    });
    assert.equal(r3.status, 201);

    // Disable beta_user so status filter has both active & disabled rows
    const disableRes = await superClient.postForm(`/admin/users/${betaId}`, {
      username: 'beta_user',
      email: 'beta_user@hf-studio.local',
      displayName: 'Beta Member',
      role: 'user',
      status: 'disabled',
    });
    assert.ok([200, 302].includes(disableRes.status));

    // Seed registration request, contact message, recovery request
    const regPage = await fetch(`${baseUrl}/register`);
    const regHtml = await regPage.text();
    const regCookie = (regPage.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
    const regCsrf = (regHtml.match(/name="_csrf" value="([^"]+)"/) || [])[1];
    const regToken = (regHtml.match(/name="_formToken" value="([^"]+)"/) || [])[1];
    await new Promise((r) => setTimeout(r, 950));
    await fetch(`${baseUrl}/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl, Cookie: regCookie },
      body: new URLSearchParams({
        _csrf: regCsrf,
        _formToken: regToken,
        displayName: 'Pending Applicant',
        username: 'pending_app',
        email: 'pending_app@hf-studio.local',
        password: 'ValidPassword123!',
        confirmPassword: 'ValidPassword123!',
        website: '',
      }),
      redirect: 'manual',
    });

    const contactPage = await fetch(`${baseUrl}/contact`);
    const contactHtml = await contactPage.text();
    const contactCookie = (contactPage.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
    const contactCsrf = (contactHtml.match(/name="_csrf" value="([^"]+)"/) || [])[1];
    const contactToken = (contactHtml.match(/name="_formToken" value="([^"]+)"/) || [])[1];
    await new Promise((r) => setTimeout(r, 950));
    await fetch(`${baseUrl}/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl, Cookie: contactCookie },
      body: new URLSearchParams({
        _csrf: contactCsrf,
        _formToken: contactToken,
        name: 'Elena Support',
        email: 'elena@hf-studio.local',
        subject: 'Filter Verification Subject',
        message: 'Unique token filtercheck_xyz inside message body.',
        company: '',
      }),
      redirect: 'manual',
    });

    const forgotPage = await fetch(`${baseUrl}/forgot-password`);
    const forgotHtml = await forgotPage.text();
    const forgotCookie = (forgotPage.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
    const forgotCsrf = (forgotHtml.match(/name="_csrf" value="([^"]+)"/) || [])[1];
    const forgotToken = (forgotHtml.match(/name="_formToken" value="([^"]+)"/) || [])[1];
    await new Promise((r) => setTimeout(r, 950));
    await fetch(`${baseUrl}/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl, Cookie: forgotCookie },
      body: new URLSearchParams({
        _csrf: forgotCsrf,
        _formToken: forgotToken,
        email: 'gamma_user@hf-studio.local',
        company: '',
      }),
      redirect: 'manual',
    });

    // Validate toolbar contract across all 5 filterable pages
    const filterableRoutes = [
      '/admin/users',
      '/admin/registration-requests',
      '/admin/messages',
      '/admin/password-recovery-requests',
      '/admin/super-admins',
    ];

    for (const route of filterableRoutes) {
      const { res, text: html } = await superClient.getHtml(route);
      assert.equal(res.status, 200, `${route} should return 200`);
      assert.equal(res.headers.get('cache-control'), 'no-store', `${route} must send Cache-Control: no-store`);
      assert.ok(html.includes('data-admin-filter-toolbar'), `${route} must render reusable filter toolbar`);
      assert.ok(html.includes('data-admin-results'), `${route} must wrap results in [data-admin-results]`);
      assert.ok(html.includes('data-admin-count'), `${route} must include [data-admin-count]`);
      assert.ok(html.includes('/static/js/pages/admin.js?v=19.7.2'), `${route} must load admin.js?v=19.7.2`);

      const formStart = html.indexOf('data-admin-filter-toolbar');
      const formEnd = html.indexOf('</form>', formStart);
      const toolbarHtml = html.slice(formStart, formEnd);

      assert.equal(toolbarHtml.includes('adm-tabs'), false, `${route} toolbar must NOT use segmented tabs`);
      assert.equal(/<select[\s>]/i.test(toolbarHtml), false, `${route} toolbar must NOT use native <select>`);
      assert.equal(/type="submit"/i.test(toolbarHtml), false, `${route} toolbar must NOT have Apply/Filter submit button`);
      assert.ok(toolbarHtml.includes('data-component="custom-dropdown"'), `${route} must use custom-dropdown`);
      assert.ok(toolbarHtml.includes('role="combobox"'), `${route} must expose combobox role`);
      assert.ok(toolbarHtml.includes('role="listbox"'), `${route} must expose listbox role`);
      assert.ok(toolbarHtml.includes('aria-selected="true"'), `${route} must expose selected option indicator`);
      assert.ok(toolbarHtml.includes('data-admin-search-clear'), `${route} must include search clear button`);

      const searchIdx = toolbarHtml.indexOf('data-admin-search-input');
      const firstDropdownIdx = toolbarHtml.indexOf('data-component="custom-dropdown"');
      assert.ok(searchIdx >= 0 && firstDropdownIdx > searchIdx, `${route} search must appear leftmost before all filter dropdowns`);
    }

    // Combined backend filtering on /admin/users
    const { text: combinedUsersHtml } = await superClient.getHtml('/admin/users?role=user&status=disabled&q=beta');
    assert.ok(combinedUsersHtml.includes('@beta_user'));
    assert.equal(combinedUsersHtml.includes('@gamma_user'), false);
    assert.equal(combinedUsersHtml.includes('@alpha_admin'), false);
    assert.match(combinedUsersHtml, /<strong>1<\/strong>\s*account shown/);

    // Invalid params safely normalized (no error, no privilege leak)
    const { res: invalidUsersRes, text: invalidUsersHtml } = await superClient.getHtml('/admin/users?role=root&status=hacked');
    assert.equal(invalidUsersRes.status, 200);
    assert.match(invalidUsersHtml, /<strong>4<\/strong>\s*accounts shown/);

    // Parameterized SQL injection & LIKE wildcard safety
    const { text: sqliHtml } = await superClient.getHtml(`/admin/users?q=${encodeURIComponent("' OR 1=1 --")}`);
    assert.match(sqliHtml, /<strong>0<\/strong>\s*accounts shown/);
    const { text: wildcardHtml } = await superClient.getHtml(`/admin/users?q=${encodeURIComponent('%%')}`);
    assert.match(wildcardHtml, /<strong>0<\/strong>\s*accounts shown/);
    const { text: underscoreHtml } = await superClient.getHtml(`/admin/users?q=${encodeURIComponent('beta_u')}`);
    assert.ok(underscoreHtml.includes('@beta_user'));
    assert.equal(underscoreHtml.includes('@gamma_user'), false);

    // Registration requests combined filter + search
    const { text: regFiltered } = await superClient.getHtml('/admin/registration-requests?status=pending&q=pending_app');
    assert.ok(regFiltered.includes('@pending_app'));
    assert.match(regFiltered, /<strong>1<\/strong>\s*request shown/);
    const { text: regApprovedEmpty } = await superClient.getHtml('/admin/registration-requests?status=approved&q=pending_app');
    assert.equal(regApprovedEmpty.includes('@pending_app'), false);
    assert.match(regApprovedEmpty, /<strong>0<\/strong>\s*requests shown/);

    // Contact messages searches message body + status combined
    const { text: msgBodyMatch } = await superClient.getHtml('/admin/messages?status=unread&q=filtercheck_xyz');
    assert.ok(msgBodyMatch.includes('Filter Verification Subject'));
    assert.match(msgBodyMatch, /<strong>1<\/strong>\s*message shown/);
    const { text: msgReadEmpty } = await superClient.getHtml('/admin/messages?status=read&q=filtercheck_xyz');
    assert.match(msgReadEmpty, /<strong>0<\/strong>\s*messages shown/);

    // Password recovery SSR + API status allowlist validation
    const { text: recMatch } = await superClient.getHtml('/admin/password-recovery-requests?status=pending&q=gamma_user');
    assert.ok(recMatch.includes('@gamma_user'));
    assert.match(recMatch, /<strong>1<\/strong>\s*request shown/);
    const recApiInvalid = await superClient.request('/api/admin/password-recovery-requests?status=invalid_state', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    assert.equal(recApiInvalid.status, 200);
    const recApiJson = await recApiInvalid.json();
    assert.equal(Array.isArray(recApiJson.requests), true);
    assert.equal(recApiJson.requests.length, 1);

    // Super admins filter preserves unfiltered active count & self/last protection
    const { text: saFiltered } = await superClient.getHtml('/admin/super-admins?status=active&q=alpha_admin');
    const saResultsStart = saFiltered.indexOf('data-admin-results');
    assert.ok(saResultsStart > -1, 'Super admins page must expose data-admin-results region');
    const saResultsHtml = saFiltered.slice(saResultsStart);
    assert.ok(saResultsHtml.includes('@alpha_admin'));
    assert.equal(saResultsHtml.includes('@sa_filter_root'), false);
    assert.ok(saFiltered.includes('1 active Super Admin'));
  });
});

test('Stage 19.7 Admin Console Redesign: admin.css uses HF Studio tokens without leaking into site.css', () => {
  const adminCss = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/css/admin.css'), 'utf8');
  assert.match(adminCss, /--hf-fig-bg-menu/);
  assert.match(adminCss, /--hf-fig-border-subtle/);
  assert.match(adminCss, /--adm-control-h:\s*32px/);
  assert.match(adminCss, /\.adm-table-wrap/);
  assert.match(adminCss, /\.adm-toolbar\s*\{[\s\S]*justify-content:\s*space-between/);
  assert.match(adminCss, /\.adm-filters-group\s*\{[\s\S]*flex-direction:\s*row[\s\S]*flex-wrap:\s*nowrap/);
  assert.match(adminCss, /\.adm-filter-dropdown/);
  assert.match(adminCss, /\.ws-content:has\(> \.adm-container\)/);
  const adminCssNoComments = adminCss.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(adminCssNoComments.includes('.ws-sidebar'), false, 'admin.css must NOT override .ws-sidebar');
  assert.equal(adminCssNoComments.includes('.ws-header'), false, 'admin.css must NOT override .ws-header');
  assert.equal(adminCssNoComments.includes('.adm-tabs'), false, 'admin.css must NOT retain dead .adm-tabs rules');

  const adminSidebar = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/views/partials/admin-sidebar.ejs'), 'utf8');
  assert.ok(adminSidebar.includes('class="ws-sidebar"'));
});

test('Stage 19.7 Part 2: User-Scoped Routing, strict cross-user 403 isolation (even for admin/super_admin), owner-scoped shares, and strict 404 on legacy routes', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const superAdmin = await bootstrapAdminClient(baseUrl, {
      username: 'scope_super',
      email: 'scope_super@hf-studio.local',
      displayName: 'Scope Super Admin',
      password: 'SuperScopePass123!',
    });

    const ordinaryAdmin = await provisionAndSignInUser(superAdmin, baseUrl, {
      username: 'scope_admin',
      email: 'scope_admin@hf-studio.local',
      displayName: 'Scope Ordinary Admin',
      password: 'AdminScopePass123!',
      role: 'admin',
    });

    const ownerA = await provisionAndSignInUser(superAdmin, baseUrl, {
      username: 'scope_owner_a',
      email: 'scope_ownera@hf-studio.local',
      displayName: 'Owner A',
      password: 'OwnerAPass123!',
      role: 'user',
    });

    const ownerB = await provisionAndSignInUser(superAdmin, baseUrl, {
      username: 'scope_owner_b',
      email: 'scope_ownerb@hf-studio.local',
      displayName: 'Owner B',
      password: 'OwnerBPass123!',
      role: 'user',
    });

    // Owner A creates project + folder
    const projA = await createAuthenticatedEditorProject(ownerA, { title: 'Owner A Project', template: 'blank' });
    const folderARes = await ownerA.apiJson('/api/folders', {
      method: 'POST',
      json: { name: 'Owner A Folder' },
    });
    assert.equal(folderARes.res.status, 201);
    const folderAUuid = folderARes.data.folder.urlId || String(folderARes.data.folder.id || '').replace(/^fld_/, '');
    assert.ok(folderAUuid, 'Expected folder UUID');

    // 1. Admin User Detail uses /admin/users/<uuid> (200) and rejects /admin/users/usr_<uuid> (404, zero redirect)
    const detailOk = await superAdmin.getHtml(`/admin/users/${ownerA.userUuid}`);
    assert.equal(detailOk.res.status, 200);
    assert.ok(detailOk.text.includes('@scope_owner_a'));

    const legacyPrefixedDetail = await superAdmin.request(`/admin/users/usr_${ownerA.userUuid}`, { redirect: 'manual' });
    assert.equal(legacyPrefixedDetail.status, 404);
    assert.equal(legacyPrefixedDetail.headers.get('location'), null);

    // 2. Owner A can access their own scoped routes
    for (const ownRoute of [
      ownerA.workspaceUrls.root,
      ownerA.workspaceUrls.recent,
      ownerA.workspaceUrls.trash,
      ownerA.workspaceUrls.frame,
      ownerA.workspaceUrls.cut,
      ownerA.workspaceUrls.deck,
      ownerA.workspaceUrls.sketch,
      ownerA.workspaceUrls.doc,
      `${ownerA.workspaceUrls.folderBase}/${folderAUuid}`,
      `${ownerA.workspaceUrls.frameBase}/${projA.urlId}`,
      ownerA.workspaceUrls.settings,
    ]) {
      const { res } = await ownerA.getHtml(ownRoute);
      assert.equal(res.status, 200, `Owner A must access ${ownRoute}`);
    }

    // 3. Cross-user isolation: Owner B, Ordinary Admin, AND Super Admin MUST receive 403 on Owner A's workspace routes
    const ownerAScopedTargets = [
      ownerA.workspaceUrls.root,
      ownerA.workspaceUrls.recent,
      ownerA.workspaceUrls.trash,
      ownerA.workspaceUrls.frame,
      `${ownerA.workspaceUrls.folderBase}/${folderAUuid}`,
      `${ownerA.workspaceUrls.frameBase}/${projA.urlId}`,
      ownerA.workspaceUrls.settings,
    ];
    for (const intruder of [
      { label: 'other user', client: ownerB },
      { label: 'ordinary admin', client: ordinaryAdmin },
      { label: 'super admin', client: superAdmin },
    ]) {
      for (const target of ownerAScopedTargets) {
        const res = await intruder.client.request(target, { redirect: 'manual' });
        assert.equal(res.status, 403, `${intruder.label} must get 403 on ${target}`);
      }
      const postCrossRes = await intruder.client.postForm(ownerA.workspaceUrls.newFolder, { name: 'Hijack' });
      assert.equal(postCrossRes.status, 403, `${intruder.label} must get 403 on cross-user POST`);
    }

    // 4. Owner-scoped Share routes work with matching owner UUID and return 404 on wrong owner UUID
    const shareEnableRes = await ownerA.apiJson(`/api/projects/${projA.id}/share`, {
      method: 'PUT',
      json: { visibility: 'link', accessLevel: 'view' },
    });
    assert.equal(shareEnableRes.res.status, 200);
    assert.equal(shareEnableRes.data.share.viewUrl, `/share/${ownerA.userUuid}/view/frame/${projA.urlId}`);
    assert.equal(shareEnableRes.data.share.shareFrameUrl, `/share/${ownerA.userUuid}/frame/${projA.urlId}`);
    assert.equal(shareEnableRes.data.share.shareProtoUrl, `/share/${ownerA.userUuid}/proto/${projA.urlId}`);
    assert.equal(shareEnableRes.data.share.editUrl, `/share/${ownerA.userUuid}/edit/frame/${projA.urlId}`);

    const guest = new TestHttpClient(baseUrl);
    for (const validShareRoute of [
      `/share/${ownerA.userUuid}/frame/${projA.urlId}`,
      `/share/${ownerA.userUuid}/proto/${projA.urlId}`,
      `/share/${ownerA.userUuid}/view/frame/${projA.urlId}`,
    ]) {
      const { res } = await guest.getHtml(validShareRoute);
      assert.equal(res.status, 200, `Guest must load ${validShareRoute}`);
    }

    for (const wrongOwnerShareRoute of [
      `/share/${ownerB.userUuid}/frame/${projA.urlId}`,
      `/share/${ownerB.userUuid}/proto/${projA.urlId}`,
      `/share/${ownerB.userUuid}/view/frame/${projA.urlId}`,
      `/share/${ownerB.userUuid}/edit/frame/${projA.urlId}`,
      `/share/00000000-0000-0000-0000-000000000000/view/frame/${projA.urlId}`,
    ]) {
      const res = await guest.request(wrongOwnerShareRoute, { redirect: 'manual' });
      assert.equal(res.status, 404, `Wrong owner share route ${wrongOwnerShareRoute} must return 404`);
      assert.equal(res.headers.get('location'), null);
    }

    // 5. Strict 404 (with zero redirects) on all legacy un-scoped routes (both authenticated and guest)
    const legacyUnscopedRoutes = [
      '/files',
      '/files/',
      '/files/recent',
      '/files/trash',
      '/files/settings',
      '/files/frame',
      '/files/cut',
      '/files/deck',
      '/files/sketch',
      '/files/doc',
      `/files/f/${folderAUuid}`,
      `/files/trash/f/${folderAUuid}`,
      `/files/frame/${projA.urlId}`,
      `/files/design/${projA.urlId}`,
      `/files/project/${projA.slug}`,
      `/share/frame/${projA.urlId}`,
      `/share/proto/${projA.urlId}`,
      `/share/view/frame/${projA.urlId}`,
      `/share/edit/frame/${projA.urlId}`,
      `/admin/users/usr_${ownerA.userUuid}`,
    ];
    for (const actor of [ownerA, guest]) {
      for (const legacyRoute of legacyUnscopedRoutes) {
        const res = await actor.request(legacyRoute, { redirect: 'manual' });
        assert.equal(res.status, 404, `Legacy un-scoped route ${legacyRoute} must strictly return 404`);
        assert.equal(res.headers.get('location'), null, `Legacy route ${legacyRoute} must NOT redirect`);
      }
    }
  });
});

