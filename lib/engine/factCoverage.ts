import { buildBrain } from '@/lib/engine/brain/modules';
import { getLabels, normalizeLabelLang } from '@/lib/engine/labels';
import { resolveLook } from '@/lib/engine/looks';
import { sanitizeBlueprintShot } from '@/services/engine/blueprint';
import {
  DeadlineExceededError,
  executeStreamTextCall,
  extractJsonObjectText,
  GlobalDeadline,
  ReportAccumulator,
} from '@/services/engine/reliableGemini';
import {
  extractSourceFacts,
  type ExtractedSourceFacts,
  normalizeDigitsToLatin,
} from '@/lib/engine/scriptFacts';
import type { ScriptBeat, ScriptMap } from '@/lib/engine/analysis';
import { BlueprintDocument, BlueprintShot, SceneTreeNode } from '@/lib/engine/types';
import { LlmProvider } from '@/lib/llm/provider';

export type { ExtractedSourceFacts };
export { extractSourceFacts, normalizeDigitsToLatin };

export interface FactCoverageReport {
  factsCoveredPct: number;
  totalFacts: number;
  matchedNumbers: string[];
  missingNumbers: string[];
  matchedNames: string[];
  missingNames: string[];
  missingNumberRatio: number;
}

function collectNodeTextFragments(node: SceneTreeNode | undefined, out: string[]): void {
  if (!node || typeof node !== 'object') return;
  const p = node.p;
  if (p && typeof p === 'object') {
    for (const [key, val] of Object.entries(p)) {
      if (typeof val === 'string') {
        out.push(val);
      } else if (typeof val === 'number' && Number.isFinite(val)) {
        out.push(String(val));
      } else if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === 'string') {
            out.push(item);
          } else if (typeof item === 'number') {
            out.push(String(item));
          } else if (item && typeof item === 'object') {
            for (const subVal of Object.values(item as Record<string, unknown>)) {
              if (typeof subVal === 'string' || typeof subVal === 'number') {
                out.push(String(subVal));
              }
            }
          }
        }
      } else if ((key === 'a' || key === 'b' || key === 'left' || key === 'right') && val && typeof val === 'object') {
        const side = val as Record<string, unknown>;
        for (const sideVal of Object.values(side)) {
          if (typeof sideVal === 'string' || typeof sideVal === 'number') {
            out.push(String(sideVal));
          } else if (Array.isArray(sideVal)) {
            for (const sub of sideVal) {
              if (typeof sub === 'string' || typeof sub === 'number') out.push(String(sub));
            }
          }
        }
      }
    }
  }
  if (Array.isArray(node.c)) {
    for (const child of node.c) {
      collectNodeTextFragments(child, out);
    }
  }
}

export function collectShotCorpusText(shots: BlueprintShot[]): string {
  const parts: string[] = [];
  for (const s of shots) {
    if (s.say) parts.push(s.say);
    collectNodeTextFragments(s.tree, parts);
    if (s.slots) {
      for (const v of Object.values(s.slots)) {
        if (typeof v === 'string' || typeof v === 'number') {
          parts.push(String(v));
        } else if (Array.isArray(v)) {
          for (const el of v) {
            if (typeof el === 'string' || typeof el === 'number') parts.push(String(el));
            else if (el && typeof el === 'object') {
              for (const sv of Object.values(el as Record<string, unknown>)) {
                if (typeof sv === 'string' || typeof sv === 'number') parts.push(String(sv));
              }
            }
          }
        }
      }
    }
  }
  return parts.join(' ');
}

export function evaluateFactCoverage(
  sourceText: string,
  shots: BlueprintShot[]
): FactCoverageReport {
  const facts = extractSourceFacts(sourceText);
  const briefFactsText = shots.map((s) => s.say || '').join(' ');
  const corpus = normalizeDigitsToLatin(`${collectShotCorpusText(shots)} ${briefFactsText}`);
  const corpusLower = corpus.toLowerCase();

  // Extract canonical number tokens inside compiled shots
  const shotNumberTokens = new Set<string>();
  for (const m of corpus.match(/\d+(?:\.\d+)?/g) ?? []) {
    const canon = m.includes('.') ? String(Number(m)) : String(parseInt(m, 10));
    if (canon && canon !== 'NaN') shotNumberTokens.add(canon);
  }

  const matchedNumbers: string[] = [];
  const missingNumbers: string[] = [];
  for (const n of facts.numbers) {
    if (shotNumberTokens.has(n)) {
      matchedNumbers.push(n);
    } else {
      missingNumbers.push(n);
    }
  }

  const matchedNames: string[] = [];
  const missingNames: string[] = [];
  for (const name of facts.names) {
    if (corpusLower.includes(name.toLowerCase())) {
      matchedNames.push(name);
    } else {
      missingNames.push(name);
    }
  }

  const totalFacts = facts.numbers.length + facts.names.length;
  const matchedTotal = matchedNumbers.length + matchedNames.length;
  const factsCoveredPct =
    totalFacts === 0 ? 100 : Math.round((matchedTotal / totalFacts) * 100);
  const missingNumberRatio =
    facts.numbers.length > 0 ? missingNumbers.length / facts.numbers.length : 0;

  return {
    factsCoveredPct,
    totalFacts,
    matchedNumbers,
    missingNumbers,
    matchedNames,
    missingNames,
    missingNumberRatio,
  };
}

