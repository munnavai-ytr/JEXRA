import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computePlanRetryMaxOutputTokens,
  resolveCappedModelOutputTokenLimit,
} from '../lib/engine/planTokenBudget.ts';
import {
  editGeneratedVideoCode,
  runCodeToVideoEngine,
} from '../services/engine/codeGenerator.ts';
import {
  buildSceneSfxCues,
  MAX_SFX_DURATION_SEC,
  synthesizeSfxSamples,
} from '../lib/audio/sfx.ts';
import {
  ensureWavAudioBytes,
  hasRiffWaveHeader,
  wrapPcm16LeToWav,
} from '../lib/audio/wav.ts';
import {
  computeTtsCacheKey,
  discoverTtsModels,
  generateGeminiTtsAudio,
  PREBUILT_GEMINI_VOICES,
  TtsQuotaError,
} from '../lib/audio/tts.ts';

function makeModel(id, outputTokenLimit, extra = {}) {
  return {
    id,
    name: `models/${id}`,
    displayName: extra.displayName ?? id,
    description: '',
    supportedGenerationMethods: ['generateContent'],
    ...(outputTokenLimit !== undefined ? { outputTokenLimit } : {}),
    ...extra,
  };
}

function makeCompletePlanJson(sceneCount = 4) {
  const scenes = Array.from({ length: sceneCount }, (_, i) => ({
    id: `scene_${i + 1}`,
    label: `Scene ${i + 1}`,
    start: i * 4,
    end: (i + 1) * 4,
    narration: `Narration line ${i + 1} with crisp numbers.`,
    visualConcept: `Clean visual anchor ${i + 1}`,
    primaryText: `Headline ${i + 1}`,
    secondaryText: `Measurable impact ${i + 1} at 24%`,
    motif: ['ring', 'bars', 'cards', 'wave'][i % 4],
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
    title: 'Solar Explainer',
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

// ---------------------------------------------------------------------------
// PART 1: Output Token Limits & MAX_TOKENS Retries
// ---------------------------------------------------------------------------

test('resolveCappedModelOutputTokenLimit clamps to min(modelLimit, 32768) when known and 8192 fallback when unknown', () => {
  const models = [
    makeModel('small-16k', 16384),
    makeModel('big-65k', 65536),
    makeModel('unknown-limit', undefined),
  ];

  assert.equal(resolveCappedModelOutputTokenLimit('small-16k', models), 16384);
  assert.equal(resolveCappedModelOutputTokenLimit('big-65k', models), 32768);
  assert.equal(resolveCappedModelOutputTokenLimit('unknown-limit', models), 8192);
  assert.equal(resolveCappedModelOutputTokenLimit('missing-model', models), 8192);
  assert.equal(resolveCappedModelOutputTokenLimit('missing-model', []), 8192);

  const planRetryHigh = computePlanRetryMaxOutputTokens({
    previousMaxOutputTokens: 3200,
    sceneCount: 8,
    modelId: 'big-65k',
    availableModels: models,
    hitMaxTokens: true,
  });
  assert.equal(planRetryHigh, 32768);

  const planRetryUnknown = computePlanRetryMaxOutputTokens({
    previousMaxOutputTokens: 3200,
    sceneCount: 8,
    modelId: 'unknown-limit',
    availableModels: models,
    hitMaxTokens: true,
  });
  assert.equal(planRetryUnknown, 8192);
});

test('runCodeToVideoEngine raises code-video-write & compact retry cap to 32768 when model outputTokenLimit >= 65536', async () => {
  const models = [makeModel('gemini-2.5-flash', 65536)];
  const streamCalls = [];
  let codeCallCount = 0;

  const mockProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) {
      return m || 'gemini-2.5-flash';
    },
    async generate() {
      throw new Error('unused');
    },
    async stream(req) {
      streamCalls.push({
        model: req.model,
        maxOutputTokens: req.maxOutputTokens,
        responseMimeType: req.responseMimeType,
        prompt: req.prompt,
      });

      if (req.responseMimeType === 'application/json') {
        return {
          text: makeCompletePlanJson(4),
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 800, output: 1400, thoughts: 0, total: 2200 },
          raw: null,
        };
      }

      codeCallCount += 1;
      if (codeCallCount === 1) {
        return {
          text: 'function renderFrame(ctx, state, api) { ctx.fillRect(0, 0, 100',
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'MAX_TOKENS',
          usage: { prompt: 1500, output: 32768, thoughts: 0, total: 34268 },
          raw: null,
        };
      }

      return {
        text: VALID_VIDEO_CODE,
        modelUsed: 'gemini-2.5-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 1200, output: 900, thoughts: 0, total: 2100 },
        raw: null,
      };
    },
  };

  const res = await runCodeToVideoEngine(
    {
      title: 'High Cap Test',
      mode: 'describe',
      promptText: 'Describe a glowing solar battery storing power across four scenes.',
      aspect: '16:9',
      duration: '15s',
      resolution: '720p',
      model: 'gemini-2.5-flash',
      backupEnabled: false,
      provider: mockProvider,
      forceRestart: true,
    },
    { qualityMode: 'fast', availableModels: models }
  );

  // Plan + code-write + code-write-compact
  assert.equal(streamCalls.length, 3);
  assert.equal(streamCalls[1].maxOutputTokens, 32768);
  assert.equal(streamCalls[2].maxOutputTokens, 32768);
  assert.ok(streamCalls[2].prompt.includes('IMPORTANT COMPACTNESS CONSTRAINT'));
  assert.ok(Array.isArray(res.plan.describeNarrations));
  assert.equal(res.plan.describeNarrations.length, 4);
});

test('runCodeToVideoEngine falls back to 8192 codegen cap when model outputTokenLimit is unknown', async () => {
  const models = [makeModel('custom-unknown', undefined)];
  const streamCalls = [];

  const mockProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) {
      return m || 'custom-unknown';
    },
    async generate() {
      throw new Error('unused');
    },
    async stream(req) {
      streamCalls.push({
        maxOutputTokens: req.maxOutputTokens,
        responseMimeType: req.responseMimeType,
      });
      if (req.responseMimeType === 'application/json') {
        return {
          text: makeCompletePlanJson(4),
          modelUsed: 'custom-unknown',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 600, output: 1100, thoughts: 0, total: 1700 },
          raw: null,
        };
      }
      return {
        text: VALID_VIDEO_CODE,
        modelUsed: 'custom-unknown',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 700, output: 600, thoughts: 0, total: 1300 },
        raw: null,
      };
    },
  };

  await runCodeToVideoEngine(
    {
      title: 'Fallback Cap Test',
      mode: 'idea',
      promptText: 'Explain wind turbine aerodynamics simply.',
      aspect: '16:9',
      duration: '15s',
      resolution: '720p',
      model: 'custom-unknown',
      backupEnabled: false,
      provider: mockProvider,
      forceRestart: true,
    },
    { qualityMode: 'fast', availableModels: models }
  );

  assert.equal(streamCalls[1].maxOutputTokens, 8192);
});

