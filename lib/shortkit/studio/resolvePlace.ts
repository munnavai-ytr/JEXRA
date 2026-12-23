import { BUILTIN_TEMPLATES, getTemplate, type WorldTag } from '../library/worlds/templates';
import type { WorldDef, WorldHour } from '../library/worlds/types';
import { createWorld, type CreateWorldResult } from './createWorld';
import type { StudioLibrary, StudioLlm, StudioProgress } from './host';
import { sanitizeUserText } from './prompts/styleGuide';
import { sanitizePlaceKey } from './recipe';

export const PLACE_MODE_THRESHOLDS = {
  library: 0.70,
  customise: 0.40,
} as const;

export type PlaceDecisionMode = 'library' | 'customise' | 'compose';

/**
 * English (>= 120 words) + Bangla/Banglish (>= 40 words) keyword -> WorldTag mapping.
 */
export const PLACE_KEYWORD_TAGS: Readonly<Record<string, readonly WorldTag[]>> = {
  // Indoor / home
  room: ['indoor', 'home'],
  house: ['home'],
  home: ['home'],
  living: ['indoor', 'home'],
  sofa: ['indoor', 'home'],
  couch: ['indoor', 'home'],
  lounge: ['indoor', 'home'],
  parlor: ['indoor', 'home'],
  hallway: ['indoor', 'home'],
  bedroom: ['indoor', 'home'],
  bed: ['indoor', 'home'],
  dorm: ['indoor', 'home'],
  apartment: ['indoor', 'home'],
  flat: ['indoor', 'home'],
  kitchen: ['indoor', 'home'],
  stove: ['indoor', 'home'],
  cooking: ['indoor', 'home'],
  dining: ['indoor', 'home'],
  pantry: ['indoor', 'home'],
  interior: ['indoor'],
  inside: ['indoor'],
  indoor: ['indoor'],
  // Office / school
  office: ['indoor', 'office'],
  desk: ['indoor', 'office'],
  workspace: ['indoor', 'office'],
  studio: ['indoor', 'office'],
  clinic: ['indoor', 'office'],
  hospital: ['indoor', 'office'],
  lab: ['indoor', 'office'],
  library: ['indoor', 'school'],
  meeting: ['indoor', 'office'],
  boardroom: ['indoor', 'office'],
  school: ['indoor', 'school'],
  classroom: ['indoor', 'school'],
  class: ['indoor', 'school'],
  chalkboard: ['indoor', 'school'],
  teacher: ['indoor', 'school'],
  student: ['indoor', 'school'],
  college: ['indoor', 'school'],
  university: ['indoor', 'school'],
  lecture: ['indoor', 'school'],
  // Shop / market
  shop: ['shop', 'market'],
  store: ['shop', 'market'],
  bakery: ['indoor', 'shop'],
  cafe: ['indoor', 'shop'],
  coffee: ['indoor', 'shop'],
  restaurant: ['indoor', 'shop'],
  diner: ['indoor', 'shop'],
  pharmacy: ['indoor', 'shop'],
  bookstore: ['indoor', 'shop'],
  grocery: ['indoor', 'shop'],
  counter: ['indoor', 'shop'],
  shelves: ['indoor', 'shop'],
  market: ['outdoor', 'market', 'shop'],
  bazaar: ['outdoor', 'market', 'shop'],
  bazar: ['outdoor', 'market', 'shop'],
  stall: ['outdoor', 'market'],
  stalls: ['outdoor', 'market'],
  plaza: ['outdoor', 'market', 'street'],
  square: ['outdoor', 'market', 'street'],
  fountain: ['outdoor', 'park', 'market'],
  fair: ['outdoor', 'market'],
  carnival: ['outdoor', 'market'],
  // Street / urban
  street: ['outdoor', 'street'],
  road: ['outdoor', 'street'],
  lane: ['outdoor', 'street', 'village'],
  alley: ['outdoor', 'street'],
  avenue: ['outdoor', 'street'],
  city: ['outdoor', 'street'],
  town: ['outdoor', 'street'],
  crosswalk: ['outdoor', 'street'],
  sidewalk: ['outdoor', 'street'],
  busstop: ['outdoor', 'street'],
  highway: ['outdoor', 'street'],
  parking: ['outdoor', 'street'],
  bridge: ['outdoor', 'street'],
  downtown: ['outdoor', 'street'],
  neighborhood: ['outdoor', 'street', 'home'],
  neighbourhood: ['outdoor', 'street', 'home'],
  // Village / farm
  village: ['outdoor', 'village'],
  cottage: ['outdoor', 'village', 'home'],
  countryside: ['outdoor', 'village', 'farm'],
  rural: ['outdoor', 'village', 'farm'],
  hamlet: ['outdoor', 'village'],
  farm: ['outdoor', 'farm', 'village'],
  barn: ['outdoor', 'farm'],
  silo: ['outdoor', 'farm'],
  wheat: ['outdoor', 'farm'],
  crop: ['outdoor', 'farm'],
  crops: ['outdoor', 'farm'],
  field: ['outdoor', 'farm'],
  meadow: ['outdoor', 'farm', 'park'],
  pasture: ['outdoor', 'farm'],
  orchard: ['outdoor', 'farm'],
  garden: ['outdoor', 'park', 'home'],
  // Nature / forest / water
  forest: ['outdoor', 'forest'],
  woods: ['outdoor', 'forest'],
  jungle: ['outdoor', 'forest'],
  trees: ['outdoor', 'forest'],
  pine: ['outdoor', 'forest'],
  camp: ['outdoor', 'forest'],
  campsite: ['outdoor', 'forest'],
  campfire: ['outdoor', 'forest', 'night'],
  tent: ['outdoor', 'forest'],
  hill: ['outdoor', 'forest'],
  hilltop: ['outdoor', 'forest'],
  mountain: ['outdoor', 'forest'],
  trail: ['outdoor', 'forest'],
  clearing: ['outdoor', 'forest'],
  pond: ['outdoor', 'park'],
  lake: ['outdoor', 'park'],
  river: ['outdoor', 'village'],
  park: ['outdoor', 'park'],
  playground: ['outdoor', 'park'],
  swings: ['outdoor', 'park'],
  slide: ['outdoor', 'park'],
  gazebo: ['outdoor', 'park'],
  beach: ['outdoor', 'beach'],
  shore: ['outdoor', 'beach'],
  sand: ['outdoor', 'beach'],
  cove: ['outdoor', 'beach'],
  ocean: ['outdoor', 'beach'],
  sea: ['outdoor', 'beach'],
  island: ['outdoor', 'beach'],
  palm: ['outdoor', 'beach'],
  harbor: ['outdoor', 'harbor'],
  harbour: ['outdoor', 'harbor'],
  dock: ['outdoor', 'harbor'],
  pier: ['outdoor', 'harbor'],
  port: ['outdoor', 'harbor'],
  wharf: ['outdoor', 'harbor'],
  boat: ['outdoor', 'harbor', 'beach'],
  ship: ['outdoor', 'harbor'],
  marina: ['outdoor', 'harbor'],
  // Rooftop / station
  rooftop: ['outdoor', 'rooftop'],
  roof: ['outdoor', 'rooftop'],
  terrace: ['outdoor', 'rooftop'],
  balcony: ['outdoor', 'rooftop'],
  skyline: ['outdoor', 'rooftop', 'night'],
  station: ['outdoor', 'station'],
  platform: ['outdoor', 'station'],
  train: ['outdoor', 'station'],
  rail: ['outdoor', 'station'],
  subway: ['indoor', 'station'],
  metro: ['indoor', 'station'],
  outdoor: ['outdoor'],
  outside: ['outdoor'],
  // Time / mood
  night: ['night'],
  midnight: ['night'],
  dark: ['night'],
  evening: ['night'],
  moonlight: ['night'],
  neon: ['night', 'street'],
  stars: ['night'],
  day: ['day'],
  morning: ['day'],
  afternoon: ['day'],
  sunny: ['day'],
  dawn: ['day'],

  // Bangla & Banglish (>= 40 terms)
  bari: ['home', 'village'],
  ghor: ['indoor', 'home'],
  basha: ['indoor', 'home'],
  ranna: ['indoor', 'home'],
  rannaghor: ['indoor', 'home'],
  shobar: ['indoor', 'home'],
  boshbar: ['indoor', 'home'],
  khamar: ['outdoor', 'farm'],
  gram: ['outdoor', 'village'],
  graam: ['outdoor', 'village'],
  hat: ['outdoor', 'market'],
  haat: ['outdoor', 'market'],
  dokan: ['shop', 'market'],
  mudi: ['indoor', 'shop'],
  rasta: ['outdoor', 'street'],
  sorok: ['outdoor', 'street'],
  goli: ['outdoor', 'street'],
  sohor: ['outdoor', 'street'],
  shohor: ['outdoor', 'street'],
  bon: ['outdoor', 'forest'],
  jongol: ['outdoor', 'forest'],
  pahar: ['outdoor', 'forest'],
  math: ['outdoor', 'farm'],
  maath: ['outdoor', 'farm'],
  nodi: ['outdoor', 'harbor'],
  somudro: ['outdoor', 'beach'],
  saikat: ['outdoor', 'beach'],
  pukur: ['outdoor', 'park'],
  bagan: ['outdoor', 'park'],
  chhad: ['outdoor', 'rooftop'],
  chad: ['outdoor', 'rooftop'],
  iskul: ['indoor', 'school'],
  pathshala: ['indoor', 'school'],
  afis: ['indoor', 'office'],
  ghat: ['outdoor', 'harbor'],
  nouka: ['outdoor', 'harbor'],
  bandar: ['outdoor', 'harbor'],
  rel: ['outdoor', 'station'],
  raat: ['night'],
  ratri: ['night'],
  rat: ['night'],
  din: ['day'],
  shokal: ['day'],
  sokal: ['day'],
  bikal: ['day'],
  sondha: ['night'],
  bheetor: ['indoor'],
  baire: ['outdoor'],
  // Bangla script
  'বাড়ি': ['home', 'village'],
  'ঘর': ['indoor', 'home'],
  'বাসা': ['indoor', 'home'],
  'রান্নাঘর': ['indoor', 'home'],
  'দোকান': ['shop', 'market'],
  'বাজার': ['outdoor', 'market', 'shop'],
  'রাস্তা': ['outdoor', 'street'],
  'গ্রাম': ['outdoor', 'village'],
  'বন': ['outdoor', 'forest'],
  'জঙ্গল': ['outdoor', 'forest'],
  'সমুদ্র': ['outdoor', 'beach'],
  'নদী': ['outdoor', 'harbor'],
  'ঘাট': ['outdoor', 'harbor'],
  'স্কুল': ['indoor', 'school'],
  'অফিস': ['indoor', 'office'],
  'পার্ক': ['outdoor', 'park'],
  'ছাদ': ['outdoor', 'rooftop'],
  'রাত': ['night'],
  'সকাল': ['day'],
  'দিন': ['day'],
  'স্টেশন': ['outdoor', 'station'],
  'খামার': ['outdoor', 'farm'],
  'মাঠ': ['outdoor', 'farm'],
  'পাহাড়': ['outdoor', 'forest'],
};

