import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildEditedVoiceMixSamples,
  buildVoiceMixKey,
} from '../lib/editor/previewVoiceMix.ts';
import {
  applyWholeVideoSpeed,
  previewSpeedDuration,
} from '../lib/editor/speedOps.ts';
import {
  applyVoiceClipOp,
  setVoiceClipFade,
  setVoiceClipGain,
  splitVoiceClipAtTime,
} from '../lib/editor/voiceClipOps.ts';
import {
  createEditHistoryBuffer,
  getPreservedAssetIdsFromHistory,
  popLastEditSnapshot,
  pushEditRedoSnapshot,
  pushEditSnapshot,
} from '../lib/edit/history.ts';
import {
  voicePieceFadeGainAt,
  voicePieceFadeKeyTimes,
} from '../lib/engine/voice/fade.ts';
import { validateSpec } from '../lib/engine/validate/validate.ts';
import { mixVoiceClips, VOICE_EXPORT_CUT_FADE_SEC } from '../lib/export/audioMix.ts';

function makeVoiceSpec(overrides = {}) {
  return {
    v: 1,
    meta: {
      id: 'proj_test',
      title: 'Test video',
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 6,
      seed: 1,
    },
    palette: {
      bg: '#0D1117',
      colors: ['#34D1BF', '#FFFFFF'],
    },
    assets: {
      voice_1: {
        kind: 'voice',
        mime: 'audio/wav',
        bytes: 1024,
        durationSec: 6,
      },
    },
    audio: {
      voice: {
        assetId: 'voice_1',
        gain: 1,
        offsetSec: 0,
        fadeInSec: 0.2,
        fadeOutSec: 0.3,
      },
    },
    scenes: [
      {
        id: 's1',
        beatId: 'b1',
        start: 0,
        dur: 3,
        camera: { pos: [0, 2, 6], target: [0, 0, 0], fovDeg: 45 },
        nodes: [],
      },
      {
        id: 's2',
        beatId: 'b2',
        start: 3,
        dur: 3,
        camera: { pos: [0, 2, 6], target: [0, 0, 0], fovDeg: 45 },
        nodes: [],
      },
    ],
    captions: {
      mode: 'words',
      words: [
        { t0: 0, t1: 1.5, text: 'Hello' },
        { t0: 1.5, t1: 3, text: 'world' },
      ],
    },
    ...overrides,
  };
}

function makePlan() {
  return {
    version: 1,
    language: 'en',
    title: 'Test video',
    durationSec: 6,
    needs: { voice: 'upload' },
    beats: [
      { id: 'b1', role: 'hook', dur: 3, narration: 'Hello' },
      { id: 'b2', role: 'body', dur: 3, narration: 'world' },
    ],
  };
}

test('per-clip gain, fadeInSec, fadeOutSec validate cleanly and old projects load unchanged', () => {
  // Old project without per-clip gain/fade fields
  const oldSpec = makeVoiceSpec({
    edit: {
      voiceClips: [
        { id: 'v1', in: 0, out: 3, at: 0 },
        { id: 'v2', in: 3, out: 6, at: 3 },
      ],
    },
  });
  const oldRes = validateSpec(oldSpec);
  assert.ok(oldRes.spec);
  assert.equal(oldRes.spec.edit?.voiceClips?.[0].gain, undefined);
  assert.equal(oldRes.spec.edit?.voiceClips?.[0].fadeInSec, undefined);
  assert.equal(oldRes.spec.edit?.voiceClips?.[0].fadeOutSec, undefined);

  // Project with per-clip gain/fade fields (including clamping out-of-range values)
  const newSpec = makeVoiceSpec({
    edit: {
      voiceClips: [
        { id: 'v1', in: 0, out: 3, at: 0, gain: 0.4, fadeInSec: 0.5, fadeOutSec: 0 },
        { id: 'v2', in: 3, out: 6, at: 3, gain: 2.0, fadeInSec: -1, fadeOutSec: 1.2 },
      ],
    },
  });
  const newRes = validateSpec(newSpec);
  assert.ok(newRes.spec);
  assert.equal(newRes.spec.edit?.voiceClips?.[0].gain, 0.4);
  assert.equal(newRes.spec.edit?.voiceClips?.[0].fadeInSec, 0.5);
  assert.equal(newRes.spec.edit?.voiceClips?.[0].fadeOutSec, 0);
  assert.equal(newRes.spec.edit?.voiceClips?.[1].gain, 1.5);
  assert.equal(newRes.spec.edit?.voiceClips?.[1].fadeInSec, 0);
  assert.equal(newRes.spec.edit?.voiceClips?.[1].fadeOutSec, 1.2);
});

