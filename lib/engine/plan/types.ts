import { z } from 'zod';

export const PLAN_LIMITS = {
  maxSeconds: 60,
  minSeconds: 8,
  minBeats: 2,
  maxBeats: 14,
  ideaMaxChars: 2000,
  narrationScriptMaxChars: 6000,
} as const;

export const BeatSchema = z
  .object({
    id: z.string().min(1).max(16),
    title: z.string().min(1).max(40),
    seconds: z.number().min(1).max(30),
    narration: z.string().max(320),
    visuals: z.string().max(280),
    camera: z.string().max(120).optional(),
  })
  .strict();

export const VideoPlanSchema = z
  .object({
    v: z.literal(1),
    language: z.string().min(2).max(16),
    title: z.string().min(1).max(60),
    logline: z.string().min(1).max(160),
    format: z
      .object({
        aspect: z.literal('9:16'),
        durationSec: z.number().min(PLAN_LIMITS.minSeconds).max(PLAN_LIMITS.maxSeconds),
      })
      .strict(),
    tone: z.string().min(1).max(60),
    style: z
      .object({
        look: z.string().min(1).max(200),
        palette: z.array(z.string().min(1).max(32)).max(5),
        pacing: z.enum(['slow', 'medium', 'fast']),
      })
      .strict(),
    beats: z.array(BeatSchema).min(PLAN_LIMITS.minBeats).max(PLAN_LIMITS.maxBeats),
    needs: z
      .object({
        characters: z.boolean(),
        charactersNote: z.string().max(160).optional(),
        voice: z.enum(['user', 'tts', 'none']),
      })
      .strict(),
    assumptions: z.array(z.string().min(1).max(180)).max(5),
    questions: z.array(z.string().min(1).max(180)).max(3).optional(),
  })
  .strict();

export type Beat = z.infer<typeof BeatSchema>;
export type VideoPlan = z.infer<typeof VideoPlanSchema>;
export type DurationPref = 'auto' | 15 | 30 | 60;
export type PlanPacing = VideoPlan['style']['pacing'];
export type PlanVoice = VideoPlan['needs']['voice'];
export type PlanStage = 'thinking' | 'checking' | 'repairing' | 'done';

export type LlmActivityPurpose = 'plan' | 'revise' | 'scene' | 'test';
export type LlmActivityErrorKind =
  | 'auth'
  | 'credits'
  | 'quota_day'
  | 'rate'
  | 'overloaded'
  | 'server'
  | 'network'
  | 'cors'
  | 'timeout'
  | 'model'
  | 'context'
  | 'unsupported_param'
  | 'blocked'
  | 'truncated'
  | 'empty'
  | 'parse'
  | 'abort'
  | 'unknown';

export type LlmActivityEvent =
  | {
      kind: 'connecting';
      purpose?: LlmActivityPurpose;
      model: string;
      attempt: number;
    }
  | {
      kind: 'waiting';
      purpose?: LlmActivityPurpose;
      model: string;
      attempt: number;
    }
  | { kind: 'reasoning'; delta: string }
  | { kind: 'writing'; chars: number; text?: string }
  | { kind: 'retry'; reason: LlmActivityErrorKind; waitMs: number; attempt: number }
  | { kind: 'done'; ok: boolean; hadReasoning: boolean };

export type PlanErrorKind = 'invalid' | 'truncated' | 'empty_idea';

const PLAN_ERROR_MESSAGES: Record<PlanErrorKind, string> = {
  invalid: 'The AI answered in an unusable format. Try again or choose another model.',
  truncated: 'The AI response was cut off before finishing. Try again or switch to a larger model.',
  empty_idea: 'Describe your video idea first.',
};

export class PlanError extends Error {
  kind: PlanErrorKind;

  constructor(kind: PlanErrorKind, message?: string) {
    super(message ?? PLAN_ERROR_MESSAGES[kind]);
    this.name = 'PlanError';
    this.kind = kind;
  }
}

export interface PlanLlm {
  complete(req: {
    system: string;
    user: string;
    maxTokens: number;
    temperature?: number;
    json?: boolean;
    signal?: AbortSignal;
    onProgress?: (p: { chars: number }) => void;
  }): Promise<{ text: string; truncated?: boolean }>;
}

export interface PlanHost {
  llm: PlanLlm;
  signal?: AbortSignal;
  onStage?: (s: PlanStage) => void;
}

export interface PlanResult {
  plan: VideoPlan;
  fixed: string[];
  warnings: string[];
  calls: number;
}

export type PlanLintCode =
  | 'on_screen_text'
  | 'no_hook'
  | 'no_payoff'
  | 'uniform_pacing'
  | 'narration_mismatch'
  | 'characters_note_missing';

export interface PlanLintWarning {
  code: PlanLintCode;
  beatId?: string;
  message: string;
}

export function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

const CHAR_TIMED_LANG_PREFIXES = new Set([
  'bn',
  'hi',
  'zh',
  'ja',
  'ko',
  'th',
  'my',
  'km',
  'lo',
  'si',
  'ta',
  'te',
  'kn',
  'ml',
  'mr',
  'gu',
  'pa',
  'ne',
]);

const CHAR_TIMED_SCRIPT_PATTERN =
  /[\u0900-\u097F\u0980-\u09FF\u0A00-\u0DFF\u0E00-\u0E7F\u1000-\u109F\u1780-\u17FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

export function isCharTimedLanguage(language?: string, sampleText?: string): boolean {
  if (language) {
    const primary = language.trim().toLowerCase().split(/[-_]/)[0];
    if (CHAR_TIMED_LANG_PREFIXES.has(primary)) return true;
  }
  if (sampleText && CHAR_TIMED_SCRIPT_PATTERN.test(sampleText)) {
    return true;
  }
  return false;
}

/**
 * Estimates spoken narration length in seconds.
 * - Space-delimited languages: ~2.6 words/second
 * - Bengali/Hindi/CJK/etc. scripts: ~7 non-whitespace characters/second
 */
export function estimateSpeechSeconds(text: string, language?: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;

  if (isCharTimedLanguage(language, cleaned)) {
    const nonWsChars = cleaned.replace(/\s+/g, '').length;
    return roundOneDecimal(nonWsChars / 7);
  }

  const words = cleaned.split(/\s+/).filter(Boolean).length;
  return roundOneDecimal(words / 2.6);
}
