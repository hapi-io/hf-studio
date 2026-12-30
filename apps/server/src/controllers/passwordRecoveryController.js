import { isRequestHttps } from '../middleware/auth.js';
import { createFormTimingToken, isSuperAdminRole } from '../security/crypto.js';
import { assertPublicFormGuards } from '../security/formGuard.js';
import { getUnreadContactMessageCount } from '../services/contactService.js';
import {
  completePasswordRecovery,
  generatePasswordRecoveryLink,
  getActivePasswordRecoveryCount,
  getPasswordRecoveryRequestDetail,
  listPasswordRecoveryRequests,
  submitPasswordRecoveryRequest,
  verifyPasswordRecoveryToken,
} from '../services/passwordRecoveryService.js';
import { getPendingRegistrationCount } from '../services/registrationService.js';

const FORGOT_ALLOWED_FIELDS = Object.freeze([
  '_csrf',
  '_formToken',
  'company',
  'email',
]);

const RESET_ALLOWED_FIELDS = Object.freeze([
  '_csrf',
  '_formToken',
  'token',
  'newPassword',
  'confirmPassword',
]);

const ADMIN_BRAND_LOCALS = {
  ogSiteName: 'HF Studio',
  brandImage: '/assets/hf-studio-logo.png',
  metaDescription: 'HF Studio Admin Console — manage user accounts, registration approvals, and password recovery requests.',
};

function wantsInlineFeedbackJson(req) {
  return (
    req.get('x-hf-inline-feedback') === '1'
    || String(req.get('accept') || '').includes('application/json')
  );
}

function getSidebarCounts(req) {
  const pendingRecoveries = getActivePasswordRecoveryCount();
  if (!isSuperAdminRole(req.auth?.user?.role)) {
    return {
      pendingRegistrations: 0,
      unreadMessages: 0,
      pendingRecoveries,
    };
  }
  return {
    pendingRegistrations: getPendingRegistrationCount(),
    unreadMessages: getUnreadContactMessageCount(),
    pendingRecoveries,
  };
}

