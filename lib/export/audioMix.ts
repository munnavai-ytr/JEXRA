export const AUDIO_HARD_LIMIT = 0.98;

/**
 * Applies linear gain and hard-limits samples to [-0.98, +0.98] (no tanh).
 * Deterministic and safe on non-finite values.
 */
export function applyGainAndLimit(
  samples: Float32Array,
  gain: number,
  limit: number = AUDIO_HARD_LIMIT
): Float32Array {
  const safeGain = Number.isFinite(gain) && gain >= 0 ? gain : 0;
  const rawLimit = Number.isFinite(limit) && limit > 0 ? Math.min(1, limit) : AUDIO_HARD_LIMIT;
  let safeLimit = Math.fround(rawLimit);
  while (safeLimit > rawLimit) {
    safeLimit = Math.fround(safeLimit - 1e-7);
  }
  const out = new Float32Array(samples.length);

  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    if (!Number.isFinite(s)) {
      out[i] = 0;
      continue;
    }
    const scaled = s * safeGain;
    if (scaled > safeLimit) out[i] = safeLimit;
    else if (scaled < -safeLimit) out[i] = -safeLimit;
    else out[i] = scaled;
  }

  return out;
}

/**
 * Places audio samples onto a timeline of exact length `Math.round(totalSec * sampleRate)`.
 * Positive `offsetSec` pads leading silence; negative `offsetSec` trims the start.
 * Excess audio is trimmed and missing tail is padded with silence.
 * When `cutFadeOutSec > 0` and source audio extends past `totalSec`, applies a linear
 * fade-out over the last `cutFadeOutSec` seconds before the end so the cut never clicks.
 */
export function placeWithOffset(
  samples: Float32Array,
  sampleRate: number,
  offsetSec: number,
  totalSec: number,
  cutFadeOutSec: number = 0
): Float32Array {
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48_000;
  const safeTotal = Number.isFinite(totalSec) && totalSec > 0 ? totalSec : 0;
  const targetLen = Math.max(0, Math.round(safeTotal * safeRate));
  const out = new Float32Array(targetLen);
  if (targetLen === 0 || samples.length === 0) return out;

  const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;
  const shiftSamples = Math.round(safeOffset * safeRate);

  const srcStart = shiftSamples < 0 ? -shiftSamples : 0;
  const dstStart = shiftSamples > 0 ? shiftSamples : 0;

  if (srcStart >= samples.length || dstStart >= targetLen) {
    return out;
  }

  const remainingSrc = samples.length - srcStart;
  const availableDst = targetLen - dstStart;
  const copyLen = Math.min(remainingSrc, availableDst);
  for (let i = 0; i < copyLen; i += 1) {
    out[dstStart + i] = samples[srcStart + i];
  }

  if (cutFadeOutSec > 0 && remainingSrc > availableDst && copyLen > 0) {
    const fadeLen = Math.min(copyLen, Math.round(cutFadeOutSec * safeRate));
    if (fadeLen > 1) {
      const fadeStart = dstStart + copyLen - fadeLen;
      for (let i = 0; i < fadeLen; i += 1) {
        out[fadeStart + i] *= (fadeLen - 1 - i) / (fadeLen - 1);
      }
    } else if (fadeLen === 1) {
      out[dstStart + copyLen - 1] = 0;
    }
  }

  return out;
}

/**
 * Splits a PCM array into contiguous, non-overlapping chunks of `round(chunkSec * sampleRate)`.
 * Covers every sample exactly once.
 */
export function splitIntoChunks(
  samples: Float32Array,
  sampleRate: number,
  chunkSec: number = 1
): Float32Array[] {
  if (samples.length === 0) return [];
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48_000;
  const safeChunkSec = Number.isFinite(chunkSec) && chunkSec > 0 ? chunkSec : 1;
  const chunkLen = Math.max(1, Math.round(safeRate * safeChunkSec));

  const chunks: Float32Array[] = [];
  for (let offset = 0; offset < samples.length; offset += chunkLen) {
    const end = Math.min(samples.length, offset + chunkLen);
    chunks.push(samples.subarray(offset, end));
  }
  return chunks;
}

/**
 * Deterministic linear resampler from `fromRate` to `toRate`.
 * Preserves endpoints exactly and returns a fresh Float32Array.
 */
export function resampleLinear(
  samples: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  const safeFrom = Number.isFinite(fromRate) && fromRate > 0 ? fromRate : 48_000;
  const safeTo = Number.isFinite(toRate) && toRate > 0 ? toRate : safeFrom;

  if (safeFrom === safeTo) {
    return Float32Array.from(samples);
  }

  const outLen = Math.max(1, Math.round((samples.length * safeTo) / safeFrom));
  const out = new Float32Array(outLen);

  if (samples.length === 1) {
    out.fill(samples[0]);
    return out;
  }
  if (outLen === 1) {
    out[0] = samples[0];
    return out;
  }

  const ratio = (samples.length - 1) / (outLen - 1);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(samples.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = samples[lo] * (1 - frac) + samples[hi] * frac;
  }

  return out;
}

/**
 * Interleaves or prepares up to 2 planar channels for WebCodecs AudioData (`f32-planar`).
 */
export function packPlanarFloat32(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  const len = channels[0].length;
  const packed = new Float32Array(len * channels.length);
  for (let c = 0; c < channels.length; c += 1) {
    const ch = channels[c];
    const copyLen = Math.min(len, ch.length);
    packed.set(ch.subarray(0, copyLen), c * len);
  }
  return packed;
}
