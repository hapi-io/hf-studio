/**
 * HF Studio — Public Landing Page Interactions
 * Loaded exclusively on GET /. Progressive enhancement only.
 */

function prefersReducedMotion() {
  return Boolean(
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
}

function initMobileMenu() {
  const toggle = document.querySelector('[data-lp-menu-toggle]');
  const drawer = document.querySelector('[data-lp-mobile-drawer]');
  if (!toggle || !drawer) return;

  const setOpen = (isOpen, { restoreFocus = false } = {}) => {
    toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    toggle.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Open navigation menu');
    drawer.hidden = !isOpen;
    if (!isOpen && restoreFocus) {
      toggle.focus();
    }
  };

  toggle.addEventListener('click', () => {
    const isExpanded = toggle.getAttribute('aria-expanded') === 'true';
    setOpen(!isExpanded);
  });

  drawer.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (link) {
      setOpen(false);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false, { restoreFocus: true });
    }
  });

  document.addEventListener('click', (event) => {
    if (toggle.getAttribute('aria-expanded') !== 'true') return;
    if (!drawer.contains(event.target) && !toggle.contains(event.target)) {
      setOpen(false);
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 768 && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
    }
  });
}

function initShowcaseTabs() {
  const tabList = document.querySelector('[data-lp-showcase-tabs]');
  if (!tabList) return;

  const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'));
  const panels = Array.from(document.querySelectorAll('[data-lp-showcase-panel]'));
  if (tabs.length === 0 || panels.length === 0) return;

  const activate = (nextTab, { focus = false } = {}) => {
    const targetId = nextTab.getAttribute('aria-controls');
    for (const tab of tabs) {
      const selected = tab === nextTab;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.setAttribute('tabindex', selected ? '0' : '-1');
    }
    for (const panel of panels) {
      panel.hidden = panel.id !== targetId;
    }
    if (focus) {
      nextTab.focus();
    }
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activate(tab));

    tab.addEventListener('keydown', (event) => {
      let nextIndex = -1;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = tabs.length - 1;

      if (nextIndex >= 0) {
        event.preventDefault();
        activate(tabs[nextIndex], { focus: true });
      }
    });
  });
}

function syncHeaderHeightVar() {
  const header = document.querySelector('.lp-header');
  if (!header) return 60;
  const measured = Math.round(header.getBoundingClientRect().height);
  if (measured > 0) {
    document.documentElement.style.setProperty('--lp-header-h', `${measured}px`);
    return measured;
  }
  return 60;
}

function getExpectedScrollPaddingTop() {
  const raw = getComputedStyle(document.documentElement).scrollPaddingTop;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : syncHeaderHeightVar() + 20;
}

function scrollToHashTarget(hash, { behavior = 'auto' } = {}) {
  if (!hash || hash === '#') return false;
  const id = decodeURIComponent(hash.slice(1));
  const target = id ? document.getElementById(id) : null;
  if (!target) return false;
  syncHeaderHeightVar();
  target.scrollIntoView({ behavior, block: 'start' });
  return true;
}

function initSmoothAnchors() {
  syncHeaderHeightVar();

  let userScrolled = false;
  const markUserScroll = () => {
    userScrolled = true;
  };
  window.addEventListener('wheel', markUserScroll, { passive: true, once: true });
  window.addEventListener('touchmove', markUserScroll, { passive: true, once: true });
  window.addEventListener('pointerdown', markUserScroll, { passive: true, once: true });

  const reconcileInitialHash = () => {
    if (userScrolled || !window.location.hash || window.location.hash === '#') return;
    const id = decodeURIComponent(window.location.hash.slice(1));
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    const expectedTop = getExpectedScrollPaddingTop();
    const actualTop = target.getBoundingClientRect().top;
    if (Math.abs(actualTop - expectedTop) > 2) {
      target.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  };

  if (window.location.hash && window.location.hash !== '#') {
    window.requestAnimationFrame(reconcileInitialHash);
    if (document.readyState !== 'complete') {
      window.addEventListener('load', reconcileInitialHash, { once: true });
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(reconcileInitialHash).catch(() => {});
    }
  }

  const anchorLinks = document.querySelectorAll('.lp-page a[href^="#"]');
  anchorLinks.forEach((link) => {
    link.addEventListener('click', (event) => {
      const href = link.getAttribute('href');
      if (!href || href === '#') return;
      const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
      if (!scrollToHashTarget(href, { behavior })) return;

      event.preventDefault();
      userScrolled = true;
      if (window.location.hash !== href && typeof history.pushState === 'function') {
        history.pushState(null, '', href);
      } else if (typeof history.replaceState === 'function') {
        history.replaceState(null, '', href);
      }
    });
  });

  window.addEventListener('popstate', () => {
    if (window.location.hash && window.location.hash !== '#') {
      scrollToHashTarget(window.location.hash, { behavior: 'auto' });
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  });

  window.addEventListener('hashchange', () => {
    if (window.location.hash && window.location.hash !== '#') {
      scrollToHashTarget(window.location.hash, { behavior: 'auto' });
    }
  });

  window.addEventListener('resize', syncHeaderHeightVar, { passive: true });
}

function initDemoProductSelector() {
  const modal = document.querySelector('[data-lp-demo-modal]');
  const triggers = Array.from(document.querySelectorAll('[data-lp-demo-open]'));
  if (!modal || triggers.length === 0) return;

  const closeButtons = Array.from(modal.querySelectorAll('[data-lp-demo-close]'));
  let lastTrigger = null;

  const getFocusable = () => Array.from(
    modal.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
  ).filter((el) => !el.hidden && el.offsetParent !== null);

  const openModal = (trigger) => {
    lastTrigger = trigger || document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    const focusables = getFocusable();
    if (focusables.length > 0) {
      focusables[0].focus();
    }
  };

  const closeModal = ({ restoreFocus = true } = {}) => {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    if (restoreFocus && lastTrigger && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus();
    }
  };

  triggers.forEach((btn) => {
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      openModal(btn);
    });
  });

  closeButtons.forEach((btn) => {
    btn.addEventListener('click', () => closeModal());
  });

  modal.addEventListener('click', (event) => {
    if (event.target === modal) {
      closeModal();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (modal.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key === 'Tab') {
      const focusables = getFocusable();
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
}

function boot() {
  initMobileMenu();
  initShowcaseTabs();
  initSmoothAnchors();
  initDemoProductSelector();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
