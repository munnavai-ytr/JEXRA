export interface DraftTextEntry {
  field: string;
  text: string;
}

export interface VerbatimCopyHit {
  field: string;
  runLength: number;
}

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Returns the length of the longest contiguous shared word run (case-insensitive).
 */
export function longestSharedWordRun(a: string, b: string): number {
  const wordsA = tokenizeWords(a);
  const wordsB = tokenizeWords(b);
  if (wordsA.length === 0 || wordsB.length === 0) return 0;

  let prev = new Int32Array(wordsB.length + 1);
  let curr = new Int32Array(wordsB.length + 1);
  let best = 0;

  for (let i = 1; i <= wordsA.length; i += 1) {
    const wa = wordsA[i - 1];
    curr.fill(0);
    for (let j = 1; j <= wordsB.length; j += 1) {
      if (wa === wordsB[j - 1]) {
        const len = prev[j - 1] + 1;
        curr[j] = len;
        if (len > best) best = len;
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return best;
}

/**
 * Checks whether any draft field copies a contiguous run of >= minRun words
 * from any reference text. Returns only the offending field name and run length
 * (never echoes the copied text).
 */
export function findVerbatimCopy(
  draftTexts: readonly DraftTextEntry[],
  referenceTexts: readonly string[],
  minRun = 8
): VerbatimCopyHit | null {
  const threshold = Math.max(1, minRun);
  const refs = referenceTexts.map((r) => r.trim()).filter((r) => r.length > 0);
  if (refs.length === 0) return null;

  for (const entry of draftTexts) {
    const candidate = entry.text.trim();
    if (!candidate) continue;
    for (const ref of refs) {
      const runLength = longestSharedWordRun(candidate, ref);
      if (runLength >= threshold) {
        return { field: entry.field, runLength };
      }
    }
  }

  return null;
}
