import test from 'node:test';
import assert from 'node:assert/strict';

import { activeWord } from '../lib/shortkit/engine/subtitles.ts';
import { evalTrack, trackCuts, trackSweeps } from '../lib/shortkit/engine/camera/moves.ts';
import { pirateDemoTrack } from '../lib/shortkit/engine/camera/demo.ts';
import { checkTrack } from '../lib/shortkit/engine/camera/check.ts';
import * as THREE from 'three';
import { applyCharacterLight } from '../lib/shortkit/engine/lightFix.ts';
import { compareStatsForLeak, createLeakGuard } from '../lib/shortkit/engine/leakGuard.ts';
import {
  PERF_LAB_CONFIGS,
  PERF_FRAMES,
  aggregatePerfSamples,
  formatPerfTable,
} from '../lib/shortkit/engine/perf.ts';
import {
  EXPORT_RESOLUTIONS,
  H264_CODEC_CANDIDATES,
  bitrateForResolution,
  createEtaTracker,
  ensureEvenSize,
  estimateFileSizeMb,
} from '../lib/shortkit/engine/export/mp4Helpers.ts';
import { SET_LIST, SETS, getSet } from '../lib/shortkit/engine/sets/registry.ts';
import { pirateDeckSet } from '../lib/shortkit/engine/sets/pirateDeck.ts';
import { townStreetSet } from '../lib/shortkit/engine/sets/townStreet.ts';
import { canyonRailwaySet } from '../lib/shortkit/engine/sets/canyonRailway.ts';
import { CAST_LIST, CAST, getCastMember } from '../lib/shortkit/engine/cast/cast.ts';
import {
  actorPose,
  actionEnd,
  actorGroundD,
} from '../lib/shortkit/engine/acting/actions.ts';
import { DEMO_LIST, getDemo } from '../lib/shortkit/engine/demos/index.ts';

test('activeWord handles before, inside, <=8 frame gap, >8 frame gap, and after last word', () => {
  const words = [
    { t: 'The', f0: 10, f1: 20 },
    { t: 'wind', f0: 26, f1: 36 }, // gap = 6 (<= 8)
    { t: 'is', f0: 50, f1: 60 },   // gap = 14 (> 8)
  ];

  // Before first word
  assert.equal(activeWord(words, 0), null);
  assert.equal(activeWord(words, 9), null);

  // Inside first word
  assert.equal(activeWord(words, 10)?.t, 'The');
  assert.equal(activeWord(words, 19)?.t, 'The');

  // Gap <= 8: previous word stays until next f0 (26)
  assert.equal(activeWord(words, 24)?.t, 'The');
  assert.equal(activeWord(words, 25)?.t, 'The');
  assert.equal(activeWord(words, 26)?.t, 'wind');

  // Gap > 8: disappears at f1 + 4 (36 + 4 = 40)
  assert.equal(activeWord(words, 39)?.t, 'wind');
  assert.equal(activeWord(words, 40), null);
  assert.equal(activeWord(words, 49), null);
  assert.equal(activeWord(words, 50)?.t, 'is');

  // After last word: stays until f1 + 4 (60 + 4 = 64), null at >= 64
  assert.equal(activeWord(words, 63)?.t, 'is');
  assert.equal(activeWord(words, 64), null);
  assert.equal(activeWord(words, 100), null);
});

