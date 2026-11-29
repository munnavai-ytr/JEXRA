import { z } from 'zod';
import { callGemini, CallGeminiResult } from './gemini';
import { CharacterSpec } from '@/lib/characters';
import { assembleWithEditor, DirectorPlannedShot } from '@/lib/director/editor';
import {
  DirectorLookId,
  getLook,
  looksForPrompt,
  paletteForKit,
  resolveLookId,
} from '@/lib/director/looks';
import { runQualityCheck } from '@/lib/director/quality';
import {
  adaptSlotsForShot,
  catalogForPrompt,
  getShot,
  getShotId,
} from '@/lib/director/shotLibrary';
import {
  AnimationPresetSchema,
  CameraKeyframeSchema,
  EasingTypeSchema,
  getDimensionsForAspect,
  normalizeAndClampScene,
  SceneBackgroundSchema,
  SceneDocument,
  SceneDocumentSchema,
  SceneItem,
  SceneLayer,
  SceneLayerSchema,
} from '@/lib/sceneSchema';
import { sanitizeSetName, SetName } from '@/lib/sets';
import { getStyleById, StylePalette, VideoPace, VideoStyleId } from '@/lib/styles';
import { validateCastSpecs } from '@/lib/templates/character2d';
import {
  AspectRatio,
  DurationPreset,
  GenerationReport,
  ProjectMode,
  ToastItem,
  VideoResolution,
} from '@/lib/types';

export type GenerationStage = 'idle' | 'plan' | 'scenes' | 'preview' | 'error';

export interface GenerationProgress {
  stage: GenerationStage;
  message: string;
  percent: number;
  modelUsed?: string;
  repairAttempt?: number;
  resolvedStyleName?: string;
  cast?: CharacterSpec[];
}

export interface GenerateDirectorInput {
  title: string;
  mode: ProjectMode;
  promptText: string;
  scriptText: string;
  uploadedFileName: string;
  uploadedFileType: 'text' | 'image' | null;
  uploadedImageId: string;
  uploadedTextContent: string;
  aspect: AspectRatio;
  duration: DurationPreset;
  customDurationSeconds: number;
  resolution: VideoResolution;
  style?: VideoStyleId;
  paletteId?: string;
  pace?: VideoPace;
  wantNarration?: boolean;
  model?: string;
  signal?: AbortSignal;
  onProgress?: (progress: GenerationProgress) => void;
  onToast?: (toast: Omit<ToastItem, 'id'>) => void;
}

export interface VideoPlan {
  title: string;
  language: string;
  resolvedStyle: VideoStyleId;
  totalDuration: number;
  palette: string[];
  cast?: CharacterSpec[];
  beats: { template: string; idea: string; set?: SetName }[];
}

export interface InputAnalysis {
  sourceText: string;
  language: string;
  isScript: boolean;
  targetSeconds: number;
  shotCount: number;
}

const CUSTOM_ALLOWED_TYPES = new Set(['text', 'shape', 'icon', 'path']);

const CustomLayerInputSchema = SceneLayerSchema.extend({
  type: z.enum(['text', 'shape', 'icon', 'path']),
  id: z.string().optional(),
  x: z.number().default(0.5),
  y: z.number().default(0.5),
  start: z.number().optional(),
  animations: z
    .array(
      z.object({
        preset: AnimationPresetSchema,
        start: z.number().min(0).default(0),
        duration: z.number().min(0.05).default(0.55),
        easing: EasingTypeSchema.default('easeOut'),
      })
    )
    .optional(),
});

const CustomShotContentSchema = z.object({
  background: SceneBackgroundSchema.optional(),
  camera: z.array(CameraKeyframeSchema).optional(),
  layers: z.array(CustomLayerInputSchema).min(1).max(16),
});

const BlueprintShotSchema = z.object({
  k: z.string().min(1),
  s: z.record(z.string(), z.unknown()).optional(),
  c: z.unknown().optional(),
  n: z.string().optional(),
  set: z.string().optional(),
});

const BlueprintResponseSchema = z.object({
  t: z.string().optional(),
  lang: z.string().optional(),
  look: z.string().optional(),
  cast: z.array(z.unknown()).optional(),
  shots: z.array(BlueprintShotSchema).min(1),
});

const OutlineResponseSchema = z.object({
  t: z.string().optional(),
  lang: z.string().optional(),
  look: z.string().optional(),
  cast: z.array(z.unknown()).optional(),
  sections: z
    .array(
      z.object({
        title: z.string().min(1),
        seconds: z.number().min(8).max(60),
      })
    )
    .min(2)
    .max(12),
});

