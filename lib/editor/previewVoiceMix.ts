import { clampFadeSec } from '@/lib/engine/voice';
import { normalizeClipSpeed } from '@/lib/engine/timeline/speed';
import {
  mixVoiceClips,
  resampleLinear,
  VOICE_EXPORT_CUT_FADE_SEC,
  type VoiceMixPiece,
} from '@/lib/export/audioMix';

export const PREVIEW_MIX_SAMPLE_RATE = 24_000;
export const PREVIEW_MIX_DEBOUNCE_MS = 150;

function clampGain(gain: number | undefined): number {
  if (gain === undefined || !Number.isFinite(gain)) return 1;
  return Math.max(0, Math.min(1.5, gain));
}

export interface VoiceMixKeyInput {
  voiceUrl: string | null;
  voiceClips: readonly VoiceMixPiece[] | undefined;
  offsetSec: number;
  totalSec: number;
  gain?: number;
  fadeInSec: number;
  fadeOutSec: number;
}

/**
 * Returns a stable cache/rebuild key for edited voice preview playback.
 * Returns `null` when no voice is attached or `spec.edit.voiceClips` is absent,
 * so unedited projects play the original URL directly without decoding or mixing.
 */
export function buildVoiceMixKey(input: VoiceMixKeyInput): string | null {
  if (!input.voiceUrl || input.voiceClips === undefined) return null;
  const off = Math.round((Number.isFinite(input.offsetSec) ? input.offsetSec : 0) * 10000);
  const tot = Math.round(
    Math.max(0, Number.isFinite(input.totalSec) ? input.totalSec : 0) * 10000
  );
  const g = Math.round(clampGain(input.gain) * 1000);
  const fin = Math.round(clampFadeSec(input.fadeInSec) * 1000);
  const fout = Math.round(clampFadeSec(input.fadeOutSec) * 1000);
  const clipsKey = input.voiceClips
    .map((c) => {
      const i = Math.round((Number.isFinite(c.in) ? c.in : 0) * 10000);
      const o = Math.round((Number.isFinite(c.out) ? c.out : 0) * 10000);
      const a = Math.round((Number.isFinite(c.at) ? c.at : 0) * 10000);
      const l = c.lane === 1 ? 1 : 0;
      const sp = Math.round(normalizeClipSpeed(c.speed) * 10000);
      const cp = c.changePitch ? 1 : 0;
      const cg = c.gain !== undefined ? Math.round(clampGain(c.gain) * 1000) : '';
      const cfi = c.fadeInSec !== undefined ? Math.round(clampFadeSec(c.fadeInSec) * 1000) : '';
      const cfo = c.fadeOutSec !== undefined ? Math.round(clampFadeSec(c.fadeOutSec) * 1000) : '';
      const hasGainFade = cg !== '' || cfi !== '' || cfo !== '';
      const base =
        sp === 10000 && cp === 0
          ? `${i},${o},${a},${l}`
          : `${i},${o},${a},${l},${sp},${cp}`;
      return hasGainFade ? `${base},${cg},${cfi},${cfo}` : base;
    })
    .join(';');
  return `${input.voiceUrl}|${off}|${tot}|${g}|${fin}|${fout}|${clipsKey}`;
}

export interface BuildEditedVoiceMixOptions {
  voiceClips: readonly VoiceMixPiece[];
  offsetSec: number;
  totalSec: number;
  gain?: number;
  fadeInSec: number;
  fadeOutSec: number;
  sampleRate?: number;
  cacheKeyPrefix?: string;
}

/**
 * Renders the single pre-mixed preview track using the exact same `mixVoiceClips`
 * algorithm as export (per-clip gain, output-time fades after Speed, 10ms cut fades,
 * WSOLA stretch, both rows mixed, hard-limited).
 * Mute and playback speed remain live on the `<audio>` element.
 */
export function buildEditedVoiceMixSamples(
  decodedMono: Float32Array,
  opts: BuildEditedVoiceMixOptions
): Float32Array {
  const sr =
    opts.sampleRate !== undefined && Number.isFinite(opts.sampleRate) && opts.sampleRate > 0
      ? opts.sampleRate
      : PREVIEW_MIX_SAMPLE_RATE;
  return mixVoiceClips(decodedMono, sr, opts.voiceClips, {
    offsetSec: opts.offsetSec,
    totalSec: opts.totalSec,
    defaultGain: clampGain(opts.gain),
    defaultFadeInSec: opts.fadeInSec,
    defaultFadeOutSec: opts.fadeOutSec,
    cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
    ...(opts.cacheKeyPrefix ? { cacheKeyPrefix: opts.cacheKeyPrefix } : {}),
  });
}

