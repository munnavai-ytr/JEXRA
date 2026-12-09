export const STYLE_CARD_SCHEMA_VERSION = 1 as const;
export const STYLE_CARD_MAX_TOTAL_CHARS = 2800;
export const STYLE_CARD_MAX_FILE_BYTES = 64 * 1024;
export const STYLE_CARD_MAX_ID_LENGTH = 64;

export const STYLE_CARD_REQUIRED_STRING_FIELDS = [
  'id',
  'name',
  'description',
  'look',
] as const;

export const STYLE_CARD_OPTIONAL_STRING_FIELDS = [
  'structure',
  'camera',
  'variety',
  'captions',
  'audio',
  'avoid',
] as const;

export const STYLE_CARD_ALL_STRING_FIELDS = [
  ...STYLE_CARD_REQUIRED_STRING_FIELDS,
  ...STYLE_CARD_OPTIONAL_STRING_FIELDS,
] as const;

export type StyleCardStringField = (typeof STYLE_CARD_ALL_STRING_FIELDS)[number];

export interface StyleCard {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  look: string;
  structure?: string;
  camera?: string;
  variety?: string;
  captions?: string;
  audio?: string;
  avoid?: string;
  importedAt?: string;
  updatedAt?: string;
}

export type StyleValidationResult =
  | { ok: true; style: StyleCard; totalChars: number }
  | { ok: false; errors: string[] };

const KEBAB_CASE_ID_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HTML_MARKUP_REGEX =
  /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?>|<!--[\s\S]*?-->|<script\b|<iframe\b|<object\b|<embed\b|<style\b|<svg\b|<img\b/i;

const FIELD_LABELS_BN: Record<StyleCardStringField | 'schemaVersion', string> = {
  schemaVersion: 'schemaVersion',
  id: 'id',
  name: 'name',
  description: 'description',
  look: 'look',
  structure: 'structure',
  camera: 'camera',
  variety: 'variety',
  captions: 'captions',
  audio: 'audio',
  avoid: 'avoid',
};

export function containsHtmlMarkup(value: string): boolean {
  return HTML_MARKUP_REGEX.test(value);
}

export function isValidStyleCardId(id: string): boolean {
  if (!id || id.length > STYLE_CARD_MAX_ID_LENGTH) return false;
  if (id === 'auto') return false;
  return KEBAB_CASE_ID_REGEX.test(id);
}

