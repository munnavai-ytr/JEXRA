import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLocalFilmTitle,
  buildSafeExportFileName,
  buildSafeVoiceDownloadName,
  computeResumeProgress,
  estimateExport,
  makeFilmJobId,
  resolutionSupportForTier,
} from '../lib/film/export/plan.ts';

test('makeFilmJobId is deterministic and separates drafts, plan signatures, and resolutions', () => {
  const a = makeFilmJobId('draft-1', 'sig-v1', '360p');
  const b = makeFilmJobId('draft-1', 'sig-v1', '360p');
  const c = makeFilmJobId('draft-1', 'sig-v2', '360p');
  const d = makeFilmJobId('draft-1', 'sig-v1', '720p');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
  assert.ok(a.startsWith('filmJob:draft-1:'));
});

test('computeResumeProgress skips completed scenes and ignores out-of-range indices', () => {
  const res = computeResumeProgress([0, 2, 2, 99, -1], 4);
  assert.equal(res.doneCount, 2);
  assert.equal(res.totalScenes, 4);
  assert.deepEqual(res.remainingIndices, [1, 3]);
});

test('estimateExport uses perfHistory median when available and falls back to tier defaults', () => {
  const plan = { timeline: { offsetSec: 0, totalSec: 30 } };
  const fallback = estimateExport(plan, '360p', 'mid', []);
  assert.equal(fallback.usedHistory, false);
  assert.equal(fallback.totalFrames, 900);
  assert.ok(fallback.estimatedSec > 5);
  assert.match(fallback.label, /^about /);

  const hist = [
    { ts: 1, resId: '360p', frames: 300, msPerFrame: 50, ok: true },
    { ts: 2, resId: '360p', frames: 300, msPerFrame: 70, ok: true },
  ];
  const withHist = estimateExport(plan, '360p', 'mid', hist);
  assert.equal(withHist.usedHistory, true);
  // median 60 ms * 900 = 54 s + overhead
  assert.ok(withHist.estimatedSec >= 54);
});

test('filename sanitization never includes script text and resolutionSupportForTier enforces tier caps', () => {
  const fileName = buildSafeExportFileName(new Date('2026-12-20T12:00:00Z'));
  assert.equal(fileName, 'Jexra video 2026-12-20.mp4');
  assert.match(fileName, /^[A-Za-z0-9 ._-]+$/);

  assert.equal(buildSafeVoiceDownloadName('SECRET_MY_RECORDING.m4a'), 'Jexra voice.m4a');
  assert.equal(buildLocalFilmTitle('রহিম চাচা বাজারে গিয়েছিলেন সকালে'), 'রহিম চাচা বাজারে গিয়েছিলেন সকালে');

  assert.equal(resolutionSupportForTier('360p', 'low').supported, true);
  assert.equal(resolutionSupportForTier('720p', 'low').supported, false);
  assert.equal(resolutionSupportForTier('720p', 'mid').supported, true);
  assert.equal(resolutionSupportForTier('1080p', 'mid').supported, false);
  assert.equal(resolutionSupportForTier('1080p', 'high').supported, true);
});
