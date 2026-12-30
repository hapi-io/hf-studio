import { eq, sql } from 'drizzle-orm';
import { assets, documents, folders, userSessions, users } from '../../../../database/schema/index.js';
import { getDatabase } from '../database/client.js';
import {
  AppHttpError,
  ROLES,
  generateEntityId,
  generateTemporaryPassword,
  hashPassword,
  isAdminRole,
  isSuperAdminRole,
  isValidEmail,
  isValidUsername,
  normalizeEmail,
  normalizeUsername,
  sanitizeDisplayName,
} from '../security/crypto.js';
import { listRecentAuditLogs, listUserAuditLogs, recordAuditLog } from './auditService.js';
import { getUserById, revokeUserSessions, toPublicUser } from './authService.js';
import { unlinkUnusedAssetPaths } from './projectService.js';
import { unlinkUnusedThumbnailPaths } from './thumbnailService.js';

export function getAdminDashboardStats() {
  const { sqlite } = getDatabase();
  const userCounts = sqlite
    .prepare(
      `SELECT
        COUNT(*) AS totalUsers,
        SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS activeUsers,
        SUM(CASE WHEN status != 'active' THEN 1 ELSE 0 END) AS disabledUsers,
        SUM(CASE WHEN role IN ('admin', 'super_admin') AND status = 'active' THEN 1 ELSE 0 END) AS activeAdmins,
        SUM(CASE WHEN role = 'super_admin' AND status = 'active' THEN 1 ELSE 0 END) AS activeSuperAdmins
       FROM users`,
    )
    .get();

  const docCounts = sqlite
    .prepare(
      `SELECT
        COUNT(*) AS totalProjects,
        SUM(CASE WHEN is_trashed = 1 THEN 1 ELSE 0 END) AS trashedProjects
       FROM documents`,
    )
    .get();

  return {
    totalUsers: Number(userCounts?.totalUsers ?? 0),
    activeUsers: Number(userCounts?.activeUsers ?? 0),
    disabledUsers: Number(userCounts?.disabledUsers ?? 0),
    activeAdmins: Number(userCounts?.activeAdmins ?? 0),
    activeSuperAdmins: Number(userCounts?.activeSuperAdmins ?? 0),
    totalProjects: Number(docCounts?.totalProjects ?? 0),
    trashedProjects: Number(docCounts?.trashedProjects ?? 0),
    recentLogs: listRecentAuditLogs(20),
  };
}

function escapeLikePattern(raw) {
  return String(raw ?? '').replace(/[\\%_]/g, '\\$&');
}

