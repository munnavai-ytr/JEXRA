// Pure read-only metadata mirroring lib/shortkit/spec/catalog.ts and engine sets.
// Kept Three.js-free so pure analysis modules and Bun unit tests run cleanly without WebGL.
import { findSet, getWorldDef, listStoryWorlds } from '../shortkit/engine/sets/registry.ts';
import type { AgeHint, BuiltinFilmSetId, FilmHour, FilmSetId, ScriptAnalysis, TimingResult } from './types.ts';

export interface CastLookMeta {
  id: string;
  label: string;
  blurb: string;
  ageHint: AgeHint;
  keywords: readonly string[];
  accentColor: string;
}

export const CAST_LOOKS: readonly CastLookMeta[] = [
  {
    id: 'captain',
    label: 'Captain',
    blurb: 'Navy coat, gold buttons, red sash, tricorn hat, big mustache',
    ageHint: 'adult',
    keywords: [
      'captain', 'leader', 'boss', 'king', 'commander', 'sailor', 'ship', 'hero', 'chief', 'master',
      'ক্যাপ্টেন', 'নেতা', 'সর্দার', 'নাবিক', 'রাজা', 'নায়ক', 'মাস্টার', 'মাঝি',
    ],
    accentColor: '#27409A',
  },
  {
    id: 'deckhand',
    label: 'Deckhand',
    blurb: 'Blue striped sailor shirt, yellow polka-dot bandana, bright smile',
    ageHint: 'adult',
    keywords: [
      'friend', 'helper', 'crew', 'worker', 'youth', 'young', 'boy', 'mate', 'companion', 'runner',
      'বন্ধু', 'সহকারী', 'ছেলে', 'যুবক', 'কর্মী', 'সাথী', 'নাবিক',
    ],
    accentColor: '#2F62C9',
  },
  {
    id: 'merchant',
    label: 'Merchant',
    blurb: 'Olive tunic, cream apron, straw sun hat, mustache, warm smile',
    ageHint: 'adult',
    keywords: [
      'merchant', 'shopkeeper', 'trader', 'vendor', 'baker', 'seller', 'farmer', 'owner', 'uncle', 'cook', 'market',
      'ব্যবসায়ী', 'দোকানদার', 'বিক্রেতা', 'চাচা', 'কৃষক', 'মহাজন', 'কারিগর', 'বাজার', 'হকার',
    ],
    accentColor: '#3F6A52',
  },
  {
    id: 'mechanic',
    label: 'Mechanic',
    blurb: 'Denim overalls over amber shirt, bandana, spiky hair, cheek smudge',
    ageHint: 'adult',
    keywords: [
      'mechanic', 'engineer', 'driver', 'builder', 'repair', 'train', 'smith', 'worker', 'tech', 'inventor',
      'মিস্ত্রি', 'চালক', 'কারিগর', 'প্রকৌশলী', 'ট্রেন', 'ড্রাইভার', 'শ্রমিক',
    ],
    accentColor: '#E05B2C',
  },
  {
    id: 'detective',
    label: 'Detective',
    blurb: 'Camel trench coat, charcoal tricorn hat, calm half-lidded eyes',
    ageHint: 'adult',
    keywords: [
      'detective', 'police', 'officer', 'inspector', 'spy', 'guard', 'stranger', 'investigator', 'judge', 'mystery',
      'গোয়েন্দা', 'পুলিশ', 'দারোগা', 'অফিসার', 'রক্ষী', 'আগন্তুক', 'সন্ধানী', 'রহস্য',
    ],
    accentColor: '#8C6B47',
  },
  {
    id: 'child',
    label: 'Child',
    blurb: 'Smaller stature, yellow striped tee, red scarf, spiky chestnut hair',
    ageHint: 'child',
    keywords: [
      'child', 'kid', 'boy', 'girl', 'son', 'daughter', 'student', 'little', 'baby', 'young', 'orphan',
      'শিশু', 'ছেলে', 'মেয়ে', 'বাচ্চা', 'খোকা', 'খুকি', 'ছাত্র', 'ছাত্রী', 'ছোট', 'সন্তান',
    ],
    accentColor: '#F0B829',
  },
  {
    id: 'elder',
    label: 'Elder',
    blurb: 'Plum cardigan over cream tunic, teal sash, silver hair ponytail',
    ageHint: 'elder',
    keywords: [
      'elder', 'old', 'grandfather', 'grandmother', 'grandpa', 'grandma', 'wise', 'sage', 'teacher', 'mother', 'father', 'aunt',
      'বৃদ্ধ', 'বৃদ্ধা', 'দাদা', 'দাদী', 'নানা', 'নানী', 'জ্ঞানী', 'শিক্ষক', 'মুরুব্বি', 'মা', 'বাবা', 'বুড়ো', 'বুড়ি',
    ],
    accentColor: '#6D597A',
  },
] as const;