test('editGeneratedVideoCode uses capped 32768 limit and retries once on MAX_TOKENS', async () => {
  const models = [makeModel('gemini-2.5-flash', 65536)];
  const editCalls = [];

  const mockProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) {
      return m || 'gemini-2.5-flash';
    },
    async generate() {
      throw new Error('unused');
    },
    async stream(req) {
      editCalls.push({ maxOutputTokens: req.maxOutputTokens, prompt: req.prompt });
      if (editCalls.length === 1) {
        return {
          text: 'function renderFrame(ctx, state, api) { const broken =',
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'MAX_TOKENS',
          usage: { prompt: 500, output: 32768, thoughts: 0, total: 33268 },
          raw: null,
        };
      }
      return {
        text: VALID_VIDEO_CODE,
        modelUsed: 'gemini-2.5-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 500, output: 850, thoughts: 0, total: 1350 },
        raw: null,
      };
    },
  };

  const edited = await editGeneratedVideoCode({
    videoCode: {
      code: VALID_VIDEO_CODE,
      meta: {
        title: 'Solar',
        language: 'en',
        width: 1280,
        height: 720,
        aspect: '16:9',
        totalDuration: 16,
        fps: 24,
        palette: ['#0b1020', '#38bdf8'],
        fontFamily: 'Inter',
        lowEndMode: false,
      },
      scenesSummary: [{ id: 'scene_1', label: 'Scene 1', start: 0, end: 16 }],
      visualPlan: '',
    },
    instruction: 'Brighten the glow orb slightly',
    model: 'gemini-2.5-flash',
    availableModels: models,
    provider: mockProvider,
  });

  assert.equal(editCalls.length, 2);
  assert.equal(editCalls[0].maxOutputTokens, 32768);
  assert.equal(editCalls[1].maxOutputTokens, 32768);
  assert.ok(edited.videoCode.code.includes('renderFrame'));
});