export async function verifyAndRepairFactCoverage(params: {
  blueprint: BlueprintDocument;
  sourceText: string;
  language: 'bn' | 'hi' | 'ar' | 'en';
  qualityMode: 'fast' | 'best';
  provider?: LlmProvider;
  model?: string;
  report?: ReportAccumulator;
  deadline?: GlobalDeadline;
  signal?: AbortSignal;
}): Promise<{ blueprint: BlueprintDocument; coverage: FactCoverageReport }> {
  const { blueprint, sourceText, qualityMode, provider, model, report, deadline, signal } = params;
  let currentBp = blueprint;
  let coverage = evaluateFactCoverage(sourceText, currentBp.shots);

  if (
    qualityMode === 'best' &&
    coverage.missingNumberRatio > 0.3 &&
    coverage.missingNumbers.length > 0 &&
    provider &&
    !deadline?.isExpired(4000)
  ) {
    const targetLang = normalizeLabelLang(currentBp.lang || params.language);
    const look = resolveLook(currentBp.look, currentBp.accent);
    const L = getLabels(targetLang);
    const brain = buildBrain(
      {
        language: targetLang,
        sourceText,
        wordCount: sourceText.split(/\s+/).filter(Boolean).length,
        isScript: true,
        narrationSeconds: 45,
        targetSeconds: 45,
        shotCount: currentBp.shots.length,
        wordsPerSecond: targetLang === 'bn' || targetLang === 'ar' ? 2.0 : 2.2,
        hasNumbers: true,
        isHowTo: false,
      },
      { mode: 'rewrite' }
    );

    const compactShots = currentBp.shots.map((s, idx) => ({
      index: idx,
      k: s.k,
      say: s.say,
      ...(s.slots ? { slots: s.slots } : { tree: s.tree }),
    }));

    const rewritePrompt = `FACT COVERAGE REPAIR (${targetLang.toUpperCase()}):
More than 30% of the user script's exact numbers are missing from the storyboard.
Missing numbers you MUST preserve verbatim: ${coverage.missingNumbers.join(', ')}
${coverage.missingNames.length > 0 ? `Missing names/brands: ${coverage.missingNames.join(', ')}` : ''}
Update up to ${Math.min(6, currentBp.shots.length)} relevant shots so EVERY missing number and fact appears clearly on screen (via stat/chart/headline/item) and in "say".
Return ONLY JSON: {"shots":[{"index":0,"k":"...","say":"...","slots":{...}}]}
Current shots:
${JSON.stringify(compactShots).slice(0, 3600)}`;

    try {
      const { res, startAbsMs } = await executeStreamTextCall({
        label: 'fact_coverage_rewrite',
        prompt: rewritePrompt,
        systemInstruction: brain.systemInstruction,
        model,
        maxOutputTokens: Math.min(3600, Math.max(1000, currentBp.shots.length * 220 + 400)),
        temperature: 0.3,
        signal,
        deadline,
        report,
        provider,
        callTimeoutMs: 35_000,
      });
      report?.recordCall(res, 'fact_coverage_rewrite', startAbsMs);

      const parsed = JSON.parse(extractJsonObjectText(res.text)) as {
        shots?: Array<Record<string, unknown>>;
      };
      if (Array.isArray(parsed?.shots) && parsed.shots.length > 0) {
        const nextShots = [...currentBp.shots];
        for (const cand of parsed.shots) {
          const idx = typeof cand.index === 'number' ? cand.index : -1;
          if (idx < 0 || idx >= nextShots.length) continue;
          nextShots[idx] = sanitizeBlueprintShot(
            cand,
            nextShots[idx].say || L.keyPoint,
            look.id,
            targetLang
          );
        }
        currentBp = { ...currentBp, shots: nextShots };
        coverage = evaluateFactCoverage(sourceText, currentBp.shots);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      if (!(err instanceof DeadlineExceededError)) {
        report?.addWarning(
          `Fact coverage rewrite skipped: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  if (report) {
    report.factsCoveredPct = coverage.factsCoveredPct;
  }

  return { blueprint: currentBp, coverage };
}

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

