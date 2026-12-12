import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  buildFallbackCreativeBrief,
  computeCreativeBriefHash,
  formatCreativeBriefContract,
  generateCreativeBrief,
  getVideoKindPlaybook,
  sanitizeCreativeBrief,
} from '../services/engine/creativeBrief.ts';
import {
  buildBestPolishPrompt,
  buildCodeWriterPrompts,
  buildDirectorPlanPrompts,
  buildRepairPrompt,
  evaluateIntentCoverage,
  runCodeToVideoEngine,
} from '../services/engine/codeGenerator.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import {
  buildInputSnapshot,
  CHECKPOINT_VERSION,
  computeInputFingerprint,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import { runHeadlessCodeSmokeTest } from '../lib/codeVideo/headlessEvaluator.ts';
import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import {
  createDefaultProjectAudioSettings,
  derivePreviewVoiceChipState,
} from '../lib/audio/audioStore.ts';
import {
  classifyVoiceFailureReason,
  formatVoiceFailureReasonLabel,
  runAutoVoiceForProject,
} from '../lib/audio/autoVoice.ts';

function makeModel(id = 'gemini-2.5-flash') {
  return {
    id,
    displayName: id,
    description: 'test model',
    supportedGenerationMethods: ['generateContent'],
  };
}

const EXACT_CAPTION_BAN_RULE =
  'Do NOT draw captions, subtitles, narration text, or lower-third cards. Screen text is allowed ONLY when the brief asks for it (product name, a 1-3 word feature title, price, call to action), must never cover the subject, and must stay inside api.getSafeRect.';

// ---------------------------------------------------------------------------
// PART 1: Caption prompt hygiene + drawCard / stacked-zones accent clearance
// ---------------------------------------------------------------------------

