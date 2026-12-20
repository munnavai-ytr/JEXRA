import test from 'node:test';
import assert from 'node:assert/strict';

import { planAll, planScene, sentencesForTimelineScene } from '../lib/film/plan/index.ts';
import { buildDirectorMessages } from '../lib/film/plan/prompt.ts';
import { buildSkeleton } from '../lib/film/plan/skeleton.ts';
import { buildTimeline } from '../lib/film/plan/timeline.ts';
import { LlmError } from '../lib/shortkit/llm/openrouter.ts';

function makeDraft(sceneCount = 2) {
  const sentences = [];
  const scenes = [];
  const tags = [];
  for (let i = 0; i < sceneCount; i += 1) {
    const start = i * 6.0;
    const end = start + 6.0;
    const sid = `s${i + 1}`;
    const scid = `sc${i + 1}`;
    sentences.push({
      id: sid,
      text: `Scene ${i + 1} line spoken by Rina right now.`,
      start,
      end,
      words: [
        { text: 'Scene', start: start + 0.1, end: start + 0.8 },
        { text: `${i + 1}`, start: start + 0.8, end: start + 1.2 },
        { text: 'line.', start: start + 1.2, end: start + 2.0 },
      ],
      confidence: 0.9,
      snapped: true,
    });
    scenes.push({
      id: scid,
      title: `Scene ${i + 1}`,
      start,
      end,
      sentenceIds: [sid],
      setId: i % 2 === 0 ? 'pirate-deck' : 'town-street',
      hour: 'afternoon',
      characterIds: ['c1'],
      extras: [],
    });
    tags.push({ sentenceId: sid, speakerId: 'c1', characterIds: ['c1'] });
  }

  return {
    v: 1,
    id: 'draft-run',
    createdAt: 1000,
    updatedAt: 1000,
    step: 'plan',
    scriptText: 'Secret script text for planning.',
    language: 'en',
    languageAuto: true,
    voice: {
      fileName: 'PRIVATE_MY_VOICE_TAKE_99.m4a',
      mime: 'audio/mp4',
      sizeBytes: 5000,
      durationSec: sceneCount * 6,
      sampleRate: 16000,
      channels: 1,
      assetKey: 'secret-asset-key',
    },
    voiceAnalysis: {
      durationSec: sceneCount * 6,
      speechStart: 0,
      speechEnd: sceneCount * 6,
      pauses: [],
      peaks: [0.2],
      noiseFloorDb: -40,
      speechDb: -12,
    },
    timing: { sentences, quality: 'good', qualityNote: 'Good.', analysisVersion: 1 },
    analysis: {
      v: 1,
      analyzedAt: 1000,
      scriptHash: 'sh-1',
      modelId: 'm1',
      logline: 'Test story',
      characters: [
        { id: 'c1', name: 'Rina', role: 'main', summary: 'Lead', ageHint: 'adult', lookId: 'captain', lookLocked: false, mentions: 2, sceneIds: scenes.map((s) => s.id), origin: 'ai', inScript: true },
      ],
      scenes,
      sentenceTags: tags,
      autoAi: true,
      source: 'ai',
    },
  };
}

function validDirectorJson(shotCount = 3) {
  const framings = ['medium', 'wide', 'close'];
  return JSON.stringify({
    starts: { a: 'center' },
    shots: Array.from({ length: shotCount }, (_, i) => ({
      i,
      framing: framings[i % 3],
      focus: 'a',
      side: 'center',
      height: 'eye',
      move: 'drift',
      transition: 'cut',
      acts: [],
    })),
  });
}

