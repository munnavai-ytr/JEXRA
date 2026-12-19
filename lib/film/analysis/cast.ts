// Deterministic distinct cast-look assignment and look swapping.
import { CAST_LOOKS, CAST_LOOK_IDS, getCastLook, isCastLookId } from '../castLooks.ts';
import type { FilmCharacter } from '../types.ts';

export interface AssignCastOptions {
  /** Optional raw look suggestion keyed by character id from the LLM. */
  suggestions?: Readonly<Record<string, string | undefined>>;
}

export interface AssignCastResult {
  characters: FilmCharacter[];
  dropped: FilmCharacter[];
}

function scoreLookForCharacter(
  lookId: string,
  char: FilmCharacter,
  suggestedLook?: string
): number {
  const look = getCastLook(lookId);
  let score = 0;

  if (suggestedLook && suggestedLook === lookId) {
    score += 3;
  } else if (char.lookId && char.lookId === lookId) {
    score += 2;
  }

  if (look.ageHint === char.ageHint) {
    score += 3;
  }

  const haystack = `${char.name} ${char.summary}`.toLowerCase();
  let keywordHits = 0;
  for (const kw of look.keywords) {
    if (haystack.includes(kw.toLowerCase())) {
      keywordHits += 1;
      if (keywordHits >= 3) break;
    }
  }
  score += keywordHits;

  // Gentle preference for main leads to look distinct/heroic on ties.
  if (char.role === 'main' && (lookId === 'captain' || lookId === 'deckhand')) {
    score += 0.25;
  }

  return score;
}

/**
 * Deterministically assigns unique cast looks from the 7-look catalog.
 * - Preserves `lookLocked` characters first (if their lookId is valid and free).
 * - Assigns remaining characters in priority order (main -> supporting, higher mentions -> lower, stable id).
 * - Any characters beyond the 7-look engine cap are returned in `dropped`.
 */
export function assignCast(
  input: readonly FilmCharacter[],
  opts?: AssignCastOptions
): AssignCastResult {
  const maxLooks = CAST_LOOK_IDS.length;
  const kept = input.slice(0, maxLooks).map((c) => ({ ...c }));
  const dropped = input.slice(maxLooks).map((c) => ({ ...c }));

  const used = new Set<string>();
  const assignedIds = new Set<string>();

  // 1. Honor manually locked looks first.
  for (const c of kept) {
    if (c.lookLocked && isCastLookId(c.lookId) && !used.has(c.lookId)) {
      used.add(c.lookId);
      assignedIds.add(c.id);
    }
  }

  // 2. Prioritize remaining characters deterministically: main first, then mentions desc, then id asc.
  const remaining = kept
    .filter((c) => !assignedIds.has(c.id))
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === 'main' ? -1 : 1;
      if (b.mentions !== a.mentions) return b.mentions - a.mentions;
      return a.id.localeCompare(b.id);
    });

  for (const c of remaining) {
    const suggested = opts?.suggestions?.[c.id];
    const validSuggested = suggested && isCastLookId(suggested) ? suggested : undefined;

    let bestLookId: string | null = null;
    let bestScore = -Infinity;

    for (const look of CAST_LOOKS) {
      if (used.has(look.id)) continue;
      const score = scoreLookForCharacter(look.id, c, validSuggested);
      if (score > bestScore) {
        bestScore = score;
        bestLookId = look.id;
      }
    }

    if (bestLookId) {
      c.lookId = bestLookId;
      used.add(bestLookId);
      assignedIds.add(c.id);
    }
  }

  return { characters: kept, dropped };
}

/**
 * Assigns `newLookId` to `targetId`. If another character already wears `newLookId`,
 * swaps the two looks cleanly so cast looks stay distinct.
 */
export function swapCharacterLook(
  characters: readonly FilmCharacter[],
  targetId: string,
  newLookId: string,
  lockTarget = true
): FilmCharacter[] {
  if (!isCastLookId(newLookId)) return characters.map((c) => ({ ...c }));
  const target = characters.find((c) => c.id === targetId);
  if (!target) return characters.map((c) => ({ ...c }));
  if (target.lookId === newLookId) {
    return characters.map((c) => (c.id === targetId ? { ...c, lookLocked: lockTarget } : { ...c }));
  }

  const prevLookId = target.lookId;
  const holder = characters.find((c) => c.id !== targetId && c.lookId === newLookId);

  return characters.map((c) => {
    if (c.id === targetId) {
      return { ...c, lookId: newLookId, lookLocked: lockTarget };
    }
    if (holder && c.id === holder.id) {
      return { ...c, lookId: prevLookId };
    }
    return { ...c };
  });
}
