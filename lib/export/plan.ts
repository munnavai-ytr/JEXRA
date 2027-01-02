export type ExportTier = 'low' | 'medium' | 'high';
export type ExportFps = 24 | 30;

export interface ExportTierConfig {
  tier: ExportTier;
  label: string;
  width: number;
  height: number;
  bitrate: number;
  codecCandidates: readonly string[];
}

/**
 * Resolution, bitrate, and H.264 codec preference table matching Preview tiers.
 * Levels >= 4.0 cover 1080x1920 cleanly (prefer 5.0 High/Main where supported).
 */
export const EXPORT_TIERS: Record<ExportTier, ExportTierConfig> = {
  high: {
    tier: 'high',
    label: 'Best (1080p)',
    width: 1080,
    height: 1920,
    bitrate: 8_000_000,
    codecCandidates: [
      'avc1.640032', // High 5.0 (best for 1080x1920)
      'avc1.4d0032', // Main 5.0
      'avc1.640028', // High 4.0
      'avc1.4d0028', // Main 4.0
      'avc1.42E01F', // Baseline 3.1
    ],
  },
  medium: {
    tier: 'medium',
    label: 'Fast (720p)',
    width: 720,
    height: 1280,
    bitrate: 4_500_000,
    codecCandidates: [
      'avc1.640028', // High 4.0
      'avc1.4d0028', // Main 4.0
      'avc1.42E01F', // Baseline 3.1
    ],
  },
  low: {
    tier: 'low',
    label: 'Lite (540p)',
    width: 540,
    height: 960,
    bitrate: 3_000_000,
    codecCandidates: [
      'avc1.640028', // High 4.0
      'avc1.4d0028', // Main 4.0
      'avc1.42E01F', // Baseline 3.1
    ],
  },
};

export const EXPORT_MAX_DURATION_SEC = 180;
export const EXPORT_MIN_DURATION_SEC = 0.5;
export const EXPORT_QUEUE_HIGH_WATER = 8;

/**
 * Clamps arbitrary FPS values to supported MP4 export frame rates.
 * Rule: fps < 27 snaps to 24; fps >= 27 snaps to 30.
 */
export function clampExportFps(rawFps: number): ExportFps {
  if (!Number.isFinite(rawFps)) return 30;
  return rawFps < 27 ? 24 : 30;
}

/**
 * Returns the next lower resolution tier for automatic encoder fallback,
 * or null if already at the lowest tier (540p).
 */
export function fallbackExportTier(tier: ExportTier): ExportTier | null {
  if (tier === 'high') return 'medium';
  if (tier === 'medium') return 'low';
  return null;
}

export interface ExportPlanInput {
  durationSec: number;
  fps: number;
  quality: ExportTier;
}

export interface ExportPlan {
  durationSec: number;
  fps: ExportFps;
  quality: ExportTier;
  width: number;
  height: number;
  bitrate: number;
  frames: number;
  frameDurationUs: number;
  keyframeEvery: number;
  codecCandidates: readonly string[];
  /** Returns the deterministic sample time in seconds for frame index `i`. */
  frameTimes(i: number): number;
  /** Returns the integer presentation timestamp in microseconds for frame index `i`. */
  timestampUs(i: number): number;
}

/**
 * Pure, deterministic MP4 export schedule (no DOM, no Date, no randomness).
 */
export function planExport(input: ExportPlanInput): ExportPlan {
  const safeDur = Number.isFinite(input.durationSec)
    ? Math.min(EXPORT_MAX_DURATION_SEC, Math.max(EXPORT_MIN_DURATION_SEC, input.durationSec))
    : EXPORT_MIN_DURATION_SEC;
  const fps = clampExportFps(input.fps);
  const tierCfg = EXPORT_TIERS[input.quality] ?? EXPORT_TIERS.medium;
  const frames = Math.max(1, Math.ceil(safeDur * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);
  const keyframeEvery = fps * 2;
  const lastSampleT = Math.max(0, safeDur - 1 / fps / 2);

  return {
    durationSec: safeDur,
    fps,
    quality: tierCfg.tier,
    width: tierCfg.width,
    height: tierCfg.height,
    bitrate: tierCfg.bitrate,
    frames,
    frameDurationUs,
    keyframeEvery,
    codecCandidates: tierCfg.codecCandidates,
    frameTimes(i: number): number {
      const clampedIdx = Math.max(0, Math.min(frames - 1, Math.trunc(i)));
      const t = clampedIdx / fps;
      return Math.min(t, lastSampleT);
    },
    timestampUs(i: number): number {
      const clampedIdx = Math.max(0, Math.trunc(i));
      return Math.round((clampedIdx * 1_000_000) / fps);
    },
  };
}
