import {
  analyzeEngineInput,
  buildScriptMapFromNarrationBeats,
  type ContinuityNotes,
  DetectedLanguage,
  InputAnalysis,
  type ScriptBeat,
  type ScriptMap,
  type ScriptSegment,
  type VisualNeedType,
} from '@/lib/engine/analysis';
import { evaluateBeatCoverage } from '@/lib/engine/factCoverage';
import {
  applyDirectorGuard,
  buildDefaultCreativeDirection,
  type CameraMove,
  type CastMember,
  type ComplexityLevel,
  computeDiversityScore,
  type CreativeDirection,
  mapMediumToVisualNeed,
  mapShotMoveToCameraMove,
  mapVisualNeedToMedium,
  normalizeBeatToken,
  normalizeCameraMove,
  normalizeComplexity,
  normalizeConceptAndCast,
  normalizeCreativeDirection,
  normalizeMood,
  normalizeSceneCast,
  normalizeSceneComposition,
  normalizeSceneFocus,
  normalizeSceneMotionSpec,
  normalizeSceneShot,
  normalizeSceneTypographySpec,
  normalizeTransitionToken,
  normalizeVisualMedium,
  PORTRAIT_LAYOUTS,
  LANDSCAPE_LAYOUTS,
  type SceneBeatType,
  type SceneComposition,
  type SceneMood,
  type SceneMotionSpec,
  type SceneShotSpec,
  type SceneTypographySpec,
  validateAndFixStoryboard,
  type VisualMedium,
} from '@/lib/engine/creativeDirection';
import {
  formatDirectionNotesForBlueprint,
  validateLookHint,
} from '@/lib/engine/skillDirectorGuards';
import { formatStyleCardDirectionBlock } from '@/lib/styles';
import {
  formatLooksForPrompt,
  LookId,
  pickNonRepeatingLook,
  rememberLookUsed,
  resolveLook,
} from '@/lib/engine/looks';
import { getDimensionsForAspect } from '@/lib/sceneSchema';
import { logAppError } from '@/lib/logging/errorLogger';
import {
  LlmAuthError,
  LlmBadResponseError,
  LlmError,
  LlmProvider,
  type LlmResponseFailureKind,
  type LlmResult,
} from '@/lib/llm/provider';
import {
  AspectRatio,
  type DirectorNotes,
  type DirectorStageSummaries,
  type DirectorTreatment,
  type EngineGenerationReport,
  GeminiModel,
  LookPreference,
  ProjectMode,
  ProjectSkillBriefSummary,
  QualityMode,
  VideoFps,
  VideoResolution,
} from '@/lib/types';
import {
  GeneratedVideoCode,
  GeneratedVideoCodeSceneSummary,
  GeneratedVideoCodeSchema,
} from '@/lib/codeVideo/types';
import {
  computeCoverageRepairMaxOutputTokens,
  computePlanMaxOutputTokens,
  computePlanRetryMaxOutputTokens,
  computeStoryboardRepairMaxOutputTokens,
  extractJsonErrorPosition,
  measurePlanOutputTokens,
  resolveCappedModelOutputTokenLimit,
  resolveModelOutputTokenLimit,
} from '@/lib/engine/planTokenBudget';
import { computeSceneTelemetrySummary } from '@/lib/engine/sceneTelemetry';
import {
  extractTopLevelNumberField,
  extractTopLevelObjectField,
  extractTopLevelStringArrayField,
  extractTopLevelStringField,
  scanCompleteObjectsInArray,
  stripFencesAndNoise,
} from '@/lib/engine/salvage';
import {
  detectVideoCodeMode,
  stripCodeMarkdownFences,
  validateGeneratedVideoCode,
} from '@/lib/codeVideo/codeValidator';
import {
  type FrameQualityFlag,
  runHeadlessCodeSmokeTest,
} from '@/lib/codeVideo/headlessEvaluator';
import { verify3DVideoCode } from '@/lib/codeVideo/threeVerifier';
import { checkThreeCapability, type ThreeCapabilityResult } from '@/lib/three/capability';
import { decideRenderMode, detectDeviceLowMemoryHint } from '@/lib/engine/renderModeDecision';
import {
  normalizeModelId,
  selectHealthyModelQueue,
} from '@/services/gemini';
import {
  CODE_VIDEO_STAGE_BUDGET_MS,
  DeadlineExceededError,
  executeStreamTextCall,
  extractJsonObjectText,
  GeminiStreamTransport,
  GlobalDeadline,
  ReportAccumulator,
  resolveProvider,
} from './reliableGemini';
import { runSkillDirector } from './skillDirector';
import {
  type CheckpointPersistenceAdapter,
  type CheckpointPlanWorld,
  type CheckpointPlanWorldObject,
  type CheckpointPlanWorldPose,
  classifyRetryableError,
  computeInputFingerprint,
  computeMonotonicPercent,
  createInitialCheckpoint,
  type DirectorStageId,
  findFirstIncompleteStage,
  type GenerationCheckpoint,
  type GenerationStageId,
  PIPELINE_STAGE_ORDER,
  validateCheckpointCompatibility,
} from '@/lib/codeVideo/checkpoint';
import {
  type GenerateVideoInput,
  type GenerationStage,
  normalizeAndIsolateVideoInput,
  type SkillPolishMeta,
  type VideoPlan,
} from './index';
import {
  buildFallbackCreativeBrief,
  computeCreativeBriefHash,
  type CreativeBrief,
  type CreativeBriefSubjectSpec,
  formatCreativeBriefContract,
  generateCreativeBrief,
  getVideoKindPlaybook,
} from './creativeBrief';
import {
  clearSceneScreenText,
  computeScreenTextPolicy,
  type ScreenTextPolicy,
} from '@/lib/engine/screenTextPolicy';
import {
  buildScriptOnlyTimeline,
  computeTimelineHash,
  runSyncCheck,
  snapPlanScenesToTimeline,
  SYNC_TOLERANCE_SEC,
  type VoiceTimeline,
} from '@/lib/sync/voiceTimeline';

export {
  measurePlanOutputTokens,
  computePlanMaxOutputTokens,
  resolveCappedModelOutputTokenLimit,
  resolveModelOutputTokenLimit,
  extractJsonErrorPosition,
  buildFallbackCreativeBrief,
  generateCreativeBrief,
  computeScreenTextPolicy,
};

async function resolveAvailableModelsPool(explicit?: GeminiModel[]): Promise<GeminiModel[]> {
  if (explicit && explicit.length > 0) return explicit;
  try {
    const { useAppStore } = await import('@/store/useAppStore');
    const st = useAppStore.getState();
    if (Array.isArray(st.models) && st.models.length > 0) {
      return st.models;
    }
  } catch {
    // Store optional in isolated Node tests
  }
  return [];
}

function detectTruncatedCodeOutput(
  rawText: string,
  finishReason?: string
): { truncated: boolean; reason?: string } {
  if (finishReason === 'MAX_TOKENS') {
    return { truncated: true, reason: 'finishReason=MAX_TOKENS' };
  }
  const code = stripCodeMarkdownFences(rawText).trim();
  if (!code) {
    return { truncated: false };
  }
  let braceDepth = 0;
  let parenDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escaped = false;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === '\n' || ch === '\r') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle || inDouble || inTemplate) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inTemplate && ch === '`') inTemplate = false;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '`') {
      inTemplate = true;
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth -= 1;
    else if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth -= 1;
  }

  if (inSingle || inDouble || inTemplate || braceDepth > 0 || parenDepth > 0) {
    return {
      truncated: true,
      reason: 'unbalanced brackets or unclosed string (mid-statement truncation)',
    };
  }
  return { truncated: false };
}

async function pickAlternateHealthyModel(params: {
  currentModel: string;
  excludeModels?: string[];
  availableModels?: GeminiModel[];
  backupEnabled?: boolean;
  fallbackOrder?: string[];
  preferLargerOutputThanModel?: string;
}): Promise<string | undefined> {
  let storeBackupEnabled: boolean | undefined;
  let storeFallbackOrder: string[] | undefined;
  let storeModels: GeminiModel[] = [];

  try {
    const { useAppStore } = await import('@/store/useAppStore');
    const st = useAppStore.getState();
    storeBackupEnabled = st.settings.backupEnabled;
    storeFallbackOrder = st.settings.fallbackOrder;
    storeModels = st.models;
  } catch {
    // Store optional in isolated Node tests
  }

  const backupEnabled = params.backupEnabled ?? storeBackupEnabled ?? true;
  if (!backupEnabled) return undefined;

  const allModels =
    params.availableModels && params.availableModels.length > 0
      ? params.availableModels
      : storeModels;
  const fallbackOrder = params.fallbackOrder ?? storeFallbackOrder ?? [];
  if (fallbackOrder.length === 0) return undefined;

  const { queue } = selectHealthyModelQueue({
    primaryModel: normalizeModelId(params.currentModel),
    availableModels: allModels,
    fallbackOrder,
    backupEnabled: true,
  });

  const excluded = new Set(
    [params.currentModel, ...(params.excludeModels ?? [])].map((id) => normalizeModelId(id))
  );
  const candidates = queue
    .map((id) => normalizeModelId(id))
    .filter((id) => id && !excluded.has(id));

  if (candidates.length === 0) return undefined;

  if (params.preferLargerOutputThanModel) {
    const currentNorm = normalizeModelId(params.preferLargerOutputThanModel);
    const currentLimit =
      allModels.find((m) => normalizeModelId(m.id) === currentNorm)?.outputTokenLimit ?? 8192;
    const larger = candidates.find((id) => {
      const lim = allModels.find((m) => normalizeModelId(m.id) === id)?.outputTokenLimit ?? 0;
      return lim > currentLimit;
    });
    if (larger) return larger;
  }

  return candidates[0];
}

const VALID_VISUAL_NEEDS = new Set<VisualNeedType>([
  'literal_subject',
  'chart',
  'comparison',
  'ui',
  'metaphor',
  'text_only',
]);

function normalizeVisualNeed(raw: unknown): VisualNeedType | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase() as VisualNeedType;
  return VALID_VISUAL_NEEDS.has(clean) ? clean : undefined;
}

interface PlannedSceneCamera3D {
  size: string;
  move: string;
  target?: string;
  durationFocus?: string;
}

interface PlannedCodeScene {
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
  mainMessage?: string;
  mainSubject?: string;
  action?: string;
  whatViewerMustUnderstand?: string;
  emphasisTarget?: string;
  visualNeed?: VisualNeedType;
  visualNeedReason?: string;
  visualMedium?: VisualMedium;
  composition?: SceneComposition;
  camera?: CameraMove;
  camera3D?: PlannedSceneCamera3D;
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

interface CreativeCodePlan {
  title: string;
  language: DetectedLanguage;
  totalDuration: number;
  palette: string[];
  fontFamily: string;
  visualStyle: string;
  concept?: string;
  treatment?: DirectorTreatment;
  world?: CheckpointPlanWorld;
  renderMode?: '2d' | '3d';
  cast?: CastMember[];
  subject?: CreativeBriefSubjectSpec | null;
  intentCoverage?: Record<string, string[]>;
  creativeDirection?: CreativeDirection;
  screenTextPolicy?: ScreenTextPolicy;
  scenes: PlannedCodeScene[];
  continuityNotes?: ContinuityNotes;
  scriptMap?: ScriptMap;
  timeline?: VoiceTimeline;
  directorNotes?: DirectorNotes;
}

function normalizeSceneVisual(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const words = raw.trim().split(/\s+/).filter(Boolean).slice(0, 12);
  return words.length > 0 ? words.join(' ').slice(0, 120) : undefined;
}

interface PlanBeatMetaEntry {
  beatId: string;
  mainMessage?: string;
  mainSubject?: string;
  action?: string;
  whatViewerMustUnderstand?: string;
  emphasisTarget?: string;
  visualNeed?: VisualNeedType;
  visualNeedReason?: string;
}

const BANNED_NON_EN_BOILERPLATE = /\b(?:Key Point|Main Point|Step 1|Example Text|Untitled Video|Sample Text)\b/i;

function defaultFontForLang(lang: DetectedLanguage): string {
  switch (lang) {
    case 'bn':
      return 'Noto Sans Bengali';
    case 'hi':
      return 'Noto Sans Devanagari';
    case 'ar':
      return 'Noto Naskh Arabic';
    default:
      return 'Inter';
  }
}

function defaultUntitledForLang(lang: DetectedLanguage): string {
  switch (lang) {
    case 'bn':
      return 'নতুন ভিডিও';
    case 'hi':
      return 'नया वीडियो';
    case 'ar':
      return 'فيديو جديد';
    default:
      return 'Motion Video';
  }
}

function normalizeContinuityNotes(
  raw: unknown,
  fallbackPalette: string[],
  fallbackVisualStyle: string,
  scenes: PlannedCodeScene[]
): ContinuityNotes {
  const obj =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const recurringSubjects = Array.isArray(obj.recurringSubjects)
    ? obj.recurringSubjects
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim())
        .slice(0, 12)
    : Array.from(
        new Set(
          scenes
            .map((s) => s.mainSubject?.trim())
            .filter((v): v is string => Boolean(v))
        )
      ).slice(0, 8);

  const rawPalette = Array.isArray(obj.palette)
    ? obj.palette.filter(
        (c): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.trim())
      )
    : [];
  const palette = rawPalette.length >= 2 ? rawPalette.slice(0, 6) : fallbackPalette.slice(0, 6);

  const naming: Record<string, string> = {};
  if (obj.naming && typeof obj.naming === 'object' && !Array.isArray(obj.naming)) {
    for (const [k, v] of Object.entries(obj.naming as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string' && k.trim() && v.trim()) {
        naming[k.trim()] = v.trim();
      }
    }
  }

  const visualStyle =
    typeof obj.visualStyle === 'string' && obj.visualStyle.trim()
      ? obj.visualStyle.trim()
      : fallbackVisualStyle;

  const tone =
    typeof obj.tone === 'string' && obj.tone.trim()
      ? obj.tone.trim()
      : 'Focused, cohesive editorial motion';

  return {
    recurringSubjects,
    palette,
    naming,
    visualStyle,
    tone,
  };
}

function parseBeatsMeta(raw: unknown): Map<string, PlanBeatMetaEntry> {
  const map = new Map<string, PlanBeatMetaEntry>();
  if (!Array.isArray(raw)) return map;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const beatId = typeof obj.beatId === 'string' ? obj.beatId.trim() : '';
    if (!beatId) continue;
    map.set(beatId, {
      beatId,
      ...(typeof obj.mainMessage === 'string' && obj.mainMessage.trim()
        ? { mainMessage: obj.mainMessage.trim() }
        : {}),
      ...(typeof obj.mainSubject === 'string' && obj.mainSubject.trim()
        ? { mainSubject: obj.mainSubject.trim() }
        : {}),
      ...(typeof obj.action === 'string' && obj.action.trim()
        ? { action: obj.action.trim() }
        : {}),
      ...(typeof obj.whatViewerMustUnderstand === 'string' && obj.whatViewerMustUnderstand.trim()
        ? { whatViewerMustUnderstand: obj.whatViewerMustUnderstand.trim() }
        : {}),
      ...(typeof obj.emphasisTarget === 'string' && obj.emphasisTarget.trim()
        ? { emphasisTarget: obj.emphasisTarget.trim() }
        : {}),
      ...(normalizeVisualNeed(obj.visualNeed)
        ? { visualNeed: normalizeVisualNeed(obj.visualNeed) }
        : {}),
      ...(typeof obj.visualNeedReason === 'string' && obj.visualNeedReason.trim()
        ? { visualNeedReason: obj.visualNeedReason.trim() }
        : {}),
    });
  }
  return map;
}

function normalizePlannedScenes(
  rawScenes: unknown[],
  targetDuration: number,
  lang: DetectedLanguage,
  allowedBeatIds?: Set<string>,
  aspect: AspectRatio = '9:16',
  hasUploadedImage = false,
  topCastNames?: string[]
): PlannedCodeScene[] {
  const safeTarget = Math.max(4, Math.min(300, targetDuration));
  const items = rawScenes
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .slice(0, 60);

  if (items.length === 0) {
    throw new LlmBadResponseError('AI video plan did not include any scenes.');
  }

  const normalized: PlannedCodeScene[] = [];
  const rawDurations = items.map((item) => {
    const start = typeof item.start === 'number' && Number.isFinite(item.start) ? item.start : 0;
    const end = typeof item.end === 'number' && Number.isFinite(item.end) ? item.end : start + 4;
    const dur =
      typeof item.duration === 'number' && Number.isFinite(item.duration)
        ? item.duration
        : end - start;
    return Math.max(1.5, dur || 4);
  });

  const sumDur = rawDurations.reduce((a, b) => a + b, 0) || items.length * 4;
  const scale = safeTarget / sumDur;

  let cursor = 0;
  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const isLast = i === items.length - 1;
    const segDur = isLast
      ? Math.max(1.2, Number((safeTarget - cursor).toFixed(2)))
      : Math.max(1.5, Number((rawDurations[i] * scale).toFixed(2)));
    const start = Number(cursor.toFixed(2));
    const end = isLast ? Number(safeTarget.toFixed(2)) : Number((cursor + segDur).toFixed(2));
    cursor = end;

    const primaryText =
      typeof raw.primaryText === 'string' && raw.primaryText.trim()
        ? raw.primaryText.trim()
        : '';

    const rawBeatIds = Array.isArray(raw.beatIds)
      ? raw.beatIds
          .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
          .map((b) => b.trim())
          .filter((b) => !allowedBeatIds || allowedBeatIds.has(b))
      : undefined;
    const beatIds =
      rawBeatIds && rawBeatIds.length > 0 ? Array.from(new Set(rawBeatIds)) : undefined;

    const parsedNeed = normalizeVisualNeed(raw.visualNeed);
    const parsedMedium = normalizeVisualMedium(raw.visualMedium);
    const visualMedium =
      parsedMedium ??
      (parsedNeed ? mapVisualNeedToMedium(parsedNeed, hasUploadedImage) : undefined);
    const visualNeed =
      parsedNeed ?? (visualMedium ? mapMediumToVisualNeed(visualMedium) : undefined);

    const transitionInRaw =
      normalizeTransitionToken(raw.transitionIn) ??
      normalizeTransitionToken(raw.transition);
    const transitionOutRaw = normalizeTransitionToken(raw.transitionOut);
    const baseTransition =
      typeof raw.transition === 'string' && raw.transition.trim()
        ? raw.transition.trim()
        : transitionInRaw || 'crossfade';

    const rawLayoutComp =
      raw.composition !== undefined && raw.composition !== null
        ? raw.composition
        : typeof raw.layout === 'string' && raw.layout.trim()
          ? raw.layout.trim()
          : undefined;
    const composition = normalizeSceneComposition(
      rawLayoutComp,
      aspect,
      i,
      typeof raw.mainSubject === 'string' ? raw.mainSubject.trim() : undefined
    );
    const rawCameraObj =
      raw.camera && typeof raw.camera === 'object' && !Array.isArray(raw.camera)
        ? (raw.camera as Record<string, unknown>)
        : null;
    const camera3D: PlannedSceneCamera3D | undefined = rawCameraObj
      ? {
          size:
            typeof rawCameraObj.size === 'string' && rawCameraObj.size.trim()
              ? rawCameraObj.size.trim().slice(0, 32)
              : 'medium',
          move:
            typeof rawCameraObj.move === 'string' && rawCameraObj.move.trim()
              ? rawCameraObj.move.trim().slice(0, 32)
              : 'orbit',
          ...(typeof rawCameraObj.target === 'string' && rawCameraObj.target.trim()
            ? { target: rawCameraObj.target.trim().slice(0, 64) }
            : {}),
          ...(typeof rawCameraObj.durationFocus === 'string' && rawCameraObj.durationFocus.trim()
            ? { durationFocus: rawCameraObj.durationFocus.trim().slice(0, 64) }
            : {}),
        }
      : undefined;
    const hasRawShot = Boolean(raw.shot && typeof raw.shot === 'object' && !Array.isArray(raw.shot));
    const parsedCamera = normalizeCameraMove(raw.camera);
    const shot =
      hasRawShot || parsedCamera !== undefined || Boolean(rawCameraObj)
        ? normalizeSceneShot(raw.shot ?? rawCameraObj, raw.camera, i)
        : undefined;
    const camera = parsedCamera ?? (shot ? mapShotMoveToCameraMove(shot.move) : undefined);
    const beat =
      raw.beat !== undefined && raw.beat !== null && String(raw.beat).trim() !== ''
        ? normalizeBeatToken(raw.beat, i === 0 ? 'hook' : 'explain')
        : undefined;
    const focus = normalizeSceneFocus(raw.focus);
    const mood =
      raw.mood !== undefined && raw.mood !== null && String(raw.mood).trim() !== ''
        ? normalizeMood(raw.mood, 'neutral')
        : undefined;
    const cast = normalizeSceneCast(raw.cast, topCastNames);
    const motion = normalizeSceneMotionSpec(raw.motion);
    const typography = normalizeSceneTypographySpec(raw.typography);
    const complexity = normalizeComplexity(raw.complexity);
    const continuityNote =
      typeof raw.continuityNote === 'string' && raw.continuityNote.trim()
        ? raw.continuityNote.trim().slice(0, 140)
        : undefined;
    const visual = normalizeSceneVisual(raw.visual);
    const serves =
      typeof raw.serves === 'string' && raw.serves.trim()
        ? raw.serves.trim().slice(0, 120)
        : undefined;
    const worldAction =
      typeof raw.worldAction === 'string' && raw.worldAction.trim()
        ? raw.worldAction.trim().slice(0, 160)
        : undefined;

    const visualConcept =
      typeof raw.visualConcept === 'string' && raw.visualConcept.trim()
        ? raw.visualConcept.trim()
        : 'Dynamic geometric motion graphics with smooth reveal';

    normalized.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `scene_${i + 1}`,
      label:
        typeof raw.label === 'string' && raw.label.trim()
          ? raw.label.trim().slice(0, 80)
          : primaryText
            ? primaryText.slice(0, 60)
            : visualConcept.slice(0, 48) || `Scene ${i + 1}`,
      start,
      end,
      visualConcept,
      primaryText,
      secondaryText:
        typeof raw.secondaryText === 'string' ? raw.secondaryText.trim() : '',
      motif:
        typeof raw.motif === 'string' && raw.motif.trim()
          ? raw.motif.trim()
          : 'kinetic-geometry',
      transition: baseTransition,
      ...(beatIds ? { beatIds } : {}),
      ...(typeof raw.narration === 'string' && raw.narration.trim()
        ? { narration: raw.narration.trim() }
        : {}),
      ...(typeof raw.mainMessage === 'string' && raw.mainMessage.trim()
        ? { mainMessage: raw.mainMessage.trim() }
        : {}),
      ...(typeof raw.mainSubject === 'string' && raw.mainSubject.trim()
        ? { mainSubject: raw.mainSubject.trim() }
        : {}),
      ...(typeof raw.action === 'string' && raw.action.trim()
        ? { action: raw.action.trim() }
        : {}),
      ...(typeof raw.whatViewerMustUnderstand === 'string' && raw.whatViewerMustUnderstand.trim()
        ? { whatViewerMustUnderstand: raw.whatViewerMustUnderstand.trim() }
        : {}),
      ...(typeof raw.emphasisTarget === 'string' && raw.emphasisTarget.trim()
        ? { emphasisTarget: raw.emphasisTarget.trim() }
        : {}),
      ...(visualNeed ? { visualNeed } : {}),
      ...(typeof raw.visualNeedReason === 'string' && raw.visualNeedReason.trim()
        ? { visualNeedReason: raw.visualNeedReason.trim() }
        : {}),
      ...(visualMedium ? { visualMedium } : {}),
      ...(composition ? { composition } : {}),
      ...(camera ? { camera } : {}),
      ...(camera3D ? { camera3D } : {}),
      ...(motion ? { motion } : {}),
      ...(typography ? { typography } : {}),
      ...(transitionInRaw ? { transitionIn: transitionInRaw } : {}),
      ...(transitionOutRaw ? { transitionOut: transitionOutRaw } : {}),
      ...(continuityNote ? { continuityNote } : {}),
      ...(complexity ? { complexity } : {}),
      ...(visual ? { visual } : {}),
      ...(beat ? { beat } : {}),
      ...(shot ? { shot } : {}),
      ...(focus ? { focus } : {}),
      ...(mood ? { mood } : {}),
      ...(cast ? { cast } : {}),
      ...(serves ? { serves } : {}),
      ...(worldAction ? { worldAction } : {}),
    });
  }

  return normalized;
}

function enrichScriptMapWithPlan(params: {
  scriptMap: ScriptMap;
  scenes: PlannedCodeScene[];
  beatsMetaMap?: Map<string, PlanBeatMetaEntry>;
  continuityNotes?: ContinuityNotes;
}): ScriptMap {
  const { scriptMap, scenes, beatsMetaMap, continuityNotes } = params;
  const sceneByBeat = new Map<string, PlannedCodeScene>();
  for (const sc of scenes) {
    if (!sc.beatIds) continue;
    for (const bid of sc.beatIds) {
      if (!sceneByBeat.has(bid)) {
        sceneByBeat.set(bid, sc);
      }
    }
  }

  const enrichedBeats: ScriptBeat[] = scriptMap.beats.map((b) => {
    const meta = beatsMetaMap?.get(b.beatId);
    const sc = sceneByBeat.get(b.beatId);
    const visualNeed = meta?.visualNeed ?? sc?.visualNeed ?? b.visualNeed;
    const visualNeedReason =
      meta?.visualNeedReason ?? sc?.visualNeedReason ?? b.visualNeedReason;
    const mainMessage =
      meta?.mainMessage ??
      sc?.mainMessage ??
      (sc?.primaryText && sc.primaryText.trim() ? sc.primaryText : undefined) ??
      b.mainMessage;
    const mainSubject = meta?.mainSubject ?? sc?.mainSubject ?? b.mainSubject;
    const action = meta?.action ?? sc?.action ?? b.action;
    const whatViewerMustUnderstand =
      meta?.whatViewerMustUnderstand ??
      sc?.whatViewerMustUnderstand ??
      b.whatViewerMustUnderstand;
    const emphasisTarget =
      meta?.emphasisTarget ?? sc?.emphasisTarget ?? b.emphasisTarget;

    return {
      ...b,
      ...(mainMessage ? { mainMessage } : {}),
      ...(mainSubject ? { mainSubject } : {}),
      ...(action ? { action } : {}),
      ...(whatViewerMustUnderstand ? { whatViewerMustUnderstand } : {}),
      ...(emphasisTarget ? { emphasisTarget } : {}),
      ...(visualNeed ? { visualNeed } : {}),
      ...(visualNeedReason ? { visualNeedReason } : {}),
    };
  });

  return {
    ...scriptMap,
    beats: enrichedBeats,
    ...(continuityNotes ? { continuityNotes } : {}),
  };
}

function normalizePlanSubjectSpec(
  raw: unknown,
  fallback?: CreativeBriefSubjectSpec | null
): CreativeBriefSubjectSpec | null | undefined {
  if (raw === null) return fallback ?? null;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : '';
    const parts = Array.isArray(obj.parts)
      ? obj.parts
          .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
          .map((p) => p.trim().slice(0, 80))
          .slice(0, 12)
      : [];
    const proportions =
      typeof obj.proportions === 'string' && obj.proportions.trim()
        ? obj.proportions.trim().slice(0, 140)
        : fallback?.proportions || 'Consistent recognizable proportions';
    if (name && parts.length > 0) {
      return { name, parts, proportions };
    }
  }
  return fallback ?? undefined;
}

function normalizeIntentCoverageMap(
  raw: unknown,
  validSceneIds: Set<string>
): Record<string, string[]> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string[]> = {};
  let hasEntry = false;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key) continue;
    const ids = Array.isArray(v)
      ? v
          .filter((id): id is string => typeof id === 'string' && validSceneIds.has(id.trim()))
          .map((id) => id.trim())
      : [];
    out[key] = Array.from(new Set(ids));
    hasEntry = true;
  }
  return hasEntry ? out : undefined;
}

export function evaluateIntentCoverage(params: {
  mustShow: string[];
  scenes: Array<Pick<PlannedCodeScene, 'id' | 'label' | 'visualConcept' | 'primaryText' | 'secondaryText' | 'visual' | 'mainSubject' | 'narration'>>;
  intentCoverage?: Record<string, string[]>;
}): { missingItems: string[]; mappedCount: number; totalCount: number } {
  const { mustShow, scenes, intentCoverage } = params;
  if (!Array.isArray(mustShow) || mustShow.length === 0) {
    return { missingItems: [], mappedCount: 0, totalCount: 0 };
  }
  const validSceneIds = new Set(scenes.map((s) => s.id));
  const coverageEntries = Object.entries(intentCoverage ?? {}).map(([k, ids]) => [
    k.toLowerCase().trim(),
    ids.filter((id) => validSceneIds.has(id)),
  ] as const);

  const missingItems: string[] = [];
  for (const item of mustShow) {
    const itemLower = item.toLowerCase().trim();
    const direct = intentCoverage?.[item]?.filter((id) => validSceneIds.has(id));
    if (direct && direct.length > 0) continue;

    const fuzzy = coverageEntries.find(
      ([k, ids]) =>
        ids.length > 0 &&
        (k === itemLower || k.includes(itemLower) || itemLower.includes(k))
    );
    if (fuzzy) continue;

    missingItems.push(item);
  }

  return {
    missingItems,
    mappedCount: mustShow.length - missingItems.length,
    totalCount: mustShow.length,
  };
}

function normalizeDirectorTreatment(
  raw: unknown,
  fallback?: { concept?: string; visualStyle?: string; look?: string; preferredRenderMode?: '2d' | '3d' }
): DirectorTreatment | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (!fallback?.concept && !fallback?.visualStyle) return undefined;
    return {
      concept: (fallback.concept || fallback.visualStyle || 'Focused visual storytelling').slice(0, 160),
      visualMetaphor: 'Topic-grounded geometric & symbolic staging',
      look: (fallback.look || 'studio').slice(0, 80),
      renderMode: fallback.preferredRenderMode === '3d' ? '3d' : '2d',
      pacing: 'Steady editorial pacing',
      transitionStyle: 'Clean crossfades and motivated cuts',
      motionStyle: 'Smooth eased arrivals with subtle secondary motion',
      soundStyle: 'Voice-led timing',
      whyThisMode:
        fallback.preferredRenderMode === '3d'
          ? 'Three-dimensional depth emphasizes physical form and camera movement.'
          : 'Crisp 2D graphic staging keeps visuals legible and immediate.',
    };
  }
  const obj = raw as Record<string, unknown>;
  const str = (key: string, def: string, max = 140) =>
    typeof obj[key] === 'string' && String(obj[key]).trim()
      ? String(obj[key]).trim().slice(0, max)
      : def;
  const rawMode = typeof obj.renderMode === 'string' ? obj.renderMode.trim().toLowerCase() : '';
  const renderMode: '2d' | '3d' =
    rawMode === '3d' || rawMode === '2d'
      ? (rawMode as '2d' | '3d')
      : fallback?.preferredRenderMode === '3d'
        ? '3d'
        : '2d';

  return {
    concept: str('concept', fallback?.concept || 'Focused visual narrative', 160),
    visualMetaphor: str('visualMetaphor', 'Topic-grounded visual metaphor', 140),
    look: str('look', fallback?.look || 'studio', 80),
    renderMode,
    pacing: str('pacing', 'Steady editorial pacing', 100),
    transitionStyle: str('transitionStyle', 'Crossfade and motivated cuts', 100),
    motionStyle: str('motionStyle', 'Smooth ease-out motion with subtle depth', 100),
    soundStyle: str('soundStyle', 'Voice-led timing', 100),
    whyThisMode: str(
      'whyThisMode',
      renderMode === '3d'
        ? '3D best showcases physical objects, spaces, and camera depth.'
        : '2D keeps typography, diagrams, and graphic clarity sharp.',
      160
    ),
  };
}

const VALID_WORLD_POSES = new Set<CheckpointPlanWorldPose>([
  'idle',
  'walk',
  'wave',
  'sit',
  'point',
  'nod',
]);

