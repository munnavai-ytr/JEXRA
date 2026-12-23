import { registerProp } from '../shortkit/library/props';
import type { PropDef } from '../shortkit/library/props/types';
import { registerWorld } from '../shortkit/library/worlds';
import type { Palette, WorldDef } from '../shortkit/library/worlds/types';
import type { StudioLibrary } from '../shortkit/studio/host';
import {
  listUserPalettes,
  listUserProps,
  listUserWorlds,
  putUserPalette,
  putUserProp,
  putUserWorld,
} from './db';

/**
 * IndexedDB-backed implementation of the engine's StudioLibrary interface.
 * Contains zero imports from lib/ai, lib/film, lib/story, app/, or store/.
 */
export function createLabStudioLibrary(): StudioLibrary {
  return {
    async listWorlds(): Promise<WorldDef[]> {
      return listUserWorlds();
    },
    async saveWorld(world: WorldDef): Promise<void> {
      const registered = registerWorld(world);
      const toStore = registered.ok && registered.world ? registered.world : world;
      await putUserWorld(toStore);
    },
    async listProps(): Promise<PropDef[]> {
      return listUserProps();
    },
    async saveProp(prop: PropDef): Promise<void> {
      const registered = registerProp(prop, 'user');
      const toStore = registered.ok ? registered.prop : prop;
      await putUserProp(toStore);
    },
    async listPalettes(): Promise<Palette[]> {
      return listUserPalettes();
    },
    async savePalette(palette: Palette): Promise<void> {
      await putUserPalette(palette);
    },
  };
}
