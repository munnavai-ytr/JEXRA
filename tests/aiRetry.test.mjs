import test from 'node:test';
import assert from 'node:assert/strict';

import { MAX_RETRY_AFTER_MS, withRetry } from '../lib/ai/retry.ts';
import { LlmError } from '../lib/ai/types.ts';

test('withRetry backs off 1500ms then 3500ms for retryable errors', async () => {
  const sleeps = [];
  let calls = 0;

  const result = await withRetry(
    async () => {
      calls += 1;
      if (calls === 1) throw new LlmError('network');
      if (calls === 2) throw new LlmError('server');
      return 'ok';
    },
    {
      retries: 2,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    }
  );

  assert.equal(result, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [1500, 3500]);
});

test('withRetry caps retryAfterMs at 8000ms', async () => {
  const sleeps = [];
  let calls = 0;

  await assert.rejects(
    () =>
      withRetry(
        async () => {
          calls += 1;
          throw new LlmError('rate', { retryAfterMs: 45_000 });
        },
        {
          retries: 2,
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        }
      ),
    (err) => err instanceof LlmError && err.kind === 'rate'
  );

  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [MAX_RETRY_AFTER_MS, MAX_RETRY_AFTER_MS]);
});

test('withRetry does not retry non-retryable errors', async () => {
  const sleeps = [];
  let calls = 0;

  await assert.rejects(
    () =>
      withRetry(
        async () => {
          calls += 1;
          throw new LlmError('auth');
        },
        {
          retries: 2,
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        }
      ),
    (err) => err instanceof LlmError && err.kind === 'auth'
  );

  assert.equal(calls, 1);
  assert.deepEqual(sleeps, []);
});

test('withRetry stops immediately when aborted during sleep', async () => {
  const controller = new AbortController();
  let calls = 0;

  await assert.rejects(
    () =>
      withRetry(
        async () => {
          calls += 1;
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

  assert.equal(calls, 1);
});
