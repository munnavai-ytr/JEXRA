import test from 'node:test';
import assert from 'node:assert/strict';

import { activeWord } from '../lib/shortkit/engine/subtitles.ts';
import { evalTrack, trackCuts, trackSweeps } from '../lib/shortkit/engine/camera/moves.ts';
import { pirateDemoTrack } from '../lib/shortkit/engine/camera/demo.ts';
import { checkTrack } from '../lib/shortkit/engine/camera/check.ts';
import * as THREE from 'three';
import {
  LIGHT_KEY_STEP,
  applyCharacterLight,
  quantizeLight,
} from '../lib/shortkit/engine/lightFix.ts';
import { compareStatsForLeak, createLeakGuard } from '../lib/shortkit/engine/leakGuard.ts';
import {
  PERF_LAB_CONFIGS,
  PERF_LAB_CONFIGS_PHONE,
  PERF_FRAMES,
  aggregatePerfSamples,
  formatPerfTable,
} from '../lib/shortkit/engine/perf.ts';
import {
  RESOURCE_BUDGET,
  checkResourceBudget,
} from '../lib/shortkit/engine/budget.ts';
import {
  MAX_DIAG_EVENTS,
  diagClear,
  diagLog,
  diagSnapshot,
  formatDiag,
} from '../lib/shortkit/engine/diag.ts';
import {
  EXPORT_DURATIONS,
  EXPORT_RESOLUTIONS,
  H264_CODEC_CANDIDATES,
  bitrateForResolution,
  createEtaTracker,
  ensureEvenSize,
  estimateFileSizeMb,
  resolveExportFrames,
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
import {
  DEMO_LIST,
  getDemo,
  listDemos,
  registerDemo,
  unregisterDemo,
} from '../lib/shortkit/engine/demos/index.ts';
import {
  classifyThrottle,
  nextSegment,
  planSegments,
  restAfterBurst,
} from '../lib/shortkit/engine/safety.ts';
import {
  compareFrames,
  buildDiffMask,
  determinismFrames,
  primeThenCompare,
  worstDeterminismVerdict,
} from '../lib/shortkit/engine/determinism.ts';
import {
  EXPORT_TTL_MS,
  bytesEqual,
  isExpiredExportJob,
  makeSegmentKey,
  serializeChunkBytes,
  sortSegmentsForMux,
} from '../lib/shortkit/engine/export/idb.ts';
import { CRASH_STALE_MS, parseInterruptedJob } from '../lib/shortkit/engine/jobStorage.ts';
import { createThrottledPublisher } from '../lib/shortkit/engine/player.ts';
import {
  clearWebGLContextsForTest,
  getActiveWebGLContexts,
  registerWebGLContext,
  unregisterWebGLContext,
} from '../lib/shortkit/engine/contextRegistry.ts';
import { withTimeout } from '../lib/shortkit/engine/async.ts';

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

test('safety classifyThrottle and restAfterBurst escalate accurately across heat states', () => {
  assert.equal(classifyThrottle({ frameMs: 50, baselineMs: 50, pressure: 'nominal' }), 'cool');
  assert.equal(classifyThrottle({ frameMs: 70, baselineMs: 50 }), 'warm'); // 1.4x baseline
  assert.equal(classifyThrottle({ frameMs: 85, baselineMs: 50 }), 'hot'); // 1.7x baseline
  assert.equal(classifyThrottle({ frameMs: 120, baselineMs: 50 }), 'critical'); // 2.4x baseline

  // Absolute ms & Chromium PressureObserver & battery thresholds
  assert.equal(classifyThrottle({ frameMs: 250 }), 'warm');
  assert.equal(classifyThrottle({ frameMs: 500 }), 'hot');
  assert.equal(classifyThrottle({ frameMs: 800 }), 'critical');
  assert.equal(classifyThrottle({ frameMs: 20, pressure: 'fair' }), 'warm');
  assert.equal(classifyThrottle({ frameMs: 20, pressure: 'serious' }), 'hot');
  assert.equal(classifyThrottle({ frameMs: 20, pressure: 'critical' }), 'critical');
  assert.equal(classifyThrottle({ frameMs: 20, batteryLevel: 0.22, batteryCharging: false }), 'warm');
  assert.equal(classifyThrottle({ frameMs: 20, batteryLevel: 0.15, batteryCharging: false }), 'hot');
  assert.equal(classifyThrottle({ frameMs: 20, batteryLevel: 0.08, batteryCharging: false }), 'critical');
  assert.equal(classifyThrottle({ frameMs: 20, batteryLevel: 0.08, batteryCharging: true }), 'cool');

  const rCool = restAfterBurst('cool');
  const rWarm = restAfterBurst('warm');
  const rHot = restAfterBurst('hot');
  const rCrit = restAfterBurst('critical');
  assert.ok(rCool > 0 && rCool < rWarm && rWarm < rHot && rHot < rCrit);
});

test('planSegments and nextSegment partition 300f & 60f and track completed segments', () => {
  const segs300 = planSegments(300, 60);
  assert.equal(segs300.length, 5);
  assert.deepEqual(
    segs300.map((s) => [s.index, s.f0, s.f1, s.count, s.keyFrame]),
    [
      [0, 0, 59, 60, true],
      [1, 60, 119, 60, true],
      [2, 120, 179, 60, true],
      [3, 180, 239, 60, true],
      [4, 240, 299, 60, true],
    ]
  );

  const segs60 = planSegments(60, 60);
  assert.equal(segs60.length, 1);
  assert.equal(segs60[0].f0, 0);
  assert.equal(segs60[0].f1, 59);

  assert.equal(nextSegment(segs300, [])?.index, 0);
  assert.equal(nextSegment(segs300, [0, 1])?.index, 2);
  assert.equal(nextSegment(segs300, [0, 1, 2, 3])?.index, 4);
  assert.equal(nextSegment(segs300, [0, 1, 2, 3, 4]), null);
});

test('determinism compareFrames and buildDiffMask compute exact maxDiff, badPercent, bbox, and verdicts', () => {
  const W = 10;
  const H = 10;
  const makeFrame = (fill = 100) => {
    const arr = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      arr[i * 4] = fill;
      arr[i * 4 + 1] = fill;
      arr[i * 4 + 2] = fill;
      arr[i * 4 + 3] = 255;
    }
    return arr;
  };

  const a = makeFrame(100);
  const bExact = makeFrame(100);
  const exactStats = compareFrames(a, bExact, W, H, 2);
  assert.equal(exactStats.verdict, 'DETERMINISTIC');
  assert.equal(exactStats.maxDiff, 0);
  assert.equal(exactStats.badPixels, 0);
  assert.equal(exactStats.badPercent, 0);
  assert.equal(exactStats.bbox, null);

  // Localized 2x2 block change at (3,2)..(4,3) => 4/100 = 4% badPixels => NOT DETERMINISTIC
  const bChanged = makeFrame(100);
  for (let y = 2; y <= 3; y++) {
    for (let x = 3; x <= 4; x++) {
      const off = (y * W + x) * 4;
      bChanged[off] = 140; // +40
    }
  }
  const diffStats = compareFrames(a, bChanged, W, H, 2);
  assert.equal(diffStats.verdict, 'NOT DETERMINISTIC');
  assert.equal(diffStats.maxDiff, 40);
  assert.equal(diffStats.badPixels, 4);
  assert.equal(diffStats.badPercent, 4);
  assert.deepEqual(diffStats.bbox, { x0: 3, y0: 2, x1: 4, y1: 3 });

  const mask = buildDiffMask(a, bChanged, W, H, 2);
  const changedOff = (2 * W + 3) * 4;
  assert.deepEqual(
    [mask[changedOff], mask[changedOff + 1], mask[changedOff + 2], mask[changedOff + 3]],
    [255, 0, 220, 255]
  );

  // 1 pixel out of 400 (0.25%) with small delta 8 => VISUALLY DETERMINISTIC
  const W2 = 20;
  const H2 = 20;
  const va = new Uint8ClampedArray(W2 * H2 * 4).fill(255);
  const vb = new Uint8ClampedArray(W2 * H2 * 4).fill(255);
  vb[0] = 247; // delta 8 <= 12, 1/400 = 0.25% <= 0.5%
  const visStats = compareFrames(va, vb, W2, H2, 2);
  assert.equal(visStats.verdict, 'VISUALLY DETERMINISTIC');
  assert.equal(
    worstDeterminismVerdict(['DETERMINISTIC', 'VISUALLY DETERMINISTIC']),
    'VISUALLY DETERMINISTIC'
  );
  assert.equal(
    worstDeterminismVerdict(['VISUALLY DETERMINISTIC', 'NOT DETERMINISTIC']),
    'NOT DETERMINISTIC'
  );
});

