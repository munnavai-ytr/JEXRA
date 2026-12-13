import test from 'node:test';
import assert from 'node:assert/strict';

import {
  hasValidVoiceForSettings,
  resolveProjectNarrationText,
  runAutoVoiceForProject,
  selectPreferredTtsModel,
  shouldAutoGenerateVoice,
} from '../lib/audio/autoVoice.ts';
import {
  createDefaultProjectAudioSettings,
  hasPlayableProjectVoice,
  resolveAiVoiceEnabled,
} from '../lib/audio/audioStore.ts';
import {
  computeTtsCacheKey,
  computeVoicePreviewCacheKey,
  generateGeminiTtsAudio,
  generateGeminiVoicePreviewAudio,
  getVoicePreviewPhrase,
  PREBUILT_GEMINI_VOICES,
  TtsQuotaError,
} from '../lib/audio/tts.ts';
import { hasRiffWaveHeader } from '../lib/audio/wav.ts';
import {
  DEFAULT_APP_SETTINGS,
  migrateParsedSettings,
} from '../lib/settingsMigration.ts';

test('shouldAutoGenerateVoice handles ai source, cached audio, upload source, empty narration, and disabled switch', () => {
  // 1a. AI source + no voice yet -> call TTS API
  assert.deepEqual(
    shouldAutoGenerateVoice({
      autoVoiceOnCreate: true,
      voiceSource: 'ai',
      narrationText: 'প্রথম দৃশ্যের বর্ণনা।',
      hasTtsModel: true,
      hasExistingVoiceForCurrentSettings: false,
      hasCachedTtsAudio: false,
    }),
    {
      shouldAttachVoice: true,
      shouldCallTtsApi: true,
      reason: 'generate_tts',
    }
  );

  // 1b. New project default (voiceSource null) + TTS model -> call TTS API
  assert.deepEqual(
    shouldAutoGenerateVoice({
      autoVoiceOnCreate: true,
      voiceSource: null,
      narrationText: 'Script narration line',
      hasTtsModel: true,
      hasExistingVoiceForCurrentSettings: false,
      hasCachedTtsAudio: false,
    }),
    {
      shouldAttachVoice: true,
      shouldCallTtsApi: true,
      reason: 'generate_tts',
    }
  );

  // 2a. AI source + already has valid voice attached for current text/voice/model/style -> 0 requests
  assert.deepEqual(
    shouldAutoGenerateVoice({
      autoVoiceOnCreate: true,
      voiceSource: 'ai',
      narrationText: 'Same narration text',
      hasTtsModel: true,
      hasExistingVoiceForCurrentSettings: true,
      hasCachedTtsAudio: false,
    }),
    {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'already_has_voice',
    }
  );

  // 2b. AI source + cached TTS WAV in IndexedDB -> attach from cache with 0 API calls
  assert.deepEqual(
    shouldAutoGenerateVoice({
      autoVoiceOnCreate: true,
      voiceSource: 'ai',
      narrationText: 'Cached narration text',
      hasTtsModel: true,
      hasExistingVoiceForCurrentSettings: false,
      hasCachedTtsAudio: true,
    }),
    {
      shouldAttachVoice: true,
      shouldCallTtsApi: false,
      reason: 'use_cached_tts',
    }
  );

  // 3. Upload source with uploaded bytes -> never overwrite user's uploaded voice
  assert.deepEqual(
    shouldAutoGenerateVoice({
      autoVoiceOnCreate: true,
      voiceSource: 'upload',
      hasUploadedVoiceBytes: true,
      narrationText: 'Narration text',
      hasTtsModel: true,
      hasExistingVoiceForCurrentSettings: false,
      hasCachedTtsAudio: false,
    }),
    {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'upload_source',
    }
  );

  // 4. Empty narration -> skip silently
  assert.deepEqual(
    shouldAutoGenerateVoice({
      autoVoiceOnCreate: true,
      voiceSource: 'ai',
      narrationText: '   \n\t  ',
      hasTtsModel: true,
      hasExistingVoiceForCurrentSettings: false,
      hasCachedTtsAudio: true,
    }),
    {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'empty_narration',
    }
  );

  // 5. Auto-voice switch turned off -> skip
  assert.deepEqual(
    shouldAutoGenerateVoice({
      autoVoiceOnCreate: false,
      voiceSource: 'ai',
      narrationText: 'Narration text',
      hasTtsModel: true,
      hasExistingVoiceForCurrentSettings: false,
      hasCachedTtsAudio: false,
    }),
    {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'auto_disabled',
    }
  );

  // 6. No TTS model available (when not cached) -> skip / report no_tts_model
  assert.deepEqual(
    shouldAutoGenerateVoice({
      autoVoiceOnCreate: true,
      voiceSource: null,
      narrationText: 'Narration text',
      hasTtsModel: false,
      hasExistingVoiceForCurrentSettings: false,
      hasCachedTtsAudio: false,
    }),
    {
      shouldAttachVoice: false,
      shouldCallTtsApi: false,
      reason: 'no_tts_model',
    }
  );
});

