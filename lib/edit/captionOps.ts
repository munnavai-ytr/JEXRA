import {
  applySavedStyleLookKeys,
  CaptionLookSchema,
  CaptionsSchema,
  ENGINE_LIMITS,
  extractStyleResetLookKeys,
  hasAnyStyleResetLookKeys,
  isValidCaptionPhraseStyleId,
  stripStyleResetLookKeys,
  type CaptionLook,
  type CaptionLookBeforeStyle,
  type CaptionPhraseStyleId,
  type Captions,
  type CaptionWord,
} from '@/lib/engine';
import {
  CAPTION_PRESETS,
  captionStyleId,
  clampCaptionSizeStep,
  DEFAULT_CAPTION_STYLE,
  parseCaptionStyleId,
  type CaptionColor,
  type CaptionPosition,
  type CaptionSize,
  type CaptionStyleSpec,
} from '@/lib/render3d/captions';

export const CAPTION_LINE_GAP_SEC = 0.45;
export const CAPTION_LINE_MAX_WORDS = 7;
export const MIN_CAPTION_LINE_SEC = 0.3;
export const MIN_CAPTION_TRIM_SEC = 0.2;

export interface CaptionLine {
  index: number;
  startWordIndex: number;
  endWordIndex: number;
  t0: number;
  t1: number;
  text: string;
  wordCount: number;
}

export interface CaptionWordsResult {
  ok: boolean;
  words: CaptionWord[];
  error?: string;
  overlap?: boolean;
}

export interface CaptionModeResult {
  ok: boolean;
  mode: 'none' | 'words';
  error?: string;
}

export interface CaptionStyleResult {
  ok: boolean;
  preset?: string;
  error?: string;
}

export interface CaptionPresetChoice {
  key: string;
  label: string;
}

const FRIENDLY_PRESET_LABELS: Record<string, string> = {
  default: 'Bold',
  clean: 'Clean',
  soft: 'Soft',
  neon: 'Neon',
  minimal: 'Minimal',
};

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function charWeight(token: string): number {
  // Use Unicode code points so Bengali/Hindi/CJK characters weigh accurately
  const count = Array.from(token).length;
  return Math.max(1, count);
}

function splitCaptionText(raw: string): string[] {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => w.trim())
    .filter(Boolean);
}

function isSentenceEnding(text: string): boolean {
  return /[.!?।॥。！？]$/.test(text.trim());
}

function sanitizeWord(w: CaptionWord): CaptionWord | null {
  if (!w || typeof w.text !== 'string') return null;
  const text = w.text.trim();
  if (!text || !Number.isFinite(w.t0) || !Number.isFinite(w.t1)) return null;
  const t0 = Math.max(0, round3(w.t0));
  const t1 = Math.max(round3(t0 + 0.01), round3(w.t1));
  const phraseStyle =
    w.phraseStyle && isValidCaptionPhraseStyleId(w.phraseStyle) ? w.phraseStyle : undefined;
  return {
    t0,
    t1,
    text,
    ...(w.brk === true ? { brk: true } : {}),
    ...(phraseStyle ? { phraseStyle } : {}),
  };
}

function withBrkTrue(w: CaptionWord): CaptionWord {
  return w.brk === true ? w : { ...w, brk: true };
}

function sortAndFixOverlaps(words: readonly CaptionWord[]): CaptionWord[] {
  const cleaned = words
    .map(sanitizeWord)
    .filter((w): w is CaptionWord => w !== null)
    .sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);

  const out: CaptionWord[] = [];
  for (const w of cleaned) {
    const prev = out[out.length - 1];
    if (prev && w.t0 < prev.t1) {
      const nextT0 = prev.t1;
      const nextT1 = Math.max(round3(nextT0 + 0.01), w.t1);
      out.push({
        t0: nextT0,
        t1: nextT1,
        text: w.text,
        ...(w.brk === true ? { brk: true } : {}),
        ...(w.phraseStyle ? { phraseStyle: w.phraseStyle } : {}),
      });
    } else {
      out.push(w);
    }
  }
  return out;
}

function validateCaptionsOutput(
  words: CaptionWord[],
  mode: 'none' | 'words' = 'words',
  stylePreset?: string,
  phraseStyle?: CaptionPhraseStyleId
): { ok: true; words: CaptionWord[] } | { ok: false; error: string } {
  if (words.length > ENGINE_LIMITS.captionWords) {
    return {
      ok: false,
      error: `Too many caption words (limit ${ENGINE_LIMITS.captionWords}).`,
    };
  }
  const candidate: Captions = {
    mode,
    words,
    ...(stylePreset ? { stylePreset } : {}),
    ...(phraseStyle ? { phraseStyle } : {}),
  };
  const parsed = CaptionsSchema.safeParse(candidate);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      error: first ? first.message : 'Captions could not be validated.',
    };
  }
  return { ok: true, words: parsed.data.words ?? [] };
}

