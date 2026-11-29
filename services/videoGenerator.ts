import { z } from 'zod';
import { callGemini } from './gemini';
import {
  getDimensionsForAspect,
  normalizeAndClampScene,
  normalizeAndClampSceneDocument,
  SceneDocument,
  SceneDocumentSchema,
  SceneItem,
  SceneItemSchema,
  SceneTransition,
  SINGLE_SCENE_RESPONSE_SCHEMA,
} from '@/lib/sceneSchema';
import {
  getPaceMultiplier,
  getPaletteForStyle,
  getStyleById,
  INFOGRAPHIC_PALETTES,
  KINETIC_PALETTES,
  ReadyVideoStyleId,
  StylePalette,
  VideoPace,
  VideoStyleId,
} from '@/lib/styles';
import { buildScene, validateAndClampTemplateSlots } from '@/lib/templates/index';
import {
  AspectRatio,
  DurationPreset,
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
}

export interface GenerateVideoInput {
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
  model?: string;
  signal?: AbortSignal;
  onProgress?: (progress: GenerationProgress) => void;
  onToast?: (toast: Omit<ToastItem, 'id'>) => void;
}

const BeatSchema = z.object({
  template: z.string().min(1),
  idea: z.string().min(1),
});

const StylePlanSchema = z.object({
  title: z.string().min(1),
  language: z.string().default('en'),
  resolvedStyle: z.enum(['kinetic-typography', 'animated-infographic']).optional(),
  beats: z.array(BeatSchema).min(1).max(24),
});

export interface VideoPlan {
  title: string;
  language: string;
  resolvedStyle: ReadyVideoStyleId;
  totalDuration: number;
  palette: string[];
  beats: { template: string; idea: string }[];
}

const PLAN_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  required: ['title', 'language', 'resolvedStyle', 'beats'],
  properties: {
    title: { type: 'STRING' },
    language: { type: 'STRING' },
    resolvedStyle: {
      type: 'STRING',
      enum: ['kinetic-typography', 'animated-infographic'],
    },
    beats: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['template', 'idea'],
        properties: {
          template: { type: 'STRING' },
          idea: { type: 'STRING' },
        },
      },
    },
  },
};

const FillSceneEntrySchema = z.object({
  sceneNumber: z.number().int().positive().optional(),
  template: z.string().optional(),
  slots: z.record(z.string(), z.unknown()).default({}),
  narration: z.string().optional(),
});

const BatchFillResponseSchema = z.object({
  scenes: z.array(FillSceneEntrySchema).min(1),
});

const KINETIC_TEMPLATES = ['hook', 'statement', 'list', 'quote', 'emphasis', 'cta'] as const;
const INFOGRAPHIC_TEMPLATES = ['title', 'stat', 'compare', 'bars', 'steps', 'takeaway'] as const;

const TRANSITION_CYCLE: SceneTransition['type'][] = ['slide', 'push', 'wipe', 'fade', 'zoom'];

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

function resolveTargetDurationSeconds(
  duration: DurationPreset,
  customSeconds: number
): number | null {
  switch (duration) {
    case '15s':
      return 15;
    case '30s':
      return 30;
    case '60s':
      return 60;
    case 'custom':
      return Math.max(5, Math.min(180, customSeconds || 30));
    case 'auto':
    default:
      return null;
  }
}

function computeTargetSceneCount(targetSec: number | null): number {
  if (!targetSec) return 6;
  return Math.max(3, Math.min(20, Math.round(targetSec / 4)));
}

function normalizeTemplateForStyle(
  style: ReadyVideoStyleId,
  rawTemplate: string,
  index: number,
  total: number
): string {
  const clean = rawTemplate.trim().toLowerCase();
  if (style === 'kinetic-typography') {
    if (index === 0) return 'hook';
    if (index === total - 1 && total > 1) return 'cta';
    if ((KINETIC_TEMPLATES as readonly string[]).includes(clean)) return clean;
    return 'statement';
  }
  if (index === 0) return 'title';
  if (index === total - 1 && total > 1) return 'takeaway';
  if ((INFOGRAPHIC_TEMPLATES as readonly string[]).includes(clean)) return clean;
  return 'stat';
}

