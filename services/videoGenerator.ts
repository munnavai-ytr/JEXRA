import { z } from 'zod';
import { callGemini } from './gemini';
import {
  getDimensionsForAspect,
  normalizeAndClampScene,
  normalizeAndClampSceneDocument,
  SCENE_RESPONSE_SCHEMA,
  SceneDocument,
  SceneDocumentSchema,
  SceneItem,
  SceneItemSchema,
  SINGLE_SCENE_RESPONSE_SCHEMA,
} from '@/lib/sceneSchema';
import { AspectRatio, DurationPreset, ProjectMode, VideoResolution } from '@/lib/types';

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
  model?: string;
  signal?: AbortSignal;
  onProgress?: (progress: GenerationProgress) => void;
}

const PlanSceneSchema = z.object({
  sceneNumber: z.number().int().positive(),
  purpose: z.string().min(1),
  duration: z.number().min(1).max(60),
  visualSummary: z.string().min(1),
  narration: z.string().default(''),
  useUploadedImage: z.boolean().optional(),
});

const PlanSchema = z.object({
  title: z.string().min(1),
  language: z.string().default('en'),
  totalDuration: z.number().min(3).max(180),
  palette: z.array(z.string()).min(2).max(6),
  scenes: z.array(PlanSceneSchema).min(1).max(12),
});

export type VideoPlan = z.infer<typeof PlanSchema>;

const PLAN_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  required: ['title', 'language', 'totalDuration', 'palette', 'scenes'],
  properties: {
    title: { type: 'STRING' },
    language: { type: 'STRING' },
    totalDuration: { type: 'NUMBER' },
    palette: { type: 'ARRAY', items: { type: 'STRING' } },
    scenes: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['sceneNumber', 'purpose', 'duration', 'visualSummary', 'narration'],
        properties: {
          sceneNumber: { type: 'INTEGER' },
          purpose: { type: 'STRING' },
          duration: { type: 'NUMBER' },
          visualSummary: { type: 'STRING' },
          narration: { type: 'STRING' },
          useUploadedImage: { type: 'BOOLEAN' },
        },
      },
    },
  },
};

function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1].trim();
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

