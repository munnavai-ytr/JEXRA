import type { AnchorDef, MaterialDef, Palette, RefNode, V3, WorldNode } from '../types';

export type GeneratorCategory = 'building' | 'interior' | 'nature' | 'urban' | 'vehicle' | 'misc';

export type ParamSpec =
  | {
      type: 'number';
      label: string;
      min: number;
      max: number;
      step?: number;
      int?: boolean;
      default: number;
    }
  | {
      type: 'enum';
      label: string;
      options: readonly string[];
      default: string;
    }
  | {
      type: 'boolean';
      label: string;
      default: boolean;
    }
  | {
      type: 'color';
      label: string;
      default: string;
    }
  | {
      type: 'text';
      label: string;
      max: number;
      default: string;
    };

export interface GenCallOpts {
  seed?: number;
  palette?: string | Palette;
  pos?: V3;
  rot?: V3;
  scale?: number;
  anchors?: boolean;
  tint?: number;
  tag?: string;
}

export interface GenCtx {
  seed: number;
  palette: Palette;
  rand: (i: number, k?: number) => number;
  mat: (localId: string, def: MaterialDef) => string;
  call: (genId: string, params?: Record<string, unknown>, opts?: GenCallOpts) => RefNode;
}

export interface GenOut {
  nodes: WorldNode[];
  materials: Record<string, MaterialDef>;
  anchors?: AnchorDef[];
  tags?: string[];
  footprint?: { w: number; d: number };
}

export interface GeneratorDef<P extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  version: number;
  category: GeneratorCategory;
  name: string;
  blurb: string;
  tags: string[];
  params: Record<string, ParamSpec>;
  defaults: P;
  generate: (params: P, ctx: GenCtx) => GenOut;
}