test('Part 1: prompts forbid AI-drawn captions/lower-thirds and omit legacy caption instructions', () => {
  const analysis = analyzeEngineInput({
    title: 'Car Ad',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'make a car ad, a Lamborghini-style car, parts opening one by one, cinematic ad',
    scriptText: '',
    duration: '15s',
  });
  const brief = buildFallbackCreativeBrief({
    userText: 'make a car ad, a Lamborghini-style car, parts opening one by one, cinematic ad',
    language: 'en',
    durationSec: 15,
    aspect: '16:9',
    voiceEnabled: true,
  });

  const planPrompts = buildDirectorPlanPrompts({
    title: 'Car Ad',
    analysis,
    aspect: '16:9',
    width: 1280,
    height: 720,
    creativeBrief: brief,
  });

  const samplePlan = {
    title: 'Apex GT Reveal',
    language: 'en',
    totalDuration: 12,
    palette: ['#090b10', '#131722', '#f59e0b', '#38bdf8', '#f8fafc', '#94a3b8'],
    fontFamily: 'Inter',
    visualStyle: 'Cinematic automotive studio reveal',
    creativeDirection: {
      contentKind: 'ad',
      artDirection: 'Low-key studio rim light',
      paletteRoles: {
        background: '#090b10',
        backgroundAlt: '#131722',
        surface: '#1b2130',
        accent: '#f59e0b',
        accent2: '#38bdf8',
        text: '#f8fafc',
        muted: '#94a3b8',
      },
      typeSystem: {
        headlineFloorRatio: 0.075,
        bodyFloorRatio: 0.042,
        captionFloorRatio: 0.032,
        numberTreatment: 'tabular-bold',
        keywordEmphasis: 'accent-highlight',
      },
      motionLanguage: {
        feel: 'cinematic-precision',
        easingFamily: 'ease-out',
        staggerSec: 0.08,
      },
      transitionVocabulary: ['crossfade', 'accent-wipe', 'zoom-in'],
    },
    subject: brief.subjectSpec,
    intentCoverage: {
      'parts opening one by one': ['scene_1', 'scene_2'],
      cinematic: ['scene_1', 'scene_2'],
    },
    scenes: [
      {
        id: 'scene_1',
        label: 'Hook',
        start: 0,
        end: 6,
        narration: 'Meet the future of speed.',
        visualConcept: 'Supercar silhouette emerges from mist.',
        primaryText: 'Apex GT',
        secondaryText: 'Carbon precision',
        motif: 'orbit',
        transition: 'crossfade',
        transitionIn: 'crossfade',
        transitionOut: 'accent-wipe',
        mainSubject: 'supercar',
        visualNeed: 'literal_subject',
        visualMedium: 'literal_illustration',
        composition: { layout: 'hero-center' },
      },
      {
        id: 'scene_2',
        label: 'Exploded View',
        start: 6,
        end: 12,
        narration: 'Every panel engineered for airflow.',
        visualConcept: 'Exploded chassis and aero doors.',
        primaryText: 'Aero Doors',
        secondaryText: 'Active downforce',
        motif: 'ring',
        transition: 'zoom-in',
        transitionIn: 'zoom-in',
        transitionOut: 'crossfade',
        mainSubject: 'supercar',
        visualNeed: 'literal_subject',
        visualMedium: 'diagram',
        composition: { layout: 'split-left-right' },
      },
    ],
  };

  const writePrompts = buildCodeWriterPrompts({
    plan: samplePlan,
    analysis,
    aspect: '16:9',
    width: 1280,
    height: 720,
    fps: 30,
    creativeBrief: brief,
  });

  const repairPrompts = buildRepairPrompt({
    plan: samplePlan,
    width: 1280,
    height: 720,
    errors: ['Sample repair check'],
    brokenCode: 'function renderFrame(ctx, state, api) { ctx.fillRect(0, 0, state.width, state.height); }',
    creativeBrief: brief,
  });

  const polishPrompt = buildBestPolishPrompt({
    plan: samplePlan,
    analysis,
    code: 'function renderFrame(ctx, state, api) { ctx.fillRect(0, 0, state.width, state.height); }',
  });

  const allText = [
    planPrompts.systemInstruction,
    planPrompts.prompt,
    writePrompts.systemInstruction,
    writePrompts.prompt,
    repairPrompts.systemInstruction,
    repairPrompts.prompt,
    polishPrompt.systemInstruction,
    polishPrompt.prompt,
  ].join('\n');

  assert.equal(/captions in lower third/i.test(allText), false);
  assert.equal(/captionWords/.test(allText), false);
  assert.equal(/(place|keep) captions in screen space/i.test(allText), false);

  assert.ok(writePrompts.systemInstruction.includes(EXACT_CAPTION_BAN_RULE));
  assert.ok(writePrompts.prompt.includes('Do NOT draw captions, subtitles, narration text, or lower-third cards'));
  assert.ok(repairPrompts.systemInstruction.includes(EXACT_CAPTION_BAN_RULE));
});

test('Part 1: runtimeHelper drawCard and portrait stacked-zones keep accent bar clear of text glyphs', () => {
  const api = vm.runInNewContext(
    `${SANDBOX_RUNTIME_API_SOURCE}\ncreateVideoRuntimeApi(null);`,
    {}
  );

  const rectDraws = [];
  const textDraws = [];
  const mockCtx = {
    canvas: { width: 720, height: 1280 },
    font: '700 40px Inter, sans-serif',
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
    rect(x, y, w, h) {
      rectDraws.push({ x, y, w, h });
    },
    roundRect(x, y, w, h) {
      rectDraws.push({ x, y, w, h });
    },
    fill() {},
    stroke() {},
    fillRect(x, y, w, h) {
      rectDraws.push({ x, y, w, h });
    },
    strokeRect() {},
    clip() {},
    getTransform() {
      return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    },
    measureText(txt) {
      return { width: String(txt || '').length * 16 };
    },
    fillText(txt, x, y) {
      textDraws.push({ text: String(txt), x, y });
    },
  };

  // Test drawCard left accent stripe vs body text rendered inside returned inner rect
  rectDraws.length = 0;
  textDraws.length = 0;
  const inner = api.drawCard(
    mockCtx,
    { x: 60, y: 200, w: 500, h: 160 },
    { accentColor: '#f59e0b', accentWidth: 6, accentSide: 'left' }
  );
  api.drawTextInRect(mockCtx, 'Carbon chassis reveal', inner, { fontSize: 32, align: 'left' });

  const stripe = rectDraws.find((r) => r.w > 0 && r.w <= 20 && r.x >= 60);
  assert.ok(stripe, 'Expected left accent stripe rect in drawCard');
  assert.ok(inner.x >= stripe.x + stripe.w + 8);
  assert.ok(textDraws.length >= 1);
  for (const td of textDraws) {
    assert.ok(
      td.x >= stripe.x + stripe.w + 8,
      `Expected drawCard text x (${td.x}) >= stripe right (${stripe.x + stripe.w}) + 8`
    );
  }

  // Test portrait stacked-zones keeps accent bar clear of title slot
  const layout = api.layout('stacked-zones', {
    width: 720,
    height: 1280,
    t: 2,
    duration: 12,
  });
  assert.ok(layout.accentBar, 'Expected stacked-zones accentBar');
  assert.ok(
    layout.title.x >= layout.accentBar.x + layout.accentBar.w + 8,
    `Expected portrait stacked-zones title x (${layout.title.x}) clear of accentBar right (${layout.accentBar.x + layout.accentBar.w})`
  );
});

