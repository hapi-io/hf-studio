import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchHeadlessChromium } from './lib/cdpClient.js';
import { withIsolatedServer } from '../tests/helpers/testServer.js';

const SCREENSHOT_DIR = path.resolve(import.meta.dirname, '..', 'tmp-stage22-3-shots', 'after');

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

function waitLoad(cdp, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      off();
      resolve();
    }, timeoutMs);
    const off = cdp.on('Page.loadEventFired', () => {
      clearTimeout(timer);
      off();
      resolve();
    });
  });
}

async function waitScrollSettle(cdp, maxMs = 2500) {
  const start = Date.now();
  let lastY = await cdp.evaluate(`Math.round(window.scrollY)`);
  let stableCount = 0;
  while (Date.now() - start < maxMs) {
    await cdp.sleep(100);
    const currY = await cdp.evaluate(`Math.round(window.scrollY)`);
    if (currY === lastY) {
      stableCount += 1;
      if (stableCount >= 2) break;
    } else {
      stableCount = 0;
      lastY = currY;
    }
  }
}

async function readAnchorMetrics(cdp, sectionId = 'applications') {
  return cdp.evaluate(`(() => {
    const header = document.querySelector('.lp-header');
    const sec = document.getElementById('${sectionId}');
    const heading = document.getElementById('${sectionId}-heading') || sec?.querySelector('h1, h2');
    const firstRow = sec?.querySelector('.lp-app-row');
    const prevSec = sec?.previousElementSibling;
    const prevLast = prevSec?.querySelector('dd:last-child, p:last-of-type') || prevSec;
    const headerRect = header ? header.getBoundingClientRect() : null;
    const secRect = sec ? sec.getBoundingClientRect() : null;
    const headingRect = heading ? heading.getBoundingClientRect() : null;
    const firstRowRect = firstRow ? firstRow.getBoundingClientRect() : null;
    const prevLastRect = prevLast ? prevLast.getBoundingClientRect() : null;
    const scrollPaddingTop = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop || '0');
    const scrollMarginTop = sec ? Number.parseFloat(getComputedStyle(sec).scrollMarginTop || '0') : 0;

    return {
      pathname: window.location.pathname,
      hash: window.location.hash,
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      scrollY: Math.round(window.scrollY),
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      headerHeight: headerRect ? Math.round(headerRect.height) : 0,
      headerBottom: headerRect ? Math.round(headerRect.bottom) : 0,
      secTop: secRect ? Math.round(secRect.top) : null,
      headingTop: headingRect ? Math.round(headingRect.top) : null,
      headingBottom: headingRect ? Math.round(headingRect.bottom) : null,
      firstRowTop: firstRowRect ? Math.round(firstRowRect.top) : null,
      prevContentBottom: prevLastRect ? Math.round(prevLastRect.bottom) : null,
      gapHeaderToSec: headerRect && secRect ? Math.round(secRect.top - headerRect.bottom) : null,
      gapHeaderToHeading: headerRect && headingRect ? Math.round(headingRect.top - headerRect.bottom) : null,
      scrollPaddingTop: Math.round(scrollPaddingTop),
      scrollMarginTop: Math.round(scrollMarginTop),
      cspCount: (window.__cspViolations || []).length,
    };
  })()`);
}

