import { clamp, roundNum } from '../util/rng';

export const VOICE_LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  maxDurationSec: 60,
  maxDecodeDurationSec: 65,
  minDurationSec: 1,
  maxSampleRate: 16_000,
  frameSec: 0.01,
  waveformPeaks: 300,
} as const;

export type VoiceRejectReason =
  | 'too_big'
  | 'too_long'
  | 'too_short'
  | 'silent'
  | 'unsupported';

export interface VoiceEnvelope {
  frameSec: number;
  durationSec: number;
  rms: Float32Array;
}

export interface EnvelopeOptions {
  frameSec?: number;
  smooth?: boolean;
  dbFloor?: number;
  dbCeil?: number;
}

/**
 * Validates file size and optional duration before decoding or attaching.
 */
export function validateVoiceFileMeta(input: {
  bytes: number;
  durationSec?: number;
}): { ok: true } | { ok: false; reason: VoiceRejectReason } {
  if (!Number.isFinite(input.bytes) || input.bytes < 0) {
    return { ok: false, reason: 'unsupported' };
  }
  if (input.bytes > VOICE_LIMITS.maxBytes) {
    return { ok: false, reason: 'too_big' };
  }
  if (input.durationSec !== undefined) {
    if (!Number.isFinite(input.durationSec) || input.durationSec < 0) {
      return { ok: false, reason: 'unsupported' };
    }
    if (input.durationSec > VOICE_LIMITS.maxDurationSec) {
      return { ok: false, reason: 'too_long' };
    }
    if (input.durationSec < VOICE_LIMITS.minDurationSec) {
      return { ok: false, reason: 'too_short' };
    }
  }
  return { ok: true };
}

/**
 * Deterministic short asset id (`voice-` + 8 hex chars) from file size, duration,
 * and evenly sampled PCM values. Never uses random IDs or timestamps.
 */
export function computeVoiceAssetId(
  bytes: number,
  durationSec: number,
  samples: Float32Array
): string {
  let hash = 0x811c9dc5;
  const mix = (val: number) => {
    hash ^= val & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  const mixInt = (n: number) => {
    const v = n | 0;
    mix(v);
    mix(v >>> 8);
    mix(v >>> 16);
    mix(v >>> 24);
  };

  mixInt(Math.max(0, Math.round(bytes)));
  mixInt(Math.max(0, Math.round(durationSec * 1000)));
  mixInt(samples.length);

  const probeCount = Math.min(64, samples.length);
  if (probeCount > 0) {
    const step = Math.max(1, Math.floor(samples.length / probeCount));
    for (let i = 0; i < samples.length && i < probeCount * step; i += step) {
      const q = Math.round(clamp(samples[i], -1, 1) * 32767);
      mixInt(q);
    }
  }

  return `voice-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Computes a mono 10 ms frame RMS envelope normalized to a dB-like 0..1 scale
 * with light smoothing so quiet speech and hiss separate cleanly.
 */
export function buildEnvelope(
  samples: Float32Array,
  sampleRate: number,
  opts: EnvelopeOptions = {}
): VoiceEnvelope {
  const safeRate = Math.max(1, Number.isFinite(sampleRate) ? sampleRate : 16_000);
  const frameSec = clamp(opts.frameSec ?? VOICE_LIMITS.frameSec, 0.005, 0.05);
  const dbFloor = opts.dbFloor ?? -65;
  const dbCeil = opts.dbCeil ?? -6;
  const dbSpan = Math.max(1, dbCeil - dbFloor);

  if (samples.length === 0) {
    return { frameSec, durationSec: 0, rms: new Float32Array(0) };
  }

  const samplesPerFrame = Math.max(1, Math.round(safeRate * frameSec));
  const frameCount = Math.max(1, Math.ceil(samples.length / samplesPerFrame));
  const raw = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f += 1) {
    const start = f * samplesPerFrame;
    const end = Math.min(samples.length, start + samplesPerFrame);
    const n = end - start;
    if (n <= 0) continue;

    let sumSq = 0;
    for (let i = start; i < end; i += 1) {
      const s = samples[i];
      if (Number.isFinite(s)) {
        sumSq += s * s;
      }
    }
    const rmsLin = Math.sqrt(sumSq / n);
    if (rmsLin <= 1e-6) {
      raw[f] = 0;
    } else {
      const db = 20 * Math.log10(rmsLin);
      raw[f] = clamp((db - dbFloor) / dbSpan, 0, 1);
    }
  }

  let output = raw;
  if (opts.smooth !== false && frameCount >= 3) {
    const smoothed = new Float32Array(frameCount);
    smoothed[0] = raw[0] * 0.75 + raw[1] * 0.25;
    for (let f = 1; f < frameCount - 1; f += 1) {
      smoothed[f] = raw[f - 1] * 0.25 + raw[f] * 0.5 + raw[f + 1] * 0.25;
    }
    smoothed[frameCount - 1] = raw[frameCount - 2] * 0.25 + raw[frameCount - 1] * 0.75;
    output = smoothed;
  }

  return {
    frameSec,
    durationSec: roundNum(samples.length / safeRate, 4),
    rms: output,
  };
}

/**
 * Downsamples mono PCM samples into `peakCount` absolute peaks (0..1) for waveform display.
 */
export function computePeaks(
  samples: Float32Array,
  peakCount: number = VOICE_LIMITS.waveformPeaks
): Float32Array {
  const count = Math.max(1, Math.trunc(peakCount));
  const peaks = new Float32Array(count);
  if (samples.length === 0) return peaks;

  const bucketSize = samples.length / count;
  let globalMax = 0;
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor(i * bucketSize);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * bucketSize)));
    let maxAbs = 0;
    for (let j = start; j < end; j += 1) {
      const a = Math.abs(samples[j]);
      if (a > maxAbs && Number.isFinite(a)) maxAbs = a;
    }
    peaks[i] = maxAbs;
    if (maxAbs > globalMax) globalMax = maxAbs;
  }

  if (globalMax > 0.0001) {
    for (let i = 0; i < count; i += 1) {
      peaks[i] = clamp(peaks[i] / globalMax, 0, 1);
    }
  }

  return peaks;
}