test('split keeps gain on both halves, fadeInSec on first only, fadeOutSec on second only', () => {
  const spec = makeVoiceSpec({
    edit: {
      voiceClips: [
        {
          id: 'voice_1',
          in: 0,
          out: 4,
          at: 0,
          gain: 0.65,
          fadeInSec: 0.5,
          fadeOutSec: 0.8,
        },
      ],
    },
  });

  const res = splitVoiceClipAtTime(spec, 'voice_1', 2.0, 6);
  assert.ok(res);
  const [left, right] = res.spec.edit?.voiceClips ?? [];
  assert.equal(left.gain, 0.65);
  assert.equal(right.gain, 0.65);
  assert.equal(left.fadeInSec, 0.5);
  assert.equal(left.fadeOutSec, undefined);
  assert.equal(right.fadeInSec, undefined);
  assert.equal(right.fadeOutSec, 0.8);
});

test('setVoiceClipGain and setVoiceClipFade isolate one clip when off and update all when on', () => {
  const spec = makeVoiceSpec({
    edit: {
      voiceClips: [
        { id: 'v1', in: 0, out: 3, at: 0 },
        { id: 'v2', in: 3, out: 6, at: 3 },
      ],
    },
  });

  const oneGain = setVoiceClipGain(spec, 0.4, 'v1', false, 6);
  assert.ok(oneGain);
  assert.equal(oneGain.spec.audio.voice?.gain, 1);
  assert.equal(oneGain.spec.edit?.voiceClips?.[0].gain, 0.4);
  assert.equal(oneGain.spec.edit?.voiceClips?.[1].gain, undefined);

  const oneFade = setVoiceClipFade(oneGain.spec, 0.6, 0, 'v1', false, 6);
  assert.ok(oneFade);
  assert.equal(oneFade.spec.audio.voice?.fadeInSec, 0.2);
  assert.equal(oneFade.spec.edit?.voiceClips?.[0].fadeInSec, 0.6);
  assert.equal(oneFade.spec.edit?.voiceClips?.[0].fadeOutSec, 0);
  assert.equal(oneFade.spec.edit?.voiceClips?.[1].fadeInSec, undefined);

  // No-op returns null (no bogus undo snapshot)
  assert.equal(setVoiceClipGain(oneFade.spec, 0.4, 'v1', false, 6), null);
  assert.equal(setVoiceClipFade(oneFade.spec, 0.6, 0, 'v1', false, 6), null);

  // Apply to all sets track and clears per-clip overrides consistently in one step
  const allGain = setVoiceClipGain(oneFade.spec, 0.8, 'v1', true, 6);
  assert.ok(allGain);
  assert.equal(allGain.spec.audio.voice?.gain, 0.8);
  assert.equal(allGain.spec.edit?.voiceClips?.[0].gain, undefined);
  assert.equal(allGain.spec.edit?.voiceClips?.[1].gain, undefined);

  // Voice clip selected with Apply to all on: every clip gets its own fade and track fade clears
  const allFade = setVoiceClipFade(allGain.spec, 0.4, 0.5, 'v1', true, 6);
  assert.ok(allFade);
  assert.equal(allFade.spec.audio.voice?.fadeInSec, undefined);
  assert.equal(allFade.spec.audio.voice?.fadeOutSec, undefined);
  assert.equal(allFade.spec.edit?.voiceClips?.[0].fadeInSec, 0.4);
  assert.equal(allFade.spec.edit?.voiceClips?.[0].fadeOutSec, 0.5);
  assert.equal(allFade.spec.edit?.voiceClips?.[1].fadeInSec, 0.4);
  assert.equal(allFade.spec.edit?.voiceClips?.[1].fadeOutSec, 0.5);

  // No clip selected: sets track-level fade and clears per-clip fades
  const trackFade = setVoiceClipFade(allFade.spec, 1.0, 1.0, null, true, 6);
  assert.ok(trackFade);
  assert.equal(trackFade.spec.audio.voice?.fadeInSec, 1);
  assert.equal(trackFade.spec.audio.voice?.fadeOutSec, 1);
  assert.equal(trackFade.spec.edit?.voiceClips?.[0].fadeInSec, undefined);
  assert.equal(trackFade.spec.edit?.voiceClips?.[0].fadeOutSec, undefined);
  assert.equal(trackFade.spec.edit?.voiceClips?.[1].fadeInSec, undefined);
  assert.equal(trackFade.spec.edit?.voiceClips?.[1].fadeOutSec, undefined);

  // Also works through applyVoiceClipOp
  const opRes = applyVoiceClipOp(spec, { kind: 'set_gain', voiceClipId: 'v2', gain: 1.2 }, 6, 6);
  assert.ok(opRes);
  assert.equal(opRes.spec.edit?.voiceClips?.[1].gain, 1.2);
});

