import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MASTER_BUFFER_HOLD_MAX_MS,
  NON_MASTER_RESEEK_COOLDOWN_MS,
  stepVoicePlaybackClock,
} from '../lib/editor/voicePlaybackClock.ts';

function makeAudio(overrides = {}) {
  return {
    available: true,
    currentTime: 0,
    paused: false,
    ended: false,
    seeking: false,
    readyState: 4,
    duration: 20,
    activePieceId: null,
    lastReseekMs: null,
    ...overrides,
  };
}

function makeDisabledAudio() {
  return makeAudio({ available: false, paused: true, readyState: 0, duration: 0 });
}

test('contiguous split transitions to next piece without seeking (0 seeks)', () => {
  const clips = [
    { id: 'v1', in: 0, out: 3, at: 0, lane: 0 },
    { id: 'v2', in: 3, out: 6, at: 3, lane: 0 },
  ];

  // Crossing boundary at 3.02 s where element already plays smoothly across 3.0 -> 3.02
  const res = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 2.98,
    internalNextSec: 3.01,
    nowMs: 1000,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 3.02, activePieceId: 'v1' }),
    lane1: makeDisabledAudio(),
  });

  assert.equal(res.master, 'lane0');
  assert.equal(res.lane0.activePieceId, 'v2');
  assert.equal(res.lane0.seekToSec, null);
  assert.equal(res.lane0.didReseek, false);
  assert.equal(res.nextTimeSec, 3.02);
});

test('moved piece with file-position jump seeks exactly once then plays steadily', () => {
  const clips = [
    { id: 'v1', in: 0, out: 2, at: 0, lane: 0 },
    { id: 'v2', in: 4, out: 6, at: 2, lane: 0 },
  ];

  // At boundary between v1 (ends at audio 2.0) and moved v2 (starts at audio 4.0)
  const jump = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 1.98,
    internalNextSec: 2.01,
    nowMs: 2000,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 2.01, activePieceId: 'v1' }),
    lane1: makeDisabledAudio(),
  });

  assert.equal(jump.master, 'lane0');
  assert.equal(jump.lane0.activePieceId, 'v2');
  assert.equal(jump.lane0.didReseek, true);
  assert.ok(Math.abs((jump.lane0.seekToSec ?? 0) - 4.01) < 1e-6);

  // While browser reports seeking=true, must NOT seek or call play() again
  const seekingStep = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: jump.nextTimeSec,
    internalNextSec: 2.05,
    nowMs: 2050,
    holdStartedMs: jump.holdStartedMs,
    lane0: makeAudio({
      currentTime: 2.01,
      activePieceId: 'v2',
      seeking: true,
      paused: true,
      readyState: 1,
    }),
    lane1: makeDisabledAudio(),
  });

  assert.equal(seekingStep.lane0.seekToSec, null);
  assert.equal(seekingStep.lane0.play, false);
  assert.equal(seekingStep.nextTimeSec, jump.nextTimeSec);

  // Once seek lands at 4.05, steady playback produces 0 seeks
  const steady = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: seekingStep.nextTimeSec,
    internalNextSec: 2.06,
    nowMs: 2100,
    holdStartedMs: seekingStep.holdStartedMs,
    lane0: makeAudio({ currentTime: 4.05, activePieceId: 'v2' }),
    lane1: makeDisabledAudio(),
  });

  assert.equal(steady.master, 'lane0');
  assert.equal(steady.lane0.seekToSec, null);
  assert.equal(steady.lane0.didReseek, false);
  assert.ok(Math.abs(steady.nextTimeSec - 2.05) < 1e-6);
});

test('gap pauses audio element at piece end and falls back to frame clock', () => {
  const clips = [
    { id: 'v1', in: 0, out: 2, at: 0, lane: 0 },
    { id: 'v2', in: 2, out: 4, at: 3, lane: 0 },
  ];

  // Exiting v1 at 2.03 -> gap from 2.0 to 3.0
  const exitToGap = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 1.98,
    internalNextSec: 2.03,
    nowMs: 3000,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 2.03, activePieceId: 'v1' }),
    lane1: makeDisabledAudio(),
  });

  assert.equal(exitToGap.master, 'frame');
  assert.equal(exitToGap.lane0.activePieceId, null);
  assert.equal(exitToGap.lane0.pause, true);
  assert.equal(exitToGap.nextTimeSec, 2.0);

  // Advancing through the gap via internal frame clock
  const midGap = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 2.2,
    internalNextSec: 2.5,
    nowMs: 3300,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 2.0, paused: true, activePieceId: null }),
    lane1: makeDisabledAudio(),
  });

  assert.equal(midGap.master, 'frame');
  assert.equal(midGap.nextTimeSec, 2.5);
  assert.equal(midGap.lane0.play, false);
  assert.equal(midGap.lane0.seekToSec, null);

  // Reaching v2 at 3.0 -> enters piece once with single seek if needed
  const enterNext = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 2.98,
    internalNextSec: 3.01,
    nowMs: 3600,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 2.0, paused: true, activePieceId: null }),
    lane1: makeDisabledAudio(),
  });

  assert.equal(enterNext.master, 'lane0');
  assert.equal(enterNext.lane0.activePieceId, 'v2');
  assert.equal(enterNext.lane0.seekToSec, null); // diff is |2.0 - 2.01| = 0.01 <= 0.1
  assert.equal(enterNext.lane0.play, true);
});

