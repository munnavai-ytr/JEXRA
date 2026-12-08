import test from 'node:test';
import assert from 'node:assert/strict';

import {
  clearGenerationHistory,
  computeGenerationVerdict,
  formatGenerationRecordReport,
  GENERATION_INSPECTOR_STORAGE_KEY,
  loadGenerationHistory,
  maskApiKey,
  MAX_STORED_GENERATION_RECORDS,
  redactSensitiveText,
  sanitizeGenerationReportForStorage,
  saveGenerationReportToHistory,
} from '../lib/engine/generationInspector.ts';
import {
  formatDiagnosticsCopyText,
  getSelectedModelsForDiagnostics,
  runConnectionCheck,
  runSamplePlanDiagnostics,
  runSelectedModelsDiagnostics,
  SAMPLE_DIAGNOSTIC_SCRIPT,
} from '../lib/engine/aiDiagnostics.ts';
import { computePlanMaxOutputTokens } from '../lib/engine/planTokenBudget.ts';
import { resetModelHealth, resetRejectedThinkingCache } from '../services/gemini.ts';
import { useAppStore } from '../store/useAppStore.ts';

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

function makeModels(...ids) {
  return ids.map((id) => ({
    id,
    name: `models/${id}`,
    displayName: id,
    description: '',
    supportedGenerationMethods: ['generateContent'],
    outputTokenLimit: 8192,
  }));
}

function makeJsonResponse(status, body, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers || {}) },
  });
}

function makeSseResponse(text, opts = {}) {
  const finishReason = opts.finishReason ?? 'STOP';
  const promptTok = opts.promptTokenCount ?? 180;
  const outTok = opts.candidatesTokenCount ?? 220;
  const thoughtTok = opts.thoughtsTokenCount ?? 0;
  const payload = JSON.stringify({
    candidates: [
      {
        finishReason,
        content: { parts: [{ text }] },
      },
    ],
    usageMetadata: {
      promptTokenCount: promptTok,
      candidatesTokenCount: outTok,
      thoughtsTokenCount: thoughtTok,
      totalTokenCount: promptTok + outTok + thoughtTok,
    },
  });
  return new Response(`data: ${payload}\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function makeSamplePlanJson(sceneCount = 5) {
  return JSON.stringify({
    title: 'Why Mobile Videos Lose Viewers',
    language: 'en',
    totalDuration: 20,
    palette: ['#0b1020', '#171f36', '#38bdf8', '#f59e0b', '#f8fafc', '#94a3b8'],
    fontFamily: 'Inter',
    visualStyle: 'Crisp editorial motion graphics',
    scenes: Array.from({ length: sceneCount }, (_, i) => ({
      id: `scene_${i + 1}`,
      label: `Beat ${i + 1}`,
      start: i * 4,
      end: (i + 1) * 4,
      beatIds: [`b${i + 1}`],
      visualConcept: `Clear visual subject ${i + 1}`,
      primaryText: `Key Step ${i + 1}`,
      secondaryText: `Measurable insight ${i + 1}`,
      motif: 'diagram',
      transition: 'crossfade',
      mainSubject: 'smartphone',
      visualNeed: 'literal_subject',
      art: [{ subject: 'smartphone', artId: 'smartphone', role: 'hero' }],
    })),
  });
}

test('maskApiKey and redactSensitiveText strip all keys, auth headers, and user prompts', async () => {
  const fakeKey = 'AIzaSyTestSecretKey_1234567890ABCD';
  const secretPrompt = 'Top secret client launch strategy about Project Falcon 99X.';
  assert.equal(maskApiKey(''), 'none');
  assert.equal(maskApiKey('short'), '****');
  assert.equal(maskApiKey(fakeKey), 'AIza...ABCD');

  const rawErr = `POST https://generativelanguage.googleapis.com/v1beta/models/m:stream?key=${fakeKey} x-goog-api-key=${fakeKey} Authorization: Bearer ya29.SecretBearerToken123 failed while processing ${secretPrompt}`;
  const redacted = redactSensitiveText(rawErr, {
    knownKeys: [fakeKey],
    sensitiveTexts: [secretPrompt],
  });

  assert.equal(redacted.includes(fakeKey), false);
  assert.equal(redacted.includes('SecretBearerToken123'), false);
  assert.equal(redacted.includes('Project Falcon 99X'), false);

  await withMockLocalStorage((storage) => {
    useAppStore.setState((s) => ({
      ...s,
      draft: {
        ...s.draft,
        promptText: secretPrompt,
        scriptText: '',
        uploadedTextContent: '',
      },
      lastGenerationReport: null,
    }));

    useAppStore.getState().setLastGenerationReport({
      createdAt: '2026-12-08T00:00:00.000Z',
      modelUsed: 'gemini-2.5-flash',
      modelChain: ['gemini-2.5-flash'],
      calls: 1,
      promptTokens: 100,
      outputTokens: 50,
      thoughtTokens: 0,
      totalTokens: 150,
      finishReason: 'STOP',
      usedFallback: false,
      switchReasons: [`switch using ${fakeKey}`],
      shotsPerKind: {},
      qualityFixes: 0,
      componentsUsed: {},
      stageTimesMs: {},
      look: 'midnight',
      errorClass: 'LlmAuthError',
      lastError: rawErr,
      callTimeline: [
        {
          id: 'c1',
          label: 'plan',
          stage: 'plan',
          startMs: 0,
          durationMs: 250,
          model: 'gemini-2.5-flash',
          requestSent: true,
          httpStatus: 401,
          headersMs: 90,
          firstDataMs: 120,
          finishReason: 'UNKNOWN',
          promptTokens: 0,
          outputTokens: 0,
          thoughtTokens: 0,
          attempts: 1,
          usedFallback: false,
          status: 'error',
          error: rawErr,
        },
      ],
    });

    const rawStored = storage.get(GENERATION_INSPECTOR_STORAGE_KEY) || '';
    assert.equal(rawStored.includes(fakeKey), false);
    assert.equal(rawStored.includes('Project Falcon 99X'), false);
    assert.equal(rawStored.includes('SecretBearerToken123'), false);

    const history = loadGenerationHistory();
    assert.equal(history.length, 1);
    const copied = formatGenerationRecordReport(history[0]);
    assert.equal(copied.includes(fakeKey), false);
    assert.equal(copied.includes('Project Falcon 99X'), false);
    assert.match(copied, /Verdict:\s*key rejected/i);
  });
});

