import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ART_CATALOG_ENTRIES,
  ART_CATALOG_IDS,
  getCatalogArtEntry,
  resolveCatalogArtId,
} from '../lib/codeVideo/artCatalogMeta.ts';
import { SANDBOX_RUNTIME_API_SOURCE } from '../lib/codeVideo/runtimeHelpers.ts';
import { validateGeneratedVideoCode } from '../lib/codeVideo/codeValidator.ts';
import { runHeadlessCodeSmokeTest } from '../lib/codeVideo/headlessEvaluator.ts';
import { buildSandboxIframeHtml } from '../lib/codeVideo/sandboxHtml.ts';
import {
  CHECKPOINT_VERSION,
  createMemoryCheckpointStore,
  validateCheckpointCompatibility,
} from '../lib/codeVideo/checkpoint.ts';
import { validateCustomArtSpec } from '../lib/engine/customArt.ts';
import {
  buildDefaultCreativeDirection,
  validateAndFixStoryboard,
} from '../lib/engine/creativeDirection.ts';
import { analyzeEngineInput } from '../lib/engine/analysis.ts';
import { runCodeToVideoEngine } from '../services/engine/codeGenerator.ts';

function instantiateRuntimeApi() {
  return new Function(`${SANDBOX_RUNTIME_API_SOURCE}; return createVideoRuntimeApi();`)();
}

