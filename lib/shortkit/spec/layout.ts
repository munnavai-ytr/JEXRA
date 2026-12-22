import { findSet } from '../engine/sets/registry';
import type { V3 } from '../engine/types';
import type { SpecIssue } from './issues';
import type { ActSpec, ShortSpec } from './schema';

export const MIN_ACTOR_SEP_M = 0.95;
const MAX_SHIFT_FROM_ANCHOR_M = 1.2;
const PASS_THROUGH_DIST_M = 0.6;

export interface ShotFrameSpan {
  index: number;
  f0: number;
  f1: number; // exclusive end for this shot (next shot f0 or totalFrames)
}

export interface ResolvedWalk {
  actor: string;
  f0: number;
  f1: number;
  from: V3;
  to: V3;
  requestedTo: V3;
}

export interface ActorLayout {
  start: Map<string, V3>; // separated start positions
  walks: Map<string, ResolvedWalk[]>; // with adjusted destinations
  issues: SpecIssue[]; // 'fixed' / 'warning' notes
  posAt(actorId: string, frame: number): V3;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function distXZ(a: V3, b: V3): number {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

function minDistToOthers(pos: V3, others: V3[]): number {
  let minD = Infinity;
  for (const o of others) {
    const d = distXZ(pos, o);
    if (d < minD) minD = d;
  }
  return minD;
}

function evalActorFromList(startPos: V3, list: ResolvedWalk[], frame: number): V3 {
  let pos: V3 = [startPos[0], startPos[1], startPos[2]];
  for (const w of list) {
    if (frame < w.f0) break;
    if (frame >= w.f1) {
      pos = [w.to[0], w.to[1], w.to[2]];
    } else {
      const u = clamp((frame - w.f0) / Math.max(1, w.f1 - w.f0), 0, 1);
      pos = [
        w.from[0] + (w.to[0] - w.from[0]) * u,
        w.from[1] + (w.to[1] - w.from[1]) * u,
        w.from[2] + (w.to[2] - w.from[2]) * u,
      ];
    }
  }
  return pos;
}

function generateShiftCandidates(requestedTo: V3, others: V3[]): V3[] {
  // Primary: x-axis ±0.5, ±0.8, ±1.1, then z-axis ±0.4 (preferring the side away from nearest other)
  let nearest: V3 | null = null;
  let nearestD = Infinity;
  for (const o of others) {
    const d = distXZ(requestedTo, o);
    if (d < nearestD) {
      nearestD = d;
      nearest = o;
    }
  }
  const awaySignX = nearest && requestedTo[0] < nearest[0] ? -1 : 1;
  const awaySignZ = nearest && requestedTo[2] < nearest[2] ? -1 : 1;

  const offsets: Array<[number, number]> = [];
  for (const mag of [0.5, 0.8, 1.1]) {
    offsets.push([awaySignX * mag, 0]);
    offsets.push([-awaySignX * mag, 0]);
  }
  offsets.push([0, awaySignZ * 0.4]);
  offsets.push([0, -awaySignZ * 0.4]);

  // Secondary diagonals still capped at MAX_SHIFT_FROM_ANCHOR_M (handles 3 actors on one anchor)
  for (const dz of [awaySignZ * 0.4, -awaySignZ * 0.4]) {
    for (const mag of [0.5, 0.8, 1.1]) {
      offsets.push([awaySignX * mag, dz]);
      offsets.push([-awaySignX * mag, dz]);
    }
  }
  for (const mag of [0.75, 1.0, 1.18]) {
    offsets.push([0, awaySignZ * mag]);
    offsets.push([0, -awaySignZ * mag]);
  }

  const out: V3[] = [];
  const seen = new Set<string>();
  for (const [dx, dz] of offsets) {
    if (Math.hypot(dx, dz) > MAX_SHIFT_FROM_ANCHOR_M + 1e-6) continue;
    const x = round3(requestedTo[0] + dx);
    const z = round3(requestedTo[2] + dz);
    const key = `${x},${z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([x, requestedTo[1], z]);
  }
  return out;
}

export function resolveActorLayout(
  spec: ShortSpec,
  shotSpans: ShotFrameSpan[]
): ActorLayout {
  const setDef = findSet(spec.setId);
  const anchors = setDef?.anchors ?? {};
  const issues: SpecIssue[] = [];

  // 1. Start spread for actors sharing a start anchor
  const start = new Map<string, V3>();
  const anchorBuckets = new Map<string, string[]>();
  for (const c of spec.cast) {
    const list = anchorBuckets.get(c.start) ?? [];
    list.push(c.id);
    anchorBuckets.set(c.start, list);
  }

  for (const [anchorId, ids] of anchorBuckets.entries()) {
    const base = anchors[anchorId]?.pos ?? ([0, 0, 0] as V3);
    if (ids.length === 1) {
      start.set(ids[0], [base[0], base[1], base[2]]);
    } else {
      for (let idx = 0; idx < ids.length; idx++) {
        const offset = round3((idx - (ids.length - 1) / 2) * MIN_ACTOR_SEP_M);
        start.set(ids[idx], [round3(base[0] + offset), base[1], base[2]]);
      }
      issues.push({
        code: 'ACTORS_SPREAD',
        severity: 'fixed',
        path: 'cast',
        message: `Spread ${ids.length} actors sharing start anchor "${anchorId}" by ${MIN_ACTOR_SEP_M} m spacing on x.`,
      });
    }
  }

  // Also separate actors starting on different anchors that are < MIN_ACTOR_SEP_M apart
  const castIds = spec.cast.map((c) => c.id);
  for (let i = 0; i < castIds.length; i++) {
    for (let j = i + 1; j < castIds.length; j++) {
      const aId = castIds[i];
      const bId = castIds[j];
      const aPos = start.get(aId)!;
      const bPos = start.get(bId)!;
      const d = distXZ(aPos, bPos);
      if (d < MIN_ACTOR_SEP_M - 1e-4) {
        const dx = bPos[0] - aPos[0];
        const dz = bPos[2] - aPos[2];
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        const push = (MIN_ACTOR_SEP_M - d) * 0.5 + 0.01;
        const newA: V3 = [round3(aPos[0] - nx * push), aPos[1], round3(aPos[2] - nz * push)];
        const newB: V3 = [round3(bPos[0] + nx * push), bPos[1], round3(bPos[2] + nz * push)];
        start.set(aId, newA);
        start.set(bId, newB);
        issues.push({
          code: 'ACTORS_SEPARATED',
          severity: 'fixed',
          path: 'cast',
          message: `Separated starting actors "${aId}" and "${bId}" to maintain >= ${MIN_ACTOR_SEP_M} m clearance.`,
        });
      }
    }
  }

  // 2. Collect all walks and process ordered by f1
  interface PendingWalk {
    order: number;
    actor: string;
    anchorId: string;
    shotIdx: number;
    actIdx: number;
    f0: number;
    f1: number;
    requestedTo: V3;
  }

  const pending: PendingWalk[] = [];
  let order = 0;
  for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
    const shot = spec.shots[sIdx];
    const span = shotSpans[sIdx];
    if (!span) continue;
    const len = Math.max(1, span.f1 - span.f0);
    for (let aIdx = 0; aIdx < shot.acts.length; aIdx++) {
      const act = shot.acts[aIdx] as ActSpec;
      if (act.do === 'walk' && act.to && anchors[act.to]) {
        const at = act.at ?? 0;
        const wSpan = act.span ?? 0.9;
        const f0 = span.f0 + Math.round(at * len);
        const f1 = Math.max(f0 + 1, span.f0 + Math.round(Math.min(1, at + wSpan) * len));
        const p = anchors[act.to].pos;
        pending.push({
          order: order++,
          actor: act.actor,
          anchorId: act.to,
          shotIdx: sIdx,
          actIdx: aIdx,
          f0,
          f1,
          requestedTo: [p[0], p[1], p[2]],
        });
      }
    }
  }

  pending.sort((a, b) => a.f1 - b.f1 || a.f0 - b.f0 || a.order - b.order);

  const walks = new Map<string, ResolvedWalk[]>();
  for (const id of castIds) {
    walks.set(id, []);
  }

  const getSortedWalks = (id: string) =>
    [...(walks.get(id) ?? [])].sort((a, b) => a.f0 - b.f0);

  for (const pw of pending) {
    const otherPositions: V3[] = [];
    const closeActorIds: string[] = [];

    for (const otherId of castIds) {
      if (otherId === pw.actor) continue;
      const otherStart = start.get(otherId) ?? ([0, 0, 0] as V3);
      const otherList = getSortedWalks(otherId);
      const otherPos = evalActorFromList(otherStart, otherList, pw.f1);
      otherPositions.push(otherPos);
      if (distXZ(pw.requestedTo, otherPos) < MIN_ACTOR_SEP_M - 1e-4) {
        closeActorIds.push(otherId);
      }
    }

    let chosen: V3 = [pw.requestedTo[0], pw.requestedTo[1], pw.requestedTo[2]];
    const reqMinDist = minDistToOthers(pw.requestedTo, otherPositions);

    if (reqMinDist < MIN_ACTOR_SEP_M - 1e-4) {
      const candidates = generateShiftCandidates(pw.requestedTo, otherPositions);
      let bestCand = chosen;
      let bestMin = reqMinDist;
      let foundClean = false;

      for (const cand of candidates) {
        const d = minDistToOthers(cand, otherPositions);
        if (d >= MIN_ACTOR_SEP_M - 1e-4) {
          bestCand = cand;
          bestMin = d;
          foundClean = true;
          break;
        }
        if (d > bestMin) {
          bestCand = cand;
          bestMin = d;
        }
      }

      chosen = bestCand;
      const shiftM = distXZ(pw.requestedTo, chosen);
      if (foundClean) {
        issues.push({
          code: 'ACTORS_SEPARATED',
          severity: 'fixed',
          path: `shots[${pw.shotIdx}].acts[${pw.actIdx}]`,
          message: `Shifted "${pw.actor}" at "${pw.anchorId}" by ${shiftM.toFixed(2)} m to stay >= ${MIN_ACTOR_SEP_M} m from ${closeActorIds.join(', ')}.`,
        });
      } else {
        issues.push({
          code: 'ACTORS_CROWDED',
          severity: 'warning',
          path: `shots[${pw.shotIdx}].acts[${pw.actIdx}]`,
          message: `Actors (${pw.actor}, ${closeActorIds.join(', ')}) remain ${bestMin.toFixed(2)} m apart near "${pw.anchorId}" within ${MAX_SHIFT_FROM_ANCHOR_M} m cap.`,
          hint: 'Assign different walk destination anchors at least 1 m apart.',
        });
      }
    }

    const list = walks.get(pw.actor) ?? [];
    list.push({
      actor: pw.actor,
      f0: pw.f0,
      f1: pw.f1,
      from: [0, 0, 0], // rebuilt sequentially below
      to: chosen,
      requestedTo: pw.requestedTo,
    });
    walks.set(pw.actor, list);
  }

  // Sort walks per actor chronologically and chain from -> to cleanly without teleports
  for (const id of castIds) {
    const sorted = getSortedWalks(id);
    let cur = start.get(id) ?? ([0, 0, 0] as V3);
    for (const w of sorted) {
      w.from = [cur[0], cur[1], cur[2]];
      cur = w.to;
    }
    walks.set(id, sorted);
  }

  const posAt = (actorId: string, frame: number): V3 => {
    const startPos = start.get(actorId) ?? ([0, 0, 0] as V3);
    const list = walks.get(actorId) ?? [];
    return evalActorFromList(startPos, list, frame);
  };

  // 3. Pass-through check across every frame
  const totalFrames = Math.max(
    Math.round(spec.seconds * 30),
    ...shotSpans.map((s) => s.f1)
  );
  for (let i = 0; i < castIds.length; i++) {
    for (let j = i + 1; j < castIds.length; j++) {
      const aId = castIds[i];
      const bId = castIds[j];
      let minD = Infinity;
      let firstFrame = -1;
      for (let f = 0; f < totalFrames; f++) {
        const d = distXZ(posAt(aId, f), posAt(bId, f));
        if (d < PASS_THROUGH_DIST_M && firstFrame < 0) {
          firstFrame = f;
        }
        if (d < minD) minD = d;
      }
      if (firstFrame >= 0) {
        issues.push({
          code: 'ACTORS_PASS_THROUGH',
          severity: 'warning',
          path: 'shots',
          message: `Actors "${aId}" and "${bId}" pass within ${minD.toFixed(2)} m (starting at frame ${firstFrame}).`,
          hint: 'Stagger walks or choose non-crossing anchors.',
        });
      }
    }
  }

  return { start, walks, issues, posAt };
}
