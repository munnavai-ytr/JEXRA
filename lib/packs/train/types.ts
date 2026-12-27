import { z } from 'zod';
import type { PlanLlm } from '@/lib/engine/plan/types';
import type { ModuleRegistry } from '@/lib/engine/registry/registry';
import {
  PackDefaultsSchema,
  PackDirectorSectionSchema,
  PackPlanSectionSchema,
  type PackV1,
} from '../types';

export const TRAIN_LIMITS = {
  descriptionMin: 20,
  descriptionMax: 1500,
  maxReferences: 3,
  refLabelMax: 40,
  refNotesMax: 1500,
  videoDigestMax: 2500,
  feedbackMax: 300,
  sampleIdeaMin: 20,
  sampleIdeaMax: 200,
  learnedMaxItems: 5,
  learnedMaxChars: 140,
  maxRefinements: 3,
} as const;

export const TrainReferenceSchema = z
  .object({
    label: z.string().trim().max(TRAIN_LIMITS.refLabelMax),
    notes: z.string().trim().max(TRAIN_LIMITS.refNotesMax),
  })
  .strict();

export const PackDraftSchema = z
  .object({
    name: z.string().trim().min(2).max(40),
    summary: z.string().trim().max(140),
    whenToUse: z.string().trim().max(200),
    defaults: PackDefaultsSchema,
    plan: PackPlanSectionSchema,
    director: PackDirectorSectionSchema,
    sampleIdea: z
      .string()
      .trim()
      .min(TRAIN_LIMITS.sampleIdeaMin)
      .max(TRAIN_LIMITS.sampleIdeaMax),
    learned: z
      .array(z.string().trim().min(1).max(TRAIN_LIMITS.learnedMaxChars))
      .max(TRAIN_LIMITS.learnedMaxItems),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.plan.structure.length > 0) {
      const total = val.plan.structure.reduce((sum, item) => sum + item.share, 0);
      if (total !== 100) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['plan', 'structure'],
          message: `Structure shares must add up to 100% (currently ${total}%).`,
        });
      }
    }
  });

export const TrainInputSchema = z
  .object({
    description: z
      .string()
      .trim()
      .min(TRAIN_LIMITS.descriptionMin, `Describe the video type in at least ${TRAIN_LIMITS.descriptionMin} characters.`)
      .max(TRAIN_LIMITS.descriptionMax, `Keep the description under ${TRAIN_LIMITS.descriptionMax} characters.`),
    references: z
      .array(TrainReferenceSchema)
      .max(TRAIN_LIMITS.maxReferences),
    videoDigest: z.string().trim().max(TRAIN_LIMITS.videoDigestMax).optional(),
    feedback: z.string().trim().max(TRAIN_LIMITS.feedbackMax).optional(),
    previous: PackDraftSchema.optional(),
  })
  .strict();

export type TrainReference = z.infer<typeof TrainReferenceSchema>;
export type PackDraft = z.infer<typeof PackDraftSchema>;
export type TrainInput = z.infer<typeof TrainInputSchema>;

export type TrainStage = 'studying' | 'checking' | 'repairing' | 'done';

export type TrainErrorKind = 'invalid' | 'truncated' | 'too_similar' | 'empty';

const TRAIN_ERROR_MESSAGES: Record<TrainErrorKind, string> = {
  invalid: 'The AI returned a video type draft in an unusable format. Try again or choose another model.',
  truncated: 'The AI response was cut off before finishing. Try again or switch to a larger model.',
  too_similar: 'The result was too close to your reference text — try again or shorten the reference.',
  empty: 'Describe the video type first (at least 20 characters).',
};

export class TrainError extends Error {
  kind: TrainErrorKind;
  field?: string;

  constructor(kind: TrainErrorKind, message?: string, field?: string) {
    super(message ?? TRAIN_ERROR_MESSAGES[kind]);
    this.name = 'TrainError';
    this.kind = kind;
    this.field = field;
  }
}

export interface TrainHost {
  llm: PlanLlm;
  registry: ModuleRegistry;
  signal?: AbortSignal;
  onStage?: (s: TrainStage) => void;
}

export interface TrainResult {
  draft: PackDraft;
  pack: PackV1;
  warnings: string[];
  calls: number;
}