export function formatGeneratorError(err: unknown): string {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'You appear to be offline. Reconnect to the internet and tap Retry.';
  }

  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('api key') || lower.includes('403') || lower.includes('permission_denied')) {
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
  const { width, height } = getDimensionsForAspect(input.aspect, input.resolution);

  // =========================================================================
  // STAGE 1: PLAN
  // =========================================================================
  input.onProgress?.({
    stage: 'plan',
    message: 'Planning story arc, scene timing, and narration...',
    percent: 5,
  });

  const planSystem = `You are a senior motion-graphics video director for JEXRA.
Plan a structured, compelling short video from the user's input.
Rules:
- Respect the user's language (if input is in Bengali, Hindi, or includes emoji, preserve that exact language in title and narration).
- Scene 1 MUST be a strong visual hook. The final scene MUST be a clear closing takeaway or call-to-action.
- ${
    targetSec
      ? `Target total duration MUST be very close to ${targetSec} seconds across 3 to 7 scenes.`
      : 'Choose a sensible total duration (between 15 and 36 seconds) across 3 to 6 scenes.'
  }
- Provide a cohesive 4-color hex palette (dark background, primary gold/accent, secondary accent, crisp light foreground).
${
  input.uploadedImageId
    ? `- The user uploaded a reference image (id: "${input.uploadedImageId}"). Mark useUploadedImage=true on the hero scene(s) where it fits best.`
    : ''
}`;

  const planPrompt = [
    `Project Title Hint: ${input.title || 'Auto-generate a crisp title'}`,
    `Input Mode: ${input.mode}`,
    `Aspect Ratio: ${input.aspect} (${width}x${height})`,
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

  const parsedPlan = PlanSchema.safeParse(rawPlan);
  if (!parsedPlan.success) {
    throw new Error(`Stage 1 plan validation failed: ${parsedPlan.error.issues[0]?.message || 'invalid structure'}`);
  }
  const plan = parsedPlan.data;

  input.onProgress?.({
    stage: 'plan',
    message: 'Story plan ready...',
    percent: 25,
    modelUsed: planRes.modelUsed,
  });

  // =========================================================================
  // STAGE 2: BUILD SCENE JSON (with Zod validation + up to 2 auto-repairs)
  // =========================================================================
  let currentPercent = 25;
  input.onProgress?.({
    stage: 'scenes',
    message: 'Building animated canvas scenes and visual layers...',
    percent: currentPercent,
    modelUsed: planRes.modelUsed,
  });

  const buildSystem = `You are a deterministic Canvas2D motion-graphics scene compiler for JEXRA.
Convert the approved video plan into a complete Scene JSON document matching the exact schema.

CRITICAL CONSTRAINTS:
1. Supported layer types ONLY: "text", "shape", "image", "line", "particles".
2. Supported shape values ONLY: "rect", "roundRect", "circle".
3. Supported animation presets ONLY: "fadeIn", "fadeOut", "slideUp", "slideLeft", "zoomIn", "popIn", "typewriter", "float", "pulse", "spin".
4. Supported easing values ONLY: "linear", "easeOut", "easeInOut", "backOut".
5. Supported transitionOut types ONLY: "fade", "slide", "zoom", "wipe", "none".
6. Normalized coordinates 0-1:
   - Keep text layers safely inside x: 0.14..0.86, y: 0.16..0.84, maxWidth: 0.72..0.84.
   - Keep text short, punchy, and scannable (max ~8-12 words per text layer) with high contrast against the background.
   - Reference fontSize values at a 1080px scale (titles 56-78, subtitles 30-42, captions 24-30).
7. Visual variety & craft:
   - Combine decorative shapes/lines, subtle particles, and clear foreground typography.
   - Vary animation presets across layers and scenes (never use identical animations everywhere).
   - Scene 1 must grab attention immediately; the final scene must feel like a polished outro.
   - Use the provided language ("${plan.language}") consistently in all text layers and narrations.
${
  input.uploadedImageId
    ? `8. User uploaded image ID: "${input.uploadedImageId}". Include at least one scene using background.type="image" with background.imageId="${input.uploadedImageId}" OR an "image" layer with imageId="${input.uploadedImageId}" (x: 0.5, y: 0.42, w: 0.72, h: 0.42).`
    : ''
}`;

  const buildPrompt = `Build the complete Scene JSON for:
- Title: ${plan.title}
- Aspect: ${input.aspect}
- Width: ${width}, Height: ${height}, FPS: 30
- Language: ${plan.language}
- Palette: ${JSON.stringify(plan.palette)}
- Plan Scenes:
${JSON.stringify(plan.scenes, null, 2)}`;

  let buildRes = await callGemini(buildPrompt, {
    model: input.model,
    systemInstruction: buildSystem,
    maxOutputTokens: 8192,
    responseMimeType: 'application/json',
    responseSchema: SCENE_RESPONSE_SCHEMA,
    signal: input.signal,
  });

  let validatedDoc: SceneDocument | null = null;
  let lastRawText = buildRes.text;

  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const parsedJson = JSON.parse(extractJsonString(lastRawText));
      const check = SceneDocumentSchema.safeParse(parsedJson);
      if (check.success) {
        validatedDoc = check.data;
        break;
      }

      if (attempt === 2) {
        throw new Error(
          `Scene JSON failed validation after auto-repair: ${check.error.issues[0]?.message || 'schema mismatch'}`
        );
      }

      const errorDetails = check.error.issues
        .slice(0, 6)
        .map((iss) => `${iss.path.join('.')}: ${iss.message}`)
        .join('; ');

      input.onProgress?.({
        stage: 'scenes',
        message: `Auto-repairing scene schema (attempt ${attempt + 1}/2)...`,
        percent: currentPercent,
        modelUsed: buildRes.modelUsed,
        repairAttempt: attempt + 1,
      });

      buildRes = await callGemini(
        `Fix the following Scene JSON so it strictly satisfies the schema.\nValidation errors: ${errorDetails}\n\nInvalid JSON:\n${lastRawText}`,
        {
          model: input.model,
          systemInstruction: buildSystem,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
          responseSchema: SCENE_RESPONSE_SCHEMA,
          signal: input.signal,
        }
      );
      lastRawText = buildRes.text;
    } catch (parseOrValidationErr) {
      if (attempt === 2) {
        throw parseOrValidationErr instanceof Error
          ? parseOrValidationErr
          : new Error('Failed to build valid scene JSON.');
      }

      input.onProgress?.({
        stage: 'scenes',
        message: `Repairing malformed JSON output (attempt ${attempt + 1}/2)...`,
        percent: currentPercent,
        modelUsed: buildRes.modelUsed,
        repairAttempt: attempt + 1,
      });

      buildRes = await callGemini(
        `Your previous response was not valid JSON (${parseOrValidationErr instanceof Error ? parseOrValidationErr.message : 'parse error'}). Return ONLY valid JSON matching the Scene schema for plan "${plan.title}".\nPrevious output:\n${lastRawText.slice(0, 4000)}`,
        {
          model: input.model,
          systemInstruction: buildSystem,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
          responseSchema: SCENE_RESPONSE_SCHEMA,
          signal: input.signal,
        }
      );
      lastRawText = buildRes.text;
    }
  }

  if (!validatedDoc) {
    throw new Error('Unable to produce a valid Scene JSON document.');
  }

  currentPercent = 70;
  input.onProgress?.({
    stage: 'scenes',
    message: 'Scenes validated and styled...',
    percent: currentPercent,
    modelUsed: buildRes.modelUsed,
  });

  const clampedDoc = normalizeAndClampSceneDocument(
    validatedDoc,
    input.aspect,
    input.resolution
  );

  input.onProgress?.({
    stage: 'preview',
    message: 'Preparing canvas preview and fonts...',
    percent: 90,
    modelUsed: buildRes.modelUsed,
  });

  input.onProgress?.({
    stage: 'idle',
    message: 'Video ready',
    percent: 100,
    modelUsed: buildRes.modelUsed,
  });

  return {
    sceneDoc: clampedDoc,
    plan,
    modelUsed: buildRes.modelUsed,
  };
}

export async function regenerateSingleScene(params: {
  sceneDoc: SceneDocument;
  sceneIndex: number;
  uploadedImageId?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ scene: SceneItem; modelUsed: string }> {
  const { sceneDoc, sceneIndex } = params;
  const target = sceneDoc.scenes[sceneIndex];
  if (!target) {
    throw new Error('Target scene not found.');
  }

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