test('planScene streams, runs up to 2 repair rounds on bad JSON, and falls back to basic on 3rd failure', async () => {
  const draft = makeDraft(1);
  const tl = buildTimeline(draft.timing, draft.analysis, draft.analysis.scenes, {
    speechStart: 0,
    speechEnd: 6,
    voiceDurationSec: 6,
  });

  // Case 1: invalid -> valid on repair round 1
  let calls = 0;
  let sawStreamTrue = false;
  const repairedRes = await planScene({
    client: {
      providerId: 'openrouter',
      async chat(req) {
        calls += 1;
        if (req.stream === true) sawStreamTrue = true;
        return {
          content: calls === 1 ? 'not json at all' : validDirectorJson(3),
          model: 'test-model',
          latencyMs: 5,
        };
      },
    },
    model: 'test-model',
    timelineScene: tl.scenes[0],
    sceneIndex: 0,
    allScenes: draft.analysis.scenes,
    analysis: draft.analysis,
    timing: draft.timing,
    characters: draft.analysis.characters,
    timeline: tl,
    language: 'en',
  });
  assert.equal(calls, 2);
  assert.equal(sawStreamTrue, true);
  assert.equal(repairedRes.status, 'ready');
  assert.equal(repairedRes.directedBy, 'llm');

  // Case 2: 3 consecutive invalid outputs -> falls back to basic (status='basic')
  let failCalls = 0;
  const fallbackRes = await planScene({
    client: {
      async chat() {
        failCalls += 1;
        return { content: '{broken', model: 'test-model', latencyMs: 5 };
      },
    },
    model: 'test-model',
    timelineScene: tl.scenes[0],
    sceneIndex: 0,
    allScenes: draft.analysis.scenes,
    analysis: draft.analysis,
    timing: draft.timing,
    characters: draft.analysis.characters,
    timeline: tl,
    language: 'en',
  });
  assert.equal(failCalls, 3); // 1 initial + 2 repair rounds
  assert.equal(fallbackRes.status, 'basic');
  assert.equal(fallbackRes.directedBy, 'basic');
  assert.ok(fallbackRes.spec);
});

test('planScene fails fast on transport errors without entering repair loop', async () => {
  const draft = makeDraft(1);
  const tl = buildTimeline(draft.timing, draft.analysis, draft.analysis.scenes, {
    speechStart: 0,
    speechEnd: 6,
    voiceDurationSec: 6,
  });

  for (const kind of ['auth', 'timeout', 'rate', 'network', 'abort']) {
    let calls = 0;
    await assert.rejects(
      () =>
        planScene({
          client: {
            async chat() {
              calls += 1;
              throw new LlmError(kind, `fail ${kind}`);
            },
          },
          model: 'm1',
          timelineScene: tl.scenes[0],
          sceneIndex: 0,
          allScenes: draft.analysis.scenes,
          analysis: draft.analysis,
          timing: draft.timing,
          characters: draft.analysis.characters,
          timeline: tl,
          language: 'en',
        }),
      (err) => err instanceof LlmError && err.kind === kind
    );
    assert.equal(calls, 1, `Transport error '${kind}' must not retry/repair`);
  }
});

test('planAll runs with concurrency 2, retries rate error once dropping to concurrency 1, and preserves partial ready scenes', async () => {
  const draft = makeDraft(3);
  let active = 0;
  let maxActive = 0;
  let sleepCalledWith = 0;
  let rateOnce = false;
  const doneSnapshots = [];

  const plan = await planAll({
    draft,
    model: 'm1',
    concurrency: 2,
    sleepMs: async (ms) => {
      sleepCalledWith = ms;
    },
    onSceneDone: (_sp, _idx, snap) => {
      doneSnapshots.push(snap);
    },
    client: {
      providerId: 'groq',
      async chat(req) {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 10));
        active -= 1;
        const userText = req.messages.find((m) => m.role === 'user')?.content ?? '';
        if (!rateOnce && userText.includes('Scene 2')) {
          rateOnce = true;
          throw new LlmError('rate', 'Slow down', 429, 40); // should cap at 20_000 ms
        }
        return { content: validDirectorJson(3), model: 'm1', latencyMs: 10 };
      },
    },
  });

  assert.equal(maxActive, 2);
  assert.equal(sleepCalledWith, 20_000);
  assert.equal(doneSnapshots.length, 3);
  assert.ok(plan.scenes.every((s) => s.status === 'ready'));

  // Re-running with existing ready plan keeps ready scenes without extra calls
  let callsOnResume = 0;
  const resumed = await planAll({
    draft,
    model: 'm1',
    existingPlan: plan,
    client: {
      async chat() {
        callsOnResume += 1;
        return { content: validDirectorJson(3), model: 'm1', latencyMs: 1 };
      },
    },
  });
  assert.equal(callsOnResume, 0);
  assert.ok(resumed.scenes.every((s) => s.status === 'ready'));
});

