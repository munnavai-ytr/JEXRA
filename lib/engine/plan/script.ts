import type { Beat } from './types';

export interface ScriptCoverageResult {
  ok: boolean;
  missingWordsPct: number;
  extraWordsPct: number;
  missingCount: number;
  extraCount: number;
  totalScriptWords: number;
}

const PUNCT_AND_SYMBOLS_RE = /[\p{P}\p{S}]+/gu;

export function normalizeNarrationWords(text: string): string[] {
  const normalized = text
    .normalize('NFC')
    .replace(PUNCT_AND_SYMBOLS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return [];
  return normalized
    .split(' ')
    .map((w) => w.toLowerCase())
    .filter(Boolean);
}

function lcsLength(a: readonly string[], b: readonly string[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return 0;

  let prev = new Int32Array(n + 1);
  let curr = new Int32Array(n + 1);

  for (let i = 1; i <= m; i += 1) {
    const ai = a[i - 1];
    curr[0] = 0;
    for (let j = 1; j <= n; j += 1) {
      if (ai === b[j - 1]) {
        curr[j] = prev[j - 1] + 1;
      } else {
        curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n];
}

/**
 * Compares the user's exact narration script against the planned beat narrations.
 * Passes (`ok: true`) when missing and extra words are each within 3% of script words.
 */
export function checkScriptCoverage(
  script: string,
  beats: readonly Pick<Beat, 'narration'>[]
): ScriptCoverageResult {
  const scriptWords = normalizeNarrationWords(script);
  const beatWords = normalizeNarrationWords(beats.map((b) => b.narration).join(' '));

  const totalScriptWords = scriptWords.length;
  if (totalScriptWords === 0) {
    return {
      ok: true,
      missingWordsPct: 0,
      extraWordsPct: 0,
      missingCount: 0,
      extraCount: 0,
      totalScriptWords: 0,
    };
  }

  if (beatWords.length === 0) {
    return {
      ok: false,
      missingWordsPct: 100,
      extraWordsPct: 0,
      missingCount: totalScriptWords,
      extraCount: 0,
      totalScriptWords,
    };
  }

  const matched = lcsLength(scriptWords, beatWords);
  const missingCount = Math.max(0, totalScriptWords - matched);
  const extraCount = Math.max(0, beatWords.length - matched);
  const missingWordsPct = Math.round((missingCount / totalScriptWords) * 1000) / 10;
  const extraWordsPct = Math.round((extraCount / totalScriptWords) * 1000) / 10;

  return {
    ok: missingWordsPct <= 3 && extraWordsPct <= 3,
    missingWordsPct,
    extraWordsPct,
    missingCount,
    extraCount,
    totalScriptWords,
  };
}