function normalizeBeatsSequence(
  style: ReadyVideoStyleId,
  rawBeats: { template: string; idea: string }[],
  targetCount: number
): { template: string; idea: string }[] {
  const beats = rawBeats.slice(0, targetCount).map((b) => ({
    template: b.template,
    idea: b.idea.trim() || 'Key point',
  }));

  while (beats.length < targetCount) {
    const fallbackIdea = beats[beats.length - 1]?.idea || 'Key insight';
    beats.push({
      template: style === 'animated-infographic' ? 'steps' : 'statement',
      idea: fallbackIdea,
    });
  }

  const middlePool =
    style === 'kinetic-typography'
      ? ['statement', 'list', 'emphasis', 'quote']
      : ['stat', 'compare', 'bars', 'steps'];

  const normalized = beats.map((beat, idx) => ({
    template: normalizeTemplateForStyle(style, beat.template, idx, beats.length),
    idea: beat.idea,
  }));

  // Prevent 3 identical consecutive templates in middle beats
  for (let i = 2; i < normalized.length - 1; i++) {
    if (
      normalized[i].template === normalized[i - 1].template &&
      normalized[i - 1].template === normalized[i - 2].template
    ) {
      const alt = middlePool.find((t) => t !== normalized[i - 1].template) ?? middlePool[0];
      normalized[i].template = alt;
    }
  }

  return normalized;
}

function estimateSlotsTextLength(slots: Record<string, unknown>, narration: string): number {
  let chars = 0;
  const walk = (val: unknown) => {
    if (typeof val === 'string') {
      chars += val.replace(/\*\*/g, '').length;
    } else if (Array.isArray(val)) {
      for (const item of val) walk(item);
    } else if (val && typeof val === 'object') {
      for (const v of Object.values(val as Record<string, unknown>)) walk(v);
    }
  };
  walk(slots);
  return Math.max(chars, Math.round(narration.length * 0.7));
}

function computeSceneDuration(
  template: string,
  slots: Record<string, unknown>,
  narration: string,
  paceMul: number
): number {
  const chars = estimateSlotsTextLength(slots, narration);
  let base = 2.4 + chars / 22;
  if (template === 'list' || template === 'steps' || template === 'compare' || template === 'bars') {
    base = Math.max(base, 3.8);
  } else if (template === 'hook' || template === 'title' || template === 'emphasis') {
    base = Math.max(base, 2.8);
  }
  const scaled = Math.min(7.5, Math.max(2.4, base)) * paceMul;
  return Number(Math.min(8.5, Math.max(2.2, scaled)).toFixed(2));
}

function getTemplateSpecPrompt(style: ReadyVideoStyleId): string {
  if (style === 'kinetic-typography') {
    return `STYLE: Kinetic Typography
AVAILABLE TEMPLATES AND EXACT SLOTS:
1. "hook": { "text": string (short punchy opener <= 10 words; wrap 1-2 key words in **double asterisks**) }
2. "statement": { "text": string (<= 16 words; use **double asterisks** around the focal phrase) }
3. "list": { "title"?: string (<= 7 words), "items": string[] (2 to 4 crisp points, <= 8 words each) }
4. "quote": { "text": string (<= 18 words), "author"?: string (<= 5 words) }
5. "emphasis": { "word": string (1-2 bold hero words), "sub"?: string (<= 12 words supporting line) }
6. "cta": { "text": string (<= 10 words closing call-to-action with **highlight**), "sub"?: string (<= 12 words), "icon"?: "sparkles"|"arrow"|"play"|"check"|"star"|"trophy"|"fire"|"target" }`;
  }

  return `STYLE: Animated Infographic
AVAILABLE TEMPLATES AND EXACT SLOTS:
1. "title": { "title": string (<= 10 words, wrap key word in **double asterisks**), "subtitle"?: string (<= 12 words), "icon"?: "chart"|"bulb"|"book"|"globe"|"target"|"sparkles"|"clock" }
2. "stat": { "value": number (numeric only, e.g. 85 or 3), "prefix"?: string (e.g. "$" or "+"), "suffix"?: string (e.g. "%" or "x" or "+"), "label": string (<= 12 words), "icon"?: "chart"|"trophy"|"clock"|"coin"|"user"|"fire"|"target" }
3. "compare": { "leftTitle": string (<= 4 words), "leftPoints": string[] (2-3 items, <= 6 words each), "rightTitle": string (<= 4 words), "rightPoints": string[] (2-3 items, <= 6 words each) }
4. "bars": { "title"?: string (<= 8 words), "items": [{ "label": string (<= 4 words), "value": number (10 to 100) }] (3 to 4 items) }
5. "steps": { "title"?: string (<= 8 words), "steps": string[] (3 to 4 concise sequential steps, <= 9 words each) }
6. "takeaway": { "text": string (<= 16 words clear conclusion with **highlight**), "icon"?: "check"|"bulb"|"star"|"trophy"|"target"|"sparkles" }`;
}

