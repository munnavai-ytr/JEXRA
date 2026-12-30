import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCaptionOps, cleanCaptionLook } from '../lib/edit/captionOps.ts';
import { isNoopChange } from '../lib/edit/noop.ts';
import { SAMPLE_ORBIT_CUBE } from '../lib/engine/index.ts';

test('set_look merges fields, resets requested groups, and prunes defaults cleanly', () => {
  const base = {
    mode: 'words',
    words: [{ t0: 0, t1: 0.8, text: 'Hello' }],
    stylePreset: 'default',
  };

  const step1 = applyCaptionOps(
    base,
    [{ op: 'set_look', patch: { font: 'modern', anim: 'rise', dx: 0.15, zoom: 1.25 } }],
    { durationSec: 4 }
  );
  assert.equal(step1.ok, true);
  assert.equal(step1.redundantCount, 0);
  assert.deepEqual(step1.captions.look, {
    font: 'modern',
    anim: 'rise',
    dx: 0.15,
    zoom: 1.25,
  });

  // Resetting basic preserves font & anim
  const step2 = applyCaptionOps(step1.captions, [{ op: 'set_look', reset: ['basic'] }], {
    durationSec: 4,
  });
  assert.equal(step2.ok, true);
  assert.deepEqual(step2.captions.look, {
    font: 'modern',
    anim: 'rise',
  });

  // Setting defaults removes redundant properties; omits look completely when everything matches default
  const step3 = applyCaptionOps(
    step2.captions,
    [{ op: 'set_look', patch: { font: 'standard', anim: 'pop' } }],
    { durationSec: 4 }
  );
  assert.equal(step3.ok, true);
  assert.equal(step3.captions.look, undefined);
});

test('set_look keeps explicit outline: normal on light/yellow boxes and marks redundant edits', () => {
  const withBox = {
    mode: 'words',
    words: [{ t0: 0, t1: 0.5, text: 'Hi' }],
    look: { box: 'yellow', outline: 'normal' },
  };
  assert.deepEqual(cleanCaptionLook(withBox.look), { box: 'yellow', outline: 'normal' });

  const redundant = applyCaptionOps(
    withBox,
    [{ op: 'set_look', patch: { box: 'yellow', outline: 'normal' } }],
    { durationSec: 4 }
  );
  assert.equal(redundant.ok, true);
  assert.equal(redundant.redundantCount, 1);
  assert.equal(redundant.totalCount, 1);
});

test('existing caption ops preserve captions.look and isNoopChange detects look changes', () => {
  const specA = structuredClone(SAMPLE_ORBIT_CUBE);
  specA.captions = {
    mode: 'words',
    words: [
      { t0: 0, t1: 0.4, text: 'Hello' },
      { t0: 0.45, t1: 0.9, text: 'world.' },
    ],
    stylePreset: 'default',
    look: { font: 'clean', anim: 'fade', box: 'dark', rotate: 12 },
  };

  const editedText = applyCaptionOps(
    specA.captions,
    [{ op: 'replace', lineIndex: 0, text: 'Hi there.' }],
    { durationSec: 4 }
  );
  assert.equal(editedText.ok, true);
  assert.deepEqual(editedText.captions.look, specA.captions.look);

  const specB = structuredClone(specA);
  specB.captions.look = { ...specA.captions.look, font: 'modern' };
  assert.equal(isNoopChange({ spec: specA }, { spec: specB }), false);

  // Setting canonical default values is still treated as a no-op against absent look
  const plainA = structuredClone(SAMPLE_ORBIT_CUBE);
  plainA.captions = { mode: 'words', words: [{ t0: 0, t1: 0.5, text: 'Test' }] };
  const plainB = structuredClone(plainA);
  plainB.captions.look = { font: 'standard', anim: 'pop', box: 'none', dx: 0, dy: 0, zoom: 1, rotate: 0 };
  assert.equal(isNoopChange({ spec: plainA }, { spec: plainB }), true);
});
