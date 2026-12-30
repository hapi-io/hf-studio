import crypto from 'node:crypto';
import { getDatabase } from '../database/client.js';
import {
  AppHttpError,
  generateEntityId,
  hasHeaderControlChars,
  hashPassword,
  isAdminRole,
  isSuperAdminRole,
  isValidEmail,
  normalizeEmail,
  sha256Hex,
} from '../security/crypto.js';
import { recordAuditLog } from './auditService.js';

export const PASSWORD_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (Stage 19.8)
const RECOVERY_TOKEN_BYTES = 32; // 256-bit cryptographic entropy

function deriveEffectiveLinkStatus(row, now = Date.now()) {
  if (!row) return 'none';
  if (row.status === 'completed') return 'used';
  if (row.status === 'superseded') return 'superseded';
  if (row.status === 'cancelled') return 'cancelled';
  if (row.status === 'expired') return 'expired';
  if (row.status === 'link_generated') {
    if (row.usedAt ?? row.used_at) return 'used';
    if (row.invalidatedAt ?? row.invalidated_at) return 'invalidated';
    const expiresAt = Number(row.tokenExpiresAt ?? row.token_expires_at ?? 0);
    if (!expiresAt || expiresAt <= now) return 'expired';
    return 'active';
  }
  return 'not_generated';
}

function toPublicRecoveryRequest(row, now = Date.now()) {
  if (!row) return null;
  const userStatus = row.userStatus ?? row.user_status ?? 'unknown';
  const userRole = row.userRole ?? row.user_role ?? 'user';
  const rawExpires = row.tokenExpiresAt ?? row.token_expires_at;
  const tokenExpiresAt = rawExpires !== null && rawExpires !== undefined ? Number(rawExpires) : null;
  const linkStatus = deriveEffectiveLinkStatus(row, now);
  const effectiveStatus = row.status === 'link_generated' && linkStatus === 'expired'
    ? 'expired'
    : row.status;

  return {
    id: row.id,
    userId: row.userId ?? row.user_id,
    username: row.username ?? '',
    email: row.email ?? row.requestedEmail ?? row.requested_email ?? '',
    displayName: row.displayName ?? row.display_name ?? '',
    userRole,
    userStatus,
    status: effectiveStatus,
    linkStatus,
    hasActiveTokenHash: Boolean(row.hasTokenHash ?? row.token_hash),
    tokenExpiresAt,
    tokenGeneratedAt: row.tokenGeneratedAt ?? row.token_generated_at ?? null,
    tokenGeneratedByUsername: row.tokenGeneratedByUsername ?? null,
    usedAt: row.usedAt ?? row.used_at ?? null,
    invalidatedAt: row.invalidatedAt ?? row.invalidated_at ?? null,
    invalidationReason: row.invalidationReason ?? row.invalidation_reason ?? null,
    createdAt: Number(row.createdAt ?? row.created_at),
    updatedAt: Number(row.updatedAt ?? row.updated_at),
    canGenerateLink:
      userStatus === 'active'
      && (effectiveStatus === 'pending' || effectiveStatus === 'link_generated'),
  };
}

export function getActivePasswordRecoveryCount() {
  const { sqlite } = getDatabase();
  const row = sqlite
    .prepare(
      `SELECT COUNT(*) AS count
       FROM password_recovery_requests r
       INNER JOIN users u ON u.id = r.user_id
       WHERE r.status IN ('pending', 'link_generated')
         AND u.status = 'active'
         AND (r.status = 'pending' OR r.token_expires_at > ?)`,
    )
    .get(Date.now());
  return Number(row?.count ?? 0);
}

export function expireStalePasswordRecoveryRequests(now = Date.now()) {
  const { sqlite } = getDatabase();
  sqlite
    .prepare(
      `UPDATE password_recovery_requests
       SET status = 'expired',
           token_hash = NULL,
           invalidated_at = COALESCE(invalidated_at, ?),
           invalidation_reason = COALESCE(invalidation_reason, 'expired'),
           updated_at = ?
       WHERE status = 'link_generated'
         AND used_at IS NULL
         AND token_expires_at IS NOT NULL
         AND token_expires_at <= ?`,
    )
    .run(now, now, now);
}