const ChunkResponseSchema = z.object({
  shots: z.array(BlueprintShotSchema).min(1),
});

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function detectLanguageCode(text: string): string {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  return 'en';
}

export function analyzeInput(input: GenerateDirectorInput): InputAnalysis {
  const rawPrompt = input.promptText.trim();
  const rawScript = input.scriptText.trim();
  const rawUpload = input.uploadedTextContent.trim();

  const sourceText =
    input.mode === 'script'
      ? rawScript || rawPrompt || rawUpload
      : input.mode === 'upload' && input.uploadedFileType === 'text'
        ? rawUpload || rawPrompt || rawScript
        : rawPrompt ||
          rawScript ||
          rawUpload ||
          (input.uploadedImageId
            ? `Visual story built around uploaded reference image "${input.uploadedFileName || 'reference'}".`
            : '');

  const language = detectLanguageCode(sourceText);
  const sentenceBreaks = sourceText.match(/[.!?।؟\n]+/g)?.length ?? 0;
  const isScript =
    input.mode === 'script' ||
    input.uploadedFileType === 'text' ||
    (sourceText.length >= 180 && sentenceBreaks >= 3);

  const words = sourceText.split(/\s+/).filter(Boolean).length;

  let targetSeconds = 45;
  switch (input.duration) {
    case '15s':
      targetSeconds = 15;
      break;
    case '30s':
      targetSeconds = 30;
      break;
    case '60s':
      targetSeconds = 60;
      break;
    case 'custom':
      targetSeconds = clamp(Math.round(input.customDurationSeconds || 45), 10, 180);
      break;
    case 'auto':
    default:
      targetSeconds = isScript
        ? clamp(Math.round(words / (language === 'bn' ? 2.2 : 2.5)), 15, 180)
        : 45;
      break;
  }

  const shotCount = clamp(Math.round(targetSeconds / 4), 4, 45);
  return { sourceText, language, isScript, targetSeconds, shotCount };
}

function accumulateUsage(
  raw: unknown,
  totals: { promptTokens: number; outputTokens: number; totalTokens: number }
) {
  if (!raw || typeof raw !== 'object') return;
  const usage = (raw as { usageMetadata?: Record<string, unknown> }).usageMetadata;
  if (!usage) return;
  const p = Number(usage.promptTokenCount ?? 0);
  const c = Number(usage.candidatesTokenCount ?? 0);
  const t = Number(usage.totalTokenCount ?? p + c);
  if (Number.isFinite(p)) totals.promptTokens += p;
  if (Number.isFinite(c)) totals.outputTokens += c;
  if (Number.isFinite(t)) totals.totalTokens += t;
}

const CUSTOM_SHOT_CHEAT_SHEET = `CUSTOM SHOT SPEC (k="custom", optional max 30% of shots for bespoke visuals/diagrams/scenes):
c = {
  "background": { "type": "solid"|"gradient", "colors": [hex, hex], "pattern"?: "dots"|"grid"|"paper"|"board", "vignette"?: true },
  "camera"?: [{ "t": 0, "zoom": 1, "cx": 0.5, "cy": 0.5 }, { "t": 3, "zoom": 1.07, "cx": 0.5, "cy": 0.48 }],
  "layers": [ // MAX 12 layers; allowed types: "text"|"shape"|"icon"|"path"; MAX 6 "path" layers
    { "type": "shape", "shape": "roundRect"|"circle"|"rect", "x": 0.5, "y": 0.5, "w": 0.82, "h": 0.34, "fill": hex, "radius": 24, "animations": [{"preset": "popIn", "start": 0, "duration": 0.45}] },
    { "type": "path", "d": "SVG path in 0..100 viewBox", "viewBox": "0 0 100 100", "x": 0.5, "y": 0.36, "size": 160, "stroke": hex, "strokeWidth": 3, "fill"?: hex, "animations": [{"preset": "drawOn", "start": 0.1, "duration": 1.0}] },
    { "type": "icon", "name": "sparkles"|"bulb"|"chart"|"clock"|"check"|"target", "x": 0.5, "y": 0.3, "size": 72, "color": hex, "animations": [{"preset": "popIn", "start": 0.1, "duration": 0.4}] },
    { "type": "text", "text": "crisp headline", "x": 0.5, "y": 0.62, "fontSize": 52, "fontWeight": 700, "color": hex, "maxWidth": 0.84, "align": "center", "animations": [{"preset": "slideUp", "start": 0.2, "duration": 0.5}] }
  ]
}`;