test('evalTrack(pirateDemoTrack, F) is finite for 0..300 and order-independent', () => {
  const sequential = [];
  for (let f = 0; f <= 300; f++) {
    const cam = evalTrack(pirateDemoTrack, f);
    for (const v of [...cam.pos, ...cam.target, cam.fov, cam.roll ?? 0]) {
      assert.equal(Number.isFinite(v), true, `Expected finite number at f=${f}`);
    }
    if (f < 300) sequential.push(cam);
  }

  const shuffle = (seed) => {
    const arr = Array.from({ length: 300 }, (_, i) => i);
    let s = seed;
    for (let i = arr.length - 1; i > 0; i--) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const j = s % (i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  for (const seed of [42, 1337]) {
    const order = shuffle(seed);
    for (const f of order) {
      assert.deepEqual(evalTrack(pirateDemoTrack, f), sequential[f]);
    }
  }
});

test('pirateDemoTrack has no consecutive jumps > 3m or > 20deg outside declared cut and whip', () => {
  const cuts = new Set(trackCuts(pirateDemoTrack));
  const sweeps = trackSweeps(pirateDemoTrack);
  const inSweep = (f) => sweeps.some((s) => f > s.f0 && f <= s.f1);

  const viewDir = (cam) => {
    const dx = cam.target[0] - cam.pos[0];
    const dy = cam.target[1] - cam.pos[1];
    const dz = cam.target[2] - cam.pos[2];
    const l = Math.hypot(dx, dy, dz) || 1;
    return [dx / l, dy / l, dz / l];
  };

  for (let f = 1; f < 300; f++) {
    if (cuts.has(f) || inSweep(f)) continue;
    const a = evalTrack(pirateDemoTrack, f - 1);
    const b = evalTrack(pirateDemoTrack, f);
    const posJump = Math.hypot(
      b.pos[0] - a.pos[0],
      b.pos[1] - a.pos[1],
      b.pos[2] - a.pos[2]
    );
    const va = viewDir(a);
    const vb = viewDir(b);
    const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
    const degJump = (Math.acos(dot) * 180) / Math.PI;

    assert.equal(posJump <= 3, true, `Position jump ${posJump} at f=${f}`);
    assert.equal(degJump <= 20, true, `Angle jump ${degJump} at f=${f}`);
  }
});

test('checkTrack(pirateDemoTrack, 300, 1920) passes all CAMERA lines', () => {
  const res = checkTrack(pirateDemoTrack, 300, 1920);
  console.log('\n[pirateDemoTrack CAMERA]\n' + res.lines.join('\n'));
  const nanLine = res.lines.find((l) => l.startsWith('NaN:'));
  const cutsLine = res.lines.find((l) => l.startsWith('CUTS:'));
  assert.match(nanLine ?? '', /none → PASS/);
  assert.match(cutsLine ?? '', /declared 1 \(150\).*→ PASS/);
  assert.equal(res.pass, true, `Expected all CAMERA checks to pass:\n${res.lines.join('\n')}`);
});

test('checkTrack flags a track with an intentionally bad 40-frame whip move', () => {
  const badTrack = {
    base: pirateDemoTrack.base,
    moves: [
      { type: 'whip', f0: 10, f1: 50, deg: 45 },
      { type: 'arc', f0: 50, f1: 299, deg: 60 },
    ],
  };
  const res = checkTrack(badTrack, 300, 1920);
  assert.equal(res.pass, false);
  assert.equal(
    res.lines.some((l) => l.includes('WHIP:') && l.includes('FAIL')),
    true,
    `Expected WHIP failure line:\n${res.lines.join('\n')}`
  );
});

test('applyCharacterLight updates uLight on single and array ShaderMaterials', () => {
  const group = new THREE.Group();
  const child = new THREE.Group();
  const m1 = new THREE.ShaderMaterial({
    uniforms: { uLight: { value: new THREE.Vector3(0, 1, 0) } },
  });
  const m2 = new THREE.ShaderMaterial({
    uniforms: { uLight: { value: new THREE.Vector3(1, 0, 0) } },
  });
  const basic = new THREE.MeshBasicMaterial();
  const mesh1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), m1);
  const mesh2 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [basic, m2]);
  child.add(mesh1, mesh2);
  group.add(child);

  const count = applyCharacterLight(group, { light: [-0.5, 0.7, 0.2] });
  assert.equal(count, 2);
  assert.deepEqual(m1.uniforms.uLight.value.toArray(), [-0.5, 0.7, 0.2]);
  assert.deepEqual(m2.uniforms.uLight.value.toArray(), [-0.5, 0.7, 0.2]);
});

test('leakGuard flags >5 growth in geometries or textures and passes <=5', () => {
  const ok = compareStatsForLeak(
    { geometries: 120, textures: 50 },
    { geometries: 125, textures: 55 },
    'f0'
  );
  assert.equal(ok.status, 'OK');

  const warnGeo = compareStatsForLeak(
    { geometries: 120, textures: 50 },
    { geometries: 126, textures: 50 },
    'f60'
  );
  assert.equal(warnGeo.status, 'WARNING');
  assert.equal(warnGeo.deltaGeometries, 6);

  const lg = createLeakGuard();
  const warnTex = lg.check(
    { geometries: 120, textures: 50 },
    { geometries: 120, textures: 57 },
    'f120'
  );
  assert.equal(warnTex.status, 'WARNING');
  assert.equal(lg.lastResult()?.status, 'WARNING');
});

