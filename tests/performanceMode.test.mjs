import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPerformanceMode,
  PERF_MERGE_FLAG_KEY,
  runPerformanceModeMigration,
} from '../lib/gfx/performanceMode.ts';
import { SAFE_GFX_STORAGE_KEY } from '../lib/gfx/safeMode.ts';
import { PREVIEW_SLEEP_STORAGE_KEY } from '../lib/gfx/previewSleepPref.ts';

function createFakeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

function createFakeRoot() {
  const classes = new Set();
  const dataset = {};
  return {
    classes,
    dataset,
    classList: {
      toggle: (token, force) => {
        const shouldHave = force !== undefined ? force : !classes.has(token);
        if (shouldHave) classes.add(token);
        else classes.delete(token);
        return shouldHave;
      },
    },
  };
}

test('applyPerformanceMode toggles low-end class, data-gfx, safe storage, sleep pref, and events', () => {
  const store = createFakeStorage();
  const root = createFakeRoot();
  const events = [];

  applyPerformanceMode(true, {
    storage: store,
    root,
    dispatch: (name) => events.push(name),
  });

  assert.equal(root.classes.has('low-end-mode'), true);
  assert.equal(root.dataset.gfx, 'safe');
  assert.equal(store.map.get(SAFE_GFX_STORAGE_KEY), '1');
  assert.equal(store.map.get(PREVIEW_SLEEP_STORAGE_KEY), '1');
  assert.deepEqual(events, ['jexra:safegfx', 'jexra:previewsleep']);

  events.length = 0;
  applyPerformanceMode(false, {
    storage: store,
    root,
    dispatch: (name) => events.push(name),
  });

  assert.equal(root.classes.has('low-end-mode'), false);
  assert.equal(root.dataset.gfx, undefined);
  assert.equal(store.map.has(SAFE_GFX_STORAGE_KEY), false);
  assert.equal(store.map.get(PREVIEW_SLEEP_STORAGE_KEY), '0');
  assert.deepEqual(events, ['jexra:safegfx', 'jexra:previewsleep']);
});

test('runPerformanceModeMigration migrates safe gfx ON once and never forces mode OFF', () => {
  // Case 1: legacy safe gfx ON + lowEndMode false -> migrate ON once, set flag
  const s1 = createFakeStorage();
  s1.setItem(SAFE_GFX_STORAGE_KEY, '1');
  assert.equal(runPerformanceModeMigration(false, s1), true);
  assert.equal(s1.getItem(PERF_MERGE_FLAG_KEY), '1');
  // Second run is a no-op even if user later turns lowEndMode false
  assert.equal(runPerformanceModeMigration(false, s1), null);

  // Case 2: legacy safe gfx absent + lowEndMode true -> never turns mode OFF
  const s2 = createFakeStorage();
  assert.equal(runPerformanceModeMigration(true, s2), null);
  assert.equal(s2.getItem(PERF_MERGE_FLAG_KEY), '1');

  // Case 3: legacy safe gfx ON + lowEndMode already true -> no redundant update, flag set
  const s3 = createFakeStorage();
  s3.setItem(SAFE_GFX_STORAGE_KEY, '1');
  assert.equal(runPerformanceModeMigration(true, s3), null);
  assert.equal(s3.getItem(PERF_MERGE_FLAG_KEY), '1');

  // Case 4: throwing storage fails safe without throwing
  const broken = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
  };
  assert.equal(runPerformanceModeMigration(false, broken), null);
});
