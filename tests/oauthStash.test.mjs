import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearOAuthStash,
  loadOAuthStash,
  OAUTH_STASH_COOKIE_NAME,
  OAUTH_STASH_LAST_KEY,
  OAUTH_STASH_PREFIX,
  saveOAuthStash,
} from '../lib/connections/oauthStash.ts';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

function createMemoryCookieJar() {
  const map = new Map();
  const writes = [];
  return {
    writes,
    read() {
      return Array.from(map.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    },
    write(cookieStr) {
      writes.push(cookieStr);
      const segments = cookieStr.split(';').map((s) => s.trim());
      const first = segments[0] || '';
      const eq = first.indexOf('=');
      if (eq === -1) return;
      const name = first.slice(0, eq);
      const value = first.slice(eq + 1);
      const maxAgeSeg = segments.find((s) => s.toLowerCase().startsWith('max-age='));
      const maxAge = maxAgeSeg ? Number(maxAgeSeg.split('=')[1]) : undefined;
      if (maxAge === 0 || value === '') {
        map.delete(name);
      } else {
        map.set(name, value);
      }
    },
  };
}

const SAMPLE_CONFIG = {
  mcpUrl: 'https://mcp.elevenlabs.io/mcp',
  clientId: 'https://jexra.app/oauth/jexra-client.json',
  redirectUri: 'https://jexra.app/oauth/callback',
  tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
  resource: 'https://mcp.elevenlabs.io/mcp',
  scope: 'text_to_speech',
};

test('saveOAuthStash and loadOAuthStash round trip from each store alone', () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  const saved = saveOAuthStash(
    {
      state: 'state_roundtrip_1234',
      codeVerifier: 'verifier_roundtrip_5678',
      config: SAMPLE_CONFIG,
      priorSteps: [
        { step: 1, title: '1. MCP probe', status: 'pass', summary: 'PRM ok', details: ['200 OK'] },
        { step: 2, title: '2. AS metadata', status: 'pass', summary: 'CIMD ok', details: ['true'] },
      ],
    },
    { localStorage: local, sessionStorage: session, cookies, now, isHttps: true }
  );

  assert.equal(saved.ok, true);
  assert.deepEqual(saved.wrote, { local: true, session: true, cookie: true });

  // 1) localStorage only
  const fromLocal = loadOAuthStash({
    state: 'state_roundtrip_1234',
    localStorage: local,
    sessionStorage: createMemoryStorage(),
    cookies: createMemoryCookieJar(),
    now: now + 1000,
  });
  assert.equal(fromLocal.ok, true);
  assert.equal(fromLocal.source, 'local');
  assert.equal(fromLocal.stash.codeVerifier, 'verifier_roundtrip_5678');
  assert.equal(fromLocal.stash.config.tokenEndpoint, SAMPLE_CONFIG.tokenEndpoint);
  assert.equal(fromLocal.stash.priorSteps.length, 2);

  // 2) sessionStorage only
  const fromSession = loadOAuthStash({
    state: 'state_roundtrip_1234',
    localStorage: createMemoryStorage(),
    sessionStorage: session,
    cookies: createMemoryCookieJar(),
    now: now + 1000,
  });
  assert.equal(fromSession.ok, true);
  assert.equal(fromSession.source, 'session');
  assert.equal(fromSession.stash.codeVerifier, 'verifier_roundtrip_5678');

  // 3) cookie only
  const fromCookie = loadOAuthStash({
    state: 'state_roundtrip_1234',
    localStorage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
    cookies,
    now: now + 1000,
  });
  assert.equal(fromCookie.ok, true);
  assert.equal(fromCookie.source, 'cookie');
  assert.equal(fromCookie.stash.codeVerifier, 'verifier_roundtrip_5678');
  assert.equal(fromCookie.stash.priorSteps.length, 0);

  // 4) nothing survives
  const fromNone = loadOAuthStash({
    state: 'state_roundtrip_1234',
    localStorage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
    cookies: createMemoryCookieJar(),
    now: now + 1000,
  });
  assert.deepEqual(fromNone, { ok: false, reason: 'missing' });
});

