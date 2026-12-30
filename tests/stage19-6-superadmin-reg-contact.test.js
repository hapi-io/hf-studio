import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { getDatabase } from '../apps/server/src/database/client.js';
import { ENV } from '../apps/server/src/config/env.js';
import {
  bootstrapSuperAdmin,
  hasAnyAdmin,
  hasAnySuperAdmin,
  recoverSuperAdmin,
} from '../apps/server/src/services/authService.js';
import {
  createManagedUser,
  deleteManagedUser,
  resetManagedUserPassword,
  updateManagedUser,
} from '../apps/server/src/services/adminService.js';
import {
  approveRegistrationRequest,
  submitRegistrationRequest,
} from '../apps/server/src/services/registrationService.js';
import { generateEntityId, hashPassword } from '../apps/server/src/security/crypto.js';
import { resetRateLimiters } from '../apps/server/src/middleware/rateLimit.js';
import {
  TestHttpClient,
  bootstrapAdminClient,
  extractUserUuidFromLocation,
  withIsolatedServer,
} from './helpers/testServer.js';

const execFileAsync = promisify(execFile);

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
}

async function waitPastMinSubmitAge(ms = 960) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function seedLegacyOrdinaryAdmin({ username, email, password, displayName = 'Legacy Admin' }) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  const hash = await hashPassword(password);
  const id = generateEntityId('usr');
  sqlite
    .prepare(
      `INSERT INTO users (id, username, email, display_name, password_hash, role, status, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'admin', 'active', 0, ?, ?)`,
    )
    .run(id, username, email, displayName, hash, now, now);
  return id;
}

test('Stage 19.6 Super Admin Bootstrap: CLI works even when admin exists and permanently locks once super_admin exists', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    // Simulate a legacy installation that already has an ordinary 'admin' account (no super_admin yet)
    await seedLegacyOrdinaryAdmin({
      username: 'ordinaryadmin',
      email: 'ordinaryadmin@hf-studio.local',
      password: 'AdminPassword123!',
    });

    assert.equal(hasAnyAdmin(), true);
    assert.equal(hasAnySuperAdmin(), false);

    const scriptPath = path.resolve(process.cwd(), 'scripts/bootstrap-super-admin.js');
    const cliEnv = {
      ...process.env,
      HF_STUDIO_DB_PATH: ENV.DB_PATH,
      HF_STUDIO_STORAGE_DIR: ENV.STORAGE_DIR,
      HF_STUDIO_BOOTSTRAP_SECRET: 'boot-secret-196',
    };

    const { stdout } = await execFileAsync(
      process.execPath,
      [
        scriptPath,
        '--username',
        'root_super',
        '--email',
        'super@hf-studio.local',
        '--display-name',
        'Root Super Admin',
        '--password',
        'SuperRootPass123!',
      ],
      { env: cliEnv },
    );

    const parsed = JSON.parse(stdout);
    assert.equal(parsed.status, 'created');
    assert.equal(parsed.superAdmin.role, 'super_admin');
    assert.equal(parsed.superAdmin.username, 'root_super');
    assert.equal(stdout.includes('SuperRootPass123!'), false, 'CLI output must never echo plaintext password');
    assert.equal(hasAnySuperAdmin(), true);

    // Second CLI invocation must fail cleanly (locked)
    await assert.rejects(
      () => execFileAsync(
        process.execPath,
        [
          scriptPath,
          '--username',
          'second_super',
          '--email',
          'second@hf-studio.local',
          '--password',
          'SecondSuperPass123!',
        ],
        { env: cliEnv },
      ),
    );

    await assert.rejects(
      () => bootstrapSuperAdmin({
        username: 'third_super',
        email: 'third@hf-studio.local',
        password: 'ThirdSuperPass123!',
        providedSecret: 'boot-secret-196',
      }),
      /locked/i,
    );

    // Super Admin can sign in immediately with no forced password change
    const superClient = new TestHttpClient(baseUrl);
    await superClient.refreshCsrf('/login');
    const loginRes = await superClient.postForm('/login', {
      identifier: 'root_super',
      password: 'SuperRootPass123!',
    });
    assert.equal(loginRes.status, 302);
    const superUuid = extractUserUuidFromLocation(loginRes.headers.get('location'));
    assert.ok(superUuid, 'Expected user-scoped redirect location for super admin login');
    assert.equal(loginRes.headers.get('location'), `/files/${superUuid}/recent#`);
    superClient.setUserUuid(superUuid);

    const { res: superAdminCheck } = await superClient.getHtml('/admin');
    assert.equal(superAdminCheck.status, 200);

    const { sqlite } = getDatabase();
    const auditRows = sqlite.prepare('SELECT action, details_json FROM audit_logs').all();
    assert.equal(auditRows.some((r) => r.action === 'bootstrap_super_admin'), true);
    for (const row of auditRows) {
      assert.equal(row.details_json.includes('SuperRootPass123!'), false);
      assert.equal(row.details_json.includes('scrypt$'), false);
    }
  }, { bootstrapSecret: 'boot-secret-196' });
});

