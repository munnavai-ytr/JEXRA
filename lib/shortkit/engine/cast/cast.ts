import type { Style3 } from '../../kit/character/build';
import type { Face } from '../../kit/character/skeleton';
import {
  CAPTAIN as EXAMPLE_CAPTAIN,
  DECKHAND as EXAMPLE_DECKHAND,
  DECKHAND_GRIN as EXAMPLE_DECKHAND_GRIN,
  type CastMember as KitCastMember,
} from '../../examples/pirate_ship/cast';

export type CastMember = KitCastMember;

export const CAPTAIN: CastMember = EXAMPLE_CAPTAIN;
export const DECKHAND: CastMember = EXAMPLE_DECKHAND;
export const DECKHAND_GRIN: Face = EXAMPLE_DECKHAND_GRIN;

const WARM_SKIN = '#FBEEDB';
const WARM_SHADE: [number, number, number] = [0.84, 0.79, 0.92];
const CREAM = '#F7EFE1';

/**
 * MERCHANT: olive tunic with cream market apron (`panel`), brass belt, straw sun hat
 * (closest brimmed hat in `hats.ts` since flat caps do not exist in `Hat`), mustache, warm smile.
 */
export const MERCHANT: CastMember = {
  id: 'merchant',
  style: {
    stripeA: '#3F6A52',
    stripeB: CREAM,
    bandana: '#D47B2C',
    dots: CREAM,
    skin: WARM_SKIN,
    skinShade: WARM_SHADE,
    width: 1.12,
    clothes: [
      { t: 'plain', color: '#3F6A52' },
      { t: 'panel', s0: 0.14, s1: 1.04, a: 0.85, color: CREAM },
      { t: 'band', s0: 0.36, s1: 0.48, color: '#C78836' },
      { t: 'buttons', ang: 0, s0: 0.72, s1: 0.96, n: 2, r: 0.036, color: '#C78836' },
    ],
    hat: { t: 'straw', color: '#E8C56E', band: '#2B533E' },
    hair: { color: '#4B3227', theta: 0.8 },
    mark: { t: 'mustache' },
  },
  face: {
    eyes: 'arc',
    mouth: 'smile',
    brows: { ang: 0.08, height: 0.03 },
    eyesY: 0.025,
  },
};

/**
 * MECHANIC: denim overalls over amber shirt (`clothes`), orange polka-dot bandana (`hat: undefined`),
 * spiky dark hair beneath, cheek `scar` mark (closest mark to grease smudge in `paint.ts` `Mark`).
 */
export const MECHANIC: CastMember = {
  id: 'mechanic',
  style: {
    stripeA: '#2F4D7D',
    stripeB: '#E99C43',
    bandana: '#E05B2C',
    dots: '#FCE8D5',
    skin: '#F5DFC9',
    skinShade: [0.8, 0.74, 0.88],
    width: 1.04,
    clothes: [
      { t: 'plain', color: '#E99C43' },
      { t: 'band', s0: 0.0, s1: 0.56, color: '#2F4D7D' },
      { t: 'panel', s0: 0.48, s1: 0.96, a: 0.58, color: '#385A90' },
      { t: 'buttons', ang: 0.32, s0: 0.84, s1: 0.84, n: 1, r: 0.042, color: '#F2B92E' },
      { t: 'buttons', ang: -0.32, s0: 0.84, s1: 0.84, n: 1, r: 0.042, color: '#F2B92E' },
    ],
    hair: { color: '#242026', theta: 0.96, spikes: 7, amp: 0.08 },
    mark: { t: 'scar', side: 1 },
  },
  face: {
    eyes: 'O',
    mouth: 'smirk',
    mouthTilt: 0.1,
    brows: { ang: -0.1, height: 0.01 },
    eyesY: 0.02,
  },
};

/**
 * DETECTIVE: long camel trench coat + open `coatTail`, charcoal `tricorn` hat
 * (closest brimmed hat in `hats.ts` since bowler/fedora do not exist in `Hat`), calm half-lidded eyes.
 */
