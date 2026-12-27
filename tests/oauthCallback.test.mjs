import test from 'node:test';
import assert from 'node:assert/strict';
import {
  completeOAuthCallback,
  runStep6TinyVoiceTest,
} from '../lib/connections/elevenlabs/browser/oauthTest.ts';
import {
  OAUTH_REPORT_STORAGE_KEY,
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

const TEST_DIAGNOSTICS = {
  displayMode: 'browser',
  stashSource: 'local',
  cookiesEnabled: true,
  localStorageAvailable: true,
  sessionStorageAvailable: true,
  origin: 'https://jexra.app',
  referrerHost: 'elevenlabs.io',
  userAgentFamily: 'Chrome',
};

test('completeOAuthCallback rejects state mismatch without calling token endpoint', async () => {
  const now = 1_700_000_000_000;
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      state: 'expected_state_value_999',
      codeVerifier: 'secret_verifier_value_111',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://example.com/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
    },
    { localStorage, sessionStorage, cookies, now, isHttps: true }
  );

  let fetchCalls = 0;
  const res = await completeOAuthCallback({
    search: '?code=secret_auth_code_777&state=wrong_state_value_000',
    localStorage,
    sessionStorage,
    cookies,
    now: now + 1000,
    isHttps: true,
    diagnostics: { ...TEST_DIAGNOSTICS, stashSource: 'none' },
    fetchFn: async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called');
    },
  });

  assert.equal(fetchCalls, 0);
  assert.equal(res.accessToken, undefined);
  assert.equal(res.steps.length, 1);
  assert.equal(res.steps[0].step, 3);
  assert.equal(res.steps[0].status, 'fail');
  assert.equal(res.reportText.includes('secret_auth_code_777'), false);
  assert.equal(res.reportText.includes('expected_state_value_999'), false);
  assert.equal(res.reportText.includes('wrong_state_value_000'), false);
  assert.equal(res.steps[0].summary.toLowerCase().includes('sessionstorage'), false);
  assert.equal((res.errorBanner || '').toLowerCase().includes('sessionstorage'), false);
});

test('completeOAuthCallback handles access_denied error param cleanly', async () => {
  const now = 1_700_000_000_000;
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      state: 'expected_state_abc',
      codeVerifier: 'verifier_abc',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://example.com/oauth/jexra-client.json',
      },
    },
    { localStorage, sessionStorage, cookies, now, isHttps: true }
  );

  const res = await completeOAuthCallback({
    search: '?error=access_denied&error_description=User+cancelled+consent&state=expected_state_abc',
    localStorage,
    sessionStorage,
    cookies,
    now: now + 1000,
    isHttps: true,
    diagnostics: { ...TEST_DIAGNOSTICS, stashSource: 'none' },
    fetchFn: async () => {
      throw new Error('fetch should not be called');
    },
  });

  assert.equal(res.accessToken, undefined);
  assert.equal(res.steps[0].step, 3);
  assert.equal(res.steps[0].status, 'fail');
  assert.match(res.errorBanner || '', /access_denied/);
});

test('completeOAuthCallback shows calm message without sessionStorage when no stash survives', async () => {
  const resNull = await completeOAuthCallback({
    search: '?code=auth_code_1234&state=state_1234',
    localStorage: null,
    sessionStorage: null,
    cookies: null,
    diagnostics: { ...TEST_DIAGNOSTICS, stashSource: 'none' },
  });
  assert.equal(resNull.steps[0].step, 3);
  assert.equal(resNull.steps[0].status, 'fail');
  assert.equal(resNull.accessToken, undefined);
  assert.match(resNull.steps[0].summary, /different window/i);
  assert.equal(resNull.steps[0].summary.toLowerCase().includes('sessionstorage'), false);
  assert.equal(
    resNull.steps[0].details.join('\n').toLowerCase().includes('sessionstorage'),
    false
  );

  const resEmpty = await completeOAuthCallback({
    search: '?code=auth_code_1234&state=state_1234',
    localStorage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
    cookies: createMemoryCookieJar(),
    diagnostics: { ...TEST_DIAGNOSTICS, stashSource: 'none' },
  });
  assert.equal(resEmpty.steps[0].status, 'fail');
  assert.equal((resEmpty.errorBanner || '').toLowerCase().includes('sessionstorage'), false);
});

