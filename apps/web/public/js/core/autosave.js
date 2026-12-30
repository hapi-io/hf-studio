import { computeDualFnvHashSync } from './computeWorker.js';
import { createLocalDraftCache } from './localDraftCache.js';
import { createComputeWorkerClient } from './workerClient.js';

const WORKER_HASH_THRESHOLD_CHARS = 80_000;

const DEBOUNCE_MS = 700;

function readProjectMeta() {
  const el = typeof document !== 'undefined'
    ? document.getElementById('hf-frame-project-meta')
    : null;
  if (!el || !el.textContent) return null;
  try {
    const parsed = JSON.parse(el.textContent);
    const projectKey = (typeof parsed?.id === 'string' && parsed.id.trim() !== '')
      ? parsed.id.trim()
      : (typeof parsed?.slug === 'string' && parsed.slug.trim() !== '' ? parsed.slug.trim() : '');
    if (projectKey) {
      return { ...parsed, projectKey };
    }
  } catch {
    return null;
  }
  return null;
}

function readCsrfToken() {
  const meta = typeof document !== 'undefined'
    ? document.querySelector('meta[name="csrf-token"]')
    : null;
  return meta?.getAttribute('content') || '';
}

export function initAutosave({ state, bus }) {
  const meta = readProjectMeta();
  if (!meta) {
    return null;
  }

  let currentRevision = Number(meta.revision || 1);
  let lastSavedHash = null;
  let dirty = false;
  let inFlight = false;
  let inFlightPromise = null;
  let queuedDuringSave = false;
  let flushRequestedDuringSave = false;
  let keepaliveRequestedDuringSave = false;
  let conflictLocked = false;
  let debounceTimer = null;

  const indicatorEl = document.querySelector('[data-component="autosave-indicator"]');
  const statusTextEl = document.querySelector('[data-field="autosave-status"]');
  const retryBtn = document.querySelector('[data-action="autosave-retry"]');
  const docNameEl = document.querySelector('[data-field="doc-name"]');

  function renderStatus(saveState, label, { showRetry = false, retryLabel = 'Retry' } = {}) {
    if (indicatorEl) {
      indicatorEl.dataset.saveState = saveState;
    }
    if (statusTextEl) {
      statusTextEl.textContent = label;
    }
    if (retryBtn) {
      retryBtn.hidden = !showRetry;
      retryBtn.textContent = retryLabel;
      retryBtn.dataset.retryMode = retryLabel.toLowerCase();
    }
  }

  const isDemo = Boolean(state?.workspaceBackend?.isDemoMode?.() || meta.storageMode === 'demo' || meta.isDemo === true);
  if (isDemo) {
    renderStatus('session', 'Session only · Not saved');
    bus?.on?.('doc:renamed', (payload) => {
      const nextTitle = typeof payload?.title === 'string' ? payload.title.trim() : '';
      if (!nextTitle) return;
      if (docNameEl) {
        docNameEl.textContent = nextTitle;
      }
      const currentDoc = state?.engine?.getDocument?.(state.documentId);
      if (!currentDoc || currentDoc.name !== nextTitle) {
        state?.engine?.renameDocument?.(state.documentId, nextTitle);
      }
    });
    return {
      getRevision: () => currentRevision,
      isDirty: () => false,
      isConflictLocked: () => false,
      isDemoSessionOnly: () => true,
      flush: async () => true,
      flushIfNeeded: async () => true,
      markDirty: () => {},
      destroy: () => {},
    };
  }

  const isReadOnly = Boolean(meta.isReadOnly === true || meta.canEdit === false || meta.saveEndpoint === null || state?.isReadOnly === true);
  if (isReadOnly) {
    renderStatus('readonly', 'View only · Read-only');
    return {
      getRevision: () => currentRevision,
      isDirty: () => false,
      isConflictLocked: () => false,
      isReadOnly: () => true,
      flush: async () => true,
      flushIfNeeded: async () => true,
      markDirty: () => {},
      destroy: () => {},
    };
  }

  const workerClient = createComputeWorkerClient();
  const draftCache = createLocalDraftCache({
    userScope: meta.currentUserUuid || meta.ownerUuid || '',
    documentId: meta.id || meta.projectKey,
    isDemo: false,
    isReadOnly: false,
  });

  // Capture initial document hash so unchanged automatic saves skip redundant network writes
  try {
    const initialSerialized = state.engine.serializeDocument(state.documentId);
    if (typeof initialSerialized === 'string' && initialSerialized.length > 0) {
      if (initialSerialized.length < WORKER_HASH_THRESHOLD_CHARS) {
        lastSavedHash = computeDualFnvHashSync(initialSerialized);
      } else {
        void workerClient.fingerprintDocument(initialSerialized).then((hash) => {
          if (lastSavedHash === null && !dirty) {
            lastSavedHash = hash;
          }
        });
      }
    }
  } catch {
    // Non-fatal: first edit will save normally
  }

  function commitPendingEditorSession() {
    if (state?.textEditor?.isEditing?.()) {
      state.textEditor.commitEdit();
    }
    if (state?.penDraftApi?.isActive?.() && state?.penDraftApi?.hasValidGeometry?.()) {
      state.penDraftApi.commit({ switchToMove: false });
    }
  }

  async function saveNow({ keepalive = false, commitPending = false, force = false } = {}) {
    if (commitPending) {
      commitPendingEditorSession();
    }

    if (conflictLocked) {
      return false;
    }

    if (inFlight && inFlightPromise) {
      queuedDuringSave = true;
      flushRequestedDuringSave = true;
      keepaliveRequestedDuringSave = keepaliveRequestedDuringSave || keepalive;
      return inFlightPromise;
    }

    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    inFlight = true;
    queuedDuringSave = false;
    flushRequestedDuringSave = false;
    const useKeepalive = Boolean(keepalive || keepaliveRequestedDuringSave);
    keepaliveRequestedDuringSave = false;
    renderStatus('saving', 'Saving...');

    const runSave = (async () => {
      let serializedSnapshot;
      try {
        serializedSnapshot = state.engine.serializeDocument(state.documentId);
        if (typeof serializedSnapshot !== 'string' || !serializedSnapshot) {
          throw new Error('Empty serialized document');
        }
      } catch {
        inFlight = false;
        inFlightPromise = null;
        dirty = true;
        renderStatus('error', 'Serialize error', { showRetry: true, retryLabel: 'Retry' });
        return false;
      }

      // Hash small payloads synchronously so fetch() fires without an extra microtask gap; offload large docs to Worker
      const snapshotHash = serializedSnapshot.length < WORKER_HASH_THRESHOLD_CHARS
        ? computeDualFnvHashSync(serializedSnapshot)
        : await workerClient.fingerprintDocument(serializedSnapshot);
      if (!force && lastSavedHash !== null && snapshotHash === lastSavedHash && !queuedDuringSave) {
        inFlight = false;
        inFlightPromise = null;
        dirty = false;
        renderStatus('saved', 'Saved');
        void draftCache.clearDraft();
        return true;
      }

      // Persist temporary local recovery draft before network request (cleared once server confirms save)
      void draftCache.saveDraft({
        serializedSnapshot,
        baseRevision: currentRevision,
        hash: snapshotHash,
      });

      // Embed already-serialized JSON string directly (avoids redundant JSON.parse + JSON.stringify)
      const requestBody = `{"expectedRevision":${currentRevision},"snapshot":${serializedSnapshot}}`;

      try {
        const saveEndpoint = (typeof meta.saveEndpoint === 'string' && meta.saveEndpoint.startsWith('/api/'))
          ? meta.saveEndpoint
          : `/api/projects/${encodeURIComponent(meta.projectKey)}/document`;
        const response = await fetch(saveEndpoint, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': readCsrfToken(),
          },
          body: requestBody,
          keepalive: useKeepalive,
        });
        const saveOk = response.ok;
        const saveStatus = response.status;
        const payload = await response.json().catch(() => ({}));

        if (saveOk) {
          currentRevision = Number(payload.revision || currentRevision + 1);
          lastSavedHash = snapshotHash;
          void draftCache.clearDraft();
          if (typeof payload.title === 'string' && payload.title.trim()) {
            const serverTitle = payload.title.trim();
            if (docNameEl) {
              docNameEl.textContent = serverTitle;
            }
            const currentDoc = state?.engine?.getDocument?.(state.documentId);
            if (!currentDoc || currentDoc.name !== serverTitle) {
              state?.engine?.renameDocument?.(state.documentId, serverTitle);
              if (typeof document !== 'undefined') {
                document.title = `${serverTitle} — HF Frame`;
              }
              bus.emit('doc:title-synced', {
                id: meta.id || meta.projectKey,
                title: serverTitle,
              });
            }
          }
          inFlight = false;
          inFlightPromise = null;

          if (queuedDuringSave) {
            const shouldFlushNow = flushRequestedDuringSave;
            const nextKeepalive = keepaliveRequestedDuringSave;
            queuedDuringSave = false;
            flushRequestedDuringSave = false;
            keepaliveRequestedDuringSave = false;
            dirty = true;
            bus?.emit?.('doc:autosaved', {
              id: meta.id || meta.projectKey,
              revision: currentRevision,
            });
            if (shouldFlushNow) {
              return saveNow({ keepalive: nextKeepalive });
            }
            scheduleSave();
          } else {
            dirty = false;
            renderStatus('saved', 'Saved');
            bus?.emit?.('doc:autosaved', {
              id: meta.id || meta.projectKey,
              revision: currentRevision,
            });
          }
          return true;
        }

        inFlight = false;
        inFlightPromise = null;
        dirty = true;

        if (saveStatus === 409 && payload.code === 'REVISION_CONFLICT') {
          conflictLocked = true;
          queuedDuringSave = false;
          flushRequestedDuringSave = false;
          keepaliveRequestedDuringSave = false;
          renderStatus('conflict', 'Conflict detected', { showRetry: true, retryLabel: 'Reload' });
          bus.emit('toast:show', {
            message: 'Newer changes were saved elsewhere. Reload to inspect the latest revision before saving.',
          });
          return false;
        }

        if (saveStatus === 401 || saveStatus === 403) {
          renderStatus('error', 'Session expired', { showRetry: true, retryLabel: 'Sign in' });
          bus.emit('toast:show', {
            message: 'Your session expired or CSRF token is stale. Sign in in another tab before retrying.',
          });
          return false;
        }

        renderStatus('error', 'Save failed', { showRetry: true, retryLabel: 'Retry' });
        return false;
      } catch {
        inFlight = false;
        inFlightPromise = null;
        dirty = true;
        renderStatus('error', 'Offline · Unsaved', { showRetry: true, retryLabel: 'Retry' });
        return false;
      }
    })();

    inFlightPromise = runSave;
    return runSave;
  }

  function scheduleSave() {
    if (conflictLocked) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void saveNow();
    }, DEBOUNCE_MS);
  }

  function markDirty() {
    dirty = true;
    if (inFlight) {
      queuedDuringSave = true;
      return;
    }
    if (!conflictLocked) {
      renderStatus('dirty', 'Unsaved changes');
      scheduleSave();
    }
  }

  async function flushIfNeeded({ keepalive = false } = {}) {
    commitPendingEditorSession();
    if (conflictLocked) return false;
    if (!dirty && !inFlight && !queuedDuringSave) return true;
    return saveNow({ keepalive });
  }

  bus.on('history:changed', (payload) => {
    if (!payload || payload.reason === 'clear' || state?.activeBottomMode === 'dev') return;
    markDirty();
  });

  bus.on('page:changed', () => {
    if (state?.activeBottomMode === 'dev') return;
    dirty = true;
    if (!conflictLocked) {
      void saveNow();
    }
  });

  bus.on('doc:renamed', (payload) => {
    const nextTitle = typeof payload?.title === 'string' ? payload.title.trim() : '';
    if (!nextTitle) return;
    if (docNameEl) {
      docNameEl.textContent = nextTitle;
    }
    const currentDoc = state?.engine?.getDocument?.(state.documentId);
    if (!currentDoc || currentDoc.name !== nextTitle) {
      state?.engine?.renameDocument?.(state.documentId, nextTitle);
    }
  });

  bus.on('autosave:flush', () => {
    if (conflictLocked) {
      window.location.reload();
      return;
    }
    void saveNow({ commitPending: true });
  });

  const onRetryClick = () => {
    const mode = retryBtn.dataset.retryMode;
    if (mode === 'reload') {
      window.location.reload();
      return;
    }
    if (mode === 'sign in') {
      const returnPath = `${window.location.pathname || '/'}${window.location.search || ''}`;
      window.location.href = `/login?next=${encodeURIComponent(returnPath)}`;
      return;
    }
    void saveNow({ commitPending: true, force: true });
  };

  if (retryBtn) {
    retryBtn.addEventListener('click', onRetryClick);
  }

  function flushOnBackgroundExit() {
    if (conflictLocked) return;
    if (dirty || queuedDuringSave || state?.textEditor?.isEditing?.()) {
      void flushIfNeeded({ keepalive: true });
    }
  }

  const onBeforeUnload = (event) => {
    if (dirty || inFlight || queuedDuringSave || state?.textEditor?.isEditing?.()) {
      event.preventDefault();
      event.returnValue = '';
    }
  };

  const onPageHide = () => {
    flushOnBackgroundExit();
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      if (!conflictLocked && (dirty || queuedDuringSave)) {
        void saveNow({ keepalive: true });
      }
    }
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function destroy() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (retryBtn && typeof retryBtn.removeEventListener === 'function') {
      retryBtn.removeEventListener('click', onRetryClick);
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    workerClient.destroy();
    draftCache.close();
  }

  renderStatus('saved', 'Saved');

  return {
    getRevision: () => currentRevision,
    isDirty: () => dirty,
    isConflictLocked: () => conflictLocked,
    flush: (opts = {}) => saveNow({ commitPending: true, force: true, ...opts }),
    flushIfNeeded,
    markDirty,
    getWorkerClient: () => workerClient,
    getDraftCache: () => draftCache,
    destroy,
  };
}
