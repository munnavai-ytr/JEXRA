import { callGeminiJsonWithRecovery } from '../../services/engine/reliableGemini';
import type { DescribeSplitResult, MusicLyricLanguage } from './types';

export const DESCRIBE_SPLIT_TIMEOUT_MS = 16_000;

export function detectLyricLanguageByUnicode(text: string): MusicLyricLanguage {
  const clean = text.trim();
  if (!clean) return 'unknown';

  let bnCount = 0;
  let hiCount = 0;
  let enCount = 0;

  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code >= 0x0980 && code <= 0x09ff) {
      bnCount++;
    } else if (code >= 0x0900 && code <= 0x097f) {
      hiCount++;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      enCount++;
    }
  }

  const total = bnCount + hiCount + enCount;
  if (total === 0) return 'unknown';

  const presentScripts = [
    bnCount >= 3 && bnCount / total >= 0.15 ? 'bn' : null,
    hiCount >= 3 && hiCount / total >= 0.15 ? 'hi' : null,
    enCount >= 3 && enCount / total >= 0.15 ? 'en' : null,
  ].filter((s): s is 'bn' | 'hi' | 'en' => s !== null);

  if (presentScripts.length >= 2) {
    return 'mixed';
  }
  if (bnCount >= hiCount && bnCount >= enCount && bnCount > 0) return 'bn';
  if (hiCount >= bnCount && hiCount >= enCount && hiCount > 0) return 'hi';
  if (enCount > 0) return 'en';
  return 'unknown';
}

function countLineSentencePunctuation(line: string): number {
  const matches = line.match(/[.!?;:।,]/g);
  return matches ? matches.length : 0;
}

/**
 * Deterministic fallback splitter:
 * `lyrics = the text` if it has 4 or more short lines (under ~80 chars, little punctuation),
 * otherwise `direction`. Detects language via Unicode ranges.
 */
export function splitDescribeTextDeterministic(rawText: string): DescribeSplitResult {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return {
      direction: '',
      lyrics: [],
      language: 'unknown',
      hasLyrics: false,
      hasDirection: false,
    };
  }

  const nonEmptyLines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const shortLines = nonEmptyLines.filter((l) => l.length <= 82);
  const totalPunct = nonEmptyLines.reduce(
    (sum, line) => sum + countLineSentencePunctuation(line),
    0
  );
  const avgPunctPerLine =
    nonEmptyLines.length > 0 ? totalPunct / nonEmptyLines.length : 0;
  const endsWithSentenceDots = nonEmptyLines.filter((l) =>
    /[.!?।]\s*$/.test(l)
  ).length;

  const looksLikeLyrics =
    nonEmptyLines.length >= 4 &&
    shortLines.length / nonEmptyLines.length >= 0.75 &&
    avgPunctPerLine <= 1.15 &&
    endsWithSentenceDots <= Math.floor(nonEmptyLines.length * 0.45);

  if (looksLikeLyrics) {
    const language = detectLyricLanguageByUnicode(nonEmptyLines.join('\n'));
    return {
      direction: '',
      lyrics: nonEmptyLines,
      language,
      hasLyrics: true,
      hasDirection: false,
    };
  }

  const language = detectLyricLanguageByUnicode(normalized);
  return {
    direction: normalized,
    lyrics: [],
    language,
    hasLyrics: false,
    hasDirection: true,
  };
}

const DESCRIBE_SPLIT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    direction: { type: 'string' },
    lyrics: {
      type: 'array',
      items: { type: 'string' },
    },
    language: {
      type: 'string',
      enum: ['bn', 'hi', 'en', 'mixed', 'unknown'],
    },
    hasLyrics: { type: 'boolean' },
    hasDirection: { type: 'boolean' },
  },
  required: ['direction', 'lyrics', 'language', 'hasLyrics', 'hasDirection'],
};

