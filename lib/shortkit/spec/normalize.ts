import { getAnimClip } from '../library/animations/registry';
import { SET_LIST, SETS } from '../engine/sets/registry';
import type { SpecIssue } from './issues';
import type { ActSpec, ShortSpec, ShotSpec } from './schema';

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
    shots: spec.shots.map((s) => ({
      ...s,
      acts: s.acts.map((a) => ({ ...a })),
      line: s.line ? { ...s.line } : undefined,
      ...(s.fx ? { fx: s.fx.map((f) => ({ ...f })) } : {}),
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
