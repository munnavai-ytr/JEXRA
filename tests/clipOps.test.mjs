import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  applyClipOp,
  applyTransitionToAllClips,
  canSplitClip,
  deleteClipById,
  getClipTrimBounds,
  getEffectiveClips,
  moveClipToIndex,
  resetAllClipEdits,
  setClipTransition,
  splitClipAtTime,
  trimClipRange,
} from '../lib/editor/clipOps.ts';
import {
  buildClipBlocks,
  clipThumbSlices,
  computeReorderTargetIndex,
  thumbnailTimes,
} from '../lib/editor/timeline.ts';
import { getOutputDurationSec, resolveClips } from '../lib/engine/timeline/clips.ts';

function makeSpec(durs = [4, 4, 4]) {
  let start = 0;
  const scenes = durs.map((dur, i) => {
    const sc = {
      id: `s${i + 1}`,
      beatId: `b${i + 1}`,
      start,
      dur,
      ...(i === 1 ? { transitionIn: { type: 'fade', dur: 0.5 } } : {}),
      background: { kind: 'color', a: '#112233' },
      camera: { fovDeg: 40, pos: [0, 1, 4], target: [0, 0, 0] },
      nodes: [],
    };
    start += dur;
    return sc;
  });
  return {
    v: 1,
    meta: {
      id: 'spec_clip_ops',
      title: 'Clip Ops Test',
      aspect: '9:16',
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: start,
      seed: 1,
    },
    palette: { bg: '#0f172a', colors: ['#38bdf8', '#f59e0b'] },
    scenes,
    captions: {
      mode: 'words',
      words: [
        { t0: 0.5, t1: 1.5, text: 'One' },
        { t0: 5.0, t1: 6.0, text: 'Two' },
        { t0: 10.0, t1: 11.0, text: 'Three' },
      ],
    },
    audio: {},
  };
}

test('splitClipAtTime creates spec.edit via initClips, splits at playhead, keeps keys on both halves, sets second transition to cut', () => {
  const base = makeSpec([4, 4, 4]);
  assert.equal(base.edit, undefined);
  assert.equal(canSplitClip(base, 'clip_2', 5.5), true);
  assert.equal(canSplitClip(base, 'clip_2', 4.3), false);
  assert.equal(canSplitClip(base, 'clip_2', 7.6), false);

  const res = splitClipAtTime(base, 'clip_2', 5.5);
  assert.ok(res);
  assert.equal(res.label, 'Split clip');
  assert.ok(res.spec.edit);
  assert.equal(res.spec.edit.clips.length, 4);
  assert.equal(base.edit, undefined);

  const left = res.spec.edit.clips[1];
  const right = res.spec.edit.clips[2];
  assert.equal(left.sceneId, 's2');
  assert.deepEqual([left.in, left.out], [0, 1.5]);
  assert.deepEqual(left.transition, { type: 'fade', dur: 0.5 });

  assert.equal(right.sceneId, 's2');
  assert.deepEqual([right.in, right.out], [1.5, 4]);
  assert.deepEqual(right.transition, { type: 'cut', dur: 0 });
  assert.equal(res.selectedClipId, right.id);
  assert.equal(getOutputDurationSec(res.spec), 12);

  // Keys on a clip are preserved (cloned) on both parts after splitting
  const withKeys = {
    ...base,
    edit: {
      clips: [
        {
          id: 'c1',
          sceneId: 's1',
          in: 0,
          out: 4,
          keys: [
            { t: 0.5, zoom: 1.2, x: 0.1, y: 0 },
            { t: 3.0, zoom: 1.8, x: -0.1, y: 0.05 },
          ],
        },
        { id: 'c2', sceneId: 's2', in: 0, out: 4 },
      ],
    },
  };
  const keySplit = splitClipAtTime(withKeys, 'c1', 2.0);
  assert.ok(keySplit);
  assert.deepEqual(keySplit.spec.edit.clips[0].keys, withKeys.edit.clips[0].keys);
  assert.deepEqual(keySplit.spec.edit.clips[1].keys, withKeys.edit.clips[0].keys);
  assert.notEqual(keySplit.spec.edit.clips[0].keys, keySplit.spec.edit.clips[1].keys);
});

