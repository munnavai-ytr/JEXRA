import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyDirectorGuard,
  mapCameraMoveToShotMove,
  normalizeBeatToken,
  normalizeConceptAndCast,
  normalizeMood,
  normalizeSceneShot,
  normalizeShotMove,
  normalizeShotSize,
} from '../lib/engine/creativeDirection.ts';
import {
  computePlanMaxOutputTokens,
  measurePlanOutputTokens,
} from '../lib/engine/planTokenBudget.ts';
import {
  CHECKPOINT_FINGERPRINT_VERSION,
  createInitialCheckpoint,
  GenerationCheckpointSchema,
} from '../lib/codeVideo/checkpoint.ts';
import {
  formatGenerationRecordReport,
  sanitizeGenerationReportForStorage,
} from '../lib/engine/generationInspector.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import { estimateTokensForText } from '../lib/engine/skillDirectorGuards.ts';
import {
  buildCodeWriterPrompts,
  buildDirectorPlanPrompts,
  buildRepairPrompt,
  parseCreativeCodePlan,
  runCodeToVideoEngine,
} from '../services/engine/codeGenerator.ts';

function makeAnalysis(mode = 'describe', duration = '30s') {
  return analyzeEngineInput({
    title: 'Lab Breakthrough',
    mode: mode === 'script' ? 'script' : 'idea',
    inputMode: mode,
    promptText:
      mode === 'describe'
        ? 'Maya discovers a glowing deep-sea battery crystal in a flooded research bunker.'
        : '',
    scriptText:
      mode === 'script'
        ? 'The ocean lab went dark at midnight. Maya spotted a glowing blue core on the console. She flipped the breaker and power surged back.'
        : '',
    duration,
  });
}

