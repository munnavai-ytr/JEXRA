import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  GeneratedVideoCodeSchema,
  normalizeGeneratedVideoCode,
} from '../lib/codeVideo/types.ts';
import {
  stripCodeMarkdownFences,
  validateGeneratedVideoCode,
} from '../lib/codeVideo/codeValidator.ts';
import { runHeadlessCodeSmokeTest } from '../lib/codeVideo/headlessEvaluator.ts';
import { buildSandboxIframeHtml } from '../lib/codeVideo/sandboxHtml.ts';
import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import { runCodeToVideoEngine, editGeneratedVideoCode } from '../services/engine/codeGenerator.ts';
import { DeadlineExceededError, GlobalDeadline } from '../services/engine/reliableGemini.ts';
import {
  callGeminiStream,
  GeminiApiError,
  isModelHealthy,
  reconcileFallbackOrder,
  resetModelHealth,
  selectHealthyModelQueue,
} from '../services/gemini.ts';
import { classifyLlmError } from '../lib/llm/geminiProvider.ts';
import { describeGeneratorError, pickSuggestedLiteModel } from '../services/videoGenerator.ts';
import { LlmAuthError, LlmBadResponseError, LlmTimeoutError } from '../lib/llm/provider.ts';
import { SceneDocumentSchema } from '../lib/sceneSchema.ts';
import { parseSkillTextSync } from '../lib/skillChunker.ts';

const VALID_MOTION_CODE = `
const PARTICLES = (function () {
  const rng = createRngSeeded();
  const list = [];
  for (let i = 0; i < 18; i++) {
    list.push({ x: rng(), y: rng(), r: 4 + rng() * 14, s: 0.2 + rng() * 0.6 });
  }
  return list;
})();

function createRngSeeded() {
  let s = 1337;
  return function () {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function renderFrame(ctx, state, api) {
  const w = state.width;
  const h = state.height;
  const S = Math.min(w, h);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0b1020');
  grad.addColorStop(1, '#1a2340');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  api.drawGridBackground(ctx, w, h, Math.round(S * 0.08), 'rgba(255,255,255,0.06)', state.t * 18, state.t * 10);
  api.drawGlowOrb(ctx, w * 0.25, h * 0.3, S * 0.42, '#38bdf8', 0.28);

  const st1 = api.sceneTiming(state.t, 0, state.duration * 0.5, 0.5, 0.4);
  if (st1.active) {
    ctx.save();
    ctx.globalAlpha = st1.opacity;
    const scale = api.lerp(0.85, 1, api.easeOutCubic(st1.enter));
    api.drawProgressRing(ctx, w * 0.5, h * 0.34, S * 0.14 * scale, S * 0.018, st1.progress, 'rgba(255,255,255,0.16)', '#f5c451');
    api.drawTextBox(ctx, state.title || 'Solar Progress', {
      x: w * 0.08,
      y: h * 0.54,
      maxWidth: w * 0.84,
      maxHeight: h * 0.25,
      fontSize: Math.round(S * 0.068),
      fontWeight: 700,
      color: '#f8fafc',
      align: 'center',
      language: state.language,
      fontFamily: 'Inter',
    });
    ctx.restore();
  }

  const st2 = api.sceneTiming(state.t, state.duration * 0.45, state.duration, 0.4, 0.3);
  if (st2.active) {
    ctx.save();
    ctx.globalAlpha = st2.opacity;
    for (let i = 0; i < 3; i++) {
      const barH = S * (0.14 + i * 0.07) * api.easeOutCubic(st2.enter);
      ctx.fillStyle = i === 2 ? '#f5c451' : '#38bdf8';
      api.roundRect(ctx, w * (0.24 + i * 0.2), h * 0.58 - barH, S * 0.11, barH, 8);
      ctx.fill();
    }
    api.drawTextBox(ctx, 'Measurable clean energy growth', {
      x: w * 0.08,
      y: h * 0.68,
      maxWidth: w * 0.84,
      maxHeight: h * 0.18,
      fontSize: Math.round(S * 0.052),
      color: '#e2e8f0',
      align: 'center',
      language: state.language,
    });
    ctx.restore();
  }
}
`;

const BENGALI_MOTION_CODE = `
function renderFrame(ctx, state, api) {
  const w = state.width;
  const h = state.height;
  const S = Math.min(w, h);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);
  api.drawGlowOrb(ctx, w * 0.5, h * 0.35, S * 0.4, '#22c55e', 0.24);
  api.drawTextBox(ctx, 'পরিচ্ছন্ন শক্তির ভবিষ্যৎ', {
    x: w * 0.08,
    y: h * 0.38,
    maxWidth: w * 0.84,
    maxHeight: h * 0.25,
    fontSize: Math.round(S * 0.068),
    fontWeight: 700,
    color: '#ffffff',
    align: 'center',
    language: 'bn',
    fontFamily: 'Noto Sans Bengali',
  });
}
`;

function mockTransportResponse(text, modelUsed = 'gemini-2.5-flash-lite') {
  return {
    text,
    modelUsed,
    usedFallback: false,
    attempts: 1,
    finishReason: 'STOP',
    usage: { prompt: 120, output: 240, thoughts: 0, total: 360 },
    raw: null,
  };
}

test('validateGeneratedVideoCode strips fences, blocks forbidden sandbox escape primitives, and allows safe words inside text literals', () => {
  const fenced = '```javascript\n' + VALID_MOTION_CODE + '\n```';
  const stripped = stripCodeMarkdownFences(fenced);
  assert.equal(stripped.startsWith('```'), false);
  assert.equal(stripped.endsWith('```'), false);

  const okRes = validateGeneratedVideoCode(fenced);
  assert.equal(okRes.ok, true, okRes.errors.join('; '));

  // Benign string literals & dot properties should NOT trigger false positives
  const benignCode = `
    function renderFrame(ctx, state, api) {
      const box = { top: 20, location: 'Dhaka' };
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, 0, state.width, state.height);
      api.drawTextBox(ctx, 'Windows 11 Document Guide ' + box.location, {
        x: 20, y: box.top, maxWidth: state.width - 40, maxHeight: 200
      });
    }
  `;
  const benignRes = validateGeneratedVideoCode(benignCode);
  assert.equal(benignRes.ok, true, benignRes.errors.join('; '));

  // Forbidden security & escape payloads MUST be rejected
  const maliciousSamples = [
    `function renderFrame(ctx, state, api) { window.alert('x'); }`,
    `function renderFrame(ctx, state, api) { document.cookie; ctx.fillRect(0,0,10,10); }`,
    `function renderFrame(ctx, state, api) { globalThis.fetch('https://evil.test'); }`,
    `function renderFrame(ctx, state, api) { self.postMessage('leak'); }`,
    `function renderFrame(ctx, state, api) { new XMLHttpRequest(); }`,
    `function renderFrame(ctx, state, api) { new WebSocket('wss://evil.test'); }`,
    `function renderFrame(ctx, state, api) { localStorage.getItem('k'); }`,
    `function renderFrame(ctx, state, api) { sessionStorage.clear(); }`,
    `function renderFrame(ctx, state, api) { indexedDB.open('x'); }`,
    `function renderFrame(ctx, state, api) { eval('1+1'); }`,
    `function renderFrame(ctx, state, api) { const F = Function('return 1'); }`,
    `function renderFrame(ctx, state, api) { ({}).constructor.constructor('return 1')(); }`,
    `function renderFrame(ctx, state, api) { const a = {}; a.__proto__.x = 1; }`,
    `function renderFrame(ctx, state, api) { const k = 'constructor'; const f = state[k]; }`,
    `function renderFrame(ctx, state, api) { Object.prototype.x = 1; }`,
    `function renderFrame(ctx, state, api) { const x = "<script>alert(1)</script>"; ctx.fillRect(0,0,1,1); }`,
    `function renderFrame(ctx, state, api) { const \\u0077indow = 1; ctx.fillRect(0,0,1,1); }`,
    `function renderFrame(ctx, state, api) { while (true) {} }`,
    `function renderFrame(ctx, state, api) { for (;;) {} }`,
    `function helperOnly() { return 1234567890123456789012345678901234567890; }`, // missing renderFrame
  ];

  for (const bad of maliciousSamples) {
    const res = validateGeneratedVideoCode(bad);
    assert.equal(res.ok, false, `Expected validator rejection for: ${bad}`);
  }
});

test('runHeadlessCodeSmokeTest validates multi-timestamp deterministic drawing and catches runtime or blank-frame defects', () => {
  const passRes = runHeadlessCodeSmokeTest({
    code: VALID_MOTION_CODE,
    meta: {
      title: 'Solar Progress',
      aspect: '16:9',
      width: 1280,
      height: 720,
      fps: 30,
      totalDuration: 30,
      language: 'en',
    },
  });
  assert.equal(passRes.ok, true, passRes.errors.join('; '));
  assert.equal(passRes.framesTested, 5);
  assert.ok(passRes.drawCallsObserved >= 10);

  // Catches runtime error mid-render
  const runtimeErrRes = runHeadlessCodeSmokeTest({
    code: `
      function renderFrame(ctx, state, api) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, state.width, state.height);
        if (state.t > 2) { throw new Error('boom mid video'); }
      }
    `,
    meta: {
      title: 'Broken Mid Video',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 30,
      totalDuration: 20,
      language: 'en',
    },
  });
  assert.equal(runtimeErrRes.ok, false);
  assert.match(runtimeErrRes.errors[0], /Runtime error/);

  // Catches blank / zero-draw output
  const blankRes = runHeadlessCodeSmokeTest({
    code: `
      function renderFrame(ctx, state, api) {
        const x = state.t * 2 + state.width;
        return x;
      }
    `,
    meta: {
      title: 'Blank Output',
      aspect: '1:1',
      width: 720,
      height: 720,
      fps: 30,
      totalDuration: 15,
      language: 'en',
    },
  });
  assert.equal(blankRes.ok, false);
  assert.match(blankRes.errors[0], /blank/i);
});