function createMockCanvasCtx() {
  const trace = [];
  let drawCalls = 0;
  let gradientCount = 0;
  let nonFiniteErrors = [];

  const checkNums = (op, vals) => {
    for (const v of vals) {
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        nonFiniteErrors.push(`${op}:${String(v)}`);
      }
    }
  };

  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#ffffff',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '16px Inter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {
      trace.push('save');
    },
    restore() {
      trace.push('restore');
    },
    translate(x, y) {
      checkNums('translate', [x, y]);
      trace.push(`tr(${x.toFixed(2)},${y.toFixed(2)})`);
    },
    scale(x, y) {
      checkNums('scale', [x, y]);
      trace.push(`sc(${x.toFixed(2)},${y.toFixed(2)})`);
    },
    rotate(a) {
      checkNums('rotate', [a]);
      trace.push(`rot(${a.toFixed(3)})`);
    },
    beginPath() {
      trace.push('bp');
    },
    closePath() {
      trace.push('cp');
    },
    moveTo(x, y) {
      checkNums('moveTo', [x, y]);
      trace.push(`M(${x.toFixed(1)},${y.toFixed(1)})`);
    },
    lineTo(x, y) {
      checkNums('lineTo', [x, y]);
      trace.push(`L(${x.toFixed(1)},${y.toFixed(1)})`);
    },
    quadraticCurveTo(cpx, cpy, x, y) {
      checkNums('quadraticCurveTo', [cpx, cpy, x, y]);
      trace.push(`Q(${cpx.toFixed(1)},${cpy.toFixed(1)},${x.toFixed(1)},${y.toFixed(1)})`);
    },
    bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
      checkNums('bezierCurveTo', [c1x, c1y, c2x, c2y, x, y]);
      trace.push(`C(${c1x.toFixed(1)},${c1y.toFixed(1)},${x.toFixed(1)},${y.toFixed(1)})`);
    },
    arc(x, y, r, sa, ea) {
      checkNums('arc', [x, y, r, sa, ea]);
      trace.push(`A(${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)})`);
    },
    ellipse(x, y, rx, ry, rot, sa, ea) {
      checkNums('ellipse', [x, y, rx, ry, rot, sa, ea]);
      trace.push(`E(${x.toFixed(1)},${y.toFixed(1)},${rx.toFixed(1)},${ry.toFixed(1)})`);
    },
    rect(x, y, w, h) {
      checkNums('rect', [x, y, w, h]);
      trace.push(`R(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
    },
    roundRect(x, y, w, h, r) {
      checkNums('roundRect', [x, y, w, h, typeof r === 'number' ? r : 0]);
      trace.push(`RR(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
    },
    fill() {
      drawCalls += 1;
      trace.push(`fill(${String(this.fillStyle)})`);
    },
    stroke() {
      drawCalls += 1;
      trace.push(`stroke(${String(this.strokeStyle)})`);
    },
    clip() {
      trace.push('clip');
    },
    fillRect(x, y, w, h) {
      checkNums('fillRect', [x, y, w, h]);
      drawCalls += 1;
      trace.push(`FR(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
    },
    strokeRect(x, y, w, h) {
      checkNums('strokeRect', [x, y, w, h]);
      drawCalls += 1;
      trace.push(`SR(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
    },
    clearRect(x, y, w, h) {
      checkNums('clearRect', [x, y, w, h]);
    },
    fillText(_text, x, y) {
      checkNums('fillText', [x, y]);
      drawCalls += 1;
      trace.push(`FT(${x.toFixed(1)},${y.toFixed(1)})`);
    },
    strokeText(_text, x, y) {
      checkNums('strokeText', [x, y]);
      drawCalls += 1;
    },
    measureText(text) {
      return { width: String(text || '').length * 8 };
    },
    createLinearGradient(x1, y1, x2, y2) {
      checkNums('createLinearGradient', [x1, y1, x2, y2]);
      gradientCount += 1;
      return { addColorStop() {} };
    },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      checkNums('createRadialGradient', [x0, y0, r0, x1, y1, r1]);
      gradientCount += 1;
      return { addColorStop() {} };
    },
  };

  return {
    ctx,
    getDrawCalls: () => drawCalls,
    getGradientCount: () => gradientCount,
    getTrace: () => trace.join('|'),
    getNonFiniteErrors: () => nonFiniteErrors,
  };
}

function mockRes(text, modelUsed = 'gemini-2.5-flash') {
  return {
    text,
    modelUsed,
    usedFallback: false,
    attempts: 1,
    finishReason: 'STOP',
    usage: { prompt: 95, output: 185, thoughts: 0, total: 280 },
    raw: null,
  };
}

function classifyCall(prompt) {
  if (prompt.includes('Items to illustrate:')) return 'custom-art';
  if (prompt.includes('Return ONLY the validated Skill Brief JSON')) return 'skill';
  if (prompt.includes('Offending scenes & issues to fix:')) return 'storyboard-repair';
  if (prompt.includes('Uncovered Script Beats')) return 'coverage-repair';
  if (prompt.includes('Review & polish this')) return 'polish';
  if (prompt.includes('Errors to fix:')) return 'code-repair';
  if (prompt.includes('Creative Plan JSON:')) return 'write';
  return 'plan';
}

test('1. All 57 catalog subjects render deterministically with valid bounds, named anchors, idle t animation, flip mirroring, and lowDetail fast path', () => {
  const api = instantiateRuntimeApi();

  assert.ok(ART_CATALOG_ENTRIES.length >= 45);
  assert.equal(ART_CATALOG_IDS.length, 57);
  assert.equal(api.art.catalog.length, ART_CATALOG_IDS.length);

  // Alias normalization check
  assert.equal(resolveCatalogArtId('motorbike'), 'motorcycle');
  assert.equal(resolveCatalogArtId('gas_pump'), 'fuel-pump');
  assert.equal(resolveCatalogArtId('padlock'), 'lock');
  assert.equal(resolveCatalogArtId('unknown-imaginary-gizmo'), null);

  for (const entry of ART_CATALOG_ENTRIES) {
    assert.equal(api.art.has(entry.id), true, `Missing runtime sprite for ${entry.id}`);
    const meta = getCatalogArtEntry(entry.id);
    assert.ok(meta, `Missing catalog entry metadata for ${entry.id}`);

    // Primary draw at t=1.25
    const recA = createMockCanvasCtx();
    const resA = api.art.draw(recA.ctx, entry.id, { x: 360, y: 640, size: 220, t: 1.25 });
    assert.ok(recA.getDrawCalls() > 0, `Zero draw calls for ${entry.id}`);
    assert.deepEqual(recA.getNonFiniteErrors(), [], `Non-finite coords in ${entry.id}`);
    assert.equal(resA.bounds.cx, 360);
    assert.equal(resA.bounds.cy, 640);
    assert.ok(resA.bounds.w > 0 && resA.bounds.h > 0);

    // Expected named anchors exist & have finite numeric x/y
    for (const anchorKey of entry.anchors) {
      const pt = resA.anchors[anchorKey];
      assert.ok(pt, `Missing anchor "${anchorKey}" on ${entry.id}`);
      assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y), `Non-finite anchor on ${entry.id}.${anchorKey}`);
    }

    // Determinism check (same inputs -> identical draw trace)
    const recA2 = createMockCanvasCtx();
    api.art.draw(recA2.ctx, entry.id, { x: 360, y: 640, size: 220, t: 1.25 });
    assert.equal(recA2.getTrace(), recA.getTrace(), `Non-deterministic draw trace for ${entry.id}`);

    // Animated time progression t=0 vs t=0.35 vs t=1.25 vs t=2.5
    const recT0 = createMockCanvasCtx();
    const recT035 = createMockCanvasCtx();
    const recT2 = createMockCanvasCtx();
    api.art.draw(recT0.ctx, entry.id, { x: 360, y: 640, size: 220, t: 0 });
    api.art.draw(recT035.ctx, entry.id, { x: 360, y: 640, size: 220, t: 0.35 });
    api.art.draw(recT2.ctx, entry.id, { x: 360, y: 640, size: 220, t: 2.5 });
    assert.deepEqual(recT0.getNonFiniteErrors(), []);
    assert.deepEqual(recT035.getNonFiniteErrors(), []);
    assert.deepEqual(recT2.getNonFiniteErrors(), []);
    const animatedDiffers =
      recT0.getTrace() !== recT035.getTrace() ||
      recT035.getTrace() !== recA.getTrace() ||
      recA.getTrace() !== recT2.getTrace();
    assert.equal(animatedDiffers, true, `Expected deterministic t animation variation for ${entry.id}`);

    // Flip horizontally mirrors off-center anchors around cx=360
    const offCenterKey = entry.anchors.find((k) => Math.abs(resA.anchors[k].x - 360) > 6);
    if (offCenterKey) {
      const recFlip = createMockCanvasCtx();
      const resFlip = api.art.draw(recFlip.ctx, entry.id, {
        x: 360,
        y: 640,
        size: 220,
        t: 1.25,
        flip: true,
      });
      const expectedX = 720 - resA.anchors[offCenterKey].x;
      assert.ok(
        Math.abs(resFlip.anchors[offCenterKey].x - expectedX) < 1e-6,
        `Flip mirror mismatch on ${entry.id}.${offCenterKey}`
      );
    }

    // lowDetail mode succeeds with <= linear gradients vs high detail
    const recLow = createMockCanvasCtx();
    api.art.draw(recLow.ctx, entry.id, {
      x: 360,
      y: 640,
      size: 220,
      t: 1.25,
      lowDetail: true,
    });
    assert.ok(recLow.getDrawCalls() > 0);
    assert.deepEqual(recLow.getNonFiniteErrors(), []);
    assert.ok(
      recLow.getGradientCount() <= recA.getGradientCount(),
      `lowDetail produced more gradients than highDetail for ${entry.id}`
    );
  }

  // Character pose variants alter hand anchors cleanly
  const poseCoords = {};
  for (const pose of ['idle', 'point', 'celebrate', 'worry']) {
    const rec = createMockCanvasCtx();
    const out = api.art.draw(rec.ctx, 'character', { x: 200, y: 300, size: 160, t: 0.4, pose });
    poseCoords[pose] = out.anchors.handPoint;
  }
  assert.notEqual(
    `${poseCoords.idle.x.toFixed(1)},${poseCoords.idle.y.toFixed(1)}`,
    `${poseCoords.point.x.toFixed(1)},${poseCoords.point.y.toFixed(1)}`
  );
  assert.notEqual(
    `${poseCoords.point.y.toFixed(1)}`,
    `${poseCoords.celebrate.y.toFixed(1)}`
  );
  assert.notEqual(
    `${poseCoords.celebrate.x.toFixed(1)}`,
    `${poseCoords.worry.x.toFixed(1)}`
  );
});

