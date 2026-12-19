import { LlmError, type LlmErrorKind, type OpenRouterModel } from './openrouter.ts';

export const RETRYABLE_KINDS: ReadonlySet<LlmErrorKind> = new Set<LlmErrorKind>([
  'rate',
  'server',
  'network',
  'timeout',
]);

export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_BACKOFF_MS: readonly number[] = [2000, 5000];
export const MAX_RETRY_DELAY_MS = 30_000;

export interface RetryInfo {
  attempt: number; // 1-based retry number (1, 2)
  maxRetries: number;
  delayMs: number;
  kind: LlmErrorKind;
  status?: number;
  retryAfterSec?: number;
}

export interface WithRetryOptions {
  maxRetries?: number;
  signal?: AbortSignal;
  backoffMs?: readonly number[];
  maxDelayMs?: number;
  shouldRetry?: (err: unknown, attemptIndex: number) => boolean;
  maxRetriesForError?: (err: unknown) => number;
  onRetry?: (info: RetryInfo) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

function createAbortError(): LlmError {
  return new LlmError('abort', 'Request cancelled.');
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isRetryableLlmError(err: unknown): err is LlmError {
  return err instanceof LlmError && RETRYABLE_KINDS.has(err.kind);
}

/**
 * Retry policy for Story Video generation:
 * - 'rate', 'server', 'network' are retryable (up to 2 retries).
 * - 'timeout' is retryable ONLY when zero streamed bytes arrived AND it was not a total-cap timeout.
 * - All other errors (auth, credits, cors, model, truncated, parse, abort) never retry.
 */
export function isRetryableForStory(
  err: unknown,
  opts?: { gotBytes?: boolean }
): err is LlmError {
  if (!(err instanceof LlmError)) return false;
  if (err.kind === 'rate' || err.kind === 'server' || err.kind === 'network') {
    return true;
  }
  if (err.kind === 'timeout') {
    const meta = err as LlmError & { gotBytes?: boolean; timeoutKind?: string };
    if (meta.timeoutKind === 'total') return false;
    const gotBytes = opts?.gotBytes ?? Boolean(meta.gotBytes);
    return !gotBytes;
  }
  return false;
}

/**
 * Computes retry delay in milliseconds with ±20% jitter, capped at maxDelayMs.
 * When retryAfterSec is present, uses retryAfterSec * 1000 as the base delay.
 */
export function computeRetryDelayMs(
  retryIndex: number,
  retryAfterSec?: number,
  opts?: {
    backoffMs?: readonly number[];
    maxDelayMs?: number;
    random?: () => number;
  }
): number {
  const backoff = opts?.backoffMs ?? DEFAULT_BACKOFF_MS;
  const maxDelay = opts?.maxDelayMs ?? MAX_RETRY_DELAY_MS;
  const rand = opts?.random ?? Math.random;

  const base =
    typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) && retryAfterSec > 0
      ? retryAfterSec * 1000
      : backoff[Math.min(retryIndex, Math.max(0, backoff.length - 1))] ?? 5000;

  // ±20% jitter mapped from [0, 1) -> [0.8, 1.2)
  const r = Math.min(1, Math.max(0, rand()));
  const jitterFactor = 0.8 + r * 0.4;
  return Math.min(maxDelay, Math.max(0, Math.round(base * jitterFactor)));
}

/**
 * Runs an async LLM task with bounded retries for transient errors only:
 * 'rate', 'server', 'network', 'timeout'. Never retries auth/credits/cors/model/truncated/parse/abort.
 */
export async function withRetry<T>(
  fn: (attemptIndex: number) => Promise<T>,
  opts?: WithRetryOptions
): Promise<T> {
  const maxRetries = opts?.maxRetries ?? DEFAULT_MAX_RETRIES;
  const signal = opts?.signal;
  const sleep = opts?.sleep ?? defaultSleep;

  let attempt = 0;
  for (;;) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    try {
      return await fn(attempt);
    } catch (err) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      const allowed = opts?.shouldRetry
        ? opts.shouldRetry(err, attempt) && err instanceof LlmError
        : isRetryableLlmError(err);
      const effectiveMax =
        err instanceof LlmError && opts?.maxRetriesForError
          ? Math.min(maxRetries, Math.max(0, opts.maxRetriesForError(err)))
          : maxRetries;
      if (!allowed || attempt >= effectiveMax) {
        throw err;
      }
      const llmErr = err as LlmError;
      const delayMs = computeRetryDelayMs(attempt, llmErr.retryAfterSec, {
        backoffMs: opts?.backoffMs,
        maxDelayMs: opts?.maxDelayMs,
        random: opts?.random,
      });
      attempt += 1;
      opts?.onRetry?.({
        attempt,
        maxRetries: effectiveMax,
        delayMs,
        kind: llmErr.kind,
        status: llmErr.status,
        retryAfterSec: llmErr.retryAfterSec,
      });
      await sleep(delayMs, signal);
    }
  }
}

/**
 * Returns up to 3 alternative model IDs after a rate/model/credits failure.
 * Prefers free models, excludes the failed model, and always falls back to
 * `openrouter/free` when no other options are cached.
 */
export function getFallbackModels(
  failedModel: string,
  cachedModels: readonly OpenRouterModel[],
  limit = 3
): string[] {
  const failed = failedModel.trim();
  const seen = new Set<string>(failed ? [failed] : []);
  const out: string[] = [];

  const freeFirst = [
    ...cachedModels.filter((m) => m.isFree),
    ...cachedModels.filter((m) => !m.isFree),
  ];

  for (const m of freeFirst) {
    if (out.length >= limit) break;
    const id = m.id?.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }

  if (out.length === 0 && !seen.has('openrouter/free')) {
    out.push('openrouter/free');
  } else if (out.length < limit && !seen.has('openrouter/free')) {
    out.unshift('openrouter/free');
    if (out.length > limit) out.length = limit;
  }

  return out;
}
