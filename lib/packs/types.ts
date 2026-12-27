import { z } from 'zod';
import {
  MAX_EXTRA_PROMPT_SECTION_CHARS,
  MAX_EXTRA_PROMPT_SECTIONS,
} from '@/lib/engine/director/prompts';
import {
  MAX_PACK_GUIDE_CHARS,
  MAX_PACK_GUIDES,
} from '@/lib/engine/plan/prompts';

export const PACK_FORMAT_VERSION = 1 as const;
export const PACK_FILE_VERSION = 1 as const;
export const MAX_CUSTOM_PACKS = 30;
export const MAX_PACK_FILE_BYTES = 64 * 1024;
export const MAX_PACKS_STORAGE_BYTES = 400 * 1024;

export const PACK_PLAN_GUIDE_LIMIT = MAX_PACK_GUIDES;
export const PACK_PLAN_GUIDE_CHARS = MAX_PACK_GUIDE_CHARS;
export const PACK_DIRECTOR_SECTION_LIMIT = MAX_EXTRA_PROMPT_SECTIONS;
export const PACK_DIRECTOR_SECTION_CHARS = MAX_EXTRA_PROMPT_SECTION_CHARS;

export const PackSlugSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{2,39}$/, 'ID must be 3–40 chars of lowercase letters, numbers, or hyphens.');

export const PackDurationSchema = z
  .union([z.literal(15), z.literal(30), z.literal(60)])
  .nullable();

export const PackPacingSchema = z
  .enum(['slow', 'medium', 'fast'])
  .nullable();

export const PackHexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Colors must be 6-digit hex like #38bdf8.');

export const PackStructureItemSchema = z
  .object({
    role: z.string().min(2).max(24),
    share: z.number().int().min(1).max(100),
  })
  .strict();

export const PackDefaultsSchema = z
  .object({
    durationSec: PackDurationSchema,
    pacing: PackPacingSchema,
    palette: z.array(PackHexColorSchema).max(5),
  })
  .strict();

export const PackPlanSectionSchema = z
  .object({
    guide: z.string().max(1200),
    structure: z.array(PackStructureItemSchema).max(8),
  })
  .strict();

export const PackDirectorSectionSchema = z
  .object({
    guides: z.array(z.string().max(1100)).max(3),
    avoid: z.array(z.string().min(2).max(80)).max(6),
  })
  .strict();

export const PackV1Schema = z
  .object({
    v: z.literal(1),
    id: PackSlugSchema,
    rev: z.number().int().min(1),
    name: z.string().min(2).max(40),
    summary: z.string().max(140),
    whenToUse: z.string().max(200),
    defaults: PackDefaultsSchema,
    plan: PackPlanSectionSchema,
    director: PackDirectorSectionSchema,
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

export const PackOriginSchema = z.enum(['builtin', 'custom', 'imported', 'trained']);

export const StoredPackSchema = z
  .object({
    pack: PackV1Schema,
    origin: PackOriginSchema,
    createdAtIso: z.string().min(1).max(64),
    updatedAtIso: z.string().min(1).max(64),
  })
  .strict();

export const PackFileEnvelopeSchema = z
  .object({
    jexraPack: z.literal(1),
    pack: PackV1Schema,
  })
  .strict();

export const PackSnapshotSchema = z
  .object({
    id: PackSlugSchema,
    rev: z.number().int().min(1),
    name: z.string().min(2).max(40),
    planGuides: z.array(z.string().max(MAX_PACK_GUIDE_CHARS)).max(MAX_PACK_GUIDES),
    directorSections: z
      .array(z.string().max(MAX_EXTRA_PROMPT_SECTION_CHARS))
      .max(MAX_EXTRA_PROMPT_SECTIONS),
  })
  .strict();

export type PackDuration = z.infer<typeof PackDurationSchema>;
export type PackPacing = z.infer<typeof PackPacingSchema>;
export type PackStructureItem = z.infer<typeof PackStructureItemSchema>;
export type PackV1 = z.infer<typeof PackV1Schema>;
export type PackOrigin = z.infer<typeof PackOriginSchema>;
export type StoredPack = z.infer<typeof StoredPackSchema>;
export type PackFileEnvelope = z.infer<typeof PackFileEnvelopeSchema>;
export type PackSnapshot = z.infer<typeof PackSnapshotSchema>;

export interface PackLintResult {
  errors: string[];
  warnings: string[];
}

export type ParsePackFileResult =
  | { ok: true; pack: PackV1; warnings: string[] }
  | { ok: false; reason: 'size' | 'json' | 'schema' | 'lint'; details: string[] };
