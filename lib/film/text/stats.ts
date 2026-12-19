import { detectLanguage } from './lang.ts';
import { splitSentences } from './sentences.ts';
import { splitWords } from './weight.ts';

export interface ScriptStats {
  chars: number;
  words: number;
  sentences: number;
  expectedSec: number;
}

/**
 * Quick script stats used for live counters and voice-duration mismatch warnings.
 * Speaking pace: ~2.6 words/s for Bangla, ~2.7 words/s for English.
 */
export function scriptStats(text: string): ScriptStats {
  const normalized = (text ?? '').normalize('NFC').trim();
  if (!normalized) {
    return { chars: 0, words: 0, sentences: 0, expectedSec: 0 };
  }
  const lang = detectLanguage(normalized);
  const words = splitWords(normalized).length;
  const sentences = splitSentences(normalized, lang).length;
  const wps = lang === 'bn' ? 2.6 : 2.7;
  const expectedSec = Math.round((words / wps) * 10) / 10;

  return {
    chars: normalized.length,
    words,
    sentences,
    expectedSec,
  };
}
