import { clamp, ease, type FrameCaptionWord } from '@/lib/engine';

export interface CaptionPreset {
  fontFamily: string;
  fontWeight: number;
  baseHeightRatio: number;
  maxWidthRatio: number;
  yRatio: number;
  strokeWidthRatio: number;
  fillColor: string;
  strokeColor: string;
  popWindow: number;
  popStartScale: number;
}

export const CAPTION_FONT_STACK =
  '"Noto Sans Bengali","Hind Siliguri","Noto Sans","Segoe UI",system-ui,sans-serif';

export const CAPTION_SIZES = ['s', 'm', 'l', 'xl'] as const;
export type CaptionSize = (typeof CAPTION_SIZES)[number];

export const CAPTION_COLORS = [
  'white',
  'yellow',
  'cyan',
  'green',
  'pink',
  'orange',
] as const;
export type CaptionColor = (typeof CAPTION_COLORS)[number];

export const CAPTION_POSITIONS = ['top', 'middle', 'lower', 'bottom'] as const;
export type CaptionPosition = (typeof CAPTION_POSITIONS)[number];

export interface CaptionStyleSpec {
  size: CaptionSize;
  color: CaptionColor;
  position: CaptionPosition;
}

export const CAPTION_SIZE_RATIOS: Record<CaptionSize, number> = {
  s: 0.06,
  m: 0.075,
  l: 0.095,
  xl: 0.115,
};

export const CAPTION_COLOR_HEX: Record<CaptionColor, string> = {
  white: '#ffffff',
  yellow: '#fde047',
  cyan: '#22d3ee',
  green: '#4ade80',
  pink: '#f472b6',
  orange: '#fb923c',
};

export const CAPTION_POSITION_Y: Record<CaptionPosition, number> = {
  top: 0.22,
  middle: 0.5,
  lower: 0.7,
  bottom: 0.8,
};

export const DEFAULT_CAPTION_STYLE: CaptionStyleSpec = {
  size: 'm',
  color: 'white',
  position: 'lower',
};

export const MAX_CAPTION_STYLE_ID_LEN = 48;

const CAPTION_SAFE_MIN_Y = 0.12;
const CAPTION_SAFE_MAX_Y = 0.88;

const SIZE_SET = new Set<string>(CAPTION_SIZES);
const COLOR_SET = new Set<string>(CAPTION_COLORS);
const POSITION_SET = new Set<string>(CAPTION_POSITIONS);

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 1;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function strokeForFill(fillHex: string): string {
  return hexLuminance(fillHex) >= 0.42 ? '#0b0b10' : '#ffffff';
}

export function clampCaptionSizeStep(base: CaptionSize, delta: number): CaptionSize {
  const idx = CAPTION_SIZES.indexOf(base);
  const safeIdx = idx >= 0 ? idx : 1;
  const nextIdx = Math.max(0, Math.min(CAPTION_SIZES.length - 1, safeIdx + Math.trunc(delta)));
  return CAPTION_SIZES[nextIdx];
}

export function parseCaptionStyleId(id?: string): CaptionStyleSpec | null {
  if (!id || typeof id !== 'string') return null;
  const clean = id.trim().toLowerCase();
  if (!clean || clean.length > MAX_CAPTION_STYLE_ID_LEN) return null;
  if (clean === 'default') return { ...DEFAULT_CAPTION_STYLE };
  const parts = clean.split('-');
  if (parts.length !== 3) return null;
  const [size, color, position] = parts;
  if (!SIZE_SET.has(size) || !COLOR_SET.has(color) || !POSITION_SET.has(position)) {
    return null;
  }
  return {
    size: size as CaptionSize,
    color: color as CaptionColor,
    position: position as CaptionPosition,
  };
}

export function captionStyleId(spec: Partial<CaptionStyleSpec>): string {
  const size = spec.size && SIZE_SET.has(spec.size) ? spec.size : DEFAULT_CAPTION_STYLE.size;
  const color = spec.color && COLOR_SET.has(spec.color) ? spec.color : DEFAULT_CAPTION_STYLE.color;
  const position =
    spec.position && POSITION_SET.has(spec.position)
      ? spec.position
      : DEFAULT_CAPTION_STYLE.position;
  return `${size}-${color}-${position}`;
}

export const CAPTION_PRESETS: Record<string, CaptionPreset> = {
  default: {
    fontFamily: CAPTION_FONT_STACK,
    fontWeight: 800,
    baseHeightRatio: 0.075,
    maxWidthRatio: 0.86,
    yRatio: 0.7,
    strokeWidthRatio: 0.12,
    fillColor: '#ffffff',
    strokeColor: '#0b0b10',
    popWindow: 0.3,
    popStartScale: 0.85,
  },
};