export function friendlyCaptionPresetLabel(key: string): string {
  const mapped = FRIENDLY_PRESET_LABELS[key.toLowerCase()];
  if (mapped) return mapped;
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getCaptionPresetChoices(
  presets: Record<string, unknown> = CAPTION_PRESETS
): CaptionPresetChoice[] {
  return Object.keys(presets).map((key) => ({
    key,
    label: friendlyCaptionPresetLabel(key),
  }));
}

/**
 * Groups timed caption words into readable lines.
 * Splits on time gaps >= 0.45s, sentence punctuation (incl. Bengali/Hindi danda),
 * or >= 7 words per line.
 */
export function groupCaptionLines(words: readonly CaptionWord[] | undefined): CaptionLine[] {
  if (!words || words.length === 0) return [];
  const valid = words
    .map((w) => sanitizeWord(w))
    .filter((w): w is CaptionWord => w !== null);
  if (valid.length === 0) return [];

  const lines: CaptionLine[] = [];
  let start = 0;

  for (let i = 0; i < valid.length; i += 1) {
    const cur = valid[i];
    const next = valid[i + 1];
    const lineLen = i - start + 1;
    const gapSplit = next !== undefined && next.t0 - cur.t1 >= CAPTION_LINE_GAP_SEC;
    const punctSplit = isSentenceEnding(cur.text);
    const lenSplit = lineLen >= CAPTION_LINE_MAX_WORDS;
    const brkSplit = next !== undefined && next.brk === true;
    const isLast = i === valid.length - 1;

    if (isLast || gapSplit || punctSplit || lenSplit || brkSplit) {
      const slice = valid.slice(start, i + 1);
      lines.push({
        index: lines.length,
        startWordIndex: start,
        endWordIndex: i + 1,
        t0: slice[0].t0,
        t1: slice[slice.length - 1].t1,
        text: slice.map((w) => w.text).join(' '),
        wordCount: slice.length,
      });
      start = i + 1;
    }
  }

  return lines;
}

function distributeWordsInRange(
  tokens: readonly string[],
  t0: number,
  t1: number
): CaptionWord[] {
  const safeT0 = Math.max(0, round3(t0));
  const safeT1 = Math.max(round3(safeT0 + 0.08 * tokens.length), round3(t1));
  const span = Math.max(0.05, safeT1 - safeT0);
  const weights = tokens.map(charWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0) || tokens.length;

  const out: CaptionWord[] = [];
  let cursor = safeT0;
  for (let i = 0; i < tokens.length; i += 1) {
    const share = (weights[i] / totalWeight) * span;
    const nextEnd = i === tokens.length - 1 ? safeT1 : Math.min(safeT1, cursor + share);
    const wT0 = round3(cursor);
    const wT1 = round3(Math.max(wT0 + 0.01, nextEnd));
    out.push({
      t0: wT0,
      t1: wT1,
      text: tokens[i],
    });
    cursor = wT1;
  }
  return out;
}

export function replaceLineText(
  words: readonly CaptionWord[],
  lineIndex: number,
  newText: string
): CaptionWordsResult {
  try {
    const base = words.map(sanitizeWord).filter((w): w is CaptionWord => w !== null);
    const lines = groupCaptionLines(base);
    const target = lines[lineIndex];
    if (!target) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }
    const tokens = splitCaptionText(newText);
    if (tokens.length === 0) {
      return { ok: false, words: base, error: 'Enter some caption text or remove the line.' };
    }
    const targetStyle = base[target.startWordIndex]?.phraseStyle;
    const rawReplacement = distributeWordsInRange(tokens, target.t0, target.t1);
    const replacement = targetStyle
      ? rawReplacement.map((w) => ({ ...w, phraseStyle: targetStyle }))
      : rawReplacement;
    if (base[target.startWordIndex]?.brk === true && replacement.length > 0) {
      replacement[0] = withBrkTrue(replacement[0]);
    }
    const tail = base.slice(target.endWordIndex);
    if (tail.length > 0 && replacement.length > 0) {
      const oldLast = base[target.endWordIndex - 1];
      const newLast = replacement[replacement.length - 1];
      if (
        oldLast &&
        isSentenceEnding(oldLast.text) &&
        !isSentenceEnding(newLast.text) &&
        tail[0].t0 - newLast.t1 < CAPTION_LINE_GAP_SEC
      ) {
        tail[0] = withBrkTrue(tail[0]);
      }
    }
    const next = sortAndFixOverlaps([
      ...base.slice(0, target.startWordIndex),
      ...replacement,
      ...tail,
    ]);
    const check = validateCaptionsOutput(next);
    if (!check.ok) {
      return { ok: false, words: base, error: check.error };
    }
    return { ok: true, words: check.words };
  } catch {
    return { ok: false, words: [...words], error: 'Could not update caption line.' };
  }
}

