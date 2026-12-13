import { z } from 'zod';
import {
  AspectRatio,
  DirectorNotes,
  DirectorTreatment,
  DurationPreset,
  LookPreference,
  ProjectSkillBriefSummary,
  QualityMode,
  VideoFps,
  VideoResolution,
} from '@/lib/types';
import {
  ContinuityNotes,
  DetectedLanguage,
  InputAnalysis,
  ScriptMap,
  VisualNeedType,
} from '@/lib/engine/analysis';
import type {
  CameraMove,
  CastMember,
  ComplexityLevel,
  CreativeDirection,
  SceneBeatType,
  SceneComposition,
  SceneMood,
  SceneMotionSpec,
  SceneShotSpec,
  SceneTypographySpec,
  VisualMedium,
} from '@/lib/engine/creativeDirection';
import { LookId } from '@/lib/engine/looks';
import { LlmAuthError, LlmBadResponseError, LlmError, LlmNetworkError, LlmOverloadedError, LlmRateLimitError, LlmTimeoutError } from '@/lib/llm/provider';
import { validateGeneratedVideoCode } from './codeValidator';
import { GeneratedVideoCode, GeneratedVideoCodeSchema } from './types';
import { type VoiceTimeline, VoiceTimelineSchema } from '@/lib/sync/voiceTimeline';
import {
  type CreativeBrief,
  type CreativeBriefSubjectSpec,
  CreativeBriefSchema,
} from '@/lib/engine/creativeBriefSchema';
import {
  type MusicSceneVisualSummary,
  MusicSceneVisualSummarySchema,
  type MusicVideoPlan,
  MusicVideoPlanSchema,
} from '@/lib/music/types';

export const CHECKPOINT_VERSION = 1 as const;
export const CHECKPOINT_FINGERPRINT_VERSION = 5 as const;
export const ACTIVE_CHECKPOINT_REF_STORAGE_KEY = 'jexra_active_generation_checkpoint_v1';

export const PIPELINE_STAGE_ORDER = [
  'understand',
  'plan',
  'build',
  'polish',
] as const;

export type GenerationStageId = (typeof PIPELINE_STAGE_ORDER)[number];

export const DIRECTOR_STAGE_ORDER = [
  'understand',
  'direct',
  'storyboard',
  'build',
  'polish',
] as const;

export type DirectorStageId = (typeof DIRECTOR_STAGE_ORDER)[number];

export type StageExecutionStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'FAILED'
  | 'SKIPPED';

export type JobExecutionStatus =
  | 'IDLE'
  | 'RUNNING'
  | 'FAILED'
  | 'COMPLETED'
  | 'CANCELLED';

export interface CheckpointErrorInfo {
  errorClass: string;
  message: string;
  isRetryable: boolean;
  actionRequired?: 'fix_key' | 'change_model' | 'none';
  stage?: GenerationStageId;
  callLabel?: string;
  model?: string;
  modelChain?: string[];
  attempts?: number;
  technicalDetails?: string[];
  timestamp: string;
}

export interface CheckpointPlannedScene {
  id: string;
  label: string;
  start: number;
  end: number;
  visualConcept: string;
  primaryText?: string;
  secondaryText?: string;
  motif: string;
  transition: string;
  beatIds?: string[];
  narration?: string;
  mainSubject?: string;
  emphasisTarget?: string;
  visualNeed?: VisualNeedType;
  visualNeedReason?: string;
  visualMedium?: VisualMedium;
  composition?: SceneComposition;
  camera?: CameraMove | Record<string, unknown>;
  motion?: SceneMotionSpec;
  typography?: SceneTypographySpec;
  transitionIn?: string;
  transitionOut?: string;
  continuityNote?: string;
  complexity?: ComplexityLevel;
  visual?: string;
  beat?: SceneBeatType;
  shot?: SceneShotSpec;
  focus?: string;
  mood?: SceneMood;
  cast?: string[];
  serves?: string;
  worldAction?: string;
}

export type CheckpointPlanWorldPose = 'idle' | 'walk' | 'wave' | 'sit' | 'point' | 'nod';

export interface CheckpointPlanWorldObject {
  name: string;
  parts: string[];
  isCharacter?: boolean;
  pose?: CheckpointPlanWorldPose;
}

export interface CheckpointPlanWorld {
  environment: string;
  objects: CheckpointPlanWorldObject[];
}

