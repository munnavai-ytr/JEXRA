import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeCoverageRepairMaxOutputTokens,
  computeCustomArtMaxOutputTokens,
  computePlanMaxOutputTokens,
  computePlanRetryMaxOutputTokens,
  computeReviewCritiqueMaxOutputTokens,
  computeReviewRewriteMaxOutputTokens,
  computeSkillApplyMaxOutputTokens,
  computeSkillSelectMaxOutputTokens,
  computeStoryboardRepairMaxOutputTokens,
  extractJsonErrorPosition,
  measurePlanOutputTokens,
  resolveModelOutputTokenLimit,
} from '../lib/engine/planTokenBudget.ts';
import {
  runCodeToVideoEngine,
  tryStrictTruncatedPlanRepair,
} from '../services/engine/codeGenerator.ts';
import { resolveCustomHeroArt } from '../lib/engine/customArt.ts';
import { runSkillDirector } from '../services/engine/skillDirector.ts';
import { GlobalDeadline, ReportAccumulator } from '../services/engine/reliableGemini.ts';
import { describeGeneratorError } from '../services/videoGenerator.ts';
import { callGemini, callGeminiStream, resetModelHealth } from '../services/gemini.ts';
import { LlmBadResponseError } from '../lib/llm/provider.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';

const VALID_VIDEO_CODE = `
function renderFrame(ctx, state, api) {
  const w = state.width;
  const h = state.height;
  const S = Math.min(w, h);
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, w, h);
  api.drawGlowOrb(ctx, w * 0.5, h * 0.35, S * 0.35, '#38bdf8', 0.25);
  api.drawTextBox(ctx, state.title || 'Solar Engine', {
    x: w * 0.08,
    y: h * 0.45,
    maxWidth: w * 0.84,
    maxHeight: h * 0.25,
    fontSize: Math.round(S * 0.068),
    fontWeight: 700,
    color: '#f8fafc',
    align: 'center',
    language: state.language,
    fontFamily: 'Inter',
  });
}
`;

function makeModel(id, outputTokenLimit) {
  return {
    id,
    name: `models/${id}`,
    displayName: id,
    description: '',
    supportedGenerationMethods: ['generateContent'],
    ...(outputTokenLimit !== undefined ? { outputTokenLimit } : {}),
  };
}

function makeCompletePlanJson(sceneCount = 4, beatIdsPerScene) {
  const scenes = Array.from({ length: sceneCount }, (_, i) => ({
    id: `scene_${i + 1}`,
    label: `Scene ${i + 1}`,
    start: i * 4,
    end: (i + 1) * 4,
    ...(beatIdsPerScene?.[i] ? { beatIds: beatIdsPerScene[i] } : { narration: `Point ${i + 1} explains concrete step.` }),
    visualConcept: `Clean visual anchor ${i + 1}`,
    primaryText: `Headline ${i + 1}`,
    secondaryText: `Clear metric step ${i + 1} with 24% gain`,
    motif: ['ring', 'bars', 'cards', 'wave', 'orbit', 'split'][i % 6],
    transition: ['crossfade', 'accent-wipe', 'slide-left', 'scale-through'][i % 4],
    transitionIn: ['crossfade', 'accent-wipe', 'slide-left', 'scale-through'][i % 4],
    transitionOut: 'crossfade',
    mainSubject: 'motorcycle',
    visualNeed: i % 2 === 0 ? 'literal_subject' : 'chart',
    visualMedium: i % 2 === 0 ? 'literal_illustration' : 'chart',
    art: [{ subject: 'motorcycle', artId: 'motorcycle', role: 'hero' }],
    composition: { layout: ['hero-center', 'split-left', 'top-bottom', 'stat-stage'][i % 4] },
  }));
  return JSON.stringify({
    title: 'Recovered Video Plan',
    language: 'en',
    totalDuration: sceneCount * 4,
    palette: ['#0b1020', '#171f36', '#38bdf8', '#f59e0b', '#f8fafc', '#94a3b8'],
    fontFamily: 'Inter',
    visualStyle: 'Crisp editorial motion',
    creativeDirection: {
      contentKind: 'tech',
      artDirection: 'Editorial dark contrast vector style',
      paletteRoles: {
        background: '#0b1020',
        backgroundAlt: '#171f36',
        surface: '#1e293b',
        accent: '#38bdf8',
        accent2: '#f59e0b',
        text: '#f8fafc',
        muted: '#94a3b8',
      },
      transitionVocabulary: ['crossfade', 'accent-wipe', 'slide-left', 'scale-through'],
    },
    scenes,
  });
}

