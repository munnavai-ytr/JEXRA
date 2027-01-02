import { SPEC_BOUNDS } from '../spec/types';

export const MIN_CLIP_SPEED = SPEC_BOUNDS.speedMin;
export const MAX_CLIP_SPEED = SPEC_BOUNDS.speedMax;
export const DEFAULT_CLIP_SPEED = 1;
export const MAX_EDITED_VIDEO_SEC = SPEC_BOUNDS.editedTotalDurMax;
export const SPEED_TOO_LONG_MESSAGE = 'This speed makes the video too long.';
export const SPEED_QUICK_CHIPS = [0.5, 1, 1.5, 2] as const;
export const SPEED_SNAP_TOLERANCE = 0.04;

const SPEED_EPSILON = 1e-4;

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

/**
 * Clamps an arbitrary clip speed to `[0.25, 4]`, defaulting invalid values to `1`.
 * Shared by video clips and any audio clip (voice now, sound effects later).
 */
export function normalizeClipSpeed(speed?: number): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed <= 0) {
    return DEFAULT_CLIP_SPEED;
  }
  const clamped = Math.max(MIN_CLIP_SPEED, Math.min(MAX_CLIP_SPEED, speed));
  const rounded = round4(clamped);
  return Math.abs(rounded - 1) < SPEED_EPSILON ? 1 : rounded;
}

export function isDefaultSpeed(speed?: number): boolean {
  return Math.abs(normalizeClipSpeed(speed) - 1) < SPEED_EPSILON;
}

/**
 * Formats a compact badge label such as `"0.5x"`, `"1.5x"`, `"2x"`, `"0.25x"`.
 */
export function formatSpeedBadge(speed?: number): string {
  const s = normalizeClipSpeed(speed);
  const fixed2 = s.toFixed(2);
  const trimmed = fixed2.replace(/\.?0+$/, '');
  return `${trimmed}x`;
}

/**
 * Converts a source span `[inSec, outSec]` to output timeline duration.
 * Formula: `(outSec - inSec) / speed`.
 */
export function getClipOutputDuration(
  inSec: number,
  outSec: number,
  speed?: number
): number {
  if (!Number.isFinite(inSec) || !Number.isFinite(outSec) || outSec <= inSec) {
    return 0;
  }
  return round4((outSec - inSec) / normalizeClipSpeed(speed));
}

/**
 * Converts an output timeline duration back into source-file duration.
 * Formula: `outputDurSec * speed`.
 */
export function getClipSourceDuration(outputDurSec: number, speed?: number): number {
  if (!Number.isFinite(outputDurSec) || outputDurSec <= 0) return 0;
  return round4(outputDurSec * normalizeClipSpeed(speed));
}

/**
 * Single shared mapping: output timeline time -> source clip time.
 * Formula: `clipInSrc + (outputTimeSec - clipStartOut) * speed`.
 */
export function outputToSourceTime(
  clipStartOut: number,
  clipInSrc: number,
  speed: number | undefined,
  outputTimeSec: number
): number {
  const safeStart = Number.isFinite(clipStartOut) ? clipStartOut : 0;
  const safeIn = Number.isFinite(clipInSrc) ? clipInSrc : 0;
  const safeOutT = Number.isFinite(outputTimeSec) ? outputTimeSec : safeStart;
  return safeIn + (safeOutT - safeStart) * normalizeClipSpeed(speed);
}

/**
 * Single shared mapping: source clip time -> output timeline time.
 * Formula: `clipStartOut + (sourceTimeSec - clipInSrc) / speed`.
 */
export function sourceToOutputTime(
  clipStartOut: number,
  clipInSrc: number,
  speed: number | undefined,
  sourceTimeSec: number
): number {
  const safeStart = Number.isFinite(clipStartOut) ? clipStartOut : 0;
  const safeIn = Number.isFinite(clipInSrc) ? clipInSrc : 0;
  const safeSrcT = Number.isFinite(sourceTimeSec) ? sourceTimeSec : safeIn;
  return safeStart + (safeSrcT - safeIn) / normalizeClipSpeed(speed);
}

/**
 * Maps an output timeline time into clamped local output and source positions inside a clip.
 */
export function mapOutputTimeInClip(
  clipStartOut: number,
  clipInSrc: number,
  clipOutSrc: number,
  speed: number | undefined,
  outputTimeSec: number
): {
  outputDurSec: number;
  outputLocalSec: number;
  sourceTimeSec: number;
} {
  const safeSpeed = normalizeClipSpeed(speed);
  const outputDurSec = getClipOutputDuration(clipInSrc, clipOutSrc, safeSpeed);
  const rawLocal = (Number.isFinite(outputTimeSec) ? outputTimeSec : clipStartOut) - clipStartOut;
  const outputLocalSec = Math.max(0, Math.min(outputDurSec, rawLocal));
  const rawSrc = outputToSourceTime(clipStartOut, clipInSrc, safeSpeed, clipStartOut + outputLocalSec);
  const sourceTimeSec = Math.max(clipInSrc, Math.min(clipOutSrc, rawSrc));
  return { outputDurSec, outputLocalSec, sourceTimeSec };
}

/**
 * Logarithmic slider mapping `[0.25, 4]` <-> `[0, 1]` so `1x` sits cleanly at `0.5`.
 */
const LOG_MIN = Math.log2(MIN_CLIP_SPEED); // -2
const LOG_MAX = Math.log2(MAX_CLIP_SPEED); // +2
const LOG_SPAN = LOG_MAX - LOG_MIN; // 4

export function speedToSlider(speed: number): number {
  const s = normalizeClipSpeed(speed);
  const pos = (Math.log2(s) - LOG_MIN) / LOG_SPAN;
  return Math.max(0, Math.min(1, pos));
}

export function sliderToSpeed(
  sliderPos: number,
  snapTolerance: number = SPEED_SNAP_TOLERANCE
): number {
  if (!Number.isFinite(sliderPos)) return DEFAULT_CLIP_SPEED;
  const clampedPos = Math.max(0, Math.min(1, sliderPos));
  if (Math.abs(clampedPos - 0.5) <= snapTolerance) {
    return 1;
  }
  const rawSpeed = Math.pow(2, LOG_MIN + clampedPos * LOG_SPAN);
  // Round to 2 decimals for clean UI readouts
  return normalizeClipSpeed(Math.round(rawSpeed * 100) / 100);
}
