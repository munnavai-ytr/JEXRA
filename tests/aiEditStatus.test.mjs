import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pickLiveStatus,
  pickStatusText,
} from '../components/new/editor/aiEditStatusLogic.ts';
import { reduceAiActivity } from '../lib/edit/activity.ts';

function baseActivity(overrides = {}) {
  return {
    runId: 1,
    phase: 'connecting',
    stage: 'routing',
    purpose: 'revise',
    model: 'openrouter/gemini-2.5-flash',
    attempt: 1,
    thinking: '',
    thinkingTruncated: false,
    charsWritten: 0,
    peekSummary: '',
    peekAdded: [],
    peekRemoved: [],
    retryReason: null,
    retryWaitMs: 0,
    retryAtMs: 0,
    callsDone: 0,
    callsWithoutThinking: 0,
    hasReceivedReasoning: false,
    ...overrides,
  };
}

test('pickStatusText uses truthful step/connecting text with no fake 20s suffix', () => {
  const steps = [
    { label: 'Updating scene 1 look...' },
    { label: 'Rebuilding 3 scenes...' },
  ];

  assert.equal(
    pickStatusText({
      phase: 'routing',
      statusDetail: 'Ignored during routing',
      steps,
      activeStepIndex: 0,
      completedSteps: 0,
    }),
    'Connecting to the model…'
  );

  assert.equal(
    pickStatusText({
      phase: 'applying',
      statusDetail: 'Scene 2 of 5...',
      steps,
      activeStepIndex: 1,
      completedSteps: 1,
    }),
    'Scene 2 of 5...'
  );

  assert.equal(
    pickStatusText({
      phase: 'applying',
      statusDetail: '   ',
      steps,
      activeStepIndex: 1,
      completedSteps: 1,
    }),
    'Rebuilding 3 scenes...'
  );

  assert.equal(
    pickStatusText({
      phase: 'applying',
      steps,
      activeStepIndex: -1,
      completedSteps: 0,
    }),
    'Updating scene 1 look...'
  );
});

test('pickLiveStatus renders truthful EN and BN headlines, retry countdowns, details, and no-thinking note', () => {
  const connecting = pickLiveStatus({
    phase: 'routing',
    activity: baseActivity({ phase: 'connecting' }),
  });
  assert.equal(connecting.headline, 'Connecting to the model…');
  assert.equal(connecting.noThinkingNote, null);

  const waitingBn = pickLiveStatus({
    phase: 'routing',
    language: 'bn',
    activity: baseActivity({ phase: 'waiting' }),
  });
  assert.equal(waitingBn.headline, 'মডেলের উত্তরের অপেক্ষায়…');

  const reasoning = pickLiveStatus({
    phase: 'routing',
    activity: baseActivity({
      phase: 'reasoning',
      thinking: 'Checking which scene contains the lamp.',
      hasReceivedReasoning: true,
    }),
    elapsedSec: 4,
  });
  assert.equal(reasoning.headline, 'Thinking…');
  assert.equal(reasoning.canExpand, true);
  assert.equal(reasoning.noThinkingNote, null);
  assert.equal(reasoning.counters, '4s · gemini-2.5-flash');

  // Peeked object add/remove takes priority over peekSummary
  const writing = pickLiveStatus({
    phase: 'applying',
    activity: baseActivity({
      phase: 'writing',
      stage: 'amending',
      charsWritten: 412,
      peekSummary: 'Adding a palm tree near the shore',
      peekAdded: ['palm_tree'],
      peekRemoved: ['oldLamp'],
    }),
    elapsedSec: 9,
  });
  assert.equal(writing.headline, 'Updating scene…');
  assert.equal(writing.detail, 'Adding: palm tree · Removing: old Lamp');
  assert.equal(writing.counters, '9s · 412 chars · gemini-2.5-flash');

  // Retry displays real error kind + live countdown
  const retrying = pickLiveStatus({
    phase: 'applying',
    activity: reduceAiActivity(
      baseActivity({ phase: 'waiting' }),
      { kind: 'retry', reason: 'rate', waitMs: 5000, attempt: 2 },
      1000
    ),
    nowMs: 2500,
  });
  assert.equal(retrying.headline, 'Rate limit — retrying in 4s');

  const retryingOverloadedBn = pickLiveStatus({
    phase: 'applying',
    language: 'bn',
    activity: baseActivity({
      phase: 'retrying',
      retryReason: 'overloaded',
      retryWaitMs: 0,
      retryAtMs: 0,
    }),
  });
  assert.equal(retryingOverloadedBn.headline, 'সার্ভিসে চাপ বেশি — আবার চেষ্টা হচ্ছে');

  // "does not share its thinking" only after at least one call completes with zero thinking
  const noThinking = pickLiveStatus({
    phase: 'applying',
    activity: baseActivity({
      phase: 'checking',
      callsDone: 1,
      callsWithoutThinking: 1,
    }),
  });
  assert.equal(noThinking.noThinkingNote, 'This model does not share its thinking.');

  const mixedThinking = pickLiveStatus({
    phase: 'applying',
    activity: baseActivity({
      phase: 'checking',
      callsDone: 2,
      callsWithoutThinking: 1,
    }),
  });
  assert.equal(mixedThinking.noThinkingNote, null);
});
