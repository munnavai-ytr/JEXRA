import { z } from 'zod';
import { CaptionLookSchema } from '@/lib/engine';
import { PLAN_LIMITS, type VideoPlan } from '@/lib/engine/plan';
import {
  CAPTION_COLORS,
  CAPTION_POSITIONS,
  CAPTION_SIZES,
  MAX_CAPTION_STYLE_ID_LEN,
} from '@/lib/render3d/captions';
import { MAX_PATCH_OPS, PatchOpSchema } from './patchOps';

export const EDIT_LIMITS = {
  maxSceneIds: PLAN_LIMITS.maxBeats,
  maxInstructionChars: 600,
  maxNarrationEdits: PLAN_LIMITS.maxBeats,
  maxNarrationChars: 400,
  maxQuestionChars: 220,
  maxOptions: 4,
  maxOptionChars: 48,
  maxReasonChars: 200,
  maxSummaryChars: 180,
  minSpeed: 0.7,
  maxSpeed: 1.2,
  maxRequestChars: 800,
  maxCaptionOps: 6,
  maxCaptionTextChars: 160,
  maxUnderstandingChars: 200,
  maxPlanSteps: 6,
  maxPlanStepChars: 90,
  maxIdeas: 5,
  maxIdeaChars: 48,
} as const;

export const EditActionSchema = z.enum([
  'patch_spec',
  'redo_scenes',
  'global_look',
  'rewrite_narration',
  'voice_settings',
  'caption_edit',
  'caption_add',
  'plan_change',
  'unsupported',
  'clarify',
]);

export type EditAction = z.infer<typeof EditActionSchema>;

export const EditVoiceSpecSchema = z
  .object({
    speed: z.number().min(EDIT_LIMITS.minSpeed).max(EDIT_LIMITS.maxSpeed).optional(),
    voiceId: z.string().min(1).max(80).optional(),
    regenerate: z.boolean(),
  })
  .strict();

export const EditNarrationPatchSchema = z
  .object({
    beatId: z.string().min(1).max(16),
    text: z.string().max(EDIT_LIMITS.maxNarrationChars),
  })
  .strict();

export const EditCaptionStylePatchSchema = z
  .object({
    size: z.enum(CAPTION_SIZES).optional(),
    color: z.enum(CAPTION_COLORS).optional(),
    position: z.enum(CAPTION_POSITIONS).optional(),
    sizeDelta: z
      .union([z.literal(-2), z.literal(-1), z.literal(1), z.literal(2)])
      .optional(),
  })
  .strict();

export const EditCaptionLookResetKeySchema = z.enum([
  'font',
  'anim',
  'outline',
  'box',
  'basic',
]);

export const EditCaptionOpSchema = z
  .object({
    op: z.enum(['replace', 'add', 'remove', 'retime', 'style', 'mode', 'set_look']),
    lineIndex: z.number().int().min(0).max(400).optional(),
    t0: z.number().finite().min(0).max(60).optional(),
    t1: z.number().finite().min(0).max(60).optional(),
    text: z.string().max(EDIT_LIMITS.maxCaptionTextChars).optional(),
    preset: z.string().min(1).max(MAX_CAPTION_STYLE_ID_LEN).optional(),
    style: EditCaptionStylePatchSchema.optional(),
    mode: z.enum(['none', 'words']).optional(),
    patch: CaptionLookSchema.optional(),
    reset: z.array(EditCaptionLookResetKeySchema).max(5).optional(),
  })
  .strict();