// ---------------------------------------------------------------------------
// PART 2: Creative Brief Engine + Sanitizer + Fail-Safe + Fingerprint
// ---------------------------------------------------------------------------

test('Part 2: deterministic EN/BN fallback detects ad intent and sanitizer blocks hallucinated prices/phones', () => {
  const enAd = buildFallbackCreativeBrief({
    userText: 'make a car ad, a Lamborghini-style car, parts opening one by one, cinematic ad',
    language: 'en',
    durationSec: 15,
    aspect: '16:9',
    voiceEnabled: true,
  });
  assert.equal(enAd.videoKind, 'ad');
  assert.equal(enAd.preferredRenderMode, '2d');
  assert.ok(enAd.mustShow.some((item) => item.toLowerCase().includes('parts')));
  assert.ok(enAd.subjectSpec && enAd.subjectSpec.parts.length >= 6);

  const bnAd = buildFallbackCreativeBrief({
    userText: 'একটি সুপারকার বিজ্ঞাপন তৈরি করো যেখানে প্রতিটি অংশ আলাদা হয়ে খুলবে',
    language: 'bn',
    durationSec: 15,
    aspect: '9:16',
    voiceEnabled: false,
  });
  assert.equal(bnAd.videoKind, 'ad');
  assert.equal(bnAd.preferredRenderMode, '2d');
  assert.ok(bnAd.mustShow.length >= 1);

  const polluted = sanitizeCreativeBrief(
    {
      ...enAd,
      assumed: [
        'Dark studio lighting',
        'Starting at $249,000 MSRP',
        'Call +1-555-019-2834 for booking',
        'Clean call to action end card',
      ],
    },
    'make a car ad, cinematic'
  );
  assert.equal(polluted.assumed.some((x) => x.includes('$249,000')), false);
  assert.equal(polluted.assumed.some((x) => x.includes('555-019')), false);
  assert.ok(polluted.assumed.some((x) => x.includes('Dark studio lighting')));
});

