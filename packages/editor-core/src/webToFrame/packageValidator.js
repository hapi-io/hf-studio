/**
 * Stage 19.4 — Authoritative Capture Package Validator
 *
 * Pure, runtime-agnostic validator enforcing schema version, structural limits,
 * safe URL schemes, dangerous CSS rejection, duplicate/cyclic node rejection,
 * binary magic-byte signatures, executable rejection, SVG safety, filename
 * traversal protection, and SHA-256 integrity verification.
 *
 * Zero Chrome extension APIs. Zero AI/LLM calls.
 */

import {
  CAPTURE_ALLOWED_FONT_MIMES,
  CAPTURE_ALLOWED_IMAGE_MIMES,
  CAPTURE_FORBIDDEN_DOM_TAGS,
  CAPTURE_PACKAGE_FORMAT,
  CAPTURE_PACKAGE_LIMITS,
  CAPTURE_PACKAGE_SCHEMA_VERSION,
  buildCanonicalIntegrityPayload,
  computeSha256Hex,
  isCapturePackageVersionCompatible,
} from './capturePackage.js';
import {
  isLikelySvgText,
  sanitizeSvgContent,
} from '../../../shared/src/index.js';

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_IMAGE_MIME_SET = new Set(CAPTURE_ALLOWED_IMAGE_MIMES);
const ALLOWED_FONT_MIME_SET = new Set(CAPTURE_ALLOWED_FONT_MIMES);
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const SAFE_NODE_ID_RE = /^[A-Za-z0-9_.:-]{1,96}$/;
const SAFE_TAG_RE = /^[A-Z][A-Z0-9-]{0,31}$/;
const DANGEROUS_CSS_RE = /(?:\bexpression\s*\(|javascript\s*:|vbscript\s*:|\bbehavior\s*:|@import\b|url\s*\(\s*['"]?\s*(?:javascript|vbscript|file|chrome|chrome-extension):)/i;
const EXECUTABLE_HTML_RE = /<\s*(?:!doctype\s+html|html|script|iframe|object|embed)\b/i;

function pushError(errors, code, path, message) {
  if (errors.length < 100) {
    errors.push({ code, path, message });
  }
}

function pushWarning(warnings, code, path, message) {
  if (warnings.length < 100) {
    warnings.push({ code, path, message });
  }
}

function hasForbiddenKeysDeep(value, maxDepth = 30, depth = 0, seen = new WeakSet()) {
  if (depth > maxDepth || value === null || typeof value !== 'object') {
    return false;
  }
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (hasForbiddenKeysDeep(value[i], maxDepth, depth + 1, seen)) return true;
    }
    return false;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) return true;
    if (hasForbiddenKeysDeep(value[key], maxDepth, depth + 1, seen)) return true;
  }
  return false;
}

function hasPathTraversal(rawName) {
  if (typeof rawName !== 'string') return false;
  if (rawName.includes('\0')) return true;
  if (rawName.includes('\\')) return true;
  if (rawName.includes('/') || rawName.startsWith('.')) return true;
  if (rawName.includes('..')) return true;
  return false;
}

function sanitizeFileName(rawName, fallback = 'asset.bin') {
  const base = typeof rawName === 'string'
    ? rawName.replace(/\\/g, '/').split('/').pop() || ''
    : '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CAPTURE_PACKAGE_LIMITS.MAX_FILENAME_LENGTH);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return fallback;
  }
  return cleaned;
}

function isSafeHttpUrl(rawUrl, { allowDataImage = false } = {}) {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > CAPTURE_PACKAGE_LIMITS.MAX_URL_LENGTH) return false;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  if (allowDataImage && /^data:image\/(?:png|jpeg|webp|avif|gif|svg\+xml);base64,/i.test(trimmed)) {
    return true;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  return true;
}

function isUnsafeScheme(rawValue) {
  if (typeof rawValue !== 'string') return false;
  return /^(?:javascript|vbscript|file|chrome|chrome-extension|edge|brave|about|blob):/i.test(rawValue.trim());
}

function decodeBase64ToBytes(rawPayload, maxBytes) {
  if (typeof rawPayload !== 'string' || !rawPayload.trim()) {
    return { ok: false, code: 'INVALID_ASSET_BASE64', message: 'Binary payload must be a non-empty base64 string.' };
  }
  let base64 = rawPayload.trim();
  let dataUriMime = null;
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(base64);
  if (match) {
    dataUriMime = match[1].toLowerCase();
    base64 = match[2].trim();
  }
  const compact = base64.replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0 || !BASE64_RE.test(compact)) {
    return { ok: false, code: 'INVALID_ASSET_BASE64', message: 'Binary payload contains invalid base64 encoding.' };
  }
  const estimated = Math.floor((compact.length * 3) / 4);
  if (estimated > maxBytes + 4) {
    return { ok: false, code: 'ASSET_TOO_LARGE', message: `Asset exceeds max allowed size of ${maxBytes} bytes.` };
  }

  let bytes;
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(compact, 'base64');
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } else {
    const bin = atob(compact);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
  }
  if (bytes.length === 0) {
    return { ok: false, code: 'EMPTY_ASSET', message: 'Asset binary payload cannot be empty.' };
  }
  if (bytes.length > maxBytes) {
    return { ok: false, code: 'ASSET_TOO_LARGE', message: `Asset exceeds max allowed size of ${maxBytes} bytes.` };
  }
  return { ok: true, bytes, dataUriMime };
}

