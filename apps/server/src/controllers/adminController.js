import {
  createManagedUser,
  deleteManagedUser,
  demoteSuperAdminToAdmin,
  getAdminDashboardStats,
  getManagedUserDetail,
  listAdminPromotionCandidates,
  listManagedUsers,
  listSuperAdminAccounts,
  promoteAdminToSuperAdmin,
  resetManagedUserPassword,
  setSuperAdminStatus,
  updateManagedUser,
} from '../services/adminService.js';
import { getDatabase } from '../database/client.js';
import { isSuperAdminRole } from '../security/crypto.js';
import { isValidUuid, toUserDatabaseId } from '../../../../packages/shared/src/products.js';

const ADMIN_BRAND_LOCALS = {
  ogSiteName: 'HF Studio',
  brandImage: '/assets/hf-studio-logo.png',
  metaDescription: 'HF Studio Admin Console — manage user accounts, workspace totals, and security audit events.',
};

export function getAdminSidebarCountsForActor(req) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  if (!isSuperAdminRole(req.auth?.user?.role)) {
    const row = sqlite
      .prepare(
        `SELECT COUNT(*) AS pendingRecoveries
         FROM password_recovery_requests r
         INNER JOIN users u ON u.id = r.user_id
         WHERE r.status IN ('pending', 'link_generated')
           AND u.status = 'active'
           AND (r.status = 'pending' OR r.token_expires_at > ?)`,
      )
      .get(now);
    return {
      pendingRegistrations: 0,
      unreadMessages: 0,
      pendingRecoveries: Number(row?.pendingRecoveries ?? 0),
    };
  }
  const row = sqlite
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM registration_requests WHERE status = 'pending') AS pendingRegistrations,
        (SELECT COUNT(*) FROM contact_messages WHERE status = 'unread') AS unreadMessages,
        (SELECT COUNT(*)
         FROM password_recovery_requests r
         INNER JOIN users u ON u.id = r.user_id
         WHERE r.status IN ('pending', 'link_generated')
           AND u.status = 'active'
           AND (r.status = 'pending' OR r.token_expires_at > ?)) AS pendingRecoveries`,
    )
    .get(now);
  return {
    pendingRegistrations: Number(row?.pendingRegistrations ?? 0),
    unreadMessages: Number(row?.unreadMessages ?? 0),
    pendingRecoveries: Number(row?.pendingRecoveries ?? 0),
  };
}

function getSidebarCountsForActor(req) {
  return getAdminSidebarCountsForActor(req);
}

export function renderAdminDashboard(req, res) {
  const stats = getAdminDashboardStats();
  const recentUsers = listManagedUsers().slice(0, 6);
  res.render('pages/admin-dashboard', {
    ...ADMIN_BRAND_LOCALS,
    title: 'Admin Console — HF Studio',
    stats,
    recentUsers,
    superAdminCounts: getSidebarCountsForActor(req),
    activeNav: 'overview',
  });
}

export function renderAdminUsersList(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const role = req.query.role === 'admin' || req.query.role === 'user' || req.query.role === 'super_admin'
    ? req.query.role
    : 'all';
  const status = req.query.status === 'active' || req.query.status === 'disabled' ? req.query.status : 'all';
  const usersList = listManagedUsers({ search, role, status });

  res.render('pages/admin-users', {
    ...ADMIN_BRAND_LOCALS,
    title: 'Users — Admin Console — HF Studio',
    usersList,
    filters: { search, role, status },
    notice: typeof req.query.notice === 'string' ? req.query.notice : null,
    superAdminCounts: getSidebarCountsForActor(req),
    activeNav: 'users',
  });
}

export function renderAdminCreateUser(req, res) {
  res.render('pages/admin-user-create', {
    ...ADMIN_BRAND_LOCALS,
    title: 'Create User — Admin Console — HF Studio',
    error: null,
    createdResult: null,
    formValues: {
      username: '',
      email: '',
      displayName: '',
      role: 'user',
    },
    superAdminCounts: getSidebarCountsForActor(req),
    activeNav: 'create',
  });
}

export async function handleAdminCreateUser(req, res) {
  const {
    username = '',
    email = '',
    displayName = '',
    role = 'user',
    temporaryPassword = '',
  } = req.body || {};

  try {
    const result = await createManagedUser({
      actorUserId: req.auth.user.id,
      username,
      email,
      displayName,
      role,
      temporaryPassword,
    });

    res.status(201).render('pages/admin-user-create', {
      ...ADMIN_BRAND_LOCALS,
      title: 'User Created — Admin Console — HF Studio',
      error: null,
      createdResult: result,
      formValues: {
        username: '',
        email: '',
        displayName: '',
        role: 'user',
      },
      superAdminCounts: getSidebarCountsForActor(req),
      activeNav: 'create',
    });
  } catch (err) {
    const status = typeof err.status === 'number' ? err.status : 500;
    const message = status < 500 && err.message ? err.message : 'Could not create user.';
    res.status(status).render('pages/admin-user-create', {
      ...ADMIN_BRAND_LOCALS,
      title: 'Create User — Admin Console — HF Studio',
      error: message,
      createdResult: null,
      formValues: {
        username: String(username),
        email: String(email),
        displayName: String(displayName),
        role: role === 'admin' ? 'admin' : 'user',
      },
      superAdminCounts: getSidebarCountsForActor(req),
      activeNav: 'create',
    });
  }
}

function renderAdminUserNotFound(req, res) {
  res.status(404).render('pages/not-found', {
    ...ADMIN_BRAND_LOCALS,
    title: 'User Not Found — HF Studio',
    platformName: 'HF Studio',
    path: req.originalUrl,
  });
}

export function renderAdminUserDetail(req, res, {
  status = 200,
  error = null,
  success = null,
  resetTempPasswordOnce = null,
} = {}) {
  const rawParam = String(req.params.id || '').trim();
  if (!isValidUuid(rawParam)) {
    renderAdminUserNotFound(req, res);
    return;
  }

  const targetUserDbId = toUserDatabaseId(rawParam);
  const detail = getManagedUserDetail(targetUserDbId);
  if (!detail) {
    renderAdminUserNotFound(req, res);
    return;
  }

  const reassignCandidates = listManagedUsers({ status: 'active' }).filter((u) => u.id !== detail.id);

  res.status(status).render('pages/admin-user-detail', {
    ...ADMIN_BRAND_LOCALS,
    title: `${detail.displayName} — User Detail — HF Studio`,
    targetUser: detail,
    reassignCandidates,
    isSelf: detail.id === req.auth.user.id,
    canManageTarget: !isSuperAdminRole(detail.role) || isSuperAdminRole(req.auth.user.role),
    error,
    success,
    resetTempPasswordOnce,
    superAdminCounts: getSidebarCountsForActor(req),
    activeNav: 'users',
  });
}

export function handleAdminUpdateUser(req, res) {
  const rawParam = String(req.params.id || '').trim();
  if (!isValidUuid(rawParam)) {
    renderAdminUserNotFound(req, res);
    return;
  }
  const targetUserDbId = toUserDatabaseId(rawParam);

  const {
    username,
    email,
    displayName,
    role,
    status,
  } = req.body || {};

  try {
    updateManagedUser({
      actorUserId: req.auth.user.id,
      targetUserId: targetUserDbId,
      username,
      email,
      displayName,
      role,
      status,
    });
    renderAdminUserDetail(req, res, {
      status: 200,
      success: 'User account updated.',
    });
  } catch (err) {
    const status = typeof err.status === 'number' ? err.status : 500;
    const message = status < 500 && err.message ? err.message : 'Unable to update user.';
    renderAdminUserDetail(req, res, {
      status,
      error: message,
    });
  }
}

export async function handleAdminResetPassword(req, res) {
  const rawParam = String(req.params.id || '').trim();
  if (!isValidUuid(rawParam)) {
    renderAdminUserNotFound(req, res);
    return;
  }
  const targetUserDbId = toUserDatabaseId(rawParam);

  try {
    const result = await resetManagedUserPassword({
      actorUserId: req.auth.user.id,
      targetUserId: targetUserDbId,
      newTemporaryPassword: req.body?.temporaryPassword || '',
    });
    renderAdminUserDetail(req, res, {
      status: 200,
      success: 'Password reset. Active sessions were revoked and the user must set a new password on next sign in.',
      resetTempPasswordOnce: result.temporaryPasswordOnce,
    });
  } catch (err) {
    const status = typeof err.status === 'number' ? err.status : 500;
    const message = status < 500 && err.message ? err.message : 'Unable to reset password.';
    renderAdminUserDetail(req, res, {
      status,
      error: message,
    });
  }
}

export function handleAdminDeleteUser(req, res) {
  const rawParam = String(req.params.id || '').trim();
  if (!isValidUuid(rawParam)) {
    renderAdminUserNotFound(req, res);
    return;
  }
  const targetUserDbId = toUserDatabaseId(rawParam);

  const {
    projectPolicy = 'reject',
    reassignToUserId = '',
  } = req.body || {};

  try {
    deleteManagedUser({
      actorUserId: req.auth.user.id,
      targetUserId: targetUserDbId,
      projectPolicy,
      reassignToUserId: reassignToUserId || null,
    });
    res.redirect(302, '/admin/users?notice=user-deleted');
  } catch (err) {
    const status = typeof err.status === 'number' ? err.status : 500;
    const message = status < 500 && err.message ? err.message : 'Unable to delete user.';
    renderAdminUserDetail(req, res, {
      status,
      error: message,
    });
  }
}

export function renderAdminSuperAdmins(req, res, {
  status = 200,
  error = null,
  success = null,
} = {}) {
  res.setHeader('Cache-Control', 'no-store');
  const statusFilter = req.query?.status === 'active' || req.query?.status === 'disabled'
    ? req.query.status
    : 'all';
  const search = typeof req.query?.q === 'string' ? req.query.q.trim().slice(0, 120) : '';

  const allSuperAdmins = listSuperAdminAccounts();
  const activeSuperAdminCount = allSuperAdmins.filter((u) => u.status === 'active').length;
  const superAdmins = statusFilter === 'all' && !search
    ? allSuperAdmins
    : listSuperAdminAccounts({ status: statusFilter, search });
  const promotionCandidates = listAdminPromotionCandidates({ status: statusFilter, search });

  let noticeMessage = success;
  if (!noticeMessage && typeof req.query?.notice === 'string') {
    if (req.query.notice === 'promoted') noticeMessage = 'Admin account promoted to Super Administrator.';
    if (req.query.notice === 'demoted') noticeMessage = 'Super Administrator demoted to Admin.';
    if (req.query.notice === 'activated') noticeMessage = 'Super Administrator account activated.';
    if (req.query.notice === 'deactivated') noticeMessage = 'Super Administrator account deactivated and active sessions revoked.';
  }

  res.status(status).render('pages/admin-super-admins', {
    ...ADMIN_BRAND_LOCALS,
    title: 'Super Admin Management — Admin Console — HF Studio',
    superAdmins,
    promotionCandidates,
    activeSuperAdminCount,
    totalSuperAdminCount: allSuperAdmins.length,
    filters: { status: statusFilter, search },
    currentActorId: req.auth.user.id,
    error,
    success: noticeMessage,
    superAdminCounts: getSidebarCountsForActor(req),
    activeNav: 'super-admins',
  });
}

export function handlePromoteSuperAdmin(req, res) {
  try {
    promoteAdminToSuperAdmin({
      actorUserId: req.auth.user.id,
      targetUserId: req.params.id,
    });
    res.redirect(302, '/admin/super-admins?notice=promoted');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    renderAdminSuperAdmins(req, res, {
      status,
      error: status < 500 && err?.message ? err.message : 'Unable to promote account.',
    });
  }
}

export function handleDemoteSuperAdmin(req, res) {
  try {
    demoteSuperAdminToAdmin({
      actorUserId: req.auth.user.id,
      targetUserId: req.params.id,
    });
    res.redirect(302, '/admin/super-admins?notice=demoted');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    renderAdminSuperAdmins(req, res, {
      status,
      error: status < 500 && err?.message ? err.message : 'Unable to demote account.',
    });
  }
}

export function handleActivateSuperAdmin(req, res) {
  try {
    setSuperAdminStatus({
      actorUserId: req.auth.user.id,
      targetUserId: req.params.id,
      nextStatus: 'active',
    });
    res.redirect(302, '/admin/super-admins?notice=activated');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    renderAdminSuperAdmins(req, res, {
      status,
      error: status < 500 && err?.message ? err.message : 'Unable to activate account.',
    });
  }
}

export function handleDeactivateSuperAdmin(req, res) {
  try {
    setSuperAdminStatus({
      actorUserId: req.auth.user.id,
      targetUserId: req.params.id,
      nextStatus: 'disabled',
    });
    res.redirect(302, '/admin/super-admins?notice=deactivated');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    renderAdminSuperAdmins(req, res, {
      status,
      error: status < 500 && err?.message ? err.message : 'Unable to deactivate account.',
    });
  }
}

export function apiListSuperAdmins(_req, res) {
  const superAdmins = listSuperAdminAccounts();
  const promotionCandidates = listAdminPromotionCandidates();
  res.status(200).json({
    superAdmins,
    promotionCandidates,
    activeSuperAdminCount: superAdmins.filter((u) => u.status === 'active').length,
  });
}

export function apiPromoteSuperAdmin(req, res) {
  const user = promoteAdminToSuperAdmin({
    actorUserId: req.auth.user.id,
    targetUserId: req.params.id,
  });
  res.status(200).json({ user });
}

export function apiDemoteSuperAdmin(req, res) {
  const user = demoteSuperAdminToAdmin({
    actorUserId: req.auth.user.id,
    targetUserId: req.params.id,
  });
  res.status(200).json({ user });
}

export function apiUpdateSuperAdminStatus(req, res) {
  const user = setSuperAdminStatus({
    actorUserId: req.auth.user.id,
    targetUserId: req.params.id,
    nextStatus: req.body?.status,
  });
  res.status(200).json({ user });
}

