import { SANDBOX_ART_LIBRARY_SOURCE } from './artLibrarySource';
export {
  ART_CATALOG_ENTRIES,
  ART_CATALOG_IDS,
  findBestCatalogMatchForSubject,
  formatArtCatalogPromptSummary,
  getCatalogArtEntry,
  isCatalogArtId,
  resolveCatalogArtId,
  type ArtCatalogEntry,
  type ArtCategory,
} from './artCatalogMeta';

/**
 * Pure deterministic ES2020 helper source injected into both:
 * 1) the opaque-origin sandboxed iframe runtime, and
 * 2) the headless validation evaluator.
 *
 * Keeping one shared JS string avoids TypeScript/SWC helper artifacts (__name, etc.)
 * and guarantees identical deterministic math, text wrapping, color, and drawing helpers.
 */
export const SANDBOX_RUNTIME_API_SOURCE = String.raw`
function createVideoRuntimeApi() {
  function clamp(v, min, max) {
    if (!Number.isFinite(v)) return min;
    return v < min ? min : v > max ? max : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function invLerp(a, b, v) {
    if (Math.abs(b - a) < 1e-6) return 0;
    return clamp((v - a) / (b - a), 0, 1);
  }

  function remap(v, inMin, inMax, outMin, outMax) {
    return lerp(outMin, outMax, invLerp(inMin, inMax, v));
  }

  function smoothstep(edge0, edge1, x) {
    var t = invLerp(edge0, edge1, x);
    return t * t * (3 - 2 * t);
  }

  function easeIn(t) {
    var x = clamp(t, 0, 1);
    return x * x * x;
  }

  function easeOut(t) {
    var x = clamp(t, 0, 1);
    return 1 - Math.pow(1 - x, 3);
  }

  function easeInOut(t) {
    var x = clamp(t, 0, 1);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  function easeOutCubic(t) {
    return easeOut(t);
  }

  function easeInOutCubic(t) {
    return easeInOut(t);
  }

  function easeOutQuart(t) {
    var x = clamp(t, 0, 1);
    return 1 - Math.pow(1 - x, 4);
  }

  function easeOutExpo(t) {
    var x = clamp(t, 0, 1);
    return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
  }

  function easeOutBack(t) {
    var x = clamp(t, 0, 1);
    var c1 = 1.70158;
    var c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }

  function easeOutElastic(t) {
    var x = clamp(t, 0, 1);
    if (x === 0 || x === 1) return x;
    var c4 = (2 * Math.PI) / 3;
    return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
  }

  function spring(t, damping, stiffness) {
    var x = clamp(t, 0, 1);
    if (x === 0 || x === 1) return x;
    var d = typeof damping === 'number' ? clamp(damping, 0.15, 2) : 0.65;
    var k = typeof stiffness === 'number' ? clamp(stiffness, 2, 30) : 10;
    return clamp(1 - Math.exp(-d * 6 * x) * Math.cos(k * x), 0, 1.18);
  }

  function hashSeed(input) {
    if (typeof input === 'number' && Number.isFinite(input)) {
      return (Math.floor(input * 2654435761) >>> 0);
    }
    var s = String(input || 'jexra');
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function rand(seed) {
    var a = (hashSeed(seed) + 0x6d2b79f5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function createRng(seed) {
    var a = hashSeed(seed);
    return function nextRand() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function noise1D(x) {
    var i = Math.floor(x);
    var f = x - i;
    var u = f * f * (3 - 2 * f);
    return lerp(rand(i), rand(i + 1), u);
  }

  function noise2D(x, y) {
    var ix = Math.floor(x);
    var iy = Math.floor(y);
    var fx = x - ix;
    var fy = y - iy;
    var ux = fx * fx * (3 - 2 * fx);
    var uy = fy * fy * (3 - 2 * fy);
    var a = rand(ix * 374761393 + iy * 668265263);
    var b = rand((ix + 1) * 374761393 + iy * 668265263);
    var c = rand(ix * 374761393 + (iy + 1) * 668265263);
    var d = rand((ix + 1) * 374761393 + (iy + 1) * 668265263);
    return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
  }

  function parseRgb(color) {
    if (typeof color !== 'string') return { r: 245, g: 196, b: 81 };
    var trimmed = color.trim();
    if (trimmed.charAt(0) === '#') {
      var hex = trimmed.slice(1);
      if (hex.length === 3) {
        return {
          r: parseInt(hex.charAt(0) + hex.charAt(0), 16) || 0,
          g: parseInt(hex.charAt(1) + hex.charAt(1), 16) || 0,
          b: parseInt(hex.charAt(2) + hex.charAt(2), 16) || 0
        };
      }
      if (hex.length >= 6) {
        return {
          r: parseInt(hex.slice(0, 2), 16) || 0,
          g: parseInt(hex.slice(2, 4), 16) || 0,
          b: parseInt(hex.slice(4, 6), 16) || 0
        };
      }
    }
    var m = trimmed.match(/^rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (m) {
      return { r: Number(m[1]) || 0, g: Number(m[2]) || 0, b: Number(m[3]) || 0 };
    }
    return { r: 245, g: 196, b: 81 };
  }

  function rgba(color, alpha) {
    var c = parseRgb(color);
    return 'rgba(' + c.r + ', ' + c.g + ', ' + c.b + ', ' + clamp(alpha, 0, 1) + ')';
  }

  function mixColor(colorA, colorB, t) {
    var a = parseRgb(colorA);
    var b = parseRgb(colorB);
    var u = clamp(t, 0, 1);
    var r = Math.round(lerp(a.r, b.r, u));
    var g = Math.round(lerp(a.g, b.g, u));
    var bl = Math.round(lerp(a.b, b.b, u));
    return 'rgb(' + r + ', ' + g + ', ' + bl + ')';
  }

  function roundRect(ctx, x, y, w, h, r) {
    var rad = Math.min(Math.max(0, r || 0), Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, rad);
    } else {
      ctx.moveTo(x + rad, y);
      ctx.lineTo(x + w - rad, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
      ctx.lineTo(x + w, y + h - rad);
      ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
      ctx.lineTo(x + rad, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.closePath();
    }
  }

  function hasComplexScript(text) {
    return /[\u0600-\u06FF\u0900-\u09FF\u0D80-\u0DFF\u0E00-\u0E7F]/.test(String(text || ''));
  }

  function fontStack(primary) {
    var clean = typeof primary === 'string' ? primary.trim() : '';
    var list = [];
    if (clean && clean !== 'Inter') list.push("'" + clean + "'");
    if (clean === 'Atma') list.push("'Noto Sans Bengali'", "'Hind Siliguri'");
    list.push("'Inter'", "'Noto Sans Bengali'", "'Hind Siliguri'", "'Noto Sans Devanagari'", "'Noto Naskh Arabic'", "'Apple Color Emoji'", "'Segoe UI Emoji'", 'sans-serif');
    return Array.from(new Set(list)).join(', ');
  }

  function segmentGraphemes(text, language) {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      try {
        var seg = new Intl.Segmenter(language || 'en', { granularity: 'grapheme' });
        var out = [];
        for (var part of seg.segment(text)) {
          out.push(part.segment);
        }
        return out;
      } catch (_e) {}
    }
    return Array.from(text);
  }

  function measureGlyphExtentWidth(ctx, text) {
    var s = String(text == null ? '' : text);
    if (!s) return 0;
    var m = ctx.measureText(s);
    var adv = m && typeof m.width === 'number' ? m.width : 0;
    var bboxW = 0;
    if (m && typeof m.actualBoundingBoxLeft === 'number' && typeof m.actualBoundingBoxRight === 'number') {
      bboxW = Math.max(0, m.actualBoundingBoxLeft) + Math.max(0, m.actualBoundingBoxRight);
    }
    return Math.max(adv, bboxW);
  }

  function hasTokenOverflow(ctx, text, maxWidth) {
    var tokens = String(text || '').split(/\s+/);
    for (var i = 0; i < tokens.length; i++) {
      if (tokens[i] && measureGlyphExtentWidth(ctx, tokens[i]) > maxWidth) {
        return true;
      }
    }
    return false;
  }

  function wrapText(ctx, text, maxWidth, language) {
    var raw = String(text == null ? '' : text);
    var paras = raw.split(/\r?\n/);
    var lines = [];
    var rawMax = Math.max(24, maxWidth || 200);
    var safeMaxW = rawMax > 60 ? Math.max(24, Math.min(rawMax - 2, rawMax * 0.985)) : rawMax;

    for (var p = 0; p < paras.length; p++) {
      var para = paras[p];
      if (!para.trim()) {
        lines.push('');
        continue;
      }
      var tokens = para.split(/(\s+)/);
      var currentLine = '';

      for (var i = 0; i < tokens.length; i++) {
        var tok = tokens[i];
        var cand = currentLine + tok;
        if (measureGlyphExtentWidth(ctx, cand.trimEnd()) <= safeMaxW) {
          currentLine = cand;
        } else if (currentLine.trim()) {
          lines.push(currentLine.trimEnd());
          var trimmed = tok.trimStart();
          if (measureGlyphExtentWidth(ctx, trimmed) <= safeMaxW) {
            currentLine = trimmed;
          } else {
            var gs = segmentGraphemes(trimmed, language);
            var chunk = '';
            for (var g = 0; g < gs.length; g++) {
              if (measureGlyphExtentWidth(ctx, chunk + gs[g]) > safeMaxW && chunk.length > 0) {
                lines.push(chunk);
                chunk = gs[g];
              } else {
                chunk += gs[g];
              }
            }
            currentLine = chunk;
          }
        } else {
          var gs2 = segmentGraphemes(tok.trim(), language);
          var chunk2 = '';
          for (var g2 = 0; g2 < gs2.length; g2++) {
            if (measureGlyphExtentWidth(ctx, chunk2 + gs2[g2]) > safeMaxW && chunk2.length > 0) {
              lines.push(chunk2);
              chunk2 = gs2[g2];
            } else {
              chunk2 += gs2[g2];
            }
          }
          currentLine = chunk2;
        }
      }
      if (currentLine.trim()) {
        lines.push(currentLine.trimEnd());
      }
    }
    return lines.length > 0 ? lines : [''];
  }

  function truncateLineGraphemeSafe(ctx, line, maxWidth, language) {
    var gs = segmentGraphemes(String(line || '').trimEnd(), language);
    if (gs.length <= 1) return line;
    var ellipsis = '…';
    while (gs.length > 1) {
      gs.pop();
      var candidate = gs.join('').trimEnd() + ellipsis;
      if (measureGlyphExtentWidth(ctx, candidate) <= maxWidth) {
        return candidate;
      }
    }
    return gs.join('') + ellipsis;
  }

  function fitLinesAndFontSize(ctx, str, maxWidth, maxHeight, o) {
    var hasIndic = hasComplexScript(str) || o.language === 'bn' || o.language === 'hi' || o.language === 'ar';
    var baseFontSize = Math.max(12, Math.round(typeof o.fontSize === 'number' ? o.fontSize : 42));
    var fontSize = baseFontSize;
    var minFontSize = Math.max(10, Math.round(typeof o.minFontSize === 'number' ? o.minFontSize : Math.max(12, baseFontSize * 0.42)));
    var fontWeight = o.fontWeight != null ? String(o.fontWeight) : '700';
    var italic = o.italic ? 'italic ' : '';
    var family = fontStack(o.fontFamily);
    var defaultLh = hasIndic ? 1.34 : 1.26;
    var lhMult = typeof o.lineHeight === 'number' ? clamp(o.lineHeight, hasIndic ? 1.26 : 1.0, 2.2) : defaultLh;
    var lang = o.language || 'en';
    var maxLines = typeof o.maxLines === 'number' && o.maxLines > 0 ? Math.floor(o.maxLines) : 0;

    var lines = [];
    var lineHeight = fontSize * lhMult;
    var maxLineW = 0;

    ctx.textAlign = 'left';
    for (var step = 0; step < 28; step++) {
      ctx.font = italic + fontWeight + ' ' + fontSize + 'px ' + family;
      var tokenOverflow = hasTokenOverflow(ctx, str, maxWidth);
      lines = wrapText(ctx, str, maxWidth, lang);
      lineHeight = fontSize * lhMult;
      maxLineW = 0;
      for (var li = 0; li < lines.length; li++) {
        var lw = measureGlyphExtentWidth(ctx, lines[li]);
        if (lw > maxLineW) maxLineW = lw;
      }
      var totalH = lines.length * lineHeight;
      var okLines = !maxLines || lines.length <= maxLines;
      if ((!tokenOverflow && maxLineW <= maxWidth + 0.5 && totalH <= maxHeight && okLines) || fontSize <= minFontSize) {
        break;
      }
      var nextSize = Math.floor(fontSize * 0.88);
      fontSize = Math.max(minFontSize, nextSize < fontSize ? nextSize : fontSize - 1);
    }

    ctx.font = italic + fontWeight + ' ' + fontSize + 'px ' + family;
    if (maxLines && lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = truncateLineGraphemeSafe(ctx, lines[maxLines - 1], maxWidth, lang);
    }

    maxLineW = 0;
    var maxLeftExtent = 0;
    var maxRightExtent = 0;
    for (var k = 0; k < lines.length; k++) {
      var m = ctx.measureText(lines[k]);
      var lw2 = measureGlyphExtentWidth(ctx, lines[k]);
      if (lw2 > maxLineW) maxLineW = lw2;
      var abl = m && typeof m.actualBoundingBoxLeft === 'number' ? Math.max(0, m.actualBoundingBoxLeft) : 0;
      var abr = m && typeof m.actualBoundingBoxRight === 'number' ? Math.max(0, m.actualBoundingBoxRight) : lw2;
      if (abl > maxLeftExtent) maxLeftExtent = abl;
      if (abr > maxRightExtent) maxRightExtent = abr;
    }

    return {
      fontSize: fontSize,
      lines: lines,
      lineHeight: lineHeight,
      totalHeight: lines.length * lineHeight,
      maxLineW: maxLineW,
      maxLeftExtent: maxLeftExtent,
      maxRightExtent: maxRightExtent,
      family: family,
      fontSpec: italic + fontWeight + ' ' + fontSize + 'px ' + family,
      hasIndic: hasIndic
    };
  }

  function getCanvasBoundsInfo(ctx) {
    var cw = ctx && ctx.canvas && typeof ctx.canvas.width === 'number' ? ctx.canvas.width : 0;
    var ch = ctx && ctx.canvas && typeof ctx.canvas.height === 'number' ? ctx.canvas.height : 0;
    var tr = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    if (ctx && typeof ctx.getTransform === 'function') {
      try {
        var m = ctx.getTransform();
        if (m && Number.isFinite(m.a) && Number.isFinite(m.e)) {
          tr = m;
        }
      } catch (_e) {}
    }
    var axisAligned = Math.abs(tr.b) < 0.01 && Math.abs(tr.c) < 0.01 && tr.a > 0.1 && tr.d > 0.1;
    return { cw: cw, ch: ch, tr: tr, axisAligned: axisAligned };
  }

  function getSafeRect(state, opts) {
    var o = opts || {};
    var w = Math.max(2, (state && state.width) || 720);
    var h = Math.max(2, (state && state.height) || 1280);
    var S = Math.min(w, h);
    var isPortrait = w < h;
    var isWide = w > h * 1.25;
    var fracX = typeof o.marginXRatio === 'number' ? clamp(o.marginXRatio, 0.03, 0.2) : (isPortrait ? 0.075 : isWide ? 0.065 : 0.075);
    var fracY = typeof o.marginYRatio === 'number' ? clamp(o.marginYRatio, 0.03, 0.2) : (isPortrait ? 0.08 : isWide ? 0.08 : 0.075);
    var mx = typeof o.marginX === 'number' ? Math.max(8, Math.round(o.marginX)) : Math.round(Math.max(w * fracX, S * 0.06));
    var my = typeof o.marginY === 'number' ? Math.max(8, Math.round(o.marginY)) : Math.round(Math.max(h * fracY, S * 0.06));
    var rw = Math.max(60, w - mx * 2);
    var rh = Math.max(60, h - my * 2);
    return {
      x: mx,
      y: my,
      w: rw,
      h: rh,
      right: mx + rw,
      bottom: my + rh,
      cx: mx + rw / 2,
      cy: my + rh / 2,
      width: w,
      height: h,
      S: S,
      pad: Math.max(16, Math.round(S * 0.04))
    };
  }

  function drawCard(ctx, rect, opts) {
    var r0 = rect || {};
    var o = opts || {};
    var x = typeof r0.x === 'number' ? r0.x : 0;
    var y = typeof r0.y === 'number' ? r0.y : 0;
    var w = Math.max(60, typeof r0.w === 'number' ? r0.w : (typeof r0.width === 'number' ? r0.width : 320));
    var h = Math.max(40, typeof r0.h === 'number' ? r0.h : (typeof r0.height === 'number' ? r0.height : 160));

    var bounds = getCanvasBoundsInfo(ctx);
    if (o.clampToCanvas !== false && bounds.cw > 0 && bounds.axisAligned) {
      var S = Math.min(bounds.cw, bounds.ch);
      var edgeX = Math.max(12, Math.round(S * 0.035));
      var edgeY = Math.max(12, Math.round(S * 0.035));
      var wx = bounds.tr.e + x * bounds.tr.a;
      var wy = bounds.tr.f + y * bounds.tr.d;
      var ww = w * bounds.tr.a;
      var wh = h * bounds.tr.d;
      if (wx >= -ww * 0.25 && wx <= bounds.cw + ww * 0.25) {
        if (ww > bounds.cw - edgeX * 2) {
          w = Math.max(60, (bounds.cw - edgeX * 2) / bounds.tr.a);
        }
        if (wx < edgeX) {
          x += (edgeX - wx) / bounds.tr.a;
        }
        var wx2 = bounds.tr.e + x * bounds.tr.a + w * bounds.tr.a;
        if (wx2 > bounds.cw - edgeX) {
          x -= (wx2 - (bounds.cw - edgeX)) / bounds.tr.a;
        }
      }
      if (wy >= -wh * 0.25 && wy <= bounds.ch + wh * 0.25) {
        if (wh > bounds.ch - edgeY * 2) {
          h = Math.max(40, (bounds.ch - edgeY * 2) / bounds.tr.d);
        }
        if (wy < edgeY) {
          y += (edgeY - wy) / bounds.tr.d;
        }
        var wy2 = bounds.tr.f + y * bounds.tr.d + h * bounds.tr.d;
        if (wy2 > bounds.ch - edgeY) {
          y -= (wy2 - (bounds.ch - edgeY)) / bounds.tr.d;
        }
      }
    }

    var minSide = Math.min(w, h);
    var padX = typeof o.padX === 'number'
      ? Math.max(8, o.padX)
      : typeof o.padding === 'number'
        ? Math.max(8, o.padding)
        : clamp(Math.round(minSide * 0.09), 20, 44);
    var padY = typeof o.padY === 'number'
      ? Math.max(8, o.padY)
      : typeof o.padding === 'number'
        ? Math.max(8, o.padding)
        : clamp(Math.round(minSide * 0.075), 16, 38);
    if (padX * 2 >= w - 32) padX = Math.max(8, Math.floor((w - 32) / 2));
    if (padY * 2 >= h - 24) padY = Math.max(8, Math.floor((h - 24) / 2));

    var radius = typeof o.radius === 'number' ? Math.max(0, o.radius) : Math.min(24, Math.round(minSide * 0.08));

    ctx.save();
    if (typeof o.alpha === 'number') {
      ctx.globalAlpha *= clamp(o.alpha, 0, 1);
    }
    if (o.shadowColor && o.shadowBlur) {
      ctx.shadowColor = o.shadowColor;
      ctx.shadowBlur = o.shadowBlur;
      ctx.shadowOffsetX = typeof o.shadowOffsetX === 'number' ? o.shadowOffsetX : 0;
      ctx.shadowOffsetY = typeof o.shadowOffsetY === 'number' ? o.shadowOffsetY : 8;
    }
    roundRect(ctx, x, y, w, h, radius);
    ctx.fillStyle = o.fill || 'rgba(15, 23, 42, 0.82)';
    ctx.fill();
    ctx.shadowBlur = 0;

    if (o.accentColor) {
      var barW = typeof o.accentWidth === 'number' ? clamp(o.accentWidth, 3, 14) : Math.max(4, Math.round(minSide * 0.02));
      ctx.save();
      roundRect(ctx, x, y, w, h, radius);
      ctx.clip();
      ctx.fillStyle = o.accentColor;
      if (o.accentSide === 'top') {
        ctx.fillRect(x, y, w, barW);
      } else {
        ctx.fillRect(x, y, barW, h);
      }
      ctx.restore();
    }

    if (o.stroke !== 'none' && o.lineWidth !== 0) {
      roundRect(ctx, x, y, w, h, radius);
      ctx.strokeStyle = o.stroke || 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = typeof o.lineWidth === 'number' ? o.lineWidth : 1.5;
      ctx.stroke();
    }
    ctx.restore();

    var extraLeft = o.accentColor && o.accentSide !== 'top' ? Math.max(6, Math.round(minSide * 0.025)) : 0;
    var extraTop = o.accentColor && o.accentSide === 'top' ? Math.max(6, Math.round(minSide * 0.025)) : 0;
    var ix = x + padX + extraLeft;
    var iy = y + padY + extraTop;
    var iw = Math.max(32, w - padX * 2 - extraLeft);
    var ih = Math.max(20, h - padY * 2 - extraTop);

    return {
      x: ix,
      y: iy,
      w: iw,
      h: ih,
      right: ix + iw,
      bottom: iy + ih,
      cx: ix + iw / 2,
      cy: iy + ih / 2,
      padX: padX,
      padY: padY,
      outerX: x,
      outerY: y,
      outerW: w,
      outerH: h
    };
  }

  function measureTextBox(ctx, text, opts) {
    var o = opts || {};
    var str = String(text == null ? '' : text).trim();
    if (!str) return { fontSize: o.fontSize || 24, lines: [], totalHeight: 0, maxLineW: 0, lineHeight: (o.fontSize || 24) * 1.26 };
    var maxW = Math.max(40, typeof o.w === 'number' ? o.w : typeof o.width === 'number' ? o.width : typeof o.maxWidth === 'number' ? o.maxWidth : 600);
    var maxH = Math.max(24, typeof o.h === 'number' ? o.h : typeof o.height === 'number' ? o.height : typeof o.maxHeight === 'number' ? o.maxHeight : 400);
    ctx.save();
    var fit = fitLinesAndFontSize(ctx, str, maxW, maxH, o);
    ctx.restore();
    return {
      fontSize: fit.fontSize,
      lines: fit.lines,
      totalHeight: fit.totalHeight,
      maxLineW: fit.maxLineW,
      lineHeight: fit.lineHeight
    };
  }

  function drawTextInRect(ctx, text, rect, opts) {
    var o = opts || {};
    var r0 = rect || {};
    var str = String(text == null ? '' : text).trim();
    if (!str) return { fontSize: o.fontSize || 24, lines: [], totalHeight: 0 };

    var rx = typeof r0.x === 'number' ? r0.x : (typeof o.x === 'number' ? o.x : 0);
    var ry = typeof r0.y === 'number' ? r0.y : (typeof o.y === 'number' ? o.y : 0);
    var rw = Math.max(40, typeof r0.w === 'number' ? r0.w : (typeof r0.width === 'number' ? r0.width : (typeof r0.maxWidth === 'number' ? r0.maxWidth : 600)));
    var rh = Math.max(24, typeof r0.h === 'number' ? r0.h : (typeof r0.height === 'number' ? r0.height : (typeof r0.maxHeight === 'number' ? r0.maxHeight : 400)));

    var padX = typeof o.padX === 'number' ? Math.max(0, o.padX) : (typeof o.padding === 'number' ? Math.max(0, o.padding) : 0);
    var padY = typeof o.padY === 'number' ? Math.max(0, o.padY) : (typeof o.padding === 'number' ? Math.max(0, o.padding) : 0);
    if (padX * 2 >= rw - 32) padX = Math.max(0, Math.floor((rw - 32) / 2));
    if (padY * 2 >= rh - 20) padY = Math.max(0, Math.floor((rh - 20) / 2));

    var bx = rx + padX;
    var by = ry + padY;
    var bw = Math.max(32, rw - padX * 2);
    var bh = Math.max(20, rh - padY * 2);

    var bounds = getCanvasBoundsInfo(ctx);
    if (o.clampToCanvas !== false && bounds.cw > 0 && bounds.axisAligned) {
      var S = Math.min(bounds.cw, bounds.ch);
      var edgeX = typeof o.safeMargin === 'number' ? Math.max(4, o.safeMargin) : Math.max(12, Math.round(S * 0.03));
      var edgeY = typeof o.safeMarginY === 'number' ? Math.max(4, o.safeMarginY) : Math.max(10, Math.round(S * 0.025));
      var wx0 = bounds.tr.e + bx * bounds.tr.a;
      var wy0 = bounds.tr.f + by * bounds.tr.d;
      if (wx0 >= -bw * 0.15 && wx0 <= bounds.cw + bw * 0.15) {
        if (wx0 < edgeX) {
          var shiftL = (edgeX - wx0) / bounds.tr.a;
          bx += shiftL;
          bw = Math.max(32, bw - shiftL);
        }
        var wx1 = bounds.tr.e + (bx + bw) * bounds.tr.a;
        if (wx1 > bounds.cw - edgeX) {
          bw = Math.max(32, bw - (wx1 - (bounds.cw - edgeX)) / bounds.tr.a);
        }
      }
      if (wy0 >= -bh * 0.15 && wy0 <= bounds.ch + bh * 0.15) {
        if (wy0 < edgeY) {
          var shiftT = (edgeY - wy0) / bounds.tr.d;
          by += shiftT;
          bh = Math.max(20, bh - shiftT);
        }
        var wy1 = bounds.tr.f + (by + bh) * bounds.tr.d;
        if (wy1 > bounds.ch - edgeY) {
          bh = Math.max(20, bh - (wy1 - (bounds.ch - edgeY)) / bounds.tr.d);
        }
      }
    }

    var align = o.align === 'left' || o.align === 'right' ? o.align : 'center';
    var valign = o.valign === 'top' || o.valign === 'bottom' ? o.valign : 'middle';

    ctx.save();
    var fit = fitLinesAndFontSize(ctx, str, bw, bh, o);
    var totalHeight = fit.totalHeight;
    var startY = valign === 'top'
      ? by
      : valign === 'bottom'
        ? Math.max(by, by + bh - totalHeight)
        : Math.max(by, by + (bh - totalHeight) / 2);

    var drawX = align === 'left' ? bx : align === 'right' ? bx + bw : bx + bw / 2;

    if (typeof o.alpha === 'number') {
      ctx.globalAlpha *= clamp(o.alpha, 0, 1);
    }
    ctx.font = fit.fontSpec;
    ctx.fillStyle = o.color || '#F8FAFC';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if (o.shadowColor && o.shadowBlur) {
      ctx.shadowColor = o.shadowColor;
      ctx.shadowBlur = o.shadowBlur;
    }
    for (var k = 0; k < fit.lines.length; k++) {
      var ly = startY + (k + 0.5) * fit.lineHeight;
      ctx.fillText(fit.lines[k], drawX, ly);
    }
    ctx.restore();

    return {
      fontSize: fit.fontSize,
      lines: fit.lines,
      totalHeight: totalHeight,
      x: bx,
      y: startY,
      width: bw
    };
  }

  function drawTextBox(ctx, text, opts) {
    var o = opts || {};
    if (o.box && typeof o.box === 'object') {
      return drawTextInRect(ctx, text, o.box, o);
    }
    if (o.boxMode === true || (typeof o.w === 'number' && typeof o.h === 'number')) {
      return drawTextInRect(ctx, text, {
        x: typeof o.x === 'number' ? o.x : 0,
        y: typeof o.y === 'number' ? o.y : 0,
        w: typeof o.w === 'number' ? o.w : (typeof o.maxWidth === 'number' ? o.maxWidth : 600),
        h: typeof o.h === 'number' ? o.h : (typeof o.maxHeight === 'number' ? o.maxHeight : 400)
      }, o);
    }

    var str = String(text == null ? '' : text).trim();
    if (!str) return { fontSize: o.fontSize || 24, lines: [], totalHeight: 0 };

    var x = typeof o.x === 'number' ? o.x : 0;
    var y = typeof o.y === 'number' ? o.y : 0;
    var maxWidth = Math.max(40, typeof o.maxWidth === 'number' ? o.maxWidth : 600);
    var maxHeight = Math.max(24, typeof o.maxHeight === 'number' ? o.maxHeight : 400);
    var align = o.align === 'left' || o.align === 'right' ? o.align : 'center';
    var valign = o.valign === 'top' || o.valign === 'bottom' ? o.valign : 'middle';

    var pad = typeof o.padding === 'number' ? Math.max(0, o.padding) : 0;
    if (pad > 0 && maxWidth > pad * 2 + 40) {
      maxWidth -= pad * 2;
      if (align === 'left') x += pad;
      else if (align === 'right') x -= pad;
    }

    var bounds = getCanvasBoundsInfo(ctx);
    var safePadX = bounds.cw > 0 ? Math.min(18, Math.round(bounds.cw * 0.022)) : 0;
    var safePadY = bounds.ch > 0 ? Math.min(18, Math.round(bounds.ch * 0.02)) : 0;

    // Auto-detect box-left origin passed into legacy drawTextBox with center/right alignment
    // (e.g. { x: w * 0.08, maxWidth: w * 0.84, align: 'center' } or card { x: cardX + pad, maxWidth: cardW - pad*2 })
    var anchorX = x;
    if (bounds.axisAligned) {
      var sx = bounds.tr.a;
      var wx = bounds.tr.e + x * sx;
      if (align === 'center') {
        var leftIfCentered = wx - (maxWidth * sx) / 2;
        var boxFitsCanvas = bounds.cw <= 0 || (bounds.tr.e + (x + maxWidth) * sx <= bounds.cw + 2);
        if (x >= 0 && leftIfCentered < safePadX && boxFitsCanvas) {
          anchorX = x + maxWidth / 2;
        }
      } else if (align === 'right') {
        var leftIfRight = wx - maxWidth * sx;
        var boxFitsCanvasR = bounds.cw <= 0 || (bounds.tr.e + (x + maxWidth) * sx <= bounds.cw + 2);
        if (x >= 0 && leftIfRight < safePadX && boxFitsCanvasR) {
          anchorX = x + maxWidth;
        }
      }
    }

    // Clamp maxWidth if a resting box's effective span exceeds canvas bounds
    if (bounds.cw > 0 && bounds.axisAligned && o.allowOverflow !== true) {
      var sxW = bounds.tr.a;
      var availW = (bounds.cw - safePadX * 2) / sxW;
      if (maxWidth > availW && availW >= 40) {
        maxWidth = availW;
      }
    }

    ctx.save();
    var fit = fitLinesAndFontSize(ctx, str, maxWidth, maxHeight, o);
    var totalHeight = fit.totalHeight;
    var startY = valign === 'top' ? y : valign === 'bottom' ? y - totalHeight : y - totalHeight / 2;

    // Final on-canvas edge safety clamp (preserves intentional off-screen slide-ins where origin starts off-canvas)
    if (bounds.cw > 0 && bounds.axisAligned && o.allowOverflow !== true) {
      var sx2 = bounds.tr.a;
      var sy2 = bounds.tr.d;
      var origWorldX = bounds.tr.e + x * sx2;
      var origWorldY = bounds.tr.f + y * sy2;

      if (origWorldX >= 0 && origWorldX <= bounds.cw) {
        var lineSpan = Math.max(fit.maxLineW, fit.maxRightExtent);
        var relLeft = align === 'left' ? -fit.maxLeftExtent : align === 'right' ? -lineSpan : -lineSpan / 2;
        var relRight = align === 'left' ? lineSpan : align === 'right' ? 0 : lineSpan / 2;
        var worldLeft = bounds.tr.e + (anchorX + relLeft) * sx2;
        var worldRight = bounds.tr.e + (anchorX + relRight) * sx2;

        if (worldLeft < safePadX) {
          anchorX += (safePadX - worldLeft) / sx2;
          worldRight = bounds.tr.e + (anchorX + relRight) * sx2;
        }
        if (worldRight > bounds.cw - safePadX) {
          var shiftBack = (worldRight - (bounds.cw - safePadX)) / sx2;
          var newWorldLeft = bounds.tr.e + (anchorX - shiftBack + relLeft) * sx2;
          if (newWorldLeft >= safePadX) {
            anchorX -= shiftBack;
          } else {
            anchorX -= (worldRight - (bounds.cw - safePadX)) / sx2;
            var reLeft = bounds.tr.e + (anchorX + relLeft) * sx2;
            if (reLeft < safePadX) {
              anchorX += (safePadX - reLeft) / sx2;
            }
          }
        }
      }

      if (origWorldY >= 0 && origWorldY <= bounds.ch && totalHeight * sy2 <= bounds.ch - safePadY * 2) {
        var worldTop = bounds.tr.f + startY * sy2;
        var worldBottom = bounds.tr.f + (startY + totalHeight) * sy2;
        if (worldTop < safePadY) {
          startY += (safePadY - worldTop) / sy2;
        } else if (worldBottom > bounds.ch - safePadY) {
          startY -= (worldBottom - (bounds.ch - safePadY)) / sy2;
        }
      }
    }

    if (typeof o.alpha === 'number') {
      ctx.globalAlpha *= clamp(o.alpha, 0, 1);
    }
    ctx.font = fit.fontSpec;
    ctx.fillStyle = o.color || '#F8FAFC';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if (o.shadowColor && o.shadowBlur) {
      ctx.shadowColor = o.shadowColor;
      ctx.shadowBlur = o.shadowBlur;
    }
    for (var k = 0; k < fit.lines.length; k++) {
      var ly = startY + (k + 0.5) * fit.lineHeight;
      ctx.fillText(fit.lines[k], anchorX, ly);
    }
    ctx.restore();

    return { fontSize: fit.fontSize, lines: fit.lines, totalHeight: totalHeight };
  }

  function drawCoverImage(ctx, img, x, y, w, h, radius) {
    if (!img || w <= 0 || h <= 0) return;
    var iw = img.naturalWidth || img.width || 1;
    var ih = img.naturalHeight || img.height || 1;
    var scale = Math.max(w / iw, h / ih);
    var sw = w / scale;
    var sh = h / scale;
    var sx = (iw - sw) / 2;
    var sy = (ih - sh) / 2;
    ctx.save();
    if (radius && radius > 0) {
      roundRect(ctx, x, y, w, h, radius);
      ctx.clip();
    }
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    ctx.restore();
  }

  function drawPolygon(ctx, cx, cy, radius, sides, rotationRad) {
    var count = Math.max(3, Math.floor(sides || 6));
    var rot = rotationRad || 0;
    ctx.beginPath();
    for (var i = 0; i < count; i++) {
      var a = rot + (i / count) * Math.PI * 2;
      var px = cx + Math.cos(a) * radius;
      var py = cy + Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function drawArrow(ctx, x1, y1, x2, y2, headSize) {
    var hs = typeof headSize === 'number' ? headSize : 12;
    var angle = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - hs * Math.cos(angle - Math.PI / 6), y2 - hs * Math.sin(angle - Math.PI / 6));
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - hs * Math.cos(angle + Math.PI / 6), y2 - hs * Math.sin(angle + Math.PI / 6));
  }

  function drawProgressRing(ctx, cx, cy, radius, thickness, progress, trackColor, fillColor) {
    var p = clamp(progress, 0, 1);
    var lw = Math.max(2, thickness || 8);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = lw;
    ctx.strokeStyle = trackColor || 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    if (p > 0.002) {
      ctx.strokeStyle = fillColor || '#F5C451';
      ctx.beginPath();
      ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawGridBackground(ctx, w, h, step, color, offsetX, offsetY) {
    var s = Math.max(16, step || 48);
    var ox = ((offsetX || 0) % s + s) % s;
    var oy = ((offsetY || 0) % s + s) % s;
    ctx.save();
    ctx.strokeStyle = color || 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var x = ox; x < w; x += s) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (var y = oy; y < h; y += s) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawGlowOrb(ctx, cx, cy, radius, color, alpha) {
    var r = Math.max(8, radius || 100);
    var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, rgba(color, typeof alpha === 'number' ? alpha : 0.35));
    g.addColorStop(0.55, rgba(color, (typeof alpha === 'number' ? alpha : 0.35) * 0.28));
    g.addColorStop(1, rgba(color, 0));
    ctx.save();
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function sceneTiming(t, start, end, transIn, transOut) {
    var dur = Math.max(0.1, end - start);
    var ti = typeof transIn === 'number' ? clamp(transIn, 0.05, dur * 0.5) : Math.min(0.45, dur * 0.25);
    var to = typeof transOut === 'number' ? clamp(transOut, 0.05, dur * 0.5) : Math.min(0.35, dur * 0.2);
    var localT = t - start;
    var active = t >= start - 0.001 && t <= end + 0.001;
    var progress = clamp(localT / dur, 0, 1);
    var enter = easeOut(clamp(localT / ti, 0, 1));
    var exit = easeIn(clamp((end - t) / to, 0, 1));
    var opacity = active ? clamp(Math.min(enter, exit), 0, 1) : 0;
    return {
      active: active,
      localT: clamp(localT, 0, dur),
      duration: dur,
      progress: progress,
      enter: enter,
      exit: exit,
      opacity: opacity
    };
  }

  function makeRectBox(x, y, w, h) {
    var rw = Math.max(20, Math.round(w));
    var rh = Math.max(20, Math.round(h));
    var rx = Math.round(x);
    var ry = Math.round(y);
    return {
      x: rx,
      y: ry,
      w: rw,
      h: rh,
      right: rx + rw,
      bottom: ry + rh,
      cx: Math.round(rx + rw / 2),
      cy: Math.round(ry + rh / 2),
      size: Math.min(rw, rh)
    };
  }

  var PORTRAIT_LAYOUT_NAMES = ['centered-hero', 'stacked-zones', 'split-vertical', 'data-stage', 'rule-of-thirds', 'poster'];
  var LANDSCAPE_LAYOUT_NAMES = ['split-left', 'centered-hero', 'split-right', 'data-stage', 'rule-of-thirds', 'poster'];

  function canonicalLayoutName(name, isPortrait) {
    var clean = String(name || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (clean === 'hero-center' || clean === 'default' || clean === 'center') return 'centered-hero';
    if (clean === 'top-bottom' || clean === 'stacked') return isPortrait ? 'stacked-zones' : 'centered-hero';
    if (clean === 'diagram-flow' || clean === 'stat-stage' || clean === 'chart-stage') return 'data-stage';
    if (clean === 'poster-quote' || clean === 'quote') return 'poster';
    if (clean === 'split-vertical' || clean === 'stacked-zones') {
      return isPortrait ? clean : (clean === 'split-vertical' ? 'split-left' : 'centered-hero');
    }
    if (clean === 'split-left' || clean === 'split-right') {
      return isPortrait ? 'split-vertical' : clean;
    }
    if (clean === 'centered-hero' || clean === 'data-stage' || clean === 'rule-of-thirds' || clean === 'poster') {
      return clean;
    }
    return isPortrait ? 'centered-hero' : 'split-left';
  }

  function computeLayoutRects(name, state, opts) {
    var o = opts || {};
    var safe = getSafeRect(state, o);
    var frameW = safe.width;
    var isPortrait = frameW < safe.height;
    var layoutName = canonicalLayoutName(name, isPortrait);
    var gap = Math.max(12, Math.round(safe.S * 0.024));
    var badgeH = clamp(Math.round(safe.h * 0.042), 28, 46);
    var smallGap = Math.max(8, Math.round(gap * 0.55));

    if (isPortrait) {
      // Target hero width strictly 40%-60% of frame width for strong portrait hierarchy
      var heroFrac =
        layoutName === 'data-stage' ? 0.56 :
        layoutName === 'split-vertical' ? 0.54 :
        layoutName === 'centered-hero' ? 0.52 :
        layoutName === 'stacked-zones' ? 0.50 :
        layoutName === 'rule-of-thirds' ? 0.48 : 0.44;
      var heroW = clamp(Math.round(frameW * heroFrac), Math.round(frameW * 0.41), Math.min(safe.w, Math.round(frameW * 0.59)));

      if (layoutName === 'stacked-zones') {
        var badge = makeRectBox(safe.x, safe.y, Math.round(safe.w * 0.48), badgeH);
        var tY = badge.bottom + smallGap;
        var title = makeRectBox(safe.x, tY, safe.w, Math.round(safe.h * 0.17));
        var hY = title.bottom + gap;
        var hH = Math.round(safe.h * 0.34);
        var hero = makeRectBox(Math.round(safe.cx - heroW / 2), hY, heroW, hH);
        var cY = hero.bottom + gap;
        var caption = makeRectBox(safe.x, cY, safe.w, Math.max(80, safe.bottom - cY));
        return {
          name: layoutName,
          isPortrait: true,
          align: 'left',
          safe: safe,
          badge: badge,
          title: title,
          hero: hero,
          caption: caption,
          stage: makeRectBox(safe.x, hY, safe.w, hH),
          accentBar: makeRectBox(safe.x, title.y, 6, title.h)
        };
      }

      if (layoutName === 'split-vertical') {
        var topH = Math.round(safe.h * 0.40);
        var hero2 = makeRectBox(Math.round(safe.cx - heroW / 2), safe.y, heroW, topH);
        var stage2 = makeRectBox(safe.x, safe.y, safe.w, topH);
        var badge2 = makeRectBox(safe.cx - Math.round(safe.w * 0.24), stage2.bottom + smallGap, Math.round(safe.w * 0.48), badgeH);
        var tY2 = badge2.bottom + smallGap;
        var title2 = makeRectBox(safe.x, tY2, safe.w, Math.round(safe.h * 0.17));
        var cY2 = title2.bottom + smallGap;
        var caption2 = makeRectBox(safe.x, cY2, safe.w, Math.max(80, safe.bottom - cY2));
        return {
          name: layoutName,
          isPortrait: true,
          align: 'center',
          safe: safe,
          badge: badge2,
          title: title2,
          hero: hero2,
          caption: caption2,
          stage: stage2,
          accentBar: makeRectBox(safe.cx - Math.round(safe.w * 0.22), stage2.bottom + 2, Math.round(safe.w * 0.44), 4)
        };
      }

      if (layoutName === 'data-stage') {
        var badge3 = makeRectBox(safe.x, safe.y, Math.round(safe.w * 0.46), badgeH);
        var title3 = makeRectBox(safe.x, badge3.bottom + smallGap, safe.w, Math.round(safe.h * 0.16));
        var hY3 = title3.bottom + gap;
        var hH3 = Math.round(safe.h * 0.37);
        var hero3 = makeRectBox(Math.round(safe.cx - heroW / 2), hY3, heroW, hH3);
        var cY3 = hero3.bottom + gap;
        var caption3 = makeRectBox(safe.x, cY3, safe.w, Math.max(80, safe.bottom - cY3));
        return {
          name: layoutName,
          isPortrait: true,
          align: 'left',
          safe: safe,
          badge: badge3,
          title: title3,
          hero: hero3,
          caption: caption3,
          stage: makeRectBox(safe.x, hY3, safe.w, hH3),
          accentBar: makeRectBox(safe.x, hY3, 5, hH3)
        };
      }

      if (layoutName === 'rule-of-thirds') {
        var title4 = makeRectBox(safe.x, safe.y, safe.w, Math.round(safe.h * 0.21));
        var hY4 = title4.bottom + gap;
        var hH4 = Math.round(safe.h * 0.36);
        var hero4X = clamp(Math.round(safe.right - heroW - safe.w * 0.04), safe.x, safe.right - heroW);
        var hero4 = makeRectBox(hero4X, hY4, heroW, hH4);
        var sideW = Math.max(120, hero4.x - safe.x - gap);
        var badge4 = makeRectBox(safe.x, hY4 + Math.round(hH4 * 0.15), Math.max(110, sideW), Math.round(hH4 * 0.55));
        var cY4 = hero4.bottom + gap;
        var caption4 = makeRectBox(safe.x, cY4, safe.w, Math.max(80, safe.bottom - cY4));
        return {
          name: layoutName,
          isPortrait: true,
          align: 'left',
          safe: safe,
          badge: badge4,
          title: title4,
          hero: hero4,
          caption: caption4,
          stage: makeRectBox(safe.x, hY4, safe.w, hH4),
          accentBar: makeRectBox(safe.x, title4.bottom + Math.round(smallGap * 0.6), Math.round(safe.w * 0.36), 4)
        };
      }

      if (layoutName === 'poster') {
        var badge5 = makeRectBox(safe.cx - Math.round(safe.w * 0.22), safe.y, Math.round(safe.w * 0.44), badgeH);
        var title5 = makeRectBox(safe.x, badge5.bottom + smallGap, safe.w, Math.round(safe.h * 0.29));
        var hY5 = title5.bottom + gap;
        var hH5 = Math.round(safe.h * 0.27);
        var hero5 = makeRectBox(Math.round(safe.cx - heroW / 2), hY5, heroW, hH5);
        var cY5 = hero5.bottom + gap;
        var caption5 = makeRectBox(safe.x, cY5, safe.w, Math.max(76, safe.bottom - cY5));
        return {
          name: layoutName,
          isPortrait: true,
          align: 'center',
          safe: safe,
          badge: badge5,
          title: title5,
          hero: hero5,
          caption: caption5,
          stage: makeRectBox(safe.x, hY5, safe.w, hH5),
          accentBar: makeRectBox(safe.cx - Math.round(safe.w * 0.16), title5.bottom + 4, Math.round(safe.w * 0.32), 5)
        };
      }

      // centered-hero (default portrait)
      var badge0 = makeRectBox(safe.cx - Math.round(safe.w * 0.22), safe.y, Math.round(safe.w * 0.44), badgeH);
      var title0 = makeRectBox(safe.x, badge0.bottom + smallGap, safe.w, Math.round(safe.h * 0.18));
      var hY0 = title0.bottom + gap;
      var hH0 = Math.round(safe.h * 0.37);
      var hero0 = makeRectBox(Math.round(safe.cx - heroW / 2), hY0, heroW, hH0);
      var cY0 = hero0.bottom + gap;
      var caption0 = makeRectBox(safe.x, cY0, safe.w, Math.max(84, safe.bottom - cY0));
      return {
        name: 'centered-hero',
        isPortrait: true,
        align: 'center',
        safe: safe,
        badge: badge0,
        title: title0,
        hero: hero0,
        caption: caption0,
        stage: makeRectBox(safe.x, hY0, safe.w, hH0),
        accentBar: makeRectBox(safe.cx - Math.round(safe.w * 0.18), title0.bottom + 4, Math.round(safe.w * 0.36), 4)
      };
    }

    // Landscape & 1:1 layouts
    if (layoutName === 'split-right') {
      var leftW = Math.round(safe.w * 0.50);
      var rightX = safe.x + leftW + gap;
      var rightW = Math.max(120, safe.right - rightX);
      var bR = makeRectBox(safe.x, safe.y, Math.round(leftW * 0.52), badgeH);
      var tR = makeRectBox(safe.x, bR.bottom + smallGap, leftW, Math.round(safe.h * 0.36));
      var cR = makeRectBox(safe.x, tR.bottom + gap, leftW, Math.max(80, safe.bottom - (tR.bottom + gap)));
      var hR = makeRectBox(rightX, safe.y, rightW, safe.h);
      return {
        name: layoutName,
        isPortrait: false,
        align: 'left',
        safe: safe,
        badge: bR,
        title: tR,
        hero: hR,
        caption: cR,
        stage: hR,
        accentBar: makeRectBox(safe.x, tR.bottom + 4, Math.round(leftW * 0.4), 4)
      };
    }

    if (layoutName === 'centered-hero') {
      var bC = makeRectBox(safe.cx - Math.round(safe.w * 0.18), safe.y, Math.round(safe.w * 0.36), badgeH);
      var tC = makeRectBox(safe.x, bC.bottom + smallGap, safe.w, Math.round(safe.h * 0.20));
      var hYC = tC.bottom + smallGap;
      var hHC = Math.round(safe.h * 0.39);
      var hWC = Math.round(safe.w * 0.42);
      var hC = makeRectBox(Math.round(safe.cx - hWC / 2), hYC, hWC, hHC);
      var cYC = hC.bottom + smallGap;
      return {
        name: layoutName,
        isPortrait: false,
        align: 'center',
        safe: safe,
        badge: bC,
        title: tC,
        hero: hC,
        caption: makeRectBox(safe.x, cYC, safe.w, Math.max(64, safe.bottom - cYC)),
        stage: makeRectBox(safe.x, hYC, safe.w, hHC),
        accentBar: makeRectBox(safe.cx - Math.round(safe.w * 0.15), tC.bottom + 2, Math.round(safe.w * 0.30), 4)
      };
    }

    if (layoutName === 'data-stage') {
      var badgeWD = Math.round(safe.w * 0.24);
      var tD = makeRectBox(safe.x, safe.y, safe.w - badgeWD - gap, Math.round(safe.h * 0.22));
      var bD = makeRectBox(safe.right - badgeWD, safe.y, badgeWD, badgeH);
      var rowY = tD.bottom + gap;
      var rowH = Math.max(100, safe.bottom - rowY);
      var heroWD = Math.round(safe.w * 0.54);
      var hD = makeRectBox(safe.x, rowY, heroWD, rowH);
      var capXD = hD.right + gap;
      var cD = makeRectBox(capXD, rowY, Math.max(120, safe.right - capXD), rowH);
      return {
        name: layoutName,
        isPortrait: false,
        align: 'left',
        safe: safe,
        badge: bD,
        title: tD,
        hero: hD,
        caption: cD,
        stage: hD,
        accentBar: makeRectBox(safe.x, tD.bottom + 2, Math.round(safe.w * 0.28), 4)
      };
    }

    if (layoutName === 'rule-of-thirds') {
      var colW = Math.round(safe.w * 0.38);
      var hT = makeRectBox(safe.x, safe.y + Math.round(safe.h * 0.04), colW, Math.round(safe.h * 0.88));
      var rightTX = hT.right + gap;
      var rightTW = Math.max(140, safe.right - rightTX);
      var bT = makeRectBox(rightTX, safe.y, Math.round(rightTW * 0.45), badgeH);
      var tT = makeRectBox(rightTX, bT.bottom + smallGap, rightTW, Math.round(safe.h * 0.34));
      var cYT = tT.bottom + gap;
      return {
        name: layoutName,
        isPortrait: false,
        align: 'left',
        safe: safe,
        badge: bT,
        title: tT,
        hero: hT,
        caption: makeRectBox(rightTX, cYT, rightTW, Math.max(76, safe.bottom - cYT)),
        stage: hT,
        accentBar: makeRectBox(rightTX, tT.bottom + 4, Math.round(rightTW * 0.35), 4)
      };
    }

    if (layoutName === 'poster') {
      var pLeftW = Math.round(safe.w * 0.58);
      var bP = makeRectBox(safe.x, safe.y, Math.round(pLeftW * 0.42), badgeH);
      var tP = makeRectBox(safe.x, bP.bottom + smallGap, pLeftW, Math.round(safe.h * 0.42));
      var cYP = tP.bottom + gap;
      var cP = makeRectBox(safe.x, cYP, pLeftW, Math.max(72, safe.bottom - cYP));
      var hXP = tP.right + gap;
      var hP = makeRectBox(hXP, safe.y + Math.round(safe.h * 0.04), Math.max(120, safe.right - hXP), Math.round(safe.h * 0.88));
      return {
        name: layoutName,
        isPortrait: false,
        align: 'left',
        safe: safe,
        badge: bP,
        title: tP,
        hero: hP,
        caption: cP,
        stage: hP,
        accentBar: makeRectBox(safe.x, tP.bottom + 4, Math.round(pLeftW * 0.32), 5)
      };
    }

    // split-left (default landscape)
    var sLeftW = Math.round(safe.w * 0.44);
    var hSL = makeRectBox(safe.x, safe.y, sLeftW, safe.h);
    var rXSL = hSL.right + gap;
    var rWSL = Math.max(140, safe.right - rXSL);
    var bSL = makeRectBox(rXSL, safe.y, Math.round(rWSL * 0.45), badgeH);
    var tSL = makeRectBox(rXSL, bSL.bottom + smallGap, rWSL, Math.round(safe.h * 0.36));
    var cYSL = tSL.bottom + gap;
    return {
      name: 'split-left',
      isPortrait: false,
      align: 'left',
      safe: safe,
      badge: bSL,
      title: tSL,
      hero: hSL,
      caption: makeRectBox(rXSL, cYSL, rWSL, Math.max(80, safe.bottom - cYSL)),
      stage: hSL,
      accentBar: makeRectBox(rXSL, tSL.bottom + 4, Math.round(rWSL * 0.35), 4)
    };
  }

  function layoutHelper(name, state, opts) {
    return computeLayoutRects(name, state, opts);
  }
  layoutHelper.get = computeLayoutRects;
  layoutHelper.portraitNames = PORTRAIT_LAYOUT_NAMES;
  layoutHelper.landscapeNames = LANDSCAPE_LAYOUT_NAMES;

  function computeCameraState(state, localT, dur, mode, opts) {
    var o = opts || {};
    var w = (state && state.width) || 720;
    var h = (state && state.height) || 1280;
    var S = Math.min(w, h);
    var d = Math.max(0.2, typeof dur === 'number' ? dur : 4);
    var t = clamp(typeof localT === 'number' ? localT : 0, 0, d);
    var p = clamp(t / d, 0, 1);
    var m = String(mode || 'none').trim().toLowerCase().replace(/\s+/g, '-');
    var intensity = typeof o.intensity === 'number' ? clamp(o.intensity, 0.25, 1.8) : 1;
    var maxShift = S * 0.022 * intensity;

    // Gentle continuous breathing drift so even 'none'/unknown never freezes still for >1s
    var breathScale = 1 + (0.012 + 0.008 * Math.sin(t * 1.45 - Math.PI * 0.5)) * intensity;
    var breathX = Math.sin(t * 1.15) * S * 0.006 * intensity;
    var breathY = Math.cos(t * 0.92) * S * 0.005 * intensity;

    var scale = breathScale;
    var tx = breathX;
    var ty = breathY;
    var rot = 0;

    if (m === 'push-in' || m === 'pushin' || m === 'zoom-in') {
      scale = 1 + lerp(0, 0.068 * intensity, smoothstep(0, 1, p)) + 0.006 * Math.sin(t * 1.6) * intensity;
      tx = Math.sin(t * 0.85) * S * 0.005 * intensity;
      ty = lerp(S * 0.008 * intensity, -S * 0.010 * intensity, p);
    } else if (m === 'pan' || m === 'drift' || m === 'slide') {
      var dir = String(o.direction || 'right').toLowerCase();
      scale = 1.028 + 0.008 * Math.sin(t * 1.3) * intensity;
      if (dir === 'left') {
        tx = lerp(maxShift * 0.7, -maxShift * 0.7, smoothstep(0, 1, p));
      } else if (dir === 'up') {
        ty = lerp(maxShift * 0.65, -maxShift * 0.65, smoothstep(0, 1, p));
      } else if (dir === 'down') {
        ty = lerp(-maxShift * 0.65, maxShift * 0.65, smoothstep(0, 1, p));
      } else {
        tx = lerp(-maxShift * 0.7, maxShift * 0.7, smoothstep(0, 1, p));
      }
      ty += Math.sin(t * 1.1) * S * 0.004 * intensity;
    } else if (m === 'parallax') {
      scale = 1.018 + lerp(0, 0.036 * intensity, p);
      tx = lerp(-maxShift * 0.6, maxShift * 0.6, smoothstep(0, 1, p)) + Math.sin(t * 1.25) * S * 0.004;
      ty = Math.cos(t * 0.95) * S * 0.007 * intensity;
    }

    function depthOffset(depth) {
      var mult = typeof depth === 'number' ? clamp(depth, 0, 2.5) : 1;
      return {
        dx: tx * mult,
        dy: ty * mult,
        scale: 1 + (scale - 1) * clamp(mult, 0.2, 1.5)
      };
    }

    return {
      mode: m,
      progress: p,
      scale: scale,
      tx: tx,
      ty: ty,
      rot: rot,
      bgShiftX: tx * 0.35,
      bgShiftY: ty * 0.35,
      fgShiftX: tx * 1.35,
      fgShiftY: ty * 1.35,
      depthOffset: depthOffset
    };
  }

  function applyCameraTransform(ctx, state, localT, dur, mode, opts) {
    var camState = computeCameraState(state, localT, dur, mode, opts);
    var w = (state && state.width) || 720;
    var h = (state && state.height) || 1280;
    ctx.translate(w * 0.5 + camState.tx, h * 0.5 + camState.ty);
    ctx.scale(camState.scale, camState.scale);
    if (Math.abs(camState.rot) > 1e-5) ctx.rotate(camState.rot);
    ctx.translate(-w * 0.5, -h * 0.5);
    return camState;
  }

  function runWithCamera(ctx, state, localT, dur, mode, drawFn, opts) {
    if (typeof drawFn !== 'function') {
      return applyCameraTransform(ctx, state, localT, dur, mode, opts);
    }
    ctx.save();
    try {
      var camState = applyCameraTransform(ctx, state, localT, dur, mode, opts);
      drawFn(camState);
      return camState;
    } finally {
      ctx.restore();
    }
  }

  function runParallaxLayer(ctx, state, localT, dur, depth, drawFn, opts) {
    var camState = computeCameraState(state, localT, dur, 'parallax', opts);
    var off = camState.depthOffset(depth);
    var w = (state && state.width) || 720;
    var h = (state && state.height) || 1280;
    ctx.save();
    try {
      ctx.translate(w * 0.5 + off.dx, h * 0.5 + off.dy);
      ctx.scale(off.scale, off.scale);
      ctx.translate(-w * 0.5, -h * 0.5);
      if (typeof drawFn === 'function') drawFn(off);
      return off;
    } finally {
      ctx.restore();
    }
  }

  function camHelper(ctx, state, localT, dur, mode, drawFn, opts) {
    return runWithCamera(ctx, state, localT, dur, mode, drawFn, opts);
  }
  camHelper.compute = computeCameraState;
  camHelper.apply = applyCameraTransform;
  camHelper.run = runWithCamera;
  camHelper.layer = runParallaxLayer;

  function normalizeTransName(raw) {
    var s = String(raw || 'crossfade').trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (s === 'accent-wipe' || s === 'wipe' || s === 'smooth-wipe') return 'accent-wipe';
    if (s === 'slide-left' || s === 'slide' || s === 'push') return 'slide-left';
    if (s === 'scale-through' || s === 'scale' || s === 'zoom') return 'scale-through';
    if (s === 'wipe-up' || s === 'wipeup') return 'wipe-up';
    if (s === 'zoom-in' || s === 'zoomin') return 'zoom-in';
    return 'crossfade';
  }

  function runSceneTransition(ctx, state, t, start, end, transIn, transOut, drawFn, opts) {
    var o = opts || {};
    var w = (state && state.width) || 720;
    var h = (state && state.height) || 1280;
    var dur = Math.max(0.1, end - start);
    var reqIn = typeof o.inSec === 'number' ? o.inSec : 0.48;
    var reqOut = typeof o.outSec === 'number' ? o.outSec : 0.46;
    var ti = dur >= 1.0 ? clamp(reqIn, 0.4, 0.6) : Math.min(0.45, dur * 0.45);
    var to = dur >= 1.0 ? clamp(reqOut, 0.4, 0.6) : Math.min(0.45, dur * 0.45);
    var localT = t - start;
    var active = t >= start - 0.001 && t <= end + 0.001;
    var enterP = clamp(localT / Math.max(0.05, ti), 0, 1);
    var exitP = clamp((end - t) / Math.max(0.05, to), 0, 1);
    var nameIn = normalizeTransName(transIn);
    var nameOut = normalizeTransName(transOut || nameIn);

    var info = {
      active: active,
      visible: false,
      localT: clamp(localT, 0, dur),
      duration: dur,
      progress: clamp(localT / dur, 0, 1),
      enter: easeOutCubic(enterP),
      exit: easeInOutCubic(exitP),
      enterRaw: enterP,
      exitRaw: exitP,
      opacity: 0,
      transIn: nameIn,
      transOut: nameOut
    };

    if (!active || enterP <= 0.001 || exitP <= 0.001) {
      return info;
    }

    // Alpha envelope guarantees clean 0 at start/end boundaries across all transition types
    var alphaIn = nameIn === 'crossfade' ? easeOutCubic(enterP) : smoothstep(0, 0.25, enterP);
    var alphaOut = nameOut === 'crossfade' ? easeInOutCubic(exitP) : smoothstep(0, 0.28, exitP);
    var alpha = clamp(Math.min(alphaIn, alphaOut), 0, 1);
    info.opacity = alpha;
    info.visible = alpha > 0.004;

    if (!info.visible || typeof drawFn !== 'function') {
      return info;
    }

    var S = Math.min(w, h);
    var accentColor = o.accentColor || '#F5C451';
    var wipeBarW = clamp(Math.round(S * 0.012), 4, 14);
    var inPhase = enterP < 0.999;
    var outPhase = exitP < 0.999;

    ctx.save();
    try {
      ctx.globalAlpha *= alpha;

      if (inPhase && nameIn === 'accent-wipe') {
        var revealW = w * easeOutCubic(enterP);
        ctx.beginPath();
        ctx.rect(0, 0, revealW, h);
        ctx.clip();
        ctx.translate(lerp(S * 0.03, 0, easeOutCubic(enterP)), 0);
      } else if (inPhase && nameIn === 'wipe-up') {
        var revealH = h * easeOutCubic(enterP);
        ctx.beginPath();
        ctx.rect(0, h - revealH, w, revealH);
        ctx.clip();
        ctx.translate(0, lerp(S * 0.035, 0, easeOutCubic(enterP)));
      } else if (inPhase && nameIn === 'slide-left') {
        var slideRevealW = w * smoothstep(0, 0.85, enterP);
        ctx.beginPath();
        ctx.rect(w - slideRevealW, 0, slideRevealW, h);
        ctx.clip();
        ctx.translate(lerp(S * 0.045, 0, easeOutCubic(enterP)), 0);
      } else if (inPhase && nameIn === 'scale-through') {
        var scThroughIn = lerp(0.90, 1.0, easeOutCubic(enterP));
        ctx.translate(w * 0.5, h * 0.5);
        ctx.scale(scThroughIn, scThroughIn);
        ctx.translate(-w * 0.5, -h * 0.5);
      } else if (inPhase && nameIn === 'zoom-in') {
        var zIn = lerp(0.84, 1.0, easeOutBack(enterP));
        ctx.translate(w * 0.5, h * 0.5);
        ctx.scale(zIn, zIn);
        ctx.translate(-w * 0.5, -h * 0.5);
      }

      if (outPhase && !inPhase) {
        if (nameOut === 'accent-wipe') {
          var outW = w * easeInOutCubic(exitP);
          ctx.beginPath();
          ctx.rect(w - outW, 0, outW, h);
          ctx.clip();
          ctx.translate(lerp(-S * 0.03, 0, easeInOutCubic(exitP)), 0);
        } else if (nameOut === 'wipe-up') {
          var outH = h * easeInOutCubic(exitP);
          ctx.beginPath();
          ctx.rect(0, 0, w, outH);
          ctx.clip();
          ctx.translate(0, lerp(-S * 0.03, 0, easeInOutCubic(exitP)));
        } else if (nameOut === 'slide-left') {
          var outSlideW = w * smoothstep(0, 0.85, exitP);
          ctx.beginPath();
          ctx.rect(0, 0, outSlideW, h);
          ctx.clip();
          ctx.translate(lerp(-S * 0.045, 0, easeInOutCubic(exitP)), 0);
        } else if (nameOut === 'scale-through') {
          var scOut = lerp(1.045, 1.0, easeInOutCubic(exitP));
          ctx.translate(w * 0.5, h * 0.5);
          ctx.scale(scOut, scOut);
          ctx.translate(-w * 0.5, -h * 0.5);
        } else if (nameOut === 'zoom-in') {
          var zOut = lerp(0.92, 1.0, easeInOutCubic(exitP));
          ctx.translate(w * 0.5, h * 0.5);
          ctx.scale(zOut, zOut);
          ctx.translate(-w * 0.5, -h * 0.5);
        }
      }

      drawFn(info);

      if (inPhase && nameIn === 'accent-wipe' && enterP > 0.03 && enterP < 0.96) {
        var wx = w * easeOutCubic(enterP) - wipeBarW;
        ctx.fillStyle = rgba(accentColor, 0.85 * (1 - enterP * 0.6));
        ctx.fillRect(Math.max(0, wx), 0, wipeBarW, h);
      } else if (inPhase && nameIn === 'wipe-up' && enterP > 0.03 && enterP < 0.96) {
        var wy = h - h * easeOutCubic(enterP);
        ctx.fillStyle = rgba(accentColor, 0.85 * (1 - enterP * 0.6));
        ctx.fillRect(0, Math.max(0, wy), w, wipeBarW);
      }
    } finally {
      ctx.restore();
    }
    return info;
  }

  function transitionHelper(ctx, state, t, start, end, transIn, transOut, drawFn, opts) {
    return runSceneTransition(ctx, state, t, start, end, transIn, transOut, drawFn, opts);
  }
  transitionHelper.scene = runSceneTransition;
  transitionHelper.run = runSceneTransition;
  transitionHelper.names = ['crossfade', 'accent-wipe', 'slide-left', 'scale-through', 'wipe-up', 'zoom-in'];

  function motionEntrance(localT, preset, opts) {
    var o = opts || {};
    var delay = typeof o.delay === 'number' ? Math.max(0, o.delay) : 0;
    var dur = Math.max(0.1, typeof o.dur === 'number' ? o.dur : 0.45);
    var dist = typeof o.distance === 'number' ? clamp(o.distance, 0, 48) : 22;
    var p = clamp((localT - delay) / dur, 0, 1);
    var name = String(preset || 'fade-rise').trim().toLowerCase();

    if (name === 'none') {
      return { progress: 1, alpha: 1, dx: 0, dy: 0, scale: 1 };
    }
    if (name === 'pop' || name === 'spring' || name === 'scale') {
      var sp = spring(p, 0.62, 11);
      return {
        progress: p,
        alpha: smoothstep(0, 0.35, p),
        dx: 0,
        dy: lerp(dist * 0.4, 0, easeOutCubic(p)),
        scale: lerp(0.84, 1, sp)
      };
    }
    if (name === 'slide-left') {
      var eL = easeOutCubic(p);
      return { progress: p, alpha: smoothstep(0, 0.4, p), dx: lerp(dist, 0, eL), dy: 0, scale: 1 };
    }
    if (name === 'slide-right') {
      var eR = easeOutCubic(p);
      return { progress: p, alpha: smoothstep(0, 0.4, p), dx: lerp(-dist, 0, eR), dy: 0, scale: 1 };
    }
    // fade-rise / reveal
    var eU = easeOutCubic(p);
    return {
      progress: p,
      alpha: smoothstep(0, 0.45, p),
      dx: 0,
      dy: lerp(dist, 0, eU),
      scale: lerp(0.96, 1, eU)
    };
  }

  function motionIdle(localT, preset, opts) {
    var o = opts || {};
    var t = typeof localT === 'number' ? localT : 0;
    var speed = typeof o.speed === 'number' ? clamp(o.speed, 0.2, 4) : 1;
    var amp = typeof o.amp === 'number' ? clamp(o.amp, 0.1, 3) : 1;
    var phase = typeof o.phase === 'number' ? o.phase : 0;
    var S = typeof o.S === 'number' ? o.S : 720;
    var w = t * speed + phase;
    var name = String(preset || 'float').trim().toLowerCase();

    if (name === 'pulse' || name === 'breathe') {
      var waveP = 0.5 + 0.5 * Math.sin(w * 2.4);
      return {
        dx: 0,
        dy: Math.sin(w * 1.4) * S * 0.003 * amp,
        scale: 1 + 0.032 * amp * Math.sin(w * 2.4),
        rot: 0,
        pulse: waveP
      };
    }
    if (name === 'sway') {
      return {
        dx: Math.sin(w * 1.65) * S * 0.011 * amp,
        dy: Math.cos(w * 1.15) * S * 0.005 * amp,
        scale: 1 + 0.012 * amp * Math.sin(w * 2.1),
        rot: Math.sin(w * 1.65) * 0.035 * amp,
        pulse: 0.5 + 0.5 * Math.sin(w * 1.65)
      };
    }
    if (name === 'orbit') {
      return {
        dx: Math.cos(w * 1.8) * S * 0.012 * amp,
        dy: Math.sin(w * 1.8) * S * 0.010 * amp,
        scale: 1 + 0.015 * amp * Math.sin(w * 1.8),
        rot: Math.sin(w * 0.9) * 0.02 * amp,
        pulse: 0.5 + 0.5 * Math.cos(w * 1.8)
      };
    }
    // default: float
    return {
      dx: Math.cos(w * 1.1) * S * 0.005 * amp,
      dy: Math.sin(w * 1.85) * S * 0.011 * amp,
      scale: 1 + 0.016 * amp * Math.sin(w * 1.85 + 0.6),
      rot: Math.sin(w * 1.1) * 0.018 * amp,
      pulse: 0.5 + 0.5 * Math.sin(w * 1.85)
    };
  }

  function motionEmphasis(localT, dur, preset, opts) {
    var o = opts || {};
    var d = Math.max(0.2, typeof dur === 'number' ? dur : 4);
    var p = clamp((typeof localT === 'number' ? localT : 0) / d, 0, 1);
    var peakCenter = typeof o.at === 'number' ? clamp(o.at, 0.2, 0.8) : 0.48;
    var span = 0.22;
    var env = Math.max(0, 1 - Math.abs(p - peakCenter) / span);
    var bell = smoothstep(0, 1, env);
    var name = String(preset || 'pulse').trim().toLowerCase();
    return {
      active: bell > 0.02,
      intensity: bell,
      scale: 1 + (name === 'pop' ? 0.075 : 0.045) * bell,
      underlineProgress: smoothstep(0.18, 0.62, p),
      glowAlpha: 0.35 * bell
    };
  }

  function motionExit(localT, dur, preset, opts) {
    var o = opts || {};
    var d = Math.max(0.2, typeof dur === 'number' ? dur : 4);
    var exitDur = Math.max(0.15, typeof o.dur === 'number' ? o.dur : 0.42);
    var remaining = Math.max(0, d - (typeof localT === 'number' ? localT : 0));
    var p = clamp(1 - remaining / exitDur, 0, 1);
    var e = easeInOutCubic(p);
    var dist = typeof o.distance === 'number' ? o.distance : 18;
    var name = String(preset || 'fade').trim().toLowerCase();
    return {
      progress: p,
      alpha: 1 - e,
      dx: name === 'slide-left' ? -dist * e : 0,
      dy: name === 'fade-down' ? dist * e : -dist * 0.4 * e,
      scale: name === 'scale' ? lerp(1, 0.92, e) : 1
    };
  }

  function motionStagger(index, localT, opts) {
    var o = opts || {};
    var idx = Math.max(0, typeof index === 'number' ? index : 0);
    var delay = (typeof o.delay === 'number' ? o.delay : 0.08) + idx * (typeof o.step === 'number' ? o.step : 0.09);
    var res = motionEntrance(localT, o.preset || 'fade-rise', {
      delay: delay,
      dur: typeof o.dur === 'number' ? o.dur : 0.42,
      distance: typeof o.distance === 'number' ? o.distance : 20
    });
    return {
      index: idx,
      delay: delay,
      localT: Math.max(0, localT - delay),
      progress: res.progress,
      alpha: res.alpha,
      dx: res.dx,
      dy: res.dy,
      scale: res.scale
    };
  }

  function isRtlArabicText(text, language) {
    return language === 'ar' || /[\u0600-\u06FF]/.test(String(text || ''));
  }

  function motionCaptionWords(ctx, text, rect, opts) {
    var o = opts || {};
    var str = String(text == null ? '' : text).trim();
    if (!str) return { fontSize: o.fontSize || 24, lines: [], totalHeight: 0, activeWordIndex: -1 };

    var r0 = rect || {};
    var rx = typeof r0.x === 'number' ? r0.x : 0;
    var ry = typeof r0.y === 'number' ? r0.y : 0;
    var rw = Math.max(40, typeof r0.w === 'number' ? r0.w : 600);
    var rh = Math.max(24, typeof r0.h === 'number' ? r0.h : 200);
    var padX = typeof o.padX === 'number' ? Math.max(0, o.padX) : 0;
    var padY = typeof o.padY === 'number' ? Math.max(0, o.padY) : 0;
    var bx = rx + padX;
    var by = ry + padY;
    var bw = Math.max(32, rw - padX * 2);
    var bh = Math.max(20, rh - padY * 2);

    var prog = typeof o.progress === 'number'
      ? clamp(o.progress, 0, 1)
      : (typeof o.localT === 'number' && typeof o.dur === 'number' && o.dur > 0)
        ? clamp(o.localT / o.dur, 0, 1)
        : 0.5;

    // For RTL Arabic, keep full line intact to preserve shaping and draw animated accent underline
    if (isRtlArabicText(str, o.language)) {
      var resRtl = drawTextInRect(ctx, str, { x: bx, y: by, w: bw, h: bh }, o);
      if (resRtl && resRtl.totalHeight > 0) {
        ctx.save();
        var lineU = Math.round((resRtl.width || bw) * clamp(prog, 0.12, 1));
        var ux = (resRtl.x || bx) + ((resRtl.width || bw) - lineU) * 0.5;
        var uy = (resRtl.y || by) + resRtl.totalHeight + 4;
        ctx.fillStyle = rgba(o.accentColor || '#F5C451', 0.85);
        ctx.fillRect(ux, Math.min(by + bh - 3, uy), lineU, 3);
        ctx.restore();
      }
      return resRtl;
    }

    // Clamp box inside canvas identically to drawTextInRect
    var bounds = getCanvasBoundsInfo(ctx);
    if (o.clampToCanvas !== false && bounds.cw > 0 && bounds.axisAligned) {
      var S = Math.min(bounds.cw, bounds.ch);
      var edgeX = Math.max(12, Math.round(S * 0.03));
      var edgeY = Math.max(10, Math.round(S * 0.025));
      var wx0 = bounds.tr.e + bx * bounds.tr.a;
      var wy0 = bounds.tr.f + by * bounds.tr.d;
      if (wx0 >= -bw * 0.15 && wx0 <= bounds.cw + bw * 0.15) {
        if (wx0 < edgeX) {
          var sL = (edgeX - wx0) / bounds.tr.a;
          bx += sL;
          bw = Math.max(32, bw - sL);
        }
        var wx1 = bounds.tr.e + (bx + bw) * bounds.tr.a;
        if (wx1 > bounds.cw - edgeX) {
          bw = Math.max(32, bw - (wx1 - (bounds.cw - edgeX)) / bounds.tr.a);
        }
      }
      if (wy0 >= -bh * 0.15 && wy0 <= bounds.ch + bh * 0.15) {
        if (wy0 < edgeY) {
          var sT = (edgeY - wy0) / bounds.tr.d;
          by += sT;
          bh = Math.max(20, bh - sT);
        }
        var wy1 = bounds.tr.f + (by + bh) * bounds.tr.d;
        if (wy1 > bounds.ch - edgeY) {
          bh = Math.max(20, bh - (wy1 - (bounds.ch - edgeY)) / bounds.tr.d);
        }
      }
    }

    var align = o.align === 'left' || o.align === 'right' ? o.align : 'center';
    var valign = o.valign === 'top' || o.valign === 'bottom' ? o.valign : 'middle';
    var baseColor = o.color || '#F8FAFC';
    var accentColor = o.accentColor || '#F5C451';
    var emphasisSet = {};
    if (Array.isArray(o.emphasizedWords)) {
      for (var ei = 0; ei < o.emphasizedWords.length; ei++) {
        var ew = String(o.emphasizedWords[ei] || '').trim().toLowerCase();
        if (ew) emphasisSet[ew] = true;
      }
    }

    ctx.save();
    var fit = fitLinesAndFontSize(ctx, str, bw, bh, o);
    var totalHeight = fit.totalHeight;
    var startY = valign === 'top'
      ? by
      : valign === 'bottom'
        ? Math.max(by, by + bh - totalHeight)
        : Math.max(by, by + (bh - totalHeight) / 2);

    ctx.font = fit.fontSpec;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    var baseAlpha = typeof o.alpha === 'number' ? clamp(o.alpha, 0, 1) : 1;

    // Count space-separated whole words (keeps Indic/Bengali words intact!)
    var wordCount = 0;
    var lineWordLists = [];
    for (var li = 0; li < fit.lines.length; li++) {
      var words = String(fit.lines[li] || '').split(/\s+/).filter(Boolean);
      lineWordLists.push(words);
      wordCount += words.length;
    }

    var activeIdx = wordCount > 0 ? Math.min(wordCount - 1, Math.floor(prog * wordCount)) : -1;
    var spaceW = Math.max(fit.fontSize * 0.34, measureGlyphExtentWidth(ctx, ' '));
    var runningWordIdx = 0;

    for (var k = 0; k < lineWordLists.length; k++) {
      var ws = lineWordLists[k];
      if (ws.length === 0) continue;
      var lineW = 0;
      var wWidths = [];
      for (var wi = 0; wi < ws.length; wi++) {
        var ww = measureGlyphExtentWidth(ctx, ws[wi]);
        wWidths.push(ww);
        lineW += ww + (wi < ws.length - 1 ? spaceW : 0);
      }
      var curX = align === 'left' ? bx : align === 'right' ? bx + bw - lineW : bx + Math.max(0, (bw - lineW) / 2);
      var ly = startY + (k + 0.5) * fit.lineHeight;

      for (var wj = 0; wj < ws.length; wj++) {
        var word = ws[wj];
        var wordW = wWidths[wj];
        var cleanLow = word.replace(/[.,!?;:"'()]/g, '').toLowerCase();
        var isCurrent = runningWordIdx === activeIdx;
        var isStaticEmp = Boolean(cleanLow && emphasisSet[cleanLow]);
        var isPast = runningWordIdx < activeIdx;

        if (isCurrent) {
          ctx.save();
          ctx.globalAlpha = baseAlpha * 0.18;
          ctx.fillStyle = accentColor;
          roundRect(ctx, curX - 8, ly - fit.fontSize * 0.62, wordW + 16, fit.fontSize * 1.24, 8);
          ctx.fill();
          ctx.restore();
        }

        ctx.globalAlpha = baseAlpha * (isCurrent || isStaticEmp ? 1 : isPast ? 0.94 : 0.68);
        ctx.fillStyle = isCurrent || isStaticEmp ? accentColor : baseColor;
        ctx.fillText(word, curX, ly);
        curX += wordW + spaceW;
        runningWordIdx += 1;
      }
    }

    ctx.restore();
    return {
      fontSize: fit.fontSize,
      lines: fit.lines,
      totalHeight: totalHeight,
      activeWordIndex: activeIdx
    };
  }

  var motionHelper = {
    entrance: motionEntrance,
    idle: motionIdle,
    emphasis: motionEmphasis,
    exit: motionExit,
    stagger: motionStagger,
    captionWords: motionCaptionWords
  };

  ${SANDBOX_ART_LIBRARY_SOURCE}

  var artModule = createArtModule({
    clamp: clamp,
    lerp: lerp,
    rgba: rgba,
    mixColor: mixColor,
    roundRect: roundRect,
    drawPolygon: drawPolygon
  });

  return {
    clamp: clamp,
    lerp: lerp,
    invLerp: invLerp,
    remap: remap,
    smoothstep: smoothstep,
    easeIn: easeIn,
    easeOut: easeOut,
    easeInOut: easeInOut,
    easeOutCubic: easeOutCubic,
    easeInOutCubic: easeInOutCubic,
    easeOutQuart: easeOutQuart,
    easeOutExpo: easeOutExpo,
    easeOutBack: easeOutBack,
    easeOutElastic: easeOutElastic,
    spring: spring,
    hashSeed: hashSeed,
    rand: rand,
    createRng: createRng,
    noise1D: noise1D,
    noise2D: noise2D,
    rgba: rgba,
    mixColor: mixColor,
    roundRect: roundRect,
    fontStack: fontStack,
    wrapText: wrapText,
    getSafeRect: getSafeRect,
    drawCard: drawCard,
    measureTextBox: measureTextBox,
    drawTextInRect: drawTextInRect,
    drawTextBox: drawTextBox,
    drawCoverImage: drawCoverImage,
    drawPolygon: drawPolygon,
    drawArrow: drawArrow,
    drawProgressRing: drawProgressRing,
    drawGridBackground: drawGridBackground,
    drawGlowOrb: drawGlowOrb,
    sceneTiming: sceneTiming,
    layout: layoutHelper,
    cam: camHelper,
    transition: transitionHelper,
    motion: motionHelper,
    art: artModule
  };
}
`;