export function addCaptionLine(
  words: readonly CaptionWord[],
  line: { t0: number; t1: number; text: string },
  opts: { durationSec: number; replaceExisting?: boolean }
): CaptionWordsResult {
  try {
    const base = words.map(sanitizeWord).filter((w): w is CaptionWord => w !== null);
    const tokens = splitCaptionText(line.text);
    if (tokens.length === 0) {
      return { ok: false, words: base, error: 'Enter caption text to add.' };
    }
    if (!Number.isFinite(line.t0) || !Number.isFinite(line.t1)) {
      return { ok: false, words: base, error: 'Invalid caption time.' };
    }
    const maxDur = Number.isFinite(opts.durationSec) && opts.durationSec > 0 ? opts.durationSec : 60;
    const t0 = round3(Math.max(0, Math.min(maxDur - 0.1, line.t0)));
    const t1 = round3(Math.max(t0 + 0.2, Math.min(maxDur, line.t1)));

    const overlapping = base.filter((w) => w.t0 < t1 - 0.01 && w.t1 > t0 + 0.01);
    if (overlapping.length > 0 && !opts.replaceExisting) {
      return {
        ok: false,
        words: base,
        overlap: true,
        error: 'There is already a caption at that time.',
      };
    }

    const kept = opts.replaceExisting
      ? base.filter((w) => w.t1 <= t0 + 0.01 || w.t0 >= t1 - 0.01)
      : base;

    const added = distributeWordsInRange(tokens, t0, t1);
    const next = sortAndFixOverlaps([...kept, ...added]);
    const check = validateCaptionsOutput(next);
    if (!check.ok) {
      return { ok: false, words: base, error: check.error };
    }
    return { ok: true, words: check.words };
  } catch {
    return { ok: false, words: [...words], error: 'Could not add caption line.' };
  }
}

export function removeCaptionLine(
  words: readonly CaptionWord[],
  lineIndex: number
): CaptionWordsResult {
  try {
    const base = words.map(sanitizeWord).filter((w): w is CaptionWord => w !== null);
    const lines = groupCaptionLines(base);
    const target = lines[lineIndex];
    if (!target) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }
    const next = [
      ...base.slice(0, target.startWordIndex),
      ...base.slice(target.endWordIndex),
    ];
    const check = validateCaptionsOutput(next);
    if (!check.ok) {
      return { ok: false, words: base, error: check.error };
    }
    return { ok: true, words: check.words };
  } catch {
    return { ok: false, words: [...words], error: 'Could not remove caption line.' };
  }
}

export function retimeCaptionLine(
  words: readonly CaptionWord[],
  lineIndex: number,
  t0: number,
  t1: number,
  durationSec: number,
  opts?: { minDurSec?: number }
): CaptionWordsResult {
  try {
    const base = words.map(sanitizeWord).filter((w): w is CaptionWord => w !== null);
    if (!Number.isInteger(lineIndex) || lineIndex < 0) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || !Number.isFinite(durationSec) || durationSec <= 0) {
      return { ok: false, words: base, error: 'Invalid caption time.' };
    }
    const lines = groupCaptionLines(base);
    const target = lines[lineIndex];
    if (!target) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }
    const maxDur = Math.max(0.01, round3(durationSec));
    const prevEnd = lineIndex > 0 ? lines[lineIndex - 1].t1 : 0;
    const nextStart = lineIndex < lines.length - 1 ? Math.min(maxDur, lines[lineIndex + 1].t0) : maxDur;
    const minRule =
      opts?.minDurSec !== undefined && Number.isFinite(opts.minDurSec) && opts.minDurSec > 0
        ? opts.minDurSec
        : MIN_CAPTION_LINE_SEC;
    const minSpan = Math.min(minRule, Math.max(0.01, nextStart - prevEnd));
    if (nextStart - prevEnd < 0.01) {
      return { ok: false, words: base, error: 'No room to move this caption line.' };
    }

    const clampedT0 = round3(Math.max(prevEnd, Math.min(nextStart - minSpan, t0)));
    const clampedT1 = round3(Math.max(clampedT0 + minSpan, Math.min(nextStart, t1)));

    const slice = base.slice(target.startWordIndex, target.endWordIndex);
    if (slice.length === 0) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }

    // Re-spread proportionally by original word duration, falling back to character weight.
    const rawWeights = slice.map((w) => Math.max(0, w.t1 - w.t0));
    const rawTotal = rawWeights.reduce((a, b) => a + b, 0);
    const weights = rawTotal > 0.001 ? rawWeights : slice.map((w) => charWeight(w.text));
    const totalWeight = weights.reduce((a, b) => a + b, 0) || slice.length;
    const span = Math.max(0.01, clampedT1 - clampedT0);

    const minWordStep = Math.min(0.01, span / slice.length);
    const retimed: CaptionWord[] = [];
    let cursor = clampedT0;
    for (let i = 0; i < slice.length; i += 1) {
      const remainingWords = slice.length - i - 1;
      const share = (weights[i] / totalWeight) * span;
      const maxEndForWord = clampedT1 - remainingWords * minWordStep;
      const wT0 = round3(Math.max(clampedT0, Math.min(maxEndForWord - minWordStep, cursor)));
      const desiredEnd = i === slice.length - 1 ? clampedT1 : Math.min(maxEndForWord, wT0 + share);
      const wT1 = i === slice.length - 1
        ? clampedT1
        : round3(Math.max(wT0 + minWordStep, desiredEnd));
      retimed.push({
        t0: wT0,
        t1: Math.max(round3(wT0 + 0.001), wT1),
        text: slice[i].text,
        ...(i === 0 || slice[i].brk === true ? { brk: true } : {}),
        ...(slice[i].phraseStyle ? { phraseStyle: slice[i].phraseStyle } : {}),
      });
      cursor = retimed[retimed.length - 1].t1;
    }

    const tail = base.slice(target.endWordIndex);
    if (tail.length > 0) {
      tail[0] = withBrkTrue(tail[0]);
    }
    const next = [
      ...base.slice(0, target.startWordIndex),
      ...retimed,
      ...tail,
    ];
    const check = validateCaptionsOutput(next);
    if (!check.ok) {
      return { ok: false, words: base, error: check.error };
    }
    return { ok: true, words: check.words };
  } catch {
    return { ok: false, words: [...words], error: 'Could not update caption timing.' };
  }
}

