import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import type { VoiceChoiceMode } from '@/lib/newProject/voiceChoice';
import { AI_ACCESS, blockedAreaHint, type AiAccessConfig } from './aiAccess';
import { cleanCaptionLook } from './captionOps';
import { EDIT_LIMITS, type EditIntent } from './types';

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

const CAPTION_MANUAL_RE: readonly RegExp[] = [
  /\b(?:captions?|subtitles?)\b/i,
  /(?:ক্যাপশন|সাবটাইটেল)/,
];

const VOICE_MANUAL_RE: readonly RegExp[] = [
  /\b(?:voice(?:\s*over)?|narrator|narration)\s+(?:speed|volume|loudness|gain|fade(?:\s*(?:in|out))?|sync|offset|timing)\b/i,
  /\b(?:speed\s+up|slow\s+down|mute|unmute|louder|quieter|fade\s+in|fade\s+out|re-?sync)\s+(?:the\s+)?(?:voice(?:\s*over)?|narrator|audio)\b/i,
  /\bmake\s+(?:the\s+)?(?:voice(?:\s*over)?|narrator|audio)\s+(?:a\s+bit\s+|slightly\s+|much\s+)?(?:faster|slower|louder|quieter|softer)\b/i,
  /\b(?:change|switch|pick|choose|select|use)\s+(?:a\s+|an\s+|the\s+|another\s+|different\s+)?(?:[\w'-]+\s+){0,2}(?:voice|narrator|elevenlabs\s+voice)\b/i,
  /(?:ভয়েস|ভয়েস|কণ্ঠ).*(?:স্পিড|গতি|ভলিউম|সাউন্ড|ফেড|সিঙ্ক|পাল্টা|বদলা)/,
];

const UNSUPPORTED_TEXT_MSG =
  'JEXRA videos use only voice-synced captions — separate on-screen text overlays, title cards, logos, and watermarks are not supported.';
const UNSUPPORTED_AUDIO_MSG =
  'JEXRA plays your narration voice only — background music and sound effects are not supported yet.';
const UNSUPPORTED_ASPECT_MSG =
  'JEXRA creates 9:16 vertical videos right now.';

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
    sceneIds: intent.sceneIds.slice(0, EDIT_LIMITS.maxSceneIds),
    instruction: stripControlAndAngles(intent.instruction).slice(0, EDIT_LIMITS.maxInstructionChars),
    summary: stripControlAndAngles(intent.summary).slice(0, EDIT_LIMITS.maxSummaryChars) || 'Apply video edit',
    ...(intent.question
      ? { question: stripControlAndAngles(intent.question).slice(0, EDIT_LIMITS.maxQuestionChars) }
      : {}),
    ...(intent.options
      ? {
          options: intent.options
            .map((o) => stripControlAndAngles(o).slice(0, EDIT_LIMITS.maxOptionChars))
            .filter(Boolean)
            .slice(0, EDIT_LIMITS.maxOptions),
        }
      : {}),
    ...(intent.reason
      ? { reason: stripControlAndAngles(intent.reason).slice(0, EDIT_LIMITS.maxReasonChars) }
      : {}),
    ...(intent.narration
      ? {
          narration: intent.narration
            .slice(0, EDIT_LIMITS.maxNarrationEdits)
            .map((p) => ({
              beatId: p.beatId,
              text: stripControlAndAngles(p.text).slice(0, EDIT_LIMITS.maxNarrationChars),
            })),
        }
      : {}),
    ...(intent.captions
      ? {
          captions: intent.captions.slice(0, EDIT_LIMITS.maxCaptionOps).map((c) => ({
            ...c,
            ...(c.text !== undefined
              ? { text: stripControlAndAngles(c.text).slice(0, EDIT_LIMITS.maxCaptionTextChars) }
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
 * Returns a plain-English unsupported explanation if the request asks for disallowed features
 * or manual Editor tools gated by AI_ACCESS.
 */
export function detectUnsupportedEditRequest(
  text: string,
  access: AiAccessConfig = AI_ACCESS
): string | null {
  const clean = stripControlAndAngles(text);
  if (!clean) return null;

  for (const pat of ON_SCREEN_TEXT_RE) {
    if (pat.test(clean)) return UNSUPPORTED_TEXT_MSG;
  }
  for (const pat of SOUND_OR_MUSIC_RE) {
    if (pat.test(clean)) return UNSUPPORTED_AUDIO_MSG;
  }
  for (const pat of ASPECT_RATIO_RE) {
    if (pat.test(clean)) return UNSUPPORTED_ASPECT_MSG;
  }
  if (!access.captions) {
    for (const pat of CAPTION_MANUAL_RE) {
      if (pat.test(clean)) return blockedAreaHint('captions');
    }
  }
  if (!access.voiceSettings) {
    for (const pat of VOICE_MANUAL_RE) {
      if (pat.test(clean)) return blockedAreaHint('voiceSettings');
    }
  }
  return null;
}

/**
 * Checks rewritten narration text or scene instructions against on-screen-text / SFX rules.
 */
export function findNarrationSafetyIssue(text: string): string | null {
  const clean = stripControlAndAngles(text);
  if (!clean) return null;
  for (const pat of ON_SCREEN_TEXT_RE) {
    if (pat.test(clean)) return UNSUPPORTED_TEXT_MSG;
  }
  for (const pat of SOUND_OR_MUSIC_RE) {
    if (pat.test(clean)) return UNSUPPORTED_AUDIO_MSG;
  }
  return null;
}

/**
 * Preserves the user's manual caption appearance/visibility and voice gain/fade/offset settings
 * across AI rebuilds (`redo_scenes`, `global_look`, `rewrite_narration`, `plan_change`).
 */
export function preserveManualSettingsAfterAiEdit(
  prevSpec: VideoSpec,
  nextSpec: VideoSpec,
  opts?: { preserveCaptionWords?: boolean }
): VideoSpec {
  const prevCaptions = prevSpec.captions;
  const nextCaptions = nextSpec.captions;
  const cleanedLook = cleanCaptionLook(prevCaptions.look);
  const mergedCaptions: VideoSpec['captions'] = {
    ...nextCaptions,
    ...(prevCaptions.stylePreset ? { stylePreset: prevCaptions.stylePreset } : {}),
    ...(cleanedLook ? { look: cleanedLook } : {}),
    mode: prevCaptions.mode === 'none' ? 'none' : nextCaptions.mode,
    ...(opts?.preserveCaptionWords &&
    prevCaptions.words &&
    prevCaptions.words.length > 0
      ? { words: prevCaptions.words.map((w) => ({ ...w })) }
      : {}),
  };

  const prevVoice = prevSpec.audio.voice;
  const nextVoice = nextSpec.audio.voice;
  const mergedVoice =
    nextVoice && prevVoice
      ? {
          ...nextVoice,
          gain: prevVoice.gain,
          ...(prevVoice.fadeInSec !== undefined
            ? { fadeInSec: prevVoice.fadeInSec }
            : {}),
          ...(prevVoice.fadeOutSec !== undefined
            ? { fadeOutSec: prevVoice.fadeOutSec }
            : {}),
        }
      : nextVoice;

  return {
    ...nextSpec,
    captions: mergedCaptions,
    ...(mergedVoice
      ? { audio: { ...nextSpec.audio, voice: mergedVoice } }
      : {}),
  };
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

  chips.push({
    id: 'shorter-hook',
    label: 'Make opening punchier',
    prompt: 'Make scene 1 more energetic and punchy',
  });

  chips.push({
    id: 'brighter-look',
    label: 'Make everything brighter',
    prompt: 'Make everything brighter and crisper',
  });

  return chips
    .filter((chip) => detectUnsupportedEditRequest(chip.prompt) === null)
    .slice(0, 3);
}
