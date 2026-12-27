import { graphemeCount, tokenizeNarration } from '../director/captions';
import { estimateSpeechSeconds } from '../plan/types';
import { ENGINE_LIMITS, type CaptionWord } from '../spec/types';
import { clamp, roundNum } from '../util/rng';
import type { AlignBeatInput, AlignNarrationResult, BeatSpan } from './align';

export interface ElevenCharAlignment {
  characters: readonly string[];
  character_start_times_seconds: readonly number[];
  character_end_times_seconds: readonly number[];
}

export interface AlignFromCharTimingsInput {
  beats: readonly AlignBeatInput[];
  text: string;
  alignment?: ElevenCharAlignment | null;
  normalizedAlignment?: ElevenCharAlignment | null;
  audioDurationSec?: number;
  locale?: string;
  maxWords?: number;
}

const MAX_WORD_CHARS = 40;
const MIN_WORD_SEC = 0.08;
const BRIDGE_GAP_SEC = 0.12;
const WHITESPACE_CHAR_RE = /^\s$/u;

interface ValidatedCharTimings {
  chars: readonly string[];
  starts: readonly number[];
  ends: readonly number[];
  codePoints: readonly string[];
}

function toValidAlignment(
  raw: ElevenCharAlignment | null | undefined
): ValidatedCharTimings | null {
  if (!raw || typeof raw !== 'object') return null;
  const { characters, character_start_times_seconds, character_end_times_seconds } = raw;
  if (
    !Array.isArray(characters) ||
    !Array.isArray(character_start_times_seconds) ||
    !Array.isArray(character_end_times_seconds)
  ) {
    return null;
  }
  const n = characters.length;
  if (
    n === 0 ||
    character_start_times_seconds.length !== n ||
    character_end_times_seconds.length !== n
  ) {
    return null;
  }

  const starts: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const ch = characters[i];
    const s = character_start_times_seconds[i];
    const e = character_end_times_seconds[i];
    if (typeof ch !== 'string') return null;
    if (typeof s !== 'number' || typeof e !== 'number') return null;
    if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e < s) return null;
    starts.push(s);
    ends.push(e);
  }

  return {
    chars: characters,
    starts,
    ends,
    codePoints: characters,
  };
}

interface BeatRange {
  beatIndex: number;
  beatId: string;
  narration: string;
  cpStart: number;
  cpEnd: number;
}

function mapBeatsToCodePoints(
  beats: readonly AlignBeatInput[],
  scriptCodePoints: readonly string[]
): BeatRange[] {
  const full = scriptCodePoints.join('');
  const ranges: BeatRange[] = [];
  let searchFromUtf16 = 0;

  for (let i = 0; i < beats.length; i += 1) {
    const narration = (beats[i].narration || '').trim();
    if (!narration) continue;

    let idxUtf16 = full.indexOf(narration, searchFromUtf16);
    if (idxUtf16 === -1) {
      idxUtf16 = full.indexOf(narration);
    }

    if (idxUtf16 !== -1) {
      const prefixCps = Array.from(full.slice(0, idxUtf16)).length;
      const narrationCps = Array.from(narration).length;
      ranges.push({
        beatIndex: i,
        beatId: beats[i].id,
        narration,
        cpStart: prefixCps,
        cpEnd: prefixCps + narrationCps,
      });
      searchFromUtf16 = idxUtf16 + narration.length;
    } else {
      ranges.push({
        beatIndex: i,
        beatId: beats[i].id,
        narration,
        cpStart: -1,
        cpEnd: -1,
      });
    }
  }

  return ranges;
}

interface TokenCpSpan {
  text: string;
  cpStart: number;
  cpEnd: number;
}

