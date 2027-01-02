import {
  buildChatRequestBody,
  buildCustomHeaders,
  buildCustomUrl,
  defaultModelsPathForFormat,
  parseAnthropicJsonCompletion,
  parseGeminiJsonCompletion,
  readAnthropicSseStream,
  readGeminiSseStream,
  resolveChatPathAndQuery,
  resolveCustomAuthType,
  resolveCustomFormat,
} from './adapters';
import { CallLogEntry, recordCallLog } from './callLog';
import {
  effectiveMaxTokens,
  isParamUnsupported,
  markUnsupportedParam,
  supportsReasoningEffort,
} from './modelTraits';
import {
  normalizeBaseUrl,
  ResolvedProvider,
  supportsJsonModeForProvider,
} from './providers';
import {
  ChatClient,
  ChatRequest,
  ChatResult,
  isBlockedFinishReason,
  isIncludeThoughtsError,
  isMaxTokensParamError,
  isReasoningEffortError,
  isResponseFormatError,
  isTemperatureParamError,
  LlmActivityEvent,
  LlmError,
  mapFetchErrorToLlmError,
  mapHttpErrorToLlmError,
  ModelInfo,
  scrubSecret,
  TimeoutPhase,
} from './types';

// Per-session in-memory cache of provider+model pairs that reject Gemini thinkingConfig.
const unsupportedIncludeThoughts = new Set<string>();

function makeIncludeThoughtsKey(providerId: string, modelId: string): string {
  return `${providerId.trim().toLowerCase()}::${modelId.trim().toLowerCase()}`;
}

export function clearUnsupportedIncludeThoughts(): void {
  unsupportedIncludeThoughts.clear();
}

export const DEFAULT_TTFB_TIMEOUT_MS = 120_000;
export const DEFAULT_IDLE_TIMEOUT_MS = 40_000;
export const DEFAULT_TOTAL_TIMEOUT_MS = 300_000;
export const DEFAULT_TIMEOUT_MS = DEFAULT_TTFB_TIMEOUT_MS;
const PROGRESS_THROTTLE_MS = 100;

export interface CreateChatClientOptions {
  provider: ResolvedProvider;
  apiKey: string;
  keyLabel?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  isOnline?: boolean;
  appOrigin?: string;
  ttfbTimeoutMs?: number;
  idleTimeoutMs?: number;
  totalTimeoutMs?: number;
  /** Disable writing to global call log (useful for isolated tests) */
  disableCallLog?: boolean;
  onCallLog?: (entry: CallLogEntry) => void;
}

const NON_CHAT_MODEL_PATTERNS: readonly RegExp[] = [
  /text-embedding/i,
  /embedding/i,
  /\bbge-/i,
  /\be5-/i,
  /\bembed\b/i,
  /\btts\b/i,
  /\bwhisper\b/i,
  /\btranscrib/i,
  /\bdall-e\b/i,
  /\bimagen\b/i,
  /\bflux\b/i,
  /\bstable-diffusion\b/i,
  /\bsdxl\b/i,
  /\bmoderation\b/i,
  /\brerank\b/i,
  /\baqa\b/i,
  /\bveo\b/i,
  /\bsora\b/i,
  /\blyria\b/i,
  /\bmidjourney\b/i,
  /^babbage-002$/i,
  /^davinci-002$/i,
];

function stripModelPrefix(id: string): string {
  return id.startsWith('models/') ? id.slice('models/'.length) : id;
}

function isNonChatModelId(id: string): boolean {
  return NON_CHAT_MODEL_PATTERNS.some((pattern) => pattern.test(id));
}

