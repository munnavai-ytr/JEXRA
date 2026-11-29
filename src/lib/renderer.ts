import {
  AnimationPreset,
  EasingType,
  SceneDocument,
  SceneItem,
  SceneLayer,
  TextRun,
} from '@/lib/sceneSchema';

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
export type AnyCanvasContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type AnyImageSource = HTMLImageElement | ImageBitmap;

export interface RendererOptions {
  images?: Map<string, AnyImageSource>;
  cache?: RendererCache;
  lowEndMode?: boolean;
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

interface StyledSegment {
  text: string;
  width: number;
  color?: string;
  weight?: number | string;
  bg?: string;
  isSpace: boolean;
  wordIndex: number;
}

interface StyledLine {
  segments: StyledSegment[];
  totalWidth: number;
}

interface StyledWrappedLayout {
  fontSize: number;
  lines: StyledLine[];
  lineHeight: number;
  totalWords: number;
}

export interface RendererCache {
  offscreenA: AnyCanvas | null;
  offscreenCtxA: AnyCanvasContext | null;
  offscreenB: AnyCanvas | null;
  offscreenCtxB: AnyCanvasContext | null;
  gradients: Map<string, CanvasGradient>;
  particles: Map<string, ParticleSeed[]>;
  textLayouts: Map<string, WrappedLayout>;
  styledLayouts: Map<string, StyledWrappedLayout>;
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
    styledLayouts: new Map(),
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
    "'Hind Siliguri'",
    "'Noto Sans Devanagari'",
    "'Noto Naskh Arabic'",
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
    document.fonts.load(`800 32px 'Inter'`, 'Hello'),
    document.fonts.load(`400 32px 'Noto Sans Bengali'`, 'বাংলা'),
    document.fonts.load(`700 32px 'Noto Sans Bengali'`, 'বাংলা'),
    document.fonts.load(`800 32px 'Noto Sans Bengali'`, 'বাংলা'),
    document.fonts.load(`700 32px 'Hind Siliguri'`, 'বাংলা'),
    document.fonts.load(`400 32px 'Noto Sans Devanagari'`, 'हिन्दी'),
    document.fonts.load(`700 32px 'Noto Sans Devanagari'`, 'हिन्दी'),
    document.fonts.load(`400 32px 'Noto Naskh Arabic'`, 'العربية'),
    document.fonts.load(`700 32px 'Noto Naskh Arabic'`, 'العربية'),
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

// ============================================================================
// COLOR UTILITIES
// ============================================================================

function hexToRgb(color: string): { r: number; g: number; b: number } | null {
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
      };
    }
  }
  const m = trimmed.match(/^rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) {
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) };
  }
  return null;
}