test('Stage 19.6 RBAC & Privilege Escalation Protection: super_admin vs admin vs user boundaries', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const superAdmin = await bootstrapSuperAdmin({
      username: 'superroot',
      email: 'superroot@hf-studio.local',
      displayName: 'Super Root',
      password: 'SuperPassword123!',
    });

    const { user: ordinaryAdmin } = await createManagedUser({
      actorUserId: superAdmin.id,
      username: 'staffadmin',
      email: 'staffadmin@hf-studio.local',
      displayName: 'Staff Admin',
      role: 'admin',
      temporaryPassword: 'StaffAdminPass123!',
    });

    const { user: normalUser } = await createManagedUser({
      actorUserId: superAdmin.id,
      username: 'regularuser',
      email: 'regularuser@hf-studio.local',
      displayName: 'Regular User',
      role: 'user',
      temporaryPassword: 'RegularUserPass123!',
    });

    // Clear mustChangePassword for test logins
    const { sqlite } = getDatabase();
    sqlite.prepare('UPDATE users SET must_change_password = 0 WHERE id IN (?, ?)').run(ordinaryAdmin.id, normalUser.id);

    const superClient = new TestHttpClient(baseUrl);
    await superClient.refreshCsrf('/login');
    const superLogin = await superClient.postForm('/login', { identifier: 'superroot', password: 'SuperPassword123!' });
    superClient.setUserUuid(extractUserUuidFromLocation(superLogin.headers.get('location')));

    const adminClient = new TestHttpClient(baseUrl);
    await adminClient.refreshCsrf('/login');
    const adminLogin = await adminClient.postForm('/login', { identifier: 'staffadmin', password: 'StaffAdminPass123!' });
    adminClient.setUserUuid(extractUserUuidFromLocation(adminLogin.headers.get('location')));

    const userClient = new TestHttpClient(baseUrl);
    await userClient.refreshCsrf('/login');
    const userLogin = await userClient.postForm('/login', { identifier: 'regularuser', password: 'RegularUserPass123!' });
    userClient.setUserUuid(extractUserUuidFromLocation(userLogin.headers.get('location')));

    // 1. Admin retains /admin capabilities and DOES NOT see Super Admin menus
    const { res: adminDashRes, text: adminDashHtml } = await adminClient.getHtml('/admin');
    assert.equal(adminDashRes.status, 200);
    assertSafeRenderedPage(adminDashHtml, 'Admin Dashboard');
    assert.equal(adminDashHtml.includes('/admin/registration-requests'), false);
    assert.equal(adminDashHtml.includes('/admin/messages'), false);

    // 2. Super Admin sees Registration Requests and Messages + Workspace dropdown Admin Console link
    const { res: superDashRes, text: superDashHtml } = await superClient.getHtml('/admin');
    assert.equal(superDashRes.status, 200);
    assertSafeRenderedPage(superDashHtml, 'Super Admin Dashboard');
    assert.match(superDashHtml, /\/admin\/registration-requests/);
    assert.match(superDashHtml, /\/admin\/messages/);
    assert.match(superDashHtml, /Super Admin/);

    const { res: superFilesRes, text: superFilesHtml } = await superClient.getHtml(superClient.workspaceUrls.root);
    assert.equal(superFilesRes.status, 200);
    assert.match(superFilesHtml, /Admin Console/);

    // 3. Ordinary Admin blocked from all Super Admin routes & APIs (403)
    const adminBlockedUrls = [
      '/admin/registration-requests',
      '/admin/registration-requests/reg_nonexistent',
      '/admin/messages',
      '/admin/messages/msg_nonexistent',
    ];
    for (const url of adminBlockedUrls) {
      const { res, text } = await adminClient.getHtml(url);
      assert.equal(res.status, 403, `Admin must receive 403 on GET ${url}`);
      assertSafeRenderedPage(text, `Forbidden ${url}`);
    }

    const adminBlockedPosts = [
      '/admin/registration-requests/reg_nonexistent/approve',
      '/admin/registration-requests/reg_nonexistent/reject',
      '/admin/messages/msg_nonexistent/status',
      '/admin/messages/msg_nonexistent/delete',
    ];
    for (const url of adminBlockedPosts) {
      const res = await adminClient.postForm(url, {});
      assert.equal(res.status, 403, `Admin must receive 403 on POST ${url}`);
    }

    const adminApiReq = await adminClient.apiJson('/api/super-admin/registration-requests');
    assert.equal(adminApiReq.res.status, 403);
    assert.equal(adminApiReq.data.code, 'FORBIDDEN_SUPER_ADMIN_ONLY');

    const adminApiMsg = await adminClient.apiJson('/api/super-admin/messages');
    assert.equal(adminApiMsg.res.status, 403);
    assert.equal(adminApiMsg.data.code, 'FORBIDDEN_SUPER_ADMIN_ONLY');

    // 4. Ordinary Admin CANNOT create, promote, edit, reset password, or delete super_admin
    const normalUserUuid = normalUser.id.replace(/^usr_/, '');
    const superAdminUuid = superAdmin.id.replace(/^usr_/, '');

    const createSuperRes = await adminClient.postForm('/admin/users/create', {
      username: 'escalated',
      email: 'escalated@hf-studio.local',
      displayName: 'Escalated',
      role: 'super_admin',
      temporaryPassword: 'EscalatedPass123!',
    });
    assert.equal(createSuperRes.status, 403);

    const promoteRes = await adminClient.postForm(`/admin/users/${normalUserUuid}`, {
      username: 'regularuser',
      email: 'regularuser@hf-studio.local',
      displayName: 'Regular User',
      role: 'super_admin',
      status: 'active',
    });
    assert.equal(promoteRes.status, 403);

    const editSuperRes = await adminClient.postForm(`/admin/users/${superAdminUuid}`, {
      username: 'superroot',
      email: 'superroot@hf-studio.local',
      displayName: 'Hacked Name',
      role: 'user',
      status: 'disabled',
    });
    assert.equal(editSuperRes.status, 403);

    const resetSuperRes = await adminClient.postForm(`/admin/users/${superAdminUuid}/reset-password`, {
      temporaryPassword: 'HackedPass123!',
    });
    assert.equal(resetSuperRes.status, 403);

    const deleteSuperRes = await adminClient.postForm(`/admin/users/${superAdminUuid}/delete`, {
      projectPolicy: 'reject',
    });
    assert.equal(deleteSuperRes.status, 403);

    // Service-level defense in depth
    assert.throws(
      () => updateManagedUser({ actorUserId: ordinaryAdmin.id, targetUserId: superAdmin.id, status: 'disabled' }),
      /only a super administrator/i,
    );
    await assert.rejects(
      () => resetManagedUserPassword({ actorUserId: ordinaryAdmin.id, targetUserId: superAdmin.id }),
      /only a super administrator/i,
    );
    assert.throws(
      () => deleteManagedUser({ actorUserId: ordinaryAdmin.id, targetUserId: superAdmin.id }),
      /only a super administrator/i,
    );

    // Viewing super_admin detail as ordinary admin hides edit/reset/delete forms
    const { res: superDetailView, text: superDetailHtml } = await adminClient.getHtml(`/admin/users/${superAdminUuid}`);
    assert.equal(superDetailView.status, 200);
    assert.match(superDetailHtml, /Protected Super Administrator Account/);
    assert.equal(superDetailHtml.includes(`/admin/users/${superAdminUuid}/reset-password`), false);
    assert.equal(superDetailHtml.includes(`/admin/users/${superAdminUuid}/delete`), false);

    // 5. Regular user blocked from both Admin & Super Admin endpoints
    const userAdmin = await userClient.getHtml('/admin');
    assert.equal(userAdmin.res.status, 403);
    const userApi = await userClient.apiJson('/api/super-admin/messages');
    assert.equal(userApi.res.status, 403);
  });
});

