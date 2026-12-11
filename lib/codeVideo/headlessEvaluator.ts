import { validateGeneratedVideoCode } from './codeValidator';
import { SANDBOX_RUNTIME_API_SOURCE } from './runtimeHelpers';
import type { GeneratedVideoCode } from './types';

export interface HeadlessSmokeTestResult {
  ok: boolean;
  errors: string[];
  warnings?: string[];
  framesTested: number;
  drawCallsObserved: number;
}

interface TrackedTextDraw {
  text: string;
  alpha: number;
  fontSize: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  align: string;
}

interface TrackedCardRect {
  x: number;
  y: number;
  w: number;
  h: number;
  alpha: number;
}

type Matrix2D = [number, number, number, number, number, number];

function mulMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function transformRectBounds(
  m: Matrix2D,
  x: number,
  y: number,
  w: number,
  h: number
): { left: number; top: number; right: number; bottom: number } {
  const pts = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ];
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const [px, py] of pts) {
    const wx = m[0] * px + m[2] * py + m[4];
    const wy = m[1] * px + m[3] * py + m[5];
    if (wx < left) left = wx;
    if (wx > right) right = wx;
    if (wy < top) top = wy;
    if (wy > bottom) bottom = wy;
  }
  return { left, top, right, bottom };
}

function parseFontPx(fontStr: unknown): number {
  const m = String(fontStr || '').match(/(\d+(?:\.\d+)?)px/i);
  const v = m ? Number(m[1]) : 24;
  return Number.isFinite(v) && v > 0 ? v : 24;
}

function estimateTextMetrics(txt: string, fontSize: number, textAlign: string) {
  let width = 0;
  for (const ch of txt) {
    const code = ch.codePointAt(0) ?? 32;
    // Zero-width stacked combining marks / virama
    if (
      (code >= 0x0300 && code <= 0x036f) ||
      code === 0x09bc ||
      (code >= 0x09c1 && code <= 0x09c4) ||
      code === 0x09cd ||
      (code >= 0x09e2 && code <= 0x09e3) ||
      (code >= 0x093c && code <= 0x094d) ||
      (code >= 0x064b && code <= 0x065f)
    ) {
      width += fontSize * 0.04;
    } else if (
      // Bengali/Devanagari spacing vowel signs (া, ি, ী, ে, ৈ, ো, ৌ)
      code === 0x09be ||
      code === 0x09bf ||
      code === 0x09c0 ||
      code === 0x09cb ||
      code === 0x09cc ||
      code === 0x09d7 ||
      (code >= 0x093e && code <= 0x0940) ||
      (code >= 0x094b && code <= 0x094c)
    ) {
      width += fontSize * 0.24;
    } else if (code >= 0x0980 && code <= 0x09ff) {
      // Bengali base consonants / vowels / digits
      width += fontSize * 0.68;
    } else if ((code >= 0x0900 && code <= 0x097f) || (code >= 0x0600 && code <= 0x06ff)) {
      width += fontSize * 0.64;
    } else if (code > 0x2000) {
      width += fontSize * 0.96;
    } else if ('MWmw@#%&'.includes(ch)) {
      width += fontSize * 0.8;
    } else if ("ilI1.,:;'!| ".includes(ch)) {
      width += fontSize * 0.34;
    } else {
      width += fontSize * 0.56;
    }
  }
  const w = txt.length === 0 ? 0 : Math.max(4, width);
  let abl = 0;
  let abr = w;
  if (textAlign === 'center') {
    abl = w / 2;
    abr = w / 2;
  } else if (textAlign === 'right' || textAlign === 'end') {
    abl = w;
    abr = 0;
  }
  return {
    width: w,
    actualBoundingBoxLeft: abl,
    actualBoundingBoxRight: abr,
    actualBoundingBoxAscent: fontSize * 0.8,
    actualBoundingBoxDescent: fontSize * 0.24,
  };
}

