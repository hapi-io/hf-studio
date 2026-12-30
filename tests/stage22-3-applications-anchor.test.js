import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import ejs from 'ejs';
import { TestHttpClient, withIsolatedServer } from './helpers/testServer.js';

const ROOT = process.cwd();

test('Stage 22.3: landing.css enforces a single scroll offset mechanism without duplicate scroll-margin-top', async () => {
  const landingCss = await fs.readFile(path.join(ROOT, 'apps/web/public/css/landing.css'), 'utf8');

  // Single authoritative container offset tied to --lp-header-h
  const paddingMatches = landingCss.match(/scroll-padding-top\s*:/g) || [];
  assert.equal(paddingMatches.length, 1, 'Expected exactly one scroll-padding-top rule in landing.css');
  assert.match(landingCss, /html\s*\{[^}]*scroll-padding-top:\s*calc\(var\(--lp-header-h\)\s*\+\s*20px\);/s);

  // Must NOT double-offset via .lp-scroll-anchor scroll-margin-top
  assert.equal(
    /\.lp-scroll-anchor\s*\{[^}]*scroll-margin-top\s*:/s.test(landingCss),
    false,
    '.lp-scroll-anchor must not define scroll-margin-top (causes double 80px+80px=160px offset)',
  );
  assert.equal(
    /scroll-margin-top\s*:/g.test(landingCss),
    false,
    'landing.css must not stack scroll-margin-top on top of html scroll-padding-top',
  );
});

test('Stage 22.3: landing.js synchronizes sticky header height, reconciles initial hash load, and handles Back/Forward history', async () => {
  const landingJs = await fs.readFile(path.join(ROOT, 'apps/web/public/js/pages/landing.js'), 'utf8');

  assert.match(landingJs, /function syncHeaderHeightVar\(\)/);
  assert.match(landingJs, /--lp-header-h/);
  assert.match(landingJs, /document\.fonts\s*&&\s*document\.fonts\.ready/);
  assert.match(landingJs, /window\.addEventListener\('load',\s*reconcileInitialHash/);
  assert.match(landingJs, /history\.pushState/);
  assert.match(landingJs, /window\.addEventListener\('popstate'/);
  assert.match(landingJs, /window\.addEventListener\('hashchange'/);
  assert.match(landingJs, /window\.addEventListener\('resize',\s*syncHeaderHeightVar/);
});

test('Stage 22.3: Landing and Documentation Center preserve #applications anchor links, strict CSP, and Stage 22.1/22.2 invariants', async () => {
  const landingEjsPath = path.join(ROOT, 'apps/web/views/pages/landing.ejs');
  const docsEjsPath = path.join(ROOT, 'apps/web/views/pages/docs.ejs');

  for (const filePath of [landingEjsPath, docsEjsPath]) {
    const src = await fs.readFile(filePath, 'utf8');
    ejs.compile(src, { filename: filePath });
    assert.ok(!/\sstyle\s*=/i.test(src), `${path.basename(filePath)} must not contain inline style=`);
    assert.ok(!/\son[a-z]+\s*=/i.test(src), `${path.basename(filePath)} must not contain inline on*= handler`);
    assert.ok(
      !/<script(?![^>]*src=)(?![^>]*type\s*=\s*["']application\/json["'])/i.test(src),
      `${path.basename(filePath)} must not contain inline executable <script>`,
    );
  }

  await withIsolatedServer(async ({ baseUrl }) => {
    const client = new TestHttpClient(baseUrl);

    const { res: landingRes, text: landingHtml } = await client.getHtml('/');
    assert.equal(landingRes.status, 200);
    assert.match(landingHtml, /<section id="applications" class="lp-section lp-scroll-anchor" aria-labelledby="applications-heading">/);
    assert.match(landingHtml, /<h2 id="applications-heading" class="lp-section-title">Application ecosystem<\/h2>/);
    assert.match(landingHtml, /<a[^>]+class="lp-app-row[^"]*lp-app-row--link"[^>]+href="\/demo\/frame"/);
    assert.ok(landingHtml.includes('/static/css/landing.css?v=19.4.5'));

    const { res: docsRes, text: docsHtml } = await client.getHtml('/docs');
    assert.equal(docsRes.status, 200);
    assert.match(docsHtml, /class="docs-sidebar-foot-link docs-sidebar-foot-link--demo" href="\/#applications">Live Demo &rarr;<\/a>/);
    assert.match(docsHtml, /<a href="\/#applications">Live Demo<\/a>/);
  });
});
