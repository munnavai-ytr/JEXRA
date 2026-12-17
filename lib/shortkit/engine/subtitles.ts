import type { WordCue } from './types';

/**
 * The single word to show at frame F, or null.
 * Rule: a word appears at f0 and stays until the next word's f0 when the gap to it is <= 8 frames,
 * otherwise until f1 + 4.
 */
export function activeWord(words: WordCue[], F: number): WordCue | null {
  if (words.length === 0) return null;

  const sorted = [...words].sort((a, b) => a.f0 - b.f0);
  if (F < sorted[0].f0) return null;

  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i];
    const next = sorted[i + 1];
    const end = next && next.f0 - w.f1 <= 8 ? next.f0 : w.f1 + 4;
    if (F >= w.f0 && F < end) {
      return w;
    }
  }

  return null;
}
