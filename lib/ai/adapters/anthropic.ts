import { LlmError, stripThinkingTags } from '../../shortkit/llm/openrouter.ts';
import { normalizeModels } from '../models.ts';
import type { ChatOpts, ModelInfo } from '../types.ts';
import { joinUrl } from '../urlTools.ts';
import {
  detectCorsOrNetwork,
  extractErrorDetail,
  isBillingError,
  isServerStatus,
  parseResetHeader,
  safeFetch,
  withFetchTimeout,
} from './shared.ts';

const DEFAULT_TIMEOUT_MS = 90_000;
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

  const payload: Record<string, unknown> = {
    model: modelId,
    max_tokens: opts.maxTokens ?? 6000,
    messages,
  };
  if (systemParts.length > 0) {
    payload.system = systemParts.join('\n\n');
  }
  if (opts.temperature !== undefined) {
    payload.temperature = opts.temperature;
  }

  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const t = withFetchTimeout(timeoutMs, opts.signal);
  const doFetch = safeFetch(opts.fetchImpl);

  try {
    if (opts.signal?.aborted) {
      throw new LlmError('abort', 'Generation cancelled.');
    }

    const url = joinUrl(cfg.baseUrl, '/messages');
    let resp: Response;
    try {
      resp = await doFetch(url, {
        method: 'POST',
        headers: buildHeaders(secret),
        body: JSON.stringify(payload),
        signal: t.signal,
      });
    } catch (err) {
      if (opts.signal?.aborted) {
        throw new LlmError('abort', 'Generation cancelled.');
      }
      if (t.isTimedOut()) {
        throw new LlmError(
          'timeout',
          `${cfg.providerName} request timed out (${Math.round(timeoutMs / 1000)}s).`
        );
      }
      throw await detectCorsOrNetwork({
        providerName: cfg.providerName,
        baseUrl: cfg.baseUrl,
        err,
        secret,
        probeFetchImpl: opts.probeFetchImpl,
        isOnline: opts.isOnline,
      });
    }

    const rawText = await resp.text();
    let parsedBody: Record<string, unknown> | null = null;
    try {
      parsedBody = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsedBody = null;
    }

    const errDetail = extractErrorDetail(parsedBody, rawText, secret);

    if (!resp.ok) {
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
      throw new LlmError(
        'model',
        `${cfg.providerName} request failed (HTTP ${resp.status}): ${errDetail || 'unknown error'}`,
        resp.status
      );
    }

    const stopReason =
      typeof parsedBody?.stop_reason === 'string' ? parsedBody.stop_reason : undefined;
    if (stopReason === 'max_tokens' && !opts.allowTruncated) {
      throw new LlmError(
        'truncated',
        `${cfg.providerName} stopped before finishing the JSON (token limit reached).`
      );
    }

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

    const cleaned = stripThinkingTags(text);
    if (!cleaned && !(opts.allowTruncated && stopReason === 'max_tokens')) {
      throw new LlmError('model', `${cfg.providerName} returned empty content.`);
    }

    let usage: { promptTokens: number; completionTokens: number } | undefined;
    const rawUsage = parsedBody?.usage;
    if (rawUsage && typeof rawUsage === 'object') {
      const u = rawUsage as Record<string, unknown>;
      const inTok = typeof u.input_tokens === 'number' && Number.isFinite(u.input_tokens) && u.input_tokens >= 0
        ? Math.round(u.input_tokens)
        : undefined;
      const outTok = typeof u.output_tokens === 'number' && Number.isFinite(u.output_tokens) && u.output_tokens >= 0
        ? Math.round(u.output_tokens)
        : undefined;
      if (inTok !== undefined || outTok !== undefined) {
        usage = { promptTokens: inTok ?? 0, completionTokens: outTok ?? 0 };
      }
    }

    return {
      content: cleaned,
      finishReason: stopReason,
      ...(usage ? { usage } : {}),
      attempt: 1,
    };
  } finally {
    t.cleanup();
  }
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
