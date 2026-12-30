import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchHeadlessChromium } from './lib/cdpClient.js';
import { withIsolatedServer } from '../tests/helpers/testServer.js';

const SCREENSHOT_DIR = path.resolve(import.meta.dirname, '..', 'tmp-stage22-1-shots');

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
    if (status >= 400 && !url.includes('favicon')) {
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

      // 1. Desktop Landing Page + Live Demo Selector Modal
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}/`);
      await cdp.sleep(450);

      // Click header Live Demo button -> opens redesigned selector
      await cdp.evaluate(`document.querySelector('.lp-header-actions [data-lp-demo-open]').click()`);
      await cdp.sleep(220);

      const modalMetrics = await cdp.evaluate(`(() => {
        const modal = document.getElementById('lp-demo-product-modal');
        const dialog = modal?.querySelector('.lp-demo-dialog');
        const spotlight = modal?.querySelector('.lp-demo-spotlight');
        const spotlightLogo = spotlight?.querySelector('.lp-demo-logo');
        const plannedCards = Array.from(modal?.querySelectorAll('.lp-demo-planned-card') || []);
        return {
          hidden: modal?.hidden,
          dialogOverflowX: (dialog?.scrollWidth || 0) - (dialog?.clientWidth || 0),
          spotlightHref: spotlight?.getAttribute('href'),
          spotlightH: Math.round(spotlight?.getBoundingClientRect().height || 0),
          spotlightLogoLoaded: Boolean(spotlightLogo?.complete && spotlightLogo?.naturalWidth > 0),
          plannedCount: plannedCards.length,
          plannedH: plannedCards.map((c) => Math.round(c.getBoundingClientRect().height)),
          plannedInteractiveCount: modal?.querySelectorAll('.lp-demo-planned-card a, .lp-demo-planned-card button').length || 0,
        };
      })()`);

      assert.equal(modalMetrics.hidden, false);
      assert.equal(modalMetrics.dialogOverflowX, 0);
      assert.equal(modalMetrics.spotlightHref, '/demo/frame');
      assert.equal(modalMetrics.spotlightLogoLoaded, true);
      assert.equal(modalMetrics.plannedCount, 4);
      assert.equal(modalMetrics.plannedInteractiveCount, 0);

      await cdp.screenshot(path.join(SCREENSHOT_DIR, '01-demo-selector-desktop.png'));

      // Escape closes modal cleanly and restores focus
      await cdp.keyPress('Escape', { code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.sleep(150);
      const afterEscape = await cdp.evaluate(`(() => ({
        hidden: document.getElementById('lp-demo-product-modal')?.hidden,
        activeHasTrigger: document.activeElement?.hasAttribute('data-lp-demo-open'),
      }))()`);
      assert.equal(afterEscape.hidden, true);
      assert.equal(afterEscape.activeHasTrigger, true);

      // 2. Mobile Demo Selector Modal check (390x844)
      await cdp.setViewport(390, 844, 1, true);
      await cdp.sleep(200);
      await cdp.evaluate(`document.querySelector('[data-lp-demo-open]').click()`);
      await cdp.sleep(220);

      const mobileModalMetrics = await cdp.evaluate(`(() => {
        const dialog = document.querySelector('#lp-demo-product-modal .lp-demo-dialog');
        const r = dialog?.getBoundingClientRect();
        return {
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          dialogFitsW: (r?.width || 0) <= 370,
          dialogFitsH: (r?.height || 0) <= 820,
        };
      })()`);
      assert.equal(mobileModalMetrics.overflowX, 0);
      assert.equal(mobileModalMetrics.dialogFitsW, true);
      assert.equal(mobileModalMetrics.dialogFitsH, true);

      await cdp.screenshot(path.join(SCREENSHOT_DIR, '01b-demo-selector-mobile.png'));
      await cdp.keyPress('Escape', { code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.sleep(150);

      // 3. Desktop Application Ecosystem section & direct click to /demo/frame
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.evaluate(`document.getElementById('applications')?.scrollIntoView({ behavior: 'auto', block: 'start' })`);
      await cdp.sleep(250);

      const ecoMetrics = await cdp.evaluate(`(() => {
        const sec = document.getElementById('applications');
        const frameLink = sec?.querySelector('a.lp-app-row--link');
        const headerRect = document.querySelector('.lp-header')?.getBoundingClientRect();
        const headingRect = document.getElementById('applications-heading')?.getBoundingClientRect();
        return {
          frameHref: frameLink?.getAttribute('href'),
          modalTriggersInEco: sec?.querySelectorAll('[data-lp-demo-open]').length || 0,
          headingTop: Math.round(headingRect?.top || 0),
          headerBottom: Math.round(headerRect?.bottom || 0),
        };
      })()`);
      assert.equal(ecoMetrics.frameHref, '/demo/frame');
      assert.equal(ecoMetrics.modalTriggersInEco, 0);
      assert.ok(ecoMetrics.headingTop >= ecoMetrics.headerBottom, 'Applications heading must clear sticky header');

      await cdp.screenshot(path.join(SCREENSHOT_DIR, '02-application-ecosystem.png'));

      // Clicking HF Frame in Application Ecosystem opens /demo/frame directly (no modal)
      const waitLoad = () => new Promise((resolve) => {
        const timer = setTimeout(() => { off(); resolve(); }, 8000);
        const off = cdp.on('Page.loadEventFired', () => { clearTimeout(timer); off(); resolve(); });
      });
      const navDone1 = waitLoad();
      await cdp.evaluate(`document.querySelector('#applications a.lp-app-row--link').click()`);
      await navDone1;
      await cdp.sleep(500);
      const demoUrl = await cdp.evaluate(`window.location.pathname`);
      assert.equal(demoUrl, '/demo/frame');

      // 4. Desktop /docs main page (UI3 Dark + Light Color Mode)
      await cdp.navigate(`${baseUrl}/docs`);
      await cdp.sleep(450);

      const docsMainMetrics = await cdp.evaluate(`(() => {
        const root = document.querySelector('[data-docs-root]');
        const demoLink = document.querySelector('.docs-sidebar-foot-link--demo');
        return {
          theme: root?.dataset?.docsTheme,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          demoText: demoLink?.textContent?.trim(),
          demoHref: demoLink?.getAttribute('href'),
          decorativeIndexCount: document.querySelectorAll('.docs-section-index').length,
          cspCount: (window.__cspViolations || []).length,
        };
      })()`);
      assert.equal(docsMainMetrics.theme, 'dark');
      assert.equal(docsMainMetrics.overflowX, 0);
      assert.equal(docsMainMetrics.demoHref, '/#applications');
      assert.match(docsMainMetrics.demoText || '', /^Live Demo\s*→$/);
      assert.equal(docsMainMetrics.decorativeIndexCount, 0);
      assert.equal(docsMainMetrics.cspCount, 0);

      await cdp.screenshot(path.join(SCREENSHOT_DIR, '03-docs-main-dark.png'));

      // Light mode capture check
      await cdp.evaluate(`document.querySelector('.docs-sidebar [data-docs-theme-toggle]').click()`);
      await cdp.sleep(200);
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '03b-docs-main-light.png'));
      // Switch back to UI3 Dark default
      await cdp.evaluate(`document.querySelector('.docs-sidebar [data-docs-theme-toggle]').click()`);
      await cdp.sleep(150);

      // 5. Real-time Search Modal on /docs
      await cdp.evaluate(`document.querySelector('.docs-sidebar [data-docs-search-open]').click()`);
      await cdp.sleep(180);
      await cdp.evaluate(`(() => {
        const input = document.getElementById('docs-search-input');
        input.value = 'Gradient';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await cdp.sleep(180);
      const searchMatchCount = await cdp.evaluate(`document.querySelectorAll('.docs-search-result').length`);
      assert.ok(searchMatchCount >= 1);
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '05-docs-search-modal.png'));
      await cdp.keyPress('Escape', { code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.sleep(150);

      // 6. Article page /docs/pen-tool-and-vectors + Canvas check + bottom-left Live Demo -> /#applications
      await cdp.navigate(`${baseUrl}/docs/pen-tool-and-vectors`);
      await cdp.sleep(500);

      const canvasStatus = await cdp.evaluate(`(() => {
        const c = document.querySelector('canvas[data-ill-canvas]');
        return {
          hasCanvas: Boolean(c),
          width: c?.width || 0,
          height: c?.height || 0,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      })()`);
      assert.equal(canvasStatus.hasCanvas, true);
      assert.ok(canvasStatus.width > 0 && canvasStatus.height > 0);
      assert.equal(canvasStatus.overflowX, 0);

      await cdp.screenshot(path.join(SCREENSHOT_DIR, '04-docs-article-page.png'));

      // Click bottom-left sidebar Live Demo -> link and verify landing on /#applications with cleared header
      const navDone2 = new Promise((resolve) => {
        const timer = setTimeout(() => { off(); resolve(); }, 8000);
        const off = cdp.on('Page.loadEventFired', () => { clearTimeout(timer); off(); resolve(); });
      });
      await cdp.evaluate(`document.querySelector('.docs-sidebar-foot-link--demo').click()`);
      await navDone2;
      await cdp.sleep(450);

      const landedState = await cdp.evaluate(`(() => {
        const headerRect = document.querySelector('.lp-header')?.getBoundingClientRect();
        const headingRect = document.getElementById('applications-heading')?.getBoundingClientRect();
        return {
          pathname: window.location.pathname,
          hash: window.location.hash,
          headingTop: Math.round(headingRect?.top || 0),
          headerBottom: Math.round(headerRect?.bottom || 0),
        };
      })()`);
      assert.equal(landedState.pathname, '/');
      assert.equal(landedState.hash, '#applications');
      assert.ok(
        landedState.headingTop >= landedState.headerBottom && landedState.headingTop < 450,
        `#applications heading should sit cleanly below sticky header (got top=${landedState.headingTop}, headerBottom=${landedState.headerBottom})`,
      );
      await cdp.screenshot(path.join(SCREENSHOT_DIR, '04b-landing-hash-applications.png'));

      // 7. Mobile /docs sidebar drawer (390x844)
      await cdp.setViewport(390, 844, 1, true);
      await cdp.navigate(`${baseUrl}/docs`);
      await cdp.sleep(400);
      await cdp.evaluate(`document.querySelector('[data-docs-drawer-open]').click()`);
      await cdp.sleep(250);

      const drawerState = await cdp.evaluate(`(() => ({
        isOpen: document.querySelector('[data-docs-sidebar]')?.classList.contains('is-open'),
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        demoHref: document.querySelector('.docs-sidebar-foot-link--demo')?.getAttribute('href'),
      }))()`);
      assert.equal(drawerState.isOpen, true);
      assert.equal(drawerState.overflowX, 0);
      assert.equal(drawerState.demoHref, '/#applications');

      await cdp.screenshot(path.join(SCREENSHOT_DIR, '06-docs-mobile-drawer.png'));

      assert.deepEqual(diagnostics.consoleErrors, [], `Console errors: ${diagnostics.consoleErrors.join('; ')}`);
      assert.deepEqual(diagnostics.pageExceptions, [], `Page exceptions: ${diagnostics.pageExceptions.join('; ')}`);
      assert.deepEqual(diagnostics.failedRequests, [], `Failed requests: ${diagnostics.failedRequests.join('; ')}`);

      console.log('Stage 22.1 browser verification passed cleanly with 0 console/network/CSP errors.');
    } finally {
      detach();
      await cdp.close();
    }
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
