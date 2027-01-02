import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePlanJson } from '../lib/engine/plan/index.ts';

test('parsePlanJson handles direct JSON', () => {
  const res = parsePlanJson('{"v":1,"title":"Test"}');
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, { v: 1, title: 'Test' });
});

test('parsePlanJson handles markdown code fences', () => {
  const res = parsePlanJson('Sure! Here is your plan:\n```json\n{"v":1,"title":"Fenced"}\n```\nEnjoy.');
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, { v: 1, title: 'Fenced' });
});

test('parsePlanJson handles prose-wrapped JSON and trailing commas', () => {
  const res = parsePlanJson('Plan output -> {"v":1,"beats":[{"id":"b1",},],} <- done');
  assert.equal(res.ok, true);
  assert.equal(res.value.v, 1);
  assert.equal(res.value.beats.length, 1);
});

test('parsePlanJson fails cleanly on empty or invalid text', () => {
  assert.equal(parsePlanJson('').ok, false);
  assert.equal(parsePlanJson('not json at all').ok, false);
  assert.equal(parsePlanJson('{unclosed').ok, false);
});
