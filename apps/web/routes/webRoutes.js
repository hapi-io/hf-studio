import { Router } from 'express';
import {
  handleActivateSuperAdmin,
  handleAdminCreateUser,
  handleAdminDeleteUser,
  handleAdminResetPassword,
  handleAdminUpdateUser,
  handleDeactivateSuperAdmin,
  handleDemoteSuperAdmin,
  handlePromoteSuperAdmin,
  renderAdminCreateUser,
  renderAdminDashboard,
  renderAdminSuperAdmins,
  renderAdminUserDetail,
  renderAdminUsersList,
} from '../../server/src/controllers/adminController.js';
import {
  handleLoginSubmit,
  handleLogout,
  handleLogoutMethodNotAllowed,
  handleSettingsPasswordChange,
  handleSetupSubmit,
  renderLandingPage,
  renderLoginPage,
  renderSetupPage,
} from '../../server/src/controllers/authController.js';
import {
  handleAdminApproveRegistration,
  handleAdminRejectRegistration,
  handleRegisterSubmit,
  renderAdminRegistrationRequestDetail,
  renderAdminRegistrationRequests,
  renderRegisterPage,
} from '../../server/src/controllers/registrationController.js';
import {
  handleAdminDeleteMessage,
  handleAdminMessageStatus,
  handleContactSubmit,
  renderAdminMessageDetail,
  renderAdminMessages,
  renderContactPage,
} from '../../server/src/controllers/contactController.js';
import {
  handleAdminGenerateRecoveryLink,
  handleForgotPasswordSubmit,
  handleResetPasswordSubmit,
  renderAdminPasswordRecoveryDetail,
  renderAdminPasswordRecoveryRequests,
  renderForgotPasswordPage,
  renderResetPasswordPage,
} from '../../server/src/controllers/passwordRecoveryController.js';
import {
  renderShareEditRoute,
  renderShareViewRoute,
  renderSharedFrameRoute,
  renderSharedProtoRoute,
} from '../../server/src/controllers/shareController.js';
import {
  renderDocsArticle,
  renderDocsHome,
} from '../../server/src/controllers/docsController.js';
import {
  buildPublicSharePayload,
  buildShareToken,
  formatSlugSegment,
} from '../../server/src/services/shareService.js';
import {
  WORKSPACE_LAYOUT_COOKIE,
  normalizeWorkspaceLayout,
  redirectWithoutFragment,
  requireAdmin,
  requireAuth,
  requirePasswordChanged,
  requireSuperAdmin,
  requireWorkspaceUserScope,
  sanitizeNextUrl,
  sanitizeWorkspaceReturnUrl,
} from '../../server/src/middleware/auth.js';
import { createRateLimiter } from '../../server/src/middleware/rateLimit.js';
import {
  createFormTimingToken,
  normalizeEmail,
  normalizeUsername,
} from '../../server/src/security/crypto.js';
import {
  DEFAULT_WORKSPACE_SORT,
  WORKSPACE_SORT_OPTIONS,
  buildHierarchicalFolders,
  createFolder,
  createProject,
  duplicateFolder,
  duplicateProject,
  emptyUserTrash,
  formatFolderUrl,
  formatTrashFolderUrl,
  formatProjectUrl,
  formatProjectUrlId,
  formatRelativeActivity,
  formatRelativeTime,
  computeProductCountsFromProjects,
  computeUserProductCounts as queryUserProductCounts,
  getFolderBreadcrumbs,
  getFolderById,
  getFolderByUuid,
  getProjectByCanonicalUuid,
  getProjectForEditor,
  getTrashCounts,
  getWorkspaceSortMeta,
  isValidUuid,
  listTrashOverview,
  listUserFolders,
  listUserProjects,
  moveFolder,
  moveProject,
  searchWorkspace,
  normalizeWorkspaceSort,
  permanentlyDeleteFolder,
  permanentlyDeleteProject,
  renameFolder,
  renameProject,
  resolveProjectActiveIn,
  restoreFolder,
  restoreProject,
  sortFoldersForWorkspace,
  trashFolder,
  trashProject,
} from '../../server/src/services/projectService.js';
import { getSystemHealth } from '../../server/src/services/workspaceService.js';
import {
  NODE_TYPES,
  createDocumentEngine,
  createInitialDocument,
} from '../../../packages/document-engine/src/index.js';
import {
  DEFAULT_PRODUCT_ID,
  EDITOR_TOOL_GROUPS,
  EDITOR_TOOLS,
  HF_STUDIO_BRAND,
  STUDIO_PRODUCTS,
  TOOLBAR_GROUPS,
  buildUserScopedProducts,
  buildWorkspaceRecentUrl,
  buildWorkspaceRootUrl,
  buildWorkspaceTrashUrl,
  extractUserUuid,
  getProductById,
  parseExplicitProductId,
} from '../../../packages/shared/src/index.js';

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

export function getNodeIconId(type) {
  return NODE_ICON_MAP[type] || 'ico-rect';
}

const loginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  keyFn: (req) => `login:${req.ip || 'unknown'}`,
});

const loginIdentifierRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 18,
  skipFn: (req) => !String(req.body?.identifier || '').trim(),
  keyFn: (req) => `login-id:${String(req.body?.identifier || '').trim().toLowerCase().slice(0, 120)}`,
});

const setupRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyFn: (req) => `setup:${req.ip || 'unknown'}`,
});

function wantsInlineFeedbackJson(req) {
  return (
    req.get('x-hf-inline-feedback') === '1'
    || String(req.get('accept') || '').includes('application/json')
  );
}

function renderRegisterRateLimited(req, res, { errorMessage }) {
  const nextFormToken = createFormTimingToken('register');
  if (wantsInlineFeedbackJson(req)) {
    res.status(429).json({
      ok: false,
      statusText: 'Too many attempts',
      message: errorMessage,
      formToken: nextFormToken,
    });
    return;
  }
  res.status(429).render('pages/register', {
    title: 'Create Account — HF Studio',
    error: errorMessage,
    success: null,
    buttonStatus: 'Too many attempts',
    buttonState: 'error',
    formToken: nextFormToken,
    formValues: {
      username: typeof req.body?.username === 'string' ? req.body.username.slice(0, 64) : '',
      email: typeof req.body?.email === 'string' ? req.body.email.slice(0, 254) : '',
      displayName: typeof req.body?.displayName === 'string' ? req.body.displayName.slice(0, 80) : '',
    },
  });
}

const registerIpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyFn: (req) => `register-ip:${req.ip || 'unknown'}`,
  errorMessage: 'Too many registration attempts from your connection. Please wait a few minutes and try again.',
  onLimit: renderRegisterRateLimited,
});

const registerIdentifierRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 6,
  skipFn: (req) => !normalizeUsername(req.body?.username || '') && !normalizeEmail(req.body?.email || ''),
  keyFn: (req) => {
    const u = normalizeUsername(req.body?.username || '');
    const e = normalizeEmail(req.body?.email || '');
    return `register-id:${u}:${e}`.slice(0, 180);
  },
  errorMessage: 'Too many registration attempts for these credentials. Please wait a few minutes and try again.',
  onLimit: renderRegisterRateLimited,
});

function renderContactRateLimited(req, res, { errorMessage }) {
  const nextFormToken = createFormTimingToken('contact');
  if (wantsInlineFeedbackJson(req)) {
    res.status(429).json({
      ok: false,
      statusText: 'Too many attempts',
      message: errorMessage,
      formToken: nextFormToken,
    });
    return;
  }
  res.status(429).render('pages/contact', {
    title: 'Contact — HF Studio',
    error: errorMessage,
    success: null,
    buttonStatus: 'Too many attempts',
    buttonState: 'error',
    formToken: nextFormToken,
    formValues: {
      name: typeof req.body?.name === 'string' ? req.body.name.slice(0, 100) : '',
      email: typeof req.body?.email === 'string' ? req.body.email.slice(0, 254) : '',
      subject: typeof req.body?.subject === 'string' ? req.body.subject.slice(0, 160) : '',
      message: typeof req.body?.message === 'string' ? req.body.message.slice(0, 4000) : '',
    },
  });
}

const contactIpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 8,
  keyFn: (req) => `contact-ip:${req.ip || 'unknown'}`,
  errorMessage: 'Too many messages sent from your connection. Please wait a few minutes before sending another message.',
  onLimit: renderContactRateLimited,
});

const contactEmailRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  skipFn: (req) => !normalizeEmail(req.body?.email || ''),
  keyFn: (req) => `contact-email:${normalizeEmail(req.body?.email || '').slice(0, 160)}`,
  errorMessage: 'Too many messages sent using this email address. Please wait a few minutes and try again.',
  onLimit: renderContactRateLimited,
});

function renderForgotPasswordRateLimited(req, res, { errorMessage }) {
  const nextFormToken = createFormTimingToken('forgot-password');
  if (wantsInlineFeedbackJson(req)) {
    res.status(429).json({
      ok: false,
      statusText: 'Too many attempts',
      message: errorMessage,
      formToken: nextFormToken,
    });
    return;
  }
  res.status(429).render('pages/forgot-password', {
    title: 'Forgot Password — HF Studio',
    formToken: nextFormToken,
    email: typeof req.body?.email === 'string' ? req.body.email.slice(0, 254) : '',
    buttonStatus: 'Too many attempts',
    buttonState: 'error',
  });
}

const forgotPasswordIpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyFn: (req) => `forgot-ip:${req.ip || 'unknown'}`,
  errorMessage: 'Too many password recovery attempts. Please wait a few minutes and try again.',
  onLimit: renderForgotPasswordRateLimited,
});

const forgotPasswordEmailRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  skipFn: (req) => !normalizeEmail(req.body?.email || ''),
  keyFn: (req) => `forgot-email:${normalizeEmail(req.body?.email || '').slice(0, 160)}`,
  errorMessage: 'Too many password recovery attempts for this email. Please wait a few minutes and try again.',
  onLimit: renderForgotPasswordRateLimited,
});

const resetPasswordIpRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
  keyFn: (req) => `reset-ip:${req.ip || 'unknown'}`,
  errorMessage: 'Too many password reset attempts. Please wait a few minutes and try again.',
  onLimit: (req, res, { errorMessage }) => {
    if (wantsInlineFeedbackJson(req)) {
      res.status(429).json({
        ok: false,
        statusText: 'Too many attempts',
        message: errorMessage,
      });
      return;
    }
    res.status(429).render('pages/reset-password', {
      title: 'Reset Password — HF Studio',
      tokenValid: false,
      invalidReason: errorMessage,
      token: '',
      boundEmail: '',
      formToken: '',
      buttonStatus: 'Too many attempts',
      buttonState: 'error',
    });
  },
});

const superAdminActionRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 60,
  keyFn: (req) => `super-admin-web:${req.auth?.user?.id || req.ip || 'unknown'}`,
  onLimit: (_req, res, { errorMessage }) => {
    res.status(429).render('pages/forbidden', {
      title: 'Rate Limit Reached — HF Studio',
      statusCode: 429,
      kicker: 'HF STUDIO · RATE LIMIT',
      ogSiteName: 'HF Studio',
      brandImage: '/assets/hf-studio-logo.png',
      metaDescription: 'Too many administrative actions.',
      heading: 'Too many requests',
      message: errorMessage,
      backUrl: '/admin',
      backLabel: 'Back to Admin Console',
    });
  },
});

function buildProductCountsMap(rawCounts = {}, total = null) {
  const counts = { all: 0 };
  for (const prod of STUDIO_PRODUCTS) {
    counts[prod.id] = 0;
  }
  let sum = 0;
  for (const [pid, n] of Object.entries(rawCounts)) {
    const val = Number(n || 0);
    counts[pid] = val;
    sum += val;
  }
  counts.all = typeof total === 'number' ? total : sum;
  return counts;
}

function computeUserProductCounts(userId) {
  return buildProductCountsMap(queryUserProductCounts(userId));
}