export const CAST_LOOK_IDS: readonly string[] = CAST_LOOKS.map((l) => l.id);

export const CAST_LOOK_BY_ID: Readonly<Record<string, CastLookMeta>> = Object.fromEntries(
  CAST_LOOKS.map((l) => [l.id, l])
);

export function isCastLookId(id: string): id is string {
  return Object.prototype.hasOwnProperty.call(CAST_LOOK_BY_ID, id);
}

export const NEUTRAL_CAST_LOOK: CastLookMeta = {
  id: 'neutral',
  label: 'Character',
  blurb: 'Cast character',
  ageHint: 'adult',
  keywords: [],
  accentColor: '#64748b',
};

export function getCastLook(id: string): CastLookMeta {
  return CAST_LOOK_BY_ID[id] ?? NEUTRAL_CAST_LOOK;
}

export interface FilmSetMeta {
  id: FilmSetId;
  name: string;
  hours: readonly FilmHour[];
  blurb: string;
  accentColor: string;
  tags?: readonly string[];
  anchors?: readonly string[];
  isWorld?: boolean;
  source?: 'builtin' | 'user' | 'ai';
}

const WORLD_ACCENT_PALETTE = [
  '#4A7C59',
  '#3B6E8C',
  '#8C5A6E',
  '#7A6A3E',
  '#5A5A8C',
  '#3E7A74',
  '#9A5C48',
  '#5B6E4A',
] as const;

export function worldAccentColor(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return WORLD_ACCENT_PALETTE[(h >>> 0) % WORLD_ACCENT_PALETTE.length];
}

export const FILM_SETS: readonly FilmSetMeta[] = [
  {
    id: 'pirate-deck',
    name: 'Ship Deck',
    hours: ['afternoon', 'night', 'dawn'],
    blurb: 'Wooden ship deck at sea with mast, barrel, bow, and stern',
    accentColor: '#1E3A5F',
    source: 'builtin',
  },
  {
    id: 'town-street',
    name: 'Town Street',
    hours: ['afternoon', 'night'],
    blurb: 'Old cobbled street with bakery stoop, awning, bench, crates, and lanterns',
    accentColor: '#8C5A3C',
    source: 'builtin',
  },
  {
    id: 'canyon-railway',
    name: 'Railway Station',
    hours: ['afternoon', 'dawn'],
    blurb: 'Desert canyon station with platform, tracks, water tower, and signal post',
    accentColor: '#A65D3B',
    source: 'builtin',
  },
] as const;

export const FILM_SET_IDS: readonly BuiltinFilmSetId[] = [
  'pirate-deck',
  'town-street',
  'canyon-railway',
];

export const FILM_SET_BY_ID: Readonly<Record<string, FilmSetMeta>> = Object.fromEntries(
  FILM_SETS.map((s) => [s.id, s])
);

export const HOUR_LABELS: Readonly<Record<FilmHour, string>> = {
  afternoon: 'Afternoon',
  dawn: 'Dawn',
  night: 'Night',
};