test('runCodeToVideoEngine covers Describe, Script, Skill, Fast/Best, Aspects, Low-End cap, Bengali repair, and strict No-Silent-Fallback', async () => {
  const planJsonEn = JSON.stringify({
    title: 'Solar Growth',
    language: 'en',
    totalDuration: 30,
    palette: ['#0b1020', '#1a2340', '#f5c451', '#38bdf8', '#f8fafc', '#94a3b8'],
    fontFamily: 'Inter',
    visualStyle: 'Geometric bars, glowing orb & kinetic typography',
    scenes: [
      {
        id: 's1',
        label: 'Opening Hook',
        start: 0,
        end: 15,
        visualConcept: 'Radial ring & hero title',
        primaryText: 'Solar Progress',
        secondaryText: 'Clean energy rises',
        motif: 'progress-ring',
        transition: 'crossfade',
      },
      {
        id: 's2',
        label: 'Growth Bars',
        start: 15,
        end: 30,
        visualConcept: 'Rising animated bar chart',
        primaryText: 'Measurable clean energy growth',
        secondaryText: '+60% adoption',
        motif: 'bar-chart',
        transition: 'wipe',
      },
    ],
  });

  // 1. Describe mode + Best quality polish pass + 16:9 + Low-end cap (1080p -> 720p, 24fps)
  const seenPrompts = [];
  const resBest = await runCodeToVideoEngine(
    {
      title: 'Solar Growth',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Explain why clean solar microgrids transform rural schools.',
      scriptText: 'INACTIVE_SCRIPT_MUST_NOT_LEAK',
      aspect: '16:9',
      duration: '30s',
      resolution: '1080p',
      lowEndMode: true,
      transport: async (prompt) => {
        seenPrompts.push(prompt);
        if (prompt.includes('Creative Plan JSON:')) {
          return mockTransportResponse(VALID_MOTION_CODE);
        }
        if (prompt.includes('Review & polish this')) {
          return mockTransportResponse(VALID_MOTION_CODE);
        }
        return mockTransportResponse(planJsonEn);
      },
    },
    { qualityMode: 'best' }
  );

  assert.equal(seenPrompts.some((p) => p.includes('INACTIVE_SCRIPT_MUST_NOT_LEAK')), false);
  assert.equal(seenPrompts.some((p) => p.includes('Review & polish this')), true);
  assert.equal(resBest.videoCode.engine, 'canvas2d-code-v1');
  assert.equal(resBest.videoCode.meta.aspect, '16:9');
  assert.equal(resBest.videoCode.meta.width, 1280);
  assert.equal(resBest.videoCode.meta.height, 720);
  assert.equal(resBest.videoCode.meta.fps, 24);
  assert.equal(resBest.videoCode.scenesSummary.length, 2);

  // 2. Script mode + Skill + 9:16 + auto repair pass on broken initial code + 4:5 aspect check
  const parsedSkill = parseSkillTextSync('sk-code', [
    { name: 'direction.md', text: '# Visual Style\nUse clean cyan glows and bold numbers.' },
  ]);
  const skillRecord = {
    id: 'sk-code',
    name: 'Clean Cyan Style',
    fileNames: parsedSkill.fileNames,
    totalBytes: parsedSkill.totalBytes,
    totalChars: parsedSkill.totalChars,
    sectionCount: parsedSkill.sections.length,
    outline: parsedSkill.outline,
    keywordIndex: parsedSkill.keywordIndex,
    contentHash: parsedSkill.contentHash,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  let codeWriteAttempts = 0;
  const bnPlan = JSON.stringify({
    title: 'পরিচ্ছন্ন শক্তি',
    language: 'bn',
    totalDuration: 15,
    palette: ['#0f172a', '#1e293b', '#22c55e', '#38bdf8', '#ffffff', '#cbd5e1'],
    fontFamily: 'Noto Sans Bengali',
    visualStyle: 'Bengali kinetic typography',
    scenes: [
      {
        id: 's1',
        label: 'ভূমিকা',
        start: 0,
        end: 15,
        visualConcept: 'Glowing orb with Bengali title',
        primaryText: 'পরিচ্ছন্ন শক্তির ভবিষ্যৎ',
        secondaryText: 'টেকসই উন্নয়ন',
        motif: 'glow-orb',
        transition: 'fade',
      },
    ],
  });

  const resBnRepair = await runCodeToVideoEngine(
    {
      title: '',
      mode: 'script',
      inputMode: 'script',
      promptText: 'INACTIVE_DESCRIBE_MUST_NOT_LEAK',
      scriptText: 'পরিচ্ছন্ন শক্তির ভবিষ্যৎ আমাদের হাতে এবং নতুন সম্ভাবনা তৈরি করছে।',
      aspect: '4:5',
      duration: '15s',
      resolution: '1080p',
      skill: {
        skill: skillRecord,
        loadSections: async () => parsedSkill.sections,
      },
      transport: async (prompt) => {
        assert.equal(prompt.includes('INACTIVE_DESCRIBE_MUST_NOT_LEAK'), false);
        if (prompt.includes('Return ONLY the validated Skill Brief JSON')) {
          return mockTransportResponse(
            JSON.stringify({
              polishedText: 'পরিচ্ছন্ন শক্তির ভবিষ্যৎ আমাদের হাতে এবং নতুন সম্ভাবনা তৈরি করছে।',
              direction: {
                tone: 'Inspiring',
                structure: 'Single strong kinetic beat',
                pacing: 'Steady',
                visualNotes: 'Use emerald glow orb behind headline',
                lookHint: 'aurora',
              },
              appliedSections: ['s0'],
              howApplied: 'Applied emerald visual tone.',
              fit: 'high',
              warnings: [],
            })
          );
        }
        if (prompt.includes('Creative Plan JSON:')) {
          codeWriteAttempts += 1;
          // Return code containing banned English placeholder "Key Point" inside a Bengali video -> must trigger repair
          return mockTransportResponse(`
            function renderFrame(ctx, state, api) {
              ctx.fillStyle = '#0f172a';
              ctx.fillRect(0, 0, state.width, state.height);
              api.drawTextBox(ctx, 'Key Point', { x: 40, y: 100, maxWidth: 400, maxHeight: 200 });
            }
          `);
        }
        if (prompt.includes('Errors to fix:')) {
          codeWriteAttempts += 1;
          return mockTransportResponse(BENGALI_MOTION_CODE);
        }
        return mockTransportResponse(bnPlan);
      },
    },
    { qualityMode: 'fast' }
  );

  assert.equal(codeWriteAttempts, 2, 'Should trigger repair pass when Bengali code has English placeholder');
  assert.equal(resBnRepair.videoCode.meta.language, 'bn');
  assert.equal(resBnRepair.videoCode.meta.aspect, '4:5');
  assert.equal(resBnRepair.videoCode.meta.width, 1080);
  assert.equal(resBnRepair.videoCode.meta.height, 1350);
  assert.equal(resBnRepair.polishMeta?.applied, true);

  // 3. AI Edit updates generated code cleanly & preserves metadata
  const edited = await editGeneratedVideoCode({
    videoCode: resBest.videoCode,
    instruction: 'Change title color to emerald green',
    transport: async () => mockTransportResponse(VALID_MOTION_CODE.replace('#f8fafc', '#10b981')),
  });
  assert.match(edited.videoCode.code, /#10b981/);
  assert.equal(edited.videoCode.meta.title, resBest.videoCode.meta.title);

  // 4. Strict NO silent fallback when AI code remains invalid beyond 2 repair attempts
  await assert.rejects(
    () =>
      runCodeToVideoEngine({
        title: 'Fail Loudly',
        mode: 'idea',
        inputMode: 'describe',
        promptText: 'Create an explainer about quantum computing',
        aspect: '9:16',
        duration: '15s',
        resolution: '720p',
        transport: async (prompt) => {
          if (prompt.includes('Creative Plan JSON:') || prompt.includes('Errors to fix:')) {
            return mockTransportResponse('function renderFrame(ctx, state) { window.alert(1); }');
          }
          return mockTransportResponse(planJsonEn);
        },
      }),
    /failed verification/i
  );
});

test('persistence schemas normalize GeneratedVideoCode and keep legacy SceneDocument backward compatible', () => {
  const parsedNew = GeneratedVideoCodeSchema.parse({
    version: 1,
    engine: 'canvas2d-code-v1',
    code: VALID_MOTION_CODE,
    meta: {
      title: 'Solar Test',
      aspect: '1:1',
      width: 720,
      height: 720,
      fps: 30,
      totalDuration: 30,
      language: 'en',
      palette: ['#0b1020', '#f5c451'],
      fontFamily: 'Inter',
    },
    scenesSummary: [{ id: 's1', label: 'Intro', start: 0, end: 30 }],
  });

  const normalized = normalizeGeneratedVideoCode(parsedNew, '9:16', '1080p', 24);
  assert.equal(normalized.meta.aspect, '9:16');
  assert.equal(normalized.meta.width, 1080);
  assert.equal(normalized.meta.height, 1920);
  assert.equal(normalized.meta.fps, 24);

  // Legacy SceneDocument project without generatedVideoCode continues to parse identically
  const legacyDoc = SceneDocumentSchema.parse({
    version: 1,
    meta: {
      title: 'Legacy Project',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 30,
      totalDuration: 10,
      background: '#09090b',
      palette: ['#09090b', '#F5C451', '#60A5FA', '#F8FAFC'],
      fontFamily: 'Inter',
    },
    scenes: [
      {
        id: 'legacy_1',
        duration: 10,
        narration: 'Opening narration',
        transitionOut: { type: 'fade', duration: 0.45 },
        background: { type: 'solid', colors: ['#09090b'] },
        layers: [
          {
            id: 'txt_1',
            type: 'text',
            text: 'Legacy scene works',
            x: 0.5,
            y: 0.5,
            fontSize: 48,
            color: '#ffffff',
            animations: [],
          },
        ],
      },
    ],
  });
  assert.equal(legacyDoc.scenes.length, 1);
  assert.equal(legacyDoc.meta.title, 'Legacy Project');
});

test('buildSandboxIframeHtml inline script compiles in vm.Script, removes blocking head fonts, and posts sandbox-ready', () => {
  const html = buildSandboxIframeHtml();
  const headMatch = html.match(/<head>([\s\S]*?)<\/head>/i);
  assert.ok(headMatch, 'HTML should contain a <head> section');
  assert.equal(
    /<link\b/i.test(headMatch[1]),
    false,
    '<head> must not contain blocking <link> font stylesheets'
  );

  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(scriptMatch && scriptMatch[1].trim().length > 100, 'HTML must contain inline script');

  // Must parse cleanly with zero SyntaxError (catches unescaped template-literal newlines)
  const compiledSandbox = new vm.Script(scriptMatch[1], { filename: 'sandboxHtml-inline.js' });
  const compiledRuntime = new vm.Script(SANDBOX_RUNTIME_API_SOURCE, {
    filename: 'runtimeHelpers.js',
  });
  assert.ok(compiledSandbox && compiledRuntime);

  const portMessages = [];
  const parentMessages = [];
  const listeners = new Map();
  const mockHead = { appendChild: () => {} };
  const mockDocument = {
    head: mockHead,
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      rel: '',
      href: '',
      width: 0,
      height: 0,
      getContext: () => ({
        save() {},
        restore() {},
        clearRect() {},
        fillRect() {},
        beginPath() {},
        arc() {},
        fill() {},
        stroke() {},
      }),
    }),
    fonts: { ready: Promise.resolve(), load: () => Promise.resolve([]) },
  };
  const mockWindow = {
    parent: {
      postMessage: (msg) => {
        parentMessages.push(msg);
      },
    },
    addEventListener: (type, fn) => {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener: () => {},
  };

  const sandboxCtx = vm.createContext({
    window: mockWindow,
    self: mockWindow,
    document: mockDocument,
    navigator: {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Error,
    Promise,
    Map,
    Set,
    Function,
  });

  compiledSandbox.runInContext(sandboxCtx);
  assert.ok((listeners.get('error') || []).length > 0, 'must attach boot error listener');
  assert.ok(
    (listeners.get('unhandledrejection') || []).length > 0,
    'must attach unhandledrejection listener'
  );
  const messageHandlers = listeners.get('message') || [];
  assert.ok(messageHandlers.length > 0, 'must attach message listener for jexra-bind-port');

  const mockPort = {
    onmessage: null,
    start() {},
    close() {},
    postMessage: (msg) => {
      portMessages.push(msg);
    },
  };
  for (const fn of messageHandlers) {
    fn({ data: { type: 'jexra-bind-port' }, ports: [mockPort] });
  }
  assert.ok(
    portMessages.some((m) => m && m.type === 'sandbox-ready'),
    'sandbox inline script must post { type: "sandbox-ready" } over bound MessagePort'
  );
});

test('pickSuggestedLiteModel only returns compatible models actually present in availableModels', () => {
  const onlyFlash = [
    {
      id: 'gemini-2.5-flash',
      name: 'models/gemini-2.5-flash',
      displayName: 'Gemini 2.5 Flash',
      supportedGenerationMethods: ['generateContent'],
    },
  ];
  assert.equal(pickSuggestedLiteModel(onlyFlash, 'free', 'gemini-2.5-flash'), undefined);
  assert.equal(pickSuggestedLiteModel([], 'free', 'gemini-2.5-pro'), undefined);

  const proAndFlash = [
    ...onlyFlash,
    {
      id: 'gemini-2.5-pro',
      name: 'models/gemini-2.5-pro',
      displayName: 'Gemini 2.5 Pro',
      supportedGenerationMethods: ['generateContent'],
    },
  ];
  assert.equal(
    pickSuggestedLiteModel(proAndFlash, 'paid', 'gemini-2.5-pro'),
    'gemini-2.5-flash'
  );

  const withLite = [
    ...proAndFlash,
    {
      id: 'gemini-2.5-flash-lite',
      name: 'models/gemini-2.5-flash-lite',
      displayName: 'Gemini 2.5 Flash Lite',
      supportedGenerationMethods: ['generateContent'],
    },
  ];
  assert.equal(
    pickSuggestedLiteModel(withLite, 'free', 'gemini-2.5-flash'),
    'gemini-2.5-flash-lite'
  );
});

test('GlobalDeadline.forCodeVideoStages sums stages and grantRetryWait preserves later budgets', () => {
  const fastShort = GlobalDeadline.forCodeVideoStages({
    targetSeconds: 30,
    hasSkill: false,
    qualityMode: 'fast',
  });
  const bestWithSkill = GlobalDeadline.forCodeVideoStages({
    targetSeconds: 90,
    hasSkill: true,
    qualityMode: 'best',
  });
  assert.ok(fastShort.budgetMs >= 190_000);
  assert.ok(bestWithSkill.budgetMs > fastShort.budgetMs);

  const before = fastShort.expiresAt;
  const granted = fastShort.grantRetryWait(15_000);
  assert.equal(granted, 15_000);
  assert.equal(fastShort.expiresAt, before + 15_000);
  assert.equal(fastShort.effectiveBudgetMs(), fastShort.budgetMs + 15_000);
});

test('callGeminiStream enforces TTFT separately from post-first-token stream idle timeout', async () => {
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();

  // Case 1: Slow first token (620ms > 500ms idleTimeoutMs) succeeds when firstTokenTimeoutMs=1200
  globalThis.fetch = async (_url, init) => ({
    ok: true,
    status: 200,
    body: new ReadableStream({
      start(controller) {
        const t = setTimeout(() => {
          controller.enqueue(
            encoder.encode(
              'data: {"candidates":[{"content":{"parts":[{"text":"hello world"}]},"finishReason":"STOP"}]}\n\n'
            )
          );
          controller.close();
        }, 620);
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            try {
              controller.error(new DOMException('Aborted', 'AbortError'));
            } catch {}
          },
          { once: true }
        );
      },
    }),
  });

  try {
    const res = await callGeminiStream('test', {
      apiKey: 'AIzaTestFakeKey123456',
      model: 'gemini-2.5-flash',
      firstTokenTimeoutMs: 1200,
      idleTimeoutMs: 500,
      timeoutMs: 3000,
      maxAttempts: 1,
    });
    assert.equal(res.text, 'hello world');

    // Case 2: Fast first token, then silence > idleTimeoutMs (500ms) -> stream_idle
    globalThis.fetch = async (_url, init) => ({
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"candidates":[{"content":{"parts":[{"text":"part1"}]}}]}\n\n')
          );
          init?.signal?.addEventListener(
            'abort',
            () => {
              try {
                controller.error(new DOMException('Aborted', 'AbortError'));
              } catch {}
            },
            { once: true }
          );
        },
      }),
    });

    await assert.rejects(
      () =>
        callGeminiStream('test', {
          apiKey: 'AIzaTestFakeKey123456',
          model: 'gemini-2.5-flash',
          firstTokenTimeoutMs: 1200,
          idleTimeoutMs: 500,
          timeoutMs: 3000,
          maxAttempts: 1,
        }),
      (err) => {
        assert.ok(err instanceof GeminiApiError);
        assert.equal(err.isIdleTimeout, true);
        assert.equal(err.timeoutPhase, 'stream_idle');
        return true;
      }
    );

    // Case 3: Silence before first token > firstTokenTimeoutMs (500ms) -> ttft
    globalThis.fetch = async (_url, init) => ({
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener(
            'abort',
            () => {
              try {
                controller.error(new DOMException('Aborted', 'AbortError'));
              } catch {}
            },
            { once: true }
          );
        },
      }),
    });

    await assert.rejects(
      () =>
        callGeminiStream('test', {
          apiKey: 'AIzaTestFakeKey123456',
          model: 'gemini-2.5-flash',
          firstTokenTimeoutMs: 500,
          idleTimeoutMs: 1200,
          timeoutMs: 3000,
          maxAttempts: 1,
        }),
      (err) => {
        assert.ok(err instanceof GeminiApiError);
        assert.equal(err.isIdleTimeout, true);
        assert.equal(err.timeoutPhase, 'ttft');
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('describeGeneratorError surfaces specific stage, phase, overload, wait/elapsed technicalDetails', () => {
  const timeoutErr = new LlmTimeoutError('Stream stalled', {
    model: 'gemini-2.5-flash',
    stage: 'code-write',
    callLabel: 'code-video-write',
    timeoutPhase: 'stream_idle',
    sawOverload: true,
    attempts: 3,
    waitedMs: 6500,
    elapsedMs: 42000,
    modelChain: ['gemini-2.5-flash'],
  });
  const info = describeGeneratorError(timeoutErr, {
    currentModel: 'gemini-2.5-flash',
    availableModels: [
      {
        id: 'gemini-2.5-flash',
        name: 'models/gemini-2.5-flash',
        displayName: 'Gemini 2.5 Flash',
        supportedGenerationMethods: ['generateContent'],
      },
    ],
    keyType: 'free',
  });
  assert.equal(info.isTimeout, true);
  assert.equal(info.suggestedLiteModel, undefined);
  assert.equal(info.stage, 'code-write');
  assert.equal(info.timeoutPhase, 'stream_idle');
  assert.ok(info.technicalDetails && info.technicalDetails.length >= 5);
  const joined = info.technicalDetails.join('\n');
  assert.match(joined, /Stage: code-write \(code-video-write\)/);
  assert.match(joined, /Retry wait: 6\.5s/);
  assert.match(joined, /Elapsed: 42\.0s/);
  assert.match(joined, /Stream stalled after first token/);
  assert.match(joined, /HTTP 503/);

  const deadlineErr = new DeadlineExceededError('Budget exceeded', {
    stage: 'polish',
    callLabel: 'code-video-polish',
    elapsedMs: 215000,
    waitedMs: 14000,
    model: 'gemini-2.5-pro',
    attempts: 2,
    modelChain: ['gemini-2.5-pro'],
  });
  const deadlineInfo = describeGeneratorError(deadlineErr, { availableModels: [] });
  assert.equal(deadlineInfo.isTimeout, true);
  assert.equal(deadlineInfo.timeoutPhase, 'global_deadline');
  assert.match(deadlineInfo.technicalDetails.join('\n'), /Overall stage time budget reached/);
});

const TEST_FAILOVER_MODELS = [
  {
    id: 'gemini-2.5-pro',
    name: 'models/gemini-2.5-pro',
    displayName: 'Gemini 2.5 Pro',
    outputTokenLimit: 8192,
    supportedGenerationMethods: ['generateContent'],
  },
  {
    id: 'gemini-2.5-flash',
    name: 'models/gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    outputTokenLimit: 16384,
    supportedGenerationMethods: ['generateContent'],
  },
  {
    id: 'gemini-2.5-flash-lite',
    name: 'models/gemini-2.5-flash-lite',
    displayName: 'Gemini 2.5 Flash Lite',
    outputTokenLimit: 8192,
    supportedGenerationMethods: ['generateContent'],
  },
];

function makeSseResponse(text, finishReason = 'STOP') {
  const encoder = new TextEncoder();
  const payload = `data: ${JSON.stringify({
    candidates: [{ content: { parts: [{ text }] }, finishReason }],
    usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 10, totalTokenCount: 25 },
  })}\n\n`;
  return new Response(
    new ReadableStream({
      start(ctrl) {
        ctrl.enqueue(encoder.encode(payload));
        ctrl.close();
      },
    }),
    { status: 200 }
  );
}

test('Failover 1: stalled primary fails over to backup, emits switch toast, and enters cooldown', async () => {
  resetModelHealth();
  const toasts = [];
  const calledUrls = [];

  const mockFetch = async (url, init) => {
    const u = String(url);
    calledUrls.push(u);
    if (u.includes('gemini-2.5-pro')) {
      return new Response(
        new ReadableStream({
          start(ctrl) {
            init?.signal?.addEventListener(
              'abort',
              () => {
                try {
                  ctrl.error(new DOMException('Aborted', 'AbortError'));
                } catch {}
              },
              { once: true }
            );
          },
        }),
        { status: 200 }
      );
    }
    return makeSseResponse('{"ok":true}');
  };

  try {
    const res = await callGeminiStream('hello', {
      apiKey: 'AIzaTestFakeKey123456',
      keyType: 'paid',
      model: 'gemini-2.5-pro',
      availableModels: TEST_FAILOVER_MODELS.slice(0, 2),
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash'],
      firstTokenTimeoutMs: 500,
      idleTimeoutMs: 500,
      timeoutMs: 3500,
      onToast: (t) => toasts.push(t),
      _fetch: mockFetch,
    });

    assert.equal(res.modelUsed, 'gemini-2.5-flash');
    assert.equal(res.usedFallback, true);
    assert.deepEqual(res.modelChain, ['gemini-2.5-pro', 'gemini-2.5-flash']);
    assert.equal(calledUrls.length, 2);
    assert.ok(toasts.some((t) => /^Switched to gemini-2\.5-flash because /i.test(t.title)));
    assert.equal(isModelHealthy('gemini-2.5-pro'), false);
  } finally {
    resetModelHealth();
  }
});

test('Failover 2: primary returning 503 repeatedly switches cleanly to backup', async () => {
  resetModelHealth();
  const toasts = [];

  const mockFetch = async (url) => {
    if (String(url).includes('gemini-2.5-pro')) {
      return new Response(
        JSON.stringify({ error: { message: 'This model is currently experiencing high demand' } }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return makeSseResponse('{"recovered":"backup"}');
  };

  try {
    const res = await callGeminiStream('hello', {
      apiKey: 'AIzaTestFakeKey123456',
      keyType: 'paid',
      model: 'gemini-2.5-pro',
      availableModels: TEST_FAILOVER_MODELS.slice(0, 2),
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash'],
      maxAttempts: 2,
      onToast: (t) => toasts.push(t),
      _fetch: mockFetch,
      _sleep: async () => {},
    });

    assert.equal(res.modelUsed, 'gemini-2.5-flash');
    assert.equal(res.usedFallback, true);
    assert.deepEqual(res.modelChain, ['gemini-2.5-pro', 'gemini-2.5-flash']);
    assert.ok(toasts.some((t) => t.title.includes('Switched to gemini-2.5-flash')));
  } finally {
    resetModelHealth();
  }
});

test('Failover 3: 401/400 do not switch models, while 404 switches with backup ON and fails with backup OFF', async () => {
  resetModelHealth();
  let calls = 0;

  // 401 should fail immediately without trying backup
  await assert.rejects(
    () =>
      callGeminiStream('auth', {
        apiKey: 'AIzaBadKey123456',
        keyType: 'paid',
        model: 'gemini-2.5-pro',
        availableModels: TEST_FAILOVER_MODELS.slice(0, 2),
        backupEnabled: true,
        fallbackOrder: ['gemini-2.5-flash'],
        suppressSwitchToast: true,
        _fetch: async () => {
          calls += 1;
          return new Response(JSON.stringify({ error: { message: 'API_KEY_INVALID' } }), {
            status: 401,
          });
        },
      }),
    (err) => {
      assert.ok(err instanceof GeminiApiError);
      assert.equal(err.status, 401);
      const ui = describeGeneratorError(new LlmAuthError(err.message, { status: 401 }));
      assert.equal(ui.isAuthError, true);
      assert.match(ui.message, /API key was rejected/i);
      return true;
    }
  );
  assert.equal(calls, 1, '401 must never try backup models');

  // 400 invalid-request should not switch models
  let badCalls = 0;
  await assert.rejects(
    () =>
      callGeminiStream('bad', {
        apiKey: 'AIzaTestFakeKey123456',
        keyType: 'paid',
        model: 'gemini-2.5-pro',
        availableModels: TEST_FAILOVER_MODELS.slice(0, 2),
        backupEnabled: true,
        fallbackOrder: ['gemini-2.5-flash'],
        suppressSwitchToast: true,
        _fetch: async () => {
          badCalls += 1;
          return new Response(JSON.stringify({ error: { message: 'Invalid JSON payload field' } }), {
            status: 400,
          });
        },
      }),
    (err) => err instanceof GeminiApiError && err.status === 400
  );
  assert.equal(badCalls, 1, '400 invalid-request must not switch models');

  // 404 nonexistent primary switches when backup ON, and fails cleanly when backup OFF
  const fetch404 = async (url) => {
    if (String(url).includes('gemini-does-not-exist')) {
      return new Response(JSON.stringify({ error: { message: 'models/gemini-does-not-exist is not found' } }), {
        status: 404,
      });
    }
    return makeSseResponse('{"ok":true}');
  };

  try {
    const recovered404 = await callGeminiStream('missing-primary', {
      apiKey: 'AIzaTestFakeKey123456',
      keyType: 'paid',
      model: 'gemini-does-not-exist',
      availableModels: TEST_FAILOVER_MODELS,
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-flash'],
      suppressSwitchToast: true,
      _fetch: fetch404,
    });
    assert.equal(recovered404.usedFallback, true);
    assert.equal(recovered404.modelChain[0], 'gemini-does-not-exist');
    assert.equal(recovered404.modelUsed, 'gemini-2.5-flash');

    resetModelHealth();
    await assert.rejects(
      () =>
        callGeminiStream('missing-primary-off', {
          apiKey: 'AIzaTestFakeKey123456',
          keyType: 'paid',
          model: 'gemini-does-not-exist',
          availableModels: TEST_FAILOVER_MODELS,
          backupEnabled: false,
          suppressSwitchToast: true,
          _fetch: fetch404,
        }),
      (err) => err instanceof GeminiApiError && err.status === 404
    );
  } finally {
    resetModelHealth();
  }
});

test('Failover 4: invalid code twice on model A switches repair pass 2 to model B, and handles MAX_TOKENS truncation', async () => {
  resetModelHealth();
  const seenModels = [];
  const repairToasts = [];

  const transport = async (prompt, opts) => {
    seenModels.push({ model: opts.model, isRepair: prompt.includes('Errors to fix:'), isCompact: prompt.includes('IMPORTANT COMPACTNESS CONSTRAINT') });
    if (prompt.includes('Return JSON with keys:')) {
      return {
        text: JSON.stringify({
          title: 'Repair Test',
          language: 'en',
          totalDuration: 15,
          palette: ['#0d111a', '#161b2a', '#F5C451', '#60A5FA', '#f8fafc', '#94a3b8'],
          fontFamily: 'Inter',
          visualStyle: 'Clean motion',
          scenes: [
            {
              id: 's1',
              label: 'Opening',
              start: 0,
              end: 15,
              visualConcept: 'Gradient title reveal',
              primaryText: 'Repair Test',
              secondaryText: 'Works cleanly',
              motif: 'title-card',
              transition: 'fade',
            },
          ],
        }),
        modelUsed: opts.model,
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 40, output: 80, thoughts: 0, total: 120 },
        raw: null,
      };
    }

    // Write call: return syntax-invalid code on model A
    if (!prompt.includes('Errors to fix:')) {
      return {
        text: 'function renderFrame(ctx, state, api) { const x = ; }',
        modelUsed: 'gemini-2.5-pro',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 50, output: 20, thoughts: 0, total: 70 },
        raw: null,
      };
    }

    // Repair pass 1 (on model A) still broken; pass 2 (switched to model B) valid!
    if (opts.model === 'gemini-2.5-pro') {
      return {
        text: 'function renderFrame(ctx, state, api) { const broken = ; }',
        modelUsed: 'gemini-2.5-pro',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 40, output: 20, thoughts: 0, total: 60 },
        raw: null,
      };
    }

    return {
      text: VALID_MOTION_CODE,
      modelUsed: opts.model,
      usedFallback: true,
      attempts: 1,
      finishReason: 'STOP',
      usage: { prompt: 60, output: 220, thoughts: 0, total: 280 },
      raw: null,
    };
  };

  try {
    const out = await runCodeToVideoEngine(
      {
        title: 'Repair Test',
        mode: 'idea',
        inputMode: 'describe',
        promptText: 'A crisp 15s explainer on failover engineering.',
        scriptText: '',
        aspect: '9:16',
        duration: '15s',
        resolution: '720p',
        model: 'gemini-2.5-pro',
        availableModels: TEST_FAILOVER_MODELS,
        backupEnabled: true,
        fallbackOrder: ['gemini-2.5-flash'],
        onToast: (t) => repairToasts.push(t),
        transport,
      },
      { qualityMode: 'fast', fps: 24, availableModels: TEST_FAILOVER_MODELS }
    );

    assert.equal(out.modelUsed, 'gemini-2.5-flash');
    const repairCalls = seenModels.filter((c) => c.isRepair);
    assert.equal(repairCalls.length, 2);
    assert.equal(repairCalls[0].model, 'gemini-2.5-pro');
    assert.notEqual(repairCalls[1].model, 'gemini-2.5-pro');
    assert.ok(repairToasts.some((t) => t.title.includes('produced invalid code')));

    // Also test MAX_TOKENS truncation triggers compact rewrite on larger-output model
    const truncPrompts = [];
    const truncTransport = async (prompt, opts) => {
      truncPrompts.push({ model: opts.model, compact: prompt.includes('IMPORTANT COMPACTNESS CONSTRAINT') });
      if (prompt.includes('Return JSON with keys:')) {
        return {
          text: JSON.stringify({
            title: 'Trunc Test',
            language: 'en',
            totalDuration: 15,
            palette: ['#0d111a', '#161b2a', '#F5C451', '#60A5FA', '#f8fafc', '#94a3b8'],
            fontFamily: 'Inter',
            visualStyle: 'Minimal',
            scenes: [
              {
                id: 's1',
                label: 'Opening',
                start: 0,
                end: 15,
                visualConcept: 'Sweep',
                primaryText: 'Trunc',
                secondaryText: 'Compact',
                motif: 'bars',
                transition: 'fade',
              },
            ],
          }),
          modelUsed: opts.model,
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 30, output: 60, thoughts: 0, total: 90 },
          raw: null,
        };
      }
      if (!prompt.includes('IMPORTANT COMPACTNESS CONSTRAINT')) {
        return {
          text: 'function renderFrame(ctx, state, api) { ctx.fillRect(0, 0, state.width',
          modelUsed: 'gemini-2.5-pro',
          usedFallback: false,
          attempts: 1,
          finishReason: 'MAX_TOKENS',
          usage: { prompt: 40, output: 8192, thoughts: 0, total: 8232 },
          raw: null,
        };
      }
      return {
        text: VALID_MOTION_CODE,
        modelUsed: opts.model,
        usedFallback: opts.model !== 'gemini-2.5-pro',
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 40, output: 300, thoughts: 0, total: 340 },
        raw: null,
      };
    };

    const truncOut = await runCodeToVideoEngine(
      {
        title: 'Trunc Test',
        mode: 'idea',
        inputMode: 'describe',
        promptText: 'Short video about clean code.',
        scriptText: '',
        aspect: '9:16',
        duration: '15s',
        resolution: '720p',
        model: 'gemini-2.5-pro',
        availableModels: TEST_FAILOVER_MODELS,
        backupEnabled: true,
        fallbackOrder: ['gemini-2.5-flash'],
        suppressSwitchToast: true,
        transport: truncTransport,
      },
      { qualityMode: 'fast', fps: 24, availableModels: TEST_FAILOVER_MODELS }
    );
    const compactCall = truncPrompts.find((c) => c.compact);
    assert.ok(compactCall, 'must run compact rewrite when output hits MAX_TOKENS');
    assert.equal(compactCall.model, 'gemini-2.5-flash', 'must prefer backup with larger outputTokenLimit');
    assert.equal(truncOut.modelUsed, 'gemini-2.5-flash');
  } finally {
    resetModelHealth();
  }
});

