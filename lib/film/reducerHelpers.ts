// Pure testable state helpers for editing ScriptAnalysis characters & scenes.
import { assignCast, swapCharacterLook } from './analysis/cast.ts';
import {
  normalizeNameKey,
  scanCharacterMentions,
  slugifyCharacterId,
  stripControlChars,
} from './analysis/textMatch.ts';
import { clampHourForSet, isCastLookId, isFilmSetId } from './castLooks.ts';
import {
  FILM_ANALYSIS_LIMITS,
  type AgeHint,
  type CharRole,
  type FilmCharacter,
  type FilmHour,
  type FilmSetId,
  type ScriptAnalysis,
  type TimingResult,
} from './types.ts';

export interface PatchCharacterInput {
  name?: string;
  role?: CharRole;
  summary?: string;
  ageHint?: AgeHint;
  lookId?: string;
  lookLocked?: boolean;
}

export function applyPatchCharacter(
  analysis: ScriptAnalysis,
  characterId: string,
  patch: PatchCharacterInput,
  scriptText: string,
  timing?: TimingResult
): ScriptAnalysis {
  let characters = analysis.characters.map((c) => ({ ...c }));
  const target = characters.find((c) => c.id === characterId);
  if (!target) return analysis;

  if (patch.name !== undefined) {
    const cleaned = stripControlChars(patch.name).slice(0, FILM_ANALYSIS_LIMITS.maxNameChars);
    if (cleaned) {
      target.name = cleaned;
      const scan = scanCharacterMentions(cleaned, scriptText, timing?.sentences ?? []);
      target.mentions = scan.mentions;
      target.inScript = scan.inScript;
    }
  }
  if (patch.role !== undefined) {
    target.role = patch.role;
  }
  if (patch.summary !== undefined) {
    target.summary = stripControlChars(patch.summary).slice(0, FILM_ANALYSIS_LIMITS.maxSummaryChars);
  }
  if (patch.ageHint !== undefined) {
    target.ageHint = patch.ageHint;
  }
  if (patch.lookId !== undefined && isCastLookId(patch.lookId)) {
    const lock = patch.lookLocked ?? true;
    characters = swapCharacterLook(characters, characterId, patch.lookId, lock);
  } else if (patch.lookLocked !== undefined) {
    target.lookLocked = patch.lookLocked;
  }

  return {
    ...analysis,
    characters,
  };
}

export interface AddCharacterInput {
  name: string;
  role: CharRole;
  summary?: string;
  ageHint?: AgeHint;
  /** Pass undefined / 'auto' to pick the next free look automatically. */
  lookId?: string;
}