// ---------------------------------------------------------------------------
// PART 2: Procedural Sound Effects (lib/audio/sfx.ts)
// ---------------------------------------------------------------------------

test('synthesizeSfxSamples produces deterministic, bounded (<= 0.7s), non-silent audio for all 9 presets', () => {
  const types = ['whoosh', 'pop', 'click', 'ding', 'impact', 'tick', 'riser', 'success', 'error'];

  for (const type of types) {
    const a = synthesizeSfxSamples(type, { sampleRate: 48000, seed: 42 });
    const b = synthesizeSfxSamples(type, { sampleRate: 48000, seed: 42 });

    assert.ok(a.durationSec > 0 && a.durationSec <= MAX_SFX_DURATION_SEC, `${type} duration exceeded 0.7s: ${a.durationSec}`);
    assert.equal(a.samples.length, Math.round(a.durationSec * 48000));
    assert.deepEqual(Array.from(a.samples.slice(0, 200)), Array.from(b.samples.slice(0, 200)));

    let peak = 0;
    for (let i = 0; i < a.samples.length; i++) {
      const abs = Math.abs(a.samples[i]);
      if (abs > peak) peak = abs;
    }
    assert.ok(peak > 0.05 && peak <= 1, `${type} peak amplitude invalid: ${peak}`);
  }
});

test('buildSceneSfxCues schedules scene-boundary cues cleanly and respects off style', () => {
  assert.deepEqual(
    buildSceneSfxCues({
      sceneStartTimes: [0, 4, 8],
      totalDuration: 12,
      style: 'off',
    }),
    []
  );

  const subtle = buildSceneSfxCues({
    sceneStartTimes: [0, 4, 8],
    totalDuration: 12,
    style: 'subtle',
  });
  assert.ok(subtle.some((c) => c.type === 'whoosh' && Math.abs(c.timeSec - 3.86) < 0.01));
  assert.ok(subtle.some((c) => c.type === 'whoosh' && Math.abs(c.timeSec - 7.86) < 0.01));
  assert.ok(subtle.some((c) => c.type === 'tick'));

  const punchy = buildSceneSfxCues({
    sceneStartTimes: [0, 4, 8],
    totalDuration: 12,
    style: 'punchy',
  });
  assert.ok(punchy[0].gain > subtle[0].gain);
});

// ---------------------------------------------------------------------------
// PART 3: Gemini TTS, WAV Wrapping & Model Discovery
// ---------------------------------------------------------------------------

test('PREBUILT_GEMINI_VOICES contains all 30 voices and discoverTtsModels sorts newest non-preview first', () => {
  assert.equal(PREBUILT_GEMINI_VOICES.length, 30);
  assert.ok(PREBUILT_GEMINI_VOICES.includes('Zephyr'));
  assert.ok(PREBUILT_GEMINI_VOICES.includes('Sulafat'));

  const models = [
    makeModel('gemini-2.5-flash', 65536),
    makeModel('gemini-2.5-pro-preview-tts', 8192),
    makeModel('gemini-2.5-flash-tts', 8192),
    makeModel('gemini-3.0-flash-tts', 8192),
  ];

  const discovered = discoverTtsModels(models);
  assert.deepEqual(
    discovered.map((m) => m.id),
    ['gemini-3.0-flash-tts', 'gemini-2.5-flash-tts', 'gemini-2.5-pro-preview-tts']
  );
});