test('Failover 5: all models fail produces one clear error listing every tried model and reason', async () => {
  resetModelHealth();

  const mockFetch = async (url) => {
    if (String(url).includes('gemini-2.5-pro')) {
      return new Response(
        JSON.stringify({ error: { message: 'This model is currently experiencing high demand' } }),
        { status: 503 }
      );
    }
    return new Response(JSON.stringify({ error: { message: 'models/gemini-2.5-flash is not found' } }), {
      status: 404,
    });
  };

  try {
    await assert.rejects(
      () =>
        callGeminiStream('all-fail', {
          apiKey: 'AIzaTestFakeKey123456',
          keyType: 'paid',
          model: 'gemini-2.5-pro',
          availableModels: TEST_FAILOVER_MODELS.slice(0, 2),
          backupEnabled: true,
          fallbackOrder: ['gemini-2.5-flash'],
          maxAttempts: 1,
          suppressSwitchToast: true,
          _fetch: mockFetch,
          _sleep: async () => {},
        }),
      (err) => {
        assert.ok(err instanceof GeminiApiError);
        assert.deepEqual(err.modelChain, ['gemini-2.5-pro', 'gemini-2.5-flash']);
        assert.match(err.message, /All 2 models failed/i);
        assert.match(err.message, /gemini-2\.5-pro.*503 overloaded/i);
        assert.match(err.message, /gemini-2\.5-flash.*404/i);

        const info = describeGeneratorError(
          new LlmBadResponseError(err.message, {
            status: err.status,
            model: err.model,
            modelChain: err.modelChain,
            modelTimings: err.modelTimings,
            switchReasons: err.switchReasons,
          })
        );
        assert.match(info.message, /gemini-2\.5-pro/i);
        assert.match(info.message, /gemini-2\.5-flash/i);
        return true;
      }
    );
  } finally {
    resetModelHealth();
  }
});

