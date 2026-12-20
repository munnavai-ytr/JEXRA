// Unicode-safe name matching and mention counting for English & Bangla scripts.
import type { SentenceTime } from '../types.ts';

/** Strips ASCII/C1 control characters and normalizes whitespace. */
export function stripControlChars(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalizes a character name into a comparison key (lowercased, punctuation-light). */
export function normalizeNameKey(raw: string): string {
  const cleaned = stripControlChars(raw)
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’`".,!?;:()\[\]{}।—–\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

/** Stable short ID slug ('c1', 'c2', ... or sanitized prefix + index). */
export function slugifyCharacterId(index: number, prefix = 'c'): string {
  const safePrefix = prefix.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'c';
  return `${safePrefix}${Math.max(1, Math.floor(index))}`;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Common Bangla noun/name case & emphatic suffixes (longest first so regex prefers full suffix).
const BANGLA_SUFFIX_PATTERN =
  '(?:গুলোর|গুলোতে|গুলোকে|গুলো|দেরকে|দের|রাই|কে|রে|ের|তে|য়ে|য়|রা|ও|ই|র)?';

function hasBanglaChars(text: string): boolean {
  return /[\u0980-\u09FF]/.test(text);
}

/**
 * Builds a matcher regex for a name that handles:
 * - English word boundaries + possessive `'s` / `s'` / plural `s`
 * - Bangla character/mark boundaries + common case suffixes (`এর`, `কে`, `তে`, `রা`, `দের`, ...)
 */
function buildNameRegex(name: string): RegExp | null {
  const trimmed = stripControlChars(name);
  if (!trimmed) return null;
  const escaped = escapeRegex(trimmed).replace(/\s+/g, '\\s+');
  if (hasBanglaChars(trimmed)) {
    // Do not match inside a longer Bangla word; allow trailing case suffix before boundary.
    return new RegExp(
      `(?<![\\p{L}\\p{M}\\p{N}_])${escaped}${BANGLA_SUFFIX_PATTERN}(?![\\p{L}\\p{M}\\p{N}_])`,
      'giu'
    );
  }
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])${escaped}(?:['’]s|s['’])?(?![\\p{L}\\p{N}_])`,
    'giu'
  );
}

export interface MentionScanResult {
  mentions: number;
  inScript: boolean;
  sentenceIds: string[];
}

/** Counts exact/inflected mentions of a name across script text and timed sentences. */
export function scanCharacterMentions(
  name: string,
  scriptText: string,
  sentences: readonly Pick<SentenceTime, 'id' | 'text'>[]
): MentionScanResult {
  const regex = buildNameRegex(name);
  if (!regex) {
    return { mentions: 0, inScript: false, sentenceIds: [] };
  }

  const normalizedScript = stripControlChars(scriptText);
  const scriptMatches = normalizedScript.match(regex);
  const scriptCount = scriptMatches ? scriptMatches.length : 0;

  const sentenceIds: string[] = [];
  let sentenceMatchSum = 0;

  for (const s of sentences) {
    const sRegex = buildNameRegex(name);
    if (!sRegex) continue;
    const m = s.text.match(sRegex);
    if (m && m.length > 0) {
      sentenceIds.push(s.id);
      sentenceMatchSum += m.length;
    }
  }

  const mentions = Math.max(scriptCount, sentenceMatchSum);
  return {
    mentions,
    inScript: mentions > 0,
    sentenceIds,
  };
}
