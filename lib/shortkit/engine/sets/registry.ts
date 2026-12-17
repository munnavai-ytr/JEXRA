import { canyonRailwaySet } from './canyonRailway';
import { pirateDeckSet } from './pirateDeck';
import { townStreetSet } from './townStreet';
import type { SetDef } from './types';

export const SET_LIST: SetDef[] = [
  pirateDeckSet,
  townStreetSet,
  canyonRailwaySet,
];

export const SETS: Record<string, SetDef> = Object.fromEntries(
  SET_LIST.map((s) => [s.id, s])
);

export function getSet(id: string): SetDef {
  const found = SETS[id];
  if (!found) {
    throw new Error(`Unknown set "${id}". Available sets: ${SET_LIST.map((s) => s.id).join(', ')}`);
  }
  return found;
}
