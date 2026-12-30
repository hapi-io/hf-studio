import {
  buildWorkspaceRecentUrl,
  buildWorkspaceSettingsUrl,
} from '../../../../packages/shared/src/products.js';
import { redirectWithoutFragment } from '../middleware/auth.js';
import { createFormTimingToken } from '../security/crypto.js';
import { assertPublicFormGuards } from '../security/formGuard.js';
import { getUnreadContactMessageCount } from '../services/contactService.js';
import { getActivePasswordRecoveryCount } from '../services/passwordRecoveryService.js';
import {
  approveRegistrationRequest,
  getPendingRegistrationCount,
  getRegistrationRequestDetail,
  listRegistrationRequests,
  rejectRegistrationRequest,
  submitRegistrationRequest,
} from '../services/registrationService.js';

const REGISTER_ALLOWED_FIELDS = Object.freeze([
  '_csrf',
  '_formToken',
  'website',
  'username',
  'email',
  'displayName',
  'password',
  'confirmPassword',
]);

const ADMIN_BRAND_LOCALS = {
  ogSiteName: 'HF Studio',
  brandImage: '/assets/hf-studio-logo.png',
  metaDescription: 'HF Studio Admin Console — manage user accounts, registration approvals, and messages.',
};

function wantsInlineFeedbackJson(req) {
  return (
    req.get('x-hf-inline-feedback') === '1'
    || String(req.get('accept') || '').includes('application/json')
  );
}

function getRegisterShortStatusLabel(err, status) {
  if (err?.code === 'PASSWORD_MISMATCH') return 'Passwords mismatch';
  if (err?.code === 'INVALID_PASSWORD') return 'Password too short';
  if (err?.code === 'INVALID_USERNAME') return 'Check username';
  if (err?.code === 'INVALID_EMAIL') return 'Invalid email';
  if (err?.code === 'USERNAME_UNAVAILABLE') return 'Username taken';
  if (err?.code === 'EMAIL_UNAVAILABLE') return 'Email unavailable';
  if (err?.code === 'SUBMISSION_TOO_FAST') return 'Wait a moment';
  if (status === 429) return 'Too many attempts';
  return 'Registration failed';
}

function getSuperAdminCounts() {
  return {
    pendingRegistrations: getPendingRegistrationCount(),
    unreadMessages: getUnreadContactMessageCount(),
    pendingRecoveries: getActivePasswordRecoveryCount(),
  };
}

export function renderRegisterPage(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.auth) {
    const target = req.auth.user.mustChangePassword
      ? buildWorkspaceSettingsUrl(req.auth.user.id, { forcePasswordChange: true })
      : buildWorkspaceRecentUrl(req.auth.user.id);
    redirectWithoutFragment(res, target);
    return;
  }

  res.render('pages/register', {
    title: 'Create Account — HF Studio',
    error: null,
    success: null,
    buttonStatus: null,
    buttonState: null,
    formToken: createFormTimingToken('register'),
    formValues: {
      username: '',
      email: '',
      displayName: '',
    },
  });
}

