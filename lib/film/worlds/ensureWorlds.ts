// Thin app-glue bridge between IndexedDB owner worlds and the engine's runtime world registry.
import {
  getWorldDef,
  isBuiltinSet,
  registerBuiltinWorlds,
  registerWorldSet,
} from '../../shortkit/engine/sets/registry.ts';
import type { WorldDef } from '../../shortkit/library/worlds/types.ts';
import { listUserWorlds } from '../../lab/db.ts';

/**
 * Synchronously registers built-in sample worlds and any world snapshots embedded in a plan.
 * Safe to call repeatedly (identical hashes are no-ops).
 */
export function ensureWorldsRegistered(worlds?: readonly WorldDef[]): void {
  registerBuiltinWorlds();
  if (!worlds || worlds.length === 0) return;
  for (const w of worlds) {
    if (!w || typeof w !== 'object' || typeof w.id !== 'string') continue;
    registerWorldSet(w, { storyReady: true });
  }
}

/**
 * Loads the owner's saved worlds from IndexedDB (falling back to builtins on error)
 * and registers them with their persisted `storyReady` flag.
 */
export async function loadOwnerWorlds(): Promise<WorldDef[]> {
  registerBuiltinWorlds();
  try {
    const ownerWorlds = await listUserWorlds();
    for (const w of ownerWorlds) {
      registerWorldSet(w, { storyReady: w.storyReady === true });
    }
    return ownerWorlds;
  } catch {
    return [];
  }
}

/**
 * Collects self-contained WorldDef snapshots for all non-builtin set IDs used in a plan.
 * Falls back to `existingSnapshots` when a world is no longer registered locally.
 */
export function collectPlanWorldSnapshots(
  setIds: readonly string[],
  existingSnapshots?: readonly WorldDef[]
): WorldDef[] {
  const existingMap = new Map<string, WorldDef>();
  if (existingSnapshots) {
    for (const w of existingSnapshots) {
      existingMap.set(w.id, w);
    }
  }
  const seen = new Set<string>();
  const out: WorldDef[] = [];
  for (const id of setIds) {
    if (!id || seen.has(id) || isBuiltinSet(id)) continue;
    seen.add(id);
    const snap = getWorldDef(id) ?? existingMap.get(id);
    if (snap) {
      out.push(snap);
    }
  }
  return out;
}

/**
 * Checks whether a plan world snapshot is available for a given non-builtin set ID.
 */
export function resolvePlanSetIdWithFallback(
  setId: string,
  planWorlds?: readonly WorldDef[]
): { setId: string; note?: string } {
  if (isBuiltinSet(setId)) return { setId };
  if (getWorldDef(setId)) return { setId };
  if (planWorlds?.some((w) => w.id === setId)) return { setId };
  return {
    setId: 'town-street',
    note: `World "${setId}" is unavailable — fell back to Town Street.`,
  };
}
