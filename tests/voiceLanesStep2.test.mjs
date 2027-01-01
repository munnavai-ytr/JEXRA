import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyVoiceClipOp,
  deleteVoiceClipById,
  filterVoiceClipsByLane,
  getEffectiveVoiceClips,
  getVoiceClipMoveBounds,
  getVoiceClipTrimBounds,
  moveVoiceClipAtTime,
  resetVoiceClips,
  resolveNearestFreeAtForLane,
  splitVoiceClipAtTime,
  trimVoiceClipRange,
} from '../lib/editor/voiceClipOps.ts';
import { applyClipOp } from '../lib/editor/clipOps.ts';
import { preserveManualSettingsAfterAiEdit } from '../lib/edit/safety.ts';
import {
  AUDIO_HARD_LIMIT,
  mixVoiceClips,
  VOICE_EXPORT_CUT_FADE_SEC,
} from '../lib/export/audioMix.ts';
import { EditVoiceClipSchema, VideoSpecSchema } from '../lib/engine/spec/types.ts';
import { validateSpec } from '../lib/engine/validate/validate.ts';

function makeSpec(opts = {}) {
  const voiceDur = opts.voiceDur ?? 6;
  const videoDur = opts.videoDur ?? 10;
  const offsetSec = opts.offsetSec ?? 0;
  const spec = {
    v: 1,
    meta: {
      id: 'proj_voice_lanes_test',
      title: 'Voice lanes test',
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: videoDur,
      seed: 1,
    },
    palette: {
      bg: '#111111',
      colors: ['#e3a63f', '#34d1bf', '#ffffff'],
    },
    scenes: [
      {
        id: 's1',
        beatId: 'b1',
        start: 0,
        dur: videoDur,
        camera: { pos: [0, 2, 6], target: [0, 0, 0], fovDeg: 45 },
        nodes: [],
      },
    ],
    captions: {
      mode: 'words',
      words: [{ t0: 0, t1: 1, text: 'Hello' }],
    },
    audio: {
      voice: {
        assetId: 'voice_asset_1',
        offsetSec,
        gain: 1,
      },
    },
    assets: {
      voice_asset_1: {
        kind: 'voice',
        mime: 'audio/mpeg',
        bytes: 12345,
        durationSec: voiceDur,
      },
    },
  };
  if (opts.edit !== undefined) {
    spec.edit = opts.edit;
  }
  return spec;
}

