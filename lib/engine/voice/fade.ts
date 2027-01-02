import type { VideoSpec, VoiceTrack } from '../spec/types';

export const VOICE_FADE_MAX_SEC = 3;
export const VOICE_FADE_STEP_SEC = 0.1;

/** Finite, 0..3, rounded to 0.1. Anything invalid becomes 0. */
export function clampFadeSec(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  const c = Math.max(0, Math.min(VOICE_FADE_MAX_SEC, v));
  return Math.round(c * 10) / 10;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Gain multiplier (0..1) at `localSec` seconds into the voice FILE.
 * Linear ramp up over fadeInSec, linear ramp down over the last fadeOutSec of `durationSec`.
 * If both overlap, the smaller value wins. Unknown duration => no fade-out.
 */
export function fadeGainAt(
  localSec: number,
  durationSec: number,
  fadeInSec: number,
  fadeOutSec: number
): number {
  if (!Number.isFinite(localSec)) return 1;
  const fin = clampFadeSec(fadeInSec);
  const fout = clampFadeSec(fadeOutSec);
  let g = 1;
  if (fin > 0) g = Math.min(g, clamp01(localSec / fin));
  if (fout > 0 && Number.isFinite(durationSec) && durationSec > 0) {
    g = Math.min(g, clamp01((durationSec - localSec) / fout));
  }
  return g;
}

/**
 * Applies the fade to raw samples of the voice FILE (before gain, resampling and offset).
 * Returns the SAME array instance when both fades are 0 (no work, no copy).
 * Otherwise returns a new Float32Array; only the first fadeIn and last fadeOut regions are
 * processed (all other samples are copied unchanged) so it is fast on long voices.
 * For every sample i the factor is exactly fadeGainAt(i / sampleRate, samples.length / sampleRate, ...).
 */
export function applyFadeEnvelope(
  samples: Float32Array,
  sampleRate: number,
  fadeInSec: number,
  fadeOutSec: number
): Float32Array {
  const fin = clampFadeSec(fadeInSec);
  const fout = clampFadeSec(fadeOutSec);
  if (fin === 0 && fout === 0) return samples;
  if (samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return new Float32Array(samples);
  }

  const n = samples.length;
  const durationSec = n / sampleRate;
  const out = new Float32Array(n);
  out.set(samples);

  const headEnd = fin > 0 ? Math.min(n, Math.ceil(fin * sampleRate) + 1) : 0;
  for (let i = 0; i < headEnd; i += 1) {
    out[i] = samples[i] * fadeGainAt(i / sampleRate, durationSec, fin, fout);
  }

  if (fout > 0) {
    const tailStart = Math.max(0, Math.floor((durationSec - fout) * sampleRate) - 1);
    for (let i = tailStart; i < n; i += 1) {
      out[i] = samples[i] * fadeGainAt(i / sampleRate, durationSec, fin, fout);
    }
  }

  return out;
}

/** Pure spec update used by the UI. Returns the same spec when there is no voice or nothing changed. */
export function updateVoiceFade(
  spec: VideoSpec,
  patch: { fadeInSec?: number; fadeOutSec?: number }
): VideoSpec {
  const voice = spec.audio.voice;
  if (!voice) return spec;

  const nextIn =
    patch.fadeInSec !== undefined
      ? clampFadeSec(patch.fadeInSec)
      : clampFadeSec(voice.fadeInSec);
  const nextOut =
    patch.fadeOutSec !== undefined
      ? clampFadeSec(patch.fadeOutSec)
      : clampFadeSec(voice.fadeOutSec);

  const wantIn = nextIn > 0 ? nextIn : undefined;
  const wantOut = nextOut > 0 ? nextOut : undefined;
  if (voice.fadeInSec === wantIn && voice.fadeOutSec === wantOut) {
    return spec;
  }

  const nextVoice: VoiceTrack = {
    assetId: voice.assetId,
    gain: voice.gain,
    offsetSec: voice.offsetSec,
    ...(wantIn !== undefined ? { fadeInSec: wantIn } : {}),
    ...(wantOut !== undefined ? { fadeOutSec: wantOut } : {}),
  };

  return {
    ...spec,
    audio: {
      ...spec.audio,
      voice: nextVoice,
    },
  };
}

export interface VoicePieceFadeParams {
  durationSec: number;
  clipFadeInSec?: number;
  clipFadeOutSec?: number;
  trackFadeInSec?: number;
  trackFadeOutSec?: number;
  /** Offset of this piece's start relative to the start of the first voice piece. */
  trackOffsetSec?: number;
  /** Total span from start of the first voice piece to end of the last voice piece. */
  trackDurationSec?: number;
}

/**
 * Combined fade gain (0..1) at local time `localSec` within a voice piece,
 * matching `mixVoiceClips`: per-clip fades override the corresponding edge's track fade,
 * while track-level fades run once across `[0, trackDurationSec]`.
 */
export function voicePieceFadeGainAt(
  localSec: number,
  params: VoicePieceFadeParams
): number {
  const {
    durationSec,
    clipFadeInSec,
    clipFadeOutSec,
    trackFadeInSec = 0,
    trackFadeOutSec = 0,
    trackOffsetSec = 0,
    trackDurationSec = durationSec,
  } = params;
  const hasClipIn = clipFadeInSec !== undefined;
  const hasClipOut = clipFadeOutSec !== undefined;
  let g = 1;
  if (hasClipIn || hasClipOut) {
    g *= fadeGainAt(
      localSec,
      durationSec,
      hasClipIn ? clipFadeInSec : 0,
      hasClipOut ? clipFadeOutSec : 0
    );
  }
  const effTrackIn = !hasClipIn ? clampFadeSec(trackFadeInSec) : 0;
  const effTrackOut = !hasClipOut ? clampFadeSec(trackFadeOutSec) : 0;
  if ((effTrackIn > 0 || effTrackOut > 0) && Number.isFinite(trackDurationSec) && trackDurationSec > 0) {
    g *= fadeGainAt(trackOffsetSec + localSec, trackDurationSec, effTrackIn, effTrackOut);
  }
  return g;
}

/**
 * Returns sorted local times in `[0, durationSec]` capturing every ramp knee
 * and intersection for a voice piece's combined per-clip + track-level fade.
 */
export function voicePieceFadeKeyTimes(params: VoicePieceFadeParams): number[] {
  const {
    durationSec,
    clipFadeInSec,
    clipFadeOutSec,
    trackFadeInSec = 0,
    trackFadeOutSec = 0,
    trackOffsetSec = 0,
    trackDurationSec = durationSec,
  } = params;
  if (!Number.isFinite(durationSec) || durationSec <= 0) return [0];

  const times = new Set<number>([0, durationSec]);
  const addLocal = (t: number) => {
    if (Number.isFinite(t) && t > 0 && t < durationSec) times.add(t);
  };

  const hasClipIn = clipFadeInSec !== undefined;
  const hasClipOut = clipFadeOutSec !== undefined;
  const cIn = hasClipIn ? clampFadeSec(clipFadeInSec) : 0;
  const cOut = hasClipOut ? clampFadeSec(clipFadeOutSec) : 0;
  if (cIn > 0) addLocal(cIn);
  if (cOut > 0) addLocal(durationSec - cOut);
  if (cIn > 0 && cOut > 0 && cIn + cOut > durationSec) {
    addLocal((durationSec * cIn) / (cIn + cOut));
  }

  const tIn = !hasClipIn ? clampFadeSec(trackFadeInSec) : 0;
  const tOut = !hasClipOut ? clampFadeSec(trackFadeOutSec) : 0;
  if ((tIn > 0 || tOut > 0) && Number.isFinite(trackDurationSec) && trackDurationSec > 0) {
    if (tIn > 0) addLocal(tIn - trackOffsetSec);
    if (tOut > 0) addLocal(trackDurationSec - tOut - trackOffsetSec);
    if (tIn > 0 && tOut > 0 && tIn + tOut > trackDurationSec) {
      addLocal((trackDurationSec * tIn) / (tIn + tOut) - trackOffsetSec);
    }
  }

  return Array.from(times).sort((a, b) => a - b);
}
