import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyExportDone,
  applyExportError,
  applyExportReset,
  applyExportStart,
} from '../lib/film/reducerHelpers.ts';
import { parseFilmDraft } from '../lib/film/store.ts';

function baseDraft() {
  return {
    v: 1,
    id: 'draft-exp',
    createdAt: 1000,
    updatedAt: 1000,
    step: 'create',
    scriptText: 'A short test story for checking export reducer state transitions.',
    language: 'en',
    languageAuto: true,
  };
}

test('export state helpers transition idle -> running -> done / error / reset cleanly', () => {
  const started = applyExportStart(baseDraft(), '540p', 2000);
  assert.deepEqual(started.export, { status: 'running', resolution: '540p' });

  const done = applyExportDone(
    started,
    { resolution: '540p', videoId: 'film:draft-exp', hasAudio: true, audioCodec: 'aac' },
    3000
  );
  assert.equal(done.step, 'done');
  assert.deepEqual(done.export, {
    status: 'done',
    resolution: '540p',
    finishedAt: 3000,
    videoId: 'film:draft-exp',
    hasAudio: true,
    audioCodec: 'aac',
  });

  const errored = applyExportError(started, '540p', 'memory', 4000);
  assert.deepEqual(errored.export, { status: 'error', resolution: '540p', errorKind: 'memory' });

  const cancelled = applyExportError(started, '540p', 'cancelled', 4500);
  assert.deepEqual(cancelled.export, { status: 'idle', resolution: '540p' });

  const cleared = applyExportReset(done, 5000);
  assert.equal(cleared.export, undefined);
});

test('parseFilmDraft accepts older drafts without export and drops malformed export safely', () => {
  const old = parseFilmDraft(baseDraft());
  assert.ok(old);
  assert.equal(old.export, undefined);

  const valid = parseFilmDraft({
    ...baseDraft(),
    export: {
      status: 'done',
      resolution: '360p',
      finishedAt: 1234,
      videoId: 'film:draft-exp',
      hasAudio: false,
      audioCodec: null,
    },
  });
  assert.ok(valid?.export);
  assert.equal(valid.export.status, 'done');
  assert.equal(valid.export.hasAudio, false);
  assert.equal(valid.export.audioCodec, null);

  const bad = parseFilmDraft({
    ...baseDraft(),
    export: { status: 'not-a-status' },
  });
  assert.ok(bad);
  assert.equal(bad.export, undefined);
});
