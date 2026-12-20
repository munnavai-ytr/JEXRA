import { FILM_LIMITS, type FilmSentence, type Lang } from '../types.ts';
import { endsWithQuotedUtterance, isSpeechTagFragment } from './tags.ts';

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'no',
  'fig',
  'gen',
  'col',
  'lt',
  'capt',
]);

const OPEN_QUOTES = new Set(['"', '“', '‘']);
const CLOSE_QUOTES = new Set(['"', '”', '’']);
const SENTENCE_END_CHARS = new Set(['।', '॥', '.', '?', '!', '…']);
const LETTER_RE = /[\p{L}\p{N}\u0980-\u09FF]/u;

function countLettersInSegment(text: string): number {
  let count = 0;
  for (const ch of text) {
    if (LETTER_RE.test(ch)) count += 1;
  }
  return count;
}

function normalizeScriptText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[“”„‟]/g, (m) => (m === '„' ? '“' : m === '‟' ? '”' : m))
    .replace(/[‘’‚]/g, (m) => (m === '‚' ? '‘' : m))
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function isDecimalDot(s: string, dotIdx: number): boolean {
  const prev = s[dotIdx - 1];
  const next = s[dotIdx + 1];
  return Boolean(prev && next && /\d/.test(prev) && /\d/.test(next));
}

function isAbbreviationDot(s: string, dotIdx: number): boolean {
  // Look backward to start of word
  let start = dotIdx - 1;
  while (start >= 0 && /[A-Za-z.]/.test(s[start])) {
    start -= 1;
  }
  const token = s.slice(start + 1, dotIdx).toLowerCase();
  if (!token) return false;
  if (ABBREVIATIONS.has(token)) return true;
  // Single-letter initials like "J." or "A. K."
  if (/^[a-z]$/.test(token)) return true;
  // Multi-dot abbreviations like "U.S."
  if (/^([a-z]\.)+[a-z]$/.test(token)) return true;
  return false;
}

function rawSplit(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let inDoubleQuote = false;
  let inCurlyDouble = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (ch === '\n') {
      const piece = text.slice(start, i).trim();
      if (piece) out.push(piece);
      start = i + 1;
      inDoubleQuote = false;
      inCurlyDouble = false;
      continue;
    }

    if (ch === '"') {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }
    if (ch === '“') {
      inCurlyDouble = true;
      continue;
    }
    if (ch === '”') {
      inCurlyDouble = false;
      continue;
    }

    if (!SENTENCE_END_CHARS.has(ch)) continue;

    // Skip ellipsis runs so "..." stays together
    if (ch === '.' && (text[i + 1] === '.' || text[i - 1] === '.')) {
      continue;
    }

    if (ch === '.') {
      if (isDecimalDot(text, i) || isAbbreviationDot(text, i)) continue;
    }

    // Include consecutive sentence-end punctuation (?!) and closing quotes attached to sentence
    let end = i + 1;
    while (end < text.length && (SENTENCE_END_CHARS.has(text[end]) || text[end] === '.')) {
      end += 1;
    }
    let closedQuoteHere = false;
    while (end < text.length && CLOSE_QUOTES.has(text[end])) {
      if (text[end] === '"') {
        inDoubleQuote = !inDoubleQuote;
        closedQuoteHere = true;
      } else if (text[end] === '”') {
        inCurlyDouble = false;
        closedQuoteHere = true;
      }
      end += 1;
    }

    // Skip whitespace to peek at what follows
    let nextIdx = end;
    while (nextIdx < text.length && text[nextIdx] === ' ') nextIdx += 1;
    const nextChar = text[nextIdx] ?? '';

    // If we are still inside a quote and the next word continues or it's followed by a speech tag like `"Come!" he said.`
    if ((inDoubleQuote || inCurlyDouble) && nextChar && nextChar !== '\n') {
      // Only break inside quotes on explicit paragraph newline or if quote was not really open
      continue;
    }

    // Close quotes only stop inside dialogue; speech tags after closing quotes are handled cleanly by mergeDialogueSpeechTags.

    // Handle `,` or lowercase continuation right after ellipsis inside a single sentence
    if ((ch === '…' || (ch === '.' && text[i - 1] === '.')) && /^[a-z,]/.test(nextChar)) {
      i = end - 1;
      continue;
    }

    const piece = text.slice(start, end).trim();
    if (piece) out.push(piece);
    start = nextIdx;
    i = end - 1;
    void OPEN_QUOTES;
  }

  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function mergeDialogueSpeechTags(pieces: string[]): string[] {
  if (pieces.length <= 1) return pieces;
  const out: string[] = [];
  for (let i = 0; i < pieces.length; i += 1) {
    const cur = pieces[i];
    const next = i + 1 < pieces.length ? pieces[i + 1] : null;
    if (next && endsWithQuotedUtterance(cur) && isSpeechTagFragment(next)) {
      out.push(`${cur} ${next}`.trim());
      i += 1;
    } else {
      out.push(cur);
    }
  }
  return out;
}

