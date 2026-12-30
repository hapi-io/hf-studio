/**
 * HF Studio Documentation Center Client Controller (Stage 22)
 * - Color Mode persistence (Dark UI3 default / Light)
 * - Real-time search modal with keyboard navigation & focus restoration
 * - Mobile sidebar drawer & active section scrollspy
 * - Theme-aware Canvas coding-graphics illustrations
 */

const THEME_STORAGE_KEY = 'hf-studio.docs.theme';

function safeStorageGet(key) {
  try {
    return window.localStorage?.getItem(key) || null;
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    window.localStorage?.setItem(key, value);
  } catch {
    // Ignore restricted storage contexts
  }
}

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

function readSearchIndex() {
  const el = document.getElementById('hf-docs-search-index');
  if (!el?.textContent) return [];
  try {
    const parsed = JSON.parse(el.textContent);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendHighlightedText(parent, text, queryTerms) {
  const str = String(text || '');
  if (!str) return;
  if (!queryTerms || queryTerms.length === 0) {
    parent.appendChild(document.createTextNode(str));
    return;
  }

  const lower = str.toLowerCase();
  let cursor = 0;
  while (cursor < str.length) {
    let bestIdx = -1;
    let bestLen = 0;
    for (const term of queryTerms) {
      if (!term) continue;
      const idx = lower.indexOf(term, cursor);
      if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
        bestIdx = idx;
        bestLen = term.length;
      }
    }
    if (bestIdx === -1) {
      parent.appendChild(document.createTextNode(str.slice(cursor)));
      break;
    }
    if (bestIdx > cursor) {
      parent.appendChild(document.createTextNode(str.slice(cursor, bestIdx)));
    }
    const mark = document.createElement('mark');
    mark.className = 'docs-search-mark';
    mark.textContent = str.slice(bestIdx, bestIdx + bestLen);
    parent.appendChild(mark);
    cursor = bestIdx + bestLen;
  }
}

function scoreAndFilterItems(items, rawQuery) {
  const trimmed = String(rawQuery || '').trim().toLowerCase();
  if (!trimmed) {
    return items.filter((item) => item.kind === 'article').slice(0, 8);
  }

  const terms = trimmed.split(/\s+/).filter(Boolean);
  const scored = [];

  for (const item of items) {
    const hay = item.searchText || '';
    let matchesAll = true;
    for (const term of terms) {
      if (!hay.includes(term)) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;

    let score = 0;
    const titleLower = String(item.articleTitle || '').toLowerCase();
    const secLower = String(item.sectionTitle || '').toLowerCase();
    const catLower = String(item.category || '').toLowerCase();

    if (secLower === trimmed || titleLower === trimmed) score += 120;
    if (secLower.includes(trimmed)) score += 60;
    if (titleLower.includes(trimmed)) score += 50;
    if (catLower.includes(trimmed)) score += 20;
    for (const term of terms) {
      if (secLower.includes(term)) score += 18;
      if (titleLower.includes(term)) score += 14;
    }
    if (item.kind === 'article') score += 8;

    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 24).map((entry) => entry.item);
}

/* =========================================================
   THEME-AWARE HTML CANVAS CODING GRAPHICS
   ========================================================= */
function readIllustrationPalette(rootEl) {
  const cs = getComputedStyle(rootEl);
  const val = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  return {
    bg: val('--dill-canvas', '#252629'),
    panel: val('--dill-panel', '#1f2023'),
    panel2: val('--dill-panel-2', '#2b2c31'),
    stroke: val('--dill-stroke', 'rgba(255,255,255,0.16)'),
    strokeSoft: val('--dill-stroke-soft', 'rgba(255,255,255,0.08)'),
    ink: val('--dill-ink', '#f3f4f6'),
    muted: val('--dill-ink-muted', '#a1a6b3'),
    accent: val('--dill-accent', '#0d99ff'),
    accentSoft: val('--dill-accent-soft', 'rgba(13,153,255,0.18)'),
    magenta: val('--dill-magenta', '#ff4fd8'),
  };
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function renderZoomPanCanvas(ctx, w, h, p, t) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle pixel grid
  ctx.strokeStyle = p.strokeSoft;
  ctx.lineWidth = 1;
  const step = 28;
  for (let gx = 0; gx < w; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx + 0.5, 0);
    ctx.lineTo(gx + 0.5, h);
    ctx.stroke();
  }
  for (let gy = 0; gy < h; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy + 0.5);
    ctx.lineTo(w, gy + 0.5);
    ctx.stroke();
  }

  const panX = Math.sin(t * 1.1) * 14;
  const panY = Math.cos(t * 0.9) * 8;
  const cx = 190 + panX;
  const cy = 54 + panY;

  // Frame artboard in infinite canvas
  drawRoundedRect(ctx, cx, cy, 250, 118, 8);
  ctx.fillStyle = p.panel;
  ctx.fill();
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  drawRoundedRect(ctx, cx + 18, cy + 20, 108, 76, 6);
  ctx.fillStyle = p.accentSoft;
  ctx.fill();
  ctx.strokeStyle = p.accent;
  ctx.stroke();

  drawRoundedRect(ctx, cx + 140, cy + 20, 92, 34, 5);
  ctx.fillStyle = p.panel2;
  ctx.fill();
  drawRoundedRect(ctx, cx + 140, cy + 62, 92, 34, 5);
  ctx.fillStyle = p.panel2;
  ctx.fill();

  // Pan directional crosshair indicator
  ctx.strokeStyle = p.magenta;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(110, 110);
  ctx.lineTo(cx + 12, cy + 56);
  ctx.stroke();
  ctx.setLineDash([]);

  // Hand / Space badge & Zoom readout
  drawRoundedRect(ctx, 20, 18, 168, 30, 6);
  ctx.fillStyle = p.panel;
  ctx.fill();
  ctx.strokeStyle = p.stroke;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = p.ink;
  ctx.font = '600 11.5px "DM Sans", sans-serif';
  ctx.fillText('Space + Drag / Hand (H)', 32, 37);

  drawRoundedRect(ctx, w - 186, 18, 166, 30, 6);
  ctx.fillStyle = p.panel;
  ctx.fill();
  ctx.strokeStyle = p.accent;
  ctx.stroke();
  ctx.fillStyle = p.accent;
  ctx.font = '600 11.5px "JetBrains Mono", monospace';
  ctx.fillText('100% (Shift+0) · Fit', w - 174, 37);
}

