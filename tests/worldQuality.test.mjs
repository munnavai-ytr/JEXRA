import { describe, expect, test } from 'bun:test';
import {
  checkWorld,
  ensureBuiltinGenerators,
  listGenerators,
  sampleCorner,
  sampleForest,
  sampleRoom,
  scoreWorld,
} from '../lib/shortkit/library/worlds/index.ts';

describe('worldQuality', () => {
  ensureBuiltinGenerators();

  test('flags a bare empty world with LOW_QUALITY and LOW_DETAIL', () => {
    const bare = {
      version: 1,
      id: 'bare_world',
      name: 'Bare',
      blurb: 'Single box on ground.',
      tags: ['test'],
      hours: ['afternoon', 'night'],
      bounds: { x: [-15, 15], z: [-15, 15] },
      materials: { m1: { color: '#ff00ff' } },
      nodes: [
        { t: 'prim', shape: 'plane', size: [30, 0.05, 30], pos: [0, 0, 0], mat: 'm1', solid: false },
        { t: 'prim', shape: 'box', size: [1, 1, 1], pos: [0, 0.5, 0], mat: 'm1' },
      ],
      anchors: [
        { id: 'a1', label: 'A1', pos: [-2, 0, 2] },
        { id: 'a2', label: 'A2', pos: [2, 0, 2] },
      ],
      source: 'user',
    };
    const report = scoreWorld(bare);
    expect(report.score).toBeLessThan(50);
    expect(report.grade).toBe('D');
    expect(report.issues.some((i) => i.code === 'LOW_QUALITY')).toBe(true);
    expect(report.issues.some((i) => i.code === 'LOW_DETAIL')).toBe(true);
    expect(report.issues.some((i) => i.code === 'BARE_AREA')).toBe(true);
  });

  test('detects out-of-range tagged door proportions', () => {
    const world = {
      version: 1,
      id: 'bad_door',
      name: 'Bad Door',
      blurb: 'Door way too tall.',
      tags: ['test'],
      hours: ['afternoon'],
      bounds: { x: [-6, 6], z: [-6, 6] },
      materials: { m1: { color: '#9c6b3f' }, m2: { color: '#e8d8ba' } },
      nodes: [
        { t: 'prim', shape: 'rbox', size: [0.9, 5.2, 0.1], pos: [0, 2.6, 0], mat: 'm1', tag: 'door' },
        { t: 'prim', shape: 'rbox', size: [4, 5.5, 0.4], pos: [0, 2.75, -0.3], mat: 'm2' },
      ],
      anchors: [
        { id: 'a1', label: 'A1', pos: [-1, 0, 2] },
        { id: 'a2', label: 'A2', pos: [1, 0, 2] },
      ],
      source: 'user',
    };
    const report = scoreWorld(world);
    expect(report.issues.some((i) => i.code === 'PROPORTION_door')).toBe(true);
  });

  test('every generator at defaults achieves detail >= 60 and proportion >= 85 on plain ground', () => {
    // updated in E6b
    for (const gen of listGenerators()) {
      const checked = checkWorld({
        version: 1,
        id: `q_${gen.id.toLowerCase()}`.slice(0, 22),
        name: gen.name,
        blurb: gen.blurb.slice(0, 96),
        tags: ['quality'],
        hours: ['afternoon', 'night'],
        bounds: { x: [-10, 10], z: [-10, 10] },
        palette: 'warmTown',
        lighting: { base: gen.category === 'interior' ? 'indoor' : 'day' },
        materials: { ground: { preset: 'ground.grass' } },
        nodes: [
          { t: 'prim', shape: 'plane', size: [22, 0.05, 22], pos: [0, -0.02, 0], mat: 'ground', solid: false },
          { t: 'ref', generator: gen.id, seed: 42 },
        ],
        anchors: [
          { id: 'a1', label: 'A1', pos: [-2, 0, 4] },
          { id: 'a2', label: 'A2', pos: [2, 0, 4] },
        ],
        source: 'user',
      });
      expect(checked.ok).toBe(true);
      const report = scoreWorld(checked.world);
      expect(report.parts.detail).toBeGreaterThanOrEqual(60); // updated in E6b
      expect(report.parts.proportion).toBeGreaterThanOrEqual(85);
      expect(report.score).toBeLessThanOrEqual(94); // updated in E6b (no longer saturates at 95+)
      expect(report.metrics).toBeTruthy();
      expect(typeof report.metrics.richness).toBe('number');
      expect(typeof report.metrics.smallDetailRatio).toBe('number');
    }
  });

  test('bare rectangular room scores below 45', () => {
    // updated in E6b
    const checked = checkWorld({
      version: 1,
      id: 'bare_rect_room',
      name: 'Bare Rect Room',
      blurb: 'Plain empty room box.',
      tags: ['test'],
      hours: ['afternoon'],
      bounds: { x: [-5, 5], z: [-5, 5] },
      lighting: { base: 'indoor' },
      materials: { m: { color: '#cccccc' } },
      nodes: [
        { t: 'prim', shape: 'plane', size: [10, 0.05, 10], pos: [0, 0, 0], mat: 'm', solid: false },
        { t: 'prim', shape: 'box', size: [10, 3, 0.2], pos: [0, 1.5, -5], mat: 'm' },
        { t: 'prim', shape: 'box', size: [0.2, 3, 10], pos: [-5, 1.5, 0], mat: 'm' },
        { t: 'prim', shape: 'box', size: [0.2, 3, 10], pos: [5, 1.5, 0], mat: 'm' },
      ],
      anchors: [
        { id: 'a1', label: 'A1', pos: [-2, 0, 2] },
        { id: 'a2', label: 'A2', pos: [2, 0, 2] },
      ],
      source: 'user',
    });
    expect(checked.ok).toBe(true);
    const report = scoreWorld(checked.world);
    expect(report.score).toBeLessThan(45);
  });

  test('scores all 3 built-in samples quickly (< 30 ms each)', () => {
    for (const s of [sampleRoom, sampleForest, sampleCorner]) {
      const t0 = performance.now();
      const report = scoreWorld(s);
      const dt = performance.now() - t0;
      expect(report.score).toBeGreaterThan(0);
      expect(dt).toBeLessThan(30);
    }
  });
});
