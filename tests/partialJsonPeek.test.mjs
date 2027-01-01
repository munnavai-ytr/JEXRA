import test from 'node:test';
import assert from 'node:assert/strict';
import {
  humanizePeekedId,
  MAX_PEEK_SCAN_CHARS,
  peekIdList,
  peekStringField,
} from '../lib/edit/partialJsonPeek.ts';

test('peekStringField extracts complete and partial top-level string fields safely', () => {
  assert.equal(
    peekStringField('{"action":"amend","understanding":"Make the car red and add trees', 'understanding'),
    'Make the car red and add trees'
  );
  assert.equal(
    peekStringField('{"summary":"Line 1\\nLine \\"two\\" \\u0041","notes":"done"}', 'summary'),
    'Line 1 Line "two" A'
  );
  // Truncated escape at end does not throw or leak half-escape
  assert.equal(
    peekStringField('{"understanding":"hello\\', 'understanding'),
    'hello'
  );
  assert.equal(
    peekStringField('{"understanding":"hello\\u00', 'understanding'),
    'hello'
  );
  // Nested keys with the same name do not match top-level lookup
  assert.equal(
    peekStringField('{"nested":{"notes":"wrong"},"notes":"right"}', 'notes'),
    'right'
  );
});

test('peekIdList extracts string arrays and top-level object ids without nested child ids', () => {
  const partialAmend = JSON.stringify({
    beatId: 'b1',
    add: [
      {
        id: 'palm_tree',
        module: 'group',
        children: [{ id: 'nested_leaf', module: 'shape' }],
      },
      {
        id: 'redCar',
        module: 'group',
      },
    ],
    remove: ['old_lamp', 'box_2', 'old_lamp'],
  });

  assert.deepEqual(peekIdList(partialAmend, 'add'), ['palm_tree', 'redCar']);
  assert.deepEqual(peekIdList(partialAmend, 'remove'), ['old_lamp', 'box_2']);

  // Partial truncated array still yields completed ids
  const truncated = '{"add":[{"id":"hero_ship","module":"group"},{"id":"partial_it';
  assert.deepEqual(peekIdList(truncated, 'add'), ['hero_ship']);
});

test('peek helpers honor 8000-char scan cap and survive malformed fuzz input', () => {
  assert.equal(MAX_PEEK_SCAN_CHARS, 8000);
  const lateKey = `{${' '.repeat(MAX_PEEK_SCAN_CHARS + 20)}"notes":"too far"}`;
  assert.equal(peekStringField(lateKey, 'notes'), undefined);

  const fuzz = ['{', '"""""', '[[[[[[[[', '{"add":[{', 'null', '}}}{{{"add":123', '\\"\\uZZZZ'];
  for (const input of fuzz) {
    assert.doesNotThrow(() => peekStringField(input, 'understanding'));
    assert.doesNotThrow(() => peekIdList(input, 'add'));
  }

  assert.equal(humanizePeekedId('red_sports_car'), 'red sports car');
  assert.equal(humanizePeekedId('heroLamp-2'), 'hero Lamp 2');
});