export function listManagedUsers({ search = '', role = 'all', status = 'all' } = {}) {
  const { sqlite } = getDatabase();
  const safeRole = role === 'super_admin' || role === 'admin' || role === 'user' ? role : 'all';
  const safeStatus = status === 'active' || status === 'disabled' ? status : 'all';
  const cleanSearch = String(search ?? '').trim().slice(0, 120).toLowerCase();

  const clauses = [];
  const params = [];

  if (safeRole !== 'all') {
    clauses.push('u.role = ?');
    params.push(safeRole);
  }
  if (safeStatus !== 'all') {
    clauses.push('u.status = ?');
    params.push(safeStatus);
  }
  if (cleanSearch) {
    const likePattern = `%${escapeLikePattern(cleanSearch)}%`;
    clauses.push(
      "(LOWER(u.username) LIKE ? ESCAPE '\\' OR LOWER(u.email) LIKE ? ESCAPE '\\' OR LOWER(u.display_name) LIKE ? ESCAPE '\\')",
    );
    params.push(likePattern, likePattern, likePattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = sqlite
    .prepare(
      `SELECT
        u.id,
        u.username,
        u.email,
        u.display_name AS displayName,
        u.role,
        u.status,
        u.must_change_password AS mustChangePassword,
        u.last_login_at AS lastLoginAt,
        u.created_at AS createdAt,
        u.updated_at AS updatedAt,
        COALESCE(dc.projectCount, 0) AS projectCount,
        COALESCE(fc.folderCount, 0) AS folderCount
       FROM users u
       LEFT JOIN (
         SELECT user_id, COUNT(*) AS projectCount FROM documents GROUP BY user_id
       ) dc ON dc.user_id = u.id
       LEFT JOIN (
         SELECT user_id, COUNT(*) AS folderCount FROM folders GROUP BY user_id
       ) fc ON fc.user_id = u.id
       ${whereSql}
       ORDER BY u.created_at ASC`,
    )
    .all(...params);

  return rows.map((r) => ({
    ...r,
    mustChangePassword: Boolean(r.mustChangePassword),
    projectCount: Number(r.projectCount ?? 0),
    folderCount: Number(r.folderCount ?? 0),
  }));
}

export function getManagedUserDetail(userId) {
  const { sqlite } = getDatabase();
  const row = sqlite
    .prepare(
      `SELECT
        u.id,
        u.username,
        u.email,
        u.display_name AS displayName,
        u.role,
        u.status,
        u.must_change_password AS mustChangePassword,
        u.last_login_at AS lastLoginAt,
        u.created_at AS createdAt,
        u.updated_at AS updatedAt,
        COALESCE(dc.projectCount, 0) AS projectCount,
        COALESCE(dc.trashedProjectCount, 0) AS trashedProjectCount,
        COALESCE(fc.folderCount, 0) AS folderCount
       FROM users u
       LEFT JOIN (
         SELECT
           user_id,
           COUNT(*) AS projectCount,
           SUM(CASE WHEN is_trashed = 1 THEN 1 ELSE 0 END) AS trashedProjectCount
         FROM documents
         WHERE user_id = ?
         GROUP BY user_id
       ) dc ON dc.user_id = u.id
       LEFT JOIN (
         SELECT user_id, COUNT(*) AS folderCount
         FROM folders
         WHERE user_id = ?
         GROUP BY user_id
       ) fc ON fc.user_id = u.id
       WHERE u.id = ?`,
    )
    .get(userId, userId, userId);

  if (!row) return null;

  return {
    ...row,
    mustChangePassword: Boolean(row.mustChangePassword),
    projectCount: Number(row.projectCount ?? 0),
    trashedProjectCount: Number(row.trashedProjectCount ?? 0),
    folderCount: Number(row.folderCount ?? 0),
    recentActivity: listUserAuditLogs(userId, 15),
  };
}

export async function createManagedUser({
  actorUserId,
  username,
  email,
  displayName,
  role = 'user',
  temporaryPassword = '',
} = {}) {
  const normUsername = normalizeUsername(username);
  const normEmail = normalizeEmail(email);
  const cleanDisplayName = sanitizeDisplayName(displayName || normUsername, normUsername);
  const cleanRole = typeof role === 'string' ? role.trim().toLowerCase() : 'user';
  if (cleanRole === ROLES.SUPER_ADMIN) {
    throw new AppHttpError(
      403,
      'Super Administrator accounts cannot be created through User Management.',
      'SUPER_ADMIN_ASSIGNMENT_FORBIDDEN',
    );
  }
  const safeRole = cleanRole === ROLES.ADMIN ? ROLES.ADMIN : cleanRole === ROLES.USER ? ROLES.USER : null;

  if (!safeRole) {
    throw new AppHttpError(400, 'Role must be either user or admin.', 'INVALID_ROLE');
  }
  if (!isValidUsername(normUsername)) {
    throw new AppHttpError(
      400,
      'Username must be 3–32 characters using lowercase letters, numbers, dots, underscores, or hyphens.',
      'INVALID_USERNAME',
    );
  }
  if (!isValidEmail(normEmail)) {
    throw new AppHttpError(400, 'Please enter a valid email address.', 'INVALID_EMAIL');
  }

  const plainTempPassword = typeof temporaryPassword === 'string' && temporaryPassword.trim() !== ''
    ? temporaryPassword
    : generateTemporaryPassword(16);

  const passwordHash = await hashPassword(plainTempPassword);
  const { sqlite } = getDatabase();
  const now = Date.now();
  const newUserId = generateEntityId('usr');

  const tx = sqlite.transaction(() => {
    if (actorUserId) {
      const actor = sqlite.prepare('SELECT id, role, status FROM users WHERE id = ?').get(actorUserId);
      if (!actor || actor.status !== 'active' || !isAdminRole(actor.role)) {
        throw new AppHttpError(403, 'Administrator access required.', 'FORBIDDEN_ADMIN_ONLY');
      }
    }

    const dup = sqlite
      .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
      .get(normUsername, normEmail);
    if (dup) {
      throw new AppHttpError(409, 'A user with that username or email already exists.', 'DUPLICATE_USER');
    }

    const pendingDup = sqlite
      .prepare("SELECT id FROM registration_requests WHERE status = 'pending' AND (username = ? OR email = ?)")
      .get(normUsername, normEmail);
    if (pendingDup) {
      throw new AppHttpError(
        409,
        'That username or email is currently reserved by a pending registration request.',
        'IDENTIFIER_PENDING_REGISTRATION',
      );
    }

    sqlite
      .prepare(
        `INSERT INTO users (
          id, username, email, display_name, role, status, password_hash,
          must_change_password, last_login_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'active', ?, 1, NULL, ?, ?)`,
      )
      .run(newUserId, normUsername, normEmail, cleanDisplayName, safeRole, passwordHash, now, now);
  });

  tx.immediate();

  recordAuditLog({
    actorUserId,
    targetUserId: newUserId,
    action: 'user_created',
    details: { username: normUsername, role: safeRole, mustChangePassword: true },
  });

  return {
    user: getUserById(newUserId),
    temporaryPasswordOnce: plainTempPassword,
  };
}

export function updateManagedUser({
  actorUserId,
  targetUserId,
  username,
  email,
  displayName,
  role,
  status,
} = {}) {
  const { sqlite } = getDatabase();
  const now = Date.now();

  const tx = sqlite.transaction(() => {
    const actor = actorUserId
      ? sqlite.prepare('SELECT id, role, status FROM users WHERE id = ?').get(actorUserId)
      : null;
    if (actorUserId && (!actor || actor.status !== 'active' || !isAdminRole(actor.role))) {
      throw new AppHttpError(403, 'Administrator access required.', 'FORBIDDEN_ADMIN_ONLY');
    }

    const target = sqlite.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId);
    if (!target) {
      throw new AppHttpError(404, 'User not found.', 'USER_NOT_FOUND');
    }

    if (isSuperAdminRole(target.role) && !isSuperAdminRole(actor?.role)) {
      throw new AppHttpError(
        403,
        'Only a Super Administrator can manage a Super Administrator account.',
        'FORBIDDEN_SUPER_ADMIN_ONLY',
      );
    }

    const nextUsername = username !== undefined ? normalizeUsername(username) : target.username;
    const nextEmail = email !== undefined ? normalizeEmail(email) : target.email;
    const nextDisplayName = displayName !== undefined
      ? sanitizeDisplayName(displayName, target.display_name)
      : target.display_name;
    const nextRole = role !== undefined ? String(role).trim().toLowerCase() : target.role;
    const nextStatus = status !== undefined ? String(status).trim().toLowerCase() : target.status;

    if (nextRole === ROLES.SUPER_ADMIN && target.role !== ROLES.SUPER_ADMIN) {
      throw new AppHttpError(
        403,
        'Super Administrator role cannot be assigned or promoted through User Management.',
        'SUPER_ADMIN_ASSIGNMENT_FORBIDDEN',
      );
    }

    const allowedRoles = target.role === ROLES.SUPER_ADMIN
      ? [ROLES.SUPER_ADMIN]
      : [ROLES.USER, ROLES.ADMIN];
    if (!allowedRoles.includes(nextRole)) {
      throw new AppHttpError(
        400,
        target.role === ROLES.SUPER_ADMIN
          ? 'Super Administrator role cannot be changed through User Management.'
          : 'Role must be user or admin.',
        'INVALID_ROLE',
      );
    }
    if (nextStatus !== 'active' && nextStatus !== 'disabled') {
      throw new AppHttpError(400, 'Status must be active or disabled.', 'INVALID_STATUS');
    }
    if (!isValidUsername(nextUsername)) {
      throw new AppHttpError(
        400,
        'Username must be 3–32 characters using lowercase letters, numbers, dots, underscores, or hyphens.',
        'INVALID_USERNAME',
      );
    }
    if (!isValidEmail(nextEmail)) {
      throw new AppHttpError(400, 'Please enter a valid email address.', 'INVALID_EMAIL');
    }

    // Atomic Last-Super-Admin Protection
    if (isSuperAdminRole(target.role) && target.status === 'active' && nextStatus !== 'active') {
      const superCountRow = sqlite
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin' AND status = 'active'")
        .get();
      if (Number(superCountRow?.count ?? 0) <= 1) {
        throw new AppHttpError(
          409,
          'Cannot disable the last active Super Administrator.',
          'LAST_SUPER_ADMIN_PROTECTED',
        );
      }
    }

    // Atomic Last-Admin Protection
    const wasActiveAdmin = isAdminRole(target.role) && target.status === 'active';
    const remainsActiveAdmin = isAdminRole(nextRole) && nextStatus === 'active';
    if (wasActiveAdmin && !remainsActiveAdmin) {
      const countRow = sqlite
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role IN ('admin', 'super_admin') AND status = 'active'")
        .get();
      if (Number(countRow?.count ?? 0) <= 1) {
        throw new AppHttpError(
          409,
          'Cannot demote or disable the last active administrator.',
          'LAST_ADMIN_PROTECTED',
        );
      }
    }

    const conflict = sqlite
      .prepare('SELECT id FROM users WHERE (username = ? OR email = ?) AND id != ?')
      .get(nextUsername, nextEmail, targetUserId);
    if (conflict) {
      throw new AppHttpError(409, 'Another user already uses that username or email.', 'DUPLICATE_USER');
    }

    const pendingConflict = sqlite
      .prepare("SELECT id FROM registration_requests WHERE status = 'pending' AND (username = ? OR email = ?)")
      .get(nextUsername, nextEmail);
    if (pendingConflict) {
      throw new AppHttpError(
        409,
        'That username or email is currently reserved by a pending registration request.',
        'IDENTIFIER_PENDING_REGISTRATION',
      );
    }

    sqlite
      .prepare(
        `UPDATE users
         SET username = ?, email = ?, display_name = ?, role = ?, status = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(nextUsername, nextEmail, nextDisplayName, nextRole, nextStatus, now, targetUserId);

    if (nextStatus !== 'active') {
      sqlite.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(targetUserId);
    }
  });

  tx.immediate();

  const updated = getUserById(targetUserId);
  recordAuditLog({
    actorUserId,
    targetUserId,
    action: 'user_updated',
    details: {
      role: updated?.role,
      status: updated?.status,
    },
  });

  return updated;
}

export async function resetManagedUserPassword({
  actorUserId,
  targetUserId,
  newTemporaryPassword = '',
} = {}) {
  const { sqlite } = getDatabase();
  const actor = actorUserId
    ? sqlite.prepare('SELECT id, role, status FROM users WHERE id = ?').get(actorUserId)
    : null;
  if (actorUserId && (!actor || actor.status !== 'active' || !isAdminRole(actor.role))) {
    throw new AppHttpError(403, 'Administrator access required.', 'FORBIDDEN_ADMIN_ONLY');
  }

  const target = getUserById(targetUserId);
  if (!target) {
    throw new AppHttpError(404, 'User not found.', 'USER_NOT_FOUND');
  }
  if (isSuperAdminRole(target.role) && !isSuperAdminRole(actor?.role)) {
    throw new AppHttpError(
      403,
      'Only a Super Administrator can reset a Super Administrator password.',
      'FORBIDDEN_SUPER_ADMIN_ONLY',
    );
  }

  const plainTempPassword = typeof newTemporaryPassword === 'string' && newTemporaryPassword.trim() !== ''
    ? newTemporaryPassword
    : generateTemporaryPassword(16);

  const passwordHash = await hashPassword(plainTempPassword);
  const now = Date.now();

  const tx = sqlite.transaction(() => {
    const freshTarget = sqlite.prepare('SELECT id, role FROM users WHERE id = ?').get(targetUserId);
    if (!freshTarget) {
      throw new AppHttpError(404, 'User not found.', 'USER_NOT_FOUND');
    }
    if (isSuperAdminRole(freshTarget.role) && !isSuperAdminRole(actor?.role)) {
      throw new AppHttpError(
        403,
        'Only a Super Administrator can reset a Super Administrator password.',
        'FORBIDDEN_SUPER_ADMIN_ONLY',
      );
    }
    sqlite
      .prepare(
        `UPDATE users
         SET password_hash = ?, must_change_password = 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(passwordHash, now, targetUserId);
    sqlite.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(targetUserId);
  });

  tx.immediate();

  recordAuditLog({
    actorUserId,
    targetUserId,
    action: 'password_reset',
    details: { mustChangePassword: true, sessionsRevoked: true },
  });

  return {
    user: getUserById(targetUserId),
    temporaryPasswordOnce: plainTempPassword,
  };
}

export function deleteManagedUser({
  actorUserId,
  targetUserId,
  projectPolicy = 'reject',
  reassignToUserId = null,
} = {}) {
  if (actorUserId === targetUserId) {
    throw new AppHttpError(409, 'You cannot delete your own active administrator account.', 'SELF_DELETE_FORBIDDEN');
  }

  const { sqlite } = getDatabase();
  let candidateAssetPaths = [];
  let candidateThumbnailPaths = [];

  const tx = sqlite.transaction(() => {
    const actor = actorUserId
      ? sqlite.prepare('SELECT id, role, status FROM users WHERE id = ?').get(actorUserId)
      : null;
    if (actorUserId && (!actor || actor.status !== 'active' || !isAdminRole(actor.role))) {
      throw new AppHttpError(403, 'Administrator access required.', 'FORBIDDEN_ADMIN_ONLY');
    }

    const target = sqlite.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId);
    if (!target) {
      throw new AppHttpError(404, 'User not found.', 'USER_NOT_FOUND');
    }

    if (isSuperAdminRole(target.role) && !isSuperAdminRole(actor?.role)) {
      throw new AppHttpError(
        403,
        'Only a Super Administrator can delete a Super Administrator account.',
        'FORBIDDEN_SUPER_ADMIN_ONLY',
      );
    }

    if (isSuperAdminRole(target.role) && target.status === 'active') {
      const superCountRow = sqlite
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin' AND status = 'active'")
        .get();
      if (Number(superCountRow?.count ?? 0) <= 1) {
        throw new AppHttpError(409, 'Cannot delete the last active Super Administrator.', 'LAST_SUPER_ADMIN_PROTECTED');
      }
    }

    if (isAdminRole(target.role) && target.status === 'active') {
      const countRow = sqlite
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role IN ('admin', 'super_admin') AND status = 'active'")
        .get();
      if (Number(countRow?.count ?? 0) <= 1) {
        throw new AppHttpError(409, 'Cannot delete the last active administrator.', 'LAST_ADMIN_PROTECTED');
      }
    }

    const docCountRow = sqlite
      .prepare('SELECT COUNT(*) AS count FROM documents WHERE user_id = ?')
      .get(targetUserId);
    const ownedDocsCount = Number(docCountRow?.count ?? 0);

    if (ownedDocsCount > 0) {
      if (projectPolicy === 'reassign') {
        if (!reassignToUserId || reassignToUserId === targetUserId) {
          throw new AppHttpError(400, 'Please select another active user to receive projects.', 'INVALID_REASSIGN_TARGET');
        }
        const recipient = sqlite.prepare('SELECT id, status FROM users WHERE id = ?').get(reassignToUserId);
        if (!recipient || recipient.status !== 'active') {
          throw new AppHttpError(400, 'Reassignment target user must exist and be active.', 'INVALID_REASSIGN_TARGET');
        }

        // Ensure unique slugs on reassigned projects and folders
        const docsToMove = sqlite.prepare('SELECT id, slug, title FROM documents WHERE user_id = ?').all(targetUserId);
        for (const doc of docsToMove) {
          const conflict = sqlite
            .prepare('SELECT id FROM documents WHERE user_id = ? AND slug = ?')
            .get(reassignToUserId, doc.slug);
          const nextSlug = conflict
            ? `${doc.slug.slice(0, 40)}-${doc.id.slice(-6)}`
            : doc.slug;
          sqlite
            .prepare('UPDATE documents SET user_id = ?, slug = ? WHERE id = ?')
            .run(reassignToUserId, nextSlug, doc.id);
        }

        const foldersToMove = sqlite.prepare('SELECT id, slug FROM folders WHERE user_id = ?').all(targetUserId);
        for (const folder of foldersToMove) {
          const conflict = sqlite
            .prepare('SELECT id FROM folders WHERE user_id = ? AND slug = ?')
            .get(reassignToUserId, folder.slug);
          const nextSlug = conflict
            ? `${folder.slug.slice(0, 40)}-${folder.id.slice(-6)}`
            : folder.slug;
          sqlite
            .prepare('UPDATE folders SET user_id = ?, slug = ? WHERE id = ?')
            .run(reassignToUserId, nextSlug, folder.id);
        }

        sqlite.prepare('UPDATE assets SET user_id = ? WHERE user_id = ?').run(reassignToUserId, targetUserId);
      } else if (projectPolicy === 'purge') {
        const thumbRows = sqlite
          .prepare(
            `SELECT DISTINCT thumbnail_path AS thumbnailPath
             FROM documents
             WHERE user_id = ? AND thumbnail_path IS NOT NULL`,
          )
          .all(targetUserId);

        const assetRows = sqlite
          .prepare(
            `SELECT DISTINCT storage_path AS storagePath
             FROM assets
             WHERE user_id = ? OR document_id IN (SELECT id FROM documents WHERE user_id = ?)`,
          )
          .all(targetUserId, targetUserId);

        sqlite
          .prepare('DELETE FROM assets WHERE user_id = ? OR document_id IN (SELECT id FROM documents WHERE user_id = ?)')
          .run(targetUserId, targetUserId);
        sqlite.prepare('DELETE FROM documents WHERE user_id = ?').run(targetUserId);
        sqlite.prepare('DELETE FROM folders WHERE user_id = ?').run(targetUserId);

        // Keep only paths no longer referenced by any remaining row
        candidateAssetPaths = assetRows
          .map((r) => r.storagePath)
          .filter((sp) => {
            const ref = sqlite.prepare('SELECT COUNT(*) AS count FROM assets WHERE storage_path = ?').get(sp);
            return Number(ref?.count ?? 0) === 0;
          });

        candidateThumbnailPaths = thumbRows
          .map((r) => r.thumbnailPath)
          .filter((tp) => {
            const ref = sqlite.prepare('SELECT COUNT(*) AS count FROM documents WHERE thumbnail_path = ?').get(tp);
            return Number(ref?.count ?? 0) === 0;
          });
      } else {
        throw new AppHttpError(
          409,
          `User still owns ${ownedDocsCount} project(s). Select reassignment or explicit project deletion first.`,
          'USER_HAS_PROJECTS',
          { ownedDocsCount },
        );
      }
    } else {
      sqlite.prepare('DELETE FROM folders WHERE user_id = ?').run(targetUserId);
      sqlite.prepare('UPDATE assets SET user_id = NULL WHERE user_id = ?').run(targetUserId);
    }

    sqlite.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(targetUserId);
    sqlite.prepare('DELETE FROM users WHERE id = ?').run(targetUserId);
  });

  tx.immediate();

  // Safely unlink unreferenced asset & thumbnail files after DB commit with bounded retry & structured logging
  unlinkUnusedAssetPaths(candidateAssetPaths);
  unlinkUnusedThumbnailPaths(candidateThumbnailPaths);

  recordAuditLog({
    actorUserId,
    targetUserId: null,
    action: 'user_deleted',
    details: {
      deletedUserId: targetUserId,
      projectPolicy,
      reassignToUserId: projectPolicy === 'reassign' ? reassignToUserId : null,
    },
  });

  return { deleted: true, id: targetUserId };
}

export function listSuperAdminAccounts({ status = 'all', search = '' } = {}) {
  const { sqlite } = getDatabase();
  const safeStatus = status === 'active' || status === 'disabled' ? status : 'all';
  const cleanSearch = String(search ?? '').trim().slice(0, 120).toLowerCase();

  const clauses = ["role = 'super_admin'"];
  const params = [];

  if (safeStatus !== 'all') {
    clauses.push('status = ?');
    params.push(safeStatus);
  }
  if (cleanSearch) {
    const likePattern = `%${escapeLikePattern(cleanSearch)}%`;
    clauses.push(
      "(LOWER(username) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\' OR LOWER(display_name) LIKE ? ESCAPE '\\')",
    );
    params.push(likePattern, likePattern, likePattern);
  }

  const rows = sqlite
    .prepare(
      `SELECT
        id,
        username,
        email,
        display_name AS displayName,
        role,
        status,
        last_login_at AS lastLoginAt,
        created_at AS createdAt,
        updated_at AS updatedAt
       FROM users
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at ASC`,
    )
    .all(...params);

  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
    status: row.status,
    lastLoginAt: row.lastLoginAt ?? null,
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
  }));
}