const TAG_SET = new Set<string>([
  'indoor', 'outdoor', 'home', 'office', 'school', 'shop', 'street', 'village',
  'market', 'forest', 'farm', 'beach', 'harbor', 'rooftop', 'station', 'park',
  'night', 'day',
]);

function tokenize(text: string): string[] {
  const clean = sanitizeUserText(text, 600).toLowerCase();
  const rawTokens = clean.split(/[\s,.;:!?()[\]{}"'\/\\|+-]+/).filter(Boolean);
  return rawTokens;
}

export function extractTagsFromText(text: string, hintIndoor?: boolean): {
  tags: WorldTag[];
  keywordHits: string[];
} {
  const tokens = tokenize(text);
  const tagSet = new Set<WorldTag>();
  const hits: string[] = [];

  for (const tok of tokens) {
    const mapped = PLACE_KEYWORD_TAGS[tok];
    if (mapped) {
      hits.push(tok);
      for (const t of mapped) tagSet.add(t);
    } else if (TAG_SET.has(tok)) {
      hits.push(tok);
      tagSet.add(tok as WorldTag);
    }
  }

  // Also check multi-word or Bangla substring matches
  const lower = sanitizeUserText(text, 600).toLowerCase();
  for (const [kw, mapped] of Object.entries(PLACE_KEYWORD_TAGS)) {
    if (kw.length >= 2 && /[^\x00-\x7F]/.test(kw) && lower.includes(kw)) {
      hits.push(kw);
      for (const t of mapped) tagSet.add(t);
    }
  }

  if (hintIndoor === true) tagSet.add('indoor');
  if (hintIndoor === false) tagSet.add('outdoor');

  return { tags: [...tagSet], keywordHits: [...new Set(hits)] };
}

export interface TemplateMatch {
  id: string;
  name: string;
  score: number;
  tagScore: number;
  keywordScore: number;
  matchedTags: string[];
  world: WorldDef;
}

export interface MatchTemplatesOptions {
  indoor?: boolean;
  hour?: WorldHour;
}

export function matchTemplates(
  text: string,
  opts?: MatchTemplatesOptions
): TemplateMatch[] {
  const { tags: queryTags, keywordHits } = extractTagsFromText(text, opts?.indoor);
  const qSet = new Set<string>(queryTags);

  const scored: TemplateMatch[] = BUILTIN_TEMPLATES.map((tpl) => {
    const tSet = new Set<string>(tpl.tags);
    const inter = queryTags.filter((t) => tSet.has(t));
    const unionSize = new Set([...qSet, ...tSet]).size || 1;
    const tagScore = queryTags.length > 0 ? inter.length / unionSize : 0;

    // Keyword overlap: direct id/name/blurb hits count strongly; mapped tag hits count slightly less
    const idNameHay = `${tpl.id.replace(/_/g, ' ')} ${tpl.name}`.toLowerCase();
    const hay = `${idNameHay} ${tpl.blurb} ${tpl.tags.join(' ')}`.toLowerCase();
    let kwMatch = 0;
    let directBonus = 0;
    const tokens = tokenize(text);
    const meaningful = tokens.filter((t) => t.length >= 3 && !['the', 'and', 'with', 'for', 'near', 'under', 'from', 'bright', 'quiet', 'small', 'large'].includes(t));
    for (const tok of meaningful) {
      if (idNameHay.includes(tok)) {
        kwMatch += 1.0;
        directBonus += 0.14;
      } else if (hay.includes(tok)) {
        kwMatch += 0.85;
        directBonus += 0.05;
      } else {
        const mapped = PLACE_KEYWORD_TAGS[tok];
        if (mapped && mapped.some((m) => tSet.has(m))) {
          kwMatch += 0.65;
        }
      }
    }
    const keywordScore =
      meaningful.length > 0
        ? Math.min(1, kwMatch / Math.max(1, Math.min(meaningful.length, keywordHits.length || 2)))
        : 0;

    let hourBonus = 0;
    if (opts?.hour && tpl.hours.includes(opts.hour)) {
      hourBonus = 0.05;
    }

    const indoorMismatchPenalty =
      opts?.indoor === true && !tSet.has('indoor')
        ? -0.25
        : opts?.indoor === false && tSet.has('indoor')
          ? -0.25
          : 0;

    const rawScore = tagScore * 0.6 + keywordScore * 0.4 + Math.min(0.2, directBonus) + hourBonus + indoorMismatchPenalty;
    const score = Number(Math.max(0, Math.min(1, rawScore)).toFixed(4));

    return {
      id: tpl.id,
      name: tpl.name,
      score,
      tagScore: Number(tagScore.toFixed(4)),
      keywordScore: Number(keywordScore.toFixed(4)),
      matchedTags: inter,
      world: tpl,
    };
  });

  return scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function decidePlaceMode(bestScore: number): PlaceDecisionMode {
  if (bestScore >= PLACE_MODE_THRESHOLDS.library) return 'library';
  if (bestScore >= PLACE_MODE_THRESHOLDS.customise) return 'customise';
  return 'compose';
}

export interface ResolvePlaceRequest {
  description: string;
  placeKey?: string;
  indoor?: boolean;
  hour?: WorldHour;
  forceMode?: 'auto' | 'library' | 'customise' | 'compose';
  baseTemplateId?: string;
  signal?: AbortSignal;
  onProgress?: (p: StudioProgress) => void;
}

export interface ResolvePlaceHost {
  llm: StudioLlm;
  library: StudioLibrary;
}

export interface ResolvePlaceResult {
  mode: PlaceDecisionMode;
  reusedFromLibrary: boolean;
  matches: TemplateMatch[];
  world: WorldDef;
  studioResult?: CreateWorldResult;
}

export async function resolvePlace(
  req: ResolvePlaceRequest,
  host: ResolvePlaceHost
): Promise<ResolvePlaceResult> {
  const cleanKey = sanitizePlaceKey(req.placeKey);

  // Library-first reuse by placeKey (0 LLM calls)
  if (cleanKey) {
    const existing = await host.library.listWorlds();
    const hit = existing.find((w) => w.meta?.placeKey === cleanKey);
    if (hit) {
      req.onProgress?.({
        stage: 'done',
        message: 'Reused saved world from library.',
        attempt: 0,
        chars: 0,
        totalCalls: 0,
        totalCharsSent: 0,
      });
      return {
        mode: 'library',
        reusedFromLibrary: true,
        matches: [],
        world: hit,
      };
    }
  }

  const matches = matchTemplates(req.description, {
    indoor: req.indoor,
    hour: req.hour,
  });
  const best = matches[0];
  const autoMode = decidePlaceMode(best?.score ?? 0);
  const mode: PlaceDecisionMode =
    req.forceMode && req.forceMode !== 'auto' ? req.forceMode : autoMode;

  req.onProgress?.({
    stage: 'match',
    message: best ? `Best match: ${best.name} (${Math.round(best.score * 100)}%)` : 'Matching templates...',
    attempt: 0,
    chars: 0,
    totalCalls: 0,
    totalCharsSent: 0,
  });

  if (mode === 'library' && best) {
    const tpl = getTemplate(req.baseTemplateId ?? best.id) ?? getTemplate(best.id);
    if (tpl) {
      const world: WorldDef = cleanKey
        ? { ...tpl, meta: { ...tpl.meta, placeKey: cleanKey, createdBy: 'builtin' } }
        : tpl;
      return {
        mode: 'library',
        reusedFromLibrary: false,
        matches,
        world,
      };
    }
  }

  const studioResult = await createWorld(
    {
      description: req.description,
      placeKey: cleanKey,
      indoor: req.indoor,
      hour: req.hour,
      mode: mode === 'customise' ? 'customise' : 'compose',
      baseTemplateId: req.baseTemplateId ?? (mode === 'customise' ? best?.id : undefined),
      signal: req.signal,
      onProgress: req.onProgress,
    },
    host
  );

  return {
    mode: studioResult.usedFallback ? 'library' : studioResult.mode,
    reusedFromLibrary: studioResult.reusedFromLibrary,
    matches,
    world: studioResult.world,
    studioResult,
  };
}