function buildDirectorSystemPrompt(params: {
  language: string;
  isScript: boolean;
  wantNarration: boolean;
  aspect: AspectRatio;
  includeLookAndCast: boolean;
}): string {
  const narrationRule = params.wantNarration
    ? '- Include concise "n" (short voice-over sentence) on each shot.'
    : '- Omit "n" completely (keep JSON compact).';

  const topFields = params.includeLookAndCast
    ? `Output ONLY valid JSON:
{
  "t": "Short video title",
  "lang": "${params.language}",
  "look": "midnight"|"warm-paper"|"fresh-day"|"bold",
  "cast"?: [{ "id": "c1", "name": "...", "age": "child"|"adult"|"elder", "gender": "male"|"female", "skin": 1..6, "hair": "short"|"long"|"bun"|"curly"|"bald", "hairColor": "black"|"brown"|"gray"|"white"|"red"|"blonde", "beard": "none"|"short"|"full", "headwear": "none"|"cap"|"turban"|"scarf"|"hat", "outfit": "tunic"|"shirt"|"dress"|"robe"|"suit", "topColor": "#hex", "bottomColor": "#hex" }],
  "shots": [ { "k": "<kit>.<template>"|"custom", "s"?: { ... }, "c"?: { ... }${params.wantNarration ? ', "n"?: "..."' : ''} } ]
}`
    : `Output ONLY valid JSON:
{
  "shots": [ { "k": "<kit>.<template>"|"custom", "s"?: { ... }, "c"?: { ... }${params.wantNarration ? ', "n"?: "..."' : ''} } ]
}`;

  return `You are JEXRA's AI Video Director (director + scriptwriter + storyboard artist + editor).
Build ONE cohesive ${params.aspect} video that MIXES shots across different kits for visual variety (kinetic, infographic, lineart, whiteboard, screencast, character, plus optional custom).
NEVER use the same shot twice in a row or the same kit 3 times in a row.

${topFields}

LOOKS (pick ONE that fits the topic mood):
${looksForPrompt()}

${catalogForPrompt()}

${CUSTOM_SHOT_CHEAT_SHEET}

RULES:
- Language: "${params.language}" — write ALL text slots in this exact language. For Bengali ("bn"), use natural crisp Bengali with NO emojis inside text.
- Use **double asterisks** around 1-2 focal words in kinetic/infographic/lineart/whiteboard headlines.
- If using any "character.*" shot, define 1-3 characters in "cast" with distinct colors and reference their exact "id" in character slots.
- Use "custom" sparingly (<= 25% of shots) only when bespoke composition shines; prefer library shots for clean speed.
- ${
    params.isScript
      ? 'Script provided: cover the script faithfully in order across the shots without inventing unrelated claims.'
      : 'Idea provided: craft a gripping hook, clear progression, visual variety, and satisfying closing.'
  }
${narrationRule}`;
}

function extractCustomTextFallback(cRaw: unknown, fallback: string): string {
  if (cRaw && typeof cRaw === 'object') {
    const layers = (cRaw as { layers?: unknown[] }).layers;
    if (Array.isArray(layers)) {
      const texts: string[] = [];
      for (const l of layers) {
        if (l && typeof l === 'object' && typeof (l as { text?: unknown }).text === 'string') {
          texts.push(String((l as { text: string }).text).trim());
        }
      }
      if (texts.length > 0) return texts.join(' — ').slice(0, 110);
    }
  }
  return fallback;
}

function buildCustomSceneFromRaw(
  rawCustom: unknown,
  lookId: DirectorLookId,
  index: number,
  fallbackText: string
): SceneItem | null {
  const look = getLook(lookId);
  const parsed = CustomShotContentSchema.safeParse(rawCustom);
  if (!parsed.success) return null;

  let pathCount = 0;
  const filteredLayers: SceneLayer[] = [];
  for (let i = 0; i < parsed.data.layers.length && filteredLayers.length < 12; i++) {
    const rawL = parsed.data.layers[i];
    if (!CUSTOM_ALLOWED_TYPES.has(rawL.type)) continue;
    if (rawL.type === 'path') {
      if (pathCount >= 6) continue;
      pathCount += 1;
    }
    filteredLayers.push({
      ...rawL,
      id: rawL.id || `custom_${index + 1}_l_${i + 1}`,
      x: clamp(rawL.x ?? 0.5, 0.08, 0.92),
      y: clamp(rawL.y ?? 0.5, 0.08, 0.92),
      anchor: rawL.anchor ?? 'center',
      start: rawL.start ?? 0,
      end: rawL.end ?? 4,
      color:
        rawL.color ||
        (rawL.type === 'text' ? look.customPalette.text : look.customPalette.accent),
      animations:
        rawL.animations && rawL.animations.length > 0
          ? rawL.animations
          : [{ preset: rawL.type === 'path' ? 'drawOn' : 'fadeIn', start: 0.08 * i, duration: 0.55, easing: 'easeOut' }],
    });
  }

  if (filteredLayers.length === 0) return null;

  const bg = parsed.data.background ?? {
    type: 'gradient',
    colors: look.customPalette.bg,
    angle: 135,
    vignette: true,
  };

  const scene: SceneItem = {
    id: `scene_${index + 1}`,
    duration: 3.6,
    background: bg,
    narration: fallbackText,
    transitionOut: { type: 'fade', duration: 0.45 },
    layers: filteredLayers,
    camera: parsed.data.camera,
    template: 'custom',
  };

  return normalizeAndClampScene(
    scene,
    [
      look.customPalette.bg[0],
      look.customPalette.accent,
      look.customPalette.accent2,
      look.customPalette.text,
    ],
    index
  );
}

