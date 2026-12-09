import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import { validateGeneratedVideoCode } from '../lib/codeVideo/codeValidator.ts';
import { runHeadlessCodeSmokeTest } from '../lib/codeVideo/headlessEvaluator.ts';
import {
  LANDSCAPE_LAYOUTS,
  PORTRAIT_LAYOUTS,
  buildDefaultCreativeDirection,
  validateAndFixStoryboard,
} from '../lib/engine/creativeDirection.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import { measurePlanOutputTokens } from '../lib/engine/planTokenBudget.ts';
import {
  computeSceneTelemetrySummary,
  extractCalledApiHelpers,
} from '../lib/engine/sceneTelemetry.ts';
import {
  clearGenerationHistory,
  formatGenerationRecordReport,
  saveGenerationReportToHistory,
} from '../lib/engine/generationInspector.ts';
import { runCodeToVideoEngine } from '../services/engine/codeGenerator.ts';

function compileRuntimeApi() {
  const ctx = {};
  vm.runInNewContext(`${SANDBOX_RUNTIME_API_SOURCE}\nthis.__api = createVideoRuntimeApi();`, ctx);
  return ctx.__api;
}

function makeFakeCanvasContext(w = 720, h = 1280) {
  const ops = [];
  const texts = [];
  const stateStack = [];
  const grad = { addColorStop() {} };
  const ctx = {
    canvas: { width: w, height: h },
    fillStyle: '#000000',
    strokeStyle: '#ffffff',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '700 24px Inter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    save() {
      stateStack.push({ globalAlpha: ctx.globalAlpha, font: ctx.font });
      ops.push('save');
    },
    restore() {
      const s = stateStack.pop();
      if (s) {
        ctx.globalAlpha = s.globalAlpha;
        ctx.font = s.font;
      }
      ops.push('restore');
    },
    translate(x, y) { ops.push(['translate', x, y]); },
    scale(x, y) { ops.push(['scale', x, y]); },
    rotate(a) { ops.push(['rotate', a]); },
    getTransform() { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    rect(x, y, rw, rh) { ops.push(['rect', x, y, rw, rh]); },
    roundRect(x, y, rw, rh) { ops.push(['roundRect', x, y, rw, rh]); },
    quadraticCurveTo() {},
    bezierCurveTo() {},
    clip() { ops.push('clip'); },
    fill() { ops.push('fill'); },
    stroke() { ops.push('stroke'); },
    fillRect(x, y, rw, rh) { ops.push(['fillRect', x, y, rw, rh]); },
    strokeRect() {},
    clearRect() {},
    fillText(t, x, y) {
      texts.push(String(t));
      ops.push(['fillText', String(t), x, y]);
    },
    strokeText() {},
    drawImage() {},
    setLineDash() {},
    getLineDash() { return []; },
    createLinearGradient() { return grad; },
    createRadialGradient() { return grad; },
    measureText(txt) {
      const len = String(txt || '').length;
      return {
        width: Math.max(4, len * 14),
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: Math.max(4, len * 14),
        actualBoundingBoxAscent: 18,
        actualBoundingBoxDescent: 5,
      };
    },
    _ops: ops,
    _texts: texts,
  };
  return ctx;
}

function rectsOverlap(a, b, tol = 2) {
  const ix = Math.min(a.right, b.right) - Math.max(a.x, b.x);
  const iy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
  return ix > tol && iy > tol;
}

