import type { WordCue } from '../engine/types';

export function lineWindowForShot(
  shotStart: number,
  shotEnd: number,
  at = 0.08
): { f0: number; f1: number } {
  const len = Math.max(0, shotEnd - shotStart);
  const f0 = shotStart + Math.round(at * len);
  const f1 = Math.max(f0, shotEnd - 4);
  return { f0, f1 };
}

/**
 * Splits `text` on whitespace and distributes [f0, f1) across words proportionally
 * to `(letters + 2)` with a hard minimum of 8 frames per word.
 * Returns `null` when the line cannot fit at >= 8 frames/word.
 */
export function wordsForLine(
  text: string,
  f0: number,
  f1: number
): WordCue[] | null {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const totalFrames = Math.round(f1) - Math.round(f0);
  const minRequired = tokens.length * 8;
  if (totalFrames < minRequired) {
    return null;
  }

  const weights = tokens.map((tok) => Array.from(tok).length + 2);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const extra = totalFrames - minRequired;

  const durations = new Array<number>(tokens.length).fill(8);
  const remainders: { idx: number; frac: number }[] = [];

  let allocatedExtra = 0;
  for (let i = 0; i < tokens.length; i++) {
    const exact = totalWeight > 0 ? (extra * weights[i]) / totalWeight : extra / tokens.length;
    const whole = Math.floor(exact);
    durations[i] += whole;
    allocatedExtra += whole;
    remainders.push({ idx: i, frac: exact - whole });
  }

  remainders.sort((a, b) => b.frac - a.frac || a.idx - b.idx);
  let left = extra - allocatedExtra;
  for (let r = 0; r < remainders.length && left > 0; r++) {
    durations[remainders[r].idx] += 1;
    left -= 1;
  }

  const cues: WordCue[] = [];
  let cursor = Math.round(f0);
  for (let i = 0; i < tokens.length; i++) {
    const next = i === tokens.length - 1 ? Math.round(f1) : cursor + durations[i];
    cues.push({
      t: tokens[i],
      f0: cursor,
      f1: next,
    });
    cursor = next;
  }

  return cues;
}

/**
 * Returns voice-synced WordCues whose midpoint falls inside `[f0, f1)`.
 */
export function cuesInRange(words: WordCue[], f0: number, f1: number): WordCue[] {
  return words.filter((w) => {
    const mid = (w.f0 + w.f1) * 0.5;
    return mid >= f0 && mid < f1;
  });
}

