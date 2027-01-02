export class NetTimeoutError extends Error {
  readonly timeoutMs: number;
  readonly timeoutSec: number;

  constructor(timeoutMs: number) {
    const timeoutSec = Math.max(1, Math.round(timeoutMs / 1000));
    super(`Request timed out after ${timeoutSec} s`);
    this.name = 'NetTimeoutError';
    this.timeoutMs = timeoutMs;
    this.timeoutSec = timeoutSec;
  }
}

export type TimerSetFn = (fn: () => void, ms: number) => unknown;
export type TimerClearFn = (id: unknown) => void;

export interface TimeoutTimerDeps {
  setTimeoutFn?: TimerSetFn;
  clearTimeoutFn?: TimerClearFn;
}

export interface ReadBodyCappedOptions extends TimeoutTimerDeps {
  maxBytes?: number;
  maxMs?: number;
  outerSignal?: AbortSignal;
}

export interface ReadBodyCappedResult {
  text: string;
  truncated: boolean;
  isSse: boolean;
  stoppedAtFirstSseMessage: boolean;
}

export interface FetchWithTimeoutOptions extends TimeoutTimerDeps {
  timeoutMs: number;
  outerSignal?: AbortSignal;
}

export interface FetchTextWithTimeoutOptions extends ReadBodyCappedOptions {
  timeoutMs: number;
}

export interface FetchTextWithTimeoutResult {
  response: Response;
  text: string;
  truncated: boolean;
  isSse: boolean;
  stoppedAtFirstSseMessage: boolean;
}

export const DEFAULT_MAX_BODY_BYTES = 65_536;
export const DEFAULT_MAX_BODY_MS = 8_000;

function resolveTimers(deps?: TimeoutTimerDeps): {
  setT: TimerSetFn;
  clearT: TimerClearFn;
} {
  return {
    setT: deps?.setTimeoutFn ?? ((fn, ms) => globalThis.setTimeout(fn, ms)),
    clearT: deps?.clearTimeoutFn ?? ((id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>)),
  };
}

function createLinkedAbort(
  timeoutMs: number,
  outerSignal: AbortSignal | undefined,
  deps?: TimeoutTimerDeps
): {
  controller: AbortController;
  didTimeout: () => boolean;
  cleanup: () => void;
} {
  const { setT, clearT } = resolveTimers(deps);
  const controller = new AbortController();
  let timedOut = false;

  const onOuterAbort = () => {
    controller.abort(outerSignal?.reason);
  };

  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  const timerId =
    timeoutMs > 0
      ? setT(() => {
          timedOut = true;
          controller.abort(new NetTimeoutError(timeoutMs));
        }, timeoutMs)
      : null;

  return {
    controller,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timerId !== null) clearT(timerId);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    },
  };
}

function concatBytes(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function findSseMessageBoundary(text: string): number {
  const crlf = text.indexOf('\r\n\r\n');
  const lf = text.indexOf('\n\n');
  if (crlf === -1 && lf === -1) return -1;
  if (crlf === -1) return lf + 2;
  if (lf === -1) return crlf + 4;
  return crlf < lf ? crlf + 4 : lf + 2;
}

function isAbortLikeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'AbortError';
}

/**
 * Reads a response body with strict byte and duration caps.
 * For `text/event-stream`, stops after the first complete SSE message (`\n\n` or `\r\n\r\n`)
 * and cancels the reader immediately so open streams never hang.
 */
