import { LlmError, parseRetryAfter } from '../../shortkit/llm/openrouter.ts';
import { extractOrigin } from '../urlTools.ts';

export interface QuirkFlags {
  useMaxCompletionTokens?: boolean;
  omitTemperature?: boolean;
  omitResponseFormat?: boolean;
  omitStreamOptions?: boolean;
  disableStream?: boolean;
}

export const DEFAULT_STREAM_FIRST_BYTE_TIMEOUT_MS = 150_000;
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 60_000;
export const DEFAULT_STREAM_TOTAL_TIMEOUT_MS = 360_000;
export const DEFAULT_NON_STREAM_TOTAL_TIMEOUT_MS = 120_000;

export type TimeoutReasonKind = 'first_byte' | 'idle' | 'total';

export interface TimeoutErrorMeta {
  gotBytes?: boolean;
  timeoutKind?: TimeoutReasonKind;
}

export function createTimeoutLlmError(
  message: string,
  meta: TimeoutErrorMeta
): LlmError & TimeoutErrorMeta {
  const err = new LlmError('timeout', message) as LlmError & TimeoutErrorMeta;
  err.gotBytes = meta.gotBytes;
  err.timeoutKind = meta.timeoutKind;
  return err;
}

const sessionQuirks = new Map<string, QuirkFlags>();

export function getSessionQuirks(providerId: string, model: string): QuirkFlags {
  return sessionQuirks.get(`${providerId}:${model}`) ?? {};
}

export function setSessionQuirk(providerId: string, model: string, patch: QuirkFlags): void {
  const key = `${providerId}:${model}`;
  const prev = sessionQuirks.get(key) ?? {};
  sessionQuirks.set(key, { ...prev, ...patch });
}

export function clearSessionQuirks(): void {
  sessionQuirks.clear();
}

export function safeFetch(fetchImpl?: typeof fetch): typeof fetch {
  return fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
}