export function submitPasswordRecoveryRequest({
  email,
  ipAddress = null,
  userAgent = null,
} = {}) {
  if (typeof email !== 'string' || hasHeaderControlChars(email)) {
    throw new AppHttpError(400, 'Please enter a valid email address.', 'INVALID_EMAIL');
  }

  const normEmail = normalizeEmail(email);
  if (!isValidEmail(normEmail)) {
    throw new AppHttpError(400, 'Please enter a valid email address.', 'INVALID_EMAIL');
  }

  const { sqlite } = getDatabase();
  const now = Date.now();
  expireStalePasswordRecoveryRequests(now);

  // Constant-style lookup: never reveal whether the email exists, is disabled, or is pending registration.
  const userRow = sqlite
    .prepare('SELECT id, email, status FROM users WHERE email = ?')
    .get(normEmail);

  if (!userRow || userRow.status !== 'active') {
    // Perform lightweight uniform hashing work and return generic accepted response.
    sha256Hex(`recovery-noop:${normEmail}:${now}`);
    return {
      accepted: true,
      message: 'If an eligible account matches that email address, a recovery request has been logged for administrator review.',
    };
  }

  const requestId = generateEntityId('pwr');

  const tx = sqlite.transaction(() => {
    const freshUser = sqlite
      .prepare('SELECT id, email, status FROM users WHERE id = ?')
      .get(userRow.id);
    if (!freshUser || freshUser.status !== 'active') {
      return;
    }

    // Invalidate any previous active recovery requests/tokens for this user.
    sqlite
      .prepare(
        `UPDATE password_recovery_requests
         SET status = 'superseded',
             token_hash = NULL,
             token_expires_at = NULL,
             invalidated_at = ?,
             invalidation_reason = 'superseded',
             updated_at = ?
         WHERE user_id = ?
           AND status IN ('pending', 'link_generated')`,
      )
      .run(now, now, freshUser.id);

    sqlite
      .prepare(
        `INSERT INTO password_recovery_requests (
          id, user_id, requested_email, status, token_hash, token_expires_at,
          submitted_ip, submitted_user_agent, created_at, updated_at
        ) VALUES (?, ?, ?, 'pending', NULL, NULL, ?, ?, ?, ?)`,
      )
      .run(
        requestId,
        freshUser.id,
        freshUser.email,
        ipAddress ? String(ipAddress).slice(0, 64) : null,
        userAgent ? String(userAgent).slice(0, 240) : null,
        now,
        now,
      );

    const auditId = generateEntityId('aud');
    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, target_user_id, action, details_json, created_at)
         VALUES (?, NULL, ?, 'password_recovery_requested', ?, ?)`,
      )
      .run(
        auditId,
        freshUser.id,
        JSON.stringify({ requestId, source: 'public_forgot_password' }),
        now,
      );
  });

  tx.immediate();

  return {
    accepted: true,
    message: 'If an eligible account matches that email address, a recovery request has been logged for administrator review.',
  };
}

export function listPasswordRecoveryRequests({ status = 'all', search = '' } = {}) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  expireStalePasswordRecoveryRequests(now);

  const allowedStatuses = new Set(['all', 'pending', 'link_generated', 'completed', 'expired', 'superseded', 'cancelled']);
  const safeStatus = allowedStatuses.has(status) ? status : 'all';
  const cleanSearch = String(search ?? '').trim().slice(0, 120).toLowerCase();

  const clauses = [];
  const params = [];

  if (safeStatus !== 'all') {
    clauses.push('r.status = ?');
    params.push(safeStatus);
  }
  if (cleanSearch) {
    const likePattern = `%${cleanSearch.replace(/[\\%_]/g, '\\$&')}%`;
    clauses.push(
      "(LOWER(u.username) LIKE ? ESCAPE '\\' OR LOWER(u.email) LIKE ? ESCAPE '\\' OR LOWER(r.requested_email) LIKE ? ESCAPE '\\' OR LOWER(u.display_name) LIKE ? ESCAPE '\\')",
    );
    params.push(likePattern, likePattern, likePattern, likePattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = sqlite
    .prepare(
      `SELECT
        r.id,
        r.user_id AS userId,
        r.requested_email AS requestedEmail,
        r.status,
        CASE WHEN r.token_hash IS NOT NULL THEN 1 ELSE 0 END AS hasTokenHash,
        r.token_expires_at AS tokenExpiresAt,
        r.token_generated_at AS tokenGeneratedAt,
        gen.username AS tokenGeneratedByUsername,
        r.used_at AS usedAt,
        r.invalidated_at AS invalidatedAt,
        r.invalidation_reason AS invalidationReason,
        r.created_at AS createdAt,
        r.updated_at AS updatedAt,
        u.username,
        u.email,
        u.display_name AS displayName,
        u.role AS userRole,
        u.status AS userStatus
       FROM password_recovery_requests r
       INNER JOIN users u ON u.id = r.user_id
       LEFT JOIN users gen ON gen.id = r.token_generated_by_user_id
       ${whereSql}
       ORDER BY
         CASE
           WHEN r.status = 'pending' THEN 0
           WHEN r.status = 'link_generated' THEN 1
           ELSE 2
         END ASC,
         r.created_at DESC`,
    )
    .all(...params);

  return rows.map((row) => toPublicRecoveryRequest(row, now));
}

export function getPasswordRecoveryRequestDetail(requestId) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  expireStalePasswordRecoveryRequests(now);

  const row = sqlite
    .prepare(
      `SELECT
        r.id,
        r.user_id AS userId,
        r.requested_email AS requestedEmail,
        r.status,
        CASE WHEN r.token_hash IS NOT NULL THEN 1 ELSE 0 END AS hasTokenHash,
        r.token_expires_at AS tokenExpiresAt,
        r.token_generated_at AS tokenGeneratedAt,
        gen.username AS tokenGeneratedByUsername,
        r.used_at AS usedAt,
        r.invalidated_at AS invalidatedAt,
        r.invalidation_reason AS invalidationReason,
        r.created_at AS createdAt,
        r.updated_at AS updatedAt,
        u.username,
        u.email,
        u.display_name AS displayName,
        u.role AS userRole,
        u.status AS userStatus
       FROM password_recovery_requests r
       INNER JOIN users u ON u.id = r.user_id
       LEFT JOIN users gen ON gen.id = r.token_generated_by_user_id
       WHERE r.id = ?`,
    )
    .get(requestId);

  return toPublicRecoveryRequest(row, now);
}

export function generatePasswordRecoveryLink({
  actorUserId,
  requestId,
  baseUrl,
  ttlMs = PASSWORD_RECOVERY_TTL_MS,
} = {}) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  expireStalePasswordRecoveryRequests(now);

  const safeTtlMs = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0
    ? Math.min(24 * 60 * 60 * 1000, Number(ttlMs))
    : PASSWORD_RECOVERY_TTL_MS;
  const rawToken = crypto.randomBytes(RECOVERY_TOKEN_BYTES).toString('base64url');
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = now + safeTtlMs;

  const tx = sqlite.transaction(() => {
    const actor = sqlite
      .prepare('SELECT id, username, role, status FROM users WHERE id = ?')
      .get(actorUserId);
    if (!actor || actor.status !== 'active' || !isAdminRole(actor.role)) {
      throw new AppHttpError(403, 'Administrator access required.', 'FORBIDDEN_ADMIN_ONLY');
    }

    const reqRow = sqlite
      .prepare(
        `SELECT r.id, r.user_id, r.status, u.role AS userRole, u.status AS userStatus, u.username
         FROM password_recovery_requests r
         INNER JOIN users u ON u.id = r.user_id
         WHERE r.id = ?`,
      )
      .get(requestId);
    if (!reqRow) {
      throw new AppHttpError(404, 'Password recovery request not found.', 'REQUEST_NOT_FOUND');
    }

    if (isSuperAdminRole(reqRow.userRole) && !isSuperAdminRole(actor.role)) {
      throw new AppHttpError(
        403,
        'Only a Super Administrator can generate a recovery link for a Super Administrator account.',
        'FORBIDDEN_SUPER_ADMIN_ONLY',
      );
    }

    if (reqRow.userStatus !== 'active') {
      throw new AppHttpError(
        409,
        'Recovery links cannot be generated for disabled accounts.',
        'ACCOUNT_NOT_ELIGIBLE',
      );
    }

    if (reqRow.status !== 'pending' && reqRow.status !== 'link_generated') {
      throw new AppHttpError(
        409,
        `This recovery request is already ${reqRow.status} and cannot generate a new link.`,
        'REQUEST_NOT_ELIGIBLE',
      );
    }

    // Supersede any other active recovery request/token for this user.
    sqlite
      .prepare(
        `UPDATE password_recovery_requests
         SET status = 'superseded',
             token_hash = NULL,
             token_expires_at = NULL,
             invalidated_at = ?,
             invalidation_reason = 'superseded',
             updated_at = ?
         WHERE user_id = ?
           AND id != ?
           AND status IN ('pending', 'link_generated')`,
      )
      .run(now, now, reqRow.user_id, requestId);

    const updateRes = sqlite
      .prepare(
        `UPDATE password_recovery_requests
         SET status = 'link_generated',
             token_hash = ?,
             token_expires_at = ?,
             token_generated_by_user_id = ?,
             token_generated_at = ?,
             invalidated_at = NULL,
             invalidation_reason = NULL,
             updated_at = ?
         WHERE id = ?
           AND status IN ('pending', 'link_generated')`,
      )
      .run(tokenHash, expiresAt, actorUserId, now, now, requestId);

    if (updateRes.changes !== 1) {
      throw new AppHttpError(409, 'Recovery request was modified concurrently.', 'REQUEST_CONFLICT');
    }

    const auditId = generateEntityId('aud');
    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, target_user_id, action, details_json, created_at)
         VALUES (?, ?, ?, 'password_recovery_link_generated', ?, ?)`,
      )
      .run(
        auditId,
        actorUserId,
        reqRow.user_id,
        JSON.stringify({
          requestId,
          username: reqRow.username,
          expiresAt,
          ttlMinutes: Math.round(safeTtlMs / 60000),
        }),
        now,
      );
  });

  tx.immediate();

  const normalizedBase = typeof baseUrl === 'string' && baseUrl.trim()
    ? baseUrl.trim().replace(/\/+$/, '')
    : '';
  const recoveryUrl = `${normalizedBase}/reset-password?token=${encodeURIComponent(rawToken)}`;

  return {
    request: getPasswordRecoveryRequestDetail(requestId),
    recoveryUrlOnce: recoveryUrl,
    expiresAt,
  };
}

