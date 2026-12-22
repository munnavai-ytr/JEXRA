import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  WORLD_LIMITS,
  checkWorld,
  describeGenerator,
  ensureBuiltinGenerators,
  expandWorld,
  listGenerators,
  resolveRefs,
} from '../lib/shortkit/library/worlds/index.ts';

function wrapGeneratorWorld(genId, seed = 42, extraNodes = [], params = {}) {
  return {
    version: 1,
    id: `demo_${genId.toLowerCase()}`.slice(0, 22),
    name: `Demo ${genId}`,
    blurb: `Demo world for generator ${genId}.`,
    tags: ['demo'],
    hours: ['afternoon', 'night'],
    bounds: { x: [-12, 12], z: [-12, 12] },
    palette: 'warmTown',
    lighting: { base: genId === 'room' || genId.endsWith('Set') ? 'indoor' : 'day', weather: 'clear' },
    materials: {
      ground: { preset: 'ground.grass' },
    },
    nodes: [
      {
        t: 'prim',
        shape: 'plane',
        size: [28, 0.05, 28],
        pos: [0, -0.02, 0],
        mat: 'ground',
        cast: false,
        receive: true,
        ink: false,
        solid: false,
      },
      {
        t: 'ref',
        generator: genId,
        params,
        seed,
        anchors: true,
      },
      ...extraNodes,
    ],
    anchors: [
      { id: 'front', label: 'Front', pos: [0, 0, 5] },
      { id: 'side', label: 'Side', pos: [4, 0, 3] },
    ],
    source: 'user',
  };
}

