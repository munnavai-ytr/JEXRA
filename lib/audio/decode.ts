import {
  buildEnvelope,
  computePeaks,
  computeVoiceAssetId,
  detectSpeech,
  validateVoiceFileMeta,
  VOICE_LIMITS,
  type VoiceRejectReason,
} from '@/lib/engine';

export interface DecodedVoiceSuccess {
  ok: true;
  samplesMono16k: Float32Array;
  durationSec: number;
  sampleRate: number;
  peaks: Float32Array;
  mime: string;
  bytes: number;
  assetId: string;
}

export interface DecodedVoiceFailure {
  ok: false;
  reason: VoiceRejectReason;
  durationSec?: number;
}

export type DecodeVoiceResult = DecodedVoiceSuccess | DecodedVoiceFailure;

function inferMime(file: File | Blob): string {
  if (file.type && file.type.startsWith('audio/')) {
    return file.type;
  }
  if ('name' in file && typeof file.name === 'string') {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.m4a') || lower.endsWith('.mp4')) return 'audio/mp4';
    if (lower.endsWith('.mp3')) return 'audio/mpeg';
    if (lower.endsWith('.wav')) return 'audio/wav';
    if (lower.endsWith('.aac')) return 'audio/aac';
    if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
    if (lower.endsWith('.webm')) return 'audio/webm';
  }
  return 'audio/mpeg';
}

function probeAudioDuration(file: File | Blob): Promise<number | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    let url: string | null = null;
    const audio = document.createElement('audio');
    const finish = (val: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      try {
        audio.src = '';
        audio.load();
      } catch {
        // ignore cleanup error
      }
      if (url) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore revoke error
        }
      }
      resolve(val);
    };

    const timer = window.setTimeout(() => finish(null), 2000);

    try {
      url = URL.createObjectURL(file);
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => {
        const d = audio.duration;
        finish(Number.isFinite(d) && d > 0 ? d : null);
      };
      audio.onerror = () => finish(null);
      audio.src = url;
    } catch {
      finish(null);
    }
  });
}

function getAudioContextCtor(): (typeof AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function decodeAudioBuffer(ctx: AudioContext, buf: ArrayBuffer): Promise<AudioBuffer> {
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

function mixAndResampleToMono(buffer: AudioBuffer, targetMaxRate: number): {
  samples: Float32Array;
  sampleRate: number;
} {
  const numChannels = Math.max(1, buffer.numberOfChannels);
  const srcLen = buffer.length;
  const srcRate = buffer.sampleRate;

  const mono = new Float32Array(srcLen);
  for (let ch = 0; ch < numChannels; ch += 1) {
    const chData = buffer.getChannelData(ch);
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

  if (srcRate <= targetMaxRate || srcLen <= 1) {
    return { samples: mono, sampleRate: srcRate };
  }

  const outLen = Math.max(1, Math.round((srcLen * targetMaxRate) / srcRate));
  const out = new Float32Array(outLen);
  const ratio = (srcLen - 1) / Math.max(1, outLen - 1);

  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(srcLen - 1, lo + 1);
    const frac = pos - lo;
    out[i] = mono[lo] * (1 - frac) + mono[hi] * frac;
  }

  return { samples: out, sampleRate: targetMaxRate };
}

/**
 * Decodes a user-selected voice file completely in the browser (zero upload).
 * Validates size, duration, codec support, and speech presence; returns a
 * deterministic asset id, 16 kHz mono samples, and display peaks.
 */
export async function decodeVoiceFile(file: File | Blob): Promise<DecodeVoiceResult> {
  const sizeCheck = validateVoiceFileMeta({ bytes: file.size });
  if (!sizeCheck.ok) {
    return { ok: false, reason: sizeCheck.reason };
  }

  // Fast metadata duration guard before reading a huge compressed file into RAM
  const probedDur = await probeAudioDuration(file);
  if (probedDur !== null && probedDur > VOICE_LIMITS.maxDecodeDurationSec) {
    return { ok: false, reason: 'too_long', durationSec: probedDur };
  }

  const Ctor = getAudioContextCtor();
  if (!Ctor) {
    return { ok: false, reason: 'unsupported' };
  }

  let ctx: AudioContext | null = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    ctx = new Ctor();
    const audioBuffer = await decodeAudioBuffer(ctx, arrayBuffer.slice(0));
    const durationSec = audioBuffer.duration;

    const metaCheck = validateVoiceFileMeta({
      bytes: file.size,
      durationSec,
    });
    if (!metaCheck.ok) {
      return { ok: false, reason: metaCheck.reason, durationSec };
    }

    const { samples: samplesMono16k, sampleRate } = mixAndResampleToMono(
      audioBuffer,
      VOICE_LIMITS.maxSampleRate
    );

    const env = buildEnvelope(samplesMono16k, sampleRate);
    const detection = detectSpeech(env);
    if (detection.segments.length === 0) {
      return { ok: false, reason: 'silent', durationSec };
    }

    const peaks = computePeaks(samplesMono16k, VOICE_LIMITS.waveformPeaks);
    const assetId = computeVoiceAssetId(file.size, durationSec, samplesMono16k);
    const mime = inferMime(file);

    return {
      ok: true,
      samplesMono16k,
      durationSec,
      sampleRate,
      peaks,
      mime,
      bytes: file.size,
      assetId,
    };
  } catch {
    return { ok: false, reason: 'unsupported' };
  } finally {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

/**
 * Decodes display waveform peaks without speech detection so quiet or
 * soft phone recordings still show a real waveform in the timeline.
 */
export async function decodeVoicePeaks(file: File | Blob): Promise<Float32Array | null> {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;

  let ctx: AudioContext | null = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) return null;
    ctx = new Ctor();
    const audioBuffer = await decodeAudioBuffer(ctx, arrayBuffer.slice(0));
    if (!audioBuffer || audioBuffer.length === 0) return null;

    const { samples: samplesMono16k } = mixAndResampleToMono(
      audioBuffer,
      VOICE_LIMITS.maxSampleRate
    );
    return computePeaks(samplesMono16k, VOICE_LIMITS.waveformPeaks);
  } catch {
    return null;
  } finally {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // ignore close errors
      }
    }
  }
}
