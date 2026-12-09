import test from 'node:test';
import assert from 'node:assert/strict';

import {
  hasValidVoiceForSettings,
  resolveProjectNarrationText,
  selectPreferredTtsModel,
  shouldAutoGenerateVoice,
} from '../lib/audio/autoVoice.ts';
import {
  createDefaultProjectAudioSettings,
} from '../lib/audio/audioStore.ts';
import {
  generateGeminiTtsAudio,
  TtsQuotaError,
} from '../lib/audio/tts.ts';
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

test('defaults enable autoVoiceOnCreate and subtle SFX out of the box', () => {
  assert.equal(DEFAULT_APP_SETTINGS.autoVoiceOnCreate, true);

  const audioDefaults = createDefaultProjectAudioSettings('draft_1');
  assert.equal(audioDefaults.sfxEnabled, true);
  assert.equal(audioDefaults.sfxStyle, 'subtle');

  const migratedLegacy = migrateParsedSettings({ selectedModel: 'gemini-2.5-flash' });
  assert.equal(migratedLegacy.settings.autoVoiceOnCreate, true);

  const migratedOff = migrateParsedSettings({ autoVoiceOnCreate: false });
  assert.equal(migratedOff.settings.autoVoiceOnCreate, false);
});
