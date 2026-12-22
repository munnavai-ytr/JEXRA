import {
  BUILTIN_TEMPLATES,
  BUILTIN_WORLDS,
  checkWorld,
  expandWorld,
  type AABB,
  type WorldDef,
  type WorldIssue,
} from '../../library/worlds';
import { canyonRailwaySet } from './canyonRailway';
import { pirateDeckSet } from './pirateDeck';
import { townStreetSet } from './townStreet';
import type { SetDef } from './types';
import { worldCameraLimitsFromDef, worldToSetDef } from './worldSet';

export const SET_LIST: SetDef[] = [
  pirateDeckSet,
  townStreetSet,
  canyonRailwaySet,
];

export const SETS: Record<string, SetDef> = Object.fromEntries(
  SET_LIST.map((s) => [s.id, s])
);

const BUILTIN_SET_IDS = new Set<string>(SET_LIST.map((s) => s.id));
const BUILTIN_WORLD_ORDER = new Map<string, number>(
  [...BUILTIN_WORLDS, ...BUILTIN_TEMPLATES].map((w, idx) => [w.id, idx])
);

export interface WorldSetEntry {
  def: WorldDef;
  setDef: SetDef;
  solids: AABB[];
  hash: string;
  storyReady: boolean;
}

export interface RegisterWorldSetOptions {
  storyReady?: boolean;
}

export interface RegisterWorldSetResult {
  ok: boolean;
  id?: string;
  changed?: boolean;
  world?: WorldDef;
  issues: WorldIssue[];
}

const worldSetEntries = new Map<string, WorldSetEntry>();

function canonicalizeForHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForHash(item));
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const v = record[key];
      if (v !== undefined) {
        sorted[key] = canonicalizeForHash(v);
      }
    }
    return sorted;
  }
  return value;
}

export function worldDefHash(def: WorldDef): string {
  const json = JSON.stringify(canonicalizeForHash(def));
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function isBuiltinSet(id: string): boolean {
  return BUILTIN_SET_IDS.has(id);
}

export function isWorldSet(id: string): boolean {
  return worldSetEntries.has(id);
}

export function registerWorldSet(
  raw: unknown,
  opts?: RegisterWorldSetOptions
): RegisterWorldSetResult {
  const rawId =
    raw && typeof raw === 'object' && typeof (raw as { id?: unknown }).id === 'string'
      ? (raw as { id: string }).id
      : undefined;
  if (rawId && BUILTIN_SET_IDS.has(rawId)) {
    return {
      ok: false,
      id: rawId,
      issues: [
        {
          code: 'ID_RESERVED',
          severity: 'error',
          path: 'id',
          message: `World id "${rawId}" is reserved by a built-in set.`,
        },
      ],
    };
  }
  const res = checkWorld(raw);
  if (!res.ok || !res.world) {
    return {
      ok: false,
      issues: res.issues,
    };
  }
  const clean = res.world;
  if (BUILTIN_SET_IDS.has(clean.id)) {
    return {
      ok: false,
      id: clean.id,
      issues: [
        {
          code: 'ID_RESERVED',
          severity: 'error',
          path: 'id',
          message: `World id "${clean.id}" is reserved by a built-in set.`,
        },
      ],
    };
  }

  const storyReady =
    opts?.storyReady ?? clean.storyReady ?? clean.source === 'builtin';
  const storedDef: WorldDef = {
    ...clean,
    storyReady,
  };
  const hash = worldDefHash(storedDef);
  const existing = worldSetEntries.get(storedDef.id);
  if (existing && existing.hash === hash) {
    return {
      ok: true,
      id: storedDef.id,
      changed: false,
      world: existing.def,
      issues: [...res.fixed, ...res.issues],
    };
  }

  const expanded = expandWorld(storedDef);
  const setDef = worldToSetDef(storedDef);
  worldSetEntries.set(storedDef.id, {
    def: storedDef,
    setDef,
    solids: expanded.solids,
    hash,
    storyReady,
  });

  return {
    ok: true,
    id: storedDef.id,
    changed: true,
    world: storedDef,
    issues: [...res.fixed, ...res.issues],
  };
}

export function registerBuiltinWorlds(): RegisterWorldSetResult[] {
  return [...BUILTIN_WORLDS, ...BUILTIN_TEMPLATES].map((w) =>
    registerWorldSet(w, { storyReady: true })
  );
}

export function unregisterWorldSet(id: string): boolean {
  return worldSetEntries.delete(id);
}

export function clearWorldSets(): void {
  worldSetEntries.clear();
}

export function listWorldSets(): SetDef[] {
  return Array.from(worldSetEntries.values())
    .sort((a, b) => compareWorldOrder(a.def.id, b.def.id))
    .map((e) => e.setDef);
}

function compareWorldOrder(a: string, b: string): number {
  const ia = BUILTIN_WORLD_ORDER.get(a);
  const ib = BUILTIN_WORLD_ORDER.get(b);
  if (ia !== undefined && ib !== undefined) return ia - ib;
  if (ia !== undefined) return -1;
  if (ib !== undefined) return 1;
  return a.localeCompare(b);
}

export function getWorldDef(id: string): WorldDef | undefined {
  return worldSetEntries.get(id)?.def;
}

export function listWorldDefs(): WorldDef[] {
  return Array.from(worldSetEntries.values())
    .sort((a, b) => compareWorldOrder(a.def.id, b.def.id))
    .map((e) => e.def);
}

export function listStoryWorlds(): WorldDef[] {
  return Array.from(worldSetEntries.values())
    .filter((e) => e.storyReady)
    .sort((a, b) => compareWorldOrder(a.def.id, b.def.id))
    .map((e) => e.def);
}

export function getWorldSolids(id: string): AABB[] | undefined {
  return worldSetEntries.get(id)?.solids;
}

export function getWorldCameraLimits(id: string): {
  x: readonly [number, number];
  y: readonly [number, number];
  z: readonly [number, number];
  minDist: number;
  maxDist: number;
} | undefined {
  const def = worldSetEntries.get(id)?.def;
  return def ? worldCameraLimitsFromDef(def) : undefined;
}

export function listRegisteredSetIds(): string[] {
  const worldIds = Array.from(worldSetEntries.keys()).sort(compareWorldOrder);
  return [...SET_LIST.map((s) => s.id), ...worldIds];
}

export function findSet(id: string): SetDef | undefined {
  return SETS[id] ?? worldSetEntries.get(id)?.setDef;
}

export function getSet(id: string): SetDef {
  const found = findSet(id);
  if (!found) {
    throw new Error(
      `Unknown set "${id}". Available sets: ${listRegisteredSetIds().join(', ')}`
    );
  }
  return found;
}
