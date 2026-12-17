import { CAPTAIN_AT, DECKHAND_FROM, DECKHAND_TO, shipCam } from '../../examples/pirate_ship/layout';
import { CAPTAIN, DECKHAND, DECKHAND_GRIN } from '../cast/cast';
import { pirateDemoTrack } from '../camera/demo';
import { evalTrack } from '../camera/moves';
import type { WordCue } from '../types';
import type { DemoStory } from './types';

const CAP_WORDS: WordCue[] = [
  { t: 'Cast', f0: 26, f1: 42 },
  { t: 'off,', f0: 42, f1: 58 },
  { t: 'boys!', f0: 58, f1: 80 },
  { t: 'Follow', f0: 94, f1: 112 },
  { t: 'the', f0: 112, f1: 122 },
  { t: 'North', f0: 122, f1: 138 },
  { t: 'Star!', f0: 138, f1: 162 },
];

const DECK_WORDS: WordCue[] = [
  { t: 'Aye,', f0: 184, f1: 202 },
  { t: 'Captain!', f0: 202, f1: 228 },
  { t: 'All', f0: 240, f1: 254 },
  { t: 'hands', f0: 254, f1: 272 },
  { t: 'ready!', f0: 272, f1: 292 },
];

const CAM_MID = evalTrack(pirateDemoTrack, 150).pos;
const FACE_CAM_AT_CAP = Math.atan2(
  CAM_MID[0] - CAPTAIN_AT[0],
  CAM_MID[2] - CAPTAIN_AT[1]
) + 0.25;
const FACE_CAM_AT_DECK = Math.atan2(
  CAM_MID[0] - DECKHAND_TO[0],
  CAM_MID[2] - DECKHAND_TO[1]
);

export const pirateDemo: DemoStory = {
  id: 'pirate-demo',
  title: 'North Star Order',
  subtitle: 'Pirate Deck · Captain & Deckhand',
  setId: 'pirate-deck',
  hour: 'afternoon',
  frames: 300,
  track: pirateDemoTrack,
  camMid: shipCam(150).pos,
  words: [...CAP_WORDS, ...DECK_WORDS].sort((a, b) => a.f0 - b.f0),
  actors: [
    {
      id: 'captain',
      castId: CAPTAIN.id,
      baseFace: CAPTAIN.face,
      defaultAt: [CAPTAIN_AT[0], 0, CAPTAIN_AT[1]],
      defaultTurn: FACE_CAM_AT_CAP,
      dScale: 0.5,
      actions: [
        { type: 'look', f0: 18, f1: 88, at: [DECKHAND_TO[0], 0, DECKHAND_TO[1]], amount: 0.55 },
        { type: 'talk', f0: 26, f1: 162, words: CAP_WORDS },
        { type: 'point', f0: 84, f1: 164, at: [4.6, 0, -0.5], side: 'R' },
        { type: 'nod', f0: 210, f1: 248, cycles: 2 },
      ],
    },
    {
      id: 'deckhand',
      castId: DECKHAND.id,
      baseFace: DECKHAND.face,
      defaultAt: [DECKHAND_FROM[0], 0, DECKHAND_FROM[1]],
      dScale: 0.5,
      actions: [
        {
          type: 'walk',
          f0: 12,
          f1: 78,
          from: [DECKHAND_FROM[0], 0, DECKHAND_FROM[1]],
          to: [DECKHAND_TO[0], 0, DECKHAND_TO[1]],
          steps: 6,
        },
        { type: 'turn', f0: 76, f1: 92, toFace: FACE_CAM_AT_DECK },
        { type: 'face', f0: 112, f1: 124, to: DECKHAND_GRIN },
        { type: 'nod', f0: 120, f1: 152, cycles: 1 },
        { type: 'wave', f0: 180, f1: 228, side: 'R' },
        { type: 'talk', f0: 184, f1: 292, words: DECK_WORDS },
      ],
    },
  ],
};
