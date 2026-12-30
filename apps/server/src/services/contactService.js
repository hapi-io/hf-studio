import { getDatabase } from '../database/client.js';
import {
  AppHttpError,
  cleanMultiLineInput,
  cleanSingleLineInput,
  generateEntityId,
  hasHeaderControlChars,
  isSuperAdminRole,
  isValidEmail,
  normalizeEmail,
  sha256Hex,
} from '../security/crypto.js';
import { recordAuditLog } from './auditService.js';

const DUPLICATE_MESSAGE_WINDOW_MS = 15 * 60 * 1000;

export function toPublicContactMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    senderName: row.senderName ?? row.sender_name,
    senderEmail: row.senderEmail ?? row.sender_email,
    subject: row.subject,
    message: row.message,
    status: row.status,
    readByUserId: row.readByUserId ?? row.read_by_user_id ?? null,
    readByUsername: row.readByUsername ?? null,
    readAt: row.readAt ?? row.read_at ?? null,
    createdAt: Number(row.createdAt ?? row.created_at),
    updatedAt: Number(row.updatedAt ?? row.updated_at),
  };
}

export function getUnreadContactMessageCount() {
  const { sqlite } = getDatabase();
  const row = sqlite
    .prepare("SELECT COUNT(*) AS count FROM contact_messages WHERE status = 'unread'")
    .get();
  return Number(row?.count ?? 0);
}

export function submitContactMessage({
  name,
  email,
  subject,
  message,
  ipAddress = null,
  userAgent = null,
} = {}) {
  if (
    typeof name !== 'string'
    || typeof email !== 'string'
    || typeof subject !== 'string'
    || typeof message !== 'string'
  ) {
    throw new AppHttpError(400, 'Please fill in all required message fields.', 'INVALID_CONTACT_PAYLOAD');
  }

  if (hasHeaderControlChars(name) || hasHeaderControlChars(email) || hasHeaderControlChars(subject)) {
    throw new AppHttpError(400, 'Input contains invalid control characters.', 'INVALID_CHARACTERS');
  }

  const cleanName = cleanSingleLineInput(name, 100);
  const normEmail = normalizeEmail(email);
  const cleanSubject = cleanSingleLineInput(subject, 160);
  const cleanMessage = cleanMultiLineInput(message, 4000);

  if (cleanName.length < 2 || cleanName.length > 100) {
    throw new AppHttpError(400, 'Your name must be between 2 and 100 characters.', 'INVALID_SENDER_NAME');
  }
  if (!isValidEmail(normEmail)) {
    throw new AppHttpError(400, 'Please enter a valid email address.', 'INVALID_EMAIL');
  }
  if (cleanSubject.length < 2 || cleanSubject.length > 160) {
    throw new AppHttpError(400, 'Subject must be between 2 and 160 characters.', 'INVALID_SUBJECT');
  }
  if (cleanMessage.length < 10 || cleanMessage.length > 4000) {
    throw new AppHttpError(400, 'Message must be between 10 and 4,000 characters.', 'INVALID_MESSAGE');
  }

  const contentHash = sha256Hex(
    `${normEmail}\n${cleanSubject.toLowerCase()}\n${cleanMessage.toLowerCase()}`,
  );

  const { sqlite } = getDatabase();
  const now = Date.now();
  const cutoff = now - DUPLICATE_MESSAGE_WINDOW_MS;
  const messageId = generateEntityId('msg');

  const tx = sqlite.transaction(() => {
    const duplicate = sqlite
      .prepare('SELECT id FROM contact_messages WHERE content_hash = ? AND created_at >= ? LIMIT 1')
      .get(contentHash, cutoff);

    if (duplicate) {
      throw new AppHttpError(
        429,
        'An identical message was already submitted recently. Please wait before sending again.',
        'DUPLICATE_SUBMISSION',
      );
    }

    sqlite
      .prepare(
        `INSERT INTO contact_messages (
          id, sender_name, sender_email, subject, message, status,
          submitted_ip, submitted_user_agent, content_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'unread', ?, ?, ?, ?, ?)`,
      )
      .run(
        messageId,
        cleanName,
        normEmail,
        cleanSubject,
        cleanMessage,
        ipAddress ? String(ipAddress).slice(0, 64) : null,
        userAgent ? String(userAgent).slice(0, 240) : null,
        contentHash,
        now,
        now,
      );
  });

  tx.immediate();

  recordAuditLog({
    action: 'contact_message_submitted',
    details: { messageId },
  });

  return {
    id: messageId,
    createdAt: now,
  };
}