test('splitClipAtTime refuses when either half is under 0.5s or clip limit (40) is reached', () => {
  const base = makeSpec([4, 4]);
  assert.equal(splitClipAtTime(base, 'clip_1', 0.49), null);
  assert.equal(splitClipAtTime(base, 'clip_1', 3.51), null);
  assert.equal(splitClipAtTime(base, 'missing', 2.0), null);

  const fortyBase = makeSpec(Array.from({ length: 40 }, () => 2));
  const fortyClips = {
    ...fortyBase,
    edit: {
      clips: fortyBase.scenes.map((sc, i) => ({
        id: `c${i + 1}`,
        sceneId: sc.id,
        in: 0,
        out: 2,
      })),
    },
  };
  assert.equal(canSplitClip(fortyClips, 'c1', 1.0), false);
});

test('deleteClipById removes clip, clears transition on new first clip, and refuses when only 1 clip remains', () => {
  const base = makeSpec([4, 4, 4]);
  const delFirst = deleteClipById(base, 'clip_1');
  assert.ok(delFirst);
  assert.equal(delFirst.label, 'Delete clip');
  assert.equal(delFirst.spec.edit.clips.length, 2);
  assert.equal(delFirst.spec.edit.clips[0].sceneId, 's2');
  assert.equal(delFirst.spec.edit.clips[0].transition, undefined);
  assert.equal(getOutputDurationSec(delFirst.spec), 8);
  // Original captions and meta.durationSec stay untouched
  assert.equal(delFirst.spec.meta.durationSec, 12);
  assert.equal(delFirst.spec.captions.words.length, 3);

  const delSecond = deleteClipById(delFirst.spec, delFirst.spec.edit.clips[1].id);
  assert.ok(delSecond);
  assert.equal(delSecond.spec.edit.clips.length, 1);

  assert.equal(deleteClipById(delSecond.spec, delSecond.spec.edit.clips[0].id), null);
});

test('setClipTransition and applyTransitionToAllClips enforce first-clip guard and 40% neighbour cap', () => {
  const base = makeSpec([1, 4, 4]);
  // Cannot set transition on first clip
  assert.equal(setClipTransition(base, 'clip_1', 'fade'), null);

  // Shorter neighbour of clip_2 is 1s -> 40% cap = 0.4s
  const trRes = setClipTransition(base, 'clip_2', 'slide');
  assert.ok(trRes);
  assert.equal(trRes.label, 'Change transition');
  assert.deepEqual(trRes.spec.edit.clips[1].transition, {
    type: 'slide',
    dur: 0.4,
    dir: 'l',
  });
  assert.equal(trRes.playFromSec, 0.5);

  const cutRes = setClipTransition(trRes.spec, 'clip_2', 'cut');
  assert.ok(cutRes);
  assert.deepEqual(cutRes.spec.edit.clips[1].transition, { type: 'cut', dur: 0 });

  const allRes = applyTransitionToAllClips(base, 'wipe');
  assert.ok(allRes);
  assert.equal(allRes.label, 'Apply transition to all');
  assert.equal(allRes.spec.edit.clips[0].transition, undefined);
  assert.deepEqual(allRes.spec.edit.clips[1].transition, {
    type: 'wipe',
    dur: 0.4,
    dir: 'l',
  });
  assert.deepEqual(allRes.spec.edit.clips[2].transition, {
    type: 'wipe',
    dur: 0.5,
    dir: 'l',
  });
  assert.ok(resolveClips(allRes.spec));
});