export function verifyPasswordRecoveryToken(rawToken) {
  if (typeof rawToken !== 'string' || rawToken.trim().length < 24 || rawToken.length > 256) {
    return { valid: false, reason: 'invalid' };
  }

  const { sqlite } = getDatabase();
  const now = Date.now();
  const tokenHash = sha256Hex(rawToken.trim());

  const row = sqlite
    .prepare(
      `SELECT
        r.id AS requestId,
        r.user_id AS userId,
        r.status,
        r.token_expires_at AS tokenExpiresAt,
        r.used_at AS usedAt,
        r.invalidated_at AS invalidatedAt,
        u.email,
        u.status AS userStatus
       FROM password_recovery_requests r
       INNER JOIN users u ON u.id = r.user_id
       WHERE r.token_hash = ?`,
    )
    .get(tokenHash);

  if (!row) {
    return { valid: false, reason: 'invalid' };
  }
  if (row.usedAt || row.status === 'completed') {
    return { valid: false, reason: 'used' };
  }
  if (row.invalidatedAt || row.status !== 'link_generated') {
    return { valid: false, reason: 'invalid' };
  }
  if (!row.tokenExpiresAt || Number(row.tokenExpiresAt) <= now) {
    sqlite
      .prepare(
        `UPDATE password_recovery_requests
         SET status = 'expired',
             token_hash = NULL,
             invalidated_at = ?,
             invalidation_reason = 'expired',
             updated_at = ?
         WHERE id = ? AND status = 'link_generated'`,
      )
      .run(now, now, row.requestId);
    return { valid: false, reason: 'expired' };
  }
  if (row.userStatus !== 'active') {
    return { valid: false, reason: 'ineligible' };
  }

  return {
    valid: true,
    requestId: row.requestId,
    userId: row.userId,
    email: row.email,
    expiresAt: Number(row.tokenExpiresAt),
  };
}