test('Stage 19.6 Registration Workflow: /login link, validation, atomic uniqueness, race safety, approval & rejection', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const superAdmin = await bootstrapSuperAdmin({
      username: 'superroot',
      email: 'superroot@hf-studio.local',
      displayName: 'Super Root',
      password: 'SuperPassword123!',
    });

    // 1. /login displays "No account? Create One" linking to /register
    const guest = new TestHttpClient(baseUrl);
    const { res: loginGetRes, text: loginHtml } = await guest.getHtml('/login');
    assert.equal(loginGetRes.status, 200);
    assert.match(loginHtml, /No account\?\s*<a href="\/register">Create One<\/a>/);
    assertSafeRenderedPage(loginHtml, 'Login Page');

    // 2. GET /register renders 5 fields + honeypot + _formToken under strict CSP
    const { res: regGetRes, text: regHtml } = await guest.getHtml('/register');
    assert.equal(regGetRes.status, 200);
    assertSafeRenderedPage(regHtml, 'Register Page');
    assert.match(regHtml, /name="username"/);
    assert.match(regHtml, /name="email"/);
    assert.match(regHtml, /name="displayName"/);
    assert.match(regHtml, /name="password"/);
    assert.match(regHtml, /name="confirmPassword"/);
    assert.match(regHtml, /class="sr-honeypot"/);
    const initialToken = extractFormToken(regHtml);
    assert.ok(initialToken.length > 10);

    // 3. Anti-bot timing check: immediate submit <900ms rejected with 429
    const tooFastRes = await guest.postForm('/register', {
      _formToken: initialToken,
      website: '',
      username: 'toofast',
      email: 'toofast@example.com',
      displayName: 'Too Fast',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!',
    });
    assert.equal(tooFastRes.status, 429);

    // Wait past min submit age, test validation & spam traps
    await waitPastMinSubmitAge();
    const { text: regHtml2 } = await guest.getHtml('/register');
    const token2 = extractFormToken(regHtml2);
    await waitPastMinSubmitAge();

    const honeypotRes = await guest.postForm('/register', {
      _formToken: token2,
      website: 'https://spam-bot.invalid',
      username: 'spambot1',
      email: 'spambot1@example.com',
      displayName: 'Spam Bot',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!',
    });
    assert.equal(honeypotRes.status, 400);

    const { text: regHtml3 } = await guest.getHtml('/register');
    const token3 = extractFormToken(regHtml3);
    await waitPastMinSubmitAge();

    // Unexpected role field injection rejected
    const unexpectedFieldRes = await guest.postForm('/register', {
      _formToken: token3,
      website: '',
      username: 'hacker1',
      email: 'hacker1@example.com',
      displayName: 'Hacker One',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!',
      role: 'super_admin',
    });
    assert.equal(unexpectedFieldRes.status, 400);

    // Valid registration creates PENDING request (not active user)
    const { text: regHtml4 } = await guest.getHtml('/register');
    const token4 = extractFormToken(regHtml4);
    await waitPastMinSubmitAge();

    const okRegRes = await guest.postForm('/register', {
      _formToken: token4,
      website: '',
      username: 'Alice.Applicant',
      email: 'ALICE.Applicant@example.com',
      displayName: 'Alice Applicant',
      password: 'AlicePassword123!',
      confirmPassword: 'AlicePassword123!',
    });
    assert.equal(okRegRes.status, 201);
    const okRegHtml = await okRegRes.text();
    assert.match(okRegHtml, /await|review|submitted/i);

    const { sqlite } = getDatabase();
    const pendingRow = sqlite
      .prepare('SELECT id, username, email, status, password_hash FROM registration_requests WHERE username = ?')
      .get('alice.applicant');
    assert.ok(pendingRow);
    assert.equal(pendingRow.email, 'alice.applicant@example.com');
    assert.equal(pendingRow.status, 'pending');
    assert.match(pendingRow.password_hash, /^scrypt\$/);

    // Must not exist in users yet, and login returns uniform 401
    assert.equal(sqlite.prepare('SELECT id FROM users WHERE username = ?').get('alice.applicant'), undefined);

    const pendingLoginClient = new TestHttpClient(baseUrl);
    await pendingLoginClient.refreshCsrf('/login');
    const pendingLoginAttempt = await pendingLoginClient.postForm('/login', {
      identifier: 'alice.applicant',
      password: 'AlicePassword123!',
    });
    assert.equal(pendingLoginAttempt.status, 401);
    const pendingLoginBody = await pendingLoginAttempt.text();

    await pendingLoginClient.refreshCsrf('/login');
    const ghostLoginAttempt = await pendingLoginClient.postForm('/login', {
      identifier: 'definitely_nonexistent_user',
      password: 'AlicePassword123!',
    });
    assert.equal(ghostLoginAttempt.status, 401);
    const ghostLoginBody = await ghostLoginAttempt.text();
    assert.equal(pendingLoginBody.includes('Login failed'), true);
    assert.equal(ghostLoginBody.includes('Login failed'), true);
    const normalizeLoginHtml = (html) => html
      .replace(/name="_csrf" value="[^"]*"/g, 'name="_csrf" value=""')
      .replace(/name="csrf-token" content="[^"]*"/g, 'name="csrf-token" content=""')
      .replace(/name="identifier"[\s\S]*?value="[^"]*"/g, 'name="identifier" value=""');
    assert.equal(
      normalizeLoginHtml(pendingLoginBody),
      normalizeLoginHtml(ghostLoginBody),
      'Pending and non-existent login responses must be uniform',
    );

    // Duplicate username / email against pending request & existing user rejected
    const { text: regHtml5 } = await guest.getHtml('/register');
    const token5 = extractFormToken(regHtml5);
    await waitPastMinSubmitAge();
    const dupPendingRes = await guest.postForm('/register', {
      _formToken: token5,
      website: '',
      username: 'alice.applicant',
      email: 'other@example.com',
      displayName: 'Duplicate Alice',
      password: 'OtherPassword123!',
      confirmPassword: 'OtherPassword123!',
    });
    assert.equal(dupPendingRes.status, 409);

    // Concurrent race condition check on service layer
    const raceResults = await Promise.allSettled([
      submitRegistrationRequest({
        username: 'race_user',
        email: 'race@example.com',
        displayName: 'Race One',
        password: 'RacePassword123!',
        confirmPassword: 'RacePassword123!',
      }),
      submitRegistrationRequest({
        username: 'race_user',
        email: 'race@example.com',
        displayName: 'Race Two',
        password: 'RacePassword123!',
        confirmPassword: 'RacePassword123!',
      }),
    ]);
    const fulfilledRace = raceResults.filter((r) => r.status === 'fulfilled');
    const rejectedRace = raceResults.filter((r) => r.status === 'rejected');
    assert.equal(fulfilledRace.length, 1, 'Exactly one concurrent registration may succeed');
    assert.equal(rejectedRace.length, 1, 'Exactly one concurrent registration must fail');
    assert.equal(rejectedRace[0].reason.status, 409);

    // Reset rate limiters before Super Admin approval & rejection assertions
    resetRateLimiters();

    // Super Admin views Registration Requests & approves Alice
    const superClient = new TestHttpClient(baseUrl);
    await superClient.refreshCsrf('/login');
    await superClient.postForm('/login', { identifier: 'superroot', password: 'SuperPassword123!' });

    const { res: reqListRes, text: reqListHtml } = await superClient.getHtml('/admin/registration-requests');
    assert.equal(reqListRes.status, 200);
    assertSafeRenderedPage(reqListHtml, 'Admin Registration Requests');
    assert.match(reqListHtml, /alice\.applicant/);
    assert.equal(reqListHtml.includes('scrypt$'), false, 'HTML must never expose password hashes');
    assert.equal(reqListHtml.includes('AlicePassword123!'), false);

    const apiReqList = await superClient.apiJson('/api/super-admin/registration-requests');
    assert.equal(apiReqList.res.status, 200);
    assert.equal(JSON.stringify(apiReqList.data).includes('scrypt$'), false);
    assert.equal(JSON.stringify(apiReqList.data).includes('passwordHash'), false);

    const approveRes = await superClient.postForm(`/admin/registration-requests/${pendingRow.id}/approve`, {
      role: 'super_admin', // tampering attempt must have zero effect
    });
    assert.equal(approveRes.status, 302);

    const activatedUser = sqlite.prepare('SELECT id, username, role, status, must_change_password FROM users WHERE username = ?').get('alice.applicant');
    assert.ok(activatedUser);
    assert.equal(activatedUser.role, 'user', 'Approval must only ever assign standard user role');
    assert.equal(activatedUser.status, 'active');
    assert.equal(activatedUser.must_change_password, 0);

    const approvedReqRow = sqlite.prepare('SELECT status, password_hash FROM registration_requests WHERE id = ?').get(pendingRow.id);
    assert.equal(approvedReqRow.status, 'approved');
    assert.equal(approvedReqRow.password_hash, '[CONSUMED]');

    // Double-approval rejected with 409
    assert.throws(
      () => approveRegistrationRequest({ actorUserId: superAdmin.id, requestId: pendingRow.id }),
      /already approved/i,
    );

    // Approved user signs in immediately without forced password change
    const aliceClient = new TestHttpClient(baseUrl);
    await aliceClient.refreshCsrf('/login');
    const aliceLogin = await aliceClient.postForm('/login', {
      identifier: 'alice.applicant',
      password: 'AlicePassword123!',
    });
    assert.equal(aliceLogin.status, 302);
    const aliceUuid = extractUserUuidFromLocation(aliceLogin.headers.get('location'));
    assert.ok(aliceUuid);
    assert.equal(aliceLogin.headers.get('location'), `/files/${aliceUuid}/recent#`);
    aliceClient.setUserUuid(aliceUuid);
    const aliceFiles = await aliceClient.getHtml(aliceClient.workspaceUrls.root);
    assert.equal(aliceFiles.res.status, 200);
    const aliceAdminForbidden = await aliceClient.getHtml('/admin');
    assert.equal(aliceAdminForbidden.res.status, 403);

    // Super Admin rejects the race_user request -> scrubs hash & releases identifier for reuse!
    const raceReqId = fulfilledRace[0].value.id;
    const rejectRes = await superClient.postForm(`/admin/registration-requests/${raceReqId}/reject`, {
      reviewNote: 'Please re-apply with team domain email',
    });
    assert.equal(rejectRes.status, 302);

    const rejectedReqRow = sqlite.prepare('SELECT status, password_hash, review_note FROM registration_requests WHERE id = ?').get(raceReqId);
    assert.equal(rejectedReqRow.status, 'rejected');
    assert.equal(rejectedReqRow.password_hash, '[SCRUBBED]');
    assert.equal(rejectedReqRow.review_note, 'Please re-apply with team domain email');

    // Rejected user cannot log in
    const rejectedLoginClient = new TestHttpClient(baseUrl);
    await rejectedLoginClient.refreshCsrf('/login');
    const rejectedLogin = await rejectedLoginClient.postForm('/login', {
      identifier: 'race_user',
      password: 'RacePassword123!',
    });
    assert.equal(rejectedLogin.status, 401);

    // Re-applying with released username/email succeeds cleanly!
    const reapplied = await submitRegistrationRequest({
      username: 'race_user',
      email: 'race@example.com',
      displayName: 'Race Reapplied',
      password: 'NewRacePassword123!',
      confirmPassword: 'NewRacePassword123!',
    });
    assert.equal(reapplied.status, 'pending');

    // Audit logs must contain zero plaintext passwords or hashes
    const logs = sqlite.prepare('SELECT details_json FROM audit_logs').all();
    for (const row of logs) {
      assert.equal(row.details_json.includes('scrypt$'), false);
      assert.equal(row.details_json.includes('AlicePassword123!'), false);
      assert.equal(row.details_json.includes('RacePassword123!'), false);
    }
  });
});

