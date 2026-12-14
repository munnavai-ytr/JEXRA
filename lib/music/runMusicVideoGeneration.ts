import {
  buildInputSnapshot,
  CHECKPOINT_VERSION,
  computeInputFingerprint,
  saveActiveCheckpointRef,
  type FingerprintInputParams,
  type GenerationCheckpoint,
} from '@/lib/codeVideo/checkpoint';
import {
  loadGenerationCheckpoint,
  saveGenerationCheckpoint,
} from '@/lib/cryptoVault';
import {
  directMusicVideo,
  type MusicDirectorContext,
} from '@/lib/music/musicDirector';
import { auditAndAutoCorrectMusicPlan } from '@/lib/music/planQuality';
import type {
  BeatMultiplier,
  LyricLineTiming,
  MusicAnalysis,
  MusicLyricLanguage,
  MusicRatio,
  MusicSceneVisualSummary,
  MusicTrackData,
  MusicVideoPlan,
  UploadedPictureData,
} from '@/lib/music/types';
import { createSurfaceCanvas } from '@/lib/musicRender/effects';
import { get2dContext } from '@/lib/musicRender/canvasUtil';
import { ensureMusicRendererFontsLoaded } from '@/lib/musicRender/fonts';
import { createMusicRenderer } from '@/lib/musicRender/renderer';
import {
  resetImageProviderSessionState,
  resolveSceneVisuals,
  type ImageFetchFn,
  type ResolveSceneVisualsResult,
} from '@/services/images/imageProvider';

export const MUSIC_VIDEO_GEN_STAGES = [
  { id: 'listen', label: 'Listening to your music' },
  { id: 'direct', label: 'Directing scenes & look' },
  { id: 'visuals', label: 'Creating visuals' },
  { id: 'build', label: 'Building video renderer' },
  { id: 'polish', label: 'Finalizing preview' },
] as const;

export type MusicVideoGenStageId = (typeof MUSIC_VIDEO_GEN_STAGES)[number]['id'];

export function getMusicPreviewDimensions(
  ratio: MusicRatio,
  lowEndMode: boolean
): { width: number; height: number } {
  if (ratio === '16:9') {
    return lowEndMode ? { width: 768, height: 432 } : { width: 960, height: 540 };
  }
  return lowEndMode ? { width: 432, height: 768 } : { width: 540, height: 960 };
}

export function countDistinctAiScenes(plan: MusicVideoPlan): number {
  const unique = new Set<string>();
  for (const scene of plan.scenes) {
    if (scene.imageSource.startsWith('upload:')) continue;
    unique.add(scene.imagePrompt.trim().replace(/\s+/g, ' ').toLowerCase());
  }
  return unique.size;
}

export function buildMusicFingerprintParams(params: {
  title: string;
  rawDescribeText: string;
  track: MusicTrackData;
  ratio: MusicRatio;
  lengthMode: 'auto' | 'custom';
  customDurationSeconds: number;
  lowEndMode: boolean;
}): FingerprintInputParams {
  const effectiveLenSec =
    params.lengthMode === 'auto'
      ? Math.max(5, Math.round(params.track.duration))
      : Math.max(5, Math.round(params.customDurationSeconds));

  return {
    title: params.title || params.track.fileName,
    inputMode: 'describe',
    activeRawText: params.rawDescribeText || '',
    aspect: params.ratio,
    duration: params.lengthMode === 'auto' ? 'auto' : 'custom',
    customDurationSeconds: effectiveLenSec,
    resolution: params.lowEndMode ? '480p' : '720p',
    fps: params.lowEndMode ? 24 : 30,
    qualityMode: 'fast',
    kind: 'music',
    musicContentHash: params.track.contentHash,
  };
}

