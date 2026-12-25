export type LlmErrorKind =
  | 'auth'
  | 'credits'
  | 'rate'
  | 'server'
  | 'timeout'
  | 'network'
  | 'cors'
  | 'model'
  | 'truncated'
  | 'parse'
  | 'abort'
  | 'unknown';

export interface LlmErrorOptions {
  status?: number;
  retryAfterMs?: number;
  provider?: string;
  message?: string;
  cause?: unknown;
}

export class LlmError extends Error {
  kind: LlmErrorKind;
  status?: number;
  retryAfterMs?: number;
  provider?: string;

  constructor(kind: LlmErrorKind, options: LlmErrorOptions = {}) {
    super(options.message ?? ERROR_MESSAGES[kind], options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'LlmError';
    this.kind = kind;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    this.provider = options.provider;
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
  temperature?: number;
  stream?: boolean;
  json?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  onProgress?: (p: { phase: 'connecting' | 'waiting' | 'streaming'; chars: number }) => void;
  allowTruncated?: boolean;
}

export interface ChatResult {
  text: string;
  finishReason?: string;
  usage?: { promptTokens?: number; completionTokens?: number };
  model: string;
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
  'rate',
  'server',
  'timeout',
  'network',
  'truncated',
]);

const ERROR_MESSAGES: Record<LlmErrorKind, string> = {
  auth: 'Your API key was rejected. Double-check the key and try again.',
  credits: 'This account is out of credits or quota for the request.',
  rate: 'Too many requests right now. Wait a moment and try again.',
  server: 'The AI provider had a temporary server error. Try again soon.',
  timeout: 'The request took too long and timed out.',
  network: 'Could not reach the AI provider. Check your internet connection.',
  cors: 'Your browser blocked this provider request (CORS). Check the URL or try another provider.',
  model: 'The selected model was not found or is not available for this key.',
  truncated: 'The AI response was cut off before finishing.',
  parse: 'The AI provider returned an unexpected response format.',
  abort: 'The request was canceled.',
  unknown: 'Something went wrong while calling the AI provider.',
};

export function isRetryableLlmError(err: unknown): boolean {
  return err instanceof LlmError && RETRYABLE_KINDS.has(err.kind);
}

/**
 * Strips any occurrence of a known secret string from user-facing text.
 */
export function scrubSecret(text: string, secret?: string): string {
  if (!secret || !text) return text;
  const trimmed = secret.trim();
  if (trimmed.length < 4) return text;
  return text.split(trimmed).join('[REDACTED]');
}

export function describeLlmError(err: unknown, secret?: string): string {
  if (err instanceof LlmError) {
    const base = ERROR_MESSAGES[err.kind] || ERROR_MESSAGES.unknown;
    if (err.kind === 'rate' && err.retryAfterMs && err.retryAfterMs > 0) {
      const secs = Math.max(1, Math.ceil(err.retryAfterMs / 1000));
      return scrubSecret(`Too many requests right now. Try again in about ${secs}s.`, secret);
    }
    return scrubSecret(base, secret);
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return ERROR_MESSAGES.abort;
  }
  return ERROR_MESSAGES.unknown;
}

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  const asNumber = Number(trimmed);
  if (Number.isFinite(asNumber) && asNumber >= 0) {
    return Math.round(asNumber * 1000);
  }

  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    const diff = asDate - Date.now();
    return diff > 0 ? diff : 0;
  }

  return undefined;
}

const CREDITS_PATTERN = /\b(quota|credits?|billing|insufficient[_ ]?(?:quota|balance|funds|credit)?)\b/i;
const MODEL_PATTERN = /\bmodel\b/i;

export function mapHttpErrorToLlmError(
  status: number,
  bodyText: string,
  headers?: { get(name: string): string | null } | null,
  provider?: string,
  apiKey?: string
): LlmError {
  const safeBody = scrubSecret(bodyText || '', apiKey);
  const retryAfterMs = parseRetryAfterMs(headers?.get('retry-after'));

  let kind: LlmErrorKind = 'unknown';

  if (status === 401 || status === 403) {
    kind = 'auth';
  } else if (status === 402 || CREDITS_PATTERN.test(safeBody)) {
    kind = 'credits';
  } else if (status === 429) {
    kind = 'rate';
  } else if (status === 404 && MODEL_PATTERN.test(safeBody)) {
    kind = 'model';
  } else if (status >= 500 && status <= 599) {
    kind = 'server';
  } else {
    kind = 'unknown';
  }

  return new LlmError(kind, {
    status,
    retryAfterMs: kind === 'rate' ? retryAfterMs : undefined,
    provider,
    message: ERROR_MESSAGES[kind],
  });
}

export interface FetchErrorContext {
  abortedByCaller?: boolean;
  timedOut?: boolean;
  provider?: string;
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
    return new LlmError('timeout', { provider: ctx.provider });
  }
  if (ctx.abortedByCaller) {
    return new LlmError('abort', { provider: ctx.provider });
  }
  if (err instanceof LlmError) {
    return err;
  }

  if (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  ) {
    return new LlmError('abort', { provider: ctx.provider });
  }

  if (err instanceof TypeError) {
    const msg = err.message || '';
    if (CORS_MESSAGE_PATTERN.test(msg)) {
      return new LlmError('cors', { provider: ctx.provider });
    }

    const inBrowser = typeof window !== 'undefined' && typeof navigator !== 'undefined';
    const isOnline = ctx.isOnline ?? (inBrowser ? navigator.onLine : undefined);
    const appOrigin = ctx.appOrigin ?? (inBrowser ? window.location.origin : undefined);

    if (
      isOnline === true &&
      appOrigin &&
      ctx.targetOrigin &&
      appOrigin !== ctx.targetOrigin &&
      BROWSER_FETCH_FAIL_PATTERN.test(msg)
    ) {
      return new LlmError('cors', { provider: ctx.provider });
    }

    return new LlmError('network', { provider: ctx.provider });
  }

  return new LlmError('unknown', { provider: ctx.provider });
}

export function isResponseFormatError(status: number, bodyText: string): boolean {
  if (status !== 400) return false;
  return /response_format|json_object|structured output/i.test(bodyText || '');
}
