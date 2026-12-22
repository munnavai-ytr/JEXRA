import { getProp } from '../library/props/registry';
import type { PropDef } from '../library/props/types';
import type { V3 } from '../engine/types';
import type { ActSpec } from './schema';

export type PropHand = 'R' | 'L' | 'both';

export type PropSegment =
  | { f0: number; f1: number; kind: 'placed'; pos: V3; yaw: number; scale: number }
  | { f0: number; f1: number; kind: 'held'; actor: string; hand: PropHand; scale: number }
  | {
      f0: number;
      f1: number;
      kind: 'flying';
      from: V3;
      to: V3;
      apex: number;
      yaw: number;
      scale: number;
    }
  | { f0: number; f1: number; kind: 'landed'; pos: V3; yaw: number; scale: number };

export interface PropTimeline {
  id: string;
  prop: string;
  scale: number;
  segments: PropSegment[];
}

export interface SetSceneProp {
  id: string;
  def: PropDef;
  state: (F: number) => {
    visible: boolean;
    pos: V3;
    yaw: number;
    tilt?: number;
    scale?: number;
  };
}

export const PROP_REF_ACTS = new Set<ActSpec['do']>([
  'pickUp',
  'holdUp',
  'hitDown',
  'pour',
  'lookThrough',
  'usePhone',
  'climbLadder',
]);

export const HELD_REQUIRED_ACTS = new Set<ActSpec['do']>([
  'holdUp',
  'hitDown',
  'pour',
  'lookThrough',
  'usePhone',
]);

export const ALL_PROP_ACTS = new Set<ActSpec['do']>([
  'pickUp',
  'holdUp',
  'throw',
  'hitDown',
  'pour',
  'lookThrough',
  'usePhone',
  'climbLadder',
  'drop',
]);

export function defaultHandForProp(
  def: PropDef | undefined,
  preferred?: 'R' | 'L'
): PropHand {
  if (def?.grip?.mode === 'two') return 'both';
  return preferred ?? 'R';
}

export function propMatchesAct(def: PropDef | undefined, actDo: ActSpec['do']): boolean {
  if (!def) return true;
  switch (actDo) {
    case 'hitDown':
      return def.hint === 'hammer' || def.tags.includes('tool');
    case 'usePhone':
      return def.hint === 'phone';
    case 'pour':
      return (
        def.hint === 'bucket' ||
        def.hint === 'pot' ||
        def.id === 'bottle' ||
        def.id === 'cup' ||
        def.tags.includes('pour')
      );
    case 'lookThrough':
      return def.hint === 'binoculars';
    case 'climbLadder':
      return def.hint === 'ladder';
    default:
      return true;
  }
}

export interface EvalPropState {
  visible: boolean;
  pos: V3;
  yaw: number;
  tilt?: number;
  scale?: number;
}

/**
 * Pure deterministic evaluator of a prop's free-world transform at frame `F` (in D units).
 * Returns `visible: false` while held by an actor (rendered attached to the actor's hand instead).
 */
export function evalPropTimeline(tl: PropTimeline, F: number): EvalPropState {
  const f = Number.isFinite(F) ? F : 0;
  const segs = tl.segments;
  if (segs.length === 0) {
    return { visible: false, pos: [0, 0, 0], yaw: 0, scale: tl.scale };
  }

  let seg: PropSegment = segs[segs.length - 1];
  if (f < segs[0].f0) {
    seg = segs[0];
  } else {
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (f >= s.f0 && f < s.f1) {
        seg = s;
        break;
      }
    }
  }

  if (seg.kind === 'held') {
    return { visible: false, pos: [0, 0, 0], yaw: 0, scale: seg.scale };
  }
  if (seg.kind === 'placed' || seg.kind === 'landed') {
    return { visible: true, pos: seg.pos, yaw: seg.yaw, scale: seg.scale };
  }
  // Ballistic arc for flying / dropping
  const span = Math.max(1, seg.f1 - seg.f0);
  const u = Math.min(1, Math.max(0, (f - seg.f0) / span));
  const x = seg.from[0] + (seg.to[0] - seg.from[0]) * u;
  const z = seg.from[2] + (seg.to[2] - seg.from[2]) * u;
  const yBase = seg.from[1] + (seg.to[1] - seg.from[1]) * u;
  const y = yBase + 4 * seg.apex * u * (1 - u);
  const distXZ = Math.hypot(seg.to[0] - seg.from[0], seg.to[2] - seg.from[2]);
  const tilt = distXZ > 0.05 ? u * Math.PI * 1.5 : 0;
  return { visible: true, pos: [x, y, z], yaw: seg.yaw, tilt, scale: seg.scale };
}

/**
 * Pure helper: finds a prop's approximate D-unit world position at frame `F`
 * (using the provided `actorPosD` lookup when held).
 */
export function propWorldPosDAt(
  tl: PropTimeline,
  F: number,
  actorPosD: (actorId: string, frame: number) => V3
): V3 {
  const f = Number.isFinite(F) ? F : 0;
  for (let i = 0; i < tl.segments.length; i++) {
    const s = tl.segments[i];
    if (f >= s.f0 && f < s.f1) {
      if (s.kind === 'held') {
        const p = actorPosD(s.actor, f);
        return [p[0], p[1] + 1.2, p[2]];
      }
      if (s.kind === 'placed' || s.kind === 'landed') return s.pos;
      const ev = evalPropTimeline(tl, f);
      return ev.pos;
    }
  }
  const last = tl.segments[tl.segments.length - 1];
  if (!last) return [0, 0, 0];
  if (last.kind === 'held') {
    const p = actorPosD(last.actor, f);
    return [p[0], p[1] + 1.2, p[2]];
  }
  if (last.kind === 'placed' || last.kind === 'landed') return last.pos;
  return last.to;
}

/** Builds `SetSceneProp[]` from compiled `PropTimeline[]` for `createSetScene`. */
export function buildSetSceneProps(
  timelines: PropTimeline[] | undefined
): SetSceneProp[] | undefined {
  if (!timelines || timelines.length === 0) return undefined;
  const out: SetSceneProp[] = [];
  for (const tl of timelines.slice(0, 4)) {
    const def = getProp(tl.prop);
    if (!def) continue;
    out.push({
      id: tl.id,
      def,
      state: (F: number) => evalPropTimeline(tl, F),
    });
  }
  return out.length > 0 ? out : undefined;
}
