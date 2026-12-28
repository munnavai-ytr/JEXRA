import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEditHistoryBuffer,
  getPreservedAssetIdsFromHistory,
  MAX_EDIT_HISTORY,
  popLastEditSnapshot,
  pushEditSnapshot,
} from '../lib/edit/history.ts';

function tinyPlan(title = 'Video') {
  return {
    v: 1,
    language: 'en',
    title,
    logline: 'Logline',
    format: { aspect: '9:16', durationSec: 8 },
    tone: 'warm',
    style: { look: 'Clean', palette: ['#ffffff'], pacing: 'medium' },
    beats: [
      { id: 'b1', title: 'Hook', seconds: 4, narration: 'Hi', visuals: 'Sphere' },
      { id: 'b2', title: 'End', seconds: 4, narration: 'Bye', visuals: 'Cube' },
    ],
    needs: { characters: false, voice: 'tts' },
    assumptions: [],
  };
}

function tinySpec(assetId) {
  return {
    v: 1,
    meta: { title: 'Video', durationSec: 8, fps: 30, width: 720, height: 1280, seed: 1 },
    palette: { bg: '#000', primary: '#fff', accent: '#0af' },
    scenes: [
      { id: 's1', beatId: 'b1', start: 0, dur: 4, props: [] },
      { id: 's2', beatId: 'b2', start: 4, dur: 4, props: [] },
    ],
    captions: { style: 'word', mode: 'words', words: [] },
    audio: assetId ? { voice: { assetId, gain: 1, offsetSec: 0 } } : {},
  };
}

test('editHistory ring buffer caps at MAX_EDIT_HISTORY (3) and pops LIFO cleanly', () => {
  let buf = createEditHistoryBuffer();

  for (let i = 1; i <= 4; i += 1) {
    const res = pushEditSnapshot(buf, {
      label: `Edit ${i}`,
      plan: tinyPlan(`V${i}`),
      spec: tinySpec(`asset_${i}`),
    });
    assert.equal(res.pushed, true);
    buf = res.buffer;
  }

  assert.equal(buf.entries.length, MAX_EDIT_HISTORY);
  assert.deepEqual(
    buf.entries.map((e) => e.label),
    ['Edit 4', 'Edit 3', 'Edit 2']
  );

  const preserved = getPreservedAssetIdsFromHistory(buf);
  assert.equal(preserved.has('asset_2'), true);
  assert.equal(preserved.has('asset_1'), false);

  const pop4 = popLastEditSnapshot(buf);
  assert.equal(pop4.snapshot?.label, 'Edit 4');
  assert.equal(pop4.buffer.entries.length, 2);

  const pop3 = popLastEditSnapshot(pop4.buffer);
  assert.equal(pop3.snapshot?.label, 'Edit 3');

  const pop2 = popLastEditSnapshot(pop3.buffer);
  assert.equal(pop2.snapshot?.label, 'Edit 2');

  const emptyPop = popLastEditSnapshot(pop2.buffer);
  assert.equal(emptyPop.snapshot, null);
});

test('pushEditSnapshot skips snapshots exceeding maxBytes cleanly without breaking buffer', () => {
  const buf = createEditHistoryBuffer();
  const oversizedTitle = 'x'.repeat(2000);
  const res = pushEditSnapshot(
    buf,
    {
      label: 'Huge edit',
      plan: tinyPlan(oversizedTitle),
      spec: tinySpec('asset_big'),
    },
    { maxBytes: 512 }
  );
  assert.equal(res.pushed, false);
  assert.equal(res.skippedReason, 'snapshot_too_large');
  assert.equal(res.buffer.entries.length, 0);
});
