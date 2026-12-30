import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getDatabase } from '../apps/server/src/database/client.js';
import {
  bootstrapFirstAdmin,
  bootstrapSuperAdmin,
  createSessionForUser,
  hasAnySuperAdmin,
} from '../apps/server/src/services/authService.js';
import {
  createManagedUser,
  demoteSuperAdminToAdmin,
  promoteAdminToSuperAdmin,
  setSuperAdminStatus,
} from '../apps/server/src/services/adminService.js';
import {
  completePasswordRecovery,
  generatePasswordRecoveryLink,
  submitPasswordRecoveryRequest,
  verifyPasswordRecoveryToken,
} from '../apps/server/src/services/passwordRecoveryService.js';
import { createProject } from '../apps/server/src/services/projectService.js';
import { submitRegistrationRequest } from '../apps/server/src/services/registrationService.js';
import { generateEntityId, hashPassword, sha256Hex } from '../apps/server/src/security/crypto.js';
import {
  TestHttpClient,
  bootstrapAdminClient,
  withIsolatedServer,
} from './helpers/testServer.js';

function extractFormToken(html) {
  const m1 = html.match(/name="_formToken"[^>]*value="([^"]*)"/i);
  if (m1) return m1[1];
  const m2 = html.match(/value="([^"]*)"[^>]*name="_formToken"/i);
  return m2 ? m2[1] : '';
}