function asciiAt(bytes, start, end) {
  let out = '';
  for (let i = start; i < end && i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function readUInt32BE(bytes, offset) {
  return (
    ((bytes[offset] << 24) >>> 0)
    + (bytes[offset + 1] << 16)
    + (bytes[offset + 2] << 8)
    + bytes[offset + 3]
  ) >>> 0;
}

function readUInt16BE(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function hasNullByte(bytes) {
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

function bytesToUtf8(bytes) {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function isValidAvifBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 16) return false;
  const boxSize = readUInt32BE(bytes, 0);
  if (asciiAt(bytes, 4, 8) !== 'ftyp') return false;
  if (boxSize < 16 || boxSize > bytes.length || boxSize > 4096) return false;
  if ((boxSize - 16) % 4 !== 0) return false;
  const major = asciiAt(bytes, 8, 12);
  const avifBrands = new Set(['avif', 'avis']);
  const allowedMajors = new Set(['avif', 'avis', 'mif1', 'msf1', 'heic', 'heix']);
  if (!allowedMajors.has(major)) return false;
  if (avifBrands.has(major)) return true;
  for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
    if (avifBrands.has(asciiAt(bytes, offset, offset + 4))) return true;
  }
  return false;
}

export function detectExecutableSignature(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 2) return false;
  // Windows PE (MZ)
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  if (bytes.length >= 4) {
    // ELF (\x7fELF)
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true;
    // ZIP / JAR / DOCX (PK\x03\x04)
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return true;
    // WebAssembly (\0asm)
    if (bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d) return true;
    // Mach-O
    const magic = readUInt32BE(bytes, 0);
    if (magic === 0xfeedface || magic === 0xfeedfacf || magic === 0xcafebabe) return true;
  }
  return false;
}

export function detectCaptureImageMime(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) return null;
  if (detectExecutableSignature(bytes)) return null;

  // PNG
  if (
    bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return 'image/png';

  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';

  // GIF
  if (bytes.length >= 6) {
    const gif = asciiAt(bytes, 0, 6);
    if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif';
  }

  // WebP
  if (bytes.length >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 12) === 'WEBP') {
    return 'image/webp';
  }

  // AVIF
  if (isValidAvifBytes(bytes)) return 'image/avif';

  // SVG
  if (!hasNullByte(bytes)) {
    const text = bytesToUtf8(bytes);
    if (isLikelySvgText(text) && !/^<\s*(?:!doctype\s+html|html)\b/i.test(text.trim())) {
      return 'image/svg+xml';
    }
  }
  return null;
}

export function detectCaptureFontMime(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;
  if (detectExecutableSignature(bytes)) return null;
  const sig = asciiAt(bytes, 0, 4);
  if (sig === 'wOF2') {
    const declaredLen = readUInt32BE(bytes, 8);
    return (declaredLen >= 48 && declaredLen <= bytes.length + 16) ? 'font/woff2' : null;
  }
  if (sig === 'wOFF') {
    const declaredLen = readUInt32BE(bytes, 8);
    return (declaredLen >= 44 && declaredLen <= bytes.length + 16) ? 'font/woff' : null;
  }
  if (sig === 'OTTO') {
    return 'font/otf';
  }
  if ((bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) || sig === 'true') {
    const numTables = readUInt16BE(bytes, 4);
    return (numTables > 0 && numTables <= 200) ? 'font/ttf' : null;
  }
  return null;
}

