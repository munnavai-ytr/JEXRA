import { afterEach, describe, expect, test } from 'bun:test';
import {
  clearWorldSets,
  registerBuiltinWorlds,
} from '../lib/shortkit/engine/sets/registry.ts';
import {
  BUILTIN_TEMPLATES,
  WORLD_LIMITS,
  WORLD_TAGS,
  checkWorld,
  describeTemplates,
  expandWorld,
  getTemplate,
  instantiateTemplate,
  listTemplates,
  scoreWorld,
  shadingClassKey,
} from '../lib/shortkit/library/worlds/index.ts';
import { runWorldCameraStoryTest } from '../lib/shortkit/spec/cameraTest.ts';

afterEach(() => {
  clearWorldSets();
});

function hasRefNode(nodes) {
  for (const n of nodes) {
    if (n.t === 'ref') return true;
    if (n.t === 'group' && Array.isArray(n.children) && hasRefNode(n.children)) return true;
  }
  return false;
}

function pointInsideAABB(pt, box, pad = 0.05) {
  return (
    pt[0] > box.min[0] + pad &&
    pt[0] < box.max[0] - pad &&
    pt[1] > box.min[1] + pad &&
    pt[1] < box.max[1] - pad &&
    pt[2] > box.min[2] + pad &&
    pt[2] < box.max[2] - pad
  );
}

describe('worldTemplates', () => {
  test('provides all 16 templates with unique ids, valid tags, and compact describeTemplates()', () => {
    const expectedIds = [
      'home_living', 'home_bedroom', 'home_kitchen', 'office_floor', 'classroom', 'shop_inside',
      'main_street', 'village_lane', 'market_square', 'forest_trail', 'farm_meadow',
      'beach_cove', 'harbor_dock', 'rooftop_night', 'train_platform', 'park_playground',
    ];
    const all = listTemplates();
    expect(all.length).toBe(16);
    expect(BUILTIN_TEMPLATES.length).toBe(16);
    expect(new Set(all.map((t) => t.id)).size).toBe(16);
    for (const id of expectedIds) {
      const tpl = getTemplate(id);
      expect(tpl).toBeTruthy();
      for (const tag of tpl.tags ?? []) {
        expect(WORLD_TAGS.includes(tag)).toBe(true);
      }
    }
    const desc = describeTemplates();
    expect(desc.length).toBeGreaterThan(200);
    for (const id of expectedIds) {
      expect(desc).toContain(id);
    }
  });

  test('every template passes zero-fix checkWorld, phone budgets, quality >= 80, anchor spread >= 60%, cameras, story test, and determinism', () => {
    registerBuiltinWorlds();

    for (const tpl of BUILTIN_TEMPLATES) {
      const r1 = checkWorld(tpl);
      const r2 = checkWorld(tpl);
      expect(r1.ok).toBe(true);
      expect(r1.fixed).toEqual([]);
      expect(r1.issues.filter((i) => i.severity === 'error')).toEqual([]);
      expect(hasRefNode(r1.world.nodes)).toBe(false);
      expect(JSON.stringify(r1.world)).toBe(JSON.stringify(r2.world));

      const exp = expandWorld(r1.world);
      expect(exp.stats.triangles).toBeLessThanOrEqual(WORLD_LIMITS.maxTriangles);
      expect(exp.stats.draws).toBeLessThanOrEqual(WORLD_LIMITS.maxDraws);
      expect(Object.keys(r1.world.materials).length).toBeLessThanOrEqual(WORLD_LIMITS.maxMaterials);

      const flatClasses = new Set();
      for (const p of exp.pieces) {
        const m = r1.world.materials[p.matId];
        if (!m || (m.pattern ?? 'none') !== 'none') continue;
        flatClasses.add(shadingClassKey(p.matId, m, true, true, true, false));
      }
      expect(flatClasses.size).toBeLessThanOrEqual(WORLD_LIMITS.maxShadingClasses);

      const report = scoreWorld(r1.world);
      expect(report.score).toBeGreaterThanOrEqual(80);
      for (const val of Object.values(report.parts)) {
        expect(val).toBeGreaterThanOrEqual(60);
      }

      // 5-8 anchors clear & spread >= 60% in X and Z
      expect(r1.world.anchors.length).toBeGreaterThanOrEqual(5);
      expect(r1.world.anchors.length).toBeLessThanOrEqual(8);
      const xs = r1.world.anchors.map((a) => a.pos[0]);
      const zs = r1.world.anchors.map((a) => a.pos[2]);
      const spanX = r1.world.bounds.x[1] - r1.world.bounds.x[0];
      const spanZ = r1.world.bounds.z[1] - r1.world.bounds.z[0];
      expect((Math.max(...xs) - Math.min(...xs)) / spanX).toBeGreaterThanOrEqual(0.6);
      expect((Math.max(...zs) - Math.min(...zs)) / spanZ).toBeGreaterThanOrEqual(0.6);

      // >= 3 stillCams outside solids
      expect((r1.world.stillCams ?? []).length).toBeGreaterThanOrEqual(3);
      for (const cam of r1.world.stillCams ?? []) {
        const blocked = exp.solids.some((box) => pointInsideAABB(cam.pos, box, 0.05));
        expect(blocked).toBe(false);
      }

      // Camera story test passes
      const story = runWorldCameraStoryTest(tpl.id);
      expect(story.pass).toBe(true);
    }
  }, 30000);

  test('instantiateTemplate clones cleanly, applies patches, and produces a user world', () => {
    const copy = instantiateTemplate('home_living', 'my_cozy_living', [
      { op: 'setPalette', palette: 'nightNeon' },
    ]);
    expect(copy.id).toBe('my_cozy_living');
    expect(copy.source).toBe('user');
    expect(copy.storyReady).toBe(false);
    expect(copy.palette).toBe('nightNeon');
    const orig = getTemplate('home_living');
    expect(orig.palette).toBe('pastelHome');
  });
});
