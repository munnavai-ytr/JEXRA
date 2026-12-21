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

export async function hydrateLabAnimations() {
  const { clearCustomAnimClips, listAnimClips, registerAnimClip } = await import(
    '../shortkit/library/animations'
  );
  const { loadStoredCustomAnims } = await import('./db');
  const stored = await loadStoredCustomAnims();
  clearCustomAnimClips();
  for (const raw of stored) {
    registerAnimClip(raw);
  }
  return listAnimClips();
}

export async function importCustomAnimClipsToStore(
  clips: readonly import('../shortkit/library/animations').AnimClipDef[]
) {
  const { registerAnimClip } = await import('../shortkit/library/animations');
  const { saveStoredCustomAnim } = await import('./db');
  const added: import('../shortkit/library/animations').AnimClipDef[] = [];
  for (const clip of clips) {
    const res = registerAnimClip({ ...clip, source: 'custom' });
    if (res.ok) {
      await saveStoredCustomAnim(res.clip);
      added.push(res.clip);
    }
  }
  return added;
}

export async function removeCustomAnimClipFromStore(id: string): Promise<void> {
  const { deleteStoredCustomAnim } = await import('./db');
  await deleteStoredCustomAnim(id);
  const { unregisterAnimClip } = await import('../shortkit/library/animations');
  unregisterAnimClip(id);
}
