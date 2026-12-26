export const EXPORT_BENCH_FRAME_COUNT = 1800; // 60 s @ 30 fps

export interface BenchmarkSummary {
  count: number;
  warmupMs: number;
  avgMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  achievableFps: number;
  /** Estimated render-only time for 60 s @ 30 fps (1,800 frames), excluding video encoding. */
  estExportRenderSec: number;
}

/**
 * Pure benchmark summary calculator (no DOM, deterministic).
 * Handles empty or non-finite inputs safely.
 */
export function summarizeBenchmark(
  samplesMs: readonly number[],
  warmupMs = 0
): BenchmarkSummary {
  const safeWarmup = Number.isFinite(warmupMs) && warmupMs > 0 ? warmupMs : 0;
  const valid: number[] = [];

  for (let i = 0; i < samplesMs.length; i += 1) {
    const v = samplesMs[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      valid.push(v < 0 ? 0 : v);
    }
  }

  const count = valid.length;
  if (count === 0) {
    return {
      count: 0,
      warmupMs: safeWarmup,
      avgMs: 0,
      medianMs: 0,
      p95Ms: 0,
      maxMs: 0,
      achievableFps: 0,
      estExportRenderSec: 0,
    };
  }

  const sorted = valid.slice().sort((a, b) => a - b);
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    sum += sorted[i];
  }
  const avgMs = sum / count;

  const mid = Math.floor(count / 2);
  const medianMs =
    count % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;

  const p95Idx = Math.min(count - 1, Math.max(0, Math.ceil(count * 0.95) - 1));
  const p95Ms = sorted[p95Idx];
  const maxMs = sorted[count - 1];
  const achievableFps = avgMs > 0 ? 1000 / avgMs : 0;
  const estExportRenderSec = (EXPORT_BENCH_FRAME_COUNT * avgMs) / 1000;

  return {
    count,
    warmupMs: safeWarmup,
    avgMs,
    medianMs,
    p95Ms,
    maxMs,
    achievableFps,
    estExportRenderSec,
  };
}
