import test from 'node:test';
import assert from 'node:assert/strict';

import {
  callGemini,
  callGeminiStream,
  GeminiApiError,
  reconcileFallbackOrderWithRemoved,
  resetModelHealth,
  selectHealthyModelQueue,
} from '../services/gemini.ts';
import {
  DEFAULT_APP_SETTINGS,
  migrateParsedSettings,
  parseAndMigrateSettingsJson,
} from '../lib/settingsMigration.ts';

function makeModels(...ids) {
  return ids.map((id) => ({
    id,
    name: `models/${id}`,
    displayName: id,
    description: '',
    supportedGenerationMethods: ['generateContent'],
  }));
}

function extractModelFromUrl(url) {
  const match = String(url).match(/\/models\/([^:?/]+)/);
  return match ? match[1] : 'unknown';
}

function makeJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSseResponse(text, finishReason = 'STOP') {
  const payload = JSON.stringify({
    candidates: [
      {
        finishReason,
        content: { parts: [{ text }] },
      },
    ],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 },
  });
  const sse = `data: ${payload}\n\n`;
  return new Response(sse, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

test('selectHealthyModelQueue returns ONLY [primary, ...userBackups] in exact user order and never auto-adds unselected models', () => {
  resetModelHealth();
  const available = makeModels(
    'gemini-2.5-pro',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
    'gemini-unselected-extra'
  );

  const res = selectHealthyModelQueue({
    primaryModel: 'gemini-2.5-pro',
    availableModels: available,
    fallbackOrder: ['gemini-2.0-flash', 'gemini-2.5-flash'],
    backupEnabled: true,
    now: 1_000_000,
  });

  assert.deepEqual(res.queue, ['gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-2.5-flash']);
  assert.equal(res.selectedBackupsCount, 2);
  assert.equal(res.queue.includes('gemini-2.5-flash-lite'), false);
  assert.equal(res.queue.includes('gemini-unselected-extra'), false);
});

test('selectHealthyModelQueue with zero backups selected returns only [primary]', () => {
  resetModelHealth();
  const available = makeModels('gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite');

  const res = selectHealthyModelQueue({
    primaryModel: 'gemini-2.5-pro',
    availableModels: available,
    fallbackOrder: [],
    backupEnabled: true,
    now: 1_000_000,
  });

  assert.deepEqual(res.queue, ['gemini-2.5-pro']);
  assert.equal(res.selectedBackupsCount, 0);
});

test('selectHealthyModelQueue with backupEnabled=false returns only [primary] even when fallbackOrder is populated', () => {
  resetModelHealth();
  const available = makeModels('gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash');

  const res = selectHealthyModelQueue({
    primaryModel: 'gemini-2.5-pro',
    availableModels: available,
    fallbackOrder: ['gemini-2.5-flash', 'gemini-2.0-flash'],
    backupEnabled: false,
    now: 1_000_000,
  });

  assert.deepEqual(res.queue, ['gemini-2.5-pro']);
  assert.equal(res.selectedBackupsCount, 0);
});

test('reconcileFallbackOrderWithRemoved strips stale model IDs cleanly while preserving exact user order', () => {
  const loadedModels = makeModels('gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3-flash');
  const saved = [
    'models/gemini-2.5-pro',
    'gemini-deprecated-1',
    'gemini-2.5-flash',
    'gemini-deprecated-2',
    'gemini-2.5-flash', // duplicate should dedupe cleanly
  ];

  const { kept, removed } = reconcileFallbackOrderWithRemoved(saved, loadedModels);
  assert.deepEqual(kept, ['gemini-2.5-pro', 'gemini-2.5-flash']);
  assert.deepEqual(removed, ['gemini-deprecated-1', 'gemini-deprecated-2']);
});

test('settings migration safely ignores/strips legacy keyType without crashing and preserves all current settings', () => {
  const legacyFreeJson = JSON.stringify({
    keyType: 'free',
    selectedModel: 'models/gemini-2.5-flash',
    backupEnabled: true,
    retryCount: 3,
    fallbackOrder: ['models/gemini-2.5-flash-lite', 'gemini-2.0-flash'],
    defaultResolution: '1080p',
    defaultFps: 30,
    lowEndMode: true,
    lowEndAutoDetected: false,
    quality: 'best',
    theme: 'light',
  });

  const migrated = parseAndMigrateSettingsJson(legacyFreeJson);
  assert.equal(migrated.hadLegacyFields, true);
  assert.equal('keyType' in migrated.settings, false);
  assert.equal(migrated.settings.selectedModel, 'gemini-2.5-flash');
  assert.equal(migrated.settings.backupEnabled, true);
  assert.equal(migrated.settings.retryCount, 3);
  assert.deepEqual(migrated.settings.fallbackOrder, ['gemini-2.5-flash-lite', 'gemini-2.0-flash']);
  assert.equal(migrated.settings.defaultResolution, '1080p');
  assert.equal(migrated.settings.defaultFps, 30);
  assert.equal(migrated.settings.lowEndMode, true);
  assert.equal(migrated.settings.quality, 'best');
  assert.equal(migrated.settings.reviewWithAi, true);
  assert.equal(migrated.settings.theme, 'light');

  const legacyPaid = migrateParsedSettings({
    keyType: 'paid',
    selectedModel: 'gemini-2.5-pro',
    backupEnabled: false,
    fallbackOrder: [],
  });
  assert.equal(legacyPaid.hadLegacyFields, true);
  assert.equal('keyType' in legacyPaid.settings, false);
  assert.equal(legacyPaid.settings.selectedModel, 'gemini-2.5-pro');
  assert.equal(legacyPaid.settings.backupEnabled, false);

  const corrupted = parseAndMigrateSettingsJson('{broken-json');
  assert.equal(corrupted.hadLegacyFields, false);
  assert.deepEqual(corrupted.settings, DEFAULT_APP_SETTINGS);
});

test('callGemini with backupEnabled=true and ZERO backups selected does NOT switch to any other available model and fails with clear message', async () => {
  resetModelHealth();
  const calledModels = [];
  const availableModels = makeModels(
    'gemini-2.5-pro',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite'
  );

  await assert.rejects(
    () =>
      callGemini('hello world', {
        apiKey: 'test-key',
        model: 'gemini-2.5-pro',
        availableModels,
        backupEnabled: true,
        fallbackOrder: [],
        retryCount: 1,
        suppressToast: true,
        _sleep: async () => {},
        _fetch: async (url) => {
          const m = extractModelFromUrl(url);
          calledModels.push(m);
          return makeJsonResponse(503, { error: { message: 'The model is overloaded.' } });
        },
      }),
    (err) => {
      assert.ok(err instanceof GeminiApiError);
      assert.equal(err.noBackupModelsSelected, true);
      assert.match(err.message, /no backup models are selected/i);
      return true;
    }
  );

  assert.equal(calledModels.every((m) => m === 'gemini-2.5-pro'), true);
});

test('callGeminiStream with backupEnabled=true and ZERO backups selected does NOT switch and sets noBackupModelsSelected=true', async () => {
  resetModelHealth();
  const calledModels = [];
  const availableModels = makeModels(
    'gemini-2.5-pro',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite'
  );

  await assert.rejects(
    () =>
      callGeminiStream('hello stream', {
        apiKey: 'test-key',
        model: 'gemini-2.5-pro',
        availableModels,
        backupEnabled: true,
        fallbackOrder: [],
        suppressToast: true,
        _sleep: async () => {},
        _fetch: async (url) => {
          const m = extractModelFromUrl(url);
          calledModels.push(m);
          return makeJsonResponse(429, { error: { message: 'Rate limit exceeded' } });
        },
      }),
    (err) => {
      assert.ok(err instanceof GeminiApiError);
      assert.equal(err.noBackupModelsSelected, true);
      assert.match(err.message, /no backup models are selected/i);
      return true;
    }
  );

  assert.deepEqual(calledModels, ['gemini-2.5-pro']);
});

test('callGemini with backupEnabled=false never switches even when fallbackOrder has backups', async () => {
  resetModelHealth();
  const calledModels = [];
  const availableModels = makeModels('gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash');

  await assert.rejects(
    () =>
      callGemini('hello off', {
        apiKey: 'test-key',
        model: 'gemini-2.5-pro',
        availableModels,
        backupEnabled: false,
        fallbackOrder: ['gemini-2.5-flash', 'gemini-2.0-flash'],
        retryCount: 1,
        suppressToast: true,
        _sleep: async () => {},
        _fetch: async (url) => {
          calledModels.push(extractModelFromUrl(url));
          return makeJsonResponse(503, { error: { message: 'Service unavailable' } });
        },
      }),
    (err) => {
      assert.ok(err instanceof GeminiApiError);
      assert.equal(Boolean(err.noBackupModelsSelected), false);
      return true;
    }
  );

  assert.equal(calledModels.every((m) => m === 'gemini-2.5-pro'), true);
});

for (const status of [401, 403, 400]) {
  test(`callGemini NEVER switches to backups on HTTP ${status}`, async () => {
    resetModelHealth();
    const calledModels = [];
    const availableModels = makeModels('gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash');

    await assert.rejects(
      () =>
        callGemini('test non-switchable status', {
          apiKey: 'test-key',
          model: 'gemini-2.5-pro',
          availableModels,
          backupEnabled: true,
          fallbackOrder: ['gemini-2.5-flash', 'gemini-2.0-flash'],
          suppressToast: true,
          _sleep: async () => {},
          _fetch: async (url) => {
            calledModels.push(extractModelFromUrl(url));
            return makeJsonResponse(status, { error: { message: `Client error ${status}` } });
          },
        }),
      (err) => {
        assert.ok(err instanceof GeminiApiError);
        assert.equal(err.status, status);
        assert.equal(err.isTransient, false);
        return true;
      }
    );

    assert.deepEqual(calledModels, ['gemini-2.5-pro']);
  });

  test(`callGeminiStream NEVER switches to backups on HTTP ${status}`, async () => {
    resetModelHealth();
    const calledModels = [];
    const availableModels = makeModels('gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash');

    await assert.rejects(
      () =>
        callGeminiStream('test stream non-switchable status', {
          apiKey: 'test-key',
          model: 'gemini-2.5-pro',
          availableModels,
          backupEnabled: true,
          fallbackOrder: ['gemini-2.5-flash', 'gemini-2.0-flash'],
          suppressToast: true,
          _sleep: async () => {},
          _fetch: async (url) => {
            calledModels.push(extractModelFromUrl(url));
            return makeJsonResponse(status, { error: { message: `Client error ${status}` } });
          },
        }),
      (err) => {
        assert.ok(err instanceof GeminiApiError);
        assert.equal(err.status, status);
        assert.equal(err.isTransient, false);
        return true;
      }
    );

    assert.deepEqual(calledModels, ['gemini-2.5-pro']);
  });
}

test('callGemini switches strictly through user-selected backups in exact user order on 503, 429, and blocked/empty responses without touching unselected models', async () => {
  resetModelHealth();
  const calledModels = [];
  const availableModels = makeModels(
    'gemini-2.5-pro',
    'gemini-backup-1',
    'gemini-backup-2',
    'gemini-unselected-model'
  );

  const result = await callGemini('switch order check', {
    apiKey: 'test-key',
    model: 'gemini-2.5-pro',
    availableModels,
    backupEnabled: true,
    fallbackOrder: ['gemini-backup-2', 'gemini-backup-1'],
    suppressToast: true,
    _sleep: async () => {},
    _fetch: async (url) => {
      const m = extractModelFromUrl(url);
      calledModels.push(m);
      if (m === 'gemini-2.5-pro') {
        return makeJsonResponse(429, { error: { message: '429 Too Many Requests' } });
      }
      if (m === 'gemini-backup-2') {
        return makeJsonResponse(200, {
          candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }],
        });
      }
      if (m === 'gemini-backup-1') {
        return makeJsonResponse(200, {
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'ok from backup-1' }] } }],
          usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4, totalTokenCount: 7 },
        });
      }
      throw new Error(`Unexpected unselected model called: ${m}`);
    },
  });

  assert.equal(result.text, 'ok from backup-1');
  assert.equal(result.modelUsed, 'gemini-backup-1');
  assert.equal(result.usedFallback, true);
  assert.deepEqual(calledModels, ['gemini-2.5-pro', 'gemini-backup-2', 'gemini-backup-1']);
  assert.equal(calledModels.includes('gemini-unselected-model'), false);
});