export async function readBodyCapped(
  res: Response,
  opts: ReadBodyCappedOptions = {}
): Promise<ReadBodyCappedResult> {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BODY_BYTES;
  const maxMs = opts.maxMs ?? DEFAULT_MAX_BODY_MS;
  const contentType = res.headers.get('content-type') || '';
  const isSse = /text\/event-stream/i.test(contentType);
  const { setT, clearT } = resolveTimers(opts);

  if (opts.outerSignal?.aborted) {
    throw opts.outerSignal.reason instanceof Error
      ? opts.outerSignal.reason
      : new DOMException('Aborted', 'AbortError');
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let timerId: unknown = null;
  let timedOut = false;

  const cancelReaderQuietly = () => {
    if (!reader) return;
    const r = reader;
    reader = null;
    try {
      void r.cancel().catch(() => undefined);
    } catch {
      // ignore cancel errors
    }
  };

  try {
    if (res.body && typeof res.body.getReader === 'function') {
      reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      let truncated = false;
      let stoppedAtFirstSseMessage = false;
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let sseBuffer = '';

      const timeoutPromise = new Promise<never>((_, reject) => {
        if (maxMs > 0) {
          timerId = setT(() => {
            timedOut = true;
            cancelReaderQuietly();
            reject(new NetTimeoutError(maxMs));
          }, maxMs);
        }
      });

      const readLoop = async (): Promise<ReadBodyCappedResult> => {
        while (reader) {
          if (opts.outerSignal?.aborted) {
            cancelReaderQuietly();
            throw opts.outerSignal.reason instanceof Error
              ? opts.outerSignal.reason
              : new DOMException('Aborted', 'AbortError');
          }

          const step = await reader.read();
          if (step.done) break;
          const value = step.value;
          if (!value || value.byteLength === 0) continue;

          const remaining = maxBytes - totalBytes;
          if (remaining <= 0) {
            truncated = true;
            cancelReaderQuietly();
            break;
          }

          const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
          chunks.push(slice);
          totalBytes += slice.byteLength;

          if (isSse) {
            sseBuffer += decoder.decode(slice, { stream: true });
            const boundary = findSseMessageBoundary(sseBuffer);
            if (boundary !== -1) {
              stoppedAtFirstSseMessage = true;
              cancelReaderQuietly();
              return {
                text: sseBuffer.slice(0, boundary),
                truncated: false,
                isSse: true,
                stoppedAtFirstSseMessage,
              };
            }
          }

          if (value.byteLength > remaining || totalBytes >= maxBytes) {
            truncated = value.byteLength > remaining;
            cancelReaderQuietly();
            break;
          }
        }

        if (isSse) {
          sseBuffer += decoder.decode();
          return {
            text: sseBuffer,
            truncated,
            isSse: true,
            stoppedAtFirstSseMessage,
          };
        }

        const merged = concatBytes(chunks, totalBytes);
        return {
          text: new TextDecoder('utf-8', { fatal: false }).decode(merged),
          truncated,
          isSse: false,
          stoppedAtFirstSseMessage: false,
        };
      };

      const onOuterAbort = () => cancelReaderQuietly();
      opts.outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
      try {
        return await Promise.race([readLoop(), timeoutPromise]);
      } finally {
        opts.outerSignal?.removeEventListener('abort', onOuterAbort);
      }
    }

    // Fallback when Response has no readable stream reader
    const textPromise = res.text();
    const timeoutPromise = new Promise<never>((_, reject) => {
      if (maxMs > 0) {
        timerId = setT(() => {
          timedOut = true;
          reject(new NetTimeoutError(maxMs));
        }, maxMs);
      }
    });

    const raw = await Promise.race([textPromise, timeoutPromise]);
    if (isSse) {
      const boundary = findSseMessageBoundary(raw);
      if (boundary !== -1) {
        return {
          text: raw.slice(0, boundary),
          truncated: false,
          isSse: true,
          stoppedAtFirstSseMessage: true,
        };
      }
    }
    const encoder = new TextEncoder();
    const bytes = encoder.encode(raw);
    if (bytes.byteLength > maxBytes) {
      return {
        text: new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, maxBytes)),
        truncated: true,
        isSse,
        stoppedAtFirstSseMessage: false,
      };
    }
    return {
      text: raw,
      truncated: false,
      isSse,
      stoppedAtFirstSseMessage: false,
    };
  } catch (err) {
    if (timedOut || err instanceof NetTimeoutError) {
      throw err instanceof NetTimeoutError ? err : new NetTimeoutError(maxMs);
    }
    throw err;
  } finally {
    if (timerId !== null) clearT(timerId);
    cancelReaderQuietly();
  }
}

/**
 * Wraps `fetch` with an AbortController and injectable timer.
 * Rejects with `NetTimeoutError` if the request does not respond within `timeoutMs`.
 * Never includes URLs, query strings, or tokens in timeout error messages.
 */