test('completeOAuthCallback merges prior steps, runs steps 4 & 5, holds token only in memory, and scrubs storage/report', async () => {
  const now = 1_700_000_000_000;
  const CODE = 'secret_code_xyz9876';
  const STATE = 'secret_state_abc1234';
  const VERIFIER = 'secret_verifier_qrs5678';
  const TOKEN = 'FAKE_oat_secret_token_9988776655';

  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      state: STATE,
      codeVerifier: VERIFIER,
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
      priorSteps: [
        { step: 1, title: '1. MCP probe', status: 'pass', summary: 'PRM ok', details: ['HTTP 401 -> PRM 200'] },
        { step: 2, title: '2. AS Metadata', status: 'pass', summary: 'CIMD ok', details: ['CIMD: true'] },
      ],
    },
    { localStorage, sessionStorage, cookies, now, isHttps: true }
  );

  const fetchFn = async (url, init) => {
    const u = String(url);
    if (u.includes('/oauth/token')) {
      return new Response(
        JSON.stringify({
          access_token: TOKEN,
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'text_to_speech',
          refresh_token: 'FAKE_refresh_secret_1234',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('mcp.elevenlabs.io')) {
      const body = JSON.parse(String(init?.body || '{}'));
      if (body.method === 'initialize') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: { serverInfo: { name: 'ElevenLabs MCP', version: '2.1.0' } },
          }),
          { status: 200, headers: { 'Mcp-Session-Id': 'sess_1' } }
        );
      }
      if (body.method === 'tools/list') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            result: {
              tools: [
                { name: 'text_to_speech', description: 'Convert text to speech audio' },
                { name: 'search_voices', description: 'Search available voices' },
              ],
            },
          }),
          { status: 200 }
        );
      }
    }
    if (u.endsWith('/v1/models')) {
      return new Response(JSON.stringify([{ model_id: 'eleven_v3' }]), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const result = await completeOAuthCallback({
    search: `?code=${CODE}&state=${STATE}`,
    localStorage,
    sessionStorage,
    cookies,
    now: now + 2000,
    isHttps: true,
    diagnostics: TEST_DIAGNOSTICS,
    fetchFn,
  });

  assert.equal(result.accessToken, TOKEN);
  assert.equal(result.stashSource, 'local');
  assert.deepEqual(
    result.steps.map((s) => s.step),
    [1, 2, 3, 4, 5]
  );
  assert.equal(result.steps.every((s) => s.status === 'pass'), true);

  const step5Joined = result.steps[4].details.join('\n');
  assert.match(step5Joined, /ElevenLabs MCP/);
  assert.match(step5Joined, /text_to_speech/);
  assert.match(step5Joined, /REST \/v1\/models succeeded \(1 models returned/);

  const serializedStorage =
    JSON.stringify(localStorage.dump()) +
    JSON.stringify(sessionStorage.dump()) +
    cookies.read();
  for (const secret of [CODE, STATE, VERIFIER, TOKEN, 'FAKE_refresh_secret_1234']) {
    assert.equal(serializedStorage.includes(secret), false, `storage leaked ${secret}`);
    assert.equal(result.reportText.includes(secret), false, `report leaked ${secret}`);
  }
  assert.ok(localStorage.getItem(OAUTH_REPORT_STORAGE_KEY));
  assert.ok(sessionStorage.getItem(OAUTH_REPORT_STORAGE_KEY));
});

test('completeOAuthCallback recovers from cookie only, rediscovers token_endpoint, and clears single-use cookie', async () => {
  const now = 1_700_000_000_000;
  const CODE = 'FAKE_cookie_code_3333';
  const STATE = 'FAKE_cookie_state_4444';
  const VERIFIER = 'FAKE_cookie_verifier_5555'.repeat(3);
  const TOKEN = 'FAKE_cookie_access_tok_6666';

  // Only cookie survives; localStorage and sessionStorage start completely empty on return
  const cookies = createMemoryCookieJar();
  saveOAuthStash(
    {
      state: STATE,
      codeVerifier: VERIFIER,
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
      priorSteps: [
        { step: 1, title: '1. MCP probe', status: 'pass', summary: 'PRM ok', details: ['200 OK'] },
      ],
    },
    { localStorage: null, sessionStorage: null, cookies, now, isHttps: true }
  );

  const returnLocal = createMemoryStorage();
  const returnSession = createMemoryStorage();
  let exchangedVerifier = '';

  const fetchFn = async (url, init) => {
    const u = String(url);
    if (u === 'https://mcp.elevenlabs.io/mcp' && !init?.headers?.Authorization) {
      return new Response('Unauthorized', {
        status: 401,
        headers: {
          'WWW-Authenticate':
            'Bearer resource_metadata="https://mcp.elevenlabs.io/.well-known/oauth-protected-resource"',
        },
      });
    }
    if (u.includes('oauth-protected-resource')) {
      return new Response(
        JSON.stringify({
          resource: 'https://mcp.elevenlabs.io/mcp',
          authorization_servers: ['https://api.us.elevenlabs.io'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('oauth-authorization-server')) {
      return new Response(
        JSON.stringify({
          issuer: 'https://api.us.elevenlabs.io',
          authorization_endpoint: 'https://api.us.elevenlabs.io/oauth/authorize',
          token_endpoint: 'https://api.us.elevenlabs.io/oauth/token',
          code_challenge_methods_supported: ['S256'],
          scopes_supported: ['text_to_speech'],
          client_id_metadata_document_supported: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/oauth/token')) {
      const form = new URLSearchParams(String(init?.body || ''));
      exchangedVerifier = form.get('code_verifier') || '';
      return new Response(
        JSON.stringify({
          access_token: TOKEN,
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'text_to_speech',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('mcp.elevenlabs.io')) {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [] } }),
        { status: 200 }
      );
    }
    if (u.endsWith('/v1/models')) {
      return new Response(JSON.stringify([{ model_id: 'eleven_v3' }]), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const res = await completeOAuthCallback({
    search: `?code=${CODE}&state=${STATE}`,
    localStorage: returnLocal,
    sessionStorage: returnSession,
    cookies,
    now: now + 3000,
    isHttps: true,
    fetchFn,
  });

  assert.equal(res.stashSource, 'cookie');
  assert.equal(exchangedVerifier, VERIFIER);
  assert.equal(res.accessToken, TOKEN);
  assert.deepEqual(
    res.steps.map((s) => s.step),
    [3, 4, 5]
  );
  assert.equal(res.steps.every((s) => s.status === 'pass'), true);
  assert.match(res.steps[0].details.join('\n'), /PKCE state restored from: cookie/);
  assert.match(res.steps[0].details.join('\n'), /Steps 1–2 not carried over/);
  assert.match(res.steps[0].details.join('\n'), /token_endpoint rediscovered from metadata/);

  // Single-use: cookie is cleared so a replay fails
  assert.equal(cookies.read(), '');
  const replay = await completeOAuthCallback({
    search: `?code=${CODE}&state=${STATE}`,
    localStorage: returnLocal,
    sessionStorage: returnSession,
    cookies,
    now: now + 4000,
    isHttps: true,
    fetchFn,
  });
  assert.equal(replay.accessToken, undefined);
  assert.equal(replay.steps[0].status, 'fail');

  const combined =
    JSON.stringify(returnLocal.dump()) +
    JSON.stringify(returnSession.dump()) +
    cookies.read() +
    res.reportText;
  for (const secret of [CODE, STATE, VERIFIER, TOKEN]) {
    assert.equal(combined.includes(secret), false, `leaked ${secret}`);
  }
});

test('completeOAuthCallback classifies CORS-blocked token exchange as cors_blocked', async () => {
  const now = 1_700_000_000_000;
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      state: 'valid_state_88',
      codeVerifier: 'valid_verifier_88',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
    },
    { localStorage, sessionStorage, cookies, now, isHttps: true }
  );

  const res = await completeOAuthCallback({
    search: '?code=code_88&state=valid_state_88',
    localStorage,
    sessionStorage,
    cookies,
    now: now + 1000,
    isHttps: true,
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });

  assert.equal(res.accessToken, undefined);
  assert.equal(res.steps.length, 2);
  assert.equal(res.steps[1].step, 4);
  assert.equal(res.steps[1].status, 'cors_blocked');
});

test('completeOAuthCallback Step 5 captures REST 401 body while MCP succeeds', async () => {
  const now = 1_700_000_000_000;
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const cookies = createMemoryCookieJar();

  saveOAuthStash(
    {
      state: 'st_ok_55',
      codeVerifier: 'ver_ok_55',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
    },
    { localStorage, sessionStorage, cookies, now, isHttps: true }
  );

  const res = await completeOAuthCallback({
    search: '?code=code_55&state=st_ok_55',
    localStorage,
    sessionStorage,
    cookies,
    now: now + 1000,
    isHttps: true,
    fetchFn: async (url) => {
      const u = String(url);
      if (u.includes('/oauth/token')) {
        return new Response(JSON.stringify({ access_token: 'FAKE_tok_55', token_type: 'Bearer' }), { status: 200 });
      }
      if (u.includes('mcp.elevenlabs.io')) {
        return new Response(JSON.stringify({ result: { tools: [] } }), { status: 200 });
      }
      return new Response('invalid_api_key for Bearer FAKE_tok_55', { status: 401 });
    },
  });

  const step5 = res.steps.find((s) => s.step === 5);
  assert.ok(step5);
  assert.equal(step5.status, 'pass');
  assert.equal(step5.details.some((d) => d.includes('HTTP 401')), true);
  assert.equal(res.reportText.includes('FAKE_tok_55'), false);
});

test('runStep6TinyVoiceTest inspects inline audio + alignment keys and scrubs token', async () => {
  const res = await runStep6TinyVoiceTest({
    accessToken: 'FAKE_step6_token_99',
    voiceId: 'voice_1',
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          audio_base64: 'SGVsbG8=',
          alignment: {
            characters: ['H'],
            character_start_times_seconds: [0],
            character_end_times_seconds: [0.2],
          },
        }),
        { status: 200 }
      ),
  });

  assert.equal(res.status, 'pass');
  assert.equal(res.details.some((d) => d.includes('inline base64')), true);
  assert.equal(res.details.some((d) => d.includes('character_start_times_seconds')), true);
  assert.equal(res.details.join('\n').includes('FAKE_step6_token_99'), false);
});

test('completeOAuthCallback runs REST before MCP, preserves REST verdict on MCP timeout, emits onStep progressively, and shows headline block', async () => {
  const now = 1_700_000_000_000;
  const localStorage = createMemoryStorage();
  const emittedSteps = [];
  const callOrder = [];

  let nextId = 1;
  const tasks = new Map();
  const setTimeoutFn = (fn, ms) => {
    const id = nextId++;
    tasks.set(id, { fn, ms });
    return id;
  };
  const clearTimeoutFn = (id) => {
    tasks.delete(id);
  };
  const flushTimeoutsUnder = (maxMs) => {
    for (const [id, task] of Array.from(tasks.entries())) {
      if (task.ms <= maxMs) {
        tasks.delete(id);
        task.fn();
      }
    }
  };

  saveOAuthStash(
    {
      state: 'st_order_1',
      codeVerifier: 'ver_order_1',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
    },
    { localStorage, sessionStorage: null, cookies: null, now, isHttps: true }
  );

  const promise = completeOAuthCallback({
    search: '?code=FAKE_ord_code&state=st_order_1',
    localStorage,
    sessionStorage: null,
    cookies: null,
    now: now + 1000,
    setTimeoutFn,
    clearTimeoutFn,
    onStep: (step) => emittedSteps.push(step.step),
    fetchFn: async (url, init) => {
      const u = String(url);
      if (u.includes('/oauth/token')) {
        callOrder.push('token');
        return new Response(JSON.stringify({ access_token: 'FAKE_ord_tok' }), { status: 200 });
      }
      if (u.endsWith('/v1/models')) {
        callOrder.push('rest_models');
        return new Response(
          JSON.stringify([{ model_id: 'eleven_v3', can_do_text_to_speech: true }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('/v2/voices')) {
        callOrder.push('rest_voices');
        return new Response(JSON.stringify({ voices: [{ voice_id: 'v1' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('mcp.elevenlabs.io')) {
        callOrder.push('mcp');
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError'))
          );
        });
      }
      return new Response('Not Found', { status: 404 });
    },
  });

  // Wait until MCP fetch is actually entered (its timeout timer is registered), then fire only step timeouts (<= 15s)
  for (let i = 0; i < 60 && !callOrder.includes('mcp'); i += 1) {
    await Promise.resolve();
  }
  flushTimeoutsUnder(15_000);
  // In case MCP retries initialize->tools/list or another guarded fetch, flush step timeouts cleanly
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
    flushTimeoutsUnder(15_000);
  }

  const res = await promise;
  assert.deepEqual(callOrder.slice(0, 4), ['token', 'rest_models', 'rest_voices', 'mcp']);
  assert.equal(callOrder.slice(3).every((c) => c === 'mcp'), true);
  assert.equal(res.verdicts.rest, 'YES');
  assert.equal(res.verdicts.mcp, 'UNKNOWN');
  assert.match(res.reportText, /REST accepts OAuth token: YES/);
  assert.match(res.reportText, /MCP accepts OAuth token: UNKNOWN/);
  assert.equal(emittedSteps.includes(3), true);
  assert.equal(emittedSteps.includes(4), true);
  assert.equal(emittedSteps.includes(5), true);
  assert.equal(res.reportText.includes('FAKE_ord_tok'), false);
});

test('completeOAuthCallback stops cleanly at 60s hard cap with partial report', async () => {
  const now = 1_700_000_000_000;
  const localStorage = createMemoryStorage();
  const tasks = new Map();
  let nextId = 1;

  saveOAuthStash(
    {
      state: 'st_cap_1',
      codeVerifier: 'ver_cap_1',
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
      },
    },
    { localStorage, sessionStorage: null, cookies: null, now, isHttps: true }
  );

  const promise = completeOAuthCallback({
    search: '?code=FAKE_cap_code&state=st_cap_1',
    localStorage,
    sessionStorage: null,
    cookies: null,
    now: now + 1000,
    hardCapMs: 60_000,
    setTimeoutFn: (fn, ms) => {
      const id = nextId++;
      tasks.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => tasks.delete(id),
    fetchFn: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError'))
        );
      }),
  });

  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
  // Trigger the 60s hard cap timer directly
  for (const [id, task] of Array.from(tasks.entries())) {
    if (task.ms === 60_000) {
      tasks.delete(id);
      task.fn();
    }
  }

  const res = await promise;
  assert.equal(res.stoppedTooLong, true);
  assert.equal(res.steps.length >= 1, true);
  assert.match(res.errorBanner || '', /took too long/i);
});