export interface CheckpointCreativePlan {
  title: string;
  language: DetectedLanguage;
  totalDuration: number;
  palette: string[];
  fontFamily: string;
  visualStyle: string;
  concept?: string;
  treatment?: DirectorTreatment;
  world?: CheckpointPlanWorld;
  cast?: CastMember[];
  subject?: CreativeBriefSubjectSpec | null;
  intentCoverage?: Record<string, string[]>;
  creativeDirection?: CreativeDirection;
  screenTextPolicy?: 'none' | 'titles';
  scenes: CheckpointPlannedScene[];
  continuityNotes?: ContinuityNotes;
  scriptMap?: ScriptMap;
  timeline?: VoiceTimeline;
}

export interface CheckpointSkillPolishMeta {
  skillId: string;
  skillNameSnapshot: string;
  skillContentHash: string;
  skillBrief?: ProjectSkillBriefSummary;
  originalInputText: string;
  polishedInputText: string;
  applied: boolean;
  fallbackReason?: string;
}

export interface UnderstandStageOutput {
  workingPrompt: string;
  workingScript: string;
  workingUpload: string;
  skillDirectionNotes: string;
  skillLookHint?: LookId;
  polishMeta?: CheckpointSkillPolishMeta;
  creativeBrief?: CreativeBrief;
  analysis: InputAnalysis;
  timeline?: VoiceTimeline;
}

export interface PlanStageOutput {
  creativePlan: CheckpointCreativePlan;
  modelUsed: string;
}

export interface BuildStageOutput {
  workingRawCode?: string;
  repairAttemptsDone?: number;
  failedRepairModels?: string[];
  verifiedCode?: string;
  modelUsed?: string;
}

export interface PolishStageOutput {
  finalCode: string;
  videoCode: GeneratedVideoCode;
  modelUsed: string;
  skippedReason?: string;
}

export interface StageState<TOutput = unknown> {
  status: StageExecutionStatus;
  attempts: number;
  startedAt?: string;
  completedAt?: string;
  error?: CheckpointErrorInfo;
  output?: TOutput;
}

export interface CheckpointInputSnapshot {
  title: string;
  inputMode: 'describe' | 'script';
  activeRawTextHash: string;
  inputScopeHash?: string;
  language?: DetectedLanguage;
  aspect: AspectRatio;
  duration: DurationPreset;
  customDurationSeconds?: number;
  resolution: VideoResolution;
  fps: VideoFps;
  qualityMode: QualityMode;
  lookSetting?: LookPreference;
  skillId?: string | null;
  skillContentHash?: string | null;
  styleId?: string | null;
  uploadedImageId?: string | null;
  timelineHash?: string | null;
  creativeBriefHash?: string | null;
  kind?: 'video' | 'music';
  musicContentHash?: string | null;
}

export interface GenerationCheckpoint {
  version: 1;
  jobId: string;
  projectId?: string;
  engine: 'canvas2d-code-v1';
  inputFingerprint: string;
  inputSnapshot: CheckpointInputSnapshot;
  status: JobExecutionStatus;
  currentStage: GenerationStageId | null;
  lastPercent: number;
  modelUsed?: string;
  retryCount: number;
  invalidationReason?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  lastError?: CheckpointErrorInfo;
  directorNotes?: DirectorNotes;
  stages: {
    understand: StageState<UnderstandStageOutput>;
    plan: StageState<PlanStageOutput>;
    build: StageState<BuildStageOutput>;
    polish: StageState<PolishStageOutput>;
    direct?: StageState<{ summary: string; treatment?: DirectorTreatment }>;
    storyboard?: StageState<{ summary: string; shotCount?: number }>;
  };
  resultVideoCode?: GeneratedVideoCode;
  musicPlan?: MusicVideoPlan;
  musicSceneVisuals?: MusicSceneVisualSummary[];
}

export interface CheckpointPersistenceAdapter {
  save: (checkpoint: GenerationCheckpoint) => Promise<void>;
  load: (jobId: string) => Promise<GenerationCheckpoint | null>;
  loadLatest: () => Promise<GenerationCheckpoint | null>;
  remove: (jobId: string) => Promise<void>;
}

export interface ActiveCheckpointRef {
  jobId: string;
  projectId?: string;
  inputFingerprint: string;
  status: JobExecutionStatus;
  updatedAt: string;
}

export interface FingerprintInputParams {
  title: string;
  inputMode: 'describe' | 'script';
  activeRawText: string;
  language?: DetectedLanguage;
  aspect: AspectRatio;
  duration: DurationPreset;
  customDurationSeconds?: number;
  resolution: VideoResolution;
  fps: VideoFps;
  qualityMode: QualityMode;
  lookSetting?: LookPreference;
  skillId?: string | null;
  skillContentHash?: string | null;
  styleId?: string | null;
  uploadedImageId?: string | null;
  timelineHash?: string | null;
  creativeBriefHash?: string | null;
  kind?: 'video' | 'music';
  musicContentHash?: string | null;
}