test('Part 2: generateCreativeBrief retries once then falls back safely on 429/timeout without blocking', async () => {
  let calls = 0;
  const flakyThenSuccessProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) {
      return m || 'gemini-2.5-flash';
    },
    async generate() {
      throw new Error('unused');
    },
    async stream() {
      calls += 1;
      if (calls === 1) {
        return {
          text: '{ invalid json',
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 50, output: 10, thoughts: 0, total: 60 },
          raw: null,
        };
      }
      return {
        text: JSON.stringify({
          videoKind: 'ad',
          subject: 'Lamborghini-style coupe',
          audience: 'Supercar enthusiasts',
          tone: 'cinematic',
          mustShow: ['parts opening one by one', 'cinematic lighting'],
          assumed: ['Midnight studio', 'Starting at $350,000'],
          structure: [
            { beat: 'hook', share: 0.2 },
            { beat: 'reveal', share: 0.25 },
            { beat: 'feature', share: 0.35 },
            { beat: 'call to action', share: 0.2 },
          ],
          visualStrategy: 'Keep unified supercar silhouette and explode parts cleanly.',
          subjectSpec: {
            name: 'Veloce GT',
            parts: ['chassis', 'doors', 'hood', 'wheels', 'engine', 'rear wing'],
            proportions: 'low wide wedge 2.4:1',
          },
          preferredRenderMode: '3d',
        }),
        modelUsed: 'gemini-2.5-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 80, output: 150, thoughts: 0, total: 230 },
        raw: null,
      };
    },
  };

  const resOk = await generateCreativeBrief(
    {
      userText: 'make a car ad, parts opening one by one',
      language: 'en',
      durationSec: 15,
      aspect: '16:9',
      voiceEnabled: true,
    },
    {
      provider: flakyThenSuccessProvider,
      availableModels: [makeModel()],
      modelChain: ['gemini-2.5-flash'],
    }
  );
  assert.equal(calls, 2);
  assert.equal(resOk.source, 'ai');
  assert.equal(resOk.brief.preferredRenderMode, '2d');
  assert.equal(resOk.brief.assumed.some((x) => x.includes('$350,000')), false);

  const failingProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) {
      return m || 'gemini-2.5-flash';
    },
    async generate() {
      throw new Error('unused');
    },
    async stream() {
      const err = new Error('429 RESOURCE_EXHAUSTED');
      throw err;
    },
  };

  const resFallback = await generateCreativeBrief(
    {
      userText: 'make a car ad, a Lamborghini-style car',
      language: 'en',
      durationSec: 15,
      aspect: '16:9',
      voiceEnabled: true,
    },
    {
      provider: failingProvider,
      availableModels: [makeModel()],
      modelChain: ['gemini-2.5-flash'],
    }
  );
  assert.equal(resFallback.source, 'fallback');
  assert.equal(resFallback.brief.videoKind, 'ad');
});

test('Part 2: checkpoint fingerprint and compatibility track creativeBriefHash', () => {
  const briefA = buildFallbackCreativeBrief({
    userText: 'make a car ad',
    language: 'en',
    durationSec: 15,
    aspect: '16:9',
    voiceEnabled: true,
  });
  const briefB = { ...briefA, subject: 'electric SUV', videoKind: 'explainer' };
  const hashA = computeCreativeBriefHash(briefA);
  const hashB = computeCreativeBriefHash(briefB);
  assert.notEqual(hashA, hashB);

  const base = {
    title: 'Car Ad',
    inputMode: 'describe',
    activeRawText: 'make a car ad',
    aspect: '16:9',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'fast',
  };

  const fpA = computeInputFingerprint({ ...base, creativeBriefHash: hashA });
  const fpB = computeInputFingerprint({ ...base, creativeBriefHash: hashB });
  assert.notEqual(fpA, fpB);

  const cp = {
    version: CHECKPOINT_VERSION,
    jobId: 'job_brief_fp',
    engine: 'canvas2d-code-v1',
    inputFingerprint: fpA,
    inputSnapshot: buildInputSnapshot({ ...base, creativeBriefHash: hashA }),
    status: 'FAILED',
    currentStage: 'plan',
    lastPercent: 20,
    retryCount: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:01.000Z',
    stages: {
      understand: {
        status: 'COMPLETED',
        attempts: 1,
        output: {
          workingPrompt: base.activeRawText,
          workingScript: '',
          workingUpload: '',
          skillDirectionNotes: '',
          analysis: analyzeEngineInput({
            title: base.title,
            mode: 'idea',
            inputMode: 'describe',
            promptText: base.activeRawText,
            scriptText: '',
            duration: '15s',
          }),
          creativeBrief: briefA,
        },
      },
      plan: { status: 'FAILED', attempts: 1 },
      build: { status: 'PENDING', attempts: 0 },
      polish: { status: 'PENDING', attempts: 0 },
    },
  };

  assert.equal(
    validateCheckpointCompatibility(cp, { ...base, creativeBriefHash: hashA }).compatible,
    true
  );
  assert.equal(
    validateCheckpointCompatibility(cp, { ...base, creativeBriefHash: hashB }).compatible,
    false
  );
});

// ---------------------------------------------------------------------------
// PART 3: Playbook, Intent Contract, Coverage Repair + Shared drawSubject
// ---------------------------------------------------------------------------

