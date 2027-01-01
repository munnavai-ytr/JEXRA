import { clipMessage, MAX_SCRUBBED_MESSAGE_LEN, parseProviderError, scrub } from './errorParse';

export type LlmErrorKind =
  | 'auth'
  | 'credits'
  | 'quota_day'
  | 'rate'
  | 'overloaded'
  | 'server'
  | 'timeout'
  | 'network'
  | 'cors'
  | 'model'
  | 'context'
  | 'blocked'
  | 'empty'
  | 'truncated'
  | 'unsupported_param'
  | 'parse'
  | 'abort'
  | 'unknown';

export type TimeoutPhase = 'ttfb' | 'idle' | 'total';

export interface LlmErrorOptions {
  status?: number;
  retryAfterMs?: number;
  provider?: string;
  model?: string;
  providerMessage?: string;
  providerCode?: string;
  attempt?: number;
  finishReason?: string;
  param?: string;
  offline?: boolean;
  timeoutPhase?: TimeoutPhase;
  message?: string;
  cause?: unknown;
}

export class LlmError extends Error {
  kind: LlmErrorKind;
  status?: number;
  retryAfterMs?: number;
  provider?: string;
  model?: string;
  providerMessage?: string;
  providerCode?: string;
  attempt?: number;
  finishReason?: string;
  param?: string;
  offline?: boolean;
  timeoutPhase?: TimeoutPhase;