function assertApplicationsAligned(m, label) {
  assert.equal(m.pathname, '/', `${label}: pathname mismatch`);
  assert.equal(m.hash, '#applications', `${label}: hash mismatch`);
  assert.equal(m.overflowX, 0, `${label}: horizontal overflow detected (${m.overflowX}px)`);
  assert.equal(m.cspCount, 0, `${label}: CSP violation detected`);
  assert.equal(m.scrollMarginTop, 0, `${label}: duplicate scroll-margin-top detected (${m.scrollMarginTop})`);
  assert.equal(m.scrollPaddingTop, m.headerHeight + 20, `${label}: scroll-padding-top should equal headerHeight + 20`);
  assert.ok(
    Math.abs(m.gapHeaderToSec - 20) <= 2,
    `${label}: #applications top should sit 20px below sticky header (got gapHeaderToSec=${m.gapHeaderToSec}, secTop=${m.secTop}, headerBottom=${m.headerBottom})`,
  );
  assert.ok(
    m.prevContentBottom !== null && m.prevContentBottom <= m.headerBottom,
    `${label}: previous section content leaked below sticky header (prevContentBottom=${m.prevContentBottom}, headerBottom=${m.headerBottom})`,
  );
  assert.ok(
    m.headingTop >= m.headerBottom + 60 && m.headingBottom <= m.viewportH,
    `${label}: heading not cleanly positioned below header (headingTop=${m.headingTop}, headerBottom=${m.headerBottom})`,
  );
  assert.ok(
    m.firstRowTop !== null && m.firstRowTop < m.viewportH - 80,
    `${label}: first ecosystem app row should be immediately visible below heading (firstRowTop=${m.firstRowTop}, vh=${m.viewportH})`,
  );
}