function convertRawShotsToPlanned(
  rawShots: z.infer<typeof BlueprintShotSchema>[],
  lookId: DirectorLookId,
  cast: CharacterSpec[] | undefined,
  sourceFallback: string
): DirectorPlannedShot[] {
  const maxCustom = Math.floor(rawShots.length * 0.3);
  let customUsed = 0;
  const charCtx = cast ? { cast } : undefined;

  return rawShots.map((rawShot, idx) => {
    const k = rawShot.k.trim();
    const narration = (rawShot.n ?? '').trim();

    if (k === 'custom') {
      const customText = extractCustomTextFallback(rawShot.c, narration || sourceFallback);
      if (customUsed < maxCustom) {
        const builtCustom = buildCustomSceneFromRaw(rawShot.c, lookId, idx, customText);
        if (builtCustom) {
          customUsed += 1;
          return {
            kind: 'custom',
            scene: builtCustom,
            narration: narration || customText,
            fallbackText: customText,
          };
        }
      }
      // Excess or invalid custom shot -> clean library fallback from its text
      const fallbackShot = getShot('kinetic.statement')!;
      const validated = fallbackShot.validate(
        { text: customText },
        { fallbackText: customText }
      );
      return {
        kind: 'library',
        shotId: validated.shotId,
        slots: validated.slots,
        narration: narration || customText,
        fallbackText: customText,
      };
    }

    const shotDef = getShot(k) ?? getShot('kinetic.statement')!;
    const fallbackIdea = narration || sourceFallback.slice(0, 90) || 'Key insight';
    const beatSet =
      shotDef.kit === 'character'
        ? sanitizeSetName(rawShot.set ?? rawShot.s?.set)
        : undefined;

    const validated = shotDef.validate(rawShot.s ?? {}, {
      fallbackText: fallbackIdea,
      characterCtx: charCtx ? { ...charCtx, beatSet } : undefined,
    });

    return {
      kind: 'library',
      shotId: validated.shotId,
      slots: validated.slots,
      set: beatSet,
      narration,
      fallbackText: fallbackIdea,
    };
  });
}