export const EditIntentSchema = z
  .object({
    action: EditActionSchema,
    sceneIds: z.array(z.string().min(1).max(16)).max(EDIT_LIMITS.maxSceneIds),
    mode: z.enum(['amend', 'rebuild']).optional(),
    instruction: z.string().max(EDIT_LIMITS.maxInstructionChars),
    ops: z.array(PatchOpSchema).max(MAX_PATCH_OPS).optional(),
    voice: EditVoiceSpecSchema.optional(),
    narration: z.array(EditNarrationPatchSchema).max(EDIT_LIMITS.maxNarrationEdits).optional(),
    captions: z.array(EditCaptionOpSchema).max(EDIT_LIMITS.maxCaptionOps).optional(),
    question: z.string().max(EDIT_LIMITS.maxQuestionChars).optional(),
    options: z.array(z.string().min(1).max(EDIT_LIMITS.maxOptionChars)).max(EDIT_LIMITS.maxOptions).optional(),
    reason: z.string().max(EDIT_LIMITS.maxReasonChars).optional(),
    summary: z.string().min(1).max(EDIT_LIMITS.maxSummaryChars),
    understanding: z.string().max(EDIT_LIMITS.maxUnderstandingChars).optional(),
    plan: z.array(z.string().min(1).max(EDIT_LIMITS.maxPlanStepChars)).max(EDIT_LIMITS.maxPlanSteps).optional(),
    ideas: z.array(z.string().min(1).max(EDIT_LIMITS.maxIdeaChars)).max(EDIT_LIMITS.maxIdeas).optional(),
    language: z.string().min(2).max(16).optional(),
    switchToAiVoice: z.boolean().optional(),
  })
  .strict();

export type EditIntent = z.infer<typeof EditIntentSchema>;
export type EditNarrationPatch = z.infer<typeof EditNarrationPatchSchema>;
export type EditVoiceSpec = z.infer<typeof EditVoiceSpecSchema>;
export type EditCaptionStylePatch = z.infer<typeof EditCaptionStylePatchSchema>;
export type EditCaptionOp = z.infer<typeof EditCaptionOpSchema>;

export function validateEditIntentIds(
  intent: EditIntent,
  validBeatIds: ReadonlySet<string>,
  validSceneIds?: ReadonlySet<string>
): string[] {
  const issues: string[] = [];

  for (const id of intent.sceneIds) {
    if (!validBeatIds.has(id)) {
      issues.push(`Unknown sceneId "${id}" — must match a beat id in the plan.`);
    }
  }

  if (intent.narration) {
    for (const patch of intent.narration) {
      if (!validBeatIds.has(patch.beatId)) {
        issues.push(`Unknown narration beatId "${patch.beatId}" — must match a beat id in the plan.`);
      }
    }
  }

  if (intent.action === 'patch_spec') {
    if (!intent.ops || intent.ops.length === 0) {
      issues.push('patch_spec requires at least one valid op in ops.');
    } else {
      for (const op of intent.ops) {
        if (op.sceneId && op.sceneId !== 'all') {
          const matchesBeat = validBeatIds.has(op.sceneId);
          const matchesScene = validSceneIds ? validSceneIds.has(op.sceneId) : false;
          if (!matchesBeat && !matchesScene) {
            issues.push(
              `Unknown op sceneId "${op.sceneId}" — use "all" or a valid scene/beat id.`
            );
          }
        }
      }
    }
  }

  if (intent.action === 'redo_scenes' && intent.sceneIds.length === 0) {
    issues.push('redo_scenes requires at least one valid beat id in sceneIds.');
  }
  if (intent.action === 'rewrite_narration' && (!intent.narration || intent.narration.length === 0)) {
    issues.push('rewrite_narration requires at least one narration patch.');
  }
  if (intent.action === 'voice_settings' && !intent.voice) {
    issues.push('voice_settings requires a voice object.');
  }
  if (
    (intent.action === 'caption_edit' || intent.action === 'caption_add') &&
    (!intent.captions || intent.captions.length === 0)
  ) {
    issues.push(`${intent.action} requires at least one entry in captions.`);
  }
  if (intent.action === 'clarify' && !intent.question?.trim()) {
    issues.push('clarify requires a short question.');
  }

  return issues;
}

export function extractBeatIdsFromPlan(plan: VideoPlan): Set<string> {
  return new Set(plan.beats.map((b) => b.id));
}
