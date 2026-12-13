import { DurationPreset, ProjectMode } from '@/lib/types';
import {
  extractScriptEntities,
  extractSourceFacts,
  extractTimestampsFromText,
} from '@/lib/engine/scriptFacts';

export type DetectedLanguage = 'bn' | 'hi' | 'ar' | 'en';

export type VisualNeedType =
  | 'literal_subject'
  | 'chart'
  | 'comparison'
  | 'ui'
  | 'metaphor'
  | 'text_only';

export interface ScriptBeat {
  beatId: string;
  index: number;
  sourceTextSpan: string;
  cleanText: string;
  timestampLabel?: string;
  timestampSec?: number;
  estimatedSeconds: number;
  language: DetectedLanguage;
  factsAndNumbers: string[];
  entities: string[];
  timestamps: string[];
  mainMessage?: string;
  mainSubject?: string;
  action?: string;
  whatViewerMustUnderstand?: string;
  emphasisTarget?: string;
  visualNeed?: VisualNeedType;
  visualNeedReason?: string;
}

export interface ScriptSegment {
  segmentId: string;
  index: number;
  beatIds: string[];
  startSec: number;
  endSec: number;
  titleHint?: string;
}

export interface ContinuityNotes {
  recurringSubjects: string[];
  palette: string[];
  naming: Record<string, string>;
  visualStyle: string;
  tone: string;
}

export interface BeatCoverageSummary {
  totalBeats: number;
  coveredBeatIds: string[];
  uncoveredBeatIds: string[];
  beatCoveragePct: number;
  factsCoveredPct: number;
  missingNumbers: string[];
  missingEntities: string[];
  repairApplied: boolean;
}

export interface ScriptMap {
  version: 1;
  inputMode: 'describe' | 'script';
  language: DetectedLanguage;
  rawTextLength: number;
  beats: ScriptBeat[];
  segments: ScriptSegment[];
  continuityNotes?: ContinuityNotes;
  coverage?: BeatCoverageSummary;
}

export interface InputAnalysis {
  language: DetectedLanguage;
  sourceText: string;
  wordCount: number;
  isScript: boolean;
  inputMode?: 'describe' | 'script';
  narrationSeconds: number;
  targetSeconds: number;
  shotCount: number;
  wordsPerSecond: number;
  hasNumbers: boolean;
  isHowTo: boolean;
  scriptMap?: ScriptMap;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

export function detectLanguageByUnicode(text: string): DetectedLanguage {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';
  return 'en';
}

export function parseTimestampToSeconds(raw: string): number | undefined {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  if (!m) return undefined;
  const p1 = Number(m[1]);
  const p2 = Number(m[2]);
  const p3 = m[3] !== undefined ? Number(m[3]) : undefined;
  if (!Number.isFinite(p1) || !Number.isFinite(p2)) return undefined;
  if (p3 !== undefined && Number.isFinite(p3)) {
    return p1 * 3600 + p2 * 60 + p3;
  }
  return p1 * 60 + p2;
}

export function stripScriptTimestamps(raw: string): {
  text: string;
  firstTimestampSec?: number;
  firstTimestampLabel?: string;
  lastTimestampSec?: number;
  hadTimestamps: boolean;
} {
  let firstTimestampSec: number | undefined;
  let firstTimestampLabel: string | undefined;
  let lastTimestampSec: number | undefined;
  let hadTimestamps = false;

  const recordTs = (tsRaw: string) => {
    const sec = parseTimestampToSeconds(tsRaw);
    if (sec !== undefined) {
      hadTimestamps = true;
      if (firstTimestampSec === undefined) {
        firstTimestampSec = sec;
        firstTimestampLabel = tsRaw.trim();
      }
      lastTimestampSec = lastTimestampSec !== undefined ? Math.max(lastTimestampSec, sec) : sec;
    }
  };

  const lines = (raw || '').split(/\r?\n/);
  const cleanedLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line) continue;