test('2. api.art.compose helpers draw cleanly and safely reject invalid/unsafe path strings', () => {
  const api = instantiateRuntimeApi();
  const rec = createMockCanvasCtx();

  api.art.compose.capsule(rec.ctx, 20, 40, 120, 40, 8, '#38BDF8', '#F8FAFC', 2);
  api.art.compose.wheel(rec.ctx, 200, 200, 28, 0.8, '#CBD5E1', '#1E293B', '#F5C451', '#0F172A');
  api.art.compose.gear(rec.ctx, 320, 200, 26, 8, 0.4, '#F5C451', '#F8FAFC', '#0B1020');
  api.art.compose.cloud(rec.ctx, 180, 320, 110, 64, '#E2E8F0', '#94A3B8', 2);
  api.art.compose.bubble(rec.ctx, 60, 400, 180, 64, 12, 120, 480, '#1E293B', '#38BDF8', 2);
  api.art.compose.panel(rec.ctx, 40, 500, 240, 120, 14, {
    fill: '#141B31',
    stroke: '#38BDF8',
    headerH: 26,
    headerFill: '#1E293B',
  });
  api.art.compose.arrowCurve(rec.ctx, 80, 650, 160, 610, 260, 660, 10, '#F5C451', 3);
  api.art.compose['arrow-curve'](rec.ctx, 80, 700, 160, 670, 260, 710, 9, '#22C55E', 2.5);

  const validPath = api.art.compose.path(rec.ctx, 'M 10 10 L 80 10 L 45 75 Z', {
    x: 400,
    y: 400,
    scale: 1.2,
    fill: '#F5C451',
    stroke: '#FFFFFF',
    lineWidth: 2,
  });
  assert.equal(validPath, true);
  assert.ok(rec.getDrawCalls() >= 15);
  assert.deepEqual(rec.getNonFiniteErrors(), []);

  // Unsafe / invalid paths are safely ignored without throwing or drawing
  assert.equal(api.art.compose.path(rec.ctx, 'https://evil.example/a.svg', { fill: '#fff' }), false);
  assert.equal(api.art.compose.path(rec.ctx, '<script>alert(1)</script>', { fill: '#fff' }), false);
  assert.equal(api.art.compose.path(rec.ctx, 'M 10 10 K 20 20', { fill: '#fff' }), false);
});

