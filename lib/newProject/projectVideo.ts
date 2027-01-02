import { DurationPref, VideoPlan, VideoPlanSchema } from '@/lib/engine/plan';
import {
  DIRECTOR_PROMPT_VERSION,
  getOutputDurationSec,
  VideoSpecSchema,
  type DirectorLintIssue,
  type VideoSpec,
} from '@/lib/engine';
import { ProjectRecord, readProjectScene } from '@/lib/types';
import type { PackSnapshot } from '@/lib/packs/types';
import {
  getPlanStatusLabel,
  parseStoredNarrationScript,
  parseStoredPackSnapshot,
  parseStoredVoicePlan,
  PLAN_ENGINE_ID,
} from './projectPlan';
import type { VoicePlanChoice } from './voiceChoice';
import { parseStoredChangeLog, type ChangeLogEntry } from '@/lib/edit/changeLog';

export const VIDEO_ENGINE_ID = 'spec-v1' as const;

export interface StoredBuildMeta {
  callsUsed: number;
  maxCalls: number;
  fixed: string[];
  warnings: string[];
  lintWarnings: DirectorLintIssue[];
  fallbackBeatIds: string[];
  model: string | null;
  builtAt: string;
  promptVersion: number;
  originalDurations?: number[];
  voiceFileName?: string;
  voiceConfidence?: number;
  voiceSource?: 'upload' | 'ai';
  voiceModelId?: string;
  voiceLanguage?: string;
}

export interface StoredVideoScene {
  kind: 'video';
  engine: typeof VIDEO_ENGINE_ID;
  plan: VideoPlan;
  spec: VideoSpec;
  idea: string;
  durationPref: DurationPref;
  confirmedAt: string;
  build?: StoredBuildMeta;
  pack?: PackSnapshot;
  voicePlan?: VoicePlanChoice;
  narrationScript?: string;
  changeLog?: ChangeLogEntry[];
}

function sanitizeBuildMeta(raw: unknown): StoredBuildMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const callsUsed = typeof obj.callsUsed === 'number' && Number.isFinite(obj.callsUsed)
    ? Math.max(0, Math.trunc(obj.callsUsed))
    : 0;
  const maxCalls = typeof obj.maxCalls === 'number' && Number.isFinite(obj.maxCalls)
    ? Math.max(callsUsed, Math.trunc(obj.maxCalls))
    : callsUsed;
  const fixed = Array.isArray(obj.fixed)
    ? obj.fixed.filter((x): x is string => typeof x === 'string').slice(0, 40)
    : [];
  const warnings = Array.isArray(obj.warnings)
    ? obj.warnings.filter((x): x is string => typeof x === 'string').slice(0, 40)
    : [];
  const fallbackBeatIds = Array.isArray(obj.fallbackBeatIds)
    ? obj.fallbackBeatIds.filter((x): x is string => typeof x === 'string').slice(0, 24)
    : [];
  const lintWarnings = Array.isArray(obj.lintWarnings)
    ? obj.lintWarnings
        .filter(
          (item): item is DirectorLintIssue =>
            Boolean(item && typeof item === 'object') &&
            typeof (item as Record<string, unknown>).code === 'string' &&
            typeof (item as Record<string, unknown>).message === 'string'
        )
        .slice(0, 30)
    : [];

  return {
    callsUsed,
    maxCalls,
    fixed,
    warnings,
    lintWarnings,
    fallbackBeatIds,
    model: typeof obj.model === 'string' ? obj.model : null,
    builtAt: typeof obj.builtAt === 'string' ? obj.builtAt : '',
    promptVersion:
      typeof obj.promptVersion === 'number' && Number.isFinite(obj.promptVersion)
        ? Math.trunc(obj.promptVersion)
        : DIRECTOR_PROMPT_VERSION,
    ...(Array.isArray(obj.originalDurations)
      ? {
          originalDurations: obj.originalDurations
            .filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0)
            .slice(0, 24),
        }
      : {}),
    ...(typeof obj.voiceFileName === 'string' && obj.voiceFileName.trim()
      ? { voiceFileName: obj.voiceFileName.slice(0, 160) }
      : {}),
    ...(typeof obj.voiceConfidence === 'number' && Number.isFinite(obj.voiceConfidence)
      ? { voiceConfidence: Math.max(0, Math.min(1, obj.voiceConfidence)) }
      : {}),
    ...(obj.voiceSource === 'upload' || obj.voiceSource === 'ai'
      ? { voiceSource: obj.voiceSource }
      : {}),
    ...(typeof obj.voiceModelId === 'string' && obj.voiceModelId.trim()
      ? { voiceModelId: obj.voiceModelId.slice(0, 80) }
      : {}),
    ...(typeof obj.voiceLanguage === 'string' && obj.voiceLanguage.trim()
      ? { voiceLanguage: obj.voiceLanguage.slice(0, 24) }
      : {}),
  };
}