function mapTokensWithinBeat(
  beatNarration: string,
  beatCpStart: number,
  beatCpEnd: number,
  locale?: string
): TokenCpSpan[] {
  const tokens = tokenizeNarration(beatNarration, locale);
  if (tokens.length === 0) return [];

  const beatCps = Array.from(beatNarration);
  const out: TokenCpSpan[] = [];
  let cursor = 0;

  for (const tok of tokens) {
    const tokCps = Array.from(tok);
    if (tokCps.length === 0) continue;

    // Advance past leading whitespace
    while (cursor < beatCps.length && WHITESPACE_CHAR_RE.test(beatCps[cursor])) {
      cursor += 1;
    }

    // Search forward for the first matching sequence of code points
    let matchStart = cursor;
    let found = false;
    for (let probe = cursor; probe <= beatCps.length - tokCps.length; probe += 1) {
      let allMatch = true;
      for (let k = 0; k < tokCps.length; k += 1) {
        if (beatCps[probe + k] !== tokCps[k]) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        matchStart = probe;
        found = true;
        break;
      }
    }

    if (found) {
      const matchEnd = matchStart + tokCps.length;
      out.push({
        text: tok.slice(0, MAX_WORD_CHARS),
        cpStart: beatCpStart + matchStart,
        cpEnd: Math.min(beatCpEnd, beatCpStart + matchEnd),
      });
      cursor = matchEnd;
    } else {
      const fallbackStart = Math.min(beatCpEnd - 1, beatCpStart + cursor);
      const fallbackEnd = Math.min(beatCpEnd, Math.max(fallbackStart + 1, fallbackStart + tokCps.length));
      out.push({
        text: tok.slice(0, MAX_WORD_CHARS),
        cpStart: Math.max(beatCpStart, fallbackStart),
        cpEnd: Math.max(beatCpStart + 1, fallbackEnd),
      });
      cursor = Math.min(beatCps.length, cursor + tokCps.length);
    }
  }

  return out;
}

function mergeWordsToCap(
  words: readonly CaptionWord[],
  maxWords: number,
  notes: string[]
): CaptionWord[] {
  if (words.length <= maxWords) return words.map((w) => ({ ...w }));
  const arr = words.map((w) => ({ ...w }));
  const initialCount = arr.length;

  while (arr.length > maxWords && arr.length >= 2) {
    let bestIdx = 0;
    let bestDur = Infinity;
    for (let i = 0; i < arr.length - 1; i += 1) {
      const span = arr[i + 1].t1 - arr[i].t0;
      if (span < bestDur - 1e-6) {
        bestDur = span;
        bestIdx = i;
      }
    }
    const left = arr[bestIdx];
    const right = arr[bestIdx + 1];
    const mergedText = `${left.text} ${right.text}`.trim().slice(0, MAX_WORD_CHARS);
    arr.splice(bestIdx, 2, {
      t0: left.t0,
      t1: Math.max(left.t1, right.t1),
      text: mergedText || left.text,
    });
  }

  notes.push(`Merged captions from ${initialCount} to ${arr.length} entries (limit ${maxWords}).`);
  return arr;
}

function finalizeWords(
  rawWords: CaptionWord[],
  maxWords: number,
  notes: string[]
): CaptionWord[] {
  if (rawWords.length === 0) return [];

  const sorted = [...rawWords].sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);

  // Enforce monotonic non-overlapping times with minimum duration >= MIN_WORD_SEC
  const clean: CaptionWord[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const w = sorted[i];
    const text = w.text.trim().slice(0, MAX_WORD_CHARS);
    if (!text) continue;

    const prevEnd = clean.length > 0 ? clean[clean.length - 1].t1 : 0;
    const t0 = roundNum(Math.max(0, w.t0, prevEnd), 4);
    const t1 = roundNum(Math.max(w.t1, t0 + MIN_WORD_SEC), 4);

    // Bridge micro-gaps < BRIDGE_GAP_SEC so captions stay fluid
    if (clean.length > 0) {
      const gap = t0 - clean[clean.length - 1].t1;
      if (gap > 0 && gap < BRIDGE_GAP_SEC) {
        clean[clean.length - 1] = {
          ...clean[clean.length - 1],
          t1: t0,
        };
      }
    }

    clean.push({ t0, t1, text });
  }

  return mergeWordsToCap(clean, maxWords, notes);
}