test('Part 3: plan & code prompts include videoKind playbook, USER INTENT CONTRACT, and drawSubject contract', () => {
  const brief = buildFallbackCreativeBrief({
    userText: 'make a car ad, a Lamborghini-style car, parts opening one by one, cinematic ad',
    language: 'en',
    durationSec: 15,
    aspect: '16:9',
    voiceEnabled: true,
  });
  const playbook = getVideoKindPlaybook('ad');
  assert.ok(playbook.includes('hook in the first 2-3 s'));

  const analysis = analyzeEngineInput({
    title: 'Car Ad',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'make a car ad, a Lamborghini-style car, parts opening one by one, cinematic ad',
    scriptText: '',
    duration: '15s',
  });

  const planPrompts = buildDirectorPlanPrompts({
    title: 'Car Ad',
    analysis,
    aspect: '16:9',
    width: 1280,
    height: 720,
    creativeBrief: brief,
  });
  assert.ok(planPrompts.prompt.includes('USER INTENT CONTRACT'));
  assert.ok(planPrompts.prompt.includes('VIDEO KIND PLAYBOOK (ad)'));
  assert.ok(planPrompts.prompt.includes('intentCoverage'));

  const codePrompts = buildCodeWriterPrompts({
    plan: {
      title: 'Apex GT',
      language: 'en',
      totalDuration: 10,
      palette: ['#090b10', '#131722', '#f59e0b', '#38bdf8', '#f8fafc', '#94a3b8'],
      fontFamily: 'Inter',
      visualStyle: 'Studio automotive showcase',
      subject: brief.subjectSpec,
      intentCoverage: { 'parts opening one by one': ['scene_1'] },
      scenes: [
        {
          id: 'scene_1',
          label: 'Hook',
          start: 0,
          end: 5,
          narration: 'Sculpted for speed.',
          visualConcept: 'Supercar reveal',
          primaryText: 'Apex GT',
          secondaryText: 'Pure aero',
          motif: 'orbit',
          transition: 'crossfade',
          visualNeed: 'literal_subject',
          visualMedium: 'literal_illustration',
          composition: { layout: 'hero-center' },
        },
        {
          id: 'scene_2',
          label: 'Explode',
          start: 5,
          end: 10,
          narration: 'Every panel opens.',
          visualConcept: 'Exploded parts',
          primaryText: '6 Core Parts',
          secondaryText: 'Precision build',
          motif: 'ring',
          transition: 'zoom-in',
          visualNeed: 'literal_subject',
          visualMedium: 'diagram',
          composition: { layout: 'split-left-right' },
        },
      ],
    },
    analysis,
    aspect: '16:9',
    width: 1280,
    height: 720,
    fps: 30,
    creativeBrief: brief,
  });
  assert.ok(codePrompts.prompt.includes('USER INTENT CONTRACT'));
  assert.ok(codePrompts.systemInstruction.includes('drawSubject(ctx, api, pose, explode, light)'));
  assert.ok(/\b([6-9]|\d{2,})\s+distinct named parts\b/.test(codePrompts.systemInstruction));

  const cov = evaluateIntentCoverage({
    mustShow: ['parts opening one by one', 'closing call to action'],
    intentCoverage: { 'parts opening one by one': ['scene_1'] },
    scenes: [
      { id: 'scene_1', label: 'Hook', visualConcept: 'Reveal', primaryText: 'Apex', secondaryText: 'Aero' },
      { id: 'scene_2', label: 'Explode', visualConcept: 'Parts', primaryText: 'Doors', secondaryText: 'Engine' },
    ],
  });
  assert.deepEqual(cov.missingItems, ['closing call to action']);
});

