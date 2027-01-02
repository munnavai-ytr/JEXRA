import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseProviderError,
  parseRetryDelayMs,
  scrub,
} from '../lib/ai/errorParse.ts';

test('scrub removes fake API keys, headers, query secrets, emails, HTML, and long tokens', () => {
  const input = [
    '<b>Auth error</b>',
    'sk-abc1234567890xyzdef',
    'AIzaSyFakeKeyValue123456789',
    'Bearer superSecretTokenValue',
    'https://api.example.com/v1?key=MY_SECRET_QUERY_VAL&ok=1',
    'user@example.com',
    'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    'AbCdEfGhIjKlMnOpQrSt123456',
  ].join(' ');

  const cleaned = scrub(input);
  assert.equal(cleaned.includes('sk-abc123'), false);
  assert.equal(cleaned.includes('AIzaSyFakeKeyValue'), false);
  assert.equal(cleaned.includes('superSecretTokenValue'), false);
  assert.equal(cleaned.includes('MY_SECRET_QUERY_VAL'), false);
  assert.equal(cleaned.includes('user@example.com'), false);
  assert.equal(cleaned.includes('<b>'), false);
  assert.equal(cleaned.includes('a1b2c3d4e5f60718293a4b5c6d7e8f90'), false);
  assert.equal(cleaned.includes('AbCdEfGhIjKlMnOpQrSt123456'), false);
  assert.ok(cleaned.includes('[REDACTED]'));
  assert.ok(cleaned.includes('Auth error'));
});

test('parseRetryDelayMs parses protobuf durations and prose phrases', () => {
  assert.equal(parseRetryDelayMs('38s'), 38_000);
  assert.equal(parseRetryDelayMs('38.5s'), 38_500);
  assert.equal(parseRetryDelayMs('450ms'), 450);
  assert.equal(parseRetryDelayMs('1m30s'), 90_000);
  assert.equal(parseRetryDelayMs('Please retry in 12.2s.'), 12_200);
  assert.equal(parseRetryDelayMs('try again in 5 seconds'), 5_000);
  assert.equal(parseRetryDelayMs('not a delay'), undefined);
});

test('parseProviderError handles OpenAI, Gemini array/object, OpenRouter, Anthropic, generic, HTML, and garbage', () => {
  // OpenAI
  const oai = parseProviderError({
    status: 429,
    bodyText: JSON.stringify({
      error: {
        message: 'Rate limit reached. Try again in 4s.',
        type: 'requests',
        code: 'rate_limit_exceeded',
      },
    }),
  });
  assert.equal(oai.code, 'rate_limit_exceeded');
  assert.equal(oai.retryAfterMs, 4000);
  assert.match(oai.message, /Rate limit reached/);

  // Gemini array with RetryInfo + QuotaFailure (minute)
  const gemMin = parseProviderError({
    status: 429,
    bodyText: JSON.stringify([
      {
        error: {
          code: 429,
          message: 'You exceeded your current quota, please check your plan and billing details. Please retry in 38s.',
          status: 'RESOURCE_EXHAUSTED',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }],
            },
            {
              '@type': 'type.googleapis.com/google.rpc.RetryInfo',
              retryDelay: '38s',
            },
          ],
        },
      },
    ]),
  });
  assert.equal(gemMin.quotaScope, 'minute');
  assert.equal(gemMin.retryAfterMs, 38_000);
  assert.equal(gemMin.code, '429');

  // Gemini object with QuotaFailure (day)
  const gemDay = parseProviderError({
    status: 429,
    bodyText: JSON.stringify({
      error: {
        code: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded.',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel' }],
          },
        ],
      },
    }),
  });
  assert.equal(gemDay.quotaScope, 'day');

  // OpenRouter with metadata.raw + provider_name + free-models-per-day
  const orErr = parseProviderError({
    status: 429,
    bodyText: JSON.stringify({
      error: {
        code: 429,
        message: 'Rate limit exceeded: free-models-per-day',
        metadata: {
          provider_name: 'Google AI Studio',
          raw: JSON.stringify({ error: { message: 'Daily limit reached' } }),
        },
      },
    }),
  });
  assert.equal(orErr.providerName, 'Google AI Studio');
  assert.equal(orErr.quotaScope, 'day');

  // Anthropic
  const anth = parseProviderError({
    status: 529,
    bodyText: JSON.stringify({
      type: 'error',
      error: { type: 'overloaded_error', message: 'Overloaded' },
    }),
  });
  assert.equal(anth.code, 'overloaded_error');
  assert.equal(anth.message, 'Overloaded');

  // Generic FastAPI detail array
  const gen = parseProviderError({
    status: 422,
    bodyText: JSON.stringify({ detail: [{ msg: 'Field required' }, { msg: 'Invalid value' }] }),
  });
  assert.equal(gen.message, 'Field required; Invalid value');

  // HTML 502 page
  const html = parseProviderError({
    status: 502,
    bodyText: '<html><head><title>502 Bad Gateway</title></head><body><h1>nginx</h1></body></html>',
  });
  assert.ok(html.message.includes('502 Bad Gateway'));
  assert.equal(html.message.includes('<html>'), false);

  // Garbage / empty input never throws and clips to <= 300 chars
  const garbage = parseProviderError({ status: 500, bodyText: 'x'.repeat(600) });
  assert.ok(garbage.message.length <= 300);
});
