import {
  callGemini,
  callGeminiStream,
  CallGeminiResult,
  CallGeminiStreamOptions,
  filterModelsByKeyType,
  GeminiApiError,
  normalizeModelId,
} from '@/services/gemini';
import {
  LlmAuthError,
  LlmBadResponseError,
  LlmCapabilities,
  LlmError,
  LlmNetworkError,
  LlmProvider,
  LlmRateLimitError,
  LlmRequest,
  LlmResult,
  LlmTimeoutError,
  LlmUsage,
} from './provider';

export type GeminiStreamTransport = (
  prompt: string,
  options: CallGeminiStreamOptions
) => Promise<CallGeminiResult>;

function extractRetryAfterSec(msg: string): number | undefined {
  const m = msg.match(/retry(?:\s+after|\s+in)?\s+(\d+(?:\.\d+)?)\s*s/i);
  if (m) {
    const val = Math.ceil(Number(m[1]));
    if (Number.isFinite(val) && val > 0) return val;
  }
  return undefined;
}

export function classifyLlmError(err: unknown, requestedModel?: string): LlmError {
  if (err instanceof LlmError) {
    return err;
  }

  const msg = err instanceof Error ? err.message : String(err || 'Unknown model error');
  const lower = msg.toLowerCase();
  const status = err instanceof GeminiApiError ? err.status : undefined;
  const model =
    (err instanceof GeminiApiError && err.model) || requestedModel || undefined;
  const usage: LlmUsage | undefined =
    err instanceof GeminiApiError && err.usage ? { ...err.usage } : undefined;

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('no gemini api key configured') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('permission denied') ||
    (lower.includes('api key') && (lower.includes('invalid') || lower.includes('expired') || lower.includes('missing'))) ||
    /\b40[13]\b/.test(lower)
  ) {
    return new LlmAuthError(msg, { status: status ?? 403, model, usage, cause: err });
  }

  if (
    status === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return new LlmRateLimitError(msg, {
      status: status ?? 429,
      model,
      usage,
      retryAfterSec: extractRetryAfterSec(msg),
      cause: err,
    });
  }

  if (
    (err instanceof GeminiApiError && (err.isIdleTimeout || err.isCallTimeout)) ||
    status === 504 ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('stalled') ||
    lower.includes('per-call cap') ||
    lower.includes('deadline')
  ) {
    return new LlmTimeoutError(msg, { status: status ?? 504, model, usage, cause: err });
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 422 ||
    lower.includes('empty response') ||
    lower.includes('empty stream') ||
    lower.includes('returned an empty') ||
    lower.includes('invalid json') ||
    lower.includes('unexpected token') ||
    lower.includes('response returned zero') ||
    lower.includes('0 usable shots') ||
    lower.includes('safety') ||
    lower.includes('blocked') ||
    lower.includes('schema') ||
    lower.includes('no compatible gemini model')
  ) {
    return new LlmBadResponseError(msg, { status, model, usage, cause: err });
  }

  return new LlmNetworkError(msg, { status, model, usage, cause: err });
}

export async function resolveGeminiModelId(requestedModel?: string): Promise<string> {
  if (requestedModel && requestedModel.trim()) {
    return normalizeModelId(requestedModel);
  }
  try {
    const { useAppStore } = await import('@/store/useAppStore');
    const state = useAppStore.getState();
    const eligible = filterModelsByKeyType(state.models, state.settings.keyType);
    const chosen = state.settings.selectedModel || eligible[0]?.id || state.models[0]?.id || '';
    if (chosen.trim()) {
      return normalizeModelId(chosen);
    }
  } catch {
    // Store unavailable in isolated Node environment
  }
  return 'gemini-2.5-flash';
}