function createTrackingMockContext(width: number, height: number) {
  let drawCalls = 0;
  let matrix: Matrix2D = [1, 0, 0, 1, 0, 0];
  let currentPathRect: { x: number; y: number; w: number; h: number } | null = null;
  let minPathX = Infinity;
  let minPathY = Infinity;
  let maxPathX = -Infinity;
  let maxPathY = -Infinity;
  let hasPathPoints = false;
  let nonFiniteError: string | null = null;

  const texts: TrackedTextDraw[] = [];
  const cards: TrackedCardRect[] = [];
  const boundsTracker = {
    minY: Infinity,
    maxY: -Infinity,
  };

  interface SavedState {
    matrix: Matrix2D;
    globalAlpha: number;
    font: string;
    textAlign: string;
    textBaseline: string;
    fillStyle: unknown;
    strokeStyle: unknown;
    lineWidth: number;
    lineCap: string;
    lineJoin: string;
    shadowColor: string;
    shadowBlur: number;
    shadowOffsetX: number;
    shadowOffsetY: number;
  }
  const stack: SavedState[] = [];

  const noop = () => {};
  const fakeGradient = { addColorStop: noop };

  const noteWorldY = (top: number, bottom: number, isBg: boolean) => {
    if (isBg) return;
    if (Number.isFinite(top) && Number.isFinite(bottom)) {
      if (top < boundsTracker.minY) boundsTracker.minY = top;
      if (bottom > boundsTracker.maxY) boundsTracker.maxY = bottom;
    }
  };

  const resetPathTracker = () => {
    currentPathRect = null;
    minPathX = Infinity;
    minPathY = Infinity;
    maxPathX = -Infinity;
    maxPathY = -Infinity;
    hasPathPoints = false;
  };

  const expandPathPoint = (px: number, py: number) => {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    if (px < minPathX) minPathX = px;
    if (px > maxPathX) maxPathX = px;
    if (py < minPathY) minPathY = py;
    if (py > maxPathY) maxPathY = py;
    hasPathPoints = true;
  };

  const recordShapeBounds = (x: number, y: number, w: number, h: number) => {
    if (![x, y, w, h].every(Number.isFinite)) {
      nonFiniteError = 'Non-finite canvas shape coordinates detected.';
      return;
    }
    const alpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1;
    const tr = transformRectBounds(matrix, x, y, w, h);
    const rw = tr.right - tr.left;
    const rh = tr.bottom - tr.top;
    const isFullScreenBg =
      tr.left <= 4 && tr.top <= 4 && rw >= width - 8 && rh >= height - 8;
    noteWorldY(tr.top, tr.bottom, isFullScreenBg);
    if (!isFullScreenBg && alpha >= 0.15 && rw >= 60 && rh >= 40 && rw < width * 0.95 && rh < height * 0.95) {
      cards.push({ x: tr.left, y: tr.top, w: rw, h: rh, alpha });
    }
  };

  const recordTextCall = (txtRaw: unknown, x: number, y: number) => {
    drawCalls += 1;
    const txt = String(txtRaw == null ? '' : txtRaw);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      nonFiniteError = `Non-finite text coordinates (${x}, ${y}) for "${txt.slice(0, 24)}".`;
      return;
    }
    const alpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1;
    if (!txt.trim() || alpha <= 0.05) return;

    const fs = parseFontPx(ctx.font);
    const align = String(ctx.textAlign || 'left').toLowerCase();
    const baseline = String(ctx.textBaseline || 'alphabetic').toLowerCase();
    const m = estimateTextMetrics(txt, fs, align);

    const lx =
      align === 'center'
        ? x - m.width / 2
        : align === 'right' || align === 'end'
          ? x - m.width
          : x;

    let ly = y - m.actualBoundingBoxAscent;
    const th = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    if (baseline === 'top' || baseline === 'hanging') {
      ly = y;
    } else if (baseline === 'middle') {
      ly = y - th / 2;
    } else if (baseline === 'bottom' || baseline === 'ideographic') {
      ly = y - th;
    }

    const tr = transformRectBounds(matrix, lx, ly, m.width, th);
    noteWorldY(tr.top, tr.bottom, false);
    texts.push({
      text: txt,
      alpha,
      fontSize: fs,
      left: tr.left,
      top: tr.top,
      right: tr.right,
      bottom: tr.bottom,
      align,
    });
  };

  const ctx: Record<string, unknown> = {
    canvas: { width, height },
    fillStyle: '#09090b',
    strokeStyle: '#ffffff',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '700 24px Inter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: () => {
      stack.push({
        matrix: [...matrix] as Matrix2D,
        globalAlpha: typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1,
        font: String(ctx.font || '700 24px Inter'),
        textAlign: String(ctx.textAlign || 'left'),
        textBaseline: String(ctx.textBaseline || 'alphabetic'),
        fillStyle: ctx.fillStyle,
        strokeStyle: ctx.strokeStyle,
        lineWidth: typeof ctx.lineWidth === 'number' ? ctx.lineWidth : 1,
        lineCap: String(ctx.lineCap || 'butt'),
        lineJoin: String(ctx.lineJoin || 'miter'),
        shadowColor: String(ctx.shadowColor || 'transparent'),
        shadowBlur: typeof ctx.shadowBlur === 'number' ? ctx.shadowBlur : 0,
        shadowOffsetX: typeof ctx.shadowOffsetX === 'number' ? ctx.shadowOffsetX : 0,
        shadowOffsetY: typeof ctx.shadowOffsetY === 'number' ? ctx.shadowOffsetY : 0,
      });
    },
    restore: () => {
      const prev = stack.pop();
      if (prev) {
        matrix = prev.matrix;
        ctx.globalAlpha = prev.globalAlpha;
        ctx.font = prev.font;
        ctx.textAlign = prev.textAlign;
        ctx.textBaseline = prev.textBaseline;
        ctx.fillStyle = prev.fillStyle;
        ctx.strokeStyle = prev.strokeStyle;
        ctx.lineWidth = prev.lineWidth;
        ctx.lineCap = prev.lineCap;
        ctx.lineJoin = prev.lineJoin;
        ctx.shadowColor = prev.shadowColor;
        ctx.shadowBlur = prev.shadowBlur;
        ctx.shadowOffsetX = prev.shadowOffsetX;
        ctx.shadowOffsetY = prev.shadowOffsetY;
      }
    },
    translate: (tx: number, ty: number) => {
      if (Number.isFinite(tx) && Number.isFinite(ty)) {
        matrix = mulMatrix(matrix, [1, 0, 0, 1, tx, ty]);
      }
    },
    scale: (sx: number, sy: number) => {
      if (Number.isFinite(sx) && Number.isFinite(sy)) {
        matrix = mulMatrix(matrix, [sx, 0, 0, sy, 0, 0]);
      }
    },
    rotate: (angle: number) => {
      if (Number.isFinite(angle)) {
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        matrix = mulMatrix(matrix, [c, s, -s, c, 0, 0]);
      }
    },
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
      if ([a, b, c, d, e, f].every(Number.isFinite)) {
        matrix = mulMatrix(matrix, [a, b, c, d, e, f]);
      }
    },
    setTransform: (a: number | { a: number; b: number; c: number; d: number; e: number; f: number }, b?: number, c?: number, d?: number, e?: number, f?: number) => {
      if (typeof a === 'object' && a !== null) {
        matrix = [a.a, a.b, a.c, a.d, a.e, a.f];
      } else if (typeof a === 'number' && typeof b === 'number' && typeof c === 'number' && typeof d === 'number' && typeof e === 'number' && typeof f === 'number') {
        matrix = [a, b, c, d, e, f];
      }
    },
    resetTransform: () => {
      matrix = [1, 0, 0, 1, 0, 0];
    },
    getTransform: () => ({
      a: matrix[0],
      b: matrix[1],
      c: matrix[2],
      d: matrix[3],
      e: matrix[4],
      f: matrix[5],
    }),
    beginPath: () => {
      resetPathTracker();
    },
    closePath: noop,
    moveTo: (x: number, y: number) => {
      expandPathPoint(x, y);
    },
    lineTo: (x: number, y: number) => {
      expandPathPoint(x, y);
    },
    arc: (x: number, y: number, r: number) => {
      expandPathPoint(x - r, y - r);
      expandPathPoint(x + r, y + r);
    },
    arcTo: noop,
    ellipse: (x: number, y: number, rx: number, ry: number) => {
      expandPathPoint(x - rx, y - ry);
      expandPathPoint(x + rx, y + ry);
    },
    rect: (x: number, y: number, w: number, h: number) => {
      currentPathRect = { x, y, w, h };
      expandPathPoint(x, y);
      expandPathPoint(x + w, y + h);
    },
    roundRect: (x: number, y: number, w: number, h: number) => {
      currentPathRect = { x, y, w, h };
      expandPathPoint(x, y);
      expandPathPoint(x + w, y + h);
    },
    quadraticCurveTo: (cx: number, cy: number, x: number, y: number) => {
      expandPathPoint(cx, cy);
      expandPathPoint(x, y);
    },
    bezierCurveTo: (c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) => {
      expandPathPoint(c1x, c1y);
      expandPathPoint(c2x, c2y);
      expandPathPoint(x, y);
    },
    clip: () => {
      resetPathTracker();
    },
    fill: () => {
      drawCalls += 1;
      if (currentPathRect) {
        recordShapeBounds(currentPathRect.x, currentPathRect.y, currentPathRect.w, currentPathRect.h);
      } else if (hasPathPoints) {
        const tr = transformRectBounds(matrix, minPathX, minPathY, maxPathX - minPathX, maxPathY - minPathY);
        noteWorldY(tr.top, tr.bottom, false);
      }
    },
    stroke: () => {
      drawCalls += 1;
      if (currentPathRect) {
        recordShapeBounds(currentPathRect.x, currentPathRect.y, currentPathRect.w, currentPathRect.h);
      } else if (hasPathPoints) {
        const tr = transformRectBounds(matrix, minPathX, minPathY, maxPathX - minPathX, maxPathY - minPathY);
        noteWorldY(tr.top, tr.bottom, false);
      }
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      drawCalls += 1;
      recordShapeBounds(x, y, w, h);
    },
    strokeRect: (x: number, y: number, w: number, h: number) => {
      drawCalls += 1;
      recordShapeBounds(x, y, w, h);
    },
    clearRect: noop,
    fillText: recordTextCall,
    strokeText: recordTextCall,
    drawImage: (_img: unknown, ...args: number[]) => {
      drawCalls += 1;
      if (args.length >= 4) {
        const dx = args.length >= 8 ? args[4] : args[0];
        const dy = args.length >= 8 ? args[5] : args[1];
        const dw = args.length >= 8 ? args[6] : args[2];
        const dh = args.length >= 8 ? args[7] : args[3];
        if ([dx, dy, dw, dh].every(Number.isFinite)) {
          const tr = transformRectBounds(matrix, dx, dy, dw, dh);
          noteWorldY(tr.top, tr.bottom, false);
        }
      }
    },
    setLineDash: noop,
    getLineDash: () => [],
    createLinearGradient: () => fakeGradient,
    createRadialGradient: () => fakeGradient,
    createConicGradient: () => fakeGradient,
    createPattern: () => ({}),
    measureText: (txt: string) =>
      estimateTextMetrics(
        String(txt || ''),
        parseFontPx(ctx.font),
        String(ctx.textAlign || 'left').toLowerCase()
      ),
  };

  return {
    ctx,
    getDrawCalls: () => drawCalls,
    getFrameAudit: () => ({
      texts: [...texts],
      cards: [...cards],
      nonFiniteError,
      contentSpanY:
        boundsTracker.maxY > boundsTracker.minY
          ? (boundsTracker.maxY - boundsTracker.minY) / Math.max(1, height)
          : 0,
    }),
    resetFrame: () => {
      drawCalls = 0;
      matrix = [1, 0, 0, 1, 0, 0];
      stack.length = 0;
      texts.length = 0;
      cards.length = 0;
      nonFiniteError = null;
      boundsTracker.minY = Infinity;
      boundsTracker.maxY = -Infinity;
      resetPathTracker();
      ctx.globalAlpha = 1;
      ctx.font = '700 24px Inter';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    },
  };
}