test('1. All 6 api.transition presets animate enter/hold/exit cleanly and unknown falls back safely', () => {
  const api = compileRuntimeApi();
  const state = { width: 720, height: 1280 };
  const presets = ['crossfade', 'accent-wipe', 'slide-left', 'scale-through', 'wipe-up', 'zoom-in'];

  for (const preset of presets) {
    // At exact boundaries -> not drawn / opacity 0
    const ctxStart = makeFakeCanvasContext();
    const infoBoundary = api.transition(ctxStart, state, 0, 0, 5, preset, preset, () => {
      throw new Error('Should not draw when t === start boundary');
    });
    assert.equal(infoBoundary.visible, false);
    assert.equal(infoBoundary.opacity, 0);

    // Mid-enter transition at +0.24s -> drawn cleanly with balanced save/restore
    const ctxMidEnter = makeFakeCanvasContext();
    let enterDrawn = 0;
    const infoEnter = api.transition(ctxMidEnter, state, 0.24, 0, 5, preset, preset, (info) => {
      enterDrawn += 1;
      assert.equal(info.visible, true);
      assert.ok(info.opacity > 0.2 && info.opacity <= 1);
      ctxMidEnter.fillRect(100, 100, 100, 100);
    }, { accentColor: '#38bdf8' });
    assert.equal(enterDrawn, 1);
    assert.equal(infoEnter.transIn, preset);
    const saves = ctxMidEnter._ops.filter((o) => o === 'save').length;
    const restores = ctxMidEnter._ops.filter((o) => o === 'restore').length;
    assert.equal(saves, restores, `Unbalanced save/restore for ${preset}`);

    // Hold midpoint -> opacity 1
    const ctxHold = makeFakeCanvasContext();
    const infoHold = api.transition(ctxHold, state, 2.5, 0, 5, preset, preset, () => {
      ctxHold.fillRect(100, 100, 100, 100);
    });
    assert.equal(infoHold.opacity, 1);

    // Mid-exit at end - 0.22s -> drawn cleanly
    const ctxExit = makeFakeCanvasContext();
    let exitDrawn = 0;
    api.transition(ctxExit, state, 4.78, 0, 5, preset, preset, (info) => {
      exitDrawn += 1;
      assert.equal(info.visible, true);
    });
    assert.equal(exitDrawn, 1);
  }

  // Unknown transition falls back safely to crossfade
  const ctxFallback = makeFakeCanvasContext();
  const infoFb = api.transition(ctxFallback, state, 2.5, 0, 5, 'nonexistent-wipe', 'weird-out', () => {});
  assert.equal(infoFb.transIn, 'crossfade');
  assert.equal(infoFb.transOut, 'crossfade');
});

test('2. api.cam and api.motion.idle create continuous non-static motion across all presets', () => {
  const api = compileRuntimeApi();
  const state = { width: 720, height: 1280 };

  for (const mode of ['push-in', 'pan', 'parallax', 'none', 'unknown-mode']) {
    const s0 = api.cam.compute(state, 0.5, 5, mode);
    const s1 = api.cam.compute(state, 1.5, 5, mode);
    const s2 = api.cam.compute(state, 2.5, 5, mode);
    const delta01 =
      Math.abs(s1.scale - s0.scale) * 100 + Math.abs(s1.tx - s0.tx) + Math.abs(s1.ty - s0.ty);
    const delta12 =
      Math.abs(s2.scale - s1.scale) * 100 + Math.abs(s2.tx - s1.tx) + Math.abs(s2.ty - s1.ty);
    assert.ok(delta01 > 0.05, `Camera "${mode}" froze between 0.5s and 1.5s (${delta01})`);
    assert.ok(delta12 > 0.05, `Camera "${mode}" froze between 1.5s and 2.5s (${delta12})`);
  }

  for (const idleMode of ['float', 'pulse', 'sway', 'orbit']) {
    const i0 = api.motion.idle(0.5, idleMode, { S: 720 });
    const i1 = api.motion.idle(1.2, idleMode, { S: 720 });
    const d =
      Math.abs(i1.dx - i0.dx) +
      Math.abs(i1.dy - i0.dy) +
      Math.abs(i1.scale - i0.scale) * 100 +
      Math.abs(i1.rot - i0.rot) * 100;
    assert.ok(d > 0.05, `Idle "${idleMode}" stayed static (${d})`);
  }

  // Parallax layers separate near vs far depths
  const ctx = makeFakeCanvasContext();
  const bg = api.cam.layer(ctx, state, 1.8, 5, 0.3, () => {});
  const fg = api.cam.layer(ctx, state, 1.8, 5, 1.4, () => {});
  assert.ok(Math.abs(fg.dx) > Math.abs(bg.dx) || Math.abs(fg.dy) > Math.abs(bg.dy));
});

