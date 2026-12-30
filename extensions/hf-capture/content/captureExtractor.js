/**
 * HF Capture — On-Demand Content Script DOM/Style/Asset Extractor
 *
 * Injected strictly when the user clicks "Capture Active Page".
 * Never collects cookies, localStorage, sessionStorage, passwords, form values,
 * or data from unrelated browser tabs.
 */

globalThis.__hfCaptureExtract = async function hfCaptureExtract(options = {}) {
  const MAX_NODES = Number(options.maxNodes) || 600;
  const MAX_DEPTH = Number(options.maxDepth) || 24;
  const MAX_HEIGHT = Number(options.maxHeight) || 6000;
  const MAX_ASSETS = Number(options.maxAssets) || 40;
  const MAX_SINGLE_ASSET_BYTES = Number(options.maxSingleAssetBytes) || (2 * 1024 * 1024);
  const MAX_TOTAL_BINARY_BYTES = Number(options.maxTotalBinaryBytes) || (12 * 1024 * 1024);
  const MAX_SVG_PAYLOADS = Number(options.maxSvgPayloads) || 60;
  const MAX_IFRAMES = Number(options.maxIframes) || 40;

  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'META', 'LINK', 'TITLE', 'BASE', 'HEAD', 'TEMPLATE',
  ]);
  const INTERACTIVE_TAGS = new Set([
    'IFRAME', 'FRAME', 'FRAMESET', 'OBJECT', 'EMBED', 'APPLET', 'VIDEO', 'AUDIO', 'CANVAS', 'MAP', 'AREA',
  ]);
  const INLINE_TAGS = new Set([
    'SPAN', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'INS', 'MARK', 'CODE', 'SMALL', 'SUB', 'SUP', 'A', 'BR',
  ]);

  const finalUrl = window.location.href;
  const rootEl = document.body || document.documentElement;
  const diagnostics = [];
  const iframePlaceholders = [];
  const svgPayloads = [];
  const nodes = [];
  const imageUrlSet = new Set();
  const fontSet = new Set();
  const seenUrls = new Set();
  let domTruncated = false;

  const hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
  const hasPaymentField = Boolean(
    document.querySelector('input[autocomplete^="cc-"], input[name*="card" i], input[name*="cvv" i]'),
  );

  function resolveUrlSafe(rawRef) {
    if (typeof rawRef !== 'string') return '';
    const trimmed = rawRef.trim();
    if (!trimmed || trimmed.startsWith('#')) return '';
    if (/^(javascript|vbscript|file|chrome|chrome-extension|about|blob):/i.test(trimmed)) return '';
    if (/^data:image\//i.test(trimmed)) return trimmed;
    try {
      const u = new URL(trimmed, finalUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      if (u.username || u.password) return '';
      return u.href;
    } catch {
      return '';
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

  // Never collect form values, passwords, hidden tokens, or cookies
  function isSensitiveInput(el, tag) {
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return false;
  }

  let seq = 0;
  function walk(el, parentCaptureId, depth) {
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

    // Inline SVG extraction
    if (tag === 'SVG' && svgPayloads.length < MAX_SVG_PAYLOADS) {
      const svgKey = `svg_${seq}`;
      const markup = el.outerHTML || '';
      if (markup && markup.length <= 200 * 1024) {
        svgPayloads.push({
          svgKey,
          markup,
          width: Math.round(rect.width * 100) / 100,
          height: Math.round(rect.height * 100) / 100,
        });
        nodes.push({
          captureId,
          parentCaptureId,
          tag: 'SVG',
          svgKey,
          idAttr: el.id ? String(el.id).slice(0, 120) : '',
          className: '',
          alt: '',
          imageUrl: '',
          imageCandidates: [],
          zIndexNumeric: Number.parseInt(st.zIndex, 10) || 0,
          rect: {
            x: Math.round(absX * 100) / 100,
            y: Math.round(absY * 100) / 100,
            width: Math.round(rect.width * 100) / 100,
            height: Math.round(rect.height * 100) / 100,
          },
          styles: { opacity: st.opacity },
          textRuns: [],
        });
      }
      return;
    }

    if (st.fontFamily) {
      fontSet.add(st.fontFamily.split(',')[0].replace(/^['"]|['"]$/g, '').trim());
    }

    const imageCandidates = tag === 'IMG' ? extractImageUrlsFromElement(el) : [];
    for (const u of imageCandidates) imageUrlSet.add(u);

    // Strip value/text content from form inputs strictly for privacy
    const isInput = isSensitiveInput(el, tag);
    const textRuns = (tag === 'IMG' || isInput) ? [] : extractDirectTextRuns(el);

    nodes.push({
      captureId,
      parentCaptureId,
      tag: INLINE_TAGS.has(tag) ? tag : tag,
      idAttr: el.id ? String(el.id).slice(0, 120) : '',
      className: typeof el.className === 'string' ? el.className.slice(0, 320) : '',
      alt: tag === 'IMG' ? String(el.getAttribute('alt') || '').slice(0, 320) : '',
      imageUrl: imageCandidates[0] || '',
      imageCandidates,
      zIndexNumeric: Number.parseInt(st.zIndex, 10) || 0,
      rect: {
        x: Math.round(absX * 100) / 100,
        y: Math.round(absY * 100) / 100,
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
      },
      styles: {
        display: st.display,
        position: st.position,
        top: st.top,
        right: st.right,
        bottom: st.bottom,
        left: st.left,
        flexDirection: st.flexDirection,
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
        overflow: st.overflow,
        opacity: st.opacity,
        color: st.color,
        backgroundColor: st.backgroundColor,
        backgroundImage: resolveBgImages(st.backgroundImage),
        backgroundSize: st.backgroundSize,
        objectFit: st.objectFit,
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
        lineHeight: st.lineHeight,
        letterSpacing: st.letterSpacing,
        textAlign: st.textAlign,
        textDecoration: st.textDecoration,
        textDecorationLine: st.textDecorationLine,
        textTransform: st.textTransform,
        filter: st.filter,
        backdropFilter: st.backdropFilter,
      },
      textRuns,
    });

    if (isInput) return;

    for (const child of el.children) {
      if (nodes.length >= MAX_NODES) {
        domTruncated = true;
        break;
      }
      walk(child, captureId, depth + 1);
    }
  }

  for (const topChild of rootEl.children) {
    if (nodes.length >= MAX_NODES) {
      domTruncated = true;
      break;
    }
    walk(topChild, '__ROOT__', 1);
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
      const mimeType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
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

  const rawDocHeight = Math.max(
    document.documentElement?.scrollHeight || 0,
    document.body?.scrollHeight || 0,
    window.innerHeight || 900,
  );
  const clampedHeight = Math.min(Math.round(rawDocHeight), MAX_HEIGHT);
  const bodyBg = window.getComputedStyle(document.body || document.documentElement).backgroundColor || 'rgb(255, 255, 255)';
  const isMobile = (window.innerWidth || 1440) <= 640;

  return {
    sourceUrl: finalUrl,
    pageTitle: String(document.title || '').slice(0, 240),
    viewportKey: isMobile ? 'mobile' : 'desktop',
    hasPasswordField,
    hasPaymentField,
    viewport: {
      width: Math.max(320, Math.round(window.innerWidth || 1440)),
      height: Math.max(320, Math.round(window.innerHeight || 900)),
      deviceScaleFactor: Math.max(1, Math.min(3, Math.round(window.devicePixelRatio || 1))),
      mobile: isMobile,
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
      fontsDetected: Array.from(fontSet).slice(0, 24),
      fontFaces: [],
      fontStylesheetUrls: [],
      loadedFontFamilies: [],
    },
    assets,
    fonts: [],
    iframePlaceholders,
    diagnostics,
    userAgent: navigator.userAgent || '',
  };
};
