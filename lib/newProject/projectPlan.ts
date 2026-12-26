import { DurationPref, VideoPlan, VideoPlanSchema } from '@/lib/engine/plan';
import { ProjectRecord, readProjectScene } from '@/lib/types';

export const PLAN_ENGINE_ID = 'plan-v1' as const;
const SPEC_ENGINE_ID = 'spec-v1' as const;

export interface StoredPlanScene {
  kind: 'video';
  engine: typeof PLAN_ENGINE_ID | typeof SPEC_ENGINE_ID;
  plan: VideoPlan;
  idea: string;
  durationPref: DurationPref;
  confirmedAt?: string;
}

export function buildPlanScene(input: {
  plan: VideoPlan;
  idea: string;
  durationPref: DurationPref;
  confirmedAt?: string;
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

  return {
    kind: 'video',
    engine: raw.engine,
    plan: parsed.data,
    idea: typeof raw.idea === 'string' ? raw.idea : '',
    durationPref,
    confirmedAt: typeof raw.confirmedAt === 'string' && raw.confirmedAt ? raw.confirmedAt : undefined,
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
    }) as unknown as Record<string, unknown>,
    status: 'draft' as const,
  };
}
