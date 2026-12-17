import { CHILD, DETECTIVE, MERCHANT } from '../cast/cast';
import { evalTrack, type CameraTrack } from '../camera/moves';
import { TOWN_ANCHORS } from '../sets/townStreet';
import type { WordCue } from '../types';
import type { DemoStory } from './types';

export const townDemoTrack: CameraTrack = {
  base: {
    pos: [-5.6, 2.15, 3.2],
    target: [-1.1, 1.05, -0.6],
    fov: 50,
    roll: 0,
  },
  moves: [
    { type: 'hold', f0: 0, f1: 1 },
    { type: 'push', f0: 1, f1: 109, to: 0.72 },
    { type: 'arc', f0: 1, f1: 109, deg: 28 },
    {
      type: 'cut',
      f0: 110,
      cam: {
        pos: [2.75, 1.55, 2.9],
        target: [-0.4, 1.0, -0.6],
        fov: 46,
        roll: 0,
      },
    },
    { type: 'arc', f0: 110, f1: 174, deg: 28 },
    { type: 'whip', f0: 168, f1: 176, deg: -24 },
    { type: 'arc', f0: 172, f1: 308, deg: -48 },
    { type: 'pull', f0: 210, f1: 308, to: 1.44 },
  ],
};

const DET_WORDS: WordCue[] = [
  { t: 'Who', f0: 96, f1: 110 },
  { t: 'took', f0: 110, f1: 124 },
  { t: 'the', f0: 124, f1: 134 },
  { t: 'brass', f0: 134, f1: 148 },
  { t: 'lantern?', f0: 148, f1: 168 },
];

const MERCH_WORDS: WordCue[] = [
  { t: 'Not', f0: 174, f1: 188 },
  { t: 'me!', f0: 188, f1: 204 },
  { t: 'Ask', f0: 206, f1: 218 },
  { t: 'the', f0: 218, f1: 226 },
  { t: 'kid!', f0: 226, f1: 242 },
];

const CHILD_WORDS: WordCue[] = [
  { t: 'They', f0: 246, f1: 258 },
  { t: 'ran', f0: 258, f1: 270 },
  { t: 'that', f0: 270, f1: 282 },
  { t: 'way!', f0: 282, f1: 296 },
];

const CAM_MID = evalTrack(townDemoTrack, 150).pos;
const detFace = Math.atan2(CAM_MID[0] - (-0.45), CAM_MID[2] - (-0.15));
const merchFace = Math.atan2(
  CAM_MID[0] - TOWN_ANCHORS.shopLeft.pos[0],
  CAM_MID[2] - TOWN_ANCHORS.shopLeft.pos[2]
);
const childFace = Math.atan2(CAM_MID[0] - 0.95, CAM_MID[2] - 0.35);

export const townDemo: DemoStory = {
  id: 'town-demo',
  title: 'Missing Lantern',
  subtitle: 'Town Street (Night) · Detective, Merchant & Child',
  setId: 'town-street',
  hour: 'night',
  frames: 300,
  track: townDemoTrack,
  camMid: CAM_MID,
  words: [...DET_WORDS, ...MERCH_WORDS, ...CHILD_WORDS].sort((a, b) => a.f0 - b.f0),
  actors: [
    {
      id: 'detective',
      castId: DETECTIVE.id,
      baseFace: DETECTIVE.face,
      defaultAt: [-4.2, 0, -0.45],
      defaultTurn: detFace,
      dScale: 0.5,
      actions: [
        { type: 'walk', f0: 6, f1: 84, from: [-4.2, 0, -0.45], to: [-0.45, 0, -0.15], steps: 7 },
        { type: 'turn', f0: 82, f1: 96, toFace: detFace },
        { type: 'talk', f0: 96, f1: 168, words: DET_WORDS },
        { type: 'point', f0: 118, f1: 165, at: [1.35, 0, 1.55], side: 'R' },
        { type: 'look', f0: 174, f1: 245, at: TOWN_ANCHORS.shopLeft.pos, amount: 0.65 },
        { type: 'look', f0: 246, f1: 299, at: [0.95, 0, 0.35], amount: 0.65 },
      ],
    },
    {
      id: 'merchant',
      castId: MERCHANT.id,
      baseFace: MERCHANT.face,
      defaultAt: [...TOWN_ANCHORS.shopLeft.pos],
      defaultTurn: merchFace,
      dScale: 0.5,
      actions: [
        { type: 'carry', f0: 0, f1: 80, side: 'L' },
        { type: 'wave', f0: 82, f1: 118, side: 'R' },
        { type: 'talk', f0: 174, f1: 242, words: MERCH_WORDS },
        { type: 'shakeHead', f0: 174, f1: 210, cycles: 2 },
        { type: 'point', f0: 212, f1: 248, at: [0.95, 0, 0.35], side: 'R' },
      ],
    },
    {
      id: 'child',
      castId: CHILD.id,
      baseFace: CHILD.face,
      defaultAt: [2.3, 0, 1.1],
      defaultTurn: childFace,
      dScale: 0.5,
      actions: [
        { type: 'walk', f0: 110, f1: 178, from: [2.3, 0, 1.1], to: [0.95, 0, 0.35], steps: 4 },
        { type: 'turn', f0: 176, f1: 190, toFace: childFace },
        { type: 'wave', f0: 192, f1: 234, side: 'L' },
        { type: 'talk', f0: 246, f1: 296, words: CHILD_WORDS },
        { type: 'point', f0: 246, f1: 294, at: [-4.4, 0, -0.5], side: 'R' },
        { type: 'nod', f0: 256, f1: 290, cycles: 2 },
      ],
    },
  ],
};
