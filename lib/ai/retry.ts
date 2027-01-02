import { isRetryableLlmError, LlmError, type LlmErrorKind } from './types';

export const DEFAULT_OVERLOADED_DELAYS_MS: readonly number[] = [1200, 3000, 7000];
export const DEFAULT_RATE_DELAYS_MS: readonly number[] = [2000, 5000];
export const MAX_RETRY_AFTER_MS = 25_000;
export const MAX_TOTAL_RETRY_MS = 90_000;
export const MAX_EMPTY_RETRIES = 1;

export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new LlmError('abort'));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new LlmError('abort'));
    };

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export interface RetryWaitInfo {
  kind: LlmErrorKind;
  waitMs: number;
  attempt: number;
  maxAttempts: number;
  totalWaitedMs: number;
}

export interface RetryOptions {
  /** Max retries after the initial attempt (defaults to 2 => 3 total attempts). */
  retries?: number;
  sleep?: SleepFn;
  signal?: AbortSignal;
  now?: () => number;
  random?: () => number;
  delaysMs?: readonly number[];
  maxRetryAfterMs?: number;
  maxTotalRetryMs?: number;
  onWait?: (info: RetryWaitInfo) => void;
}

function withJitter(baseMs: number, randomFn: () => number): number {
  // ±25% jitter
  const factor = 0.75 + Math.max(0, Math.min(1, randomFn())) * 0.5;
  return Math.max(0, Math.round(baseMs * factor));
}

function maxRetriesForKind(kind: LlmErrorKind, requestedRetries: number): number {
  if (kind === 'empty') {
    return Math.min(requestedRetries, MAX_EMPTY_RETRIES);
  }
  return requestedRetries;
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const retries = Math.max(0, options.retries ?? 2);
  const sleep = options.sleep ?? defaultSleep;
  const randomFn = options.random ?? Math.random;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? MAX_RETRY_AFTER_MS;
  const maxTotalRetryMs = options.maxTotalRetryMs ?? MAX_TOTAL_RETRY_MS;
  const { signal, onWait } = options;

  let attempt = 1; // 1-indexed attempt number
  let totalWaitedMs = 0;

  while (true) {
    if (signal?.aborted) {
      throw new LlmError('abort');
    }

    try {
      return await fn(attempt);
    } catch (err) {
      if (err instanceof LlmError && err.attempt === undefined) {
        err.attempt = attempt;
      }

      if (!isRetryableLlmError(err) || !(err instanceof LlmError)) {
        throw err;
      }

      const kindMaxRetries = maxRetriesForKind(err.kind, retries);
      const retriesDone = attempt - 1;
      if (retriesDone >= kindMaxRetries) {
        throw err;
      }

      let waitMs: number;
      if (
        err.kind === 'rate' &&
        typeof err.retryAfterMs === 'number' &&
        Number.isFinite(err.retryAfterMs) &&
        err.retryAfterMs >= 0
      ) {
        if (err.retryAfterMs > maxRetryAfterMs) {
          // Provider asked us to wait longer than our cap — fail immediately with honest wait time.
          throw err;
        }
        waitMs = Math.round(err.retryAfterMs);
      } else {
        const baseTable =
          options.delaysMs ??
          (err.kind === 'rate' ? DEFAULT_RATE_DELAYS_MS : DEFAULT_OVERLOADED_DELAYS_MS);
        const baseDelay = baseTable[Math.min(retriesDone, baseTable.length - 1)] ?? 1200;
        waitMs = options.delaysMs ? baseDelay : withJitter(baseDelay, randomFn);
      }

      if (totalWaitedMs + waitMs > maxTotalRetryMs) {
        throw err;
      }

      totalWaitedMs += waitMs;
      onWait?.({
        kind: err.kind,
        waitMs,
        attempt,
        maxAttempts: kindMaxRetries + 1,
        totalWaitedMs,
      });

      await sleep(waitMs, signal);
      attempt += 1;
    }
  }
}