const StageExecutionStatusSchema = z.enum([
  'PENDING',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'SKIPPED',
]);

const JobExecutionStatusSchema = z.enum([
  'IDLE',
  'RUNNING',
  'FAILED',
  'COMPLETED',
  'CANCELLED',
]);

const CheckpointErrorInfoSchema = z.object({
  errorClass: z.string(),
  message: z.string(),
  isRetryable: z.boolean(),
  actionRequired: z.enum(['fix_key', 'change_model', 'none']).optional(),
  stage: z.enum(['understand', 'plan', 'build', 'polish']).optional(),
  callLabel: z.string().optional(),
  model: z.string().optional(),
  modelChain: z.array(z.string()).optional(),
  attempts: z.number().optional(),
  technicalDetails: z.array(z.string()).optional(),
  timestamp: z.string(),
});

const UnderstandOutputSchema = z.object({
  workingPrompt: z.string(),
  workingScript: z.string(),
  workingUpload: z.string(),
  skillDirectionNotes: z.string(),
  skillLookHint: z.string().optional(),
  polishMeta: z.record(z.string(), z.unknown()).optional(),
  creativeBrief: CreativeBriefSchema.optional(),
  analysis: z.object({
    language: z.enum(['bn', 'hi', 'ar', 'en']),
    sourceText: z.string(),
    wordCount: z.number(),
    isScript: z.boolean(),
    inputMode: z.enum(['describe', 'script']).optional(),
    narrationSeconds: z.number(),
    targetSeconds: z.number().positive(),
    shotCount: z.number(),
    wordsPerSecond: z.number(),
    hasNumbers: z.boolean(),
    isHowTo: z.boolean(),
    scriptMap: z.unknown().optional(),
  }),
  timeline: VoiceTimelineSchema.optional(),
});

const CastMemberSchema = z.object({
  name: z.string().min(1),
  skin: z.string().min(1),
  hair: z.string().min(1),
  top: z.string().min(1),
  bottom: z.string().min(1),
  trait: z.string().optional(),
});

const SubjectSpecPlanSchema = z.object({
  name: z.string().min(1),
  parts: z.array(z.string()).catch([]),
  proportions: z.string().catch(''),
});

const SceneShotSchema = z.object({
  size: z.string().min(1),
  move: z.string().min(1),
  target: z.unknown().optional(),
  durationFocus: z.string().optional(),
});

const DirectorTreatmentSchema = z.object({
  concept: z.string().catch(''),
  visualMetaphor: z.string().catch(''),
  look: z.string().catch(''),
  renderMode: z.enum(['2d', '3d']).catch('2d'),
  pacing: z.string().catch(''),
  transitionStyle: z.string().catch(''),
  motionStyle: z.string().catch(''),
  soundStyle: z.string().catch(''),
  whyThisMode: z.string().catch(''),
});

const PlanWorldObjectSchema = z.object({
  name: z.string().catch('subject'),
  parts: z.array(z.string()).catch([]),
  isCharacter: z.boolean().optional(),
  pose: z.enum(['idle', 'walk', 'wave', 'sit', 'point', 'nod']).optional(),
});

const PlanWorldSchema = z.object({
  environment: z.string().catch('studio'),
  objects: z.array(PlanWorldObjectSchema).catch([]),
});