test('export idb pure helpers handle byte serialization, decoder description equality, 24h TTL, and ordered muxing', () => {
  const src = new Uint8Array([1, 2, 3, 4, 5]).subarray(1, 4); // [2, 3, 4]
  const buf = serializeChunkBytes(src);
  assert.ok(buf instanceof ArrayBuffer);
  assert.deepEqual(Array.from(new Uint8Array(buf)), [2, 3, 4]);

  assert.equal(bytesEqual(buf, new Uint8Array([2, 3, 4])), true);
  assert.equal(bytesEqual(buf, new Uint8Array([2, 9, 4])), false);
  assert.equal(bytesEqual(null, undefined), true);
  assert.equal(bytesEqual(buf, null), false);

  const now = 1_700_000_000_000;
  assert.equal(isExpiredExportJob(now - EXPORT_TTL_MS + 1000, now), false);
  assert.equal(isExpiredExportJob(now - EXPORT_TTL_MS - 1, now), true);

  assert.equal(makeSegmentKey('job1', 3), 'job1:3');
  const sorted = sortSegmentsForMux([
    { segmentIndex: 3 },
    { segmentIndex: 0 },
    { segmentIndex: 2 },
    { segmentIndex: 1 },
  ]);
  assert.deepEqual(
    sorted.map((s) => s.segmentIndex),
    [0, 1, 2, 3]
  );
});

