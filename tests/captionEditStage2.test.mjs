import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyCaptionOps,
  canSplitCaptionLine,
  getCaptionMoveBounds,
  getCaptionTrimBounds,
  groupCaptionLines,
  MIN_CAPTION_TRIM_SEC,
  moveCaptionLine,
  removeCaptionLine,
  replaceLineText,
  retimeCaptionLine,
  splitCaptionLine,
} from '../lib/edit/captionOps.ts';
import { CaptionWordSchema } from '../lib/engine/spec/types.ts';
import { validateSpec } from '../lib/engine/validate/validate.ts';

function minimalSpec(words) {
  return {
    version: 1,
    meta: { title: 'Test', width: 1080, height: 1920, fps: 30, durationSec: 10, seed: 1 },
    palette: {
      bg: '#111111',
      surface: '#222222',
      primary: '#e3a63f',
      secondary: '#34d1bf',
      accent: '#ffffff',
      text: '#ffffff',
    },
    scenes: [
      {
        id: 's1',
        start: 0,
        dur: 10,
        camera: { pos: [0, 2, 6], target: [0, 0, 0], fov: 45 },
        nodes: [],
      },
    ],
    captions: { mode: 'words', words },
    audio: {},
  };
}

test('groupCaptionLines splits at brk: true while preserving legacy grouping without brk', () => {
  const legacyWords = [
    { t0: 0, t1: 0.3, text: 'one' },
    { t0: 0.32, t1: 0.6, text: 'two' },
    { t0: 0.62, t1: 0.9, text: 'three' },
    { t0: 0.92, t1: 1.2, text: 'four' },
  ];
  assert.deepEqual(
    groupCaptionLines(legacyWords).map((l) => l.text),
    ['one two three four']
  );

  const brkWords = [
    { t0: 0, t1: 0.3, text: 'one' },
    { t0: 0.32, t1: 0.6, text: 'two' },
    { t0: 0.62, t1: 0.9, text: 'three', brk: true },
    { t0: 0.92, t1: 1.2, text: 'four' },
  ];
  assert.deepEqual(
    groupCaptionLines(brkWords).map((l) => l.text),
    ['one two', 'three four']
  );
});

test('CaptionWordSchema and validateSpec preserve brk: true and omit brk on legacy words', () => {
  assert.equal(CaptionWordSchema.safeParse({ t0: 0, t1: 0.4, text: 'Hi' }).success, true);
  assert.equal(
    CaptionWordSchema.safeParse({ t0: 0, t1: 0.4, text: 'Hi', brk: true }).success,
    true
  );
  assert.equal(
    CaptionWordSchema.safeParse({ t0: 0, t1: 0.4, text: 'Hi', brk: 'yes' }).success,
    false
  );

  const res = validateSpec(
    minimalSpec([
      { t0: 0.0, t1: 0.4, text: 'Alpha' },
      { t0: 0.4, t1: 0.8, text: 'Beta', brk: true },
    ])
  );
  assert.equal(res.ok, true);
  assert.equal('brk' in res.spec.captions.words[0], false);
  assert.equal(res.spec.captions.words[1].brk, true);
});

