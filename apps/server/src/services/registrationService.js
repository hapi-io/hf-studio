import { getDatabase } from '../database/client.js';
import {
  AppHttpError,
  ROLES,
  cleanSingleLineInput,
  generateEntityId,
  hasHeaderControlChars,
  hashPassword,
  isSuperAdminRole,
  isValidEmail,
  isValidUsername,
  normalizeEmail,
  normalizeUsername,
} from '../security/crypto.js';
import { recordAuditLog } from './auditService.js';
import { getUserById } from './authService.js';

export function toPublicRegistrationRequest(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.displayName ?? row.display_name,
    status: row.status,
    reviewedByUserId: row.reviewedByUserId ?? row.reviewed_by_user_id ?? null,
    reviewedByUsername: row.reviewedByUsername ?? null,
    reviewedAt: row.reviewedAt ?? row.reviewed_at ?? null,
    reviewNote: row.reviewNote ?? row.review_note ?? null,
    approvedUserId: row.approvedUserId ?? row.approved_user_id ?? null,
    createdAt: Number(row.createdAt ?? row.created_at),
    updatedAt: Number(row.updatedAt ?? row.updated_at),
  };
}

export function getPendingRegistrationCount() {
  const { sqlite } = getDatabase();
  const row = sqlite
    .prepare("SELECT COUNT(*) AS count FROM registration_requests WHERE status = 'pending'")
    .get();
  return Number(row?.count ?? 0);
}

