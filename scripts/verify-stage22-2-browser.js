import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchHeadlessChromium } from './lib/cdpClient.js';
import { getDatabase } from '../apps/server/src/database/client.js';
import { bootstrapSuperAdmin } from '../apps/server/src/services/authService.js';
import {
  generatePasswordRecoveryLink,
  submitPasswordRecoveryRequest,
} from '../apps/server/src/services/passwordRecoveryService.js';
import { generateEntityId, hashPassword } from '../apps/server/src/security/crypto.js';
import { withIsolatedServer } from '../tests/helpers/testServer.js';

const SCREENSHOT_DIR = path.resolve(import.meta.dirname, '..', 'tmp-stage22-2-shots', 'after');

function attachDiagnostics(cdp) {
  const diagnostics = {
    consoleErrors: [],
    pageExceptions: [],
    failedRequests: [],
  };

  const offConsole = cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      const msg = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      diagnostics.consoleErrors.push(msg);
    }
  });
  const offExc = cdp.on('Runtime.exceptionThrown', (params) => {
    diagnostics.pageExceptions.push(
      params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'Uncaught exception',
    );
  });
  const offFail = cdp.on('Network.loadingFailed', (params) => {
    if (!params.canceled) {
      diagnostics.failedRequests.push(`${params.type}: ${params.errorText}`);
    }
  });
  const offResp = cdp.on('Network.responseReceived', (params) => {
    const status = params.response?.status || 0;
    const url = params.response?.url || '';
    const isIntentional404 = status === 404 && url.includes('non-existent-page-404');
    const isIntentionalReset400 = status === 400 && /\/reset-password$/.test(url);
    if (status >= 400 && !url.includes('favicon') && !isIntentional404 && !isIntentionalReset400) {
      diagnostics.failedRequests.push(`HTTP ${status}: ${url}`);
    }
  });

  return {
    diagnostics,
    detach() {
      offConsole();
      offExc();
      offFail();
      offResp();
    },
  };
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  await withIsolatedServer(async ({ baseUrl }) => {
    const cdp = await launchHeadlessChromium({ width: 1440, height: 900 });
    const { diagnostics, detach } = attachDiagnostics(cdp);

    try {
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
          window.__cspViolations = [];
          document.addEventListener('securitypolicyviolation', (e) => {
            window.__cspViolations.push({
              directive: e.violatedDirective,
              blockedURI: e.blockedURI,
            });
          });
        `,
      });

      // 1. Setup page (before any admin exists)
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}/setup`);
      await cdp.sleep(250);
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '06-setup-desktop.png'));

      // Seed admin + user + valid recovery token for /reset-password?token=...
      const { sqlite } = getDatabase();
      const superAdmin = await bootstrapSuperAdmin({
        username: 'cdp_super',
        email: 'cdp_super@hf-studio.local',
        displayName: 'CDP Super Admin',
        password: 'SuperPassword123!',
      });
      const userId = generateEntityId('usr');
      const now = Date.now();
      const pwHash = await hashPassword('UserPassword123!');
      sqlite
        .prepare(
          `INSERT INTO users (id, username, email, display_name, password_hash, role, status, must_change_password, created_at, updated_at)
           VALUES (?, 'cdp_user', 'cdp_user@hf-studio.local', 'CDP User', ?, 'user', 'active', 0, ?, ?)`,
        )
        .run(userId, pwHash, now, now);

      submitPasswordRecoveryRequest({ email: 'cdp_user@hf-studio.local' });
      const reqRow = sqlite
        .prepare("SELECT id FROM password_recovery_requests WHERE user_id = ? AND status = 'pending'")
        .get(userId);
      const link = generatePasswordRecoveryLink({
        actorUserId: superAdmin.id,
        requestId: reqRow.id,
        baseUrl,
      });
      const validToken = new URL(link.recoveryUrlOnce).searchParams.get('token');

      const targets = [
        ['01-login', '/login', '.login-brand-logo', '.login-brand-link'],
        ['02-register', '/register', '.login-brand-logo', '.login-brand-link'],
        ['03-contact', '/contact', '.login-brand-logo', '.login-brand-link'],
        ['04-forgot-password', '/forgot-password', '.login-brand-logo', '.login-brand-link'],
        ['05-reset-password-invalid', '/reset-password', '.login-brand-logo', '.login-brand-link'],
        ['05b-reset-password-valid', `/reset-password?token=${encodeURIComponent(validToken)}`, '.login-brand-logo', '.login-brand-link'],
        ['07-error-404', '/non-existent-page-404', '.error-brand-logo', '.error-brand-link'],
      ];

      const viewports = [
        ['desktop', 1440, 900, false, 56],
        ['tablet', 768, 1024, false, 56],
        ['mobile', 390, 844, true, 48],
      ];

      const summary = {};

      for (const [vpName, width, height, mobile, expectedSize] of viewports) {
        await cdp.setViewport(width, height, 1, mobile);
        for (const [slug, route, logoSel, linkSel] of targets) {
          await cdp.navigate(`${baseUrl}${route}`);
          await cdp.sleep(250);
          const metrics = await cdp.evaluate(`(() => {
            const img = document.querySelector('${logoSel}');
            const link = document.querySelector('${linkSel}');
            const heading = document.querySelector('.login-heading, .error-heading');
            const codeEl = document.querySelector('.error-code');
            const cs = img ? getComputedStyle(img) : null;
            const lcs = link ? getComputedStyle(link) : null;
            const rect = img ? img.getBoundingClientRect() : null;
            const topContent = (codeEl || heading)?.getBoundingClientRect() || null;
            return {
              loaded: Boolean(img?.complete && img?.naturalWidth > 0),
              naturalWidth: img?.naturalWidth || 0,
              naturalHeight: img?.naturalHeight || 0,
              width: rect ? Math.round(rect.width) : 0,
              height: rect ? Math.round(rect.height) : 0,
              top: rect ? Math.round(rect.top) : 0,
              bottom: rect ? Math.round(rect.bottom) : 0,
              left: rect ? Math.round(rect.left) : 0,
              right: rect ? Math.round(rect.right) : 0,
              boxShadow: cs?.boxShadow || '',
              borderWidth: cs?.borderTopWidth || '',
              borderRadius: cs?.borderRadius || '',
              backgroundColor: cs?.backgroundColor || '',
              linkBg: lcs?.backgroundColor || '',
              objectFit: cs?.objectFit || '',
              contentTop: topContent ? Math.round(topContent.top) : 0,
              overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              cspViolations: (window.__cspViolations || []).length,
            };
          })()`);

          assert.equal(metrics.loaded, true, `${slug} (${vpName}) logo failed to load`);
          assert.equal(metrics.naturalWidth, metrics.naturalHeight, `${slug} natural aspect ratio must stay 1:1`);
          assert.equal(metrics.width, expectedSize, `${slug} (${vpName}) width expected ${expectedSize}, got ${metrics.width}`);
          assert.equal(metrics.height, expectedSize, `${slug} (${vpName}) height expected ${expectedSize}, got ${metrics.height}`);
          assert.equal(metrics.boxShadow, 'none', `${slug} (${vpName}) must have no box-shadow`);
          assert.equal(metrics.borderWidth, '0px', `${slug} (${vpName}) must have 0px border`);
          assert.equal(metrics.borderRadius, '0px', `${slug} (${vpName}) must have 0px border-radius`);
          assert.equal(metrics.backgroundColor, 'rgba(0, 0, 0, 0)', `${slug} (${vpName}) must have transparent img bg`);
          assert.equal(metrics.linkBg, 'rgba(0, 0, 0, 0)', `${slug} (${vpName}) must have transparent link bg`);
          assert.equal(metrics.objectFit, 'contain', `${slug} (${vpName}) must use object-fit: contain`);
          assert.ok(metrics.contentTop > metrics.bottom, `${slug} (${vpName}) contentTop (${metrics.contentTop}) must clear logo bottom (${metrics.bottom})`);
          assert.equal(metrics.overflowX, 0, `${slug} (${vpName}) has horizontal overflow ${metrics.overflowX}`);
          assert.equal(metrics.cspViolations, 0, `${slug} (${vpName}) has CSP violations`);

          summary[`${vpName}:${slug}`] = metrics;
          if (vpName === 'desktop' || (vpName === 'mobile' && (slug === '01-login' || slug === '03-contact'))) {
            await cdp.screenshot(path.join(SCREENSHOT_DIR, `${slug}-${vpName}.png`));
          }
        }
      }

      // 2. Feedback button regression check on /login (repeated error triggers + animation)
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}/login`);
      await cdp.sleep(250);

      // Submit empty form -> error state (red)
      await cdp.evaluate(`document.querySelector('[data-submit-btn]').click()`);
      await cdp.sleep(250);
      const err1 = await cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-submit-btn]');
        const cs = getComputedStyle(btn);
        return {
          state: btn.dataset.state,
          text: btn.textContent.trim(),
          bg: cs.backgroundColor,
          anim: cs.animationName,
        };
      })()`);
      assert.equal(err1.state, 'error');
      assert.equal(err1.bg, 'rgb(201, 59, 59)');
      assert.equal(err1.anim, 'hf-btn-shake');

      // Wait for restore to idle, then trigger error a second time to verify repeatability
      await cdp.sleep(2900);
      const idleAfter = await cdp.evaluate(`document.querySelector('[data-submit-btn]').dataset.state`);
      assert.equal(idleAfter, 'idle');

      await cdp.evaluate(`document.querySelector('[data-submit-btn]').click()`);
      await cdp.sleep(250);
      const err2 = await cdp.evaluate(`document.querySelector('[data-submit-btn]').dataset.state`);
      assert.equal(err2, 'error');

      // Test valid login -> green success state + redirect
      await cdp.evaluate(`(() => {
        document.getElementById('login-identifier').value = 'cdp_user';
        document.getElementById('login-password').value = 'UserPassword123!';
        document.querySelector('[data-submit-btn]').click();
      })()`);
      await cdp.sleep(250);
      const successCheck = await cdp.evaluate(`(() => {
        const btn = document.querySelector('[data-submit-btn]');
        return {
          state: btn?.dataset.state || 'redirected',
          bg: btn ? getComputedStyle(btn).backgroundColor : 'redirected',
        };
      })()`);
      assert.ok(
        successCheck.state === 'success' || successCheck.state === 'redirected',
        `Expected success or redirected, got ${JSON.stringify(successCheck)}`,
      );
      if (successCheck.state === 'success') {
        assert.equal(successCheck.bg, 'rgb(24, 122, 76)');
      }

      // 3. Landing page & Live Demo modal regression check (fresh incognito-like logout or clean cookie clear)
      await cdp.send('Network.clearBrowserCookies');
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}/`);
      await cdp.sleep(350);

      const landingMetrics = await cdp.evaluate(`(() => {
        const img = document.querySelector('.lp-brand-mark');
        const cs = img ? getComputedStyle(img) : null;
        const rect = img ? img.getBoundingClientRect() : null;
        return {
          width: rect ? Math.round(rect.width) : 0,
          height: rect ? Math.round(rect.height) : 0,
          top: rect ? Math.round(rect.top) : 0,
          left: rect ? Math.round(rect.left) : 0,
          boxShadow: cs?.boxShadow || '',
          borderRadius: cs?.borderRadius || '',
          objectFit: cs?.objectFit || '',
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          cspViolations: (window.__cspViolations || []).length,
        };
      })()`);
      assert.equal(landingMetrics.width, 24);
      assert.equal(landingMetrics.height, 24);
      assert.equal(landingMetrics.boxShadow, 'none');
      assert.equal(landingMetrics.borderRadius, '5px');
      assert.equal(landingMetrics.objectFit, 'contain');
      assert.equal(landingMetrics.overflowX, 0);
      assert.equal(landingMetrics.cspViolations, 0);
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '08-landing-desktop.png'));

      // Open Live Demo modal and verify spotlight, 2x2 planned grid, and Escape close
      await cdp.evaluate(`document.querySelector('.lp-header-actions [data-lp-demo-open]').click()`);
      await cdp.sleep(200);
      const modalMetrics = await cdp.evaluate(`(() => {
        const modal = document.getElementById('lp-demo-product-modal');
        const spotlight = modal?.querySelector('.lp-demo-spotlight');
        const planned = Array.from(modal?.querySelectorAll('.lp-demo-planned-card') || []);
        return {
          hidden: modal?.hidden,
          spotlightHref: spotlight?.getAttribute('href'),
          plannedCount: planned.length,
          plannedInteractive: modal?.querySelectorAll('.lp-demo-planned-card a, .lp-demo-planned-card button').length || 0,
        };
      })()`);
      assert.equal(modalMetrics.hidden, false);
      assert.equal(modalMetrics.spotlightHref, '/demo/frame');
      assert.equal(modalMetrics.plannedCount, 4);
      assert.equal(modalMetrics.plannedInteractive, 0);
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '09-demo-modal-desktop.png'));

      await cdp.keyPress('Escape', { code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.sleep(150);
      const modalHiddenAfterEsc = await cdp.evaluate(`document.getElementById('lp-demo-product-modal')?.hidden`);
      assert.equal(modalHiddenAfterEsc, true);

      assert.deepEqual(diagnostics.consoleErrors, [], `Console errors: ${diagnostics.consoleErrors.join('; ')}`);
      assert.deepEqual(diagnostics.pageExceptions, [], `Page exceptions: ${diagnostics.pageExceptions.join('; ')}`);
      assert.deepEqual(diagnostics.failedRequests, [], `Failed requests: ${diagnostics.failedRequests.join('; ')}`);

      console.log('STAGE 22.2 CHROMIUM CDP VERIFICATION PASS');
      console.log('Landing metrics:', JSON.stringify(landingMetrics));
      console.log('Feedback metrics:', JSON.stringify({ err1, err2, successCheck }));
      console.log('Modal metrics:', JSON.stringify(modalMetrics));
      console.log('Desktop login sample:', JSON.stringify(summary['desktop:01-login']));
      console.log('Mobile login sample:', JSON.stringify(summary['mobile:01-login']));
    } finally {
      detach();
      await cdp.close();
    }
  });
}

run().catch((err) => {
  console.error('Stage 22.2 browser verification FAILED:', err);
  process.exitCode = 1;
});
