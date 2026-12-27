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

export function getCaptionPreset(name?: string): CaptionPreset {
  if (name && Object.prototype.hasOwnProperty.call(CAPTION_PRESETS, name)) {
    return CAPTION_PRESETS[name];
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
