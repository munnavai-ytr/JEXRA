import test from 'node:test';
import assert from 'node:assert/strict';

import { mapLlmErrorToMessage } from '../lib/story/errors.ts';

const ALL_KINDS = [
  'auth',
  'credits',
  'rate',
  'network',
  'timeout',
  'model',
  'truncated',
  'parse',
  'abort',
  'server',
  'empty',
  'unknown',
];

test('mapLlmErrorToMessage maps every error kind to a non-empty user message', () => {
  for (const kind of ALL_KINDS) {
    const mapped = mapLlmErrorToMessage(kind);
    assert.equal(typeof mapped.title, 'string');
    assert.ok(mapped.title.trim().length > 0, `Missing title for ${kind}`);
    assert.equal(typeof mapped.message, 'string');
    assert.ok(mapped.message.trim().length > 0, `Missing message for ${kind}`);
    assert.equal(mapped.cancelled, kind === 'abort');
  }
});

test('mapLlmErrorToMessage never leaks API key strings across all error kinds', () => {
  const fakeKey = 'sk-or-v1-TESTKEY';
  const leakyDetail = `Upstream failed with Authorization: Bearer ${fakeKey} and sk-or-v1-OTHERKEY999`;

  for (const kind of ALL_KINDS) {
    const mapped = mapLlmErrorToMessage(kind, {
      detail: leakyDetail,
      key: fakeKey,
    });
    assert.ok(
      !mapped.title.includes(fakeKey),
      `Title leaked fake key for ${kind}`
    );
    assert.ok(
      !mapped.message.includes(fakeKey),
      `Message leaked fake key for ${kind}`
    );
    assert.ok(
      !mapped.message.includes('sk-or-v1-'),
      `Message leaked key prefix for ${kind}`
    );
  }
});
