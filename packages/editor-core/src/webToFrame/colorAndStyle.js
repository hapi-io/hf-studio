import { FONT_FAMILIES, FONT_WEIGHTS, GENERIC_CSS_FONT_FAMILIES } from '../../../text-engine/src/constants.js';
import { doesFontDescriptorMatch } from '../../../text-engine/src/missingFonts.js';
import { isSafeCustomFontFamily } from '../../../text-engine/src/textRuns.js';
import { createLinearGradientFill, createRadialGradientFill, normalizeHex } from '../../../graphics-engine/src/fills.js';

const NAMED_COLORS = Object.freeze({
  black: [0, 0, 0, 1],
  white: [255, 255, 255, 1],
  red: [255, 0, 0, 1],
  green: [0, 128, 0, 1],
  blue: [0, 0, 255, 1],
  yellow: [255, 255, 0, 1],
  cyan: [0, 255, 255, 1],
  magenta: [255, 0, 255, 1],
  gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1],
  silver: [192, 192, 192, 1],
  transparent: [0, 0, 0, 0],
});

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function toHex2(n) {
  return clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0').toUpperCase();
}

export function rgbTupleToHex(r, g, b) {
  return `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`;
}

function parseCssAngleDeg(rawToken) {
  const s = String(rawToken || '').trim().toLowerCase();
  const match = /^(-?[0-9.]+)(deg|rad|grad|turn)$/.exec(s);
  if (!match) return null;
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val)) return null;
  switch (match[2]) {
    case 'deg': return val;
    case 'rad': return (val * 180) / Math.PI;
    case 'grad': return val * 0.9;
    case 'turn': return val * 360;
    default: return null;
  }
}

function hslToRgb(hDeg, sFrac, lFrac) {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = clamp(sFrac, 0, 1);
  const l = clamp(lFrac, 0, 1);
  if (s === 0) {
    const v = l * 255;
    return [v, v, v];
  }
  const hue2rgb = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    hue2rgb(p, q, h + 1 / 3) * 255,
    hue2rgb(p, q, h) * 255,
    hue2rgb(p, q, h - 1 / 3) * 255,
  ];
}

/**
 * Parse computed CSS color string into `{ hex, opacity, isTransparent }`.
 */