test('resolveProjectNarrationText handles Script and Describe modes cleanly', () => {
  assert.equal(
    resolveProjectNarrationText({
      mode: 'script',
      scriptText: '  Line 1\nLine 2  ',
      describeNarrations: ['Ignored'],
    }),
    'Line 1\nLine 2'
  );

  assert.equal(
    resolveProjectNarrationText({
      mode: 'describe',
      scriptText: 'Ignored',
      describeNarrations: [' Scene one. ', '  ', 'Scene two.', 'Scene three.  '],
    }),
    'Scene one.\n\nScene two.\n\nScene three.'
  );

  assert.equal(
    resolveProjectNarrationText({
      mode: 'idea',
      describeNarrations: [],
    }),
    ''
  );
});

test('hasValidVoiceForSettings validates matching AI voice settings and invalidates on edits', () => {
  const validSettings = {
    ...createDefaultProjectAudioSettings('proj_1'),
    voiceSource: 'ai',
    voiceText: 'First scene.\n\nSecond scene.',
    voiceModel: 'gemini-2.5-flash-tts',
    voiceName: 'Zephyr',
    voiceStyle: 'Warm',
    voiceBytes: new ArrayBuffer(128),
  };

  assert.equal(
    hasValidVoiceForSettings(validSettings, {
      text: 'First scene.\n\nSecond scene.',
      modelId: 'gemini-2.5-flash-tts',
      voiceName: 'Zephyr',
      style: 'Warm',
    }),
    true
  );

  // Changed narration text invalidates match
  assert.equal(
    hasValidVoiceForSettings(validSettings, {
      text: 'Edited scene text.',
      modelId: 'gemini-2.5-flash-tts',
      voiceName: 'Zephyr',
      style: 'Warm',
    }),
    false
  );

  // Changed voice or style invalidates match
  assert.equal(
    hasValidVoiceForSettings(validSettings, {
      text: 'First scene.\n\nSecond scene.',
      modelId: 'gemini-2.5-flash-tts',
      voiceName: 'Kore',
      style: 'Warm',
    }),
    false
  );

  // Upload source is never treated as matching AI voice
  assert.equal(
    hasValidVoiceForSettings(
      { ...validSettings, voiceSource: 'upload' },
      {
        text: 'First scene.\n\nSecond scene.',
        modelId: 'gemini-2.5-flash-tts',
        voiceName: 'Zephyr',
        style: 'Warm',
      }
    ),
    false
  );
});

test('selectPreferredTtsModel respects saved model if present or picks newest TTS model', () => {
  const models = [
    {
      id: 'gemini-2.5-pro-preview-tts',
      name: 'models/gemini-2.5-pro-preview-tts',
      displayName: 'Gemini 2.5 Pro Preview TTS',
      description: '',
      supportedGenerationMethods: ['generateContent'],
    },
    {
      id: 'gemini-2.5-flash-tts',
      name: 'models/gemini-2.5-flash-tts',
      displayName: 'Gemini 2.5 Flash TTS',
      description: '',
      supportedGenerationMethods: ['generateContent'],
    },
  ];

  assert.equal(selectPreferredTtsModel(models), 'gemini-2.5-flash-tts');
  assert.equal(
    selectPreferredTtsModel(models, 'gemini-2.5-pro-preview-tts'),
    'gemini-2.5-pro-preview-tts'
  );
  assert.equal(selectPreferredTtsModel([]), '');
});