function sanitizeAiSplitResult(
  raw: unknown,
  originalText: string
): DescribeSplitResult {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid Describe split payload');
  }
  const rec = raw as Record<string, unknown>;
  const rawDirection = typeof rec.direction === 'string' ? rec.direction.trim() : '';
  const rawLyrics = Array.isArray(rec.lyrics)
    ? rec.lyrics
        .filter((item): item is string => typeof item === 'string')
        .map((line) => line.replace(/\r/g, '').trim())
        .filter(Boolean)
    : [];

  const langRaw = rec.language;
  const detectedFromLyrics =
    rawLyrics.length > 0
      ? detectLyricLanguageByUnicode(rawLyrics.join('\n'))
      : detectLyricLanguageByUnicode(originalText);

  const language: MusicLyricLanguage =
    langRaw === 'bn' ||
    langRaw === 'hi' ||
    langRaw === 'en' ||
    langRaw === 'mixed' ||
    langRaw === 'unknown'
      ? langRaw === 'unknown' && detectedFromLyrics !== 'unknown'
        ? detectedFromLyrics
        : langRaw
      : detectedFromLyrics;

  const hasLyrics = Boolean(rec.hasLyrics) && rawLyrics.length > 0;
  const lyrics = hasLyrics ? rawLyrics : [];
  const hasDirection = Boolean(rawDirection);

  if (!hasLyrics && !hasDirection && originalText.trim()) {
    return splitDescribeTextDeterministic(originalText);
  }

  return {
    direction: rawDirection,
    lyrics,
    language,
    hasLyrics,
    hasDirection,
  };
}

export interface UnderstandDescribeOptions {
  model?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface UnderstandDescribeOutcome {
  result: DescribeSplitResult;
  usedFallback: boolean;
  modelUsed?: string;
}

function createCombinedTimeoutSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Describe split timed out', 'TimeoutError'));
  }, timeoutMs);

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    },
  };
}

/**
 * Splits Describe text into `{ direction, lyrics, language, hasLyrics, hasDirection }`
 * via Gemini JSON call, with deterministic fallback if AI fails or times out.
 */
export async function understandDescribeText(
  rawText: string,
  options?: UnderstandDescribeOptions
): Promise<UnderstandDescribeOutcome> {
  const cleaned = rawText.replace(/\r\n?/g, '\n').trim();
  if (!cleaned) {
    return {
      result: {
        direction: '',
        lyrics: [],
        language: 'unknown',
        hasLyrics: false,
        hasDirection: false,
      },
      usedFallback: false,
    };
  }

  const timeoutMs = options?.timeoutMs ?? DESCRIBE_SPLIT_TIMEOUT_MS;
  const { signal, cleanup } = createCombinedTimeoutSignal(options?.signal, timeoutMs);

  try {
    const prompt = `Split the user's music-video text into visual/mood direction vs song lyrics.

USER TEXT:
"""
${cleaned.slice(0, 12000)}
"""

STRICT RULES:
1. Extract any visual idea, mood, camera, style, setting, or story instructions into "direction" (empty string "" if none).
2. Extract any song lyrics into "lyrics" as an array of strings, one line per entry, preserving original line breaks.
3. CRITICAL: NEVER rewrite, translate, transliterate, correct spelling, or edit the lyrics in any way. Copy the lyrics verbatim character-for-character in their original language/script.
4. Set "language" to "bn" (Bengali), "hi" (Hindi/Devanagari), "en" (English/Latin), "mixed", or "unknown".
5. Set "hasLyrics" true only when actual lyric lines exist; set "hasDirection" true when visual/creative direction text exists.

Return ONLY valid JSON matching the schema.`;

    const res = await callGeminiJsonWithRecovery<DescribeSplitResult>({
      label: 'music-describe-split',
      prompt,
      systemInstruction:
        'You classify music video descriptions into direction notes and verbatim lyrics. Never alter lyric text.',
      model: options?.model,
      maxOutputTokens: 2048,
      temperature: 0.05,
      responseSchema: DESCRIBE_SPLIT_SCHEMA,
      signal,
      suppressToast: true,
      validate: (parsed) => sanitizeAiSplitResult(parsed, cleaned),
    });

    return {
      result: res.data,
      usedFallback: false,
      modelUsed: res.modelUsed,
    };
  } catch (err) {
    if (options?.signal?.aborted) {
      throw err instanceof DOMException && err.name === 'AbortError'
        ? err
        : new DOMException('Aborted', 'AbortError');
    }
    return {
      result: splitDescribeTextDeterministic(cleaned),
      usedFallback: true,
    };
  } finally {
    cleanup();
  }
}