test('Plan token measurement scales cleanly across N=6, 8, 12, 16 and never exceeds model outputTokenLimit', () => {
  const m = measurePlanOutputTokens({ sceneCounts: [6, 8, 12, 16], isScriptMode: true });
  assert.ok(m.tokensPerScene > 100, `Expected measurable tokens/scene, got ${m.tokensPerScene}`);
  assert.ok(m.headerTokens > 100, `Expected positive headerTokens, got ${m.headerTokens}`);
  assert.ok(m.bySceneCount[6].tokens < m.bySceneCount[8].tokens);
  assert.ok(m.bySceneCount[8].tokens < m.bySceneCount[12].tokens);
  assert.ok(m.bySceneCount[12].tokens < m.bySceneCount[16].tokens);

  const bigModel = [makeModel('gemini-2.5-flash', 65536)];
  const cap6 = computePlanMaxOutputTokens({
    sceneCount: 6,
    isScriptMode: false,
    modelId: 'gemini-2.5-flash',
    availableModels: bigModel,
  });
  const cap12 = computePlanMaxOutputTokens({
    sceneCount: 12,
    isScriptMode: true,
    modelId: 'gemini-2.5-flash',
    availableModels: bigModel,
  });
  assert.ok(cap12 > cap6, `Expected 12-scene cap (${cap12}) > 6-scene cap (${cap6})`);

  // Small model outputTokenLimit=4096 must NEVER be exceeded across any helper
  const smallModels = [makeModel('small-lite', 4096)];
  assert.equal(resolveModelOutputTokenLimit('small-lite', smallModels), 4096);
  assert.equal(resolveModelOutputTokenLimit('unknown-model', []), 8192);

  for (const cap of [
    computePlanMaxOutputTokens({ sceneCount: 16, isScriptMode: true, modelId: 'small-lite', availableModels: smallModels }),
    computePlanRetryMaxOutputTokens({ previousMaxOutputTokens: 3200, sceneCount: 16, isScriptMode: true, modelId: 'small-lite', availableModels: smallModels }),
    computeCoverageRepairMaxOutputTokens({ uncoveredBeatCount: 8, modelId: 'small-lite', availableModels: smallModels, retry: true }),
    computeStoryboardRepairMaxOutputTokens({ flaggedSceneCount: 8, modelId: 'small-lite', availableModels: smallModels, retry: true }),
    computeSkillSelectMaxOutputTokens({ maxSections: 20, modelId: 'small-lite', availableModels: smallModels, retry: true }),
    computeSkillApplyMaxOutputTokens({ sourceText: 'word '.repeat(2500), mode: 'script', modelId: 'small-lite', availableModels: smallModels, retry: true }),
    computeReviewCritiqueMaxOutputTokens({ shotCount: 24, modelId: 'small-lite', availableModels: smallModels, retry: true }),
    computeReviewRewriteMaxOutputTokens({ flaggedCount: 6, modelId: 'small-lite', availableModels: smallModels, retry: true }),
    computeCustomArtMaxOutputTokens({ itemCount: 3, modelId: 'small-lite', availableModels: smallModels, retry: true }),
  ]) {
    assert.ok(cap <= 4096, `Budget helper exceeded model outputTokenLimit 4096: got ${cap}`);
  }
});

