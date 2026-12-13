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

export interface TextBoxReport {
  layerId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
}

export interface FrameInfoReport {
  activeIdx: number;
  localTime: number;
  inTransition: boolean;
  progress: number;
}

export interface StyledPillReport {
  layerId: string;
  text: string;
  pillX: number;
  pillY: number;
  pillW: number;
  pillH: number;
  glyphX: number;
  glyphW: number;
}

export interface RendererOptions {
  images?: Map<string, AnyImageSource>;
  cache?: RendererCache;
  lowEndMode?: boolean;
  onTextBox?: (info: TextBoxReport) => void;
  onStyledPill?: (info: StyledPillReport) => void;
  onFrameInfo?: (info: FrameInfoReport) => void;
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
  underline?: string;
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
  hasOverflowingToken: boolean;
}

export interface FlattenedSubpath {
  points: { x: number; y: number }[];
  segLengths: number[];
  totalLength: number;
  closed: boolean;
}

export interface FlattenedPathData {
  subpaths: FlattenedSubpath[];
  totalLength: number;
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
  flattenedPaths: Map<string, FlattenedPathData>;
  paperGrainCanvas: AnyCanvas | null;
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
    flattenedPaths: new Map(),
    paperGrainCanvas: null,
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
  const cleanPrimary = primaryFont?.trim();
  const families = [
    cleanPrimary && cleanPrimary !== 'Inter' ? `'${cleanPrimary}'` : '',
    cleanPrimary === 'Atma' ? "'Hind Siliguri'" : '',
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

  return Array.from(new Set(families)).join(', ');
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
    document.fonts.load(`400 32px 'Atma'`, 'বাংলা Hello'),
    document.fonts.load(`600 32px 'Atma'`, 'বাংলা Hello'),
    document.fonts.load(`700 32px 'Atma'`, 'বাংলা Hello'),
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
  camera: 'M4 8.5A2.5 2.5 0 0 1 6.5 6H9l1.4-2h3.2L15 6h2.5A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-8ZM12 15.5a3.2 3.2 0 1 0 0-6.4a3.2 3.2 0 0 0 0 6.4Z',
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
// PURE-TS SVG PATH PARSER, FLATTENER, WOBBLE & PROGRESSIVE DRAW
// ============================================================================

function parseViewBox(raw?: string): { minX: number; minY: number; vw: number; vh: number } {
  if (!raw) return { minX: 0, minY: 0, vw: 100, vh: 100 };
  const dims = raw.trim().match(/^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)$/i);
  if (dims) {
    return {
      minX: 0,
      minY: 0,
      vw: Math.max(1, Number(dims[1]) || 100),
      vh: Math.max(1, Number(dims[2]) || 100),
    };
  }
  const nums = raw.trim().split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n));
  if (nums.length >= 4) {
    return {
      minX: nums[0],
      minY: nums[1],
      vw: Math.max(1, nums[2]),
      vh: Math.max(1, nums[3]),
    };
  }
  return { minX: 0, minY: 0, vw: 100, vh: 100 };
}

function tokenizeSvgPath(d: string): string[] {
  const tokens: string[] = [];
  const re = /([a-zA-Z])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d)) !== null) {
    tokens.push(m[0]);
  }
  return tokens;
}

function flattenCubicBezier(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number },
  tol: number,
  out: { x: number; y: number }[]
) {
  const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  const net =
    Math.hypot(p1.x - p0.x, p1.y - p0.y) +
    Math.hypot(p2.x - p1.x, p2.y - p1.y) +
    Math.hypot(p3.x - p2.x, p3.y - p2.y);
  const steps = Math.max(2, Math.min(28, Math.ceil((net - chord + chord * 0.15) / Math.max(0.25, tol * 2)) + 3));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    out.push({
      x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
      y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
    });
  }
}

function flattenQuadBezier(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  tol: number,
  out: { x: number; y: number }[]
) {
  const net = Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const steps = Math.max(2, Math.min(22, Math.ceil(net / Math.max(0.5, tol * 6))));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    out.push({
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    });
  }
}

function flattenSvgArc(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  xAxisRotationDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number,
  tol: number,
  out: { x: number; y: number }[]
) {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-4) return;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-4 || ry < 1e-4) {
    out.push({ x: x2, y: y2 });
    return;
  }

  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1pSq - ry2 * x1pSq);
  const den = rx2 * y1pSq + ry2 * x1pSq || 1e-6;
  const factor = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(num / den);
  const cxp = (factor * rx * y1p) / ry;
  const cyp = (-factor * ry * x1p) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const angleVec = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
    const ratio = Math.max(-1, Math.min(1, dot / len));
    const ang = Math.acos(ratio);
    return ux * vy - uy * vx < 0 ? -ang : ang;
  };

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = angleVec(1, 0, ux, uy);
  let dTheta = angleVec(ux, uy, vx, vy);
  if (!sweepFlag && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweepFlag && dTheta < 0) dTheta += Math.PI * 2;

  const arcLenEstimate = Math.abs(dTheta) * Math.max(rx, ry);
  const steps = Math.max(4, Math.min(36, Math.ceil(arcLenEstimate / Math.max(1.2, tol * 5))));
  for (let i = 1; i <= steps; i++) {
    const theta = theta1 + (dTheta * i) / steps;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    out.push({
      x: cx + cosPhi * rx * cosT - sinPhi * ry * sinT,
      y: sinPhi * rx * cosT + cosPhi * ry * sinT,
    });
  }
}

