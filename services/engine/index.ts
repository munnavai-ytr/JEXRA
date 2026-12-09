import { analyzeEngineInput } from '@/lib/engine/analysis';
import { guardAndRepairBlueprint } from '@/lib/engine/contentGuard';
import { editBlueprintShots } from '@/lib/engine/editor';
import { verifyAndRepairFactCoverage } from '@/lib/engine/factCoverage';
import { buildSmartFallbackDocument } from '@/lib/engine/fallback';
import { getLabels } from '@/lib/engine/labels';
import { compileShotToScene } from '@/lib/engine/layout';
import {
  fontForLanguageAndLook,
  LookId,
  pickNonRepeatingLook,
  rememberLookUsed,
  resolveLook,
} from '@/lib/engine/looks';
import { inspectSceneQuality, runQualityPass } from '@/lib/engine/quality';
import {
  ArtElement,
  BlueprintDocument,
  BlueprintShot,
  SceneTreeNode,
} from '@/lib/engine/types';
import {
  getDimensionsForAspect,
  normalizeAndClampScene,
  normalizeAndClampSceneDocument,
  SceneDocument,
  SceneDocumentSchema,
  SceneItem,
} from '@/lib/sceneSchema';
import { LlmProvider } from '@/lib/llm/provider';
import { resolveProvider } from './reliableGemini';
import {
  AspectRatio,
  ContentInputMode,
  DurationPreset,
  GeminiModel,
  ProjectMode,
  ProjectSkillBriefSummary,
  SkillRecord,
  ToastItem,
  VideoResolution,
} from '@/lib/types';
import {
  formatDirectionNotesForBlueprint,
  validateLookHint,
} from '@/lib/engine/skillDirectorGuards';
import {
  formatStyleCardDirectionBlock,
  type StyleCard,
} from '@/lib/styles';
import { useAppStore } from '@/store/useAppStore';
import { generateBlueprint, regenerateSingleShotBlueprint, sanitizeBlueprintShot } from './blueprint';
import { resolveBlueprintArt } from './illustrator';
import { GeminiStreamTransport, GlobalDeadline, ReportAccumulator } from './reliableGemini';
import { reviewRenderedVideoWithAi } from './reviewer';
import { runSkillDirector, SkillSectionsLoader } from './skillDirector';
import type {
  CheckpointPersistenceAdapter,
  GenerationCheckpoint,
  GenerationStageId,
} from '@/lib/codeVideo/checkpoint';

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
}

export interface VideoPlan {
  title: string;
  language: string;
  targetDuration: number;
  sceneCount: number;
  describeNarrations?: string[];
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

export async function compileAndPolishBlueprint(params: {
  blueprint: BlueprintDocument;
  aspect: AspectRatio;
  resolution: VideoResolution;
  targetSeconds: number;
  artMap?: Map<string, ArtElement[]>;
  report?: ReportAccumulator;
}): Promise<{ sceneDoc: SceneDocument; qualityFixes: number; editedShots: BlueprintShot[] }> {
  const { blueprint, aspect, resolution, targetSeconds } = params;
  const look = resolveLook(blueprint.look, blueprint.accent);
  const { width, height } = getDimensionsForAspect(aspect, resolution);
  const usedComponents: Record<string, number> = {};

  const tEdit0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const edited = editBlueprintShots({
    shots: blueprint.shots,
    targetSeconds,
    look,
    aspect,
    width,
    height,
    language: blueprint.lang,
    artMap: params.artMap,
    usedComponents,
  });
  if (params.report) {
    params.report.recordStageTime(
      'editor',
      (typeof performance !== 'undefined' ? performance.now() : 0) - tEdit0
    );
    params.report.look = look.id;
    params.report.textOnlyBeforePercent = edited.textOnlyBeforePercent;
    params.report.textOnlyAfterPercent = edited.textOnlyAfterPercent;
    params.report.requestedDurationSec = targetSeconds;
    if (params.report.shotsPlannedCount === undefined) {
      params.report.shotsPlannedCount = blueprint.shots.length;
    }
    params.report.wordBudgetTrims += edited.wordBudgetTrims;
    params.report.lengthDropsCount += edited.lengthDropsCount;
    for (const w of edited.lengthWarnings) {
      params.report.addWarning(w);
    }
  }

  const totalDur = Number(edited.scenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2));
  const rawDoc: SceneDocument = {
    meta: {
      title: blueprint.t || getLabels(blueprint.lang).untitledVideo,
      aspect,
      width,
      height,
      fps: 30,
      totalDuration: Math.max(1, totalDur),
      language: blueprint.lang || 'en',
      palette: [look.bg[0], look.accent, look.accent2, look.text],
      fontFamily: fontForLanguageAndLook(blueprint.lang || 'en', look),
      look: look.id,
      ...(blueprint.brief ? { brief: blueprint.brief } : {}),
      ...(params.report?.factsCoveredPct !== undefined
        ? { factsCoveredPct: params.report.factsCoveredPct }
        : {}),
    },
    scenes: edited.scenes,
  };