test('planAll stops cleanly on abort and buildDirectorMessages leaks no voice/filename/key', async () => {
  const draft = makeDraft(2);
  const ac = new AbortController();
  ac.abort();

  await assert.rejects(
    () =>
      planAll({
        draft,
        model: 'm1',
        signal: ac.signal,
        client: {
          async chat() {
            return { content: validDirectorJson(3), model: 'm1', latencyMs: 1 };
          },
        },
      }),
    (err) => err instanceof LlmError && err.kind === 'abort'
  );

  const tl = buildTimeline(draft.timing, draft.analysis, draft.analysis.scenes, {
    speechStart: 0,
    speechEnd: 12,
    voiceDurationSec: 12,
  });
  const sk = buildSkeleton({
    sceneStart: tl.scenes[0].start,
    sceneEnd: tl.scenes[0].end,
    sentences: draft.timing.sentences.slice(0, 1),
    tags: draft.analysis.sentenceTags,
    characters: draft.analysis.characters,
    offsetSec: tl.offsetSec,
  });
  const msgs = buildDirectorMessages({
    scene: tl.scenes[0].source,
    skeleton: sk.shots,
    cast: [{ localId: 'a', characterId: 'c1', castId: 'captain' }],
    characters: draft.analysis.characters,
    setId: 'pirate-deck',
    hour: 'afternoon',
    language: 'en',
  });
  const joined = msgs.map((m) => m.content).join('\n');
  assert.ok(!joined.includes('PRIVATE_MY_VOICE_TAKE_99'));
  assert.ok(!joined.includes('secret-asset-key'));
  assert.ok(!joined.includes('sk-'));
  assert.ok(!joined.includes('town-street')); // only chosen set catalog is sent
  assert.ok(joined.includes('pirate-deck'));
});

test('planScene escalates maxTokens on truncated output and falls back cleanly on truncated x3 or empty model error', async () => {
  const draft = makeDraft(1);
  const tl = buildTimeline(draft.timing, draft.analysis, draft.analysis.scenes, {
    speechStart: 0,
    speechEnd: 6,
    voiceDurationSec: 6,
  });

  // Case 1: truncated once -> retries with allowTruncated:false and maxTokens:9000 -> succeeds
  const seenTokens = [];
  const seenAllowTruncated = [];
  const repaired = await planScene({
    client: {
      providerId: 'openrouter',
      async chat(req) {
        seenTokens.push(req.maxTokens);
        seenAllowTruncated.push(req.allowTruncated);
        if (seenTokens.length === 1) {
          throw new LlmError('truncated', 'Response hit max tokens');
        }
        return { content: validDirectorJson(3), model: 'think-model', latencyMs: 5 };
      },
    },
    model: 'think-model',
    timelineScene: tl.scenes[0],
    sceneIndex: 0,
    allScenes: draft.analysis.scenes,
    analysis: draft.analysis,
    timing: draft.timing,
    characters: draft.analysis.characters,
    timeline: tl,
    language: 'en',
  });
  assert.deepEqual(seenTokens, [6000, 9000]);
  assert.deepEqual(seenAllowTruncated, [false, false]);
  assert.equal(repaired.status, 'ready');

  // Case 2: truncated x3 -> escalates 6000 -> 9000 -> 12000, then falls back to basic with cut-short message
  const truncTokens = [];
  const truncFallback = await planScene({
    client: {
      async chat(req) {
        truncTokens.push(req.maxTokens);
        throw new LlmError('truncated', 'Cut off again');
      },
    },
    model: 'think-model',
    timelineScene: tl.scenes[0],
    sceneIndex: 0,
    allScenes: draft.analysis.scenes,
    analysis: draft.analysis,
    timing: draft.timing,
    characters: draft.analysis.characters,
    timeline: tl,
    language: 'en',
  });
  assert.deepEqual(truncTokens, [6000, 9000, 12000]);
  assert.equal(truncFallback.status, 'basic');
  assert.equal(truncFallback.issues?.[0], 'The AI plan was cut short — used a basic camera plan');

  // Case 3: statusless LlmError('model') (empty output) retries & falls back to basic
  let emptyCalls = 0;
  const emptyFallback = await planScene({
    client: {
      async chat() {
        emptyCalls += 1;
        throw new LlmError('model', 'Empty content');
      },
    },
    model: 'think-model',
    timelineScene: tl.scenes[0],
    sceneIndex: 0,
    allScenes: draft.analysis.scenes,
    analysis: draft.analysis,
    timing: draft.timing,
    characters: draft.analysis.characters,
    timeline: tl,
    language: 'en',
  });
  assert.equal(emptyCalls, 3);
  assert.equal(emptyFallback.status, 'basic');

  // Case 4: HTTP statusful LlmError('model', ..., 404) throws immediately
  let statusCalls = 0;
  await assert.rejects(
    () =>
      planScene({
        client: {
          async chat() {
            statusCalls += 1;
            throw new LlmError('model', 'Model not found', 404);
          },
        },
        model: 'bad-model',
        timelineScene: tl.scenes[0],
        sceneIndex: 0,
        allScenes: draft.analysis.scenes,
        analysis: draft.analysis,
        timing: draft.timing,
        characters: draft.analysis.characters,
        timeline: tl,
        language: 'en',
      }),
    (err) => err instanceof LlmError && err.kind === 'model' && err.status === 404
  );
  assert.equal(statusCalls, 1);
});

