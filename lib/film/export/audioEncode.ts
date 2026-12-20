// WebCodecs AudioEncoder wrapper: tries AAC-LC (mp4a.40.2) first, then Opus; returns null if unsupported.
import { serializeChunkBytes, type SerializedEncodedChunk } from '../../shortkit/engine/export/idb';
import {
  FILM_AUDIO_CHUNK_FRAMES,
  chunkPlanarAudio,
  type PreparedFilmAudio,
} from './audio';
import { FilmExportError, type FilmAudioCodec } from './types';

export interface EncodedFilmAudio {
  codec: FilmAudioCodec;
  webCodecsCodec: string;
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
  chunks: SerializedEncodedChunk[];
  decoderDescription: ArrayBuffer | null;
}

const AUDIO_BITRATE_BPS = 96_000;

interface AudioCandidate {
  muxCodec: FilmAudioCodec;
  webCodecsCodec: string;
}

const AUDIO_CANDIDATES: readonly AudioCandidate[] = [
  { muxCodec: 'aac', webCodecsCodec: 'mp4a.40.2' },
  { muxCodec: 'opus', webCodecsCodec: 'opus' },
];

export function isWebCodecsAudioSupported(): boolean {
  return (
    typeof AudioEncoder !== 'undefined' &&
    typeof AudioData !== 'undefined' &&
    typeof EncodedAudioChunk !== 'undefined'
  );
}

/** Probes AudioEncoder support in preference order: AAC-LC -> Opus. Returns null if neither works. */
export async function selectSupportedAudioConfig(
  sampleRate: number,
  numberOfChannels: number
): Promise<AudioCandidate | null> {
  if (!isWebCodecsAudioSupported()) return null;

  for (const cand of AUDIO_CANDIDATES) {
    try {
      const res = await AudioEncoder.isConfigSupported({
        codec: cand.webCodecsCodec,
        sampleRate,
        numberOfChannels,
        bitrate: AUDIO_BITRATE_BPS,
      });
      if (res.supported) return cand;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new FilmExportError('cancelled', 'Export cancelled.', true);
  }
}

/**
 * Encodes planar PCM into AAC-LC (preferred) or Opus chunks suitable for `mp4-muxer`.
 * Returns `null` when this browser lacks both AAC and Opus WebCodecs encoders so the
 * orchestrator can fall back cleanly to video-only MP4 export.
 */
export async function encodeFilmAudio(
  audio: PreparedFilmAudio,
  opts?: { signal?: AbortSignal; onProgress?: (fraction: number) => void }
): Promise<EncodedFilmAudio | null> {
  throwIfAborted(opts?.signal);
  const candidate = await selectSupportedAudioConfig(audio.sampleRate, audio.numberOfChannels);
  if (!candidate) return null;

  const chunks: SerializedEncodedChunk[] = [];
  let decoderDescription: ArrayBuffer | null = null;
  let encoderError: Error | null = null;

  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const buf = new ArrayBuffer(chunk.byteLength);
      chunk.copyTo(buf);
      chunks.push({
        type: chunk.type,
        timestamp: chunk.timestamp,
        duration: chunk.duration ?? Math.round((FILM_AUDIO_CHUNK_FRAMES * 1_000_000) / audio.sampleRate),
        data: buf,
      });
      if (!decoderDescription && meta?.decoderConfig?.description) {
        decoderDescription = serializeChunkBytes(meta.decoderConfig.description);
      }
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    encoder.configure({
      codec: candidate.webCodecsCodec,
      sampleRate: audio.sampleRate,
      numberOfChannels: audio.numberOfChannels,
      bitrate: AUDIO_BITRATE_BPS,
    });

    const pcmChunks = chunkPlanarAudio(audio.channels, audio.sampleRate, FILM_AUDIO_CHUNK_FRAMES);
    for (let i = 0; i < pcmChunks.length; i += 1) {
      throwIfAborted(opts?.signal);
      if (encoderError) throw encoderError;

      const pc = pcmChunks[i];
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate: audio.sampleRate,
        numberOfFrames: pc.frameCount,
        numberOfChannels: audio.numberOfChannels,
        timestamp: pc.timestampUs,
        data: pc.planar as Float32Array<ArrayBuffer>,
      });

      try {
        encoder.encode(audioData);
      } finally {
        audioData.close();
      }

      if (i % 16 === 0) {
        while (encoder.encodeQueueSize > 8) {
          throwIfAborted(opts?.signal);
          if (encoderError) throw encoderError;
          await new Promise<void>((r) => window.setTimeout(r, 4));
        }
        opts?.onProgress?.((i + 1) / Math.max(1, pcmChunks.length));
      }
    }

    throwIfAborted(opts?.signal);
    if (encoderError) throw encoderError;
    await encoder.flush();
    if (encoderError) throw encoderError;
    opts?.onProgress?.(1);

    return {
      codec: candidate.muxCodec,
      webCodecsCodec: candidate.webCodecsCodec,
      sampleRate: audio.sampleRate,
      numberOfChannels: audio.numberOfChannels,
      bitrate: AUDIO_BITRATE_BPS,
      chunks,
      decoderDescription,
    };
  } catch (err) {
    if (err instanceof FilmExportError) throw err;
    throw new FilmExportError(
      'audio',
      'Audio encoding failed in this browser. You can retry without voice and download your audio separately.',
      true
    );
  } finally {
    if (encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // ignore close failures
      }
    }
  }
}
