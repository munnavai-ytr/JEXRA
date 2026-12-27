import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNarrationScript,
  clampVoiceSpeed,
  countElevenLabsChars,
  estimateCredits,
  estimateDurationAtSpeed,
} from '../lib/connections/elevenlabs/cost.ts';

test('buildNarrationScript joins non-empty trimmed beat narrations', () => {
  const script = buildNarrationScript([
    { narration: '  First beat. ' },
    { narration: '   ' },
    { narration: 'Second beat.' },
  ]);
  assert.equal(script, 'First beat.\n\nSecond beat.');
});

test('countElevenLabsChars and estimateCredits work on English, Bengali, and over-limit strings', () => {
  assert.equal(countElevenLabsChars('Hello'), 5);
  assert.equal(countElevenLabsChars('বাংলা'), 5);

  const est = estimateCredits('a'.repeat(1234), 3000);
  assert.equal(est.chars, 1234);
  assert.equal(est.overLimit, false);
  assert.equal(est.label, 'about 1,234 characters');

  const over = estimateCredits('x'.repeat(3001), 3000);
  assert.equal(over.overLimit, true);
});

test('clampVoiceSpeed and estimateDurationAtSpeed behave predictably', () => {
  assert.equal(clampVoiceSpeed(undefined), 1);
  assert.equal(clampVoiceSpeed(0.2), 0.7);
  assert.equal(clampVoiceSpeed(1.9), 1.2);
  assert.equal(clampVoiceSpeed(1.1), 1.1);
  assert.equal(estimateDurationAtSpeed(60, 1.2), 50);
});