async function run() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const results = {};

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

      // Scenario 1: Desktop 1440 -> /docs -> click Live Demo ->
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}/docs`);
      await cdp.sleep(450);
      const navDocsToApps = waitLoad(cdp);
      await cdp.evaluate(`document.querySelector('.docs-sidebar-foot-link--demo').click()`);
      await navDocsToApps;
      await cdp.sleep(500);

      results.desktop1440FromDocs = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440FromDocs, 'Desktop 1440 /docs -> /#applications');
      await cdp.screenshot(path.join(SCREENSHOT_DIR, 'desktop-1440-from-docs.png'));

      // Scenario 2: Refresh while on /#applications
      const reloadDone = waitLoad(cdp);
      await cdp.send('Page.reload', { ignoreCache: true });
      await reloadDone;
      await cdp.sleep(500);
      results.desktop1440Reload = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440Reload, 'Desktop 1440 reload /#applications');

      // Scenario 3: Direct load /#applications on clean navigation
      await cdp.navigate(`${baseUrl}/login`);
      await cdp.sleep(250);
      await cdp.navigate(`${baseUrl}/#applications`);
      await cdp.sleep(500);
      results.desktop1440Direct = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440Direct, 'Desktop 1440 direct /#applications');

      // Scenario 4: Browser Back and Forward from /docs -> /#applications
      await cdp.navigate(`${baseUrl}/docs`);
      await cdp.sleep(350);
      const navDocs2 = waitLoad(cdp);
      await cdp.evaluate(`document.querySelector('.docs-sidebar-foot-link--demo').click()`);
      await navDocs2;
      await cdp.sleep(450);
      const backLoad = waitLoad(cdp);
      await cdp.evaluate(`window.history.back()`);
      await backLoad;
      await cdp.sleep(350);
      const backPath = await cdp.evaluate(`window.location.pathname`);
      assert.equal(backPath, '/docs', 'Back button should return to /docs');

      const fwdLoad = waitLoad(cdp);
      await cdp.evaluate(`window.history.forward()`);
      await fwdLoad;
      await cdp.sleep(500);
      results.desktop1440ForwardFromDocs = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440ForwardFromDocs, 'Desktop 1440 Forward to /#applications');

      // Scenario 5: Repeated in-page anchor navigation + Back/Forward hash history
      await cdp.navigate(`${baseUrl}/`);
      await cdp.sleep(400);
      await cdp.evaluate(`document.querySelector('.lp-nav a[href="#applications"]').click()`);
      await waitScrollSettle(cdp);
      results.desktop1440InPageClick1 = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440InPageClick1, 'Desktop 1440 in-page click #applications (1)');

      await cdp.evaluate(`document.querySelector('.lp-nav a[href="#platform"]').click()`);
      await waitScrollSettle(cdp);
      results.desktop1440PlatformAnchor = await readAnchorMetrics(cdp, 'platform');
      assert.ok(
        Math.abs(results.desktop1440PlatformAnchor.gapHeaderToSec - 20) <= 2,
        `Other anchor #platform should also stay accurate (got gap=${results.desktop1440PlatformAnchor.gapHeaderToSec})`,
      );

      await cdp.evaluate(`document.querySelector('.lp-nav a[href="#about"]').click()`);
      await waitScrollSettle(cdp);
      await cdp.evaluate(`document.querySelector('.lp-nav a[href="#applications"]').click()`);
      await waitScrollSettle(cdp);
      results.desktop1440RepeatedClick2 = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440RepeatedClick2, 'Desktop 1440 repeated click #applications (2)');

      // History back from #applications -> #about -> #platform -> #applications -> forward
      await cdp.evaluate(`window.history.back()`);
      await cdp.sleep(300);
      const hashAfterBack1 = await cdp.evaluate(`window.location.hash`);
      assert.equal(hashAfterBack1, '#about');

      await cdp.evaluate(`window.history.forward()`);
      await cdp.sleep(300);
      results.desktop1440InPageForward = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440InPageForward, 'Desktop 1440 in-page Forward -> #applications');

      // Verify docs article page footer link (/docs/pen-tool-and-vectors -> /#applications)
      await cdp.navigate(`${baseUrl}/docs/pen-tool-and-vectors`);
      await cdp.sleep(400);
      const navArticleToApps = waitLoad(cdp);
      await cdp.evaluate(`document.querySelector('.docs-footer a[href="/#applications"]').click()`);
      await navArticleToApps;
      await cdp.sleep(500);
      results.desktop1440FromArticleFooter = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440FromArticleFooter, 'Desktop 1440 /docs/article footer -> /#applications');

      // Verify navigation from another public page (/contact -> /#applications)
      await cdp.navigate(`${baseUrl}/contact`);
      await cdp.sleep(350);
      await cdp.navigate(`${baseUrl}/#applications`);
      await cdp.sleep(500);
      results.desktop1440FromContact = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.desktop1440FromContact, 'Desktop 1440 /contact -> /#applications');

      // Scenario 6: Laptop 1280x720
      await cdp.setViewport(1280, 720, 1, false);
      await cdp.navigate(`${baseUrl}/#applications`);
      await cdp.sleep(500);
      results.laptop1280Direct = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.laptop1280Direct, 'Laptop 1280 direct /#applications');
      await cdp.screenshot(path.join(SCREENSHOT_DIR, 'laptop-1280-direct.png'));

      // Scenario 7: Tablet 768x1024
      await cdp.setViewport(768, 1024, 1, false);
      await cdp.navigate(`${baseUrl}/#applications`);
      await cdp.sleep(500);
      results.tablet768Direct = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.tablet768Direct, 'Tablet 768 direct /#applications');
      await cdp.screenshot(path.join(SCREENSHOT_DIR, 'tablet-768-direct.png'));

      // Scenario 8: Mobile 390x844 — /docs with drawer open -> Live Demo ->
      await cdp.setViewport(390, 844, 1, true);
      await cdp.navigate(`${baseUrl}/docs`);
      await cdp.sleep(450);
      await cdp.evaluate(`document.querySelector('[data-docs-drawer-open]').click()`);
      await cdp.sleep(250);
      const docsDrawerOpen = await cdp.evaluate(`document.querySelector('[data-docs-sidebar]')?.classList.contains('is-open')`);
      assert.equal(docsDrawerOpen, true, 'Mobile /docs drawer should open before click');

      const navMobDocs = waitLoad(cdp);
      await cdp.evaluate(`document.querySelector('.docs-sidebar-foot-link--demo').click()`);
      await navMobDocs;
      await cdp.sleep(550);
      results.mobile390FromDocsDrawer = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.mobile390FromDocsDrawer, 'Mobile 390 /docs drawer -> /#applications');
      await cdp.screenshot(path.join(SCREENSHOT_DIR, 'mobile-390-from-docs.png'));

      // Scenario 9: Mobile 390x844 landing drawer open -> click Applications (#applications)
      await cdp.navigate(`${baseUrl}/`);
      await cdp.sleep(400);
      await cdp.evaluate(`document.querySelector('[data-lp-menu-toggle]').click()`);
      await cdp.sleep(200);
      const lpDrawerOpen = await cdp.evaluate(`document.querySelector('[data-lp-mobile-drawer]')?.hidden === false`);
      assert.equal(lpDrawerOpen, true, 'Mobile landing drawer should open');
      await cdp.evaluate(`document.querySelector('[data-lp-mobile-drawer] a[href="#applications"]').click()`);
      await waitScrollSettle(cdp);
      const lpDrawerClosed = await cdp.evaluate(`document.querySelector('[data-lp-mobile-drawer]')?.hidden === true`);
      assert.equal(lpDrawerClosed, true, 'Mobile landing drawer should close after anchor click');
      results.mobile390FromLandingDrawer = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.mobile390FromLandingDrawer, 'Mobile 390 landing drawer -> #applications');

      // Scenario 10: Desktop -> Mobile viewport switch + re-navigation + regression checks
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.navigate(`${baseUrl}/#applications`);
      await cdp.sleep(450);
      await cdp.setViewport(390, 844, 1, true);
      await cdp.sleep(250);
      await cdp.evaluate(`window.scrollTo({ top: 0, behavior: 'auto' })`);
      await cdp.sleep(150);
      await cdp.evaluate(`document.querySelector('[data-lp-menu-toggle]').click()`);
      await cdp.sleep(150);
      await cdp.evaluate(`document.querySelector('[data-lp-mobile-drawer] a[href="#applications"]').click()`);
      await waitScrollSettle(cdp);
      results.mobileAfterViewportSwitch = await readAnchorMetrics(cdp);
      assertApplicationsAligned(results.mobileAfterViewportSwitch, 'Viewport switch Desktop -> Mobile -> #applications');

      // Regression checks on landing: logo size untouched, HF Frame direct link, Live Demo modal
      await cdp.setViewport(1440, 900, 1, false);
      await cdp.sleep(200);
      const regression = await cdp.evaluate(`(() => {
        const logo = document.querySelector('.lp-header .lp-brand-mark');
        const logoRect = logo ? logo.getBoundingClientRect() : null;
        const frameLink = document.querySelector('#applications a.lp-app-row--link');
        document.querySelector('.lp-header-actions [data-lp-demo-open]')?.click();
        const modal = document.getElementById('lp-demo-product-modal');
        const modalOpen = modal && modal.hidden === false;
        const spotlightHref = modal?.querySelector('.lp-demo-spotlight')?.getAttribute('href');
        const plannedCount = modal?.querySelectorAll('.lp-demo-planned-card')?.length || 0;
        return {
          logoWidth: logoRect ? Math.round(logoRect.width) : 0,
          logoHeight: logoRect ? Math.round(logoRect.height) : 0,
          frameHref: frameLink?.getAttribute('href'),
          modalOpen,
          spotlightHref,
          plannedCount,
        };
      })()`);
      assert.equal(regression.logoWidth, 24);
      assert.equal(regression.logoHeight, 24);
      assert.equal(regression.frameHref, '/demo/frame');
      assert.equal(regression.modalOpen, true);
      assert.equal(regression.spotlightHref, '/demo/frame');
      assert.equal(regression.plannedCount, 4);

      await cdp.keyPress('Escape', { code: 'Escape', windowsVirtualKeyCode: 27 });
      await cdp.sleep(150);
      const modalClosed = await cdp.evaluate(`document.getElementById('lp-demo-product-modal')?.hidden === true`);
      assert.equal(modalClosed, true);

      assert.deepEqual(diagnostics.consoleErrors, [], `Console errors: ${diagnostics.consoleErrors.join('; ')}`);
      assert.deepEqual(diagnostics.pageExceptions, [], `Page exceptions: ${diagnostics.pageExceptions.join('; ')}`);
      assert.deepEqual(diagnostics.failedRequests, [], `Failed requests: ${diagnostics.failedRequests.join('; ')}`);

      console.log(JSON.stringify({ status: 'PASS', results, regression }, null, 2));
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