function normalizePlanWorld(raw: unknown): CheckpointPlanWorld | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const environment =
    typeof obj.environment === 'string' && obj.environment.trim()
      ? obj.environment.trim().slice(0, 140)
      : '';
  const rawObjects = Array.isArray(obj.objects) ? obj.objects : [];
  const objects: CheckpointPlanWorldObject[] = rawObjects
    .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
    .map((it): CheckpointPlanWorldObject => {
      const name = typeof it.name === 'string' ? it.name.trim().slice(0, 64) : '';
      const parts = Array.isArray(it.parts)
        ? it.parts
            .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
            .map((p) => p.trim().slice(0, 48))
            .slice(0, 10)
        : [];
      const isCharacter = it.isCharacter === true;
      const rawPose = typeof it.pose === 'string' ? it.pose.trim().toLowerCase() : '';
      const pose = VALID_WORLD_POSES.has(rawPose as CheckpointPlanWorldPose)
        ? (rawPose as CheckpointPlanWorldPose)
        : undefined;
      return {
        name,
        parts,
        ...(isCharacter ? { isCharacter: true } : {}),
        ...(pose ? { pose } : {}),
      };
    })
    .filter((it) => it.name.length > 0)
    .slice(0, 10);

  if (!environment && objects.length === 0) return undefined;
  return {
    environment: environment || 'Clean studio stage',
    objects,
  };
}

export function parseCreativeCodePlan(
  rawText: string,
  analysis: InputAnalysis,
  fallbackTitle: string,
  lookHint?: LookId,
  opts?: {
    overrideTargetDuration?: number;
    allowedBeatIds?: Set<string>;
    existingScriptMap?: ScriptMap;
    aspect?: AspectRatio;
    hasUploadedImage?: boolean;
    sharedCreativeDirection?: CreativeDirection;
    subjectSpec?: CreativeBriefSubjectSpec | null;
    skillApplied?: boolean;
    skillDirection?: SkillPolishMeta['skillBrief'] extends infer B
      ? B extends { direction: infer D }
        ? D
        : undefined
      : undefined;
    skillDirectionNotes?: string;
    skillWarnings?: string[];
  }
): CreativeCodePlan & {
  beatsMetaMap: Map<string, PlanBeatMetaEntry>;
  directionFallbackUsed: boolean;
  missingOptionalSceneFields: boolean;
} {
  const jsonText = extractJsonObjectText(rawText);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(jsonText) as Record<string, unknown>;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const jsonPos = extractJsonErrorPosition(errMsg);
    throw new LlmBadResponseError(
      `AI director returned invalid JSON plan: ${errMsg}`,
      {
        ...(jsonPos !== undefined ? { jsonErrorPosition: jsonPos } : {}),
        responseFailureKind: 'invalid_json',
      }
    );
  }

  const look = lookHint
    ? resolveLook(lookHint)
    : resolveLook(pickNonRepeatingLook(undefined, analysis.sourceText));
  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
  const baseTarget = opts?.overrideTargetDuration ?? analysis.targetSeconds;
  const totalDuration =
    typeof parsed.totalDuration === 'number' &&
    Number.isFinite(parsed.totalDuration) &&
    parsed.totalDuration >= 4
      ? Math.min(300, Math.max(4, Number(parsed.totalDuration.toFixed(1))))
      : baseTarget;

  const targetDur = analysis.inputMode === 'script'
    ? Math.max(4, baseTarget)
    : baseTarget;

  const finalDuration =
    analysis.inputMode === 'describe' &&
    Math.abs(totalDuration - targetDur) <= Math.max(4, targetDur * 0.15)
      ? totalDuration
      : targetDur;

  const { concept, cast } = normalizeConceptAndCast(parsed.concept, parsed.cast);
  const topCastNames = cast?.map((c) => c.name);

  const scenes = normalizePlannedScenes(
    rawScenes,
    finalDuration,
    analysis.language,
    opts?.allowedBeatIds,
    opts?.aspect ?? '9:16',
    opts?.hasUploadedImage ?? false,
    topCastNames
  );
  const beatsMetaMap = parseBeatsMeta(parsed.beatsMeta);

  const missingOptionalSceneFields = rawScenes.some((s) => {
    if (!s || typeof s !== 'object') return false;
    const obj = s as Record<string, unknown>;
    return (
      !obj.visualMedium &&
      !obj.composition &&
      !obj.layout &&
      !obj.camera &&
      !obj.shot &&
      !obj.complexity
    );
  });

  const paletteRaw = Array.isArray(parsed.palette)
    ? parsed.palette.filter(
        (c): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c.trim())
      )
    : [];
  const rawPalette =
    paletteRaw.length >= 3
      ? paletteRaw.slice(0, 6)
      : [look.bg[0], look.bg[1] || '#171a26', look.accent, look.accent2, look.text, look.muted];

  const title =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? parsed.title.trim().slice(0, 120)
      : fallbackTitle.trim() || defaultUntitledForLang(analysis.language);

  const rawFontFamily =
    typeof parsed.fontFamily === 'string' && parsed.fontFamily.trim()
      ? parsed.fontFamily.trim()
      : defaultFontForLang(analysis.language);

  const rawVisualStyle =
    typeof parsed.visualStyle === 'string' && parsed.visualStyle.trim()
      ? parsed.visualStyle.trim()
      : 'Bespoke kinetic typography and layered Canvas 2D motion graphics';

  let creativeDirection: CreativeDirection;
  let directionFallbackUsed = false;
  if (opts?.sharedCreativeDirection) {
    creativeDirection = opts.sharedCreativeDirection;
  } else {
    const dirNorm = normalizeCreativeDirection({
      raw: parsed.creativeDirection,
      analysis,
      lookHint: lookHint ?? look.id,
      palette: rawPalette,
      fontFamily: rawFontFamily,
      visualStyle: rawVisualStyle,
      skillApplied: opts?.skillApplied,
      skillDirection: opts?.skillDirection,
      skillDirectionNotes: opts?.skillDirectionNotes,
      skillWarnings: opts?.skillWarnings,
    });
    creativeDirection = dirNorm.direction;
    directionFallbackUsed = dirNorm.fallbackUsed;
  }

  const palette = [
    creativeDirection.paletteRoles.background,
    creativeDirection.paletteRoles.backgroundAlt,
    creativeDirection.paletteRoles.accent,
    creativeDirection.paletteRoles.accent2,
    creativeDirection.paletteRoles.text,
    creativeDirection.paletteRoles.muted,
  ];
  const fontFamily = creativeDirection.typeSystem.fontFamily || rawFontFamily;
  const visualStyle = creativeDirection.artDirection || rawVisualStyle;

  const continuityNotes = normalizeContinuityNotes(
    parsed.continuityNotes,
    palette,
    visualStyle,
    scenes
  );

  let scriptMap = opts?.existingScriptMap ?? analysis.scriptMap;
  if (analysis.inputMode === 'describe') {
    scriptMap = buildScriptMapFromNarrationBeats({
      language: analysis.language,
      scenes,
      continuityNotes,
    });
  } else if (scriptMap) {
    scriptMap = enrichScriptMapWithPlan({
      scriptMap,
      scenes,
      beatsMetaMap,
      continuityNotes,
    });
  }

  const subject = normalizePlanSubjectSpec(parsed.subject, opts?.subjectSpec);
  const intentCoverage = normalizeIntentCoverageMap(
    parsed.intentCoverage,
    new Set(scenes.map((s) => s.id))
  );
  const treatment = normalizeDirectorTreatment(parsed.treatment, {
    concept: concept ?? undefined,
    visualStyle,
    look: look.id,
  });
  const world = normalizePlanWorld(parsed.world);

  return {
    title,
    language: analysis.language,
    totalDuration: finalDuration,
    palette,
    fontFamily,
    visualStyle,
    ...(concept ? { concept } : {}),
    ...(treatment ? { treatment } : {}),
    ...(world ? { world } : {}),
    ...(cast ? { cast } : {}),
    ...(subject !== undefined ? { subject } : {}),
    ...(intentCoverage ? { intentCoverage } : {}),
    creativeDirection,
    scenes,
    continuityNotes,
    ...(scriptMap ? { scriptMap } : {}),
    beatsMetaMap,
    directionFallbackUsed,
    missingOptionalSceneFields,
  };
}

function formatBeatsPromptBlock(beats: ScriptBeat[]): string {
  return beats
    .map((b) => {
      const meta: string[] = [];
      if (b.timestampLabel) meta.push(`ts=${b.timestampLabel}`);
      if (b.factsAndNumbers.length > 0) meta.push(`numbers=[${b.factsAndNumbers.join(', ')}]`);
      if (b.entities.length > 0) meta.push(`entities=[${b.entities.join(', ')}]`);
      const suffix = meta.length > 0 ? ` (${meta.join(' · ')})` : '';
      return `- ${b.beatId}${suffix}: ${b.cleanText}`;
    })
    .join('\n');
}

type ParsedCreativeCodePlan = ReturnType<typeof parseCreativeCodePlan>;

/**
 * Strictly salvages a truncated JSON plan response ONLY when:
 * 1) Complete JSON scene objects can be extracted from `"scenes": [...]`, AND
 * 2) Either all required script beats are already covered by those complete scenes (Script mode),
 *    or all expected scenes are present and intact (Describe mode).
 * Returns `null` if ANY required script beat or scene would be dropped.
 */
