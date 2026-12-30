const windows = new Map();
const MAX_WINDOWS_ENTRIES = 10_000;

function pruneWindows(now) {
  if (windows.size <= MAX_WINDOWS_ENTRIES) return;
  for (const [k, v] of windows.entries()) {
    if (v.resetAt <= now) {
      windows.delete(k);
    }
  }
  while (windows.size > MAX_WINDOWS_ENTRIES) {
    const oldestKey = windows.keys().next().value;
    if (oldestKey === undefined) break;
    windows.delete(oldestKey);
  }
}

export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  maxRequests = 12,
  keyFn = (req) => req.ip || 'unknown',
  skipFn = null,
  onLimit = null,
  errorMessage = 'Too many attempts. Please wait a moment and try again.',
  errorCode = 'RATE_LIMITED',
} = {}) {
  return function rateLimitMiddleware(req, res, next) {
    if (typeof skipFn === 'function' && skipFn(req)) {
      next();
      return;
    }

    const rawKey = keyFn(req);
    if (!rawKey) {
      next();
      return;
    }

    const key = String(rawKey);
    const now = Date.now();
    let entry = windows.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      windows.set(key, entry);
    }

    entry.count += 1;
    if (entry.count > maxRequests) {
      const retrySeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.set('Retry-After', String(retrySeconds));
      res.setHeader('Cache-Control', 'no-store');

      if (typeof onLimit === 'function') {
        onLimit(req, res, { retrySeconds, errorMessage, errorCode });
        return;
      }

      if (req.originalUrl.startsWith('/api/') || req.accepts(['html', 'json']) === 'json') {
        res.status(429).json({
          error: errorMessage,
          code: errorCode,
          retryAfterSeconds: retrySeconds,
        });
        return;
      }

      res.status(429).render('pages/login', {
        title: 'Sign in — HF Frame',
        error: 'Too many sign-in attempts. Please wait a moment and try again.',
        identifier: typeof req.body?.identifier === 'string' ? req.body.identifier : '',
        adminExists: true,
        nextUrl: typeof req.body?.next === 'string' ? req.body.next : '',
        csrfToken: req.csrfToken || '',
      });
      return;
    }

    if (windows.size > 5000) {
      pruneWindows(now);
    }

    next();
  };
}

export function resetRateLimiters() {
  windows.clear();
}
