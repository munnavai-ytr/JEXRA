import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildThinkingConfig,
  callGemini,
  callGeminiStream,
  clearUnavailableModelsForKey,
  filterAvailableModelsForKey,
  GeminiApiError,
  getApiKeyFingerprint,
  getModelHealthState,
  getUnavailableModelsForKey,
  isModelUnavailableForKey,
  markModelUnavailableForKey,
  resetModelHealth,
  resetRejectedThinkingCache,
  resetUnavailableModelsCache,
  selectHealthyModelQueue,
  UNAVAILABLE_MODEL_TTL_MS,
} from '../services/gemini.ts';
import {
  computeStageDeadlineBudgetMs,
  GlobalDeadline,
} from '../services/engine/reliableGemini.ts';
import { runCodeToVideoEngine } from '../services/engine/codeGenerator.ts';
import { describeGeneratorError } from '../services/videoGenerator.ts';
import { LlmOverloadedError } from '../lib/llm/provider.ts';
import { useAppStore } from '../store/useAppStore.ts';

function makeModels(...ids) {
  return ids.map((id) => ({
    id,
    name: `models/${id}`,
    displayName: id,
    description: '',
    supportedGenerationMethods: ['generateContent'],
  }));
}

function makeJsonResponse(status, body, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers || {}) },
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
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
  });
  return new Response(`data: ${payload}\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function withMockLocalStorage(fn) {
  const store = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v));
      },
      removeItem: (k) => {
        store.delete(k);
      },
    },
  };
  return Promise.resolve()
    .then(() => fn(store))
    .finally(() => {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
    });
}

test('Time windows: primary and backup both get full configured firstTokenTimeoutMs (no 0.72 shrinkage)', async () => {
  resetModelHealth();
  const statusEvents = [];
  const callStartTimes = [];

  const mockFetch = async (url, init) => {
    const u = String(url);
    callStartTimes.push({ url: u, at: Date.now() });
    if (u.includes('gemini-2.5-pro')) {
      return new Response(
        new ReadableStream({
          start(ctrl) {
            init?.signal?.addEventListener(
              'abort',
              () => {
                try {
                  ctrl.error(new DOMException('Aborted', 'AbortError'));
                } catch {}
              },
              { once: true }
            );
          },
        }),
        { status: 200 }
      );
    }
    return makeSseResponse('{"ok":true}');
  };

  try {
    const res = await callGeminiStream('full-window-test', {
      apiKey: 'AIzaWindowKey111',
      model: 'gemini-2.5-pro',
      availableModels: makeModels('gemini-2.5-pro', 'gemini-2.5-flash'),
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash'],
      firstTokenTimeoutMs: 650,
      idleTimeoutMs: 650,
      suppressSwitchToast: true,
      onStatus: (ev) => statusEvents.push(ev),
      _fetch: mockFetch,
    });

    assert.equal(res.modelUsed, 'gemini-2.5-flash');
    assert.equal(res.usedFallback, true);

    const proWait = statusEvents.find(
      (e) => e.phase === 'request_sent' && e.model === 'gemini-2.5-pro'
    );
    const flashWait = statusEvents.find(
      (e) => e.phase === 'request_sent' && e.model === 'gemini-2.5-flash'
    );
    assert.equal(proWait?.configuredWindowMs, 650);
    assert.equal(flashWait?.configuredWindowMs, 650);

    assert.ok(Array.isArray(res.modelTimings));
    assert.equal(res.modelTimings.length, 2);
    assert.equal(res.modelTimings[0].configuredWindowMs, 650);
    assert.ok((res.modelTimings[0].actualWindowMs ?? 0) >= 600);
    assert.equal(res.modelTimings[0].attemptCount, 1);
  } finally {
    resetModelHealth();
  }
});

test('Time windows: stops cleanly before backup if remaining budget is smaller than firstTokenTimeoutMs', async () => {
  resetModelHealth();
  let backupCalled = false;
  let clock = 1000;

  const mockFetch = async (url, init) => {
    if (String(url).includes('gemini-2.5-flash')) {
      backupCalled = true;
      return makeSseResponse('{"ok":true}');
    }
    return new Response(
      new ReadableStream({
        start(ctrl) {
          init?.signal?.addEventListener(
            'abort',
            () => {
              clock += 800;
              try {
                ctrl.error(new DOMException('Aborted', 'AbortError'));
              } catch {}
            },
            { once: true }
          );
        },
      }),
      { status: 200 }
    );
  };

  try {
    await assert.rejects(
      () =>
        callGeminiStream('budget-stop-test', {
          apiKey: 'AIzaBudgetKey222',
          model: 'gemini-2.5-pro',
          availableModels: makeModels('gemini-2.5-pro', 'gemini-2.5-flash'),
          backupEnabled: true,
          fallbackOrder: ['gemini-2.5-flash'],
          firstTokenTimeoutMs: 800,
          idleTimeoutMs: 600,
          timeoutMs: 1200,
          suppressSwitchToast: true,
          _now: () => clock,
          _fetch: mockFetch,
        }),
      (err) => {
        assert.ok(err instanceof GeminiApiError);
        assert.equal(backupCalled, false, 'backup must not start with truncated window');
        assert.match(err.message, /remaining time budget|smaller than/i);
        return true;
      }
    );
  } finally {
    resetModelHealth();
  }
});

test('computeStageDeadlineBudgetMs & GlobalDeadline.forCodeVideoStages scale cleanly for multi-candidate queues', () => {
  const singleBudget = computeStageDeadlineBudgetMs({
    candidateCount: 1,
    firstTokenTimeoutMs: 35_000,
    generationMs: 30_000,
  });
  const threeCandidateBudget = computeStageDeadlineBudgetMs({
    candidateCount: 3,
    firstTokenTimeoutMs: 35_000,
    generationMs: 30_000,
  });
  assert.ok(threeCandidateBudget > singleBudget);
  assert.equal(threeCandidateBudget, 3 * 35_000 + 30_000 + 26_000);

  const d1 = GlobalDeadline.forCodeVideoStages({
    targetSeconds: 30,
    hasSkill: false,
    qualityMode: 'fast',
    candidateCount: 1,
  });
  const d3 = GlobalDeadline.forCodeVideoStages({
    targetSeconds: 30,
    hasSkill: false,
    qualityMode: 'fast',
    candidateCount: 3,
  });
  assert.ok(d3.budgetMs > d1.budgetMs);
});

test('503 overload: retries same model up to 3 times (4 attempts) with [3000, 8000, 15000] + jitter & Retry-After, emits live busy_wait status, then switches to backup', async () => {
  resetModelHealth();
  const sleeps = [];
  const statuses = [];
  const attemptsByModel = [];

  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('gemini-2.5-pro')) {
      attemptsByModel.push('gemini-2.5-pro');
      // On 2nd overload return Retry-After: 12 (> 8000ms schedule)
      const headers = attemptsByModel.length === 2 ? { 'retry-after': '12' } : undefined;
      return makeJsonResponse(
        503,
        { error: { message: 'This model is currently experiencing high demand' } },
        headers
      );
    }
    attemptsByModel.push('gemini-2.5-flash');
    return makeSseResponse('{"switched":true}');
  };

  try {
    const res = await callGeminiStream('overload-backoff-test', {
      apiKey: 'AIzaOverloadKey333',
      model: 'gemini-2.5-pro',
      availableModels: makeModels('gemini-2.5-pro', 'gemini-2.5-flash'),
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash'],
      firstTokenTimeoutMs: 35_000,
      timeoutMs: 120_000,
      suppressSwitchToast: true,
      onStatus: (ev) => statuses.push(ev),
      _random: () => 0.5, // +7.5% jitter
      _sleep: async (ms) => {
        sleeps.push(ms);
      },
      _fetch: mockFetch,
    });

    assert.equal(res.modelUsed, 'gemini-2.5-flash');
    assert.equal(res.usedFallback, true);
    // 4 attempts on primary, then 1 on backup
    assert.deepEqual(attemptsByModel, [
      'gemini-2.5-pro',
      'gemini-2.5-pro',
      'gemini-2.5-pro',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
    ]);
    assert.equal(sleeps.length, 3);
    // Attempt 1 sleep: 3000 * 1.075 = 3225
    assert.equal(sleeps[0], 3225);
    // Attempt 2 sleep honors Retry-After 12s -> 12000
    assert.equal(sleeps[1], 12000);
    // Attempt 3 sleep: 15000 * 1.075 = 16125
    assert.equal(sleeps[2], 16125);

    const busyStatuses = statuses.filter((s) => s.phase === 'busy_wait');
    assert.equal(busyStatuses.length, 3);
    assert.match(busyStatuses[0].message, /Google is busy, retrying in/i);
    assert.match(busyStatuses[0].message, /attempt 2 of 4/i);

    const switchStatus = statuses.find((s) => s.phase === 'model_switch');
    assert.ok(switchStatus);
    assert.equal(switchStatus.nextModel, 'gemini-2.5-flash');
  } finally {
    resetModelHealth();
  }
});

test('503 overload error copy lists every failed model + reason and does not blame user internet', () => {
  const err = new LlmOverloadedError('All 2 models failed — gemini-2.5-pro: 503 overloaded; gemini-2.5-flash: 503 overloaded', {
    status: 503,
    model: 'gemini-2.5-flash',
    attempts: 8,
    modelChain: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    modelTimings: [
      {
        model: 'gemini-2.5-pro',
        elapsedMs: 28_000,
        status: 'switched',
        switchReason: '503 overloaded',
        endReason: '503 overloaded',
        configuredWindowMs: 35_000,
        actualWindowMs: 28_000,
        attemptCount: 4,
      },
      {
        model: 'gemini-2.5-flash',
        elapsedMs: 26_000,
        status: 'failed',
        switchReason: '503 overloaded',
        endReason: '503 overloaded',
        configuredWindowMs: 35_000,
        actualWindowMs: 26_000,
        attemptCount: 4,
      },
    ],
    sawOverload: true,
  });
  const info = describeGeneratorError(err);
  assert.match(info.message, /Google's AI is busy right now\. This is not your internet/i);
  assert.match(info.message, /gemini-2\.5-pro: 503 overloaded/i);
  assert.match(info.message, /gemini-2\.5-flash: 503 overloaded/i);
  assert.ok(info.technicalDetails?.some((l) => l.includes('35s window')));
});

test('buildThinkingConfig enforces exact rules for Gemini 4, Gemini 3 Lite, Gemini 3, and Gemini 2.5 families', () => {
  // Gemini 4 named models: LOW, never MINIMAL, never thinkingBudget, never XHIGH
  for (const m of ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-argon', 'gemini-4-carbon']) {
    assert.deepEqual(buildThinkingConfig(m, 'off'), { thinkingLevel: 'LOW' });
    assert.deepEqual(buildThinkingConfig(m, 'low'), { thinkingLevel: 'LOW' });
  }

  // Gemini 3 Lite: MINIMAL when off, LOW when low
  assert.deepEqual(buildThinkingConfig('gemini-3.1-flash-lite', 'off'), { thinkingLevel: 'MINIMAL' });
  assert.deepEqual(buildThinkingConfig('gemini-3.1-flash-lite', 'low'), { thinkingLevel: 'LOW' });

  // Other Gemini 3 models: LOW (never MINIMAL)
  assert.deepEqual(buildThinkingConfig('gemini-3-flash', 'off'), { thinkingLevel: 'LOW' });
  assert.deepEqual(buildThinkingConfig('gemini-3-pro', 'off'), { thinkingLevel: 'LOW' });

  // Gemini 2.5 Pro: minimum thinkingBudget 128
  assert.deepEqual(buildThinkingConfig('gemini-2.5-pro', 'off'), { thinkingBudget: 128 });
  assert.deepEqual(buildThinkingConfig('gemini-2.5-pro', 'low'), { thinkingBudget: 128 });

  // Gemini 2.5 Flash / Lite: 0 disables when off, 128 for low
  assert.deepEqual(buildThinkingConfig('gemini-2.5-flash', 'off'), { thinkingBudget: 0 });
  assert.deepEqual(buildThinkingConfig('gemini-2.5-flash', 'low'), { thinkingBudget: 128 });
  assert.deepEqual(buildThinkingConfig('gemini-2.5-flash-lite', 'off'), { thinkingBudget: 0 });
});

test('HTTP 400 thinking error retries same model without thinkingConfig, skips cooldown, caches rejected config across stream & generate', async () => {
  resetModelHealth();
  resetRejectedThinkingCache();
  const seenBodies = [];

  const mockFetch = async (_url, init) => {
    const parsed = JSON.parse(String(init?.body || '{}'));
    seenBodies.push(parsed);
    if (parsed?.generationConfig?.thinkingConfig) {
      return makeJsonResponse(400, {
        error: { message: 'Invalid thinkingLevel parameter for this model' },
      });
    }
    return makeSseResponse('{"recovered":true}');
  };

  try {
    // 1) Stream call hits 400 thinking error -> immediate retry without thinkingConfig
    const streamRes = await callGeminiStream('thinking-400-stream', {
      apiKey: 'AIzaThinkingKey444',
      model: 'gemini-3-flash',
      thinking: 'off',
      availableModels: makeModels('gemini-3-flash', 'gemini-2.5-flash'),
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash'],
      suppressSwitchToast: true,
      _fetch: mockFetch,
    });

    assert.equal(streamRes.modelUsed, 'gemini-3-flash');
    assert.equal(streamRes.usedFallback, false);
    assert.equal(streamRes.thinkingAdjusted, true);
    assert.equal(seenBodies.length, 2);
    assert.ok(seenBodies[0].generationConfig.thinkingConfig);
    assert.equal(seenBodies[1].generationConfig.thinkingConfig, undefined);
    // Model health must NOT be penalized for a thinking 400
    assert.equal(getModelHealthState('gemini-3-flash').healthy, true);

    // 2) Subsequent callGemini uses cached rejection and omits thinkingConfig immediately (no 400!)
    const nonStreamRes = await callGemini('thinking-cached-generate', {
      apiKey: 'AIzaThinkingKey444',
      model: 'gemini-3-flash',
      thinking: 'off',
      availableModels: makeModels('gemini-3-flash'),
      backupEnabled: false,
      _fetch: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body || '{}'));
        seenBodies.push(parsed);
        assert.equal(parsed.generationConfig.thinkingConfig, undefined);
        return makeJsonResponse(200, {
          candidates: [
            { finishReason: 'STOP', content: { parts: [{ text: '{"cachedOk":true}' }] } },
          ],
        });
      },
    });

    assert.equal(nonStreamRes.thinkingAdjusted, true);
    assert.equal(seenBodies.length, 3);
  } finally {
    resetModelHealth();
  }
});

test('404 unavailable models: cached 24h per API key fingerprint, isolated per key, skipped in queue/pickers, cleared on manual refresh', async () => {
  await withMockLocalStorage(async (lsMap) => {
    resetModelHealth();
    resetUnavailableModelsCache();

    const keyA = 'AIzaKeyAlpha123456';
    const keyB = 'AIzaKeyBeta654321';
    const fpA = getApiKeyFingerprint(keyA);
    assert.notEqual(fpA, keyA, 'raw API key must never be stored in cache fingerprint');

    let calledModels = [];
    const mockFetch = async (url) => {
      const u = String(url);
      if (u.includes('gemini-4-argon')) {
        calledModels.push('gemini-4-argon');
        return makeJsonResponse(404, { error: { message: 'models/gemini-4-argon is not found' } });
      }
      calledModels.push('gemini-2.5-flash');
      return makeSseResponse('{"ok":true}');
    };

    const res = await callGeminiStream('test-404-cache', {
      apiKey: keyA,
      model: 'gemini-4-argon',
      availableModels: makeModels('gemini-4-argon', 'gemini-2.5-flash'),
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash'],
      suppressSwitchToast: true,
      _fetch: mockFetch,
    });
    assert.equal(res.modelUsed, 'gemini-2.5-flash');
    assert.deepEqual(calledModels, ['gemini-4-argon', 'gemini-2.5-flash']);

    // Stored in localStorage without exposing raw keyA
    const rawStored = lsMap.get('jexra_unavailable_models_v1') || '';
    assert.ok(rawStored.includes('gemini-4-argon'));
    assert.equal(rawStored.includes(keyA), false);

    // Hidden for keyA, still available for keyB
    assert.equal(isModelUnavailableForKey(keyA, 'gemini-4-argon'), true);
    assert.equal(isModelUnavailableForKey(keyB, 'gemini-4-argon'), false);

    // Picker filter hides 404 model for keyA with count = 1
    const hiddenForA = getUnavailableModelsForKey(keyA);
    const filteredA = filterAvailableModelsForKey(
      makeModels('gemini-4-argon', 'gemini-2.5-flash'),
      hiddenForA
    );
    assert.equal(filteredA.hiddenCount, 1);
    assert.deepEqual(
      filteredA.available.map((m) => m.id),
      ['gemini-2.5-flash']
    );

    // Queue skips 404 model on subsequent request for keyA
    const qA = selectHealthyModelQueue({
      primaryModel: 'gemini-4-argon',
      availableModels: makeModels('gemini-4-argon', 'gemini-2.5-flash'),
      fallbackOrder: ['gemini-2.5-flash'],
      backupEnabled: true,
      apiKey: keyA,
    });
    assert.deepEqual(qA.queue, ['gemini-2.5-flash']);
    assert.deepEqual(qA.skippedUnavailable, ['gemini-4-argon']);

    // Expires after 24 hours
    const after24h = Date.now() + UNAVAILABLE_MODEL_TTL_MS + 1000;
    assert.equal(isModelUnavailableForKey(keyA, 'gemini-4-argon', after24h), false);

    // Re-mark and verify manual refresh clears keyA without affecting keyB
    markModelUnavailableForKey(keyA, 'gemini-4-argon');
    markModelUnavailableForKey(keyB, 'gemini-2.5-pro');
    clearUnavailableModelsForKey(keyA);
    assert.equal(isModelUnavailableForKey(keyA, 'gemini-4-argon'), false);
    assert.equal(isModelUnavailableForKey(keyB, 'gemini-2.5-pro'), true);

    // Store auto-reconciliation replaces primary & strips unavailable backups with 1 deduplicated toast
    markModelUnavailableForKey(keyA, 'gemini-4-argon');
    await useAppStore.getState().setModels(makeModels('gemini-4-argon', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'));
    useAppStore.getState().updateSettings({
      selectedModel: 'gemini-4-argon',
      fallbackOrder: ['gemini-2.5-flash'],
    });
    const toastsBefore = useAppStore.getState().toasts.length;
    useAppStore.getState().reconcileUnavailableModel('gemini-4-argon', keyA);
    useAppStore.getState().reconcileUnavailableModel('gemini-4-argon', keyA);
    const stAfter = useAppStore.getState();
    assert.equal(stAfter.settings.selectedModel, 'gemini-2.5-flash');
    assert.equal(stAfter.toasts.length, toastsBefore + 1);
    assert.match(stAfter.toasts[stAfter.toasts.length - 1].title, /unavailable for your key/i);

    resetModelHealth();
  });
});

test('Honest progress: runCodeToVideoEngine emits monotonic progress without fake estimatedRemainingSec and forwards live LLM status', async () => {
  const validPlanJson = JSON.stringify({
    title: 'Solar Motion',
    palette: ['#0f172a', '#1e293b', '#38bdf8', '#f8fafc', '#f59e0b'],
    fontFamily: 'Inter, sans-serif',
    visualStyle: 'crisp dark editorial',
    scenes: [
      {
        id: 'scene_1',
        label: 'Hook',
        start: 0,
        end: 7.5,
        visualConcept: 'Sunbeam powers clean grid',
        primaryText: 'Clean Power',
        secondaryText: 'Solar grows faster',
        motif: 'orbit',
        transition: 'fade',
      },
      {
        id: 'scene_2',
        label: 'Proof',
        start: 7.5,
        end: 15,
        visualConcept: 'Rising energy gauge',
        primaryText: 'Grid Ready',
        secondaryText: 'Built for scale',
        motif: 'grid',
        transition: 'wipe',
      },
    ],
  });

  const validCode = `function renderFrame(ctx, state, api) {
    const w = state.width, h = state.height, S = Math.min(w, h);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    const st1 = api.sceneTiming(state.t, 0, 7.5, 0.3, 0.25);
    if (st1.active) {
      ctx.save();
      ctx.globalAlpha = st1.opacity;
      api.art.draw(ctx, 'sun', w * 0.5, h * 0.36, S * 0.28, { progress: st1.enter, palette: ['#38bdf8', '#f8fafc', '#f59e0b'] });
      api.drawTextBox(ctx, 'Clean Power', {
        x: w * 0.08,
        y: h * 0.56,
        maxWidth: w * 0.84,
        maxHeight: h * 0.22,
        fontSize: Math.round(S * 0.068),
        fontWeight: 700,
        color: '#f8fafc',
        align: 'center',
        language: state.language,
        fontFamily: 'Inter',
      });
      ctx.restore();
    }
    const st2 = api.sceneTiming(state.t, 7.5, state.duration, 0.3, 0.25);
    if (st2.active) {
      ctx.save();
      ctx.globalAlpha = st2.opacity;
      api.art.draw(ctx, 'gauge', w * 0.5, h * 0.36, S * 0.28, { progress: st2.enter, palette: ['#38bdf8', '#f8fafc', '#f59e0b'] });
      api.drawTextBox(ctx, 'Grid Ready', {
        x: w * 0.08,
        y: h * 0.56,
        maxWidth: w * 0.84,
        maxHeight: h * 0.22,
        fontSize: Math.round(S * 0.068),
        fontWeight: 700,
        color: '#f8fafc',
        align: 'center',
        language: state.language,
        fontFamily: 'Inter',
      });
      ctx.restore();
    }
  }`;

  const progressEvents = [];
  const fakeProvider = {
    name: 'mock',
    resolveModel: async (m) => m || 'gemini-2.5-flash',
    generate: async () => ({
      text: validPlanJson,
      modelUsed: 'gemini-2.5-flash',
      usedFallback: false,
      attempts: 1,
      finishReason: 'STOP',
      usage: { prompt: 10, output: 10, thoughts: 0, total: 20 },
    }),
    stream: async (req) => {
      req.onStatus?.({
        phase: 'request_sent',
        model: req.model || 'gemini-2.5-flash',
        attempt: 1,
        maxAttempts: 4,
        configuredWindowMs: req.firstTokenTimeoutMs ?? 35_000,
        message: `Waiting for first data from ${req.model}...`,
      });
      if (req.responseMimeType === 'application/json') {
        req.onStatus?.({
          phase: 'busy_wait',
          model: req.model || 'gemini-2.5-flash',
          attempt: 2,
          maxAttempts: 4,
          waitSec: 3,
          message: `Google is busy, retrying in 3 s (${req.model}, attempt 2 of 4)`,
        });
        req.onStatus?.({
          phase: 'first_data',
          model: req.model || 'gemini-2.5-flash',
          message: `Receiving plan from ${req.model}...`,
        });
        return {
          text: validPlanJson,
          modelUsed: req.model || 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 2,
          waitedMs: 3000,
          finishReason: 'STOP',
          usage: { prompt: 20, output: 30, thoughts: 0, total: 50 },
        };
      }
      req.onChunk?.(validCode.slice(0, 120));
      req.onChunk?.(validCode);
      return {
        text: validCode,
        modelUsed: req.model || 'gemini-2.5-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 30, output: 120, thoughts: 0, total: 150 },
      };
    },
  };

  const result = await runCodeToVideoEngine(
    {
      title: 'Solar Motion',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Clean solar power transforms the modern grid.',
      scriptText: '',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      model: 'gemini-2.5-flash',
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-pro'],
      provider: fakeProvider,
      onProgress: (p) => progressEvents.push(p),
    },
    { qualityMode: 'fast', fps: 24 }
  );

  assert.ok(result.videoCode.code.includes('renderFrame'));
  assert.ok(progressEvents.length >= 4);
  for (const ev of progressEvents) {
    assert.equal(
      ev.estimatedRemainingSec,
      undefined,
      `Progress event "${ev.message}" must not invent estimatedRemainingSec`
    );
  }
  for (let i = 1; i < progressEvents.length; i++) {
    assert.ok(
      progressEvents[i].percent >= progressEvents[i - 1].percent,
      `Progress percent must be monotonic (${progressEvents[i - 1].percent} -> ${progressEvents[i].percent})`
    );
  }
  assert.ok(
    progressEvents.some((e) => /Google is busy, retrying in 3 s/i.test(e.message)),
    'Expected live busy_wait status event to reach onProgress'
  );
  assert.equal(progressEvents[progressEvents.length - 1].percent, 100);
});