export function listAdminPromotionCandidates({ status = 'all', search = '' } = {}) {
  const { sqlite } = getDatabase();
  const safeStatus = status === 'active' || status === 'disabled' ? status : 'all';
  const cleanSearch = String(search ?? '').trim().slice(0, 120).toLowerCase();

  const clauses = ["role = 'admin'"];
  const params = [];

  if (safeStatus !== 'all') {
    clauses.push('status = ?');
    params.push(safeStatus);
  }
  if (cleanSearch) {
    const likePattern = `%${escapeLikePattern(cleanSearch)}%`;
    clauses.push(
      "(LOWER(username) LIKE ? ESCAPE '\\' OR LOWER(email) LIKE ? ESCAPE '\\' OR LOWER(display_name) LIKE ? ESCAPE '\\')",
    );
    params.push(likePattern, likePattern, likePattern);
  }

  const rows = sqlite
    .prepare(
      `SELECT
        id,
        username,
        email,
        display_name AS displayName,
        role,
        status,
        last_login_at AS lastLoginAt,
        created_at AS createdAt,
        updated_at AS updatedAt
       FROM users
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at ASC`,
    )
    .all(...params);

  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.displayName,
    role: row.role,
    status: row.status,
    lastLoginAt: row.lastLoginAt ?? null,
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
  }));
}

