/**
 * HF Capture — Popup Controller (Explicit User-Triggered Flow Only)
 *
 * Supports capturing Desktop and Mobile viewports separately and combining them
 * into one `.hf-capture.json` package without claiming device emulation.
 */

import {
  buildHfCapturePackage,
  detectSensitivePageWarnings,
  sanitizeServerUrl,
} from '../lib/packageBuilder.js';

const STORAGE_KEY_SERVER_URL = 'hfCaptureServerUrl';

const activeTabUrlEl = document.getElementById('active-tab-url');
const viewportReadoutEl = document.getElementById('viewport-readout');
const sensitiveWarningEl = document.getElementById('sensitive-warning');
const modeButtons = Array.from(document.querySelectorAll('.hfc-mode-btn'));
const capturedSlotsEl = document.getElementById('captured-slots');
const slotDesktopEl = document.getElementById('slot-desktop');
const slotMobileEl = document.getElementById('slot-mobile');
const clearSlotsBtn = document.getElementById('clear-slots-btn');
const serverUrlInput = document.getElementById('server-url-input');
const checkServerBtn = document.getElementById('check-server-btn');
const serverStatusEl = document.getElementById('server-status');
const captureBtn = document.getElementById('capture-btn');
const reviewSection = document.getElementById('review-section');
const reviewTitleEl = document.getElementById('review-title');
const metricNodesEl = document.getElementById('metric-nodes');
const metricSvgsEl = document.getElementById('metric-svgs');
const metricFontsEl = document.getElementById('metric-fonts');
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
let selectedMode = 'desktop';
let capturedState = {
  sourceUrl: '',
  pageTitle: '',
  desktop: null,
  mobile: null,
  assets: [],
  fonts: [],
  iframePlaceholders: [],
  diagnostics: [],
  userAgent: '',
};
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

function updateModeUi(mode) {
  selectedMode = mode === 'mobile' ? 'mobile' : 'desktop';
  for (const btn of modeButtons) {
    const active = btn.dataset.mode === selectedMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-checked', String(active));
  }
  captureBtn.textContent = selectedMode === 'mobile'
    ? 'Capture Mobile Viewport'
    : 'Capture Desktop Viewport';
}

function updateCapturedSlotsUi() {
  const hasAny = Boolean(capturedState.desktop || capturedState.mobile);
  capturedSlotsEl.hidden = !hasAny;
  if (capturedState.desktop) {
    slotDesktopEl.textContent = `Desktop: ${capturedState.desktop.width}×${capturedState.desktop.height}`;
    slotDesktopEl.classList.add('is-ready');
  } else {
    slotDesktopEl.textContent = 'Desktop: —';
    slotDesktopEl.classList.remove('is-ready');
  }
  if (capturedState.mobile) {
    slotMobileEl.textContent = `Mobile: ${capturedState.mobile.width}×${capturedState.mobile.height}`;
    slotMobileEl.classList.add('is-ready');
  } else {
    slotMobileEl.textContent = 'Mobile: —';
    slotMobileEl.classList.remove('is-ready');
  }
}

function mergeByKey(existing, incoming, keyFn) {
  const map = new Map();
  for (const item of existing || []) map.set(keyFn(item), item);
  for (const item of incoming || []) {
    const k = keyFn(item);
    if (!map.has(k)) map.set(k, item);
  }
  return Array.from(map.values());
}

