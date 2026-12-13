import { analyzeEngineInput } from '@/lib/engine/analysis';
import { buildSmartFallbackDocument } from '@/lib/engine/fallback';
import {
  pickNonRepeatingLook,
  rememberLookUsed,
} from '@/lib/engine/looks';
import { SceneDocument } from '@/lib/sceneSchema';
import { LlmProvider } from '@/lib/llm/provider';
import {
  AspectRatio,
  ContentInputMode,
  DirectorNotes,
  DirectorTreatment,
  DurationPreset,
  GeminiModel,
  LookPreference,
  ProjectMode,
  ProjectSkillBriefSummary,
  SkillRecord,
  ToastItem,
  VideoResolution,
} from '@/lib/types';
import {
  formatStyleCardDirectionBlock,
  type StyleCard,
} from '@/lib/styles';
import { useAppStore } from '@/store/useAppStore';
import { GeminiStreamTransport, ReportAccumulator } from './reliableGemini';
import { SkillSectionsLoader } from './skillDirector';
import type {
  CheckpointPersistenceAdapter,
  DirectorStageId,
  GenerationCheckpoint,
  GenerationStageId,
} from '@/lib/codeVideo/checkpoint';
import type { DirectorStageSummaries } from '@/lib/types';
import type { VoiceTimeline } from '@/lib/sync/voiceTimeline';
import type { ThreeCapabilityResult } from '@/lib/three/capability';
import type { CreativeBrief } from './creativeBrief';

export type GenerationStage = 'idle' | 'plan' | 'scenes' | 'preview' | 'voice' | 'error';

export interface GenerationProgress {
  stage: GenerationStage;
  stageLabel?: string;
  message: string;
  percent: number;
  currentScene?: number;
  totalScenes?: number;
  modelUsed?: string;
  estimatedRemainingSec?: number;
  checkpointStage?: GenerationStageId;
  completedStages?: GenerationStageId[];
  resumedFromStage?: GenerationStageId | null;
  directorStage?: DirectorStageId;
  stageSummaries?: DirectorStageSummaries;
  subStatus?: string;
  renderMode?: '2d' | '3d';
}

export interface VideoPlan {
  title: string;
  language: string;
  targetDuration: number;
  sceneCount: number;
  describeNarrations?: string[];
  timeline?: VoiceTimeline;
  creativeBrief?: CreativeBrief;
  treatment?: DirectorTreatment;
  renderMode?: '2d' | '3d';
  directorNotes?: DirectorNotes;
}

export interface SkillGenerationSelection {
  skill: SkillRecord;
  loadSections?: SkillSectionsLoader;
}

export interface SkillPolishMeta {
  skillId: string;
  skillNameSnapshot: string;
  skillContentHash: string;
  skillBrief?: ProjectSkillBriefSummary;
  originalInputText: string;
  polishedInputText: string;
  applied: boolean;
  fallbackReason?: string;
}

export interface GenerateVideoInput {
  title: string;
  mode: ProjectMode;
  inputMode?: ContentInputMode;
  inputContent?: string;
  promptText: string;
  scriptText: string;
  uploadedFileName?: string;
  uploadedFileType?: 'text' | 'image' | null;
  uploadedImageId?: string;
  uploadedTextContent?: string;
  aspect: AspectRatio;
  duration: DurationPreset;
  customDurationSeconds?: number;
  resolution: VideoResolution;
  model?: string;
  skill?: SkillGenerationSelection | null;
  styleCard?: StyleCard | null;
  styleDirectionBlock?: string;
  lowEndMode?: boolean;
  lookSetting?: LookPreference;
  threeCapability?: ThreeCapabilityResult | null;
  lowMemoryHint?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: GenerationProgress) => void;
  onToast?: (toast: Omit<ToastItem, 'id'>) => void;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
  availableModels?: GeminiModel[];
  backupEnabled?: boolean;
  fallbackOrder?: string[];
  suppressSwitchToast?: boolean;
  deadlineOverrideMs?: number;
  projectId?: string;
  checkpointStore?: CheckpointPersistenceAdapter;
  resumeCheckpoint?: GenerationCheckpoint | null;
  forceRestart?: boolean;
  modelSwitched?: boolean;
  onCheckpointUpdate?: (checkpoint: GenerationCheckpoint) => void;
  onCheckpointInvalidated?: (reason: string) => void;
  timeline?: VoiceTimeline;
  voiceDurationSec?: number;
  voiceEnabled?: boolean;
  creativeBriefMode?: 'auto' | 'ai' | 'fallback_only' | 'off';
}

export function appendStyleDirectionNotes(
  baseNotes: string,
  styleCard?: StyleCard | null
): string {
  if (!styleCard) return baseNotes;
  const block = formatStyleCardDirectionBlock(styleCard);
  if (!block) return baseNotes;
  return baseNotes ? `${baseNotes}\n\n${block}` : block;
}