  const tQual0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const quality = await runQualityPass({
    shots: edited.shots,
    scenes: rawDoc.scenes,
    meta: rawDoc.meta,
    look,
    aspect,
    width,
    height,
    language: blueprint.lang || 'en',
    targetSeconds,
    artMap: params.artMap,
    usedComponents,
  });
  if (params.report) {
    params.report.recordStageTime(
      'quality',
      (typeof performance !== 'undefined' ? performance.now() : 0) - tQual0
    );
    params.report.qualityFixes += quality.qualityFixes;
    params.report.staticFixes += quality.staticFixes;
    params.report.componentsUsed = { ...usedComponents };
  }

  const normalized = normalizeAndClampSceneDocument(
    SceneDocumentSchema.parse({
      meta: rawDoc.meta,
      scenes: quality.scenes,
    }),
    aspect,
    resolution
  );

  if (params.report) {
    params.report.actualDurationSec = normalized.meta.totalDuration;
    params.report.shotsKeptCount = normalized.scenes.length;
  }

  return { sceneDoc: normalized, qualityFixes: quality.qualityFixes, editedShots: edited.shots };
}

export async function runStudioEngine(
  input: GenerateVideoInput
): Promise<{
  sceneDoc: SceneDocument;
  plan: VideoPlan;
  modelUsed: string;
  polishMeta?: SkillPolishMeta;
}> {
  const provider = resolveProvider(input.provider, input.transport);
  const storeState = useAppStore.getState();
  const storeSettings = storeState.settings;
  const qualityMode =
    storeSettings.quality === 'best' || storeSettings.reviewWithAi ? 'best' : 'fast';

  const report = new ReportAccumulator();
  report.qualityMode = qualityMode;
  const resolvedInitialModel = await provider.resolveModel(input.model);
  report.setRequestedModel(resolvedInitialModel);

  let deadline = input.deadlineOverrideMs
    ? new GlobalDeadline(input.deadlineOverrideMs)
    : GlobalDeadline.forTargetSeconds(
        input.duration === '60s'
          ? 60
          : input.duration === 'custom'
            ? input.customDurationSeconds || 45
            : 45
      );
  report.deadlineMs = deadline.budgetMs;

  const isolated = normalizeAndIsolateVideoInput(input);
  const activeRawText = isolated.activeRawText;

  if (!activeRawText.trim() && !(isolated.resolvedMode === 'upload' && input.uploadedImageId)) {
    throw new Error(
      isolated.resolvedMode === 'script'
        ? 'Paste your video script before generating.'
        : 'Describe your video idea before generating.'
    );
  }

  // Strip raw skill object and inactive mode fields before any downstream stage can see them
  const workingInput: GenerateVideoInput = {
    ...input,
    mode: isolated.resolvedMode,
    inputMode: isolated.resolvedInputMode,
    promptText: isolated.promptText,
    scriptText: isolated.scriptText,
    uploadedTextContent: isolated.uploadedTextContent,
    skill: undefined,
  };

  let polishMeta: SkillPolishMeta | undefined;
  let skillDirectionNotes = '';
  let skillLookHint: LookId | undefined;

  if (input.skill?.skill && activeRawText.trim()) {
    const selectedSkill = input.skill.skill;
    const tSkill0 = performance.now();

    const directorRes = await runSkillDirector({
      sourceText: activeRawText,
      mode: isolated.resolvedMode,
      skill: selectedSkill,
      model: input.model,
      availableModels: storeState.models,
      lowEndMode: input.lowEndMode ?? storeSettings.lowEndMode,
      loadSections: input.skill.loadSections,
      signal: input.signal,
      deadline,
      report,
      provider,
      transport: input.transport,
      onStatus: (message, percent) => {
        input.onProgress?.({
          stage: 'plan',
          message,
          percent,
          modelUsed: resolvedInitialModel,
        });
      },
    });
    report.recordStageTime('skillDirector', performance.now() - tSkill0);

    if (directorRes.applied && directorRes.skillBrief) {
      if (isolated.resolvedMode === 'script') {
        workingInput.scriptText = directorRes.polishedText;
      } else if (isolated.resolvedMode === 'upload') {
        workingInput.uploadedTextContent = directorRes.polishedText;
      } else {
        workingInput.promptText = directorRes.polishedText;
      }

      skillDirectionNotes = formatDirectionNotesForBlueprint(directorRes.skillBrief.direction);
      const validLook = validateLookHint(directorRes.skillBrief.direction.lookHint);
      if (validLook) {
        skillLookHint = validLook;
      }
    } else if (directorRes.fallbackReason) {
      input.onToast?.({
        type: 'warning',
        title: 'Skill step skipped',
        message: `${directorRes.fallbackReason} Using your original text.`,
      });
    }

    const briefSummary: ProjectSkillBriefSummary | undefined = directorRes.skillBrief
      ? {
          appliedSections: directorRes.skillBrief.appliedSections,
          howApplied: directorRes.skillBrief.howApplied,
          fit: directorRes.skillBrief.fit,
          warnings: directorRes.skillBrief.warnings,
          direction: directorRes.skillBrief.direction,
        }
      : undefined;

    polishMeta = {
      skillId: selectedSkill.id,
      skillNameSnapshot: selectedSkill.name,
      skillContentHash: selectedSkill.contentHash,
      ...(briefSummary ? { skillBrief: briefSummary } : {}),
      originalInputText: directorRes.originalText,
      polishedInputText: directorRes.applied ? directorRes.polishedText : directorRes.originalText,
      applied: directorRes.applied,
      ...(directorRes.fallbackReason ? { fallbackReason: directorRes.fallbackReason } : {}),
    };
  }

  skillDirectionNotes = appendStyleDirectionNotes(skillDirectionNotes, input.styleCard);

  const tAnalysis0 = performance.now();
  input.onProgress?.({ stage: 'plan', message: 'Analysing your brief...', percent: 4 });

  const analysis = analyzeEngineInput(workingInput);
  report.recordStageTime('analysis', performance.now() - tAnalysis0);

  if (!input.deadlineOverrideMs && analysis.targetSeconds > 60 && deadline.budgetMs < 150_000) {
    deadline = new GlobalDeadline(150_000, deadline.startedAt);
    report.deadlineMs = deadline.budgetMs;
  }

  input.onProgress?.({ stage: 'plan', message: 'Planning visual story...', percent: 5 });

  let sceneDoc: SceneDocument;
  let modelUsed = resolvedInitialModel;

  try {
    const tBp0 = performance.now();
    const bpRes = await generateBlueprint({
      title: workingInput.title,
      analysis,
      model: workingInput.model,
      skillDirectionNotes: skillDirectionNotes || undefined,
      skillLookHint,
      signal: workingInput.signal,
      report,
      deadline,
      provider,
      transport: workingInput.transport,
      onProgress: (ev) => {
        if (ev.phase === 'plan') {
          const pct = Math.min(15, Math.max(5, Math.round(5 + ev.fraction * 10)));
          input.onProgress?.({
            stage: 'plan',
            message: ev.message,
            percent: pct,
            estimatedRemainingSec: ev.estimatedRemainingSec,
          });
        } else {
          const pct = Math.min(85, Math.max(15, Math.round(15 + ev.fraction * 70)));
          input.onProgress?.({
            stage: 'scenes',
            message: ev.message,
            percent: pct,
            totalScenes: analysis.shotCount,
            estimatedRemainingSec: ev.estimatedRemainingSec,
          });
        }
      },
    });
    report.recordStageTime('blueprint', performance.now() - tBp0);
    modelUsed = bpRes.modelUsed;

    if (bpRes.partialFallbackCount > 0) {
      const shortReason = bpRes.partialFallbackReason || 'Time limit reached on remaining sections.';
      report.fallbackUsed = true;
      report.fallbackReason = shortReason;
      input.onToast?.({
        type: 'warning',
        title: `${bpRes.partialFallbackCount} shots used a simple layout`,
        message: shortReason,
      });
    }

    const guardRes = await guardAndRepairBlueprint({
      blueprint: bpRes.blueprint,
      analysis,
      provider,
      model: input.model,
      report,
      deadline,
      signal: input.signal,
    });
    const coverageRes = await verifyAndRepairFactCoverage({
      blueprint: guardRes.blueprint,
      sourceText: analysis.sourceText,
      language: analysis.language,
      qualityMode,
      provider,
      model: input.model,
      report,
      deadline,
      signal: input.signal,
    });
    const guardedBlueprint = coverageRes.blueprint;

    const look = resolveLook(guardedBlueprint.look, guardedBlueprint.accent);
    let artMap: Map<string, ArtElement[]> | undefined;
    if (!deadline.isExpired(4000) && !input.transport) {
      const tArt0 = performance.now();
      artMap = await resolveBlueprintArt({
        blueprint: guardedBlueprint,
        look,
        model: input.model,
        signal: input.signal,
        report,
        provider,
      });
      if (artMap.size > 0) {
        report.recordStageTime('illustrator', performance.now() - tArt0);
      }
    }

    input.onProgress?.({
      stage: 'scenes',
      message: 'Composing layouts, motion & quality checks...',
      percent: 87,
      totalScenes: guardedBlueprint.shots.length,
      modelUsed,
    });

    report.shotsPlannedCount = guardedBlueprint.shots.length;
    const compiled = await compileAndPolishBlueprint({
      blueprint: guardedBlueprint,
      aspect: input.aspect,
      resolution: input.resolution,
      targetSeconds: analysis.targetSeconds,
      artMap,
      report,
    });
    sceneDoc = compiled.sceneDoc;

    if (
      qualityMode === 'best' &&
      !deadline.isExpired(5000) &&
      !input.transport
    ) {
      input.onProgress?.({
        stage: 'scenes',
        message: 'Reviewing rendered frames with AI...',
        percent: 93,
        currentScene: sceneDoc.scenes.length,
        totalScenes: sceneDoc.scenes.length,
        modelUsed,
      });
      const tRev0 = performance.now();
      sceneDoc = await reviewRenderedVideoWithAi({
        sceneDoc,
        shots: compiled.editedShots,
        look,
        artMap,
        model: input.model,
        signal: input.signal,
        report,
        provider,
        deadline,
      });
      report.recordStageTime('review', performance.now() - tRev0);
    }

    input.onProgress?.({
      stage: 'scenes',
      message: 'Finalizing frames...',
      percent: 97,
      currentScene: sceneDoc.scenes.length,
      totalScenes: sceneDoc.scenes.length,
      modelUsed,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    report.recordError(err);
    report.fallbackUsed = false;
    useAppStore.getState().setLastGenerationReport(report.toReport());
    throw err;
  }

  for (const s of sceneDoc.scenes) {
    const k = s.kind || 'statement';
    report.shotsPerKind[k] = (report.shotsPerKind[k] ?? 0) + 1;
  }
  rememberLookUsed(resolveLook(sceneDoc.meta.look).id);
  useAppStore.getState().setLastGenerationReport(report.toReport());

  input.onProgress?.({
    stage: 'preview',
    message: 'Ready!',
    percent: 100,
    totalScenes: sceneDoc.scenes.length,
    modelUsed,
  });

  return {
    sceneDoc,
    plan: {
      title: sceneDoc.meta.title,
      language: sceneDoc.meta.language,
      targetDuration: sceneDoc.meta.totalDuration,
      sceneCount: sceneDoc.scenes.length,
    },
    modelUsed,
    ...(polishMeta ? { polishMeta } : {}),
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

export async function regenerateSingleStudioScene(params: {
  sceneDoc: SceneDocument;
  sceneIndex: number;
  uploadedImageId?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ scene: SceneItem; modelUsed: string }> {
  const { sceneDoc, sceneIndex } = params;
  const target = sceneDoc.scenes[sceneIndex];
  if (!target) throw new Error('Target scene not found.');

  const lookId = (sceneDoc.meta.look as LookId | undefined) || 'midnight';
  const look = resolveLook(lookId);
  const prevKind = sceneIndex > 0 ? sceneDoc.scenes[sceneIndex - 1]?.kind : undefined;
  const report = new ReportAccumulator();

  let shot: BlueprintShot;
  let modelUsed = params.model || 'gemini';

  try {
    const regen = await regenerateSingleShotBlueprint({
      title: sceneDoc.meta.title,
      language: sceneDoc.meta.language || 'en',
      look: look.id,
      narration: target.narration || sceneDoc.meta.title,
      prevKind,
      model: params.model,
      signal: params.signal,
      report,
    });
    shot = regen.shot;
    modelUsed = regen.modelUsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    if (target.tree && typeof target.tree === 'object') {
      shot = sanitizeBlueprintShot({
        k: target.kind || 'statement',
        say: target.narration || sceneDoc.meta.title,
        tree: target.tree as SceneTreeNode,
      });
      modelUsed = 'local-recompile';
    } else {
      throw err;
    }
  }

  const compiled = compileShotToScene(shot, sceneIndex, {
    look,
    aspect: sceneDoc.meta.aspect,
    width: sceneDoc.meta.width,
    height: sceneDoc.meta.height,
    language: sceneDoc.meta.language || 'en',
    duration: target.duration,
  });

  const check = inspectSceneQuality(sceneDoc.meta, compiled.scene);
  let finalScene = compiled.scene;
  if (!check.passed) {
    const polished = await runQualityPass({
      shots: [shot],
      scenes: [compiled.scene],
      meta: sceneDoc.meta,
      look,
      aspect: sceneDoc.meta.aspect,
      width: sceneDoc.meta.width,
      height: sceneDoc.meta.height,
      language: sceneDoc.meta.language || 'en',
      usedComponents: {},
    });
    finalScene = polished.scenes[0] || compiled.scene;
  }

  return {
    scene: normalizeAndClampScene(finalScene, sceneDoc.meta.palette, sceneIndex),
    modelUsed,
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

export { editGeneratedVideoCode } from './codeGenerator';

