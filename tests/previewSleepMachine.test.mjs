import test from 'node:test';
import assert from 'node:assert/strict';
import {
  completeWake,
  createPreviewSleepState,
  requestSleep,
  requestWake,
} from '../lib/gfx/previewSleep.ts';

test('sleep then wake restores resumeTimeSec and stays paused', () => {
  const initial = createPreviewSleepState();
  assert.equal(initial.phase, 'awake');
  assert.equal(initial.wasPlaying, false);

  const slept = requestSleep(initial, {
    currentTimeSec: 12.75,
    posterDataUrl: 'data:image/jpeg;base64,abc',
  });
  assert.equal(slept.action, 'sleep');
  assert.equal(slept.nextState.phase, 'sleeping');
  assert.equal(slept.nextState.resumeTimeSec, 12.75);
  assert.equal(slept.nextState.wasPlaying, false);
  assert.equal(slept.nextState.posterDataUrl, 'data:image/jpeg;base64,abc');

  const waking = requestWake(slept.nextState);
  assert.equal(waking.action, 'wake');
  assert.equal(waking.resumeTimeSec, 12.75);
  assert.equal(waking.nextState.phase, 'waking');
  assert.equal(waking.nextState.wasPlaying, false);
  assert.equal(waking.nextState.posterDataUrl, 'data:image/jpeg;base64,abc');

  const awake = completeWake(waking.nextState);
  assert.equal(awake.phase, 'awake');
  assert.equal(awake.resumeTimeSec, 12.75);
  assert.equal(awake.wasPlaying, false);
  assert.equal(awake.posterDataUrl, null);
});

test('double sleep and double wake are idempotent', () => {
  const initial = createPreviewSleepState();
  const s1 = requestSleep(initial, { currentTimeSec: 5.5, posterDataUrl: 'data:image/jpeg;base64,1' });
  const s2 = requestSleep(s1.nextState, { currentTimeSec: 99, posterDataUrl: 'data:image/jpeg;base64,2' });
  assert.equal(s2.action, 'noop');
  assert.equal(s2.nextState, s1.nextState);
  assert.equal(s2.nextState.resumeTimeSec, 5.5);

  const w1 = requestWake(s1.nextState);
  const w2 = requestWake(w1.nextState);
  assert.equal(w2.action, 'noop');
  assert.equal(w2.nextState, w1.nextState);

  const awake = completeWake(w1.nextState);
  const w3 = requestWake(awake);
  assert.equal(w3.action, 'noop');
  assert.equal(w3.nextState, awake);
  assert.equal(completeWake(awake), awake);
});

test('sleep during waking preserves resumeTimeSec and does not get stuck', () => {
  const initial = createPreviewSleepState();
  const s1 = requestSleep(initial, { currentTimeSec: 8.2, posterDataUrl: 'data:image/jpeg;base64,a' });
  const w1 = requestWake(s1.nextState);
  assert.equal(w1.nextState.phase, 'waking');

  const s2 = requestSleep(w1.nextState, { currentTimeSec: 0, posterDataUrl: null });
  assert.equal(s2.action, 'sleep');
  assert.equal(s2.nextState.phase, 'sleeping');
  assert.equal(s2.nextState.resumeTimeSec, 8.2);
  assert.equal(s2.nextState.posterDataUrl, null);

  const w2 = requestWake(s2.nextState);
  assert.equal(w2.action, 'wake');
  assert.equal(w2.resumeTimeSec, 8.2);
  const awake = completeWake(w2.nextState);
  assert.equal(awake.phase, 'awake');
  assert.equal(awake.posterDataUrl, null);
});

test('createPreviewSleepState and requestSleep clamp invalid times to 0', () => {
  const s0 = createPreviewSleepState({ resumeTimeSec: Number.NaN });
  assert.equal(s0.resumeTimeSec, 0);

  const s1 = requestSleep(s0, { currentTimeSec: -3, posterDataUrl: null });
  assert.equal(s1.nextState.resumeTimeSec, 0);

  const s2 = requestSleep(createPreviewSleepState(), { currentTimeSec: Number.POSITIVE_INFINITY });
  assert.equal(s2.nextState.resumeTimeSec, 0);
});