test('3. All 6 portrait & 6 landscape api.layout boxes are non-overlapping inside safe margins with portrait hero 40-60% width', () => {
  const api = compileRuntimeApi();

  // Portrait 9:16
  const pState = { width: 720, height: 1280 };
  for (const name of PORTRAIT_LAYOUTS) {
    const L = api.layout(name, pState);
    assert.equal(L.name, name);
    assert.equal(L.isPortrait, true);
    assert.ok(L.hero.w >= pState.width * 0.40 && L.hero.w <= pState.width * 0.60,
      `Portrait ${name} hero.w=${L.hero.w} outside 40-60% of ${pState.width}`);
    assert.ok(L.hero.size > 0);
    for (const box of [L.badge, L.title, L.hero, L.caption]) {
      assert.ok(box.x >= L.safe.x - 1, `${name} box.x out of safe left`);
      assert.ok(box.right <= L.safe.right + 1, `${name} box.right out of safe right`);
      assert.ok(box.y >= L.safe.y - 1, `${name} box.y out of safe top`);
      assert.ok(box.bottom <= L.safe.bottom + 1, `${name} box.bottom out of safe bottom`);
    }
    const zones = [L.badge, L.title, L.hero, L.caption];
    for (let i = 0; i < zones.length; i++) {
      for (let j = i + 1; j < zones.length; j++) {
        assert.equal(rectsOverlap(zones[i], zones[j]), false, `Portrait ${name} boxes ${i} & ${j} overlapped`);
      }
    }
  }

  // Landscape 16:9
  const lState = { width: 1280, height: 720 };
  for (const name of LANDSCAPE_LAYOUTS) {
    const L = api.layout(name, lState);
    assert.equal(L.name, name);
    assert.equal(L.isPortrait, false);
    const zones = [L.badge, L.title, L.hero, L.caption];
    for (const box of zones) {
      assert.ok(box.x >= L.safe.x - 1 && box.right <= L.safe.right + 1);
      assert.ok(box.y >= L.safe.y - 1 && box.bottom <= L.safe.bottom + 1);
    }
    for (let i = 0; i < zones.length; i++) {
      for (let j = i + 1; j < zones.length; j++) {
        assert.equal(rectsOverlap(zones[i], zones[j]), false, `Landscape ${name} boxes ${i} & ${j} overlapped`);
      }
    }
  }

  // Fallback on unknown layout
  const fbP = api.layout('unknown-weird-layout', pState);
  assert.equal(fbP.name, 'centered-hero');
  const fbL = api.layout('unknown-weird-layout', lState);
  assert.equal(fbL.name, 'split-left');
});