function toFiniteNumber(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function detectVision(raw: Record<string, unknown>): boolean | undefined {
  const arch = raw.architecture;
  if (arch && typeof arch === 'object') {
    const a = arch as Record<string, unknown>;
    if (Array.isArray(a.input_modalities)) {
      if (a.input_modalities.some((m) => String(m).toLowerCase() === 'image')) {
        return true;
      }
    }
    if (typeof a.modality === 'string' && a.modality.toLowerCase().includes('image')) {
      return true;
    }
  }
  if (raw.capabilities && typeof raw.capabilities === 'object') {
    const c = raw.capabilities as Record<string, unknown>;
    if (typeof c.vision === 'boolean') return c.vision;
  }
  if (typeof raw.vision === 'boolean') return raw.vision;
  return undefined;
}

export function normalizeModelsResponse(payload: unknown): ModelInfo[] {
  if (!payload || typeof payload !== 'object') {
    throw new LlmError('parse');
  }

  const obj = payload as Record<string, unknown>;
  const rawList: unknown[] | null = Array.isArray(payload)
    ? payload
    : Array.isArray(obj.data)
      ? obj.data
      : Array.isArray(obj.models)
        ? obj.models
        : null;

  if (!rawList) {
    throw new LlmError('parse');
  }

  const seen = new Set<string>();
  const models: ModelInfo[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;

    if (
      Array.isArray(raw.supportedGenerationMethods) &&
      raw.supportedGenerationMethods.length > 0 &&
      !raw.supportedGenerationMethods.includes('generateContent')
    ) {
      continue;
    }

    const rawId =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : typeof raw.name === 'string' && raw.name.trim()
          ? raw.name.trim()
          : '';
    if (!rawId) continue;

    const id = stripModelPrefix(rawId);
    if (!id || seen.has(id) || isNonChatModelId(id)) continue;
    seen.add(id);

    const name =
      typeof raw.displayName === 'string' && raw.displayName.trim()
        ? raw.displayName.trim()
        : typeof raw.display_name === 'string' && raw.display_name.trim()
          ? raw.display_name.trim()
          : typeof raw.name === 'string' && raw.name.trim() && stripModelPrefix(raw.name.trim()) !== id
            ? raw.name.trim()
            : typeof raw.name === 'string' && raw.name.trim() && raw.id
              ? raw.name.trim()
              : undefined;

    const contextLength =
      toFiniteNumber(raw.context_length) ??
      toFiniteNumber(raw.contextWindow) ??
      toFiniteNumber(raw.inputTokenLimit);

    let promptPrice: number | undefined;
    let completionPrice: number | undefined;
    if (raw.pricing && typeof raw.pricing === 'object') {
      const p = raw.pricing as Record<string, unknown>;
      promptPrice = toFiniteNumber(p.prompt);
      completionPrice = toFiniteNumber(p.completion);
    }

    const free =
      (promptPrice === 0 && completionPrice === 0) || id.toLowerCase().endsWith(':free')
        ? true
        : promptPrice !== undefined && promptPrice > 0
          ? false
          : undefined;

    const vision = detectVision(raw);

    const info: ModelInfo = { id };
    if (name !== undefined) info.name = name;
    if (contextLength !== undefined) info.contextLength = contextLength;
    if (promptPrice !== undefined) info.promptPrice = promptPrice;
    if (completionPrice !== undefined) info.completionPrice = completionPrice;
    if (free !== undefined) info.free = free;
    if (vision !== undefined) info.vision = vision;

    models.push(info);
  }

  return models;
}

interface PhasedSignal {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  getTimeoutPhase: () => TimeoutPhase | undefined;
  isCallerAborted: () => boolean;
  markHeadersReceived: () => void;
  resetIdle: () => void;
  cleanup: () => void;
}

function createPhasedSignal(
  callerSignal: AbortSignal | undefined,
  timeouts: { ttfbMs: number; idleMs: number; totalMs: number }
): PhasedSignal {
  const controller = new AbortController();
  let timedOut = false;
  let timeoutPhase: TimeoutPhase | undefined;
  let callerAborted = false;
  let ttfbTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let totalTimer: ReturnType<typeof setTimeout> | null = null;

  const triggerTimeout = (phase: TimeoutPhase) => {
    if (controller.signal.aborted) return;
    timedOut = true;
    timeoutPhase = phase;
    controller.abort(new Error(`Request timed out (${phase})`));
  };

  const onCallerAbort = () => {
    if (controller.signal.aborted) return;
    callerAborted = true;
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      callerAborted = true;
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const clearTtfb = () => {
    if (ttfbTimer !== null) {
      clearTimeout(ttfbTimer);
      ttfbTimer = null;
    }
  };
  const clearIdle = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const clearTotal = () => {
    if (totalTimer !== null) {
      clearTimeout(totalTimer);
      totalTimer = null;
    }
  };

  if (!controller.signal.aborted) {
    if (timeouts.ttfbMs > 0 && Number.isFinite(timeouts.ttfbMs)) {
      ttfbTimer = setTimeout(() => triggerTimeout('ttfb'), timeouts.ttfbMs);
    }
    if (timeouts.totalMs > 0 && Number.isFinite(timeouts.totalMs)) {
      totalTimer = setTimeout(() => triggerTimeout('total'), timeouts.totalMs);
    }
  }

  const resetIdle = () => {
    clearIdle();
    if (!controller.signal.aborted && timeouts.idleMs > 0 && Number.isFinite(timeouts.idleMs)) {
      idleTimer = setTimeout(() => triggerTimeout('idle'), timeouts.idleMs);
    }
  };

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    getTimeoutPhase: () => timeoutPhase,
    isCallerAborted: () => callerAborted,
    markHeadersReceived: () => {
      clearTtfb();
    },
    resetIdle,
    cleanup: () => {
      clearTtfb();
      clearIdle();
      clearTotal();
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

function extractTextContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const p = part as Record<string, unknown>;
          if (typeof p.text === 'string') return p.text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

function parseUsage(rawUsage: unknown): { promptTokens?: number; completionTokens?: number } | undefined {
  if (!rawUsage || typeof rawUsage !== 'object') return undefined;
  const u = rawUsage as Record<string, unknown>;
  const promptTokens = toFiniteNumber(u.prompt_tokens) ?? toFiniteNumber(u.promptTokens);
  const completionTokens = toFiniteNumber(u.completion_tokens) ?? toFiniteNumber(u.completionTokens);
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  return { promptTokens, completionTokens };
}

function extractInlineErrorStatus(obj: Record<string, unknown>): number {
  const err = obj.error;
  if (err && typeof err === 'object') {
    const code = (err as Record<string, unknown>).code;
    if (typeof code === 'number' && code >= 400 && code <= 599) {
      return code;
    }
    if (typeof code === 'string') {
      const n = Number(code);
      if (Number.isFinite(n) && n >= 400 && n <= 599) return n;
    }
  }
  return 200;
}

function throwInlineError(
  obj: Record<string, unknown>,
  headers: { get(name: string): string | null } | null,
  providerLabel: string,
  apiKey: string,
  model: string,
  nowMs: number
): never {
  const status = extractInlineErrorStatus(obj);
  const err = mapHttpErrorToLlmError(status, JSON.stringify(obj), headers, providerLabel, apiKey, {
    model,
    now: nowMs,
  });
  throw err;
}

function parseJsonCompletion(
  bodyText: string,
  fallbackModel: string,
  providerLabel: string,
  apiKey: string,
  headers: { get(name: string): string | null } | null,
  allowTruncated: boolean,
  nowMs: number
): ChatResult {
  let data: unknown;
  try {
    data = JSON.parse(bodyText);
  } catch {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }

  if (!data || typeof data !== 'object') {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }

  const obj = data as Record<string, unknown>;
  if (obj.error !== undefined && obj.error !== null) {
    throwInlineError(obj, headers, providerLabel, apiKey, fallbackModel, nowMs);
  }

  const choices = Array.isArray(obj.choices) ? obj.choices : null;
  if (!choices || choices.length === 0 || !choices[0] || typeof choices[0] !== 'object') {
    throw new LlmError('parse', { provider: providerLabel, model: fallbackModel });
  }

  const choice = choices[0] as Record<string, unknown>;
  const message =
    choice.message && typeof choice.message === 'object'
      ? (choice.message as Record<string, unknown>)
      : null;
  const text = message ? extractTextContent(message.content) : extractTextContent(choice.text);
  const finishReason = typeof choice.finish_reason === 'string' ? choice.finish_reason : undefined;
  const model = typeof obj.model === 'string' && obj.model.trim() ? obj.model : fallbackModel;
  const usage = parseUsage(obj.usage);

  if (isBlockedFinishReason(finishReason)) {
    throw new LlmError('blocked', { provider: providerLabel, model, finishReason, status: 200 });
  }

  if (finishReason === 'length' && !allowTruncated) {
    throw new LlmError('truncated', { provider: providerLabel, model, finishReason, status: 200 });
  }

  if (!text.trim() && finishReason !== 'length') {
    throw new LlmError('empty', { provider: providerLabel, model, finishReason, status: 200 });
  }

  return {
    text,
    finishReason,
    usage,
    model,
  };
}

function safeOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

export function createChatClient(options: CreateChatClientOptions): ChatClient {
  const { provider, apiKey } = options;
  const custom = 'custom' in provider ? provider.custom : undefined;
  const apiFormat = resolveCustomFormat(custom);
  const authType = resolveCustomAuthType(custom);
  const baseUrl = normalizeBaseUrl(provider.baseUrl, apiFormat);
  const targetOrigin = safeOrigin(baseUrl);
  const providerId = 'id' in provider && provider.id ? provider.id : targetOrigin || 'custom';
  const modelsPath =
    custom?.modelsPath?.trim() ||
    ('modelsPath' in provider && provider.modelsPath
      ? provider.modelsPath
      : defaultModelsPathForFormat(apiFormat));
  const chatPath =
    custom?.chatPath?.trim() ||
    ('chatPath' in provider && provider.chatPath ? provider.chatPath : undefined);
  const providerSupportsStream = 'supportsStream' in provider ? provider.supportsStream : true;
  const providerSupportsJsonMode = supportsJsonModeForProvider(provider);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const nowFn = options.now ?? (() => Date.now());
  const defaultTtfb = options.ttfbTimeoutMs ?? DEFAULT_TTFB_TIMEOUT_MS;
  const defaultIdle = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const defaultTotal = options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;

  const makeAuthHeaders = (extra?: Record<string, string>): Record<string, string> => ({
    Authorization: `Bearer ${apiKey}`,
    ...extra,
  });

  const emitCallLog = (entry: CallLogEntry) => {
    if (!options.disableCallLog) {
      recordCallLog(entry, apiKey);
    }
    options.onCallLog?.(entry);
  };

  async function listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    if (!baseUrl) {
      throw new LlmError('unknown', {
        provider: providerId,
        message: 'Provider base URL is missing.',
      });
    }

    const composed = createPhasedSignal(signal, {
      ttfbMs: defaultTtfb,
      idleMs: 0,
      totalMs: defaultTotal,
    });
    try {
      const url = custom
        ? buildCustomUrl({
            baseUrl,
            path: modelsPath,
            authType,
            authQueryParam: custom.authQueryParam,
            apiKey,
            queryParams: custom.queryParams,
          })
        : `${baseUrl}${modelsPath}`;
      const headers = custom
        ? buildCustomHeaders({
            apiFormat,
            authType,
            authHeaderName: custom.authHeaderName,
            authPrefix: custom.authPrefix,
            apiKey,
            extraHeaders: custom.extraHeaders,
            baseHeaders: { Accept: 'application/json' },
          })
        : makeAuthHeaders({ Accept: 'application/json' });

      const res = await fetchFn(url, {
        method: 'GET',
        headers,
        signal: composed.signal,
      });
      composed.markHeadersReceived();

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw mapHttpErrorToLlmError(res.status, bodyText, res.headers, providerId, apiKey, {
          now: nowFn(),
        });
      }

      const rawText = await res.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new LlmError('parse', { provider: providerId });
      }

      return normalizeModelsResponse(parsed);
    } catch (err) {
      throw mapFetchErrorToLlmError(err, {
        abortedByCaller: composed.isCallerAborted(),
        timedOut: composed.isTimedOut(),
        timeoutPhase: composed.getTimeoutPhase(),
        provider: providerId,
        targetOrigin,
        appOrigin: options.appOrigin,
        isOnline: options.isOnline,
      });
    } finally {
      composed.cleanup();
    }
  }

  async function sendChatRequest(
    req: ChatRequest,
    flags: {
      includeJsonMode: boolean;
      includeReasoningEffort: boolean;
      useMaxCompletionTokens: boolean;
      omitTemperature: boolean;
      maxTokensToSend: number;
      includeThoughts?: boolean;
    },
    composed: PhasedSignal
  ): Promise<Response> {
    const wantsStream = Boolean(req.stream && providerSupportsStream);
    const body = buildChatRequestBody(apiFormat, req, {
      ...flags,
      wantsStream,
    });

    const baseHeaders = {
      'Content-Type': 'application/json',
      Accept: wantsStream ? 'text/event-stream, application/json' : 'application/json',
    };

    const resolvedPathAndQuery = resolveChatPathAndQuery(
      apiFormat,
      req.model,
      wantsStream,
      chatPath
    );

    const url =
      !custom && apiFormat === 'openai'
        ? `${baseUrl}${chatPath || '/chat/completions'}`
        : buildCustomUrl({
            baseUrl,
            path: resolvedPathAndQuery.path,
            authType,
            authQueryParam: custom?.authQueryParam,
            apiKey,
            queryParams: custom?.queryParams,
            extraQuery: resolvedPathAndQuery.extraQuery,
          });

    const headers =
      !custom && apiFormat === 'openai'
        ? makeAuthHeaders(baseHeaders)
        : buildCustomHeaders({
            apiFormat,
            authType,
            authHeaderName: custom?.authHeaderName,
            authPrefix: custom?.authPrefix,
            apiKey,
            extraHeaders: custom?.extraHeaders,
            baseHeaders,
          });

    return fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: composed.signal,
    });
  }

  async function readSseStream(
    res: Response,
    req: ChatRequest,
    composed: PhasedSignal,
    onStreamingProgress: (chars: number) => void,
    onFirstByte: () => void,
    onReasoning?: (delta: string) => void,
    onText?: (text: string) => void
  ): Promise<ChatResult> {
    if (!res.body) {
      throw new LlmError('parse', { provider: providerId, model: req.model });
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let buffer = '';
    let text = '';
    let finishReason: string | undefined;
    let model = req.model;
    let usage: { promptTokens?: number; completionTokens?: number } | undefined;
    let sawDone = false;
    let sawValidChunk = false;
    let sawFirstByte = false;

    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line || line.startsWith(':')) return;
      if (!line.startsWith('data:')) return;

      const payload = line.slice(5).trim();
      if (!payload) return;
      if (payload === '[DONE]') {
        sawDone = true;
        return;
      }

      let chunk: unknown;
      try {
        chunk = JSON.parse(payload);
      } catch {
        if (!sawValidChunk && text.length === 0) {
          throw new LlmError('parse', { provider: providerId, model: req.model });
        }
        return;
      }

      if (!chunk || typeof chunk !== 'object') return;
      const obj = chunk as Record<string, unknown>;

      if (obj.error !== undefined && obj.error !== null) {
        throwInlineError(obj, res.headers, providerId, apiKey, model, nowFn());
      }

      sawValidChunk = true;

      if (typeof obj.model === 'string' && obj.model.trim()) {
        model = obj.model;
      }
      const chunkUsage = parseUsage(obj.usage);
      if (chunkUsage) {
        usage = chunkUsage;
      }

      const choices = Array.isArray(obj.choices) ? obj.choices : [];
      const choice =
        choices[0] && typeof choices[0] === 'object'
          ? (choices[0] as Record<string, unknown>)
          : null;
      if (!choice) return;

      if (typeof choice.finish_reason === 'string') {
        finishReason = choice.finish_reason;
      }

      const delta =
        choice.delta && typeof choice.delta === 'object'
          ? (choice.delta as Record<string, unknown>)
          : null;
      if (delta && onReasoning) {
        const rawReasoning =
          typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
            ? delta.reasoning_content
            : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
              ? delta.reasoning
              : '';
        if (rawReasoning) {
          onReasoning(scrubSecret(rawReasoning, apiKey));
        }
      }
      const deltaText = delta
        ? extractTextContent(delta.content)
        : choice.message && typeof choice.message === 'object'
          ? extractTextContent((choice.message as Record<string, unknown>).content)
          : '';

      if (deltaText) {
        text += deltaText;
        onStreamingProgress(text.length);
        onText?.(text);
      }
    };

    composed.resetIdle();
    try {
      while (!sawDone) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          if (!sawFirstByte) {
            sawFirstByte = true;
            onFirstByte();
          }
          composed.resetIdle();
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            processLine(line);
            if (sawDone) break;
          }
        }
      }

      buffer += decoder.decode();
      if (!sawDone && buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line);
          if (sawDone) break;
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (!sawValidChunk && !sawDone && text.length === 0) {
      throw new LlmError('parse', { provider: providerId, model });
    }

    if (isBlockedFinishReason(finishReason)) {
      throw new LlmError('blocked', { provider: providerId, model, finishReason, status: 200 });
    }

    if (finishReason === 'length' && !req.allowTruncated) {
      throw new LlmError('truncated', { provider: providerId, model, finishReason, status: 200 });
    }

    if (!text.trim() && finishReason !== 'length') {
      throw new LlmError('empty', { provider: providerId, model, finishReason, status: 200 });
    }

    return {
      text: scrubSecret(text, apiKey),
      finishReason,
      usage,
      model,
    };
  }

  async function chat(req: ChatRequest): Promise<ChatResult> {
    if (!baseUrl) {
      throw new LlmError('unknown', {
        provider: providerId,
        model: req.model,
        message: 'Provider base URL is missing.',
      });
    }

    const startedAt = nowFn();
    let ttfbMs: number | undefined;
    let lastStatus: number | undefined;
    const wantsStream = Boolean(req.stream && providerSupportsStream);
    const maxTokensToSend = effectiveMaxTokens(req.model, req.maxTokens);

    const legacyCap = req.timeoutMs;
    const ttfbMsLimit = req.ttfbTimeoutMs ?? (legacyCap !== undefined ? legacyCap : defaultTtfb);
    const idleMsLimit = wantsStream
      ? (req.idleTimeoutMs ?? (legacyCap !== undefined ? legacyCap : defaultIdle))
      : 0;
    const totalMsLimit = req.totalTimeoutMs ?? (legacyCap !== undefined ? legacyCap : defaultTotal);

    const composed = createPhasedSignal(req.signal, {
      ttfbMs: ttfbMsLimit,
      idleMs: idleMsLimit,
      totalMs: totalMsLimit,
    });
    let lastProgressAt = -Infinity;

    const emitProgress = (
      phase: 'connecting' | 'waiting' | 'streaming',
      chars: number,
      force = false
    ) => {
      if (!req.onProgress) return;
      const now = nowFn();
      if (!force && now - lastProgressAt < PROGRESS_THROTTLE_MS) return;
      lastProgressAt = now;
      req.onProgress({ phase, chars });
    };

    const emitActivity = (event: LlmActivityEvent) => {
      if (!req.onActivity) return;
      try {
        req.onActivity(event);
      } catch {
        // Activity listeners must never break the AI request.
      }
    };

    const includeThoughtsKey = makeIncludeThoughtsKey(providerId, req.model);
    let includeJsonMode =
      apiFormat === 'openai' &&
      Boolean(req.json && providerSupportsJsonMode) &&
      !isParamUnsupported(providerId, req.model, 'response_format');
    let includeReasoningEffort =
      apiFormat === 'openai' &&
      supportsReasoningEffort(provider, req.model) &&
      !isParamUnsupported(providerId, req.model, 'reasoning_effort');
    let includeThoughts =
      apiFormat === 'gemini' &&
      wantsStream &&
      Boolean(req.wantReasoning) &&
      !unsupportedIncludeThoughts.has(includeThoughtsKey);
    let useMaxCompletionTokens =
      apiFormat === 'openai' && isParamUnsupported(providerId, req.model, 'max_tokens');
    let omitTemperature = isParamUnsupported(providerId, req.model, 'temperature');
    let hadReasoning = false;
    let callOk = false;

    const handleReasoningDelta = req.onActivity
      ? (delta: string) => {
          if (!delta) return;
          hadReasoning = true;
          emitActivity({ kind: 'reasoning', delta });
        }
      : undefined;

    const handleTextUpdate = req.onActivity
      ? (fullText: string) => {
          emitActivity({ kind: 'writing', chars: fullText.length, text: fullText });
        }
      : undefined;

    const recordFirstByte = () => {
      if (ttfbMs === undefined) {
        ttfbMs = Math.max(0, Math.round(nowFn() - startedAt));
      }
    };

    try {
      emitProgress('connecting', 0, true);
      emitActivity({
        kind: 'connecting',
        purpose: req.purpose,
        model: req.model,
        attempt: req.attempt ?? 1,
      });

      let res: Response | null = null;
      let fallbackAdjustments = 0;

      while (true) {
        res = await sendChatRequest(
          req,
          {
            includeJsonMode,
            includeReasoningEffort,
            useMaxCompletionTokens,
            omitTemperature,
            maxTokensToSend,
            includeThoughts,
          },
          composed
        );
        lastStatus = res.status;

        if (!res.ok && (res.status === 400 || res.status === 422) && fallbackAdjustments < 4) {
          const bodyText = await res.text().catch(() => '');
          if (apiFormat === 'gemini' && includeThoughts && isIncludeThoughtsError(res.status, bodyText)) {
            unsupportedIncludeThoughts.add(includeThoughtsKey);
            includeThoughts = false;
            fallbackAdjustments += 1;
            continue;
          }
          if (apiFormat === 'openai' && includeReasoningEffort && isReasoningEffortError(res.status, bodyText)) {
            markUnsupportedParam(providerId, req.model, 'reasoning_effort');
            includeReasoningEffort = false;
            fallbackAdjustments += 1;
            continue;
          }
          if (apiFormat === 'openai' && includeJsonMode && isResponseFormatError(res.status, bodyText)) {
            markUnsupportedParam(providerId, req.model, 'response_format');
            includeJsonMode = false;
            fallbackAdjustments += 1;
            continue;
          }
          if (apiFormat === 'openai' && !useMaxCompletionTokens && isMaxTokensParamError(res.status, bodyText)) {
            markUnsupportedParam(providerId, req.model, 'max_tokens');
            useMaxCompletionTokens = true;
            fallbackAdjustments += 1;
            continue;
          }
          if (req.temperature !== undefined && !omitTemperature && isTemperatureParamError(res.status, bodyText)) {
            markUnsupportedParam(providerId, req.model, 'temperature');
            omitTemperature = true;
            fallbackAdjustments += 1;
            continue;
          }
          throw mapHttpErrorToLlmError(res.status, bodyText, res.headers, providerId, apiKey, {
            model: req.model,
            now: nowFn(),
          });
        }

        if (!res.ok) {
          const bodyText = await res.text().catch(() => '');
          throw mapHttpErrorToLlmError(res.status, bodyText, res.headers, providerId, apiKey, {
            model: req.model,
            now: nowFn(),
          });
        }

        break;
      }

      composed.markHeadersReceived();
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const reasoningEffortSent = includeReasoningEffort ? 'low' : undefined;

      let result: ChatResult;
      if (wantsStream && contentType.includes('text/event-stream')) {
        emitProgress('waiting', 0);
        emitActivity({
          kind: 'waiting',
          purpose: req.purpose,
          model: req.model,
          attempt: req.attempt ?? 1,
        });
        const streamCtx = {
          providerId,
          apiKey,
          req,
          resetIdle: composed.resetIdle,
          onStreamingProgress: (chars: number) => emitProgress('streaming', chars),
          onFirstByte: recordFirstByte,
          onReasoning: handleReasoningDelta,
          onText: handleTextUpdate,
          nowFn,
        };
        if (apiFormat === 'anthropic') {
          result = await readAnthropicSseStream(res, streamCtx);
        } else if (apiFormat === 'gemini') {
          result = await readGeminiSseStream(res, streamCtx);
        } else {
          result = await readSseStream(
            res,
            req,
            composed,
            (chars) => emitProgress('streaming', chars),
            recordFirstByte,
            handleReasoningDelta,
            handleTextUpdate
          );
        }
      } else {
        emitProgress('waiting', 0);
        emitActivity({
          kind: 'waiting',
          purpose: req.purpose,
          model: req.model,
          attempt: req.attempt ?? 1,
        });
        const bodyText = await res.text();
        recordFirstByte();
        const parsed =
          apiFormat === 'anthropic'
            ? parseAnthropicJsonCompletion(
                bodyText,
                req.model,
                providerId,
                apiKey,
                res.headers,
                Boolean(req.allowTruncated),
                nowFn()
              )
            : apiFormat === 'gemini'
              ? parseGeminiJsonCompletion(
                  bodyText,
                  req.model,
                  providerId,
                  apiKey,
                  res.headers,
                  Boolean(req.allowTruncated),
                  nowFn()
                )
              : parseJsonCompletion(
                  bodyText,
                  req.model,
                  providerId,
                  apiKey,
                  res.headers,
                  Boolean(req.allowTruncated),
                  nowFn()
                );
        result = {
          ...parsed,
          text: scrubSecret(parsed.text, apiKey),
        };
      }

      const latencyMs = Math.max(0, Math.round(nowFn() - startedAt));
      result.maxTokensSent = maxTokensToSend;
      result.reasoningEffortSent = reasoningEffortSent;
      result.ttfbMs = ttfbMs;
      result.latencyMs = latencyMs;

      emitCallLog({
        at: nowFn(),
        provider: providerId,
        model: result.model || req.model,
        purpose: req.purpose,
        status: lastStatus,
        ok: true,
        attempt: req.attempt ?? 1,
        latencyMs,
        ttfbMs,
        finishReason: result.finishReason,
        promptTokens: result.usage?.promptTokens,
        completionTokens: result.usage?.completionTokens,
        maxTokensSent: maxTokensToSend,
        reasoningEffortSent,
        streamed: wantsStream && contentType.includes('text/event-stream'),
        keyLabel: options.keyLabel,
      });

      callOk = true;
      return result;
    } catch (err) {
      const mapped = mapFetchErrorToLlmError(err, {
        abortedByCaller: composed.isCallerAborted(),
        timedOut: composed.isTimedOut(),
        timeoutPhase: composed.getTimeoutPhase(),
        provider: providerId,
        model: req.model,
        targetOrigin,
        appOrigin: options.appOrigin,
        isOnline: options.isOnline,
      });
      if (!mapped.model) mapped.model = req.model;
      if (mapped.attempt === undefined && req.attempt !== undefined) mapped.attempt = req.attempt;

      emitCallLog({
        at: nowFn(),
        provider: providerId,
        model: req.model,
        purpose: req.purpose,
        status: mapped.status ?? lastStatus,
        ok: false,
        kind: mapped.kind,
        providerCode: mapped.providerCode,
        providerMessage: mapped.providerMessage,
        attempt: req.attempt ?? 1,
        latencyMs: Math.max(0, Math.round(nowFn() - startedAt)),
        ttfbMs,
        finishReason: mapped.finishReason,
        maxTokensSent: maxTokensToSend,
        reasoningEffortSent: includeReasoningEffort ? 'low' : undefined,
        streamed: wantsStream,
        keyLabel: options.keyLabel,
      });

      throw mapped;
    } finally {
      emitActivity({ kind: 'done', ok: callOk, hadReasoning });
      composed.cleanup();
    }
  }

  return {
    chat,
    listModels,
  };
}
