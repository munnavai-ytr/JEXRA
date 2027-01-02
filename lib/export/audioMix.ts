import { stretchAudioClip } from './timeStretch';
import {
  getClipOutputDuration,
  isDefaultSpeed,
  normalizeClipSpeed,
} from '@/lib/engine/timeline/speed';
import { clampFadeSec, fadeGainAt } from '@/lib/engine/voice';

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

/** Default short anti-click fade applied at voice piece cut edges (10ms). */
export const VOICE_EXPORT_CUT_FADE_SEC = 0.01;

export interface VoiceMixPiece {
  id?: string;
  in: number;
  out: number;
  at: number;
  lane?: 0 | 1;
  speed?: number;
  changePitch?: boolean;
  gain?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
}

/** Generic alias so future sound effects can reuse the exact same mixing & stretch pipeline. */
export type AudioMixPiece = VoiceMixPiece;

/**
 * Places edited voice pieces onto a timeline of exact length `Math.round(totalSec * sampleRate)`.
 * - Empty array `[]` returns silence of exact length.
 * - Each piece `[in, out]` is placed at `at + offsetSec`, cut cleanly at `[0, totalSec]`,
 *   with a short linear fade (`cutFadeSec`, default 10ms) at cut edges to avoid clicks.
 * - Per-clip `gain` (falling back to `defaultGain`) and per-clip `fadeInSec`/`fadeOutSec`
 *   apply to that clip in output time after Speed. Track-level `defaultFadeInSec`/`defaultFadeOutSec`
 *   apply once across the span from the start of the first piece to the end of the last piece.
 */
