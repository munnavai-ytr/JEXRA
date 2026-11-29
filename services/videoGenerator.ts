import { callGemini } from './gemini';
import {
  GenerateDirectorInput,
  GenerationProgress,
  GenerationStage,
  generateWithDirector,
  regenerateSingleDirectorScene,
  VideoPlan,
} from './director';
import {
  normalizeAndClampScene,
  SceneDocument,
  SceneItem,
  SceneItemSchema,
  SINGLE_SCENE_RESPONSE_SCHEMA,
} from '@/lib/sceneSchema';
import { VideoPace } from '@/lib/styles';

export type { GenerationStage, GenerationProgress, VideoPlan };
export type GenerateVideoInput = GenerateDirectorInput;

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
  return generateWithDirector(input);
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

  // Director + shotLibrary regeneration (covers both director shots and legacy template shots)
  if (target.template) {
    try {
      const directorRes = await regenerateSingleDirectorScene({
        sceneDoc,
        sceneIndex,
        uploadedImageId: params.uploadedImageId,
        pace: params.pace,
        model: params.model,
        signal: params.signal,
      });
      if (directorRes) return directorRes;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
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