test('3. codeValidator catches unknown static api.art.draw IDs and headlessEvaluator smoke-tests a multi-scene 9:16 Bengali cybersecurity + motorcycle/fuel-pump video with custom specs', () => {
  // Reject unknown static art ID
  const badCode = `
    function renderFrame(ctx, state, api) {
      ctx.fillStyle = '#0B1020';
      ctx.fillRect(0, 0, state.width, state.height);
      api.art.draw(ctx, 'nonexistent-thing', { x: 360, y: 500, size: 220, t: state.t });
    }
  `;
  const badRes = validateGeneratedVideoCode(badCode);
  assert.equal(badRes.ok, false);
  assert.match(badRes.errors.join('\n'), /Unknown art id "nonexistent-thing" in api\.art\.draw\(\)/);

  // Accept knownCustomArtIds and dynamic expressions
  const customCode = `
    function renderFrame(ctx, state, api) {
      ctx.fillStyle = '#0B1020';
      ctx.fillRect(0, 0, state.width, state.height);
      const dyn = 'moto' + 'rcycle';
      api.art.draw(ctx, dyn, { x: 240, y: 400, size: 180, t: state.t });
      api.art.draw(ctx, 'custom-codex-vault', { x: 360, y: 600, size: 200, t: state.t });
    }
  `;
  const customRes = validateGeneratedVideoCode(customCode, {
    knownCustomArtIds: ['custom-codex-vault'],
  });
  assert.equal(customRes.ok, true, customRes.errors.join('; '));

  // Full multi-scene 9:16 Bengali cybersecurity + motorcycle/fuel-pump program with anchor attachment
  const customSpec = {
    id: 'custom-codex-vault',
    subject: 'Codex security vault badge',
    aspect: 1.0,
    layers: [
      {
        path: 'M 18 22 L 82 22 L 82 78 L 18 78 Z',
        fill: { type: 'linear', x1: 18, y1: 22, x2: 82, y2: 78, stops: ['#1E293B', '#0F172A'] },
        stroke: '#38BDF8',
        strokeWidth: 2.5,
      },
      {
        path: 'M 36 38 L 64 38 L 64 64 L 36 64 Z',
        fill: '#F5C451',
        stroke: '#F8FAFC',
        strokeWidth: 2,
      },
    ],
    anchors: { center: { x: 50, y: 50 }, topSlot: { x: 50, y: 22 } },
  };

  const fullProgram = `
    function renderFrame(ctx, state, api) {
      const safe = api.getSafeRect(state);
      ctx.fillStyle = '#0B1020';
      ctx.fillRect(0, 0, state.width, state.height);

      const s1 = api.sceneTiming(state.t, 0, 10, 0.35, 0.35);
      if (s1.active) {
        ctx.save();
        ctx.globalAlpha = s1.opacity;
        const lockDraw = api.art.draw(ctx, 'unlock', {
          x: safe.cx - safe.w * 0.22,
          y: safe.y + safe.h * 0.30,
          size: safe.S * 0.28,
          t: state.t,
        });
        const shieldDraw = api.art.draw(ctx, 'shield-check', {
          x: safe.cx + safe.w * 0.22,
          y: safe.y + safe.h * 0.30,
          size: safe.S * 0.28,
          t: state.t,
        });
        api.art.compose.arrowCurve(
          ctx,
          lockDraw.anchors.gap.x,
          lockDraw.anchors.gap.y,
          safe.cx,
          safe.y + safe.h * 0.20,
          shieldDraw.anchors.checkCenter.x,
          shieldDraw.anchors.checkCenter.y,
          10,
          '#F5C451',
          3
        );
        api.drawTextBox(ctx, 'কোডেক্স নিরাপত্তা যাচাই', {
          x: safe.x,
          y: safe.y + safe.h * 0.56,
          maxWidth: safe.w,
          maxHeight: safe.h * 0.26,
          fontSize: Math.round(safe.S * 0.068),
          fontWeight: 800,
          color: '#F8FAFC',
          align: 'center',
          language: 'bn',
        });
        ctx.restore();
      }

      const s2 = api.sceneTiming(state.t, 9.6, 20, 0.35, 0.35);
      if (s2.active) {
        ctx.save();
        ctx.globalAlpha = s2.opacity;
        const pump = api.art.draw(ctx, 'fuel-pump', {
          x: safe.cx - safe.w * 0.24,
          y: safe.y + safe.h * 0.32,
          size: safe.S * 0.28,
          t: state.t,
        });
        const bike = api.art.draw(ctx, 'motorcycle', {
          x: safe.cx + safe.w * 0.22,
          y: safe.y + safe.h * 0.34,
          size: safe.S * 0.34,
          t: state.t,
          flip: true,
        });
        api.art.compose.arrowCurve(
          ctx,
          pump.anchors.nozzle.x,
          pump.anchors.nozzle.y,
          safe.cx,
          safe.y + safe.h * 0.24,
          bike.anchors.tank.x,
          bike.anchors.tank.y,
          9,
          '#38BDF8',
          2.5
        );
        api.drawTextBox(ctx, 'দ্রুত জ্বালানি ও নিরাপদ স্ক্যান', {
          x: safe.x,
          y: safe.y + safe.h * 0.58,
          maxWidth: safe.w,
          maxHeight: safe.h * 0.26,
          fontSize: Math.round(safe.S * 0.068),
          fontWeight: 800,
          color: '#F8FAFC',
          align: 'center',
          language: 'bn',
        });
        ctx.restore();
      }

      const s3 = api.sceneTiming(state.t, 19.6, 30, 0.35, 0.35);
      if (s3.active) {
        ctx.save();
        ctx.globalAlpha = s3.opacity;
        api.art.draw(ctx, 'custom-codex-vault', {
          x: safe.cx,
          y: safe.y + safe.h * 0.32,
          size: safe.S * 0.32,
          t: state.t,
        });
        api.drawTextBox(ctx, 'ভল্ট সুরক্ষিত আছে', {
          x: safe.x,
          y: safe.y + safe.h * 0.58,
          maxWidth: safe.w,
          maxHeight: safe.h * 0.26,
          fontSize: Math.round(safe.S * 0.068),
          fontWeight: 800,
          color: '#F8FAFC',
          align: 'center',
          language: 'bn',
        });
        ctx.restore();
      }
    }
  `;

  const smoke = runHeadlessCodeSmokeTest({
    code: fullProgram,
    meta: {
      title: 'কোডেক্স নিরাপত্তা ও জ্বালানি',
      aspect: '9:16',
      width: 720,
      height: 1280,
      fps: 24,
      totalDuration: 30,
      language: 'bn',
      palette: ['#0B1020', '#161E35', '#F5C451', '#38BDF8', '#F8FAFC', '#94A3B8'],
      lowEndMode: false,
      customArtSpecs: { 'custom-codex-vault': customSpec },
    },
    knownCustomArtIds: ['custom-codex-vault'],
    sceneMidpoints: [5, 15, 25],
  });

  assert.equal(smoke.ok, true, smoke.errors.join('; '));
  assert.ok(smoke.framesTested >= 5);
  assert.ok(smoke.drawCallsObserved >= 30);
});

