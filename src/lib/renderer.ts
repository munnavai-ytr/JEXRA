import {
  AnimationPreset,
  EasingType,
  SceneDocument,
  SceneItem,
  SceneLayer,
} from '@/lib/sceneSchema';

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
export type AnyCanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type AnyImageSource = HTMLImageElement | ImageBitmap;

export interface RendererOptions {
  images?: Map<string, AnyImageSource>;
  cache?: RendererCache;
}

interface ParticleSeed {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  alpha: number;
}

interface WrappedLayout {
  fontSize: number;
  lines: string[];
  lineHeight: number;
}

export interface RendererCache {
  offscreenA: AnyCanvas | null;
  offscreenCtxA: AnyCanvasContext | null;
  offscreenB: AnyCanvas | null;
  offscreenCtxB: AnyCanvasContext | null;
  gradients: Map<string, CanvasGradient>;
  particles: Map<string, ParticleSeed[]>;
  textLayouts: Map<string, WrappedLayout>;
  resolvedFontStack: string;
}

export function createRendererCache(): RendererCache {
  return {
    offscreenA: null,
    offscreenCtxA: null,
    offscreenB: null,
    offscreenCtxB: null,
    gradients: new Map(),
    particles: new Map(),
    textLayouts: new Map(),
    resolvedFontStack: '',
  };
}

const defaultCache = createRendererCache();

// Deterministic string hash -> 32-bit unsigned integer
function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Deterministic PRNG (Mulberry32)
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function applyEasing(t: number, easing: EasingType): number {
  const x = clamp01(t);
  switch (easing) {
    case 'linear':
      return x;
    case 'easeOut':
      return 1 - Math.pow(1 - x, 3);
    case 'easeInOut':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'backOut': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
  }
}

function getFontStackFromDOM(primaryFont?: string): string {
  const families = [
    primaryFont && primaryFont !== 'Inter' ? `'${primaryFont}'` : '',
    "'Inter'",
    "'Noto Sans Bengali'",
    "'Noto Sans Devanagari'",
    "'Apple Color Emoji'",
    "'Segoe UI Emoji'",
    "'Noto Color Emoji'",
    'sans-serif',
  ].filter(Boolean);

  return families.join(', ');
}

let fontsLoadPromise: Promise<void> | null = null;

export function ensureRendererFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return Promise.resolve();
  }
  if (fontsLoadPromise) return fontsLoadPromise;

  const stack = getFontStackFromDOM();
  defaultCache.resolvedFontStack = stack;

  fontsLoadPromise = Promise.allSettled([
    document.fonts.load(`400 32px 'Inter'`, 'Hello'),
    document.fonts.load(`700 32px 'Inter'`, 'Hello'),
    document.fonts.load(`400 32px 'Noto Sans Bengali'`, 'বাংলা'),
    document.fonts.load(`700 32px 'Noto Sans Bengali'`, 'বাংলা'),
    document.fonts.load(`400 32px 'Noto Sans Devanagari'`, 'हिन्दी'),
    document.fonts.load(`700 32px 'Noto Sans Devanagari'`, 'हिन्दी'),
    document.fonts.ready,
  ]).then(() => {
    defaultCache.resolvedFontStack = getFontStackFromDOM();
  });

  return fontsLoadPromise;
}

export function collectSceneImageIds(doc: SceneDocument): string[] {
  const ids = new Set<string>();
  for (const scene of doc.scenes) {
    if (scene.background.type === 'image' && scene.background.imageId) {
      ids.add(scene.background.imageId);
    }
    for (const layer of scene.layers) {
      if (layer.type === 'image' && layer.imageId) {
        ids.add(layer.imageId);
      }
    }
  }
  return Array.from(ids);
}

