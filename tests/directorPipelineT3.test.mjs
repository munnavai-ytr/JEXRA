import test from 'node:test';
import assert from 'node:assert/strict';

import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import {
  CHECKPOINT_VERSION,
  buildInputSnapshot,
  computeInputFingerprint,
  computeInputScopeHash,
  createMemoryCheckpointStore,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import {
  analyzeVerifiedFrameSequence,
  collectThreeVerificationSampleTimes,
  computeFrameBufferStats,
  verify3DVideoCode,
} from '../lib/codeVideo/threeVerifier.ts';
import { decideRenderMode } from '../lib/engine/renderModeDecision.ts';
import { formatGenerationRecordReport, sanitizeGenerationReportForStorage } from '../lib/engine/generationInspector.ts';
import {
  build3DCodeWriterPrompts,
  buildDirectorPlanPrompts,
  buildDirectorStageSummaries,
  checkTopicFidelityAndServes,
  enforceVoiceDurationCap,
  parseCreativeCodePlan,
  resolveSafeScreenTextPolicy,
  runCodeToVideoEngine,
} from '../services/engine/codeGenerator.ts';

function mockGeminiRes(text) {
  return {
    text,
    modelUsed: 'gemini-2.5-flash',
    usedFallback: false,
    attempts: 1,
    finishReason: 'STOP',
    usage: { prompt: 120, output: 180, thoughts: 0, total: 300 },
    raw: null,
  };
}

const VALID_2D_CODE = `
function renderFrame(ctx, state, api) {
  const w = state.width;
  const h = state.height;
  const S = Math.min(w, h);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0b1020');
  grad.addColorStop(1, '#1a2340');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  api.drawGlowOrb(ctx, w * 0.5, h * 0.35, S * 0.35, '#22c55e', 0.3);
  const st1 = api.sceneTiming(state.t, 0, state.duration * 0.5, 0.4, 0.3);
  if (st1.active) {
    ctx.save();
    ctx.globalAlpha = st1.opacity;
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(w * 0.2, h * 0.45, w * 0.14, h * 0.25);
    ctx.fillRect(w * 0.43, h * 0.35, w * 0.14, h * 0.35);
    ctx.fillRect(w * 0.66, h * 0.25, w * 0.14, h * 0.45);
    ctx.restore();
  }
}
`;

const VALID_3D_BROKEN_CODE = `
function initScene(api, state) {
  const world = api.three.studio({ background: '#0b1020', fov: 45 });
  const box = api.three.box({ width: 1.5, height: 1.5, depth: 1.5, color: '#38bdf8' });
  world.scene.add(box);
  return { world, box };
}
function renderFrame(ctx, state, api, sceneCtx) {
  sceneCtx.box.rotation.y = state.t;
  api.three.render(sceneCtx.world, state);
}
`;

// ============================================================================
// 1. Subject Leakage Prevention Across Sequential Projects
// ============================================================================
test('1. Different project inputs compute distinct scope hashes and never reuse cached brief or checkpoint', async () => {
  const store = createMemoryCheckpointStore();

  const carPrompt = 'Create a cinematic luxury sports car commercial with neon headlights.';
  const bizPromptBn = 'কিভাবে একটি ব্যবসা লাভ করতে পারে? (How can a business make profit?)';

  const hashCar = computeInputScopeHash({
    inputMode: 'describe',
    activeRawText: carPrompt,
    language: 'en',
    duration: '30s',
    aspect: '9:16',
    styleId: null,
    skillId: null,
    lookSetting: 'auto',
  });
  const hashBiz = computeInputScopeHash({
    inputMode: 'describe',
    activeRawText: bizPromptBn,
    language: 'bn',
    duration: '30s',
    aspect: '9:16',
    styleId: null,
    skillId: null,
    lookSetting: 'auto',
  });
  assert.notEqual(hashCar, hashBiz);

  let carBriefCalls = 0;
  const carRes = await runCodeToVideoEngine({
    title: 'Neon Car Ad',
    mode: 'idea',
    inputMode: 'describe',
    promptText: carPrompt,
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    lookSetting: '2d',
    voiceEnabled: false,
    checkpointStore: store,
    projectId: 'proj-car-1',
    creativeBriefMode: 'ai',
    transport: async (prompt, opts) => {
      const sys = opts?.systemInstruction ?? '';
      if (sys.includes('creative brief extractor')) {
        carBriefCalls += 1;
        return mockGeminiRes(
          JSON.stringify({
            videoKind: 'ad',
            subject: 'neon sports car',
            coreMessage: 'Experience electric speed.',
            metaphors: ['sleek coupe silhouette', 'neon headlight beam'],
            avoid: ['unrelated charts'],
            audience: 'car buyers',
            tone: 'energetic',
            mustShow: ['neon sports car'],
            assumed: [],
            structure: [
              { beat: 'hook', share: 0.5, purpose: 'Reveal neon sports car' },
              { beat: 'payoff', share: 0.5, purpose: 'Show highway drive' },
            ],
            visualHook: 'Neon coupe headlights ignite',
          })
        );
      }
      if (prompt.includes('Creative Plan JSON:')) {
        return mockGeminiRes(VALID_2D_CODE);
      }
      return mockGeminiRes(
        JSON.stringify({
          title: 'Neon Coupe',
          language: 'en',
          totalDuration: 30,
          palette: ['#09090b', '#38bdf8', '#f59e0b'],
          fontFamily: 'Inter',
          visualStyle: 'Neon automotive',
          treatment: {
            concept: 'Neon street reveal',
            visualMetaphor: 'headlight streak',
            look: 'neon midnight',
            renderMode: '2d',
            pacing: 'fast',
            transitionStyle: 'whip',
            motionStyle: 'energetic',
            soundStyle: 'whoosh',
            whyThisMode: 'Fast 2D vector coupe',
          },
          scenes: [
            {
              id: 's1',
              label: 'Coupe Reveal',
              start: 0,
              end: 15,
              visualConcept: 'Neon sports car silhouette',
              motif: 'coupe',
              transition: 'wipe',
              mainSubject: 'neon sports car',
              serves: 'neon sports car',
              visualMedium: 'vector_scene',
              primaryText: '',
              secondaryText: '',
            },
            {
              id: 's2',
              label: 'Track Sprint',
              start: 15,
              end: 30,
              visualConcept: 'Sports car speeding past lights',
              motif: 'headlight',
              transition: 'slide',
              mainSubject: 'neon sports car',
              serves: 'sleek coupe silhouette',
              visualMedium: 'vector_scene',
              primaryText: '',
              secondaryText: '',
            },
          ],
        })
      );
    },
  });

  assert.equal(carBriefCalls, 1);
  assert.equal(carRes.plan.creativeBrief?.subject, 'neon sports car');

  // Run second request immediately afterward; verify checkpoint rejects cross-project reuse and brief re-runs for the new topic
  const prevLatest = await store.loadLatest();
  assert.ok(prevLatest);
  const compatMismatch = validateCheckpointCompatibility(
    prevLatest,
    {
      title: 'Business Profit',
      inputMode: 'describe',
      activeRawText: bizPromptBn,
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      fps: 30,
      qualityMode: 'fast',
      lookSetting: 'auto',
      skillId: null,
      skillContentHash: null,
      styleId: null,
      uploadedImageId: null,
    },
    { allowCompleted: true }
  );
  assert.equal(compatMismatch.compatible, false);

  let bizBriefCalls = 0;
  const bizRes = await runCodeToVideoEngine({
    title: 'Business Profit',
    mode: 'idea',
    inputMode: 'describe',
    promptText: bizPromptBn,
    scriptText: '',
    aspect: '9:16',
    duration: '30s',
    resolution: '720p',
    lookSetting: '2d',
    voiceEnabled: false,
    checkpointStore: store,
    projectId: 'proj-biz-2',
    creativeBriefMode: 'ai',
    transport: async (prompt, opts) => {
      const sys = opts?.systemInstruction ?? '';
      if (sys.includes('creative brief extractor')) {
        bizBriefCalls += 1;
        return mockGeminiRes(
          JSON.stringify({
            videoKind: 'explainer',
            subject: 'business profit growth',
            coreMessage: 'Profit grows when revenue rises faster than costs.',
            metaphors: ['growing revenue bars', 'stacked coins', 'shop storefront'],
            avoid: ['sports cars', 'racing vehicles'],
            audience: 'small business owners',
            tone: 'clear',
            mustShow: ['revenue bars', 'cost control'],
            assumed: [],
            structure: [
              { beat: 'hook', share: 0.5, purpose: 'Shop revenue vs cost gap' },
              { beat: 'payoff', share: 0.5, purpose: 'Reinvesting margin for growth' },
            ],
            visualHook: 'Rising emerald margin bars inside a storefront',
          })
        );
      }
      if (prompt.includes('Creative Plan JSON:')) {
        assert.ok(!prompt.includes('neon sports car'), 'Code prompt must never contain leaked car subject');
        return mockGeminiRes(VALID_2D_CODE);
      }
      return mockGeminiRes(
        JSON.stringify({
          title: 'ব্যবসায়িক মুনাফা',
          language: 'bn',
          totalDuration: 30,
          palette: ['#09090b', '#22c55e', '#f8fafc'],
          fontFamily: 'Hind Siliguri',
          visualStyle: 'Clean financial explainer',
          treatment: {
            concept: 'Storefront to profit margin transformation',
            visualMetaphor: 'growing revenue bars and coins',
            look: 'warm emerald editorial',
            renderMode: '2d',
            pacing: 'measured',
            transitionStyle: 'slide',
            motionStyle: 'crisp',
            soundStyle: 'soft',
            whyThisMode: 'Clean data metaphors in 2D',
          },
          scenes: [
            {
              id: 's1',
              label: 'দোকানের আয়',
              start: 0,
              end: 15,
              visualConcept: 'Shop front counting incoming revenue vs expense bar',
              motif: 'shop-front',
              transition: 'slide',
              mainSubject: 'shop front and revenue bars',
              serves: 'revenue bars',
              visualMedium: 'chart',
              primaryText: 'আয় বনাম ব্যয়',
              secondaryText: '',
            },
            {
              id: 's2',
              label: 'খরচ নিয়ন্ত্রণ',
              start: 15,
              end: 30,
              visualConcept: 'Growing coin stack beside rising arrow',
              motif: 'coin-stack',
              transition: 'zoom',
              mainSubject: 'profit margin stack',
              serves: 'cost control',
              visualMedium: 'vector_scene',
              primaryText: '',
              secondaryText: '',
            },
          ],
        })
      );
    },
  });

  assert.equal(bizBriefCalls, 1);
  assert.equal(bizRes.plan.creativeBrief?.subject, 'business profit growth');
  assert.deepEqual(bizRes.plan.creativeBrief?.avoid, ['sports cars', 'racing vehicles']);
  assert.equal(bizRes.plan.creativeBrief?.coreMessage, 'Profit grows when revenue rises faster than costs.');
});

// ============================================================================
// 2. Topic Fidelity Guard: >60% Off-Topic Repeat & Empty serves -> 1 Repair
// ============================================================================
test('2. Topic-fidelity guard detects >60% off-topic repeated subject and empty serves, triggers single repair', () => {
  const brief = {
    videoKind: 'explainer',
    subject: 'how a business makes profit',
    coreMessage: 'Raise margin by increasing value and trimming waste.',
    metaphors: ['growing revenue bars', 'stacked coins', 'shop front'],
    avoid: ['sports car', 'neon car'],
    audience: 'entrepreneurs',
    tone: 'clear',
    mustShow: ['revenue bars', 'cost balance'],
    assumed: [],
    structure: [
      { beat: 'hook', share: 0.34, purpose: 'Revenue vs costs' },
      { beat: 'build', share: 0.33, purpose: 'Value pricing' },
      { beat: 'payoff', share: 0.33, purpose: 'Reinvestment' },
    ],
    visualHook: 'Rising bars',
    visualStrategy: 'Financial growth metaphors',
    preferredRenderMode: '2d',
    supports3D: false,
    subjectSpec: null,
  };

  const leakedScenes = [
    { id: 's1', mainSubject: 'neon sports car', serves: '', visualConcept: 'Neon car' },
    { id: 's2', mainSubject: 'neon sports car', serves: '', visualConcept: 'Neon car drifting' },
    { id: 's3', mainSubject: 'neon sports car', serves: 'revenue bars', visualConcept: 'Neon car turbo' },
  ];

  const badCheck = checkTopicFidelityAndServes({
    scenes: leakedScenes,
    creativeBrief: brief,
    sourceText: 'how a business makes profit',
  });
  assert.equal(badCheck.ok, false);
  assert.equal(badCheck.dominantRepeatedSubject, 'neon sports car');
  assert.equal(badCheck.emptyServesSceneIds.length, 2);
  assert.ok(badCheck.avoidViolations.length >= 1);

  const goodScenes = [
    { id: 's1', mainSubject: 'shop front', serves: 'shop front', visualConcept: 'Busy shop front' },
    { id: 's2', mainSubject: 'growing revenue bars', serves: 'revenue bars', visualConcept: 'Rising bars' },
    { id: 's3', mainSubject: 'cost balance scale', serves: 'cost balance', visualConcept: 'Cost trimming' },
  ];
  const okCheck = checkTopicFidelityAndServes({
    scenes: goodScenes,
    creativeBrief: brief,
    sourceText: 'how a business makes profit',
  });
  assert.equal(okCheck.ok, true);
});

// ============================================================================
// 3. Bengali Business Describe screenTextPolicy stays 'none'
// ============================================================================
test('3. resolveSafeScreenTextPolicy keeps none even if scenes hallucinate kinetic_type or text_only', () => {
  const policy = resolveSafeScreenTextPolicy({
    userText: 'কিভাবে একটি ব্যবসা লাভ করতে পারে?',
    creativeBrief: {
      videoKind: 'explainer',
      subject: 'business profit',
      coreMessage: 'Revenue minus cost equals profit.',
      metaphors: ['growing bars', 'coin stack'],
      avoid: [],
      audience: 'general',
      tone: 'informative',
      mustShow: ['profit formula'],
      assumed: [],
      structure: [{ beat: 'hook', share: 1, purpose: 'explain' }],
      visualHook: 'growing bar',
    },
    scenes: [
      { id: 's1', visualMedium: 'kinetic_type' },
      { id: 's2', visualMedium: 'text_only' },
    ],
  });
  assert.equal(policy, 'none');
});

// ============================================================================
// 4. Voice Duration Cap: 22s Voice vs 30s Requested -> <= 1.5s Tail + Log
// ============================================================================
test('4. enforceVoiceDurationCap snaps 30s requested scenes to 22s voice without silent tail > 1.5s', () => {
  const capRes = enforceVoiceDurationCap({
    plannedDuration: 30,
    voiceDurationSec: 22,
    timeline: {
      source: 'voice',
      duration: 22,
      sentences: [
        { text: 'First point.', start: 0, end: 7.2, words: [] },
        { text: 'Second point.', start: 7.2, end: 14.8, words: [] },
        { text: 'Closing takeaway.', start: 14.8, end: 22, words: [] },
      ],
    },
    scenes: [
      { id: 's1', label: 'Intro', start: 0, end: 10 },
      { id: 's2', label: 'Middle', start: 10, end: 20 },
      { id: 's3', label: 'Outro', start: 20, end: 30 },
    ],
    maxTailSec: 1.5,
  });

  assert.equal(capRes.adjusted, true);
  assert.ok(capRes.totalDuration <= 23.5, `Expected totalDuration <= 23.5, got ${capRes.totalDuration}`);
  assert.equal(capRes.totalDuration, 22);
  const lastEnd = capRes.scenes[capRes.scenes.length - 1].end;
  assert.ok(lastEnd <= 23.5, `Last scene end (${lastEnd}s) must not exceed 22s + 1.5s tail`);
  assert.ok(capRes.changeLog && capRes.changeLog.includes('22s'));
});

// ============================================================================
// 5. Deterministic decideRenderMode (>= 12 cases)
// ============================================================================
test('5. decideRenderMode covers Auto rules, user overrides, WebGL capability, low-memory, and physical vs abstract topics', () => {
  const capSupported = { supported: true };
  const capUnsupported = { supported: false, reason: 'WebGL unavailable' };

  // 1. User setting 2d always wins
  assert.equal(
    decideRenderMode({
      lookSetting: '2d',
      videoKind: 'ad',
      subject: 'sports car product reveal',
      capability: capSupported,
    }).mode,
    '2d'
  );

  // 2. User setting 3d wins when supported
  assert.equal(
    decideRenderMode({
      lookSetting: '3d',
      videoKind: 'explainer',
      subject: 'bar chart analytics',
      capability: capSupported,
    }).mode,
    '3d'
  );

  // 3. User setting 3d falls back to 2d when unsupported
  assert.equal(
    decideRenderMode({
      lookSetting: '3d',
      subject: 'sports car',
      capability: capUnsupported,
    }).mode,
    '2d'
  );

  // 4. Auto with unsupported WebGL -> 2d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'ad',
      subject: 'luxury watch',
      capability: capUnsupported,
    }).mode,
    '2d'
  );

  // 5. Auto on low-memory device -> 2d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'ad',
      subject: 'luxury watch',
      capability: capSupported,
      lowMemory: true,
    }).mode,
    '2d'
  );

  // 6. Auto on physical product ad -> 3d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'ad',
      subject: 'wireless headphones on studio pedestal',
      capability: capSupported,
    }).mode,
    '3d'
  );

  // 7. Auto on vehicle / supercar -> 3d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'promo',
      subject: 'electric supercar driving at night',
      capability: capSupported,
    }).mode,
    '3d'
  );

  // 8. Auto on architecture -> 3d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'story',
      subject: 'modern glass pavilion architecture',
      capability: capSupported,
    }).mode,
    '3d'
  );

  // 9. Auto on nature / landscape -> 3d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'story',
      subject: 'misty mountain ridge and pine forest',
      capability: capSupported,
    }).mode,
    '3d'
  );

  // 10. Auto on charts / data explainer -> 2d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'explainer',
      subject: 'quarterly analytics bar chart dashboard',
      capability: capSupported,
    }).mode,
    '2d'
  );

  // 11. Auto on UI demo / kinetic typography -> 2d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'promo',
      subject: 'mobile app checkout flow UI demo with kinetic typography',
      capability: capSupported,
    }).mode,
    '2d'
  );

  // 12. Abstract business/finance WITHOUT physical metaphors -> 2d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'explainer',
      subject: 'how a business makes profit',
      metaphors: ['revenue minus expenses equation', 'customer trust'],
      capability: capSupported,
    }).mode,
    '2d'
  );

  // 13. Abstract business/finance WITH physical metaphors -> 3d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'explainer',
      subject: 'how a business makes profit',
      metaphors: ['gold coin stacks', 'brick shop front', '3d bars'],
      capability: capSupported,
    }).mode,
    '3d'
  );

  // 14. Brief preferredRenderMode='3d' is advice only; strong 2D cues still pick 2d
  assert.equal(
    decideRenderMode({
      lookSetting: 'auto',
      videoKind: 'explainer',
      subject: 'spreadsheet flowchart tutorial',
      brief: {
        videoKind: 'explainer',
        subject: 'spreadsheet flowchart tutorial',
        coreMessage: 'Learn spreadsheet formulas.',
        metaphors: ['spreadsheet cells', 'diagram'],
        avoid: [],
        audience: 'analysts',
        tone: 'clear',
        mustShow: ['flowchart'],
        assumed: [],
        structure: [{ beat: 'hook', share: 1, purpose: 'intro' }],
        visualHook: 'diagram',
        preferredRenderMode: '3d',
        supports3D: true,
      },
      capability: capSupported,
    }).mode,
    '2d'
  );
});

