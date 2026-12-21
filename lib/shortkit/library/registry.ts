import type { CastMember } from '../engine/cast/cast';
import { BUILTIN_CHARACTER_DEFS } from './builtinCharacters';
import { parseCharacterDef, type CharacterDef, type CharacterIssue } from './character';

const builtinMap = new Map<string, CharacterDef>(
  BUILTIN_CHARACTER_DEFS.map((d) => [d.id, d])
);

const customMap = new Map<string, CharacterDef>();

export type RegisterCharacterResult =
  | { ok: true; def: CharacterDef }
  | { ok: false; reason: 'invalid' | 'builtin_collision' | 'duplicate'; issues: CharacterIssue[] };

export function isBuiltinCharacter(id: string): boolean {
  return builtinMap.has(id);
}

export function listCharacters(opts?: { includeCustom?: boolean }): CharacterDef[] {
  const includeCustom = opts?.includeCustom ?? true;
  if (!includeCustom) {
    return [...BUILTIN_CHARACTER_DEFS];
  }
  return [...BUILTIN_CHARACTER_DEFS, ...customMap.values()];
}

export function getCharacterDef(id: string): CharacterDef | undefined {
  return builtinMap.get(id) ?? customMap.get(id);
}

export function registerCharacter(raw: CharacterDef | unknown): RegisterCharacterResult {
  const parsed = parseCharacterDef(raw);
  if (!parsed.ok) {
    return { ok: false, reason: 'invalid', issues: parsed.issues };
  }
  const def: CharacterDef = { ...parsed.def, source: 'custom' };
  if (builtinMap.has(def.id)) {
    return {
      ok: false,
      reason: 'builtin_collision',
      issues: [{ path: 'id', message: `Character id "${def.id}" collides with a built-in character.` }],
    };
  }
  if (customMap.has(def.id)) {
    return {
      ok: false,
      reason: 'duplicate',
      issues: [{ path: 'id', message: `Custom character id "${def.id}" is already registered.` }],
    };
  }
  customMap.set(def.id, def);
  return { ok: true, def };
}

export function unregisterCharacter(id: string): boolean {
  if (builtinMap.has(id)) return false;
  return customMap.delete(id);
}

export function clearCustomCharacters(): void {
  customMap.clear();
}

export function toCastMember(def: CharacterDef): CastMember {
  return {
    id: def.id,
    style: def.style,
    face: def.face,
  };
}