function renderSmartGuidesCanvas(ctx, w, h, p, t) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);

  // Reference Card A
  drawRoundedRect(ctx, 96, 48, 146, 116, 8);
  ctx.fillStyle = p.panel;
  ctx.fill();
  ctx.strokeStyle = p.stroke;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = p.ink;
  ctx.font = '600 12px "DM Sans", sans-serif';
  ctx.fillText('Reference Card', 120, 110);

  // Gently snapping Moving Card B
  const snapOffset = Math.max(0, Math.sin(t * 1.4)) < 0.35 ? 0 : Math.round(Math.sin(t * 1.4) * 18);
  const bx = 328;
  const by = 48 + snapOffset;

  drawRoundedRect(ctx, bx, by, 160, 116, 8);
  ctx.fillStyle = p.accentSoft;
  ctx.fill();
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = p.ink;
  ctx.fillText(snapOffset === 0 ? 'Snapped to Top Edge' : 'Moving (Alt bypasses)', bx + 18, by + 62);

  if (snapOffset === 0) {
    // Magenta alignment guides & spacing badge
    ctx.strokeStyle = p.magenta;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(80, 48);
    ctx.lineTo(520, 48);
    ctx.moveTo(80, 164);
    ctx.lineTo(520, 164);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.moveTo(242, 106);
    ctx.lineTo(328, 106);
    ctx.stroke();

    drawRoundedRect(ctx, 266, 94, 38, 22, 4);
    ctx.fillStyle = p.magenta;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillText('86px', 271, 109);
  }
}

