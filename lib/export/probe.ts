export const PROBE_COLS = 7;
export const PROBE_ROWS = 9;
export const PROBE_TOP_RATIO = 0.62;
export const SENTINEL_COUNT = 15;
export const SENTINEL_INTERVAL = 45;
export const PROBE_DARK_THRESHOLD = 6;
export const PROBE_MIN_DISTINCT_COLORS = 3;
export const SENTINEL_BLANK_FAIL_RATIO = 0.8;

export interface ProbePoint {
  x: number;
  y: number;
}

export interface ProbeClassification {
  blank: boolean;
  pixelCount: number;
  maxChannel: number;
  meanLuma: number;
  distinctColors: number;
}

export interface ClassifyProbeOptions {
  darkThreshold?: number;
  minDistinctColors?: number;
}

/**
 * Generates deterministic integer coordinates across a `cols x rows` grid
 * strictly inside the top `maxYRatio` (default 62%) of a frame, avoiding captions.
 */
export function sampleGridCoords(
  width: number,
  height: number,
  cols = PROBE_COLS,
  rows = PROBE_ROWS,
  maxYRatio = PROBE_TOP_RATIO
): ProbePoint[] {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const safeCols = Math.max(1, Math.floor(cols));
  const safeRows = Math.max(1, Math.floor(rows));
  const maxY = Math.max(0, Math.min(h - 1, Math.floor(h * maxYRatio) - 1));

  const points: ProbePoint[] = [];
  for (let r = 0; r < safeRows; r += 1) {
    const y = Math.min(
      maxY,
      Math.max(0, Math.floor(((r + 0.5) / safeRows) * (maxY + 1)))
    );
    for (let c = 0; c < safeCols; c += 1) {
      const x = Math.min(
        w - 1,
        Math.max(0, Math.floor(((c + 0.5) / safeCols) * w))
      );
      points.push({ x, y });
    }
  }
  return points;
}

/**
 * Generates deterministic 15-point sentinel coordinates (5x3) in the top 62% of a frame.
 */
export function sentinelCoords(
  width: number,
  height: number,
  count = SENTINEL_COUNT,
  maxYRatio = PROBE_TOP_RATIO
): ProbePoint[] {
  if (count === 15) {
    return sampleGridCoords(width, height, 5, 3, maxYRatio);
  }
  const cols = Math.max(1, Math.round(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / cols));
  return sampleGridCoords(width, height, cols, rows, maxYRatio).slice(0, count);
}

/**
 * Parses a CSS `#rgb` or `#rrggbb` hex string and returns normalized BT.709 luma (0..1).
 */
export function hexColorLuma(hex: string | undefined | null): number {
  if (typeof hex !== 'string') return 0;
  const cleaned = hex.trim().replace(/^#/, '');
  let r = 0;
  let g = 0;
  let b = 0;

  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    r = parseInt(cleaned[0] + cleaned[0], 16);
    g = parseInt(cleaned[1] + cleaned[1], 16);
    b = parseInt(cleaned[2] + cleaned[2], 16);
  } else if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    r = parseInt(cleaned.slice(0, 2), 16);
    g = parseInt(cleaned.slice(2, 4), 16);
    b = parseInt(cleaned.slice(4, 6), 16);
  } else {
    return 0;
  }

  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Classifies an array of RGBA pixel samples (length = N * 4).
 * Transparent pixels (`alpha === 0`) are weighted to `[0, 0, 0]` so uncopied
 * transparent OffscreenCanvas surfaces are detected as blank.
 */
export function classifyProbe(
  rgbaSamples: Uint8ClampedArray | Uint8Array | readonly number[],
  opts: ClassifyProbeOptions = {}
): ProbeClassification {
  const darkThreshold = opts.darkThreshold ?? PROBE_DARK_THRESHOLD;
  const minDistinctColors = opts.minDistinctColors ?? PROBE_MIN_DISTINCT_COLORS;
  const pixelCount = Math.floor(rgbaSamples.length / 4);

  if (pixelCount <= 0) {
    return {
      blank: true,
      pixelCount: 0,
      maxChannel: 0,
      meanLuma: 0,
      distinctColors: 0,
    };
  }

  let maxChannel = 0;
  let lumaSum = 0;
  const buckets = new Set<number>();

  for (let i = 0; i < pixelCount; i += 1) {
    const base = i * 4;
    const rawR = Number(rgbaSamples[base]) || 0;
    const rawG = Number(rgbaSamples[base + 1]) || 0;
    const rawB = Number(rgbaSamples[base + 2]) || 0;
    const rawA = rgbaSamples[base + 3] === undefined ? 255 : Number(rgbaSamples[base + 3]) || 0;
    const aNorm = Math.max(0, Math.min(1, rawA / 255));

    const r = Math.max(0, Math.min(255, Math.round(rawR * aNorm)));
    const g = Math.max(0, Math.min(255, Math.round(rawG * aNorm)));
    const b = Math.max(0, Math.min(255, Math.round(rawB * aNorm)));

    if (r > maxChannel) maxChannel = r;
    if (g > maxChannel) maxChannel = g;
    if (b > maxChannel) maxChannel = b;

    lumaSum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

    const quantized = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    buckets.add(quantized);
  }

  const meanLuma = lumaSum / pixelCount;
  const distinctColors = buckets.size;
  const blank = maxChannel <= darkThreshold || distinctColors < minDistinctColors;

  return {
    blank,
    pixelCount,
    maxChannel,
    meanLuma,
    distinctColors,
  };
}

/**
 * Checks whether periodic per-frame sentinels indicate a mid-export copy collapse
 * after the initial pre-export probe verified a non-blank picture.
 */
export function shouldFailSentinels(
  blankSentinels: number,
  totalSentinels: number,
  initialVerifiedNonBlank: boolean
): boolean {
  if (!initialVerifiedNonBlank || totalSentinels <= 0) return false;
  return blankSentinels / totalSentinels >= SENTINEL_BLANK_FAIL_RATIO;
}

/**
 * Compact privacy-safe summary of a probe classification for export diagnostics.
 */
export function formatProbeSummary(probe: ProbeClassification): string {
  const status = probe.blank ? 'blank' : 'ok';
  return `${status}(max=${probe.maxChannel},c=${probe.distinctColors})`;
}

export interface FinalizeCompositeFrameInput<TCtx> {
  ctx: TCtx;
  drawCaptionsFn: (ctx: TCtx) => void;
  sampleSentinel?: boolean;
  readSentinelProbe: (ctx: TCtx) => ProbeClassification;
}

export interface FinalizeCompositeFrameResult {
  sentinelBlank: boolean | null;
  sentinelProbe: ProbeClassification | null;
}

/**
 * Pure helper coordinating composite finalization order:
 * 1. Draw captions onto the already-populated composite context (`clear: false`)
 * 2. Run the sentinel probe strictly AFTER captions are drawn so any wipe is caught
 */
export function finalizeCompositeFrame<TCtx>(
  input: FinalizeCompositeFrameInput<TCtx>
): FinalizeCompositeFrameResult {
  input.drawCaptionsFn(input.ctx);
  if (!input.sampleSentinel) {
    return { sentinelBlank: null, sentinelProbe: null };
  }
  const probe = input.readSentinelProbe(input.ctx);
  return {
    sentinelBlank: probe.blank,
    sentinelProbe: probe,
  };
}
