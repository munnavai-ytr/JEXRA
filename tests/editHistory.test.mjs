import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearEditRedoStack,
  computeEditHistoryKey,
  createEditHistoryBuffer,
  getPreservedAssetIdsFromHistory,
  MAX_EDIT_HISTORY,
  MAX_TOTAL_HISTORY_BYTES,
  popLastEditRedoSnapshot,
  popLastEditSnapshot,
  pushEditRedoSnapshot,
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

test('editHistory ring buffer caps at MAX_EDIT_HISTORY (20) and pops LIFO cleanly', () => {
  assert.equal(MAX_EDIT_HISTORY, 20);
  assert.equal(MAX_TOTAL_HISTORY_BYTES, 8 * 1024 * 1024);

  let buf = createEditHistoryBuffer();

  for (let i = 1; i <= 21; i += 1) {
    const res = pushEditSnapshot(buf, {
      label: `Edit ${i}`,
      plan: tinyPlan(`V${i}`),
      spec: tinySpec(`asset_${i}`),
    });
    assert.equal(res.pushed, true);
    buf = res.buffer;
  }

  assert.equal(buf.entries.length, MAX_EDIT_HISTORY);
  assert.equal(buf.entries[0]?.label, 'Edit 21');
  assert.equal(buf.entries[buf.entries.length - 1]?.label, 'Edit 2');

  const preserved = getPreservedAssetIdsFromHistory(buf);
  assert.equal(preserved.has('asset_2'), true);
  assert.equal(preserved.has('asset_1'), false);

  const pop21 = popLastEditSnapshot(buf);
  assert.equal(pop21.snapshot?.label, 'Edit 21');
  assert.equal(pop21.buffer.entries.length, 19);

  let cur = pop21.buffer;
  for (let expected = 20; expected >= 2; expected -= 1) {
    const p = popLastEditSnapshot(cur);
    assert.equal(p.snapshot?.label, `Edit ${expected}`);
    cur = p.buffer;
  }

  const emptyPop = popLastEditSnapshot(cur);
  assert.equal(emptyPop.snapshot, null);
});

