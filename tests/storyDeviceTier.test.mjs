import test from 'node:test';
import assert from 'node:assert/strict';

import {
  capResToMax,
  detectTier,
  estimateExportSeconds,
  formatEtaHint,
  nextLighterSetting,
  settingsForTier,
} from '../lib/story/deviceTier.ts';
import {
  appendPerfEntry,
  MAX_PERF_ENTRIES,
  medianMsPerFrameForRes,
  parsePerfHistory,
} from '../lib/story/perfHistory.ts';

test('detectTier handles lowEndMode, memory, cores, and undefined memory branches', () => {
  assert.equal(detectTier({ lowEndMode: true, deviceMemory: 16, hardwareConcurrency: 16 }), 'low');
  assert.equal(detectTier({ deviceMemory: 2, hardwareConcurrency: 8 }), 'low');
  assert.equal(detectTier({ deviceMemory: 3, hardwareConcurrency: 8 }), 'low');
  assert.equal(detectTier({ deviceMemory: 8, hardwareConcurrency: 4 }), 'low');
  assert.equal(detectTier({ deviceMemory: 8, hardwareConcurrency: 8 }), 'high');
  assert.equal(detectTier({ deviceMemory: 12, hardwareConcurrency: 12 }), 'high');
  assert.equal(detectTier({ deviceMemory: 4, hardwareConcurrency: 6 }), 'mid');
  assert.equal(detectTier({ hardwareConcurrency: 6 }), 'mid'); // undefined memory
  assert.equal(detectTier({}), 'mid');
});

test('detectTier demotes on severe failure and promotes at most 1 tier capped at mid for non-high hw', () => {
  const failEntry = {
    ts: 1,
    resId: '540p',
    frames: 120,
    msPerFrame: 200,
    ok: false,
    reason: 'context_lost',
  };
  assert.equal(
    detectTier({ deviceMemory: 8, hardwareConcurrency: 8, history: [failEntry] }),
    'mid'
  );
  assert.equal(
    detectTier({ deviceMemory: 4, hardwareConcurrency: 6, history: [failEntry] }),
    'low'
  );
  assert.equal(
    detectTier({
      deviceMemory: 2,
      hardwareConcurrency: 4,
      history: [{ ...failEntry, reason: 'interrupted' }],
    }),
    'low'
  );

  const okA = { ts: 1, resId: '360p', frames: 600, msPerFrame: 80, ok: true };
  const okB = { ts: 2, resId: '360p', frames: 600, msPerFrame: 75, ok: true };
  // Low hardware promoted 1 step to mid
  assert.equal(
    detectTier({ deviceMemory: 3, hardwareConcurrency: 4, history: [okA, okB] }),
    'mid'
  );
  // Mid hardware stays capped at mid
  assert.equal(
    detectTier({ deviceMemory: 4, hardwareConcurrency: 6, history: [okA, okB] }),
    'mid'
  );
  // High hardware stays high
  assert.equal(
    detectTier({ deviceMemory: 8, hardwareConcurrency: 8, history: [okA, okB] }),
    'high'
  );
});

test('settingsForTier and capResToMax return expected defaults', () => {
  const low = settingsForTier('low');
  assert.equal(low.resId, '360p');
  assert.equal(low.gentle, true);
  assert.equal(low.previewScale, 0.4);
  assert.equal(low.shadow, 1024);
  assert.equal(low.maxRes, '540p');

  const mid = settingsForTier('mid');
  assert.equal(mid.resId, '540p');
  assert.equal(mid.gentle, true);
  assert.equal(mid.shadow, 2048);

  const high = settingsForTier('high');
  assert.equal(high.resId, '720p');
  assert.equal(high.gentle, false);
  assert.equal(high.shadow, 2048);

  assert.equal(capResToMax('720p', '540p'), '540p');
  assert.equal(capResToMax('360p', '540p'), '360p');
});

test('nextLighterSetting follows 720p -> 540p -> 360p + gentle ON ladder', () => {
  assert.deepEqual(nextLighterSetting('720p', false), {
    resId: '540p',
    gentle: true,
    label: 'Try 540p with Gentle mode',
  });
  assert.deepEqual(nextLighterSetting('540p', true), {
    resId: '360p',
    gentle: true,
    label: 'Try 360p with Gentle mode',
  });
  assert.deepEqual(nextLighterSetting('360p', false), {
    resId: '360p',
    gentle: true,
    label: 'Try 360p with Gentle mode',
  });
  assert.equal(nextLighterSetting('360p', true), null);
});

test('perfHistory trims to 12 entries and computes median ETA per resolution', () => {
  let hist = [];
  for (let i = 1; i <= 15; i++) {
    hist = appendPerfEntry(hist, {
      ts: i,
      resId: '540p',
      frames: 600,
      msPerFrame: i * 10,
      ok: true,
    });
  }
  assert.equal(hist.length, MAX_PERF_ENTRIES);
  assert.equal(hist[0].ts, 4);
  assert.equal(hist[11].ts, 15);

  const parsed = parsePerfHistory(JSON.stringify(hist));
  assert.equal(parsed.length, 12);
  assert.deepEqual(parsePerfHistory('not-json'), []);

  // Even sample count median of [100, 120, 200, 300] -> 160
  const samples = [
    { ts: 1, resId: '540p', frames: 600, msPerFrame: 300, ok: true },
    { ts: 2, resId: '540p', frames: 600, msPerFrame: 100, ok: true },
    { ts: 3, resId: '540p', frames: 600, msPerFrame: 200, ok: true },
    { ts: 4, resId: '540p', frames: 600, msPerFrame: 120, ok: true },
    { ts: 5, resId: '540p', frames: 600, msPerFrame: 999, ok: false, reason: 'error' },
    { ts: 6, resId: '360p', frames: 600, msPerFrame: 50, ok: true },
  ];
  const med540 = medianMsPerFrameForRes(samples, '540p');
  assert.equal(med540, 160);
  assert.equal(medianMsPerFrameForRes(samples, '720p'), null);

  assert.equal(estimateExportSeconds(600, 160), 96);
  assert.equal(formatEtaHint(45), 'Usually ~45 s on this device');
  assert.equal(formatEtaHint(96), 'Usually ~2 min on this device');
  assert.equal(formatEtaHint(null), null);
});
