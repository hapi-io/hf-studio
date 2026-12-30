import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DOCS_ARTICLES,
  DOCS_CATEGORIES,
  buildDocsSearchIndex,
} from '../apps/server/src/services/docsCatalog.js';
import { withIsolatedServer } from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('Stage 22 (A): Catalog structure, unique illustrations per section, and zero internal leaks', () => {
  assert.ok(DOCS_CATEGORIES.length >= 6);
  assert.ok(DOCS_ARTICLES.length >= 16);

  const seenSlugs = new Set();
  const seenIllIds = new Set();
  const forbiddenInternalPatterns = [
    /\bsqlite\b/i,
    /\bbetter-sqlite3\b/i,
    /\bdrizzle\b/i,
    /\bexpress\b/i,
    /\bapps\/server\b/i,
    /\bapps\/web\b/i,
    /\bhf_studio_sid\b/i,
    /\bscrypt\b/i,
    /\bsuper_admin\b/i,
    /\bbootstrapFirstAdmin\b/i,
    /\b\/api\/[a-z0-9/_-]+/i,
    /\bSTAGE[-\s]?\d+/i,
    /\bserver\.js\b/i,
    /\.env\b/i,
    /\bAI Design Agent\b/i,
  ];

  for (const article of DOCS_ARTICLES) {
    assert.equal(seenSlugs.has(article.slug), false, `Duplicate article slug: ${article.slug}`);
    seenSlugs.add(article.slug);
    assert.ok(article.sections.length >= 2, `Article ${article.slug} should have >= 2 sections`);

    for (const sec of article.sections) {
      assert.ok(sec.id && sec.title && sec.summary);
      assert.ok(Array.isArray(sec.steps) && sec.steps.length >= 2, `Section ${sec.id} should list actionable steps`);
      assert.ok(sec.illustration?.id && sec.illustration?.caption && sec.illustration?.alt);
      assert.equal(
        seenIllIds.has(sec.illustration.id),
        false,
        `Illustration ID must be unique per section (${sec.illustration.id})`,
      );
      seenIllIds.add(sec.illustration.id);

      const textToAudit = [
        article.title,
        article.summary,
        sec.title,
        sec.summary,
        ...sec.steps,
        sec.tip || '',
        sec.illustration.caption,
        sec.illustration.alt,
      ].join(' ');

      for (const pattern of forbiddenInternalPatterns) {
        assert.equal(
          pattern.test(textToAudit),
          false,
          `Forbidden internal/cancelled reference (${pattern}) in docs section ${article.slug}#${sec.id}`,
        );
      }
    }
  }

  const searchIndex = buildDocsSearchIndex();
  assert.equal(
    searchIndex.length,
    DOCS_ARTICLES.length + seenIllIds.size,
    'Search index must cover every article and every tutorial section',
  );
});

