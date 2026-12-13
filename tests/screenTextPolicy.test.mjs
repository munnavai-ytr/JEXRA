import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  clearSceneScreenText,
  computeScreenTextPolicy,
} from '../lib/engine/screenTextPolicy.ts';
import {
  PlanOutputSchema,
  validateCheckpointCompatibility,
  buildInputSnapshot,
  computeInputFingerprint,
  CHECKPOINT_VERSION,
} from '../lib/codeVideo/checkpoint.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import { validateGeneratedVideoCode } from '../lib/codeVideo/codeValidator.ts';
import { runCodeToVideoEngine } from '../services/engine/codeGenerator.ts';

function mockGeminiRes(text) {
  return {
    text,
    modelUsed: 'gemini-2.5-flash',
    usedFallback: false,
    attempts: 1,
    finishReason: 'STOP',
    usage: { prompt: 100, output: 150, thoughts: 0, total: 250 },
    raw: null,
  };
}

function makeMockCanvasCtx() {
  const ops = [];
  return {
    ops,
    canvas: { width: 720, height: 1280 },
    font: '700 32px Inter, sans-serif',
    fillStyle: '#ffffff',
    strokeStyle: '#ffffff',
    globalAlpha: 1,
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'top',
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    clip() {},
    translate() {},
    scale() {},
    rotate() {},
    setTransform() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    measureText(s) {
      const text = String(s || '');
      return {
        width: text.length * 16,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: text.length * 16,
        actualBoundingBoxAscent: 24,
        actualBoundingBoxDescent: 6,
      };
    },
    fill() {
      ops.push({ type: 'fill' });
    },
    stroke() {
      ops.push({ type: 'stroke' });
    },
    fillRect(x, y, w, h) {
      ops.push({ type: 'fillRect', x, y, w, h });
    },
    strokeRect(x, y, w, h) {
      ops.push({ type: 'strokeRect', x, y, w, h });
    },
    fillText(text, x, y) {
      ops.push({ type: 'fillText', text: String(text), x, y });
    },
    strokeText(text, x, y) {
      ops.push({ type: 'strokeText', text: String(text), x, y });
    },
  };
}

test('1. Deterministic screenTextPolicy distinguishes ads/charts/explicit-text from plain stories and ignores captions mode', () => {
  assert.equal(
    computeScreenTextPolicy({
      userPrompt: 'Create a luxury coupe commercial showcasing Apex GT',
      creativeBrief: {
        videoKind: 'ad',
        productName: 'Apex GT',
        callToAction: 'Order Today',
        mustShow: ['aero silhouette', 'exploded turbine'],
      },
      scenes: [{ id: 's1', visualMedium: 'diagram' }],
    }),
    'titles'
  );

  assert.equal(
    computeScreenTextPolicy({
      userPrompt: 'Tell a quiet bedtime story about a lantern crossing a misty river',
      creativeBrief: {
        videoKind: 'story',
        productName: '',
        callToAction: '',
        mustShow: ['lantern glow', 'misty river'],
      },
      scenes: [{ id: 's1', visualMedium: 'vector_scene' }],
    }),
    'none'
  );

  assert.equal(
    computeScreenTextPolicy({
      userPrompt: 'Make a calm nature walk story with no captions and subtitles off',
      creativeBrief: {
        videoKind: 'story',
        productName: '',
        callToAction: '',
        mustShow: ['forest trail'],
      },
      scenes: [{ id: 's1', visualMedium: 'illustration' }],
    }),
    'none'
  );

  // Generic placeholder product names alone on an ad do not force titles unless CTA/mustShow/chart asks
  assert.equal(
    computeScreenTextPolicy({
      userPrompt: 'Show a coffee mug slowly turning',
      creativeBrief: {
        videoKind: 'ad',
        productName: 'Product Name',
        callToAction: '',
        mustShow: ['steaming mug'],
      },
      scenes: [{ id: 's1', visualMedium: 'illustration' }],
    }),
    'none'
  );

  // Chart/diagram/ui_demo/kinetic_type scene enables titles deterministically
  assert.equal(
    computeScreenTextPolicy({
      userPrompt: 'Explain battery efficiency across 3 years',
      creativeBrief: { videoKind: 'explainer', productName: '', callToAction: '', mustShow: [] },
      scenes: [{ id: 's1', visualMedium: 'chart' }],
    }),
    'titles'
  );

  assert.equal(
    computeScreenTextPolicy({
      userText: 'Show step-by-step title card headings on screen for each rule',
      creativeBrief: { videoKind: 'explainer', productName: '', callToAction: '', mustShow: [] },
      scenes: [{ id: 's1', visualMedium: 'illustration' }],
    }),
    'titles'
  );
});

