import test from 'node:test';
import assert from 'node:assert/strict';
import { previewMenuItems } from '../lib/newProject/previewMenu.ts';

test('previewMenuItems returns all 7 expected actions with uniform summaries and cost lines', () => {
  const items = previewMenuItems({
    busy: false,
    hasBuildMeta: true,
    sceneCount: 5,
    activeModel: 'gemini-2.5-flash',
    callsUsed: 6,
    fallbackCount: 1,
    hasVoice: true,
  });

  assert.deepEqual(
    items.map((i) => i.id),
    [
      'edit_plan',
      'redo_scene',
      'regenerate_all',
      'voice_settings',
      'save_style',
      'build_report',
      'new_idea',
    ]
  );

  for (const item of items) {
    assert.ok(item.label.trim().length > 0);
    assert.ok(item.summary.trim().length > 0);
    assert.ok(item.costLine.trim().length > 0);
    assert.ok(item.confirmLabel.trim().length > 0);
    assert.equal(item.enabled, true);
    assert.equal(item.visible, true);
  }
});

test('previewMenuItems disables actions while busy and hides build_report when absent', () => {
  const items = previewMenuItems({
    busy: true,
    hasBuildMeta: false,
    sceneCount: 3,
  });

  const report = items.find((i) => i.id === 'build_report');
  assert.ok(report);
  assert.equal(report.visible, false);
  assert.equal(report.enabled, false);

  for (const item of items) {
    assert.equal(item.enabled, false);
  }
});

test('previewMenuItems includes undo_last at top only when hasUndo is true', () => {
  const withUndo = previewMenuItems({
    busy: false,
    hasBuildMeta: false,
    sceneCount: 3,
    hasUndo: true,
    lastUndoLabel: 'Redo 1 scene',
  });
  assert.equal(withUndo[0]?.id, 'undo_last');
  assert.match(withUndo[0]?.subtitle ?? '', /Redo 1 scene/);
  assert.match(withUndo[0]?.costLine ?? '', /free/i);
});
