import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { VoiceToolBar } from '../components/new/editor/VoiceToolBar.tsx';
import {
  applyVoiceClipOp,
  canSplitVoiceClip,
  deleteVoiceClipById,
  getEffectiveVoiceClips,
  getVoiceClipMoveBounds,
  getVoiceClipTrimBounds,
  MAX_VOICE_CLIPS,
  MIN_VOICE_CLIP_SEC,
  moveVoiceClipAtTime,
  resetVoiceClips,
  resolveVoicePieceAtTime,
  splitVoiceClipAtTime,
  trimVoiceClipRange,
} from '../lib/editor/voiceClipOps.ts';
import { applyClipOp } from '../lib/editor/clipOps.ts';
import { preserveManualSettingsAfterAiEdit } from '../lib/edit/safety.ts';
import { clearVoice, retimeSpec } from '../lib/engine/voice/retime.ts';
import {
  AUDIO_HARD_LIMIT,
  mixVoiceClips,
  VOICE_EXPORT_CUT_FADE_SEC,
} from '../lib/export/audioMix.ts';
import { EditSchema, VideoSpecSchema } from '../lib/engine/spec/types.ts';
import { validateSpec } from '../lib/engine/validate/validate.ts';

function makeVoiceSpec(opts = {}) {
  const voiceDur = opts.voiceDur ?? 6;
  const videoDur = opts.videoDur ?? 10;
  const offsetSec = opts.offsetSec ?? 0;
  const spec = {
    v: 1,
    meta: {
      id: 'proj_voice_test',
      title: 'Voice test',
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
        dur: videoDur / 2,
        camera: { pos: [0, 2, 6], target: [0, 0, 0], fovDeg: 45 },
        nodes: [],
      },
      {
        id: 's2',
        beatId: 'b2',
        start: videoDur / 2,
        dur: videoDur / 2,
        camera: { pos: [0, 2, 6], target: [0, 0, 0], fovDeg: 45 },
        nodes: [],
      },
    ],
    captions: {
      mode: 'words',
      words: [
        { t0: 0, t1: 1, text: 'Hello' },
        { t0: 1, t1: 2, text: 'world' },
      ],
    },
    audio: opts.noVoice
      ? {}
      : {
          voice: {
            assetId: 'voice_asset_1',
            offsetSec,
            gain: 1,
          },
        },
    assets: opts.noVoice
      ? undefined
      : {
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
  if (!spec.assets) {
    delete spec.assets;
  }
  return spec;
}

test('getEffectiveVoiceClips handles absent, empty array, and unsorted pieces', () => {
  const whole = makeVoiceSpec({ voiceDur: 5.5 });
  assert.deepEqual(getEffectiveVoiceClips(whole), [
    { id: 'voice_1', in: 0, out: 5.5, at: 0 },
  ]);

  const empty = makeVoiceSpec({ edit: { voiceClips: [] } });
  assert.deepEqual(getEffectiveVoiceClips(empty), []);

  const unsorted = makeVoiceSpec({
    edit: {
      voiceClips: [
        { id: 'voice_2', in: 2, out: 4, at: 3 },
        { id: 'voice_1', in: 0, out: 2, at: 0.5 },
      ],
    },
  });
  assert.deepEqual(
    getEffectiveVoiceClips(unsorted).map((p) => p.id),
    ['voice_1', 'voice_2']
  );

  const noVoice = makeVoiceSpec({ noVoice: true });
  assert.deepEqual(getEffectiveVoiceClips(noVoice), []);
});

test('resolveVoicePieceAtTime handles gaps, positive/negative offsetSec, and tail', () => {
  const pieces = [
    { id: 'voice_1', in: 0, out: 2, at: 0.5 },
    { id: 'voice_2', in: 2.5, out: 4, at: 4.0 },
  ];

  // Positive offset +0.5 shifts pieces to [1.0, 3.0] and [4.5, 6.0]
  assert.equal(resolveVoicePieceAtTime(pieces, 0.5, 0.8).piece, null);
  assert.equal(resolveVoicePieceAtTime(pieces, 0.5, 0.8).nextPieceStartSec, 1.0);

  const inFirst = resolveVoicePieceAtTime(pieces, 0.5, 1.5);
  assert.equal(inFirst.piece?.id, 'voice_1');
  assert.ok(Math.abs(inFirst.audioTimeSec - 0.5) < 1e-6);

  const inGap = resolveVoicePieceAtTime(pieces, 0.5, 3.5);
  assert.equal(inGap.piece, null);
  assert.equal(inGap.nextPieceStartSec, 4.5);

  const inSecond = resolveVoicePieceAtTime(pieces, 0.5, 5.0);
  assert.equal(inSecond.piece?.id, 'voice_2');
  assert.ok(Math.abs(inSecond.audioTimeSec - 3.0) < 1e-6);

  const afterAll = resolveVoicePieceAtTime(pieces, 0.5, 7.0);
  assert.equal(afterAll.piece, null);
  assert.equal(afterAll.nextPieceStartSec, null);

  // Negative offset -0.5 shifts piece 1 to [0.0, 2.0]
  const neg = resolveVoicePieceAtTime(pieces, -0.5, 0.25);
  assert.equal(neg.piece?.id, 'voice_1');
  assert.ok(Math.abs(neg.audioTimeSec - 0.25) < 1e-6);
});

test('splitVoiceClipAtTime respects playhead, offsetSec, 0.2s min, and 40-piece cap', () => {
  const base = makeVoiceSpec({ voiceDur: 6, offsetSec: 0.5 });

  // Playhead at 0.6 is only 0.1s into piece starting at 0.5 -> rejected
  const tooEarly = canSplitVoiceClip(base, 'voice_1', 0.6);
  assert.equal(tooEarly.ok, false);
  assert.ok(tooEarly.hint.includes('0.2s'));
  assert.equal(splitVoiceClipAtTime(base, 'voice_1', 0.6), null);

  // Too close to end (piece ends at 6.5)
  assert.equal(canSplitVoiceClip(base, 'voice_1', 6.4).ok, false);
  assert.equal(splitVoiceClipAtTime(base, 'voice_1', 6.4), null);

  // Valid split at 2.5 timeline => 2.0s into piece
  assert.equal(canSplitVoiceClip(base, 'voice_1', 2.5).ok, true);
  const split = splitVoiceClipAtTime(base, 'voice_1', 2.5);
  assert.ok(split);
  assert.deepEqual(split.spec.edit?.voiceClips, [
    { id: 'voice_1', in: 0, out: 2, at: 0.5 - 0.5 },
    { id: 'voice_2', in: 2, out: 6, at: 2 },
  ]);
  assert.equal(split.selectedVoiceClipId, 'voice_2');

  // Max 40 pieces guard
  const fullPieces = Array.from({ length: MAX_VOICE_CLIPS }, (_, i) => ({
    id: `voice_${i + 1}`,
    in: i * 0.5,
    out: i * 0.5 + 0.5,
    at: i * 0.5,
  }));
  const fullSpec = makeVoiceSpec({
    voiceDur: 30,
    videoDur: 30,
    edit: { voiceClips: fullPieces },
  });
  const capped = canSplitVoiceClip(fullSpec, 'voice_1', 0.25);
  assert.equal(capped.ok, false);
  assert.ok(capped.hint.includes(String(MAX_VOICE_CLIPS)));
  assert.equal(splitVoiceClipAtTime(fullSpec, 'voice_1', 0.25), null);
});

test('deleteVoiceClipById leaves silent gap and keeps empty array when last piece removed', () => {
  const spec = makeVoiceSpec({
    voiceDur: 6,
    edit: {
      voiceClips: [
        { id: 'voice_1', in: 0, out: 2, at: 0 },
        { id: 'voice_2', in: 2, out: 4, at: 2 },
        { id: 'voice_3', in: 4, out: 6, at: 4 },
      ],
    },
  });

  const delMid = deleteVoiceClipById(spec, 'voice_2');
  assert.ok(delMid);
  assert.equal(delMid.selectedVoiceClipId, null);
  assert.deepEqual(delMid.spec.edit?.voiceClips, [
    { id: 'voice_1', in: 0, out: 2, at: 0 },
    { id: 'voice_3', in: 4, out: 6, at: 4 },
  ]);

  // Deleting last remaining piece produces explicit empty array []
  const oneLeft = makeVoiceSpec({
    voiceDur: 6,
    edit: { voiceClips: [{ id: 'voice_1', in: 0, out: 2, at: 0 }] },
  });
  const delLast = deleteVoiceClipById(oneLeft, 'voice_1');
  assert.ok(delLast);
  assert.deepEqual(delLast.spec.edit?.voiceClips, []);
  assert.notEqual(delLast.spec.edit?.voiceClips, undefined);
});

test('trimVoiceClipRange enforces min 0.2s, file length, at >= 0, and non-overlap', () => {
  const spec = makeVoiceSpec({
    voiceDur: 6,
    edit: {
      voiceClips: [
        { id: 'voice_1', in: 0, out: 1.5, at: 0 },
        { id: 'voice_2', in: 2.0, out: 4.0, at: 2.0 },
        { id: 'voice_3', in: 4.5, out: 5.5, at: 4.5 },
      ],
    },
  });

  const bounds = getVoiceClipTrimBounds(spec, 'voice_2');
  assert.ok(bounds);
  // Prev ends at 1.5 => voice_2 can pull left at most 0.5s (from at=2.0 to 1.5) => minIn = 1.5
  assert.equal(bounds.minIn, 1.5);
  // Next starts at 4.5 => voice_2 (at=2.0, in=2.0) can extend right at most to 4.5 => maxOut = 4.5
  assert.equal(bounds.maxOut, 4.5);

  // Trim left edge inward shifts `at` so remaining audio stays synced
  const trimmedLeft = trimVoiceClipRange(spec, 'voice_2', 2.6, 4.0);
  assert.ok(trimmedLeft);
  const p2Left = trimmedLeft.spec.edit?.voiceClips?.[1];
  assert.deepEqual(p2Left, { id: 'voice_2', in: 2.6, out: 4.0, at: 2.6 });

  // Attempt to trim below 0.2s clamps to min 0.2s
  const tooShort = trimVoiceClipRange(spec, 'voice_2', 3.95, 4.0);
  assert.ok(tooShort);
  const p2Short = tooShort.spec.edit?.voiceClips?.[1];
  assert.ok(p2Short);
  assert.ok(p2Short.out - p2Short.in >= MIN_VOICE_CLIP_SEC - 1e-6);

  // Attempt to trim right edge past next piece clamps to maxOut = 4.5
  const pastNext = trimVoiceClipRange(spec, 'voice_2', 2.0, 6.0);
  assert.ok(pastNext);
  assert.equal(pastNext.spec.edit?.voiceClips?.[1]?.out, 4.5);

  // File duration bound on last piece
  const lastBounds = getVoiceClipTrimBounds(spec, 'voice_3');
  assert.ok(lastBounds);
  assert.equal(lastBounds.maxOut, 6);
  const pastFile = trimVoiceClipRange(spec, 'voice_3', 4.5, 9.0);
  assert.ok(pastFile);
  assert.equal(pastFile.spec.edit?.voiceClips?.[2]?.out, 6);
});

test('moveVoiceClipAtTime clamps within neighbours and 0', () => {
  const spec = makeVoiceSpec({
    voiceDur: 6,
    videoDur: 10,
    edit: {
      voiceClips: [
        { id: 'voice_1', in: 0, out: 1.5, at: 0 },
        { id: 'voice_2', in: 2.0, out: 3.0, at: 2.5 },
        { id: 'voice_3', in: 4.0, out: 5.0, at: 5.0 },
      ],
    },
  });

  const bounds = getVoiceClipMoveBounds(spec, 'voice_2', 10);
  assert.deepEqual(bounds, {
    dur: 1,
    minAt: 1.5,
    maxAt: 4.0,
    curAt: 2.5,
  });

  const movedLeft = moveVoiceClipAtTime(spec, 'voice_2', -5, 10);
  assert.ok(movedLeft);
  assert.equal(movedLeft.spec.edit?.voiceClips?.[1]?.at, 1.5);

  const movedRight = moveVoiceClipAtTime(spec, 'voice_2', 99, 10);
  assert.ok(movedRight);
  assert.equal(movedRight.spec.edit?.voiceClips?.[1]?.at, 4.0);
});

test('resetVoiceClips removes voiceClips while keeping video clips if present', () => {
  const withBoth = makeVoiceSpec({
    edit: {
      clips: [{ id: 'clip_1', sceneId: 's1', in: 0, out: 5 }],
      voiceClips: [{ id: 'voice_1', in: 0, out: 2, at: 0 }],
    },
  });
  const resBoth = resetVoiceClips(withBoth);
  assert.ok(resBoth);
  assert.equal(resBoth.spec.edit?.voiceClips, undefined);
  assert.deepEqual(resBoth.spec.edit?.clips, [
    { id: 'clip_1', sceneId: 's1', in: 0, out: 5 },
  ]);

  const voiceOnly = makeVoiceSpec({
    edit: { voiceClips: [{ id: 'voice_1', in: 0, out: 2, at: 0 }] },
  });
  const resOnly = applyVoiceClipOp(voiceOnly, { kind: 'reset_voice' }, 10);
  assert.ok(resOnly);
  assert.equal(resOnly.spec.edit, undefined);
});

test('EditSchema and validateSpec allow voiceClips without clips, clamp, and reject overlaps', () => {
  assert.equal(
    EditSchema.safeParse({ voiceClips: [{ id: 'v1', in: 0, out: 1, at: 0 }] }).success,
    true
  );
  assert.equal(EditSchema.safeParse({ voiceClips: [] }).success, true);

  // Strict schema rejects unknown keys inside voiceClips item
  assert.equal(
    EditSchema.safeParse({
      voiceClips: [{ id: 'v1', in: 0, out: 1, at: 0, extra: 1 }],
    }).success,
    false
  );

  // VideoSpecSchema accepts edit with voiceClips and no video clips
  const voiceOnlySpec = makeVoiceSpec({
    voiceDur: 4,
    edit: {
      voiceClips: [
        { id: 'v1', in: 0, out: 1.5, at: 0 },
        { id: 'v2', in: 2, out: 4, at: 2 },
      ],
    },
  });
  assert.equal(VideoSpecSchema.safeParse(voiceOnlySpec).success, true);

  // validateSpec preserves empty array [] without dropping edit
  const emptyValidated = validateSpec(makeVoiceSpec({ edit: { voiceClips: [] } }));
  assert.equal(emptyValidated.ok, true);
  assert.deepEqual(emptyValidated.spec.edit?.voiceClips, []);

  // validateSpec clamps out to voice duration, drops <0.2s, drops overlaps, sorts by at
  const messy = makeVoiceSpec({
    voiceDur: 3.0,
    edit: {
      voiceClips: [
        { id: 'late', in: 1.0, out: 5.0, at: 2.0 }, // clamped out -> 3.0 (dur 2.0)
        { id: 'short', in: 0, out: 0.1, at: 0 }, // < 0.2s -> dropped
        { id: 'first', in: 0, out: 1.5, at: 0 }, // kept [0, 1.5]
        { id: 'overlap', in: 0, out: 1.5, at: 1.0 }, // overlaps first -> dropped
      ],
    },
  });
  const res = validateSpec(messy);
  assert.equal(res.ok, true);
  assert.deepEqual(res.spec.edit?.voiceClips, [
    { id: 'first', in: 0, out: 1.5, at: 0 },
    { id: 'late', in: 1.0, out: 3.0, at: 2.0 },
  ]);
  assert.equal(res.spec.edit?.clips, undefined);

  // Max 40 pieces enforced
  const many = Array.from({ length: 45 }, (_, i) => ({
    id: `v_${i}`,
    in: 0,
    out: 0.5,
    at: i * 0.6,
  }));
  const cappedRes = validateSpec(
    makeVoiceSpec({ voiceDur: 5, videoDur: 40, edit: { voiceClips: many } })
  );
  assert.equal(cappedRes.ok, true);
  assert.equal(cappedRes.spec.edit?.voiceClips?.length, MAX_VOICE_CLIPS);
});

test('applyClipOp, reset_all, and preserveManualSettingsAfterAiEdit preserve voiceClips', () => {
  const voiceClips = [
    { id: 'voice_1', in: 0, out: 1.5, at: 0 },
    { id: 'voice_2', in: 2, out: 4, at: 2.5 },
  ];
  const base = makeVoiceSpec({ edit: { voiceClips } });

  const splitClip = applyClipOp(base, {
    kind: 'split',
    clipId: 'clip_1',
    playheadTimeSec: 2.0,
  });
  assert.ok(splitClip);
  assert.deepEqual(splitClip.spec.edit?.voiceClips, voiceClips);

  const resetAll = applyClipOp(splitClip.spec, { kind: 'reset_all' });
  assert.ok(resetAll);
  assert.equal(resetAll.spec.edit?.clips, undefined);
  assert.deepEqual(resetAll.spec.edit?.voiceClips, voiceClips);

  // preserveManualSettingsAfterAiEdit preserves voiceClips even without video clips
  const nextAiSpec = makeVoiceSpec();
  const preserved = preserveManualSettingsAfterAiEdit(base, nextAiSpec);
  assert.deepEqual(preserved.edit?.voiceClips, voiceClips);
  assert.equal(preserved.edit?.clips, undefined);
});

test('retimeSpec and clearVoice clear voiceClips while keeping video clips', () => {
  const clips = [{ id: 'clip_1', sceneId: 's1', in: 0, out: 4 }];
  const spec = makeVoiceSpec({
    voiceDur: 6,
    edit: {
      clips,
      voiceClips: [{ id: 'voice_1', in: 0, out: 2, at: 0 }],
    },
  });

  const retimed = retimeSpec(
    spec,
    {
      beatSpans: [
        { id: 'b1', t0: 0, t1: 3 },
        { id: 'b2', t0: 3, t1: 6 },
      ],
      words: [
        { t0: 0, t1: 1, text: 'Hello' },
        { t0: 3, t1: 4, text: 'world' },
      ],
      matchedRatio: 1,
      method: 'stub',
      warnings: [],
    },
    {
      assetId: 'voice_asset_2',
      mime: 'audio/mpeg',
      bytes: 22222,
      audioDurationSec: 6,
    }
  );
  assert.equal(retimed.spec.edit?.voiceClips, undefined);
  assert.deepEqual(retimed.spec.edit?.clips, clips);

  const cleared = clearVoice(spec);
  assert.equal(cleared.edit?.voiceClips, undefined);
  assert.deepEqual(cleared.edit?.clips, clips);

  // If no video clips exist, clearVoice removes edit completely
  const voiceOnly = makeVoiceSpec({
    edit: { voiceClips: [{ id: 'voice_1', in: 0, out: 2, at: 0 }] },
  });
  assert.equal(clearVoice(voiceOnly).edit, undefined);
});

test('mixVoiceClips renders exact length, gaps, cuts past video end, and 10ms edge fades', () => {
  const sr = 1000;
  const source = new Float32Array(4000).fill(0.5);

  // Empty array -> exact silence
  const silence = mixVoiceClips(source, sr, [], {
    offsetSec: 0,
    totalSec: 2,
    cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC,
  });
  assert.equal(silence.length, 2000);
  assert.ok(silence.every((v) => v === 0));

  // Two pieces with offset +0.2s, second piece extends past totalSec (2.0s)
  const mixed = mixVoiceClips(
    source,
    sr,
    [
      { in: 0.0, out: 0.5, at: 0.0 }, // timeline [0.2, 0.7]
      { in: 1.0, out: 3.0, at: 1.2 }, // timeline [1.4, 3.4] -> cut at 2.0
    ],
    {
      offsetSec: 0.2,
      totalSec: 2.0,
      cutFadeSec: VOICE_EXPORT_CUT_FADE_SEC, // 10 samples at 1000 Hz
    }
  );
  assert.equal(mixed.length, 2000);

  // Before piece 1: silence
  assert.equal(mixed[0], 0);
  assert.equal(mixed[199], 0);
  // Piece 1 start has 10ms fade-in (0 -> 0.5)
  assert.equal(mixed[200], 0);
  assert.ok(mixed[205] > 0 && mixed[205] < 0.5);
  // Piece 1 midpoint is full amplitude 0.5
  assert.ok(Math.abs(mixed[450] - 0.5) < 1e-6);
  // Piece 1 end has 10ms fade-out
  assert.equal(mixed[699], 0);
  // Gap [0.7, 1.4]: silence
  assert.equal(mixed[700], 0);
  assert.equal(mixed[1000], 0);
  assert.equal(mixed[1399], 0);
  // Piece 2 start has 10ms fade-in and tail cut at 2.0s has 10ms fade-out
  assert.equal(mixed[1400], 0);
  assert.ok(Math.abs(mixed[1700] - 0.5) < 1e-6);
  assert.equal(mixed[1999], 0);

  // Hard limit clamping on loud overlap
  const loud = new Float32Array(500).fill(0.9);
  const clamped = mixVoiceClips(
    loud,
    sr,
    [
      { in: 0, out: 0.5, at: 0 },
      { in: 0, out: 0.5, at: 0 },
    ],
    { offsetSec: 0, totalSec: 0.5, cutFadeSec: 0 }
  );
  assert.ok(clamped[250] <= AUDIO_HARD_LIMIT);
  assert.ok(clamped[250] >= AUDIO_HARD_LIMIT - 1e-6);
});

test('manual voice clip edits bypass AI access gate and buildChangePlan', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'components/new/NewProjectView.tsx'),
    'utf8'
  );
  assert.ok(src.includes('onApplyVoiceClipOp={handleApplyVoiceClipOp}'));
  const start = src.indexOf('const handleApplyVoiceClipOp = useCallback(');
  assert.ok(start >= 0, 'handleApplyVoiceClipOp must exist');
  const body = src.slice(start, start + 1200);
  assert.equal(body.includes('buildChangePlan'), false);
  assert.equal(body.includes('aiAccess'), false);
});

