/**
 * HF Capture — Popup Controller (Explicit User-Triggered Flow Only)
 */

import {
  buildHfCapturePackage,
  detectSensitivePageWarnings,
  sanitizeServerUrl,
} from '../lib/packageBuilder.js';

const STORAGE_KEY_SERVER_URL = 'hfCaptureServerUrl';

const activeTabUrlEl = document.getElementById('active-tab-url');
const sensitiveWarningEl = document.getElementById('sensitive-warning');
const serverUrlInput = document.getElementById('server-url-input');
const checkServerBtn = document.getElementById('check-server-btn');
const serverStatusEl = document.getElementById('server-status');
const captureBtn = document.getElementById('capture-btn');
const reviewSection = document.getElementById('review-section');
const reviewTitleEl = document.getElementById('review-title');
const metricNodesEl = document.getElementById('metric-nodes');
const metricAssetsEl = document.getElementById('metric-assets');
const metricIframesEl = document.getElementById('metric-iframes');
const metricSizeEl = document.getElementById('metric-size');
const reviewHashEl = document.getElementById('review-hash');
const reviewDiagnosticsEl = document.getElementById('review-diagnostics');
const downloadBtn = document.getElementById('download-btn');
const uploadDemoBtn = document.getElementById('upload-demo-btn');
const retryBtn = document.getElementById('retry-btn');
const statusMessageEl = document.getElementById('status-message');

let activeTab = null;
let lastCapturedPackage = null;
let lastUploadTarget = 'demo';

function setMessage(text, kind = '') {
  statusMessageEl.textContent = text;
  statusMessageEl.className = kind ? `hfc-message is-${kind}` : 'hfc-message';
}

function setServerStatus(text, kind = '') {
  serverStatusEl.textContent = text;
  serverStatusEl.className = kind ? `hfc-status is-${kind}` : 'hfc-status';
}

function showWarnings(warnings) {
  if (!warnings.length) {
    sensitiveWarningEl.hidden = true;
    sensitiveWarningEl.textContent = '';
    return;
  }
  sensitiveWarningEl.hidden = false;
  sensitiveWarningEl.textContent = warnings.join(' ');
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function renderPackageReview(pkg, jsonByteSize) {
  reviewSection.hidden = false;
  reviewTitleEl.textContent = pkg.pageTitle || pkg.sourceUrl;
  metricNodesEl.textContent = String(pkg.stats?.nodeCount || 0);
  metricAssetsEl.textContent = String(pkg.stats?.assetCount || 0);
  metricIframesEl.textContent = String(pkg.stats?.iframeCount || 0);
  metricSizeEl.textContent = formatBytes(jsonByteSize);
  reviewHashEl.textContent = `SHA-256: ${String(pkg.integrity?.payloadSha256 || '').slice(0, 32)}…`;

  reviewDiagnosticsEl.textContent = '';
  const diags = Array.isArray(pkg.diagnostics) ? pkg.diagnostics.slice(0, 6) : [];
  if (diags.length > 0) {
    reviewDiagnosticsEl.hidden = false;
    for (const d of diags) {
      const li = document.createElement('li');
      li.textContent = d.message;
      reviewDiagnosticsEl.appendChild(li);
    }
  } else {
    reviewDiagnosticsEl.hidden = true;
  }
}

async function initPopup() {
  try {
    const saved = await chrome.storage.local.get(STORAGE_KEY_SERVER_URL);
    if (saved?.[STORAGE_KEY_SERVER_URL]) {
      serverUrlInput.value = saved[STORAGE_KEY_SERVER_URL];
    }
  } catch {
    // Ignore storage read errors
  }

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab || null;
    const url = tab?.url || '';
    activeTabUrlEl.textContent = url || 'Unavailable (protected or empty tab)';
    const warnings = detectSensitivePageWarnings({ url });
    showWarnings(warnings);
    if (/^(?:chrome|chrome-extension|edge|brave|about|file):/i.test(url)) {
      captureBtn.disabled = true;
    }
  } catch {
    activeTabUrlEl.textContent = 'Unable to inspect active tab.';
    captureBtn.disabled = true;
  }
}

