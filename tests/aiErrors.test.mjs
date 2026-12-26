import test from 'node:test';
import assert from 'node:assert/strict';

import {
  describeLlmError,
  formatLlmErrorDetails,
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

test('mapHttpErrorToLlmError follows F5.1 priority table accurately', () => {
  // 401 -> auth
  assert.equal(mapHttpErrorToLlmError(401, 'Unauthorized', null, 'openai', FAKE_KEY).kind, 'auth');

  // 403 -> auth (generic) vs model (region/access) vs credits (billing)
  assert.equal(mapHttpErrorToLlmError(403, 'Forbidden', null, 'openai', FAKE_KEY).kind, 'auth');
  assert.equal(
    mapHttpErrorToLlmError(403, 'User location is not supported in this region', null, 'gemini', FAKE_KEY).kind,
    'model'
  );
  assert.equal(
    mapHttpErrorToLlmError(403, 'Insufficient balance on account', null, 'custom', FAKE_KEY).kind,
    'credits'
  );

  // 402 -> credits
  assert.equal(mapHttpErrorToLlmError(402, 'Payment required', null, 'openrouter', FAKE_KEY).kind, 'credits');

  // OpenAI 429 explicit billing with no retryDelay -> credits
  assert.equal(
    mapHttpErrorToLlmError(429, 'You exceeded your current quota, check billing', null, 'openai', FAKE_KEY).kind,
    'credits'
  );

  // Gemini 429 with "quota" + "retry in 38s" -> rate (NOT credits!)
  const gemRate = mapHttpErrorToLlmError(
    429,
    JSON.stringify({
      error: {
        code: 429,
        message: 'You exceeded your current quota, please check your plan and billing details. Please retry in 38s.',
        status: 'RESOURCE_EXHAUSTED',
        details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '38s' }],
      },
    }),
    null,
    'gemini',
    FAKE_KEY
  );
  assert.equal(gemRate.kind, 'rate');
  assert.equal(gemRate.retryAfterMs, 38_000);
  assert.ok(gemRate.providerMessage?.includes('exceeded your current quota'));

  // 429 per-day -> quota_day (non-retryable)
  const dayErr = mapHttpErrorToLlmError(
    429,
    JSON.stringify({
      error: {
        message: 'Rate limit exceeded: free-models-per-day',
      },
    }),
    null,
    'openrouter',
    FAKE_KEY
  );
  assert.equal(dayErr.kind, 'quota_day');
  assert.equal(isRetryableLlmError(dayErr), false);

  // 429 with Retry-After header -> rate
  const rateErr = mapHttpErrorToLlmError(
    429,
    'Too many requests',
    makeHeaders({ 'retry-after': '4' }),
    'groq',
    FAKE_KEY
  );
  assert.equal(rateErr.kind, 'rate');
  assert.equal(rateErr.retryAfterMs, 4000);
  assert.equal(rateErr.status, 429);

  // 400 cases: credits, unsupported_param, context, blocked
  assert.equal(
    mapHttpErrorToLlmError(400, 'insufficient balance for this model', null, 'deepseek', FAKE_KEY).kind,
    'credits'
  );
  const unsup = mapHttpErrorToLlmError(
    400,
    JSON.stringify({ error: { message: 'Unknown field: reasoning_effort' } }),
    null,
    'gemini',
    FAKE_KEY
  );
  assert.equal(unsup.kind, 'unsupported_param');
  assert.equal(unsup.param, 'reasoning_effort');

  assert.equal(
    mapHttpErrorToLlmError(400, 'This model maximum context length is 8192 tokens', null, 'openai', FAKE_KEY).kind,
    'context'
  );
  assert.equal(
    mapHttpErrorToLlmError(400, 'Blocked due to safety policy', null, 'gemini', FAKE_KEY).kind,
    'blocked'
  );

  // 404 model vs unknown
  assert.equal(mapHttpErrorToLlmError(404, 'The model gpt-9 does not exist', null, 'openai', FAKE_KEY).kind, 'model');
  assert.equal(mapHttpErrorToLlmError(404, 'Route missing', null, 'custom', FAKE_KEY).kind, 'unknown');

  // 503/529 -> overloaded; 500/502/504 -> server
  assert.equal(mapHttpErrorToLlmError(503, 'Service unavailable', null, 'gemini', FAKE_KEY).kind, 'overloaded');
  assert.equal(mapHttpErrorToLlmError(529, 'Overloaded', null, 'anthropic', FAKE_KEY).kind, 'overloaded');
  assert.equal(mapHttpErrorToLlmError(500, 'Internal error', null, 'openai', FAKE_KEY).kind, 'server');
  assert.equal(mapHttpErrorToLlmError(502, 'Bad gateway', null, 'mistral', FAKE_KEY).kind, 'server');
  assert.equal(mapHttpErrorToLlmError(504, 'Gateway timeout', null, 'openai', FAKE_KEY).kind, 'server');
});