function inspectFrameLayout(params: {
  t: number;
  width: number;
  height: number;
  texts: TrackedTextDraw[];
  cards: TrackedCardRect[];
  contentSpanY: number;
  isPortrait: boolean;
}): { errors: string[]; warnings: string[] } {
  const { t, width, height, texts, cards, contentSpanY, isPortrait } = params;
  const errors: string[] = [];
  const warnings: string[] = [];
  const minEdgeX = Math.max(2, Math.min(12, Math.round(width * 0.015)));
  const softSafeX = Math.round(width * 0.05);

  const visibleTexts = texts.filter((td) => td.alpha >= 0.45);

  for (const td of visibleTexts) {
    const snippet = td.text.slice(0, 28);
    if (td.left < 1 || td.right > width - 1 || td.top < 1 || td.bottom > height - 1) {
      errors.push(
        `Text overflow at t=${t.toFixed(2)}s ("${snippet}"): bounds [${Math.round(td.left)}..${Math.round(td.right)}, ${Math.round(td.top)}..${Math.round(td.bottom)}] exceed ${width}x${height} canvas.`
      );
      break;
    }

    if (td.alpha >= 0.65 && (td.left < minEdgeX || td.right > width - minEdgeX)) {
      errors.push(
        `Text grazes canvas edge at t=${t.toFixed(2)}s ("${snippet}"): x=[${Math.round(td.left)}..${Math.round(td.right)}] on ${width}w.`
      );
      break;
    }

    if (td.alpha >= 0.65 && (td.left < softSafeX || td.right > width - softSafeX)) {
      warnings.push(
        `Text is close to side margin at t=${t.toFixed(2)}s ("${snippet}"): x=[${Math.round(td.left)}..${Math.round(td.right)}].`
      );
    }

    // Check enclosing card internal padding & containment
    const tcx = (td.left + td.right) / 2;
    const tcy = (td.top + td.bottom) / 2;
    const tw = td.right - td.left;
    let enclosing: TrackedCardRect | null = null;
    for (const c of cards) {
      if (c.h < td.fontSize * 1.4 || tw > c.w * 1.15) continue;
      if (tcx >= c.x - 14 && tcx <= c.x + c.w + 14 && tcy >= c.y - 6 && tcy <= c.y + c.h + 6) {
        if (!enclosing || c.w * c.h < enclosing.w * enclosing.h) {
          enclosing = c;
        }
      }
    }
    if (enclosing && td.alpha >= 0.55) {
      const minPadX = enclosing.w >= 140 ? Math.min(8, Math.round(enclosing.w * 0.025)) : 2;
      if (
        td.left < enclosing.x + minPadX ||
        td.right > enclosing.x + enclosing.w - minPadX ||
        td.top < enclosing.y + 2 ||
        td.bottom > enclosing.y + enclosing.h - 2
      ) {
        errors.push(
          `Text violates card padding at t=${t.toFixed(2)}s ("${snippet}"): text [${Math.round(td.left)}..${Math.round(td.right)}] inside card [${Math.round(enclosing.x)}..${Math.round(enclosing.x + enclosing.w)}].`
        );
        break;
      }
    }
  }

  // Check severe text-to-text bounding box overlap at the same timestamp
  const overlapCandidates = visibleTexts.filter((td) => td.alpha >= 0.55);
  outer: for (let i = 0; i < overlapCandidates.length; i++) {
    const a = overlapCandidates[i];
    const wa = Math.max(1, a.right - a.left);
    const ha = Math.max(1, a.bottom - a.top);
    for (let j = i + 1; j < overlapCandidates.length; j++) {
      const b = overlapCandidates[j];
      const wb = Math.max(1, b.right - b.left);
      const hb = Math.max(1, b.bottom - b.top);
      const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ix > 8 && iy > 4) {
        const minW = Math.min(wa, wb);
        const minH = Math.min(ha, hb);
        const minArea = Math.min(wa * ha, wb * hb);
        if (ix > minW * 0.25 && iy > minH * 0.35 && ix * iy > minArea * 0.25) {
          errors.push(
            `Overlapping text at t=${t.toFixed(2)}s: "${a.text.slice(0, 20)}" collides with "${b.text.slice(0, 20)}".`
          );
          break outer;
        }
      }
    }
  }

  if (isPortrait && texts.length > 0 && contentSpanY > 0 && contentSpanY < 0.25) {
    warnings.push(
      `Low vertical layout coverage at t=${t.toFixed(2)}s (${Math.round(contentSpanY * 100)}% of frame height).`
    );
  }

  return { errors, warnings };
}