function renderPenBezierCanvas(ctx, w, h, p) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);

  // Straight segment left side
  ctx.strokeStyle = p.stroke;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(84, 136);
  ctx.lineTo(176, 68);
  ctx.stroke();

  // Smooth cubic curve
  const p0 = { x: 176, y: 68 };
  const c1 = { x: 248, y: 28 };
  const c2 = { x: 326, y: 150 };
  const p1 = { x: 422, y: 100 };
  const p2 = { x: 546, y: 62 };

  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(84, 136);
  ctx.lineTo(p0.x, p0.y);
  ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p1.x, p1.y);
  ctx.quadraticCurveTo(492, 58, p2.x, p2.y);
  ctx.stroke();

  // Tangent handle lines
  ctx.strokeStyle = p.magenta;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(c1.x, c1.y);
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(c2.x, c2.y);
  ctx.stroke();

  // Control handles (circles)
  for (const hPt of [c1, c2]) {
    ctx.beginPath();
    ctx.arc(hPt.x, hPt.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = p.magenta;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Anchor points (squares)
  for (const aPt of [{ x: 84, y: 136 }, p0, p1, p2]) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(aPt.x - 4, aPt.y - 4, 8, 8);
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(aPt.x - 4, aPt.y - 4, 8, 8);
  }

  ctx.fillStyle = p.ink;
  ctx.font = '600 11.5px "DM Sans", sans-serif';
  ctx.fillText('Click = Corner Point', 54, 196);
  ctx.fillStyle = p.muted;
  ctx.fillText('Drag = Bézier Handles', 248, 196);
  ctx.fillText('Click first anchor = Close path', 426, 196);
}

function initDocsCanvases(rootEl) {
  const canvases = Array.from(document.querySelectorAll('canvas[data-ill-canvas]'));
  if (canvases.length === 0) return { redraw() {} };

  const reduced = prefersReducedMotion();
  let startTs = performance.now();
  let rafId = null;

  function drawAll(now) {
    const palette = readIllustrationPalette(rootEl);
    const t = reduced ? 0 : (now - startTs) / 1000;

    for (const canvas of canvases) {
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(300, Math.round(canvas.clientWidth || 640));
      const cssH = 220;
      const targetW = cssW * dpr;
      const targetH = cssH * dpr;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = palette.bg;
      ctx.fillRect(0, 0, cssW, cssH);

      const logicalW = 640;
      const logicalH = 220;
      const fitScale = Math.min(1, cssW / logicalW);
      const offsetX = (cssW - logicalW * fitScale) / 2;
      const offsetY = (cssH - logicalH * fitScale) / 2;
      ctx.translate(offsetX, offsetY);
      ctx.scale(fitScale, fitScale);

      const kind = canvas.dataset.illCanvas;
      if (kind === 'zoom-pan') {
        renderZoomPanCanvas(ctx, logicalW, logicalH, palette, t);
      } else if (kind === 'smart-guides') {
        renderSmartGuidesCanvas(ctx, logicalW, logicalH, palette, t);
      } else if (kind === 'pen-bezier') {
        renderPenBezierCanvas(ctx, logicalW, logicalH, palette);
      }
      ctx.restore();
    }

    if (!reduced) {
      rafId = window.requestAnimationFrame(drawAll);
    }
  }

  function redrawOnce() {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    drawAll(performance.now());
  }

  redrawOnce();
  window.addEventListener('resize', redrawOnce);
  return { redraw: redrawOnce };
}

/* =========================================================
   MAIN INITIALIZATION
   ========================================================= */