test('per-clip gain and output-time fade after Speed match between preview and export', () => {
  const sr = 2000;
  const source = new Float32Array(sr * 2).fill(0.5);
  // 1s source clip at 0.5x -> 2s output duration; fadeIn 0.5s should reach 50% at t=0.25s, 100% at t=0.5s
  const voiceClips = [
    { id: 'v1', in: 0, out: 1, at: 0, speed: 0.5, gain: 0.8, fadeInSec: 0.5, fadeOutSec: 0 },
    { id: 'v2', in: 1, out: 2, at: 2, speed: 1.0, gain: 0.4, fadeInSec: 0, fadeOutSec: 0 },
  ];

  const preview = buildEditedVoiceMixSamples(source, {
    voiceClips,
    offsetSec: 0,
    totalSec: 3,
    gain: 1,
    fadeInSec: 0,
    fadeOutSec: 0,
    sampleRate: sr,
  });
  const exported = mixVoiceClips(source, sr, voiceClips, {
    offsetSec: 0,
    totalSec: 3,
    defaultGain: 1,
    defaultFadeInSec: 0,
    defaultFadeOutSec: 0,
    cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
  });

  assert.equal(preview.length, exported.length);
  for (let i = 0; i < preview.length; i += 1) {
    assert.equal(preview[i], exported[i]);
  }

  // Output-time fade in on v1: at t=0.25s (half of 0.5s fade), gain is ~0.5 * 0.8 = 0.4
  const idxFadeMid = Math.round(0.25 * sr);
  assert.ok(preview[idxFadeMid] > 0.12 && preview[idxFadeMid] < 0.28);

  // Midpoint of v1 at t=1.0s (well after 0.5s fadeIn) should be near 0.5 * 0.8 = 0.4
  const idxV1Mid = Math.round(1.0 * sr);
  assert.ok(Math.abs(preview[idxV1Mid] - 0.4) < 0.08);

  // Midpoint of v2 at t=2.5s should be 0.5 * 0.4 = 0.2
  const idxV2Mid = Math.round(2.5 * sr);
  assert.ok(Math.abs(preview[idxV2Mid] - 0.2) < 1e-4);

  // Cache key reacts to per-clip gain, fadeInSec, fadeOutSec, and track gain
  const keyBase = buildVoiceMixKey({
    voiceUrl: 'blob:v',
    voiceClips,
    offsetSec: 0,
    totalSec: 3,
    gain: 1,
    fadeInSec: 0,
    fadeOutSec: 0,
  });
  assert.notEqual(
    keyBase,
    buildVoiceMixKey({
      voiceUrl: 'blob:v',
      voiceClips,
      offsetSec: 0,
      totalSec: 3,
      gain: 0.5,
      fadeInSec: 0,
      fadeOutSec: 0,
    })
  );
  assert.notEqual(
    keyBase,
    buildVoiceMixKey({
      voiceUrl: 'blob:v',
      voiceClips: [{ ...voiceClips[0], gain: 0.5 }, voiceClips[1]],
      offsetSec: 0,
      totalSec: 3,
      gain: 1,
      fadeInSec: 0,
      fadeOutSec: 0,
    })
  );
});

