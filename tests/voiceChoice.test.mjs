import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canGeneratePlan,
  formatVoiceModeLabel,
  fromPlanVoice,
  lengthFromVoice,
  parseRememberedVoiceChoice,
  toPlanVoice,
} from '../lib/newProject/voiceChoice.ts';

test('parseRememberedVoiceChoice defaults safely to ai on invalid values', () => {
  assert.equal(parseRememberedVoiceChoice('ai'), 'ai');
  assert.equal(parseRememberedVoiceChoice('upload'), 'upload');
  assert.equal(parseRememberedVoiceChoice('none'), 'none');
  assert.equal(parseRememberedVoiceChoice(undefined), 'ai');
  assert.equal(parseRememberedVoiceChoice(null), 'ai');
  assert.equal(parseRememberedVoiceChoice('bogus'), 'ai');
  assert.equal(parseRememberedVoiceChoice(42), 'ai');
});

test('toPlanVoice / fromPlanVoice / formatVoiceModeLabel map cleanly', () => {
  assert.equal(toPlanVoice('ai'), 'tts');
  assert.equal(toPlanVoice('upload'), 'user');
  assert.equal(toPlanVoice('none'), 'none');

  assert.equal(fromPlanVoice('tts'), 'ai');
  assert.equal(fromPlanVoice('user'), 'upload');
  assert.equal(fromPlanVoice('none'), 'none');

  assert.equal(formatVoiceModeLabel('ai'), 'AI voice');
  assert.equal(formatVoiceModeLabel('upload'), 'My voice');
  assert.equal(formatVoiceModeLabel('none'), 'No voice');
});

test('lengthFromVoice clamps into [8, 60] seconds rounded to 0.1s', () => {
  assert.equal(lengthFromVoice(3.2), 8);
  assert.equal(lengthFromVoice(24.36), 24.4);
  assert.equal(lengthFromVoice(75), 60);
  assert.equal(lengthFromVoice(NaN), 15);
  assert.equal(lengthFromVoice(-5), 15);
});

test('canGeneratePlan gates AI voice, My voice, and No voice accurately', () => {
  const validIdea = 'A crisp visual explainer about ocean tides and gravity';

  // Short idea always fails
  assert.equal(
    canGeneratePlan({
      mode: 'none',
      connected: false,
      hasFile: false,
      fileOk: false,
      script: '',
      idea: 'too short',
    }).ok,
    false
  );

  // AI voice requires ElevenLabs connection
  assert.equal(
    canGeneratePlan({
      mode: 'ai',
      connected: false,
      hasFile: false,
      fileOk: false,
      script: '',
      idea: validIdea,
    }).ok,
    false
  );
  assert.equal(
    canGeneratePlan({
      mode: 'ai',
      connected: true,
      hasFile: false,
      fileOk: false,
      script: '',
      idea: validIdea,
    }).ok,
    true
  );

  // My voice requires valid file AND non-empty script
  assert.equal(
    canGeneratePlan({
      mode: 'upload',
      connected: false,
      hasFile: false,
      fileOk: false,
      script: 'Hello world',
      idea: validIdea,
    }).ok,
    false
  );
  assert.equal(
    canGeneratePlan({
      mode: 'upload',
      connected: false,
      hasFile: true,
      fileOk: false,
      script: 'Hello world',
      idea: validIdea,
    }).ok,
    false
  );
  assert.equal(
    canGeneratePlan({
      mode: 'upload',
      connected: false,
      hasFile: true,
      fileOk: true,
      script: '   ',
      idea: validIdea,
    }).ok,
    false
  );
  assert.equal(
    canGeneratePlan({
      mode: 'upload',
      connected: false,
      hasFile: true,
      fileOk: true,
      script: 'Waves rise because the moon pulls water gently.',
      idea: validIdea,
    }).ok,
    true
  );

  // No voice requires neither ElevenLabs nor uploaded audio
  assert.equal(
    canGeneratePlan({
      mode: 'none',
      connected: false,
      hasFile: false,
      fileOk: false,
      script: '',
      idea: validIdea,
    }).ok,
    true
  );
});