export function buildVideoScene(input: {
  plan: VideoPlan;
  spec: VideoSpec;
  idea: string;
  durationPref: DurationPref;
  confirmedAt: string;
  build?: StoredBuildMeta;
  pack?: PackSnapshot;
  voicePlan?: VoicePlanChoice;
  narrationScript?: string;
  changeLog?: ChangeLogEntry[];
}): StoredVideoScene {
  const scene: StoredVideoScene = {
    kind: 'video',
    engine: VIDEO_ENGINE_ID,
    plan: input.plan,
    spec: input.spec,
    idea: input.idea,
    durationPref: input.durationPref,
    confirmedAt: input.confirmedAt,
  };
  if (input.build) {
    scene.build = input.build;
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
  const validChangeLog = parseStoredChangeLog(input.changeLog);
  if (validChangeLog) {
    scene.changeLog = validChangeLog;
  }
  return scene;
}

/**
 * Reads a validated spec-v1 video record from a saved project.
 * If the stored VideoSpec is corrupt or fails schema validation, returns null
 * so callers gracefully fall back to plan-only mode without crashing.
 */
export function readVideoFromProject(project: ProjectRecord): StoredVideoScene | null {
  const raw = readProjectScene(project);
  if (raw.engine !== VIDEO_ENGINE_ID) return null;

  const parsedPlan = VideoPlanSchema.safeParse(raw.plan);
  if (!parsedPlan.success) return null;

  const parsedSpec = VideoSpecSchema.safeParse(raw.spec);
  if (!parsedSpec.success) return null;

  const rawPref = raw.durationPref;
  const durationPref: DurationPref =
    rawPref === 15 || rawPref === 30 || rawPref === 60 ? rawPref : 'auto';

  const confirmedAt =
    typeof raw.confirmedAt === 'string' && raw.confirmedAt ? raw.confirmedAt : project.created_at;

  const build = sanitizeBuildMeta(raw.build);
  const validPack = parseStoredPackSnapshot(raw.pack);
  const validVoicePlan = parseStoredVoicePlan(raw.voicePlan);
  const validScript = parseStoredNarrationScript(raw.narrationScript);
  const validChangeLog = parseStoredChangeLog(raw.changeLog);

  return {
    kind: 'video',
    engine: VIDEO_ENGINE_ID,
    plan: parsedPlan.data,
    spec: parsedSpec.data,
    idea: typeof raw.idea === 'string' ? raw.idea : '',
    durationPref,
    confirmedAt,
    ...(build ? { build } : {}),
    ...(validPack ? { pack: validPack } : {}),
    ...(validVoicePlan ? { voicePlan: validVoicePlan } : {}),
    ...(validScript ? { narrationScript: validScript } : {}),
    ...(validChangeLog ? { changeLog: validChangeLog } : {}),
  };
}

export function buildVideoProjectPayload(input: {
  id?: string;
  plan: VideoPlan;
  spec: VideoSpec;
  idea: string;
  durationPref: DurationPref;
  model: string | null;
  confirmedAt: string;
  build?: StoredBuildMeta;
  pack?: PackSnapshot;
  voicePlan?: VoicePlanChoice;
  narrationScript?: string;
  changeLog?: ChangeLogEntry[];
}) {
  return {
    id: input.id,
    title: input.plan.title,
    mode: 'idea' as const,
    aspect: '9:16' as const,
    duration: String(getOutputDurationSec(input.spec)),
    model: input.model,
    scene: buildVideoScene({
      plan: input.plan,
      spec: input.spec,
      idea: input.idea,
      durationPref: input.durationPref,
      confirmedAt: input.confirmedAt,
      build: input.build,
      pack: input.pack,
      voicePlan: input.voicePlan,
      narrationScript: input.narrationScript,
      changeLog: input.changeLog,
    }) as unknown as Record<string, unknown>,
    status: 'ready' as const,
  };
}

export function getProjectStatusLabel(
  project: ProjectRecord
): 'Plan' | 'Plan confirmed' | 'Video ready' | null {
  if (readVideoFromProject(project)) {
    return 'Video ready';
  }
  const raw = readProjectScene(project);
  if (raw.engine === VIDEO_ENGINE_ID) {
    // Corrupt spec: treat as confirmed plan if plan is intact
    const parsedPlan = VideoPlanSchema.safeParse(raw.plan);
    if (parsedPlan.success) {
      return typeof raw.confirmedAt === 'string' && raw.confirmedAt ? 'Plan confirmed' : 'Plan';
    }
  }
  if (raw.engine === PLAN_ENGINE_ID) {
    return getPlanStatusLabel(project);
  }
  return null;
}
