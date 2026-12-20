import test from 'node:test';
import assert from 'node:assert/strict';

import { buildSceneCast } from '../lib/film/plan/cast.ts';

function char(id, name, role, lookId, mentions) {
  return {
    id,
    name,
    role,
    summary: '',
    ageHint: 'adult',
    lookId,
    lookLocked: false,
    mentions,
    sceneIds: ['sc1'],
    origin: 'ai',
    inScript: true,
  };
}

test('buildSceneCast prioritizes main then mentions, caps at 3, and reports dropped names', () => {
  const chars = [
    char('c1', 'SupA', 'supporting', 'merchant', 10),
    char('c2', 'MainLow', 'main', 'captain', 1),
    char('c3', 'MainHigh', 'main', 'detective', 5),
    char('c4', 'SupB', 'supporting', 'mechanic', 2),
  ];
  const scene = {
    id: 'sc1',
    title: 'Harbor',
    start: 0,
    end: 10,
    sentenceIds: ['s1'],
    setId: 'pirate-deck',
    hour: 'afternoon',
    characterIds: ['c1', 'c2', 'c3', 'c4'],
    extras: [{ label: 'Sailors', count: 3 }],
  };

  const { cast, dropped } = buildSceneCast(scene, chars, [scene], 0);
  assert.equal(cast.length, 3);
  assert.deepEqual(cast.map((c) => c.localId), ['a', 'b', 'c']);
  assert.equal(cast[0].characterId, 'c3'); // main with higher mentions first
  assert.equal(cast[1].characterId, 'c2'); // second main
  assert.equal(cast[2].characterId, 'c1'); // highest-mention supporting
  assert.deepEqual(dropped, ['SupB']);
});

test('buildSceneCast fills free slots with up to 2 extras using unused looks rotated by sceneIndex', () => {
  const chars = [char('c1', 'Rina', 'main', 'captain', 4)];
  const sc0 = {
    id: 'sc0',
    title: 'Street A',
    start: 0,
    end: 10,
    sentenceIds: ['s1'],
    setId: 'town-street',
    hour: 'afternoon',
    characterIds: ['c1'],
    extras: [{ label: 'Crowd', count: 5 }],
  };
  const sc1 = { ...sc0, id: 'sc1', title: 'Street B' };

  const res0 = buildSceneCast(sc0, chars, [sc0, sc1], 0);
  const res1 = buildSceneCast(sc1, chars, [sc0, sc1], 1);

  assert.equal(res0.cast.length, 3); // 1 named + 2 extras max
  assert.equal(res0.cast[0].localId, 'a');
  assert.equal(res0.cast[1].localId, 'x1');
  assert.equal(res0.cast[1].extra, true);
  assert.equal(res0.cast[1].characterId, null);
  assert.notEqual(res0.cast[1].castId, 'captain');
  assert.notEqual(res0.cast[2].castId, 'captain');
  assert.notEqual(res0.cast[1].castId, res0.cast[2].castId);

  // Rotation across scenes changes the first extra look
  assert.notEqual(res0.cast[1].castId, res1.cast[1].castId);
});

test('buildSceneCast always returns at least 1 slot even when scene.characterIds is empty', () => {
  const chars = [char('c1', 'Hero', 'main', 'deckhand', 2)];
  const scene = {
    id: 'sc1',
    title: 'Empty',
    start: 0,
    end: 6,
    sentenceIds: ['s1'],
    setId: 'canyon-railway',
    hour: 'dawn',
    characterIds: [],
    extras: [],
  };

  const { cast } = buildSceneCast(scene, chars, [scene], 0);
  assert.equal(cast.length, 1);
  assert.equal(cast[0].characterId, 'c1');
  assert.equal(cast[0].localId, 'a');
});
