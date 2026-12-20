// Pure testable state helpers for editing ScriptAnalysis characters & scenes.
import { assignCast, swapCharacterLook } from './analysis/cast.ts';
import {
  normalizeNameKey,
  scanCharacterMentions,
  slugifyCharacterId,
  stripControlChars,
} from './analysis/textMatch.ts';
import {
  clampHourForSet,
  effectiveScriptHash,
  isCastLookId,
  isFilmSetId,
} from './castLooks.ts';
import { isPlanStale } from './plan/signature.ts';
import {
  FILM_ANALYSIS_LIMITS,
  FILM_LIMITS,
  type AgeHint,
  type CharRole,
  type FilmCharacter,
  type FilmDraft,
  type FilmExportState,
  type FilmHour,
  type FilmSetId,
  type FilmStep,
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
): { analysis: ScriptAnalysis; error?: string } {
  let characters = analysis.characters.map((c) => ({ ...c }));
  const target = characters.find((c) => c.id === characterId);
  if (!target) return { analysis };

  if (patch.name !== undefined) {
    const cleaned = stripControlChars(patch.name).slice(0, FILM_ANALYSIS_LIMITS.maxNameChars);
    if (!cleaned) {
      return { analysis, error: 'Enter a character name.' };
    }
    const nextKey = normalizeNameKey(cleaned);
    if (
      nextKey &&
      characters.some((c) => c.id !== characterId && normalizeNameKey(c.name) === nextKey)
    ) {
      return { analysis, error: `A character named "${cleaned}" already exists.` };
    }
    target.name = cleaned;
    const scan = scanCharacterMentions(cleaned, scriptText, timing?.sentences ?? []);
    target.mentions = scan.mentions;
    target.inScript = scan.inScript;
  }

  if (patch.role !== undefined && patch.role !== target.role) {
    const targetRoleCount = characters.filter(
      (c) => c.id !== characterId && c.role === patch.role
    ).length;
    if (patch.role === 'main' && targetRoleCount >= FILM_ANALYSIS_LIMITS.maxMainCharacters) {
      return {
        analysis,
        error: `You can have up to ${FILM_ANALYSIS_LIMITS.maxMainCharacters} main characters.`,
      };
    }
    if (
      patch.role === 'supporting' &&
      targetRoleCount >= FILM_ANALYSIS_LIMITS.maxSupportingCharacters
    ) {
      return {
        analysis,
        error: `You can have up to ${FILM_ANALYSIS_LIMITS.maxSupportingCharacters} supporting characters.`,
      };
    }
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
    analysis: {
      ...analysis,
      characters,
      edited: true,
    },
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

  // Enforce role caps gracefully if user picks main/supporting when full
  const roleCount = analysis.characters.filter((c) => c.role === input.role).length;
  if (input.role === 'main' && roleCount >= FILM_ANALYSIS_LIMITS.maxMainCharacters) {
    return {
      analysis,
      addedId: null,
      error: `You can have up to ${FILM_ANALYSIS_LIMITS.maxMainCharacters} main characters. Switch role to Supporting.`,
    };
  }
  if (input.role === 'supporting' && roleCount >= FILM_ANALYSIS_LIMITS.maxSupportingCharacters) {
    return {
      analysis,
      addedId: null,
      error: `You can have up to ${FILM_ANALYSIS_LIMITS.maxSupportingCharacters} supporting characters. Switch role to Main.`,
    };
  }

  let idx = analysis.characters.length + 1;
  while (analysis.characters.some((c) => c.id === slugifyCharacterId(idx, 'u'))) {
    idx += 1;
  }
  const id = slugifyCharacterId(idx, 'u');
  const scan = scanCharacterMentions(name, scriptText, timing?.sentences ?? []);

  const wantsAuto = !input.lookId || input.lookId === 'auto' || !isCastLookId(input.lookId);
  const usedLooks = new Set(analysis.characters.map((c) => c.lookId));

  const chosenLook = wantsAuto ? '' : input.lookId!;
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
    const lockedExisting = analysis.characters.map((c) => ({ ...c, lookLocked: true }));
    const assigned = assignCast([...lockedExisting, newChar]);
    const origLockMap = new Map(analysis.characters.map((c) => [c.id, c.lookLocked]));
    nextChars = assigned.characters.map((c) =>
      c.id === id ? c : { ...c, lookLocked: origLockMap.get(c.id) ?? false }
    );
  } else {
    nextChars = [...analysis.characters.map((c) => ({ ...c })), newChar];
  }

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
      edited: true,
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
    edited: true,
  };
}