test('Plan call MAX_TOKENS triggers same-model compact retry with higher cap (no backup switch)', async () => {
  const models = [makeModel('gemini-3.5-flash-lite', 65536), makeModel('gemini-2.5-flash', 65536)];
  const streamCalls = [];

  const mockProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) { return m || 'gemini-3.5-flash-lite'; },
    async generate() { throw new Error('unused'); },
    async stream(req) {
      streamCalls.push({
        model: req.model,
        maxOutputTokens: req.maxOutputTokens,
        prompt: req.prompt,
        backupEnabled: req.backupEnabled,
      });
      if (req.responseMimeType === 'application/json') {
        if (streamCalls.length === 1) {
          // Cut off cleanly mid-array on first attempt
          return {
            text: '{"title":"Partial","scenes":[{"id":"scene_1","label":"One","start":0,"end":4,"visualConcept":"motorcycle","primaryText":"Hello","motif":"ring"}',
            modelUsed: 'gemini-3.5-flash-lite',
            usedFallback: false,
            attempts: 1,
            finishReason: 'MAX_TOKENS',
            usage: { prompt: 1200, output: 3300, thoughts: 0, total: 4500 },
            raw: null,
          };
        }
        return {
          text: makeCompletePlanJson(6),
          modelUsed: 'gemini-3.5-flash-lite',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 1100, output: 2100, thoughts: 0, total: 3200 },
          raw: null,
        };
      }
      return {
        text: VALID_VIDEO_CODE,
        modelUsed: 'gemini-3.5-flash-lite',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 900, output: 800, thoughts: 0, total: 1700 },
        raw: null,
      };
    },
  };

  const result = await runCodeToVideoEngine(
    {
      title: 'Solar Test',
      mode: 'idea',
      promptText: 'Explain solar energy microgrids with crisp animated motion.',
      aspect: '16:9',
      duration: '30s',
      resolution: '720p',
      model: 'gemini-3.5-flash-lite',
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash'],
      provider: mockProvider,
      forceRestart: true,
      suppressSwitchToast: true,
    },
    { qualityMode: 'fast', availableModels: models }
  );

  assert.equal(result.modelUsed, 'gemini-3.5-flash-lite');
  assert.equal(streamCalls.length, 3); // plan -> plan-retry (same model) -> code-write
  assert.equal(streamCalls[1].model, 'gemini-3.5-flash-lite');
  assert.equal(streamCalls[1].backupEnabled, false);
  assert.ok(streamCalls[1].maxOutputTokens > streamCalls[0].maxOutputTokens);
  assert.ok(streamCalls[1].prompt.includes('COMPACT SCHEMA MODE'));
  assert.equal(result.report?.callTimeline[0].responseFailureKind, 'truncated');
  assert.equal(result.report?.callTimeline[0].status, 'ok');
  assert.ok((result.report?.callTimeline[0].jsonErrorPosition ?? -1) >= 0);
});

test('Plan call invalid JSON (STOP or UNKNOWN finishReason) triggers same-model retry and recovers', async () => {
  const models = [makeModel('gemini-3.5-flash-lite', 65536)];
  let planCallCount = 0;

  const mockProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) { return m || 'gemini-3.5-flash-lite'; },
    async generate() { throw new Error('unused'); },
    async stream(req) {
      if (req.responseMimeType === 'application/json') {
        planCallCount += 1;
        if (planCallCount === 1) {
          return {
            text: '{"title":"Bad","scenes":[{"id":"scene_1","label":"L","primaryText":"P" "secondaryText":"missing comma"}]}',
            modelUsed: 'gemini-3.5-flash-lite',
            usedFallback: false,
            attempts: 1,
            finishReason: 'UNKNOWN',
            usage: { prompt: 1000, output: 450, thoughts: 0, total: 1450 },
            raw: null,
          };
        }
        return {
          text: makeCompletePlanJson(6),
          modelUsed: 'gemini-3.5-flash-lite',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 1000, output: 1900, thoughts: 0, total: 2900 },
          raw: null,
        };
      }
      return {
        text: VALID_VIDEO_CODE,
        modelUsed: 'gemini-3.5-flash-lite',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 800, output: 700, thoughts: 0, total: 1500 },
        raw: null,
      };
    },
  };

  const result = await runCodeToVideoEngine(
    {
      title: 'Format Error Retry',
      mode: 'idea',
      promptText: 'How electric motors convert current into torque cleanly.',
      aspect: '16:9',
      duration: '30s',
      resolution: '720p',
      model: 'gemini-3.5-flash-lite',
      backupEnabled: false,
      provider: mockProvider,
      forceRestart: true,
    },
    { qualityMode: 'fast', availableModels: models }
  );

  assert.equal(planCallCount, 2);
  assert.equal(result.report?.callTimeline[0].responseFailureKind, 'invalid_json');
  assert.equal(result.report?.callTimeline[0].finishReason, 'UNKNOWN');
});