test('EditVoiceClipSchema and validateSpec validate lane 0/1 and allow cross-lane overlap', () => {
  assert.equal(EditVoiceClipSchema.safeParse({ id: 'v1', in: 0, out: 1, at: 0 }).success, true);
  assert.equal(
    EditVoiceClipSchema.safeParse({ id: 'v1', in: 0, out: 1, at: 0, lane: 0 }).success,
    true
  );
  assert.equal(
    EditVoiceClipSchema.safeParse({ id: 'v1', in: 0, out: 1, at: 0, lane: 1 }).success,
    true
  );
  assert.equal(
    EditVoiceClipSchema.safeParse({ id: 'v1', in: 0, out: 1, at: 0, lane: 2 }).success,
    false
  );
  assert.equal(
    EditVoiceClipSchema.safeParse({ id: 'v1', in: 0, out: 1, at: 0, lane: '1' }).success,
    false
  );

  // Overlapping pieces in DIFFERENT lanes are both preserved
  const layeredSpec = makeSpec({
    voiceDur: 6,
    edit: {
      voiceClips: [
        { id: 'v0', in: 0, out: 2, at: 0 },
        { id: 'v1', in: 1, out: 3, at: 0.5, lane: 1 },
        { id: 'v0_explicit', in: 3, out: 4, at: 3, lane: 0 },
      ],
    },
  });
  assert.equal(VideoSpecSchema.safeParse(layeredSpec).success, true);
  const resLayered = validateSpec(layeredSpec);
  assert.equal(resLayered.ok, true);
  assert.deepEqual(resLayered.spec.edit?.voiceClips, [
    { id: 'v0', in: 0, out: 2, at: 0 },
    { id: 'v1', in: 1, out: 3, at: 0.5, lane: 1 },
    { id: 'v0_explicit', in: 3, out: 4, at: 3 },
  ]);

  // Overlapping pieces in the SAME lane are dropped per lane
  const sameLaneOverlap = makeSpec({
    voiceDur: 6,
    edit: {
      voiceClips: [
        { id: 'a0', in: 0, out: 2, at: 0, lane: 0 },
        { id: 'a1_overlap', in: 0, out: 2, at: 1, lane: 0 },
        { id: 'b0', in: 0, out: 2, at: 0.5, lane: 1 },
        { id: 'b1_overlap', in: 0, out: 2, at: 1.5, lane: 1 },
        { id: 'b2_ok', in: 2, out: 3, at: 3, lane: 1 },
      ],
    },
  });
  const resOverlap = validateSpec(sameLaneOverlap);
  assert.equal(resOverlap.ok, true);
  assert.deepEqual(resOverlap.spec.edit?.voiceClips, [
    { id: 'a0', in: 0, out: 2, at: 0 },
    { id: 'b0', in: 0, out: 2, at: 0.5, lane: 1 },
    { id: 'b2_ok', in: 2, out: 3, at: 3, lane: 1 },
  ]);

  // Invalid lane resets to 0 instead of dropping valid piece
  const badLane = makeSpec({
    voiceDur: 6,
    edit: {
      voiceClips: [{ id: 'bad', in: 0, out: 1, at: 0, lane: 9 }],
    },
  });
  const resBad = validateSpec(badLane);
  assert.equal(resBad.ok, true);
  assert.deepEqual(resBad.spec.edit?.voiceClips, [{ id: 'bad', in: 0, out: 1, at: 0 }]);
});

test('preserveManualSettingsAfterAiEdit and applyClipOp keep lane', () => {
  const voiceClips = [
    { id: 'voice_1', in: 0, out: 2, at: 0 },
    { id: 'voice_2', in: 2, out: 4, at: 0.5, lane: 1 },
  ];
  const base = makeSpec({ edit: { voiceClips } });

  const preserved = preserveManualSettingsAfterAiEdit(base, makeSpec());
  assert.deepEqual(preserved.edit?.voiceClips, voiceClips);

  const afterSplit = applyClipOp(base, {
    kind: 'split',
    clipId: 'clip_1',
    playheadTimeSec: 2,
  });
  assert.ok(afterSplit);
  assert.deepEqual(afterSplit.spec.edit?.voiceClips, voiceClips);

  const afterResetClips = applyClipOp(afterSplit.spec, { kind: 'reset_all' });
  assert.ok(afterResetClips);
  assert.deepEqual(afterResetClips.spec.edit?.voiceClips, voiceClips);
});