export function tryStrictTruncatedPlanRepair(params: {
  rawText: string;
  analysis: InputAnalysis;
  fallbackTitle: string;
  lookHint?: LookId;
  expectedSceneCount: number;
  parseOpts?: Parameters<typeof parseCreativeCodePlan>[4];
}): { plan: ParsedCreativeCodePlan; repairedSceneCount: number } | null {
  const cleaned = stripFencesAndNoise(params.rawText);
  if (!cleaned || !/"scenes"\s*:\s*\[/i.test(cleaned)) {
    return null;
  }

  const rawScenes = scanCompleteObjectsInArray(cleaned, 'scenes').filter((obj) => {
    const hasTitleOrLabel =
      (typeof obj.primaryText === 'string' && obj.primaryText.trim().length > 0) ||
      (typeof obj.label === 'string' && obj.label.trim().length > 0);
    const hasVisualOrBeat =
      (typeof obj.visualConcept === 'string' && obj.visualConcept.trim().length > 0) ||
      (typeof obj.motif === 'string' && obj.motif.trim().length > 0) ||
      (Array.isArray(obj.beatIds) && obj.beatIds.length > 0);
    return hasTitleOrLabel && hasVisualOrBeat;
  });

  if (rawScenes.length === 0) {
    return null;
  }

  const title = extractTopLevelStringField(cleaned, 'title');
  const language = extractTopLevelStringField(cleaned, 'language');
  const totalDuration = extractTopLevelNumberField(cleaned, 'totalDuration');
  const palette = extractTopLevelStringArrayField(cleaned, 'palette');
  const fontFamily = extractTopLevelStringField(cleaned, 'fontFamily');
  const visualStyle = extractTopLevelStringField(cleaned, 'visualStyle');
  const rawConcept = extractTopLevelStringField(cleaned, 'concept');
  const cast = scanCompleteObjectsInArray(cleaned, 'cast');
  const subject = extractTopLevelObjectField(cleaned, 'subject');
  const treatment = extractTopLevelObjectField(cleaned, 'treatment');
  const world = extractTopLevelObjectField(cleaned, 'world');
  const intentCoverage = extractTopLevelObjectField(cleaned, 'intentCoverage');
  const creativeDirection = extractTopLevelObjectField(cleaned, 'creativeDirection');
  const continuityNotes = extractTopLevelObjectField(cleaned, 'continuityNotes');
  const beatsMeta = scanCompleteObjectsInArray(cleaned, 'beatsMeta');

  const reconstructed = JSON.stringify({
    ...(title ? { title } : {}),
    ...(language ? { language } : {}),
    ...(totalDuration !== undefined ? { totalDuration } : {}),
    ...(palette && palette.length > 0 ? { palette } : {}),
    ...(fontFamily ? { fontFamily } : {}),
    ...(visualStyle ? { visualStyle } : {}),
    ...(rawConcept ? { concept: rawConcept } : {}),
    ...(treatment ? { treatment } : {}),
    ...(world ? { world } : {}),
    ...(cast.length > 0 ? { cast } : {}),
    ...(subject ? { subject } : {}),
    ...(intentCoverage ? { intentCoverage } : {}),
    ...(creativeDirection ? { creativeDirection } : {}),
    ...(continuityNotes ? { continuityNotes } : {}),
    ...(beatsMeta.length > 0 ? { beatsMeta } : {}),
    scenes: rawScenes,
  });

  let parsed: ParsedCreativeCodePlan;
  try {
    parsed = parseCreativeCodePlan(
      reconstructed,
      params.analysis,
      params.fallbackTitle,
      params.lookHint,
      params.parseOpts
    );
  } catch {
    return null;
  }

  if (params.analysis.inputMode === 'script') {
    const allowedIds = params.parseOpts?.allowedBeatIds;
    const allBeats = (params.parseOpts?.existingScriptMap ?? params.analysis.scriptMap)?.beats ?? [];
    const requiredBeats = allowedIds
      ? allBeats.filter((b) => allowedIds.has(b.beatId))
      : allBeats;
    if (requiredBeats.length === 0) {
      return null;
    }
    const subsetMap: ScriptMap = {
      ...(params.parseOpts?.existingScriptMap ?? params.analysis.scriptMap!),
      beats: requiredBeats,
    };
    const cov = evaluateBeatCoverage({
      scriptMap: subsetMap,
      scenes: parsed.scenes,
    });
    if (cov.uncoveredBeats.length > 0) {
      return null;
    }
    if (requiredBeats.length >= 2 && !cov.usedExplicitBeatIds) {
      return null;
    }
  } else {
    const minScenes = Math.max(2, params.expectedSceneCount);
    if (rawScenes.length < minScenes) {
      return null;
    }
  }

  return { plan: parsed, repairedSceneCount: rawScenes.length };
}

export function buildDirectorPlanPrompts(params: {
  title: string;
  analysis: InputAnalysis;
  aspect: AspectRatio;
  width: number;
  height: number;
  hasUploadedImage: boolean;
  skillDirectionNotes?: string;
  skillLookHint?: LookId;
  creativeBrief?: CreativeBrief;
  compactSchema?: boolean;
  timeline?: VoiceTimeline;
  segmentContext?: {
    segment: ScriptSegment;
    beats: ScriptBeat[];
    totalSegments: number;
    sharedContinuityNotes?: ContinuityNotes;
    sharedCreativeDirection?: CreativeDirection;
    previousSceneLabel?: string;
    targetSegmentDurationSec: number;
    suggestedSegmentSceneCount: number;
  };
}): { systemInstruction: string; prompt: string } {
  const { analysis, aspect, width, height, segmentContext, creativeBrief } = params;
  const compactSchema = Boolean(params.compactSchema);
  const langName =
    analysis.language === 'bn'
      ? 'Bengali (বাংলা)'
      : analysis.language === 'hi'
        ? 'Hindi (हिन्दी)'
        : analysis.language === 'ar'
          ? 'Arabic (العربية)'
          : 'English';
  const isPortrait = aspect === '9:16' || aspect === '4:5';
  const targetDuration = segmentContext
    ? segmentContext.targetSegmentDurationSec
    : analysis.targetSeconds;
  const suggestedScenes = segmentContext
    ? segmentContext.suggestedSegmentSceneCount
    : analysis.shotCount;

  const hasSharedDir = Boolean(segmentContext?.sharedCreativeDirection);

  const layoutVocab = isPortrait ? PORTRAIT_LAYOUTS : LANDSCAPE_LAYOUTS;
  const layoutListText = layoutVocab.join(' | ');
  const briefContractBlock = creativeBrief ? formatCreativeBriefContract(creativeBrief) : '';
  const briefPlaybookBlock = creativeBrief
    ? `VIDEO KIND PLAYBOOK (${creativeBrief.videoKind}): ${getVideoKindPlaybook(creativeBrief.videoKind)}. Respect the chosen total duration of ${targetDuration}s.`
    : '';

  const policyHint = resolveSafeScreenTextPolicy({
    creativeBrief,
    userText: analysis.sourceText,
    analysis,
  });

  const systemInstruction = `You are a professional video editor and Creative Director planning a bespoke motion graphics (2D Canvas or 3D Three.js) video.
Return ONLY valid JSON matching the requested schema. No markdown fences or extra commentary.

Thinking Process (Stage 2 Direct -> Stage 3 Storyboard):
First decide the core visual concept, visual metaphor from the topic, look, pacing, and renderMode ("2d" or "3d") inside \`treatment\`; THEN design the narrative beats; THEN break the story into shots.

Creative Director & Quality Rules:
1. Target language is ${langName} (code "${analysis.language}"). ALL text (title, labels, primaryText, secondaryText, narration) MUST be in ${langName}. Never emit English placeholders inside non-English videos.
2. Topic Metaphors & Grounding: Derive EVERY visual metaphor directly from the user's topic, \`coreMessage\`, and \`metaphors\`. NEVER use a vehicle, character, or unrelated object unless the topic is about it or the user asked. Respect \`avoid\` strictly, and give EVERY scene a non-empty \`serves\` string identifying which brief metaphor or mustShow item it serves.
3. Mode: ${
    analysis.inputMode === 'script'
      ? 'SCRIPT MODE — cover EVERY beatId faithfully in exact chronological order without omitting, translating, or rewriting the user script meaning. Map every beatId to >=1 scene via scenes[i].beatIds.'
      : 'DESCRIBE MODE — turn the user idea into a compelling spoken-narration storyboard first (concise narration per scene in target language) with a crisp hook, clear middle progression, and strong ending payoff.'
  }
4. Art & Contrast Rules: Pick a cohesive visual mood (reuse looks guidance below), enforce WCAG contrast >= 4.5:1 for text/muted on background/surface, enforce type-size floors (headlineFloorRatio >= 0.07, bodyFloorRatio >= 0.04, captionFloorRatio >= 0.032 relative to min(w,h)), and lock 2-4 transitions from ["crossfade","accent-wipe","slide-left","scale-through","wipe-up","zoom-in","cut","flash-cut","dip-to-black"].
5. Storyboard Craft & Medium Justification: Choose each scene's \`visualMedium\` ("literal_illustration"|"diagram"|"chart"|"ui_demo"|"kinetic_type"|"geometric_motion"|"metaphor"|"uploaded_image"|"mixed") and matching \`visualNeed\` based on clarity — NEVER repeat \`text_only\` / \`kinetic_type\` beyond <= 30% of scenes. Never repeat the same off-topic \`mainSubject\` across scenes.
6. Runtime Choreography Vocabulary (emit SHORT token names ONLY — runtime handles geometry & animation curves automatically):
   - \`layout\`: choose from [${layoutListText}] — NEVER repeat the same \`layout\` in consecutive scenes!
   - \`transitionIn\` / \`transitionOut\`: choose from ["crossfade","accent-wipe","slide-left","scale-through","wipe-up","zoom-in","cut","flash-cut","dip-to-black"] — NEVER repeat the same \`transitionIn\` in consecutive scenes!
   - \`camera\`: "push-in"|"pan"|"parallax"|"none" (for 3D you may also set \`shot\` / \`worldAction\`).
   - \`motion\`: short combo token "<entrance>+<idle>" where entrance in (fade-rise|pop|slide-left|slide-right) and idle in (float|pulse|sway|orbit), e.g. "fade-rise+float", "pop+pulse", "slide-left+sway".
   - Scale \`complexity\` ("low"|"medium"|"high") and never repeat \`motif\` consecutively.
7. Safe Aspect Framing (${aspect}, ${width}x${height} px, ${targetDuration}s, ~${suggestedScenes} scenes): ${isPortrait ? 'Layouts vary vertical framing across scenes automatically inside safe margins.' : 'Compose balanced focal hierarchy inside >=8% safe margins.'}
DIRECTOR PLAYBOOK (Precedence: user script facts, language & completeness FIRST > Style Card > defaults below):
- Beats: ONE job & ONE focus per scene; hook<=3s; frame 0 is already the hook image (no plain title/logo card unless topic needs it); escalate stakes/info; brief hold before pivot/twist; end short.
- Shot sizes: wide=place/scale, medium=action/talk, close=emotion/key object, extreme-close=shock/detail, insert=objects/text; vary sizes, build tension wide->medium->close, pull-out for reveals.
- Moves: push-in=tension/focus, pull-out=reveal/isolation, pan-left/pan-right/tilt-up/tilt-down=follow/discover, whip=quick switch, handheld=panic/impact, creep=gentle drift; never completely static.
- Cuts & Pace: cut on sentence boundary or action; hard cut or crossfade default; flash-cut=shock/jump; dip-to-black=time passing/ending; slide-left/accent-wipe/wipe-up ONLY for lists/steps (don't switch decorative transitions every scene). Short vertical: 2.5-6s/scene (~4s avg), fast opening, fewer words.
- Mood & Motion: keep one mood whole video, shift only on story beat; subject brighter/saturated than background; keep cast hex colors identical across scenes. Anticipation before big moves, ease-out arrivals, ease-in exits, subtle playful overshoot, secondary motion (cloth/dust/particles)—nothing still.
- Screen text & Variety: Screen Text Policy="${policyHint}". Leave primaryText and secondaryText empty unless the scene needs on-screen text under the policy. <=7 words at once when allowed, never over faces or the subject, emphasize 1 keyword; illustrate literally or via 1 concrete metaphor (avoid lower-third caption/narration cards). Never repeat shot.size AND shot.move consecutively; with 6+ scenes include >=1 wide and >=1 close/extreme-close; vary compositions.${
    params.skillDirectionNotes || briefContractBlock
      ? '\n8. Skill Boundary Rule: Skill notes guide aesthetic mood, typography, colors, motion feel, and pacing ONLY. Style cards are covered too (along with creative briefs): they may guide look, structure, motion, pacing, camera, and audio feel ONLY, and may NEVER override target language, script facts/completeness, Canvas safety contract, or readability/contrast floors (>=4.5:1).'
      : ''
  }`;

  const activeBeats = segmentContext
    ? segmentContext.beats
    : analysis.scriptMap?.beats ?? [];

  const promptParts: string[] = [
    params.title ? `Project Title Hint: ${params.title}` : '',
    segmentContext
      ? `Segment ${segmentContext.segment.index + 1} of ${segmentContext.totalSegments} (${segmentContext.segment.segmentId}): Target Segment Duration: ${targetDuration}s, Suggested Scenes: ${suggestedScenes}${segmentContext.previousSceneLabel ? `, Previous Segment Ended On Scene: "${segmentContext.previousSceneLabel}"` : ''}`
      : `Canvas: ${aspect} (${width}x${height}), Target Duration: ${targetDuration}s, Suggested Scenes: ${suggestedScenes}`,
    !hasSharedDir
      ? `Built-in Visual Look References (select colors & contrast >=4.5:1 inspired by topic, with NO Skill required):\n${formatLooksForPrompt()}`
      : '',
    params.hasUploadedImage
      ? 'User uploaded an image asset (state.images.uploaded) — feature it via visualMedium="uploaded_image" in 1-2 key scenes.'
      : '',
    params.skillDirectionNotes
      ? `Creative Skill Direction Notes (advisory style/pacing only):\n${params.skillDirectionNotes}`
      : '',
    briefContractBlock,
    briefPlaybookBlock,
    params.skillLookHint ? `Preferred visual mood hint: ${params.skillLookHint}` : '',
    segmentContext?.sharedCreativeDirection
      ? `Shared CreativeDirection (MUST preserve artDirection, paletteRoles, typeSystem, motionLanguage, transitionVocabulary unchanged):\n${JSON.stringify(segmentContext.sharedCreativeDirection)}`
      : '',
    segmentContext?.sharedContinuityNotes
      ? `Shared Continuity Notes (preserve naming & recurring subjects):\n${JSON.stringify(segmentContext.sharedContinuityNotes)}`
      : '',
  ];

  if (analysis.inputMode === 'script' && activeBeats.length > 0) {
    promptParts.push(
      `Ordered Script Beats to cover 100% (reference ONLY these beatIds in scenes[i].beatIds):\n${formatBeatsPromptBlock(activeBeats)}`
    );
  } else {
    promptParts.push(
      `User ${analysis.inputMode === 'script' ? 'Script' : 'Brief'}:\n"""\n${analysis.sourceText}\n"""`
    );
  }

  // Sync Contract (docs/SYNC_CONTRACT.md): supply deterministic sentence boundaries so the planner never guesses timing.
  if (params.timeline && params.timeline.sentences.length > 0 && !segmentContext) {
    const tlLines = params.timeline.sentences
      .slice(0, 48)
      .map((s) => `[${s.index}] ${s.start.toFixed(2)}-${s.end.toFixed(2)}: ${s.text}`)
      .join('\n');
    promptParts.push(
      `VOICE/SCRIPT TIMELINE (source=${params.timeline.source}, duration=${params.timeline.duration}s; contract: docs/SYNC_CONTRACT.md):
- Set totalDuration = ${params.timeline.duration}. Scene start/end MUST snap to timeline sentence boundaries (<= ${SYNC_TOLERANCE_SEC}s drift, zero gaps/overlaps). Never extend past ${params.timeline.duration}s.
${tlLines}`
    );
  }

  const briefSchemaHint = creativeBrief
    ? `${creativeBrief.subjectSpec ? '"subject": { "name": string, "parts": string[], "proportions": string }, ' : ''}"intentCoverage": { "<mustShow item>": ["scene_id"] }, `
    : '';
  const treatmentSchemaHint =
    '"treatment": { "concept": string, "visualMetaphor": string, "look": string, "renderMode": "2d|3d", "pacing": string, "transitionStyle": string, "motionStyle": string, "soundStyle": string, "whyThisMode": string }, ';

  if (compactSchema) {
    promptParts.push(
      `COMPACT SCHEMA MODE (keep output concise so EVERY required scene & beat finishes inside the token limit):
- Keep visualConcept <= 10 words, visual (optional, <= 12 words), Leave primaryText and secondaryText empty ("") unless the scene needs on-screen text under Screen Text Policy="${policyHint}" (primaryText concise, secondaryText <= 14 words when needed). Omit concept, top-level cast, scene focus, and scene cast; keep ONLY beat, shot, mood, and serves per scene.
- Output ONLY these required fields (OMIT verbose descriptions):
{ "title": string, "language": "${analysis.language}", "totalDuration": ${targetDuration}, "palette": [bg1, bg2, accent1, accent2, text, muted], "fontFamily": "${defaultFontForLang(analysis.language)}", "visualStyle": string, ${treatmentSchemaHint}${briefSchemaHint}${
        hasSharedDir
          ? ''
          : '"creativeDirection": { "contentKind": "education|tech|business|story|news|how-to|abstract", "artDirection": string, "paletteRoles": { "background": hex, "backgroundAlt": hex, "surface": hex, "accent": hex, "accent2": hex, "text": hex, "muted": hex }, "transitionVocabulary": string[] }, '
      }"scenes": [{ "id": string, "label": string, "start": number, "end": number, ${
        analysis.inputMode === 'script' ? '"beatIds": string[], ' : '"narration": string, '
      }"serves": string, "beat"?: "hook|setup|escalation|pivot|reveal|twist|payoff|explain|example|proof|cta", "shot": { "size": "wide|medium|close|extreme-close|insert", "move": "push-in|pull-out|pan-left|pan-right|tilt-up|tilt-down|whip|handheld|creep|none" }, "mood"?: "day|night|golden|danger|calm|neutral", "visualConcept": string, "primaryText"?: string, "secondaryText"?: string, "motif": string, "layout": "${layoutListText}", "camera": "push-in|pan|parallax|none", "transition": string, "transitionIn": string, "transitionOut": string, "motion": "fade-rise+float|pop+pulse|slide-left+sway|slide-right+orbit", "mainSubject": string, "visualNeed": "literal_subject|chart|comparison|ui|metaphor|text_only", "visualMedium": "literal_illustration|diagram|chart|ui_demo|kinetic_type|geometric_motion|metaphor|uploaded_image|mixed", "visual"?: string }] }.`
    );
  } else {
    const directionSchemaHint = hasSharedDir
      ? ''
      : '"creativeDirection": { "contentKind": "education|tech|business|story|news|how-to|abstract", "artDirection": string, "paletteRoles": { "background": hex, "backgroundAlt": hex, "surface": hex, "accent": hex, "accent2": hex, "text": hex, "muted": hex }, "typeSystem": { "fontFamily": string, "headlineWeight": 800, "bodyWeight": 500, "headlineFloorRatio": 0.07, "bodyFloorRatio": 0.04, "captionFloorRatio": 0.032, "numberTreatment": string, "keywordEmphasis": string }, "motionLanguage": { "feel": "calm|snappy|editorial|kinetic", "easingFamily": "easeOutCubic|easeInOutCubic|easeOutQuart|spring", "movementCadence": string }, "pacing": { "hookLengthSec": number, "avgSceneLengthSec": number, "density": "spacious|balanced|dense" }, "transitionVocabulary": string[], "complexityBudget": "low|medium|high" }, ';

    promptParts.push(
      `Use SHORT tokens. Include "treatment" first (director vision), then "scenes" with "serves" naming which metaphor or mustShow item each scene serves. If "treatment.renderMode" is "3d", include top-level "world": { "environment": string, "objects": [{ "name": string, "parts": string[], "isCharacter"?: boolean, "pose"?: "idle|walk|wave|sit|point|nod" }] } (set "isCharacter": true and optional "pose" on human/presenter characters) and per-scene "worldAction". Leave primaryText and secondaryText empty unless the scene needs on-screen text under Screen Text Policy="${policyHint}".${creativeBrief && creativeBrief.mustShow.length > 0 ? ' Map EVERY mustShow item to at least one scene id in "intentCoverage".' : ''}
Return JSON with keys: { "title": string, "language": "${analysis.language}", "totalDuration": ${targetDuration}, "palette": [bg1, bg2, accent1, accent2, text, muted], "fontFamily": "${defaultFontForLang(analysis.language)}", "visualStyle": string, "concept"?: string, ${treatmentSchemaHint}"world"?: { "environment": string, "objects": [{ "name": string, "parts": string[], "isCharacter"?: boolean, "pose"?: "idle|walk|wave|sit|point|nod" }] }, "cast"?: [{ "name": string, "skin": hex, "hair": hex, "top": hex, "bottom": hex, "trait": string }], ${briefSchemaHint}${directionSchemaHint}"continuityNotes": { "recurringSubjects": string[], "palette": string[], "naming": Record<string,string>, "visualStyle": string, "tone": string }, "scenes": [{ "id": string, "label": string, "start": number, "end": number, ${
        analysis.inputMode === 'script' ? '"beatIds": string[], ' : '"narration": string, '
      }"serves": string, "beat"?: "hook|setup|escalation|pivot|reveal|twist|payoff|explain|example|proof|cta", "shot": { "size": "wide|medium|close|extreme-close|insert", "move": "push-in|pull-out|pan-left|pan-right|tilt-up|tilt-down|whip|handheld|creep|none" }, "worldAction"?: string, "focus"?: string, "mood"?: "day|night|golden|danger|calm|neutral", "cast"?: string[], "visualConcept": string, "primaryText"?: string, "secondaryText"?: string, "motif": string, "layout": "${layoutListText}", "camera": "push-in|pan|parallax|none", "transition": string, "transitionIn": string, "transitionOut": string, "motion": "fade-rise+float|pop+pulse|slide-left+sway|slide-right+orbit", "mainSubject": string, "emphasisTarget": string, "visualNeed": "literal_subject|chart|comparison|ui|metaphor|text_only", "visualMedium": "literal_illustration|diagram|chart|ui_demo|kinetic_type|geometric_motion|metaphor|uploaded_image|mixed", "visual"?: string, "complexity": "low|medium|high", "continuityNote"?: string }] }.`
    );
  }

  return {
    systemInstruction,
    prompt: promptParts.filter(Boolean).join('\n\n'),
  };
}

function buildStoryboardRepairPrompts(params: {
  analysis: InputAnalysis;
  direction: CreativeDirection;
  scenes: PlannedCodeScene[];
  issues: Array<{ sceneIds: string[]; reason: string }>;
  aspect: AspectRatio;
  width: number;
  height: number;
}): { systemInstruction: string; prompt: string } {
  const offendingSet = new Set(params.issues.flatMap((it) => it.sceneIds));
  const offendingScenes = params.scenes.filter((s) => offendingSet.has(s.id));
  const compactContext = params.scenes.map((s) => ({
    id: s.id,
    motif: s.motif,
    visualMedium: s.visualMedium,
    layout: s.composition?.layout,
    transitionIn: s.transitionIn,
    complexity: s.complexity,
  }));

  return {
    systemInstruction: `You are repairing ONLY the flagged storyboard scenes for a ${params.aspect} (${params.width}x${params.height}) Canvas 2D video in language "${params.analysis.language}".
Keep the CreativeDirection and all non-flagged scenes unchanged. Do NOT regenerate the whole plan. Return ONLY JSON: {"scenes": [...corrected offending scenes with original ids...]}.`,
    prompt: [
      `CreativeDirection:\n${JSON.stringify({
        contentKind: params.direction.contentKind,
        artDirection: params.direction.artDirection,
        transitionVocabulary: params.direction.transitionVocabulary,
        pacing: params.direction.pacing,
      })}`,
      `Offending scenes & issues to fix:\n${JSON.stringify(params.issues)}`,
      `Current offending scenes:\n${JSON.stringify(offendingScenes)}`,
      `Full storyboard sequence context (for avoiding consecutive repeats):\n${JSON.stringify(compactContext)}`,
    ].join('\n\n'),
  };
}

function buildCoverageRepairPrompts(params: {
  analysis: InputAnalysis;
  uncoveredBeats: ScriptBeat[];
  existingScenes: PlannedCodeScene[];
  continuityNotes?: ContinuityNotes;
  aspect: AspectRatio;
  width: number;
  height: number;
}): { systemInstruction: string; prompt: string } {
  const { analysis, uncoveredBeats, existingScenes, continuityNotes } = params;
  const compactExisting = existingScenes.map((s) => ({
    id: s.id,
    label: s.label,
    beatIds: s.beatIds ?? [],
  }));
  return {
    systemInstruction: `You are repairing beat coverage for a Script-mode Canvas 2D storyboard (${params.aspect}, ${params.width}x${params.height}, language="${analysis.language}").
Do NOT regenerate already-covered scenes. Output ONLY JSON with scenes covering the missing beatIds below, in exact language "${analysis.language}".`,
    prompt: [
      `Uncovered Script Beats that MUST be covered verbatim in meaning & numbers:\n${formatBeatsPromptBlock(uncoveredBeats)}`,
      continuityNotes
        ? `Continuity Notes:\n${JSON.stringify(continuityNotes)}`
        : '',
      `Already planned scenes (keep these intact; return ONLY new/repaired scenes for uncovered beatIds):\n${JSON.stringify(compactExisting)}`,
      `Return JSON with keys: { "beatsMeta": [{ "beatId": string, "mainMessage": string, "mainSubject": string, "action": string, "whatViewerMustUnderstand": string, "emphasisTarget": string, "visualNeed": "literal_subject"|"chart"|"comparison"|"ui"|"metaphor"|"text_only", "visualNeedReason": string }], "scenes": [{ "id": string, "label": string, "start": number, "end": number, "beatIds": string[], "visualConcept": string, "primaryText"?: string, "secondaryText"?: string, "motif": string, "transition": string, "mainSubject": string, "emphasisTarget": string, "visualNeed": "literal_subject"|"chart"|"comparison"|"ui"|"metaphor"|"text_only", "visualNeedReason": string }] }.`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}

function buildIntentCoverageRepairPrompts(params: {
  missingItems: string[];
  scenes: PlannedCodeScene[];
  language: DetectedLanguage;
  brief: CreativeBrief;
}): { systemInstruction: string; prompt: string } {
  const compactScenes = params.scenes.map((s) => ({
    id: s.id,
    label: s.label,
    beat: s.beat,
    visualConcept: s.visualConcept,
    visual: s.visual,
    primaryText: s.primaryText,
  }));
  return {
    systemInstruction: `You are repairing plan intentCoverage so every explicit user brief requirement is mapped to >=1 scene in language "${params.language}". Return STRICT JSON only: { "intentCoverage": { "<mustShow item>": ["scene_id", ...] }, "sceneUpdates"?: [{ "id": "scene_id", "visualConcept"?: string, "visual"?: string, "primaryText"?: string }] }.`,
    prompt: [
      `Missing mustShow items:\n${params.missingItems.map((m, i) => `${i + 1}. "${m}"`).join('\n')}`,
      `Brief Subject: ${params.brief.subject}`,
      `Planned scenes:\n${JSON.stringify(compactScenes)}`,
    ].join('\n\n'),
  };
}

export function buildCodeWriterPrompts(params: {
  plan: CreativeCodePlan;
  analysis: InputAnalysis;
  aspect: AspectRatio;
  width: number;
  height: number;
  fps: VideoFps;
  hasUploadedImage: boolean;
  skillDirectionNotes?: string;
  creativeBrief?: CreativeBrief;
}): { systemInstruction: string; prompt: string } {
  const { plan, aspect, width, height, fps, analysis, creativeBrief } = params;
  const isPortrait = aspect === '9:16' || aspect === '4:5';
  const isComplexIndicOrArabic =
    plan.language === 'bn' || plan.language === 'hi' || plan.language === 'ar';
  const effectiveSubjectSpec = plan.subject ?? creativeBrief?.subjectSpec ?? null;
  const briefContractBlock = creativeBrief ? formatCreativeBriefContract(creativeBrief) : '';
  const subjectConsistencyRule = effectiveSubjectSpec
    ? `9. SHARED SUBJECT CONSISTENCY ("${effectiveSubjectSpec.name}"): Define ONE shared top-level drawing function \`function drawSubject(ctx, api, pose, explode, light)\` (or equivalent reusable module) that draws "${effectiveSubjectSpec.name}" (${effectiveSubjectSpec.proportions}) with at least ${Math.max(6, effectiveSubjectSpec.parts.length)} distinct named parts [${effectiveSubjectSpec.parts.join(', ')}]. Accept an \`explode\` parameter (0 .. 1) that smoothly separates, rotates, and reassembles those named parts on exploded/feature beats, and reuse that exact function across every scene so the subject looks identical throughout the video.`
    : '';

  const systemInstruction = `You are a Principal Motion Graphics & Canvas 2D Graphics Engineer.
Your job is to write COMPLETE, EXECUTABLE, DETERMINISTIC JavaScript Canvas 2D rendering code for a motion graphics video.
Output ONLY pure JavaScript code (no markdown fences, no commentary outside JS comments).

REQUIRED ENTRY POINT:
You MUST define a top-level function:
  function renderFrame(ctx, state, api) { ... }

RUNTIME ARGUMENTS AVAILABLE:
1) ctx: CanvasRenderingContext2D sized to state.width x state.height.
2) state: {
   t: number (seconds, 0 .. duration),
   duration: number (${plan.totalDuration}),
   progress: number (0 .. 1),
   width: number (${width}),
   height: number (${height}),
   fps: number (${fps}),
   frame: number,
   aspect: "${aspect}",
   language: "${plan.language}",
   title: string,
   images: { uploaded?: ImageBitmap }
}
3) api: Deterministic motion & directing toolkit:
   - Math/RNG/Color: clamp, lerp, invLerp, remap, smoothstep, easeIn, easeOut, easeInOut, easeOutCubic, easeInOutCubic, easeOutQuart, easeOutExpo, easeOutBack, easeOutElastic, spring; rand(seed), createRng(seed), noise1D(x), noise2D(x,y); rgba(hex,alpha), mixColor(a,b,t)
   - Directing & World Helpers (SCENE = SHOT):
     * api.shot(ctx, state, localT, dur, shot, drawWorld) -> frames a directed world camera. shot={ size:"wide"|"medium"|"close"|"extreme-close"|"insert", focus:{x,y}, move:"push-in"|"pull-out"|"pan-left"|"pan-right"|"tilt-up"|"tilt-down"|"whip"|"handheld"|"creep", roll?, shake? }. Draw world backgrounds oversized (-0.6W..1.6W, -0.6H..1.6H) so camera moves never reveal edges.
     * api.actor.draw(ctx, o) -> {x,y,w,h}: o={ x, y, h, pose, toPose?, blend?, expression, facing, colors:{skin,hair,top,bottom,outline}, lookAt?, t, silhouette? }. Poses: idle|talk|walk|run|point|shock|cheer|think|scared|sleep. Expressions: neutral|happy|sad|angry|surprised|scared|smirk|sly. api.actor.castShadow(ctx, o, wall, color?, alpha?) casts flattened ground/wall shadow.
     * api.light: mood(name)->{bgTop,bgBottom,ambient,accent,shadow} (day|night|golden|danger|calm|neutral), vignette(ctx,state,str,col?), spot(ctx,x,y,r,{color,intensity}), cone(ctx,x,y,ang,spread,len,{color,intensity}), darkness(ctx,state,lvl,holes?), grain(ctx,state,amt), flash(ctx,state,alpha,col?).
     * api.transition(ctx, state, t, start, end, transIn, transOut, drawFn, opts?) -> info {active,visible,localT,duration,progress,enter,exit,opacity}. Presets: crossfade|accent-wipe|slide-left|scale-through|wipe-up|zoom-in|cut|flash-cut|dip-to-black. Pass {accentColor} in opts.
     * api.cam(ctx, state, localT, dur, mode, fn, opts?) & api.cam.layer(ctx, state, localT, dur, depth, fn) remain available.
     * api.motion: entrance(localT,preset,opts?), idle(localT,preset,opts?), emphasis(localT,dur,preset,opts?), exit(localT,dur,preset,opts?), stagger(idx,localT,opts?).
     * api.layout(name, state, opts?) -> {name,isPortrait,align,safe,badge,title,hero,caption,stage,accentBar} (use ONLY for text/chart/infographic scenes; portrait: centered-hero|stacked-zones|split-vertical|data-stage|rule-of-thirds|poster; landscape: split-left|centered-hero|split-right|data-stage|rule-of-thirds|poster).
     * api.timeline (read-only; contract docs/SYNC_CONTRACT.md): .sentences ([{index,text,start,end,words}]), .at(t)->{index,text,progress,start,end}|null, .nextCut(t)->number|null, .isPause(t)->boolean. Scene boundaries MUST snap to api.timeline sentence boundaries. Never hardcode timings that contradict the timeline.
   - Containers & Text: getSafeRect(state,opts?), drawCard(ctx,rect,opts)->inner, drawTextInRect(ctx,text,rect,opts), drawTextBox, measureTextBox, roundRect, drawPolygon, drawArrow, drawProgressRing, drawGridBackground, drawGlowOrb, drawCoverImage, fontStack, sceneTiming.

SCENE = SHOT LOOP (world & actors inside api.shot; brief-requested screen titles after):
  for (const sc of SCENES) {
    api.transition(ctx, state, state.t, sc.start, sc.end, sc.transitionIn, sc.transitionOut, function(info) {
      api.shot(ctx, state, info.localT, info.duration, sc.shot, function() {
        // Draw oversized sky/room (-0.6W..1.6W) using api.light.mood(...), reusable props, drawSubject(...), api.actor.castShadow + api.actor.draw, and api.light.spot/cone/darkness
      });
      // Screen-space titles ONLY when the brief asks for them, AFTER api.shot using api.getSafeRect, api.drawCard + api.drawTextInRect (use api.layout ONLY for text/chart/infographic scenes)
    }, { accentColor: PAL.accent });
  }

NON-NEGOTIABLE ENGINEERING & SECURITY CONSTRAINTS:
1. NEVER use window, document, globalThis, self, fetch, XMLHttpRequest, WebSocket, localStorage, indexedDB, eval, Function, import, export, setTimeout, setInterval, requestAnimationFrame, navigator, location, __proto__, constructor, prototype, or HTML tags.
2. MUST BE 100% DETERMINISTIC from state.t: Precompute static particle/node arrays ONCE at top level using api.createRng(12345). Inside renderFrame(ctx, state, api), NEVER mutate shared global scene arrays or depend on previous frames.
3. DIRECTED SHOT VARIETY & SAFE SCREEN OVERLAYS: Vary \`shot.size\` and \`shot.move\` via \`api.shot\` (never repeat the same \`size\` AND \`move\` twice in a row; for 6+ scenes include at least one \`wide\` and one \`close\` or \`extreme-close\`). Do NOT draw captions, subtitles, narration text, or lower-third cards. Screen text is allowed ONLY when the brief asks for it (product name, a 1-3 word feature title, price, call to action), must never cover the subject, and must stay inside api.getSafeRect. Use \`api.layout(sc.layout, state)\` ONLY on text/chart/infographic scenes. Keep entrance travel <= safe.S * 0.05.
4. CARDS, ACCENTS & INTERNAL PADDING: Whenever drawing a card, call \`const inner = api.drawCard(ctx, cardRect, ...)\` and render text inside \`inner\` using \`api.drawTextInRect\`. Never place text at \`card.x\` with \`align: 'center'\`, and NEVER let an accent bar or decoration overlap the first glyphs of a title (leave a clear gap after any accent line).
5. CONTINUOUS MOTION, WORLD CONSISTENCY & HOOK: Keep every scene alive with \`api.shot\` (never frozen >1s), consistent \`api.actor\` \`colors\` for recurring characters, consistent \`api.light.mood\` (shift only on story beats), and an immediate hook visible on frame 0 (\`t = 0\`, e.g. \`cut\` entry or lit opening).
6. ZERO BLANK FRAMES & REAL TRANSITIONS: Paint a full opaque multi-stop background gradient across [0, duration] BEFORE drawing scenes, and never let the whole screen flash white/grey unless \`flash-cut\` is planned. Execute each scene's planned \`transitionIn\` / \`transitionOut\` through \`api.transition(...)\`.
7. BESPOKE CANVAS 2D PRIMITIVES: Match each scene's \`visualMedium\`, \`motif\`, and optional \`visual\`. Every object is drawn in code from Canvas 2D primitives (paths, arcs, gradients, shadows); define each recurring object once as a function and reuse it so it looks the same across scenes.
8. TYPOGRAPHY & LANGUAGE SAFETY: Use \`api.drawTextInRect\` or \`api.drawTextBox\` with \`fontFamily: "${plan.fontFamily}"\`, \`language: "${plan.language}"\`, ${isComplexIndicOrArabic ? 'lineHeight >= 1.34' : 'lineHeight >= 1.24'}, readable mobile font sizes (titles >= \`safe.S * 0.052\`, body >= \`safe.S * 0.032\`), and NEVER emit raw \`ctx.fillText\` or English placeholder text inside non-English scenes.${subjectConsistencyRule ? `\n${subjectConsistencyRule}` : ''}`;

  const compactDirection = plan.creativeDirection
    ? {
        contentKind: plan.creativeDirection.contentKind,
        artDirection: plan.creativeDirection.artDirection,
        paletteRoles: plan.creativeDirection.paletteRoles,
        typeSystem: plan.creativeDirection.typeSystem,
        motionLanguage: plan.creativeDirection.motionLanguage,
        pacing: plan.creativeDirection.pacing,
        transitionVocabulary: plan.creativeDirection.transitionVocabulary,
        complexityBudget: plan.creativeDirection.complexityBudget,
      }
    : undefined;

  const screenTextPolicy: ScreenTextPolicy =
    plan.screenTextPolicy ??
    resolveSafeScreenTextPolicy({
      creativeBrief,
      userText: analysis.sourceText,
      analysis,
      scenes: plan.scenes,
    });
  const compactScenes = plan.scenes.map((s) => ({
    id: s.id,
    label: s.label,
    start: s.start,
    end: s.end,
    ...(s.beatIds ? { beatIds: s.beatIds } : {}),
    ...(s.narration ? { narration: s.narration } : {}),
    ...(s.beat ? { beat: s.beat } : {}),
    ...(s.shot ? { shot: s.shot } : {}),
    ...(s.focus ? { focus: s.focus } : {}),
    ...(s.mood ? { mood: s.mood } : {}),
    ...(s.cast && s.cast.length > 0 ? { cast: s.cast } : {}),
    visualConcept: s.visualConcept,
    primaryText: screenTextPolicy === 'none' ? '' : s.primaryText || '',
    secondaryText: screenTextPolicy === 'none' ? '' : s.secondaryText || '',
    motif: s.motif,
    layout: s.composition?.layout || (isPortrait ? 'centered-hero' : 'split-left'),
    camera: s.camera || 'push-in',
    transition: s.transition,
    transitionIn: s.transitionIn || s.transition || 'crossfade',
    transitionOut: s.transitionOut || 'crossfade',
    ...(s.motion ? { motion: s.motion } : {}),
    ...(s.visualNeed ? { visualNeed: s.visualNeed } : {}),
    ...(s.visualMedium ? { visualMedium: s.visualMedium } : {}),
    ...(s.mainSubject ? { mainSubject: s.mainSubject } : {}),
    ...(s.emphasisTarget ? { emphasisTarget: s.emphasisTarget } : {}),
    ...(s.visual ? { visual: s.visual } : {}),
    ...(s.typography ? { typography: s.typography } : {}),
    ...(s.continuityNote ? { continuityNote: s.continuityNote } : {}),
    ...(s.complexity ? { complexity: s.complexity } : {}),
  }));

  const planJson = JSON.stringify(
    {
      title: plan.title,
      language: plan.language,
      totalDuration: plan.totalDuration,
      aspect,
      referenceDimensions: { width, height },
      palette: plan.palette,
      fontFamily: plan.fontFamily,
      visualStyle: plan.visualStyle,
      ...(plan.concept ? { concept: plan.concept } : {}),
      ...(plan.cast && plan.cast.length > 0 ? { cast: plan.cast } : {}),
      ...(effectiveSubjectSpec ? { subject: effectiveSubjectSpec } : {}),
      ...(compactDirection ? { creativeDirection: compactDirection } : {}),
      ...(plan.continuityNotes ? { continuityNotes: plan.continuityNotes } : {}),
      scenes: compactScenes,
    },
    null,
    2
  );

  const beatIntelBlock =
    plan.scriptMap && plan.scriptMap.beats.length > 0
      ? `Script Beat Map & Visual Needs (${plan.scriptMap.beats.length} beats — cover EVERY beat visually):\n${plan.scriptMap.beats
          .map((b) => {
            const tags = [
              b.visualNeed ? `visualNeed=${b.visualNeed}` : '',
              b.emphasisTarget ? `emphasis="${b.emphasisTarget}"` : '',
              b.factsAndNumbers.length > 0 ? `facts=[${b.factsAndNumbers.join(', ')}]` : '',
            ]
              .filter(Boolean)
              .join(' | ');
            return `- ${b.beatId}${tags ? ` (${tags})` : ''}: ${b.cleanText}`;
          })
          .join('\n')}`
      : `Original ${analysis.inputMode === 'script' ? 'Script' : 'Idea'} Language (${analysis.language}):\n${analysis.sourceText}`;

  const directionContractBlock = compactDirection
    ? `DIRECTION CONTRACT (follow strictly):
- Mood & Art Direction: ${compactDirection.artDirection} (${compactDirection.contentKind}, motion=${compactDirection.motionLanguage.feel}/${compactDirection.motionLanguage.easingFamily})
- Palette Roles: bg=${compactDirection.paletteRoles.background}, bgAlt=${compactDirection.paletteRoles.backgroundAlt}, surface=${compactDirection.paletteRoles.surface}, accent=${compactDirection.paletteRoles.accent}, accent2=${compactDirection.paletteRoles.accent2}, text=${compactDirection.paletteRoles.text}, muted=${compactDirection.paletteRoles.muted} (keep contrast >= 4.5:1)
- Type Floors: headline >= Math.round(safe.S * ${compactDirection.typeSystem.headlineFloorRatio}), body >= Math.round(safe.S * ${compactDirection.typeSystem.bodyFloorRatio}), numbers=${compactDirection.typeSystem.numberTreatment}, emphasis=${compactDirection.typeSystem.keywordEmphasis}
- Execute EVERY scene's \`transitionIn\`/\`transitionOut\` via \`api.transition\`, camera framing via \`api.shot\` (plus \`api.layout\` on text/chart/infographic scenes), and \`motion\` via \`api.motion\`.`
    : '';

  const prompt = [
    `Write the complete executable JavaScript Canvas 2D video program for this planned video.`,
    params.hasUploadedImage
      ? 'Include `if (state.images && state.images.uploaded)` in at least one featured scene using `api.drawCoverImage(ctx, state.images.uploaded, ...)`.'
      : '',
    params.skillDirectionNotes
      ? `Skill Visual Direction:\n${params.skillDirectionNotes}`
      : '',
    briefContractBlock,
    effectiveSubjectSpec
      ? `SUBJECT FUNCTION CONTRACT:\nImplement a shared \`function drawSubject(ctx, api, pose, explode, light)\` drawing "${effectiveSubjectSpec.name}" (${effectiveSubjectSpec.proportions}) with its ${Math.max(6, effectiveSubjectSpec.parts.length)} distinct parts (${effectiveSubjectSpec.parts.join(', ')}), where \`explode\` in [0..1] visibly separates, rotates, and reassembles parts cleanly inside api.getSafeRect. Call \`drawSubject\` in every scene showing "${effectiveSubjectSpec.name}".`
      : '',
    directionContractBlock,
    `Match each scene's \`beat\`, \`shot\`, \`focus\`, \`mood\`, \`cast\`, \`visualMedium\`, and \`visual\`:
- SCREEN TEXT POLICY = "${screenTextPolicy}". ${screenTextPolicy === 'none' ? 'Do NOT draw scene primaryText/secondaryText titles, subtitles, caption slots, or lower-third bars. Charts/diagrams/kinetic_type may keep their own labels via api.drawTextInRect.' : 'Render brief-requested product/feature/CTA text ONLY inside api.getSafeRect(state) without covering the subject or overlapping accent bars; NEVER draw captions, subtitles, narration text, or lower-third cards.'}
- Draw every scene with \`api.shot(ctx, state, info.localT, info.duration, sc.shot, ...)\` honoring \`sc.shot.size\` & \`sc.shot.move\` while keeping the subject inside \`api.getSafeRect(state)\`.
- Call \`api.light.mood(sc.mood)\` for backdrop & ambient lighting; make \`sc.focus\` the largest, brightest element in the shot.
- Pass identical \`api.actor\` \`colors\` matching the named top-level \`cast\` entry across scenes.
- Use \`api.layout\` inside \`L.hero\`/\`L.stage\` for "chart"/"diagram"/"comparison"/"ui_demo", and keep kinetic display headlines clean inside \`api.getSafeRect(state)\` for "kinetic_type"/"text_only".`,
    beatIntelBlock,
    plan.timeline && plan.timeline.sentences.length > 0
      ? `Voice/Script Timeline Contract (docs/SYNC_CONTRACT.md — read at runtime via api.timeline; total=${plan.timeline.duration}s):\n${plan.timeline.sentences
          .slice(0, 48)
          .map((s) => `[${s.index}] ${s.start.toFixed(2)}-${s.end.toFixed(2)}: ${s.text}`)
          .join('\n')}`
      : '',
    `Creative Plan JSON:\n${planJson}`,
    `Remember: Output ONLY valid strict-mode JavaScript defining top-level helpers/constants and \`function renderFrame(ctx, state, api)\`. Use \`api.transition\`, \`api.shot\`, \`api.actor\`, \`api.light\`, \`api.motion\`, \`api.timeline\`, \`api.drawCard\`, and \`api.drawTextInRect\` (and \`api.layout\` for text/chart scenes). Do NOT draw captions, subtitles, narration text, or lower-third cards. Scene boundaries MUST snap to api.timeline sentence boundaries. Do NOT wrap in markdown backticks if possible, and do NOT emit import/export or forbidden browser globals.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { systemInstruction, prompt };
}

function summarizePlanDirectingBrief(plan: CreativeCodePlan): string {
  const parts: string[] = [];
  if (plan.concept) parts.push(`Concept: ${plan.concept}`);
  if (plan.subject) {
    parts.push(`Shared subject: ${plan.subject.name} (${plan.subject.parts.length} parts)`);
  }
  if (plan.cast && plan.cast.length > 0) {
    parts.push(
      `Cast colors: ${plan.cast
        .map((c) => `${c.name}(skin=${c.skin},hair=${c.hair},top=${c.top},bottom=${c.bottom})`)
        .join('; ')}`
    );
  }
  const sceneLines = plan.scenes
    .slice(0, 16)
    .map(
      (s) =>
        `${s.id}[${s.beat || 'explain'}|${s.shot ? `${s.shot.size}/${s.shot.move}` : s.camera || 'push-in'}|mood=${s.mood || 'neutral'}${s.focus ? `|focus=${s.focus}` : ''}${s.cast?.length ? `|cast=${s.cast.join(',')}` : ''}]`
    )
    .join(' ');
  if (sceneLines) parts.push(`Shot list: ${sceneLines}`);
  return parts.join('\n');
}

export function buildRepairPrompt(params: {
  brokenCode: string;
  errors: string[];
  plan: CreativeCodePlan;
  width: number;
  height: number;
  skillDirectionNotes?: string;
  creativeBrief?: CreativeBrief;
}): { systemInstruction: string; prompt: string } {
  const directionNote = params.skillDirectionNotes
    ? `\n\nCreative Direction Notes (advisory style/look only — never override target language, script facts/completeness, or safety contract):\n${params.skillDirectionNotes}`
    : '';
  const briefNote = params.creativeBrief
    ? `\n\n${formatCreativeBriefContract(params.creativeBrief)}`
    : '';
  const shotBrief = summarizePlanDirectingBrief(params.plan);
  const effectivePolicy: ScreenTextPolicy =
    params.plan.screenTextPolicy ??
    computeScreenTextPolicy({
      creativeBrief: params.creativeBrief,
      scenes: params.plan.scenes,
    });
  return {
    systemInstruction: `You are repairing an HTML5 Canvas 2D \`renderFrame(ctx, state, api)\` JavaScript module.
Fix ALL reported syntax/security/runtime/layout/clipping/padding/overlap issues while keeping all scenes, \`api.shot\` (\`shot.size\`/\`shot.move\`), \`api.actor\` (\`cast\` colors), \`api.light.mood\` (\`mood\`), \`beat\`, \`focus\`, \`concept\`, and target language (${params.plan.language}) intact.
SCREEN TEXT POLICY = "${effectivePolicy}". Do NOT draw captions, subtitles, narration text, or lower-third cards.${effectivePolicy === 'none' ? ' Remove all caption/subtitle drawing calls and all reads of layout caption slots (keep chart/diagram labels via api.drawTextInRect if needed).' : ' Screen text is allowed ONLY when the brief asks for it (product name, a 1-3 word feature title, price, call to action), must never cover the subject, and must stay inside api.getSafeRect. Screen text must never overlap any accent line.'}
When fixing text clipping, card padding, or overlap issues, render text inside \`api.getSafeRect(state)\` (or \`api.layout(sc.layout, state)\` for text/chart scenes) with \`const inner = api.drawCard(ctx, cardRect, ...)\` and \`api.drawTextInRect(ctx, text, inner, opts)\` with \`lineHeight >= 1.34\` for Bengali/Hindi/Arabic.
Output ONLY the complete repaired JavaScript code (no markdown fences, no prose).`,
    prompt: `Errors to fix:\n${params.errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}\n\nTarget dimensions: ${params.width}x${params.height}, duration: ${params.plan.totalDuration}s.${shotBrief ? `\n${shotBrief}` : ''}${directionNote}${briefNote}\n\nBroken Code:\n${params.brokenCode}`,
  };
}

export function buildBestPolishPrompt(params: {
  code: string;
  plan: CreativeCodePlan;
  analysis: InputAnalysis;
}): { systemInstruction: string; prompt: string } {
  const shotBrief = summarizePlanDirectingBrief(params.plan);
  return {
    systemInstruction: `You are a Lead Motion Designer reviewing an executable Canvas 2D video program.
Upgrade visual directing using \`api.shot\`, \`api.actor\`, \`api.light\`, \`api.transition\` (including \`cut\`, \`flash-cut\`, \`dip-to-black\`), \`api.motion\` (\`entrance\`, \`idle\`, \`emphasis\`, \`stagger\`), and \`api.layout\` (for text/chart scenes). Preserve planned \`concept\`, \`cast\` colors, \`beat\`, \`shot\` (\`size\`/\`move\`), \`focus\`, \`mood\`, and scene \`cast\`, keep \`sc.focus\` largest/brightest, keep screen-space titles out of captions/lower-thirds (no captions/subtitles/lower-third cards; only brief-requested titles inside \`api.getSafeRect(state)\` not covering the subject or accent bars), and respect \`api.drawCard\` padding.
Ensure all content matches language "${params.plan.language}" without English placeholders and preserves original script meaning.
Keep \`function renderFrame(ctx, state, api)\` deterministic and strictly free of DOM/browser globals.
Output ONLY the complete upgraded JavaScript code.`,
    prompt: `Review & polish this ${params.plan.totalDuration}s Canvas 2D video program for "${params.plan.title}" (${params.analysis.inputMode} mode, language=${params.plan.language})${shotBrief ? `\n${shotBrief}` : ''}:\n\n${params.code}`,
  };
}

// ============================================================================
// T3 Helpers: Screen Text Policy Guard, Topic Fidelity, Voice Duration Cap, 3D Prompts
// ============================================================================

export function resolveSafeScreenTextPolicy(input: {
  creativeBrief?: CreativeBrief | null;
  userText?: string | null;
  analysis?: Pick<InputAnalysis, 'sourceText'> | null;
  scenes?: Array<{ visualMedium?: string; visualNeed?: string }>;
}): ScreenTextPolicy {
  const requestedPolicy = computeScreenTextPolicy({
    creativeBrief: input.creativeBrief,
    userText: input.userText,
    analysis: input.analysis,
  });
  if (requestedPolicy === 'titles') {
    return 'titles';
  }
  const combinedSource = [input.userText ?? '', input.analysis?.sourceText ?? '']
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
  const explicitDataAsk =
    /\b(?:chart|graph|diagram|flowchart|bar\s+chart|line\s+chart|pie\s+chart|ui\s+demo|dashboard|table|stats?|percentage|metrics?|timeline)\b/.test(
      combinedSource
    );
  if (!explicitDataAsk) {
    return 'none';
  }
  const dataOnlyScenes = (input.scenes ?? []).filter(
    (sc) =>
      sc.visualMedium === 'chart' ||
      sc.visualMedium === 'diagram' ||
      sc.visualMedium === 'ui_demo' ||
      sc.visualNeed === 'chart' ||
      sc.visualNeed === 'ui'
  );
  return computeScreenTextPolicy({
    creativeBrief: input.creativeBrief,
    userText: input.userText,
    analysis: input.analysis,
    scenes: dataOnlyScenes,
  });
}

function normalizeSubjectToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09ff\u0900-\u097f\u0600-\u06ff\s]/gi, ' ')
    .replace(/\b(?:the|a|an|in|of|with|and|for|on|to)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function subjectMatchesTopicTerms(normSubject: string, allowedPhrases: string[]): boolean {
  if (!normSubject) return false;
  const subWords = normSubject.split(' ').filter((w) => w.length >= 2);
  for (const phrase of allowedPhrases) {
    const normPhrase = normalizeSubjectToken(phrase);
    if (!normPhrase) continue;
    if (normPhrase.includes(normSubject) || normSubject.includes(normPhrase)) {
      return true;
    }
    const phraseWords = new Set(normPhrase.split(' ').filter((w) => w.length >= 3));
    if (subWords.some((w) => phraseWords.has(w))) {
      return true;
    }
  }
  return false;
}

export function checkTopicFidelityAndServes(params: {
  scenes: Array<Pick<PlannedCodeScene, 'id' | 'mainSubject' | 'serves' | 'visualConcept' | 'motif'>>;
  creativeBrief?: CreativeBrief | null;
  sourceText: string;
}): {
  ok: boolean;
  emptyServesSceneIds: string[];
  dominantRepeatedSubject?: string;
  dominantCount: number;
  avoidViolations: string[];
  issuesSummary: string[];
} {
  const { scenes, creativeBrief, sourceText } = params;
  const emptyServesSceneIds = scenes
    .filter((s) => !s.serves || !s.serves.trim())
    .map((s) => s.id);

  const subjectCounts = new Map<string, { label: string; count: number }>();
  for (const sc of scenes) {
    const rawSubj = sc.mainSubject?.trim();
    if (!rawSubj) continue;
    const norm = normalizeSubjectToken(rawSubj);
    if (!norm) continue;
    const prev = subjectCounts.get(norm);
    if (prev) {
      prev.count += 1;
    } else {
      subjectCounts.set(norm, { label: rawSubj, count: 1 });
    }
  }

  let topNorm = '';
  let topEntry: { label: string; count: number } | null = null;
  for (const [norm, entry] of subjectCounts.entries()) {
    if (!topEntry || entry.count > topEntry.count) {
      topNorm = norm;
      topEntry = entry;
    }
  }

  const allowedPhrases = [
    sourceText,
    creativeBrief?.subject ?? '',
    creativeBrief?.coreMessage ?? '',
    creativeBrief?.subjectSpec?.name ?? '',
    ...(creativeBrief?.metaphors ?? []),
    ...(creativeBrief?.mustShow ?? []),
  ].filter(Boolean);

  let dominantRepeatedSubject: string | undefined;
  let dominantCount = 0;
  if (topEntry && scenes.length >= 2 && topEntry.count / scenes.length > 0.6) {
    dominantCount = topEntry.count;
    if (!subjectMatchesTopicTerms(topNorm, allowedPhrases)) {
      dominantRepeatedSubject = topEntry.label;
    }
  }

  const avoidViolations: string[] = [];
  for (const avoidItem of creativeBrief?.avoid ?? []) {
    const normAvoid = normalizeSubjectToken(avoidItem);
    if (!normAvoid || normAvoid.length < 3) continue;
    for (const sc of scenes) {
      const hay = normalizeSubjectToken(
        `${sc.mainSubject || ''} ${sc.visualConcept || ''} ${sc.motif || ''}`
      );
      if (hay && (hay.includes(normAvoid) || normAvoid.split(' ').every((w) => w.length >= 3 && hay.includes(w)))) {
        avoidViolations.push(`${sc.id}:${avoidItem}`);
      }
    }
  }

  const issuesSummary: string[] = [];
  if (dominantRepeatedSubject) {
    issuesSummary.push(
      `Repeated off-topic mainSubject "${dominantRepeatedSubject}" in ${dominantCount}/${scenes.length} scenes; replace with topic metaphors.`
    );
  }
  if (emptyServesSceneIds.length > 0) {
    issuesSummary.push(
      `Scenes missing non-empty "serves" field: ${emptyServesSceneIds.join(', ')}.`
    );
  }
  if (avoidViolations.length > 0) {
    issuesSummary.push(`Avoided element used: ${avoidViolations.join(', ')}.`);
  }

  return {
    ok: issuesSummary.length === 0,
    emptyServesSceneIds,
    ...(dominantRepeatedSubject ? { dominantRepeatedSubject } : {}),
    dominantCount,
    avoidViolations,
    issuesSummary,
  };
}

function buildTopicFidelityRepairPrompts(params: {
  scenes: PlannedCodeScene[];
  issuesSummary: string[];
  creativeBrief?: CreativeBrief;
  sourceText: string;
  language: DetectedLanguage;
}): { systemInstruction: string; prompt: string } {
  const compactScenes = params.scenes.map((s) => ({
    id: s.id,
    label: s.label,
    serves: s.serves || '',
    mainSubject: s.mainSubject || '',
    visualConcept: s.visualConcept,
    motif: s.motif,
  }));
  return {
    systemInstruction: `You are fixing topic-alignment issues in a video storyboard in language "${params.language}".
Return STRICT JSON ONLY: { "scenes": [{ "id": string, "serves": string, "mainSubject": string, "visualConcept": string, "motif": string }] }.`,
    prompt: [
      `Problems detected:\n${params.issuesSummary.map((x, i) => `${i + 1}. ${x}`).join('\n')}`,
      `Original topic:\n${params.sourceText}`,
      params.creativeBrief ? formatCreativeBriefContract(params.creativeBrief) : '',
      `Scenes to repair (preserve exact scene ids; give every scene a concrete topic-grounded "serves", varied topic-relevant "mainSubject", "visualConcept", and "motif"; NEVER use unrelated vehicles/characters unless asked):\n${JSON.stringify(compactScenes)}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}

export function enforceVoiceDurationCap<
  T extends { id: string; label?: string; start: number; end: number },
>(params: {
  scenes: T[];
  plannedDuration: number;
  voiceDurationSec?: number;
  timeline?: VoiceTimeline;
  maxTailSec?: number;
}): {
  scenes: T[];
  totalDuration: number;
  adjusted: boolean;
  changeLog?: string;
} {
  const maxTailSec = params.maxTailSec ?? 1.5;
  const rawVoiceDur =
    typeof params.voiceDurationSec === 'number' &&
    Number.isFinite(params.voiceDurationSec) &&
    params.voiceDurationSec > 0
      ? params.voiceDurationSec
      : params.timeline && params.timeline.source === 'voice' && params.timeline.duration > 0
        ? params.timeline.duration
        : undefined;

  if (!rawVoiceDur || params.scenes.length === 0) {
    return {
      scenes: params.scenes,
      totalDuration: Number(params.plannedDuration.toFixed(2)),
      adjusted: false,
    };
  }

  const voiceEnd = Number(Math.max(4, Math.min(300, rawVoiceDur)).toFixed(2));
  const lastSceneEnd = params.scenes[params.scenes.length - 1]?.end ?? params.plannedDuration;
  const currentTotal = Number(Math.max(params.plannedDuration, lastSceneEnd).toFixed(2));
  const exceedsTail = currentTotal > voiceEnd + maxTailSec + 0.01;
  const tooShort = currentTotal < voiceEnd - 0.15;

  if (!exceedsTail && !tooShort) {
    // Still snap internal boundaries cleanly if a voice timeline is available
    if (params.timeline && params.timeline.sentences.length > 0 && Math.abs(currentTotal - voiceEnd) <= 0.15) {
      const snapped = snapPlanScenesToTimeline({
        scenes: params.scenes,
        timeline: params.timeline,
        toleranceSec: SYNC_TOLERANCE_SEC,
      });
      return {
        scenes: snapped.scenes,
        totalDuration: Number(params.timeline.duration.toFixed(2)),
        adjusted: false,
      };
    }
    return {
      scenes: params.scenes,
      totalDuration: Number(currentTotal.toFixed(2)),
      adjusted: false,
    };
  }

  const targetTotal = voiceEnd;
  let workingScenes = params.scenes.map((sc) => ({ ...sc }));

  if (params.timeline && params.timeline.sentences.length > 0 && params.timeline.duration > 0) {
    const timelineForCap: VoiceTimeline =
      Math.abs(params.timeline.duration - targetTotal) <= 0.25
        ? params.timeline
        : { ...params.timeline, duration: targetTotal };
    const snapRes = snapPlanScenesToTimeline({
      scenes: workingScenes,
      timeline: timelineForCap,
      toleranceSec: SYNC_TOLERANCE_SEC,
    });
    workingScenes = snapRes.scenes;
  } else {
    const prevSpan = Math.max(0.5, workingScenes[workingScenes.length - 1].end - workingScenes[0].start);
    const scale = targetTotal / prevSpan;
    let cursor = 0;
    workingScenes = workingScenes.map((sc, idx) => {
      const isLast = idx === workingScenes.length - 1;
      const dur = Math.max(0.4, (sc.end - sc.start) * scale);
      const start = Number(cursor.toFixed(2));
      const end = isLast ? targetTotal : Number(Math.min(targetTotal, cursor + dur).toFixed(2));
      cursor = end;
      return { ...sc, start, end };
    });
  }

  return {
    scenes: workingScenes,
    totalDuration: targetTotal,
    adjusted: true,
    changeLog: `Adjusted duration from ${currentTotal}s to ${targetTotal}s to match voiceover.`,
  };
}

export function stripPlan3DFieldsFor2D(plan: CreativeCodePlan): CreativeCodePlan {
  const { world: _w, ...rest } = plan;
  void _w;
  return {
    ...rest,
    renderMode: '2d',
    ...(rest.treatment
      ? {
          treatment: {
            ...rest.treatment,
            renderMode: '2d',
          },
        }
      : {}),
    scenes: rest.scenes.map((sc) => {
      const { worldAction: _wa, camera3D: _c3, ...sceneRest } = sc;
      void _wa;
      void _c3;
      return sceneRest;
    }),
  };
}

export function buildDirectorStageSummaries(params: {
  creativeBrief?: CreativeBrief;
  analysis?: Pick<InputAnalysis, 'language'>;
  totalDuration: number;
  plan: CreativeCodePlan;
  renderMode: '2d' | '3d';
  threeFallbackUsed?: boolean;
  polishStatus?: 'polished' | 'skipped' | 'pending';
  polishSkippedReason?: string;
}): DirectorStageSummaries {
  const briefKind = params.creativeBrief?.videoKind || params.plan.creativeDirection?.contentKind || 'video';
  const lang = params.analysis?.language ?? params.plan.language ?? 'en';
  const understand = `Understand: ${briefKind}, ${lang.toUpperCase()} (${Math.round(params.totalDuration)}s)`;

  const t = params.plan.treatment;
  const lookText = t?.look || params.plan.creativeDirection?.artDirection || 'studio';
  const metaphorText = t?.visualMetaphor || t?.concept || params.plan.visualStyle;
  const shortMetaphor = metaphorText.split(/[,.;]/)[0].trim().slice(0, 48);
  const direct = `Direct: ${params.renderMode === '3d' ? '3D' : 'Flat 2D'} ${lookText} look, ${shortMetaphor}, ${params.plan.scenes.length} beats`;

  const uniqueMoves = new Set(
    params.plan.scenes
      .map((s) => s.camera3D?.move || s.shot?.move || s.camera)
      .filter((m): m is string => Boolean(m && m !== 'none'))
  );
  const storyboard = `Storyboard: ${params.plan.scenes.length} shots, ${Math.max(1, uniqueMoves.size)} different camera moves`;

  const build = params.threeFallbackUsed
    ? `Build: Used flat 2D for this video (${params.plan.scenes.length} shots)`
    : `Build: verified ${params.renderMode === '3d' ? '3D WebGL' : '2D Canvas'} program (${params.plan.scenes.length} shots)`;

  const polish =
    params.polishStatus === 'polished'
      ? 'Polish: enhanced motion, transitions, and framing'
      : params.polishStatus === 'skipped'
        ? `Polish: ${params.polishSkippedReason || 'Fast mode skips extra polish pass'}`
        : undefined;

  return {
    understand,
    direct,
    storyboard,
    build,
    ...(polish ? { polish } : {}),
  };
}

export function build3DCodeWriterPrompts(params: {
  plan: CreativeCodePlan;
  analysis: InputAnalysis;
  aspect: AspectRatio;
  width: number;
  height: number;
  fps: VideoFps;
  hasUploadedImage: boolean;
  skillDirectionNotes?: string;
  creativeBrief?: CreativeBrief;
}): { systemInstruction: string; prompt: string } {
  const { plan, aspect, width, height, fps, analysis, creativeBrief } = params;
  const isComplexIndicOrArabic =
    plan.language === 'bn' || plan.language === 'hi' || plan.language === 'ar';
  const briefContractBlock = creativeBrief ? formatCreativeBriefContract(creativeBrief) : '';
  const screenTextPolicy: ScreenTextPolicy =
    plan.screenTextPolicy ??
    resolveSafeScreenTextPolicy({
      creativeBrief,
      userText: analysis.sourceText,
      analysis,
      scenes: plan.scenes,
    });

  const systemInstruction = `You are a Principal Three.js WebGL & Motion Graphics Engineer.
Your job is to write COMPLETE, EXECUTABLE, DETERMINISTIC Three.js video code for an isolated JEXRA WebGL sandbox.
Output ONLY pure JavaScript code (no markdown fences, no commentary outside JS comments).

REQUIRED 3D ENTRY POINTS:
  function setup3D(scene, camera, THREE, api) { ... }
  function update3D(t, state, api) { ... }
  // OPTIONAL 2D screen overlay ONLY when screenTextPolicy === "titles":
  // function overlay(ctx, state, api) { ... }

AVAILABLE RUNTIME APIs (EXACT T2 api.three SIGNATURES):
- State: { t, duration (${plan.totalDuration}), progress (0..1), width (${width}), height (${height}), fps (${fps}), frame, aspect: "${aspect}", language: "${plan.language}", title, images }
- Studio lighting & environment:
  * api.three.studio({ mood: 'studio'|'night'|'golden'|'daylight'|'neon', accent, background, fog, ground: true, radius: 14, envSigma: 0.04 })
  * api.three.useRoomEnvironment(sigma?)
- Materials:
  * api.three.materials.glossPaint(color, opts?)
  * api.three.materials.brushedMetal(color, opts?)
  * api.three.materials.chrome(opts?)
  * api.three.materials.glass(opts?)
  * api.three.materials.rubber(color?)
  * api.three.materials.matte(color, opts?)
  * api.three.materials.plastic(color, opts?)
  * api.three.materials.emissive(color, intensity?)
  * api.three.materials.wireframeHologram(color?)
- Builders (return Mesh or Group):
  * api.three.build.roundedBox(w, h, d, radius, segs?, material?)
  * api.three.build.lathe(points2D, segs?, material?)
  * api.three.build.extrudeShape(shape2D, depth, opts?, material?)
  * api.three.build.cylinderAxis(radiusTop, radiusBottom, length, axis?: 'x'|'y'|'z', segs?, material?)
  * api.three.build.wheel(radius, width, opts?, material?)
  * api.three.build.disc(radius, segs?, material?)
  * api.three.build.ring(innerR, outerR, segs?, material?)
  * api.three.build.tubePath(points3D, radius, segs?, material?)
  * api.three.build.scatter(fnOrMesh, count, areaRadius, opts?)
  * api.three.build.gridFloor(size, divisions, color?, accent?)
- Parts choreography:
  * api.three.parts.register(name, object3D, { explodeOffset: [x,y,z], explodeRotation: [rx,ry,rz] })
  * api.three.parts.explode(amount)   // 0..1 smooth separation along registered explodeOffsets
  * api.three.parts.highlight(name, t, opts?)
  * api.three.parts.get(name), .list(), .reset()
- Humanoid character rig & pose helpers:
  * api.three.humanoid.create(opts?) -> Group   // opts: { proportions?: 'adult'|'child', height?: number, skinColor?, clothingColor?, pantsColor?, shoeColor?, skinMaterial?, clothingMaterial?, pantsMaterial?, shoeMaterial?, name?, position?: [x,y,z], rotation?: [rx,ry,rz], registerParts?: boolean|string }
  * api.three.humanoid.poseIdle(figure, t, opts?)                  // base pose: subtle breathing/sway; call first before layering gestures
  * api.three.humanoid.poseWalk(figure, cyclePhase, opts?)         // base pose: seamless walk cycle (0..1)
  * api.three.humanoid.poseSit(figure, amount, opts?)              // base pose: standing (0) to seated (1)
  * api.three.humanoid.poseWave(figure, phase, opts?)              // gesture layer (0..1, opts.side?: 'left'|'right')
  * api.three.humanoid.posePoint(figure, direction, phase, opts?)  // gesture layer ('left'|'right'|'up'|'forward' or [x,y,z], 0..1)
  * api.three.humanoid.poseNod(figure, phase, opts?)               // gesture layer: seamless head nod (0..1)
  * api.three.humanoid.poseTurnHead(figure, yawRad, pitchRad?, opts?) // gesture layer (clamped +-60 deg yaw, +-25 deg pitch)
  * api.three.humanoid.lookAt(figure, targetPosition)              // rotates figure root yaw toward [x,y,z]
- Camera & Shot Sequencing:
  * api.three.shotSequence(t, shots, opts?) where each shot has { start, end, size: 'wide'|'medium'|'close'|'extreme-close'|'insert', move: 'orbit'|'push-in'|'pull-out'|'pan-left'|'pan-right'|'crane-up'|'crane-down'|'whip'|'handheld'|'creep', target: [x,y,z], distance?, fov?, angle?, elevation?, boundingRadius?, easing? }
  * api.three.cameraShot(t, shot)
- Performance & Polish:
  * api.three.budget({ maxTriangles: 40000, maxDrawCalls: 60, maxShadowLights: 2 })
  * api.three.stats()
  * api.three.finish(t, { vignette: 0.25, grain: 0.04, vignetteColor: '#000000' })
- Standard math/timing/overlay helpers on \`api\`: clamp, lerp, smoothstep, easeOutCubic, easeInOutCubic, createRng, getSafeRect, drawCard, drawTextInRect, api.timeline.

CRITICAL 3D SAFETY & VISUAL RULES:
1. Build REAL hero 3D subjects matching \`plan.world\` & topic metaphors using composed parts (NOT a single bare sphere or plain cube!). Register animated sub-parts with \`api.three.parts.register(...)\`.
2. NEVER create a THREE.WebGLRenderer, THREE.Clock, THREE.Timer, AudioContext, window, document, fetch, eval, Function, or HTML tags. Sandbox owns the renderer & calls \`renderer.render(scene, camera)\` automatically.
3. Frame 0 (\`t = 0\`) MUST be lit cleanly with visible hero geometry and high visual contrast (never pure black/flat single-color frame). Avoid huge triangles/drawCalls so every frame renders fast on mobile (<35ms).
4. MUST BE 100% DETERMINISTIC from \`t\` in \`update3D(t, state, api)\` — never accumulate unbounded delta state across frames! Reset transforms deterministically each frame.
5. SCREEN TEXT POLICY = "${screenTextPolicy}". ${screenTextPolicy === 'none' ? 'Do NOT define overlay(ctx, state, api) with scene title cards, subtitles, captions, or lower-third bars.' : `If titles are needed by the brief, render concise brief-requested text ONLY inside optional \`function overlay(ctx, state, api)\` within \`api.getSafeRect(state)\` using \`api.drawCard\` + \`api.drawTextInRect\` (${isComplexIndicOrArabic ? 'lineHeight >= 1.34' : 'lineHeight >= 1.24'}, language="${plan.language}").`}
6. For any human character, presenter, or person in the brief or \`plan.world\`, ALWAYS use \`api.three.humanoid.create(opts)\` (never build stick figures out of bare spheres/boxes), add it to the scene, and pose it every frame in \`update3D\` via \`poseIdle\`/\`poseWalk\`/\`poseSit\` plus optional gesture layers (\`poseWave\`, \`posePoint\`, \`poseNod\`, \`poseTurnHead\`).`;

  const compactScenes = plan.scenes.map((s) => ({
    id: s.id,
    label: s.label,
    start: s.start,
    end: s.end,
    serves: s.serves || s.visualConcept,
    visualConcept: s.visualConcept,
    ...(s.worldAction ? { worldAction: s.worldAction } : {}),
    camera: s.camera3D ?? (s.shot ? { size: s.shot.size, move: s.shot.move } : { size: 'medium', move: 'orbit' }),
    ...(screenTextPolicy !== 'none' && s.primaryText ? { primaryText: s.primaryText } : {}),
    ...(screenTextPolicy !== 'none' && s.secondaryText ? { secondaryText: s.secondaryText } : {}),
    motif: s.motif,
    transitionIn: s.transitionIn || s.transition,
    mainSubject: s.mainSubject,
  }));

  const prompt = [
    `Write a complete executable Three.js WebGL video module defining \`function setup3D(scene, camera, THREE, api)\` and \`function update3D(t, state, api)\`.`,
    params.skillDirectionNotes ? `Skill Visual Direction:\n${params.skillDirectionNotes}` : '',
    briefContractBlock,
    `Director Treatment:\n${JSON.stringify(plan.treatment ?? {}, null, 2)}`,
    plan.world ? `3D World Objects:\n${JSON.stringify(plan.world, null, 2)}` : '',
    `3D Plan JSON:\n${JSON.stringify({
      title: plan.title,
      language: plan.language,
      totalDuration: plan.totalDuration,
      aspect,
      dimensions: { width, height, fps },
      palette: plan.palette,
      fontFamily: plan.fontFamily,
      visualStyle: plan.visualStyle,
      screenTextPolicy,
      scenes: compactScenes,
    }, null, 2)}`,
    plan.timeline && plan.timeline.sentences.length > 0
      ? `Voice/Script Timeline (duration=${plan.timeline.duration}s):\n${plan.timeline.sentences
          .slice(0, 32)
          .map((s) => `[${s.index}] ${s.start.toFixed(2)}-${s.end.toFixed(2)}: ${s.text}`)
          .join('\n')}`
      : '',
    `Remember: Output ONLY pure strict-mode JS (no markdown fences) defining \`setup3D(scene, camera, THREE, api)\` and \`update3D(t, state, api)\`.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return { systemInstruction, prompt };
}

export function build3DRepairPrompt(params: {
  brokenCode: string;
  errors: string[];
  plan: CreativeCodePlan;
  width: number;
  height: number;
  skillDirectionNotes?: string;
  creativeBrief?: CreativeBrief;
}): { systemInstruction: string; prompt: string } {
  const screenTextPolicy: ScreenTextPolicy = params.plan.screenTextPolicy ?? 'none';
  return {
    systemInstruction: `You are repairing a Three.js WebGL \`setup3D(scene, camera, THREE, api)\` + \`update3D(t, state, api)\` JavaScript module.
Fix ALL reported syntax, security, WebGL/API, dark/flat frame, static motion, or timeout errors while preserving the topic visuals, 3D camera shot sequence, and determinism.
Do NOT call WebGLRenderer or forbidden browser globals (window, document, fetch, eval, constructor, __proto__).
Screen Text Policy = "${screenTextPolicy}".
Output ONLY the complete repaired JavaScript code (no markdown fences, no commentary).`,
    prompt: `Errors to fix:\n${params.errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}\n\nTarget dimensions: ${params.width}x${params.height}, duration: ${params.plan.totalDuration}s.${params.creativeBrief ? `\n${formatCreativeBriefContract(params.creativeBrief)}` : ''}\n\nBroken 3D Code:\n${params.brokenCode}`,
  };
}

export function build3DBestPolishPrompt(params: {
  code: string;
  plan: CreativeCodePlan;
  analysis: InputAnalysis;
}): { systemInstruction: string; prompt: string } {
  return {
    systemInstruction: `You are a Lead 3D Motion Designer polishing a Three.js \`setup3D(scene, camera, THREE, api)\` + \`update3D(t, state, api)\` module.
Enhance studio lighting mood, rim/key contrast, camera shot easing via \`api.three.shotSequence\`, and subtle secondary motion without breaking determinism, WebGL triangle budgets, or screenTextPolicy="${params.plan.screenTextPolicy ?? 'none'}".
Output ONLY the complete upgraded JavaScript code.`,
    prompt: `Polish this ${params.plan.totalDuration}s 3D program for "${params.plan.title}" (${params.analysis.language}):\n\n${params.code}`,
  };
}

function checkCodeContentQuality(code: string, language: DetectedLanguage): string[] {
  const issues: string[] = [];
  if (language !== 'en' && BANNED_NON_EN_BOILERPLATE.test(code)) {
    issues.push(
      `English placeholder text detected inside a "${language}" video. Replace all placeholders with natural ${language} copy.`
    );
  }
  return issues;
}

function validateAndSmokeTest(params: {
  rawCode: string;
  plan: CreativeCodePlan;
  aspect: AspectRatio;
  width: number;
  height: number;
  fps: VideoFps;
  lowEndMode?: boolean;
  ignorePolicyErrors?: boolean;
}): {
  ok: boolean;
  code: string;
  errors: string[];
  policyErrors: string[];
  nonPolicyErrors: string[];
  qualityFlags: FrameQualityFlag[];
} {
  const screenTextPolicy: ScreenTextPolicy = params.plan.screenTextPolicy ?? 'titles';
  const validation = validateGeneratedVideoCode(
    params.rawCode,
    params.ignorePolicyErrors ? undefined : { screenTextPolicy }
  );
  const policyErrors = validation.policyErrors ?? [];
  const policySet = new Set(policyErrors);
  const nonPolicyValidationErrors = validation.errors.filter((e) => !policySet.has(e));

  if (!validation.ok) {
    return {
      ok: false,
      code: validation.sanitizedCode,
      errors: validation.errors,
      policyErrors,
      nonPolicyErrors: nonPolicyValidationErrors,
      qualityFlags: [],
    };
  }

  const contentIssues = checkCodeContentQuality(
    validation.sanitizedCode,
    params.plan.language
  );
  if (contentIssues.length > 0) {
    return {
      ok: false,
      code: validation.sanitizedCode,
      errors: contentIssues,
      policyErrors: [],
      nonPolicyErrors: contentIssues,
      qualityFlags: [],
    };
  }

  const sceneMidpoints = params.plan.scenes.map((scene) =>
    Number(((scene.start + scene.end) * 0.5).toFixed(2))
  );
  const transitionSamples: number[] = [];
  for (const sc of params.plan.scenes.slice(0, 4)) {
    if (sc.end - sc.start >= 1.2) {
      transitionSamples.push(Number((sc.start + 0.24).toFixed(2)));
      if (transitionSamples.length < 4) {
        transitionSamples.push(Number((sc.end - 0.24).toFixed(2)));
      }
    }
    if (transitionSamples.length >= 4) break;
  }

  const smoke = runHeadlessCodeSmokeTest({
    code: validation.sanitizedCode,
    meta: {
      title: params.plan.title,
      aspect: params.aspect,
      width: params.width,
      height: params.height,
      fps: params.fps,
      totalDuration: params.plan.totalDuration,
      language: params.plan.language,
      palette: params.plan.palette,
      lowEndMode: params.lowEndMode,
      screenTextPolicy,
      ...(params.plan.timeline ? { timeline: params.plan.timeline } : {}),
    },
    sceneMidpoints,
    transitionSamples,
    scenes: params.plan.scenes.map((s) => ({
      id: s.id,
      start: s.start,
      end: s.end,
      visualNeed: s.visualNeed,
      transitionIn: s.transitionIn,
      transitionOut: s.transitionOut,
    })),
  });

  return {
    ok: smoke.ok,
    code: validation.sanitizedCode,
    errors: smoke.errors,
    policyErrors: [],
    nonPolicyErrors: smoke.errors,
    qualityFlags: smoke.qualityFlags ?? [],
  };
}

interface ExecutePlanRecoveryParams {
  label: string;
  initialModel?: string;
  availableModels: GeminiModel[];
  backupEnabled?: boolean;
  fallbackOrder?: string[];
  backupCandidates: string[];
  sceneCount: number;
  isScriptMode: boolean;
  hasSharedDirection: boolean;
  language: DetectedLanguage;
  analysis: InputAnalysis;
  fallbackTitle: string;
  skillLookHint?: LookId;
  parseOpts?: Parameters<typeof parseCreativeCodePlan>[4];
  promptArgs: Omit<Parameters<typeof buildDirectorPlanPrompts>[0], 'compactSchema'>;
  signal?: AbortSignal;
  suppressSwitchToast?: boolean;
  onToast?: GenerateVideoInput['onToast'];
  deadline: GlobalDeadline;
  report: ReportAccumulator;
  provider: LlmProvider;
  transport?: GeminiStreamTransport;
  candidateCount: number;
  progressBasePct: number;
  progressMaxPct: number;
  emitProgress: (p: Parameters<NonNullable<GenerateVideoInput['onProgress']>>[0]) => void;
  forwardLlmStatus: (
    stage: GenerationStage,
    stageLabel: string,
    basePct: number,
    maxPct: number,
    ev: import('@/lib/llm/provider').LlmStatusEvent,
    totalScenes?: number
  ) => void;
}

async function executePlanCallWithRecovery(
  params: ExecutePlanRecoveryParams
): Promise<{ plan: ParsedCreativeCodePlan; modelUsed: string }> {
  const {
    label,
    initialModel,
    availableModels,
    backupEnabled,
    fallbackOrder,
    backupCandidates,
    sceneCount,
    isScriptMode,
    hasSharedDirection,
    language,
    analysis,
    fallbackTitle,
    skillLookHint,
    parseOpts,
    promptArgs,
    signal,
    suppressSwitchToast,
    onToast,
    deadline,
    report,
    provider,
    transport,
    candidateCount,
    progressBasePct,
    progressMaxPct,
    emitProgress,
    forwardLlmStatus,
  } = params;

  const inspectResult = (
    res: LlmResult,
    maxOutputTokens: number
  ):
    | { ok: true; plan: ParsedCreativeCodePlan }
    | {
        ok: false;
        errMsg: string;
        jsonPos?: number;
        kind: LlmResponseFailureKind;
        finishReason: string;
        res: LlmResult;
        maxOutputTokens: number;
      } => {
    const finish = res.finishReason || 'UNKNOWN';
    try {
      const parsed = parseCreativeCodePlan(
        res.text,
        analysis,
        fallbackTitle,
        skillLookHint,
        parseOpts
      );
      // Inspect finishReason even when JSON happened to parse cleanly:
      // never accept a MAX_TOKENS plan in Script mode if any required script beat was missed.
      if (finish === 'MAX_TOKENS' && analysis.inputMode === 'script') {
        const allBeats =
          (parseOpts?.existingScriptMap ?? analysis.scriptMap)?.beats ?? [];
        const allowedIds = parseOpts?.allowedBeatIds;
        const requiredBeats = allowedIds
          ? allBeats.filter((b) => allowedIds.has(b.beatId))
          : allBeats;
        if (requiredBeats.length > 0) {
          const subsetMap: ScriptMap = {
            ...(parseOpts?.existingScriptMap ?? analysis.scriptMap!),
            beats: requiredBeats,
          };
          const cov = evaluateBeatCoverage({
            scriptMap: subsetMap,
            scenes: parsed.scenes,
          });
          if (cov.uncoveredBeats.length > 0) {
            const errMsg = `AI director plan reached MAX_TOKENS and missed ${cov.uncoveredBeats.length} required script beat(s).`;
            report.markLastTimelineItemParseFailure({
              responseFailureKind: 'truncated',
              error: errMsg,
            });
            return {
              ok: false,
              errMsg,
              kind: 'truncated',
              finishReason: finish,
              res,
              maxOutputTokens,
            };
          }
        }
      }
      return { ok: true, plan: parsed };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const jsonPos =
        err instanceof LlmBadResponseError && err.jsonErrorPosition !== undefined
          ? err.jsonErrorPosition
          : extractJsonErrorPosition(errMsg);
      const kind: LlmResponseFailureKind =
        finish === 'MAX_TOKENS' ? 'truncated' : 'invalid_json';

      report.markLastTimelineItemParseFailure({
        jsonErrorPosition: jsonPos,
        responseFailureKind: kind,
        error: errMsg,
      });

      const repaired = tryStrictTruncatedPlanRepair({
        rawText: res.text,
        analysis,
        fallbackTitle,
        lookHint: skillLookHint,
        expectedSceneCount: sceneCount,
        parseOpts,
      });
      if (repaired) {
        const last = report.callTimeline[report.callTimeline.length - 1];
        if (last) {
          last.status = 'salvaged';
          last.parseStatus = 'salvaged';
        }
        report.addWarning(
          `Plan output had a truncated tail (${finish}) on ${res.modelUsed}; preserved all ${repaired.repairedSceneCount} complete scene(s).`
        );
        return { ok: true, plan: repaired.plan };
      }

      return {
        ok: false,
        errMsg,
        jsonPos,
        kind,
        finishReason: finish,
        res,
        maxOutputTokens,
      };
    }
  };

  const resolvedStartModel = await provider.resolveModel(initialModel);
  const initialCap = computePlanMaxOutputTokens({
    sceneCount,
    isScriptMode,
    hasSharedDirection,
    language,
    modelId: resolvedStartModel,
    availableModels,
  });

  const fullPrompts = buildDirectorPlanPrompts({
    ...promptArgs,
    compactSchema: false,
  });

  const call1 = await executeStreamTextCall({
    label,
    stage: 'Planning video',
    prompt: fullPrompts.prompt,
    systemInstruction: fullPrompts.systemInstruction,
    model: initialModel,
    maxOutputTokens: initialCap,
    temperature: 0.45,
    responseMimeType: 'application/json',
    signal,
    suppressSwitchToast,
    backupEnabled,
    fallbackOrder,
    deadline,
    report,
    provider,
    transport,
    candidateCount,
    onStatus: (ev) => {
      forwardLlmStatus('plan', 'Planning video', progressBasePct, progressMaxPct, ev);
    },
    callTimeoutMs: CODE_VIDEO_STAGE_BUDGET_MS.plan,
    firstTokenTimeoutMs: 35_000,
    idleTimeoutMs: 25_000,
  });
  report.recordCall(call1.res, label, call1.startAbsMs, false, 'Planning video', initialCap);

  const check1 = inspectResult(call1.res, initialCap);
  if (check1.ok) {
    return {
      plan: check1.plan,
      modelUsed: call1.res.modelUsed || resolvedStartModel,
    };
  }

  let lastFailure = check1;
  let lastRetryTransportErr: LlmError | undefined;
  let lastAttemptModel = call1.res.modelUsed || resolvedStartModel;
  const triedModels = new Set<string>([
    normalizeModelId(resolvedStartModel),
    normalizeModelId(lastAttemptModel),
  ]);

  // Step (b): Retry the SAME model once with a higher token budget + compact JSON schema
  const compactPrompts = buildDirectorPlanPrompts({
    ...promptArgs,
    compactSchema: true,
  });

  if (!deadline.isExpired(4000)) {
    const retryCap = computePlanRetryMaxOutputTokens({
      previousMaxOutputTokens: initialCap,
      sceneCount,
      isScriptMode,
      hasSharedDirection,
      language,
      modelId: lastAttemptModel,
      availableModels,
      hitMaxTokens: lastFailure.kind === 'truncated',
    });
    report.addWarning(
      `Plan call on ${lastAttemptModel} ${
        lastFailure.kind === 'truncated' ? 'hit token limit' : 'returned invalid JSON'
      } (${lastFailure.finishReason}); retrying same model with compact schema (cap=${retryCap}).`
    );
    emitProgress({
      stage: 'plan',
      stageLabel: 'Planning video',
      message: 'Retrying plan with compact schema & higher output budget...',
      percent: progressBasePct,
      modelUsed: lastAttemptModel,
    });

    try {
      const retryCall = await executeStreamTextCall({
        label: `${label}-retry`,
        stage: 'Planning video',
        prompt: compactPrompts.prompt,
        systemInstruction: compactPrompts.systemInstruction,
        model: lastAttemptModel,
        maxOutputTokens: retryCap,
        temperature: 0.3,
        responseMimeType: 'application/json',
        signal,
        suppressSwitchToast,
        backupEnabled: false,
        deadline,
        report,
        provider,
        transport,
        candidateCount: 1,
        onStatus: (ev) => {
          forwardLlmStatus('plan', 'Planning video', progressBasePct, progressMaxPct, ev);
        },
        callTimeoutMs: CODE_VIDEO_STAGE_BUDGET_MS.plan,
        firstTokenTimeoutMs: 35_000,
        idleTimeoutMs: 25_000,
      });
      report.recordCall(
        retryCall.res,
        `${label}-retry`,
        retryCall.startAbsMs,
        false,
        'Planning video',
        retryCap
      );
      lastAttemptModel = retryCall.res.modelUsed || lastAttemptModel;
      const check2 = inspectResult(retryCall.res, retryCap);
      if (check2.ok) {
        return {
          plan: check2.plan,
          modelUsed: lastAttemptModel,
        };
      }
      lastRetryTransportErr = undefined;
      lastFailure = check2;
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || err instanceof LlmAuthError) {
        throw err;
      }
      if (err instanceof LlmError) {
        if (
          err.errorClass === 'LlmRateLimitError' ||
          err.errorClass === 'LlmOverloadedError' ||
          err.errorClass === 'LlmTimeoutError' ||
          err.errorClass === 'LlmNetworkError'
        ) {
          lastRetryTransportErr = err;
        }
        if (err.finishReason) {
          lastFailure = {
            ...lastFailure,
            errMsg: err.message,
            finishReason: err.finishReason,
            jsonPos: err.jsonErrorPosition ?? lastFailure.jsonPos,
            kind: err.responseFailureKind ?? lastFailure.kind,
            maxOutputTokens: err.maxOutputTokens ?? retryCap,
          };
        }
      }
    }
  }

  // Step (c): Switch strictly through user-selected backup models if same-model retry failed
  while (!deadline.isExpired(4000)) {
    const nextBackup = await pickAlternateHealthyModel({
      currentModel: lastAttemptModel,
      excludeModels: Array.from(triedModels),
      availableModels,
      backupEnabled,
      fallbackOrder,
    });
    if (!nextBackup) break;

    const normBackup = normalizeModelId(nextBackup);
    triedModels.add(normBackup);

    const switchReason = `${lastAttemptModel}: ${
      lastFailure.kind === 'truncated' ? 'plan truncated (MAX_TOKENS)' : 'invalid plan JSON'
    } (${lastFailure.finishReason})`;
    report.usedBackupModelFallback = true;
    if (!report.switchReasons.includes(switchReason)) {
      report.switchReasons.push(switchReason);
    }
    report.addWarning(`Plan retry failed on ${lastAttemptModel}; switching to backup ${nextBackup}.`);
    void logAppError({
      level: 'info',
      source: 'model_health',
      message: `Plan switched from ${lastAttemptModel} to ${nextBackup}`,
      detail: {
        event: 'model_switch',
        stage: 'plan',
        fromModel: lastAttemptModel,
        toModel: nextBackup,
        reason: switchReason,
      },
    });
    if (!suppressSwitchToast) {
      onToast?.({
        type: 'warning',
        title: `Switched to ${nextBackup}`,
        message: `${lastAttemptModel} could not complete a valid plan (${lastFailure.finishReason}).`,
      });
    }

    const backupCap = computePlanRetryMaxOutputTokens({
      previousMaxOutputTokens: initialCap,
      sceneCount,
      isScriptMode,
      hasSharedDirection,
      language,
      modelId: nextBackup,
      availableModels,
      hitMaxTokens: lastFailure.kind === 'truncated',
    });

    try {
      const backupCall = await executeStreamTextCall({
        label: `${label}-backup`,
        stage: 'Planning video',
        prompt: compactPrompts.prompt,
        systemInstruction: compactPrompts.systemInstruction,
        model: nextBackup,
        maxOutputTokens: backupCap,
        temperature: 0.3,
        responseMimeType: 'application/json',
        signal,
        suppressSwitchToast,
        backupEnabled: false,
        deadline,
        report,
        provider,
        transport,
        candidateCount: 1,
        onStatus: (ev) => {
          forwardLlmStatus('plan', 'Planning video', progressBasePct, progressMaxPct, ev);
        },
        callTimeoutMs: CODE_VIDEO_STAGE_BUDGET_MS.plan,
        firstTokenTimeoutMs: 35_000,
        idleTimeoutMs: 25_000,
      });
      report.recordCall(
        backupCall.res,
        `${label}-backup`,
        backupCall.startAbsMs,
        false,
        'Planning video',
        backupCap
      );
      lastAttemptModel = backupCall.res.modelUsed || nextBackup;
      const checkBackup = inspectResult(backupCall.res, backupCap);
      if (checkBackup.ok) {
        return {
          plan: checkBackup.plan,
          modelUsed: lastAttemptModel,
        };
      }
      lastRetryTransportErr = undefined;
      lastFailure = checkBackup;
    } catch (err) {
      if ((err instanceof DOMException && err.name === 'AbortError') || err instanceof LlmAuthError) {
        throw err;
      }
      lastAttemptModel = nextBackup;
      if (err instanceof LlmError) {
        if (
          err.errorClass === 'LlmRateLimitError' ||
          err.errorClass === 'LlmOverloadedError' ||
          err.errorClass === 'LlmTimeoutError' ||
          err.errorClass === 'LlmNetworkError'
        ) {
          lastRetryTransportErr = err;
        }
        if (err.finishReason) {
          lastFailure = {
            ...lastFailure,
            errMsg: err.message,
            finishReason: err.finishReason,
            jsonPos: err.jsonErrorPosition ?? lastFailure.jsonPos,
            kind: err.responseFailureKind ?? lastFailure.kind,
            maxOutputTokens: err.maxOutputTokens ?? backupCap,
          };
        }
      }
    }
  }

  if (lastRetryTransportErr) {
    if (backupEnabled === false || backupCandidates.length === 0) {
      lastRetryTransportErr.noBackupModelsSelected = true;
    }
    throw lastRetryTransportErr;
  }

  throw new LlmBadResponseError(lastFailure.errMsg, {
    model: lastAttemptModel,
    stage: 'Planning video',
    callLabel: label,
    finishReason: lastFailure.finishReason,
    usage: lastFailure.res.usage,
    maxOutputTokens: lastFailure.maxOutputTokens,
    jsonErrorPosition: lastFailure.jsonPos,
    responseFailureKind: lastFailure.kind,
    modelChain: [...report.modelChain],
    switchReasons: [...report.switchReasons],
    attempts: report.calls,
    noBackupModelsSelected: backupEnabled === false || backupCandidates.length === 0,
  });
}

export async function runCodeToVideoEngine(
  input: GenerateVideoInput,
  opts?: { qualityMode?: QualityMode; fps?: VideoFps; availableModels?: GeminiModel[] }
): Promise<{
  videoCode: GeneratedVideoCode;
  plan: VideoPlan;
  modelUsed: string;
  polishMeta?: SkillPolishMeta;
  checkpoint?: GenerationCheckpoint;
  scriptMap?: ScriptMap;
  report?: EngineGenerationReport;
}> {
  const provider: LlmProvider = resolveProvider(input.provider, input.transport);
  const availModels = await resolveAvailableModelsPool(
    input.availableModels ?? opts?.availableModels
  );
  const qualityMode: QualityMode = opts?.qualityMode ?? 'fast';
  const fps: VideoFps = opts?.fps ?? (input.lowEndMode ? 24 : 30);

  const report = new ReportAccumulator();
  report.qualityMode = qualityMode;
  const resolvedInitialModel = await provider.resolveModel(input.model);
  report.setRequestedModel(resolvedInitialModel);

  const requestedDurSec =
    input.duration === '15s'
      ? 15
      : input.duration === '30s'
        ? 30
        : input.duration === '60s'
          ? 60
          : input.duration === 'custom'
            ? input.customDurationSeconds || 45
            : 45;

  const backupCandidates =
    input.backupEnabled === false
      ? []
      : Array.from(
          new Set(
            (input.fallbackOrder ?? [])
              .map((id) => normalizeModelId(id))
              .filter((id) => id && id !== normalizeModelId(resolvedInitialModel))
          )
        );
  const candidateCount = 1 + backupCandidates.length;

  const hasSkill = Boolean(input.skill?.skill);
  let deadline = input.deadlineOverrideMs
    ? new GlobalDeadline(input.deadlineOverrideMs)
    : GlobalDeadline.forCodeVideoStages({
        targetSeconds: requestedDurSec,
        hasSkill,
        qualityMode,
        candidateCount,
      });
  report.deadlineMs = deadline.effectiveBudgetMs();

  const forwardLlmStatus = (
    stage: GenerationStage,
    stageLabel: string,
    basePct: number,
    maxPct: number,
    ev: import('@/lib/llm/provider').LlmStatusEvent,
    totalScenes?: number
  ) => {
    const stepOffset =
      ev.phase === 'first_data' || ev.phase === 'streaming'
        ? 3
        : ev.phase === 'headers_received' || ev.phase === 'busy_wait' || ev.phase === 'model_switch'
          ? 2
          : ev.phase === 'request_sent' || ev.phase === 'thinking_adjusted'
            ? 1
            : 0;
    const pct = Math.min(maxPct, basePct + stepOffset);
    const cleaned = String(ev.message || '')
      .replace(/\(\s*HTTP\s*\d{3}\s*\)/gi, '')
      .replace(/\bHTTP\s*\d{3}\b/gi, '')
      .replace(/\b(?:429|503|502|500|504|404)\b/g, '')
      .replace(/\b(?:RESOURCE_EXHAUSTED|UNAVAILABLE|DEADLINE_EXCEEDED)\b/g, '')
      .replace(/\(\s*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const hasStagePrefix = /^[a-z][a-z\s]{2,28}:\s/i.test(cleaned);
    const message =
      stageLabel && !hasStagePrefix && !cleaned.toLowerCase().startsWith(stageLabel.toLowerCase())
        ? `${stageLabel}: ${cleaned}`
        : cleaned;
    if (ev.phase === 'model_switch') {
      void logAppError({
        level: 'info',
        source: 'model_health',
        message: message || `Switched from ${ev.model || 'primary'} to ${ev.nextModel || 'backup'}`,
        detail: {
          event: 'model_switch',
          stage,
          stageLabel,
          fromModel: ev.model || null,
          toModel: ev.nextModel || null,
          switchReasons: [...report.switchReasons],
        },
      });
    }
    emitProgress({
      stage,
      stageLabel,
      message,
      percent: pct,
      ...(totalScenes !== undefined ? { totalScenes } : {}),
      modelUsed: ev.model || modelUsed || resolvedInitialModel,
    });
  };

  const isolated = normalizeAndIsolateVideoInput(input);
  const resolvedMode = isolated.resolvedMode;
  const activeRawText = isolated.activeRawText;

  if (!activeRawText.trim() && !(resolvedMode === 'upload' && input.uploadedImageId)) {
    throw new Error(
      resolvedMode === 'script'
        ? 'Paste your video script before generating.'
        : 'Describe your video idea before generating.'
    );
  }

  const effectiveRes: VideoResolution =
    input.lowEndMode && input.resolution === '1080p' ? '720p' : input.resolution;
  const { width, height } = getDimensionsForAspect(input.aspect, effectiveRes);
  const hasUploadedImage = Boolean(input.uploadedImageId);

  const checkpointStore: CheckpointPersistenceAdapter | undefined = input.checkpointStore;
  const inputTimelineHash = computeTimelineHash(input.timeline);
  const briefMode =
    input.creativeBriefMode === 'off' ||
    input.creativeBriefMode === 'ai' ||
    input.creativeBriefMode === 'fallback_only'
      ? input.creativeBriefMode
      : !input.transport && !input.provider
        ? 'ai'
        : 'off';

  let candidateCheckpoint: GenerationCheckpoint | null = input.resumeCheckpoint ?? null;
  if (!candidateCheckpoint && !input.forceRestart && checkpointStore) {
    try {
      candidateCheckpoint = await checkpointStore.loadLatest();
    } catch {
      candidateCheckpoint = null;
    }
  }

  const fingerprintInput = {
    title: input.title,
    inputMode: isolated.resolvedInputMode,
    activeRawText,
    aspect: input.aspect,
    duration: input.duration,
    customDurationSeconds: input.customDurationSeconds,
    resolution: effectiveRes,
    fps,
    qualityMode,
    lookSetting: input.lookSetting ?? 'auto',
    skillId: input.skill?.skill?.id ?? null,
    skillContentHash: input.skill?.skill?.contentHash ?? null,
    styleId: input.styleCard?.id ?? 'auto',
    uploadedImageId: input.uploadedImageId || null,
    ...(inputTimelineHash ? { timelineHash: inputTimelineHash } : {}),
  };

  let checkpoint: GenerationCheckpoint;
  let resumedFromStage: GenerationStageId | null = null;

  if (candidateCheckpoint && !input.forceRestart) {
    const compat = validateCheckpointCompatibility(
      candidateCheckpoint,
      { ...fingerprintInput, projectId: input.projectId },
      {
        allowCompleted: false,
        allowCancelled: Boolean(input.resumeCheckpoint),
      }
    );
    if (compat.compatible && compat.checkpoint) {
      checkpoint = JSON.parse(JSON.stringify(compat.checkpoint)) as GenerationCheckpoint;
      checkpoint.status = 'RUNNING';
      checkpoint.retryCount = (checkpoint.retryCount || 0) + 1;
      checkpoint.lastError = undefined;
      checkpoint.updatedAt = new Date().toISOString();
      if (input.projectId && !checkpoint.projectId) {
        checkpoint.projectId = input.projectId;
      }
      if (input.modelSwitched && checkpoint.stages.build.status !== 'COMPLETED') {
        checkpoint.stages.build.output = undefined;
      }
      resumedFromStage = findFirstIncompleteStage(checkpoint);
    } else {
      if (compat.reason) {
        input.onCheckpointInvalidated?.(compat.reason);
      }
      checkpoint = createInitialCheckpoint({
        projectId: input.projectId,
        fingerprintInput,
        modelUsed: resolvedInitialModel,
      });
      if (compat.reason) {
        checkpoint.invalidationReason = compat.reason;
      }
    }
  } else {
    checkpoint = createInitialCheckpoint({
      projectId: input.projectId,
      fingerprintInput,
      modelUsed: resolvedInitialModel,
    });
  }

  const getCompletedStagesList = (): GenerationStageId[] =>
    PIPELINE_STAGE_ORDER.filter((id) => checkpoint.stages[id].status === 'COMPLETED');

  const persistCheckpoint = async () => {
    checkpoint.updatedAt = new Date().toISOString();
    try {
      const snapshot = JSON.parse(JSON.stringify(checkpoint)) as GenerationCheckpoint;
      input.onCheckpointUpdate?.(snapshot);
      if (checkpointStore) {
        await checkpointStore.save(snapshot);
      }
    } catch {
      // Non-fatal persistence failure
    }
  };

  let workingPrompt = isolated.promptText;
  let workingScript = isolated.scriptText;
  let workingUpload = isolated.uploadedTextContent;

  let polishMeta: SkillPolishMeta | undefined;
  let skillDirectionNotes = '';
  let skillLookHint: LookId | undefined;
  let creativeBrief: CreativeBrief | undefined;
  let analysis!: InputAnalysis;
  let creativePlan!: CreativeCodePlan;
  let modelUsed = resolvedInitialModel;

  let resolvedRenderMode: '2d' | '3d' =
    checkpoint.directorNotes?.renderMode ?? '2d';
  let renderModeReason = checkpoint.directorNotes?.renderModeReason ?? '';
  let threeFallbackUsed = false;
  let threeFallbackReason: string | undefined;
  let directorStageSummaries: DirectorStageSummaries = checkpoint.directorNotes?.stageSummaries
    ? { ...checkpoint.directorNotes.stageSummaries }
    : {};

  const inferDirectorStage = (
    p: Parameters<NonNullable<GenerateVideoInput['onProgress']>>[0]
  ): DirectorStageId => {
    if (p.directorStage) return p.directorStage;
    const lbl = (p.stageLabel || '').toLowerCase();
    if (
      checkpoint.currentStage === 'understand' ||
      lbl.includes('understand') ||
      lbl.includes('analys') ||
      lbl.includes('skill')
    ) {
      return 'understand';
    }
    if (checkpoint.currentStage === 'plan' || p.stage === 'plan') {
      if (lbl.includes('storyboard') || lbl.includes('beat') || lbl.includes('brief')) {
        return 'storyboard';
      }
      return 'direct';
    }
    if (checkpoint.currentStage === 'build' || p.stage === 'scenes') {
      if (lbl.includes('polish') || lbl.includes('improving visual')) return 'polish';
      return 'build';
    }
    return 'polish';
  };

  const emitProgress = (p: Parameters<NonNullable<GenerateVideoInput['onProgress']>>[0]) => {
    const nextPct =
      p.stage === 'error'
        ? checkpoint.lastPercent
        : p.percent >= 100
          ? 100
          : Math.min(99, computeMonotonicPercent(checkpoint.lastPercent, p.percent));

    if (p.stage !== 'error' && nextPct < 100) {
      checkpoint.lastPercent = nextPct;
    }

    input.onProgress?.({
      ...p,
      percent: nextPct,
      checkpointStage: checkpoint.currentStage ?? undefined,
      completedStages: getCompletedStagesList(),
      resumedFromStage,
      directorStage: inferDirectorStage(p),
      stageSummaries: { ...directorStageSummaries },
      renderMode: resolvedRenderMode,
    });
  };

  await persistCheckpoint();

  try {
    // ========================================================================
    // STAGE 1: Understand input (+ optional Skill)
    // ========================================================================
    const understandDone =
      checkpoint.stages.understand.status === 'COMPLETED' &&
      Boolean(checkpoint.stages.understand.output?.analysis);

    if (understandDone && checkpoint.stages.understand.output) {
      const saved = checkpoint.stages.understand.output;
      workingPrompt = saved.workingPrompt;
      workingScript = saved.workingScript;
      workingUpload = saved.workingUpload;
      skillDirectionNotes = saved.skillDirectionNotes;
      skillLookHint = saved.skillLookHint;
      polishMeta = saved.polishMeta as SkillPolishMeta | undefined;
      creativeBrief = saved.creativeBrief;
      analysis = saved.analysis;
      report.requestedDurationSec = analysis.targetSeconds;
      if (!directorStageSummaries.understand) {
        directorStageSummaries.understand = `Understand: ${creativeBrief?.videoKind || 'video'}, ${analysis.language.toUpperCase()} (${Math.round(saved.timeline?.duration ?? analysis.targetSeconds)}s)`;
      }

      emitProgress({
        stage: 'plan',
        directorStage: 'understand',
        stageLabel: 'Resuming...',
        message: 'Loaded saved analysis...',
        percent: Math.max(checkpoint.lastPercent, 8),
        modelUsed,
      });
    } else {
      checkpoint.currentStage = 'understand';
      checkpoint.stages.understand.status = 'RUNNING';
      checkpoint.stages.understand.attempts += 1;
      checkpoint.stages.understand.startedAt = new Date().toISOString();
      checkpoint.stages.understand.error = undefined;
      await persistCheckpoint();

      if (input.skill?.skill && activeRawText.trim()) {
        const selectedSkill = input.skill.skill;
        const tSkill0 = performance.now();

        const directorRes = await runSkillDirector({
          sourceText: activeRawText,
          mode: resolvedMode,
          skill: selectedSkill,
          model: input.model,
          availableModels: availModels,
          lowEndMode: input.lowEndMode,
          loadSections: input.skill.loadSections,
          signal: input.signal,
          deadline,
          report,
          provider,
          transport: input.transport,
          candidateCount,
          onStatus: (message, percent) => {
            emitProgress({
              stage: 'plan',
              stageLabel: 'Applying Skill',
              message,
              percent,
              modelUsed: resolvedInitialModel,
            });
          },
          onLlmStatus: (ev) => {
            forwardLlmStatus('plan', 'Applying Skill', 2, 5, ev);
          },
        });
        report.recordStageTime('skillDirector', performance.now() - tSkill0);

        if (directorRes.applied && directorRes.skillBrief) {
          if (resolvedMode === 'script') {
            workingScript = directorRes.polishedText;
          } else if (resolvedMode === 'upload') {
            workingUpload = directorRes.polishedText;
          } else {
            workingPrompt = directorRes.polishedText;
          }
          skillDirectionNotes = formatDirectionNotesForBlueprint(
            directorRes.skillBrief.direction
          );
          const validLook = validateLookHint(directorRes.skillBrief.direction.lookHint);
          if (validLook) skillLookHint = validLook;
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
          polishedInputText: directorRes.applied
            ? directorRes.polishedText
            : directorRes.originalText,
          applied: directorRes.applied,
          ...(directorRes.fallbackReason ? { fallbackReason: directorRes.fallbackReason } : {}),
        };
      }

      const styleBlock =
        input.styleDirectionBlock ??
        (input.styleCard ? formatStyleCardDirectionBlock(input.styleCard) : '');
      if (styleBlock) {
        skillDirectionNotes = skillDirectionNotes
          ? `${skillDirectionNotes}\n\n${styleBlock}`
          : styleBlock;
      }

      emitProgress({
        stage: 'plan',
        stageLabel: 'Analysing input',
        message: 'Understanding request & planning video...',
        percent: 6,
        modelUsed: resolvedInitialModel,
      });

      const tAnalysis0 = performance.now();
      analysis = analyzeEngineInput({
        title: input.title,
        mode: resolvedMode,
        inputMode: isolated.resolvedInputMode,
        promptText: workingPrompt,
        scriptText: workingScript,
        uploadedFileType: input.uploadedFileType,
        uploadedTextContent: workingUpload,
        duration: input.duration,
        customDurationSeconds: input.customDurationSeconds,
      });
      report.recordStageTime('analysis', performance.now() - tAnalysis0);
      report.requestedDurationSec = analysis.targetSeconds;

      const explicitVoiceDurationSec =
        typeof input.voiceDurationSec === 'number' &&
        Number.isFinite(input.voiceDurationSec) &&
        input.voiceDurationSec > 0
          ? input.voiceDurationSec
          : input.timeline && input.timeline.source === 'voice' && input.timeline.duration > 0
            ? input.timeline.duration
            : undefined;

      const stage1DurationEst =
        explicitVoiceDurationSec !== undefined
          ? Math.max(4, Math.min(300, Number(explicitVoiceDurationSec.toFixed(2))))
          : input.duration === 'auto' &&
              analysis.inputMode === 'script' &&
              (analysis.scriptMap?.segments.length ?? 1) > 1 &&
              analysis.scriptMap
            ? Math.min(
                300,
                Math.max(
                  analysis.targetSeconds,
                  Math.round(analysis.scriptMap.beats.reduce((s, b) => s + b.estimatedSeconds, 0))
                )
              )
            : analysis.targetSeconds;

      if (explicitVoiceDurationSec !== undefined && requestedDurSec > explicitVoiceDurationSec + 1.5) {
        const durMsg = `Adjusted duration from ${requestedDurSec}s to ${stage1DurationEst}s to match voiceover.`;
        report.addWarning(durMsg);
        console.info(`[Director] ${durMsg}`);
      }

      const stage1Timeline: VoiceTimeline =
        input.timeline ??
        buildScriptOnlyTimeline({
          text: workingScript || workingPrompt || workingUpload || analysis.sourceText,
          sentences: analysis.scriptMap?.beats.map((b) => b.cleanText),
          language: analysis.language,
          targetDuration: stage1DurationEst,
        });

      if (briefMode !== 'off' && analysis.sourceText.trim()) {
        emitProgress({
          stage: 'plan',
          directorStage: 'understand',
          stageLabel: 'Understanding your idea',
          message: 'Understanding your idea...',
          percent: 7,
          modelUsed: resolvedInitialModel,
        });

        try {
          if (briefMode === 'fallback_only') {
            creativeBrief = buildFallbackCreativeBrief({
              userText: analysis.sourceText,
              mode: resolvedMode,
              language: analysis.language,
              voiceEnabled: input.voiceEnabled !== false,
              styleName: input.styleCard?.name,
            });
          } else {
            const briefRes = await generateCreativeBrief({
              userText: analysis.sourceText,
              mode: resolvedMode,
              language: analysis.language,
              targetSeconds: stage1DurationEst,
              aspect: input.aspect,
              voiceEnabled: input.voiceEnabled !== false,
              styleName: input.styleCard?.name,
              primaryModel: input.model,
              availableModels: availModels,
              backupEnabled: Boolean(input.backupEnabled),
              fallbackOrder: input.fallbackOrder ?? [],
              provider,
              transport: input.transport,
              report,
              signal: input.signal,
              deadline,
              suppressSwitchToast: input.suppressSwitchToast,
            });
            creativeBrief = briefRes.brief;
            if (briefRes.warning) {
              report.addWarning(briefRes.warning);
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw err;
          }
          const msg = err instanceof Error ? err.message : String(err);
          report.addWarning(`Creative brief step skipped after error: ${msg}`);
          creativeBrief = buildFallbackCreativeBrief({
            userText: analysis.sourceText,
            mode: resolvedMode,
            language: analysis.language,
            voiceEnabled: input.voiceEnabled !== false,
            styleName: input.styleCard?.name,
          });
        }
      }

      const briefHash = computeCreativeBriefHash(creativeBrief);
      checkpoint.inputSnapshot.language = analysis.language;
      if (briefHash) {
        checkpoint.inputSnapshot.creativeBriefHash = briefHash;
      }

      directorStageSummaries.understand = `Understand: ${creativeBrief?.videoKind || 'video'}, ${analysis.language.toUpperCase()} (${Math.round(stage1DurationEst)}s)`;
      checkpoint.directorNotes = {
        ...(checkpoint.directorNotes ?? {}),
        stageSummaries: { ...directorStageSummaries },
      };

      checkpoint.stages.understand = {
        ...checkpoint.stages.understand,
        status: 'COMPLETED',
        completedAt: new Date().toISOString(),
        error: undefined,
        output: {
          workingPrompt,
          workingScript,
          workingUpload,
          skillDirectionNotes,
          ...(skillLookHint ? { skillLookHint } : {}),
          ...(polishMeta ? { polishMeta } : {}),
          ...(creativeBrief ? { creativeBrief } : {}),
          analysis,
          timeline: stage1Timeline,
        },
      };
      checkpoint.lastPercent = computeMonotonicPercent(checkpoint.lastPercent, 8);
      await persistCheckpoint();
    }

    const activeTimeline: VoiceTimeline =
      input.timeline ??
      checkpoint.stages.understand.output?.timeline ??
      buildScriptOnlyTimeline({
        text: workingScript || workingPrompt || workingUpload || analysis.sourceText,
        sentences: analysis.scriptMap?.beats.map((b) => b.cleanText),
        language: analysis.language,
        targetDuration: analysis.targetSeconds,
      });

    const resolvedVoiceDuration =
      typeof input.voiceDurationSec === 'number' &&
      Number.isFinite(input.voiceDurationSec) &&
      input.voiceDurationSec > 0
        ? input.voiceDurationSec
        : activeTimeline.source === 'voice' && activeTimeline.duration > 0
          ? activeTimeline.duration
          : undefined;

    const segmentCount = analysis.scriptMap?.segments.length ?? 1;
    const effectiveLongDuration =
      resolvedVoiceDuration !== undefined
        ? Math.max(4, Math.min(300, Number(resolvedVoiceDuration.toFixed(2))))
        : input.duration === 'auto' &&
            analysis.inputMode === 'script' &&
            segmentCount > 1 &&
            analysis.scriptMap
          ? Math.min(
              300,
              Math.max(
                analysis.targetSeconds,
                Math.round(analysis.scriptMap.beats.reduce((s, b) => s + b.estimatedSeconds, 0))
              )
            )
          : analysis.targetSeconds;

    if (!input.deadlineOverrideMs && (analysis.targetSeconds > 60 || segmentCount > 1)) {
      const upgraded = GlobalDeadline.forCodeVideoStages({
        targetSeconds: effectiveLongDuration,
        hasSkill,
        qualityMode,
        segmentCount,
        candidateCount,
      });
      if (upgraded.budgetMs > deadline.budgetMs) {
        const next = new GlobalDeadline(upgraded.budgetMs, deadline.startedAt);
        if (deadline.retryWaitExtensionMs > 0) {
          next.grantRetryWait(deadline.retryWaitExtensionMs);
        }
        deadline = next;
        report.deadlineMs = deadline.effectiveBudgetMs();
      }
    }

    // ========================================================================
    // STAGE 2: Creative Director Plan (+ multi-segment continuity & beat coverage)
    // ========================================================================
    const planDone =
      checkpoint.stages.plan.status === 'COMPLETED' &&
      Boolean(checkpoint.stages.plan.output?.creativePlan?.scenes?.length);

    if (planDone && checkpoint.stages.plan.output) {
      creativePlan = checkpoint.stages.plan.output.creativePlan as CreativeCodePlan;
      modelUsed = input.modelSwitched
        ? resolvedInitialModel
        : checkpoint.stages.plan.output.modelUsed || resolvedInitialModel;
      report.shotsPlannedCount = creativePlan.scenes.length;
      report.shotsKeptCount = creativePlan.scenes.length;
      report.actualDurationSec = creativePlan.totalDuration;
      if (creativePlan.creativeDirection) {
        report.contentKind = creativePlan.creativeDirection.contentKind;
        report.directionSummary = `${creativePlan.creativeDirection.artDirection} (${creativePlan.creativeDirection.motionLanguage.feel}, ${creativePlan.creativeDirection.pacing.density})`;
        report.skillUsed = Boolean(creativePlan.creativeDirection.skillApplied ?? polishMeta?.applied);
        if (creativePlan.creativeDirection.skillConflicts?.length) {
          report.skillConflicts = [...creativePlan.creativeDirection.skillConflicts];
        }
      } else {
        report.skillUsed = Boolean(polishMeta?.applied);
      }
      const resumedDiv = computeDiversityScore(creativePlan.scenes);
      report.diversityScore = resumedDiv.score;
      report.diversityDetail = {
        distinctMotifs: resumedDiv.distinctMotifs,
        distinctMediums: resumedDiv.distinctMediums,
        distinctLayouts: resumedDiv.distinctLayouts,
        maxConsecutiveRepeat: resumedDiv.maxConsecutiveRepeat,
        sceneCount: resumedDiv.sceneCount,
      };
      if (creativePlan.scriptMap) {
        report.beatCount = creativePlan.scriptMap.beats.length;
        report.segmentCount = creativePlan.scriptMap.segments.length;
        if (creativePlan.scriptMap.coverage) {
          report.coveredBeatCount = creativePlan.scriptMap.coverage.coveredBeatIds.length;
          report.uncoveredBeatIds = creativePlan.scriptMap.coverage.uncoveredBeatIds;
          report.beatCoveragePct = creativePlan.scriptMap.coverage.beatCoveragePct;
          report.factsCoveredPct = creativePlan.scriptMap.coverage.factsCoveredPct;
          report.coverageRepairUsed = creativePlan.scriptMap.coverage.repairApplied;
        }
      }
      const effectiveThreeCapability: ThreeCapabilityResult | null =
        input.threeCapability !== undefined
          ? input.threeCapability
          : typeof document === 'undefined'
            ? { supported: false, reason: '3D WebGL is unavailable in headless Node environment.' }
            : await checkThreeCapability().catch(() => null);

      const resumedRenderDecision = decideRenderMode({
        brief: creativeBrief,
        videoKind: creativeBrief?.videoKind ?? creativePlan.creativeDirection?.contentKind,
        subject: creativeBrief?.subject ?? creativePlan.title,
        metaphors: creativeBrief?.metaphors,
        mustShow: creativeBrief?.mustShow,
        userText: analysis.sourceText,
        lookSetting: input.lookSetting ?? 'auto',
        capability: effectiveThreeCapability,
        lowMemory: Boolean(input.lowMemoryHint) || detectDeviceLowMemoryHint(),
        lowEndMode: Boolean(input.lowEndMode),
      });
      resolvedRenderMode = checkpoint.directorNotes?.renderMode ?? resumedRenderDecision.mode;
      renderModeReason = checkpoint.directorNotes?.renderModeReason ?? resumedRenderDecision.reason;
      creativePlan.renderMode = resolvedRenderMode;
      if (creativePlan.treatment) {
        creativePlan.treatment.renderMode = resolvedRenderMode;
      }
      directorStageSummaries = buildDirectorStageSummaries({
        creativeBrief,
        analysis,
        totalDuration: creativePlan.totalDuration,
        plan: creativePlan,
        renderMode: resolvedRenderMode,
        polishStatus: 'pending',
      });
      checkpoint.directorNotes = {
        ...(checkpoint.directorNotes ?? {}),
        ...(creativePlan.treatment ? { treatment: creativePlan.treatment } : {}),
        stageSummaries: { ...directorStageSummaries },
        renderMode: resolvedRenderMode,
        renderModeReason,
      };
      report.renderMode = resolvedRenderMode;
      report.renderModeReason = renderModeReason;
      report.directorNotes = checkpoint.directorNotes;

      emitProgress({
        stage: 'plan',
        directorStage: 'storyboard',
        stageLabel: 'Resuming...',
        message: `Loaded saved plan (${creativePlan.scenes.length} beats)...`,
        percent: Math.max(checkpoint.lastPercent, 24),
        totalScenes: creativePlan.scenes.length,
        modelUsed,
      });
    } else {
      checkpoint.currentStage = 'plan';
      checkpoint.stages.plan.status = 'RUNNING';
      checkpoint.stages.plan.attempts += 1;
      checkpoint.stages.plan.startedAt = new Date().toISOString();
      checkpoint.stages.plan.error = undefined;
      await persistCheckpoint();

      emitProgress({
        stage: 'plan',
        directorStage: 'direct',
        stageLabel: 'Directing look & concept',
        message:
          segmentCount > 1
            ? `Directing concept & ${segmentCount} connected story segments...`
            : 'Directing concept, look & storyboard shots...',
        percent: 12,
        modelUsed: resolvedInitialModel,
      });

      const tPlan0 = performance.now();
      const scriptSegments = analysis.scriptMap?.segments ?? [];
      let anyDirectionFallbackUsed = false;
      let anyMissingOptionalSceneFields = false;

      if (analysis.inputMode === 'script' && scriptSegments.length > 1 && analysis.scriptMap) {
        const beatById = new Map(analysis.scriptMap.beats.map((b) => [b.beatId, b]));
        const totalSegEst =
          scriptSegments.reduce((s, seg) => s + Math.max(4, seg.endSec - seg.startSec), 0) ||
          effectiveLongDuration;

        let basePlanHeader: {
          title: string;
          palette: string[];
          fontFamily: string;
          visualStyle: string;
          concept?: string;
          cast?: CastMember[];
          creativeDirection?: CreativeDirection;
          continuityNotes: ContinuityNotes;
        } | null = null;

        const stitchedScenes: PlannedCodeScene[] = [];
        const allBeatsMeta = new Map<string, PlanBeatMetaEntry>();
        let workingScriptMap: ScriptMap = analysis.scriptMap;

        for (let segIdx = 0; segIdx < scriptSegments.length; segIdx++) {
          const segment = scriptSegments[segIdx];
          const segBeats = segment.beatIds
            .map((id) => beatById.get(id))
            .filter((b): b is ScriptBeat => Boolean(b));
          if (segBeats.length === 0) continue;

          const segShare = Math.max(4, segment.endSec - segment.startSec) / totalSegEst;
          const targetSegmentDurationSec = Math.max(
            6,
            Math.round(effectiveLongDuration * segShare)
          );
          const suggestedSegmentSceneCount = Math.max(
            2,
            Math.min(segBeats.length, Math.round(targetSegmentDurationSec / 4.5))
          );

          const segPct = Math.min(20, Math.round(12 + ((segIdx + 1) / scriptSegments.length) * 8));
          emitProgress({
            stage: 'plan',
            stageLabel: 'Planning video',
            message: `Planning segment ${segIdx + 1}/${scriptSegments.length}...`,
            percent: segPct,
            modelUsed: modelUsed || resolvedInitialModel,
          });

          const callLabel =
            segIdx === 0 ? 'code-video-plan' : `code-video-plan-seg-${segIdx + 1}`;
          const segOutcome = await executePlanCallWithRecovery({
            label: callLabel,
            initialModel: segIdx === 0 ? input.model : modelUsed || input.model,
            availableModels: availModels,
            backupEnabled: input.backupEnabled,
            fallbackOrder: input.fallbackOrder,
            backupCandidates,
            sceneCount: suggestedSegmentSceneCount,
            isScriptMode: true,
            hasSharedDirection: Boolean(basePlanHeader?.creativeDirection),
            language: analysis.language,
            analysis,
            fallbackTitle: input.title,
            skillLookHint,
            parseOpts: {
              overrideTargetDuration: targetSegmentDurationSec,
              allowedBeatIds: new Set(segment.beatIds),
              existingScriptMap: workingScriptMap,
              aspect: input.aspect,
              hasUploadedImage,
              sharedCreativeDirection: basePlanHeader?.creativeDirection,
              subjectSpec: creativeBrief?.subjectSpec,
              skillApplied: Boolean(polishMeta?.applied),
              skillDirection: polishMeta?.skillBrief?.direction,
              skillDirectionNotes: skillDirectionNotes || undefined,
              skillWarnings: polishMeta?.skillBrief?.warnings,
            },
            promptArgs: {
              title: input.title,
              analysis,
              aspect: input.aspect,
              width,
              height,
              hasUploadedImage,
              skillDirectionNotes: skillDirectionNotes || undefined,
              skillLookHint,
              creativeBrief,
              segmentContext: {
                segment,
                beats: segBeats,
                totalSegments: scriptSegments.length,
                sharedContinuityNotes: basePlanHeader?.continuityNotes,
                sharedCreativeDirection: basePlanHeader?.creativeDirection,
                previousSceneLabel:
                  stitchedScenes.length > 0
                    ? stitchedScenes[stitchedScenes.length - 1].label
                    : undefined,
                targetSegmentDurationSec,
                suggestedSegmentSceneCount,
              },
            },
            signal: input.signal,
            suppressSwitchToast: input.suppressSwitchToast,
            onToast: input.onToast,
            deadline,
            report,
            provider,
            transport: input.transport,
            candidateCount,
            progressBasePct: segPct,
            progressMaxPct: Math.min(21, segPct + 2),
            emitProgress,
            forwardLlmStatus,
          });
          modelUsed = segOutcome.modelUsed || modelUsed || resolvedInitialModel;
          const parsedSeg = segOutcome.plan;
          if (parsedSeg.directionFallbackUsed) anyDirectionFallbackUsed = true;
          if (parsedSeg.missingOptionalSceneFields) anyMissingOptionalSceneFields = true;

          if (!basePlanHeader) {
            basePlanHeader = {
              title: parsedSeg.title,
              palette: parsedSeg.palette,
              fontFamily: parsedSeg.fontFamily,
              visualStyle: parsedSeg.visualStyle,
              ...(parsedSeg.concept ? { concept: parsedSeg.concept } : {}),
              ...(parsedSeg.cast ? { cast: parsedSeg.cast } : {}),
              creativeDirection: parsedSeg.creativeDirection,
              continuityNotes: parsedSeg.continuityNotes!,
            };
          } else {
            if (!basePlanHeader.concept && parsedSeg.concept) {
              basePlanHeader.concept = parsedSeg.concept;
            }
            if ((!basePlanHeader.cast || basePlanHeader.cast.length === 0) && parsedSeg.cast) {
              basePlanHeader.cast = parsedSeg.cast;
            }
            if (parsedSeg.continuityNotes) {
              basePlanHeader.continuityNotes = {
                ...basePlanHeader.continuityNotes,
                recurringSubjects: Array.from(
                  new Set([
                    ...basePlanHeader.continuityNotes.recurringSubjects,
                    ...parsedSeg.continuityNotes.recurringSubjects,
                  ])
                ).slice(0, 14),
                naming: {
                  ...basePlanHeader.continuityNotes.naming,
                  ...parsedSeg.continuityNotes.naming,
                },
              };
            }
          }

          for (const [k, v] of parsedSeg.beatsMetaMap.entries()) {
            allBeatsMeta.set(k, v);
          }
          for (const sc of parsedSeg.scenes) {
            stitchedScenes.push({
              ...sc,
              id: `scene_${stitchedScenes.length + 1}`,
            });
          }
        }

        const normalizedStitched = normalizePlannedScenes(
          stitchedScenes,
          effectiveLongDuration,
          analysis.language,
          undefined,
          input.aspect,
          hasUploadedImage,
          basePlanHeader?.cast?.map((c) => c.name)
        );
        const header = basePlanHeader!;
        workingScriptMap = enrichScriptMapWithPlan({
          scriptMap: workingScriptMap,
          scenes: normalizedStitched,
          beatsMetaMap: allBeatsMeta,
          continuityNotes: header.continuityNotes,
        });

        creativePlan = {
          title: header.title,
          language: analysis.language,
          totalDuration: effectiveLongDuration,
          palette: header.palette,
          fontFamily: header.fontFamily,
          visualStyle: header.visualStyle,
          ...(header.concept ? { concept: header.concept } : {}),
          ...(header.cast ? { cast: header.cast } : {}),
          ...(creativeBrief?.subjectSpec ? { subject: creativeBrief.subjectSpec } : {}),
          ...(header.creativeDirection ? { creativeDirection: header.creativeDirection } : {}),
          scenes: normalizedStitched,
          continuityNotes: header.continuityNotes,
          scriptMap: workingScriptMap,
        };
      } else {
        const singleOutcome = await executePlanCallWithRecovery({
          label: 'code-video-plan',
          initialModel: input.model,
          availableModels: availModels,
          backupEnabled: input.backupEnabled,
          fallbackOrder: input.fallbackOrder,
          backupCandidates,
          sceneCount: analysis.shotCount,
          isScriptMode: analysis.inputMode === 'script',
          hasSharedDirection: false,
          language: analysis.language,
          analysis,
          fallbackTitle: input.title,
          skillLookHint,
          parseOpts: {
            ...(resolvedVoiceDuration !== undefined
              ? { overrideTargetDuration: effectiveLongDuration }
              : {}),
            aspect: input.aspect,
            hasUploadedImage,
            subjectSpec: creativeBrief?.subjectSpec,
            skillApplied: Boolean(polishMeta?.applied),
            skillDirection: polishMeta?.skillBrief?.direction,
            skillDirectionNotes: skillDirectionNotes || undefined,
            skillWarnings: polishMeta?.skillBrief?.warnings,
          },
          promptArgs: {
            title: input.title,
            analysis,
            aspect: input.aspect,
            width,
            height,
            hasUploadedImage,
            skillDirectionNotes: skillDirectionNotes || undefined,
            skillLookHint,
            creativeBrief,
            timeline: activeTimeline,
          },
          signal: input.signal,
          suppressSwitchToast: input.suppressSwitchToast,
          onToast: input.onToast,
          deadline,
          report,
          provider,
          transport: input.transport,
          candidateCount,
          progressBasePct: 12,
          progressMaxPct: 21,
          emitProgress,
          forwardLlmStatus,
        });

        modelUsed = singleOutcome.modelUsed || resolvedInitialModel;
        const parsedSingle = singleOutcome.plan;
        if (parsedSingle.directionFallbackUsed) anyDirectionFallbackUsed = true;
        if (parsedSingle.missingOptionalSceneFields) anyMissingOptionalSceneFields = true;
        creativePlan = parsedSingle;
      }

      // Brief mustShow intentCoverage verification (+ ONE targeted repair pass if unmapped)
      if (creativeBrief && creativeBrief.mustShow.length > 0) {
        let intentEval = evaluateIntentCoverage({
          mustShow: creativeBrief.mustShow,
          scenes: creativePlan.scenes,
          intentCoverage: creativePlan.intentCoverage,
        });

        if (
          intentEval.missingItems.length > 0 &&
          !deadline.isExpired(6000) &&
          briefMode !== 'off'
        ) {
          emitProgress({
            stage: 'plan',
            stageLabel: 'Planning video',
            message: `Aligning ${intentEval.missingItems.length} brief requirement(s)...`,
            percent: 21,
            modelUsed,
          });
          try {
            const intentPrompts = buildIntentCoverageRepairPrompts({
              missingItems: intentEval.missingItems,
              scenes: creativePlan.scenes,
              language: analysis.language,
              brief: creativeBrief,
            });
            const repairCap = resolveCappedModelOutputTokenLimit(
              modelUsed || input.model || resolvedInitialModel,
              availModels,
              1800
            );
            const intentCall = await executeStreamTextCall({
              label: 'code-video-plan-intent-repair',
              stage: 'Planning video',
              prompt: intentPrompts.prompt,
              systemInstruction: intentPrompts.systemInstruction,
              model: modelUsed || input.model,
              maxOutputTokens: repairCap,
              temperature: 0.25,
              responseMimeType: 'application/json',
              signal: input.signal,
              suppressSwitchToast: input.suppressSwitchToast,
              backupEnabled: input.backupEnabled,
              fallbackOrder: input.fallbackOrder,
              deadline,
              report,
              provider,
              transport: input.transport,
              candidateCount: 1,
              callTimeoutMs: 32_000,
              firstTokenTimeoutMs: 18_000,
              idleTimeoutMs: 16_000,
            });
            report.recordCall(
              intentCall.res,
              'code-video-plan-intent-repair',
              intentCall.startAbsMs,
              false,
              'Planning video',
              repairCap
            );

            const intentJson = JSON.parse(extractJsonObjectText(intentCall.res.text)) as Record<
              string,
              unknown
            >;
            const validSceneIds = new Set(creativePlan.scenes.map((s) => s.id));
            const repairedMap = normalizeIntentCoverageMap(
              intentJson.intentCoverage,
              validSceneIds
            );
            if (repairedMap) {
              creativePlan.intentCoverage = {
                ...(creativePlan.intentCoverage ?? {}),
                ...repairedMap,
              };
            }
            if (Array.isArray(intentJson.sceneUpdates)) {
              const updatesById = new Map<string, Record<string, unknown>>();
              for (const u of intentJson.sceneUpdates) {
                if (u && typeof u === 'object' && typeof (u as Record<string, unknown>).id === 'string') {
                  updatesById.set(String((u as Record<string, unknown>).id), u as Record<string, unknown>);
                }
              }
              creativePlan.scenes = creativePlan.scenes.map((sc) => {
                const up = updatesById.get(sc.id);
                if (!up) return sc;
                return {
                  ...sc,
                  ...(typeof up.visualConcept === 'string' && up.visualConcept.trim()
                    ? { visualConcept: up.visualConcept.trim() }
                    : {}),
                  ...(typeof up.visual === 'string' && up.visual.trim()
                    ? { visual: up.visual.trim().slice(0, 120) }
                    : {}),
                  ...(typeof up.primaryText === 'string' && up.primaryText.trim()
                    ? { primaryText: up.primaryText.trim() }
                    : {}),
                };
              });
            }
            intentEval = evaluateIntentCoverage({
              mustShow: creativeBrief.mustShow,
              scenes: creativePlan.scenes,
              intentCoverage: creativePlan.intentCoverage,
            });
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            report.addWarning(
              `Intent coverage plan repair skipped: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }

        if (intentEval.missingItems.length > 0) {
          report.addWarning(
            `Brief items not mapped in intentCoverage after plan step: ${intentEval.missingItems.join('; ')}`
          );
        }
      }

      // Topic-fidelity & "serves" guard (runs at most ONE targeted plan repair)
      let topicEval = checkTopicFidelityAndServes({
        scenes: creativePlan.scenes,
        creativeBrief,
        sourceText: analysis.sourceText,
      });
      const shouldRunTopicRepair =
        !topicEval.ok &&
        (Boolean(creativeBrief) ||
          Boolean(topicEval.dominantRepeatedSubject) ||
          topicEval.avoidViolations.length > 0);
      if (shouldRunTopicRepair && !deadline.isExpired(6000)) {
        emitProgress({
          stage: 'plan',
          directorStage: 'storyboard',
          stageLabel: 'Storyboard check',
          message: 'Aligning scene visuals and metaphors with your topic...',
          percent: 21,
          modelUsed,
        });
        try {
          const topicPrompts = buildTopicFidelityRepairPrompts({
            scenes: creativePlan.scenes,
            issuesSummary: topicEval.issuesSummary,
            creativeBrief,
            sourceText: analysis.sourceText,
            language: analysis.language,
          });
          const topicCap = resolveCappedModelOutputTokenLimit(
            modelUsed || input.model || resolvedInitialModel,
            availModels,
            2400
          );
          const topicCall = await executeStreamTextCall({
            label: 'code-video-plan-topic-repair',
            stage: 'Storyboard check',
            prompt: topicPrompts.prompt,
            systemInstruction: topicPrompts.systemInstruction,
            model: modelUsed || input.model,
            maxOutputTokens: topicCap,
            temperature: 0.25,
            responseMimeType: 'application/json',
            signal: input.signal,
            suppressSwitchToast: input.suppressSwitchToast,
            backupEnabled: input.backupEnabled,
            fallbackOrder: input.fallbackOrder,
            deadline,
            report,
            provider,
            transport: input.transport,
            candidateCount: 1,
            callTimeoutMs: 32_000,
            firstTokenTimeoutMs: 18_000,
            idleTimeoutMs: 16_000,
          });
          report.recordCall(
            topicCall.res,
            'code-video-plan-topic-repair',
            topicCall.startAbsMs,
            false,
            'Storyboard check',
            topicCap
          );
          const topicJson = JSON.parse(extractJsonObjectText(topicCall.res.text)) as Record<
            string,
            unknown
          >;
          if (Array.isArray(topicJson.scenes)) {
            const upById = new Map<string, Record<string, unknown>>();
            for (const row of topicJson.scenes) {
              if (row && typeof row === 'object' && typeof (row as Record<string, unknown>).id === 'string') {
                upById.set(String((row as Record<string, unknown>).id), row as Record<string, unknown>);
              }
            }
            creativePlan.scenes = creativePlan.scenes.map((sc) => {
              const rep = upById.get(sc.id);
              if (!rep) return sc;
              return {
                ...sc,
                ...(typeof rep.serves === 'string' && rep.serves.trim()
                  ? { serves: rep.serves.trim().slice(0, 120) }
                  : {}),
                ...(typeof rep.mainSubject === 'string' && rep.mainSubject.trim()
                  ? { mainSubject: rep.mainSubject.trim().slice(0, 120) }
                  : {}),
                ...(typeof rep.visualConcept === 'string' && rep.visualConcept.trim()
                  ? { visualConcept: rep.visualConcept.trim().slice(0, 220) }
                  : {}),
                ...(typeof rep.motif === 'string' && rep.motif.trim()
                  ? { motif: rep.motif.trim().slice(0, 64) }
                  : {}),
              };
            });
          }
          topicEval = checkTopicFidelityAndServes({
            scenes: creativePlan.scenes,
            creativeBrief,
            sourceText: analysis.sourceText,
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          report.addWarning(
            `Topic fidelity plan repair skipped: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
      if (!topicEval.ok) {
        const warnMsg = `Topic alignment notice: ${topicEval.issuesSummary.join(' ')}`;
        console.warn(`[Director] ${warnMsg}`);
        report.addWarning(warnMsg);
      }

      // Beat & fact coverage verification (Script mode) + ONE targeted repair if beats were dropped
      if (creativePlan.scriptMap) {
        let coverage = evaluateBeatCoverage({
          scriptMap: creativePlan.scriptMap,
          scenes: creativePlan.scenes,
        });
        let repairApplied = false;

        if (
          analysis.inputMode === 'script' &&
          coverage.uncoveredBeats.length > 0 &&
          (coverage.usedExplicitBeatIds || creativePlan.scriptMap.beats.length > 1) &&
          !deadline.isExpired(8000)
        ) {
          emitProgress({
            stage: 'plan',
            stageLabel: 'Planning video',
            message: `Repairing ${coverage.uncoveredBeats.length} uncovered script beat(s)...`,
            percent: 22,
            modelUsed,
          });

          try {
            const repairPrompts = buildCoverageRepairPrompts({
              analysis,
              uncoveredBeats: coverage.uncoveredBeats,
              existingScenes: creativePlan.scenes,
              continuityNotes: creativePlan.continuityNotes,
              aspect: input.aspect,
              width,
              height,
            });
            const covTargetModel = modelUsed || input.model;
            const covCap = computeCoverageRepairMaxOutputTokens({
              uncoveredBeatCount: coverage.uncoveredBeats.length,
              language: analysis.language,
              modelId: covTargetModel,
              availableModels: availModels,
            });
            let repairCall = await executeStreamTextCall({
              label: 'code-video-plan-coverage-repair',
              stage: 'Planning video',
              prompt: repairPrompts.prompt,
              systemInstruction: repairPrompts.systemInstruction,
              model: covTargetModel,
              maxOutputTokens: covCap,
              temperature: 0.3,
              responseMimeType: 'application/json',
              signal: input.signal,
              suppressSwitchToast: input.suppressSwitchToast,
              backupEnabled: input.backupEnabled,
              fallbackOrder: input.fallbackOrder,
              deadline,
              report,
              provider,
              transport: input.transport,
              candidateCount,
              onStatus: (ev) => {
                forwardLlmStatus('plan', 'Planning video', 22, 23, ev);
              },
              callTimeoutMs: 49_000,
              firstTokenTimeoutMs: 25_000,
              idleTimeoutMs: 20_000,
            });
            report.recordCall(
              repairCall.res,
              'code-video-plan-coverage-repair',
              repairCall.startAbsMs,
              false,
              'Planning video',
              covCap
            );

            let repairJson: Record<string, unknown> | null = null;
            try {
              repairJson = JSON.parse(extractJsonObjectText(repairCall.res.text)) as Record<
                string,
                unknown
              >;
            } catch (parseErr) {
              const parseMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
              report.markLastTimelineItemParseFailure({
                jsonErrorPosition: extractJsonErrorPosition(parseMsg),
                responseFailureKind:
                  repairCall.res.finishReason === 'MAX_TOKENS' ? 'truncated' : 'invalid_json',
                error: parseMsg,
              });
            }

            if (
              (!repairJson || repairCall.res.finishReason === 'MAX_TOKENS') &&
              !deadline.isExpired(4000)
            ) {
              const usedCovModel = repairCall.res.modelUsed || covTargetModel || resolvedInitialModel;
              const covRetryCap = computeCoverageRepairMaxOutputTokens({
                uncoveredBeatCount: coverage.uncoveredBeats.length,
                language: analysis.language,
                modelId: usedCovModel,
                availableModels: availModels,
                retry: true,
              });
              repairCall = await executeStreamTextCall({
                label: 'code-video-plan-coverage-repair-retry',
                stage: 'Planning video',
                prompt: `${repairPrompts.prompt}\n\nIMPORTANT: Return ONLY compact valid JSON with concise scene text (<= 10 words/field) covering all missing beatIds.`,
                systemInstruction: repairPrompts.systemInstruction,
                model: usedCovModel,
                maxOutputTokens: covRetryCap,
                temperature: 0.2,
                responseMimeType: 'application/json',
                signal: input.signal,
                suppressSwitchToast: input.suppressSwitchToast,
                backupEnabled: false,
                deadline,
                report,
                provider,
                transport: input.transport,
                candidateCount: 1,
                onStatus: (ev) => {
                  forwardLlmStatus('plan', 'Planning video', 22, 23, ev);
                },
                callTimeoutMs: 49_000,
                firstTokenTimeoutMs: 25_000,
                idleTimeoutMs: 20_000,
              });
              report.recordCall(
                repairCall.res,
                'code-video-plan-coverage-repair-retry',
                repairCall.startAbsMs,
                false,
                'Planning video',
                covRetryCap
              );
              repairJson = JSON.parse(extractJsonObjectText(repairCall.res.text)) as Record<
                string,
                unknown
              >;
            }

            const repairedRawScenes = Array.isArray(repairJson?.scenes)
              ? repairJson.scenes
              : [];
            if (repairedRawScenes.length > 0) {
              const uncoveredSet = new Set(coverage.uncoveredBeatIds);
              const repairedScenes = normalizePlannedScenes(
                repairedRawScenes,
                Math.max(4, coverage.uncoveredBeats.length * 4),
                analysis.language,
                uncoveredSet,
                input.aspect,
                hasUploadedImage
              );
              const repairedMeta = parseBeatsMeta(repairJson?.beatsMeta);
              const beatIndexById = new Map(
                creativePlan.scriptMap.beats.map((b) => [b.beatId, b.index])
              );

              const merged = [...creativePlan.scenes, ...repairedScenes].sort((a, b) => {
                const aMin =
                  a.beatIds && a.beatIds.length > 0
                    ? Math.min(...a.beatIds.map((id) => beatIndexById.get(id) ?? 9999))
                    : 9999;
                const bMin =
                  b.beatIds && b.beatIds.length > 0
                    ? Math.min(...b.beatIds.map((id) => beatIndexById.get(id) ?? 9999))
                    : 9999;
                return aMin - bMin;
              });

              const renormalized = normalizePlannedScenes(
                merged.map((s, idx) => ({ ...s, id: `scene_${idx + 1}` })),
                creativePlan.totalDuration,
                analysis.language,
                undefined,
                input.aspect,
                hasUploadedImage,
                creativePlan.cast?.map((c) => c.name)
              );

              creativePlan.scenes = renormalized;
              creativePlan.scriptMap = enrichScriptMapWithPlan({
                scriptMap: creativePlan.scriptMap,
                scenes: renormalized,
                beatsMetaMap: repairedMeta,
                continuityNotes: creativePlan.continuityNotes,
              });
              repairApplied = true;
              coverage = evaluateBeatCoverage({
                scriptMap: creativePlan.scriptMap,
                scenes: creativePlan.scenes,
              });
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            report.addWarning(
              `Beat coverage targeted repair skipped: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }

        creativePlan.scriptMap.coverage = {
          totalBeats: coverage.totalBeats,
          coveredBeatIds: coverage.coveredBeatIds,
          uncoveredBeatIds: coverage.uncoveredBeatIds,
          beatCoveragePct: coverage.beatCoveragePct,
          factsCoveredPct: coverage.factsCoveredPct,
          missingNumbers: coverage.missingNumbers,
          missingEntities: coverage.missingEntities,
          repairApplied,
        };

        report.beatCount = coverage.totalBeats;
        report.segmentCount = creativePlan.scriptMap.segments.length;
        report.coveredBeatCount = coverage.coveredBeatIds.length;
        report.uncoveredBeatIds = coverage.uncoveredBeatIds;
        report.beatCoveragePct = coverage.beatCoveragePct;
        report.factsCoveredPct = coverage.factsCoveredPct;
        report.coverageRepairUsed = repairApplied;
      }

      // Deterministic Storyboard Validation & Safe Local Repair (+ Best-mode-only targeted correction)
      const baseDirection =
        creativePlan.creativeDirection ??
        buildDefaultCreativeDirection({
          analysis,
          lookHint: skillLookHint,
          palette: creativePlan.palette,
          fontFamily: creativePlan.fontFamily,
          visualStyle: creativePlan.visualStyle,
          skillApplied: Boolean(polishMeta?.applied),
          directionFallbackUsed: true,
        });

      const initialScreenTextPolicy = resolveSafeScreenTextPolicy({
        creativeBrief,
        userText: analysis.sourceText,
        analysis,
        scenes: creativePlan.scenes,
      });

      let validation = validateAndFixStoryboard({
        direction: baseDirection,
        scenes: creativePlan.scenes,
        aspect: input.aspect,
        hasUploadedImage,
        uncoveredBeatIds: creativePlan.scriptMap?.coverage?.uncoveredBeatIds,
        recurringSubjects: creativePlan.continuityNotes?.recurringSubjects,
        screenTextPolicy: initialScreenTextPolicy,
      });

      const diversityScoreBefore = validation.diversityBefore.score;
      const allFindings = [...validation.findings];
      const allLocalFixes = [...validation.localFixesApplied];

      if (anyDirectionFallbackUsed) {
        const note = 'CreativeDirection omitted/malformed by AI; synthesized safe default direction.';
        allFindings.push(note);
        report.addWarning(note);
      }
      if (anyMissingOptionalSceneFields) {
        allFindings.push(
          'Some scenes omitted optional storyboard fields; filled defaults gracefully.'
        );
      }

      let targetedCorrectionUsed = false;
      if (
        qualityMode === 'best' &&
        validation.seriousRemainingIssues.length > 0 &&
        !deadline.isExpired(10_000)
      ) {
        try {
          const sbPrompts = buildStoryboardRepairPrompts({
            analysis,
            direction: validation.direction,
            scenes: validation.scenes,
            issues: validation.seriousRemainingIssues,
            aspect: input.aspect,
            width,
            height,
          });
          const sbTargetModel = modelUsed || input.model;
          const flaggedSceneCount = Math.max(
            1,
            new Set(validation.seriousRemainingIssues.flatMap((it) => it.sceneIds)).size
          );
          const sbCap = computeStoryboardRepairMaxOutputTokens({
            flaggedSceneCount,
            language: analysis.language,
            modelId: sbTargetModel,
            availableModels: availModels,
          });
          let sbCall = await executeStreamTextCall({
            label: 'code-video-storyboard-repair',
            stage: 'Planning video',
            prompt: sbPrompts.prompt,
            systemInstruction: sbPrompts.systemInstruction,
            model: sbTargetModel,
            maxOutputTokens: sbCap,
            temperature: 0.35,
            responseMimeType: 'application/json',
            signal: input.signal,
            suppressSwitchToast: input.suppressSwitchToast,
            backupEnabled: input.backupEnabled,
            fallbackOrder: input.fallbackOrder,
            deadline,
            report,
            provider,
            transport: input.transport,
            candidateCount,
            onStatus: (ev) => {
              forwardLlmStatus('plan', 'Planning video', 22, 23, ev);
            },
            callTimeoutMs: 42_000,
            firstTokenTimeoutMs: 22_000,
            idleTimeoutMs: 18_000,
          });
          report.recordCall(
            sbCall.res,
            'code-video-storyboard-repair',
            sbCall.startAbsMs,
            false,
            'Planning video',
            sbCap
          );

          let sbJson: Record<string, unknown> | null = null;
          try {
            sbJson = JSON.parse(extractJsonObjectText(sbCall.res.text)) as Record<
              string,
              unknown
            >;
          } catch (parseErr) {
            const parseMsg = parseErr instanceof Error ? parseErr.message : String(parseErr);
            report.markLastTimelineItemParseFailure({
              jsonErrorPosition: extractJsonErrorPosition(parseMsg),
              responseFailureKind:
                sbCall.res.finishReason === 'MAX_TOKENS' ? 'truncated' : 'invalid_json',
              error: parseMsg,
            });
          }

          if ((!sbJson || sbCall.res.finishReason === 'MAX_TOKENS') && !deadline.isExpired(4000)) {
            const usedSbModel = sbCall.res.modelUsed || sbTargetModel || resolvedInitialModel;
            const sbRetryCap = computeStoryboardRepairMaxOutputTokens({
              flaggedSceneCount,
              language: analysis.language,
              modelId: usedSbModel,
              availableModels: availModels,
              retry: true,
            });
            sbCall = await executeStreamTextCall({
              label: 'code-video-storyboard-repair-retry',
              stage: 'Planning video',
              prompt: `${sbPrompts.prompt}\n\nIMPORTANT: Return ONLY concise valid JSON for the flagged scenes (short field strings).`,
              systemInstruction: sbPrompts.systemInstruction,
              model: usedSbModel,
              maxOutputTokens: sbRetryCap,
              temperature: 0.2,
              responseMimeType: 'application/json',
              signal: input.signal,
              suppressSwitchToast: input.suppressSwitchToast,
              backupEnabled: false,
              deadline,
              report,
              provider,
              transport: input.transport,
              candidateCount: 1,
              onStatus: (ev) => {
                forwardLlmStatus('plan', 'Planning video', 22, 23, ev);
              },
              callTimeoutMs: 42_000,
              firstTokenTimeoutMs: 22_000,
              idleTimeoutMs: 18_000,
            });
            report.recordCall(
              sbCall.res,
              'code-video-storyboard-repair-retry',
              sbCall.startAbsMs,
              false,
              'Planning video',
              sbRetryCap
            );
            sbJson = JSON.parse(extractJsonObjectText(sbCall.res.text)) as Record<
              string,
              unknown
            >;
          }

          const repairedArr = Array.isArray(sbJson?.scenes) ? sbJson.scenes : [];
          if (repairedArr.length > 0) {
            const repairedNorm = normalizePlannedScenes(
              repairedArr,
              creativePlan.totalDuration,
              analysis.language,
              undefined,
              input.aspect,
              hasUploadedImage
            );
            const byId = new Map(repairedNorm.map((s) => [s.id, s]));
            const mergedScenes = validation.scenes.map((orig) => {
              const rep = byId.get(orig.id);
              if (!rep) return orig;
              return {
                ...orig,
                ...rep,
                start: orig.start,
                end: orig.end,
                ...(orig.beatIds ? { beatIds: orig.beatIds } : {}),
              };
            });

            validation = validateAndFixStoryboard({
              direction: validation.direction,
              scenes: mergedScenes,
              aspect: input.aspect,
              hasUploadedImage,
              uncoveredBeatIds: creativePlan.scriptMap?.coverage?.uncoveredBeatIds,
              recurringSubjects: creativePlan.continuityNotes?.recurringSubjects,
              screenTextPolicy: initialScreenTextPolicy,
            });
            targetedCorrectionUsed = true;
            for (const f of validation.localFixesApplied) {
              if (!allLocalFixes.includes(f)) allLocalFixes.push(f);
            }
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          report.addWarning(
            `Storyboard targeted correction skipped: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }

      const hasSyncTimeline =
        activeTimeline.sentences.length > 0 ||
        activeTimeline.source === 'voice' ||
        resolvedVoiceDuration !== undefined;
      const guardResult = applyDirectorGuard({
        scenes: validation.scenes,
        totalDuration:
          resolvedVoiceDuration !== undefined
            ? resolvedVoiceDuration
            : hasSyncTimeline
              ? activeTimeline.duration
              : creativePlan.totalDuration,
        shortForm: creativePlan.totalDuration <= 90,
        preserveSceneTiming: activeTimeline.sentences.length > 0 || activeTimeline.source === 'voice',
      });

      let guardedScenes = guardResult.scenes;
      if (activeTimeline.sentences.length > 0 || activeTimeline.source === 'voice') {
        const snapRes = snapPlanScenesToTimeline({
          scenes: guardedScenes,
          timeline: activeTimeline,
          toleranceSec: SYNC_TOLERANCE_SEC,
        });
        guardedScenes = snapRes.scenes;
        creativePlan.totalDuration = Number(activeTimeline.duration.toFixed(2));
        for (const scChange of snapRes.changes) {
          guardResult.changes.push(scChange);
        }
        if (snapRes.rejectedBoundaries > 0) {
          report.addWarning(
            `Snapped ${snapRes.rejectedBoundaries} scene boundary(ies) onto VoiceTimeline cuts (<= ${Math.round(SYNC_TOLERANCE_SEC * 1000)}ms contract).`
          );
        }
        const postCheck = runSyncCheck({
          timeline: activeTimeline,
          scenes: guardedScenes,
          toleranceSec: SYNC_TOLERANCE_SEC,
        });
        if (!postCheck.pass) {
          report.addWarning(postCheck.summary);
        }
      }

      const voiceDurationCheck = enforceVoiceDurationCap({
        scenes: guardedScenes,
        plannedDuration: creativePlan.totalDuration,
        voiceDurationSec: resolvedVoiceDuration,
        timeline: activeTimeline,
        maxTailSec: 1.5,
      });
      guardedScenes = voiceDurationCheck.scenes;
      creativePlan.totalDuration = voiceDurationCheck.totalDuration;
      if (voiceDurationCheck.adjusted && voiceDurationCheck.changeLog) {
        guardResult.changes.push(voiceDurationCheck.changeLog);
        report.addWarning(voiceDurationCheck.changeLog);
        console.info(`[Director] ${voiceDurationCheck.changeLog}`);
      }

      const finalScreenTextPolicy = resolveSafeScreenTextPolicy({
        creativeBrief,
        userText: analysis.sourceText,
        analysis,
        scenes: guardedScenes,
      });
      creativePlan.creativeDirection = validation.direction;
      creativePlan.screenTextPolicy = finalScreenTextPolicy;
      creativePlan.scenes = clearSceneScreenText(guardedScenes, finalScreenTextPolicy);
      creativePlan.palette = validation.palette;
      creativePlan.fontFamily = validation.direction.typeSystem.fontFamily;
      creativePlan.visualStyle = validation.direction.artDirection;
      creativePlan.timeline = activeTimeline;

      const effectiveThreeCapability: ThreeCapabilityResult | null =
        input.threeCapability !== undefined
          ? input.threeCapability
          : typeof document === 'undefined'
            ? { supported: false, reason: '3D WebGL is unavailable in headless Node environment.' }
            : await checkThreeCapability().catch(() => null);

      const renderDecision = decideRenderMode({
        brief: creativeBrief,
        videoKind: creativeBrief?.videoKind ?? validation.direction.contentKind,
        subject: creativeBrief?.subject ?? creativePlan.title,
        metaphors: creativeBrief?.metaphors,
        mustShow: creativeBrief?.mustShow,
        userText: analysis.sourceText,
        lookSetting: input.lookSetting ?? 'auto',
        capability: effectiveThreeCapability,
        lowMemory: Boolean(input.lowMemoryHint) || detectDeviceLowMemoryHint(),
        lowEndMode: Boolean(input.lowEndMode),
      });
      resolvedRenderMode = renderDecision.mode;
      renderModeReason = renderDecision.reason;
      creativePlan.renderMode = resolvedRenderMode;

      const synthesizedTreatment: DirectorTreatment = creativePlan.treatment
        ? {
            ...creativePlan.treatment,
            renderMode: resolvedRenderMode,
            whyThisMode: renderModeReason || creativePlan.treatment.whyThisMode,
          }
        : {
            concept: creativePlan.concept || creativeBrief?.coreMessage || creativePlan.title,
            visualMetaphor:
              creativeBrief?.metaphors?.[0] ||
              creativePlan.scenes[0]?.visualConcept ||
              creativePlan.visualStyle,
            look: creativePlan.visualStyle || validation.direction.artDirection,
            renderMode: resolvedRenderMode,
            pacing: validation.direction.pacing.density,
            transitionStyle: creativePlan.scenes[0]?.transition || 'crossfade',
            motionStyle: validation.direction.motionLanguage.feel,
            soundStyle: input.voiceEnabled !== false ? 'voiceover-led' : 'ambient',
            whyThisMode: renderModeReason,
          };
      creativePlan.treatment = synthesizedTreatment;

      if (resolvedRenderMode === '2d') {
        creativePlan = stripPlan3DFieldsFor2D(creativePlan);
      }

      for (const ch of guardResult.changes) {
        if (!allLocalFixes.includes(ch)) allLocalFixes.push(ch);
      }

      if (creativePlan.scriptMap) {
        const visualNeedsSummary: Record<string, number> = {};
        for (const beat of creativePlan.scriptMap.beats) {
          if (beat.visualNeed) {
            visualNeedsSummary[beat.visualNeed] =
              (visualNeedsSummary[beat.visualNeed] ?? 0) + 1;
          }
        }
        if (Object.keys(visualNeedsSummary).length > 0) {
          report.visualNeedsSummary = visualNeedsSummary;
        }
      }

      const planElapsedMs = Math.round(performance.now() - tPlan0);
      report.recordStageTime('plan', planElapsedMs);
      report.planTimeMs = planElapsedMs;
      report.shotsPlannedCount = creativePlan.scenes.length;
      report.shotsKeptCount = creativePlan.scenes.length;
      report.actualDurationSec = creativePlan.totalDuration;
      report.contentKind = validation.direction.contentKind;
      report.directionSummary = `${validation.direction.artDirection} (${validation.direction.motionLanguage.feel}, ${validation.direction.pacing.density})`;
      report.skillUsed = Boolean(validation.direction.skillApplied ?? polishMeta?.applied);
      if (validation.direction.skillConflicts?.length) {
        report.skillConflicts = [...validation.direction.skillConflicts];
      }
      report.diversityScoreBefore = diversityScoreBefore;
      report.diversityScore = validation.diversityAfter.score;
      report.diversityDetail = {
        distinctMotifs: validation.diversityAfter.distinctMotifs,
        distinctMediums: validation.diversityAfter.distinctMediums,
        distinctLayouts: validation.diversityAfter.distinctLayouts,
        maxConsecutiveRepeat: validation.diversityAfter.maxConsecutiveRepeat,
        sceneCount: validation.diversityAfter.sceneCount,
      };
      if (allFindings.length > 0) report.validatorFindings = allFindings;
      if (allLocalFixes.length > 0) report.localFixesApplied = allLocalFixes;
      if (guardResult.changes.length > 0) report.directorGuardChanges = guardResult.changes;
      report.targetedCorrectionUsed = targetedCorrectionUsed;

      directorStageSummaries = buildDirectorStageSummaries({
        creativeBrief,
        analysis,
        totalDuration: creativePlan.totalDuration,
        plan: creativePlan,
        renderMode: resolvedRenderMode,
        polishStatus: 'pending',
      });
      checkpoint.directorNotes = {
        treatment: creativePlan.treatment,
        stageSummaries: { ...directorStageSummaries },
        renderMode: resolvedRenderMode,
        renderModeReason,
      };
      report.renderMode = resolvedRenderMode;
      report.renderModeReason = renderModeReason;
      report.directorNotes = checkpoint.directorNotes;

      checkpoint.modelUsed = modelUsed;
      checkpoint.stages.direct = {
        status: 'COMPLETED',
        attempts: 1,
        completedAt: new Date().toISOString(),
        output: {
          summary: directorStageSummaries.direct || '',
          treatment: creativePlan.treatment,
        },
      };
      checkpoint.stages.storyboard = {
        status: 'COMPLETED',
        attempts: 1,
        completedAt: new Date().toISOString(),
        output: {
          summary: directorStageSummaries.storyboard || '',
          shotCount: creativePlan.scenes.length,
        },
      };
      checkpoint.stages.plan = {
        ...checkpoint.stages.plan,
        status: 'COMPLETED',
        completedAt: new Date().toISOString(),
        error: undefined,
        output: {
          creativePlan,
          modelUsed,
        },
      };
      checkpoint.lastPercent = computeMonotonicPercent(checkpoint.lastPercent, 24);
      await persistCheckpoint();

      emitProgress({
        stage: 'plan',
        directorStage: 'storyboard',
        stageLabel: 'Storyboard ready',
        message: directorStageSummaries.storyboard || `Planned ${creativePlan.scenes.length} shots`,
        percent: 24,
        totalScenes: creativePlan.scenes.length,
        modelUsed,
      });
    }

    // ========================================================================
    // STAGE 4: Build & Verify Executable 2D/3D Video Code (with 3D -> 2D safe fallback)
    // ========================================================================
    const verifyCodeForRenderMode = async (
      rawCode: string,
      targetMode: '2d' | '3d',
      ignorePolicyErrors = false
    ): Promise<{
      ok: boolean;
      code: string;
      errors: string[];
      policyErrors: string[];
      nonPolicyErrors: string[];
      qualityFlags: FrameQualityFlag[];
    }> => {
      if (targetMode === '2d') {
        return validateAndSmokeTest({
          rawCode,
          plan: creativePlan,
          aspect: input.aspect,
          width,
          height,
          fps,
          lowEndMode: Boolean(input.lowEndMode),
          ignorePolicyErrors,
        });
      }

      const screenTextPolicy: ScreenTextPolicy = creativePlan.screenTextPolicy ?? 'none';
      const validation = validateGeneratedVideoCode(
        rawCode,
        ignorePolicyErrors ? undefined : { screenTextPolicy }
      );
      const humanoidWarnings = ignorePolicyErrors ? [] : (validation.humanoidWarnings ?? []);
      const policyErrors = [
        ...(validation.policyErrors ?? []),
        ...humanoidWarnings,
      ];
      const policySet = new Set(policyErrors);
      const nonPolicyValidationErrors = validation.errors.filter((e) => !policySet.has(e));
      const detectedMode = detectVideoCodeMode(validation.sanitizedCode);

      if (!validation.ok || humanoidWarnings.length > 0) {
        const combinedErrors = Array.from(new Set([...validation.errors, ...humanoidWarnings]));
        return {
          ok: false,
          code: validation.sanitizedCode,
          errors: combinedErrors,
          policyErrors,
          nonPolicyErrors: nonPolicyValidationErrors,
          qualityFlags: [],
        };
      }

      for (const w of validation.warnings) {
        report.addWarning(w);
      }

      if (detectedMode !== '3d') {
        const msg = 'Expected 3D setup3D(scene, camera, THREE, api) and update3D(t, state, api) entry points.';
        return {
          ok: false,
          code: validation.sanitizedCode,
          errors: [msg],
          policyErrors: [],
          nonPolicyErrors: [msg],
          qualityFlags: [],
        };
      }

      const contentIssues = checkCodeContentQuality(
        validation.sanitizedCode,
        creativePlan.language
      );
      if (contentIssues.length > 0) {
        return {
          ok: false,
          code: validation.sanitizedCode,
          errors: contentIssues,
          policyErrors: [],
          nonPolicyErrors: contentIssues,
          qualityFlags: [],
        };
      }

      const candidateCodeObj: GeneratedVideoCode = {
        version: 1,
        engine: 'canvas2d-code-v1',
        code: validation.sanitizedCode,
        meta: {
          title: creativePlan.title,
          aspect: input.aspect,
          width,
          height,
          fps,
          totalDuration: creativePlan.totalDuration,
          language: creativePlan.language,
          palette: creativePlan.palette,
          fontFamily: creativePlan.fontFamily,
          renderMode: '3d',
          lowEndMode: Boolean(input.lowEndMode),
          screenTextPolicy,
          ...(creativePlan.timeline ? { timeline: creativePlan.timeline } : {}),
        },
        scenesSummary: creativePlan.scenes.map((s) => ({
          id: s.id,
          label: s.label,
          start: s.start,
          end: s.end,
        })),
        visualPlan: creativePlan.visualStyle,
      };

      const verify3d = await verify3DVideoCode(candidateCodeObj, {
        shots: creativePlan.scenes.map((s) => ({
          start: s.start,
          end: s.end,
          transition: s.transition,
        })),
        worldObjects: creativePlan.world?.objects,
        timeoutMs: 25_000,
      });

      for (const w of verify3d.warnings) {
        report.addWarning(w);
      }

      return {
        ok: verify3d.ok,
        code: validation.sanitizedCode,
        errors: verify3d.errors,
        policyErrors: [],
        nonPolicyErrors: verify3d.errors,
        qualityFlags: [],
      };
    };

    const runBuildAttemptForMode = async (
      buildMode: '2d' | '3d',
      planForBuild: CreativeCodePlan,
      savedRawCode?: string,
      savedStartRepairAttempt = 1,
      savedFailedModels: string[] = []
    ): Promise<{ code: string; modelUsed: string }> => {
      let localRawCode = savedRawCode || '';
      let localModel = modelUsed || input.model || resolvedInitialModel;
      const failedRepairModels = [...savedFailedModels];

      if (!localRawCode.trim()) {
        emitProgress({
          stage: 'scenes',
          directorStage: 'build',
          stageLabel: buildMode === '3d' ? 'Building 3D scenes' : 'Writing video code',
          message:
            buildMode === '3d'
              ? `Writing Three.js 3D scene program (${planForBuild.scenes.length} beats)...`
              : `Writing executable motion code (${planForBuild.scenes.length} beats)...`,
          percent: 24,
          totalScenes: planForBuild.scenes.length,
          modelUsed: localModel,
        });

        const codePrompts =
          buildMode === '3d'
            ? build3DCodeWriterPrompts({
                plan: planForBuild,
                analysis,
                aspect: input.aspect,
                width,
                height,
                fps,
                hasUploadedImage,
                skillDirectionNotes: skillDirectionNotes || undefined,
                creativeBrief,
              })
            : buildCodeWriterPrompts({
                plan: planForBuild,
                analysis,
                aspect: input.aspect,
                width,
                height,
                fps,
                hasUploadedImage,
                skillDirectionNotes: skillDirectionNotes || undefined,
                creativeBrief,
              });

        const writeTimeoutMs =
          analysis.targetSeconds > 60
            ? CODE_VIDEO_STAGE_BUDGET_MS.codeWriteLong
            : CODE_VIDEO_STAGE_BUDGET_MS.codeWriteShort;
        const writeMaxOut = resolveCappedModelOutputTokenLimit(
          localModel,
          availModels,
          8192
        );
        const tWrite0 = performance.now();
        const callLabel = buildMode === '3d' ? 'code-video-write-3d' : 'code-video-write';
        const writeCall = await executeStreamTextCall({
          label: callLabel,
          stage: buildMode === '3d' ? 'Building 3D scenes' : 'Writing video code',
          prompt: codePrompts.prompt,
          systemInstruction: codePrompts.systemInstruction,
          model: localModel,
          maxOutputTokens: writeMaxOut,
          temperature: 0.35,
          responseMimeType: 'text/plain',
          signal: input.signal,
          suppressSwitchToast: input.suppressSwitchToast,
          backupEnabled: input.backupEnabled,
          fallbackOrder: input.fallbackOrder,
          deadline,
          report,
          provider,
          transport: input.transport,
          candidateCount,
          callTimeoutMs: writeTimeoutMs,
          firstTokenTimeoutMs: 55_000,
          idleTimeoutMs: 25_000,
          onStatus: (ev) => {
            forwardLlmStatus(
              'scenes',
              buildMode === '3d' ? 'Building 3D scenes' : 'Writing video code',
              24,
              27,
              ev,
              planForBuild.scenes.length
            );
          },
          onChunk: (textSoFar) => {
            const approxRatio = Math.min(1, textSoFar.length / 6500);
            const pct = Math.min(80, Math.round(24 + approxRatio * 56));
            emitProgress({
              stage: 'scenes',
              directorStage: 'build',
              stageLabel: buildMode === '3d' ? 'Building 3D scenes' : 'Writing video code',
              message:
                buildMode === '3d'
                  ? 'Writing Three.js WebGL scene code...'
                  : 'Writing executable Canvas 2D animation code...',
              percent: pct,
              totalScenes: planForBuild.scenes.length,
              modelUsed: localModel,
            });
          },
        });
        report.recordCall(
          writeCall.res,
          callLabel,
          writeCall.startAbsMs,
          false,
          buildMode === '3d' ? 'Building 3D scenes' : 'Writing video code',
          writeMaxOut
        );
        report.recordStageTime('codeWrite', performance.now() - tWrite0);
        localModel = writeCall.res.modelUsed || localModel;

        localRawCode = writeCall.res.text;
        report.writerCodeChars = stripCodeMarkdownFences(localRawCode).length;
        const truncationInfo = detectTruncatedCodeOutput(
          localRawCode,
          writeCall.res.finishReason
        );
        if (truncationInfo.truncated && !deadline.isExpired(8000)) {
          report.codeTruncationCount = (report.codeTruncationCount ?? 0) + 1;
          report.addWarning(
            `Code output truncated (${truncationInfo.reason}) on ${localModel}; rewriting compactly.`
          );
          const compactAlt = await pickAlternateHealthyModel({
            currentModel: localModel,
            availableModels: input.availableModels ?? opts?.availableModels,
            backupEnabled: input.backupEnabled,
            fallbackOrder: input.fallbackOrder,
            preferLargerOutputThanModel: localModel,
          });
          const availablePool = input.availableModels ?? opts?.availableModels ?? [];
          const currentLimit =
            availablePool.find((m) => normalizeModelId(m.id) === normalizeModelId(localModel))
              ?.outputTokenLimit ?? 8192;
          const altLimit = compactAlt
            ? availablePool.find((m) => normalizeModelId(m.id) === normalizeModelId(compactAlt))
                ?.outputTokenLimit ?? 0
            : 0;
          const compactTargetModel =
            compactAlt && altLimit > currentLimit ? compactAlt : localModel;
          if (compactTargetModel !== localModel) {
            report.usedBackupModelFallback = true;
            report.switchReasons.push(
              `${localModel}: truncated output (${truncationInfo.reason})`
            );
            void logAppError({
              level: 'info',
              source: 'model_health',
              message: `Code writer switched from ${localModel} to ${compactTargetModel} (truncated output)`,
              detail: {
                event: 'model_switch',
                stage: 'scenes',
                fromModel: localModel,
                toModel: compactTargetModel,
                reason: truncationInfo.reason,
              },
            });
            if (!input.suppressSwitchToast) {
              input.onToast?.({
                type: 'warning',
                title: `Switched to ${compactTargetModel} because ${localModel} truncated output`,
                message: truncationInfo.reason,
              });
            }
          }

          const compactMaxOut = resolveCappedModelOutputTokenLimit(
            compactTargetModel,
            availModels,
            8192
          );
          const entrySig =
            buildMode === '3d'
              ? '`setup3D(scene, camera, THREE, api)` and `update3D(t, state, api)`'
              : '`renderFrame(ctx, state, api)`';
          const compactPrompt = `${codePrompts.prompt}\n\nIMPORTANT COMPACTNESS CONSTRAINT:\nThe previous attempt was truncated (${truncationInfo.reason}). Write a cleaner, compact complete program (~180-260 lines max) using small reusable helper functions so the entire ${entrySig} file finishes well within the output token limit.`;
          try {
            const compactCall = await executeStreamTextCall({
              label: `${callLabel}-compact`,
              stage: 'Writing video code',
              prompt: compactPrompt,
              systemInstruction: codePrompts.systemInstruction,
              model: compactTargetModel,
              maxOutputTokens: compactMaxOut,
              temperature: 0.25,
              responseMimeType: 'text/plain',
              signal: input.signal,
              suppressSwitchToast: input.suppressSwitchToast,
              backupEnabled: input.backupEnabled,
              fallbackOrder: input.fallbackOrder,
              deadline,
              report,
              provider,
              transport: input.transport,
              candidateCount,
              onStatus: (ev) => {
                forwardLlmStatus('scenes', 'Writing video code', 78, 80, ev, planForBuild.scenes.length);
              },
              callTimeoutMs: writeTimeoutMs,
              firstTokenTimeoutMs: 45_000,
              idleTimeoutMs: 25_000,
            });
            report.recordCall(
              compactCall.res,
              `${callLabel}-compact`,
              compactCall.startAbsMs,
              false,
              'Writing video code',
              compactMaxOut
            );
            if (compactCall.res.text.trim()) {
              localRawCode = compactCall.res.text;
              report.writerCodeChars = stripCodeMarkdownFences(localRawCode).length;
              localModel = compactCall.res.modelUsed || compactTargetModel;
            }
          } catch (err) {
            if ((err instanceof DOMException && err.name === 'AbortError') || err instanceof LlmAuthError) {
              throw err;
            }
          }
        }

        checkpoint.modelUsed = localModel;
        checkpoint.stages.build.output = {
          workingRawCode: localRawCode,
          repairAttemptsDone: 0,
          failedRepairModels: [],
          modelUsed: localModel,
        };
        checkpoint.lastPercent = computeMonotonicPercent(checkpoint.lastPercent, 82);
        await persistCheckpoint();
      }

      emitProgress({
        stage: 'scenes',
        directorStage: 'build',
        stageLabel: buildMode === '3d' ? 'Verifying 3D scenes' : 'Verifying video code',
        message:
          buildMode === '3d'
            ? 'Verifying 3D geometry, WebGL frame contrast & sandbox safety...'
            : 'Verifying sandbox safety & frame execution...',
        percent: 84,
        totalScenes: planForBuild.scenes.length,
        modelUsed: localModel,
      });

      let currentCheck = await verifyCodeForRenderMode(localRawCode, buildMode);

      for (
        let repairAttempt = savedStartRepairAttempt;
        repairAttempt <= 2 && !currentCheck.ok;
        repairAttempt++
      ) {
        if (deadline.isExpired(4000)) {
          throw new DeadlineExceededError(
            `Time budget reached before repairing generated video code (${currentCheck.errors[0] || 'validation error'}).`,
            {
              stage: 'Repairing video code',
              callLabel: `code-video-repair-${repairAttempt}`,
              elapsedMs: deadline.elapsedMs(),
              waitedMs: report.waitedMs,
              model: localModel,
              modelChain: report.modelChain,
            }
          );
        }

        if (buildMode === '3d') {
          report.threeRepairAttempts = (report.threeRepairAttempts ?? 0) + 1;
        }

        let repairTargetModel = localModel || input.model || resolvedInitialModel;
        if (repairAttempt === 2) {
          const altRepairModel = await pickAlternateHealthyModel({
            currentModel: repairTargetModel,
            excludeModels: failedRepairModels,
            availableModels: input.availableModels ?? opts?.availableModels,
            backupEnabled: input.backupEnabled,
            fallbackOrder: input.fallbackOrder,
          });
          if (altRepairModel && altRepairModel !== repairTargetModel) {
            const prevModel = repairTargetModel;
            const failReason = currentCheck.errors[0] || 'produced invalid video code';
            repairTargetModel = altRepairModel;
            report.usedBackupModelFallback = true;
            report.addWarning(
              `Repair pass 1 on ${prevModel} failed verification; switching pass 2 to ${altRepairModel}.`
            );
            report.switchReasons.push(`${prevModel}: invalid video code (${failReason})`);
            void logAppError({
              level: 'info',
              source: 'model_health',
              message: `Code repair switched from ${prevModel} to ${altRepairModel}`,
              detail: {
                event: 'model_switch',
                stage: 'repair',
                fromModel: prevModel,
                toModel: altRepairModel,
                reason: failReason,
              },
            });
            if (!input.suppressSwitchToast) {
              input.onToast?.({
                type: 'warning',
                title: `Switched to ${altRepairModel} because ${prevModel} produced invalid code`,
                message: failReason,
              });
            }
          }
        }

        const repairPct = 85 + repairAttempt * 2;
        emitProgress({
          stage: 'scenes',
          directorStage: 'build',
          stageLabel: buildMode === '3d' ? 'Repairing 3D code' : 'Repairing video code',
          message: `Fixing generated ${buildMode === '3d' ? '3D ' : ''}video code (pass ${repairAttempt}/2)...`,
          percent: repairPct,
          totalScenes: planForBuild.scenes.length,
          modelUsed: repairTargetModel,
        });

        const repairPrompts =
          buildMode === '3d'
            ? build3DRepairPrompt({
                brokenCode: currentCheck.code || stripCodeMarkdownFences(localRawCode),
                errors: currentCheck.errors,
                plan: planForBuild,
                width,
                height,
                skillDirectionNotes: skillDirectionNotes || undefined,
                creativeBrief,
              })
            : buildRepairPrompt({
                brokenCode: currentCheck.code || stripCodeMarkdownFences(localRawCode),
                errors: currentCheck.errors,
                plan: planForBuild,
                width,
                height,
                skillDirectionNotes: skillDirectionNotes || undefined,
                creativeBrief,
              });

        const repairMaxOut = resolveCappedModelOutputTokenLimit(
          repairTargetModel,
          availModels,
          8192
        );
        const repairLabel =
          buildMode === '3d'
            ? `code-video-repair-3d-${repairAttempt}`
            : `code-video-repair-${repairAttempt}`;
        const repairCall = await executeStreamTextCall({
          label: repairLabel,
          stage: 'Repairing video code',
          prompt: repairPrompts.prompt,
          systemInstruction: repairPrompts.systemInstruction,
          model: repairTargetModel,
          maxOutputTokens: repairMaxOut,
          temperature: 0.2,
          responseMimeType: 'text/plain',
          signal: input.signal,
          suppressSwitchToast: input.suppressSwitchToast,
          backupEnabled: input.backupEnabled,
          fallbackOrder: input.fallbackOrder,
          deadline,
          report,
          provider,
          transport: input.transport,
          candidateCount,
          onStatus: (ev) => {
            forwardLlmStatus(
              'scenes',
              'Repairing video code',
              repairPct,
              repairPct,
              ev,
              planForBuild.scenes.length
            );
          },
          callTimeoutMs: Math.max(85_000, CODE_VIDEO_STAGE_BUDGET_MS.repairAllowance),
          firstTokenTimeoutMs: 40_000,
          idleTimeoutMs: 25_000,
        });
        report.recordCall(
          repairCall.res,
          repairLabel,
          repairCall.startAbsMs,
          false,
          'Repairing video code',
          repairMaxOut
        );
        report.qualityFixes += 1;
        const usedThisRepair = repairCall.res.modelUsed || repairTargetModel;
        localModel = usedThisRepair;
        localRawCode = repairCall.res.text;

        const repairTrunc = detectTruncatedCodeOutput(
          localRawCode,
          repairCall.res.finishReason
        );
        if (repairCall.res.finishReason === 'MAX_TOKENS' && repairTrunc.truncated && !deadline.isExpired(6000)) {
          report.codeTruncationCount = (report.codeTruncationCount ?? 0) + 1;
          const retryRepairCap = resolveCappedModelOutputTokenLimit(
            usedThisRepair,
            availModels,
            8192
          );
          report.addWarning(
            `Repair call on ${usedThisRepair} hit MAX_TOKENS; retrying once with cap=${retryRepairCap}.`
          );
          try {
            const repairRetryCall = await executeStreamTextCall({
              label: `${repairLabel}-retry`,
              stage: 'Repairing video code',
              prompt: `${repairPrompts.prompt}\n\nIMPORTANT COMPACTNESS CONSTRAINT: Keep helper code concise so the complete repaired program fits within ${retryRepairCap} tokens without truncation.`,
              systemInstruction: repairPrompts.systemInstruction,
              model: usedThisRepair,
              maxOutputTokens: retryRepairCap,
              temperature: 0.15,
              responseMimeType: 'text/plain',
              signal: input.signal,
              suppressSwitchToast: input.suppressSwitchToast,
              backupEnabled: false,
              deadline,
              report,
              provider,
              transport: input.transport,
              candidateCount: 1,
              callTimeoutMs: Math.max(85_000, CODE_VIDEO_STAGE_BUDGET_MS.repairAllowance),
              firstTokenTimeoutMs: 40_000,
              idleTimeoutMs: 25_000,
            });
            report.recordCall(
              repairRetryCall.res,
              `${repairLabel}-retry`,
              repairRetryCall.startAbsMs,
              false,
              'Repairing video code',
              retryRepairCap
            );
            if (repairRetryCall.res.text.trim()) {
              localRawCode = repairRetryCall.res.text;
              localModel = repairRetryCall.res.modelUsed || usedThisRepair;
            }
          } catch (err) {
            if ((err instanceof DOMException && err.name === 'AbortError') || err instanceof LlmAuthError) {
              throw err;
            }
          }
        }

        currentCheck = await verifyCodeForRenderMode(localRawCode, buildMode);

        if (!currentCheck.ok) {
          if (currentCheck.nonPolicyErrors.length === 0 && currentCheck.policyErrors.length > 0) {
            const policyWarn = `Accepted video code after 1 repair pass with soft warning: ${currentCheck.policyErrors.join(' | ')}`;
            console.warn(policyWarn);
            report.addWarning(policyWarn);
            currentCheck = { ...currentCheck, ok: true };
            checkpoint.stages.build.output = {
              workingRawCode: localRawCode,
              repairAttemptsDone: repairAttempt,
              failedRepairModels: [...failedRepairModels],
              modelUsed: localModel,
            };
            await persistCheckpoint();
            break;
          }
          failedRepairModels.push(usedThisRepair);
        }

        checkpoint.stages.build.output = {
          workingRawCode: localRawCode,
          repairAttemptsDone: repairAttempt,
          failedRepairModels: [...failedRepairModels],
          modelUsed: localModel,
        };
        await persistCheckpoint();
      }

      if (!currentCheck.ok) {
        checkpoint.stages.build.output = undefined;
        throw new LlmBadResponseError(
          `Generated ${buildMode} video code failed verification: ${currentCheck.errors[0] || 'Invalid video code.'}`,
          {
            model: localModel,
            stage: 'Verifying video code',
            attempts: report.calls,
            modelChain: [...report.modelChain],
            switchReasons: [...report.switchReasons],
          }
        );
      }

      if (buildMode === '2d' && currentCheck.qualityFlags.length > 0 && !deadline.isExpired(6000)) {
        emitProgress({
          stage: 'scenes',
          directorStage: 'build',
          stageLabel: 'Improving visual quality',
          message: `Fixing ${currentCheck.qualityFlags.length} frame quality issue(s)...`,
          percent: 88,
          totalScenes: planForBuild.scenes.length,
          modelUsed: localModel,
        });

        try {
          const qualityTargetModel = localModel || input.model || resolvedInitialModel;
          const qualityPrompts = buildRepairPrompt({
            brokenCode: currentCheck.code,
            errors: currentCheck.qualityFlags.map((f) => `[${f.code}] ${f.message}`),
            plan: planForBuild,
            width,
            height,
            skillDirectionNotes: skillDirectionNotes || undefined,
            creativeBrief,
          });
          const qualityMaxOut = resolveCappedModelOutputTokenLimit(
            qualityTargetModel,
            availModels,
            8192
          );
          const qualityCall = await executeStreamTextCall({
            label: 'code-video-quality-repair',
            stage: 'Improving visual quality',
            prompt: qualityPrompts.prompt,
            systemInstruction: qualityPrompts.systemInstruction,
            model: qualityTargetModel,
            maxOutputTokens: qualityMaxOut,
            temperature: 0.2,
            responseMimeType: 'text/plain',
            signal: input.signal,
            suppressSwitchToast: input.suppressSwitchToast,
            backupEnabled: input.backupEnabled,
            fallbackOrder: input.fallbackOrder,
            deadline,
            report,
            provider,
            transport: input.transport,
            candidateCount,
            callTimeoutMs: Math.max(70_000, CODE_VIDEO_STAGE_BUDGET_MS.repairAllowance),
            firstTokenTimeoutMs: 35_000,
            idleTimeoutMs: 22_000,
          });
          report.recordCall(
            qualityCall.res,
            'code-video-quality-repair',
            qualityCall.startAbsMs,
            false,
            'Improving visual quality',
            qualityMaxOut
          );
          report.qualityFixes += 1;

          const qCheck = validateAndSmokeTest({
            rawCode: qualityCall.res.text,
            plan: planForBuild,
            aspect: input.aspect,
            width,
            height,
            fps,
            lowEndMode: Boolean(input.lowEndMode),
          });
          if (qCheck.ok) {
            currentCheck = qCheck;
            localModel = qualityCall.res.modelUsed || qualityTargetModel;
            if (qCheck.qualityFlags.length > 0) {
              report.addWarning(
                `Frame quality flags remaining after repair: ${qCheck.qualityFlags.map((f) => f.message).join(' | ')}`
              );
            }
          } else {
            report.addWarning(
              `Optional frame quality repair output failed verification (${qCheck.errors[0] || 'invalid'}); kept previous verified code.`
            );
          }
        } catch (err) {
          if ((err instanceof DOMException && err.name === 'AbortError') || err instanceof LlmAuthError) {
            throw err;
          }
          report.addWarning(
            `Optional frame quality repair skipped (${err instanceof Error ? err.message : String(err)}); kept previous verified code.`
          );
        }
      } else if (currentCheck.qualityFlags.length > 0) {
        report.addWarning(
          `Frame quality flags noted: ${currentCheck.qualityFlags.map((f) => f.message).join(' | ')}`
        );
      }

      return { code: currentCheck.code, modelUsed: localModel };
    };

    let finalCode = '';
    const savedVerifiedCode = checkpoint.stages.build.output?.verifiedCode;
    const savedVerifiedMode: '2d' | '3d' =
      savedVerifiedCode && detectVideoCodeMode(savedVerifiedCode) === '3d' ? '3d' : '2d';
    const buildVerifiedDone =
      checkpoint.stages.build.status === 'COMPLETED' &&
      Boolean(savedVerifiedCode) &&
      validateGeneratedVideoCode(savedVerifiedCode!).ok;

    if (buildVerifiedDone && savedVerifiedCode) {
      finalCode = savedVerifiedCode;
      resolvedRenderMode = savedVerifiedMode;
      report.writerCodeChars = finalCode.length;
      modelUsed = input.modelSwitched
        ? resolvedInitialModel
        : checkpoint.stages.build.output?.modelUsed || modelUsed;

      const resumedPct = qualityMode === 'best' ? 90 : 96;
      emitProgress({
        stage: 'scenes',
        directorStage: 'build',
        stageLabel: 'Resuming...',
        message: 'Loaded verified video code...',
        percent: Math.max(checkpoint.lastPercent, resumedPct),
        totalScenes: creativePlan.scenes.length,
        modelUsed,
      });
    } else {
      checkpoint.currentStage = 'build';
      checkpoint.stages.build.status = 'RUNNING';
      checkpoint.stages.build.attempts += 1;
      checkpoint.stages.build.startedAt = new Date().toISOString();
      checkpoint.stages.build.error = undefined;
      await persistCheckpoint();

      const savedBuild = checkpoint.stages.build.output;
      const savedRaw = savedBuild?.workingRawCode;
      const hasResumableRawCode =
        Boolean(savedRaw && savedRaw.trim()) && (savedBuild?.repairAttemptsDone ?? 0) < 2;
      const savedFailedModels: string[] = Array.isArray(savedBuild?.failedRepairModels)
        ? [...savedBuild.failedRepairModels]
        : [];
      if (hasResumableRawCode && !input.modelSwitched && savedBuild?.modelUsed) {
        modelUsed = savedBuild.modelUsed;
      }

      if (resolvedRenderMode === '3d') {
        try {
          const built3D = await runBuildAttemptForMode(
            '3d',
            creativePlan,
            hasResumableRawCode ? savedRaw : undefined,
            hasResumableRawCode ? (savedBuild?.repairAttemptsDone ?? 0) + 1 : 1,
            savedFailedModels
          );
          finalCode = built3D.code;
          modelUsed = built3D.modelUsed;
        } catch (err) {
          if ((err instanceof DOMException && err.name === 'AbortError') || err instanceof LlmAuthError) {
            throw err;
          }
          const reasonMsg = err instanceof Error ? err.message : String(err || '3D build failed');
          threeFallbackUsed = true;
          threeFallbackReason = reasonMsg;
          resolvedRenderMode = '2d';
          renderModeReason = `Used flat 2D fallback after 3D failed: ${reasonMsg}`;
          report.threeFallbackUsed = true;
          report.threeFallbackReason = reasonMsg;
          report.renderMode = '2d';
          report.renderModeReason = renderModeReason;
          report.addWarning(`Used flat 2D for this video (${reasonMsg}).`);
          console.warn(`[Director] 3D fallback to flat 2D: ${reasonMsg}`);

          input.onToast?.({
            type: 'warning',
            title: 'Used flat 2D for this video',
            message: '3D rendering hit an issue, so a crisp flat 2D version was built instead.',
          });

          creativePlan = stripPlan3DFieldsFor2D(creativePlan);
          checkpoint.stages.build.output = undefined;
          await persistCheckpoint();

          const built2DFallback = await runBuildAttemptForMode('2d', creativePlan);
          finalCode = built2DFallback.code;
          modelUsed = built2DFallback.modelUsed;
        }
      } else {
        const built2D = await runBuildAttemptForMode(
          '2d',
          creativePlan,
          hasResumableRawCode ? savedRaw : undefined,
          hasResumableRawCode ? (savedBuild?.repairAttemptsDone ?? 0) + 1 : 1,
          savedFailedModels
        );
        finalCode = built2D.code;
        modelUsed = built2D.modelUsed;
      }

      directorStageSummaries = buildDirectorStageSummaries({
        creativeBrief,
        analysis,
        totalDuration: creativePlan.totalDuration,
        plan: creativePlan,
        renderMode: resolvedRenderMode,
        threeFallbackUsed,
        polishStatus: 'pending',
      });
      checkpoint.directorNotes = {
        treatment: creativePlan.treatment,
        stageSummaries: { ...directorStageSummaries },
        renderMode: resolvedRenderMode,
        renderModeReason,
      };
      report.renderMode = resolvedRenderMode;
      report.renderModeReason = renderModeReason;
      report.directorNotes = checkpoint.directorNotes;

      checkpoint.modelUsed = modelUsed;
      checkpoint.stages.build = {
        ...checkpoint.stages.build,
        status: 'COMPLETED',
        completedAt: new Date().toISOString(),
        error: undefined,
        output: {
          verifiedCode: finalCode,
          modelUsed,
        },
      };
      checkpoint.lastPercent = computeMonotonicPercent(
        checkpoint.lastPercent,
        qualityMode === 'best' ? 90 : 96
      );
      await persistCheckpoint();
    }

    // ========================================================================
    // STAGE 5: Best quality AI visual polish pass
    // ========================================================================
    let polishSkippedReason: string | undefined;

    if (
      checkpoint.stages.polish.status === 'COMPLETED' &&
      checkpoint.stages.polish.output?.finalCode
    ) {
      finalCode = checkpoint.stages.polish.output.finalCode;
      modelUsed = checkpoint.stages.polish.output.modelUsed || modelUsed;
    } else if (qualityMode !== 'best') {
      checkpoint.currentStage = 'polish';
      polishSkippedReason = 'Fast mode skips AI polish pass.';
      checkpoint.stages.polish.status = 'SKIPPED';
      checkpoint.stages.polish.completedAt = new Date().toISOString();
    } else if (deadline.isExpired(15_000)) {
      checkpoint.currentStage = 'polish';
      polishSkippedReason = 'Insufficient time budget remaining for polish pass.';
      report.reviewSkippedReason = polishSkippedReason;
      checkpoint.stages.polish.status = 'SKIPPED';
      checkpoint.stages.polish.completedAt = new Date().toISOString();
    } else {
      checkpoint.currentStage = 'polish';
      checkpoint.stages.polish.status = 'RUNNING';
      checkpoint.stages.polish.attempts += 1;
      checkpoint.stages.polish.startedAt = new Date().toISOString();
      checkpoint.stages.polish.error = undefined;
      await persistCheckpoint();

      emitProgress({
        stage: 'scenes',
        directorStage: 'polish',
        stageLabel: 'Polishing motion',
        message:
          resolvedRenderMode === '3d'
            ? 'Polishing 3D studio lighting, camera flow & transitions...'
            : 'Polishing motion choreography & typography...',
        percent: 92,
        totalScenes: creativePlan.scenes.length,
        modelUsed,
      });

      const polishPrompts =
        resolvedRenderMode === '3d'
          ? build3DBestPolishPrompt({
              code: finalCode,
              plan: creativePlan,
              analysis,
            })
          : buildBestPolishPrompt({
              code: finalCode,
              plan: creativePlan,
              analysis,
            });
      const polishModel = modelUsed || input.model;
      const polishMaxOut = resolveCappedModelOutputTokenLimit(
        polishModel || resolvedInitialModel,
        availModels,
        8192
      );
      const tPol0 = performance.now();
      try {
        const polishCall = await executeStreamTextCall({
          label: resolvedRenderMode === '3d' ? 'code-video-polish-3d' : 'code-video-polish',
          stage: 'Polishing motion',
          prompt: polishPrompts.prompt,
          systemInstruction: polishPrompts.systemInstruction,
          model: polishModel,
          maxOutputTokens: polishMaxOut,
          temperature: 0.25,
          responseMimeType: 'text/plain',
          signal: input.signal,
          suppressSwitchToast: input.suppressSwitchToast,
          backupEnabled: input.backupEnabled,
          fallbackOrder: input.fallbackOrder,
          deadline,
          report,
          provider,
          transport: input.transport,
          candidateCount,
          onStatus: (ev) => {
            forwardLlmStatus('scenes', 'Polishing motion', 92, 92, ev, creativePlan.scenes.length);
          },
          callTimeoutMs: CODE_VIDEO_STAGE_BUDGET_MS.polish,
          firstTokenTimeoutMs: 45_000,
          idleTimeoutMs: 25_000,
        });
        report.recordCall(
          polishCall.res,
          resolvedRenderMode === '3d' ? 'code-video-polish-3d' : 'code-video-polish',
          polishCall.startAbsMs,
          false,
          'Polishing motion',
          polishMaxOut
        );
        report.recordStageTime('polish', performance.now() - tPol0);
        modelUsed = polishCall.res.modelUsed || modelUsed;

        let polishRawText = polishCall.res.text;
        if (polishCall.res.finishReason === 'MAX_TOKENS' && !deadline.isExpired(6000)) {
          report.codeTruncationCount = (report.codeTruncationCount ?? 0) + 1;
          const retryPolishCap = resolveCappedModelOutputTokenLimit(
            modelUsed || resolvedInitialModel,
            availModels,
            8192
          );
          report.addWarning(
            `Polish call on ${modelUsed} hit MAX_TOKENS; retrying once with cap=${retryPolishCap}.`
          );
          try {
            const polishRetryCall = await executeStreamTextCall({
              label: 'code-video-polish-retry',
              stage: 'Polishing motion',
              prompt: `${polishPrompts.prompt}\n\nIMPORTANT COMPACTNESS CONSTRAINT: Keep helper code concise so the complete program fits within ${retryPolishCap} tokens without truncation.`,
              systemInstruction: polishPrompts.systemInstruction,
              model: modelUsed,
              maxOutputTokens: retryPolishCap,
              temperature: 0.2,
              responseMimeType: 'text/plain',
              signal: input.signal,
              suppressSwitchToast: input.suppressSwitchToast,
              backupEnabled: false,
              deadline,
              report,
              provider,
              transport: input.transport,
              candidateCount: 1,
              callTimeoutMs: CODE_VIDEO_STAGE_BUDGET_MS.polish,
              firstTokenTimeoutMs: 45_000,
              idleTimeoutMs: 25_000,
            });
            report.recordCall(
              polishRetryCall.res,
              'code-video-polish-retry',
              polishRetryCall.startAbsMs,
              false,
              'Polishing motion',
              retryPolishCap
            );
            if (polishRetryCall.res.text.trim()) {
              polishRawText = polishRetryCall.res.text;
              modelUsed = polishRetryCall.res.modelUsed || modelUsed;
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
          }
        }

        const polishCheck = await verifyCodeForRenderMode(polishRawText, resolvedRenderMode);
        if (polishCheck.ok) {
          finalCode = polishCheck.code;
          report.qualityFixes += 1;
        } else {
          polishSkippedReason =
            polishCheck.errors[0] || 'Polish output failed verification; kept verified code.';
          report.reviewSkippedReason = polishSkippedReason;
        }
      } catch (err) {
        if ((err instanceof DOMException && err.name === 'AbortError') || err instanceof LlmAuthError) {
          throw err;
        }
        report.recordStageTime('polish', performance.now() - tPol0);
        polishSkippedReason =
          'Optional AI polish pass skipped after temporary slowdown; kept verified video code.';
        report.reviewSkippedReason = polishSkippedReason;
        report.addWarning(polishSkippedReason);
        checkpoint.stages.polish.status = 'SKIPPED';
      }
    }

    if (report.writerCodeChars === undefined) {
      report.writerCodeChars = finalCode.length;
    }
    if (report.codeTruncationCount === undefined) {
      report.codeTruncationCount = 0;
    }

    const finalCodeMode = detectVideoCodeMode(finalCode) === '3d' ? '3d' : '2d';
    resolvedRenderMode = finalCodeMode;

    directorStageSummaries = buildDirectorStageSummaries({
      creativeBrief,
      analysis,
      totalDuration: creativePlan.totalDuration,
      plan: creativePlan,
      renderMode: resolvedRenderMode,
      threeFallbackUsed,
      polishStatus: checkpoint.stages.polish.status === 'SKIPPED' ? 'skipped' : 'polished',
      polishSkippedReason,
    });
    checkpoint.directorNotes = {
      treatment: creativePlan.treatment,
      stageSummaries: { ...directorStageSummaries },
      renderMode: resolvedRenderMode,
      renderModeReason,
    };
    report.renderMode = resolvedRenderMode;
    report.renderModeReason = renderModeReason;
    report.directorNotes = checkpoint.directorNotes;

    const scenesSummary: GeneratedVideoCodeSceneSummary[] = creativePlan.scenes.map((s) => ({
      id: s.id,
      label: s.label,
      start: s.start,
      end: s.end,
    }));

    const videoCode: GeneratedVideoCode = GeneratedVideoCodeSchema.parse({
      version: 1,
      engine: 'canvas2d-code-v1',
      code: finalCode,
      meta: {
        title: creativePlan.title,
        aspect: input.aspect,
        width,
        height,
        fps,
        totalDuration: creativePlan.totalDuration,
        language: creativePlan.language,
        palette: creativePlan.palette,
        fontFamily: creativePlan.fontFamily,
        hasUploadedImage,
        ...(input.uploadedImageId ? { uploadedImageId: input.uploadedImageId } : {}),
        ...(skillLookHint ? { look: skillLookHint } : {}),
        lowEndMode: Boolean(input.lowEndMode),
        renderMode: resolvedRenderMode,
        screenTextPolicy:
          creativePlan.screenTextPolicy ??
          resolveSafeScreenTextPolicy({
            creativeBrief,
            userText: analysis.sourceText,
            analysis,
            scenes: creativePlan.scenes,
          }),
        ...(creativePlan.timeline ? { timeline: creativePlan.timeline } : {}),
      },
      scenesSummary,
      visualPlan: creativePlan.visualStyle,
      createdAt: new Date().toISOString(),
    });

    const usedLook = skillLookHint ?? creativePlan.creativeDirection?.lookId;
    if (usedLook) {
      rememberLookUsed(usedLook);
    }

    checkpoint.stages.polish = {
      ...checkpoint.stages.polish,
      status: checkpoint.stages.polish.status === 'SKIPPED' ? 'SKIPPED' : 'COMPLETED',
      completedAt: new Date().toISOString(),
      error: undefined,
      output: {
        finalCode,
        videoCode,
        modelUsed,
        ...(polishSkippedReason ? { skippedReason: polishSkippedReason } : {}),
      },
    };
    checkpoint.status = 'COMPLETED';
    checkpoint.currentStage = null;
    checkpoint.lastPercent = 100;
    checkpoint.modelUsed = modelUsed;
    checkpoint.completedAt = new Date().toISOString();
    checkpoint.lastError = undefined;
    checkpoint.resultVideoCode = videoCode;
    await persistCheckpoint();

    if (creativePlan.scriptMap) {
      const finalCov = evaluateBeatCoverage({
        scriptMap: creativePlan.scriptMap,
        scenes: creativePlan.scenes,
        generatedCode: finalCode,
      });
      creativePlan.scriptMap.coverage = {
        totalBeats: finalCov.totalBeats,
        coveredBeatIds: finalCov.coveredBeatIds,
        uncoveredBeatIds: finalCov.uncoveredBeatIds,
        beatCoveragePct: finalCov.beatCoveragePct,
        factsCoveredPct: finalCov.factsCoveredPct,
        missingNumbers: finalCov.missingNumbers,
        missingEntities: finalCov.missingEntities,
        repairApplied: Boolean(creativePlan.scriptMap.coverage?.repairApplied),
      };
      report.factsCoveredPct = finalCov.factsCoveredPct;
      report.beatCount = finalCov.totalBeats;
      report.coveredBeatCount = finalCov.coveredBeatIds.length;
      report.uncoveredBeatIds = finalCov.uncoveredBeatIds;
      report.beatCoveragePct = finalCov.beatCoveragePct;
    }

    if (creativePlan.scenes.length > 0) {
      const telemetrySummary = computeSceneTelemetrySummary(creativePlan.scenes, finalCode);
      report.sceneTelemetry = telemetrySummary.sceneTelemetry;
      report.layoutConsecutiveRepeats = telemetrySummary.layoutConsecutiveRepeats;
      report.layoutMaxRepeatStreak = telemetrySummary.layoutMaxRepeatStreak;
      report.opacityOnlyScenesCount = telemetrySummary.opacityOnlyScenesCount;
      report.apiHelpersCalled = telemetrySummary.apiHelpersCalled;
      if (report.planOutputTokens > 0) {
        report.planTokensPerScene = Math.round(report.planOutputTokens / creativePlan.scenes.length);
      }
    }

    report.fallbackUsed = false;
    report.retryWaitExtensionMs = deadline.retryWaitExtensionMs;
    report.deadlineMs = deadline.effectiveBudgetMs();
    const finalReport = report.toReport();
    try {
      const { useAppStore } = await import('@/store/useAppStore');
      useAppStore.getState().setLastGenerationReport(finalReport);
    } catch {
      // Optional store in isolated tests
    }

    emitProgress({
      stage: 'preview',
      directorStage: 'polish',
      stageLabel: 'Ready',
      message: 'Ready!',
      percent: 100,
      totalScenes: scenesSummary.length,
      modelUsed,
    });

    const describeNarrations =
      analysis.inputMode === 'describe'
        ? creativePlan.scenes
            .map((s) => (typeof s.narration === 'string' ? s.narration.trim() : ''))
            .filter(Boolean)
        : [];

    return {
      videoCode,
      plan: {
        title: videoCode.meta.title,
        language: videoCode.meta.language,
        targetDuration: videoCode.meta.totalDuration,
        sceneCount: scenesSummary.length,
        ...(describeNarrations.length > 0 ? { describeNarrations } : {}),
        ...(creativePlan.timeline ? { timeline: creativePlan.timeline } : {}),
        ...(creativeBrief ? { creativeBrief } : {}),
        ...(creativePlan.treatment ? { treatment: creativePlan.treatment } : {}),
        renderMode: resolvedRenderMode,
        directorNotes: checkpoint.directorNotes,
      },
      modelUsed,
      ...(polishMeta ? { polishMeta } : {}),
      checkpoint,
      ...(creativePlan.scriptMap ? { scriptMap: creativePlan.scriptMap } : {}),
      report: finalReport,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      const activeStage = checkpoint.currentStage || findFirstIncompleteStage(checkpoint);
      checkpoint.status = 'CANCELLED';
      if (activeStage && checkpoint.stages[activeStage].status === 'RUNNING') {
        checkpoint.stages[activeStage].status = 'PENDING';
      }
      await persistCheckpoint();
      throw err;
    }

    const failedStage = checkpoint.currentStage || findFirstIncompleteStage(checkpoint) || 'understand';
    const errInfo = classifyRetryableError(err, {
      stage: failedStage,
      model: modelUsed,
      modelChain: [...report.modelChain],
      attempts: report.calls,
    });

    checkpoint.status = 'FAILED';
    checkpoint.stages[failedStage].status = 'FAILED';
    checkpoint.stages[failedStage].error = errInfo;
    checkpoint.lastError = errInfo;
    if (checkpoint.lastPercent >= 100) {
      checkpoint.lastPercent = 95;
    }
    await persistCheckpoint();

    report.recordError(err);
    report.fallbackUsed = false;
    report.retryWaitExtensionMs = deadline.retryWaitExtensionMs;
    report.deadlineMs = deadline.effectiveBudgetMs();
    try {
      const { useAppStore } = await import('@/store/useAppStore');
      useAppStore.getState().setLastGenerationReport(report.toReport());
    } catch {
      // Optional store in isolated tests
    }
    throw err;
  }
}

export async function editGeneratedVideoCode(params: {
  videoCode: GeneratedVideoCode;
  instruction: string;
  model?: string;
  availableModels?: GeminiModel[];
  signal?: AbortSignal;
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
}): Promise<{ videoCode: GeneratedVideoCode; modelUsed: string }> {
  const cleanInstruction = params.instruction.trim();
  if (!cleanInstruction) {
    throw new Error('Enter what you want AI to change.');
  }

  const provider = resolveProvider(params.provider, params.transport);
  const deadline = new GlobalDeadline(110_000);
  const report = new ReportAccumulator();

  const editPrompt = `You are modifying an existing HTML5 Canvas 2D \`renderFrame(ctx, state, api)\` JavaScript program for JEXRA Studio.

User requested change:
"${cleanInstruction}"

Video metadata:
- Title: ${params.videoCode.meta.title}
- Language: ${params.videoCode.meta.language}
- Dimensions: ${params.videoCode.meta.width}x${params.videoCode.meta.height} (${params.videoCode.meta.aspect})
- Duration: ${params.videoCode.meta.totalDuration}s

Rules:
1. Apply ONLY what the user asked for. Keep everything else working smoothly.
2. Keep \`function renderFrame(ctx, state, api)\` deterministic and free of browser/DOM globals (window, document, fetch, eval, Function, constructor, __proto__, localStorage, indexedDB).
3. Return ONLY the complete updated JavaScript code (no markdown fences, no explanation).

Current Code:
${params.videoCode.code}`;

  const availModels = await resolveAvailableModelsPool(params.availableModels);
  const editTargetModel = await provider.resolveModel(params.model);
  const editMaxOut = resolveCappedModelOutputTokenLimit(editTargetModel, availModels, 8192);
  const call = await executeStreamTextCall({
    label: 'code-video-edit',
    stage: 'Editing video code',
    prompt: editPrompt,
    model: params.model,
    maxOutputTokens: editMaxOut,
    temperature: 0.25,
    responseMimeType: 'text/plain',
    signal: params.signal,
    deadline,
    report,
    provider,
    transport: params.transport,
    callTimeoutMs: 80_000,
    firstTokenTimeoutMs: 45_000,
    idleTimeoutMs: 25_000,
  });
  report.recordCall(
    call.res,
    'code-video-edit',
    call.startAbsMs,
    false,
    'Editing video code',
    editMaxOut
  );

  let editedRawCode = call.res.text;
  let editedModelUsed = call.res.modelUsed || editTargetModel;
  if (call.res.finishReason === 'MAX_TOKENS' && !deadline.isExpired(6000)) {
    const retryEditCap = resolveCappedModelOutputTokenLimit(editedModelUsed, availModels, 8192);
    const editRetryCall = await executeStreamTextCall({
      label: 'code-video-edit-retry',
      stage: 'Editing video code',
      prompt: `${editPrompt}\n\nIMPORTANT COMPACTNESS CONSTRAINT: Keep helper code concise so the complete edited renderFrame(ctx, state, api) program fits within ${retryEditCap} tokens without truncation.`,
      model: editedModelUsed,
      maxOutputTokens: retryEditCap,
      temperature: 0.2,
      responseMimeType: 'text/plain',
      signal: params.signal,
      deadline,
      report,
      provider,
      transport: params.transport,
      callTimeoutMs: 80_000,
      firstTokenTimeoutMs: 45_000,
      idleTimeoutMs: 25_000,
    });
    report.recordCall(
      editRetryCall.res,
      'code-video-edit-retry',
      editRetryCall.startAbsMs,
      false,
      'Editing video code',
      retryEditCap
    );
    if (editRetryCall.res.text.trim()) {
      editedRawCode = editRetryCall.res.text;
      editedModelUsed = editRetryCall.res.modelUsed || editedModelUsed;
    }
  }

  const syntheticPlan: CreativeCodePlan = {
    title: params.videoCode.meta.title,
    language: (params.videoCode.meta.language as DetectedLanguage) || 'en',
    totalDuration: params.videoCode.meta.totalDuration,
    palette: params.videoCode.meta.palette,
    fontFamily: params.videoCode.meta.fontFamily,
    visualStyle: params.videoCode.visualPlan || '',
    ...(params.videoCode.meta.screenTextPolicy
      ? { screenTextPolicy: params.videoCode.meta.screenTextPolicy }
      : {}),
    ...(params.videoCode.meta.timeline ? { timeline: params.videoCode.meta.timeline } : {}),
    scenes: params.videoCode.scenesSummary.map((s) => ({
      id: s.id,
      label: s.label,
      start: s.start,
      end: s.end,
      visualConcept: s.label,
      primaryText: '',
      secondaryText: '',
      motif: 'custom',
      transition: 'fade',
    })),
  };

  let check = validateAndSmokeTest({
    rawCode: editedRawCode,
    plan: syntheticPlan,
    aspect: params.videoCode.meta.aspect,
    width: params.videoCode.meta.width,
    height: params.videoCode.meta.height,
    fps: params.videoCode.meta.fps,
    lowEndMode: params.videoCode.meta.lowEndMode,
    ignorePolicyErrors: true,
  });

  if (!check.ok && !deadline.isExpired(4000)) {
    const repairPrompts = buildRepairPrompt({
      brokenCode: check.code || stripCodeMarkdownFences(editedRawCode),
      errors: check.errors,
      plan: syntheticPlan,
      width: params.videoCode.meta.width,
      height: params.videoCode.meta.height,
    });
    const repairModel = editedModelUsed;
    const repairEditMaxOut = resolveCappedModelOutputTokenLimit(repairModel, availModels, 8192);
    const repairCall = await executeStreamTextCall({
      label: 'code-video-edit-repair',
      stage: 'Repairing edited video code',
      prompt: repairPrompts.prompt,
      systemInstruction: repairPrompts.systemInstruction,
      model: repairModel,
      maxOutputTokens: repairEditMaxOut,
      temperature: 0.2,
      responseMimeType: 'text/plain',
      signal: params.signal,
      deadline,
      report,
      provider,
      transport: params.transport,
    });
    report.recordCall(
      repairCall.res,
      'code-video-edit-repair',
      repairCall.startAbsMs,
      false,
      'Repairing edited video code',
      repairEditMaxOut
    );
    let repairRawCode = repairCall.res.text;
    if (repairCall.res.finishReason === 'MAX_TOKENS' && !deadline.isExpired(4000)) {
      const repairUsed = repairCall.res.modelUsed || repairModel;
      const retryCap = resolveCappedModelOutputTokenLimit(repairUsed, availModels, 8192);
      const retryRepairCall = await executeStreamTextCall({
        label: 'code-video-edit-repair-retry',
        stage: 'Repairing edited video code',
        prompt: `${repairPrompts.prompt}\n\nIMPORTANT COMPACTNESS CONSTRAINT: Keep helper code concise so the complete repaired program fits within ${retryCap} tokens.`,
        systemInstruction: repairPrompts.systemInstruction,
        model: repairUsed,
        maxOutputTokens: retryCap,
        temperature: 0.15,
        responseMimeType: 'text/plain',
        signal: params.signal,
        deadline,
        report,
        provider,
        transport: params.transport,
      });
      report.recordCall(
        retryRepairCall.res,
        'code-video-edit-repair-retry',
        retryRepairCall.startAbsMs,
        false,
        'Repairing edited video code',
        retryCap
      );
      if (retryRepairCall.res.text.trim()) {
        repairRawCode = retryRepairCall.res.text;
      }
    }
    check = validateAndSmokeTest({
      rawCode: repairRawCode,
      plan: syntheticPlan,
      aspect: params.videoCode.meta.aspect,
      width: params.videoCode.meta.width,
      height: params.videoCode.meta.height,
      fps: params.videoCode.meta.fps,
      lowEndMode: params.videoCode.meta.lowEndMode,
    });
  }

  if (!check.ok) {
    throw new LlmBadResponseError(
      `AI edit produced invalid video code: ${check.errors[0] || 'Validation failed.'}`,
      { model: call.res.modelUsed }
    );
  }

  return {
    videoCode: {
      ...params.videoCode,
      code: check.code,
    },
    modelUsed: call.res.modelUsed,
  };
}
