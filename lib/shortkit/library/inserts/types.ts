import type { CamFrame, V3 } from '../../engine/types';
import type { FxTier } from '../fx/types';

export const INSERT_IDS = [
  'label',
  'arrow',
  'counter',
  'bar',
  'board',
  'flow',
  'stamp',
  'sign',
] as const;

export type InsertId = (typeof INSERT_IDS)[number];

export type InsertKind = 'anchored' | 'hud' | 'card' | 'impact';
export type InsertPos = 'top' | 'center' | 'bottom';
export type InsertTone = 'info' | 'warn' | 'good';

export const INSERT_LIMITS = {
  text: 32,
  line: 28,
  node: 14,
  maxLines: 3,
  maxNodes: 4,
} as const;

export const INSERT_IN_FRAMES = 6;
export const INSERT_OUT_FRAMES = 4;

export interface InsertValue {
  from: number;
  to: number;
  prefix?: string;
  suffix?: string;
}

export interface InsertDef {
  id: InsertId;
  name: string;
  blurb: string;
  kind: InsertKind;
  defaultFrames: number;
}

export interface InsertEvent {
  id: InsertId;
  f0: number;
  f1: number;
  text?: string;
  lines?: string[];
  nodes?: string[];
  value?: InsertValue;
  /** World-space position in metres for anchored kinds (`label`, `arrow`). */
  anchor?: V3;
  pos?: InsertPos;
  tone?: InsertTone;
  seed: number;
}

export interface InsertView {
  width: number;
  height: number;
  cam: CamFrame;
  aspect?: number;
  tier?: FxTier;
  language?: 'en' | 'bn';
}
