import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  bootstrapAdminClient,
  createAuthenticatedEditorProject,
  withIsolatedServer,
} from './helpers/testServer.js';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

test('Stage 23 — Scoped responsive markup, drawer hooks, and strict CSP compliance across Files, Admin, HF Frame, Sharing & Prototypes', () => {
  const ejsFiles = [
    'apps/web/views/partials/workspace-sidebar.ejs',
    'apps/web/views/partials/admin-sidebar.ejs',
    'apps/web/views/partials/workspace-explorer.ejs',
    'apps/web/views/pages/files.ejs',
    'apps/web/views/pages/settings.ejs',
    'apps/web/views/pages/products/frame.ejs',
    'apps/web/views/pages/admin-dashboard.ejs',
    'apps/web/views/pages/admin-users.ejs',
    'apps/web/views/pages/admin-user-create.ejs',
    'apps/web/views/pages/admin-user-detail.ejs',
    'apps/web/views/pages/admin-super-admins.ejs',
    'apps/web/views/pages/admin-registration-requests.ejs',
    'apps/web/views/pages/admin-registration-request-detail.ejs',
    'apps/web/views/pages/admin-messages.ejs',
    'apps/web/views/pages/admin-message-detail.ejs',
    'apps/web/views/pages/admin-password-recovery-requests.ejs',
    'apps/web/views/pages/admin-password-recovery-detail.ejs',
    'apps/web/views/pages/index.ejs',
    'apps/web/views/partials/topbar.ejs',
    'apps/web/views/partials/left-sidebar.ejs',
    'apps/web/views/partials/right-inspector.ejs',
    'apps/web/views/pages/share-view.ejs',
    'apps/web/views/pages/prototype-player.ejs',
  ];

  for (const file of ejsFiles) {
    const content = readText(file);
    assert.doesNotMatch(content, /\sstyle\s*=\s*["']/i, `${file} must not contain inline style attributes`);
    assert.doesNotMatch(content, /\son[a-z]+\s*=\s*["']/i, `${file} must not contain inline event handlers`);
  }

  // HF Frame mobile drawer hooks & scrim
  const indexEjs = readText('apps/web/views/pages/index.ejs');
  assert.match(indexEjs, /data-workspace-mobile-scrim/);
  const topbarEjs = readText('apps/web/views/partials/topbar.ejs');
  assert.match(topbarEjs, /data-action="toggle-mobile-left-panel"/);
  assert.match(topbarEjs, /data-action="toggle-mobile-right-panel"/);
  const leftSidebarEjs = readText('apps/web/views/partials/left-sidebar.ejs');
  assert.match(leftSidebarEjs, /data-action="close-mobile-left-panel"/);
  const rightInspectorEjs = readText('apps/web/views/partials/right-inspector.ejs');
  assert.match(rightInspectorEjs, /data-action="close-mobile-right-panel"/);

  // Share Viewer & Prototype Player mobile drawer hooks
  const shareViewEjs = readText('apps/web/views/pages/share-view.ejs');
  assert.match(shareViewEjs, /data-share-toggle-inspector/);
  assert.match(shareViewEjs, /data-share-close-sidebar/);
  assert.match(shareViewEjs, /data-share-close-inspector/);
  assert.match(shareViewEjs, /data-share-drawer-scrim/);

  const protoPlayerEjs = readText('apps/web/views/pages/prototype-player.ejs');
  assert.match(protoPlayerEjs, /data-action="proto-close-sidebar"/);
  assert.match(protoPlayerEjs, /data-proto-scrim/);

  // Drawer script exists and uses clean toggle/scrim contract
  const wsDrawerJs = readText('apps/web/public/js/components/workspaceDrawer.js');
  assert.match(wsDrawerJs, /data-ws-drawer-toggle/);
  assert.match(wsDrawerJs, /data-ws-drawer-scrim/);
  assert.match(wsDrawerJs, /is-drawer-open/);
});

test('Stage 23 — Responsive CSS cascade isolation, zero !important hacks, and prefers-reduced-motion support', () => {
  const layoutCss = readText('apps/web/public/css/layout.css');
  const editorCss = readText('apps/web/public/css/editor.css');
  const sharePlayerCss = readText('apps/web/public/css/share-player.css');
  const adminCss = readText('apps/web/public/css/admin.css');
  const siteCss = readText('apps/web/public/css/site.css');

  // Dynamic viewport height & reduced motion guards
  assert.match(layoutCss, /100dvh/);
  assert.match(layoutCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(sharePlayerCss, /100dvh/);
  assert.match(sharePlayerCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(adminCss, /prefers-reduced-motion:\s*reduce/);
  assert.match(siteCss, /prefers-reduced-motion:\s*reduce/);

  // Stage 23 cascade fixes placed after base rules
  const workspaceToggleHideIdx = editorCss.lastIndexOf('.workspace-toggle-btn');
  const editorMediaIdx = editorCss.lastIndexOf('@media (max-width: 900px)');
  assert.ok(editorMediaIdx > -1 && workspaceToggleHideIdx > editorMediaIdx, 'editor.css must hide .workspace-toggle-btn inside trailing @media (max-width: 900px)');

  const protoBaseIdx = sharePlayerCss.indexOf('.proto-player-topbar {');
  const protoMediaIdx = sharePlayerCss.lastIndexOf('.proto-player-topbar {');
  assert.ok(protoMediaIdx > protoBaseIdx, 'share-player.css must declare responsive .proto-player-topbar after base rule');

  // Scoped mobile autosave rule in site.css beats site.css base rule without !important
  assert.match(siteCss, /\.hf-fig-topbar\s+\.autosave-indicator\s*\{\s*display:\s*none;/);

  // Admin compact 2x2 mobile metrics grid & horizontal queue alignment
  assert.match(adminCss, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(adminCss, /flex-wrap:\s*nowrap;/);

  // Prototype player & preview responsive dimension clamps
  const protoPlayerJs = readText('apps/web/public/js/pages/prototypePlayer.js');
  const protoPreviewJs = readText('apps/web/public/js/editor/prototypePreview.js');
  assert.match(protoPlayerJs, /Math\.max\(160,/);
  assert.match(protoPreviewJs, /Math\.max\(160,/);
});

test('Stage 23 — Live SSR contract across Files, Admin, HF Frame, Sharing & Prototype routes', async () => {
  await withIsolatedServer(async ({ baseUrl }) => {
    const admin = await bootstrapAdminClient(baseUrl, {
      username: 'stage23test',
      email: 'stage23test@hf-studio.local',
      displayName: 'Stage 23 Tester',
    });

    const proj = await createAuthenticatedEditorProject(admin, {
      title: 'Responsive Audit Project',
      template: 'showcase',
    });
    const docUuid = String(proj.id).replace(/^doc_/, '');

    const sharePut = await admin.apiJson(`/api/projects/${proj.id}/share`, {
      method: 'PUT',
      json: { visibility: 'link', accessLevel: 'view' },
    });
    assert.equal(sharePut.res.status, 200);

    const routes = [
      { url: `/files/${admin.userUuid}`, expect: 'data-ws-drawer-toggle' },
      { url: `/files/${admin.userUuid}/recent`, expect: 'data-ws-drawer-toggle' },
      { url: `/files/${admin.userUuid}/trash`, expect: 'data-ws-drawer-toggle' },
      { url: `/files/${admin.userUuid}/settings`, expect: 'data-ws-drawer-toggle' },
      { url: `/files/${admin.userUuid}/frame/${docUuid}`, expect: 'data-workspace-mobile-scrim' },
      { url: `/admin`, expect: 'data-ws-drawer-toggle' },
      { url: `/admin/users`, expect: 'adm-responsive-table' },
      { url: `/admin/super-admins`, expect: 'data-ws-drawer-toggle' },
      { url: `/share/${admin.userUuid}/view/frame/${docUuid}`, expect: 'data-action="toggle-mobile-left-panel"' },
      { url: `/share/${admin.userUuid}/proto/${docUuid}`, expect: 'data-proto-scrim' },
    ];

    for (const r of routes) {
      const { res, text } = await admin.getHtml(r.url);
      assert.equal(res.status, 200, `${r.url} should return 200`);
      assert.ok(text.includes(r.expect), `${r.url} should include ${r.expect}`);
    }

    // Out-of-scope public routes remain healthy
    for (const pub of ['/', '/docs', '/login', '/register', '/contact']) {
      const res = await fetch(`${baseUrl}${pub}`);
      assert.equal(res.status, 200, `${pub} should return 200`);
    }
  });
});
