import { SceneLayer } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { EngineLook } from './looks';
import type { DesignTokenContext } from './tokens';

export const SCENE_KINDS = [
  'hook',
  'statement',
  'steps',
  'compare',
  'stat',
  'chart',
  'timeline',
  'flow',
  'checklist',
  'quote',
  'split',
  'gallery',
  'title',
  'cta',
  'ui-demo',
] as const;

export type SceneKind = (typeof SCENE_KINDS)[number];

export const LAYOUT_FAMILIES = [
  'poster',
  'numeral-list',
  'versus',
  'stat-poster',
  'color-split',
  'card',
] as const;

export type LayoutFamily = (typeof LAYOUT_FAMILIES)[number];

export const CARD_FREE_FAMILIES: readonly LayoutFamily[] = [
  'poster',
  'numeral-list',
  'versus',
  'stat-poster',
  'color-split',
];

export interface SceneTreeNode {
  /** Component or container name */
  n: string;
  /** Optional node id for cursor targets, focus zoom, or highlights */
  id?: string;
  /** Component props */
  p?: Record<string, unknown>;
  /** Nested children */
  c?: SceneTreeNode[];
}

export interface ShotFxItem {
  t?: number;
  to?: string;
  act?: 'move' | 'click' | 'type';
  text?: string;
  focus?: string;
  zoom?: number;
  kind?: 'ring' | 'underline' | 'spotlight' | 'pulse' | 'shake';
}

export interface BlueprintShot {
  k: SceneKind;
  say: string;
  tree: SceneTreeNode;
  fi?: number;
  isFree?: boolean;
  layoutFamily?: LayoutFamily;
  layoutVariant?: number;
  slots?: Record<string, unknown>;
  fx?: ShotFxItem[];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ComponentCompileContext {
  look: EngineLook;
  aspect: AspectRatio;
  width: number;
  height: number;
  S: number;
  tokens: DesignTokenContext;
  language: string;
  duration: number;
  delay: number;
  fontScale: number;
  shortenLevel: number;
  heroScale?: number;
  shotIndex?: number;
  layoutFamily?: LayoutFamily;
  layoutVariant?: number;
  surfaceBg?: string;
  nodeBoxes: Map<string, Box>;
  usedComponents: Record<string, number>;
  layerCounter: { count: number };
  screenState?: {
    activeTab?: number;
    typingTargets: Map<string, { t: number; text: string }>;
    clickedTargets: Map<string, number>;
  };
}

export interface ComponentOutput {
  layers: SceneLayer[];
  minDuration: number;
  readingWords: number;
}
