import { FILM_LIMITS } from '../types.ts';

/**
 * Downsamples a mono PCM signal into <= 300 waveform peak bars in [0, 1],
 * clipped at the 98th percentile so a single clap doesn't flatten the chart.
 */
export function buildPeaks(mono: Float32Array, bins: number = FILM_LIMITS.maxPeaks): number[] {
  const count = Math.min(FILM_LIMITS.maxPeaks, Math.max(1, Math.round(bins)));
  if (mono.length === 0) {
    return Array.from({ length: count }, () => 0);
  }

  const actualBins = Math.min(count, mono.length);
  const raw = new Float32Array(actualBins);
  const step = mono.length / actualBins;

  for (let b = 0; b < actualBins; b += 1) {
    const start = Math.floor(b * step);
    const end = Math.min(mono.length, Math.max(start + 1, Math.floor((b + 1) * step)));
    let maxAbs = 0;
    for (let i = start; i < end; i += 1) {
      const a = Math.abs(mono[i]);
      if (a > maxAbs) maxAbs = a;
    }
    raw[b] = maxAbs;
  }

  const sorted = Float32Array.from(raw).sort();
  const p98Idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.98));
  const clip = Math.max(sorted[p98Idx], sorted[sorted.length - 1] * 0.25, 1e-6);

  const out: number[] = new Array(actualBins);
  for (let b = 0; b < actualBins; b += 1) {
    const norm = Math.min(1, raw[b] / clip);
    out[b] = Math.round(norm * 1000) / 1000;
  }
  return out;
}
