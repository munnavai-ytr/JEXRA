import { z } from 'zod';

export const MODULE_ID_RE = /^[a-z][a-z0-9]*(\.[a-z0-9_]+)*$/;

export interface ModuleCost {
  nodes?: number;
  triangles?: number;
  draws?: number;
  particles?: number;
}

export interface ModuleDocs {
  summary: string;
  props: string;
  example: Record<string, unknown>;
}

export interface ModuleDef<P = unknown> {
  id: string;
  kind: 'node' | 'effect';
  version: number;
  schema: z.ZodType<P>;
  defaults: P;
  docs: ModuleDocs;
  cost: (props: P) => ModuleCost;
  tags: string[];
  packId: string;
}

export interface ModuleListFilter {
  kind?: 'node' | 'effect';
  packId?: string;
  tag?: string;
}

export interface ModuleRegistry {
  register<P>(def: ModuleDef<P>): void;
  get(id: string): ModuleDef | undefined;
  list(filter?: ModuleListFilter): ModuleDef[];
  has(id: string): boolean;
}

export function createRegistry(): ModuleRegistry {
  const map = new Map<string, ModuleDef>();

  return {
    register<P>(def: ModuleDef<P>): void {
      if (!MODULE_ID_RE.test(def.id)) {
        throw new Error(`Invalid module id "${def.id}"`);
      }
      if (map.has(def.id)) {
        throw new Error(`Duplicate module id "${def.id}"`);
      }
      if (def.docs.summary.length > 140) {
        throw new Error(`Module "${def.id}" summary exceeds 140 characters`);
      }
      map.set(def.id, def as ModuleDef);
    },

    get(id: string): ModuleDef | undefined {
      return map.get(id);
    },

    list(filter?: ModuleListFilter): ModuleDef[] {
      const all = Array.from(map.values()).sort((a, b) => a.id.localeCompare(b.id));
      if (!filter) return all;
      return all.filter((def) => {
        if (filter.kind && def.kind !== filter.kind) return false;
        if (filter.packId && def.packId !== filter.packId) return false;
        if (filter.tag && !def.tags.includes(filter.tag)) return false;
        return true;
      });
    },

    has(id: string): boolean {
      return map.has(id);
    },
  };
}

/**
 * Formats registered modules into a compact, deterministic prompt reference.
 * Truncates strictly at module boundaries — never mid-line.
 */
export function describeRegistryForPrompt(
  registry: ModuleRegistry,
  options: { maxChars?: number; packs?: string[] } = {}
): string {
  const maxChars = options.maxChars ?? 3500;
  const packFilter = options.packs ? new Set(options.packs) : null;

  const defs = registry
    .list()
    .filter((d) => (!packFilter ? true : packFilter.has(d.packId)))
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'node' ? -1 : 1;
      return a.id.localeCompare(b.id);
    });

  const blocks: string[] = [];
  let length = 0;

  for (const def of defs) {
    const block = [
      `[${def.id}] (${def.kind}, pack:${def.packId}) ${def.docs.summary}`,
      `props: ${def.docs.props}`,
      `example: ${JSON.stringify(def.docs.example)}`,
    ].join('\n');

    const added = blocks.length === 0 ? block.length : block.length + 2;
    if (length + added > maxChars) {
      break;
    }
    blocks.push(block);
    length += added;
  }

  return blocks.join('\n\n');
}
