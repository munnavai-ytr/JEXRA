import { z } from 'zod';
import { DurationPref, PLAN_LIMITS, VideoPlan, VideoPlanSchema } from '@/lib/engine/plan';
import { PackSnapshotSchema, type PackSnapshot } from '@/lib/packs/types';
import { ProjectRecord, readProjectScene } from '@/lib/types';
import type { VoicePlanChoice } from './voiceChoice';

export const PLAN_ENGINE_ID = 'plan-v1' as const;
const SPEC_ENGINE_ID = 'spec-v1' as const;

export const VoicePlanChoiceSchema = z
  .object({
    mode: z.enum(['ai', 'upload', 'none']),
    hasScript: z.boolean().optional(),
  })
  .strict();

export const NarrationScriptSchema = z
  .string()
  .max(PLAN_LIMITS.narrationScriptMaxChars);

export interface StoredPlanScene {
  kind: 'video';
  engine: typeof PLAN_ENGINE_ID | typeof SPEC_ENGINE_ID;
  plan: VideoPlan;
  idea: string;
  durationPref: DurationPref;
  confirmedAt?: string;
  pack?: PackSnapshot;
  voicePlan?: VoicePlanChoice;
  narrationScript?: string;
}

export function parseStoredPackSnapshot(raw: unknown): PackSnapshot | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const parsed = PackSnapshotSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export function parseStoredVoicePlan(raw: unknown): VoicePlanChoice | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const parsed = VoicePlanChoiceSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export function parseStoredNarrationScript(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const parsed = NarrationScriptSchema.safeParse(trimmed);
  return parsed.success ? parsed.data : undefined;
}

export function buildPlanScene(input: {
  plan: VideoPlan;
  idea: string;
  durationPref: DurationPref;
  confirmedAt?: string;
  pack?: PackSnapshot;
  voicePlan?: VoicePlanChoice;
  narrationScript?: string;
}): StoredPlanScene {
  const scene: StoredPlanScene = {
    kind: 'video',
    engine: PLAN_ENGINE_ID,
    plan: input.plan,
    idea: input.idea,
    durationPref: input.durationPref,
  };
  if (input.confirmedAt) {
    scene.confirmedAt = input.confirmedAt;
  }
  const validPack = parseStoredPackSnapshot(input.pack);
  if (validPack) {
    scene.pack = validPack;
  }
  const validVoicePlan = parseStoredVoicePlan(input.voicePlan);
  if (validVoicePlan) {
    scene.voicePlan = validVoicePlan;
  }
  const validScript = parseStoredNarrationScript(input.narrationScript);
  if (validScript) {
    scene.narrationScript = validScript;
  }
  return scene;
}

export function readPlanFromProject(project: ProjectRecord): StoredPlanScene | null {
  const raw = readProjectScene(project);
  if (raw.engine !== PLAN_ENGINE_ID && raw.engine !== SPEC_ENGINE_ID) return null;

  const parsed = VideoPlanSchema.safeParse(raw.plan);
  if (!parsed.success) return null;

  const rawPref = raw.durationPref;
  const durationPref: DurationPref =
    rawPref === 15 || rawPref === 30 || rawPref === 60 ? rawPref : 'auto';

  const validPack = parseStoredPackSnapshot(raw.pack);
  const validVoicePlan = parseStoredVoicePlan(raw.voicePlan);
  const validScript = parseStoredNarrationScript(raw.narrationScript);

  return {
    kind: 'video',
    engine: raw.engine,
    plan: parsed.data,
    idea: typeof raw.idea === 'string' ? raw.idea : '',
    durationPref,
    confirmedAt: typeof raw.confirmedAt === 'string' && raw.confirmedAt ? raw.confirmedAt : undefined,
    ...(validPack ? { pack: validPack } : {}),
    ...(validVoicePlan ? { voicePlan: validVoicePlan } : {}),
    ...(validScript ? { narrationScript: validScript } : {}),
  };
}

export function getPlanStatusLabel(project: ProjectRecord): 'Plan' | 'Plan confirmed' | null {
  const stored = readPlanFromProject(project);
  if (!stored) return null;
  return stored.confirmedAt ? 'Plan confirmed' : 'Plan';
}

export function buildPlanProjectPayload(input: {
  id?: string;
  plan: VideoPlan;
  idea: string;
  durationPref: DurationPref;
  model: string | null;
  confirmedAt?: string;
  pack?: PackSnapshot;
  voicePlan?: VoicePlanChoice;
  narrationScript?: string;
}) {
  return {
    id: input.id,
    title: input.plan.title,
    mode: 'idea' as const,
    aspect: '9:16' as const,
    duration: String(input.plan.format.durationSec),
    model: input.model,
    scene: buildPlanScene({
      plan: input.plan,
      idea: input.idea,
      durationPref: input.durationPref,
      confirmedAt: input.confirmedAt,
      pack: input.pack,
      voicePlan: input.voicePlan,
      narrationScript: input.narrationScript,
    }) as unknown as Record<string, unknown>,
    status: 'draft' as const,
  };
}
