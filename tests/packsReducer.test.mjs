import test from 'node:test';
import assert from 'node:assert/strict';
import { packsReducer } from '../lib/packs/reducer.ts';
import { MAX_CUSTOM_PACKS } from '../lib/packs/types.ts';
import { PACK_EXPLAINER, STORED_PACK_EXPLAINER } from '../lib/packs/builtin/explainer.ts';

function makeUserPack(id, rev = 1) {
  return {
    ...PACK_EXPLAINER,
    id,
    rev,
    name: `Pack ${id}`,
  };
}

const NOW = '2026-01-02T00:00:00.000Z';

test('packsReducer supports add, replace with rev bump, bumpRev, remove, and rejects collisions', () => {
  const start = [STORED_PACK_EXPLAINER];

  const added = packsReducer(start, {
    type: 'add',
    pack: makeUserPack('my-pack', 1),
    origin: 'custom',
    nowIso: NOW,
  });
  assert.equal(added.ok, true);
  assert.equal(added.packs.length, 2);

  const dupId = packsReducer(added.packs, {
    type: 'add',
    pack: makeUserPack('my-pack', 1),
    origin: 'imported',
    nowIso: NOW,
  });
  assert.equal(dupId.ok, false);
  assert.equal(dupId.code, 'collision');

  const replaced = packsReducer(added.packs, {
    type: 'replace',
    pack: makeUserPack('my-pack', 1),
    nowIso: NOW,
  });
  assert.equal(replaced.ok, true);
  assert.equal(replaced.changed?.pack.rev, 2);

  const bumped = packsReducer(replaced.packs, {
    type: 'bumpRev',
    id: 'my-pack',
    nowIso: NOW,
  });
  assert.equal(bumped.ok, true);
  assert.equal(bumped.changed?.pack.rev, 3);

  const removed = packsReducer(bumped.packs, {
    type: 'remove',
    id: 'my-pack',
  });
  assert.equal(removed.ok, true);
  assert.equal(removed.packs.length, 1);
});

test('packsReducer protects built-ins from edit/remove but allows duplicate with unique copy ids', () => {
  const start = [STORED_PACK_EXPLAINER];

  const editBuiltin = packsReducer(start, {
    type: 'replace',
    pack: PACK_EXPLAINER,
    nowIso: NOW,
  });
  assert.equal(editBuiltin.ok, false);
  assert.equal(editBuiltin.code, 'builtin');

  const removeBuiltin = packsReducer(start, {
    type: 'remove',
    id: PACK_EXPLAINER.id,
  });
  assert.equal(removeBuiltin.ok, false);
  assert.equal(removeBuiltin.code, 'builtin');

  const d1 = packsReducer(start, { type: 'duplicate', id: PACK_EXPLAINER.id, nowIso: NOW });
  assert.equal(d1.ok, true);
  assert.equal(d1.changed?.origin, 'custom');
  assert.equal(d1.changed?.pack.rev, 1);
  assert.equal(d1.changed?.pack.id, `${PACK_EXPLAINER.id}-copy`);

  const d2 = packsReducer(d1.packs, { type: 'duplicate', id: PACK_EXPLAINER.id, nowIso: NOW });
  assert.equal(d2.ok, true);
  assert.equal(d2.changed?.pack.id, `${PACK_EXPLAINER.id}-copy-2`);
});

test('packsReducer enforces MAX_CUSTOM_PACKS (30) limit for non-builtin packs', () => {
  let list = [STORED_PACK_EXPLAINER];
  for (let i = 0; i < MAX_CUSTOM_PACKS; i += 1) {
    const res = packsReducer(list, {
      type: 'add',
      pack: makeUserPack(`custom-pack-${i}`),
      origin: 'custom',
      nowIso: NOW,
    });
    assert.equal(res.ok, true);
    list = res.packs;
  }

  const over = packsReducer(list, {
    type: 'add',
    pack: makeUserPack('one-too-many'),
    origin: 'custom',
    nowIso: NOW,
  });
  assert.equal(over.ok, false);
  assert.equal(over.code, 'limit');
});
