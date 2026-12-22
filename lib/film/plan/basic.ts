// Pure deterministic fallback director (offline, zero LLM) guaranteed valid for all 3 sets & 1-3 cast.
import { findSet } from '../../shortkit/engine/sets/registry.ts';
import { getCatalog } from '../../shortkit/spec/catalog.ts';
import type { ShortSpec, ShotSpec } from '../../shortkit/spec/schema.ts';
import type {
  CastSlot,
  FilmHour,
  FilmSetId,
  Lang,
  PlannedShot,
} from '../types.ts';

const FRAMING_CYCLE: readonly ShotSpec['framing'][] = ['wide', 'medium', 'close', 'extreme'];
const MOVE_CYCLE: readonly ShotSpec['move'][] = [
  'push',
  'arcL',
  'drift',
  'truckR',
  'craneUp',
  'zoomIn',
  'pull',
  'arcR',
];
const SIDE_CYCLE: readonly ShotSpec['side'][] = ['center', 'left', 'right'];

export function pickSpacedStartAnchors(
  setId: FilmSetId,
  count: number
): string[] {
  const catalog = getCatalog();
  const setMeta = catalog.sets.find((s) => s.id === setId);
  const resolvedSet = setMeta ? undefined : findSet(setId);
  const anchors = setMeta
    ? setMeta.anchors
    : resolvedSet
      ? Object.values(resolvedSet.anchors).map((a) => ({
          id: a.id,
          label: a.label,
          pos: a.pos,
        }))
      : catalog.sets[0].anchors;
  if (anchors.length === 0) return Array(count).fill('center');

  const chosen: typeof anchors = [];
  // Greedy selection guaranteeing pairwise XZ distance >= 1.0 m whenever possible
  for (const a of anchors) {
    if (chosen.length >= count) break;
    const farEnough = chosen.every(
      (c) => Math.hypot(a.pos[0] - c.pos[0], a.pos[2] - c.pos[2]) >= 1.0
    );
    if (farEnough) chosen.push(a);
  }
  // Fill any remaining slots with unused anchors if set is tight
  for (const a of anchors) {
    if (chosen.length >= count) break;
    if (!chosen.some((c) => c.id === a.id)) {
      chosen.push(a);
    }
  }
  return chosen.map((a) => a.id);
}

export function graphemeSlice(text: string, maxUnits: number): string {
  const cleaned = text.trim().replace(/\s+/g, ' ');
  if (cleaned.length <= maxUnits) return cleaned;
  // Use Intl.Segmenter when available so Bangla combining marks never tear
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let out = '';
    for (const part of seg.segment(cleaned)) {
      if (out.length + part.segment.length > maxUnits) break;
      out += part.segment;
    }
    return out.trim();
  }
  return Array.from(cleaned).slice(0, maxUnits).join('').slice(0, maxUnits).trim();
}

export interface BasicDirectInput {
  sceneId?: string;
  title?: string;
  skeleton: PlannedShot[];
  cast: CastSlot[];
  setId: FilmSetId;
  hour: FilmHour;
  language: Lang;
  seconds: number;
}

export function basicDirect(input: BasicDirectInput): ShortSpec {
  const { skeleton, cast, setId, hour, language, seconds } = input;
  const startAnchors = pickSpacedStartAnchors(setId, cast.length);
  const localByCharId = new Map<string, string>();
  for (const slot of cast) {
    if (slot.characterId) localByCharId.set(slot.characterId, slot.localId);
  }
  const primaryLocal = cast.find((c) => !c.extra)?.localId ?? cast[0]?.localId ?? 'a';
  const namedLocals = cast.filter((c) => !c.extra).map((c) => c.localId);

  let addedExpressiveAct = false;

  const shots: ShotSpec[] = skeleton.map((sh, idx) => {
    const framing = FRAMING_CYCLE[idx % FRAMING_CYCLE.length];
    const move = MOVE_CYCLE[idx % MOVE_CYCLE.length];
    const side = SIDE_CYCLE[idx % SIDE_CYCLE.length];
    const speakerLocal =
      sh.kind === 'dialogue' && sh.speakerId ? localByCharId.get(sh.speakerId) : undefined;

    let focus: string;
    if (speakerLocal) {
      focus = speakerLocal;
    } else if (idx % 3 === 2 && cast.length > 1) {
      focus = 'group';
    } else {
      focus = primaryLocal;
    }

    const acts: ShotSpec['acts'] = [];
    const isMiddleShot = idx > 0 && idx < skeleton.length - 1;
    const text = sh.text.trim();
    const hasExclaim = text.includes('!');
    const hasQuestion = text.includes('?');

    if (!addedExpressiveAct && isMiddleShot && (hasExclaim || hasQuestion)) {
      if (hasExclaim) {
        const reactor =
          (speakerLocal && namedLocals.find((id) => id !== speakerLocal)) || primaryLocal;
        acts.push({ actor: reactor, do: 'jumpBack', at: 0.12 });
      } else {
        const thinker = speakerLocal ?? primaryLocal;
        acts.push({ actor: thinker, do: 'thinking', at: 0.12 });
      }
      addedExpressiveAct = true;
    } else if (speakerLocal && namedLocals.length > 1) {
      // Add gentle look reaction for a non-speaking named actor during dialogue
      const listener = namedLocals.find((id) => id !== speakerLocal);
      if (listener) {
        acts.push({ actor: listener, do: 'look', to: speakerLocal, at: 0.1, span: 0.7 });
      }
    } else if (!speakerLocal && idx === skeleton.length - 1 && acts.length === 0) {
      acts.push({ actor: primaryLocal, do: 'nod', at: 0.15, span: 0.6 });
    }

    const lineText = speakerLocal ? graphemeSlice(sh.text, 80) : '';
    const line: ShotSpec['line'] =
      speakerLocal && lineText.length > 0
        ? { actor: speakerLocal, text: lineText, at: 0.04 }
        : undefined;

    return {
      seconds: sh.seconds,
      framing,
      focus,
      side,
      height: 'eye',
      move,
      transition: 'cut',
      acts,
      ...(line ? { line } : {}),
    };
  });

  const safeTitle = graphemeSlice(input.title || `Scene ${input.sceneId || '1'}`, 60) || 'Scene';

  return {
    version: 1,
    title: safeTitle,
    language,
    setId,
    hour,
    seconds,
    cast: cast.map((slot, idx) => ({
      id: slot.localId,
      castId: slot.castId,
      start: startAnchors[idx] ?? startAnchors[0] ?? 'center',
    })),
    shots,
  };
}
