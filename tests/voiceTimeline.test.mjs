import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  SYNC_TOLERANCE_SEC,
  VoiceTimelineSchema,
  alignScript,
  analyzeAudioPcm,
  analyzeVoice,
  buildScriptOnlyTimeline,
  computeTimelineHash,
  getSpeakingRateWordsPerSec,
  runSyncCheck,
  snapPlanScenesToTimeline,
  splitScriptIntoSentences,
} from '../lib/sync/voiceTimeline.ts';
import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import { runHeadlessCodeSmokeTest } from '../lib/codeVideo/headlessEvaluator.ts';
import {
  computeInputFingerprint,
  createInitialCheckpoint,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import {
  buildCodeWriterPrompts,
  buildDirectorPlanPrompts,
  runCodeToVideoEngine,
} from '../services/engine/codeGenerator.ts';

function compileRuntimeApi(timeline) {
  const ctx = {};
  vm.runInNewContext(
    `${SANDBOX_RUNTIME_API_SOURCE}\nthis.__api = createVideoRuntimeApi(${JSON.stringify(timeline ?? null)});`,
    ctx
  );
  return ctx.__api;
}

function fillSegment(buf, sampleRate, startSec, endSec, amp) {
  const s = Math.max(0, Math.floor(startSec * sampleRate));
  const e = Math.min(buf.length, Math.floor(endSec * sampleRate));
  for (let i = s; i < e; i++) {
    // Smooth sine tone with slight deterministic modulation so RMS matches amplitude reliably
    buf[i] += amp * Math.sin((2 * Math.PI * 220 * i) / sampleRate);
  }
}

test('1. analyzeAudioPcm & analyzeVoice detect 20ms windows, merge <180ms gaps, ignore <120ms bursts, and output pauses', () => {
  const sampleRate = 10000;
  const durationSec = 5.0;
  const samples = new Float32Array(sampleRate * durationSec);

  // Low noise floor across the clip (~0.002 RMS)
  for (let i = 0; i < samples.length; i++) {
    samples[i] = 0.002 * Math.sin((2 * Math.PI * 60 * i) / sampleRate);
  }

  // Speech segment 1: [0.30..1.40] with a tiny 100ms micro-pause [0.80..0.90] (<180ms -> MUST merge!)
  fillSegment(samples, sampleRate, 0.30, 0.80, 0.35);
  fillSegment(samples, sampleRate, 0.90, 1.40, 0.35);

  // Short click burst: [1.90..1.98] = 80ms (<120ms -> MUST ignore!)
  fillSegment(samples, sampleRate, 1.90, 1.98, 0.38);

  // Speech segment 2: [2.40..4.50]
  fillSegment(samples, sampleRate, 2.40, 4.50, 0.36);

  const analysis = analyzeAudioPcm(samples, sampleRate);
  assert.equal(analysis.duration, 5.0);
  assert.equal(analysis.segments.length, 2, `Expected 2 merged segments, got ${JSON.stringify(analysis.segments)}`);

  assert.ok(Math.abs(analysis.segments[0].start - 0.30) <= 0.04);
  assert.ok(Math.abs(analysis.segments[0].end - 1.40) <= 0.04);
  assert.ok(Math.abs(analysis.segments[1].start - 2.40) <= 0.04);
  assert.ok(Math.abs(analysis.segments[1].end - 4.50) <= 0.04);

  // Pauses should capture leading [0..0.3], internal [1.4..2.4], trailing [4.5..5.0]
  assert.ok(analysis.pauses.length >= 2);
  const internalPause = analysis.pauses.find((p) => p.start >= 1.3 && p.end <= 2.5);
  assert.ok(internalPause, 'Expected real internal pause around 1.4s..2.4s');

  // Stereo AudioBuffer wrapper mixes cleanly via analyzeVoice
  const fakeStereoBuffer = {
    sampleRate,
    length: samples.length,
    numberOfChannels: 2,
    getChannelData: () => samples,
  };
  const stereoAnalysis = analyzeVoice(fakeStereoBuffer);
  assert.equal(stereoAnalysis.segments.length, 2);
});

test('2. alignScript maps 1:1 at pause midpoints (high confidence), handles unequal counts with pause snap, zero gaps/overlaps', () => {
  const sentences3 = [
    'Solar power costs dropped fast.',
    'Battery storage doubled last year.',
    'Clean grids now lead new installs.',
  ];
  const segments3 = [
    { start: 0.2, end: 2.0 },
    { start: 2.6, end: 5.0 },
    { start: 5.6, end: 8.6 },
  ];

  const exactTl = alignScript(sentences3, segments3, 9.0);
  assert.equal(VoiceTimelineSchema.safeParse(exactTl).success, true);
  assert.equal(exactTl.source, 'voice');
  assert.equal(exactTl.sentences.length, 3);
  assert.equal(exactTl.sentences[0].start, 0);
  assert.equal(exactTl.sentences[0].end, 2.3); // midpoint of [2.0, 2.6]
  assert.equal(exactTl.sentences[1].start, 2.3);
  assert.equal(exactTl.sentences[1].end, 5.3); // midpoint of [5.0, 5.6]
  assert.equal(exactTl.sentences[2].start, 5.3);
  assert.equal(exactTl.sentences[2].end, 9.0);
  assert.ok(exactTl.sentences.every((s) => s.confidence === 'high'));
  assert.ok(exactTl.sentences.every((s) => (s.words?.length ?? 0) > 0 && s.words.every((w) => w.approximate === true)));

  // Unequal count (4 sentences, 2 large acoustic segments separated by pause at 4.0..4.6 -> mid 4.3)
  const sentences4 = [
    'First beat starts quickly.',
    'Second beat builds context.',
    'Third beat shows the proof.',
    'Final beat closes cleanly.',
  ];
  const segments2 = [
    { start: 0.1, end: 4.0 },
    { start: 4.6, end: 8.8 },
  ];
  const unequalTl = alignScript(sentences4, segments2, 9.0);
  assert.equal(VoiceTimelineSchema.safeParse(unequalTl).success, true);
  assert.equal(unequalTl.sentences.length, 4);
  assert.equal(unequalTl.sentences[0].start, 0);
  assert.equal(unequalTl.sentences[3].end, 9.0);

  // Zero gaps and zero overlaps across [0, duration]
  for (let i = 1; i < unequalTl.sentences.length; i++) {
    assert.equal(unequalTl.sentences[i].start, unequalTl.sentences[i - 1].end);
    assert.ok(unequalTl.sentences[i].end > unequalTl.sentences[i].start);
  }
  // Cut 2 should snap cleanly near pause midpoint 4.3s
  assert.ok(Math.abs(unequalTl.sentences[1].end - 4.3) <= 0.15);
});

test('3. buildScriptOnlyTimeline splits Bengali and English cleanly, uses distinct speaking rates, covers [0, duration]', () => {
  assert.ok(getSpeakingRateWordsPerSec('bn') < getSpeakingRateWordsPerSec('en'));

  const enParts = splitScriptIntoSentences('First point matters. Wait... Look at 12.5% growth! Ready?');
  assert.equal(enParts.length, 4);

  const bnParts = splitScriptIntoSentences('সূর্যের আলো শক্তি দেয়। বাতাস ও পানি পরিষ্কার শক্তি তৈরি করে।');
  assert.equal(bnParts.length, 2);

  const bnTl = buildScriptOnlyTimeline({
    sentences: bnParts,
    language: 'bn',
  });
  const enTl = buildScriptOnlyTimeline({
    sentences: [
      'Sunlight gives clean energy.',
      'Wind and water produce steady renewable electricity today.',
    ],
    language: 'en',
  });

  assert.equal(bnTl.source, 'script');
  assert.equal(bnTl.sentences[0].start, 0);
  assert.equal(bnTl.sentences[bnTl.sentences.length - 1].end, bnTl.duration);
  assert.equal(enTl.sentences[0].start, 0);
  assert.equal(enTl.sentences[enTl.sentences.length - 1].end, enTl.duration);

  // Same word count spoken in Bengali should naturally estimate slower than English
  const equalWordsBn = buildScriptOnlyTimeline({
    text: 'এক দুই তিন চার পাঁচ ছয়। সাত আট নয় দশ এগারো বারো।',
    language: 'bn',
  });
  const equalWordsEn = buildScriptOnlyTimeline({
    text: 'One two three four five six. Seven eight nine ten eleven twelve.',
    language: 'en',
  });
  assert.ok(equalWordsBn.duration > equalWordsEn.duration);
});

test('4. snapPlanScenesToTimeline rejects >150ms boundary drift and snaps cleanly so runSyncCheck passes', () => {
  const tl = alignScript(
    ['Hook line.', 'Middle reveal.', 'Ending payoff.'],
    [
      { start: 0.1, end: 2.8 },
      { start: 3.2, end: 6.4 },
      { start: 6.8, end: 9.8 },
    ],
    10.0
  );
  // Boundaries are [0, 3.0, 6.6, 10.0]

  const driftedScenes = [
    { id: 's1', label: 'Hook', start: 0, end: 3.8 }, // 800ms drift!
    { id: 's2', label: 'Middle', start: 3.8, end: 6.0 }, // 600ms drift!
    { id: 's3', label: 'End', start: 6.0, end: 9.5 }, // 500ms total drift!
  ];

  const badCheck = runSyncCheck({ timeline: tl, scenes: driftedScenes, voiceDurationSec: 10.0 });
  assert.equal(badCheck.pass, false);
  assert.ok(badCheck.maxBoundaryDriftSec > SYNC_TOLERANCE_SEC);
  assert.ok(badCheck.violations.length >= 2);

  const snapped = snapPlanScenesToTimeline({
    scenes: driftedScenes,
    timeline: tl,
  });
  assert.ok(snapped.rejectedBoundaries >= 2);
  assert.ok(snapped.snappedCount >= 1);
  assert.equal(snapped.scenes[0].start, 0);
  assert.equal(snapped.scenes[0].end, 3.0);
  assert.equal(snapped.scenes[1].start, 3.0);
  assert.equal(snapped.scenes[1].end, 6.6);
  assert.equal(snapped.scenes[2].start, 6.6);
  assert.equal(snapped.scenes[2].end, 10.0);
  assert.equal(snapped.syncCheck.pass, true);
  assert.ok(snapped.syncCheck.maxBoundaryDriftSec <= SYNC_TOLERANCE_SEC);

  const okCheck = runSyncCheck({ timeline: tl, scenes: snapped.scenes, voiceDurationSec: 10.0 });
  assert.equal(okCheck.pass, true);
});

test('5. api.timeline is frozen read-only in sandbox runtime and works in headless smoke tests', () => {
  const tl = {
    schemaVersion: 1,
    duration: 9.0,
    source: 'voice',
    sentences: [
      {
        index: 0,
        text: 'First sentence.',
        start: 0,
        end: 3.0,
        confidence: 'high',
        words: [
          { text: 'First', start: 0, end: 1.2, approximate: true },
          { text: 'sentence.', start: 1.2, end: 3.0, approximate: true },
        ],
      },
      {
        index: 1,
        text: 'Second sentence.',
        start: 3.0,
        end: 9.0,
        confidence: 'high',
        words: [
          { text: 'Second', start: 3.0, end: 5.5, approximate: true },
          { text: 'sentence.', start: 5.5, end: 9.0, approximate: true },
        ],
      },
    ],
    pauses: [{ start: 2.8, end: 3.2 }],
  };

  const api = compileRuntimeApi(tl);
  assert.equal(Object.isFrozen(api.timeline), true);
  assert.equal(Object.isFrozen(api.timeline.sentences), true);
  assert.equal(Object.isFrozen(api.timeline.sentences[0]), true);
  assert.equal(Object.isFrozen(api.timeline.sentences[0].words), true);
  assert.equal(api.timeline.sentences.length, 2);

  assert.throws(() => {
    'use strict';
    api.timeline.sentences = [];
  }, TypeError);

  assert.equal(api.timeline.at(-0.01), null);
  assert.equal(api.timeline.at(-5), null);
  assert.equal(api.timeline.at(NaN), null);
  assert.equal(api.timeline.at(Infinity), null);

  const sStart = api.timeline.at(0);
  assert.equal(sStart.index, 0);
  assert.equal(sStart.progress, 0);

  const s0 = api.timeline.at(1.5);
  assert.equal(s0.index, 0);
  assert.equal(s0.text, 'First sentence.');
  assert.ok(Math.abs(s0.progress - 0.5) < 1e-4);

  const sBoundary = api.timeline.at(3.0);
  assert.equal(sBoundary.index, 1);
  assert.equal(sBoundary.text, 'Second sentence.');

  const s1 = api.timeline.at(6.0);
  assert.equal(s1.index, 1);
  assert.ok(Math.abs(s1.progress - 0.5) < 1e-4);

  assert.notEqual(api.timeline.at(8.999), null);
  assert.equal(api.timeline.at(9.0), null);
  assert.equal(api.timeline.at(9.5), null);

  assert.equal(api.timeline.nextCut(0.5), 3.0);
  assert.equal(api.timeline.nextCut(3.5), 9.0);
  assert.equal(api.timeline.nextCut(9.0), null);

  assert.equal(api.timeline.isPause(3.0), true);
  assert.equal(api.timeline.isPause(1.0), false);

  // Safe empty fallback when timeline is absent
  const emptyApi = compileRuntimeApi(null);
  assert.equal(Array.from(emptyApi.timeline.sentences).length, 0);
  assert.equal(emptyApi.timeline.at(1.0), null);
  assert.equal(emptyApi.timeline.nextCut(1.0), null);
  assert.equal(emptyApi.timeline.isPause(1.0), false);

  // Headless evaluator receives timeline into renderFrame(ctx, state, api)
  const smoke = runHeadlessCodeSmokeTest({
    code: `
function renderFrame(ctx, state, api) {
  ctx.fillStyle = '#090d1a';
  ctx.fillRect(0, 0, state.width, state.height);
  const cur = api.timeline.at(state.t);
  const nxt = api.timeline.nextCut(state.t);
  if (!cur || (state.t < 8.9 && nxt === null)) {
    throw new Error('api.timeline missing inside headless evaluator');
  }
  const safe = api.getSafeRect(state);
  api.drawTextInRect(ctx, cur.text, safe, { fontSize: 28, color: '#f8fafc', language: 'en' });
}
`,
    meta: {
      title: 'Timeline Smoke',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 30,
      totalDuration: 9,
      language: 'en',
      timeline: tl,
    },
    sceneMidpoints: [1.5, 6.0],
    transitionSamples: [0, 2.95, 3.05, 8.95],
  });
  assert.equal(smoke.ok, true, `Smoke errors: ${smoke.errors.join('; ')}`);
});

test('6. Checkpoint timelineHash invalidates on voice change (backward compatible without it) and engine snaps & attaches timeline', async () => {
  const tl1 = buildScriptOnlyTimeline({
    text: 'Hook line arrives. Reveal follows.',
    language: 'en',
    targetDuration: 12,
  });
  const tl2 = buildScriptOnlyTimeline({
    text: 'Hook line arrives. Reveal follows.',
    language: 'en',
    targetDuration: 18,
  });

  const baseInput = {
    title: 'Sync Demo',
    inputMode: 'script',
    activeRawText: 'Hook line arrives. Reveal follows.',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
    styleId: 'auto',
  };

  // Backward compatibility: omitting timelineHash produces identical fingerprint with or without undefined
  assert.equal(
    computeInputFingerprint(baseInput),
    computeInputFingerprint({ ...baseInput, timelineHash: undefined })
  );

  const h1 = computeTimelineHash(tl1);
  const h2 = computeTimelineHash(tl2);
  assert.notEqual(h1, h2);

  const cp = createInitialCheckpoint({
    projectId: 'proj-sync-1',
    fingerprintInput: { ...baseInput, timelineHash: h1 },
  });
  const sameCheck = validateCheckpointCompatibility(cp, {
    ...baseInput,
    projectId: 'proj-sync-1',
    timelineHash: h1,
  });
  assert.equal(sameCheck.compatible, true);

  const changedCheck = validateCheckpointCompatibility(cp, {
    ...baseInput,
    projectId: 'proj-sync-1',
    timelineHash: h2,
  });
  assert.equal(changedCheck.compatible, false);

  // Prompt exposure + engine snapping
  const analysis = analyzeEngineInput({
    title: 'Sync Demo',
    mode: 'script',
    inputMode: 'script',
    promptText: '',
    scriptText: 'Hook line arrives. Reveal follows.',
    duration: '15s',
  });
  const voiceTl = alignScript(
    ['Hook line arrives.', 'Reveal follows.'],
    [
      { start: 0.1, end: 4.1 },
      { start: 4.5, end: 9.8 },
    ],
    10.0
  );
  // Boundary between sentence 0 and 1 is 4.3s; total duration is 10.0s

  const planPrompts = buildDirectorPlanPrompts({
    title: 'Sync Demo',
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    hasUploadedImage: false,
    timeline: voiceTl,
  });
  assert.ok(planPrompts.prompt.includes('VOICE/SCRIPT TIMELINE'));
  assert.ok(planPrompts.prompt.includes('SYNC_CONTRACT.md'));

  const writerPrompts = buildCodeWriterPrompts({
    plan: {
      title: 'Sync Demo',
      language: 'en',
      totalDuration: 10,
      palette: ['#090d1a', '#162038', '#f5c451', '#38bdf8', '#f8fafc', '#94a3b8'],
      fontFamily: 'Inter',
      visualStyle: 'Clean motion',
      scenes: [
        { id: 's1', label: 'Hook', start: 0, end: 4.3, visualConcept: 'A', primaryText: 'Hook', secondaryText: '', motif: 'ring', transition: 'cut' },
        { id: 's2', label: 'Reveal', start: 4.3, end: 10, visualConcept: 'B', primaryText: 'Reveal', secondaryText: '', motif: 'orb', transition: 'cut' },
      ],
      timeline: voiceTl,
    },
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    fps: 30,
    hasUploadedImage: false,
  });
  assert.ok(writerPrompts.systemInstruction.includes('api.timeline'));
  assert.ok(writerPrompts.prompt.includes('Voice/Script Timeline Contract'));

  const engineRes = await runCodeToVideoEngine(
    {
      title: 'Sync Demo',
      mode: 'script',
      inputMode: 'script',
      promptText: '',
      scriptText: 'Hook line arrives. Reveal follows.',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      timeline: voiceTl,
      transport: async (prompt) => {
        if (prompt.includes('Return JSON with keys:')) {
          // Deliberately emit drifted scene boundaries (5.4s instead of 4.3s)
          return {
            text: JSON.stringify({
              title: 'Sync Demo',
              language: 'en',
              totalDuration: 10,
              scenes: [
                { id: 's1', label: 'Hook', start: 0, end: 5.4, beat: 'hook', shot: { size: 'wide', move: 'push-in' }, mood: 'night', visualConcept: 'A', primaryText: 'Hook line arrives', secondaryText: '', motif: 'ring', transition: 'cut' },
                { id: 's2', label: 'Reveal', start: 5.4, end: 10, beat: 'reveal', shot: { size: 'close', move: 'creep' }, mood: 'golden', visualConcept: 'B', primaryText: 'Reveal follows', secondaryText: '', motif: 'orb', transition: 'dip-to-black' },
              ],
            }),
            modelUsed: 'gemini-2.5-flash',
            finishReason: 'STOP',
            attempts: 1,
          };
        }
        return {
          text: `function renderFrame(ctx, state, api) {
  ctx.fillStyle = '#090d1a';
  ctx.fillRect(0, 0, state.width, state.height);
  api.transition(ctx, state, state.t, 0, 4.3, 'cut', 'cut', function(info) {
    api.shot(ctx, state, info.localT, info.duration, { size: 'wide', move: 'push-in', focus: { x: 0.5, y: 0.5 } }, function() {
      const m = api.light.mood('night');
      api.drawGlowOrb(ctx, state.width * 0.5, state.height * 0.45, 90, m.accent, 0.5);
    });
    const safe = api.getSafeRect(state);
    const cur = api.timeline.at(state.t);
    api.drawTextInRect(ctx, cur ? cur.text : 'Hook line arrives', safe, { fontSize: 30, color: '#f8fafc', language: 'en' });
  });
  api.transition(ctx, state, state.t, 4.3, 10, 'cut', 'dip-to-black', function(info) {
    api.shot(ctx, state, info.localT, info.duration, { size: 'close', move: 'creep', focus: { x: 0.5, y: 0.5 } }, function() {
      const m = api.light.mood('golden');
      api.drawGlowOrb(ctx, state.width * 0.5, state.height * 0.5, 110, m.accent, 0.55);
    });
    const safe = api.getSafeRect(state);
    const cur = api.timeline.at(state.t);
    api.drawTextInRect(ctx, cur ? cur.text : 'Reveal follows', safe, { fontSize: 30, color: '#f8fafc', language: 'en' });
  });
}`,
          modelUsed: 'gemini-2.5-flash',
          finishReason: 'STOP',
          attempts: 1,
        };
      },
    },
    { qualityMode: 'fast', fps: 30 }
  );

  assert.equal(engineRes.plan.targetDuration, 10);
  const snappedScenes = engineRes.checkpoint?.stages?.plan?.output?.creativePlan?.scenes;
  assert.ok(Array.isArray(snappedScenes) && snappedScenes.length === 2);
  assert.equal(snappedScenes[0].end, 4.3);
  assert.equal(snappedScenes[1].start, 4.3);
  assert.equal(snappedScenes[1].end, 10);
  assert.equal(engineRes.videoCode.meta.totalDuration, 10);
  assert.equal(engineRes.videoCode.meta.timeline?.sentences.length, 2);

  const postSync = runSyncCheck({
    timeline: voiceTl,
    scenes: snappedScenes,
    voiceDurationSec: 10.0,
  });
  assert.equal(postSync.pass, true);
  assert.ok(postSync.maxBoundaryDriftSec <= SYNC_TOLERANCE_SEC);
});
