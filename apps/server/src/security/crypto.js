import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

const SCRYPT_PARAMS = Object.freeze({
  N: 16384,
  r: 8,
  p: 1,
  keylen: 64,
  maxmem: 64 * 1024 * 1024,
});

export class AppHttpError extends Error {
  constructor(status, message, code = 'APP_ERROR', details = null) {
    super(message);
    this.name = 'AppHttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function generateEntityId(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || ''), 'utf8').digest('hex');
}

export function generateCsrfToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function timingSafeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new AppHttpError(400, 'Password must be between 8 and 128 characters.', 'INVALID_PASSWORD');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, SCRYPT_PARAMS.keylen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    maxmem: SCRYPT_PARAMS.maxmem,
  });
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt}$${Buffer.from(derived).toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];

  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p) || !salt || !expectedHex) {
    return false;
  }

  let expectedBuf;
  try {
    expectedBuf = Buffer.from(expectedHex, 'hex');
  } catch {
    return false;
  }
  if (expectedBuf.length === 0) return false;

  const derived = await scryptAsync(password, salt, expectedBuf.length, {
    N,
    r,
    p,
    maxmem: 64 * 1024 * 1024,
  });
  const derivedBuf = Buffer.from(derived);
  if (derivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

// Constant-time dummy hash check to mitigate user enumeration timing leaks.
const DUMMY_PASSWORD_HASH = 'scrypt$16384$8$1$0123456789abcdef0123456789abcdef$' + '00'.repeat(64);
export async function performDummyPasswordCheck(password) {
  await verifyPassword(typeof password === 'string' ? password : 'dummy', DUMMY_PASSWORD_HASH);
}

export function generateTemporaryPassword(length = 16) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function normalizeUsername(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

export function normalizeEmail(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

export function isValidUsername(username) {
  return /^[a-z0-9](?:[a-z0-9._-]{1,30}[a-z0-9])?$/.test(username);
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

export function sanitizeDisplayName(raw, fallback = 'User') {
  const cleaned = String(raw ?? '').trim().replace(/\s+/g, ' ');
  return cleaned ? cleaned.slice(0, 80) : fallback;
}

export function slugifyText(raw, fallback = 'untitled') {
  const base = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || fallback;
}

export function generateUniqueSlug(titleOrName, fallback = 'item') {
  const base = slugifyText(titleOrName, fallback);
  const suffix = crypto.randomBytes(4).toString('hex');
  return `${base}-${suffix}`;
}

export const ROLES = Object.freeze({
  USER: 'user',
  ADMIN: 'admin',
  SUPER_ADMIN: 'super_admin',
});

export function isAdminRole(role) {
  return role === ROLES.ADMIN || role === ROLES.SUPER_ADMIN;
}

export function isSuperAdminRole(role) {
  return role === ROLES.SUPER_ADMIN;
}

export function formatRoleLabel(role) {
  if (role === ROLES.SUPER_ADMIN) return 'Super Admin';
  if (role === ROLES.ADMIN) return 'Admin';
  return 'User';
}

export function hasHeaderControlChars(value) {
  return /[\r\n\0]/.test(String(value ?? ''));
}

export function cleanSingleLineInput(raw, maxLength = 160) {
  const str = String(raw ?? '').replace(/\0/g, '').trim().replace(/\s+/g, ' ');
  return str.slice(0, maxLength);
}

export function cleanMultiLineInput(raw, maxLength = 4000) {
  const str = String(raw ?? '')
    .replace(/\0/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
  return str.slice(0, maxLength);
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
}

const FORM_TOKEN_SECRET = crypto.randomBytes(32);
export const MIN_PUBLIC_FORM_AGE_MS = 900;
export const MAX_PUBLIC_FORM_AGE_MS = 2 * 60 * 60 * 1000;

export function createFormTimingToken(purpose = 'public-form', issuedAt = Date.now()) {
  const ts = Math.floor(Number(issuedAt) || Date.now());
  const payload = `${String(purpose)}:${ts}`;
  const sig = crypto
    .createHmac('sha256', FORM_TOKEN_SECRET)
    .update(payload, 'utf8')
    .digest('hex');
  return `${ts}.${sig}`;
}

export function verifyFormTimingToken(token, purpose = 'public-form', {
  now = Date.now(),
  minAgeMs = MIN_PUBLIC_FORM_AGE_MS,
  maxAgeMs = MAX_PUBLIC_FORM_AGE_MS,
} = {}) {
  if (typeof token !== 'string' || !token.includes('.')) {
    return { valid: false, reason: 'missing_or_malformed' };
  }
  const dotIdx = token.indexOf('.');
  const rawTs = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  const issuedAt = Number(rawTs);
  if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0 || !/^[a-f0-9]{64}$/i.test(providedSig)) {
    return { valid: false, reason: 'invalid_format' };
  }

  const expectedSig = crypto
    .createHmac('sha256', FORM_TOKEN_SECRET)
    .update(`${String(purpose)}:${issuedAt}`, 'utf8')
    .digest('hex');

  if (!timingSafeEqualStrings(providedSig.toLowerCase(), expectedSig.toLowerCase())) {
    return { valid: false, reason: 'invalid_signature' };
  }

  const elapsedMs = now - issuedAt;
  if (elapsedMs < minAgeMs) {
    return { valid: false, reason: 'too_fast', elapsedMs };
  }
  if (elapsedMs > maxAgeMs) {
    return { valid: false, reason: 'expired', elapsedMs };
  }
  return { valid: true, reason: null, elapsedMs, issuedAt };
}

