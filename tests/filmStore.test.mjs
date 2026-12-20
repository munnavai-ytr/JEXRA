import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_DRAFT_AGE_MS,
  createEmptyDraft,
  createFilmStore,
  createMemoryFilmAdapter,
  parseFilmDraft,
} from '../lib/film/store.ts';

test('parseFilmDraft tolerates garbage, clamps oversized text, drops bad optionals, and preserves unknown keys', () => {
  assert.equal(parseFilmDraft(null), null);
  assert.equal(parseFilmDraft('bad'), null);
  assert.equal(parseFilmDraft({ noId: true }), null);

  const parsed = parseFilmDraft({
    id: 'draft-1',
    createdAt: 1000,
    updatedAt: 2000,
    step: 'invalid-step',
    scriptText: 'a'.repeat(8000),
    language: 'bn',
    languageAuto: false,
    voice: { broken: true },
    futureN2Characters: [{ name: 'Rafiq' }],
  });

  assert.ok(parsed);
  assert.equal(parsed.id, 'draft-1');
  assert.equal(parsed.step, 'voice');
  assert.equal(parsed.scriptText.length, 6000);
  assert.equal(parsed.voice, undefined);
  assert.deepEqual(parsed.futureN2Characters, [{ name: 'Rafiq' }]);
});

test('film store save/load and prune enforce 5 drafts, 21 days, orphan assets, 150 MB, and protect current draft', async () => {
  const adapter = createMemoryFilmAdapter();
  const store = createFilmStore(adapter);
  const now = Date.UTC(2026, 11, 19, 12, 0, 0);

  // Add 7 drafts; d1 is very old and protected as currentDraftId
  for (let i = 1; i <= 7; i += 1) {
    const isOld = i === 1 || i === 2;
    const d = createEmptyDraft(now);
    d.id = `d${i}`;
    d.updatedAt = isOld ? now - (MAX_DRAFT_AGE_MS + 1000) : now - (8 - i) * 1000;
    d.scriptText = `Script number ${i} with enough words for storage testing.`;
    d.voice = {
      fileName: `v${i}.mp3`,
      mime: 'audio/mpeg',
      sizeBytes: 1024,
      durationSec: 12,
      sampleRate: 16000,
      channels: 1,
      assetKey: `asset-${i}`,
    };
    await store.saveDraft(d);
    await store.putAsset(`asset-${i}`, new Blob([new Uint8Array(1024)], { type: 'audio/mpeg' }));
  }

  // Add an orphan asset
  await store.putAsset('orphan-key', new Blob([new Uint8Array(512)], { type: 'audio/mpeg' }));

  const report = await store.pruneFilmStorage({ currentDraftId: 'd1', now });
  assert.ok(report.deletedDrafts >= 2);
  assert.ok(report.deletedAssets >= 1);

  // Protected draft d1 must survive even though old
  const all = await adapter.getAllProjects();
  const ids = all.map((p) => p.id);
  assert.ok(ids.includes('d1'));
  // Old unprotected d2 must be removed
  assert.ok(!ids.includes('d2'));
  // Total kept drafts <= 5
  assert.ok(ids.length <= 5);
  // Orphan asset removed
  assert.equal(await store.getAsset('orphan-key'), null);

  // Latest draft is newest (d7)
  const latest = await store.loadLatestDraft();
  assert.equal(latest?.id, 'd7');

  // Test 150 MB asset cap
  const bigStore = createFilmStore(createMemoryFilmAdapter());
  for (let i = 1; i <= 3; i += 1) {
    const d = createEmptyDraft(now + i);
    d.id = `big-${i}`;
    d.updatedAt = now + i * 1000;
    d.voice = {
      fileName: `big-${i}.wav`,
      mime: 'audio/wav',
      sizeBytes: 70 * 1024 * 1024,
      durationSec: 30,
      sampleRate: 16000,
      channels: 1,
      assetKey: `big-asset-${i}`,
    };
    await bigStore.saveDraft(d);
    await bigStore.putAsset(`big-asset-${i}`, { size: 70 * 1024 * 1024, type: 'audio/wav' });
  }
  await bigStore.pruneFilmStorage({ currentDraftId: 'big-3', now: now + 5000 });
  assert.equal(await bigStore.getAsset('big-asset-1'), null);
  assert.ok(await bigStore.getAsset('big-asset-3'));
});