function assertActiveSuperAdminActor(sqlite, actorUserId) {
  const actor = sqlite
    .prepare('SELECT id, username, role, status FROM users WHERE id = ?')
    .get(actorUserId);
  if (!actor || actor.status !== 'active' || !isSuperAdminRole(actor.role)) {
    throw new AppHttpError(
      403,
      'Only an active Super Administrator can manage Super Administrator accounts.',
      'FORBIDDEN_SUPER_ADMIN_ONLY',
    );
  }
  return actor;
}

export function promoteAdminToSuperAdmin({ actorUserId, targetUserId } = {}) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  let resultMeta = null;

  const tx = sqlite.transaction(() => {
    assertActiveSuperAdminActor(sqlite, actorUserId);

    const target = sqlite
      .prepare('SELECT id, username, role, status FROM users WHERE id = ?')
      .get(targetUserId);
    if (!target) {
      throw new AppHttpError(404, 'Target account not found.', 'USER_NOT_FOUND');
    }
    if (target.role === ROLES.SUPER_ADMIN) {
      throw new AppHttpError(409, 'This account is already a Super Administrator.', 'ALREADY_SUPER_ADMIN');
    }
    if (target.role !== ROLES.ADMIN) {
      throw new AppHttpError(
        400,
        'Only existing Admin accounts can be promoted to Super Administrator.',
        'PROMOTION_REQUIRES_ADMIN_ROLE',
      );
    }
    if (target.status !== 'active') {
      throw new AppHttpError(
        409,
        'Disabled Admin accounts must be activated before promoting to Super Administrator.',
        'TARGET_ACCOUNT_DISABLED',
      );
    }

    const updateRes = sqlite
      .prepare(
        `UPDATE users
         SET role = ?, updated_at = ?
         WHERE id = ? AND role = 'admin' AND status = 'active'`,
      )
      .run(ROLES.SUPER_ADMIN, now, targetUserId);
    if (updateRes.changes !== 1) {
      throw new AppHttpError(409, 'Target account was modified concurrently.', 'CONCURRENT_MODIFICATION');
    }

    const auditId = generateEntityId('aud');
    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, target_user_id, action, details_json, created_at)
         VALUES (?, ?, ?, 'super_admin_promoted', ?, ?)`,
      )
      .run(
        auditId,
        actorUserId,
        targetUserId,
        JSON.stringify({
          username: target.username,
          previousRole: target.role,
          nextRole: ROLES.SUPER_ADMIN,
        }),
        now,
      );

    resultMeta = { targetUserId };
  });

  tx.immediate();
  return getUserById(resultMeta.targetUserId);
}

export function demoteSuperAdminToAdmin({ actorUserId, targetUserId } = {}) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  let resultMeta = null;

  const tx = sqlite.transaction(() => {
    assertActiveSuperAdminActor(sqlite, actorUserId);

    if (actorUserId === targetUserId) {
      throw new AppHttpError(
        409,
        'You cannot demote your own Super Administrator account.',
        'SELF_DEMOTE_FORBIDDEN',
      );
    }

    const target = sqlite
      .prepare('SELECT id, username, role, status FROM users WHERE id = ?')
      .get(targetUserId);
    if (!target) {
      throw new AppHttpError(404, 'Target account not found.', 'USER_NOT_FOUND');
    }
    if (target.role !== ROLES.SUPER_ADMIN) {
      throw new AppHttpError(400, 'Target account is not a Super Administrator.', 'NOT_SUPER_ADMIN');
    }

    if (target.status === 'active') {
      const countRow = sqlite
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin' AND status = 'active'")
        .get();
      if (Number(countRow?.count ?? 0) <= 1) {
        throw new AppHttpError(
          409,
          'Cannot demote the last active Super Administrator.',
          'LAST_SUPER_ADMIN_PROTECTED',
        );
      }
    }

    const updateRes = sqlite
      .prepare(
        `UPDATE users
         SET role = ?, updated_at = ?
         WHERE id = ? AND role = 'super_admin'`,
      )
      .run(ROLES.ADMIN, now, targetUserId);
    if (updateRes.changes !== 1) {
      throw new AppHttpError(409, 'Target account was modified concurrently.', 'CONCURRENT_MODIFICATION');
    }

    const auditId = generateEntityId('aud');
    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, target_user_id, action, details_json, created_at)
         VALUES (?, ?, ?, 'super_admin_demoted', ?, ?)`,
      )
      .run(
        auditId,
        actorUserId,
        targetUserId,
        JSON.stringify({
          username: target.username,
          previousRole: target.role,
          nextRole: ROLES.ADMIN,
        }),
        now,
      );

    resultMeta = { targetUserId };
  });

  tx.immediate();
  return getUserById(resultMeta.targetUserId);
}

