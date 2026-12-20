// Pure audio slice/pad/fade/chunk helpers + browser decode & 48 kHz resample for N4 MP4 export.
import { FilmExportError } from './types.ts';

export const FILM_AUDIO_SAMPLE_RATE = 48_000;
export const FILM_AUDIO_MAX_VOICE_SEC = 75;
export const FILM_AUDIO_MAX_CHANNELS = 2;
export const FILM_AUDIO_CHUNK_FRAMES = 1024;
export const FILM_AUDIO_FADE_MS = 20;

export interface PreparedFilmAudio {
  sampleRate: number;
  numberOfChannels: number;
  totalFrames: number;
  durationSec: number;
  /** Planar Float32 PCM arrays (`channels.length === numberOfChannels`). */
  channels: Float32Array[];
}

export interface AudioPcmChunk {
  index: number;
  offsetFrames: number;
  frameCount: number;
  timestampUs: number;
  durationUs: number;
  /** Interleaved-by-channel planar buffer required by `AudioData({ format: 'f32-planar' })`. */
  planar: Float32Array;
}

/** Rejects absurdly long voice files before allocating ~23 MB+ PCM buffers. */
export function validateVoiceDurationForExport(durationSec: number): boolean {
  return Number.isFinite(durationSec) && durationSec > 0 && durationSec <= FILM_AUDIO_MAX_VOICE_SEC;
}

/** Downmixes N>=1 channels to mono (1 ch) or stereo (2 ch). Never mutates inputs. */
export function downmixToMaxStereo(channels: ReadonlyArray<Float32Array>): Float32Array[] {
  if (channels.length === 0) return [];
  const len = channels[0].length;
  if (channels.length === 1) {
    return [new Float32Array(channels[0])];
  }
  if (channels.length === 2) {
    return [new Float32Array(channels[0]), new Float32Array(channels[1])];
  }
  // Mix >2 channels evenly into stereo L/R
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  const scale = 1 / channels.length;
  for (let c = 0; c < channels.length; c += 1) {
    const src = channels[c];
    const target = c % 2 === 0 ? left : right;
    for (let i = 0; i < len; i += 1) {
      target[i] += (src[i] ?? 0) * scale * 2;
    }
  }
  return [left, right];
}

/**
 * Slices `[offsetSec, offsetSec + totalSec]` from planar PCM channels at `sampleRate`.
 * - Pads trailing silence when source ends before `offsetSec + totalSec`.
 * - Never exceeds `round(totalSec * sampleRate)` samples.
 */
export function sliceAndPadPlanar(
  channels: ReadonlyArray<Float32Array>,
  sampleRate: number,
  offsetSec: number,
  totalSec: number
): Float32Array[] {
  const sr = Math.max(1, Math.round(sampleRate));
  const targetLen = Math.max(0, Math.round(Math.max(0, totalSec) * sr));
  const startIdx = Math.max(0, Math.round(Math.max(0, offsetSec) * sr));
  if (channels.length === 0) return [];

  return channels.map((src) => {
    const out = new Float32Array(targetLen);
    if (startIdx < src.length && targetLen > 0) {
      const avail = Math.min(targetLen, src.length - startIdx);
      out.set(src.subarray(startIdx, startIdx + avail), 0);
    }
    return out;
  });
}

/** Applies linear fade-in and fade-out (default 20 ms) in-place on planar channels. */
export function applyLinearFade(
  channels: Float32Array[],
  sampleRate: number,
  fadeMs = FILM_AUDIO_FADE_MS
): void {
  if (channels.length === 0) return;
  const len = channels[0].length;
  if (len === 0) return;
  const requested = Math.round((Math.max(0, fadeMs) / 1000) * sampleRate);
  const fadeSamples = Math.min(requested, Math.floor(len / 2));
  if (fadeSamples <= 0) return;

  for (const ch of channels) {
    for (let i = 0; i < fadeSamples; i += 1) {
      const g = i / fadeSamples;
      ch[i] *= g;
      ch[len - 1 - i] *= g;
    }
  }
}

/** Microsecond presentation timestamp for an audio chunk starting at `sampleOffset`. */
export function audioChunkTimestampUs(
  sampleOffset: number,
  sampleRate = FILM_AUDIO_SAMPLE_RATE
): number {
  return Math.round((Math.max(0, sampleOffset) * 1_000_000) / Math.max(1, sampleRate));
}

/**
 * Splits planar PCM into fixed-size (default 1024-sample) chunks formatted for WebCodecs
 * `AudioData({ format: 'f32-planar' })`, with exact drift-free microsecond timestamps.
 */
export function chunkPlanarAudio(
  channels: ReadonlyArray<Float32Array>,
  sampleRate = FILM_AUDIO_SAMPLE_RATE,
  chunkFrames = FILM_AUDIO_CHUNK_FRAMES
): AudioPcmChunk[] {
  const chCount = channels.length;
  if (chCount === 0) return [];
  const totalFrames = channels[0].length;
  const size = Math.max(1, Math.round(chunkFrames));
  const out: AudioPcmChunk[] = [];
  let index = 0;

  for (let offset = 0; offset < totalFrames; offset += size) {
    const frameCount = Math.min(size, totalFrames - offset);
    const planar = new Float32Array(frameCount * chCount);
    for (let c = 0; c < chCount; c += 1) {
      planar.set(channels[c].subarray(offset, offset + frameCount), c * frameCount);
    }
    const timestampUs = audioChunkTimestampUs(offset, sampleRate);
    const endUs = audioChunkTimestampUs(offset + frameCount, sampleRate);
    out.push({
      index,
      offsetFrames: offset,
      frameCount,
      timestampUs,
      durationUs: Math.max(1, endUs - timestampUs),
      planar,
    });
    index += 1;
  }

  return out;
}