test('Stage 19.6 Contact System: Landing link, /contact anti-spam, XSS escaping & Super Admin Messages', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    await bootstrapSuperAdmin({
      username: 'superroot',
      email: 'superroot@hf-studio.local',
      displayName: 'Super Root',
      password: 'SuperPassword123!',
    });

    // 1. Landing page includes Contact link to /contact
    const guest = new TestHttpClient(baseUrl);
    const { res: landRes, text: landHtml } = await guest.getHtml('/');
    assert.equal(landRes.status, 200);
    assert.match(landHtml, /href="\/contact"[^>]*>Contact<\/a>/);

    // 2. GET /contact renders Send a Message with dark login shell & anti-spam fields
    const { res: contactGetRes, text: contactHtml } = await guest.getHtml('/contact');
    assert.equal(contactGetRes.status, 200);
    assertSafeRenderedPage(contactHtml, 'Contact Page');
    assert.match(contactHtml, /Send a Message/);
    assert.match(contactHtml, /name="name"/);
    assert.match(contactHtml, /name="email"/);
    assert.match(contactHtml, /name="subject"/);
    assert.match(contactHtml, /name="message"/);
    assert.match(contactHtml, /class="sr-honeypot"/);
    const cToken1 = extractFormToken(contactHtml);

    // 3. Too-fast submit rejected
    const fastContactRes = await guest.postForm('/contact', {
      _formToken: cToken1,
      company: '',
      name: 'Fast Bot',
      email: 'bot@example.com',
      subject: 'Fast Subject',
      message: 'This submission was sent far too rapidly.',
    });
    assert.equal(fastContactRes.status, 429);

    await waitPastMinSubmitAge();
    const { text: contactHtml2 } = await guest.getHtml('/contact');
    const cToken2 = extractFormToken(contactHtml2);
    await waitPastMinSubmitAge();

    // Honeypot filled rejected
    const trapContactRes = await guest.postForm('/contact', {
      _formToken: cToken2,
      company: 'Spam LLC',
      name: 'Trap Bot',
      email: 'trap@example.com',
      subject: 'Hello',
      message: 'Buy cheap things at this spam site.',
    });
    assert.equal(trapContactRes.status, 400);

    // Valid submission with XSS payload & multi-line body
    const { text: contactHtml3 } = await guest.getHtml('/contact');
    const cToken3 = extractFormToken(contactHtml3);
    await waitPastMinSubmitAge();

    const xssPayload = '<script>alert("xss")</script>\n<img src=x onerror="alert(2)">\nNeed Studio access.';
    const okContactRes = await guest.postForm('/contact', {
      _formToken: cToken3,
      company: '',
      name: 'Dana Visitor',
      email: 'Dana.Visitor@example.com',
      subject: 'Inquiry <script>alert(0)</script>',
      message: xssPayload,
    });
    assert.equal(okContactRes.status, 201);
    const okContactHtml = await okContactRes.text();
    assert.match(okContactHtml, />Message sent<\/button>/i);
    assert.match(okContactHtml, /Need access\?\s*<a href="\/login">Log in<\/a>/i);
    assert.equal(okContactHtml.includes('href="/register"'), false, '/contact must not link to /register');

    // Duplicate message content flood blocked cleanly with 429
    const { text: contactHtml4 } = await guest.getHtml('/contact');
    const cToken4 = extractFormToken(contactHtml4);
    await waitPastMinSubmitAge();
    const dupContactRes = await guest.postForm('/contact', {
      _formToken: cToken4,
      company: '',
      name: 'Dana Visitor',
      email: 'dana.visitor@example.com',
      subject: 'Inquiry <script>alert(0)</script>',
      message: xssPayload,
    });
    assert.equal(dupContactRes.status, 429);

    // Unauthenticated access to Super Admin messages rejected
    const anonMsgApi = await guest.apiJson('/api/super-admin/messages');
    assert.equal(anonMsgApi.res.status, 401);

    // Super Admin views, escapes XSS safely, toggles read/unread, and deletes message
    const superClient = new TestHttpClient(baseUrl);
    await superClient.refreshCsrf('/login');
    await superClient.postForm('/login', { identifier: 'superroot', password: 'SuperPassword123!' });

    const { res: msgListRes, text: msgListHtml } = await superClient.getHtml('/admin/messages');
    assert.equal(msgListRes.status, 200);
    assert.equal(msgListRes.headers.get('cache-control'), 'no-store');
    assertSafeRenderedPage(msgListHtml, 'Admin Messages List');
    assert.equal(msgListHtml.includes('<script>alert("xss")</script>'), false, 'Submitted script tag must never render unescaped');
    assert.match(msgListHtml, /&lt;script&gt;alert/);

    const { sqlite } = getDatabase();
    const msgRow = sqlite.prepare('SELECT id, status FROM contact_messages LIMIT 1').get();
    assert.equal(msgRow.status, 'unread');

    const { res: msgDetailRes, text: msgDetailHtml } = await superClient.getHtml(`/admin/messages/${msgRow.id}`);
    assert.equal(msgDetailRes.status, 200);
    assertSafeRenderedPage(msgDetailHtml, 'Admin Message Detail');
    assert.equal(msgDetailHtml.includes('<script>alert("xss")</script>'), false);
    assert.match(msgDetailHtml, /&lt;script&gt;alert\(&#34;xss&#34;\)&lt;\/script&gt;/);

    const markReadRes = await superClient.postForm(`/admin/messages/${msgRow.id}/status`, {
      status: 'read',
      returnTo: 'detail',
    });
    assert.equal(markReadRes.status, 302);
    assert.equal(sqlite.prepare('SELECT status FROM contact_messages WHERE id = ?').get(msgRow.id).status, 'read');

    const markUnreadRes = await superClient.postForm(`/admin/messages/${msgRow.id}/status`, {
      status: 'unread',
    });
    assert.equal(markUnreadRes.status, 302);
    assert.equal(sqlite.prepare('SELECT status FROM contact_messages WHERE id = ?').get(msgRow.id).status, 'unread');

    const deleteMsgRes = await superClient.postForm(`/admin/messages/${msgRow.id}/delete`, {});
    assert.equal(deleteMsgRes.status, 302);
    assert.equal(sqlite.prepare('SELECT id FROM contact_messages WHERE id = ?').get(msgRow.id), undefined);
  });
});