test('Failover 6: total elapsed time stays within call cap even when primary stalls', async () => {
  resetModelHealth();
  const startedAt = Date.now();

  const hangingFetch = async (_url, init) =>
    new Response(
      new ReadableStream({
        start(ctrl) {
          init?.signal?.addEventListener(
            'abort',
            () => {
              try {
                ctrl.error(new DOMException('Aborted', 'AbortError'));
              } catch {}
            },
            { once: true }
          );
        },
      }),
      { status: 200 }
    );

  try {
    await assert.rejects(
      () =>
        callGeminiStream('all-stall', {
          apiKey: 'AIzaTestFakeKey123456',
          keyType: 'paid',
          model: 'gemini-2.5-pro',
          availableModels: TEST_FAILOVER_MODELS.slice(0, 2),
          backupEnabled: true,
          fallbackOrder: ['gemini-2.5-flash'],
          firstTokenTimeoutMs: 700,
          idleTimeoutMs: 700,
          timeoutMs: 2200,
          suppressSwitchToast: true,
          _fetch: hangingFetch,
        }),
      (err) => err instanceof GeminiApiError && err.modelChain?.length === 2
    );
    const totalMs = Date.now() - startedAt;
    assert.ok(totalMs <= 2700, `expected totalMs <= 2700ms within 2200ms cap, got ${totalMs}ms`);
  } finally {
    resetModelHealth();
  }
});

