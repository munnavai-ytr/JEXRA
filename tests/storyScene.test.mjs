import test from 'node:test';
import assert from 'node:assert/strict';

import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples.ts';
import { STORY_ENGINE_TAG } from '../lib/story/types.ts';
import {
  buildStoryScene,
  isStoryProject,
  parseStoryScene,
  slugifyTitle,
  storyVideoFilename,
  toProjectPayload,
} from '../lib/story/scene.ts';

function payloadToProject(payload, id = 'proj-1') {
  return {
    id,
    user_id: 'user-1',
    title: payload.title,
    mode: payload.mode,
    aspect: payload.aspect,
    duration: payload.duration,
    model: payload.model,
    scene: payload.scene,
    status: payload.status,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
}

test('toProjectPayload -> parseStoryScene round-trips every sample spec', () => {
  assert.ok(SAMPLE_SPECS.length >= 3, 'Expected at least 3 sample specs');

  for (let i = 0; i < SAMPLE_SPECS.length; i++) {
    const spec = SAMPLE_SPECS[i];
    const id = `sample-${i}`;
    const prompt = {
      idea: `Story about ${spec.title}`,
      seconds: spec.seconds,
      language: spec.language,
      preferredSetId: 'auto',
      note: 'Keep it cheerful',
    };

    const payload = toProjectPayload({
      id,
      spec,
      prompt,
      llmModel: 'openrouter/auto',
      status: 'draft',
    });

    assert.equal(payload.title, spec.title);
    assert.equal(payload.mode, 'idea');
    assert.equal(payload.aspect, '9:16');
    assert.equal(payload.duration, `${spec.seconds}s`);
    assert.equal(payload.model, 'openrouter/auto');
    assert.equal(payload.status, 'draft');
    assert.equal(payload.scene.engine, STORY_ENGINE_TAG);

    const project = payloadToProject(payload, id);
    assert.equal(isStoryProject(project), true);

    const parsed = parseStoryScene(project);
    assert.equal(parsed.ok, true, `Sample "${spec.title}" failed to parse`);
    assert.equal(parsed.data.engine, STORY_ENGINE_TAG);
    assert.equal(parsed.data.version, 1);
    assert.equal(parsed.data.spec.title, spec.title);
    assert.equal(parsed.data.spec.setId, spec.setId);
    assert.equal(parsed.data.prompt?.idea, prompt.idea);
    assert.equal(parsed.data.prompt?.note, prompt.note);
    assert.equal(parsed.data.llmModel, 'openrouter/auto');
    assert.ok(parsed.story && typeof parsed.story === 'object');
  }
});

test('isStoryProject and parseStoryScene reject non-story engines', () => {
  const legacyProject = {
    id: 'legacy-1',
    user_id: 'user-1',
    title: 'Old video',
    mode: 'idea',
    aspect: '9:16',
    duration: '15s',
    model: null,
    scene: { engine: 'legacy-v0', shots: [] },
    status: 'draft',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };

  assert.equal(isStoryProject(legacyProject), false);
  const parsed = parseStoryScene(legacyProject);
  assert.equal(parsed.ok, false);
});

test('parseStoryScene returns ok:false for corrupt spec', () => {
  const corrupt = {
    id: 'corrupt-1',
    user_id: 'user-1',
    title: 'Broken',
    mode: 'idea',
    aspect: '9:16',
    duration: '20s',
    model: null,
    scene: { engine: STORY_ENGINE_TAG, version: 1, spec: { broken: true } },
    status: 'draft',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };

  assert.equal(isStoryProject(corrupt), true);
  const parsed = parseStoryScene(corrupt);
  assert.equal(parsed.ok, false);
  assert.ok(parsed.error.length > 0);
});

test('buildStoryScene drops prompt.note first when serialized scene exceeds 100 KB', () => {
  const sample = SAMPLE_SPECS[0];
  const hugeNote = 'x'.repeat(105 * 1024);
  const scene = buildStoryScene({
    spec: sample,
    prompt: {
      idea: 'Oversize note test',
      seconds: sample.seconds,
      language: 'en',
      preferredSetId: 'auto',
      note: hugeNote,
    },
  });

  assert.equal(scene.prompt?.note, undefined);
  assert.equal(scene.prompt?.idea, 'Oversize note test');
  assert.ok(JSON.stringify(scene).length < 100 * 1024);
});

test('slugifyTitle and storyVideoFilename normalize safely', () => {
  assert.equal(slugifyTitle('A Rainy Day in Dhaka!'), 'a-rainy-day-in-dhaka');
  assert.equal(slugifyTitle('একটি গল্প'), 'story');
  assert.equal(slugifyTitle('   ---   '), 'story');
  assert.equal(storyVideoFilename('My First Story!'), 'jexra-my-first-story.mp4');
  assert.equal(storyVideoFilename('বাংলা গল্প'), 'jexra-story.mp4');
  const longSlug = slugifyTitle('a'.repeat(100));
  assert.equal(longSlug.length, 48);
});