test('parseInterruptedJob detects >5s stale jobs and ignores fresh or malformed records', () => {
  const now = 1_700_000_000_000;
  const baseJob = {
    id: 'export-123',
    kind: 'export',
    setId: 'pirate-deck',
    demoId: null,
    hour: 'afternoon',
    ts: now - CRASH_STALE_MS - 100,
  };

  const stale = parseInterruptedJob(JSON.stringify(baseJob), now);
  assert.equal(stale?.id, 'export-123');

  const fresh = parseInterruptedJob(
    JSON.stringify({ ...baseJob, ts: now - CRASH_STALE_MS + 500 }),
    now
  );
  assert.equal(fresh, null);
  assert.equal(parseInterruptedJob('{bad json', now), null);
  assert.equal(parseInterruptedJob(null, now), null);
});

test('createThrottledPublisher caps playback emits to <=4 Hz while allowing forced transitions', () => {
  let nowMs = 0;
  const emitted = [];
  const pub = createThrottledPublisher(
    (v) => {
      emitted.push(v);
    },
    250,
    () => nowMs
  );

  // Simulate 120 ticks across 1000ms (~8.3ms apart)
  for (let i = 0; i < 120; i++) {
    nowMs = i * 8.3;
    pub.publish(i);
  }
  assert.ok(emitted.length <= 5, `Expected <= 5 throttled emits in 1000ms, got ${emitted.length}`);

  // Forced transition (e.g. pause / seek / finish) emits immediately regardless of interval
  const forcedOk = pub.publish(999, true);
  assert.equal(forcedOk, true);
  assert.equal(emitted[emitted.length - 1], 999);
});

test('contextRegistry enforces clean active WebGL context accounting', () => {
  clearWebGLContextsForTest();
  assert.equal(getActiveWebGLContexts().length, 0);

  const id1 = registerWebGLContext('preview:540x960');
  assert.equal(getActiveWebGLContexts().length, 1);
  unregisterWebGLContext(id1);
  assert.equal(getActiveWebGLContexts().length, 0);
});

