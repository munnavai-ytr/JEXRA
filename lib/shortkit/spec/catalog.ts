import { listStoryActClips } from '../library/animations/registry';
import { listFx } from '../library/fx/registry';
import { renderInsertCatalogText } from '../library/inserts/registry';
import { renderPropCatalogText } from '../library/props/registry';
import { CAST_LIST } from '../engine/cast/cast';
import { SET_LIST, listStoryWorlds } from '../engine/sets/registry';
import type { SetHour } from '../engine/sets/types';
import type { V3 } from '../engine/types';
import {
  ACT,
  FRAMING,
  FX_IDS,
  HEIGHT,
  INSERT_IDS,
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
    fx: readonly string[];
    insert: readonly string[];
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
  const builtinSets: CatalogSet[] = SET_LIST.map((s) => ({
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

  const storySets: CatalogSet[] = listStoryWorlds().map((w) => ({
    id: w.id,
    name: w.name,
    hours: [...w.hours],
    blurb: w.blurb,
    anchors: w.anchors.map((a) => ({
      id: a.id,
      label: a.label,
      pos: [...a.pos] as V3,
    })),
  }));

  const sets: CatalogSet[] = [...builtinSets, ...storySets];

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
      fx: FX_IDS,
      insert: INSERT_IDS,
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

export const CAMERA_NOTE_ITEMS: ReadonlyArray<readonly [string, string]> = [
  ['extreme', 'tight face reaction'],
  ['drone', 'high wide opener'],
  ['ots', 'over-shoulder convo (needs from)'],
  ['truckL/R', 'sideways slide'],
  ['craneUp/Down', 'rise/drop'],
  ['zoomIn/Out', 'lens tighten/widen'],
  ['dutch', 'tilted unease'],
  ['handheld', 'subtle raw sway'],
  ['orbit', 'wide sweep'],
  ['punch', 'fast snap-in'],
  ['dollyZoom', 'vertigo shock'],
];

function clip500(s: string): string {
  return s.length <= 500 ? s : `${s.slice(0, 497)}...`;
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
  const cameraNotes = clip500(
    `CAMERA NOTES: ${CAMERA_NOTE_ITEMS.map(([k, v]) => `${k} (${v})`).join(', ')}.`
  );
  const fxSummary = listFx()
    .map((f) => `${f.id} (${compactClipLabel(f.blurb)})`)
    .join(', ');
  const fxNotes = clip500(`FX NOTES: ${fxSummary}.`);
  const propCatalog = renderPropCatalogText();
  const insertCatalog = renderInsertCatalogText();
  const propRules =
    'PROP RULES: declare props in "props" ({id,prop,at|heldBy}); pickUp/holdUp/hitDown/pour/lookThrough/usePhone/climbLadder take prop instance id in "to"; throw takes target actor/anchor in "to"; drop takes nothing.';

  return [
    'SETS:',
    ...setLines,
    '',
    'CAST:',
    ...castLines,
    '',
    `ENUMS: framing=${catalog.enums.framing.join('|')}; side=${catalog.enums.side.join('|')}; height=${catalog.enums.height.join('|')}; move=${catalog.enums.move.join('|')}; transition=${catalog.enums.transition.join('|')}; acts=${catalog.enums.act.join('|')}; fx=${catalog.enums.fx.join('|')}; insert=${catalog.enums.insert.join('|')}`,
    `ACTS EXPRESSIVE: ${expressive}`,
    `ACTS BODY: ${body}`,
    `walk can take "style": ${walkStyles}.`,
    cameraNotes,
    fxNotes,
    `PROPS: ${propCatalog}`,
    `INSERTS: ${insertCatalog}`,
    propRules,
  ].join('\n');
}
