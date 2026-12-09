export function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function parseSampleRateFromMimeType(
  mimeType?: string,
  defaultRate = 24000
): number {
  if (!mimeType) return defaultRate;
  const m = /rate=(\d{4,6})/i.exec(mimeType);
  if (!m) return defaultRate;
  const parsed = Number.parseInt(m[1], 10);
  if (!Number.isFinite(parsed) || parsed < 8000 || parsed > 192000) {
    return defaultRate;
  }
  return parsed;
}

export function parseChannelsFromMimeType(mimeType?: string, defaultChannels = 1): number {
  if (!mimeType) return defaultChannels;
  const m = /channels=(\d+)/i.exec(mimeType);
  if (!m) return defaultChannels;
  const parsed = Number.parseInt(m[1], 10);
  return parsed === 1 || parsed === 2 ? parsed : defaultChannels;
}

export function hasRiffWaveHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 44) return false;
  return (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

/**
 * Wraps raw little-endian PCM bytes in a standard 44-byte RIFF/WAVE header.
 */
export function wrapPcm16LeToWav(
  pcmBytes: Uint8Array,
  options?: {
    sampleRate?: number;
    numChannels?: number;
    bitsPerSample?: number;
  }
): Uint8Array {
  const sampleRate = Math.max(8000, Math.round(options?.sampleRate ?? 24000));
  const numChannels = Math.max(1, Math.min(2, Math.round(options?.numChannels ?? 1)));
  const bitsPerSample = options?.bitsPerSample ?? 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmBytes.byteLength;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const out = new Uint8Array(buffer);
  out.set(pcmBytes, 44);
  return out;
}

/**
 * Ensures Gemini TTS audio bytes are decodable by WebAudio `decodeAudioData`:
 * - If the bytes already carry a RIFF/WAVE header, returns them unchanged.
 * - If the bytes are raw 24 kHz mono 16-bit PCM (`audio/L16` / `audio/pcm` / headerless), prepends a 44-byte WAV header.
 */
export function ensureWavAudioBytes(
  bytes: Uint8Array,
  mimeType?: string
): { bytes: Uint8Array; mimeType: string; wasRawPcm: boolean } {
  if (hasRiffWaveHeader(bytes)) {
    return { bytes, mimeType: 'audio/wav', wasRawPcm: false };
  }
  const lowerMime = (mimeType || '').toLowerCase();
  const isDeclaredContainer =
    lowerMime.includes('mp3') ||
    lowerMime.includes('mpeg') ||
    lowerMime.includes('ogg') ||
    lowerMime.includes('webm') ||
    lowerMime.includes('mp4') ||
    lowerMime.includes('aac') ||
    lowerMime.includes('flac');
  if (isDeclaredContainer) {
    return {
      bytes,
      mimeType: mimeType || 'audio/mpeg',
      wasRawPcm: false,
    };
  }
  const sampleRate = parseSampleRateFromMimeType(mimeType, 24000);
  const numChannels = parseChannelsFromMimeType(mimeType, 1);
  return {
    bytes: wrapPcm16LeToWav(bytes, {
      sampleRate,
      numChannels,
      bitsPerSample: 16,
    }),
    mimeType: 'audio/wav',
    wasRawPcm: true,
  };
}

export function encodeFloat32ChannelsToWavBytes(
  channels: Float32Array[],
  sampleRate: number
): Uint8Array {
  const numChannels = Math.max(1, Math.min(2, channels.length));
  const length = channels[0]?.length ?? 0;
  const pcmBytes = new Uint8Array(length * numChannels * 2);
  const view = new DataView(pcmBytes.buffer);

  let offset = 0;
  for (let i = 0; i < length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = channels[ch]?.[i] ?? 0;
      const clamped = Math.max(-1, Math.min(1, sample));
      const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return wrapPcm16LeToWav(pcmBytes, {
    sampleRate,
    numChannels,
    bitsPerSample: 16,
  });
}

export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.max(1, Math.min(2, buffer.numberOfChannels));
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }
  const wavBytes = encodeFloat32ChannelsToWavBytes(channels, buffer.sampleRate);
  const copy = new Uint8Array(wavBytes.byteLength);
  copy.set(wavBytes);
  return new Blob([copy.buffer], { type: 'audio/wav' });
}