test('Failover 7: reconcileFallbackOrder strips stale models without auto-adding unselected models', () => {
  const realModels = [
    { id: 'gemini-2.5-pro' },
    { id: 'gemini-2.5-flash' },
    { id: 'gemini-2.5-flash-lite' },
  ];

  assert.deepEqual(reconcileFallbackOrder([], realModels), []);
  assert.deepEqual(reconcileFallbackOrder(['deleted-old-model', 'ghost-model'], realModels), []);

  assert.deepEqual(
    reconcileFallbackOrder(['deleted-model', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'], realModels),
    ['gemini-2.5-flash-lite', 'gemini-2.5-pro']
  );

  assert.deepEqual(reconcileFallbackOrder(['gemini-2.5-pro'], []), []);
});

test('Failover 8: backup switching uses ONLY user-selected models in exact user order and never auto-adds others', async () => {
  resetModelHealth();
  const calls = [];

  const q = selectHealthyModelQueue({
    primaryModel: 'gemini-2.5-flash',
    eligibleModels: TEST_FAILOVER_MODELS,
    fallbackOrder: ['gemini-2.5-pro', 'gemini-2.5-flash-lite'],
    backupEnabled: true,
  });
  assert.deepEqual(q.queue, ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.5-flash-lite']);
  assert.equal(q.selectedBackupsCount, 2);

  // Only gemini-2.5-pro selected as backup; gemini-2.5-flash-lite exists in availableModels but MUST NOT be added
  const mockFetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('gemini-2.5-flash-lite')) {
      return makeSseResponse('{"should":"never-be-called"}');
    }
    return new Response(
      JSON.stringify({ error: { message: 'This model is currently experiencing high demand' } }),
      { status: 503 }
    );
  };

  try {
    await assert.rejects(
      () =>
        callGeminiStream('strict-order-test', {
          apiKey: 'AIzaTestFakeKey123456',
          keyType: 'paid',
          model: 'gemini-2.5-flash',
          availableModels: TEST_FAILOVER_MODELS,
          backupEnabled: true,
          fallbackOrder: ['gemini-2.5-pro'],
          maxAttempts: 1,
          suppressSwitchToast: true,
          _fetch: mockFetch,
          _sleep: async () => {},
        }),
      (err) => {
        assert.ok(err instanceof GeminiApiError);
        assert.deepEqual(err.modelChain, ['gemini-2.5-flash', 'gemini-2.5-pro']);
        assert.equal(Boolean(err.noBackupModelsSelected), false);
        return true;
      }
    );
    assert.ok(
      calls.every((u) => !u.includes('gemini-2.5-flash-lite')),
      'unselected model gemini-2.5-flash-lite must never be called automatically'
    );

    // Also verify exact user order when both backups are listed (pro before flash-lite)
    resetModelHealth();
    const orderCalls = [];
    const orderFetch = async (url) => {
      const u = String(url);
      orderCalls.push(u);
      if (u.includes('gemini-2.5-flash-lite')) {
        return makeSseResponse('{"winner":"lite"}');
      }
      if (u.includes('gemini-2.5-pro')) {
        return makeSseResponse('{"winner":"pro"}');
      }
      return new Response(JSON.stringify({ error: { message: 'overload' } }), { status: 503 });
    };

    const res = await callGeminiStream('exact-user-order', {
      apiKey: 'AIzaTestFakeKey123456',
      keyType: 'paid',
      model: 'gemini-2.5-flash',
      availableModels: TEST_FAILOVER_MODELS,
      backupEnabled: true,
      fallbackOrder: ['gemini-2.5-pro', 'gemini-2.5-flash-lite'],
      maxAttempts: 1,
      suppressSwitchToast: true,
      _fetch: orderFetch,
      _sleep: async () => {},
    });
    assert.equal(res.modelUsed, 'gemini-2.5-pro');
    assert.deepEqual(res.modelChain, ['gemini-2.5-flash', 'gemini-2.5-pro']);
    assert.ok(orderCalls.every((u) => !u.includes('gemini-2.5-flash-lite')));
  } finally {
    resetModelHealth();
  }
});

test('Failover 9: when backupEnabled is true and no backup models are selected, does not switch and shows clear error', async () => {
  resetModelHealth();
  const attemptedUrls = [];

  const mockFetch = async (url) => {
    attemptedUrls.push(String(url));
    return new Response(
      JSON.stringify({ error: { message: 'This model is currently experiencing high demand' } }),
      { status: 503 }
    );
  };

  try {
    await assert.rejects(
      () =>
        callGeminiStream('no-backups-selected', {
          apiKey: 'AIzaTestFakeKey123456',
          keyType: 'paid',
          model: 'gemini-2.5-pro',
          availableModels: TEST_FAILOVER_MODELS,
          backupEnabled: true,
          fallbackOrder: [],
          maxAttempts: 1,
          suppressSwitchToast: true,
          _fetch: mockFetch,
          _sleep: async () => {},
        }),
      (err) => {
        assert.ok(err instanceof GeminiApiError);
        assert.deepEqual(err.modelChain, ['gemini-2.5-pro']);
        assert.equal(err.noBackupModelsSelected, true);
        assert.match(err.message, /no backup models are selected in settings/i);

        const classified = classifyLlmError(err, 'gemini-2.5-pro');
        assert.equal(classified.noBackupModelsSelected, true);

        const ui = describeGeneratorError(classified, {
          currentModel: 'gemini-2.5-pro',
          availableModels: TEST_FAILOVER_MODELS,
        });
        assert.equal(ui.noBackupModelsSelected, true);
        assert.match(ui.message, /no backup models are selected in settings/i);
        assert.ok(ui.technicalDetails?.some((line) => /no backup models selected/i.test(line)));
        return true;
      }
    );

    assert.equal(attemptedUrls.length, 1);
    assert.ok(attemptedUrls[0].includes('gemini-2.5-pro'));
  } finally {
    resetModelHealth();
  }
});

test('Failover 10: repair pass 2 does not switch when fallbackOrder is empty', async () => {
  resetModelHealth();
  const seenModels = [];

  const transport = async (prompt, opts) => {
    seenModels.push(opts.model);
    if (prompt.includes('Return JSON with keys:')) {
      return {
        text: JSON.stringify({
          title: 'No Backup Repair Test',
          language: 'en',
          totalDuration: 15,
          palette: ['#0d111a', '#161b2a', '#F5C451', '#60A5FA', '#f8fafc', '#94a3b8'],
          fontFamily: 'Inter',
          visualStyle: 'Clean motion',
          scenes: [
            {
              id: 's1',
              label: 'Opening',
              start: 0,
              end: 15,
              visualConcept: 'Title reveal',
              primaryText: 'No Backup',
              secondaryText: 'Stays on primary',
              motif: 'title-card',
              transition: 'fade',
            },
          ],
        }),
        modelUsed: opts.model,
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 40, output: 80, thoughts: 0, total: 120 },
        raw: null,
      };
    }
    return {
      text: 'function renderFrame(ctx, state, api) { const broken = ; }',
      modelUsed: opts.model,
      usedFallback: false,
      attempts: 1,
      finishReason: 'STOP',
      usage: { prompt: 40, output: 20, thoughts: 0, total: 60 },
      raw: null,
    };
  };

  try {
    await assert.rejects(() =>
      runCodeToVideoEngine(
        {
          title: 'No Backup Repair Test',
          mode: 'idea',
          inputMode: 'describe',
          promptText: 'Test that repair does not switch when no backup models are selected.',
          scriptText: '',
          aspect: '9:16',
          duration: '15s',
          resolution: '720p',
          model: 'gemini-2.5-pro',
          availableModels: TEST_FAILOVER_MODELS,
          backupEnabled: true,
          fallbackOrder: [],
          suppressSwitchToast: true,
          transport,
        },
        { qualityMode: 'fast', fps: 24, availableModels: TEST_FAILOVER_MODELS }
      )
    );
    assert.ok(
      seenModels.every((m) => m === 'gemini-2.5-pro'),
      `expected all calls to stay on gemini-2.5-pro, got [${seenModels.join(',')}]`
    );
  } finally {
    resetModelHealth();
  }
});