test('history preserves voice asset IDs across remove/replace/AI voice undo and redo', () => {
  const specWithVoice = makeVoiceSpec();
  const plan = makePlan();
  let buf = createEditHistoryBuffer();

  const pushed = pushEditSnapshot(buf, {
    label: 'Remove voice',
    plan,
    spec: specWithVoice,
    buildMeta: undefined,
    changeLog: [],
    voiceRef: { mode: 'upload', assetId: 'voice_1', aiVoiceSpeed: 1 },
  });
  assert.equal(pushed.pushed, true);
  buf = pushed.buffer;

  // Asset referenced in undo stack is preserved
  const preservedUndo = getPreservedAssetIdsFromHistory(buf);
  assert.equal(preservedUndo.has('voice_1'), true);

  // After undo, redo stack still preserves the replaced asset
  const popped = popLastEditSnapshot(buf);
  assert.ok(popped.snapshot);
  const specWithoutVoice = { ...specWithVoice, audio: {} };
  const redoRes = pushEditRedoSnapshot(popped.buffer, {
    label: 'Remove voice',
    plan,
    spec: specWithoutVoice,
    buildMeta: undefined,
    changeLog: [],
    voiceRef: { mode: 'upload', assetId: undefined, aiVoiceSpeed: 1 },
  });
  assert.equal(popped.snapshot.spec.audio.voice?.assetId, 'voice_1');
  assert.equal(redoRes.pushed, true);
  assert.equal(redoRes.buffer.redo.length, 1);
});

test('NewProjectView covers all voice actions with undo/redo and keeps assets safe', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'components/new/NewProjectView.tsx'),
    'utf8'
  );
  assert.ok(src.includes('pendingVoiceUndoRef'));
  assert.ok(src.includes('didVoiceAudioChange'));
  assert.ok(src.includes('preservePrevAsset: true'));
  assert.ok(src.includes("label: currentSpec.audio.voice ? 'Replace voice' : 'Add voice'"));
  assert.ok(src.includes("label: currentSpec.audio.voice ? 'Replace AI voice' : 'Generate AI voice'"));
  assert.ok(src.includes("label: currentSpec.audio.voice ? 'Resync voice' : 'Add voice'"));
  assert.ok(src.includes("label: 'Remove voice'"));

  // In handleRemoveVoice, pushEditSnapshot must happen BEFORE deleteVoice
  const removeIdx = src.indexOf('const handleRemoveVoice = useCallback');
  const removeSlice = src.slice(removeIdx, removeIdx + 1800);
  const snapIdx = removeSlice.indexOf("label: 'Remove voice'");
  const delIdx = removeSlice.indexOf('await deleteVoice(scopeId, assetId)');
  assert.ok(snapIdx > 0 && delIdx > snapIdx);

  // restoreEditSnapshot must never call the voice generation API
  const restoreIdx = src.indexOf('const restoreEditSnapshot = useCallback');
  const restoreSlice = src.slice(restoreIdx, restoreIdx + 2400);
  assert.equal(restoreSlice.includes('attachAiVoiceToTarget'), false);
  assert.equal(restoreSlice.includes('/api/voice'), false);
});

