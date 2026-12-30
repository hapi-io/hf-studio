import fs from 'node:fs';
import { getDatabase } from '../database/client.js';
import {
  saveProjectDocument,
} from '../services/projectService.js';
import {
  buildPublicSharePayload,
  evaluateDocumentAccess,
  getDocumentRowByCanonicalId,
  getShareSettingsForOwner,
  loadDocumentForSharedAccess,
  updateShareSettingsForOwner,
} from '../services/shareService.js';
import { getSystemHealth } from '../services/workspaceService.js';
import { resolveSafeStoragePath } from '../storage/paths.js';
import { renderErrorPage } from '../middleware/errorHandler.js';
import {
  DEFAULT_PRODUCT_ID,
  EDITOR_TOOL_GROUPS,
  EDITOR_TOOLS,
  TOOLBAR_GROUPS,
  buildWorkspaceRootUrl,
  buildWorkspaceSettingsUrl,
  extractUserUuid,
} from '../../../../packages/shared/src/index.js';
import { NODE_TYPES } from '../../../../packages/document-engine/src/index.js';
import { redirectWithoutFragment } from '../middleware/auth.js';

const NODE_ICON_MAP = {
  [NODE_TYPES.FRAME]: 'ico-frame',
  [NODE_TYPES.SECTION]: 'ico-section',
  [NODE_TYPES.GROUP]: 'ico-group',
  [NODE_TYPES.COMPONENT]: 'ico-component',
  [NODE_TYPES.INSTANCE]: 'ico-instance',
  [NODE_TYPES.RECTANGLE]: 'ico-rect',
  [NODE_TYPES.ELLIPSE]: 'ico-ellipse',
  [NODE_TYPES.LINE]: 'ico-line',
  [NODE_TYPES.TEXT]: 'ico-text',
  [NODE_TYPES.VECTOR]: 'ico-pen',
};

function getNodeIconId(type) {
  return NODE_ICON_MAP[type] || 'ico-rect';
}

function respondShareError(res, err) {
  const status = typeof err?.status === 'number' ? err.status : 500;
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    error: status >= 500 ? 'Share request failed.' : (err?.message || 'Share request failed.'),
    code: status >= 500 ? 'SHARE_ERROR' : (err?.code || 'SHARE_ERROR'),
    ...(status < 500 && err?.details ? { details: err.details } : {}),
  });
}

export function apiGetProjectShare(req, res) {
  try {
    const share = getShareSettingsForOwner({
      userId: req.auth.user.id,
      projectIdentifier: req.params.slug,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ share });
  } catch (err) {
    respondShareError(res, err);
  }
}

export function apiUpdateProjectShare(req, res) {
  try {
    const share = updateShareSettingsForOwner({
      userId: req.auth.user.id,
      projectIdentifier: req.params.slug,
      visibility: req.body?.visibility,
      accessLevel: req.body?.accessLevel,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ share });
  } catch (err) {
    respondShareError(res, err);
  }
}

export function apiGetSharedDocument(req, res) {
  try {
    const loaded = loadDocumentForSharedAccess({
      documentIdentifier: req.params.documentId,
      authUser: req.auth?.user || null,
      routeMode: 'view',
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      project: loaded.project,
      document: JSON.parse(loaded.engine.serializeDocument(loaded.doc.id)),
      access: {
        canView: loaded.access.canView,
        canEdit: loaded.access.canEdit,
        isOwner: loaded.access.isOwner,
        accessLevel: loaded.share.accessLevel,
      },
    });
  } catch (err) {
    respondShareError(res, err);
  }
}

