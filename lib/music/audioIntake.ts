import { saveMusicBlob, loadMusicBlob, deleteMusicBlob } from '../audio/audioStore';
import { encodeFloat32ChannelsToWavBytes } from '../audio/wav';

export const MAX_MUSIC_FILE_BYTES = 40 * 1024 * 1024; // 40 MB
export const MAX_MUSIC_DURATION_SEC = 8 * 60; // 8 minutes (480 s)
export const ANALYSIS_SAMPLE_RATE = 22050;
export const LYRIC_SYNC_WAV_SAMPLE_RATE = 16000;
export const MAX_INLINE_AUDIO_BASE64_BYTES = 18 * 1024 * 1024; // 18 MB
const HASH_SLICE_BYTES = 64 * 1024; // 64 KB

const ALLOWED_AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'aac',
  'wav',
  'ogg',
  'flac',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/aacp',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/ogg',
  'application/ogg',
  'audio/flac',
  'audio/x-flac',
]);

export function validateMusicFileCandidate(file: {
  name: string;
  size: number;
  type?: string;
}): { ok: true } | { ok: false; error: string } {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  const hasSupportedExt = ALLOWED_AUDIO_EXTENSIONS.has(ext);
  const hasSupportedMime =
    ALLOWED_AUDIO_MIMES.has(mime) || (mime.startsWith('audio/') && hasSupportedExt);

  if (!hasSupportedExt && !hasSupportedMime) {
    return {
      ok: false,
      error: 'Please choose an audio file (MP3, M4A, AAC, WAV, OGG, or FLAC).',
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      ok: false,
      error: 'This audio file appears to be empty.',
    };
  }
  if (file.size > MAX_MUSIC_FILE_BYTES) {
    return {
      ok: false,
      error: 'Music file must be 40 MB or smaller.',
    };
  }
  return { ok: true };
}

