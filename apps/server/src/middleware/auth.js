import {
  buildUserScopedProducts,
  buildUserWorkspaceUrls,
  buildWorkspaceRecentUrl,
  buildWorkspaceRootUrl,
  buildWorkspaceSettingsUrl,
  extractUserUuid,
  isValidUuid,
  toUserDatabaseId,
} from '../../../../packages/shared/src/products.js';
import { ENV } from '../config/env.js';
import {
  generateCsrfToken,
  isAdminRole,
  isSuperAdminRole,
  timingSafeEqualStrings,
} from '../security/crypto.js';
import {
  hasAnyAdmin,
  validateSessionToken,
} from '../services/authService.js';
import { renderErrorPage } from './errorHandler.js';

export const SESSION_COOKIE_NAME = 'hf_studio_sid';
export const PRE_AUTH_CSRF_COOKIE = 'hf_studio_csrf';

export function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== 'string' || cookieHeader.trim() === '') return out;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function isRequestHttps(req) {
  if (ENV.COOKIE_SECURE === true) return true;
  if (ENV.COOKIE_SECURE === false) return false;
  if (req.secure) return true;
  const proto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function buildCookieString(name, value, { maxAgeSeconds, httpOnly = true, isHttps = false } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/'];
  if (typeof maxAgeSeconds === 'number') {
    parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`);
  }
  if (httpOnly) {
    parts.push('HttpOnly');
  }
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function appendSetCookie(res, cookieStr) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieStr]);
  }
}

export function setSessionCookie(res, req, rawToken, expiresAt) {
  const maxAgeSeconds = Math.max(60, Math.floor((expiresAt - Date.now()) / 1000));
  appendSetCookie(
    res,
    buildCookieString(SESSION_COOKIE_NAME, rawToken, {
      maxAgeSeconds,
      httpOnly: true,
      isHttps: isRequestHttps(req),
    }),
  );
}

export function clearSessionCookie(res, req) {
  appendSetCookie(
    res,
    buildCookieString(SESSION_COOKIE_NAME, '', {
      maxAgeSeconds: 0,
      httpOnly: true,
      isHttps: isRequestHttps(req),
    }),
  );
}

export const WORKSPACE_LAYOUT_COOKIE = 'hf_studio_ws_layout';

export function normalizeWorkspaceLayout(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().toLowerCase();
  if (trimmed === 'list') return 'list';
  if (trimmed === 'grid') return 'grid';
  return '';
}

export function setWorkspaceLayoutCookie(res, req, layout) {
  const normalized = normalizeWorkspaceLayout(layout);
  if (!normalized) return;
  appendSetCookie(
    res,
    buildCookieString(WORKSPACE_LAYOUT_COOKIE, normalized, {
      maxAgeSeconds: 60 * 60 * 24 * 30,
      httpOnly: true,
      isHttps: isRequestHttps(req),
    }),
  );
}

export function securityHeadersMiddleware(req, res, next) {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "worker-src 'self'",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');

  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

export function attachAuthContext(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  const auth = rawToken ? validateSessionToken(rawToken) : null;

  if (rawToken && !auth) {
    clearSessionCookie(res, req);
  }

  req.auth = auth;
  req.cookies = cookies;
  res.locals.currentUser = auth?.user ?? null;
  res.locals.currentUserUuid = auth?.user ? extractUserUuid(auth.user.id) : '';
  res.locals.extractUserUuid = extractUserUuid;
  res.locals.workspaceUrls = auth?.user ? buildUserWorkspaceUrls(auth.user.id) : null;
  res.locals.workspaceProducts = auth?.user ? buildUserScopedProducts(auth.user.id) : null;
  res.locals.isAdmin = isAdminRole(auth?.user?.role);
  res.locals.isSuperAdmin = isSuperAdminRole(auth?.user?.role);
  res.locals.adminExists = isAdminRole(auth?.user?.role)
    ? true
    : (req.path && req.path.startsWith('/api/') ? true : hasAnyAdmin());

  if (auth) {
    req.csrfToken = auth.session.csrfToken;
  } else {
    let preAuthCsrf = cookies[PRE_AUTH_CSRF_COOKIE];
    if (typeof preAuthCsrf !== 'string' || preAuthCsrf.length < 32) {
      preAuthCsrf = generateCsrfToken();
      appendSetCookie(
        res,
        buildCookieString(PRE_AUTH_CSRF_COOKIE, preAuthCsrf, {
          maxAgeSeconds: 3600,
          httpOnly: true,
          isHttps: isRequestHttps(req),
        }),
      );
    }
    req.csrfToken = preAuthCsrf;
  }

  res.locals.csrfToken = req.csrfToken;
  next();
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function getCanonicalExpectedHosts(req) {
  const hosts = new Set();

  const hostHeader = req.get('host');
  if (hostHeader) {
    const raw = String(hostHeader).split(',')[0].trim().toLowerCase();
    if (raw) {
      hosts.add(raw);
      hosts.add(raw.replace(/:(80|443)$/, ''));
    }
  }

  const forwardedHost = req.get('x-forwarded-host') || req.headers?.['x-forwarded-host'];
  if (forwardedHost) {
    const raw = String(forwardedHost).split(',')[0].trim().toLowerCase();
    if (raw) {
      hosts.add(raw);
      hosts.add(raw.replace(/:(80|443)$/, ''));
    }
  }

  const appUrl = process.env.APP_URL || process.env.HF_STUDIO_APP_URL || process.env.FIGMI_APP_URL;
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      if (parsed.host) {
        const raw = parsed.host.toLowerCase();
        hosts.add(raw);
        hosts.add(raw.replace(/:(80|443)$/, ''));
      }
    } catch {
      // ignore invalid APP_URL format
    }
  }

  return hosts;
}

function isHostAllowed(hostStr, allowedHosts) {
  if (!hostStr || typeof hostStr !== 'string') return false;
  const lower = hostStr.trim().toLowerCase();
  const lowerNoPort = lower.replace(/:(80|443)$/, '');
  return allowedHosts.has(lower) || allowedHosts.has(lowerNoPort);
}

export function verifySameOriginHeaders(req) {
  const allowedHosts = getCanonicalExpectedHosts(req);
  if (allowedHosts.size === 0) return true;

  const origin = req.get('origin');
  if (origin) {
    if (origin === 'null') {
      const referer = req.get('referer');
      if (referer) {
        try {
          const parsed = new URL(referer);
          return isHostAllowed(parsed.host, allowedHosts);
        } catch {
          return false;
        }
      }
      return false;
    }

    try {
      const parsed = new URL(origin);
      return isHostAllowed(parsed.host, allowedHosts);
    } catch {
      return false;
    }
  }

  const referer = req.get('referer');
  if (referer) {
    try {
      const parsed = new URL(referer);
      return isHostAllowed(parsed.host, allowedHosts);
    } catch {
      return false;
    }
  }

  return true;
}

export function csrfProtection(req, res, next) {
  if (!MUTATION_METHODS.has(req.method)) {
    next();
    return;
  }

  if (!verifySameOriginHeaders(req)) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(403).json({ error: 'Cross-origin request rejected.', code: 'CSRF_ORIGIN_MISMATCH' });
    } else {
      renderErrorPage(req, res, 403, {
        title: 'Request Blocked — HF Studio',
        heading: 'Access denied',
        message: 'Cross-origin request verification failed. Please return and try again.',
        allowCustomMessage: true,
      });
    }
    return;
  }

  const submittedToken = String(
    req.get('x-csrf-token')
      || req.body?._csrf
      || '',
  );
  const expectedToken = req.auth
    ? req.auth.session.csrfToken
    : req.cookies?.[PRE_AUTH_CSRF_COOKIE] || '';

  if (!timingSafeEqualStrings(submittedToken, expectedToken)) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(403).json({ error: 'Invalid or missing CSRF token.', code: 'CSRF_INVALID' });
    } else {
      renderErrorPage(req, res, 403, {
        title: 'Session Verification Failed — HF Studio',
        heading: 'Session expired',
        message: 'Your form verification token is invalid or expired. Please refresh the page and try again.',
        allowCustomMessage: true,
      });
    }
    return;
  }

  next();
}

const DISALLOWED_NEXT_PREFIXES = ['/login', '/register', '/logout', '/setup', '/api'];

function hasDisallowedPrefix(pathname) {
  const lower = pathname.toLowerCase();
  if (lower === '/') return true;
  return DISALLOWED_NEXT_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`));
}