export function apiSaveSharedDocument(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store');
    if (!req.auth?.user) {
      res.status(401).json({
        error: 'Sign in with an HF Studio account to edit this shared document.',
        code: 'UNAUTHENTICATED',
      });
      return;
    }
    if (req.auth.user.mustChangePassword) {
      res.status(403).json({
        error: 'Password update required before editing.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
      return;
    }

    const docRow = getDocumentRowByCanonicalId(req.params.documentId);
    const access = evaluateDocumentAccess(docRow, req.auth.user, { routeMode: 'edit' });
    if (!access.allowed || !access.canEdit) {
      res.status(access.allowed ? 403 : 404).json({
        error: access.allowed
          ? 'You do not have edit permission for this shared document.'
          : 'Shared document not found.',
        code: access.allowed ? 'FORBIDDEN_SHARE_EDIT' : 'SHARED_DOCUMENT_NOT_FOUND',
      });
      return;
    }

    const { expectedRevision, snapshot } = req.body || {};
    const saved = saveProjectDocument({
      userId: docRow.userId,
      id: docRow.id,
      expectedRevision,
      snapshot,
    });
    res.status(200).json(saved);
  } catch (err) {
    respondShareError(res, err);
  }
}

export function apiGetSharedDocumentAsset(req, res) {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const docRow = getDocumentRowByCanonicalId(req.params.documentId);
    const access = evaluateDocumentAccess(docRow, req.auth?.user || null, { routeMode: 'view' });
    if (!access.allowed) {
      res.status(404).json({ error: 'Asset not found.', code: 'ASSET_NOT_FOUND' });
      return;
    }

    const { sqlite } = getDatabase();
    const asset = sqlite
      .prepare(
        `SELECT id, document_id AS documentId, mime_type AS mimeType, storage_path AS storagePath
         FROM assets
         WHERE id = ? AND document_id = ?`,
      )
      .get(req.params.assetId, docRow.id);

    if (!asset) {
      res.status(404).json({ error: 'Asset not found.', code: 'ASSET_NOT_FOUND' });
      return;
    }

    let resolvedPath;
    try {
      resolvedPath = resolveSafeStoragePath('assets', asset.storagePath);
    } catch {
      res.status(400).json({ error: 'Invalid asset path.', code: 'INVALID_ASSET_PATH' });
      return;
    }
    if (!fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Asset binary is missing.', code: 'ASSET_MISSING' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (asset.mimeType === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    res.type(asset.mimeType || 'application/octet-stream');
    res.sendFile(resolvedPath);
  } catch (err) {
    respondShareError(res, err);
  }
}

function renderSharedNotFound(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).render('pages/not-found', {
    title: 'Shared Link Unavailable — HF Studio',
    kicker: '404',
    heading: 'Page not found',
    ogSiteName: 'HF Studio',
    brandImage: '/assets/hf-studio-logo.png',
    message: 'This shared document does not exist or is set to private.',
  });
}

function extractPreservedSearch(originalUrl) {
  const raw = String(originalUrl || '');
  const qIdx = raw.indexOf('?');
  if (qIdx < 0) return '';
  const hashIdx = raw.indexOf('#', qIdx);
  const search = hashIdx >= 0 ? raw.slice(qIdx, hashIdx) : raw.slice(qIdx);
  return search.length > 1 ? search : '';
}

