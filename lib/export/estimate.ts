import type { ExportTier } from './plan';

export interface EstimateExportInput {
  frames: number;
  msPerFrameRender: number;
  msPerFrameEncode: number;
  audioSec?: number;
}

export interface ExportEstimate {
  /** Measured lower-bound seconds (rounded up, never shorter than measured). */
  lowSec: number;
  /** Conservative upper-bound seconds (rounded up). */
  highSec: number;
  /** Midpoint estimate in seconds (rounded up). */
  midSec: number;
  /** Estimated frames per second during export. */
  achievableFps: number;
}

function safeNonNeg(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Computes an honest, conservative export time range from GPU-synced render
 * and encode timings. Always rounds up so estimates never under-promise.
 */
export function estimateExport(input: EstimateExportInput): ExportEstimate {
  const frames = Math.max(0, Math.ceil(safeNonNeg(input.frames)));
  const renderMs = safeNonNeg(input.msPerFrameRender);
  const encodeMs = safeNonNeg(input.msPerFrameEncode);
  const audioSec = safeNonNeg(input.audioSec);

  if (frames === 0 || (renderMs === 0 && encodeMs === 0)) {
    const base = audioSec > 0 ? Math.ceil(audioSec * 0.08 + 1) : 1;
    return {
      lowSec: base,
      highSec: base,
      midSec: base,
      achievableFps: 0,
    };
  }

  const perFrameMs = renderMs + encodeMs;
  // Audio decode + encode + mux overhead (typically ~0.08x audio duration + 1.5s finalize)
  const overheadSec = audioSec > 0 ? audioSec * 0.08 + 1.5 : 1.0;
  const rawMeasuredSec = (frames * perFrameMs) / 1000 + overheadSec;

  const lowSec = Math.max(1, Math.ceil(rawMeasuredSec));
  const highSec = Math.max(lowSec, Math.ceil(rawMeasuredSec * 1.45 + 2));
  const midSec = Math.ceil((lowSec + highSec) / 2);
  const achievableFps = perFrameMs > 0 ? 1000 / perFrameMs : 0;

  return {
    lowSec,
    highSec,
    midSec,
    achievableFps,
  };
}

/**
 * Picks the default export quality: Best (1080p) only when benchmarked >= 20 fps.
 */
export function defaultExportQuality(achievableFps1080p: number): ExportTier {
  if (Number.isFinite(achievableFps1080p) && achievableFps1080p >= 20) {
    return 'high';
  }
  return 'medium';
}

function roundTo5(n: number): number {
  if (n <= 10) return Math.ceil(n);
  return Math.ceil(n / 5) * 5;
}

/**
 * Formats an estimate or range into calm, readable copy (e.g. "about 35–55 s", "about 1–2 min").
 */
export function formatEstimateRange(lowOrMidSec: number, highSec?: number): string {
  const rawLow = Math.max(1, Math.ceil(safeNonNeg(lowOrMidSec) || 1));
  const rawHigh =
    highSec !== undefined
      ? Math.max(rawLow, Math.ceil(safeNonNeg(highSec) || rawLow))
      : Math.max(rawLow, Math.ceil(rawLow * 1.35));

  if (rawHigh >= 90) {
    const lowMin = Math.max(1, Math.floor(rawLow / 60));
    const highMin = Math.max(lowMin, Math.ceil(rawHigh / 60));
    if (lowMin === highMin) {
      return `about ${lowMin} min`;
    }
    return `about ${lowMin}–${highMin} min`;
  }

  const lo = roundTo5(rawLow);
  const hi = Math.max(lo, roundTo5(rawHigh));
  if (lo === hi) {
    return `about ${lo} s`;
  }
  return `about ${lo}–${hi} s`;
}
