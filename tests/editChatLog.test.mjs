import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CHAT_BYTES,
  MAX_CHAT_ITEMS,
  MAX_CHAT_TEXT_CHARS,
  appendItem,
  chatStorageKey,
  markLatestAppliedUndoable,
  parseLog,
  serializeLog,
  supersedePendingProposals,
  trimLog,
  updateItem,
} from '../lib/edit/chatLog.ts';
import { utf8ByteLength } from '../lib/edit/history.ts';

test('chatStorageKey builds versioned project key with draft fallback', () => {
  assert.equal(chatStorageKey('proj_123'), 'jexra:editChat:v1:proj_123');
  assert.equal(chatStorageKey('   '), 'jexra:editChat:v1:draft');
  assert.equal(chatStorageKey(''), 'jexra:editChat:v1:draft');
});

test('appendItem caps text at 500 chars and updateItem updates matching entry cleanly', () => {
  const longText = 'a'.repeat(650);
  let log = appendItem([], {
    id: 'u1',
    ts: 100,
    role: 'user',
    text: longText,
  });
  assert.equal(log.length, 1);
  assert.equal(log[0].role, 'user');
  if (log[0].role === 'user') {
    assert.equal(log[0].text.length, MAX_CHAT_TEXT_CHARS);
  }

  log = appendItem(log, {
    id: 'p1',
    ts: 200,
    role: 'ai',
    kind: 'proposal',
    title: 'Night sky',
    summary: 'Make scene 3 night',
    costLine: 'No rebuild · free · free',
    warnings: [],
    status: 'pending',
  });
  assert.equal(log.length, 2);

  log = updateItem(log, 'p1', { status: 'applied', undoable: true });
  const p1 = log.find((item) => item.id === 'p1');
  assert.ok(p1 && p1.role === 'ai' && p1.kind === 'proposal');
  assert.equal(p1.status, 'applied');
  assert.equal(p1.undoable, true);
});

test('trimLog enforces newest 60 items and <= 20 KB UTF-8 byte cap', () => {
  let log = [];
  for (let i = 0; i < 90; i += 1) {
    log = appendItem(log, {
      id: `m_${i}`,
      ts: i,
      role: 'user',
      text: `Message number ${i}`,
    });
  }
  assert.equal(log.length, MAX_CHAT_ITEMS);
  assert.equal(log[0].id, 'm_30');
  assert.equal(log[log.length - 1].id, 'm_89');

  // Now push 60 heavy messages (~480 chars each -> > 28 KB total) to test byte trimming
  const heavy = [];
  for (let i = 0; i < 60; i += 1) {
    heavy.push({
      id: `h_${i}`,
      ts: i,
      role: 'ai',
      kind: 'text',
      text: `${i}: ` + 'é'.repeat(240), // 240 chars * 2 UTF-8 bytes ~= 480 bytes + JSON wrapper
    });
  }
  const trimmed = trimLog(heavy);
  assert.ok(trimmed.length < 60, 'expected oldest items dropped to fit 20 KB cap');
  assert.ok(trimmed.length > 10);
  assert.ok(utf8ByteLength(JSON.stringify(trimmed)) <= MAX_CHAT_BYTES);
  assert.equal(trimmed[trimmed.length - 1].id, 'h_59');
});

test('serializeLog / parseLog round-trips cleanly and recovers safely from corrupt or unknown data', () => {
  const original = [
    { id: '1', ts: 10, role: 'user', text: 'Camera closer' },
    {
      id: '2',
      ts: 20,
      role: 'ai',
      kind: 'proposal',
      title: 'Zoom camera',
      summary: 'Zoom in on hero',
      costLine: '0 AI calls · free',
      warnings: ['Check crop on scene 1'],
      steps: ['Move camera forward'],
      status: 'applied',
      undoable: true,
    },
    { id: '3', ts: 30, role: 'ai', kind: 'notice', tone: 'info', text: 'Saved locally' },
  ];

  const json = serializeLog(original);
  const parsed = parseLog(json);
  assert.deepEqual(parsed, original);

  // Corrupt JSON -> empty log, never throws
  assert.deepEqual(parseLog('{not-valid-json'), []);
  assert.deepEqual(parseLog('null'), []);
  assert.deepEqual(parseLog('{"a":1}'), []);
  assert.deepEqual(parseLog(undefined), []);

  // Array with unknown / invalid items -> keeps only valid ones, caps long text
  const mixedRaw = JSON.stringify([
    { id: 'ok1', ts: 1, role: 'user', text: 'x'.repeat(700) },
    { id: 'bad_role', ts: 2, role: 'system', text: 'drop me' },
    { id: 'bad_kind', ts: 3, role: 'ai', kind: 'future_widget', text: 'drop me' },
    { id: 'ok2', ts: 4, role: 'ai', kind: 'text', text: 'Valid reply' },
    'stray string',
  ]);
  const cleaned = parseLog(mixedRaw);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].id, 'ok1');
  if (cleaned[0].role === 'user') {
    assert.equal(cleaned[0].text.length, MAX_CHAT_TEXT_CHARS);
  }
  assert.equal(cleaned[1].id, 'ok2');
});

test('supersedePendingProposals marks only pending proposals superseded', () => {
  const items = [
    {
      id: 'p1',
      ts: 1,
      role: 'ai',
      kind: 'proposal',
      title: 'A',
      summary: 'A',
      costLine: 'free',
      warnings: [],
      status: 'applied',
      undoable: true,
    },
    {
      id: 'p2',
      ts: 2,
      role: 'ai',
      kind: 'proposal',
      title: 'B',
      summary: 'B',
      costLine: 'free',
      warnings: [],
      status: 'pending',
    },
  ];

  const next = supersedePendingProposals(items);
  assert.equal(next[0].role === 'ai' && next[0].kind === 'proposal' && next[0].status, 'applied');
  assert.equal(next[1].role === 'ai' && next[1].kind === 'proposal' && next[1].status, 'superseded');
});

test('markLatestAppliedUndoable keeps Undo only on the most recent applied proposal', () => {
  const items = [
    {
      id: 'p1',
      ts: 1,
      role: 'ai',
      kind: 'proposal',
      title: 'First',
      summary: 'First',
      costLine: 'free',
      warnings: [],
      status: 'applied',
      undoable: true,
    },
    {
      id: 'p2',
      ts: 2,
      role: 'ai',
      kind: 'proposal',
      title: 'Cancelled',
      summary: 'Cancelled',
      costLine: 'free',
      warnings: [],
      status: 'cancelled',
    },
    {
      id: 'p3',
      ts: 3,
      role: 'ai',
      kind: 'proposal',
      title: 'Second',
      summary: 'Second',
      costLine: 'free',
      warnings: [],
      status: 'applied',
      undoable: false,
    },
  ];

  const withUndo = markLatestAppliedUndoable(items, true);
  assert.equal(withUndo[0].undoable, undefined);
  assert.equal(withUndo[2].undoable, true);

  const withoutUndo = markLatestAppliedUndoable(withUndo, false);
  assert.equal(withoutUndo[0].undoable, undefined);
  assert.equal(withoutUndo[2].undoable, undefined);
});