test('Stage 22 (B): Public /docs routes, SSR rendering, CSP hygiene, illustrations, and search index', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    // 1. Landing page links cleanly to /docs
    const landingRes = await fetch(`${baseUrl}/`);
    assert.equal(landingRes.status, 200);
    const landingHtml = await landingRes.text();
    assert.ok(landingHtml.includes('href="/docs"'), 'Landing page should link cleanly to /docs');

    // 2. Public /docs returns 200 without authentication
    const docsHomeRes = await fetch(`${baseUrl}/docs`);
    assert.equal(docsHomeRes.status, 200);
    const csp = docsHomeRes.headers.get('content-security-policy') || '';
    assert.match(csp, /script-src 'self'/);
    assert.equal(csp.includes('unsafe-inline'), false);
    assert.equal(csp.includes('unsafe-eval'), false);

    const homeHtml = await docsHomeRes.text();
    assert.ok(homeHtml.includes('HF Studio'));
    assert.ok(homeHtml.includes('/assets/hf-studio-logo.png'));
    assert.ok(homeHtml.includes('data-docs-theme-toggle'));
    assert.ok(homeHtml.includes('data-docs-search-open'));
    assert.ok(homeHtml.includes('id="docs-search-modal"'));
    assert.ok(homeHtml.includes('/static/css/docs.css?v=22.1.0'));
    assert.ok(homeHtml.includes('/static/js/pages/docs.js?v=22.1.0'));
    assert.ok(homeHtml.includes('href="/#applications">Live Demo'));
    assert.equal(homeHtml.includes('/static/js/core/urlCleanup.js'), false, '/docs must keep hash fragments intact');

    // Verify all CSS and JS assets return 200
    for (const assetUrl of ['/static/css/docs.css?v=22.1.0', '/static/js/pages/docs.js?v=22.1.0']) {
      const assetRes = await fetch(`${baseUrl}${assetUrl}`);
      assert.equal(assetRes.status, 200, `Expected 200 OK for ${assetUrl}`);
    }

    // 3. Render every article route and verify 100% illustration count + CSP rules
    for (let i = 0; i < DOCS_ARTICLES.length; i += 1) {
      const article = DOCS_ARTICLES[i];
      const res = await fetch(`${baseUrl}/docs/${article.slug}`);
      assert.equal(res.status, 200, `Expected 200 OK for /docs/${article.slug}`);
      const html = await res.text();

      assert.equal(/\sstyle="/i.test(html), false, `/docs/${article.slug} must not have inline style=""`);
      assert.equal(/\son[a-z]+="/i.test(html), false, `/docs/${article.slug} must not have inline on*=""`);
      assert.ok(html.includes(article.title));

      // Verify every section heading + illustration stage is rendered
      for (const sec of article.sections) {
        assert.ok(html.includes(`id="${sec.id}"`), `Missing section anchor ${sec.id} on /docs/${article.slug}`);
        assert.ok(html.includes(sec.illustration.caption), `Missing caption on ${article.slug}#${sec.id}`);
      }

      const stageMatches = html.match(/class="docs-ill-stage"/g) || [];
      assert.equal(
        stageMatches.length,
        article.sections.length,
        `Every section in /docs/${article.slug} must render a coding-graphics illustration`,
      );

      // Verify Previous / Next links
      if (i > 0) {
        assert.ok(html.includes(`/docs/${DOCS_ARTICLES[i - 1].slug}`), `Missing Previous link on ${article.slug}`);
      }
      if (i < DOCS_ARTICLES.length - 1) {
        assert.ok(html.includes(`/docs/${DOCS_ARTICLES[i + 1].slug}`), `Missing Next link on ${article.slug}`);
      }

      // Ensure no stock/external <img> inside docs-ill-stage
      const illStageBlocks = html.match(/<div class="docs-ill-stage">[\s\S]*?<\/div>\s*<figcaption/g) || [];
      for (const block of illStageBlocks) {
        assert.equal(/<img\b/i.test(block), false, `Illustration in ${article.slug} must use SVG/CSS/Canvas, not external <img>`);
        assert.ok(
          /<svg\b/i.test(block) || /<canvas\b/i.test(block),
          `Illustration in ${article.slug} must render <svg> or <canvas>`,
        );
      }
    }

    // 4. Case normalization redirect & 404 unknown slug
    const upperRes = await fetch(`${baseUrl}/docs/WELCOME`, { redirect: 'manual' });
    assert.equal(upperRes.status, 302);
    assert.equal(upperRes.headers.get('location'), '/docs/welcome');

    const missingRes = await fetch(`${baseUrl}/docs/does-not-exist-xyz`);
    assert.equal(missingRes.status, 404);
  });
});

test('Stage 22 (C): Client script assigns zero innerHTML and supports reduced motion in CSS', () => {
  const docsJs = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/js/pages/docs.js'), 'utf8');
  assert.equal(docsJs.includes('.innerHTML'), false, 'docs.js must never assign innerHTML');

  const docsCss = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/css/docs.css'), 'utf8');
  assert.match(docsCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(docsCss, /overflow-x:\s*clip/);
  assert.match(docsCss, /\[data-docs-theme=['"]light['"]\]/);
});