test('splitCaptionLine splits by whole words, sets brk, and blocks invalid splits', () => {
  const words = [
    { t0: 1.0, t1: 1.4, text: 'Hello' },
    { t0: 1.4, t1: 1.8, text: 'beautiful' },
    { t0: 1.8, t1: 2.2, text: 'world' },
    { t0: 2.2, t1: 2.6, text: 'today' },
  ];

  // Outside playhead blocked
  const outLeft = canSplitCaptionLine(words, 0, 1.0);
  assert.equal(outLeft.ok, false);
  assert.equal(outLeft.reason, 'outside_playhead');

  const outRight = canSplitCaptionLine(words, 0, 2.6);
  assert.equal(outRight.ok, false);
  assert.equal(outRight.reason, 'outside_playhead');

  // Inside line near boundary between 'beautiful' (1.8) and 'world' (1.8)
  const check = canSplitCaptionLine(words, 0, 1.78);
  assert.equal(check.ok, true);
  assert.equal(check.splitWordOffset, 2);

  const split = splitCaptionLine(words, 0, 1.78);
  assert.equal(split.ok, true);
  const lines = groupCaptionLines(split.words);
  assert.deepEqual(
    lines.map((l) => l.text),
    ['Hello beautiful', 'world today']
  );
  assert.equal(split.words[0].brk, true);
  assert.equal(split.words[2].brk, true);

  // Single-word line blocked
  const single = [{ t0: 0, t1: 0.8, text: 'Solo' }];
  const singleCheck = canSplitCaptionLine(single, 0, 0.4);
  assert.equal(singleCheck.ok, false);
  assert.equal(singleCheck.reason, 'single_word');
});

test('trimming captions enforces 0.2s minimum, neighbor bounds, and keeps adjacent lines separate', () => {
  const words = [
    { t0: 0.5, t1: 1.0, text: 'First' },
    { t0: 1.0, t1: 1.2, text: 'part', brk: true },
    { t0: 1.2, t1: 1.8, text: 'Second' },
    { t0: 1.8, t1: 2.3, text: 'part' },
  ];

  // Force group split on word 0 vs word 1 by placing brk on word 1
  const lines = groupCaptionLines(words);
  assert.equal(lines.length, 2);

  const bounds = getCaptionTrimBounds(lines, 1, 10, MIN_CAPTION_TRIM_SEC);
  assert.deepEqual(bounds, {
    minStart: 1.0,
    maxStart: 2.1,
    minEnd: 1.2,
    maxEnd: 10,
  });

  // Shrink line 0 below 0.2s -> clamps to 0.2s
  const trimmed = retimeCaptionLine(words, 0, 0.85, 0.9, 10, {
    minDurSec: MIN_CAPTION_TRIM_SEC,
  });
  assert.equal(trimmed.ok, true);
  const afterLines = groupCaptionLines(trimmed.words);
  assert.equal(afterLines.length, 2);
  assert.ok(afterLines[0].t1 - afterLines[0].t0 >= MIN_CAPTION_TRIM_SEC - 1e-6);
  assert.equal(trimmed.words[0].brk, true);
  assert.equal(trimmed.words[1].brk, true);

  // Trim line 1 left past line 0 end -> clamped to line 0 end
  const clamped = retimeCaptionLine(words, 1, 0.2, 2.3, 10, {
    minDurSec: MIN_CAPTION_TRIM_SEC,
  });
  assert.equal(clamped.ok, true);
  const clampedLines = groupCaptionLines(clamped.words);
  assert.equal(clampedLines.length, 2);
  assert.ok(clampedLines[1].t0 >= clampedLines[0].t1 - 1e-6);
});

test('moveCaptionLine shifts words without overlapping neighbors and keeps brk separation', () => {
  const words = [
    { t0: 0.0, t1: 0.5, text: 'One' },
    { t0: 1.0, t1: 1.3, text: 'Two' },
    { t0: 1.3, t1: 1.8, text: 'words' },
    { t0: 2.5, t1: 3.0, text: 'Three' },
  ];
  const lines = groupCaptionLines(words);
  const bounds = getCaptionMoveBounds(lines, 1, 10);
  assert.deepEqual(bounds, {
    minT0: 0.5,
    maxT0: 1.7,
    curT0: 1.0,
    curT1: 1.8,
    dur: 0.8,
  });

  // Move left flush against line 0 (should NOT merge even with 0s gap)
  const movedLeft = moveCaptionLine(words, 1, 0.1, 10);
  assert.equal(movedLeft.ok, true);
  const leftLines = groupCaptionLines(movedLeft.words);
  assert.equal(leftLines.length, 3);
  assert.equal(leftLines[1].t0, 0.5);
  assert.equal(leftLines[1].t1, 1.3);
  assert.equal(movedLeft.words[leftLines[1].startWordIndex].brk, true);
  assert.equal(movedLeft.words[leftLines[2].startWordIndex].brk, true);

  // Move right past line 2 -> clamped flush before line 2
  const movedRight = moveCaptionLine(words, 1, 5.0, 10);
  assert.equal(movedRight.ok, true);
  const rightLines = groupCaptionLines(movedRight.words);
  assert.equal(rightLines.length, 3);
  assert.equal(rightLines[1].t0, 1.7);
  assert.equal(rightLines[1].t1, 2.5);
});