function fnv1aUpdate(hash: number, bytes: Uint8Array): number {
  let h = hash >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function hashBytesAndMeta(
  sizeBytes: number,
  durationSec: number,
  headBytes: Uint8Array,
  tailBytes: Uint8Array
): string {
  const meta = `${Math.round(sizeBytes)}:${Math.round(durationSec * 100)}:${headBytes.byteLength}:${tailBytes.byteLength}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < meta.length; i++) {
    const c = meta.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  h1 = fnv1aUpdate(h1, headBytes);
  h2 = fnv1aUpdate(h2, tailBytes);
  return `m_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}_${Math.round(sizeBytes)}`;
}

/**
 * Cheap content hash from size + duration + first and last 64 KB of the original Blob.
 */
export async function computeCheapAudioContentHash(
  blob: Blob,
  durationSec: number
): Promise<string> {
  const size = blob.size;
  const headLen = Math.min(size, HASH_SLICE_BYTES);
  const tailStart = Math.max(0, size - HASH_SLICE_BYTES);
  const [headBuf, tailBuf] = await Promise.all([
    blob.slice(0, headLen).arrayBuffer(),
    blob.slice(tailStart, size).arrayBuffer(),
  ]);
  return hashBytesAndMeta(
    size,
    durationSec,
    new Uint8Array(headBuf),
    new Uint8Array(tailBuf)
  );
}

/**
 * Mixes multi-channel PCM to mono and linearly resamples to `targetSampleRate`.
 */
export function mixAndResampleToMono(
  channels: Float32Array[],
  sourceSampleRate: number,
  targetSampleRate: number
): Float32Array {
  const chCount = channels.length;
  const srcLen = channels[0]?.length ?? 0;
  if (chCount === 0 || srcLen === 0 || sourceSampleRate <= 0 || targetSampleRate <= 0) {
    return new Float32Array(0);
  }

  if (Math.abs(sourceSampleRate - targetSampleRate) < 1) {
    const out = new Float32Array(srcLen);
    if (chCount === 1) {
      out.set(channels[0]);
      return out;
    }
    const inv = 1 / chCount;
    for (let i = 0; i < srcLen; i++) {
      let sum = 0;
      for (let c = 0; c < chCount; c++) {
        sum += channels[c][i] ?? 0;
      }
      out[i] = sum * inv;
    }
    return out;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const outLen = Math.max(1, Math.floor(srcLen / ratio));
  const out = new Float32Array(outLen);
  const invCh = 1 / chCount;

  if (chCount === 1) {
    const src = channels[0];
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = src[idx] ?? 0;
      const b = idx + 1 < srcLen ? src[idx + 1] : a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const nextIdx = idx + 1 < srcLen ? idx + 1 : idx;
    let sumA = 0;
    let sumB = 0;
    for (let c = 0; c < chCount; c++) {
      const ch = channels[c];
      sumA += ch[idx] ?? 0;
      sumB += ch[nextIdx] ?? 0;
    }
    const a = sumA * invCh;
    const b = sumB * invCh;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

export function extractMiniWaveformPeaks(
  monoSamples: Float32Array,
  barCount = 64
): number[] {
  const count = Math.max(8, Math.min(256, Math.round(barCount)));
  if (monoSamples.length === 0) return new Array(count).fill(0.15);

  const peaks: number[] = [];
  const step = monoSamples.length / count;
  let globalMax = 0.0001;

  for (let b = 0; b < count; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(monoSamples.length, Math.max(start + 1, Math.floor((b + 1) * step)));
    const stride = Math.max(1, Math.floor((end - start) / 128));
    let sumSq = 0;
    let n = 0;
    for (let i = start; i < end; i += stride) {
      const v = monoSamples[i];
      sumSq += v * v;
      n++;
    }
    const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
    if (rms > globalMax) globalMax = rms;
    peaks.push(rms);
  }

  return peaks.map((p) => Number(Math.max(0.08, Math.min(1, p / globalMax)).toFixed(3)));
}

export async function decodeAudioBlobWithWebAudio(
  blob: Blob
): Promise<{
  duration: number;
  mono22k: Float32Array;
  waveformPeaks: number[];
}> {
  if (typeof window === 'undefined') {
    throw new Error('Audio decoding requires a browser environment.');
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('WebAudio is not supported in this browser.');
  }

  const ctx = new AudioCtx();
  let arrayBuf: ArrayBuffer | null = await blob.arrayBuffer();
  let decoded: AudioBuffer | null = null;
  try {
    decoded = await ctx.decodeAudioData(arrayBuf);
    arrayBuf = null; // release raw encoded buffer promptly

    const duration = Number.isFinite(decoded.duration) && decoded.duration > 0
      ? decoded.duration
      : decoded.length / Math.max(1, decoded.sampleRate);

    if (duration <= 0.5) {
      throw new Error('This audio track is too short.');
    }
    if (duration > MAX_MUSIC_DURATION_SEC) {
      throw new Error('Music must be 8 minutes or shorter.');
    }

    const channels: Float32Array[] = [];
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      channels.push(decoded.getChannelData(ch));
    }

    const mono22k = mixAndResampleToMono(
      channels,
      decoded.sampleRate,
      ANALYSIS_SAMPLE_RATE
    );
    const waveformPeaks = extractMiniWaveformPeaks(mono22k, 72);

    // Release large channel refs cleanly
    channels.length = 0;
    decoded = null;

    return {
      duration: Number(duration.toFixed(3)),
      mono22k,
      waveformPeaks,
    };
  } catch (err) {
    if (err instanceof Error && (
      err.message.includes('8 minutes') ||
      err.message.includes('too short')
    )) {
      throw err;
    }
    throw new Error(
      'Could not decode this audio file. Try MP3, M4A, WAV, OGG, or FLAC.'
    );
  } finally {
    arrayBuf = null;
    decoded = null;
    await ctx.close().catch(() => undefined);
  }
}

export interface IngestMusicResult {
  blobId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  duration: number;
  contentHash: string;
  waveformPeaks: number[];
  mono22k: Float32Array;
}

export function createMusicBlobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `music_${crypto.randomUUID()}`;
  }
  return `music_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Validates, decodes with WebAudio, computes cheap hash + 22.05kHz mono copy,
 * and stores the original Blob in IndexedDB.
 */
export async function ingestUploadedMusicFile(file: File): Promise<IngestMusicResult> {
  const valid = validateMusicFileCandidate(file);
  if (!valid.ok) {
    throw new Error(valid.error);
  }

  const decoded = await decodeAudioBlobWithWebAudio(file);
  const contentHash = await computeCheapAudioContentHash(file, decoded.duration);
  const blobId = createMusicBlobId();
  const mimeType = file.type || 'audio/mpeg';

  const saved = await saveMusicBlob({
    blobId,
    blob: file,
    fileName: file.name || 'music.mp3',
    mimeType,
    sizeBytes: file.size,
    duration: decoded.duration,
    contentHash,
    updatedAt: new Date().toISOString(),
  });

  if (!saved) {
    throw new Error('Could not store audio file on this device.');
  }

  return {
    blobId,
    fileName: file.name || 'music.mp3',
    mimeType,
    sizeBytes: file.size,
    duration: decoded.duration,
    contentHash,
    waveformPeaks: decoded.waveformPeaks,
    mono22k: decoded.mono22k,
  };
}

export async function decodeStoredMusicBlobToMono22k(
  blobId: string
): Promise<{
  blob: Blob;
  duration: number;
  mono22k: Float32Array;
  waveformPeaks: number[];
  contentHash: string;
}> {
  const rec = await loadMusicBlob(blobId);
  if (!rec || !rec.blob) {
    throw new Error('Music file is missing on this device. Please upload it again.');
  }
  const decoded = await decodeAudioBlobWithWebAudio(rec.blob);
  const contentHash =
    rec.contentHash || (await computeCheapAudioContentHash(rec.blob, decoded.duration));
  return {
    blob: rec.blob,
    duration: decoded.duration,
    mono22k: decoded.mono22k,
    waveformPeaks: decoded.waveformPeaks,
    contentHash,
  };
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + CHUNK));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Resamples mono Float32 PCM (at `sourceSampleRate`) down to mono 16 kHz 16-bit WAV base64.
 * Returns `{ tooLarge: true }` if base64 length reaches or exceeds 18 MB.
 */
