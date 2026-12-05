import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GeneratedVideoCodeSchema,
  normalizeGeneratedVideoCode,
} from '../lib/codeVideo/types.ts';
import {
  stripCodeMarkdownFences,
  validateGeneratedVideoCode,
} from '../lib/codeVideo/codeValidator.ts';
import { runHeadlessCodeSmokeTest } from '../lib/codeVideo/headlessEvaluator.ts';
import { runCodeToVideoEngine, editGeneratedVideoCode } from '../services/engine/codeGenerator.ts';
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
