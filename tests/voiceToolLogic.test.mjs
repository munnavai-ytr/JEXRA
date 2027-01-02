import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampVoiceGain,
  clampVoiceOffset,
  formatFadeSeconds,
  formatGainPercent,
  formatSignedSeconds,
  voiceEndsAfterVideo,
} from '../lib/edit/voiceTools.ts';

test('clampVoiceGain clamps to 0..1.5 and handles non-finite values', () => {
  assert.equal(clampVoiceGain(-0.5), 0);
  assert.equal(clampVoiceGain(0.85), 0.85);
  assert.equal(clampVoiceGain(2.4), 1.5);
  assert.equal(clampVoiceGain(Number.NaN), 1);
});

test('clampVoiceOffset clamps to -1..1 and rounds to 0.05 step', () => {
  assert.equal(clampVoiceOffset(-3), -1);
  assert.equal(clampVoiceOffset(2), 1);
  assert.equal(clampVoiceOffset(0.22), 0.2);
  assert.equal(clampVoiceOffset(0.23), 0.25);
  assert.equal(clampVoiceOffset(-0.01), 0);
  assert.equal(Object.is(clampVoiceOffset(-0.01), -0), false);
  assert.equal(clampVoiceOffset(Number.NaN), 0);
});

test('voiceEndsAfterVideo detects cutoff accurately', () => {
  assert.equal(voiceEndsAfterVideo(10, 0.2, 10), true);
  assert.equal(voiceEndsAfterVideo(9.8, 0.2, 10), false);
  assert.equal(voiceEndsAfterVideo(10.03, 0, 10), false);
  assert.equal(voiceEndsAfterVideo(undefined, 0.5, 10), false);
  assert.equal(voiceEndsAfterVideo(0, 0.5, 10), false);
});

test('formatSignedSeconds and formatGainPercent format user-friendly readouts', () => {
  assert.equal(formatSignedSeconds(0), '0.00 s');
  assert.equal(formatSignedSeconds(0.2), '+0.20 s');
  assert.equal(formatSignedSeconds(-0.35), '-0.35 s');
  assert.equal(formatGainPercent(0), '0 %');
  assert.equal(formatGainPercent(0.85), '85 %');
  assert.equal(formatGainPercent(1.5), '150 %');
});

test('formatFadeSeconds formats Off and clamped decimal seconds', () => {
  assert.equal(formatFadeSeconds(0), 'Off');
  assert.equal(formatFadeSeconds(1.2), '1.2 s');
  assert.equal(formatFadeSeconds(9), '3.0 s');
  assert.equal(formatFadeSeconds(-1), 'Off');
  assert.equal(formatFadeSeconds(Number.NaN), 'Off');
});
