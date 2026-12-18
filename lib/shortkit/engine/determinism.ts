import type { Compositor, ComposeDrawOpts } from './compose';
import { compareStatsForLeak, type LeakCheckResult, type LeakGuard } from './leakGuard';
import type { Heat } from './safety';
import type { SafetyGuard } from './safetyBrowser';
import type { ShortScene } from './types';

export type DeterminismVerdict =
  | 'DETERMINISTIC'
  | 'VISUALLY DETERMINISTIC'
  | 'NOT DETERMINISTIC';

export interface DiffBBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface FrameDiffStats {
  maxDiff: number;
  badPixels: number;
  badPercent: number;
  bbox: DiffBBox | null;
  verdict: DeterminismVerdict;
}

export interface ColdDiffSummary {
  badPixels: number;
  maxDiff: number;
}

export interface DeterminismFrameResult {
  frame: number;
  h1: string;
  h2: string;
  hControl: string;
  exactSame: boolean;
  stats: FrameDiffStats;
  controlStats: FrameDiffStats;
  coldStats?: FrameDiffStats;
  leak: LeakCheckResult;
}

export interface DeterminismFailPreview {
  frame: number;
  width: number;
  height: number;
  maskRgba: Uint8ClampedArray;
  stats: FrameDiffStats;
}

export interface DeterminismRunResult {
  rows: DeterminismFrameResult[];
  overallVerdict: DeterminismVerdict;
  controlVerdict: DeterminismVerdict;
  coldDiff: ColdDiffSummary;
  worstLeak: LeakCheckResult | null;
  firstFail: DeterminismFailPreview | null;
}

export const DEFAULT_DETERMINISM_FRAMES = [0, 60, 120, 180, 240, 299] as const;

/**
 * Pure helper computing sampled frame indices for arbitrary story frame totals.
 * Keeps [0, 60, 120, 180, 240, 299] for standard 300-frame scenes.
 */
export function determinismFrames(totalFrames: number): number[] {
  const n = Math.max(1, Math.round(Number.isFinite(totalFrames) ? totalFrames : 300));
  if (n === 300) return [...DEFAULT_DETERMINISM_FRAMES];
  const last = n - 1;
  const raw = [
    0,
    Math.round(0.2 * last),
    Math.round(0.4 * last),
    Math.round(0.6 * last),
    Math.round(0.8 * last),
    last,
  ];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const f of raw) {
    const clamped = Math.max(0, Math.min(last, f));
    if (!seen.has(clamped)) {
      seen.add(clamped);
      out.push(clamped);
    }
  }
  return out;
}

/**
 * Strided FNV-1a hash of RGBA pixel bytes (matches legacy hash semantics for quick comparison).
 */
