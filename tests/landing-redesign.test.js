import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ejs from 'ejs';
import { STUDIO_PRODUCTS } from '../packages/shared/src/products.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const LANDING_VIEW = path.join(ROOT_DIR, 'apps', 'web', 'views', 'pages', 'landing.ejs');
const LANDING_CSS = path.join(ROOT_DIR, 'apps', 'web', 'public', 'css', 'landing.css');

function renderLanding(overrides = {}) {
  const metaDescription = 'HF Studio is a creative workspace platform. HF Frame is its first available application, built for vector and interface design.';
  return ejs.renderFile(LANDING_VIEW, {
    title: 'HF Studio — Creative Workspace Platform',
    metaDescription,
    ogSiteName: 'HF Studio',
    brandImage: '/assets/hf-studio-logo.png',
    structuredDataJson: JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebApplication', name: 'HF Studio' }),
    currentYear: 2026,
    currentUser: null,
    adminExists: true,
    studioProducts: STUDIO_PRODUCTS,
    csrfToken: 'test-csrf',
    ...overrides,
  });
}

test('Landing redesign positions HF Studio as the platform with balanced 5-app ecosystem', async () => {
  const html = await renderLanding();

  // Brand positioning & required hero/CTA copy
  const plainText = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(plainText.includes('One Workspace. A Growing Creative Ecosystem.'));
  assert.ok(html.includes('HF Studio brings creative applications together in one workspace, giving different kinds of creative work a place to grow.'));
  assert.ok(html.includes('Your Creative Workspace Starts Here.'));
  assert.ok(html.includes('Explore the Platform'));
  assert.ok(html.includes('Open Live Demo'));
  assert.ok(html.includes('Explore Applications'));

  // Navigation targets resolve to real section IDs
  for (const [label, targetId] of [
    ['Overview', 'overview'],
    ['Platform', 'platform'],
    ['Applications', 'applications'],
    ['About', 'about'],
  ]) {
    assert.ok(html.includes(`href="#${targetId}">${label}</a>`), `Missing nav link ${label} -> #${targetId}`);
    assert.ok(html.includes(`id="${targetId}"`), `Missing target section #${targetId}`);
  }

  // All 5 apps present with honest status and matching monograms
  for (const appName of ['HF Frame', 'HF Cut', 'HF Deck', 'HF Sketch', 'HF Doc']) {
    assert.ok(html.includes(appName), `Missing ecosystem app ${appName}`);
  }
  for (const monogram of ['CU', 'DE', 'SK', 'DO']) {
    assert.ok(html.includes(`>${monogram}<`), `Missing monogram ${monogram}`);
  }
  assert.ok(html.includes('Coming Soon'));
  assert.ok(html.includes('Try Demo'));

  // Only HF Frame carries a live demo link in the modal; no fake hrefs for coming-soon apps
  assert.ok(html.includes('href="/demo/frame"'));
  for (const id of ['cut', 'deck', 'sketch', 'doc']) {
    assert.equal(html.includes(`href="/demo/${id}"`), false, `Coming soon app ${id} must not expose demo link`);
  }

  // Stage 19.4 & Demo Product Selector preservation
  assert.ok(html.includes('data-stage="STAGE-19.4"'));
  assert.ok(html.includes('id="lp-demo-product-modal"'));
  assert.ok(html.includes('data-lp-demo-open'));
  assert.ok(html.includes('/static/css/landing.css?v=19.4.5'));
  assert.ok(html.includes('/assets/hf-studio-logo.png'));
  assert.ok(html.includes('/assets/aistudio/Glossy_Gradient_Ribbon_Emblem_5668a563.png'));

  // Strict CSP & bounded SVG hygiene
  assert.equal(/\sstyle="/i.test(html), false, 'landing.ejs must not emit inline style attributes');
  assert.equal(/\son[a-z]+="/i.test(html), false, 'landing.ejs must not emit inline event handlers');
  const scriptTags = html.match(/<script\b[^>]*>/gi) || [];
  for (const tag of scriptTags) {
    assert.ok(
      /\bsrc="/i.test(tag) || /type="application\/ld\+json"/i.test(tag),
      `Unexpected inline script tag: ${tag}`,
    );
  }
  const svgTags = html.match(/<svg\b[^>]*>/gi) || [];
  for (const tag of svgTags) {
    // Allow demo-product-selector.ejs close icon (styled via .lp-demo-close svg 15x15), enforce explicit bounds on landing.ejs SVGs
    if (tag.includes('lp-menu-icon') || tag.includes('lp-frame-preview-svg') || tag.includes('viewBox="0 0 16 16"')) {
      assert.match(tag, /\bwidth="\d+"/i, `SVG missing explicit width: ${tag}`);
      assert.match(tag, /\bheight="\d+"/i, `SVG missing explicit height: ${tag}`);
    }
  }

  // Conditional initial setup link when no admin exists
  const setupHtml = await renderLanding({ adminExists: false });
  assert.ok(setupHtml.includes('href="/setup"'));
  assert.equal(html.includes('href="/setup"'), false);

  // CSS tokens & reduced motion
  const css = fs.readFileSync(LANDING_CSS, 'utf8');
  assert.ok(css.includes('--hf-fig-bg-app'));
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /\.lp-header-actions\s*\{[^}]*gap\s*:\s*10px/);
});
