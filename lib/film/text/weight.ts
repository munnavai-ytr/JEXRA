import type { Lang } from '../types.ts';

// Letters and digits (Bangla + Latin + Unicode letters/numbers)
const WORD_CHAR_RE = /[\p{L}\p{N}\u0980-\u09FF]/u;
// Combining marks & Bangla virama (hasanta U+09CD) when falling back without Intl.Segmenter
const COMBINING_MARK_RE = /[\p{M}\u200C\u200D]/u;

type SegmenterCtor = new (
  locale?: string,
  options?: { granularity: 'grapheme' | 'word' | 'sentence' }
) => { segment(input: string): Iterable<{ segment: string }> };

function getGraphemes(text: string, lang: Lang): string[] {
  const nfc = text.normalize('NFC');
  if (!nfc) return [];
  const segCtor = (globalThis as unknown as { Intl?: { Segmenter?: SegmenterCtor } }).Intl
    ?.Segmenter;
  if (typeof segCtor === 'function') {
    try {
      const segmenter = new segCtor(lang === 'bn' ? 'bn' : 'en', { granularity: 'grapheme' });
      const out: string[] = [];
      for (const item of segmenter.segment(nfc)) {
        out.push(item.segment);
      }
      return out;
    } catch {
      // Fallback below
    }
  }
  // Safe fallback: group combining marks & virama-linked consonants roughly
  const cps = Array.from(nfc);
  const out: string[] = [];
  for (let i = 0; i < cps.length; i += 1) {
    const ch = cps[i];
    if (out.length > 0 && (COMBINING_MARK_RE.test(ch) || cps[i - 1] === '\u09CD')) {
      out[out.length - 1] += ch;
    } else {
      out.push(ch);
    }
  }
  return out;
}

/**
 * Counts grapheme clusters that contain at least one letter or digit,
 * ignoring pure punctuation, spaces, and standalone combining marks.
 */
export function graphemeCount(text: string, lang: Lang = 'en'): number {
  const graphemes = getGraphemes(text, lang);
  let count = 0;
  for (const g of graphemes) {
    if (WORD_CHAR_RE.test(g)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Splits text into word tokens while keeping trailing punctuation attached
 * to the preceding token (useful for subtitle display).
 */
export function splitWords(text: string): string[] {
  const cleaned = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const raw = cleaned.split(' ').filter(Boolean);
  const merged: string[] = [];
  for (const tok of raw) {
    // Attach orphan punctuation-only tokens (e.g., "—", "!", "।") to the previous word
    if (merged.length > 0 && !WORD_CHAR_RE.test(tok)) {
      merged[merged.length - 1] += ` ${tok}`;
    } else {
      merged.push(tok);
    }
  }
  return merged;
}

/**
 * Estimates speaking effort for a sentence or phrase:
 * grapheme count of letters/digits + 2 per word.
 */
export function textWeight(text: string, lang: Lang = 'en'): number {
  const words = splitWords(text);
  if (words.length === 0) return 0;
  const gCount = graphemeCount(text, lang);
  return Math.max(1, gCount + words.length * 2);
}