function validateViewport(vpKey, vp, errors, warnings, limits) {
  const pathPrefix = `viewports.${vpKey}`;
  if (!vp || typeof vp !== 'object' || Array.isArray(vp)) {
    pushError(errors, 'INVALID_VIEWPORT', pathPrefix, `Viewport "${vpKey}" must be an object.`);
    return null;
  }

  const width = Number(vp.width);
  const height = Number(vp.height);
  const documentHeight = Number(vp.documentHeight ?? height);
  if (!Number.isFinite(width) || width < 100 || width > limits.MAX_VIEWPORT_DIMENSION) {
    pushError(errors, 'INVALID_VIEWPORT_SIZE', `${pathPrefix}.width`, `Viewport "${vpKey}" width is out of range.`);
  }
  if (!Number.isFinite(height) || height < 100 || height > limits.MAX_VIEWPORT_DIMENSION) {
    pushError(errors, 'INVALID_VIEWPORT_SIZE', `${pathPrefix}.height`, `Viewport "${vpKey}" height is out of range.`);
  }
  if (!Number.isFinite(documentHeight) || documentHeight < 1 || documentHeight > limits.MAX_DOCUMENT_HEIGHT) {
    pushError(errors, 'INVALID_DOCUMENT_HEIGHT', `${pathPrefix}.documentHeight`, `Viewport "${vpKey}" documentHeight exceeds limit (${limits.MAX_DOCUMENT_HEIGHT}).`);
  }

  if (vp.finalUrl && !isSafeHttpUrl(vp.finalUrl)) {
    pushError(errors, 'UNSAFE_URL', `${pathPrefix}.finalUrl`, `Viewport "${vpKey}" finalUrl must be a valid http(s) URL without credentials.`);
  }

  if (vp.screenshotDataUri) {
    if (
      typeof vp.screenshotDataUri !== 'string'
      || !/^data:image\/(?:png|jpeg|webp);base64,/i.test(vp.screenshotDataUri)
      || vp.screenshotDataUri.length > limits.MAX_SCREENSHOT_DATA_URI_BYTES
    ) {
      pushWarning(warnings, 'SCREENSHOT_DROPPED', `${pathPrefix}.screenshotDataUri`, 'Optional preview screenshot exceeded limits or used an unsupported format and was dropped.');
    }
  }

  const rawNodes = Array.isArray(vp.nodes) ? vp.nodes : null;
  if (!rawNodes) {
    pushError(errors, 'MISSING_NODES', `${pathPrefix}.nodes`, `Viewport "${vpKey}" must include a nodes array.`);
    return null;
  }
  if (rawNodes.length > limits.MAX_DOM_NODES) {
    pushError(errors, 'NODE_COUNT_EXCEEDED', `${pathPrefix}.nodes`, `Viewport "${vpKey}" has ${rawNodes.length} nodes (max ${limits.MAX_DOM_NODES}).`);
  }

  const nodeMap = new Map();
  const normalizedNodes = [];
  for (let i = 0; i < Math.min(rawNodes.length, limits.MAX_DOM_NODES); i += 1) {
    const n = rawNodes[i];
    const nPath = `${pathPrefix}.nodes[${i}]`;
    if (!n || typeof n !== 'object' || Array.isArray(n)) {
      pushError(errors, 'INVALID_NODE', nPath, 'Each DOM node must be an object.');
      continue;
    }
    const captureId = typeof n.captureId === 'string' ? n.captureId.trim() : '';
    if (!captureId || !SAFE_NODE_ID_RE.test(captureId)) {
      pushError(errors, 'INVALID_NODE_ID', `${nPath}.captureId`, 'Node captureId is missing or contains unsafe characters.');
      continue;
    }
    if (nodeMap.has(captureId)) {
      pushError(errors, 'DUPLICATE_NODE_ID', `${nPath}.captureId`, `Duplicate node captureId "${captureId}".`);
      continue;
    }
    const parentCaptureId = typeof n.parentCaptureId === 'string' ? n.parentCaptureId.trim() : '__ROOT__';
    if (parentCaptureId !== '__ROOT__' && !SAFE_NODE_ID_RE.test(parentCaptureId)) {
      pushError(errors, 'INVALID_PARENT_ID', `${nPath}.parentCaptureId`, 'Node parentCaptureId is invalid.');
    }

    const tag = String(n.tag || '').trim().toUpperCase();
    if (!SAFE_TAG_RE.test(tag)) {
      pushError(errors, 'INVALID_NODE_TAG', `${nPath}.tag`, `Invalid DOM tag "${tag}".`);
      continue;
    }
    if (CAPTURE_FORBIDDEN_DOM_TAGS.has(tag)) {
      pushError(errors, 'FORBIDDEN_DOM_TAG', `${nPath}.tag`, `Executable or forbidden DOM tag "${tag}" is not allowed in capture packages.`);
      continue;
    }

    const rect = n.rect && typeof n.rect === 'object' ? n.rect : null;
    if (
      !rect
      || !Number.isFinite(Number(rect.x))
      || !Number.isFinite(Number(rect.y))
      || !Number.isFinite(Number(rect.width))
      || !Number.isFinite(Number(rect.height))
      || Number(rect.width) < 0
      || Number(rect.height) < 0
    ) {
      pushError(errors, 'INVALID_NODE_RECT', `${nPath}.rect`, `Node "${captureId}" has invalid geometry rect.`);
      continue;
    }

    const styles = {};
    if (n.styles && typeof n.styles === 'object' && !Array.isArray(n.styles)) {
      for (const [prop, val] of Object.entries(n.styles)) {
        if (FORBIDDEN_OBJECT_KEYS.has(prop)) {
          pushError(errors, 'FORBIDDEN_PROPERTY_KEY', `${nPath}.styles.${prop}`, 'Prototype pollution key rejected.');
          continue;
        }
        if (typeof val === 'string') {
          if (val.length > limits.MAX_STYLE_VALUE_LENGTH) {
            pushError(errors, 'CSS_VALUE_TOO_LONG', `${nPath}.styles.${prop}`, `CSS property "${prop}" exceeds max length.`);
            continue;
          }
          if (DANGEROUS_CSS_RE.test(val)) {
            pushError(errors, 'DANGEROUS_CSS_VALUE', `${nPath}.styles.${prop}`, `CSS property "${prop}" contains an unsafe expression or scheme.`);
            continue;
          }
          styles[prop] = val;
        } else if (typeof val === 'boolean' || (typeof val === 'number' && Number.isFinite(val))) {
          styles[prop] = val;
        }
      }
    }

    if (n.imageUrl && isUnsafeScheme(n.imageUrl)) {
      pushError(errors, 'UNSAFE_URL', `${nPath}.imageUrl`, `Node "${captureId}" imageUrl uses a forbidden scheme.`);
    }

    const imageCandidates = [];
    if (Array.isArray(n.imageCandidates)) {
      for (const cand of n.imageCandidates.slice(0, 8)) {
        if (typeof cand !== 'string') continue;
        if (isUnsafeScheme(cand)) {
          pushError(errors, 'UNSAFE_URL', `${nPath}.imageCandidates`, `Node "${captureId}" contains an unsafe image candidate URL.`);
          continue;
        }
        if (isSafeHttpUrl(cand, { allowDataImage: true })) {
          imageCandidates.push(cand);
        }
      }
    }

    const normalizedNode = {
      captureId,
      parentCaptureId: parentCaptureId || '__ROOT__',
      tag,
      idAttr: typeof n.idAttr === 'string' ? n.idAttr.slice(0, 120) : '',
      className: typeof n.className === 'string' ? n.className.slice(0, 320) : '',
      alt: typeof n.alt === 'string' ? n.alt.slice(0, 320) : '',
      ...(typeof n.ariaLabel === 'string' && n.ariaLabel.trim()
        ? { ariaLabel: n.ariaLabel.trim().slice(0, 160) }
        : {}),
      ...(n.pseudoRole === 'before' || n.pseudoRole === 'after'
        ? { pseudoRole: n.pseudoRole }
        : {}),
      imageUrl: (typeof n.imageUrl === 'string' && isSafeHttpUrl(n.imageUrl, { allowDataImage: true })) ? n.imageUrl : '',
      imageCandidates,
      ...(typeof n.svgKey === 'string' && SAFE_NODE_ID_RE.test(n.svgKey) ? { svgKey: n.svgKey } : {}),
      ...(n.svgMeta && typeof n.svgMeta === 'object' && !Array.isArray(n.svgMeta)
        ? {
          svgMeta: {
            kind: typeof n.svgMeta.kind === 'string' ? n.svgMeta.kind.slice(0, 40) : 'inline-svg',
            viewBox: typeof n.svgMeta.viewBox === 'string' ? n.svgMeta.viewBox.slice(0, 80) : '',
            preserveAspectRatio: typeof n.svgMeta.preserveAspectRatio === 'string' ? n.svgMeta.preserveAspectRatio.slice(0, 60) : '',
            resolvedColor: typeof n.svgMeta.resolvedColor === 'string' ? n.svgMeta.resolvedColor.slice(0, 64) : '',
            label: typeof n.svgMeta.label === 'string' ? n.svgMeta.label.slice(0, 120) : '',
            extractionStatus: typeof n.svgMeta.extractionStatus === 'string' ? n.svgMeta.extractionStatus.slice(0, 40) : 'vector-svg',
            reason: typeof n.svgMeta.reason === 'string' ? n.svgMeta.reason.slice(0, 200) : '',
          },
        }
        : {}),
      ...(n.iconFont && typeof n.iconFont === 'object' && !Array.isArray(n.iconFont) && typeof n.iconFont.glyph === 'string'
        ? {
          iconFont: {
            family: typeof n.iconFont.family === 'string' ? n.iconFont.family.slice(0, 80) : '',
            glyph: n.iconFont.glyph.slice(0, 8),
            codePoint: typeof n.iconFont.codePoint === 'string' ? n.iconFont.codePoint.slice(0, 24) : '',
            color: typeof n.iconFont.color === 'string' ? n.iconFont.color.slice(0, 64) : '',
            size: Number.isFinite(Number(n.iconFont.size)) ? Math.max(4, Math.min(240, Number(n.iconFont.size))) : 16,
            weight: typeof n.iconFont.weight === 'string' ? n.iconFont.weight.slice(0, 16) : '400',
            style: n.iconFont.style === 'italic' ? 'italic' : 'normal',
            pseudo: n.iconFont.pseudo === 'after' ? 'after' : 'before',
          },
        }
        : {}),
      ...(n.maskIcon && typeof n.maskIcon === 'object' && !Array.isArray(n.maskIcon)
        ? {
          maskIcon: {
            ...(typeof n.maskIcon.svgKey === 'string' && SAFE_NODE_ID_RE.test(n.maskIcon.svgKey) ? { svgKey: n.maskIcon.svgKey } : {}),
            ...(typeof n.maskIcon.imageUrl === 'string' && isSafeHttpUrl(n.maskIcon.imageUrl, { allowDataImage: true }) ? { imageUrl: n.maskIcon.imageUrl } : {}),
            color: typeof n.maskIcon.color === 'string' ? n.maskIcon.color.slice(0, 64) : '',
            size: typeof n.maskIcon.size === 'string' ? n.maskIcon.size.slice(0, 64) : 'contain',
            position: typeof n.maskIcon.position === 'string' ? n.maskIcon.position.slice(0, 64) : 'center',
            repeat: typeof n.maskIcon.repeat === 'string' ? n.maskIcon.repeat.slice(0, 32) : 'no-repeat',
          },
        }
        : {}),
      zIndexNumeric: Number.isFinite(Number(n.zIndexNumeric)) ? Number(n.zIndexNumeric) : 0,
      rect: {
        x: Math.round(Number(rect.x) * 100) / 100,
        y: Math.round(Number(rect.y) * 100) / 100,
        width: Math.round(Number(rect.width) * 100) / 100,
        height: Math.round(Number(rect.height) * 100) / 100,
      },
      styles,
      textRuns: Array.isArray(n.textRuns) ? n.textRuns.slice(0, 80) : [],
      ...(n.richText && typeof n.richText === 'object' ? { richText: n.richText } : {}),
    };

    nodeMap.set(captureId, normalizedNode);
    normalizedNodes.push(normalizedNode);
  }

  // Validate parent references, cycle freedom, and DOM depth ceiling
  for (const node of normalizedNodes) {
    let depth = 1;
    let cursor = node.parentCaptureId;
    const visited = new Set([node.captureId]);
    while (cursor && cursor !== '__ROOT__') {
      if (visited.has(cursor)) {
        pushError(errors, 'NODE_CYCLE_DETECTED', `${pathPrefix}.nodes`, `Cycle detected involving node "${node.captureId}".`);
        break;
      }
      visited.add(cursor);
      const parent = nodeMap.get(cursor);
      if (!parent) {
        pushWarning(warnings, 'ORPHAN_NODE_REPARENTED', `${pathPrefix}.nodes`, `Node "${node.captureId}" referenced missing parent "${cursor}" and will attach to root.`);
        node.parentCaptureId = '__ROOT__';
        break;
      }
      depth += 1;
      if (depth > limits.MAX_DOM_DEPTH) {
        pushError(errors, 'NODE_DEPTH_EXCEEDED', `${pathPrefix}.nodes`, `DOM hierarchy depth exceeds maximum allowed depth (${limits.MAX_DOM_DEPTH}) at node "${node.captureId}".`);
        break;
      }
      cursor = parent.parentCaptureId;
    }
  }

  // Validate & sanitize SVG payloads
  const normalizedSvgs = [];
  const rawSvgs = Array.isArray(vp.svgPayloads) ? vp.svgPayloads : [];
  if (rawSvgs.length > limits.MAX_SVG_PAYLOADS) {
    pushError(errors, 'SVG_COUNT_EXCEEDED', `${pathPrefix}.svgPayloads`, `SVG payload count (${rawSvgs.length}) exceeds max (${limits.MAX_SVG_PAYLOADS}).`);
  }
  for (let i = 0; i < Math.min(rawSvgs.length, limits.MAX_SVG_PAYLOADS); i += 1) {
    const svgItem = rawSvgs[i];
    if (!svgItem || typeof svgItem !== 'object') continue;
    const svgKey = typeof svgItem.svgKey === 'string' ? svgItem.svgKey.trim() : '';
    const markup = typeof svgItem.markup === 'string' ? svgItem.markup : '';
    if (!svgKey || !SAFE_NODE_ID_RE.test(svgKey) || !markup) continue;
    if (markup.length > limits.MAX_SINGLE_SVG_BYTES) {
      pushWarning(warnings, 'SVG_DROPPED_SIZE', `${pathPrefix}.svgPayloads[${i}]`, `SVG "${svgKey}" exceeded size limit and was omitted.`);
      continue;
    }
    const sanitized = sanitizeSvgContent(markup);
    if (!sanitized.valid || !sanitized.svgText) {
      pushWarning(warnings, 'SVG_SANITIZATION_FAILED', `${pathPrefix}.svgPayloads[${i}]`, `SVG "${svgKey}" failed security sanitization: ${sanitized.reason || 'unsafe content'}.`);
      continue;
    }
    normalizedSvgs.push({
      svgKey,
      markup: sanitized.svgText,
      width: Number.isFinite(Number(svgItem.width)) ? Math.max(0, Number(svgItem.width)) : 0,
      height: Number.isFinite(Number(svgItem.height)) ? Math.max(0, Number(svgItem.height)) : 0,
      ...(typeof svgItem.name === 'string' && svgItem.name.trim() ? { name: svgItem.name.trim().slice(0, 120) } : {}),
      ...(typeof svgItem.kind === 'string' ? { kind: svgItem.kind.slice(0, 40) } : {}),
      ...(typeof svgItem.viewBox === 'string' ? { viewBox: svgItem.viewBox.slice(0, 80) } : {}),
      ...(typeof svgItem.resolvedColor === 'string' ? { resolvedColor: svgItem.resolvedColor.slice(0, 64) } : {}),
    });
  }

  const rawCaptureMode = String(vp.captureMode || '').trim().toLowerCase();
  const captureMode = (rawCaptureMode === 'desktop' || rawCaptureMode === 'mobile' || rawCaptureMode === 'auto')
    ? rawCaptureMode
    : (vpKey === 'mobile' ? 'mobile' : 'desktop');
  const rawResp = vp.responsiveMeta && typeof vp.responsiveMeta === 'object' && !Array.isArray(vp.responsiveMeta)
    ? vp.responsiveMeta
    : null;
  const responsiveMeta = rawResp
    ? {
      hasViewportMeta: Boolean(rawResp.hasViewportMeta),
      detectedBreakpoints: Array.isArray(rawResp.detectedBreakpoints)
        ? rawResp.detectedBreakpoints.filter((b) => typeof b === 'string' || typeof b === 'number').map((b) => String(b).slice(0, 40)).slice(0, 20)
        : [],
      emulatedByExtension: false,
      orientation: rawResp.orientation === 'landscape' ? 'landscape' : 'portrait',
    }
    : {
      hasViewportMeta: false,
      detectedBreakpoints: [],
      emulatedByExtension: false,
      orientation: width >= height ? 'landscape' : 'portrait',
    };

  return {
    width: Math.round(width),
    height: Math.round(height),
    deviceScaleFactor: Number.isFinite(Number(vp.deviceScaleFactor)) ? Math.max(1, Math.min(4, Number(vp.deviceScaleFactor))) : 1,
    mobile: Boolean(vp.mobile ?? vpKey === 'mobile'),
    captureMode,
    scrollX: Number.isFinite(Number(vp.scrollX)) ? Math.max(0, Math.round(Number(vp.scrollX))) : 0,
    scrollY: Number.isFinite(Number(vp.scrollY)) ? Math.max(0, Math.round(Number(vp.scrollY))) : 0,
    documentWidth: Number.isFinite(Number(vp.documentWidth)) ? Math.max(Math.round(width), Math.round(Number(vp.documentWidth))) : Math.round(width),
    responsiveMeta,
    finalUrl: String(vp.finalUrl || ''),
    pageTitle: String(vp.pageTitle || '').slice(0, limits.MAX_TITLE_LENGTH),
    pageBackgroundColor: typeof vp.pageBackgroundColor === 'string' ? vp.pageBackgroundColor.slice(0, 64) : 'rgb(255, 255, 255)',
    rawDocumentHeight: Number.isFinite(Number(vp.rawDocumentHeight)) ? Math.round(Number(vp.rawDocumentHeight)) : Math.round(documentHeight),
    documentHeight: Math.round(documentHeight),
    truncatedHeight: Boolean(vp.truncatedHeight),
    domTruncated: Boolean(vp.domTruncated),
    screenshotDataUri: (
      typeof vp.screenshotDataUri === 'string'
      && /^data:image\/(?:png|jpeg|webp);base64,/i.test(vp.screenshotDataUri)
      && vp.screenshotDataUri.length <= limits.MAX_SCREENSHOT_DATA_URI_BYTES
    ) ? vp.screenshotDataUri : null,
    nodes: normalizedNodes,
    svgPayloads: normalizedSvgs,
    fontsDetected: Array.isArray(vp.fontsDetected) ? vp.fontsDetected.filter((s) => typeof s === 'string').slice(0, 48) : [],
    fontFaces: Array.isArray(vp.fontFaces) ? vp.fontFaces.slice(0, 48) : [],
    fontStylesheetUrls: Array.isArray(vp.fontStylesheetUrls)
      ? vp.fontStylesheetUrls.filter((u) => isSafeHttpUrl(u)).slice(0, 24)
      : [],
    loadedFontFamilies: Array.isArray(vp.loadedFontFamilies) ? vp.loadedFontFamilies.slice(0, 48) : [],
  };
}