test('withTimeout resolves before deadline and clears its timer', async () => {
  let cleared = 0;
  const origClear = globalThis.clearTimeout;
  globalThis.clearTimeout = (id) => {
    cleared += 1;
    return origClear(id);
  };
  try {
    const val = await withTimeout(
      new Promise((resolve) => setTimeout(() => resolve('sky-ready'), 5)),
      200,
      'scene.load'
    );
    assert.equal(val, 'sky-ready');
    assert.ok(cleared >= 1, 'Expected clearTimeout to be called on early resolve');
  } finally {
    globalThis.clearTimeout = origClear;
  }
});

test('withTimeout rejects with label when deadline expires first', async () => {
  let releasePending;
  const pending = new Promise((resolve) => {
    releasePending = resolve;
  });

  await assert.rejects(
    withTimeout(pending, 15, 'scene.load'),
    (err) => err instanceof Error && err.message.includes('scene.load')
  );

  // Settle underlying promise afterward to ensure no dangling rejection
  releasePending?.('late');
  await pending;
});

test('withTimeout propagates underlying rejection before deadline and clears timer', async () => {
  let cleared = 0;
  const origClear = globalThis.clearTimeout;
  globalThis.clearTimeout = (id) => {
    cleared += 1;
    return origClear(id);
  };
  try {
    await assert.rejects(
      withTimeout(Promise.reject(new Error('network boom')), 200, 'fonts'),
      (err) => err instanceof Error && err.message === 'network boom'
    );
    assert.ok(cleared >= 1, 'Expected clearTimeout to be called on early reject');
  } finally {
    globalThis.clearTimeout = origClear;
  }
});

test('primeThenCompare isolates cold warm-up diff from steady-state determinism verdict', () => {
  const w = 10;
  const h = 10;
  const steady = new Uint8ClampedArray(w * h * 4).fill(100);
  const cold = new Uint8ClampedArray(steady);
  cold[0] = 200; // cosmetic warm-up diff on first draw only

  const passRes = primeThenCompare({
    cold,
    snapA: steady,
    snapC: steady,
    snapB: steady,
    width: w,
    height: h,
  });
  assert.equal(passRes.coldStats.badPixels, 1);
  assert.equal(passRes.coldStats.maxDiff, 100);
  assert.equal(passRes.stats.verdict, 'DETERMINISTIC');
  assert.equal(passRes.controlStats.verdict, 'DETERMINISTIC');

  const brokenB = new Uint8ClampedArray(steady);
  brokenB.fill(220);
  const failRes = primeThenCompare({
    cold,
    snapA: steady,
    snapC: steady,
    snapB: brokenB,
    width: w,
    height: h,
  });
  assert.equal(failRes.stats.verdict, 'NOT DETERMINISTIC');
});

test('determinismFrames preserves 300f defaults and scales proportionally for longer/shorter stories', () => {
  assert.deepEqual(determinismFrames(300), [0, 60, 120, 180, 240, 299]);
  assert.deepEqual(determinismFrames(600), [0, 120, 240, 359, 479, 599]);
  assert.deepEqual(determinismFrames(900), [0, 180, 360, 539, 719, 899]);
});

test('runtime demo registry registers, lists, fetches, and unregisters generated stories', () => {
  const baseCount = DEMO_LIST.length;
  assert.equal(listDemos().length, baseCount);

  const customStory = {
    ...getDemo('pirate-demo'),
    id: 'spec-test-story',
    title: 'Spec Test Story',
    frames: 600,
    generated: true,
  };

  registerDemo(customStory);
  try {
    assert.equal(listDemos().length, baseCount + 1);
    assert.equal(getDemo('spec-test-story').title, 'Spec Test Story');
    assert.equal(getDemo('spec-test-story').frames, 600);
  } finally {
    unregisterDemo('spec-test-story');
  }

  assert.equal(listDemos().length, baseCount);
  assert.throws(() => getDemo('spec-test-story'));
});

