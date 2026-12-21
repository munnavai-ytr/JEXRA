import {
  clearCustomCharacters,
  listCharacters,
  registerCharacter,
  type CharacterDef,
} from '../shortkit/library';
import {
  deleteStoredCustomCharacter,
  loadStoredCustomCharacters,
  saveStoredCustomCharacter,
} from './db';

export async function hydrateLabCharacters(): Promise<CharacterDef[]> {
  const stored = await loadStoredCustomCharacters();
  clearCustomCharacters();
  for (const raw of stored) {
    registerCharacter(raw);
  }
  return listCharacters();
}

export async function importCustomCharactersToStore(
  defs: readonly CharacterDef[]
): Promise<CharacterDef[]> {
  const added: CharacterDef[] = [];
  for (const def of defs) {
    const res = registerCharacter({ ...def, source: 'custom' });
    if (res.ok) {
      await saveStoredCustomCharacter(res.def);
      added.push(res.def);
    }
  }
  return added;
}

export async function removeCustomCharacterFromStore(id: string): Promise<void> {
  await deleteStoredCustomCharacter(id);
  const { unregisterCharacter } = await import('../shortkit/library');
  unregisterCharacter(id);
}