export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini';
  readonly capabilities: LlmCapabilities = {
    streaming: true,
    vision: true,
    systemInstruction: true,
    jsonMode: true,
    thinkingControl: true,
  };

  async resolveModel(requestedModel?: string): Promise<string> {
    return resolveGeminiModelId(requestedModel);
  }

  async generate(request: LlmRequest): Promise<LlmResult> {
    const model = await this.resolveModel(request.model);
    try {
      const res = await callGemini(request.prompt, {
        model: request.model || model,
        systemInstruction: request.systemInstruction,
        temperature: request.temperature,
        maxOutputTokens: request.maxOutputTokens,
        thinking: request.thinking,
        thinkingBudget: request.thinkingBudget,
        responseMimeType: request.responseMimeType,
        responseSchema: request.responseSchema,
        parts: request.parts,
        signal: request.signal,
        suppressToast: request.suppressToast ?? true,
        retryCount: request.maxAttempts ? (Math.min(3, Math.max(1, request.maxAttempts)) as 1 | 2 | 3) : 1,
      });
      return {
        text: res.text,
        modelUsed: res.modelUsed || model,
        usedFallback: res.usedFallback,
        attempts: res.attempts,
        finishReason: res.finishReason,
        usage: { ...res.usage },
        raw: res.raw,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      throw classifyLlmError(err, model);
    }
  }

  async stream(request: LlmRequest): Promise<LlmResult> {
    const model = await this.resolveModel(request.model);
    try {
      const res = await callGeminiStream(request.prompt, {
        model: request.model || model,
        systemInstruction: request.systemInstruction,
        temperature: request.temperature,
        maxOutputTokens: request.maxOutputTokens,
        thinking: request.thinking,
        thinkingBudget: request.thinkingBudget,
        responseMimeType: request.responseMimeType,
        responseSchema: request.responseSchema,
        parts: request.parts,
        signal: request.signal,
        suppressToast: request.suppressToast ?? true,
        idleTimeoutMs: request.idleTimeoutMs,
        timeoutMs: request.timeoutMs,
        maxAttempts: request.maxAttempts,
        onChunk: request.onChunk,
      });
      return {
        text: res.text,
        modelUsed: res.modelUsed || model,
        usedFallback: res.usedFallback,
        attempts: res.attempts,
        finishReason: res.finishReason,
        usage: { ...res.usage },
        raw: res.raw,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      throw classifyLlmError(err, model);
    }
  }
}

export function createTransportLlmProvider(
  transport: GeminiStreamTransport,
  options: { name?: string; vision?: boolean; defaultModel?: string } = {}
): LlmProvider {
  const defaultModel = options.defaultModel || 'gemini-2.5-flash';
  return {
    name: options.name || 'gemini-transport',
    capabilities: {
      streaming: true,
      vision: options.vision ?? true,
      systemInstruction: true,
      jsonMode: true,
      thinkingControl: true,
    },
    async resolveModel(requestedModel?: string) {
      return requestedModel?.trim() ? normalizeModelId(requestedModel) : defaultModel;
    },
    async generate(request: LlmRequest) {
      return this.stream(request);
    },
    async stream(request: LlmRequest) {
      const model = request.model?.trim() ? normalizeModelId(request.model) : defaultModel;
      try {
        const res = await transport(request.prompt, {
          model,
          systemInstruction: request.systemInstruction,
          temperature: request.temperature,
          maxOutputTokens: request.maxOutputTokens,
          thinking: request.thinking,
          thinkingBudget: request.thinkingBudget,
          responseMimeType: request.responseMimeType,
          responseSchema: request.responseSchema,
          parts: request.parts,
          signal: request.signal,
          suppressToast: request.suppressToast ?? true,
          idleTimeoutMs: request.idleTimeoutMs,
          timeoutMs: request.timeoutMs,
          maxAttempts: request.maxAttempts,
          onChunk: request.onChunk,
        });
        return {
          text: res.text,
          modelUsed: res.modelUsed || model,
          usedFallback: res.usedFallback,
          attempts: res.attempts,
          finishReason: res.finishReason,
          usage: { ...res.usage },
          raw: res.raw,
        };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        throw classifyLlmError(err, model);
      }
    },
  };
}

let sharedGeminiProvider: GeminiProvider | null = null;

export function getGeminiProvider(): LlmProvider {
  if (!sharedGeminiProvider) {
    sharedGeminiProvider = new GeminiProvider();
  }
  return sharedGeminiProvider;
}

export function getActiveProvider(): LlmProvider {
  return getGeminiProvider();
}
