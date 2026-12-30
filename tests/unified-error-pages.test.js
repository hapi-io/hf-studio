import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import ejs from 'ejs';
import { createApp } from '../apps/server/src/app.js';
import {
  errorHandler,
  notFoundHandler,
  resolveErrorViewModel,
} from '../apps/server/src/middleware/errorHandler.js';

const ROOT = process.cwd();

async function withServer(fn) {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn({ baseUrl });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function createMockRes() {
  const headers = new Map();
  let statusCode = 200;
  let body = null;
  let rendered = null;
  return {
    get statusCode() { return statusCode; },
    get body() { return body; },
    get rendered() { return rendered; },
    get headers() { return headers; },
    setHeader(k, v) { headers.set(String(k).toLowerCase(), String(v)); },
    status(code) { statusCode = code; return this; },
    json(payload) { body = payload; return this; },
    render(view, locals) { rendered = { view, locals }; return this; },
  };
}

test('Unified error templates compile cleanly and comply with strict CSP', async () => {
  const templates = [
    'apps/web/views/partials/error-page.ejs',
    'apps/web/views/pages/error.ejs',
    'apps/web/views/pages/not-found.ejs',
    'apps/web/views/pages/forbidden.ejs',
  ];
  for (const rel of templates) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    ejs.compile(src, { filename: path.join(ROOT, rel) });
    assert.ok(!/\sstyle\s*=/i.test(src), `${rel} must not contain inline style=`);
    assert.ok(!/\son[a-z]+\s*=/i.test(src), `${rel} must not contain inline on*= handler`);
    assert.ok(!/<script(?![^>]*src=)/i.test(src), `${rel} must not contain inline executable <script>`);
  }
});

test('Error catalog and global errorHandler preserve status codes, sanitize 5xx leaks, and split HTML vs JSON', () => {
  const statuses = [400, 401, 403, 404, 405, 408, 409, 413, 422, 429, 500, 502, 503, 504];
  for (const code of statuses) {
    const model = resolveErrorViewModel({ auth: null }, code);
    assert.equal(model.statusCode, code);
    assert.ok(model.heading.length > 0);
    assert.ok(model.message.length > 0);
    assert.equal(model.errorCode, String(code));

    const htmlRes = createMockRes();
    const leakErr = new Error('SQLITE_ERROR: SELECT * FROM secrets at /app/server/db.js:42');
    leakErr.status = code;
    errorHandler(leakErr, { method: 'GET', originalUrl: '/some-page', auth: null }, htmlRes, () => {});
    assert.equal(htmlRes.statusCode, code);
    assert.equal(htmlRes.headers.get('cache-control'), 'no-store');
    assert.equal(htmlRes.rendered?.view, 'pages/error');
    assert.ok(!/SQLITE_|SELECT \*|\/app\/server\/db\.js/i.test(htmlRes.rendered.locals.message), `Status ${code} leaked internal message`);
  }

  // Body-parser errors map to 413 and 400
  const res413 = createMockRes();
  errorHandler({ type: 'entity.too.large', message: 'request entity too large' }, { method: 'POST', originalUrl: '/upload' }, res413, () => {});
  assert.equal(res413.statusCode, 413);
  assert.equal(res413.rendered?.view, 'pages/error');

  const res400 = createMockRes();
  errorHandler({ type: 'entity.parse.failed', message: 'Unexpected token' }, { method: 'POST', originalUrl: '/api/projects' }, res400, () => {});
  assert.equal(res400.statusCode, 400);
  assert.equal(res400.body?.code, 'BAD_REQUEST');

  // API 404 stays JSON
  const api404 = createMockRes();
  notFoundHandler({ originalUrl: '/api/missing' }, api404);
  assert.equal(api404.statusCode, 404);
  assert.equal(api404.body?.error, 'API endpoint not found');
});

test('Live HTTP 404, 405, CSRF 403 HTML/JSON, and security headers match UI3 Dark unified error design', async () => {
  await withServer(async ({ baseUrl }) => {
    // 1. HTML 404 uses unified UI3 Dark layout without reflecting raw path
    const probePath = '/does-not-exist-unique-probe-xyz';
    const res404 = await fetch(`${baseUrl}${probePath}`);
    const html404 = await res404.text();
    assert.equal(res404.status, 404);
    assert.ok(res404.headers.get('content-security-policy')?.includes("script-src 'self'"));
    assert.equal(res404.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res404.headers.get('cache-control')?.includes('no-store'));
    assert.ok(html404.includes('class="error-shell"'));
    assert.ok(html404.includes('class="error-brand-link" href="/"'));
    assert.ok(html404.includes('/assets/hf-studio-logo.png'));
    assert.ok(html404.includes('Page not found'));
    assert.ok(!html404.includes(probePath), '404 page should not reflect raw untrusted URL path');
    assert.ok(!html404.includes('site-status-card'));
    assert.ok(!html404.includes('auth-topbar'));

    // 2. API 404 stays JSON
    const apiRes = await fetch(`${baseUrl}/api/definitely-missing-endpoint`);
    assert.equal(apiRes.status, 404);
    assert.match(apiRes.headers.get('content-type') || '', /application\/json/i);
    const apiJson = await apiRes.json();
    assert.equal(apiJson.error, 'API endpoint not found');

    // 3. GET /logout returns 405 unified HTML error page with Allow: POST
    const logoutRes = await fetch(`${baseUrl}/logout`);
    const logoutHtml = await logoutRes.text();
    assert.equal(logoutRes.status, 405);
    assert.equal(logoutRes.headers.get('allow'), 'POST');
    assert.ok(logoutHtml.includes('class="error-shell"'));
    assert.ok(logoutHtml.includes('data-status="405"'));
    assert.ok(logoutHtml.includes('Method not allowed'));

    // 4. Non-API CSRF rejection renders unified 403 HTML page (not plain text)
    const csrfHtmlRes = await fetch(`${baseUrl}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'identifier=test&password=test',
    });
    const csrfHtml = await csrfHtmlRes.text();
    assert.equal(csrfHtmlRes.status, 403);
    assert.match(csrfHtmlRes.headers.get('content-type') || '', /text\/html/i);
    assert.ok(csrfHtml.includes('class="error-shell"'));
    assert.ok(csrfHtml.includes('data-status="403"'));

    // 5. API CSRF rejection stays JSON with exact CSRF_INVALID code
    const csrfApiRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(csrfApiRes.status, 403);
    const csrfApiJson = await csrfApiRes.json();
    assert.equal(csrfApiJson.code, 'CSRF_INVALID');
  });
});

test('Inline error states across editor, Web to Frame, and Dev Mode share unified UI3 Dark error hue', async () => {
  const editorCss = await fs.readFile(path.join(ROOT, 'apps/web/public/css/editor.css'), 'utf8');
  const devCss = await fs.readFile(path.join(ROOT, 'apps/web/public/css/developer-mode.css'), 'utf8');
  const siteCss = await fs.readFile(path.join(ROOT, 'apps/web/public/css/site.css'), 'utf8');

  assert.ok(siteCss.includes('.error-shell'));
  assert.ok(siteCss.includes('.error-brand-link'));
  assert.ok(siteCss.includes('.error-btn--primary'));
  assert.ok(editorCss.includes('color: #ffb2a1;'));
  assert.ok(devCss.includes('color: #ffb2a1;'));
});