test('computeGenerationVerdict covers every required plain-words failure and success category', () => {
  const cases = [
    {
      name: 'ok',
      report: { modelUsed: 'gemini-2.5-flash', calls: 2, finishReason: 'STOP', callTimeline: [] },
      category: 'ok',
      match: /OK — generated with gemini-2\.5-flash/,
    },
    {
      name: 'token_limit',
      report: {
        modelUsed: 'gemini-2.5-flash-lite',
        calls: 1,
        finishReason: 'MAX_TOKENS',
        totalDurationMs: 10400,
        errorClass: 'LlmBadResponseError',
        lastError: 'Plan hit token limit',
        callTimeline: [
          {
            id: '1',
            label: 'plan',
            startMs: 0,
            durationMs: 10400,
            model: 'gemini-2.5-flash-lite',
            finishReason: 'MAX_TOKENS',
            promptTokens: 2000,
            outputTokens: 3336,
            thoughtTokens: 0,
            parseStatus: 'truncated',
            attempts: 1,
            usedFallback: false,
            status: 'error',
          },
        ],
      },
      category: 'token_limit',
      match: /AI responded in 10 s but the plan was cut off at the token limit/,
    },
    {
      name: 'google_busy',
      report: {
        modelUsed: 'gemini-2.5-flash',
        calls: 1,
        sawOverload: true,
        errorClass: 'LlmOverloadedError',
        lastError: '503 overloaded',
        callTimeline: [
          {
            id: '1',
            label: 'plan',
            startMs: 0,
            durationMs: 500,
            model: 'gemini-2.5-flash',
            httpStatus: 503,
            finishReason: 'UNKNOWN',
            promptTokens: 0,
            outputTokens: 0,
            thoughtTokens: 0,
            attempts: 3,
            usedFallback: false,
            status: 'error',
          },
        ],
      },
      category: 'google_busy',
      match: /Google was busy \(503\) on all tries/,
    },
    {
      name: 'key_rejected',
      report: {
        modelUsed: 'gemini-2.5-flash',
        errorClass: 'LlmAuthError',
        lastError: 'API_KEY_INVALID',
        callTimeline: [
          {
            id: '1',
            label: 'plan',
            startMs: 0,
            durationMs: 120,
            model: 'gemini-2.5-flash',
            httpStatus: 401,
            finishReason: 'UNKNOWN',
            promptTokens: 0,
            outputTokens: 0,
            thoughtTokens: 0,
            attempts: 1,
            usedFallback: false,
            status: 'error',
          },
        ],
      },
      category: 'key_rejected',
      match: /key rejected/,
    },
    {
      name: 'rate_limit',
      report: {
        modelUsed: 'gemini-2.5-flash',
        errorClass: 'LlmRateLimitError',
        lastError: '429 rate limit exceeded',
      },
      category: 'rate_limit',
      match: /quota or rate limit reached/,
    },
    {
      name: 'model_not_found',
      report: {
        modelUsed: 'gemini-missing-model',
        errorClass: 'LlmBadResponseError',
        lastError: 'models/gemini-missing-model was not found (404)',
      },
      category: 'model_not_found',
      match: /model not found \(404\)/,
    },
    {
      name: 'timeout',
      report: {
        modelUsed: 'gemini-2.5-pro',
        errorClass: 'LlmTimeoutError',
        lastError: 'No first response within 35s',
        callTimeline: [
          {
            id: '1',
            label: 'plan',
            startMs: 0,
            durationMs: 35000,
            model: 'gemini-2.5-pro',
            finishReason: 'UNKNOWN',
            promptTokens: 0,
            outputTokens: 0,
            thoughtTokens: 0,
            attempts: 1,
            timeoutPhase: 'ttft',
            usedFallback: false,
            status: 'timeout',
          },
        ],
      },
      category: 'timeout',
      match: /no response \(timeout\)/,
    },
    {
      name: 'no_internet',
      report: {
        modelUsed: 'gemini-2.5-flash',
        errorClass: 'LlmNetworkError',
        lastError: 'No internet connection (device is offline).',
        callTimeline: [
          {
            id: '1',
            label: 'plan',
            startMs: 0,
            durationMs: 5,
            model: 'gemini-2.5-flash',
            requestSent: false,
            finishReason: 'UNKNOWN',
            promptTokens: 0,
            outputTokens: 0,
            thoughtTokens: 0,
            attempts: 1,
            usedFallback: false,
            status: 'error',
            error: 'No internet connection (device is offline).',
          },
        ],
      },
      category: 'no_internet',
      match: /no internet connection/,
    },
    {
      name: 'safety_blocked',
      report: {
        modelUsed: 'gemini-2.5-flash',
        finishReason: 'SAFETY',
        errorClass: 'LlmBadResponseError',
        lastError: 'Model returned blocked (SAFETY).',
      },
      category: 'safety_blocked',
      match: /response blocked for safety/,
    },
    {
      name: 'format_error',
      report: {
        modelUsed: 'gemini-2.5-flash',
        finishReason: 'STOP',
        jsonErrorPosition: 412,
        errorClass: 'LlmBadResponseError',
        lastError: 'AI director returned invalid JSON plan at position 412',
      },
      category: 'format_error',
      match: /format error/,
    },
    {
      name: 'empty_response',
      report: {
        modelUsed: 'gemini-2.5-flash',
        responseFailureKind: 'empty',
        errorClass: 'LlmBadResponseError',
        lastError: 'Model returned empty stream (STOP).',
      },
      category: 'empty_response',
      match: /empty response/,
    },
    {
      name: 'app_code_error',
      report: {
        modelUsed: 'gemini-2.5-flash',
        calls: 0,
        errorClass: 'TypeError',
        lastError: 'Cannot read properties of undefined (reading scenes)',
        callTimeline: [],
      },
      category: 'app_code_error',
      match: /code error in our app/,
    },
  ];

  for (const c of cases) {
    const res = computeGenerationVerdict(c.report);
    assert.equal(res.category, c.category, `case ${c.name} category`);
    assert.match(res.verdict, c.match, `case ${c.name} verdict`);
  }
});

