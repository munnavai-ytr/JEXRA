import {
  isValidCaptionPhraseStyleId,
  type CaptionLook,
  type CaptionPhraseStyleId,
  type CaptionWord,
  type VideoSpec,
} from '../spec/types';
import { clamp } from '../util/rng';

export const CAPTION_PHRASE_LINE_GAP_SEC = 0.45;
export const CAPTION_PHRASE_MAX_WORDS = 4;
export const CAPTION_PHRASE_MAX_ROWS = 2;
export const CAPTION_PHRASE_MAX_WIDTH_RATIO = 0.85;
export const CAPTION_PHRASE_SILENCE_HIDE_SEC = 1.0;

const SENTENCE_END_RE = /[.!?।॥。！？]$/;

export interface CaptionPhraseWordItem {
  wordIndex: number;
  t0: number;
  t1: number;
  text: string;
  brk?: true;
  phraseStyle?: CaptionPhraseStyleId;
}

export interface CaptionPhrase {
  index: number;
  startWordIndex: number;
  endWordIndex: number;
  words: CaptionPhraseWordItem[];
  start: number;
  end: number;
  visibleEnd: number;
  phraseStyle?: CaptionPhraseStyleId;
  hasWordStyleOverride?: boolean;
}

export interface BuildCaptionPhrasesOptions {
  maxRowWidthPx?: number;
  maxRows?: number;
  spaceWidthPx?: number;
  silenceHideSec?: number;
  measureWordWidth?: (text: string) => number;
  globalPhraseStyle?: CaptionPhraseStyleId;
}

function splitLongLineIntoChunks(
  line: readonly CaptionPhraseWordItem[]
): CaptionPhraseWordItem[][] {
  if (line.length <= CAPTION_PHRASE_MAX_WORDS) {
    return [line.slice()];
  }
  const n = line.length;
  const chunkCount = Math.ceil(n / CAPTION_PHRASE_MAX_WORDS);
  const baseSize = Math.floor(n / chunkCount);
  const extra = n % chunkCount;
  const chunks: CaptionPhraseWordItem[][] = [];
  let cursor = 0;
  for (let c = 0; c < chunkCount; c += 1) {
    const size = baseSize + (c < extra ? 1 : 0);
    chunks.push(line.slice(cursor, cursor + size));
    cursor += size;
  }
  return chunks;
}

function findWidthOverflowIndex(
  chunk: readonly CaptionPhraseWordItem[],
  maxRowWidthPx: number,
  maxRows: number,
  spaceWidthPx: number,
  measureWordWidth: (text: string) => number
): number {
  let row = 1;
  let rowWidth = 0;
  let wordsInRow = 0;

  for (let i = 0; i < chunk.length; i += 1) {
    const w = Math.max(0, measureWordWidth(chunk[i].text));
    if (wordsInRow === 0) {
      rowWidth = w;
      wordsInRow = 1;
      continue;
    }
    if (rowWidth + spaceWidthPx + w <= maxRowWidthPx) {
      rowWidth += spaceWidthPx + w;
      wordsInRow += 1;
    } else {
      row += 1;
      if (row > maxRows) {
        return i;
      }
      rowWidth = w;
      wordsInRow = 1;
    }
  }

  return -1;
}

function splitChunkByWidth(
  chunk: readonly CaptionPhraseWordItem[],
  maxRowWidthPx: number,
  maxRows: number,
  spaceWidthPx: number,
  measureWordWidth: (text: string) => number
): CaptionPhraseWordItem[][] {
  if (chunk.length <= 1 || maxRowWidthPx <= 0) {
    return [chunk.slice()];
  }

  const out: CaptionPhraseWordItem[][] = [];
  let remaining = chunk.slice();

  while (remaining.length > 1) {
    const overflowIdx = findWidthOverflowIndex(
      remaining,
      maxRowWidthPx,
      maxRows,
      spaceWidthPx,
      measureWordWidth
    );
    if (overflowIdx < 0) {
      out.push(remaining);
      return out;
    }

    // Prefer balanced split (avoid 1-word trailing orphan when 4-word chunk splits at index 3)
    let splitAt = Math.max(1, overflowIdx);
    if (remaining.length === 4 && splitAt === 3) {
      const twoWordFit = findWidthOverflowIndex(
        remaining.slice(0, 2),
        maxRowWidthPx,
        maxRows,
        spaceWidthPx,
        measureWordWidth
      );
      if (twoWordFit < 0) {
        splitAt = 2;
      }
    }

    out.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt);
  }

  if (remaining.length > 0) {
    out.push(remaining);
  }
  return out;
}

