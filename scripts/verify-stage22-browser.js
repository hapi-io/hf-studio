import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchHeadlessChromium } from './lib/cdpClient.js';
import { withIsolatedServer } from '../tests/helpers/testServer.js';

const SCREENSHOT_DIR = '/tmp/hf-stage22-screenshots';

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

      // 1. Desktop /docs (UI3 Dark)
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}/docs`);
      await cdp.sleep(500);

      const desktopStats = await cdp.evaluate(`(() => {
        const root = document.querySelector('[data-docs-root]');
        const svgs = Array.from(document.querySelectorAll('.docs-ill-svg')).map((el) => {
          const r = el.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height) };
        });
        return {
          theme: root?.dataset?.docsTheme,
          title: document.querySelector('#docs-article-title')?.textContent?.trim(),
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          svgCount: svgs.length,
          svgsOk: svgs.every((s) => s.w >= 300 && s.h >= 100),
          logoLoaded: Boolean(document.querySelector('.docs-brand-logo')?.complete && document.querySelector('.docs-brand-logo')?.naturalWidth > 0),
          cspCount: (window.__cspViolations || []).length,
        };
      })()`);

      assert.equal(desktopStats.theme, 'dark');
      assert.equal(desktopStats.title, 'Welcome to HF Studio');
      assert.equal(desktopStats.overflowX, 0, 'Desktop /docs must have zero horizontal overflow');
      assert.equal(desktopStats.svgCount, 3);
      assert.equal(desktopStats.svgsOk, true);
      assert.equal(desktopStats.logoLoaded, true);
      assert.equal(desktopStats.cspCount, 0);

      const shotDark = path.join(SCREENSHOT_DIR, '01-docs-desktop-dark.png');
      await cdp.screenshot(shotDark);

      // 2. Real-time Search Modal (click trigger -> autofocus -> real-time filter -> empty state -> Escape restore focus)
      await cdp.evaluate(`document.querySelector('.docs-sidebar [data-docs-search-open]').click()`);
      await cdp.sleep(150);

      const modalOpenState = await cdp.evaluate(`(() => ({
        hidden: document.querySelector('[data-docs-search-modal]')?.hidden,
        activeId: document.activeElement?.id,
      }))()`);
      assert.equal(modalOpenState.hidden, false);
      assert.equal(modalOpenState.activeId, 'docs-search-input');

      // Type "Gradient" in real time
      await cdp.evaluate(`(() => {
        const input = document.getElementById('docs-search-input');
        input.value = 'Gradient';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await cdp.sleep(120);

      const searchMatchState = await cdp.evaluate(`(() => ({
        status: document.querySelector('[data-docs-search-status]')?.textContent?.trim(),
        groups: Array.from(document.querySelectorAll('.docs-search-group-heading')).map((el) => el.textContent.trim()),
        resultsCount: document.querySelectorAll('.docs-search-result').length,
        emptyHidden: document.querySelector('[data-docs-search-empty]')?.hidden,
      }))()`);
      assert.ok(searchMatchState.resultsCount >= 1);
      assert.equal(searchMatchState.emptyHidden, true);
      assert.ok(searchMatchState.groups.length >= 1);

      const shotSearch = path.join(SCREENSHOT_DIR, '02-docs-search-modal.png');
      await cdp.screenshot(shotSearch);

      // Keyboard ArrowDown + Enter on Search Modal -> navigates directly to matching article
      await cdp.keyPress('ArrowDown', { code: 'ArrowDown', windowsVirtualKeyCode: 40 });
      await cdp.sleep(80);
      await cdp.keyPress('Enter', { code: 'Enter', windowsVirtualKeyCode: 13 });
      await cdp.sleep(450);

      const navigatedUrl = await cdp.evaluate(`window.location.pathname + window.location.hash`);
      assert.match(navigatedUrl, /^\/docs\/[a-z0-9-]+#[a-z0-9-]+$/);

      // Re-open search modal to verify empty state + Escape focus restoration
      await cdp.evaluate(`document.querySelector('.docs-sidebar [data-docs-search-open]').click()`);
      await cdp.sleep(150);

      // Type unmatched query -> empty state
      await cdp.evaluate(`(() => {
        const input = document.getElementById('docs-search-input');
        input.value = 'unmatchedqueryxyz987';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await cdp.sleep(100);
      const emptyState = await cdp.evaluate(`(() => ({
        emptyHidden: document.querySelector('[data-docs-search-empty]')?.hidden,
        emptyText: document.querySelector('[data-docs-search-empty-title]')?.textContent?.trim(),
      }))()`);
      assert.equal(emptyState.emptyHidden, false);
      assert.match(emptyState.emptyText, /unmatchedqueryxyz987/);

      // Press Escape -> modal closes & restores focus cleanly
      await cdp.keyPress('Escape', { code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.sleep(120);

      const afterEsc = await cdp.evaluate(`(() => ({
        hidden: document.querySelector('[data-docs-search-modal]')?.hidden,
        restoredTrigger: Boolean(document.activeElement?.hasAttribute?.('data-docs-search-open')),
      }))()`);
      assert.equal(afterEsc.hidden, true);
      assert.equal(afterEsc.restoredTrigger, true, 'Closing search modal must restore focus to trigger');

      // 3. Color Mode toggle -> Light + Navigate to Pen Tool & Vectors (Canvas + SVG)
      await cdp.evaluate(`document.querySelector('.docs-sidebar [data-docs-theme-toggle]').click()`);
      await cdp.sleep(150);
      await cdp.navigate(`${baseUrl}/docs/pen-tool-and-vectors`);
      await cdp.sleep(500);

      const lightCanvasState = await cdp.evaluate(`(() => {
        const root = document.querySelector('[data-docs-root]');
        const canvas = document.querySelector('canvas[data-ill-canvas="pen-bezier"]');
        let nonZeroPixels = 0;
        if (canvas && canvas.width > 0 && canvas.height > 0) {
          const ctx = canvas.getContext('2d');
          const d = ctx.getImageData(0, 0, Math.min(canvas.width, 300), Math.min(canvas.height, 200)).data;
          for (let i = 3; i < d.length; i += 16) {
            if (d[i] > 0) nonZeroPixels += 1;
          }
        }
        return {
          theme: root?.dataset?.docsTheme,
          canvasWidth: canvas?.width || 0,
          canvasHeight: canvas?.height || 0,
          nonZeroPixels,
          overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      })()`);
      assert.equal(lightCanvasState.theme, 'light');
      assert.ok(lightCanvasState.canvasWidth >= 300 && lightCanvasState.nonZeroPixels > 50);
      assert.equal(lightCanvasState.overflowX, 0);

      const shotLight = path.join(SCREENSHOT_DIR, '03-docs-light-pen-canvas.png');
      await cdp.screenshot(shotLight);

      // Toggle back to Dark and check Tablet (768x1024) + Mobile (390x844) responsive
      await cdp.evaluate(`document.querySelector('.docs-sidebar [data-docs-theme-toggle]').click()`);
      await cdp.sleep(120);

      await cdp.setViewport(768, 1024, 1, false);
      await cdp.navigate(`${baseUrl}/docs/developer-mode`);
      await cdp.sleep(400);
      const tabletOverflow = await cdp.evaluate(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      assert.equal(tabletOverflow, 0, 'Tablet /docs must have zero horizontal overflow');

      await cdp.setViewport(390, 844, 2, true);
      await cdp.navigate(`${baseUrl}/docs/prototyping-and-flows`);
      await cdp.sleep(450);

      const mobileState = await cdp.evaluate(`(() => ({
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        mobileBarVisible: getComputedStyle(document.querySelector('.docs-mobile-bar')).display !== 'none',
        svgWidthsOk: Array.from(document.querySelectorAll('.docs-ill-svg')).every((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 240 && r.width <= 390;
        }),
      }))()`);
      assert.equal(mobileState.overflowX, 0, 'Mobile /docs must have zero horizontal overflow');
      assert.equal(mobileState.mobileBarVisible, true);
      assert.equal(mobileState.svgWidthsOk, true);

      const shotMobile = path.join(SCREENSHOT_DIR, '04-docs-mobile-dark.png');
      await cdp.screenshot(shotMobile);

      // Open mobile drawer screenshot
      await cdp.evaluate(`document.querySelector('[data-docs-drawer-open]').click()`);
      await cdp.sleep(250);
      const drawerOpen = await cdp.evaluate(`document.querySelector('[data-docs-sidebar]')?.classList.contains('is-open')`);
      assert.equal(drawerOpen, true);
      const shotMobileDrawer = path.join(SCREENSHOT_DIR, '05-docs-mobile-drawer.png');
      await cdp.screenshot(shotMobileDrawer);

      // 4. Regression check: Landing page / and HF Frame /demo/frame
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}/`);
      await cdp.sleep(400);
      const landingCheck = await cdp.evaluate(`(() => ({
        docsLinks: document.querySelectorAll('a[href="/docs"]').length,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }))()`);
      assert.ok(landingCheck.docsLinks >= 2);
      assert.equal(landingCheck.overflowX, 0);

      await cdp.navigate(`${baseUrl}/demo/frame`);
      await cdp.sleep(600);
      const demoCheck = await cdp.evaluate(`(() => ({
        hasCanvas: Boolean(document.querySelector('#canvas-viewport, canvas')),
        cspCount: (window.__cspViolations || []).length,
      }))()`);
      assert.equal(demoCheck.hasCanvas, true);
      assert.equal(demoCheck.cspCount, 0);

      assert.deepEqual(diagnostics.consoleErrors, [], `Unexpected console errors: ${diagnostics.consoleErrors.join('; ')}`);
      assert.deepEqual(diagnostics.pageExceptions, [], `Unexpected page exceptions: ${diagnostics.pageExceptions.join('; ')}`);
      assert.deepEqual(diagnostics.failedRequests, [], `Unexpected HTTP/network failures: ${diagnostics.failedRequests.join('; ')}`);

      console.log(JSON.stringify({
        ok: true,
        desktopStats,
        searchMatchState,
        navigatedUrl,
        lightCanvasState,
        tabletOverflow,
        mobileState,
        landingCheck,
        demoCheck,
        screenshots: fs.readdirSync(SCREENSHOT_DIR),
      }, null, 2));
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
