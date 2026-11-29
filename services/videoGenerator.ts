import { z } from 'zod';
import { callGemini } from './gemini';
import { CharacterSpec } from '@/lib/characters';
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
import { sanitizeSetName, SET_NAMES, SetName } from '@/lib/sets';
import {
  getPaceMultiplier,
  getPaletteForStyle,
  getStyleById,
  isReadyConcreteStyleId,
  READY_VIDEO_STYLE_IDS,
  ReadyVideoStyleId,
  StylePalette,
  VideoPace,
  VideoStyleId,
} from '@/lib/styles';
import { getAllStyleKits, getStyleKit, resolveReadyStyleId } from '@/lib/styleKits';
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
  resolvedStyle?: ReadyVideoStyleId;
  resolvedStyleName?: string;
  cast?: CharacterSpec[];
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
  set: z.string().optional(),
});

const StylePlanSchema = z.object({
  title: z.string().min(1),
  language: z.string().default('en'),
  resolvedStyle: z
    .string()
    .optional()
    .transform((v) => (isReadyConcreteStyleId(v) ? v : undefined)),
  cast: z.array(z.unknown()).optional(),
  beats: z.array(BeatSchema).min(1).max(24),
});

export interface VideoPlan {
  title: string;
  language: string;
  resolvedStyle: ReadyVideoStyleId;
  totalDuration: number;
  palette: string[];
  cast?: CharacterSpec[];
  beats: { template: string; idea: string; set?: SetName }[];
}

const PLAN_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  required: ['title', 'language', 'resolvedStyle', 'beats'],
  properties: {
    title: { type: 'STRING' },
    language: { type: 'STRING' },
    resolvedStyle: {
      type: 'STRING',
      enum: [...READY_VIDEO_STYLE_IDS],
    },
    cast: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          age: { type: 'STRING', enum: ['child', 'adult', 'elder'] },
          gender: { type: 'STRING', enum: ['male', 'female'] },
          skin: { type: 'INTEGER' },
          hair: { type: 'STRING', enum: ['short', 'long', 'bun', 'curly', 'bald'] },
          hairColor: { type: 'STRING', enum: ['black', 'brown', 'gray', 'white', 'red', 'blonde'] },
          beard: { type: 'STRING', enum: ['none', 'short', 'full'] },
          headwear: { type: 'STRING', enum: ['none', 'cap', 'turban', 'scarf', 'hat'] },
          outfit: { type: 'STRING', enum: ['tunic', 'shirt', 'dress', 'robe', 'suit'] },
          topColor: { type: 'STRING' },
          bottomColor: { type: 'STRING' },
        },
      },
    },
    beats: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['template', 'idea'],
        properties: {
          template: { type: 'STRING' },
          idea: { type: 'STRING' },
          set: { type: 'STRING' },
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
  const kit = getStyleKit(style);
  const clean = rawTemplate.trim().toLowerCase();
  if (index === 0) return kit.firstBeat;
  if (index === total - 1 && total > 1) return kit.lastBeat;
  if (kit.templates.includes(clean)) return clean;
  return kit.fallbackTemplate;
}

