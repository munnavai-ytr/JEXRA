import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_PACKS, BUILTIN_STORED_PACKS } from '../lib/packs/builtinPacks.ts';
import { CORE_KNOWN_MODULE_IDS, lintPack } from '../lib/packs/lint.ts';
import { PackV1Schema, StoredPackSchema } from '../lib/packs/types.ts';

test('all built-in packs have unique IDs and pass schema + lint with 0 errors and 0 warnings', () => {
  assert.ok(BUILTIN_PACKS.length >= 1);
  const seen = new Set();

  for (const stored of BUILTIN_STORED_PACKS) {
    assert.equal(StoredPackSchema.safeParse(stored).success, true);
    assert.equal(stored.origin, 'builtin');
  }

  for (const pack of BUILTIN_PACKS) {
    assert.equal(seen.has(pack.id), false, `duplicate built-in id: ${pack.id}`);
    seen.add(pack.id);

    const parsed = PackV1Schema.safeParse(pack);
    assert.equal(parsed.success, true, `schema failed for ${pack.id}`);

    const lint = lintPack(pack, CORE_KNOWN_MODULE_IDS);
    assert.deepEqual(lint.errors, [], `lint errors for ${pack.id}: ${lint.errors.join('; ')}`);
    assert.deepEqual(lint.warnings, [], `lint warnings for ${pack.id}: ${lint.warnings.join('; ')}`);
  }
});
