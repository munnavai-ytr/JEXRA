import test from 'node:test';
import assert from 'node:assert/strict';

import { applyShotEdit } from '../lib/film/plan/edit.ts';
import { computePlanBasedOn, isPlanStale, rebuildBasicScene } from '../lib/film/plan/index.ts';
import { buildTimeline } from '../lib/film/plan/timeline.ts';

function makeFixture() {
  const analysis = {
    v: 1,
    analyzedAt: 1000,
    scriptHash: 'hash-v1',
    modelId: 'm1',
    logline: 'Test',
    characters: [
      { id: 'c1', name: 'Rina', role: 'main', summary: '', ageHint: 'adult', lookId: 'captain', lookLocked: false, mentions: 2, sceneIds: ['sc1'], origin: 'ai', inScript: true },
    ],
    scenes: [
      { id: 'sc1', title: 'Dock', start: 0, end: 6, sentenceIds: ['s1'], setId: 'pirate-deck', hour: 'afternoon', characterIds: ['c1'], extras: [] },
    ],
    sentenceTags: [{ sentenceId: 's1', speakerId: 'c1', characterIds: ['c1'] }],
    autoAi: true,
    source: 'ai',
  };
  const timing = {
    sentences: [
      {
        id: 's1',
        text: 'We sail at sunrise!',
        start: 0,
        end: 6,
        words: [
          { text: 'We', start: 0.2, end: 0.7 },
          { text: 'sail', start: 0.7, end: 1.4 },
          { text: 'soon.', start: 1.4, end: 2.2 },
        ],
        confidence: 0.9,
        snapped: true,
      },
    ],
    quality: 'good',
    qualityNote: 'Good.',
    analysisVersion: 1,
  };
  return { analysis, timing };
}

test('computePlanBasedOn and isPlanStale detect script, look, and set changes', () => {
  const { analysis } = makeFixture();
  const basedOn = computePlanBasedOn(analysis, analysis.scenes, analysis.characters);
  const plan = {
    version: 1,
    createdAt: 1000,
    timeline: { offsetSec: 0, totalSec: 6 },
    scenes: [],
    basedOn,
    edited: false,
  };

  assert.equal(isPlanStale(plan, { analysis }), false);

  // Changing character look marks plan stale
  const changedLook = {
    ...analysis,
    characters: [{ ...analysis.characters[0], lookId: 'merchant' }],
  };
  assert.equal(isPlanStale(plan, { analysis: changedLook }), true);

  // Changing scene location marks plan stale
  const changedSet = {
    ...analysis,
    scenes: [{ ...analysis.scenes[0], setId: 'town-street' }],
  };
  assert.equal(isPlanStale(plan, { analysis: changedSet }), true);

  // Changing scriptHash marks plan stale
  const changedScript = { ...analysis, scriptHash: 'hash-v2' };
  assert.equal(isPlanStale(plan, { analysis: changedScript }), true);
});

test('applyShotEdit edits camera only, locks shot 0 transition to cut, and preserves timing/lines/words', () => {
  const { analysis, timing } = makeFixture();
  const timeline = buildTimeline(timing, analysis, analysis.scenes, {
    speechStart: 0,
    speechEnd: 6,
    voiceDurationSec: 6,
  });
  const scenePlan = rebuildBasicScene({
    timelineScene: timeline.scenes[0],
    sceneIndex: 0,
    allScenes: analysis.scenes,
    analysis,
    timing,
    characters: analysis.characters,
    timeline,
    language: 'en',
  });

  const beforeShot0 = scenePlan.spec.shots[0];
  const beforeWords = scenePlan.words;

  const edited = applyShotEdit(scenePlan, 0, {
    framing: 'wide',
    move: 'arcR',
    height: 'low',
    side: 'right',
    transition: 'whip', // must be locked to 'cut' on shot 0
  });
  assert.equal(edited.ok, true);
  assert.equal(edited.scenePlan.edited, true);
  assert.equal(edited.scenePlan.spec.shots[0].framing, 'wide');
  assert.equal(edited.scenePlan.spec.shots[0].move, 'arcR');
  assert.equal(edited.scenePlan.spec.shots[0].height, 'low');
  assert.equal(edited.scenePlan.spec.shots[0].side, 'right');
  assert.equal(edited.scenePlan.spec.shots[0].transition, 'cut');
  assert.equal(edited.scenePlan.spec.shots[0].seconds, beforeShot0.seconds);
  assert.deepEqual(edited.scenePlan.spec.shots[0].line, beforeShot0.line);
  assert.deepEqual(edited.scenePlan.words, beforeWords);

  // Invalid focus fails validation cleanly without mutating original scenePlan
  const bad = applyShotEdit(scenePlan, 1, { focus: 'nonexistent-actor' });
  assert.equal(bad.ok, false);
  assert.ok(bad.error);
});