// ============================================================================
// 6. 5-Stage Director Pipeline, Director's Notes & Legacy Checkpoint Loading
// ============================================================================
test('6. Director stage summaries build calmly, inspector renders Director notes, and legacy checkpoints validate', () => {
  const summaries = buildDirectorStageSummaries({
    creativeBrief: {
      videoKind: 'ad',
      subject: 'studio timepiece',
      coreMessage: 'Crafted precision.',
      metaphors: ['brushed titanium dial'],
      avoid: [],
      audience: 'collectors',
      tone: 'refined',
      mustShow: ['dial'],
      assumed: [],
      structure: [{ beat: 'hook', share: 1, purpose: 'reveal' }],
      visualHook: 'macro dial',
    },
    analysis: { language: 'en' },
    totalDuration: 20,
    renderMode: '3d',
    plan: {
      treatment: {
        concept: 'Macro precision reveal',
        visualMetaphor: 'product reveal',
        look: 'studio',
        renderMode: '3d',
        pacing: 'measured',
        transitionStyle: 'dolly',
        motionStyle: 'smooth',
        soundStyle: 'crisp',
        whyThisMode: 'Physical watch geometry',
      },
      scenes: [
        { id: 's1', label: '1', start: 0, end: 5, shot: { move: 'push-in', size: 'wide' }, camera: 'push-in' },
        { id: 's2', label: '2', start: 5, end: 10, shot: { move: 'orbit', size: 'close' }, camera: 'orbit' },
        { id: 's3', label: '3', start: 10, end: 15, shot: { move: 'pan-right', size: 'medium' }, camera: 'pan' },
        { id: 's4', label: '4', start: 15, end: 20, shot: { move: 'pull-out', size: 'wide' }, camera: 'pull-out' },
      ],
    },
  });

  assert.ok(summaries.direct.includes('3D'));
  assert.ok(summaries.direct.includes('4 beats'));
  assert.ok(summaries.storyboard.includes('4 shots'));
  assert.ok(summaries.build.includes('3D WebGL'));

  const sanitized = sanitizeGenerationReportForStorage({
    calls: 3,
    promptTokens: 500,
    outputTokens: 700,
    thoughtTokens: 0,
    totalTokens: 1200,
    finishReason: 'STOP',
    stageTimesMs: {},
    modelUsed: 'gemini-2.5-flash',
    look: 'studio',
    shotsPerKind: {},
    componentsUsed: {},
    qualityFixes: 0,
    fallbackUsed: false,
    renderMode: '3d',
    renderModeReason: 'Physical product ad.',
    directorNotes: {
      renderMode: '3d',
      renderModeReason: 'Physical product ad.',
      stageSummaries: summaries,
    },
    callTimeline: [],
    createdAt: new Date().toISOString(),
  });
  const textReport = formatGenerationRecordReport(sanitized);
  assert.ok(textReport.includes("Director's notes:"));
  assert.ok(textReport.includes('Render mode: 3D'));
  assert.ok(textReport.includes('Storyboard: 4 shots'));

  // Legacy checkpoint without directorNotes / treatment / stages.direct / stages.storyboard loads cleanly
  const fpInput = {
    title: 'Legacy Project',
    inputMode: 'describe',
    activeRawText: 'Explain rain cycle',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
  };
  const legacyCp = {
    version: CHECKPOINT_VERSION,
    jobId: 'legacy-1',
    engine: 'canvas2d-code-v1',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    inputFingerprint: computeInputFingerprint(fpInput),
    inputSnapshot: buildInputSnapshot(fpInput),
    status: 'FAILED',
    currentStage: 'build',
    lastPercent: 50,
    retryCount: 0,
    stages: {
      understand: {
        status: 'COMPLETED',
        attempts: 1,
        output: {
          workingPrompt: 'Explain rain cycle',
          workingScript: '',
          workingUpload: '',
          skillDirectionNotes: '',
          analysis: analyzeEngineInput({
            title: 'Legacy Project',
            mode: 'idea',
            inputMode: 'describe',
            promptText: 'Explain rain cycle',
            scriptText: '',
            duration: '15s',
          }),
        },
      },
      plan: {
        status: 'COMPLETED',
        attempts: 1,
        output: {
          modelUsed: 'gemini-2.5-flash',
          creativePlan: {
            title: 'Rain Cycle',
            language: 'en',
            totalDuration: 15,
            palette: ['#09090b', '#38bdf8', '#f8fafc'],
            fontFamily: 'Inter',
            visualStyle: 'Clean vector cycle',
            scenes: [
              {
                id: 's1',
                label: 'Evaporation',
                start: 0,
                end: 15,
                visualConcept: 'Water vapor rising',
                motif: 'water-cycle',
                transition: 'fade',
              },
            ],
          },
        },
      },
      build: { status: 'FAILED', attempts: 1 },
      polish: { status: 'PENDING', attempts: 0 },
    },
  };
  const compat = validateCheckpointCompatibility(legacyCp, fpInput);
  assert.equal(compat.compatible, true, compat.reason);
});