/**
 * Validates and dry-run executes generated video code across multiple timestamps
 * (fixed progression samples plus any planned scene midpoints) using the exact shared runtime API.
 * Catches runtime errors, blank frames, text overflow, card-padding violations, and text overlap
 * BEFORE accepting generated code.
 */
export function runHeadlessCodeSmokeTest(params: {
  code: string;
  meta: Pick<
    GeneratedVideoCode['meta'],
    'title' | 'aspect' | 'width' | 'height' | 'fps' | 'totalDuration' | 'language' | 'timeline'
  > & {
    palette?: string[];
    lowEndMode?: boolean;
  };
  sceneMidpoints?: number[];
  transitionSamples?: number[];
}): HeadlessSmokeTestResult {
  const validation = validateGeneratedVideoCode(params.code);
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.errors,
      framesTested: 0,
      drawCallsObserved: 0,
    };
  }

  if (validation.mode === '3d') {
    try {
      const check3D = new Function(
        '__createApiSource',
        '__timeline',
        'window', 'document', 'globalThis', 'self', 'top', 'parent', 'frames', 'opener',
        'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'navigator', 'location',
        'history', 'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore',
        'importScripts', 'Function', 'eval', 'setTimeout', 'setInterval', 'setImmediate',
        'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
        'postMessage', 'MessageChannel', 'MessagePort', 'Worker', 'SharedWorker', 'ServiceWorker', 'BroadcastChannel',
        'Reflect', 'Proxy', 'WeakRef', 'FinalizationRegistry',
        'alert', 'confirm', 'prompt', 'open', 'close', 'print', 'crypto', 'Atomics', 'SharedArrayBuffer', 'WebAssembly',
        'WebGLRenderingContext', 'WebGL2RenderingContext', 'HTMLCanvasElement', 'OffscreenCanvas',
        SANDBOX_RUNTIME_API_SOURCE +
          '\nvar api = createVideoRuntimeApi(__timeline);\n' +
          'var __setupCount = 0;\n' +
          'Object.defineProperty(api, "three", { value: Object.freeze({ THREE: Object.freeze({}), scene: {}, camera: {}, setup: function(fn) { if (typeof fn === "function") __setupCount += 1; }, useRoomEnvironment: function() { return null; } }), writable: false, enumerable: true, configurable: false });\n' +
          'return (function() {\n' +
          '  "use strict";\n' +
          validation.sanitizedCode +
          '\n  var hasPair = (typeof setup3D === "function" && typeof update3D === "function") || (__setupCount > 0 && (typeof update === "function" || typeof update3D === "function"));\n' +
          '  if (!hasPair) {\n' +
          '    throw new Error("3D code must define setup3D/update3D or api.three.setup with update.");\n' +
          '  }\n' +
          '  return true;\n' +
          '})();'
      );
      check3D(SANDBOX_RUNTIME_API_SOURCE, params.meta.timeline ?? null);
    } catch (err) {
      if (err instanceof Error && err.name === 'EvalError') {
        return { ok: true, errors: [], framesTested: 0, drawCallsObserved: 0 };
      }
      return {
        ok: false,
        errors: [err instanceof Error ? `3D compile error: ${err.message}` : String(err)],
        framesTested: 0,
        drawCallsObserved: 0,
      };
    }
    return { ok: true, errors: [], framesTested: 0, drawCallsObserved: 0 };
  }

  let factory: ((...args: unknown[]) => unknown) | null = null;
  try {
    factory = new Function(
      '__createApiSource',
      '__timeline',
      '__math',
      '__date',
      'window',
      'document',
      'globalThis',
      'self',
      'top',
      'parent',
      'frames',
      'opener',
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'EventSource',
      'navigator',
      'location',
      'history',
      'localStorage',
      'sessionStorage',
      'indexedDB',
      'caches',
      'cookieStore',
      'importScripts',
      'Function',
      'eval',
      'setTimeout',
      'setInterval',
      'setImmediate',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'queueMicrotask',
      'postMessage',
      'MessageChannel',
      'MessagePort',
      'Worker',
      'SharedWorker',
      'ServiceWorker',
      'BroadcastChannel',
      'Reflect',
      'Proxy',
      'WeakRef',
      'FinalizationRegistry',
      'alert',
      'confirm',
      'prompt',
      'open',
      'close',
      'print',
      'crypto',
      'Atomics',
      'SharedArrayBuffer',
      'WebAssembly',
      'Math',
      'Date',
      SANDBOX_RUNTIME_API_SOURCE +
        '\nvar api = createVideoRuntimeApi(__timeline);\n' +
        'return (function() {\n' +
        '  "use strict";\n' +
        validation.sanitizedCode +
        '\n  if (typeof renderFrame !== "function") {\n' +
        '    throw new Error("renderFrame function was not defined.");\n' +
        '  }\n' +
        '  return { renderFrame: renderFrame, api: api };\n' +
        '})();'
    ) as (...args: unknown[]) => unknown;
  } catch (err) {
    if (err instanceof Error && err.name === 'EvalError') {
      // Host CSP disallows new Function on parent; allow sandboxed iframe to run final compile check
      return { ok: true, errors: [], framesTested: 0, drawCallsObserved: 0 };
    }
    return {
      ok: false,
      errors: [err instanceof Error ? `Compile error: ${err.message}` : String(err)],
      framesTested: 0,
      drawCallsObserved: 0,
    };
  }

  let currentT = 0;
  let currentFrame = 0;
  let seedCounter = 0;

  let runtimeApi: { rand: (s: number) => number } | null = null;
  const mockMath = Object.create(Math) as Math;
  Object.defineProperty(mockMath, 'random', {
    value: () => {
      seedCounter += 1;
      return runtimeApi ? runtimeApi.rand(currentFrame * 10007 + seedCounter * 7919) : 0.5;
    },
    writable: false,
  });

  const MockDate = function (this: unknown, ...args: unknown[]) {
    if (args.length === 0) return new Date(Math.round(currentT * 1000));
    return new (Date as unknown as { new (...a: unknown[]): Date })(...args);
  } as unknown as DateConstructor;
  MockDate.now = () => Math.round(currentT * 1000);
  MockDate.UTC = Date.UTC;
  MockDate.parse = Date.parse;

  let compiled: {
    renderFrame: (ctx: unknown, state: unknown, api: unknown) => void;
    api: {
      rand: (s: number) => number;
    };
  };

  try {
    compiled = factory(
      SANDBOX_RUNTIME_API_SOURCE,
      params.meta.timeline ?? null,
      mockMath,
      MockDate,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      mockMath,
      MockDate
    ) as typeof compiled;
    runtimeApi = compiled.api;
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? `Initialization error: ${err.message}` : String(err)],
      framesTested: 0,
      drawCallsObserved: 0,
    };
  }

  const dur = Math.max(1, params.meta.totalDuration || 30);
  const fps = params.meta.fps || 30;
  const baseTimes = [0, dur * 0.25, dur * 0.5, dur * 0.8, Math.max(0, dur - 0.05)];
  const extraTimes = (params.sceneMidpoints ?? [])
    .filter((t) => Number.isFinite(t) && t >= 0 && t <= dur)
    .slice(0, 8);
  const transTimes = (params.transitionSamples ?? [])
    .filter((t) => Number.isFinite(t) && t >= 0 && t <= dur)
    .slice(0, 4);
  const sampleSet = new Set<number>();
  for (const t of [...baseTimes, ...extraTimes, ...transTimes]) {
    sampleSet.add(Number(t.toFixed(2)));
  }
  const sampleTimes = Array.from(sampleSet).sort((a, b) => a - b).slice(0, 16);

  const mockSurface = createTrackingMockContext(params.meta.width, params.meta.height);
  let totalDraws = 0;
  let tested = 0;
  const layoutErrors: string[] = [];
  const layoutWarnings: string[] = [];
  const isPortrait = params.meta.width < params.meta.height;

  for (const t of sampleTimes) {
    currentT = t;
    currentFrame = Math.floor(t * fps);
    seedCounter = 0;
    mockSurface.resetFrame();

    try {
      compiled.renderFrame(
        mockSurface.ctx,
        {
          t,
          duration: dur,
          progress: Math.min(1, Math.max(0, t / dur)),
          width: params.meta.width,
          height: params.meta.height,
          fps,
          frame: currentFrame,
          aspect: params.meta.aspect,
          language: params.meta.language,
          title: params.meta.title,
          images: Object.freeze({}),
        },
        compiled.api
      );
      tested += 1;
      const frameDraws = mockSurface.getDrawCalls();
      totalDraws += frameDraws;

      if (frameDraws < 1) {
        layoutErrors.push(`Blank frame at t=${t.toFixed(2)}s (zero draw calls).`);
        break;
      }

      const audit = mockSurface.getFrameAudit();
      if (audit.nonFiniteError) {
        layoutErrors.push(`At t=${t.toFixed(2)}s: ${audit.nonFiniteError}`);
        break;
      }

      const inspection = inspectFrameLayout({
        t,
        width: params.meta.width,
        height: params.meta.height,
        texts: audit.texts,
        cards: audit.cards,
        contentSpanY: audit.contentSpanY,
        isPortrait,
      });
      if (inspection.errors.length > 0) {
        layoutErrors.push(...inspection.errors);
        break;
      }
      if (inspection.warnings.length > 0) {
        layoutWarnings.push(inspection.warnings[0]);
      }
    } catch (err) {
      return {
        ok: false,
        errors: [
          `Runtime error at t=${t.toFixed(2)}s: ${err instanceof Error ? err.message : String(err)}`,
        ],
        framesTested: tested,
        drawCallsObserved: totalDraws,
      };
    }
  }

  if (layoutErrors.length > 0) {
    return {
      ok: false,
      errors: layoutErrors.slice(0, 4),
      warnings: Array.from(new Set(layoutWarnings)).slice(0, 6),
      framesTested: tested,
      drawCallsObserved: totalDraws,
    };
  }

  if (totalDraws < sampleTimes.length * 2) {
    return {
      ok: false,
      errors: ['Generated renderFrame produced too few canvas draw calls (likely blank output).'],
      framesTested: tested,
      drawCallsObserved: totalDraws,
    };
  }

  return {
    ok: true,
    errors: [],
    warnings: Array.from(new Set(layoutWarnings)).slice(0, 6),
    framesTested: tested,
    drawCallsObserved: totalDraws,
  };
}
