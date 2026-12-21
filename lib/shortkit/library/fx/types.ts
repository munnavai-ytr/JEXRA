import type { CamFrame, V3 } from '../../engine/types';

export const FX_IDS = [
  'flash',
  'impact',
  'speedLines',
  'focusVignette',
  'glow',
  'dust',
  'sparks',
  'splash',
  'smoke',
  'confetti',
  'explosion',
  'rain',
  'gradeWarm',
  'gradeCold',
  'gradeDanger',
  'gradeNight',
] as const;

export type FxId = (typeof FX_IDS)[number];

export type FxKind = 'screen' | 'particle' | 'grade';

export type FxTier = 'low' | 'mid' | 'high';

export const TIER_PARTICLE_CAP: Record<FxTier, number> = {
  low: 14,
  mid: 28,
  high: 56,
};

export interface FxDef {
  id: FxId;
  label: string;
  kind: FxKind;
  blurb: string;
  defaultFrames: number;
  baseParticles: number;
  needsAnchor: boolean;
  defaultColor?: string;
}

export interface FxEvent {
  id: FxId;
  f0: number;
  f1: number;
  at?: V3;
  intensity?: number;
  seed?: number;
  color?: string;
}

export interface FxView {
  width: number;
  height: number;
  cam: CamFrame;
  tier?: FxTier;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  scale: number;
  visible: boolean;
}