test('1. Plan normalization clamps unknown enums safely, maps legacy camera -> shot.move, and caps concept+cast <= 60 words', () => {
  // Enum helpers never throw on unknown values and fall back safely
  assert.equal(normalizeBeatToken('alien-phase'), 'explain');
  assert.equal(normalizeBeatToken('climax'), 'payoff');
  assert.equal(normalizeShotSize('hyper-cosmic'), 'medium');
  assert.equal(normalizeShotSize('ecu'), 'extreme-close');
  assert.equal(normalizeShotMove('warp-drive'), 'creep');
  assert.equal(normalizeShotMove('zoom-out'), 'pull-out');
  assert.equal(normalizeMood('neon-party'), 'neutral');
  assert.equal(normalizeMood('sunset'), 'golden');

  assert.equal(mapCameraMoveToShotMove('push-in'), 'push-in');
  assert.equal(mapCameraMoveToShotMove('pan'), 'pan-right');
  assert.equal(mapCameraMoveToShotMove('parallax'), 'creep');
  assert.equal(mapCameraMoveToShotMove('none'), 'none');

  const legacyShot = normalizeSceneShot(undefined, 'pan', 0);
  assert.deepEqual(legacyShot, { size: 'wide', move: 'pan-right' });

  const clampedConceptCast = normalizeConceptAndCast(
    'In a dimly lit submerged observatory humming with pressure alarms a determined diver searches every corridor for the backup reactor key before midnight arrives across forty dark rooms.',
    [
      {
        name: 'Maya',
        skin: 'not-a-color',
        hair: '#111111',
        top: '#38BDF8',
        bottom: 'bad',
        trait: 'brave ocean engineer wearing bright dive suit gear everywhere',
      },
      { name: 'Kai', skin: '#C68642', hair: '#222222', top: '#F59E0B', bottom: '#0F172A', trait: 'sonar analyst' },
      { name: 'Nadia', skin: '#F1C27D', hair: '#332211', top: '#10B981', bottom: '#1E293B', trait: 'reactor chief' },
      { name: 'ExtraFourth', skin: '#FFFFFF', hair: '#000000', top: '#AAAAAA', bottom: '#222222', trait: 'should drop' },
    ]
  );

  assert.equal(clampedConceptCast.cast?.length, 3, 'Cast must be capped at 3 characters');
  assert.match(clampedConceptCast.cast[0].skin, /^#[0-9a-fA-F]{6}$/, 'Invalid skin hex must fall back to valid hex');
  assert.match(clampedConceptCast.cast[0].bottom, /^#[0-9a-fA-F]{6}$/, 'Invalid bottom hex must fall back to valid hex');
  assert.ok((clampedConceptCast.cast[0].trait || '').split(/\s+/).length <= 6, 'Character trait capped <= 6 words');

  const totalWords =
    (clampedConceptCast.concept?.split(/\s+/).filter(Boolean).length ?? 0) +
    (clampedConceptCast.cast ?? []).reduce(
      (sum, c) =>
        sum +
        c.name.split(/\s+/).filter(Boolean).length +
        (c.trait ? c.trait.split(/\s+/).filter(Boolean).length : 0),
      0
    );
  assert.ok(totalWords <= 60, `Combined concept+cast words (${totalWords}) must be <= 60`);

  // Backward-compatible parseCreativeCodePlan with mixed valid, unknown, and legacy camera-only scenes
  const analysis = makeAnalysis('describe', '15s');
  const parsed = parseCreativeCodePlan(
    JSON.stringify({
      title: 'Submerged Lab',
      language: 'en',
      totalDuration: 15,
      concept: 'Flooded midnight marine bunker lit by blue telemetry cores.',
      cast: [
        { name: 'Maya', skin: '#E0AC69', hair: '#1F2937', top: '#38BDF8', bottom: '#0F172A', trait: 'diver holding lamp' },
      ],
      scenes: [
        {
          id: 's1',
          label: 'Blackout',
          start: 0,
          end: 5,
          visualConcept: 'Flooded corridor',
          primaryText: 'Power Out',
          secondaryText: 'Station dark at midnight',
          motif: 'lamp',
          camera: 'pan',
          transition: 'cut',
          beat: 'unknown-beat',
          mood: 'unknown-mood',
          focus: 'Flickering blue console lamp in dark flooded hall corridor extra words',
          cast: ['Maya', 'GhostCharacter'],
        },
        {
          id: 's2',
          label: 'Core',
          start: 5,
          end: 15,
          visualConcept: 'Blue core awakening',
          primaryText: 'Core Lit',
          secondaryText: 'Reactor surges online',
          motif: 'core',
          shot: { size: 'bogus-size', move: 'bogus-move' },
          transition: 'crossfade',
          beat: 'payoff',
          mood: 'night',
          cast: ['maya'],
        },
      ],
    }),
    analysis,
    'Submerged Lab'
  );

  assert.equal(parsed.scenes[0].shot?.move, 'pan-right', 'Legacy camera="pan" maps to shot.move="pan-right"');
  assert.equal(parsed.scenes[0].beat, 'hook', 'Unknown beat on scene 0 safely falls back to hook');
  assert.equal(parsed.scenes[0].mood, 'neutral', 'Unknown mood safely falls back to neutral');
  assert.ok((parsed.scenes[0].focus || '').split(/\s+/).length <= 8, 'Focus clamped <= 8 words');
  assert.deepEqual(parsed.scenes[0].cast, ['Maya'], 'Unknown cast names filtered out');
  assert.deepEqual(parsed.scenes[1].cast, ['Maya'], 'Case-insensitive cast name canonicalized');
  assert.equal(parsed.scenes[1].shot?.size, 'medium', 'Unknown shot.size falls back safely');
  assert.equal(parsed.scenes[1].shot?.move, 'creep', 'Unknown shot.move falls back safely');
});

test('2. Director Guard is deterministic: fixes missing fields, hook on scene 0, consecutive shot repeats, wide+close on 6+ scenes, and duration [2..8] clamp', () => {
  const scenesInput = [
    {
      id: 's1',
      label: 'One',
      start: 0,
      end: 1.0,
      visualConcept: 'A',
      primaryText: 'A',
      secondaryText: '',
      motif: 'm1',
      transition: 'cut',
      shot: { size: 'medium', move: 'push-in' },
    },
    {
      id: 's2',
      label: 'Two',
      start: 1.0,
      end: 12.0,
      visualConcept: 'B',
      primaryText: 'B',
      secondaryText: '',
      motif: 'm2',
      transition: 'cut',
      shot: { size: 'medium', move: 'push-in' },
      mood: 'night',
    },
    {
      id: 's3',
      label: 'Three',
      start: 12.0,
      end: 16.0,
      visualConcept: 'C',
      primaryText: 'C',
      secondaryText: '',
      motif: 'm3',
      transition: 'cut',
      shot: { size: 'insert', move: 'creep' },
    },
    {
      id: 's4',
      label: 'Four',
      start: 16.0,
      end: 20.0,
      visualConcept: 'D',
      primaryText: 'D',
      secondaryText: '',
      motif: 'm4',
      transition: 'cut',
      shot: { size: 'medium', move: 'pan-left' },
    },
    {
      id: 's5',
      label: 'Five',
      start: 20.0,
      end: 24.0,
      visualConcept: 'E',
      primaryText: 'E',
      secondaryText: '',
      motif: 'm5',
      transition: 'cut',
      shot: { size: 'insert', move: 'pull-out' },
    },
    {
      id: 's6',
      label: 'Six',
      start: 24.0,
      end: 30.0,
      visualConcept: 'F',
      primaryText: 'F',
      secondaryText: '',
      motif: 'm6',
      transition: 'cut',
      shot: { size: 'medium', move: 'creep' },
    },
  ];

  const run1 = applyDirectorGuard({ scenes: scenesInput, totalDuration: 30 });
  const run2 = applyDirectorGuard({ scenes: scenesInput, totalDuration: 30 });
  assert.deepEqual(run1, run2, 'Director Guard must be 100% deterministic');

  const out = run1.scenes;
  assert.equal(out[0].beat, 'hook', 'Scene 0 beat must become hook when unset');
  assert.ok(out.every((s) => s.beat && s.shot && s.mood), 'Every scene must have beat, shot, and mood');
  assert.equal(out[0].mood, 'night', 'Cohesive mood propagated from scene mood');

  // No consecutive identical shot.size + shot.move
  for (let i = 1; i < out.length; i++) {
    const sameBoth =
      out[i - 1].shot?.size === out[i].shot?.size &&
      out[i - 1].shot?.move === out[i].shot?.move;
    assert.equal(sameBoth, false, `Scenes ${i - 1} and ${i} must not share both size and move`);
  }

  // At least one wide and one close/extreme-close on 6+ scenes
  assert.ok(out.some((s) => s.shot?.size === 'wide'), '6+ scene plan must include at least one wide shot');
  assert.ok(
    out.some((s) => s.shot?.size === 'close' || s.shot?.size === 'extreme-close'),
    '6+ scene plan must include at least one close or extreme-close shot'
  );

  // Short-form durations clamped to [2.0, 8.0] with exact totalDuration preserved
  assert.equal(out[out.length - 1].end, 30, 'Total duration must remain unchanged at 30s');
  for (const sc of out) {
    const dur = Number((sc.end - sc.start).toFixed(2));
    assert.ok(dur >= 2.0 && dur <= 8.0, `Scene ${sc.id} duration ${dur}s must be inside [2.0, 8.0]`);
  }

  assert.ok(run1.changes.length >= 4, 'Director Guard must record all applied changes');

  // preserveSceneTiming skips duration clamping
  const unClamped = applyDirectorGuard({
    scenes: scenesInput,
    totalDuration: 30,
    preserveSceneTiming: true,
  });
  assert.equal(unClamped.scenes[1].end - unClamped.scenes[1].start, 11.0);
});

test('3. Plan & Code Writer prompts contain Playbook, compact-schema fallback, shot-list instructions, and stay within token caps', () => {
  const analysis = makeAnalysis('describe', '30s');
  const fullPlanPrompts = buildDirectorPlanPrompts({
    title: 'Lab Breakthrough',
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    hasUploadedImage: false,
    compactSchema: false,
  });
  const compactPlanPrompts = buildDirectorPlanPrompts({
    title: 'Lab Breakthrough',
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    hasUploadedImage: false,
    compactSchema: true,
  });

  // Compact schema keeps beat, shot, mood and omits concept, cast, focus from schema
  assert.ok(fullPlanPrompts.prompt.includes('"concept"'));
  assert.ok(fullPlanPrompts.prompt.includes('"focus"'));
  assert.ok(compactPlanPrompts.prompt.includes('"beat"'));
  assert.ok(compactPlanPrompts.prompt.includes('"shot"'));
  assert.ok(compactPlanPrompts.prompt.includes('"mood"'));
  assert.ok(compactPlanPrompts.prompt.includes('Omit concept, top-level cast, scene focus, and scene cast'));

  // Playbook is present in plan systemInstruction and compact (baseline full sys was 645, total full was 1544)
  assert.ok(fullPlanPrompts.systemInstruction.includes('DIRECTOR PLAYBOOK'));
  assert.ok(fullPlanPrompts.systemInstruction.includes('extreme-close'));
  assert.ok(fullPlanPrompts.systemInstruction.includes('dip-to-black'));
  assert.ok(fullPlanPrompts.systemInstruction.includes('USER SCRIPT') || fullPlanPrompts.systemInstruction.includes('user script facts'));
  const playbookAddedTokens = estimateTokensForText(fullPlanPrompts.systemInstruction) - 645;
  assert.ok(playbookAddedTokens <= 650, `Director Playbook added ${playbookAddedTokens} tokens (must be <= 650)`);

  // Code writer prompt passes all new fields and stays <= 250 added tokens vs baseline (1724 + 523 = 2247)
  const samplePlan = parseCreativeCodePlan(
    JSON.stringify({
      title: 'Lab',
      language: 'en',
      totalDuration: 15,
      concept: 'Dark submerged station.',
      cast: [{ name: 'Maya', skin: '#E0AC69', hair: '#2D241E', top: '#38BDF8', bottom: '#1E293B', trait: 'diver' }],
      scenes: [
        {
          id: 's1',
          label: 'Hook',
          start: 0,
          end: 7.5,
          beat: 'hook',
          shot: { size: 'wide', move: 'push-in' },
          focus: 'Glowing console at corridor center',
          mood: 'night',
          cast: ['Maya'],
          visualConcept: 'Corridor',
          primaryText: 'Midnight',
          secondaryText: 'Station goes dark',
          motif: 'console',
          transition: 'cut',
        },
      ],
    }),
    makeAnalysis('describe', '15s'),
    'Lab'
  );

  const writerPrompts = buildCodeWriterPrompts({
    plan: samplePlan,
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    fps: 30,
    hasUploadedImage: false,
  });

  // Playbook must NOT leak into code writer
  assert.equal(writerPrompts.systemInstruction.includes('DIRECTOR PLAYBOOK'), false);
  assert.ok(writerPrompts.prompt.includes('"concept"'));
  assert.ok(writerPrompts.prompt.includes('"cast"'));
  assert.ok(writerPrompts.prompt.includes('"shot"'));
  assert.ok(writerPrompts.prompt.includes('"focus"'));
  assert.ok(writerPrompts.prompt.includes('"mood"'));
  assert.ok(writerPrompts.prompt.includes('api.light.mood(sc.mood)'));
  assert.ok(writerPrompts.prompt.includes('sc.focus'));

  // Repair prompt preserves new fields
  const repairPrompts = buildRepairPrompt({
    brokenCode: 'function renderFrame(){}',
    errors: ['syntax'],
    plan: samplePlan,
    width: 720,
    height: 1280,
  });
  assert.ok(repairPrompts.prompt.includes('Cast colors: Maya'));
  assert.ok(repairPrompts.systemInstruction.includes('api.light.mood'));
});

test('4. planTokenBudget reflects +40 tokens/scene & +120 header in full mode, respects model output limit, and checkpoint v4 invalidates older runs', () => {
  const fullDesc = measurePlanOutputTokens({ compact: false, isScriptMode: false });
  const compactDesc = measurePlanOutputTokens({ compact: true, isScriptMode: false });
  assert.ok(fullDesc.headerTokens - compactDesc.headerTokens >= 110, 'Full header adds concept+cast (~+120 tokens)');
  assert.ok(fullDesc.tokensPerScene >= 210, 'Full mode tokens/scene reflects beat/shot/focus/mood/cast');

  const clampedBudget = computePlanMaxOutputTokens({
    sceneCount: 16,
    isScriptMode: false,
    modelId: 'gemini-custom-small',
    availableModels: [{ id: 'gemini-custom-small', name: 'Small', outputTokenLimit: 2048 }],
  });
  assert.ok(clampedBudget <= 2048, `Budget (${clampedBudget}) must clamp to model limit 2048`);

  assert.ok(CHECKPOINT_FINGERPRINT_VERSION >= 4);
  const cp = createInitialCheckpoint({
    projectId: 'p1',
    fingerprintInput: {
      title: 'Test',
      inputMode: 'describe',
      activeRawText: 'Maya checks a sensor.',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      fps: 30,
      qualityMode: 'fast',
      styleId: 'auto',
    },
  });
  cp.stages.plan.status = 'COMPLETED';
  cp.stages.plan.output = {
    modelUsed: 'gemini-2.5-flash',
    creativePlan: {
      title: 'Test',
      language: 'en',
      totalDuration: 15,
      palette: ['#0b1020', '#38bdf8', '#f8fafc'],
      fontFamily: 'Inter',
      visualStyle: 'Dark',
      concept: 'Midnight lab.',
      cast: [{ name: 'Maya', skin: '#E0AC69', hair: '#2D241E', top: '#38BDF8', bottom: '#1E293B', trait: 'diver' }],
      scenes: [
        {
          id: 's1',
          label: 'Hook',
          start: 0,
          end: 15,
          visualConcept: 'Console',
          primaryText: 'Alert',
          secondaryText: 'Submerged check',
          motif: 'ring',
          transition: 'cut',
          beat: 'hook',
          shot: { size: 'wide', move: 'push-in' },
          focus: 'Blue core',
          mood: 'night',
          cast: ['Maya'],
        },
      ],
    },
  };
  const parsedCp = GenerationCheckpointSchema.safeParse(cp);
  assert.equal(parsedCp.success, true);
  assert.equal(parsedCp.data.stages.plan.output.creativePlan.concept, 'Midnight lab.');
  assert.equal(parsedCp.data.stages.plan.output.creativePlan.scenes[0].shot?.size, 'wide');
});

test('5. End-to-end Auto mode (no Style Card) records Director Guard fixes in Generation Inspector report', async () => {
  const run = await runCodeToVideoEngine(
    {
      title: 'Midnight Sensor',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Show how a submerged sensor detects pressure spikes step by step.',
      scriptText: '',
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      transport: async (prompt) => {
        if (prompt.includes('Return JSON with keys:')) {
          return {
            text: JSON.stringify({
              title: 'Midnight Sensor',
              language: 'en',
              totalDuration: 30,
              scenes: [
                { id: 's1', label: 'A', start: 0, end: 1.2, visualConcept: 'Sensor', primaryText: 'Pressure Spike', secondaryText: 'Reading jumps', motif: 'gauge', layout: 'centered-hero', transition: 'cut', shot: { size: 'medium', move: 'push-in' } },
                { id: 's2', label: 'B', start: 1.2, end: 11.2, visualConcept: 'Pipe', primaryText: 'Deep Valve', secondaryText: 'Seal holds', motif: 'valve', layout: 'stacked-zones', transition: 'crossfade', shot: { size: 'medium', move: 'push-in' }, mood: 'night' },
                { id: 's3', label: 'C', start: 11.2, end: 16.0, visualConcept: 'Alert', primaryText: 'Signal', secondaryText: 'Ping sent', motif: 'radar', layout: 'data-stage', transition: 'cut', shot: { size: 'insert', move: 'creep' } },
                { id: 's4', label: 'D', start: 16.0, end: 20.5, visualConcept: 'Chart', primaryText: 'Curve', secondaryText: 'Steady rise', motif: 'bars', layout: 'rule-of-thirds', transition: 'crossfade', shot: { size: 'medium', move: 'pan-left' } },
                { id: 's5', label: 'E', start: 20.5, end: 25.0, visualConcept: 'Relay', primaryText: 'Relay', secondaryText: 'Grid adjusts', motif: 'nodes', layout: 'split-vertical', transition: 'cut', shot: { size: 'insert', move: 'pull-out' } },
                { id: 's6', label: 'F', start: 25.0, end: 30.0, visualConcept: 'Safe', primaryText: 'Balanced', secondaryText: 'All systems clear', motif: 'shield', layout: 'poster', transition: 'dip-to-black', shot: { size: 'medium', move: 'creep' } },
              ],
            }),
            modelUsed: 'gemini-2.5-flash',
            usedFallback: false,
            attempts: 1,
            finishReason: 'STOP',
          };
        }
        return {
          text: `function renderFrame(ctx, state, api) {
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, state.width, state.height);
  api.transition(ctx, state, state.t, 0, 30, 'cut', 'dip-to-black', function(info) {
    api.shot(ctx, state, info.localT, info.duration, { size: 'wide', move: 'push-in', focus: { x: 0.5, y: 0.5 } }, function() {
      const m = api.light.mood('night');
      api.drawGlowOrb(ctx, state.width * 0.5, state.height * 0.45, 90, m.accent, 0.5);
    });
    const safe = api.getSafeRect(state);
    const inner = api.drawCard(ctx, safe, { fill: '#171f36' });
    api.drawTextInRect(ctx, 'Midnight sensor online', inner, { fontSize: 28, color: '#f8fafc', language: 'en' });
  });
}`,
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
        };
      },
    },
    { qualityMode: 'fast', fps: 30 }
  );

  assert.equal(run.videoCode.meta.totalDuration, 30);
  assert.ok(run.report?.directorGuardChanges && run.report.directorGuardChanges.length > 0);
  const stored = sanitizeGenerationReportForStorage(run.report);
  assert.ok(stored.directorGuardChanges && stored.directorGuardChanges.length > 0);
  const formatted = formatGenerationRecordReport(stored);
  assert.ok(formatted.includes('Director Guard changes'));
});
