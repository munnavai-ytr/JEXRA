export type LlmErrorKind =
  | 'auth'
  | 'credits'
  | 'rate'
  | 'server'
  | 'network'
  | 'cors'
  | 'timeout'
  | 'model'
  | 'truncated'
  | 'parse'
  | 'abort';

export class LlmError extends Error {
  readonly kind: LlmErrorKind;
  readonly status?: number;
  readonly retryAfterSec?: number;

  constructor(
    kind: LlmErrorKind,
    message: string,
    status?: number,
    retryAfterSec?: number
  ) {
    super(message);
    this.name = 'LlmError';
    this.kind = kind;
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface OpenRouterModel {
  id: string;
  name: string;
  contextLength: number;
  pricingPrompt: number;
  pricingCompletion: number;
  isFree: boolean;
}

const MODELS_URL = 'https://openrouter.ai/api/v1/models';
const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MODELS_CACHE_KEY = 'jexra.openrouter.models.v1';
const MODELS_TTL_MS = 10 * 60 * 1000;
const CHAT_TIMEOUT_MS = 90_000;

let memModelsCache: { ts: number; models: OpenRouterModel[] } | null = null;

export function clearModelsCache(): void {
  memModelsCache = null;
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(MODELS_CACHE_KEY);
    }
  } catch {
    // ignore
  }
}

export function parseRetryAfter(
  header: string | null | undefined,
  nowMs = Date.now()
): number | undefined {
  if (!header || typeof header !== 'string') return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num <= 0) return undefined;
    return Math.min(120, Math.max(1, Math.ceil(num)));
  }

  const parsedDate = Date.parse(trimmed);
  if (!Number.isFinite(parsedDate)) return undefined;
  const deltaSec = Math.ceil((parsedDate - nowMs) / 1000);
  if (deltaSec <= 0) return undefined;
  return Math.min(120, Math.max(1, deltaSec));
}

export function redactSecret(text: string, key?: string): string {
  let out = text
    .replace(/sk-or-v1-[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [redacted]');
  const k = key?.trim();
  if (k && k.length >= 6) {
    out = out.split(k).join('[redacted]');
  }
  return out;
}

export function stripThinkingTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function toNum(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

export function getCachedModels(): OpenRouterModel[] {
  if (memModelsCache && Array.isArray(memModelsCache.models)) {
    return memModelsCache.models;
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(MODELS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { models?: OpenRouterModel[] };
        if (Array.isArray(parsed.models)) {
          return parsed.models;
        }
      }
    } catch {
      // ignore
    }
  }
  return [];
}

export async function listModels(opts?: {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  nowMs?: number;
  forceRefresh?: boolean;
}): Promise<OpenRouterModel[]> {
  const now = opts?.nowMs ?? Date.now();
  if (!opts?.forceRefresh && memModelsCache && now - memModelsCache.ts < MODELS_TTL_MS) {
    return memModelsCache.models;
  }

  if (!opts?.forceRefresh && typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(MODELS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { ts?: number; models?: OpenRouterModel[] };
        if (
          typeof parsed.ts === 'number' &&
          now - parsed.ts < MODELS_TTL_MS &&
          Array.isArray(parsed.models)
        ) {
          memModelsCache = { ts: parsed.ts, models: parsed.models };
          return parsed.models;
        }
      }
    } catch {
      // ignore cache parse failures
    }
  }

  const doFetch: typeof fetch =
    opts?.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  let resp: Response;
  try {
    resp = await doFetch(MODELS_URL, {
      method: 'GET',
      signal: opts?.signal,
    });
  } catch (err) {
    if (opts?.signal?.aborted) {
      throw new LlmError('abort', 'Model list request cancelled.');
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new LlmError('network', `Failed to load OpenRouter models: ${redactSecret(msg)}`);
  }

  if (!resp.ok) {
    const isServer =
      resp.status === 408 ||
      resp.status === 425 ||
      resp.status === 500 ||
      resp.status === 502 ||
      resp.status === 503 ||
      resp.status === 504;
    const retryAfterSec =
      resp.status === 429 || isServer
        ? parseRetryAfter(resp.headers?.get?.('retry-after'))
        : undefined;
    throw new LlmError(
      resp.status === 429 ? 'rate' : isServer ? 'server' : 'network',
      `Failed to fetch OpenRouter models (HTTP ${resp.status}).`,
      resp.status,
      retryAfterSec
    );
  }

  let body: { data?: Array<Record<string, unknown>> };
  try {
    body = (await resp.json()) as { data?: Array<Record<string, unknown>> };
  } catch {
    throw new LlmError('parse', 'Invalid JSON returned from OpenRouter models endpoint.');
  }

  const items = Array.isArray(body.data) ? body.data : [];
  const models: OpenRouterModel[] = [];

  for (const item of items) {
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id) continue;
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id;
    const contextLength = toNum(item.context_length);
    const pricing = (item.pricing && typeof item.pricing === 'object'
      ? item.pricing
      : {}) as Record<string, unknown>;
    const pricingPrompt = toNum(pricing.prompt);
    const pricingCompletion = toNum(pricing.completion);
    const isFree =
      (pricingPrompt === 0 && pricingCompletion === 0) || id.endsWith(':free');
    models.push({
      id,
      name,
      contextLength,
      pricingPrompt,
      pricingCompletion,
      isFree,
    });
  }

  models.sort((a, b) => Number(b.isFree) - Number(a.isFree) || a.name.localeCompare(b.name));

  memModelsCache = { ts: now, models };
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(MODELS_CACHE_KEY, JSON.stringify(memModelsCache));
    }
  } catch {
    // ignore storage quota errors
  }

  return models;
}