export async function preloadSceneImages(
  doc: SceneDocument,
  existing?: Map<string, AnyImageSource>
): Promise<Map<string, AnyImageSource>> {
  const map = existing ?? new Map<string, AnyImageSource>();
  const ids = collectSceneImageIds(doc);
  if (ids.length === 0) return map;

  const { loadUploadedImageBlob } = await import('@/lib/cryptoVault');

  await Promise.all(
    ids.map(async (id) => {
      if (map.has(id)) return;
      const stored = await loadUploadedImageBlob(id);
      if (!stored?.blob) return;

      const objectUrl = URL.createObjectURL(stored.blob);
      await new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(objectUrl);
          map.set(id, img);
          resolve();
        };
        img.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          resolve();
        };
        img.src = objectUrl;
      });
    })
  );

  return map;
}

export async function preloadSceneImageBitmaps(
  doc: SceneDocument
): Promise<Map<string, ImageBitmap>> {
  const map = new Map<string, ImageBitmap>();
  const ids = collectSceneImageIds(doc);
  if (ids.length === 0 || typeof createImageBitmap === 'undefined') return map;

  const { loadUploadedImageBlob } = await import('@/lib/cryptoVault');

  await Promise.all(
    ids.map(async (id) => {
      const stored = await loadUploadedImageBlob(id);
      if (!stored?.blob) return;
      try {
        const bmp = await createImageBitmap(stored.blob);
        map.set(id, bmp);
      } catch {
        // Ignore invalid image decode
      }
    })
  );

  return map;
}

function segmentGraphemes(text: string, language: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const SegmenterCtor = (
      Intl as unknown as {
        Segmenter: new (
          locale?: string,
          opts?: { granularity: 'grapheme' }
        ) => { segment: (input: string) => Iterable<{ segment: string }> };
      }
    ).Segmenter;
    const segmenter = new SegmenterCtor(language || 'en', { granularity: 'grapheme' });
    const out: string[] = [];
    for (const part of segmenter.segment(text)) {
      out.push(part.segment);
    }
    return out;
  }
  return Array.from(text);
}

function wrapTextLines(
  ctx: AnyCanvasContext,
  text: string,
  maxWidthPx: number,
  language: string
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }

    const words = para.split(/(\s+)/);
    let currentLine = '';

    for (const token of words) {
      const candidate = currentLine + token;
      if (ctx.measureText(candidate.trimEnd()).width <= maxWidthPx) {
        currentLine = candidate;
      } else {
        if (currentLine.trim()) {
          lines.push(currentLine.trimEnd());
          currentLine = token.trimStart();
        } else {
          // Single long word / emoji / unspaced script run -> split by grapheme
          const graphemes = segmentGraphemes(token.trim(), language);
          let chunk = '';
          for (const g of graphemes) {
            if (ctx.measureText(chunk + g).width > maxWidthPx && chunk.length > 0) {
              lines.push(chunk);
              chunk = g;
            } else {
              chunk += g;
            }
          }
          currentLine = chunk;
        }
      }
    }

    if (currentLine.trim()) {
      lines.push(currentLine.trimEnd());
    }
  }

  return lines.length > 0 ? lines : [''];
}

function computeFittedTextLayout(
  ctx: AnyCanvasContext,
  cache: RendererCache,
  cacheKey: string,
  text: string,
  baseFontPx: number,
  fontWeight: string,
  fontFamily: string,
  maxWidthPx: number,
  maxHeightPx: number,
  language: string
): WrappedLayout {
  const cached = cache.textLayouts.get(cacheKey);
  if (cached) return cached;

  let fontSize = baseFontPx;
  let lines: string[] = [];
  let lineHeight = fontSize * 1.24;
  const minFont = Math.max(12, Math.round(baseFontPx * 0.45));

  for (let step = 0; step < 12; step++) {
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    lines = wrapTextLines(ctx, text, maxWidthPx, language);
    lineHeight = fontSize * 1.24;
    const totalH = lines.length * lineHeight;
    if (totalH <= maxHeightPx || fontSize <= minFont) {
      break;
    }
    fontSize = Math.max(minFont, Math.round(fontSize * 0.88));
  }

  const result: WrappedLayout = { fontSize, lines, lineHeight };
  if (cache.textLayouts.size > 300) {
    cache.textLayouts.clear();
  }
  cache.textLayouts.set(cacheKey, result);
  return result;
}

