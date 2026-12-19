import { LlmError, stripThinkingTags } from '../../shortkit/llm/openrouter.ts';
import { normalizeModels } from '../models.ts';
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

export interface AnthropicConfig {
  providerId: string;
  providerName: string;
  baseUrl: string;
  modelsPath: string | null;
  secret: string;
}

function buildHeaders(secret: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    'x-api-key': secret,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

function mapAnthropicStreamError(
  cfg: AnthropicConfig,
  parsed: Record<string, unknown>,
  secret: string
): LlmError {
  const errObj =
    parsed.error && typeof parsed.error === 'object'
      ? (parsed.error as Record<string, unknown>)
      : null;
  const errType = typeof errObj?.type === 'string' ? errObj.type : '';
  const detail = extractErrorDetail(parsed, '', secret);

  if (errType === 'overloaded_error' || errType === 'api_error') {
    return new LlmError('server', `${cfg.providerName} is temporarily busy (${detail || errType}).`);
  }
  if (errType === 'rate_limit_error') {
    return new LlmError('rate', `${cfg.providerName} rate limit reached. Wait a moment and retry.`, 429);
  }
  if (errType === 'authentication_error' || errType === 'permission_error') {
    return new LlmError('auth', `${cfg.providerName} rejected the API key.`);
  }
  if (isBillingError(400, detail) || /billing|quota|credit/i.test(errType)) {
    return new LlmError('credits', `${cfg.providerName} reported no credits or billing quota left.`);
  }
  return new LlmError('model', `${cfg.providerName} stream error: ${detail || errType || 'unknown error'}`);
}

function finalizeAnthropicResult(
  cfg: AnthropicConfig,
  opts: ChatOpts,
  rawText: string,
  stopReason: string | undefined,
  usage: { promptTokens: number; completionTokens: number } | undefined
) {
  if (stopReason === 'max_tokens' && !opts.allowTruncated) {
    throw new LlmError(
      'truncated',
      `${cfg.providerName} stopped before finishing the JSON (token limit reached).`
    );
  }

  const cleaned = stripThinkingTags(rawText);
  if (!cleaned && !(opts.allowTruncated && stopReason === 'max_tokens')) {
    throw new LlmError('model', `${cfg.providerName} returned empty content.`);
  }

  return {
    content: cleaned,
    finishReason: stopReason,
    ...(usage ? { usage } : {}),
  };
}

function mergeAnthropicUsage(
  prev: { promptTokens: number; completionTokens: number } | undefined,
  rawUsage: unknown
): { promptTokens: number; completionTokens: number } | undefined {
  if (!rawUsage || typeof rawUsage !== 'object') return prev;
  const u = rawUsage as Record<string, unknown>;
  const inTok =
    typeof u.input_tokens === 'number' && Number.isFinite(u.input_tokens) && u.input_tokens >= 0
      ? Math.round(u.input_tokens)
      : undefined;
  const outTok =
    typeof u.output_tokens === 'number' && Number.isFinite(u.output_tokens) && u.output_tokens >= 0
      ? Math.round(u.output_tokens)
      : undefined;
  if (inTok === undefined && outTok === undefined) return prev;
  return {
    promptTokens: inTok ?? prev?.promptTokens ?? 0,
    completionTokens: outTok ?? prev?.completionTokens ?? 0,
  };
}

async function anthropicChatOnce(
  cfg: AnthropicConfig,
  opts: ChatOpts,
  state: {
    secret: string;
    modelId: string;
    systemText: string;
    messages: { role: 'user' | 'assistant'; content: string }[];
    disableStream: boolean;
  }
): Promise<
  | {
      ok: true;
      content: string;
      finishReason?: string;
      usage?: { promptTokens: number; completionTokens: number };
    }
  | { ok: false; retryDisableStream: true; err: LlmError }
> {
  const streamEnabled = Boolean(opts.stream) && !state.disableStream;
  const totalTimeoutMs =
    opts.totalTimeoutMs ??
    opts.timeoutMs ??
    (streamEnabled ? DEFAULT_STREAM_TOTAL_TIMEOUT_MS : DEFAULT_NON_STREAM_TOTAL_TIMEOUT_MS);

  const payload: Record<string, unknown> = {
    model: state.modelId,
    max_tokens: opts.maxTokens ?? 6000,
    messages: state.messages,
  };
  if (state.systemText) {
    payload.system = state.systemText;
  }
  if (opts.temperature !== undefined) {
    payload.temperature = opts.temperature;
  }
  if (streamEnabled) {
    payload.stream = true;
  }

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
      throw new LlmError('abort', 'Generation cancelled.');
    }

    opts.onProgress?.({ phase: 'connecting', elapsedMs: 0, chars: 0 });

    const url = joinUrl(cfg.baseUrl, '/messages');
    let resp: Response;
    try {
      resp = await doFetch(url, {
        method: 'POST',
        headers: buildHeaders(state.secret),
        body: JSON.stringify(payload),
        signal: timers.signal,
      });
    } catch (err) {
      if (opts.signal?.aborted) {
        throw new LlmError('abort', 'Generation cancelled.');
      }
      const timeoutReason = timers.getTimeoutReason();
      if (timeoutReason) {
        throw createTimeoutLlmError(timers.formatTimeoutMessage(cfg.providerName), {
          gotBytes: timers.hasReceivedBytes(),
          timeoutKind: timeoutReason.kind,
        });
      }
      throw await detectCorsOrNetwork({
        providerName: cfg.providerName,
        baseUrl: cfg.baseUrl,
        err,
        secret: state.secret,
        probeFetchImpl: opts.probeFetchImpl,
        isOnline: opts.isOnline,
      });
    }

    const contentType = resp.headers.get('content-type') ?? '';
    const isSse = /text\/event-stream/i.test(contentType);

    if (!resp.ok) {
      let rawText = '';
      try {
        rawText = await resp.text();
      } catch (err) {
        if (opts.signal?.aborted) {
          throw new LlmError('abort', 'Generation cancelled.');
        }
        const timeoutReason = timers.getTimeoutReason();
        if (timeoutReason) {
          throw createTimeoutLlmError(timers.formatTimeoutMessage(cfg.providerName), {
            gotBytes: timers.hasReceivedBytes(),
            timeoutKind: timeoutReason.kind,
          });
        }
        throw err;
      }

      let parsedBody: Record<string, unknown> | null = null;
      try {
        parsedBody = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsedBody = null;
      }
      const errDetail = extractErrorDetail(parsedBody, rawText, state.secret);

      if (isBillingError(resp.status, errDetail)) {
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
          `${cfg.providerName} rate limit reached. Wait a moment and retry.`,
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
      if (
        (resp.status === 400 || resp.status === 422) &&
        streamEnabled &&
        /stream/i.test(errDetail) &&
        /unsupported|not support|invalid|not allowed|disabled|cannot stream/i.test(errDetail)
      ) {
        return {
          ok: false,
          retryDisableStream: true,
          err: new LlmError('model', errDetail, resp.status),
        };
      }
      throw new LlmError(
        'model',
        `${cfg.providerName} request failed (HTTP ${resp.status}): ${errDetail || 'unknown error'}`,
        resp.status
      );
    }

    opts.onProgress?.({ phase: 'waiting', elapsedMs: Date.now() - startMs, chars: 0 });

    if (streamEnabled && isSse && resp.body) {
      let rawText = '';
      let stopReason: string | undefined;
      let usage: { promptTokens: number; completionTokens: number } | undefined;

      try {
        for await (const ev of parseSseStream(resp.body, {
          signal: timers.signal,
          onActivity: () => timers.markActivity(),
        })) {
          if (opts.signal?.aborted) {
            throw new LlmError('abort', 'Generation cancelled.');
          }
          const dataStr = ev.data.trim();
          if (!dataStr || dataStr === '[DONE]') continue;

          let parsed: Record<string, unknown> | null = null;
          try {
            parsed = JSON.parse(dataStr) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (!parsed || typeof parsed !== 'object') continue;

          const type = ev.event || (typeof parsed.type === 'string' ? parsed.type : '');
          if (type === 'ping') {
            continue;
          }
          if (type === 'error' || parsed.type === 'error') {
            throw mapAnthropicStreamError(cfg, parsed, state.secret);
          }
          if (type === 'message_start') {
            const msg = parsed.message as Record<string, unknown> | undefined;
            usage = mergeAnthropicUsage(usage, msg?.usage);
          } else if (type === 'content_block_delta') {
            const delta = parsed.delta as Record<string, unknown> | undefined;
            // Explicitly ignore thinking_delta and signature_delta
            if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
              rawText += delta.text;
              opts.onProgress?.({
                phase: 'streaming',
                elapsedMs: Date.now() - startMs,
                chars: rawText.length,
              });
            }
          } else if (type === 'message_delta') {
            const delta = parsed.delta as Record<string, unknown> | undefined;
            if (typeof delta?.stop_reason === 'string' && delta.stop_reason) {
              stopReason = delta.stop_reason;
            }
            usage = mergeAnthropicUsage(usage, parsed.usage);
          } else if (type === 'message_stop') {
            break;
          }
        }
      } catch (err) {
        if (err instanceof LlmError) throw err;
        if (opts.signal?.aborted) {
          throw new LlmError('abort', 'Generation cancelled.');
        }
        const timeoutReason = timers.getTimeoutReason();
        if (timeoutReason) {
          throw createTimeoutLlmError(timers.formatTimeoutMessage(cfg.providerName), {
            gotBytes: timers.hasReceivedBytes(),
            timeoutKind: timeoutReason.kind,
          });
        }
        throw await detectCorsOrNetwork({
          providerName: cfg.providerName,
          baseUrl: cfg.baseUrl,
          err,
          secret: state.secret,
          probeFetchImpl: opts.probeFetchImpl,
          isOnline: opts.isOnline,
        });
      }

      const finalized = finalizeAnthropicResult(cfg, opts, rawText, stopReason, usage);
      return { ok: true, ...finalized };
    }

    // Non-stream JSON fallback (also handles proxies ignoring stream: true or missing body)
    let rawText = '';
    try {
      rawText = await resp.text();
      if (rawText) timers.markActivity();
    } catch (err) {
      if (opts.signal?.aborted) {
        throw new LlmError('abort', 'Generation cancelled.');
      }
      const timeoutReason = timers.getTimeoutReason();
      if (timeoutReason) {
        throw createTimeoutLlmError(timers.formatTimeoutMessage(cfg.providerName), {
          gotBytes: timers.hasReceivedBytes(),
          timeoutKind: timeoutReason.kind,
        });
      }
      throw await detectCorsOrNetwork({
        providerName: cfg.providerName,
        baseUrl: cfg.baseUrl,
        err,
        secret: state.secret,
        probeFetchImpl: opts.probeFetchImpl,
        isOnline: opts.isOnline,
      });
    }

    let parsedBody: Record<string, unknown> | null = null;
    try {
      parsedBody = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsedBody = null;
    }

    const stopReason =
      typeof parsedBody?.stop_reason === 'string' ? parsedBody.stop_reason : undefined;
    const blocks = Array.isArray(parsedBody?.content) ? parsedBody.content : [];
    const text = blocks
      .filter(
        (b): b is { type: string; text: string } =>
          Boolean(b) &&
          typeof b === 'object' &&
          (b as Record<string, unknown>).type === 'text' &&
          typeof (b as Record<string, unknown>).text === 'string'
      )
      .map((b) => b.text)
      .join('\n');
    const usage = mergeAnthropicUsage(undefined, parsedBody?.usage);

    const finalized = finalizeAnthropicResult(cfg, opts, text, stopReason, usage);
    return { ok: true, ...finalized };
  } finally {
    timers.cleanup();
  }
}

