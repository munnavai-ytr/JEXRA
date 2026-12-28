import type { VideoPlan } from '@/lib/engine/plan';
import type { VoiceChoiceMode } from '@/lib/newProject/voiceChoice';
import type { EditIntent } from './types';

const ON_SCREEN_TEXT_RE: readonly RegExp[] = [
  /\b(?:add|put|show|overlay|render|display)\s+(?:an?\s+)?(?:text|title|headline|label|watermark|logo|badge|banner|sticker)s?\b/i,
  /\b(?:add|put|show|overlay|render|display)\s+(?:[\w'-]+\s+){0,2}(?:title\s+text|text\s+(?:over|on|overlay)|title\s+card|watermark|logo|badge|banner|sticker)s?\b/i,
  /\btext\s+overlays?\b/i,
  /\btitle\s+cards?\b/i,
  /\bon[- ]screen\s+texts?\b/i,
  /\bheadline\s+text\b/i,
  /\blower\s+thirds?\b/i,
  /\bbanner\s+text\b/i,
  /\bfloating\s+text\b/i,
  /\bwatermarks?\b/i,
  /\blogos?\b/i,
];

const SOUND_OR_MUSIC_RE: readonly RegExp[] = [
  /\b(?:add|put|include|play|use)\s+(?:some\s+|background\s+|upbeat\s+|calm\s+|dramatic\s+)?(?:music|bgm|soundtrack|song|audio\s+track)\b/i,
  /\b(?:background\s+music|sound\s+effects?|sfx|whoosh(?:es)?|risers?)\b/i,
  /\badd\s+sound\b/i,
];

const ASPECT_RATIO_RE: readonly RegExp[] = [
  /\b(?:16\s*[:x]\s*9|4\s*[:x]\s*5|1\s*[:x]\s*1|landscape|widescreen|horizontal)\b/i,
  /\baspect\s+ratio\b/i,
];

const UNSUPPORTED_TEXT_OR_AUDIO_MSG =
  'JEXRA videos use only captions and your voice — overlays, logos, music, and sound effects are not supported.';
const UNSUPPORTED_ASPECT_MSG =
  'JEXRA videos use a 9:16 vertical format right now.';

export function stripControlAndAngles(raw: string): string {
  return raw
    .replace(/```+/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeEditIntent(intent: EditIntent): EditIntent {
  return {
    ...intent,
    instruction: stripControlAndAngles(intent.instruction).slice(0, 400),
    summary: stripControlAndAngles(intent.summary).slice(0, 140) || 'Apply video edit',
    ...(intent.question
      ? { question: stripControlAndAngles(intent.question).slice(0, 160) }
      : {}),
    ...(intent.options
      ? {
          options: intent.options
            .map((o) => stripControlAndAngles(o).slice(0, 40))
            .filter(Boolean)
            .slice(0, 3),
        }
      : {}),
    ...(intent.reason
      ? { reason: stripControlAndAngles(intent.reason).slice(0, 160) }
      : {}),
    ...(intent.narration
      ? {
          narration: intent.narration.map((p) => ({
            beatId: p.beatId,
            text: stripControlAndAngles(p.text).slice(0, 400),
          })),
        }
      : {}),
    ...(intent.captions
      ? {
          captions: intent.captions.slice(0, 6).map((c) => ({
            ...c,
            ...(c.text !== undefined
              ? { text: stripControlAndAngles(c.text).slice(0, 160) }
              : {}),
            ...(c.preset !== undefined
              ? { preset: stripControlAndAngles(c.preset).slice(0, 48) }
              : {}),
          })),
        }
      : {}),
  };
}

/**
 * Pure pre-check used both for quick request classification and suggestion chip safety.
 * Returns a plain-English unsupported explanation if the request asks for disallowed features.
 */
export function detectUnsupportedEditRequest(text: string): string | null {
  const clean = stripControlAndAngles(text);
  if (!clean) return null;

  for (const pat of ON_SCREEN_TEXT_RE) {
    if (pat.test(clean)) return UNSUPPORTED_TEXT_OR_AUDIO_MSG;
  }
  for (const pat of SOUND_OR_MUSIC_RE) {
    if (pat.test(clean)) return UNSUPPORTED_TEXT_OR_AUDIO_MSG;
  }
  for (const pat of ASPECT_RATIO_RE) {
    if (pat.test(clean)) return UNSUPPORTED_ASPECT_MSG;
  }
  return null;
}

/**
 * Checks rewritten narration text or scene instructions against on-screen-text / SFX rules.
 */
export function findNarrationSafetyIssue(text: string): string | null {
  const clean = stripControlAndAngles(text);
  if (!clean) return null;
  for (const pat of [...ON_SCREEN_TEXT_RE, ...SOUND_OR_MUSIC_RE]) {
    if (pat.test(clean)) {
      return UNSUPPORTED_TEXT_OR_AUDIO_MSG;
    }
  }
  return null;
}

export interface EditSuggestionChip {
  id: string;
  label: string;
  prompt: string;
}

export function buildEditSuggestionChips(input: {
  plan: VideoPlan;
  voiceMode: VoiceChoiceMode;
  elevenConnected: boolean;
}): EditSuggestionChip[] {
  const chips: EditSuggestionChip[] = [];

  if (input.plan.beats.length >= 2) {
    chips.push({
      id: 'redo-scene-2',
      label: 'Redo scene 2',
      prompt: 'Redo scene 2 with a stronger camera angle and richer motion',
    });
  } else if (input.plan.beats.length === 1) {
    chips.push({
      id: 'redo-scene-1',
      label: 'Redo scene 1',
      prompt: 'Redo scene 1 with a stronger camera angle',
    });
  }

  if (input.voiceMode === 'ai' && input.elevenConnected) {
    chips.push({
      id: 'voice-faster',
      label: 'Make the voice a bit faster',
      prompt: 'Make the voice a bit faster',
    });
  } else {
    chips.push({
      id: 'shorter-hook',
      label: 'Make opening punchier',
      prompt: 'Make scene 1 more energetic and punchy',
    });
  }

  chips.push({
    id: 'brighter-look',
    label: 'Make everything brighter',
    prompt: 'Make everything brighter and crisper',
  });

  return chips
    .filter((chip) => detectUnsupportedEditRequest(chip.prompt) === null)
    .slice(0, 3);
}