export function setSuperAdminStatus({ actorUserId, targetUserId, nextStatus } = {}) {
  const normalizedStatus = String(nextStatus || '').trim().toLowerCase();
  if (normalizedStatus !== 'active' && normalizedStatus !== 'disabled') {
    throw new AppHttpError(400, 'Status must be active or disabled.', 'INVALID_STATUS');
  }

  const { sqlite } = getDatabase();
  const now = Date.now();
  let resultMeta = null;

  const tx = sqlite.transaction(() => {
    assertActiveSuperAdminActor(sqlite, actorUserId);

    const target = sqlite
      .prepare('SELECT id, username, role, status FROM users WHERE id = ?')
      .get(targetUserId);
    if (!target) {
      throw new AppHttpError(404, 'Target account not found.', 'USER_NOT_FOUND');
    }
    if (target.role !== ROLES.SUPER_ADMIN) {
      throw new AppHttpError(400, 'Target account is not a Super Administrator.', 'NOT_SUPER_ADMIN');
    }
    if (target.status === normalizedStatus) {
      throw new AppHttpError(
        409,
        `Super Administrator account is already ${normalizedStatus}.`,
        'STATUS_UNCHANGED',
      );
    }

    if (normalizedStatus === 'disabled') {
      if (actorUserId === targetUserId) {
        throw new AppHttpError(
          409,
          'You cannot deactivate your own Super Administrator account.',
          'SELF_DISABLE_FORBIDDEN',
        );
      }
      const countRow = sqlite
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin' AND status = 'active'")
        .get();
      if (Number(countRow?.count ?? 0) <= 1) {
        throw new AppHttpError(
          409,
          'Cannot deactivate the last active Super Administrator.',
          'LAST_SUPER_ADMIN_PROTECTED',
        );
      }
    }

    const updateRes = sqlite
      .prepare(
        `UPDATE users
         SET status = ?, updated_at = ?
         WHERE id = ? AND role = 'super_admin' AND status = ?`,
      )
      .run(normalizedStatus, now, targetUserId, target.status);
    if (updateRes.changes !== 1) {
      throw new AppHttpError(409, 'Target account was modified concurrently.', 'CONCURRENT_MODIFICATION');
    }

    let sessionsRevoked = false;
    if (normalizedStatus === 'disabled') {
      sqlite.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(targetUserId);
      sessionsRevoked = true;
    }

    const auditId = generateEntityId('aud');
    const action = normalizedStatus === 'active' ? 'super_admin_activated' : 'super_admin_deactivated';
    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, target_user_id, action, details_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        auditId,
        actorUserId,
        targetUserId,
        action,
        JSON.stringify({
          username: target.username,
          previousStatus: target.status,
          nextStatus: normalizedStatus,
          sessionsRevoked,
        }),
        now,
      );

    resultMeta = { targetUserId };
  });

  tx.immediate();
  return getUserById(resultMeta.targetUserId);
}

