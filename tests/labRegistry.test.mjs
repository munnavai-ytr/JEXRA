import { beforeEach, describe, expect, test } from 'bun:test';
import {
  BUILTIN_CHARACTER_DEFS,
  clearCustomCharacters,
  getCharacterDef,
  listCharacters,
  registerCharacter,
  unregisterCharacter,
} from '../lib/shortkit/library';

describe('labRegistry', () => {
  beforeEach(() => {
    clearCustomCharacters();
  });

  test('protects builtin characters from collision or removal', () => {
    const collision = registerCharacter({
      ...structuredClone(BUILTIN_CHARACTER_DEFS[0]),
      source: 'custom',
    });
    expect(collision.ok).toBe(false);
    if (!collision.ok) expect(collision.reason).toBe('builtin_collision');
    expect(unregisterCharacter('captain')).toBe(false);
    expect(getCharacterDef('captain')).toBeDefined();
  });

  test('registers custom character, rejects duplicate id, and unregisters cleanly', () => {
    const custom = {
      ...structuredClone(BUILTIN_CHARACTER_DEFS[1]),
      id: 'dock_worker',
      name: 'Dock Worker',
      source: 'custom',
    };
    const r1 = registerCharacter(custom);
    expect(r1.ok).toBe(true);
    expect(listCharacters().length).toBe(BUILTIN_CHARACTER_DEFS.length + 1);

    const r2 = registerCharacter(custom);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toBe('duplicate');

    expect(unregisterCharacter('dock_worker')).toBe(true);
    expect(listCharacters().length).toBe(BUILTIN_CHARACTER_DEFS.length);
  });
});
