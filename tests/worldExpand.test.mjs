import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  WORLD_LIMITS,
  computeSweepFrames,
  expandWorld,
  isSimplePolygon,
  sampleCorner,
  sampleForest,
  sampleRoom,
  triangulatePolygon,
  wallPieces,
} from '../lib/shortkit/library/worlds';

describe('worldExpand', () => {
  test('expand.ts and rand.ts have zero three imports and zero Math.random calls', () => {
    const expandSrc = readFileSync(
      resolve(process.cwd(), 'lib/shortkit/library/worlds/expand.ts'),
      'utf8'
    );
    const randSrc = readFileSync(
      resolve(process.cwd(), 'lib/shortkit/library/worlds/rand.ts'),
      'utf8'
    );
    expect(expandSrc).not.toMatch(/from\s+['"]three/);
    expect(expandSrc).not.toMatch(/\bMath\.random\s*\(/);
    expect(expandSrc).not.toMatch(/\bDate\b|\bperformance\b/);
    expect(randSrc).not.toMatch(/from\s+['"]three/);
    expect(randSrc).not.toMatch(/\bMath\.random\s*\(/);
  });

  test('expandWorld is byte-identical deterministic across repeated runs', () => {
    for (const sample of [sampleRoom, sampleForest, sampleCorner]) {
      const a = expandWorld(sample);
      const b = expandWorld(sample);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      expect(a.pieces.length).toBeGreaterThan(0);
    }
  });

  test('wallPieces preserves exact wall area without CSG for doors and windows', () => {
    const wall = {
      t: 'wall',
      from: [-4, 0],
      to: [4, 0],
      height: 3.2,
      thickness: 0.25,
      mat: 'wall',
      trimMat: 'trim',
      openings: [
        { kind: 'door', at: 0.25, width: 1.1, height: 2.1 },
        { kind: 'window', at: 0.72, width: 1.4, height: 1.0, sill: 0.9 },
      ],
    };
    const res = wallPieces(wall);
    const boxArea = res.wallBoxes.reduce((sum, b) => sum + b.width * b.height, 0);
    expect(Math.abs((res.wallArea - res.openingsArea) - boxArea)).toBeLessThan(1e-6);
    expect(res.trimBoxes.length).toBeGreaterThanOrEqual(6);
  });

  test('triangulatePolygon handles convex, concave L-shape, and rejects self-intersecting', () => {
    const lShape = [
      [0, 0],
      [4, 0],
      [4, 2],
      [2, 2],
      [2, 4],
      [0, 4],
    ];
    const tri = triangulatePolygon(lShape);
    expect(tri.ok).toBe(true);
    expect(tri.triangles.length).toBe(lShape.length - 2);

    const bowtie = [
      [0, 0],
      [2, 2],
      [2, 0],
      [0, 2],
    ];
    expect(isSimplePolygon(bowtie)).toBe(false);
    expect(triangulatePolygon(bowtie).ok).toBe(false);
  });

  test('computeSweepFrames stays finite and keeps up aligned on curved path', () => {
    const frames = computeSweepFrames({
      t: 'sweep',
      path: [
        [-4, 0, 0],
        [-1, 0, 2],
        [2, 0, 2],
        [5, 0, -1],
      ],
      profile: 'rect',
      size: [1.6, 0.05],
      mat: 'road',
    });
    expect(frames.length).toBeGreaterThan(4);
    for (const f of frames) {
      expect(f.up[1]).toBeGreaterThan(0.8);
      for (const v of [...f.pos, ...f.tangent, ...f.right, ...f.up]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  test('keeps top-4 brightest real lights and warns on ref or >4 lights', () => {
    const world = structuredClone(sampleRoom);
    world.nodes.push(
      { t: 'light', kind: 'point', color: '#ffffff', intensity: 0.4, reach: 5, pos: [0, 2, 0] },
      { t: 'light', kind: 'point', color: '#ffffff', intensity: 2.5, reach: 5, pos: [1, 2, 0] },
      { t: 'light', kind: 'point', color: '#ffffff', intensity: 3.1, reach: 5, pos: [-1, 2, 0] },
      { t: 'light', kind: 'point', color: '#ffffff', intensity: 1.2, reach: 5, pos: [0, 2, 1] },
      { t: 'light', kind: 'point', color: '#ffffff', intensity: 0.2, reach: 5, pos: [0, 2, -1] },
      { t: 'ref', gen: 'future_fountain' }
    );
    const ex = expandWorld(world);
    const activeLights = ex.lights.filter((l) => l.active);
    expect(activeLights.length).toBe(WORLD_LIMITS.maxRealLights);
    expect(ex.warnings.some((w) => w.code === 'EXTRA_LIGHTS_IGNORED')).toBe(true);
    expect(ex.warnings.some((w) => w.code === 'GENERATOR_UNAVAILABLE')).toBe(true);
  });

  test('expands water and backdrop as non-solid pieces and enforces maxWater / maxBackdrop', () => {
    const forest = expandWorld(sampleForest);
    expect(forest.waters.length).toBeGreaterThanOrEqual(1);
    expect(forest.backdrops.length).toBeGreaterThanOrEqual(1);

    const overflow = structuredClone(sampleRoom);
    const baseSolids = expandWorld(overflow).solids.length;
    overflow.nodes.push(
      { t: 'water', rect: { center: [0, 0], size: [2, 2] }, level: 0.05, color: '#3b82f6' },
      { t: 'water', rect: { center: [1, 1], size: [2, 2] }, level: 0.05, color: '#3b82f6' },
      { t: 'water', rect: { center: [-1, -1], size: [2, 2] }, level: 0.05, color: '#3b82f6' },
      { t: 'backdrop', kind: 'hills', radius: 30, height: 10, color: '#6b7280', seed: 1 },
      { t: 'backdrop', kind: 'city', radius: 36, height: 12, color: '#475569', seed: 2 },
      { t: 'backdrop', kind: 'trees', radius: 42, height: 9, color: '#365314', seed: 3 }
    );
    const ex = expandWorld(overflow);
    expect(ex.waters.length).toBe(WORLD_LIMITS.maxWater);
    expect(ex.backdrops.length).toBe(WORLD_LIMITS.maxBackdrop);
    expect(ex.solids.length).toBe(baseSolids);
    expect(ex.warnings.some((w) => w.code === 'OVER_BUDGET')).toBe(true);
  });
});
