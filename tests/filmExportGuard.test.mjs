import test from 'node:test';
import assert from 'node:assert/strict';

import { canEnterCreateStep } from '../lib/film/export/plan.ts';
import { computeDraftPlanBasedOn } from '../lib/film/plan/signature.ts';
import { clampStepForDraft } from '../lib/film/reducerHelpers.ts';
import { effectiveScriptHash } from '../lib/film/castLooks.ts';

function makeReadyDraft() {
  const timing = {
    sentences: [
      {
        id: 's1',
        text: 'We sail at sunrise toward the distant harbor.',
        start: 0.4,
        end: 6.4,
        words: [],
        confidence: 0.9,
        snapped: true,
      },
    ],
    quality: 'good',
    qualityNote: 'Good.',
    analysisVersion: 1,
  };
  const analysis = {
    v: 1,
    analyzedAt: 1000,
    scriptHash: '',
    modelId: 'm1',
    logline: 'Test',
    characters: [
      { id: 'c1', name: 'Rina', role: 'main', summary: '', ageHint: 'adult', lookId: 'captain', lookLocked: false, mentions: 1, sceneIds: ['sc1'], origin: 'ai', inScript: true },
    ],
    scenes: [
      { id: 'sc1', title: 'Dock', start: 0.4, end: 6.4, sentenceIds: ['s1'], setId: 'pirate-deck', hour: 'afternoon', characterIds: ['c1'], extras: [] },
    ],
    sentenceTags: [{ sentenceId: 's1', speakerId: 'c1', characterIds: ['c1'] }],
    autoAi: true,
    source: 'ai',
  };
  const scriptText = 'We sail at sunrise toward the distant harbor together.';
  analysis.scriptHash = effectiveScriptHash(scriptText, timing, analysis);

  const draft = {
    v: 1,
    id: 'd-gate',
    createdAt: 1000,
    updatedAt: 1000,
    step: 'plan',
    scriptText,
    language: 'en',
    languageAuto: true,
    voice: {
      fileName: 'take1.m4a',
      mime: 'audio/mp4',
      sizeBytes: 2048,
      durationSec: 10,
      sampleRate: 16000,
      channels: 1,
      assetKey: 'voice-key-1',
    },
    voiceAnalysis: {
      durationSec: 10,
      speechStart: 0.4,
      speechEnd: 6.4,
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

  draft.plan = {
    version: 1,
    createdAt: 1000,
    timeline: { offsetSec: 0, totalSec: 7 },
    basedOn: computeDraftPlanBasedOn(draft),
    edited: false,
    scenes: [
      {
        sceneId: 'sc1',
        start: 0,
        end: 7,
        seconds: 7,
        status: 'ready',
        directedBy: 'basic',
        skeleton: [],
        cast: [],
        spec: { version: 1 },
        words: [],
        warnings: 0,
        edited: false,
        planHash: 'ph-1',
      },
    ],
  };

  return draft;
}

test('canEnterCreateStep gates stale plans, unconfirmed plans, missing voice, and unfinished scenes', () => {
  const ready = makeReadyDraft();
  assert.deepEqual(canEnterCreateStep(ready, { requireConfirmed: true }), { ok: true, reason: null });

  // Missing voice
  assert.equal(canEnterCreateStep({ ...ready, voice: undefined }).ok, false);

  // Unconfirmed when requireConfirmed=true
  assert.equal(
    canEnterCreateStep({ ...ready, planConfirmed: false }, { requireConfirmed: true }).ok,
    false
  );

  // Stale plan (character look changed)
  const stale = {
    ...ready,
    analysis: {
      ...ready.analysis,
      characters: [{ ...ready.analysis.characters[0], lookId: 'merchant' }],
    },
  };
  assert.equal(canEnterCreateStep(stale).ok, false);

  // Error scene
  const errorScene = {
    ...ready,
    plan: {
      ...ready.plan,
      scenes: [{ ...ready.plan.scenes[0], status: 'error', spec: undefined }],
    },
  };
  assert.equal(canEnterCreateStep(errorScene).ok, false);
});

test('clampStepForDraft keeps done step only when export.status === done and videoId exists', () => {
  const ready = makeReadyDraft();
  assert.equal(clampStepForDraft({ ...ready, step: 'done' }), 'create');
  assert.equal(
    clampStepForDraft({
      ...ready,
      step: 'done',
      export: { status: 'done', resolution: '360p', videoId: 'film:d-gate' },
    }),
    'done'
  );
});