export function listFilmSets(): FilmSetMeta[] {
  const worldMetas: FilmSetMeta[] = listStoryWorlds().map((w) => ({
    id: w.id,
    name: w.name,
    hours: [...w.hours],
    blurb: w.blurb,
    accentColor: worldAccentColor(w.id),
    tags: w.tags,
    anchors: w.anchors.map((a) => a.id),
    isWorld: true,
    source: w.source,
  }));
  return [...FILM_SETS, ...worldMetas];
}

export function isFilmSetId(v: unknown): v is FilmSetId {
  if (typeof v !== 'string') return false;
  if (Object.prototype.hasOwnProperty.call(FILM_SET_BY_ID, v)) return true;
  return findSet(v) !== undefined;
}

export function getFilmSet(id: FilmSetId): FilmSetMeta {
  const builtin = FILM_SET_BY_ID[id];
  if (builtin) return builtin;
  const world = getWorldDef(id);
  if (world) {
    return {
      id: world.id,
      name: world.name,
      hours: [...world.hours],
      blurb: world.blurb,
      accentColor: worldAccentColor(world.id),
      tags: world.tags,
      anchors: world.anchors.map((a) => a.id),
      isWorld: true,
      source: world.source,
    };
  }
  return FILM_SET_BY_ID['town-street'];
}

export function clampHourForSet(setId: FilmSetId, hour: unknown): FilmHour {
  const meta = getFilmSet(setId);
  if (typeof hour === 'string' && (meta.hours as readonly string[]).includes(hour)) {
    return hour as FilmHour;
  }
  return meta.hours[0];
}

/**
 * Deterministic 53-bit dual-pass FNV/Murmur hash covering script text,
 * sentence texts, and 0.1 s rounded sentence timings.
 */
export function computeScriptHash(
  scriptText: string,
  timing?: TimingResult | null,
  baselineBounds?: ReadonlyArray<readonly [number, number]> | null
): string {
  const normalizedScript = scriptText.normalize('NFC').trim().replace(/\s+/g, ' ');
  const timingSig = timing
    ? timing.sentences
        .map((s, idx) => {
          const b = baselineBounds && baselineBounds[idx];
          const start = b ? b[0] : s.start;
          const end = b ? b[1] : s.end;
          const normSent = s.text.normalize('NFC').trim().replace(/\s+/g, ' ');
          return `${s.id}:${normSent}:${start.toFixed(1)}-${end.toFixed(1)}`;
        })
        .join('|')
    : '';
  const payload = `${normalizedScript}::${timingSig}`;

  let h1 = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    h1 ^= payload.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  let h2 = 0x9e3779b9;
  for (let i = payload.length - 1; i >= 0; i -= 1) {
    h2 ^= payload.charCodeAt(i);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const combined53 = (h1 & 0x1fffff) * 0x100000000 + (h2 >>> 0);
  return `${combined53.toString(36)}-${payload.length.toString(36)}`;
}

/**
 * Returns the effective script hash against an existing analysis:
 * small timing nudges (< 0.5 s on every sentence boundary) with identical sentence texts
 * keep the original analyzed bounds so minor voice adjustments don't invalidate characters.
 */
export function effectiveScriptHash(
  scriptText: string,
  timing?: TimingResult | null,
  analysis?: Pick<ScriptAnalysis, 'analyzedBounds'> | null
): string {
  const bounds = analysis?.analyzedBounds;
  if (
    timing &&
    bounds &&
    bounds.length === timing.sentences.length &&
    bounds.length > 0 &&
    timing.sentences.every(
      (s, i) =>
        Math.abs(s.start - bounds[i][0]) < 0.5 &&
        Math.abs(s.end - bounds[i][1]) < 0.5
    )
  ) {
    return computeScriptHash(scriptText, timing, bounds);
  }
  return computeScriptHash(scriptText, timing);
}
