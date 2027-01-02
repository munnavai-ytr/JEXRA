import {
  SCRIPT_LABELS,
  type CatalogFontEntry,
  type ScriptId,
} from './catalog';

export type UnicodeRangeTuple = readonly [start: number, end: number];

function isIn(cp: number, start: number, end: number): boolean {
  return cp >= start && cp <= end;
}

function isHanCodePoint(cp: number): boolean {
  return (
    isIn(cp, 0x3400, 0x4dbf) ||
    isIn(cp, 0x4e00, 0x9fff) ||
    isIn(cp, 0xf900, 0xfaff) ||
    isIn(cp, 0x20000, 0x2a6df) ||
    isIn(cp, 0x2a700, 0x2ceaf) ||
    isIn(cp, 0x2ceb0, 0x2ebef) ||
    isIn(cp, 0x30000, 0x3134f)
  );
}

function isJapaneseKana(cp: number): boolean {
  return (
    isIn(cp, 0x3040, 0x309f) || // Hiragana
    isIn(cp, 0x30a0, 0x30ff) || // Katakana
    isIn(cp, 0x31f0, 0x31ff) || // Katakana Phonetic Extensions
    isIn(cp, 0xff65, 0xff9f) // Halfwidth Katakana
  );
}

function isKoreanHangul(cp: number): boolean {
  return (
    isIn(cp, 0x1100, 0x11ff) || // Hangul Jamo
    isIn(cp, 0x3130, 0x318f) || // Hangul Compatibility Jamo
    isIn(cp, 0xa960, 0xa97f) || // Hangul Jamo Extended-A
    isIn(cp, 0xac00, 0xd7af) || // Hangul Syllables
    isIn(cp, 0xd7b0, 0xd7ff) // Hangul Jamo Extended-B
  );
}

function isLatinLetter(cp: number): boolean {
  return (
    isIn(cp, 0x0041, 0x005a) || // A-Z
    isIn(cp, 0x0061, 0x007a) || // a-z
    isIn(cp, 0x00c0, 0x00d6) ||
    isIn(cp, 0x00d8, 0x00f6) ||
    isIn(cp, 0x00f8, 0x024f) || // Latin-1 Supp + Ext-A/B
    isIn(cp, 0x1e00, 0x1eff) || // Latin Extended Additional (Vietnamese etc.)
    isIn(cp, 0x2c60, 0x2c7f) ||
    isIn(cp, 0xa720, 0xa7ff)
  );
}

function classifyHanScript(projectLanguage: string | undefined, hasKana: boolean): ScriptId {
  const tag = (projectLanguage ?? '').trim().toLowerCase().replace(/_/g, '-');
  if (hasKana || tag === 'ja' || tag.startsWith('ja-')) {
    return 'japanese';
  }
  if (
    tag.includes('hant') ||
    tag === 'zh-tw' ||
    tag === 'zh-hk' ||
    tag === 'zh-mo' ||
    tag.startsWith('zh-tw-') ||
    tag.startsWith('zh-hk-') ||
    tag.startsWith('zh-mo-')
  ) {
    return 'hant';
  }
  return 'hans';
}