function initDocsPage() {
  const rootEl = document.querySelector('[data-docs-root]');
  if (!rootEl) return;

  const modalBackdrop = document.querySelector('[data-docs-search-modal]');
  const themeButtons = Array.from(document.querySelectorAll('[data-docs-theme-toggle]'));
  const themeLabels = Array.from(document.querySelectorAll('[data-docs-theme-label]'));

  const canvasCtrl = initDocsCanvases(rootEl);

  function applyTheme(nextTheme) {
    const resolved = nextTheme === 'light' ? 'light' : 'dark';
    rootEl.dataset.docsTheme = resolved;
    if (modalBackdrop) {
      modalBackdrop.dataset.docsTheme = resolved;
    }
    for (const btn of themeButtons) {
      btn.setAttribute('aria-pressed', resolved === 'light' ? 'true' : 'false');
    }
    for (const label of themeLabels) {
      label.textContent = resolved === 'light' ? 'Light' : 'Dark';
    }
    safeStorageSet(THEME_STORAGE_KEY, resolved);
    canvasCtrl.redraw();
  }

  const savedTheme = safeStorageGet(THEME_STORAGE_KEY);
  applyTheme(savedTheme === 'light' ? 'light' : 'dark');

  for (const btn of themeButtons) {
    btn.addEventListener('click', () => {
      const current = rootEl.dataset.docsTheme === 'light' ? 'light' : 'dark';
      applyTheme(current === 'light' ? 'dark' : 'light');
    });
  }

  /* ---------------------------------------------------------
     MOBILE SIDEBAR DRAWER
     --------------------------------------------------------- */
  const sidebarEl = document.querySelector('[data-docs-sidebar]');
  const drawerBackdrop = document.querySelector('[data-docs-drawer-backdrop]');
  const drawerOpenBtn = document.querySelector('[data-docs-drawer-open]');
  const drawerCloseBtn = document.querySelector('[data-docs-drawer-close]');
  let lastDrawerTrigger = null;

  function openDrawer(trigger) {
    if (!sidebarEl) return;
    lastDrawerTrigger = trigger || drawerOpenBtn;
    sidebarEl.classList.add('is-open');
    if (drawerBackdrop) drawerBackdrop.hidden = false;
    drawerOpenBtn?.setAttribute('aria-expanded', 'true');
    drawerCloseBtn?.focus();
  }

  function closeDrawer({ restoreFocus = true } = {}) {
    if (!sidebarEl?.classList.contains('is-open')) return;
    sidebarEl.classList.remove('is-open');
    if (drawerBackdrop) drawerBackdrop.hidden = true;
    drawerOpenBtn?.setAttribute('aria-expanded', 'false');
    if (restoreFocus && lastDrawerTrigger && typeof lastDrawerTrigger.focus === 'function') {
      lastDrawerTrigger.focus();
    }
    lastDrawerTrigger = null;
  }

  drawerOpenBtn?.addEventListener('click', () => openDrawer(drawerOpenBtn));
  drawerCloseBtn?.addEventListener('click', () => closeDrawer({ restoreFocus: true }));
  drawerBackdrop?.addEventListener('click', () => closeDrawer({ restoreFocus: true }));

  sidebarEl?.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (link && window.innerWidth <= 960) {
      closeDrawer({ restoreFocus: false });
    }
  });

  /* ---------------------------------------------------------
     IN-PAGE TOC & SUBLINK SCROLLSPY
     --------------------------------------------------------- */
  const sections = Array.from(document.querySelectorAll('.docs-section[id]'));
  const tocLinks = Array.from(document.querySelectorAll('[data-docs-toc-link]'));
  const subLinks = Array.from(document.querySelectorAll('[data-docs-sublink]'));

  function setActiveSectionId(sectionId) {
    for (const link of tocLinks) {
      link.classList.toggle('is-active', link.dataset.docsTocLink === sectionId);
    }
    for (const link of subLinks) {
      link.classList.toggle('is-active', link.dataset.docsSublink === sectionId);
    }
  }

  if (sections.length > 0) {
    const initialHash = window.location.hash ? window.location.hash.slice(1) : '';
    const matchingInitial = sections.find((s) => s.id === initialHash);
    setActiveSectionId((matchingInitial || sections[0]).id);

    if (typeof window.IntersectionObserver === 'function') {
      const observer = new IntersectionObserver(
        (entries) => {
          const visible = entries
            .filter((entry) => entry.isIntersecting)
            .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
          if (visible[0]?.target?.id) {
            setActiveSectionId(visible[0].target.id);
          }
        },
        {
          rootMargin: '-12% 0px -65% 0px',
          threshold: 0.05,
        },
      );
      for (const sec of sections) observer.observe(sec);
    }
  }

  /* ---------------------------------------------------------
     REAL-TIME SEARCH MODAL
     --------------------------------------------------------- */
  const searchOpenButtons = Array.from(document.querySelectorAll('[data-docs-search-open]'));
  const searchInput = document.querySelector('[data-docs-search-input]');
  const searchResultsEl = document.querySelector('[data-docs-search-results]');
  const searchEmptyEl = document.querySelector('[data-docs-search-empty]');
  const searchEmptyTitle = document.querySelector('[data-docs-search-empty-title]');
  const searchStatusEl = document.querySelector('[data-docs-search-status]');
  const searchClearBtn = document.querySelector('[data-docs-search-clear]');
  const searchCloseBtn = document.querySelector('[data-docs-search-close]');

  const searchIndex = readSearchIndex();
  const activeSlug = rootEl.dataset.activeSlug || '';
  let lastSearchTrigger = null;
  let selectedResultIndex = -1;
  let renderedResultLinks = [];

  function isSearchOpen() {
    return Boolean(modalBackdrop && !modalBackdrop.hidden);
  }

  function updateResultHighlight(nextIndex) {
    if (renderedResultLinks.length === 0) {
      selectedResultIndex = -1;
      return;
    }
    const clamped = ((nextIndex % renderedResultLinks.length) + renderedResultLinks.length) % renderedResultLinks.length;
    selectedResultIndex = clamped;
    renderedResultLinks.forEach((link, idx) => {
      const active = idx === clamped;
      link.classList.toggle('is-selected', active);
      link.setAttribute('aria-selected', active ? 'true' : 'false');
      if (active) {
        link.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function navigateToSearchResult(linkEl) {
    if (!linkEl) return;
    const targetSlug = linkEl.dataset.slug || '';
    const targetSection = linkEl.dataset.sectionId || '';
    closeSearchModal({ restoreFocus: false });

    if (targetSlug && targetSlug === activeSlug && targetSection) {
      const secEl = document.getElementById(targetSection);
      if (secEl) {
        secEl.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'start',
        });
        if (window.history?.replaceState) {
          window.history.replaceState(null, '', `/docs/${targetSlug}#${targetSection}`);
        }
        setActiveSectionId(targetSection);
        return;
      }
    }
    window.location.assign(linkEl.getAttribute('href') || '/docs');
  }

  function renderSearchResults(rawQuery) {
    if (!searchResultsEl || !searchEmptyEl || !searchStatusEl) return;

    const trimmed = String(rawQuery || '').trim();
    const terms = trimmed ? trimmed.toLowerCase().split(/\s+/).filter(Boolean) : [];
    if (searchClearBtn) {
      searchClearBtn.hidden = !trimmed;
    }

    const matches = scoreAndFilterItems(searchIndex, rawQuery);
    renderedResultLinks = [];
    selectedResultIndex = -1;
    searchResultsEl.replaceChildren();

    if (matches.length === 0) {
      searchResultsEl.hidden = true;
      searchEmptyEl.hidden = false;
      searchStatusEl.textContent = '0 results';
      if (searchEmptyTitle) {
        searchEmptyTitle.textContent = trimmed
          ? `No documentation found for "${trimmed}"`
          : 'No documentation available';
      }
      return;
    }

    searchEmptyEl.hidden = true;
    searchResultsEl.hidden = false;
    searchStatusEl.textContent = trimmed
      ? `${matches.length} matching ${matches.length === 1 ? 'section' : 'sections'}`
      : 'Suggested guides — start typing to search everything';

    // Group matching items cleanly by category heading
    const grouped = new Map();
    for (const item of matches) {
      const groupKey = item.category || 'Documentation';
      if (!grouped.has(groupKey)) grouped.set(groupKey, []);
      grouped.get(groupKey).push(item);
    }

    const frag = document.createDocumentFragment();

    for (const [categoryTitle, groupItems] of grouped.entries()) {
      const groupEl = document.createElement('div');
      groupEl.className = 'docs-search-group';

      const headingEl = document.createElement('div');
      headingEl.className = 'docs-search-group-heading';
      headingEl.textContent = categoryTitle;
      groupEl.appendChild(headingEl);

      for (const item of groupItems) {
        const link = document.createElement('a');
        link.className = 'docs-search-result';
        link.href = item.href;
        link.setAttribute('role', 'option');
        link.setAttribute('aria-selected', 'false');
        link.dataset.slug = item.slug;
        link.dataset.sectionId = item.sectionId || '';

        const titleEl = document.createElement('span');
        titleEl.className = 'docs-search-result-title';
        const displayTitle = item.sectionTitle
          ? `${item.articleTitle} — ${item.sectionTitle}`
          : item.articleTitle;
        appendHighlightedText(titleEl, displayTitle, terms);

        const snippetEl = document.createElement('span');
        snippetEl.className = 'docs-search-result-snippet';
        appendHighlightedText(snippetEl, item.snippet, terms);

        link.append(titleEl, snippetEl);
        link.addEventListener('click', (event) => {
          event.preventDefault();
          navigateToSearchResult(link);
        });

        groupEl.appendChild(link);
        renderedResultLinks.push(link);
      }

      frag.appendChild(groupEl);
    }

    searchResultsEl.appendChild(frag);
    if (trimmed && renderedResultLinks.length > 0) {
      updateResultHighlight(0);
    }
  }

  function openSearchModal(triggerEl) {
    if (!modalBackdrop || !searchInput) return;
    if (sidebarEl?.classList.contains('is-open')) {
      closeDrawer({ restoreFocus: false });
    }
    lastSearchTrigger = triggerEl || document.activeElement;
    modalBackdrop.hidden = false;
    modalBackdrop.setAttribute('aria-hidden', 'false');
    for (const btn of searchOpenButtons) {
      btn.setAttribute('aria-expanded', 'true');
    }
    renderSearchResults(searchInput.value);
    window.requestAnimationFrame(() => {
      searchInput.focus();
      if (searchInput.value) searchInput.select();
    });
  }

  function closeSearchModal({ restoreFocus = true } = {}) {
    if (!isSearchOpen()) return;
    modalBackdrop.hidden = true;
    modalBackdrop.setAttribute('aria-hidden', 'true');
    for (const btn of searchOpenButtons) {
      btn.setAttribute('aria-expanded', 'false');
    }
    if (restoreFocus && lastSearchTrigger && typeof lastSearchTrigger.focus === 'function') {
      lastSearchTrigger.focus();
    }
    lastSearchTrigger = null;
  }

  for (const btn of searchOpenButtons) {
    btn.addEventListener('click', () => openSearchModal(btn));
  }

  searchCloseBtn?.addEventListener('click', () => closeSearchModal({ restoreFocus: true }));

  searchClearBtn?.addEventListener('click', () => {
    if (!searchInput) return;
    searchInput.value = '';
    renderSearchResults('');
    searchInput.focus();
  });

  modalBackdrop?.addEventListener('click', (event) => {
    if (event.target === modalBackdrop) {
      closeSearchModal({ restoreFocus: true });
    }
  });

  searchInput?.addEventListener('input', () => {
    renderSearchResults(searchInput.value);
  });

  searchInput?.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      updateResultHighlight(selectedResultIndex + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      updateResultHighlight(selectedResultIndex <= 0 ? renderedResultLinks.length - 1 : selectedResultIndex - 1);
    } else if (event.key === 'Enter' && selectedResultIndex >= 0 && renderedResultLinks[selectedResultIndex]) {
      event.preventDefault();
      navigateToSearchResult(renderedResultLinks[selectedResultIndex]);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (isSearchOpen()) {
        event.preventDefault();
        closeSearchModal({ restoreFocus: true });
      } else if (sidebarEl?.classList.contains('is-open')) {
        event.preventDefault();
        closeDrawer({ restoreFocus: true });
      }
      return;
    }

    const activeTag = document.activeElement?.tagName?.toUpperCase() || '';
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || document.activeElement?.isContentEditable;

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (isSearchOpen()) {
        closeSearchModal({ restoreFocus: true });
      } else {
        openSearchModal(searchOpenButtons[0] || document.activeElement);
      }
      return;
    }

    if (!isTyping && event.key === '/' && !isSearchOpen()) {
      event.preventDefault();
      openSearchModal(searchOpenButtons[0] || document.activeElement);
    }
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initDocsPage);
} else {
  initDocsPage();
}
