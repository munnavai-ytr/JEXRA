import {
  LlmAuthError,
  LlmBadResponseError,
  LlmError,
  LlmNetworkError,
  LlmOverloadedError,
  LlmRateLimitError,
  LlmTimeoutError,
} from '@/lib/llm/provider';
import { SceneDocument, SceneItem } from '@/lib/sceneSchema';
import type { GeneratedVideoCode } from '@/lib/codeVideo/types';
import {
  filterModelsByKeyType,
  isLiteModelId,
  isOverloadStatusOrMessage,
  normalizeModelId,
} from '@/services/gemini';
import { GeminiModel, KeyType } from '@/lib/types';
import {
  editGeneratedVideoCode,
  generateBasicFallbackProject as generateBasicFallbackStudioProject,
  GenerateVideoInput,
  GenerationProgress,
  GenerationStage,
  regenerateSingleStudioScene,
  runCodeToVideoStudioEngine,
  SkillGenerationSelection,
  SkillPolishMeta,
  VideoPlan,
} from './engine';

export type {
  GenerationStage,
  GenerationProgress,
  VideoPlan,
  GenerateVideoInput,
  SkillGenerationSelection,
  SkillPolishMeta,
};

export interface GeneratorErrorActionInfo {
  errorClass: string;
  message: string;
  isAuthError: boolean;
  isRateLimit: boolean;
  isOverloaded: boolean;
  isTimeout: boolean;
  retryAfterSec?: number;
  attempts?: number;
  modelsCount?: number;
  suggestedLiteModel?: string;
}

export function pickSuggestedLiteModel(
  models: GeminiModel[] = [],
  keyType: KeyType = 'free',
  currentModel?: string
): string | undefined {
  const current = currentModel ? normalizeModelId(currentModel) : '';
  const eligible = filterModelsByKeyType(models, keyType);
  const liteMatch = eligible.find((m) => isLiteModelId(m.id) && m.id !== current);
  if (liteMatch) return liteMatch.id;
  const anyFlashMatch = eligible.find((m) => /flash/i.test(m.id) && m.id !== current);
  if (anyFlashMatch) return anyFlashMatch.id;
  if (current !== 'gemini-2.5-flash-lite') {
    return 'gemini-2.5-flash-lite';
  }
  return undefined;
}

export function describeGeneratorError(
  err: unknown,
  opts?: { currentModel?: string; availableModels?: GeminiModel[]; keyType?: KeyType }
): GeneratorErrorActionInfo {
  const currentModel =
    (err instanceof LlmError && err.model) || opts?.currentModel || 'selected model';
  const suggestedLiteModel = pickSuggestedLiteModel(
    opts?.availableModels,
    opts?.keyType ?? 'free',
    currentModel
  );

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      errorClass: 'LlmNetworkError',
      message: 'You appear to be offline. Reconnect to the internet and tap Try again.',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
    };
  }

  if (err instanceof LlmAuthError) {
    return {
      errorClass: err.errorClass,
      message:
        'Your API key was rejected or lacks permission. Open Settings or run Test key to verify your key.',
      isAuthError: true,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
    };
  }

  if (err instanceof LlmOverloadedError) {
    const attempts = Math.max(1, err.attempts ?? 1);
    const modelsCount = Math.max(1, err.modelChain?.length ?? 1);
    return {
      errorClass: err.errorClass,
      message: `Google's AI is busy right now. This is not your internet. We tried ${attempts} time${attempts === 1 ? '' : 's'} on ${modelsCount} model${modelsCount === 1 ? '' : 's'}.`,
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: true,
      isTimeout: false,
      attempts,
      modelsCount,
      suggestedLiteModel,
    };
  }

  if (err instanceof LlmRateLimitError) {
    const waitSec = err.retryAfterSec ?? 20;
    const msg = err.isDailyQuota
      ? `Free daily limit reached for ${currentModel}. Switch to a lighter model or use Basic layout (no AI).`
      : `Free limit reached for ${currentModel}. Wait ${waitSec} seconds or use a lighter model.`;
    return {
      errorClass: err.errorClass,
      message: msg,
      isAuthError: false,
      isRateLimit: true,
      isOverloaded: false,
      isTimeout: false,
      retryAfterSec: waitSec,
      suggestedLiteModel,
    };
  }

  if (err instanceof LlmTimeoutError) {
    return {
      errorClass: err.errorClass,
      message:
        'The AI model took too long to respond. Tap Try again, choose a lighter model, or use Basic layout (no AI).',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: true,
      suggestedLiteModel,
    };
  }

  if (err instanceof LlmBadResponseError) {
    return {
      errorClass: err.errorClass,
      message:
        'The model returned an unusable or blocked response. Tap Try again or simplify your prompt.',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
      suggestedLiteModel,
    };
  }

  if (err instanceof LlmNetworkError) {
    return {
      errorClass: err.errorClass,
      message:
        'Network error while reaching the AI service. Check your connection and tap Try again.',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
    };
  }

  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key') ||
    lower.includes('403') ||
    lower.includes('401')
  ) {
    return {
      errorClass: 'LlmAuthError',
      message:
        'Your API key was rejected or lacks permission. Open Settings or run Test key to verify your key.',
      isAuthError: true,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
    };
  }

  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return {
      errorClass: 'LlmRateLimitError',
      message: `Free limit reached for ${currentModel}. Wait 20 seconds or use a lighter model.`,
      isAuthError: false,
      isRateLimit: true,
      isOverloaded: false,
      isTimeout: false,
      retryAfterSec: 20,
      suggestedLiteModel,
    };
  }

  if (isOverloadStatusOrMessage(undefined, msg)) {
    return {
      errorClass: 'LlmOverloadedError',
      message: `Google's AI is busy right now. This is not your internet. We tried ${currentModel}.`,
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: true,
      isTimeout: false,
      attempts: 1,
      modelsCount: 1,
      suggestedLiteModel,
    };
  }

  if (
    lower.includes('stalled') ||
    lower.includes('idle') ||
    lower.includes('budget') ||
    lower.includes('per-call cap') ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  ) {
    return {
      errorClass: 'LlmTimeoutError',
      message:
        'The AI model took too long to respond. Tap Try again or switch to a lighter model.',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: true,
      suggestedLiteModel,
    };
  }

  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('network request failed')) {
    return {
      errorClass: 'LlmNetworkError',
      message:
        'Network request failed while reaching the AI service. Check your connection and tap Try again.',
      isAuthError: false,
      isRateLimit: false,
      isOverloaded: false,
      isTimeout: false,
    };
  }

  return {
    errorClass: err instanceof LlmError ? err.errorClass : err instanceof Error ? err.name : 'Error',
    message: msg || 'Video generation failed. Please try again.',
    isAuthError: false,
    isRateLimit: false,
    isOverloaded: false,
    isTimeout: false,
  };
}

export function formatGeneratorError(err: unknown): string {
  return describeGeneratorError(err).message;
}

export async function generateVideoProject(
  input: GenerateVideoInput
): Promise<{
  videoCode: GeneratedVideoCode;
  sceneDoc?: SceneDocument;
  plan: VideoPlan;
  modelUsed: string;
  polishMeta?: SkillPolishMeta;
}> {
  return runCodeToVideoStudioEngine(input);
}

export async function editCodeVideoProject(params: {
  videoCode: GeneratedVideoCode;
  instruction: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<{ videoCode: GeneratedVideoCode; modelUsed: string }> {
  return editGeneratedVideoCode(params);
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