test('split, trim, delete, and move bounds are lane-aware', () => {
  const spec = makeSpec({
    voiceDur: 6,
    videoDur: 10,
    edit: {
      voiceClips: [
        { id: 'v0', in: 0, out: 2, at: 1 },
        { id: 'v1', in: 2, out: 4, at: 0.5, lane: 1 },
      ],
    },
  });

  // Lane 0 trim & move ignore lane 1 piece even though they overlap
  const trimBounds0 = getVoiceClipTrimBounds(spec, 'v0');
  assert.ok(trimBounds0);
  assert.equal(trimBounds0.maxOut, 6);

  const moveBounds0 = getVoiceClipMoveBounds(spec, 'v0', 10);
  assert.deepEqual(moveBounds0, { dur: 2, minAt: 0, maxAt: 8, curAt: 1 });

  // Trim on lane 1 keeps lane: 1
  const trimmed1 = trimVoiceClipRange(spec, 'v1', 2.4, 4);
  assert.ok(trimmed1);
  const trimmedPiece = trimmed1.spec.edit?.voiceClips?.find((p) => p.id === 'v1');
  assert.deepEqual(trimmedPiece, { id: 'v1', in: 2.4, out: 4, at: 0.9, lane: 1 });

  // Split on lane 1 keeps lane: 1 on BOTH parts
  const split1 = splitVoiceClipAtTime(spec, 'v1', 1.5);
  assert.ok(split1);
  const lane1Parts = filterVoiceClipsByLane(split1.spec.edit?.voiceClips ?? [], 1);
  assert.deepEqual(lane1Parts, [
    { id: 'v1', in: 2, out: 3, at: 0.5, lane: 1 },
    { id: 'voice_3', in: 3, out: 4, at: 1.5, lane: 1 },
  ]);

  // Delete piece on lane 1 leaves lane 0 untouched
  const deleted = deleteVoiceClipById(split1.spec, 'v1');
  assert.ok(deleted);
  assert.equal(filterVoiceClipsByLane(deleted.spec.edit?.voiceClips ?? [], 0).length, 1);
  assert.equal(filterVoiceClipsByLane(deleted.spec.edit?.voiceClips ?? [], 1).length, 1);
});

test('moveVoiceClipAtTime moves between lanes, snaps to nearest free gap, and returns null when full', () => {
  const spec = makeSpec({
    voiceDur: 6,
    videoDur: 6,
    edit: {
      voiceClips: [
        { id: 'v0', in: 0, out: 1, at: 1.2 },
        { id: 'blocker', in: 0, out: 2, at: 1, lane: 1 },
      ],
    },
  });

  // Dropping v0 (dur 1) onto lane 1 at 1.2 overlaps blocker [1, 3] -> nearest free space is [0, 1] at 0
  assert.equal(
    resolveNearestFreeAtForLane(spec.edit.voiceClips, 'v0', 1, 1.2, 1, 6),
    0
  );
  const movedDown = applyVoiceClipOp(
    spec,
    { kind: 'move', voiceClipId: 'v0', at: 1.2, lane: 1 },
    6,
    6
  );
  assert.ok(movedDown);
  assert.deepEqual(
    movedDown.spec.edit?.voiceClips?.find((p) => p.id === 'v0'),
    { id: 'v0', in: 0, out: 1, at: 0, lane: 1 }
  );

  // Moving back to lane 0 omits lane property
  const movedBack = moveVoiceClipAtTime(movedDown.spec, 'v0', 0.5, 6, 6, 0);
  assert.ok(movedBack);
  const backPiece = movedBack.spec.edit?.voiceClips?.find((p) => p.id === 'v0');
  assert.deepEqual(backPiece, { id: 'v0', in: 0, out: 1, at: 0.5 });
  assert.equal('lane' in backPiece, false);

  // When lane 1 has NO free space fitting dur=1, returns null (piece stays where it was)
  const fullSpec = makeSpec({
    voiceDur: 6,
    videoDur: 3,
    edit: {
      voiceClips: [
        { id: 'v0', in: 0, out: 1, at: 0 },
        { id: 'b1', in: 0, out: 1.2, at: 0, lane: 1 },
        { id: 'b2', in: 1.2, out: 2.5, at: 1.7, lane: 1 },
      ],
    },
  });
  assert.equal(moveVoiceClipAtTime(fullSpec, 'v0', 1, 3, 6, 1), null);
});

test('resetVoiceClips returns layered project to one full piece on lane 0', () => {
  const layered = makeSpec({
    voiceDur: 5,
    edit: {
      voiceClips: [
        { id: 'v0', in: 0, out: 2, at: 0 },
        { id: 'v1', in: 2, out: 4, at: 0.5, lane: 1 },
      ],
    },
  });
  const res = resetVoiceClips(layered);
  assert.ok(res);
  assert.equal(res.spec.edit, undefined);
  assert.deepEqual(getEffectiveVoiceClips(res.spec), [
    { id: 'voice_1', in: 0, out: 5, at: 0 },
  ]);
});