export function mixVoiceClips(
  samples: Float32Array,
  sampleRate: number,
  voiceClips: readonly VoiceMixPiece[],
  opts: {
    offsetSec: number;
    totalSec: number;
    cutFadeSec?: number;
    defaultGain?: number;
    defaultFadeInSec?: number;
    defaultFadeOutSec?: number;
    /** Optional cache scope prefix (e.g. voice URL) so stretched clips are cached across re-mixes. */
    cacheKeyPrefix?: string;
  }
): Float32Array {
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48_000;
  const safeTotal = Number.isFinite(opts.totalSec) && opts.totalSec > 0 ? opts.totalSec : 0;
  const targetLen = Math.max(0, Math.round(safeTotal * safeRate));
  const out = new Float32Array(targetLen);
  if (targetLen === 0 || samples.length === 0 || voiceClips.length === 0) {
    return out;
  }

  const safeOffset = Number.isFinite(opts.offsetSec) ? opts.offsetSec : 0;
  const safeDefaultGain =
    opts.defaultGain !== undefined && Number.isFinite(opts.defaultGain)
      ? Math.max(0, Math.min(1.5, opts.defaultGain))
      : 1;
  const safeDefaultFadeIn =
    opts.defaultFadeInSec !== undefined ? clampFadeSec(opts.defaultFadeInSec) : 0;
  const safeDefaultFadeOut =
    opts.defaultFadeOutSec !== undefined ? clampFadeSec(opts.defaultFadeOutSec) : 0;
  const cutFadeSec =
    opts.cutFadeSec !== undefined && Number.isFinite(opts.cutFadeSec) && opts.cutFadeSec > 0
      ? opts.cutFadeSec
      : 0;
  const maxFadeSamples = Math.round(cutFadeSec * safeRate);
  const CONTINUITY_TOLERANCE_SEC = 0.002;

  interface MixEntry {
    piece: VoiceMixPiece;
    lane: 0 | 1;
    speed: number;
    changePitch: boolean;
    rawSrcStart: number;
    rawSrcEnd: number;
    rawDstStart: number;
    rawDstEnd: number;
    audioBuf: Float32Array;
    isStretched: boolean;
    fadeIn: boolean;
    fadeOut: boolean;
  }

  const entries: MixEntry[] = [];
  for (let p = 0; p < voiceClips.length; p += 1) {
    const piece = voiceClips[p];
    if (
      !piece ||
      !Number.isFinite(piece.in) ||
      !Number.isFinite(piece.out) ||
      !Number.isFinite(piece.at)
    ) {
      continue;
    }
    const speed = normalizeClipSpeed(piece.speed);
    const changePitch = Boolean(piece.changePitch);
    const isStretched = !isDefaultSpeed(speed);
    const rawSrcStart = Math.max(0, Math.round(piece.in * safeRate));
    const rawSrcEnd = Math.min(samples.length, Math.round(piece.out * safeRate));
    const srcLen = rawSrcEnd - rawSrcStart;
    if (srcLen <= 0) continue;

    const audioBuf = isStretched
      ? stretchAudioClip(samples.subarray(rawSrcStart, rawSrcEnd), safeRate, {
          speed,
          changePitch,
          ...(opts.cacheKeyPrefix
            ? {
                cacheKey: `${opts.cacheKeyPrefix}|${rawSrcStart}-${rawSrcEnd}`,
              }
            : {}),
        })
      : samples.subarray(rawSrcStart, rawSrcEnd);
    const pieceLen = audioBuf.length;
    if (pieceLen <= 0) continue;

    const rawDstStart = Math.round((piece.at + safeOffset) * safeRate);
    const rawDstEnd = rawDstStart + pieceLen;
    if (rawDstEnd <= 0 || rawDstStart >= targetLen) continue;

    entries.push({
      piece,
      lane: piece.lane === 1 ? 1 : 0,
      speed,
      changePitch,
      rawSrcStart: isStretched ? 0 : rawSrcStart,
      rawSrcEnd: isStretched ? pieceLen : rawSrcEnd,
      rawDstStart,
      rawDstEnd,
      audioBuf,
      isStretched,
      fadeIn: true,
      fadeOut: true,
    });
  }

  // Same-lane adjacent unstretched pieces that are continuous in both source and timeline (within 2ms)
  // share an unbroken join — omit the cut fade on that shared edge so splits never dip.
  for (const lane of [0, 1] as const) {
    const laneEntries = entries
      .filter((e) => e.lane === lane)
      .sort((a, b) => a.piece.at - b.piece.at || a.piece.in - b.piece.in);
    for (let i = 1; i < laneEntries.length; i += 1) {
      const prev = laneEntries[i - 1];
      const curr = laneEntries[i];
      if (prev.isStretched || curr.isStretched) continue;
      const prevEndAt =
        prev.piece.at + getClipOutputDuration(prev.piece.in, prev.piece.out, prev.speed);
      if (
        Math.abs(prev.piece.out - curr.piece.in) <= CONTINUITY_TOLERANCE_SEC &&
        Math.abs(prevEndAt - curr.piece.at) <= CONTINUITY_TOLERANCE_SEC
      ) {
        prev.fadeOut = false;
        curr.fadeIn = false;
        if (Math.abs(prev.rawSrcEnd - curr.rawSrcStart) <= 1) {
          curr.rawSrcStart = prev.rawSrcEnd;
        }
        if (Math.abs(prev.rawDstEnd - curr.rawDstStart) <= 1) {
          curr.rawDstStart = prev.rawDstEnd;
          curr.rawDstEnd = curr.rawDstStart + (curr.rawSrcEnd - curr.rawSrcStart);
        }
      }
    }
  }

  // Track-level fades span once from the start of the first voice piece
  // to the end of the last voice piece, staying at full level across cuts.
  let trackStartSample = Infinity;
  let trackEndSample = -Infinity;
  for (let p = 0; p < entries.length; p += 1) {
    const e = entries[p];
    if (e.rawDstStart < trackStartSample) trackStartSample = e.rawDstStart;
    if (e.rawDstEnd > trackEndSample) trackEndSample = e.rawDstEnd;
  }
  const hasTrackSpan = Number.isFinite(trackStartSample) && Number.isFinite(trackEndSample) && trackEndSample > trackStartSample;
  const trackDurSec = hasTrackSpan ? (trackEndSample - trackStartSample) / safeRate : 0;

  for (let p = 0; p < entries.length; p += 1) {
    const entry = entries[p];
    const buf = entry.isStretched ? entry.audioBuf : samples;
    const pieceLen = entry.rawSrcEnd - entry.rawSrcStart;
    if (pieceLen <= 0) continue;

    const clipFront = entry.rawDstStart < 0 ? -entry.rawDstStart : 0;
    const dstStart = entry.rawDstStart + clipFront;
    const srcStart = entry.rawSrcStart + clipFront;
    const copyLen = Math.min(entry.rawDstEnd, targetLen) - dstStart;
    if (copyLen <= 0) continue;

    const pieceGain =
      entry.piece.gain !== undefined && Number.isFinite(entry.piece.gain)
        ? Math.max(0, Math.min(1.5, entry.piece.gain))
        : safeDefaultGain;
    const hasClipFadeIn = entry.piece.fadeInSec !== undefined;
    const hasClipFadeOut = entry.piece.fadeOutSec !== undefined;
    const pieceFadeIn = hasClipFadeIn ? clampFadeSec(entry.piece.fadeInSec) : 0;
    const pieceFadeOut = hasClipFadeOut ? clampFadeSec(entry.piece.fadeOutSec) : 0;
    const trackFadeInForPiece = !hasClipFadeIn && hasTrackSpan ? safeDefaultFadeIn : 0;
    const trackFadeOutForPiece = !hasClipFadeOut && hasTrackSpan ? safeDefaultFadeOut : 0;
    const hasPieceFade = pieceFadeIn > 0 || pieceFadeOut > 0;
    const hasTrackFadeForPiece = trackFadeInForPiece > 0 || trackFadeOutForPiece > 0;
    const pieceDurSec = pieceLen / safeRate;

    const maxPerEdge =
      entry.fadeIn && entry.fadeOut
        ? Math.min(maxFadeSamples, Math.floor(copyLen / 2))
        : Math.min(maxFadeSamples, copyLen);
    const fadeInLen = entry.fadeIn ? maxPerEdge : 0;
    const fadeOutLen = entry.fadeOut ? maxPerEdge : 0;

    for (let i = 0; i < copyLen; i += 1) {
      let s = buf[srcStart + i];
      if (!Number.isFinite(s)) s = 0;
      if (fadeInLen > 1 && i < fadeInLen) {
        s *= i / (fadeInLen - 1);
      } else if (fadeInLen === 1 && i === 0) {
        s = 0;
      }
      const rem = copyLen - 1 - i;
      if (fadeOutLen > 1 && rem < fadeOutLen) {
        s *= rem / (fadeOutLen - 1);
      } else if (fadeOutLen === 1 && rem === 0) {
        s = 0;
      }
      if (hasPieceFade) {
        s *= fadeGainAt((clipFront + i) / safeRate, pieceDurSec, pieceFadeIn, pieceFadeOut);
      }
      if (hasTrackFadeForPiece) {
        s *= fadeGainAt(
          (dstStart + i - trackStartSample) / safeRate,
          trackDurSec,
          trackFadeInForPiece,
          trackFadeOutForPiece
        );
      }
      if (pieceGain !== 1) {
        s *= pieceGain;
      }
      out[dstStart + i] += s;
    }
  }

  let safeLimit = Math.fround(AUDIO_HARD_LIMIT);
  while (safeLimit > AUDIO_HARD_LIMIT) {
    safeLimit = Math.fround(safeLimit - 1e-7);
  }
  for (let i = 0; i < targetLen; i += 1) {
    const v = out[i];
    if (v > safeLimit) out[i] = safeLimit;
    else if (v < -safeLimit) out[i] = -safeLimit;
  }

  return out;
}

export const mixAudioClips = mixVoiceClips;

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
