import { DurationPreset, ProjectMode } from '@/lib/types';

export type DetectedLanguage = 'bn' | 'hi' | 'ar' | 'en';

export interface InputAnalysis {
  language: DetectedLanguage;
  sourceText: string;
  wordCount: number;
  isScript: boolean;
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

export function analyzeEngineInput(params: {
  title?: string;
  mode: ProjectMode;
  promptText?: string;
  scriptText?: string;
  uploadedFileType?: 'text' | 'image' | null;
  uploadedTextContent?: string;
  duration: DurationPreset;
  customDurationSeconds?: number;
}): InputAnalysis {
  const mainBody =
    params.mode === 'script'
      ? params.scriptText || ''
      : params.mode === 'upload'
        ? params.uploadedTextContent || params.promptText || ''
        : params.promptText || '';

  const sourceText = [params.title?.trim(), mainBody.trim(), params.uploadedTextContent?.trim()]
    .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
    .join('\n')
    .trim() || 'JEXRA Studio Video';

  const language = detectLanguageByUnicode(sourceText);
  const wordsPerSecond = language === 'bn' || language === 'ar' ? 2.0 : language === 'hi' ? 2.2 : 2.4;
  const wordCount = sourceText.split(/\s+/).filter(Boolean).length;
  const sentenceCount = (sourceText.match(/[.!?।؟\n]+/g) ?? []).length;

  const isScript =
    params.mode === 'script' ||
    params.uploadedFileType === 'text' ||
    (sourceText.length >= 180 && sentenceCount >= 3);

  let targetSeconds = 45;
  if (params.duration === '15s') targetSeconds = 15;
  else if (params.duration === '30s') targetSeconds = 30;
  else if (params.duration === '60s') targetSeconds = 60;
  else if (params.duration === 'custom') {
    targetSeconds = clamp(Math.round(params.customDurationSeconds || 45), 10, 180);
  } else if (isScript) {
    targetSeconds = clamp(Math.round(wordCount / wordsPerSecond), 15, 180);
  } else {
    targetSeconds = wordCount < 12 ? 30 : 45;
  }

  const shotCount = clamp(Math.round(targetSeconds / 4.2), 3, 45);
  const hasNumbers = /\d+%?|\b(?:percent|hours?|minutes?|days?|million|billion|stats?|data|increase|decrease|growth)\b/i.test(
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
    targetSeconds,
    shotCount,
    wordsPerSecond,
    hasNumbers,
    isHowTo,
  };
}
