import { listStoryActClips } from '../library/animations/registry';
import { CAST_LIST } from '../engine/cast/cast';
import { SET_LIST } from '../engine/sets/registry';
import type { SetHour } from '../engine/sets/types';
import type { V3 } from '../engine/types';
import {
  ACT,
  FRAMING,
  HEIGHT,
  LIMITS,
  MOVE,
  SIDE,
  TRANSITION,
  WALK_STYLE,
} from './schema';

export interface CatalogAnchor {
  id: string;
  label: string;
  pos: V3;
}

export interface CatalogSet {
  id: string;
  name: string;
  hours: SetHour[];
  blurb: string;
  anchors: CatalogAnchor[];
}

export interface CatalogCastMember {
  id: string;
  blurb: string;
}

export interface ShortCatalog {
  sets: CatalogSet[];
  cast: CatalogCastMember[];
  enums: {
    framing: readonly string[];
    side: readonly string[];
    height: readonly string[];
    move: readonly string[];
    transition: readonly string[];
    act: readonly string[];
    walkStyle: readonly string[];
  };
  limits: typeof LIMITS;
}

export const SET_BLURBS: Record<string, string> = {
  'pirate-deck': 'Wooden ship deck at sea with mast, barrel, bow, and stern',
  'town-street': 'Old cobbled street with bakery stoop, awning, bench, crates, and lanterns',
  'canyon-railway': 'Desert canyon station with platform, tracks, water tower, and signal post',
};

export const CAST_BLURBS: Record<string, string> = {
  captain: 'Navy coat, gold buttons, red sash, tricorn hat, big mustache',
  deckhand: 'Blue striped sailor shirt, yellow polka-dot bandana, bright smile',
  merchant: 'Olive tunic, cream apron, straw sun hat, mustache, warm smile',
  mechanic: 'Denim overalls over amber shirt, bandana, spiky hair, cheek smudge',
  detective: 'Camel trench coat, charcoal tricorn hat, calm half-lidded eyes',
  child: 'Smaller stature, yellow striped tee, red scarf, spiky chestnut hair',
  elder: 'Plum cardigan over cream tunic, teal sash, silver hair ponytail',
};

export function getCatalog(): ShortCatalog {
  const sets: CatalogSet[] = SET_LIST.map((s) => ({
    id: s.id,
    name: s.name,
    hours: [...s.hours],
    blurb: SET_BLURBS[s.id] ?? '',
    anchors: Object.values(s.anchors).map((a) => ({
      id: a.id,
      label: a.label,
      pos: [...a.pos] as V3,
    })),
  }));

  const cast: CatalogCastMember[] = CAST_LIST.map((c) => ({
    id: c.id,
    blurb: CAST_BLURBS[c.id] ?? '',
  }));

  return {
    sets,
    cast,
    enums: {
      framing: FRAMING,
      side: SIDE,
      height: HEIGHT,
      move: MOVE,
      transition: TRANSITION,
      act: ACT,
      walkStyle: WALK_STYLE,
    },
    limits: LIMITS,
  };
}

const TRAILING_STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'across',
  'at',
  'by',
  'for',
  'from',
  'in',
  'into',
  'of',
  'on',
  'onto',
  'or',
  'the',
  'to',
  'with',
]);

function compactClipLabel(blurb: string): string {
  const firstClause = blurb.split(/[.,(]/)[0]?.trim() ?? blurb;
  const words = firstClause.split(/\s+/);
  const picked: string[] = [];
  let len = 0;
  for (const w of words) {
    if (picked.length >= 3 || (picked.length >= 2 && len + w.length + 1 > 18)) break;
    picked.push(w.toLowerCase());
    len += (picked.length > 1 ? 1 : 0) + w.length;
  }
  while (picked.length > 1 && TRAILING_STOP_WORDS.has(picked[picked.length - 1])) {
    picked.pop();
  }
  return picked.join(' ');
}

export function renderCatalogText(catalog: ShortCatalog = getCatalog()): string {
  const setLines = catalog.sets.map((s) => {
    const anchors = s.anchors.map((a) => `${a.id} (${a.label})`).join(', ');
    return `- ${s.id} ["${s.name}", hours: ${s.hours.join('/')}]: ${s.blurb}. Anchors: ${anchors}`;
  });

  const castLines = catalog.cast.map((c) => `- ${c.id}: ${c.blurb}`);

  const storyClips = listStoryActClips();
  const expressive = storyClips
    .filter((c) => c.category === 'gesture' || c.category === 'reaction')
    .map((c) => `${c.id} (${compactClipLabel(c.blurb)})`)
    .join(', ');
  const body = storyClips
    .filter((c) => c.category === 'interaction' || c.category === 'posture' || c.category === 'fall')
    .map((c) => `${c.id} (${compactClipLabel(c.blurb)})`)
    .join(', ');
  const walkStyles = catalog.enums.walkStyle.join('|');

  return [
    'SETS:',
    ...setLines,
    '',
    'CAST:',
    ...castLines,
    '',
    `ENUMS: framing=${catalog.enums.framing.join('|')}; side=${catalog.enums.side.join('|')}; height=${catalog.enums.height.join('|')}; move=${catalog.enums.move.join('|')}; transition=${catalog.enums.transition.join('|')}; acts=${catalog.enums.act.join('|')}`,
    `ACTS EXPRESSIVE: ${expressive}`,
    `ACTS BODY: ${body}`,
    `walk can take "style": ${walkStyles}.`,
  ].join('\n');
}