test('resolveExportFrames handles 2s, 10s, and full duration presets across story lengths', () => {
  assert.equal(EXPORT_DURATIONS.full.id, 'full');
  assert.equal(resolveExportFrames('2s', 600), 60);
  assert.equal(resolveExportFrames('10s', 600), 300);
  assert.equal(resolveExportFrames('full', 600), 600);
  assert.equal(resolveExportFrames('full', 900), 900);
  assert.equal(resolveExportFrames('10s', 180), 180);
});

test('quantizeLight normalizes -0, bounds error <= step/2, and keeps distinct keys bounded on rocking waves', () => {
  const zeroVec = quantizeLight(new THREE.Vector3(-0.001, 1, -0.04));
  assert.equal(Object.is(zeroVec[0], -0), false);
  assert.equal(Object.is(zeroVec[2], -0), false);
  assert.deepEqual(zeroVec, [0, 1, 0]);

  const keys = new Set();
  for (let f = 0; f < 900; f++) {
    // Realistic deck roll/pitch oscillation (~±3.4° roll, ±2.3° pitch around ship key light)
    const roll = 0.06 * Math.sin(f * 0.05);
    const pitch = 0.04 * Math.cos(f * 0.037);
    const raw = new THREE.Vector3(0.45, 0.78, 0.43)
      .applyAxisAngle(new THREE.Vector3(0, 0, 1), roll)
      .applyAxisAngle(new THREE.Vector3(1, 0, 0), pitch)
      .normalize();

    const q = quantizeLight(raw, LIGHT_KEY_STEP);
    assert.ok(Math.abs(q[0] - raw.x) <= LIGHT_KEY_STEP / 2 + 1e-9);
    assert.ok(Math.abs(q[1] - raw.y) <= LIGHT_KEY_STEP / 2 + 1e-9);
    assert.ok(Math.abs(q[2] - raw.z) <= LIGHT_KEY_STEP / 2 + 1e-9);
    keys.add(q.join(','));
  }

  assert.ok(
    keys.size <= 12,
    `Expected <= 12 distinct quantized light keys across 900 rocking frames, got ${keys.size}`
  );
});

test('checkResourceBudget enforces texture and geometry limits and PERF_LAB_CONFIGS_PHONE skips baseline', () => {
  assert.equal(checkResourceBudget({ textures: RESOURCE_BUDGET.textures, geometries: RESOURCE_BUDGET.geometries }).ok, true);

  const overTex = checkResourceBudget({ textures: RESOURCE_BUDGET.textures + 1, geometries: 100 });
  assert.equal(overTex.ok, false);
  assert.match(overTex.reason ?? '', /Textures/);

  const overGeo = checkResourceBudget({ textures: 50, geometries: RESOURCE_BUDGET.geometries + 5 });
  assert.equal(overGeo.ok, false);
  assert.match(overGeo.reason ?? '', /Geometries/);

  assert.equal(PERF_LAB_CONFIGS_PHONE.length, PERF_LAB_CONFIGS.length - 1);
  assert.equal(PERF_LAB_CONFIGS_PHONE.some((c) => c.id === 'baseline'), false);
});

test('diag ring buffer caps at 60 events, preserves order, and scrubs secrets & query strings', () => {
  diagClear();
  for (let i = 0; i < MAX_DIAG_EVENTS + 15; i++) {
    diagLog(
      'info',
      `Event #${i} https://example.com/api?key=secret123 sk-or-v1-leaked9999`,
      { apiKey: 'sk-or-v1-shouldredact', step: i },
      1_700_000_000_000 + i * 1000
    );
  }

  const snap = diagSnapshot();
  assert.equal(snap.length, MAX_DIAG_EVENTS);
  assert.match(snap[0].message, /Event #15/);
  assert.match(snap[snap.length - 1].message, /Event #74/);

  for (const evt of snap) {
    assert.equal(evt.message.includes('secret123'), false);
    assert.equal(evt.message.includes('sk-or-v1-leaked9999'), false);
    assert.equal(evt.data?.apiKey, '[redacted]');
  }

  const text = formatDiag(snap, 'Textures 50 · Geometries 120');
  assert.match(text, /Textures 50/);
  assert.equal(text.includes('sk-or-v1-leaked9999'), false);
  diagClear();
  assert.equal(diagSnapshot().length, 0);
});
