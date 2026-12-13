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
        errors: ['JSON file is empty. Please choose a valid style card JSON.'],
      };
    }
    if (trimmed.length > STYLE_CARD_MAX_FILE_BYTES) {
      return {
        ok: false,
        errors: [
          'File is too large. Style card JSON must be 64 KB or smaller.',
        ],
      };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        errors: ['Invalid JSON file. Please check the JSON syntax.'],
      };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errors: ['Style card JSON must be an object ({ ... }).'],
    };
  }

  const obj = parsed as Record<string, unknown>;
  const errors: string[] = [];

  if (obj.schemaVersion === undefined) {
    errors.push("'schemaVersion' is required (must be 1).");
  } else if (typeof obj.schemaVersion !== 'number' || obj.schemaVersion !== 1) {
    errors.push("'schemaVersion' must be the number 1.");
  }

  const normalizedStrings: Partial<Record<StyleCardStringField, string>> = {};
  let totalChars = 0;

  for (const field of STYLE_CARD_REQUIRED_STRING_FIELDS) {
    const val = obj[field];
    if (val === undefined) {
      errors.push(`'${FIELD_LABELS_BN[field]}' is required.`);
      continue;
    }
    if (typeof val !== 'string') {
      errors.push(`'${FIELD_LABELS_BN[field]}' must be a string.`);
      continue;
    }
    const clean = val.replace(/\u0000/g, '').trim();
    if (!clean) {
      errors.push(`'${FIELD_LABELS_BN[field]}' cannot be empty.`);
      continue;
    }
    if (containsHtmlMarkup(clean)) {
      errors.push(`'${FIELD_LABELS_BN[field]}' cannot contain HTML tags.`);
    }
    if (field === 'id') {
      if (clean === 'auto') {
        errors.push("'id' cannot be 'auto' — it is reserved for default Auto mode.");
      } else if (!isValidStyleCardId(clean)) {
        errors.push(
          `'id' must use kebab-case (e.g. "editorial-ink-v1", max ${STYLE_CARD_MAX_ID_LENGTH} chars).`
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
      errors.push(`'${FIELD_LABELS_BN[field]}' must be a string.`);
      continue;
    }
    const clean = val.replace(/\u0000/g, '').trim();
    if (!clean) continue;
    if (containsHtmlMarkup(clean)) {
      errors.push(`'${FIELD_LABELS_BN[field]}' cannot contain HTML tags.`);
    }
    normalizedStrings[field] = clean;
    totalChars += clean.length;
  }

  if (totalChars > STYLE_CARD_MAX_TOTAL_CHARS) {
    errors.push(
      `Total characters across all fields (${totalChars}) exceed the ${STYLE_CARD_MAX_TOTAL_CHARS}-character limit. Please shorten the text.`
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