export function getCaptionTrimBounds(
  lines: readonly CaptionLine[],
  lineIndex: number,
  durationSec: number,
  minDurSec: number = MIN_CAPTION_TRIM_SEC
): { minStart: number; maxStart: number; minEnd: number; maxEnd: number } | null {
  const target = lines[lineIndex];
  if (!target || !Number.isFinite(durationSec) || durationSec <= 0) return null;
  const maxDur = round3(durationSec);
  const prevEnd = lineIndex > 0 ? lines[lineIndex - 1].t1 : 0;
  const nextStart = lineIndex < lines.length - 1 ? Math.min(maxDur, lines[lineIndex + 1].t0) : maxDur;
  const safeMinRule = Number.isFinite(minDurSec) && minDurSec > 0 ? minDurSec : MIN_CAPTION_TRIM_SEC;
  const minSpan = Math.min(safeMinRule, Math.max(0.01, nextStart - prevEnd));
  return {
    minStart: round3(prevEnd),
    maxStart: round3(Math.max(prevEnd, target.t1 - minSpan)),
    minEnd: round3(Math.min(nextStart, target.t0 + minSpan)),
    maxEnd: round3(nextStart),
  };
}

export function getCaptionMoveBounds(
  lines: readonly CaptionLine[],
  lineIndex: number,
  durationSec: number
): { minT0: number; maxT0: number; curT0: number; curT1: number; dur: number } | null {
  const target = lines[lineIndex];
  if (!target || !Number.isFinite(durationSec) || durationSec <= 0) return null;
  const maxDur = round3(durationSec);
  const prevEnd = lineIndex > 0 ? lines[lineIndex - 1].t1 : 0;
  const nextStart = lineIndex < lines.length - 1 ? Math.min(maxDur, lines[lineIndex + 1].t0) : maxDur;
  const dur = Math.max(0.01, round3(target.t1 - target.t0));
  const minT0 = round3(prevEnd);
  const maxT0 = round3(Math.max(prevEnd, nextStart - dur));
  return {
    minT0,
    maxT0,
    curT0: round3(target.t0),
    curT1: round3(target.t1),
    dur,
  };
}

export type CaptionSplitCheck =
  | { ok: true; splitWordOffset: number }
  | { ok: false; reason: 'invalid_line' | 'single_word' | 'outside_playhead'; hint: string };

export function canSplitCaptionLine(
  words: readonly CaptionWord[] | undefined,
  lineIndex: number | null,
  playheadTimeSec: number
): CaptionSplitCheck {
  if (!words || lineIndex === null || !Number.isInteger(lineIndex) || lineIndex < 0) {
    return {
      ok: false,
      reason: 'invalid_line',
      hint: 'Select a caption line to split.',
    };
  }
  const base = words.map(sanitizeWord).filter((w): w is CaptionWord => w !== null);
  const lines = groupCaptionLines(base);
  const target = lines[lineIndex];
  if (!target) {
    return {
      ok: false,
      reason: 'invalid_line',
      hint: 'Select a caption line to split.',
    };
  }
  if (target.wordCount < 2) {
    return {
      ok: false,
      reason: 'single_word',
      hint: 'This caption has only one word.',
    };
  }
  if (
    !Number.isFinite(playheadTimeSec) ||
    playheadTimeSec <= target.t0 + 1e-4 ||
    playheadTimeSec >= target.t1 - 1e-4
  ) {
    return {
      ok: false,
      reason: 'outside_playhead',
      hint: 'Move the playhead inside the caption to split.',
    };
  }

  const slice = base.slice(target.startWordIndex, target.endWordIndex);
  if (slice.length < 2) {
    return {
      ok: false,
      reason: 'single_word',
      hint: 'This caption has only one word.',
    };
  }

  let bestOffset = 1;
  let bestDist = Infinity;
  for (let j = 1; j < slice.length; j += 1) {
    const boundaryT = (slice[j - 1].t1 + slice[j].t0) / 2;
    const dist = Math.abs(playheadTimeSec - boundaryT);
    if (dist < bestDist) {
      bestDist = dist;
      bestOffset = j;
    }
  }
  return { ok: true, splitWordOffset: bestOffset };
}

export function splitCaptionLine(
  words: readonly CaptionWord[],
  lineIndex: number,
  playheadTimeSec: number
): CaptionWordsResult {
  try {
    const base = words.map(sanitizeWord).filter((w): w is CaptionWord => w !== null);
    const check = canSplitCaptionLine(base, lineIndex, playheadTimeSec);
    if (!check.ok) {
      return { ok: false, words: base, error: check.hint };
    }
    const lines = groupCaptionLines(base);
    const target = lines[lineIndex];
    if (!target) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }
    const splitIdx = target.startWordIndex + check.splitWordOffset;
    const next = base.map((w, idx) => {
      if (
        idx === target.startWordIndex ||
        idx === splitIdx ||
        idx === target.endWordIndex
      ) {
        return withBrkTrue(w);
      }
      return w;
    });
    const validated = validateCaptionsOutput(next);
    if (!validated.ok) {
      return { ok: false, words: base, error: validated.error };
    }
    return { ok: true, words: validated.words };
  } catch {
    return { ok: false, words: [...words], error: 'Could not split caption line.' };
  }
}