export function redactAllSecrets(text: string, secret?: string): string {
  let out = text
    .replace(/sk-or-v1-[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/sk-ant-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bAIza[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bgsk_[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bxai-[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bpplx-[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bhf_[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bcsk-[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bfw_[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bnvapi-[A-Za-z0-9_-]{12,}\b/g, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [redacted]');
  const k = secret?.trim();
  if (k && k.length >= 6) {
    out = out.split(k).join('[redacted]');
  }
  return out;
}

function parseDurationToSec(raw: string): number | undefined {
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;

  // Formats like "1m30s", "2.5s", "500ms", "45"
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    return Math.min(120, Math.max(1, Math.ceil(n)));
  }

  let totalSec = 0;
  let matched = false;
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    matched = true;
    const val = Number(m[1]);
    if (!Number.isFinite(val)) continue;
    const unit = m[2];
    if (unit === 'ms') totalSec += val / 1000;
    else if (unit === 's') totalSec += val;
    else if (unit === 'm') totalSec += val * 60;
    else if (unit === 'h') totalSec += val * 3600;
  }
  if (!matched || totalSec <= 0) return undefined;
  return Math.min(120, Math.max(1, Math.ceil(totalSec)));
}

export function parseResetHeader(
  headers: Headers | { get(name: string): string | null } | null | undefined,
  nowMs = Date.now()
): number | undefined {
  if (!headers || typeof headers.get !== 'function') return undefined;

  const ra = headers.get('retry-after');
  if (ra) {
    const parsed = parseRetryAfter(ra, nowMs);
    if (parsed !== undefined) return parsed;
  }

  const raMs = headers.get('retry-after-ms');
  if (raMs && /^\d+(?:\.\d+)?$/.test(raMs.trim())) {
    const ms = Number(raMs.trim());
    if (Number.isFinite(ms) && ms > 0) {
      return Math.min(120, Math.max(1, Math.ceil(ms / 1000)));
    }
  }

  const resetReq = headers.get('x-ratelimit-reset-requests');
  if (resetReq) {
    const parsed = parseDurationToSec(resetReq);
    if (parsed !== undefined) return parsed;
  }

  const resetTok = headers.get('x-ratelimit-reset-tokens');
  if (resetTok) {
    const parsed = parseDurationToSec(resetTok);
    if (parsed !== undefined) return parsed;
  }

  const genericReset = headers.get('x-ratelimit-reset');
  if (genericReset) {
    const trimmed = genericReset.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n) && n > 0) {
        // Epoch timestamp (> 1e9) vs delta seconds
        const delta = n > 1e9 ? n - nowMs / 1000 : n;
        if (delta > 0) {
          return Math.min(120, Math.max(1, Math.ceil(delta)));
        }
      }
    } else {
      const parsed = parseDurationToSec(trimmed) ?? parseRetryAfter(trimmed, nowMs);
      if (parsed !== undefined) return parsed;
    }
  }

  return undefined;
}

export function extractErrorDetail(
  parsedBody: Record<string, unknown> | null,
  rawText: string,
  secret?: string
): string {
  let msg = '';
  if (parsedBody) {
    const err = parsedBody.error;
    if (err && typeof err === 'object') {
      const e = err as Record<string, unknown>;
      msg = String(e.message ?? e.code ?? e.type ?? '');
    } else if (typeof err === 'string') {
      msg = err;
    } else if (typeof parsedBody.message === 'string') {
      msg = parsedBody.message;
    }
  }
  const source = msg.trim() || rawText.slice(0, 220).trim();
  return redactAllSecrets(source, secret);
}

export function isBillingError(status: number, detail: string): boolean {
  if (status === 402) return true;
  return /insufficient_quota|credit balance|billing|quota exceeded.*plan|exceeded your current quota/i.test(
    detail
  );
}

export function isServerStatus(status: number): boolean {
  return (
    status === 408 ||
    status === 425 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    status === 529
  );
}

export function withFetchTimeout(
  timeoutMs: number,
  callerSignal?: AbortSignal
): {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}

export interface StreamTimeoutController {
  signal: AbortSignal;
  markActivity: () => void;
  hasReceivedBytes: () => boolean;
  getTimeoutReason: () => { kind: TimeoutReasonKind; limitMs: number } | null;
  formatTimeoutMessage: (providerName: string) => string;
  cleanup: () => void;
}

/**
 * Dual-timer abort controller for streaming (and generous non-stream) LLM calls:
 * - First-byte silence timer (default 150 s) before any byte/comment/ping arrives
 * - Idle silence timer (default 60 s) reset on every chunk/comment/ping after first byte
 * - Hard total wall-clock cap (default 360 s streaming, 120 s non-stream)
 * Caller abort always wins over timeout classification.
 */
export function withStreamTimeouts(opts: {
  firstByteTimeoutMs?: number;
  idleTimeoutMs?: number;
  totalTimeoutMs: number;
  callerSignal?: AbortSignal;
}): StreamTimeoutController {
  const controller = new AbortController();
  const totalMs = Math.max(1, opts.totalTimeoutMs);
  const firstByteMs = Math.max(1, opts.firstByteTimeoutMs ?? DEFAULT_STREAM_FIRST_BYTE_TIMEOUT_MS);
  const idleMs = Math.max(1, opts.idleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS);

  let disposed = false;
  let receivedBytes = false;
  let timeoutReason: { kind: TimeoutReasonKind; limitMs: number } | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let totalTimer: ReturnType<typeof setTimeout> | null = null;

  const clearAll = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (totalTimer !== null) {
      clearTimeout(totalTimer);
      totalTimer = null;
    }
  };

  const triggerTimeout = (kind: TimeoutReasonKind, limitMs: number) => {
    if (disposed || opts.callerSignal?.aborted || controller.signal.aborted) return;
    timeoutReason = { kind, limitMs };
    clearAll();
    controller.abort();
  };

  const armIdle = (ms: number, kind: TimeoutReasonKind) => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (disposed || controller.signal.aborted) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      triggerTimeout(kind, ms);
    }, Math.min(ms, totalMs));
  };

  const onCallerAbort = () => {
    clearAll();
    controller.abort();
  };

  if (opts.callerSignal) {
    if (opts.callerSignal.aborted) {
      controller.abort();
    } else {
      opts.callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  if (!controller.signal.aborted) {
    totalTimer = setTimeout(() => {
      totalTimer = null;
      triggerTimeout('total', totalMs);
    }, totalMs);
    armIdle(firstByteMs, 'first_byte');
  }

  return {
    signal: controller.signal,
    markActivity: () => {
      if (disposed || controller.signal.aborted) return;
      receivedBytes = true;
      armIdle(idleMs, 'idle');
    },
    hasReceivedBytes: () => receivedBytes,
    getTimeoutReason: () => (opts.callerSignal?.aborted ? null : timeoutReason),
    formatTimeoutMessage: (providerName: string) => {
      if (!timeoutReason) {
        return `${providerName} request timed out.`;
      }
      if (timeoutReason.kind === 'total') {
        const mins = Math.max(1, Math.round(timeoutReason.limitMs / 60_000));
        return `${providerName} took longer than ${mins} min`;
      }
      const secs = Math.max(1, Math.round(timeoutReason.limitMs / 1000));
      return `${providerName} stopped responding for ${secs} s`;
    },
    cleanup: () => {
      if (disposed) return;
      disposed = true;
      clearAll();
      if (opts.callerSignal) {
        opts.callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}

export async function detectCorsOrNetwork(opts: {
  providerName: string;
  baseUrl: string;
  err: unknown;
  secret?: string;
  probeFetchImpl?: typeof fetch;
  isOnline?: () => boolean;
}): Promise<LlmError> {
  const isTypeError =
    opts.err instanceof TypeError ||
    (opts.err instanceof Error &&
      /failed to fetch|networkerror|load failed|cors/i.test(opts.err.message));

  const online = opts.isOnline
    ? opts.isOnline()
    : typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
      ? navigator.onLine
      : true;

  if (isTypeError && online) {
    const origin = extractOrigin(opts.baseUrl);
    if (origin) {
      const probeFetch = safeFetch(opts.probeFetchImpl);
      const t = withFetchTimeout(4000);
      try {
        await probeFetch(origin, {
          method: 'GET',
          mode: 'no-cors',
          signal: t.signal,
        });
        return new LlmError(
          'cors',
          `${opts.providerName} doesn't allow direct use from a browser. Use OpenRouter, Gemini or Groq instead, or ask for Server mode.`
        );
      } catch {
        // Probe also failed -> likely real network/DNS/offline issue
      } finally {
        t.cleanup();
      }
    }
  }

  const rawMsg = opts.err instanceof Error ? opts.err.message : String(opts.err);
  return new LlmError(
    'network',
    online
      ? `Could not reach ${opts.providerName}: ${redactAllSecrets(rawMsg, opts.secret)}`
      : 'You appear to be offline. Check your internet connection.'
  );
}