function renderSharedEditor(req, res, loaded, { routeMode = 'edit', loginTargetUrl = '' } = {}) {
  const { project, engine, pages, activePageId, serializedDocumentJson, access, share } = loaded;
  const canEdit = Boolean(access.canEdit);
  const isReadOnly = !canEdit;
  const isAuthenticated = Boolean(req.auth?.user);
  const ownerUuid = project.ownerUuid || extractUserUuid(project.userId);
  const currentUserUuid = isAuthenticated ? extractUserUuid(req.auth.user.id) : '';
  const ownerEditorUrl = ownerUuid ? `/files/${ownerUuid}/frame/${project.urlId}` : '';
  const loginTarget = loginTargetUrl || (access.isOwner ? ownerEditorUrl : share.shareFrameUrl || share.editUrl);
  const loginReturnUrl = `/login?next=${encodeURIComponent(loginTarget)}`;
  const canOfferEditSignIn = isReadOnly && routeMode === 'edit' && share.accessLevel === 'edit' && !isAuthenticated;
  const showPasswordPrompt = isReadOnly && routeMode === 'edit' && Boolean(access.requiresPasswordChangeForEdit);
  const forcePasswordSettingsUrl = isAuthenticated
    ? buildWorkspaceSettingsUrl(req.auth.user.id, { forcePasswordChange: true })
    : '/login';
  const newProjectUrl = isAuthenticated ? `${buildWorkspaceRootUrl(req.auth.user.id)}/new` : '';

  const SSR_INITIAL_LAYERS_LIMIT = 80;
  const flattenedLayers = activePageId
    ? (engine.getReadonlyFlatNodeTree ? engine.getReadonlyFlatNodeTree(activePageId) : engine.flattenNodeTree(activePageId))
    : [];
  const initialLayersTotal = flattenedLayers.length;
  const initialLayersTruncated = initialLayersTotal > SSR_INITIAL_LAYERS_LIMIT;
  const initialLayers = (initialLayersTruncated
    ? flattenedLayers.slice(0, SSR_INITIAL_LAYERS_LIMIT)
    : flattenedLayers).map((entry) => ({
      id: entry.node.id,
      type: entry.node.type,
      name: entry.node.name,
      icon: getNodeIconId(entry.node.type),
      depth: entry.depth,
      hasChildren: entry.hasChildren,
      ancestors: entry.ancestors,
      visible: entry.node.visible !== false,
      locked: Boolean(entry.node.locked),
    }));

  const health = getSystemHealth('STAGE-15');
  const saveEndpoint = canEdit
    ? (access.isOwner
        ? `/api/projects/${encodeURIComponent(project.id)}/document`
        : `/api/share/frame/${encodeURIComponent(project.urlId)}/document`)
    : null;
  const assetBaseUrl = access.isOwner
    ? '/api/assets'
    : `/api/share/frame/${encodeURIComponent(project.urlId)}/assets`;
  const exportEndpoint = access.isOwner
    ? `/api/projects/${encodeURIComponent(project.id)}/export`
    : `/api/share/frame/${encodeURIComponent(project.urlId)}/export`;
  const handoffEndpoint = access.isOwner
    ? `/api/projects/${encodeURIComponent(project.id)}/handoff`
    : `/api/share/frame/${encodeURIComponent(project.urlId)}/handoff`;

  const ownerPayload = access.isOwner
    ? buildPublicSharePayload(project.id, access.share, {
        title: project.title,
        userId: project.userId,
        pageId: activePageId || '',
        nodeId: activePageId || '',
      })
    : null;

  const backToFilesUrl = isAuthenticated
    ? buildWorkspaceRootUrl(req.auth.user.id)
    : (share.shareFrameUrl || '');

  const projectMetaJson = JSON.stringify({
    id: project.id,
    urlId: project.urlId,
    ownerUuid,
    currentUserUuid,
    newProjectUrl,
    slug: project.slug,
    shareSlug: share.slug,
    shareToken: share.shareToken,
    editorUrl: access.isOwner ? ownerEditorUrl : share.editUrl,
    shareFrameUrl: share.shareFrameUrl,
    shareProtoUrl: share.shareProtoUrl,
    backToFilesUrl,
    appVersion: health.appVersion,
    title: project.title,
    status: project.status,
    revision: project.revision,
    thumbnailUrl: access.isOwner ? (project.thumbnailUrl ?? null) : null,
    thumbnailRevision: access.isOwner ? (project.thumbnailRevision ?? null) : null,
    folderId: access.isOwner ? (project.folderId ?? null) : null,
    folderName: project.folderName || 'Shared',
    product: project.product || DEFAULT_PRODUCT_ID,
    updatedAt: project.updatedAt,
    isOwner: access.isOwner,
    isSharedEditor: !access.isOwner,
    canEdit,
    isReadOnly,
    isAuthenticated,
    accessLevel: share.accessLevel,
    routeMode,
    canOfferEditSignIn,
    showPasswordPrompt,
    forcePasswordSettingsUrl,
    loginUrl: loginReturnUrl,
    ownerName: req.auth?.user?.displayName || req.auth?.user?.username || 'Owner',
    ownerUsername: req.auth?.user?.username || '',
    saveEndpoint,
    assetBaseUrl,
    exportEndpoint,
    handoffEndpoint,
    share: ownerPayload,
  }).replace(/</g, '\\u003c');

  res.setHeader('Cache-Control', 'no-store');
  res.render('pages/index', {
    title: `${project.title} — HF Frame — ${access.isOwner ? 'Design Editor' : (canEdit ? 'Shared Editor' : 'View Only')}`,
    health,
    project,
    isOwner: access.isOwner,
    isReadOnly,
    canEdit,
    isAuthenticated,
    canOfferEditSignIn,
    showPasswordPrompt,
    forcePasswordSettingsUrl,
    loginUrl: loginReturnUrl,
    shareProtoUrl: share.shareProtoUrl,
    backToFilesUrl,
    docTitle: project.title,
    docFolder: project.folderName || 'Shared',
    pages,
    activePageId,
    initialLayers,
    initialLayersTotal,
    initialLayersTruncated,
    serializedDocumentJson,
    projectMetaJson,
    toolGroups: EDITOR_TOOL_GROUPS,
    toolbarGroups: TOOLBAR_GROUPS,
    editorTools: EDITOR_TOOLS,
  });
}