export async function handleRegisterSubmit(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.auth) {
    redirectWithoutFragment(res, buildWorkspaceRecentUrl(req.auth.user.id));
    return;
  }

  const rawBody = req.body || {};
  const preservedValues = {
    username: typeof rawBody.username === 'string' ? rawBody.username.slice(0, 64) : '',
    email: typeof rawBody.email === 'string' ? rawBody.email.slice(0, 254) : '',
    displayName: typeof rawBody.displayName === 'string' ? rawBody.displayName.slice(0, 80) : '',
  };
  const nextFormToken = createFormTimingToken('register');

  try {
    assertPublicFormGuards(rawBody, {
      purpose: 'register',
      allowedFields: REGISTER_ALLOWED_FIELDS,
      honeypotField: 'website',
    });

    await submitRegistrationRequest({
      username: rawBody.username,
      email: rawBody.email,
      displayName: rawBody.displayName,
      password: rawBody.password,
      confirmPassword: rawBody.confirmPassword,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    const successMessage = 'Your registration request has been submitted. A Super Administrator will review and approve your account before you can sign in.';

    if (wantsInlineFeedbackJson(req)) {
      res.status(201).json({
        ok: true,
        statusText: 'Request submitted',
        message: successMessage,
        formToken: nextFormToken,
        resetForm: true,
      });
      return;
    }

    res.status(201).render('pages/register', {
      title: 'Request Submitted — HF Studio',
      error: null,
      success: successMessage,
      buttonStatus: 'Request submitted',
      buttonState: 'success',
      formToken: nextFormToken,
      formValues: {
        username: '',
        email: '',
        displayName: '',
      },
    });
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const safeError = status >= 500
      ? 'Unable to process your registration request right now. Please try again.'
      : (err?.message || 'Please check your registration details and try again.');
    const shortLabel = getRegisterShortStatusLabel(err, status);

    if (wantsInlineFeedbackJson(req)) {
      res.status(status).json({
        ok: false,
        statusText: shortLabel,
        message: safeError,
        formToken: nextFormToken,
      });
      return;
    }

    res.status(status).render('pages/register', {
      title: 'Create Account — HF Studio',
      error: safeError,
      success: null,
      buttonStatus: shortLabel,
      buttonState: 'error',
      formToken: nextFormToken,
      formValues: preservedValues,
    });
  }
}

export function renderAdminRegistrationRequests(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const statusFilter = ['pending', 'approved', 'rejected', 'all'].includes(req.query.status)
    ? req.query.status
    : 'pending';
  const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const requests = listRegistrationRequests({ status: statusFilter, search });

  res.render('pages/admin-registration-requests', {
    ...ADMIN_BRAND_LOCALS,
    title: 'Registration Requests — Admin Console — HF Studio',
    requests,
    filters: { status: statusFilter, search },
    notice: typeof req.query.notice === 'string' ? req.query.notice : null,
    error: typeof req.query.error === 'string' ? req.query.error : null,
    superAdminCounts: getSuperAdminCounts(),
    activeNav: 'registrations',
  });
}

export function renderAdminRegistrationRequestDetail(req, res, {
  status = 200,
  error = null,
  success = null,
} = {}) {
  const detail = getRegistrationRequestDetail(req.params.id);
  if (!detail) {
    res.status(404).render('pages/not-found', {
      ...ADMIN_BRAND_LOCALS,
      title: 'Registration Request Not Found — HF Studio',
      platformName: 'HF Studio',
      path: req.originalUrl,
    });
    return;
  }

  res.status(status).render('pages/admin-registration-request-detail', {
    ...ADMIN_BRAND_LOCALS,
    title: `${detail.displayName} — Registration Request — HF Studio`,
    requestItem: detail,
    error,
    success,
    superAdminCounts: getSuperAdminCounts(),
    activeNav: 'registrations',
  });
}

export function handleAdminApproveRegistration(req, res) {
  try {
    approveRegistrationRequest({
      actorUserId: req.auth.user.id,
      requestId: req.params.id,
    });
    res.redirect(302, '/admin/registration-requests?notice=request-approved');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const detail = getRegistrationRequestDetail(req.params.id);
    if (!detail) {
      res.redirect(302, '/admin/registration-requests?notice=request-missing');
      return;
    }
    const safeError = status < 500 && err?.message
      ? err.message
      : 'Unable to approve registration request.';
    renderAdminRegistrationRequestDetail(req, res, {
      status,
      error: safeError,
    });
  }
}

export function handleAdminRejectRegistration(req, res) {
  try {
    const reviewNote = typeof req.body?.reviewNote === 'string' ? req.body.reviewNote : '';
    rejectRegistrationRequest({
      actorUserId: req.auth.user.id,
      requestId: req.params.id,
      reviewNote,
    });
    res.redirect(302, '/admin/registration-requests?notice=request-rejected');
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const detail = getRegistrationRequestDetail(req.params.id);
    if (!detail) {
      res.redirect(302, '/admin/registration-requests?notice=request-missing');
      return;
    }
    const safeError = status < 500 && err?.message
      ? err.message
      : 'Unable to reject registration request.';
    renderAdminRegistrationRequestDetail(req, res, {
      status,
      error: safeError,
    });
  }
}

export function apiListRegistrationRequests(req, res) {
  const statusFilter = ['pending', 'approved', 'rejected', 'all'].includes(req.query.status)
    ? req.query.status
    : 'all';
  const search = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : '';
  const requests = listRegistrationRequests({ status: statusFilter, search });
  res.status(200).json({
    requests,
    pendingCount: getPendingRegistrationCount(),
  });
}

export function apiApproveRegistrationRequest(req, res) {
  const result = approveRegistrationRequest({
    actorUserId: req.auth.user.id,
    requestId: req.params.id,
  });
  res.status(200).json(result);
}

export function apiRejectRegistrationRequest(req, res) {
  const reviewNote = typeof req.body?.reviewNote === 'string' ? req.body.reviewNote : '';
  const requestItem = rejectRegistrationRequest({
    actorUserId: req.auth.user.id,
    requestId: req.params.id,
    reviewNote,
  });
  res.status(200).json({ request: requestItem });
}