test('Strict truncated tail repair accepts ONLY complete script beats (never silently drops beats)', () => {
  const scriptText =
    'Beat one explains solar collection cleanly.\nBeat two shows battery storage capacity.\nBeat three shows grid stability savings.';
  const analysis = analyzeEngineInput({
    title: 'Solar Script',
    mode: 'script',
    inputMode: 'script',
    promptText: '',
    scriptText,
    duration: '15s',
  });
  const beatIds = analysis.scriptMap.beats.map((b) => b.beatId);
  assert.equal(beatIds.length, 3);

  // Case A: All 3 beats covered inside complete scenes, only trailing metadata cut off -> OK to salvage
  const truncatedButCompleteBeats =
    `{"title":"Solar Script","language":"en","totalDuration":15,"scenes":[` +
    `{"id":"scene_1","label":"B1","start":0,"end":5,"beatIds":["${beatIds[0]}"],"visualConcept":"solar","primaryText":"Collection","motif":"ring","transition":"crossfade"},` +
    `{"id":"scene_2","label":"B2","start":5,"end":10,"beatIds":["${beatIds[1]}"],"visualConcept":"battery","primaryText":"Storage","motif":"bars","transition":"slide-left"},` +
    `{"id":"scene_3","label":"B3","start":10,"end":15,"beatIds":["${beatIds[2]}"],"visualConcept":"grid","primaryText":"Stability","motif":"orbit","transition":"fade"}` +
    `],"continuityNotes":{"tone":"cut_off_mid_str`;

  const salvaged = tryStrictTruncatedPlanRepair({
    rawText: truncatedButCompleteBeats,
    analysis,
    fallbackTitle: 'Solar Script',
    expectedSceneCount: 3,
  });
  assert.ok(salvaged, 'Should salvage when all 3 script beats are already intact');
  assert.equal(salvaged.plan.scenes.length, 3);

  // Case B: Scene 3 cut off mid-object -> Beat 3 NOT covered -> MUST return null!
  const truncatedMissingBeat3 =
    `{"title":"Solar Script","language":"en","totalDuration":15,"scenes":[` +
    `{"id":"scene_1","label":"B1","start":0,"end":5,"beatIds":["${beatIds[0]}"],"visualConcept":"solar","primaryText":"Collection","motif":"ring","transition":"crossfade"},` +
    `{"id":"scene_2","label":"B2","start":5,"end":10,"beatIds":["${beatIds[1]}"],"visualConcept":"battery","primaryText":"Storage","motif":"bars","transition":"slide-left"},` +
    `{"id":"scene_3","label":"B3","beatIds":["${beatIds[2]}"],"primaryText":"Cut off`;

  const rejected = tryStrictTruncatedPlanRepair({
    rawText: truncatedMissingBeat3,
    analysis,
    fallbackTitle: 'Solar Script',
    expectedSceneCount: 3,
  });
  assert.equal(rejected, null, 'Must NEVER drop Beat 3 silently via truncated tail repair');
});

