import { SceneLayer } from '@/lib/sceneSchema';
import { AspectRatio } from '@/lib/types';
import { EngineLook, LookId } from './looks';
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

export interface NeedsArtItem {
  id: string;
  brief: string;
}

export interface BlueprintBrief {
  topic: string;
  audience: string;
  claim: string;
  facts: string[];
  subjects: string[];
  arc: string;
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
  needsArt?: NeedsArtItem[];
}

export interface BlueprintDocument {
  t: string;
  lang: string;
  look: LookId;
  accent?: string;
  brief?: BlueprintBrief;
  shots: BlueprintShot[];
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ArtElement {
  type: 'path' | 'rect' | 'circle' | 'ellipse' | 'line' | 'polygon';
  d?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  cx?: number;
  cy?: number;
  r?: number;
  rx?: number;
  ry?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  points?: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  order?: number;
  anim?: 'float' | 'pulse' | 'draw';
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
  artMap?: Map<string, ArtElement[]>;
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
