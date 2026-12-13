import {
  buildSceneSfxCues,
  createSfxAudioBuffer,
  type SfxStyle,
} from './sfx';
import { audioBufferToWavBlob } from './wav';

export const EXPORT_AUDIO_SAMPLE_RATE = 48000;
export const EXPORT_AUDIO_CHANNELS = 2;

export interface EncodedAudioChunkPacket {
  data: Uint8Array;
  type: 'key' | 'delta';
  timestamp: number;
  duration: number;
  decoderConfig?: {
    codec: string;
    sampleRate: number;
    numberOfChannels: number;
    description?: ArrayBuffer;
  };
}

export interface PreEncodedMp4Audio {
  codec: 'aac' | 'opus';
  sampleRate: number;
  numberOfChannels: number;
  durationSec: number;
  chunks: EncodedAudioChunkPacket[];
}

export type AudioMp4EncodeResult =
  | { supported: true; audio: PreEncodedMp4Audio }
  | { supported: false; reason: string };

export function createWebAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  return new Ctor();
}

export async function decodeAudioBytes(
  ctx: BaseAudioContext,
  bytes: ArrayBuffer
): Promise<AudioBuffer> {
  const copy = bytes.slice(0);
  return new Promise<AudioBuffer>((resolve, reject) => {
    try {
      const maybePromise = ctx.decodeAudioData(
        copy,
        (decoded) => resolve(decoded),
        (err) =>
          reject(
            err instanceof Error
              ? err
              : new Error('Could not decode the audio file.')
          )
      );
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve).catch(reject);
      }
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export async function decodeAudioBlobDuration(blob: Blob): Promise<{
  durationSec: number;
  bytes: ArrayBuffer;
  buffer: AudioBuffer;
}> {
  const bytes = await blob.arrayBuffer();
  const ctx = createWebAudioContext();
  if (!ctx) {
    throw new Error('WebAudio is not supported in this browser.');
  }
  try {
    const buffer = await decodeAudioBytes(ctx, bytes);
    return {
      durationSec: buffer.duration,
      bytes,
      buffer,
    };
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

export function computeFadeOutGain(params: {
  timeSec: number;
  totalDurationSec: number;
  fadeOutSec: number;
}): number {
  const { timeSec, totalDurationSec, fadeOutSec } = params;
  if (!Number.isFinite(fadeOutSec) || fadeOutSec <= 0 || totalDurationSec <= 0) return 1;
  const fadeStart = Math.max(0, totalDurationSec - fadeOutSec);
  if (timeSec <= fadeStart) return 1;
  if (timeSec >= totalDurationSec) return 0;
  return Number(Math.max(0, Math.min(1, (totalDurationSec - timeSec) / fadeOutSec)).toFixed(4));
}

export async function mixProjectAudioOffline(params: {
  targetDurationSec: number;
  voiceBuffer: AudioBuffer | null;
  voiceGain: number;
  sfxEnabled: boolean;
  sfxStyle: SfxStyle;
  sfxGain: number;
  sceneStartTimes: number[];
  fadeOutSec?: number;
}): Promise<AudioBuffer | null> {
  const hasVoice = Boolean(params.voiceBuffer);
  const hasSfx = params.sfxEnabled && params.sfxStyle !== 'off';
  if (!hasVoice && !hasSfx) return null;
  if (typeof window === 'undefined') return null;

  const OfflineCtor =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtor) {
    throw new Error('OfflineAudioContext is not supported in this browser.');
  }

  const durationSec = Math.max(0.5, params.targetDurationSec);
  const totalSamples = Math.max(1, Math.round(durationSec * EXPORT_AUDIO_SAMPLE_RATE));
  const offline = new OfflineCtor(
    EXPORT_AUDIO_CHANNELS,
    totalSamples,
    EXPORT_AUDIO_SAMPLE_RATE
  );

  // Soft limiter prevents digital clipping when voice + SFX overlap
  const limiter = offline.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;
  limiter.connect(offline.destination);

  if (params.voiceBuffer) {
    const src = offline.createBufferSource();
    src.buffer = params.voiceBuffer;
    const gainNode = offline.createGain();
    const baseGain = Math.max(0, Math.min(1.5, params.voiceGain));
    gainNode.gain.setValueAtTime(baseGain, 0);

    const fadeOut =
      typeof params.fadeOutSec === 'number' && params.fadeOutSec > 0.05
        ? Math.min(params.fadeOutSec, durationSec * 0.4)
        : 0;
    if (fadeOut > 0.05 && baseGain > 0) {
      const fadeStart = Math.max(0, durationSec - fadeOut);
      gainNode.gain.setValueAtTime(baseGain, fadeStart);
      gainNode.gain.linearRampToValueAtTime(0.0001, durationSec);
    }

    src.connect(gainNode);
    gainNode.connect(limiter);
    src.start(0);
    if (params.voiceBuffer.duration > durationSec) {
      try {
        src.stop(durationSec + 0.02);
      } catch {
        // Ignore stop bounds error
      }
    }
  }

  if (hasSfx) {
    const cues = buildSceneSfxCues({
      sceneStartTimes: params.sceneStartTimes,
      totalDuration: durationSec,
      style: params.sfxStyle,
    });
    const safeSfxGain = Math.max(0, Math.min(1.5, params.sfxGain));
    for (const cue of cues) {
      if (cue.timeSec >= durationSec - 0.02) continue;
      const buf = createSfxAudioBuffer(offline, cue.type, cue.seed);
      const src = offline.createBufferSource();
      src.buffer = buf;
      const gainNode = offline.createGain();
      gainNode.gain.value = Math.max(0, Math.min(1.5, cue.gain * safeSfxGain));
      src.connect(gainNode);
      gainNode.connect(limiter);
      src.start(Math.max(0, cue.timeSec));
    }
  }

  return offline.startRendering();
}

function normalizeDecoderConfigDescription(
  desc: AllowSharedBufferSource | undefined
): ArrayBuffer | undefined {
  if (!desc) return undefined;
  if (desc instanceof ArrayBuffer) {
    return desc.slice(0);
  }
  if (ArrayBuffer.isView(desc)) {
    const copy = new Uint8Array(desc.byteLength);
    copy.set(new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength));
    return copy.buffer;
  }
  return undefined;
}

export async function encodeAudioForMp4(
  audioBuffer: AudioBuffer
): Promise<AudioMp4EncodeResult> {
  if (
    typeof AudioEncoder === 'undefined' ||
    typeof AudioData === 'undefined' ||
    typeof AudioEncoder.isConfigSupported !== 'function'
  ) {
    return {
      supported: false,
      reason: 'WebCodecs AudioEncoder is not supported in this browser.',
    };
  }

  const candidates: Array<{
    muxerCodec: 'aac' | 'opus';
    config: AudioEncoderConfig;
  }> = [
    {
      muxerCodec: 'aac',
      config: {
        codec: 'mp4a.40.2',
        sampleRate: audioBuffer.sampleRate,
        numberOfChannels: EXPORT_AUDIO_CHANNELS,
        bitrate: 128_000,
      },
    },
    {
      muxerCodec: 'opus',
      config: {
        codec: 'opus',
        sampleRate: audioBuffer.sampleRate,
        numberOfChannels: EXPORT_AUDIO_CHANNELS,
        bitrate: 96_000,
      },
    },
  ];

  let chosen: { muxerCodec: 'aac' | 'opus'; config: AudioEncoderConfig } | null = null;
  for (const candidate of candidates) {
    try {
      const check = await AudioEncoder.isConfigSupported(candidate.config);
      if (check.supported) {
        chosen = {
          muxerCodec: candidate.muxerCodec,
          config: check.config ?? candidate.config,
        };
        break;
      }
    } catch {
      // Try next audio codec
    }
  }

  if (!chosen) {
    return {
      supported: false,
      reason: 'AAC or Opus audio encoding is not supported on this device.',
    };
  }

  const sampleRate = chosen.config.sampleRate || audioBuffer.sampleRate;
  const numberOfChannels = EXPORT_AUDIO_CHANNELS;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 =
    audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : audioBuffer.getChannelData(0);

  const chunks: EncodedAudioChunkPacket[] = [];
  let encoderErr: Error | null = null;
  let encoder: AudioEncoder | null = null;

  try {
    encoder = new AudioEncoder({
      output: (chunk, meta) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        const decoderConfig = meta?.decoderConfig
          ? {
              codec: meta.decoderConfig.codec || chosen!.config.codec,
              sampleRate: meta.decoderConfig.sampleRate || sampleRate,
              numberOfChannels: meta.decoderConfig.numberOfChannels || numberOfChannels,
              description: normalizeDecoderConfigDescription(meta.decoderConfig.description),
            }
          : undefined;
        chunks.push({
          data: bytes,
          type: chunk.type,
          timestamp: chunk.timestamp,
          duration: chunk.duration ?? Math.round((1024 * 1_000_000) / sampleRate),
          ...(decoderConfig ? { decoderConfig } : {}),
        });
      },
      error: (err) => {
        encoderErr = err instanceof Error ? err : new Error(String(err));
      },
    });

    encoder.configure(chosen.config);
    if (encoderErr) throw encoderErr;

    const frameChunkSize = 1024;
    const totalSamples = audioBuffer.length;
    for (let offset = 0; offset < totalSamples; offset += frameChunkSize) {
      if (encoderErr) throw encoderErr;
      const count = Math.min(frameChunkSize, totalSamples - offset);
      const planar = new Float32Array(count * numberOfChannels);
      planar.set(ch0.subarray(offset, offset + count), 0);
      planar.set(ch1.subarray(offset, offset + count), count);

      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: count,
        numberOfChannels,
        timestamp: Math.round((offset * 1_000_000) / sampleRate),
        data: planar,
      });

      try {
        encoder.encode(audioData);
      } finally {
        try {
          audioData.close();
        } catch {
          // Ignore close error
        }
      }
    }

    await encoder.flush();
    if (encoderErr) throw encoderErr;

    if (chunks.length === 0) {
      return {
        supported: false,
        reason: 'Audio encoder produced no output data.',
      };
    }

    return {
      supported: true,
      audio: {
        codec: chosen.muxerCodec,
        sampleRate,
        numberOfChannels,
        durationSec: audioBuffer.duration,
        chunks,
      },
    };
  } catch (err) {
    return {
      supported: false,
      reason:
        err instanceof Error
          ? err.message
          : 'Audio encoding failed.',
    };
  } finally {
    if (encoder) {
      try {
        encoder.close();
      } catch {
        // Ignore close error
      }
    }
  }
}

export function createAudioFallbackWav(audioBuffer: AudioBuffer): Blob {
  return audioBufferToWavBlob(audioBuffer);
}