interface ChatOnceResult {
  content: string;
  model: string;
}

async function chatOnce(opts: {
  key: string;
  model: string;
  messages: ChatMessage[];
  includeResponseFormat: boolean;
  maxTokens: number;
  temperature: number;
  allowTruncated?: boolean;
  referer: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs: number;
}): Promise<{ ok: true; res: ChatOnceResult } | { ok: false; err: LlmError; shouldRetryWithoutFormat: boolean; shouldRetryEmpty: boolean }> {
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) {
      return {
        ok: false,
        err: new LlmError('abort', 'Generation cancelled.'),
        shouldRetryWithoutFormat: false,
        shouldRetryEmpty: false,
      };
    }
    opts.signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs);

  const doFetch: typeof fetch =
    opts.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  try {
    const payload: Record<string, unknown> = {
      model: opts.model,
      messages: opts.messages,
      temperature: opts.temperature,
      max_tokens: opts.maxTokens,
    };
    if (opts.includeResponseFormat) {
      payload.response_format = { type: 'json_object' };
    }

    let resp: Response;
    try {
      resp = await doFetch(CHAT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${opts.key}`,
          'HTTP-Referer': opts.referer,
          'X-Title': 'Jexra',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      if (opts.signal?.aborted) {
        return {
          ok: false,
          err: new LlmError('abort', 'Generation cancelled.'),
          shouldRetryWithoutFormat: false,
          shouldRetryEmpty: false,
        };
      }
      if (timedOut) {
        return {
          ok: false,
          err: new LlmError('timeout', 'OpenRouter request timed out (90s).'),
          shouldRetryWithoutFormat: false,
          shouldRetryEmpty: false,
        };
      }
      const rawMsg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        err: new LlmError('network', `Network error: ${redactSecret(rawMsg, opts.key)}`),
        shouldRetryWithoutFormat: false,
        shouldRetryEmpty: false,
      };
    }

    const rawText = await resp.text();
    let parsedBody: Record<string, unknown> | null = null;
    try {
      parsedBody = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsedBody = null;
    }

    const bodyErrMsg =
      parsedBody?.error && typeof parsedBody.error === 'object'
        ? String((parsedBody.error as Record<string, unknown>).message ?? '')
        : '';
    const errDetail = redactSecret(bodyErrMsg || rawText.slice(0, 200), opts.key);

    if (!resp.ok) {
      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: false,
          err: new LlmError('auth', 'OpenRouter rejected the API key (check key & credits).', resp.status),
          shouldRetryWithoutFormat: false,
          shouldRetryEmpty: false,
        };
      }
      if (resp.status === 402) {
        return {
          ok: false,
          err: new LlmError('credits', 'No credits on this key — choose a free model or add credits.', 402),
          shouldRetryWithoutFormat: false,
          shouldRetryEmpty: false,
        };
      }
      if (resp.status === 429) {
        const retryAfterSec = parseRetryAfter(resp.headers?.get?.('retry-after'));
        return {
          ok: false,
          err: new LlmError(
            'rate',
            'OpenRouter rate limit reached. Wait a moment and retry.',
            429,
            retryAfterSec
          ),
          shouldRetryWithoutFormat: false,
          shouldRetryEmpty: false,
        };
      }
      if (
        resp.status === 408 ||
        resp.status === 425 ||
        resp.status === 500 ||
        resp.status === 502 ||
        resp.status === 503 ||
        resp.status === 504
      ) {
        const retryAfterSec = parseRetryAfter(resp.headers?.get?.('retry-after'));
        return {
          ok: false,
          err: new LlmError(
            'server',
            `OpenRouter is temporarily busy (HTTP ${resp.status}).`,
            resp.status,
            retryAfterSec
          ),
          shouldRetryWithoutFormat: false,
          shouldRetryEmpty: false,
        };
      }

      const mentionsFormat = /response_format|json_object|structured|unsupported/i.test(errDetail);
      const canDropFormat =
        opts.includeResponseFormat &&
        (resp.status === 400 || resp.status === 404 || resp.status === 422 || mentionsFormat);

      return {
        ok: false,
        err: new LlmError(
          'model',
          `Model request failed (HTTP ${resp.status}): ${errDetail || 'unknown error'}`,
          resp.status
        ),
        shouldRetryWithoutFormat: canDropFormat,
        shouldRetryEmpty: false,
      };
    }

    if (parsedBody?.error) {
      const mentionsFormat = /response_format|json_object|structured/i.test(errDetail);
      return {
        ok: false,
        err: new LlmError('model', `OpenRouter error: ${errDetail || 'provider error'}`),
        shouldRetryWithoutFormat: opts.includeResponseFormat && mentionsFormat,
        shouldRetryEmpty: !mentionsFormat,
      };
    }

    const choices = Array.isArray(parsedBody?.choices) ? parsedBody.choices : [];
    const first = (choices[0] ?? {}) as Record<string, unknown>;
    const finishReason = typeof first.finish_reason === 'string' ? first.finish_reason : '';
    if (finishReason === 'length' && !opts.allowTruncated) {
      return {
        ok: false,
        err: new LlmError(
          'truncated',
          'The model ran out of tokens before finishing the JSON. Try a shorter story, fewer seconds, or a model with a larger output limit.'
        ),
        shouldRetryWithoutFormat: false,
        shouldRetryEmpty: false,
      };
    }

    const msgObj = (first.message ?? {}) as Record<string, unknown>;
    const rawContent = typeof msgObj.content === 'string' ? msgObj.content : '';
    const cleaned = stripThinkingTags(rawContent);

    if (!cleaned && !(opts.allowTruncated && finishReason === 'length')) {
      return {
        ok: false,
        err: new LlmError('model', 'Model returned empty content.'),
        shouldRetryWithoutFormat: false,
        shouldRetryEmpty: true,
      };
    }

    const resolvedModel =
      typeof parsedBody?.model === 'string' && parsedBody.model.trim()
        ? parsedBody.model.trim()
        : opts.model;

    return { ok: true, res: { content: cleaned, model: resolvedModel } };
  } finally {
    clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export async function chat(opts: {
  key: string;
  model: string;
  messages: ChatMessage[];
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  referer?: string;
  timeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
  skipResponseFormat?: boolean;
  allowTruncated?: boolean;
}): Promise<ChatOnceResult> {
  const key = opts.key.trim();
  const model = opts.model.trim();
  if (!key) {
    throw new LlmError('auth', 'Enter your OpenRouter API key first.');
  }
  if (!model) {
    throw new LlmError('model', 'Pick or enter an OpenRouter model ID first.');
  }

  const referer =
    opts.referer ??
    (typeof window !== 'undefined' ? window.location.origin : 'https://jexra.app');
  const timeoutMs = opts.timeoutMs ?? CHAT_TIMEOUT_MS;
  const maxTokens = opts.maxTokens ?? 6000;
  const temperature = opts.temperature ?? 0.8;

  const first = await chatOnce({
    key,
    model,
    messages: opts.messages,
    includeResponseFormat: !opts.skipResponseFormat,
    maxTokens,
    temperature,
    allowTruncated: opts.allowTruncated,
    referer,
    signal: opts.signal,
    fetchImpl: opts.fetchImpl,
    timeoutMs,
  });

  if (first.ok) return first.res;

  if (first.shouldRetryWithoutFormat) {
    const fallback = await chatOnce({
      key,
      model,
      messages: opts.messages,
      includeResponseFormat: false,
      maxTokens,
      temperature,
      allowTruncated: opts.allowTruncated,
      referer,
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
      timeoutMs,
    });
    if (fallback.ok) return fallback.res;
    throw fallback.err;
  }

  if (first.shouldRetryEmpty) {
    const retry = await chatOnce({
      key,
      model,
      messages: opts.messages,
      includeResponseFormat: false,
      maxTokens,
      temperature,
      allowTruncated: opts.allowTruncated,
      referer,
      signal: opts.signal,
      fetchImpl: opts.fetchImpl,
      timeoutMs,
    });
    if (retry.ok) return retry.res;
    throw retry.err;
  }

  throw first.err;
}

export async function testKeyAndModel(opts: {
  key: string;
  model: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{ model: string }> {
  const res = await chat({
    key: opts.key,
    model: opts.model,
    messages: [{ role: 'user', content: 'Reply with the single word OK' }],
    maxTokens: 8,
    temperature: 0,
    skipResponseFormat: true,
    allowTruncated: true,
    signal: opts.signal,
    fetchImpl: opts.fetchImpl,
  });
  return { model: res.model };
}

