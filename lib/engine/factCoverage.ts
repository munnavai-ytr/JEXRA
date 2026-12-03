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
import { BlueprintDocument, BlueprintShot, SceneTreeNode } from '@/lib/engine/types';
import { LlmProvider } from '@/lib/llm/provider';

export interface ExtractedSourceFacts {
  numbers: string[];
  rawNumbers: string[];
  names: string[];
}

export interface FactCoverageReport {
  factsCoveredPct: number;
  totalFacts: number;
  matchedNumbers: string[];
  missingNumbers: string[];
  matchedNames: string[];
  missingNames: string[];
  missingNumberRatio: number;
}

const COMMON_STOP_PROPER_WORDS = new Set([
  'the',
  'this',
  'that',
  'these',
  'those',
  'there',
  'here',
  'when',
  'where',
  'what',
  'which',
  'while',
  'with',
  'from',
  'into',
  'about',
  'after',
  'before',
  'during',
  'step',
  'steps',
  'part',
  'chapter',
  'scene',
  'shot',
  'video',
  'script',
  'title',
  'hook',
  'outro',
  'intro',
  'summary',
  'conclusion',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'next',
  'then',
  'now',
  'today',
  'why',
  'how',
  'yes',
  'not',
  'but',
  'and',
  'for',
  'you',
  'your',
  'they',
  'their',
  'more',
  'most',
  'many',
  'some',
  'every',
  'each',
  'compare',
  'versus',
]);

export function normalizeDigitsToLatin(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    // Bengali ০-৯: U+09E6..U+09EF
    if (code >= 0x09e6 && code <= 0x09ef) {
      out += String(code - 0x09e6);
    } else if (code >= 0x0966 && code <= 0x096f) {
      // Devanagari/Hindi ०-९: U+0966..U+096F
      out += String(code - 0x0966);
    } else if (code >= 0x0660 && code <= 0x0669) {
      // Arabic-Indic ٠-٩: U+0660..U+0669
      out += String(code - 0x0660);
    } else {
      out += input[i];
    }
  }
  return out.replace(/(?<=\d),(?=\d{2,3}\b)/g, '').replace(/(?<=\d),(?=\d)/g, '');
}

export function extractSourceFacts(sourceText: string): ExtractedSourceFacts {
  const rawNormalized = normalizeDigitsToLatin(sourceText || '');
  const numberMatches = rawNormalized.match(/\d+(?:\.\d+)?/g) ?? [];
  const seenNum = new Set<string>();
  const numbers: string[] = [];
  const rawNumbers: string[] = [];

  for (const m of numberMatches) {
    // Strip leading zeros except "0" or "0.x"
    const canonical = m.includes('.') ? String(Number(m)) : String(parseInt(m, 10));
    if (!canonical || canonical === 'NaN') continue;
    if (!seenNum.has(canonical)) {
      seenNum.add(canonical);
      numbers.push(canonical);
      rawNumbers.push(m);
    }
  }

  // Extract capitalized Latin proper names / brands / acronyms
  const nameMatches = (sourceText || '').match(/\b[A-Z][A-Za-z0-9]{2,}\b/g) ?? [];
  const seenNames = new Set<string>();
  const names: string[] = [];
  for (const w of nameMatches) {
    const lower = w.toLowerCase();
    if (COMMON_STOP_PROPER_WORDS.has(lower)) continue;
    if (!seenNames.has(lower)) {
      seenNames.add(lower);
      names.push(w);
    }
  }

  return {
    numbers,
    rawNumbers,
    names: names.slice(0, 12),
  };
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
