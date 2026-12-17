export type ExportResolutionId = '540p' | '720p' | '1080p';

export interface ExportResolutionPreset {
  id: ExportResolutionId;
  label: string;
  scale: number;
  width: number;
  height: number;
  bitrate: number;
}

export const EXPORT_RESOLUTIONS: Record<ExportResolutionId, ExportResolutionPreset> = {
  '540p': {
    id: '540p',
    label: '540×960',
    scale: 0.5,
    width: 540,
    height: 960,
    bitrate: 3_500_000,
  },
  '720p': {
    id: '720p',
    label: '720×1280',
    scale: 720 / 1080,
    width: 720,
    height: 1280,
    bitrate: 6_000_000,
  },
  '1080p': {
    id: '1080p',
    label: '1080×1920',
    scale: 1,
    width: 1080,
    height: 1920,
    bitrate: 10_000_000,
  },
};

export const H264_CODEC_CANDIDATES = [
  'avc1.42E01F',
  'avc1.4D4028',
  'avc1.640028',
  'avc1.64002A',
] as const;

export function ensureEvenSize(width: number, height: number): { width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return {
    width: even(width),
    height: even(height),
  };
}

export function bitrateForResolution(height: number, customBitrate?: number): number {
  if (typeof customBitrate === 'number' && Number.isFinite(customBitrate) && customBitrate > 0) {
    return Math.round(customBitrate);
  }
  if (height <= 960) return 3_500_000;
  if (height <= 1280) return 6_000_000;
  return 10_000_000;
}

export function estimateFileSizeMb(frames: number, fps: number, bitrate: number): number {
  const durationSec = Math.max(0, frames) / Math.max(1, fps);
  return (bitrate * durationSec) / 8 / (1024 * 1024);
}

export interface EtaTracker {
  push: (ms: number, remainingFrames: number) => { avgFrameMs: number; etaSec: number };
}

export function createEtaTracker(windowSize = 10): EtaTracker {
  const samples: number[] = [];

  return {
    push(ms: number, remainingFrames: number) {
      if (Number.isFinite(ms) && ms >= 0) {
        samples.push(ms);
        if (samples.length > windowSize) samples.shift();
      }
      const avgFrameMs =
        samples.length > 0
          ? samples.reduce((acc, v) => acc + v, 0) / samples.length
          : 0;
      const etaSec = (avgFrameMs * Math.max(0, remainingFrames)) / 1000;
      return { avgFrameMs, etaSec };
    },
  };
}
