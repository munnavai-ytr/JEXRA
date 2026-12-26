import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlan } from '../lib/engine/plan/index.ts';
import { LlmError } from '../lib/ai/types.ts';
import {
  composeReviseInstruction,
  INITIAL_NEW_PROJECT_STATE,
  MAX_UNDO_VERSIONS,
  newProjectReducer,
} from '../lib/newProject/draftReducer.ts';
import { mapLlmErrorToUiError, NoKeyError } from '../lib/planLlmAdapter.ts';

function makePlan(title = 'Plan v1') {
  return normalizePlan({
    v: 1,
    language: 'en',
    title,
    logline: 'Test plan logline.',
    format: { aspect: '9:16', durationSec: 15 },
    tone: 'crisp',
    style: { look: 'Soft studio light.', palette: ['#111827', '#f59e0b'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Hook', seconds: 4, narration: 'Look at this.', visuals: 'Close-up.' },
      { id: 'b2', title: 'Mid', seconds: 5, narration: 'Watch it work.', visuals: 'Side angle.' },
      { id: 'b3', title: 'End', seconds: 6, narration: 'Clean finish.', visuals: 'Wide reveal.' },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
    questions: ['Show close-up hands?'],
  }).plan;
}

test('newProjectReducer handles plan, beat edits, reorder, add, delete, fit to 60, and step guard', () => {
  let s = INITIAL_NEW_PROJECT_STATE;
  // Cannot jump forward to plan, build, or preview before a plan exists
  s = newProjectReducer(s, { type: 'GO_TO_STEP', step: 'plan' });
  assert.equal(s.step, 'idea');
  s = newProjectReducer(s, { type: 'GO_TO_STEP', step: 'build' });
  assert.equal(s.step, 'idea');
  s = newProjectReducer(s, { type: 'GO_TO_STEP', step: 'preview' });
  assert.equal(s.step, 'idea');

  const p1 = makePlan();
  s = newProjectReducer(s, {
    type: 'PLAN_SUCCEEDED',
    plan: p1,
    fixed: [],
    warnings: [],
    model: 'm1',
  });
  assert.equal(s.step, 'plan');

  // Edit beat
  s = newProjectReducer(s, { type: 'UPDATE_BEAT', index: 0, patch: { seconds: 25 } });
  assert.equal(s.plan.beats[0].seconds, 25);

  // Move beat down
  s = newProjectReducer(s, { type: 'MOVE_BEAT', index: 0, direction: 'down' });
  assert.equal(s.plan.beats[1].title, 'Hook');
  assert.deepEqual(
    s.plan.beats.map((b) => b.id),
    ['b1', 'b2', 'b3']
  );

  // Add beat & delete beat
  s = newProjectReducer(s, { type: 'ADD_BEAT_AFTER', index: 2 });
  assert.equal(s.plan.beats.length, 4);
  s = newProjectReducer(s, { type: 'UPDATE_BEAT', index: 2, patch: { seconds: 25 } });
  s = newProjectReducer(s, { type: 'UPDATE_BEAT', index: 3, patch: { seconds: 25 } });
  assert.ok(s.plan.format.durationSec > 60);

  s = newProjectReducer(s, { type: 'FIT_TO_60' });
  assert.ok(s.plan.format.durationSec <= 60);

  s = newProjectReducer(s, { type: 'DELETE_BEAT', index: 3 });
  assert.equal(s.plan.beats.length, 3);

  // Confirm transitions to build, ENTER_PREVIEW transitions to preview
  s = newProjectReducer(s, {
    type: 'CONFIRM_SAVED',
    projectId: 'proj_1',
    confirmedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(s.step, 'build');
  assert.equal(s.savedProjectId, 'proj_1');

  s = newProjectReducer(s, { type: 'ENTER_PREVIEW', projectId: 'proj_1' });
  assert.equal(s.step, 'preview');

  // Go back to idea preserves plan; reset clears all
  s = newProjectReducer(s, { type: 'GO_TO_STEP', step: 'idea' });
  assert.equal(s.step, 'idea');
  assert.ok(s.plan);

  s = newProjectReducer(s, { type: 'RESET' });
  assert.equal(s.plan, null);
  assert.equal(s.idea, '');
});

test('newProjectReducer caps revise undo history at MAX_UNDO_VERSIONS (3)', () => {
  let s = newProjectReducer(INITIAL_NEW_PROJECT_STATE, {
    type: 'PLAN_SUCCEEDED',
    plan: makePlan('v0'),
    fixed: [],
    warnings: [],
    model: 'm1',
  });

  for (let i = 1; i <= 5; i += 1) {
    s = newProjectReducer(s, {
      type: 'REVISE_SUCCEEDED',
      plan: makePlan(`v${i}`),
      fixed: [],
      warnings: [],
      changes: [`Changed to v${i}`],
      model: 'm1',
    });
  }

  assert.equal(s.plan.title, 'v5');
  assert.equal(s.history.length, MAX_UNDO_VERSIONS);
  assert.deepEqual(
    s.history.map((h) => h.title),
    ['v4', 'v3', 'v2']
  );

  s = newProjectReducer(s, { type: 'UNDO_PLAN' });
  assert.equal(s.plan.title, 'v4');
  assert.equal(s.history.length, 2);
});

test('composeReviseInstruction appends answered questions cleanly', () => {
  const out = composeReviseInstruction('Make it punchier', ['Use hands?', 'Dark mood?'], {
    0: 'Yes please',
    1: '   ',
  });
  assert.ok(out.includes('Make it punchier'));
  assert.ok(out.includes('Q: Use hands? -> A: Yes please'));
  assert.equal(out.includes('Dark mood?'), false);
});

test('mapLlmErrorToUiError maps every LlmErrorKind and NoKeyError to the right UI action', () => {
  assert.equal(mapLlmErrorToUiError(new NoKeyError()).action, 'settings_keys');
  assert.equal(mapLlmErrorToUiError(new LlmError('auth')).action, 'settings_keys');
  assert.equal(mapLlmErrorToUiError(new LlmError('credits')).action, 'settings_keys');
  assert.equal(mapLlmErrorToUiError(new LlmError('model')).action, 'model_picker');

  for (const retryKind of ['rate_limit', 'server', 'network', 'timeout', 'bad_request', 'unknown']) {
    assert.equal(mapLlmErrorToUiError(new LlmError(retryKind)).action, 'retry');
  }
});
