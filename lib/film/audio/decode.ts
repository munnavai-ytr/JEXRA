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

export const SUPPORTED_AUDIO_EXT_RE = /\.(mp3|m4a|mp4|wav|wave|ogg|oga|opus|aac|webm|flac|3gp|amr)$/i;

const EXT_TO_MIME: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.wav': 'audio/wav',
  '.wave': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
  '.3gp': 'audio/3gpp',
  '.amr': 'audio/amr',
};

export function inferAudioMime(fileName: string, rawType?: string): string {
  const mime = (rawType || '').trim().toLowerCase();
  if (mime && mime !== 'application/octet-stream') {
    return mime;
  }
  const match = fileName.trim().toLowerCase().match(/\.[a-z0-9]+$/);
  if (match && EXT_TO_MIME[match[0]]) {
    return EXT_TO_MIME[match[0]];
  }
  return 'application/octet-stream';
}

export function clampVoiceFileName(name: string, maxLen = 120): string {
  const trimmed = name.trim() || 'voice-recording';
  if (trimmed.length <= maxLen) return trimmed;
  const extMatch = trimmed.match(/(\.[a-z0-9]{1,8})$/i);
  const ext = extMatch ? extMatch[1] : '';
  const stemLimit = Math.max(8, maxLen - ext.length);
  return `${trimmed.slice(0, stemLimit)}${ext}`;
}

export function formatVoiceDurationForError(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.0 s';
  if (sec < 10) return `${sec.toFixed(1)} s`;
  if (sec >= 59.5 && sec < 61) return `${sec.toFixed(1)} s`;
  if (sec >= 61) return formatMmSs(sec);
  return `${Math.round(sec)} s`;
}

export function isVoiceDurationValid(sec: number): boolean {
  if (!Number.isFinite(sec) || sec <= 0) return false;
  const tol = FILM_LIMITS.voiceDurationToleranceSec;
  return sec >= FILM_LIMITS.minVoiceSec - tol && sec <= FILM_LIMITS.maxVoiceSec + tol;
}

export function shouldRejectBeforeDecode(params: {
  sizeBytes: number;
  mime: string;
  fileName: string;
  probedSec: number | null;
}): { kind: 'too_big' | 'too_long'; message: string } | null {
  const { sizeBytes, mime, fileName, probedSec } = params;
  if (sizeBytes > FILM_LIMITS.maxVoiceBytes) {
    return { kind: 'too_big', message: 'File is larger than 16 MB.' };
  }
  if (probedSec !== null && Number.isFinite(probedSec) && probedSec > 61) {
    return {
      kind: 'too_long',
      message: `Voice must be between 5 and 60 seconds (yours is ${formatVoiceDurationForError(probedSec)}).`,
    };
  }
  const lowerMime = mime.toLowerCase();
  const isWav = lowerMime.includes('wav') || /\.(wav|wave)$/i.test(fileName);
  if (probedSec === null && sizeBytes > 12 * 1024 * 1024 && !isWav) {
    return { kind: 'too_big', message: 'File is larger than 16 MB or too long to decode on this phone.' };
  }
  return null;
}

export async function probeDuration(file: Blob, timeoutMs = 4000): Promise<number | null> {
  if (typeof window === 'undefined' || typeof Audio === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  return new Promise<number | null>((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    let settled = false;

    const cleanup = () => {
      audio.onloadedmetadata = null;
      audio.onerror = null;
      try {
        audio.src = '';
      } catch {
        // ignore
      }
      URL.revokeObjectURL(url);
    };

    const finish = (val: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    audio.onloadedmetadata = () => {
      const d = audio.duration;
      finish(Number.isFinite(d) && d > 0 && d !== Infinity ? d : null);
    };
    audio.onerror = () => finish(null);
    audio.src = url;
  });
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new VoiceError('aborted', 'Voice analysis cancelled.');
  }
}

function yieldTick(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.onmessage = null;
        resolve();
      };
      ch.port2.postMessage(undefined);
    });
  }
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