function getFlattenedPath(
  cache: RendererCache,
  d: string,
  layerId: string,
  wobble: number,
  lowEndMode: boolean
): FlattenedPathData {
  const tol = lowEndMode ? 1.5 : 0.45;
  const wVal = Math.max(0, Math.min(1, wobble));
  const key = `${d}|${tol}|${wVal.toFixed(2)}|${wVal > 0 ? layerId : ''}`;
  const cached = cache.flattenedPaths.get(key);
  if (cached) return cached;

  const tokens = tokenizeSvgPath(d);
  let idx = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCpX = 0;
  let lastCpY = 0;
  let lastCmd = '';

  const rawSubpaths: { points: { x: number; y: number }[]; closed: boolean }[] = [];
  let currentPts: { x: number; y: number }[] = [];

  const isCmdToken = (t: string | undefined) => Boolean(t && /^[a-zA-Z]$/.test(t));
  const nextNum = (): number => {
    if (idx >= tokens.length || isCmdToken(tokens[idx])) return 0;
    return Number(tokens[idx++]) || 0;
  };
  const nextFlag = (): number => {
    if (idx >= tokens.length || isCmdToken(tokens[idx])) return 0;
    return Number(tokens[idx++]) ? 1 : 0;
  };

  const commitCurrent = (closed: boolean) => {
    if (currentPts.length > 0) {
      rawSubpaths.push({ points: currentPts, closed });
      currentPts = [];
    }
  };

  while (idx < tokens.length) {
    if (isCmdToken(tokens[idx])) {
      cmd = tokens[idx++];
    } else if (!cmd) {
      idx++;
      continue;
    }

    switch (cmd) {
      case 'M':
      case 'm': {
        commitCurrent(false);
        const nx = (cmd === 'm' ? cx : 0) + nextNum();
        const ny = (cmd === 'm' ? cy : 0) + nextNum();
        cx = nx;
        cy = ny;
        sx = nx;
        sy = ny;
        currentPts = [{ x: cx, y: cy }];
        lastCmd = cmd;
        cmd = cmd === 'm' ? 'l' : 'L';
        break;
      }
      case 'L':
      case 'l': {
        const nx = (cmd === 'l' ? cx : 0) + nextNum();
        const ny = (cmd === 'l' ? cy : 0) + nextNum();
        cx = nx;
        cy = ny;
        currentPts.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      case 'H':
      case 'h': {
        const nx = (cmd === 'h' ? cx : 0) + nextNum();
        cx = nx;
        currentPts.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      case 'V':
      case 'v': {
        const ny = (cmd === 'v' ? cy : 0) + nextNum();
        cy = ny;
        currentPts.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      case 'C':
      case 'c': {
        const rel = cmd === 'c';
        const x1 = (rel ? cx : 0) + nextNum();
        const y1 = (rel ? cy : 0) + nextNum();
        const x2 = (rel ? cx : 0) + nextNum();
        const y2 = (rel ? cy : 0) + nextNum();
        const nx = (rel ? cx : 0) + nextNum();
        const ny = (rel ? cy : 0) + nextNum();
        flattenCubicBezier(
          { x: cx, y: cy },
          { x: x1, y: y1 },
          { x: x2, y: y2 },
          { x: nx, y: ny },
          tol,
          currentPts
        );
        lastCpX = x2;
        lastCpY = y2;
        cx = nx;
        cy = ny;
        lastCmd = cmd;
        break;
      }
      case 'S':
      case 's': {
        const rel = cmd === 's';
        const hasPrevC = /[cCsS]/.test(lastCmd);
        const x1 = hasPrevC ? 2 * cx - lastCpX : cx;
        const y1 = hasPrevC ? 2 * cy - lastCpY : cy;
        const x2 = (rel ? cx : 0) + nextNum();
        const y2 = (rel ? cy : 0) + nextNum();
        const nx = (rel ? cx : 0) + nextNum();
        const ny = (rel ? cy : 0) + nextNum();
        flattenCubicBezier(
          { x: cx, y: cy },
          { x: x1, y: y1 },
          { x: x2, y: y2 },
          { x: nx, y: ny },
          tol,
          currentPts
        );
        lastCpX = x2;
        lastCpY = y2;
        cx = nx;
        cy = ny;
        lastCmd = cmd;
        break;
      }
      case 'Q':
      case 'q': {
        const rel = cmd === 'q';
        const x1 = (rel ? cx : 0) + nextNum();
        const y1 = (rel ? cy : 0) + nextNum();
        const nx = (rel ? cx : 0) + nextNum();
        const ny = (rel ? cy : 0) + nextNum();
        flattenQuadBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x: nx, y: ny }, tol, currentPts);
        lastCpX = x1;
        lastCpY = y1;
        cx = nx;
        cy = ny;
        lastCmd = cmd;
        break;
      }
      case 'T':
      case 't': {
        const rel = cmd === 't';
        const hasPrevQ = /[qQtT]/.test(lastCmd);
        const x1 = hasPrevQ ? 2 * cx - lastCpX : cx;
        const y1 = hasPrevQ ? 2 * cy - lastCpY : cy;
        const nx = (rel ? cx : 0) + nextNum();
        const ny = (rel ? cy : 0) + nextNum();
        flattenQuadBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x: nx, y: ny }, tol, currentPts);
        lastCpX = x1;
        lastCpY = y1;
        cx = nx;
        cy = ny;
        lastCmd = cmd;
        break;
      }
      case 'A':
      case 'a': {
        const rel = cmd === 'a';
        const rx = nextNum();
        const ry = nextNum();
        const rot = nextNum();
        const largeArc = nextFlag();
        const sweep = nextFlag();
        const nx = (rel ? cx : 0) + nextNum();
        const ny = (rel ? cy : 0) + nextNum();
        flattenSvgArc(cx, cy, rx, ry, rot, largeArc, sweep, nx, ny, tol, currentPts);
        cx = nx;
        cy = ny;
        lastCmd = cmd;
        break;
      }
      case 'Z':
      case 'z': {
        if (currentPts.length > 0 && (Math.hypot(cx - sx, cy - sy) > 0.01)) {
          currentPts.push({ x: sx, y: sy });
        }
        cx = sx;
        cy = sy;
        commitCurrent(true);
        lastCmd = cmd;
        cmd = '';
        break;
      }
      default:
        cmd = '';
        break;
    }
  }
  commitCurrent(false);

  const subpaths: FlattenedSubpath[] = [];
  let totalLength = 0;

  for (let si = 0; si < rawSubpaths.length; si++) {
    const raw = rawSubpaths[si];
    let pts = raw.points;
    if (pts.length < 2) continue;

    // Subdivide long segments slightly when wobble > 0 so straight lines look hand-sketched
    if (wVal > 0.02) {
      const wobbled: { x: number; y: number }[] = [];
      const stepDist = lowEndMode ? 12 : 6;
      for (let pi = 0; pi < pts.length - 1; pi++) {
        const a = pts[pi];
        const b = pts[pi + 1];
        const segD = Math.hypot(b.x - a.x, b.y - a.y);
        const divs = Math.max(1, Math.min(12, Math.floor(segD / stepDist)));
        for (let k = 0; k < divs; k++) {
          const t = k / divs;
          wobbled.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
      }
      wobbled.push(pts[pts.length - 1]);

      pts = wobbled.map((pt, pi) => {
        if (pi === 0 || (pi === wobbled.length - 1 && !raw.closed)) return pt;
        const h1 = hashString(`${layerId}:${si}:${pi}:x`);
        const h2 = hashString(`${layerId}:${si}:${pi}:y`);
        const jx = ((h1 % 1000) / 1000 - 0.5) * 1.5 * wVal;
        const jy = ((h2 % 1000) / 1000 - 0.5) * 1.5 * wVal;
        return { x: pt.x + jx, y: pt.y + jy };
      });
      if (raw.closed && pts.length > 2) {
        pts[pts.length - 1] = { ...pts[0] };
      }
    }

    const segLengths: number[] = [];
    let subLen = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      segLengths.push(l);
      subLen += l;
    }
    if (subLen > 0.01) {
      subpaths.push({ points: pts, segLengths, totalLength: subLen, closed: raw.closed });
      totalLength += subLen;
    }
  }

  const data: FlattenedPathData = { subpaths, totalLength };
  if (cache.flattenedPaths.size > 400) {
    cache.flattenedPaths.clear();
  }
  cache.flattenedPaths.set(key, data);
  return data;
}

