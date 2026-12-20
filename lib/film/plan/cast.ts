// Pure scene cast slot builder (<= 3 actors per scene, deterministic background extras).
import { CAST_LOOK_IDS } from '../castLooks.ts';
import {
  FILM_PLAN_LIMITS,
  type CastSlot,
  type FilmCharacter,
  type FilmScene,
} from '../types.ts';

export interface SceneCastResult {
  cast: CastSlot[];
  dropped: string[];
}

const NAMED_LOCAL_IDS = ['a', 'b', 'c'] as const;

/**
 * Picks up to 3 actors for a scene:
 * 1. Named characters in `scene.characterIds` (main before supporting, then mentions desc)
 * 2. Background extras (up to min(extras count, 3 - named, 2)) using looks unused by any named character
 * 3. Always returns >= 1 slot
 */
export function buildSceneCast(
  scene: FilmScene,
  characters: FilmCharacter[],
  allScenes: FilmScene[],
  sceneIndex?: number
): SceneCastResult {
  const charById = new Map(characters.map((c) => [c.id, c]));
  const presentIds = Array.from(new Set(scene.characterIds)).filter((id) => charById.has(id));
  const presentChars = presentIds
    .map((id) => charById.get(id)!)
    .sort((x, y) => {
      const roleRank = (x.role === 'main' ? 0 : 1) - (y.role === 'main' ? 0 : 1);
      if (roleRank !== 0) return roleRank;
      const mentionDiff = y.mentions - x.mentions;
      if (mentionDiff !== 0) return mentionDiff;
      return characters.indexOf(x) - characters.indexOf(y);
    });

  const dropped: string[] = [];
  let keptNamed = presentChars;
  if (presentChars.length > FILM_PLAN_LIMITS.maxCastPerScene) {
    keptNamed = presentChars.slice(0, FILM_PLAN_LIMITS.maxCastPerScene);
    for (const d of presentChars.slice(FILM_PLAN_LIMITS.maxCastPerScene)) {
      dropped.push(d.name);
    }
  }

  // Always at least 1 named character
  if (keptNamed.length === 0 && characters.length > 0) {
    const firstMain = characters.find((c) => c.role === 'main') ?? characters[0];
    keptNamed = [firstMain];
  }

  const cast: CastSlot[] = keptNamed.map((c, idx) => ({
    localId: NAMED_LOCAL_IDS[idx] ?? `c${idx}`,
    characterId: c.id,
    castId: CAST_LOOK_IDS.includes(c.lookId) ? c.lookId : 'captain',
  }));

  // Extras: fill free slots up to min(total extras count, 3 - named, 2)
  const freeSlots = FILM_PLAN_LIMITS.maxCastPerScene - cast.length;
  const extrasTotal = (scene.extras ?? []).reduce((sum, ex) => sum + Math.max(0, ex.count || 0), 0);
  const extrasToAdd = Math.min(extrasTotal, freeSlots, FILM_PLAN_LIMITS.maxExtrasPerScene);

  if (extrasToAdd > 0) {
    const namedLooks = new Set(characters.map((c) => c.lookId));
    const unusedLooks = CAST_LOOK_IDS.filter((id) => !namedLooks.has(id));
    const scIdx =
      sceneIndex !== undefined
        ? sceneIndex
        : Math.max(0, allScenes.findIndex((s) => s.id === scene.id));

    // Count existing look usage across named characters in case all 7 looks are taken
    const lookUseCount = new Map<string, number>();
    for (const id of CAST_LOOK_IDS) lookUseCount.set(id, 0);
    for (const c of characters) {
      lookUseCount.set(c.lookId, (lookUseCount.get(c.lookId) ?? 0) + 1);
    }

    const pickedExtraLooks = new Set<string>();
    for (let e = 0; e < extrasToAdd; e += 1) {
      let chosenLook: string;
      if (unusedLooks.length > 0) {
        // Rotate deterministically by sceneIndex so different scenes show different extras
        chosenLook = unusedLooks[(scIdx + e) % unusedLooks.length];
        if (pickedExtraLooks.has(chosenLook) && unusedLooks.length > pickedExtraLooks.size) {
          chosenLook = unusedLooks.find((l) => !pickedExtraLooks.has(l)) ?? chosenLook;
        }
      } else {
        // Fallback: reuse the least-used look (rotating by sceneIndex on ties)
        const ranked = CAST_LOOK_IDS.slice().sort(
          (l1, l2) => (lookUseCount.get(l1) ?? 0) - (lookUseCount.get(l2) ?? 0)
        );
        chosenLook = ranked[(scIdx + e) % Math.min(ranked.length, 3)] ?? ranked[0];
      }
      pickedExtraLooks.add(chosenLook);
      lookUseCount.set(chosenLook, (lookUseCount.get(chosenLook) ?? 0) + 1);

      cast.push({
        localId: `x${e + 1}`,
        characterId: null,
        castId: chosenLook,
        extra: true,
      });
    }
  }

  return { cast, dropped };
}