function renderPackageReview(pkg, jsonByteSize) {
  reviewSection.hidden = false;
  reviewTitleEl.textContent = pkg.pageTitle || pkg.sourceUrl;
  const svgTotal = (pkg.viewports?.desktop?.svgPayloads?.length || 0)
    + (pkg.viewports?.mobile?.svgPayloads?.length || 0);
  metricNodesEl.textContent = String(pkg.stats?.nodeCount || 0);
  metricSvgsEl.textContent = String(svgTotal);
  metricFontsEl.textContent = String(pkg.stats?.fontCount || 0);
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
      viewportReadoutEl.textContent = 'Protected browser page cannot be inspected.';
    } else if (tab?.id) {
      try {
        const [{ result: vpInfo }] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => ({
            width: Math.round(window.innerWidth || 0),
            height: Math.round(window.innerHeight || 0),
            dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100,
          }),
        });
        if (vpInfo?.width) {
          viewportReadoutEl.textContent = `Actual viewport: ${vpInfo.width}×${vpInfo.height} @ ${vpInfo.dpr}x DPR`;
          if (vpInfo.width <= 640) updateModeUi('mobile');
        }
      } catch {
        viewportReadoutEl.textContent = 'Viewport size will be read on capture.';
      }
    }
  } catch {
    activeTabUrlEl.textContent = 'Unable to inspect active tab.';
    viewportReadoutEl.textContent = '';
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
  setMessage(`Capturing ${selectedMode} viewport (DOM, SVG, fonts, images)...`);

  try {
    await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ['content/captureExtractor.js'],
    });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: (mode) => globalThis.__hfCaptureExtract({ captureMode: mode }),
      args: [selectedMode],
    });

    if (!result || !result.viewport) {
      setMessage('Page did not return capturable layout data.', 'err');
      return;
    }

    viewportReadoutEl.textContent = `Actual viewport: ${result.viewport.width}×${result.viewport.height} @ ${result.viewport.deviceScaleFactor}x DPR`;

    const warnings = detectSensitivePageWarnings({
      url: result.sourceUrl,
      hasPasswordField: result.hasPasswordField,
      hasPaymentField: result.hasPaymentField,
    });
    if (selectedMode === 'mobile' && result.viewport.width > 640) {
      warnings.push(`Note: Current viewport width is ${result.viewport.width}px (> 640px). Resize window or open DevTools Device Mode for true mobile layout.`);
    }
    showWarnings(warnings);

    // Reset combined state when capturing a different URL
    if (capturedState.sourceUrl && capturedState.sourceUrl !== result.sourceUrl) {
      capturedState = {
        sourceUrl: '',
        pageTitle: '',
        desktop: null,
        mobile: null,
        assets: [],
        fonts: [],
        iframePlaceholders: [],
        diagnostics: [],
        userAgent: '',
      };
    }

    capturedState.sourceUrl = result.sourceUrl;
    capturedState.pageTitle = result.pageTitle || capturedState.pageTitle;
    capturedState.userAgent = result.userAgent || capturedState.userAgent;
    if (selectedMode === 'mobile') {
      capturedState.mobile = result.viewport;
    } else {
      capturedState.desktop = result.viewport;
    }
    capturedState.assets = mergeByKey(
      capturedState.assets,
      result.assets || [],
      (a) => a.sha256 || a.url || a.id,
    );
    capturedState.fonts = mergeByKey(
      capturedState.fonts,
      result.fonts || [],
      (f) => f.sha256 || `${f.family}|${f.weight}|${f.style}`,
    );
    capturedState.iframePlaceholders = mergeByKey(
      capturedState.iframePlaceholders,
      result.iframePlaceholders || [],
      (i) => `${i.captureId}|${i.src}`,
    );
    capturedState.diagnostics = mergeByKey(
      capturedState.diagnostics,
      result.diagnostics || [],
      (d) => `${d.code}|${d.message}`,
    );

    const pkg = await buildHfCapturePackage({
      sourceUrl: capturedState.sourceUrl,
      pageTitle: capturedState.pageTitle,
      desktop: capturedState.desktop,
      mobile: capturedState.mobile,
      assets: capturedState.assets,
      fonts: capturedState.fonts,
      iframePlaceholders: capturedState.iframePlaceholders,
      diagnostics: capturedState.diagnostics,
      userAgent: capturedState.userAgent,
    });

    const jsonText = JSON.stringify(pkg);
    lastCapturedPackage = pkg;
    await chrome.runtime.sendMessage({
      type: 'hf-capture:store-package',
      capturePackage: pkg,
    });

    updateCapturedSlotsUi();
    renderPackageReview(pkg, new Blob([jsonText]).size);
    const hasBoth = Boolean(capturedState.desktop && capturedState.mobile);
    setMessage(
      hasBoth
        ? 'Desktop + Mobile combined package ready. Download .hf-capture.json or upload.'
        : `Captured ${selectedMode}. Switch mode to add the other viewport, or download now.`,
      'ok',
    );
  } catch (err) {
    setMessage(err?.message || 'Capture failed. Protected pages cannot be scripted.', 'err');
  } finally {
    captureBtn.disabled = false;
  }
}

function handleClearSlots() {
  capturedState = {
    sourceUrl: '',
    pageTitle: '',
    desktop: null,
    mobile: null,
    assets: [],
    fonts: [],
    iframePlaceholders: [],
    diagnostics: [],
    userAgent: '',
  };
  lastCapturedPackage = null;
  reviewSection.hidden = true;
  updateCapturedSlotsUi();
  setMessage('Cleared captured viewports.');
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
  const suffix = (capturedState.desktop && capturedState.mobile)
    ? ''
    : (capturedState.mobile ? '-mobile' : '-desktop');
  const blob = new Blob([JSON.stringify(lastCapturedPackage, null, 2)], {
    type: 'application/json',
  });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `${safeHost}${suffix}.hf-capture.json`;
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

for (const btn of modeButtons) {
  btn.addEventListener('click', () => updateModeUi(btn.dataset.mode));
}
clearSlotsBtn.addEventListener('click', handleClearSlots);
checkServerBtn.addEventListener('click', () => void handleCheckServer());
captureBtn.addEventListener('click', () => void handleCaptureActivePage());
downloadBtn.addEventListener('click', handleDownloadPackage);
uploadDemoBtn.addEventListener('click', () => void handleUpload('demo'));
retryBtn.addEventListener('click', () => void handleUpload(lastUploadTarget));

void initPopup();