export function normalizeAndIsolateVideoInput(
  input: Pick<
    GenerateVideoInput,
    | 'mode'
    | 'inputMode'
    | 'inputContent'
    | 'promptText'
    | 'scriptText'
    | 'uploadedTextContent'
    | 'uploadedFileType'
  >
): {
  resolvedMode: ProjectMode;
  resolvedInputMode: ContentInputMode;
  activeRawText: string;
  promptText: string;
  scriptText: string;
  uploadedTextContent: string;
} {
  const resolvedMode: ProjectMode =
    input.inputMode === 'script'
      ? 'script'
      : input.inputMode === 'describe'
        ? 'idea'
        : input.mode;

  if (resolvedMode === 'script') {
    const scriptText = input.inputContent ?? input.scriptText ?? '';
    return {
      resolvedMode: 'script',
      resolvedInputMode: 'script',
      activeRawText: scriptText,
      promptText: '',
      scriptText,
      uploadedTextContent: '',
    };
  }

  if (resolvedMode === 'upload') {
    const uploadedTextContent =
      input.inputContent ?? input.uploadedTextContent ?? input.promptText ?? '';
    return {
      resolvedMode: 'upload',
      resolvedInputMode: input.uploadedFileType === 'text' ? 'script' : 'describe',
      activeRawText: uploadedTextContent,
      promptText: '',
      scriptText: '',
      uploadedTextContent,
    };
  }

  const promptText = input.inputContent ?? input.promptText ?? '';
  return {
    resolvedMode: 'idea',
    resolvedInputMode: 'describe',
    activeRawText: promptText,
    promptText,
    scriptText: '',
    uploadedTextContent: '',
  };
}


export async function generateBasicFallbackProject(
  input: Pick<
    GenerateVideoInput,
    | 'title'
    | 'mode'
    | 'inputMode'
    | 'inputContent'
    | 'promptText'
    | 'scriptText'
    | 'uploadedFileType'
    | 'uploadedTextContent'
    | 'aspect'
    | 'duration'
    | 'customDurationSeconds'
    | 'resolution'
  >
): Promise<{ sceneDoc: SceneDocument; plan: VideoPlan; modelUsed: string }> {
  const isolated = normalizeAndIsolateVideoInput(input);
  const analysis = analyzeEngineInput({
    ...input,
    mode: isolated.resolvedMode,
    inputMode: isolated.resolvedInputMode,
    promptText: isolated.promptText,
    scriptText: isolated.scriptText,
    uploadedTextContent: isolated.uploadedTextContent,
  });
  const chosenFallbackLook = pickNonRepeatingLook(undefined, analysis.sourceText);
  const sceneDoc = await buildSmartFallbackDocument({
    title: input.title,
    analysis,
    aspect: input.aspect,
    resolution: input.resolution,
    lookId: chosenFallbackLook,
  });
  rememberLookUsed(chosenFallbackLook);

  const report = new ReportAccumulator();
  report.modelUsed = 'smart-fallback';
  report.fallbackUsed = true;
  report.fallbackReason = 'Created basic local version by user choice';
  report.requestedDurationSec = analysis.targetSeconds;
  report.actualDurationSec = sceneDoc.meta.totalDuration;
  report.shotsPlannedCount = analysis.shotCount;
  report.shotsKeptCount = sceneDoc.scenes.length;
  for (const s of sceneDoc.scenes) {
    const k = s.kind || 'statement';
    report.shotsPerKind[k] = (report.shotsPerKind[k] ?? 0) + 1;
  }
  useAppStore.getState().setLastGenerationReport(report.toReport());

  return {
    sceneDoc,
    plan: {
      title: sceneDoc.meta.title,
      language: sceneDoc.meta.language,
      targetDuration: sceneDoc.meta.totalDuration,
      sceneCount: sceneDoc.scenes.length,
    },
    modelUsed: 'smart-fallback',
  };
}

export async function runCodeToVideoStudioEngine(input: GenerateVideoInput) {
  const { runCodeToVideoEngine } = await import('./codeGenerator');
  const storeState = useAppStore.getState();
  const storeSettings = storeState.settings;
  const qualityMode =
    storeSettings.quality === 'best' || storeSettings.reviewWithAi ? 'best' : 'fast';
  const lowEndMode = input.lowEndMode ?? storeSettings.lowEndMode;
  const fps = lowEndMode ? 24 : storeSettings.defaultFps;
  const styleDirectionBlock = input.styleCard
    ? formatStyleCardDirectionBlock(input.styleCard)
    : undefined;

  return runCodeToVideoEngine(
    {
      ...input,
      lookSetting: input.lookSetting ?? storeState.draft.lookSetting ?? 'auto',
      ...(styleDirectionBlock ? { styleDirectionBlock } : {}),
      availableModels: input.availableModels ?? storeState.models,
      backupEnabled: input.backupEnabled ?? storeSettings.backupEnabled,
      fallbackOrder: input.fallbackOrder ?? storeSettings.fallbackOrder,
      lowEndMode,
    },
    {
      qualityMode,
      fps,
      availableModels: input.availableModels ?? storeState.models,
    }
  );
}

export { editGeneratedVideoCode, enforceVoiceDurationCap } from './codeGenerator';