export async function submitRegistrationRequest({
  username,
  email,
  displayName,
  password,
  confirmPassword,
  ipAddress = null,
  userAgent = null,
} = {}) {
  if (
    typeof username !== 'string'
    || typeof email !== 'string'
    || typeof displayName !== 'string'
    || typeof password !== 'string'
    || typeof confirmPassword !== 'string'
  ) {
    throw new AppHttpError(400, 'Please fill in all required registration fields.', 'INVALID_REGISTRATION_PAYLOAD');
  }

  if (
    hasHeaderControlChars(username)
    || hasHeaderControlChars(email)
    || hasHeaderControlChars(displayName)
  ) {
    throw new AppHttpError(400, 'Input contains invalid characters.', 'INVALID_CHARACTERS');
  }

  const normUsername = normalizeUsername(username);
  const normEmail = normalizeEmail(email);
  const cleanDisplayName = cleanSingleLineInput(displayName, 80);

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

  if (cleanDisplayName.length < 2 || cleanDisplayName.length > 80) {
    throw new AppHttpError(
      400,
      'Display name must be between 2 and 80 characters.',
      'INVALID_DISPLAY_NAME',
    );
  }

  if (password !== confirmPassword) {
    throw new AppHttpError(400, 'Password and Confirm Password do not match.', 'PASSWORD_MISMATCH');
  }

  const passwordHash = await hashPassword(password);
  const { sqlite } = getDatabase();
  const now = Date.now();
  const requestId = generateEntityId('reg');

  const tx = sqlite.transaction(() => {
    const existingUsername = sqlite
      .prepare('SELECT id FROM users WHERE username = ?')
      .get(normUsername);
    const pendingUsername = sqlite
      .prepare("SELECT id FROM registration_requests WHERE status = 'pending' AND username = ?")
      .get(normUsername);

    if (existingUsername || pendingUsername) {
      throw new AppHttpError(
        409,
        'That username is already registered or awaiting approval. Please choose a different username.',
        'USERNAME_UNAVAILABLE',
      );
    }

    const existingEmail = sqlite
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(normEmail);
    const pendingEmail = sqlite
      .prepare("SELECT id FROM registration_requests WHERE status = 'pending' AND email = ?")
      .get(normEmail);

    if (existingEmail || pendingEmail) {
      throw new AppHttpError(
        409,
        'That email address is already registered or awaiting approval. Please use a different email address.',
        'EMAIL_UNAVAILABLE',
      );
    }

    try {
      sqlite
        .prepare(
          `INSERT INTO registration_requests (
            id, username, email, display_name, password_hash, status,
            submitted_ip, submitted_user_agent, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
        )
        .run(
          requestId,
          normUsername,
          normEmail,
          cleanDisplayName,
          passwordHash,
          ipAddress ? String(ipAddress).slice(0, 64) : null,
          userAgent ? String(userAgent).slice(0, 240) : null,
          now,
          now,
        );
    } catch (err) {
      if (String(err?.code || '').startsWith('SQLITE_CONSTRAINT')) {
        throw new AppHttpError(
          409,
          'That username or email is already awaiting approval. Please choose different credentials.',
          'IDENTIFIER_UNAVAILABLE',
        );
      }
      throw err;
    }
  });

  tx.immediate();

  recordAuditLog({
    action: 'registration_requested',
    details: {
      requestId,
      username: normUsername,
      status: 'pending',
    },
  });

  return getRegistrationRequestDetail(requestId);
}

export function listRegistrationRequests({ status = 'pending', search = '' } = {}) {
  const { sqlite } = getDatabase();
  const allowedStatuses = new Set(['pending', 'approved', 'rejected', 'all']);
  const safeStatus = allowedStatuses.has(status) ? status : 'pending';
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
      "(LOWER(r.username) LIKE ? ESCAPE '\\' OR LOWER(r.email) LIKE ? ESCAPE '\\' OR LOWER(r.display_name) LIKE ? ESCAPE '\\')",
    );
    params.push(likePattern, likePattern, likePattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = sqlite
    .prepare(
      `SELECT
        r.id,
        r.username,
        r.email,
        r.display_name AS displayName,
        r.status,
        r.reviewed_by_user_id AS reviewedByUserId,
        reviewer.username AS reviewedByUsername,
        r.reviewed_at AS reviewedAt,
        r.review_note AS reviewNote,
        r.approved_user_id AS approvedUserId,
        r.created_at AS createdAt,
        r.updated_at AS updatedAt
       FROM registration_requests r
       LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by_user_id
       ${whereSql}
       ORDER BY
         CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END ASC,
         r.created_at DESC`,
    )
    .all(...params);

  return rows.map(toPublicRegistrationRequest);
}

export function getRegistrationRequestDetail(requestId) {
  const { sqlite } = getDatabase();
  const row = sqlite
    .prepare(
      `SELECT
        r.id,
        r.username,
        r.email,
        r.display_name AS displayName,
        r.status,
        r.reviewed_by_user_id AS reviewedByUserId,
        reviewer.username AS reviewedByUsername,
        r.reviewed_at AS reviewedAt,
        r.review_note AS reviewNote,
        r.approved_user_id AS approvedUserId,
        r.created_at AS createdAt,
        r.updated_at AS updatedAt
       FROM registration_requests r
       LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by_user_id
       WHERE r.id = ?`,
    )
    .get(requestId);
  return toPublicRegistrationRequest(row);
}

export function approveRegistrationRequest({
  actorUserId,
  requestId,
} = {}) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  const newUserId = generateEntityId('usr');
  let approvedUsername = '';

  const tx = sqlite.transaction(() => {
    const actor = sqlite
      .prepare('SELECT id, role, status FROM users WHERE id = ?')
      .get(actorUserId);
    if (!actor || actor.status !== 'active' || !isSuperAdminRole(actor.role)) {
      throw new AppHttpError(
        403,
        'Only an active Super Administrator can approve registration requests.',
        'FORBIDDEN_SUPER_ADMIN_ONLY',
      );
    }

    const reqRow = sqlite
      .prepare('SELECT * FROM registration_requests WHERE id = ?')
      .get(requestId);
    if (!reqRow) {
      throw new AppHttpError(404, 'Registration request not found.', 'REQUEST_NOT_FOUND');
    }
    if (reqRow.status !== 'pending') {
      throw new AppHttpError(
        409,
        `This registration request was already ${reqRow.status}.`,
        'REQUEST_ALREADY_PROCESSED',
      );
    }

    if (typeof reqRow.password_hash !== 'string' || !reqRow.password_hash.startsWith('scrypt$')) {
      throw new AppHttpError(409, 'Registration request credentials are no longer valid.', 'INVALID_CREDENTIALS_STATE');
    }

    const dup = sqlite
      .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
      .get(reqRow.username, reqRow.email);
    if (dup) {
      throw new AppHttpError(
        409,
        'An active or existing account already uses this username or email.',
        'DUPLICATE_USER',
      );
    }

    sqlite
      .prepare(
        `INSERT INTO users (
          id, username, email, display_name, role, status, password_hash,
          must_change_password, last_login_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'active', ?, 0, NULL, ?, ?)`,
      )
      .run(
        newUserId,
        reqRow.username,
        reqRow.email,
        reqRow.display_name,
        ROLES.USER,
        reqRow.password_hash,
        now,
        now,
      );

    const updateRes = sqlite
      .prepare(
        `UPDATE registration_requests
         SET status = 'approved',
             reviewed_by_user_id = ?,
             reviewed_at = ?,
             approved_user_id = ?,
             password_hash = '[CONSUMED]',
             updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(actorUserId, now, newUserId, now, requestId);

    if (updateRes.changes !== 1) {
      throw new AppHttpError(409, 'Registration request was modified concurrently.', 'REQUEST_CONFLICT');
    }

    approvedUsername = reqRow.username;
  });

  tx.immediate();

  recordAuditLog({
    actorUserId,
    targetUserId: newUserId,
    action: 'registration_approved',
    details: {
      requestId,
      username: approvedUsername,
      assignedRole: ROLES.USER,
    },
  });

  return {
    request: getRegistrationRequestDetail(requestId),
    user: getUserById(newUserId),
  };
}

export function rejectRegistrationRequest({
  actorUserId,
  requestId,
  reviewNote = '',
} = {}) {
  const { sqlite } = getDatabase();
  const now = Date.now();
  const cleanNote = cleanSingleLineInput(reviewNote || '', 300) || null;
  let rejectedUsername = '';

  const tx = sqlite.transaction(() => {
    const actor = sqlite
      .prepare('SELECT id, role, status FROM users WHERE id = ?')
      .get(actorUserId);
    if (!actor || actor.status !== 'active' || !isSuperAdminRole(actor.role)) {
      throw new AppHttpError(
        403,
        'Only an active Super Administrator can reject registration requests.',
        'FORBIDDEN_SUPER_ADMIN_ONLY',
      );
    }

    const reqRow = sqlite
      .prepare('SELECT id, username, status FROM registration_requests WHERE id = ?')
      .get(requestId);
    if (!reqRow) {
      throw new AppHttpError(404, 'Registration request not found.', 'REQUEST_NOT_FOUND');
    }
    if (reqRow.status !== 'pending') {
      throw new AppHttpError(
        409,
        `This registration request was already ${reqRow.status}.`,
        'REQUEST_ALREADY_PROCESSED',
      );
    }

    const updateRes = sqlite
      .prepare(
        `UPDATE registration_requests
         SET status = 'rejected',
             reviewed_by_user_id = ?,
             reviewed_at = ?,
             review_note = ?,
             password_hash = '[SCRUBBED]',
             updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(actorUserId, now, cleanNote, now, requestId);

    if (updateRes.changes !== 1) {
      throw new AppHttpError(409, 'Registration request was modified concurrently.', 'REQUEST_CONFLICT');
    }

    rejectedUsername = reqRow.username;
  });

  tx.immediate();

  recordAuditLog({
    actorUserId,
    action: 'registration_rejected',
    details: {
      requestId,
      username: rejectedUsername,
      identifierReleased: true,
    },
  });

  return getRegistrationRequestDetail(requestId);
}