test('resetAllClipEdits removes spec.edit cleanly and returns null when no edit exists', () => {
  const base = makeSpec([4, 4]);
  assert.equal(resetAllClipEdits(base), null);

  const edited = applyClipOp(base, { kind: 'delete', clipId: 'clip_1' });
  assert.ok(edited && edited.spec.edit);
  const reset = resetAllClipEdits(edited.spec);
  assert.ok(reset);
  assert.equal(reset.label, 'Reset edits');
  assert.equal('edit' in reset.spec, false);
  assert.equal(reset.selectedClipId, null);
  assert.equal(getOutputDurationSec(reset.spec), 8);
});

test('buildClipBlocks keeps output order and ORIGINAL scene numbers, and clipThumbSlices projects base slots', () => {
  const base = makeSpec([3, 3, 3]);
  const edited = {
    ...base,
    edit: {
      clips: [
        { id: 'cA', sceneId: 's3', in: 1, out: 3 },
        { id: 'cB', sceneId: 's1', in: 0, out: 2 },
      ],
    },
  };
  const blocks = buildClipBlocks(edited);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].id, 'cA');
  assert.equal(blocks[0].sceneIndex, 2);
  assert.equal(blocks[0].number, 3);
  assert.deepEqual([blocks[0].start, blocks[0].end], [0, 2]);
  assert.equal(blocks[1].id, 'cB');
  assert.equal(blocks[1].sceneIndex, 0);
  assert.equal(blocks[1].number, 1);
  assert.deepEqual([blocks[1].start, blocks[1].end], [2, 4]);

  // Base slots for s3 (baseStart = 6, dur = 3) sliced into clip [1..3]
  const slots = thumbnailTimes(base.scenes, 1.5, 24).filter((s) => s.sceneIndex === 2);
  const slices = clipThumbSlices(slots, 6, 1, 3);
  assert.ok(slices.length > 0);
  assert.ok(Math.abs(slices[0].leftPct - 0) < 1e-4);
  const totalPct = slices.reduce((sum, s) => sum + s.widthPct, 0);
  assert.ok(Math.abs(totalPct - 100) < 1e-4);

  // Unedited spec uses getEffectiveClips identically without mutating spec
  const eff = getEffectiveClips(base);
  assert.equal(eff.length, 3);
  assert.equal(base.edit, undefined);
});

test('manual editor UI uses Lucide icons only, no custom SVGs, and handleApplyClipOps bypasses buildChangePlan', () => {
  const toolbarSrc = fs.readFileSync('components/new/editor/ClipToolBar.tsx', 'utf8');
  const captionPanelSrc = fs.readFileSync('components/new/editor/CaptionToolPanel.tsx', 'utf8');
  const timelineSrc = fs.readFileSync('components/new/editor/EditorTimeline.tsx', 'utf8');
  const sheetSrc = fs.readFileSync('components/new/editor/TransitionSheet.tsx', 'utf8');
  const viewSrc = fs.readFileSync('components/new/NewProjectView.tsx', 'utf8');

  assert.equal(/<svg/i.test(toolbarSrc), false);
  assert.equal(/<svg/i.test(sheetSrc), false);
  assert.equal(toolbarSrc.includes('Ask AI'), false);
  assert.equal(captionPanelSrc.includes('Add text at playhead'), false);
  assert.equal(timelineSrc.includes('data-tl-playhead="true"'), true);
  assert.equal(/data-tl-playhead="true"[\s\S]{0,120}pointer-events-none/.test(timelineSrc), true);

  const start = viewSrc.indexOf('const handleApplyClipOps = useCallback(');
  assert.ok(start >= 0, 'handleApplyClipOps must exist in NewProjectView.tsx');
  const body = viewSrc.slice(start, start + 2200);
  assert.equal(body.includes('buildChangePlan'), false);
  assert.equal(body.includes('aiAccess'), false);
  assert.equal(body.includes('pushEditSnapshot'), true);
  assert.equal(body.includes('persistVoiceProject'), true);
});

