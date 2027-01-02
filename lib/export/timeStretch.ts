import {
  getClipOutputDuration,
  isDefaultSpeed,
  normalizeClipSpeed,
} from '@/lib/engine/timeline/speed';

export interface StretchAudioOptions {
  /** Playback speed in `[0.25, 4]`. Values near `1` return a copy untouched. */
  speed: number;
  /** When `true`, resample directly (speed + pitch change). When `false`, WSOLA preserves pitch. */
  changePitch?: boolean;
  /** Optional explicit cache key (e.g. asset signature + in/out). */
  cacheKey?: string;
}

const MAX_STRETCH_CACHE_ENTRIES = 24;
const stretchCache = new Map<string, Float32Array>();

function setStretchCache(key: string, value: Float32Array): void {
  if (stretchCache.has(key)) {
    stretchCache.delete(key);
  } else if (stretchCache.size >= MAX_STRETCH_CACHE_ENTRIES) {
    const oldest = stretchCache.keys().next().value;
    if (oldest !== undefined) stretchCache.delete(oldest);
  }
  stretchCache.set(key, value);
}

export function clearAudioStretchCache(): void {
  stretchCache.clear();
}

export function getAudioStretchCacheSize(): number {
  return stretchCache.size;
}

/**
 * Simple deterministic linear resampler for pitch-shifting speed changes
 * and very short audio segments. Preserves endpoints and exact output length.
 */
export function resampleToLength(
  samples: Float32Array,
  targetLen: number
): Float32Array {
  const outLen = Math.max(0, Math.round(targetLen));
  if (outLen === 0 || samples.length === 0) return new Float32Array(outLen);
  if (outLen === samples.length) return Float32Array.from(samples);

  const out = new Float32Array(outLen);
  if (samples.length === 1) {
    out.fill(Number.isFinite(samples[0]) ? samples[0] : 0);
    return out;
  }
  if (outLen === 1) {
    out[0] = Number.isFinite(samples[0]) ? samples[0] : 0;
    return out;
  }

  const ratio = (samples.length - 1) / (outLen - 1);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(samples.length - 1, lo + 1);
    const frac = pos - lo;
    const a = Number.isFinite(samples[lo]) ? samples[lo] : 0;
    const b = Number.isFinite(samples[hi]) ? samples[hi] : 0;
    out[i] = a * (1 - frac) + b * frac;
  }
  return out;
}

/**
 * Builds a periodic Hann window of length `winLen` (even integer) so 50% overlap-add
 * sums identically to `1.0` across all interior samples.
 */
function buildPeriodicHann(winLen: number): Float32Array {
  const w = new Float32Array(winLen);
  const twoPiOverN = (2 * Math.PI) / winLen;
  for (let i = 0; i < winLen; i += 1) {
    w[i] = 0.5 * (1 - Math.cos(twoPiOverN * i));
  }
  return w;
}

/**
 * Lightweight in-house WSOLA (Waveform Similarity Overlap-Add) time-stretcher.
 * - Preserves natural vocal/audio pitch when changing speed between 0.25x and 4x.
 * - Zero external libraries, deterministic, tuned to run smoothly on low-end phones.
 * - Always returns a `Float32Array` of exact length `Math.round(samples.length / speed)`.
 */