test('perf helpers define 10 configs, 30 frames (100..129), discard first 3, and format table', () => {
  assert.equal(PERF_LAB_CONFIGS.length, 10);
  assert.equal(PERF_FRAMES.length, 30);
  assert.equal(PERF_FRAMES[0], 100);
  assert.equal(PERF_FRAMES[29], 129);

  const samples = [
    { totalMs: 999, timings: { update: 100, chars: 100, render: 100, gpu: 500 } },
    { totalMs: 999, timings: { update: 100, chars: 100, render: 100, gpu: 500 } },
    { totalMs: 999, timings: { update: 100, chars: 100, render: 100, gpu: 500 } },
    { totalMs: 10, timings: { update: 2, chars: 3, render: 5, gpu: 8 } },
    { totalMs: 20, timings: { update: 4, chars: 5, render: 11, gpu: 12 } },
  ];
  const row = aggregatePerfSamples('half-res', 'half-res (540, 2048, AA)', samples, 3);
  assert.equal(row.avgMs, 15);
  assert.equal(row.updateMs, 3);
  assert.equal(row.charsMs, 4);
  assert.equal(row.renderMs, 8);
  assert.equal(row.gpuMs, 10);

  const table = formatPerfTable([row]);
  assert.match(table, /half-res/);
  assert.match(table, /15\.0/);
});

test('mp4Helpers ensureEvenSize, bitrateForResolution, estimateFileSizeMb, etaTracker, and codec table', () => {
  assert.deepEqual(ensureEvenSize(540, 960), { width: 540, height: 960 });
  assert.deepEqual(ensureEvenSize(541, 959), { width: 542, height: 960 });
  assert.deepEqual(ensureEvenSize(1, 1), { width: 2, height: 2 });

  assert.equal(bitrateForResolution(960), 3_500_000);
  assert.equal(bitrateForResolution(1280), 6_000_000);
  assert.equal(bitrateForResolution(1920), 10_000_000);
  assert.equal(bitrateForResolution(1920, 4_200_000), 4_200_000);

  assert.equal(EXPORT_RESOLUTIONS['540p'].width, 540);
  assert.equal(EXPORT_RESOLUTIONS['720p'].width, 720);
  assert.equal(EXPORT_RESOLUTIONS['1080p'].width, 1080);

  assert.equal(H264_CODEC_CANDIDATES[0], 'avc1.42E01F');
  assert.ok(H264_CODEC_CANDIDATES.includes('avc1.4D4028'));
  assert.ok(H264_CODEC_CANDIDATES.includes('avc1.640028'));

  const mb = estimateFileSizeMb(300, 30, 3_500_000);
  assert.equal(Math.round(mb * 100) / 100, 4.17);

  const eta = createEtaTracker(3);
  assert.equal(eta.push(100, 10).etaSec, 1);
  assert.equal(eta.push(200, 10).avgFrameMs, 150);
  assert.equal(eta.push(300, 5).avgFrameMs, 200);
  const r4 = eta.push(400, 5);
  assert.equal(r4.avgFrameMs, 300); // window 3 -> (200+300+400)/3 = 300
  assert.equal(r4.etaSec, 1.5);
});

test('Set registry includes pirate-deck, town-street, canyon-railway with >=6 anchors, 3 stills, valid hours & defaultCam', () => {
  assert.equal(SET_LIST.length, 3);
  assert.equal(getSet('pirate-deck'), pirateDeckSet);
  assert.equal(getSet('town-street'), townStreetSet);
  assert.equal(getSet('canyon-railway'), canyonRailwaySet);
  assert.throws(() => getSet('nonexistent-set'));

  assert.deepEqual(townStreetSet.hours, ['afternoon', 'night']);
  assert.deepEqual(canyonRailwaySet.hours, ['afternoon', 'dawn']);
  assert.deepEqual(pirateDeckSet.hours, ['afternoon', 'night', 'dawn']);

  for (const s of Object.values(SETS)) {
    const anchors = Object.values(s.anchors);
    assert.ok(anchors.length >= 6, `${s.id} should have >=6 anchors, got ${anchors.length}`);
    assert.equal(s.stillCams.length, 3, `${s.id} should have 3 stillCams`);
    for (const sc of s.stillCams) {
      for (const v of [...sc.cam.pos, ...sc.cam.target, sc.cam.fov, sc.cam.roll ?? 0]) {
        assert.equal(Number.isFinite(v), true, `${s.id} stillCam ${sc.id} non-finite`);
      }
    }
    for (const f of [0, 60, 120, 180, 240, 299]) {
      const c = s.defaultCam(f);
      for (const v of [...c.pos, ...c.target, c.fov, c.roll ?? 0]) {
        assert.equal(Number.isFinite(v), true, `${s.id} defaultCam(${f}) non-finite`);
      }
    }
  }
});