function alignProportionally(
  beats: readonly AlignBeatInput[],
  beatRanges: readonly BeatRange[],
  totalDurSec: number,
  locale?: string
): { words: CaptionWord[]; beatSpans: BeatSpan[] } {
  const tokensPerRange = beatRanges.map((r) => tokenizeNarration(r.narration, locale));
  const weightsPerRange = tokensPerRange.map((toks) =>
    Math.max(1, toks.reduce((sum, w) => sum + clamp(graphemeCount(w), 1.5, 12), 0))
  );
  const totalWeight = Math.max(1, weightsPerRange.reduce((a, b) => a + b, 0));

  const words: CaptionWord[] = [];
  const beatSpans: BeatSpan[] = [];
  let cursor = 0;

  for (let i = 0; i < beatRanges.length; i += 1) {
    const range = beatRanges[i];
    const toks = tokensPerRange[i];
    const share = totalDurSec * (weightsPerRange[i] / totalWeight);
    const spanStart = roundNum(cursor, 4);
    const spanEnd = roundNum(Math.max(spanStart + MIN_WORD_SEC, cursor + share), 4);
    cursor = spanEnd;

    if (toks.length === 0) continue;

    const tokWeights = toks.map((w) => clamp(graphemeCount(w), 1.5, 12));
    const tokTotal = Math.max(1, tokWeights.reduce((a, b) => a + b, 0));
    const spanDur = spanEnd - spanStart;
    let wCursor = spanStart;

    let firstWordStart = spanStart;
    let lastWordEnd = spanEnd;

    for (let wi = 0; wi < toks.length; wi += 1) {
      const dur = Math.max(MIN_WORD_SEC, spanDur * (tokWeights[wi] / tokTotal));
      const t0 = roundNum(wCursor, 4);
      const t1 = roundNum(
        wi === toks.length - 1 ? Math.max(t0 + MIN_WORD_SEC, spanEnd) : t0 + dur,
        4
      );
      if (wi === 0) firstWordStart = t0;
      lastWordEnd = t1;
      words.push({ t0, t1, text: toks[wi].slice(0, MAX_WORD_CHARS) });
      wCursor = t1;
    }

    beatSpans.push({
      id: beats[range.beatIndex].id,
      t0: firstWordStart,
      t1: lastWordEnd,
    });
  }

  return { words, beatSpans };
}

/**
 * Aligns captions and beat spans directly from ElevenLabs character-level timestamps.
 * Falls back cleanly to `normalizedAlignment` and then proportional timing if malformed.
 */
