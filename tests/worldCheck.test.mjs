import { describe, expect, test } from 'bun:test';
import {
  WORLD_LIMITS,
  checkWorld,
  sampleCorner,
  sampleForest,
  sampleRoom,
} from '../lib/shortkit/library/worlds';

describe('worldCheck', () => {
  test('all 3 sample worlds validate cleanly with zero errors and stay within phone budgets', () => {
    for (const sample of [sampleRoom, sampleForest, sampleCorner]) {
      const res = checkWorld(sample);
      expect(res.ok).toBe(true);
      expect(res.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(res.stats.pieces).toBeLessThanOrEqual(WORLD_LIMITS.maxPieces);
      expect(res.stats.triangles).toBeLessThanOrEqual(WORLD_LIMITS.maxTriangles);
      expect(res.stats.draws).toBeLessThanOrEqual(WORLD_LIMITS.maxDraws);
      expect(res.stats.lights).toBeLessThanOrEqual(WORLD_LIMITS.maxRealLights);
    }
  });

  test('auto-repairs missing material, bad polygon, out-of-range Y, overlapping wall openings, and blocked anchors', () => {
    const broken = structuredClone(sampleRoom);

    // 1. Missing material -> MAT_FALLBACK
    broken.nodes.push({
      t: 'prim',
      shape: 'rbox',
      size: [0.5, 0.5, 0.5],
      pos: [2.2, 0.25, 2.2],
      mat: 'ghostMat',
    });

    // 2. Self-intersecting extrude -> BAD_POLYGON
    broken.nodes.push({
      t: 'extrude',
      outline: [
        [0, 0],
        [2, 2],
        [2, 0],
        [0, 2],
      ],
      height: 1,
      mat: 'wallCream',
    });

    // 3. Out-of-range Y -> BAD_Y
    broken.nodes.push({
      t: 'prim',
      shape: 'box',
      size: [1, 1, 1],
      pos: [0, -5, 0],
      mat: 'wallCream',
    });

    // 4. Overlapping openings -> OPENING_FIX
    broken.nodes.push({
      t: 'wall',
      from: [-1, 2.4],
      to: [2, 2.4],
      height: 1.5,
      thickness: 0.2,
      mat: 'wallCream',
      openings: [
        { kind: 'door', at: 0.5, width: 1.2, height: 1.2 },
        { kind: 'door', at: 0.55, width: 1.2, height: 1.2 },
      ],
    });

    // 5. Blocked & out-of-bounds anchor -> ANCHOR_CLAMP + ANCHOR_UNBLOCKED
    broken.anchors[0].pos = [99, 0, 99];
    broken.nodes.push({
      t: 'prim',
      shape: 'box',
      size: [1.5, 2.2, 1.5],
      pos: [3.2, 1.1, 2.7],
      mat: 'wallCream',
    });
    broken.anchors[1].pos = [broken.anchors[1].pos[0], 0, broken.anchors[1].pos[2]];
    broken.nodes.push({
      t: 'prim',
      shape: 'box',
      size: [1.0, 2.0, 1.0],
      pos: [broken.anchors[1].pos[0], 1.0, broken.anchors[1].pos[2]],
      mat: 'wallCream',
    });

    const res = checkWorld(broken);
    expect(res.ok).toBe(true);
    const fixCodes = new Set(res.fixed.map((f) => f.code));
    expect(fixCodes.has('MAT_FALLBACK')).toBe(true);
    expect(fixCodes.has('BAD_POLYGON')).toBe(true);
    expect(fixCodes.has('BAD_Y')).toBe(true);
    expect(fixCodes.has('OPENING_FIX')).toBe(true);
    expect(fixCodes.has('ANCHOR_CLAMP')).toBe(true);
    expect(fixCodes.has('ANCHOR_UNBLOCKED')).toBe(true);
  });

  test('auto-thins oversized procedural scatter/array to stay within phone budgets', () => {
    const heavy = structuredClone(sampleForest);
    heavy.nodes.push({
      t: 'scatter',
      region: { shape: 'rect', center: [0, 0], size: [26, 26] },
      count: 650,
      seed: 9,
      child: {
        t: 'group',
        children: [
          { t: 'prim', shape: 'cyl', size: [0.1, 1.5, 0.08], pos: [0, 0.75, 0], mat: 'bark' },
          { t: 'prim', shape: 'ball', size: [0.6, 0.6, 0.6], pos: [0, 1.7, 0], mat: 'foliageA' },
        ],
      },
    });

    const res = checkWorld(heavy);
    expect(res.ok).toBe(true);
    expect(res.fixed.some((f) => f.code === 'OVER_BUDGET')).toBe(true);
    expect(res.stats.pieces).toBeLessThanOrEqual(WORLD_LIMITS.maxPieces);
    expect(res.stats.triangles).toBeLessThanOrEqual(WORLD_LIMITS.maxTriangles);
  });

  test('emits warning for unused materials and close anchors, and errors cleanly when an anchor is completely trapped', () => {
    const warned = structuredClone(sampleRoom);
    warned.materials.extraUnused = { color: '#abcdef' };
    warned.anchors[1].pos = [warned.anchors[0].pos[0] + 0.2, 0, warned.anchors[0].pos[2]];
    const warnRes = checkWorld(warned);
    expect(warnRes.ok).toBe(true);
    expect(warnRes.issues.some((i) => i.code === 'UNUSED_MATERIAL' && i.severity === 'warning')).toBe(true);
    expect(warnRes.issues.some((i) => i.code === 'ANCHORS_TOO_CLOSE' && i.severity === 'warning')).toBe(true);

    const trapped = structuredClone(sampleRoom);
    trapped.bounds = { x: [-2, 2], z: [-2, 2] };
    trapped.nodes = [
      { t: 'prim', shape: 'box', size: [6, 3, 6], pos: [0, 1.5, 0], mat: 'wallCream' },
    ];
    trapped.anchors = [
      { id: 'a1', label: 'A1', pos: [0, 0, 0] },
      { id: 'a2', label: 'A2', pos: [1, 0, 1] },
    ];
    const trappedRes = checkWorld(trapped);
    expect(trappedRes.ok).toBe(false);
    expect(trappedRes.issues.some((i) => i.code === 'ANCHOR_BLOCKED' && i.severity === 'error')).toBe(true);
  });

  test('trims excess water/backdrop nodes to maxWater/maxBackdrop with OVER_BUDGET', () => {
    const w = structuredClone(sampleRoom);
    w.nodes.push(
      { t: 'water', rect: { center: [0, 0], size: [2, 2] }, level: 0.1, color: '#2563eb', waveAmp: 0.2, opacity: 0.8 },
      { t: 'water', rect: { center: [1, 1], size: [2, 2] }, level: 0.1, color: '#2563eb' },
      { t: 'water', rect: { center: [-1, -1], size: [2, 2] }, level: 0.1, color: '#2563eb' },
      { t: 'backdrop', kind: 'hills', radius: 45, height: 12, color: '#64748b', seed: 1 },
      { t: 'backdrop', kind: 'city', radius: 40, height: 10, color: '#475569', seed: 2 },
      { t: 'backdrop', kind: 'trees', radius: 50, height: 8, color: '#3f6212', seed: 3 }
    );
    const res = checkWorld(w);
    expect(res.ok).toBe(true);
    expect(res.fixed.some((f) => f.code === 'OVER_BUDGET')).toBe(true);
    const waters = res.world.nodes.filter((n) => n.t === 'water');
    const backdrops = res.world.nodes.filter((n) => n.t === 'backdrop');
    expect(waters.length).toBeLessThanOrEqual(WORLD_LIMITS.maxWater);
    expect(backdrops.length).toBeLessThanOrEqual(WORLD_LIMITS.maxBackdrop);
    expect(waters[0].waveAmp).toBeLessThanOrEqual(0.25);
    expect(waters[0].opacity).toBeLessThanOrEqual(1.0);
    expect(backdrops[0].radius).toBeLessThanOrEqual(120);
    expect(backdrops[0].height).toBeLessThanOrEqual(50);
  });
});