test('Part 3 & Part 4: engine runs brief -> intent coverage repair (1 pass) -> quality guard warning fallback cleanly', async () => {
  const validCode = `function drawSubject(ctx, api, pose, explode, light) {
  ctx.save();
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(pose.x - 100 - explode * 20, pose.y - 30, 200, 60);
  ctx.restore();
}
function renderFrame(ctx, state, api) {
  var scId = state.t < 4 ? 'scene_1' : 'scene_2';
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, state.width, state.height);
  drawSubject(ctx, api, { x: state.width * 0.5, y: state.height * 0.55 }, scId === 'scene_2' ? 0.8 : 0, 1);
  api.drawTextInRect(ctx, 'Apex GT', { x: 80, y: 80, w: 420, h: 80 }, { fontSize: 52, color: '#f8fafc', fontWeight: '700' });
}`;

  const bgOnlyBadCode = `function renderFrame(ctx, state, api) {
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, state.width, state.height);
  ctx.fillStyle = '#141c33';
  ctx.fillRect(2, 2, state.width - 4, state.height - 4);
  api.drawTextInRect(ctx, 'Text Only Bug', { x: 80, y: 120, w: 420, h: 80 }, { fontSize: 52, color: '#f8fafc', fontWeight: '700' });
}`;

  const briefJson = JSON.stringify({
    videoKind: 'ad',
    subject: 'Lamborghini coupe',
    audience: 'car buyers',
    tone: 'cinematic',
    mustShow: ['parts opening one by one', 'end card'],
    assumed: ['Studio backdrop'],
    structure: [
      { beat: 'hook', share: 0.3 },
      { beat: 'reveal', share: 0.4 },
      { beat: 'call to action', share: 0.3 },
    ],
    visualStrategy: 'Keep shared subject geometry.',
    subjectSpec: {
      name: 'Apex GT',
      parts: ['body', 'doors', 'hood', 'wheels', 'engine', 'wing'],
      proportions: 'low wide coupe',
    },
    preferredRenderMode: '2d',
  });

  const makePlanJson = (includeEndCard) =>
    JSON.stringify({
      title: 'Apex GT Ad',
      language: 'en',
      totalDuration: 8,
      palette: ['#0b1020', '#131722', '#f59e0b', '#38bdf8', '#f8fafc', '#94a3b8'],
      fontFamily: 'Inter',
      visualStyle: 'Cinematic studio ad',
      subject: {
        name: 'Apex GT',
        parts: ['body', 'doors', 'hood', 'wheels', 'engine', 'wing'],
        proportions: 'low wide coupe',
      },
      intentCoverage: includeEndCard
        ? { 'parts opening one by one': ['scene_1', 'scene_2'], 'end card': ['scene_2'] }
        : { 'parts opening one by one': ['scene_1'] },
      scenes: [
        {
          id: 'scene_1',
          label: 'Hook',
          start: 0,
          end: 4,
          narration: 'Built for pure motion.',
          visualConcept: 'Supercar in rim light',
          primaryText: 'Apex GT',
          secondaryText: 'Aerodynamic form',
          motif: 'orbit',
          transition: 'crossfade',
          visualNeed: 'literal_subject',
          visualMedium: 'literal_illustration',
          composition: { layout: 'hero-center' },
        },
        {
          id: 'scene_2',
          label: 'Reveal',
          start: 4,
          end: 8,
          narration: 'Every panel opens.',
          visualConcept: 'Exploded doors and end card',
          primaryText: 'Open Precision',
          secondaryText: 'Reserve today',
          motif: 'ring',
          transition: 'zoom-in',
          visualNeed: 'literal_subject',
          visualMedium: 'diagram',
          composition: { layout: 'split-left-right' },
        },
      ],
    });

  let callIndex = 0;
  const mockProvider = {
    name: 'mock',
    capabilities: { streaming: true, vision: false, systemInstruction: true, jsonMode: true, thinkingControl: true },
    async resolveModel(m) {
      return m || 'gemini-2.5-flash';
    },
    async generate() {
      throw new Error('unused');
    },
    async stream(req) {
      callIndex += 1;
      if (callIndex === 1) {
        return {
          text: briefJson,
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 100, output: 120, thoughts: 0, total: 220 },
          raw: null,
        };
      }
      if (callIndex === 2) {
        // First plan omits 'end card' from intentCoverage -> triggers 1 plan repair call
        return {
          text: makePlanJson(false),
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 200, output: 200, thoughts: 0, total: 400 },
          raw: null,
        };
      }
      if (callIndex === 3) {
        // Plan intent repair adds 'end card'
        assert.ok(req.prompt.includes('end card'));
        return {
          text: makePlanJson(true),
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 200, output: 200, thoughts: 0, total: 400 },
          raw: null,
        };
      }
      if (callIndex === 4) {
        // Code write returns background-only code -> triggers Stage 3 quality repair pass
        return {
          text: bgOnlyBadCode,
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 300, output: 180, thoughts: 0, total: 480 },
          raw: null,
        };
      }
      // Call 5: quality repair succeeds cleanly
      return {
        text: validCode,
        modelUsed: 'gemini-2.5-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 320, output: 200, thoughts: 0, total: 520 },
        raw: null,
      };
    },
  };

  const progressMessages = [];
  let latestCheckpoint = null;

  const result = await runCodeToVideoEngine(
    {
      title: 'Apex GT',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'make a car ad, a Lamborghini-style car, parts opening one by one',
      scriptText: '',
      aspect: '16:9',
      duration: '15s',
      resolution: '720p',
      model: 'gemini-2.5-flash',
      backupEnabled: false,
      creativeBriefMode: 'ai',
      provider: mockProvider,
      availableModels: [makeModel()],
      forceRestart: true,
      onProgress: (p) => progressMessages.push(p.message),
      onCheckpointUpdate: (cp) => {
        latestCheckpoint = cp;
      },
    },
    { qualityMode: 'fast', fps: 30, availableModels: [makeModel()] }
  );

  assert.equal(callIndex, 5);
  assert.ok(progressMessages.some((m) => m.includes('Understanding your idea')));
  assert.ok(result.plan.creativeBrief);
  assert.equal(result.plan.creativeBrief.videoKind, 'ad');
  assert.ok(latestCheckpoint?.stages?.understand?.output?.creativeBrief);
  assert.ok(result.videoCode.code.includes('drawSubject'));
});

