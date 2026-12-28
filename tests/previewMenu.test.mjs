import test from 'node:test';
import assert from 'node:assert/strict';
import { previewMenuItems } from '../lib/newProject/previewMenu.ts';

test('previewMenuItems returns final F9a actions without removed items', () => {
  const items = previewMenuItems({
    busy: false,
    hasBuildMeta: true,
    sceneCount: 5,
    hasVoice: true,
    captionsOn: true,
    changeCount: 2,
  });

  assert.deepEqual(
    items.map((i) => i.id),
    [
      'fix_mistake',
      'edit_voice',
      'edit_captions',
      'edit_plan',
      'report',
      'new_idea',
    ]
  );

  for (const removed of ['redo_scene', 'regenerate_all', 'save_style', 'build_report', 'voice_settings']) {
    assert.equal(items.some((i) => i.id === removed), false);
  }

  for (const item of items) {
    assert.ok(item.label.trim().length > 0);
    assert.ok(item.summary.trim().length > 0);
    assert.ok(item.costLine.trim().length > 0);
    assert.ok(item.confirmLabel.trim().length > 0);
    assert.equal(item.enabled, true);
    assert.equal(item.visible, true);
  }
});

test('previewMenuItems disables editing actions while busy but keeps report enabled', () => {
  const items = previewMenuItems({
    busy: true,
    hasBuildMeta: false,
    sceneCount: 3,
  });

  const report = items.find((i) => i.id === 'report');
  assert.ok(report);
  assert.equal(report.visible, true);
  assert.equal(report.enabled, true);

  for (const item of items) {
    if (item.id === 'report') continue;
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
