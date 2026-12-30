import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { createApp } from '../apps/server/src/app.js';
import { ENV } from '../apps/server/src/config/env.js';
import { closeDatabase, getDatabase } from '../apps/server/src/database/client.js';
import {
  auditStorageConsistency,
  createDatabaseBackup,
  inspectDatabaseHealth,
  restoreDatabaseBackup,
  verifyDatabaseBackup,
} from '../apps/server/src/database/maintenance.js';
import { errorHandler, notFoundHandler } from '../apps/server/src/middleware/errorHandler.js';
import { resetRateLimiters } from '../apps/server/src/middleware/rateLimit.js';
import { AppHttpError } from '../apps/server/src/security/crypto.js';
import { getAppVersion } from '../apps/server/src/services/workspaceService.js';
import {
  TestHttpClient,
  bootstrapAdminClient,
  createAuthenticatedEditorProject,
  provisionAndSignInUser,
  withIsolatedServer,
} from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function walkFiles(dirPath, exts, out = []) {
  if (!fs.existsSync(dirPath)) return out;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'storage') {
      continue;
    }
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function createMockResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    rendered: null,
    setHeader(key, val) {
      this.headers[String(key).toLowerCase()] = val;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    render(view, model) {
      this.rendered = { view, model };
      return this;
    },
  };
}

test('Stage 21 (A): Zero AI Design Agent remnants and consistent app version synchronization', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const expectedVersion = getAppVersion();
  assert.equal(expectedVersion, '1.0.0');
  assert.equal(pkg.version, expectedVersion);

  // Verify no active AI Design Agent routes, UI, CSS, or SDK imports exist in source directories
  const scanRoots = [
    path.join(ROOT_DIR, 'apps'),
    path.join(ROOT_DIR, 'packages'),
    path.join(ROOT_DIR, 'extensions'),
  ];
  const forbiddenPatterns = [
    /\bAI Design Agent\b/i,
    /\bleftnav-panel-agent\b/,
    /\bdata-agent-panel-root\b/,
    /\/api\/(?:v\d+\/)?agent\b/i,
    /@google\/genai/,
  ];

  for (const root of scanRoots) {
    const files = walkFiles(root, ['.js', '.mjs', '.ejs', '.css', '.json']);
    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8');
      for (const pattern of forbiddenPatterns) {
        assert.equal(
          pattern.test(content),
          false,
          `Unexpected AI Design Agent reference (${pattern}) in ${path.relative(ROOT_DIR, filePath)}`,
        );
      }
    }
  }

  assert.equal(
    Boolean(pkg.dependencies?.['@google/genai'] || pkg.devDependencies?.['@google/genai']),
    false,
    '@google/genai must not appear in package.json dependencies',
  );

  await withIsolatedServer(async ({ baseUrl }) => {
    const client = new TestHttpClient(baseUrl);

    const healthRes = await client.request('/api/health');
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.version, expectedVersion);

    const { res: landingRes, text: landingHtml } = await client.getHtml('/');
    assert.equal(landingRes.status, 200);
    assert.ok(landingHtml.includes(`data-app-version="${expectedVersion}"`));
    assert.ok(landingHtml.includes(`"softwareVersion":"${expectedVersion}"`));
    assert.ok(landingHtml.includes(`HF Studio v${expectedVersion}`));

    const { res: demoRes, text: demoHtml } = await client.getHtml('/demo/frame');
    assert.equal(demoRes.status, 200);
    assert.ok(demoHtml.includes(`data-app-version="${expectedVersion}"`) || demoHtml.includes(expectedVersion));
    assert.equal(demoHtml.includes('leftnav-panel-agent'), false);
    assert.equal(demoHtml.includes('data-leftnav-tab="agent"'), false);
  });
});