function resolvePublicBaseUrl(req) {
  const envAppUrl = process.env.APP_URL || process.env.HF_STUDIO_APP_URL || process.env.FIGMI_APP_URL;
  if (envAppUrl) {
    try {
      const parsed = new URL(envAppUrl);
      if (parsed.protocol && parsed.host) {
        return `${parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // fallback
    }
  }

  const proto = isRequestHttps(req) ? 'https' : 'http';
  const rawHost = String(req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim();
  if (!rawHost || /[^a-zA-Z0-9.:[\]-]/.test(rawHost)) {
    return '';
  }
  return `${proto}://${rawHost}`;
}

export function renderForgotPasswordPage(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.render('pages/forgot-password', {
    title: 'Forgot Password — HF Studio',
    formToken: createFormTimingToken('forgot-password'),
    email: '',
    buttonStatus: null,
    buttonState: null,
  });
}

export function handleForgotPasswordSubmit(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const rawBody = req.body || {};
  const preservedEmail = typeof rawBody.email === 'string' ? rawBody.email.slice(0, 254) : '';
  const nextFormToken = createFormTimingToken('forgot-password');

  try {
    assertPublicFormGuards(rawBody, {
      purpose: 'forgot-password',
      allowedFields: FORGOT_ALLOWED_FIELDS,
      honeypotField: 'company',
    });

    const result = submitPasswordRecoveryRequest({
      email: rawBody.email,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    if (wantsInlineFeedbackJson(req)) {
      res.status(200).json({
        ok: true,
        statusText: 'Request received',
        message: result.message,
        formToken: nextFormToken,
        resetForm: true,
      });
      return;
    }

    res.status(200).render('pages/forgot-password', {
      title: 'Forgot Password — HF Studio',
      formToken: nextFormToken,
      email: '',
      buttonStatus: 'Request received',
      buttonState: 'success',
    });
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const safeMessage = status < 500 && err?.message
      ? err.message
      : 'Unable to process recovery request.';
    let shortLabel = 'Request failed';
    if (err?.code === 'INVALID_EMAIL') shortLabel = 'Invalid email';
    else if (err?.code === 'SUBMISSION_TOO_FAST') shortLabel = 'Wait a moment';
    else if (status === 429) shortLabel = 'Too many attempts';

    if (wantsInlineFeedbackJson(req)) {
      res.status(status).json({
        ok: false,
        statusText: shortLabel,
        message: safeMessage,
        formToken: nextFormToken,
      });
      return;
    }

    res.status(status).render('pages/forgot-password', {
      title: 'Forgot Password — HF Studio',
      formToken: nextFormToken,
      email: preservedEmail,
      buttonStatus: shortLabel,
      buttonState: 'error',
    });
  }
}

export function renderResetPasswordPage(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const rawToken = typeof req.query?.token === 'string' ? req.query.token.trim() : '';
  const verification = verifyPasswordRecoveryToken(rawToken);

  if (!verification.valid) {
    const reasonText = verification.reason === 'expired'
      ? 'This password recovery link has expired.'
      : verification.reason === 'used'
        ? 'This password recovery link has already been used.'
        : 'This password recovery link is invalid or unavailable.';

    res.status(400).render('pages/reset-password', {
      title: 'Reset Password — HF Studio',
      tokenValid: false,
      invalidReason: reasonText,
      token: '',
      boundEmail: '',
      formToken: '',
      buttonStatus: verification.reason === 'expired' ? 'Link expired' : 'Invalid link',
      buttonState: 'error',
    });
    return;
  }

  res.status(200).render('pages/reset-password', {
    title: 'Reset Password — HF Studio',
    tokenValid: true,
    invalidReason: null,
    token: rawToken,
    boundEmail: verification.email,
    formToken: createFormTimingToken('reset-password'),
    buttonStatus: null,
    buttonState: null,
  });
}

export async function handleResetPasswordSubmit(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const rawBody = req.body || {};
  const rawToken = typeof rawBody.token === 'string' ? rawBody.token.trim() : '';
  const nextFormToken = createFormTimingToken('reset-password');

  try {
    // Reject unexpected extra fields (such as spoofed email/role/userId).
    const allowedSet = new Set(RESET_ALLOWED_FIELDS);
    for (const key of Object.keys(rawBody)) {
      if (!allowedSet.has(key)) {
        const err = new Error('Malformed submission payload.');
        err.status = 400;
        err.code = 'UNEXPECTED_FIELD';
        throw err;
      }
    }

    await completePasswordRecovery({
      rawToken,
      newPassword: rawBody.newPassword,
      confirmPassword: rawBody.confirmPassword,
    });

    if (wantsInlineFeedbackJson(req)) {
      res.status(200).json({
        ok: true,
        statusText: 'Password updated',
        message: 'Your password has been updated. Redirecting to sign in.',
        redirectTo: '/login',
      });
      return;
    }

    res.redirect(302, '/login?notice=password-updated');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const safeMessage = status < 500 && err?.message
      ? err.message
      : 'Unable to update password.';
    let shortLabel = 'Update failed';
    if (err?.code === 'PASSWORD_MISMATCH') shortLabel = 'Passwords mismatch';
    else if (err?.code === 'INVALID_PASSWORD') shortLabel = 'Password too short';
    else if (err?.code === 'RECOVERY_TOKEN_EXPIRED') shortLabel = 'Link expired';
    else if (err?.code === 'RECOVERY_TOKEN_INVALID' || err?.code === 'RECOVERY_TOKEN_CONFLICT') shortLabel = 'Invalid link';
    else if (status === 429) shortLabel = 'Too many attempts';

    if (wantsInlineFeedbackJson(req)) {
      res.status(status).json({
        ok: false,
        statusText: shortLabel,
        message: safeMessage,
        formToken: nextFormToken,
      });
      return;
    }

    const check = verifyPasswordRecoveryToken(rawToken);
    res.status(status).render('pages/reset-password', {
      title: 'Reset Password — HF Studio',
      tokenValid: check.valid,
      invalidReason: check.valid ? null : (status < 500 && err?.message ? err.message : 'This password recovery link is invalid or expired.'),
      token: check.valid ? rawToken : '',
      boundEmail: check.valid ? check.email : '',
      formToken: nextFormToken,
      buttonStatus: shortLabel,
      buttonState: 'error',
    });
  }
}

const ALLOWED_RECOVERY_STATUSES = new Set([
  'all',
  'pending',
  'link_generated',
  'completed',
  'expired',
  'superseded',
  'cancelled',
]);

export function renderAdminPasswordRecoveryRequests(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const statusFilter = ALLOWED_RECOVERY_STATUSES.has(req.query.status) ? req.query.status : 'all';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const requests = listPasswordRecoveryRequests({ status: statusFilter, search });

  res.render('pages/admin-password-recovery-requests', {
    ...ADMIN_BRAND_LOCALS,
    title: 'Password Recovery Requests — Admin Console — HF Studio',
    requests,
    filters: { status: statusFilter, search },
    notice: typeof req.query.notice === 'string' ? req.query.notice : null,
    superAdminCounts: getSidebarCounts(req),
    activeNav: 'password-recovery',
  });
}

export function renderAdminPasswordRecoveryDetail(req, res, {
  status = 200,
  error = null,
  success = null,
  recoveryUrlOnce = null,
  expiresAt = null,
} = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!res.getHeader('Referrer-Policy')) {
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  }

  const requestItem = getPasswordRecoveryRequestDetail(req.params.id);
  if (!requestItem) {
    res.status(404).render('pages/not-found', {
      ...ADMIN_BRAND_LOCALS,
      title: 'Recovery Request Not Found — HF Studio',
      platformName: 'HF Studio',
      path: req.originalUrl,
    });
    return;
  }

  const canGenerateForTarget = requestItem.canGenerateLink
    && (!isSuperAdminRole(requestItem.userRole) || isSuperAdminRole(req.auth?.user?.role));

  res.status(status).render('pages/admin-password-recovery-detail', {
    ...ADMIN_BRAND_LOCALS,
    title: `${requestItem.displayName} — Password Recovery — HF Studio`,
    requestItem,
    canGenerateForTarget,
    recoveryUrlOnce,
    expiresAt,
    error,
    success,
    superAdminCounts: getSidebarCounts(req),
    activeNav: 'password-recovery',
  });
}

export function handleAdminGenerateRecoveryLink(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');

  try {
    const result = generatePasswordRecoveryLink({
      actorUserId: req.auth.user.id,
      requestId: req.params.id,
      baseUrl: resolvePublicBaseUrl(req),
    });

    renderAdminPasswordRecoveryDetail(req, res, {
      status: 200,
      success: 'One-time recovery link generated. Copy it now and deliver it manually to the user. It will not be shown again.',
      recoveryUrlOnce: result.recoveryUrlOnce,
      expiresAt: result.expiresAt,
    });
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    renderAdminPasswordRecoveryDetail(req, res, {
      status,
      error: status < 500 && err?.message ? err.message : 'Unable to generate recovery link.',
    });
  }
}

export function apiListPasswordRecoveryRequests(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const statusFilter = ALLOWED_RECOVERY_STATUSES.has(req.query.status) ? req.query.status : 'all';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  res.status(200).json({
    requests: listPasswordRecoveryRequests({ status: statusFilter, search }),
    activeCount: getActivePasswordRecoveryCount(),
  });
}

export function apiGetPasswordRecoveryRequest(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const item = getPasswordRecoveryRequestDetail(req.params.id);
  if (!item) {
    res.status(404).json({ error: 'Password recovery request not found.', code: 'REQUEST_NOT_FOUND' });
    return;
  }
  res.status(200).json({ request: item });
}

export function apiGeneratePasswordRecoveryLink(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const result = generatePasswordRecoveryLink({
    actorUserId: req.auth.user.id,
    requestId: req.params.id,
    baseUrl: resolvePublicBaseUrl(req),
  });
  res.status(200).json(result);
}