function colorWithAlpha(color: string, alpha: number): string {
  const rgb = hexToRgb(color);
  const a = clamp01(alpha);
  if (!rgb) return `rgba(245, 196, 81, ${a})`;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${a})`;
}

function isColorBright(color: string): boolean {
  const rgb = hexToRgb(color);
  if (!rgb) return false;
  const lum = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  return lum > 0.56;
}

// ============================================================================
// ORIGINAL 24x24 ICON PATHS (stroke style, round caps/joins)
// ============================================================================

const ICON_PATHS: Record<string, string> = {
  ear: 'M7 10a5 5 0 0 1 10 0c0 3-2 4.5-2.5 6.5a2.5 2.5 0 0 1-5 0M10 10.5a2 2 0 0 1 4 0c0 1.2-1.2 1.8-1.5 3',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM6 11a6 6 0 0 0 12 0M12 17v4M8 21h8',
  play: 'M7 5l12 7-12 7V5Z',
  star: 'M12 3l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.9l-5.4 2.9 1-6.1L3.2 9.4l6.1-.9L12 3Z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  cross: 'M6 6l12 12M18 6L6 18',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1.3 1.7 1.5 2.5h5c.2-.8.7-1.7 1.5-2.5A6 6 0 0 0 12 3Z',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18ZM12 7v5l3.5 2',
  book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H12v16H6.5A2.5 2.5 0 0 0 4 21V5.5ZM20 5.5A2.5 2.5 0 0 0 17.5 3H12v16h5.5A2.5 2.5 0 0 1 20 21V5.5Z',
  heart: 'M12 20s-7.5-4.7-7.5-10.2A4.3 4.3 0 0 1 12 6.8a4.3 4.3 0 0 1 7.5 3C19.5 15.3 12 20 12 20Z',
  lock: 'M6 11h12v9H6v-9ZM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11',
  moon: 'M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10Z',
  chart: 'M4 19h16M7 16v-4M12 16V8M17 16v-6',
  user: 'M12 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7ZM5.5 20a6.5 6.5 0 0 1 13 0',
  phone: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM11 18h2',
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18ZM3.5 12h17M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9s1.3-6.4 3.8-9Z',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  target: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18ZM12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9ZM12 11a1 1 0 1 0 0 2a1 1 0 0 0 0-2Z',
  trophy: 'M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v5M8.5 19h7',
  fire: 'M12 3c2.8 2.8 5 5.6 5 9a5 5 0 0 1-10 0c0-2.1.9-3.9 2.2-5.4.2 1.4 1 2.2 1.8 2.4-.2-2 .2-4 1-6Z',
  sparkles: 'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3ZM18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z',
  warning: 'M12 4L3 20h18L12 4ZM12 10v4M12 17.2v.3',
  question: 'M9.2 8.5a3 3 0 0 1 5.6 1c0 1.8-2.8 2.3-2.8 4M12 17.5v.4M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z',
  coin: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18ZM14.5 8.8c-.6-.5-1.5-.8-2.5-.8-1.5 0-2.5.7-2.5 1.8 0 1.2 1.1 1.6 2.6 2 1.5.4 2.5.9 2.5 2.1 0 1.2-1.1 2-2.7 2-1.1 0-2.1-.3-2.8-.9M12 6.8v1.2M12 16v1.2',
};

const FALLBACK_ICON_PATH = 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z';
const iconPathCache = new Map<string, Path2D>();

function getIconPath2D(name?: string): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  const key = (name || '').trim().toLowerCase();
  const cached = iconPathCache.get(key);
  if (cached) return cached;
  const d = ICON_PATHS[key] ?? FALLBACK_ICON_PATH;
  const path = new Path2D(d);
  iconPathCache.set(key, path);
  return path;
}

// ============================================================================
// TEXT SEGMENTATION, WRAPPING, RICH RUNS & COUNTERS
// ============================================================================

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function toBengaliDigits(str: string): string {
  return str.replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

function formatCounterText(
  counter: NonNullable<SceneLayer['counter']>,
  progress: number
): string {
  const val = counter.from + (counter.to - counter.from) * clamp01(progress);
  const decimals =
    counter.decimals !== undefined
      ? counter.decimals
      : Number.isInteger(counter.to) && Number.isInteger(counter.from)
        ? 0
        : 1;
  const rawNum = decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
  const numStr = counter.digits === 'bn' ? toBengaliDigits(rawNum) : rawNum;
  return `${counter.prefix ?? ''}${numStr}${counter.suffix ?? ''}`;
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
  language: string,
  italic = false,
  lineHeightMultiplier = 1.24
): WrappedLayout {
  const cached = cache.textLayouts.get(cacheKey);
  if (cached) return cached;

  let fontSize = baseFontPx;
  let lines: string[] = [];
  let lineHeight = fontSize * lineHeightMultiplier;
  const minFont = Math.max(11, Math.round(baseFontPx * 0.42));
  const stylePrefix = italic ? 'italic ' : '';

  for (let step = 0; step < 12; step++) {
    ctx.font = `${stylePrefix}${fontWeight} ${fontSize}px ${fontFamily}`;
    lines = wrapTextLines(ctx, text, maxWidthPx, language);
    lineHeight = fontSize * lineHeightMultiplier;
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

function wrapStyledRunsAtFontSize(
  ctx: AnyCanvasContext,
  runs: TextRun[],
  fontSize: number,
  defaultWeight: string,
  fontFamily: string,
  maxWidthPx: number,
  language: string,
  italic: boolean
): { lines: StyledLine[]; totalWords: number } {
  const stylePrefix = italic ? 'italic ' : '';
  const lines: StyledLine[] = [];
  let currentSegs: StyledSegment[] = [];
  let currentWidth = 0;
  let wordCounter = 0;

  const pushLine = () => {
    // Trim trailing whitespace segment
    while (currentSegs.length > 0 && currentSegs[currentSegs.length - 1].isSpace) {
      const removed = currentSegs.pop()!;
      currentWidth = Math.max(0, currentWidth - removed.width);
    }
    lines.push({ segments: currentSegs, totalWidth: currentWidth });
    currentSegs = [];
    currentWidth = 0;
  };

  for (const run of runs) {
    const runWeight = String(run.weight ?? defaultWeight);
    ctx.font = `${stylePrefix}${runWeight} ${fontSize}px ${fontFamily}`;
    const parts = run.text.split(/(\r?\n)/);

    for (const part of parts) {
      if (part === '\n' || part === '\r\n') {
        pushLine();
        continue;
      }
      if (!part) continue;

      const tokens = part.split(/(\s+)/);
      for (const token of tokens) {
        if (!token) continue;
        const isSpace = /^\s+$/.test(token);
        if (isSpace && currentSegs.length === 0) {
          continue;
        }

        const w = ctx.measureText(token).width;
        if (currentWidth + w <= maxWidthPx || isSpace) {
          if (currentWidth + w > maxWidthPx && isSpace) {
            pushLine();
            continue;
          }
          currentSegs.push({
            text: token,
            width: w,
            color: run.color,
            weight: run.weight,
            bg: run.bg,
            isSpace,
            wordIndex: isSpace ? -1 : wordCounter++,
          });
          currentWidth += w;
        } else if (currentSegs.length > 0) {
          pushLine();
          const reW = ctx.measureText(token).width;
          if (reW <= maxWidthPx) {
            currentSegs.push({
              text: token,
              width: reW,
              color: run.color,
              weight: run.weight,
              bg: run.bg,
              isSpace: false,
              wordIndex: wordCounter++,
            });
            currentWidth += reW;
          } else {
            const graphemes = segmentGraphemes(token, language);
            let chunk = '';
            for (const g of graphemes) {
              const cand = chunk + g;
              if (ctx.measureText(cand).width > maxWidthPx && chunk.length > 0) {
                const cw = ctx.measureText(chunk).width;
                currentSegs.push({
                  text: chunk,
                  width: cw,
                  color: run.color,
                  weight: run.weight,
                  bg: run.bg,
                  isSpace: false,
                  wordIndex: wordCounter++,
                });
                currentWidth += cw;
                pushLine();
                chunk = g;
              } else {
                chunk = cand;
              }
            }
            if (chunk) {
              const cw = ctx.measureText(chunk).width;
              currentSegs.push({
                text: chunk,
                width: cw,
                color: run.color,
                weight: run.weight,
                bg: run.bg,
                isSpace: false,
                wordIndex: wordCounter++,
              });
              currentWidth += cw;
            }
          }
        } else {
          // Exceeds maxWidth on empty line: split graphemes
          const graphemes = segmentGraphemes(token, language);
          let chunk = '';
          for (const g of graphemes) {
            const cand = chunk + g;
            if (ctx.measureText(cand).width > maxWidthPx && chunk.length > 0) {
              const cw = ctx.measureText(chunk).width;
              currentSegs.push({
                text: chunk,
                width: cw,
                color: run.color,
                weight: run.weight,
                bg: run.bg,
                isSpace: false,
                wordIndex: wordCounter++,
              });
              currentWidth += cw;
              pushLine();
              chunk = g;
            } else {
              chunk = cand;
            }
          }
          if (chunk) {
            const cw = ctx.measureText(chunk).width;
            currentSegs.push({
              text: chunk,
              width: cw,
              color: run.color,
              weight: run.weight,
              bg: run.bg,
              isSpace: false,
              wordIndex: wordCounter++,
            });
            currentWidth += cw;
          }
        }
      }
    }
  }

  if (currentSegs.length > 0 || lines.length === 0) {
    pushLine();
  }

  return { lines, totalWords: wordCounter };
}

function computeFittedStyledLayout(
  ctx: AnyCanvasContext,
  cache: RendererCache,
  cacheKey: string,
  runs: TextRun[],
  baseFontPx: number,
  fontWeight: string,
  fontFamily: string,
  maxWidthPx: number,
  maxHeightPx: number,
  language: string,
  italic = false,
  lineHeightMultiplier = 1.26
): StyledWrappedLayout {
  const cached = cache.styledLayouts.get(cacheKey);
  if (cached) return cached;

  let fontSize = baseFontPx;
  let wrapped = wrapStyledRunsAtFontSize(
    ctx,
    runs,
    fontSize,
    fontWeight,
    fontFamily,
    maxWidthPx,
    language,
    italic
  );
  let lineHeight = fontSize * lineHeightMultiplier;
  const minFont = Math.max(11, Math.round(baseFontPx * 0.42));

  for (let step = 0; step < 12; step++) {
    lineHeight = fontSize * lineHeightMultiplier;
    const totalH = wrapped.lines.length * lineHeight;
    if (totalH <= maxHeightPx || fontSize <= minFont) {
      break;
    }
    fontSize = Math.max(minFont, Math.round(fontSize * 0.88));
    wrapped = wrapStyledRunsAtFontSize(
      ctx,
      runs,
      fontSize,
      fontWeight,
      fontFamily,
      maxWidthPx,
      language,
      italic
    );
  }

  const result: StyledWrappedLayout = {
    fontSize,
    lines: wrapped.lines,
    lineHeight,
    totalWords: wrapped.totalWords,
  };
  if (cache.styledLayouts.size > 240) {
    cache.styledLayouts.clear();
  }
  cache.styledLayouts.set(cacheKey, result);
  return result;
}

// ============================================================================
// GRADIENT & SHAPE HELPERS
// ============================================================================

function getOrCreateGradient(
  ctx: AnyCanvasContext,
  cache: RendererCache,
  colors: string[],
  angleDeg: number,
  width: number,
  height: number,
  offsetX = 0,
  offsetY = 0
): CanvasGradient {
  const roundedAngle = Math.round(angleDeg);
  const key = `${width}x${height}@${offsetX},${offsetY}:${roundedAngle}:${colors.join('|')}`;
  const existing = cache.gradients.get(key);
  if (existing) return existing;

  const rad = ((roundedAngle - 90) * Math.PI) / 180;
  const cx = offsetX + width / 2;
  const cy = offsetY + height / 2;
  const halfLen = (Math.abs(width * Math.cos(rad)) + Math.abs(height * Math.sin(rad))) / 2;
  const x0 = cx - Math.cos(rad) * halfLen;
  const y0 = cy - Math.sin(rad) * halfLen;
  const x1 = cx + Math.cos(rad) * halfLen;
  const y1 = cy + Math.sin(rad) * halfLen;

  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  const stops = colors.length >= 2 ? colors : [colors[0] || '#09090b', colors[0] || '#18181f'];
  stops.forEach((col, i) => {
    grad.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), col);
  });

  if (cache.gradients.size > 160) {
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
  const radius = Math.min(Math.max(0, r), Math.abs(w) / 2, Math.abs(h) / 2);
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

// ============================================================================
// ANIMATION EVALUATION
// ============================================================================

interface LayerAnimTransform {
  opacity: number;
  offsetX: number;
  offsetY: number;
  scale: number;
  rotation: number;
  typewriterProgress: number;
  wordProgress: number;
  highlightProgress: number;
  countProgress: number;
  drawProgress: number;
  barProgress: number;
  blurPx: number;
}

function evaluateAnimations(
  layer: SceneLayer,
  localTime: number,
  width: number,
  height: number,
  scaleFactor: number
): LayerAnimTransform {
  let opacity = layer.opacity ?? 1;
  let offsetX = 0;
  let offsetY = 0;
  let scale = 1;
  let rotation = ((layer.rotation ?? 0) * Math.PI) / 180;
  let typewriterProgress = 1;
  let wordProgress = 1;
  let highlightProgress = 1;
  let countProgress = 1;
  let drawProgress = 1;
  let barProgress = 1;
  let blurPx = 0;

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
      case 'slideDown':
        opacity *= Math.min(1, p * 1.4);
        offsetY -= (1 - p) * height * 0.08;
        break;
      case 'slideLeft':
        opacity *= Math.min(1, p * 1.4);
        offsetX += (1 - p) * width * 0.1;
        break;
      case 'slideRight':
        opacity *= Math.min(1, p * 1.4);
        offsetX -= (1 - p) * width * 0.1;
        break;
      case 'zoomIn':
        opacity *= Math.min(1, p * 1.4);
        scale *= 0.72 + 0.28 * p;
        break;
      case 'popIn':
        opacity *= Math.min(1, p * 1.5);
        scale *= 0.4 + 0.6 * p;
        break;
      case 'bounceIn': {
        opacity *= Math.min(1, p * 1.5);
        const rawClamped = clamp01(tRaw);
        const overshoot =
          rawClamped < 0.65
            ? (rawClamped / 0.65) * 1.12
            : 1.12 - ((rawClamped - 0.65) / 0.35) * 0.12;
        scale *= 0.35 + 0.65 * overshoot;
        break;
      }
      case 'typewriter':
        typewriterProgress = Math.min(typewriterProgress, clamp01(tRaw));
        break;
      case 'wordByWord':
        wordProgress = Math.min(wordProgress, clamp01(tRaw));
        break;
      case 'highlightSweep':
        highlightProgress = Math.min(highlightProgress, p);
        break;
      case 'countUp':
        countProgress = Math.min(countProgress, p);
        break;
      case 'drawOn':
        drawProgress = Math.min(drawProgress, p);
        break;
      case 'growBar':
        barProgress = Math.min(barProgress, p);
        break;
      case 'shake': {
        const rawClamped = clamp01(tRaw);
        if (rawClamped > 0 && rawClamped < 1) {
          offsetX += Math.sin(rawClamped * Math.PI * 6) * (1 - rawClamped) * width * 0.018;
        }
        break;
      }
      case 'blurIn':
        opacity *= p;
        scale *= 0.94 + 0.06 * p;
        blurPx = Math.max(blurPx, (1 - p) * 10 * scaleFactor);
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

  return {
    opacity,
    offsetX,
    offsetY,
    scale,
    rotation,
    typewriterProgress,
    wordProgress,
    highlightProgress,
    countProgress,
    drawProgress,
    barProgress,
    blurPx,
  };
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

function applyShadowAndGlow(
  ctx: AnyCanvasContext,
  layer: SceneLayer,
  scaleFactor: number,
  lowEndMode: boolean,
  defaultTextShadow: boolean
) {
  if (lowEndMode) {
    if (defaultTextShadow && layer.shadow) {
      ctx.shadowColor = layer.shadow.color || 'rgba(0, 0, 0, 0.25)';
      ctx.shadowBlur = Math.max(1, 3 * scaleFactor);
      ctx.shadowOffsetY = Math.max(1, 2 * scaleFactor);
    }
    return;
  }

  if (layer.glow) {
    ctx.shadowColor = layer.glow;
    ctx.shadowBlur = Math.max(6, 22 * scaleFactor);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    return;
  }

  if (layer.shadow) {
    ctx.shadowColor = layer.shadow.color || 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = Math.max(1, (layer.shadow.blur ?? 12) * scaleFactor);
    ctx.shadowOffsetX = (layer.shadow.x ?? 0) * scaleFactor;
    ctx.shadowOffsetY = (layer.shadow.y ?? 4) * scaleFactor;
    return;
  }

  if (defaultTextShadow) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
    ctx.shadowBlur = Math.max(2, 8 * scaleFactor);
    ctx.shadowOffsetY = Math.max(1, 2 * scaleFactor);
  }
}

function drawTextWithOptionalSpacing(
  ctx: AnyCanvasContext,
  text: string,
  x: number,
  y: number,
  letterSpacingPx: number
) {
  if (!letterSpacingPx || Math.abs(letterSpacingPx) < 0.25) {
    ctx.fillText(text, x, y);
    return;
  }
  const savedAlign = ctx.textAlign;
  const chars = Array.from(text);
  const totalAdvance =
    ctx.measureText(text).width + Math.max(0, chars.length - 1) * letterSpacingPx;
  let cursorX = x;
  if (savedAlign === 'center') cursorX = x - totalAdvance / 2;
  else if (savedAlign === 'right') cursorX = x - totalAdvance;

  ctx.textAlign = 'left';
  for (const ch of chars) {
    ctx.fillText(ch, cursorX, y);
    cursorX += ctx.measureText(ch).width + letterSpacingPx;
  }
  ctx.textAlign = savedAlign;
}

// ============================================================================
// SINGLE SCENE RENDERER
// ============================================================================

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
  cache: RendererCache,
  lowEndMode: boolean
) {
  const shortSide = Math.min(width, height);
  const scaleFactor = shortSide / 1080;

  // 1. Background base
  const bg = scene.background;
  const primaryBgColor = bg.colors[0] || '#09090b';
  const brightBg = isColorBright(primaryBgColor);

  if (bg.type === 'image' && bg.imageId && images?.has(bg.imageId)) {
    const img = images.get(bg.imageId)!;
    drawCoverImage(ctx, img, 0, 0, width, height);
    ctx.fillStyle = 'rgba(9, 9, 11, 0.48)';
    ctx.fillRect(0, 0, width, height);
  } else if (bg.type === 'solid') {
    ctx.fillStyle = primaryBgColor;
    ctx.fillRect(0, 0, width, height);
  } else {
    const baseAngle = bg.angle ?? 135;
    const angle = bg.drift ? baseAngle + Math.sin(localTime * 0.45) * 18 : baseAngle;
    ctx.fillStyle = getOrCreateGradient(ctx, cache, bg.colors, angle, width, height);
    ctx.fillRect(0, 0, width, height);
  }

  // 1b. Background blobs
  if (bg.blobs && bg.blobs.length > 0 && !lowEndMode) {
    for (let bi = 0; bi < bg.blobs.length; bi++) {
      const blob = bg.blobs[bi];
      const driftX = bg.drift ? Math.sin(localTime * 0.55 + bi * 1.9) * 0.025 : 0;
      const driftY = bg.drift ? Math.cos(localTime * 0.45 + bi * 1.3) * 0.025 : 0;
      const bx = (blob.x + driftX) * width;
      const by = (blob.y + driftY) * height;
      const br = Math.max(12, blob.r * shortSide);
      const alpha = blob.opacity ?? 0.15;
      const rg = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      rg.addColorStop(0, colorWithAlpha(blob.color, alpha));
      rg.addColorStop(1, colorWithAlpha(blob.color, 0));
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, width, height);
    }
  }

  // 1c. Background pattern ('dots' | 'grid')
  if (bg.pattern && bg.pattern !== 'none') {
    ctx.save();
    if (bg.pattern === 'dots') {
      const step = Math.max(18, Math.round(42 * scaleFactor));
      const dotR = Math.max(1, 1.8 * scaleFactor);
      ctx.fillStyle = brightBg ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.065)';
      for (let gx = step / 2; gx < width; gx += step) {
        for (let gy = step / 2; gy < height; gy += step) {
          ctx.beginPath();
          ctx.arc(gx, gy, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else if (bg.pattern === 'grid') {
      const step = Math.max(24, Math.round(64 * scaleFactor));
      ctx.strokeStyle = brightBg ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.045)';
      ctx.lineWidth = Math.max(1, 1.2 * scaleFactor);
      ctx.beginPath();
      for (let gx = step; gx < width; gx += step) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
      }
      for (let gy = step; gy < height; gy += step) {
        ctx.moveTo(0, gy);
        ctx.lineTo(width, gy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 1d. Background vignette
  if (bg.vignette) {
    const cx = width / 2;
    const cy = height / 2;
    const innerR = Math.min(width, height) * 0.28;
    const outerR = Math.hypot(cx, cy);
    const vig = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, brightBg ? 'rgba(15, 23, 42, 0.14)' : 'rgba(0, 0, 0, 0.42)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  }

  const canFilter =
    !lowEndMode &&
    'filter' in ctx &&
    typeof (ctx as CanvasRenderingContext2D).filter === 'string';

  // 2. Layers
  for (const layer of scene.layers) {
    const lStart = layer.start ?? 0;
    const lEnd = layer.end ?? scene.duration;
    if (localTime < lStart || localTime > lEnd) continue;

    const anim = evaluateAnimations(layer, localTime, width, height, scaleFactor);
    if (anim.opacity <= 0.005) continue;

    const px = layer.x * width + anim.offsetX;
    const py = layer.y * height + anim.offsetY;

    ctx.save();
    ctx.globalAlpha = clamp01(anim.opacity);
    if (canFilter && anim.blurPx > 0.4) {
      (ctx as CanvasRenderingContext2D).filter = `blur(${anim.blurPx.toFixed(1)}px)`;
    }
    ctx.translate(px, py);
    if (anim.rotation !== 0) ctx.rotate(anim.rotation);
    if (anim.scale !== 1) ctx.scale(anim.scale, anim.scale);

    // PARTICLES
    if (layer.type === 'particles') {
      const seeds = getOrCreateParticles(cache, layer.id);
      ctx.fillStyle = layer.color || layer.fill || palette[1] || '#F5C451';
      for (const p of seeds) {
        const dx = (((p.x + p.vx * localTime) % 1) + 1) % 1;
        const dy = (((p.y + p.vy * localTime) % 1) + 1) % 1;
        const twinkle = 0.55 + 0.45 * Math.sin(localTime * 2.4 + p.phase);
        ctx.globalAlpha = clamp01(anim.opacity * p.alpha * twinkle);
        ctx.beginPath();
        ctx.arc((dx - layer.x) * width, (dy - layer.y) * height, p.r * shortSide, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    // ICON
    if (layer.type === 'icon') {
      const path = getIconPath2D(layer.name);
      const sizePx = Math.max(12, (layer.size ?? 64) * scaleFactor);
      const color = layer.color || layer.stroke || layer.fill || palette[1] || '#F5C451';
      applyShadowAndGlow(ctx, layer, scaleFactor, lowEndMode, false);

      if (path) {
        ctx.save();
        ctx.translate(-sizePx / 2, -sizePx / 2);
        ctx.scale(sizePx / 24, sizePx / 24);
        ctx.strokeStyle = color;
        ctx.lineWidth = layer.strokeWidth ?? 2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(path);
        ctx.restore();
      } else {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(2, (layer.strokeWidth ?? 2) * (sizePx / 24));
        ctx.beginPath();
        ctx.arc(0, 0, sizePx * 0.38, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }

    // LINE
    if (layer.type === 'line') {
      applyShadowAndGlow(ctx, layer, scaleFactor, lowEndMode, false);
      if (layer.x2 !== undefined || layer.y2 !== undefined) {
        const dx = ((layer.x2 ?? layer.x) - layer.x) * width * anim.drawProgress;
        const dy = ((layer.y2 ?? layer.y) - layer.y) * height * anim.drawProgress;
        ctx.strokeStyle = layer.stroke || layer.fill || layer.color || palette[1] || '#F5C451';
        ctx.lineWidth = Math.max(2, (layer.strokeWidth ?? 6) * scaleFactor);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(dx, dy);
        ctx.stroke();
      } else {
        const fullW = (layer.w ?? 0.35) * width;
        const lineW = Math.max(0, fullW * anim.drawProgress);
        const lineH = Math.max(2, (layer.h ?? 0.004) * height);
        const { ox, oy } = getAnchorOffsets(layer.anchor, fullW, lineH);
        if (lineW > 0.5) {
          ctx.fillStyle = layer.gradient
            ? getOrCreateGradient(
                ctx,
                cache,
                layer.gradient.colors,
                layer.gradient.angle ?? 90,
                fullW,
                lineH,
                ox,
                oy
              )
            : layer.fill || layer.stroke || layer.color || palette[1] || '#F5C451';
          drawRoundedRectPath(ctx, ox, oy, lineW, lineH, lineH / 2);
          ctx.fill();
        }
      }
      ctx.restore();
      continue;
    }

    // SHAPE
    if (layer.type === 'shape') {
      const baseW = (layer.w ?? 0.3) * width;
      const sh = (layer.h ?? 0.16) * height;
      const { ox, oy } = getAnchorOffsets(layer.anchor, baseW, sh);
      const sw = baseW * anim.barProgress;
      const shapeKind = layer.shape || 'roundRect';

      applyShadowAndGlow(ctx, layer, scaleFactor, lowEndMode, false);

      if (sw > 0.5) {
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

        if (layer.gradient) {
          ctx.fillStyle = getOrCreateGradient(
            ctx,
            cache,
            layer.gradient.colors,
            layer.gradient.angle ?? 135,
            baseW,
            sh,
            ox,
            oy
          );
          ctx.fill();
        } else if (layer.fill) {
          ctx.fillStyle = layer.fill;
          ctx.fill();
        }
        if (layer.stroke) {
          ctx.shadowColor = 'transparent';
          ctx.shadowBlur = 0;
          ctx.strokeStyle = layer.stroke;
          ctx.lineWidth = Math.max(1.5, (layer.strokeWidth ?? 3) * scaleFactor);
          ctx.stroke();
        }
      }
      ctx.restore();
      continue;
    }

    // IMAGE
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

    // TEXT (supports counter, rich runs, wordByWord, highlightSweep, typewriter, gradient)
    if (layer.type === 'text' && (layer.counter || (layer.runs && layer.runs.length > 0) || layer.text)) {
      const baseFontPx = Math.max(14, (layer.fontSize ?? 48) * scaleFactor);
      const fontWeight = String(layer.fontWeight ?? '600');
      const maxWidthPx = Math.max(80, (layer.maxWidth ?? 0.84) * width);
      const maxHeightPx = height * 0.76;
      const align = layer.align || 'center';
      const stylePrefix = layer.italic ? 'italic ' : '';
      const lineHeightMul = layer.lineHeight ?? 1.24;
      const letterSpacingPx = (layer.letterSpacing ?? 0) * scaleFactor;

      // 1) RICH RUNS RENDERING
      if (layer.runs && layer.runs.length > 0 && !layer.counter) {
        const runsSig = layer.runs
          .map((r) => `${r.text}|${r.color ?? ''}|${r.weight ?? ''}|${r.bg ?? ''}`)
          .join('§');
        const layoutKey = `runs:${layer.id}:${width}x${height}:${fontWeight}:${baseFontPx}:${maxWidthPx}:${lineHeightMul}:${layer.italic ? 1 : 0}:${runsSig}`;

        const layout = computeFittedStyledLayout(
          ctx,
          cache,
          layoutKey,
          layer.runs,
          baseFontPx,
          fontWeight,
          fontFamily,
          maxWidthPx,
          maxHeightPx,
          language,
          Boolean(layer.italic),
          lineHeightMul
        );

        const totalBlockH = layout.lines.length * layout.lineHeight;
        const { ox, oy } = getAnchorOffsets(layer.anchor, maxWidthPx, totalBlockH);
        const defaultColor = layer.color || palette[3] || '#F8FAFC';

        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';

        const isWordReveal = anim.wordProgress < 1;
        const totalWords = Math.max(1, layout.totalWords);
        const revealedFloat = anim.wordProgress * totalWords;

        for (let li = 0; li < layout.lines.length; li++) {
          const line = layout.lines[li];
          let cursorX =
            align === 'left'
              ? ox
              : align === 'right'
                ? ox + maxWidthPx - line.totalWidth
                : ox + (maxWidthPx - line.totalWidth) / 2;
          const lineY = oy + li * layout.lineHeight;

          for (const seg of line.segments) {
            let wordAlpha = 1;
            let wordOffsetY = 0;

            if (isWordReveal && !seg.isSpace && seg.wordIndex >= 0) {
              const wordT = clamp01(revealedFloat - seg.wordIndex);
              if (wordT <= 0.01) {
                cursorX += seg.width;
                continue;
              }
              wordAlpha = Math.min(1, wordT * 1.4);
              wordOffsetY = (1 - applyEasing(wordT, 'backOut')) * 10 * scaleFactor;
            }

            if (seg.bg && !seg.isSpace) {
              const padX = Math.max(4, layout.fontSize * 0.22);
              const padY = Math.max(2, layout.fontSize * 0.09);
              const pillW = (seg.width + padX * 2) * anim.highlightProgress;
              const pillH = layout.fontSize * 1.16 + padY * 2;
              if (pillW > 1) {
                ctx.save();
                ctx.globalAlpha = clamp01(anim.opacity * wordAlpha);
                ctx.fillStyle = seg.bg;
                drawRoundedRectPath(
                  ctx,
                  cursorX - padX,
                  lineY + wordOffsetY - padY * 0.5,
                  pillW,
                  pillH,
                  Math.max(4, layout.fontSize * 0.18)
                );
                ctx.fill();
                ctx.restore();
              }
            }

            ctx.save();
            ctx.globalAlpha = clamp01(anim.opacity * wordAlpha);
            ctx.font = `${stylePrefix}${String(seg.weight ?? fontWeight)} ${layout.fontSize}px ${fontFamily}`;
            ctx.fillStyle = seg.color || defaultColor;
            if (!seg.bg) {
              applyShadowAndGlow(ctx, layer, scaleFactor, lowEndMode, true);
            }
            drawTextWithOptionalSpacing(ctx, seg.text, cursorX, lineY + wordOffsetY, letterSpacingPx);
            ctx.restore();

            cursorX += seg.width;
          }
        }

        ctx.restore();
        continue;
      }

      // 2) COUNTER OR PLAIN TEXT RENDERING
      const resolvedText = layer.counter
        ? formatCounterText(layer.counter, anim.countProgress)
        : layer.text || '';

      // Cache key uses stable template when counter is active so font size never jitters mid-count
      const layoutTextForSizing = layer.counter
        ? formatCounterText(layer.counter, 1)
        : resolvedText;

      const layoutKey = `${layer.id}:${width}x${height}:${fontWeight}:${baseFontPx}:${maxWidthPx}:${lineHeightMul}:${layer.italic ? 1 : 0}:${layoutTextForSizing}`;

      const layout = computeFittedTextLayout(
        ctx,
        cache,
        layoutKey,
        layoutTextForSizing,
        baseFontPx,
        fontWeight,
        fontFamily,
        maxWidthPx,
        maxHeightPx,
        language,
        Boolean(layer.italic),
        lineHeightMul
      );

      let visibleLines = layer.counter ? [resolvedText] : layout.lines;
      if (!layer.counter && anim.typewriterProgress < 1) {
        const fullText = layout.lines.join('\n');
        const graphemes = segmentGraphemes(fullText, language);
        const visibleCount = Math.floor(graphemes.length * anim.typewriterProgress);
        visibleLines = graphemes.slice(0, visibleCount).join('').split('\n');
      }

      const totalBlockH = visibleLines.length * layout.lineHeight;
      const { ox, oy } = getAnchorOffsets(layer.anchor, maxWidthPx, totalBlockH);

      ctx.font = `${stylePrefix}${fontWeight} ${layout.fontSize}px ${fontFamily}`;
      ctx.fillStyle = layer.gradient
        ? getOrCreateGradient(
            ctx,
            cache,
            layer.gradient.colors,
            layer.gradient.angle ?? 135,
            maxWidthPx,
            Math.max(20, totalBlockH),
            ox,
            oy
          )
        : layer.color || palette[3] || '#F8FAFC';
      ctx.textBaseline = 'top';
      ctx.textAlign = align;

      applyShadowAndGlow(ctx, layer, scaleFactor, lowEndMode, true);

      const drawX =
        align === 'left'
          ? ox
          : align === 'right'
            ? ox + maxWidthPx
            : ox + maxWidthPx / 2;

      if (!layer.counter && anim.wordProgress < 1) {
        // Word-by-word reveal on plain text
        const allWordsPerLine = visibleLines.map((l) => l.split(/(\s+)/));
        const totalWords = Math.max(
          1,
          allWordsPerLine.reduce(
            (acc, toks) => acc + toks.filter((t) => t && !/^\s+$/.test(t)).length,
            0
          )
        );
        const revealedFloat = anim.wordProgress * totalWords;
        let wIdx = 0;

        for (let li = 0; li < allWordsPerLine.length; li++) {
          const toks = allWordsPerLine[li];
          const lineStr = visibleLines[li];
          const lineW = ctx.measureText(lineStr).width;
          let cursorX =
            align === 'left'
              ? ox
              : align === 'right'
                ? ox + maxWidthPx - lineW
                : ox + (maxWidthPx - lineW) / 2;
          const lineY = oy + li * layout.lineHeight;

          ctx.save();
          ctx.textAlign = 'left';
          for (const tok of toks) {
            if (!tok) continue;
            const tokW = ctx.measureText(tok).width;
            if (/^\s+$/.test(tok)) {
              cursorX += tokW;
              continue;
            }
            const wordT = clamp01(revealedFloat - wIdx);
            wIdx += 1;
            if (wordT > 0.01) {
              ctx.globalAlpha = clamp01(anim.opacity * Math.min(1, wordT * 1.4));
              const lift = (1 - applyEasing(wordT, 'backOut')) * 10 * scaleFactor;
              drawTextWithOptionalSpacing(ctx, tok, cursorX, lineY + lift, letterSpacingPx);
            }
            cursorX += tokW;
          }
          ctx.restore();
        }
      } else {
        for (let li = 0; li < visibleLines.length; li++) {
          drawTextWithOptionalSpacing(
            ctx,
            visibleLines[li],
            drawX,
            oy + li * layout.lineHeight,
            letterSpacingPx
          );
        }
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
  const lowEndMode = Boolean(options.lowEndMode);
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
      cache,
      lowEndMode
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
      cache,
      lowEndMode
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
    cache,
    lowEndMode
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
    cache,
    lowEndMode
  );

  switch (transType) {
    case 'push': {
      const pushProgress = applyEasing(rawProgress, 'easeOut');
      const offset = pushProgress * width;
      ctx.drawImage(offscreen.canvasA, -offset, 0, width, height);
      ctx.drawImage(offscreen.canvasB, width - offset, 0, width, height);
      break;
    }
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
          a.preset === 'bounceIn' ||
          a.preset === 'wordByWord' ||
          a.preset === 'countUp' ||
          a.preset === 'typewriter')
    )
  );
  const sampleTime =
    firstScene && hasEntranceAnim ? Math.min(0.8, firstScene.duration * 0.45) : 0;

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
