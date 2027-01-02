import type { PlanVoice } from '@/lib/engine/plan';

export type VoiceChoiceMode = 'ai' | 'upload' | 'none';

export const VOICE_CHOICE_MODES: readonly VoiceChoiceMode[] = ['ai', 'upload', 'none'] as const;

export interface VoicePlanChoice {
  mode: VoiceChoiceMode;
  hasScript?: boolean;
}

export function parseRememberedVoiceChoice(raw: unknown): VoiceChoiceMode {
  if (raw === 'ai' || raw === 'upload' || raw === 'none') {
    return raw;
  }
  return 'ai';
}

export function toPlanVoice(mode: VoiceChoiceMode): PlanVoice {
  if (mode === 'upload') return 'user';
  if (mode === 'none') return 'none';
  return 'tts';
}

export function fromPlanVoice(voice: PlanVoice): VoiceChoiceMode {
  if (voice === 'user') return 'upload';
  if (voice === 'none') return 'none';
  return 'ai';
}

export function formatVoiceModeLabel(mode: VoiceChoiceMode): string {
  switch (mode) {
    case 'ai':
      return 'AI voice';
    case 'upload':
      return 'My voice';
    case 'none':
      return 'No voice';
  }
}

/**
 * Clamps a recorded audio duration into the engine's supported [8, 60] second range
 * rounded to one decimal place.
 */
export function lengthFromVoice(durationSec: number): number {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return 15;
  }
  const clamped = Math.min(60, Math.max(8, durationSec));
  return Math.round(clamped * 10) / 10;
}

export interface CanGeneratePlanInput {
  mode: VoiceChoiceMode;
  connected: boolean;
  hasFile: boolean;
  fileOk: boolean;
  script: string;
  idea: string;
}

export interface CanGeneratePlanResult {
  ok: boolean;
  reason: string | null;
}

export function canGeneratePlan(input: CanGeneratePlanInput): CanGeneratePlanResult {
  if (input.idea.trim().length < 12) {
    return {
      ok: false,
      reason: 'Describe your video idea (at least 12 characters)',
    };
  }

  if (input.mode === 'ai' && !input.connected) {
    return {
      ok: false,
      reason: 'Connect ElevenLabs or pick another voice option',
    };
  }

  if (input.mode === 'upload') {
    if (!input.hasFile) {
      return {
        ok: false,
        reason: 'Upload your voice recording to continue',
      };
    }
    if (!input.fileOk) {
      return {
        ok: false,
        reason: 'Use a valid audio file (≤ 25 MB and ≤ 60 s)',
      };
    }
    if (!input.script.trim()) {
      return {
        ok: false,
        reason: 'Paste what your voice says in the script box',
      };
    }
  }

  return { ok: true, reason: null };
}