/**
 * Pure phrase builder shared by both Preview (`evaluateCaptionsAt`) and Export.
 *
 * 1. Groups timed words into natural caption lines (`brk` flag, pauses >= 0.45s, sentence
 *    punctuation, or per-phrase style changes).
 * 2. Splits lines longer than 4 words into balanced chunks of 2-4 words.
 * 3. Also splits chunks that would overflow `maxRows` (2) rows of `85%` video width.
 * 4. Keeps each phrase visible until the next phrase starts, hiding during silences > 1s.
 */
export function buildCaptionPhrases(
  words: readonly CaptionWord[] | undefined,
  opts: BuildCaptionPhrasesOptions = {}
): CaptionPhrase[] {
  if (!words || words.length === 0) return [];

  const valid: CaptionPhraseWordItem[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (!w || typeof w.text !== 'string') continue;
    const text = w.text.trim();
    if (!text || !Number.isFinite(w.t0) || !Number.isFinite(w.t1)) continue;
    const t0 = Math.max(0, w.t0);
    const t1 = Math.max(t0 + 0.001, w.t1);
    const style = isValidCaptionPhraseStyleId(w.phraseStyle) ? w.phraseStyle : undefined;
    valid.push({
      wordIndex: i,
      t0,
      t1,
      text,
      ...(w.brk === true ? { brk: true as const } : {}),
      ...(style ? { phraseStyle: style } : {}),
    });
  }
  if (valid.length === 0) return [];

  // Step 1: group into base lines
  const baseLines: CaptionPhraseWordItem[][] = [];
  let lineStart = 0;
  for (let i = 0; i < valid.length; i += 1) {
    const cur = valid[i];
    const next = valid[i + 1];
    const isLast = i === valid.length - 1;
    const gapSplit = next !== undefined && next.t0 - cur.t1 >= CAPTION_PHRASE_LINE_GAP_SEC;
    const punctSplit = SENTENCE_END_RE.test(cur.text);
    const brkSplit = next !== undefined && next.brk === true;
    const styleSplit = next !== undefined && (cur.phraseStyle ?? '') !== (next.phraseStyle ?? '');

    if (isLast || gapSplit || punctSplit || brkSplit || styleSplit) {
      baseLines.push(valid.slice(lineStart, i + 1));
      lineStart = i + 1;
    }
  }

  // Step 2 & 3: chunk >4 words into 2..4, and split if wider than 2 rows at maxRowWidthPx
  const maxRows = opts.maxRows ?? CAPTION_PHRASE_MAX_ROWS;
  const maxRowWidthPx = opts.maxRowWidthPx ?? 0;
  const spaceWidthPx = opts.spaceWidthPx ?? 0;
  const measureWordWidth = opts.measureWordWidth;

  const chunks: CaptionPhraseWordItem[][] = [];
  for (const line of baseLines) {
    const countChunks = splitLongLineIntoChunks(line);
    for (const chunk of countChunks) {
      if (measureWordWidth && maxRowWidthPx > 0) {
        const fitted = splitChunkByWidth(
          chunk,
          maxRowWidthPx,
          maxRows,
          spaceWidthPx,
          measureWordWidth
        );
        for (const f of fitted) chunks.push(f);
      } else {
        chunks.push(chunk);
      }
    }
  }

  // Step 4: compute phrase windows (stay visible until next phrase starts; hide if gap > 1s)
  const silenceHideSec =
    opts.silenceHideSec !== undefined && Number.isFinite(opts.silenceHideSec) && opts.silenceHideSec >= 0
      ? opts.silenceHideSec
      : CAPTION_PHRASE_SILENCE_HIDE_SEC;
  const globalStyle = isValidCaptionPhraseStyleId(opts.globalPhraseStyle)
    ? opts.globalPhraseStyle
    : undefined;

  const phrases: CaptionPhrase[] = new Array(chunks.length);
  for (let i = 0; i < chunks.length; i += 1) {
    const cw = chunks[i];
    const start = cw[0].t0;
    const end = cw[cw.length - 1].t1;
    const nextStart = i + 1 < chunks.length ? chunks[i + 1][0].t0 : undefined;
    let visibleEnd = end;
    if (nextStart !== undefined) {
      const gap = Math.max(0, nextStart - end);
      visibleEnd = gap > silenceHideSec + 1e-6 ? end : Math.max(end, nextStart);
    }
    const wordStyle = cw.find((w) => w.phraseStyle)?.phraseStyle;
    phrases[i] = {
      index: i,
      startWordIndex: cw[0].wordIndex,
      endWordIndex: cw[cw.length - 1].wordIndex + 1,
      words: cw,
      start,
      end,
      visibleEnd,
      phraseStyle: wordStyle ?? globalStyle,
      ...(wordStyle ? { hasWordStyleOverride: true } : {}),
    };
  }

  return phrases;
}