test('replaceLineText and removeCaptionLine preserve brk separation', () => {
  const words = [
    { t0: 0, t1: 0.5, text: 'First.' },
    { t0: 0.55, t1: 1.0, text: 'Second', brk: true },
    { t0: 1.0, t1: 1.5, text: 'line' },
  ];

  // Removing sentence-ending punctuation with <0.45s gap sets brk on next line
  const replaced = replaceLineText(words, 0, 'First no dot');
  assert.equal(replaced.ok, true);
  assert.equal(groupCaptionLines(replaced.words).length, 2);

  const removed = removeCaptionLine(replaced.words, 0);
  assert.equal(removed.ok, true);
  assert.deepEqual(
    groupCaptionLines(removed.words).map((l) => l.text),
    ['Second line']
  );
  assert.equal(removed.words[0].brk, true);
});

test('applyCaptionOps supports split, move, and retime with minDurSec', () => {
  const base = {
    mode: 'words',
    words: [
      { t0: 1.0, t1: 1.5, text: 'One' },
      { t0: 1.5, t1: 2.0, text: 'two' },
      { t0: 3.0, t1: 3.6, text: 'three' },
    ],
  };

  const splitRes = applyCaptionOps(
    base,
    [{ op: 'split', lineIndex: 0, playheadTimeSec: 1.5 }],
    { durationSec: 10 }
  );
  assert.equal(splitRes.ok, true);
  assert.equal(groupCaptionLines(splitRes.captions.words).length, 3);

  const moveRes = applyCaptionOps(
    splitRes.captions,
    [{ op: 'move', lineIndex: 1, t0: 2.0 }],
    { durationSec: 10 }
  );
  assert.equal(moveRes.ok, true);
  const movedLines = groupCaptionLines(moveRes.captions.words);
  assert.equal(movedLines[1].t0, 2.0);
  assert.equal(movedLines[1].t1, 2.5);

  const trimRes = applyCaptionOps(
    moveRes.captions,
    [{ op: 'retime', lineIndex: 1, t0: 2.0, t1: 2.1, minDurSec: MIN_CAPTION_TRIM_SEC }],
    { durationSec: 10 }
  );
  assert.equal(trimRes.ok, true);
  const trimmedLines = groupCaptionLines(trimRes.captions.words);
  assert.ok(trimmedLines[1].t1 - trimmedLines[1].t0 >= MIN_CAPTION_TRIM_SEC - 1e-6);
});

test('manual caption edits bypass buildChangePlan and aiAccess in NewProjectView', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'components/new/NewProjectView.tsx'),
    'utf8'
  );
  assert.ok(
    src.includes('onApplyCaptionOps={handleApplyManualCaptionOps}'),
    'PreviewStep must receive handleApplyManualCaptionOps'
  );
  const start = src.indexOf('const handleApplyManualCaptionOps = useCallback(');
  assert.ok(start >= 0, 'handleApplyManualCaptionOps must exist');
  const end = src.indexOf('const handleApplyClipOps = useCallback(', start);
  const body = src.slice(start, end);
  assert.equal(body.includes('buildChangePlan'), false);
  assert.equal(body.includes('aiAccess'), false);
});