export function wsolaTimeStretch(
  samples: Float32Array,
  sampleRate: number,
  speedRaw: number
): Float32Array {
  const speed = normalizeClipSpeed(speedRaw);
  const srcLen = samples.length;
  if (srcLen === 0) return new Float32Array(0);
  if (isDefaultSpeed(speed)) return Float32Array.from(samples);

  const targetLen = Math.max(1, Math.round(getClipOutputDuration(0, srcLen, speed)));
  const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 24_000;

  // ~32ms analysis window (even) with 50% overlap -> smooth speech & low CPU cost
  const rawWin = Math.max(64, Math.round(sr * 0.032));
  const winLen = rawWin % 2 === 0 ? rawWin : rawWin + 1;
  const synHop = winLen >> 1;

  // Very short clips fall back to direct resampling so we never divide by zero
  if (srcLen < winLen * 2 || targetLen < winLen) {
    return resampleToLength(samples, targetLen);
  }

  const searchMax = Math.max(8, Math.round(sr * 0.010)); // ±10ms search window
  const searchStride = sr >= 40_000 ? 2 : 1; // fast correlation step on 48kHz mobile CPUs
  const anaHop = synHop * speed;

  const hann = buildPeriodicHann(winLen);
  const out = new Float32Array(targetLen + winLen);
  const weightSum = new Float32Array(targetLen + winLen);

  // Place first frame directly at offset 0
  let prevAnalysisStart = 0;
  for (let i = 0; i < winLen; i += 1) {
    const s = Number.isFinite(samples[i]) ? samples[i] : 0;
    out[i] += s * hann[i];
    weightSum[i] += hann[i];
  }

  const maxSrcStart = srcLen - winLen;
  let frameIdx = 1;

  for (let dstStart = synHop; dstStart < targetLen; dstStart += synHop, frameIdx += 1) {
    const nominal = Math.round(frameIdx * anaHop);
    const naturalStart = prevAnalysisStart + synHop;

    let bestStart = Math.max(0, Math.min(maxSrcStart, nominal));

    // Search around nominal analysis position for best waveform match with natural continuation
    if (naturalStart + synHop <= srcLen) {
      const searchLo = Math.max(0, nominal - searchMax);
      const searchHi = Math.min(maxSrcStart, nominal + searchMax);
      let bestScore = -1e30;
      const cmpLen = synHop;
      const cmpStep = 2;

      let refEnergy = 1e-8;
      for (let j = 0; j < cmpLen; j += cmpStep) {
        const refVal = samples[naturalStart + j];
        refEnergy += refVal * refVal;
      }

      for (let cand = searchLo; cand <= searchHi; cand += searchStride) {
        let dot = 0;
        let candEnergy = 1e-8;
        for (let j = 0; j < cmpLen; j += cmpStep) {
          const r = samples[naturalStart + j];
          const c = samples[cand + j];
          dot += r * c;
          candEnergy += c * c;
        }
        const score = dot / Math.sqrt(refEnergy * candEnergy);
        if (score > bestScore) {
          bestScore = score;
          bestStart = cand;
        }
      }
    }

    for (let i = 0; i < winLen; i += 1) {
      const sIdx = bestStart + i;
      const s = sIdx < srcLen && Number.isFinite(samples[sIdx]) ? samples[sIdx] : 0;
      const w = hann[i];
      out[dstStart + i] += s * w;
      weightSum[dstStart + i] += w;
    }

    prevAnalysisStart = bestStart;
  }

  // Normalize overlap-add result and trim to exact target length
  const finalOut = new Float32Array(targetLen);
  for (let i = 0; i < targetLen; i += 1) {
    const w = weightSum[i];
    finalOut[i] = w > 1e-5 ? out[i] / w : 0;
  }
  return finalOut;
}

/**
 * Shared speed processor for ANY mono audio clip (voice now, sound effects later).
 * - `changePitch: false` (default) -> WSOLA time-stretch preserving natural pitch.
 * - `changePitch: true` -> linear resampling shifting pitch proportionally with speed.
 * - Caches processed clips in memory when `cacheKey` is supplied.
 */
export function stretchAudioClip(
  samples: Float32Array,
  sampleRate: number,
  options: StretchAudioOptions
): Float32Array {
  const speed = normalizeClipSpeed(options.speed);
  const changePitch = Boolean(options.changePitch);
  if (samples.length === 0) return new Float32Array(0);
  if (isDefaultSpeed(speed)) return Float32Array.from(samples);

  const fullKey = options.cacheKey
    ? `${options.cacheKey}|sr=${Math.round(sampleRate)}|sp=${speed}|cp=${changePitch ? 1 : 0}|n=${samples.length}`
    : null;
  if (fullKey) {
    const cached = stretchCache.get(fullKey);
    if (cached) {
      stretchCache.delete(fullKey);
      stretchCache.set(fullKey, cached);
      return cached;
    }
  }

  const targetLen = Math.max(1, Math.round(getClipOutputDuration(0, samples.length, speed)));
  const result = changePitch
    ? resampleToLength(samples, targetLen)
    : wsolaTimeStretch(samples, sampleRate, speed);

  if (fullKey) {
    setStretchCache(fullKey, result);
  }
  return result;
}
