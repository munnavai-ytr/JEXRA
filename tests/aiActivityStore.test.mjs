import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AI_ACTIVITY_THROTTLE_MS,
  AI_THINKING_MAX_CHARS,
  beginAiActivityRun,
  endAiActivityRun,
  getAiActivity,
  publishLlmActivity,
  resetAiActivityForTests,
  setAiActivityStage,
  subscribeAiActivity,
} from '../lib/edit/activity.ts';

test('publishLlmActivity is a no-op when no run is active and supports safe supersede', () => {
  resetAiActivityForTests();
  let notifications = 0;
  const unsub = subscribeAiActivity(() => {
    notifications += 1;
  });

  publishLlmActivity({ kind: 'reasoning', delta: 'should be ignored' });
  assert.equal(notifications, 0);
  assert.equal(getAiActivity().thinking, '');

  const run1 = beginAiActivityRun('routing');
  assert.equal(getAiActivity().runId, run1);
  assert.equal(getAiActivity().stage, 'routing');

  const run2 = beginAiActivityRun('amending');
  assert.ok(run2 > run1);
  assert.equal(getAiActivity().stage, 'amending');

  // Ending stale run1 must NOT clobber active run2
  endAiActivityRun(run1);
  assert.equal(getAiActivity().runId, run2);

  setAiActivityStage(run1, 'checking');
  assert.equal(getAiActivity().stage, 'amending');

  setAiActivityStage(run2, 'repairing');
  assert.equal(getAiActivity().stage, 'repairing');

  endAiActivityRun(run2);
  assert.equal(getAiActivity().runId, 0);
  assert.equal(getAiActivity().thinking, '');
  unsub();
});

test('store throttles reasoning/writing updates to 300ms with trailing flush and caps thinking at 6000 chars', async () => {
  resetAiActivityForTests();
  let notifications = 0;
  const unsub = subscribeAiActivity(() => {
    notifications += 1;
  });

  const runId = beginAiActivityRun('routing');
  const afterBegin = notifications;

  publishLlmActivity({ kind: 'connecting', model: 'gemini-2.5-flash', attempt: 1 });
  publishLlmActivity({ kind: 'reasoning', delta: 'a'.repeat(4000) });
  publishLlmActivity({ kind: 'reasoning', delta: 'b'.repeat(3000) });
  publishLlmActivity({
    kind: 'writing',
    chars: 120,
    text: '{"understanding":"Add tree","add":[{"id":"oak_tree"}]}',
  });

  // Burst should be throttled (at most connecting + 1 leading tick before trailing flush)
  const immediateCount = notifications - afterBegin;
  assert.ok(immediateCount <= 2, `expected <= 2 immediate notifications, got ${immediateCount}`);

  // Wait past trailing throttle window
  await new Promise((r) => setTimeout(r, AI_ACTIVITY_THROTTLE_MS + 60));

  const state = getAiActivity();
  assert.equal(state.thinking.length, AI_THINKING_MAX_CHARS);
  assert.equal(state.thinkingTruncated, true);
  assert.equal(state.thinking.endsWith('b'.repeat(3000)), true);
  assert.equal(state.charsWritten, 120);
  assert.equal(state.peekSummary, 'Add tree');
  assert.deepEqual(state.peekAdded, ['oak_tree']);

  publishLlmActivity({ kind: 'done', ok: true, hadReasoning: true });
  assert.equal(getAiActivity().callsDone, 1);
  assert.equal(getAiActivity().callsWithoutThinking, 0);

  publishLlmActivity({ kind: 'done', ok: true, hadReasoning: false });
  assert.equal(getAiActivity().callsDone, 2);
  assert.equal(getAiActivity().callsWithoutThinking, 1);

  endAiActivityRun(runId);
  unsub();
});

test('chatLog and callLog never reference reasoning text or live activity store', () => {
  const chatLogSrc = readFileSync(new URL('../lib/edit/chatLog.ts', import.meta.url), 'utf8');
  const callLogSrc = readFileSync(new URL('../lib/ai/callLog.ts', import.meta.url), 'utf8');

  for (const [name, src] of [
    ['chatLog.ts', chatLogSrc],
    ['callLog.ts', callLogSrc],
  ]) {
    assert.equal(/activity|getAiActivity|publishLlmActivity/i.test(src), false, `${name} must not import activity store`);
    assert.equal(/reasoning_content|thinkingDelta|hasReceivedReasoning/i.test(src), false, `${name} must not store reasoning`);
  }
});