describe('worldGenerators', () => {
  ensureBuiltinGenerators();

  test('registers all 39 E6a+E6b generators with compact descriptions (<= 500 chars, total <= 24000)', () => {
    // updated in E6b
    const expected = [
      'house', 'shopFront', 'room',
      'livingSet', 'bedroomSet', 'kitchenSet',
      'tree', 'forest', 'rockCluster',
      'road', 'streetBlock', 'fence', 'lampPost', 'car',
      'warehouse', 'barn', 'officeBlock', 'tent', 'gazebo',
      'pond', 'landscape', 'cropField', 'campsite', 'beach',
      'busStop', 'marketStall', 'plaza', 'parkingLot', 'bridge',
      'rooftop', 'trainPlatform', 'dock', 'playground',
      'officeSet', 'classroomSet', 'shopInterior',
      'boat', 'bus', 'cart',
    ];
    const gens = listGenerators();
    expect(gens.length).toBe(39);
    const ids = new Set(gens.map((g) => g.id));
    let totalDesc = 0;
    for (const id of expected) {
      expect(ids.has(id)).toBe(true);
      const desc = describeGenerator(id);
      expect(desc.length).toBeGreaterThan(20);
      expect(desc.length).toBeLessThanOrEqual(500);
      totalDesc += desc.length;
    }
    expect(totalDesc).toBeLessThanOrEqual(24000);
  });

  test('generator source files stay strictly deterministic (no Math.random / Date / performance)', () => {
    const dir = join(process.cwd(), 'lib/shortkit/library/worlds/generators');
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.ts')) continue;
      const src = readFileSync(join(dir, file), 'utf8');
      expect(src).not.toMatch(/\bMath\.random\b/);
      expect(src).not.toMatch(/\bDate\.(now|UTC)\b|\bnew Date\b/);
      expect(src).not.toMatch(/\bperformance\.now\b/);
    }
  });

  test('every generator passes 5 seeds under 160 pieces and 6,000 tris deterministically', () => {
    // updated in E6b
    const seeds = [1, 7, 42, 108, 999];
    for (const gen of listGenerators()) {
      const outputs = new Set();
      for (const seed of seeds) {
        const raw = wrapGeneratorWorld(gen.id, seed);
        const r1 = checkWorld(raw);
        const r2 = checkWorld(raw);
        expect(r1.ok).toBe(true);
        expect(r1.world).toBeTruthy();
        expect(JSON.stringify(r1.world)).toBe(JSON.stringify(r2.world));
        // Subtract the 1 ground plane
        const genPieces = r1.stats.pieces - 1;
        const genTris = r1.stats.triangles - 2;
        expect(genPieces).toBeLessThanOrEqual(160);
        expect(genTris).toBeLessThanOrEqual(6000);
        outputs.add(JSON.stringify(r1.world.nodes[1]));
      }
      expect(outputs.size).toBeGreaterThanOrEqual(3);
    }
  });

  test('every generator handles 5 deterministic random valid param sets cleanly', () => {
    // updated in E6b
    let s = 1337;
    const rand = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 0xffffffff;
    };
    for (const gen of listGenerators()) {
      for (let k = 0; k < 5; k += 1) {
        const params = {};
        for (const [key, spec] of Object.entries(gen.params)) {
          if (spec.type === 'number' || spec.type === 'int') {
            const min = spec.min ?? 0;
            const max = spec.max ?? 1;
            const v = min + rand() * (max - min);
            params[key] = spec.type === 'int' ? Math.round(v) : Math.round(v * 100) / 100;
          } else if (spec.type === 'boolean') {
            params[key] = rand() > 0.5;
          } else if (spec.type === 'enum' && Array.isArray(spec.options) && spec.options.length > 0) {
            params[key] = spec.options[Math.floor(rand() * spec.options.length)];
          }
        }
        const checked = checkWorld(wrapGeneratorWorld(gen.id, 10 + k * 7, [], params));
        expect(checked.ok).toBe(true);
        expect(checked.world).toBeTruthy();
      }
    }
  });

  test('resolveRefs handles unknown generators, param clamping, prop nodes, and stamps recipes', () => {
    const raw = {
      version: 1,
      id: 'resolve_edge',
      name: 'Resolve Edge',
      blurb: 'Tests ref/prop edge cases.',
      tags: ['test'],
      hours: ['afternoon'],
      bounds: { x: [-8, 8], z: [-8, 8] },
      materials: { ground: { color: '#778866' } },
      nodes: [
        { t: 'prim', shape: 'plane', size: [12, 0.05, 12], pos: [0, -0.02, 0], mat: 'ground', solid: false },
        { t: 'ref', generator: 'doesNotExist', seed: 1 },
        { t: 'ref', generator: 'house', params: { floors: 99, width: 1 }, seed: 5 },
        { t: 'prop', prop: 'bucket', pos: [0, 0, 4] },
        { t: 'prop', prop: 'nonexistentProp', pos: [1, 0, 4] },
      ],
      anchors: [
        { id: 'a1', label: 'A1', pos: [-2, 0, 4] },
        { id: 'a2', label: 'A2', pos: [2, 0, 4] },
      ],
      source: 'user',
    };
    const res = resolveRefs(raw);
    expect(res.issues.some((i) => i.code === 'GENERATOR_UNAVAILABLE')).toBe(true);
    expect(res.fixed.some((i) => i.code === 'GEN_PARAMS_FIX')).toBe(true);
    expect(res.fixed.some((i) => i.code === 'UNKNOWN_PROP')).toBe(true);
    expect(res.world.generatorVersions?.house).toBe(1);
    expect(Object.keys(res.world.recipes ?? {}).length).toBeGreaterThanOrEqual(1);
  });

  test('4 composed demo worlds check clean within WORLD_LIMITS', () => {
    const demos = [
      wrapGeneratorWorld('streetBlock', 12),
      wrapGeneratorWorld('forest', 22),
      wrapGeneratorWorld('car', 33),
      wrapGeneratorWorld('room', 44, [{ t: 'ref', generator: 'livingSet', seed: 44, pos: [0, 0, 0.2] }]),
    ];
    for (const d of demos) {
      const checked = checkWorld(d);
      expect(checked.ok).toBe(true);
      const exp = expandWorld(checked.world);
      expect(exp.stats.pieces).toBeLessThanOrEqual(WORLD_LIMITS.maxPieces);
      expect(exp.stats.triangles).toBeLessThanOrEqual(WORLD_LIMITS.maxTriangles);
      expect(exp.stats.draws).toBeLessThanOrEqual(WORLD_LIMITS.maxDraws);
      expect(exp.stats.materials).toBeLessThanOrEqual(WORLD_LIMITS.maxMaterials);
    }
  });
});