export const PlanOutputSchema = z.object({
  creativePlan: z.object({
    title: z.string().min(1),
    language: z.enum(['bn', 'hi', 'ar', 'en']),
    totalDuration: z.number().positive(),
    palette: z.array(z.string()).min(1),
    fontFamily: z.string().min(1),
    visualStyle: z.string(),
    concept: z.string().optional(),
    treatment: DirectorTreatmentSchema.optional(),
    world: PlanWorldSchema.optional(),
    cast: z.array(CastMemberSchema).optional(),
    subject: SubjectSpecPlanSchema.nullable().optional(),
    intentCoverage: z.record(z.string(), z.array(z.string())).optional(),
    continuityNotes: z.unknown().optional(),
    scriptMap: z.unknown().optional(),
    creativeDirection: z.unknown().optional(),
    screenTextPolicy: z.enum(['none', 'titles']).optional(),
    scenes: z
      .array(
        z.object({
          id: z.string().min(1),
          label: z.string().min(1),
          start: z.number().min(0),
          end: z.number().positive(),
          visualConcept: z.string(),
          primaryText: z.string().optional().default(''),
          secondaryText: z.string().optional().default(''),
          motif: z.string(),
          transition: z.string(),
          beatIds: z.array(z.string()).optional(),
          narration: z.string().optional(),
          mainSubject: z.string().optional(),
          emphasisTarget: z.string().optional(),
          visualNeed: z.string().optional(),
          visualNeedReason: z.string().optional(),
          visualMedium: z.string().optional(),
          composition: z.unknown().optional(),
          camera: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
          motion: z.unknown().optional(),
          typography: z.unknown().optional(),
          transitionIn: z.string().optional(),
          transitionOut: z.string().optional(),
          continuityNote: z.string().optional(),
          complexity: z.string().optional(),
          visual: z.string().optional(),
          beat: z.string().optional(),
          shot: SceneShotSchema.optional(),
          focus: z.string().optional(),
          mood: z.string().optional(),
          cast: z.array(z.string()).optional(),
          serves: z.string().optional(),
          worldAction: z.string().optional(),
        })
      )
      .min(1),
    timeline: VoiceTimelineSchema.optional(),
  }),
  modelUsed: z.string().min(1),
});

const BuildOutputSchema = z.object({
  workingRawCode: z.string().optional(),
  repairAttemptsDone: z.number().int().min(0).max(5).optional(),
  failedRepairModels: z.array(z.string()).optional(),
  verifiedCode: z.string().optional(),
  modelUsed: z.string().optional(),
});

const PolishOutputSchema = z.object({
  finalCode: z.string().min(40),
  videoCode: GeneratedVideoCodeSchema,
  modelUsed: z.string().min(1),
  skippedReason: z.string().optional(),
});

function makeStageSchema<T extends z.ZodTypeAny>(outputSchema: T) {
  return z.object({
    status: StageExecutionStatusSchema,
    attempts: z.number().int().min(0),
    startedAt: z.string().optional(),
    completedAt: z.string().optional(),
    error: CheckpointErrorInfoSchema.optional(),
    output: outputSchema.optional(),
  });
}

export const GenerationCheckpointSchema = z.object({
  version: z.literal(CHECKPOINT_VERSION),
  jobId: z.string().min(1),
  projectId: z.string().optional(),
  engine: z.literal('canvas2d-code-v1'),
  inputFingerprint: z.string().min(1),
  inputSnapshot: z.object({
    title: z.string(),
    inputMode: z.enum(['describe', 'script']),
    activeRawTextHash: z.string().min(1),
    inputScopeHash: z.string().optional(),
    language: z.enum(['bn', 'hi', 'ar', 'en']).optional(),
    aspect: z.enum(['9:16', '16:9', '1:1', '4:5']),
    duration: z.enum(['auto', '15s', '30s', '60s', 'custom']),
    customDurationSeconds: z.number().optional(),
    resolution: z.enum(['480p', '720p', '1080p']),
    fps: z.union([z.literal(24), z.literal(30)]),
    qualityMode: z.enum(['fast', 'best']),
    lookSetting: z.enum(['auto', '3d', '2d']).optional(),
    skillId: z.string().nullable().optional(),
    skillContentHash: z.string().nullable().optional(),
    styleId: z.string().nullable().optional(),
    uploadedImageId: z.string().nullable().optional(),
    timelineHash: z.string().nullable().optional(),
    creativeBriefHash: z.string().nullable().optional(),
    kind: z.enum(['video', 'music']).optional(),
    musicContentHash: z.string().nullable().optional(),
  }),
  status: JobExecutionStatusSchema,
  currentStage: z.enum(['understand', 'plan', 'build', 'polish']).nullable(),
  lastPercent: z.number().min(0).max(100),
  modelUsed: z.string().optional(),
  retryCount: z.number().int().min(0),
  invalidationReason: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().optional(),
  lastError: CheckpointErrorInfoSchema.optional(),
  directorNotes: z
    .object({
      treatment: DirectorTreatmentSchema.optional(),
      stageSummaries: z
        .object({
          understand: z.string().optional(),
          direct: z.string().optional(),
          storyboard: z.string().optional(),
          build: z.string().optional(),
          polish: z.string().optional(),
        })
        .optional(),
      renderMode: z.enum(['2d', '3d']).optional(),
      renderModeReason: z.string().optional(),
    })
    .optional(),
  stages: z.object({
    understand: makeStageSchema(UnderstandOutputSchema),
    plan: makeStageSchema(PlanOutputSchema),
    build: makeStageSchema(BuildOutputSchema),
    polish: makeStageSchema(PolishOutputSchema),
    direct: makeStageSchema(
      z.object({
        summary: z.string(),
        treatment: DirectorTreatmentSchema.optional(),
      })
    ).optional(),
    storyboard: makeStageSchema(
      z.object({
        summary: z.string(),
        shotCount: z.number().optional(),
      })
    ).optional(),
  }),
  resultVideoCode: GeneratedVideoCodeSchema.optional(),
  musicPlan: MusicVideoPlanSchema.optional(),
  musicSceneVisuals: z.array(MusicSceneVisualSummarySchema).optional(),
});