function classifyNonHanCodePoint(cp: number): ScriptId | null {
  if (isLatinLetter(cp)) return 'latin';
  if (isIn(cp, 0x0370, 0x03ff) || isIn(cp, 0x1f00, 0x1fff)) return 'greek';
  if (isIn(cp, 0x0400, 0x052f) || isIn(cp, 0x2de0, 0x2dff) || isIn(cp, 0xa640, 0xa69f)) {
    return 'cyrillic';
  }
  if (isIn(cp, 0x0530, 0x058f) || isIn(cp, 0xfb13, 0xfb17)) return 'armenian';
  if (isIn(cp, 0x0590, 0x05ff) || isIn(cp, 0xfb1d, 0xfb4f)) return 'hebrew';
  if (
    isIn(cp, 0x0600, 0x06ff) ||
    isIn(cp, 0x0750, 0x077f) ||
    isIn(cp, 0x08a0, 0x08ff) ||
    isIn(cp, 0xfb50, 0xfdff) ||
    isIn(cp, 0xfe70, 0xfeff)
  ) {
    return 'arabic';
  }
  if (cp === 0x0964 || cp === 0x0965) return null; // Shared danda / double danda punctuation
  if (isIn(cp, 0x0900, 0x097f) || isIn(cp, 0xa8e0, 0xa8ff)) return 'devanagari';
  if (isIn(cp, 0x0980, 0x09ff)) return 'bengali';
  if (isIn(cp, 0x0a00, 0x0a7f)) return 'gurmukhi';
  if (isIn(cp, 0x0a80, 0x0aff)) return 'gujarati';
  if (isIn(cp, 0x0b00, 0x0b7f)) return 'oriya';
  if (isIn(cp, 0x0b80, 0x0bff)) return 'tamil';
  if (isIn(cp, 0x0c00, 0x0c7f)) return 'telugu';
  if (isIn(cp, 0x0c80, 0x0cff)) return 'kannada';
  if (isIn(cp, 0x0d00, 0x0d7f)) return 'malayalam';
  if (isIn(cp, 0x0d80, 0x0dff)) return 'sinhala';
  if (isIn(cp, 0x0e00, 0x0e7f)) return 'thai';
  if (isIn(cp, 0x0e80, 0x0eff)) return 'lao';
  if (isIn(cp, 0x1000, 0x109f) || isIn(cp, 0xa9e0, 0xa9ff) || isIn(cp, 0xaa60, 0xaa7f)) {
    return 'myanmar';
  }
  if (isIn(cp, 0x10a0, 0x10ff) || isIn(cp, 0x1c90, 0x1cbf) || isIn(cp, 0x2d00, 0x2d2f)) {
    return 'georgian';
  }
  if (isIn(cp, 0x1200, 0x137f) || isIn(cp, 0x1380, 0x139f) || isIn(cp, 0x2d80, 0x2ddf)) {
    return 'ethiopic';
  }
  if (isIn(cp, 0x1780, 0x17ff) || isIn(cp, 0x19e0, 0x19ff)) return 'khmer';
  if (isKoreanHangul(cp)) return 'korean';
  if (isJapaneseKana(cp)) return 'japanese';
  return null;
}

/**
 * Detects writing scripts present in the given text.
 * Uses `projectLanguage` (BCP-47 tag) to disambiguate Han characters into
 * Japanese, Traditional Chinese, or Simplified Chinese.
 */
export function detectScriptsInText(
  text: string,
  projectLanguage?: string
): ScriptId[] {
  if (!text) return [];
  const found = new Set<ScriptId>();
  let hasKana = false;
  let hasHan = false;

  for (let i = 0; i < text.length; i += 1) {
    const cp = text.codePointAt(i);
    if (cp === undefined) continue;
    if (cp > 0xffff) i += 1;

    if (isJapaneseKana(cp)) {
      hasKana = true;
      found.add('japanese');
      continue;
    }
    if (isHanCodePoint(cp)) {
      hasHan = true;
      continue;
    }
    const script = classifyNonHanCodePoint(cp);
    if (script) {
      found.add(script);
    }
  }

  if (hasHan) {
    found.add(classifyHanScript(projectLanguage, hasKana));
  }

  return Array.from(found);
}

export function detectScriptsInCaptionWords(
  words: readonly { text: string }[] | undefined,
  projectLanguage?: string
): ScriptId[] {
  if (!words || words.length === 0) return [];
  const combined = words.map((w) => w.text).join(' ');
  return detectScriptsInText(combined, projectLanguage);
}

export function collectCaptionText(
  words: readonly { text: string }[] | undefined
): string {
  if (!words || words.length === 0) return '';
  return words.map((w) => w.text).join(' ');
}

export function collectUniqueCodePoints(text: string): number[] {
  if (!text) return [];
  const set = new Set<number>();
  for (let i = 0; i < text.length; i += 1) {
    const cp = text.codePointAt(i);
    if (cp === undefined) continue;
    if (cp > 0xffff) i += 1;
    set.add(cp);
  }
  return Array.from(set);
}