test('4. validateCustomArtSpec enforces 0..100 bounds, SVG whitelist, ink coverage, and blocks unsafe strings', () => {
  // Valid spec with solid hex & 2-stop gradient
  const validSpec = {
    id: 'custom-solar-inverter',
    subject: 'Solar inverter unit',
    aspect: 1.1,
    layers: [
      {
        path: 'M 15 15 L 85 15 L 85 85 L 15 85 Z',
        fill: { type: 'linear', x1: 15, y1: 15, x2: 85, y2: 85, stops: ['#1E293B', '#0F172A'] },
        stroke: '#38BDF8',
        strokeWidth: 2,
      },
      {
        path: 'M 32 32 L 68 32 L 50 68 Z',
        fill: '#F5C451',
      },
    ],
    anchors: { center: { x: 50, y: 50 } },
  };
  const okOutcome = validateCustomArtSpec(validSpec, 'Solar inverter unit');
  assert.equal(okOutcome.ok, true, okOutcome.reason);
  assert.ok((okOutcome.inkCoverage ?? 0) >= 0.15);

  // Reject URL / javascript: / HTML <script>
  for (const payload of [
    'https://evil.test/steal',
    'javascript:alert(1)',
    '<script>alert(1)</script>',
    'M 10 10 L 90 90 url(http://bad)',
  ]) {
    const out = validateCustomArtSpec({
      id: 'custom-bad',
      subject: payload,
      layers: [{ path: 'M 20 20 L 80 20 L 80 80 L 20 80 Z', fill: '#F5C451' }],
    });
    assert.equal(out.ok, false, `Expected rejection for unsafe payload: ${payload}`);
  }

  // Reject disallowed path command (e.g., X)
  const badCmd = validateCustomArtSpec({
    id: 'custom-cmd',
    subject: 'Widget',
    layers: [{ path: 'M 10 10 X 80 80', fill: '#F5C451' }],
  });
  assert.equal(badCmd.ok, false);

  // Reject out-of-bounds coordinates
  const oob = validateCustomArtSpec({
    id: 'custom-oob',
    subject: 'Widget',
    layers: [{ path: 'M 10 10 L 150 20 L 80 80 Z', fill: '#F5C451' }],
  });
  assert.equal(oob.ok, false);

  // Reject > 16 layers
  const tooManyLayers = validateCustomArtSpec({
    id: 'custom-layers',
    subject: 'Widget',
    layers: Array.from({ length: 17 }, () => ({
      path: 'M 20 20 L 80 20 L 80 80 L 20 80 Z',
      fill: '#F5C451',
    })),
  });
  assert.equal(tooManyLayers.ok, false);

  // Reject > 1200 char path
  const tooLongPath = validateCustomArtSpec({
    id: 'custom-long',
    subject: 'Widget',
    layers: [{ path: 'M 20 20 ' + 'L 30 30 '.repeat(220) + 'Z', fill: '#F5C451' }],
  });
  assert.equal(tooLongPath.ok, false);

  // Reject tiny <12x12 bounding box
  const tiny = validateCustomArtSpec({
    id: 'custom-tiny',
    subject: 'Widget',
    layers: [{ path: 'M 46 46 L 52 46 L 52 52 L 46 52 Z', fill: '#F5C451' }],
  });
  assert.equal(tiny.ok, false);

  // Reject < 2% ink coverage (ultra-thin long hairline triangle across diagonal)
  const sparse = validateCustomArtSpec({
    id: 'custom-sparse',
    subject: 'Widget',
    layers: [{ path: 'M 10 50 L 90 50.2 L 90 50.3 L 10 50.1 Z', fill: '#F5C451' }],
  });
  assert.equal(sparse.ok, false);
});