function findMatchingPaletteFromMeta(
  styleId: ReadyVideoStyleId,
  metaPalette: string[]
): StylePalette {
  const pool = styleId === 'animated-infographic' ? INFOGRAPHIC_PALETTES : KINETIC_PALETTES;
  const bg0 = metaPalette[0]?.toLowerCase();
  const accent = metaPalette[1]?.toLowerCase();
  const exact = pool.find(
    (p) => p.bg[0].toLowerCase() === bg0 && p.accent.toLowerCase() === accent
  );
  if (exact) return exact;
  const byBg = pool.find((p) => p.bg[0].toLowerCase() === bg0);
  if (byBg) return byBg;
  return pool[0];
}

export function formatGeneratorError(err: unknown): string {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'You appear to be offline. Reconnect to the internet and tap Retry.';
  }

  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key') ||
    lower.includes('403') ||
    lower.includes('permission_denied')
  ) {
    return 'Your Gemini API key appears invalid or lacks permission. Verify and test your key in Settings.';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return 'Gemini rate limit reached (429). Wait a moment, switch to a Flash model, or enable Backup Model fallback in Settings.';
  }
  if (lower.includes('empty response')) {
    return 'The model returned an empty response. Tap Retry or try another model from the top selector.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Network request failed while reaching Gemini. Check your connection and retry.';
  }
  return msg || 'Video generation failed. Please try again.';
}