export async function anthropicChat(
  cfg: AnthropicConfig,
  opts: ChatOpts
): Promise<{
  content: string;
  finishReason?: string;
  usage?: { promptTokens: number; completionTokens: number };
  attempt?: number;
}> {
  const secret = cfg.secret.trim();
  const modelId = opts.model.trim();
  if (!secret) {
    throw new LlmError('auth', `Enter your ${cfg.providerName} API key first.`);
  }
  if (!modelId) {
    throw new LlmError('model', `Pick a ${cfg.providerName} model first.`);
  }

  const systemParts: string[] = [];
  const messages: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of opts.messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content);
    } else {
      messages.push({ role: m.role, content: m.content });
    }
  }
  if (messages.length === 0) {
    messages.push({ role: 'user', content: 'Hello' });
  }

  const remembered = getSessionQuirks(cfg.providerId, modelId);
  const state = {
    secret,
    modelId,
    systemText: systemParts.join('\n\n'),
    messages,
    disableStream: Boolean(remembered.disableStream),
  };

  for (let i = 0; i < 2; i++) {
    const res = await anthropicChatOnce(cfg, opts, state);
    if (res.ok) {
      return {
        content: res.content,
        finishReason: res.finishReason,
        ...(res.usage ? { usage: res.usage } : {}),
        attempt: i + 1,
      };
    }
    if (res.retryDisableStream && !state.disableStream) {
      state.disableStream = true;
      setSessionQuirk(cfg.providerId, modelId, { disableStream: true });
      continue;
    }
    throw res.err;
  }

  throw new LlmError('model', `${cfg.providerName} request failed after fallback attempts.`);
}

export async function fetchAnthropicModels(
  cfg: AnthropicConfig,
  opts?: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    probeFetchImpl?: typeof fetch;
    isOnline?: () => boolean;
  }
): Promise<ModelInfo[]> {
  const path = cfg.modelsPath ?? '/models';
  const url = `${joinUrl(cfg.baseUrl, path)}?limit=1000`;
  const t = withFetchTimeout(MODELS_TIMEOUT_MS, opts?.signal);
  const doFetch = safeFetch(opts?.fetchImpl);

  let resp: Response;
  try {
    resp = await doFetch(url, {
      method: 'GET',
      headers: buildHeaders(cfg.secret),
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
