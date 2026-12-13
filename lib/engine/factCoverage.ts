import {
  extractSourceFacts,
  type ExtractedSourceFacts,
  normalizeDigitsToLatin,
} from '@/lib/engine/scriptFacts';
import type { ScriptBeat, ScriptMap } from '@/lib/engine/analysis';

export type { ExtractedSourceFacts };
export { extractSourceFacts, normalizeDigitsToLatin };

export interface BeatCoverageSceneInput {
  id: string;
  label?: string;
  visualConcept?: string;
  primaryText?: string;
  secondaryText?: string;
  narration?: string;
  beatIds?: string[];
}

export interface BeatCoverageReport {
  totalBeats: number;
  coveredBeatIds: string[];
  uncoveredBeatIds: string[];
  uncoveredBeats: ScriptBeat[];
  beatCoveragePct: number;
  factsCoveredPct: number;
  matchedNumbers: string[];
  missingNumbers: string[];
  matchedEntities: string[];
  missingEntities: string[];
  usedExplicitBeatIds: boolean;
}

function extractSignificantTokens(text: string): string[] {
  const normalized = normalizeDigitsToLatin(text || '').toLowerCase();
  const raw = normalized
    .replace(/[.,!?।॥؟"“”'‘’()[\]{}:;—–\-\/]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return raw.filter((tok) => {
    if (/^\d+(?:\.\d+)?$/.test(tok)) return true;
    if (/[\u0980-\u09FF\u0900-\u097F\u0600-\u06FF]/.test(tok)) {
      return tok.length >= 2;
    }
    return tok.length >= 3;
  });
}

function extractCanonicalNumbers(text: string): Set<string> {
  const set = new Set<string>();
  const norm = normalizeDigitsToLatin(text || '');
  for (const m of norm.match(/\d+(?:\.\d+)?/g) ?? []) {
    const canon = m.includes('.') ? String(Number(m)) : String(parseInt(m, 10));
    if (canon && canon !== 'NaN') set.add(canon);
  }
  return set;
}

/**
 * Evaluates beat-by-beat and fact-by-fact coverage between a ScriptMap and planned scenes
 * (plus optional generated JS code).
 */
export function evaluateBeatCoverage(params: {
  scriptMap: ScriptMap;
  scenes: BeatCoverageSceneInput[];
  generatedCode?: string;
}): BeatCoverageReport {
  const { scriptMap, scenes, generatedCode } = params;
  const beats = scriptMap.beats;
  if (beats.length === 0) {
    return {
      totalBeats: 0,
      coveredBeatIds: [],
      uncoveredBeatIds: [],
      uncoveredBeats: [],
      beatCoveragePct: 100,
      factsCoveredPct: 100,
      matchedNumbers: [],
      missingNumbers: [],
      matchedEntities: [],
      missingEntities: [],
      usedExplicitBeatIds: false,
    };
  }

  const usedExplicitBeatIds = scenes.some(
    (s) => Array.isArray(s.beatIds) && s.beatIds.length > 0
  );

  const explicitCoveredSet = new Set<string>();
  if (usedExplicitBeatIds) {
    for (const sc of scenes) {
      if (!Array.isArray(sc.beatIds)) continue;
      for (const bid of sc.beatIds) {
        if (typeof bid === 'string' && bid.trim()) {
          explicitCoveredSet.add(bid.trim());
        }
      }
    }
  }

  const sceneCorpora = scenes.map((sc) =>
    normalizeDigitsToLatin(
      [sc.label, sc.primaryText, sc.secondaryText, sc.visualConcept, sc.narration]
        .filter(Boolean)
        .join(' ')
    ).toLowerCase()
  );
  const fullCorpus = normalizeDigitsToLatin(
    `${sceneCorpora.join(' ')} ${generatedCode || ''}`
  );
  const fullCorpusLower = fullCorpus.toLowerCase();
  const fullNumberSet = extractCanonicalNumbers(fullCorpus);

  const coveredBeatIds: string[] = [];
  const uncoveredBeatIds: string[] = [];
  const uncoveredBeats: ScriptBeat[] = [];

  for (const beat of beats) {
    let isCovered = false;

    if (usedExplicitBeatIds) {
      isCovered = explicitCoveredSet.has(beat.beatId);
    } else {
      const tokens = extractSignificantTokens(beat.cleanText);
      const beatNums = beat.factsAndNumbers;
      const matchesAnyScene = sceneCorpora.some((corpus) => {
        if (!corpus) return false;
        const corpusNums = extractCanonicalNumbers(corpus);
        if (beatNums.length > 0 && beatNums.some((n) => corpusNums.has(n))) {
          return true;
        }
        if (tokens.length === 0) return false;
        let hit = 0;
        for (const tok of tokens) {
          if (corpus.includes(tok)) hit += 1;
        }
        const requiredHits = tokens.length <= 3 ? 1 : Math.max(2, Math.ceil(tokens.length * 0.28));
        return hit >= requiredHits;
      });
      isCovered = matchesAnyScene;
    }

    if (isCovered) {
      coveredBeatIds.push(beat.beatId);
    } else {
      uncoveredBeatIds.push(beat.beatId);
      uncoveredBeats.push(beat);
    }
  }

  // Check deterministic numbers and entities across the entire ScriptMap
  const allNumbers: string[] = [];
  const seenNum = new Set<string>();
  const allEntities: string[] = [];
  const seenEnt = new Set<string>();

  for (const beat of beats) {
    for (const num of beat.factsAndNumbers) {
      if (!seenNum.has(num)) {
        seenNum.add(num);
        allNumbers.push(num);
      }
    }
    for (const ent of beat.entities) {
      const key = ent.toLowerCase();
      if (!seenEnt.has(key)) {
        seenEnt.add(key);
        allEntities.push(ent);
      }
    }
  }

  const matchedNumbers: string[] = [];
  const missingNumbers: string[] = [];
  for (const n of allNumbers) {
    if (fullNumberSet.has(n)) matchedNumbers.push(n);
    else missingNumbers.push(n);
  }

  const matchedEntities: string[] = [];
  const missingEntities: string[] = [];
  for (const ent of allEntities) {
    const normEnt = normalizeDigitsToLatin(ent).toLowerCase();
    if (fullCorpusLower.includes(normEnt)) matchedEntities.push(ent);
    else missingEntities.push(ent);
  }

  const totalFacts = allNumbers.length + allEntities.length;
  const matchedFacts = matchedNumbers.length + matchedEntities.length;
  const factsCoveredPct =
    totalFacts === 0 ? 100 : Math.round((matchedFacts / totalFacts) * 100);
  const beatCoveragePct = Math.round((coveredBeatIds.length / beats.length) * 100);

  return {
    totalBeats: beats.length,
    coveredBeatIds,
    uncoveredBeatIds,
    uncoveredBeats,
    beatCoveragePct,
    factsCoveredPct,
    matchedNumbers,
    missingNumbers,
    matchedEntities,
    missingEntities,
    usedExplicitBeatIds,
  };
}