export function applyAddCharacter(
  analysis: ScriptAnalysis,
  input: AddCharacterInput,
  scriptText: string,
  timing?: TimingResult
): { analysis: ScriptAnalysis; addedId: string | null; error?: string } {
  if (analysis.characters.length >= FILM_ANALYSIS_LIMITS.maxTotalCharacters) {
    return {
      analysis,
      addedId: null,
      error: `Up to ${FILM_ANALYSIS_LIMITS.maxTotalCharacters} characters are supported right now.`,
    };
  }

  const name = stripControlChars(input.name).slice(0, FILM_ANALYSIS_LIMITS.maxNameChars);
  if (!name) {
    return { analysis, addedId: null, error: 'Enter a character name first.' };
  }

  const key = normalizeNameKey(name);
  if (analysis.characters.some((c) => normalizeNameKey(c.name) === key)) {
    return { analysis, addedId: null, error: 'A character with that name already exists.' };
  }

  let idx = analysis.characters.length + 1;
  while (analysis.characters.some((c) => c.id === slugifyCharacterId(idx, 'u'))) {
    idx += 1;
  }
  const id = slugifyCharacterId(idx, 'u');
  const scan = scanCharacterMentions(name, scriptText, timing?.sentences ?? []);

  const wantsAuto = !input.lookId || input.lookId === 'auto' || !isCastLookId(input.lookId);
  const usedLooks = new Set(analysis.characters.map((c) => c.lookId));

  let chosenLook = wantsAuto ? '' : input.lookId!;
  if (!wantsAuto && usedLooks.has(chosenLook)) {
    return {
      analysis,
      addedId: null,
      error: 'That look is already used by another character. Pick a free look or choose Auto.',
    };
  }

  const newChar: FilmCharacter = {
    id,
    name,
    role: input.role,
    summary: stripControlChars(input.summary ?? '').slice(0, FILM_ANALYSIS_LIMITS.maxSummaryChars),
    ageHint: input.ageHint ?? 'adult',
    lookId: chosenLook || 'deckhand',
    lookLocked: !wantsAuto,
    mentions: scan.mentions,
    sceneIds: [],
    origin: 'user',
    inScript: scan.inScript,
  };

  let nextChars: FilmCharacter[];
  if (wantsAuto) {
    // Keep existing characters untouched by temporarily locking them during auto-pick for the new char.
    const lockedExisting = analysis.characters.map((c) => ({ ...c, lookLocked: true }));
    const assigned = assignCast([...lockedExisting, newChar]);
    // Restore original lock flags on existing characters.
    const origLockMap = new Map(analysis.characters.map((c) => [c.id, c.lookLocked]));
    nextChars = assigned.characters.map((c) =>
      c.id === id ? c : { ...c, lookLocked: origLockMap.get(c.id) ?? false }
    );
  } else {
    nextChars = [...analysis.characters.map((c) => ({ ...c })), newChar];
  }

  // Attach new character to scenes containing mentioned sentences (respecting max 3 per scene).
  const mentionSet = new Set(scan.sentenceIds);
  const scenes = analysis.scenes.map((sc) => {
    if (
      sc.characterIds.length < FILM_ANALYSIS_LIMITS.maxCharsPerScene &&
      sc.sentenceIds.some((sid) => mentionSet.has(sid))
    ) {
      return { ...sc, characterIds: [...sc.characterIds, id] };
    }
    return sc;
  });

  const finalChars = nextChars.map((c) =>
    c.id === id
      ? { ...c, sceneIds: scenes.filter((sc) => sc.characterIds.includes(id)).map((sc) => sc.id) }
      : c
  );

  return {
    analysis: {
      ...analysis,
      characters: finalChars,
      scenes,
    },
    addedId: id,
  };
}

export function applyRemoveCharacter(
  analysis: ScriptAnalysis,
  characterId: string
): ScriptAnalysis {
  if (analysis.characters.length <= 1) {
    return analysis;
  }
  const nextChars = analysis.characters.filter((c) => c.id !== characterId);
  if (nextChars.length === analysis.characters.length) return analysis;

  const nextScenes = analysis.scenes.map((sc) => ({
    ...sc,
    characterIds: sc.characterIds.filter((id) => id !== characterId),
  }));
  const nextTags = analysis.sentenceTags.map((t) => ({
    ...t,
    ...(t.speakerId === characterId ? { speakerId: undefined } : {}),
    characterIds: t.characterIds.filter((id) => id !== characterId),
  }));

  return {
    ...analysis,
    characters: nextChars,
    scenes: nextScenes,
    sentenceTags: nextTags,
  };
}

export function applySetAutoAi(analysis: ScriptAnalysis, autoAi: boolean): ScriptAnalysis {
  if (!autoAi) {
    return { ...analysis, autoAi: false };
  }
  // When turning Auto AI ON, re-assign unlocked looks deterministically while preserving lookLocked.
  const assigned = assignCast(analysis.characters);
  return {
    ...analysis,
    autoAi: true,
    characters: assigned.characters,
  };
}

export function applySceneLocation(
  analysis: ScriptAnalysis,
  sceneId: string,
  setId: FilmSetId,
  hour: FilmHour
): ScriptAnalysis {
  if (!isFilmSetId(setId)) return analysis;
  const clampedHour = clampHourForSet(setId, hour);
  return {
    ...analysis,
    scenes: analysis.scenes.map((sc) =>
      sc.id === sceneId ? { ...sc, setId, hour: clampedHour } : sc
    ),
  };
}

/** True if the user manually added a character, locked a look, or customized a scene location. */
export function hasManualCharacterEdits(analysis: ScriptAnalysis | undefined): boolean {
  if (!analysis) return false;
  return analysis.characters.some((c) => c.origin === 'user' || c.lookLocked);
}