export async function generateVideoProject(
  input: GenerateVideoInput
): Promise<{ sceneDoc: SceneDocument; plan: VideoPlan; modelUsed: string }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('You are currently offline.');
  }

  const sourceText =
    input.mode === 'idea'
      ? input.promptText.trim()
      : input.mode === 'script'
        ? input.scriptText.trim()
        : input.uploadedFileType === 'text'
          ? input.uploadedTextContent.trim()
          : input.promptText.trim() ||
            `Visual story built around uploaded reference image "${input.uploadedFileName || 'reference'}".`;

  if (!sourceText && !input.uploadedImageId) {
    throw new Error('Enter an idea, paste a script, or upload a file before generating.');
  }

  const targetSec = resolveTargetDurationSeconds(input.duration, input.customDurationSeconds);
  const targetSceneCount = computeTargetSceneCount(targetSec);
  const { width, height } = getDimensionsForAspect(input.aspect, input.resolution);
  const pace: VideoPace = input.pace ?? 'normal';
  const paceMul = getPaceMultiplier(pace);

  const forcedStyle: ReadyVideoStyleId | null =
    input.style === 'kinetic-typography' || input.style === 'animated-infographic'
      ? input.style
      : null;

  // =========================================================================
  // STAGE 1: PLAN (beats + style resolution, maxOutputTokens: 2048)
  // =========================================================================
  input.onProgress?.({
    stage: 'plan',
    message: 'Planning story beats and template flow...',
    percent: 5,
  });

  const isScriptSource = input.mode === 'script' || input.uploadedFileType === 'text';

  const planSystem = `You are a senior motion-graphics video director for JEXRA.
Plan exactly ${targetSceneCount} concise visual beats for a short video. Do NOT design layers, coordinates, or CSS.

RULES:
- Preserve the user's exact language (e.g. Bengali, Hindi, Arabic, English). Detect the main language code ("bn", "hi", "ar", "en", etc.).
- When writing Bengali ("bn"), write natural crisp Bengali without adding emojis inside text.
${
  forcedStyle
    ? `- Set resolvedStyle to "${forcedStyle}".`
    : `- Choose resolvedStyle: pick "animated-infographic" when the topic explains data, comparisons, processes, steps, numbers, or how-to concepts; pick "kinetic-typography" for motivation, quotes, storytelling, opinions, or punchy tips.`
}
- Available templates:
  * For "kinetic-typography": hook, statement, list, quote, emphasis, cta. (First beat MUST be "hook"; last beat MUST be "cta".)
  * For "animated-infographic": title, stat, compare, bars, steps, takeaway. (First beat MUST be "title"; last beat MUST be "takeaway".)
- Never repeat the same template 3 times in a row.
${
  isScriptSource
    ? `- The user provided a script/document: split it faithfully across the ${targetSceneCount} beats in order without inventing unrelated claims.`
    : `- Craft a tight hook-to-payoff arc across all ${targetSceneCount} beats.`
}`;

  const planPrompt = [
    `Project Title Hint: ${input.title || 'Auto-generate a short title'}`,
    `Input Mode: ${input.mode}`,
    `Aspect Ratio: ${input.aspect}`,
    `Target Scene Count: ${targetSceneCount}`,
    `Source Content:\n${sourceText}`,
  ].join('\n\n');

  const planRes = await callGemini(planPrompt, {
    model: input.model,
    systemInstruction: planSystem,
    maxOutputTokens: 2048,
    responseMimeType: 'application/json',
    responseSchema: PLAN_RESPONSE_SCHEMA,
    signal: input.signal,
  });

  let rawPlan: unknown;
  try {
    rawPlan = JSON.parse(extractJsonString(planRes.text));
  } catch {
    throw new Error('Stage 1 returned malformed JSON. Please tap Retry.');
  }

  const parsedPlan = StylePlanSchema.safeParse(rawPlan);
  if (!parsedPlan.success) {
    throw new Error(
      `Stage 1 plan validation failed: ${parsedPlan.error.issues[0]?.message || 'invalid structure'}`
    );
  }

  const resolvedStyle: ReadyVideoStyleId =
    forcedStyle ?? parsedPlan.data.resolvedStyle ?? 'kinetic-typography';
  const styleDef = getStyleById(resolvedStyle);
  const palette = getPaletteForStyle(resolvedStyle, input.paletteId);
  const beats = normalizeBeatsSequence(resolvedStyle, parsedPlan.data.beats, targetSceneCount);
  const language = parsedPlan.data.language || 'en';
  const planTitle = input.title.trim() || parsedPlan.data.title;

  input.onProgress?.({
    stage: 'plan',
    message: `Story plan ready (${styleDef.name}, ${beats.length} scenes)...`,
    percent: 25,
    modelUsed: planRes.modelUsed,
  });

  // =========================================================================
  // STAGE 2: FILL SLOTS IN SEQUENTIAL BATCHES OF 4
  // =========================================================================
  const BATCH_SIZE = 4;
  const filledEntries: { template: string; slots: Record<string, unknown>; narration: string }[] = [];
  let lastModelUsed = planRes.modelUsed;
  let usedFallbackLayout = false;

  const fillSystem = `You are filling concise copy slots for ${styleDef.name} video templates.
Do NOT output coordinates, colors, fonts, or layers. Output ONLY valid JSON:
{
  "scenes": [
    {
      "sceneNumber": 1,
      "template": "...",
      "slots": { ... },
      "narration": "short voice-over sentence"
    }
  ]
}

${getTemplateSpecPrompt(resolvedStyle)}

CRITICAL COPY RULES:
- Language: "${language}" — write ALL text slots and narrations in this exact language.
- If language is Bengali ("bn"), write crisp natural Bengali with NO emojis inside the text slots.
- Use **double asterisks** sparingly around 1-2 key words per headline/statement to highlight them.
- Keep copy ultra-short and scannable so typography fills the frame cleanly without overflow.`;

  for (let startIdx = 0; startIdx < beats.length; startIdx += BATCH_SIZE) {
    if (input.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const batch = beats.slice(startIdx, startIdx + BATCH_SIZE);
    const doneBefore = startIdx;
    const batchPct = 25 + Math.round((doneBefore / beats.length) * 50);

    input.onProgress?.({
      stage: 'scenes',
      message: `Building ${styleDef.name} scenes (${doneBefore + 1}/${beats.length})...`,
      percent: batchPct,
      modelUsed: lastModelUsed,
    });

    const batchPayload = batch.map((beat, offset) => ({
      sceneNumber: startIdx + offset + 1,
      template: beat.template,
      idea: beat.idea,
    }));

    const batchPrompt = `Project: "${planTitle}" (${input.aspect}, language: ${language})
Context: ${sourceText.slice(0, 1800)}

Fill the exact template slots for these ${batch.length} scenes (return scenes in the same order):
${JSON.stringify(batchPayload, null, 2)}`;

    let batchResolved:
      | { template: string; slots: Record<string, unknown>; narration: string }[]
      | null = null;

    try {
      const batchRes = await callGemini(batchPrompt, {
        model: input.model,
        systemInstruction: fillSystem,
        maxOutputTokens: 4096,
        responseMimeType: 'application/json',
        signal: input.signal,
      });
      lastModelUsed = batchRes.modelUsed;

      const parsedRaw = JSON.parse(extractJsonString(batchRes.text));
      const checked = BatchFillResponseSchema.safeParse(parsedRaw);

      if (checked.success) {
        batchResolved = batch.map((beat, offset) => {
          const entry = checked.data.scenes[offset];
          const requestedTpl = entry?.template || beat.template;
          const validated = validateAndClampTemplateSlots(
            resolvedStyle,
            requestedTpl,
            entry?.slots ?? {},
            beat.idea
          );
          return {
            template: validated.template,
            slots: validated.slots,
            narration: (entry?.narration || beat.idea).trim(),
          };
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Non-abort error: fall back locally for this batch below
    }

    if (!batchResolved) {
      usedFallbackLayout = true;
      const simpleTemplate = resolvedStyle === 'animated-infographic' ? 'title' : 'statement';
      batchResolved = batch.map((beat) => {
        const fallbackSlots =
          simpleTemplate === 'title'
            ? { title: beat.idea }
            : { text: beat.idea };
        const validated = validateAndClampTemplateSlots(
          resolvedStyle,
          simpleTemplate,
          fallbackSlots,
          beat.idea
        );
        return {
          template: validated.template,
          slots: validated.slots,
          narration: beat.idea,
        };
      });
    }

    filledEntries.push(...batchResolved);

    const doneAfter = Math.min(beats.length, startIdx + batch.length);
    input.onProgress?.({
      stage: 'scenes',
      message: `Building ${styleDef.name} scenes (${doneAfter}/${beats.length})...`,
      percent: 25 + Math.round((doneAfter / beats.length) * 50),
      modelUsed: lastModelUsed,
    });
  }

  if (usedFallbackLayout) {
    input.onToast?.({
      type: 'warning',
      title: 'Some scenes used a simple layout',
    });
  }

  // =========================================================================
  // STAGE 3: ASSEMBLE SCENES FROM TEMPLATES & SCALE DURATIONS
  // =========================================================================
  const rawDurations = filledEntries.map((entry) =>
    computeSceneDuration(entry.template, entry.slots, entry.narration, paceMul)
  );

  let finalDurations = rawDurations;
  if (targetSec) {
    const rawSum = rawDurations.reduce((a, b) => a + b, 0) || 1;
    const scale = targetSec / rawSum;
    finalDurations = rawDurations.map((d) =>
      Number(Math.max(1.6, d * scale).toFixed(2))
    );
    const scaledSum = finalDurations.reduce((a, b) => a + b, 0);
    const diff = Number((targetSec - scaledSum).toFixed(2));
    if (finalDurations.length > 0) {
      finalDurations[finalDurations.length - 1] = Number(
        Math.max(1.6, finalDurations[finalDurations.length - 1] + diff).toFixed(2)
      );
    }
  }

  const builtScenes: SceneItem[] = filledEntries.map((entry, idx) => {
    const isLast = idx === filledEntries.length - 1;
    const transitionType: SceneTransition['type'] = isLast
      ? 'fade'
      : TRANSITION_CYCLE[idx % TRANSITION_CYCLE.length];
    const transitionDuration = Number(
      Math.min(0.55, Math.max(0.28, 0.38 * paceMul)).toFixed(2)
    );

    const scene = buildScene(resolvedStyle, entry.template, entry.slots, {
      palette,
      aspect: input.aspect,
      width,
      height,
      pace,
      language,
      duration: finalDurations[idx],
      sceneIndex: idx,
      narration: entry.narration,
      transitionOut: {
        type: transitionType,
        duration: transitionDuration,
      },
    });

    // If user uploaded a reference image, feature it cleanly as a dimmed backdrop on hero scene 1 (or 0)
    if (input.uploadedImageId && idx === Math.min(1, filledEntries.length - 1)) {
      scene.background = {
        type: 'image',
        colors: palette.bg,
        imageId: input.uploadedImageId,
        vignette: true,
      };
      scene.layers.unshift({
        id: `${scene.id}_img_scrim`,
        type: 'shape',
        shape: 'rect',
        x: 0.5,
        y: 0.5,
        w: 1,
        h: 1,
        anchor: 'center',
        fill: palette.bg[0],
        opacity: 0.72,
        start: 0,
        end: scene.duration,
        animations: [],
      });
    }

    return scene;
  });

  const totalDuration = Number(
    builtScenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2)
  );

  const assembledDoc: SceneDocument = {
    meta: {
      title: planTitle,
      aspect: input.aspect,
      width,
      height,
      fps: 30,
      totalDuration,
      language,
      palette: [palette.bg[0], palette.accent, palette.accent2, palette.text],
      fontFamily: 'Inter',
      style: resolvedStyle,
    },
    scenes: builtScenes,
  };

  const checkedDoc = SceneDocumentSchema.safeParse(assembledDoc);
  if (!checkedDoc.success) {
    throw new Error(
      `Scene assembly validation failed: ${checkedDoc.error.issues[0]?.message || 'invalid scene document'}`
    );
  }

  const clampedDoc = normalizeAndClampSceneDocument(
    checkedDoc.data,
    input.aspect,
    input.resolution
  );

  const plan: VideoPlan = {
    title: planTitle,
    language,
    resolvedStyle,
    totalDuration,
    palette: assembledDoc.meta.palette,
    beats,
  };

  input.onProgress?.({
    stage: 'preview',
    message: 'Preparing canvas preview and fonts...',
    percent: 90,
    modelUsed: lastModelUsed,
  });

  input.onProgress?.({
    stage: 'idle',
    message: 'Video ready',
    percent: 100,
    modelUsed: lastModelUsed,
  });

  return {
    sceneDoc: clampedDoc,
    plan,
    modelUsed: lastModelUsed,
  };
}

export async function regenerateSingleScene(params: {
  sceneDoc: SceneDocument;
  sceneIndex: number;
  uploadedImageId?: string;
  pace?: VideoPace;
  paletteId?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ scene: SceneItem; modelUsed: string }> {
  const { sceneDoc, sceneIndex } = params;
  const target = sceneDoc.scenes[sceneIndex];
  if (!target) {
    throw new Error('Target scene not found.');
  }

  // Template-aware fast regeneration for Video Style scenes
  if (target.template) {
    const resolvedStyle: ReadyVideoStyleId =
      sceneDoc.meta.style === 'animated-infographic'
        ? 'animated-infographic'
        : 'kinetic-typography';
    const pace: VideoPace = params.pace ?? 'normal';
    const palette = params.paletteId
      ? getPaletteForStyle(resolvedStyle, params.paletteId)
      : findMatchingPaletteFromMeta(resolvedStyle, sceneDoc.meta.palette);

    const systemInstruction = `You are regenerating ONE scene for a ${getStyleById(resolvedStyle).name} video in JEXRA.
Return ONLY valid JSON: { "slots": { ... }, "narration": "..." }
Use template "${target.template}".
${getTemplateSpecPrompt(resolvedStyle)}
Keep language consistent ("${sceneDoc.meta.language}"). No emojis inside Bengali text.`;

    const prompt = `Regenerate fresh copy for scene ${sceneIndex + 1} of "${sceneDoc.meta.title}" using template "${target.template}".
Current slots: ${JSON.stringify(target.slots ?? {})}
Current narration: ${target.narration || '(none)'}`;

    const res = await callGemini(prompt, {
      model: params.model,
      systemInstruction,
      maxOutputTokens: 2048,
      responseMimeType: 'application/json',
      signal: params.signal,
    });

    try {
      const parsed = JSON.parse(extractJsonString(res.text)) as {
        slots?: unknown;
        narration?: string;
      };
      const fallbackIdea =
        target.narration ||
        target.layers.find((l) => l.type === 'text' && l.text)?.text ||
        sceneDoc.meta.title;
      const validated = validateAndClampTemplateSlots(
        resolvedStyle,
        target.template,
        parsed.slots ?? {},
        fallbackIdea
      );

      const rebuilt = buildScene(resolvedStyle, validated.template, validated.slots, {
        palette,
        aspect: sceneDoc.meta.aspect,
        width: sceneDoc.meta.width,
        height: sceneDoc.meta.height,
        pace,
        language: sceneDoc.meta.language,
        duration: target.duration,
        sceneIndex,
        narration:
          typeof parsed.narration === 'string' && parsed.narration.trim()
            ? parsed.narration.trim()
            : target.narration,
        transitionOut: target.transitionOut,
      });
      rebuilt.id = target.id;
      return { scene: rebuilt, modelUsed: res.modelUsed };
    } catch {
      // Fall through to legacy regeneration if parsing fails
    }
  }

  // Legacy raw-layer regeneration fallback for pre-style scenes
  const systemInstruction = `You are a Canvas2D motion-graphics director for JEXRA.
Regenerate ONE scene with fresh, cohesive visual layers, varied animations, and crisp readable copy matching the project's palette and language ("${sceneDoc.meta.language}").
Only use layer types ("text","shape","image","line","particles") and presets ("fadeIn","fadeOut","slideUp","slideLeft","zoomIn","popIn","typewriter","float","pulse","spin").
Keep normalized x/y in 0..1 and text inside safe margins (x: 0.14..0.86, y: 0.16..0.84).`;

  const prompt = `Regenerate scene ${sceneIndex + 1} of ${sceneDoc.scenes.length} for "${sceneDoc.meta.title}" (${sceneDoc.meta.aspect}).
Palette: ${JSON.stringify(sceneDoc.meta.palette)}
Keep target duration around ${target.duration}s.
Current narration: ${target.narration || '(none)'}
Current layers summary: ${target.layers
    .filter((l) => l.type === 'text' && l.text)
    .map((l) => l.text)
    .join(' | ')}
${params.uploadedImageId ? `Optional uploaded imageId you may feature: "${params.uploadedImageId}"` : ''}`;

  let res = await callGemini(prompt, {
    model: params.model,
    systemInstruction,
    maxOutputTokens: 4096,
    responseMimeType: 'application/json',
    responseSchema: SINGLE_SCENE_RESPONSE_SCHEMA,
    signal: params.signal,
  });

  let lastRaw = res.text;
  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const parsed = JSON.parse(extractJsonString(lastRaw));
      const check = SceneItemSchema.safeParse(parsed);
      if (check.success) {
        return {
          scene: normalizeAndClampScene(check.data, sceneDoc.meta.palette, sceneIndex),
          modelUsed: res.modelUsed,
        };
      }
      if (attempt === 2) {
        throw new Error(check.error.issues[0]?.message || 'Scene regeneration validation failed.');
      }
      res = await callGemini(
        `Fix this single Scene JSON (${check.error.issues[0]?.message}):\n${lastRaw}`,
        {
          model: params.model,
          systemInstruction,
          maxOutputTokens: 4096,
          responseMimeType: 'application/json',
          responseSchema: SINGLE_SCENE_RESPONSE_SCHEMA,
          signal: params.signal,
        }
      );
      lastRaw = res.text;
    } catch (err) {
      if (attempt === 2) throw err;
      res = await callGemini(
        `Return valid JSON matching the single Scene schema. Previous output:\n${lastRaw.slice(0, 2500)}`,
        {
          model: params.model,
          systemInstruction,
          maxOutputTokens: 4096,
          responseMimeType: 'application/json',
          responseSchema: SINGLE_SCENE_RESPONSE_SCHEMA,
          signal: params.signal,
        }
      );
      lastRaw = res.text;
    }
  }

  throw new Error('Could not regenerate scene.');
}