test('previewSpeedDuration and EditorScreen always show 1x duration on the left', () => {
  // Single 1.5s clip at 0.5x (currently 3.0s) reopened -> "1.5s -> 3.0s"
  const single = previewSpeedDuration({
    clipSourceDurSec: 1.5,
    currentSpeed: 0.5,
    nextSpeed: 0.5,
    totalDurationSec: 3.0,
    applyToAll: false,
  });
  assert.equal(single.beforeSec, 1.5);
  assert.equal(single.afterSec, 3.0);

  // Changing slider to 2x keeps left at 1.5s (1x)
  const single2x = previewSpeedDuration({
    clipSourceDurSec: 1.5,
    currentSpeed: 0.5,
    nextSpeed: 2.0,
    totalDurationSec: 3.0,
    applyToAll: false,
  });
  assert.equal(single2x.beforeSec, 1.5);
  assert.equal(single2x.afterSec, 0.75);

  // Whole video scaled to 0.5x (1.5s at 1x -> 3.0s) reopened with Apply to whole video on
  const spec = makeVoiceSpec({
    meta: { ...makeVoiceSpec().meta, durationSec: 1.5 },
    scenes: [
      {
        id: 's1',
        beatId: 'b1',
        start: 0,
        dur: 1.5,
        camera: { pos: [0, 2, 6], target: [0, 0, 0], fovDeg: 45 },
        nodes: [],
      },
    ],
  });
  const scaled = applyWholeVideoSpeed(spec, 0.5, 6);
  assert.equal(scaled.ok, true);
  assert.equal(scaled.spec.edit?.globalSpeed, 0.5);

  const whole = previewSpeedDuration({
    clipSourceDurSec: 1.5,
    currentSpeed: 0.5,
    nextSpeed: 0.5,
    totalDurationSec: 3.0,
    applyToAll: true,
    globalSpeedBaseline: scaled.spec.edit?.globalSpeed,
  });
  assert.equal(whole.beforeSec, 1.5);
  assert.equal(whole.afterSec, 3.0);

  // EditorScreen wires 1x baseDurationSec for both single clip and Apply to whole video
  const editorSrc = fs.readFileSync(
    path.join(process.cwd(), 'components/new/editor/EditorScreen.tsx'),
    'utf8'
  );
  assert.ok(editorSrc.includes('editedVideoDurationSec * normalizeClipSpeed(spec.edit?.globalSpeed)'));
  assert.ok(editorSrc.includes('activeSpeedTarget?.sourceDur ?? 0'));
});

test('VoiceToolPanel and EditorTimeline wire per-clip fade overlay and Apply to all switch', () => {
  const panelSrc = fs.readFileSync(
    path.join(process.cwd(), 'components/new/editor/VoiceToolPanel.tsx'),
    'utf8'
  );
  assert.ok(panelSrc.includes('Apply to all'));
  assert.ok(panelSrc.includes('role="switch"'));

  const tlSrc = fs.readFileSync(
    path.join(process.cwd(), 'components/new/editor/EditorTimeline.tsx'),
    'utf8'
  );
  assert.ok(tlSrc.includes('voicePieceFadeGainAt'));
  assert.ok(tlSrc.includes('voicePieceFadeKeyTimes'));
  assert.ok(tlSrc.includes('voiceTrackSpan'));
  assert.ok(tlSrc.includes('clipFadeInSec={piece.fadeInSec}'));
  assert.ok(tlSrc.includes('clipFadeOutSec={piece.fadeOutSec}'));
  assert.ok(tlSrc.includes('widthPx={wPx}'));
  assert.ok(tlSrc.includes('durationSec={dur}'));
});