test('Cast library provides Captain, Deckhand + 5 invented characters using kit primitives', () => {
  assert.equal(CAST_LIST.length, 7);
  for (const id of ['captain', 'deckhand', 'merchant', 'mechanic', 'detective', 'child', 'elder']) {
    const m = getCastMember(id);
    assert.equal(m.id, id);
    assert.ok(m.style.skin);
    assert.ok(m.face.eyes);
    assert.ok(m.face.mouth);
  }
  assert.equal(Object.keys(CAST).length, 7);
  assert.throws(() => getCastMember('nonexistent-cast'));
});

test('actorPose walk lands within 2 cm of target, keeps planted feet on ground, and actionEnd tracks beat end', () => {
  const from = [-3.8, 0.08, 0.0];
  const to = [-0.6, 0.08, 0.0];
  const track = {
    id: 'walker',
    castId: 'mechanic',
    baseFace: { eyes: 'O', mouth: 'smile' },
    defaultAt: from,
    dScale: 0.5,
    actions: [
      { type: 'walk', f0: 10, f1: 80, from, to, steps: 6 },
      { type: 'wave', f0: 85, f1: 120, side: 'R' },
    ],
  };

  assert.equal(actionEnd(track), 120);
  assert.equal(actorGroundD(track, 0), 0.16);

  const endPose = actorPose(track, 80, [0, 1.5, 3]);
  const midX_m = ((endPose.footR.p[0] + endPose.footL.p[0]) / 2) * 0.5;
  const midZ_m = ((endPose.footR.p[2] + endPose.footL.p[2]) / 2) * 0.5;
  const errM = Math.hypot(midX_m - to[0], midZ_m - to[2]);
  assert.ok(errM < 0.02, `Expected walk arrival error < 0.02 m, got ${errM.toFixed(4)} m`);

  // Check planted feet y stays at groundD + 0.034 during walk
  for (let f = 10; f <= 80; f++) {
    const p = actorPose(track, f, [0, 1.5, 3]);
    const minFootY = Math.min(p.footR.p[1], p.footL.p[1]);
    assert.ok(
      Math.abs(minFootY - (0.16 + 0.034)) < 0.005,
      `Expected planted foot at f=${f}, minFootY=${minFootY}`
    );
  }
});

test('All 3 Demo stories have finite pure-F actor poses, no >12f freezes, and pass checkTrack(300, 1920)', () => {
  assert.equal(DEMO_LIST.length, 3);
  for (const id of ['pirate-demo', 'town-demo', 'canyon-demo']) {
    const demo = getDemo(id);
    assert.equal(demo.frames, 300);
    assert.ok(demo.words.length >= 6);
    assert.ok(getSet(demo.setId));

    const camCheck = checkTrack(demo.track, 300, 1920);
    console.log(`\n[${demo.id} CAMERA]\n` + camCheck.lines.join('\n'));
    assert.equal(camCheck.pass, true, `Camera check failed for ${demo.id}:\n${camCheck.lines.join('\n')}`);

    for (const actor of demo.actors) {
      assert.ok(getCastMember(actor.castId));
      const seq = [];
      let frozenRun = 0;

      for (let f = 0; f < 300; f++) {
        const pose = actorPose(actor, f, demo.camMid);
        const nums = [
          ...pose.hips,
          pose.turn,
          ...pose.handR,
          ...pose.handL,
          ...pose.footR.p,
          ...pose.footL.p,
          pose.head?.dy ?? 0,
          pose.head?.tilt ?? 0,
          pose.head?.swing ?? 0,
        ];
        for (const n of nums) {
          assert.equal(Number.isFinite(n), true, `${demo.id}/${actor.id} non-finite at f=${f}`);
        }
        seq.push(pose);

        if (f > 0) {
          const prev = seq[f - 1];
          const maxDiff = Math.max(
            Math.abs(pose.hips[0] - prev.hips[0]),
            Math.abs(pose.hips[1] - prev.hips[1]),
            Math.abs(pose.hips[2] - prev.hips[2]),
            Math.abs((pose.head?.dy ?? 0) - (prev.head?.dy ?? 0)),
            Math.abs((pose.head?.swing ?? 0) - (prev.head?.swing ?? 0)),
            Math.abs(pose.handR[1] - prev.handR[1])
          );
          if (maxDiff < 1e-6) {
            frozenRun++;
            assert.ok(frozenRun <= 12, `${demo.id}/${actor.id} froze >12 frames at f=${f}`);
          } else {
            frozenRun = 0;
          }
        }
      }

      // Pure-F order independence check
      for (const f of [299, 12, 185, 0, 240, 63]) {
        assert.deepEqual(actorPose(actor, f, demo.camMid), seq[f]);
      }
    }
  }
});

