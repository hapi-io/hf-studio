import {
  STUDIO_PRODUCTS,
  buildWorkspaceRecentUrl,
  buildWorkspaceSettingsUrl,
} from '../../../../packages/shared/src/products.js';
import { ENV } from '../config/env.js';
import {
  clearSessionCookie,
  redirectWithoutFragment,
  resolvePostLoginRedirect,
  sanitizeNextUrl,
  setSessionCookie,
} from '../middleware/auth.js';
import {
  authenticateUser,
  bootstrapFirstAdmin,
  changeOwnPassword,
  createSessionForUser,
  destroySessionById,
  hasAnyAdmin,
} from '../services/authService.js';
import { getAppVersion } from '../services/workspaceService.js';

export function renderLandingPage(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.auth) {
    const target = req.auth.user.mustChangePassword
      ? buildWorkspaceSettingsUrl(req.auth.user.id, { forcePasswordChange: true })
      : buildWorkspaceRecentUrl(req.auth.user.id);
    redirectWithoutFragment(res, target);
    return;
  }

  const appVersion = getAppVersion();
  const metaDescription = 'HF Studio is a creative workspace platform. HF Frame is its first available application, built for vector and interface design.';
  const structuredDataJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'HF Studio',
    softwareVersion: appVersion,
    applicationCategory: 'DesignApplication',
    operatingSystem: 'All',
    description: metaDescription,
  }).replace(/</g, '\\u003c');

  res.render('pages/landing', {
    title: 'HF Studio — Creative Workspace Platform',
    metaDescription,
    ogSiteName: 'HF Studio',
    brandImage: '/assets/hf-studio-logo.png',
    structuredDataJson,
    appVersion,
    currentYear: new Date().getFullYear(),
    currentUser: null,
    adminExists: hasAnyAdmin(),
    studioProducts: STUDIO_PRODUCTS,
  });
}

export function renderSetupPage(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (hasAnyAdmin()) {
    redirectWithoutFragment(res, req.auth ? buildWorkspaceRecentUrl(req.auth.user.id) : '/login');
    return;
  }
  res.render('pages/setup', {
    title: 'Initial Setup — HF Studio',
    error: null,
    requiresSecret: Boolean(ENV.BOOTSTRAP_SECRET),
    formValues: {
      username: '',
      email: '',
      displayName: '',
    },
    buttonStatus: null,
    buttonState: null,
  });
}

export async function handleSetupSubmit(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (hasAnyAdmin()) {
    if (wantsInlineFeedbackJson(req)) {
      res.status(403).json({
        ok: false,
        statusText: 'Setup failed',
        message: 'An administrator account already exists. Public setup is permanently locked.',
      });
      return;
    }
    res.status(403).render('pages/forbidden', {
      title: 'Setup Locked — HF Studio',
      statusCode: 403,
      heading: 'Setup already completed',
      message: 'An administrator account already exists. Public setup is permanently locked.',
      backUrl: '/login',
      backLabel: 'Sign in',
    });
    return;
  }

  const {
    username = '',
    email = '',
    displayName = '',
    password = '',
    secret = '',
  } = req.body || {};

  try {
    const admin = await bootstrapFirstAdmin({
      username,
      email,
      displayName,
      password,
      providedSecret: secret,
    });

    const session = createSessionForUser(admin.id, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    setSessionCookie(res, req, session.rawToken, session.expiresAt);

    if (wantsInlineFeedbackJson(req)) {
      res.status(200).json({
        ok: true,
        statusText: 'Success',
        message: 'Super Administrator created. Redirecting...',
        redirectTo: '/admin',
      });
      return;
    }

    res.redirect(302, '/admin');
  } catch (err) {
    const status = typeof err.status === 'number' ? err.status : 500;
    const message = status < 500 && err.message ? err.message : 'Unable to complete initial setup.';
    const shortLabel = status === 429 ? 'Too many attempts' : 'Setup failed';

    if (wantsInlineFeedbackJson(req)) {
      res.status(status).json({
        ok: false,
        statusText: shortLabel,
        message,
      });
      return;
    }

    res.status(status).render('pages/setup', {
      title: 'Initial Setup — HF Studio',
      error: message,
      requiresSecret: Boolean(ENV.BOOTSTRAP_SECRET),
      formValues: {
        username: String(username),
        email: String(email),
        displayName: String(displayName),
      },
      buttonStatus: shortLabel,
      buttonState: 'error',
    });
  }
}

function wantsInlineFeedbackJson(req) {
  return (
    req.get('x-hf-inline-feedback') === '1'
    || String(req.get('accept') || '').includes('application/json')
  );
}

export function renderLoginPage(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.auth) {
    const target = resolvePostLoginRedirect(req.query.next, req.auth.user);
    redirectWithoutFragment(res, target);
    return;
  }

  const nextUrl = sanitizeNextUrl(req.query.next, '');
  const passwordUpdated = req.query.notice === 'password-updated';
  res.render('pages/login', {
    title: 'Sign in — HF Frame',
    error: null,
    identifier: '',
    nextUrl,
    adminExists: hasAnyAdmin(),
    buttonStatus: passwordUpdated ? 'Password updated' : null,
    buttonState: passwordUpdated ? 'success' : null,
  });
}

