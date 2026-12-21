import { describe, expect, test } from 'bun:test';
import {
  BUILTIN_CHARACTER_DEFS,
  hashCharacterVisual,
  parseCharacterDef,
} from '../lib/shortkit/library';

describe('labCharacterSchema', () => {
  test('all 7 builtin CharacterDefs pass strict Zod validation', () => {
    expect(BUILTIN_CHARACTER_DEFS.length).toBe(7);
    for (const def of BUILTIN_CHARACTER_DEFS) {
      const res = parseCharacterDef(def);
      expect(res.ok).toBe(true);
    }
  });

  test('rejects invalid hex color, unknown keys, and out-of-range numbers with readable paths', () => {
    const base = structuredClone(BUILTIN_CHARACTER_DEFS[0]);

    const badColor = structuredClone(base);
    badColor.style.stripeA = 'red';
    const r1 = parseCharacterDef(badColor);
    expect(r1.ok).toBe(false);
    if (!r1.ok) {
      expect(r1.issues.some((i) => i.path === 'style.stripeA')).toBe(true);
    }

    const unknownKey = { ...structuredClone(base), extraField: true };
    const r2 = parseCharacterDef(unknownKey);
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.issues.length).toBeGreaterThan(0);
    }

    const outOfRange = structuredClone(base);
    outOfRange.style.size = 4.2;
    const r3 = parseCharacterDef(outOfRange);
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.issues.some((i) => i.path === 'style.size')).toBe(true);
    }
  });

  test('hashCharacterVisual changes when visual properties change', () => {
    const a = BUILTIN_CHARACTER_DEFS[0];
    const b = {
      ...a,
      style: { ...a.style, stripeA: '#112233' },
    };
    expect(hashCharacterVisual(a)).not.toBe(hashCharacterVisual(b));
    expect(hashCharacterVisual(a)).toBe(hashCharacterVisual(a));
  });
});
