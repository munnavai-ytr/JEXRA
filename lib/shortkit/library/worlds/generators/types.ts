import type { AnchorDef, MaterialDef, Palette, WorldNode } from '../types';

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

export interface GenCtx {
  seed: number;
  palette: Palette;
  rand: (i: number, k?: number) => number;
  mat: (localId: string, def: MaterialDef) => string;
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
