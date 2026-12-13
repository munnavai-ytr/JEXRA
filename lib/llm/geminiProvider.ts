import {
  callGemini,
  callGeminiStream,
  CallGeminiResult,
  CallGeminiStreamOptions,
  GeminiApiError,
  isGenuineNetworkError,
  isOverloadStatusOrMessage,
  isRateLimitStatusOrMessage,
  normalizeModelId,
  parseGoogleErrorDetails,
} from '@/services/gemini';
import {
  LlmAuthError,
  LlmBadResponseError,
  LlmCapabilities,
  LlmError,
  LlmNetworkError,
  LlmOverloadedError,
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

export function classifyLlmError(err: unknown, requestedModel?: string): LlmError {
  if (err instanceof LlmError) {
    return err;
  }

  const msg = err instanceof Error ? err.message : String(err || 'Unknown model error');
  const lower = msg.toLowerCase();
  const apiErr = err instanceof GeminiApiError ? err : undefined;
  const status =
    apiErr?.status ??
    (typeof err === 'object' && err !== null && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined);
  const model = apiErr?.model || requestedModel || undefined;
  const usage: LlmUsage | undefined = apiErr?.usage ? { ...apiErr.usage } : undefined;
  const metaOpts = {
    status,
    model,
    usage,
    finishReason: apiErr?.finishReason,
    maxOutputTokens: apiErr?.maxOutputTokens,
    responseFailureKind: apiErr?.responseFailureKind,
    attempts: apiErr?.attempts,
    waitedMs: apiErr?.waitedMs,
    elapsedMs: apiErr?.elapsedMs,
    timeoutPhase: apiErr?.timeoutPhase,
    sawOverload: apiErr?.sawOverload,
    noBackupModelsSelected: apiErr?.noBackupModelsSelected,
    modelChain: apiErr?.modelChain,
    modelTimings: apiErr?.modelTimings,
    switchReasons: apiErr?.switchReasons,
    thinkingAdjusted: apiErr?.thinkingAdjusted,
    requestSent: apiErr?.requestSent,
    httpStatus: apiErr?.httpStatus ?? status,
    headersMs: apiErr?.headersMs,
    firstDataMs: apiErr?.firstDataMs,
    cause: err,
  };

  if (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('no gemini api key configured') ||
    lower.includes('invalid api key') ||
    lower.includes('permission_denied') ||
    lower.includes('permission denied') ||
    (lower.includes('api key') &&
      (lower.includes('invalid') || lower.includes('expired') || lower.includes('missing'))) ||
    /\b40[13]\b/.test(lower)
  ) {
    return new LlmAuthError(msg, { ...metaOpts, status: status ?? 403 });
  }

  const parsed = parseGoogleErrorDetails(
    typeof err === 'object' && err !== null && 'error' in err ? err : undefined,
    msg,
    status
  );

  if (apiErr?.isRateLimit || parsed.isRateLimit || isRateLimitStatusOrMessage(status, msg)) {
    return new LlmRateLimitError(msg, {
      ...metaOpts,
      status: status ?? 429,
      retryAfterSec: apiErr?.retryAfterSec ?? parsed.retryAfterSec,
      isDailyQuota: apiErr?.isDailyQuota ?? parsed.isDailyQuota,
      quotaMetric: apiErr?.quotaMetric ?? parsed.quotaMetric,
    });
  }

  if (apiErr?.isOverloaded || parsed.isOverloaded || isOverloadStatusOrMessage(status, msg)) {
    return new LlmOverloadedError(msg, {
      ...metaOpts,
      status: status ?? 503,
      sawOverload: true,
    });
  }

  if (
    (apiErr && (apiErr.isIdleTimeout || apiErr.isCallTimeout)) ||
    status === 504 ||
    (status !== 400 &&
      status !== 404 &&
      (lower.includes('timeout') ||
        lower.includes('timed out') ||
        lower.includes('stalled') ||
        lower.includes('per-call cap') ||
        lower.includes('deadline')))
  ) {
    const inferredPhase =
      apiErr?.timeoutPhase ??
      (lower.includes('deadline')
        ? 'global_deadline'
        : lower.includes('per-call cap')
          ? 'per_call_cap'
          : lower.includes('first token') || lower.includes('first response')
            ? 'ttft'
            : lower.includes('stalled')
              ? 'stream_idle'
              : undefined);
    return new LlmTimeoutError(msg, {
      ...metaOpts,
      status: status ?? 504,
      timeoutPhase: inferredPhase,
    });
  }

  if (isGenuineNetworkError(err) && status === undefined) {
    return new LlmNetworkError(msg, metaOpts);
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
    return new LlmBadResponseError(msg, metaOpts);
  }

  // Only treat as LlmNetworkError if genuinely offline/transport-related
  if (isGenuineNetworkError(err)) {
    return new LlmNetworkError(msg, metaOpts);
  }

  return new LlmBadResponseError(msg, metaOpts);
}

export async function resolveGeminiModelId(requestedModel?: string): Promise<string> {
  if (requestedModel && requestedModel.trim()) {
    return normalizeModelId(requestedModel);
  }
  try {
    const { useAppStore } = await import('@/store/useAppStore');
    const state = useAppStore.getState();
    const chosen = state.settings.selectedModel || state.models[0]?.id || '';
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
        suppressSwitchToast: request.suppressSwitchToast,
        retryCount: request.maxAttempts
          ? (Math.min(3, Math.max(1, request.maxAttempts)) as 1 | 2 | 3)
          : 1,
        maxAttempts: request.maxAttempts,
        backupEnabled: request.backupEnabled,
        fallbackOrder: request.fallbackOrder,
        onStatus: request.onStatus,
      });
      return {
        text: res.text,
        modelUsed: res.modelUsed || model,
        usedFallback: res.usedFallback,
        attempts: res.attempts,
        waitedMs: res.waitedMs,
        modelChain: res.modelChain,
        modelTimings: res.modelTimings,
        switchReasons: res.switchReasons,
        thinkingAdjusted: res.thinkingAdjusted,
        finishReason: res.finishReason,
        usage: { ...res.usage },
        requestSent: res.requestSent,
        httpStatus: res.httpStatus,
        headersMs: res.headersMs,
        firstDataMs: res.firstDataMs,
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
        suppressSwitchToast: request.suppressSwitchToast,
        idleTimeoutMs: request.idleTimeoutMs,
        firstTokenTimeoutMs: request.firstTokenTimeoutMs,
        timeoutMs: request.timeoutMs,
        maxAttempts: request.maxAttempts,
        backupEnabled: request.backupEnabled,
        fallbackOrder: request.fallbackOrder,
        onChunk: request.onChunk,
        onStatus: request.onStatus,
      });
      return {
        text: res.text,
        modelUsed: res.modelUsed || model,
        usedFallback: res.usedFallback,
        attempts: res.attempts,
        waitedMs: res.waitedMs,
        modelChain: res.modelChain,
        modelTimings: res.modelTimings,
        switchReasons: res.switchReasons,
        thinkingAdjusted: res.thinkingAdjusted,
        finishReason: res.finishReason,
        usage: { ...res.usage },
        requestSent: res.requestSent,
        httpStatus: res.httpStatus,
        headersMs: res.headersMs,
        firstDataMs: res.firstDataMs,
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
          suppressSwitchToast: request.suppressSwitchToast,
          idleTimeoutMs: request.idleTimeoutMs,
          firstTokenTimeoutMs: request.firstTokenTimeoutMs,
          timeoutMs: request.timeoutMs,
          maxAttempts: request.maxAttempts,
          backupEnabled: request.backupEnabled,
          fallbackOrder: request.fallbackOrder,
          onChunk: request.onChunk,
          onStatus: request.onStatus,
        });
        return {
          text: res.text,
          modelUsed: res.modelUsed || model,
          usedFallback: res.usedFallback,
          attempts: res.attempts,
          waitedMs: res.waitedMs,
          modelChain: res.modelChain,
          modelTimings: res.modelTimings,
          switchReasons: res.switchReasons,
          thinkingAdjusted: res.thinkingAdjusted,
          finishReason: res.finishReason,
          usage: { ...res.usage },
          requestSent: res.requestSent,
          httpStatus: res.httpStatus,
          headersMs: res.headersMs,
          firstDataMs: res.firstDataMs,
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