test('Generation Inspector keeps last 10 runs in localStorage with full per-call timeline', async () => {
  await withMockLocalStorage(() => {
    clearGenerationHistory();
    for (let i = 1; i <= 14; i++) {
      saveGenerationReportToHistory({
        createdAt: `2026-12-08T00:00:${String(i).padStart(2, '0')}.000Z`,
        modelUsed: `model-${i}`,
        modelChain: [`model-${i}`],
        calls: 1,
        promptTokens: 100 + i,
        outputTokens: 200 + i,
        thoughtTokens: 0,
        totalTokens: 300 + i * 2,
        finishReason: 'STOP',
        usedFallback: i % 2 === 0,
        fallbackUsed: i % 2 === 0,
        switchReasons: [],
        shotsPerKind: {},
        qualityFixes: 0,
        componentsUsed: {},
        stageTimesMs: {},
        look: 'midnight',
        callTimeline: [
          {
            id: `call-${i}`,
            label: 'plan',
            stage: 'plan',
            startMs: 0,
            durationMs: 1200 + i,
            model: `model-${i}`,
            requestSent: true,
            httpStatus: 200,
            headersMs: 110,
            firstDataMs: 320,
            finishReason: 'STOP',
            promptTokens: 100 + i,
            outputTokens: 200 + i,
            thoughtTokens: 0,
            maxOutputTokens: 3200,
            parseStatus: 'ok',
            attempts: 2,
            retries: 1,
            switches: 0,
            usedFallback: i % 2 === 0,
        fallbackUsed: i % 2 === 0,
            status: 'ok',
          },
        ],
      });
    }

    const history = loadGenerationHistory();
    assert.equal(history.length, MAX_STORED_GENERATION_RECORDS);
    assert.equal(history[0].modelUsed, 'model-14');
    assert.equal(history[9].modelUsed, 'model-5');
    assert.equal(history[0].callTimeline[0].requestSent, true);
    assert.equal(history[0].callTimeline[0].httpStatus, 200);
    assert.equal(history[0].callTimeline[0].headersMs, 110);
    assert.equal(history[0].callTimeline[0].firstDataMs, 320);
    assert.equal(history[0].callTimeline[0].parseStatus, 'ok');
    assert.equal(history[0].callTimeline[0].retries, 1);

    clearGenerationHistory();
    assert.equal(loadGenerationHistory().length, 0);
  });
});