test('slow animation frames never trigger repeated seeks while audio advances steadily', () => {
  const clips = [{ id: 'v1', in: 0, out: 6, at: 0, lane: 0 }];

  let prevTimeSec = 0.5;
  let internalNextSec = 0.5;
  for (let i = 1; i <= 10; i += 1) {
    // Frame clock lags severely (advances only 0.02s per frame while audio plays 0.2s per step)
    internalNextSec += 0.02;
    const audioCurrent = 0.5 + i * 0.2;
    const step = stepVoicePlaybackClock({
      voiceClips: clips,
      voiceOffsetSec: 0,
      prevTimeSec,
      internalNextSec,
      nowMs: 4000 + i * 100,
      holdStartedMs: null,
      lane0: makeAudio({ currentTime: audioCurrent, activePieceId: 'v1' }),
      lane1: makeDisabledAudio(),
    });

    assert.equal(step.master, 'lane0');
    assert.equal(step.lane0.seekToSec, null);
    assert.equal(step.lane0.didReseek, false);
    assert.ok(Math.abs(step.nextTimeSec - audioCurrent) < 1e-6);
    prevTimeSec = step.nextTimeSec;
  }
});

test('buffering or seeking holds timeline <= 500 ms then falls back to frame clock without going backwards', () => {
  const clips = [{ id: 'v1', in: 0, out: 5, at: 0, lane: 0 }];

  // Initial buffer stall at t = 1.5 s
  const holdStart = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 1.5,
    internalNextSec: 1.65,
    nowMs: 5000,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 1.2, readyState: 1, activePieceId: 'v1' }),
    lane1: makeDisabledAudio(),
  });

  assert.equal(holdStart.nextTimeSec, 1.5); // held, and never went backwards to 1.2
  assert.equal(holdStart.holdStartedMs, 5000);

  // Within 500 ms -> still holds
  const stillHolding = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: holdStart.nextTimeSec,
    internalNextSec: 1.9,
    nowMs: 5000 + MASTER_BUFFER_HOLD_MAX_MS - 10,
    holdStartedMs: holdStart.holdStartedMs,
    lane0: makeAudio({ currentTime: 1.5, readyState: 1, activePieceId: 'v1' }),
    lane1: makeDisabledAudio(),
  });
  assert.equal(stillHolding.nextTimeSec, 1.5);

  // Past 500 ms -> falls back to internal frame clock so playback never freezes
  const fallback = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: stillHolding.nextTimeSec,
    internalNextSec: 2.1,
    nowMs: 5000 + MASTER_BUFFER_HOLD_MAX_MS + 20,
    holdStartedMs: stillHolding.holdStartedMs,
    lane0: makeAudio({ currentTime: 1.5, readyState: 1, activePieceId: 'v1' }),
    lane1: makeDisabledAudio(),
  });
  assert.equal(fallback.nextTimeSec, 2.1);
});

test('lane 1 becomes master in lane 0 gap and non-master drift seeks at most once per second above 0.5 s', () => {
  const clips = [
    { id: 'v0', in: 0, out: 3, at: 2, lane: 0 },
    { id: 'v1', in: 0, out: 5, at: 0, lane: 1 },
  ];

  // At t = 1.0 (only lane 1 active) -> lane 1 drives clock
  const lane1Only = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 0.9,
    internalNextSec: 0.95,
    nowMs: 6000,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 0, paused: true, activePieceId: null }),
    lane1: makeAudio({ currentTime: 1.0, activePieceId: 'v1' }),
  });
  assert.equal(lane1Only.master, 'lane1');
  assert.equal(lane1Only.nextTimeSec, 1.0);
  assert.equal(lane1Only.lane0.pause, false);

  // At t = 3.0 both overlap -> lane 0 is master, lane 1 drifts by 0.6 s (> 0.5 s)
  const driftReseek = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 2.95,
    internalNextSec: 3.0,
    nowMs: 7000,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 1.0, activePieceId: 'v0' }),
    lane1: makeAudio({ currentTime: 2.4, activePieceId: 'v1', lastReseekMs: null }),
  });
  assert.equal(driftReseek.master, 'lane0');
  assert.equal(driftReseek.lane1.didReseek, true);
  assert.equal(driftReseek.lane1.seekToSec, 3.0);

  // Cooldown < 1000 ms blocks another non-master re-seek even if drift > 0.5 s
  const throttled = stepVoicePlaybackClock({
    voiceClips: clips,
    voiceOffsetSec: 0,
    prevTimeSec: 3.1,
    internalNextSec: 3.2,
    nowMs: 7000 + NON_MASTER_RESEEK_COOLDOWN_MS - 100,
    holdStartedMs: null,
    lane0: makeAudio({ currentTime: 1.2, activePieceId: 'v0' }),
    lane1: makeAudio({ currentTime: 2.4, activePieceId: 'v1', lastReseekMs: 7000 }),
  });
  assert.equal(throttled.lane1.didReseek, false);
  assert.equal(throttled.lane1.seekToSec, null);
});
