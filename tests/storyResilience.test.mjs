import test from 'node:test';
import assert from 'node:assert/strict';

import {
  chat,
  LlmError,
  parseRetryAfter,
  redactSecret,
} from '../lib/shortkit/llm/openrouter.ts';
import {
  computeRetryDelayMs,
  getFallbackModels,
  isRetryableForStory,
  withRetry,
} from '../lib/shortkit/llm/resilience.ts';
import { generateShortSpec } from '../lib/shortkit/llm/generate.ts';
import { mapLlmErrorToMessage } from '../lib/story/errors.ts';

test('parseRetryAfter parses numeric seconds, HTTP dates, clamping, and ignores garbage', () => {
  const now = Date.UTC(2026, 11, 18, 12, 0, 0);

  assert.equal(parseRetryAfter('15', now), 15);
  assert.equal(parseRetryAfter('0.4', now), 1);
  assert.equal(parseRetryAfter('240', now), 120);
  assert.equal(parseRetryAfter('0', now), undefined);
  assert.equal(parseRetryAfter('-5', now), undefined);
  assert.equal(parseRetryAfter('not-a-date', now), undefined);
  assert.equal(parseRetryAfter('', now), undefined);
  assert.equal(parseRetryAfter(null, now), undefined);

  const in10s = new Date(now + 10_000).toUTCString();
  assert.equal(parseRetryAfter(in10s, now), 10);

  const in300s = new Date(now + 300_000).toUTCString();
  assert.equal(parseRetryAfter(in300s, now), 120);

  const past = new Date(now - 5_000).toUTCString();
  assert.equal(parseRetryAfter(past, now), undefined);
});

test('chat classifies HTTP 408, 425, 500, 502, 503, 504 as server and preserves Retry-After', async () => {
  for (const status of [408, 425, 500, 502, 503, 504]) {
    let caught = null;
    try {
      await chat({
        key: 'sk-or-v1-TESTKEY1234567890',
        model: 'test/model',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: 'busy' } }), {
            status,
            headers: { 'retry-after': '7' },
          }),
      });
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof LlmError, `expected LlmError for ${status}`);
    assert.equal(caught.kind, 'server');
    assert.equal(caught.status, status);
    assert.equal(caught.retryAfterSec, 7);
  }
});

test('chat parses Retry-After on HTTP 429 rate errors', async () => {
  let caught = null;
  try {
    await chat({
      key: 'sk-or-v1-TESTKEY1234567890',
      model: 'test/model',
      messages: [{ role: 'user', content: 'hi' }],
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
          status: 429,
          headers: { 'retry-after': '12' },
        }),
    });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof LlmError);
  assert.equal(caught.kind, 'rate');
  assert.equal(caught.status, 429);
  assert.equal(caught.retryAfterSec, 12);
});

test('withRetry retries only rate, server, network, timeout up to maxRetries=2', async () => {
  const retryable = ['rate', 'server', 'network', 'timeout'];
  for (const kind of retryable) {
    let calls = 0;
    const sleeps = [];
    const onRetries = [];

    const result = await withRetry(
      async () => {
        calls += 1;
        if (calls <= 2) {
          throw new LlmError(kind, `transient ${kind}`);
        }
        return 'ok';
      },
      {
        maxRetries: 2,
        random: () => 0.5, // zero jitter -> exact [2000, 5000]
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        onRetry: (info) => onRetries.push(info),
      }
    );

    assert.equal(result, 'ok');
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [2000, 5000]);
    assert.equal(onRetries.length, 2);
    assert.equal(onRetries[0].attempt, 1);
    assert.equal(onRetries[1].attempt, 2);
  }
});

test('withRetry never retries auth, credits, model, truncated, parse, or abort', async () => {
  const nonRetryable = ['auth', 'credits', 'model', 'truncated', 'parse', 'abort'];
  for (const kind of nonRetryable) {
    let calls = 0;
    let caught = null;
    try {
      await withRetry(
        async () => {
          calls += 1;
          throw new LlmError(kind, `fatal ${kind}`);
        },
        {
          maxRetries: 2,
          sleep: async () => {
            throw new Error('sleep should never be called');
          },
        }
      );
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof LlmError);
    assert.equal(caught.kind, kind);
    assert.equal(calls, 1, `should not retry ${kind}`);
  }
});

test('withRetry honors retryAfterSec, ±20% jitter bounds, and max cap', async () => {
  const minDelay = computeRetryDelayMs(0, 10, { random: () => 0 });
  const maxDelay = computeRetryDelayMs(0, 10, { random: () => 1 });
  assert.equal(minDelay, 8000);
  assert.equal(maxDelay, 12000);

  const capped = computeRetryDelayMs(0, 60, { random: () => 1 });
  assert.equal(capped, 30_000);

  const recorded = [];
  await assert.rejects(
    withRetry(
      async () => {
        throw new LlmError('rate', 'busy', 429, 9);
      },
      {
        maxRetries: 2,
        random: () => 0.5,
        sleep: async (ms) => {
          recorded.push(ms);
        },
      }
    ),
    LlmError
  );
  assert.deepEqual(recorded, [9000, 9000]);
});

test('withRetry aborts cleanly during wait', async () => {
  const ctrl = new AbortController();
  let calls = 0;
  let caught = null;

  try {
    await withRetry(
      async () => {
        calls += 1;
        throw new LlmError('server', '503', 503);
      },
      {
        maxRetries: 2,
        signal: ctrl.signal,
        sleep: async (_ms, sig) => {
          ctrl.abort();
          if (sig?.aborted) {
            throw new LlmError('abort', 'cancelled');
          }
        },
      }
    );
  } catch (err) {
    caught = err;
  }
  assert.equal(calls, 1);
  assert.ok(caught instanceof LlmError);
  assert.equal(caught.kind, 'abort');
});

