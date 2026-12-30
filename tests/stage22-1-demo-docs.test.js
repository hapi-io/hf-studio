import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { STUDIO_PRODUCTS } from '../packages/shared/src/products.js';
import { DOCS_ARTICLES } from '../apps/server/src/services/docsCatalog.js';
import { withIsolatedServer } from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('Stage 22.1: Redesigned Demo selector hierarchy, direct Ecosystem navigation, and Docs refinement', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    // 1. Landing page HTML contract
    const landingRes = await fetch(`${baseUrl}/`);
    assert.equal(landingRes.status, 200);
    const landingHtml = await landingRes.text();

    // Generic Live Demo buttons keep modal triggers; Application Ecosystem HF Frame navigates directly
    const appSectionMatch = landingHtml.match(/<section id="applications"[\s\S]*?<\/section>/);
    assert.ok(appSectionMatch, 'Missing #applications section');
    const appSectionHtml = appSectionMatch[0];
    assert.match(appSectionHtml, /<a[^>]+class="[^"]*lp-app-row--link[^"]*"[^>]+href="\/demo\/frame"/);
    assert.equal(appSectionHtml.includes('data-lp-demo-open'), false, '#applications must navigate directly without opening selector modal');
    for (const plannedId of ['cut', 'deck', 'sketch', 'doc']) {
      assert.equal(appSectionHtml.includes(`/demo/${plannedId}`), false, `Planned product ${plannedId} must not link to a demo`);
    }

    // Featured app CTA also links directly to /demo/frame
    const featuredMatch = landingHtml.match(/<section id="featured-app"[\s\S]*?<\/section>/);
    assert.ok(featuredMatch, 'Missing #featured-app section');
    assert.match(featuredMatch[0], /<a[^>]+href="\/demo\/frame"[^>]*>Open HF Frame Demo<\/a>/);
    assert.equal(featuredMatch[0].includes('data-lp-demo-open'), false);

    // Demo selector modal separates featured HF Frame from 2x2 Coming Soon planned items
    const modalMatch = landingHtml.match(/<div[\s\S]*?id="lp-demo-product-modal"[\s\S]*<\/div>\s*<\/div>/);
    assert.ok(modalMatch, 'Missing #lp-demo-product-modal');
    const modalHtml = modalMatch[0];
    assert.match(modalHtml, /<a[^>]+class="[^"]*lp-demo-spotlight[^"]*"[^>]+href="\/demo\/frame"[^>]+data-lp-demo-product="frame"/);
    assert.ok(modalHtml.includes('/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png'));
    assert.ok(modalHtml.includes('lp-demo-planned-grid'));
    for (const product of STUDIO_PRODUCTS.filter((p) => !p.isAvailable)) {
      assert.match(
        modalHtml,
        new RegExp(`<li[^>]+class="[^"]*lp-demo-planned-card[^"]*"[^>]+aria-disabled="true"[^>]+data-lp-demo-product="${product.id}"`),
      );
    }

    // 2. Docs pages keep bottom sidebar Live Demo -> /#applications & clean headings
    const sampleArticleSlug = DOCS_ARTICLES[4].slug;
    for (const route of ['/docs', `/docs/${sampleArticleSlug}`]) {
      const docsRes = await fetch(`${baseUrl}${route}`);
      assert.equal(docsRes.status, 200);
      const docsHtml = await docsRes.text();

      assert.match(docsHtml, /class="[^"]*docs-sidebar-foot-link--demo[^"]*"[^>]+href="\/#applications">Live Demo &rarr;<\/a>/);
      assert.equal(docsHtml.includes('docs-section-index'), false, 'Decorative 01/02 heading prefixes should be removed');
      assert.equal(/\sstyle="/i.test(docsHtml), false);
      assert.equal(/\son[a-z]+="/i.test(docsHtml), false);
    }

    // 3. CSS anchor scroll offset & architectural docs styling
    const landingCss = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/css/landing.css'), 'utf8');
    assert.match(landingCss, /scroll-padding-top:\s*calc\(var\(--lp-header-h\)\s*\+\s*20px\)/);
    assert.match(landingCss, /\.lp-demo-planned-grid\s*\{[^}]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);

    const docsCss = fs.readFileSync(path.join(ROOT_DIR, 'apps/web/public/css/docs.css'), 'utf8');
    assert.match(docsCss, /\.docs-tip\s*\{[^}]*box-shadow:\s*inset\s+2\.5px\s+0\s+0\s+var\(--docs-accent\)/);
  });
});