test('runConnectionCheck classifies missing key, OK, 401, 429, 503, 404, timeout, and offline', async () => {
  resetModelHealth();
  resetRejectedThinkingCache();
  const fakeKey = 'AIzaSyDiagKeyTest_0000111122223333';

  // 1. Missing key -> zero network calls
  let fetches = 0;
  const noKeyRes = await runConnectionCheck({
    apiKey: '',
    model: 'gemini-2.5-flash',
    _fetch: async () => {
      fetches += 1;
      return makeSseResponse('OK');
    },
  });
  assert.equal(noKeyRes.ok, false);
  assert.equal(noKeyRes.keyPresent, false);
  assert.equal(noKeyRes.keyMasked, 'none');
  assert.equal(noKeyRes.requestSent, false);
  assert.equal(fetches, 0);

  // 2. Valid 200 OK with deterministic timestamps
  let tick = 1000;
  const okRes = await runConnectionCheck({
    apiKey: fakeKey,
    model: 'gemini-2.5-flash',
    _now: () => tick,
    _fetch: async () => {
      tick += 45;
      return makeSseResponse('OK');
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.keyPresent, true);
  assert.equal(okRes.keyMasked, 'AIza...3333');
  assert.equal(okRes.keyMasked.includes('00001111'), false);
  assert.equal(okRes.resultLabel, 'OK');
  assert.equal(okRes.httpStatus, 200);
  assert.equal(okRes.requestSent, true);
  assert.equal(typeof okRes.headersMs, 'number');
  assert.equal(typeof okRes.firstDataMs, 'number');

  // 3. Error statuses (401, 429, 503, 404) with 1 request each
  const statusCases = [
    { status: 401, body: { error: { message: 'API_KEY_INVALID' } }, cat: 'key_rejected', label: 'key rejected' },
    { status: 429, body: { error: { message: 'Quota exceeded' } }, cat: 'rate_limit', label: 'quota or rate limit' },
    { status: 503, body: { error: { message: 'Service experiencing high demand' } }, cat: 'google_busy', label: 'Google busy' },
    { status: 404, body: { error: { message: 'models/bad-model is not found' } }, cat: 'model_not_found', label: 'model not found' },
  ];
  for (const sc of statusCases) {
    resetModelHealth();
    let count = 0;
    const res = await runConnectionCheck({
      apiKey: fakeKey,
      model: 'gemini-2.5-flash',
      _fetch: async () => {
        count += 1;
        return makeJsonResponse(sc.status, sc.body);
      },
    });
    assert.equal(count, 1, `status ${sc.status} should send 1 request`);
    assert.equal(res.ok, false);
    assert.equal(res.category, sc.cat);
    assert.equal(res.resultLabel, sc.label);
    assert.equal(res.httpStatus, sc.status);
    assert.equal(res.requestSent, true);
  }

  // 4. Offline navigator.onLine = false -> 0 fetches, no internet
  const prevNav = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine: false },
  });
  try {
    let offlineFetches = 0;
    const offlineRes = await runConnectionCheck({
      apiKey: fakeKey,
      model: 'gemini-2.5-flash',
      _fetch: async () => {
        offlineFetches += 1;
        return makeSseResponse('OK');
      },
    });
    assert.equal(offlineFetches, 0);
    assert.equal(offlineRes.ok, false);
    assert.equal(offlineRes.category, 'no_internet');
    assert.equal(offlineRes.requestSent, false);
  } finally {
    if (prevNav === undefined) {
      delete globalThis.navigator;
    } else {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: prevNav,
      });
    }
  }
});

