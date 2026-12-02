import {
  LlmAuthError,
  LlmBadResponseError,
  LlmError,
  LlmNetworkError,
  LlmRateLimitError,
  LlmTimeoutError,
} from '@/lib/llm/provider';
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

export interface GeneratorErrorActionInfo {
  errorClass: string;
  message: string;
  isAuthError: boolean;
  isRateLimit: boolean;
  isTimeout: boolean;
  retryAfterSec?: number;
}

export function describeGeneratorError(err: unknown): GeneratorErrorActionInfo {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      errorClass: 'LlmNetworkError',
      message: 'You appear to be offline. Reconnect to the internet and tap Try again.',
      isAuthError: false,
      isRateLimit: false,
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
      isTimeout: false,
    };
  }

  if (err instanceof LlmRateLimitError) {
    const waitHint = err.retryAfterSec
      ? ` Wait about ${err.retryAfterSec}s, then tap Try again`
      : ' Wait a moment and tap Try again';
    return {
      errorClass: err.errorClass,
      message: `Rate limit reached.${waitHint}, or switch to a Flash model in Settings.`,
      isAuthError: false,
      isRateLimit: true,
      isTimeout: false,
      retryAfterSec: err.retryAfterSec,
    };
  }

  if (err instanceof LlmTimeoutError) {
    return {
      errorClass: err.errorClass,
      message:
        'The AI model took too long to respond. Tap Try again, choose a faster Flash model, or Make a basic version.',
      isAuthError: false,
      isRateLimit: false,
      isTimeout: true,
    };
  }

  if (err instanceof LlmBadResponseError) {
    return {
      errorClass: err.errorClass,
      message:
        'The model returned an unusable or blocked response. Tap Try again or simplify your prompt.',
      isAuthError: false,
      isRateLimit: false,
      isTimeout: false,
    };
  }

  if (err instanceof LlmNetworkError) {
    return {
      errorClass: err.errorClass,
      message:
        'Network error while reaching the AI service. Check your connection and tap Try again.',
      isAuthError: false,
      isRateLimit: false,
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
      isTimeout: false,
    };
  }

  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return {
      errorClass: 'LlmRateLimitError',
      message:
        'Rate limit reached (429). Wait a moment and tap Try again, or switch to a Flash model in Settings.',
      isAuthError: false,
      isRateLimit: true,
      isTimeout: false,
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
        'The AI model took too long to respond. Tap Try again or switch to a faster Flash model.',
      isAuthError: false,
      isRateLimit: false,
      isTimeout: true,
    };
  }

  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return {
      errorClass: 'LlmNetworkError',
      message:
        'Network request failed while reaching the AI service. Check your connection and tap Try again.',
      isAuthError: false,
      isRateLimit: false,
      isTimeout: false,
    };
  }

  return {
    errorClass: err instanceof LlmError ? err.errorClass : err instanceof Error ? err.name : 'Error',
    message: msg || 'Video generation failed. Please try again.',
    isAuthError: false,
    isRateLimit: false,
    isTimeout: false,
  };
}

export function formatGeneratorError(err: unknown): string {
  return describeGeneratorError(err).message;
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
