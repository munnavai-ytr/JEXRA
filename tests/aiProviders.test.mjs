import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CUSTOM_PROVIDER_ID,
  filterProviders,
  PROVIDERS,
  validateCustomBaseUrl,
} from '../lib/ai/providers.ts';

test('validateCustomBaseUrl enforces https, localhost exception, no creds, suffix stripping, max length', () => {
  const cases = [
    { input: 'https://example.com/v1', ok: true, url: 'https://example.com/v1' },
    { input: 'https://example.com/v1/', ok: true, url: 'https://example.com/v1' },
    { input: 'https://example.com/v1/chat/completions', ok: true, url: 'https://example.com/v1' },
    { input: 'https://example.com/v1/chat/completions/', ok: true, url: 'https://example.com/v1' },
    { input: 'http://localhost:11434/v1/', ok: true, url: 'http://localhost:11434/v1' },
    { input: 'http://127.0.0.1:8080/v1', ok: true, url: 'http://127.0.0.1:8080/v1' },
    { input: 'http://example.com/v1', ok: false },
    { input: 'ftp://example.com/v1', ok: false },
    { input: 'https://user:pass@example.com/v1', ok: false },
    { input: 'https://example.com/v1?key=abc', ok: false },
    { input: 'https://example.com/v1#frag', ok: false },
    { input: 'not-a-url', ok: false },
    { input: '   ', ok: false },
    { input: `https://example.com/${'a'.repeat(190)}`, ok: false },
  ];

  for (const tc of cases) {
    const res = validateCustomBaseUrl(tc.input);
    assert.equal(res.ok, tc.ok, `input=${tc.input}`);
    if (tc.ok) {
      assert.equal(res.url, tc.url);
    }
  }
});

test('filterProviders searches name, id, and host case-insensitively and keeps Custom last', () => {
  const all = filterProviders('');
  assert.equal(all.length, PROVIDERS.length);
  assert.equal(all[all.length - 1].id, CUSTOM_PROVIDER_ID);

  assert.deepEqual(
    filterProviders('OPENROUTER').map((p) => p.id),
    ['openrouter']
  );
  assert.deepEqual(
    filterProviders('googleapis').map((p) => p.id),
    ['gemini']
  );
  assert.deepEqual(
    filterProviders('grok').map((p) => p.id),
    []
  );
  assert.deepEqual(
    filterProviders('api.x.ai').map((p) => p.id),
    ['xai']
  );
});