export function applySetAutoAi(analysis: ScriptAnalysis, autoAi: boolean): ScriptAnalysis {
  if (!autoAi) {
    return { ...analysis, autoAi: false, edited: true };
  }
  const assigned = assignCast(analysis.characters);
  return {
    ...analysis,
    autoAi: true,
    characters: assigned.characters,
    edited: true,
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
    edited: true,
  };
}

/** True if the user manually edited characters, roles, looks, or scene locations. */
export function hasManualCharacterEdits(analysis: ScriptAnalysis | undefined): boolean {
  if (!analysis) return false;
  return Boolean(
    analysis.edited || analysis.characters.some((c) => c.origin === 'user' || c.lookLocked)
  );
}

/**
 * Clamps a persisted draft's `step` so corrupt/partial drafts never land on a
 * later step whose prerequisites are missing or stale.
 */
export function clampStepForDraft(draft: FilmDraft): FilmStep {
  const voiceReady = Boolean(
    draft.voice &&
      draft.voiceAnalysis &&
      draft.timing &&
      draft.timing.sentences.length >= 1 &&
      draft.scriptText.trim().length >= FILM_LIMITS.minScriptChars
  );

  if (!voiceReady) return 'voice';
  if (draft.step === 'voice' || draft.step === 'characters') return draft.step;

  const currentHash = effectiveScriptHash(draft.scriptText, draft.timing, draft.analysis);
  const analysisReady = Boolean(
    draft.analysis &&
      draft.analysis.characters.length >= 1 &&
      draft.characterStepConfirmed &&
      draft.analysis.scriptHash === currentHash
  );

  if (!analysisReady) return 'characters';
  if (draft.step === 'plan') return 'plan';

  const planReady = Boolean(
    draft.plan &&
      draft.plan.scenes.length >= 1 &&
      draft.plan.scenes.every((s) => s.status === 'ready' || s.status === 'basic') &&
      draft.planConfirmed &&
      !isPlanStale(draft.plan, draft)
  );

  if (!planReady) return 'plan';
  if (draft.step === 'create') return 'create';

  const doneReady = draft.export?.status === 'done' && Boolean(draft.export.videoId);
  return doneReady ? 'done' : 'create';
}

export function applyExportStart(
  draft: FilmDraft,
  resolution: FilmExportState['resolution'],
  now = Date.now()
): FilmDraft {
  return {
    ...draft,
    export: {
      status: 'running',
      resolution,
    },
    updatedAt: now,
  };
}

export function applyExportDone(
  draft: FilmDraft,
  params: {
    resolution: FilmExportState['resolution'];
    videoId: string;
    hasAudio?: boolean;
    audioCodec?: 'aac' | 'opus' | null;
  },
  now = Date.now()
): FilmDraft {
  return {
    ...draft,
    step: 'done',
    export: {
      status: 'done',
      resolution: params.resolution,
      finishedAt: now,
      videoId: params.videoId,
      ...(params.hasAudio !== undefined ? { hasAudio: params.hasAudio } : {}),
      ...(params.audioCodec !== undefined ? { audioCodec: params.audioCodec } : {}),
    },
    updatedAt: now,
  };
}

export function applyExportError(
  draft: FilmDraft,
  resolution: FilmExportState['resolution'],
  errorKind: NonNullable<FilmExportState['errorKind']>,
  now = Date.now()
): FilmDraft {
  return {
    ...draft,
    export: {
      status: errorKind === 'cancelled' ? 'idle' : 'error',
      resolution,
      ...(errorKind === 'cancelled' ? {} : { errorKind }),
    },
    updatedAt: now,
  };
}

export function applyExportReset(draft: FilmDraft, now = Date.now()): FilmDraft {
  return {
    ...draft,
    export: undefined,
    updatedAt: now,
  };
}
