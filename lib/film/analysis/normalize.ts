// Deterministic normalization & repair for raw LLM script analysis output.
import {
  clampHourForSet,
  computeScriptHash,
  isFilmSetId,
} from '../castLooks.ts';
import {
  FILM_ANALYSIS_LIMITS,
  type AgeHint,
  type CharRole,
  type FilmCharacter,
  type FilmScene,
  type FilmSceneExtra,
  type FilmSetId,
  type Lang,
  type ScriptAnalysis,
  type SentenceTag,
  type SentenceTime,
  type TimingResult,
  type VoiceAnalysis,
} from '../types.ts';
import { assignCast } from './cast.ts';
import type { LlmAnalysisRaw } from './schema.ts';
import {
  normalizeNameKey,
  scanCharacterMentions,
  slugifyCharacterId,
  stripControlChars,
} from './textMatch.ts';

function normalizeAgeHint(raw: string | undefined): AgeHint {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'child' || s === 'kid' || s === 'young') return 'child';
  if (s === 'elder' || s === 'old' || s === 'senior') return 'elder';
  return 'adult';
}

function normalizeRole(raw: string | undefined): CharRole {
  const s = (raw ?? '').trim().toLowerCase();
  return s === 'supporting' || s === 'support' || s === 'secondary' ? 'supporting' : 'main';
}

function clampText(raw: string | undefined, maxLen: number, fallback = ''): string {
  if (!raw) return fallback;
  const cleaned = stripControlChars(raw);
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() : cleaned;
}

function pickSetId(raw: string | undefined): { setId: FilmSetId; fellBack?: string } {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (isFilmSetId(cleaned)) return { setId: cleaned };
  return {
    setId: 'town-street',
    ...(cleaned ? { fellBack: cleaned } : {}),
  };
}

function defaultHeroName(language: Lang): string {
  return language === 'bn' ? 'নায়ক' : 'Hero';
}

function buildContiguousRanges(
  sentences: readonly SentenceTime[],
  rawScenes: NonNullable<LlmAnalysisRaw['scenes']>
): Array<{
  sentenceIndices: number[];
  title?: string;
  setId?: string;
  hour?: string;
  characterIds?: string[];
  extras?: Array<{ label: string; count?: number | string; hint?: string }>;
  mood?: string;
}> {
  const total = sentences.length;
  if (total === 0) return [];

  const indexById = new Map<string, number>();
  sentences.forEach((s, i) => indexById.set(s.id, i));

  // First try to anchor each raw scene at its first valid sentence index.
  const seeded: Array<{
    startIdx: number;
    scene: NonNullable<LlmAnalysisRaw['scenes']>[number];
  }> = [];

  for (const sc of rawScenes) {
    if (!sc.sentenceIds?.length) continue;
    let minIdx = Infinity;
    for (const sid of sc.sentenceIds) {
      const idx = indexById.get(sid);
      if (idx !== undefined && idx < minIdx) minIdx = idx;
    }
    if (Number.isFinite(minIdx)) {
      seeded.push({ startIdx: minIdx, scene: sc });
    }
  }

  seeded.sort((a, b) => a.startIdx - b.startIdx);

  // Dedupe scenes sharing the same startIdx.
  const uniqueStarts: typeof seeded = [];
  for (const item of seeded) {
    if (uniqueStarts.length === 0 || uniqueStarts[uniqueStarts.length - 1].startIdx < item.startIdx) {
      uniqueStarts.push(item);
    }
  }

  let ranges: Array<{
    start: number;
    end: number; // exclusive
    scene?: NonNullable<LlmAnalysisRaw['scenes']>[number];
  }> = [];

  if (uniqueStarts.length === 0) {
    ranges.push({ start: 0, end: total, scene: rawScenes[0] });
  } else {
    // Ensure coverage starts at 0.
    for (let i = 0; i < uniqueStarts.length; i += 1) {
      const start = i === 0 ? 0 : uniqueStarts[i].startIdx;
      const end = i + 1 < uniqueStarts.length ? uniqueStarts[i + 1].startIdx : total;
      if (end > start) {
        ranges.push({ start, end, scene: uniqueStarts[i].scene });
      }
    }
  }

  const rangeDur = (r: { start: number; end: number }) =>
    sentences[r.end - 1].end - sentences[r.start].start;

  // Split any range longer than maxSceneSec (30 s) when it has multiple sentences.
  const splitRanges: typeof ranges = [];
  for (const r of ranges) {
    if (r.end - r.start <= 1 || rangeDur(r) <= FILM_ANALYSIS_LIMITS.maxSceneSec) {
      splitRanges.push(r);
      continue;
    }
    let curStart = r.start;
    while (curStart < r.end) {
      let curEnd = curStart + 1;
      while (curEnd < r.end) {
        const nextDur = sentences[curEnd].end - sentences[curStart].start;
        if (nextDur > FILM_ANALYSIS_LIMITS.maxSceneSec && curEnd - curStart >= 1) {
          break;
        }
        curEnd += 1;
      }
      splitRanges.push({ start: curStart, end: curEnd, scene: r.scene });
      curStart = curEnd;
    }
  }
  ranges = splitRanges;

  // Merge ranges shorter than minSceneSec (10 s) into a neighbor when total duration allows.
  let merged = true;
  while (merged && ranges.length > 1) {
    merged = false;
    for (let i = 0; i < ranges.length; i += 1) {
      if (rangeDur(ranges[i]) < FILM_ANALYSIS_LIMITS.minSceneSec) {
        const prev = i > 0 ? ranges[i - 1] : null;
        const next = i + 1 < ranges.length ? ranges[i + 1] : null;
        const prevDur = prev ? sentences[ranges[i].end - 1].end - sentences[prev.start].start : Infinity;
        const nextDur = next ? sentences[next.end - 1].end - sentences[ranges[i].start].start : Infinity;

        if (prev && prevDur <= nextDur && prevDur <= FILM_ANALYSIS_LIMITS.maxSceneSec) {
          prev.end = ranges[i].end;
          ranges.splice(i, 1);
          merged = true;
          break;
        }
        if (next && nextDur <= FILM_ANALYSIS_LIMITS.maxSceneSec) {
          next.start = ranges[i].start;
          ranges.splice(i, 1);
          merged = true;
          break;
        }
      }
    }
  }

  // Enforce maxScenes (8) by merging the shortest adjacent pair.
  while (ranges.length > FILM_ANALYSIS_LIMITS.maxScenes) {
    let bestIdx = 0;
    let bestCombined = Infinity;
    for (let i = 0; i < ranges.length - 1; i += 1) {
      const combined = sentences[ranges[i + 1].end - 1].end - sentences[ranges[i].start].start;
      if (combined < bestCombined) {
        bestCombined = combined;
        bestIdx = i;
      }
    }
    ranges[bestIdx].end = ranges[bestIdx + 1].end;
    ranges.splice(bestIdx + 1, 1);
  }

  return ranges.map((r) => {
    const sentenceIndices: number[] = [];
    for (let i = r.start; i < r.end; i += 1) sentenceIndices.push(i);
    return {
      sentenceIndices,
      title: r.scene?.title,
      setId: r.scene?.setId,
      hour: r.scene?.hour,
      characterIds: r.scene?.characterIds,
      extras: r.scene?.extras,
      mood: r.scene?.mood,
    };
  });
}

