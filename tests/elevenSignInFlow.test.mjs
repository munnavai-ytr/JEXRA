import test from 'node:test';
import assert from 'node:assert/strict';
import { saveOAuthStash } from '../lib/connections/oauthStash.ts';
import {
  ELEVENLABS_MCP_DEFAULT_URL,
  ELEVENLABS_UNSUPPORTED_STORAGE_KEY,
} from '../lib/connections/config.ts';
import {
  completeElevenSignIn,
  isOAuthUnsupportedNow,
  startElevenSignIn,
  writeDiscoveryCache,
} from '../lib/connections/elevenlabs/oauth/browser/signIn.ts';
import {
  ensureFreshCredentials,
  loadElevenCredentials,
  resetSingleFlightForTests,
  saveOAuthTokens,
} from '../lib/connections/elevenlabs/oauth/browser/tokenStore.ts';
import { textToSpeechWithTimestamps } from '../lib/connections/elevenlabs/browser/api.ts';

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
  };
}

function createMemoryCookieJar() {
  const map = new Map();
  return {
    read() {
      return Array.from(map.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    },
    write(cookieStr) {
      const segments = cookieStr.split(';').map((s) => s.trim());
      const first = segments[0] || '';
      const eq = first.indexOf('=');
      if (eq === -1) return;
      const name = first.slice(0, eq);
      const value = first.slice(eq + 1);
      const maxAgeSeg = segments.find((s) => s.toLowerCase().startsWith('max-age='));
      const maxAge = maxAgeSeg ? Number(maxAgeSeg.split('=')[1]) : undefined;
      if (maxAge === 0 || value === '') map.delete(name);
      else map.set(name, value);
    },
  };
}

function createMemoryVault(initial = null) {
  let value = initial;
  return {
    get raw() {
      return value;
    },
    async save(plaintext) {
      value = plaintext;
    },
    async read() {
      return value;
    },
    async remove() {
      value = null;
    },
  };
}

function createManualTimers() {
  let nextId = 1;
  const tasks = new Map();
  return {
    setTimeoutFn(fn, ms = 0) {
      const id = nextId++;
      tasks.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn(id) {
      tasks.delete(id);
    },
    flushAll() {
      if (tasks.size === 0) return;
      let minMs = Infinity;
      for (const entry of tasks.values()) {
        if (entry.ms < minMs) minMs = entry.ms;
      }
      const due = [];
      for (const [id, entry] of tasks.entries()) {
        if (entry.ms === minMs) {
          due.push(entry.fn);
          tasks.delete(id);
        }
      }
      for (const fn of due) fn();
    },
  };
}

test('startElevenSignIn sanitizes external returnPath like //evil.com and caches discovery', async () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const cookies = createMemoryCookieJar();
  let assigned = '';

  writeDiscoveryCache(
    {
      mcpUrl: ELEVENLABS_MCP_DEFAULT_URL,
      authorizationEndpoint: 'https://api.us.elevenlabs.io/oauth/authorize',
      tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      scopesSupported: ['text_to_speech', 'voices:read', 'admin'],
    },
    { localStorage: local, now }
  );

  const res = await startElevenSignIn({
    returnPath: '//evil.com/steal',
    localStorage: local,
    sessionStorage: session,
    cookies,
    now,
    isHttps: true,
    assignUrl: (url) => {
      assigned = url;
    },
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.returnPath, '/settings/connected');
    assert.equal(res.scope, 'text_to_speech voices:read');
    assert.equal(assigned, res.authorizeUrl);
    assert.match(assigned, /code_challenge_method=S256/);
  }
});

test('startElevenSignIn handles discovery failure gracefully', async () => {
  const res = await startElevenSignIn({
    returnPath: '/new',
    localStorage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
    cookies: createMemoryCookieJar(),
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.reason, 'discovery_failed');
});

test('completeElevenSignIn success stores tokens, clears stash, and redirects to returnPath', async () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const session = createMemoryStorage();
  const cookies = createMemoryCookieJar();
  const vault = createMemoryVault();

  saveOAuthStash(
    {
      purpose: 'connect',
      returnPath: '/new?project=abc',
      state: 'state_conn_1',
      codeVerifier: 'verifier_conn_1',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra-ts.vercel.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
        scope: 'text_to_speech',
      },
    },
    { localStorage: local, sessionStorage: session, cookies, now, isHttps: true }
  );

  let connectedMeta = null;
  const res = await completeElevenSignIn({
    search: '?code=FAKE_code_1&state=state_conn_1',
    localStorage: local,
    sessionStorage: session,
    cookies,
    vault,
    now: now + 1000,
    isHttps: true,
    onConnected: (m) => {
      connectedMeta = m;
    },
    fetchFn: async (url) => {
      const u = String(url);
      if (u.includes('/oauth/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'FAKE_oat_ok_1',
            refresh_token: 'FAKE_ref_ok_1',
            expires_in: 3600,
            scope: 'text_to_speech',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.endsWith('/v1/models')) {
        return new Response(JSON.stringify([{ model_id: 'eleven_v3', can_do_text_to_speech: true }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('/v2/voices')) {
        return new Response(JSON.stringify({ voices: [{ voice_id: 'v1', name: 'Aria' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.redirectTo, '/new?project=abc');
  assert.ok(connectedMeta);
  assert.equal(cookies.read(), '');
  const loaded = await loadElevenCredentials(vault);
  assert.equal(loaded?.method, 'oauth');
  if (loaded?.method === 'oauth') {
    assert.equal(loaded.accessToken, 'FAKE_oat_ok_1');
    assert.equal(loaded.refreshToken, 'FAKE_ref_ok_1');
  }
});

test('completeElevenSignIn stores nothing and sets 24h flag on 401 capability rejection', async () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const vault = createMemoryVault();

  saveOAuthStash(
    {
      purpose: 'connect',
      returnPath: '/settings/connected',
      state: 'state_401',
      codeVerifier: 'verifier_401',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra-ts.vercel.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
    },
    { localStorage: local, sessionStorage: null, cookies: null, now, isHttps: true }
  );

  const res = await completeElevenSignIn({
    search: '?code=FAKE_code_401&state=state_401',
    localStorage: local,
    sessionStorage: null,
    cookies: null,
    vault,
    now: now + 500,
    fetchFn: async (url) => {
      if (String(url).includes('/oauth/token')) {
        return new Response(JSON.stringify({ access_token: 'FAKE_oat_401' }), { status: 200 });
      }
      return new Response('Unauthorized', { status: 401 });
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.redirectTo, '/settings/connected?oauth=unsupported');
  assert.equal(vault.raw, null);
  assert.equal(isOAuthUnsupportedNow({ localStorage: local, now: now + 1000 }), true);
  assert.ok(local.getItem(ELEVENLABS_UNSUPPORTED_STORAGE_KEY));
});

test('completeElevenSignIn timeout does NOT set 24h unsupported flag', async () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();
  const vault = createMemoryVault();
  const timers = createManualTimers();

  saveOAuthStash(
    {
      purpose: 'connect',
      returnPath: '/settings/connected',
      state: 'state_to',
      codeVerifier: 'verifier_to',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra-ts.vercel.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
    },
    { localStorage: local, sessionStorage: null, cookies: null, now, isHttps: true }
  );

  let enteredCapCheck = false;
  const promise = completeElevenSignIn({
    search: '?code=FAKE_code_to&state=state_to',
    localStorage: local,
    sessionStorage: null,
    cookies: null,
    vault,
    now: now + 500,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    fetchFn: async (url, init) => {
      if (String(url).includes('/oauth/token')) {
        return new Response(JSON.stringify({ access_token: 'FAKE_oat_to' }), { status: 200 });
      }
      enteredCapCheck = true;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError'))
        );
      });
    },
  });

  for (let i = 0; i < 60 && !enteredCapCheck; i += 1) {
    await Promise.resolve();
  }
  assert.equal(enteredCapCheck, true);
  timers.flushAll();

  const res = await promise;
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'network');
  assert.equal(res.redirectTo, '/settings/connected?oauth=network');
  assert.equal(vault.raw, null);
  assert.equal(isOAuthUnsupportedNow({ localStorage: local, now: now + 1000 }), false);
});

test('completeElevenSignIn handles cancelled, state mismatch, and expired stash', async () => {
  const now = 1_700_000_000_000;
  const local = createMemoryStorage();

  const cancelled = await completeElevenSignIn({
    search: '?error=access_denied&state=s1',
    localStorage: local,
    now,
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.reason, 'cancelled');
  assert.equal(cancelled.redirectTo, '/settings/connected?oauth=cancelled');

  saveOAuthStash(
    {
      purpose: 'connect',
      state: 'expected_s',
      codeVerifier: 'ver_s',
      config: { mcpUrl: 'https://mcp.elevenlabs.io/mcp', clientId: 'c' },
    },
    { localStorage: local, now }
  );

  const mismatch = await completeElevenSignIn({
    search: '?code=FAKE_c&state=wrong_s',
    localStorage: local,
    now: now + 1000,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, 'state_mismatch');

  const expired = await completeElevenSignIn({
    search: '?code=FAKE_c&state=expected_s',
    localStorage: local,
    now: now + 11 * 60_000,
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, 'stash_expired');
});

test('ensureFreshCredentials single-flights concurrent refreshes and keeps rotated refresh token', async () => {
  resetSingleFlightForTests();
  const now = 1_700_000_000_000;
  const vault = createMemoryVault();
  await saveOAuthTokens(
    {
      accessToken: 'FAKE_old_access',
      refreshToken: 'FAKE_old_refresh',
      expiresAt: now + 10_000, // inside 60s skew
      scope: 'text_to_speech',
      tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
    },
    vault
  );

  let refreshCalls = 0;
  const fetchFn = async () => {
    refreshCalls += 1;
    return new Response(
      JSON.stringify({
        access_token: 'FAKE_new_access',
        refresh_token: 'FAKE_rotated_refresh',
        expires_in: 3600,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const [r1, r2] = await Promise.all([
    ensureFreshCredentials({ vault, fetchFn, nowFn: () => now }),
    ensureFreshCredentials({ vault, fetchFn, nowFn: () => now }),
  ]);

  assert.equal(refreshCalls, 1);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  const stored = await loadElevenCredentials(vault);
  assert.equal(stored?.method, 'oauth');
  if (stored?.method === 'oauth') {
    assert.equal(stored.accessToken, 'FAKE_new_access');
    assert.equal(stored.refreshToken, 'FAKE_rotated_refresh');
  }
});

test('ensureFreshCredentials wipes tokens and marks needs_reconnect on invalid_grant', async () => {
  resetSingleFlightForTests();
  const now = 1_700_000_000_000;
  const vault = createMemoryVault();
  await saveOAuthTokens(
    {
      accessToken: 'FAKE_old_access_ig',
      refreshToken: 'FAKE_old_refresh_ig',
      expiresAt: now - 5_000,
      tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
    },
    vault
  );

  let reconnectCalled = false;
  const res = await ensureFreshCredentials({
    vault,
    nowFn: () => now,
    onNeedsReconnect: () => {
      reconnectCalled = true;
    },
    fetchFn: async () =>
      new Response(JSON.stringify({ error: 'invalid_grant' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
  });

  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.reason, 'needs_reconnect');
  assert.equal(reconnectCalled, true);
  assert.equal(vault.raw, null);
});

test('textToSpeechWithTimestamps retries once on 401 after OAuth refresh and never retries 500 or 400', async () => {
  const origFetch = globalThis.fetch;
  try {
    let calls401 = 0;
    let refreshCount = 0;
    globalThis.fetch = async (_url, init) => {
      calls401 += 1;
      const auth = init?.headers?.Authorization;
      if (auth === 'Bearer FAKE_expired_tts_tok') {
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response(
        JSON.stringify({
          audio_base64: 'SGVsbG8=',
          alignment: {
            characters: ['H'],
            character_start_times_seconds: [0],
            character_end_times_seconds: [0.1],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const ok = await textToSpeechWithTimestamps(
      { method: 'oauth', accessToken: 'FAKE_expired_tts_tok', expiresAt: null },
      { voiceId: 'v1', text: 'Hi', modelId: 'eleven_v3' },
      {
        onUnauthorizedRefresh: async () => {
          refreshCount += 1;
          return { method: 'oauth', accessToken: 'FAKE_fresh_tts_tok', expiresAt: null };
        },
      }
    );
    assert.equal(calls401, 2);
    assert.equal(refreshCount, 1);
    assert.ok(ok.audioBlob.size > 0);

    // 500 must NEVER retry
    let calls500 = 0;
    globalThis.fetch = async () => {
      calls500 += 1;
      return new Response('Server error', { status: 500 });
    };
    await assert.rejects(() =>
      textToSpeechWithTimestamps(
        { method: 'oauth', accessToken: 'FAKE_fresh_tts_tok', expiresAt: null },
        { voiceId: 'v1', text: 'Hi', modelId: 'eleven_v3' },
        {
          onUnauthorizedRefresh: async () => {
            throw new Error('should not refresh on 500');
          },
        }
      )
    );
    assert.equal(calls500, 1);

    // 400 must NEVER retry
    let calls400 = 0;
    globalThis.fetch = async () => {
      calls400 += 1;
      return new Response('Bad request', { status: 400 });
    };
    await assert.rejects(() =>
      textToSpeechWithTimestamps(
        { method: 'oauth', accessToken: 'FAKE_fresh_tts_tok', expiresAt: null },
        { voiceId: 'v1', text: 'Hi', modelId: 'eleven_v3' },
        {
          onUnauthorizedRefresh: async () => {
            throw new Error('should not refresh on 400');
          },
        }
      )
    );
    assert.equal(calls400, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});
