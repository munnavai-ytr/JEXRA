import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import { GeminiModel, KeyType, ToastItem } from '@/lib/types';

/**
 * Editable allowlist for Free-tier-friendly Gemini models.
 * When Key Type is set to 'free', only models whose ID or name contains
 * one of these keywords (case-insensitive) are shown and used.
 */
export const FREE_TIER_MODEL_KEYWORDS: string[] = ['flash', 'flash-lite'];

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

interface RawGeminiModel {
  name: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedGenerationMethods?: string[];
}

export function normalizeModelId(modelName: string): string {
  return modelName.replace(/^models\//, '').trim();
}

export function filterModelsByKeyType(models: GeminiModel[], keyType: KeyType): GeminiModel[] {
  if (keyType === 'paid') {
    return models;
  }
  const keywords = FREE_TIER_MODEL_KEYWORDS.map((k) => k.toLowerCase());
  return models.filter((model) => {
    const idLower = model.id.toLowerCase();
    const nameLower = model.displayName.toLowerCase();
    return keywords.some((kw) => idLower.includes(kw) || nameLower.includes(kw));
  });
}

export async function fetchGeminiModels(apiKey: string): Promise<GeminiModel[]> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Please enter a Gemini API key first.');
  }

  const models: GeminiModel[] = [];
  let pageToken: string | undefined;

  do {
    const url = new URL(`${GEMINI_API_BASE}/models`);
    url.searchParams.set('pageSize', '100');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        'x-goog-api-key': cleanKey,
      },
    });

    if (!res.ok) {
      let errMsg = `Gemini API returned status ${res.status}`;
      try {
        const body = (await res.json()) as { error?: { message?: string } };
        if (body?.error?.message) errMsg = body.error.message;
      } catch {
        // Keep status message
      }
      throw new Error(errMsg);
    }

    const data = (await res.json()) as {
      models?: RawGeminiModel[];
      nextPageToken?: string;
    };

    for (const raw of data.models ?? []) {
      const methods = raw.supportedGenerationMethods ?? [];
      if (!methods.includes('generateContent')) continue;

      const id = normalizeModelId(raw.name);
      models.push({
        id,
        name: raw.name,
        displayName: raw.displayName || id,
        description: raw.description || '',
        inputTokenLimit: raw.inputTokenLimit,
        outputTokenLimit: raw.outputTokenLimit,
        supportedGenerationMethods: methods,
      });
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return models;
}

export type GeminiThinkingMode = 'off' | 'low';

export interface GeminiContentPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export interface GeminiUsageStats {
  prompt: number;
  output: number;
  thoughts: number;
  total: number;
}

export interface CallGeminiOptions {
  model?: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  thinking?: GeminiThinkingMode;
  thinkingBudget?: number;
  responseMimeType?: string;
  responseSchema?: Record<string, unknown>;
  parts?: GeminiContentPart[];
  suppressToast?: boolean;
  signal?: AbortSignal;
  // Runtime overrides (optional; otherwise pulled from persisted store/settings)
  apiKey?: string;
  keyType?: KeyType;
  availableModels?: GeminiModel[];
  backupEnabled?: boolean;
  retryCount?: 1 | 2 | 3;
  fallbackOrder?: string[];
  onToast?: (toast: Omit<ToastItem, 'id'>) => void;
}

export interface CallGeminiResult {
  text: string;
  modelUsed: string;
  usedFallback: boolean;
  attempts: number;
  finishReason: string;
  usage: GeminiUsageStats;
  raw: unknown;
}