function createRuntimeApiTester(width = 720, height = 1280) {
  const fnFactory = new vm.Script(`${SANDBOX_RUNTIME_API_SOURCE}; __apiResult = createVideoRuntimeApi();`);
  const sandbox = { Math, Number, String, Array, Object, Boolean, RegExp, Intl, __apiResult: null };
  fnFactory.runInNewContext(sandbox);
  const api = sandbox.__apiResult;

  let matrix = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const drawnTexts = [];
  const drawnRects = [];
  let pendingRect = null;

  function parsePx(font) {
    const m = String(font || '').match(/(\d+(?:\.\d+)?)px/);
    return m ? Number(m[1]) : 24;
  }

  function measureWidth(str, font) {
    const s = String(str || '');
    const px = parsePx(font);
    let w = 0;
    for (const ch of s) {
      const code = ch.codePointAt(0) || 0;
      if (/\s/.test(ch)) w += px * 0.3;
      else if (code >= 0x0980 && code <= 0x09ff) w += px * 0.58;
      else if (/[A-ZMW@]/.test(ch)) w += px * 0.68;
      else w += px * 0.52;
    }
    return w;
  }

  const ctx = {
    canvas: { width, height },
    globalAlpha: 1,
    font: '700 24px Inter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillStyle: '#fff',
    strokeStyle: '#fff',
    lineWidth: 1,
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() {
      stack.push({
        m: [...matrix],
        globalAlpha: this.globalAlpha,
        font: this.font,
        textAlign: this.textAlign,
        textBaseline: this.textBaseline,
      });
    },
    restore() {
      const prev = stack.pop();
      if (prev) {
        matrix = prev.m;
        this.globalAlpha = prev.globalAlpha;
        this.font = prev.font;
        this.textAlign = prev.textAlign;
        this.textBaseline = prev.textBaseline;
      }
    },
    translate(tx, ty) {
      matrix = [
        matrix[0],
        matrix[1],
        matrix[2],
        matrix[3],
        matrix[0] * tx + matrix[2] * ty + matrix[4],
        matrix[1] * tx + matrix[3] * ty + matrix[5],
      ];
    },
    scale(sx, sy) {
      matrix = [matrix[0] * sx, matrix[1] * sx, matrix[2] * sy, matrix[3] * sy, matrix[4], matrix[5]];
    },
    getTransform() {
      return { a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], e: matrix[4], f: matrix[5] };
    },
    beginPath() {
      pendingRect = null;
    },
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    clip() {},
    rect(x, y, w, h) {
      pendingRect = { x, y, w, h };
    },
    roundRect(x, y, w, h) {
      pendingRect = { x, y, w, h };
    },
    fill() {
      if (pendingRect) {
        drawnRects.push({
          x: matrix[4] + pendingRect.x * matrix[0],
          y: matrix[5] + pendingRect.y * matrix[3],
          w: pendingRect.w * matrix[0],
          h: pendingRect.h * matrix[3],
        });
      }
    },
    stroke() {},
    fillRect(x, y, w, h) {
      drawnRects.push({
        x: matrix[4] + x * matrix[0],
        y: matrix[5] + y * matrix[3],
        w: w * matrix[0],
        h: h * matrix[3],
      });
    },
    measureText(txt) {
      const w = measureWidth(txt, this.font);
      const align = String(this.textAlign || 'left').toLowerCase();
      const leftExt = align === 'center' ? w / 2 : align === 'right' ? w : 1;
      const rightExt = align === 'center' ? w / 2 : align === 'right' ? 1 : w;
      return {
        width: w,
        actualBoundingBoxLeft: leftExt,
        actualBoundingBoxRight: rightExt,
      };
    },
    fillText(txt, x, y) {
      const w = measureWidth(txt, this.font) * matrix[0];
      const wx = matrix[4] + x * matrix[0];
      const wy = matrix[5] + y * matrix[3];
      const align = String(this.textAlign || 'left').toLowerCase();
      const left = align === 'center' ? wx - w / 2 : align === 'right' ? wx - w : wx;
      const right = left + w;
      drawnTexts.push({
        text: String(txt),
        left,
        right,
        width: w,
        y: wy,
        fontSize: parsePx(this.font),
        align,
      });
    },
  };

  return { api, ctx, drawnTexts, drawnRects };
}