test('Repeated plan truncation switches strictly to user backup model when enabled, and stops when disabled', async () => {
  const models = [
    makeModel('primary-lite', 8192),
    makeModel('user-backup', 65536),
    makeModel('unselected-other', 65536),
  ];

  const calledModels = [];
  const backupProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) { return m || 'primary-lite'; },
    async generate() { throw new Error('unused'); },
    async stream(req) {
      calledModels.push(req.model);
      if (req.responseMimeType === 'application/json') {
        if (req.model === 'primary-lite') {
          return {
            text: '{"title":"Truncated","scenes":[{"id":"scene_1","primaryText":"cut',
            modelUsed: 'primary-lite',
            usedFallback: false,
            attempts: 1,
            finishReason: 'MAX_TOKENS',
            usage: { prompt: 1200, output: 8192, thoughts: 0, total: 9392 },
            raw: null,
          };
        }
        return {
          text: makeCompletePlanJson(6),
          modelUsed: 'user-backup',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 1200, output: 1900, thoughts: 0, total: 3100 },
          raw: null,
        };
      }
      return {
        text: VALID_VIDEO_CODE,
        modelUsed: req.model || 'user-backup',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 900, output: 700, thoughts: 0, total: 1600 },
        raw: null,
      };
    },
  };

  const okRes = await runCodeToVideoEngine(
    {
      title: 'Backup Plan Switch',
      mode: 'idea',
      promptText: 'Visualize how container cranes unload ships efficiently.',
      aspect: '16:9',
      duration: '30s',
      resolution: '720p',
      model: 'primary-lite',
      backupEnabled: true,
      fallbackOrder: ['user-backup'],
      provider: backupProvider,
      forceRestart: true,
      suppressSwitchToast: true,
    },
    { qualityMode: 'fast', availableModels: models }
  );

  assert.equal(okRes.modelUsed, 'user-backup');
  assert.deepEqual(calledModels, ['primary-lite', 'primary-lite', 'user-backup', 'user-backup']);
  assert.ok(!calledModels.includes('unselected-other'));

  // Now test backupEnabled: false -> must NOT touch user-backup and must throw honest truncation error
  const noBackupCalled = [];
  await assert.rejects(
    async () => {
      await runCodeToVideoEngine(
        {
          title: 'No Backup Test',
          mode: 'idea',
          promptText: 'Visualize container cranes cleanly.',
          aspect: '16:9',
          duration: '30s',
          resolution: '720p',
          model: 'primary-lite',
          backupEnabled: false,
          fallbackOrder: ['user-backup'],
          provider: {
            ...backupProvider,
            async stream(req) {
              noBackupCalled.push(req.model);
              return {
                text: '{"title":"Truncated","scenes":[{"id":"scene_1","primaryText":"cut',
                modelUsed: 'primary-lite',
                usedFallback: false,
                attempts: 1,
                finishReason: 'MAX_TOKENS',
                usage: { prompt: 1500, output: 8192, thoughts: 0, total: 9692 },
                raw: null,
              };
            },
          },
          forceRestart: true,
          suppressSwitchToast: true,
        },
        { qualityMode: 'fast', availableModels: models }
      );
    },
    (err) => {
      assert.ok(err instanceof LlmBadResponseError);
      assert.equal(err.finishReason, 'MAX_TOKENS');
      assert.equal(err.responseFailureKind, 'truncated');
      assert.equal(err.noBackupModelsSelected, true);

      const info = describeGeneratorError(err, { currentModel: 'primary-lite', availableModels: models });
      assert.match(info.message, /cut off \(token limit\)/i);
      assert.doesNotMatch(info.message, /\bblocked\b/i);
      assert.ok(info.technicalDetails?.some((l) => l.includes('Finish reason: MAX_TOKENS')));
      assert.ok(info.technicalDetails?.some((l) => l.includes('Output tokens: 8192')));
      assert.ok(info.technicalDetails?.some((l) => l.includes('JSON error position:')));
      return true;
    }
  );
  assert.deepEqual(noBackupCalled, ['primary-lite', 'primary-lite']);
});