test('runSelectedModelsDiagnostics fires exact N requests matching selected models + notes thinking adjustment', async () => {
  resetModelHealth();
  resetRejectedThinkingCache();

  const avail = makeModels(
    'gemini-2.5-flash',
    'gemini-3.8-flash',
    'gemini-2.5-pro',
    'gemini-missing-x'
  );
  const plan = getSelectedModelsForDiagnostics({
    primaryModel: 'gemini-2.5-flash',
    fallbackOrder: ['gemini-3.8-flash', 'gemini-2.5-pro', 'gemini-missing-x'],
    backupEnabled: true,
    availableModels: avail,
  });
  assert.equal(plan.count, 4);
  assert.deepEqual(plan.models, [
    'gemini-2.5-flash',
    'gemini-3.8-flash',
    'gemini-2.5-pro',
    'gemini-missing-x',
  ]);

  const seenUrls = [];
  const res = await runSelectedModelsDiagnostics({
    apiKey: 'AIzaSySelectedModelsKey_99887766',
    models: plan.models,
    availableModels: avail,
    _fetch: async (url, init) => {
      const u = String(url);
      seenUrls.push(u);
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      if (u.includes('gemini-3.8-flash') && parsedBody?.generationConfig?.thinkingConfig) {
        return makeJsonResponse(400, {
          error: { message: 'Thinking level MINIMAL is not supported for this model' },
        });
      }
      if (u.includes('gemini-2.5-pro')) {
        return makeJsonResponse(503, { error: { message: 'high demand' } });
      }
      if (u.includes('gemini-missing-x')) {
        return makeJsonResponse(404, { error: { message: 'was not found' } });
      }
      return makeSseResponse('OK');
    },
  });

  // 3 normal models * 1 request + gemini-3.8-flash retry once without thinking = 5 fetches, requestsUsed tracks model results or actual requests
  assert.equal(res.results.length, 4);
  assert.equal(res.results[0].ok, true);
  assert.equal(res.results[0].role, 'primary');
  assert.equal(res.results[0].badge, 'OK');

  assert.equal(res.results[1].ok, true);
  assert.equal(res.results[1].thinkingAdjusted, true);
  assert.match(res.results[1].reason, /thinking setting adjusted/i);

  assert.equal(res.results[2].ok, false);
  assert.equal(res.results[2].badge, 'Google busy');

  assert.equal(res.results[3].ok, false);
  assert.equal(res.results[3].badge, 'Not found');

  // When no thinking-400 adjustment occurs, exact N HTTP fetches occur
  resetModelHealth();
  resetRejectedThinkingCache();
  let exactFetches = 0;
  const simplePlan = getSelectedModelsForDiagnostics({
    primaryModel: 'gemini-2.5-flash',
    fallbackOrder: ['gemini-2.5-pro'],
    backupEnabled: true,
    availableModels: avail,
  });
  const simpleRes = await runSelectedModelsDiagnostics({
    apiKey: 'AIzaSySelectedModelsKey_99887766',
    models: simplePlan.models,
    availableModels: avail,
    _fetch: async () => {
      exactFetches += 1;
      return makeSseResponse('OK');
    },
  });
  assert.equal(exactFetches, simplePlan.count);
  assert.equal(simpleRes.requestsUsed, simplePlan.count);
});

