import { ELDER, MECHANIC } from '../cast/cast';
import { evalTrack, type CameraTrack } from '../camera/moves';
import type { WordCue } from '../types';
import type { DemoStory } from './types';

export const canyonDemoTrack: CameraTrack = {
  base: {
    pos: [-5.4, 1.65, 3.05],
    target: [-1.4, 1.0, -0.2],
    fov: 50,
    roll: 0,
  },
  moves: [
    { type: 'hold', f0: 0, f1: 1 },
    { type: 'push', f0: 1, f1: 117, to: 0.74 },
    { type: 'arc', f0: 1, f1: 117, deg: 28 },
    {
      type: 'cut',
      f0: 118,
      cam: {
        pos: [3.25, 1.68, 2.75],
        target: [-0.25, 1.05, -0.5],
        fov: 46,
        roll: 0,
      },
    },
    { type: 'arc', f0: 118, f1: 208, deg: 30 },
    { type: 'whip', f0: 204, f1: 213, deg: 22 },
    { type: 'arc', f0: 210, f1: 308, deg: -46 },
    { type: 'pull', f0: 218, f1: 308, to: 1.46 },
  ],
};

const MECH_WORDS: WordCue[] = [
  { t: 'Hear', f0: 122, f1: 136 },
  { t: 'that', f0: 136, f1: 148 },
  { t: 'whistle?', f0: 148, f1: 168 },
  { t: 'The', f0: 170, f1: 180 },
  { t: 'express', f0: 180, f1: 200 },
  { t: 'is', f0: 200, f1: 210 },
  { t: 'early!', f0: 210, f1: 228 },
];

const ELDER_WORDS: WordCue[] = [
  { t: 'Clear', f0: 234, f1: 250 },
  { t: 'the', f0: 250, f1: 260 },
  { t: 'rails,', f0: 260, f1: 276 },
  { t: 'right', f0: 276, f1: 286 },
  { t: 'on', f0: 286, f1: 292 },
  { t: 'time!', f0: 292, f1: 299 },
];

const CAM_MID = evalTrack(canyonDemoTrack, 150).pos;
const mechFace = Math.atan2(CAM_MID[0] - (-0.6), CAM_MID[2] - 0.0);
const elderFace = Math.atan2(CAM_MID[0] - 1.15, CAM_MID[2] - (-1.05));

export const canyonDemo: DemoStory = {
  id: 'canyon-demo',
  title: 'Dawn Express',
  subtitle: 'Canyon Railway (Dawn) · Mechanic & Elder',
  setId: 'canyon-railway',
  hour: 'dawn',
  frames: 300,
  track: canyonDemoTrack,
  camMid: CAM_MID,
  words: [...MECH_WORDS, ...ELDER_WORDS].sort((a, b) => a.f0 - b.f0),
  actors: [
    {
      id: 'mechanic',
      castId: MECHANIC.id,
      baseFace: MECHANIC.face,
      defaultAt: [-3.8, 0.08, 0.0],
      defaultTurn: mechFace,
      dScale: 0.5,
      actions: [
        { type: 'walk', f0: 6, f1: 86, from: [-3.8, 0.08, 0.0], to: [-0.6, 0.08, 0.0], steps: 6 },
        { type: 'turn', f0: 84, f1: 98, toFace: mechFace },
        { type: 'carry', f0: 96, f1: 150, side: 'L' },
        { type: 'talk', f0: 122, f1: 228, words: MECH_WORDS },
        { type: 'point', f0: 154, f1: 215, at: [-1.8, 0, -3.6], side: 'R' },
        { type: 'nod', f0: 256, f1: 288, cycles: 2 },
      ],
    },
    {
      id: 'elder',
      castId: ELDER.id,
      baseFace: ELDER.face,
      defaultAt: [2.2, 0, -1.45],
      defaultTurn: elderFace,
      dScale: 0.5,
      actions: [
        { type: 'walk', f0: 24, f1: 88, from: [2.2, 0, -1.45], to: [1.15, 0, -1.05], steps: 4 },
        { type: 'turn', f0: 86, f1: 100, toFace: elderFace },
        { type: 'look', f0: 125, f1: 210, at: [-1.8, 0, -3.6], amount: 0.7 },
        { type: 'nod', f0: 132, f1: 170, cycles: 2 },
        { type: 'wave', f0: 224, f1: 286, side: 'R' },
        { type: 'talk', f0: 234, f1: 299, words: ELDER_WORDS },
      ],
    },
  ],
};