test('Stage 19.6 Security Guards: CSRF/Origin enforcement and Rate Limiting on /register & /contact', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const guest = new TestHttpClient(baseUrl);
    await guest.refreshCsrf('/register');

    // Cross-origin & invalid CSRF rejected
    const badCsrfReg = await guest.postForm('/register', {
      username: 'csrfuser',
      email: 'csrf@example.com',
      displayName: 'CSRF',
      password: 'Password123!',
      confirmPassword: 'Password123!',
    }, { csrfToken: 'bad-csrf' });
    assert.equal(badCsrfReg.status, 403);

    const badOriginContact = await guest.postForm('/contact', {
      name: 'Origin Test',
      email: 'origin@example.com',
      subject: 'Hello',
      message: 'Origin mismatch check message body.',
    }, { origin: 'https://attacker.invalid' });
    assert.equal(badOriginContact.status, 403);

    // Rate limit on /register (maxRequests 10 per IP)
    for (let i = 0; i < 10; i += 1) {
      const res = await guest.postForm('/register', {
        username: `user_${i}`,
        email: `u${i}@example.com`,
        displayName: `User ${i}`,
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });
      assert.notEqual(res.status, 429);
    }
    const regRateLimited = await guest.postForm('/register', {
      username: 'user_overflow',
      email: 'overflow@example.com',
      displayName: 'Overflow',
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    assert.equal(regRateLimited.status, 429);
    assert.ok(Number(regRateLimited.headers.get('retry-after')) >= 1);

    // Rate limit on /contact (maxRequests 8 per IP)
    const contactClient = new TestHttpClient(baseUrl);
    await contactClient.refreshCsrf('/contact');
    for (let i = 0; i < 8; i += 1) {
      const res = await contactClient.postForm('/contact', {
        name: 'Flooder',
        email: `flood${i}@example.com`,
        subject: `Subject ${i}`,
        message: `Flood body payload number ${i}.`,
      });
      assert.notEqual(res.status, 429);
    }
    const contactRateLimited = await contactClient.postForm('/contact', {
      name: 'Flooder',
      email: 'flood_over@example.com',
      subject: 'Subject Overflow',
      message: 'Flood body overflow test.',
    });
    assert.equal(contactRateLimited.status, 429);
    assert.ok(Number(contactRateLimited.headers.get('retry-after')) >= 1);
  });
});

