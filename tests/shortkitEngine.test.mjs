import test from 'node:test';
import assert from 'node:assert/strict';

import { activeWord } from '../lib/shortkit/engine/subtitles.ts';
import { evalTrack, trackCuts, trackSweeps } from '../lib/shortkit/engine/camera/moves.ts';
import { pirateDemoTrack } from '../lib/shortkit/engine/camera/demo.ts';
import { checkTrack } from '../lib/shortkit/engine/camera/check.ts';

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