async function handleCheckServer() {
  const check = sanitizeServerUrl(serverUrlInput.value);
  if (!check.valid) {
    setServerStatus(check.error, 'err');
    return;
  }
  await chrome.storage.local.set({ [STORAGE_KEY_SERVER_URL]: check.url });
  setServerStatus('Checking compatibility...');
  const response = await chrome.runtime.sendMessage({
    type: 'hf-capture:check-server',
    serverUrl: check.url,
  });
  if (!response?.ok) {
    setServerStatus(response?.error || 'Server check failed.', 'err');
    return;
  }
  const compat = response.compatibility || {};
  setServerStatus(
    `Compatible (${compat.format} v${compat.schemaVersion}, zero Chromium)`,
    'ok',
  );
}

async function handleCaptureActivePage() {
  if (!activeTab?.id) {
    setMessage('No active tab available to capture.', 'err');
    return;
  }
  captureBtn.disabled = true;
  retryBtn.hidden = true;
  setMessage('Capturing active page DOM, styles, and images...');

  try {
    await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ['content/captureExtractor.js'],
    });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: () => globalThis.__hfCaptureExtract(),
    });

    if (!result || !result.viewport) {
      setMessage('Page did not return capturable layout data.', 'err');
      return;
    }

    const warnings = detectSensitivePageWarnings({
      url: result.sourceUrl,
      hasPasswordField: result.hasPasswordField,
      hasPaymentField: result.hasPaymentField,
    });
    showWarnings(warnings);

    const pkg = await buildHfCapturePackage({
      sourceUrl: result.sourceUrl,
      pageTitle: result.pageTitle,
      desktop: result.viewportKey === 'desktop' ? result.viewport : null,
      mobile: result.viewportKey === 'mobile' ? result.viewport : null,
      assets: result.assets || [],
      fonts: result.fonts || [],
      iframePlaceholders: result.iframePlaceholders || [],
      diagnostics: result.diagnostics || [],
      userAgent: result.userAgent || '',
    });

    const jsonText = JSON.stringify(pkg);
    lastCapturedPackage = pkg;
    await chrome.runtime.sendMessage({
      type: 'hf-capture:store-package',
      capturePackage: pkg,
    });

    renderPackageReview(pkg, new Blob([jsonText]).size);
    setMessage('Capture ready. Download .hf-capture.json or upload.', 'ok');
  } catch (err) {
    setMessage(err?.message || 'Capture failed. Protected pages cannot be scripted.', 'err');
  } finally {
    captureBtn.disabled = false;
  }
}

function handleDownloadPackage() {
  if (!lastCapturedPackage) {
    setMessage('Capture the active page first.', 'err');
    return;
  }
  const safeHost = (() => {
    try {
      return new URL(lastCapturedPackage.sourceUrl).hostname.replace(/[^a-z0-9.-]/gi, '-');
    } catch {
      return 'capture';
    }
  })();
  const blob = new Blob([JSON.stringify(lastCapturedPackage, null, 2)], {
    type: 'application/json',
  });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `${safeHost}.hf-capture.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  setMessage('Saved .hf-capture.json. Import it inside HF Frame > Web to Frame.', 'ok');
}

async function handleUpload(target = 'demo') {
  lastUploadTarget = target;
  const check = sanitizeServerUrl(serverUrlInput.value);
  if (!check.valid) {
    setMessage(check.error, 'err');
    return;
  }
  if (!lastCapturedPackage) {
    setMessage('Capture the active page first.', 'err');
    return;
  }

  uploadDemoBtn.disabled = true;
  retryBtn.hidden = true;
  setMessage('Uploading capture package...');

  const response = await chrome.runtime.sendMessage({
    type: 'hf-capture:upload-package',
    serverUrl: check.url,
    target,
    capturePackage: lastCapturedPackage,
  });

  uploadDemoBtn.disabled = false;
  if (!response?.ok) {
    setMessage(response?.error || 'Upload failed.', 'err');
    if (response?.canRetry) {
      retryBtn.hidden = false;
    }
    return;
  }

  setMessage(`Uploaded! Preview ID: ${response.previewId}`, 'ok');
}

checkServerBtn.addEventListener('click', () => void handleCheckServer());
captureBtn.addEventListener('click', () => void handleCaptureActivePage());
downloadBtn.addEventListener('click', handleDownloadPackage);
uploadDemoBtn.addEventListener('click', () => void handleUpload('demo'));
retryBtn.addEventListener('click', () => void handleUpload(lastUploadTarget));

void initPopup();
