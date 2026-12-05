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
import { callGeminiStream, GeminiApiError } from '../services/gemini.ts';
import { describeGeneratorError, pickSuggestedLiteModel } from '../services/videoGenerator.ts';
import { LlmTimeoutError } from '../lib/llm/provider.ts';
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

