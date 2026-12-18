import test from 'node:test';
import assert from 'node:assert/strict';

import { SETS } from '../lib/shortkit/engine/sets/registry.ts';
import {
  clearWebGLContextsForTest,
  getActiveWebGLContexts,
  registerWebGLContext,
  unregisterWebGLContext,
} from '../lib/shortkit/engine/contextRegistry.ts';
import { LIMITS } from '../lib/shortkit/spec/schema.ts';
import { SAMPLE_SPECS } from '../lib/shortkit/spec/samples.ts';
import {
  applyHourChange,
  applyLineEdit,
  applySetChange,
  applyTitleEdit,
  getCompatibleSetsForSpec,
} from '../lib/story/edit.ts';

test('applyTitleEdit updates immutably and rejects empty or over-length titles', () => {
  const base = SAMPLE_SPECS[0];
  const originalTitle = base.title;

  const emptyRes = applyTitleEdit(base, '   ');
  assert.equal(emptyRes.ok, false);

  const tooLongRes = applyTitleEdit(base, 'A'.repeat(LIMITS.maxTitle + 1));
  assert.equal(tooLongRes.ok, false);

  const okRes = applyTitleEdit(base, '  A Brand New Title  ');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.spec.title, 'A Brand New Title');
  assert.equal(base.title, originalTitle);
  assert.equal(okRes.evaluation.ok, true);
});

test('applyLineEdit updates target shot immutably and rejects invalid inputs', () => {
  const base = SAMPLE_SPECS[0];
  const shotIndex = base.shots.findIndex((s) => Boolean(s.line));
  assert.ok(shotIndex >= 0, 'Sample spec should have at least one spoken line');
  const originalLine = base.shots[shotIndex].line.text;

  assert.equal(applyLineEdit(base, -1, 'Hello').ok, false);
  assert.equal(applyLineEdit(base, 999, 'Hello').ok, false);
  assert.equal(applyLineEdit(base, shotIndex, '   ').ok, false);
  assert.equal(
    applyLineEdit(base, shotIndex, 'B'.repeat(LIMITS.maxLineChars + 1)).ok,
    false
  );

  const silentIndex = base.shots.findIndex((s) => !s.line);
  if (silentIndex >= 0) {
    assert.equal(applyLineEdit(base, silentIndex, 'Hello').ok, false);
  }

  const okRes = applyLineEdit(base, shotIndex, 'Look at that sunny sky!');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.spec.shots[shotIndex].line.text, 'Look at that sunny sky!');
  assert.equal(base.shots[shotIndex].line.text, originalLine);
});

test('applyHourChange enforces set-supported hours without mutating input', () => {
  const base = SAMPLE_SPECS[0];
  const originalHour = base.hour;
  const setDef = SETS[base.setId];
  assert.ok(setDef && setDef.hours.length > 0);

  const invalidRes = applyHourChange(base, 'midnight-invalid');
  assert.equal(invalidRes.ok, false);

  const targetHour = setDef.hours[setDef.hours.length - 1];
  const okRes = applyHourChange(base, targetHour);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.spec.hour, targetHour);
  assert.equal(base.hour, originalHour);
});

test('applySetChange rejects unknown sets and respects anchor compatibility', () => {
  const base = SAMPLE_SPECS[0];
  assert.equal(applySetChange(base, 'nonexistent-set').ok, false);

  const compatible = getCompatibleSetsForSpec(base);
  assert.ok(compatible.includes(base.setId));

  for (const setId of Object.keys(SETS)) {
    const res = applySetChange(base, setId);
    if (compatible.includes(setId)) {
      assert.equal(res.ok, true, `Expected compatible set "${setId}" to succeed`);
      assert.equal(res.spec.setId, setId);
      assert.ok(SETS[setId].hours.includes(res.spec.hour));
    } else {
      assert.equal(res.ok, false, `Expected incompatible set "${setId}" to fail`);
    }
  }
});

test('contextRegistry leaves zero active contexts after unregister on simulated failed start', () => {
  clearWebGLContextsForTest();
  assert.equal(getActiveWebGLContexts().length, 0);

  let ctxId = null;
  try {
    ctxId = registerWebGLContext('story-preview-test');
    assert.equal(getActiveWebGLContexts().length, 1);

    // Second simultaneous context must be rejected
    assert.throws(() => registerWebGLContext('story-export-test'));

    // Simulate setup failure after context registration
    throw new Error('simulated setup failure');
  } catch {
    // teardown path
    unregisterWebGLContext(ctxId);
    ctxId = null;
  }

  assert.equal(getActiveWebGLContexts().length, 0);
  clearWebGLContextsForTest();
});