function decodeAudioBufferCompat(ctx: AudioContext, buffer: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const onOk = (decoded: AudioBuffer) => {
      if (settled) return;
      settled = true;
      resolve(decoded);
    };
    const onErr = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err ?? new Error('Audio decode failed'));
    };

    try {
      const maybePromise = ctx.decodeAudioData(buffer, onOk, onErr);
      if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === 'function') {
        (maybePromise as Promise<AudioBuffer>).then(onOk, onErr);
      }
    } catch (err) {
      onErr(err);
    }
  });
}

let decodeQueue: Promise<unknown> = Promise.resolve();

function serializeDecode<T>(fn: () => Promise<T>): Promise<T> {
  const next = decodeQueue.then(fn, fn);
  decodeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

/**
 * Decodes an uploaded audio Blob in the browser, downmixes to mono,
 * and resamples to 16 kHz when source rate > 16 kHz.
 * Throws typed VoiceError for size, format, duration, or decode errors.
 */
export async function decodeToMono(
  file: Blob,
  fileName = '',
  signal?: AbortSignal
): Promise<DecodedMono> {
  checkAbort(signal);
  const safeName = clampVoiceFileName(fileName);
  const mime = inferAudioMime(safeName, file.type);

  if (file.size > FILM_LIMITS.maxVoiceBytes) {
    throw new VoiceError('too_big', 'File is larger than 16 MB.');
  }

  const looksAudio =
    mime.startsWith('audio/') ||
    mime === 'video/mp4' ||
    mime === 'video/webm' ||
    SUPPORTED_AUDIO_EXT_RE.test(safeName);

  if (!looksAudio && safeName) {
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

  // Probe metadata duration before loading/decoding large compressed audio into memory.
  const probedSec = await probeDuration(file);
  checkAbort(signal);
  const preReject = shouldRejectBeforeDecode({
    sizeBytes: file.size,
    mime,
    fileName: safeName,
    probedSec,
  });
  if (preReject) {
    throw new VoiceError(preReject.kind, preReject.message);
  }

  return serializeDecode(async () => {
    checkAbort(signal);
    let arrayBuffer: ArrayBuffer;
    try {
      arrayBuffer = await file.arrayBuffer();
    } catch (err) {
      if (err instanceof RangeError || (err instanceof Error && /memory|alloc|range/i.test(err.message))) {
        throw new VoiceError('too_big', 'This audio file is too large for browser memory.');
      }
      throw new VoiceError('decode_failed', "We couldn't read this file.");
    }
    checkAbort(signal);

    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const decoded = await decodeAudioBufferCompat(ctx, arrayBuffer);
      checkAbort(signal);

      const durationSec = decoded.duration;
      const channels = decoded.numberOfChannels;

      if (!Number.isFinite(durationSec) || durationSec <= 0) {
        throw new VoiceError('decode_failed', 'This file looks damaged. Try exporting it again.');
      }
      if (!isVoiceDurationValid(durationSec)) {
        const msg = `Voice must be between 5 and 60 seconds (yours is ${formatVoiceDurationForError(durationSec)}).`;
        throw new VoiceError(
          durationSec < FILM_LIMITS.minVoiceSec ? 'too_short' : 'too_long',
          msg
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
      const name = err instanceof Error ? err.name : '';
      const message = err instanceof Error ? err.message : '';
      if (err instanceof RangeError || /memory|alloc|out of memory/i.test(`${name} ${message}`)) {
        throw new VoiceError('too_big', 'This audio file is too large for browser memory.');
      }
      if (name === 'EncodingError' || name === 'DataCloneError' || /encoding|corrupt|invalid/i.test(message)) {
        throw new VoiceError('decode_failed', 'This file looks damaged. Try exporting it again.');
      }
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
  });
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
  const rawName =
    options.fileName ??
    (typeof File !== 'undefined' && file instanceof File ? file.name : 'voice-recording');
  const fileName = clampVoiceFileName(rawName);
  const mime = inferAudioMime(fileName, file.type);

  checkAbort(options.signal);
  options.onProgress?.({ phase: 'decoding', percent: 10, label: 'Decoding audio…' });

  const decoded = await decodeToMono(file, fileName, options.signal);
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
    mime,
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