function buildFilesViewModel(req, {
  view = 'all',
  activeFolder = null,
  breadcrumbs = [],
  notice = null,
  error = null,
  product = null,
  isProductRoute = false,
} = {}) {
  const userId = req.auth.user.id;
  const search = typeof req.query.q === 'string' ? req.query.q : '';
  const rawSort = typeof req.query.sort === 'string' ? req.query.sort.trim() : '';
  const rawOrder = typeof req.query.order === 'string' ? req.query.order.trim() : '';
  const activeProductId = product ? parseExplicitProductId(product) : null;
  const userProducts = buildUserScopedProducts(userId);
  const activeProductMeta = activeProductId
    ? (userProducts.find((prod) => prod.id === activeProductId) || getProductById(activeProductId))
    : null;
  const isComingSoonProduct = Boolean(activeProductMeta && !activeProductMeta.isAvailable);
  const isComingSoonRoute = Boolean(isProductRoute && isComingSoonProduct);
  const sort = view === 'recent'
    ? 'recent'
    : view === 'trash'
      ? 'trashed'
      : normalizeWorkspaceSort(rawSort || DEFAULT_WORKSPACE_SORT, rawOrder);
  const activeSortMeta = (view === 'all' || view === 'folder') && !isComingSoonRoute
    ? getWorkspaceSortMeta(sort)
    : null;
  const order = view === 'recent' || view === 'trash' ? 'desc' : '';
  const explicitLayout = normalizeWorkspaceLayout(req.query.layout);
  const savedDisplayMode = normalizeWorkspaceLayout(req.cookies?.[WORKSPACE_LAYOUT_COOKIE]);
  const displayMode = explicitLayout || savedDisplayMode || 'grid';

  const allFoldersWithTrash = listUserFolders(userId, { includeTrashed: true });
  const folders = allFoldersWithTrash.filter((f) => !f.isTrashed);
  const hierarchyFolders = buildHierarchicalFolders(folders);
  const now = Date.now();
  const formatProject = (p) => ({
    ...p,
    createdLabel: formatRelativeTime(p.createdAt, now),
    updatedLabel: formatRelativeTime(p.updatedAt, now),
    openedLabel: formatRelativeTime(p.lastOpenedAt || p.updatedAt, now),
    trashedLabel: formatRelativeTime(p.trashedAt || p.updatedAt, now),
    activityLabel: formatRelativeActivity({
      updatedAt: p.updatedAt,
      lastOpenedAt: p.lastOpenedAt,
    }, now),
    activeInLabel: resolveProjectActiveIn({
      activePageName: p.activePageName,
    }),
  });

  let trashFolders = [];
  let explorerFolders = [];
  let projects;
  let productCounts;
  let trashedCount;
  let totalTrashedProjectsCount;

  if (view === 'trash') {
    const overview = listTrashOverview(userId, {
      folderId: activeFolder?.id || null,
      allFolders: allFoldersWithTrash,
    });
    const q = search.trim();
    if (q) {
      const scoped = searchWorkspace({
        userId,
        view: 'trash',
        folderId: activeFolder?.id || null,
        search: q,
      });
      trashFolders = scoped.folders.map((f) => ({
        ...f,
        createdLabel: formatRelativeTime(f.createdAt || f.updatedAt, now),
        updatedLabel: formatRelativeTime(f.updatedAt || f.trashedAt || f.createdAt, now),
        trashedLabel: formatRelativeTime(f.trashedAt || f.updatedAt, now),
      }));
      explorerFolders = trashFolders;
      projects = scoped.projects.map(formatProject);
    } else {
      trashFolders = overview.folders.map((f) => ({
        ...f,
        createdLabel: formatRelativeTime(f.createdAt || f.updatedAt, now),
        updatedLabel: formatRelativeTime(f.updatedAt || f.trashedAt || f.createdAt, now),
        trashedLabel: formatRelativeTime(f.trashedAt || f.updatedAt, now),
      }));
      explorerFolders = trashFolders;
      projects = overview.projects.map(formatProject);
    }
    productCounts = computeUserProductCounts(userId);
    trashedCount = overview.trashedCount;
    totalTrashedProjectsCount = overview.totalTrashedProjectsCount;
  } else if (isComingSoonRoute) {
    explorerFolders = [];
    projects = [];
    productCounts = computeUserProductCounts(userId);
    const trashCounts = getTrashCounts(userId, { allFolders: allFoldersWithTrash });
    trashedCount = trashCounts.trashedCount;
    totalTrashedProjectsCount = trashCounts.totalTrashedProjectsCount;
  } else {
    const q = search.trim();
    if (q && view === 'folder' && activeFolder?.id) {
      const scoped = searchWorkspace({
        userId,
        view: 'folder',
        folderId: activeFolder.id,
        search: q,
        product: activeProductId,
        sort,
        order,
      });
      explorerFolders = sortFoldersForWorkspace(scoped.folders, sort, order).map((f) => ({
        ...f,
        createdLabel: formatRelativeTime(f.createdAt || f.updatedAt, now),
        updatedLabel: formatRelativeTime(f.updatedAt || f.createdAt, now),
      }));
      projects = scoped.projects.map(formatProject);
    } else {
      if ((view === 'all' || view === 'folder') && !isComingSoonProduct) {
        const parentId = activeFolder?.id || null;
        const scopedFolders = q
          ? folders
          : folders.filter((f) => (f.parentId || null) === parentId);
        const qLower = q.toLowerCase();
        const filteredFolders = q
          ? scopedFolders.filter((f) => f.name.toLowerCase().includes(qLower))
          : scopedFolders;
        explorerFolders = sortFoldersForWorkspace(filteredFolders, sort, order).map((f) => ({
          ...f,
          createdLabel: formatRelativeTime(f.createdAt || f.updatedAt, now),
          updatedLabel: formatRelativeTime(f.updatedAt || f.createdAt, now),
        }));
      }
      projects = listUserProjects({
        userId,
        view,
        folderId: activeFolder?.id || null,
        search,
        product: activeProductId,
        sort,
        order,
      }).map(formatProject);
    }
    // Reuse already-fetched project list when viewing unfiltered active workspace
    const isUnfilteredAll = view === 'all' && !activeFolder && !q && !activeProductId;
    productCounts = isUnfilteredAll
      ? buildProductCountsMap(computeProductCountsFromProjects(projects), projects.length)
      : computeUserProductCounts(userId);
    const trashCounts = getTrashCounts(userId, { allFolders: allFoldersWithTrash });
    trashedCount = trashCounts.trashedCount;
    totalTrashedProjectsCount = trashCounts.totalTrashedProjectsCount;
  }

  return {
    view,
    activeFolder,
    breadcrumbs,
    folders,
    hierarchyFolders,
    trashFolders,
    explorerFolders,
    projects,
    trashedCount,
    totalTrashedProjectsCount,
    sortOptions: WORKSPACE_SORT_OPTIONS,
    activeSortMeta,
    filters: { search, sort, order, displayMode, savedDisplayMode, product: activeProductId || '' },
    studioBrand: HF_STUDIO_BRAND,
    studioProducts: buildUserScopedProducts(userId),
    productCounts,
    activeProductId: activeProductId || '',
    activeProductMeta,
    isProductRoute: Boolean(isProductRoute),
    isComingSoonProduct,
    isComingSoonRoute,
    notice: notice || (typeof req.query.notice === 'string' ? req.query.notice : null),
    error,
  };
}

const INTERNAL_ERROR_LEAK_RE = /(sqlite|sqlstate|constraint failed|syntax error|enoent|eacces|eperm|ebusy|eexist|stack\b|at\s+\S+\s*\(|(?:\/[a-z0-9._-]+){2,}|[a-z]:\\)/i;

function resolveSafeHttpStatus(err, fallbackStatus = 500) {
  const raw = Number(err?.status ?? err?.statusCode);
  if (Number.isInteger(raw) && raw >= 400 && raw <= 599) {
    return raw;
  }
  return fallbackStatus;
}

function toSafeWorkspaceError(err, fallbackMessage = 'Unable to complete this workspace action. Please try again.') {
  const status = resolveSafeHttpStatus(err, 500);
  if (status >= 500) {
    console.error('[HF Studio SSR Workspace Error]', err?.code || err?.name || 'Error', status);
    return { status, message: fallbackMessage };
  }
  const rawMessage = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!rawMessage || rawMessage.length > 220 || INTERNAL_ERROR_LEAK_RE.test(rawMessage)) {
    return { status, message: fallbackMessage };
  }
  return { status, message: rawMessage };
}

function buildUrlWithParams(rawUrl, { notice = '', stripParams = [], fallbackUrl = '/' } = {}) {
  const safe = sanitizeNextUrl(rawUrl, fallbackUrl);
  let parsed;
  try {
    parsed = new URL(safe, 'http://hf-studio.internal');
  } catch {
    return fallbackUrl;
  }
  for (const key of stripParams) {
    parsed.searchParams.delete(key);
  }
  if (notice) {
    parsed.searchParams.set('notice', notice);
  }
  return `${parsed.pathname}${parsed.search}`;
}