export function fnv1aRgbaHash(data: Uint8ClampedArray): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i += 11) {
    hash ^= data[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Pure pixel-by-pixel comparison of two same-size RGBA buffers.
 * Threshold defaults to 2/255 per channel to tolerate harmless 1-LSB GPU rounding.
 */
export function compareFrames(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 2
): FrameDiffStats {
  const totalPixels = Math.max(0, width * height);
  const pixelCount = Math.min(
    totalPixels,
    Math.floor(Math.min(a.length, b.length) / 4)
  );

  let maxDiff = 0;
  let badPixels = 0;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;

  for (let idx = 0; idx < pixelCount; idx++) {
    const off = idx * 4;
    const dr = Math.abs(a[off] - b[off]);
    const dg = Math.abs(a[off + 1] - b[off + 1]);
    const db = Math.abs(a[off + 2] - b[off + 2]);
    const da = Math.abs(a[off + 3] - b[off + 3]);
    const chanMax = Math.max(dr, dg, db, da);
    if (chanMax > maxDiff) {
      maxDiff = chanMax;
    }
    if (chanMax > threshold) {
      badPixels++;
      const x = idx % width;
      const y = (idx - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }

  const badPercent = totalPixels > 0 ? (badPixels / totalPixels) * 100 : 0;
  const bbox: DiffBBox | null =
    badPixels > 0 && x1 >= x0 && y1 >= y0 ? { x0, y0, x1, y1 } : null;

  let verdict: DeterminismVerdict = 'NOT DETERMINISTIC';
  if (badPercent <= 0.05) {
    verdict = 'DETERMINISTIC';
  } else if (badPercent <= 0.5 && maxDiff <= 12) {
    verdict = 'VISUALLY DETERMINISTIC';
  }

  return {
    maxDiff,
    badPixels,
    badPercent,
    bbox,
    verdict,
  };
}

/**
 * Pure helper: given cold-draw, primed A, control C, and post-intermediate B snapshots,
 * records cosmetic coldDiff (cold vs A) without affecting the A→B / A→C verdicts.
 */
export function primeThenCompare(input: {
  cold: Uint8ClampedArray;
  snapA: Uint8ClampedArray;
  snapC: Uint8ClampedArray;
  snapB: Uint8ClampedArray;
  width: number;
  height: number;
  threshold?: number;
}): {
  coldStats: FrameDiffStats;
  stats: FrameDiffStats;
  controlStats: FrameDiffStats;
} {
  const threshold = input.threshold ?? 2;
  return {
    coldStats: compareFrames(input.cold, input.snapA, input.width, input.height, threshold),
    stats: compareFrames(input.snapA, input.snapB, input.width, input.height, threshold),
    controlStats: compareFrames(input.snapA, input.snapC, input.width, input.height, threshold),
  };
}

/**
 * Generates an RGBA diff mask: dimmed frame B for identical pixels, bright magenta where diff > threshold.
 */
export function buildDiffMask(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 2
): Uint8ClampedArray {
  const pixelCount = Math.min(
    Math.max(0, width * height),
    Math.floor(Math.min(a.length, b.length) / 4)
  );
  const out = new Uint8ClampedArray(width * height * 4);

  for (let idx = 0; idx < pixelCount; idx++) {
    const off = idx * 4;
    const chanMax = Math.max(
      Math.abs(a[off] - b[off]),
      Math.abs(a[off + 1] - b[off + 1]),
      Math.abs(a[off + 2] - b[off + 2]),
      Math.abs(a[off + 3] - b[off + 3])
    );
    if (chanMax > threshold) {
      out[off] = 255;
      out[off + 1] = 0;
      out[off + 2] = 220;
      out[off + 3] = 255;
    } else {
      out[off] = Math.round(b[off] * 0.28);
      out[off + 1] = Math.round(b[off + 1] * 0.28);
      out[off + 2] = Math.round(b[off + 2] * 0.28);
      out[off + 3] = 255;
    }
  }

  return out;
}

const VERDICT_RANK: Record<DeterminismVerdict, number> = {
  DETERMINISTIC: 0,
  'VISUALLY DETERMINISTIC': 1,
  'NOT DETERMINISTIC': 2,
};

export function worstDeterminismVerdict(
  verdicts: readonly DeterminismVerdict[]
): DeterminismVerdict {
  let worst: DeterminismVerdict = 'DETERMINISTIC';
  for (const v of verdicts) {
    if (VERDICT_RANK[v] > VERDICT_RANK[worst]) {
      worst = v;
    }
  }
  return worst;
}

export function explainLeakWarning(
  leak: LeakCheckResult | null,
  setId: string
): string | null {
  if (!leak || leak.status !== 'WARNING') return null;
  if (setId === 'pirate-deck') {
    return 'Warm-up cache: character hats/shirts cache by deck-tilt light angle on unseen frames (finite, stops growing once seen).';
  }
  return 'Resource count grew while rendering unseen intermediate frames; re-running checks if cache plateaus.';
}

export interface RunDeterminismOpts {
  scene: ShortScene;
  comp: Compositor;
  drawOpts?: (frame: number) => ComposeDrawOpts | undefined;
  frames?: readonly number[];
  threshold?: number;
  leakGuard?: LeakGuard;
  safetyGuard?: SafetyGuard | null;
  onCooling?: (sec: number, heat: Heat) => void;
  onHotPause?: (heat: Heat) => Promise<'resume' | 'cancel'>;
  signal?: AbortSignal;
}

function captureRgbaSnapshot(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new Uint8ClampedArray(canvas.width * canvas.height * 4);
  }
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return new Uint8ClampedArray(data);
}

const sleep0 = () =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });

export async function runDeterminismCheck(
  opts: RunDeterminismOpts
): Promise<DeterminismRunResult> {
  const totalFrames = Math.max(1, opts.scene.frames);
  const frames = opts.frames ?? determinismFrames(totalFrames);
  const threshold = opts.threshold ?? 2;
  const { width, height } = opts.comp.canvas;

  const rows: DeterminismFrameResult[] = [];
  let worstLeak: LeakCheckResult | null = null;
  let firstFail: DeterminismFailPreview | null = null;
  let coldWorstBadPixels = 0;
  let coldWorstMaxDiff = 0;

  for (let i = 0; i < frames.length; i++) {
    if (opts.signal?.aborted) break;
    const f = frames[i];

    // 0) Prime draw F once (cold cache warm-up), record cold snapshot for cosmetic info only
    opts.comp.draw(f, opts.drawOpts?.(f));
    const snapCold = captureRgbaSnapshot(opts.comp.canvas);
    const beforeSecondDrawStats = opts.scene.stats();

    // 1) Draw F again (primed) -> snapshot A, and check leak on the second draw of F
    opts.comp.draw(f, opts.drawOpts?.(f));
    const snapA = captureRgbaSnapshot(opts.comp.canvas);
    const afterSecondDrawStats = opts.scene.stats();
    const h1 = fnv1aRgbaHash(snapA);

    // 2) Control check: immediate redraw of F -> snapshot C
    opts.comp.draw(f, opts.drawOpts?.(f));
    const snapC = captureRgbaSnapshot(opts.comp.canvas);
    const hControl = fnv1aRgbaHash(snapC);

    // 3) Draw two far-apart intermediate frames, then redraw F -> snapshot B
    const fOther1 = (f + 37) % totalFrames;
    opts.comp.draw(fOther1, opts.drawOpts?.(fOther1));

    const fOther2 = (f - 5 + totalFrames) % totalFrames;
    opts.comp.draw(fOther2, opts.drawOpts?.(fOther2));

    const drawStart = performance.now();
    opts.comp.draw(f, opts.drawOpts?.(f));
    const drawMs = performance.now() - drawStart;
    opts.safetyGuard?.report(drawMs);

    const snapB = captureRgbaSnapshot(opts.comp.canvas);
    const h2 = fnv1aRgbaHash(snapB);

    const { coldStats, stats, controlStats } = primeThenCompare({
      cold: snapCold,
      snapA,
      snapC,
      snapB,
      width,
      height,
      threshold,
    });

    if (coldStats.badPixels > coldWorstBadPixels) {
      coldWorstBadPixels = coldStats.badPixels;
    }
    if (coldStats.maxDiff > coldWorstMaxDiff) {
      coldWorstMaxDiff = coldStats.maxDiff;
    }

    const leak = opts.leakGuard
      ? opts.leakGuard.check(beforeSecondDrawStats, afterSecondDrawStats, `f${f}`)
      : compareStatsForLeak(beforeSecondDrawStats, afterSecondDrawStats, `f${f}`);

    if (
      !worstLeak ||
      leak.deltaGeometries + leak.deltaTextures >
        worstLeak.deltaGeometries + worstLeak.deltaTextures
    ) {
      worstLeak = leak;
    }

    if (!firstFail && stats.verdict === 'NOT DETERMINISTIC') {
      firstFail = {
        frame: f,
        width,
        height,
        maskRgba: buildDiffMask(snapA, snapB, width, height, threshold),
        stats,
      };
    }

    rows.push({
      frame: f,
      h1,
      h2,
      hControl,
      exactSame: h1 === h2 && stats.maxDiff === 0,
      stats,
      controlStats,
      coldStats,
      leak,
    });

    if (opts.safetyGuard && i < frames.length - 1) {
      await opts.safetyGuard.burst({
        signal: opts.signal,
        onCoolingTick: opts.onCooling,
        onHotPause: opts.onHotPause,
      });
    } else {
      await sleep0();
    }
  }

  return {
    rows,
    overallVerdict: worstDeterminismVerdict(rows.map((r) => r.stats.verdict)),
    controlVerdict: worstDeterminismVerdict(rows.map((r) => r.controlStats.verdict)),
    coldDiff: {
      badPixels: coldWorstBadPixels,
      maxDiff: coldWorstMaxDiff,
    },
    worstLeak,
    firstFail,
  };
}
