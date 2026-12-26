import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AI_STORE_STORAGE_KEY,
  createAiStore,
  MAX_CACHED_MODELS_PER_KEY,
  MODEL_CACHE_TTL_MS,
} from '../lib/ai/useAiStore.ts';
import {
  clearUsageLedger,
  getUsageEntries,
  getUsageSummary,
  MAX_USAGE_ENTRIES,
  recordUsage,
} from '../lib/ai/usageLedger.ts';

function makeMockStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map.entries()),
  };
}

function makeMockVault() {
  const secrets = new Map();
  return {
    secrets,
    saveKey: async (meta, plaintext) => {
      secrets.set(meta.id, plaintext);
    },
    readKey: async (id) => secrets.get(id) ?? null,
    deleteKey: async (id) => {
      secrets.delete(id);
    },
  };
}

test('aiStore adds, switches, removes keys and never persists plaintext secret', async () => {
  const storage = makeMockStorage();
  const vault = makeMockVault();
  let now = 1_000_000;
  let seq = 0;

  const store = createAiStore({
    vault,
    storage,
    now: () => now,
    makeId: () => `k${++seq}`,
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          model: 'gpt-4o-mini',
          choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 3 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      ),
  });

  const FAKE_FIRST = 'FAKE_STORE_KEY_ALPHA_1111';
  const FAKE_SECOND = 'FAKE_STORE_KEY_BETA_2222';

  const k1 = await store.getState().addKey({
    providerId: 'openai',
    label: 'Primary',
    plaintext: FAKE_FIRST,
    model: 'gpt-4o-mini',
    lastTestOk: true,
  });
  const k2 = await store.getState().addKey({
    providerId: 'groq',
    label: 'Fast',
    plaintext: FAKE_SECOND,
  });

  assert.equal(store.getState().activeKeyId, k1.id);
  assert.equal(k1.last4, '1111');
  assert.equal(k2.last4, '2222');

  const persistedRaw = storage.getItem(AI_STORE_STORAGE_KEY);
  assert.ok(persistedRaw);
  assert.equal(persistedRaw.includes(FAKE_FIRST), false);
  assert.equal(persistedRaw.includes(FAKE_SECOND), false);

  // getActiveClient updates lastUsedAt and tracks usage without prompt text
  clearUsageLedger();
  now += 5000;
  const active = await store.getState().getActiveClient();
  assert.ok(active);
  assert.equal(active.keyId, k1.id);
  assert.equal(active.model, 'gpt-4o-mini');
  assert.equal(store.getState().keys[0].lastUsedAt, now);

  await active.client.chat({
    model: active.model,
    messages: [{ role: 'user', content: 'DO_NOT_RECORD_THIS_PROMPT' }],
    maxTokens: 20,
  });

  const entries = getUsageEntries();
  assert.equal(entries.length, 1);
  assert.equal(JSON.stringify(entries).includes('DO_NOT_RECORD_THIS_PROMPT'), false);
  assert.equal(getUsageSummary(7, now).totalTokens, 13);

  // Removing active key falls back to next key
  await store.getState().removeKey(k1.id);
  assert.equal(store.getState().activeKeyId, k2.id);
  assert.equal(vault.secrets.has(k1.id), false);

  await store.getState().removeKey(k2.id);
  assert.equal(store.getState().activeKeyId, null);
});

test('aiStore enforces 24h model cache TTL and 500-model cap', async () => {
  const storage = makeMockStorage();
  const vault = makeMockVault();
  let now = 5_000_000;

  const store = createAiStore({
    vault,
    storage,
    now: () => now,
    makeId: () => 'cache-key',
  });

  await store.getState().addKey({
    providerId: 'openrouter',
    plaintext: 'FAKE_CACHE_KEY_9999',
  });

  const hugeList = Array.from({ length: 650 }, (_, i) => ({ id: `model-${i}` }));
  store.getState().setCachedModels('cache-key', hugeList, now);

  const cached = store.getState().getCachedModels('cache-key', now + 1000);
  assert.ok(cached);
  assert.equal(cached.length, MAX_CACHED_MODELS_PER_KEY);

  // Expired after 24h
  assert.equal(
    store.getState().getCachedModels('cache-key', now + MODEL_CACHE_TTL_MS + 1),
    null
  );
});

test('usageLedger caps ring buffer at 500 entries and filters by days', () => {
  clearUsageLedger();
  const now = 10 * 24 * 60 * 60 * 1000;

  recordUsage({ at: now - 9 * 24 * 60 * 60 * 1000, keyId: 'old', model: 'm', ok: true, promptTokens: 100 });
  for (let i = 0; i < 510; i++) {
    recordUsage({ at: now - i * 1000, keyId: 'k1', model: 'm', ok: i % 2 === 0, promptTokens: 1, completionTokens: 2 });
  }

  const entries = getUsageEntries();
  assert.equal(entries.length, MAX_USAGE_ENTRIES);

  const summary = getUsageSummary(7, now);
  assert.equal(summary.calls, 500);
  assert.equal(summary.totalTokens, 1500);
  clearUsageLedger();
});
