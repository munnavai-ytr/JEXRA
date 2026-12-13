export interface ExtractedSourceFacts {
  numbers: string[];
  rawNumbers: string[];
  names: string[];
}

const COMMON_STOP_PROPER_WORDS = new Set([
  'the',
  'this',
  'that',
  'these',
  'those',
  'there',
  'here',
  'when',
  'where',
  'what',
  'which',
  'while',
  'with',
  'from',
  'into',
  'about',
  'after',
  'before',
  'during',
  'step',
  'steps',
  'part',
  'chapter',
  'scene',
  'shot',
  'video',
  'script',
  'title',
  'hook',
  'outro',
  'intro',
  'summary',
  'conclusion',
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'next',
  'then',
  'now',
  'today',
  'why',
  'how',
  'yes',
  'not',
  'but',
  'and',
  'for',
  'you',
  'your',
  'they',
  'their',
  'more',
  'most',
  'many',
  'some',
  'every',
  'each',
  'compare',
  'versus',
]);

export function normalizeDigitsToLatin(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    // Bengali ০-৯: U+09E6..U+09EF
    if (code >= 0x09e6 && code <= 0x09ef) {
      out += String(code - 0x09e6);
    } else if (code >= 0x0966 && code <= 0x096f) {
      // Devanagari/Hindi ०-९: U+0966..U+096F
      out += String(code - 0x0966);
    } else if (code >= 0x0660 && code <= 0x0669) {
      // Arabic-Indic ٠-٩: U+0660..U+0669
      out += String(code - 0x0660);
    } else {
      out += input[i];
    }
  }
  return out.replace(/(?<=\d),(?=\d{2,3}\b)/g, '').replace(/(?<=\d),(?=\d)/g, '');
}

export function extractSourceFacts(sourceText: string): ExtractedSourceFacts {
  const rawNormalized = normalizeDigitsToLatin(sourceText || '');
  const numberMatches = rawNormalized.match(/\d+(?:\.\d+)?/g) ?? [];
  const seenNum = new Set<string>();
  const numbers: string[] = [];
  const rawNumbers: string[] = [];

  for (const m of numberMatches) {
    // Strip leading zeros except "0" or "0.x"
    const canonical = m.includes('.') ? String(Number(m)) : String(parseInt(m, 10));
    if (!canonical || canonical === 'NaN') continue;
    if (!seenNum.has(canonical)) {
      seenNum.add(canonical);
      numbers.push(canonical);
      rawNumbers.push(m);
    }
  }

  // Extract capitalized Latin proper names / brands / acronyms
  const nameMatches = (sourceText || '').match(/\b[A-Z][A-Za-z0-9]{2,}\b/g) ?? [];
  const seenNames = new Set<string>();
  const names: string[] = [];
  for (const w of nameMatches) {
    const lower = w.toLowerCase();
    if (COMMON_STOP_PROPER_WORDS.has(lower)) continue;
    if (!seenNames.has(lower)) {
      seenNames.add(lower);
      names.push(w);
    }
  }

  return {
    numbers,
    rawNumbers,
    names: names.slice(0, 12),
  };
}

export function extractTimestampsFromText(sourceText: string): string[] {
  const raw = sourceText || '';
  const matches =
    raw.match(/(?:^|[\s[(])(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)(?=$|[\s\])\-–—:,.])/gm) ?? [];
  const seen = new Set<string>();
  const timestamps: string[] = [];

  for (const m of matches) {
    const clean = m.replace(/^[\s[(]+/, '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      timestamps.push(clean);
    }
  }
  return timestamps;
}

export function extractScriptEntities(sourceText: string): string[] {
  const text = sourceText || '';
  const facts = extractSourceFacts(text);
  const seen = new Set<string>();
  const entities: string[] = [];

  const pushEntity = (raw: string) => {
    const clean = raw.trim();
    if (clean.length < 2 || clean.length > 60) return;
    const key = clean.toLowerCase();
    if (COMMON_STOP_PROPER_WORDS.has(key)) return;
    if (!seen.has(key)) {
      seen.add(key);
      entities.push(clean);
    }
  };

  for (const name of facts.names) {
    pushEntity(name);
  }

  // Extract quoted phrases (Latin or Indic/Arabic quotation marks)
  const quoted = text.match(/["“‘«]([^"”’»\n]{2,50})["”’»]/g) ?? [];
  for (const q of quoted) {
    pushEntity(q.slice(1, -1));
  }

  // Extract percentage/currency/unit numeric phrases like "42%", "৪৮,০০০ টাকা", "$2.5M"
  const norm = normalizeDigitsToLatin(text);
  const unitMatches =
    norm.match(
      /(?:[$€£৳₹]\s*\d+(?:\.\d+)?(?:\s*[KMBkmb])?|\d+(?:\.\d+)?\s*(?:%|percent|MW|GW|kW|GB|MB|TB|ms|fps|km|kg|টাকা|কোটি|লাখ|হাজার|বছর|দিন|ঘণ্টা|মিনিট|করোড়|लाख|करोड़))/gi
    ) ?? [];
  for (const u of unitMatches) {
    pushEntity(u);
  }

  return entities.slice(0, 16);
}