test('describeGeneratorError produces honest messages for MAX_TOKENS, format error, and real SAFETY block', () => {
  assert.equal(
    extractJsonErrorPosition("Expected ',' or ']' after array element at position 11000"),
    11000
  );

  const truncatedErr = new LlmBadResponseError(
    "AI director returned invalid JSON plan: Expected ',' or ']' at position 11000",
    {
      model: 'gemini-3.5-flash-lite',
      stage: 'Planning video',
      callLabel: 'code-video-plan',
      finishReason: 'MAX_TOKENS',
      maxOutputTokens: 3600,
      usage: { prompt: 2324, output: 3336, thoughts: 0, total: 5660 },
      jsonErrorPosition: 11000,
      responseFailureKind: 'truncated',
    }
  );
  const truncUi = describeGeneratorError(truncatedErr);
  assert.match(truncUi.message, /cut off \(token limit\)/i);
  assert.doesNotMatch(truncUi.message, /\bblocked\b/i);
  assert.ok(truncUi.technicalDetails?.includes('Finish reason: MAX_TOKENS'));
  assert.ok(truncUi.technicalDetails?.includes('Output tokens: 3336 / cap 3600'));
  assert.ok(truncUi.technicalDetails?.includes('JSON error position: 11000'));

  const syntaxErr = new LlmBadResponseError(
    'AI director returned invalid JSON plan: Unexpected token at position 3685',
    {
      model: 'gemini-3.5-flash-lite',
      finishReason: 'UNKNOWN',
      maxOutputTokens: 4200,
      usage: { prompt: 2000, output: 900, thoughts: 0, total: 2900 },
      jsonErrorPosition: 3685,
      responseFailureKind: 'invalid_json',
    }
  );
  const synUi = describeGeneratorError(syntaxErr);
  assert.match(synUi.message, /format error/i);
  assert.doesNotMatch(synUi.message, /\bblocked\b/i);
  assert.ok(synUi.technicalDetails?.includes('Finish reason: UNKNOWN'));
  assert.ok(synUi.technicalDetails?.includes('JSON error position: 3685'));

  const safetyErr = new LlmBadResponseError('Gemini stream blocked (SAFETY)', {
    model: 'gemini-2.5-flash',
    finishReason: 'SAFETY',
    responseFailureKind: 'safety_blocked',
  });
  const safeUi = describeGeneratorError(safetyErr);
  assert.match(safeUi.message, /blocked by safety/i);
});

test('callGemini & callGeminiStream report UNKNOWN (not STOP) when candidate finishReason is missing', async () => {
  resetModelHealth();
  const mockFetchGenerate = async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'hello' }] } }],
        usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const genRes = await callGemini('test-prompt', {
    apiKey: 'AIzaTestMissingFinish1',
    model: 'gemini-2.5-flash',
    availableModels: [makeModel('gemini-2.5-flash')],
    _fetch: mockFetchGenerate,
  });
  assert.equal(genRes.finishReason, 'UNKNOWN');

  const ssePayload = JSON.stringify({
    candidates: [{ content: { parts: [{ text: '{"a":1' }] } }],
    usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4, totalTokenCount: 12 },
  });
  const streamRes = await callGeminiStream('test-stream', {
    apiKey: 'AIzaTestMissingFinish2',
    model: 'gemini-2.5-flash',
    availableModels: [makeModel('gemini-2.5-flash')],
    _fetch: async () =>
      new Response(`data: ${ssePayload}\n\n`, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
  });
  assert.equal(streamRes.finishReason, 'UNKNOWN');
});