test('Bug 1 Repro (14s Bengali left-edge overflow): box-left drawTextBox and drawTextInRect keep Bengali & mixed text inside safe bounds without grapheme corruption', () => {
  const { api, ctx, drawnTexts } = createRuntimeApiTester(720, 1280);
  const safe = api.getSafeRect({ width: 720, height: 1280 });
  assert.ok(safe.x >= 48 && safe.right <= 720 - 48, `safe margin expected >= 48px, got ${safe.x}`);

  // Reproduce the exact bug pattern at t=14s: passing box left-edge x = w*0.08 with align: 'center'
  const bnHeadline = 'বাংলাদেশের সৌরশক্তি বিপ্লব এখন দ্রুত এগিয়ে চলছে প্রতিটি গ্রাম ও শহরে';
  api.drawTextBox(ctx, bnHeadline, {
    x: 720 * 0.08,
    y: 1280 * 0.45,
    maxWidth: 720 * 0.84,
    maxHeight: 280,
    fontSize: 48,
    align: 'center',
    language: 'bn',
    fontFamily: 'Noto Sans Bengali',
  });

  // Also test drawTextInRect with mixed Bengali + English and all alignments
  api.drawTextInRect(
    ctx,
    'SolarGrid ২০২৫ সালে ৪২% বৃদ্ধি পেয়েছে — বাংলাদেশের গ্রিন এনার্জি রূপান্তর',
    { x: safe.x, y: 520, w: safe.w, h: 240 },
    { fontSize: 38, align: 'left', language: 'bn', fontFamily: 'Noto Sans Bengali' }
  );
  api.drawTextInRect(
    ctx,
    'একটি দীর্ঘ বাংলা অনুচ্ছেদ যা সঠিকভাবে নিরাপদ সীমানার ভেতরে র‍্যাপ হওয়া উচিত এবং শেষ লাইনে ভাঙা যুক্তাক্ষর তৈরি করবে না',
    { x: safe.x, y: 800, w: safe.w, h: 160 },
    { fontSize: 34, maxLines: 2, align: 'right', language: 'bn', fontFamily: 'Noto Sans Bengali' }
  );

  assert.ok(drawnTexts.length >= 4, 'expected multiple wrapped text lines');
  for (const item of drawnTexts) {
    assert.ok(
      item.left >= 12,
      `expected left >= 12px (no left-edge clip), got ${item.left.toFixed(1)} for "${item.text}"`
    );
    assert.ok(
      item.right <= 720 - 12,
      `expected right <= 708px, got ${item.right.toFixed(1)} for "${item.text}"`
    );
    assert.ok(!/[\uD800-\uDFFF]/.test(item.text), 'never split UTF-16 surrogate pairs');
    assert.ok(!/\u09CD$/.test(item.text.replace(/\.\.\.$/, '')), 'never end truncated line with dangling Bengali virama');
  }

  // Gentle resting slide offset inside canvas clamps safely without leaving frame
  const beforeLen = drawnTexts.length;
  ctx.save();
  ctx.translate(-35, 0);
  api.drawTextInRect(
    ctx,
    'সুরক্ষিত বাংলা শিরোনাম',
    { x: safe.x, y: 200, w: safe.w, h: 120 },
    { fontSize: 42, align: 'left', language: 'bn' }
  );
  ctx.restore();
  for (const item of drawnTexts.slice(beforeLen)) {
    assert.ok(item.left >= 12, `gentle animated translate should clamp inside safe edge, got ${item.left}`);
  }
});

test('Bug 2 Repro (20-28s card internal padding): drawCard inner rect and legacy card drawTextBox respect internal padding', () => {
  const { api, ctx, drawnTexts } = createRuntimeApiTester(720, 1280);
  const safe = api.getSafeRect({ width: 720, height: 1280 });
  const cardRect = { x: safe.x, y: 780, w: safe.w, h: 280 };

  const inner = api.drawCard(ctx, cardRect, {
    fill: 'rgba(15, 23, 42, 0.9)',
    accentColor: '#F5C451',
    accentSide: 'left',
  });
  assert.ok(inner.padX >= 20, `expected generous horizontal card padding, got ${inner.padX}`);
  assert.ok(inner.x >= cardRect.x + inner.padX, 'inner rect must start past card left padding');

  api.drawTextInRect(
    ctx,
    'কার্ডের ভেতরের টেক্সট অবশ্যই বাম এবং ডান প্যাডিং মেনে চলবে',
    inner,
    { fontSize: 34, align: 'left', language: 'bn', fontFamily: 'Noto Sans Bengali' }
  );

  // Also test the legacy bug where a card passes x = cardX + 28 with omitted align (default center)
  const legacyPad = 32;
  api.drawTextBox(ctx, 'প্রথম ধাপের লক্ষ্য পূরণ হয়েছে', {
    x: cardRect.x + legacyPad,
    y: 480,
    maxWidth: cardRect.w - legacyPad * 2,
    maxHeight: 120,
    fontSize: 34,
    language: 'bn',
    fontFamily: 'Noto Sans Bengali',
  });

  assert.ok(drawnTexts.length >= 2);
  for (const item of drawnTexts) {
    assert.ok(
      item.left >= cardRect.x + 20,
      `card text too close or outside left edge: left=${item.left.toFixed(1)}, cardX=${cardRect.x}`
    );
    assert.ok(
      item.right <= cardRect.x + cardRect.w - 20,
      `card text exceeds right padding: right=${item.right.toFixed(1)}, cardRight=${cardRect.x + cardRect.w}`
    );
  }
});