export function listContactMessages({ status = 'all', search = '' } = {}) {
  const { sqlite } = getDatabase();
  const safeStatus = status === 'unread' || status === 'read' ? status : 'all';
  const cleanSearch = String(search ?? '').trim().slice(0, 120).toLowerCase();

  const clauses = [];
  const params = [];

  if (safeStatus !== 'all') {
    clauses.push('m.status = ?');
    params.push(safeStatus);
  }
  if (cleanSearch) {
    const likePattern = `%${cleanSearch.replace(/[\\%_]/g, '\\$&')}%`;
    clauses.push(
      "(LOWER(m.sender_name) LIKE ? ESCAPE '\\' OR LOWER(m.sender_email) LIKE ? ESCAPE '\\' OR LOWER(m.subject) LIKE ? ESCAPE '\\' OR LOWER(m.message) LIKE ? ESCAPE '\\')",
    );
    params.push(likePattern, likePattern, likePattern, likePattern);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = sqlite
    .prepare(
      `SELECT
        m.id,
        m.sender_name AS senderName,
        m.sender_email AS senderEmail,
        m.subject,
        m.message,
        m.status,
        m.read_by_user_id AS readByUserId,
        reader.username AS readByUsername,
        m.read_at AS readAt,
        m.created_at AS createdAt,
        m.updated_at AS updatedAt
       FROM contact_messages m
       LEFT JOIN users reader ON reader.id = m.read_by_user_id
       ${whereSql}
       ORDER BY m.created_at DESC`,
    )
    .all(...params);

  return rows.map(toPublicContactMessage);
}

export function getContactMessageById(messageId) {
  const { sqlite } = getDatabase();
  const row = sqlite
    .prepare(
      `SELECT
        m.id,
        m.sender_name AS senderName,
        m.sender_email AS senderEmail,
        m.subject,
        m.message,
        m.status,
        m.read_by_user_id AS readByUserId,
        reader.username AS readByUsername,
        m.read_at AS readAt,
        m.created_at AS createdAt,
        m.updated_at AS updatedAt
       FROM contact_messages m
       LEFT JOIN users reader ON reader.id = m.read_by_user_id
       WHERE m.id = ?`,
    )
    .get(messageId);
  return toPublicContactMessage(row);
}

export function updateContactMessageStatus({
  actorUserId,
  messageId,
  status,
} = {}) {
  if (status !== 'read' && status !== 'unread') {
    throw new AppHttpError(400, 'Message status must be read or unread.', 'INVALID_MESSAGE_STATUS');
  }

  const { sqlite } = getDatabase();
  const now = Date.now();

  const tx = sqlite.transaction(() => {
    const actor = sqlite
      .prepare('SELECT id, role, status FROM users WHERE id = ?')
      .get(actorUserId);
    if (!actor || actor.status !== 'active' || !isSuperAdminRole(actor.role)) {
      throw new AppHttpError(
        403,
        'Only an active Super Administrator can manage contact messages.',
        'FORBIDDEN_SUPER_ADMIN_ONLY',
      );
    }

    const existing = sqlite
      .prepare('SELECT id, status FROM contact_messages WHERE id = ?')
      .get(messageId);
    if (!existing) {
      throw new AppHttpError(404, 'Contact message not found.', 'MESSAGE_NOT_FOUND');
    }

    sqlite
      .prepare(
        `UPDATE contact_messages
         SET status = ?,
             read_by_user_id = ?,
             read_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        status,
        status === 'read' ? actorUserId : null,
        status === 'read' ? now : null,
        now,
        messageId,
      );
  });

  tx.immediate();

  recordAuditLog({
    actorUserId,
    action: status === 'read' ? 'contact_message_marked_read' : 'contact_message_marked_unread',
    details: { messageId },
  });

  return getContactMessageById(messageId);
}

export function deleteContactMessage({
  actorUserId,
  messageId,
} = {}) {
  const { sqlite } = getDatabase();

  const tx = sqlite.transaction(() => {
    const actor = sqlite
      .prepare('SELECT id, role, status FROM users WHERE id = ?')
      .get(actorUserId);
    if (!actor || actor.status !== 'active' || !isSuperAdminRole(actor.role)) {
      throw new AppHttpError(
        403,
        'Only an active Super Administrator can delete contact messages.',
        'FORBIDDEN_SUPER_ADMIN_ONLY',
      );
    }

    const existing = sqlite
      .prepare('SELECT id FROM contact_messages WHERE id = ?')
      .get(messageId);
    if (!existing) {
      throw new AppHttpError(404, 'Contact message not found.', 'MESSAGE_NOT_FOUND');
    }

    sqlite.prepare('DELETE FROM contact_messages WHERE id = ?').run(messageId);
  });

  tx.immediate();

  recordAuditLog({
    actorUserId,
    action: 'contact_message_deleted',
    details: { messageId },
  });

  return { deleted: true, id: messageId };
}
