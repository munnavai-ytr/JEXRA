import {
  CAPTAIN,
  CHILD,
  DECKHAND,
  DETECTIVE,
  ELDER,
  MECHANIC,
  MERCHANT,
  type CastMember,
} from '../engine/cast/cast';
import { CAST_BLURBS } from '../spec/catalog';
import { CHARACTER_DEF_VERSION, type BodyPreset, type CharacterDef } from './character';

interface BuiltinMeta {
  name: string;
  body: BodyPreset;
  tags: string[];
}

const META: Record<string, BuiltinMeta> = {
  captain: { name: 'Captain', body: 'wide', tags: ['pirate', 'official', 'hero'] },
  deckhand: { name: 'Deckhand', body: 'average', tags: ['pirate', 'worker', 'comic'] },
  merchant: { name: 'Merchant', body: 'wide', tags: ['worker', 'comic'] },
  mechanic: { name: 'Mechanic', body: 'average', tags: ['worker', 'hero'] },
  detective: { name: 'Detective', body: 'tall', tags: ['official', 'hero'] },
  child: { name: 'Child', body: 'kid', tags: ['kid', 'hero'] },
  elder: { name: 'Elder', body: 'elder', tags: ['elder'] },
};

function wrapBuiltin(member: CastMember): CharacterDef {
  const meta = META[member.id];
  if (!meta) {
    throw new Error(`Missing builtin character metadata for "${member.id}".`);
  }
  return {
    version: CHARACTER_DEF_VERSION,
    id: member.id,
    name: meta.name,
    blurb: CAST_BLURBS[member.id] ?? member.id,
    tags: [...meta.tags],
    body: meta.body,
    // Derived by reference so existing cast data is never duplicated or mutated.
    style: member.style,
    face: member.face,
    source: 'builtin',
  };
}

export const BUILTIN_CHARACTER_DEFS: readonly CharacterDef[] = [
  wrapBuiltin(CAPTAIN),
  wrapBuiltin(DECKHAND),
  wrapBuiltin(MERCHANT),
  wrapBuiltin(MECHANIC),
  wrapBuiltin(DETECTIVE),
  wrapBuiltin(CHILD),
  wrapBuiltin(ELDER),
];