test('4. api.motion stagger, emphasis, exit, and captionWords (Latin, Bengali conjunct integrity, Arabic RTL) execute cleanly', () => {
  const api = compileRuntimeApi();

  // Stagger reveals sequentially
  const st0 = api.motion.stagger(0, 0.25);
  const st2 = api.motion.stagger(2, 0.25);
  assert.ok(st0.alpha > st2.alpha, `Expected stagger 0 (${st0.alpha}) > stagger 2 (${st2.alpha})`);

  // Emphasis peaks mid-scene
  const empStart = api.motion.emphasis(0.1, 4, 'pop');
  const empMid = api.motion.emphasis(1.9, 4, 'pop');
  assert.ok(empMid.intensity > empStart.intensity);

  // CaptionWords splits on whitespace ONLY (never corrupting Bengali conjuncts)
  const ctxBn = makeFakeCanvasContext(720, 1280);
  const bnText = 'পরিচ্ছন্ন সৌরশক্তি বাংলাদেশে বিস্তার';
  const bnRes = api.motion.captionWords(ctxBn, bnText, { x: 60, y: 800, w: 600, h: 180 }, {
    progress: 0.55,
    fontSize: 32,
    language: 'bn',
    fontFamily: 'Noto Sans Bengali',
    accentColor: '#f59e0b',
  });
  assert.equal(bnRes.lines.length >= 1, true);
  assert.deepEqual(ctxBn._texts, bnText.split(/\s+/));

  // RTL Arabic preserves whole string intact
  const ctxAr = makeFakeCanvasContext(720, 1280);
  const arText = 'الطاقة الشمسية النظيفة تنمو بسرعة';
  api.motion.captionWords(ctxAr, arText, { x: 60, y: 800, w: 600, h: 180 }, {
    progress: 0.5,
    fontSize: 32,
    language: 'ar',
    fontFamily: 'Noto Naskh Arabic',
  });
  assert.equal(ctxAr._texts.some((t) => t.includes('الطاقة')), true);

  // End-to-end headless smoke test using ALL new runtime helpers across 6 portrait scenes (all 6 layouts + transitions)
  const fullChoreographyCode = `
const SCENES = ${JSON.stringify(
    PORTRAIT_LAYOUTS.map((layout, idx) => ({
      id: `scene_${idx + 1}`,
      start: idx * 5,
      end: (idx + 1) * 5,
      layout,
      transitionIn: ['crossfade', 'accent-wipe', 'slide-left', 'scale-through', 'wipe-up', 'zoom-in'][idx],
      transitionOut: ['accent-wipe', 'slide-left', 'scale-through', 'wipe-up', 'zoom-in', 'crossfade'][idx],
      camera: ['push-in', 'pan', 'parallax', 'push-in', 'pan', 'parallax'][idx],
      idle: ['float', 'pulse', 'sway', 'orbit', 'float', 'pulse'][idx],
      badge: 'STEP ' + (idx + 1),
      title: 'Step ' + (idx + 1) + ' Dynamic Headline',
      caption: 'Smooth continuous motion inside safe bounds',
    }))
  )};

function renderFrame(ctx, state, api) {
  const safe = api.getSafeRect(state);
  const grad = ctx.createLinearGradient(0, 0, state.width, state.height);
  grad.addColorStop(0, '#09090B');
  grad.addColorStop(1, '#18181B');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, state.width, state.height);
  api.drawGridBackground(ctx, state.width, state.height, 64, 'rgba(56,189,248,0.08)', state.t * 14, state.t * 9);

  for (let i = 0; i < SCENES.length; i++) {
    const sc = SCENES[i];
    api.transition(ctx, state, state.t, sc.start, sc.end, sc.transitionIn, sc.transitionOut, function(info) {
      const L = api.layout(sc.layout, state);
      api.cam(ctx, state, info.localT, info.duration, sc.camera, function() {
        const bStag = api.motion.stagger(0, info.localT);
        const idl = api.motion.idle(info.localT, sc.idle, { S: L.safe.S });
        const innerBadge = api.drawCard(ctx, L.badge, { fill: '#1E293B', stroke: '#38BDF8', alpha: bStag.alpha, padX: 12, padY: 6 });
        api.drawTextInRect(ctx, sc.badge, innerBadge, { fontSize: Math.round(L.safe.S * 0.032), fontWeight: 700, color: '#38BDF8', align: 'center', language: state.language });
        api.drawTextInRect(ctx, sc.title, L.title, { fontSize: Math.round(L.safe.S * 0.056), fontWeight: 800, color: '#F8FAFC', align: L.align, language: state.language });
        api.drawGlowOrb(ctx, L.hero.cx + idl.dx, L.hero.cy + idl.dy, L.hero.size * 0.36 * idl.scale, '#38BDF8', 0.32);
        api.drawProgressRing(ctx, L.hero.cx + idl.dx, L.hero.cy + idl.dy, L.hero.size * 0.28 * idl.scale, info.progress, { trackColor: '#1E293B', fillColor: '#F59E0B', lineWidth: 10 });
        const innerCap = api.drawCard(ctx, L.caption, { fill: '#141B2D', stroke: '#334155', accentColor: '#F59E0B', padX: 18, padY: 14 });
        api.motion.captionWords(ctx, sc.caption, innerCap, { localT: info.localT, dur: info.duration, fontSize: Math.round(L.safe.S * 0.036), color: '#F8FAFC', accentColor: '#F59E0B', language: state.language });
      });
    }, { accentColor: '#F59E0B' });
  }
}
`;

  const val = validateGeneratedVideoCode(fullChoreographyCode);
  assert.equal(val.ok, true, `Validation failed: ${val.errors.join('; ')}`);

  const smoke = runHeadlessCodeSmokeTest({
    code: fullChoreographyCode,
    meta: { title: 'Choreography Test', aspect: '9:16', width: 720, height: 1280, fps: 24, totalDuration: 30, language: 'en' },
    sceneMidpoints: [2.5, 7.5, 12.5, 17.5, 22.5, 27.5],
    transitionSamples: [0.24, 5.24, 10.24, 15.24],
  });
  assert.equal(smoke.ok, true, `Headless smoke test failed: ${smoke.errors.join('; ')}`);
  assert.ok(smoke.framesTested >= 10);
});

