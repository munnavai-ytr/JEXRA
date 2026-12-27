import type { ExportPlan } from '../plan';

export interface SelectedVideoConfig {
  codec: string;
  hardwareAcceleration: HardwareAcceleration;
  config: VideoEncoderConfig;
}

export interface SelectedAudioConfig {
  muxerCodec: 'aac' | 'opus';
  codec: string;
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
  config: AudioEncoderConfig;
}

/**
 * Extracts a short, privacy-safe browser/platform family label (e.g. "Chrome 131 Android")
 * for export diagnostics without exposing the full User-Agent string.
 */
export function getUserAgentFamily(ua?: string): string {
  const raw = ua ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (!raw) return 'unknown';

  const isAndroid = /Android/i.test(raw);
  const isIOS = /iPhone|iPad|iPod/i.test(raw);
  const os = isAndroid ? 'Android' : isIOS ? 'iOS' : /Windows/i.test(raw) ? 'Windows' : /Mac OS/i.test(raw) ? 'macOS' : 'Linux';

  const edgeMatch = /EdgA?\/(\d+)/i.exec(raw);
  if (edgeMatch) return `Edge ${edgeMatch[1]} ${os}`;

  const chromeMatch = /(?:Chrome|CriOS)\/(\d+)/i.exec(raw);
  if (chromeMatch) return `Chrome ${chromeMatch[1]} ${os}`;

  const firefoxMatch = /(?:Firefox|FxiOS)\/(\d+)/i.exec(raw);
  if (firefoxMatch) return `Firefox ${firefoxMatch[1]} ${os}`;

  const safariMatch = /Version\/(\d+).*Safari/i.exec(raw);
  if (safariMatch) return `Safari ${safariMatch[1]} ${os}`;

  return `Browser ${os}`;
}

export function hasWebCodecsVideo(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.VideoEncoder === 'function' &&
    typeof window.VideoFrame === 'function'
  );
}

export function hasWebCodecsAudio(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.AudioEncoder === 'function' &&
    typeof window.AudioData === 'function'
  );
}

/**
 * Probes supported H.264 VideoEncoder configs for the given export plan,
 * preferring hardware acceleration first, then no-preference.
 */
export async function pickVideoEncoderConfig(
  plan: ExportPlan
): Promise<SelectedVideoConfig | null> {
  if (!hasWebCodecsVideo()) return null;

  const accelModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference'];

  for (const hardwareAcceleration of accelModes) {
    for (const codec of plan.codecCandidates) {
      const candidate: VideoEncoderConfig = {
        codec,
        width: plan.width,
        height: plan.height,
        bitrate: plan.bitrate,
        framerate: plan.fps,
        latencyMode: 'quality',
        hardwareAcceleration,
        avc: { format: 'avc' },
      };

      try {
        const res = await VideoEncoder.isConfigSupported(candidate);
        if (res.supported) {
          return { codec, hardwareAcceleration, config: res.config ?? candidate };
        }
      } catch {
        // Try next codec candidate
      }
    }
  }

  return null;
}

/**
 * Quick capability probe across 1080p, 720p, and 540p H.264 configs.
 */
export async function isWebCodecsExportSupported(): Promise<boolean> {
  if (!hasWebCodecsVideo()) return false;
  const testConfigs: Array<{ width: number; height: number; bitrate: number; codec: string }> = [
    { width: 720, height: 1280, bitrate: 4_500_000, codec: 'avc1.640028' },
    { width: 720, height: 1280, bitrate: 4_500_000, codec: 'avc1.4d0028' },
    { width: 540, height: 960, bitrate: 3_000_000, codec: 'avc1.42E01F' },
  ];
  for (const tc of testConfigs) {
    try {
      const res = await VideoEncoder.isConfigSupported({
        codec: tc.codec,
        width: tc.width,
        height: tc.height,
        bitrate: tc.bitrate,
        framerate: 30,
        latencyMode: 'quality',
        hardwareAcceleration: 'no-preference',
        avc: { format: 'avc' },
      });
      if (res.supported) return true;
    } catch {
      // continue
    }
  }
  return false;
}

/**
 * Probes AAC-LC (`mp4a.40.2`) at 48 kHz then 44.1 kHz, falling back to Opus if needed.
 */
export async function pickAudioEncoderConfig(
  numberOfChannels: number
): Promise<SelectedAudioConfig | null> {
  if (!hasWebCodecsAudio()) return null;

  const ch = Math.max(1, Math.min(2, Math.trunc(numberOfChannels)));
  const bitrate = ch === 1 ? 96_000 : 128_000;

  // Prefer AAC-LC for broadest phone/gallery playback compatibility
  for (const sampleRate of [48_000, 44_100]) {
    const candidate: AudioEncoderConfig = {
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: ch,
      bitrate,
    };
    try {
      const res = await AudioEncoder.isConfigSupported(candidate);
      if (res.supported) {
        return {
          muxerCodec: 'aac',
          codec: 'mp4a.40.2',
          sampleRate,
          numberOfChannels: ch,
          bitrate,
          config: res.config ?? candidate,
        };
      }
    } catch {
      // try next sample rate
    }
  }

  // Fallback to Opus (supported by mp4-muxer)
  const opusCandidate: AudioEncoderConfig = {
    codec: 'opus',
    sampleRate: 48_000,
    numberOfChannels: ch,
    bitrate,
  };
  try {
    const res = await AudioEncoder.isConfigSupported(opusCandidate);
    if (res.supported) {
      return {
        muxerCodec: 'opus',
        codec: 'opus',
        sampleRate: 48_000,
        numberOfChannels: ch,
        bitrate,
        config: res.config ?? opusCandidate,
      };
    }
  } catch {
    // unsupported
  }

  return null;
}
