import { LlmError, stripThinkingTags } from '../../shortkit/llm/openrouter.ts';
import { normalizeModels, stripGeminiPrefix } from '../models.ts';
import type { ChatOpts, ModelInfo } from '../types.ts';
import { joinUrl } from '../urlTools.ts';
import {
  DEFAULT_NON_STREAM_TOTAL_TIMEOUT_MS,
  DEFAULT_STREAM_FIRST_BYTE_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  DEFAULT_STREAM_TOTAL_TIMEOUT_MS,
  createTimeoutLlmError,
  detectCorsOrNetwork,
  extractErrorDetail,
  getSessionQuirks,
  isBillingError,
  isServerStatus,
  parseResetHeader,
  safeFetch,
  setSessionQuirk,
  withFetchTimeout,
  withStreamTimeouts,
} from './shared.ts';
import { parseSseStream } from './sse.ts';

const MODELS_TIMEOUT_MS = 20_000;

export interface OpenAiCompatConfig {
  providerId: string;
  providerName: string;
  baseUrl: string;
  modelsPath: string | null;
  secret: string;
}

function buildHeaders(cfg: OpenAiCompatConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.secret}`,
  };
  if (cfg.providerId === 'openrouter') {
    headers['X-Title'] = 'Jexra';
    headers['HTTP-Referer'] =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://jexra.app';
  }
  return headers;
}

function resolveModelId(providerId: string, rawModel: string): string {
  const trimmed = rawModel.trim();
  return providerId === 'gemini' ? stripGeminiPrefix(trimmed) : trimmed;
}

function extractOpenAiUsage(rawUsage: unknown): { promptTokens: number; completionTokens: number } | undefined {
  if (!rawUsage || typeof rawUsage !== 'object') return undefined;
  const u = rawUsage as Record<string, unknown>;
  const pTok =
    typeof u.prompt_tokens === 'number' && Number.isFinite(u.prompt_tokens) && u.prompt_tokens >= 0
      ? Math.round(u.prompt_tokens)
      : undefined;
  const cTok =
    typeof u.completion_tokens === 'number' &&
    Number.isFinite(u.completion_tokens) &&
    u.completion_tokens >= 0
      ? Math.round(u.completion_tokens)
      : undefined;
  if (pTok !== undefined || cTok !== undefined) {
    return { promptTokens: pTok ?? 0, completionTokens: cTok ?? 0 };
  }
  return undefined;
}

function extractDeltaText(delta: unknown): string {
  if (!delta || typeof delta !== 'object') return '';
  const d = delta as Record<string, unknown>;
  // Explicitly ignore reasoning fields (reasoning, reasoning_content, reasoning_details)
  const content = d.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    let out = '';
    for (const part of content) {
      if (
        part &&
        typeof part === 'object' &&
        (part as Record<string, unknown>).type === 'text' &&
        typeof (part as Record<string, unknown>).text === 'string'
      ) {
        out += (part as Record<string, unknown>).text as string;
      }
    }
    return out;
  }
  return '';
}

function mapProviderErrorBody(
  cfg: OpenAiCompatConfig,
  parsedBody: Record<string, unknown>,
  status: number,
  omitResponseFormat: boolean
): AttemptRetry {
  const errDetail = extractErrorDetail(parsedBody, '', cfg.secret);
  const errObj =
    parsedBody.error && typeof parsedBody.error === 'object'
      ? (parsedBody.error as Record<string, unknown>)
      : null;
  const errCode = typeof errObj?.code === 'number' ? errObj.code : status;
  const errType = typeof errObj?.type === 'string' ? errObj.type : '';

  if (isBillingError(errCode, errDetail) || /insufficient_quota|billing/i.test(errType)) {
    return {
      ok: false,
      err: new LlmError(
        'credits',
        `${cfg.providerName} reported no credits or billing quota left.`,
        errCode
      ),
    };
  }
  if (errCode === 401 || errCode === 403 || /auth|invalid_api_key/i.test(errType)) {
    return {
      ok: false,
      err: new LlmError('auth', `${cfg.providerName} rejected the API key.`, errCode),
    };
  }
  if (errCode === 429 || /rate_limit/i.test(errType)) {
    return {
      ok: false,
      err: new LlmError(
        'rate',
        `${cfg.providerName} rate limit reached. Wait a moment and retry.`,
        429
      ),
    };
  }
  if (isServerStatus(errCode) || /overloaded|server_error/i.test(errType)) {
    return {
      ok: false,
      err: new LlmError(
        'server',
        `${cfg.providerName} is temporarily busy (HTTP ${errCode}).`,
        errCode
      ),
    };
  }
  if (!omitResponseFormat && /response_format|json_object|structured/i.test(errDetail)) {
    return {
      ok: false,
      err: new LlmError('model', errDetail),
      retry: 'omit_response_format',
    };
  }
  return {
    ok: false,
    err: new LlmError('model', `${cfg.providerName} error: ${errDetail || 'provider error'}`),
  };
}

interface AttemptResult {
  ok: true;
  content: string;
  finishReason?: string;
  usage?: { promptTokens: number; completionTokens: number };
}

interface AttemptRetry {
  ok: false;
  err: LlmError;
  retry?:
    | 'max_completion_tokens'
    | 'omit_temperature'
    | 'omit_response_format'
    | 'omit_stream_options'
    | 'disable_stream'
    | 'shrink_max_tokens_8000'
    | 'shrink_max_tokens'
    | 'empty_retry';
}

function finalizeContent(
  cfg: OpenAiCompatConfig,
  opts: ChatOpts,
  rawContent: string,
  finishReason: string | undefined,
  usage: { promptTokens: number; completionTokens: number } | undefined
): AttemptResult | AttemptRetry {
  if (finishReason === 'length' && !opts.allowTruncated) {
    return {
      ok: false,
      err: new LlmError(
        'truncated',
        `${cfg.providerName} stopped before finishing the JSON (token limit reached).`
      ),
    };
  }

  const cleaned = stripThinkingTags(rawContent);
  if (!cleaned && !(opts.allowTruncated && finishReason === 'length')) {
    return {
      ok: false,
      err: new LlmError('model', `${cfg.providerName} returned empty content.`),
      retry: 'empty_retry',
    };
  }

  return { ok: true, content: cleaned, finishReason, ...(usage ? { usage } : {}) };
}

async function chatOnce(
  cfg: OpenAiCompatConfig,
  opts: ChatOpts,
  state: {
    modelId: string;
    useMaxCompletionTokens: boolean;
    omitTemperature: boolean;
    omitResponseFormat: boolean;
    omitStreamOptions: boolean;
    disableStream: boolean;
    maxTokens: number;
  }
): Promise<AttemptResult | AttemptRetry> {
  const streamEnabled = Boolean(opts.stream) && !state.disableStream;
  const totalTimeoutMs =
    opts.totalTimeoutMs ??
    opts.timeoutMs ??
    (streamEnabled ? DEFAULT_STREAM_TOTAL_TIMEOUT_MS : DEFAULT_NON_STREAM_TOTAL_TIMEOUT_MS);

  const timers = withStreamTimeouts({
    firstByteTimeoutMs: streamEnabled
      ? opts.firstByteTimeoutMs ?? DEFAULT_STREAM_FIRST_BYTE_TIMEOUT_MS
      : totalTimeoutMs,
    idleTimeoutMs: streamEnabled
      ? opts.idleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS
      : totalTimeoutMs,
    totalTimeoutMs,
    callerSignal: opts.signal,
  });
  const doFetch = safeFetch(opts.fetchImpl);
  const startMs = Date.now();

  try {
    if (opts.signal?.aborted) {
      return { ok: false, err: new LlmError('abort', 'Generation cancelled.') };
    }

    opts.onProgress?.({ phase: 'connecting', elapsedMs: 0, chars: 0 });

    const payload: Record<string, unknown> = {
      model: state.modelId,
      messages: opts.messages,
    };
    if (state.useMaxCompletionTokens) {
      payload.max_completion_tokens = state.maxTokens;
    } else {
      payload.max_tokens = state.maxTokens;
    }
    if (!state.omitTemperature) {
      payload.temperature = opts.temperature ?? 0.8;
    }
    if (!state.omitResponseFormat) {
      payload.response_format = { type: 'json_object' };
    }
    if (streamEnabled) {
      payload.stream = true;
      if (!state.omitStreamOptions) {
        payload.stream_options = { include_usage: true };
      }
    }

    const url = joinUrl(cfg.baseUrl, '/chat/completions');
    let resp: Response;
    try {
      resp = await doFetch(url, {
        method: 'POST',
        headers: buildHeaders(cfg),
        body: JSON.stringify(payload),
        signal: timers.signal,
      });
    } catch (err) {
      if (opts.signal?.aborted) {
        return { ok: false, err: new LlmError('abort', 'Generation cancelled.') };
      }
      const timeoutReason = timers.getTimeoutReason();
      if (timeoutReason) {
        return {
          ok: false,
          err: createTimeoutLlmError(timers.formatTimeoutMessage(cfg.providerName), {
            gotBytes: timers.hasReceivedBytes(),
            timeoutKind: timeoutReason.kind,
          }),
        };
      }
      const mapped = await detectCorsOrNetwork({
        providerName: cfg.providerName,
        baseUrl: cfg.baseUrl,
        err,
        secret: cfg.secret,
        probeFetchImpl: opts.probeFetchImpl,
        isOnline: opts.isOnline,
      });
      return { ok: false, err: mapped };
    }

    const contentType = resp.headers.get('content-type') ?? '';
    const isSse = /text\/event-stream/i.test(contentType);

    if (!resp.ok) {
      let rawText = '';
      try {
        rawText = await resp.text();
      } catch (err) {
        if (opts.signal?.aborted) {
          return { ok: false, err: new LlmError('abort', 'Generation cancelled.') };
        }
        const timeoutReason = timers.getTimeoutReason();
        if (timeoutReason) {
          return {
            ok: false,
            err: createTimeoutLlmError(timers.formatTimeoutMessage(cfg.providerName), {
              gotBytes: timers.hasReceivedBytes(),
              timeoutKind: timeoutReason.kind,
            }),
          };
        }
        throw err;
      }

      let parsedBody: Record<string, unknown> | null = null;
      try {
        parsedBody = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsedBody = null;
      }
      const errDetail = extractErrorDetail(parsedBody, rawText, cfg.secret);

      if (isBillingError(resp.status, errDetail)) {
        return {
          ok: false,
          err: new LlmError(
            'credits',
            `${cfg.providerName} reported no credits or billing quota left.`,
            resp.status
          ),
        };
      }
      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: false,
          err: new LlmError(
            'auth',
            `${cfg.providerName} rejected the API key.`,
            resp.status
          ),
        };
      }
      if (resp.status === 429) {
        return {
          ok: false,
          err: new LlmError(
            'rate',
            `${cfg.providerName} rate limit reached. Wait a moment and retry.`,
            429,
            parseResetHeader(resp.headers)
          ),
        };
      }
      if (isServerStatus(resp.status)) {
        return {
          ok: false,
          err: new LlmError(
            'server',
            `${cfg.providerName} is temporarily busy (HTTP ${resp.status}).`,
            resp.status,
            parseResetHeader(resp.headers)
          ),
        };
      }

      if (resp.status === 400 || resp.status === 422) {
        if (
          streamEnabled &&
          !state.omitStreamOptions &&
          /stream_options|include_usage/i.test(errDetail)
        ) {
          return {
            ok: false,
            err: new LlmError('model', errDetail, resp.status),
            retry: 'omit_stream_options',
          };
        }
        if (
          streamEnabled &&
          /stream/i.test(errDetail) &&
          /unsupported|not support|invalid|not allowed|disabled|cannot stream/i.test(errDetail)
        ) {
          return {
            ok: false,
            err: new LlmError('model', errDetail, resp.status),
            retry: 'disable_stream',
          };
        }
        if (
          !state.useMaxCompletionTokens &&
          /max_tokens/i.test(errDetail) &&
          /max_completion_tokens|not supported|unsupported/i.test(errDetail)
        ) {
          return {
            ok: false,
            err: new LlmError('model', errDetail, resp.status),
            retry: 'max_completion_tokens',
          };
        }
        if (
          !state.omitTemperature &&
          /temperature/i.test(errDetail) &&
          /unsupported|only.*default|not supported/i.test(errDetail)
        ) {
          return {
            ok: false,
            err: new LlmError('model', errDetail, resp.status),
            retry: 'omit_temperature',
          };
        }
        if (
          !state.omitResponseFormat &&
          /response_format|json_object|structured|json/i.test(errDetail)
        ) {
          return {
            ok: false,
            err: new LlmError('model', errDetail, resp.status),
            retry: 'omit_response_format',
          };
        }
      }

      if (
        (resp.status === 413 ||
          (resp.status === 400 &&
            /too large|context length|tokens per minute|max.*tokens/i.test(errDetail))) &&
        state.maxTokens > 3500
      ) {
        return {
          ok: false,
          err: new LlmError('model', errDetail, resp.status),
          retry: state.maxTokens > 8000 ? 'shrink_max_tokens_8000' : 'shrink_max_tokens',
        };
      }

      if (!state.omitResponseFormat && resp.status === 404) {
        return {
          ok: false,
          err: new LlmError(
            'model',
            `${cfg.providerName} model request failed (HTTP ${resp.status}): ${errDetail || 'not found'}`,
            resp.status
          ),
          retry: 'omit_response_format',
        };
      }

      return {
        ok: false,
        err: new LlmError(
          'model',
          `${cfg.providerName} request failed (HTTP ${resp.status}): ${errDetail || 'unknown error'}`,
          resp.status
        ),
      };
    }

    opts.onProgress?.({ phase: 'waiting', elapsedMs: Date.now() - startMs, chars: 0 });

    // Streaming SSE path (with automatic fallback to JSON if non-SSE or missing body)
    if (streamEnabled && isSse && resp.body) {
      let rawContent = '';
      let finishReason: string | undefined;
      let usage: { promptTokens: number; completionTokens: number } | undefined;

      try {
        for await (const ev of parseSseStream(resp.body, {
          signal: timers.signal,
          onActivity: () => timers.markActivity(),
        })) {
          if (opts.signal?.aborted) {
            return { ok: false, err: new LlmError('abort', 'Generation cancelled.') };
          }
          const payloadStr = ev.data.trim();
          if (!payloadStr || payloadStr === '[DONE]') continue;

          let chunk: Record<string, unknown> | null = null;
          try {
            chunk = JSON.parse(payloadStr) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (!chunk || typeof chunk !== 'object') continue;

          if (chunk.error) {
            return mapProviderErrorBody(cfg, chunk, resp.status, state.omitResponseFormat);
          }

          const chunkUsage = extractOpenAiUsage(chunk.usage);
          if (chunkUsage) {
            usage = chunkUsage;
          }

          const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
          const first = (choices[0] ?? null) as Record<string, unknown> | null;
          if (!first) continue;

          if (typeof first.finish_reason === 'string' && first.finish_reason) {
            finishReason = first.finish_reason;
          }

          const deltaText = extractDeltaText(first.delta);
          if (deltaText) {
            rawContent += deltaText;
            opts.onProgress?.({
              phase: 'streaming',
              elapsedMs: Date.now() - startMs,
              chars: rawContent.length,
            });
          }
        }
      } catch (err) {
        if (opts.signal?.aborted) {
          return { ok: false, err: new LlmError('abort', 'Generation cancelled.') };
        }
        const timeoutReason = timers.getTimeoutReason();
        if (timeoutReason) {
          return {
            ok: false,
            err: createTimeoutLlmError(timers.formatTimeoutMessage(cfg.providerName), {
              gotBytes: timers.hasReceivedBytes(),
              timeoutKind: timeoutReason.kind,
            }),
          };
        }
        const mapped = await detectCorsOrNetwork({
          providerName: cfg.providerName,
          baseUrl: cfg.baseUrl,
          err,
          secret: cfg.secret,
          probeFetchImpl: opts.probeFetchImpl,
          isOnline: opts.isOnline,
        });
        return { ok: false, err: mapped };
      }

      return finalizeContent(cfg, opts, rawContent, finishReason, usage);
    }

    // Non-streaming JSON path (also serves as fallback for proxies ignoring stream: true or missing body)
    let rawText = '';
    try {
      rawText = await resp.text();
      if (rawText) timers.markActivity();
    } catch (err) {
      if (opts.signal?.aborted) {
        return { ok: false, err: new LlmError('abort', 'Generation cancelled.') };
      }
      const timeoutReason = timers.getTimeoutReason();
      if (timeoutReason) {
        return {
          ok: false,
          err: createTimeoutLlmError(timers.formatTimeoutMessage(cfg.providerName), {
            gotBytes: timers.hasReceivedBytes(),
            timeoutKind: timeoutReason.kind,
          }),
        };
      }
      const mapped = await detectCorsOrNetwork({
        providerName: cfg.providerName,
        baseUrl: cfg.baseUrl,
        err,
        secret: cfg.secret,
        probeFetchImpl: opts.probeFetchImpl,
        isOnline: opts.isOnline,
      });
      return { ok: false, err: mapped };
    }

    let parsedBody: Record<string, unknown> | null = null;
    try {
      parsedBody = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsedBody = null;
    }

    if (parsedBody?.error) {
      return mapProviderErrorBody(cfg, parsedBody, resp.status, state.omitResponseFormat);
    }

    const choices = Array.isArray(parsedBody?.choices) ? parsedBody.choices : [];
    const first = (choices[0] ?? {}) as Record<string, unknown>;
    const finishReason =
      typeof first.finish_reason === 'string' ? first.finish_reason : undefined;
    const msgObj = (first.message ?? {}) as Record<string, unknown>;
    const rawContent = typeof msgObj.content === 'string' ? msgObj.content : '';
    const usage = extractOpenAiUsage(parsedBody?.usage);

    return finalizeContent(cfg, opts, rawContent, finishReason, usage);
  } finally {
    timers.cleanup();
  }
}

export async function openAiCompatChat(
  cfg: OpenAiCompatConfig,
  opts: ChatOpts
): Promise<{
  content: string;
  finishReason?: string;
  usage?: { promptTokens: number; completionTokens: number };
  attempt?: number;
}> {
  const secret = cfg.secret.trim();
  const modelId = resolveModelId(cfg.providerId, opts.model);
  if (!secret) {
    throw new LlmError('auth', `Enter your ${cfg.providerName} API key first.`);
  }
  if (!modelId) {
    throw new LlmError('model', `Pick a ${cfg.providerName} model first.`);
  }

  const remembered = getSessionQuirks(cfg.providerId, modelId);
  const state = {
    modelId,
    useMaxCompletionTokens: Boolean(remembered.useMaxCompletionTokens),
    omitTemperature: Boolean(remembered.omitTemperature),
    omitResponseFormat: Boolean(opts.skipResponseFormat || remembered.omitResponseFormat),
    omitStreamOptions: Boolean(remembered.omitStreamOptions),
    disableStream: Boolean(remembered.disableStream),
    maxTokens: opts.maxTokens ?? 6000,
  };

  const tried = new Set<string>();

  for (let i = 0; i < 6; i++) {
    const res = await chatOnce({ ...cfg, secret }, opts, state);
    if (res.ok) {
      return {
        content: res.content,
        finishReason: res.finishReason,
        ...(res.usage ? { usage: res.usage } : {}),
        attempt: i + 1,
      };
    }
    if (!res.retry || tried.has(res.retry)) {
      throw res.err;
    }
    tried.add(res.retry);

    if (res.retry === 'max_completion_tokens') {
      state.useMaxCompletionTokens = true;
      setSessionQuirk(cfg.providerId, modelId, { useMaxCompletionTokens: true });
    } else if (res.retry === 'omit_temperature') {
      state.omitTemperature = true;
      setSessionQuirk(cfg.providerId, modelId, { omitTemperature: true });
    } else if (res.retry === 'omit_response_format') {
      state.omitResponseFormat = true;
      setSessionQuirk(cfg.providerId, modelId, { omitResponseFormat: true });
    } else if (res.retry === 'omit_stream_options') {
      state.omitStreamOptions = true;
      setSessionQuirk(cfg.providerId, modelId, { omitStreamOptions: true });
    } else if (res.retry === 'disable_stream') {
      state.disableStream = true;
      setSessionQuirk(cfg.providerId, modelId, { disableStream: true });
    } else if (res.retry === 'shrink_max_tokens_8000') {
      state.maxTokens = Math.min(state.maxTokens, 8000);
    } else if (res.retry === 'shrink_max_tokens') {
      state.maxTokens = Math.min(state.maxTokens, 3500);
    } else if (res.retry === 'empty_retry') {
      state.omitResponseFormat = true;
    }
  }

  throw new LlmError('model', `${cfg.providerName} request failed after fallback attempts.`);
}

export async function fetchOpenAiModels(
  cfg: OpenAiCompatConfig,
  opts?: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    probeFetchImpl?: typeof fetch;
    isOnline?: () => boolean;
  }
): Promise<ModelInfo[]> {
  if (!cfg.modelsPath) {
    return normalizeModels(cfg.providerId, []);
  }

  const t = withFetchTimeout(MODELS_TIMEOUT_MS, opts?.signal);
  const doFetch = safeFetch(opts?.fetchImpl);
  const url = joinUrl(cfg.baseUrl, cfg.modelsPath);

  let resp: Response;
  try {
    resp = await doFetch(url, {
      method: 'GET',
      headers: buildHeaders(cfg),
      signal: t.signal,
    });
  } catch (err) {
    t.cleanup();
    if (opts?.signal?.aborted) {
      throw new LlmError('abort', 'Model list request cancelled.');
    }
    if (t.isTimedOut()) {
      throw new LlmError('timeout', `${cfg.providerName} model list timed out.`);
    }
    throw await detectCorsOrNetwork({
      providerName: cfg.providerName,
      baseUrl: cfg.baseUrl,
      err,
      secret: cfg.secret,
      probeFetchImpl: opts?.probeFetchImpl,
      isOnline: opts?.isOnline,
    });
  }

  try {
    const rawText = await resp.text();
    let parsedBody: Record<string, unknown> | null = null;
    try {
      parsedBody = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsedBody = null;
    }

    if (!resp.ok) {
      const detail = extractErrorDetail(parsedBody, rawText, cfg.secret);
      if (isBillingError(resp.status, detail)) {
        throw new LlmError(
          'credits',
          `${cfg.providerName} reported no credits or billing quota left.`,
          resp.status
        );
      }
      if (resp.status === 401 || resp.status === 403) {
        throw new LlmError('auth', `${cfg.providerName} rejected the API key.`, resp.status);
      }
      if (resp.status === 429) {
        throw new LlmError(
          'rate',
          `${cfg.providerName} rate limit reached.`,
          429,
          parseResetHeader(resp.headers)
        );
      }
      if (isServerStatus(resp.status)) {
        throw new LlmError(
          'server',
          `${cfg.providerName} is temporarily busy (HTTP ${resp.status}).`,
          resp.status,
          parseResetHeader(resp.headers)
        );
      }
      throw new LlmError(
        'model',
        `${cfg.providerName} model list failed (HTTP ${resp.status}): ${detail || 'error'}`,
        resp.status
      );
    }

    if (!parsedBody) {
      throw new LlmError('parse', `${cfg.providerName} returned invalid JSON for models.`);
    }
    return normalizeModels(cfg.providerId, parsedBody);
  } finally {
    t.cleanup();
  }
}