export function moveCaptionLine(
  words: readonly CaptionWord[],
  lineIndex: number,
  targetT0: number,
  durationSec: number
): CaptionWordsResult {
  try {
    const base = words.map(sanitizeWord).filter((w): w is CaptionWord => w !== null);
    if (!Number.isInteger(lineIndex) || lineIndex < 0) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }
    if (!Number.isFinite(targetT0) || !Number.isFinite(durationSec) || durationSec <= 0) {
      return { ok: false, words: base, error: 'Invalid caption time.' };
    }
    const lines = groupCaptionLines(base);
    const target = lines[lineIndex];
    if (!target) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }
    const bounds = getCaptionMoveBounds(lines, lineIndex, durationSec);
    if (!bounds) {
      return { ok: false, words: base, error: 'Invalid caption time.' };
    }
    const maxDur = Math.max(0.01, round3(durationSec));
    const nextStart = lineIndex < lines.length - 1 ? Math.min(maxDur, lines[lineIndex + 1].t0) : maxDur;
    if (nextStart - bounds.minT0 < 0.01) {
      return { ok: false, words: base, error: 'No room to move this caption line.' };
    }

    const clampedT0 = round3(Math.max(bounds.minT0, Math.min(bounds.maxT0, targetT0)));
    const delta = clampedT0 - target.t0;

    const slice = base.slice(target.startWordIndex, target.endWordIndex);
    if (slice.length === 0) {
      return { ok: false, words: base, error: 'That caption line could not be found.' };
    }

    const moved: CaptionWord[] = [];
    let prevWordEnd = bounds.minT0;
    for (let i = 0; i < slice.length; i += 1) {
      const remaining = slice.length - i - 1;
      const maxWordStart = nextStart - remaining * 0.01 - 0.01;
      const rawStart = i === 0 ? clampedT0 : slice[i].t0 + delta;
      const wT0 = round3(Math.max(prevWordEnd, Math.min(maxWordStart, rawStart)));
      const maxWordEnd = nextStart - remaining * 0.01;
      const wT1 = round3(Math.max(wT0 + 0.01, Math.min(maxWordEnd, slice[i].t1 + delta)));
      moved.push({
        t0: wT0,
        t1: wT1,
        text: slice[i].text,
        ...(i === 0 || slice[i].brk === true ? { brk: true } : {}),
        ...(slice[i].phraseStyle ? { phraseStyle: slice[i].phraseStyle } : {}),
      });
      prevWordEnd = wT1;
    }

    const tail = base.slice(target.endWordIndex);
    if (tail.length > 0) {
      tail[0] = withBrkTrue(tail[0]);
    }
    const next = [
      ...base.slice(0, target.startWordIndex),
      ...moved,
      ...tail,
    ];
    const check = validateCaptionsOutput(next);
    if (!check.ok) {
      return { ok: false, words: base, error: check.error };
    }
    return { ok: true, words: check.words };
  } catch {
    return { ok: false, words: [...words], error: 'Could not move caption line.' };
  }
}

export function setCaptionMode(mode: string): CaptionModeResult {
  if (mode === 'none' || mode === 'words') {
    return { ok: true, mode };
  }
  return { ok: false, mode: 'words', error: 'Choose captions on or off.' };
}

export function setStylePreset(
  name: string,
  presets: Record<string, unknown> = CAPTION_PRESETS
): CaptionStyleResult {
  const clean = name.trim();
  if (!clean || !Object.prototype.hasOwnProperty.call(presets, clean)) {
    return { ok: false, error: 'That caption style is not available.' };
  }
  return { ok: true, preset: clean };
}

export interface CaptionStylePatch {
  size?: CaptionSize;
  color?: CaptionColor;
  position?: CaptionPosition;
  sizeDelta?: -2 | -1 | 1 | 2;
}

export type CaptionLookResetKey = 'font' | 'anim' | 'outline' | 'box' | 'basic';

export interface CaptionEditOp {
  op:
    | 'replace'
    | 'add'
    | 'remove'
    | 'retime'
    | 'split'
    | 'move'
    | 'style'
    | 'mode'
    | 'set_look'
    | 'phrase_style';
  lineIndex?: number;
  t0?: number;
  t1?: number;
  playheadTimeSec?: number;
  minDurSec?: number;
  text?: string;
  preset?: string;
  style?: CaptionStylePatch;
  phraseStyle?: CaptionPhraseStyleId | 'none' | null;
  applyToAll?: boolean;
  wordStartIndex?: number;
  wordEndIndex?: number;
  mode?: 'none' | 'words';
  patch?: CaptionLook;
  reset?: CaptionLookResetKey[];
}