test('runSamplePlanDiagnostics uses real plan prompt & token cap and catches MAX_TOKENS truncation vs invalid JSON vs OK', async () => {
  resetModelHealth();
  resetRejectedThinkingCache();

  const avail = makeModels('gemini-3.5-flash-lite');
  const expectedCap = computePlanMaxOutputTokens({
    sceneCount: 5,
    isScriptMode: true,
    hasSharedDirection: false,
    language: 'en',
    modelId: 'gemini-3.5-flash-lite',
    availableModels: avail,
  });

  // 1. Cut off at token limit (MAX_TOKENS + truncated JSON)
  let capturedBody = null;
  const truncRes = await runSamplePlanDiagnostics({
    apiKey: 'AIzaSyPlanCheckKey_12345678',
    model: 'gemini-3.5-flash-lite',
    availableModels: avail,
    _fetch: async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return makeSseResponse('{"title":"Why Mobile Videos Lose Viewers","scenes":[{"id":"scene_1"', {
        finishReason: 'MAX_TOKENS',
        promptTokenCount: 1950,
        candidatesTokenCount: expectedCap,
      });
    },
  });

  assert.ok(capturedBody);
  assert.equal(capturedBody.generationConfig.maxOutputTokens, expectedCap);
  assert.match(JSON.stringify(capturedBody.contents), /mobile videos lose viewers/i);
  assert.equal(truncRes.ok, false);
  assert.equal(truncRes.category, 'token_limit');
  assert.equal(truncRes.finishReason, 'MAX_TOKENS');
  assert.equal(truncRes.outputTokens, expectedCap);
  assert.equal(truncRes.maxOutputTokens, expectedCap);
  assert.equal(truncRes.jsonValid, false);
  assert.match(truncRes.verdict, /Cut off by token limit/i);

  // 2. Invalid JSON with STOP finishReason
  const invalidJsonRes = await runSamplePlanDiagnostics({
    apiKey: 'AIzaSyPlanCheckKey_12345678',
    model: 'gemini-3.5-flash-lite',
    availableModels: avail,
    _fetch: async () =>
      makeSseResponse('{"title":"Bad Json","scenes":[bad token here]}', {
        finishReason: 'STOP',
        promptTokenCount: 1950,
        candidatesTokenCount: 420,
      }),
  });
  assert.equal(invalidJsonRes.ok, false);
  assert.equal(invalidJsonRes.category, 'format_error');
  assert.equal(invalidJsonRes.jsonValid, false);
  assert.match(invalidJsonRes.verdict, /Format error/i);

  // 3. Valid sample plan response
  const okPlanRes = await runSamplePlanDiagnostics({
    apiKey: 'AIzaSyPlanCheckKey_12345678',
    model: 'gemini-3.5-flash-lite',
    availableModels: avail,
    _fetch: async () =>
      makeSseResponse(makeSamplePlanJson(5), {
        finishReason: 'STOP',
        promptTokenCount: 1950,
        candidatesTokenCount: 980,
      }),
  });
  assert.equal(okPlanRes.ok, true);
  assert.equal(okPlanRes.category, 'ok');
  assert.equal(okPlanRes.jsonValid, true);
  assert.equal(okPlanRes.sceneCount, 5);
  assert.equal(okPlanRes.outputTokens, 980);
  assert.equal(okPlanRes.maxOutputTokens, expectedCap);
  assert.match(okPlanRes.verdict, /OK — valid 5-scene plan/);

  // 4. Copy diagnostics text contains zero leaked keys or script body
  const copyText = formatDiagnosticsCopyText({
    planCall: okPlanRes,
  });
  assert.equal(copyText.includes('12345678'), false);
  assert.equal(copyText.includes(SAMPLE_DIAGNOSTIC_SCRIPT), false);
});
