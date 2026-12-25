import { isRetryableLlmError, LlmError } from './types';

export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [1500, 3500];
export const MAX_RETRY_AFTER_MS = 8000;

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

export interface RetryOptions {
  retries?: number;
  sleep?: SleepFn;
  signal?: AbortSignal;
  delaysMs?: readonly number[];
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const retries = Math.max(0, options.retries ?? 2);
  const sleep = options.sleep ?? defaultSleep;
  const delays = options.delaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const { signal } = options;

  let attempt = 0;

  while (true) {
    if (signal?.aborted) {
      throw new LlmError('abort');
    }

    try {
      return await fn();
    } catch (err) {
      if (attempt >= retries || !isRetryableLlmError(err)) {
        throw err;
      }

      const fallbackDelay = delays[Math.min(attempt, delays.length - 1)] ?? 1500;
      const retryAfterMs =
        err instanceof LlmError &&
        typeof err.retryAfterMs === 'number' &&
        Number.isFinite(err.retryAfterMs) &&
        err.retryAfterMs >= 0
          ? Math.min(err.retryAfterMs, MAX_RETRY_AFTER_MS)
          : fallbackDelay;

      attempt += 1;
      await sleep(retryAfterMs, signal);
    }
  }
}