test('track-level 1s fade across two continuous pieces keeps full level at the cut and matches preview/timeline', () => {
  const sr = 2000;
  const source = new Float32Array(sr * 6).fill(0.5);
  const voiceClips = [
    { id: 'v1', in: 0, out: 3, at: 0 },
    { id: 'v2', in: 3, out: 6, at: 3 },
  ];

  const preview = buildEditedVoiceMixSamples(source, {
    voiceClips,
    offsetSec: 0,
    totalSec: 6,
    gain: 1,
    fadeInSec: 1,
    fadeOutSec: 1,
    sampleRate: sr,
  });
  const exported = mixVoiceClips(source, sr, voiceClips, {
    offsetSec: 0,
    totalSec: 6,
    defaultGain: 1,
    defaultFadeInSec: 1,
    defaultFadeOutSec: 1,
    cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
  });

  // Preview and export must be bit-identical
  assert.equal(preview.length, exported.length);
  for (let i = 0; i < preview.length; i += 1) {
    assert.equal(preview[i], exported[i]);
  }

  // Start fades in from 0 -> 0.25 at 0.5s -> 0.5 at 1.0s
  assert.ok(Math.abs(exported[0]) < 1e-4);
  assert.ok(Math.abs(exported[Math.round(0.5 * sr)] - 0.25) < 1e-3);
  assert.ok(Math.abs(exported[Math.round(1.0 * sr)] - 0.5) < 1e-3);

  // Full level across the cut at t=3.0s (no dip to silence)
  for (let dt = -0.05; dt <= 0.05; dt += 0.005) {
    const idx = Math.round((3.0 + dt) * sr);
    assert.ok(
      Math.abs(exported[idx] - 0.5) < 1e-3,
      `expected full level near cut at t=${(3.0 + dt).toFixed(3)}s, got ${exported[idx]}`
    );
  }

  // End fades out from 0.5 at 5.0s -> 0.25 at 5.5s -> ~0 at last sample
  assert.ok(Math.abs(exported[Math.round(5.0 * sr)] - 0.5) < 1e-3);
  assert.ok(Math.abs(exported[Math.round(5.5 * sr)] - 0.25) < 1e-3);
  assert.ok(exported[exported.length - 1] < 1e-3);

  // Timeline helper matches heard audio for both pieces
  const p1Params = {
    durationSec: 3,
    trackFadeInSec: 1,
    trackFadeOutSec: 1,
    trackOffsetSec: 0,
    trackDurationSec: 6,
  };
  const p2Params = {
    durationSec: 3,
    trackFadeInSec: 1,
    trackFadeOutSec: 1,
    trackOffsetSec: 3,
    trackDurationSec: 6,
  };
  assert.equal(voicePieceFadeGainAt(0, p1Params), 0);
  assert.ok(Math.abs(voicePieceFadeGainAt(0.5, p1Params) - 0.5) < 1e-9);
  assert.equal(voicePieceFadeGainAt(3, p1Params), 1);
  assert.equal(voicePieceFadeGainAt(0, p2Params), 1);
  assert.ok(Math.abs(voicePieceFadeGainAt(2.5, p2Params) - 0.5) < 1e-9);
  assert.equal(voicePieceFadeGainAt(3, p2Params), 0);
  assert.deepEqual(voicePieceFadeKeyTimes(p1Params), [0, 1, 3]);
  assert.deepEqual(voicePieceFadeKeyTimes(p2Params), [0, 2, 3]);

  // Gap between pieces: track fade still spans once (no dip inside piece ends adjacent to gap)
  const gappedClips = [
    { id: 'v1', in: 0, out: 2, at: 0 },
    { id: 'v2', in: 2, out: 4, at: 3 },
  ];
  const gappedOut = mixVoiceClips(source, sr, gappedClips, {
    offsetSec: 0,
    totalSec: 5,
    defaultGain: 1,
    defaultFadeInSec: 1,
    defaultFadeOutSec: 1,
    cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
  });
  // Before gap (t=1.8s) and after gap (t=3.2s) stay full level
  assert.ok(Math.abs(gappedOut[Math.round(1.8 * sr)] - 0.5) < 1e-3);
  assert.ok(Math.abs(gappedOut[Math.round(3.2 * sr)] - 0.5) < 1e-3);
  // Last piece fades out over its final second (t=4.5s => 50%)
  assert.ok(Math.abs(gappedOut[Math.round(4.5 * sr)] - 0.25) < 1e-3);
});

test('per-clip fade applies only to that clip and does not alter other pieces', () => {
  const sr = 2000;
  const source = new Float32Array(sr * 6).fill(0.5);
  const voiceClips = [
    { id: 'v1', in: 0, out: 3, at: 0, fadeOutSec: 1 },
    { id: 'v2', in: 3, out: 6, at: 3 },
  ];
  const out = mixVoiceClips(source, sr, voiceClips, {
    offsetSec: 0,
    totalSec: 6,
    defaultGain: 1,
    defaultFadeInSec: 0,
    defaultFadeOutSec: 0,
    cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
  });
  // Piece 1 fades out over 2.0..3.0s
  assert.ok(Math.abs(out[Math.round(2.5 * sr)] - 0.25) < 1e-3);
  // Piece 2 starts immediately at full level (3.05s well past cut micro-fade)
  assert.ok(Math.abs(out[Math.round(3.05 * sr)] - 0.5) < 1e-3);
});