export function sanitizeNextUrl(rawNext, fallback = '') {
  if (typeof rawNext !== 'string') return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return fallback;
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return fallback;
  }
  // Reject encoded leading slashes or backslashes (e.g. /%2f/evil.com, /%5cevil.com)
  if (/^\/%(?:2f|5c)/i.test(trimmed)) {
    return fallback;
  }

  let parsed;
  try {
    parsed = new URL(trimmed, 'http://hf-studio.internal');
  } catch {
    return fallback;
  }

  if (parsed.origin !== 'http://hf-studio.internal') {
    return fallback;
  }
  if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) {
    return fallback;
  }
  if (hasDisallowedPrefix(parsed.pathname)) {
    return fallback;
  }

  return `${parsed.pathname}${parsed.search}`;
}

export function resolvePostLoginRedirect(rawNext, user) {
  if (!user) return '/';
  if (user.mustChangePassword) {
    return buildWorkspaceSettingsUrl(user.id, { forcePasswordChange: true });
  }
  const userRecentUrl = buildWorkspaceRecentUrl(user.id);
  const safeNext = sanitizeNextUrl(rawNext, '');
  if (!safeNext) {
    return userRecentUrl;
  }

  let parsed;
  try {
    parsed = new URL(safeNext, 'http://hf-studio.internal');
  } catch {
    return userRecentUrl;
  }

  const pathname = parsed.pathname;
  if (pathname === '/files' || pathname.startsWith('/files/')) {
    const ownUuid = extractUserUuid(user.id);
    const match = pathname.match(/^\/files\/([^/]+)(?:\/|$)/i);
    if (!match || !isValidUuid(match[1]) || match[1].toLowerCase() !== ownUuid) {
      return userRecentUrl;
    }
  }

  return `${pathname}${parsed.search}`;
}