test('isRetryableLlmError matches F5.1 retryability matrix', () => {
  const expected = {
    auth: false,
    credits: false,
    quota_day: false,
    rate: true,
    overloaded: true,
    server: true,
    timeout: true,
    network: true,
    empty: true,
    cors: false,
    model: false,
    context: false,
    blocked: false,
    truncated: false,
    unsupported_param: false,
    parse: false,
    abort: false,
    unknown: false,
  };

  for (const [kind, shouldRetry] of Object.entries(expected)) {
    const err = new LlmError(kind);
    assert.equal(isRetryableLlmError(err), shouldRetry, `kind=${kind}`);
  }
  assert.equal(isRetryableLlmError(new LlmError('network', { offline: true })), false);
  assert.equal(isRetryableLlmError(new Error('plain')), false);
});

test('describeLlmError and formatLlmErrorDetails never leak secrets and keep messages calm', () => {
  const err = mapHttpErrorToLlmError(401, `Invalid key ${FAKE_KEY}`, null, 'openai', FAKE_KEY, { model: 'gpt-4o' });
  const text = describeLlmError(err, FAKE_KEY);
  const details = formatLlmErrorDetails(err, FAKE_KEY);
  assert.equal(text.includes(FAKE_KEY), false);
  assert.equal(err.message.includes(FAKE_KEY), false);
  assert.equal(details?.includes(FAKE_KEY), false);
  assert.ok(details?.includes('HTTP 401'));
  assert.ok(details?.includes('gpt-4o'));

  const rateWithRetry = new LlmError('rate', { retryAfterMs: 3200 });
  assert.match(describeLlmError(rateWithRetry), /4s/);
  assert.match(describeLlmError(rateWithRetry), /key is fine/i);

  const ttfbErr = new LlmError('timeout', { timeoutPhase: 'ttfb' });
  assert.match(describeLlmError(ttfbErr), /2 minutes/i);
  const idleErr = new LlmError('timeout', { timeoutPhase: 'idle' });
  assert.match(describeLlmError(idleErr), /stopped sending data/i);
});

test('parseRetryAfterMs handles seconds and HTTP dates', () => {
  assert.equal(parseRetryAfterMs('2.5'), 2500);
  assert.equal(parseRetryAfterMs('0'), 0);
  assert.equal(parseRetryAfterMs(''), undefined);
  assert.equal(parseRetryAfterMs(null), undefined);

  const now = 1_700_000_000_000;
  const future = new Date(now + 5000).toUTCString();
  const parsed = parseRetryAfterMs(future, now);
  assert.equal(typeof parsed, 'number');
  assert.ok(parsed >= 4000 && parsed <= 6000);
});

test('mapFetchErrorToLlmError distinguishes timeout phases, abort, cors, offline, and network', () => {
  const timeoutErr = mapFetchErrorToLlmError(new TypeError('Failed to fetch'), {
    timedOut: true,
    timeoutPhase: 'idle',
  });
  assert.equal(timeoutErr.kind, 'timeout');
  assert.equal(timeoutErr.timeoutPhase, 'idle');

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
  assert.equal(offlineErr.offline, true);
  assert.match(offlineErr.message, /offline/i);

  const nodeErr = mapFetchErrorToLlmError(new TypeError('fetch failed'), {});
  assert.equal(nodeErr.kind, 'network');
  assert.equal(nodeErr.offline, undefined);
});
