import type { NodeRendererDef } from './types';

export interface RendererRegistry {
  register(moduleId: string, def: NodeRendererDef): void;
  get(moduleId: string): NodeRendererDef | undefined;
  has(moduleId: string): boolean;
  list(): string[];
}

export function createRendererRegistry(): RendererRegistry {
  const map = new Map<string, NodeRendererDef>();

  return {
    register(moduleId: string, def: NodeRendererDef) {
      const id = moduleId.trim();
      if (!id) {
        throw new Error('Renderer module id must be non-empty.');
      }
      map.set(id, def);
    },
    get(moduleId: string) {
      return map.get(moduleId);
    },
    has(moduleId: string) {
      return map.has(moduleId);
    },
    list() {
      return Array.from(map.keys()).sort();
    },
  };
}