export function cleanCaptionLook(raw?: CaptionLook): CaptionLook | undefined {
  if (!raw) return undefined;
  const parsed = CaptionLookSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const d = parsed.data;
  const out: CaptionLook = {};

  if (d.font && d.font !== 'standard') out.font = d.font;
  if (d.anim && d.anim !== 'pop') out.anim = d.anim;
  if (d.animOut && d.animOut !== 'none') out.animOut = d.animOut;
  if (d.animSpeed !== undefined && Math.abs(d.animSpeed - 1) >= 0.005) {
    out.animSpeed = Math.round(d.animSpeed * 100) / 100;
  }
  const box = d.box && d.box !== 'none' ? d.box : undefined;
  if (box) out.box = box;

  if (d.outline) {
    if (d.outline !== 'normal' || box === 'light' || box === 'yellow') {
      out.outline = d.outline;
    }
  }
  if (d.dx !== undefined && Math.abs(d.dx) >= 0.0005) {
    out.dx = Math.round(d.dx * 1000) / 1000;
  }
  if (d.dy !== undefined && Math.abs(d.dy) >= 0.0005) {
    out.dy = Math.round(d.dy * 1000) / 1000;
  }
  if (d.zoom !== undefined && Math.abs(d.zoom - 1) >= 0.0005) {
    out.zoom = Math.round(d.zoom * 1000) / 1000;
  }
  if (d.rotate !== undefined && Math.abs(d.rotate) >= 0.05) {
    out.rotate = Math.round(d.rotate * 10) / 10;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function stableLookEqual(a?: CaptionLook, b?: CaptionLook): boolean {
  const ca = cleanCaptionLook(a);
  const cb = cleanCaptionLook(b);
  return (
    ca?.font === cb?.font &&
    ca?.anim === cb?.anim &&
    ca?.animOut === cb?.animOut &&
    ca?.animSpeed === cb?.animSpeed &&
    ca?.outline === cb?.outline &&
    ca?.box === cb?.box &&
    ca?.dx === cb?.dx &&
    ca?.dy === cb?.dy &&
    ca?.zoom === cb?.zoom &&
    ca?.rotate === cb?.rotate
  );
}

export interface ApplyCaptionOpsResult {
  ok: boolean;
  captions: Captions;
  error?: string;
  overlap?: boolean;
  firstChangedTime?: number;
  redundantCount?: number;
  totalCount?: number;
  redundantReason?: string;
}

export function resolveMergedCaptionStyleId(
  currentPreset: string | undefined,
  patch: CaptionStylePatch
): string {
  const base: CaptionStyleSpec =
    parseCaptionStyleId(currentPreset) ?? { ...DEFAULT_CAPTION_STYLE };
  const nextSize = patch.size
    ? patch.size
    : patch.sizeDelta
      ? clampCaptionSizeStep(base.size, patch.sizeDelta)
      : base.size;
  const nextColor = patch.color ?? base.color;
  const nextPosition = patch.position ?? base.position;
  return captionStyleId({ size: nextSize, color: nextColor, position: nextPosition });
}

export function isValidCaptionPresetOrId(
  name: string,
  presets: Record<string, unknown> = CAPTION_PRESETS
): boolean {
  const clean = name.trim();
  if (!clean) return false;
  if (Object.prototype.hasOwnProperty.call(presets, clean)) return true;
  return parseCaptionStyleId(clean) !== null;
}

export function formatCaptionStyleSummary(styleId?: string): string {
  const s = parseCaptionStyleId(styleId) ?? DEFAULT_CAPTION_STYLE;
  return `${s.size.toUpperCase()} · ${s.color} · ${s.position}`;
}

export function applyCaptionOps(
  current: Captions,
  ops: readonly CaptionEditOp[],
  opts: {
    durationSec: number;
    replaceExistingOnAdd?: boolean;
    presets?: Record<string, unknown>;
  }
): ApplyCaptionOpsResult {
  let words: CaptionWord[] = [...(current.words ?? [])];
  let mode: 'none' | 'words' = current.mode;
  let stylePreset = current.stylePreset;
  let phraseStyle: CaptionPhraseStyleId | undefined =
    current.phraseStyle && isValidCaptionPhraseStyleId(current.phraseStyle)
      ? current.phraseStyle
      : undefined;
  let look: CaptionLook | undefined = current.look ? { ...current.look } : undefined;
  let lookBeforeStyle: CaptionLookBeforeStyle | undefined =
    current.lookBeforeStyle !== undefined ? { ...current.lookBeforeStyle } : undefined;
  let firstChangedTime: number | undefined;
  let redundantCount = 0;
  let redundantReason: string | undefined;

  for (const op of ops) {
    if (op.op === 'mode') {
      const res = setCaptionMode(op.mode ?? '');
      if (!res.ok) return { ok: false, captions: current, error: res.error };
      if (mode === res.mode) {
        redundantCount += 1;
        redundantReason =
          res.mode === 'words'
            ? 'captions are already turned on'
            : 'captions are already turned off';
      }
      mode = res.mode;
    } else if (op.op === 'style') {
      let nextPreset: string | undefined;
      if (op.style) {
        nextPreset = resolveMergedCaptionStyleId(stylePreset, op.style);
      } else if (op.preset) {
        const clean = op.preset.trim();
        if (!isValidCaptionPresetOrId(clean, opts.presets)) {
          return { ok: false, captions: current, error: 'That caption style is not available.' };
        }
        nextPreset = clean;
      } else {
        return { ok: false, captions: current, error: 'No caption style was provided.' };
      }

      const curCanonical = captionStyleId(parseCaptionStyleId(stylePreset) ?? DEFAULT_CAPTION_STYLE);
      const nextCanonical = captionStyleId(parseCaptionStyleId(nextPreset) ?? DEFAULT_CAPTION_STYLE);
      if (curCanonical === nextCanonical) {
        redundantCount += 1;
        redundantReason = 'the captions already use that style';
      }
      stylePreset = nextPreset === 'm-white-lower' ? 'default' : nextPreset;
    } else if (op.op === 'phrase_style') {
      const rawStyle = op.phraseStyle;
      let nextStyle: CaptionPhraseStyleId | undefined;
      if (rawStyle === null || rawStyle === undefined || rawStyle === 'none') {
        nextStyle = undefined;
      } else {
        const clean = typeof rawStyle === 'string' ? rawStyle.trim() : '';
        if (!isValidCaptionPhraseStyleId(clean)) {
          return { ok: false, captions: current, error: 'That caption style is not available.' };
        }
        nextStyle = clean;
      }

      const applyAll = op.applyToAll !== false;
      if (applyAll) {
        const hadWordOverrides = words.some((w) => w.phraseStyle !== undefined);
        const hadGlobalStyle = phraseStyle !== undefined;
        const cleanedCurrentLook = cleanCaptionLook(look);
        if (nextStyle !== undefined) {
          if (
            phraseStyle === nextStyle &&
            !hadWordOverrides &&
            !hasAnyStyleResetLookKeys(cleanedCurrentLook)
          ) {
            redundantCount += 1;
            redundantReason = 'the captions already use that style';
          }
          if (!hadGlobalStyle && lookBeforeStyle === undefined) {
            lookBeforeStyle = extractStyleResetLookKeys(cleanedCurrentLook);
          }
          look = stripStyleResetLookKeys(look);
        } else {
          if (
            !hadGlobalStyle &&
            !hadWordOverrides &&
            lookBeforeStyle === undefined
          ) {
            redundantCount += 1;
            redundantReason = 'captions already have no phrase style';
          }
          if (hadGlobalStyle || lookBeforeStyle !== undefined) {
            look = cleanCaptionLook(applySavedStyleLookKeys(look, lookBeforeStyle));
            lookBeforeStyle = undefined;
          }
        }
        phraseStyle = nextStyle;
        if (hadWordOverrides) {
          words = words.map((w) => {
            if (w.phraseStyle === undefined) return w;
            const rest = { ...w };
            delete rest.phraseStyle;
            return rest;
          });
        }
      } else {
        let start = -1;
        let end = -1;
        if (
          op.wordStartIndex !== undefined &&
          op.wordEndIndex !== undefined &&
          Number.isFinite(op.wordStartIndex) &&
          Number.isFinite(op.wordEndIndex)
        ) {
          start = Math.max(0, Math.floor(op.wordStartIndex));
          end = Math.min(words.length, Math.floor(op.wordEndIndex));
        } else if (op.lineIndex !== undefined) {
          const lines = groupCaptionLines(words);
          const targetLine = lines[op.lineIndex];
          if (targetLine) {
            start = targetLine.startWordIndex;
            end = targetLine.endWordIndex;
          }
        }
        if (start < 0 || end <= start) {
          return { ok: false, captions: current, error: 'Select a caption first.' };
        }

        const alreadyMatches = words
          .slice(start, end)
          .every((w) => (w.phraseStyle ?? phraseStyle) === nextStyle);
        if (alreadyMatches) {
          redundantCount += 1;
          redundantReason =
            nextStyle === undefined
              ? 'that caption already has no phrase style'
              : 'that caption already uses that style';
        }

        if (nextStyle === undefined) {
          const globalToPreserve = phraseStyle;
          phraseStyle = undefined;
          words = words.map((w, idx) => {
            if (idx >= start && idx < end) {
              if (w.phraseStyle === undefined) return w;
              const rest = { ...w };
              delete rest.phraseStyle;
              return rest;
            }
            if (w.phraseStyle !== undefined || globalToPreserve === undefined) {
              return w;
            }
            return { ...w, phraseStyle: globalToPreserve };
          });
        } else {
          words = words.map((w, idx) =>
            idx >= start && idx < end ? { ...w, phraseStyle: nextStyle } : w
          );
        }
      }
    } else if (op.op === 'set_look') {
      const prevLook = look ? { ...look } : undefined;
      const working: CaptionLook = look ? { ...look } : {};
      if (op.reset) {
        for (const key of op.reset) {
          if (key === 'font') delete working.font;
          else if (key === 'anim') {
            delete working.anim;
            delete working.animOut;
            delete working.animSpeed;
          }
          else if (key === 'outline') delete working.outline;
          else if (key === 'box') delete working.box;
          else if (key === 'basic') {
            delete working.dx;
            delete working.dy;
            delete working.zoom;
            delete working.rotate;
          }
        }
      }
      if (op.patch !== undefined) {
        const checkedPatch = CaptionLookSchema.safeParse(op.patch);
        if (!checkedPatch.success) {
          return {
            ok: false,
            captions: current,
            error: checkedPatch.error.issues[0]?.message || 'Invalid caption look settings.',
          };
        }
        Object.assign(working, checkedPatch.data);
      }
      const nextLook = cleanCaptionLook(working);
      if (stableLookEqual(prevLook, nextLook)) {
        redundantCount += 1;
        redundantReason = 'the captions already use that look';
      }
      look = nextLook;
    } else if (op.op === 'replace') {
      const idx = op.lineIndex ?? -1;
      const lines = groupCaptionLines(words);
      const prevLine = lines[idx];
      if (firstChangedTime === undefined && prevLine) {
        firstChangedTime = prevLine.t0;
      }
      const res = replaceLineText(words, idx, op.text ?? '');
      if (!res.ok) return { ok: false, captions: current, error: res.error };
      if (prevLine && prevLine.text === (op.text ?? '').replace(/\s+/g, ' ').trim()) {
        redundantCount += 1;
        redundantReason = 'that caption line already says the same text';
      }
      words = res.words;
      mode = 'words';
    } else if (op.op === 'add') {
      const t0 = op.t0 ?? 0;
      const t1 = op.t1 ?? t0 + 1.5;
      if (firstChangedTime === undefined) firstChangedTime = Math.max(0, t0);
      const res = addCaptionLine(
        words,
        { t0, t1, text: op.text ?? '' },
        { durationSec: opts.durationSec, replaceExisting: opts.replaceExistingOnAdd }
      );
      if (!res.ok) {
        return { ok: false, captions: current, error: res.error, overlap: res.overlap };
      }
      words = res.words;
      mode = 'words';
    } else if (op.op === 'retime') {
      const idx = op.lineIndex ?? -1;
      const lines = groupCaptionLines(words);
      const prevLine = lines[idx];
      if (!prevLine) {
        return { ok: false, captions: current, error: 'That caption line could not be found.' };
      }
      const nextT0 = op.t0 ?? prevLine.t0;
      const nextT1 = op.t1 ?? prevLine.t1;
      const res = retimeCaptionLine(words, idx, nextT0, nextT1, opts.durationSec, {
        minDurSec: op.minDurSec,
      });
      if (!res.ok) return { ok: false, captions: current, error: res.error };
      const afterLines = groupCaptionLines(res.words);
      const afterLine = afterLines[idx];
      if (firstChangedTime === undefined) {
        firstChangedTime = afterLine ? afterLine.t0 : prevLine.t0;
      }
      if (
        afterLine &&
        Math.abs(afterLine.t0 - prevLine.t0) < 0.005 &&
        Math.abs(afterLine.t1 - prevLine.t1) < 0.005
      ) {
        redundantCount += 1;
        redundantReason = 'that caption already uses that timing';
      }
      words = res.words;
    } else if (op.op === 'split') {
      const idx = op.lineIndex ?? -1;
      const lines = groupCaptionLines(words);
      const prevLine = lines[idx];
      const splitAt = op.playheadTimeSec ?? prevLine?.t0 ?? 0;
      if (firstChangedTime === undefined && prevLine) {
        firstChangedTime = splitAt;
      }
      const res = splitCaptionLine(words, idx, splitAt);
      if (!res.ok) return { ok: false, captions: current, error: res.error };
      words = res.words;
    } else if (op.op === 'move') {
      const idx = op.lineIndex ?? -1;
      const lines = groupCaptionLines(words);
      const prevLine = lines[idx];
      if (!prevLine) {
        return { ok: false, captions: current, error: 'That caption line could not be found.' };
      }
      const nextT0 = op.t0 ?? prevLine.t0;
      const res = moveCaptionLine(words, idx, nextT0, opts.durationSec);
      if (!res.ok) return { ok: false, captions: current, error: res.error };
      const afterLines = groupCaptionLines(res.words);
      const afterLine = afterLines[idx];
      if (firstChangedTime === undefined) {
        firstChangedTime = afterLine ? afterLine.t0 : prevLine.t0;
      }
      if (afterLine && Math.abs(afterLine.t0 - prevLine.t0) < 0.005) {
        redundantCount += 1;
        redundantReason = 'that caption is already at that position';
      }
      words = res.words;
    } else if (op.op === 'remove') {
      const idx = op.lineIndex ?? -1;
      const lines = groupCaptionLines(words);
      if (firstChangedTime === undefined && lines[idx]) {
        firstChangedTime = lines[idx].t0;
      }
      const res = removeCaptionLine(words, idx);
      if (!res.ok) return { ok: false, captions: current, error: res.error };
      words = res.words;
    }
  }

  const cleanedLook = cleanCaptionLook(look);
  const next: Captions = {
    mode,
    words,
    ...(stylePreset ? { stylePreset } : {}),
    ...(phraseStyle ? { phraseStyle } : {}),
    ...(cleanedLook ? { look: cleanedLook } : {}),
    ...(lookBeforeStyle !== undefined ? { lookBeforeStyle } : {}),
  };
  const check = CaptionsSchema.safeParse(next);
  if (!check.success) {
    return {
      ok: false,
      captions: current,
      error: check.error.issues[0]?.message || 'Captions could not be validated.',
    };
  }
  return {
    ok: true,
    captions: check.data,
    redundantCount,
    totalCount: ops.length,
    ...(redundantReason ? { redundantReason } : {}),
    ...(firstChangedTime !== undefined ? { firstChangedTime } : {}),
  };
}
