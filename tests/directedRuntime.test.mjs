import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import { validateGeneratedVideoCode } from '../lib/codeVideo/codeValidator.ts';
import { runHeadlessCodeSmokeTest } from '../lib/codeVideo/headlessEvaluator.ts';
import { ALLOWED_TRANSITIONS, normalizeTransitionToken } from '../lib/engine/creativeDirection.ts';
import { CHECKPOINT_FINGERPRINT_VERSION } from '../lib/codeVideo/checkpoint.ts';
import { extractCalledApiHelpers } from '../lib/engine/sceneTelemetry.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import { estimateTokensForText } from '../lib/engine/skillDirectorGuards.ts';
import { buildCodeWriterPrompts, buildDirectorPlanPrompts } from '../services/engine/codeGenerator.ts';

function compileRuntimeApi() {
  const ctx = {};
  vm.runInNewContext(`${SANDBOX_RUNTIME_API_SOURCE}\nthis.__api = createVideoRuntimeApi();`, ctx);
  return ctx.__api;
}

function makeRecordingCanvas(w = 720, h = 1280) {
  const ops = [];
  const compositeOps = [];
  let drawOpsCount = 0;
  const stack = [];
  const makeGrad = (kind, ...args) => {
    const stops = [];
    return {
      kind,
      args: args.map((v) => Number(v.toFixed(2))),
      stops,
      addColorStop(offset, color) {
        assert.ok(Number.isFinite(offset), `Non-finite gradient offset: ${offset}`);
        stops.push([Number(offset.toFixed(4)), color]);
      },
    };
  };

  const ctx = {
    canvas: { width: w, height: h },
    fillStyle: '#000000',
    strokeStyle: '#ffffff',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '700 24px Inter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save() {
      stack.push({
        globalAlpha: ctx.globalAlpha,
        globalCompositeOperation: ctx.globalCompositeOperation,
        lineWidth: ctx.lineWidth,
        lineCap: ctx.lineCap,
        lineJoin: ctx.lineJoin,
        fillStyle: ctx.fillStyle,
        strokeStyle: ctx.strokeStyle,
      });
      ops.push(['save']);
    },
    restore() {
      const prev = stack.pop();
      if (prev) {
        ctx.globalAlpha = prev.globalAlpha;
        ctx.globalCompositeOperation = prev.globalCompositeOperation;
        ctx.lineWidth = prev.lineWidth;
        ctx.lineCap = prev.lineCap;
        ctx.lineJoin = prev.lineJoin;
        ctx.fillStyle = prev.fillStyle;
        ctx.strokeStyle = prev.strokeStyle;
      }
      ops.push(['restore']);
    },
    translate(x, y) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `Non-finite translate: ${x}, ${y}`);
      ops.push(['translate', Number(x.toFixed(4)), Number(y.toFixed(4))]);
    },
    scale(x, y) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `Non-finite scale: ${x}, ${y}`);
      ops.push(['scale', Number(x.toFixed(4)), Number(y.toFixed(4))]);
    },
    rotate(a) {
      assert.ok(Number.isFinite(a), `Non-finite rotate: ${a}`);
      ops.push(['rotate', Number(a.toFixed(5))]);
    },
    transform(a, b, c, d, e, f) {
      assert.ok([a, b, c, d, e, f].every(Number.isFinite), 'Non-finite transform matrix');
      ops.push(['transform', a, b, c, d, e, f]);
    },
    getTransform() {
      return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    },
    beginPath() { ops.push(['beginPath']); },
    closePath() { ops.push(['closePath']); },
    moveTo(x, y) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `Non-finite moveTo: ${x}, ${y}`);
      ops.push(['moveTo', Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    lineTo(x, y) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `Non-finite lineTo: ${x}, ${y}`);
      ops.push(['lineTo', Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    arc(x, y, r, a0, a1) {
      assert.ok([x, y, r, a0, a1].every(Number.isFinite), `Non-finite arc: ${x},${y},${r}`);
      ops.push(['arc', Number(x.toFixed(3)), Number(y.toFixed(3)), Number(r.toFixed(3))]);
    },
    arcTo() {},
    ellipse(x, y, rx, ry) {
      assert.ok([x, y, rx, ry].every(Number.isFinite), `Non-finite ellipse: ${x},${y},${rx},${ry}`);
      ops.push(['ellipse', Number(x.toFixed(3)), Number(y.toFixed(3)), Number(rx.toFixed(3)), Number(ry.toFixed(3))]);
    },
    rect(x, y, rw, rh) {
      assert.ok([x, y, rw, rh].every(Number.isFinite), 'Non-finite rect');
      ops.push(['rect', x, y, rw, rh]);
    },
    roundRect(x, y, rw, rh, rad) {
      assert.ok([x, y, rw, rh].every(Number.isFinite), 'Non-finite roundRect');
      ops.push(['roundRect', x, y, rw, rh, rad]);
    },
    quadraticCurveTo(cx, cy, x, y) {
      assert.ok([cx, cy, x, y].every(Number.isFinite), 'Non-finite quadraticCurveTo');
      ops.push(['quad', Number(cx.toFixed(3)), Number(cy.toFixed(3)), Number(x.toFixed(3)), Number(y.toFixed(3))]);
    },
    bezierCurveTo() {},
    clip() { ops.push(['clip']); },
    fill(rule) {
      drawOpsCount += 1;
      compositeOps.push(ctx.globalCompositeOperation);
      const style = typeof ctx.fillStyle === 'object' && ctx.fillStyle ? { kind: ctx.fillStyle.kind, args: ctx.fillStyle.args, stops: ctx.fillStyle.stops } : ctx.fillStyle;
      ops.push(['fill', style, rule || 'nonzero']);
    },
    stroke() {
      drawOpsCount += 1;
      compositeOps.push(ctx.globalCompositeOperation);
      ops.push(['stroke', ctx.strokeStyle, Number(ctx.lineWidth.toFixed(3))]);
    },
    fillRect(x, y, rw, rh) {
      assert.ok([x, y, rw, rh].every(Number.isFinite), `Non-finite fillRect: ${x},${y},${rw},${rh}`);
      drawOpsCount += 1;
      compositeOps.push(ctx.globalCompositeOperation);
      const style = typeof ctx.fillStyle === 'object' && ctx.fillStyle ? { kind: ctx.fillStyle.kind, args: ctx.fillStyle.args, stops: ctx.fillStyle.stops } : ctx.fillStyle;
      ops.push(['fillRect', Number(x.toFixed(2)), Number(y.toFixed(2)), Number(rw.toFixed(2)), Number(rh.toFixed(2)), style, Number(ctx.globalAlpha.toFixed(3))]);
    },
    strokeRect() { drawOpsCount += 1; },
    clearRect() {},
    fillText() { drawOpsCount += 1; },
    strokeText() { drawOpsCount += 1; },
    drawImage() { drawOpsCount += 1; },
    setLineDash() {},
    getLineDash() { return []; },
    createLinearGradient: (x0, y0, x1, y1) => makeGrad('linear', x0, y0, x1, y1),
    createRadialGradient: (x0, y0, r0, x1, y1, r1) => makeGrad('radial', x0, y0, r0, x1, y1, r1),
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
    _compositeOps: compositeOps,
    _getDrawOpsCount: () => drawOpsCount,
    _stackDepth: () => stack.length,
  };
  return ctx;
}

test('1. api.shot orders zoom strictly across sizes, moves smoothly over dur, stays deterministic & finite', () => {
  const api = compileRuntimeApi();
  const state = { width: 720, height: 1280, fps: 30, duration: 10, t: 1, frame: 30 };

  const sizes = ['wide', 'medium', 'close', 'insert', 'extreme-close'];
  const zooms = sizes.map((size) =>
    api.shot.compute(state, 0, 4, { size, focus: { x: 0.5, y: 0.5 }, move: 'creep' }).zoom
  );
  for (let i = 1; i < zooms.length; i++) {
    assert.ok(zooms[i] > zooms[i - 1], `Expected ${sizes[i]} (${zooms[i]}) > ${sizes[i - 1]} (${zooms[i - 1]})`);
  }

  // "creep" is never frozen over 2s
  const creep0 = api.shot.compute(state, 0, 4, { size: 'medium', focus: { x: 0.4, y: 0.5 }, move: 'creep' });
  const creep2 = api.shot.compute(state, 2, 4, { size: 'medium', focus: { x: 0.4, y: 0.5 }, move: 'creep' });
  assert.notEqual(creep0.zoom, creep2.zoom);
  assert.ok(creep2.zoom / creep0.zoom >= 1.015 && creep2.zoom / creep0.zoom <= 1.07);

  // Every documented move + legacy alias produces finite numbers & balanced save/restore
  const moves = ['push-in', 'pull-out', 'pan-left', 'pan-right', 'tilt-up', 'tilt-down', 'whip', 'handheld', 'creep', 'none', 'pan', 'parallax'];
  for (const move of moves) {
    const ctx1 = makeRecordingCanvas();
    const ctx2 = makeRecordingCanvas();
    const spec = { size: 'medium', focus: { x: 0.35, y: 0.65 }, move, roll: 3, shake: 0.5 };
    const r1 = api.shot(ctx1, state, 1.1, 4, spec, () => ctx1.fillRect(0, 0, 100, 100));
    const r2 = api.shot(ctx2, state, 1.1, 4, spec, () => ctx2.fillRect(0, 0, 100, 100));
    assert.deepEqual(r1, r2, `api.shot must be deterministic for move=${move}`);
    assert.deepEqual(ctx1._ops, ctx2._ops);
    assert.equal(ctx1._stackDepth(), 0, `Unbalanced save/restore for shot move=${move}`);
    assert.ok([r1.zoom, r1.focusX, r1.focusY, r1.rollDeg, r1.tx, r1.ty].every(Number.isFinite));
  }

  // Clamp roll and resist NaN/Infinity inputs
  const extreme = api.shot.compute(state, NaN, -5, {
    size: 'nonexistent',
    focus: { x: NaN, y: 99 },
    move: 'unknown',
    roll: 45,
    shake: 10,
  });
  assert.ok([extreme.zoom, extreme.focusX, extreme.focusY, extreme.rollDeg, extreme.tx, extreme.ty].every(Number.isFinite));
  assert.ok(Math.abs(extreme.rollDeg) <= 6);
});

test('2. api.actor renders all 10 poses x 8 expressions, blends smoothly, casts shadows, and stays under 80 draw ops', () => {
  const api = compileRuntimeApi();
  const poses = ['idle', 'talk', 'walk', 'run', 'point', 'shock', 'cheer', 'think', 'scared', 'sleep'];
  const expressions = ['neutral', 'happy', 'sad', 'angry', 'surprised', 'scared', 'smirk', 'sly'];
  const colors = { skin: '#f3c6a5', hair: '#1e1b24', top: '#2563eb', bottom: '#0f172a', outline: '#020617' };

  for (const pose of poses) {
    for (const expression of expressions) {
      const ctx = makeRecordingCanvas();
      const bbox = api.actor.draw(ctx, {
        x: 360,
        y: 800,
        h: 240,
        pose,
        expression,
        facing: 1,
        colors,
        lookAt: { x: 500, y: 500 },
        t: 0.85,
      });
      assert.ok([bbox.x, bbox.y, bbox.w, bbox.h].every(Number.isFinite));
      assert.ok(Math.abs(bbox.h - 240) <= 2, `Expected height ~240, got ${bbox.h}`);
      assert.ok(ctx._getDrawOpsCount() < 80, `Draw ops (${ctx._getDrawOpsCount()}) must be < 80 for ${pose}/${expression}`);
      assert.equal(ctx._stackDepth(), 0);
    }
  }

  // Blend 0 === pose; Blend 1 === toPose; deterministic across repeated calls
  const cPose = makeRecordingCanvas();
  const cBlend0 = makeRecordingCanvas();
  const cToPose = makeRecordingCanvas();
  const cBlend1 = makeRecordingCanvas();
  api.actor.draw(cPose, { x: 300, y: 700, h: 200, pose: 'idle', expression: 'happy', facing: -1, colors, t: 1.2 });
  api.actor.draw(cBlend0, { x: 300, y: 700, h: 200, pose: 'idle', toPose: 'cheer', blend: 0, expression: 'happy', facing: -1, colors, t: 1.2 });
  api.actor.draw(cToPose, { x: 300, y: 700, h: 200, pose: 'cheer', expression: 'happy', facing: -1, colors, t: 1.2 });
  api.actor.draw(cBlend1, { x: 300, y: 700, h: 200, pose: 'idle', toPose: 'cheer', blend: 1, expression: 'happy', facing: -1, colors, t: 1.2 });

  assert.deepEqual(cBlend0._ops, cPose._ops, 'blend: 0 must match pose identically');
  assert.deepEqual(cBlend1._ops, cToPose._ops, 'blend: 1 must match toPose identically');

  // castShadow runs deterministically & respects pose/blend
  const cShadow1 = makeRecordingCanvas();
  const cShadow2 = makeRecordingCanvas();
  const sh1 = api.actor.castShadow(cShadow1, { x: 300, y: 700, h: 200, pose: 'run', facing: 1, colors, t: 0.4 }, { x: 300, y: 700, skewX: 0.5, scaleY: 0.3 }, '#020617', 0.35);
  const sh2 = api.actor.castShadow(cShadow2, { x: 300, y: 700, h: 200, pose: 'run', facing: 1, colors, t: 0.4 }, { x: 300, y: 700, skewX: 0.5, scaleY: 0.3 }, '#020617', 0.35);
  assert.deepEqual(sh1, sh2);
  assert.deepEqual(cShadow1._ops, cShadow2._ops);
  assert.equal(cShadow1._stackDepth(), 0);
});

test('3. api.light methods are pure, finite-safe, deterministic, and never use destination-out', () => {
  const api = compileRuntimeApi();
  const state = { width: 720, height: 1280, fps: 30, t: 1.5, frame: 45 };

  const moods = ['day', 'night', 'golden', 'danger', 'calm', 'neutral', 'unknown'];
  for (const m of moods) {
    const res = api.light.mood(m);
    assert.ok(res.bgTop && res.bgBottom && res.ambient && res.accent && res.shadow);
  }

  const runAllLights = (s) => {
    const ctx = makeRecordingCanvas();
    api.light.vignette(ctx, s, 0.5, '#000000');
    api.light.spot(ctx, 360, 400, 180, { color: '#fde68a', intensity: 0.4 });
    api.light.cone(ctx, 200, 100, Math.PI * 0.45, 0.5, 420, { color: '#fef08a', intensity: 0.35 });
    api.light.darkness(ctx, s, 0.65);
    api.light.darkness(ctx, s, 0.65, [{ x: 360, y: 500, r: 160 }]);
    api.light.darkness(ctx, s, 0.65, [{ x: 200, y: 400, r: 120 }, { x: 520, y: 650, r: 140 }]);
    api.light.grain(ctx, s, 0.12);
    api.light.flash(ctx, s, 0.3, '#ffffff');
    return ctx;
  };

  const a = runAllLights(state);
  const b = runAllLights(state);
  assert.deepEqual(a._ops, b._ops);
  assert.equal(a._stackDepth(), 0);
  assert.equal(a._compositeOps.some((op) => op !== 'source-over'), false, 'api.light must not use destination-out');

  // Extreme / NaN inputs do not crash or emit NaN
  const nanCtx = makeRecordingCanvas();
  api.light.vignette(nanCtx, state, NaN);
  api.light.spot(nanCtx, NaN, Infinity, -5, { intensity: NaN });
  api.light.cone(nanCtx, NaN, NaN, NaN, -2, -10, { intensity: 4 });
  api.light.darkness(nanCtx, state, NaN, [{ x: NaN, y: 100, r: -40 }]);
  api.light.grain(nanCtx, { width: 720, height: 1280, frame: NaN, t: NaN }, NaN);
  api.light.flash(nanCtx, state, NaN);
  assert.equal(nanCtx._stackDepth(), 0);
});

test('4. New transitions (cut, flash-cut, dip-to-black) animate cleanly and pass creativeDirection & validator checks', () => {
  const api = compileRuntimeApi();
  const state = { width: 720, height: 1280, fps: 30, duration: 15, t: 0, frame: 0 };

  assert.equal(ALLOWED_TRANSITIONS.includes('cut'), true);
  assert.equal(ALLOWED_TRANSITIONS.includes('flash-cut'), true);
  assert.equal(ALLOWED_TRANSITIONS.includes('dip-to-black'), true);
  assert.equal(normalizeTransitionToken('hard-cut'), 'cut');
  assert.equal(normalizeTransitionToken('flash'), 'flash-cut');
  assert.equal(normalizeTransitionToken('dip-black'), 'dip-to-black');

  // cut: zero fade ramp, non-overlapping on boundary t=5, final scene visible at t=15
  const ctxCut0 = makeRecordingCanvas();
  let drawnCut0 = 0;
  const iCut0 = api.transition(ctxCut0, state, 0, 0, 5, 'cut', 'cut', (info) => {
    drawnCut0 += 1;
    assert.equal(info.opacity, 1);
  });
  assert.equal(drawnCut0, 1);
  assert.equal(iCut0.transIn, 'cut');

  const ctxCutEnd = makeRecordingCanvas();
  let drawnAtBoundary = 0;
  api.transition(ctxCutEnd, state, 5, 0, 5, 'cut', 'cut', () => {
    drawnAtBoundary += 1;
  });
  assert.equal(drawnAtBoundary, 0, 'Outgoing cut scene must turn off cleanly at shared boundary t=5');

  const ctxCutNext = makeRecordingCanvas();
  let drawnNextAtBoundary = 0;
  api.transition(ctxCutNext, state, 5, 5, 10, 'cut', 'cut', (info) => {
    drawnNextAtBoundary += 1;
    assert.equal(info.opacity, 1);
  });
  assert.equal(drawnNextAtBoundary, 1, 'Incoming cut scene must be full opacity at t=5');

  // flash-cut & dip-to-black draw overlays deterministically with balanced save/restore
  for (const preset of ['flash-cut', 'dip-to-black']) {
    const ctxF = makeRecordingCanvas();
    let called = 0;
    const info = api.transition(ctxF, state, 0.08, 0, 5, preset, preset, () => {
      called += 1;
    });
    assert.equal(called, 1);
    assert.equal(info.transIn, preset);
    assert.equal(ctxF._stackDepth(), 0);
    assert.ok(ctxF._ops.some((op) => op[0] === 'fillRect'), `Expected overlay fillRect for ${preset}`);
  }

  // Validator produces 0 warnings for literal cut / flash-cut / dip-to-black
  const v = validateGeneratedVideoCode(`
function renderFrame(ctx, state, api) {
  ctx.fillStyle = '#070b19';
  ctx.fillRect(0, 0, state.width, state.height);
  api.transition(ctx, state, state.t, 0, 5, 'cut', 'flash-cut', function() {});
  api.transition(ctx, state, state.t, 5, 10, 'dip-to-black', 'cut', function() {});
}
`);
  assert.equal(v.ok, true);
  assert.equal(v.warnings.length, 0, `Unexpected warnings: ${v.warnings.join('; ')}`);
});

test('5. End-to-end directed SCENE=SHOT sample passes validator, headless smoke test, and prompt token cap check', () => {
  const directedSampleCode = `
const ACTOR_A = { skin: '#f3c6a5', hair: '#1e1b24', top: '#3b82f6', bottom: '#0f172a', outline: '#020617' };
const SCENES = [
  { id: 's1', start: 0, end: 4, trIn: 'cut', trOut: 'flash-cut', shot: { size: 'wide', focus: { x: 0.5, y: 0.5 }, move: 'creep' }, pose: 'walk', expr: 'neutral', mood: 'night', cap: 'Night falls over the quiet workshop.' },
  { id: 's2', start: 4, end: 8, trIn: 'flash-cut', trOut: 'dip-to-black', shot: { size: 'medium', focus: { x: 0.55, y: 0.58 }, move: 'push-in' }, pose: 'think', expr: 'surprised', mood: 'night', cap: 'A sudden flicker reveals the hidden blueprint.' },
  { id: 's3', start: 8, end: 12, trIn: 'dip-to-black', trOut: 'cut', shot: { size: 'close', focus: { x: 0.5, y: 0.45 }, move: 'handheld' }, pose: 'cheer', expr: 'happy', mood: 'golden', cap: 'Dawn brings clean power to every lamp.' },
];

function drawWorkshopDesk(ctx, x, y, w, h, accent) {
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(x - w * 0.5, y - h, w, h);
  ctx.fillStyle = accent;
  ctx.fillRect(x - w * 0.18, y - h - 18, w * 0.36, 18);
}

function renderFrame(ctx, state, api) {
  const safe = api.getSafeRect(state);
  const baseGrad = ctx.createLinearGradient(0, 0, state.width, state.height);
  baseGrad.addColorStop(0, '#070b19');
  baseGrad.addColorStop(1, '#131d3a');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, state.width, state.height);

  for (let i = 0; i < SCENES.length; i++) {
    const sc = SCENES[i];
    api.transition(ctx, state, state.t, sc.start, sc.end, sc.trIn, sc.trOut, function(info) {
      const m = api.light.mood(sc.mood);
      api.shot(ctx, state, info.localT, info.duration, sc.shot, function() {
        const w = state.width;
        const h = state.height;
        const bg = ctx.createLinearGradient(-w * 0.6, -h * 0.6, w * 1.6, h * 1.6);
        bg.addColorStop(0, m.bgTop);
        bg.addColorStop(1, m.bgBottom);
        ctx.fillStyle = bg;
        ctx.fillRect(-w * 0.6, -h * 0.6, w * 2.2, h * 2.2);

        const floorY = h * 0.72;
        ctx.fillStyle = m.shadow;
        ctx.fillRect(-w * 0.6, floorY, w * 2.2, h * 1.2);

        drawWorkshopDesk(ctx, w * 0.62, floorY, w * 0.28, h * 0.14, m.accent);
        const actorOpt = {
          x: w * 0.42 + info.progress * 30,
          y: floorY,
          h: Math.round(safe.S * 0.36),
          pose: sc.pose,
          expression: sc.expr,
          facing: 1,
          colors: ACTOR_A,
          lookAt: { x: w * 0.62, y: floorY - h * 0.12 },
          t: state.t,
        };
        api.actor.castShadow(ctx, actorOpt, { x: actorOpt.x, y: floorY, skewX: 0.45, scaleY: 0.28 }, m.shadow, 0.35);
        api.actor.draw(ctx, actorOpt);

        api.light.spot(ctx, w * 0.62, floorY - h * 0.15, safe.S * 0.38, { color: m.ambient, intensity: 0.4 });
        if (sc.mood === 'night') {
          api.light.darkness(ctx, state, 0.48, [{ x: w * 0.5, y: floorY - h * 0.14, r: safe.S * 0.42 }]);
        }
      });
      api.light.vignette(ctx, state, 0.35, '#000000');
      api.light.grain(ctx, state, 0.06);

      const capRect = { x: safe.x, y: safe.bottom - Math.round(safe.h * 0.18), w: safe.w, h: Math.round(safe.h * 0.16) };
      const inner = api.drawCard(ctx, capRect, { fill: 'rgba(15, 23, 42, 0.85)', stroke: '#334155', accentColor: m.accent, padX: 20, padY: 14 });
      api.motion.captionWords(ctx, sc.cap, inner, {
        localT: info.localT,
        dur: info.duration,
        fontSize: Math.round(safe.S * 0.036),
        color: '#f8fafc',
        accentColor: m.accent,
        language: state.language,
      });
    }, { accentColor: '#f59e0b' });
  }
}
`;

  const val = validateGeneratedVideoCode(directedSampleCode);
  assert.equal(val.ok, true, `Validation errors: ${val.errors.join('; ')}`);

  const smoke = runHeadlessCodeSmokeTest({
    code: directedSampleCode,
    meta: { title: 'Workshop', aspect: '9:16', width: 720, height: 1280, fps: 30, totalDuration: 12, language: 'en' },
    sceneMidpoints: [2, 6, 10],
    transitionSamples: [0, 3.95, 4.05, 7.95, 8.15],
  });
  assert.equal(smoke.ok, true, `Headless smoke test errors: ${smoke.errors.join('; ')}`);

  const called = extractCalledApiHelpers(directedSampleCode);
  assert.ok(called.includes('api.shot'));
  assert.ok(called.includes('api.actor.draw'));
  assert.ok(called.includes('api.actor.castShadow'));
  assert.ok(called.includes('api.light.mood'));
  assert.ok(called.includes('api.light.vignette'));

  // Verify writer & planner prompts + compact token count + checkpoint version bump
  assert.ok(CHECKPOINT_FINGERPRINT_VERSION >= 3);
  const analysis = analyzeEngineInput({
    title: 'Workshop',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Tell a short story about restoring power to a quiet night workshop.',
    scriptText: '',
    duration: '15s',
  });
  const planPrompts = buildDirectorPlanPrompts({
    title: 'Workshop',
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    hasUploadedImage: false,
  });
  assert.ok(planPrompts.systemInstruction.includes('flash-cut'));
  assert.ok(planPrompts.systemInstruction.includes('dip-to-black'));

  const writerPrompts = buildCodeWriterPrompts({
    plan: {
      title: 'Workshop',
      language: 'en',
      totalDuration: 12,
      palette: ['#070b19', '#131d3a', '#38bdf8', '#f59e0b', '#f8fafc', '#94a3b8'],
      fontFamily: 'Inter',
      visualStyle: 'Atmospheric night-to-dawn cartoon',
      scenes: [
        { id: 's1', label: 'Hook', start: 0, end: 4, visualConcept: 'Night workshop', primaryText: 'Power Out', secondaryText: 'Workshop fades dark', motif: 'lamp', transition: 'cut' },
      ],
    },
    analysis,
    aspect: '9:16',
    width: 720,
    height: 1280,
    fps: 30,
    hasUploadedImage: false,
  });

  assert.ok(writerPrompts.systemInstruction.includes('SCENE = SHOT LOOP'));
  assert.ok(writerPrompts.systemInstruction.includes('api.shot'));
  assert.ok(writerPrompts.systemInstruction.includes('api.actor.draw'));
  assert.ok(writerPrompts.systemInstruction.includes('api.light'));
  assert.equal(writerPrompts.systemInstruction.includes('PREFERRED IDIOMATIC SCENE LOOP'), false);
  assert.equal(writerPrompts.systemInstruction.includes('ALWAYS use `api.layout(sc.layout, state)` to position `L.badge`, `L.title`, `L.hero`, and `L.caption`'), false);

  const newDocSlice = writerPrompts.systemInstruction.slice(
    writerPrompts.systemInstruction.indexOf('* api.shot'),
    writerPrompts.systemInstruction.indexOf('* api.transition')
  );
  const newApiDocTokens = estimateTokensForText(newDocSlice);
  assert.ok(newApiDocTokens <= 600, `New API doc tokens (${newApiDocTokens}) exceeded 600`);
});
