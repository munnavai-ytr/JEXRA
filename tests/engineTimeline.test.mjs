import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRegistry,
  evaluateFrame,
  layoutScenes,
  locateTime,
  registerCoreModules,
  SAMPLE_ORBIT_CUBE,
  SAMPLE_THREE_SCENE,
  skeletonFromPlan,
  validateSpec,
} from '../lib/engine/index.ts';

function makeRegistry() {
  const r = createRegistry();
  registerCoreModules(r);
  return r;
}

test('layoutScenes computes contiguous starts and totalDuration', () => {
  const s = structuredClone(SAMPLE_THREE_SCENE.scenes);
  s[1].start = 99;
  const out = layoutScenes(s);
  assert.equal(out.scenes[0].start, 0);
  assert.equal(out.scenes[1].start, 4);
  assert.equal(out.scenes[2].start, 8);
  assert.equal(out.totalDuration, 12);
});

test('locateTime handles boundaries, transition overlap, and clamps', () => {
  const start = locateTime(SAMPLE_THREE_SCENE, -5);
  assert.equal(start.sceneIndex, 0);
  assert.equal(start.t, 0);

  const tr = locateTime(SAMPLE_THREE_SCENE, 4.3);
  assert.equal(tr.sceneIndex, 1);
  assert.ok(tr.transition);
  assert.equal(tr.transition.fromIndex, 0);
  assert.equal(tr.transition.type, 'fade');
  assert.ok(Math.abs(tr.transition.progress - 0.5) < 1e-4);

  const end = locateTime(SAMPLE_THREE_SCENE, 999);
  assert.equal(end.sceneIndex, 2);
  assert.ok(end.t < 12);
});

test('evaluateFrame is pure/deterministic and passes 1,800-frame budget for 150 nodes', () => {
  const reg = makeRegistry();
  const f1 = evaluateFrame(SAMPLE_ORBIT_CUBE, reg, 2.5);
  const f2 = evaluateFrame(SAMPLE_ORBIT_CUBE, reg, 2.5);
  assert.deepEqual(f1, f2);

  // Build 150-node scene
  const heavy = structuredClone(SAMPLE_ORBIT_CUBE);
  heavy.meta.durationSec = 60;
  heavy.scenes[0].dur = 60;
  heavy.scenes[0].nodes = Array.from({ length: 150 }, (_, i) => ({
    id: `node_${i}`,
    module: 'prim',
    props: { shape: 'box', size: [0.3, 0.3, 0.3], color: '$0' },
    transform: { pos: [(i % 15) * 0.5, 0.5, Math.floor(i / 15) * 0.5] },
    behaviors: [{ type: 'spin', axis: 'y', rps: 0.25 }],
  }));

  const t0 = performance.now();
  for (let frame = 0; frame < 1800; frame += 1) {
    evaluateFrame(heavy, reg, frame / 30);
  }
  const elapsedMs = performance.now() - t0;
  console.log(`PERF_1800_FRAMES_150_NODES_MS=${elapsedMs.toFixed(1)}`);
  assert.ok(elapsedMs < 400, `Expected < 400ms, got ${elapsedMs.toFixed(1)}ms`);
});

test('skeletonFromPlan builds a valid zero-fix VideoSpec from a 5-beat plan', () => {
  const reg = makeRegistry();
  const fixturePlan = {
    v: 1,
    language: 'en',
    title: 'Five Beat Demo',
    logline: 'Quick 5 beat vertical plan.',
    format: { aspect: '9:16', durationSec: 20 },
    tone: 'crisp',
    style: {
      look: 'Minimal clean studio lighting.',
      palette: ['#111827', '#f59e0b', '#38bdf8'],
      pacing: 'medium',
    },
    beats: [
      { id: 'b1', title: 'Hook', seconds: 3, narration: 'Stop.', visuals: 'Opening close-up.' },
      { id: 'b2', title: 'Setup', seconds: 4, narration: 'Look.', visuals: 'Wide view.' },
      { id: 'b3', title: 'Build', seconds: 5, narration: 'Watch.', visuals: 'Action shot.' },
      { id: 'b4', title: 'Payoff', seconds: 5, narration: 'Nice.', visuals: 'Result.' },
      { id: 'b5', title: 'Close', seconds: 3, narration: 'Done.', visuals: 'Hold.' },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
  };

  const spec = skeletonFromPlan(fixturePlan, { seed: 42, fps: 30 });
  assert.equal(spec.scenes.length, 5);
  assert.equal(spec.meta.durationSec, 20);
  assert.equal(spec.palette.bg, '#111827');
  assert.deepEqual(spec.palette.colors, ['#f59e0b', '#38bdf8']);
  assert.deepEqual(
    spec.scenes.map((s) => s.beatId),
    ['b1', 'b2', 'b3', 'b4', 'b5']
  );

  const res = validateSpec(spec, reg);
  assert.equal(res.ok, true);
  assert.equal(res.fixed.length, 0);
});