function extractFolderContextFromUrl(userId, rawUrl, fallbackView = 'all') {
  const rootUrl = buildWorkspaceRootUrl(userId);
  const recentUrl = buildWorkspaceRecentUrl(userId);
  const trashUrl = buildWorkspaceTrashUrl(userId);
  const userUuid = extractUserUuid(userId);
  const fallbackTarget = fallbackView === 'trash' ? trashUrl : rootUrl;
  const safeUrl = sanitizeWorkspaceReturnUrl(rawUrl, fallbackTarget, userId);
  let parsed;
  try {
    parsed = new URL(safeUrl, 'http://hf-studio.internal');
  } catch {
    return { view: fallbackView, activeFolder: null, breadcrumbs: [], retryUrl: fallbackTarget, query: {} };
  }

  const pathname = parsed.pathname;
  const query = {
    q: parsed.searchParams.get('q') || '',
    sort: parsed.searchParams.get('sort') || '',
    order: parsed.searchParams.get('order') || '',
    layout: parsed.searchParams.get('layout') || '',
    product: parseExplicitProductId(parsed.searchParams.get('product') || '') || '',
  };

  if (!userUuid) {
    return { view: fallbackView === 'trash' ? 'trash' : 'all', activeFolder: null, breadcrumbs: [], retryUrl: fallbackTarget, query };
  }
  const escapedUuid = userUuid.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');

  if (pathname === `/files/${userUuid}/frame` || pathname === `/files/${userUuid}/frame/`) {
    return { view: 'all', activeFolder: null, breadcrumbs: [], retryUrl: `${pathname}${parsed.search}`, query: { ...query, product: 'frame' }, isProductRoute: true };
  }

  const comingSoonMatch = new RegExp(`^/files/${escapedUuid}/(cut|deck|sketch|doc)/?$`, 'i').exec(pathname);
  if (comingSoonMatch) {
    return { view: 'all', activeFolder: null, breadcrumbs: [], retryUrl: `${pathname}${parsed.search}`, query: { ...query, product: comingSoonMatch[1].toLowerCase() }, isProductRoute: true };
  }

  if (pathname === recentUrl) {
    return { view: 'recent', activeFolder: null, breadcrumbs: [], retryUrl: `${pathname}${parsed.search}`, query };
  }

  if (pathname === trashUrl) {
    return { view: 'trash', activeFolder: null, breadcrumbs: [], retryUrl: `${pathname}${parsed.search}`, query };
  }

  const trashFolderUuidMatch = new RegExp(`^/files/${escapedUuid}/trash/folder/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i').exec(pathname);
  if (trashFolderUuidMatch) {
    const folder = getFolderByUuid(userId, trashFolderUuidMatch[1]);
    if (folder && folder.isTrashed) {
      return {
        view: 'trash',
        activeFolder: folder,
        breadcrumbs: getFolderBreadcrumbs(userId, folder.id, { includeTrashed: true }),
        retryUrl: `${formatTrashFolderUrl(folder.id, { userId })}${parsed.search}`,
        query,
      };
    }
    return { view: 'trash', activeFolder: null, breadcrumbs: [], retryUrl: trashUrl, query };
  }

  const activeFolderMatch = new RegExp(`^/files/${escapedUuid}/folder/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i').exec(pathname);
  if (activeFolderMatch) {
    const folder = getFolderByUuid(userId, activeFolderMatch[1]);
    if (folder && !folder.isTrashed) {
      return {
        view: 'folder',
        activeFolder: folder,
        breadcrumbs: getFolderBreadcrumbs(userId, folder.id),
        retryUrl: `${formatFolderUrl(folder.id, { userId })}${parsed.search}`,
        query,
      };
    }
  }

  return { view: fallbackView === 'trash' ? 'trash' : 'all', activeFolder: null, breadcrumbs: [], retryUrl: fallbackTarget, query };
}

function getWorkspacePageMeta(view, activeFolder, activeProductMeta = null) {
  if (activeProductMeta && !activeProductMeta.isAvailable) {
    return {
      title: `${activeProductMeta.name} — Coming Soon — HF Studio`,
      heading: activeProductMeta.name,
      subtitle: `${activeProductMeta.category} — Coming soon to HF Studio.`,
    };
  }
  if (activeProductMeta && activeProductMeta.id === 'frame') {
    return {
      title: 'HF Frame — HF Studio',
      heading: 'HF Frame',
      subtitle: 'Design editor projects and canvas files.',
    };
  }
  if (view === 'recent') {
    return {
      title: 'Recent — HF Studio',
      heading: 'Recent',
      subtitle: 'Projects you opened most recently across HF Studio.',
    };
  }
  if (view === 'trash' && activeFolder) {
    return {
      title: `${activeFolder.name} (Trash) — HF Studio`,
      heading: activeFolder.name,
      subtitle: 'Trashed folder contents — restore or delete permanently.',
    };
  }
  if (view === 'trash') {
    return {
      title: 'Trash — HF Studio',
      heading: 'Trash',
      subtitle: 'Restore deleted folders and projects or remove them permanently.',
    };
  }
  if (view === 'folder' && activeFolder) {
    return {
      title: `${activeFolder.name} — HF Studio`,
      heading: activeFolder.name,
      subtitle: 'Folder workspace',
    };
  }
  return {
    title: 'All Projects — HF Studio',
    heading: 'All Projects',
    subtitle: 'Your self-hosted HF Studio workspace across products and folders.',
  };
}

function renderWorkspaceError(req, res, err, {
  fallbackView = 'all',
  fallbackMessage = 'Unable to complete this workspace action. Please try again.',
  returnTo = '',
  forcedView = null,
  forcedActiveFolder = null,
  forcedBreadcrumbs = null,
  forcedProduct = null,
  forcedIsProductRoute = null,
} = {}) {
  const { status, message } = toSafeWorkspaceError(err, fallbackMessage);
  const userId = req.auth?.user?.id;
  const fallbackRoot = userId ? buildWorkspaceRootUrl(userId) : '/';
  const fallbackTrash = userId ? buildWorkspaceTrashUrl(userId) : '/';
  const defaultTarget = fallbackView === 'trash' ? fallbackTrash : fallbackRoot;
  const targetUrl = returnTo || req.body?.returnTo || req.originalUrl || defaultTarget;

  let view = forcedView || fallbackView;
  let activeFolder = forcedActiveFolder;
  let breadcrumbs = Array.isArray(forcedBreadcrumbs) ? forcedBreadcrumbs : [];
  let retryUrl = sanitizeWorkspaceReturnUrl(targetUrl, defaultTarget, userId);
  let queryOverrides = {};
  let detectedIsProductRoute = false;

  if (!forcedView && userId) {
    try {
      const ctx = extractFolderContextFromUrl(userId, targetUrl, fallbackView);
      view = ctx.view;
      activeFolder = ctx.activeFolder;
      breadcrumbs = ctx.breadcrumbs;
      retryUrl = ctx.retryUrl;
      queryOverrides = ctx.query || {};
      detectedIsProductRoute = Boolean(ctx.isProductRoute);
    } catch {
      view = fallbackView === 'trash' ? 'trash' : 'all';
      activeFolder = null;
      breadcrumbs = [];
      detectedIsProductRoute = false;
    }
  }

  const activeProductId = parseExplicitProductId(forcedProduct || queryOverrides.product || req.query?.product || '') || '';
  const scopedProducts = userId ? buildUserScopedProducts(userId) : STUDIO_PRODUCTS;
  const activeProductMeta = activeProductId
    ? (scopedProducts.find((prod) => prod.id === activeProductId) || getProductById(activeProductId))
    : null;
  const isProductRoute = forcedIsProductRoute === null ? detectedIsProductRoute : Boolean(forcedIsProductRoute);
  const effectiveReq = {
    auth: req.auth,
    cookies: req.cookies,
    query: {
      ...req.query,
      ...(queryOverrides.q && !req.query?.q ? { q: queryOverrides.q } : {}),
      ...(queryOverrides.sort && !req.query?.sort ? { sort: queryOverrides.sort } : {}),
      ...(queryOverrides.order && !req.query?.order ? { order: queryOverrides.order } : {}),
      ...(queryOverrides.layout && !req.query?.layout ? { layout: queryOverrides.layout } : {}),
      ...(activeProductId ? { product: activeProductId } : {}),
    },
  };

  let model;
  try {
    model = buildFilesViewModel(effectiveReq, {
      view,
      activeFolder,
      breadcrumbs,
      product: activeProductId || null,
      isProductRoute,
      error: message,
    });
  } catch (renderErr) {
    console.error('[HF Studio SSR Workspace Fallback]', renderErr?.code || renderErr?.name || 'Error');
    const safeLayout = normalizeWorkspaceLayout(effectiveReq.query?.layout)
      || normalizeWorkspaceLayout(req.cookies?.[WORKSPACE_LAYOUT_COOKIE])
      || 'grid';
    const emptyCounts = { all: 0 };
    for (const prod of STUDIO_PRODUCTS) {
      emptyCounts[prod.id] = 0;
    }
    model = {
      view: fallbackView === 'trash' ? 'trash' : 'all',
      activeFolder: null,
      breadcrumbs: [],
      folders: [],
      hierarchyFolders: [],
      trashFolders: [],
      explorerFolders: [],
      projects: [],
      trashedCount: 0,
      totalTrashedProjectsCount: 0,
      sortOptions: WORKSPACE_SORT_OPTIONS,
      activeSortMeta: null,
      filters: {
        search: '',
        sort: DEFAULT_WORKSPACE_SORT,
        order: '',
        displayMode: safeLayout,
        savedDisplayMode: safeLayout,
        product: activeProductId,
      },
      studioBrand: HF_STUDIO_BRAND,
      studioProducts: userId ? buildUserScopedProducts(userId) : STUDIO_PRODUCTS,
      productCounts: emptyCounts,
      activeProductId,
      activeProductMeta,
      isProductRoute,
      isComingSoonProduct: Boolean(activeProductMeta && !activeProductMeta.isAvailable),
      isComingSoonRoute: Boolean(isProductRoute && activeProductMeta && !activeProductMeta.isAvailable),
      notice: null,
      error: message,
    };
  }

  const meta = getWorkspacePageMeta(model.view, model.activeFolder, model.activeProductMeta);
  const viewTemplate = model.isProductRoute && model.activeProductId === 'frame'
    ? 'pages/products/frame'
    : 'pages/files';
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).render(viewTemplate, {
    ...meta,
    ...model,
    ogSiteName: 'HF Studio',
    brandImage: '/assets/hf-studio-logo.png',
    faviconUrl: '/assets/hf-studio-logo.png?v=23.3.0',
    errorRetryUrl: retryUrl,
  });
}