test('Stage 19.6 Environment Variable Bootstrap, Concurrency Safety, and Audited Server Recovery', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    // 1. Existing ordinary admin must NOT be modified or deleted (legacy pre-extension DB)
    await seedLegacyOrdinaryAdmin({
      username: 'preexistingadmin',
      email: 'preexisting@hf-studio.local',
      password: 'AdminPassword123!',
    });

    assert.equal(hasAnyAdmin(), true);
    assert.equal(hasAnySuperAdmin(), false);

    const scriptPath = path.resolve(process.cwd(), 'scripts/bootstrap-super-admin.js');

    // 2. Pure Environment Variable Bootstrap (zero CLI credential flags)
    const envBootstrapConfig = {
      ...process.env,
      HF_STUDIO_DB_PATH: ENV.DB_PATH,
      HF_STUDIO_STORAGE_DIR: ENV.STORAGE_DIR,
      HF_STUDIO_BOOTSTRAP_SECRET: 'boot-secret-env-test',
      SUPER_ADMIN_USERNAME: 'env_superadmin',
      SUPER_ADMIN_EMAIL: 'env_superadmin@hf-studio.local',
      SUPER_ADMIN_DISPLAY_NAME: 'Environment Super Admin',
      SUPER_ADMIN_PASSWORD: 'EnvSuperPassword123!',
    };

    const { stdout } = await execFileAsync(
      process.execPath,
      [scriptPath],
      { env: envBootstrapConfig },
    );

    const parsed = JSON.parse(stdout);
    assert.equal(parsed.status, 'created');
    assert.equal(parsed.superAdmin.username, 'env_superadmin');
    assert.equal(parsed.superAdmin.role, 'super_admin');
    assert.equal(stdout.includes('EnvSuperPassword123!'), false, 'Password must never appear in stdout');
    assert.equal(stdout.includes('scrypt$'), false, 'Password hash must never appear in stdout');
    assert.equal(hasAnySuperAdmin(), true);

    // Verify existing admin is completely untouched
    const { sqlite } = getDatabase();
    const existingAdmin = sqlite.prepare("SELECT * FROM users WHERE username = 'preexistingadmin'").get();
    assert.ok(existingAdmin, 'Pre-existing admin must remain in database');
    assert.equal(existingAdmin.role, 'admin');

    // 3. Second execution with env variables is strictly locked
    await assert.rejects(
      () => execFileAsync(process.execPath, [scriptPath], { env: envBootstrapConfig }),
      (err) => {
        assert.ok(err.stderr.includes('locked') || err.message.includes('locked'));
        return true;
      },
    );

    // 4. Recovery with invalid secret must be rejected (403)
    await assert.rejects(
      () => execFileAsync(
        process.execPath,
        [scriptPath, '--recovery', '--password', 'NewRecoveryPass123!', '--secret', 'wrong-secret'],
        { env: { ...envBootstrapConfig, HF_STUDIO_BOOTSTRAP_SECRET: 'boot-secret-env-test' } },
      ),
    );

    // 5. Audited server-side recovery with valid secret
    const { stdout: recoveryStdout } = await execFileAsync(
      process.execPath,
      [
        scriptPath,
        '--recovery',
        '--password',
        'NewRecoveryPass123!',
        '--secret',
        'boot-secret-env-test',
        '--reason',
        'Disaster recovery drill',
      ],
      { env: { ...envBootstrapConfig, HF_STUDIO_BOOTSTRAP_SECRET: 'boot-secret-env-test' } },
    );

    const recoveryParsed = JSON.parse(recoveryStdout);
    assert.equal(recoveryParsed.status, 'recovered');
    assert.equal(recoveryParsed.superAdmin.username, 'env_superadmin');
    assert.equal(recoveryStdout.includes('NewRecoveryPass123!'), false);

    // Verify audit log entry for recovery
    const recoveryAudit = sqlite
      .prepare("SELECT * FROM audit_logs WHERE action = 'super_admin_recovery'")
      .get();
    assert.ok(recoveryAudit, 'Recovery action must be recorded in audit_logs');
    assert.ok(recoveryAudit.details_json.includes('Disaster recovery drill'));
    assert.equal(recoveryAudit.details_json.includes('NewRecoveryPass123!'), false);
    assert.equal(recoveryAudit.details_json.includes('scrypt$'), false);

    // Old password must fail login
    const client = new TestHttpClient(baseUrl);
    await client.refreshCsrf('/login');
    const oldLoginRes = await client.postForm('/login', {
      identifier: 'env_superadmin',
      password: 'EnvSuperPassword123!',
    });
    assert.equal(oldLoginRes.status, 401);

    // New recovered password must succeed
    await client.refreshCsrf('/login');
    const newLoginRes = await client.postForm('/login', {
      identifier: 'env_superadmin',
      password: 'NewRecoveryPass123!',
    });
    assert.equal(newLoginRes.status, 302);
    const recoveredUuid = extractUserUuidFromLocation(newLoginRes.headers.get('location'));
    assert.ok(recoveredUuid);
    assert.equal(newLoginRes.headers.get('location'), `/files/${recoveredUuid}/recent#`);
    client.setUserUuid(recoveredUuid);

    // 6. Super Admin verification after login
    const { res: adminPageRes, text: adminPageHtml } = await client.getHtml('/admin');
    assert.equal(adminPageRes.status, 200);
    assert.match(adminPageHtml, /Super Admin/);
    assert.match(adminPageHtml, /\/admin\/registration-requests/);
    assert.match(adminPageHtml, /\/admin\/messages/);

    const { res: settingsRes, text: settingsHtml } = await client.getHtml(client.workspaceUrls.settings);
    assert.equal(settingsRes.status, 200);
    assert.match(settingsHtml, /status-tag--super-admin/);
  }, { bootstrapSecret: 'boot-secret-env-test' });
});

test('Stage 19.6 Atomic Concurrency Safety: simultaneous bootstrap prevents duplicate super_admin', async () => {
  await withIsolatedServer(async () => {
    assert.equal(hasAnySuperAdmin(), false);

    // Attempt two simultaneous bootstrapSuperAdmin calls concurrently
    const results = await Promise.allSettled([
      bootstrapSuperAdmin({
        username: 'race_super_1',
        email: 'race1@hf-studio.local',
        displayName: 'Race Super 1',
        password: 'RacePassword123!',
      }),
      bootstrapSuperAdmin({
        username: 'race_super_2',
        email: 'race2@hf-studio.local',
        displayName: 'Race Super 2',
        password: 'RacePassword123!',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    assert.equal(fulfilled.length, 1, 'Exactly one concurrent bootstrap must succeed');
    assert.equal(rejected.length, 1, 'Concurrent competing bootstrap must be rejected');
    assert.match(rejected[0].reason.message, /exists|locked/i);

    // Ensure database contains exactly 1 super_admin
    const { sqlite } = getDatabase();
    const countRow = sqlite.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin'").get();
    assert.equal(Number(countRow.count), 1, 'Must have strictly 1 super_admin in database');
  });
});