test('editHistory enforces total byte budget by dropping oldest entries first', () => {
  let buf = createEditHistoryBuffer();
  const padded = 'a'.repeat(500);

  // Each snapshot is roughly ~1280 bytes; cap total buffer at 3000 bytes -> keeps newest 2
  for (let i = 1; i <= 4; i += 1) {
    const res = pushEditSnapshot(
      buf,
      {
        label: `Sized ${i}`,
        plan: tinyPlan(`${padded}_${i}`),
        spec: tinySpec(`s_${i}`),
      },
      { maxBytes: 2000, maxTotalBytes: 3000 }
    );
    assert.equal(res.pushed, true);
    buf = res.buffer;
  }

  const totalBytes = buf.entries.reduce((s, e) => s + e.approxBytes, 0);
  assert.ok(totalBytes <= 3000);
  assert.equal(buf.entries.length, 2);
  assert.deepEqual(
    buf.entries.map((e) => e.label),
    ['Sized 4', 'Sized 3']
  );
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

test('undo then redo returns the same snapshot and preserves baseKey', () => {
  const beforePlan = tinyPlan('Before');
  const beforeSpec = tinySpec('asset_before');
  const afterPlan = tinyPlan('After');
  const afterSpec = tinySpec('asset_after');

  let buf = createEditHistoryBuffer();
  assert.equal(buf.redo.length, 0);

  const pushedUndo = pushEditSnapshot(buf, {
    label: 'Brighten scene',
    plan: beforePlan,
    spec: beforeSpec,
    voiceRef: { mode: 'ai', assetId: 'asset_before', aiVoiceSpeed: 1 },
  });
  assert.equal(pushedUndo.pushed, true);
  buf = pushedUndo.buffer;

  // User undo: pop undo, push current ("after") onto redo with baseKey of restored ("before") state.
  const undoPop = popLastEditSnapshot(buf);
  assert.ok(undoPop.snapshot);
  const baseKey = computeEditHistoryKey(undoPop.snapshot.spec, undoPop.snapshot.plan);
  const redoPush = pushEditRedoSnapshot(
    undoPop.buffer,
    {
      label: undoPop.snapshot.label,
      plan: afterPlan,
      spec: afterSpec,
      voiceRef: { mode: 'ai', assetId: 'asset_after', aiVoiceSpeed: 1.1 },
    },
    baseKey
  );
  assert.equal(redoPush.pushed, true);
  buf = redoPush.buffer;

  assert.equal(buf.entries.length, 0);
  assert.equal(buf.redo.length, 1);
  assert.equal(buf.redo[0].baseKey, computeEditHistoryKey(beforeSpec, beforePlan));

  // User redo: pop redo and push current ("before") back onto undo.
  const redoPop = popLastEditRedoSnapshot(buf);
  assert.ok(redoPop.entry);
  assert.deepEqual(redoPop.entry.snapshot.plan, afterPlan);
  assert.deepEqual(redoPop.entry.snapshot.spec, afterSpec);
  assert.equal(redoPop.entry.snapshot.voiceRef?.aiVoiceSpeed, 1.1);
  assert.equal(redoPop.entry.snapshot.label, 'Brighten scene');

  const repushUndo = pushEditSnapshot(redoPop.buffer, {
    label: redoPop.entry.snapshot.label,
    plan: beforePlan,
    spec: beforeSpec,
    voiceRef: { mode: 'ai', assetId: 'asset_before', aiVoiceSpeed: 1 },
  });
  assert.equal(repushUndo.pushed, true);
  assert.equal(repushUndo.buffer.entries.length, 1);
  assert.equal(repushUndo.buffer.redo.length, 0);
});

test('rollback push/pop keeps redo stack intact without creating redo items', () => {
  let buf = createEditHistoryBuffer();
  const baseSpec = tinySpec('asset_base');
  const basePlan = tinyPlan('Base');
  const baseKey = computeEditHistoryKey(baseSpec, basePlan);

  const rPush = pushEditRedoSnapshot(
    buf,
    {
      label: 'Existing redo',
      plan: tinyPlan('RedoTarget'),
      spec: tinySpec('asset_redo'),
    },
    baseKey
  );
  buf = rPush.buffer;
  assert.equal(buf.redo.length, 1);

  // Speculative push before a canceled/no-op edit must keep redo intact.
  const specPush = pushEditSnapshot(buf, {
    label: 'Canceled edit',
    plan: basePlan,
    spec: baseSpec,
  });
  buf = specPush.buffer;
  assert.equal(buf.entries.length, 1);
  assert.equal(buf.redo.length, 1);

  // Rollback pop must NOT create a redo item or drop the existing redo item.
  const rollback = popLastEditSnapshot(buf);
  buf = rollback.buffer;
  assert.equal(rollback.snapshot?.label, 'Canceled edit');
  assert.equal(buf.entries.length, 0);
  assert.equal(buf.redo.length, 1);
  assert.equal(buf.redo[0].snapshot.label, 'Existing redo');

  // Clearing redo explicitly empties only redo.
  const withUndo = pushEditSnapshot(buf, {
    label: 'Applied edit',
    plan: basePlan,
    spec: baseSpec,
  }).buffer;
  const cleared = clearEditRedoStack(withUndo);
  assert.equal(cleared.redo.length, 0);
  assert.equal(cleared.entries.length, 1);
});

test('getPreservedAssetIdsFromHistory preserves voice asset ids from redo stack and caps redo at 20', () => {
  let buf = createEditHistoryBuffer();

  for (let i = 1; i <= 21; i += 1) {
    const res = pushEditRedoSnapshot(
      buf,
      {
        label: `Redo ${i}`,
        plan: tinyPlan(`R${i}`),
        spec: tinySpec(`redo_spec_${i}`),
        voiceRef: { mode: 'ai', assetId: `redo_ref_${i}`, aiVoiceSpeed: 1 },
      },
      `base_${i}`
    );
    assert.equal(res.pushed, true);
    buf = res.buffer;
  }

  assert.equal(buf.redo.length, MAX_EDIT_HISTORY);
  assert.equal(buf.redo[0]?.snapshot.label, 'Redo 21');
  assert.equal(buf.redo[buf.redo.length - 1]?.snapshot.label, 'Redo 2');

  const preserved = getPreservedAssetIdsFromHistory(buf);
  assert.equal(preserved.has('redo_spec_1'), false);
  assert.equal(preserved.has('redo_ref_1'), false);
  for (let i = 2; i <= 21; i += 1) {
    assert.equal(preserved.has(`redo_spec_${i}`), true);
    assert.equal(preserved.has(`redo_ref_${i}`), true);
  }
});
