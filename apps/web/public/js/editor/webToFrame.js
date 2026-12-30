import { createDocumentEngine } from '/packages/document-engine/src/index.js';
import { createCanvasEngine } from '/packages/canvas-engine/src/index.js';
import { placeWebToFrameNodes } from '/packages/editor-core/src/index.js';
import { createImageCache } from './imageCache.js';
import { loadCustomFonts } from '../core/fontLoader.js';

const WORKER_SCRIPT_URL = '/static/js/core/computeWorker.js';
const MAX_PACKAGE_BYTES = 15 * 1024 * 1024;

function readCsrfToken() {
  return document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
}

function readProjectMeta() {
  const el = document.getElementById('hf-frame-project-meta');
  if (!el || !el.textContent) return null;
  try {
    return JSON.parse(el.textContent);
  } catch {
    return null;
  }
}

function formatFileSize(bytes) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1).replace(/\.0$/, '')} KB`;
  return `${(num / (1024 * 1024)).toFixed(2).replace(/\.?0+$/, '')} MB`;
}

function bytesToBase64(uint8) {
  if (!(uint8 instanceof Uint8Array)) return '';
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < uint8.length; i += chunk) {
    binary += String.fromCharCode(...uint8.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function mergeArrayByKey(existing, incoming, keyFn) {
  const map = new Map();
  for (const item of existing || []) map.set(keyFn(item), item);
  for (const item of incoming || []) {
    const k = keyFn(item);
    if (!map.has(k)) map.set(k, item);
  }
  return Array.from(map.values());
}

export function initWebToFrame({ state, bus, tabsApi } = {}) {
  const panelRoot = document.querySelector('[data-web-to-frame-panel]');
  const modalBackdrop = document.querySelector('[data-component="web-to-frame-modal"]');
  if (!panelRoot && !modalBackdrop) return null;

  const packageInputEl = panelRoot?.querySelector('[data-wtf-package-input]');
  const packageBtnEl = panelRoot?.querySelector('[data-wtf-package-btn]');
  const dropzoneEl = panelRoot?.querySelector('[data-wtf-dropzone]');
  const dropzoneEmptyEl = panelRoot?.querySelector('[data-wtf-dropzone-empty]');
  const fileSelectedEl = panelRoot?.querySelector('[data-wtf-file-selected]');
  const fileNameEl = panelRoot?.querySelector('[data-wtf-file-name]');
  const fileSizeEl = panelRoot?.querySelector('[data-wtf-file-size]');
  const fileClearBtn = panelRoot?.querySelector('[data-wtf-file-clear]');
  const errorBox = panelRoot?.querySelector('[data-wtf-error]');
  const progressCard = panelRoot?.querySelector('[data-wtf-progress]');
  const progressTitle = panelRoot?.querySelector('[data-wtf-progress-title]');
  const progressDetail = panelRoot?.querySelector('[data-wtf-progress-detail]');
  const reopenBtn = panelRoot?.querySelector('[data-wtf-reopen-preview]');
  const engineStatusEl = panelRoot?.querySelector('[data-wtf-engine-status]');
  const downloadExtBtn = panelRoot?.querySelector('[data-wtf-download-ext]');
  const downloadExtLabel = panelRoot?.querySelector('[data-wtf-download-label]');
  const downloadFeedbackEl = panelRoot?.querySelector('[data-wtf-download-feedback]');
  const extVersionEl = panelRoot?.querySelector('[data-wtf-ext-version]');
  const extGuideEl = panelRoot?.querySelector('[data-wtf-ext-guide]');

  const previewUrlEl = modalBackdrop?.querySelector('[data-wtf-preview-url]');
  const canvasWrapEl = modalBackdrop?.querySelector('[data-wtf-canvas-wrap]');
  const previewCanvas = modalBackdrop?.querySelector('[data-wtf-preview-canvas]');
  const canvasMetaEl = modalBackdrop?.querySelector('[data-wtf-canvas-meta]');
  const statNodesEl = modalBackdrop?.querySelector('[data-wtf-stat-nodes]');
  const statSvgsEl = modalBackdrop?.querySelector('[data-wtf-stat-svgs]');
  const statFontsEl = modalBackdrop?.querySelector('[data-wtf-stat-fonts]');
  const statAssetsEl = modalBackdrop?.querySelector('[data-wtf-stat-assets]');
  const statTextEl = modalBackdrop?.querySelector('[data-wtf-stat-text]');
  const statImagesEl = modalBackdrop?.querySelector('[data-wtf-stat-images]');
  const layerTreeEl = modalBackdrop?.querySelector('[data-wtf-layer-tree]');
  const diagnosticsSummaryEl = modalBackdrop?.querySelector('[data-wtf-diag-summary]');
  const diagnosticsEl = modalBackdrop?.querySelector('[data-wtf-diagnostics]');
  const respSummaryEl = modalBackdrop?.querySelector('[data-wtf-resp-summary]');
  const responsiveEl = modalBackdrop?.querySelector('[data-wtf-responsive]');
  const titleWrapEl = modalBackdrop?.querySelector('[data-wtf-title-wrap]');
  const titleInput = modalBackdrop?.querySelector('[data-wtf-title-input]');
  const confirmErrorEl = modalBackdrop?.querySelector('[data-wtf-confirm-error]');
  const confirmCurrentBtn = modalBackdrop?.querySelector('[data-wtf-confirm-current]');
  const confirmNewBtn = modalBackdrop?.querySelector('[data-wtf-confirm-new]');
  const addVpBtn = modalBackdrop?.querySelector('[data-wtf-add-vp]');
  const addVpInput = modalBackdrop?.querySelector('[data-wtf-add-vp-input]');
  const vpSwitchButtons = Array.from(modalBackdrop?.querySelectorAll('[data-wtf-view-vp]') || []);
  const zoomButtons = Array.from(modalBackdrop?.querySelectorAll('[data-wtf-zoom]') || []);
  const detailTabButtons = Array.from(modalBackdrop?.querySelectorAll('[data-wtf-detail-tab]') || []);
  const detailPanels = Array.from(modalBackdrop?.querySelectorAll('[data-wtf-detail-panel]') || []);

  let activePreview = null;
  let activeRawPackage = null;
  let activePreviewViewport = 'desktop';
  let activeZoomMode = 'fit'; // 'fit' | '100' | 'custom'
  let customZoom = 1;
  let lastComputedZoom = 1;
  let activeDetailTab = 'layers';
  let previewCanvasEngine = null;
  let previewImageCache = null;
  let previewFontCleanupNeeded = false;
  let activeWorker = null;
  let activeWorkerCancel = null;
  let renderSeq = 0;
  let selectedFile = null;
  let isCapturing = false;
  let isConfirming = false;
  let isDownloadingExt = false;
  let extDownloadUrl = downloadExtBtn?.dataset?.downloadUrl || '/api/web-to-frame/hf-capture.zip';
  let extFileName = 'hf-capture.zip';

  const isDemoMode = () => Boolean(state?.workspaceBackend?.isDemoMode?.());
  const getWtfApiBase = () => (isDemoMode() ? '/api/demo/web-to-frame' : '/api/web-to-frame');

  // Ensure a safe Cancel button exists inside the progress card for aborting worker processing
  let progressCancelBtn = progressCard?.querySelector('[data-wtf-progress-cancel]') || null;
  if (progressCard && !progressCancelBtn) {
    progressCancelBtn = document.createElement('button');
    progressCancelBtn.type = 'button';
    progressCancelBtn.className = 'wtf-progress-cancel';
    progressCancelBtn.dataset.wtfProgressCancel = '';
    progressCancelBtn.textContent = 'Cancel';
    progressCancelBtn.addEventListener('click', () => abortActiveWorker());
    progressCard.appendChild(progressCancelBtn);
  }

  function abortActiveWorker() {
    if (activeWorkerCancel) {
      const fn = activeWorkerCancel;
      activeWorkerCancel = null;
      fn();
    }
    if (activeWorker) {
      try {
        activeWorker.terminate();
      } catch {
        // ignore termination errors
      }
      activeWorker = null;
    }
    setCapturingState(false);
  }

  function releasePreviewResources() {
    previewCanvasEngine?.destroy?.();
    previewCanvasEngine = null;
    previewImageCache?.invalidate?.();
    previewImageCache = null;
    previewFontCleanupNeeded = false;
  }

  function setPanelError(message = '') {
    if (!errorBox) return;
    if (!message) {
      errorBox.textContent = '';
      errorBox.hidden = true;
      return;
    }
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function setConfirmError(message = '') {
    if (!confirmErrorEl) return;
    if (!message) {
      confirmErrorEl.textContent = '';
      confirmErrorEl.hidden = true;
      return;
    }
    confirmErrorEl.textContent = message;
    confirmErrorEl.hidden = false;
  }

  function renderSelectedFile(file) {
    selectedFile = file || null;
    if (dropzoneEl) dropzoneEl.classList.toggle('has-file', Boolean(selectedFile));
    if (dropzoneEmptyEl) dropzoneEmptyEl.hidden = Boolean(selectedFile);
    if (fileSelectedEl) fileSelectedEl.hidden = !selectedFile;
    if (fileNameEl) fileNameEl.textContent = selectedFile ? selectedFile.name : '';
    if (fileSizeEl) fileSizeEl.textContent = selectedFile ? formatFileSize(selectedFile.size) : '';
  }

  function clearSelectedFile() {
    if (packageInputEl) packageInputEl.value = '';
    renderSelectedFile(null);
    setPanelError('');
  }

  function setCapturingState(capturing, stepTitle = 'Processing package...', stepDetail = 'Analyzing in browser worker') {
    isCapturing = capturing;
    if (packageBtnEl) packageBtnEl.disabled = capturing;
    if (packageInputEl) packageInputEl.disabled = capturing;
    if (addVpBtn) addVpBtn.disabled = capturing;
    if (dropzoneEl) dropzoneEl.classList.toggle('is-disabled', capturing);
    if (progressCard) progressCard.hidden = !capturing;
    if (progressTitle) progressTitle.textContent = stepTitle;
    if (progressDetail) progressDetail.textContent = stepDetail;
  }

  function syncInsertCurrentAvailability() {
    const demo = isDemoMode();
    if (titleWrapEl) titleWrapEl.hidden = demo;
    if (confirmNewBtn) {
      confirmNewBtn.hidden = demo;
      confirmNewBtn.disabled = demo || isConfirming;
    }
    if (!confirmCurrentBtn) return;
    const meta = readProjectMeta();
    const canInsertHere = Boolean(
      !state?.isReadOnly
      && state?.activeBottomMode !== 'dev'
      && state?.documentId
      && state?.engine?.getDocument?.(state.documentId)?.activePageId
      && meta?.canEdit !== false,
    );
    confirmCurrentBtn.disabled = !canInsertHere || isConfirming;
    confirmCurrentBtn.hidden = Boolean(state?.isReadOnly);
  }

  async function processPackageClientSide(rawPackage) {
    const runMainThreadFallback = async () => {
      const mod = await import('/packages/editor-core/src/webToFrame/index.js');
      const workerMod = await import('../core/computeWorker.js');
      return workerMod.processCapturePackageInWorker(rawPackage, {
        requireIntegrityHash: false,
        wtfModule: mod,
      });
    };

    if (typeof Worker !== 'function') {
      return runMainThreadFallback();
    }

    abortActiveWorker();
    return new Promise((resolve, reject) => {
      let settled = false;
      let worker = null;
      const finish = (cb, value) => {
        if (settled) return;
        settled = true;
        activeWorkerCancel = null;
        if (activeWorker === worker) activeWorker = null;
        try {
          worker?.terminate?.();
        } catch {
          // ignore
        }
        cb(value);
      };

      const timeoutId = window.setTimeout(() => {
        finish(reject, new Error('Browser reconstruction timed out. Try a smaller capture package.'));
      }, 30_000);

      activeWorkerCancel = () => {
        window.clearTimeout(timeoutId);
        finish(reject, Object.assign(new Error('Import cancelled.'), { cancelled: true }));
      };

      try {
        worker = new Worker(WORKER_SCRIPT_URL, { type: 'module' });
        activeWorker = worker;
      } catch {
        window.clearTimeout(timeoutId);
        activeWorkerCancel = null;
        runMainThreadFallback().then(resolve, reject);
        return;
      }

      worker.addEventListener('message', (event) => {
        const msg = event?.data;
        if (!msg || msg.requestId !== 1) return;
        window.clearTimeout(timeoutId);
        if (msg.ok) {
          finish(resolve, msg.result);
        } else {
          // Graceful main-thread fallback if worker runtime failed to import module
          runMainThreadFallback().then(
            (res) => finish(resolve, res),
            () => finish(reject, new Error(msg.error || 'Client reconstruction failed.')),
          );
        }
      });

      worker.addEventListener('error', () => {
        window.clearTimeout(timeoutId);
        runMainThreadFallback().then(
          (res) => finish(resolve, res),
          (err) => finish(reject, err),
        );
      });

      worker.postMessage({
        requestId: 1,
        type: 'PROCESS_CAPTURE_PACKAGE',
        payload: {
          capturePackage: rawPackage,
          requireIntegrityHash: false,
        },
      });
    });
  }

  function renderLayerTree(previewData, viewportKey) {
    if (!layerTreeEl || !previewData?.snapshot) return;
    const tempEngine = createDocumentEngine();
    tempEngine.deserializeDocument(previewData.snapshot);
    const pageSummary = (previewData.pagesSummary || []).find((p) => p.key === viewportKey)
      || (previewData.pagesSummary || [])[0];
    if (!pageSummary) {
      layerTreeEl.replaceChildren();
      return;
    }

    const flattened = tempEngine.flattenNodeTree(pageSummary.pageId);
    const frag = document.createDocumentFragment();
    for (const entry of flattened.slice(0, 300)) {
      const row = document.createElement('div');
      row.className = 'wtf-layer-row';
      row.setAttribute('role', 'listitem');
      row.dataset.depth = String(Math.min(10, entry.depth || 0));

      const badge = document.createElement('span');
      badge.className = 'wtf-node-type-badge';
      badge.textContent = entry.node.type;

      const label = document.createElement('span');
      label.className = 'wtf-layer-name';
      label.textContent = entry.node.name;

      const dims = document.createElement('span');
      dims.className = 'wtf-layer-dims';
      dims.textContent = `${Math.round(entry.node.size.width)}×${Math.round(entry.node.size.height)}`;

      row.append(badge, label, dims);
      frag.appendChild(row);
    }

    if (flattened.length > 300) {
      const note = document.createElement('div');
      note.className = 'wtf-layer-more';
      note.textContent = `+ ${flattened.length - 300} more layers will be included on import`;
      frag.appendChild(note);
    }

    layerTreeEl.replaceChildren(frag);
  }

  function renderDiagnostics(previewData) {
    if (!diagnosticsEl) return;
    const list = Array.isArray(previewData?.diagnostics) ? previewData.diagnostics : [];
    const counts = {
      reconstructed: 0,
      approximated: 0,
      unsupported: 0,
      failedExtraction: 0,
    };
    for (const item of list) {
      if (counts[item.category] !== undefined) counts[item.category] += 1;
    }

    if (diagnosticsSummaryEl) {
      const aStats = previewData?.assetStats;
      const fmtParts = [];
      if (aStats?.formatCounts) {
        for (const [mime, cnt] of Object.entries(aStats.formatCounts)) {
          const short = mime.replace(/^image\/|^font\//, '').toUpperCase();
          fmtParts.push(`${cnt} ${short}`);
        }
      }
      const extra = fmtParts.length > 0 ? ` · Formats: ${fmtParts.join(', ')}` : '';
      diagnosticsSummaryEl.textContent = `${counts.reconstructed} Reconstructed · ${counts.approximated} Approximated · ${counts.unsupported} Unsupported · ${counts.failedExtraction} Failed${extra}`;
    }

    const labelMap = {
      reconstructed: 'Reconstructed',
      approximated: 'Approximated',
      unsupported: 'Unsupported',
      failedExtraction: 'Failed Extraction',
    };

    const groupOrder = ['Fonts', 'Layout', 'Effects', 'Motion', 'Embedded Content', 'Assets', 'Capture', 'Validation', 'General'];
    const inferGroup = (item) => {
      if (item.group && groupOrder.includes(item.group)) return item.group;
      const code = String(item.code || '').toUpperCase();
      if (item.fontFamily || code.includes('FONT')) return 'Fonts';
      if (code.includes('TRANSITION') || code.includes('ANIMATION')) return 'Motion';
      if (code.includes('IFRAME') || code.includes('TAG_')) return 'Embedded Content';
      if (code.includes('GRADIENT') || code.includes('FILTER') || code.includes('BLUR') || code.includes('RADIUS')) return 'Effects';
      if (code.includes('IMAGE') || code.includes('SVG') || code.includes('ASSET')) return 'Assets';
      if (code.includes('GRID') || code.includes('STICKY') || code.includes('FIXED') || code.includes('HEIGHT') || code.includes('DOM_') || code.includes('DEPTH') || code.includes('VIEWPORT')) return 'Layout';
      return 'General';
    };

    const grouped = new Map();
    const seen = new Set();
    for (const item of list) {
      const groupName = inferGroup(item);
      const dedupeKey = `${groupName}:${item.category}:${item.code}:${item.selector || ''}:${item.message || ''}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      if (!grouped.has(groupName)) grouped.set(groupName, []);
      grouped.get(groupName).push(item);
    }

    const frag = document.createDocumentFragment();
    for (const groupName of groupOrder) {
      const items = grouped.get(groupName);
      if (!items || items.length === 0) continue;

      const section = document.createElement('div');
      section.className = 'wtf-diag-group';

      const head = document.createElement('div');
      head.className = 'wtf-diag-group-head';
      const title = document.createElement('span');
      title.className = 'wtf-diag-group-title';
      title.textContent = groupName;
      const badge = document.createElement('span');
      badge.className = 'wtf-diag-group-count';
      badge.textContent = String(items.length);
      head.append(title, badge);
      section.appendChild(head);

      for (const item of items.slice(0, 40)) {
        const row = document.createElement('div');
        row.className = `wtf-diag-row is-${item.category || 'approximated'}`;
        row.setAttribute('role', 'listitem');

        const pill = document.createElement('span');
        pill.className = 'wtf-diag-tag';
        pill.textContent = labelMap[item.category] || 'Notice';

        const msgWrap = document.createElement('div');
        msgWrap.className = 'wtf-diag-body';

        const msg = document.createElement('span');
        msg.className = 'wtf-diag-message';
        msg.textContent = item.message || item.code || '';
        msgWrap.appendChild(msg);

        if (item.selector) {
          const sel = document.createElement('span');
          sel.className = 'wtf-diag-selector';
          sel.textContent = item.selector;
          msgWrap.appendChild(sel);
        }

        row.append(pill, msgWrap);
        section.appendChild(row);
      }

      frag.appendChild(section);
    }

    if (list.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'wtf-empty-hint';
      empty.textContent = 'No warnings or skipped elements reported.';
      frag.appendChild(empty);
    }

    diagnosticsEl.replaceChildren(frag);
  }

  function renderResponsiveDiff(previewData) {
    if (!responsiveEl) return;
    const resp = previewData?.responsive;
    if (respSummaryEl) {
      respSummaryEl.textContent = resp?.summary || 'Responsive summary unavailable.';
    }
    const diffs = Array.isArray(resp?.differences) ? resp.differences : [];
    const frag = document.createDocumentFragment();
    for (const d of diffs) {
      const row = document.createElement('div');
      row.className = 'wtf-resp-item';
      row.setAttribute('role', 'listitem');
      row.textContent = d.message || '';
      frag.appendChild(row);
    }
    if (diffs.length === 0) {
      const hint = document.createElement('p');
      hint.className = 'wtf-empty-hint';
      hint.textContent = 'Use Add Viewport to combine Desktop and Mobile .hf-capture.json files and compare responsive layout differences.';
      frag.appendChild(hint);
    }
    responsiveEl.replaceChildren(frag);
  }

  function updateZoomButtonsUi() {
    for (const btn of zoomButtons) {
      const mode = btn.dataset.wtfZoom;
      btn.classList.toggle(
        'is-active',
        (mode === 'fit' && activeZoomMode === 'fit')
        || (mode === '100' && activeZoomMode === '100'),
      );
    }
  }

  async function renderReconstructedPreviewCanvas(previewData, viewportKey) {
    if (!previewCanvas || !previewData?.snapshot) return;
    const mySeq = ++renderSeq;

    const ctx = previewCanvas.getContext('2d');
    if (!ctx) return;

    const tempEngine = createDocumentEngine();
    tempEngine.deserializeDocument(previewData.snapshot);
    const pageSummary = (previewData.pagesSummary || []).find((p) => p.key === viewportKey)
      || (previewData.pagesSummary || [])[0];
    if (!pageSummary) return;

    tempEngine.setActivePage(previewData.snapshot.document.id, pageSummary.pageId);
    const rootNode = tempEngine.getNode(pageSummary.rootFrameId);
    const docW = Math.max(200, Number(rootNode?.size?.width || 1440));
    const docH = Math.max(200, Number(rootNode?.size?.height || 900));

    const containerW = Math.max(320, (canvasWrapEl?.clientWidth || 760) - 36);
    const zoom = activeZoomMode === '100'
      ? 1
      : activeZoomMode === 'custom'
        ? customZoom
        : Math.min(1, containerW / docW);
    lastComputedZoom = zoom;

    const cssW = Math.max(120, Math.round(docW * zoom));
    const cssH = Math.max(120, Math.round(docH * zoom));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    previewCanvas.style.width = `${cssW}px`;
    previewCanvas.style.height = `${cssH}px`;
    previewCanvas.width = Math.round(cssW * dpr);
    previewCanvas.height = Math.round(cssH * dpr);

    // Load custom fonts before rendering canvas so text metrics match actual font faces
    if (Array.isArray(previewData.fonts) && previewData.fonts.length > 0 && !previewFontCleanupNeeded) {
      previewFontCleanupNeeded = true;
      const fontsWithBytes = previewData.fonts.map((f) => ({
        ...f,
        binaryBytes: f.bytes instanceof Uint8Array ? f.bytes : undefined,
      }));
      try {
        await loadCustomFonts(fontsWithBytes, {
          assetBytesLoader: async (id) => {
            const hit = previewData.fonts.find((f) => f.id === id || f.assetId === id);
            return hit?.bytes ? { bytes: hit.bytes, mimeType: hit.mimeType } : null;
          },
        });
      } catch {
        // Fallback fonts remain active if font loading fails
      }
      if (mySeq !== renderSeq) return;
    }

    const assetMap = new Map();
    for (const a of previewData.assets || []) {
      if (a?.id && a?.bytes) {
        assetMap.set(a.id, a);
      }
    }

    previewCanvasEngine?.destroy?.();
    if (!previewImageCache) {
      previewImageCache = createImageCache({
        baseUrl: `${getWtfApiBase()}/assets`,
        loadAssetBytes: async (assetId) => {
          const hit = assetMap.get(assetId);
          return hit ? { bytes: hit.bytes, mimeType: hit.mimeType } : null;
        },
        onLoad: () => {
          previewCanvasEngine?.requestRender?.();
        },
      });
      previewImageCache.preloadAssets(previewData.assets || []);
    }

    previewCanvasEngine = createCanvasEngine({
      ctx,
      canvas: previewCanvas,
      documentEngine: tempEngine,
      documentId: previewData.snapshot.document.id,
      camera: { x: 0, y: 0, zoom },
      viewport: { width: cssW, height: cssH, dpr },
      grid: { enabled: false },
      showFrameLabels: false,
      autoStart: false,
      imageProvider: (assetId) => previewImageCache.getImageEntry(assetId),
    });
    previewCanvasEngine.renderNow();

    const vpInfo = previewData.viewports?.[viewportKey];
    const dprLabel = vpInfo?.deviceScaleFactor ? ` @ ${vpInfo.deviceScaleFactor}x` : '';
    const zoomPct = Math.round(zoom * 100);
    if (canvasMetaEl) {
      canvasMetaEl.textContent = `${Math.round(docW)}×${Math.round(docH)}px${dprLabel} · ${pageSummary.stats?.nodeCount || 0} nodes · ${zoomPct}%`;
    }
    updateZoomButtonsUi();
  }

  function updatePreviewViewport(viewportKey) {
    if (!activePreview) return;
    const hasDesktop = Boolean(activePreview.viewports?.desktop);
    const hasMobile = Boolean(activePreview.viewports?.mobile);
    let resolvedKey = viewportKey;
    if (resolvedKey === 'desktop' && !hasDesktop && hasMobile) resolvedKey = 'mobile';
    if (resolvedKey === 'mobile' && !hasMobile && hasDesktop) resolvedKey = 'desktop';
    activePreviewViewport = resolvedKey;

    for (const btn of vpSwitchButtons) {
      const key = btn.dataset.wtfViewVp;
      const available = key === 'desktop' ? hasDesktop : hasMobile;
      btn.disabled = !available;
      btn.classList.toggle('is-active', key === activePreviewViewport);
    }

    void renderReconstructedPreviewCanvas(activePreview, activePreviewViewport);
    renderLayerTree(activePreview, activePreviewViewport);
  }

  function setDetailTab(tabId) {
    activeDetailTab = tabId;
    for (const btn of detailTabButtons) {
      const active = btn.dataset.wtfDetailTab === tabId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    for (const p of detailPanels) {
      p.hidden = p.dataset.wtfDetailPanel !== tabId;
    }
  }

  function openPreviewModal(previewData, rawPackage) {
    releasePreviewResources();
    activePreview = previewData;
    activeRawPackage = rawPackage || activeRawPackage;
    activeZoomMode = 'fit';
    customZoom = 1;
    if (reopenBtn) reopenBtn.hidden = false;
    if (!modalBackdrop) return;

    setConfirmError('');
    if (previewUrlEl) previewUrlEl.textContent = previewData.sourceUrl || '';
    if (titleInput) titleInput.value = previewData.defaultTitle || 'Web Import';

    if (statNodesEl) statNodesEl.textContent = String(previewData.totals?.nodeCount || 0);
    if (statSvgsEl) statSvgsEl.textContent = String(previewData.totals?.svgCount || 0);
    if (statFontsEl) statFontsEl.textContent = String(previewData.totals?.fontCount || 0);
    if (statAssetsEl) statAssetsEl.textContent = String(previewData.totals?.assetCount || 0);
    if (statTextEl) statTextEl.textContent = String(previewData.totals?.textCount || 0);
    if (statImagesEl) statImagesEl.textContent = String(previewData.totals?.imageCount || 0);

    renderDiagnostics(previewData);
    renderResponsiveDiff(previewData);
    setDetailTab(activeDetailTab || 'layers');
    syncInsertCurrentAvailability();

    modalBackdrop.hidden = false;
    // Render after modal becomes visible so container width measurement is accurate
    updatePreviewViewport(previewData.viewports?.desktop ? 'desktop' : 'mobile');
    titleInput?.focus();
  }

  async function cancelAndCloseModal() {
    abortActiveWorker();
    if (modalBackdrop) modalBackdrop.hidden = true;
    releasePreviewResources();
    activePreview = null;
    activeRawPackage = null;
    if (reopenBtn) reopenBtn.hidden = true;
  }

  function buildDemoCommitPayload(previewData) {
    const tempEngine = createDocumentEngine();
    tempEngine.deserializeDocument(previewData.snapshot);
    const importedPagesNodes = (previewData.pagesSummary || []).map((ps) => {
      const flattened = tempEngine.flattenNodeTree(ps.pageId);
      return {
        pageId: ps.pageId,
        name: ps.name,
        nodes: flattened.map((entry) => entry.node),
      };
    });
    return {
      mode: 'current-page',
      title: previewData.defaultTitle || 'Web Import',
      importedPagesNodes,
      assets: (previewData.assets || []).map((a) => ({
        id: a.id,
        assetId: a.id,
        fileName: a.fileName,
        mimeType: a.mimeType,
        width: a.width,
        height: a.height,
        dataBase64: bytesToBase64(a.bytes),
      })),
      fonts: (previewData.fonts || []).map((f) => ({
        assetId: f.assetId || f.id,
        family: f.family,
        weight: f.weight || '400',
        style: f.style || 'normal',
        unicodeRange: f.unicodeRange || '',
        mimeType: f.mimeType || 'font/woff2',
        fileName: f.fileName || `${f.family}.woff2`,
        dataBase64: bytesToBase64(f.bytes),
      })),
    };
  }

  async function confirmImport(mode) {
    if (!activePreview || isConfirming) return;
    isConfirming = true;
    setConfirmError('');
    if (confirmNewBtn) confirmNewBtn.disabled = true;
    if (confirmCurrentBtn) confirmCurrentBtn.disabled = true;

    try {
      const requestedTitle = titleInput?.value?.trim() || activePreview.defaultTitle || 'Web Import';

      if (isDemoMode()) {
        if (mode !== 'current-page') {
          setConfirmError('Creating new documents is disabled in Demo mode. Use Insert into Current Page for session-only preview.');
          return;
        }
        const commitPayload = buildDemoCommitPayload(activePreview);
        const committed = await state.workspaceBackend.commitDemoWebToFramePackage(commitPayload, {
          mode: 'current-page',
        });

        releasePreviewResources();
        activePreview = null;
        activeRawPackage = null;
        if (reopenBtn) reopenBtn.hidden = true;
        if (modalBackdrop) modalBackdrop.hidden = true;

        tabsApi?.setActiveTab?.('leftnav', 'file');
        if (committed?.placed?.placed) {
          bus.emit('tool:select', { tool: 'move' });
          bus.emit('toast:show', {
            message: `Inserted ${committed.placed.totalNodes} native nodes into current session (not saved)`,
          });
        }
        return;
      }

      if (!activeRawPackage) {
        setConfirmError('Original capture package data is unavailable. Re-import the .hf-capture.json file.');
        return;
      }

      // Authoritative server validation + persistence strictly at commit time
      const pkgRes = await fetch('/api/web-to-frame/package', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': readCsrfToken(),
        },
        body: JSON.stringify({ capturePackage: activeRawPackage }),
      });
      const pkgBody = await pkgRes.json().catch(() => ({}));
      if (!pkgRes.ok || !pkgBody?.previewId) {
        setConfirmError(pkgBody?.error || 'Server rejected this capture package during verification.');
        return;
      }

      const meta = readProjectMeta();
      const targetDoc = state?.engine?.getDocument?.(state?.documentId);
      const payload = {
        previewId: pkgBody.previewId,
        mode,
        title: requestedTitle,
        ...(mode === 'current-page'
          ? {
            targetProjectSlug: meta?.projectKey || meta?.id || meta?.slug || state?.activeProjectKey,
            targetPageId: targetDoc?.activePageId || '',
          }
          : {}),
      };

      const res = await fetch('/api/web-to-frame/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': readCsrfToken(),
        },
        body: JSON.stringify(payload),
      });

      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setConfirmError(body?.error || 'Could not complete Web to Frame import.');
        return;
      }

      releasePreviewResources();
      activePreview = null;
      activeRawPackage = null;
      if (reopenBtn) reopenBtn.hidden = true;
      if (modalBackdrop) modalBackdrop.hidden = true;

      if (body.mode === 'new-document' && body.editorUrl) {
        if (state?.autosave?.flushIfNeeded) {
          await state.autosave.flushIfNeeded({ keepalive: true });
        }
        window.location.href = body.editorUrl;
        return;
      }

      if (body.mode === 'current-page') {
        if (Array.isArray(body.uploadedAssets) && body.uploadedAssets.length > 0) {
          state.projectAssets = [...body.uploadedAssets, ...(state.projectAssets || [])];
          state.imageCache?.preloadAssets?.(body.uploadedAssets);
          bus.emit('assets:updated', { assets: state.projectAssets });
        }
        if (Array.isArray(body.uploadedFonts) && body.uploadedFonts.length > 0) {
          const doc = state.engine?.getDocument?.(state.documentId);
          if (doc && typeof state.engine?.updateDocumentMetadata === 'function') {
            const existing = Array.isArray(doc.metadata?.customFonts) ? doc.metadata.customFonts : [];
            state.engine.updateDocumentMetadata(state.documentId, {
              ...(doc.metadata || {}),
              customFonts: [...existing, ...body.uploadedFonts],
            });
          } else if (doc) {
            doc.metadata = {
              ...(doc.metadata || {}),
              customFonts: [...(Array.isArray(doc.metadata?.customFonts) ? doc.metadata.customFonts : []), ...body.uploadedFonts],
            };
          }
          void loadCustomFonts(body.uploadedFonts, {
            baseUrl: '/api/assets',
            onLoad: () => state.canvasEngine?.requestRender?.(),
          });
          bus.emit('fonts:updated', { fonts: body.uploadedFonts });
        }

        const anchor = typeof state.getViewportCenterDocPoint === 'function'
          ? state.getViewportCenterDocPoint()
          : { x: 100, y: 100 };

        const placed = placeWebToFrameNodes({
          documentEngine: state.engine,
          documentId: state.documentId,
          targetPageId: targetDoc?.activePageId,
          importedPagesNodes: body.importedPagesNodes || [],
          anchorPosition: {
            x: Math.round((anchor?.x ?? 100) - 200),
            y: Math.round((anchor?.y ?? 100) - 120),
          },
          historyManager: state.historyManager,
          selectionEngine: state.selectionEngine,
        });

        if (placed.placed) {
          state.canvasEngine?.requestRender?.();
          bus.emit('layer:structure-changed', {
            action: 'web-to-frame',
            ids: placed.nodeIds,
          });
          bus.emit('tool:select', { tool: 'move' });
          tabsApi?.setActiveTab?.('leftnav', 'file');
          bus.emit('toast:show', {
            message: `Imported ${placed.totalNodes} native nodes into current page`,
          });
        }
      }
    } catch (err) {
      setConfirmError(err?.message || 'Network error while confirming Web to Frame import.');
    } finally {
      isConfirming = false;
      if (confirmNewBtn) confirmNewBtn.disabled = false;
      syncInsertCurrentAvailability();
    }
  }

  async function parseJsonPackageFile(file) {
    if (!file) return null;
    if (file.size > MAX_PACKAGE_BYTES) {
      throw new Error('This file is larger than 15 MB. Export a smaller capture package and try again.');
    }
    const rawText = await file.text();
    try {
      return JSON.parse(rawText);
    } catch {
      throw new Error('Selected file could not be read. Choose a valid .hf-capture.json file.');
    }
  }

  async function handlePackageImport(file) {
    if (isCapturing || !file) return;
    setPanelError('');

    setCapturingState(true, 'Reconstructing in browser...', file.name);
    try {
      const parsedPackage = await parseJsonPackageFile(file);
      const result = await processPackageClientSide(parsedPackage);
      if (!result?.ok) {
        setPanelError(result?.error || 'This capture package could not be imported.');
        return;
      }
      openPreviewModal(result, parsedPackage);
    } catch (err) {
      if (!err?.cancelled) {
        setPanelError(err?.message || 'Could not process the capture package.');
      }
    } finally {
      setCapturingState(false);
    }
  }

  async function handleAddViewportFile(file) {
    if (isCapturing || !file || !activeRawPackage) return;
    setConfirmError('');
    setCapturingState(true, 'Merging viewport...', file.name);

    try {
      const incoming = await parseJsonPackageFile(file);
      if (!incoming || incoming.format !== 'hf-frame-capture-package') {
        setConfirmError('Selected file is not a valid .hf-capture.json package.');
        return;
      }

      const merged = {
        ...activeRawPackage,
        viewports: {
          desktop: incoming.viewports?.desktop || activeRawPackage.viewports?.desktop || null,
          mobile: incoming.viewports?.mobile || activeRawPackage.viewports?.mobile || null,
        },
        assets: mergeArrayByKey(
          activeRawPackage.assets,
          incoming.assets,
          (a) => a.sha256 || a.url || a.id,
        ),
        fonts: mergeArrayByKey(
          activeRawPackage.fonts,
          incoming.fonts,
          (f) => f.sha256 || `${f.family}|${f.weight}|${f.style}`,
        ),
        iframePlaceholders: mergeArrayByKey(
          activeRawPackage.iframePlaceholders,
          incoming.iframePlaceholders,
          (i) => `${i.captureId}|${i.src}`,
        ),
        diagnostics: mergeArrayByKey(
          activeRawPackage.diagnostics,
          incoming.diagnostics,
          (d) => `${d.code}|${d.message}`,
        ),
      };

      const { computeSha256Hex, buildCanonicalIntegrityPayload } = await import('/packages/editor-core/src/webToFrame/capturePackage.js');
      const payloadSha256 = await computeSha256Hex(buildCanonicalIntegrityPayload(merged));
      merged.integrity = {
        ...(merged.integrity || {}),
        algorithm: 'SHA-256',
        payloadSha256,
      };

      const result = await processPackageClientSide(merged);
      if (!result?.ok) {
        setConfirmError(result?.error || 'Could not merge the second viewport package.');
        return;
      }
      openPreviewModal(result, merged);
    } catch (err) {
      if (!err?.cancelled) {
        setConfirmError(err?.message || 'Could not merge viewport package.');
      }
    } finally {
      setCapturingState(false);
      if (addVpInput) addVpInput.value = '';
    }
  }

  function selectPackageFile(file) {
    if (!file) return;
    setPanelError('');
    renderSelectedFile(file);
  }

  dropzoneEl?.addEventListener('click', (event) => {
    if (isCapturing) return;
    if (event.target.closest?.('[data-wtf-file-clear]')) return;
    packageInputEl?.click();
  });
  dropzoneEl?.addEventListener('keydown', (event) => {
    if (isCapturing) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      packageInputEl?.click();
    }
  });
  dropzoneEl?.addEventListener('dragover', (event) => {
    if (isCapturing) return;
    event.preventDefault();
    dropzoneEl.classList.add('is-dragover');
  });
  dropzoneEl?.addEventListener('dragleave', (event) => {
    if (!dropzoneEl.contains(event.relatedTarget)) {
      dropzoneEl.classList.remove('is-dragover');
    }
  });
  dropzoneEl?.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzoneEl.classList.remove('is-dragover');
    if (isCapturing) return;
    const dropped = event.dataTransfer?.files?.[0] || null;
    if (dropped) {
      selectPackageFile(dropped);
    }
  });

  fileClearBtn?.addEventListener('click', (event) => {
    event.stopPropagation();
    if (isCapturing) return;
    clearSelectedFile();
  });

  packageBtnEl?.addEventListener('click', () => {
    if (isCapturing) return;
    const fileToImport = selectedFile || packageInputEl?.files?.[0] || null;
    if (fileToImport) {
      void handlePackageImport(fileToImport);
    } else {
      packageInputEl?.click();
    }
  });
  packageInputEl?.addEventListener('change', () => {
    const picked = packageInputEl.files?.[0] || null;
    if (picked) {
      selectPackageFile(picked);
    }
  });

  addVpBtn?.addEventListener('click', () => {
    if (!isCapturing) addVpInput?.click();
  });
  addVpInput?.addEventListener('change', () => {
    const picked = addVpInput.files?.[0] || null;
    if (picked) void handleAddViewportFile(picked);
  });

  reopenBtn?.addEventListener('click', () => {
    if (activePreview) openPreviewModal(activePreview, activeRawPackage);
  });

  for (const btn of vpSwitchButtons) {
    btn.addEventListener('click', () => updatePreviewViewport(btn.dataset.wtfViewVp));
  }
  for (const btn of zoomButtons) {
    btn.addEventListener('click', () => {
      if (!activePreview) return;
      const mode = btn.dataset.wtfZoom;
      if (mode === 'fit') {
        activeZoomMode = 'fit';
      } else if (mode === '100') {
        activeZoomMode = '100';
      } else if (mode === 'in') {
        activeZoomMode = 'custom';
        customZoom = Math.min(2, Math.round((lastComputedZoom + 0.15) * 100) / 100);
      } else if (mode === 'out') {
        activeZoomMode = 'custom';
        customZoom = Math.max(0.2, Math.round((lastComputedZoom - 0.15) * 100) / 100);
      }
      void renderReconstructedPreviewCanvas(activePreview, activePreviewViewport);
    });
  }
  for (const btn of detailTabButtons) {
    btn.addEventListener('click', () => setDetailTab(btn.dataset.wtfDetailTab));
  }

  modalBackdrop?.querySelectorAll('[data-wtf-cancel]').forEach((btn) => {
    btn.addEventListener('click', () => void cancelAndCloseModal());
  });
  modalBackdrop?.addEventListener('click', (event) => {
    if (event.target === modalBackdrop) {
      void cancelAndCloseModal();
    }
  });
  confirmNewBtn?.addEventListener('click', () => void confirmImport('new-document'));
  confirmCurrentBtn?.addEventListener('click', () => void confirmImport('current-page'));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && modalBackdrop && !modalBackdrop.hidden) {
      event.preventDefault();
      void cancelAndCloseModal();
    }
  });

  const unsubOpen = bus.on('web-to-frame:open', () => {
    if (state?.workspaceCollapsed) {
      bus.emit('workspace:toggle-collapse');
    }
    tabsApi?.setActiveTab?.('leftnav', 'html-to-design');
    dropzoneEl?.focus?.();
  });

  function setDownloadFeedback(message = '', tone = '') {
    if (!downloadFeedbackEl) return;
    downloadFeedbackEl.classList.remove('is-success', 'is-error');
    if (!message) {
      downloadFeedbackEl.textContent = '';
      downloadFeedbackEl.hidden = true;
      return;
    }
    if (tone === 'success' || tone === 'error') {
      downloadFeedbackEl.classList.add(`is-${tone}`);
    }
    downloadFeedbackEl.textContent = message;
    downloadFeedbackEl.hidden = false;
  }

  function parseSafeDownloadFileName(contentDisposition, fallbackName) {
    const fallback = (fallbackName || 'hf-capture.zip').replace(/[^a-zA-Z0-9._-]/g, '-');
    if (!contentDisposition) return fallback;
    const match = /filename="([^"]+)"/i.exec(contentDisposition);
    if (!match || !match[1]) return fallback;
    const cleaned = match[1].replace(/[^a-zA-Z0-9._-]/g, '-');
    return cleaned.endsWith('.zip') ? cleaned : fallback;
  }

  function applyHfCaptureMeta(meta) {
    if (!downloadExtBtn && !extVersionEl) return;
    if (!meta || typeof meta !== 'object') return;
    if (meta.available && meta.version) {
      if (extVersionEl) {
        extVersionEl.textContent = `v${meta.version}`;
        extVersionEl.hidden = false;
      }
      if (typeof meta.downloadUrl === 'string' && meta.downloadUrl.startsWith('/api/web-to-frame/')) {
        extDownloadUrl = meta.downloadUrl;
        if (downloadExtBtn) downloadExtBtn.dataset.downloadUrl = meta.downloadUrl;
      }
      if (typeof meta.fileName === 'string' && meta.fileName.endsWith('.zip')) {
        extFileName = meta.fileName;
      }
      if (downloadExtBtn && !isDownloadingExt) {
        downloadExtBtn.disabled = false;
        downloadExtBtn.removeAttribute('aria-disabled');
      }
    } else if (meta.available === false) {
      if (extVersionEl) {
        extVersionEl.textContent = '';
        extVersionEl.hidden = true;
      }
      if (downloadExtBtn) {
        downloadExtBtn.disabled = true;
        downloadExtBtn.setAttribute('aria-disabled', 'true');
      }
      setDownloadFeedback('HF Capture archive is currently unavailable.', 'error');
    }
  }

  async function handleDownloadExtension() {
    if (isDownloadingExt || !downloadExtBtn || downloadExtBtn.disabled) return;
    isDownloadingExt = true;
    const defaultLabel = downloadExtLabel?.textContent || 'Download HF Capture';
    downloadExtBtn.disabled = true;
    downloadExtBtn.setAttribute('aria-busy', 'true');
    if (downloadExtLabel) downloadExtLabel.textContent = 'Preparing ZIP...';
    setDownloadFeedback('');

    try {
      const targetUrl = downloadExtBtn.dataset.downloadUrl || extDownloadUrl || '/api/web-to-frame/hf-capture.zip';
      const res = await fetch(targetUrl, {
        method: 'GET',
        cache: 'no-cache',
      });

      if (!res.ok) {
        const errPayload = await res.json().catch(() => null);
        const msg = errPayload?.error || 'Could not download HF Capture ZIP. Please try again.';
        setDownloadFeedback(msg, 'error');
        return;
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/zip') && !contentType.includes('application/octet-stream')) {
        setDownloadFeedback('Download failed: unexpected file format received.', 'error');
        return;
      }

      const blob = await res.blob();
      if (blob.size <= 22) {
        setDownloadFeedback('Download failed: archive appears empty or incomplete.', 'error');
        return;
      }

      const headerBytes = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
      if (headerBytes[0] !== 0x50 || headerBytes[1] !== 0x4b) {
        setDownloadFeedback('Download failed: invalid ZIP archive signature.', 'error');
        return;
      }

      const fileName = parseSafeDownloadFileName(
        res.headers.get('content-disposition'),
        extFileName,
      );
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = fileName;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

      setDownloadFeedback(
        `Downloaded ${fileName}. Extract the ZIP and select the hf-capture folder in Chrome or Edge.`,
        'success',
      );
      if (extGuideEl) {
        extGuideEl.open = true;
      }
    } catch {
      setDownloadFeedback('Could not download HF Capture ZIP. Check your connection and try again.', 'error');
    } finally {
      isDownloadingExt = false;
      if (downloadExtLabel) downloadExtLabel.textContent = defaultLabel;
      downloadExtBtn.removeAttribute('aria-busy');
      if (downloadExtBtn.getAttribute('aria-disabled') !== 'true') {
        downloadExtBtn.disabled = false;
      }
    }
  }

  downloadExtBtn?.addEventListener('click', () => {
    void handleDownloadExtension();
  });

  async function loadEngineStatus() {
    try {
      const res = await fetch(`${getWtfApiBase()}/status`);
      const data = await res.json().catch(() => null);
      if (res.ok && data?.hfCapture) {
        applyHfCaptureMeta(data.hfCapture);
      }
      if (!engineStatusEl) return;
      if (res.ok && data?.available) {
        engineStatusEl.textContent = 'Package Ready';
        engineStatusEl.classList.add('is-ready');
        engineStatusEl.classList.remove('is-unavailable');
      } else {
        engineStatusEl.textContent = 'Unavailable';
        engineStatusEl.classList.add('is-unavailable');
        engineStatusEl.classList.remove('is-ready');
      }
    } catch {
      if (!engineStatusEl) return;
      engineStatusEl.textContent = 'Unavailable';
      engineStatusEl.classList.add('is-unavailable');
      engineStatusEl.classList.remove('is-ready');
    }
  }

  syncInsertCurrentAvailability();
  void loadEngineStatus();

  return {
    openPanel() {
      bus.emit('web-to-frame:open');
    },
    destroy() {
      unsubOpen?.();
      abortActiveWorker();
      releasePreviewResources();
    },
  };
}