function isFolderOrDescendantInReturnUrl(userId, targetFolderId, returnToUrl) {
  const userUuid = extractUserUuid(userId);
  const safeUrl = sanitizeWorkspaceReturnUrl(returnToUrl, '', userId);
  if (!safeUrl || !targetFolderId || !userUuid) return false;
  let parsed;
  try {
    parsed = new URL(safeUrl, 'http://hf-studio.internal');
  } catch {
    return false;
  }

  const escapedUuid = userUuid.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
  const activeMatch = new RegExp(`^/files/${escapedUuid}/folder/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i').exec(parsed.pathname);
  const trashFolderMatch = new RegExp(`^/files/${escapedUuid}/trash/folder/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$`, 'i').exec(parsed.pathname);

  let viewingFolderId = '';
  if (activeMatch) {
    viewingFolderId = `fld_${activeMatch[1].toLowerCase()}`;
  } else if (trashFolderMatch) {
    viewingFolderId = `fld_${trashFolderMatch[1].toLowerCase()}`;
  }

  if (!viewingFolderId) return false;
  if (viewingFolderId === targetFolderId) return true;

  const includeTrashed = Boolean(trashFolderMatch);
  const chain = getFolderBreadcrumbs(userId, viewingFolderId, { includeTrashed });
  return chain.some((crumb) => crumb.id === targetFolderId);
}

function sanitizePreservedSearch(rawOriginalUrl, userId = '') {
  const qIndex = String(rawOriginalUrl || '').indexOf('?');
  if (qIndex < 0) return '';
  try {
    const incoming = new URLSearchParams(rawOriginalUrl.slice(qIndex + 1));
    const safe = new URLSearchParams();
    const allowedSimpleKeys = new Set(['q', 'sort', 'order', 'layout', 'product']);
    for (const [key, val] of incoming.entries()) {
      if (allowedSimpleKeys.has(key)) {
        if (typeof val === 'string' && val.trim() !== '') {
          safe.set(key, val);
        }
      } else if (key === 'm' && typeof val === 'string') {
        const normalizedMode = val.trim().toLowerCase();
        if (normalizedMode === 'dev' || normalizedMode === 'design') {
          safe.set('m', normalizedMode);
        }
      } else if (key === 'from' && val) {
        const validFrom = sanitizeWorkspaceReturnUrl(val, '', userId);
        if (validFrom) safe.set('from', validFrom);
      }
    }
    const qs = safe.toString();
    return qs ? `?${qs}` : '';
  } catch {
    return '';
  }
}

function renderSettingsPage(req, res, { status = 200, error = null, success = null } = {}) {
  const userId = req.auth.user.id;
  const allFoldersWithTrash = listUserFolders(userId, { includeTrashed: true });
  const folders = allFoldersWithTrash.filter((f) => !f.isTrashed);
  const allProjects = listUserProjects({ userId, view: 'all' });
  const trashCounts = getTrashCounts(userId, { allFolders: allFoldersWithTrash });
  const productCounts = buildProductCountsMap(computeProductCountsFromProjects(allProjects), allProjects.length);

  res.status(status).render('pages/settings', {
    title: 'Account Settings — HF Studio',
    ogSiteName: 'HF Studio',
    brandImage: '/assets/hf-studio-logo.png',
    faviconUrl: '/assets/hf-studio-logo.png?v=23.3.0',
    folders,
    studioBrand: HF_STUDIO_BRAND,
    studioProducts: buildUserScopedProducts(userId),
    productCounts,
    stats: {
      projects: allProjects.length,
      trashed: trashCounts.totalTrashedProjectsCount,
      folders: folders.length,
    },
    forcePasswordChange: Boolean(req.auth.user.mustChangePassword || req.query.forcePasswordChange === '1'),
    error,
    success,
  });
}

const UUID_PARAM_REGEX = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const USER_ROUTE_PARAM = `:userId(${UUID_PARAM_REGEX})`;
const ADMIN_USER_UUID_PARAM = `:id(${UUID_PARAM_REGEX})`;

const webRouter = Router();

// Public Routes
webRouter.get('/', renderLandingPage);
webRouter.get('/demo/frame', (req, res, next) => {
  try {
    const health = getSystemHealth('STAGE-10.5');
    const engine = createDocumentEngine();
    const doc = createInitialDocument(engine);
    engine.renameDocument(doc.id, 'HF Frame Demo');

    const activePageId = doc.activePageId;
    const pages = (doc.pageIds || [])
      .map((pid) => engine.getPage(pid))
      .filter(Boolean);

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

    const serializedDocumentJson = engine.serializeDocument(doc.id).replace(/</g, '\\u003c');
    const projectMetaJson = JSON.stringify({
      id: doc.id,
      urlId: '',
      slug: doc.id,
      editorUrl: '/demo/frame',
      backToFilesUrl: '/',
      appVersion: health.appVersion,
      title: 'HF Frame Demo',
      status: 'draft',
      revision: 1,
      activePageId: activePageId || '',
      thumbnailUrl: null,
      thumbnailRevision: null,
      product: DEFAULT_PRODUCT_ID,
      isDemo: true,
      storageMode: 'demo',
      sessionOnly: true,
      isOwner: true,
      canEdit: true,
      isReadOnly: false,
      isSharedEditor: false,
      ownerName: 'Demo Visitor',
      ownerUsername: 'demo',
      saveEndpoint: '',
      assetBaseUrl: '',
      exportEndpoint: '',
      handoffEndpoint: '',
      share: null,
    }).replace(/</g, '\\u003c');

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Pragma', 'no-cache');
    res.render('pages/index', {
      title: 'HF Frame Demo — HF Studio',
      health,
      project: null,
      isOwner: true,
      isDemo: true,
      isReadOnly: false,
      canEdit: true,
      backToFilesUrl: '/',
      docTitle: 'HF Frame Demo',
      docFolder: 'Demo Sandbox',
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
  } catch (err) {
    next(err);
  }
});
webRouter.get('/setup', renderSetupPage);
webRouter.post('/setup', setupRateLimiter, handleSetupSubmit);
webRouter.get('/login', renderLoginPage);
webRouter.post('/login', loginRateLimiter, loginIdentifierRateLimiter, handleLoginSubmit);
webRouter.get('/forgot-password', renderForgotPasswordPage);
webRouter.post('/forgot-password', forgotPasswordIpRateLimiter, forgotPasswordEmailRateLimiter, handleForgotPasswordSubmit);
webRouter.get('/reset-password', renderResetPasswordPage);
webRouter.post('/reset-password', resetPasswordIpRateLimiter, handleResetPasswordSubmit);
webRouter.get('/register', renderRegisterPage);
webRouter.post('/register', registerIpRateLimiter, registerIdentifierRateLimiter, handleRegisterSubmit);
webRouter.get('/contact', renderContactPage);
webRouter.post('/contact', contactIpRateLimiter, contactEmailRateLimiter, handleContactSubmit);
webRouter.get('/docs', renderDocsHome);
webRouter.get('/docs/:slug', renderDocsArticle);
webRouter.get('/logout', handleLogoutMethodNotAllowed);
webRouter.post('/logout', requireAuth, handleLogout);

// Canonical User-Scoped Document Sharing Routes (guest-accessible according to document share settings)
webRouter.get(`/share/${USER_ROUTE_PARAM}/frame/:documentId`, renderSharedFrameRoute);
webRouter.get(`/share/${USER_ROUTE_PARAM}/proto/:documentId`, renderSharedProtoRoute);
webRouter.get(`/share/${USER_ROUTE_PARAM}/view/frame/:documentId`, renderShareViewRoute);
webRouter.get(`/share/${USER_ROUTE_PARAM}/edit/frame/:documentId`, renderShareEditRoute);

// Authenticated User-Scoped Workspace Routes — /files/:userId/*
webRouter.get(`/files/${USER_ROUTE_PARAM}`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  try {
    const requestedProduct = typeof req.query.product === 'string'
      ? parseExplicitProductId(req.query.product)
      : null;
    const productMeta = requestedProduct ? getProductById(requestedProduct) : null;
    const model = buildFilesViewModel(req, {
      view: 'all',
      product: requestedProduct,
      isProductRoute: false,
    });
    const meta = getWorkspacePageMeta('all', null, productMeta);
    res.render('pages/files', {
      title: meta.title,
      heading: meta.heading,
      subtitle: meta.subtitle,
      ...model,
    });
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      forcedView: 'all',
      fallbackMessage: 'Unable to load your projects right now. Please try again.',
    });
  }
});

// Product-Specific Workspace Routes (MUST be registered before /files/:userId/frame/:uuid!)
webRouter.get(`/files/${USER_ROUTE_PARAM}/frame`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  try {
    const productMeta = getProductById('frame');
    const model = buildFilesViewModel(req, {
      view: 'all',
      product: 'frame',
      isProductRoute: true,
    });
    const meta = getWorkspacePageMeta('all', null, productMeta);
    res.render('pages/products/frame', {
      title: meta.title,
      heading: meta.heading,
      subtitle: meta.subtitle,
      ...model,
    });
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      forcedView: 'all',
      forcedProduct: 'frame',
      forcedIsProductRoute: true,
      fallbackMessage: 'Unable to load HF Frame projects right now. Please try again.',
    });
  }
});

for (const product of STUDIO_PRODUCTS) {
  if (product.isAvailable) continue;
  webRouter.get(`/files/${USER_ROUTE_PARAM}/${product.id}`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
    try {
      const model = buildFilesViewModel(req, {
        view: 'all',
        product: product.id,
        isProductRoute: true,
      });
      const meta = getWorkspacePageMeta('all', null, product);
      res.render('pages/files', {
        title: meta.title,
        heading: meta.heading,
        subtitle: meta.subtitle,
        ...model,
      });
    } catch (err) {
      renderWorkspaceError(req, res, err, {
        fallbackView: 'all',
        forcedView: 'all',
        fallbackMessage: `Unable to load ${product.name} workspace right now. Please try again.`,
      });
    }
  });
}

webRouter.get(`/files/${USER_ROUTE_PARAM}/recent`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  try {
    const model = buildFilesViewModel(req, { view: 'recent' });
    const meta = getWorkspacePageMeta('recent', null, null);
    res.render('pages/files', {
      title: meta.title,
      heading: meta.heading,
      subtitle: meta.subtitle,
      ...model,
    });
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'recent',
      forcedView: 'recent',
      fallbackMessage: 'Unable to load recent projects right now. Please try again.',
    });
  }
});

webRouter.get(`/files/${USER_ROUTE_PARAM}/trash`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  try {
    const model = buildFilesViewModel(req, { view: 'trash' });
    res.render('pages/files', {
      title: 'Trash — HF Studio',
      heading: 'Trash',
      subtitle: 'Restore deleted folders and projects or remove them permanently.',
      ...model,
    });
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'trash',
      forcedView: 'trash',
      fallbackMessage: 'Unable to load Trash right now. Please try again.',
    });
  }
});

// Canonical trashed folder route: /files/:userId/trash/folder/:uuid
webRouter.get(`/files/${USER_ROUTE_PARAM}/trash/folder/:folderParam`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  try {
    const userId = req.auth.user.id;
    const param = String(req.params.folderParam || '').trim();

    if (!isValidUuid(param)) {
      res.status(404).render('pages/not-found', {
        title: 'Folder Not Found — HF Studio',
        path: req.originalUrl,
      });
      return;
    }

    const folder = getFolderByUuid(userId, param);
    if (!folder || !folder.isTrashed) {
      res.status(404).render('pages/not-found', {
        title: 'Folder Not Found — HF Studio',
        path: req.originalUrl,
      });
      return;
    }

    const canonicalUrl = formatTrashFolderUrl(folder.id, { userId });
    if (`/files/${req.params.userId}/trash/folder/${param}` !== canonicalUrl) {
      const safeSearch = sanitizePreservedSearch(req.originalUrl, userId);
      redirectWithoutFragment(res, `${canonicalUrl}${safeSearch}`, 302);
      return;
    }

    const breadcrumbs = getFolderBreadcrumbs(userId, folder.id, { includeTrashed: true });
    const model = buildFilesViewModel(req, {
      view: 'trash',
      activeFolder: folder,
      breadcrumbs,
    });

    res.render('pages/files', {
      title: `${folder.name} (Trash) — HF Studio`,
      heading: folder.name,
      subtitle: 'Trashed folder contents — restore or delete permanently.',
      ...model,
    });
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'trash',
      forcedView: 'trash',
      fallbackMessage: 'Unable to load this trashed folder right now. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/new`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  try {
    const project = createProject({
      userId: req.auth.user.id,
      title: req.body?.title || 'Untitled',
      folderId: req.body?.folderId || null,
      template: req.body?.template === 'showcase' ? 'showcase' : 'blank',
      product: req.body?.product,
      idempotencyKey: req.body?.idempotencyKey || '',
    });
    res.redirect(302, formatProjectUrl(project.id, { userId: req.auth.user.id }));
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      fallbackMessage: 'Unable to create project. Please try again.',
    });
  }
});

