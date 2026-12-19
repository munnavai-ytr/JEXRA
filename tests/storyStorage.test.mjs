import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLEANUP_HINT_BYTES,
  CLEANUP_HINT_COUNT,
  formatBytes,
  isLowStorageForExport,
  shouldShowCleanupHint,
  sortStoryVideosNewest,
  totalStoryVideoBytes,
} from '../lib/story/storage.ts';

test('formatBytes formats B, KB, MB, and GB cleanly', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(-10), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(20 * 1024), '20 KB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatBytes(120 * 1024 * 1024), '120 MB');
  assert.equal(formatBytes(1.25 * 1024 * 1024 * 1024), '1.25 GB');
});

test('isLowStorageForExport uses 2.5x threshold and ignores missing quota/usage', () => {
  const est = 20 * 1024 * 1024; // 20 MB => threshold 50 MB
  assert.equal(isLowStorageForExport({ usage: null, quota: null, persisted: null }, est), false);
  assert.equal(isLowStorageForExport({ usage: 100, quota: null, persisted: null }, est), false);
  assert.equal(
    isLowStorageForExport({ usage: 60 * 1024 * 1024, quota: 100 * 1024 * 1024, persisted: false }, est),
    true // 40 MB free < 50 MB
  );
  assert.equal(
    isLowStorageForExport({ usage: 50 * 1024 * 1024, quota: 100 * 1024 * 1024, persisted: false }, est),
    false // 50 MB free === 50 MB
  );
  assert.equal(
    isLowStorageForExport({ usage: 10 * 1024 * 1024, quota: 100 * 1024 * 1024, persisted: true }, est),
    false
  );
});

test('shouldShowCleanupHint triggers when total > 300 MB or count > 5', () => {
  const small = Array.from({ length: CLEANUP_HINT_COUNT }, (_, i) => ({
    projectId: `p${i}`,
    createdAt: '2026-12-01T00:00:00Z',
    sizeBytes: 10 * 1024 * 1024,
    resId: '540p',
  }));
  assert.equal(shouldShowCleanupHint(small), false);
  assert.equal(totalStoryVideoBytes(small), 50 * 1024 * 1024);

  const sixItems = [
    ...small,
    { projectId: 'p6', createdAt: '2026-12-02T00:00:00Z', sizeBytes: 1024, resId: '360p' },
  ];
  assert.equal(shouldShowCleanupHint(sixItems), true);

  const largeSingle = [
    {
      projectId: 'big',
      createdAt: '2026-12-01T00:00:00Z',
      sizeBytes: CLEANUP_HINT_BYTES + 1,
      resId: '720p',
    },
  ];
  assert.equal(shouldShowCleanupHint(largeSingle), true);
});

test('sortStoryVideosNewest sorts descending by createdAt timestamp', () => {
  const sorted = sortStoryVideosNewest([
    { projectId: 'old', createdAt: '2026-12-01T10:00:00Z', sizeBytes: 100, resId: '360p' },
    { projectId: 'new', createdAt: '2026-12-10T10:00:00Z', sizeBytes: 100, resId: '540p' },
    { projectId: 'mid', createdAt: '2026-12-05T10:00:00Z', sizeBytes: 100, resId: '720p' },
    { projectId: 'bad', createdAt: '', sizeBytes: 100, resId: '360p' },
  ]);
  assert.deepEqual(
    sorted.map((v) => v.projectId),
    ['new', 'mid', 'old', 'bad']
  );
});
