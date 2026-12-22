import { getAnimClip } from '../library/animations/registry';
import { INSERT_LIMITS } from '../library/inserts/types';
import { getProp } from '../library/props/registry';
import { SET_LIST, SETS } from '../engine/sets/registry';
import type { SpecIssue } from './issues';
import {
  HELD_REQUIRED_ACTS,
  defaultHandForProp,
  type PropHand,
} from './propTimeline';
import { LIMITS, type ActSpec, type InsertRef, type ShortSpec, type ShotSpec } from './schema';

const WALK_SPEED_LIMIT_M_PER_S = 1.8;

const CLASSIC_DEFAULTS_BY_ACT: Partial<
  Record<ActSpec['do'], { at: number; span: number; side?: 'R' }>
> = {
  walk: { at: 0, span: 0.9 },
  turn: { at: 0, span: 0.25 },
  point: { at: 0.1, span: 0.7, side: 'R' },
  look: { at: 0.1, span: 0.7 },
  wave: { at: 0.1, span: 0.7, side: 'R' },
  nod: { at: 0.1, span: 0.7 },
  shakeHead: { at: 0.1, span: 0.7 },
  carry: { at: 0.1, span: 0.7, side: 'R' },
};

function getActDefaults(
  actDo: ActSpec['do'],
  shotSeconds: number
): { at: number; span: number; side?: 'R' } {
  const classic = CLASSIC_DEFAULTS_BY_ACT[actDo];
  if (classic) return classic;
  const clip = getAnimClip(actDo);
  const clipSec = clip ? clip.frames / 30 : 1.0;
  const span = Math.min(1, Math.max(0.1, round3(clipSec / Math.max(0.1, shotSeconds))));
  return { at: 0.05, span };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function cloneSpec(spec: ShortSpec): ShortSpec {
  return {
    ...spec,
    cast: spec.cast.map((c) => ({ ...c })),
    ...(spec.props ? { props: spec.props.map((p) => ({ ...p })) } : {}),
    shots: spec.shots.map((s) => ({
      ...s,
      acts: s.acts.map((a) => ({ ...a })),
      line: s.line ? { ...s.line } : undefined,
      ...(s.fx ? { fx: s.fx.map((f) => ({ ...f })) } : {}),
      ...(s.insert
        ? {
            insert: s.insert.map((ins) => ({
              ...ins,
              ...(ins.lines ? { lines: [...ins.lines] } : {}),
              ...(ins.nodes ? { nodes: [...ins.nodes] } : {}),
              ...(ins.value ? { value: { ...ins.value } } : {}),
            })),
          }
        : {}),
    })),
  };
}

export function normalizeSpec(input: ShortSpec): { spec: ShortSpec; fixed: SpecIssue[] } {
  const spec = cloneSpec(input);
  const fixed: SpecIssue[] = [];

  // 1. Round each shot.seconds to 0.1s
  for (let i = 0; i < spec.shots.length; i++) {
    spec.shots[i].seconds = round1(spec.shots[i].seconds);
  }

  // 2. If sum differs from spec.seconds by <= 0.5s, adjust last shot cleanly
  if (spec.shots.length > 0) {
    const sum = round1(spec.shots.reduce((acc, s) => acc + s.seconds, 0));
    const diff = round1(spec.seconds - sum);
    if (diff !== 0 && Math.abs(diff) <= 0.5) {
      const lastIdx = spec.shots.length - 1;
      const oldSec = spec.shots[lastIdx].seconds;
      const candidate = round1(oldSec + diff);
      if (candidate >= 0.5) {
        spec.shots[lastIdx].seconds = candidate;
        fixed.push({
          code: 'SECONDS_ADJUSTED',
          severity: 'fixed',
          path: `shots[${lastIdx}].seconds`,
          message: `Adjusted last shot duration from ${oldSec}s to ${candidate}s to match ${spec.seconds}s total.`,
        });
      }
    }
  }

  // Lookup anchors for walk-stretch tracking
  const knownSet = SETS[spec.setId] ?? SET_LIST.find((s) => s.id === spec.setId);
  const anchors = knownSet?.anchors ?? {};
  const actorPosXZ = new Map<string, readonly [number, number]>();
  for (const c of spec.cast) {
    const startAnchor = anchors[c.start];
    if (startAnchor) {
      actorPosXZ.set(c.id, [startAnchor.pos[0], startAnchor.pos[2]]);
    }
  }

  // 3. Fill defaults, clamp at/span, stretch walk spans if slightly fast, clean lines
  for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
    const shot: ShotSpec = spec.shots[sIdx];

    if (shot.line) {
      shot.line.text = shot.line.text.trim().replace(/\s+/g, ' ');
      if (shot.line.at === undefined) {
        shot.line.at = 0.08;
      }
    }

    for (let aIdx = 0; aIdx < shot.acts.length; aIdx++) {
      const act = shot.acts[aIdx];
      const def = getActDefaults(act.do, shot.seconds);
      const actPath = `shots[${sIdx}].acts[${aIdx}]`;

      let at = act.at ?? def.at;
      let span = act.span ?? def.span;

      if (def.side && act.side === undefined) {
        act.side = def.side;
      }

      const clampedAt = Math.min(0.9, Math.max(0, at));
      const maxSpan = Math.max(0.1, round3(1 - clampedAt));
      const clampedSpan = Math.min(maxSpan, Math.max(0.1, span));

      if (Math.abs(clampedAt - at) > 1e-6 || Math.abs(clampedSpan - span) > 1e-6) {
        fixed.push({
          code: 'ACT_CLAMPED',
          severity: 'fixed',
          path: actPath,
          message: `Clamped act timing (at=${round3(clampedAt)}, span=${round3(clampedSpan)}) inside [0, 1].`,
        });
      }

      at = round3(clampedAt);
      span = round3(clampedSpan);

      if (act.do === 'walk' && act.to && anchors[act.to]) {
        const dest = anchors[act.to].pos;
        const from = actorPosXZ.get(act.actor);
        if (from) {
          const dist = Math.hypot(dest[0] - from[0], dest[2] - from[1]);
          const walkSec = Math.max(0.05, shot.seconds * span);
          const speed = dist / walkSec;
          if (speed > WALK_SPEED_LIMIT_M_PER_S && maxSpan > span) {
            const neededSpan = Math.min(maxSpan, Math.max(span, round3(dist / (shot.seconds * WALK_SPEED_LIMIT_M_PER_S) + 0.02)));
            if (neededSpan > span) {
              span = neededSpan;
              fixed.push({
                code: 'WALK_STRETCHED',
                severity: 'fixed',
                path: `${actPath}.span`,
                message: `Stretched walk span to ${span} so actor stays within ${WALK_SPEED_LIMIT_M_PER_S} m/s.`,
              });
            }
          }
        }
        actorPosXZ.set(act.actor, [dest[0], dest[2]]);
      }

      act.at = at;
      act.span = span;
    }
  }

  // 3a. Deterministic prop state machine auto-fixes
  if (spec.props && spec.props.length > 0) {
    type PState =
      | { kind: 'placed'; anchor: string }
      | { kind: 'held'; actor: string; hand: PropHand }
      | { kind: 'landed' };
    const propStates = new Map<string, PState>();
    const propDefs = new Map<string, ReturnType<typeof getProp>>();
    const propPreferredHand = new Map<string, 'R' | 'L' | undefined>();
    const actorIds = new Set(spec.cast.map((c) => c.id));

    for (const pr of spec.props) {
      const def = getProp(pr.prop);
      propDefs.set(pr.id, def);
      propPreferredHand.set(pr.id, pr.hand);
      if (pr.heldBy && !pr.at) {
        propStates.set(pr.id, {
          kind: 'held',
          actor: pr.heldBy,
          hand: defaultHandForProp(def, pr.hand),
        });
      } else {
        propStates.set(pr.id, { kind: 'placed', anchor: pr.at ?? '' });
      }
    }

    const findHeldBy = (actor: string, handFilter?: PropHand): string | undefined => {
      for (const [pid, st] of propStates.entries()) {
        if (st.kind !== 'held' || st.actor !== actor) continue;
        if (!handFilter || handFilter === 'both' || st.hand === 'both' || st.hand === handFilter) {
          return pid;
        }
      }
      return undefined;
    };

    for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
      const shot = spec.shots[sIdx];
      const nextActs: ActSpec[] = [];
      const implicitDrops: ActSpec[] = [];

      // Process in chronological order while preserving output order via indices
      const ordered = shot.acts.map((act, idx) => ({ act, idx })).sort((a, b) => (a.act.at ?? 0) - (b.act.at ?? 0));
      const dropped = new Set<number>();

      for (const { act, idx } of ordered) {
        const actPath = `shots[${sIdx}].acts[${idx}]`;
        if (act.do === 'pickUp') {
          const refId = act.to;
          if (!refId || !propStates.has(refId)) continue; // validate reports UNKNOWN_PROP_REF
          const st = propStates.get(refId)!;
          if (st.kind === 'held') {
            dropped.add(idx);
            fixed.push({
              code: 'PROP_NOT_AVAILABLE',
              severity: 'fixed',
              path: actPath,
              message: `Removed pickUp of "${refId}" because it is already held.`,
            });
            continue;
          }
          const wantHand = defaultHandForProp(propDefs.get(refId), act.side ?? propPreferredHand.get(refId));
          const existing = findHeldBy(act.actor, wantHand);
          if (existing) {
            propStates.set(existing, { kind: 'landed' });
            implicitDrops.push({ actor: act.actor, do: 'drop', at: 0, span: 0.12 });
            fixed.push({
              code: 'PROP_IMPLICIT_DROP',
              severity: 'fixed',
              path: actPath,
              message: `Inserted implicit drop of "${existing}" before "${act.actor}" picks up "${refId}".`,
            });
          }
          propStates.set(refId, { kind: 'held', actor: act.actor, hand: wantHand });
        } else if (HELD_REQUIRED_ACTS.has(act.do)) {
          const refId = act.to;
          if (!refId || !propStates.has(refId)) continue; // validate reports UNKNOWN_PROP_REF
          const st = propStates.get(refId)!;
          if (st.kind === 'held' && st.actor !== act.actor) {
            dropped.add(idx);
            fixed.push({
              code: 'PROP_NOT_AVAILABLE',
              severity: 'fixed',
              path: actPath,
              message: `Removed "${act.do}" of "${refId}" because it is held by "${st.actor}".`,
            });
            continue;
          }
          if (st.kind !== 'held') {
            const wantHand = defaultHandForProp(propDefs.get(refId), act.side ?? propPreferredHand.get(refId));
            propStates.set(refId, { kind: 'held', actor: act.actor, hand: wantHand });
            fixed.push({
              code: 'PROP_AUTOHELD',
              severity: 'fixed',
              path: actPath,
              message: `Marked "${refId}" as held by "${act.actor}" from the start of shot ${sIdx} for "${act.do}".`,
            });
          }
        } else if (act.do === 'throw') {
          const heldId = findHeldBy(act.actor);
          if (!heldId) {
            dropped.add(idx);
            fixed.push({
              code: 'THROW_NOTHING',
              severity: 'fixed',
              path: actPath,
              message: `Removed throw by "${act.actor}" because no prop is held.`,
            });
            continue;
          }
          if (!act.to || (!actorIds.has(act.to) && !anchors[act.to])) {
            const otherActor = spec.cast.find((c) => c.id !== act.actor)?.id;
            const firstAnchor = Object.keys(anchors)[0];
            const fallbackTarget = otherActor ?? firstAnchor;
            if (fallbackTarget) {
              act.to = fallbackTarget;
              fixed.push({
                code: 'THROW_AUTOTARGET',
                severity: 'fixed',
                path: `${actPath}.to`,
                message: `Set throw target to "${fallbackTarget}".`,
              });
            }
          }
          propStates.set(heldId, { kind: 'landed' });
        } else if (act.do === 'drop') {
          const heldId = findHeldBy(act.actor);
          if (heldId) {
            propStates.set(heldId, { kind: 'landed' });
          }
        }
      }

      for (const dr of implicitDrops) {
        if (nextActs.length < LIMITS.maxActsPerShot) nextActs.push(dr);
      }
      for (let i = 0; i < shot.acts.length; i++) {
        if (!dropped.has(i)) nextActs.push(shot.acts[i]);
      }
      shot.acts = nextActs;
    }
  } else {
    // No props declared in spec: auto-fix any throw acts cleanly
    for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
      const shot = spec.shots[sIdx];
      const kept: ActSpec[] = [];
      for (let aIdx = 0; aIdx < shot.acts.length; aIdx++) {
        const act = shot.acts[aIdx];
        if (act.do === 'throw') {
          fixed.push({
            code: 'THROW_NOTHING',
            severity: 'fixed',
            path: `shots[${sIdx}].acts[${aIdx}]`,
            message: `Removed throw by "${act.actor}" because no props are defined.`,
          });
          continue;
        }
        kept.push(act);
      }
      shot.acts = kept;
    }
  }

  // 3a-ii. Auto-fix explainer inserts (drop missing required fields, trim text, cap LIMITS.maxInserts)
  let totalInserts = 0;
  for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
    const shot = spec.shots[sIdx];
    if (!shot.insert || shot.insert.length === 0) continue;
    const kept: InsertRef[] = [];
    for (let iIdx = 0; iIdx < shot.insert.length; iIdx++) {
      const ins = shot.insert[iIdx];
      const iPath = `shots[${sIdx}].insert[${iIdx}]`;
      if (totalInserts >= LIMITS.maxInserts) {
        fixed.push({
          code: 'INSERT_LIMIT',
          severity: 'fixed',
          path: iPath,
          message: `Dropped extra insert "${ins.id}" (max ${LIMITS.maxInserts} per video).`,
        });
        continue;
      }

      // Trim text limits
      if (ins.text !== undefined) {
        const trimmed = ins.text.trim();
        if (trimmed.length > INSERT_LIMITS.text) {
          ins.text = trimmed.slice(0, INSERT_LIMITS.text);
          fixed.push({
            code: 'INSERT_TRIMMED',
            severity: 'fixed',
            path: `${iPath}.text`,
            message: `Trimmed insert text to ${INSERT_LIMITS.text} characters.`,
          });
        } else {
          ins.text = trimmed;
        }
      }
      if (ins.lines !== undefined) {
        const nextLines = ins.lines
          .slice(0, INSERT_LIMITS.maxLines)
          .map((l) => l.trim().slice(0, INSERT_LIMITS.line))
          .filter(Boolean);
        if (
          nextLines.length !== ins.lines.length ||
          nextLines.some((l, i) => l !== ins.lines![i])
        ) {
          ins.lines = nextLines;
          fixed.push({
            code: 'INSERT_TRIMMED',
            severity: 'fixed',
            path: `${iPath}.lines`,
            message: `Trimmed insert lines to max ${INSERT_LIMITS.maxLines} × ${INSERT_LIMITS.line} chars.`,
          });
        }
      }
      if (ins.nodes !== undefined) {
        const nextNodes = ins.nodes
          .slice(0, INSERT_LIMITS.maxNodes)
          .map((n) => n.trim().slice(0, INSERT_LIMITS.node))
          .filter(Boolean);
        if (
          nextNodes.length !== ins.nodes.length ||
          nextNodes.some((n, i) => n !== ins.nodes![i])
        ) {
          ins.nodes = nextNodes;
          fixed.push({
            code: 'INSERT_TRIMMED',
            severity: 'fixed',
            path: `${iPath}.nodes`,
            message: `Trimmed insert nodes to max ${INSERT_LIMITS.maxNodes} × ${INSERT_LIMITS.node} chars.`,
          });
        }
      }

      // Validate required fields per kind
      let invalid = false;
      switch (ins.id) {
        case 'label':
          invalid = !ins.text || !ins.on;
          break;
        case 'arrow':
          invalid = !ins.on;
          break;
        case 'counter':
          invalid = !ins.value;
          break;
        case 'bar':
          invalid = !ins.value;
          if (ins.value) {
            ins.value.from = Math.min(100, Math.max(0, ins.value.from));
            ins.value.to = Math.min(100, Math.max(0, ins.value.to));
          }
          break;
        case 'board':
        case 'stamp':
        case 'sign':
          invalid = !ins.text;
          break;
        case 'flow':
          invalid = !ins.nodes || ins.nodes.length < 2 || ins.nodes.length > 4;
          break;
      }
      if (invalid) {
        fixed.push({
          code: 'INSERT_DROPPED_INVALID',
          severity: 'fixed',
          path: iPath,
          message: `Dropped "${ins.id}" insert because required fields were missing.`,
        });
        continue;
      }

      kept.push(ins);
      totalInserts++;
    }
    shot.insert = kept.length > 0 ? kept : undefined;
  }

  // 3b. Auto-fix invalid "ots" shots to "medium"
  for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
    const shot = spec.shots[sIdx];
    if (shot.framing === 'ots') {
      const invalid =
        spec.cast.length < 2 || !shot.from || shot.from === shot.focus;
      if (invalid) {
        shot.framing = 'medium';
        delete shot.from;
        fixed.push({
          code: 'OTS_FALLBACK',
          severity: 'fixed',
          path: `shots[${sIdx}].framing`,
          message: 'Switched "ots" framing to "medium" because it needs 2+ cast actors and a distinct "from" actor.',
        });
      }
    }
  }

  // 4. Pacing guard: consecutive shots must not share the same (framing, side) pair
  const NEXT_FRAMING: Record<ShotSpec['framing'], ShotSpec['framing']> = {
    wide: 'medium',
    medium: 'close',
    close: 'wide',
    extreme: 'medium',
    drone: 'wide',
    ots: 'medium',
  };
  for (let sIdx = 1; sIdx < spec.shots.length; sIdx++) {
    const prev = spec.shots[sIdx - 1];
    const curr = spec.shots[sIdx];
    if (curr.framing === prev.framing && curr.side === prev.side) {
      const oldFraming = curr.framing;
      curr.framing = NEXT_FRAMING[oldFraming];
      fixed.push({
        code: 'FRAMING_VARIED',
        severity: 'fixed',
        path: `shots[${sIdx}].framing`,
        message: `Changed framing from "${oldFraming}" to "${curr.framing}" to avoid consecutive identical (${oldFraming}, ${curr.side}) shots.`,
      });
    }
  }

  return { spec, fixed };
}