// Canonical folder route: /files/:userId/folder/:uuid
webRouter.get(`/files/${USER_ROUTE_PARAM}/folder/:folderParam`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  try {
    const userId = req.auth.user.id;
    const param = String(req.params.folderParam || '').trim();

    if (!isValidUuid(param)) {
      res.status(404).render('pages/not-found', {
        title: 'Folder Not Found — HF Studio',
        path: req.originalUrl,
      });
      return;
    }

    const folder = getFolderByUuid(userId, param);
    if (!folder) {
      res.status(404).render('pages/not-found', {
        title: 'Folder Not Found — HF Studio',
        path: req.originalUrl,
      });
      return;
    }
    if (folder.isTrashed) {
      res.status(409).render('pages/forbidden', {
        title: 'Folder in Trash — HF Studio',
        statusCode: 409,
        heading: 'Folder is in Trash',
        message: 'Restore this folder from Trash before opening it in your workspace.',
        backUrl: buildWorkspaceTrashUrl(userId),
        backLabel: 'Open Trash',
      });
      return;
    }

    const canonicalUrl = formatFolderUrl(folder.id, { userId });
    if (`/files/${req.params.userId}/folder/${param}` !== canonicalUrl) {
      const safeSearch = sanitizePreservedSearch(req.originalUrl, userId);
      redirectWithoutFragment(res, `${canonicalUrl}${safeSearch}`, 302);
      return;
    }

    const breadcrumbs = getFolderBreadcrumbs(userId, folder.id);
    const model = buildFilesViewModel(req, {
      view: 'folder',
      activeFolder: folder,
      breadcrumbs,
    });

    res.render('pages/files', {
      title: `${folder.name} — HF Studio`,
      heading: folder.name,
      subtitle: 'Folder workspace',
      ...model,
    });
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      forcedView: 'all',
      fallbackMessage: 'Unable to load this folder right now. Please try again.',
    });
  }
});

