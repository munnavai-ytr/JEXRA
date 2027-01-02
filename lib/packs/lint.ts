import { CORE_MODULE_DEFS } from '@/lib/engine/registry/coreModules';
import type { PackLintResult, PackV1 } from './types';

export const CORE_KNOWN_MODULE_IDS: readonly string[] = CORE_MODULE_DEFS.map((m) => m.id);

const BLOCKED_STEERING_PATTERNS: readonly { label: string; regex: RegExp }[] = [
  { label: 'override instruction phrase', regex: /ignore\s+(?:all\s+)?(?:previous|above)/i },
  { label: '"system prompt"', regex: /system\s+prompt/i },
  { label: '"developer message"', regex: /developer\s+message/i },
  { label: '"api key"', regex: /api\s*key/i },
  { label: '"password"', regex: /\bpassword\b/i },
  { label: '"jailbreak"', regex: /\bjailbreak\b/i },
  { label: '"you are now"', regex: /you\s+are\s+now/i },
];

const URL_PATTERN = /\b(?:https?:\/\/|www\.)/i;
const FORBIDDEN_MARKUP_PATTERN = /[<>`]/;
const CODE_FENCE_PATTERN = /```/;

const TEXT_OR_SOUND_REQUEST_PATTERN =
  /\b(?:title\s+cards?|lower\s+thirds?|caption\s+text|overlay\s+text|logos?|watermarks?|sound\s+effects?|sfx|music|whoosh(?:es)?|voiceover\s+music)\b/i;
const SENTENCE_NEGATION_PATTERN =
  /\b(?:no|never|avoid|without|don['’]t|do\s+not|not)\b/i;
const FX_ID_PATTERN = /\bfx\.[a-z][a-z0-9_]*/gi;

function collectTextFields(pack: PackV1): Array<{ field: string; value: string }> {
  const fields: Array<{ field: string; value: string }> = [
    { field: 'name', value: pack.name },
    { field: 'summary', value: pack.summary },
    { field: 'whenToUse', value: pack.whenToUse },
    { field: 'plan.guide', value: pack.plan.guide },
  ];
  pack.plan.structure.forEach((item, idx) => {
    fields.push({ field: `plan.structure[${idx}].role`, value: item.role });
  });
  pack.director.guides.forEach((g, idx) => {
    fields.push({ field: `director.guides[${idx}]`, value: g });
  });
  pack.director.avoid.forEach((a, idx) => {
    fields.push({ field: `director.avoid[${idx}]`, value: a });
  });
  return fields;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function colorDistance(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function lintPack(
  pack: PackV1,
  knownModuleIds: ReadonlySet<string> | readonly string[] = CORE_KNOWN_MODULE_IDS
): PackLintResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const knownSet =
    knownModuleIds instanceof Set ? knownModuleIds : new Set(knownModuleIds);

  const fields = collectTextFields(pack);

  for (const { field, value } of fields) {
    if (!value) continue;

    if (CODE_FENCE_PATTERN.test(value)) {
      errors.push(`${field} cannot contain code fences.`);
    } else if (FORBIDDEN_MARKUP_PATTERN.test(value)) {
      errors.push(`${field} cannot contain <, >, or backticks.`);
    }

    if (URL_PATTERN.test(value)) {
      errors.push(`${field} cannot contain links or URLs.`);
    }

    for (const pat of BLOCKED_STEERING_PATTERNS) {
      if (pat.regex.test(value)) {
        errors.push(`${field} contains a blocked phrase (${pat.label}).`);
      }
    }
  }

  // Structure shares and duplicate roles
  if (pack.plan.structure.length > 0) {
    const sum = pack.plan.structure.reduce((acc, item) => acc + item.share, 0);
    if (sum !== 100) {
      errors.push(`Structure shares must sum to 100% (currently ${sum}%).`);
    }

    const seenRoles = new Set<string>();
    for (const item of pack.plan.structure) {
      const normalized = item.role.trim().toLowerCase();
      if (seenRoles.has(normalized)) {
        errors.push(`Duplicate structure role "${item.role.trim()}".`);
      } else {
        seenRoles.add(normalized);
      }
    }
  }

  // Warnings: positive requests for on-screen text or sound inside guidance fields
  // (director.avoid intentionally lists things NOT to do, so skip it here).
  const guideFields: Array<{ field: string; value: string }> = [
    { field: 'plan.guide', value: pack.plan.guide },
    ...pack.director.guides.map((value, idx) => ({
      field: `director.guides[${idx}]`,
      value,
    })),
  ];

  for (const { field, value } of guideFields) {
    const trimmed = value.trim();
    if (trimmed.length > 0 && trimmed.length < 40) {
      warnings.push(`${field} is very short (under 40 characters).`);
    }

    if (!trimmed) continue;

    for (const sentence of splitSentences(trimmed)) {
      if (
        TEXT_OR_SOUND_REQUEST_PATTERN.test(sentence) &&
        !SENTENCE_NEGATION_PATTERN.test(sentence)
      ) {
        warnings.push(
          `${field} may ask for on-screen text or sound ("${sentence.slice(0, 72)}"). JEXRA keeps scenes text-free and voice-only.`
        );
      }
    }

    FX_ID_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = FX_ID_PATTERN.exec(trimmed)) !== null) {
      const token = match[0].toLowerCase();
      const hasKnown =
        knownSet.has(token) ||
        Array.from(knownSet).some((id) => id.toLowerCase() === token);
      if (!hasKnown) {
        warnings.push(`${field} mentions unknown effect "${match[0]}".`);
      }
    }
  }

  // Palette warnings
  const palette = pack.defaults.palette;
  if (palette.length === 1) {
    warnings.push('Palette has only 1 color; add at least 2 colors for contrast.');
  } else if (palette.length >= 2) {
    const rgbs = palette.map(hexToRgb).filter((c): c is [number, number, number] => c !== null);
    if (rgbs.length >= 2) {
      let maxDist = 0;
      for (let i = 0; i < rgbs.length; i += 1) {
        for (let j = i + 1; j < rgbs.length; j += 1) {
          const d = colorDistance(rgbs[i], rgbs[j]);
          if (d > maxDist) maxDist = d;
        }
      }
      if (maxDist < 48) {
        warnings.push('Palette colors look nearly monochrome; consider adding more contrast.');
      }
    }
  }

  return { errors, warnings };
}
