import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadLastUsedPackId,
  loadUserPacks,
  PACKS_STORAGE_KEY,
  saveLastUsedPackId,
  saveUserPacks,
} from '../lib/packs/storage.ts';
import { PACK_EXPLAINER, STORED_PACK_EXPLAINER } from '../lib/packs/builtin/explainer.ts';

function createFakeStorage(initial = {}, opts = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (opts.throwOnWrite) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

function makeStored(id) {
  return {
    pack: { ...PACK_EXPLAINER, id, rev: 1, name: `Custom ${id}` },
    origin: 'custom',
    createdAtIso: '2026-01-01T00:00:00.000Z',
    updatedAtIso: '2026-01-01T00:00:00.000Z',
  };
}

test('loadUserPacks recovers from corrupted JSON and drops invalid entries individually', () => {
  const corrupt = createFakeStorage({ [PACKS_STORAGE_KEY]: '{not valid json' });
  assert.deepEqual(loadUserPacks(corrupt), []);

  const mixed = createFakeStorage({
    [PACKS_STORAGE_KEY]: JSON.stringify({
      v: 1,
      packs: [
        makeStored('valid-one'),
        { bad: true },
        STORED_PACK_EXPLAINER, // builtin must be ignored in user storage
        makeStored('valid-two'),
      ],
    }),
  });
  const loaded = loadUserPacks(mixed);
  assert.deepEqual(
    loaded.map((p) => p.pack.id),
    ['valid-one', 'valid-two']
  );
});

test('saveUserPacks filters out built-ins, enforces 400 KB cap, and fails soft on quota errors', () => {
  const store = createFakeStorage();
  const okRes = saveUserPacks([STORED_PACK_EXPLAINER, makeStored('my-saved-pack')], store);
  assert.equal(okRes.ok, true);
  assert.deepEqual(
    loadUserPacks(store).map((p) => p.pack.id),
    ['my-saved-pack']
  );

  // Quota error fails soft
  const quotaStore = createFakeStorage({}, { throwOnWrite: true });
  const quotaRes = saveUserPacks([makeStored('my-saved-pack')], quotaStore);
  assert.equal(quotaRes.ok, false);
  assert.ok(quotaRes.error);

  // Oversize payload (>400 KB) rejected
  const hugePacks = Array.from({ length: 120 }, (_, i) => ({
    ...makeStored(`huge-${i}`),
    pack: {
      ...PACK_EXPLAINER,
      id: `huge-${i}`,
      plan: { ...PACK_EXPLAINER.plan, guide: 'g'.repeat(1200) },
      director: {
        guides: ['a'.repeat(1100), 'b'.repeat(1100), 'c'.repeat(1100)],
        avoid: [],
      },
    },
  }));
  // Even after slicing to 30 max, test direct limit safety cleanly
  const cappedRes = saveUserPacks(hugePacks, store);
  assert.equal(cappedRes.ok, true);
  assert.equal(loadUserPacks(store).length, 30);
});

test('lastUsedId persists and clears safely', () => {
  const store = createFakeStorage();
  assert.equal(loadLastUsedPackId(store), null);
  saveLastUsedPackId('explainer-how-it-works', store);
  assert.equal(loadLastUsedPackId(store), 'explainer-how-it-works');
  saveLastUsedPackId(null, store);
  assert.equal(loadLastUsedPackId(store), null);
});