test('mixVoiceClips mixes two overlapping lanes with 10ms cut fades and hard limiting', () => {
  const sr = 1000;
  const source = new Float32Array(2000).fill(0.4);

  const mixed = mixVoiceClips(
    source,
    sr,
    [
      { id: 'a', in: 0, out: 1.0, at: 0, lane: 0 }, // [0, 1000]
      { id: 'b', in: 0, out: 1.0, at: 0.5, lane: 1 }, // [500, 1500]
    ],
    {
      offsetSec: 0,
      totalSec: 2.0,
      cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
    }
  );
  assert.equal(mixed.length, 2000);
  // Only lane 0 at 250ms
  assert.ok(Math.abs(mixed[250] - 0.4) < 1e-6);
  // Both lanes sum cleanly at 750ms (0.4 + 0.4 = 0.8)
  assert.ok(Math.abs(mixed[750] - 0.8) < 1e-6);
  // Only lane 1 at 1250ms
  assert.ok(Math.abs(mixed[1250] - 0.4) < 1e-6);
  // Silence after 1500ms
  assert.equal(mixed[1750], 0);
  // Cut fade edges stay smooth at 0
  assert.equal(mixed[0], 0);
  assert.equal(mixed[1499], 0);

  // Loud overlapping lanes are hard-limited to <= AUDIO_HARD_LIMIT (no clipping/distortion)
  const loud = new Float32Array(2000).fill(0.85);
  const limited = mixVoiceClips(
    loud,
    sr,
    [
      { id: 'a', in: 0, out: 1.0, at: 0, lane: 0 },
      { id: 'b', in: 0, out: 1.0, at: 0, lane: 1 },
    ],
    {
      offsetSec: 0,
      totalSec: 1.0,
      cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
    }
  );
  for (let i = 0; i < limited.length; i += 1) {
    assert.ok(limited[i] <= AUDIO_HARD_LIMIT && limited[i] >= -AUDIO_HARD_LIMIT);
  }
  assert.ok(Math.abs(limited[500] - AUDIO_HARD_LIMIT) < 1e-5);
});

test('EditorTimeline and VideoPreviewPlayer wire conditional second voice lane cleanly', () => {
  const timelineSrc = fs.readFileSync(
    path.join(process.cwd(), 'components/new/editor/EditorTimeline.tsx'),
    'utf8'
  );
  assert.ok(
    timelineSrc.includes('const showVoiceLane1 = !voiceMissing && (hasLane1Pieces || movingVoiceState !== null);')
  );
  assert.ok(timelineSrc.includes('data-tl-voice-lane="0"'));
  assert.ok(timelineSrc.includes('data-tl-voice-lane="1"'));
  assert.ok(timelineSrc.includes('onMoveVoiceClip?.(drag.voiceClipId, drag.latestAt, drag.latestLane)'));

  const playerSrc = fs.readFileSync(
    path.join(process.cwd(), 'components/engine/VideoPreviewPlayer.tsx'),
    'utf8'
  );
  assert.ok(playerSrc.includes('hasLane1Audio'));
  assert.ok(playerSrc.includes('filterVoiceClipsByLane'));
  assert.ok(playerSrc.includes('releaseLane1Audio'));
  assert.ok(playerSrc.includes('audio2UnlockedRef'));
  assert.ok(playerSrc.includes('const setLane1AudioEl = useCallback('));
  assert.ok(playerSrc.includes('ref={setLane1AudioEl}'));
  assert.equal(playerSrc.includes('ref={(el) =>'), false);
  assert.ok(playerSrc.includes("isAbortPlayError"));
  assert.ok(playerSrc.includes('lane1NeedsSeekOnLoadRef'));
  assert.ok(playerSrc.includes('syncLane1OnReady'));
});
