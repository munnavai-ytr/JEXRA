import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeVoiceAssetId,
  validateVoiceFileMeta,
  VOICE_LIMITS,
} from '../lib/engine/index.ts';
import {
  getVoice,
  migrateVoiceScope,
  putVoice,
} from '../lib/audio/voiceStore.ts';

function createMockIndexedDb(initialRecords = []) {
  const rows = new Map();
  for (const rec of initialRecords) {
    rows.set(rec.key, rec);
  }
  const state = {
    failNextWrite: false,
    rows,
  };

  function makeReq(run) {
    const req = {
      result: undefined,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null,
    };
    queueMicrotask(() => {
      try {
        req.result = run();
        req.onsuccess?.();
      } catch {
        req.onerror?.();
      }
    });
    return req;
  }

  const fakeIndexedDB = {
    open() {
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore() {},
        close() {},
        transaction() {
          const tx = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore() {
              return {
                get(key) {
                  return makeReq(() => rows.get(key));
                },
                getAll() {
                  return makeReq(() => Array.from(rows.values()));
                },
                put(record) {
                  if (state.failNextWrite) {
                    state.failNextWrite = false;
                    queueMicrotask(() => tx.onerror?.());
                    return {};
                  }
                  rows.set(record.key, record);
                  queueMicrotask(() => tx.oncomplete?.());
                  return {};
                },
                delete(key) {
                  rows.delete(key);
                  queueMicrotask(() => tx.oncomplete?.());
                  return {};
                },
              };
            },
          };
          return tx;
        },
      };
      return makeReq(() => db);
    },
  };

  return { fakeIndexedDB, state };
}

test('computeVoiceAssetId is deterministic and prefixed with voice-', () => {
  const pcm = new Float32Array([0, 0.1, -0.2, 0.5, 0.25, -0.1]);
  const a = computeVoiceAssetId(4096, 12.34, pcm);
  const b = computeVoiceAssetId(4096, 12.34, pcm);
  assert.equal(a, b);
  assert.match(a, /^voice-[0-9a-f]{8}$/);

  const c = computeVoiceAssetId(4097, 12.34, pcm);
  assert.notEqual(a, c);
});

test('validateVoiceFileMeta enforces 25 MB size and 1–60 s duration limits', () => {
  assert.deepEqual(validateVoiceFileMeta({ bytes: 1024 }), { ok: true });
  assert.deepEqual(validateVoiceFileMeta({ bytes: VOICE_LIMITS.maxBytes }), { ok: true });
  assert.deepEqual(validateVoiceFileMeta({ bytes: VOICE_LIMITS.maxBytes + 1 }), {
    ok: false,
    reason: 'too_big',
  });

  assert.deepEqual(validateVoiceFileMeta({ bytes: 1000, durationSec: 0.5 }), {
    ok: false,
    reason: 'too_short',
  });
  assert.deepEqual(validateVoiceFileMeta({ bytes: 1000, durationSec: 1.0 }), { ok: true });
  assert.deepEqual(validateVoiceFileMeta({ bytes: 1000, durationSec: 60.0 }), { ok: true });
  assert.deepEqual(validateVoiceFileMeta({ bytes: 1000, durationSec: 60.1 }), {
    ok: false,
    reason: 'too_long',
  });
  assert.deepEqual(validateVoiceFileMeta({ bytes: -1 }), {
    ok: false,
    reason: 'unsupported',
  });
});

test('migrateVoiceScope moves records atomically and preserves source if write fails', async () => {
  const prevIdb = globalThis.indexedDB;
  const blob = new Blob(['voice-bytes'], { type: 'audio/mp4' });
  const { fakeIndexedDB, state } = createMockIndexedDb([
    {
      key: 'local_123::voice-aaa11111',
      scopeId: 'local_123',
      assetId: 'voice-aaa11111',
      blob,
      meta: { updatedAt: 100 },
    },
  ]);
  globalThis.indexedDB = fakeIndexedDB;

  try {
    // Write failure must keep original record intact
    state.failNextWrite = true;
    const failedCount = await migrateVoiceScope('local_123', 'cloud_999');
    assert.equal(failedCount, 0);
    assert.ok(state.rows.has('local_123::voice-aaa11111'));
    assert.equal(state.rows.has('cloud_999::voice-aaa11111'), false);

    // Succeeding migration writes new scope and deletes old key
    const movedCount = await migrateVoiceScope('local_123', 'cloud_999');
    assert.equal(movedCount, 1);
    assert.equal(state.rows.has('local_123::voice-aaa11111'), false);
    assert.ok(state.rows.has('cloud_999::voice-aaa11111'));
    assert.equal(state.rows.get('cloud_999::voice-aaa11111').scopeId, 'cloud_999');
  } finally {
    globalThis.indexedDB = prevIdb;
  }
});

test('getVoice self-heals from another scope and putVoice requests persistent storage once', async () => {
  const prevIdb = globalThis.indexedDB;
  const prevNav = globalThis.navigator;
  const blobOld = new Blob(['older'], { type: 'audio/mp4' });
  const blobNew = new Blob(['newer'], { type: 'audio/mp4' });
  const { fakeIndexedDB, state } = createMockIndexedDb([
    {
      key: 'draft::voice-bbb22222',
      scopeId: 'draft',
      assetId: 'voice-bbb22222',
      blob: blobOld,
      meta: { updatedAt: 10 },
    },
    {
      key: 'local_abc::voice-bbb22222',
      scopeId: 'local_abc',
      assetId: 'voice-bbb22222',
      blob: blobNew,
      meta: { updatedAt: 50 },
    },
  ]);

  let persistCalls = 0;
  globalThis.indexedDB = fakeIndexedDB;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      storage: {
        persist: async () => {
          persistCalls += 1;
          return true;
        },
      },
    },
  });

  try {
    // Self-heal selects newest matching record and copies to target scope without deleting source
    const healed = await getVoice('cloud_xyz', 'voice-bbb22222');
    assert.ok(healed);
    assert.equal(healed.scopeId, 'cloud_xyz');
    assert.equal(await healed.blob.text(), 'newer');
    assert.ok(state.rows.has('cloud_xyz::voice-bbb22222'));
    assert.ok(state.rows.has('local_abc::voice-bbb22222'));

    // putVoice stores and requests persistent storage once
    const ok1 = await putVoice('cloud_xyz', 'voice-ccc33333', new Blob(['x']), { updatedAt: 60 });
    const ok2 = await putVoice('cloud_xyz', 'voice-ddd44444', new Blob(['y']), { updatedAt: 70 });
    assert.equal(ok1, true);
    assert.equal(ok2, true);
    assert.equal(persistCalls, 1);
  } finally {
    globalThis.indexedDB = prevIdb;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: prevNav,
    });
  }
});