// ---------------------------------------------------------------------------
// PART 4: Headless Quality Guards detect missing_subject, brightness_jump, subject_clipped
// ---------------------------------------------------------------------------

test('Part 4: runHeadlessCodeSmokeTest flags missing_subject, brightness_jump, and subject_clipped', () => {
  // 1. missing_subject
  const missingRes = runHeadlessCodeSmokeTest({
    code: `function renderFrame(ctx, state, api) {
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, 0, state.width, state.height);
      ctx.fillStyle = '#111622';
      ctx.fillRect(8, 8, state.width - 16, state.height - 16);
      api.drawTextInRect(ctx, 'No subject drawn', { x: 80, y: 120, w: 420, h: 80 }, { fontSize: 48, color: '#ffffff' });
    }`,
    meta: { width: 1280, height: 720, fps: 30, totalDuration: 8, aspect: '16:9', language: 'en', title: 'Test' },
    scenes: [
      { id: 'scene_1', start: 0, end: 4, visualNeed: 'literal_subject' },
      { id: 'scene_2', start: 4, end: 8, visualNeed: 'literal_subject' },
    ],
  });
  assert.equal(missingRes.ok, true);
  assert.ok(missingRes.qualityFlags?.some((f) => f.code === 'missing_subject'));

  // 2. brightness_jump (scene 1 dark, scene 2 jumps to near-white on non-flash transition)
  const flashJumpRes = runHeadlessCodeSmokeTest({
    code: `function renderFrame(ctx, state, api) {
      var isBright = state.t >= 4;
      ctx.fillStyle = isBright ? '#f1f5f9' : '#090b10';
      ctx.fillRect(0, 0, state.width, state.height);
      ctx.fillStyle = isBright ? '#0f172a' : '#38bdf8';
      ctx.fillRect(440, 260, 400, 200);
      api.drawTextInRect(ctx, 'Tone Check', { x: 100, y: 90, w: 420, h: 80 }, { fontSize: 46, color: isBright ? '#0f172a' : '#f8fafc' });
    }`,
    meta: { width: 1280, height: 720, fps: 30, totalDuration: 8, aspect: '16:9', language: 'en', title: 'Test' },
    scenes: [
      { id: 'scene_1', start: 0, end: 4, visualNeed: 'literal_subject', transitionIn: 'crossfade', transitionOut: 'crossfade' },
      { id: 'scene_2', start: 4, end: 8, visualNeed: 'literal_subject', transitionIn: 'crossfade', transitionOut: 'crossfade' },
    ],
  });
  assert.equal(flashJumpRes.ok, true);
  assert.ok(flashJumpRes.qualityFlags?.some((f) => f.code === 'brightness_jump'));

  // 3. subject_clipped (scene 2 subject drawn almost entirely off-canvas)
  const clippedRes = runHeadlessCodeSmokeTest({
    code: `function renderFrame(ctx, state, api) {
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, 0, state.width, state.height);
      ctx.fillStyle = '#38bdf8';
      if (state.t < 4) {
        ctx.fillRect(440, 240, 360, 220);
      } else {
        ctx.fillRect(1180, 220, 400, 220);
      }
      api.drawTextInRect(ctx, 'Framing Check', { x: 100, y: 90, w: 420, h: 80 }, { fontSize: 46, color: '#f8fafc' });
    }`,
    meta: { width: 1280, height: 720, fps: 30, totalDuration: 8, aspect: '16:9', language: 'en', title: 'Test' },
    scenes: [
      { id: 'scene_1', start: 0, end: 4, visualNeed: 'literal_subject' },
      { id: 'scene_2', start: 4, end: 8, visualNeed: 'literal_subject' },
    ],
  });
  assert.equal(clippedRes.ok, true);
  assert.ok(clippedRes.qualityFlags?.some((f) => f.code === 'subject_clipped' && f.sceneId === 'scene_2'));
});

