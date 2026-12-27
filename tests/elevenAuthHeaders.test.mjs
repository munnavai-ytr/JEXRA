import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuthHeaders,
  extractCredentialSecret,
  normalizeCredentials,
} from '../lib/connections/elevenlabs/authHeaders.ts';
import { listModels } from '../lib/connections/elevenlabs/browser/api.ts';

test('buildAuthHeaders sends xi-api-key for apikey and Authorization Bearer for oauth', () => {
  assert.deepEqual(buildAuthHeaders({ method: 'apikey', apiKey: 'FAKE_xi_key_1234' }), {
    'xi-api-key': 'FAKE_xi_key_1234',
  });
  assert.deepEqual(
    buildAuthHeaders({ method: 'oauth', accessToken: 'FAKE_bearer_tok_5678', expiresAt: null }),
    {
      Authorization: 'Bearer FAKE_bearer_tok_5678',
    }
  );
});

test('normalizeCredentials and extractCredentialSecret handle strings and union objects', () => {
  const fromStr = normalizeCredentials('  FAKE_legacy_key_999  ');
  assert.deepEqual(fromStr, { method: 'apikey', apiKey: 'FAKE_legacy_key_999' });
  assert.equal(extractCredentialSecret(fromStr), 'FAKE_legacy_key_999');

  const oauthCreds = { method: 'oauth', accessToken: 'FAKE_oat_secret_444', expiresAt: null };
  assert.equal(extractCredentialSecret(oauthCreds), 'FAKE_oat_secret_444');
});

test('listModels never leaks Bearer token in thrown ConnectionError', async () => {
  const bearer = 'FAKE_oat_never_leak_token_8888';
  let sentAuth = '';

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const h = init?.headers || {};
    sentAuth = h.Authorization || '';
    return new Response(
      JSON.stringify({ detail: { message: `Invalid token Bearer ${bearer}` } }),
      { status: 401, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    await assert.rejects(
      () => listModels({ method: 'oauth', accessToken: bearer, expiresAt: null }),
      (err) => {
        const combined = `${err.message} ${err.userMessage || ''} ${err.details || ''}`;
        assert.equal(combined.includes(bearer), false, 'Bearer token leaked in error');
        return true;
      }
    );
    assert.equal(sentAuth, `Bearer ${bearer}`);
  } finally {
    globalThis.fetch = origFetch;
  }
});