test('loadOAuthStash enforces 10-minute expiry across all stores', () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      state: 'state_ttl_1',
      codeVerifier: 'verifier_ttl_1',
      config: SAMPLE_CONFIG,
    },
    { localStorage: local, sessionStorage: session, cookies, now, isHttps: true }
  );

  const after10m = now + 10 * 60_000 + 1;
  assert.deepEqual(
    loadOAuthStash({
      state: 'state_ttl_1',
      localStorage: local,
      sessionStorage: createMemoryStorage(),
      cookies: createMemoryCookieJar(),
      now: after10m,
    }),
    { ok: false, reason: 'expired' }
  );
  assert.deepEqual(
    loadOAuthStash({
      state: 'state_ttl_1',
      localStorage: createMemoryStorage(),
      sessionStorage: createMemoryStorage(),
      cookies,
      now: after10m,
    }),
    { ok: false, reason: 'expired' }
  );
});

test('loadOAuthStash rejects state mismatch for both web storage and cookie', () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      state: 'expected_state_111',
      codeVerifier: 'verifier_111',
      config: SAMPLE_CONFIG,
    },
    { localStorage: local, sessionStorage: null, cookies, now, isHttps: true }
  );

  assert.deepEqual(
    loadOAuthStash({
      state: 'wrong_state_999',
      localStorage: local,
      sessionStorage: null,
      cookies: createMemoryCookieJar(),
      now: now + 500,
    }),
    { ok: false, reason: 'mismatch' }
  );

  assert.deepEqual(
    loadOAuthStash({
      state: 'wrong_state_999',
      localStorage: createMemoryStorage(),
      sessionStorage: null,
      cookies,
      now: now + 500,
    }),
    { ok: false, reason: 'mismatch' }
  );
});

test('clearOAuthStash enforces single-use, expires cookie, and prunes stale entries', () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage({
    [`${OAUTH_STASH_PREFIX}stale_old`]: JSON.stringify({
      v: 1,
      exp: now - 1000,
      state: 'stale_old',
      codeVerifier: 'old_ver',
      config: { mcpUrl: '', clientId: '' },
      priorSteps: [],
    }),
  });
  const session = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      state: 'single_use_state',
      codeVerifier: 'single_use_verifier',
      config: SAMPLE_CONFIG,
    },
    { localStorage: local, sessionStorage: session, cookies, now, isHttps: true }
  );

  // Stale entry pruned on save
  assert.equal(local.getItem(`${OAUTH_STASH_PREFIX}stale_old`), null);

  clearOAuthStash('single_use_state', {
    localStorage: local,
    sessionStorage: session,
    cookies,
    now: now + 1000,
    isHttps: true,
  });

  // Second load fails across every store
  const reloaded = loadOAuthStash({
    state: 'single_use_state',
    localStorage: local,
    sessionStorage: session,
    cookies,
    now: now + 1000,
  });
  assert.deepEqual(reloaded, { ok: false, reason: 'missing' });
  assert.equal(local.getItem(OAUTH_STASH_LAST_KEY), null);
  assert.match(cookies.writes.at(-1) || '', new RegExp(`^${OAUTH_STASH_COOKIE_NAME}=;.*Max-Age=0`));
});

