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

  function fontStack(primary) {
    var clean = typeof primary === 'string' ? primary.trim() : '';
    var list = [];
    if (clean && clean !== 'Inter') list.push("'" + clean + "'");
    if (clean === 'Atma') list.push("'Hind Siliguri'");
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

  function wrapText(ctx, text, maxWidth, language) {
    var raw = String(text == null ? '' : text);
    var paras = raw.split(/\r?\n/);
    var lines = [];
    var safeMaxW = Math.max(24, maxWidth || 200);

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
        if (ctx.measureText(cand.trimEnd()).width <= safeMaxW) {
          currentLine = cand;
        } else if (currentLine.trim()) {
          lines.push(currentLine.trimEnd());
          var trimmed = tok.trimStart();
          if (ctx.measureText(trimmed).width <= safeMaxW) {
            currentLine = trimmed;
          } else {
            var gs = segmentGraphemes(trimmed, language);
            var chunk = '';
            for (var g = 0; g < gs.length; g++) {
              if (ctx.measureText(chunk + gs[g]).width > safeMaxW && chunk.length > 0) {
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
            if (ctx.measureText(chunk2 + gs2[g2]).width > safeMaxW && chunk2.length > 0) {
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

  function drawTextBox(ctx, text, opts) {
    var o = opts || {};
    var str = String(text == null ? '' : text).trim();
    if (!str) return { fontSize: o.fontSize || 24, lines: [], totalHeight: 0 };

    var x = typeof o.x === 'number' ? o.x : 0;
    var y = typeof o.y === 'number' ? o.y : 0;
    var maxWidth = Math.max(40, typeof o.maxWidth === 'number' ? o.maxWidth : 600);
    var maxHeight = Math.max(24, typeof o.maxHeight === 'number' ? o.maxHeight : 400);
    var fontSize = Math.max(12, Math.round(typeof o.fontSize === 'number' ? o.fontSize : 42));
    var minFontSize = Math.max(10, Math.round(typeof o.minFontSize === 'number' ? o.minFontSize : Math.max(14, fontSize * 0.45)));
    var fontWeight = o.fontWeight != null ? String(o.fontWeight) : '700';
    var italic = o.italic ? 'italic ' : '';
    var family = fontStack(o.fontFamily);
    var lhMult = typeof o.lineHeight === 'number' ? clamp(o.lineHeight, 1.0, 2.0) : 1.26;
    var lang = o.language || 'en';
    var align = o.align === 'left' || o.align === 'right' ? o.align : 'center';
    var valign = o.valign === 'top' || o.valign === 'bottom' ? o.valign : 'middle';
    var maxLines = typeof o.maxLines === 'number' && o.maxLines > 0 ? Math.floor(o.maxLines) : 0;

    var lines = [];
    var lineHeight = fontSize * lhMult;

    for (var step = 0; step < 24; step++) {
      ctx.font = italic + fontWeight + ' ' + fontSize + 'px ' + family;
      lines = wrapText(ctx, str, maxWidth, lang);
      lineHeight = fontSize * lhMult;
      var maxLineW = 0;
      for (var li = 0; li < lines.length; li++) {
        var lw = ctx.measureText(lines[li]).width;
        if (lw > maxLineW) maxLineW = lw;
      }
      var totalH = lines.length * lineHeight;
      var okLines = !maxLines || lines.length <= maxLines;
      if ((maxLineW <= maxWidth + 1 && totalH <= maxHeight && okLines) || fontSize <= minFontSize) {
        break;
      }
      var nextSize = Math.floor(fontSize * 0.88);
      fontSize = Math.max(minFontSize, nextSize < fontSize ? nextSize : fontSize - 1);
    }

    if (maxLines && lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      var tail = lines[maxLines - 1];
      lines[maxLines - 1] = tail.length > 3 ? tail.slice(0, Math.max(1, tail.length - 1)) + '…' : tail;
    }

    var totalHeight = lines.length * lineHeight;
    var startY = valign === 'top' ? y : valign === 'bottom' ? y - totalHeight : y - totalHeight / 2;

    ctx.save();
    if (typeof o.alpha === 'number') {
      ctx.globalAlpha *= clamp(o.alpha, 0, 1);
    }
    ctx.font = italic + fontWeight + ' ' + fontSize + 'px ' + family;
    ctx.fillStyle = o.color || '#F8FAFC';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if (o.shadowColor && o.shadowBlur) {
      ctx.shadowColor = o.shadowColor;
      ctx.shadowBlur = o.shadowBlur;
    }
    for (var k = 0; k < lines.length; k++) {
      var ly = startY + (k + 0.5) * lineHeight;
      ctx.fillText(lines[k], x, ly);
    }
    ctx.restore();

    return { fontSize: fontSize, lines: lines, totalHeight: totalHeight };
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
    drawTextBox: drawTextBox,
    drawCoverImage: drawCoverImage,
    drawPolygon: drawPolygon,
    drawArrow: drawArrow,
    drawProgressRing: drawProgressRing,
    drawGridBackground: drawGridBackground,
    drawGlowOrb: drawGlowOrb,
    sceneTiming: sceneTiming
  };
}
`;
