/**
 * HF Capture — On-Demand Content Script DOM/Style/SVG/Font/Asset Extractor (Stage 23.2)
 *
 * Injected strictly when the user clicks "Capture Active Page".
 * Never collects cookies, localStorage, sessionStorage, passwords, form values,
 * or data from unrelated browser tabs.
 * Never claims device emulation — reads the actual browser viewport dimensions.
 */

globalThis.__hfCaptureExtract = async function hfCaptureExtract(options = {}) {
  const MAX_NODES = Number(options.maxNodes) || 1200;
  const MAX_DEPTH = Number(options.maxDepth) || 30;
  const MAX_HEIGHT = Number(options.maxHeight) || 8000;
  const MAX_ASSETS = Number(options.maxAssets) || 80;
  const MAX_FONTS = Number(options.maxFonts) || 16;
  const MAX_SINGLE_ASSET_BYTES = Number(options.maxSingleAssetBytes) || (2 * 1024 * 1024);
  const MAX_SINGLE_FONT_BYTES = Number(options.maxSingleFontBytes) || (2 * 1024 * 1024);
  const MAX_TOTAL_BINARY_BYTES = Number(options.maxTotalBinaryBytes) || (12 * 1024 * 1024);
  const MAX_SVG_PAYLOADS = Number(options.maxSvgPayloads) || 240;
  const MAX_SINGLE_SVG_BYTES = Number(options.maxSingleSvgBytes) || (256 * 1024);
  const MAX_IFRAMES = Number(options.maxIframes) || 40;

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'META', 'LINK', 'TITLE', 'BASE', 'HEAD', 'TEMPLATE', 'DEFS', 'SYMBOL',
  ]);
  const INTERACTIVE_TAGS = new Set([
    'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'APPLET', 'VIDEO', 'AUDIO', 'CANVAS', 'MAP', 'AREA',
  ]);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICON_FONT_RE = /font\s*awesome|fa-solid|fa-regular|fa-brands|bootstrap[\s-]*icons|material[\s-]*(?:icons|symbols)|ionicons|icomoon|dashicons|glyphicon|lucide|feather|remixicon|tabler-icons|phosphor|heroicon|octicon|codicon/i;

  const finalUrl = window.location.href;
  const rootEl = document.body || document.documentElement;
  const diagnostics = [];
  const iframePlaceholders = [];
  const svgPayloads = [];
  const svgKeyByMarkup = new Map();
  const spriteCache = new Map();
  const nodes = [];
  const imageUrlSet = new Set();
  const fontSet = new Set();
  const seenUrls = new Set();
  let domTruncated = false;

  const hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
  const hasPaymentField = Boolean(
    document.querySelector('input[autocomplete^="cc-"], input[name*="card" i], input[name*="cvv" i]'),
  );

  function resolveUrlSafe(rawRef, base = finalUrl) {
    if (typeof rawRef !== 'string') return '';
    const trimmed = rawRef.trim();
    if (!trimmed || trimmed.startsWith('#')) return '';
    if (/^(javascript|vbscript|file|chrome|chrome-extension|edge|brave|about|blob):/i.test(trimmed)) return '';
    if (/^data:image\//i.test(trimmed)) return trimmed;
    try {
      const u = new URL(trimmed, base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      if (u.username || u.password) return '';
      return u.href;
    } catch {
      return '';
    }
  }

  function isSameOriginUrl(url) {
    try {
      return new URL(url, finalUrl).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function sha256HexBytes(bytes) {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const view = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < view.length; i += 1) {
      hex += view[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  function isVisibleStyle(st, rect) {
    if (!st) return false;
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    if (rect.width <= 0.5 && rect.height <= 0.5) return false;
    return true;
  }

  function isSensitiveInput(tag) {
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function isPrivateUseGlyph(str) {
    if (!str) return false;
    const cp = str.codePointAt(0);
    return (cp >= 0xe000 && cp <= 0xf8ff) || (cp >= 0xf0000 && cp <= 0xffffd);
  }

  function stripUnsafeSvgMarkup(markup) {
    if (!markup) return '';
    return String(markup)
      .replace(/<\s*(?:script|foreignObject|iframe|object|embed)\b[\s\S]*?<\/\s*(?:script|foreignObject|iframe|object|embed)\s*>/gi, '')
      .replace(/<\s*(?:script|foreignObject|iframe|object|embed)\b[^>]*\/?>/gi, '')
      .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+(?:href|xlink:href)\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi, '');
  }

  function decodeDataSvgText(dataUri) {
    const m = /^data:image\/svg\+xml([^,]*),([\s\S]*)$/i.exec(String(dataUri || '').trim());
    if (!m) return '';
    const meta = m[1].toLowerCase();
    const raw = m[2];
    try {
      if (meta.includes('base64')) {
        return atob(raw.replace(/\s+/g, ''));
      }
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  function getAccessibleLabel(el, fallback = '') {
    const direct = el.getAttribute?.('aria-label')
      || el.getAttribute?.('data-lucide')
      || el.getAttribute?.('data-icon')
      || el.getAttribute?.('title')
      || '';
    if (direct && direct.trim()) return direct.trim().slice(0, 120);
    const titleEl = el.querySelector?.(':scope > title');
    if (titleEl?.textContent?.trim()) return titleEl.textContent.trim().slice(0, 120);
    const cls = typeof el.className === 'string'
      ? el.className
      : (el.className?.baseVal || '');
    if (cls && cls.trim()) {
      const iconToken = cls.trim().split(/\s+/).find((c) => /icon|logo|lucide|bi-|fa-|chevron|arrow|menu|close|search|check|star|user|home|bell|cart|bag/i.test(c));
      if (iconToken) return iconToken.slice(0, 80);
    }
    if (el.id) return String(el.id).slice(0, 80);
    return fallback;
  }

  function registerSvgPayload(markup, { width = 0, height = 0, name = '', kind = 'inline-svg', viewBox = '', resolvedColor = '' } = {}) {
    const clean = stripUnsafeSvgMarkup(markup).trim();
    if (!clean || clean.length > MAX_SINGLE_SVG_BYTES) return null;
    if (!/<svg[\s>]/i.test(clean)) return null;
    const existing = svgKeyByMarkup.get(clean);
    if (existing) return existing;
    if (svgPayloads.length >= MAX_SVG_PAYLOADS) return null;
    const svgKey = `svg_${svgPayloads.length + 1}`;
    svgKeyByMarkup.set(clean, svgKey);
    svgPayloads.push({
      svgKey,
      markup: clean,
      width: Math.round(width * 100) / 100,
      height: Math.round(height * 100) / 100,
      ...(name ? { name: name.slice(0, 120) } : {}),
      kind,
      ...(viewBox ? { viewBox: viewBox.slice(0, 80) } : {}),
      ...(resolvedColor ? { resolvedColor: resolvedColor.slice(0, 64) } : {}),
    });
    return svgKey;
  }

  async function fetchExternalSpriteDoc(url) {
    if (!isSameOriginUrl(url)) return null;
    if (spriteCache.has(url)) return spriteCache.get(url);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(url, { credentials: 'omit', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) {
        spriteCache.set(url, null);
        return null;
      }
      const text = await res.text();
      if (!text || text.length > 512 * 1024) {
        spriteCache.set(url, null);
        return null;
      }
      const parser = new DOMParser();
      const doc = parser.parseFromString(text, 'image/svg+xml');
      if (doc.querySelector('parsererror')) {
        spriteCache.set(url, null);
        return null;
      }
      spriteCache.set(url, doc);
      return doc;
    } catch {
      spriteCache.set(url, null);
      return null;
    }
  }

  function inlineComputedSvgStyles(origNode, cloneNode, inheritedColor) {
    if (!origNode || !cloneNode || origNode.nodeType !== Node.ELEMENT_NODE) return;
    const st = window.getComputedStyle(origNode);
    const localColor = (st.color && st.color !== 'inherit') ? st.color : inheritedColor;
    const tag = String(origNode.tagName || '').toLowerCase();

    // Remove unsafe elements inside cloned SVG
    if (tag === 'script' || tag === 'foreignobject' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
      cloneNode.remove();
      return;
    }

    // Strip event handler attributes and unsafe hrefs
    for (const attr of Array.from(cloneNode.attributes || [])) {
      const aName = attr.name.toLowerCase();
      if (aName.startsWith('on')) {
        cloneNode.removeAttribute(attr.name);
      } else if ((aName === 'href' || aName === 'xlink:href') && /^\s*(?:javascript|vbscript|data:text\/html)/i.test(attr.value)) {
        cloneNode.removeAttribute(attr.name);
      }
    }

    // Replace literal currentColor in presentation attributes
    for (const attrName of ['fill', 'stroke', 'color', 'stop-color']) {
      const rawVal = cloneNode.getAttribute(attrName);
      if (rawVal && rawVal.trim().toLowerCase() === 'currentcolor' && localColor) {
        cloneNode.setAttribute(attrName, localColor);
      }
    }

    // Inline computed styles on shape/text/SVG elements so standalone SVG renders identically outside page CSS
    const isShape = /^(path|circle|ellipse|rect|line|polyline|polygon|text|tspan|g|svg)$/.test(tag);
    if (isShape) {
      const fillVal = st.fill;
      const strokeVal = st.stroke;
      if (tag !== 'g' && tag !== 'svg') {
        if (!cloneNode.hasAttribute('fill') && fillVal && fillVal !== 'none' && !/^url\(/i.test(fillVal)) {
          cloneNode.setAttribute('fill', fillVal === 'currentColor' ? localColor : fillVal);
        } else if (!cloneNode.hasAttribute('fill') && fillVal === 'none') {
          cloneNode.setAttribute('fill', 'none');
        }
        if (!cloneNode.hasAttribute('stroke') && strokeVal && strokeVal !== 'none' && !/^url\(/i.test(strokeVal)) {
          cloneNode.setAttribute('stroke', strokeVal === 'currentColor' ? localColor : strokeVal);
        }
      }
      if (st.strokeWidth && st.strokeWidth !== '0px' && !cloneNode.hasAttribute('stroke-width') && strokeVal && strokeVal !== 'none') {
        cloneNode.setAttribute('stroke-width', st.strokeWidth);
      }
      if (st.strokeLinecap && st.strokeLinecap !== 'butt' && !cloneNode.hasAttribute('stroke-linecap') && strokeVal && strokeVal !== 'none') {
        cloneNode.setAttribute('stroke-linecap', st.strokeLinecap);
      }
      if (st.strokeLinejoin && st.strokeLinejoin !== 'miter' && !cloneNode.hasAttribute('stroke-linejoin') && strokeVal && strokeVal !== 'none') {
        cloneNode.setAttribute('stroke-linejoin', st.strokeLinejoin);
      }
      if (st.strokeDasharray && st.strokeDasharray !== 'none' && !cloneNode.hasAttribute('stroke-dasharray')) {
        cloneNode.setAttribute('stroke-dasharray', st.strokeDasharray);
      }
      if (st.fillOpacity && st.fillOpacity !== '1' && !cloneNode.hasAttribute('fill-opacity')) {
        cloneNode.setAttribute('fill-opacity', st.fillOpacity);
      }
      if (st.strokeOpacity && st.strokeOpacity !== '1' && !cloneNode.hasAttribute('stroke-opacity')) {
        cloneNode.setAttribute('stroke-opacity', st.strokeOpacity);
      }
      if (st.fillRule && st.fillRule !== 'nonzero' && !cloneNode.hasAttribute('fill-rule')) {
        cloneNode.setAttribute('fill-rule', st.fillRule);
      }
      if (st.clipRule && st.clipRule !== 'nonzero' && !cloneNode.hasAttribute('clip-rule')) {
        cloneNode.setAttribute('clip-rule', st.clipRule);
      }
      if (st.opacity && st.opacity !== '1' && tag !== 'svg' && !cloneNode.hasAttribute('opacity')) {
        cloneNode.setAttribute('opacity', st.opacity);
      }
      if (tag === 'stop' && st.stopColor && !cloneNode.hasAttribute('stop-color')) {
        cloneNode.setAttribute('stop-color', st.stopColor);
      }
    }

    // Remove CSS class/id collisions that aren't needed after inlining computed style
    if (cloneNode.hasAttribute('class')) cloneNode.removeAttribute('class');

    const origChildren = Array.from(origNode.children || []);
    const cloneChildren = Array.from(cloneNode.children || []);
    for (let i = 0; i < origChildren.length && i < cloneChildren.length; i += 1) {
      inlineComputedSvgStyles(origChildren[i], cloneChildren[i], localColor);
    }
  }

  async function resolveSvgUseReferences(cloneSvg, resolvedColor) {
    const uses = Array.from(cloneSvg.querySelectorAll('use'));
    let kind = uses.length > 0 ? 'sprite-use' : 'inline-svg';
    let externalWarning = '';

    for (const useEl of uses) {
      const rawHref = useEl.getAttribute('href') || useEl.getAttribute('xlink:href') || '';
      if (!rawHref) continue;

      let targetEl = null;
      if (rawHref.startsWith('#')) {
        const id = rawHref.slice(1);
        targetEl = cloneSvg.getElementById?.(id) || document.getElementById(id);
      } else {
        const hashIdx = rawHref.indexOf('#');
        const basePart = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref;
        const fragId = hashIdx >= 0 ? rawHref.slice(hashIdx + 1) : '';
        const absUrl = resolveUrlSafe(basePart);
        if (absUrl && fragId) {
          const spriteDoc = await fetchExternalSpriteDoc(absUrl);
          if (spriteDoc) {
            targetEl = spriteDoc.getElementById?.(fragId) || spriteDoc.querySelector(`[id="${CSS.escape(fragId)}"]`);
          } else {
            externalWarning = `External sprite "${absUrl}" could not be fetched safely (cross-origin or unavailable).`;
          }
        }
      }

      if (!targetEl) continue;
      const targetTag = String(targetEl.tagName || '').toLowerCase();
      if (targetTag === 'symbol') {
        const symViewBox = targetEl.getAttribute('viewBox');
        if (symViewBox && !cloneSvg.hasAttribute('viewBox')) {
          cloneSvg.setAttribute('viewBox', symViewBox);
        }
        const g = document.createElementNS(SVG_NS, 'g');
        for (const attrName of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'transform']) {
          const v = useEl.getAttribute(attrName);
          if (v) g.setAttribute(attrName, v.toLowerCase() === 'currentcolor' ? resolvedColor : v);
        }
        for (const child of Array.from(targetEl.childNodes)) {
          g.appendChild(child.cloneNode(true));
        }
        useEl.replaceWith(g);
      } else {
        const clonedTarget = targetEl.cloneNode(true);
        if (clonedTarget.removeAttribute) clonedTarget.removeAttribute('id');
        useEl.replaceWith(clonedTarget);
      }
      kind = 'sprite-use';
    }

    // Rewrite any remaining currentColor literals in serialized SVG
    return { kind, externalWarning };
  }

  async function serializeSvgElement(el, st, rect) {
    const resolvedColor = st.color || '#0F172A';
    const clone = el.cloneNode(true);
    inlineComputedSvgStyles(el, clone, resolvedColor);
    const { kind, externalWarning } = await resolveSvgUseReferences(clone, resolvedColor);

    if (!clone.hasAttribute('xmlns')) {
      clone.setAttribute('xmlns', SVG_NS);
    }
    const vbAttr = clone.getAttribute('viewBox') || el.getAttribute('viewBox') || '';
    if (!vbAttr) {
      let vbW = parseFloat(el.getAttribute('width')) || Math.round(rect.width) || 24;
      let vbH = parseFloat(el.getAttribute('height')) || Math.round(rect.height) || 24;
      try {
        const bb = el.getBBox?.();
        if (bb && bb.width > 0 && bb.height > 0) {
          clone.setAttribute('viewBox', `${Math.round(bb.x * 100) / 100} ${Math.round(bb.y * 100) / 100} ${Math.round(bb.width * 100) / 100} ${Math.round(bb.height * 100) / 100}`);
        } else {
          clone.setAttribute('viewBox', `0 0 ${Math.max(1, vbW)} ${Math.max(1, vbH)}`);
        }
      } catch {
        clone.setAttribute('viewBox', `0 0 ${Math.max(1, vbW)} ${Math.max(1, vbH)}`);
      }
    }
    const finalViewBox = clone.getAttribute('viewBox') || '';
    const finalPar = clone.getAttribute('preserveAspectRatio') || 'xMidYMid meet';
    clone.setAttribute('width', String(Math.max(1, Math.round(rect.width * 100) / 100)));
    clone.setAttribute('height', String(Math.max(1, Math.round(rect.height * 100) / 100)));

    // Replace any leftover currentColor keywords in clone attributes
    const allEls = [clone, ...Array.from(clone.querySelectorAll('*'))];
    for (const node of allEls) {
      for (const attr of Array.from(node.attributes || [])) {
        if (/currentcolor/i.test(attr.value)) {
          node.setAttribute(attr.name, attr.value.replace(/currentcolor/gi, resolvedColor));
        }
      }
    }

    let markup = '';
    try {
      markup = new XMLSerializer().serializeToString(clone);
    } catch {
      markup = clone.outerHTML || '';
    }
    if (!markup.includes('xmlns="http://www.w3.org/2000/svg"')) {
      markup = markup.replace('<svg', `<svg xmlns="${SVG_NS}"`);
    }
    const label = getAccessibleLabel(el, '');
    const svgKey = registerSvgPayload(markup, {
      width: rect.width,
      height: rect.height,
      name: label,
      kind,
      viewBox: finalViewBox,
      resolvedColor,
    });
    return {
      svgKey,
      kind,
      viewBox: finalViewBox,
      preserveAspectRatio: finalPar,
      resolvedColor,
      label,
      externalWarning,
    };
  }

  function extractCssMaskUrlValue(st) {
    const raw = st.maskImage || st.webkitMaskImage || '';
    if (!raw || raw === 'none') return '';
    const m = /url\(\s*(['"]?)([^'")]+)\1\s*\)/i.exec(raw);
    return m ? resolveUrlSafe(m[2]) : '';
  }

  function tintSvgMarkup(svgText, tintColor) {
    if (!svgText || !tintColor || tintColor === 'rgba(0, 0, 0, 0)' || tintColor === 'transparent') return svgText;
    let out = stripUnsafeSvgMarkup(svgText).replace(/currentcolor/gi, tintColor);
    if (!/\bfill="/i.test(out)) {
      out = out.replace('<svg', `<svg fill="${tintColor}"`);
    }
    return out;
  }

  function extractDirectTextRuns(el) {
    const runs = [];
    for (const child of el.childNodes) {
      if (child.nodeType !== Node.TEXT_NODE) continue;
      const text = String(child.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      try {
        const range = document.createRange();
        range.selectNodeContents(child);
        const rect = range.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) continue;
        runs.push({
          text: text.slice(0, 4000),
          rect: {
            x: Math.round((rect.left + window.scrollX) * 100) / 100,
            y: Math.round((rect.top + window.scrollY) * 100) / 100,
            width: Math.round(rect.width * 100) / 100,
            height: Math.round(rect.height * 100) / 100,
          },
        });
      } catch {
        // Ignore unmeasurable text node
      }
    }
    return runs;
  }

  function extractImageUrlsFromElement(el) {
    const urls = [];
    const push = (raw) => {
      const resolved = resolveUrlSafe(raw);
      if (resolved && !urls.includes(resolved)) {
        urls.push(resolved);
      }
    };
    if (el.currentSrc) push(el.currentSrc);
    const src = el.getAttribute('src');
    if (src) push(src);
    const dataSrc = el.getAttribute('data-src') || el.getAttribute('data-lazy-src');
    if (dataSrc) push(dataSrc);
    const srcset = el.getAttribute('srcset') || '';
    if (srcset) {
      const parts = srcset.split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
      for (const p of parts.slice(0, 4)) push(p);
    }
    return urls;
  }

  function resolveBgImages(rawBg) {
    if (typeof rawBg !== 'string' || !rawBg || rawBg === 'none') return rawBg || 'none';
    return rawBg.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, _q, ref) => {
      const resolved = resolveUrlSafe(ref);
      if (resolved) {
        imageUrlSet.add(resolved);
        return `url("${resolved}")`;
      }
      return match;
    });
  }

  function captureComputedStyles(st) {
    return {
      display: st.display,
      position: st.position,
      top: st.top,
      right: st.right,
      bottom: st.bottom,
      left: st.left,
      boxSizing: st.boxSizing,
      minWidth: st.minWidth,
      maxWidth: st.maxWidth,
      minHeight: st.minHeight,
      maxHeight: st.maxHeight,
      flexDirection: st.flexDirection,
      flexWrap: st.flexWrap,
      flexGrow: st.flexGrow,
      flexShrink: st.flexShrink,
      flexBasis: st.flexBasis,
      order: st.order,
      justifyContent: st.justifyContent,
      justifyItems: st.justifyItems,
      alignItems: st.alignItems,
      alignContent: st.alignContent,
      gap: st.gap,
      rowGap: st.rowGap,
      columnGap: st.columnGap,
      gridTemplateColumns: st.gridTemplateColumns,
      gridTemplateRows: st.gridTemplateRows,
      gridAutoFlow: st.gridAutoFlow,
      gridColumnStart: st.gridColumnStart,
      gridColumnEnd: st.gridColumnEnd,
      gridRowStart: st.gridRowStart,
      gridRowEnd: st.gridRowEnd,
      justifySelf: st.justifySelf,
      alignSelf: st.alignSelf,
      zIndex: st.zIndex,
      paddingTop: st.paddingTop,
      paddingRight: st.paddingRight,
      paddingBottom: st.paddingBottom,
      paddingLeft: st.paddingLeft,
      marginTop: st.marginTop,
      marginRight: st.marginRight,
      marginBottom: st.marginBottom,
      marginLeft: st.marginLeft,
      overflow: st.overflow,
      overflowX: st.overflowX,
      overflowY: st.overflowY,
      opacity: st.opacity,
      color: st.color,
      backgroundColor: st.backgroundColor,
      backgroundImage: resolveBgImages(st.backgroundImage),
      backgroundSize: st.backgroundSize,
      backgroundPosition: st.backgroundPosition,
      backgroundRepeat: st.backgroundRepeat,
      backgroundClip: st.backgroundClip,
      objectFit: st.objectFit,
      objectPosition: st.objectPosition,
      borderTopWidth: st.borderTopWidth,
      borderTopStyle: st.borderTopStyle,
      borderTopColor: st.borderTopColor,
      borderRightWidth: st.borderRightWidth,
      borderRightStyle: st.borderRightStyle,
      borderRightColor: st.borderRightColor,
      borderBottomWidth: st.borderBottomWidth,
      borderBottomStyle: st.borderBottomStyle,
      borderBottomColor: st.borderBottomColor,
      borderLeftWidth: st.borderLeftWidth,
      borderLeftStyle: st.borderLeftStyle,
      borderLeftColor: st.borderLeftColor,
      borderTopLeftRadius: st.borderTopLeftRadius,
      borderTopRightRadius: st.borderTopRightRadius,
      borderBottomRightRadius: st.borderBottomRightRadius,
      borderBottomLeftRadius: st.borderBottomLeftRadius,
      boxShadow: st.boxShadow,
      fontFamily: st.fontFamily,
      fontSize: st.fontSize,
      fontWeight: st.fontWeight,
      fontStyle: st.fontStyle,
      fontVariant: st.fontVariant,
      fontVariationSettings: st.fontVariationSettings,
      fontStretch: st.fontStretch,
      lineHeight: st.lineHeight,
      letterSpacing: st.letterSpacing,
      textAlign: st.textAlign,
      textDecoration: st.textDecoration,
      textDecorationLine: st.textDecorationLine,
      textTransform: st.textTransform,
      textShadow: st.textShadow,
      textOverflow: st.textOverflow,
      whiteSpace: st.whiteSpace,
      wordBreak: st.wordBreak,
      overflowWrap: st.overflowWrap,
      verticalAlign: st.verticalAlign,
      transform: st.transform,
      transformOrigin: st.transformOrigin,
      clipPath: st.clipPath,
      mixBlendMode: st.mixBlendMode,
      filter: st.filter,
      backdropFilter: st.backdropFilter,
      maskImage: st.maskImage || st.webkitMaskImage || 'none',
      maskSize: st.maskSize || st.webkitMaskSize || '',
      maskPosition: st.maskPosition || st.webkitMaskPosition || '',
      maskRepeat: st.maskRepeat || st.webkitMaskRepeat || '',
      hasUnsupportedFilter: (Boolean(st.filter && st.filter !== 'none') || Boolean(st.backdropFilter && st.backdropFilter !== 'none')),
      hasTransition: Boolean(st.transitionDuration && st.transitionDuration !== '0s' && st.transitionDuration !== '0ms'),
      transitionProperty: st.transitionProperty,
      transitionDuration: st.transitionDuration,
      transitionTimingFunction: st.transitionTimingFunction,
      transitionDelay: st.transitionDelay,
      hasUnsupportedAnimation: Boolean(st.animationName && st.animationName !== 'none'),
    };
  }

  let seq = 0;

  function inspectPseudoElement(el, parentCaptureId, absX, absY, rect, pseudoName) {
    if (nodes.length >= MAX_NODES) return;
    let pst;
    try {
      pst = window.getComputedStyle(el, `::${pseudoName}`);
    } catch {
      return;
    }
    if (!pst || pst.display === 'none' || pst.visibility === 'hidden' || pst.content === 'none' || pst.content === 'normal') return;
    const rawContent = String(pst.content || '').replace(/^["']|["']$/g, '');
    const fam = String(pst.fontFamily || '').split(',')[0].replace(/^['"]|['"]$/g, '').trim();
    const isIconGlyph = Boolean(rawContent && (ICON_FONT_RE.test(fam) || isPrivateUseGlyph(rawContent)));

    if (isIconGlyph) {
      const codePoint = `U+${rawContent.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
      const size = Math.max(8, parseFloat(pst.fontSize) || Math.min(rect.width, rect.height) || 16);
      if (fam) fontSet.add(fam);
      nodes.push({
        captureId: `cap_${++seq}`,
        parentCaptureId,
        tag: 'SPAN',
        pseudoRole: pseudoName,
        idAttr: '',
        className: `icon-${pseudoName}`,
        ariaLabel: getAccessibleLabel(el, fam || 'icon'),
        alt: '',
        imageUrl: '',
        imageCandidates: [],
        zIndexNumeric: Number.parseInt(pst.zIndex, 10) || 0,
        rect: {
          x: Math.round(absX * 100) / 100,
          y: Math.round(absY * 100) / 100,
          width: Math.max(Math.round(rect.width * 100) / 100, Math.round(size)),
          height: Math.max(Math.round(rect.height * 100) / 100, Math.round(size)),
        },
        iconFont: {
          family: fam,
          glyph: rawContent.slice(0, 4),
          codePoint,
          color: pst.color,
          size: Math.round(size * 100) / 100,
          weight: String(pst.fontWeight || '400'),
          style: pst.fontStyle === 'italic' ? 'italic' : 'normal',
          pseudo: pseudoName,
        },
        styles: {
          color: pst.color,
          fontFamily: pst.fontFamily,
          fontSize: pst.fontSize,
          fontWeight: pst.fontWeight,
          fontStyle: pst.fontStyle,
          opacity: pst.opacity,
        },
        textRuns: [],
      });
      return;
    }

    // Decorative pseudo-elements (e.g. CSS hamburger bars using ::before / ::after background or border)
    const pW = parseFloat(pst.width) || 0;
    const pH = parseFloat(pst.height) || 0;
    const hasBg = pst.backgroundColor && pst.backgroundColor !== 'rgba(0, 0, 0, 0)' && pst.backgroundColor !== 'transparent';
    const hasBorder = (parseFloat(pst.borderTopWidth) > 0 && pst.borderTopStyle !== 'none')
      || (parseFloat(pst.borderBottomWidth) > 0 && pst.borderBottomStyle !== 'none');
    if ((rawContent === '' || rawContent === ' ') && pW >= 2 && pH >= 1 && (hasBg || hasBorder) && pst.position === 'absolute') {
      const topOff = Number.isFinite(parseFloat(pst.top)) ? parseFloat(pst.top) : 0;
      const leftOff = Number.isFinite(parseFloat(pst.left)) ? parseFloat(pst.left) : 0;
      nodes.push({
        captureId: `cap_${++seq}`,
        parentCaptureId,
        tag: 'DIV',
        pseudoRole: pseudoName,
        idAttr: '',
        className: `pseudo-${pseudoName}`,
        alt: '',
        imageUrl: '',
        imageCandidates: [],
        zIndexNumeric: Number.parseInt(pst.zIndex, 10) || 0,
        rect: {
          x: Math.round((absX + leftOff) * 100) / 100,
          y: Math.round((absY + topOff) * 100) / 100,
          width: Math.round(pW * 100) / 100,
          height: Math.round(pH * 100) / 100,
        },
        styles: {
          display: 'block',
          backgroundColor: pst.backgroundColor,
          borderTopWidth: pst.borderTopWidth,
          borderTopStyle: pst.borderTopStyle,
          borderTopColor: pst.borderTopColor,
          borderBottomWidth: pst.borderBottomWidth,
          borderBottomStyle: pst.borderBottomStyle,
          borderBottomColor: pst.borderBottomColor,
          borderTopLeftRadius: pst.borderTopLeftRadius,
          borderTopRightRadius: pst.borderTopRightRadius,
          borderBottomRightRadius: pst.borderBottomRightRadius,
          borderBottomLeftRadius: pst.borderBottomLeftRadius,
          opacity: pst.opacity,
          transform: pst.transform,
        },
        textRuns: [],
      });
    }
  }

  async function walk(el, parentCaptureId, depth) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return;
    if (nodes.length >= MAX_NODES) {
      domTruncated = true;
      return;
    }
    if (depth > MAX_DEPTH) {
      domTruncated = true;
      return;
    }
    const tag = String(el.tagName || '').toUpperCase();
    if (!tag || SKIP_TAGS.has(tag)) return;

    const rect = el.getBoundingClientRect();
    const absY = rect.top + window.scrollY;
    const absX = rect.left + window.scrollX;
    if (absY > MAX_HEIGHT) return;

    const st = window.getComputedStyle(el);
    if (!isVisibleStyle(st, rect)) return;

    const captureId = `cap_${++seq}`;

    // Handle iframe/embedded interactive tags strictly as non-executable placeholders
    if (INTERACTIVE_TAGS.has(tag)) {
      if (tag === 'IFRAME' && iframePlaceholders.length < MAX_IFRAMES) {
        const src = resolveUrlSafe(el.getAttribute('src') || '');
        iframePlaceholders.push({
          captureId,
          src,
          title: String(el.getAttribute('title') || '').slice(0, 160),
          reason: 'Embedded iframe captured as a safe static placeholder (no iframe content or credentials collected).',
          rect: {
            x: Math.round(absX * 100) / 100,
            y: Math.round(absY * 100) / 100,
            width: Math.round(rect.width * 100) / 100,
            height: Math.round(rect.height * 100) / 100,
          },
        });
      }
      diagnostics.push({
        category: 'unsupported',
        code: `${tag}_PLACEHOLDER`,
        message: `<${tag.toLowerCase()}> element captured as a placeholder (${Math.round(rect.width)}×${Math.round(rect.height)}).`,
      });
      nodes.push({
        captureId,
        parentCaptureId,
        tag: 'DIV',
        idAttr: el.id ? String(el.id).slice(0, 120) : '',
        className: `${tag.toLowerCase()}-placeholder`,
        alt: String(el.getAttribute('title') || `${tag} placeholder`).slice(0, 160),
        imageUrl: '',
        imageCandidates: [],
        zIndexNumeric: Number.parseInt(st.zIndex, 10) || 0,
        rect: {
          x: Math.round(absX * 100) / 100,
          y: Math.round(absY * 100) / 100,
          width: Math.round(rect.width * 100) / 100,
          height: Math.round(rect.height * 100) / 100,
        },
        styles: {
          display: 'block',
          backgroundColor: 'rgba(148, 163, 184, 0.12)',
          borderTopWidth: '1px',
          borderTopStyle: 'dashed',
          borderTopColor: 'rgba(148, 163, 184, 0.5)',
        },
        textRuns: [],
      });
      return;
    }

    // Real inline & sprite SVG extraction
    if (tag === 'SVG') {
      const svgInfo = await serializeSvgElement(el, st, rect);
      if (svgInfo.externalWarning) {
        diagnostics.push({ category: 'failedExtraction', code: 'SVG_SPRITE_FETCH_FAILED', message: svgInfo.externalWarning });
      }
      nodes.push({
        captureId,
        parentCaptureId,
        tag: 'SVG',
        ...(svgInfo.svgKey ? { svgKey: svgInfo.svgKey } : {}),
        idAttr: el.id ? String(el.id).slice(0, 120) : '',
        className: typeof el.className?.baseVal === 'string' ? el.className.baseVal.slice(0, 160) : '',
        ariaLabel: svgInfo.label || '',
        alt: '',
        imageUrl: '',
        imageCandidates: [],
        svgMeta: {
          kind: svgInfo.kind,
          viewBox: svgInfo.viewBox,
          preserveAspectRatio: svgInfo.preserveAspectRatio,
          resolvedColor: svgInfo.resolvedColor,
          label: svgInfo.label,
          extractionStatus: svgInfo.svgKey ? 'vector-svg' : 'unavailable',
          reason: svgInfo.svgKey ? '' : (svgInfo.externalWarning || 'SVG exceeded limit or could not be serialized safely.'),
        },
        zIndexNumeric: Number.parseInt(st.zIndex, 10) || 0,
        rect: {
          x: Math.round(absX * 100) / 100,
          y: Math.round(absY * 100) / 100,
          width: Math.round(rect.width * 100) / 100,
          height: Math.round(rect.height * 100) / 100,
        },
        styles: {
          opacity: st.opacity,
          color: st.color,
          transform: st.transform,
        },
        textRuns: [],
      });
      return;
    }

    // CSS mask-image tinted SVG icons
    const maskUrl = extractCssMaskUrlValue(st);
    let maskIconMeta = null;
    if (maskUrl) {
      let maskSvgText = '';
      if (/^data:image\/svg\+xml/i.test(maskUrl)) {
        maskSvgText = decodeDataSvgText(maskUrl);
      } else if (isSameOriginUrl(maskUrl)) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3000);
          const res = await fetch(maskUrl, { credentials: 'omit', signal: controller.signal });
          clearTimeout(timer);
          if (res.ok) maskSvgText = await res.text();
        } catch {
          // Handled via diagnostic below
        }
      }
      if (maskSvgText && /<svg[\s>]/i.test(maskSvgText)) {
        const tinted = tintSvgMarkup(maskSvgText, st.backgroundColor || st.color);
        const maskKey = registerSvgPayload(tinted, {
          width: rect.width,
          height: rect.height,
          name: getAccessibleLabel(el, 'mask-icon'),
          kind: 'css-mask',
          resolvedColor: st.backgroundColor || st.color,
        });
        if (maskKey) {
          maskIconMeta = {
            svgKey: maskKey,
            color: st.backgroundColor || st.color,
            size: st.maskSize || st.webkitMaskSize || 'contain',
            position: st.maskPosition || st.webkitMaskPosition || 'center',
            repeat: st.maskRepeat || st.webkitMaskRepeat || 'no-repeat',
          };
        }
      } else {
        maskIconMeta = {
          imageUrl: maskUrl,
          color: st.backgroundColor || st.color,
          size: st.maskSize || st.webkitMaskSize || 'contain',
          position: st.maskPosition || st.webkitMaskPosition || 'center',
          repeat: st.maskRepeat || st.webkitMaskRepeat || 'no-repeat',
        };
      }
    }

    if (st.fontFamily) {
      fontSet.add(st.fontFamily.split(',')[0].replace(/^['"]|['"]$/g, '').trim());
    }

    const imageCandidates = tag === 'IMG' ? extractImageUrlsFromElement(el) : [];
    for (const u of imageCandidates) imageUrlSet.add(u);

    const isInput = isSensitiveInput(tag);
    const textRuns = (tag === 'IMG' || isInput || maskIconMeta) ? [] : extractDirectTextRuns(el);
    const ariaLabel = getAccessibleLabel(el, '');

    nodes.push({
      captureId,
      parentCaptureId,
      tag,
      idAttr: el.id ? String(el.id).slice(0, 120) : '',
      className: typeof el.className === 'string' ? el.className.slice(0, 320) : '',
      ...(ariaLabel ? { ariaLabel } : {}),
      alt: tag === 'IMG' ? String(el.getAttribute('alt') || '').slice(0, 320) : '',
      imageUrl: imageCandidates[0] || '',
      imageCandidates,
      ...(maskIconMeta ? { maskIcon: maskIconMeta } : {}),
      zIndexNumeric: Number.parseInt(st.zIndex, 10) || 0,
      rect: {
        x: Math.round(absX * 100) / 100,
        y: Math.round(absY * 100) / 100,
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
      },
      styles: captureComputedStyles(st),
      textRuns,
    });

    if (isInput || maskIconMeta) return;

    inspectPseudoElement(el, captureId, absX, absY, rect, 'before');
    for (const child of el.children) {
      if (nodes.length >= MAX_NODES) {
        domTruncated = true;
        break;
      }
      await walk(child, captureId, depth + 1);
    }
    inspectPseudoElement(el, captureId, absX, absY, rect, 'after');
  }

  for (const topChild of rootEl.children) {
    if (nodes.length >= MAX_NODES) {
      domTruncated = true;
      break;
    }
    await walk(topChild, '__ROOT__', 1);
  }

  // Extract fonts metadata (loadedFontFamilies, @font-face rules, font stylesheet links)
  const loadedFontFamilies = [];
  try {
    if (document.fonts && typeof document.fonts.forEach === 'function') {
      const seenLoaded = new Set();
      document.fonts.forEach((f) => {
        if (f.status === 'loaded' && f.family) {
          const cleanFam = f.family.replace(/^['"]|['"]$/g, '').trim();
          const key = cleanFam.toLowerCase();
          if (cleanFam && !seenLoaded.has(key)) {
            seenLoaded.add(key);
            loadedFontFamilies.push(cleanFam);
            fontSet.add(cleanFam);
          }
        }
      });
    }
  } catch {
    // Ignore document.fonts access restrictions
  }

  const fontStylesheetUrls = [];
  for (const link of Array.from(document.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    const href = resolveUrlSafe(link.getAttribute('href') || '');
    if (!href) continue;
    if (/fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|fonts\.cdnfonts\.com|font/i.test(href)) {
      if (!fontStylesheetUrls.includes(href) && fontStylesheetUrls.length < 24) {
        fontStylesheetUrls.push(href);
      }
    }
  }

  const fontFaces = [];
  const seenFaceKeys = new Set();
  for (const sheet of Array.from(document.styleSheets || [])) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    const sheetBase = sheet.href || finalUrl;
    for (const rule of Array.from(rules)) {
      if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
      const rawFam = rule.style.getPropertyValue('font-family') || '';
      const family = rawFam.replace(/^['"]|['"]$/g, '').split(',')[0].trim().replace(/^['"]|['"]$/g, '');
      const srcVal = rule.style.getPropertyValue('src') || '';
      if (!family || !srcVal) continue;
      const weight = (rule.style.getPropertyValue('font-weight') || '400').trim();
      const style = (rule.style.getPropertyValue('font-style') || 'normal').trim();
      const unicodeRange = (rule.style.getPropertyValue('unicode-range') || '').trim();
      const key = `${family.toLowerCase()}|${weight}|${style}|${unicodeRange}`;
      if (seenFaceKeys.has(key)) continue;

      const sources = [];
      const srcRe = /url\(\s*(['"]?)([^'")]+)\1\s*\)(?:\s*format\(\s*(['"]?)([^'")]+)\3\s*\))?/gi;
      let m;
      while ((m = srcRe.exec(srcVal)) !== null) {
        const resolved = resolveUrlSafe(m[2], sheetBase);
        if (resolved && !/^data:/i.test(resolved)) {
          sources.push({ url: resolved, format: String(m[4] || '').trim().toLowerCase() });
        }
      }
      if (sources.length === 0) continue;
      seenFaceKeys.add(key);
      fontFaces.push({ family, weight, style, unicodeRange, sources });
      if (fontFaces.length >= 48) break;
    }
  }

  // Extract same-origin / CORS-allowed image assets within strict byte caps
  const assets = [];
  let totalBinaryBytes = 0;
  const ALLOWED_MIMES = new Set([
    'image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif', 'image/svg+xml',
  ]);
  for (const url of imageUrlSet) {
    if (assets.length >= MAX_ASSETS) break;
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    if (/^data:/i.test(url)) continue;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(url, { mode: 'cors', credentials: 'omit', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) {
        diagnostics.push({ category: 'failedExtraction', code: 'ASSET_FETCH_FAILED', message: `Could not fetch image (${res.status}): ${url}` });
        continue;
      }
      let mimeType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!mimeType && /\.svg(\?|$|#)/i.test(url)) mimeType = 'image/svg+xml';
      if (!ALLOWED_MIMES.has(mimeType)) {
        diagnostics.push({ category: 'unsupported', code: 'ASSET_MIME_SKIPPED', message: `Skipped unsupported image MIME (${mimeType || 'unknown'}): ${url}` });
        continue;
      }
      const buf = await res.arrayBuffer();
      if (buf.byteLength <= 0 || buf.byteLength > MAX_SINGLE_ASSET_BYTES) {
        diagnostics.push({ category: 'unsupported', code: 'ASSET_TOO_LARGE', message: `Skipped image exceeding 2 MB limit: ${url}` });
        continue;
      }
      if (totalBinaryBytes + buf.byteLength > MAX_TOTAL_BINARY_BYTES) {
        diagnostics.push({ category: 'unsupported', code: 'PACKAGE_BINARY_CAP', message: 'Reached 12 MB total binary cap; remaining images skipped.' });
        break;
      }
      const bytes = new Uint8Array(buf);
      const sha256 = await sha256HexBytes(bytes);
      totalBinaryBytes += bytes.byteLength;
      const fileName = (new URL(url).pathname.split('/').pop() || `asset-${assets.length + 1}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
      assets.push({
        id: `ext_ast_${assets.length + 1}`,
        url,
        fileName,
        mimeType,
        byteSize: bytes.byteLength,
        sha256,
        dataBase64: arrayBufferToBase64(buf),
      });
    } catch {
      diagnostics.push({
        category: 'failedExtraction',
        code: 'ASSET_CORS_BLOCKED',
        message: `Cross-origin or blocked image could not be embedded: ${url}`,
      });
    }
  }

  // Extract used custom web fonts (WOFF2 preferred > WOFF > TTF > OTF) when same-origin/CORS allows
  const fonts = [];
  const usedFontsLower = new Set(Array.from(fontSet).map((f) => f.toLowerCase()));
  const seenFontUrls = new Set();
  const FORMAT_RANK = { woff2: 4, woff: 3, truetype: 2, opentype: 2, ttf: 2, otf: 2 };
  const detectFontMime = (bytes, fallbackUrl = '') => {
    if (bytes.length >= 4) {
      const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
      if (sig === 'wOF2') return 'font/woff2';
      if (sig === 'wOFF') return 'font/woff';
      if (sig === 'OTTO') return 'font/otf';
      if ((bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) || sig === 'true') return 'font/ttf';
    }
    if (/\.woff2(\?|$)/i.test(fallbackUrl)) return 'font/woff2';
    if (/\.woff(\?|$)/i.test(fallbackUrl)) return 'font/woff';
    if (/\.otf(\?|$)/i.test(fallbackUrl)) return 'font/otf';
    if (/\.ttf(\?|$)/i.test(fallbackUrl)) return 'font/ttf';
    return '';
  };

  for (const face of fontFaces) {
    if (fonts.length >= MAX_FONTS) break;
    if (!usedFontsLower.has(face.family.toLowerCase()) && !ICON_FONT_RE.test(face.family)) continue;
    const ranked = face.sources
      .map((s) => ({
        ...s,
        rank: FORMAT_RANK[s.format] || (/\.woff2(\?|$)/i.test(s.url) ? 4 : /\.woff(\?|$)/i.test(s.url) ? 3 : /\.(ttf|otf)(\?|$)/i.test(s.url) ? 2 : 0),
      }))
      .sort((a, b) => b.rank - a.rank);
    const best = ranked[0];
    if (!best || seenFontUrls.has(best.url)) continue;
    seenFontUrls.add(best.url);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(best.url, { mode: 'cors', credentials: 'omit', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 12 || buf.byteLength > MAX_SINGLE_FONT_BYTES) continue;
      if (totalBinaryBytes + buf.byteLength > MAX_TOTAL_BINARY_BYTES) break;
      const bytes = new Uint8Array(buf);
      const mimeType = detectFontMime(bytes, best.url);
      if (!mimeType) continue;
      const sha256 = await sha256HexBytes(bytes);
      totalBinaryBytes += bytes.byteLength;
      const ext = mimeType === 'font/woff2' ? '.woff2' : mimeType === 'font/woff' ? '.woff' : mimeType === 'font/otf' ? '.otf' : '.ttf';
      const safeSlug = face.family.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'font';
      fonts.push({
        id: `ext_fnt_${fonts.length + 1}`,
        url: best.url,
        family: face.family.slice(0, 80),
        weight: face.weight.slice(0, 24),
        style: face.style === 'italic' ? 'italic' : 'normal',
        unicodeRange: face.unicodeRange.slice(0, 400),
        fileName: `${safeSlug}-${face.weight.replace(/\s+/g, '-')}${ext}`,
        mimeType,
        byteSize: bytes.byteLength,
        sha256,
        dataBase64: arrayBufferToBase64(buf),
      });
    } catch {
      // Cross-origin font blocked; metadata remains in fontFaces for honest fallback diagnostics
    }
  }

  const rawDocHeight = Math.max(
    document.documentElement?.scrollHeight || 0,
    document.body?.scrollHeight || 0,
    window.innerHeight || 900,
  );
  const rawDocWidth = Math.max(
    document.documentElement?.scrollWidth || 0,
    document.body?.scrollWidth || 0,
    window.innerWidth || 1440,
  );
  const clampedHeight = Math.min(Math.round(rawDocHeight), MAX_HEIGHT);
  const bodyBg = window.getComputedStyle(document.body || document.documentElement).backgroundColor || 'rgb(255, 255, 255)';
  const vpWidth = Math.max(320, Math.round(window.innerWidth || 1440));
  const vpHeight = Math.max(320, Math.round(window.innerHeight || 900));
  const requestedMode = String(options.captureMode || 'auto').toLowerCase();
  const isMobile = requestedMode === 'mobile'
    ? true
    : (requestedMode === 'desktop' ? false : vpWidth <= 640);
  const hasViewportMeta = Boolean(document.querySelector('meta[name="viewport"]'));

  const breakpointCandidates = [360, 390, 430, 640, 768, 1024, 1280, 1440, 1920];
  const detectedBreakpoints = [];
  for (const bp of breakpointCandidates) {
    try {
      if (window.matchMedia(`(min-width: ${bp}px)`).matches) {
        detectedBreakpoints.push(`>=${bp}px`);
      }
    } catch {
      // Ignore matchMedia errors
    }
  }

  return {
    sourceUrl: finalUrl,
    pageTitle: String(document.title || '').slice(0, 240),
    viewportKey: isMobile ? 'mobile' : 'desktop',
    hasPasswordField,
    hasPaymentField,
    viewport: {
      width: vpWidth,
      height: vpHeight,
      deviceScaleFactor: Math.max(1, Math.min(4, Math.round((window.devicePixelRatio || 1) * 100) / 100)),
      mobile: isMobile,
      captureMode: requestedMode === 'mobile' || requestedMode === 'desktop' ? requestedMode : (isMobile ? 'mobile' : 'desktop'),
      scrollX: Math.max(0, Math.round(window.scrollX || 0)),
      scrollY: Math.max(0, Math.round(window.scrollY || 0)),
      documentWidth: Math.round(rawDocWidth),
      responsiveMeta: {
        hasViewportMeta,
        detectedBreakpoints: detectedBreakpoints.slice(-4),
        emulatedByExtension: false,
        orientation: vpWidth >= vpHeight ? 'landscape' : 'portrait',
      },
      finalUrl,
      pageTitle: String(document.title || '').slice(0, 240),
      pageBackgroundColor: bodyBg,
      rawDocumentHeight: Math.round(rawDocHeight),
      documentHeight: clampedHeight,
      truncatedHeight: rawDocHeight > MAX_HEIGHT,
      domTruncated,
      screenshotDataUri: null,
      nodes,
      svgPayloads,
      fontsDetected: Array.from(fontSet).slice(0, 48),
      fontFaces,
      fontStylesheetUrls,
      loadedFontFamilies: loadedFontFamilies.slice(0, 48),
    },
    assets,
    fonts,
    iframePlaceholders,
    diagnostics,
    userAgent: navigator.userAgent || '',
  };
};