test('getClipTrimBounds and trimClipRange clamp to scene duration, 0.5s minimum, and non-overlapping same-scene clips', () => {
  const base = makeSpec([4, 4, 4]);
  // First trim creates spec.edit via initClips
  const trimmedRight = trimClipRange(base, 'clip_2', 0, 2.8);
  assert.ok(trimmedRight);
  assert.equal(trimmedRight.label, 'Trim clip');
  assert.equal(base.edit, undefined);
  assert.equal(trimmedRight.spec.edit.clips[1].in, 0);
  assert.equal(trimmedRight.spec.edit.clips[1].out, 2.8);
  assert.equal(getOutputDurationSec(trimmedRight.spec), 10.8);
  assert.equal(trimmedRight.spec.meta.durationSec, 12);
  assert.equal(trimmedRight.spec.captions.words.length, 3);

  // Unchanged trim returns null
  assert.equal(trimClipRange(trimmedRight.spec, 'clip_2', 0, 2.8), null);

  // Left trim clamps to min 0.5s length and >= 0
  const minClamped = trimClipRange(trimmedRight.spec, 'clip_2', 3.5, 2.8);
  assert.ok(minClamped);
  assert.equal(minClamped.spec.edit.clips[1].in, 2.3);
  assert.equal(minClamped.spec.edit.clips[1].out, 2.8);

  // Cannot trim outside [0, scene.dur] (clamping leaves [0, 4] unchanged -> null)
  assert.equal(trimClipRange(base, 'clip_1', -2, 10), null);
  assert.equal(trimClipRange(base, 'clip_1', -2, 4), null);
  assert.equal(trimClipRange(base, 'clip_1', 0, 10), null);

  // Split s2 into [0, 1.5] and [1.5, 4] then trim both to verify non-overlap
  const split = splitClipAtTime(base, 'clip_2', 5.5);
  assert.ok(split);
  const leftId = split.spec.edit.clips[1].id;
  const rightId = split.spec.edit.clips[2].id;
  // Shrink left to [0, 1.0] and right to [2.5, 4.0] so gap is [1.0, 2.5]
  const shrinkLeft = trimClipRange(split.spec, leftId, 0, 1.0);
  assert.ok(shrinkLeft);
  const shrinkRight = trimClipRange(shrinkLeft.spec, rightId, 2.5, 4.0);
  assert.ok(shrinkRight);

  const leftBounds = getClipTrimBounds(shrinkRight.spec, leftId);
  assert.ok(leftBounds);
  assert.deepEqual([leftBounds.minIn, leftBounds.maxOut], [0, 2.5]);

  const rightBounds = getClipTrimBounds(shrinkRight.spec, rightId);
  assert.ok(rightBounds);
  assert.deepEqual([rightBounds.minIn, rightBounds.maxOut], [1.0, 4]);

  // Trying to extend left past right.in (2.5) clamps at 2.5
  const expandLeft = trimClipRange(shrinkRight.spec, leftId, 0, 3.8);
  assert.ok(expandLeft);
  assert.equal(expandLeft.spec.edit.clips[1].out, 2.5);

  // Trying to extend right before left.out (2.5) is unchanged -> null
  assert.equal(trimClipRange(expandLeft.spec, rightId, 0.2, 4.0), null);

  // Works via applyClipOp
  const viaOp = applyClipOp(base, { kind: 'trim', clipId: 'clip_1', in: 1.0, out: 3.5 });
  assert.ok(viaOp);
  assert.equal(viaOp.label, 'Trim clip');
  assert.deepEqual([viaOp.spec.edit.clips[0].in, viaOp.spec.edit.clips[0].out], [1.0, 3.5]);
});

