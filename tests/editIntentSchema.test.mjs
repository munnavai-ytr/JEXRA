import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EDIT_LIMITS,
  EditIntentSchema,
  validateEditIntentIds,
} from '../lib/edit/types.ts';

test('EditIntentSchema accepts every allowed action shape and rejects malformed fields', () => {
  const valid = EditIntentSchema.safeParse({
    action: 'redo_scenes',
    sceneIds: ['b2'],
    instruction: 'Closer camera tracking shot',
    summary: 'Rebuild scene 2 with a closer camera shot',
  });
  assert.equal(valid.success, true);

  const validVoice = EditIntentSchema.safeParse({
    action: 'voice_settings',
    sceneIds: [],
    instruction: 'Speed up the voice slightly',
    voice: { speed: 1.1, regenerate: true },
    summary: 'Speed up AI voice to 1.1x',
  });
  assert.equal(validVoice.success, true);

  const badSpeed = EditIntentSchema.safeParse({
    action: 'voice_settings',
    sceneIds: [],
    instruction: 'Way too fast',
    voice: { speed: 2.5, regenerate: true },
    summary: 'Speed up voice',
  });
  assert.equal(badSpeed.success, false);

  const extraKey = EditIntentSchema.safeParse({
    action: 'global_look',
    sceneIds: ['b1'],
    instruction: 'Brighter studio light',
    summary: 'Make all scenes brighter',
    unknownField: 'nope',
  });
  assert.equal(extraKey.success, false);

  const tooManyScenes = EditIntentSchema.safeParse({
    action: 'redo_scenes',
    sceneIds: Array.from({ length: EDIT_LIMITS.maxSceneIds + 1 }, (_, i) => `b${i + 1}`),
    instruction: 'Redo',
    summary: 'Too many scenes',
  });
  assert.equal(tooManyScenes.success, false);
});

test('validateEditIntentIds enforces real beat ids and action-required fields', () => {
  const validIds = new Set(['b1', 'b2', 'b3']);

  assert.deepEqual(
    validateEditIntentIds(
      {
        action: 'redo_scenes',
        sceneIds: ['b2'],
        instruction: 'More orbit',
        summary: 'Rebuild scene 2',
      },
      validIds
    ),
    []
  );

  const badScene = validateEditIntentIds(
    {
      action: 'redo_scenes',
      sceneIds: ['b99'],
      instruction: 'More orbit',
      summary: 'Rebuild unknown scene',
    },
    validIds
  );
  assert.equal(badScene.length, 1);

  const badNarration = validateEditIntentIds(
    {
      action: 'rewrite_narration',
      sceneIds: ['b1'],
      instruction: 'Shorten hook',
      narration: [{ beatId: 'missing', text: 'Quick hook!' }],
      summary: 'Shorten line 1',
    },
    validIds
  );
  assert.equal(badNarration.length, 1);

  const emptyClarify = validateEditIntentIds(
    {
      action: 'clarify',
      sceneIds: [],
      instruction: '',
      question: '   ',
      summary: 'Ask question',
    },
    validIds
  );
  assert.equal(emptyClarify.length, 1);

  const validCaptionEdit = EditIntentSchema.safeParse({
    action: 'caption_edit',
    sceneIds: ['b1'],
    instruction: 'Fix typo in line 1',
    captions: [{ op: 'replace', lineIndex: 0, text: 'Corrected line.' }],
    summary: 'Fix caption wording on line 1',
  });
  assert.equal(validCaptionEdit.success, true);

  const tooManyOps = EditIntentSchema.safeParse({
    action: 'caption_add',
    sceneIds: [],
    instruction: 'Add captions',
    captions: Array.from({ length: EDIT_LIMITS.maxCaptionOps + 1 }, (_, i) => ({
      op: 'add',
      t0: i,
      t1: i + 0.8,
      text: 'Hi',
    })),
    summary: 'Too many caption ops',
  });
  assert.equal(tooManyOps.success, false);

  const missingOps = validateEditIntentIds(
    {
      action: 'caption_edit',
      sceneIds: [],
      instruction: 'Edit caption',
      summary: 'Edit caption',
    },
    validIds
  );
  assert.equal(missingOps.length, 1);

  const validStylePatch = EditIntentSchema.safeParse({
    action: 'caption_edit',
    sceneIds: [],
    instruction: 'Make captions bigger and yellow',
    captions: [{ op: 'style', style: { sizeDelta: 1, color: 'yellow' } }],
    summary: 'Make captions bigger and yellow',
  });
  assert.equal(validStylePatch.success, true);

  const badStylePatch = EditIntentSchema.safeParse({
    action: 'caption_edit',
    sceneIds: [],
    instruction: 'Huge rainbow captions',
    captions: [{ op: 'style', style: { color: 'rainbow' } }],
    summary: 'Invalid caption style',
  });
  assert.equal(badStylePatch.success, false);

  const validPatchSpec = EditIntentSchema.safeParse({
    action: 'patch_spec',
    sceneIds: ['b2'],
    instruction: 'Make hero box red',
    ops: [{ op: 'set_color', sceneId: 'b2', target: 'node', nodeId: 'hero', color: '#ef4444' }],
    summary: 'Make hero box red',
  });
  assert.equal(validPatchSpec.success, true);

  assert.equal(
    validateEditIntentIds(
      {
        action: 'patch_spec',
        sceneIds: ['b2'],
        instruction: 'No ops',
        summary: 'Missing ops',
      },
      validIds
    ).length,
    1
  );

  assert.deepEqual(
    validateEditIntentIds(
      {
        action: 'patch_spec',
        sceneIds: [],
        instruction: 'Make scene 1 night',
        ops: [{ op: 'set_light', sceneId: 's1', mood: 'night' }],
        summary: 'Set scene 1 to night',
      },
      validIds,
      new Set(['s1', 's2'])
    ),
    []
  );
});
