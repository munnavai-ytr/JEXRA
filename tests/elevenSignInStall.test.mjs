import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ELEVEN_SIGNIN_PUBLIC,
  PRODUCTION_ORIGIN,
} from '../lib/connections/config.ts';
import {
  loadConnectReport,
  saveOAuthStash,
} from '../lib/connections/oauthStash.ts';
import {
  canOfferElevenSignIn,
  completeElevenSignIn,
  ELEVEN_SIGNIN_WATCHDOG_MS,
  isOAuthUnsupportedNow,
} from '../lib/connections/elevenlabs/oauth/browser/signIn.ts';
import {
  describeSignInPhase,
  formatConnectReportText,
  shouldShowElevenSignInButton,
} from '../lib/connections/elevenlabs/oauth/signInPolicy.ts';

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

function createFakeClock(startMs = 1_700_000_000_000) {
  let now = startMs;
  let nextId = 1;
  const timers = new Map();

  return {
    nowFn: () => now,
    setTimeoutFn(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, at: now + Math.max(0, ms), ms });
      return id;
    },
    clearTimeoutFn(id) {
      timers.delete(id);
    },
    pendingCount() {
      return timers.size;
    },
    pendingDelays() {
      return Array.from(timers.values()).map((t) => t.ms);
    },
    async advanceBy(ms) {
      const target = now + ms;
      while (true) {
        let earliestId = null;
        let earliest = null;
        for (const [id, entry] of timers.entries()) {
          if (entry.at <= target && (!earliest || entry.at < earliest.at)) {
            earliest = entry;
            earliestId = id;
          }
        }
        if (!earliest || earliestId === null) break;
        timers.delete(earliestId);
        now = earliest.at;
        earliest.fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      now = target;
    },
  };
}

function seedConnectStash(local, state, verifier, now) {
  saveOAuthStash(
    {
      purpose: 'connect',
      returnPath: '/settings/connected',
      state,
      codeVerifier: verifier,
      config: {
        mcpUrl: 'https://mcp.elevenlabs.io/mcp',
        clientId: 'https://jexra-ts.vercel.app/oauth/jexra-client.json',
        tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
        scope: 'text_to_speech',
      },
    },
    { localStorage: local, sessionStorage: null, cookies: null, now, isHttps: true }
  );
}

