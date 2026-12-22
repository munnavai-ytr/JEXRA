import { describe, expect, test } from 'bun:test';
import {
  checkWorld,
  ensureBuiltinGenerators,
  expandWorld,
  listGenerators,
  resolveMaterialPresets,
} from '../lib/shortkit/library/worlds/index.ts';

function wrapGeneratorWorld(genId, seed, isIndoor) {
  return {
    version: 1,
    id: `var_${genId.toLowerCase()}`.slice(0, 22),
    name: `Var ${genId}`,
    blurb: `Variation test for ${genId}.`,
    tags: ['test'],
    hours: ['afternoon', 'night'],
    bounds: { x: [-12, 12], z: [-12, 12] },
    palette: 'warmTown',
    lighting: { base: isIndoor ? 'indoor' : 'day', weather: 'clear' },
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
        params: {},
        seed,
      },
    ],
    anchors: [
      { id: 'front', label: 'Front', pos: [0, 0, 6] },
      { id: 'side', label: 'Side', pos: [5, 0, 3] },
    ],
    source: 'user',
  };
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

describe('worldVariation', () => {
  ensureBuiltinGenerators();

  test('every registered generator produces >= 5 distinct piece hashes and >= 3 distinct color hashes across 8 seeds within budget', () => {
    const seeds = [1, 2, 3, 7, 19, 42, 108, 777];
    const gens = listGenerators();
    expect(gens.length).toBe(39);

    for (const gen of gens) {
      const pieceHashes = new Set();
      const colorHashes = new Set();
      const counts = [];
      const isIndoor = gen.category === 'interior' || gen.id === 'room';

      for (const seed of seeds) {
        const raw = wrapGeneratorWorld(gen.id, seed, isIndoor);
        const checked = checkWorld(raw);
        expect(checked.ok).toBe(true);
        expect(checked.world).toBeTruthy();

        const exp = expandWorld(checked.world);
        const genPieces = exp.stats.pieces - 1;
        const genTris = exp.stats.triangles - 2;
        expect(genPieces).toBeLessThanOrEqual(160);
        expect(genTris).toBeLessThanOrEqual(6000);
        counts.push(genPieces);

        const pHash = hashString(
          JSON.stringify(
            exp.pieces.slice(1).map((p) => [
              p.shape,
              p.matId,
              p.matrix.map((n) => Math.round(n * 1000)),
              p.tint ? Math.round(p.tint * 1000) : 0,
            ])
          )
        );
        pieceHashes.add(pHash);

        const resolvedMats = resolveMaterialPresets(checked.world).materials;
        const colors = Object.entries(resolvedMats)
          .filter(([k]) => k !== 'ground')
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, m]) => `${m.color ?? ''}|${m.color2 ?? ''}`);
        colorHashes.add(hashString(colors.join(';')));
      }

      expect(pieceHashes.size).toBeGreaterThanOrEqual(5);
      expect(colorHashes.size).toBeGreaterThanOrEqual(3);

      const minC = Math.min(...counts);
      const maxC = Math.max(...counts);
      const midC = (minC + maxC) * 0.5;
      if (midC > 0) {
        expect((maxC - minC) / midC).toBeLessThanOrEqual(0.7); // within ±35% of midpoint
      }
    }
  });
});