function buildLocalSentenceFallback(
  analysis: InputAnalysis,
  title: string
): { look: DirectorLookId; plannedShots: DirectorPlannedShot[]; resolvedTitle: string } {
  const sentences = analysis.sourceText
    .split(/(?<=[.!?।؟\n])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks =
    sentences.length >= 2
      ? sentences.slice(0, analysis.shotCount)
      : [
          title || analysis.sourceText.slice(0, 60) || 'Key Insight',
          analysis.sourceText.slice(0, 100) || 'Important detail',
          'Take action today',
        ];

  while (chunks.length < Math.min(4, analysis.shotCount)) {
    chunks.push(chunks[chunks.length - 1]);
  }

  const plannedShots: DirectorPlannedShot[] = chunks.map((text, idx) => {
    const clean = text.slice(0, 95);
    const useEmphasis = idx % 2 === 1 && clean.split(/\s+/).length <= 5;
    const shotId =
      idx === 0
        ? 'kinetic.hook'
        : idx === chunks.length - 1
          ? 'kinetic.cta'
          : useEmphasis
            ? 'kinetic.emphasis'
            : 'kinetic.statement';
    const def = getShot(shotId)!;
    const rawSlots =
      shotId === 'kinetic.emphasis'
        ? { word: clean.split(/\s+/).slice(0, 2).join(' '), sub: clean }
        : { text: clean };
    const validated = def.validate(rawSlots, { fallbackText: clean });
    return {
      kind: 'library',
      shotId: validated.shotId,
      slots: validated.slots,
      narration: clean,
      fallbackText: clean,
    };
  });

  return {
    look: 'midnight',
    plannedShots,
    resolvedTitle: title || chunks[0].slice(0, 42) || 'Untitled Video',
  };
}

function splitScriptIntoSections(
  sourceText: string,
  totalSeconds: number,
  targetChunks: number
): { title: string; text: string; seconds: number }[] {
  const paragraphs = sourceText
    .split(/\n{2,}|(?<=[.!?।؟])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const perChunkCount = Math.max(1, Math.ceil(paragraphs.length / targetChunks));
  const sections: { title: string; text: string; seconds: number }[] = [];
  for (let i = 0; i < targetChunks; i++) {
    const slice = paragraphs.slice(i * perChunkCount, (i + 1) * perChunkCount);
    const text = slice.join(' ').trim() || sourceText.slice(0, 400);
    sections.push({
      title: `Part ${i + 1}: ${text.slice(0, 48)}`,
      text,
      seconds: Math.round(totalSeconds / targetChunks),
    });
  }
  return sections;
}

async function runWithConcurrency<T>(
  tasks: (() => Promise<T>)[],
  concurrency: number
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let cursor = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      results[idx] = await tasks[idx]();
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export async function generateWithDirector(
  input: GenerateDirectorInput
): Promise<{ sceneDoc: SceneDocument; plan: VideoPlan; modelUsed: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('You are currently offline.');
  }

  const analysis = analyzeInput(input);
  if (!analysis.sourceText && !input.uploadedImageId) {
    throw new Error('Enter an idea, paste a script, or upload a file before generating.');
  }

  const stageTimesMs: Record<string, number> = {};
  const tokenTotals = { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
  let geminiCalls = 0;

  const tAnalysisStart = performance.now();
  input.onProgress?.({
    stage: 'plan',
    message: 'Understanding your idea...',
    percent: 4,
  });
  stageTimesMs.analysis = Math.round(performance.now() - tAnalysisStart);

  const { width, height } = getDimensionsForAspect(input.aspect, input.resolution);
  const wantNarration = Boolean(input.wantNarration);

  let lookId: DirectorLookId = 'midnight';
  let resolvedTitle = input.title.trim() || 'Untitled Video';
  let resolvedLang = analysis.language;
  let resolvedCast: CharacterSpec[] | undefined;
  let plannedShots: DirectorPlannedShot[] = [];
  let modelUsed = input.model || 'gemini';
  let usedLocalFallback = false;

  const tBlueprintStart = performance.now();

  try {
    if (analysis.targetSeconds <= 75) {
      // Single Blueprint call
      input.onProgress?.({
        stage: 'plan',
        message: 'Planning the shots...',
        percent: 15,
      });

      const systemInstruction = buildDirectorSystemPrompt({
        language: analysis.language,
        isScript: analysis.isScript,
        wantNarration,
        aspect: input.aspect,
        includeLookAndCast: true,
      });

      const blueprintPrompt = [
        `Title Hint: ${input.title || 'Auto-generate a crisp short title'}`,
        `Aspect Ratio: ${input.aspect}`,
        `Target Duration: ~${analysis.targetSeconds}s (${analysis.shotCount} shots)`,
        `Content:\n${analysis.sourceText}`,
      ].join('\n\n');

      const maxTokens = clamp(analysis.shotCount * 220 + 600, 1200, 8192);
      const res: CallGeminiResult = await callGemini(blueprintPrompt, {
        model: input.model,
        systemInstruction,
        thinkingBudget: 0,
        temperature: 0.8,
        maxOutputTokens: maxTokens,
        responseMimeType: 'application/json',
        signal: input.signal,
      });

      geminiCalls += 1;
      accumulateUsage(res.raw, tokenTotals);
      modelUsed = res.modelUsed;

      const parsedRaw = JSON.parse(extractJsonString(res.text));
      const checked = BlueprintResponseSchema.safeParse(parsedRaw);
      if (!checked.success) {
        throw new Error(checked.error.issues[0]?.message || 'Invalid blueprint JSON');
      }

      lookId = resolveLookId(checked.data.look);
      resolvedTitle = input.title.trim() || checked.data.t?.trim() || 'Untitled Video';
      resolvedLang = checked.data.lang || analysis.language;
      if (checked.data.cast && checked.data.cast.length > 0) {
        resolvedCast = validateCastSpecs(
          checked.data.cast,
          paletteForKit(lookId, 'character')
        );
      }

      input.onProgress?.({
        stage: 'scenes',
        message: 'Planning the shots...',
        percent: 58,
        modelUsed,
        ...(resolvedCast ? { cast: resolvedCast } : {}),
      });

      plannedShots = convertRawShotsToPlanned(
        checked.data.shots,
        lookId,
        resolvedCast,
        analysis.sourceText
      );
    } else {
      // Long video (> 75s): Outline + concurrency-2 chunks
      const numChunks = clamp(Math.ceil(analysis.shotCount / 5), 2, 9);
      let sections: { title: string; text: string; seconds: number }[] = [];

      if (analysis.isScript) {
        sections = splitScriptIntoSections(
          analysis.sourceText,
          analysis.targetSeconds,
          numChunks
        );
      } else {
        input.onProgress?.({
          stage: 'plan',
          message: 'Planning long-form outline...',
          percent: 10,
        });

        const outlineRes = await callGemini(
          `Create a ${numChunks}-section outline totaling ~${analysis.targetSeconds}s for:\n${analysis.sourceText}`,
          {
            model: input.model,
            systemInstruction: `Return ONLY valid JSON: { "t": "Title", "lang": "${analysis.language}", "look": "midnight"|"warm-paper"|"fresh-day"|"bold", "cast"?: [...], "sections": [{ "title": "...", "seconds": 15..25 }] }. LOOKS:\n${looksForPrompt()}`,
            thinkingBudget: 0,
            temperature: 0.7,
            maxOutputTokens: 1024,
            responseMimeType: 'application/json',
            signal: input.signal,
          }
        );
        geminiCalls += 1;
        accumulateUsage(outlineRes.raw, tokenTotals);
        modelUsed = outlineRes.modelUsed;

        const parsedOutline = OutlineResponseSchema.safeParse(
          JSON.parse(extractJsonString(outlineRes.text))
        );
        if (!parsedOutline.success) {
          throw new Error('Invalid outline JSON');
        }
        lookId = resolveLookId(parsedOutline.data.look);
        resolvedTitle = input.title.trim() || parsedOutline.data.t?.trim() || 'Untitled Video';
        resolvedLang = parsedOutline.data.lang || analysis.language;
        if (parsedOutline.data.cast?.length) {
          resolvedCast = validateCastSpecs(
            parsedOutline.data.cast,
            paletteForKit(lookId, 'character')
          );
        }
        sections = parsedOutline.data.sections.map((s) => ({
          title: s.title,
          text: s.title,
          seconds: s.seconds,
        }));
      }

      const chunkSystem = buildDirectorSystemPrompt({
        language: resolvedLang,
        isScript: analysis.isScript,
        wantNarration,
        aspect: input.aspect,
        includeLookAndCast: false,
      });

      let completedChunks = 0;
      const prevTailHints: string[] = [];

      const tasks = sections.map((sec, sIdx) => async () => {
        if (input.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const chunkShotCount = clamp(Math.round(sec.seconds / 4), 3, 6);
        const prompt = [
          `Video Title: "${resolvedTitle}" | Section ${sIdx + 1}/${sections.length}: "${sec.title}"`,
          `Look: ${lookId} | Language: ${resolvedLang}`,
          ...(resolvedCast
            ? [`Cast IDs: ${resolvedCast.map((c) => `${c.id}(${c.name})`).join(', ')}`]
            : []),
          ...(prevTailHints.length > 0
            ? [`Avoid repeating recent shots: ${prevTailHints.slice(-2).join(', ')}`]
            : []),
          `Generate ${chunkShotCount} varied shots for:\n${sec.text}`,
        ].join('\n');

        const res = await callGemini(prompt, {
          model: input.model,
          systemInstruction: chunkSystem,
          thinkingBudget: 0,
          temperature: 0.8,
          maxOutputTokens: clamp(chunkShotCount * 240 + 400, 1200, 4096),
          responseMimeType: 'application/json',
          signal: input.signal,
        });
        geminiCalls += 1;
        accumulateUsage(res.raw, tokenTotals);
        modelUsed = res.modelUsed;

        const checked = ChunkResponseSchema.safeParse(
          JSON.parse(extractJsonString(res.text))
        );
        if (!checked.success) {
          throw new Error(`Chunk ${sIdx + 1} invalid JSON`);
        }

        for (const sh of checked.data.shots.slice(-2)) {
          prevTailHints.push(sh.k);
        }

        completedChunks += 1;
        const pct = 15 + Math.round((completedChunks / sections.length) * 45);
        input.onProgress?.({
          stage: 'scenes',
          message: `Planning the shots (${completedChunks}/${sections.length})...`,
          percent: Math.min(60, pct),
          modelUsed,
          ...(resolvedCast ? { cast: resolvedCast } : {}),
        });

        return checked.data.shots;
      });

      const chunkResults = await runWithConcurrency(tasks, 2);
      const allRawShots = chunkResults.flat();
      plannedShots = convertRawShotsToPlanned(
        allRawShots,
        lookId,
        resolvedCast,
        analysis.sourceText
      );
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    usedLocalFallback = true;
    const fb = buildLocalSentenceFallback(analysis, input.title.trim());
    lookId = fb.look;
    plannedShots = fb.plannedShots;
    resolvedTitle = fb.resolvedTitle;
    input.onToast?.({
      type: 'warning',
      title: 'Used a simple layout',
      message: 'Built directly from your text lines.',
    });
  }

  stageTimesMs.blueprint = Math.round(performance.now() - tBlueprintStart);

  if (input.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  // Editor pass (60 -> 80%)
  input.onProgress?.({
    stage: 'scenes',
    message: 'Building scenes...',
    percent: 68,
    modelUsed,
    ...(resolvedCast ? { cast: resolvedCast } : {}),
  });

  const tEditorStart = performance.now();
  const assembled = assembleWithEditor({
    title: resolvedTitle,
    language: resolvedLang,
    look: lookId,
    cast: resolvedCast,
    targetSeconds: analysis.targetSeconds,
    aspect: input.aspect,
    resolution: input.resolution,
    width,
    height,
    uploadedImageId: input.uploadedImageId || undefined,
    plannedShots,
  });
  stageTimesMs.editor = Math.round(performance.now() - tEditorStart);

  // Quality checker (80 -> 95%)
  input.onProgress?.({
    stage: 'preview',
    message: 'Polishing...',
    percent: 85,
    modelUsed,
    ...(resolvedCast ? { cast: resolvedCast } : {}),
  });

  const tQualityStart = performance.now();
  const qualityRes = await runQualityCheck(assembled.sceneDoc, lookId);
  stageTimesMs.quality = Math.round(performance.now() - tQualityStart);

  const checkedDoc = SceneDocumentSchema.safeParse(qualityRes.sceneDoc);
  const finalDoc = checkedDoc.success ? checkedDoc.data : assembled.sceneDoc;

  // Record GenerationReport in Zustand store
  const report: GenerationReport = {
    calls: geminiCalls,
    promptTokens: tokenTotals.promptTokens,
    outputTokens: tokenTotals.outputTokens,
    totalTokens: tokenTotals.totalTokens,
    stageTimesMs,
    shotsPerKit: assembled.shotsPerKit,
    customShotsCount: assembled.customShotsCount,
    qualityFixes: qualityRes.fixesCount,
    look: lookId,
    modelUsed: usedLocalFallback ? 'local-fallback' : modelUsed,
    createdAt: new Date().toISOString(),
  };

  try {
    const { useAppStore } = await import('@/store/useAppStore');
    useAppStore.getState().setLastGenerationReport(report);
  } catch {
    // Non-fatal in non-browser/test environments
  }

  const plan: VideoPlan = {
    title: finalDoc.meta.title,
    language: finalDoc.meta.language,
    resolvedStyle: 'director',
    totalDuration: finalDoc.meta.totalDuration,
    palette: finalDoc.meta.palette,
    ...(finalDoc.meta.cast ? { cast: finalDoc.meta.cast } : {}),
    beats: finalDoc.scenes.map((s) => ({
      template: s.template || 'statement',
      idea: s.narration || finalDoc.meta.title,
      ...(s.background.set?.name ? { set: s.background.set.name } : {}),
    })),
  };

  input.onProgress?.({
    stage: 'idle',
    message: 'Video ready',
    percent: 100,
    modelUsed: report.modelUsed,
    resolvedStyleName: getStyleById('director').name,
    ...(finalDoc.meta.cast ? { cast: finalDoc.meta.cast } : {}),
  });

  return {
    sceneDoc: finalDoc,
    plan,
    modelUsed: report.modelUsed,
  };
}

export async function regenerateSingleDirectorScene(params: {
  sceneDoc: SceneDocument;
  sceneIndex: number;
  uploadedImageId?: string;
  pace?: VideoPace;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ scene: SceneItem; modelUsed: string } | null> {
  const { sceneDoc, sceneIndex } = params;
  const target = sceneDoc.scenes[sceneIndex];
  if (!target) return null;

  const shotId = getShotId(target, sceneDoc.meta);
  if (shotId === 'unknown') return null;

  const lookId = resolveLookId(sceneDoc.meta.look);
  const look = getLook(lookId);

  if (shotId === 'custom') {
    const prompt = `Regenerate ONE custom scene for "${sceneDoc.meta.title}" (${sceneDoc.meta.aspect}, look: ${lookId}, language: ${sceneDoc.meta.language}).
Previous text: ${target.narration || extractCustomTextFallback(target, sceneDoc.meta.title)}
Return ONLY JSON: { "c": { "background": ..., "layers": [...] }, "n"?: "..." }`;

    const res = await callGemini(prompt, {
      model: params.model,
      systemInstruction: `Write fresh visual layers matching JEXRA's custom shot spec in language "${sceneDoc.meta.language}".\n${CUSTOM_SHOT_CHEAT_SHEET}`,
      thinkingBudget: 0,
      maxOutputTokens: 2048,
      responseMimeType: 'application/json',
      signal: params.signal,
    });

    const parsed = JSON.parse(extractJsonString(res.text)) as {
      c?: unknown;
      n?: string;
    };
    const rebuilt = buildCustomSceneFromRaw(
      parsed.c,
      lookId,
      sceneIndex,
      parsed.n || target.narration || sceneDoc.meta.title
    );
    if (!rebuilt) return null;
    rebuilt.id = target.id;
    rebuilt.duration = target.duration;
    rebuilt.transitionOut = target.transitionOut;

    const checked = await runQualityCheck(
      { ...sceneDoc, scenes: [rebuilt] },
      lookId
    );
    return {
      scene: checked.sceneDoc.scenes[0] ?? rebuilt,
      modelUsed: res.modelUsed,
    };
  }

  const shot = getShot(shotId);
  if (!shot) return null;

  const cast =
    shot.kit === 'character'
      ? validateCastSpecs(sceneDoc.meta.cast, paletteForKit(lookId, 'character'))
      : undefined;
  const castHint = cast
    ? `\nCAST IDs: ${cast.map((c) => `${c.id}(${c.name})`).join(', ')}`
    : '';

  const res = await callGemini(
    `Regenerate fresh copy for scene ${sceneIndex + 1} of "${sceneDoc.meta.title}" using shot "${shot.id}".
Current slots: ${JSON.stringify(target.slots ?? {})}
Current narration: ${target.narration || '(none)'}`,
    {
      model: params.model,
      systemInstruction: `Return ONLY JSON: { "slots": { ... }, "narration"?: "..." }
Shot "${shot.id}" signature: ${shot.slotSignature} (${shot.hint})${castHint}
Language: "${sceneDoc.meta.language}". No emojis inside Bengali text. Use **double asterisks** around 1-2 key words.`,
      thinkingBudget: 0,
      maxOutputTokens: 1500,
      responseMimeType: 'application/json',
      signal: params.signal,
    }
  );

  const parsed = JSON.parse(extractJsonString(res.text)) as {
    slots?: unknown;
    narration?: string;
  };
  const fallbackText = target.narration || sceneDoc.meta.title;
  const beatSet = target.background.set?.name;

  const validated = shot.validate(parsed.slots ?? {}, {
    fallbackText,
    characterCtx: cast ? { cast, beatSet } : undefined,
  });

  const palette: StylePalette =
    sceneDoc.meta.style === 'director' || sceneDoc.meta.look
      ? paletteForKit(lookId, shot.kit)
      : {
          id: look.id,
          name: look.label,
          bg: [
            sceneDoc.meta.palette[0] || look.customPalette.bg[0],
            look.customPalette.bg[1],
          ] as [string, string],
          text: sceneDoc.meta.palette[3] || look.customPalette.text,
          muted: look.customPalette.muted,
          accent: sceneDoc.meta.palette[1] || look.customPalette.accent,
          accent2: sceneDoc.meta.palette[2] || look.customPalette.accent2,
          card: look.customPalette.card,
        };

  const rebuilt = shot.build(validated.slots, {
    look: lookId,
    palette,
    aspect: sceneDoc.meta.aspect,
    width: sceneDoc.meta.width,
    height: sceneDoc.meta.height,
    pace: params.pace ?? 'normal',
    language: sceneDoc.meta.language,
    duration: target.duration,
    sceneIndex,
    uploadedImageId: params.uploadedImageId,
    cast,
    set: beatSet,
    narration:
      typeof parsed.narration === 'string' && parsed.narration.trim()
        ? parsed.narration.trim()
        : target.narration,
    transitionOut: target.transitionOut,
  });
  rebuilt.id = target.id;
  rebuilt.camera = target.camera;

  const checked = await runQualityCheck({ ...sceneDoc, scenes: [rebuilt] }, lookId);
  return {
    scene: checked.sceneDoc.scenes[0] ?? rebuilt,
    modelUsed: res.modelUsed,
  };
}
