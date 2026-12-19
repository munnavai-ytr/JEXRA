import { describe, expect, test } from 'bun:test';
import { webcrypto } from 'node:crypto';
import {
  checkKeyPrefix,
  cleanKeyInput,
  createLocalKeyBackend,
  maskKeyLast4,
  migrateFromLegacyOpenRouter,
} from '../lib/ai/keyVault.ts';

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

function createMemoryVaultAdapter() {
  let masterKey = null;
  const records = new Map();
  return {
    _records: records,
    async getMasterKey() {
      return masterKey;
    },
    async setMasterKey(key) {
      masterKey = key;
    },
    async deleteMasterKey() {
      masterKey = null;
    },
    async getAllRecords() {
      return Array.from(records.values());
    },
    async getRecord(id) {
      return records.get(id) ?? null;
    },
    async putRecord(rec) {
      records.set(rec.id, rec);
    },
    async deleteRecord(id) {
      records.delete(id);
    },
    async clearRecords() {
      records.clear();
    },
  };
}

describe('keyVault helpers', () => {
  test('cleanKeyInput removes Bearer, quotes, whitespace, newlines, and zero-width chars', () => {
    expect(cleanKeyInput(' \u200B"Bearer sk-TESTKEY00000000\n" ')).toBe('sk-TESTKEY00000000');
    expect(cleanKeyInput(" 'AIzaTESTKEY0000000000' ")).toBe('AIzaTESTKEY0000000000');
    expect(maskKeyLast4('sk-TESTKEY1234')).toBe('1234');
  });

  test('checkKeyPrefix warns softly on mismatch and passes on match', () => {
    expect(checkKeyPrefix('gemini', 'AIzaTESTKEY0000000000')).toBeNull();
    expect(checkKeyPrefix('gemini', 'sk-WRONG00000000')).toContain('AIza');
    expect(checkKeyPrefix('anthropic', 'sk-ant-TESTKEY0000')).toBeNull();
    expect(checkKeyPrefix('custom', 'anything-goes')).toBeNull();
  });
});

describe('LocalKeyBackend encryption & session-only handling', () => {
  test('encrypts remembered keys with non-extractable AES-GCM and never returns secrets in list()', async () => {
    const adapter = createMemoryVaultAdapter();
    const session = createMemoryStorage();
    const local = createMemoryStorage();
    const backend = createLocalKeyBackend({
      adapter,
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      sessionStorage: session,
      localStorage: local,
    });

    const saved = await backend.save({
      providerId: 'gemini',
      label: 'My Gemini',
      secret: 'AIzaTESTKEY0000000000',
      remember: true,
    });

    const list = await backend.list();
    expect(list.length).toBe(1);
    expect(JSON.stringify(list)).not.toContain('AIzaTESTKEY0000000000');
    expect(list[0].last4).toBe('0000');

    const stored = adapter._records.get(saved.id);
    expect(stored.iv).toBeInstanceOf(Uint8Array);
    expect(stored.ct).toBeDefined();
    expect(new TextDecoder().decode(stored.ct)).not.toContain('AIzaTESTKEY0000000000');

    // Simulate new app session with empty memory cache by building a second backend over the same adapter
    const reloaded = createLocalKeyBackend({
      adapter,
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      sessionStorage: createMemoryStorage(),
      localStorage: local,
    });
    expect(await reloaded.hasSecret(saved.id)).toBe(true);
    expect(await reloaded.getSecret(saved.id)).toBe('AIzaTESTKEY0000000000');
  });

  test('session-only keys disappear after closing tab and report missing secret', async () => {
    const adapter = createMemoryVaultAdapter();
    const session = createMemoryStorage();
    const local = createMemoryStorage();
    const backend = createLocalKeyBackend({
      adapter,
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      sessionStorage: session,
      localStorage: local,
    });

    const saved = await backend.save({
      providerId: 'groq',
      label: 'Temp Groq',
      secret: 'gsk_TESTKEY000000',
      remember: false,
    });
    expect(await backend.getSecret(saved.id)).toBe('gsk_TESTKEY000000');
    expect(adapter._records.get(saved.id).ct).toBeUndefined();

    // New tab -> empty sessionStorage
    const nextTab = createLocalKeyBackend({
      adapter,
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      sessionStorage: createMemoryStorage(),
      localStorage: local,
    });
    expect((await nextTab.list()).length).toBe(1);
    expect(await nextTab.hasSecret(saved.id)).toBe(false);
    expect(await nextTab.getSecret(saved.id)).toBeNull();

    // Replace secret restores it
    await nextTab.replaceSecret(saved.id, 'gsk_NEWKEY0000999', true);
    expect(await nextTab.hasSecret(saved.id)).toBe(true);
    expect(await nextTab.getSecret(saved.id)).toBe('gsk_NEWKEY0000999');
  });

  test('removeAll clears records, master key, session secrets, and active pointer', async () => {
    const adapter = createMemoryVaultAdapter();
    const session = createMemoryStorage();
    const local = createMemoryStorage();
    local.setItem('jexra.ai.active.v1', '{"activeKeyId":"k1"}');
    const backend = createLocalKeyBackend({
      adapter,
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      sessionStorage: session,
      localStorage: local,
    });
    await backend.save({
      providerId: 'openai',
      label: 'OA',
      secret: 'sk-TESTKEY00000000',
      remember: false,
    });
    await backend.removeAll();
    expect(await backend.list()).toEqual([]);
    expect(await adapter.getMasterKey()).toBeNull();
    expect(session.length).toBe(0);
    expect(local.getItem('jexra.ai.active.v1')).toBeNull();
  });

  test('degrades cleanly to session-only fallback when WebCrypto is unavailable', async () => {
    const backend = createLocalKeyBackend({
      adapter: createMemoryVaultAdapter(),
      subtle: null,
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
    });
    const saved = await backend.save({
      providerId: 'openai',
      label: 'Fallback',
      secret: 'sk-TESTKEY00000000',
      remember: true,
    });
    expect(backend.isSessionOnlyFallback()).toBe(true);
    expect(saved.remember).toBe(false);
    expect(await backend.getSecret(saved.id)).toBe('sk-TESTKEY00000000');
  });

  test('migrates legacy OpenRouter key once without deleting old storage entries', async () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    local.setItem('jexra.openrouter.key', 'sk-or-TESTKEY0000');
    local.setItem('jexra.openrouter.remember', '1');
    local.setItem('jexra.openrouter.model', 'google/gemini-2.5-flash');

    const backend = createLocalKeyBackend({
      adapter: createMemoryVaultAdapter(),
      subtle: webcrypto.subtle,
      getRandomValues: (arr) => webcrypto.getRandomValues(arr),
      sessionStorage: session,
      localStorage: local,
    });

    const first = await migrateFromLegacyOpenRouter(backend, {
      localStorage: local,
      sessionStorage: session,
    });
    expect(first.migrated).toBe(true);
    expect(first.key?.label).toBe('OpenRouter (migrated)');
    expect(first.modelId).toBe('google/gemini-2.5-flash');
    // Old entries preserved for /studio-test
    expect(local.getItem('jexra.openrouter.key')).toBe('sk-or-TESTKEY0000');

    const second = await migrateFromLegacyOpenRouter(backend, {
      localStorage: local,
      sessionStorage: session,
    });
    expect(second.migrated).toBe(false);
    expect((await backend.list()).length).toBe(1);
  });
});