test('moveClipToIndex reorders clips, strips transition on index 0, leaves captions/voice/scenes untouched', () => {
  const base = makeSpec([4, 4, 4]);
  // Move clip_2 (has fade transition) to index 0
  const movedFirst = moveClipToIndex(base, 'clip_2', 0);
  assert.ok(movedFirst);
  assert.equal(movedFirst.label, 'Reorder clips');
  assert.equal(base.edit, undefined);
  assert.deepEqual(
    movedFirst.spec.edit.clips.map((c) => c.sceneId),
    ['s2', 's1', 's3']
  );
  assert.equal(movedFirst.spec.edit.clips[0].transition, undefined);
  assert.equal(movedFirst.selectedClipId, 'clip_2');
  assert.deepEqual(movedFirst.spec.scenes, base.scenes);
  assert.deepEqual(movedFirst.spec.captions, base.captions);

  // Move forward clamped to end
  const movedEnd = moveClipToIndex(movedFirst.spec, 'clip_2', 99);
  assert.ok(movedEnd);
  assert.deepEqual(
    movedEnd.spec.edit.clips.map((c) => c.sceneId),
    ['s1', 's3', 's2']
  );

  // Unchanged move returns null
  assert.equal(moveClipToIndex(movedEnd.spec, 'clip_2', 2), null);

  // Single-clip spec cannot move
  const single = makeSpec([4]);
  assert.equal(moveClipToIndex(single, 'clip_1', 0), null);

  // Works via applyClipOp
  const viaOp = applyClipOp(base, { kind: 'move', clipId: 'clip_3', toIndex: 1 });
  assert.ok(viaOp);
  assert.deepEqual(
    viaOp.spec.edit.clips.map((c) => c.sceneId),
    ['s1', 's3', 's2']
  );
});

test('computeReorderTargetIndex maps dragged square center X to clamped target index', () => {
  assert.equal(computeReorderTargetIndex(-10, 4, 56, 6), 0);
  assert.equal(computeReorderTargetIndex(28, 4, 56, 6), 0);
  assert.equal(computeReorderTargetIndex(90, 4, 56, 6), 1);
  assert.equal(computeReorderTargetIndex(152, 4, 56, 6), 2);
  assert.equal(computeReorderTargetIndex(999, 4, 56, 6), 3);
  assert.equal(computeReorderTargetIndex(100, 1, 56, 6), 0);
});

test('getClipTrimBounds and trimClipRange clamp to scene duration, 0.5s minimum, and non-overlapping same-scene clips', () => {
  const base = makeSpec([4, 4, 4]);
  // First trim creates spec.edit via initClips
  const trimmedRight = trimClipRange(base, 'clip_2', 0, 2.8);
  assert.ok(trimmedRight);
  assert.equal(trimmedRight.label, 'Trim clip');
  assert.equal(base.edit, undefined);
  assert.equal(trimmedRight.spec.edit.clips[1].in, 0);
  assert.equal(trimmedRight.spec.edit.clips[1].out, 2.8);
  assert.equal(getOutputDurationSec(trimmedRight.spec), 10.8);
  assert.equal(trimmedRight.spec.meta.durationSec, 12);
  assert.equal(trimmedRight.spec.captions.words.length, 3);

  // Unchanged trim returns null
  assert.equal(trimClipRange(trimmedRight.spec, 'clip_2', 0, 2.8), null);

  // Left trim clamps to min 0.5s length and >= 0
  const minClamped = trimClipRange(trimmedRight.spec, 'clip_2', 3.5, 2.8);
  assert.ok(minClamped);
  assert.equal(minClamped.spec.edit.clips[1].in, 2.3);
  assert.equal(minClamped.spec.edit.clips[1].out, 2.8);

  // Cannot trim outside [0, scene.dur] (clamping leaves [0, 4] unchanged -> null)
  assert.equal(trimClipRange(base, 'clip_1', -2, 10), null);
  assert.equal(trimClipRange(base, 'clip_1', -2, 4), null);
  assert.equal(trimClipRange(base, 'clip_1', 0, 10), null);

  // Split s2 into [0, 1.5] and [1.5, 4] then trim both to verify non-overlap
  const split = splitClipAtTime(base, 'clip_2', 5.5);
  assert.ok(split);
  const leftId = split.spec.edit.clips[1].id;
  const rightId = split.spec.edit.clips[2].id;
  // Shrink left to [0, 1.0] and right to [2.5, 4.0] so gap is [1.0, 2.5]
  const shrinkLeft = trimClipRange(split.spec, leftId, 0, 1.0);
  assert.ok(shrinkLeft);
  const shrinkRight = trimClipRange(shrinkLeft.spec, rightId, 2.5, 4.0);
  assert.ok(shrinkRight);

  const leftBounds = getClipTrimBounds(shrinkRight.spec, leftId);
  assert.ok(leftBounds);
  assert.deepEqual([leftBounds.minIn, leftBounds.maxOut], [0, 2.5]);

  const rightBounds = getClipTrimBounds(shrinkRight.spec, rightId);
  assert.ok(rightBounds);
  assert.deepEqual([rightBounds.minIn, rightBounds.maxOut], [1.0, 4]);

  // Trying to extend left past right.in (2.5) clamps at 2.5
  const expandLeft = trimClipRange(shrinkRight.spec, leftId, 0, 3.8);
  assert.ok(expandLeft);
  assert.equal(expandLeft.spec.edit.clips[1].out, 2.5);

  // Trying to extend right before left.out (2.5) is unchanged -> null
  assert.equal(trimClipRange(expandLeft.spec, rightId, 0.2, 4.0), null);

  // Works via applyClipOp
  const viaOp = applyClipOp(base, { kind: 'trim', clipId: 'clip_1', in: 1.0, out: 3.5 });
  assert.ok(viaOp);
  assert.equal(viaOp.label, 'Trim clip');
  assert.deepEqual([viaOp.spec.edit.clips[0].in, viaOp.spec.edit.clips[0].out], [1.0, 3.5]);
});

