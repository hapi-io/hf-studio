import { buildWorkspaceRecentUrl } from '../../../../packages/shared/src/products.js';

const ERROR_CATALOG = Object.freeze({
  400: {
    title: 'Bad Request — HF Studio',
    heading: 'Bad request',
    message: 'The request could not be processed. Please check your input and try again.',
    apiCode: 'BAD_REQUEST',
  },
  401: {
    title: 'Sign in Required — HF Studio',
    heading: 'Sign in required',
    message: 'Please sign in to continue.',
    apiCode: 'UNAUTHENTICATED',
    actionMode: 'login',
  },
  403: {
    title: 'Access Denied — HF Studio',
    heading: 'Access denied',
    message: "You don't have permission to access this resource.",
    apiCode: 'FORBIDDEN',
  },
  404: {
    title: 'Page Not Found — HF Studio',
    heading: 'Page not found',
    message: "The page you're looking for doesn't exist in HF Studio or may have been moved.",
    apiCode: 'NOT_FOUND',
  },
  405: {
    title: 'Method Not Allowed — HF Studio',
    heading: 'Method not allowed',
    message: 'This action is not supported using that request method.',
    apiCode: 'METHOD_NOT_ALLOWED',
  },
  408: {
    title: 'Request Timeout — HF Studio',
    heading: 'Request timed out',
    message: 'The request took too long to complete. Please try again.',
    apiCode: 'REQUEST_TIMEOUT',
  },
  409: {
    title: 'Changes Conflict — HF Studio',
    heading: 'Changes conflict',
    message: 'This resource has changed. Refresh and try again.',
    apiCode: 'CONFLICT',
  },
  413: {
    title: 'Payload Too Large — HF Studio',
    heading: 'File or request too large',
    message: 'The submitted data exceeds the allowed size limit.',
    apiCode: 'PAYLOAD_TOO_LARGE',
  },
  422: {
    title: 'Invalid Input — HF Studio',
    heading: 'Unable to process request',
    message: 'Some submitted values could not be accepted. Please review and try again.',
    apiCode: 'UNPROCESSABLE_ENTITY',
  },
  429: {
    title: 'Too Many Requests — HF Studio',
    heading: 'Too many requests',
    message: 'Please wait a moment before trying again.',
    apiCode: 'RATE_LIMITED',
  },
  500: {
    title: 'Something Went Wrong — HF Studio',
    heading: 'Something went wrong',
    message: 'An unexpected error occurred. Please try again later.',
    apiCode: 'INTERNAL_ERROR',
  },
  502: {
    title: 'Bad Gateway — HF Studio',
    heading: 'Service temporarily unreachable',
    message: 'An upstream service failed to respond. Please try again shortly.',
    apiCode: 'BAD_GATEWAY',
  },
  503: {
    title: 'Service Unavailable — HF Studio',
    heading: 'Service unavailable',
    message: 'HF Studio is temporarily unavailable. Please try again in a moment.',
    apiCode: 'SERVICE_UNAVAILABLE',
  },
  504: {
    title: 'Gateway Timeout — HF Studio',
    heading: 'Service timed out',
    message: 'The request took too long while waiting for a response. Please try again.',
    apiCode: 'GATEWAY_TIMEOUT',
  },
});

function normalizeHttpStatus(err) {
  if (err?.type === 'entity.too.large') return 413;
  if (err?.type === 'entity.parse.failed') return 400;
  const candidate = Number(err?.status ?? err?.statusCode);
  if (Number.isInteger(candidate) && candidate >= 400 && candidate <= 599) {
    return candidate;
  }
  return 500;
}