function getOrCreateGradient(
  ctx: AnyCanvasContext,
  cache: RendererCache,
  colors: string[],
  angleDeg: number,
  width: number,
  height: number
): CanvasGradient {
  const key = `${width}x${height}:${Math.round(angleDeg)}:${colors.join('|')}`;
  const existing = cache.gradients.get(key);
  if (existing) return existing;

  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const cx = width / 2;
  const cy = height / 2;
  const halfLen = (Math.abs(width * Math.cos(rad)) + Math.abs(height * Math.sin(rad))) / 2;
  const x0 = cx - Math.cos(rad) * halfLen;
  const y0 = cy - Math.sin(rad) * halfLen;
  const x1 = cx + Math.cos(rad) * halfLen;
  const y1 = cy + Math.sin(rad) * halfLen;

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  const stops = colors.length >= 2 ? colors : [colors[0] || '#09090b', '#18181f'];
  stops.forEach((col, i) => {
    grad.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), col);
  });

  if (cache.gradients.size > 80) {
    cache.gradients.clear();
  }
  cache.gradients.set(key, grad);
  return grad;
}

function getOrCreateParticles(cache: RendererCache, layerId: string): ParticleSeed[] {
  const existing = cache.particles.get(layerId);
  if (existing) return existing;

  const rand = mulberry32(hashString(layerId));
  const count = 26;
  const arr: ParticleSeed[] = [];
  for (let i = 0; i < count; i++) {
    arr.push({
      x: rand(),
      y: rand(),
      r: 0.0025 + rand() * 0.006,
      vx: (rand() - 0.5) * 0.04,
      vy: -0.02 - rand() * 0.05,
      phase: rand() * Math.PI * 2,
      alpha: 0.25 + rand() * 0.65,
    });
  }
  cache.particles.set(layerId, arr);
  return arr;
}