/**
 * Authoritatively validate an untrusted Capture Package object.
 * Verifies schema, version, structural limits, safety rules, binary magic bytes,
 * SVG sanitization, and SHA-256 integrity hashes.
 */
export async function validateCapturePackage(rawPackage, {
  limits = CAPTURE_PACKAGE_LIMITS,
  requireIntegrityHash = true,
} = {}) {
  const errors = [];
  const warnings = [];
  const decodedAssets = [];
  const decodedFonts = [];

  if (!rawPackage || typeof rawPackage !== 'object' || Array.isArray(rawPackage)) {
    pushError(errors, 'INVALID_PACKAGE', '', 'Capture package must be a JSON object.');
    return { valid: false, errors, warnings, normalizedPackage: null, decodedAssets, decodedFonts, integrity: null };
  }

  if (hasForbiddenKeysDeep(rawPackage)) {
    pushError(errors, 'FORBIDDEN_PROPERTY_KEY', '', 'Package contains disallowed prototype-pollution property names.');
    return { valid: false, errors, warnings, normalizedPackage: null, decodedAssets, decodedFonts, integrity: null };
  }

  // Distinguish clearly from Demo document packages (`.hf-frame.json`)
  if (rawPackage.format === 'hf-frame-demo-package') {
    pushError(
      errors,
      'WRONG_PACKAGE_FORMAT',
      'format',
      'This file is an HF Frame Demo document package (.hf-frame.json), not a Web Capture Package (.hf-capture.json).',
    );
    return { valid: false, errors, warnings, normalizedPackage: null, decodedAssets, decodedFonts, integrity: null };
  }

  if (rawPackage.format !== CAPTURE_PACKAGE_FORMAT) {
    pushError(
      errors,
      'INVALID_PACKAGE_FORMAT',
      'format',
      `Invalid capture package format "${String(rawPackage.format || '')}". Expected "${CAPTURE_PACKAGE_FORMAT}".`,
    );
    return { valid: false, errors, warnings, normalizedPackage: null, decodedAssets, decodedFonts, integrity: null };
  }

  if (!isCapturePackageVersionCompatible(rawPackage.schemaVersion)) {
    pushError(
      errors,
      'INCOMPATIBLE_SCHEMA_VERSION',
      'schemaVersion',
      `Incompatible capture package schemaVersion "${String(rawPackage.schemaVersion || '')}". Supported: ${CAPTURE_PACKAGE_SCHEMA_VERSION}.`,
    );
    return { valid: false, errors, warnings, normalizedPackage: null, decodedAssets, decodedFonts, integrity: null };
  }

  if (!isSafeHttpUrl(rawPackage.sourceUrl)) {
    pushError(errors, 'UNSAFE_SOURCE_URL', 'sourceUrl', 'sourceUrl must be a valid http(s) URL without credentials.');
  }

  if (typeof rawPackage.pageTitle !== 'string' || rawPackage.pageTitle.length > limits.MAX_TITLE_LENGTH) {
    pushError(errors, 'INVALID_PAGE_TITLE', 'pageTitle', `pageTitle must be a string up to ${limits.MAX_TITLE_LENGTH} characters.`);
  }

  if (!rawPackage.adapter || typeof rawPackage.adapter !== 'object' || !rawPackage.adapter.id || !rawPackage.adapter.version) {
    pushError(errors, 'INVALID_ADAPTER_METADATA', 'adapter', 'Capture adapter id and version are required.');
  }

  if (typeof rawPackage.capturedAt !== 'string' || Number.isNaN(Date.parse(rawPackage.capturedAt))) {
    pushError(errors, 'INVALID_CAPTURED_AT', 'capturedAt', 'capturedAt must be a valid ISO-8601 timestamp string.');
  }

  // Validate viewports (at least one of desktop/mobile required)
  const rawViewports = rawPackage.viewports;
  const normalizedViewports = { desktop: null, mobile: null };
  if (!rawViewports || typeof rawViewports !== 'object' || Array.isArray(rawViewports)) {
    pushError(errors, 'MISSING_VIEWPORTS', 'viewports', 'Capture package must include a viewports object.');
  } else {
    if (rawViewports.desktop) {
      normalizedViewports.desktop = validateViewport('desktop', rawViewports.desktop, errors, warnings, limits);
    }
    if (rawViewports.mobile) {
      normalizedViewports.mobile = validateViewport('mobile', rawViewports.mobile, errors, warnings, limits);
    }
    if (!normalizedViewports.desktop && !normalizedViewports.mobile) {
      pushError(errors, 'EMPTY_VIEWPORTS', 'viewports', 'Capture package must include at least one desktop or mobile viewport.');
    }
  }

  // Validate assets
  const rawAssets = rawPackage.assets === undefined ? [] : rawPackage.assets;
  let totalBinaryBytes = 0;
  const seenAssetIds = new Set();
  if (!Array.isArray(rawAssets)) {
    pushError(errors, 'INVALID_ASSETS', 'assets', 'assets must be an array.');
  } else {
    if (rawAssets.length > limits.MAX_ASSETS) {
      pushError(errors, 'ASSET_COUNT_EXCEEDED', 'assets', `Asset count (${rawAssets.length}) exceeds maximum (${limits.MAX_ASSETS}).`);
    }
    for (let i = 0; i < Math.min(rawAssets.length, limits.MAX_ASSETS); i += 1) {
      const a = rawAssets[i];
      const aPath = `assets[${i}]`;
      if (!a || typeof a !== 'object' || Array.isArray(a)) {
        pushError(errors, 'INVALID_ASSET_ENTRY', aPath, 'Asset entry must be an object.');
        continue;
      }
      const id = typeof a.id === 'string' ? a.id.trim() : '';
      if (!id || !SAFE_NODE_ID_RE.test(id)) {
        pushError(errors, 'INVALID_ASSET_ID', `${aPath}.id`, 'Asset ID is invalid.');
        continue;
      }
      if (seenAssetIds.has(id)) {
        pushError(errors, 'DUPLICATE_ASSET_ID', `${aPath}.id`, `Duplicate asset ID "${id}".`);
        continue;
      }
      seenAssetIds.add(id);

      if (a.fileName && hasPathTraversal(a.fileName)) {
        pushError(errors, 'PATH_TRAVERSAL_FILENAME', `${aPath}.fileName`, `Unsafe asset filename "${a.fileName}".`);
        continue;
      }
      if (a.url && !isSafeHttpUrl(a.url, { allowDataImage: true })) {
        pushError(errors, 'UNSAFE_ASSET_URL', `${aPath}.url`, 'Asset URL uses an unsafe or invalid scheme.');
        continue;
      }
      const declaredMime = String(a.mimeType || '').trim().toLowerCase();
      if (!ALLOWED_IMAGE_MIME_SET.has(declaredMime)) {
        pushError(errors, 'UNSUPPORTED_ASSET_MIME', `${aPath}.mimeType`, `Unsupported asset MIME type "${declaredMime}".`);
        continue;
      }
      const decoded = decodeBase64ToBytes(a.dataBase64, limits.MAX_SINGLE_ASSET_BYTES);
      if (!decoded.ok) {
        pushError(errors, decoded.code, `${aPath}.dataBase64`, decoded.message);
        continue;
      }
      if (decoded.dataUriMime && decoded.dataUriMime !== declaredMime) {
        pushError(errors, 'ASSET_MIME_MISMATCH', `${aPath}.mimeType`, 'Declared MIME type does not match embedded data URI MIME.');
        continue;
      }
      if (detectExecutableSignature(decoded.bytes)) {
        pushError(errors, 'EXECUTABLE_ASSET_REJECTED', `${aPath}.dataBase64`, 'Executable binary content is forbidden in capture packages.');
        continue;
      }
      const detectedMime = detectCaptureImageMime(decoded.bytes);
      if (!detectedMime || detectedMime !== declaredMime) {
        pushError(errors, 'ASSET_SIGNATURE_MISMATCH', `${aPath}.dataBase64`, `Binary signature (${detectedMime || 'unknown'}) does not match declared MIME (${declaredMime}).`);
        continue;
      }

      let finalBytes = decoded.bytes;
      if (detectedMime === 'image/svg+xml') {
        const rawText = bytesToUtf8(decoded.bytes);
        if (EXECUTABLE_HTML_RE.test(rawText)) {
          pushError(errors, 'UNSAFE_SVG_CONTENT', `${aPath}.dataBase64`, 'SVG asset contains forbidden HTML or script elements.');
          continue;
        }
        const sanitized = sanitizeSvgContent(rawText);
        if (!sanitized.valid || !sanitized.svgText) {
          pushError(errors, 'UNSAFE_SVG_CONTENT', `${aPath}.dataBase64`, sanitized.reason || 'SVG asset failed sanitization.');
          continue;
        }
        finalBytes = new TextEncoder().encode(sanitized.svgText);
      }

      // Per-asset SHA-256 verification against the transmitted payload bytes
      const actualHash = await computeSha256Hex(decoded.bytes);
      if (a.sha256 !== undefined && a.sha256 !== null && a.sha256 !== '') {
        if (typeof a.sha256 !== 'string' || !SHA256_HEX_RE.test(a.sha256)) {
          pushError(errors, 'INVALID_ASSET_HASH', `${aPath}.sha256`, 'Asset sha256 must be a 64-character hex string.');
          continue;
        }
        if (a.sha256.toLowerCase() !== actualHash) {
          pushError(errors, 'ASSET_HASH_MISMATCH', `${aPath}.sha256`, `Asset "${id}" SHA-256 hash does not match binary payload.`);
          continue;
        }
      }

      totalBinaryBytes += finalBytes.length;
      if (totalBinaryBytes > limits.MAX_TOTAL_BINARY_BYTES) {
        pushError(errors, 'TOTAL_BINARY_BYTES_EXCEEDED', 'assets', `Total package binary payload exceeds ${limits.MAX_TOTAL_BINARY_BYTES} bytes.`);
        break;
      }

      decodedAssets.push({
        id,
        url: a.url || '',
        fileName: sanitizeFileName(a.fileName || `${id}.bin`, `${id}.bin`),
        mimeType: detectedMime,
        byteSize: finalBytes.length,
        width: Number.isFinite(Number(a.width)) ? Math.max(0, Number(a.width)) : null,
        height: Number.isFinite(Number(a.height)) ? Math.max(0, Number(a.height)) : null,
        sha256: actualHash,
        bytes: finalBytes,
      });
    }
  }

  // Validate fonts
  const rawFonts = rawPackage.fonts === undefined ? [] : rawPackage.fonts;
  const seenFontIds = new Set();
  if (!Array.isArray(rawFonts)) {
    pushError(errors, 'INVALID_FONTS', 'fonts', 'fonts must be an array.');
  } else {
    if (rawFonts.length > limits.MAX_FONTS) {
      pushError(errors, 'FONT_COUNT_EXCEEDED', 'fonts', `Font count (${rawFonts.length}) exceeds maximum (${limits.MAX_FONTS}).`);
    }
    for (let i = 0; i < Math.min(rawFonts.length, limits.MAX_FONTS); i += 1) {
      const f = rawFonts[i];
      const fPath = `fonts[${i}]`;
      if (!f || typeof f !== 'object' || Array.isArray(f)) {
        pushError(errors, 'INVALID_FONT_ENTRY', fPath, 'Font entry must be an object.');
        continue;
      }
      const id = typeof f.id === 'string' ? f.id.trim() : '';
      if (!id || !SAFE_NODE_ID_RE.test(id)) {
        pushError(errors, 'INVALID_FONT_ID', `${fPath}.id`, 'Font ID is invalid.');
        continue;
      }
      if (seenFontIds.has(id) || seenAssetIds.has(id)) {
        pushError(errors, 'DUPLICATE_FONT_ID', `${fPath}.id`, `Duplicate font ID "${id}".`);
        continue;
      }
      seenFontIds.add(id);

      if (f.fileName && hasPathTraversal(f.fileName)) {
        pushError(errors, 'PATH_TRAVERSAL_FILENAME', `${fPath}.fileName`, `Unsafe font filename "${f.fileName}".`);
        continue;
      }
      const family = typeof f.family === 'string' ? f.family.trim() : '';
      if (!family || family.length > 80) {
        pushError(errors, 'INVALID_FONT_FAMILY', `${fPath}.family`, 'Font family name is required and must be <= 80 characters.');
        continue;
      }
      const declaredMime = String(f.mimeType || '').trim().toLowerCase();
      if (!ALLOWED_FONT_MIME_SET.has(declaredMime)) {
        pushError(errors, 'UNSUPPORTED_FONT_MIME', `${fPath}.mimeType`, `Unsupported font MIME type "${declaredMime}".`);
        continue;
      }
      const decoded = decodeBase64ToBytes(f.dataBase64, limits.MAX_SINGLE_FONT_BYTES);
      if (!decoded.ok) {
        pushError(errors, decoded.code, `${fPath}.dataBase64`, decoded.message);
        continue;
      }
      if (detectExecutableSignature(decoded.bytes)) {
        pushError(errors, 'EXECUTABLE_FONT_REJECTED', `${fPath}.dataBase64`, 'Executable binary content is forbidden in font entries.');
        continue;
      }
      const detectedMime = detectCaptureFontMime(decoded.bytes);
      if (!detectedMime || detectedMime !== declaredMime) {
        pushError(errors, 'FONT_SIGNATURE_MISMATCH', `${fPath}.dataBase64`, `Font binary signature (${detectedMime || 'unknown'}) does not match declared MIME (${declaredMime}).`);
        continue;
      }

      const actualHash = await computeSha256Hex(decoded.bytes);
      if (f.sha256 !== undefined && f.sha256 !== null && f.sha256 !== '') {
        if (typeof f.sha256 !== 'string' || !SHA256_HEX_RE.test(f.sha256)) {
          pushError(errors, 'INVALID_FONT_HASH', `${fPath}.sha256`, 'Font sha256 must be a 64-character hex string.');
          continue;
        }
        if (f.sha256.toLowerCase() !== actualHash) {
          pushError(errors, 'FONT_HASH_MISMATCH', `${fPath}.sha256`, `Font "${id}" SHA-256 hash does not match binary payload.`);
          continue;
        }
      }

      totalBinaryBytes += decoded.bytes.length;
      if (totalBinaryBytes > limits.MAX_TOTAL_BINARY_BYTES) {
        pushError(errors, 'TOTAL_BINARY_BYTES_EXCEEDED', 'fonts', `Total package binary payload exceeds ${limits.MAX_TOTAL_BINARY_BYTES} bytes.`);
        break;
      }

      decodedFonts.push({
        id,
        url: typeof f.url === 'string' && isSafeHttpUrl(f.url) ? f.url : '',
        family,
        weight: typeof f.weight === 'string' ? f.weight.slice(0, 24) : '400',
        style: f.style === 'italic' ? 'italic' : 'normal',
        unicodeRange: typeof f.unicodeRange === 'string' ? f.unicodeRange.slice(0, 400) : '',
        fileName: sanitizeFileName(f.fileName || `${id}.woff2`, `${id}.woff2`),
        mimeType: detectedMime,
        byteSize: decoded.bytes.length,
        sha256: actualHash,
        bytes: decoded.bytes,
      });
    }
  }

  // Validate iframe placeholders (metadata only, never executable srcdoc/HTML)
  const normalizedIframes = [];
  const rawIframes = rawPackage.iframePlaceholders === undefined ? [] : rawPackage.iframePlaceholders;
  if (Array.isArray(rawIframes)) {
    for (const item of rawIframes.slice(0, limits.MAX_IFRAME_PLACEHOLDERS)) {
      if (!item || typeof item !== 'object') continue;
      const src = typeof item.src === 'string' ? item.src : '';
      const safeSrc = isSafeHttpUrl(src) ? src : '';
      normalizedIframes.push({
        captureId: typeof item.captureId === 'string' && SAFE_NODE_ID_RE.test(item.captureId) ? item.captureId : '',
        src: safeSrc,
        title: typeof item.title === 'string' ? item.title.slice(0, 160) : '',
        reason: typeof item.reason === 'string' ? item.reason.slice(0, 240) : 'Cross-origin or embedded iframe replaced with placeholder.',
        rect: {
          x: Number.isFinite(Number(item.rect?.x)) ? Number(item.rect.x) : 0,
          y: Number.isFinite(Number(item.rect?.y)) ? Number(item.rect.y) : 0,
          width: Number.isFinite(Number(item.rect?.width)) ? Math.max(0, Number(item.rect.width)) : 0,
          height: Number.isFinite(Number(item.rect?.height)) ? Math.max(0, Number(item.rect.height)) : 0,
        },
      });
    }
  }

  // Validate diagnostics array
  const normalizedDiagnostics = Array.isArray(rawPackage.diagnostics)
    ? rawPackage.diagnostics
      .slice(0, limits.MAX_DIAGNOSTICS)
      .filter((d) => d && typeof d === 'object' && typeof d.message === 'string')
      .map((d) => ({
        category: typeof d.category === 'string' ? d.category.slice(0, 40) : 'unsupported',
        code: typeof d.code === 'string' ? d.code.slice(0, 64) : 'CAPTURE_NOTE',
        message: d.message.slice(0, 400),
      }))
    : [];

  // Package-level SHA-256 integrity verification
  const expectedPayloadHash = await computeSha256Hex(buildCanonicalIntegrityPayload(rawPackage));
  const declaredHash = typeof rawPackage.integrity?.payloadSha256 === 'string'
    ? rawPackage.integrity.payloadSha256.trim().toLowerCase()
    : '';
  let integrityVerified = false;
  if (requireIntegrityHash) {
    if (!declaredHash || !SHA256_HEX_RE.test(declaredHash)) {
      pushError(errors, 'MISSING_INTEGRITY_HASH', 'integrity.payloadSha256', 'Package integrity SHA-256 digest is required.');
    } else if (declaredHash !== expectedPayloadHash) {
      pushError(errors, 'INTEGRITY_HASH_MISMATCH', 'integrity.payloadSha256', 'Package integrity SHA-256 verification failed. The package may have been altered.');
    } else {
      integrityVerified = true;
    }
  } else if (declaredHash) {
    if (declaredHash !== expectedPayloadHash) {
      pushError(errors, 'INTEGRITY_HASH_MISMATCH', 'integrity.payloadSha256', 'Package integrity SHA-256 verification failed.');
    } else {
      integrityVerified = true;
    }
  }

  const normalizedPackage = {
    format: CAPTURE_PACKAGE_FORMAT,
    schemaVersion: rawPackage.schemaVersion,
    capturedAt: rawPackage.capturedAt,
    sourceUrl: String(rawPackage.sourceUrl || ''),
    pageTitle: String(rawPackage.pageTitle || '').slice(0, limits.MAX_TITLE_LENGTH),
    adapter: {
      id: String(rawPackage.adapter?.id || ''),
      version: String(rawPackage.adapter?.version || ''),
      userAgent: typeof rawPackage.adapter?.userAgent === 'string' ? rawPackage.adapter.userAgent.slice(0, 240) : '',
    },
    viewports: normalizedViewports,
    iframePlaceholders: normalizedIframes,
    diagnostics: normalizedDiagnostics,
    integrity: {
      algorithm: 'SHA-256',
      payloadSha256: expectedPayloadHash,
      verified: integrityVerified,
    },
  };

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    normalizedPackage: errors.length === 0 ? normalizedPackage : null,
    decodedAssets,
    decodedFonts,
    integrity: {
      algorithm: 'SHA-256',
      payloadSha256: expectedPayloadHash,
      verified: integrityVerified,
    },
  };
}