test('generateGeminiTtsAudio makes strictly ONE request on 429 when maxQuotaRetries is 0', async () => {
  let fetchCalls = 0;
  await assert.rejects(
    () =>
      generateGeminiTtsAudio({
        text: 'Single Create TTS request test',
        modelId: 'gemini-2.5-flash-tts',
        voiceName: 'Zephyr',
        apiKey: 'AIzaFakeTestKey',
        maxQuotaRetries: 0,
        _fetch: async () => {
          fetchCalls += 1;
          return new Response(JSON.stringify({ retryDelay: '5s' }), {
            status: 429,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      }),
    (err) => err instanceof TtsQuotaError && err.status === 429
  );
  assert.equal(fetchCalls, 1);
});

test('defaults enable autoVoiceOnCreate and subtle SFX at 60% gain out of the box', () => {
  assert.equal(DEFAULT_APP_SETTINGS.autoVoiceOnCreate, true);

  const audioDefaults = createDefaultProjectAudioSettings('draft_1');
  assert.equal(audioDefaults.sfxEnabled, true);
  assert.equal(audioDefaults.sfxStyle, 'subtle');
  assert.equal(audioDefaults.sfxGain, 0.6);

  const migratedLegacy = migrateParsedSettings({ selectedModel: 'gemini-2.5-flash' });
  assert.equal(migratedLegacy.settings.autoVoiceOnCreate, true);

  const migratedOff = migrateParsedSettings({ autoVoiceOnCreate: false });
  assert.equal(migratedOff.settings.autoVoiceOnCreate, false);
});

test('generateGeminiTtsAudio sends Direction style prompt inline without speechMetadata fallback', async () => {
  const capturedBodies = [];
  const fakePcmBase64 = Buffer.from(new Uint8Array([1, 0, 2, 0])).toString('base64');

  const res = await generateGeminiTtsAudio({
    text: 'Calm evening reflection.',
    style: 'warm, slow, unhurried',
    modelId: 'gemini-2.5-flash-tts',
    voiceName: 'Zephyr',
    apiKey: 'AIzaFakeKey',
    _fetch: async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body || '{}')));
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

  assert.equal(capturedBodies.length, 1);
  assert.equal(
    capturedBodies[0]?.contents?.[0]?.parts?.[0]?.text,
    '[Style: warm, slow, unhurried]\nCalm evening reflection.'
  );
  assert.equal(capturedBodies[0]?.generationConfig?.speechMetadata, undefined);
  assert.equal(hasRiffWaveHeader(new Uint8Array(res.bytes)), true);
});

test('resolveAiVoiceEnabled preserves legacy AI voice data while allowing per-project ON/OFF overrides', () => {
  const blankDraft = createDefaultProjectAudioSettings('draft_new');
  assert.equal(resolveAiVoiceEnabled(blankDraft, true), true);
  assert.equal(resolveAiVoiceEnabled(blankDraft, false), false);

  const legacyAiRow = {
    ...blankDraft,
    aiVoiceEnabled: undefined,
    voiceSource: 'ai',
    voiceBytes: new ArrayBuffer(64),
  };
  assert.equal(resolveAiVoiceEnabled(legacyAiRow, false), true);

  const projectTurnedOff = {
    ...legacyAiRow,
    aiVoiceEnabled: false,
  };
  assert.equal(resolveAiVoiceEnabled(projectTurnedOff, true), false);

  const projectTurnedOn = {
    ...blankDraft,
    aiVoiceEnabled: true,
  };
  assert.equal(resolveAiVoiceEnabled(projectTurnedOn, false), true);
});

test('hasPlayableProjectVoice gates AI voice playback/export without deleting bytes and keeps Upload Voice independent', () => {
  const bytes = new ArrayBuffer(128);

  // AI voice ON + AI bytes -> plays
  assert.equal(
    hasPlayableProjectVoice({ aiVoiceEnabled: true, voiceSource: 'ai', voiceBytes: bytes }, true),
    true
  );

  // AI voice OFF + AI bytes preserved -> muted in preview & export
  assert.equal(
    hasPlayableProjectVoice({ aiVoiceEnabled: false, voiceSource: 'ai', voiceBytes: bytes }, true),
    false
  );

  // AI voice OFF + Upload Voice bytes -> Upload Voice still plays independently
  assert.equal(
    hasPlayableProjectVoice({ aiVoiceEnabled: false, voiceSource: 'upload', voiceBytes: bytes }, true),
    true
  );

  // Missing bytes -> false even when AI voice is ON
  assert.equal(
    hasPlayableProjectVoice({ aiVoiceEnabled: true, voiceSource: 'ai', voiceBytes: undefined }, true),
    false
  );
});

test('voice character preview uses isolated cache key namespace, short sample phrase, and single-attempt quota handling', async () => {
  assert.equal(PREBUILT_GEMINI_VOICES.length, 30);
  assert.equal(new Set(PREBUILT_GEMINI_VOICES).size, 30);

  const previewPhrase = getVoicePreviewPhrase('Kore');
  assert.ok(previewPhrase.includes('Kore'));

  const previewKey = computeVoicePreviewCacheKey({
    voiceName: 'Kore',
    modelId: 'models/gemini-2.5-flash-tts',
  });
  const narrationKey = computeTtsCacheKey({
    text: previewPhrase,
    voiceName: 'Kore',
    modelId: 'gemini-2.5-flash-tts',
  });
  assert.equal(previewKey, 'preview_v1::gemini-2.5-flash-tts::Kore');
  assert.notEqual(previewKey, narrationKey);

  const capturedBodies = [];
  const fakePcmBase64 = Buffer.from(new Uint8Array([10, 0, 20, 0])).toString('base64');

  const res = await generateGeminiVoicePreviewAudio({
    voiceName: 'Kore',
    modelId: 'gemini-2.5-flash-tts',
    apiKey: 'AIzaFakePreviewKey',
    _fetch: async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body || '{}')));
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

  assert.equal(capturedBodies.length, 1);
  assert.equal(
    capturedBodies[0]?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName,
    'Kore'
  );
  assert.equal(res.cacheKey, previewKey);
  assert.equal(res.cached, false);
  assert.equal(hasRiffWaveHeader(new Uint8Array(res.bytes)), true);

  // Quota error during preview makes strictly 1 attempt (maxQuotaRetries: 0)
  let previewQuotaCalls = 0;
  await assert.rejects(
    () =>
      generateGeminiVoicePreviewAudio({
        voiceName: 'Zephyr',
        modelId: 'gemini-2.5-flash-tts',
        apiKey: 'AIzaFakePreviewKey',
        _fetch: async () => {
          previewQuotaCalls += 1;
          return new Response(JSON.stringify({ retryDelay: '3s' }), { status: 429 });
        },
      }),
    (err) => err instanceof TtsQuotaError && err.status === 429
  );
  assert.equal(previewQuotaCalls, 1);
});

test('runAutoVoiceForProject skips TTS generation cleanly when AI Voice is disabled', async () => {
  const result = await runAutoVoiceForProject({
    projectId: 'proj_disabled_test',
    mode: 'script',
    scriptText: 'Some narration script',
    availableModels: [
      {
        id: 'gemini-2.5-flash-tts',
        name: 'models/gemini-2.5-flash-tts',
        displayName: 'Gemini 2.5 Flash TTS',
        description: '',
        supportedGenerationMethods: ['generateContent'],
      },
    ],
    autoVoiceOnCreate: false,
  });
  assert.deepEqual(result, { status: 'skipped_disabled' });
});