function drawCoverImage(
  ctx: AnyCanvasContext,
  img: AnyImageSource,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const iw = ('naturalWidth' in img ? img.naturalWidth : img.width) || img.width || 1;
  const ih = ('naturalHeight' in img ? img.naturalHeight : img.height) || img.height || 1;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawRoundedRectPath(
  ctx: AnyCanvasContext,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
  } else {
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
}

interface LayerAnimTransform {
  opacity: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  rotation: number;
  typewriterProgress: number;
}

function evaluateAnimations(
  layer: SceneLayer,
  localTime: number,
  width: number,
  height: number
): LayerAnimTransform {
  let opacity = 1;
  let offsetX = 0;
  let offsetY = 0;
  let scale = 1;
  let rotation = 0;
  let typewriterProgress = 1;

  for (const anim of layer.animations) {
    const tRaw = (localTime - anim.start) / Math.max(0.05, anim.duration);
    const p = applyEasing(tRaw, anim.easing);

    switch (anim.preset as AnimationPreset) {
      case 'fadeIn':
        opacity *= p;
        break;
      case 'fadeOut':
        opacity *= 1 - p;
        break;
      case 'slideUp':
        opacity *= Math.min(1, p * 1.4);
        offsetY += (1 - p) * height * 0.08;
        break;
      case 'slideLeft':
        opacity *= Math.min(1, p * 1.4);
        offsetX += (1 - p) * width * 0.1;
        break;
      case 'zoomIn':
        opacity *= Math.min(1, p * 1.4);
        scale *= 0.72 + 0.28 * p;
        break;
      case 'popIn':
        opacity *= Math.min(1, p * 1.5);
        scale *= 0.4 + 0.6 * p;
        break;
      case 'typewriter':
        typewriterProgress = Math.min(typewriterProgress, clamp01(tRaw));
        break;
      case 'float': {
        const dt = Math.max(0, localTime - anim.start);
        offsetY += Math.sin(dt * 2.2) * height * 0.015;
        break;
      }
      case 'pulse': {
        const dt = Math.max(0, localTime - anim.start);
        scale *= 1 + Math.sin(dt * 3.1) * 0.045;
        break;
      }
      case 'spin': {
        const dt = Math.max(0, localTime - anim.start);
        rotation += (dt / Math.max(0.5, anim.duration)) * Math.PI * 2;
        break;
      }
    }
  }

  return { opacity, offsetX, offsetY, scale, rotation, typewriterProgress };
}

function getAnchorOffsets(
  anchor: SceneLayer['anchor'],
  boxW: number,
  boxH: number
): { ox: number; oy: number } {
  switch (anchor) {
    case 'topLeft':
      return { ox: 0, oy: 0 };
    case 'topCenter':
      return { ox: -boxW / 2, oy: 0 };
    case 'topRight':
      return { ox: -boxW, oy: 0 };
    case 'bottomLeft':
      return { ox: 0, oy: -boxH };
    case 'bottomCenter':
      return { ox: -boxW / 2, oy: -boxH };
    case 'bottomRight':
      return { ox: -boxW, oy: -boxH };
    case 'center':
    default:
      return { ox: -boxW / 2, oy: -boxH / 2 };
  }
}

function renderSingleScene(
  ctx: AnyCanvasContext,
  scene: SceneItem,
  localTime: number,
  width: number,
  height: number,
  language: string,
  fontFamily: string,
  palette: string[],
  images: Map<string, AnyImageSource> | undefined,
  cache: RendererCache
) {
  // 1. Background
  const bg = scene.background;
  if (bg.type === 'image' && bg.imageId && images?.has(bg.imageId)) {
    const img = images.get(bg.imageId)!;
    drawCoverImage(ctx, img, 0, 0, width, height);
    // Subtle contrast scrim so foreground typography remains legible
    ctx.fillStyle = 'rgba(9, 9, 11, 0.42)';
    ctx.fillRect(0, 0, width, height);
  } else if (bg.type === 'solid') {
    ctx.fillStyle = bg.colors[0] || '#09090b';
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.fillStyle = getOrCreateGradient(
      ctx,
      cache,
      bg.colors,
      bg.angle ?? 135,
      width,
      height
    );
    ctx.fillRect(0, 0, width, height);
  }

  const shortSide = Math.min(width, height);
  const scaleFactor = shortSide / 1080;

  // 2. Layers
  for (const layer of scene.layers) {
    const lStart = layer.start ?? 0;
    const lEnd = layer.end ?? scene.duration;
    if (localTime < lStart || localTime > lEnd) continue;

    const anim = evaluateAnimations(layer, localTime, width, height);
    if (anim.opacity <= 0.005) continue;

    const px = layer.x * width + anim.offsetX;
    const py = layer.y * height + anim.offsetY;

    ctx.save();
    ctx.globalAlpha = clamp01(anim.opacity);
    ctx.translate(px, py);
    if (anim.rotation !== 0) ctx.rotate(anim.rotation);
    if (anim.scale !== 1) ctx.scale(anim.scale, anim.scale);

    if (layer.type === 'particles') {
      const seeds = getOrCreateParticles(cache, layer.id);
      ctx.fillStyle = layer.color || layer.fill || palette[1] || '#F5C451';
      for (const p of seeds) {
        const dx = ((p.x + p.vx * localTime) % 1 + 1) % 1;
        const dy = ((p.y + p.vy * localTime) % 1 + 1) % 1;
        const twinkle = 0.55 + 0.45 * Math.sin(localTime * 2.4 + p.phase);
        ctx.globalAlpha = clamp01(anim.opacity * p.alpha * twinkle);
        ctx.beginPath();
        ctx.arc((dx - layer.x) * width, (dy - layer.y) * height, p.r * shortSide, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    if (layer.type === 'line') {
      const lineW = (layer.w ?? 0.35) * width;
      const lineH = Math.max(2, (layer.h ?? 0.004) * height);
      const { ox, oy } = getAnchorOffsets(layer.anchor, lineW, lineH);
      ctx.fillStyle = layer.fill || layer.stroke || layer.color || palette[1] || '#F5C451';
      drawRoundedRectPath(ctx, ox, oy, lineW, lineH, lineH / 2);
      ctx.fill();
      ctx.restore();
      continue;
    }

    if (layer.type === 'shape') {
      const sw = (layer.w ?? 0.3) * width;
      const sh = (layer.h ?? 0.16) * height;
      const { ox, oy } = getAnchorOffsets(layer.anchor, sw, sh);
      const shapeKind = layer.shape || 'roundRect';

      if (shapeKind === 'circle') {
        const radius = Math.min(sw, sh) / 2;
        ctx.beginPath();
        ctx.arc(ox + sw / 2, oy + sh / 2, radius, 0, Math.PI * 2);
      } else if (shapeKind === 'rect') {
        ctx.beginPath();
        ctx.rect(ox, oy, sw, sh);
      } else {
        const rPx = (layer.radius ?? 24) * scaleFactor;
        drawRoundedRectPath(ctx, ox, oy, sw, sh, rPx);
      }

      if (layer.fill) {
        ctx.fillStyle = layer.fill;
        ctx.fill();
      }
      if (layer.stroke) {
        ctx.strokeStyle = layer.stroke;
        ctx.lineWidth = Math.max(1.5, 3 * scaleFactor);
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }

    if (layer.type === 'image') {
      const iw = (layer.w ?? 0.6) * width;
      const ih = (layer.h ?? 0.45) * height;
      const { ox, oy } = getAnchorOffsets(layer.anchor, iw, ih);
      const rPx = (layer.radius ?? 24) * scaleFactor;

      drawRoundedRectPath(ctx, ox, oy, iw, ih, rPx);
      ctx.clip();

      const img = layer.imageId ? images?.get(layer.imageId) : undefined;
      if (img) {
        drawCoverImage(ctx, img, ox, oy, iw, ih);
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(ox, oy, iw, ih);
      }
      ctx.restore();
      continue;
    }

    if (layer.type === 'text' && layer.text) {
      const baseFontPx = Math.max(14, (layer.fontSize ?? 48) * scaleFactor);
      const fontWeight = String(layer.fontWeight ?? '600');
      const maxWidthPx = Math.max(80, (layer.maxWidth ?? 0.84) * width);
      const maxHeightPx = height * 0.72;
      const layoutKey = `${layer.id}:${width}x${height}:${fontWeight}:${baseFontPx}:${maxWidthPx}:${layer.text}`;

      const layout = computeFittedTextLayout(
        ctx,
        cache,
        layoutKey,
        layer.text,
        baseFontPx,
        fontWeight,
        fontFamily,
        maxWidthPx,
        maxHeightPx,
        language
      );

      let visibleLines = layout.lines;
      if (anim.typewriterProgress < 1) {
        const fullText = layout.lines.join('\n');
        const graphemes = segmentGraphemes(fullText, language);
        const visibleCount = Math.floor(graphemes.length * anim.typewriterProgress);
        visibleLines = graphemes.slice(0, visibleCount).join('').split('\n');
      }

      const align = layer.align || 'center';
      const totalBlockH = layout.lines.length * layout.lineHeight;
      const { ox, oy } = getAnchorOffsets(layer.anchor, maxWidthPx, totalBlockH);

      ctx.font = `${fontWeight} ${layout.fontSize}px ${fontFamily}`;
      ctx.fillStyle = layer.color || palette[3] || '#F8FAFC';
      ctx.textBaseline = 'top';
      ctx.textAlign = align;

      // Subtle text shadow for legibility over gradients/images
      ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
      ctx.shadowBlur = Math.max(2, 8 * scaleFactor);
      ctx.shadowOffsetY = Math.max(1, 2 * scaleFactor);

      const drawX =
        align === 'left'
          ? ox
          : align === 'right'
            ? ox + maxWidthPx
            : ox + maxWidthPx / 2;

      for (let li = 0; li < visibleLines.length; li++) {
        ctx.fillText(visibleLines[li], drawX, oy + li * layout.lineHeight);
      }

      ctx.restore();
      continue;
    }

    ctx.restore();
  }
}

function createOffscreenSurface(width: number, height: number): {
  canvas: AnyCanvas;
  ctx: AnyCanvasContext | null;
} | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, ctx: canvas.getContext('2d') };
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return { canvas, ctx: canvas.getContext('2d') };
  }
  return null;
}

function getOffscreenPair(cache: RendererCache, width: number, height: number) {
  if (!cache.offscreenA) {
    const surf = createOffscreenSurface(width, height);
    if (!surf) return null;
    cache.offscreenA = surf.canvas;
    cache.offscreenCtxA = surf.ctx;
  }
  if (!cache.offscreenB) {
    const surf = createOffscreenSurface(width, height);
    if (!surf) return null;
    cache.offscreenB = surf.canvas;
    cache.offscreenCtxB = surf.ctx;
  }

  if (cache.offscreenA.width !== width || cache.offscreenA.height !== height) {
    cache.offscreenA.width = width;
    cache.offscreenA.height = height;
  }
  if (cache.offscreenB.width !== width || cache.offscreenB.height !== height) {
    cache.offscreenB.width = width;
    cache.offscreenB.height = height;
  }

  if (!cache.offscreenCtxA || !cache.offscreenCtxB) return null;
  return {
    canvasA: cache.offscreenA,
    ctxA: cache.offscreenCtxA,
    canvasB: cache.offscreenB,
    ctxB: cache.offscreenCtxB,
  };
}

/**
 * Pure deterministic frame renderer.
 * Same (ctx, sceneDoc, timeSec, width, height) always renders the exact same pixels.
 * Compatible with both HTMLCanvasElement and OffscreenCanvas in Web Workers.
 */
export function renderFrame(
  ctx: AnyCanvasContext,
  sceneDoc: SceneDocument,
  timeSec: number,
  width: number,
  height: number,
  options: RendererOptions = {}
): void {
  const cache = options.cache ?? defaultCache;
  if (!cache.resolvedFontStack) {
    cache.resolvedFontStack = getFontStackFromDOM(sceneDoc.meta.fontFamily);
  }
  const fontStack = cache.resolvedFontStack;
  const scenes = sceneDoc.scenes;
  if (scenes.length === 0) {
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const totalDur = Math.max(
    0.1,
    scenes.reduce((acc, s) => acc + s.duration, 0)
  );
  const clampedTime = Math.min(Math.max(0, timeSec), totalDur - 0.0001);

  let cursor = 0;
  let activeIdx = scenes.length - 1;
  let localTime = 0;

  for (let i = 0; i < scenes.length; i++) {
    const dur = scenes[i].duration;
    if (clampedTime < cursor + dur || i === scenes.length - 1) {
      activeIdx = i;
      localTime = Math.min(dur, Math.max(0, clampedTime - cursor));
      break;
    }
    cursor += dur;
  }

  const currentScene = scenes[activeIdx];
  const nextScene = activeIdx < scenes.length - 1 ? scenes[activeIdx + 1] : null;
  const transType = currentScene.transitionOut?.type ?? 'none';
  const transDur =
    nextScene && transType !== 'none'
      ? Math.min(currentScene.duration * 0.4, currentScene.transitionOut?.duration ?? 0.45)
      : 0;

  const inTransition = Boolean(
    nextScene && transDur > 0 && localTime >= currentScene.duration - transDur
  );

  ctx.clearRect(0, 0, width, height);

  if (!inTransition || !nextScene) {
    renderSingleScene(
      ctx,
      currentScene,
      localTime,
      width,
      height,
      sceneDoc.meta.language,
      fontStack,
      sceneDoc.meta.palette,
      options.images,
      cache
    );
    return;
  }

  const rawProgress = (localTime - (currentScene.duration - transDur)) / transDur;
  const progress = applyEasing(rawProgress, 'easeInOut');
  const nextLocalTime = rawProgress * Math.min(0.4, nextScene.duration * 0.25);

  const offscreen = getOffscreenPair(cache, width, height);
  if (!offscreen) {
    renderSingleScene(
      ctx,
      currentScene,
      localTime,
      width,
      height,
      sceneDoc.meta.language,
      fontStack,
      sceneDoc.meta.palette,
      options.images,
      cache
    );
    return;
  }

  offscreen.ctxA.clearRect(0, 0, width, height);
  renderSingleScene(
    offscreen.ctxA,
    currentScene,
    localTime,
    width,
    height,
    sceneDoc.meta.language,
    fontStack,
    sceneDoc.meta.palette,
    options.images,
    cache
  );

  offscreen.ctxB.clearRect(0, 0, width, height);
  renderSingleScene(
    offscreen.ctxB,
    nextScene,
    nextLocalTime,
    width,
    height,
    sceneDoc.meta.language,
    fontStack,
    sceneDoc.meta.palette,
    options.images,
    cache
  );

  switch (transType) {
    case 'slide': {
      const offset = progress * width;
      ctx.drawImage(offscreen.canvasA, -offset, 0, width, height);
      ctx.drawImage(offscreen.canvasB, width - offset, 0, width, height);
      break;
    }
    case 'zoom': {
      const outScale = 1 + 0.12 * progress;
      ctx.save();
      ctx.globalAlpha = 1 - progress;
      ctx.translate(width / 2, height / 2);
      ctx.scale(outScale, outScale);
      ctx.drawImage(offscreen.canvasA, -width / 2, -height / 2, width, height);
      ctx.restore();

      const inScale = 0.92 + 0.08 * progress;
      ctx.save();
      ctx.globalAlpha = progress;
      ctx.translate(width / 2, height / 2);
      ctx.scale(inScale, inScale);
      ctx.drawImage(offscreen.canvasB, -width / 2, -height / 2, width, height);
      ctx.restore();
      break;
    }
    case 'wipe': {
      ctx.drawImage(offscreen.canvasA, 0, 0, width, height);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, width * progress, height);
      ctx.clip();
      ctx.drawImage(offscreen.canvasB, 0, 0, width, height);
      ctx.restore();
      break;
    }
    case 'fade':
    default: {
      ctx.save();
      ctx.globalAlpha = 1 - progress;
      ctx.drawImage(offscreen.canvasA, 0, 0, width, height);
      ctx.globalAlpha = progress;
      ctx.drawImage(offscreen.canvasB, 0, 0, width, height);
      ctx.restore();
      break;
    }
  }
}

export function getSceneStartTimes(sceneDoc: SceneDocument): number[] {
  const starts: number[] = [];
  let cursor = 0;
  for (const s of sceneDoc.scenes) {
    starts.push(cursor);
    cursor += s.duration;
  }
  return starts;
}

export async function renderSceneThumbnailDataUrl(
  sceneDoc: SceneDocument,
  maxDim = 260
): Promise<string | null> {
  if (typeof document === 'undefined') return null;

  await ensureRendererFontsLoaded();
  const images = await preloadSceneImages(sceneDoc);

  const srcW = Math.max(1, sceneDoc.meta.width);
  const srcH = Math.max(1, sceneDoc.meta.height);
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(64, Math.round(srcW * scale));
  const h = Math.max(64, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const firstScene = sceneDoc.scenes[0];
  const hasEntranceAnim = firstScene?.layers.some((layer) =>
    layer.animations.some(
      (a) =>
        a.start <= 0.15 &&
        (a.preset === 'fadeIn' ||
          a.preset === 'slideUp' ||
          a.preset === 'slideLeft' ||
          a.preset === 'zoomIn' ||
          a.preset === 'popIn' ||
          a.preset === 'typewriter')
    )
  );
  const sampleTime =
    firstScene && hasEntranceAnim ? Math.min(0.6, firstScene.duration * 0.35) : 0;

  renderFrame(ctx, sceneDoc, sampleTime, w, h, {
    images,
    cache: createRendererCache(),
  });

  try {
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return null;
  }
}