function getSafeUserMessage(statusCode, rawMessage, { allowRawClientMessage = false } = {}) {
  const entry = ERROR_CATALOG[statusCode] || ERROR_CATALOG[statusCode >= 500 ? 500 : 400];
  if (statusCode >= 500) {
    return entry.message;
  }
  if (allowRawClientMessage && typeof rawMessage === 'string' && rawMessage.trim()) {
    const trimmed = rawMessage.trim();
    const looksInternal = /(?:SELECT|INSERT|UPDATE|DELETE)\s|SQLITE_|SyntaxError|TypeError|ReferenceError|stack|at\s+\w+\s+\(|\/(?:app|usr|var|home|etc)\//i.test(trimmed);
    if (!looksInternal && trimmed.length <= 240) {
      return trimmed;
    }
  }
  return entry.message;
}

function defaultActionsForStatus(req, statusCode) {
  const isAuthed = Boolean(req?.auth);
  const entry = ERROR_CATALOG[statusCode] || {};
  if (entry.actionMode === 'login') {
    return {
      primaryUrl: '/login',
      primaryLabel: 'Sign in',
      secondaryUrl: '/',
      secondaryLabel: 'Go to Home',
    };
  }
  if (isAuthed) {
    return {
      primaryUrl: buildWorkspaceRecentUrl(req.auth?.user?.id) || '/',
      primaryLabel: 'Go to Workspace',
      secondaryUrl: '',
      secondaryLabel: '',
    };
  }
  return {
    primaryUrl: '/',
    primaryLabel: 'Go to Home',
    secondaryUrl: statusCode === 404 ? '/login' : '',
    secondaryLabel: statusCode === 404 ? 'Sign in' : '',
  };
}

export function resolveErrorViewModel(req, statusCode, options = {}) {
  const safeStatus = Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
    ? statusCode
    : 500;
  const entry = ERROR_CATALOG[safeStatus] || ERROR_CATALOG[safeStatus >= 500 ? 500 : 400];
  const defaults = defaultActionsForStatus(req, safeStatus);

  return {
    title: options.title || entry.title,
    statusCode: safeStatus,
    errorCode: options.errorCode || options.kicker || String(safeStatus),
    heading: options.heading || entry.heading,
    message: getSafeUserMessage(safeStatus, options.message, {
      allowRawClientMessage: options.allowCustomMessage === true,
    }),
    primaryUrl: options.primaryUrl || options.backUrl || defaults.primaryUrl,
    primaryLabel: options.primaryLabel || options.backLabel || defaults.primaryLabel,
    secondaryUrl: typeof options.secondaryUrl === 'string' ? options.secondaryUrl : defaults.secondaryUrl,
    secondaryLabel: typeof options.secondaryLabel === 'string' ? options.secondaryLabel : defaults.secondaryLabel,
    ogSiteName: options.ogSiteName || 'HF Studio',
    brandImage: options.brandImage || '/assets/hf-studio-logo.png',
  };
}

export function renderErrorPage(req, res, statusCode, options = {}) {
  const model = resolveErrorViewModel(req, statusCode, options);
  res.setHeader('Cache-Control', 'no-store');
  res.status(model.statusCode).render('pages/error', model);
}

export function notFoundHandler(req, res) {
  if (req.originalUrl.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({ error: 'API endpoint not found', code: 'API_NOT_FOUND' });
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.status(404).render('pages/not-found', {
    title: '404 — HF Studio',
    platformName: 'HF Studio',
    ogSiteName: 'HF Studio',
    brandImage: '/assets/hf-studio-logo.png',
  });
}

function redactSensitiveUrl(rawUrl) {
  const str = String(rawUrl || '');
  const qIdx = str.indexOf('?');
  if (qIdx < 0) return str;
  const pathname = str.slice(0, qIdx);
  try {
    const params = new URLSearchParams(str.slice(qIdx + 1));
    for (const key of Array.from(params.keys())) {
      if (/(token|secret|password|passwd|auth|csrf|key|sig)/i.test(key)) {
        params.set(key, '[REDACTED]');
      }
    }
    const redacted = params.toString();
    return redacted ? `${pathname}?${redacted}` : pathname;
  } catch {
    return pathname;
  }
}

export function errorHandler(err, req, res, _next) {
  const statusCode = normalizeHttpStatus(err);
  const catalog = ERROR_CATALOG[statusCode] || ERROR_CATALOG[statusCode >= 500 ? 500 : 400];

  if (statusCode >= 500 && process.env.NODE_ENV !== 'test') {
    console.error(`[errorHandler] ${statusCode} ${req.method} ${redactSensitiveUrl(req.originalUrl)}:`, err?.message || err);
  }

  if (req.originalUrl.startsWith('/api/')) {
    const apiMessage = statusCode >= 500
      ? catalog.message
      : getSafeUserMessage(statusCode, err?.message, { allowRawClientMessage: true });
    const rawCode = typeof err?.code === 'string' ? err.code.trim() : '';
    const isSafeAppDomainCode = err?.name === 'AppHttpError'
      && /^[A-Z][A-Z0-9_]{2,48}$/.test(rawCode)
      && !/^(?:SQLITE_|ERR_|E[A-Z]+$)/.test(rawCode);
    const safeCode = statusCode >= 500
      ? (isSafeAppDomainCode ? rawCode : (catalog.apiCode || 'INTERNAL_ERROR'))
      : (rawCode || catalog.apiCode || 'REQUEST_ERROR');
    res.setHeader('Cache-Control', 'no-store');
    res.status(statusCode).json({
      error: apiMessage,
      code: safeCode,
      ...(statusCode < 500 && err?.details ? { details: err.details } : {}),
    });
    return;
  }

  renderErrorPage(req, res, statusCode, {
    message: statusCode < 500 ? err?.message : undefined,
    allowCustomMessage: statusCode < 500,
  });
}