    // Strip leading script title header lines like "Script 8..", "Script #2:", "Video 3."
    if (/^(?:script|video)\s*#?\s*\d+\s*(?:\.\.+|[:\-–—.])?\s*$/i.test(line)) {
      continue;
    }
    line = line.replace(/^(?:script|video)\s*#?\s*\d+\s*(?:\.\.+|[:\-–—]\s*)/i, '').trim();
    if (!line) continue;

    // Standalone timestamp line: e.g. "00:00:25" or "[00:25]"
    const standalone = line.match(/^[\[(]?\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s*[\])]?$/);
    if (standalone) {
      recordTs(standalone[1]);
      continue;
    }

    // Inline bracketed/parenthesized timestamps anywhere on line: "[00:25]" / "(00:01:25)"
    line = line.replace(
      /[\[(]\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s*[\])]/g,
      (_m, ts: string) => {
        recordTs(ts);
        return ' ';
      }
    );

    // Line-start timestamps: "00:25 - ...", "00:01:25: ...", "00:25 ..."
    line = line.replace(
      /^\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)(?:\s*[-–—:]\s*|\s+)/,
      (_m, ts: string) => {
        recordTs(ts);
        return '';
      }
    );

    line = line.replace(/\s{2,}/g, ' ').trim();
    if (line) {
      cleanedLines.push(line);
    }
  }

  return {
    text: cleanedLines.join('\n').trim(),
    firstTimestampSec,
    firstTimestampLabel,
    lastTimestampSec,
    hadTimestamps,
  };
}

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
  'u.s',
  'u.k',
  'no',
  'fig',
]);

