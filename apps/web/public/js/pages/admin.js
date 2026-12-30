import { initCustomDropdowns, setCustomDropdownValue } from '../components/dropdown.js';
import { initWorkspaceDrawer } from '../components/workspaceDrawer.js';

function initOneTimeCopyControls() {
  const buttons = document.querySelectorAll('[data-copy-trigger]');
  for (const btn of buttons) {
    const idleLabel = btn.textContent.trim();
    let resetTimer = null;
    btn.addEventListener('click', async () => {
      const box = btn.closest('[data-one-time-password-box], [data-one-time-secret-box]');
      const valueEl = box?.querySelector('[data-copy-value]');
      if (!valueEl) return;
      if (resetTimer) {
        clearTimeout(resetTimer);
      }
      try {
        await navigator.clipboard.writeText(valueEl.textContent.trim());
        btn.textContent = 'Copied';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(valueEl);
        const selection = window.getSelection();
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
        btn.textContent = 'Selected — Press Ctrl/Cmd+C';
      }
      resetTimer = window.setTimeout(() => {
        btn.textContent = idleLabel;
      }, 2400);
    });
  }
}

function initSafeDeleteConfirmation() {
  const form = document.querySelector('[data-delete-user-form]');
  if (!form) return;

  const expectedUsername = form.dataset.expectedUsername || '';
  const confirmInput = form.querySelector('[data-confirm-username-input]');
  const submitBtn = form.querySelector('[data-delete-user-btn]');
  const policySelect = form.querySelector('[data-project-policy-select]');
  const reassignField = form.querySelector('[data-reassign-field]');

  function syncDeleteButton() {
    if (!confirmInput || !submitBtn) return;
    submitBtn.disabled = confirmInput.value.trim() !== expectedUsername;
  }

  function syncPolicyVisibility() {
    if (!policySelect || !reassignField) return;
    reassignField.hidden = policySelect.value !== 'reassign';
  }

  confirmInput?.addEventListener('input', syncDeleteButton);
  policySelect?.addEventListener('change', syncPolicyVisibility);

  syncDeleteButton();
  syncPolicyVisibility();
}

function initAdminConfirmDialog() {
  const overlay = document.querySelector('[data-admin-confirm-overlay]');
  if (!overlay) return;

  const titleEl = overlay.querySelector('[data-admin-confirm-title]');
  const messageEl = overlay.querySelector('[data-admin-confirm-message]');
  const cancelBtn = overlay.querySelector('[data-admin-confirm-cancel]');
  const approveBtn = overlay.querySelector('[data-admin-confirm-accept]');

  let pendingForm = null;
  let lastTrigger = null;

  function closeDialog() {
    overlay.hidden = true;
    pendingForm = null;
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus();
    }
    lastTrigger = null;
  }

  // Use event delegation so confirm dialogs keep working after live filter swaps.
  document.addEventListener('submit', (event) => {
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    if (!form || !form.hasAttribute('data-confirm-action-form')) return;
    if (form.dataset.confirmed === '1') {
      return;
    }
    event.preventDefault();
    pendingForm = form;
    lastTrigger = form.querySelector('button[type="submit"]');
    if (titleEl) titleEl.textContent = form.dataset.confirmTitle || 'Confirm Action';
    if (messageEl) messageEl.textContent = form.dataset.confirmMessage || 'Are you sure you want to proceed?';
    if (approveBtn) {
      approveBtn.textContent = form.dataset.confirmLabel || 'Confirm';
      approveBtn.className = form.dataset.confirmDanger === '1'
        ? 'site-btn site-btn--danger site-btn--sm'
        : 'site-btn site-btn--primary site-btn--sm';
    }
    overlay.hidden = false;
    approveBtn?.focus();
  });

  cancelBtn?.addEventListener('click', closeDialog);

  approveBtn?.addEventListener('click', () => {
    if (!pendingForm) return;
    const formToSubmit = pendingForm;
    formToSubmit.dataset.confirmed = '1';
    const triggerBtn = formToSubmit.querySelector('button[type="submit"]');
    if (triggerBtn) {
      triggerBtn.setAttribute('aria-busy', 'true');
    }
    overlay.hidden = true;
    formToSubmit.submit();
  });

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      closeDialog();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !overlay.hidden) {
      closeDialog();
    }
  });
}