test('Multi-aspect (9:16, 16:9, 1:1, 4:5) & multi-resolution (480p, 720p, 1080p) render cleanly via shared sandbox helpers', () => {
  const html = buildSandboxIframeHtml();
  assert.ok(html.includes('getSafeRect'), 'sandbox HTML exposes getSafeRect');
  assert.ok(html.includes('drawCard'), 'sandbox HTML exposes drawCard');
  assert.ok(html.includes('drawTextInRect'), 'sandbox HTML exposes drawTextInRect');

  const safeLayoutCode = `
function renderFrame(ctx, state, api) {
  const safe = api.getSafeRect(state);
  const bg = ctx.createLinearGradient(0, 0, state.width, state.height);
  bg.addColorStop(0, '#0b1020');
  bg.addColorStop(1, '#1a2340');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, state.width, state.height);

  const st1 = api.sceneTiming(state.t, 0, 15, 0.4, 0.4);
  if (st1.active) {
    ctx.save();
    ctx.globalAlpha = st1.opacity;
    api.drawTextInRect(
      ctx,
      'পরিচ্ছন্ন শক্তির নতুন অধ্যায় শুরু হচ্ছে আজ',
      { x: safe.x, y: safe.y, w: safe.w, h: safe.h * 0.28 },
      { fontSize: Math.round(safe.S * 0.072), fontWeight: 700, color: '#F8FAFC', align: 'center', language: 'bn' }
    );
    api.drawProgressRing(ctx, safe.cx, safe.y + safe.h * 0.48, safe.S * 0.12, safe.S * 0.016, st1.progress, 'rgba(255,255,255,0.16)', '#F5C451');
    const inner = api.drawCard(ctx, { x: safe.x, y: safe.y + safe.h * 0.68, w: safe.w, h: safe.h * 0.26 }, { accentColor: '#F5C451' });
    api.drawTextInRect(
      ctx,
      'প্রতি বছর ৪২% বেশি উৎপাদন এবং নির্ভরযোগ্য গ্রিড সরবরাহ',
      inner,
      { fontSize: Math.round(safe.S * 0.044), color: '#E2E8F0', align: 'left', language: 'bn' }
    );
    ctx.restore();
  }

  const st2 = api.sceneTiming(state.t, 15, 30, 0.4, 0.3);
  if (st2.active) {
    ctx.save();
    ctx.globalAlpha = st2.opacity;
    const card2 = api.drawCard(ctx, { x: safe.x, y: safe.y + safe.h * 0.1, w: safe.w, h: safe.h * 0.35 }, { accentColor: '#38BDF8', accentSide: 'top' });
    api.drawTextInRect(
      ctx,
      'SolarGrid 2026 Growth & Reliability Report',
      card2,
      { fontSize: Math.round(safe.S * 0.056), fontWeight: 700, color: '#F8FAFC', align: 'center', language: 'en' }
    );
    api.drawTextInRect(
      ctx,
      'Balanced lower caption inside safe region',
      { x: safe.x, y: safe.y + safe.h * 0.62, w: safe.w, h: safe.h * 0.26 },
      { fontSize: Math.round(safe.S * 0.042), color: '#CBD5E1', align: 'center', language: 'en' }
    );
    ctx.restore();
  }
}
`;

  const targets = [
    { aspect: '9:16', width: 480, height: 854 },
    { aspect: '9:16', width: 720, height: 1280 },
    { aspect: '9:16', width: 1080, height: 1920 },
    { aspect: '16:9', width: 1280, height: 720 },
    { aspect: '16:9', width: 1920, height: 1080 },
    { aspect: '1:1', width: 720, height: 720 },
    { aspect: '4:5', width: 720, height: 900 },
  ];

  for (const t of targets) {
    const res = runHeadlessCodeSmokeTest({
      code: safeLayoutCode,
      meta: {
        title: 'Multi Aspect Smoke',
        aspect: t.aspect,
        width: t.width,
        height: t.height,
        fps: 24,
        totalDuration: 30,
        language: 'bn',
      },
      sceneMidpoints: [7.5, 14, 24],
    });
    assert.equal(
      res.ok,
      true,
      `expected ${t.aspect} ${t.width}x${t.height} to pass headless audit, got errors: ${res.errors.join(' | ')}`
    );
  }
});

test('Headless evaluator catches left-edge overflow, card padding violation, and overlapping text; Stage 3 auto-repairs', async () => {
  // 1) Left-edge overflow at 14s
  const clippedCode = `
function renderFrame(ctx, state) {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, state.width, state.height);
  if (state.t >= 12 && state.t <= 18) {
    ctx.font = '700 44px Noto Sans Bengali';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText('বাম দিকে কেটে যাওয়া বাংলা টেক্সট', -40, 640);
  } else {
    ctx.font = '700 40px Inter';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText('Safe frame', state.width / 2, state.height / 2);
  }
}
`;
  const clippedRes = runHeadlessCodeSmokeTest({
    code: clippedCode,
    meta: { title: 'Clip', aspect: '9:16', width: 720, height: 1280, fps: 24, totalDuration: 30, language: 'bn' },
    sceneMidpoints: [14],
  });
  assert.equal(clippedRes.ok, false);
  assert.ok(clippedRes.errors.some((e) => /overflow/i.test(e)));

  // 2) Card internal padding violation at 24s
  const unpaddedCardCode = `
function renderFrame(ctx, state) {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, state.width, state.height);
  ctx.fillStyle = 'rgba(30,41,59,0.9)';
  ctx.beginPath();
  ctx.roundRect(80, 760, 560, 260, 18);
  ctx.fill();
  ctx.font = '600 32px Inter';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.fillText('Text hugging card left border', 82, 860);
}
`;
  const cardRes = runHeadlessCodeSmokeTest({
    code: unpaddedCardCode,
    meta: { title: 'Card', aspect: '9:16', width: 720, height: 1280, fps: 24, totalDuration: 30, language: 'en' },
    sceneMidpoints: [24],
  });
  assert.equal(cardRes.ok, false);
  assert.ok(cardRes.errors.some((e) => /violates card padding/i.test(e)));

  // 3) Overlapping text lines
  const overlapCode = `
function renderFrame(ctx, state) {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, state.width, state.height);
  ctx.font = '700 44px Inter';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('First Headline Overlapping', state.width / 2, 500);
  ctx.fillText('Second Headline Same Spot', state.width / 2, 508);
}
`;
  const overlapRes = runHeadlessCodeSmokeTest({
    code: overlapCode,
    meta: { title: 'Overlap', aspect: '9:16', width: 720, height: 1280, fps: 24, totalDuration: 15, language: 'en' },
  });
  assert.equal(overlapRes.ok, false);
  assert.ok(overlapRes.errors.some((e) => /overlapping text/i.test(e)));

  // 4) Engine catches clipped Stage 2 code at scene midpoint 14s and triggers Stage 3 repair
  let repairPromptSeen = '';
  const transport = async (prompt) => {
    if (prompt.includes('Return JSON with keys:')) {
      return {
        text: JSON.stringify({
          title: 'সৌরশক্তি গল্প',
          language: 'bn',
          totalDuration: 30,
          palette: ['#0b1020', '#162038', '#F5C451', '#38BDF8', '#f8fafc', '#94a3b8'],
          fontFamily: 'Noto Sans Bengali',
          visualStyle: 'Bespoke Bengali motion',
          scenes: [
            { id: 's1', label: 'শুরু', start: 0, end: 10, visualConcept: 'Intro', primaryText: 'সৌরশক্তি', secondaryText: 'নতুন শুরু', motif: 'ring', transition: 'fade' },
            { id: 's2', label: 'মূল তথ্য', start: 10, end: 20, visualConcept: 'Mid', primaryText: 'বাংলা তথ্য', secondaryText: 'দ্রুত উন্নতি', motif: 'chart', transition: 'fade' },
            { id: 's3', label: 'উপসংহার', start: 20, end: 30, visualConcept: 'Card', primaryText: 'সফল ফলাফল', secondaryText: 'নিরাপদ ভবিষ্যৎ', motif: 'card', transition: 'fade' },
          ],
        }),
        modelUsed: 'gemini-2.5-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 40, output: 100, thoughts: 0, total: 140 },
        raw: null,
      };
    }
    if (prompt.includes('Errors to fix:')) {
      repairPromptSeen = prompt;
      return {
        text: `
function renderFrame(ctx, state, api) {
  const safe = api.getSafeRect(state);
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, state.width, state.height);
  const inner = api.drawCard(ctx, { x: safe.x, y: safe.y + safe.h * 0.35, w: safe.w, h: safe.h * 0.3 }, { accentColor: '#F5C451' });
  api.drawTextInRect(ctx, 'বাংলাদেশের সৌরশক্তি দ্রুত এগিয়ে যাচ্ছে', inner, { fontSize: Math.round(safe.S * 0.052), color: '#f8fafc', align: 'left', language: 'bn' });
}
`,
        modelUsed: 'gemini-2.5-flash',
        usedFallback: false,
        attempts: 1,
        finishReason: 'STOP',
        usage: { prompt: 50, output: 100, thoughts: 0, total: 150 },
        raw: null,
      };
    }
    return {
      text: clippedCode,
      modelUsed: 'gemini-2.5-flash',
      usedFallback: false,
      attempts: 1,
      finishReason: 'STOP',
      usage: { prompt: 50, output: 100, thoughts: 0, total: 150 },
      raw: null,
    };
  };

  const result = await runCodeToVideoEngine(
    {
      title: 'সৌরশক্তি গল্প',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'বাংলাদেশের সৌরশক্তি অগ্রগতি নিয়ে একটি ৩০ সেকেন্ডের ভিডিও তৈরি করো।',
      scriptText: '',
      aspect: '9:16',
      duration: '30s',
      resolution: '720p',
      model: 'gemini-2.5-flash',
      availableModels: TEST_FAILOVER_MODELS,
      suppressSwitchToast: true,
      transport,
    },
    { qualityMode: 'fast', fps: 24, availableModels: TEST_FAILOVER_MODELS }
  );

  assert.ok(repairPromptSeen.includes('Errors to fix:'), 'expected Stage 3 repair to be triggered for clipped layout');
  assert.ok(/overflow/i.test(repairPromptSeen), 'expected overflow diagnostic in repair prompt');
  assert.ok(result.videoCode.code.includes('api.drawTextInRect'), 'expected repaired code to be returned');
});