function isRtlCodePoint(cp: number): boolean {
  return (
    isIn(cp, 0x0590, 0x05ff) || // Hebrew
    isIn(cp, 0x0600, 0x06ff) || // Arabic (incl. Urdu, Persian)
    isIn(cp, 0x0700, 0x074f) || // Syriac
    isIn(cp, 0x0750, 0x077f) || // Arabic Supplement
    isIn(cp, 0x0780, 0x07bf) || // Thaana
    isIn(cp, 0x08a0, 0x08ff) || // Arabic Extended-A
    isIn(cp, 0xfb1d, 0xfb4f) || // Hebrew Presentation Forms
    isIn(cp, 0xfb50, 0xfdff) || // Arabic Presentation Forms-A
    isIn(cp, 0xfe70, 0xfeff) // Arabic Presentation Forms-B
  );
}

function isStrongLtrCodePoint(cp: number): boolean {
  return classifyNonHanCodePoint(cp) !== null && !isRtlCodePoint(cp) || isHanCodePoint(cp);
}

/**
 * Determines canvas text direction for a caption string.
 * Returns `'rtl'` for Arabic, Urdu, Persian, and Hebrew text; `'ltr'` otherwise.
 */
export function detectTextDirection(text: string): 'rtl' | 'ltr' {
  if (!text) return 'ltr';
  for (let i = 0; i < text.length; i += 1) {
    const cp = text.codePointAt(i);
    if (cp === undefined) continue;
    if (cp > 0xffff) i += 1;

    if (isRtlCodePoint(cp)) return 'rtl';
    if (isStrongLtrCodePoint(cp)) return 'ltr';
  }
  return 'ltr';
}

export function fontSupportsAllScripts(
  font: CatalogFontEntry,
  usedScripts: readonly ScriptId[]
): boolean {
  if (usedScripts.length === 0) return true;
  return usedScripts.every((s) => font.scripts.includes(s));
}

export function getFallbackScriptsForFont(
  font: CatalogFontEntry,
  usedScripts: readonly ScriptId[]
): ScriptId[] {
  const missing: ScriptId[] = [];
  for (const script of usedScripts) {
    if (!font.scripts.includes(script)) {
      missing.push(script);
    }
  }
  return missing;
}

export function formatScriptSupportLabel(font: CatalogFontEntry): string {
  const labels = font.scripts.map((s) => SCRIPT_LABELS[s]);
  if (labels.length === 0) return '';
  if (labels.length === 1) return `${labels[0]} only`;
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/**
 * Parses a CSS `unicode-range` descriptor string (e.g. `"U+0000-00FF, U+0980-09FF, U+4E??"`)
 * into numeric `[start, end]` tuples.
 */
export function parseUnicodeRange(rangeStr: string | undefined): UnicodeRangeTuple[] {
  if (!rangeStr || !rangeStr.trim()) return [];
  const out: UnicodeRangeTuple[] = [];
  const parts = rangeStr.split(',');

  for (const rawPart of parts) {
    const token = rawPart.trim();
    if (!token || !/^U\+/i.test(token)) continue;
    const body = token.slice(2).trim();

    if (body.includes('-')) {
      const [startHex, endHex] = body.split('-');
      const start = Number.parseInt(startHex, 16);
      const end = Number.parseInt(endHex, 16);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        out.push([start, end]);
      }
      continue;
    }

    if (body.includes('?')) {
      const start = Number.parseInt(body.replace(/\?/g, '0'), 16);
      const end = Number.parseInt(body.replace(/\?/g, 'f'), 16);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        out.push([start, end]);
      }
      continue;
    }

    const single = Number.parseInt(body, 16);
    if (Number.isFinite(single)) {
      out.push([single, single]);
    }
  }

  return out;
}

/**
 * Returns true if at least one code point in `codePoints` falls within any
 * of the provided `unicode-range` tuples. When `ranges` is empty, matches all.
 */
export function matchesUnicodeRange(
  ranges: readonly UnicodeRangeTuple[],
  codePoints: readonly number[]
): boolean {
  if (ranges.length === 0) return true;
  if (codePoints.length === 0) return false;
  for (let i = 0; i < codePoints.length; i += 1) {
    const cp = codePoints[i];
    for (let j = 0; j < ranges.length; j += 1) {
      const [start, end] = ranges[j];
      if (cp >= start && cp <= end) return true;
    }
  }
  return false;
}