  constructor(kind: LlmErrorKind, options: LlmErrorOptions = {}) {
    super(
      options.message ?? ERROR_MESSAGES[kind],
      options.cause !== undefined ? { cause: options.cause } : undefined
    );
    this.name = 'LlmError';
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    this.provider = options.provider;
    this.model = options.model;
    this.providerMessage = options.providerMessage
      ? clipMessage(scrub(options.providerMessage), MAX_SCRUBBED_MESSAGE_LEN)
      : undefined;
    this.providerCode = options.providerCode;
    this.attempt = options.attempt;
    this.finishReason = options.finishReason;
    this.param = options.param;
    this.offline = options.offline;
    this.timeoutPhase = options.timeoutPhase;
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type LlmActivityEvent =
  | {
      kind: 'connecting';
      purpose?: ChatRequest['purpose'];
      model: string;
      attempt: number;
    }
  | {
      kind: 'waiting';
      purpose?: ChatRequest['purpose'];
      model: string;
      attempt: number;
    }
  | { kind: 'reasoning'; delta: string }
  | { kind: 'writing'; chars: number; text?: string }
  | { kind: 'retry'; reason: LlmErrorKind; waitMs: number; attempt: number }
  | { kind: 'done'; ok: boolean; hadReasoning: boolean };

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature?: number;
  stream?: boolean;
  json?: boolean;
  signal?: AbortSignal;
  /** Legacy single timeout override; applies as ttfb/total bound when set. */
  timeoutMs?: number;
  ttfbTimeoutMs?: number;
  idleTimeoutMs?: number;
  totalTimeoutMs?: number;
  purpose?: 'plan' | 'revise' | 'scene' | 'test';
  attempt?: number;
  onProgress?: (p: { phase: 'connecting' | 'waiting' | 'streaming'; chars: number }) => void;
  onActivity?: (event: LlmActivityEvent) => void;
  wantReasoning?: boolean;
  allowTruncated?: boolean;
}

export interface ChatResult {
  text: string;
  finishReason?: string;
  usage?: { promptTokens?: number; completionTokens?: number };
  model: string;
  maxTokensSent?: number;
  reasoningEffortSent?: string;
  ttfbMs?: number;
  latencyMs?: number;
}

export interface ModelInfo {
  id: string;
  name?: string;
  contextLength?: number;
  promptPrice?: number;
  completionPrice?: number;
  free?: boolean;
  vision?: boolean;
}

export interface ChatClient {
  chat(req: ChatRequest): Promise<ChatResult>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
}

const RETRYABLE_KINDS = new Set<LlmErrorKind>([
  'overloaded',
  'server',
  'timeout',
  'network',
  'empty',
  'rate',
]);

const ERROR_MESSAGES: Record<LlmErrorKind, string> = {
  auth: 'Your API key was rejected. Double-check the key in Settings → API Keys.',
  credits: 'Your provider reported insufficient credits or billing balance for this request.',
  quota_day: "Today's quota for this model is used up. Your key is fine — try again later or switch models.",
  rate: 'Rate limit reached for this model. Wait a moment and try again.',
  overloaded: 'The AI service is temporarily overloaded. Try again in a moment.',
  server: 'The AI provider returned a temporary server error. Try again soon.',
  timeout: 'The request took too long and timed out.',
  network: 'Could not reach the AI provider. Check your internet connection.',
  cors: 'Your browser blocked this provider request (CORS). Check the URL or try another provider.',
  model: 'This model is not available for your key or region. Try a different model.',
  context: 'This request is too large for the selected model.',
  blocked: 'The model declined to answer this prompt because of its safety filter.',
  empty: 'The model returned an empty reply. Try again or pick another model.',
  truncated: 'The model ran out of output space before finishing its JSON reply.',
  unsupported_param: 'The model rejected an optional request setting.',
  parse: 'The AI provider returned an unexpected response format.',
  abort: 'The request was canceled.',
  unknown: 'The AI provider returned an unexpected error.',
};

export function isRetryableLlmError(err: unknown): boolean {
  if (!(err instanceof LlmError)) return false;
  if (err.kind === 'network' && err.offline) return false;
  return RETRYABLE_KINDS.has(err.kind);
}

/**
 * Strips known secrets, auth headers, query keys, and long secret-like tokens from text.
 */
export function scrubSecret(text: string, secret?: string): string {
  return scrub(text, secret);
}

function buildHumanMessage(err: LlmError, secret?: string): string {
  if (err.kind === 'network' && err.offline) {
    return "You're offline. Reconnect to the internet and try again.";
  }
  if (err.kind === 'timeout') {
    if (err.timeoutPhase === 'ttfb') {
      return 'No response from the model for 2 minutes. Try again or switch models.';
    }
    if (err.timeoutPhase === 'idle') {
      return 'The model stopped sending data mid-reply. Try again.';
    }
    return 'The request took too long. Try again or switch to a faster model.';
  }
  if (err.kind === 'rate') {
    if (err.retryAfterMs && err.retryAfterMs > 0) {
      const secs = Math.max(1, Math.ceil(err.retryAfterMs / 1000));
      return scrubSecret(
        `Your key is fine — this model hit a short rate limit. Try again in about ${secs}s.`,
        secret
      );
    }
    return scrubSecret(
      'Your key is fine — this model hit a short rate limit. Wait a moment and try again.',
      secret
    );
  }
  if (err.kind === 'overloaded') {
    return scrubSecret(
      'Your key is fine — the AI model is temporarily overloaded. Try again shortly or pick another model.',
      secret
    );
  }
  if (err.kind === 'truncated') {
    return scrubSecret(
      'The model ran out of output space before finishing (often caused by hidden reasoning tokens). Try again or pick a lighter model.',
      secret
    );
  }
  if (err.kind === 'empty') {
    return scrubSecret(
      'The model returned an empty reply (your key worked). Try again or switch models.',
      secret
    );
  }
  if (err.kind === 'model' && err.providerMessage) {
    const clean = err.providerMessage;
    return scrubSecret(`This model is unavailable: ${clean}`, secret);
  }
  return scrubSecret(err.message || ERROR_MESSAGES[err.kind] || ERROR_MESSAGES.unknown, secret);
}

export function describeLlmError(err: unknown, secret?: string): string {
  if (err instanceof LlmError) {
    return buildHumanMessage(err, secret);
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return ERROR_MESSAGES.abort;
  }
  return ERROR_MESSAGES.unknown;
}

export function formatLlmErrorDetails(err: unknown, secret?: string): string | undefined {
  if (!(err instanceof LlmError)) return undefined;
  const parts: string[] = [];
  if (err.status !== undefined) parts.push(`HTTP ${err.status}`);
  if (err.providerCode) parts.push(`code: ${scrub(err.providerCode, secret)}`);
  if (err.kind) parts.push(`kind: ${err.kind}`);
  if (err.model) parts.push(`model: ${scrub(err.model, secret)}`);
  if (err.attempt !== undefined) parts.push(`attempt: ${err.attempt}`);
  if (err.finishReason) parts.push(`finish: ${err.finishReason}`);
  if (err.providerMessage) parts.push(clipMessage(scrub(err.providerMessage, secret), MAX_SCRUBBED_MESSAGE_LEN));
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

export function parseRetryAfterMs(headerValue: string | null | undefined, nowMs?: number): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  const asNumber = Number(trimmed);
  if (Number.isFinite(asNumber) && asNumber >= 0) {
    return Math.round(asNumber * 1000);
  }

  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    const diff = asDate - (nowMs ?? Date.now());
    return diff > 0 ? Math.round(diff) : 0;
  }