function buildThinkingConfig(
  modelId: string,
  thinking?: GeminiThinkingMode,
  thinkingBudget?: number
): Record<string, unknown> | undefined {
  if (thinkingBudget !== undefined && !thinking) {
    return { thinkingBudget };
  }
  if (!thinking) return undefined;

  const lower = modelId.toLowerCase();
  const isFlash = lower.includes('flash') || lower.includes('lite') || lower.includes('hydrogen');
  const isPro = lower.includes('pro') || lower.includes('neon') || lower.includes('argon') || lower.includes('carbon');

  if (lower.includes('gemini-3') || lower.includes('gemini-4')) {
    if (isFlash) {
      return { thinkingLevel: thinking === 'low' ? 'LOW' : 'MINIMAL' };
    }
    if (isPro) {
      return { thinkingLevel: 'LOW' };
    }
    return { thinkingLevel: thinking === 'low' ? 'LOW' : 'MINIMAL' };
  }

  if (lower.includes('2.5') || lower.includes('2-5')) {
    if (isPro) {
      return { thinkingBudget: 128 };
    }
    return { thinkingBudget: thinking === 'low' ? 128 : 0 };
  }

  return { thinkingBudget: thinking === 'low' ? 128 : 0 };
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 503 || status === 500 || status === 502 || status === 504;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

/**
 * Reusable BYOK Gemini service for JEXRA.
 * Implements:
 * - Encrypted IndexedDB key retrieval
 * - Free / Paid key-type model filtering
 * - Exponential backoff retries (1-3 retries on 429/503/network)
 * - Ordered backup model fallback chain
 * - User toast notification indicating which model fulfilled the request
 */
export async function callGemini(
  prompt: string,
  options: CallGeminiOptions = {}
): Promise<CallGeminiResult> {
  const apiKey = (options.apiKey ?? (await loadEncryptedApiKey()))?.trim();
  if (!apiKey) {
    throw new Error('No Gemini API key configured. Add your key in Settings.');
  }

  // Lazy-import store state to avoid circular import issues
  const { useAppStore } = await import('@/store/useAppStore');
  const state = useAppStore.getState();

  const keyType = options.keyType ?? state.settings.keyType;
  const allModels = options.availableModels ?? state.models;
  const eligibleModels = filterModelsByKeyType(allModels, keyType);
  const eligibleIds = new Set(eligibleModels.map((m) => m.id));

  const backupEnabled = options.backupEnabled ?? state.settings.backupEnabled;
  const maxRetries = Math.min(3, Math.max(1, options.retryCount ?? state.settings.retryCount ?? 2));
  const notify = options.onToast ?? state.addToast;

  const primaryCandidate = normalizeModelId(
    options.model || state.settings.selectedModel || eligibleModels[0]?.id || ''
  );

  if (!primaryCandidate) {
    throw new Error('No compatible Gemini model available. Refresh your model list in Settings.');
  }

  // Enforce Free/Paid filter when model list is loaded
  const primaryModel =
    eligibleIds.size === 0 || eligibleIds.has(primaryCandidate)
      ? primaryCandidate
      : eligibleModels[0]?.id;

  if (!primaryModel) {
    throw new Error(
      keyType === 'free'
        ? 'No free-tier-friendly models found. Switch Key Type to Paid or refresh models in Settings.'
        : 'No models available. Refresh your model list in Settings.'
    );
  }

  const candidateQueue: string[] = [primaryModel];

  if (backupEnabled) {
    const rawFallbacks = options.fallbackOrder ?? state.settings.fallbackOrder;
    for (const fb of rawFallbacks) {
      const normalized = normalizeModelId(fb);
      if (!normalized || candidateQueue.includes(normalized)) continue;
      if (eligibleIds.size === 0 || eligibleIds.has(normalized)) {
        candidateQueue.push(normalized);
      }
    }
    // Append any remaining eligible models not yet queued
    for (const m of eligibleModels) {
      if (!candidateQueue.includes(m.id)) {
        candidateQueue.push(m.id);
      }
    }
  }

  let totalAttempts = 0;
  let lastError: Error = new Error('Gemini request failed.');

  for (let modelIdx = 0; modelIdx < candidateQueue.length; modelIdx++) {
    const currentModel = candidateQueue[modelIdx];
    const isFallbackModel = modelIdx > 0;
    const attemptsForThisModel = isFallbackModel ? 1 : 1 + maxRetries;

    let allowThinkingConfig =
      options.thinking !== undefined || options.thinkingBudget !== undefined;

    for (let attempt = 0; attempt < attemptsForThisModel; attempt++) {
      totalAttempts += 1;
      let timedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      try {
        const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(currentModel)}:generateContent`;
        const thinkingCfg = allowThinkingConfig
          ? buildThinkingConfig(currentModel, options.thinking, options.thinkingBudget)
          : undefined;
        const userParts: GeminiContentPart[] =
          options.parts && options.parts.length > 0
            ? [...options.parts, ...(prompt ? [{ text: prompt }] : [])]
            : [{ text: prompt }];
        const body: Record<string, unknown> = {
          contents: [
            {
              role: 'user',
              parts: userParts,
            },
          ],
          generationConfig: {
            ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
            ...(options.maxOutputTokens !== undefined
              ? { maxOutputTokens: options.maxOutputTokens }
              : {}),
            ...(thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
            ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
            ...(options.responseSchema ? { responseSchema: options.responseSchema } : {}),
          },
        };

        if (options.systemInstruction) {
          body.systemInstruction = {
            parts: [{ text: options.systemInstruction }],
          };
        }

        const timeoutController = new AbortController();
        timeoutId = setTimeout(() => {
          timedOut = true;
          timeoutController.abort();
        }, 90_000);
        const timeoutSignal = timeoutController.signal;
        const combinedSignal = AbortSignal.any(
          [timeoutSignal, options.signal].filter((s): s is AbortSignal => Boolean(s))
        );

        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: combinedSignal,
        });

        if (!res.ok) {
          let errMsg = `Model ${currentModel} failed (${res.status})`;
          try {
            const errBody = (await res.json()) as { error?: { message?: string } };
            if (errBody?.error?.message) errMsg = errBody.error.message;
          } catch {
            // Keep default
          }
          clearTimeout(timeoutId);
          timeoutId = undefined;
          lastError = new Error(errMsg);

          if (
            res.status === 400 &&
            allowThinkingConfig &&
            errMsg.toLowerCase().includes('thinking')
          ) {
            allowThinkingConfig = false;
            attempt -= 1;
            continue;
          }

          if (isRetryableStatus(res.status) && attempt < attemptsForThisModel - 1) {
            const backoffMs = 600 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
            await sleep(backoffMs, options.signal);
            continue;
          }
          // Exhausted retries for this model or non-retryable error
          break;
        }

        const json = (await res.json()) as {
          candidates?: Array<{
            finishReason?: string;
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
          usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            thoughtsTokenCount?: number;
            totalTokenCount?: number;
          };
        };
        clearTimeout(timeoutId);
        timeoutId = undefined;

        const firstCandidate = json.candidates?.[0];
        const finishReason = firstCandidate?.finishReason || 'STOP';
        const text =
          firstCandidate?.content?.parts
            ?.filter((part) => !part.thought)
            .map((part) => part.text ?? '')
            .join('')
            .trim() ?? '';

        const usage: GeminiUsageStats = {
          prompt: json.usageMetadata?.promptTokenCount ?? 0,
          output: json.usageMetadata?.candidatesTokenCount ?? 0,
          thoughts: json.usageMetadata?.thoughtsTokenCount ?? 0,
          total: json.usageMetadata?.totalTokenCount ?? 0,
        };

        if (!text && finishReason !== 'MAX_TOKENS') {
          lastError = new Error(
            `Model ${currentModel} returned an empty response (finishReason=${finishReason}).`
          );
          if (attempt < attemptsForThisModel - 1) {
            const backoffMs = 600 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
            await sleep(backoffMs, options.signal);
            continue;
          }
          break;
        }

        if (!options.suppressToast) {
          notify({
            type: isFallbackModel ? 'warning' : 'success',
            title: isFallbackModel ? `Switched to backup model` : `Model used: ${currentModel}`,
            message: isFallbackModel
              ? `Primary model failed; completed with ${currentModel}.`
              : undefined,
          });
        }

        return {
          text,
          modelUsed: currentModel,
          usedFallback: isFallbackModel,
          attempts: totalAttempts,
          finishReason,
          usage,
          raw: json,
        };
      } catch (err) {
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
          timeoutId = undefined;
        }
        if (timedOut) {
          throw new Error(
            'Request timed out after 90 seconds. Try a faster model like gemini-2.0-flash.'
          );
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        lastError = err instanceof Error ? err : new Error('Network error calling Gemini API.');
        if (attempt < attemptsForThisModel - 1) {
          const backoffMs = 600 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
          await sleep(backoffMs, options.signal);
          continue;
        }
      }
    }

    if (!backupEnabled) {
      break;
    }
  }

  throw lastError;
}

export interface CallGeminiStreamOptions extends CallGeminiOptions {
  onChunk?: (textSoFar: string) => void;
  idleTimeoutMs?: number;
  timeoutMs?: number;
  maxAttempts?: number;
}

export class GeminiApiError extends Error {
  status?: number;
  isTransient: boolean;
  isIdleTimeout: boolean;
  isCallTimeout: boolean;
  model?: string;
  usage?: GeminiUsageStats;

  constructor(
    message: string,
    opts?: {
      status?: number;
      isTransient?: boolean;
      isIdleTimeout?: boolean;
      isCallTimeout?: boolean;
      model?: string;
      usage?: GeminiUsageStats;
    }
  ) {
    super(message);
    this.name = 'GeminiApiError';
    this.status = opts?.status;
    this.isTransient = Boolean(opts?.isTransient);
    this.isIdleTimeout = Boolean(opts?.isIdleTimeout);
    this.isCallTimeout = Boolean(opts?.isCallTimeout);
    this.model = opts?.model;
    this.usage = opts?.usage;
  }
}

interface GeminiStreamChunkPayload {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    totalTokenCount?: number;
  };
}

/**
 * Streaming BYOK Gemini call via :streamGenerateContent?alt=sse.
 * - 25s idle timeout between chunks (configurable)
 * - 70s overall per-call cap (configurable)
 * - At most 2 attempts per logical call: 2nd only on transient error (429/503/network/idle timeout),
 *   switching to next backup model if enabled; exponential backoff only on 429/503.
 */
export async function callGeminiStream(
  prompt: string,
  options: CallGeminiStreamOptions = {}
): Promise<CallGeminiResult> {
  const apiKey = (options.apiKey ?? (await loadEncryptedApiKey()))?.trim();
  if (!apiKey) {
    throw new GeminiApiError('No Gemini API key configured. Add your key in Settings.', {
      isTransient: false,
    });
  }

  const { useAppStore } = await import('@/store/useAppStore');
  const state = useAppStore.getState();

  const keyType = options.keyType ?? state.settings.keyType;
  const allModels = options.availableModels ?? state.models;
  const eligibleModels = filterModelsByKeyType(allModels, keyType);
  const eligibleIds = new Set(eligibleModels.map((m) => m.id));

  const backupEnabled = options.backupEnabled ?? state.settings.backupEnabled;
  const notify = options.onToast ?? state.addToast;

  const primaryCandidate = normalizeModelId(
    options.model || state.settings.selectedModel || eligibleModels[0]?.id || ''
  );

  if (!primaryCandidate) {
    throw new GeminiApiError(
      'No compatible Gemini model available. Refresh your model list in Settings.',
      { isTransient: false }
    );
  }

  const primaryModel =
    eligibleIds.size === 0 || eligibleIds.has(primaryCandidate)
      ? primaryCandidate
      : eligibleModels[0]?.id;

  if (!primaryModel) {
    throw new GeminiApiError(
      keyType === 'free'
        ? 'No free-tier-friendly models found. Switch Key Type to Paid or refresh models in Settings.'
        : 'No models available. Refresh your model list in Settings.',
      { isTransient: false }
    );
  }

  const candidateQueue: string[] = [primaryModel];
  if (backupEnabled) {
    const rawFallbacks = options.fallbackOrder ?? state.settings.fallbackOrder;
    for (const fb of rawFallbacks) {
      const normalized = normalizeModelId(fb);
      if (!normalized || candidateQueue.includes(normalized)) continue;
      if (eligibleIds.size === 0 || eligibleIds.has(normalized)) {
        candidateQueue.push(normalized);
      }
    }
    for (const m of eligibleModels) {
      if (!candidateQueue.includes(m.id)) {
        candidateQueue.push(m.id);
      }
    }
  }

  const maxAttempts = Math.min(2, Math.max(1, options.maxAttempts ?? 2));
  const idleTimeoutMs = Math.max(500, options.idleTimeoutMs ?? 25_000);
  const overallCapMs = Math.max(1000, options.timeoutMs ?? 70_000);
  const callStartedAt = Date.now();

  let allowThinkingConfig =
    options.thinking !== undefined || options.thinkingBudget !== undefined;
  let lastError: Error = new GeminiApiError('Gemini stream failed.', { isTransient: false });

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const elapsedTotal = Date.now() - callStartedAt;
    const remainingCapMs = overallCapMs - elapsedTotal;
    if (remainingCapMs <= 400) {
      throw new GeminiApiError(
        `Request exceeded per-call cap (${Math.round(overallCapMs / 1000)}s).`,
        { isTransient: false, isCallTimeout: true }
      );
    }

    const modelIdx =
      attempt === 0 ? 0 : backupEnabled && candidateQueue.length > 1 ? 1 : 0;
    const currentModel = candidateQueue[modelIdx];
    const isFallbackModel = modelIdx > 0;

    let idleTimedOut = false;
    let callTimedOut = false;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let capTimer: ReturnType<typeof setTimeout> | undefined;
    const attemptAbort = new AbortController();
    let streamUsage: GeminiUsageStats = { prompt: 0, output: 0, thoughts: 0, total: 0 };

    const resetIdleTimer = () => {
      if (idleTimer !== undefined) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        idleTimedOut = true;
        attemptAbort.abort();
      }, Math.min(idleTimeoutMs, remainingCapMs));
    };

    const clearTimers = () => {
      if (idleTimer !== undefined) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      if (capTimer !== undefined) {
        clearTimeout(capTimer);
        capTimer = undefined;
      }
    };

    try {
      const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(currentModel)}:streamGenerateContent?alt=sse`;
      const thinkingCfg = allowThinkingConfig
        ? buildThinkingConfig(currentModel, options.thinking, options.thinkingBudget)
        : undefined;
      const userParts: GeminiContentPart[] =
        options.parts && options.parts.length > 0
          ? [...options.parts, ...(prompt ? [{ text: prompt }] : [])]
          : [{ text: prompt }];

      const body: Record<string, unknown> = {
        contents: [{ role: 'user', parts: userParts }],
        generationConfig: {
          ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
          ...(options.maxOutputTokens !== undefined
            ? { maxOutputTokens: options.maxOutputTokens }
            : {}),
          ...(thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
          ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
          ...(options.responseSchema ? { responseSchema: options.responseSchema } : {}),
        },
      };

      if (options.systemInstruction) {
        body.systemInstruction = { parts: [{ text: options.systemInstruction }] };
      }

      capTimer = setTimeout(() => {
        callTimedOut = true;
        attemptAbort.abort();
      }, remainingCapMs);
      resetIdleTimer();

      const combinedSignal = AbortSignal.any(
        [attemptAbort.signal, options.signal].filter((s): s is AbortSignal => Boolean(s))
      );

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: combinedSignal,
      });

      if (!res.ok) {
        let errMsg = `Model ${currentModel} failed (${res.status})`;
        try {
          const errBody = (await res.json()) as { error?: { message?: string } };
          if (errBody?.error?.message) errMsg = errBody.error.message;
        } catch {
          // Keep status message
        }
        clearTimers();

        const isThinkingErr =
          res.status === 400 &&
          allowThinkingConfig &&
          errMsg.toLowerCase().includes('thinking');
        if (isThinkingErr) {
          allowThinkingConfig = false;
        }

        const isRateOrServer = res.status === 429 || res.status === 503;
        const transient = isRetryableStatus(res.status) || isThinkingErr;
        lastError = new GeminiApiError(errMsg, {
          status: res.status,
          isTransient: transient,
          model: currentModel,
        });

        if (transient && attempt < maxAttempts - 1) {
          if (isRateOrServer) {
            const backoffMs = Math.min(
              remainingCapMs - 500,
              900 * Math.pow(2, attempt) + Math.floor(Math.random() * 250)
            );
            if (backoffMs > 100) {
              await sleep(backoffMs, options.signal);
            }
          }
          continue;
        }
        throw lastError;
      }

      let accumulated = '';
      let finishReason = 'STOP';
      let usage: GeminiUsageStats = { prompt: 0, output: 0, thoughts: 0, total: 0 };
      let lastPayload: unknown = null;

      const applyPayload = (payload: GeminiStreamChunkPayload) => {
        lastPayload = payload;
        const cand = payload.candidates?.[0];
        if (cand?.finishReason) {
          finishReason = cand.finishReason;
        }
        const chunkText =
          cand?.content?.parts
            ?.filter((part) => !part.thought)
            .map((part) => part.text ?? '')
            .join('') ?? '';
        if (chunkText) {
          accumulated += chunkText;
          options.onChunk?.(accumulated);
        }
        if (payload.usageMetadata) {
          usage = {
            prompt: payload.usageMetadata.promptTokenCount ?? usage.prompt,
            output: payload.usageMetadata.candidatesTokenCount ?? usage.output,
            thoughts: payload.usageMetadata.thoughtsTokenCount ?? usage.thoughts,
            total: payload.usageMetadata.totalTokenCount ?? usage.total,
          };
          streamUsage = { ...usage };
        }
      };

      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        const processLine = (line: string) => {
          const trimmedLine = line.trim();
          if (!trimmedLine || !trimmedLine.startsWith('data:')) return;
          const dataStr = trimmedLine.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') return;
          try {
            const parsed = JSON.parse(dataStr) as GeminiStreamChunkPayload;
            applyPayload(parsed);
          } catch {
            // Ignore partial or non-JSON keepalive SSE line
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          resetIdleTimer();
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            processLine(line);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          for (const tailLine of buffer.split(/\r?\n/)) {
            processLine(tailLine);
          }
        }
      } else {
        const rawText = await res.text();
        try {
          const parsed = JSON.parse(rawText) as
            | GeminiStreamChunkPayload
            | GeminiStreamChunkPayload[];
          if (Array.isArray(parsed)) {
            for (const item of parsed) applyPayload(item);
          } else {
            applyPayload(parsed);
          }
        } catch {
          accumulated = rawText;
          options.onChunk?.(accumulated);
        }
      }

      clearTimers();
      const finalText = accumulated.trim();

      if (!finalText && finishReason !== 'MAX_TOKENS') {
        lastError = new GeminiApiError(
          `Model ${currentModel} returned an empty stream (finishReason=${finishReason}).`,
          { isTransient: true, model: currentModel }
        );
        if (attempt < maxAttempts - 1) {
          continue;
        }
        throw lastError;
      }

      if (!options.suppressToast) {
        notify({
          type: isFallbackModel ? 'warning' : 'success',
          title: isFallbackModel ? `Switched to backup model` : `Model used: ${currentModel}`,
          message: isFallbackModel
            ? `Primary model failed; completed with ${currentModel}.`
            : undefined,
        });
      }

      return {
        text: finalText,
        modelUsed: currentModel,
        usedFallback: isFallbackModel,
        attempts: attempt + 1,
        finishReason,
        usage,
        raw: lastPayload,
      };
    } catch (err) {
      clearTimers();

      if (options.signal?.aborted) {
        throw err instanceof DOMException && err.name === 'AbortError'
          ? err
          : new DOMException('Aborted', 'AbortError');
      }

      const partialUsage =
        streamUsage.prompt > 0 || streamUsage.output > 0 || streamUsage.thoughts > 0 || streamUsage.total > 0
          ? { ...streamUsage }
          : undefined;

      if (callTimedOut) {
        throw new GeminiApiError(
          `Model ${currentModel} exceeded per-call cap (${Math.round(overallCapMs / 1000)}s).`,
          { isTransient: false, isCallTimeout: true, model: currentModel, usage: partialUsage }
        );
      }

      if (idleTimedOut) {
        lastError = new GeminiApiError(
          `Stream stalled — no data from ${currentModel} for ${Math.round(idleTimeoutMs / 1000)}s.`,
          { isTransient: true, isIdleTimeout: true, model: currentModel, usage: partialUsage }
        );
        if (attempt < maxAttempts - 1) {
          continue;
        }
        throw lastError;
      }

      if (err instanceof GeminiApiError) {
        if (partialUsage && !err.usage) {
          err.usage = partialUsage;
        }
        lastError = err;
        if (!err.isTransient || attempt >= maxAttempts - 1) {
          throw err;
        }
        continue;
      }

      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }

      lastError = new GeminiApiError(
        err instanceof Error ? err.message : 'Network error streaming Gemini API.',
        { isTransient: true, model: currentModel, usage: partialUsage }
      );
      if (attempt < maxAttempts - 1) {
        continue;
      }
      throw lastError;
    }
  }

  throw lastError;
}