export function alignFromCharTimings(
  input: AlignFromCharTimingsInput
): AlignNarrationResult {
  const notes: string[] = [];
  const maxWords = clamp(
    Math.trunc(input.maxWords ?? ENGINE_LIMITS.captionWords),
    1,
    ENGINE_LIMITS.captionWords
  );

  const beats = input.beats;
  const scriptText = (input.text || '').trim()
    ? input.text
    : beats
        .map((b) => (b.narration || '').trim())
        .filter(Boolean)
        .join('\n\n');

  if (beats.length === 0 || !scriptText.trim()) {
    return {
      words: [],
      beatSpans: [],
      confidence: 0,
      notes: ['No narration text provided for alignment.'],
    };
  }

  const scriptCps = Array.from(scriptText);
  const beatRanges = mapBeatsToCodePoints(beats, scriptCps);
  if (beatRanges.length === 0) {
    return {
      words: [],
      beatSpans: [],
      confidence: 0,
      notes: ['All beats have empty narration.'],
    };
  }

  const primary = toValidAlignment(input.alignment);
  const normalized = toValidAlignment(input.normalizedAlignment);

  const primaryExactMatch =
    primary !== null &&
    (primary.chars.length === scriptCps.length || primary.chars.join('') === scriptText);

  let chosen: ValidatedCharTimings | null = null;
  let usedNormalized = false;
  let exactCpMapping = false;

  if (primaryExactMatch && primary) {
    chosen = primary;
    exactCpMapping = primary.chars.length === scriptCps.length;
  } else if (primary) {
    chosen = primary;
    notes.push('Character timing length differed slightly from script; mapped proportionally.');
  } else if (normalized) {
    chosen = normalized;
    usedNormalized = true;
    notes.push('Used normalized character alignment from ElevenLabs.');
  }

  if (!chosen) {
    const fallbackDur = Math.max(
      0.5,
      input.audioDurationSec && Number.isFinite(input.audioDurationSec) && input.audioDurationSec > 0
        ? input.audioDurationSec
        : estimateSpeechSeconds(scriptText, input.locale)
    );
    notes.push('Fell back to proportional caption timing because character timestamps were missing.');
    const prop = alignProportionally(beats, beatRanges, fallbackDur, input.locale);
    const words = finalizeWords(prop.words, maxWords, notes);
    return {
      words,
      beatSpans: prop.beatSpans,
      confidence: 0.4,
      notes,
    };
  }

  const totalCpLen = Math.max(1, scriptCps.length);
  const chosenLen = chosen.chars.length;

  const mapCpToTimeIndex = (cpIndex: number): number => {
    if (exactCpMapping) {
      return clamp(cpIndex, 0, chosenLen - 1);
    }
    const scaled = Math.floor((cpIndex / totalCpLen) * chosenLen);
    return clamp(scaled, 0, chosenLen - 1);
  };

  const rawWords: CaptionWord[] = [];
  const beatSpans: BeatSpan[] = [];

  for (const range of beatRanges) {
    if (range.cpStart < 0 || range.cpEnd <= range.cpStart) {
      continue;
    }

    const tokenSpans = mapTokensWithinBeat(
      range.narration,
      range.cpStart,
      range.cpEnd,
      input.locale
    );
    if (tokenSpans.length === 0) continue;

    let beatFirstT0: number | null = null;
    let beatLastT1: number | null = null;

    for (const tok of tokenSpans) {
      // Find first & last non-whitespace char index inside chosen alignment if exact match
      let startIdx = mapCpToTimeIndex(tok.cpStart);
      let endIdx = mapCpToTimeIndex(Math.max(tok.cpStart, tok.cpEnd - 1));

      if (exactCpMapping) {
        while (startIdx < endIdx && WHITESPACE_CHAR_RE.test(chosen.chars[startIdx])) {
          startIdx += 1;
        }
        while (endIdx > startIdx && WHITESPACE_CHAR_RE.test(chosen.chars[endIdx])) {
          endIdx -= 1;
        }
      }

      const rawStart = chosen.starts[startIdx];
      const rawEnd = Math.max(rawStart + 0.001, chosen.ends[endIdx]);

      const t0 = roundNum(rawStart, 4);
      const t1 = roundNum(Math.max(rawEnd, t0 + MIN_WORD_SEC), 4);

      if (beatFirstT0 === null || t0 < beatFirstT0) beatFirstT0 = t0;
      if (beatLastT1 === null || t1 > beatLastT1) beatLastT1 = t1;

      rawWords.push({
        t0,
        t1,
        text: tok.text,
      });
    }

    if (beatFirstT0 !== null && beatLastT1 !== null) {
      const prevBeatEnd = beatSpans.length > 0 ? beatSpans[beatSpans.length - 1].t1 : 0;
      const b0 = roundNum(Math.max(prevBeatEnd, beatFirstT0), 4);
      const b1 = roundNum(Math.max(b0 + MIN_WORD_SEC, beatLastT1), 4);
      beatSpans.push({
        id: range.beatId,
        t0: b0,
        t1: b1,
      });
    }
  }

  const words = finalizeWords(rawWords, maxWords, notes);
  if (words.length === 0) {
    const fallbackDur = Math.max(
      0.5,
      input.audioDurationSec && Number.isFinite(input.audioDurationSec) && input.audioDurationSec > 0
        ? input.audioDurationSec
        : estimateSpeechSeconds(scriptText, input.locale)
    );
    notes.push('No tokens mapped from alignment; used proportional timing.');
    const prop = alignProportionally(beats, beatRanges, fallbackDur, input.locale);
    return {
      words: finalizeWords(prop.words, maxWords, notes),
      beatSpans: prop.beatSpans,
      confidence: 0.4,
      notes,
    };
  }

  const confidence = usedNormalized ? 0.78 : exactCpMapping ? 0.96 : 0.85;

  return {
    words,
    beatSpans,
    confidence,
    notes,
  };
}
