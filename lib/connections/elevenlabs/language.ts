export interface DetectedLanguage {
  code: string;
  label: string;
  detectedFromScript: boolean;
}

const LANGUAGE_LABELS: Record<string, string> = {
  bn: 'Bengali',
  en: 'English',
  hi: 'Hindi',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  it: 'Italian',
  ar: 'Arabic',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
  ru: 'Russian',
  uk: 'Ukrainian',
  tr: 'Turkish',
  id: 'Indonesian',
  vi: 'Vietnamese',
  pl: 'Polish',
  nl: 'Dutch',
  sv: 'Swedish',
  ta: 'Tamil',
  te: 'Telugu',
  th: 'Thai',
};

const SCRIPT_RULES: ReadonlyArray<{ code: string; re: RegExp }> = [
  { code: 'bn', re: /[\u0980-\u09FF]/g },
  { code: 'hi', re: /[\u0900-\u097F]/g },
  { code: 'ar', re: /[\u0600-\u06FF]/g },
  { code: 'ja', re: /[\u3040-\u30FF]/g },
  { code: 'ko', re: /[\uAC00-\uD7AF]/g },
  { code: 'zh', re: /[\u4E00-\u9FFF]/g },
  { code: 'ta', re: /[\u0B80-\u0BFF]/g },
  { code: 'te', re: /[\u0C00-\u0C7F]/g },
  { code: 'th', re: /[\u0E00-\u0E7F]/g },
];

const CYRILLIC_RE = /[\u0400-\u04FF]/g;

export function normalizeLangCode(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return '';
  return cleaned.split(/[-_]/)[0] || '';
}

export function getLanguageLabel(code: string): string {
  const norm = normalizeLangCode(code);
  return LANGUAGE_LABELS[norm] || (norm ? norm.toUpperCase() : 'English');
}

/**
 * Detects narration language from Unicode script ranges first, falling back to
 * `planHint` (for Latin scripts such as en, es, fr, de, pt) or `'en'`.
 */
export function detectLanguage(
  text: string,
  planHint?: string | null
): DetectedLanguage {
  const cleaned = (text || '').trim();
  const normalizedHint = normalizeLangCode(planHint);

  if (cleaned) {
    let bestCode = '';
    let bestCount = 0;

    for (const rule of SCRIPT_RULES) {
      const matches = cleaned.match(rule.re);
      const count = matches ? matches.length : 0;
      if (count > bestCount) {
        bestCount = count;
        bestCode = rule.code;
      }
    }

    if (bestCount >= 2) {
      return {
        code: bestCode,
        label: getLanguageLabel(bestCode),
        detectedFromScript: true,
      };
    }

    const cyrillicMatches = cleaned.match(CYRILLIC_RE);
    if (cyrillicMatches && cyrillicMatches.length >= 2) {
      const cyrCode =
        normalizedHint === 'uk' || normalizedHint === 'bg' || normalizedHint === 'ru'
          ? normalizedHint
          : 'ru';
      return {
        code: cyrCode,
        label: getLanguageLabel(cyrCode),
        detectedFromScript: true,
      };
    }

    if (bestCount === 1 && cleaned.replace(/\s+/g, '').length <= 3) {
      return {
        code: bestCode,
        label: getLanguageLabel(bestCode),
        detectedFromScript: true,
      };
    }
  }

  const code = normalizedHint || 'en';
  return {
    code,
    label: getLanguageLabel(code),
    detectedFromScript: false,
  };
}