export function parseCssColor(rawColor) {
  if (typeof rawColor !== 'string') {
    return null;
  }
  const s = rawColor.trim().toLowerCase();
  if (!s || s === 'none' || s === 'inherit' || s === 'initial' || s === 'unset') {
    return null;
  }
  if (NAMED_COLORS[s]) {
    const [r, g, b, a] = NAMED_COLORS[s];
    return {
      color: rgbTupleToHex(r, g, b),
      opacity: a,
      isTransparent: a <= 0,
    };
  }

  // Hex (#rgb, #rgba, #rrggbb, #rrggbbaa)
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (/^[0-9a-f]{3}$/.test(hex)) {
      return {
        color: `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase(),
        opacity: 1,
        isTransparent: false,
      };
    }
    if (/^[0-9a-f]{4}$/.test(hex)) {
      const a = parseInt(hex[3] + hex[3], 16) / 255;
      return {
        color: `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase(),
        opacity: Math.round(a * 1000) / 1000,
        isTransparent: a <= 0.001,
      };
    }
    if (/^[0-9a-f]{6}$/.test(hex)) {
      return {
        color: `#${hex.toUpperCase()}`,
        opacity: 1,
        isTransparent: false,
      };
    }
    if (/^[0-9a-f]{8}$/.test(hex)) {
      const a = parseInt(hex.slice(6, 8), 16) / 255;
      return {
        color: `#${hex.slice(0, 6).toUpperCase()}`,
        opacity: Math.round(a * 1000) / 1000,
        isTransparent: a <= 0.001,
      };
    }
    return null;
  }

  // rgb(r, g, b) / rgba(r, g, b, a) / rgb(r g b / a)
  const rgbMatch = /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/.exec(s);
  if (rgbMatch) {
    const parseChannel = (token) => (token.endsWith('%')
      ? (parseFloat(token) / 100) * 255
      : parseFloat(token));
    const r = parseChannel(rgbMatch[1]);
    const g = parseChannel(rgbMatch[2]);
    const b = parseChannel(rgbMatch[3]);
    let a = 1;
    if (rgbMatch[4] !== undefined) {
      a = rgbMatch[4].endsWith('%') ? parseFloat(rgbMatch[4]) / 100 : parseFloat(rgbMatch[4]);
    }
    if (![r, g, b, a].every(Number.isFinite)) return null;
    const opacity = clamp(Math.round(a * 1000) / 1000, 0, 1);
    return {
      color: rgbTupleToHex(r, g, b),
      opacity,
      isTransparent: opacity <= 0.001,
    };
  }

  // hsl(h, s%, l%) / hsla(h, s%, l%, a) / hsl(h s% l% / a)
  const hslMatch = /^hsla?\(\s*(-?[0-9.]+(?:deg|rad|grad|turn)?)\s*[,\s]\s*([0-9.]+)%\s*[,\s]\s*([0-9.]+)%(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/.exec(s);
  if (hslMatch) {
    const rawHue = hslMatch[1];
    const hueDeg = parseCssAngleDeg(rawHue) ?? parseFloat(rawHue);
    const sat = parseFloat(hslMatch[2]) / 100;
    const lig = parseFloat(hslMatch[3]) / 100;
    let a = 1;
    if (hslMatch[4] !== undefined) {
      a = hslMatch[4].endsWith('%') ? parseFloat(hslMatch[4]) / 100 : parseFloat(hslMatch[4]);
    }
    if (![hueDeg, sat, lig, a].every(Number.isFinite)) return null;
    const [r, g, b] = hslToRgb(hueDeg, sat, lig);
    const opacity = clamp(Math.round(a * 1000) / 1000, 0, 1);
    return {
      color: rgbTupleToHex(r, g, b),
      opacity,
      isTransparent: opacity <= 0.001,
    };
  }

  // color(srgb r g b / a) modern Chrome computed style
  const srgbMatch = /^color\(\s*srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/.exec(s);
  if (srgbMatch) {
    const r = parseFloat(srgbMatch[1]) * 255;
    const g = parseFloat(srgbMatch[2]) * 255;
    const b = parseFloat(srgbMatch[3]) * 255;
    let a = 1;
    if (srgbMatch[4] !== undefined) {
      a = srgbMatch[4].endsWith('%') ? parseFloat(srgbMatch[4]) / 100 : parseFloat(srgbMatch[4]);
    }
    if (![r, g, b, a].every(Number.isFinite)) return null;
    const opacity = clamp(Math.round(a * 1000) / 1000, 0, 1);
    return {
      color: rgbTupleToHex(r, g, b),
      opacity,
      isTransparent: opacity <= 0.001,
    };
  }

  // oklab(L a b / alpha) modern CSS Color 4 computed style
  const oklabMatch = /^oklab\(\s*([0-9.]+%?)\s+(-?[0-9.]+%?)\s+(-?[0-9.]+%?)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/.exec(s);
  if (oklabMatch) {
    const parseL = (tok) => (tok.endsWith('%') ? parseFloat(tok) / 100 : parseFloat(tok));
    const parseAB = (tok) => (tok.endsWith('%') ? (parseFloat(tok) / 100) * 0.4 : parseFloat(tok));
    const L = parseL(oklabMatch[1]);
    const aCh = parseAB(oklabMatch[2]);
    const bCh = parseAB(oklabMatch[3]);
    let alpha = 1;
    if (oklabMatch[4] !== undefined) {
      alpha = oklabMatch[4].endsWith('%') ? parseFloat(oklabMatch[4]) / 100 : parseFloat(oklabMatch[4]);
    }
    if ([L, aCh, bCh, alpha].every(Number.isFinite)) {
      const [r, g, b] = oklabToSrgb255(L, aCh, bCh);
      const opacity = clamp(Math.round(alpha * 1000) / 1000, 0, 1);
      return { color: rgbTupleToHex(r, g, b), opacity, isTransparent: opacity <= 0.001 };
    }
  }

  // oklch(L C H / alpha) modern CSS Color 4 / Tailwind v4 computed style
  const oklchMatch = /^oklch\(\s*([0-9.]+%?)\s+([0-9.]+%?)\s+(-?[0-9.]+(?:deg|rad|grad|turn)?|none)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/.exec(s);
  if (oklchMatch) {
    const L = oklchMatch[1].endsWith('%') ? parseFloat(oklchMatch[1]) / 100 : parseFloat(oklchMatch[1]);
    const C = oklchMatch[2].endsWith('%') ? (parseFloat(oklchMatch[2]) / 100) * 0.4 : parseFloat(oklchMatch[2]);
    const Hdeg = oklchMatch[3] === 'none' ? 0 : (parseCssAngleDeg(oklchMatch[3]) ?? parseFloat(oklchMatch[3]));
    let alpha = 1;
    if (oklchMatch[4] !== undefined) {
      alpha = oklchMatch[4].endsWith('%') ? parseFloat(oklchMatch[4]) / 100 : parseFloat(oklchMatch[4]);
    }
    if ([L, C, Hdeg, alpha].every(Number.isFinite)) {
      const hRad = (Hdeg * Math.PI) / 180;
      const [r, g, b] = oklabToSrgb255(L, C * Math.cos(hRad), C * Math.sin(hRad));
      const opacity = clamp(Math.round(alpha * 1000) / 1000, 0, 1);
      return { color: rgbTupleToHex(r, g, b), opacity, isTransparent: opacity <= 0.001 };
    }
  }

  return null;
}

function oklabToSrgb255(L, a, b) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  const toSrgb = (c) => {
    const v = clamp(c, 0, 1);
    return (v <= 0.0031308 ? 12.92 * v : 1.055 * (v ** (1 / 2.4)) - 0.055) * 255;
  };
  return [toSrgb(rLin), toSrgb(gLin), toSrgb(bLin)];
}

export function parsePx(raw, fallback = 0) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  if (typeof raw !== 'string') return fallback;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Split balanced comma-separated arguments respecting parentheses.
 */
function splitTopLevelCommas(str) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (ch === ',' && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitStopTokens(rawStop) {
  const tokens = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < rawStop.length; i += 1) {
    const ch = rawStop[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (/\s/.test(ch) && depth === 0) {
      if (current.trim()) tokens.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function parseGradientStopPos(tok, axisLen) {
  const s = String(tok || '').trim().toLowerCase();
  if (s === '0') return 0;
  const m = /^(-?[0-9.]+)(%|px)$/.exec(s);
  if (!m) return null;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val)) return null;
  if (m[2] === '%') return val / 100;
  const safeAxis = Math.max(1, Number(axisLen) || 100);
  return val / safeAxis;
}

function parseSingleLinearGradientExpr(expr, bounds = null) {
  const lower = expr.toLowerCase();
  const isRepeating = lower.startsWith('repeating-linear-gradient(');
  if (!isRepeating && !lower.startsWith('linear-gradient(')) return null;
  const openIdx = expr.indexOf('(');
  const closeIdx = expr.lastIndexOf(')');
  if (openIdx === -1 || closeIdx <= openIdx) return null;

  const inner = expr.slice(openIdx + 1, closeIdx).trim();
  const args = splitTopLevelCommas(inner);
  if (args.length < 2) return null;

  let angleDeg = 180; // CSS default top -> bottom
  let stopStartIndex = 0;
  const first = args[0].toLowerCase().trim();
  const parsedFirstAngle = parseCssAngleDeg(first);
  if (parsedFirstAngle !== null) {
    angleDeg = parsedFirstAngle;
    stopStartIndex = 1;
  } else if (first.startsWith('to ')) {
    const dir = first.replace(/\s+/g, ' ');
    const dirMap = {
      'to top': 0,
      'to right': 90,
      'to bottom': 180,
      'to left': 270,
      'to top right': 45,
      'to right top': 45,
      'to bottom right': 135,
      'to right bottom': 135,
      'to bottom left': 225,
      'to left bottom': 225,
      'to top left': 315,
      'to left top': 315,
    };
    if (dirMap[dir] !== undefined) {
      angleDeg = dirMap[dir];
      stopStartIndex = 1;
    }
  }

  const rawStops = args.slice(stopStartIndex);
  if (rawStops.length < 2) return null;

  const width = Math.max(1, Number(bounds?.width) || 100);
  const height = Math.max(1, Number(bounds?.height) || 100);
  const cssAngleRad = (angleDeg * Math.PI) / 180;
  const axisLen = Math.max(1, Math.abs(width * Math.sin(cssAngleRad)) + Math.abs(height * Math.cos(cssAngleRad)));

  const expandedStops = [];
  for (let i = 0; i < rawStops.length; i += 1) {
    const parts = splitStopTokens(rawStops[i]);
    if (parts.length === 0) continue;
    const color = parseCssColor(parts[0]);
    if (!color) continue;
    const posTokens = [];
    for (let p = 1; p < parts.length && posTokens.length < 2; p += 1) {
      const parsedPos = parseGradientStopPos(parts[p], axisLen);
      if (parsedPos !== null) posTokens.push(parsedPos);
    }
    if (posTokens.length === 2) {
      expandedStops.push({ position: posTokens[0], color: color.color, opacity: color.opacity });
      expandedStops.push({ position: posTokens[1], color: color.color, opacity: color.opacity });
    } else if (posTokens.length === 1) {
      expandedStops.push({ position: posTokens[0], color: color.color, opacity: color.opacity });
    } else {
      expandedStops.push({ position: null, color: color.color, opacity: color.opacity });
    }
  }

  if (expandedStops.length < 2) return null;

  // Fill implicit stop positions per CSS Images specification
  if (expandedStops[0].position === null) expandedStops[0].position = 0;
  if (expandedStops[expandedStops.length - 1].position === null) {
    expandedStops[expandedStops.length - 1].position = 1;
  }
  let maxSeen = expandedStops[0].position;
  for (let i = 1; i < expandedStops.length; i += 1) {
    if (expandedStops[i].position !== null) {
      if (expandedStops[i].position < maxSeen) expandedStops[i].position = maxSeen;
      else maxSeen = expandedStops[i].position;
    }
  }
  let runStart = 0;
  while (runStart < expandedStops.length - 1) {
    if (expandedStops[runStart + 1].position !== null) {
      runStart += 1;
      continue;
    }
    let runEnd = runStart + 1;
    while (runEnd < expandedStops.length && expandedStops[runEnd].position === null) {
      runEnd += 1;
    }
    const startPos = expandedStops[runStart].position;
    const endPos = expandedStops[runEnd].position;
    const span = runEnd - runStart;
    for (let k = 1; k < span; k += 1) {
      expandedStops[runStart + k].position = startPos + ((endPos - startPos) * k) / span;
    }
    runStart = runEnd;
  }

  let finalStops = expandedStops;
  let repeatingApproximated = false;
  if (isRepeating) {
    const startP = expandedStops[0].position;
    const endP = expandedStops[expandedStops.length - 1].position;
    const period = endP - startP;
    if (period > 0.001 && period < 1) {
      const repeated = [];
      const MAX_REPEATED_STOPS = 64;
      const offsetStart = Math.floor(-startP / period);
      const offsetEnd = Math.ceil((1 - startP) / period);
      for (let cycle = offsetStart; cycle <= offsetEnd && repeated.length < MAX_REPEATED_STOPS; cycle += 1) {
        const shift = cycle * period;
        for (const st of expandedStops) {
          if (repeated.length >= MAX_REPEATED_STOPS) {
            repeatingApproximated = true;
            break;
          }
          const pos = st.position + shift;
          if (pos >= -period && pos <= 1 + period) {
            repeated.push({
              position: clamp(Math.round(pos * 10000) / 10000, 0, 1),
              color: st.color,
              opacity: st.opacity,
            });
          }
        }
      }
      if (repeated.length >= 2) {
        repeated.sort((a, b) => a.position - b.position);
        finalStops = repeated;
      }
    }
  }

  finalStops = finalStops.map((st) => ({
    position: clamp(Math.round(st.position * 10000) / 10000, 0, 1),
    color: st.color,
    opacity: st.opacity,
  }));

  // CSS 0deg points UP (0.5,1)->(0.5,0); 90deg points RIGHT (0,0.5)->(1,0.5); 180deg points DOWN (0.5,0)->(0.5,1)
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const dx = Math.cos(rad) * 0.5;
  const dy = Math.sin(rad) * 0.5;

  const fill = createLinearGradientFill({
    start: { x: 0.5 - dx, y: 0.5 - dy },
    end: { x: 0.5 + dx, y: 0.5 + dy },
    stops: finalStops,
    opacity: 1,
    visible: true,
  });

  return { fill, isRepeating, repeatingApproximated };
}

/**
 * Parse all CSS `linear-gradient(...)` / `repeating-linear-gradient(...)` layers
 * from a computed `background-image` string (returned bottom-to-top to match Canvas painter order).
 */
export function parseCssLinearGradients(rawBackgroundImage, bounds = null) {
  if (typeof rawBackgroundImage !== 'string' || !rawBackgroundImage || rawBackgroundImage === 'none') {
    return { fills: [], hasRepeating: false, hasUnsupportedGradient: false, repeatingApproximated: false };
  }
  const layers = splitTopLevelCommas(rawBackgroundImage);
  const fills = [];
  let hasRepeating = false;
  let hasUnsupportedGradient = false;
  let repeatingApproximated = false;

  // CSS background-image lists frontmost layer first; reverse for Canvas painter order.
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i].trim();
    const lower = layer.toLowerCase();
    if (lower.startsWith('linear-gradient(') || lower.startsWith('repeating-linear-gradient(')) {
      const parsed = parseSingleLinearGradientExpr(layer, bounds);
      if (parsed?.fill) {
        fills.push(parsed.fill);
        if (parsed.isRepeating) hasRepeating = true;
        if (parsed.repeatingApproximated) repeatingApproximated = true;
      } else {
        hasUnsupportedGradient = true;
      }
    } else if (lower.startsWith('radial-gradient(') || lower.startsWith('conic-gradient(') || lower.startsWith('repeating-radial-gradient(') || lower.startsWith('repeating-conic-gradient(')) {
      hasUnsupportedGradient = true;
    }
  }

  return { fills, hasRepeating, hasUnsupportedGradient, repeatingApproximated };
}

/**
 * Parse a CSS `linear-gradient(...)` or `repeating-linear-gradient(...)` into an HF Frame `GRADIENT_LINEAR` fill.
 */
export function parseCssLinearGradient(rawBackgroundImage, bounds = null) {
  const result = parseCssLinearGradients(rawBackgroundImage, bounds);
  if (result.fills.length === 0) return null;
  // Return the frontmost parsed gradient for single-gradient callers.
  return result.fills[result.fills.length - 1];
}

/**
 * Extract URLs from CSS `background-image` computed string (`url("...")`).
 */
export function extractCssBackgroundUrls(rawBackgroundImage) {
  if (typeof rawBackgroundImage !== 'string' || !rawBackgroundImage || rawBackgroundImage === 'none') {
    return [];
  }
  const urls = [];
  const re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
  let m;
  while ((m = re.exec(rawBackgroundImage)) !== null) {
    const candidate = String(m[2] || '').trim();
    if (candidate) urls.push(candidate);
  }
  return urls;
}

/**
 * Extract URLs from CSS `mask-image` / `-webkit-mask-image` computed strings.
 */
export function extractCssMaskUrls(rawMaskImage) {
  return extractCssBackgroundUrls(rawMaskImage);
}

/**
 * Parse a single CSS `radial-gradient(...)` expression into an HF Frame `GRADIENT_RADIAL` fill.
 */
function parseSingleRadialGradientExpr(expr) {
  const lower = expr.toLowerCase();
  if (!lower.startsWith('radial-gradient(')) return null;
  const openIdx = expr.indexOf('(');
  const closeIdx = expr.lastIndexOf(')');
  if (openIdx === -1 || closeIdx <= openIdx) return null;

  const inner = expr.slice(openIdx + 1, closeIdx).trim();
  const args = splitTopLevelCommas(inner);
  if (args.length < 2) return null;

  let centerX = 0.5;
  let centerY = 0.5;
  let radius = 0.5;
  let stopStartIndex = 0;

  const first = args[0].toLowerCase().trim();
  const looksLikePrelude = /\b(circle|ellipse|closest-|farthest-|at\s+)\b/.test(first) && !parseCssColor(splitStopTokens(args[0])[0]);
  if (looksLikePrelude) {
    stopStartIndex = 1;
    const atMatch = /\bat\s+([^\s]+)(?:\s+([^\s]+))?/.exec(first);
    if (atMatch) {
      const parseCoord = (tok, fallback) => {
        if (tok === 'left' || tok === 'top') return 0;
        if (tok === 'right' || tok === 'bottom') return 1;
        if (tok === 'center') return 0.5;
        if (tok && tok.endsWith('%')) {
          const n = parseFloat(tok);
          return Number.isFinite(n) ? clamp(n / 100, -0.5, 1.5) : fallback;
        }
        return fallback;
      };
      centerX = parseCoord(atMatch[1], 0.5);
      centerY = parseCoord(atMatch[2] || 'center', 0.5);
    }
    if (first.includes('farthest-corner')) radius = 0.72;
    else if (first.includes('closest-side')) radius = 0.5;
    else if (first.includes('farthest-side')) radius = 0.65;
  }

  const rawStops = args.slice(stopStartIndex);
  if (rawStops.length < 2) return null;
  const stops = [];
  for (let i = 0; i < rawStops.length; i += 1) {
    const parts = splitStopTokens(rawStops[i]);
    if (parts.length === 0) continue;
    const parsedColor = parseCssColor(parts[0]);
    if (!parsedColor) continue;
    let pos = null;
    if (parts[1]) {
      pos = parseGradientStopPos(parts[1], 100);
    }
    stops.push({ position: pos, color: parsedColor.color, opacity: parsedColor.opacity });
  }
  if (stops.length < 2) return null;
  if (stops[0].position === null) stops[0].position = 0;
  if (stops[stops.length - 1].position === null) stops[stops.length - 1].position = 1;
  for (let i = 1; i < stops.length - 1; i += 1) {
    if (stops[i].position === null) {
      stops[i].position = stops[i - 1].position + ((stops[stops.length - 1].position - stops[i - 1].position) / (stops.length - i));
    }
  }
  return createRadialGradientFill({
    center: { x: centerX, y: centerY },
    radius,
    stops: stops.map((st) => ({
      position: clamp(Math.round(st.position * 10000) / 10000, 0, 1),
      color: st.color,
      opacity: st.opacity,
    })),
    opacity: 1,
    visible: true,
  });
}

/**
 * Parse all CSS `radial-gradient(...)` layers from `background-image` (bottom-to-top painter order).
 */
export function parseCssRadialGradients(rawBackgroundImage) {
  if (typeof rawBackgroundImage !== 'string' || !rawBackgroundImage || rawBackgroundImage === 'none') {
    return { fills: [], hasUnsupported: false };
  }
  const layers = splitTopLevelCommas(rawBackgroundImage);
  const fills = [];
  let hasUnsupported = false;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i].trim();
    const lower = layer.toLowerCase();
    if (lower.startsWith('radial-gradient(')) {
      const fill = parseSingleRadialGradientExpr(layer);
      if (fill) fills.push(fill);
      else hasUnsupported = true;
    } else if (lower.startsWith('conic-gradient(') || lower.startsWith('repeating-radial-gradient(') || lower.startsWith('repeating-conic-gradient(')) {
      hasUnsupported = true;
    }
  }
  return { fills, hasUnsupported };
}

/**
 * Parse computed CSS `transform` (`matrix(a,b,c,d,tx,ty)` or `rotate(deg)`) into rotation degrees.
 */
export function parseCssTransform2D(rawTransform) {
  if (typeof rawTransform !== 'string') return { rotateDeg: 0, hasScale: false, hasSkew: false };
  const s = rawTransform.trim();
  if (!s || s === 'none') return { rotateDeg: 0, hasScale: false, hasSkew: false };

  const matrixMatch = /^matrix\(\s*([-\d.e+]+)\s*,\s*([-\d.e+]+)\s*,\s*([-\d.e+]+)\s*,\s*([-\d.e+]+)\s*,\s*([-\d.e+]+)\s*,\s*([-\d.e+]+)\s*\)$/i.exec(s);
  if (matrixMatch) {
    const a = parseFloat(matrixMatch[1]);
    const b = parseFloat(matrixMatch[2]);
    const c = parseFloat(matrixMatch[3]);
    const d = parseFloat(matrixMatch[4]);
    if ([a, b, c, d].every(Number.isFinite)) {
      const rotateDeg = Math.round(((Math.atan2(b, a) * 180) / Math.PI) * 100) / 100;
      const scaleX = Math.hypot(a, b);
      const scaleY = Math.hypot(c, d);
      const skew = Math.abs(a * c + b * d) > 0.01;
      return {
        rotateDeg: Math.abs(rotateDeg) < 0.05 ? 0 : rotateDeg,
        hasScale: Math.abs(scaleX - 1) > 0.02 || Math.abs(scaleY - 1) > 0.02,
        hasSkew: skew,
      };
    }
  }

  const rotMatch = /rotate\(\s*([-0-9.]+(?:deg|rad|grad|turn))\s*\)/i.exec(s);
  if (rotMatch) {
    const deg = parseCssAngleDeg(rotMatch[1]) || 0;
    return {
      rotateDeg: Math.abs(deg) < 0.05 ? 0 : Math.round(deg * 100) / 100,
      hasScale: /\bscale\s*\(/i.test(s),
      hasSkew: /\bskew\s*\(/i.test(s),
    };
  }

  return { rotateDeg: 0, hasScale: /\bscale\s*\(/i.test(s), hasSkew: /\bskew\s*\(/i.test(s) };
}

export function parseCssBorderStyleDashPattern(borderStyle, width = 1) {
  const w = Math.max(1, Number(width) || 1);
  const st = String(borderStyle || 'solid').toLowerCase();
  if (st === 'dashed') return [Math.round(Math.max(4, w * 3)), Math.round(Math.max(3, w * 2))];
  if (st === 'dotted') return [Math.round(w), Math.round(Math.max(2, w * 1.6))];
  return undefined;
}

/**
 * Parse CSS `box-shadow` into HF Frame `effects` entries (`DROP_SHADOW` / `INNER_SHADOW`).
 */
export function parseCssBoxShadows(rawBoxShadow) {
  if (typeof rawBoxShadow !== 'string') return [];
  const s = rawBoxShadow.trim();
  if (!s || s === 'none') return [];

  const shadows = splitTopLevelCommas(s);
  const effects = [];

  for (const item of shadows.slice(0, 4)) {
    const lower = item.toLowerCase();
    const isInset = /\binset\b/.test(lower);
    const stripped = item.replace(/\binset\b/gi, '').trim();

    // Extract leading or trailing color function or hex
    const colorRegex = /(rgba?\([^)]+\)|color\([^)]+\)|#[0-9a-fA-F]{3,8})/i;
    const colorMatch = colorRegex.exec(stripped);
    let parsedColor = null;
    let lengthsPart = stripped;
    if (colorMatch) {
      parsedColor = parseCssColor(colorMatch[1]);
      lengthsPart = (stripped.slice(0, colorMatch.index) + ' ' + stripped.slice(colorMatch.index + colorMatch[1].length)).trim();
    }

    const nums = lengthsPart
      .split(/\s+/)
      .filter(Boolean)
      .map((tok) => parsePx(tok, NaN))
      .filter(Number.isFinite);

    if (nums.length < 2) continue;
    const [offsetX, offsetY, blur = 0, spread = 0] = nums;
    if (!parsedColor || parsedColor.isTransparent) continue;
    if (offsetX === 0 && offsetY === 0 && blur === 0 && spread === 0) continue;

    effects.push({
      type: isInset ? 'INNER_SHADOW' : 'DROP_SHADOW',
      visible: true,
      offsetX: Math.round(offsetX * 100) / 100,
      offsetY: Math.round(offsetY * 100) / 100,
      blur: Math.max(0, Math.round(blur * 100) / 100),
      spread: Math.round(spread * 100) / 100,
      color: normalizeHex(parsedColor.color, '#000000'),
      opacity: clamp(parsedColor.opacity, 0, 1),
    });
  }

  return effects;
}

/**
 * Map a computed CSS `fontFamily` list onto either an imported custom font family
 * (when provided in `importedFontFamilies` / `stagedFonts`) or one of the supported `@hf-fig/text-engine` fonts.
 *
 * When `options.preserveMissingFamily === true`, if the primary requested custom font is safe and
 * unavailable in `importedFontFamilies` / `stagedFonts` (or missing the requested weight/style),
 * the exact requested family is preserved (`isCustomFont: true`, `missing: true`, `fallbackFontFamily`)
 * instead of silently erasing the font identity.
 */
export function mapCssFontFamily(rawFontFamily, importedFontFamilies = null, options = null) {
  if (typeof rawFontFamily !== 'string' || !rawFontFamily.trim()) {
    return {
      fontFamily: 'Inter',
      isCustomFont: false,
      approximated: false,
      missing: false,
      original: '',
      declaredFontFamily: '',
      resolvedFontFamily: 'Inter',
    };
  }
  const candidates = rawFontFamily
    .split(',')
    .map((part) => part.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);

  const importedLookup = new Map();
  if (importedFontFamilies) {
    for (const fam of importedFontFamilies) {
      if (typeof fam === 'string' && fam.trim()) {
        importedLookup.set(fam.trim().toLowerCase(), fam.trim());
      }
    }
  }

  const stagedFonts = Array.isArray(options?.stagedFonts) ? options.stagedFonts : [];
  const reqWeight = options?.weight ?? options?.fontWeight ?? 400;
  const reqStyle = options?.style ?? options?.fontStyle ?? 'normal';
  const preserveMissingFamily = options?.preserveMissingFamily === true;
  const resolvedHint = typeof options?.resolvedFontFamily === 'string'
    ? options.resolvedFontFamily.trim().replace(/^['"]|['"]$/g, '')
    : '';

  const lowerSupported = new Map(FONT_FAMILIES.map((f) => [f.toLowerCase(), f]));

  const resolveLegacyFallback = () => {
    for (let i = 0; i < candidates.length; i += 1) {
      const cand = candidates[i];
      const lowerCand = cand.toLowerCase();
      const importedExact = importedLookup.get(lowerCand);
      if (importedExact && stagedFonts.length === 0) {
        return {
          fontFamily: importedExact,
          isCustomFont: true,
          approximated: false,
          missing: false,
          original: candidates[0] || cand,
        };
      }
      const exact = lowerSupported.get(lowerCand);
      if (exact) {
        return {
          fontFamily: exact,
          isCustomFont: false,
          approximated: i > 0,
          missing: false,
          original: candidates[0] || cand,
        };
      }
      if (GENERIC_CSS_FONT_FAMILIES.has(lowerCand)) {
        return {
          fontFamily: lowerCand,
          isCustomFont: false,
          approximated: i > 0,
          missing: false,
          original: candidates[0] || cand,
        };
      }
    }

    const joined = rawFontFamily.toLowerCase();
    if (/mono|consolas|menlo|fira code|jetbrains|source code|courier/.test(joined)) {
      return { fontFamily: 'monospace', isCustomFont: false, approximated: true, missing: false, original: candidates[0] || rawFontFamily };
    }
    if (/georgia|times|garamond|palatino|merriweather|playfair|\bserif\b/.test(joined) && !/sans-serif/.test(joined)) {
      return { fontFamily: 'serif', isCustomFont: false, approximated: true, missing: false, original: candidates[0] || rawFontFamily };
    }
    if (/inter/.test(joined)) {
      return { fontFamily: 'Inter', isCustomFont: false, approximated: false, missing: false, original: candidates[0] || rawFontFamily };
    }
    if (/arial/.test(joined)) {
      return { fontFamily: 'Arial', isCustomFont: false, approximated: false, missing: false, original: candidates[0] || rawFontFamily };
    }
    if (/helvetica/.test(joined)) {
      return { fontFamily: 'Helvetica', isCustomFont: false, approximated: false, missing: false, original: candidates[0] || rawFontFamily };
    }
    return {
      fontFamily: 'sans-serif',
      isCustomFont: false,
      approximated: true,
      missing: false,
      original: candidates[0] || rawFontFamily,
    };
  };

  // Match candidates cleanly with optional descriptor checking when stagedFonts are present
  for (let i = 0; i < candidates.length; i += 1) {
    const cand = candidates[i];
    const lowerCand = cand.toLowerCase();

    const stagedForFamily = stagedFonts.filter((sf) => sf?.family && sf.family.toLowerCase() === lowerCand);
    if (stagedForFamily.length > 0) {
      const exactMatch = stagedForFamily.find((sf) => doesFontDescriptorMatch({
        family: cand,
        weight: reqWeight,
        style: reqStyle,
      }, sf));
      if (exactMatch) {
        return {
          fontFamily: exactMatch.family,
          isCustomFont: true,
          approximated: false,
          missing: false,
          original: candidates[0] || cand,
          declaredFontFamily: rawFontFamily,
          resolvedFontFamily: resolvedHint || exactMatch.family,
        };
      }
      if (preserveMissingFamily && isSafeCustomFontFamily(cand)) {
        const fb = resolveLegacyFallback();
        return {
          fontFamily: cand,
          isCustomFont: true,
          approximated: true,
          missing: true,
          missingReason: 'weight_or_style_mismatch',
          original: cand,
          fallbackFontFamily: fb.fontFamily,
          declaredFontFamily: rawFontFamily,
          resolvedFontFamily: resolvedHint || fb.fontFamily,
        };
      }
    }

    const importedExact = importedLookup.get(lowerCand);
    if (importedExact) {
      return {
        fontFamily: importedExact,
        isCustomFont: true,
        approximated: false,
        missing: false,
        original: candidates[0] || cand,
        declaredFontFamily: rawFontFamily,
        resolvedFontFamily: resolvedHint || importedExact,
      };
    }

    const exact = lowerSupported.get(lowerCand);
    if (exact) {
      if (preserveMissingFamily && i > 0 && candidates[0] && isSafeCustomFontFamily(candidates[0]) && !lowerSupported.has(candidates[0].toLowerCase()) && !GENERIC_CSS_FONT_FAMILIES.has(candidates[0].toLowerCase())) {
        return {
          fontFamily: candidates[0],
          isCustomFont: true,
          approximated: true,
          missing: true,
          missingReason: 'font_unavailable',
          original: candidates[0],
          fallbackFontFamily: exact,
          declaredFontFamily: rawFontFamily,
          resolvedFontFamily: resolvedHint || exact,
        };
      }
      return {
        fontFamily: exact,
        isCustomFont: false,
        approximated: i > 0,
        missing: false,
        original: candidates[0] || cand,
        declaredFontFamily: rawFontFamily,
        resolvedFontFamily: resolvedHint || exact,
      };
    }
    if (GENERIC_CSS_FONT_FAMILIES.has(lowerCand)) {
      if (preserveMissingFamily && i > 0 && candidates[0] && isSafeCustomFontFamily(candidates[0]) && !lowerSupported.has(candidates[0].toLowerCase()) && !GENERIC_CSS_FONT_FAMILIES.has(candidates[0].toLowerCase())) {
        return {
          fontFamily: candidates[0],
          isCustomFont: true,
          approximated: true,
          missing: true,
          missingReason: 'font_unavailable',
          original: candidates[0],
          fallbackFontFamily: lowerCand,
          declaredFontFamily: rawFontFamily,
          resolvedFontFamily: resolvedHint || lowerCand,
        };
      }
      return {
        fontFamily: lowerCand,
        isCustomFont: false,
        approximated: i > 0,
        missing: false,
        original: candidates[0] || cand,
        declaredFontFamily: rawFontFamily,
        resolvedFontFamily: resolvedHint || lowerCand,
      };
    }
  }

  const fb = resolveLegacyFallback();
  const primary = candidates[0] || '';
  if (preserveMissingFamily && primary && isSafeCustomFontFamily(primary) && !lowerSupported.has(primary.toLowerCase()) && !GENERIC_CSS_FONT_FAMILIES.has(primary.toLowerCase())) {
    return {
      fontFamily: primary,
      isCustomFont: true,
      approximated: true,
      missing: true,
      missingReason: 'font_unavailable',
      original: primary,
      fallbackFontFamily: fb.fontFamily,
      declaredFontFamily: rawFontFamily,
      resolvedFontFamily: resolvedHint || fb.fontFamily,
    };
  }

  return {
    ...fb,
    missing: false,
    declaredFontFamily: rawFontFamily,
    resolvedFontFamily: resolvedHint || fb.fontFamily,
  };
}

/**
 * Parse a computed CSS grid-template-columns / grid-template-rows value into track metadata.
 */
export function parseCssGridTracks(rawTemplate) {
  if (typeof rawTemplate !== 'string') return { count: 0, tracks: [] };
  const s = rawTemplate.trim();
  if (!s || s === 'none' || s === 'auto') return { count: 0, tracks: [] };
  const tracks = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (/\s/.test(ch) && depth === 0) {
      if (current) tracks.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current) tracks.push(current);
  return { count: tracks.length, tracks: tracks.slice(0, 24) };
}

export function normalizeCssFontWeight(rawWeight) {
  const n = Number(rawWeight);
  const target = Number.isFinite(n)
    ? n
    : (String(rawWeight).toLowerCase() === 'bold' ? 700 : 400);
  let best = 400;
  let bestDist = Infinity;
  for (const w of FONT_WEIGHTS) {
    const d = Math.abs(w - target);
    if (d < bestDist) {
      bestDist = d;
      best = w;
    }
  }
  return best;
}

export function parseCssUniformBorderRadius(style, width, height) {
  const tl = parsePx(style?.borderTopLeftRadius, 0);
  const tr = parsePx(style?.borderTopRightRadius, 0);
  const br = parsePx(style?.borderBottomRightRadius, 0);
  const bl = parsePx(style?.borderBottomLeftRadius, 0);
  const maxAllowed = Math.max(0, Math.min(width, height) / 2);
  const avg = (tl + tr + br + bl) / 4;
  const isUniform = Math.max(tl, tr, br, bl) - Math.min(tl, tr, br, bl) <= 1;
  return {
    cornerRadius: Math.round(clamp(avg, 0, maxAllowed) * 100) / 100,
    cornerRadii: {
      tl: Math.round(clamp(tl, 0, maxAllowed) * 100) / 100,
      tr: Math.round(clamp(tr, 0, maxAllowed) * 100) / 100,
      br: Math.round(clamp(br, 0, maxAllowed) * 100) / 100,
      bl: Math.round(clamp(bl, 0, maxAllowed) * 100) / 100,
    },
    isCircleCandidate: avg > 0 && Math.abs(width - height) <= 1 && Math.min(tl, tr, br, bl) >= maxAllowed - 0.5,
    approximatedNonUniform: !isUniform && avg > 0,
  };
}

/**
 * Extract all active border sides (`top`, `right`, `bottom`, `left`) so single-side borders
 * (e.g., header `border-bottom`) are rendered on their actual edge rather than all 4 sides.
 */
export function extractBorderSides(style) {
  const raw = [
    { side: 'top', width: parsePx(style?.borderTopWidth, 0), style: style?.borderTopStyle, color: style?.borderTopColor },
    { side: 'right', width: parsePx(style?.borderRightWidth, 0), style: style?.borderRightStyle, color: style?.borderRightColor },
    { side: 'bottom', width: parsePx(style?.borderBottomWidth, 0), style: style?.borderBottomStyle, color: style?.borderBottomColor },
    { side: 'left', width: parsePx(style?.borderLeftWidth, 0), style: style?.borderLeftStyle, color: style?.borderLeftColor },
  ];
  const active = [];
  for (const s of raw) {
    if (s.width <= 0 || !s.style || s.style === 'none' || s.style === 'hidden') continue;
    const parsed = parseCssColor(s.color);
    if (!parsed || parsed.isTransparent) continue;
    active.push({
      side: s.side,
      width: Math.max(0.5, Math.min(64, Math.round(s.width * 100) / 100)),
      color: parsed.color,
      opacity: parsed.opacity,
      borderStyle: String(s.style).toLowerCase(),
      dashPattern: parseCssBorderStyleDashPattern(s.style, s.width),
    });
  }
  const isUniformAllSides = active.length === 4 && active.every((s) => (
    Math.abs(s.width - active[0].width) <= 0.25
    && s.color === active[0].color
    && Math.abs(s.opacity - active[0].opacity) <= 0.01
    && s.borderStyle === active[0].borderStyle
  ));
  return {
    sides: active,
    isUniformAllSides,
    isSingleHorizontalLine: active.length === 1 && (active[0].side === 'top' || active[0].side === 'bottom'),
    isSingleVerticalLine: active.length === 1 && (active[0].side === 'left' || active[0].side === 'right'),
  };
}

export function extractPrimaryBorder(style) {
  const { sides, isUniformAllSides, isSingleHorizontalLine, isSingleVerticalLine } = extractBorderSides(style);
  if (sides.length === 0) return null;
  const first = sides[0];
  return {
    isSingleHorizontalLine,
    isSingleVerticalLine,
    isUniformAllSides,
    sideCount: sides.length,
    sides,
    width: first.width,
    color: first.color,
    opacity: first.opacity,
    borderStyle: first.borderStyle,
    ...(first.dashPattern ? { dashPattern: first.dashPattern } : {}),
  };
}
