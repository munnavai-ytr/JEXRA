import test from 'node:test';
import assert from 'node:assert/strict';

import {
  describeLlmError,
  isRetryableLlmError,
  LlmError,
  mapFetchErrorToLlmError,
  mapHttpErrorToLlmError,
  parseRetryAfterMs,
} from '../lib/ai/types.ts';

const FAKE_KEY = 'FAKE_KEY_SECRET_TEST_1234567890';

function makeHeaders(map = {}) {
  return {
    get(name) {
      return map[name.toLowerCase()] ?? null;
    },
  };
}

test('mapHttpErrorToLlmError maps HTTP statuses and bodies to LlmErrorKind', () => {
  assert.equal(mapHttpErrorToLlmError(401, 'Unauthorized', null, 'openai', FAKE_KEY).kind, 'auth');
  assert.equal(mapHttpErrorToLlmError(403, 'Forbidden', null, 'openai', FAKE_KEY).kind, 'auth');

  assert.equal(mapHttpErrorToLlmError(402, 'Payment required', null, 'openrouter', FAKE_KEY).kind, 'credits');
  assert.equal(
    mapHttpErrorToLlmError(429, 'You exceeded your current quota, check billing', null, 'openai', FAKE_KEY).kind,
    'credits'
  );
  assert.equal(
    mapHttpErrorToLlmError(400, 'insufficient balance for this model', null, 'deepseek', FAKE_KEY).kind,
    'credits'
  );

  const rateErr = mapHttpErrorToLlmError(429, 'Too many requests', makeHeaders({ 'retry-after': '4' }), 'groq', FAKE_KEY);
  assert.equal(rateErr.kind, 'rate');
  assert.equal(rateErr.retryAfterMs, 4000);
  assert.equal(rateErr.status, 429);

  assert.equal(mapHttpErrorToLlmError(404, 'The model gpt-9 does not exist', null, 'openai', FAKE_KEY).kind, 'model');
  assert.equal(mapHttpErrorToLlmError(404, 'Route missing', null, 'custom', FAKE_KEY).kind, 'unknown');

  assert.equal(mapHttpErrorToLlmError(500, 'Internal error', null, 'openai', FAKE_KEY).kind, 'server');
  assert.equal(mapHttpErrorToLlmError(503, 'Service unavailable', null, 'gemini', FAKE_KEY).kind, 'server');
  assert.equal(mapHttpErrorToLlmError(502, 'Bad gateway', null, 'mistral', FAKE_KEY).kind, 'server');
});

test('isRetryableLlmError matches exact retryability matrix', () => {
  const expected = {
    auth: false,
    credits: false,
    rate: true,
    server: true,
    timeout: true,
    network: true,
    cors: false,
    model: false,
    truncated: true,
    parse: false,
    abort: false,
    unknown: false,
  };

  for (const [kind, shouldRetry] of Object.entries(expected)) {
    const err = new LlmError(kind);
    assert.equal(isRetryableLlmError(err), shouldRetry, `kind=${kind}`);
  }
  assert.equal(isRetryableLlmError(new Error('plain')), false);
});

test('describeLlmError never leaks API key or raw body', () => {
  const err = mapHttpErrorToLlmError(401, `Invalid key ${FAKE_KEY}`, null, 'openai', FAKE_KEY);
  const text = describeLlmError(err, FAKE_KEY);
  assert.equal(text.includes(FAKE_KEY), false);
  assert.equal(err.message.includes(FAKE_KEY), false);

  const customErr = new LlmError('unknown', { message: `bad ${FAKE_KEY}` });
  assert.equal(describeLlmError(customErr, FAKE_KEY).includes(FAKE_KEY), false);

  const rateWithRetry = new LlmError('rate', { retryAfterMs: 3200 });
  assert.match(describeLlmError(rateWithRetry), /4s/);
});

test('parseRetryAfterMs handles seconds and HTTP dates', () => {
  assert.equal(parseRetryAfterMs('2.5'), 2500);
  assert.equal(parseRetryAfterMs('0'), 0);
  assert.equal(parseRetryAfterMs(''), undefined);
  assert.equal(parseRetryAfterMs(null), undefined);

  const future = new Date(Date.now() + 5000).toUTCString();
  const parsed = parseRetryAfterMs(future);
  assert.equal(typeof parsed, 'number');
  assert.ok(parsed >= 1000 && parsed <= 6000);
});

test('mapFetchErrorToLlmError distinguishes timeout, abort, cors, and network', () => {
  assert.equal(mapFetchErrorToLlmError(new TypeError('Failed to fetch'), { timedOut: true }).kind, 'timeout');
  assert.equal(mapFetchErrorToLlmError(new Error('AbortError'), { abortedByCaller: true }).kind, 'abort');

  const corsErr = mapFetchErrorToLlmError(new TypeError('Failed to fetch'), {
    isOnline: true,
    appOrigin: 'https://jexra.app',
    targetOrigin: 'https://custom-llm.example',
  });
  assert.equal(corsErr.kind, 'cors');

  const offlineErr = mapFetchErrorToLlmError(new TypeError('Failed to fetch'), {
    isOnline: false,
    appOrigin: 'https://jexra.app',
    targetOrigin: 'https://custom-llm.example',
  });
  assert.equal(offlineErr.kind, 'network');

  const nodeErr = mapFetchErrorToLlmError(new TypeError('fetch failed'), {});
  assert.equal(nodeErr.kind, 'network');
});
