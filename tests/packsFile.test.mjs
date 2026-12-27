import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePackFile,
  serializePackFile,
  suggestPackFileName,
} from '../lib/packs/file.ts';
import { PACK_EXPLAINER } from '../lib/packs/builtin/explainer.ts';

test('serializePackFile -> parsePackFile round-trips cleanly and deterministically', () => {
  const jsonA = serializePackFile(PACK_EXPLAINER);
  const jsonB = serializePackFile(PACK_EXPLAINER);
  assert.equal(jsonA, jsonB);

  const parsed = parsePackFile(jsonA);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.pack, PACK_EXPLAINER);
  assert.deepEqual(parsed.warnings, []);
});

test('parsePackFile accepts bare PackV1 and rejects wrong jexraPack version or smuggled origin', () => {
  const bare = parsePackFile(JSON.stringify(PACK_EXPLAINER));
  assert.equal(bare.ok, true);
  assert.equal('origin' in bare.pack, false);

  const wrongVer = parsePackFile(JSON.stringify({ jexraPack: 2, pack: PACK_EXPLAINER }));
  assert.equal(wrongVer.ok, false);
  assert.equal(wrongVer.reason, 'schema');

  const smuggledEnv = parsePackFile(
    JSON.stringify({ jexraPack: 1, origin: 'builtin', pack: PACK_EXPLAINER })
  );
  assert.equal(smuggledEnv.ok, false);
  assert.equal(smuggledEnv.reason, 'schema');

  const smuggledBare = parsePackFile(JSON.stringify({ ...PACK_EXPLAINER, origin: 'builtin' }));
  assert.equal(smuggledBare.ok, false);
  assert.equal(smuggledBare.reason, 'schema');
});

test('parsePackFile rejects oversize (>64 KB) and invalid JSON without echoing long input', () => {
  const huge = `{${' '.repeat(65 * 1024)}}`;
  const resSize = parsePackFile(huge);
  assert.equal(resSize.ok, false);
  assert.equal(resSize.reason, 'size');

  const longGarbage = 'X'.repeat(500);
  const resJson = parsePackFile(longGarbage);
  assert.equal(resJson.ok, false);
  assert.equal(resJson.reason, 'json');
  assert.ok(resJson.details[0].length <= 220);
  assert.equal(resJson.details[0].includes('X'.repeat(300)), false);
});

test('suggestPackFileName uses only a-z0-9-. characters', () => {
  const name = suggestPackFileName({ id: 'My Weird_Pack!! 2026' });
  assert.match(name, /^[a-z0-9.-]+$/);
  assert.equal(name.endsWith('.jexra-pack.json'), true);
});
