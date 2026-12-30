/**
 * HF Capture — Background Service Worker (Manifest V3)
 *
 * Strictly explicit user-triggered actions only.
 * Never auto-captures, never monitors tabs in the background, and never reads cookies.
 */

import { sanitizeServerUrl } from '../lib/packageBuilder.js';

const DEFAULT_TIMEOUT_MS = 25000;
let lastRetainedPackage = null;

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function handleCheckServer(serverUrl) {
  const check = sanitizeServerUrl(serverUrl);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }
  try {
    const res = await fetchWithTimeout(`${check.url}/api/web-to-frame/compatibility`, {
      method: 'GET',
      cache: 'no-store',
    }, 10000);
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.format) {
      return {
        ok: false,
        error: `Server responded with HTTP ${res.status}. Verify the HF Studio URL.`,
      };
    }
    return { ok: true, serverUrl: check.url, compatibility: data };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'AbortError'
        ? 'Connection timed out while checking server compatibility.'
        : 'Could not reach the HF Studio server (verify the URL and note that direct cross-origin requests from chrome-extension:// require CORS headers and host_permissions). Use "Download .hf-capture.json" to import manually inside HF Frame.',
    };
  }
}

async function handleUploadPackage({ serverUrl, target = 'demo', csrfToken = '', capturePackage = null }) {
  const check = sanitizeServerUrl(serverUrl);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }
  const pkg = capturePackage || lastRetainedPackage;
  if (!pkg) {
    return { ok: false, error: 'No captured package available. Capture the active page first.' };
  }
  lastRetainedPackage = pkg;

  const endpoint = target === 'authenticated'
    ? `${check.url}/api/web-to-frame/package`
    : `${check.url}/api/demo/web-to-frame/package-upload`;

  const headers = {
    'Content-Type': 'application/json',
  };
  if (csrfToken) {
    headers['X-CSRF-Token'] = String(csrfToken);
  }

  try {
    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({ capturePackage: pkg }),
    }, DEFAULT_TIMEOUT_MS);

    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const hint = res.status === 403 && body?.code === 'CSRF_INVALID'
        ? ' Direct extension upload requires a matching same-origin CSRF session. Use "Download .hf-capture.json" and import it inside HF Frame.'
        : res.status === 401
          ? ' Sign in to HF Studio first, or download the .hf-capture.json package.'
          : '';
      return {
        ok: false,
        status: res.status,
        code: body?.code || 'UPLOAD_FAILED',
        error: `${body?.error || `Upload failed (HTTP ${res.status}).`}${hint}`,
        canRetry: true,
      };
    }

    return {
      ok: true,
      previewId: body.previewId || null,
      sourceUrl: body.sourceUrl || pkg.sourceUrl,
      totals: body.totals || null,
      integrity: body.integrity || null,
    };
  } catch (err) {
    return {
      ok: false,
      code: err?.name === 'AbortError' ? 'UPLOAD_TIMEOUT' : 'UPLOAD_NETWORK_ERROR',
      error: err?.name === 'AbortError'
        ? 'Upload timed out. Your capture is preserved — click Retry Upload.'
        : 'Upload blocked or server unreachable (direct extension upload requires CORS headers, host_permissions, and same-origin CSRF). Your capture is preserved — use "Download .hf-capture.json" and import it inside HF Frame > Web to Frame.',
      canRetry: true,
    };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'hf-capture:check-server') {
    handleCheckServer(message.serverUrl).then(sendResponse);
    return true;
  }

  if (message.type === 'hf-capture:store-package') {
    lastRetainedPackage = message.capturePackage || null;
    sendResponse({ ok: true, retained: Boolean(lastRetainedPackage) });
    return false;
  }

  if (message.type === 'hf-capture:upload-package') {
    handleUploadPackage(message).then(sendResponse);
    return true;
  }

  if (message.type === 'hf-capture:clear-package') {
    lastRetainedPackage = null;
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