test('5. Slim plan schema lowers tokens/scene meaningfully and storyboard validator removes consecutive repeats', () => {
  const descMeasure = measurePlanOutputTokens({ sceneCounts: [6, 8, 12, 16], isScriptMode: false, compact: false });
  const scriptMeasure = measurePlanOutputTokens({ sceneCounts: [6, 8, 12, 16], isScriptMode: true, compact: false });

  // BEFORE was 515 (Describe) and 611 (Script) -> verify >45% reduction while >100
  assert.ok(descMeasure.tokensPerScene > 100 && descMeasure.tokensPerScene < 280, `Describe tokensPerScene=${descMeasure.tokensPerScene}`);
  assert.ok(scriptMeasure.tokensPerScene > 100 && scriptMeasure.tokensPerScene < 280, `Script tokensPerScene=${scriptMeasure.tokensPerScene}`);

  const analysis = analyzeEngineInput({
    title: 'Pipeline',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain engine cooling, fuel delivery, monitoring, and safety checks.',
    scriptText: '',
    duration: '30s',
  });
  const dir = buildDefaultCreativeDirection({ analysis });
  const repeatedScenes = Array.from({ length: 6 }, (_, i) => ({
    id: `scene_${i + 1}`,
    label: `Beat ${i + 1}`,
    start: i * 5,
    end: (i + 1) * 5,
    visualConcept: `Concept ${i + 1}`,
    primaryText: `Step ${i + 1} Key Outcome`,
    secondaryText: `Detail metric ${i + 1}`,
    motif: 'radial-ring',
    transition: 'crossfade',
    transitionIn: 'crossfade',
    composition: { focalPoint: 'Center', layout: 'centered-hero' },
    visualMedium: ['diagram', 'chart', 'metaphor', 'geometric_motion'][i % 4],
    visualNeed: 'comparison',
  }));

  const fixed = validateAndFixStoryboard({ direction: dir, scenes: repeatedScenes, aspect: '9:16' });
  assert.equal(fixed.diversityAfter.maxConsecutiveRepeat, 0);
  const telemetry = computeSceneTelemetrySummary(fixed.scenes, 'api.transition(ctx, state, t, 0, 5, "accent-wipe", "slide-left", fn);');
  assert.equal(telemetry.layoutConsecutiveRepeats, 0);
  assert.equal(telemetry.layoutMaxRepeatStreak, 1);
  assert.equal(telemetry.opacityOnlyScenesCount, 0);
});

