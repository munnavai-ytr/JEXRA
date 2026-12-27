import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeExpiresAt,
  DEFAULT_EXPIRY_SKEW_MS,
  isExpiringSoon,
  isProductionOrigin,
  nextAction,
  selectMinimumScopes,
} from '../lib/connections/elevenlabs/oauth/tokenPolicy.ts';

test('computeExpiresAt derives timestamp from expiresInSec', () => {
  const now = 1_700_000_000_000;
  assert.equal(computeExpiresAt({ expiresInSec: 3600, now }), now + 3_600_000);
  assert.equal(computeExpiresAt({ expiresInSec: 0, now }), null);
  assert.equal(computeExpiresAt({ expiresInSec: undefined, now }), null);
  assert.equal(computeExpiresAt({ expiresInSec: -10, now }), null);
});

test('isExpiringSoon applies 60s default skew', () => {
  const now = 1_700_000_000_000;
  assert.equal(isExpiringSoon({ expiresAt: null, now }), false);
  assert.equal(isExpiringSoon({ expiresAt: now + DEFAULT_EXPIRY_SKEW_MS + 1, now }), false);
  assert.equal(isExpiringSoon({ expiresAt: now + DEFAULT_EXPIRY_SKEW_MS, now }), true);
  assert.equal(isExpiringSoon({ expiresAt: now - 1000, now }), true);
});

test('nextAction matrix covers apikey and oauth states', () => {
  const now = 1_700_000_000_000;

  // API key always uses directly
  assert.equal(nextAction({ method: 'apikey', apiKey: 'FAKE_key' }, now), 'use');

  // OAuth with no expiry or future expiry
  assert.equal(
    nextAction({ method: 'oauth', accessToken: 'FAKE_a', expiresAt: null }, now),
    'use'
  );
  assert.equal(
    nextAction(
      { method: 'oauth', accessToken: 'FAKE_a', expiresAt: now + 120_000 },
      now
    ),
    'use'
  );

  // OAuth expiring soon with refresh token -> refresh
  assert.equal(
    nextAction(
      {
        method: 'oauth',
        accessToken: 'FAKE_a',
        refreshToken: 'FAKE_r',
        expiresAt: now + 30_000,
      },
      now
    ),
    'refresh'
  );

  // OAuth expiring soon without refresh token -> reconnect
  assert.equal(
    nextAction(
      { method: 'oauth', accessToken: 'FAKE_a', expiresAt: now + 30_000 },
      now
    ),
    'reconnect'
  );
});

test('selectMinimumScopes requires text_to_speech and keeps only advertised read scopes', () => {
  const ok = selectMinimumScopes([
    'text_to_speech',
    'voices:read',
    'models:read',
    'admin',
    'billing:write',
  ]);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.scopes, ['text_to_speech', 'voices:read', 'models:read']);
    assert.equal(ok.scope, 'text_to_speech voices:read models:read');
  }

  const missingTts = selectMinimumScopes(['voices:read', 'models:read']);
  assert.equal(missingTts.ok, false);

  const empty = selectMinimumScopes([]);
  assert.equal(empty.ok, false);
});

test('isProductionOrigin matches exact origin only', () => {
  assert.equal(
    isProductionOrigin('https://jexra-ts.vercel.app', 'https://jexra-ts.vercel.app'),
    true
  );
  assert.equal(
    isProductionOrigin('https://jexra-ts.vercel.app/', 'https://jexra-ts.vercel.app'),
    true
  );
  assert.equal(
    isProductionOrigin('https://jexra-preview.vercel.app', 'https://jexra-ts.vercel.app'),
    false
  );
  assert.equal(
    isProductionOrigin('http://localhost:3000', 'https://jexra-ts.vercel.app'),
    false
  );
});