  return undefined;
}

const EXPLICIT_HARD_CREDITS_PATTERN =
  /\b(insufficient[_ ]?(?:balance|funds|credit|credits)|out of credits|credit balance|payment required|billing[_ ]?hard[_ ]?limit|top up your (?:account|balance))\b/i;
const OPENAI_CHECK_BILLING_PATTERN = /\bcheck (?:your )?billing\b/i;
const MODEL_NOT_FOUND_PATTERN = /\bmodel\b/i;
const MODEL_ACCESS_PATTERN =
  /\b(region|country|location|geography|not available in your|unsupported country|model|access to .*model|does not have access|not allowed|tier|license)\b/i;
const CONTEXT_LIMIT_PATTERN =
  /\b(context[_ ]?length|maximum context|too many tokens|token limit|input tokens?.*exceed|prompt is too long|exceeds the maximum|context window)\b/i;
const SAFETY_BLOCK_PATTERN =
  /\b(safety|content[_ ]?filter|content policy|blocked|prohibited|moderation|recitation)\b/i;
const UNSUPPORTED_PARAM_PATTERN =
  /\b(reasoning[_ ]?effort|response[_ ]?format|json[_ ]?object|structured output|max[_ ]?completion[_ ]?tokens|max[_ ]?tokens|temperature|unsupported[_ ]?param(?:eter)?|unknown field|extra inputs are not permitted|unrecognized request argument|invalid json schema)\b/i;
const OVERLOADED_PATTERN = /\b(overloaded|high demand|capacity|temporarily unavailable|try again later)\b/i;

export function detectUnsupportedParamName(bodyText: string, parsedParam?: string): string | undefined {
  const combined = `${parsedParam ?? ''} ${bodyText || ''}`.toLowerCase();
  if (combined.includes('reasoning_effort') || combined.includes('reasoning effort')) {
    return 'reasoning_effort';
  }
  if (combined.includes('response_format') || combined.includes('json_object') || combined.includes('structured output')) {
    return 'response_format';
  }
  if (
    combined.includes('max_tokens') &&
    (combined.includes('max_completion_tokens') || combined.includes('unsupported') || combined.includes('not supported'))
  ) {
    return 'max_tokens';
  }
  if (
    combined.includes('temperature') &&
    (parsedParam === 'temperature' ||
      /unsupported|not supported|not allowed|unknown|invalid|default|may not be set|cannot be set|thinking/i.test(
        combined
      ))
  ) {
    return 'temperature';
  }
  return parsedParam;
}

export function isResponseFormatError(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /response_format|json_object|structured output/i.test(bodyText || '');
}

export function isReasoningEffortError(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /reasoning_effort|reasoning effort|thinking_config/i.test(bodyText || '');
}

export function isIncludeThoughtsError(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /thinkingConfig|thinking_config|includeThoughts|include_thoughts|\bthought\b/i.test(
    bodyText || ''
  );
}

export function isMaxTokensParamError(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 422) return false;
  const t = bodyText || '';
  return /max_tokens/i.test(t) && /max_completion_tokens|use ['"`]?max_completion_tokens|not supported|unsupported/i.test(t);
}