test('callGeminiStream switches strictly in user order on timeout and 503 overload and never tries unselected models', async () => {
  resetModelHealth();
  const calledModels = [];
  const availableModels = makeModels(
    'gemini-primary',
    'gemini-user-backup-a',
    'gemini-user-backup-b',
    'gemini-never-touch'
  );

  const result = await callGeminiStream('stream order check', {
    apiKey: 'test-key',
    model: 'gemini-primary',
    availableModels,
    backupEnabled: true,
    fallbackOrder: ['gemini-user-backup-b', 'gemini-user-backup-a'],
    suppressToast: true,
    _sleep: async () => {},
    _fetch: async (url) => {
      const m = extractModelFromUrl(url);
      calledModels.push(m);
      if (m === 'gemini-primary') {
        // Simulate stream timeout / abort error
        throw new DOMException('Timed out waiting for response', 'TimeoutError');
      }
      if (m === 'gemini-user-backup-b') {
        return makeJsonResponse(503, { error: { message: 'Service temporarily overloaded' } });
      }
      if (m === 'gemini-user-backup-a') {
        return makeSseResponse('stream ok from backup-a');
      }
      throw new Error(`Unexpected unselected model called: ${m}`);
    },
  });

  assert.equal(result.text, 'stream ok from backup-a');
  assert.equal(result.modelUsed, 'gemini-user-backup-a');
  assert.equal(result.usedFallback, true);
  assert.equal(calledModels.indexOf('gemini-primary'), 0);
  const firstB = calledModels.indexOf('gemini-user-backup-b');
  const firstA = calledModels.indexOf('gemini-user-backup-a');
  assert.ok(firstB > 0);
  assert.ok(firstA > firstB);
  assert.equal(calledModels.includes('gemini-never-touch'), false);
});
