import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCaptionOps,
  groupCaptionLines,
  retimeCaptionLine,
} from '../lib/edit/captionOps.ts';
import { EditCaptionOpSchema } from '../lib/edit/types.ts';

const sampleWords = [
  { t0: 0.5, t1: 0.9, text: 'Hello' },
  { t0: 0.9, t1: 1.5, text: 'world.' },
  { t0: 2.5, t1: 3.0, text: 'Second' },
  { t0: 3.0, t1: 3.8, text: 'line.' },
  { t0: 5.0, t1: 5.4, text: 'Third' },
  { t0: 5.4, t1: 6.0, text: 'line.' },
];

test('EditCaptionOpSchema accepts retime op', () => {
  const parsed = EditCaptionOpSchema.safeParse({
    op: 'retime',
    lineIndex: 1,
    t0: 2.0,
    t1: 4.2,
  });
  assert.equal(parsed.success, true);
});

test('retimeCaptionLine spreads words proportionally and preserves order', () => {
  const res = retimeCaptionLine(sampleWords, 1, 2.0, 4.6, 8);
  assert.equal(res.ok, true);
  const lines = groupCaptionLines(res.words);
  assert.equal(lines.length, 3);
  assert.equal(lines[1].t0, 2.0);
  assert.equal(lines[1].t1, 4.6);

  const secondWords = res.words.slice(lines[1].startWordIndex, lines[1].endWordIndex);
  assert.equal(secondWords.length, 2);
  assert.ok(secondWords[0].t1 <= secondWords[1].t0 + 1e-6);
  // Second word was longer (0.8 vs 0.5), so it stays longer after retime
  const d0 = secondWords[0].t1 - secondWords[0].t0;
  const d1 = secondWords[1].t1 - secondWords[1].t0;
  assert.ok(d1 > d0);
});

test('retimeCaptionLine clamps against neighbor lines, 0, total, and min 0.3s', () => {
  const res = retimeCaptionLine(sampleWords, 1, 0.2, 7.5, 8);
  assert.equal(res.ok, true);
  const lines = groupCaptionLines(res.words);
  assert.ok(lines[1].t0 >= lines[0].t1 - 1e-6);
  assert.ok(lines[1].t1 <= lines[2].t0 + 1e-6);

  const minRes = retimeCaptionLine(sampleWords, 0, 0, 0.05, 8);
  assert.equal(minRes.ok, true);
  const minLines = groupCaptionLines(minRes.words);
  assert.ok(minLines[0].t1 - minLines[0].t0 >= 0.3 - 1e-6);

  const endClamp = retimeCaptionLine(sampleWords, 2, 7.9, 12, 8);
  assert.equal(endClamp.ok, true);
  const endLines = groupCaptionLines(endClamp.words);
  assert.ok(endLines[2].t1 <= 8);
  assert.ok(endLines[2].t1 - endLines[2].t0 >= 0.3 - 1e-6);
});

test('retimeCaptionLine rejects invalid line index and non-finite inputs', () => {
  assert.equal(retimeCaptionLine(sampleWords, -1, 1, 2, 8).ok, false);
  assert.equal(retimeCaptionLine(sampleWords, 9, 1, 2, 8).ok, false);
  assert.equal(retimeCaptionLine(sampleWords, 0, Number.NaN, 2, 8).ok, false);
  assert.equal(retimeCaptionLine(sampleWords, 0, 0, Number.POSITIVE_INFINITY, 8).ok, false);
  assert.equal(retimeCaptionLine(sampleWords, 0, 0, 1, 0).ok, false);
});

test('applyCaptionOps supports retime and marks redundant timing', () => {
  const base = { mode: 'words', words: sampleWords };
  const changed = applyCaptionOps(base, [{ op: 'retime', lineIndex: 1, t0: 2.1, t1: 4.1 }], {
    durationSec: 8,
  });
  assert.equal(changed.ok, true);
  assert.equal(changed.redundantCount, 0);
  const lines = groupCaptionLines(changed.captions.words);
  assert.equal(lines[1].t0, 2.1);
  assert.equal(lines[1].t1, 4.1);

  const same = applyCaptionOps(base, [{ op: 'retime', lineIndex: 1, t0: 2.5, t1: 3.8 }], {
    durationSec: 8,
  });
  assert.equal(same.ok, true);
  assert.equal(same.redundantCount, 1);
});