test('parseFilmDraft clamps >120-char filename preserving extension, preserves timingNudged, and repairs lookIds', async () => {
  const longName = `${'my-voice-recording-'.repeat(8)}take1.m4a`;
  assert.ok(longName.length > 120);

  const parsed = parseFilmDraft({
    id: 'draft-n12',
    createdAt: 1000,
    updatedAt: 2000,
    step: 'characters',
    scriptText: 'Rahim walked to the market and met Mina near the bridge.',
    language: 'en',
    languageAuto: true,
    timingNudged: true,
    voice: {
      fileName: longName,
      mime: 'audio/mp4',
      sizeBytes: 2048,
      durationSec: 12,
      sampleRate: 16000,
      channels: 1,
      assetKey: 'a-n12',
    },
    analysis: {
      v: 1,
      analyzedAt: 1500,
      scriptHash: 'abc',
      modelId: 'gpt-test',
      logline: 'Market walk',
      characters: [
        {
          id: 'c1',
          name: 'Rahim',
          role: 'main',
          summary: 'Lead',
          ageHint: 'adult',
          lookId: 'unknown-look',
          lookLocked: true,
          mentions: 1,
          sceneIds: ['sc1'],
          origin: 'ai',
          inScript: true,
        },
        {
          id: 'c2',
          name: 'Mina',
          role: 'main',
          summary: 'Friend',
          ageHint: 'adult',
          lookId: 'captain',
          lookLocked: false,
          mentions: 1,
          sceneIds: ['sc1'],
          origin: 'ai',
          inScript: true,
        },
        {
          id: 'c3',
          name: 'Karim',
          role: 'supporting',
          summary: 'Vendor',
          ageHint: 'adult',
          lookId: 'captain', // duplicate!
          lookLocked: false,
          mentions: 0,
          sceneIds: ['sc1'],
          origin: 'ai',
          inScript: false,
        },
      ],
      scenes: [],
      sentenceTags: [],
      autoAi: true,
      source: 'ai',
    },
  });

  assert.ok(parsed);
  assert.equal(parsed.timingNudged, true);
  assert.ok(parsed.voice);
  assert.ok(parsed.voice.fileName.length <= 120);
  assert.ok(parsed.voice.fileName.endsWith('.m4a'));
  assert.ok(parsed.analysis);
  const lookIds = parsed.analysis.characters.map((c) => c.lookId);
  assert.equal(new Set(lookIds).size, 3);
  assert.ok(!lookIds.includes('unknown-look'));

  const store = createFilmStore(createMemoryFilmAdapter());
  const badDraft = createEmptyDraft(nowMs());
  // Inject invalid voice so saveDraft reports droppedSections: true
  badDraft.voice = { broken: true };
  const saveRes = await store.saveDraft(badDraft);
  assert.equal(saveRes.saved, true);
  assert.equal(saveRes.droppedSections, true);
});

function nowMs() {
  return Date.UTC(2026, 11, 19, 12, 0, 0);
}

