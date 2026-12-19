import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { evalTrack } from '../lib/shortkit/engine/camera/moves.ts';
import { pirateDemoTrack } from '../lib/shortkit/engine/camera/demo.ts';
import { townDemo } from '../lib/shortkit/engine/demos/townDemo.ts';
import { canyonDemo } from '../lib/shortkit/engine/demos/canyonDemo.ts';
import { compileSpec } from '../lib/shortkit/spec/compile.ts';
import { cameraEnergy } from '../lib/shortkit/spec/metrics.ts';
import { normalizeSpec } from '../lib/shortkit/spec/normalize.ts';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples.ts';
import { LIMITS } from '../lib/shortkit/spec/schema.ts';
import { validateSpec } from '../lib/shortkit/spec/validate.ts';

const GOLDEN_HASHES = {
  pirateDemoTrack: 'db98d545dd42172a3570d4469512099203bdcfaf1f78da09a31231f548ae51c4',
  townDemo: 'ab8abcccdd1e0ae4d2d2db257bf4644c7482ff19238018645ec8b72f7c93064b',
  canyonDemo: 'a1b51968c791b15e63771b36d459d1a633a1f157f010be1f4031a487ba34bbdd',
};

const BASELINE_ENERGY = {
  'Missing Compass': { viewDeg: 0.2843, posCm: 1.5859 },
  'Lantern After Midnight': { viewDeg: 0.3228, posCm: 1.5984 },
  'ভোরের ট্রেন': { viewDeg: 0.2834, posCm: 1.5483 },
};

function hashTrack(track) {
  const samples = [];
  for (let f = 0; f <= 299; f += 5) {
    samples.push(evalTrack(track, f));
  }
  return createHash('sha256').update(JSON.stringify(samples)).digest('hex');
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

test('existing demo camera tracks stay bit-identical (golden SHA-256 hashes)', () => {
  assert.equal(hashTrack(pirateDemoTrack), GOLDEN_HASHES.pirateDemoTrack);
  assert.equal(hashTrack(townDemo.track), GOLDEN_HASHES.townDemo);
  assert.equal(hashTrack(canyonDemo.track), GOLDEN_HASHES.canyonDemo);
});

test('Move.ease semantics: undefined === inOut, linear/out monotonic 0 -> 1', () => {
  const base = { pos: [0, 1.5, 5], target: [0, 1, 0], fov: 46, roll: 0 };
  const tUndef = { base, moves: [{ type: 'push', f0: 0, f1: 100, to: 0.5 }] };
  const tInOut = { base, moves: [{ type: 'push', f0: 0, f1: 100, to: 0.5, ease: 'inOut' }] };
  const tLin = { base, moves: [{ type: 'push', f0: 0, f1: 100, to: 0.5, ease: 'linear' }] };
  const tOut = { base, moves: [{ type: 'push', f0: 0, f1: 100, to: 0.5, ease: 'out' }] };

  let prevLin = Infinity;
  let prevOut = Infinity;
  for (let f = 0; f <= 100; f += 5) {
    assert.deepEqual(evalTrack(tUndef, f), evalTrack(tInOut, f));
    const zLin = evalTrack(tLin, f).pos[2];
    const zOut = evalTrack(tOut, f).pos[2];
    assert.ok(zLin <= prevLin + 1e-9, `linear should be monotonic at f=${f}`);
    assert.ok(zOut <= prevOut + 1e-9, `out should be monotonic at f=${f}`);
    prevLin = zLin;
    prevOut = zOut;
  }

  // At midpoint (t = 0.5), ease-out should be ahead of linear (closer to target)
  assert.ok(evalTrack(tOut, 50).pos[2] < evalTrack(tLin, 50).pos[2]);
  assert.equal(evalTrack(tLin, 50).pos[2], 3.75);
});

test('compiled SAMPLE_SPECS have movingFrac >= 0.9, zero holds, passing checkTrack, and faster energy than baseline', () => {
  for (const sample of SAMPLE_SPECS) {
    const { story, report } = compileSpec(sample);
    const e = cameraEnergy(story.track, story.frames);
    const b = BASELINE_ENERGY[sample.title];
    const holds = story.track.moves.filter((m) => m.type === 'hold').length;

    assert.equal(holds, 0, `${sample.title}: expected zero hold fallbacks`);
    assert.ok(e.movingFrac >= 0.9, `${sample.title}: movingFrac ${e.movingFrac} < 0.9`);
    assert.ok(e.viewDegPerFrame > b.viewDeg, `${sample.title}: expected viewDegPerFrame > baseline`);
    assert.ok(e.posCmPerFrame > b.posCm, `${sample.title}: expected posCmPerFrame > baseline`);
    assert.equal(report.cameraCheck.pass, true, `${sample.title}: cameraCheck failed`);

    for (let f = 0; f < story.frames; f++) {
      const cam = evalTrack(story.track, f);
      for (const n of [...cam.pos, ...cam.target, cam.fov, cam.roll ?? 0]) {
        assert.equal(Number.isFinite(n), true, `${sample.title} NaN/Inf at f=${f}`);
      }
    }
  }
});

test('normalizeSpec fixes consecutive identical (framing, side) with FRAMING_VARIED', () => {
  const spec = clone(SAMPLE_SPECS[0]);
  spec.shots[0].framing = 'medium';
  spec.shots[0].side = 'left';
  spec.shots[1].framing = 'medium';
  spec.shots[1].side = 'left';

  const { spec: norm, fixed } = normalizeSpec(spec);
  assert.ok(fixed.some((i) => i.code === 'FRAMING_VARIED' && i.path === 'shots[1].framing'));
  assert.notEqual(norm.shots[1].framing, norm.shots[0].framing);
});

test('LIMITS.maxWhips is 4 and validateSpec warns (not errors) on PACING_SLOW and OPENING_TOO_LONG', () => {
  assert.equal(LIMITS.maxWhips, 4);

  const spec = clone(SAMPLE_SPECS[0]);
  spec.shots[1].transition = 'whip';
  spec.shots[2].transition = 'whip';
  spec.shots[3].transition = 'whip';
  spec.shots[4].transition = 'whip';
  const okWhips = validateSpec(spec);
  assert.equal(okWhips.some((i) => i.code === 'TOO_MANY_WHIPS'), false);

  spec.shots[5].transition = 'whip';
  const tooMany = validateSpec(spec);
  assert.equal(tooMany.some((i) => i.code === 'TOO_MANY_WHIPS' && i.severity === 'error'), true);

  // SAMPLE_SPECS[0] has 2.5s shots and 2.5s shot 0 -> both warnings, zero errors
  const sampleIssues = validateSpec(SAMPLE_SPECS[0]);
  assert.equal(sampleIssues.some((i) => i.severity === 'error'), false);
  assert.equal(sampleIssues.some((i) => i.code === 'PACING_SLOW' && i.severity === 'warning'), true);
  assert.equal(sampleIssues.some((i) => i.code === 'OPENING_TOO_LONG' && i.severity === 'warning'), true);
});