// ============================================================================
// 7. ThreeVerifier + Safe 3D -> 2D Fallback
// ============================================================================
test('7. threeVerifier rejects blank/flat frames and engine falls back cleanly to 2D on 3D failure', async () => {
  // Verify sample times cover shots without exceeding duration
  const sampleTimes = collectThreeVerificationSampleTimes(16, [
    { start: 0, end: 8, transition: 'crossfade' },
    { start: 8, end: 16, transition: 'wipe' },
  ]);
  assert.ok(sampleTimes.length >= 8);
  assert.ok(sampleTimes.every((s) => s.timeSec > 0 && s.timeSec < 16));

  // Verify black/uniform buffer fails
  const blackBuf = new Uint8ClampedArray(16 * 16 * 4); // all zeros
  const blackStats = computeFrameBufferStats(blackBuf, 16, 16);
  assert.equal(blackStats.isBlank, true);
  const badSeq = analyzeVerifiedFrameSequence([
    { timeSec: 1, stats: blackStats },
    { timeSec: 5, stats: blackStats },
  ]);
  assert.equal(badSeq.ok, false);

  // Verify varied multi-tone buffer passes
  const richBuf = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < 16 * 16; i++) {
    richBuf[i * 4] = (i * 19) % 255;
    richBuf[i * 4 + 1] = (i * 37) % 255;
    richBuf[i * 4 + 2] = (i * 73) % 255;
    richBuf[i * 4 + 3] = 255;
  }
  const richStats = computeFrameBufferStats(richBuf, 16, 16);
  assert.equal(richStats.isBlank, false);
  assert.equal(richStats.isFlatColor, false);
  const okSeq = analyzeVerifiedFrameSequence(
    [
      { timeSec: 1, stats: richStats },
      { timeSec: 8, stats: richStats },
    ],
    { triangles: 1200, drawCalls: 12, meshes: 4, lights: 2 }
  );
  assert.equal(okSeq.ok, true);

  // Zero triangles error check
  const empty3d = analyzeVerifiedFrameSequence(
    [{ timeSec: 1, stats: richStats }],
    { triangles: 0, drawCalls: 0, meshes: 0, lights: 0 }
  );
  assert.equal(empty3d.ok, false);

  // Engine 3D -> 2D fallback when lookSetting='3d' & threeCapability.supported=true but 3D fails/headlessly falls back
  const toasts = [];
  let wrote2D = false;
  const fallbackRes = await runCodeToVideoEngine({
    title: 'Product Watch',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Showcase a sleek titanium watch floating in a dark studio.',
    scriptText: '',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    lookSetting: '3d',
    threeCapability: { supported: true },
    voiceEnabled: false,
    creativeBriefMode: 'fallback_only',
    onToast: (t) => toasts.push(t),
    transport: async (prompt) => {
      if (prompt.includes('Creative Plan JSON:')) {
        if (prompt.includes('api.three')) {
          return mockGeminiRes(VALID_3D_BROKEN_CODE);
        }
        wrote2D = true;
        return mockGeminiRes(VALID_2D_CODE);
      }
      if (prompt.includes('Errors to fix:')) {
        if (prompt.includes('api.three')) {
          // Force broken 3D syntax so repair exhausts -> safe 2D fallback
          return mockGeminiRes('function broken((( {');
        }
        return mockGeminiRes(VALID_2D_CODE);
      }
      return mockGeminiRes(
        JSON.stringify({
          title: 'Titanium Watch',
          language: 'en',
          totalDuration: 15,
          palette: ['#09090b', '#38bdf8', '#f8fafc'],
          fontFamily: 'Inter',
          visualStyle: 'Studio showcase',
          treatment: {
            concept: 'Floating watch orbit',
            visualMetaphor: 'precision dial',
            look: 'dark studio',
            renderMode: '3d',
            pacing: 'measured',
            transitionStyle: 'dolly',
            motionStyle: 'smooth',
            soundStyle: 'ambient',
            whyThisMode: '3D product spin',
          },
          world: {
            environment: 'Dark studio pedestal',
            objects: [{ name: 'watch', parts: ['case', 'dial', 'strap'] }],
          },
          scenes: [
            {
              id: 's1',
              label: 'Watch Reveal',
              start: 0,
              end: 15,
              visualConcept: 'Watch spinning in studio spotlight',
              motif: 'watch',
              transition: 'fade',
              mainSubject: 'titanium watch',
              serves: 'titanium watch',
              worldAction: 'Camera orbits the rotating titanium watch',
              visualMedium: 'vector_scene',
              primaryText: '',
              secondaryText: '',
            },
          ],
        })
      );
    },
  });

  assert.equal(wrote2D, true, 'Must rewrite cleanly in flat 2D after 3D fails');
  assert.equal(fallbackRes.videoCode.meta.renderMode, '2d');
  assert.equal(fallbackRes.report.threeFallbackUsed, true);
  assert.ok(toasts.some((t) => t.title === 'Used flat 2D for this video'));
});

