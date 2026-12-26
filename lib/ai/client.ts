import {
  normalizeBaseUrl,
  ProviderDef,
  supportsJsonModeForProvider,
} from './providers';
import {
  ChatClient,
  ChatRequest,
  ChatResult,
  isResponseFormatError,
  LlmError,
  mapFetchErrorToLlmError,
  mapHttpErrorToLlmError,
  ModelInfo,
  scrubSecret,
} from './types';

export const DEFAULT_TIMEOUT_MS = 90_000;
const PROGRESS_THROTTLE_MS = 100;

export interface CreateChatClientOptions {
  provider: ProviderDef | { id?: string; baseUrl: string };
  apiKey: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  isOnline?: boolean;
  appOrigin?: string;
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

function createComposedSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
): {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  isCallerAborted: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = false;

  const onCallerAbort = () => {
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

  const timer =
    timeoutMs > 0 && Number.isFinite(timeoutMs) && !controller.signal.aborted
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(new Error('Request timed out'));
        }, timeoutMs)
      : null;

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    isCallerAborted: () => callerAborted,
    cleanup: () => {
      if (timer !== null) clearTimeout(timer);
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

function parseJsonCompletion(
  bodyText: string,
  fallbackModel: string,
  providerLabel: string,
  allowTruncated: boolean
): ChatResult {
  let data: unknown;
  try {
    data = JSON.parse(bodyText);
  } catch {
    throw new LlmError('parse', { provider: providerLabel });
  }

  if (!data || typeof data !== 'object') {
    throw new LlmError('parse', { provider: providerLabel });
  }

  const obj = data as Record<string, unknown>;
  const choices = Array.isArray(obj.choices) ? obj.choices : null;
  if (!choices || choices.length === 0 || !choices[0] || typeof choices[0] !== 'object') {
    throw new LlmError('parse', { provider: providerLabel });
  }

  const choice = choices[0] as Record<string, unknown>;
  const message = choice.message && typeof choice.message === 'object'
    ? (choice.message as Record<string, unknown>)
    : null;
  const text = message ? extractTextContent(message.content) : extractTextContent(choice.text);
  const finishReason = typeof choice.finish_reason === 'string' ? choice.finish_reason : undefined;
  const model = typeof obj.model === 'string' && obj.model.trim() ? obj.model : fallbackModel;
  const usage = parseUsage(obj.usage);

  if (finishReason === 'length' && !allowTruncated) {
    throw new LlmError('truncated', { provider: providerLabel });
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
  const baseUrl = normalizeBaseUrl(provider.baseUrl);
  const targetOrigin = safeOrigin(baseUrl);
  const providerId = 'id' in provider && provider.id ? provider.id : targetOrigin || 'custom';
  const modelsPath = 'modelsPath' in provider && provider.modelsPath ? provider.modelsPath : '/models';
  const chatPath = 'chatPath' in provider && provider.chatPath ? provider.chatPath : '/chat/completions';
  const providerSupportsStream = 'supportsStream' in provider ? provider.supportsStream : true;
  const providerSupportsJsonMode = supportsJsonModeForProvider(provider);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const nowFn = options.now ?? (() => Date.now());

  const makeAuthHeaders = (extra?: Record<string, string>): Record<string, string> => ({
    Authorization: `Bearer ${apiKey}`,
    ...extra,
  });

  async function listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    if (!baseUrl) {
      throw new LlmError('unknown', {
        provider: providerId,
        message: 'Provider base URL is missing.',
      });
    }

    const composed = createComposedSignal(signal, DEFAULT_TIMEOUT_MS);
    try {
      const res = await fetchFn(`${baseUrl}${modelsPath}`, {
        method: 'GET',
        headers: makeAuthHeaders({ Accept: 'application/json' }),
        signal: composed.signal,
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw mapHttpErrorToLlmError(res.status, bodyText, res.headers, providerId, apiKey);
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
    includeJsonMode: boolean,
    composed: ReturnType<typeof createComposedSignal>
  ): Promise<Response> {
    const wantsStream = Boolean(req.stream && providerSupportsStream);
    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages,
      max_tokens: req.maxTokens,
    };
    if (req.temperature !== undefined) {
      body.temperature = req.temperature;
    }
    if (wantsStream) {
      body.stream = true;
    }
    if (includeJsonMode) {
      body.response_format = { type: 'json_object' };
    }

    return fetchFn(`${baseUrl}${chatPath}`, {
      method: 'POST',
      headers: makeAuthHeaders({
        'Content-Type': 'application/json',
        Accept: wantsStream ? 'text/event-stream, application/json' : 'application/json',
      }),
      body: JSON.stringify(body),
      signal: composed.signal,
    });
  }

  async function readSseStream(
    res: Response,
    req: ChatRequest,
    onStreamingProgress: (chars: number) => void
  ): Promise<ChatResult> {
    if (!res.body) {
      throw new LlmError('parse', { provider: providerId });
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
          throw new LlmError('parse', { provider: providerId });
        }
        return;
      }

      if (!chunk || typeof chunk !== 'object') return;
      sawValidChunk = true;
      const obj = chunk as Record<string, unknown>;

      if (typeof obj.model === 'string' && obj.model.trim()) {
        model = obj.model;
      }
      const chunkUsage = parseUsage(obj.usage);
      if (chunkUsage) {
        usage = chunkUsage;
      }

      const choices = Array.isArray(obj.choices) ? obj.choices : [];
      const choice = choices[0] && typeof choices[0] === 'object'
        ? (choices[0] as Record<string, unknown>)
        : null;
      if (!choice) return;

      if (typeof choice.finish_reason === 'string') {
        finishReason = choice.finish_reason;
      }

      const delta = choice.delta && typeof choice.delta === 'object'
        ? (choice.delta as Record<string, unknown>)
        : null;
      const deltaText = delta
        ? extractTextContent(delta.content)
        : choice.message && typeof choice.message === 'object'
          ? extractTextContent((choice.message as Record<string, unknown>).content)
          : '';

      if (deltaText) {
        text += deltaText;
        onStreamingProgress(text.length);
      }
    };

    try {
      while (!sawDone) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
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
      throw new LlmError('parse', { provider: providerId });
    }

    if (finishReason === 'length' && !req.allowTruncated) {
      throw new LlmError('truncated', { provider: providerId });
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
        message: 'Provider base URL is missing.',
      });
    }

    const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const composed = createComposedSignal(req.signal, timeoutMs);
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

    try {
      emitProgress('connecting', 0, true);

      let includeJsonMode = Boolean(req.json && providerSupportsJsonMode);
      let res = await sendChatRequest(req, includeJsonMode, composed);

      if (!res.ok && includeJsonMode && res.status === 400) {
        const bodyText = await res.text().catch(() => '');
        if (isResponseFormatError(res.status, bodyText)) {
          includeJsonMode = false;
          res = await sendChatRequest(req, false, composed);
        } else {
          throw mapHttpErrorToLlmError(res.status, bodyText, res.headers, providerId, apiKey);
        }
      }

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw mapHttpErrorToLlmError(res.status, bodyText, res.headers, providerId, apiKey);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const wantsStream = Boolean(req.stream && providerSupportsStream);

      if (wantsStream && contentType.includes('text/event-stream')) {
        emitProgress('waiting', 0);
        return await readSseStream(res, req, (chars) => {
          emitProgress('streaming', chars);
        });
      }

      emitProgress('waiting', 0);
      const bodyText = await res.text();
      const result = parseJsonCompletion(
        bodyText,
        req.model,
        providerId,
        Boolean(req.allowTruncated)
      );
      return {
        ...result,
        text: scrubSecret(result.text, apiKey),
      };
    } catch (err) {
      throw mapFetchErrorToLlmError(err, {
        abortedByCaller: composed.isCallerAborted(),
        timedOut: composed.isTimedOut(),
        provider: providerId,
        targetOrigin,
        appOrigin: options.appOrigin,
        isOnline: options.isOnline,
      });
    } finally {
      composed.cleanup();
    }
  }

  return {
    chat,
    listModels,
  };
}