// Folder POST Form Actions
webRouter.post(`/files/${USER_ROUTE_PARAM}/folder`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  try {
    const folder = createFolder({
      userId,
      name: req.body?.name,
      parentId: req.body?.parentId || null,
    });
    res.redirect(302, req.body?.openAfterCreate === '1' ? formatFolderUrl(folder.id, { userId }) : redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to create folder. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/folder/:id/rename`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  try {
    renameFolder({
      userId,
      folderId: req.params.id,
      name: req.body?.name,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to rename folder. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/folder/:id/move`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  try {
    moveFolder({
      userId,
      folderId: req.params.id,
      parentId: req.body?.parentId || null,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to move folder. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/folder/:id/duplicate`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  try {
    duplicateFolder({
      userId,
      folderId: req.params.id,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to duplicate folder. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/folder/:id/trash`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  const targetId = String(req.params.id || '').trim();
  try {
    const existingTarget = getFolderById(userId, targetId);
    const parentBeforeTrash = existingTarget?.parentId ? getFolderById(userId, existingTarget.parentId) : null;
    const affectedCurrentView = existingTarget
      ? isFolderOrDescendantInReturnUrl(userId, existingTarget.id, redirectTo)
      : false;

    trashFolder({ userId, folderId: targetId });

    if (affectedCurrentView) {
      const fallbackParent = parentBeforeTrash && !parentBeforeTrash.isTrashed
        ? `${formatFolderUrl(parentBeforeTrash.id, { userId })}${sanitizePreservedSearch(redirectTo, userId)}`
        : `${rootUrl}${sanitizePreservedSearch(redirectTo, userId)}`;
      res.redirect(302, buildUrlWithParams(fallbackParent, { notice: 'folder-trashed', stripParams: ['q'], fallbackUrl: rootUrl }));
      return;
    }

    res.redirect(302, buildUrlWithParams(redirectTo, { notice: 'folder-trashed', fallbackUrl: rootUrl }));
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to move folder to Trash. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/folder/:id/restore`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const trashUrl = buildWorkspaceTrashUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, trashUrl, userId);
  const targetId = String(req.params.id || '').trim();
  try {
    const existingTarget = getFolderById(userId, targetId);
    const affectedCurrentView = existingTarget
      ? isFolderOrDescendantInReturnUrl(userId, existingTarget.id, redirectTo)
      : false;

    restoreFolder({ userId, folderId: targetId });

    if (affectedCurrentView) {
      const safeSearch = sanitizePreservedSearch(redirectTo, userId);
      const targetUrl = buildUrlWithParams(`${trashUrl}${safeSearch}`, { notice: 'folder-restored', stripParams: ['q'], fallbackUrl: trashUrl });
      res.redirect(302, targetUrl);
      return;
    }

    res.redirect(302, buildUrlWithParams(redirectTo, { notice: 'folder-restored', fallbackUrl: trashUrl }));
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'trash',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to restore folder from Trash. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/folder/:id/delete`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const trashUrl = buildWorkspaceTrashUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, trashUrl, userId);
  const deletedId = String(req.params.id || '').trim();
  try {
    const existingTarget = getFolderById(userId, deletedId);
    const parentBeforeDelete = existingTarget?.parentId ? getFolderById(userId, existingTarget.parentId) : null;
    const affectedCurrentView = existingTarget
      ? isFolderOrDescendantInReturnUrl(userId, existingTarget.id, redirectTo)
      : false;

    permanentlyDeleteFolder({
      userId,
      folderId: deletedId,
      requireTrashed: true,
    });

    if (affectedCurrentView) {
      const safeSearch = sanitizePreservedSearch(redirectTo, userId);
      const fallbackUrl = parentBeforeDelete && parentBeforeDelete.isTrashed
        ? `${formatTrashFolderUrl(parentBeforeDelete.id, { userId })}${safeSearch}`
        : `${trashUrl}${safeSearch}`;
      res.redirect(302, buildUrlWithParams(fallbackUrl, { notice: 'folder-deleted-permanently', stripParams: ['q'], fallbackUrl: trashUrl }));
      return;
    }

    res.redirect(302, buildUrlWithParams(redirectTo, { notice: 'folder-deleted-permanently', fallbackUrl: trashUrl }));
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'trash',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to delete folder permanently. Please try again.',
    });
  }
});

// Project POST Form Actions
webRouter.post(`/files/${USER_ROUTE_PARAM}/project/:slug/rename`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  try {
    renameProject({
      userId,
      slug: req.params.slug,
      title: req.body?.title,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to rename project. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/project/:slug/move`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  try {
    moveProject({
      userId,
      slug: req.params.slug,
      folderId: req.body?.folderId || null,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to move project. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/project/:slug/duplicate`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  try {
    duplicateProject({
      userId,
      slug: req.params.slug,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to duplicate project. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/project/:slug/trash`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const rootUrl = buildWorkspaceRootUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, rootUrl, userId);
  try {
    trashProject({
      userId,
      slug: req.params.slug,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'all',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to move project to Trash. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/project/:slug/restore`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const trashUrl = buildWorkspaceTrashUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, trashUrl, userId);
  try {
    restoreProject({
      userId,
      slug: req.params.slug,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'trash',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to restore project from Trash. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/project/:slug/delete`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const trashUrl = buildWorkspaceTrashUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, trashUrl, userId);
  try {
    permanentlyDeleteProject({
      userId,
      slug: req.params.slug,
      requireTrashed: true,
    });
    res.redirect(302, redirectTo);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'trash',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to delete project permanently. Please try again.',
    });
  }
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/trash/empty`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res) => {
  const userId = req.auth.user.id;
  const trashUrl = buildWorkspaceTrashUrl(userId);
  const redirectTo = sanitizeWorkspaceReturnUrl(req.body?.returnTo, trashUrl, userId);
  try {
    emptyUserTrash({ userId });
    res.redirect(302, `${trashUrl}?notice=trash-emptied`);
  } catch (err) {
    renderWorkspaceError(req, res, err, {
      fallbackView: 'trash',
      returnTo: redirectTo,
      fallbackMessage: 'Unable to empty Trash right now. Please try again.',
    });
  }
});

// Helper to render the editor page for a resolved, non-trashed owned project
function renderProjectEditor(req, res, next, existing) {
  try {
    const userId = req.auth.user.id;
    const userUuid = extractUserUuid(userId);
    const rootUrl = buildWorkspaceRootUrl(userId);
    const defaultBackUrl = existing.folderId
      ? formatFolderUrl(existing.folderId, { userId })
      : rootUrl;
    const validatedFrom = sanitizeWorkspaceReturnUrl(req.query.from, '', userId);
    const backToFilesUrl = validatedFrom || defaultBackUrl;

    const health = getSystemHealth('STAGE-10.5');
    const loaded = getProjectForEditor({
      userId,
      id: existing.id,
      existingProject: existing,
      includeShare: true,
    });

    const { project, engine, pages, activePageId, serializedDocumentJson, ownerShareConfig } = loaded;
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

    let ownerShare = null;
    try {
      ownerShare = buildPublicSharePayload(project.id, ownerShareConfig, {
        title: project.title,
        userId: project.userId || userId,
      });
    } catch {
      ownerShare = null;
    }

    const shareSlug = formatSlugSegment(project.title);
    const shareToken = buildShareToken(project.id);
    const urlId = formatProjectUrlId(project.id);
    const shareFrameUrl = ownerShare?.shareFrameUrl || `/share/${userUuid}/frame/${urlId}`;
    const shareProtoUrl = ownerShare?.shareProtoUrl || `/share/${userUuid}/proto/${urlId}`;
    const folderUrl = project.folderId ? formatFolderUrl(project.folderId, { userId }) : rootUrl;

    const projectMetaJson = JSON.stringify({
      id: project.id,
      urlId,
      ownerUuid: userUuid,
      currentUserUuid: userUuid,
      newProjectUrl: `${rootUrl}/new`,
      slug: project.slug,
      shareSlug,
      shareToken,
      editorUrl: formatProjectUrl(project.id, { userId }),
      shareFrameUrl,
      shareProtoUrl,
      backToFilesUrl,
      appVersion: health.appVersion,
      title: project.title,
      status: project.status,
      revision: project.revision,
      thumbnailUrl: project.thumbnailUrl ?? null,
      thumbnailRevision: project.thumbnailRevision ?? null,
      folderId: project.folderId,
      folderName: project.folderName || 'Drafts',
      folderSlug: project.folderSlug || null,
      folderUrl,
      product: project.product || DEFAULT_PRODUCT_ID,
      updatedAt: project.updatedAt,
      isOwner: true,
      isSharedEditor: false,
      ownerName: req.auth?.user?.displayName || req.auth?.user?.username || 'Owner',
      ownerUsername: req.auth?.user?.username || '',
      saveEndpoint: `/api/projects/${encodeURIComponent(project.id)}/document`,
      assetBaseUrl: '/api/assets',
      exportEndpoint: `/api/projects/${encodeURIComponent(project.id)}/export`,
      handoffEndpoint: `/api/projects/${encodeURIComponent(project.id)}/handoff`,
      share: ownerShare,
    }).replace(/</g, '\\u003c');

    res.setHeader('Cache-Control', 'no-store');
    res.render('pages/index', {
      title: `${project.title} — HF Frame — Design Editor`,
      health,
      project,
      isOwner: true,
      backToFilesUrl,
      docTitle: project.title,
      docFolder: project.folderName || 'Drafts',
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
  } catch (err) {
    if (err?.code === 'PROJECT_NOT_FOUND') {
      res.status(404).render('pages/not-found', {
        title: 'Project Not Found — HF Frame',
        path: req.originalUrl,
      });
      return;
    }
    if (err?.code === 'PROJECT_TRASHED') {
      res.status(409).render('pages/forbidden', {
        title: 'Project in Trash — HF Studio',
        statusCode: 409,
        heading: 'Project is in Trash',
        message: 'Restore this project from Trash before opening it in the editor.',
        backUrl: buildWorkspaceTrashUrl(req.auth.user.id),
        backLabel: 'Open Trash',
      });
      return;
    }
    next(err);
  }
}

// Canonical Editor Route: /files/:userId/frame/:uuid
webRouter.get(`/files/${USER_ROUTE_PARAM}/frame/:uuid`, requireAuth, requireWorkspaceUserScope, requirePasswordChanged, (req, res, next) => {
  const userId = req.auth.user.id;
  const uuid = String(req.params.uuid || '').trim();
  if (!isValidUuid(uuid)) {
    res.status(404).render('pages/not-found', {
      title: 'Project Not Found — HF Frame',
      path: req.originalUrl,
    });
    return;
  }

  const existing = getProjectByCanonicalUuid(userId, uuid, { includeShare: true });
  if (!existing) {
    res.status(404).render('pages/not-found', {
      title: 'Project Not Found — HF Frame',
      path: req.originalUrl,
    });
    return;
  }
  if (existing.isTrashed) {
    res.status(409).render('pages/forbidden', {
      title: 'Project in Trash — HF Studio',
      statusCode: 409,
      heading: 'Project is in Trash',
      message: 'Restore this project from Trash before opening it in the editor.',
      backUrl: buildWorkspaceTrashUrl(userId),
      backLabel: 'Open Trash',
    });
    return;
  }

  // Normalize uppercase UUID segments to canonical lowercase UUID URL once (no loop)
  const canonicalUrl = formatProjectUrl(existing.id, { userId });
  if (`/files/${req.params.userId}/frame/${uuid}` !== canonicalUrl) {
    const safeSearch = sanitizePreservedSearch(req.originalUrl, userId);
    redirectWithoutFragment(res, `${canonicalUrl}${safeSearch}`, 302);
    return;
  }

  renderProjectEditor(req, res, next, existing);
});

// Account Settings (Accessible even when mustChangePassword is true; cross-user denied with 403)
webRouter.get(`/files/${USER_ROUTE_PARAM}/settings`, requireAuth, requireWorkspaceUserScope, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  renderSettingsPage(req, res);
});

webRouter.post(`/files/${USER_ROUTE_PARAM}/settings/password`, requireAuth, requireWorkspaceUserScope, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await handleSettingsPasswordChange(req, res, renderSettingsPage);
});

// Admin Routes (Strict requireAdmin — accessible by admin and super_admin)
webRouter.get('/admin', requireAdmin, renderAdminDashboard);
webRouter.get('/admin/users', requireAdmin, renderAdminUsersList);
webRouter.get('/admin/users/create', requireAdmin, renderAdminCreateUser);
webRouter.post('/admin/users/create', requireAdmin, handleAdminCreateUser);
webRouter.get(`/admin/users/${ADMIN_USER_UUID_PARAM}`, requireAdmin, (req, res) => renderAdminUserDetail(req, res));
webRouter.post(`/admin/users/${ADMIN_USER_UUID_PARAM}`, requireAdmin, handleAdminUpdateUser);
webRouter.post(`/admin/users/${ADMIN_USER_UUID_PARAM}/reset-password`, requireAdmin, handleAdminResetPassword);
webRouter.post(`/admin/users/${ADMIN_USER_UUID_PARAM}/delete`, requireAdmin, handleAdminDeleteUser);

webRouter.get('/admin/password-recovery-requests', requireAdmin, renderAdminPasswordRecoveryRequests);
webRouter.get('/admin/password-recovery-requests/:id', requireAdmin, (req, res) => renderAdminPasswordRecoveryDetail(req, res));
webRouter.post('/admin/password-recovery-requests/:id/generate-link', requireAdmin, superAdminActionRateLimiter, handleAdminGenerateRecoveryLink);

// Super Admin-Only Routes (Strict requireSuperAdmin — blocks admin & user with 403)
webRouter.get('/admin/super-admins', requireSuperAdmin, (req, res) => renderAdminSuperAdmins(req, res));
webRouter.post('/admin/super-admins/:id/promote', requireSuperAdmin, superAdminActionRateLimiter, handlePromoteSuperAdmin);
webRouter.post('/admin/super-admins/:id/demote', requireSuperAdmin, superAdminActionRateLimiter, handleDemoteSuperAdmin);
webRouter.post('/admin/super-admins/:id/activate', requireSuperAdmin, superAdminActionRateLimiter, handleActivateSuperAdmin);
webRouter.post('/admin/super-admins/:id/deactivate', requireSuperAdmin, superAdminActionRateLimiter, handleDeactivateSuperAdmin);

webRouter.get('/admin/registration-requests', requireSuperAdmin, renderAdminRegistrationRequests);
webRouter.get('/admin/registration-requests/:id', requireSuperAdmin, (req, res) => renderAdminRegistrationRequestDetail(req, res));
webRouter.post('/admin/registration-requests/:id/approve', requireSuperAdmin, superAdminActionRateLimiter, handleAdminApproveRegistration);
webRouter.post('/admin/registration-requests/:id/reject', requireSuperAdmin, superAdminActionRateLimiter, handleAdminRejectRegistration);

webRouter.get('/admin/messages', requireSuperAdmin, renderAdminMessages);
webRouter.get('/admin/messages/:id', requireSuperAdmin, (req, res) => renderAdminMessageDetail(req, res));
webRouter.post('/admin/messages/:id/status', requireSuperAdmin, superAdminActionRateLimiter, handleAdminMessageStatus);
webRouter.post('/admin/messages/:id/delete', requireSuperAdmin, superAdminActionRateLimiter, handleAdminDeleteMessage);

export default webRouter;

