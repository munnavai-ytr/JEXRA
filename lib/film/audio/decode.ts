import {
  FILM_LIMITS,
  VoiceError,
  formatMmSs,
  type VoiceAnalysis,
  type VoiceInfo,
} from '../types.ts';
import { computeRmsEnvelopeChunk } from './envelope.ts';
import { detectSpeech } from './pauses.ts';
import { buildPeaks } from './peaks.ts';

export type AnalyzePhase = 'decoding' | 'measuring' | 'pauses';

export interface AnalyzeProgress {
  phase: AnalyzePhase;
  percent: number; // 0..100
  label: string;
}

export interface DecodedMono {
  mono: Float32Array;
  sampleRate: number;
  durationSec: number;
  channels: number;
}

const TARGET_SAMPLE_RATE = 16_000;
const HOP_MS = 20;

const SUPPORTED_AUDIO_EXT_RE = /\.(mp3|m4a|mp4|wav|wave|ogg|oga|opus|aac|webm|flac)$/i;

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new VoiceError('aborted', 'Voice analysis cancelled.');
  }
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function downmixToMono(buffer: AudioBuffer): Float32Array {
  const ch = buffer.numberOfChannels;
  const len = buffer.length;
  if (ch <= 1) {
    return new Float32Array(buffer.getChannelData(0));
  }
  const out = new Float32Array(len);
  const inv = 1 / ch;
  for (let c = 0; c < ch; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < len; i += 1) {
      out[i] += data[i] * inv;
    }
  }
  return out;
}

function decimateSimple(mono: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate <= toRate) return mono;
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(mono.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(mono.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += mono[j];
    out[i] = sum / (end - start);
  }
  return out;
}

async function resampleTo16k(mono: Float32Array, sourceRate: number): Promise<{ mono: Float32Array; sampleRate: number }> {
  if (sourceRate <= TARGET_SAMPLE_RATE) {
    return { mono, sampleRate: sourceRate };
  }
  const OfflineCtx =
    typeof window !== 'undefined'
      ? window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext
      : undefined;

  if (typeof OfflineCtx === 'function') {
    try {
      const length = Math.max(1, Math.ceil((mono.length / sourceRate) * TARGET_SAMPLE_RATE));
      const offline = new OfflineCtx(1, length, TARGET_SAMPLE_RATE);
      const srcBuf = offline.createBuffer(1, mono.length, sourceRate);
      srcBuf.copyToChannel(new Float32Array(mono), 0);
      const src = offline.createBufferSource();
      src.buffer = srcBuf;
      src.connect(offline.destination);
      src.start(0);
      const rendered = await offline.startRendering();
      return {
        mono: new Float32Array(rendered.getChannelData(0)),
        sampleRate: TARGET_SAMPLE_RATE,
      };
    } catch {
      // Fallback to simple decimation below
    }
  }

  return {
    mono: decimateSimple(mono, sourceRate, TARGET_SAMPLE_RATE),
    sampleRate: TARGET_SAMPLE_RATE,
  };
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return typeof ctor === 'function' ? ctor : null;
}

/**
 * Decodes an uploaded audio Blob in the browser, downmixes to mono,
 * and resamples to 16 kHz when source rate > 16 kHz.
 * Throws typed VoiceError for size, format, duration, or decode errors.
 */