test('planAll preserves edited basic scenes on resume and handles oversized or unmatched scenes as error', async () => {
  const draft = makeDraft(2);
  const firstRun = await planAll({
    draft,
    model: 'm1',
    basicOnly: true,
  });
  // Mark scene 1 as basic + edited
  const existingPlan = {
    ...firstRun,
    edited: true,
    scenes: firstRun.scenes.map((sc, i) => (i === 0 ? { ...sc, edited: true } : sc)),
  };

  let calledFor = 0;
  const resumed = await planAll({
    draft,
    model: 'm1',
    existingPlan,
    client: {
      async chat() {
        calledFor += 1;
        return { content: validDirectorJson(3), model: 'm1', latencyMs: 5 };
      },
    },
  });
  assert.equal(calledFor, 1); // only scene 2 re-planned
  assert.equal(resumed.scenes[0].status, 'basic');
  assert.equal(resumed.scenes[0].edited, true);
  assert.equal(resumed.scenes[1].status, 'ready');

  // Oversized scene (>30 s) returns error instead of clamping/crashing
  const tl = buildTimeline(draft.timing, draft.analysis, draft.analysis.scenes, {
    speechStart: 0,
    speechEnd: 12,
    voiceDurationSec: 12,
  });
  const oversized = await planScene({
    timelineScene: { ...tl.scenes[0], start: 0, end: 31, seconds: 31 },
    sceneIndex: 0,
    allScenes: draft.analysis.scenes,
    analysis: draft.analysis,
    timing: draft.timing,
    characters: draft.analysis.characters,
    timeline: tl,
    language: 'en',
  });
  assert.equal(oversized.status, 'error');
  assert.equal(oversized.issues?.[0], 'Scene too long — split your script');

  // Unmatched sentenceIds never leak all sentences and yield an error scene
  const unmatchedScene = { ...tl.scenes[0], sentenceIds: ['missing-id'] };
  assert.deepEqual(sentencesForTimelineScene(draft.timing, unmatchedScene), []);
  const unmatched = await planScene({
    timelineScene: unmatchedScene,
    sceneIndex: 0,
    allScenes: draft.analysis.scenes,
    analysis: draft.analysis,
    timing: draft.timing,
    characters: draft.analysis.characters,
    timeline: tl,
    language: 'en',
  });
  assert.equal(unmatched.status, 'error');
  assert.match(unmatched.issues?.[0] ?? '', /No script lines matched/);
});