/**
 * Encodes mono float samples [-1..1] as a 16-bit PCM little-endian WAV byte array.
 */
export function encodeWavPcm16Bytes(
  samples: Float32Array,
  sampleRate: number = PREVIEW_MIX_SAMPLE_RATE
): Uint8Array {
  const safeRate = Math.max(
    8000,
    Math.round(Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : PREVIEW_MIX_SAMPLE_RATE)
  );
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  // RIFF header
  view.setUint32(0, 0x52494646, false); // "RIFF"
  view.setUint32(4, 36 + dataBytes, true);
  view.setUint32(8, 0x57415645, false); // "WAVE"

  // fmt subchunk (PCM mono 16-bit)
  view.setUint32(12, 0x666d7420, false); // "fmt "
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, safeRate, true);
  view.setUint32(28, safeRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);

  // data subchunk
  view.setUint32(36, 0x64617461, false); // "data"
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const raw = samples[i];
    const clamped = !Number.isFinite(raw) ? 0 : raw > 1 ? 1 : raw < -1 ? -1 : raw;
    const pcm = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    const bounded = pcm > 32767 ? 32767 : pcm < -32768 ? -32768 : pcm;
    view.setInt16(offset, bounded, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Encodes mono float samples [-1..1] as an `audio/wav` Blob.
 */
export function encodeWavPcm16Blob(
  samples: Float32Array,
  sampleRate: number = PREVIEW_MIX_SAMPLE_RATE
): Blob {
  const bytes = encodeWavPcm16Bytes(samples, sampleRate);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
}

/**
 * Averages all channels of a decoded AudioBuffer to mono and resamples to `targetRate`.
 */
export function mixdownAudioBufferToMono24k(
  audioBuffer: AudioBuffer,
  targetRate: number = PREVIEW_MIX_SAMPLE_RATE
): Float32Array {
  const numChannels = Math.max(1, audioBuffer.numberOfChannels);
  const srcLen = audioBuffer.length;
  if (srcLen === 0) return new Float32Array(0);

  const mono = new Float32Array(srcLen);
  for (let ch = 0; ch < numChannels; ch += 1) {
    const chData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < srcLen; i += 1) {
      mono[i] += chData[i];
    }
  }
  if (numChannels > 1) {
    const inv = 1 / numChannels;
    for (let i = 0; i < srcLen; i += 1) {
      mono[i] *= inv;
    }
  }

  return audioBuffer.sampleRate === targetRate
    ? mono
    : resampleLinear(mono, audioBuffer.sampleRate, targetRate);
}

function decodeAudioBufferCompat(ctx: AudioContext, buf: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const onOk = (decoded: AudioBuffer) => {
      if (settled) return;
      settled = true;
      resolve(decoded);
    };
    const onErr = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    try {
      const maybePromise = ctx.decodeAudioData(buf, onOk, onErr);
      if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === 'function') {
        (maybePromise as Promise<AudioBuffer>).then(onOk, onErr);
      }
    } catch (err) {
      onErr(err);
    }
  });
}

/**
 * Fetches `voiceUrl` and decodes it to mono `PREVIEW_MIX_SAMPLE_RATE` (24000 Hz) PCM.
 */
export async function decodeVoiceUrlToMono24k(
  voiceUrl: string,
  signal?: AbortSignal
): Promise<Float32Array | null> {
  if (typeof window === 'undefined' || !voiceUrl) return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) return null;

  let ctx: AudioContext | null = null;
  try {
    const response = await fetch(voiceUrl, { signal });
    if (!response.ok) return null;
    const arrayBuf = await response.arrayBuffer();
    if (signal?.aborted || arrayBuf.byteLength === 0) return null;
    ctx = new Ctor();
    const audioBuffer = await decodeAudioBufferCompat(ctx, arrayBuf.slice(0));
    if (signal?.aborted) return null;
    return mixdownAudioBufferToMono24k(audioBuffer, PREVIEW_MIX_SAMPLE_RATE);
  } catch {
    return null;
  } finally {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // ignore close failure
      }
    }
  }
}