export function createMusicCheckpointPayload(params: {
  jobId: string;
  projectId?: string;
  fingerprintInput: FingerprintInputParams;
  status: GenerationCheckpoint['status'];
  lastPercent: number;
  modelUsed?: string;
  musicPlan?: MusicVideoPlan;
  musicSceneVisuals?: MusicSceneVisualSummary[];
}): GenerationCheckpoint {
  const now = new Date().toISOString();
  const inputSnapshot = buildInputSnapshot(params.fingerprintInput);
  const inputFingerprint = computeInputFingerprint(params.fingerprintInput);

  return {
    version: CHECKPOINT_VERSION,
    jobId: params.jobId,
    ...(params.projectId ? { projectId: params.projectId } : {}),
    engine: 'canvas2d-code-v1',
    inputFingerprint,
    inputSnapshot,
    status: params.status,
    currentStage: null,
    lastPercent: Math.max(0, Math.min(100, Math.round(params.lastPercent))),
    ...(params.modelUsed ? { modelUsed: params.modelUsed } : {}),
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
    ...(params.status === 'COMPLETED' ? { completedAt: now } : {}),
    stages: {
      understand: { status: 'SKIPPED', attempts: 0 },
      plan: { status: 'SKIPPED', attempts: 0 },
      build: { status: 'SKIPPED', attempts: 0 },
      polish: { status: 'SKIPPED', attempts: 0 },
    },
    ...(params.musicPlan ? { musicPlan: params.musicPlan } : {}),
    ...(params.musicSceneVisuals && params.musicSceneVisuals.length > 0
      ? { musicSceneVisuals: params.musicSceneVisuals }
      : {}),
  };
}

export async function saveMusicGenerationCheckpoint(params: {
  jobId: string;
  projectId?: string;
  fingerprintInput: FingerprintInputParams;
  status: GenerationCheckpoint['status'];
  lastPercent: number;
  modelUsed?: string;
  musicPlan?: MusicVideoPlan;
  musicSceneVisuals?: MusicSceneVisualSummary[];
}): Promise<void> {
  const cp = createMusicCheckpointPayload(params);
  await saveGenerationCheckpoint(cp).catch(() => undefined);
  saveActiveCheckpointRef({
    jobId: cp.jobId,
    ...(cp.projectId ? { projectId: cp.projectId } : {}),
    inputFingerprint: cp.inputFingerprint,
    status: cp.status,
    updatedAt: cp.updatedAt,
  });
}

export async function loadCompatibleMusicCheckpoint(params: {
  jobId: string;
  fingerprintInput: FingerprintInputParams;
}): Promise<GenerationCheckpoint | null> {
  const expectedFp = computeInputFingerprint(params.fingerprintInput);
  const saved = await loadGenerationCheckpoint(params.jobId).catch(() => null);
  if (!saved) return null;
  if (saved.inputFingerprint !== expectedFp) return null;
  if (!saved.musicPlan) return null;
  return saved;
}

export async function directOrResumeMusicPlan(params: {
  jobId: string;
  projectId?: string;
  fingerprintInput: FingerprintInputParams;
  directorCtx: MusicDirectorContext;
  existingPlan?: MusicVideoPlan | null;
  existingSummaries?: MusicSceneVisualSummary[];
  forceNewPlan?: boolean;
  model?: string;
  signal?: AbortSignal;
}): Promise<{
  plan: MusicVideoPlan;
  usedFallback: boolean;
  resumedFromCheckpoint: boolean;
  existingSummaries?: MusicSceneVisualSummary[];
  modelUsed?: string;
  notice?: string;
  qualityLogLine?: string;
}> {
  if (params.existingPlan && !params.forceNewPlan) {
    const audited = auditAndAutoCorrectMusicPlan({
      plan: params.existingPlan,
      ctx: params.directorCtx,
    });
    return {
      plan: audited.plan,
      usedFallback: false,
      resumedFromCheckpoint: true,
      existingSummaries: params.existingSummaries,
      qualityLogLine: audited.runLogLine,
    };
  }

  if (!params.forceNewPlan) {
    const saved = await loadCompatibleMusicCheckpoint({
      jobId: params.jobId,
      fingerprintInput: params.fingerprintInput,
    });
    if (saved?.musicPlan) {
      return {
        plan: saved.musicPlan,
        usedFallback: false,
        resumedFromCheckpoint: true,
        existingSummaries: saved.musicSceneVisuals ?? params.existingSummaries,
        modelUsed: saved.modelUsed,
      };
    }
  }

  const res = await directMusicVideo(params.directorCtx, {
    model: params.model,
    signal: params.signal,
  });

  const audited = auditAndAutoCorrectMusicPlan({
    plan: res.plan,
    ctx: params.directorCtx,
    samplePixels: true,
  });

  await saveMusicGenerationCheckpoint({
    jobId: params.jobId,
    projectId: params.projectId,
    fingerprintInput: params.fingerprintInput,
    status: 'RUNNING',
    lastPercent: 35,
    modelUsed: res.modelUsed,
    musicPlan: audited.plan,
    musicSceneVisuals: params.existingSummaries,
  });

  return {
    plan: audited.plan,
    usedFallback: res.usedFallback,
    resumedFromCheckpoint: false,
    existingSummaries: params.existingSummaries,
    modelUsed: res.modelUsed,
    notice: res.notice,
    qualityLogLine: audited.runLogLine,
  };
}

