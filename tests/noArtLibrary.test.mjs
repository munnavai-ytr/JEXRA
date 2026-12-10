import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  buildDirectorPlanPrompts,
  buildCodeWriterPrompts,
  parseCreativeCodePlan,
  runCodeToVideoEngine,
} from '../services/engine/codeGenerator.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import { buildSandboxIframeHtml } from '../lib/codeVideo/sandboxHtml.ts';
import { GeneratedVideoCodeSchema } from '../lib/codeVideo/types.ts';
import {
  CHECKPOINT_VERSION,
  CHECKPOINT_FINGERPRINT_VERSION,
  computeInputFingerprint,
  createInitialCheckpoint,
  createMemoryCheckpointStore,
  GenerationCheckpointSchema,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import { measurePlanOutputTokens } from '../lib/engine/planTokenBudget.ts';

const FORMER_CATALOG_IDS = [
  'fuel-pump',
  'shield-check',
  'terminal-window',
  'folder-repository',
  'warning-triangle',
  'coin-stack',
  'robot-ai',
  'document-report',
  'magnifying-glass',
  'motorcycle',
];

function makeSamplePlan(inputMode = 'describe') {
  const analysis = analyzeEngineInput({
    title: 'Pipeline',
    mode: inputMode === 'script' ? 'script' : 'idea',
    inputMode,
    promptText: inputMode === 'describe' ? 'Explain clean solar storage with live battery gauges.' : '',
    scriptText: inputMode === 'script' ? 'Solar cells capture light. Batteries store power for night use.' : '',
    duration: '15s',
  });
  return { analysis };
}

test('1. Planner and code-writer prompts contain NO catalog IDs, NO api.art, and include visual + Canvas 2D primitive instructions', () => {
  const { analysis: descAnalysis } = makeSamplePlan('describe');
  const { analysis: scriptAnalysis } = makeSamplePlan('script');

  const variants = [
    buildDirectorPlanPrompts({ title: 'Solar', analysis: descAnalysis, aspect: '9:16', width: 720, height: 1280, hasUploadedImage: false, compactSchema: false }),
    buildDirectorPlanPrompts({ title: 'Solar', analysis: descAnalysis, aspect: '9:16', width: 720, height: 1280, hasUploadedImage: false, compactSchema: true }),
    buildDirectorPlanPrompts({ title: 'Solar', analysis: scriptAnalysis, aspect: '16:9', width: 1280, height: 720, hasUploadedImage: false, compactSchema: false }),
    buildDirectorPlanPrompts({ title: 'Solar', analysis: scriptAnalysis, aspect: '16:9', width: 1280, height: 720, hasUploadedImage: false, compactSchema: true }),
  ];

  for (const v of variants) {
    const combined = `${v.systemInstruction}\n${v.prompt}`;
    for (const id of FORMER_CATALOG_IDS) {
      assert.equal(combined.includes(id), false, `Planner prompt must not mention catalog id "${id}"`);
    }
    assert.equal(combined.includes('artId'), false, 'Planner prompt must not reference artId');
    assert.equal(combined.includes('Built-in Vector'), false, 'Planner prompt must not include vector catalog section');
    assert.equal(combined.includes('needsArt'), false, 'Planner prompt must not mention needsArt');
    assert.ok(combined.includes('"visual"'), 'Planner prompt must include optional "visual" field');
  }

  const parsedPlan = parseCreativeCodePlan(
    JSON.stringify({
      title: 'Solar Storage',
      language: 'en',
      totalDuration: 15,
      palette: ['#0b1020', '#171f36', '#38bdf8', '#f59e0b', '#f8fafc', '#94a3b8'],
      fontFamily: 'Inter',
      visualStyle: 'Crisp dark editorial motion',
      scenes: [
        {
          id: 's1',
          label: 'Capture',
          start: 0,
          end: 7.5,
          narration: 'Panels convert light into steady energy.',
          visualConcept: 'Sunlight hitting solar array',
          primaryText: 'Sunlight Capture',
          secondaryText: 'Clean energy starts here',
          motif: 'solar-grid',
          transition: 'crossfade',
          visual: 'Glowing solar panel array receiving bright golden light rays across clear sky',
        },
        {
          id: 's2',
          label: 'Storage',
          start: 7.5,
          end: 15,
          narration: 'Batteries hold power overnight.',
          visualConcept: 'Battery charge indicator',
          primaryText: 'Night Storage',
          secondaryText: 'Steady overnight reserve',
          motif: 'battery-ring',
          transition: 'accent-wipe',
          art: [{ subject: 'battery', artId: 'battery', role: 'hero' }],
        },
      ],
    }),
    descAnalysis,
    'Solar Storage'
  );

  // Plan normalized cleanly: no scenes[].art, no customArtSpecs, visual capped <= 12 words
  assert.equal('customArtSpecs' in parsedPlan, false);
  assert.equal('art' in parsedPlan.scenes[0], false);
  assert.equal('art' in parsedPlan.scenes[1], false);
  assert.ok(parsedPlan.scenes[0].visual);
  assert.ok(parsedPlan.scenes[0].visual.split(/\s+/).length <= 12);

  const writerPrompts = buildCodeWriterPrompts({
    plan: parsedPlan,
    analysis: descAnalysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    fps: 30,
    hasUploadedImage: false,
  });
  const writerText = `${writerPrompts.systemInstruction}\n${writerPrompts.prompt}`;
  for (const id of FORMER_CATALOG_IDS) {
    assert.equal(writerText.includes(id), false, `Writer prompt must not mention catalog id "${id}"`);
  }
  assert.equal(writerText.includes('api.art'), false, 'Writer prompt must not mention api.art');
  assert.equal(writerText.includes('artId'), false, 'Writer prompt must not mention artId');
  assert.equal(writerText.includes('NEVER hand-draw'), false, 'Writer prompt must not forbid hand-drawing');
  assert.ok(
    writerText.includes('Canvas 2D primitives (paths, arcs, gradients, shadows)'),
    'Writer prompt must describe Canvas 2D primitives drawing'
  );
  assert.ok(
    writerText.includes('define each recurring object once as a function and reuse it so it looks the same across scenes'),
    'Writer prompt must instruct defining recurring objects once as reusable functions'
  );
  assert.ok(writerText.includes(parsedPlan.scenes[0].visual), 'Writer prompt JSON must forward scene visual description');
});

test('2. Plan token budget stays compact while accommodating directed shot-list fields (+40 tokens/scene)', () => {
  const compactDesc = measurePlanOutputTokens({ compact: true, isScriptMode: false });
  const fullDesc = measurePlanOutputTokens({ compact: false, isScriptMode: false });
  const compactScript = measurePlanOutputTokens({ compact: true, isScriptMode: true });
  const fullScript = measurePlanOutputTokens({ compact: false, isScriptMode: true });

  assert.ok(compactDesc.tokensPerScene <= 185, `compactDesc tokensPerScene=${compactDesc.tokensPerScene}`);
  assert.ok(fullDesc.tokensPerScene <= 230, `fullDesc tokensPerScene=${fullDesc.tokensPerScene}`);
  assert.ok(compactScript.tokensPerScene <= 172, `compactScript tokensPerScene=${compactScript.tokensPerScene}`);
  assert.ok(fullScript.tokensPerScene <= 218, `fullScript tokensPerScene=${fullScript.tokensPerScene}`);
  assert.ok(compactDesc.tokensPerScene < fullDesc.tokensPerScene);
  assert.ok(compactScript.tokensPerScene < fullScript.tokensPerScene);
});

test('3. Sandbox HTML & runtime API contain no api.art, while SandboxVideoHost wiring stays intact', () => {
  const html = buildSandboxIframeHtml();
  assert.equal(html.includes('api.art'), false, 'Sandbox HTML must not reference api.art');
  assert.equal(html.includes('createArtModule'), false, 'Sandbox HTML must not contain createArtModule');
  assert.equal(SANDBOX_RUNTIME_API_SOURCE.includes('api.art'), false, 'Runtime API must not define api.art');
  assert.equal(SANDBOX_RUNTIME_API_SOURCE.includes('createArtModule'), false);

  const previewSrc = fs.readFileSync(path.resolve(process.cwd(), 'components/preview/PreviewPlayer.tsx'), 'utf8');
  const exportSrc = fs.readFileSync(path.resolve(process.cwd(), 'services/mp4Exporter.ts'), 'utf8');
  const hostSrc = fs.readFileSync(path.resolve(process.cwd(), 'lib/codeVideo/sandboxHost.ts'), 'utf8');

  assert.match(previewSrc, /SandboxVideoHost/);
  assert.match(exportSrc, /SandboxVideoHost/);
  assert.match(hostSrc, /buildSandboxIframeHtml/);
});

test('4. Old saved projects and old checkpoints with art fields load without crashing, and bumped fingerprint prevents resuming with new prompts', async () => {
  const legacySavedVideo = GeneratedVideoCodeSchema.parse({
    version: 1,
    engine: 'canvas2d-code-v1',
    code: 'function renderFrame(ctx, state, api) { ctx.fillStyle="#0b1020"; ctx.fillRect(0,0,state.width,state.height); }',
    meta: {
      title: 'Legacy Project',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 30,
      totalDuration: 12,
      language: 'en',
      palette: ['#0b1020', '#38bdf8', '#f8fafc'],
      fontFamily: 'Inter',
      customArtSpecs: {
        'custom-turbine': {
          id: 'custom-turbine',
          subject: 'Wind turbine',
          layers: [{ path: 'M 10 10 L 90 90 Z', fill: '#38bdf8' }],
        },
      },
    },
    scenesSummary: [{ id: 's1', label: 'Intro', start: 0, end: 12 }],
  });
  assert.equal(legacySavedVideo.meta.title, 'Legacy Project');
  assert.equal('customArtSpecs' in legacySavedVideo.meta, false);

  const fpParams = {
    title: 'Solar Test',
    inputMode: 'describe',
    activeRawText: 'Explain solar panels cleanly.',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'best',
    skillId: null,
    skillContentHash: null,
    uploadedImageId: null,
  };

  assert.equal(CHECKPOINT_FINGERPRINT_VERSION >= 2, true);
  const currentFp = computeInputFingerprint(fpParams);
  const legacyCp = createInitialCheckpoint({
    projectId: 'proj-legacy',
    fingerprintInput: fpParams,
  });
  // Simulate an old v1 checkpoint with legacy art fields & an old v1 fingerprint hash
  legacyCp.version = CHECKPOINT_VERSION;
  legacyCp.inputFingerprint = '0000legacyv1fp00';
  legacyCp.status = 'FAILED';
  legacyCp.currentStage = 'build';
  const legacyAnalysis = analyzeEngineInput({
    title: fpParams.title,
    mode: 'idea',
    inputMode: 'describe',
    promptText: fpParams.activeRawText,
    scriptText: '',
    duration: '15s',
  });
  legacyCp.stages.understand = {
    status: 'COMPLETED',
    attempts: 1,
    output: {
      workingPrompt: fpParams.activeRawText,
      workingScript: '',
      workingUpload: '',
      skillDirectionNotes: '',
      analysis: legacyAnalysis,
    },
  };
  legacyCp.stages.plan = {
    status: 'COMPLETED',
    attempts: 1,
    output: {
      modelUsed: 'gemini-2.5-flash',
      creativePlan: {
        title: 'Solar Test',
        language: 'en',
        totalDuration: 15,
        palette: ['#0b1020', '#38bdf8', '#f8fafc'],
        fontFamily: 'Inter',
        visualStyle: 'Dark editorial',
        customArtSpecs: {
          'custom-solar': {
            id: 'custom-solar',
            subject: 'solar panel',
            layers: [{ path: 'M 0 0 L 50 50 Z', fill: '#38bdf8' }],
          },
        },
        scenes: [
          {
            id: 's1',
            label: 'Intro',
            start: 0,
            end: 15,
            visualConcept: 'Solar panel',
            primaryText: 'Solar Energy',
            secondaryText: 'Clean generation',
            motif: 'grid',
            transition: 'crossfade',
            art: [{ subject: 'solar panel', artId: 'custom-solar', role: 'hero' }],
          },
        ],
      },
    },
  };

  const store = createMemoryCheckpointStore();
  await store.save(legacyCp);
  const loaded = await store.loadLatest();
  assert.ok(loaded, 'Old checkpoint must load cleanly via memory checkpoint store');

  const parsedLegacyCp = GenerationCheckpointSchema.safeParse(legacyCp);
  assert.equal(parsedLegacyCp.success, true, 'Old checkpoint with art fields must parse without crashing');
  assert.equal('customArtSpecs' in parsedLegacyCp.data.stages.plan.output.creativePlan, false);
  assert.equal('art' in parsedLegacyCp.data.stages.plan.output.creativePlan.scenes[0], false);

  const compat = validateCheckpointCompatibility(legacyCp, {
    ...fpParams,
    projectId: 'proj-legacy',
  });
  assert.equal(compat.compatible, false, 'Old v1 checkpoint fingerprint must not match bumped fingerprint');
  assert.notEqual(legacyCp.inputFingerprint, currentFp);

  // Confirm running with that legacy checkpoint starts fresh instead of reusing old prompts/plan
  let sawPlanCall = false;
  const freshRun = await runCodeToVideoEngine(
    {
      title: fpParams.title,
      mode: 'idea',
      inputMode: 'describe',
      promptText: fpParams.activeRawText,
      scriptText: '',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      projectId: 'proj-legacy',
      checkpointStore: store,
      transport: async (prompt) => {
        if (prompt.includes('Return JSON with keys:')) {
          sawPlanCall = true;
          return {
            text: JSON.stringify({
              title: 'Solar Test',
              language: 'en',
              totalDuration: 15,
              scenes: [
                { id: 's1', label: 'Intro', start: 0, end: 7.5, visualConcept: 'Panels', primaryText: 'Solar Capture', secondaryText: 'Sunlight power', motif: 'a', layout: 'centered-hero', camera: 'push-in', transition: 'crossfade', transitionIn: 'crossfade', motion: 'fade-rise+float', visual: 'Tilted solar panels glowing under beam' },
                { id: 's2', label: 'Store', start: 7.5, end: 15, visualConcept: 'Battery', primaryText: 'Night Power', secondaryText: 'Stored reserve', motif: 'b', layout: 'stacked-zones', camera: 'pan', transition: 'accent-wipe', transitionIn: 'accent-wipe', motion: 'pop+pulse', visual: 'Charge bar filling glowing cell' },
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
  api.transition(ctx, state, state.t, 0, 15, 'accent-wipe', 'crossfade', function(info) {
    const L = api.layout('centered-hero', state);
    api.drawGlowOrb(ctx, L.hero.cx, L.hero.cy, L.hero.size * 0.35, '#38bdf8', 0.4);
    const inner = api.drawCard(ctx, L.caption, { fill: '#171f36' });
    api.drawTextInRect(ctx, 'Solar energy every day', inner, { fontSize: 28, color: '#f8fafc', language: 'en' });
  });
}`,
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
        };
      },
    },
    { qualityMode: 'best', fps: 30 }
  );

  assert.equal(sawPlanCall, true, 'Engine must re-run planning rather than resuming incompatible old checkpoint');
  assert.equal(freshRun.checkpoint?.status, 'COMPLETED');
  assert.equal(freshRun.checkpoint?.inputFingerprint, currentFp);
});
