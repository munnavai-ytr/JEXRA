import test from 'node:test';
import assert from 'node:assert/strict';
import { pickTtsModel, supportsSpeedControl } from '../lib/connections/elevenlabs/models.ts';

test('pickTtsModel picks v4 > v3 > multilingual_v2 > flash from live models', () => {
  const models = [
    {
      model_id: 'eleven_flash_v2_5',
      name: 'Eleven Flash v2.5',
      can_do_text_to_speech: true,
      languages: [{ language_id: 'en' }, { language_id: 'bn' }],
    },
    {
      model_id: 'eleven_multilingual_v2',
      name: 'Eleven Multilingual v2',
      can_do_text_to_speech: true,
      languages: [{ language_id: 'en' }, { language_id: 'es' }],
    },
    {
      model_id: 'eleven_v3',
      name: 'Eleven v3',
      can_do_text_to_speech: true,
      maximum_text_length_per_request: 2500,
      languages: [{ language_id: 'en' }, { language_id: 'bn' }],
    },
  ];

  const enPick = pickTtsModel({ models, languageCode: 'en' });
  assert.equal(enPick.ok, true);
  if (enPick.ok) {
    assert.equal(enPick.modelId, 'eleven_v3');
    assert.equal(enPick.maxChars, 2500);
    assert.equal(enPick.supportsSpeed, false);
  }

  const esPick = pickTtsModel({ models, languageCode: 'es' });
  assert.equal(esPick.ok, true);
  if (esPick.ok) {
    assert.equal(esPick.modelId, 'eleven_multilingual_v2');
    assert.equal(esPick.supportsSpeed, true);
  }
});

test('Bengali requires v3 or v4 and never falls back to multilingual_v2', () => {
  const modelsWithoutV3 = [
    {
      model_id: 'eleven_multilingual_v2',
      name: 'Eleven Multilingual v2',
      can_do_text_to_speech: true,
      languages: [{ language_id: 'en' }, { language_id: 'bn' }],
    },
    {
      model_id: 'eleven_flash_v2_5',
      name: 'Eleven Flash v2.5',
      can_do_text_to_speech: true,
      languages: [{ language_id: 'en' }, { language_id: 'bn' }],
    },
  ];

  const res = pickTtsModel({ models: modelsWithoutV3, languageCode: 'bn' });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.reason, 'no_model_for_language');
    assert.match(res.message, /Bengali/i);
  }
});

test('filters out non-TTS models and handles empty TTS list cleanly', () => {
  const models = [
    {
      model_id: 'eleven_sts_only',
      can_do_text_to_speech: false,
      languages: [{ language_id: 'en' }],
    },
  ];
  const res = pickTtsModel({ models, languageCode: 'en' });
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.reason, 'no_tts_models');
  }
});

test('supportsSpeedControl returns false for eleven_v3 and true for multilingual_v2 / flash', () => {
  assert.equal(supportsSpeedControl('eleven_v3'), false);
  assert.equal(supportsSpeedControl('eleven_multilingual_v2'), true);
  assert.equal(supportsSpeedControl('eleven_flash_v2_5'), true);
});