export async function completePasswordRecovery({
  rawToken,
  newPassword,
  confirmPassword,
} = {}) {
  if (typeof rawToken !== 'string' || rawToken.trim().length < 24 || rawToken.length > 256) {
    throw new AppHttpError(400, 'This password recovery link is invalid or expired.', 'RECOVERY_TOKEN_INVALID');
  }

  if (typeof newPassword !== 'string' || typeof confirmPassword !== 'string') {
    throw new AppHttpError(400, 'Please enter and confirm your new password.', 'INVALID_PASSWORD');
  }

  if (newPassword !== confirmPassword) {
    throw new AppHttpError(400, 'New password and confirmation do not match.', 'PASSWORD_MISMATCH');
  }

  // Validate token before performing scrypt hashing so invalid/expired tokens fail cleanly.
  const precheck = verifyPasswordRecoveryToken(rawToken);
  if (!precheck.valid) {
    throw new AppHttpError(
      400,
      precheck.reason === 'expired'
        ? 'This password recovery link has expired. Please request a new one.'
        : 'This password recovery link is invalid or has already been used.',
      precheck.reason === 'expired' ? 'RECOVERY_TOKEN_EXPIRED' : 'RECOVERY_TOKEN_INVALID',
    );
  }

  const newPasswordHash = await hashPassword(newPassword);
  const { sqlite } = getDatabase();
  const now = Date.now();
  const tokenHash = sha256Hex(rawToken.trim());
  let completedUserId = null;

  const tx = sqlite.transaction(() => {
    const reqRow = sqlite
      .prepare(
        `SELECT
          r.id,
          r.user_id,
          r.status,
          r.token_expires_at,
          r.used_at,
          r.invalidated_at,
          u.status AS userStatus
         FROM password_recovery_requests r
         INNER JOIN users u ON u.id = r.user_id
         WHERE r.token_hash = ?`,
      )
      .get(tokenHash);

    if (!reqRow || reqRow.used_at || reqRow.invalidated_at || reqRow.status !== 'link_generated') {
      throw new AppHttpError(
        400,
        'This password recovery link is invalid or has already been used.',
        'RECOVERY_TOKEN_INVALID',
      );
    }

    if (!reqRow.token_expires_at || Number(reqRow.token_expires_at) <= now) {
      sqlite
        .prepare(
          `UPDATE password_recovery_requests
           SET status = 'expired',
               token_hash = NULL,
               invalidated_at = ?,
               invalidation_reason = 'expired',
               updated_at = ?
           WHERE id = ? AND status = 'link_generated'`,
        )
        .run(now, now, reqRow.id);
      throw new AppHttpError(
        400,
        'This password recovery link has expired. Please request a new one.',
        'RECOVERY_TOKEN_EXPIRED',
      );
    }

    if (reqRow.userStatus !== 'active') {
      throw new AppHttpError(
        403,
        'This account is not eligible for password recovery.',
        'ACCOUNT_NOT_ELIGIBLE',
      );
    }

    // Consume this token atomically (strict single-use guarantee).
    const consumeRes = sqlite
      .prepare(
        `UPDATE password_recovery_requests
         SET status = 'completed',
             used_at = ?,
             token_hash = NULL,
             token_expires_at = NULL,
             updated_at = ?
         WHERE id = ?
           AND status = 'link_generated'
           AND token_hash = ?
           AND used_at IS NULL
           AND invalidated_at IS NULL
           AND token_expires_at > ?`,
      )
      .run(now, now, reqRow.id, tokenHash, now);

    if (consumeRes.changes !== 1) {
      throw new AppHttpError(
        409,
        'This password recovery link has already been used or invalidated.',
        'RECOVERY_TOKEN_CONFLICT',
      );
    }

    // Invalidate all other active recovery requests/tokens for this user.
    sqlite
      .prepare(
        `UPDATE password_recovery_requests
         SET status = 'superseded',
             token_hash = NULL,
             token_expires_at = NULL,
             invalidated_at = ?,
             invalidation_reason = 'password_changed',
             updated_at = ?
         WHERE user_id = ?
           AND id != ?
           AND status IN ('pending', 'link_generated')`,
      )
      .run(now, now, reqRow.user_id, reqRow.id);

    // Update password ONLY; do not modify role, status, or user documents.
    sqlite
      .prepare(
        `UPDATE users
         SET password_hash = ?,
             must_change_password = 0,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(newPasswordHash, now, reqRow.user_id);

    // Revoke all active sessions for this user.
    sqlite.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(reqRow.user_id);

    const auditId = generateEntityId('aud');
    sqlite
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, target_user_id, action, details_json, created_at)
         VALUES (?, ?, ?, 'password_recovery_completed', ?, ?)`,
      )
      .run(
        auditId,
        reqRow.user_id,
        reqRow.user_id,
        JSON.stringify({
          requestId: reqRow.id,
          sessionsRevoked: true,
          otherTokensInvalidated: true,
        }),
        now,
      );

    completedUserId = reqRow.user_id;
  });

  tx.immediate();

  return {
    completed: true,
    userId: completedUserId,
  };
}