function buildPresetFromStyle(style: CaptionStyleSpec): CaptionPreset {
  const baseHeightRatio = CAPTION_SIZE_RATIOS[style.size];
  const halfHeight = baseHeightRatio * 0.5;
  const rawY = CAPTION_POSITION_Y[style.position];
  const yRatio = Math.max(
    CAPTION_SAFE_MIN_Y + halfHeight,
    Math.min(CAPTION_SAFE_MAX_Y - halfHeight, rawY)
  );
  const fillColor = CAPTION_COLOR_HEX[style.color];
  return {
    fontFamily: CAPTION_FONT_STACK,
    fontWeight: 800,
    baseHeightRatio,
    maxWidthRatio: 0.86,
    yRatio,
    strokeWidthRatio: 0.12,
    fillColor,
    strokeColor: strokeForFill(fillColor),
    popWindow: 0.3,
    popStartScale: 0.85,
  };
}

export function getCaptionPreset(name?: string): CaptionPreset {
  if (name && Object.prototype.hasOwnProperty.call(CAPTION_PRESETS, name)) {
    return CAPTION_PRESETS[name];
  }
  const parsed = parseCaptionStyleId(name);
  if (parsed) {
    if (
      parsed.size === DEFAULT_CAPTION_STYLE.size &&
      parsed.color === DEFAULT_CAPTION_STYLE.color &&
      parsed.position === DEFAULT_CAPTION_STYLE.position
    ) {
      return CAPTION_PRESETS.default;
    }
    return buildPresetFromStyle(parsed);
  }
  return CAPTION_PRESETS.default;
}

/**
 * Pure helper: shrinks `basePx` until `measureWidth(fontSize) <= maxWidthPx` (min 10px).
 */
export function fitFontSize(
  measureWidth: (fontPx: number) => number,
  text: string,
  basePx: number,
  maxWidthPx: number
): number {
  const minPx = 10;
  if (!text) return Math.max(minPx, basePx);
  let size = Math.max(minPx, basePx);
  const measured = measureWidth(size);
  if (measured <= maxWidthPx || measured <= 0) {
    return size;
  }
  size = Math.max(minPx, size * (maxWidthPx / measured));
  // Guard rounding/hinting with one extra check
  let safety = 0;
  while (size > minPx && measureWidth(size) > maxWidthPx && safety < 6) {
    size = Math.max(minPx, size * 0.94);
    safety += 1;
  }
  return size;
}

/**
 * Pure helper: pop-in scale 0.85 -> 1.0 using `outBack` over the first 30% of word progress.
 */
export function captionPopScale(
  progress: number,
  popWindow = 0.3,
  startScale = 0.85
): number {
  const p = clamp(progress, 0, 1);
  if (p >= popWindow) return 1;
  const u = popWindow > 0 ? p / popWindow : 1;
  const k = ease('outBack', u);
  return startScale + (1 - startScale) * k;
}

/**
 * Draws active caption word onto a 2D canvas context.
 * Defaults to clearing the canvas (`clear !== false`) for Preview overlay canvases;
 * pass `clear: false` when compositing onto an already-rendered export frame.
 */
export function drawCaptions(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  words: readonly FrameCaptionWord[] | undefined,
  opts: { width: number; height: number; preset?: string; clear?: boolean }
): void {
  const { width, height, clear = true } = opts;
  if (clear !== false) {
    ctx.clearRect(0, 0, width, height);
  }
  if (!words || words.length === 0 || width <= 0 || height <= 0) return;

  const active = words[0];
  if (!active || !active.text) return;

  const preset = getCaptionPreset(opts.preset);
  const basePx = height * preset.baseHeightRatio;
  const maxWidthPx = width * preset.maxWidthRatio;

  ctx.save();
  ctx.direction = 'inherit';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const fontPx = fitFontSize(
    (px) => {
      ctx.font = `${preset.fontWeight} ${px.toFixed(2)}px ${preset.fontFamily}`;
      return ctx.measureText(active.text).width;
    },
    active.text,
    basePx,
    maxWidthPx
  );

  ctx.font = `${preset.fontWeight} ${fontPx.toFixed(2)}px ${preset.fontFamily}`;
  const scale = captionPopScale(active.progress, preset.popWindow, preset.popStartScale);
  const cx = width * 0.5;
  const cy = height * preset.yRatio;

  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  ctx.lineWidth = Math.max(1, fontPx * preset.strokeWidthRatio);
  ctx.strokeStyle = preset.strokeColor;
  ctx.fillStyle = preset.fillColor;

  ctx.strokeText(active.text, 0, 0);
  ctx.fillText(active.text, 0, 0);
  ctx.restore();
}
