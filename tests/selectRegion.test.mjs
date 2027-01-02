import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateHits,
  formatSelectionLabel,
  formatSelectionTag,
  gridSamplePoints,
  isTapGesture,
  MAX_GRID_SAMPLES,
  MAX_SELECTED_OBJECTS,
  rectFromPoints,
  rectToPercentBox,
} from '../lib/edit/selectRegion.ts';

test('rectFromPoints normalizes drag direction and clamps to 0..1', () => {
  const rect = rectFromPoints({ nx: 1.4, ny: 0.8 }, { nx: -0.2, ny: 0.2 });
  assert.deepEqual(rect, { nx0: 0, ny0: 0.2, nx1: 1, ny1: 0.8 });
});

test('isTapGesture uses 12px threshold in both directions', () => {
  // 200x400 stage: 0.05 * 200 = 10px < 12px, 0.02 * 400 = 8px < 12px -> tap
  assert.equal(isTapGesture({ nx0: 0.2, ny0: 0.2, nx1: 0.25, ny1: 0.22 }, 200, 400), true);
  // 0.07 * 200 = 14px >= 12px -> drag
  assert.equal(isTapGesture({ nx0: 0.2, ny0: 0.2, nx1: 0.27, ny1: 0.22 }, 200, 400), false);
  // 0.04 * 400 = 16px >= 12px -> drag
  assert.equal(isTapGesture({ nx0: 0.2, ny0: 0.2, nx1: 0.21, ny1: 0.24 }, 200, 400), false);
});

test('gridSamplePoints stays within bounds, uses >= 3x3 for tiny rects, and caps at 150', () => {
  const tiny = gridSamplePoints({ nx0: 0.4, ny0: 0.4, nx1: 0.42, ny1: 0.42 });
  assert.equal(tiny.length, 9);
  for (const p of tiny) {
    assert.ok(p.nx >= 0.4 && p.nx <= 0.42);
    assert.ok(p.ny >= 0.4 && p.ny <= 0.42);
  }

  const full = gridSamplePoints({ nx0: 0, ny0: 0, nx1: 1, ny1: 1 });
  assert.ok(full.length > 0);
  assert.ok(full.length <= MAX_GRID_SAMPLES);
  for (const p of full) {
    assert.ok(p.nx >= 0 && p.nx <= 1);
    assert.ok(p.ny >= 0 && p.ny <= 1);
  }
});

test('aggregateHits deduplicates, sorts by hit count desc, and caps at 12', () => {
  const raw = [
    { nodeId: 'tree', label: 'Tree' },
    null,
    { nodeId: 'car', label: 'Car' },
    { nodeId: 'car', label: 'Car' },
    { nodeId: 'car', label: 'Car' },
    { nodeId: 'tree', label: 'Tree' },
    { nodeId: 'lamp', label: 'Lamp' },
  ];
  assert.deepEqual(aggregateHits(raw), [
    { nodeId: 'car', label: 'Car' },
    { nodeId: 'tree', label: 'Tree' },
    { nodeId: 'lamp', label: 'Lamp' },
  ]);

  const many = Array.from({ length: 20 }, (_, i) => ({
    nodeId: `n_${i}`,
    label: `Obj ${i}`,
  }));
  assert.equal(aggregateHits(many).length, MAX_SELECTED_OBJECTS);
});

test('rectToPercentBox returns clamped integer percentages', () => {
  assert.deepEqual(rectToPercentBox({ nx0: 0.124, ny0: 0.506, nx1: 0.88, ny1: 0.999 }), {
    x0: 12,
    y0: 51,
    x1: 88,
    y1: 100,
  });
});

test('formatSelectionTag and formatSelectionLabel handle empty and multi-object selections', () => {
  assert.equal(formatSelectionTag([]), 'Selected: area');
  assert.equal(
    formatSelectionLabel({ objects: [], sceneIndex: 2, timeSec: 4.9 }),
    'Selected: area · Scene 3 · 0:04'
  );
  assert.equal(
    formatSelectionLabel({
      objects: [{ nodeId: 'a', label: 'Car' }],
      sceneIndex: 0,
      timeSec: 1.2,
    }),
    'Selected: Car · Scene 1 · 0:01'
  );
  assert.equal(
    formatSelectionLabel({
      objects: [
        { nodeId: 'a', label: 'Car' },
        { nodeId: 'b', label: 'Tree' },
        { nodeId: 'c', label: 'Lamp' },
        { nodeId: 'd', label: 'Sign' },
      ],
      sceneIndex: 2,
      timeSec: 4.3,
    }),
    'Selected: Car, Tree +2 · Scene 3 · 0:04'
  );
});

import { friendlyObjectLabel, MAX_FRIENDLY_LABEL_CHARS } from '../lib/edit/selectRegion.ts';

test('friendlyObjectLabel removes technical prefixes, cleans separators, and applies sentence case', () => {
  assert.equal(friendlyObjectLabel('Prim · Box'), 'Box');
  assert.equal(friendlyObjectLabel('MESH: hero_cube-01'), 'Hero cube 01');
  assert.equal(friendlyObjectLabel('Ground'), 'Ground');
  assert.equal(friendlyObjectLabel('Car [id=node_99]'), 'Car');
  assert.equal(friendlyObjectLabel('   '), 'Object');

  const long = friendlyObjectLabel('Prim · Very_Long_Technical_Object_Name_Here');
  assert.ok(long.length <= MAX_FRIENDLY_LABEL_CHARS);
  assert.equal(long.startsWith('Very long'), true);
});

test('formatSelectionLabel uses friendly object names', () => {
  assert.equal(
    formatSelectionLabel({
      objects: [
        { nodeId: 'g1', label: 'Ground' },
        { nodeId: 'p1', label: 'Prim · Box' },
        { nodeId: 'p2', label: 'hero_sphere' },
      ],
      sceneIndex: 2,
      timeSec: 4,
    }),
    'Selected: Ground, Box +1 · Scene 3 · 0:04'
  );
});