export async function decodeToMono(file: Blob, fileName = ''): Promise<DecodedMono> {
  if (file.size > FILM_LIMITS.maxVoiceBytes) {
    throw new VoiceError('too_big', 'File is larger than 25 MB.');
  }

  const mime = (file.type || '').toLowerCase();
  const looksAudio =
    mime.startsWith('audio/') ||
    mime === 'video/mp4' ||
    mime === 'video/webm' ||
    (mime === '' && SUPPORTED_AUDIO_EXT_RE.test(fileName));

  if (!looksAudio && fileName && !SUPPORTED_AUDIO_EXT_RE.test(fileName)) {
    throw new VoiceError(
      'unsupported',
      "This audio format isn't supported on this phone. Try MP3, M4A or WAV."
    );
  }

  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) {
    throw new VoiceError(
      'unsupported',
      "This browser can't read audio files. Try Chrome or Safari."
    );
  }

  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch {
    throw new VoiceError('decode_failed', "We couldn't read this file.");
  }

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const durationSec = decoded.duration;
    const channels = decoded.numberOfChannels;

    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      throw new VoiceError('decode_failed', "We couldn't read this file.");
    }
    if (durationSec < FILM_LIMITS.minVoiceSec) {
      throw new VoiceError(
        'too_short',
        `Voice must be between 5 and 60 seconds (yours is ${formatMmSs(durationSec)}).`
      );
    }
    if (durationSec > FILM_LIMITS.maxVoiceSec) {
      throw new VoiceError(
        'too_long',
        `Voice must be between 5 and 60 seconds (yours is ${formatMmSs(durationSec)}).`
      );
    }

    const monoRaw = downmixToMono(decoded);
    const { mono, sampleRate } = await resampleTo16k(monoRaw, decoded.sampleRate);

    return {
      mono,
      sampleRate,
      durationSec: Math.round(durationSec * 1000) / 1000,
      channels,
    };
  } catch (err) {
    if (err instanceof VoiceError) throw err;
    throw new VoiceError(
      'unsupported',
      "This audio format isn't supported on this phone. Try MP3, M4A or WAV."
    );
  } finally {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // ignore close error
      }
    }
  }
}

export interface AnalyzeVoiceOptions {
  assetKey: string;
  fileName?: string;
  onProgress?: (progress: AnalyzeProgress) => void;
  signal?: AbortSignal;
}

/**
 * Full browser voice analysis pipeline:
 * decode -> chunked RMS envelope (yielding every ~8 ms) -> pause detection -> peaks.
 * Drops the decoded PCM buffer before returning so memory stays low.
 */
export async function analyzeVoice(
  file: Blob,
  options: AnalyzeVoiceOptions
): Promise<{ info: VoiceInfo; analysis: VoiceAnalysis }> {
  const fileName =
    options.fileName ??
    (typeof File !== 'undefined' && file instanceof File ? file.name : 'voice-recording');

  checkAbort(options.signal);
  options.onProgress?.({ phase: 'decoding', percent: 10, label: 'Decoding audio…' });

  const decoded = await decodeToMono(file, fileName);
  checkAbort(options.signal);

  const { mono, sampleRate, durationSec, channels } = decoded;
  const hopSamples = Math.max(1, Math.round((sampleRate * HOP_MS) / 1000));
  const frameCount = Math.ceil(mono.length / hopSamples);
  const envDb = new Float32Array(frameCount);

  options.onProgress?.({ phase: 'measuring', percent: 35, label: 'Measuring volume…' });

  // Chunked envelope computation: yield to the event loop roughly every 8 ms
  const chunkFrames = 64;
  let offset = 0;
  let sliceStart = performance.now();

  while (offset < frameCount) {
    checkAbort(options.signal);
    const count = Math.min(chunkFrames, frameCount - offset);
    computeRmsEnvelopeChunk(mono, sampleRate, HOP_MS, envDb, offset, count);
    offset += count;

    if (performance.now() - sliceStart >= 8) {
      const pct = 35 + Math.round((offset / Math.max(1, frameCount)) * 40);
      options.onProgress?.({ phase: 'measuring', percent: pct, label: 'Measuring volume…' });
      await yieldTick();
      sliceStart = performance.now();
    }
  }

  checkAbort(options.signal);
  options.onProgress?.({ phase: 'pauses', percent: 82, label: 'Finding pauses…' });
  await yieldTick();

  const speech = detectSpeech(envDb, HOP_MS, durationSec);
  if (speech.speechDb < -55 || speech.speechDb - speech.noiseFloorDb < 6) {
    throw new VoiceError('silent', 'This recording looks silent.');
  }

  const peaks = buildPeaks(mono, FILM_LIMITS.maxPeaks);
  checkAbort(options.signal);

  options.onProgress?.({ phase: 'pauses', percent: 100, label: 'Done' });

  const info: VoiceInfo = {
    fileName,
    mime: file.type || 'audio/mpeg',
    sizeBytes: file.size,
    durationSec,
    sampleRate,
    channels,
    assetKey: options.assetKey,
  };

  const analysis: VoiceAnalysis = {
    durationSec,
    speechStart: speech.speechStart,
    speechEnd: speech.speechEnd,
    pauses: speech.pauses,
    peaks,
    noiseFloorDb: speech.noiseFloorDb,
    speechDb: speech.speechDb,
  };

  return { info, analysis };
}