test('Stage 21 (B): 5xx error sanitization suppresses internal SQLite/OS codes & messages while keeping AppHttpError codes', () => {
  // 1. Raw SQLite error on /api/* must NOT leak SQLITE_CONSTRAINT_UNIQUE or internal paths
  const sqliteErr = new Error('SQLITE_CONSTRAINT_UNIQUE: UNIQUE constraint failed: users.email at /app/storage/hf-studio.db');
  sqliteErr.code = 'SQLITE_CONSTRAINT_UNIQUE';
  const apiRes1 = createMockResponse();
  errorHandler(
    sqliteErr,
    { method: 'POST', originalUrl: '/api/projects/demo/save', auth: null },
    apiRes1,
    () => {},
  );
  assert.equal(apiRes1.statusCode, 500);
  assert.equal(apiRes1.headers['cache-control'], 'no-store');
  assert.equal(apiRes1.body.code, 'INTERNAL_ERROR');
  assert.equal(String(apiRes1.body.error).includes('SQLITE'), false);
  assert.equal(String(apiRes1.body.error).includes('/app/'), false);

  // 2. Raw OS ENOENT error on /api/* must NOT leak ENOENT or path
  const fsErr = new Error("ENOENT: no such file or directory, open '/etc/secret.key'");
  fsErr.code = 'ENOENT';
  const apiRes2 = createMockResponse();
  errorHandler(
    fsErr,
    { method: 'GET', originalUrl: '/api/assets/123', auth: null },
    apiRes2,
    () => {},
  );
  assert.equal(apiRes2.statusCode, 500);
  assert.equal(apiRes2.body.code, 'INTERNAL_ERROR');
  assert.equal(String(apiRes2.body.error).includes('/etc/'), false);

  // 3. Explicit AppHttpError domain code (e.g. CORRUPT_PAGE_DATA) IS preserved cleanly without internal message leak
  const appErr = new AppHttpError(500, 'Corrupt serialized rows in table pages', 'CORRUPT_PAGE_DATA');
  const apiRes3 = createMockResponse();
  errorHandler(
    appErr,
    { method: 'GET', originalUrl: '/api/projects/test/document', auth: null },
    apiRes3,
    () => {},
  );
  assert.equal(apiRes3.statusCode, 500);
  assert.equal(apiRes3.body.code, 'CORRUPT_PAGE_DATA');
  assert.equal(String(apiRes3.body.error).includes('table pages'), false);

  // 4. /api/* notFoundHandler sets Cache-Control: no-store and API_NOT_FOUND
  const nfRes = createMockResponse();
  notFoundHandler({ originalUrl: '/api/does-not-exist' }, nfRes);
  assert.equal(nfRes.statusCode, 404);
  assert.equal(nfRes.headers['cache-control'], 'no-store');
  assert.equal(nfRes.body.code, 'API_NOT_FOUND');
});