test('2. Plan schema accepts empty primaryText/secondaryText, legacy checkpoints load, and label is never copied to primaryText', () => {
  const emptyPlan = PlanOutputSchema.parse({
    modelUsed: 'gemini-2.5-flash',
    creativePlan: {
      title: 'Forest Lantern',
      language: 'en',
      totalDuration: 15,
      palette: ['#09090b', '#38bdf8', '#f8fafc'],
      fontFamily: 'Inter',
      visualStyle: 'Painterly night',
      scenes: [
        {
          id: 'scene-1',
          label: 'The Lantern Rises',
          start: 0,
          end: 8,
          visualConcept: 'Lantern gliding over mist',
          motif: 'lantern',
          transition: 'fade',
        },
        {
          id: 'scene-2',
          label: 'Across the Mist',
          start: 8,
          end: 15,
          visualConcept: 'Mist parting at dawn',
          primaryText: 'Ending',
          secondaryText: '',
          motif: 'dawn',
          transition: 'crossfade',
        },
      ],
    },
  });
  assert.equal(emptyPlan.creativePlan.scenes[0].primaryText, '');
  assert.equal(emptyPlan.creativePlan.scenes[0].secondaryText, '');
  assert.equal(emptyPlan.creativePlan.scenes[0].label, 'The Lantern Rises');

  // Policy = 'none' clears primaryText/secondaryText while leaving label intact for UI
  const cleared = clearSceneScreenText(emptyPlan.creativePlan.scenes, 'none');
  assert.equal(cleared[0].label, 'The Lantern Rises');
  assert.equal(cleared[1].label, 'Across the Mist');
  assert.equal(cleared[1].primaryText, '');
  assert.equal(cleared[1].secondaryText, '');

  // Legacy checkpoints without screenTextPolicy or primaryText still validate
  const fpParams = {
    title: 'Forest Lantern',
    inputMode: 'describe',
    activeRawText: 'A quiet lantern story',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    language: 'en',
    qualityMode: 'fast',
  };
  const legacyCheckpoint = {
    version: CHECKPOINT_VERSION,
    jobId: 'legacy-run-1',
    engine: 'canvas2d-code-v1',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    inputFingerprint: computeInputFingerprint(fpParams),
    inputSnapshot: buildInputSnapshot(fpParams),
    currentStage: 'plan',
    status: 'FAILED',
    lastPercent: 25,
    retryCount: 0,
    stages: {
      understand: {
        status: 'COMPLETED',
        attempts: 1,
        output: {
          workingPrompt: 'A quiet lantern story',
          workingScript: '',
          workingUpload: '',
          skillDirectionNotes: '',
          analysis: analyzeEngineInput({
            title: 'Forest Lantern',
            mode: 'idea',
            inputMode: 'describe',
            promptText: 'A quiet lantern story',
            scriptText: '',
            duration: '15s',
          }),
        },
      },
      plan: {
        status: 'COMPLETED',
        attempts: 1,
        output: emptyPlan,
      },
      build: { status: 'PENDING', attempts: 0 },
      polish: { status: 'PENDING', attempts: 0 },
    },
  };
  const compat = validateCheckpointCompatibility(legacyCheckpoint, fpParams);
  assert.equal(compat.compatible, true, compat.reason);
});

test('3. Runtime no-ops captionWords and returns zero-size caption rect when screenTextPolicy="none", while drawTextInRect still works', () => {
  const apiNone = vm.runInNewContext(
    `${SANDBOX_RUNTIME_API_SOURCE}\ncreateVideoRuntimeApi(null, { screenTextPolicy: 'none' });`,
    {}
  );
  const state = { width: 720, height: 1280, t: 1.5, duration: 10, progress: 0.15, language: 'en' };

  const layout = apiNone.layout('centered-hero', state);
  const safe = apiNone.getSafeRect(state);
  assert.equal(layout.caption.w, 0);
  assert.equal(layout.caption.h, 0);
  assert.equal(layout.caption.y, safe.bottom);

  const ctx = makeMockCanvasCtx();
  const res = apiNone.motion.captionWords(ctx, state, 'Never draw me', layout.caption, { fontSize: 32 });
  assert.equal(res.totalHeight, 0);
  assert.deepEqual(Array.from(res.lines), []);
  assert.equal(ctx.ops.length, 0, 'captionWords must perform zero draw operations when policy is "none"');

  // Charts & diagrams still draw via drawTextInRect
  apiNone.drawTextInRect(ctx, 'Chart Axis 42%', { x: safe.x, y: safe.y, w: 320, h: 60 }, {
    fontSize: 28,
    color: '#ffffff',
  });
  assert.ok(ctx.ops.some((op) => op.type === 'fillText' && op.text.includes('Chart')));
});

