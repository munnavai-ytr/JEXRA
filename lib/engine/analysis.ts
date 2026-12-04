import { DurationPreset, ProjectMode } from '@/lib/types';

export type DetectedLanguage = 'bn' | 'hi' | 'ar' | 'en';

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

function parseTimestampToSeconds(raw: string): number | undefined {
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
  lastTimestampSec?: number;
  hadTimestamps: boolean;
} {
  let lastTimestampSec: number | undefined;
  let hadTimestamps = false;

  const recordTs = (tsRaw: string) => {
    const sec = parseTimestampToSeconds(tsRaw);
    if (sec !== undefined) {
      hadTimestamps = true;
      lastTimestampSec = lastTimestampSec !== undefined ? Math.max(lastTimestampSec, sec) : sec;
    }
  };

  const lines = (raw || '').split(/\r?\n/);
  const cleanedLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line) continue;

    // Strip leading script title header lines like "Script 8..", "Script #2:", "Video 3."
    if (
      /^(?:script|video)\s*#?\s*\d+\s*(?:\.\.+|[:\-–—.])?\s*$/i.test(line)
    ) {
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
    lastTimestampSec,
    hadTimestamps,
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
  };
}