function renderReadOnlySharePage(req, res, loaded, { routeMode = 'view', loginTargetUrl = '' } = {}) {
  const { project, engine, share, access, pages, activePageId, serializedDocumentJson } = loaded;
  const ownerUuid = extractUserUuid(project.userId);
  const currentUserUuid = req.auth?.user ? extractUserUuid(req.auth.user.id) : '';
  const loginTarget = loginTargetUrl || share.editUrl;
  const loginReturnUrl = `/login?next=${encodeURIComponent(loginTarget)}`;
  const canOfferEditSignIn = routeMode === 'edit' && share.accessLevel === 'edit' && !req.auth?.user;
  const showPasswordPrompt = routeMode === 'edit' && access.requiresPasswordChangeForEdit;
  const forcePasswordSettingsUrl = currentUserUuid ? `/files/${currentUserUuid}/settings?forcePasswordChange=1` : '/login';
  const protoViewUrl = share.shareProtoUrl || (ownerUuid ? `/share/${ownerUuid}/proto/${project.urlId}` : '');
  const shareFrameUrl = share.shareFrameUrl || (ownerUuid ? `/share/${ownerUuid}/frame/${project.urlId}` : '');

  const initialLayers = activePageId
    ? (engine.getReadonlyFlatNodeTree ? engine.getReadonlyFlatNodeTree(activePageId) : engine.flattenNodeTree(activePageId)).map((entry) => ({
        id: entry.node.id,
        type: entry.node.type,
        name: entry.node.name,
        icon: getNodeIconId(entry.node.type),
        depth: entry.depth,
        hasChildren: entry.hasChildren,
        ancestors: entry.ancestors,
        visible: entry.node.visible !== false,
        locked: Boolean(entry.node.locked),
      }))
    : [];

  const shareMetaJson = JSON.stringify({
    id: project.id,
    urlId: project.urlId,
    ownerUuid,
    currentUserUuid,
    slug: share.slug,
    shareToken: share.shareToken,
    title: project.title,
    revision: project.revision,
    activePageId,
    assetBaseUrl: `/api/share/frame/${encodeURIComponent(project.urlId)}/assets`,
    exportUrl: `/api/share/frame/${encodeURIComponent(project.urlId)}/export`,
    viewUrl: share.viewUrl,
    protoViewUrl,
    shareFrameUrl,
    shareProtoUrl: protoViewUrl,
    routeMode,
    accessLevel: share.accessLevel,
    canEdit: false,
    isGuest: !req.auth?.user,
    loginUrl: loginReturnUrl,
    forcePasswordSettingsUrl,
  }).replace(/</g, '\\u003c');

  res.setHeader('Cache-Control', 'no-store');
  res.render('pages/share-view', {
    title: `${project.title} — View Only — HF Frame`,
    project,
    ownerUuid,
    currentUserUuid,
    pages,
    activePageId,
    initialLayers,
    serializedDocumentJson,
    shareMetaJson,
    accessLevel: share.accessLevel,
    routeMode,
    isAuthenticated: Boolean(req.auth?.user),
    canOfferEditSignIn,
    showPasswordPrompt,
    forcePasswordSettingsUrl,
    loginUrl: loginReturnUrl,
    editUrl: share.editUrl,
    viewUrl: share.viewUrl,
    protoViewUrl,
    shareFrameUrl,
  });
}

export function renderShareViewRoute(req, res) {
  const rawOwnerUuid = String(req.params.userId || '').trim();
  const rawId = String(req.params.documentId || '').trim();
  try {
    const loaded = loadDocumentForSharedAccess({
      ownerUuid: rawOwnerUuid,
      documentIdentifier: rawId,
      authUser: req.auth?.user || null,
      routeMode: 'view',
    });

    const canonicalUrl = loaded.share.viewUrl;
    if (`/share/${rawOwnerUuid}/view/frame/${rawId}` !== canonicalUrl) {
      redirectWithoutFragment(res, canonicalUrl, 302);
      return;
    }

    renderSharedEditor(req, res, loaded, {
      routeMode: 'view',
      loginTargetUrl: loaded.share.shareFrameUrl || canonicalUrl,
    });
  } catch (err) {
    if (err?.code === 'SHARED_DOCUMENT_NOT_FOUND') {
      renderSharedNotFound(req, res);
      return;
    }
    console.error('[shareController] Failed to open shared document:', err?.message || err);
    renderErrorPage(req, res, 500, {
      heading: 'Something went wrong',
      message: 'Unable to open this shared document. Please try again later.',
    });
  }
}

export function renderShareEditRoute(req, res, next) {
  const rawOwnerUuid = String(req.params.userId || '').trim();
  const rawId = String(req.params.documentId || '').trim();
  try {
    const loaded = loadDocumentForSharedAccess({
      ownerUuid: rawOwnerUuid,
      documentIdentifier: rawId,
      authUser: req.auth?.user || null,
      routeMode: 'edit',
    });

    const canonicalUrl = loaded.share.editUrl;
    if (`/share/${rawOwnerUuid}/edit/frame/${rawId}` !== canonicalUrl) {
      redirectWithoutFragment(res, canonicalUrl, 302);
      return;
    }

    renderSharedEditor(req, res, loaded, {
      routeMode: 'edit',
      loginTargetUrl: canonicalUrl,
    });
  } catch (err) {
    if (err?.code === 'SHARED_DOCUMENT_NOT_FOUND') {
      renderSharedNotFound(req, res);
      return;
    }
    next(err);
  }
}