test('VoiceToolBar shows Reset voice when voiceClips is defined and places it first when all pieces are deleted', () => {
  const noop = () => {};
  const baseProps = {
    hasVoice: true,
    voiceClipSelected: false,
    activeTool: null,
    onBack: noop,
    onSelectTool: noop,
    onOpenVoice: noop,
    onRequestRemove: noop,
    onResetVoice: noop,
  };

  // No edit: Reset voice is hidden
  const uneditedHtml = renderToStaticMarkup(
    React.createElement(VoiceToolBar, {
      ...baseProps,
      hasVoiceEdit: false,
      allVoiceDeleted: false,
    })
  );
  assert.equal(uneditedHtml.includes('Reset voice'), false);
  assert.ok(uneditedHtml.includes('Volume'));
  assert.ok(uneditedHtml.includes('Remove'));

  // Edited (1+ pieces, none selected): Reset voice is shown in main voice toolbar
  const editedHtml = renderToStaticMarkup(
    React.createElement(VoiceToolBar, {
      ...baseProps,
      hasVoiceEdit: true,
      allVoiceDeleted: false,
    })
  );
  assert.ok(editedHtml.includes('Reset voice'));
  assert.ok(editedHtml.includes('Volume'));
  assert.ok(editedHtml.includes('Sync'));
  assert.ok(editedHtml.includes('Fade'));
  assert.ok(editedHtml.includes('Voice'));
  assert.ok(editedHtml.includes('Remove'));

  // All pieces deleted (empty array): Reset voice is shown FIRST (right after Back button)
  const deletedHtml = renderToStaticMarkup(
    React.createElement(VoiceToolBar, {
      ...baseProps,
      hasVoiceEdit: true,
      allVoiceDeleted: true,
    })
  );
  const resetIdx = deletedHtml.indexOf('Reset voice');
  const voiceIdx = deletedHtml.indexOf('>Voice<');
  assert.ok(resetIdx > 0, 'Reset voice must be rendered when all pieces are deleted');
  assert.ok(voiceIdx > resetIdx, 'Reset voice must appear first before Voice');

  // Verify EditorScreen wires hasVoiceEdit, allVoiceDeleted, and reset_voice (one undo step)
  const screenSrc = fs.readFileSync(
    path.join(process.cwd(), 'components/new/editor/EditorScreen.tsx'),
    'utf8'
  );
  assert.ok(screenSrc.includes('const hasVoiceEdit = spec.edit?.voiceClips !== undefined;'));
  assert.ok(
    screenSrc.includes(
      'const allVoiceDeleted = hasVoice && hasVoiceEdit && spec.edit!.voiceClips!.length === 0;'
    )
  );
  assert.ok(screenSrc.includes("{ kind: 'reset_voice' }"));
});