/**
 * Deterministic cross-runtime 64-bit hash (works synchronously in Browser & Node).
 */
export function stableHashString(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeInputScopeHash(params: {
  inputMode: 'describe' | 'script';
  activeRawText: string;
  language?: DetectedLanguage;
  duration: DurationPreset;
  customDurationSeconds?: number;
  aspect: AspectRatio;
  styleId?: string | null;
  skillId?: string | null;
  lookSetting?: LookPreference;
  kind?: 'video' | 'music';
  musicContentHash?: string | null;
}): string {
  const maxCustom = params.kind === 'music' ? 480 : 300;
  const customDur =
    params.duration === 'custom'
      ? Math.max(5, Math.min(maxCustom, Math.round(params.customDurationSeconds || 45)))
      : undefined;
  return stableHashString(
    JSON.stringify({
      activeRawTextHash: stableHashString((params.activeRawText || '').trim()),
      inputMode: params.inputMode,
      language: params.language ?? 'auto',
      duration: params.duration,
      ...(customDur !== undefined ? { customDurationSeconds: customDur } : {}),
      aspect: params.aspect,
      styleId:
        typeof params.styleId === 'string' && params.styleId.trim()
          ? params.styleId.trim()
          : 'auto',
      skillId: params.skillId ?? null,
      lookSetting: params.lookSetting ?? 'auto',
      ...(params.kind ? { kind: params.kind } : {}),
      ...(params.musicContentHash ? { musicContentHash: params.musicContentHash } : {}),
    })
  );
}

export function buildInputSnapshot(params: FingerprintInputParams): CheckpointInputSnapshot {
  const maxCustom = params.kind === 'music' ? 480 : 300;
  const customDur =
    params.duration === 'custom'
      ? Math.max(5, Math.min(maxCustom, Math.round(params.customDurationSeconds || 45)))
      : undefined;
  const inputScopeHash = computeInputScopeHash({
    inputMode: params.inputMode,
    activeRawText: params.activeRawText,
    language: params.language,
    duration: params.duration,
    customDurationSeconds: customDur,
    aspect: params.aspect,
    styleId: params.styleId,
    skillId: params.skillId,
    lookSetting: params.lookSetting,
    ...(params.kind ? { kind: params.kind } : {}),
    ...(params.musicContentHash ? { musicContentHash: params.musicContentHash } : {}),
  });

  return {
    title: (params.title || '').trim(),
    inputMode: params.inputMode,
    activeRawTextHash: stableHashString((params.activeRawText || '').trim()),
    inputScopeHash,
    ...(params.language ? { language: params.language } : {}),
    aspect: params.aspect,
    duration: params.duration,
    ...(customDur !== undefined ? { customDurationSeconds: customDur } : {}),
    resolution: params.resolution,
    fps: params.fps,
    qualityMode: params.qualityMode,
    lookSetting: params.lookSetting ?? 'auto',
    skillId: params.skillId ?? null,
    skillContentHash: params.skillContentHash ?? null,
    styleId:
      typeof params.styleId === 'string' && params.styleId.trim()
        ? params.styleId.trim()
        : 'auto',
    uploadedImageId: params.uploadedImageId || null,
    ...(params.timelineHash ? { timelineHash: params.timelineHash } : {}),
    ...(params.creativeBriefHash ? { creativeBriefHash: params.creativeBriefHash } : {}),
    ...(params.kind ? { kind: params.kind } : {}),
    ...(params.musicContentHash ? { musicContentHash: params.musicContentHash } : {}),
  };
}

export function computeInputFingerprint(params: FingerprintInputParams): string {
  const snap = buildInputSnapshot(params);
  // Exclude creativeBriefHash from fingerprint so Stage 1 outputs never retroactively mutate
  // the project key or leak across mismatched inputs.
  const { creativeBriefHash: _ignoredBriefHash, ...deterministicSnap } = snap;
  void _ignoredBriefHash;
  return stableHashString(
    JSON.stringify({
      v: CHECKPOINT_FINGERPRINT_VERSION,
      engine: 'canvas2d-code-v1',
      ...deterministicSnap,
    })
  );
}

export function createCheckpointJobId(): string {
  return `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createInitialCheckpoint(params: {
  jobId?: string;
  projectId?: string;
  fingerprintInput: FingerprintInputParams;
  modelUsed?: string;
}): GenerationCheckpoint {
  const now = new Date().toISOString();
  const inputSnapshot = buildInputSnapshot(params.fingerprintInput);
  const inputFingerprint = computeInputFingerprint(params.fingerprintInput);

  return {
    version: CHECKPOINT_VERSION,
    jobId: params.jobId || createCheckpointJobId(),
    ...(params.projectId ? { projectId: params.projectId } : {}),
    engine: 'canvas2d-code-v1',
    inputFingerprint,
    inputSnapshot,
    status: 'RUNNING',
    currentStage: 'understand',
    lastPercent: 0,
    ...(params.modelUsed ? { modelUsed: params.modelUsed } : {}),
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
    stages: {
      understand: { status: 'PENDING', attempts: 0 },
      plan: { status: 'PENDING', attempts: 0 },
      build: { status: 'PENDING', attempts: 0 },
      polish: { status: 'PENDING', attempts: 0 },
    },
  };
}

export function findFirstIncompleteStage(
  checkpoint: GenerationCheckpoint
): GenerationStageId | null {
  for (const stageId of PIPELINE_STAGE_ORDER) {
    const st = checkpoint.stages[stageId];
    if (st.status !== 'COMPLETED' && st.status !== 'SKIPPED') {
      return stageId;
    }
  }
  return null;
}

export function computeMonotonicPercent(prevPercent: number, nextPercent: number): number {
  const safePrev = Number.isFinite(prevPercent) ? prevPercent : 0;
  const safeNext = Number.isFinite(nextPercent) ? nextPercent : 0;
  return Math.max(0, Math.min(100, Math.max(safePrev, safeNext)));
}

export function classifyRetryableError(
  err: unknown,
  opts?: { stage?: GenerationStageId; callLabel?: string; model?: string; modelChain?: string[]; attempts?: number; technicalDetails?: string[] }
): CheckpointErrorInfo {
  const msg = err instanceof Error ? err.message : String(err || 'Generation failed.');
  const lower = msg.toLowerCase();

  const isAuth =
    err instanceof LlmAuthError ||
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('permission denied') ||
    /\b(401|403)\b/.test(lower);

  const isQuotaOrOverload =
    err instanceof LlmRateLimitError ||
    err instanceof LlmOverloadedError ||
    lower.includes('429') ||
    lower.includes('503') ||
    lower.includes('quota') ||
    lower.includes('overload');

  const isTimeoutOrNet =
    err instanceof LlmTimeoutError ||
    err instanceof LlmNetworkError ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('stalled') ||
    lower.includes('budget') ||
    lower.includes('failed to fetch') ||
    lower.includes('network');

  const isValidation =
    err instanceof LlmBadResponseError ||
    lower.includes('describe your video') ||
    lower.includes('paste your video script');

  const errorClass =
    err instanceof LlmError
      ? err.errorClass
      : err instanceof Error
        ? err.name || 'Error'
        : 'Error';

  return {
    errorClass,
    message: msg,
    isRetryable: isAuth ? false : isQuotaOrOverload || isTimeoutOrNet || !isValidation || Boolean(opts?.stage && opts.stage !== 'understand'),
    actionRequired: isAuth ? 'fix_key' : isQuotaOrOverload ? 'change_model' : 'none',
    stage: opts?.stage,
    callLabel: opts?.callLabel ?? (err instanceof LlmError ? err.callLabel : undefined),
    model: opts?.model ?? (err instanceof LlmError ? err.model : undefined),
    modelChain: opts?.modelChain ?? (err instanceof LlmError ? err.modelChain : undefined),
    attempts: opts?.attempts ?? (err instanceof LlmError ? err.attempts : undefined),
    technicalDetails: opts?.technicalDetails,
    timestamp: new Date().toISOString(),
  };
}

export interface CheckpointCompatibilityResult {
  compatible: boolean;
  reason?: string;
  firstIncompleteStage?: GenerationStageId | null;
  checkpoint?: GenerationCheckpoint;
}

export function validateCheckpointCompatibility(
  rawCheckpoint: unknown,
  currentInput: FingerprintInputParams & { projectId?: string },
  opts?: { allowCompleted?: boolean; allowCancelled?: boolean }
): CheckpointCompatibilityResult {
  const parsed = GenerationCheckpointSchema.safeParse(rawCheckpoint);
  if (!parsed.success) {
    return {
      compatible: false,
      reason: 'Saved checkpoint data was corrupted or from an older format — starting fresh.',
    };
  }

  const cp = parsed.data as GenerationCheckpoint;

  if (cp.status === 'COMPLETED' && !opts?.allowCompleted) {
    return {
      compatible: false,
      reason: 'Previous generation already completed — starting a fresh generation.',
    };
  }

  if (cp.status === 'CANCELLED' && !opts?.allowCancelled) {
    return {
      compatible: false,
      reason: 'Previous generation was cancelled — starting fresh.',
    };
  }

  if (currentInput.projectId && cp.projectId && currentInput.projectId !== cp.projectId) {
    return {
      compatible: false,
      reason: 'Switched to a different project — starting fresh.',
    };
  }

  const curSnap = buildInputSnapshot(currentInput);
  const prevSnap = cp.inputSnapshot;

  if (prevSnap.inputMode !== curSnap.inputMode) {
    return {
      compatible: false,
      reason: 'Input mode changed between Describe and Script — starting fresh.',
    };
  }
  if (prevSnap.activeRawTextHash !== curSnap.activeRawTextHash) {
    return {
      compatible: false,
      reason:
        curSnap.inputMode === 'script'
          ? 'Your script changed since the last attempt — starting fresh.'
          : 'Your description changed since the last attempt — starting fresh.',
    };
  }
  if (prevSnap.title !== curSnap.title) {
    return {
      compatible: false,
      reason: 'Project title changed since the last attempt — starting fresh.',
    };
  }
  if ((prevSnap.skillId ?? null) !== (curSnap.skillId ?? null) || (prevSnap.skillContentHash ?? null) !== (curSnap.skillContentHash ?? null)) {
    return {
      compatible: false,
      reason: 'Selected Skill changed or updated — starting fresh.',
    };
  }
  if ((prevSnap.styleId ?? 'auto') !== (curSnap.styleId ?? 'auto')) {
    return {
      compatible: false,
      reason: 'Selected Style changed — starting fresh.',
    };
  }
  if ((prevSnap.lookSetting ?? 'auto') !== (curSnap.lookSetting ?? 'auto')) {
    return {
      compatible: false,
      reason: 'Look setting changed — starting fresh.',
    };
  }
  if (prevSnap.aspect !== curSnap.aspect) {
    return {
      compatible: false,
      reason: 'Video format (aspect ratio) changed — starting fresh.',
    };
  }
  if (
    prevSnap.duration !== curSnap.duration ||
    prevSnap.customDurationSeconds !== curSnap.customDurationSeconds
  ) {
    return {
      compatible: false,
      reason: 'Video length changed — starting fresh.',
    };
  }
  if (prevSnap.resolution !== curSnap.resolution || prevSnap.fps !== curSnap.fps) {
    return {
      compatible: false,
      reason: 'Export resolution or FPS changed — starting fresh.',
    };
  }
  if (prevSnap.qualityMode !== curSnap.qualityMode) {
    return {
      compatible: false,
      reason: 'Quality mode changed between Fast and Best — starting fresh.',
    };
  }
  if ((prevSnap.uploadedImageId ?? null) !== (curSnap.uploadedImageId ?? null)) {
    return {
      compatible: false,
      reason: 'Attached reference image changed — starting fresh.',
    };
  }
  if ((prevSnap.timelineHash ?? null) !== (curSnap.timelineHash ?? null)) {
    return {
      compatible: false,
      reason: 'Voice timing changed since the last attempt — starting fresh.',
    };
  }
  if (prevSnap.inputScopeHash && curSnap.inputScopeHash && prevSnap.inputScopeHash !== curSnap.inputScopeHash) {
    return {
      compatible: false,
      reason: 'Project topic or settings changed — starting fresh.',
    };
  }
  if (
    curSnap.creativeBriefHash &&
    prevSnap.creativeBriefHash &&
    prevSnap.creativeBriefHash !== curSnap.creativeBriefHash
  ) {
    return {
      compatible: false,
      reason: 'Extracted creative brief changed since the last attempt — starting fresh.',
    };
  }

  const expectedFingerprint = computeInputFingerprint(currentInput);
  if (cp.inputFingerprint !== expectedFingerprint) {
    return {
      compatible: false,
      reason: 'Project settings changed since the last attempt — starting fresh.',
    };
  }

  // Validate integrity of completed stage outputs so corrupted partial artifacts are never silently reused.
  if (cp.stages.understand.status === 'COMPLETED' && !cp.stages.understand.output?.analysis) {
    return {
      compatible: false,
      reason: 'Saved analysis output was incomplete — starting fresh.',
    };
  }
  if (
    cp.stages.plan.status === 'COMPLETED' &&
    (!cp.stages.plan.output?.creativePlan ||
      cp.stages.plan.output.creativePlan.scenes.length === 0)
  ) {
    return {
      compatible: false,
      reason: 'Saved video plan output was incomplete — starting fresh.',
    };
  }
  if (cp.stages.build.status === 'COMPLETED') {
    const verifiedCode = cp.stages.build.output?.verifiedCode;
    if (!verifiedCode || !validateGeneratedVideoCode(verifiedCode).ok) {
      return {
        compatible: false,
        reason: 'Saved scene code failed verification — starting fresh.',
      };
    }
  }
  if (cp.stages.polish.status === 'COMPLETED') {
    const polishedVideo = cp.stages.polish.output?.videoCode;
    if (!polishedVideo || !validateGeneratedVideoCode(polishedVideo.code).ok) {
      return {
        compatible: false,
        reason: 'Saved polished video code failed verification — starting fresh.',
      };
    }
  }

  // Ensure monotonic stage order invariant (later stage cannot be COMPLETED if an earlier required stage is PENDING/FAILED)
  let seenIncomplete = false;
  for (const stageId of PIPELINE_STAGE_ORDER) {
    const st = cp.stages[stageId];
    if (seenIncomplete && st.status === 'COMPLETED') {
      return {
        compatible: false,
        reason: `Checkpoint stage order was inconsistent at ${stageId} — starting fresh.`,
      };
    }
    if (st.status !== 'COMPLETED' && st.status !== 'SKIPPED') {
      seenIncomplete = true;
    }
  }

  return {
    compatible: true,
    checkpoint: cp,
    firstIncompleteStage: findFirstIncompleteStage(cp),
  };
}

/**
 * Strip any accidental secret fields before persisting checkpoints to device storage.
 */
export function sanitizeCheckpointForPersistence(
  checkpoint: GenerationCheckpoint
): GenerationCheckpoint {
  const clone = JSON.parse(JSON.stringify(checkpoint)) as Record<string, unknown>;
  delete clone.apiKey;
  delete clone.geminiApiKey;
  return clone as unknown as GenerationCheckpoint;
}

export function createMemoryCheckpointStore(
  backingStore: Map<string, string> = new Map()
): CheckpointPersistenceAdapter {
  return {
    async save(checkpoint) {
      const clean = sanitizeCheckpointForPersistence(checkpoint);
      backingStore.set(clean.jobId, JSON.stringify(clean));
    },
    async load(jobId) {
      const raw = backingStore.get(jobId);
      if (!raw) return null;
      try {
        const parsed = GenerationCheckpointSchema.safeParse(JSON.parse(raw));
        return parsed.success ? (parsed.data as GenerationCheckpoint) : null;
      } catch {
        return null;
      }
    },
    async loadLatest() {
      let latest: GenerationCheckpoint | null = null;
      for (const raw of backingStore.values()) {
        try {
          const parsed = GenerationCheckpointSchema.safeParse(JSON.parse(raw));
          if (!parsed.success) continue;
          const cp = parsed.data as GenerationCheckpoint;
          if (!latest || cp.updatedAt.localeCompare(latest.updatedAt) > 0) {
            latest = cp;
          }
        } catch {
          // Ignore malformed row
        }
      }
      return latest;
    },
    async remove(jobId) {
      backingStore.delete(jobId);
    },
  };
}

export function saveActiveCheckpointRef(ref: ActiveCheckpointRef): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ACTIVE_CHECKPOINT_REF_STORAGE_KEY, JSON.stringify(ref));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveCheckpointRef(): ActiveCheckpointRef | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_CHECKPOINT_REF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveCheckpointRef>;
    if (typeof parsed.jobId !== 'string' || !parsed.jobId) return null;
    return {
      jobId: parsed.jobId,
      ...(typeof parsed.projectId === 'string' ? { projectId: parsed.projectId } : {}),
      inputFingerprint: typeof parsed.inputFingerprint === 'string' ? parsed.inputFingerprint : '',
      status:
        parsed.status === 'RUNNING' ||
        parsed.status === 'FAILED' ||
        parsed.status === 'COMPLETED' ||
        parsed.status === 'CANCELLED'
          ? parsed.status
          : 'IDLE',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function clearActiveCheckpointRef(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(ACTIVE_CHECKPOINT_REF_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
