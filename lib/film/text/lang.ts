import type { Lang } from '../types.ts';

// Unicode ranges:
// Bangla script: U+0980..U+09FF
// Latin ASCII letters: A-Z, a-z (plus Latin Extended-A/B just in case)
const BANGLA_LETTER_RE = /[\u0985-\u09B9\u09CE\u09DC-\u09DF\u09F0-\u09F1]/;
const BANGLA_ANY_RE = /[\u0980-\u09FF]/;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u024F]/;

export interface LetterCounts {
  bangla: number;
  latin: number;
  total: number;
}

export function countLetters(text: string): LetterCounts {
  let bangla = 0;
  let latin = 0;
  for (const ch of text) {
    if (BANGLA_LETTER_RE.test(ch)) {
      bangla += 1;
    } else if (LATIN_LETTER_RE.test(ch)) {
      latin += 1;
    }
  }
  return { bangla, latin, total: bangla + latin };
}

/**
 * Returns 'bn' if at least 30% of letters are Bangla (U+0980–09FF), else 'en'.
 */
export function detectLanguage(text: string): Lang {
  if (!text) return 'en';
  const normalized = text.normalize('NFC');
  let bangla = 0;
  let latin = 0;
  for (const ch of normalized) {
    if (BANGLA_LETTER_RE.test(ch)) {
      bangla += 1;
    } else if (LATIN_LETTER_RE.test(ch)) {
      latin += 1;
    }
  }
  const total = bangla + latin;
  if (total === 0) {
    // Fallback if only Bangla numerals/marks are present
    return BANGLA_ANY_RE.test(normalized) ? 'bn' : 'en';
  }
  return bangla / total >= 0.3 ? 'bn' : 'en';
}

/**
 * Returns true when the text meaningfully mixes Bangla and English letters.
 */
export function isMixed(text: string): boolean {
  if (!text) return false;
  const { bangla, latin, total } = countLetters(text.normalize('NFC'));
  if (total < 4 || bangla === 0 || latin === 0) return false;
  return bangla / total >= 0.1 && latin / total >= 0.1;
}