test('Stage 21 (C): Isolated backup, SHA-256 verification, tamper detection, atomic restore, and storage audit', async () => {
  await withIsolatedServer(async ({ baseUrl, tempRoot }) => {
    const admin = await bootstrapAdminClient(baseUrl);
    const project = await createAuthenticatedEditorProject(admin, {
      title: 'Backup Verify Target',
      template: 'showcase',
    });

    const { sqlite } = getDatabase();
    const initialHealth = inspectDatabaseHealth(sqlite);
    assert.equal(initialHealth.healthy, true);
    assert.equal(initialHealth.integrityOk, true);
    assert.equal(initialHealth.foreignKeyViolations.length, 0);

    const backupDir = path.join(tempRoot, 'db-backups');
    const created = await createDatabaseBackup({
      sourcePath: ENV.DB_PATH,
      backupDir,
      label: 'stage21-gate',
    });
    assert.ok(fs.existsSync(created.backupPath));
    assert.ok(fs.existsSync(created.manifestPath));
    assert.equal(created.manifest.tableCounts.documents >= 1, true);

    const verifiedOk = verifyDatabaseBackup(created.backupPath);
    assert.equal(verifiedOk.valid, true);
    assert.equal(verifiedOk.checksumMatch, true);
    assert.equal(verifiedOk.rowCountsMatch, true);

    // Tamper a copy of the backup and confirm checksum verification rejects it
    const tamperedPath = path.join(tempRoot, 'tampered.db');
    fs.copyFileSync(created.backupPath, tamperedPath);
    fs.copyFileSync(created.manifestPath, `${tamperedPath}.manifest.json`);
    const buf = fs.readFileSync(tamperedPath);
    buf[buf.length - 1] = buf[buf.length - 1] ^ 0xff;
    fs.writeFileSync(tamperedPath, buf);
    const verifiedTampered = verifyDatabaseBackup(tamperedPath);
    assert.equal(verifiedTampered.checksumMatch, false);
    assert.equal(verifiedTampered.valid, false);

    // Mutate live DB (delete created project) then restore cleanly into an isolated target copy
    const restoreTarget = path.join(tempRoot, 'restored-target.db');
    await createAuthenticatedEditorProject(admin, { title: 'Post-Backup Doc', template: 'blank' });
    fs.copyFileSync(ENV.DB_PATH, restoreTarget);

    const restoreResult = await restoreDatabaseBackup({
      backupPath: created.backupPath,
      targetPath: restoreTarget,
      safetyBackupDir: path.join(tempRoot, 'safety-backups'),
    });
    assert.equal(restoreResult.restored, true);
    assert.ok(fs.existsSync(restoreResult.safetyBackupPath));

    const restoredConn = new Database(restoreTarget, { readonly: true, fileMustExist: true });
    try {
      const restoredHealth = inspectDatabaseHealth(restoredConn);
      assert.equal(restoredHealth.healthy, true);
      const docCount = restoredConn.prepare('SELECT COUNT(*) AS c FROM documents WHERE id = ?').get(project.id).c;
      assert.equal(docCount, 1, 'Restored database must retain backed-up project');
      const postBackupCount = restoredConn.prepare('SELECT COUNT(*) AS c FROM documents WHERE title = ?').get('Post-Backup Doc').c;
      assert.equal(postBackupCount, 0, 'Restored database must match backup point-in-time snapshot');
    } finally {
      restoredConn.close();
    }

    const storageAudit = auditStorageConsistency(sqlite, { storageDir: ENV.STORAGE_DIR });
    assert.equal(storageAudit.healthy, true);
  });
});

