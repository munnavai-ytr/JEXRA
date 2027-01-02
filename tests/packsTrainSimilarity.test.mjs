import test from 'node:test';
import assert from 'node:assert/strict';
import { findVerbatimCopy, longestSharedWordRun } from '../lib/packs/train/similarity.ts';

test('longestSharedWordRun ignores casing and punctuation', () => {
  const a = 'Open with a sharp, surprising visual question right away.';
  const b = 'Always open with a sharp surprising visual question!';
  assert.equal(longestSharedWordRun(a, b), 7);
});

test('findVerbatimCopy flags 8+ consecutive shared words without echoing copied text', () => {
  const reference = 'Every single scene drops into darkness before revealing the glowing golden sphere slowly.';
  const copiedDraft = [
    { field: 'summary', text: 'Clean dark explainer style.' },
    { field: 'plan.guide', text: 'Begin normally. Every single scene drops into darkness before revealing the glowing object.' },
  ];

  const hit = findVerbatimCopy(copiedDraft, [reference], 8);
  assert.ok(hit !== null);
  assert.equal(hit.field, 'plan.guide');
  assert.ok(hit.runLength >= 8);
  assert.equal('text' in hit, false);
});

test('findVerbatimCopy allows short shared phrases under the threshold', () => {
  const reference = 'Start with a bold opening question that stops scrolling instantly.';
  const originalDraft = [
    { field: 'plan.guide', text: 'Open with a bold opening question, then show three crisp visual metaphors.' },
  ];
  assert.equal(findVerbatimCopy(originalDraft, [reference], 8), null);
});
