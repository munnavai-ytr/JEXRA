import { describe, expect, test } from 'bun:test';
import {
  buildWorldGroup,
  checkWorld,
  expandWorld,
  sampleCorner,
  sampleForest,
  sampleRoom,
  shadingClassKey,
} from '../lib/shortkit/library/worlds/index.ts';

describe('worldBatching', () => {
  test('batches 10 differently colored flat materials into a single draw call with linear vertex colors', () => {
    const materials = {};
    const nodes = [];
    const colors = [
      '#c94d40', '#4a7ba8', '#568c58', '#d9a441', '#8b5a36',
      '#6d7680', '#a84e32', '#3aa6a0', '#b8664e', '#7b94ad',
    ];
    for (let i = 0; i < colors.length; i++) {
      const id = `c${i}`;
      materials[id] = { color: colors[i], pattern: 'none', rough: 0.78 };
      nodes.push({
        t: 'prim',
        shape: 'rbox',
        size: [0.8, 0.8, 0.8],
        pos: [i - 4.5, 0.4, 0],
        mat: id,
        tint: i % 2 === 0 ? 0.08 : -0.06,
      });
    }
    const world = {
      version: 1,
      id: 'batch_test',
      name: 'Batch Test',
      blurb: 'Ten flat boxes sharing one shading class.',
      tags: ['test'],
      hours: ['afternoon'],
      bounds: { x: [-8, 8], z: [-4, 4] },
      materials,
      nodes,
      anchors: [
        { id: 'a1', label: 'A1', pos: [-2, 0, 2] },
        { id: 'a2', label: 'A2', pos: [2, 0, 2] },
      ],
      source: 'user',
    };

    const expanded = expandWorld(world);
    expect(expanded.stats.draws).toBe(1);
    expect(expanded.stats.shadingClasses).toBe(1);
    expect(expanded.stats.patterned).toBe(0);

    const built = buildWorldGroup(expanded, world, 'afternoon', { noTextures: true });
    try {
      const solidMeshes = built.group.children.filter((c) => c.isMesh && !c.userData?.isInk);
      expect(solidMeshes.length).toBe(1);
      const mesh = solidMeshes[0];
      expect(mesh.material.vertexColors).toBe(true);
      expect(mesh.geometry.attributes.color).toBeTruthy();
      expect(mesh.geometry.attributes.color.count).toBeGreaterThan(0);
    } finally {
      built.dispose();
    }
  });

  test('shadingClassKey separates patterned materials per matId and merges flat colors', () => {
    const k1 = shadingClassKey('red', { color: '#ff0000', pattern: 'none', rough: 0.8 }, true, true, true);
    const k2 = shadingClassKey('blue', { color: '#0000ff', pattern: 'none', rough: 0.78 }, true, true, true);
    expect(k1).toBe(k2);

    const p1 = shadingClassKey('brickA', { color: '#b55840', pattern: 'bricks', rough: 0.9 }, true, true, true);
    const p2 = shadingClassKey('brickB', { color: '#b55840', pattern: 'bricks', rough: 0.9 }, true, true, true);
    expect(p1).not.toBe(p2);
  });

  test('checkWorld auto-repairs >32 materials, >10 patterned, and >12 shading classes with MAT_MERGED', () => {
    const materials = {};
    const nodes = [];
    for (let i = 0; i < 40; i++) {
      const id = `m${i}`;
      const r = ((i * 37) % 255).toString(16).padStart(2, '0');
      const g = ((i * 73) % 255).toString(16).padStart(2, '0');
      const b = ((i * 19) % 255).toString(16).padStart(2, '0');
      materials[id] = {
        color: `#${r}${g}${b}`,
        pattern: i < 14 ? 'bricks' : 'none',
        rough: 0.25 + (i % 8) * 0.1,
        opacity: i % 5 === 0 ? 0.55 + (i % 3) * 0.1 : 1,
      };
      nodes.push({
        t: 'prim',
        shape: 'box',
        size: [0.5, 0.5, 0.5],
        pos: [(i % 8) - 3.5, 0.25, Math.floor(i / 8) - 2],
        mat: id,
      });
    }
    const res = checkWorld({
      version: 1,
      id: 'merge_test',
      name: 'Merge Test',
      blurb: 'Triggers MAT_MERGED auto repair.',
      tags: ['test'],
      hours: ['afternoon'],
      bounds: { x: [-8, 8], z: [-8, 8] },
      materials,
      nodes,
      anchors: [
        { id: 'a1', label: 'A1', pos: [-3, 0, 4] },
        { id: 'a2', label: 'A2', pos: [3, 0, 4] },
      ],
      source: 'user',
    });
    expect(res.ok).toBe(true);
    expect(res.stats.materials).toBeLessThanOrEqual(32);
    expect(res.stats.patterned).toBeLessThanOrEqual(10);
    expect(res.stats.shadingClasses).toBeLessThanOrEqual(12);
    expect(res.fixed.some((f) => f.code === 'MAT_MERGED')).toBe(true);
  });

  test('color2Mix and patterned tint produce valid vertex color attributes', () => {
    const world = {
      version: 1,
      id: 'grad_test',
      name: 'Gradient Test',
      blurb: 'Tests color2Mix and patterned tint.',
      tags: ['test'],
      hours: ['afternoon'],
      bounds: { x: [-6, 6], z: [-6, 6] },
      materials: {
        flatGrad: { color: '#203040', color2: '#d0e0f0', pattern: 'none', rough: 0.75 },
        patTint: { color: '#a07040', pattern: 'planks', rough: 0.8 },
      },
      nodes: [
        { t: 'prim', shape: 'rbox', size: [1, 2, 1], pos: [-1, 1, 0], mat: 'flatGrad', color2Mix: 0.8 },
        { t: 'prim', shape: 'rbox', size: [1, 1, 1], pos: [1, 0.5, 0], mat: 'patTint', tint: 0.1 },
      ],
      anchors: [
        { id: 'a1', label: 'A1', pos: [-2, 0, 2] },
        { id: 'a2', label: 'A2', pos: [2, 0, 2] },
      ],
      source: 'user',
    };
    const expanded = expandWorld(world);
    const built = buildWorldGroup(expanded, world, 'afternoon', { noTextures: true });
    try {
      const meshes = built.group.children.filter((c) => c.isMesh && !c.userData?.isInk);
      expect(meshes.length).toBe(2);
      for (const m of meshes) {
        expect(m.material.vertexColors).toBe(true);
        expect(m.geometry.attributes.color).toBeTruthy();
      }
    } finally {
      built.dispose();
    }
  });

  test('all 3 sample worlds build cleanly with reduced/valid draw counts', () => {
    for (const s of [sampleRoom, sampleForest, sampleCorner]) {
      const expanded = expandWorld(s);
      const built = buildWorldGroup(expanded, s, 'afternoon', { noTextures: true });
      built.dispose();
      expect(expanded.stats.draws).toBeLessThanOrEqual(90);
      expect(expanded.stats.materials).toBeLessThanOrEqual(32);
    }
  });
});
