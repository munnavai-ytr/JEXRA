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

export async function hydrateLabProps() {
  const { clearCustomProps, listProps, registerProp } = await import(
    '../shortkit/library/props'
  );
  const { listUserProps } = await import('./db');
  const stored = await listUserProps();
  clearCustomProps();
  for (const raw of stored) {
    registerProp(raw, 'user');
  }
  return listProps();
}

export async function importUserPropsToStore(
  props: readonly import('../shortkit/library/props/types').PropDef[]
) {
  const { registerProp } = await import('../shortkit/library/props');
  const { putUserProp } = await import('./db');
  const added: import('../shortkit/library/props/types').PropDef[] = [];
  for (const def of props) {
    const res = registerProp({ ...def, source: 'user' }, 'user');
    if (res.ok) {
      await putUserProp(res.prop);
      added.push(res.prop);
    }
  }
  return added;
}

export async function removeUserPropFromStore(id: string): Promise<void> {
  const { deleteUserProp } = await import('./db');
  await deleteUserProp(id);
  const { unregisterProp } = await import('../shortkit/library/props');
  unregisterProp(id);
}

export async function hydrateLabWorlds() {
  const { clearCustomWorlds, listWorlds, registerWorld } = await import(
    '../shortkit/library/worlds'
  );
  const { listUserWorlds } = await import('./db');
  const stored = await listUserWorlds();
  clearCustomWorlds();
  for (const raw of stored) {
    registerWorld(raw);
  }
  return listWorlds();
}

export async function importUserWorldsToStore(
  worlds: readonly import('../shortkit/library/worlds/types').WorldDef[]
) {
  const { registerWorld } = await import('../shortkit/library/worlds');
  const { putUserWorld } = await import('./db');
  const added: import('../shortkit/library/worlds/types').WorldDef[] = [];
  for (const def of worlds) {
    const res = registerWorld({ ...def, source: 'user' });
    if (res.ok && res.world) {
      await putUserWorld(res.world);
      added.push(res.world);
    }
  }
  return added;
}

export async function removeUserWorldFromStore(id: string): Promise<void> {
  const { deleteUserWorld } = await import('./db');
  await deleteUserWorld(id);
  const { unregisterWorld } = await import('../shortkit/library/worlds');
  unregisterWorld(id);
}