function normalizeExtras(
  rawExtras: Array<{ label: string; count?: number | string; hint?: string }> | undefined
): FilmSceneExtra[] {
  if (!rawExtras || rawExtras.length === 0) return [];
  const out: FilmSceneExtra[] = [];
  for (const ex of rawExtras) {
    const label = clampText(ex.label, 32);
    if (!label) continue;
    const parsedNum = typeof ex.count === 'number' ? ex.count : Number(ex.count);
    const count = Number.isFinite(parsedNum)
      ? Math.max(
          FILM_ANALYSIS_LIMITS.minExtraCount,
          Math.min(FILM_ANALYSIS_LIMITS.maxExtraCount, Math.round(parsedNum))
        )
      : 2;
    const hint = clampText(ex.hint, 60) || undefined;
    out.push(hint ? { label, count, hint } : { label, count });
    if (out.length >= FILM_ANALYSIS_LIMITS.maxExtraGroups) break;
  }
  return out;
}

export interface NormalizeAnalysisInput {
  raw: LlmAnalysisRaw;
  scriptText: string;
  timing: TimingResult;
  voiceAnalysis?: VoiceAnalysis;
  language: Lang;
  modelId: string;
  now?: number;
}

export function normalizeAnalysis(input: NormalizeAnalysisInput): ScriptAnalysis {
  const { raw, scriptText, timing, voiceAnalysis, language, modelId } = input;
  const now = input.now ?? Date.now();
  const sentences = timing.sentences;
  const notes: string[] = [];

  // 1. Validate, deduplicate, and ground characters against the real script.
  const seenKeys = new Set<string>();
  const oldIdToNewId = new Map<string, string>();
  const suggestions: Record<string, string | undefined> = {};
  const mentionsByNewId = new Map<string, Set<string>>();
  const candidates: FilmCharacter[] = [];

  for (const rc of raw.characters ?? []) {
    const name = clampText(rc.name, FILM_ANALYSIS_LIMITS.maxNameChars);
    if (!name) continue;
    const key = normalizeNameKey(name);
    if (!key) continue;

    if (seenKeys.has(key)) {
      if (rc.id) {
        const existing = candidates.find((c) => normalizeNameKey(c.name) === key);
        if (existing) oldIdToNewId.set(rc.id, existing.id);
      }
      continue;
    }

    const scan = scanCharacterMentions(name, scriptText, sentences);
    if (!scan.inScript) {
      // Remove hallucinated characters not present in script text.
      continue;
    }

    seenKeys.add(key);
    const id = slugifyCharacterId(candidates.length + 1, 'c');
    if (rc.id) oldIdToNewId.set(rc.id, id);
    oldIdToNewId.set(id, id);
    mentionsByNewId.set(id, new Set(scan.sentenceIds));

    const suggested = (rc.suggestedLook ?? rc.lookId ?? '').trim().toLowerCase() || undefined;
    suggestions[id] = suggested;

    candidates.push({
      id,
      name,
      role: normalizeRole(rc.role),
      summary: clampText(
        rc.summary,
        FILM_ANALYSIS_LIMITS.maxSummaryChars,
        language === 'bn' ? 'গল্পের চরিত্র' : 'Character from the script'
      ),
      ageHint: normalizeAgeHint(rc.ageHint),
      lookId: suggested ?? 'captain',
      lookLocked: false,
      mentions: scan.mentions,
      sceneIds: [],
      origin: 'ai',
      inScript: true,
    });
  }

  // Ensure at least 1 character always exists.
  if (candidates.length === 0) {
    const heroName = defaultHeroName(language);
    candidates.push({
      id: 'c1',
      name: heroName,
      role: 'main',
      summary: language === 'bn' ? 'গল্পের মূল চরিত্র' : 'Lead character',
      ageHint: 'adult',
      lookId: 'captain',
      lookLocked: false,
      mentions: 0,
      sceneIds: [],
      origin: 'ai',
      inScript: false,
    });
    suggestions.c1 = 'captain';
    notes.push(
      language === 'bn'
        ? 'স্ক্রিপ্টে নির্দিষ্ট নাম পাওয়া যায়নি, তাই একজন মূল চরিত্র যোগ করা হয়েছে।'
        : 'No named characters stood out in the script, so a lead character was added.'
    );
  }

  // 2. Sort deterministically & enforce role caps (<= 4 main, <= 3 supporting, <= 7 total).
  const sorted = candidates.slice().sort((a, b) => {
    if (a.role !== b.role) return a.role === 'main' ? -1 : 1;
    if (b.mentions !== a.mentions) return b.mentions - a.mentions;
    return a.id.localeCompare(b.id);
  });

  let mainCount = 0;
  for (const c of sorted) {
    if (c.role === 'main') {
      if (mainCount < FILM_ANALYSIS_LIMITS.maxMainCharacters) {
        mainCount += 1;
      } else {
        c.role = 'supporting';
      }
    }
  }

  const assigned = assignCast(sorted, { suggestions });
  const characters = assigned.characters;
  const droppedCount = assigned.dropped.length;
  if (droppedCount > 0) {
    notes.push(
      `Only ${FILM_ANALYSIS_LIMITS.maxTotalCharacters} distinct looks are available right now; ${droppedCount} extra character${droppedCount === 1 ? ' was' : 's were'} dropped.`
    );
  }

  const activeIds = new Set(characters.map((c) => c.id));
  const mapCharId = (oldId: string | undefined): string | null => {
    if (!oldId) return null;
    const mapped = oldIdToNewId.get(oldId) ?? oldId;
    return activeIds.has(mapped) ? mapped : null;
  };

  // 3. Build contiguous scenes covering ALL sentences and spanning the voice speech window.
  const ranges = buildContiguousRanges(sentences, raw.scenes ?? []);
  const windowStart =
    voiceAnalysis && Number.isFinite(voiceAnalysis.speechStart)
      ? Math.max(0, voiceAnalysis.speechStart)
      : sentences[0]?.start ?? 0;
  const windowEnd =
    voiceAnalysis && Number.isFinite(voiceAnalysis.speechEnd)
      ? Math.max(windowStart, voiceAnalysis.speechEnd)
      : sentences[sentences.length - 1]?.end ?? windowStart;

  const scenes: FilmScene[] = [];
  let trimmedSceneChars = false;

  for (let i = 0; i < ranges.length; i += 1) {
    const r = ranges[i];
    const id = `sc${i + 1}`;
    const sentenceIds = r.sentenceIndices.map((idx) => sentences[idx].id);
    const start = i === 0 ? windowStart : sentences[r.sentenceIndices[0]].start;
    const end =
      i === ranges.length - 1
        ? windowEnd
        : sentences[r.sentenceIndices[r.sentenceIndices.length - 1]].end;

    const pickedSet = pickSetId(r.setId);
    const setId = pickedSet.setId;
    if (pickedSet.fellBack) {
      notes.push(`Location "${pickedSet.fellBack}" was unavailable — used Town Street.`);
    }
    const hour = clampHourForSet(setId, r.hour);

    // Map LLM characterIds, falling back to characters mentioned in these sentences.
    const sceneCharSet = new Set<string>();
    const rawCount = (r.characterIds ?? []).length;
    for (const oldId of r.characterIds ?? []) {
      const mapped = mapCharId(oldId);
      if (mapped) sceneCharSet.add(mapped);
    }
    if (rawCount > FILM_ANALYSIS_LIMITS.maxCharsPerScene) {
      trimmedSceneChars = true;
    }

    if (sceneCharSet.size === 0) {
      for (const c of characters) {
        const cSents = mentionsByNewId.get(c.id);
        if (cSents && sentenceIds.some((sid) => cSents.has(sid))) {
          sceneCharSet.add(c.id);
        }
      }
    }
    if (sceneCharSet.size === 0 && characters.length > 0) {
      sceneCharSet.add(characters[0].id);
    }

    const fullSceneChars = Array.from(sceneCharSet);
    if (fullSceneChars.length > FILM_ANALYSIS_LIMITS.maxCharsPerScene) {
      trimmedSceneChars = true;
    }
    const characterIds = fullSceneChars.slice(0, FILM_ANALYSIS_LIMITS.maxCharsPerScene);

    const extras = normalizeExtras(r.extras);
    const mood = clampText(r.mood, 24) || undefined;
    const title = clampText(
      r.title,
      FILM_ANALYSIS_LIMITS.maxSceneTitleChars,
      `Scene ${i + 1}`
    );

    scenes.push({
      id,
      title,
      start: Number(start.toFixed(3)),
      end: Number(Math.max(start, end).toFixed(3)),
      sentenceIds,
      setId,
      hour,
      characterIds,
      extras,
      ...(mood ? { mood } : {}),
    });
  }

  if (trimmedSceneChars) {
    notes.push('Each scene shows up to 3 characters at once; extra people appear as background.');
  }

  // 4. Attach sceneIds back to each character.
  const finalCharacters: FilmCharacter[] = characters.map((c) => ({
    ...c,
    sceneIds: scenes.filter((sc) => sc.characterIds.includes(c.id)).map((sc) => sc.id),
  }));

  // 5. Normalize sentenceTags.
  const rawTagMap = new Map<string, NonNullable<LlmAnalysisRaw['sentenceTags']>[number]>();
  for (const tag of raw.sentenceTags ?? []) {
    if (tag.sentenceId) rawTagMap.set(tag.sentenceId, tag);
  }
  const sentenceTags: SentenceTag[] = sentences.map((s) => {
    const rawTag = rawTagMap.get(s.id);
    const charSet = new Set<string>();
    for (const oldId of rawTag?.characterIds ?? []) {
      const mapped = mapCharId(oldId);
      if (mapped) charSet.add(mapped);
    }
    // Backfill from deterministic mention scanner.
    for (const c of finalCharacters) {
      if (mentionsByNewId.get(c.id)?.has(s.id)) {
        charSet.add(c.id);
      }
    }
    const speakerId = mapCharId(rawTag?.speakerId ?? undefined) ?? undefined;
    return {
      sentenceId: s.id,
      ...(speakerId ? { speakerId } : {}),
      characterIds: Array.from(charSet).slice(0, FILM_ANALYSIS_LIMITS.maxCharsPerScene),
    };
  });

  const logline = clampText(
    raw.logline,
    FILM_ANALYSIS_LIMITS.maxLoglineChars,
    sentences[0]?.text ? clampText(sentences[0].text, FILM_ANALYSIS_LIMITS.maxLoglineChars) : ''
  );

  const analyzedBounds: Array<[number, number]> = sentences.map((s) => [
    Math.round(s.start * 10) / 10,
    Math.round(s.end * 10) / 10,
  ]);

  return {
    v: 1,
    analyzedAt: now,
    scriptHash: computeScriptHash(scriptText, timing, analyzedBounds),
    modelId,
    logline,
    characters: finalCharacters,
    scenes,
    sentenceTags,
    autoAi: true,
    source: 'ai',
    edited: false,
    analyzedBounds,
    ...(droppedCount > 0 ? { droppedCount } : {}),
    ...(notes.length > 0 ? { notes } : {}),
  };
}