export function buildMono16kWavBase64ForSync(
  monoSamples: Float32Array,
  sourceSampleRate: number = ANALYSIS_SAMPLE_RATE
):
  | { ok: true; base64: string; mimeType: 'audio/wav'; approxBytes: number }
  | { ok: false; tooLarge: true; estimatedBase64Bytes: number } {
  const mono16k = mixAndResampleToMono(
    [monoSamples],
    sourceSampleRate,
    LYRIC_SYNC_WAV_SAMPLE_RATE
  );
  // Pre-check estimated base64 length before allocating full base64 string:
  const wavByteLength = 44 + mono16k.length * 2;
  const estimatedBase64Bytes = Math.ceil(wavByteLength / 3) * 4;
  if (estimatedBase64Bytes >= MAX_INLINE_AUDIO_BASE64_BYTES) {
    return {
      ok: false,
      tooLarge: true,
      estimatedBase64Bytes,
    };
  }
  const wavBytes = encodeFloat32ChannelsToWavBytes([mono16k], LYRIC_SYNC_WAV_SAMPLE_RATE);
  const base64 = uint8ArrayToBase64(wavBytes);
  if (base64.length >= MAX_INLINE_AUDIO_BASE64_BYTES) {
    return {
      ok: false,
      tooLarge: true,
      estimatedBase64Bytes: base64.length,
    };
  }
  return {
    ok: true,
    base64,
    mimeType: 'audio/wav',
    approxBytes: base64.length,
  };
}

export { loadMusicBlob, deleteMusicBlob };