// ---------------------------------------------------------------------------
// PART 5: Voice Status & Failure Classification
// ---------------------------------------------------------------------------

test('Part 5: classifyVoiceFailureReason, labels, derivePreviewVoiceChipState, and autoVoice failure return', async () => {
  assert.equal(classifyVoiceFailureReason('Save your Gemini API key in Settings first.'), 'missing_key');
  assert.equal(classifyVoiceFailureReason('No Gemini TTS model found in loaded models.'), 'no_tts_model');
  assert.equal(classifyVoiceFailureReason('429 RESOURCE_EXHAUSTED quota exceeded', true), 'quota');
  assert.equal(classifyVoiceFailureReason('Fetch network timeout 503'), 'network');
  assert.equal(classifyVoiceFailureReason('Unexpected decoder bug'), 'unknown');

  assert.equal(formatVoiceFailureReasonLabel('missing_key'), 'Missing API key');
  assert.equal(formatVoiceFailureReasonLabel('no_tts_model'), 'No TTS model');
  assert.equal(formatVoiceFailureReasonLabel('quota'), 'Quota or rate limit');
  assert.equal(formatVoiceFailureReasonLabel('network'), 'Network error');
  assert.equal(formatVoiceFailureReasonLabel('unknown'), 'Voice generation failed');

  const readyChip = derivePreviewVoiceChipState(
    {
      ...createDefaultProjectAudioSettings('proj_1'),
      aiVoiceEnabled: true,
      voiceSource: 'ai',
      voiceBytes: new ArrayBuffer(128),
    },
    true
  );
  assert.deepEqual(readyChip, { status: 'ready', label: 'Voice ready' });

  const offChip = derivePreviewVoiceChipState(
    {
      ...createDefaultProjectAudioSettings('proj_2'),
      aiVoiceEnabled: false,
      lastVoiceError: 'stale error should be hidden when voice is off',
      lastVoiceErrorReason: 'network',
    },
    true
  );
  assert.deepEqual(offChip, { status: 'off', label: 'Voice off' });

  const failedChip = derivePreviewVoiceChipState(
    {
      ...createDefaultProjectAudioSettings('proj_3'),
      aiVoiceEnabled: true,
      lastVoiceError: 'Save your Gemini API key in Settings first.',
      lastVoiceErrorReason: 'missing_key',
    },
    true
  );
  assert.equal(failedChip.status, 'failed');
  assert.equal(failedChip.label, 'Voice failed - Retry');
  assert.equal(failedChip.reason, 'missing_key');

  const missingKeyResult = await runAutoVoiceForProject({
    projectId: 'proj_missing_key',
    mode: 'script',
    scriptText: 'One line narration for voice generation.',
    availableModels: [makeModel('gemini-2.5-flash-preview-tts')],
    autoVoiceOnCreate: true,
  });
  assert.equal(missingKeyResult.status, 'error');
  assert.equal(missingKeyResult.reason, 'missing_key');
});