function normalizeBeatsSequence(
  style: ReadyVideoStyleId,
  rawBeats: { template: string; idea: string; set?: string }[],
  targetCount: number,
  usesCast = false
): { template: string; idea: string; set?: SetName }[] {
  const kit = getStyleKit(style);
  const beats = rawBeats.slice(0, targetCount).map((b) => ({
    template: b.template,
    idea: b.idea.trim() || 'Key point',
    ...(usesCast ? { set: sanitizeSetName(b.set) } : {}),
  }));

  while (beats.length < targetCount) {
    const prev = beats[beats.length - 1];
    const fallbackIdea = prev?.idea || 'Key insight';
    beats.push({
      template: kit.fallbackTemplate,
      idea: fallbackIdea,
      ...(usesCast ? { set: prev?.set ?? 'town-square' } : {}),
    });
  }

  const middlePool = kit.middleTemplates;

  const normalized = beats.map((beat, idx) => ({
    template: normalizeTemplateForStyle(style, beat.template, idx, beats.length),
    idea: beat.idea,
    ...(beat.set ? { set: beat.set } : {}),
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
  style: ReadyVideoStyleId,
  template: string,
  slots: Record<string, unknown>,
  narration: string,
  paceMul: number
): number {
  const kit = getStyleKit(style);
  const chars = estimateSlotsTextLength(slots, narration);
  const textDuration = 2.4 + chars / 22;
  const kitMin = kit.minDuration(template, slots);
  const base = Math.max(textDuration, kitMin);
  const maxUnscaled = Math.max(7.8, kitMin);
  const maxScaled = Math.max(8.8, kitMin * paceMul);
  const scaled = Math.min(maxUnscaled, Math.max(2.4, base)) * paceMul;
  return Number(Math.min(maxScaled, Math.max(2.2, scaled)).toFixed(2));
}

function getTemplateSpecPrompt(style: ReadyVideoStyleId): string {
  return getStyleKit(style).specPrompt;
}

function findMatchingPaletteFromMeta(
  styleId: ReadyVideoStyleId,
  metaPalette: string[]
): StylePalette {
  const styleDef = getStyleById(styleId);
  const pool = styleDef.palettes.length > 0 ? styleDef.palettes : [getPaletteForStyle(styleId)];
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

  const forcedStyle: ReadyVideoStyleId | null = isReadyConcreteStyleId(input.style)
    ? input.style
    : null;
  const allKits = getAllStyleKits();
  const visibleKits = forcedStyle ? [getStyleKit(forcedStyle)] : allKits;

  // =========================================================================
  // STAGE 1: PLAN (beats + style resolution, maxOutputTokens: 2048)
  // =========================================================================
  input.onProgress?.({
    stage: 'plan',
    message: 'Planning story beats and template flow...',
    percent: 5,
  });

  const isScriptSource = input.mode === 'script' || input.uploadedFileType === 'text';

  const selectionRules = forcedStyle
    ? `- Set resolvedStyle to "${forcedStyle}".`
    : `- Choose resolvedStyle from (${READY_VIDEO_STYLE_IDS.join(', ')}):\n${allKits
        .map((k) => `  * ${k.selectionHint}`)
        .join('\n')}`;

  const templatesRules = visibleKits
    .map(
      (k) =>
        `  * For "${k.id}": ${k.templates.join(', ')}. (First beat MUST be "${k.firstBeat}"; last beat MUST be "${k.lastBeat}".)`
    )
    .join('\n');

  const anyCastKit = visibleKits.some((k) => Boolean(k.usesCast));
  const castRules = anyCastKit
    ? `\n- If resolvedStyle is "2d-character", ALSO include:
  * "cast": 1-4 consistent characters ({ "id": "c1", "name": "...", "age": "child"|"adult"|"elder", "gender": "male"|"female", "skin": 1..6, "hair": "short"|"long"|"bun"|"curly"|"bald", "hairColor": "black"|"brown"|"gray"|"white"|"red"|"blonde", "beard": "none"|"short"|"full", "headwear": "none"|"cap"|"turban"|"scarf"|"hat", "outfit": "tunic"|"shirt"|"dress"|"robe"|"suit", "topColor": "#hex", "bottomColor": "#hex" }) with distinct outfit colors.
  * "set" on each beat from (${SET_NAMES.join(', ')}).`
    : '';

  const planSystem = `You are a senior motion-graphics video director for JEXRA.
Plan exactly ${targetSceneCount} concise visual beats for a short video. Do NOT design layers, coordinates, or CSS.

RULES:
- Preserve the user's exact language (e.g. Bengali, Hindi, Arabic, English). Detect the main language code ("bn", "hi", "ar", "en", etc.).
- When writing Bengali ("bn"), write natural crisp Bengali without adding emojis inside text.
${selectionRules}
- Available templates:
${templatesRules}${castRules}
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
  const kit = getStyleKit(resolvedStyle);
  const styleDef = getStyleById(resolvedStyle);
  const palette = getPaletteForStyle(resolvedStyle, input.paletteId);
  const resolvedCast: CharacterSpec[] | undefined =
    kit.usesCast && kit.validateCast
      ? kit.validateCast(parsedPlan.data.cast, palette)
      : undefined;
  const beats = normalizeBeatsSequence(
    resolvedStyle,
    parsedPlan.data.beats,
    targetSceneCount,
    Boolean(kit.usesCast)
  );
  const language = parsedPlan.data.language || 'en';
  const planTitle = input.title.trim() || parsedPlan.data.title;

  if (!forcedStyle) {
    input.onToast?.({
      type: 'info',
      title: `Auto picked ${styleDef.name}`,
      message: styleDef.tagBn,
    });
  }

  input.onProgress?.({
    stage: 'plan',
    message: `Story plan ready (${styleDef.name}, ${beats.length} scenes)...`,
    percent: 25,
    modelUsed: planRes.modelUsed,
    resolvedStyle,
    resolvedStyleName: styleDef.name,
    ...(resolvedCast ? { cast: resolvedCast } : {}),
  });

  // =========================================================================
  // STAGE 2: FILL SLOTS IN SEQUENTIAL BATCHES OF 4
  // =========================================================================
  const BATCH_SIZE = 4;
  const filledEntries: { template: string; slots: Record<string, unknown>; narration: string }[] = [];
  let lastModelUsed = planRes.modelUsed;
  let usedFallbackLayout = false;

  const castPromptSection = resolvedCast
    ? `\nCAST MEMBERS (always reference these exact "id" values in slots):\n${JSON.stringify(
        resolvedCast.map((c) => ({ id: c.id, name: c.name, age: c.age, gender: c.gender }))
      )}\n`
    : '';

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
${castPromptSection}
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
      resolvedStyle,
      resolvedStyleName: styleDef.name,
      ...(resolvedCast ? { cast: resolvedCast } : {}),
    });

    const batchPayload = batch.map((beat, offset) => ({
      sceneNumber: startIdx + offset + 1,
      template: beat.template,
      ...(beat.set ? { set: beat.set } : {}),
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
            beat.idea,
            resolvedCast ? { cast: resolvedCast, beatSet: beat.set } : undefined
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
      const simpleTemplate = kit.fallbackTemplate;
      batchResolved = batch.map((beat) => {
        const fallbackSlots = kit.buildFallbackSlots(beat.idea);
        const validated = validateAndClampTemplateSlots(
          resolvedStyle,
          simpleTemplate,
          fallbackSlots,
          beat.idea,
          resolvedCast ? { cast: resolvedCast, beatSet: beat.set } : undefined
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
      resolvedStyle,
      resolvedStyleName: styleDef.name,
      ...(resolvedCast ? { cast: resolvedCast } : {}),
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
    computeSceneDuration(resolvedStyle, entry.template, entry.slots, entry.narration, paceMul)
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
      uploadedImageId: input.uploadedImageId || undefined,
      cast: resolvedCast,
      set: beats[idx]?.set,
      transitionOut: {
        type: transitionType,
        duration: transitionDuration,
      },
    });

    // If user uploaded a reference image and this scene doesn't already feature it inside a frame, feature it cleanly as a dimmed backdrop on hero scene 1 (or 0)
    const alreadyFeatured = Boolean(
      input.uploadedImageId &&
        scene.layers.some((l) => l.type === 'image' && l.imageId === input.uploadedImageId)
    );
    if (input.uploadedImageId && !alreadyFeatured && !kit.usesCast && idx === Math.min(1, filledEntries.length - 1)) {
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
      fontFamily: kit.defaultFontFamily,
      style: resolvedStyle,
      ...(resolvedCast ? { cast: resolvedCast } : {}),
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
    ...(resolvedCast ? { cast: resolvedCast } : {}),
    beats,
  };

  input.onProgress?.({
    stage: 'preview',
    message: 'Preparing canvas preview and fonts...',
    percent: 90,
    modelUsed: lastModelUsed,
    resolvedStyle,
    resolvedStyleName: styleDef.name,
    ...(resolvedCast ? { cast: resolvedCast } : {}),
  });

  input.onProgress?.({
    stage: 'idle',
    message: 'Video ready',
    percent: 100,
    modelUsed: lastModelUsed,
    resolvedStyle,
    resolvedStyleName: styleDef.name,
    ...(resolvedCast ? { cast: resolvedCast } : {}),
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
    const resolvedStyle: ReadyVideoStyleId = resolveReadyStyleId(sceneDoc.meta.style);
    const kit = getStyleKit(resolvedStyle);
    const pace: VideoPace = params.pace ?? 'normal';
    const palette = params.paletteId
      ? getPaletteForStyle(resolvedStyle, params.paletteId)
      : findMatchingPaletteFromMeta(resolvedStyle, sceneDoc.meta.palette);
    const cast =
      kit.usesCast && kit.validateCast
        ? kit.validateCast(sceneDoc.meta.cast, palette)
        : undefined;
    const castHint = cast
      ? `\nCAST (keep exact character ids): ${JSON.stringify(
          cast.map((c) => ({ id: c.id, name: c.name }))
        )}`
      : '';

    const systemInstruction = `You are regenerating ONE scene for a ${getStyleById(resolvedStyle).name} video in JEXRA.
Return ONLY valid JSON: { "slots": { ... }, "narration": "..." }
Use template "${target.template}".${castHint}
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
      const beatSet = target.background.set?.name;
      const validated = validateAndClampTemplateSlots(
        resolvedStyle,
        target.template,
        parsed.slots ?? {},
        fallbackIdea,
        cast ? { cast, beatSet } : undefined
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