const SIZE_RATIOS: Record<string, number> = {
  s: 0.06,
  m: 0.075,
  l: 0.095,
  xl: 0.115,
};

function estimateCaptionFontPx(
  height: number,
  stylePreset: string | undefined,
  look: CaptionLook | undefined
): number {
  let ratio = 0.075;
  if (stylePreset) {
    const clean = stylePreset.trim().toLowerCase();
    const first = clean.split('-')[0];
    if (first && Object.prototype.hasOwnProperty.call(SIZE_RATIOS, first)) {
      ratio = SIZE_RATIOS[first];
    }
  }
  const zoom =
    look?.zoom !== undefined && Number.isFinite(look.zoom) ? clamp(look.zoom, 0.5, 2.0) : 1;
  return Math.max(10, height * ratio * zoom);
}

export function estimateCaptionWordWidth(text: string, fontPx: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    const cp = text.codePointAt(i);
    if (cp === undefined) continue;
    if (cp > 0xffff) i += 1;
    // Wide Indic/CJK/emoji glyphs need slightly higher width weight than ASCII
    units += cp > 0x02ff ? 0.72 : 0.58;
  }
  return Math.max(fontPx * 0.4, units * fontPx);
}

const phrasesByWordsCache = new WeakMap<
  readonly CaptionWord[],
  Map<string, CaptionPhrase[]>
>();

export function getPhrasesForSpec(spec: Pick<VideoSpec, 'meta' | 'captions'>): CaptionPhrase[] {
  const words = spec.captions.words;
  if (!words || words.length === 0) return [];

  const width = spec.meta.width > 0 ? spec.meta.width : 1080;
  const height = spec.meta.height > 0 ? spec.meta.height : 1920;
  const globalStyle = isValidCaptionPhraseStyleId(spec.captions.phraseStyle)
    ? spec.captions.phraseStyle
    : undefined;
  const hasAnyPhraseStyle = Boolean(
    globalStyle || words.some((w) => isValidCaptionPhraseStyleId(w.phraseStyle))
  );
  const estFontPx =
    estimateCaptionFontPx(height, spec.captions.stylePreset, spec.captions.look) *
    (hasAnyPhraseStyle ? 1.2 : 1);

  const key = `${globalStyle ?? ''}|${hasAnyPhraseStyle ? 'p' : 's'}|${width}x${height}|${Math.round(estFontPx * 10)}`;
  let inner = phrasesByWordsCache.get(words);
  if (inner) {
    const cached = inner.get(key);
    if (cached) return cached;
  } else {
    inner = new Map<string, CaptionPhrase[]>();
    phrasesByWordsCache.set(words, inner);
  }

  const maxRowWidthPx = width * CAPTION_PHRASE_MAX_WIDTH_RATIO;
  const spaceWidthPx = estFontPx * 0.3;
  const phrases = buildCaptionPhrases(words, {
    maxRowWidthPx,
    maxRows: CAPTION_PHRASE_MAX_ROWS,
    spaceWidthPx,
    silenceHideSec: CAPTION_PHRASE_SILENCE_HIDE_SEC,
    measureWordWidth: (text) => estimateCaptionWordWidth(text, estFontPx),
    globalPhraseStyle: globalStyle,
  });

  if (inner.size > 16) inner.clear();
  inner.set(key, phrases);
  return phrases;
}
