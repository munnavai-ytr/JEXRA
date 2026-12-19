export interface SseEvent {
  event?: string;
  data: string;
}

export interface ParseSseOptions {
  /** Fired whenever any non-empty chunk, comment (: keep-alive), or line arrives. */
  onActivity?: () => void;
  /** When aborted, cancels the underlying reader immediately and throws an AbortError. */
  signal?: AbortSignal;
}

function createAbortError(): Error {
  const err = new Error('Stream aborted');
  err.name = 'AbortError';
  return err;
}

function readWithAbort(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal?: AbortSignal
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (!signal) {
    return reader.read();
  }
  if (signal.aborted) {
    void reader.cancel().catch(() => undefined);
    return Promise.reject(createAbortError());
  }

  return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      void reader.cancel().catch(() => undefined);
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });

    reader.read().then(
      (result) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Incremental Server-Sent Events (SSE) parser over a byte ReadableStream.
 * - Uses TextDecoder({ stream: true }) so multibyte UTF-8 (e.g. Bangla) split across chunks stays intact.
 * - Handles \r\n, \n, \r line endings, split lines, multi-line data:, comments (: keep-alive),
 *   [DONE] termination, blank-line event dispatch, and trailing data without a final blank line.
 */
export async function* parseSseStream(
  stream: ReadableStream<Uint8Array>,
  opts?: ParseSseOptions
): AsyncGenerator<SseEvent, void, unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const signal = opts?.signal;
  const onActivity = opts?.onActivity;

  let buffer = '';
  let eventName: string | undefined;
  let dataLines: string[] = [];
  let pendingCR = false;

  const flushEvent = (): SseEvent | null => {
    const ev = eventName;
    const lines = dataLines;
    eventName = undefined;
    dataLines = [];
    if (lines.length === 0) return null;
    return {
      ...(ev !== undefined ? { event: ev } : {}),
      data: lines.join('\n'),
    };
  };

  const processLine = (line: string): { done: boolean; event: SseEvent | null } => {
    if (line === '') {
      const ev = flushEvent();
      if (ev && ev.data.trim() === '[DONE]') {
        return { done: true, event: null };
      }
      return { done: false, event: ev };
    }

    if (line.startsWith(':')) {
      // SSE comment (e.g. ": keep-alive" / ": OPENROUTER PROCESSING")
      onActivity?.();
      return { done: false, event: null };
    }

    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'event') {
      eventName = value;
    } else if (field === 'data') {
      dataLines.push(value);
    }
    return { done: false, event: null };
  };

  let finishedCleanly = false;
  try {
    for (;;) {
      const { value, done } = await readWithAbort(reader, signal);
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      onActivity?.();
      let chunkText = decoder.decode(value, { stream: true });
      if (pendingCR) {
        if (chunkText.startsWith('\n')) {
          chunkText = chunkText.slice(1);
        }
        pendingCR = false;
      }

      if (chunkText.endsWith('\r')) {
        pendingCR = true;
        chunkText = chunkText.slice(0, -1) + '\n';
      }

      buffer += chunkText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

      let nlIdx: number;
      while ((nlIdx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nlIdx);
        buffer = buffer.slice(nlIdx + 1);
        const res = processLine(line);
        if (res.done) {
          finishedCleanly = true;
          return;
        }
        if (res.event) {
          yield res.event;
        }
      }
    }

    // Flush any remaining UTF-8 bytes and final line without trailing newline
    const tail = decoder.decode();
    if (tail) {
      buffer += tail.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    }
    if (buffer.length > 0) {
      const res = processLine(buffer);
      buffer = '';
      if (res.done) {
        finishedCleanly = true;
        return;
      }
      if (res.event) {
        yield res.event;
      }
    }
    const finalEvent = flushEvent();
    if (finalEvent && finalEvent.data.trim() !== '[DONE]') {
      yield finalEvent;
    }
    finishedCleanly = true;
  } finally {
    if (!finishedCleanly) {
      void reader.cancel().catch(() => undefined);
    }
    try {
      reader.releaseLock();
    } catch {
      // Ignore if already released
    }
  }
}