test('parseFilmDraft roundtrips valid FilmPlan and resets corrupt scene spec to pending', () => {
  const validSpec = {
    version: 1,
    title: 'Scene 1',
    language: 'en',
    setId: 'town-street',
    hour: 'afternoon',
    seconds: 6,
    cast: [{ id: 'a', castId: 'captain', start: 'center' }],
    shots: [
      { seconds: 2, framing: 'medium', focus: 'a', side: 'center', height: 'eye', move: 'push', transition: 'cut', acts: [] },
      { seconds: 2, framing: 'wide', focus: 'a', side: 'left', height: 'eye', move: 'drift', transition: 'cut', acts: [] },
      { seconds: 2, framing: 'close', focus: 'a', side: 'right', height: 'eye', move: 'pull', transition: 'cut', acts: [] },
    ],
  };

  const parsed = parseFilmDraft({
    id: 'draft-plan',
    createdAt: 1000,
    updatedAt: 2000,
    step: 'plan',
    scriptText: 'A valid script text for testing plan persistence.',
    language: 'en',
    languageAuto: true,
    planConfirmed: true,
    plan: {
      version: 1,
      createdAt: 1500,
      timeline: { offsetSec: 0, totalSec: 6 },
      basedOn: 'sig-1',
      edited: false,
      scenes: [
        {
          sceneId: 'sc1',
          start: 0,
          end: 6,
          seconds: 6,
          status: 'ready',
          directedBy: 'llm',
          skeleton: [],
          cast: [{ localId: 'a', characterId: 'c1', castId: 'captain' }],
          spec: validSpec,
          words: [{ t: 'Hi', f0: 0, f1: 10 }],
          warnings: 0,
          edited: false,
          planHash: 'ph-1',
        },
        {
          sceneId: 'sc2',
          start: 6,
          end: 12,
          seconds: 6,
          status: 'ready',
          directedBy: 'llm',
          skeleton: [],
          cast: [{ localId: 'a', characterId: 'c1', castId: 'captain' }],
          spec: { totallyInvalid: true },
          words: [],
          warnings: 0,
          edited: false,
          planHash: 'ph-2',
        },
      ],
    },
  });

  assert.ok(parsed);
  assert.equal(parsed.planConfirmed, true);
  assert.ok(parsed.plan);
  assert.equal(parsed.plan.scenes.length, 2);
  assert.equal(parsed.plan.scenes[0].status, 'ready');
  assert.ok(parsed.plan.scenes[0].spec);
  assert.equal(parsed.plan.scenes[1].status, 'pending');
  assert.equal(parsed.plan.scenes[1].spec, undefined);
});

test('parseFilmDraft accepts scene seconds up to 31 and slices oversized wordCue tokens before validation', () => {
  const longWord = 'আ'.repeat(160);
  const parsed = parseFilmDraft({
    id: 'draft-n31',
    createdAt: 1000,
    updatedAt: 2000,
    step: 'plan',
    scriptText: 'Testing parser limits for N3.1 fixes on scene seconds and word cues.',
    language: 'bn',
    languageAuto: true,
    plan: {
      version: 1,
      createdAt: 1500,
      timeline: { offsetSec: 0, totalSec: 30.5 },
      basedOn: 'sig-n31',
      edited: false,
      scenes: [
        {
          sceneId: 'sc1',
          start: 0,
          end: 30.5,
          seconds: 30.5,
          status: 'error',
          directedBy: 'basic',
          skeleton: [],
          cast: [],
          words: [
            { t: longWord, f0: 0, f1: 12 },
            { t: 'ঠিক', f0: 12, f1: 24 },
          ],
          warnings: 0,
          issues: ['Scene too long — split your script'],
          edited: false,
          planHash: 'ph-305',
          sourceHash: 'sh-305',
          sourceSceneIds: ['sc1'],
        },
      ],
    },
  });

  assert.ok(parsed?.plan);
  assert.equal(parsed.plan.scenes.length, 1);
  assert.equal(parsed.plan.scenes[0].seconds, 30.5);
  assert.equal(parsed.plan.scenes[0].sourceHash, 'sh-305');
  assert.deepEqual(parsed.plan.scenes[0].sourceSceneIds, ['sc1']);
  assert.equal(parsed.plan.scenes[0].words.length, 2);
  assert.equal(parsed.plan.scenes[0].words[0].t.length, 120);
  assert.equal(parsed.plan.scenes[0].words[1].t, 'ঠিক');
});
