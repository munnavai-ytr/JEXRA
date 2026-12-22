import { checkWorld } from './check';
import { sampleCorner } from './samples/corner';
import { sampleForest } from './samples/forest';
import { sampleRoom } from './samples/room';
import type { WorldDef, WorldIssue } from './types';

export const BUILTIN_WORLDS: readonly WorldDef[] = [
  sampleRoom,
  sampleForest,
  sampleCorner,
];

const BUILTIN_MAP = new Map<string, WorldDef>(
  BUILTIN_WORLDS.map((w) => [w.id, w])
);

const customMap = new Map<string, WorldDef>();

export interface RegisterWorldResult {
  ok: boolean;
  world?: WorldDef;
  issues: WorldIssue[];
}

export function isBuiltinWorld(id: string): boolean {
  return BUILTIN_MAP.has(id);
}

export function getWorld(id: string): WorldDef | undefined {
  return customMap.get(id) ?? BUILTIN_MAP.get(id);
}

export function listWorlds(): WorldDef[] {
  return [...BUILTIN_WORLDS, ...customMap.values()];
}

export function registerWorld(raw: unknown): RegisterWorldResult {
  const res = checkWorld(raw);
  if (!res.ok || !res.world) {
    return {
      ok: false,
      issues: res.issues,
    };
  }
  const clean = res.world;
  if (BUILTIN_MAP.has(clean.id)) {
    return {
      ok: false,
      issues: [
        {
          code: 'BUILTIN_COLLISION',
          severity: 'error',
          path: 'id',
          message: `World id "${clean.id}" collides with a built-in world.`,
        },
      ],
    };
  }
  const stored: WorldDef = {
    ...clean,
    source: clean.source === 'ai' ? 'ai' : 'user',
  };
  customMap.set(stored.id, stored);
  return {
    ok: true,
    world: stored,
    issues: [...res.fixed, ...res.issues],
  };
}

export function unregisterWorld(id: string): boolean {
  if (BUILTIN_MAP.has(id)) return false;
  return customMap.delete(id);
}

export function clearCustomWorlds(): void {
  customMap.clear();
}
