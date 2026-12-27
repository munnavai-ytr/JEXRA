import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyElevenLabsHttpError,
  classifyElevenLabsNetworkError,
} from '../lib/connections/elevenlabs/errors.ts';

const TEST_KEY = 'sk_test_fake_key_998877665544';

test('classifyElevenLabsHttpError classifies invalid key and scrubs secret', () => {
  const info = classifyElevenLabsHttpError({
    status: 401,
    bodyText: JSON.stringify({
      detail: {
        status: 'invalid_api_key',
        message: `Invalid API key ${TEST_KEY}`,
      },
    }),
    apiKey: TEST_KEY,
  });

  assert.equal(info.kind, 'auth');
  assert.equal(info.details.includes(TEST_KEY), false);
  assert.equal(info.userMessage.includes(TEST_KEY), false);
});

test('classifyElevenLabsHttpError extracts missing_permissions and permission name', () => {
  const info = classifyElevenLabsHttpError({
    status: 403,
    bodyText: JSON.stringify({
      detail: {
        status: 'missing_permissions',
        message: 'The key is missing the permission text_to_speech.',
      },
    }),
    apiKey: TEST_KEY,
  });

  assert.equal(info.kind, 'missing_permission');
  assert.equal(info.permissionName, 'text_to_speech');
  assert.match(info.userMessage, /text_to_speech/);
});

test('classifyElevenLabsHttpError classifies quota_exceeded with credit counts', () => {
  const info = classifyElevenLabsHttpError({
    status: 401,
    bodyText: JSON.stringify({
      detail: {
        status: 'quota_exceeded',
        message: 'This request exceeds your quota. You have 42 credits remaining while 350 credits are required.',
      },
    }),
  });

  assert.equal(info.kind, 'quota');
  assert.equal(info.creditsRemaining, 42);
  assert.equal(info.creditsRequired, 350);
  assert.match(info.userMessage, /42 left, 350 needed/);
});

test('classifyElevenLabsHttpError classifies rate, plan_required, server, and too_long', () => {
  const rate = classifyElevenLabsHttpError({ status: 429, bodyText: 'Too many requests', retryAfterMs: 3000 });
  assert.equal(rate.kind, 'rate');
  assert.equal(rate.retryAfterMs, 3000);

  const plan = classifyElevenLabsHttpError({ status: 402, bodyText: 'Upgrade subscription plan required' });
  assert.equal(plan.kind, 'plan_required');

  const srv = classifyElevenLabsHttpError({ status: 503, bodyText: 'Unavailable' });
  assert.equal(srv.kind, 'server');

  const tooLong = classifyElevenLabsHttpError({ status: 400, bodyText: 'max_character_limit exceeded' });
  assert.equal(tooLong.kind, 'too_long');
});

test('classifyElevenLabsNetworkError handles offline, CORS/TypeError, abort, and scrubs key', () => {
  const offline = classifyElevenLabsNetworkError(new TypeError('Failed to fetch'), {
    isOffline: true,
    apiKey: TEST_KEY,
  });
  assert.equal(offline.kind, 'network');

  const cors = classifyElevenLabsNetworkError(new TypeError(`Failed to fetch with ${TEST_KEY}`), {
    isOffline: false,
    apiKey: TEST_KEY,
  });
  assert.equal(cors.kind, 'cors');
  assert.equal(cors.details.includes(TEST_KEY), false);

  const abortErr = new Error('The user aborted a request.');
  abortErr.name = 'AbortError';
  const aborted = classifyElevenLabsNetworkError(abortErr);
  assert.equal(aborted.kind, 'abort');
});
