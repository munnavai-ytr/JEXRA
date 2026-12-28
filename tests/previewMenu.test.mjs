import test from 'node:test';
import assert from 'node:assert/strict';
import { previewMenuItems } from '../lib/newProject/previewMenu.ts';

test('previewMenuItems returns exact 4 G1 More menu actions', () => {
  const items = previewMenuItems({
    busy: false,
    hasBuildMeta: true,
    sceneCount: 5,
    hasVoice: true,
    captionsOn: true,
    changeCount: 2,
    hasUndo: true,
    lastUndoLabel: 'Redo 1 scene',
  });

  assert.deepEqual(
    items.map((i) => i.id),
    ['fix_mistake', 'edit_plan', 'report', 'new_idea']
  );

  for (const removed of ['edit_voice', 'edit_captions', 'undo_last', 'redo_scene', 'regenerate_all', 'save_style', 'build_report']) {
    assert.equal(items.some((i) => i.id === removed), false);
  }

  for (const item of items) {
    assert.ok(item.label.trim().length > 0);
    assert.ok(item.subtitle.trim().length > 0);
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