test('Stage 21 (D): CSP headers, CSRF, RBAC, ownership isolation, SVG sandbox, Demo isolation, and server lifecycle', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const admin = await bootstrapAdminClient(baseUrl);
    const userA = await provisionAndSignInUser(admin, baseUrl, {
      username: 'user21a',
      email: 'user21a@example.com',
      displayName: 'User 21 A',
      password: 'Password21A!',
      role: 'user',
    });
    const userB = await provisionAndSignInUser(admin, baseUrl, {
      username: 'user21b',
      email: 'user21b@example.com',
      displayName: 'User 21 B',
      password: 'Password21B!',
      role: 'user',
    });

    const projectA = await createAuthenticatedEditorProject(userA, { title: 'User A Private Doc', template: 'blank' });

    // 1. Public pages & CSP verification (no inline event handlers or inline styles)
    for (const publicRoute of ['/', '/login', '/register', '/contact', '/forgot-password', '/demo/frame']) {
      const { res, text } = await new TestHttpClient(baseUrl).getHtml(publicRoute);
      assert.equal(res.status, 200, `Expected 200 on ${publicRoute}`);
      const csp = res.headers.get('content-security-policy') || '';
      assert.ok(csp.includes("script-src 'self'"), `${publicRoute} missing script-src 'self'`);
      assert.ok(csp.includes("worker-src 'self'"), `${publicRoute} missing worker-src 'self'`);
      assert.ok(csp.includes("object-src 'none'"), `${publicRoute} missing object-src 'none'`);
      assert.equal(/\son[a-z]+\s*=/i.test(text), false, `${publicRoute} must have no inline event attributes`);
    }

    // 2. RBAC enforcement: standard user cannot access Admin Console or promote Super Admin
    const userAdminRes = await userA.request('/admin');
    assert.equal(userAdminRes.status, 403);
    const userPromoteRes = await userA.postForm(`/admin/super-admins/${admin.userId}/demote`, {});
    assert.equal(userPromoteRes.status, 403);

    // 3. Cross-user workspace, API project, and asset ownership isolation
    const crossWsRes = await userB.request(userA.workspaceUrls.recent);
    assert.equal(crossWsRes.status, 403);

    const crossDocRes = await userB.apiJson(`/api/projects/${projectA.slug}/document`);
    assert.equal(crossDocRes.res.status, 404);

    // SVG upload sanitization & sandbox Content-Security-Policy header
    const xssSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><script>alert(1)</script><rect width="32" height="32" onload="alert(2)" fill="#0d99ff"/></svg>';
    const uploadRes = await userA.apiJson(`/api/projects/${projectA.slug}/assets`, {
      method: 'POST',
      json: {
        fileName: 'icon.svg',
        mimeType: 'image/svg+xml',
        dataBase64: Buffer.from(xssSvg, 'utf8').toString('base64'),
      },
    });
    assert.equal(uploadRes.res.status, 201);
    const assetId = uploadRes.data?.asset?.id;
    assert.ok(assetId);

    const crossAssetRes = await userB.request(`/api/assets/${assetId}`);
    assert.equal(crossAssetRes.status, 403);

    const ownAssetRes = await userA.request(`/api/assets/${assetId}`);
    assert.equal(ownAssetRes.status, 200);
    assert.ok((ownAssetRes.headers.get('content-security-policy') || '').includes('sandbox'));
    assert.equal(ownAssetRes.headers.get('x-content-type-options'), 'nosniff');
    const servedSvg = await ownAssetRes.text();
    assert.equal(/<script/i.test(servedSvg), false, 'Uploaded SVG must strip <script>');
    assert.equal(/onload=/i.test(servedSvg), false, 'Uploaded SVG must strip onload handlers');

    // 4. CSRF & Cross-origin checks
    const noCsrfRes = await userA.request(`/api/projects/${projectA.slug}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Should Fail' }),
    });
    assert.equal(noCsrfRes.status, 403);

    const badOriginRes = await userA.apiJson(`/api/projects/${projectA.slug}`, {
      method: 'PATCH',
      json: { title: 'Evil Origin' },
      origin: 'https://evil.example.org',
    });
    assert.equal(badOriginRes.res.status, 403);

    // 5. Demo mode isolation: zero SQLite writes & protected API / demo save blocked
    const anon = new TestHttpClient(baseUrl);
    const { sqlite } = getDatabase();
    const beforeCounts = {
      docs: sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c,
      assets: sqlite.prepare('SELECT COUNT(*) AS c FROM assets').get().c,
    };
    const demoHtmlRes = await anon.getHtml('/demo/frame');
    assert.equal(demoHtmlRes.res.status, 200);
    const demoSaveRes = await anon.apiJson('/api/demo/save', {
      method: 'POST',
      csrfToken: anon.csrfToken,
      json: { pages: [] },
    });
    assert.equal(demoSaveRes.res.status, 403);
    const anonCreateRes = await anon.apiJson('/api/projects', {
      method: 'POST',
      csrfToken: anon.csrfToken,
      json: { title: 'Anon Should Fail' },
    });
    assert.equal(anonCreateRes.res.status, 401);
    const afterCounts = {
      docs: sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get().c,
      assets: sqlite.prepare('SELECT COUNT(*) AS c FROM assets').get().c,
    };
    assert.deepEqual(afterCounts, beforeCounts);
  });

  // 6. Server lifecycle: start HTTP server on ephemeral port & close cleanly without hanging handles
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-lifecycle-'));
  const prevDb = ENV.DB_PATH;
  const prevStorage = ENV.STORAGE_DIR;
  closeDatabase();
  resetRateLimiters();
  ENV.DB_PATH = path.join(tempDir, 'lifecycle.db');
  ENV.STORAGE_DIR = path.join(tempDir, 'storage');

  const app = createApp();
  const server = http.createServer(app);
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    closeDatabase();
    resetRateLimiters();
    ENV.DB_PATH = prevDb;
    ENV.STORAGE_DIR = prevStorage;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
