import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPostBuildVoiceState,
  describePostBuildVoiceStage,
  postBuildVoiceReducer,
} from '../lib/newProject/postBuildVoice.ts';

test('postBuildVoiceReducer covers AI voice, upload, none, fail, retry, and dismiss flows', () => {
  const init = createPostBuildVoiceState('ai');
  assert.equal(init.stage, 'idle');

  const startedAi = postBuildVoiceReducer(init, { type: 'START', mode: 'ai' });
  assert.equal(startedAi.stage, 'generating');

  const matching = postBuildVoiceReducer(startedAi, { type: 'STAGE', stage: 'matching' });
  assert.equal(matching.stage, 'matching');

  const succeeded = postBuildVoiceReducer(matching, { type: 'SUCCEED' });
  assert.equal(succeeded.stage, 'done');

  const failed = postBuildVoiceReducer(matching, {
    type: 'FAIL',
    reason: 'ElevenLabs sign-in expired.',
  });
  assert.equal(failed.stage, 'failed');
  assert.equal(failed.reason, 'ElevenLabs sign-in expired.');

  const retried = postBuildVoiceReducer(failed, { type: 'RETRY', mode: 'upload' });
  assert.equal(retried.stage, 'aligning');
  assert.equal(retried.mode, 'upload');
  assert.equal(retried.reason, null);

  const dismissed = postBuildVoiceReducer(failed, { type: 'CONTINUE_WITHOUT_VOICE' });
  assert.equal(dismissed.stage, 'idle');
  assert.equal(dismissed.reason, null);

  const noVoice = postBuildVoiceReducer(init, { type: 'START', mode: 'none' });
  assert.equal(noVoice.stage, 'done');
});

test('describePostBuildVoiceStage returns plain status labels', () => {
  assert.equal(describePostBuildVoiceStage('generating', 'ai'), 'Generating AI voice…');
  assert.equal(describePostBuildVoiceStage('aligning', 'upload'), 'Reading your voice…');
  assert.equal(describePostBuildVoiceStage('matching', 'ai'), 'Matching captions…');
  assert.equal(describePostBuildVoiceStage('failed', 'ai'), "Voice wasn't added");
});
