import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STILL_WORKING_AFTER_SEC,
  pickStatusText,
} from '../components/new/editor/aiEditStatusLogic.ts';

test('pickStatusText returns real status text for routing, statusDetail, step fallback, and 20s suffix', () => {
  const steps = [
    { label: 'Updating scene 1 look...' },
    { label: 'Rebuilding 3 scenes...' },
  ];

  // 1. Routing phase always reports "Reading your request"
  assert.equal(
    pickStatusText({
      phase: 'routing',
      statusDetail: 'Ignored during routing',
      steps,
      activeStepIndex: 0,
      completedSteps: 0,
    }),
    'Reading your request'
  );

  // 2. statusDetail takes priority in applying phase when non-empty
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

  // 3. Step-label fallback uses activeStepIndex, or completedSteps when activeStepIndex < 0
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

  // 4. No suffix at 19 s of the same text
  assert.equal(STILL_WORKING_AFTER_SEC, 20);
  assert.equal(
    pickStatusText({
      phase: 'applying',
      statusDetail: 'Scene 2 of 5...',
      steps,
      activeStepIndex: 1,
      completedSteps: 1,
      elapsedSameTextSec: 19,
    }),
    'Scene 2 of 5...'
  );

  // 5. Appends " · still working" at 20 s (and in routing too)
  assert.equal(
    pickStatusText({
      phase: 'applying',
      statusDetail: 'Scene 2 of 5...',
      steps,
      activeStepIndex: 1,
      completedSteps: 1,
      elapsedSameTextSec: 20,
    }),
    'Scene 2 of 5... · still working'
  );
  assert.equal(
    pickStatusText({
      phase: 'routing',
      elapsedSameTextSec: 25,
    }),
    'Reading your request · still working'
  );
});