export function withEmptyFragment(targetUrl) {
  const raw = String(targetUrl || '').trim();
  const withoutFragment = raw.split('#')[0] || '/';
  return `${withoutFragment}#`;
}

export function redirectWithoutFragment(res, targetUrl, status = 302) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', withEmptyFragment(targetUrl));
  res.status(status).end();
}

export function sanitizeWorkspaceReturnUrl(rawFrom, fallback = '', userId = '') {
  const ownUuid = extractUserUuid(userId);
  const resolvedFallback = typeof fallback === 'string' ? fallback : '';
  if (!ownUuid) return resolvedFallback;

  const sanitized = sanitizeNextUrl(rawFrom, '');
  if (!sanitized) return resolvedFallback;

  let parsed;
  try {
    parsed = new URL(sanitized, 'http://hf-studio.internal');
  } catch {
    return resolvedFallback;
  }

  const p = parsed.pathname;
  const escapedUuid = ownUuid.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
  const rootPattern = new RegExp(`^/files/${escapedUuid}/?$`, 'i');
  const viewPattern = new RegExp(`^/files/${escapedUuid}/(?:frame|cut|deck|sketch|doc)/?$`, 'i');
  const namedViewPattern = new RegExp(`^/files/${escapedUuid}/(?:recent|trash)$`, 'i');
  const folderPattern = new RegExp(`^/files/${escapedUuid}/(?:trash/)?folder/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, 'i');

  const isAllowed = rootPattern.test(p)
    || viewPattern.test(p)
    || namedViewPattern.test(p)
    || folderPattern.test(p);

  return isAllowed ? `${p}${parsed.search}` : resolvedFallback;
}

export function requireAuth(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  if (!req.auth) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      return;
    }
    const safeReturn = sanitizeNextUrl(req.originalUrl || '', '');
    if (safeReturn) {
      redirectWithoutFragment(res, `/login?next=${encodeURIComponent(safeReturn)}`);
    } else {
      redirectWithoutFragment(res, '/login');
    }
    return;
  }
  next();
}

export function requireWorkspaceUserScope(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  const rawUserParam = String(req.params?.userId || '').trim();
  if (!isValidUuid(rawUserParam)) {
    res.status(404).render('pages/not-found', {
      title: '404 — HF Studio',
      platformName: 'HF Studio',
      ogSiteName: 'HF Studio',
      brandImage: '/assets/hf-studio-logo.png',
    });
    return;
  }

  const routeUserDbId = toUserDatabaseId(rawUserParam);
  if (!req.auth?.user || routeUserDbId !== req.auth.user.id) {
    const backUrl = req.auth?.user ? buildWorkspaceRecentUrl(req.auth.user.id) : '/';
    res.status(403).render('pages/forbidden', {
      title: 'Access Denied — HF Studio',
      statusCode: 403,
      kicker: 'HF STUDIO · ACCESS CONTROL',
      ogSiteName: 'HF Studio',
      brandImage: '/assets/hf-studio-logo.png',
      metaDescription: 'HF Studio — Workspace access is strictly restricted to the owning user account.',
      message: 'You do not have permission to access another user’s workspace.',
      backUrl,
      backLabel: req.auth?.user ? 'Back to Workspace' : 'Go to Home',
    });
    return;
  }

  req.workspaceUserUuid = extractUserUuid(req.auth.user.id);
  req.workspaceUrls = buildUserWorkspaceUrls(req.auth.user.id);
  next();
}

export function requirePasswordChanged(req, res, next) {
  if (!req.auth) {
    requireAuth(req, res, next);
    return;
  }
  if (req.auth.user.mustChangePassword) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(403).json({
        error: 'Password update required before continuing.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
      return;
    }
    redirectWithoutFragment(res, buildWorkspaceSettingsUrl(req.auth.user.id, { forcePasswordChange: true }));
    return;
  }
  next();
}

export function requireAdmin(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  if (!req.auth) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      return;
    }
    const safeReturn = sanitizeNextUrl(req.originalUrl || '/admin', '/admin');
    redirectWithoutFragment(res, `/login?next=${encodeURIComponent(safeReturn)}`);
    return;
  }
  if (req.auth.user.mustChangePassword) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(403).json({ error: 'Password update required.', code: 'PASSWORD_CHANGE_REQUIRED' });
      return;
    }
    redirectWithoutFragment(res, buildWorkspaceSettingsUrl(req.auth.user.id, { forcePasswordChange: true }));
    return;
  }
  if (!isAdminRole(req.auth.user.role)) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(403).json({ error: 'Administrator access required.', code: 'FORBIDDEN_ADMIN_ONLY' });
      return;
    }
    res.status(403).render('pages/forbidden', {
      title: 'Access Denied — HF Studio',
      statusCode: 403,
      kicker: 'HF STUDIO · ACCESS CONTROL',
      ogSiteName: 'HF Studio',
      brandImage: '/assets/hf-studio-logo.png',
      metaDescription: 'HF Studio — Administrator access required.',
      message: 'This section requires administrator privileges.',
      backUrl: buildWorkspaceRecentUrl(req.auth.user.id) || '/',
      backLabel: 'Back to Workspace',
    });
    return;
  }
  next();
}

export function requireSuperAdmin(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  if (!req.auth) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
      return;
    }
    const safeReturn = sanitizeNextUrl(req.originalUrl || '/admin', '/admin');
    redirectWithoutFragment(res, `/login?next=${encodeURIComponent(safeReturn)}`);
    return;
  }
  if (req.auth.user.mustChangePassword) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(403).json({ error: 'Password update required.', code: 'PASSWORD_CHANGE_REQUIRED' });
      return;
    }
    redirectWithoutFragment(res, buildWorkspaceSettingsUrl(req.auth.user.id, { forcePasswordChange: true }));
    return;
  }
  if (!isSuperAdminRole(req.auth.user.role)) {
    if (req.originalUrl.startsWith('/api/')) {
      res.status(403).json({ error: 'Super Administrator access required.', code: 'FORBIDDEN_SUPER_ADMIN_ONLY' });
      return;
    }
    const isOrdinaryAdmin = isAdminRole(req.auth.user.role);
    res.status(403).render('pages/forbidden', {
      title: 'Access Denied — HF Studio',
      statusCode: 403,
      kicker: 'HF STUDIO · ACCESS CONTROL',
      ogSiteName: 'HF Studio',
      brandImage: '/assets/hf-studio-logo.png',
      metaDescription: 'HF Studio — Super Administrator access required.',
      message: 'This section requires Super Administrator privileges.',
      backUrl: isOrdinaryAdmin ? '/admin' : (buildWorkspaceRecentUrl(req.auth.user.id) || '/'),
      backLabel: isOrdinaryAdmin ? 'Back to Admin Console' : 'Back to Workspace',
    });
    return;
  }
  next();
}