export function isTemperatureParamError(
  status: number,
  bodyText: string,
  parsedParam?: string
): boolean {
  if (status !== 400 && status !== 422) return false;
  if (parsedParam === 'temperature') return true;
  const t = bodyText || '';
  if (!/\btemperature\b/i.test(t)) return false;
  return /unsupported|not\s+supported|not\s+allowed|unknown\s+field|invalid\s+value|does\s+not\s+support|only\s+(?:the\s+)?default|default\s*\(?1\)?|may\s+not\s+be\s+set|cannot\s+be\s+set|thinking/i.test(
    t
  );
}

export function isBlockedFinishReason(finishReason: string | undefined): boolean {
  if (!finishReason) return false;
  const lower = finishReason.toLowerCase();
  return (
    lower === 'content_filter' ||
    lower === 'safety' ||
    lower === 'blocked' ||
    lower === 'recitation' ||
    lower === 'prohibited_content' ||
    lower === 'blocklist' ||
    lower === 'spii' ||
    lower === 'refusal'
  );
}

export function isTruncatedFinishReason(finishReason: string | undefined): boolean {
  if (!finishReason) return false;
  const lower = finishReason.toLowerCase();
  return lower === 'length' || lower === 'max_tokens';
}

export function mapHttpErrorToLlmError(
  status: number,
  bodyText: string,
  headers?: { get(name: string): string | null } | null,
  provider?: string,
  apiKey?: string,
  opts?: { model?: string; now?: number }
): LlmError {
  const parsed = parseProviderError({
    status,
    bodyText,
    headers,
    provider,
    apiKey,
    now: opts?.now,
  });
  const textToInspect = `${parsed.code ?? ''} ${parsed.message} ${scrub(bodyText || '', apiKey).slice(0, 1000)}`;
  const codeLower = (parsed.code ?? '').toLowerCase();
  const isGemini = (provider ?? '').toLowerCase().includes('gemini');

  let kind: LlmErrorKind = 'unknown';
  let param = parsed.param;

  // 1. Auth
  if (status === 401) {
    kind = 'auth';
  }
  // 2. Forbidden: distinguish billing vs region/model restriction vs key auth
  else if (status === 403) {
    if (EXPLICIT_HARD_CREDITS_PATTERN.test(textToInspect)) {
      kind = 'credits';
    } else if (MODEL_ACCESS_PATTERN.test(textToInspect)) {
      kind = 'model';
    } else {
      kind = 'auth';
    }
  }
  // 3. Payment required
  else if (status === 402) {
    kind = 'credits';
  }
  // 4. Rate limit / daily quota / explicit billing limit
  else if (status === 429) {
    if (parsed.quotaScope === 'day') {
      kind = 'quota_day';
    } else if (
      EXPLICIT_HARD_CREDITS_PATTERN.test(textToInspect) &&
      parsed.quotaScope !== 'minute' &&
      parsed.retryAfterMs === undefined
    ) {
      kind = 'credits';
    } else if (
      !isGemini &&
      parsed.quotaScope !== 'minute' &&
      parsed.retryAfterMs === undefined &&
      (codeLower === 'insufficient_quota' || OPENAI_CHECK_BILLING_PATTERN.test(textToInspect))
    ) {
      kind = 'credits';
    } else {
      kind = 'rate';
    }
  }
  // 5. Not found
  else if (status === 404) {
    kind = MODEL_NOT_FOUND_PATTERN.test(textToInspect) ? 'model' : 'unknown';
  }
  // 6. Client 400 / 422
  else if (status === 400 || status === 422) {
    if (EXPLICIT_HARD_CREDITS_PATTERN.test(textToInspect)) {
      kind = 'credits';
    } else if (UNSUPPORTED_PARAM_PATTERN.test(textToInspect)) {
      kind = 'unsupported_param';
      param = detectUnsupportedParamName(textToInspect, parsed.param);
    } else if (CONTEXT_LIMIT_PATTERN.test(textToInspect)) {
      kind = 'context';
    } else if (SAFETY_BLOCK_PATTERN.test(textToInspect)) {
      kind = 'blocked';
    } else if (
      /\b(model.*not found|model.*not supported|invalid model|unknown model|deprecated model|no endpoints found)\b/i.test(
        textToInspect
      )
    ) {
      kind = 'model';
    } else {
      kind = 'unknown';
    }
  }
  // 7. Overloaded (503, 529)
  else if (status === 503 || status === 529) {
    kind = 'overloaded';
  }
  // 8. Other server errors (500, 502, 504, 5xx)
  else if (status >= 500 && status <= 599) {
    kind = OVERLOADED_PATTERN.test(textToInspect) ? 'overloaded' : 'server';
  }
  // 9. Anything else (including HTTP 200 inline error payloads)
  else if (status === 200) {
    if (SAFETY_BLOCK_PATTERN.test(textToInspect)) kind = 'blocked';
    else if (CONTEXT_LIMIT_PATTERN.test(textToInspect)) kind = 'context';
    else if (OVERLOADED_PATTERN.test(textToInspect)) kind = 'overloaded';
    else if (parsed.quotaScope === 'day') kind = 'quota_day';
    else if (parsed.retryAfterMs !== undefined) kind = 'rate';
    else kind = 'unknown';
  } else {
    kind = 'unknown';
  }

  const err = new LlmError(kind, {
    status,
    retryAfterMs: kind === 'rate' || kind === 'overloaded' ? parsed.retryAfterMs : undefined,
    provider,
    model: opts?.model,
    providerMessage: parsed.message || undefined,
    providerCode: parsed.code || undefined,
    param,
    message: ERROR_MESSAGES[kind],
  });
  err.message = buildHumanMessage(err, apiKey);
  return err;
}