export function parseAndValidateStyleCardJson(
  rawInput: string | unknown
): StyleValidationResult {
  let parsed: unknown = rawInput;

  if (typeof rawInput === 'string') {
    const trimmed = rawInput.replace(/^\uFEFF/, '').trim();
    if (!trimmed) {
      return {
        ok: false,
        errors: ['JSON ফাইলটি খালি। একটি বৈধ স্টাইল কার্ড JSON নির্বাচন করুন।'],
      };
    }
    if (trimmed.length > STYLE_CARD_MAX_FILE_BYTES) {
      return {
        ok: false,
        errors: [
          'ফাইলের আকার খুব বড়। স্টাইল কার্ড JSON ফাইল ৬৪ কিলোবাইটের মধ্যে হতে হবে।',
        ],
      };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        errors: ['ফাইলটি বৈধ JSON নয়। অনুগ্রহ করে সঠিক JSON সিনট্যাক্স যাচাই করুন।'],
      };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errors: ['স্টাইল কার্ড JSON অবশ্যই একটি object ({ ... }) হতে হবে।'],
    };
  }

  const obj = parsed as Record<string, unknown>;
  const errors: string[] = [];

  if (obj.schemaVersion === undefined) {
    errors.push("'schemaVersion' ফিল্ডটি আবশ্যক (মান অবশ্যই 1 হতে হবে)।");
  } else if (typeof obj.schemaVersion !== 'number' || obj.schemaVersion !== 1) {
    errors.push("'schemaVersion' অবশ্যই সংখ্যা 1 হতে হবে।");
  }

  const normalizedStrings: Partial<Record<StyleCardStringField, string>> = {};
  let totalChars = 0;

  for (const field of STYLE_CARD_REQUIRED_STRING_FIELDS) {
    const val = obj[field];
    if (val === undefined) {
      errors.push(`'${FIELD_LABELS_BN[field]}' ফিল্ডটি আবশ্যক।`);
      continue;
    }
    if (typeof val !== 'string') {
      errors.push(`'${FIELD_LABELS_BN[field]}' ফিল্ডটি অবশ্যই টেক্সট (string) হতে হবে।`);
      continue;
    }
    const clean = val.replace(/\u0000/g, '').trim();
    if (!clean) {
      errors.push(`'${FIELD_LABELS_BN[field]}' ফিল্ডটি খালি রাখা যাবে না।`);
      continue;
    }
    if (containsHtmlMarkup(clean)) {
      errors.push(`'${FIELD_LABELS_BN[field]}' ফিল্ডে HTML ট্যাগ ব্যবহার করা যাবে না।`);
    }
    if (field === 'id') {
      if (clean === 'auto') {
        errors.push("'id' হিসেবে 'auto' ব্যবহার করা যাবে না — এটি ডিফল্ট Auto মোডের জন্য সংরক্ষিত।");
      } else if (!isValidStyleCardId(clean)) {
        errors.push(
          `'id' অবশ্যই kebab-case ফরম্যাটে হতে হবে (যেমন "editorial-ink-v1", সর্বোচ্চ ${STYLE_CARD_MAX_ID_LENGTH} অক্ষর)।`
        );
      }
    }
    normalizedStrings[field] = clean;
    totalChars += clean.length;
  }

  for (const field of STYLE_CARD_OPTIONAL_STRING_FIELDS) {
    const val = obj[field];
    if (val === undefined) continue;
    if (typeof val !== 'string') {
      errors.push(`'${FIELD_LABELS_BN[field]}' ফিল্ডটি অবশ্যই টেক্সট (string) হতে হবে।`);
      continue;
    }
    const clean = val.replace(/\u0000/g, '').trim();
    if (!clean) continue;
    if (containsHtmlMarkup(clean)) {
      errors.push(`'${FIELD_LABELS_BN[field]}' ফিল্ডে HTML ট্যাগ ব্যবহার করা যাবে না।`);
    }
    normalizedStrings[field] = clean;
    totalChars += clean.length;
  }

  if (totalChars > STYLE_CARD_MAX_TOTAL_CHARS) {
    errors.push(
      `সব ফিল্ড মিলিয়ে মোট অক্ষর ${totalChars}টি হয়েছে, যা সর্বোচ্চ সীমা ${STYLE_CARD_MAX_TOTAL_CHARS} অক্ষরের বেশি। লেখা কিছুটা ছোট করুন।`
    );
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const style: StyleCard = {
    schemaVersion: 1,
    id: normalizedStrings.id!,
    name: normalizedStrings.name!,
    description: normalizedStrings.description!,
    look: normalizedStrings.look!,
    ...(normalizedStrings.structure ? { structure: normalizedStrings.structure } : {}),
    ...(normalizedStrings.camera ? { camera: normalizedStrings.camera } : {}),
    ...(normalizedStrings.variety ? { variety: normalizedStrings.variety } : {}),
    ...(normalizedStrings.captions ? { captions: normalizedStrings.captions } : {}),
    ...(normalizedStrings.audio ? { audio: normalizedStrings.audio } : {}),
    ...(normalizedStrings.avoid ? { avoid: normalizedStrings.avoid } : {}),
  };

  return { ok: true, style, totalChars };
}

export function formatStyleCardDirectionBlock(style: StyleCard): string {
  const safeName = style.name.replace(/[\r\n\u0000]+/g, ' ').trim();
  const lines: string[] = [`Style Card (${safeName})`];
  const entries: Array<[string, string | undefined]> = [
    ['Description', style.description],
    ['Look', style.look],
    ['Structure', style.structure],
    ['Camera', style.camera],
    ['Variety', style.variety],
    ['Captions', style.captions],
    ['Audio', style.audio],
    ['Avoid', style.avoid],
  ];

  for (const [label, raw] of entries) {
    const clean = typeof raw === 'string' ? raw.replace(/\u0000/g, '').trim() : '';
    if (clean) {
      lines.push(`- ${label}: ${clean}`);
    }
  }

  return lines.join('\n');
}