test('redactSecret strips sk-or-v1, generic sk-, Bearer tokens, and explicit key', () => {
  const sample =
    'fail sk-or-v1-TESTKEY1234567890 sk-abcdefghijklmnopqrstuvwx Bearer abc123.def456.ghi myCustomKey99';
  const out = redactSecret(sample, 'myCustomKey99');
  assert.ok(!out.includes('TESTKEY1234567890'));
  assert.ok(!out.includes('abcdefghijklmnopqrstuvwx'));
  assert.ok(!out.includes('abc123.def456.ghi'));
  assert.ok(!out.includes('myCustomKey99'));
});

test('getFallbackModels excludes failed model and prefers free models with openrouter/free fallback', () => {
  const cached = [
    { id: 'paid/a', name: 'Paid A', contextLength: 8000, pricingPrompt: 1, pricingCompletion: 1, isFree: false },
    { id: 'free/one', name: 'Free One', contextLength: 8000, pricingPrompt: 0, pricingCompletion: 0, isFree: true },
    { id: 'free/two', name: 'Free Two', contextLength: 8000, pricingPrompt: 0, pricingCompletion: 0, isFree: true },
    { id: 'free/three', name: 'Free Three', contextLength: 8000, pricingPrompt: 0, pricingCompletion: 0, isFree: true },
  ];
  const sugg = getFallbackModels('free/one', cached, 3);
  assert.equal(sugg.length, 3);
  assert.ok(!sugg.includes('free/one'));
  assert.ok(sugg.includes('free/two'));
  assert.ok(sugg.includes('free/three'));

  const empty = getFallbackModels('some/model', [], 3);
  assert.deepEqual(empty, ['openrouter/free']);
});

test('isRetryableForStory truth table and timeout retry cap', async () => {
  assert.equal(isRetryableForStory(new LlmError('rate', 'r')), true);
  assert.equal(isRetryableForStory(new LlmError('server', 's')), true);
  assert.equal(isRetryableForStory(new LlmError('network', 'n')), true);
  assert.equal(isRetryableForStory(new LlmError('timeout', 't'), { gotBytes: false }), true);
  assert.equal(isRetryableForStory(new LlmError('timeout', 't'), { gotBytes: true }), false);

  const totalTimeout = Object.assign(new LlmError('timeout', 'too long'), {
    gotBytes: false,
    timeoutKind: 'total',
  });
  assert.equal(isRetryableForStory(totalTimeout), false);

  for (const kind of ['auth', 'credits', 'cors', 'model', 'truncated', 'parse', 'abort']) {
    assert.equal(isRetryableForStory(new LlmError(kind, 'no')), false);
  }

  // Timeout without bytes retried at most once
  let deadCalls = 0;
  await assert.rejects(
    withRetry(
      async () => {
        deadCalls += 1;
        throw new LlmError('timeout', 'no bytes');
      },
      {
        maxRetries: 2,
        shouldRetry: (err) => isRetryableForStory(err, { gotBytes: false }),
        maxRetriesForError: (err) => (err instanceof LlmError && err.kind === 'timeout' ? 1 : 2),
        sleep: async () => undefined,
      }
    ),
    LlmError
  );
  assert.equal(deadCalls, 2);

  // Timeout after bytes arrived is never retried
  let streamedCalls = 0;
  await assert.rejects(
    withRetry(
      async () => {
        streamedCalls += 1;
        throw Object.assign(new LlmError('timeout', 'stalled mid-stream'), { gotBytes: true });
      },
      {
        maxRetries: 2,
        shouldRetry: (err) => isRetryableForStory(err),
        maxRetriesForError: (err) => (err instanceof LlmError && err.kind === 'timeout' ? 1 : 2),
        sleep: async () => undefined,
      }
    ),
    LlmError
  );
  assert.equal(streamedCalls, 1);
});

test('generateShortSpec does not loop repairs on timeout', async () => {
  let chatCalls = 0;
  const fakeClient = {
    providerId: 'openai',
    keyId: 'k1',
    listModels: async () => [],
    test: async () => ({ ok: true, modelCount: 1, ms: 1 }),
    chat: async (opts) => {
      chatCalls += 1;
      assert.equal(opts.stream, true);
      assert.equal(opts.maxTokens, 12_000);
      throw new LlmError('timeout', 'slow');
    },
  };

  await assert.rejects(
    generateShortSpec({
      client: fakeClient,
      model: 'gpt-5',
      idea: 'test idea',
      seconds: 20,
      language: 'en',
    }),
    (err) => err instanceof LlmError && err.kind === 'timeout'
  );
  assert.equal(chatCalls, 1);
});

test('mapLlmErrorToMessage maps every error kind with no leaked keys', () => {
  const kinds = [
    'auth',
    'credits',
    'rate',
    'model',
    'network',
    'timeout',
    'server',
    'truncated',
    'parse',
    'empty',
    'abort',
    'unknown',
  ];
  for (const kind of kinds) {
    const mapped = mapLlmErrorToMessage(kind, {
      detail: 'bad sk-or-v1-TESTKEY1234567890',
      key: 'sk-or-v1-TESTKEY1234567890',
    });
    assert.ok(mapped.title.length > 0);
    assert.ok(mapped.message.length > 0);
    assert.ok(!mapped.message.includes('TESTKEY1234567890'));
  }
});