function initAdminSubmitFeedback() {
  document.addEventListener('submit', (event) => {
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    if (!form || !form.closest('.adm-container')) return;
    const method = (form.getAttribute('method') || 'GET').toUpperCase();
    if (method !== 'POST') return;
    if (form.hasAttribute('data-confirm-action-form') && form.dataset.confirmed !== '1') {
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    if (btn && !btn.disabled) {
      btn.setAttribute('aria-busy', 'true');
    }
  });
}

function initAdminInstantFilters() {
  const form = document.querySelector('form[data-admin-filter-toolbar]');
  if (!form) return;

  initCustomDropdowns({ root: form });

  const baseAction = form.dataset.baseAction || form.getAttribute('action') || window.location.pathname;
  const resultsEl = document.querySelector('[data-admin-results]');
  const countEl = document.querySelector('[data-admin-count]');
  const errorEl = document.querySelector('[data-admin-filter-error]');
  const resetLink = form.querySelector('[data-admin-filter-reset]');
  const searchInput = form.querySelector('[data-admin-search-input]');
  const searchClearBtn = form.querySelector('[data-admin-search-clear]');
  const filterItems = Array.from(form.querySelectorAll('[data-admin-filter-item]'));

  let activeController = null;
  let searchTimer = null;

  function getFilterControls() {
    return filterItems
      .map((item) => {
        const input = item.querySelector('[data-filter-input]');
        const dropdown = item.querySelector('[data-component="custom-dropdown"]');
        if (!input || !dropdown) return null;
        return {
          name: input.dataset.filterInput || input.name,
          defaultValue: input.dataset.defaultValue ?? 'all',
          input,
          dropdown,
        };
      })
      .filter(Boolean);
  }

  function hasActiveState() {
    const controls = getFilterControls();
    const filterActive = controls.some((ctrl) => ctrl.input.value !== ctrl.defaultValue);
    const searchActive = Boolean((searchInput?.value || '').trim());
    return filterActive || searchActive;
  }

  function syncUtilityVisibility() {
    const searchText = searchInput?.value || '';
    if (searchClearBtn) {
      searchClearBtn.hidden = searchText.length === 0;
    }
    if (resetLink) {
      resetLink.hidden = !hasActiveState();
    }
  }

  function buildTargetUrl() {
    const params = new URLSearchParams();
    for (const ctrl of getFilterControls()) {
      const val = ctrl.input.value;
      if (val && val !== ctrl.defaultValue) {
        params.set(ctrl.name, val);
      }
    }
    const q = (searchInput?.value || '').trim().slice(0, 120);
    if (q) {
      params.set('q', q);
    }
    const qs = params.toString();
    return qs ? `${baseAction}?${qs}` : baseAction;
  }

  function setErrorNotice(message) {
    if (!errorEl) return;
    const textEl = errorEl.querySelector('[data-admin-filter-error-text]');
    if (!message) {
      errorEl.hidden = true;
      if (textEl) textEl.textContent = '';
      return;
    }
    if (textEl) textEl.textContent = message;
    errorEl.hidden = false;
  }

  async function applyFilters({ pushHistory = true, skipHistory = false, targetUrlOverride = null } = {}) {
    if (!resultsEl) return;
    const targetUrl = targetUrlOverride || buildTargetUrl();

    if (activeController) {
      activeController.abort();
    }
    activeController = new AbortController();
    const currentController = activeController;

    setErrorNotice('');
    resultsEl.setAttribute('aria-busy', 'true');
    resultsEl.classList.add('is-loading');

    try {
      const response = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          Accept: 'text/html',
          'X-Requested-With': 'fetch',
        },
        credentials: 'same-origin',
        signal: currentController.signal,
      });

      if (response.redirected && response.url.includes('/login')) {
        window.location.href = response.url;
        return;
      }

      if (!response.ok) {
        throw new Error(`Request failed (${response.status})`);
      }

      const htmlText = await response.text();
      if (currentController.signal.aborted) return;

      const parser = new DOMParser();
      const nextDoc = parser.parseFromString(htmlText, 'text/html');
      const nextResults = nextDoc.querySelector('[data-admin-results]');
      const nextCount = nextDoc.querySelector('[data-admin-count]');

      if (!nextResults) {
        throw new Error('Unexpected response format');
      }

      // Same-origin server-rendered EJS HTML; adopt nodes safely without innerHTML sinks.
      const adoptChildren = (target, source) => {
        const nodes = [];
        for (const child of Array.from(source.childNodes)) {
          nodes.push(document.importNode(child, true));
        }
        target.replaceChildren(...nodes);
      };
      adoptChildren(resultsEl, nextResults);
      if (countEl && nextCount) {
        adoptChildren(countEl, nextCount);
      }

      if (!skipHistory) {
        if (pushHistory && window.location.pathname + window.location.search !== targetUrl) {
          window.history.pushState({ admFiltersUrl: targetUrl }, '', targetUrl);
        } else {
          window.history.replaceState({ admFiltersUrl: targetUrl }, '', targetUrl);
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      setErrorNotice('Unable to refresh filtered results. Please try again.');
    } finally {
      if (activeController === currentController) {
        resultsEl.removeAttribute('aria-busy');
        resultsEl.classList.remove('is-loading');
        activeController = null;
      }
    }
  }

  function resetAllFilters() {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    for (const ctrl of getFilterControls()) {
      ctrl.input.value = ctrl.defaultValue;
      setCustomDropdownValue(ctrl.dropdown, ctrl.defaultValue, { emitChange: false });
    }
    if (searchInput) {
      searchInput.value = '';
    }
    syncUtilityVisibility();
    applyFilters({ pushHistory: true });
  }

  for (const ctrl of getFilterControls()) {
    ctrl.dropdown.addEventListener('change', (event) => {
      const nextValue = event?.detail?.value ?? ctrl.dropdown.dataset.value ?? ctrl.defaultValue;
      ctrl.input.value = nextValue;
      syncUtilityVisibility();
      if (searchTimer) {
        clearTimeout(searchTimer);
        searchTimer = null;
      }
      applyFilters({ pushHistory: true });
    });
  }

  if (searchInput) {
    searchInput.addEventListener('input', () => {
      syncUtilityVisibility();
      if (searchTimer) {
        clearTimeout(searchTimer);
      }
      searchTimer = window.setTimeout(() => {
        searchTimer = null;
        applyFilters({ pushHistory: false });
      }, 220);
    });

    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && searchInput.value) {
        event.preventDefault();
        if (searchTimer) {
          clearTimeout(searchTimer);
          searchTimer = null;
        }
        searchInput.value = '';
        syncUtilityVisibility();
        applyFilters({ pushHistory: true });
      }
    });
  }

  searchClearBtn?.addEventListener('click', () => {
    if (!searchInput) return;
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    searchInput.value = '';
    syncUtilityVisibility();
    searchInput.focus();
    applyFilters({ pushHistory: true });
  });

  resetLink?.addEventListener('click', (event) => {
    event.preventDefault();
    resetAllFilters();
  });

  resultsEl?.addEventListener('click', (event) => {
    const emptyReset = event.target instanceof Element
      ? event.target.closest('[data-admin-filter-reset]')
      : null;
    if (!emptyReset) return;
    event.preventDefault();
    resetAllFilters();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    applyFilters({ pushHistory: true });
  });

  window.addEventListener('popstate', () => {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    const params = new URLSearchParams(window.location.search);
    for (const ctrl of getFilterControls()) {
      const raw = params.get(ctrl.name);
      const nextVal = raw && ctrl.dropdown.querySelector(`[role="option"][data-value="${CSS.escape(raw)}"]`)
        ? raw
        : ctrl.defaultValue;
      ctrl.input.value = nextVal;
      setCustomDropdownValue(ctrl.dropdown, nextVal, { emitChange: false });
    }
    if (searchInput) {
      searchInput.value = (params.get('q') || '').slice(0, 120);
    }
    syncUtilityVisibility();
    applyFilters({ skipHistory: true, targetUrlOverride: window.location.pathname + window.location.search });
  });

  syncUtilityVisibility();
}

function initAdminButtonFeedback() {
  const errorButtons = document.querySelectorAll('.adm-container [data-state="error"]');
  for (const btn of errorButtons) {
    const idleText = btn.dataset.idleLabel || 'Generate Recovery Link';
    window.setTimeout(() => {
      btn.dataset.state = 'idle';
      if (btn.textContent.trim() === 'Generation Failed') {
        btn.textContent = idleText;
      }
    }, 2800);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initWorkspaceDrawer(document);
  initOneTimeCopyControls();
  initSafeDeleteConfirmation();
  initAdminConfirmDialog();
  initAdminSubmitFeedback();
  initAdminInstantFilters();
  initAdminButtonFeedback();
});