test('wrapPcm16LeToWav creates valid 44-byte RIFF/WAVE header and preserves existing RIFF WAV', () => {
  const rawPcm = new Uint8Array(4800); // 2400 samples @ 16-bit mono
  rawPcm[0] = 0x12;
  rawPcm[1] = 0x34;

  const wrapped = ensureWavAudioBytes(rawPcm, 'audio/L16;codec=pcm;rate=24000');
  assert.equal(wrapped.wasRawPcm, true);
  assert.equal(wrapped.mimeType, 'audio/wav');
  assert.equal(wrapped.bytes.byteLength, 44 + 4800);
  assert.equal(hasRiffWaveHeader(wrapped.bytes), true);

  const view = new DataView(wrapped.bytes.buffer);
  assert.equal(view.getUint16(20, true), 1); // PCM format
  assert.equal(view.getUint16(22, true), 1); // Mono
  assert.equal(view.getUint32(24, true), 24000); // 24kHz
  assert.equal(view.getUint16(34, true), 16); // 16-bit
  assert.equal(view.getUint32(40, true), 4800); // data size

  const passthrough = ensureWavAudioBytes(wrapped.bytes, 'audio/wav');
  assert.equal(passthrough.wasRawPcm, false);
  assert.equal(passthrough.bytes.byteLength, wrapped.bytes.byteLength);

  // Sanity check standalone wrapPcm16LeToWav helper
  const custom = wrapPcm16LeToWav(rawPcm, { sampleRate: 16000, numChannels: 1 });
  assert.equal(new DataView(custom.buffer).getUint32(24, true), 16000);
});

test('computeTtsCacheKey is deterministic and generateGeminiTtsAudio retries once on 429 before succeeding or throwing TtsQuotaError', async () => {
  const k1 = computeTtsCacheKey({
    text: 'আমার সোনার বাংলা',
    voiceName: 'Zephyr',
    modelId: 'gemini-2.5-flash-tts',
    style: 'Warm',
  });
  const k2 = computeTtsCacheKey({
    text: '  আমার সোনার বাংলা  ',
    voiceName: 'Zephyr',
    modelId: 'models/gemini-2.5-flash-tts',
    style: 'Warm',
  });
  const kDiff = computeTtsCacheKey({
    text: 'আমার সোনার বাংলা',
    voiceName: 'Kore',
    modelId: 'gemini-2.5-flash-tts',
    style: 'Warm',
  });
  assert.equal(k1, k2);
  assert.notEqual(k1, kDiff);

  // Test 1: 429 once -> retry after 5s -> succeeds with PCM wrapped into WAV
  let callCount = 0;
  const sleeps = [];
  const fakePcmBase64 = Buffer.from(new Uint8Array([1, 0, 2, 0, 3, 0, 4, 0])).toString('base64');

  const okRes = await generateGeminiTtsAudio({
    text: 'Hello solar battery test',
    modelId: 'gemini-2.5-flash-tts',
    voiceName: 'Zephyr',
    apiKey: 'AIzaTestFakeKey',
    _sleep: async (ms) => {
      sleeps.push(ms);
    },
    _fetch: async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(JSON.stringify({ error: { message: 'Quota exceeded', retryDelay: '5s' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/L16;rate=24000',
                      data: fakePcmBase64,
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  assert.equal(callCount, 2);
  assert.deepEqual(sleeps, [5000]);
  assert.equal(hasRiffWaveHeader(new Uint8Array(okRes.bytes)), true);
  assert.equal(okRes.bytes.byteLength, 44 + 8);

  // Test 2: Two consecutive 429s -> throws TtsQuotaError after max 1 retry
  let failCalls = 0;
  await assert.rejects(
    () =>
      generateGeminiTtsAudio({
        text: 'Second quota test narration',
        modelId: 'gemini-2.5-flash-tts',
        voiceName: 'Kore',
        apiKey: 'AIzaTestFakeKey',
        _sleep: async () => {},
        _fetch: async () => {
          failCalls += 1;
          return new Response('{"retryDelay":"4s"}', { status: 429 });
        },
      }),
    (err) => err instanceof TtsQuotaError && err.status === 429
  );
  assert.equal(failCalls, 2);
});