function drawFlattenedPathProgress(
  ctx: AnyCanvasContext,
  data: FlattenedPathData,
  drawProgress: number,
  options: {
    strokeColor: string;
    lineWidth: number;
    lineCap: 'round' | 'butt' | 'square';
    fillColor?: string;
  }
): { endX: number; endY: number } | null {
  const { subpaths, totalLength } = data;
  if (subpaths.length === 0 || totalLength <= 0.01) return null;

  const progress = clamp01(drawProgress);
  if (options.fillColor && progress > 0.55) {
    const fillAlpha = progress >= 0.99 ? 1 : clamp01((progress - 0.55) / 0.44);
    ctx.save();
    ctx.globalAlpha *= fillAlpha;
    ctx.fillStyle = options.fillColor;
    ctx.beginPath();
    for (const sp of subpaths) {
      ctx.moveTo(sp.points[0].x, sp.points[0].y);
      for (let i = 1; i < sp.points.length; i++) {
        ctx.lineTo(sp.points[i].x, sp.points[i].y);
      }
      if (sp.closed) ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  }

  if (progress <= 0.002) {
    return null;
  }

  const targetLen = totalLength * progress;
  let remaining = targetLen;
  let endPoint: { endX: number; endY: number } | null = null;

  ctx.strokeStyle = options.strokeColor;
  ctx.lineWidth = options.lineWidth;
  ctx.lineCap = options.lineCap;
  ctx.lineJoin = 'round';
  ctx.beginPath();

  for (const sp of subpaths) {
    if (remaining <= 0) break;
    ctx.moveTo(sp.points[0].x, sp.points[0].y);

    if (remaining >= sp.totalLength) {
      for (let i = 1; i < sp.points.length; i++) {
        ctx.lineTo(sp.points[i].x, sp.points[i].y);
      }
      if (sp.closed) ctx.closePath();
      remaining -= sp.totalLength;
      const last = sp.points[sp.points.length - 1];
      endPoint = { endX: last.x, endY: last.y };
    } else {
      for (let i = 0; i < sp.segLengths.length; i++) {
        const segL = sp.segLengths[i];
        const p0 = sp.points[i];
        const p1 = sp.points[i + 1];
        if (remaining >= segL) {
          ctx.lineTo(p1.x, p1.y);
          remaining -= segL;
          endPoint = { endX: p1.x, endY: p1.y };
        } else {
          const frac = segL > 0 ? remaining / segL : 0;
          const ex = p0.x + (p1.x - p0.x) * frac;
          const ey = p0.y + (p1.y - p0.y) * frac;
          ctx.lineTo(ex, ey);
          endPoint = { endX: ex, endY: ey };
          remaining = 0;
          break;
        }
      }
      break;
    }
  }

  ctx.stroke();
  return endPoint;
}

function drawMarkerPen(
  ctx: AnyCanvasContext,
  tipX: number,
  tipY: number,
  penColor: string,
  scaleFactor: number
) {
  const s = Math.max(0.45, scaleFactor);
  ctx.save();
  ctx.translate(tipX, tipY);
  ctx.rotate(-0.68);

  // Colored nib touching tipX, tipY
  ctx.fillStyle = penColor;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(10 * s, -4.5 * s);
  ctx.lineTo(10 * s, 4.5 * s);
  ctx.closePath();
  ctx.fill();

  // Dark grip collar
  ctx.fillStyle = '#18181b';
  drawRoundedRectPath(ctx, 10 * s, -6 * s, 10 * s, 12 * s, 2 * s);
  ctx.fill();

  // Marker barrel
  ctx.fillStyle = '#f4f4f5';
  ctx.strokeStyle = '#3f3f46';
  ctx.lineWidth = Math.max(1, 1.8 * s);
  drawRoundedRectPath(ctx, 20 * s, -7 * s, 44 * s, 14 * s, 5 * s);
  ctx.fill();
  ctx.stroke();

  // Color cap / band on barrel
  ctx.fillStyle = penColor;
  drawRoundedRectPath(ctx, 50 * s, -7 * s, 14 * s, 14 * s, 4 * s);
  ctx.fill();

  ctx.restore();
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
  const clampedCount = Math.max(0, Math.min(1.18, progress));
  const val = counter.from + (counter.to - counter.from) * clampedCount;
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

function hasComplexIndicOrArabicScript(text: string): boolean {
  return /[\u0600-\u06FF\u0900-\u09FF]/.test(text);
}

function measureTextWidthWithSpacing(
  ctx: AnyCanvasContext,
  text: string,
  letterSpacingPx = 0
): number {
  if (!text) return 0;
  const baseW = ctx.measureText(text).width;
  if (!letterSpacingPx || Math.abs(letterSpacingPx) < 0.25 || hasComplexIndicOrArabicScript(text)) {
    return baseW;
  }
  const charCount = Array.from(text).length;
  return Math.max(0, baseW + Math.max(0, charCount - 1) * letterSpacingPx);
}

function hasAnyTokenOverflow(
  ctx: AnyCanvasContext,
  text: string,
  maxWidthPx: number,
  letterSpacingPx = 0
): boolean {
  const tokens = text.split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    if (measureTextWidthWithSpacing(ctx, tok, letterSpacingPx) > maxWidthPx) {
      return true;
    }
  }
  return false;
}

function wrapTextLines(
  ctx: AnyCanvasContext,
  text: string,
  maxWidthPx: number,
  language: string,
  letterSpacingPx = 0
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
      if (measureTextWidthWithSpacing(ctx, candidate.trimEnd(), letterSpacingPx) <= maxWidthPx) {
        currentLine = candidate;
      } else {
        if (currentLine.trim()) {
          lines.push(currentLine.trimEnd());
          const trimmedTok = token.trimStart();
          if (measureTextWidthWithSpacing(ctx, trimmedTok, letterSpacingPx) <= maxWidthPx) {
            currentLine = trimmedTok;
          } else {
            const graphemes = segmentGraphemes(trimmedTok, language);
            let chunk = '';
            for (const g of graphemes) {
              if (
                measureTextWidthWithSpacing(ctx, chunk + g, letterSpacingPx) > maxWidthPx &&
                chunk.length > 0
              ) {
                lines.push(chunk);
                chunk = g;
              } else {
                chunk += g;
              }
            }
            currentLine = chunk;
          }
        } else {
          const graphemes = segmentGraphemes(token.trim(), language);
          let chunk = '';
          for (const g of graphemes) {
            if (
              measureTextWidthWithSpacing(ctx, chunk + g, letterSpacingPx) > maxWidthPx &&
              chunk.length > 0
            ) {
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
  lineHeightMultiplier = 1.24,
  letterSpacingPx = 0
): WrappedLayout {
  const cached = cache.textLayouts.get(cacheKey);
  if (cached) return cached;

  let fontSize = baseFontPx;
  let lines: string[] = [];
  let lineHeight = fontSize * lineHeightMultiplier;
  const minHeightFont = Math.max(11, Math.round(baseFontPx * 0.42));
  const minWidthFont = 8;
  const stylePrefix = italic ? 'italic ' : '';

  for (let step = 0; step < 28; step++) {
    ctx.font = `${stylePrefix}${fontWeight} ${fontSize}px ${fontFamily}`;
    const tokenOverflow = hasAnyTokenOverflow(ctx, text, maxWidthPx, letterSpacingPx);
    lines = wrapTextLines(ctx, text, maxWidthPx, language, letterSpacingPx);
    lineHeight = fontSize * lineHeightMultiplier;
    const totalH = lines.length * lineHeight;
    const maxLineW = lines.reduce(
      (m, l) => Math.max(m, measureTextWidthWithSpacing(ctx, l, letterSpacingPx)),
      0
    );
    const fitsWidth = !tokenOverflow && maxLineW <= maxWidthPx + 0.5;
    const fitsHeight = totalH <= maxHeightPx || fontSize <= minHeightFont;

    if ((fitsWidth && fitsHeight) || fontSize <= minWidthFont) {
      break;
    }
    const nextSize = Math.round(fontSize * 0.88);
    fontSize = Math.max(
      minWidthFont,
      nextSize < fontSize ? nextSize : fontSize - 1
    );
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
  italic: boolean,
  letterSpacingPx = 0
): { lines: StyledLine[]; totalWords: number; hasOverflowingToken: boolean } {
  const stylePrefix = italic ? 'italic ' : '';
  const lines: StyledLine[] = [];
  let currentSegs: StyledSegment[] = [];
  let currentWidth = 0;
  let wordCounter = 0;
  let hasOverflowingToken = false;

  const pushLine = () => {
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

        const w = measureTextWidthWithSpacing(ctx, token, letterSpacingPx);
        const spaceExtra = currentSegs.length > 0 && letterSpacingPx > 0.25 ? letterSpacingPx : 0;
        if (!isSpace && w > maxWidthPx) {
          hasOverflowingToken = true;
        }

        if (currentWidth + spaceExtra + w <= maxWidthPx || isSpace) {
          if (currentWidth + spaceExtra + w > maxWidthPx && isSpace) {
            pushLine();
            continue;
          }
          currentSegs.push({
            text: token,
            width: w + spaceExtra,
            color: run.color,
            weight: run.weight,
            bg: run.bg,
            underline: run.underline,
            isSpace,
            wordIndex: isSpace ? -1 : wordCounter++,
          });
          currentWidth += w + spaceExtra;
        } else if (currentSegs.length > 0) {
          pushLine();
          const reW = measureTextWidthWithSpacing(ctx, token, letterSpacingPx);
          if (reW <= maxWidthPx) {
            currentSegs.push({
              text: token,
              width: reW,
              color: run.color,
              weight: run.weight,
              bg: run.bg,
              underline: run.underline,
              isSpace: false,
              wordIndex: wordCounter++,
            });
            currentWidth += reW;
          } else {
            const graphemes = segmentGraphemes(token, language);
            let chunk = '';
            for (const g of graphemes) {
              const cand = chunk + g;
              if (
                measureTextWidthWithSpacing(ctx, cand, letterSpacingPx) > maxWidthPx &&
                chunk.length > 0
              ) {
                const cw = measureTextWidthWithSpacing(ctx, chunk, letterSpacingPx);
                currentSegs.push({
                  text: chunk,
                  width: cw,
                  color: run.color,
                  weight: run.weight,
                  bg: run.bg,
                  underline: run.underline,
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
              const cw = measureTextWidthWithSpacing(ctx, chunk, letterSpacingPx);
              currentSegs.push({
                text: chunk,
                width: cw,
                color: run.color,
                weight: run.weight,
                bg: run.bg,
                underline: run.underline,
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
            if (
              measureTextWidthWithSpacing(ctx, cand, letterSpacingPx) > maxWidthPx &&
              chunk.length > 0
            ) {
              const cw = measureTextWidthWithSpacing(ctx, chunk, letterSpacingPx);
              currentSegs.push({
                text: chunk,
                width: cw,
                color: run.color,
                weight: run.weight,
                bg: run.bg,
                underline: run.underline,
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
            const cw = measureTextWidthWithSpacing(ctx, chunk, letterSpacingPx);
            currentSegs.push({
              text: chunk,
              width: cw,
              color: run.color,
              weight: run.weight,
              bg: run.bg,
              underline: run.underline,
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

  return { lines, totalWords: wordCounter, hasOverflowingToken };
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
  lineHeightMultiplier = 1.26,
  letterSpacingPx = 0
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
    italic,
    letterSpacingPx
  );
  let lineHeight = fontSize * lineHeightMultiplier;
  const minHeightFont = Math.max(11, Math.round(baseFontPx * 0.42));
  const minWidthFont = 8;

  for (let step = 0; step < 28; step++) {
    lineHeight = fontSize * lineHeightMultiplier;
    const totalH = wrapped.lines.length * lineHeight;
    const maxLineW = wrapped.lines.reduce((m, l) => Math.max(m, l.totalWidth), 0);
    const fitsWidth = !wrapped.hasOverflowingToken && maxLineW <= maxWidthPx + 0.5;
    const fitsHeight = totalH <= maxHeightPx || fontSize <= minHeightFont;
    if ((fitsWidth && fitsHeight) || fontSize <= minWidthFont) {
      break;
    }
    const nextSize = Math.round(fontSize * 0.88);
    fontSize = Math.max(
      minWidthFont,
      nextSize < fontSize ? nextSize : fontSize - 1
    );
    wrapped = wrapStyledRunsAtFontSize(
      ctx,
      runs,
      fontSize,
      fontWeight,
      fontFamily,
      maxWidthPx,
      language,
      italic,
      letterSpacingPx
    );
  }

  const result: StyledWrappedLayout = {
    fontSize,
    lines: wrapped.lines,
    lineHeight,
    totalWords: wrapped.totalWords,
    hasOverflowingToken: wrapped.hasOverflowingToken,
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
  writeProgress: number;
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
  let writeProgress = 1;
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
      case 'writeOn':
        writeProgress = Math.min(writeProgress, clamp01(tRaw));
        break;
      case 'highlightSweep':
        highlightProgress = Math.min(highlightProgress, p);
        break;
      case 'countUp': {
        const rawC = clamp01(tRaw);
        const overshootWave = rawC >= 1 ? 0 : Math.sin(rawC * Math.PI) * 0.065 * (1 - rawC);
        const settled = rawC >= 1 ? 1 : p + overshootWave;
        countProgress = Math.min(countProgress, settled);
        break;
      }
      case 'drawOn':
      case 'strokeIn':
        drawProgress = Math.min(drawProgress, p);
        break;
      case 'growBar':
        barProgress = Math.min(barProgress, p);
        break;
      case 'press': {
        const rawClamped = clamp01(tRaw);
        if (rawClamped > 0 && rawClamped < 1) {
          scale *= 1 - Math.sin(rawClamped * Math.PI) * 0.2;
        }
        break;
      }
      case 'ripple': {
        scale *= 0.28 + 1.6 * p;
        opacity *= p <= 0.01 ? 0 : 1 - p;
        break;
      }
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
    writeProgress,
    highlightProgress,
    countProgress,
    drawProgress,
    barProgress,
    blurPx,
  };
}

function evaluateCamera(
  camera: SceneItem['camera'],
  localTime: number
): { zoom: number; cx: number; cy: number } {
  if (!camera || camera.length === 0) {
    return { zoom: 1, cx: 0.5, cy: 0.5 };
  }
  const sorted = camera.length === 1 ? camera : [...camera].sort((a, b) => a.t - b.t);
  if (localTime <= sorted[0].t) {
    return { zoom: sorted[0].zoom, cx: sorted[0].cx, cy: sorted[0].cy };
  }
  const last = sorted[sorted.length - 1];
  if (localTime >= last.t) {
    return { zoom: last.zoom, cx: last.cx, cy: last.cy };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localTime >= a.t && localTime <= b.t) {
      const span = Math.max(0.001, b.t - a.t);
      const p = applyEasing((localTime - a.t) / span, b.easing ?? 'easeInOut');
      return {
        zoom: a.zoom + (b.zoom - a.zoom) * p,
        cx: a.cx + (b.cx - a.cx) * p,
        cy: a.cy + (b.cy - a.cy) * p,
      };
    }
  }
  return { zoom: 1, cx: 0.5, cy: 0.5 };
}

function evaluateLayerMotion(
  motion: SceneLayer['motion'],
  defaultX: number,
  defaultY: number,
  localTime: number
): { x: number; y: number } {
  if (!motion || motion.length === 0) {
    return { x: defaultX, y: defaultY };
  }
  const sorted = motion.length === 1 ? motion : [...motion].sort((a, b) => a.t - b.t);
  if (localTime <= sorted[0].t) {
    return { x: sorted[0].x, y: sorted[0].y };
  }
  const last = sorted[sorted.length - 1];
  if (localTime >= last.t) {
    return { x: last.x, y: last.y };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localTime >= a.t && localTime <= b.t) {
      const span = Math.max(0.001, b.t - a.t);
      const p = applyEasing((localTime - a.t) / span, b.easing ?? 'easeInOut');
      return {
        x: a.x + (b.x - a.x) * p,
        y: a.y + (b.y - a.y) * p,
      };
    }
  }
  return { x: defaultX, y: defaultY };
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
  if (!letterSpacingPx || Math.abs(letterSpacingPx) < 0.25 || hasComplexIndicOrArabicScript(text)) {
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
  lowEndMode: boolean,
  onTextBox?: (info: TextBoxReport) => void,
  onStyledPill?: (info: StyledPillReport) => void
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

  // 1b. Background blobs with per-blob parallax speed
  if (bg.blobs && bg.blobs.length > 0 && !lowEndMode) {
    for (let bi = 0; bi < bg.blobs.length; bi++) {
      const blob = bg.blobs[bi];
      const speed = blob.speed ?? 0.55 + bi * 0.35;
      const driftX = bg.drift ? Math.sin(localTime * 0.55 * speed + bi * 1.9) * 0.03 : 0;
      const driftY = bg.drift ? Math.cos(localTime * 0.45 * speed + bi * 1.3) * 0.03 : 0;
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

  // 1c. Background pattern ('dots' | 'grid' | 'paper' | 'board')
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
    } else if (bg.pattern === 'paper' && !lowEndMode) {
      if (!cache.paperGrainCanvas) {
        const tileSize = 180;
        const surf = createOffscreenSurface(tileSize, tileSize);
        if (surf?.ctx) {
          const pctx = surf.ctx;
          const rand = mulberry32(0x50415045);
          for (let i = 0; i < 420; i++) {
            const gx = rand() * tileSize;
            const gy = rand() * tileSize;
            const dark = rand() > 0.45;
            pctx.fillStyle = dark ? 'rgba(40, 32, 20, 0.045)' : 'rgba(255, 255, 255, 0.06)';
            pctx.fillRect(gx, gy, 1.2, 1.2);
          }
          pctx.lineWidth = 0.7;
          for (let i = 0; i < 36; i++) {
            const fx = rand() * tileSize;
            const fy = rand() * tileSize;
            const ang = rand() * Math.PI * 2;
            const len = 4 + rand() * 9;
            pctx.strokeStyle = rand() > 0.5 ? 'rgba(60, 48, 30, 0.035)' : 'rgba(255, 255, 255, 0.045)';
            pctx.beginPath();
            pctx.moveTo(fx, fy);
            pctx.lineTo(fx + Math.cos(ang) * len, fy + Math.sin(ang) * len);
            pctx.stroke();
          }
          cache.paperGrainCanvas = surf.canvas;
        }
      }
      if (cache.paperGrainCanvas) {
        const tileW = cache.paperGrainCanvas.width;
        const tileH = cache.paperGrainCanvas.height;
        ctx.globalAlpha = brightBg ? 0.85 : 0.45;
        for (let ty = 0; ty < height; ty += tileH) {
          for (let tx = 0; tx < width; tx += tileW) {
            ctx.drawImage(cache.paperGrainCanvas, tx, ty);
          }
        }
      }
    } else if (bg.pattern === 'board') {
      // Gloss sheen
      const gx = width * 0.28;
      const gy = height * 0.22;
      const gr = Math.max(width, height) * 0.72;
      const sheen = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      sheen.addColorStop(0, brightBg ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.06)');
      sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, width, height);

      // Subtle marker / chalk smudges (deterministic)
      if (!lowEndMode) {
        const smudges = [
          { x: 0.2, y: 0.34, rx: 0.09, ry: 0.04, rot: -0.25 },
          { x: 0.78, y: 0.62, rx: 0.11, ry: 0.05, rot: 0.35 },
          { x: 0.48, y: 0.82, rx: 0.07, ry: 0.03, rot: -0.1 },
        ];
        ctx.fillStyle = brightBg ? 'rgba(15, 23, 42, 0.018)' : 'rgba(255, 255, 255, 0.025)';
        for (const sm of smudges) {
          ctx.beginPath();
          ctx.ellipse(
            sm.x * width,
            sm.y * height,
            sm.rx * width,
            sm.ry * height,
            sm.rot,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      }

      // Faint inner board frame edge
      const inset = Math.max(8, Math.round(16 * scaleFactor));
      ctx.strokeStyle = brightBg ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = Math.max(1.5, 2.2 * scaleFactor);
      drawRoundedRectPath(ctx, inset, inset, width - inset * 2, height - inset * 2, 14 * scaleFactor);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 1c-2. Subtle deterministic film/paper grain when requested (skipped in lowEndMode)
  if (bg.grain && bg.pattern !== 'paper' && !lowEndMode) {
    if (!cache.paperGrainCanvas) {
      const tileSize = 180;
      const surf = createOffscreenSurface(tileSize, tileSize);
      if (surf?.ctx) {
        const pctx = surf.ctx;
        const rand = mulberry32(0x50415045);
        for (let i = 0; i < 420; i++) {
          const gx = rand() * tileSize;
          const gy = rand() * tileSize;
          const dark = rand() > 0.45;
          pctx.fillStyle = dark ? 'rgba(40, 32, 20, 0.045)' : 'rgba(255, 255, 255, 0.06)';
          pctx.fillRect(gx, gy, 1.2, 1.2);
        }
        cache.paperGrainCanvas = surf.canvas;
      }
    }
    if (cache.paperGrainCanvas) {
      ctx.save();
      const tileW = cache.paperGrainCanvas.width;
      const tileH = cache.paperGrainCanvas.height;
      ctx.globalAlpha = brightBg ? 0.72 : 0.42;
      for (let ty = 0; ty < height; ty += tileH) {
        for (let tx = 0; tx < width; tx += tileW) {
          ctx.drawImage(cache.paperGrainCanvas, tx, ty);
        }
      }
      ctx.restore();
    }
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

  // 1e. Edge-anchored subtle geometric motif (concentric rings or corner dot grid)
  if (bg.motif) {
    const corner = bg.motif.corner ?? 'tr';
    const mx = corner === 'tl' || corner === 'bl' ? width * 0.06 : width * 0.94;
    const my = corner === 'tl' || corner === 'tr' ? height * 0.06 : height * 0.94;
    const motifCol = bg.motif.color || palette[1] || (brightBg ? '#0F172A' : '#FFFFFF');
    const motifAlpha = clamp01(bg.motif.opacity ?? (brightBg ? 0.14 : 0.12));
    const pulse = bg.drift ? 1 + Math.sin(localTime * 0.7) * 0.05 : 1;

    ctx.save();
    ctx.strokeStyle = motifCol;
    ctx.fillStyle = motifCol;
    ctx.globalAlpha = motifAlpha;

    if (bg.motif.kind === 'dots') {
      const cols = 4;
      const spacing = Math.max(10, Math.round(24 * scaleFactor * pulse));
      const dotR = Math.max(1.2, 2.5 * scaleFactor);
      const dirX = corner === 'tl' || corner === 'bl' ? 1 : -1;
      const dirY = corner === 'tl' || corner === 'tr' ? 1 : -1;
      for (let row = 0; row < cols; row++) {
        for (let col = 0; col < cols; col++) {
          ctx.beginPath();
          ctx.arc(mx + dirX * col * spacing, my + dirY * row * spacing, dotR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      ctx.lineWidth = Math.max(1.2, 2 * scaleFactor);
      const rot = bg.drift ? localTime * 0.09 : 0;
      for (let rIdx = 0; rIdx < 3; rIdx++) {
        const radius = (0.085 + rIdx * 0.052) * shortSide * pulse;
        const arcOffset = rot * (rIdx % 2 === 0 ? 1 : -1) + rIdx * 0.6;
        ctx.beginPath();
        ctx.arc(mx, my, radius, arcOffset, arcOffset + Math.PI * 1.45);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  const canFilter =
    !lowEndMode &&
    'filter' in ctx &&
    typeof (ctx as CanvasRenderingContext2D).filter === 'string';

  // 2. Camera transform around layers only (not background)
  const cam = evaluateCamera(scene.camera, localTime);
  const hasCamera = Math.abs(cam.zoom - 1) > 0.001;
  if (hasCamera) {
    ctx.save();
    ctx.translate(cam.cx * width, cam.cy * height);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.cx * width, -cam.cy * height);
  }

  // 2b. Layers
  for (const layer of scene.layers) {
    const lStart = layer.start ?? 0;
    const lEnd = layer.end ?? scene.duration;
    if (localTime < lStart || localTime > lEnd) continue;

    const anim = evaluateAnimations(layer, localTime, width, height, scaleFactor);
    if (anim.opacity <= 0.005) continue;

    const motionPos = evaluateLayerMotion(layer.motion, layer.x, layer.y, localTime);
    const px = motionPos.x * width + anim.offsetX;
    const py = motionPos.y * height + anim.offsetY;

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
        ctx.arc((dx - motionPos.x) * width, (dy - motionPos.y) * height, p.r * shortSide, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    // PATH (SVG d string on custom viewBox, deterministic wobble, drawOn/strokeIn, optional marker pen)
    if (layer.type === 'path' && layer.d) {
      const vb = parseViewBox(layer.viewBox);
      const sizePx = Math.max(12, (layer.size ?? 140) * scaleFactor);
      const fitScale = sizePx / Math.max(vb.vw, vb.vh);
      const wobble = layer.wobble ?? 0;
      const flattened = getFlattenedPath(cache, layer.d, layer.id, wobble, lowEndMode);
      const strokeColor = layer.stroke || layer.color || palette[3] || '#1F2421';
      const strokeW = Math.max(1.2, (layer.strokeWidth ?? 2.8) * scaleFactor) / fitScale;

      applyShadowAndGlow(ctx, layer, scaleFactor, lowEndMode, false);

      ctx.save();
      ctx.scale(fitScale, fitScale);
      ctx.translate(-(vb.minX + vb.vw / 2), -(vb.minY + vb.vh / 2));

      const tip = drawFlattenedPathProgress(ctx, flattened, anim.drawProgress, {
        strokeColor,
        lineWidth: strokeW,
        lineCap: layer.lineCap ?? 'round',
        fillColor: layer.fill,
      });

      ctx.restore();

      if (
        layer.pen &&
        tip &&
        anim.drawProgress > 0.01 &&
        anim.drawProgress < 0.995
      ) {
        const tipX = (tip.endX - (vb.minX + vb.vw / 2)) * fitScale;
        const tipY = (tip.endY - (vb.minY + vb.vh / 2)) * fitScale;
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        drawMarkerPen(
          ctx,
          tipX,
          tipY,
          layer.pen.color || strokeColor,
          scaleFactor
        );
      }

      ctx.restore();
      continue;
    }

    // ICON (supports drawOn / strokeIn progressively via SVG flattener)
    if (layer.type === 'icon') {
      const key = (layer.name || '').trim().toLowerCase();
      const iconD = ICON_PATHS[key] ?? FALLBACK_ICON_PATH;
      const sizePx = Math.max(12, (layer.size ?? 64) * scaleFactor);
      const color = layer.color || layer.stroke || layer.fill || palette[1] || '#F5C451';
      applyShadowAndGlow(ctx, layer, scaleFactor, lowEndMode, false);

      if (anim.drawProgress < 0.999) {
        const flattened = getFlattenedPath(cache, iconD, layer.id, 0, lowEndMode);
        ctx.save();
        ctx.translate(-sizePx / 2, -sizePx / 2);
        ctx.scale(sizePx / 24, sizePx / 24);
        drawFlattenedPathProgress(ctx, flattened, anim.drawProgress, {
          strokeColor: color,
          lineWidth: layer.strokeWidth ?? 2,
          lineCap: 'round',
        });
        ctx.restore();
      } else {
        const path = getIconPath2D(layer.name);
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

    // TEXT (supports counter, rich runs, writeOn, wordByWord, highlightSweep, typewriter, gradient)
    if (layer.type === 'text' && (layer.counter || (layer.runs && layer.runs.length > 0) || layer.text)) {
      const baseFontPx = Math.max(14, (layer.fontSize ?? 48) * scaleFactor);
      const fontWeight = String(layer.fontWeight ?? '600');
      const resolvedLayerFont = layer.fontFamily ? getFontStackFromDOM(layer.fontFamily) : fontFamily;
      const maxWidthPx = Math.min(Math.max(80, (layer.maxWidth ?? 0.84) * width), width * 0.88);
      const maxHeightPx = height * 0.76;
      const align = layer.align || 'center';
      const stylePrefix = layer.italic ? 'italic ' : '';
      const lineHeightMul = layer.lineHeight ?? 1.24;
      const letterSpacingPx = (layer.letterSpacing ?? 0) * scaleFactor;
      const isWriteOn = anim.writeProgress < 0.999;

      // 1) RICH RUNS RENDERING
      if (layer.runs && layer.runs.length > 0 && !layer.counter) {
        const runsSig = layer.runs
          .map((r) => `${r.text}|${r.color ?? ''}|${r.weight ?? ''}|${r.bg ?? ''}|${r.underline ?? ''}`)
          .join('§');
        const layoutKey = `runs:${layer.id}:${width}x${height}:${layer.fontFamily ?? ''}:${fontWeight}:${baseFontPx}:${maxWidthPx}:${lineHeightMul}:${letterSpacingPx}:${layer.italic ? 1 : 0}:${runsSig}`;

        const layout = computeFittedStyledLayout(
          ctx,
          cache,
          layoutKey,
          layer.runs,
          baseFontPx,
          fontWeight,
          resolvedLayerFont,
          maxWidthPx,
          maxHeightPx,
          language,
          Boolean(layer.italic),
          lineHeightMul,
          letterSpacingPx
        );

        const totalBlockH = layout.lines.length * layout.lineHeight;
        const { ox, oy } = getAnchorOffsets(layer.anchor, maxWidthPx, totalBlockH);
        const defaultColor = layer.color || palette[3] || '#F8FAFC';

        ctx.font = `${stylePrefix}${fontWeight} ${layout.fontSize}px ${resolvedLayerFont}`;
        const measuredLines = layout.lines.map((line) => {
          const lineText = line.segments.map((s) => s.text).join('');
          const lineLetterSpacing = hasComplexIndicOrArabicScript(lineText) ? 0 : letterSpacingPx;
          const measuredLineW = measureTextWidthWithSpacing(ctx, lineText, lineLetterSpacing);
          const positions: Array<{ segX: number; segW: number }> = [];
          let prefix = '';
          let prevEnd = 0;
          for (const seg of line.segments) {
            const nextPrefix = prefix + seg.text;
            const endOff = measureTextWidthWithSpacing(ctx, nextPrefix, lineLetterSpacing);
            const segW = Math.max(0, endOff - prevEnd);
            positions.push({ segX: prevEnd, segW });
            prefix = nextPrefix;
            prevEnd = endOff;
          }
          return { line, lineLetterSpacing, measuredLineW, positions };
        });

        if (onTextBox) {
          const maxLineW = measuredLines.reduce(
            (m, ml) => Math.max(m, ml.measuredLineW, ml.line.totalWidth),
            0
          );
          const rawW = Math.max(4, maxLineW);
          const rawX =
            align === 'left'
              ? px + ox
              : align === 'right'
                ? px + ox + maxWidthPx - rawW
                : px + ox + (maxWidthPx - rawW) / 2;
          const rawY = py + oy;
          const sx = px + (rawX - px) * anim.scale;
          const sy = py + (rawY - py) * anim.scale;
          const sw = rawW * anim.scale;
          const sh = totalBlockH * anim.scale;
          const z = hasCamera ? cam.zoom : 1;
          onTextBox({
            layerId: layer.id,
            x: hasCamera ? cam.cx * width + (sx - cam.cx * width) * z : sx,
            y: hasCamera ? cam.cy * height + (sy - cam.cy * height) * z : sy,
            w: sw * z,
            h: sh * z,
            fontSize: layout.fontSize * anim.scale * z,
          });
        }

        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';

        const isWordReveal = anim.wordProgress < 1;
        const totalWords = Math.max(1, layout.totalWords);
        const revealedFloat = anim.wordProgress * totalWords;

        for (let li = 0; li < measuredLines.length; li++) {
          const { line, lineLetterSpacing, measuredLineW, positions } = measuredLines[li];
          const lineProgress = isWriteOn
            ? clamp01(anim.writeProgress * measuredLines.length - li)
            : 1;
          if (lineProgress <= 0.002) continue;

          const lineStartX =
            align === 'left'
              ? ox
              : align === 'right'
                ? ox + maxWidthPx - measuredLineW
                : ox + (maxWidthPx - measuredLineW) / 2;
          const lineY = oy + li * layout.lineHeight;

          const clipNeeded = isWriteOn && lineProgress < 0.999;
          if (clipNeeded) {
            ctx.save();
            const pad = Math.max(8, layout.fontSize * 0.25);
            ctx.beginPath();
            ctx.rect(
              lineStartX - pad,
              lineY - pad * 0.6,
              (measuredLineW + pad * 2) * lineProgress,
              layout.lineHeight + pad * 1.2
            );
            ctx.clip();
          }

          const segStates = line.segments.map((seg, si) => {
            const pos = positions[si] || { segX: 0, segW: seg.width };
            const absSegX = lineStartX + pos.segX;
            const segW = pos.segW;
            let visible = true;
            let wordAlpha = 1;
            let wordOffsetY = 0;
            let wordScale = 1;

            if (isWordReveal && !seg.isSpace && seg.wordIndex >= 0) {
              const wordT = clamp01(revealedFloat - seg.wordIndex);
              if (wordT <= 0.01) {
                visible = false;
              } else {
                const easedW = applyEasing(wordT, 'backOut');
                wordAlpha = Math.min(1, wordT * 1.4);
                wordOffsetY = (1 - easedW) * 10 * scaleFactor;
                wordScale = 0.92 + 0.08 * easedW;
              }
            }

            return { seg, absSegX, segW, visible, wordAlpha, wordOffsetY, wordScale };
          });

          // Pass 1: Highlight pills and underline strokes (measured via cumulative prefix measureText)
          const padX = Math.max(4, layout.fontSize * 0.17);
          const padY = Math.max(2, layout.fontSize * 0.1);
          for (const st of segStates) {
            if (!st.visible || st.seg.isSpace) continue;
            const { seg, absSegX, segW, wordAlpha, wordOffsetY, wordScale } = st;
            if (!seg.bg && !seg.underline) continue;

            const drawDecorations = (baseX: number, baseY: number) => {
              if (seg.bg) {
                const pillW = (segW + padX * 2) * anim.highlightProgress;
                const pillH = layout.fontSize * 1.16 + padY * 2;
                const pillLeft = baseX - padX;
                const pillTop = baseY - padY * 0.5;
                if (pillW > 1) {
                  ctx.save();
                  ctx.globalAlpha = clamp01(anim.opacity * wordAlpha);
                  ctx.fillStyle = seg.bg;
                  drawRoundedRectPath(
                    ctx,
                    pillLeft,
                    pillTop,
                    pillW,
                    pillH,
                    Math.max(4, layout.fontSize * 0.18)
                  );
                  ctx.fill();
                  ctx.restore();
                }
              }

              if (seg.underline) {
                const ulH = Math.max(2, layout.fontSize * 0.1);
                const ulW = segW * anim.highlightProgress;
                if (ulW > 1) {
                  ctx.save();
                  ctx.globalAlpha = clamp01(anim.opacity * wordAlpha * 0.92);
                  ctx.fillStyle = seg.underline;
                  drawRoundedRectPath(
                    ctx,
                    baseX,
                    baseY + layout.fontSize * 1.04,
                    ulW,
                    ulH,
                    ulH / 2
                  );
                  ctx.fill();
                  ctx.restore();
                }
              }
            };

            if (Math.abs(wordScale - 1) > 0.002) {
              const segCx = absSegX + segW / 2;
              const segCy = lineY + wordOffsetY + layout.fontSize * 0.55;
              ctx.save();
              ctx.translate(segCx, segCy);
              ctx.scale(wordScale, wordScale);
              drawDecorations(-segW / 2, -layout.fontSize * 0.55);
              ctx.restore();
            } else {
              drawDecorations(absSegX, lineY + wordOffsetY);
              if (onStyledPill && seg.bg && anim.highlightProgress > 0.5) {
                const pillW = (segW + padX * 2) * anim.highlightProgress;
                const pillH = layout.fontSize * 1.16 + padY * 2;
                onStyledPill({
                  layerId: layer.id,
                  text: seg.text,
                  pillX: px + (absSegX - padX) * anim.scale,
                  pillY: py + (lineY + wordOffsetY - padY * 0.5) * anim.scale,
                  pillW: pillW * anim.scale,
                  pillH: pillH * anim.scale,
                  glyphX: px + absSegX * anim.scale,
                  glyphW: segW * anim.scale,
                });
              }
            }
          }

          // Pass 2: Crisp text glyphs drawn cleanly on top of all pills
          for (const st of segStates) {
            if (!st.visible) continue;
            const { seg, absSegX, segW, wordAlpha, wordOffsetY, wordScale } = st;
            const drawRunText = (baseX: number, baseY: number) => {
              ctx.save();
              ctx.globalAlpha = clamp01(anim.opacity * wordAlpha);
              ctx.font = `${stylePrefix}${String(seg.weight ?? fontWeight)} ${layout.fontSize}px ${resolvedLayerFont}`;
              ctx.fillStyle = seg.color || defaultColor;
              if (!seg.bg) {
                applyShadowAndGlow(ctx, layer, scaleFactor, lowEndMode, true);
              }
              drawTextWithOptionalSpacing(ctx, seg.text, baseX, baseY, lineLetterSpacing);
              ctx.restore();
            };

            if (Math.abs(wordScale - 1) > 0.002) {
              const segCx = absSegX + segW / 2;
              const segCy = lineY + wordOffsetY + layout.fontSize * 0.55;
              ctx.save();
              ctx.translate(segCx, segCy);
              ctx.scale(wordScale, wordScale);
              drawRunText(-segW / 2, -layout.fontSize * 0.55);
              ctx.restore();
            } else {
              drawRunText(absSegX, lineY + wordOffsetY);
            }
          }

          if (clipNeeded) {
            ctx.restore();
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

      const layoutKey = `${layer.id}:${width}x${height}:${layer.fontFamily ?? ''}:${fontWeight}:${baseFontPx}:${maxWidthPx}:${lineHeightMul}:${letterSpacingPx}:${layer.italic ? 1 : 0}:${layoutTextForSizing}`;

      const layout = computeFittedTextLayout(
        ctx,
        cache,
        layoutKey,
        layoutTextForSizing,
        baseFontPx,
        fontWeight,
        resolvedLayerFont,
        maxWidthPx,
        maxHeightPx,
        language,
        Boolean(layer.italic),
        lineHeightMul,
        letterSpacingPx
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

      ctx.font = `${stylePrefix}${fontWeight} ${layout.fontSize}px ${resolvedLayerFont}`;

      if (onTextBox) {
        let maxLineW = 0;
        for (const l of visibleLines) {
          const mw = measureTextWidthWithSpacing(ctx, l, letterSpacingPx);
          if (mw > maxLineW) maxLineW = mw;
        }
        const rawW = Math.max(4, maxLineW);
        const rawX =
          align === 'left'
            ? px + ox
            : align === 'right'
              ? px + ox + maxWidthPx - rawW
              : px + ox + (maxWidthPx - rawW) / 2;
        const rawY = py + oy;
        const sx = px + (rawX - px) * anim.scale;
        const sy = py + (rawY - py) * anim.scale;
        const sw = rawW * anim.scale;
        const sh = totalBlockH * anim.scale;
        const z = hasCamera ? cam.zoom : 1;
        onTextBox({
          layerId: layer.id,
          x: hasCamera ? cam.cx * width + (sx - cam.cx * width) * z : sx,
          y: hasCamera ? cam.cy * height + (sy - cam.cy * height) * z : sy,
          w: sw * z,
          h: sh * z,
          fontSize: layout.fontSize * anim.scale * z,
        });
      }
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
              const easedW = applyEasing(wordT, 'backOut');
              const lift = (1 - easedW) * 10 * scaleFactor;
              const wordScale = 0.92 + 0.08 * easedW;
              ctx.save();
              ctx.globalAlpha = clamp01(anim.opacity * Math.min(1, wordT * 1.4));
              if (Math.abs(wordScale - 1) > 0.002) {
                ctx.translate(cursorX + tokW / 2, lineY + lift + layout.fontSize * 0.55);
                ctx.scale(wordScale, wordScale);
                drawTextWithOptionalSpacing(ctx, tok, -tokW / 2, -layout.fontSize * 0.55, letterSpacingPx);
              } else {
                drawTextWithOptionalSpacing(ctx, tok, cursorX, lineY + lift, letterSpacingPx);
              }
              ctx.restore();
            }
            cursorX += tokW;
          }
          ctx.restore();
        }
      } else {
        for (let li = 0; li < visibleLines.length; li++) {
          const lineStr = visibleLines[li];
          const lineY = oy + li * layout.lineHeight;
          const lineProgress = isWriteOn
            ? clamp01(anim.writeProgress * visibleLines.length - li)
            : 1;
          if (lineProgress <= 0.002) continue;

          if (isWriteOn && lineProgress < 0.999) {
            const lineW = Math.max(8, ctx.measureText(lineStr).width);
            const lineLeft =
              align === 'left'
                ? ox
                : align === 'right'
                  ? ox + maxWidthPx - lineW
                  : ox + (maxWidthPx - lineW) / 2;
            const pad = Math.max(8, layout.fontSize * 0.25);
            ctx.save();
            ctx.beginPath();
            ctx.rect(
              lineLeft - pad,
              lineY - pad * 0.6,
              (lineW + pad * 2) * lineProgress,
              layout.lineHeight + pad * 1.2
            );
            ctx.clip();
            drawTextWithOptionalSpacing(ctx, lineStr, drawX, lineY, letterSpacingPx);
            ctx.restore();
          } else {
            drawTextWithOptionalSpacing(
              ctx,
              lineStr,
              drawX,
              lineY,
              letterSpacingPx
            );
          }
        }
      }

      ctx.restore();
      continue;
    }

    // Legacy unsupported layers from older projects are silently skipped
    if (layer.type === 'character' || layer.type === 'bubble') {
      ctx.restore();
      continue;
    }

    ctx.restore();
  }

  if (hasCamera) {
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
  const prevScene = activeIdx > 0 ? scenes[activeIdx - 1] : null;
  const transType = prevScene?.transitionOut?.type ?? 'none';
  const transDur =
    prevScene && transType !== 'none'
      ? Math.min(
          prevScene.duration * 0.4,
          currentScene.duration * 0.9,
          prevScene.transitionOut?.duration ?? 0.45
        )
      : 0;

  const inTransition = Boolean(prevScene && transDur > 0 && localTime < transDur);
  const rawProgress =
    inTransition && transDur > 0 ? Math.min(1, Math.max(0, localTime / transDur)) : 0;

  options.onFrameInfo?.({
    activeIdx,
    localTime,
    inTransition,
    progress: rawProgress,
  });

  ctx.clearRect(0, 0, width, height);

  if (!inTransition || !prevScene) {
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
      lowEndMode,
      options.onTextBox,
      options.onStyledPill
    );
    return;
  }

  const progress = applyEasing(rawProgress, 'easeInOut');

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
      lowEndMode,
      options.onTextBox,
      options.onStyledPill
    );
    return;
  }

  offscreen.ctxA.clearRect(0, 0, width, height);
  renderSingleScene(
    offscreen.ctxA,
    prevScene,
    prevScene.duration,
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
    currentScene,
    localTime,
    width,
    height,
    sceneDoc.meta.language,
    fontStack,
    sceneDoc.meta.palette,
    options.images,
    cache,
    lowEndMode,
    options.onTextBox,
    options.onStyledPill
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
    case 'accent-wipe': {
      const leadX = progress * (width + width * 0.22);
      const slant = width * 0.12;
      const bandW = Math.max(12, width * 0.085);
      const accentCol = sceneDoc.meta.palette[1] || prevScene.background.colors[1] || '#F5C451';
      ctx.drawImage(offscreen.canvasA, 0, 0, width, height);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(leadX, 0);
      ctx.lineTo(leadX - slant, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(offscreen.canvasB, 0, 0, width, height);
      ctx.restore();

      ctx.save();
      ctx.fillStyle = accentCol;
      ctx.beginPath();
      ctx.moveTo(leadX - bandW, 0);
      ctx.lineTo(leadX, 0);
      ctx.lineTo(leadX - slant, height);
      ctx.lineTo(leadX - slant - bandW, height);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'scale-through': {
      const outScale = 1 + 0.34 * progress;
      ctx.save();
      ctx.globalAlpha = clamp01(1 - progress * 1.15);
      ctx.translate(width / 2, height / 2);
      ctx.scale(outScale, outScale);
      ctx.drawImage(offscreen.canvasA, -width / 2, -height / 2, width, height);
      ctx.restore();

      const inScale = 0.86 + 0.14 * progress;
      ctx.save();
      ctx.globalAlpha = clamp01(progress);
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
