import { clampFadeSec } from '@/lib/engine/voice';

export const VOICE_GAIN_MIN = 0;
export const VOICE_GAIN_MAX = 1.5;
export const VOICE_OFFSET_MIN = -1;
export const VOICE_OFFSET_MAX = 1;
export const VOICE_OFFSET_STEP = 0.05;

export function clampVoiceGain(g: number): number {
  if (!Number.isFinite(g)) return 1;
  const clamped = Math.max(VOICE_GAIN_MIN, Math.min(VOICE_GAIN_MAX, g));
  return Math.round(clamped * 100) / 100;
}

export function clampVoiceOffset(o: number): number {
  if (!Number.isFinite(o)) return 0;
  const clamped = Math.max(VOICE_OFFSET_MIN, Math.min(VOICE_OFFSET_MAX, o));
  const stepped = Math.round(clamped / VOICE_OFFSET_STEP) * VOICE_OFFSET_STEP;
  const rounded = Math.round(stepped * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function voiceEndsAfterVideo(
  durationSec: number | undefined,
  offsetSec: number,
  totalSec: number
): boolean {
  if (
    typeof durationSec !== 'number' ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    !Number.isFinite(totalSec) ||
    totalSec <= 0
  ) {
    return false;
  }
  const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;
  return durationSec + safeOffset > totalSec + 0.05;
}

export function formatSignedSeconds(o: number): string {
  const safe = clampVoiceOffset(o);
  const sign = safe > 0 ? '+' : '';
  return `${sign}${safe.toFixed(2)} s`;
}

export function formatGainPercent(g: number): string {
  const safe = clampVoiceGain(g);
  return `${Math.round(safe * 100)} %`;
}

export function formatFadeSeconds(v: number): string {
  const safe = clampFadeSec(v);
  if (safe === 0) return 'Off';
  return `${safe.toFixed(1)} s`;
}