export interface WarmupBenchResult {
  framesWarmed: number;
  avgFrameMs: number;
  maxFrameMs: number;
}

export async function resolveVisualsAndWarmup(params: {
  plan: MusicVideoPlan;
  analysis: MusicAnalysis;
  beatMultiplier: BeatMultiplier;
  lyricTiming: LyricLineTiming[];
  lyricLanguage: MusicLyricLanguage;
  ratio: MusicRatio;
  durationSec: number;
  lowEndMode: boolean;
  preferProceduralOnly: boolean;
  existingSummaries?: MusicSceneVisualSummary[];
  apiKeyOverride?: string | null;
  fetchFn?: ImageFetchFn;
  signal?: AbortSignal;
  onVisualProgress?: (completed: number, total: number, lastSceneId: string) => void;
  onStageBuildStart?: () => void;
}): Promise<{
  resolved: ResolveSceneVisualsResult;
  bench: WarmupBenchResult;
}> {
  const dims = getMusicPreviewDimensions(params.ratio, params.lowEndMode);

  // Start every video generation run with fresh image-provider state so one
  // run's billing/quota error never silently locks subsequent videos.
  resetImageProviderSessionState();

  const resolved = await resolveSceneVisuals({
    plan: params.plan,
    ratio: params.ratio,
    width: dims.width,
    height: dims.height,
    preferProceduralOnly: params.preferProceduralOnly,
    skipProceduralSurface: true,
    existingSummaries: params.existingSummaries,
    apiKeyOverride: params.apiKeyOverride,
    fetchFn: params.fetchFn,
    signal: params.signal,
    onProgress: params.onVisualProgress,
  });

  params.onStageBuildStart?.();

  await ensureMusicRendererFontsLoaded();

  const surface = createSurfaceCanvas(dims.width, dims.height);
  const ctx = get2dContext(surface, { alpha: false });

  const renderer = createMusicRenderer({
    plan: params.plan,
    analysis: params.analysis,
    beatMultiplier: params.beatMultiplier,
    lyricTiming: params.lyricTiming,
    lyricLanguage: params.lyricLanguage,
    width: dims.width,
    height: dims.height,
    visualsMap: resolved.visualsMap,
    lowEndMode: params.lowEndMode,
    durationOverrideSec: params.durationSec,
  });

  const warmFrameCount = 30;
  try {
    if (ctx) {
      const dur = Math.max(1.5, renderer.getDuration());
      for (let i = 0; i < warmFrameCount; i++) {
        if (params.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const t = (i / Math.max(1, warmFrameCount - 1)) * Math.max(0.1, dur - 0.05);
        renderer.renderFrame(ctx, t);
      }
    }
    const metrics = renderer.getMetrics();
    return {
      resolved,
      bench: {
        framesWarmed: metrics.framesRendered,
        avgFrameMs: metrics.avgFrameMs,
        maxFrameMs: metrics.maxFrameMs,
      },
    };
  } finally {
    renderer.dispose();
  }
}

export function buildMusicDirectorContextFromInputs(params: {
  durationSec: number;
  analysis: MusicAnalysis;
  beatMultiplier: BeatMultiplier;
  lyricTiming: LyricLineTiming[];
  lyricLines: string[];
  language: MusicLyricLanguage;
  direction: string;
  ratio: MusicRatio;
  uploadedPictures: UploadedPictureData[];
  projectId?: string;
  paletteSeedSalt?: string;
  lookSeedSalt?: string;
}): MusicDirectorContext {
  return {
    durationSec: params.durationSec,
    analysis: params.analysis,
    beatMultiplier: params.beatMultiplier,
    lyricTiming: params.lyricTiming,
    lyricLines: params.lyricLines,
    language: params.language,
    direction: params.direction,
    ratio: params.ratio,
    uploadedPictures: params.uploadedPictures,
    ...(params.projectId ? { projectId: params.projectId } : {}),
    ...(params.paletteSeedSalt ? { paletteSeedSalt: params.paletteSeedSalt } : {}),
    ...(params.lookSeedSalt ? { lookSeedSalt: params.lookSeedSalt } : {}),
  };
}