export function renderSharedProtoRoute(req, res) {
  return renderProtoPlayerForBase(req, res);
}

export function renderSharedFrameRoute(req, res, next) {
  const rawOwnerUuid = String(req.params.userId || '').trim();
  const rawId = String(req.params.documentId || '').trim();
  try {
    const loaded = loadDocumentForSharedAccess({
      ownerUuid: rawOwnerUuid,
      documentIdentifier: rawId,
      authUser: req.auth?.user || null,
      routeMode: 'edit',
    });

    const canonicalUrl = loaded.share.shareFrameUrl;
    if (`/share/${rawOwnerUuid}/frame/${rawId}` !== canonicalUrl) {
      const search = extractPreservedSearch(req.originalUrl);
      redirectWithoutFragment(res, `${canonicalUrl}${search}`, 302);
      return;
    }

    renderSharedEditor(req, res, loaded, {
      routeMode: 'edit',
      loginTargetUrl: canonicalUrl,
    });
  } catch (err) {
    if (err?.code === 'SHARED_DOCUMENT_NOT_FOUND') {
      renderSharedNotFound(req, res);
      return;
    }
    next(err);
  }
}

function renderProtoPlayerForBase(req, res) {
  const rawOwnerUuid = String(req.params.userId || '').trim();
  const rawId = String(req.params.documentId || '').trim();
  try {
    const loaded = loadDocumentForSharedAccess({
      ownerUuid: rawOwnerUuid,
      documentIdentifier: rawId,
      authUser: req.auth?.user || null,
      routeMode: 'view',
    });

    const { project, share, access, pages, activePageId, serializedDocumentJson } = loaded;
    const ownerUuid = project.ownerUuid || extractUserUuid(project.userId);
    const canonicalBase = share.shareProtoUrl;
    if (`/share/${rawOwnerUuid}/proto/${rawId}` !== canonicalBase) {
      const search = extractPreservedSearch(req.originalUrl);
      redirectWithoutFragment(res, `${canonicalBase}${search}`, 302);
      return;
    }

    const designUrl = share.shareFrameUrl;
    const loginReturnUrl = `/login?next=${encodeURIComponent(designUrl)}`;
    const canOfferEditSignIn = share.accessLevel === 'edit' && !req.auth?.user;
    const canOpenEditor = Boolean(
      access.isOwner
      || (req.auth?.user && share.accessLevel === 'edit' && !req.auth.user.mustChangePassword),
    );
    const ownerEditorUrl = ownerUuid ? `/files/${ownerUuid}/frame/${project.urlId}` : designUrl;

    const protoMetaJson = JSON.stringify({
      id: project.id,
      urlId: project.urlId,
      ownerUuid,
      slug: share.slug,
      shareToken: share.shareToken,
      title: project.title,
      activePageId,
      assetBaseUrl: access.isOwner
        ? '/api/assets'
        : `/api/share/frame/${encodeURIComponent(project.urlId)}/assets`,
      designUrl,
      protoBasePath: canonicalBase,
      editorUrl: access.isOwner ? ownerEditorUrl : designUrl,
      isOwner: access.isOwner,
      canEdit: canOpenEditor,
      accessLevel: share.accessLevel,
      isGuest: !req.auth?.user,
      loginUrl: loginReturnUrl,
    }).replace(/</g, '\\u003c');

    res.setHeader('Cache-Control', 'no-store');
    res.render('pages/prototype-player', {
      title: `${project.title} — Prototype — HF Frame`,
      project,
      pages,
      activePageId,
      serializedDocumentJson,
      protoMetaJson,
      designUrl,
      canOpenEditor,
      editorUrl: access.isOwner ? ownerEditorUrl : designUrl,
      canOfferEditSignIn,
      loginUrl: loginReturnUrl,
    });
  } catch (err) {
    if (err?.code === 'SHARED_DOCUMENT_NOT_FOUND') {
      renderSharedNotFound(req, res);
      return;
    }
    console.error('[shareController] Failed to open prototype player:', err?.message || err);
    renderErrorPage(req, res, 500, {
      heading: 'Something went wrong',
      message: 'Unable to open this prototype player. Please try again later.',
    });
  }
}