test('stash and compact cookie never store authorization codes or tokens', () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  const fakeCode = 'FAKE_AUTH_CODE_NEVER_STORE';
  const fakeAccessToken = 'FAKE_ACCESS_TOKEN_NEVER_STORE';
  const fakeRefreshToken = 'FAKE_REFRESH_TOKEN_NEVER_STORE';
  const fakeApiKey = 'FAKE_sk_1234567890abcdef12345678';

  const maliciousPayload = {
    state: 'state_clean_1',
    codeVerifier: 'verifier_clean_1',
    config: SAMPLE_CONFIG,
    code: fakeCode,
    accessToken: fakeAccessToken,
    access_token: fakeAccessToken,
    refresh_token: fakeRefreshToken,
    priorSteps: [
      {
        step: 1,
        title: '1. MCP probe',
        status: 'pass',
        summary: `Bearer ${fakeAccessToken}`,
        details: [`token=${fakeApiKey}`, `state_clean_1`, `verifier_clean_1`],
      },
      {
        step: 4,
        title: '4. Should be stripped',
        status: 'pass',
        summary: fakeAccessToken,
        details: [fakeCode],
      },
    ],
  };

  saveOAuthStash(maliciousPayload, {
    localStorage: local,
    sessionStorage: session,
    cookies,
    now,
    isHttps: true,
  });

  const combined =
    JSON.stringify(local.dump()) +
    JSON.stringify(session.dump()) +
    cookies.read() +
    cookies.writes.join('\n');

  for (const forbidden of [fakeCode, fakeAccessToken, fakeRefreshToken, fakeApiKey]) {
    assert.equal(combined.includes(forbidden), false, `stash leaked ${forbidden}`);
  }
  // Verify Step >= 3 was excluded from priorSteps
  assert.equal(combined.includes('Should be stripped'), false);
});

test('compact cookie stays under 1 KB with a 128-char verifier and sets required flags', () => {
  const now = 1_700_000_000_000;
  const cookies = createMemoryCookieJar();
  const longVerifier = 'V'.repeat(128);
  const longState = 'S'.repeat(64);

  const saved = saveOAuthStash(
    {
      state: longState,
      codeVerifier: longVerifier,
      config: SAMPLE_CONFIG,
      priorSteps: [
        {
          step: 1,
          title: '1. Big step',
          status: 'pass',
          summary: 'A'.repeat(2000),
          details: ['B'.repeat(2000)],
        },
      ],
    },
    { localStorage: null, sessionStorage: null, cookies, now, isHttps: true }
  );

  assert.equal(saved.wrote.cookie, true);
  assert.equal(saved.cookieBytes < 1024, true, `cookie too large: ${saved.cookieBytes}`);
  const header = cookies.writes[0];
  assert.match(header, new RegExp(`^${OAUTH_STASH_COOKIE_NAME}=`));
  assert.match(header, /;\s*Path=\/oauth\b/);
  assert.match(header, /;\s*Max-Age=600\b/);
  assert.match(header, /;\s*SameSite=Lax\b/);
  assert.match(header, /;\s*Secure$/);
});

test('oauthStash round-trips purpose and sanitized returnPath and rejects unknown purpose', () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      purpose: 'connect',
      returnPath: '/new?project=123',
      state: 'st_purpose_1',
      codeVerifier: 'ver_purpose_1',
      config: SAMPLE_CONFIG,
    },
    { localStorage: local, sessionStorage: null, cookies, now, isHttps: true }
  );

  const fromLocal = loadOAuthStash({
    state: 'st_purpose_1',
    localStorage: local,
    sessionStorage: null,
    cookies: createMemoryCookieJar(),
    now: now + 500,
  });
  assert.equal(fromLocal.ok, true);
  if (fromLocal.ok) {
    assert.equal(fromLocal.stash.purpose, 'connect');
    assert.equal(fromLocal.stash.returnPath, '/new?project=123');
  }

  const fromCookie = loadOAuthStash({
    state: 'st_purpose_1',
    localStorage: createMemoryStorage(),
    sessionStorage: null,
    cookies,
    now: now + 500,
  });
  assert.equal(fromCookie.ok, true);
  if (fromCookie.ok) {
    assert.equal(fromCookie.stash.purpose, 'connect');
    assert.equal(fromCookie.stash.returnPath, '/new?project=123');
  }

  // Tampered/unknown purpose must be rejected on load
  const key = `${OAUTH_STASH_PREFIX}st_purpose_1`;
  const tampered = JSON.parse(local.getItem(key));
  tampered.purpose = 'unknown_evil_purpose';
  local.setItem(key, JSON.stringify(tampered));

  const rejected = loadOAuthStash({
    state: 'st_purpose_1',
    localStorage: local,
    sessionStorage: null,
    cookies: createMemoryCookieJar(),
    now: now + 500,
  });
  assert.equal(rejected.ok, false);
});

