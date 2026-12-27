import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchTextWithTimeout,
  fetchWithTimeout,
  NetTimeoutError,
  readBodyCapped,
} from '../lib/connections/elevenlabs/browser/netGuard.ts';

function createManualTimers() {
  let nextId = 1;
  const tasks = new Map();
  return {
    setTimeoutFn(fn, ms) {
      const id = nextId++;
      tasks.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn(id) {
      tasks.delete(id);
    },
    pendingCount() {
      return tasks.size;
    },
    flushAll() {
      const entries = Array.from(tasks.entries());
      tasks.clear();
      for (const [, task] of entries) {
        task.fn();
      }
    },
    flushNext() {
      const first = tasks.entries().next().value;
      if (!first) return false;
      tasks.delete(first[0]);
      first[1].fn();
      return true;
    },
  };
}

test('fetchWithTimeout aborts never-resolving fetch and throws NetTimeoutError without URL/secrets', async () => {
  const timers = createManualTimers();
  let aborted = false;

  const fetchFn = async (_url, init) => {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  };

  const promise = fetchWithTimeout(
    fetchFn,
    'https://api.example.com/secret?token=FAKE_QUERY_SECRET_1234',
    { method: 'GET' },
    {
      timeoutMs: 10_000,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    }
  );

  assert.equal(timers.pendingCount() >= 1, true);
  timers.flushAll();

  await assert.rejects(
    () => promise,
    (err) => {
      assert.equal(err instanceof NetTimeoutError, true);
      assert.equal(err.name, 'NetTimeoutError');
      assert.match(err.message, /timed out after 10 s/i);
      assert.equal(err.message.includes('FAKE_QUERY_SECRET_1234'), false);
      assert.equal(err.message.includes('token='), false);
      return true;
    }
  );
  assert.equal(aborted, true);
  assert.equal(timers.pendingCount(), 0);
});

test('readBodyCapped stops SSE stream after first complete event and cancels reader', async () => {
  let cancelled = false;
  let reads = 0;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    pull(controller) {
      reads += 1;
      if (reads === 1) {
        controller.enqueue(encoder.encode('event: message\ndata: {"ok":true}\n\n'));
      }
      // Deliberately never close the stream after the first event
    },
    cancel() {
      cancelled = true;
    },
  });

  const res = new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });

  const timers = createManualTimers();
  const result = await readBodyCapped(res, {
    maxBytes: 65_536,
    maxMs: 8_000,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });

  assert.equal(result.isSse, true);
  assert.equal(result.text.includes('{"ok":true}'), true);
  assert.equal(cancelled, true);
  assert.equal(timers.pendingCount(), 0);
});

test('readBodyCapped cancels stuck body reader on timeout', async () => {
  let cancelled = false;
  const timers = createManualTimers();

  const stream = new ReadableStream({
    pull() {
      return new Promise(() => {});
    },
    cancel() {
      cancelled = true;
    },
  });

  const res = new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

  const promise = readBodyCapped(res, {
    maxBytes: 65_536,
    maxMs: 8_000,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });

  // Let reader.read() attach
  await Promise.resolve();
  timers.flushAll();

  await assert.rejects(
    () => promise,
    (err) => {
      assert.equal(err instanceof NetTimeoutError, true);
      assert.match(err.message, /timed out after 8 s/i);
      return true;
    }
  );
  assert.equal(cancelled, true);
});

test('fetchTextWithTimeout enforces maxBytes cap without hanging', async () => {
  const timers = createManualTimers();
  const big = 'A'.repeat(4000);
  const fetchFn = async () =>
    new Response(big, {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });

  const res = await fetchTextWithTimeout(
    fetchFn,
    'https://api.example.com/big',
    {},
    {
      timeoutMs: 12_000,
      maxBytes: 512,
      maxMs: 8_000,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    }
  );

  assert.equal(res.truncated, true);
  assert.equal(res.text.length <= 512, true);
  assert.equal(timers.pendingCount(), 0);
});
