import test from 'node:test';
import assert from 'node:assert/strict';

import { applyShotEdit } from '../lib/film/plan/edit.ts';
import {
  computeDraftPlanBasedOn,
  computePlanBasedOn,
  computeSourceSceneHash,
  evaluateAutoPlan,
  isPlanStale,
  mergeScenePlanInto,
  rebuildBasicScene,
} from '../lib/film/plan/index.ts';
import { buildTimeline } from '../lib/film/plan/timeline.ts';
import { effectiveScriptHash } from '../lib/film/castLooks.ts';
import { clampStepForDraft } from '../lib/film/reducerHelpers.ts';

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

test('isPlanStale detects 0.3 s sentence nudge and offsetSec change while staying fresh on identical timing', () => {
  const { analysis, timing } = makeFixture();
  const draft = {
    v: 1,
    id: 'd-stale',
    createdAt: 1000,
    updatedAt: 1000,
    step: 'create',
    scriptText: 'We sail at sunrise and hope the weather holds steady for us.',
    language: 'en',
    languageAuto: true,
    voice: {
      fileName: 'a.m4a',
      mime: 'audio/mp4',
      sizeBytes: 1000,
      durationSec: 10,
      sampleRate: 16000,
      channels: 1,
      assetKey: 'k1',
    },
    voiceAnalysis: {
      durationSec: 10,
      speechStart: 0.4,
      speechEnd: 6.0,
      pauses: [],
      peaks: [0.2],
      noiseFloorDb: -40,
      speechDb: -12,
    },
    timing,
    analysis,
    characterStepConfirmed: true,
    planConfirmed: true,
  };
  draft.analysis = {
    ...analysis,
    analyzedBounds: [[0, 6]],
    scriptHash: effectiveScriptHash(draft.scriptText, draft.timing, analysis),
  };

  const basedOn = computeDraftPlanBasedOn(draft);
  const plan = {
    version: 1,
    createdAt: 1000,
    timeline: { offsetSec: 0, totalSec: 6.6 },
    scenes: [
      {
        sceneId: 'sc1',
        start: 0,
        end: 6,
        seconds: 6,
        status: 'ready',
        directedBy: 'basic',
        skeleton: [],
        cast: [],
        words: [],
        warnings: 0,
        edited: false,
        planHash: 'ph-1',
      },
    ],
    basedOn,
    edited: false,
  };

  assert.equal(isPlanStale(plan, draft), false);
  assert.equal(clampStepForDraft({ ...draft, plan }), 'create');

  // 0.3 s nudge marks plan stale and clamps 'create' back to 'plan'
  const nudgedDraft = {
    ...draft,
    timing: {
      ...timing,
      sentences: [{ ...timing.sentences[0], start: 0.3 }],
    },
  };
  assert.equal(isPlanStale(plan, nudgedDraft), true);
  assert.equal(clampStepForDraft({ ...nudgedDraft, plan }), 'plan');

  // Different offsetSec (speechStart changed) marks plan stale
  const shiftedOffset = {
    ...draft,
    voiceAnalysis: { ...draft.voiceAnalysis, speechStart: 2.0 },
  };
  assert.equal(isPlanStale(plan, shiftedOffset), true);
});

test('evaluateAutoPlan guards StrictMode double-run, confirms edited stale plans, and starts fresh', () => {
  const base = {
    step: 'plan',
    hydrated: true,
    aiHydrated: true,
    aiReady: true,
    planning: false,
    inFlight: false,
    hasPlanError: false,
    replanConfirmOpen: false,
    hasAnalysis: true,
    hasTiming: true,
    expectedBasedOn: 'sig-2',
    lastAutoPlannedBasedOn: null,
  };

  assert.equal(evaluateAutoPlan(base), 'start');
  assert.equal(evaluateAutoPlan({ ...base, lastAutoPlannedBasedOn: 'sig-2' }), 'skip');
  assert.equal(
    evaluateAutoPlan({ ...base, existingPlan: { basedOn: 'sig-2', edited: false } }),
    'skip'
  );
  assert.equal(
    evaluateAutoPlan({ ...base, existingPlan: { basedOn: 'sig-1', edited: true } }),
    'confirm'
  );
  assert.equal(evaluateAutoPlan({ ...base, aiReady: false }), 'skip');
  assert.equal(evaluateAutoPlan({ ...base, hasPlanError: true }), 'skip');
});

test('mergeScenePlanInto preserves edited scenes and computeSourceSceneHash supports merged IDs', () => {
  const { analysis } = makeFixture();
  const multiAnalysis = {
    ...analysis,
    scenes: [
      { ...analysis.scenes[0], id: 'sc1', start: 0, end: 3 },
      { ...analysis.scenes[0], id: 'sc2', start: 3, end: 6, setId: 'town-street' },
    ],
  };

  const baseScene = {
    sceneId: 'sc1',
    start: 0,
    end: 6,
    seconds: 6,
    status: 'ready',
    directedBy: 'llm',
    skeleton: [],
    cast: [],
    words: [],
    warnings: 0,
    edited: true,
    planHash: 'ph-old',
  };
  const currentPlan = {
    version: 1,
    createdAt: 1000,
    timeline: { offsetSec: 0, totalSec: 6 },
    scenes: [baseScene, { ...baseScene, sceneId: 'sc2', edited: false, planHash: 'ph-2' }],
    basedOn: 'b1',
    edited: true,
  };

  const incomingEdited = { ...baseScene, planHash: 'ph-new', edited: false };
  const after1 = mergeScenePlanInto(currentPlan, incomingEdited, { preserveEdited: true });
  assert.equal(after1.scenes[0].planHash, 'ph-old'); // preserved!

  const incomingUnedited = { ...baseScene, sceneId: 'sc2', planHash: 'ph-2-new', edited: false };
  const after2 = mergeScenePlanInto(after1, incomingUnedited, { preserveEdited: true });
  assert.equal(after2.scenes[1].planHash, 'ph-2-new');

  // Merged sourceSceneIds hash matches regardless of order and detects changes to either source scene
  const hA = computeSourceSceneHash(['sc2', 'sc1'], multiAnalysis);
  const hB = computeSourceSceneHash(['sc1', 'sc2'], multiAnalysis);
  assert.equal(hA, hB);
  const changed = {
    ...multiAnalysis,
    scenes: [multiAnalysis.scenes[0], { ...multiAnalysis.scenes[1], setId: 'canyon-railway' }],
  };
  assert.notEqual(computeSourceSceneHash(['sc1', 'sc2'], changed), hA);
});

