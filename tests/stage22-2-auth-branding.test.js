import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import ejs from 'ejs';
import { getDatabase } from '../apps/server/src/database/client.js';
import { bootstrapSuperAdmin } from '../apps/server/src/services/authService.js';
import {
  generatePasswordRecoveryLink,
  submitPasswordRecoveryRequest,
} from '../apps/server/src/services/passwordRecoveryService.js';
import { generateEntityId, hashPassword } from '../apps/server/src/security/crypto.js';
import { TestHttpClient, withIsolatedServer } from './helpers/testServer.js';

const ROOT = process.cwd();

test('Stage 22.2: Auth and public error templates compile cleanly and comply with strict CSP', async () => {
  const templates = [
    'apps/web/views/partials/auth-brand-link.ejs',
    'apps/web/views/partials/error-page.ejs',
    'apps/web/views/pages/login.ejs',
    'apps/web/views/pages/register.ejs',
    'apps/web/views/pages/contact.ejs',
    'apps/web/views/pages/forgot-password.ejs',
    'apps/web/views/pages/reset-password.ejs',
    'apps/web/views/pages/setup.ejs',
    'apps/web/views/pages/not-found.ejs',
    'apps/web/views/pages/forbidden.ejs',
    'apps/web/views/pages/error.ejs',
  ];

  for (const rel of templates) {
    const full = path.join(ROOT, rel);
    const src = await fs.readFile(full, 'utf8');
    ejs.compile(src, { filename: full });
    assert.ok(!/\sstyle\s*=/i.test(src), `${rel} must not contain inline style=`);
    assert.ok(!/\son[a-z]+\s*=/i.test(src), `${rel} must not contain inline on*= handler`);
    assert.ok(!/<script(?![^>]*src=)/i.test(src), `${rel} must not contain inline executable <script>`);
  }
});

test('Stage 22.2: Consolidated brand CSS enlarges auth/public logos without borders while keeping landing & feedback intact', async () => {
  const siteCss = await fs.readFile(path.join(ROOT, 'apps/web/public/css/site.css'), 'utf8');
  const landingCss = await fs.readFile(path.join(ROOT, 'apps/web/public/css/landing.css'), 'utf8');

  assert.ok(siteCss.includes('.login-brand-link,\n.error-brand-link'));
  assert.ok(siteCss.includes('.login-brand-logo,\n.error-brand-logo'));
  assert.match(siteCss, /\.login-brand-logo,\s*\.error-brand-logo\s*\{[^}]*width:\s*56px;[^}]*height:\s*56px;/s);
  assert.match(siteCss, /\.login-brand-logo,\s*\.error-brand-logo\s*\{[^}]*border:\s*0;[^}]*border-radius:\s*0;[^}]*background:\s*transparent;[^}]*object-fit:\s*contain;[^}]*box-shadow:\s*none;/s);
  assert.match(siteCss, /@media\s*\(max-width:\s*480px\)\s*\{[\s\S]*?\.login-brand-logo,\s*\.error-brand-logo\s*\{[^}]*width:\s*48px;[^}]*height:\s*48px;/s);

  // Feedback button contracts preserved
  assert.ok(siteCss.includes('@keyframes hf-btn-shake'));
  assert.ok(siteCss.includes(".login-submit[data-state='error']"));
  assert.ok(siteCss.includes(".login-submit[data-state='success']"));

  // Landing logo unchanged
  assert.match(landingCss, /\.lp-brand-mark\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;[^}]*border-radius:\s*5px;[^}]*object-fit:\s*contain;/s);
});

test('Stage 22.2: Auth, recovery, contact, setup, error, and landing pages render expected brand markup', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const { sqlite } = getDatabase();
    const client = new TestHttpClient(baseUrl);

    // Test /setup before any admin exists
    const { res: setupRes, text: setupHtml } = await client.getHtml('/setup');
    assert.equal(setupRes.status, 200, '/setup must return 200 before bootstrap');
    assert.ok(setupHtml.includes('class="login-brand-link" href="/"'));
    assert.ok(setupHtml.includes('width="56"'));

    // Seed super admin & normal user to test valid reset-password token as well
    const superAdmin = await bootstrapSuperAdmin({
      username: 'brand_super',
      email: 'brand_super@hf-studio.local',
      displayName: 'Brand Super',
      password: 'SuperPassword123!',
    });
    const userId = generateEntityId('usr');
    const now = Date.now();
    const pwHash = await hashPassword('UserPassword123!');
    sqlite
      .prepare(
        `INSERT INTO users (id, username, email, display_name, password_hash, role, status, must_change_password, created_at, updated_at)
         VALUES (?, 'brand_user', 'brand_user@hf-studio.local', 'Brand User', ?, 'user', 'active', 0, ?, ?)`,
      )
      .run(userId, pwHash, now, now);

    submitPasswordRecoveryRequest({ email: 'brand_user@hf-studio.local' });
    const reqRow = sqlite
      .prepare("SELECT id FROM password_recovery_requests WHERE user_id = ? AND status = 'pending'")
      .get(userId);
    const link = generatePasswordRecoveryLink({
      actorUserId: superAdmin.id,
      requestId: reqRow.id,
      baseUrl,
    });
    const validToken = new URL(link.recoveryUrlOnce).searchParams.get('token');

    const authRoutes = [
      ['/login', 200],
      ['/register', 200],
      ['/contact', 200],
      ['/forgot-password', 200],
      ['/reset-password', 400],
      [`/reset-password?token=${encodeURIComponent(validToken)}`, 200],
    ];

    for (const [route, expectedStatus] of authRoutes) {
      const { res, text } = await client.getHtml(route);
      assert.equal(res.status, expectedStatus, `${route} must return ${expectedStatus}`);
      assert.ok(text.includes('class="login-brand-link" href="/"'), `${route} missing login-brand-link`);
      assert.ok(text.includes('class="login-brand-logo"'), `${route} missing login-brand-logo`);
      assert.ok(text.includes('/assets/hf-studio-logo.png'), `${route} missing official logo`);
      assert.ok(text.includes('width="56"'), `${route} missing updated 56px width attribute`);
      assert.ok(text.includes('height="56"'), `${route} missing updated 56px height attribute`);
      assert.ok(text.includes('/static/css/site.css?v=22.2.0'), `${route} missing bumped site.css`);
    }

    // 404 error page uses shared error-brand-link with 56x56 logo
    const { res: res404, text: html404 } = await client.getHtml('/missing-stage22-2-route');
    assert.equal(res404.status, 404);
    assert.ok(html404.includes('class="error-brand-link" href="/"'));
    assert.ok(html404.includes('class="error-brand-logo"'));
    assert.ok(html404.includes('width="56"'));

    // Landing page preserves its 24x24 header logo and Live Demo modal
    const { res: landingRes, text: landingHtml } = await client.getHtml('/');
    assert.equal(landingRes.status, 200);
    assert.ok(landingHtml.includes('class="lp-brand-mark"'));
    assert.ok(landingHtml.includes('width="24"'));
    assert.ok(landingHtml.includes('id="lp-demo-product-modal"'));
    assert.ok(landingHtml.includes('href="/demo/frame"'));
  });
});