test('5. validateAndFixStoryboard repairs invalid artId, missing hero art on literal_subject scenes, recurring consistency, and non-recurring repeats', () => {
  const analysis = analyzeEngineInput({
    title: 'Rider Security',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'A rider refuels a motorcycle while keeping API keys locked cleanly.',
    scriptText: '',
    duration: '30s',
  });
  const direction = buildDefaultCreativeDirection({
    analysis,
    palette: ['#0B1020', '#161E35', '#F5C451', '#38BDF8', '#F8FAFC', '#94A3B8'],
  });

  const scenes = [
    {
      id: 's1',
      label: 'Empty Tank',
      start: 0,
      end: 7.5,
      mainSubject: 'motorcycle',
      visualConcept: 'Motorcycle running low near fuel station',
      primaryText: 'Motorcycle Needs Fuel',
      secondaryText: 'Spot low fuel early',
      motif: 'diagram',
      transition: 'crossfade',
      transitionIn: 'crossfade',
      visualNeed: 'literal_subject',
      visualMedium: 'literal_illustration',
      composition: { focalPoint: 'Motorcycle', layout: 'centered-hero' },
      camera: 'push-in',
      complexity: 'high',
      // Intentionally missing `art` on literal_subject scene!
    },
    {
      id: 's2',
      label: 'Refuel Action',
      start: 7.5,
      end: 15,
      mainSubject: 'delivery scooter',
      visualConcept: 'Fuel pump fills the rider tank',
      primaryText: 'Connect Clean Fuel',
      secondaryText: 'Smooth flow to tank',
      motif: 'pathway-nodes',
      transition: 'accent-wipe',
      transitionIn: 'accent-wipe',
      visualNeed: 'literal_subject',
      visualMedium: 'literal_illustration',
      composition: { focalPoint: 'Pump', layout: 'split-vertical' },
      camera: 'pan',
      complexity: 'medium',
      art: [
        { subject: 'Fuel dispenser', artId: 'imaginary-pump-99', role: 'hero' },
        { subject: 'delivery scooter', artId: 'motorcycle', role: 'support' },
      ],
    },
    {
      id: 's3',
      label: 'Check Engine',
      start: 15,
      end: 22.5,
      mainSubject: 'warning alert',
      visualConcept: 'Security lock check',
      primaryText: 'Lock Credentials Safely',
      secondaryText: 'Zero leaked tokens',
      motif: 'badge-reveal',
      transition: 'slide-left',
      transitionIn: 'slide-left',
      visualNeed: 'literal_subject',
      visualMedium: 'literal_illustration',
      composition: { focalPoint: 'Lock', layout: 'stacked-zones' },
      camera: 'none',
      complexity: 'medium',
      art: [
        { subject: 'Security lock', artId: 'lock', role: 'hero' },
        { subject: 'delivery scooter', artId: 'car', role: 'support' }, // Inconsistent with s2 'delivery scooter' -> should align to 'motorcycle'
      ],
    },
    {
      id: 's4',
      label: 'Repeat Hero Non-Recurring',
      start: 22.5,
      end: 30,
      mainSubject: 'shield',
      visualConcept: 'Rocket speed launch after service',
      primaryText: 'Ready For Full Speed',
      secondaryText: 'Smooth verified ride',
      motif: 'stat-card',
      transition: 'scale-through',
      transitionIn: 'scale-through',
      visualNeed: 'literal_subject',
      visualMedium: 'literal_illustration',
      composition: { focalPoint: 'Rocket', layout: 'poster' },
      camera: 'parallax',
      complexity: 'high',
      art: [{ subject: 'Another lock badge', artId: 'lock', role: 'hero' }], // Consecutive repeat of 'lock' without continuityNote -> swapped!
    },
  ];

  const out = validateAndFixStoryboard({
    direction,
    scenes,
    aspect: '9:16',
    recurringSubjects: ['delivery scooter'],
  });

  const joined = out.findings.join('\n');
  assert.match(joined, /Literal-subject scene s1 missing hero art entry/);
  assert.match(joined, /Invalid artId "imaginary-pump-99"/);
  assert.match(joined, /Inconsistent artId "car" for recurring subject "delivery scooter"/);
  assert.match(joined, /Consecutive hero artId repeat "lock" at s4/);

  // Repaired scene expectations
  assert.ok(out.scenes[0].art && out.scenes[0].art[0].artId === 'motorcycle');
  assert.equal(out.scenes[1].art[0].artId, 'fuel-pump');
  assert.equal(out.scenes[2].art[1].artId, 'motorcycle');
  assert.notEqual(out.scenes[3].art[0].artId, 'lock');
});

