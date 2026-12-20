// Speech-tag helpers for keeping dialogue quotes attached to short attribution clauses.

// Keep list small, lowercase/canonical Bangla verb/adverb starters commonly following dialogue.
export const BANGLA_SPEECH_TAGS: readonly string[] = [
  'বলে',
  'বলল',
  'বলিল',
  'বললেন',
  'বললো',
  'বলছে',
  'বলছিল',
  'বলছিলেন',
  'বলতে',
  'জিজ্ঞেস',
  'জিজ্ঞাসা',
  'চিৎকার',
  'চেঁচিয়ে',
  'ফিসফিস',
  'হেসে',
  'কেঁদে',
  'কাঁদতে',
  'উত্তর',
  'জবাব',
  'ডেকে',
  'শুধাল',
  'জানাল',
  'লিখল',
];

const BANGLA_TAG_SET = new Set<string>(BANGLA_SPEECH_TAGS);
const QUOTE_CHAR_RE = /["“”‘’]/;

export function stripTrailingPunct(word: string): string {
  return word.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');
}

export function startsWithBanglaSpeechTag(fragment: string): boolean {
  const firstWord = fragment.trim().split(/\s+/)[0] ?? '';
  const clean = stripTrailingPunct(firstWord.normalize('NFC'));
  if (!clean) return false;
  if (BANGLA_TAG_SET.has(clean)) return true;
  // Also match compound starters like "বলতে-বলতে" or "চিৎকার-করে"
  for (const tag of BANGLA_SPEECH_TAGS) {
    if (clean.startsWith(tag) && clean.length <= tag.length + 4) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when `fragment` is a short attribution/speech tag following a closing quote:
 * - <= 5 words
 * - contains no quote marks
 * - starts either with a lowercase English letter (e.g. "he shouted.") or a Bangla speech-tag word
 */
export function isSpeechTagFragment(fragment: string): boolean {
  const trimmed = fragment.trim();
  if (!trimmed) return false;
  if (QUOTE_CHAR_RE.test(trimmed)) return false;

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 5) return false;

  // English speech tag: must start with lowercase letter (e.g. "he said." yes; "The baker ran." no).
  if (/^[a-z]/.test(trimmed)) {
    return true;
  }

  return startsWithBanglaSpeechTag(trimmed);
}

/**
 * Returns true when `sentence` ends with a closing quote right after sentence/pause punctuation
 * such as !" ?" ," ।" !” ?”
 */
export function endsWithQuotedUtterance(sentence: string): boolean {
  const trimmed = sentence.trim();
  if (trimmed.length < 2) return false;
  return /[!?।॥…,.\u0964]["”’]$/.test(trimmed);
}
