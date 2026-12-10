import type { DetectedLanguage } from '@/lib/engine/analysis';
import { estimateTokensForText } from '@/lib/engine/skillDirectorGuards';
import type { GeminiModel, ProjectMode } from '@/lib/types';

export const DEFAULT_MODEL_OUTPUT_TOKEN_LIMIT = 8192;
export const MAX_CODEGEN_OUTPUT_TOKEN_CAP = 32768;

export function extractJsonErrorPosition(message: string): number | undefined {
  if (!message) return undefined;
  const match =
    /(?:at\s+position|position|char(?:acter)?\s+offset)\s+(\d+)/i.exec(message) ??
    /\(line\s+\d+\s+column\s+\d+\s*\((\d+)\)\)/i.exec(message);
  if (!match) return undefined;
  const n = Number.parseInt(match[1], 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function resolveModelOutputTokenLimit(
  modelId?: string,
  availableModels?: GeminiModel[],
  fallback = DEFAULT_MODEL_OUTPUT_TOKEN_LIMIT
): number {
  const cleanTarget = (modelId || '').replace(/^models\//, '').trim().toLowerCase();
  if (cleanTarget && Array.isArray(availableModels) && availableModels.length > 0) {
    const matched = availableModels.find((m) => {
      const idClean = (m.id || '').replace(/^models\//, '').trim().toLowerCase();
      const nameClean = (m.name || '').replace(/^models\//, '').trim().toLowerCase();
      return idClean === cleanTarget || nameClean === cleanTarget;
    });
    if (
      matched &&
      typeof matched.outputTokenLimit === 'number' &&
      Number.isFinite(matched.outputTokenLimit) &&
      matched.outputTokenLimit > 0
    ) {
      return Math.round(matched.outputTokenLimit);
    }
  }
  return fallback;
}

/**
 * Resolves the effective output token ceiling for codegen, repair, polish, edit, and plan retries:
 * - Uses `min(modelOutputTokenLimit, 32768)` when the model limit is known from `availableModels`.
 * - Falls back to `8192` only when the model's limit is unknown.
 */
export function resolveCappedModelOutputTokenLimit(
  modelId?: string,
  availableModels?: GeminiModel[],
  fallback = DEFAULT_MODEL_OUTPUT_TOKEN_LIMIT
): number {
  const cleanTarget = (modelId || '').replace(/^models\//, '').trim().toLowerCase();
  if (cleanTarget && Array.isArray(availableModels) && availableModels.length > 0) {
    const matched = availableModels.find((m) => {
      const idClean = (m.id || '').replace(/^models\//, '').trim().toLowerCase();
      const nameClean = (m.name || '').replace(/^models\//, '').trim().toLowerCase();
      return idClean === cleanTarget || nameClean === cleanTarget;
    });
    if (
      matched &&
      typeof matched.outputTokenLimit === 'number' &&
      Number.isFinite(matched.outputTokenLimit) &&
      matched.outputTokenLimit > 0
    ) {
      return Math.max(256, Math.min(MAX_CODEGEN_OUTPUT_TOKEN_CAP, Math.round(matched.outputTokenLimit)));
    }
  }
  return fallback;
}

function clampToModelLimit(desired: number, modelLimit: number, floor: number): number {
  const safeLimit = Math.max(256, Math.round(modelLimit));
  const target = Math.max(floor, Math.round(desired));
  return Math.min(safeLimit, target);
}

const SAMPLE_SUBJECTS = [
  'motorcycle',
  'fuel pump',
  'laptop',
  'shield',
  'gauge',
  'database',
  'battery',
  'terminal',
] as const;

const SAMPLE_MEDIUMS = [
  'literal_illustration',
  'diagram',
  'chart',
  'ui_demo',
  'metaphor',
  'geometric_motion',
  'mixed',
  'kinetic_type',
] as const;

const SAMPLE_NEEDS = [
  'literal_subject',
  'comparison',
  'chart',
  'ui',
  'metaphor',
  'literal_subject',
  'diagram',
  'text_only',
] as const;

const SAMPLE_LAYOUTS = [
  'centered-hero',
  'stacked-zones',
  'split-vertical',
  'data-stage',
  'rule-of-thirds',
  'poster',
] as const;

const SAMPLE_TRANSITIONS = [
  'crossfade',
  'accent-wipe',
  'slide-left',
  'scale-through',
  'wipe-up',
  'zoom-in',
] as const;

const SAMPLE_CAMERAS = ['push-in', 'pan', 'parallax', 'push-in'] as const;

const SAMPLE_MOTIONS = [
  'fade-rise+float',
  'pop+pulse',
  'slide-left+sway',
  'slide-right+orbit',
] as const;

function sampleLocalizedPhrase(lang: DetectedLanguage, index: number, kind: 'title' | 'secondary' | 'concept'): string {
  if (lang === 'bn') {
    if (kind === 'title') return `মূল ধাপ ${index + 1}: কার্যকরী সমাধান`;
    if (kind === 'secondary') return `প্রতিটি ধাপে স্পষ্ট অগ্রগতি ও ফলাফল ${index + 1} গুণ দ্রুত`;
    return `ভিজ্যুয়াল উপাদান ${index + 1} এবং নির্দেশক সূচক`;
  }
  if (lang === 'hi') {
    if (kind === 'title') return `मुख्य चरण ${index + 1}: स्मार्ट समाधान`;
    if (kind === 'secondary') return `हर चरण में स्पष्ट प्रगति ${index + 1} गुना तेज`;
    return `दृश्य घटक ${index + 1} और संकेतक स्तर`;
  }
  if (lang === 'ar') {
    if (kind === 'title') return `الخطوة الرئيسية ${index + 1}: الحل الذكي`;
    if (kind === 'secondary') return `تقدم واضح أسرع بمقدار ${index + 1} مرات`;
    return `عنصر بصري ${index + 1} ومؤشر تقدم`;
  }
  if (kind === 'title') return `Step ${index + 1}: Real Impact`;
  if (kind === 'secondary') {
    return `Measurable throughput gain of ${12 + index * 4}% at this stage`;
  }
  return `Hero visual ${index + 1} with live metric badge`;
}

const SAMPLE_BEATS = [
  'hook',
  'setup',
  'escalation',
  'pivot',
  'reveal',
  'payoff',
] as const;

const SAMPLE_SHOT_SIZES = [
  'wide',
  'medium',
  'close',
  'insert',
  'extreme-close',
] as const;

const SAMPLE_SHOT_MOVES = [
  'push-in',
  'pan-right',
  'creep',
  'pull-out',
  'pan-left',
] as const;

const SAMPLE_MOODS = ['night', 'day', 'golden', 'calm'] as const;

/**
 * Generates a realistic CreativeCodePlan JSON payload matching `buildDirectorPlanPrompts`
 * so we can measure token requirements accurately before calling Gemini.
 */
export function generateRealisticSamplePlanJson(opts: {
  sceneCount: number;
  isScriptMode?: boolean;
  hasSharedDirection?: boolean;
  language?: DetectedLanguage;
  compact?: boolean;
}): string {
  const sceneCount = Math.max(1, Math.round(opts.sceneCount));
  const lang: DetectedLanguage = opts.language ?? 'en';
  const totalDuration = Number((sceneCount * 3.8).toFixed(1));
  const segDur = Number((totalDuration / sceneCount).toFixed(2));
  const compact = Boolean(opts.compact);

  const scenes = Array.from({ length: sceneCount }, (_, i) => {
    const start = Number((i * segDur).toFixed(2));
    const end = i === sceneCount - 1 ? totalDuration : Number(((i + 1) * segDur).toFixed(2));
    const subject = SAMPLE_SUBJECTS[i % SAMPLE_SUBJECTS.length];
    const transIn = SAMPLE_TRANSITIONS[i % SAMPLE_TRANSITIONS.length];
    const transOut = SAMPLE_TRANSITIONS[(i + 1) % SAMPLE_TRANSITIONS.length];
    const layout = SAMPLE_LAYOUTS[i % SAMPLE_LAYOUTS.length];
    const camera = SAMPLE_CAMERAS[i % SAMPLE_CAMERAS.length];
    const motion = SAMPLE_MOTIONS[i % SAMPLE_MOTIONS.length];
    const visual = `Animated ${subject} with glow`;
    const beat = i === 0 ? 'hook' : i === sceneCount - 1 ? 'payoff' : SAMPLE_BEATS[i % SAMPLE_BEATS.length];
    const shot = {
      size: SAMPLE_SHOT_SIZES[i % SAMPLE_SHOT_SIZES.length],
      move: SAMPLE_SHOT_MOVES[i % SAMPLE_SHOT_MOVES.length],
    };
    const mood = SAMPLE_MOODS[0];

    if (compact) {
      return {
        id: `scene_${i + 1}`,
        label: `Beat ${i + 1}`,
        start,
        end,
        ...(opts.isScriptMode
          ? { beatIds: [`b${i + 1}`] }
          : { narration: sampleLocalizedPhrase(lang, i, 'secondary') }),
        beat,
        shot,
        mood,
        visualConcept: sampleLocalizedPhrase(lang, i, 'concept'),
        primaryText: sampleLocalizedPhrase(lang, i, 'title'),
        secondaryText: sampleLocalizedPhrase(lang, i, 'secondary'),
        motif: `motif-${i % 5}`,
        layout,
        camera,
        transition: transIn,
        transitionIn: transIn,
        transitionOut: transOut,
        motion,
        mainSubject: subject,
        visualNeed: SAMPLE_NEEDS[i % SAMPLE_NEEDS.length],
        visual,
      };
    }

    return {
      id: `scene_${i + 1}`,
      label: `Scene ${i + 1}`,
      start,
      end,
      ...(opts.isScriptMode
        ? { beatIds: [`b${i + 1}`] }
        : { narration: sampleLocalizedPhrase(lang, i, 'secondary') }),
      beat,
      shot,
      focus: `Bright glowing ${subject} center frame action`,
      mood,
      cast: ['Maya', 'Kai'],
      visualConcept: sampleLocalizedPhrase(lang, i, 'concept'),
      primaryText: sampleLocalizedPhrase(lang, i, 'title'),
      secondaryText: sampleLocalizedPhrase(lang, i, 'secondary'),
      motif: `motif-${i % 6}`,
      layout,
      camera,
      transition: transIn,
      transitionIn: transIn,
      transitionOut: transOut,
      motion,
      mainSubject: subject,
      emphasisTarget: `${12 + i * 4}%`,
      visualNeed: SAMPLE_NEEDS[i % SAMPLE_NEEDS.length],
      visualMedium: SAMPLE_MEDIUMS[i % SAMPLE_MEDIUMS.length],
      visual,
      complexity: i === 0 || i === sceneCount - 1 ? 'high' : i % 2 === 0 ? 'medium' : 'low',
    };
  });

  const payload: Record<string, unknown> = {
    title: sampleLocalizedPhrase(lang, 0, 'title'),
    language: lang,
    totalDuration,
    palette: ['#0b1020', '#171f36', '#38bdf8', '#f59e0b', '#f8fafc', '#94a3b8'],
    fontFamily:
      lang === 'bn'
        ? 'Noto Sans Bengali'
        : lang === 'hi'
          ? 'Noto Sans Devanagari'
          : lang === 'ar'
            ? 'Noto Naskh Arabic'
            : 'Inter',
    visualStyle: 'Editorial dark vector motion graphics',
    ...(compact
      ? {}
      : {
          concept:
            'High-contrast dark studio workshop where calibrated energy gauges trace steady progress.',
          cast: [
            {
              name: 'Maya',
              skin: '#E0AC69',
              hair: '#2D241E',
              top: '#38BDF8',
              bottom: '#1E293B',
              trait: 'curious engineer in blue jacket',
            },
            {
              name: 'Kai',
              skin: '#C68642',
              hair: '#18181B',
              top: '#F59E0B',
              bottom: '#0F172A',
              trait: 'focused analyst holding tablet',
            },
            {
              name: 'Nadia',
              skin: '#F1C27D',
              hair: '#451A03',
              top: '#10B981',
              bottom: '#334155',
              trait: 'calm lead monitoring grid status',
            },
          ],
        }),
    ...(opts.hasSharedDirection
      ? {}
      : {
          creativeDirection: {
            contentKind: 'tech',
            artDirection: 'Modern high-contrast editorial explainer with vector illustrations',
            paletteRoles: {
              background: '#0b1020',
              backgroundAlt: '#171f36',
              surface: '#1e293b',
              accent: '#38bdf8',
              accent2: '#f59e0b',
              text: '#f8fafc',
              muted: '#94a3b8',
            },
            typeSystem: {
              fontFamily: 'Inter',
              headlineWeight: 800,
              bodyWeight: 500,
              headlineFloorRatio: 0.072,
              bodyFloorRatio: 0.042,
              captionFloorRatio: 0.032,
              numberTreatment: 'tabular high-contrast accent numerals',
              keywordEmphasis: 'bright accent underline or subtle tint highlight',
            },
            motionLanguage: {
              feel: 'editorial',
              easingFamily: 'easeOutCubic',
              movementCadence: 'crisp entrance settle then calm reading hold',
            },
            pacing: {
              hookLengthSec: 3.2,
              avgSceneLengthSec: 3.8,
              density: 'balanced',
            },
            transitionVocabulary: ['crossfade', 'accent-wipe', 'slide-left', 'scale-through'],
            complexityBudget: 'medium',
          },
        }),
    continuityNotes: {
      recurringSubjects: ['motorcycle', 'gauge', 'laptop'],
      palette: ['#0b1020', '#171f36', '#38bdf8', '#f59e0b', '#f8fafc', '#94a3b8'],
      naming: { primaryMetric: 'Throughput Gain' },
      visualStyle: 'Editorial dark vector motion',
      tone: 'Clear, authoritative, engaging',
    },
    scenes,
  };

  return JSON.stringify(payload);
}

export interface PlanTokenMeasurement {
  headerTokens: number;
  tokensPerScene: number;
  bySceneCount: Record<number, { chars: number; tokens: number }>;
}

const measurementCache = new Map<string, PlanTokenMeasurement>();

/**
 * Measures output tokens across scene counts (default N = 6, 8, 12, 16) using realistic
 * plan JSON samples and fits headerTokens + tokensPerScene * N cleanly.
 */
export function measurePlanOutputTokens(opts?: {
  sceneCounts?: number[];
  isScriptMode?: boolean;
  hasSharedDirection?: boolean;
  language?: DetectedLanguage;
  compact?: boolean;
}): PlanTokenMeasurement {
  const counts = (opts?.sceneCounts && opts.sceneCounts.length > 0 ? opts.sceneCounts : [6, 8, 12, 16])
    .slice()
    .sort((a, b) => a - b);
  const key = `${counts.join(',')}|${Boolean(opts?.isScriptMode)}|${Boolean(opts?.hasSharedDirection)}|${opts?.language ?? 'en'}|${Boolean(opts?.compact)}`;
  const cached = measurementCache.get(key);
  if (cached) return cached;

  const bySceneCount: Record<number, { chars: number; tokens: number }> = {};
  for (const n of counts) {
    const sampleJson = generateRealisticSamplePlanJson({
      sceneCount: n,
      isScriptMode: opts?.isScriptMode,
      hasSharedDirection: opts?.hasSharedDirection,
      language: opts?.language,
      compact: opts?.compact,
    });
    bySceneCount[n] = {
      chars: sampleJson.length,
      tokens: estimateTokensForText(sampleJson),
    };
  }

  let tokensPerScene: number;
  let headerTokens: number;
  if (counts.length >= 2) {
    const firstN = counts[0];
    const lastN = counts[counts.length - 1];
    const firstT = bySceneCount[firstN].tokens;
    const lastT = bySceneCount[lastN].tokens;
    tokensPerScene = Math.max(1, Math.ceil((lastT - firstT) / Math.max(1, lastN - firstN)));
    headerTokens = Math.max(0, Math.round(firstT - tokensPerScene * firstN));
  } else {
    const onlyN = counts[0];
    const onlyT = bySceneCount[onlyN].tokens;
    tokensPerScene = Math.max(1, Math.ceil((onlyT * 0.85) / Math.max(1, onlyN)));
    headerTokens = Math.max(0, onlyT - tokensPerScene * onlyN);
  }

  const res: PlanTokenMeasurement = {
    headerTokens,
    tokensPerScene,
    bySceneCount,
  };
  measurementCache.set(key, res);
  return res;
}

export function computePlanMaxOutputTokens(params: {
  sceneCount: number;
  isScriptMode?: boolean;
  hasSharedDirection?: boolean;
  language?: DetectedLanguage;
  modelId?: string;
  availableModels?: GeminiModel[];
  compact?: boolean;
  retryAttempt?: boolean;
}): number {
  const modelLimit = resolveCappedModelOutputTokenLimit(params.modelId, params.availableModels);
  const measured = measurePlanOutputTokens({
    isScriptMode: params.isScriptMode,
    hasSharedDirection: params.hasSharedDirection,
    language: params.language,
    compact: params.compact,
  });

  const safeScenes = Math.max(1, Math.round(params.sceneCount));
  const rawNeeded = measured.headerTokens + safeScenes * measured.tokensPerScene;
  const margin = params.retryAttempt ? 1.55 : 1.35;
  const floor = params.compact ? 1800 : 2400;

  return clampToModelLimit(Math.ceil(rawNeeded * margin), modelLimit, floor);
}

export function computePlanRetryMaxOutputTokens(params: {
  previousMaxOutputTokens: number;
  sceneCount: number;
  isScriptMode?: boolean;
  hasSharedDirection?: boolean;
  language?: DetectedLanguage;
  modelId?: string;
  availableModels?: GeminiModel[];
  hitMaxTokens?: boolean;
}): number {
  const modelLimit = resolveCappedModelOutputTokenLimit(params.modelId, params.availableModels);
  const boostedFull = computePlanMaxOutputTokens({
    ...params,
    compact: false,
    retryAttempt: true,
  });
  if (params.hitMaxTokens) {
    return Math.min(modelLimit, Math.max(1800, modelLimit));
  }
  const bumped = Math.max(
    boostedFull,
    params.previousMaxOutputTokens + 1500,
    Math.round(params.previousMaxOutputTokens * 1.5)
  );
  return Math.min(modelLimit, Math.max(1800, bumped));
}

export function computeCoverageRepairMaxOutputTokens(params: {
  uncoveredBeatCount: number;
  language?: DetectedLanguage;
  modelId?: string;
  availableModels?: GeminiModel[];
  retry?: boolean;
}): number {
  const modelLimit = resolveModelOutputTokenLimit(params.modelId, params.availableModels);
  const count = Math.max(1, Math.round(params.uncoveredBeatCount));
  const perBeat = params.language && params.language !== 'en' ? 420 : 280;
  const base = 600 + count * perBeat;
  const scaled = Math.ceil(base * (params.retry ? 1.6 : 1.3));
  return clampToModelLimit(scaled, modelLimit, 2000);
}

export function computeStoryboardRepairMaxOutputTokens(params: {
  flaggedSceneCount: number;
  language?: DetectedLanguage;
  modelId?: string;
  availableModels?: GeminiModel[];
  retry?: boolean;
}): number {
  const modelLimit = resolveModelOutputTokenLimit(params.modelId, params.availableModels);
  const count = Math.max(1, Math.round(params.flaggedSceneCount));
  const perScene = params.language && params.language !== 'en' ? 460 : 340;
  const base = 500 + count * perScene;
  const scaled = Math.ceil(base * (params.retry ? 1.6 : 1.3));
  return clampToModelLimit(scaled, modelLimit, 2000);
}

export function computeSkillSelectMaxOutputTokens(params: {
  maxSections?: number;
  modelId?: string;
  availableModels?: GeminiModel[];
  retry?: boolean;
}): number {
  const modelLimit = resolveModelOutputTokenLimit(params.modelId, params.availableModels);
  const sections = Math.max(4, params.maxSections ?? 8);
  const desired = Math.ceil((450 + sections * 45) * (params.retry ? 1.8 : 1.25));
  return clampToModelLimit(desired, modelLimit, 768);
}

export function computeSkillApplyMaxOutputTokens(params: {
  sourceText: string;
  mode?: ProjectMode;
  language?: DetectedLanguage;
  modelId?: string;
  availableModels?: GeminiModel[];
  retry?: boolean;
}): number {
  const modelLimit = resolveModelOutputTokenLimit(params.modelId, params.availableModels);
  const inputTokens = estimateTokensForText(params.sourceText || '');
  // Skill apply returns polishedText (in script/describe modes it can be >= inputTokens) + direction metadata JSON
  const multiplier = params.mode === 'script' ? 1.45 : 1.65;
  const overhead = params.language && params.language !== 'en' ? 950 : 750;
  const base = Math.ceil(inputTokens * multiplier + overhead);
  const scaled = params.retry ? Math.ceil(base * 1.45) : base;
  return clampToModelLimit(scaled, modelLimit, 2048);
}

export function computeReviewCritiqueMaxOutputTokens(params: {
  shotCount: number;
  modelId?: string;
  availableModels?: GeminiModel[];
  retry?: boolean;
}): number {
  const modelLimit = resolveModelOutputTokenLimit(params.modelId, params.availableModels);
  const shots = Math.max(1, Math.round(params.shotCount));
  const base = 400 + shots * 95;
  const scaled = Math.ceil(base * (params.retry ? 1.65 : 1.3));
  return clampToModelLimit(scaled, modelLimit, 1200);
}

export function computeReviewRewriteMaxOutputTokens(params: {
  flaggedCount: number;
  modelId?: string;
  availableModels?: GeminiModel[];
  retry?: boolean;
}): number {
  const modelLimit = resolveModelOutputTokenLimit(params.modelId, params.availableModels);
  const count = Math.max(1, Math.round(params.flaggedCount));
  const base = 700 + count * 520;
  const scaled = Math.ceil(base * (params.retry ? 1.6 : 1.3));
  return clampToModelLimit(scaled, modelLimit, 1600);
}