test('moveClipToIndex reorders clips, strips transition on index 0, leaves captions/voice/scenes untouched', () => {
  const base = makeSpec([4, 4, 4]);
  // Move clip_2 (has fade transition) to index 0
  const movedFirst = moveClipToIndex(base, 'clip_2', 0);
  assert.ok(movedFirst);
  assert.equal(movedFirst.label, 'Reorder clips');
  assert.equal(base.edit, undefined);
  assert.deepEqual(
    movedFirst.spec.edit.clips.map((c) => c.sceneId),
    ['s2', 's1', 's3']
  );
  assert.equal(movedFirst.spec.edit.clips[0].transition, undefined);
  assert.equal(movedFirst.selectedClipId, 'clip_2');
  assert.deepEqual(movedFirst.spec.scenes, base.scenes);
  assert.deepEqual(movedFirst.spec.captions, base.captions);

  // Move forward clamped to end
  const movedEnd = moveClipToIndex(movedFirst.spec, 'clip_2', 99);
  assert.ok(movedEnd);
  assert.deepEqual(
    movedEnd.spec.edit.clips.map((c) => c.sceneId),
    ['s1', 's3', 's2']
  );

  // Unchanged move returns null
  assert.equal(moveClipToIndex(movedEnd.spec, 'clip_2', 2), null);

  // Single-clip spec cannot move
  const single = makeSpec([4]);
  assert.equal(moveClipToIndex(single, 'clip_1', 0), null);

  // Works via applyClipOp
  const viaOp = applyClipOp(base, { kind: 'move', clipId: 'clip_3', toIndex: 1 });
  assert.ok(viaOp);
  assert.deepEqual(
    viaOp.spec.edit.clips.map((c) => c.sceneId),
    ['s1', 's3', 's2']
  );
});

test('computeReorderTargetIndex maps dragged square center X to clamped target index', () => {
  assert.equal(computeReorderTargetIndex(-10, 4, 56, 6), 0);
  assert.equal(computeReorderTargetIndex(28, 4, 56, 6), 0);
  assert.equal(computeReorderTargetIndex(90, 4, 56, 6), 1);
  assert.equal(computeReorderTargetIndex(152, 4, 56, 6), 2);
  assert.equal(computeReorderTargetIndex(999, 4, 56, 6), 3);
  assert.equal(computeReorderTargetIndex(100, 1, 56, 6), 0);
});