export async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit | undefined,
  opts: FetchWithTimeoutOptions
): Promise<Response> {
  const { controller, didTimeout, cleanup } = createLinkedAbort(
    opts.timeoutMs,
    opts.outerSignal,
    opts
  );

  // If the caller supplied an inner signal, forward it too
  const initSignal = init?.signal ?? undefined;
  const onInitAbort = () => controller.abort(initSignal?.reason);
  if (initSignal) {
    if (initSignal.aborted) {
      controller.abort(initSignal.reason);
    } else {
      initSignal.addEventListener('abort', onInitAbort, { once: true });
    }
  }

  let timeoutRejectTimer: unknown = null;
  const { setT, clearT } = resolveTimers(opts);

  try {
    const fetchPromise = fetchFn(url, {
      ...init,
      signal: controller.signal,
    });

    // Race against the timer so even a fake fetch that ignores AbortSignal rejects promptly
    const timeoutPromise = new Promise<never>((_, reject) => {
      if (opts.timeoutMs > 0) {
        timeoutRejectTimer = setT(() => {
          controller.abort(new NetTimeoutError(opts.timeoutMs));
          reject(new NetTimeoutError(opts.timeoutMs));
        }, opts.timeoutMs);
      }
    });

    return await Promise.race([fetchPromise, timeoutPromise]);
  } catch (err) {
    if (err instanceof NetTimeoutError) throw err;
    if (didTimeout() || (controller.signal.aborted && controller.signal.reason instanceof NetTimeoutError)) {
      throw new NetTimeoutError(opts.timeoutMs);
    }
    if (isAbortLikeError(err) && didTimeout()) {
      throw new NetTimeoutError(opts.timeoutMs);
    }
    throw err;
  } finally {
    if (timeoutRejectTimer !== null) clearT(timeoutRejectTimer);
    initSignal?.removeEventListener('abort', onInitAbort);
    cleanup();
  }
}

/**
 * Performs `fetch` AND reads the response body under a single combined timeout budget,
 * keeping the AbortController active until body reading finishes.
 * Uses `readBodyCapped` so SSE streams stop after the first message and open bodies abort cleanly.
 */
export async function fetchTextWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit | undefined,
  opts: FetchTextWithTimeoutOptions
): Promise<FetchTextWithTimeoutResult> {
  const { controller, didTimeout, cleanup } = createLinkedAbort(
    opts.timeoutMs,
    opts.outerSignal,
    opts
  );

  const initSignal = init?.signal ?? undefined;
  const onInitAbort = () => controller.abort(initSignal?.reason);
  if (initSignal) {
    if (initSignal.aborted) {
      controller.abort(initSignal.reason);
    } else {
      initSignal.addEventListener('abort', onInitAbort, { once: true });
    }
  }

  let timeoutRejectTimer: unknown = null;
  const { setT, clearT } = resolveTimers(opts);

  try {
    const work = async (): Promise<FetchTextWithTimeoutResult> => {
      const response = await fetchFn(url, {
        ...init,
        signal: controller.signal,
      });

      const body = await readBodyCapped(response, {
        maxBytes: opts.maxBytes ?? DEFAULT_MAX_BODY_BYTES,
        maxMs: opts.maxMs ?? Math.min(DEFAULT_MAX_BODY_MS, opts.timeoutMs),
        outerSignal: controller.signal,
        setTimeoutFn: opts.setTimeoutFn,
        clearTimeoutFn: opts.clearTimeoutFn,
      });

      return {
        response,
        text: body.text,
        truncated: body.truncated,
        isSse: body.isSse,
        stoppedAtFirstSseMessage: body.stoppedAtFirstSseMessage,
      };
    };

    const timeoutPromise = new Promise<never>((_, reject) => {
      if (opts.timeoutMs > 0) {
        timeoutRejectTimer = setT(() => {
          controller.abort(new NetTimeoutError(opts.timeoutMs));
          reject(new NetTimeoutError(opts.timeoutMs));
        }, opts.timeoutMs);
      }
    });

    return await Promise.race([work(), timeoutPromise]);
  } catch (err) {
    if (err instanceof NetTimeoutError) throw err;
    if (didTimeout() || (controller.signal.aborted && controller.signal.reason instanceof NetTimeoutError)) {
      throw new NetTimeoutError(opts.timeoutMs);
    }
    if (isAbortLikeError(err) && didTimeout()) {
      throw new NetTimeoutError(opts.timeoutMs);
    }
    throw err;
  } finally {
    if (timeoutRejectTimer !== null) clearT(timeoutRejectTimer);
    initSignal?.removeEventListener('abort', onInitAbort);
    cleanup();
  }
}
