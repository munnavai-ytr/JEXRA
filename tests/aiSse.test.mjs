import { describe, expect, test } from 'bun:test';
import { parseSseStream } from '../lib/ai/adapters/sse.ts';

function streamFromChunks(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(typeof c === 'string' ? new TextEncoder().encode(c) : c);
      }
      controller.close();
    },
  });
}

async function collect(stream, opts) {
  const out = [];
  for await (const ev of parseSseStream(stream, opts)) {
    out.push(ev);
  }
  return out;
}

describe('parseSseStream', () => {
  test('reassembles Bangla multibyte UTF-8 characters split mid-byte across chunks', async () => {
    const bangla = 'আমার সোনার বাংলা';
    const raw = `data: {"text":"${bangla}"}\r\n\r\n`;
    const bytes = new TextEncoder().encode(raw);
    // Split into 1-byte chunks to force every multibyte UTF-8 char to break across chunks
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 1) {
      chunks.push(bytes.subarray(i, i + 1));
    }

    const events = await collect(streamFromChunks(chunks));
    expect(events.length).toBe(1);
    expect(JSON.parse(events[0].data)).toEqual({ text: bangla });
  });

  test('handles CRLF, comments as activity, multi-line data, event names, and [DONE]', async () => {
    let activityCount = 0;
    const stream = streamFromChunks([
      ': keep-alive\r\n',
      'event: message_start\r\n',
      'data: line1\r\n',
      'data: line2\r\n',
      '\r\n',
      ': OPENROUTER PROCESSING\n',
      'data: {"ok":true}\n\n',
      'data: [DONE]\n\n',
      'data: {"never":"seen"}\n\n',
    ]);

    const events = await collect(stream, {
      onActivity: () => {
        activityCount += 1;
      },
    });
    expect(activityCount).toBeGreaterThanOrEqual(4);
    expect(events).toEqual([
      { event: 'message_start', data: 'line1\nline2' },
      { data: '{"ok":true}' },
    ]);
  });

  test('flushes trailing data without final blank line', async () => {
    const events = await collect(streamFromChunks(['data: {"tail":1}']));
    expect(events).toEqual([{ data: '{"tail":1}' }]);
  });

  test('cancels stream immediately when AbortSignal fires', async () => {
    let cancelled = false;
    const stream = new ReadableStream({
      pull() {
        return new Promise(() => {
          // Never resolves unless cancelled
        });
      },
      cancel() {
        cancelled = true;
      },
    });
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 10);

    let threw = false;
    try {
      await collect(stream, { signal: ctrl.signal });
    } catch (err) {
      threw = true;
      expect(err.name).toBe('AbortError');
    }
    expect(threw).toBe(true);
    expect(cancelled).toBe(true);
  });
});
