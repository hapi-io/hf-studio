import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getDatabase } from '../apps/server/src/database/client.js';
import {
  bootstrapSuperAdmin,
} from '../apps/server/src/services/authService.js';
import {
  completePasswordRecovery,
  generatePasswordRecoveryLink,
  PASSWORD_RECOVERY_TTL_MS,
  submitPasswordRecoveryRequest,
  verifyPasswordRecoveryToken,
} from '../apps/server/src/services/passwordRecoveryService.js';
import {
  generateEntityId,
  hashPassword,
  sha256Hex,
} from '../apps/server/src/security/crypto.js';
import {
  TestHttpClient,
  withIsolatedServer,
} from './helpers/testServer.js';

function assertSafeRenderedPage(html, label) {
  assert.equal(/\sstyle="/i.test(html), false, `${label} must have zero inline style attributes`);
  assert.equal(/\son[a-z]+="/i.test(html), false, `${label} must have zero inline event handlers`);
  assert.equal(html.includes('Figma'), false, `${label} must not reference third-party Figma branding`);
  assert.equal(html.includes('scrypt$'), false, `${label} must never leak password hashes`);
}

async function seedUser({ username, email, displayName, role, status = 'active', password = 'Password123!' }) {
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
  return { id, username, email, displayName, role, status };
}

async function loginClient(baseUrl, identifier, password) {
  const client = new TestHttpClient(baseUrl);
  const res = await client.postForm('/login', { identifier, password });
  assert.equal(res.status, 302, `Login must redirect on success (got ${res.status})`);
  return client;
}

test('Stage 19.8 Part 1: Password Recovery Link 403 Fix, Origin/CSRF verification & RBAC controls', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const { sqlite } = getDatabase();

    // 1. Bootstrap super admin, admin, and a standard user
    await bootstrapSuperAdmin({
      username: 'root_super',
      email: 'root_super@hf-studio.local',
      displayName: 'Root Super Admin',
      password: 'SuperPassword123!',
    });
    await seedUser({
      username: 'staff_admin',
      email: 'staff_admin@hf-studio.local',
      displayName: 'Staff Administrator',
      role: 'admin',
      password: 'StaffPassword123!',
    });
    const normalUser = await seedUser({
      username: 'regular_alice',
      email: 'alice@hf-studio.local',
      displayName: 'Alice Regular',
      role: 'user',
      password: 'AlicePassword123!',
    });
    const disabledUser = await seedUser({
      username: 'disabled_bob',
      email: 'bob@hf-studio.local',
      displayName: 'Bob Disabled',
      role: 'user',
      status: 'disabled',
    });

    // Create authenticated clients
    const superClient = await loginClient(baseUrl, 'root_super', 'SuperPassword123!');
    const adminClient = await loginClient(baseUrl, 'staff_admin', 'StaffPassword123!');
    const userClient = await loginClient(baseUrl, 'regular_alice', 'AlicePassword123!');
    const guestClient = new TestHttpClient(baseUrl);

    // 2. Submit password recovery request for normalUser
    submitPasswordRecoveryRequest({ email: normalUser.email });
    const reqRow = sqlite
      .prepare("SELECT id FROM password_recovery_requests WHERE user_id = ? AND status = 'pending'")
      .get(normalUser.id);
    assert.ok(reqRow, 'Pending recovery request must exist in database');
    const reqId = reqRow.id;

    // 3. Authorized Staff Admin can view detail page (Referrer-Policy: strict-origin-when-cross-origin on GET)
    const { res: detailRes, text: detailHtml } = await adminClient.getHtml(`/admin/password-recovery-requests/${reqId}`);
    assert.equal(detailRes.status, 200);
    assert.match(detailRes.headers.get('referrer-policy') || '', /strict-origin-when-cross-origin/i);
    assertSafeRenderedPage(detailHtml, 'Admin Password Recovery Request Detail');
    assert.ok(detailHtml.includes('Request Details'));
    assert.ok(detailHtml.includes('Manual Recovery Link'));
    assert.ok(detailHtml.includes('24 hours'));

    // 4. Authorized Staff Admin can generate recovery link via POST
    const genRes = await adminClient.postForm(`/admin/password-recovery-requests/${reqId}/generate-link`, {});
    assert.equal(genRes.status, 200);
    assert.match(genRes.headers.get('cache-control') || '', /no-store/i);
    assert.match(genRes.headers.get('referrer-policy') || '', /no-referrer/i);
    const genHtml = await genRes.text();
    assertSafeRenderedPage(genHtml, 'Generated Recovery Link Page');
    assert.ok(genHtml.includes('One-Time Recovery Link'));
    assert.ok(genHtml.includes('data-copy-trigger'));
    assert.ok(genHtml.includes('data-copy-value'));
    assert.ok(genHtml.includes('(24 hours)'));

    const tokenMatch = genHtml.match(/\/reset-password\?token=([A-Za-z0-9_-]+)/);
    assert.ok(tokenMatch, 'Response must display reset password URL containing one-time token');
    const rawToken = decodeURIComponent(tokenMatch[1]);
    const expectedHash = sha256Hex(rawToken);

    // DB verify: only SHA-256 hash stored, not plaintext
    const dbRow = sqlite.prepare('SELECT status, token_hash FROM password_recovery_requests WHERE id = ?').get(reqId);
    assert.equal(dbRow.status, 'link_generated');
    assert.equal(dbRow.token_hash, expectedHash);
    assert.equal(dbRow.token_hash.includes(rawToken), false);

    // 5. Subsequent GET does NOT reveal the raw token again
    const { text: secondDetailHtml } = await adminClient.getHtml(`/admin/password-recovery-requests/${reqId}`);
    assert.equal(secondDetailHtml.includes(rawToken), false, 'Raw token must not appear on subsequent GET');

    // 6. Super Admin can also generate recovery link for normal user or another Super Admin
    submitPasswordRecoveryRequest({ email: 'root_super@hf-studio.local' });
    const superReqRow = sqlite
      .prepare("SELECT r.id FROM password_recovery_requests r INNER JOIN users u ON u.id = r.user_id WHERE u.username = 'root_super' AND r.status = 'pending'")
      .get();
    assert.ok(superReqRow);

    // Ordinary admin cannot generate link for Super Admin target (403)
    const adminOnSuperRes = await adminClient.postForm(`/admin/password-recovery-requests/${superReqRow.id}/generate-link`, {});
    assert.equal(adminOnSuperRes.status, 403);

    // Super Admin can generate link for Super Admin target (200)
    await superClient.refreshCsrf(`/admin/password-recovery-requests/${superReqRow.id}`);
    const superOnSuperRes = await superClient.postForm(`/admin/password-recovery-requests/${superReqRow.id}/generate-link`, {});
    assert.equal(superOnSuperRes.status, 200);

    // 7. Guest is rejected with 403 or redirect to login
    const guestRes = await guestClient.postForm(`/admin/password-recovery-requests/${reqId}/generate-link`, {});
    assert.ok(guestRes.status === 403 || guestRes.status === 302);

    // 8. Regular user is rejected with 403
    const userRes = await userClient.postForm(`/admin/password-recovery-requests/${reqId}/generate-link`, {});
    assert.equal(userRes.status, 403);

    // 9. Request without valid CSRF is rejected with 403
    const badCsrfRes = await adminClient.postForm(
      `/admin/password-recovery-requests/${reqId}/generate-link`,
      {},
      { csrfToken: 'invalid-csrf-token-12345678901234567890' },
    );
    assert.equal(badCsrfRes.status, 403);

    // 10. Request with invalid/untrusted Origin is rejected with 403
    const badOriginRes = await adminClient.postForm(
      `/admin/password-recovery-requests/${reqId}/generate-link`,
      {},
      { origin: 'https://evil-hacker-site.org' },
    );
    assert.equal(badOriginRes.status, 403);

    // 11. Request with Origin: null and valid same-origin Referer succeeds
    await adminClient.refreshCsrf(`/admin/password-recovery-requests/${reqId}`);
    const nullOriginRes = await adminClient.request(`/admin/password-recovery-requests/${reqId}/generate-link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'null',
        Referer: `${baseUrl}/admin/password-recovery-requests/${reqId}`,
      },
      body: new URLSearchParams({ _csrf: adminClient.csrfToken }).toString(),
    });
    assert.equal(nullOriginRes.status, 200);

    // 12. Nonexistent request ID returns 404
    const notFoundRes = await adminClient.postForm('/admin/password-recovery-requests/pwr_nonexistent/generate-link', {});
    assert.equal(notFoundRes.status, 404);
  });
});

test('Stage 19.8 Part 2: 24-Hour Expiration, Boundary Check, Single-Use & Revocation', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const { sqlite } = getDatabase();

    // 1. Verify constant is exactly 24 hours (86,400,000 ms)
    assert.equal(PASSWORD_RECOVERY_TTL_MS, 24 * 60 * 60 * 1000, 'PASSWORD_RECOVERY_TTL_MS must be exactly 24 hours');

    const superAdmin = await bootstrapSuperAdmin({
      username: 'ttl_super',
      email: 'ttl_super@hf-studio.local',
      displayName: 'TTL Super Admin',
      password: 'SuperPassword123!',
    });
    const targetUser = await seedUser({
      username: 'target_ttl_user',
      email: 'target_ttl@hf-studio.local',
      displayName: 'Target TTL User',
      role: 'user',
    });

    submitPasswordRecoveryRequest({ email: targetUser.email });
    const reqRow = sqlite
      .prepare("SELECT id FROM password_recovery_requests WHERE user_id = ? AND status = 'pending'")
      .get(targetUser.id);
    assert.ok(reqRow);

    const gen = generatePasswordRecoveryLink({
      actorUserId: superAdmin.id,
      requestId: reqRow.id,
      baseUrl,
    });

    const now = Date.now();
    // Expiration must be within 5 seconds of now + 24 hours
    const diff = Math.abs(gen.expiresAt - (now + 24 * 60 * 60 * 1000));
    assert.ok(diff < 5000, `Expiration must be 24 hours from now (diff: ${diff}ms)`);

    const rawToken = new URL(gen.recoveryUrlOnce).searchParams.get('token');
    assert.ok(rawToken && rawToken.length >= 32);

    // 2. Token verified before 24 hours: VALID
    const validCheck = verifyPasswordRecoveryToken(rawToken);
    assert.equal(validCheck.valid, true);
    assert.equal(validCheck.email, targetUser.email);

    // 3. Token at exactly 23h 59m (before 24h): VALID
    sqlite
      .prepare('UPDATE password_recovery_requests SET token_expires_at = ? WHERE id = ?')
      .run(Date.now() + 60 * 1000, reqRow.id); // 1 minute in future
    const almostExpCheck = verifyPasswordRecoveryToken(rawToken);
    assert.equal(almostExpCheck.valid, true);

    // 4. Token after 24 hours: EXPIRED
    sqlite
      .prepare('UPDATE password_recovery_requests SET token_expires_at = ? WHERE id = ?')
      .run(Date.now() - 1000, reqRow.id); // 1 second in past
    const expiredCheck = verifyPasswordRecoveryToken(rawToken);
    assert.equal(expiredCheck.valid, false);
    assert.equal(expiredCheck.reason, 'expired');

    // 5. Single-use: Complete password recovery and ensure token cannot be used again
    submitPasswordRecoveryRequest({ email: targetUser.email });
    const freshReq = sqlite
      .prepare("SELECT id FROM password_recovery_requests WHERE user_id = ? AND status = 'pending'")
      .get(targetUser.id);
    const freshGen = generatePasswordRecoveryLink({
      actorUserId: superAdmin.id,
      requestId: freshReq.id,
      baseUrl,
    });
    const freshToken = new URL(freshGen.recoveryUrlOnce).searchParams.get('token');

    const completeResult = await completePasswordRecovery({
      rawToken: freshToken,
      newPassword: 'BrandNewSecurePassword123!',
      confirmPassword: 'BrandNewSecurePassword123!',
    });
    assert.equal(completeResult.completed, true);

    // Attempting to verify or use again: REJECTED (token_hash is scrubbed to NULL on completion)
    const secondVerify = verifyPasswordRecoveryToken(freshToken);
    assert.equal(secondVerify.valid, false);
    assert.equal(secondVerify.reason, 'invalid');

    await assert.rejects(
      async () => completePasswordRecovery({
        rawToken: freshToken,
        newPassword: 'AnotherPassword123!',
        confirmPassword: 'AnotherPassword123!',
      }),
      (err) => err.status === 400 && err.code === 'RECOVERY_TOKEN_INVALID',
    );

    // 6. Generating new link revokes/supersedes previous active link for the same user
    submitPasswordRecoveryRequest({ email: targetUser.email });
    const link1Req = sqlite
      .prepare("SELECT id FROM password_recovery_requests WHERE user_id = ? AND status = 'pending'")
      .get(targetUser.id);
    const link1Gen = generatePasswordRecoveryLink({
      actorUserId: superAdmin.id,
      requestId: link1Req.id,
      baseUrl,
    });
    const link1Token = new URL(link1Gen.recoveryUrlOnce).searchParams.get('token');

    // Generate link 2 for the same request
    const link2Gen = generatePasswordRecoveryLink({
      actorUserId: superAdmin.id,
      requestId: link1Req.id,
      baseUrl,
    });
    const link2Token = new URL(link2Gen.recoveryUrlOnce).searchParams.get('token');

    // Link 1 is now invalid / superseded
    const link1Verify = verifyPasswordRecoveryToken(link1Token);
    assert.equal(link1Verify.valid, false);

    // Link 2 is valid
    const link2Verify = verifyPasswordRecoveryToken(link2Token);
    assert.equal(link2Verify.valid, true);
  });
});

test('Stage 19.8 Part 3: Detail Pages Layout Alignment & Static CSS Contracts', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const { sqlite } = getDatabase();

    await bootstrapSuperAdmin({
      username: 'layout_super',
      email: 'layout_super@hf-studio.local',
      displayName: 'Layout Super Admin',
      password: 'SuperPassword123!',
    });
    const superClient = await loginClient(baseUrl, 'layout_super', 'SuperPassword123!');

    // Seed a pending registration request
    const regId = generateEntityId('reg');
    const now = Date.now();
    sqlite
      .prepare(
        `INSERT INTO registration_requests (id, username, email, display_name, password_hash, status, created_at, updated_at)
         VALUES (?, 'pending_candidate', 'candidate@hf-studio.local', 'Pending Candidate', 'scrypt$dummyhash', 'pending', ?, ?)`,
      )
      .run(regId, now, now);

    // 1. Check Registration Request Detail layout
    const { res: regRes, text: regHtml } = await superClient.getHtml(`/admin/registration-requests/${regId}`);
    assert.equal(regRes.status, 200);
    assertSafeRenderedPage(regHtml, 'Registration Request Detail');

    // Verify grid & aligned surface structure
    assert.ok(regHtml.includes('class="adm-detail-grid"'), 'Must use adm-detail-grid');
    assert.ok(regHtml.includes('class="adm-surface" aria-labelledby="reg-summary-heading"'), 'Request Details must use adm-surface');
    assert.ok(regHtml.includes('class="adm-dl adm-dl--surface"'), 'Request Details dl must use adm-dl--surface');
    assert.ok(regHtml.includes('class="adm-surface" aria-labelledby="reg-approve-heading"'), 'Approve Request must use adm-surface');
    assert.ok(regHtml.includes('class="adm-surface adm-surface--danger" aria-labelledby="reg-reject-heading"'), 'Reject Request must use adm-surface--danger');

    // 2. Seed a pending password recovery request
    const normalUser = await seedUser({
      username: 'rec_candidate',
      email: 'rec_candidate@hf-studio.local',
      displayName: 'Recovery Candidate',
      role: 'user',
    });
    submitPasswordRecoveryRequest({ email: normalUser.email });
    const pwrRow = sqlite.prepare("SELECT id FROM password_recovery_requests WHERE user_id = ?").get(normalUser.id);
    assert.ok(pwrRow);

    // 3. Check Password Recovery Request Detail layout
    const { res: pwrRes, text: pwrHtml } = await superClient.getHtml(`/admin/password-recovery-requests/${pwrRow.id}`);
    assert.equal(pwrRes.status, 200);
    assertSafeRenderedPage(pwrHtml, 'Password Recovery Request Detail');

    // Verify grid & aligned surface structure
    assert.ok(pwrHtml.includes('class="adm-detail-grid"'), 'Must use adm-detail-grid');
    assert.ok(pwrHtml.includes('class="adm-surface" aria-labelledby="recovery-summary-heading"'), 'Request Details must use adm-surface');
    assert.ok(pwrHtml.includes('class="adm-dl adm-dl--surface"'), 'Request Details dl must use adm-dl--surface');
    assert.ok(pwrHtml.includes('class="adm-surface" aria-labelledby="recovery-action-heading"'), 'Manual Recovery Link must use adm-surface');
    assert.ok(pwrHtml.includes('Generates a single-use token valid for <strong>24 hours</strong>.'), 'Copy must specify 24 hours');

    // 4. Verify CSS contracts in admin.css and site.css
    const adminCssPath = path.resolve(import.meta.dirname, '..', 'apps', 'web', 'public', 'css', 'admin.css');
    const adminCss = fs.readFileSync(adminCssPath, 'utf8');

    const siteCssPath = path.resolve(import.meta.dirname, '..', 'apps', 'web', 'public', 'css', 'site.css');
    const siteCss = fs.readFileSync(siteCssPath, 'utf8');

    // admin.css alignment rules
    assert.ok(adminCss.includes('.adm-dl--surface'), 'admin.css must contain .adm-dl--surface rules');
    assert.ok(adminCss.includes('.adm-surface .adm-dl'), 'admin.css must contain .adm-surface .adm-dl rules');
    assert.ok(adminCss.includes('@keyframes hf-btn-shake'), 'admin.css must contain @keyframes hf-btn-shake');
    assert.ok(adminCss.includes('.site-btn[data-state=\'error\']'), 'admin.css must contain .site-btn[data-state=\'error\']');
    assert.ok(adminCss.includes('prefers-reduced-motion: reduce'), 'admin.css must support prefers-reduced-motion: reduce');

    // site.css button feedback rules
    assert.ok(siteCss.includes('@keyframes hf-btn-shake'), 'site.css must contain @keyframes hf-btn-shake');
    assert.ok(siteCss.includes('.login-submit[data-state=\'error\']'), 'site.css must contain .login-submit[data-state=\'error\']');
    assert.ok(siteCss.includes('animation: hf-btn-shake 320ms'), 'site.css must apply 320ms shake animation');
    assert.ok(siteCss.includes('prefers-reduced-motion: reduce'), 'site.css must support prefers-reduced-motion: reduce');
  });
});