/** Decodes an uploaded voice Blob, slices `[offsetSec, offsetSec+totalSec]`, resamples to 48 kHz, and applies 20 ms fades. */
export async function prepareFilmAudio(
  voiceBlob: Blob,
  window: { offsetSec: number; totalSec: number }
): Promise<PreparedFilmAudio> {
  if (!Number.isFinite(window.totalSec) || window.totalSec <= 0) {
    throw new FilmExportError('audio', 'Invalid video duration for voice track.', false);
  }
  if (!validateVoiceDurationForExport(window.totalSec)) {
    throw new FilmExportError(
      'audio',
      'Voice duration exceeds the 75 s safety limit for MP4 export.',
      false
    );
  }

  const OfflineCtx =
    typeof OfflineAudioContext !== 'undefined'
      ? OfflineAudioContext
      : (typeof window !== 'undefined'
          ? (globalThis as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
              .webkitOfflineAudioContext
          : undefined);
  const AudioCtx =
    typeof AudioContext !== 'undefined'
      ? AudioContext
      : (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!OfflineCtx && !AudioCtx) {
    throw new FilmExportError(
      'audio',
      'This browser cannot decode the voice file for MP4 export. You can export without voice and download your audio separately.',
      true
    );
  }

  let arrayBuf: ArrayBuffer;
  try {
    arrayBuf = await voiceBlob.arrayBuffer();
  } catch {
    throw new FilmExportError(
      'audio',
      'Could not read the saved voice file on this phone.',
      true
    );
  }

  let decoded: AudioBuffer;
  let tempCtx: AudioContext | null = null;
  try {
    if (OfflineCtx) {
      const decodeCtx = new OfflineCtx(1, 1, FILM_AUDIO_SAMPLE_RATE);
      decoded = await decodeCtx.decodeAudioData(arrayBuf.slice(0));
    } else {
      tempCtx = new AudioCtx!();
      decoded = await tempCtx.decodeAudioData(arrayBuf.slice(0));
    }
  } catch {
    throw new FilmExportError(
      'audio',
      'Could not decode this voice file. Try another audio file or export without voice.',
      true
    );
  } finally {
    if (tempCtx) {
      try {
        await tempCtx.close();
      } catch {
        // ignore close errors
      }
    }
  }

  if (!validateVoiceDurationForExport(decoded.duration)) {
    throw new FilmExportError(
      'audio',
      'This voice recording is longer than 75 seconds. Trim it or export without voice.',
      false
    );
  }

  const rawChannels: Float32Array[] = [];
  for (let c = 0; c < decoded.numberOfChannels; c += 1) {
    rawChannels.push(new Float32Array(decoded.getChannelData(c)));
  }
  const stereoOrMono = downmixToMaxStereo(rawChannels);
  const numChannels = Math.min(FILM_AUDIO_MAX_CHANNELS, Math.max(1, stereoOrMono.length));
  const sliced = sliceAndPadPlanar(
    stereoOrMono.slice(0, numChannels),
    decoded.sampleRate,
    window.offsetSec,
    window.totalSec
  );

  // Resample to 48 000 Hz using OfflineAudioContext when needed
  let finalChannels: Float32Array[];
  const targetFrames = Math.max(1, Math.round(window.totalSec * FILM_AUDIO_SAMPLE_RATE));

  if (decoded.sampleRate === FILM_AUDIO_SAMPLE_RATE || !OfflineCtx) {
    finalChannels = sliced;
  } else {
    try {
      const resampler = new OfflineCtx(numChannels, targetFrames, FILM_AUDIO_SAMPLE_RATE);
      const srcBuf = resampler.createBuffer(
        numChannels,
        Math.max(1, sliced[0].length),
        decoded.sampleRate
      );
      for (let c = 0; c < numChannels; c += 1) {
        srcBuf.copyToChannel(sliced[c] as Float32Array<ArrayBuffer>, c);
      }
      const srcNode = resampler.createBufferSource();
      srcNode.buffer = srcBuf;
      srcNode.connect(resampler.destination);
      srcNode.start(0);
      const rendered = await resampler.startRendering();
      finalChannels = [];
      for (let c = 0; c < numChannels; c += 1) {
        finalChannels.push(new Float32Array(rendered.getChannelData(c)));
      }
    } catch {
      // Fall back to keeping original rate if offline resampling fails
      finalChannels = sliced;
    }
  }

  const outRate =
    finalChannels[0].length === targetFrames || decoded.sampleRate === FILM_AUDIO_SAMPLE_RATE
      ? FILM_AUDIO_SAMPLE_RATE
      : decoded.sampleRate;

  applyLinearFade(finalChannels, outRate, FILM_AUDIO_FADE_MS);

  return {
    sampleRate: outRate,
    numberOfChannels: finalChannels.length,
    totalFrames: finalChannels[0].length,
    durationSec: finalChannels[0].length / outRate,
    channels: finalChannels,
  };
}
