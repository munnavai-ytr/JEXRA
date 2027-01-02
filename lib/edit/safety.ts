import { SPEC_BOUNDS, type VideoSpec } from '@/lib/engine';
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
    ...(intent.mode === 'amend' || intent.mode === 'rebuild' ? { mode: intent.mode } : {}),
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
    ...(intent.understanding !== undefined
      ? (() => {
          const u = stripControlAndAngles(intent.understanding).slice(
            0,
            EDIT_LIMITS.maxUnderstandingChars
          );
          return u ? { understanding: u } : {};
        })()
      : {}),
    ...(intent.plan
      ? (() => {
          const p = intent.plan
            .map((step) => stripControlAndAngles(step).slice(0, EDIT_LIMITS.maxPlanStepChars))
            .filter(Boolean)
            .slice(0, EDIT_LIMITS.maxPlanSteps);
          return p.length > 0 ? { plan: p } : {};
        })()
      : {}),
    ...(intent.ideas
      ? (() => {
          const seen = new Set<string>();
          const filtered: string[] = [];
          for (const rawIdea of intent.ideas) {
            const cleanIdea = stripControlAndAngles(rawIdea)
              .slice(0, EDIT_LIMITS.maxIdeaChars)
              .trim();
            if (!cleanIdea) continue;
            if (detectUnsupportedEditRequest(cleanIdea) !== null) continue;
            const norm = cleanIdea.toLowerCase();
            if (seen.has(norm)) continue;
            seen.add(norm);
            filtered.push(cleanIdea);
            if (filtered.length >= EDIT_LIMITS.maxIdeas) break;
          }
          return filtered.length > 0 ? { ideas: filtered } : {};
        })()
      : {}),
    ...(intent.language !== undefined
      ? (() => {
          const lang = stripControlAndAngles(intent.language).toLowerCase().slice(0, 12);
          return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/.test(lang) ? { language: lang } : {};
        })()
      : {}),
  };
}

/**
 * Pure pre-check used both for quick request classification and suggestion safety.
 * Returns a plain-English unsupported explanation only for disallowed product rules
 * (text overlays/logos, music/SFX, non-9:16 aspect ratios).
 */
export function detectUnsupportedEditRequest(text: string): string | null {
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
    ...(prevCaptions.phraseStyle ? { phraseStyle: prevCaptions.phraseStyle } : {}),
    ...(cleanedLook ? { look: cleanedLook } : {}),
    ...(prevCaptions.lookBeforeStyle !== undefined
      ? { lookBeforeStyle: { ...prevCaptions.lookBeforeStyle } }
      : {}),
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

  const prevEdit = prevSpec.edit;
  let carriedEdit: VideoSpec['edit'] | undefined;
  let carriedClips: NonNullable<VideoSpec['edit']>['clips'] | undefined;
  if (prevEdit?.clips && prevEdit.clips.length > 0) {
    const durBySceneId = new Map(nextSpec.scenes.map((s) => [s.id, s.dur]));
    const nextClips = [];
    for (const clip of prevEdit.clips) {
      const sceneDur = durBySceneId.get(clip.sceneId);
      if (sceneDur === undefined) continue;
      const inSec = Math.max(0, Math.min(sceneDur, clip.in));
      const outSec = Math.max(0, Math.min(sceneDur, clip.out));
      if (outSec - inSec < SPEC_BOUNDS.clipDurMin) continue;
      nextClips.push({
        ...clip,
        in: inSec,
        out: outSec,
        ...(clip.transition ? { transition: { ...clip.transition } } : {}),
        ...(clip.keys
          ? {
              keys: clip.keys
                .map((k) => ({ ...k, t: Math.max(0, Math.min(sceneDur, k.t)) }))
                .sort((a, b) => a.t - b.t),
            }
          : {}),
      });
    }
    if (nextClips.length > 0) {
      carriedClips = nextClips;
    }
  }
  const carriedVoiceClips =
    prevEdit?.voiceClips !== undefined
      ? prevEdit.voiceClips.map((v) => ({ ...v }))
      : undefined;
  if (carriedClips || carriedVoiceClips !== undefined) {
    carriedEdit = {
      ...(carriedClips ? { clips: carriedClips } : {}),
      ...(carriedVoiceClips !== undefined ? { voiceClips: carriedVoiceClips } : {}),
    };
  }

  return {
    ...nextSpec,
    captions: mergedCaptions,
    ...(mergedVoice
      ? { audio: { ...nextSpec.audio, voice: mergedVoice } }
      : {}),
    ...(carriedEdit ? { edit: carriedEdit } : {}),
  };
}
