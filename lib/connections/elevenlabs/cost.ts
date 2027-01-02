import { ELEVENLABS_DEFAULT_MAX_CHARS } from '../config';

export const SPEED_PRESETS = [0.9, 1, 1.1, 1.2] as const;
export type VoiceSpeedPreset = (typeof SPEED_PRESETS)[number];

export interface CreditEstimate {
  chars: number;
  maxChars: number;
  overLimit: boolean;
  label: string;
}

export function buildNarrationScript(
  beats: ReadonlyArray<{ narration: string }>
): string {
  return beats
    .map((b) => (b.narration || '').trim())
    .filter((line) => line.length > 0)
    .join('\n\n');
}

export function countElevenLabsChars(text: string): number {
  if (!text) return 0;
  return Array.from(text).length;
}

function formatIntegerWithCommas(n: number): string {
  return Math.max(0, Math.trunc(n))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function estimateCredits(
  text: string,
  maxChars = ELEVENLABS_DEFAULT_MAX_CHARS
): CreditEstimate {
  const chars = countElevenLabsChars(text);
  const safeMax = Math.max(100, Math.trunc(maxChars));
  const formatted = formatIntegerWithCommas(chars);
  return {
    chars,
    maxChars: safeMax,
    overLimit: chars > safeMax,
    label: chars === 1 ? 'about 1 character' : `about ${formatted} characters`,
  };
}

export function clampVoiceSpeed(speed: number | undefined): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed)) return 1;
  const clamped = Math.max(0.7, Math.min(1.2, speed));
  return Math.round(clamped * 100) / 100;
}

export function estimateDurationAtSpeed(durationSec: number, speed: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  const safeSpeed = clampVoiceSpeed(speed);
  return Math.round((durationSec / safeSpeed) * 10) / 10;
}