export interface FetchErrorContext {
  abortedByCaller?: boolean;
  timedOut?: boolean;
  timeoutPhase?: TimeoutPhase;
  provider?: string;
  model?: string;
  targetOrigin?: string;
  appOrigin?: string;
  isOnline?: boolean;
}

const CORS_MESSAGE_PATTERN = /cors|cross-origin|access-control/i;
const BROWSER_FETCH_FAIL_PATTERN = /failed to fetch|load failed|networkerror when attempting to fetch/i;

export function mapFetchErrorToLlmError(
  err: unknown,
  ctx: FetchErrorContext = {}
): LlmError {
  if (ctx.timedOut) {
    const out = new LlmError('timeout', {
      provider: ctx.provider,
      model: ctx.model,
      timeoutPhase: ctx.timeoutPhase ?? 'total',
    });
    out.message = buildHumanMessage(out);
    return out;
  }
  if (ctx.abortedByCaller) {
    return new LlmError('abort', { provider: ctx.provider, model: ctx.model });
  }
  if (err instanceof LlmError) {
    return err;
  }

  if (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  ) {
    return new LlmError('abort', { provider: ctx.provider, model: ctx.model });
  }

  if (err instanceof TypeError) {
    const msg = err.message || '';
    if (CORS_MESSAGE_PATTERN.test(msg)) {
      return new LlmError('cors', { provider: ctx.provider, model: ctx.model });
    }

    const inBrowser = typeof window !== 'undefined' && typeof navigator !== 'undefined';
    const isOnline = ctx.isOnline ?? (inBrowser ? navigator.onLine : undefined);
    const appOrigin = ctx.appOrigin ?? (inBrowser ? window.location.origin : undefined);

    if (isOnline === false) {
      const offlineErr = new LlmError('network', {
        provider: ctx.provider,
        model: ctx.model,
        offline: true,
      });
      offlineErr.message = buildHumanMessage(offlineErr);
      return offlineErr;
    }

    if (
      isOnline === true &&
      appOrigin &&
      ctx.targetOrigin &&
      appOrigin !== ctx.targetOrigin &&
      BROWSER_FETCH_FAIL_PATTERN.test(msg)
    ) {
      return new LlmError('cors', { provider: ctx.provider, model: ctx.model });
    }

    return new LlmError('network', { provider: ctx.provider, model: ctx.model });
  }

  return new LlmError('unknown', { provider: ctx.provider, model: ctx.model });
}