test('6. Engine integration: Fast mode runs 0 custom art calls with deterministic catalog fallback; Best mode runs 1 batched custom art call & resumes checkpoints cleanly', async () => {
  const basePlanWithUncataloguedHero = JSON.stringify({
    title: 'Quantum Drone Telemetry',
    language: 'en',
    totalDuration: 24,
    palette: ['#0B1020', '#161E35', '#F5C451', '#38BDF8', '#F8FAFC', '#94A3B8'],
    fontFamily: 'Inter',
    visualStyle: 'Crisp studio telemetry dark UI',
    scenes: [
      {
        id: 's1',
        label: 'Drone Scan',
        start: 0,
        end: 12,
        visualConcept: 'Hexacopter scanning bridge',
        primaryText: 'Inspect Bridges Faster',
        secondaryText: 'Autonomous optical sweep',
        motif: 'radial-ring',
        transition: 'crossfade',
        transitionIn: 'crossfade',
        visualNeed: 'literal_subject',
        visualMedium: 'literal_illustration',
        composition: { focalPoint: 'Drone', layout: 'centered-hero' },
        camera: 'push-in',
        complexity: 'high',
        art: [
          {
            subject: 'Autonomous quadcopter',
            artId: null,
            role: 'hero',
            why: 'Custom drone hardware silhouette',
          },
          {
            subject: 'Optical camera',
            artId: 'camera',
            role: 'support',
          },
        ],
      },
      {
        id: 's2',
        label: 'Verified Safe',
        start: 12,
        end: 24,
        visualConcept: 'Security badge & report',
        primaryText: 'Instant Structural Report',
        secondaryText: 'Zero manual scaffolding delay',
        motif: 'bar-gauge',
        transition: 'accent-wipe',
        transitionIn: 'accent-wipe',
        visualNeed: 'literal_subject',
        visualMedium: 'literal_illustration',
        composition: { focalPoint: 'Shield', layout: 'stacked-zones' },
        camera: 'pan',
        complexity: 'high',
        art: [
          {
            subject: 'Verified safety shield',
            artId: 'shield-check',
            role: 'hero',
          },
        ],
      },
    ],
  });

  const validCodeUsingCatalog = `
    function renderFrame(ctx, state, api) {
      const safe = api.getSafeRect(state);
      ctx.fillStyle = '#0B1020';
      ctx.fillRect(0, 0, state.width, state.height);
      const mid = state.duration * 0.5;
      const s1 = api.sceneTiming(state.t, 0, mid, 0.3, 0.3);
      if (s1.active) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, s1.opacity);
        api.art.draw(ctx, 'camera', { x: safe.cx, y: safe.y + safe.h * 0.32, size: safe.S * 0.34, t: state.t });
        api.drawTextBox(ctx, 'Inspect Bridges Faster', {
          x: safe.x, y: safe.y + safe.h * 0.60, maxWidth: safe.w, maxHeight: safe.h * 0.25,
          fontSize: Math.round(safe.S * 0.068), color: '#F8FAFC', align: 'center',
        });
        ctx.restore();
      }
      const s2 = api.sceneTiming(state.t, mid, state.duration, 0.3, 0.3);
      if (s2.active) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, s2.opacity);
        api.art.draw(ctx, 'shield-check', { x: safe.cx, y: safe.y + safe.h * 0.32, size: safe.S * 0.34, t: state.t });
        api.drawTextBox(ctx, 'Instant Structural Report', {
          x: safe.x, y: safe.y + safe.h * 0.60, maxWidth: safe.w, maxHeight: safe.h * 0.25,
          fontSize: Math.round(safe.S * 0.068), color: '#F8FAFC', align: 'center',
        });
        ctx.restore();
      }
    }
  `;

  // (A) Fast mode -> 0 custom-art calls, deterministic fallback applied
  const fastKinds = [];
  const fastRes = await runCodeToVideoEngine({
    title: 'Drone Telemetry Fast',
    mode: 'idea',
    inputMode: 'describe',
    promptText: 'Explain autonomous bridge inspection drones and structural verification.',
    scriptText: '',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    qualityMode: 'fast',
    transport: async (prompt, opts) => {
      const kind = classifyCall(prompt);
      fastKinds.push(kind);
      if (kind === 'plan') return mockRes(basePlanWithUncataloguedHero);
      if (kind === 'write') {
        assert.ok(
          (opts?.systemInstruction || '').includes('api.art.draw(ctx, id') &&
            prompt.includes('api.art.draw(ctx, artId'),
          'Writer systemInstruction and prompt must document api.art.draw'
        );
        return mockRes(validCodeUsingCatalog);
      }
      throw new Error(`Fast mode must NOT run ${kind}`);
    },
  });

  assert.deepEqual(fastKinds, ['plan', 'write']);
  assert.equal(fastRes.report?.artCustomSpecsCount, 0);
  assert.ok((fastRes.report?.artFallbacksCount ?? 0) >= 1);
  assert.ok((fastRes.report?.artCatalogHits ?? 0) >= 2);
  assert.ok((fastRes.report?.writerCodeChars ?? 0) > 100);
  assert.equal(fastRes.report?.codeTruncationCount, 0);
  assert.equal(Object.keys(fastRes.videoCode.meta.customArtSpecs ?? {}).length, 0);

  // (B) Best mode -> 1 batched custom-art call + checkpoint persistence + legacy checkpoint compatibility
  const bestStore = createMemoryCheckpointStore();
  const bestKinds = [];
  let sawCustomIdInWriter = false;

  const validCodeWithCustomHero = `
    function renderFrame(ctx, state, api) {
      const safe = api.getSafeRect(state);
      ctx.fillStyle = '#0B1020';
      ctx.fillRect(0, 0, state.width, state.height);
      const mid = state.duration * 0.5;
      const s1 = api.sceneTiming(state.t, 0, mid, 0.3, 0.3);
      if (s1.active) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, s1.opacity);
        api.art.draw(ctx, 'custom-autonomous-quadcopter', {
          x: safe.cx, y: safe.y + safe.h * 0.32, size: safe.S * 0.34, t: state.t,
        });
        api.drawTextBox(ctx, 'Inspect Bridges Faster', {
          x: safe.x, y: safe.y + safe.h * 0.60, maxWidth: safe.w, maxHeight: safe.h * 0.25,
          fontSize: Math.round(safe.S * 0.068), color: '#F8FAFC', align: 'center',
        });
        ctx.restore();
      }
      const s2 = api.sceneTiming(state.t, mid, state.duration, 0.3, 0.3);
      if (s2.active) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.05, s2.opacity);
        api.art.draw(ctx, 'shield-check', {
          x: safe.cx, y: safe.y + safe.h * 0.32, size: safe.S * 0.34, t: state.t,
        });
        api.drawTextBox(ctx, 'Instant Structural Report', {
          x: safe.x, y: safe.y + safe.h * 0.60, maxWidth: safe.w, maxHeight: safe.h * 0.25,
          fontSize: Math.round(safe.S * 0.068), color: '#F8FAFC', align: 'center',
        });
        ctx.restore();
      }
    }
  `;

  const bestRes = await runCodeToVideoEngine(
    {
      title: 'Drone Telemetry Best',
      mode: 'idea',
      inputMode: 'describe',
      promptText: 'Explain autonomous bridge inspection drones and structural verification.',
      scriptText: '',
      aspect: '9:16',
      duration: '15s',
      resolution: '720p',
      checkpointStore: bestStore,
      projectId: 'proj-art-best',
      transport: async (prompt) => {
        const kind = classifyCall(prompt);
        bestKinds.push(kind);
        if (kind === 'plan') return mockRes(basePlanWithUncataloguedHero);
        if (kind === 'custom-art') {
          return mockRes(
            JSON.stringify({
              specs: [
                {
                  id: 'custom-autonomous-quadcopter',
                  subject: 'Autonomous quadcopter',
                  aspect: 1.25,
                  layers: [
                    {
                      path: 'M 15 35 L 85 35 L 75 58 L 25 58 Z',
                      fill: { type: 'linear', x1: 15, y1: 35, x2: 85, y2: 58, stops: ['#38BDF8', '#1E293B'] },
                      stroke: '#F8FAFC',
                      strokeWidth: 2,
                    },
                    {
                      path: 'M 36 58 L 64 58 L 58 76 L 42 76 Z',
                      fill: '#F5C451',
                      stroke: '#0F172A',
                      strokeWidth: 2,
                    },
                  ],
                  anchors: { center: { x: 50, y: 52 }, cameraPod: { x: 50, y: 74 } },
                },
              ],
            })
          );
        }
        if (kind === 'write') {
          sawCustomIdInWriter = prompt.includes('custom-autonomous-quadcopter');
          return mockRes(validCodeWithCustomHero);
        }
        if (kind === 'polish') return mockRes(validCodeWithCustomHero);
        throw new Error(`Unexpected call: ${kind}`);
      },
    },
    { qualityMode: 'best' }
  );

  assert.deepEqual(bestKinds, ['plan', 'custom-art', 'write', 'polish']);
  assert.equal(sawCustomIdInWriter, true);
  assert.equal(bestRes.report?.artCustomSpecsCount, 1);
  assert.ok((bestRes.report?.artCallTokens ?? 0) > 0);
  assert.ok(bestRes.videoCode.meta.customArtSpecs?.['custom-autonomous-quadcopter']);

  // Interrupted Best checkpoint at Stage 4 resumes cleanly with customArtSpecs intact
  const savedCp = await bestStore.loadLatest();
  assert.ok(savedCp);
  const interruptedBestCp = structuredClone(savedCp);
  interruptedBestCp.status = 'FAILED';
  interruptedBestCp.currentStage = 'polish';
  delete interruptedBestCp.resultVideoCode;
  interruptedBestCp.stages.polish = { status: 'PENDING', attempts: 0 };

  const compatBest = validateCheckpointCompatibility(interruptedBestCp, {
    projectId: 'proj-art-best',
    title: 'Drone Telemetry Best',
    inputMode: 'describe',
    activeRawText: 'Explain autonomous bridge inspection drones and structural verification.',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'best',
    skillId: null,
    skillContentHash: null,
    uploadedImageId: null,
  });
  assert.equal(compatBest.compatible, true, compatBest.reason);

  // Legacy checkpoint without art or customArtSpecs remains compatible
  const legacyCp = structuredClone(savedCp);
  legacyCp.version = CHECKPOINT_VERSION;
  legacyCp.status = 'FAILED';
  legacyCp.currentStage = 'build';
  delete legacyCp.resultVideoCode;
  if (legacyCp.stages.plan.output?.creativePlan) {
    delete legacyCp.stages.plan.output.creativePlan.customArtSpecs;
    for (const sc of legacyCp.stages.plan.output.creativePlan.scenes) {
      delete sc.art;
    }
  }
  legacyCp.stages.build = { status: 'PENDING', attempts: 0 };
  legacyCp.stages.polish = { status: 'PENDING', attempts: 0 };

  const compatLegacy = validateCheckpointCompatibility(legacyCp, {
    projectId: 'proj-art-best',
    title: 'Drone Telemetry Best',
    inputMode: 'describe',
    activeRawText: 'Explain autonomous bridge inspection drones and structural verification.',
    aspect: '9:16',
    duration: '15s',
    resolution: '720p',
    fps: 30,
    qualityMode: 'best',
    skillId: null,
    skillContentHash: null,
    uploadedImageId: null,
  });
  assert.equal(compatLegacy.compatible, true);
});

test('7. PreviewPlayer and MP4 Exporter share identical SandboxVideoHost -> buildSandboxIframeHtml -> api.art runtime initialization', () => {
  const html = buildSandboxIframeHtml();
  assert.ok(html.includes('createArtModule'));
  assert.ok(html.includes('api.art.setDefaultPalette'));
  assert.ok(html.includes('api.art.setLowEnd'));
  assert.ok(html.includes('api.art.registerCustomSpecs'));

  const previewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'components/preview/PreviewPlayer.tsx'),
    'utf8'
  );
  const exportSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'services/mp4Exporter.ts'),
    'utf8'
  );
  const hostSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'lib/codeVideo/sandboxHost.ts'),
    'utf8'
  );

  assert.match(previewSrc, /SandboxVideoHost/);
  assert.match(exportSrc, /SandboxVideoHost/);
  assert.match(hostSrc, /buildSandboxIframeHtml/);
});