function assertSafeRenderedPage(html, label) {
  assert.equal(/\sstyle="/i.test(html), false, `${label} must have zero inline style attributes`);
  assert.equal(/\son[a-z]+="/i.test(html), false, `${label} must have zero inline event handlers`);
  assert.equal(html.includes('Figma'), false, `${label} must not reference third-party Figma branding`);
  assert.equal(html.includes('scrypt$'), false, `${label} must never leak password hashes`);
}

async function waitPastMinSubmitAge(ms = 960) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function seedUserDirectly({ username, email, displayName, role, status = 'active', password = 'Password123!' }) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  const id = generateEntityId('usr');
  const pwHash = await hashPassword(password);
  sqlite
    .prepare(
      `INSERT INTO users (id, username, email, display_name, password_hash, role, status, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .run(id, username, email, displayName, pwHash, role, status, now, now);
  return id;
}

async function loginClient(baseUrl, identifier, password) {
  const client = new TestHttpClient(baseUrl);
  await client.refreshCsrf('/login');
  const res = await client.postForm('/login', { identifier, password });
  assert.equal(res.status, 302, `Expected login redirect for ${identifier}, got ${res.status}`);
  return client;
}

test('Stage 19.6 Ext — B: Initial Setup assigns super_admin atomically, hides role selector, and locks afterwards', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const guest = new TestHttpClient(baseUrl);
    const { res: setupRes, text: setupHtml } = await guest.getHtml('/setup');
    assert.equal(setupRes.status, 200);
    assertSafeRenderedPage(setupHtml, '/setup');
    assert.equal(setupHtml.includes('name="role"'), false, '/setup must never expose a public role selector');
    assert.match(setupHtml, /Super Administrator/i);
    assert.ok(setupHtml.includes('class="login-shell" data-page="setup"'), '/setup must use dark UI3 .login-shell');
    assert.ok(setupHtml.includes('class="login-form"'), '/setup must use .login-form');
    assert.ok(setupHtml.includes('class="login-submit"'), '/setup must use .login-submit');
    assert.equal(setupHtml.includes('site-alert'), false, '/setup must not render extra status banners');
    assert.equal(setupHtml.includes('auth-topbar'), false, '/setup must not render legacy auth-topbar');
    assert.match(setupHtml, /data-idle-label="Create Account"/);
    assert.match(setupHtml, /data-loading-label="Creating\.\.\."/);
    assert.match(setupHtml, /data-error-label="Setup failed"/);
    assert.match(setupHtml, /data-success-label="Success"/);

    // Inline feedback failure check (short password)
    const setupFail = await guest.request('/setup', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'x-hf-inline-feedback': '1',
      },
      body: new URLSearchParams({
        _csrf: guest.csrfToken,
        username: 'first_owner',
        email: 'owner@hf-studio.local',
        displayName: 'First Owner',
        password: 'short',
      }).toString(),
    });
    assert.equal(setupFail.status, 400);
    const setupFailJson = await setupFail.json();
    assert.equal(setupFailJson.ok, false);
    assert.equal(setupFailJson.statusText, 'Setup failed');

    // First account via /setup gets role super_admin with inline feedback Success + redirect
    const postSetup = await guest.request('/setup', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'x-hf-inline-feedback': '1',
      },
      body: new URLSearchParams({
        _csrf: guest.csrfToken,
        username: 'first_owner',
        email: 'owner@hf-studio.local',
        displayName: 'First Owner',
        password: 'FirstOwnerPassword123!',
      }).toString(),
    });
    assert.equal(postSetup.status, 200);
    const postSetupJson = await postSetup.json();
    assert.equal(postSetupJson.ok, true);
    assert.equal(postSetupJson.statusText, 'Success');
    assert.equal(postSetupJson.redirectTo, '/admin');
    assert.equal(hasAnySuperAdmin(), true);

    const { sqlite } = getDatabase();
    const ownerRow = sqlite.prepare("SELECT * FROM users WHERE username = 'first_owner'").get();
    assert.ok(ownerRow);
    assert.equal(ownerRow.role, 'super_admin', 'First setup account must automatically receive super_admin role');
    assert.equal(ownerRow.status, 'active');
    assert.match(ownerRow.password_hash, /^scrypt\$/);

    const bootAudit = sqlite.prepare("SELECT * FROM audit_logs WHERE action = 'bootstrap_super_admin'").get();
    assert.ok(bootAudit);
    assert.equal(bootAudit.details_json.includes('FirstOwnerPassword123!'), false);

    // Second setup attempt must be locked (403)
    const secondAttempt = await guest.postForm('/setup', {
      username: 'attacker',
      email: 'attacker@hf-studio.local',
      displayName: 'Attacker',
      password: 'AttackerPassword123!',
    });
    assert.equal(secondAttempt.status, 403);

    // ENV bootstrap must also refuse to create a second super_admin
    await assert.rejects(
      () => bootstrapSuperAdmin({
        username: 'env_second',
        email: 'env2@hf-studio.local',
        password: 'EnvSecondPassword123!',
      }),
      /locked|exists/i,
    );
  });

  // Atomic concurrency check on fresh database
  await withIsolatedServer(async () => {
    const results = await Promise.allSettled([
      bootstrapFirstAdmin({
        username: 'race_a',
        email: 'racea@hf-studio.local',
        displayName: 'Race A',
        password: 'RacePassword123!',
      }),
      bootstrapFirstAdmin({
        username: 'race_b',
        email: 'raceb@hf-studio.local',
        displayName: 'Race B',
        password: 'RacePassword123!',
      }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter((r) => r.status === 'rejected').length, 1);

    const { sqlite } = getDatabase();
    const superCount = sqlite.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin'").get();
    assert.equal(Number(superCount.count), 1);
  });
});

test('Stage 19.6 Ext — A: Super Admin Management RBAC, promote/demote/status, protections, audit logs & race safety', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const sa1 = await bootstrapAdminClient(baseUrl, {
      username: 'super_one',
      email: 'super1@hf-studio.local',
      password: 'SuperPassword123!',
    });

    const { sqlite } = getDatabase();
    const sa1Id = sqlite.prepare("SELECT id FROM users WHERE username = 'super_one'").get().id;

    // Seed an ordinary admin and regular user
    const staffAdminId = await seedUserDirectly({
      username: 'staff_admin',
      email: 'staff@hf-studio.local',
      displayName: 'Staff Admin',
      role: 'admin',
      password: 'StaffPassword123!',
    });
    const memberId = await seedUserDirectly({
      username: 'member_user',
      email: 'member@hf-studio.local',
      displayName: 'Member User',
      role: 'user',
      password: 'MemberPassword123!',
    });

    // Ordinary admin and regular user MUST get 403 on Super Admin Management pages and APIs
    const staffClient = await loginClient(baseUrl, 'staff_admin', 'StaffPassword123!');
    const memberClient = await loginClient(baseUrl, 'member_user', 'MemberPassword123!');

    const staffDash = await staffClient.getHtml('/admin');
    assert.equal(staffDash.res.status, 200);
    assert.equal(staffDash.text.includes('/admin/super-admins'), false, 'Sidebar must hide Super Admin Management from ordinary admin');
    assert.equal(staffDash.text.includes('/admin/password-recovery-requests'), true, 'Sidebar must show Password Recovery Requests to ordinary admin');

    assert.equal((await staffClient.getHtml('/admin/super-admins')).res.status, 403);
    assert.equal((await staffClient.apiJson('/api/super-admin/super-admins')).res.status, 403);
    assert.equal((await staffClient.postForm(`/admin/super-admins/${staffAdminId}/promote`, {})).status, 403);
    assert.equal((await staffClient.apiJson(`/api/super-admin/super-admins/${staffAdminId}/promote`, { method: 'POST' })).res.status, 403);
    assert.equal((await staffClient.apiJson(`/api/super-admin/super-admins/${sa1Id}/demote`, { method: 'POST' })).res.status, 403);
    assert.equal((await staffClient.apiJson(`/api/super-admin/super-admins/${sa1Id}/status`, { method: 'PATCH', json: { status: 'disabled' } })).res.status, 403);
    assert.equal((await memberClient.getHtml('/admin/super-admins')).res.status, 403);

    // Super Admin can view page & API cleanly with zero password/hash leaks
    const { res: saPageRes, text: saPageHtml } = await sa1.getHtml('/admin/super-admins');
    assert.equal(saPageRes.status, 200);
    assertSafeRenderedPage(saPageHtml, '/admin/super-admins');
    assert.match(saPageHtml, /super_one/);
    assert.match(saPageHtml, /super1@hf-studio\.local/);
    assert.match(saPageHtml, /staff_admin/);
    assert.match(saPageHtml, /data-admin-confirm-overlay/);
    assert.match(saPageHtml, /data-confirm-action-form/);
    assert.equal(saPageHtml.includes('SuperPassword123!'), false);

    const { res: saApiRes, data: saApiData } = await sa1.apiJson('/api/super-admin/super-admins');
    assert.equal(saApiRes.status, 200);
    assert.equal(JSON.stringify(saApiData).includes('passwordHash'), false);
    assert.equal(JSON.stringify(saApiData).includes('scrypt$'), false);

    // Self-lockout & Last-Super-Admin protections
    assert.throws(() => demoteSuperAdminToAdmin({ actorUserId: sa1Id, targetUserId: sa1Id }), /cannot demote your own/i);
    assert.throws(() => setSuperAdminStatus({ actorUserId: sa1Id, targetUserId: sa1Id, nextStatus: 'disabled' }), /cannot deactivate your own/i);
    // Cannot promote standard user directly
    assert.throws(() => promoteAdminToSuperAdmin({ actorUserId: sa1Id, targetUserId: memberId }), /Admin accounts/i);

    // Promote ordinary admin -> super_admin via SSR route
    const promoteRes = await sa1.postForm(`/admin/super-admins/${staffAdminId}/promote`, {});
    assert.equal(promoteRes.status, 302);
    assert.equal(sqlite.prepare('SELECT role FROM users WHERE id = ?').get(staffAdminId).role, 'super_admin');

    // Now with 2 active super admins, test deactivate revokes sessions
    const promotedClient = await loginClient(baseUrl, 'staff_admin', 'StaffPassword123!');
    assert.equal((await promotedClient.getHtml('/admin/super-admins')).res.status, 200);

    const deactivateRes = await sa1.postForm(`/admin/super-admins/${staffAdminId}/deactivate`, {});
    assert.equal(deactivateRes.status, 302);
    assert.equal(sqlite.prepare('SELECT status FROM users WHERE id = ?').get(staffAdminId).status, 'disabled');
    // Session revoked immediately
    assert.equal((await promotedClient.apiJson('/api/projects')).res.status, 401);

    // Activate back
    const activateRes = await sa1.postForm(`/admin/super-admins/${staffAdminId}/activate`, {});
    assert.equal(activateRes.status, 302);
    assert.equal(sqlite.prepare('SELECT status FROM users WHERE id = ?').get(staffAdminId).status, 'active');

    // Race safety: sa1 demotes staffAdmin while staffAdmin demotes sa1 — at least one must fail or last active super admin check protects integrity
    const race = await Promise.allSettled([
      Promise.resolve().then(() => demoteSuperAdminToAdmin({ actorUserId: sa1Id, targetUserId: staffAdminId })),
      Promise.resolve().then(() => demoteSuperAdminToAdmin({ actorUserId: staffAdminId, targetUserId: sa1Id })),
    ]);
    const activeSuperCount = sqlite
      .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin' AND status = 'active'")
      .get();
    assert.ok(Number(activeSuperCount.count) >= 1, 'Database must always retain at least one active super_admin');
    assert.ok(race.filter((r) => r.status === 'fulfilled').length === 1);
    assert.ok(race.filter((r) => r.status === 'rejected').length === 1);

    // Audit logs recorded for promote, deactivate, activate, demote
    const actions = sqlite.prepare('SELECT action FROM audit_logs').all().map((r) => r.action);
    assert.ok(actions.includes('super_admin_promoted'));
    assert.ok(actions.includes('super_admin_deactivated'));
    assert.ok(actions.includes('super_admin_activated'));
    assert.ok(actions.includes('super_admin_demoted'));
  });
});

test('Stage 19.6 Ext — C & D: Button-as-status UX on Login, Register, Contact & updated Contact/Login navigation', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    await bootstrapAdminClient(baseUrl, {
      username: 'ux_super',
      email: 'ux@hf-studio.local',
      password: 'UxPassword123!',
    });

    const guest = new TestHttpClient(baseUrl);

    // /login structure & Forgot password? placement
    const { res: loginGet, text: loginHtml } = await guest.getHtml('/login');
    assert.equal(loginGet.status, 200);
    assertSafeRenderedPage(loginHtml, '/login');
    assert.match(loginHtml, /data-idle-label="Sign In"/);
    assert.match(loginHtml, /data-loading-label="Signing in\.\.\."/);
    assert.match(loginHtml, /data-error-label="Login failed"/);
    assert.match(loginHtml, /data-success-label="Success"/);
    assert.equal(loginHtml.includes('site-alert--error'), false);
    assert.ok(loginHtml.includes('class="login-links"'), '/login must group account links inside .login-links');
    const createOneIdx = loginHtml.indexOf('No account?');
    const forgotIdx = loginHtml.indexOf('href="/forgot-password"');
    assert.ok(createOneIdx > 0 && forgotIdx > createOneIdx, 'Forgot password? link must appear below No account? Create One');

    // Login inline feedback JSON — failure & success
    const loginFail = await guest.request('/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'x-hf-inline-feedback': '1',
      },
      body: new URLSearchParams({
        _csrf: guest.csrfToken,
        identifier: 'ux_super',
        password: 'WrongPassword!',
      }).toString(),
    });
    assert.equal(loginFail.status, 401);
    const loginFailJson = await loginFail.json();
    assert.equal(loginFailJson.ok, false);
    assert.equal(loginFailJson.statusText, 'Login failed');

    const loginOk = await guest.request('/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'x-hf-inline-feedback': '1',
      },
      body: new URLSearchParams({
        _csrf: guest.csrfToken,
        identifier: 'ux_super',
        password: 'UxPassword123!',
      }).toString(),
    });
    assert.equal(loginOk.status, 200);
    const loginOkJson = await loginOk.json();
    assert.equal(loginOkJson.ok, true);
    assert.equal(loginOkJson.statusText, 'Success');
    assert.ok(loginOkJson.redirectTo);

    // /register structure & inline feedback JSON
    const regGuest = new TestHttpClient(baseUrl);
    const { text: regHtml } = await regGuest.getHtml('/register');
    assertSafeRenderedPage(regHtml, '/register');
    assert.match(regHtml, /data-loading-label="Creating\.\.\."/);
    assert.match(regHtml, /data-error-label="Registration failed"/);
    assert.match(regHtml, /data-success-label="Request submitted"/);
    assert.equal(regHtml.includes('site-alert'), false);

    const regToken = extractFormToken(regHtml);
    await waitPastMinSubmitAge();
    const regOk = await regGuest.request('/register', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'x-hf-inline-feedback': '1',
      },
      body: new URLSearchParams({
        _csrf: regGuest.csrfToken,
        _formToken: regToken,
        website: '',
        username: 'new_ux_user',
        email: 'newux@example.com',
        displayName: 'New UX User',
        password: 'StrongPassword123!',
        confirmPassword: 'StrongPassword123!',
      }).toString(),
    });
    assert.equal(regOk.status, 201);
    const regOkJson = await regOk.json();
    assert.equal(regOkJson.ok, true);
    assert.equal(regOkJson.statusText, 'Request submitted');

    // /contact structure, navigation change & inline feedback JSON
    const contactGuest = new TestHttpClient(baseUrl);
    const { text: contactHtml } = await contactGuest.getHtml('/contact');
    assertSafeRenderedPage(contactHtml, '/contact');
    assert.match(contactHtml, /Need access\?\s*<a href="\/login">Log in<\/a>/);
    assert.equal(contactHtml.includes('href="/register"'), false, '/contact must not contain /register link');
    assert.equal(contactHtml.includes('Create an account'), false);
    assert.match(contactHtml, /data-loading-label="Sending\.\.\."/);
    assert.match(contactHtml, /data-error-label="Send failed"/);
    assert.match(contactHtml, /data-success-label="Message sent"/);
    assert.equal(contactHtml.includes('site-alert'), false);

    const cToken = extractFormToken(contactHtml);
    await waitPastMinSubmitAge();
    const contactOk = await contactGuest.request('/contact', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        'x-hf-inline-feedback': '1',
      },
      body: new URLSearchParams({
        _csrf: contactGuest.csrfToken,
        _formToken: cToken,
        company: '',
        name: 'Contact Tester',
        email: 'contacttester@example.com',
        subject: 'Hello Support',
        message: 'Testing concise button feedback status on contact form.',
      }).toString(),
    });
    assert.equal(contactOk.status, 201);
    const contactOkJson = await contactOk.json();
    assert.equal(contactOkJson.ok, true);
    assert.equal(contactOkJson.statusText, 'Message sent');
  });
});

test('Stage 19.6 Ext — E: Forgot Password & Manual Recovery Link lifecycle, security, RBAC & atomic single-use', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const superClient = await bootstrapAdminClient(baseUrl, {
      username: 'rec_super',
      email: 'rec_super@hf-studio.local',
      password: 'SuperRecPassword123!',
    });
    const { sqlite } = getDatabase();
    const superId = sqlite.prepare("SELECT id FROM users WHERE username = 'rec_super'").get().id;

    const ordinaryAdminId = await seedUserDirectly({
      username: 'rec_admin',
      email: 'rec_admin@hf-studio.local',
      displayName: 'Rec Admin',
      role: 'admin',
      password: 'AdminRecPassword123!',
    });
    const victimId = await seedUserDirectly({
      username: 'rec_user',
      email: 'rec_user@hf-studio.local',
      displayName: 'Rec User',
      role: 'user',
      password: 'OldUserPassword123!',
    });
    await seedUserDirectly({
      username: 'rec_disabled',
      email: 'disabled@hf-studio.local',
      displayName: 'Disabled User',
      role: 'user',
      status: 'disabled',
      password: 'DisabledPassword123!',
    });
    await submitRegistrationRequest({
      username: 'pending_rec',
      email: 'pending@hf-studio.local',
      displayName: 'Pending Rec',
      password: 'PendingPassword123!',
      confirmPassword: 'PendingPassword123!',
    });

    // Give victim an existing project and active session so we verify project intact & session revoked
    const victimProj = createProject({ userId: victimId, title: 'Important Design Doc', template: 'blank' });
    const victimClient = await loginClient(baseUrl, 'rec_user', 'OldUserPassword123!');
    const adminClient = await loginClient(baseUrl, 'rec_admin', 'AdminRecPassword123!');

    // 1. /forgot-password renders cleanly with security headers
    const guest = new TestHttpClient(baseUrl);
    const { res: forgotGetRes, text: forgotHtml } = await guest.getHtml('/forgot-password');
    assert.equal(forgotGetRes.status, 200);
    assert.match(forgotGetRes.headers.get('cache-control') || '', /no-store/i);
    assert.match(forgotGetRes.headers.get('referrer-policy') || '', /no-referrer/i);
    assertSafeRenderedPage(forgotHtml, '/forgot-password');
    assert.equal(forgotHtml.includes('site-alert'), false);

    // 2. Uniform responses for active user, unregistered, disabled, and pending registration
    const submitEmails = [
      'rec_user@hf-studio.local',
      'doesnotexist@hf-studio.local',
      'disabled@hf-studio.local',
      'pending@hf-studio.local',
    ];
    const responses = [];
    for (const email of submitEmails) {
      const { text: pageHtml } = await guest.getHtml('/forgot-password');
      const fToken = extractFormToken(pageHtml);
      await waitPastMinSubmitAge();
      const r = await guest.request('/forgot-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
          'x-hf-inline-feedback': '1',
        },
        body: new URLSearchParams({
          _csrf: guest.csrfToken,
          _formToken: fToken,
          company: '',
          email,
        }).toString(),
      });
      assert.equal(r.status, 200);
      responses.push(await r.json());
    }

    for (const payload of responses) {
      assert.equal(payload.ok, true);
      assert.equal(payload.statusText, 'Request received');
      assert.equal(payload.message, responses[0].message, 'Responses must be identical to prevent user enumeration');
    }

    // DB must store recovery request ONLY for the active registered user
    const allReqRows = sqlite.prepare('SELECT * FROM password_recovery_requests').all();
    assert.equal(allReqRows.length, 1);
    assert.equal(allReqRows[0].user_id, victimId);

    // 3. RBAC: regular user blocked with 403; ordinary admin & super admin allowed
    assert.equal((await victimClient.getHtml('/admin/password-recovery-requests')).res.status, 403);
    assert.equal((await victimClient.apiJson('/api/admin/password-recovery-requests')).res.status, 403);

    const { res: listRes, text: listHtml } = await adminClient.getHtml('/admin/password-recovery-requests');
    assert.equal(listRes.status, 200);
    assertSafeRenderedPage(listHtml, '/admin/password-recovery-requests');
    assert.match(listHtml, /rec_user/);

    const reqId = allReqRows[0].id;
    const { res: detailRes, text: detailHtml } = await adminClient.getHtml(`/admin/password-recovery-requests/${reqId}`);
    assert.equal(detailRes.status, 200);
    assertSafeRenderedPage(detailHtml, '/admin/password-recovery-requests/:id');
    assert.match(detailHtml, /Generate Recovery Link/);

    // 4. Ordinary admin CANNOT generate recovery link for a super_admin account (403)
    submitPasswordRecoveryRequest({ email: 'rec_super@hf-studio.local' });
    const superReqRow = sqlite.prepare('SELECT id FROM password_recovery_requests WHERE user_id = ?').get(superId);
    assert.throws(
      () => generatePasswordRecoveryLink({ actorUserId: ordinaryAdminId, requestId: superReqRow.id, baseUrl }),
      (err) => err.status === 403 && err.code === 'FORBIDDEN_SUPER_ADMIN_ONLY',
    );
    const forbiddenGen = await adminClient.apiJson(`/api/admin/password-recovery-requests/${superReqRow.id}/generate-link`, {
      method: 'POST',
    });
    assert.equal(forbiddenGen.res.status, 403);

    // 5. Generate link once for victim user — raw token shown once, ONLY SHA-256 hash stored
    const genRes = await adminClient.postForm(`/admin/password-recovery-requests/${reqId}/generate-link`, {});
    assert.equal(genRes.status, 200);
    assert.match(genRes.headers.get('cache-control') || '', /no-store/i);
    assert.match(genRes.headers.get('referrer-policy') || '', /no-referrer/i);
    const genHtml = await genRes.text();
    assertSafeRenderedPage(genHtml, 'Recovery Link Generated');
    const urlMatch = genHtml.match(/\/reset-password\?token=([A-Za-z0-9_-]+)/);
    assert.ok(urlMatch, 'Immediate POST render must include one-time recovery URL');
    const rawToken = decodeURIComponent(urlMatch[1]);
    const expectedHash = sha256Hex(rawToken);

    const dbAfterGen = sqlite.prepare('SELECT token_hash, status FROM password_recovery_requests WHERE id = ?').get(reqId);
    assert.equal(dbAfterGen.status, 'link_generated');
    assert.equal(dbAfterGen.token_hash, expectedHash, 'Only SHA-256 hash of token may be stored');
    assert.equal(dbAfterGen.token_hash.includes(rawToken), false);

    // Raw token must NOT appear on subsequent GET or in audit_logs
    const { text: secondDetailHtml } = await adminClient.getHtml(`/admin/password-recovery-requests/${reqId}`);
    assert.equal(secondDetailHtml.includes(rawToken), false, 'One-time link must never appear on subsequent GET');
    const auditDump = JSON.stringify(sqlite.prepare('SELECT * FROM audit_logs').all());
    assert.equal(auditDump.includes(rawToken), false, 'Raw recovery token must never appear in audit_logs');

    // 6. Regenerating link supersedes previous token immediately
    const regen = generatePasswordRecoveryLink({ actorUserId: ordinaryAdminId, requestId: reqId, baseUrl });
    const oldCheck = verifyPasswordRecoveryToken(rawToken);
    assert.equal(oldCheck.valid, false);
    const activeToken = new URL(regen.recoveryUrlOnce).searchParams.get('token');
    assert.equal(verifyPasswordRecoveryToken(activeToken).valid, true);

    // 7. /reset-password displays read-only bound email, security headers, rejects unexpected fields
    const { res: resetGetRes, text: resetHtml } = await guest.getHtml(`/reset-password?token=${encodeURIComponent(activeToken)}`);
    assert.equal(resetGetRes.status, 200);
    assert.match(resetGetRes.headers.get('cache-control') || '', /no-store/i);
    assert.match(resetGetRes.headers.get('referrer-policy') || '', /no-referrer/i);
    assertSafeRenderedPage(resetHtml, '/reset-password');
    assert.match(resetHtml, /value="rec_user@hf-studio\.local"/);
    assert.match(resetHtml, /readonly/);
    assert.match(resetHtml, /data-idle-label="Update Password"/);

    // Reject spoofed extra field (e.g., email/role)
    const spoofRes = await guest.postForm('/reset-password', {
      token: activeToken,
      email: 'rec_super@hf-studio.local',
      newPassword: 'BrandNewPassword123!',
      confirmPassword: 'BrandNewPassword123!',
    });
    assert.equal(spoofRes.status, 400);

    // 8. Concurrent reset submissions: strictly 1 succeeds (atomic single-use)
    const raceReset = await Promise.allSettled([
      completePasswordRecovery({
        rawToken: activeToken,
        newPassword: 'BrandNewPassword123!',
        confirmPassword: 'BrandNewPassword123!',
      }),
      completePasswordRecovery({
        rawToken: activeToken,
        newPassword: 'AnotherPassword123!',
        confirmPassword: 'AnotherPassword123!',
      }),
    ]);
    assert.equal(raceReset.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(raceReset.filter((r) => r.status === 'rejected').length, 1);

    // Existing victim session MUST be revoked
    assert.equal((await victimClient.apiJson('/api/projects')).res.status, 401);

    // Token cannot be reused & role/status/project untouched
    assert.equal(verifyPasswordRecoveryToken(activeToken).valid, false);
    const victimRow = sqlite.prepare('SELECT role, status, password_hash FROM users WHERE id = ?').get(victimId);
    assert.equal(victimRow.role, 'user');
    assert.equal(victimRow.status, 'active');
    assert.match(victimRow.password_hash, /^scrypt\$/);
    const docRow = sqlite.prepare('SELECT user_id FROM documents WHERE id = ?').get(victimProj.id);
    assert.equal(docRow.user_id, victimId, 'User documents must remain completely intact after password recovery');

    // Old password rejected via /login
    const oldLoginClient = new TestHttpClient(baseUrl);
    await oldLoginClient.refreshCsrf('/login');
    const oldLoginRes = await oldLoginClient.postForm('/login', {
      identifier: 'rec_user',
      password: 'OldUserPassword123!',
    });
    assert.equal(oldLoginRes.status, 401);
    const auditAfterComplete = JSON.stringify(sqlite.prepare('SELECT * FROM audit_logs').all());
    assert.equal(auditAfterComplete.includes('BrandNewPassword123!'), false);
    assert.equal(auditAfterComplete.includes('AnotherPassword123!'), false);
    assert.equal(auditAfterComplete.includes(activeToken), false);

    // 9. Expired token is rejected cleanly
    submitPasswordRecoveryRequest({ email: 'rec_user@hf-studio.local' });
    const expReqRow = sqlite
      .prepare("SELECT id FROM password_recovery_requests WHERE user_id = ? AND status = 'pending'")
      .get(victimId);
    const expGen = generatePasswordRecoveryLink({ actorUserId: superId, requestId: expReqRow.id, baseUrl });
    const expToken = new URL(expGen.recoveryUrlOnce).searchParams.get('token');
    sqlite
      .prepare('UPDATE password_recovery_requests SET token_expires_at = ? WHERE id = ?')
      .run(Date.now() - 1000, expReqRow.id);

    const expVerify = verifyPasswordRecoveryToken(expToken);
    assert.equal(expVerify.valid, false);
    assert.equal(expVerify.reason, 'expired');
    assert.equal(sqlite.prepare('SELECT status, token_hash FROM password_recovery_requests WHERE id = ?').get(expReqRow.id).status, 'expired');

    // Unused crypto import guard (keep entropy helper sanity check)
    assert.equal(crypto.randomBytes(4).length, 4);
  });
});