test('Secondary JSON callers (skill-apply & code-video-custom-art) retry once on MAX_TOKENS', async () => {
  let artCalls = 0;
  const report = new ReportAccumulator();
  const artRes = await resolveCustomHeroArt({
    scenes: [
      {
        id: 'scene_1',
        art: [{ subject: 'Quantum Spectrometer Device', artId: null, role: 'hero' }],
      },
    ],
    palette: ['#0b1020', '#38bdf8', '#f8fafc'],
    styleKey: 'editorial-dark',
    model: 'gemini-3.5-flash-lite',
    availableModels: [makeModel('gemini-3.5-flash-lite', 16384)],
    deadline: new GlobalDeadline(30_000),
    report,
    provider: {
      name: 'mock',
      capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
      async resolveModel(m) { return m || 'gemini-3.5-flash-lite'; },
      async generate() { throw new Error('unused'); },
      async stream() {
        artCalls += 1;
        if (artCalls === 1) {
          return {
            text: '{"specs":[{"id":"quantum-spectrometer-device","subject":"Quantum',
            modelUsed: 'gemini-3.5-flash-lite',
            usedFallback: false,
            attempts: 1,
            finishReason: 'MAX_TOKENS',
            usage: { prompt: 300, output: 1900, thoughts: 0, total: 2200 },
            raw: null,
          };
        }
        return {
          text: JSON.stringify({
            specs: [
              {
                id: 'quantum-spectrometer-device',
                subject: 'Quantum Spectrometer Device',
                aspect: 1,
                layers: [
                  { path: 'M 15 20 L 85 20 L 85 80 L 15 80 Z', fill: '#38bdf8' },
                  { path: 'M 28 32 L 72 32 L 72 68 L 28 68 Z', fill: '#0b1020' },
                ],
                anchors: { center: { x: 50, y: 50 } },
              },
            ],
          }),
          modelUsed: 'gemini-3.5-flash-lite',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 320, output: 450, thoughts: 0, total: 770 },
          raw: null,
        };
      },
    },
  });

  assert.equal(artCalls, 2);
  assert.ok(artRes.customSpecs['custom-quantum-spectrometer-device']);
  assert.equal(report.callTimeline[0].responseFailureKind, 'truncated');

  // Now verify skill-apply retry on MAX_TOKENS
  let skillCalls = 0;
  const skillReport = new ReportAccumulator();
  const skillRes = await runSkillDirector({
    sourceText: 'Explain why solid-state batteries charge in 10 minutes.',
    mode: 'idea',
    skill: {
      id: 'sk1',
      name: 'Tech Hook',
      contentHash: 'h1',
      outline: [{ id: 's0', fileName: 'hook.md', title: 'Hook', firstLine: 'Start fast', index: 0, charCount: 120 }],
    },
    model: 'gemini-3.5-flash-lite',
    availableModels: [makeModel('gemini-3.5-flash-lite', 16384)],
    loadSections: async () => [{ skillId: 'sk1', sectionId: 's0', fileName: 'hook.md', title: 'Hook', index: 0, text: 'Lead with bold timing claim.' }],
    deadline: new GlobalDeadline(30_000),
    report: skillReport,
    provider: {
      name: 'mock',
      capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
      async resolveModel(m) { return m || 'gemini-3.5-flash-lite'; },
      async generate() { throw new Error('unused'); },
      async stream() {
        skillCalls += 1;
        if (skillCalls === 1) {
          return {
            text: '{"polishedText":"Solid-state batteries reach 80% in 10 minutes',
            modelUsed: 'gemini-3.5-flash-lite',
            usedFallback: false,
            attempts: 1,
            finishReason: 'MAX_TOKENS',
            usage: { prompt: 400, output: 1500, thoughts: 0, total: 1900 },
            raw: null,
          };
        }
        return {
          text: JSON.stringify({
            polishedText: 'Solid-state batteries charge cleanly in 10 minutes without lithium plating.',
            direction: {
              tone: 'crisp technical',
              structure: 'hook then comparison',
              pacing: 'snappy',
              visualNotes: 'highlight 10 minutes counter',
              lookHint: 'midnight',
            },
            appliedSections: ['s0'],
            howApplied: 'Focused hook on 10 minute charging milestone.',
            fit: 'high',
            warnings: [],
          }),
          modelUsed: 'gemini-3.5-flash-lite',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 420, output: 280, thoughts: 0, total: 700 },
          raw: null,
        };
      },
    },
  });

  assert.equal(skillCalls, 2);
  assert.equal(skillRes.applied, true);
  assert.equal(skillReport.callTimeline[0].responseFailureKind, 'truncated');
});
