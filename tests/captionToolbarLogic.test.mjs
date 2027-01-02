import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCaptionTime,
  getLineTimingBounds,
  nextTimingValue,
  pickCurrentLineIndex,
  planAddAtPlayhead,
  shouldCoalesceUndo,
} from '../lib/edit/captionTools.ts';

const lines = [
  { index: 0, startWordIndex: 0, endWordIndex: 2, t0: 1.0, t1: 2.5, text: 'One two', wordCount: 2 },
  { index: 1, startWordIndex: 2, endWordIndex: 4, t0: 4.0, t1: 5.5, text: 'Three four', wordCount: 2 },
  { index: 2, startWordIndex: 4, endWordIndex: 5, t0: 5.7, t1: 7.0, text: 'Five', wordCount: 1 },
];

test('pickCurrentLineIndex returns active line, nearest line, or null when empty', () => {
  assert.equal(pickCurrentLineIndex([], 1), null);
  assert.equal(pickCurrentLineIndex(lines, 1.5), 0);
  assert.equal(pickCurrentLineIndex(lines, 0.2), 0);
  assert.equal(pickCurrentLineIndex(lines, 3.0), 0);
  assert.equal(pickCurrentLineIndex(lines, 3.6), 1);
  assert.equal(pickCurrentLineIndex(lines, 8.0), 2);
});

test('planAddAtPlayhead uses 2s default, trims to gap, moves past current line, or returns null', () => {
  assert.deepEqual(planAddAtPlayhead([], 1.0, 10), { t0: 1.0, t1: 3.0 });
  assert.deepEqual(planAddAtPlayhead(lines, 2.5, 10), { t0: 2.5, t1: 4.0 });
  assert.deepEqual(planAddAtPlayhead(lines, 1.4, 10), { t0: 2.5, t1: 4.0 });
  assert.deepEqual(planAddAtPlayhead(lines, 8.5, 10), { t0: 8.5, t1: 10.0 });
  // Only 0.2s gap between line 1 (5.5) and line 2 (5.7)
  assert.equal(planAddAtPlayhead(lines, 5.5, 10), null);
  assert.equal(planAddAtPlayhead(lines, 4.5, 10), null);
  // Less than 0.3s left at end
  assert.equal(planAddAtPlayhead(lines, 9.8, 10), null);
  // Video too short
  assert.equal(planAddAtPlayhead([], 0, 0.2), null);
});

test('nextTimingValue snaps cleanly to 0.1s and respects bounds', () => {
  assert.equal(nextTimingValue(1.1, 0.1, 0, 5), 1.2);
  assert.equal(nextTimingValue(1.1, -0.1, 0, 5), 1.0);
  assert.equal(nextTimingValue(0.05, -0.1, 0, 5), 0);
  assert.equal(nextTimingValue(4.9, 0.5, 0, 5), 5);
  assert.equal(nextTimingValue(2.1, -0.5, 1.85, 4), 1.85);
});

test('getLineTimingBounds respects neighbors and 0.3s minimum', () => {
  const b = getLineTimingBounds(lines, 1, 10);
  assert.deepEqual(b, { minStart: 2.5, maxStart: 5.2, minEnd: 4.3, maxEnd: 5.7 });
  assert.equal(getLineTimingBounds(lines, 9, 10), null);
});

test('shouldCoalesceUndo matches key within 8s window only', () => {
  assert.equal(shouldCoalesceUndo('cap_style', 1000, 'cap_style', 9000), true);
  assert.equal(shouldCoalesceUndo('cap_style', 1000, 'cap_style', 9001), false);
  assert.equal(shouldCoalesceUndo('cap_size', 1000, 'cap_style', 2000), false);
  assert.equal(shouldCoalesceUndo(null, null, 'cap_style', 2000), false);
  assert.equal(shouldCoalesceUndo('cap_style', 5000, 'cap_style', 4000), false);
});

test('formatCaptionTime formats m:ss.s', () => {
  assert.equal(formatCaptionTime(0), '0:00.0');
  assert.equal(formatCaptionTime(4.24), '0:04.2');
  assert.equal(formatCaptionTime(62.0), '1:02.0');
});