function isAbbreviationBeforeDot(text: string, dotIndex: number): boolean {
  let start = dotIndex - 1;
  while (start >= 0 && /[A-Za-z.]/.test(text[start])) {
    start -= 1;
  }
  const token = text.slice(start + 1, dotIndex).toLowerCase();
  if (!token) return false;
  if (token.length === 1 && /[a-z]/.test(token)) {
    const prev = start >= 0 ? text[start] : ' ';
    if (/\s|[(\["']/.test(prev) || start < 0) return true;
  }
  return ABBREVIATIONS.has(token);
}

function findLongSentencePauseOffset(text: string, start: number, end: number): number | null {
  const segment = text.slice(start, end);
  const words = segment.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 34) return null;

  const mid = Math.floor(segment.length / 2);
  let bestOffset: number | null = null;
  let bestDist = Infinity;

  const pauseRe = /[,;—–:](?:\s+)/g;
  let m: RegExpExecArray | null;
  while ((m = pauseRe.exec(segment)) !== null) {
    const splitRel = m.index + m[0].length;
    const leftWords = segment.slice(0, splitRel).trim().split(/\s+/).filter(Boolean).length;
    const rightWords = segment.slice(splitRel).trim().split(/\s+/).filter(Boolean).length;
    if (leftWords < 8 || rightWords < 8) continue;
    const dist = Math.abs(splitRel - mid);
    if (dist < bestDist) {
      bestDist = dist;
      bestOffset = start + splitRel;
    }
  }
  return bestOffset;
}

/**
 * Losslessly splits a raw script into chronological beats.
 * Invariant: beats.map(b => b.sourceTextSpan).join('') === rawText (for non-empty trimmed inputs).
 */
export function splitScriptIntoBeats(
  rawText: string,
  defaultLanguage?: DetectedLanguage
): ScriptBeat[] {
  if (!rawText || !rawText.trim()) {
    return [];
  }

  const len = rawText.length;
  const breakOffsets = new Set<number>([0, len]);

  // 1. Identify inline/line-start timestamps to split cleanly BEFORE the timestamp token
  const tsStartRe = /(^|[ \t\r\n])([\[(]?\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?[\])]?(?=$|\s|[-–—:]))/g;
  let tsMatch: RegExpExecArray | null;
  while ((tsMatch = tsStartRe.exec(rawText)) !== null) {
    if (tsMatch.index === tsStartRe.lastIndex) {
      tsStartRe.lastIndex += 1;
    }
    const boundary = tsMatch.index + tsMatch[1].length;
    if (boundary > 0 && boundary < len) {
      breakOffsets.add(boundary);
    }
  }

  // 2. Line boundaries & paragraph breaks
  for (let i = 0; i < len; i++) {
    const ch = rawText[i];
    if (ch === '\n') {
      breakOffsets.add(i + 1);
      continue;
    }

    // Sentence-ending punctuation: . ! ? । ॥ ؟
    if (ch === '.' || ch === '!' || ch === '?' || ch === '।' || ch === '॥' || ch === '؟') {
      // Skip decimal numbers (42.5) and ellipsis middle dots
      if (ch === '.') {
        const prev = i > 0 ? rawText[i - 1] : '';
        const next = i + 1 < len ? rawText[i + 1] : '';
        if (/\d/.test(prev) && /\d/.test(next)) continue;
        if (next === '.') continue;
        // Skip URLs/domains like example.com
        if (/[A-Za-z0-9]/.test(prev) && /[A-Za-z0-9]/.test(next)) continue;
        if (isAbbreviationBeforeDot(rawText, i)) continue;
      }

      let cursor = i + 1;
      // Consume optional closing quotes/parens right after punctuation
      while (cursor < len && /["'”’)\]]/.test(rawText[cursor])) {
        cursor += 1;
      }
      // Consume horizontal spaces/tabs up to EOL (keeping newline attached to current or next line cleanly)
      if (cursor === len) {
        breakOffsets.add(cursor);
      } else if (rawText[cursor] === '\r' && rawText[cursor + 1] === '\n') {
        breakOffsets.add(cursor + 2);
      } else if (rawText[cursor] === '\n') {
        breakOffsets.add(cursor + 1);
      } else if (/[ \t]/.test(rawText[cursor])) {
        while (cursor < len && /[ \t]/.test(rawText[cursor])) {
          cursor += 1;
        }
        breakOffsets.add(cursor);
      }
    }
  }

  // Sort offsets and refine overly long sentences (> 34 words) at clause pauses
  const sortedOffsets = Array.from(breakOffsets).sort((a, b) => a - b);
  const refinedOffsets = new Set<number>(sortedOffsets);
  for (let i = 0; i < sortedOffsets.length - 1; i++) {
    const start = sortedOffsets[i];
    const end = sortedOffsets[i + 1];
    const splitAt = findLongSentencePauseOffset(rawText, start, end);
    if (splitAt !== null && splitAt > start && splitAt < end) {
      refinedOffsets.add(splitAt);
      // Recursively check right half once in case a sentence is 70+ words
      const splitAt2 = findLongSentencePauseOffset(rawText, splitAt, end);
      if (splitAt2 !== null && splitAt2 > splitAt && splitAt2 < end) {
        refinedOffsets.add(splitAt2);
      }
    }
  }

  const finalOffsets = Array.from(refinedOffsets).sort((a, b) => a - b);

  // Build raw candidate spans and coalesce whitespace/timestamp-only fragments without losing 1 character
  interface RawSpanChunk {
    start: number;
    end: number;
    hasMeaningfulText: boolean;
    hasTimestamp: boolean;
  }

  const chunks: RawSpanChunk[] = [];
  for (let i = 0; i < finalOffsets.length - 1; i++) {
    const start = finalOffsets[i];
    const end = finalOffsets[i + 1];
    if (end <= start) continue;
    const rawSlice = rawText.slice(start, end);
    const stripped = stripScriptTimestamps(rawSlice);
    chunks.push({
      start,
      end,
      hasMeaningfulText: stripped.text.trim().length > 0,
      hasTimestamp: stripped.hadTimestamps,
    });
  }

  // Coalesce empty/timestamp-only chunks:
  // - Pure whitespace/blank-line separators attach backward to the previous beat (preserving paragraph pauses).
  // - Timestamp-only chunks attach forward into the next beat they introduce.
  const mergedSpans: Array<{ start: number; end: number }> = [];
  let pendingStart: number | null = null;

  for (const ch of chunks) {
    if (!ch.hasMeaningfulText) {
      if (!ch.hasTimestamp && pendingStart === null && mergedSpans.length > 0) {
        mergedSpans[mergedSpans.length - 1].end = ch.end;
      } else if (pendingStart === null) {
        pendingStart = ch.start;
      }
      continue;
    }
    const spanStart = pendingStart !== null ? pendingStart : ch.start;
    pendingStart = null;
    mergedSpans.push({ start: spanStart, end: ch.end });
  }

  if (pendingStart !== null) {
    if (mergedSpans.length > 0) {
      mergedSpans[mergedSpans.length - 1].end = len;
    } else {
      mergedSpans.push({ start: 0, end: len });
    }
  }

  // Merge tiny non-timestamp 1-2 char punctuation-only artifacts if any exist
  const cleanSpans: Array<{ start: number; end: number }> = [];
  for (const sp of mergedSpans) {
    const slice = rawText.slice(sp.start, sp.end);
    const clean = stripScriptTimestamps(slice).text.trim();
    if (cleanSpans.length > 0 && clean.length > 0 && !/[A-Za-z0-9\u0980-\u09FF\u0900-\u097F\u0600-\u06FF]/.test(clean)) {
      cleanSpans[cleanSpans.length - 1].end = sp.end;
    } else {
      cleanSpans.push({ ...sp });
    }
  }

  // Ensure exact coverage [0 .. len]
  if (cleanSpans.length > 0) {
    cleanSpans[0].start = 0;
    cleanSpans[cleanSpans.length - 1].end = len;
  }

  const fallbackLang = defaultLanguage ?? detectLanguageByUnicode(rawText);

  // Build ScriptBeat objects
  const preliminary = cleanSpans.map((sp, index) => {
    const sourceTextSpan = rawText.slice(sp.start, sp.end);
    const stripped = stripScriptTimestamps(sourceTextSpan);
    const cleanText = stripped.text || sourceTextSpan.trim();
    const lang = cleanText ? detectLanguageByUnicode(cleanText) : fallbackLang;
    const wordsPerSecond = lang === 'bn' || lang === 'ar' ? 2.0 : lang === 'hi' ? 2.2 : 2.4;
    const wordCount = cleanText.split(/\s+/).filter(Boolean).length;
    const facts = extractSourceFacts(cleanText);
    const entities = extractScriptEntities(sourceTextSpan);
    const timestamps = extractTimestampsFromText(sourceTextSpan);

    return {
      beatId: `beat_${index + 1}`,
      index,
      sourceTextSpan,
      cleanText,
      ...(stripped.firstTimestampLabel ? { timestampLabel: stripped.firstTimestampLabel } : {}),
      ...(stripped.firstTimestampSec !== undefined ? { timestampSec: stripped.firstTimestampSec } : {}),
      wordCount,
      wordsPerSecond,
      language: lang,
      factsAndNumbers: facts.numbers,
      entities,
      timestamps,
    };
  });

  // Refine estimatedSeconds using timestamp deltas when available
  return preliminary.map((b, idx) => {
    const next = preliminary[idx + 1];
    let est = clamp(Number((b.wordCount / b.wordsPerSecond).toFixed(2)), 2.5, 16);
    if (
      b.timestampSec !== undefined &&
      next?.timestampSec !== undefined &&
      next.timestampSec > b.timestampSec
    ) {
      const delta = next.timestampSec - b.timestampSec;
      if (delta >= 1.5 && delta <= 30) {
        est = Number(delta.toFixed(2));
      }
    }

    return {
      beatId: b.beatId,
      index: b.index,
      sourceTextSpan: b.sourceTextSpan,
      cleanText: b.cleanText,
      ...(b.timestampLabel ? { timestampLabel: b.timestampLabel } : {}),
      ...(b.timestampSec !== undefined ? { timestampSec: b.timestampSec } : {}),
      estimatedSeconds: est,
      language: b.language,
      factsAndNumbers: b.factsAndNumbers,
      entities: b.entities,
      timestamps: b.timestamps,
    };
  });
}

function boundarySemanticScore(current: ScriptBeat, next: ScriptBeat | undefined): number {
  if (!next) return 100;
  let score = 0;
  if (/\n\s*\n\s*$/.test(current.sourceTextSpan)) {
    score += 10; // Paragraph pause
  } else if (/\n\s*$/.test(current.sourceTextSpan)) {
    score += 4; // Line pause
  }
  if (next.timestampSec !== undefined) {
    score += 7; // Explicit timestamp chapter/cue
  }
  return score;
}

/**
 * Splits long beat arrays into semantic segments following pauses/timestamps/meaning.
 * Never splits by fixed character count; never drops or duplicates beats at boundaries.
 */
export function segmentScriptBeats(
  beats: ScriptBeat[],
  opts?: {
    targetSegmentBeats?: number;
    minSegmentBeats?: number;
    maxSegmentBeats?: number;
  }
): ScriptSegment[] {
  if (beats.length === 0) return [];

  const totalWords = beats.reduce(
    (sum, b) => sum + b.cleanText.split(/\s+/).filter(Boolean).length,
    0
  );
  const totalEstSec = beats.reduce((sum, b) => sum + b.estimatedSeconds, 0);

  // Keep short & normal scripts in a single segment so 1 plan call handles everything cleanly.
  if (beats.length <= 10 && totalWords <= 260 && totalEstSec <= 65) {
    return [
      {
        segmentId: 'seg_1',
        index: 0,
        beatIds: beats.map((b) => b.beatId),
        startSec: 0,
        endSec: Number(totalEstSec.toFixed(2)),
        titleHint: beats[0]?.cleanText.slice(0, 60),
      },
    ];
  }

  const targetBeats = opts?.targetSegmentBeats ?? 7;
  const minBeats = opts?.minSegmentBeats ?? 4;
  const maxBeats = opts?.maxSegmentBeats ?? 10;

  const segments: ScriptSegment[] = [];
  let cursorIdx = 0;
  let timeCursor = 0;

  while (cursorIdx < beats.length) {
    const remaining = beats.length - cursorIdx;
    if (remaining <= maxBeats) {
      const slice = beats.slice(cursorIdx);
      const segDur = slice.reduce((s, b) => s + b.estimatedSeconds, 0);
      segments.push({
        segmentId: `seg_${segments.length + 1}`,
        index: segments.length,
        beatIds: slice.map((b) => b.beatId),
        startSec: Number(timeCursor.toFixed(2)),
        endSec: Number((timeCursor + segDur).toFixed(2)),
        titleHint: slice[0]?.cleanText.slice(0, 60),
      });
      break;
    }

    // Search window around targetBeats, ensuring trailing remainder isn't a < minBeats orphan if avoidable
    const idealEnd = Math.min(beats.length - 1, cursorIdx + targetBeats - 1);
    const minEnd = Math.min(beats.length - 1, cursorIdx + minBeats - 1);
    const maxEnd = Math.min(beats.length - 1, cursorIdx + maxBeats - 1);

    let chosenEnd = idealEnd;
    let bestScore = -Infinity;

    for (let candEnd = minEnd; candEnd <= maxEnd; candEnd++) {
      const remainderAfter = beats.length - 1 - candEnd;
      if (remainderAfter > 0 && remainderAfter < minBeats) continue;

      const semantic = boundarySemanticScore(beats[candEnd], beats[candEnd + 1]);
      const distPenalty = Math.abs(candEnd - idealEnd) * 1.4;
      const totalScore = semantic - distPenalty;
      if (totalScore > bestScore) {
        bestScore = totalScore;
        chosenEnd = candEnd;
      }
    }

    const slice = beats.slice(cursorIdx, chosenEnd + 1);
    const segDur = slice.reduce((s, b) => s + b.estimatedSeconds, 0);
    segments.push({
      segmentId: `seg_${segments.length + 1}`,
      index: segments.length,
      beatIds: slice.map((b) => b.beatId),
      startSec: Number(timeCursor.toFixed(2)),
      endSec: Number((timeCursor + segDur).toFixed(2)),
      titleHint: slice[0]?.cleanText.slice(0, 60),
    });

    timeCursor += segDur;
    cursorIdx = chosenEnd + 1;
  }

  return segments;
}

export function buildScriptMap(params: {
  rawText: string;
  inputMode: 'describe' | 'script';
  language?: DetectedLanguage;
}): ScriptMap {
  const lang = params.language ?? detectLanguageByUnicode(params.rawText || '');
  const beats = splitScriptIntoBeats(params.rawText, lang);
  const segments = segmentScriptBeats(beats);
  return {
    version: 1,
    inputMode: params.inputMode,
    language: lang,
    rawTextLength: (params.rawText || '').length,
    beats,
    segments,
  };
}

export function buildScriptMapFromNarrationBeats(params: {
  language: DetectedLanguage;
  scenes: Array<{
    id: string;
    narration?: string;
    primaryText?: string;
    secondaryText?: string;
    start: number;
    end: number;
    mainMessage?: string;
    mainSubject?: string;
    action?: string;
    whatViewerMustUnderstand?: string;
    emphasisTarget?: string;
    visualNeed?: VisualNeedType;
    visualNeedReason?: string;
  }>;
  continuityNotes?: ContinuityNotes;
}): ScriptMap {
  const beats: ScriptBeat[] = params.scenes.map((sc, idx) => {
    const text = (sc.narration && sc.narration.trim()) ||
      [sc.primaryText, sc.secondaryText].filter(Boolean).join('. ');
    const facts = extractSourceFacts(text);
    const entities = extractScriptEntities(text);
    const dur = Math.max(1.5, Number((sc.end - sc.start).toFixed(2)));
    return {
      beatId: `beat_${idx + 1}`,
      index: idx,
      sourceTextSpan: text,
      cleanText: text,
      estimatedSeconds: dur,
      language: params.language,
      factsAndNumbers: facts.numbers,
      entities,
      timestamps: [],
      ...(sc.mainMessage ? { mainMessage: sc.mainMessage } : {}),
      ...(sc.mainSubject ? { mainSubject: sc.mainSubject } : {}),
      ...(sc.action ? { action: sc.action } : {}),
      ...(sc.whatViewerMustUnderstand ? { whatViewerMustUnderstand: sc.whatViewerMustUnderstand } : {}),
      ...(sc.emphasisTarget ? { emphasisTarget: sc.emphasisTarget } : {}),
      ...(sc.visualNeed ? { visualNeed: sc.visualNeed } : {}),
      ...(sc.visualNeedReason ? { visualNeedReason: sc.visualNeedReason } : {}),
    };
  });

  const segments = segmentScriptBeats(beats);
  return {
    version: 1,
    inputMode: 'describe',
    language: params.language,
    rawTextLength: beats.reduce((s, b) => s + b.sourceTextSpan.length, 0),
    beats,
    segments,
    ...(params.continuityNotes ? { continuityNotes: params.continuityNotes } : {}),
  };
}

export function analyzeEngineInput(params: {
  title?: string;
  mode: ProjectMode;
  inputMode?: 'describe' | 'script';
  promptText?: string;
  scriptText?: string;
  uploadedFileType?: 'text' | 'image' | null;
  uploadedTextContent?: string;
  duration: DurationPreset;
  customDurationSeconds?: number;
}): InputAnalysis {
  const explicitMode: ProjectMode =
    params.inputMode === 'script'
      ? 'script'
      : params.inputMode === 'describe' && params.mode !== 'upload'
        ? 'idea'
        : params.mode;

  // Strict active-mode isolation: never pull inactive scriptText into Describe mode
  // or inactive promptText/uploadedTextContent into Script/Describe mode.
  const mainBody =
    explicitMode === 'script'
      ? params.scriptText || ''
      : explicitMode === 'upload'
        ? params.uploadedTextContent || params.scriptText || params.promptText || ''
        : params.promptText || '';

  const legacyUploadText =
    explicitMode === 'upload' ? params.uploadedTextContent?.trim() : '';

  const rawJoined = [params.title?.trim(), mainBody.trim(), legacyUploadText]
    .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
    .join('\n')
    .trim();

  const stripped = stripScriptTimestamps(rawJoined);
  const sourceText = stripped.text || 'JEXRA Studio Video';

  const language = detectLanguageByUnicode(sourceText);
  const wordsPerSecond = language === 'bn' || language === 'ar' ? 2.0 : language === 'hi' ? 2.2 : 2.4;
  const wordCount = sourceText.split(/\s+/).filter(Boolean).length;
  const sentenceCount = (sourceText.match(/[.!?।؟\n]+/g) ?? []).length;

  const isScript =
    explicitMode === 'script' ||
    (explicitMode === 'upload' &&
      (params.uploadedFileType === 'text' ||
        stripped.hadTimestamps ||
        (sourceText.length >= 180 && sentenceCount >= 3)));

  const inputMode: 'describe' | 'script' = isScript ? 'script' : 'describe';

  const narrationSeconds =
    stripped.lastTimestampSec !== undefined && stripped.lastTimestampSec > 0
      ? Number(stripped.lastTimestampSec.toFixed(1))
      : Number((wordCount / 3.6).toFixed(1));

  let targetSeconds = 45;
  if (params.duration === '15s') targetSeconds = 15;
  else if (params.duration === '30s') targetSeconds = 30;
  else if (params.duration === '60s') targetSeconds = 60;
  else if (params.duration === 'custom') {
    targetSeconds = clamp(Math.round(params.customDurationSeconds || 45), 10, 180);
  } else if (isScript) {
    targetSeconds = clamp(Math.round(narrationSeconds), 20, 180);
  } else {
    targetSeconds = wordCount < 12 ? 30 : 45;
  }

  const shotCount = clamp(Math.round(targetSeconds / 4.2), 3, 45);
  const hasNumbers = /(?:\d|[\u09E6-\u09EF]|[\u0966-\u096F])+%?|\b(?:percent|hours?|minutes?|days?|million|billion|stats?|data|increase|decrease|growth)\b/i.test(
    sourceText
  );
  const isHowTo = /\b(?:how to|tutorial|guide|step|steps|create|build|setup|make|learn|কিভাবে|কীভাবে|ধাপ)\b/i.test(
    sourceText
  );

  // Build deterministic lossless ScriptMap for Script mode from exact mainBody (or rawJoined fallback)
  const rawScriptInput = mainBody || rawJoined;
  const scriptMap = isScript && rawScriptInput.trim()
    ? buildScriptMap({
        rawText: rawScriptInput,
        inputMode: 'script',
        language,
      })
    : undefined;

  return {
    language,
    sourceText,
    wordCount,
    isScript,
    inputMode,
    narrationSeconds,
    targetSeconds,
    shotCount,
    wordsPerSecond,
    hasNumbers,
    isHowTo,
    ...(scriptMap ? { scriptMap } : {}),
  };
}
