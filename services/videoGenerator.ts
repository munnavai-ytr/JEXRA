import { SceneDocument, SceneItem } from '@/lib/sceneSchema';
import {
  generateBasicFallbackProject as generateBasicFallbackStudioProject,
  GenerateVideoInput,
  GenerationProgress,
  GenerationStage,
  regenerateSingleStudioScene,
  runStudioEngine,
  VideoPlan,
} from './engine';

export type { GenerationStage, GenerationProgress, VideoPlan, GenerateVideoInput };

export function formatGeneratorError(err: unknown): string {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'You appear to be offline. Reconnect to the internet and tap Retry.';
  }
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes('api_key_invalid') || lower.includes('api key') || lower.includes('403')) {
    return 'Your Gemini API key appears invalid or lacks permission. Verify your key in Settings.';
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return 'Gemini rate limit reached (429). Switch to a Flash model or enable Backup Model fallback in Settings.';
  }
  if (lower.includes('stalled') || lower.includes('idle')) {
    return msg;
  }
  if (lower.includes('budget') || lower.includes('per-call cap') || lower.includes('timeout')) {
    return msg;
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Network request failed while reaching Gemini. Check your connection and retry.';
  }
  return msg || 'Video generation failed. Please try again.';
}

export async function generateVideoProject(
  input: GenerateVideoInput
): Promise<{ sceneDoc: SceneDocument; plan: VideoPlan; modelUsed: string }> {
  return runStudioEngine(input);
}

export async function generateBasicFallbackProject(
  input: GenerateVideoInput
): Promise<{ sceneDoc: SceneDocument; plan: VideoPlan; modelUsed: string }> {
  return generateBasicFallbackStudioProject(input);
}

export async function regenerateSingleScene(params: {
  sceneDoc: SceneDocument;
  sceneIndex: number;
  uploadedImageId?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ scene: SceneItem; modelUsed: string }> {
  return regenerateSingleStudioScene(params);
}