const SOFT_SPLIT_PUNCT_RE = /[,;:—–]/g;
const CONJUNCTION_RE = /\s+(and|but|or|so|কিন্তু|এবং|আর|অথবা|তাই)\s+/gi;

function findBestMidSplit(segment: string): number {
  const mid = segment.length / 2;
  let bestIdx = -1;
  let bestDist = Infinity;

  // Prefer punctuation (, ; : —) nearest to middle
  SOFT_SPLIT_PUNCT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SOFT_SPLIT_PUNCT_RE.exec(segment)) !== null) {
    const idx = m.index + 1; // keep punctuation on left chunk
    if (idx < 20 || segment.length - idx < 20) continue;
    const dist = Math.abs(idx - mid);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
  }
  if (bestIdx > 0) return bestIdx;

  // Next prefer conjunctions nearest to middle (break before conjunction)
  CONJUNCTION_RE.lastIndex = 0;
  while ((m = CONJUNCTION_RE.exec(segment)) !== null) {
    const idx = m.index;
    if (idx < 20 || segment.length - idx < 20) continue;
    const dist = Math.abs(idx - mid);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
  }
  if (bestIdx > 0) return bestIdx;

  // Fallback: nearest whitespace to the middle (never mid-word)
  let left = Math.floor(mid);
  let right = Math.ceil(mid);
  while (left > 15 || right < segment.length - 15) {
    if (left > 15 && segment[left] === ' ') return left;
    if (right < segment.length - 15 && segment[right] === ' ') return right;
    left -= 1;
    right += 1;
  }
  return -1;
}

function splitLongSentence(sentence: string, maxChars = 160): string[] {
  if (sentence.length <= maxChars) return [sentence];
  const queue = [sentence];
  const out: string[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!.trim();
    if (!cur) continue;
    if (cur.length <= maxChars) {
      out.push(cur);
      continue;
    }
    const splitIdx = findBestMidSplit(cur);
    if (splitIdx <= 0 || splitIdx >= cur.length - 1) {
      out.push(cur);
      continue;
    }
    const left = cur.slice(0, splitIdx).trim();
    const right = cur.slice(splitIdx).trim();
    if (!left || !right) {
      out.push(cur);
      continue;
    }
    // Push right first so queue processes left then right in order
    queue.unshift(right);
    queue.unshift(left);
  }
  return out;
}

function mergeTinyFragments(pieces: string[], minLetters = 12): string[] {
  const list = pieces.map((p) => p.trim()).filter(Boolean);
  if (list.length <= 1) return list;

  const out: string[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const cur = list[i];
    if (countLettersInSegment(cur) < minLetters) {
      if (out.length > 0) {
        out[out.length - 1] = `${out[out.length - 1]} ${cur}`.trim();
      } else if (i + 1 < list.length) {
        list[i + 1] = `${cur} ${list[i + 1]}`.trim();
      } else {
        out.push(cur);
      }
    } else {
      out.push(cur);
    }
  }
  return out;
}

function capSentenceCount(pieces: string[], maxCount: number): string[] {
  const out = [...pieces];
  while (out.length > maxCount) {
    let bestPair = 0;
    let bestLen = Infinity;
    for (let i = 0; i < out.length - 1; i += 1) {
      const len = out[i].length + out[i + 1].length;
      if (len < bestLen) {
        bestLen = len;
        bestPair = i;
      }
    }
    out[bestPair] = `${out[bestPair]} ${out[bestPair + 1]}`.trim();
    out.splice(bestPair + 1, 1);
  }
  return out;
}

/**
 * Splits a Bangla, English, or mixed script into clean, speakable sentences
 * with stable ids s1..sN (capped at 40 sentences).
 */
export function splitSentences(rawText: string, _lang: Lang = 'en'): FilmSentence[] {
  const normalized = normalizeScriptText(rawText);
  if (!normalized) return [];

  const initial = mergeDialogueSpeechTags(rawSplit(normalized));
  const splitLong: string[] = [];
  for (const s of initial) {
    splitLong.push(...splitLongSentence(s, 160));
  }
  const merged = mergeTinyFragments(splitLong, 8);
  const capped = capSentenceCount(merged, FILM_LIMITS.maxSentences);

  return capped.map((text, idx) => ({
    id: `s${idx + 1}`,
    text,
  }));
}