test('6. Scene telemetry & inspector record structural metrics cleanly with zero prompt/key leaks and Fast mode adds 0 extra AI calls', async () => {
  clearGenerationHistory();
  const secretMarker = 'SECRET_USER_PROMPT_SHOULD_NOT_LEAK_XYZ';
  const secretKey = 'AIzaSyFakeSecretKey1234567890';
  let callCount = 0;

  const res = await runCodeToVideoEngine(
    {
      title: 'Telemetry Test',
      mode: 'idea',
      inputMode: 'describe',
      promptText: `${secretMarker} Explain fuel pumps safely in 15 seconds.`,
      scriptText: '',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      qualityMode: 'fast',
      transport: async (prompt) => {
        callCount += 1;
        if (prompt.includes('Return JSON with keys:')) {
          return {
            text: JSON.stringify({
              title: 'Fuel Flow',
              language: 'en',
              totalDuration: 15,
              scenes: [
                { id: 's1', label: 'Start', start: 0, end: 5, visualConcept: 'Pump', primaryText: 'Clean Fuel Start', secondaryText: 'First stage', motif: 'a', layout: 'centered-hero', camera: 'push-in', transition: 'crossfade', transitionIn: 'crossfade', motion: 'fade-rise+float', visualMedium: 'literal_illustration', visualNeed: 'literal_subject', visual: 'Fuel pump beside flow meter', complexity: 'high' },
                { id: 's2', label: 'Filter', start: 5, end: 10, visualConcept: 'Shield', primaryText: 'Filtered Purity', secondaryText: 'Second stage', motif: 'b', layout: 'stacked-zones', camera: 'pan', transition: 'accent-wipe', transitionIn: 'accent-wipe', motion: 'pop+pulse', visualMedium: 'diagram', visualNeed: 'comparison', complexity: 'medium' },
                { id: 's3', label: 'Finish', start: 10, end: 15, visualConcept: 'Gauge', primaryText: 'Peak Efficiency', secondaryText: 'Final result', motif: 'c', layout: 'split-vertical', camera: 'parallax', transition: 'wipe-up', transitionIn: 'wipe-up', motion: 'slide-left+sway', visualMedium: 'chart', visualNeed: 'chart', complexity: 'high' },
              ],
            }),
            modelUsed: 'gemini-2.5-flash',
            usedFallback: false,
            attempts: 1,
            finishReason: 'STOP',
            usage: { prompt: 300, output: 550, thoughts: 0, total: 850 },
            raw: null,
          };
        }
        return {
          text: `
function renderFrame(ctx, state, api) {
  const safe = api.getSafeRect(state);
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, state.width, state.height);
  api.transition(ctx, state, state.t, 0, 15, 'accent-wipe', 'wipe-up', function(info) {
    const L = api.layout('stacked-zones', state);
    api.cam(ctx, state, info.localT, info.duration, 'push-in', function() {
      const idl = api.motion.idle(info.localT, 'float', { S: L.safe.S });
      api.drawGlowOrb(ctx, L.hero.cx + idl.dx, L.hero.cy + idl.dy, L.hero.size * 0.35, '#38bdf8', 0.35);
      api.drawProgressRing(ctx, L.hero.cx + idl.dx, L.hero.cy + idl.dy, L.hero.size * 0.26, 0.72, { fillColor: '#f59e0b', trackColor: '#1e293b', lineWidth: 8 });
      const inner = api.drawCard(ctx, L.caption, { fill: '#182238' });
      api.motion.captionWords(ctx, 'Peak efficiency every mile', inner, { localT: info.localT, dur: info.duration, fontSize: 28, color: '#ffffff', language: 'en' });
    });
  });
}
`,
          modelUsed: 'gemini-2.5-flash',
          usedFallback: false,
          attempts: 1,
          finishReason: 'STOP',
          usage: { prompt: 500, output: 300, thoughts: 0, total: 800 },
          raw: null,
        };
      },
    },
    { qualityMode: 'fast', fps: 24 }
  );

  // Fast mode makes strictly 2 AI calls (plan + write)
  assert.equal(callCount, 2);
  assert.equal(res.report?.layoutConsecutiveRepeats, 0);
  assert.ok((res.report?.planTokensPerScene ?? 0) > 100);
  assert.ok(res.report?.apiHelpersCalled?.includes('api.layout'));
  assert.ok(res.report?.apiHelpersCalled?.includes('api.transition'));
  assert.ok(res.report?.apiHelpersCalled?.includes('api.cam'));
  assert.ok(res.report?.apiHelpersCalled?.includes('api.motion.idle'));

  const helpers = extractCalledApiHelpers(res.videoCode.code);
  assert.ok(helpers.includes('api.motion.captionWords'));

  const stored = saveGenerationReportToHistory(res.report, {
    knownKeys: [secretKey],
    sensitiveTexts: [secretMarker],
  });
  const textReport = formatGenerationRecordReport(stored);
  assert.match(textReport, /no consecutive layout repeat \(0 consecutive\)/i);
  assert.match(textReport, /scenes using only opacity transitions: 0\/3/i);
  assert.match(textReport, /Runtime helpers called:/i);
  assert.equal(textReport.includes(secretMarker), false);
  assert.equal(textReport.includes(secretKey), false);

  // Also verify "layout repeated N times in a row" formatting when repeat streak >= 2
  const repeatText = formatGenerationRecordReport({
    ...stored,
    layoutConsecutiveRepeats: 2,
    layoutMaxRepeatStreak: 3,
    opacityOnlyScenesCount: 3,
  });
  assert.match(repeatText, /layout repeated 3 times in a row/i);
  assert.match(repeatText, /scenes using only opacity transitions: 3\/3/i);
});
