import { roundNum } from '../util/rng';
import type { VoiceEnvelope } from './envelope';

export interface TimeSpan {
  t0: number;
  t1: number;
}

export interface VoicePause {
  t0: number;
  t1: number;
  dur: number;
}

export interface SpeechDetectionOptions {
  minGapSec?: number;
  minSegmentSec?: number;
}

export interface SpeechDetectionResult {
  segments: TimeSpan[];
  pauses: VoicePause[];
  noiseFloor: number;
  speechLevel: number;
  speechStart: number;
  speechEnd: number;
}

function percentile(sorted: Float32Array, p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const idx = Math.min(n - 1, Math.max(0, p * (n - 1)));
  const lo = Math.floor(idx);
  const hi = Math.min(n - 1, lo + 1);
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

/**
 * Adaptive speech/pause detection from a normalized 0..1 RMS envelope.
 * Uses 20th/90th percentile noise/speech estimates with hysteresis so both
 * quiet phone recordings and steady background hiss work reliably.
 */
export function detectSpeech(
  env: VoiceEnvelope,
  opts: SpeechDetectionOptions = {}
): SpeechDetectionResult {
  const minGapSec = opts.minGapSec ?? 0.12;
  const minSegmentSec = opts.minSegmentSec ?? 0.08;
  const rms = env.rms;
  const frameSec = env.frameSec;

  if (rms.length === 0 || frameSec <= 0) {
    return {
      segments: [],
      pauses: [],
      noiseFloor: 0,
      speechLevel: 0,
      speechStart: 0,
      speechEnd: 0,
    };
  }

  const sorted = Float32Array.from(rms);
  sorted.sort();
  const noiseFloor = roundNum(percentile(sorted, 0.2), 4);
  const speechLevel = roundNum(percentile(sorted, 0.9), 4);
  const range = speechLevel - noiseFloor;

  // Silence or flat quiet background hiss with no speech energy.
  const isSilent =
    speechLevel < 0.12 ||
    (range < 0.07 && noiseFloor < 0.30);
  if (isSilent) {
    return {
      segments: [],
      pauses: [],
      noiseFloor,
      speechLevel,
      speechStart: 0,
      speechEnd: 0,
    };
  }

  let enterThresh: number;
  let exitThresh: number;
  if (range < 0.07 && noiseFloor >= 0.30) {
    // Rare continuous loud speech filling nearly the whole clip.
    enterThresh = speechLevel * 0.55;
    exitThresh = speechLevel * 0.35;
  } else {
    const dyn = Math.max(0.1, range);
    enterThresh = Math.max(0.12, noiseFloor + dyn * 0.36, noiseFloor + 0.04);
    exitThresh = Math.max(0.06, noiseFloor + dyn * 0.2, noiseFloor + 0.02);
  }

  // Hysteresis scan
  const raw: TimeSpan[] = [];
  let inSpeech = false;
  let segStartFrame = 0;

  for (let i = 0; i < rms.length; i += 1) {
    const v = rms[i];
    if (!inSpeech && v >= enterThresh) {
      inSpeech = true;
      segStartFrame = i;
    } else if (inSpeech && v < exitThresh) {
      inSpeech = false;
      raw.push({
        t0: roundNum(segStartFrame * frameSec, 4),
        t1: roundNum(Math.min(env.durationSec, i * frameSec), 4),
      });
    }
  }
  if (inSpeech) {
    raw.push({
      t0: roundNum(segStartFrame * frameSec, 4),
      t1: roundNum(env.durationSec, 4),
    });
  }

  // Merge tiny internal gaps < minGapSec
  const merged: TimeSpan[] = [];
  for (const seg of raw) {
    if (merged.length === 0) {
      merged.push({ ...seg });
      continue;
    }
    const prev = merged[merged.length - 1];
    if (seg.t0 - prev.t1 < minGapSec) {
      prev.t1 = Math.max(prev.t1, seg.t1);
    } else {
      merged.push({ ...seg });
    }
  }

  // Drop short blips < minSegmentSec
  const cleaned = merged.filter((s) => s.t1 - s.t0 >= minSegmentSec);

  if (cleaned.length === 0) {
    return {
      segments: [],
      pauses: [],
      noiseFloor,
      speechLevel,
      speechStart: 0,
      speechEnd: 0,
    };
  }

  // Re-merge in case dropping a blip left nothing adjacent; compute internal pauses
  const pauses: VoicePause[] = [];
  for (let i = 1; i < cleaned.length; i += 1) {
    const t0 = cleaned[i - 1].t1;
    const t1 = cleaned[i].t0;
    const dur = roundNum(t1 - t0, 4);
    if (dur > 0) {
      pauses.push({ t0, t1, dur });
    }
  }

  return {
    segments: cleaned,
    pauses,
    noiseFloor,
    speechLevel,
    speechStart: cleaned[0].t0,
    speechEnd: cleaned[cleaned.length - 1].t1,
  };
}