export async function handleLoginSubmit(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { identifier = '', password = '', next = '' } = req.body || {};
  const nextUrl = sanitizeNextUrl(next, '');

  try {
    const { user, session } = await authenticateUser({
      identifier,
      password,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    setSessionCookie(res, req, session.rawToken, session.expiresAt);

    const redirectTo = resolvePostLoginRedirect(nextUrl, user);

    if (wantsInlineFeedbackJson(req)) {
      res.status(200).json({
        ok: true,
        statusText: 'Success',
        message: 'Signed in. Redirecting...',
        redirectTo,
      });
      return;
    }

    redirectWithoutFragment(res, redirectTo);
  } catch (err) {
    const status = typeof err.status === 'number' ? err.status : 500;
    const message = status < 500 && err.message ? err.message : (status === 401 ? 'Invalid credentials.' : 'Unable to sign in right now.');
    const shortLabel = status === 429 ? 'Too many attempts' : 'Login failed';

    if (wantsInlineFeedbackJson(req)) {
      res.status(status).json({
        ok: false,
        statusText: shortLabel,
        message,
      });
      return;
    }

    res.status(status).render('pages/login', {
      title: 'Sign in — HF Frame',
      error: message,
      identifier: String(identifier),
      nextUrl,
      adminExists: hasAnyAdmin(),
      buttonStatus: shortLabel,
      buttonState: 'error',
    });
  }
}

export function handleLogout(req, res) {
  if (req.auth?.session?.id) {
    destroySessionById(req.auth.session.id);
  }
  clearSessionCookie(res, req);
  res.redirect(302, '/login');
}

export function handleLogoutMethodNotAllowed(req, res) {
  res.setHeader('Allow', 'POST');
  res.status(405).render('pages/forbidden', {
    title: 'Method Not Allowed — HF Studio',
    statusCode: 405,
    heading: 'Method not allowed',
    message: 'For your account security, signing out requires a protected form submission.',
    backUrl: req.auth ? buildWorkspaceRecentUrl(req.auth.user.id) : '/',
    backLabel: req.auth ? 'Go to Workspace' : 'Go to Home',
  });
}

export async function handleSettingsPasswordChange(req, res, renderSettingsWithState) {
  const {
    currentPassword = '',
    newPassword = '',
    confirmPassword = '',
  } = req.body || {};

  if (newPassword !== confirmPassword) {
    renderSettingsWithState(req, res, {
      status: 400,
      error: 'New password and confirmation do not match.',
      success: null,
    });
    return;
  }

  try {
    const updatedUser = await changeOwnPassword({
      userId: req.auth.user.id,
      currentPassword,
      newPassword,
      currentSessionId: req.auth.session.id,
    });
    req.auth.user = updatedUser;
    res.locals.currentUser = updatedUser;
    renderSettingsWithState(req, res, {
      status: 200,
      error: null,
      success: 'Password updated cleanly. All other active sessions were signed out.',
    });
  } catch (err) {
    const status = typeof err.status === 'number' ? err.status : 500;
    const message = status < 500 && err.message ? err.message : 'Unable to update password.';
    renderSettingsWithState(req, res, {
      status,
      error: message,
      success: null,
    });
  }
}
