export function initWorkspaceDrawer(root = document) {
  const scope = root && typeof root.querySelector === 'function' ? root : document;
  const shell = scope.querySelector('.workspace-shell');
  if (!shell || shell.dataset.wsDrawerBound === '1') {
    return { open: () => {}, close: () => {}, destroy: () => {} };
  }
  shell.dataset.wsDrawerBound = '1';

  const sidebar = shell.querySelector('.ws-sidebar');
  const scrim = shell.querySelector('[data-ws-drawer-scrim]');
  const closeBtn = shell.querySelector('[data-ws-drawer-close]');
  const toggles = Array.from(shell.querySelectorAll('[data-ws-drawer-toggle]'));
  if (!sidebar || toggles.length === 0) {
    return { open: () => {}, close: () => {}, destroy: () => {} };
  }

  let isOpen = false;
  let lastTriggerEl = null;
  const listeners = [];

  function on(target, type, handler, opts) {
    target.addEventListener(type, handler, opts);
    listeners.push(() => target.removeEventListener(type, handler, opts));
  }

  function syncState(nextOpen) {
    isOpen = Boolean(nextOpen);
    shell.classList.toggle('is-drawer-open', isOpen);
    document.body?.classList?.toggle('is-ws-drawer-open', isOpen);
    if (scrim) {
      scrim.hidden = !isOpen;
    }
    for (const btn of toggles) {
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
  }

  function openDrawer(triggerEl = null) {
    if (triggerEl) lastTriggerEl = triggerEl;
    syncState(true);
    const focusTarget = closeBtn || sidebar.querySelector('a, button, input, select, [tabindex]:not([tabindex="-1"])');
    if (focusTarget && typeof focusTarget.focus === 'function') {
      try {
        focusTarget.focus({ preventScroll: true });
      } catch {
        focusTarget.focus();
      }
    }
  }

  function closeDrawer({ restoreFocus = false } = {}) {
    if (!isOpen) return;
    syncState(false);
    const target = lastTriggerEl || toggles[0];
    if (restoreFocus && target && typeof target.focus === 'function') {
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
    }
  }

  for (const btn of toggles) {
    on(btn, 'click', (event) => {
      event.preventDefault();
      if (isOpen) {
        closeDrawer({ restoreFocus: false });
      } else {
        openDrawer(btn);
      }
    });
  }

  if (closeBtn) {
    on(closeBtn, 'click', (event) => {
      event.preventDefault();
      closeDrawer({ restoreFocus: true });
    });
  }

  if (scrim) {
    on(scrim, 'click', () => {
      closeDrawer({ restoreFocus: true });
    });
  }

  on(sidebar, 'click', (event) => {
    const link = event.target?.closest?.('a[href]');
    if (!link) return;
    if (typeof window !== 'undefined' && window.innerWidth <= 960) {
      closeDrawer({ restoreFocus: false });
    }
  });

  on(document, 'keydown', (event) => {
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      closeDrawer({ restoreFocus: true });
    }
  });

  if (typeof window !== 'undefined') {
    on(window, 'resize', () => {
      if (window.innerWidth > 960 && isOpen) {
        closeDrawer({ restoreFocus: false });
      }
    });
  }

  syncState(false);

  return {
    open: openDrawer,
    close: closeDrawer,
    destroy() {
      closeDrawer({ restoreFocus: false });
      delete shell.dataset.wsDrawerBound;
      for (const off of listeners) off();
    },
  };
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initWorkspaceDrawer(document);
    });
  } else {
    initWorkspaceDrawer(document);
  }
}