function makeOkTokenAndCapFetch(token = 'FAKE_oat_secret_token') {
  return async (url) => {
    const u = String(url);
    if (u.includes('/oauth/token')) {
      return new Response(
        JSON.stringify({
          access_token: token,
          refresh_token: 'FAKE_refresh_secret',
          expires_in: 3600,
          scope: 'text_to_speech',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.endsWith('/v1/models')) {
      return new Response(
        JSON.stringify([{ model_id: 'eleven_v3', can_do_text_to_speech: true }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/v2/voices')) {
      return new Response(
        JSON.stringify({ voices: [{ voice_id: 'v1', name: 'Aria' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Not Found', { status: 404 });
  };
}

async function flushMicrotasks(turns = 30) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

test('F6d.3 #1: never-resolving vault save ends with vault_unavailable at vault_save within timeout', async () => {
  const clock = createFakeClock();
  const local = createMemoryStorage();
  const phasesSeen = [];
  let connectedCalled = false;

  seedConnectStash(local, 'st_vault_hang', 'FAKE_verifier_vault', clock.nowFn());

  const neverVault = {
    async save() {
      return new Promise(() => {});
    },
    async read() {
      return null;
    },
    async remove() {},
  };

  const promise = completeElevenSignIn({
    search: '?code=FAKE_code_vault&state=st_vault_hang',
    localStorage: local,
    sessionStorage: null,
    cookies: null,
    vault: neverVault,
    nowFn: clock.nowFn,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    vaultTimeoutMs: 8_000,
    watchdogMs: 40_000,
    onPhase: (p) => phasesSeen.push(p),
    onConnected: () => {
      connectedCalled = true;
    },
    fetchFn: makeOkTokenAndCapFetch('FAKE_oat_vault_secret'),
  });

  await flushMicrotasks(60);
  assert.ok(phasesSeen.includes('vault_save'));

  await clock.advanceBy(8_000);
  const res = await promise;

  assert.equal(res.ok, false);
  assert.equal(res.reason, 'vault_unavailable');
  assert.equal(res.phase, 'vault_save');
  assert.equal(connectedCalled, false);
  assert.equal(res.message, 'Sign-in stalled at: vault_save. Use an API key instead.');
});

test('F6d.3 #2: token endpoint whose body never ends times out at token_exchange and stores nothing', async () => {
  const clock = createFakeClock();
  const local = createMemoryStorage();
  let vaultSaved = false;

  seedConnectStash(local, 'st_tok_hang', 'FAKE_verifier_tok', clock.nowFn());

  const vault = {
    async save() {
      vaultSaved = true;
    },
    async read() {
      return null;
    },
    async remove() {},
  };

  let tokenRequested = false;
  const promise = completeElevenSignIn({
    search: '?code=FAKE_code_tok&state=st_tok_hang',
    localStorage: local,
    sessionStorage: null,
    cookies: null,
    vault,
    nowFn: clock.nowFn,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    tokenTimeoutMs: 12_000,
    watchdogMs: 40_000,
    fetchFn: async (_url, init) => {
      tokenRequested = true;
      const stream = new ReadableStream({
        start() {
          init?.signal?.addEventListener('abort', () => {
            // Aborted by timeout
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  await flushMicrotasks(40);
  assert.equal(tokenRequested, true);

  await clock.advanceBy(12_000);
  const res = await promise;

  assert.equal(res.ok, false);
  assert.equal(res.phase, 'token_exchange');
  assert.equal(res.reason, 'token_failed');
  assert.equal(vaultSaved, false);
});

test('F6d.3 #3: capability endpoint that never responds returns network at capability_models without 24h flag', async () => {
  const clock = createFakeClock();
  const local = createMemoryStorage();
  let vaultSaved = false;

  seedConnectStash(local, 'st_cap_hang', 'FAKE_verifier_cap', clock.nowFn());

  const vault = {
    async save() {
      vaultSaved = true;
    },
    async read() {
      return null;
    },
    async remove() {},
  };

  let enteredModels = false;
  const promise = completeElevenSignIn({
    search: '?code=FAKE_code_cap&state=st_cap_hang',
    localStorage: local,
    sessionStorage: null,
    cookies: null,
    vault,
    nowFn: clock.nowFn,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    checkTimeoutMs: 8_000,
    watchdogMs: 40_000,
    fetchFn: async (url, init) => {
      if (String(url).includes('/oauth/token')) {
        return new Response(
          JSON.stringify({ access_token: 'FAKE_oat_cap_secret' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      enteredModels = true;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError'))
        );
      });
    },
  });

  await flushMicrotasks(60);
  assert.equal(enteredModels, true);

  await clock.advanceBy(8_000);
  const res = await promise;

  assert.equal(res.ok, false);
  assert.equal(res.reason, 'network');
  assert.equal(res.phase, 'capability_models');
  assert.equal(vaultSaved, false);
  assert.equal(isOAuthUnsupportedNow({ localStorage: local, now: clock.nowFn() }), false);
});

test('F6d.3 #4: watchdog fires at 40s, ignores late resolution, and sets 24h flag only on 2nd consecutive stall', async () => {
  const clock = createFakeClock();
  const local = createMemoryStorage();
  let connectedCalls = 0;

  // 1st stall
  seedConnectStash(local, 'st_wd_1', 'FAKE_verifier_wd1', clock.nowFn());
  let resolveLateFetch = null;
  const p1 = completeElevenSignIn({
    search: '?code=FAKE_code_wd1&state=st_wd_1',
    localStorage: local,
    sessionStorage: null,
    cookies: null,
    vault: {
      async save() {},
      async read() {
        return null;
      },
      async remove() {},
    },
    nowFn: clock.nowFn,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    tokenTimeoutMs: 120_000,
    onConnected: () => {
      connectedCalls += 1;
    },
    fetchFn: async () =>
      new Promise((resolve) => {
        resolveLateFetch = resolve;
      }),
  });

  await flushMicrotasks(40);
  assert.ok(clock.pendingDelays().includes(ELEVEN_SIGNIN_WATCHDOG_MS));

  await clock.advanceBy(ELEVEN_SIGNIN_WATCHDOG_MS);
  const r1 = await p1;
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'stalled');
  assert.equal(r1.phase, 'token_exchange');
  assert.equal(isOAuthUnsupportedNow({ localStorage: local, now: clock.nowFn() }), false);

  // Late response resolves after watchdog — must be ignored and must not overwrite saved report
  const savedAfterStall = loadConnectReport({ localStorage: local, now: clock.nowFn() });
  assert.equal(savedAfterStall?.reason, 'stalled');
  resolveLateFetch?.(
    new Response(JSON.stringify({ access_token: 'FAKE_late_tok' }), { status: 200 })
  );
  await flushMicrotasks(40);
  assert.equal(connectedCalls, 0);
  assert.equal(loadConnectReport({ localStorage: local, now: clock.nowFn() })?.reason, 'stalled');

  // 2nd consecutive stall sets 24h unsupported flag
  seedConnectStash(local, 'st_wd_2', 'FAKE_verifier_wd2', clock.nowFn());
  const p2 = completeElevenSignIn({
    search: '?code=FAKE_code_wd2&state=st_wd_2',
    localStorage: local,
    sessionStorage: null,
    cookies: null,
    nowFn: clock.nowFn,
    setTimeoutFn: clock.setTimeoutFn,
    clearTimeoutFn: clock.clearTimeoutFn,
    tokenTimeoutMs: 120_000,
    fetchFn: async () => new Promise(() => {}),
  });

  await flushMicrotasks(40);
  await clock.advanceBy(ELEVEN_SIGNIN_WATCHDOG_MS);
  const r2 = await p2;
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'stalled');
  assert.equal(isOAuthUnsupportedNow({ localStorage: local, now: clock.nowFn() }), true);
});

test('F6d.3 #5: scrubbed connect report contains only phases, durations, and status codes', async () => {
  const clock = createFakeClock();
  const local = createMemoryStorage();
  const secretToken = 'FAKE_oat_ultra_secret_987';
  const secretCode = 'FAKE_auth_code_654';
  const secretVerifier = 'FAKE_pkce_verifier_321';

  seedConnectStash(local, 'st_report', secretVerifier, clock.nowFn());

  const res = await completeElevenSignIn({
    search: `?code=${secretCode}&state=st_report`,
    localStorage: local,
    sessionStorage: null,
    cookies: null,
    vault: {
      async save() {},
      async read() {
        return null;
      },
      async remove() {},
    },
    nowFn: clock.nowFn,
    fetchFn: makeOkTokenAndCapFetch(secretToken),
  });

  assert.equal(res.ok, true);
  const stored = loadConnectReport({ localStorage: local, now: clock.nowFn() });
  assert.ok(stored);

  const json = JSON.stringify(stored);
  const text = formatConnectReportText(stored);
  for (const blob of [json, text, res.reportText]) {
    assert.ok(!blob.includes(secretToken));
    assert.ok(!blob.includes(secretCode));
    assert.ok(!blob.includes(secretVerifier));
    assert.ok(!blob.includes('FAKE_refresh_secret'));
    assert.ok(!blob.includes('?'));
  }

  assert.ok(text.includes('token_exchange:'));
  assert.ok(text.includes('capability_models:'));
  assert.ok(text.includes('capability_voices:'));
  assert.ok(text.includes('HTTP 200'));
  assert.equal(describeSignInPhase('vault_save'), 'Saving securely…');
});

test('F6d.3 #6: button visibility helper respects ELEVEN_SIGNIN_PUBLIC and admin flag', () => {
  assert.equal(ELEVEN_SIGNIN_PUBLIC, false);
  assert.equal(shouldShowElevenSignInButton({ publicFlag: false, isAdmin: false }), false);
  assert.equal(shouldShowElevenSignInButton({ publicFlag: true, isAdmin: false }), true);
  assert.equal(shouldShowElevenSignInButton({ publicFlag: false, isAdmin: true }), true);

  const local = createMemoryStorage();
  const hidden = canOfferElevenSignIn({
    origin: PRODUCTION_ORIGIN,
    localStorage: local,
    isAdmin: false,
  });
  assert.deepEqual(hidden, { allowed: false, reason: 'disabled' });

  const adminAllowed = canOfferElevenSignIn({
    origin: PRODUCTION_ORIGIN,
    localStorage: local,
    isAdmin: true,
  });
  assert.deepEqual(adminAllowed, { allowed: true, reason: 'ok' });

  const publicAllowed = canOfferElevenSignIn({
    origin: PRODUCTION_ORIGIN,
    localStorage: local,
    publicFlag: true,
    isAdmin: false,
  });
  assert.deepEqual(publicAllowed, { allowed: true, reason: 'ok' });
});