test('4. Validator catches captionWords / layout.caption under policy="none" and code generator triggers 1 repair then accepts with warning', async () => {
  const badCaptionCode = `
function renderFrame(ctx, state, api) {
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, state.width, state.height);
  const L = api.layout('centered-hero', state);
  const capRect = L.caption;
  api.motion.captionWords(ctx, state, 'Forced subtitle', capRect);
}
`;
  const valNone = validateGeneratedVideoCode(badCaptionCode, { screenTextPolicy: 'none' });
  assert.equal(valNone.ok, false);
  assert.ok((valNone.policyErrors || []).length >= 2);

  const valTitles = validateGeneratedVideoCode(badCaptionCode, { screenTextPolicy: 'titles' });
  assert.equal(valTitles.ok, true);

  // Engine test: 1 repair attempt leaves policy violation -> warns & accepts cleanly without throwing
  const storyPlanJson = JSON.stringify({
    title: 'River Lantern',
    language: 'en',
    totalDuration: 12,
    palette: ['#09090b', '#141b31', '#38bdf8', '#f8fafc'],
    fontFamily: 'Inter',
    visualStyle: 'Quiet moonlit vector river',
    creativeDirection: {
      contentKind: 'story',
      artDirection: 'Quiet night lanterns over dark water',
      paletteRoles: {
        background: '#09090b',
        backgroundAlt: '#141b31',
        surface: '#1c2541',
        accent: '#38bdf8',
        accent2: '#f59e0b',
        text: '#f8fafc',
        muted: '#94a3b8',
      },
      typeSystem: {
        fontFamily: 'Inter',
        headlineWeight: 700,
        bodyWeight: 500,
        minTitlePx: 42,
        minBodyPx: 26,
      },
    },
    scenes: [
      {
        id: 's1',
        label: 'Lantern Launch',
        start: 0,
        end: 6,
        beat: 'hook',
        primaryText: '',
        secondaryText: '',
        layout: 'centered-hero',
        visual: 'Glowing paper lantern drifting over calm dark river ripples.',
        motion: 'gentle float',
        transitionIn: 'fade',
        transitionOut: 'crossfade',
        shot: { size: 'wide', move: 'push-in' },
        mood: 'night',
        focus: 'paper lantern',
        visualMedium: 'vector_scene',
        mainSubject: 'paper lantern',
        visualNeed: 'literal_subject',
      },
      {
        id: 's2',
        label: 'Dawn Horizon',
        start: 6,
        end: 12,
        beat: 'cta',
        primaryText: '',
        secondaryText: '',
        layout: 'centered-hero',
        visual: 'Warm morning horizon reflecting softly behind the lantern.',
        motion: 'slow drift',
        transitionIn: 'crossfade',
        transitionOut: 'fade',
        shot: { size: 'medium', move: 'pull-out' },
        mood: 'golden',
        focus: 'lantern reflection',
        visualMedium: 'vector_scene',
        mainSubject: 'paper lantern',
        visualNeed: 'literal_subject',
      },
    ],
  });

  let repairCount = 0;
  let capturedWritePrompt = '';
  const result = await runCodeToVideoEngine({
    title: 'River Lantern',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Tell a quiet story about a glowing lantern floating down a river at night',
    scriptText: '',
    language: 'en',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
    voiceEnabled: false,
    transport: async (prompt) => {
      if (prompt.includes('creativeBrief') || prompt.includes('Creative Brief') || prompt.includes('videoKind')) {
        return mockGeminiRes(
          JSON.stringify({
            videoKind: 'story',
            subject: 'paper lantern on river',
            audience: 'general viewers',
            tone: 'calm atmospheric storytelling',
            mustShow: ['glowing lantern', 'night river', 'dawn horizon'],
            assumed: ['no voiceover'],
            structure: [
              { beat: 'hook', share: 0.5, purpose: 'Lantern launch' },
              { beat: 'ending', share: 0.5, purpose: 'Dawn horizon' },
            ],
            visualHook: 'Warm lantern reflection on midnight water',
            avoid: ['lower-third captions'],
          })
        );
      }
      if (prompt.includes('Errors to fix:')) {
        repairCount += 1;
        return mockGeminiRes(badCaptionCode);
      }
      if (prompt.includes('Creative Plan JSON:')) {
        capturedWritePrompt = prompt;
        return mockGeminiRes(badCaptionCode);
      }
      if (prompt.includes('Review & polish this')) {
        return mockGeminiRes(badCaptionCode);
      }
      return mockGeminiRes(storyPlanJson);
    },
  });

  assert.equal(result.videoCode.meta.screenTextPolicy, 'none');
  assert.ok(capturedWritePrompt.includes('Lantern Launch'), 'label remains for progress/scene label');
  assert.ok(repairCount <= 2, `Policy repair should not loop endlessly (saw ${repairCount})`);
  assert.ok(
    result.report.warnings.some((w) => /policy/i.test(w)),
    `Expected policy warning logged when remaining policy violations accepted, got: ${JSON.stringify(result.report.warnings)}`
  );
});
