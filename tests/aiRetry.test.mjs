import test from 'node:test';
import assert from 'node:assert/strict';

import { MAX_RETRY_AFTER_MS, withRetry } from '../lib/ai/retry.ts';
import { LlmError } from '../lib/ai/types.ts';

test('withRetry retries overloaded/server/network up to 3 total attempts with jitter', async () => {
  const sleeps = [];
  const waits = [];
  let calls = 0;

  const result = await withRetry(
    async () => {
      calls += 1;
      if (calls === 1) throw new LlmError('network');
      if (calls === 2) throw new LlmError('overloaded');
      return 'ok';
    },
    {
      retries: 2,
      random: () => 0.5, // midpoint => 1.0x multiplier
      onWait: (info) => waits.push(info),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    }
  );

  assert.equal(result, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [1200, 3000]);
  assert.equal(waits.length, 2);
  assert.equal(waits[0].attempt, 1);
  assert.equal(waits[1].attempt, 2);
});

test('withRetry honours rate Retry-After <= 25s and fails immediately above 25s', async () => {
  const sleeps = [];
  let okCalls = 0;

  const res = await withRetry(
    async () => {
      okCalls += 1;
      if (okCalls === 1) throw new LlmError('rate', { retryAfterMs: 18_000 });
      return 'recovered';
    },
    {
      retries: 2,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    }
  );
  assert.equal(res, 'recovered');
  assert.deepEqual(sleeps, [18_000]);

  const overCapSleeps = [];
  let overCapCalls = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          overCapCalls += 1;
          throw new LlmError('rate', { retryAfterMs: MAX_RETRY_AFTER_MS + 13_000 });
        },
        {
          retries: 2,
          sleep: async (ms) => {
            overCapSleeps.push(ms);
          },
        }
      ),
    (err) => err instanceof LlmError && err.kind === 'rate'
  );
  assert.equal(overCapCalls, 1);
  assert.deepEqual(overCapSleeps, []);
});

test('withRetry limits empty retries to max 1 and never retries truncated or offline network', async () => {
  let emptyCalls = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          emptyCalls += 1;
          throw new LlmError('empty');
        },
        { retries: 3, sleep: async () => {} }
      ),
    (err) => err instanceof LlmError && err.kind === 'empty'
  );
  assert.equal(emptyCalls, 2);

  for (const err of [
    new LlmError('truncated'),
    new LlmError('auth'),
    new LlmError('quota_day'),
    new LlmError('context'),
    new LlmError('blocked'),
    new LlmError('unsupported_param'),
    new LlmError('network', { offline: true }),
  ]) {
    let calls = 0;
    await assert.rejects(
      () =>
        withRetry(
          async () => {
            calls += 1;
            throw err;
          },
          { retries: 2, sleep: async () => {} }
        )
    );
    assert.equal(calls, 1, `expected no retry for ${err.kind}`);
  }
});

test('withRetry respects 90s global wait cap and aborts immediately during sleep', async () => {
  const sleeps = [];
  let capCalls = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          capCalls += 1;
          throw new LlmError('rate', { retryAfterMs: 25_000 });
        },
        {
          retries: 5,
          maxTotalRetryMs: 40_000,
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        }
      ),
    (err) => err instanceof LlmError && err.kind === 'rate'
  );
  assert.deepEqual(sleeps, [25_000]);
  assert.equal(capCalls, 2);

  const controller = new AbortController();
  let abortCalls = 0;
  await assert.rejects(
    () =>
      withRetry(
        async () => {
          abortCalls += 1;
          throw new LlmError('timeout');
        },
        {
          retries: 2,
          signal: controller.signal,
          sleep: async () => {
            controller.abort();
            throw new LlmError('abort');
          },
        }
      ),
    (err) => err instanceof LlmError && err.kind === 'abort'
  );
  assert.equal(abortCalls, 1);
});