export const DETECTIVE: CastMember = {
  id: 'detective',
  style: {
    stripeA: '#8C6B47',
    stripeB: '#EADCC6',
    bandana: '#2C303A',
    dots: '#D6D9E2',
    skin: '#F9EFE4',
    skinShade: [0.83, 0.8, 0.92],
    width: 1.02,
    size: 1.05,
    clothes: [
      { t: 'plain', color: '#8C6B47' },
      { t: 'open', s0: 0.42, s1: 1.24, a0: 0.08, a1: 0.28, inner: '#EADCC6' },
      { t: 'band', s0: 0.3, s1: 0.42, color: '#5C4128' },
      { t: 'buttons', ang: 0.42, s0: 0.56, s1: 0.9, n: 3, r: 0.036, color: '#3B2A1C' },
    ],
    coatTail: { color: '#8C6B47', lining: '#694E32', length: 0.86 },
    hat: { t: 'tricorn', color: '#2C303A', trim: '#6B7487' },
    hair: { color: '#262124', theta: 0.82 },
  },
  face: {
    eyes: 'moon',
    lid: 0.44,
    mouth: 'line',
    brows: { ang: -0.12, height: -0.01 },
    eyesY: 0.03,
  },
};

/**
 * CHILD: smaller stature (`size: 0.78`), yellow striped tee + red neck scarf (`band`),
 * hatless spiky chestnut hair (`tufts: 5`), wide `big` shiny eyes & bright smile.
 */
export const CHILD: CastMember = {
  id: 'child',
  style: {
    stripeA: '#F0B829',
    stripeB: '#FAF4E8',
    bandana: '#DC3E32',
    dots: '#FAF4E8',
    skin: '#FFF2E6',
    skinShade: [0.86, 0.81, 0.94],
    size: 0.78,
    width: 0.96,
    clothes: [
      { t: 'stripes', a: '#F0B829', b: '#FAF4E8' },
      { t: 'band', s0: 0.92, s1: 1.12, color: '#DC3E32' },
    ],
    hat: null,
    hair: {
      color: '#6B3E26',
      theta: 0.92,
      amp: 0.14,
      spikes: 9,
      tufts: 5,
      vol: 0.08,
    },
  },
  face: {
    eyes: 'big',
    look: [0.08, 0.02],
    mouth: 'smile',
    brows: { ang: 0.12, height: 0.04 },
    eyesY: 0.02,
  },
};

/**
 * ELDER: plum cardigan + coatTail over cream tunic, teal sash, white-silver hair & braided ponytail,
 * gentle half-moon eyes.
 */
export const ELDER: CastMember = {
  id: 'elder',
  style: {
    stripeA: '#6D597A',
    stripeB: '#F2E9E4',
    bandana: '#4A7C82',
    dots: '#F2E9E4',
    skin: '#F8EBE0',
    skinShade: [0.84, 0.79, 0.91],
    width: 1.06,
    clothes: [
      { t: 'plain', color: '#6D597A' },
      { t: 'open', s0: 0.42, s1: 1.24, a0: 0.1, a1: 0.3, inner: '#F2E9E4' },
      { t: 'band', s0: 0.32, s1: 0.44, color: '#4A7C82' },
    ],
    coatTail: { color: '#6D597A', lining: '#52415C', length: 0.72 },
    hat: null,
    hair: { color: '#E6E2DC', theta: 0.88, vol: 0.06 },
    ponytail: { color: '#E6E2DC', band: '#D64538', length: 0.46 },
  },
  face: {
    eyes: 'moon',
    lid: 0.3,
    mouth: 'smile',
    brows: { ang: 0.1, height: 0.03 },
    eyesY: 0.03,
  },
};

export const CAST_LIST: CastMember[] = [
  CAPTAIN,
  DECKHAND,
  MERCHANT,
  MECHANIC,
  DETECTIVE,
  CHILD,
  ELDER,
];

export const CAST: Record<string, CastMember> = Object.fromEntries(
  CAST_LIST.map((c) => [c.id, c])
);

export function getCastMember(id: string): CastMember {
  const found = CAST[id];
  if (!found) {
    throw new Error(
      `Unknown cast member "${id}". Available: ${CAST_LIST.map((c) => c.id).join(', ')}`
    );
  }
  return found;
}

export type { Style3 };