test('10. 3D prompts document api.three.humanoid.*, director plan preserves isCharacter/pose, and verify3DVideoCode surfaces humanoid warnings', async () => {
  const analysis = analyzeEngineInput({
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'A friendly presenter walks on stage, waves, and points toward a glowing chart.',
    scriptText: '',
    duration: '15s',
    aspect: '16:9',
  });

  const planPrompts = buildDirectorPlanPrompts({
    analysis,
    aspect: '16:9',
    width: 1280,
    height: 720,
    fallbackTitle: 'Stage Presenter',
  });
  assert.match(planPrompts.prompt, /"isCharacter"\?:\s*boolean/);
  assert.match(planPrompts.prompt, /"pose"\?:\s*"idle\|walk\|wave\|sit\|point\|nod"/);

  const parsedPlan = parseCreativeCodePlan(
    JSON.stringify({
      title: 'Stage Presenter',
      language: 'en',
      totalDuration: 15,
      palette: ['#0f172a', '#1e293b', '#38bdf8', '#f59e0b', '#f8fafc', '#94a3b8'],
      fontFamily: 'Inter',
      visualStyle: 'Stylized 3D studio stage',
      treatment: {
        concept: 'Presenter introduces chart on 3D stage',
        visualMetaphor: 'presenter and holographic pedestal',
        look: 'studio',
        renderMode: '3d',
        pacing: 'steady',
        transitionStyle: 'dolly',
        motionStyle: 'smooth',
        soundStyle: 'voice-led',
        whyThisMode: '3D character and stage depth',
      },
      world: {
        environment: 'Clean studio stage',
        objects: [
          { name: 'presenter', parts: ['head', 'torso', 'arms', 'legs'], isCharacter: true, pose: 'wave' },
          { name: 'pedestal', parts: ['base', 'screen'] },
        ],
      },
      scenes: [
        {
          id: 's1',
          label: 'Wave',
          start: 0,
          end: 15,
          visualConcept: 'Presenter waves beside pedestal',
          motif: 'presenter',
          transition: 'cut',
          mainSubject: 'presenter',
          serves: 'presenter',
          worldAction: 'Presenter walks and waves',
        },
      ],
    }),
    analysis,
    'Stage Presenter'
  );

  assert.equal(parsedPlan.world?.objects[0]?.isCharacter, true);
  assert.equal(parsedPlan.world?.objects[0]?.pose, 'wave');
  assert.equal(parsedPlan.world?.objects[1]?.isCharacter, undefined);

  const codePrompts = build3DCodeWriterPrompts({
    analysis,
    plan: parsedPlan,
    aspect: '16:9',
    width: 1280,
    height: 720,
    fps: 30,
  });
  for (const sym of [
    'api.three.humanoid.create',
    'api.three.humanoid.poseIdle',
    'api.three.humanoid.poseWalk',
    'api.three.humanoid.poseWave',
    'api.three.humanoid.poseSit',
    'api.three.humanoid.poseTurnHead',
    'api.three.humanoid.posePoint',
    'api.three.humanoid.poseNod',
    'api.three.humanoid.lookAt',
    'never stuck in a static T-pose',
  ]) {
    assert.ok(codePrompts.systemInstruction.includes(sym), `Missing "${sym}" in 3D system instruction`);
  }

  // verify3DVideoCode propagates static humanoid T-pose warnings even when live WebGL is skipped in Node
  const tPoseRes = await verify3DVideoCode({
    version: 1,
    engine: 'canvas2d-code-v1',
    code: `
var p;
function setup3D(scene, camera, THREE, api) {
  p = api.three.humanoid.create({ name: 'p' });
  scene.add(p);
}
function update3D(t, state, api) {
  api.three.cameraShot(t, { size: 'medium', move: 'orbit' });
}
`,
    meta: {
      title: 'T-Pose Check',
      aspect: '16:9',
      width: 1280,
      height: 720,
      fps: 30,
      totalDuration: 15,
      language: 'en',
      palette: ['#0f172a'],
      fontFamily: 'Inter',
      renderMode: '3d',
    },
    scenesSummary: [{ id: 's1', label: 'Scene 1', start: 0, end: 15 }],
    visualPlan: 'Studio',
  });
  assert.equal(tPoseRes.ok, true);
  assert.ok(tPoseRes.warnings.some((w) => /T-pose/i.test(w)));
});

