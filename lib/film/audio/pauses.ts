import { FILM_LIMITS, type Pause } from '../types.ts';

export interface SpeechDetectionResult {
  speechStart: number;
  speechEnd: number;
  pauses: Pause[];
  noiseFloorDb: number;
  speechDb: number;
  continuous: boolean;
}

function percentile(values: Float32Array, p: number): number {
  if (values.length === 0) return -90;
  const sorted = Float32Array.from(values).sort();
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Detects speech window and interior pauses from an RMS dB envelope.
 * - Noise floor = 10th percentile, speech level = 90th percentile
 * - If gap < 12 dB: treated as continuous speech (no pauses)
 * - Threshold = max(-58, floor + 0.28 * (speech - floor)) with ±2 dB hysteresis
 * - Bridges silence shorter than 0.12 s; keeps interior pauses >= 0.18 s with >= 0.25 s surrounding speech
 */
export function detectSpeech(
  envDb: Float32Array,
  hopMs = 20,
  durationSecOverride?: number
): SpeechDetectionResult {
  const hopSec = Math.max(0.001, hopMs / 1000);
  const durationSec =
    durationSecOverride !== undefined && Number.isFinite(durationSecOverride)
      ? Math.max(0, durationSecOverride)
      : envDb.length * hopSec;

  if (envDb.length === 0 || durationSec <= 0) {
    return {
      speechStart: 0,
      speechEnd: round3(durationSec),
      pauses: [],
      noiseFloorDb: -90,
      speechDb: -90,
      continuous: true,
    };
  }

  const noiseFloorDb = percentile(envDb, 0.1);
  const speechDb = percentile(envDb, 0.9);
  const gap = speechDb - noiseFloorDb;

  if (gap < 12) {
    return {
      speechStart: 0,
      speechEnd: round3(durationSec),
      pauses: [],
      noiseFloorDb: round3(noiseFloorDb),
      speechDb: round3(speechDb),
      continuous: true,
    };
  }

  const threshold = Math.max(-58, noiseFloorDb + 0.28 * gap);
  const enterDb = threshold + 2;
  const exitDb = threshold - 2;

  // Hysteresis frame classification
  const active = new Uint8Array(envDb.length);
  let speaking = false;
  for (let i = 0; i < envDb.length; i += 1) {
    const db = envDb[i];
    if (!speaking && db >= enterDb) {
      speaking = true;
    } else if (speaking && db < exitDb) {
      speaking = false;
    }
    active[i] = speaking ? 1 : 0;
  }

  const minBurstFrames = Math.max(1, Math.round(FILM_LIMITS.minSpeechBurstSec / hopSec));
  const minPauseFrames = Math.max(1, Math.round(FILM_LIMITS.minPauseSec / hopSec));
  const minSurroundingFrames = Math.max(
    1,
    Math.round(FILM_LIMITS.minSurroundingSpeechSec / hopSec)
  );

  // First remove very short noise blips (active runs < 0.12 s)
  let i = 0;
  while (i < active.length) {
    if (active[i] === 1) {
      let j = i;
      while (j < active.length && active[j] === 1) j += 1;
      if (j - i < minBurstFrames) {
        active.fill(0, i, j);
      }
      i = j;
    } else {
      i += 1;
    }
  }

  // Bridge short gaps (< 0.12 s) between speech frames
  i = 0;
  while (i < active.length) {
    if (active[i] === 0) {
      let j = i;
      while (j < active.length && active[j] === 0) j += 1;
      const hasLeft = i > 0 && active[i - 1] === 1;
      const hasRight = j < active.length && active[j] === 1;
      if (hasLeft && hasRight && j - i < minBurstFrames) {
        active.fill(1, i, j);
      }
      i = j;
    } else {
      i += 1;
    }
  }

  // Trim leading/trailing silence
  let firstSpeech = -1;
  let lastSpeech = -1;
  for (let k = 0; k < active.length; k += 1) {
    if (active[k] === 1) {
      if (firstSpeech === -1) firstSpeech = k;
      lastSpeech = k;
    }
  }

  if (firstSpeech === -1 || lastSpeech === -1) {
    return {
      speechStart: 0,
      speechEnd: round3(durationSec),
      pauses: [],
      noiseFloorDb: round3(noiseFloorDb),
      speechDb: round3(speechDb),
      continuous: true,
    };
  }

  const speechStart = round3(Math.max(0, firstSpeech * hopSec));
  const speechEnd = round3(Math.min(durationSec, (lastSpeech + 1) * hopSec));

  // Collect interior pauses >= 0.18 s bounded by >= 0.25 s speech bursts on both sides
  const pauses: Pause[] = [];
  i = firstSpeech;
  while (i <= lastSpeech) {
    if (active[i] === 0) {
      let j = i;
      while (j <= lastSpeech && active[j] === 0) j += 1;
      if (j - i >= minPauseFrames) {
        let leftFrames = 0;
        for (let l = i - 1; l >= firstSpeech && active[l] === 1; l -= 1) {
          leftFrames += 1;
        }
        let rightFrames = 0;
        for (let r = j; r <= lastSpeech && active[r] === 1; r += 1) {
          rightFrames += 1;
        }
        if (leftFrames >= minSurroundingFrames && rightFrames >= minSurroundingFrames) {
          const start = round3(Math.max(speechStart, i * hopSec));
          const end = round3(Math.min(speechEnd, j * hopSec));
          if (end - start >= FILM_LIMITS.minPauseSec - 0.005) {
            pauses.push({ start, end });
          }
        }
      }
      i = j;
    } else {
      i += 1;
    }
  }

  // Keep the longest pauses if there are more than the cap, preserving chronological order
  const cappedPauses =
    pauses.length <= FILM_LIMITS.maxPauses
      ? pauses
      : pauses
          .slice()
          .sort((a, b) => b.end - b.start - (a.end - a.start))
          .slice(0, FILM_LIMITS.maxPauses)
          .sort((a, b) => a.start - b.start);

  return {
    speechStart,
    speechEnd: speechEnd > speechStart ? speechEnd : round3(durationSec),
    pauses: cappedPauses,
    noiseFloorDb: round3(noiseFloorDb),
    speechDb: round3(speechDb),
    continuous: false,
  };
}
