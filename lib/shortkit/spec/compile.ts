import { getAnimClip } from '../library/animations/registry';
import { fxSeed } from '../library/fx/rand';
import { getFxDef } from '../library/fx/registry';
import type { FxEvent } from '../library/fx/types';
import { getInsertDef } from '../library/inserts/registry';
import type { InsertEvent } from '../library/inserts/types';
import { getProp } from '../library/props/registry';
import { checkCameraTrack, checkTrack } from '../engine/camera/check';
import type { Action, ActorTrack } from '../engine/acting/actions';
import { CAST } from '../engine/cast/cast';
import type { DemoStory } from '../engine/demos/types';
import { getSet, getWorldSolids } from '../engine/sets/registry';
import type { V3, WordCue } from '../engine/types';
import { evalTrack } from '../engine/camera/moves';
import { buildCameraTrack } from './director';
import { SpecError, type SpecIssue } from './issues';
import { resolveActorLayout, type ShotFrameSpan } from './layout';
import { getCameraLimits, isPointInCameraBox } from './limits';
import { normalizeSpec } from './normalize';
import {
  HELD_REQUIRED_ACTS,
  defaultHandForProp,
  propWorldPosDAt,
  type PropHand,
  type PropSegment,
  type PropTimeline,
} from './propTimeline';
import type { ActSpec, ShortSpec } from './schema';
import { validateSpec } from './validate';
import { cuesInRange, lineWindowForShot, wordsForLine } from './words';

const CLASSIC_ACTS = new Set<ActSpec['do']>([
  'walk',
  'point',
  'look',
  'turn',
  'wave',
  'nod',
  'shakeHead',
  'carry',
]);

export interface CompileReport {
  fixed: SpecIssue[];
  warnings: SpecIssue[];
  cameraCheck: { pass: boolean; lines: string[] };
}

function towardsXZ(from: readonly [number, number], to: readonly [number, number]): number {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  if (Math.hypot(dx, dz) < 1e-5) return 0;
  return Math.atan2(dx, dz);
}

function slugId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `spec-${slug || 'story'}`;
}

export interface CompileSpecOptions {
  voice?: {
    words: WordCue[];
  };
}

export function compileSpec(
  rawSpec: ShortSpec,
  opts?: CompileSpecOptions
): {
  story: DemoStory;
  report: CompileReport;
} {
  const voiceMode = Boolean(opts?.voice);
  const { spec, fixed } = normalizeSpec(rawSpec);
  const allIssues = validateSpec(spec, voiceMode ? { voiceSynced: true } : undefined);
  const errors = allIssues.filter((i) => i.severity === 'error');
  const warnings = allIssues.filter((i) => i.severity === 'warning');

  if (errors.length > 0) {
    throw new SpecError(errors);
  }

  const setDef = getSet(spec.setId);
  const anchors = setDef.anchors;
  const totalFrames = Math.round(spec.seconds * 30);

  // Cumulative frame rounding across shots
  const shotSpans: ShotFrameSpan[] = [];
  let cumSec = 0;
  let prevEnd = 0;
  for (let i = 0; i < spec.shots.length; i++) {
    cumSec += spec.shots[i].seconds;
    const f0 = prevEnd;
    const f1 =
      i === spec.shots.length - 1
        ? totalFrames
        : Math.min(totalFrames, Math.round(cumSec * 30));
    shotSpans.push({ index: i, f0, f1: Math.max(f0 + 1, f1) });
    prevEnd = f1;
  }

  // Single shared source of actor positions for both compiler and camera director
  const layout = resolveActorLayout(spec, shotSpans);
  for (const iss of layout.issues) {
    if (iss.severity === 'fixed') {
      fixed.push(iss);
    } else if (iss.severity === 'warning') {
      warnings.push(iss);
    }
  }

  // Track directed camera using the shared ActorLayout & compute camMid
  const directed = buildCameraTrack(spec, shotSpans, layout);
  for (const iss of directed.focusIssues) {
    if (iss.severity === 'fixed') {
      fixed.push(iss);
    } else if (iss.severity === 'warning') {
      warnings.push(iss);
    }
  }

  const camMidSum: V3 = [0, 0, 0];
  for (const mp of directed.midPositions) {
    camMidSum[0] += mp[0];
    camMidSum[1] += mp[1];
    camMidSum[2] += mp[2];
  }
  const midDiv = Math.max(1, directed.midPositions.length);
  const camMid: V3 = [
    Math.round((camMidSum[0] / midDiv) * 1000) / 1000,
    Math.round((camMidSum[1] / midDiv) * 1000) / 1000,
    Math.round((camMidSum[2] / midDiv) * 1000) / 1000,
  ];

  // Per-actor action construction backed by ActorLayout
  const actionsByActor = new Map<string, Action[]>();
  const walkCursorByActor = new Map<string, number>();
  // Track actors whose previous non-looping clip ended non-neutral (e.g. fallBack, diveCover)
  const needsAutoGetUp = new Set<string>();
  for (const c of spec.cast) {
    actionsByActor.set(c.id, []);
    walkCursorByActor.set(c.id, 0);
  }

  const allWords: WordCue[] = [];
  const storyFx: FxEvent[] = [];
  const pendingInserts: Array<{
    sIdx: number;
    iIdx: number;
    ins: NonNullable<ShortSpec['shots'][number]['insert']>[number];
    f0: number;
    f1: number;
    midF: number;
  }> = [];
  const actorIds = new Set(spec.cast.map((c) => c.id));
  const dScale = setDef.dScale;
  const toD = (mPos: V3): V3 => [mPos[0] / dScale, mPos[1] / dScale, mPos[2] / dScale];

  // Prop timeline builder (single source of truth for free props and ActorTrack.held)
  type OpenPropState =
    | { kind: 'placed'; pos: V3; yaw: number; scale: number; startF: number }
    | { kind: 'held'; actor: string; hand: PropHand; scale: number; startF: number }
    | { kind: 'landed'; pos: V3; yaw: number; scale: number; startF: number };
  const propOpen = new Map<string, OpenPropState>();
  const propSegs = new Map<string, PropSegment[]>();
  const propMeta = new Map<string, { id: string; prop: string; scale: number; preferredHand?: 'R' | 'L'; yaw: number }>();

  const closeOpenProp = (pid: string, endF: number) => {
    const st = propOpen.get(pid);
    if (!st) return;
    const list = propSegs.get(pid)!;
    const f0 = Math.max(0, st.startF);
    const f1 = Math.max(f0, endF);
    if (f1 > f0) {
      if (st.kind === 'placed') {
        list.push({ f0, f1, kind: 'placed', pos: st.pos, yaw: st.yaw, scale: st.scale });
      } else if (st.kind === 'held') {
        list.push({ f0, f1, kind: 'held', actor: st.actor, hand: st.hand, scale: st.scale });
      } else {
        list.push({ f0, f1, kind: 'landed', pos: st.pos, yaw: st.yaw, scale: st.scale });
      }
    }
  };

  const findHeldPropId = (actorId: string): string | undefined => {
    for (const [pid, st] of propOpen.entries()) {
      if (st.kind === 'held' && st.actor === actorId) return pid;
    }
    return undefined;
  };

  if (spec.props && spec.props.length > 0) {
    for (const pr of spec.props) {
      const def = getProp(pr.prop);
      const scale = pr.scale ?? 1;
      const yaw = ((pr.yaw ?? 0) * Math.PI) / 180;
      propSegs.set(pr.id, []);
      propMeta.set(pr.id, {
        id: pr.id,
        prop: pr.prop,
        scale,
        preferredHand: pr.hand,
        yaw,
      });
      if (pr.heldBy && !pr.at) {
        propOpen.set(pr.id, {
          kind: 'held',
          actor: pr.heldBy,
          hand: defaultHandForProp(def, pr.hand),
          scale,
          startF: 0,
        });
      } else {
        const a = pr.at ? anchors[pr.at] : undefined;
        const pos = a ? toD([...a.pos] as V3) : ([0, 0, 0] as V3);
        propOpen.set(pr.id, {
          kind: 'placed',
          pos,
          yaw,
          scale,
          startF: 0,
        });
      }
    }
  }

  for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
    const shot = spec.shots[sIdx];
    const span = shotSpans[sIdx];
    const shotLen = Math.max(1, span.f1 - span.f0);
    const shotMid = (span.f0 + span.f1) * 0.5;

    const resolveTargetPos = (to: string): V3 => {
      if (anchors[to]) return [...anchors[to].pos] as V3;
      return layout.posAt(to, shotMid);
    };

    // Track if actor has an explicit turn/point near a walk end
    const explicitTurnOrPointStartByActor = new Map<string, number[]>();
    for (const act of shot.acts) {
      if (act.do === 'turn' || act.do === 'point') {
        const f0 = span.f0 + Math.round((act.at ?? 0) * shotLen);
        const list = explicitTurnOrPointStartByActor.get(act.actor) ?? [];
        list.push(f0);
        explicitTurnOrPointStartByActor.set(act.actor, list);
      }
    }

    // Auto-insert getUp at shot start if actor ended previous shot lying down / non-neutral
    // and this shot places no clip act for them.
    if (needsAutoGetUp.size > 0) {
      const getUpDef = getAnimClip('getUp');
      const getUpFrames = getUpDef ? getUpDef.frames : 42;
      for (const actorId of [...needsAutoGetUp]) {
        const hasClipActInShot = shot.acts.some(
          (a) => a.actor === actorId && (!CLASSIC_ACTS.has(a.do) || a.style !== undefined)
        );
        if (!hasClipActInShot) {
          const autoEnd = Math.max(span.f0 + 1, Math.min(span.f1, span.f0 + getUpFrames));
          actionsByActor.get(actorId)?.push({
            type: 'clip',
            id: 'getUp',
            f0: span.f0,
            f1: autoEnd,
            at: layout.posAt(actorId, span.f0),
            loop: false,
            speed: 1,
          });
          needsAutoGetUp.delete(actorId);
        }
      }
    }

    for (const act of shot.acts as ActSpec[]) {
      const at = act.at ?? 0;
      const aSpan = act.span ?? 0.7;
      const f0 = span.f0 + Math.round(at * shotLen);
      const f1 = Math.max(f0 + 1, span.f0 + Math.round(Math.min(1, at + aSpan) * shotLen));
      const actorActions = actionsByActor.get(act.actor)!;

      if (act.do === 'walk' && act.to) {
        const actorWalks = layout.walks.get(act.actor) ?? [];
        const cursor = walkCursorByActor.get(act.actor) ?? 0;
        const resolved = actorWalks[cursor];
        walkCursorByActor.set(act.actor, cursor + 1);
        if (!resolved) continue;

        if (act.style) {
          actorActions.push({
            type: 'clip',
            id: act.style,
            f0: resolved.f0,
            f1: resolved.f1,
            from: [...resolved.from] as V3,
            to: [...resolved.to] as V3,
            loop: true,
          });
        } else {
          actorActions.push({
            type: 'walk',
            f0: resolved.f0,
            f1: resolved.f1,
            from: [...resolved.from] as V3,
            to: [...resolved.to] as V3,
          });
        }

        // Unless actor has an explicit turn/point within 15 frames after f1, add turn toward camMid
        const nextExplicit = explicitTurnOrPointStartByActor.get(act.actor) ?? [];
        const hasNearbyTurnOrPoint = nextExplicit.some(
          (tf0) => tf0 >= resolved.f1 - 5 && tf0 <= resolved.f1 + 15
        );
        if (!hasNearbyTurnOrPoint && resolved.f1 + 12 <= totalFrames) {
          actorActions.push({
            type: 'turn',
            f0: Math.max(0, resolved.f1 - 2),
            f1: Math.min(totalFrames, resolved.f1 + 12),
            toFace: towardsXZ([resolved.to[0], resolved.to[2]], [camMid[0], camMid[2]]),
          });
        }
      } else if (act.do === 'turn' && act.to) {
        const targetPos = resolveTargetPos(act.to);
        const pos = layout.posAt(act.actor, f0);
        actorActions.push({
          type: 'turn',
          f0,
          f1,
          toFace: towardsXZ([pos[0], pos[2]], [targetPos[0], targetPos[2]]),
        });
      } else if (act.do === 'look' && act.to) {
        actorActions.push({
          type: 'look',
          f0,
          f1,
          at: resolveTargetPos(act.to),
          amount: 0.75,
        });
      } else if (act.do === 'point' && act.to) {
        actorActions.push({
          type: 'point',
          f0,
          f1,
          at: resolveTargetPos(act.to),
          side: act.side ?? 'R',
        });
      } else if (act.do === 'wave') {
        actorActions.push({
          type: 'wave',
          f0,
          f1,
          side: act.side ?? 'R',
        });
      } else if (act.do === 'nod') {
        actorActions.push({ type: 'nod', f0, f1 });
      } else if (act.do === 'shakeHead') {
        actorActions.push({ type: 'shakeHead', f0, f1 });
      } else if (act.do === 'carry') {
        actorActions.push({
          type: 'carry',
          f0,
          f1,
          side: act.side ?? 'R',
        });
      } else if (act.do === 'drop') {
        const heldId = findHeldPropId(act.actor);
        if (heldId) {
          const meta = propMeta.get(heldId)!;
          const releaseF = Math.min(totalFrames - 1, Math.round((f0 + f1) * 0.5));
          const dropEnd = Math.min(totalFrames, releaseF + 8);
          closeOpenProp(heldId, releaseF);
          const actorD = toD(layout.posAt(act.actor, releaseF));
          const fromPos: V3 = [actorD[0], actorD[1] + 1.0, actorD[2]];
          const toPos: V3 = [actorD[0], actorD[1], actorD[2]];
          propSegs.get(heldId)!.push({
            f0: releaseF,
            f1: Math.max(releaseF + 1, dropEnd),
            kind: 'flying',
            from: fromPos,
            to: toPos,
            apex: 0,
            yaw: meta.yaw,
            scale: meta.scale,
          });
          propOpen.set(heldId, {
            kind: 'landed',
            pos: toPos,
            yaw: meta.yaw,
            scale: meta.scale,
            startF: Math.max(releaseF + 1, dropEnd),
          });
        }
      } else if (!CLASSIC_ACTS.has(act.do)) {
        const def = getAnimClip(act.do);
        if (!def) continue;
        const windowFrames = Math.max(1, f1 - f0);
        if (def.loop) {
          actorActions.push({
            type: 'clip',
            id: act.do,
            f0,
            f1,
            at: layout.posAt(act.actor, f0),
            loop: true,
            speed: 1,
          });
        } else {
          const speed =
            windowFrames < def.frames
              ? Math.min(1.8, Math.max(0.6, def.frames / windowFrames))
              : 1;
          actorActions.push({
            type: 'clip',
            id: act.do,
            f0,
            f1,
            at: layout.posAt(act.actor, f0),
            loop: false,
            speed,
          });
        }

        // Apply prop timeline transitions for prop-aware clip acts
        if (act.do === 'pickUp' && act.to && propOpen.has(act.to)) {
          const meta = propMeta.get(act.to)!;
          const propDef = getProp(meta.prop);
          const grabFrac = def.propEvents?.grab ?? 0.48;
          const grabF = Math.min(totalFrames, f0 + Math.round(grabFrac * windowFrames));
          const hand = defaultHandForProp(propDef, act.side ?? meta.preferredHand);
          closeOpenProp(act.to, grabF);
          propOpen.set(act.to, {
            kind: 'held',
            actor: act.actor,
            hand,
            scale: meta.scale,
            startF: grabF,
          });
        } else if (HELD_REQUIRED_ACTS.has(act.do) && act.to && propOpen.has(act.to)) {
          const cur = propOpen.get(act.to)!;
          if (cur.kind !== 'held') {
            const meta = propMeta.get(act.to)!;
            const propDef = getProp(meta.prop);
            const hand = defaultHandForProp(propDef, act.side ?? meta.preferredHand);
            closeOpenProp(act.to, span.f0);
            propOpen.set(act.to, {
              kind: 'held',
              actor: act.actor,
              hand,
              scale: meta.scale,
              startF: span.f0,
            });
          }
        } else if (act.do === 'throw') {
          const heldId = findHeldPropId(act.actor);
          if (heldId) {
            const meta = propMeta.get(heldId)!;
            const relFrac = def.propEvents?.release ?? 0.52;
            const releaseF = Math.min(totalFrames - 1, f0 + Math.round(relFrac * windowFrames));
            const fromActorD = toD(layout.posAt(act.actor, releaseF));
            const fromPos: V3 = [fromActorD[0], fromActorD[1] + 1.35, fromActorD[2]];
            const targetM = act.to ? resolveTargetPos(act.to) : layout.posAt(act.actor, releaseF);
            const toPos = toD(targetM);
            const distXZ = Math.hypot(toPos[0] - fromPos[0], toPos[2] - fromPos[2]);
            const flightFrames = Math.min(20, Math.max(14, Math.round(14 + distXZ * 1.2)));
            const landF = Math.min(totalFrames, releaseF + flightFrames);
            const apex = Math.min(1.6, 0.5 * distXZ);
            closeOpenProp(heldId, releaseF);
            propSegs.get(heldId)!.push({
              f0: releaseF,
              f1: Math.max(releaseF + 1, landF),
              kind: 'flying',
              from: fromPos,
              to: toPos,
              apex,
              yaw: towardsXZ([fromPos[0], fromPos[2]], [toPos[0], toPos[2]]),
              scale: meta.scale,
            });
            propOpen.set(heldId, {
              kind: 'landed',
              pos: toPos,
              yaw: meta.yaw,
              scale: meta.scale,
              startF: Math.max(releaseF + 1, landF),
            });
          }
        }
      }
    }

    // Track non-looping terminal clips (fallBack, diveCover) for next-shot auto getUp
    const orderedShotClips = [...shot.acts]
      .filter((a) => !CLASSIC_ACTS.has(a.do))
      .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    for (const act of orderedShotClips) {
      const def = getAnimClip(act.do);
      if (!def) continue;
      if (!def.loop && !def.endsNeutral) {
        needsAutoGetUp.add(act.actor);
      } else if (def.endsNeutral) {
        needsAutoGetUp.delete(act.actor);
      }
    }

    // Dialogue -> talk action + global subtitles
    if (shot.line) {
      if (opts?.voice) {
        const cues = cuesInRange(opts.voice.words, span.f0, span.f1);
        if (cues.length > 0) {
          actionsByActor.get(shot.line.actor)?.push({
            type: 'talk',
            f0: cues[0].f0,
            f1: cues[cues.length - 1].f1,
            words: cues,
          });
        }
      } else {
        const win = lineWindowForShot(span.f0, span.f1, shot.line.at ?? 0.08);
        const cues = wordsForLine(shot.line.text, win.f0, win.f1);
        if (cues === null) {
          throw new SpecError([
            {
              code: 'LINE_TOO_LONG',
              severity: 'error',
              path: `shots[${sIdx}].line.text`,
              message: 'Line could not fit inside shot at >= 8 frames per word.',
            },
          ]);
        }
        if (cues.length > 0) {
          actionsByActor.get(shot.line.actor)?.push({
            type: 'talk',
            f0: win.f0,
            f1: win.f1,
            words: cues,
          });
          for (const c of cues) {
            allWords.push(c);
          }
        }
      }

      // Reaction look: other silent/unoccupied actors look toward the speaker
      const speakerPos = layout.posAt(shot.line.actor, shotMid);
      for (const c of spec.cast) {
        if (c.id === shot.line.actor) continue;
        const busy = shot.acts.some((a) => a.actor === c.id);
        if (!busy) {
          actionsByActor.get(c.id)?.push({
            type: 'look',
            f0: span.f0,
            f1: span.f1,
            at: speakerPos,
            amount: 0.5,
          });
        }
      }
    }

    // Compile optional shot.fx -> deterministic FxEvent[]
    if (shot.fx && shot.fx.length > 0) {
      for (let fxIdx = 0; fxIdx < shot.fx.length; fxIdx++) {
        const fxRef = shot.fx[fxIdx];
        const def = getFxDef(fxRef.id);
        let f0: number;
        let f1: number;
        if (def.kind === 'grade' && fxRef.at === undefined && fxRef.span === undefined) {
          f0 = span.f0;
          f1 = Math.max(span.f0, span.f1 - 1);
        } else {
          const atFrac = fxRef.at ?? 0;
          f0 = Math.min(Math.max(span.f0, span.f1 - 1), span.f0 + Math.round(atFrac * shotLen));
          const spanFrames =
            fxRef.span !== undefined ? Math.max(1, Math.round(fxRef.span * shotLen)) : def.defaultFrames;
          f1 = Math.min(Math.max(span.f0, span.f1 - 1), f0 + spanFrames - 1);
        }

        const groundFx = fxRef.id === 'dust' || fxRef.id === 'splash';
        let atPos: V3 | undefined;

        if (fxRef.on !== undefined) {
          if (actorIds.has(fxRef.on)) {
            const p = layout.posAt(fxRef.on, f0);
            atPos = [p[0], p[1] + (groundFx ? 0.1 : 1.0), p[2]];
          } else if (anchors[fxRef.on]) {
            const a = anchors[fxRef.on];
            atPos = [a.pos[0], (a.ground ?? 0) + (groundFx ? 0.1 : 0.9), a.pos[2]];
          } else {
            warnings.push({
              code: 'UNKNOWN_FX_TARGET',
              severity: 'warning',
              path: `shots[${sIdx}].fx[${fxIdx}].on`,
              message: `Skipped fx "${fxRef.id}" because target "${fxRef.on}" does not exist.`,
            });
            continue;
          }
        } else if (def.needsAnchor) {
          if (actorIds.has(shot.focus)) {
            const p = layout.posAt(shot.focus, f0);
            atPos = [p[0], p[1] + (groundFx ? 0.1 : 1.0), p[2]];
          } else if (anchors[shot.focus]) {
            const a = anchors[shot.focus];
            atPos = [a.pos[0], (a.ground ?? 0) + (groundFx ? 0.1 : 0.9), a.pos[2]];
          } else {
            const fallbackActor = spec.cast[0]?.id;
            if (fallbackActor) {
              const p = layout.posAt(fallbackActor, f0);
              atPos = [p[0], p[1] + (groundFx ? 0.1 : 1.0), p[2]];
            }
          }
        }

        storyFx.push({
          id: fxRef.id,
          f0,
          f1,
          seed: fxSeed(sIdx, fxIdx, fxRef.id),
          ...(atPos ? { at: atPos } : {}),
          ...(fxRef.intensity !== undefined ? { intensity: fxRef.intensity } : {}),
        });
      }
    }

    // Queue optional shot.insert -> resolved after prop timelines are finalized
    if (shot.insert && shot.insert.length > 0) {
      for (let iIdx = 0; iIdx < shot.insert.length; iIdx++) {
        const ins = shot.insert[iIdx];
        const def = getInsertDef(ins.id);
        const atFrac = ins.at ?? 0.08;
        const f0 = Math.min(Math.max(span.f0, span.f1 - 1), span.f0 + Math.round(atFrac * shotLen));
        const spanFrames =
          ins.span !== undefined ? Math.max(6, Math.round(ins.span * shotLen)) : def.defaultFrames;
        const f1 = Math.min(Math.max(f0 + 1, span.f1 - 1), f0 + spanFrames - 1);
        pendingInserts.push({ sIdx, iIdx, ins, f0, f1, midF: Math.round((f0 + f1) * 0.5) });
      }
    }
  }

  const finalWords = opts?.voice
    ? opts.voice.words
    : allWords.sort((a, b) => a.f0 - b.f0);

  // Finalize prop timelines & derive ActorTrack.held segments (guaranteed non-overlapping)
  const propTimelines: PropTimeline[] = [];
  const heldByActor = new Map<string, NonNullable<ActorTrack['held']>>();
  for (const c of spec.cast) heldByActor.set(c.id, []);

  for (const [pid, meta] of propMeta.entries()) {
    closeOpenProp(pid, totalFrames);
    const segs = (propSegs.get(pid) ?? []).sort((a, b) => a.f0 - b.f0);
    propTimelines.push({
      id: meta.id,
      prop: meta.prop,
      scale: meta.scale,
      segments: segs,
    });
    for (const s of segs) {
      if (s.kind === 'held') {
        heldByActor.get(s.actor)?.push({
          f0: s.f0,
          f1: s.f1,
          prop: meta.prop,
          hand: s.hand,
          ...(s.scale !== 1 ? { scale: s.scale } : {}),
        });
      }
    }
  }

  // Resolve queued explainer inserts (prop anchor uses finalized propTimelines)
  const storyInserts: InsertEvent[] = [];
  const propTimelineById = new Map(propTimelines.map((pt) => [pt.id, pt]));
  for (const item of pendingInserts) {
    const { sIdx, iIdx, ins, f0, f1, midF } = item;
    let anchor: V3 | undefined;
    if (ins.on) {
      if (actorIds.has(ins.on)) {
        const p = layout.posAt(ins.on, midF);
        anchor = [p[0], p[1] + 1.15 * dScale * 2, p[2]];
      } else if (anchors[ins.on]) {
        const a = anchors[ins.on];
        anchor = [a.pos[0], a.pos[1] + 0.5, a.pos[2]];
      } else {
        const pt = propTimelineById.get(ins.on);
        if (pt) {
          const pD = propWorldPosDAt(pt, midF, (aid, fr) => toD(layout.posAt(aid, fr)));
          anchor = [pD[0] * dScale, pD[1] * dScale + 0.25, pD[2] * dScale];
        }
      }
    }
    storyInserts.push({
      id: ins.id,
      f0,
      f1,
      ...(ins.text !== undefined ? { text: ins.text } : {}),
      ...(ins.lines !== undefined ? { lines: ins.lines } : {}),
      ...(ins.nodes !== undefined ? { nodes: ins.nodes } : {}),
      ...(ins.value !== undefined ? { value: ins.value } : {}),
      ...(anchor ? { anchor } : {}),
      ...(ins.pos ? { pos: ins.pos } : {}),
      ...(ins.tone ? { tone: ins.tone } : {}),
      seed: fxSeed(sIdx, 100 + iIdx, ins.id),
    });
  }

  const actors: ActorTrack[] = spec.cast.map((entry) => {
    const member = CAST[entry.castId];
    const startAt = layout.start.get(entry.id) ?? anchors[entry.start].pos;
    const acts = [...(actionsByActor.get(entry.id) ?? [])].sort((a, b) => a.f0 - b.f0);
    // Guarantee no two clip actions for the same actor overlap (classic actions untouched).
    let prevClip: Extract<Action, { type: 'clip' }> | null = null;
    for (const action of acts) {
      if (action.type !== 'clip') continue;
      if (prevClip && prevClip.f1 > action.f0) {
        prevClip.f1 = Math.max(prevClip.f0 + 1, action.f0);
      }
      prevClip = action;
    }
    const actorHeld = (heldByActor.get(entry.id) ?? []).sort((a, b) => a.f0 - b.f0);
    return {
      id: entry.id,
      castId: entry.castId,
      baseFace: member.face,
      defaultAt: [...startAt] as V3,
      // Omit defaultTurn so actorPose aims cleanly toward camMid
      dScale: setDef.dScale,
      actions: acts,
      ...(actorHeld.length > 0 ? { held: actorHeld } : {}),
    };
  });

  // Camera box verification every 5th frame (0 .. totalFrames - 1)
  const box = getCameraLimits(spec.setId);
  for (let f = 0; f < totalFrames; f += 5) {
    const cf = evalTrack(directed.track, f);
    if (!isPointInCameraBox(cf.pos, box, 0.02)) {
      throw new SpecError([
        {
          code: 'CAMERA_OUT_OF_BOX',
          severity: 'error',
          path: 'shots',
          message: `Directed camera at frame ${f} (${cf.pos.map((n) => n.toFixed(2)).join(', ')}) left the set bounding box.`,
        },
      ]);
    }
  }

  const cameraCheck = checkTrack(directed.track, totalFrames, 1920);
  if (!cameraCheck.pass) {
    warnings.push({
      code: 'CAMERA_CHECK_FAILED',
      severity: 'warning',
      path: 'shots',
      message: 'Camera track did not pass all checkTrack checks.',
      hint: cameraCheck.lines.filter((l) => l.includes('FAIL')).join(' | '),
    });
  }

  const worldSolids = getWorldSolids(spec.setId);
  if (worldSolids && worldSolids.length > 0) {
    const solidCheck = checkCameraTrack(
      directed.track,
      getCameraLimits(spec.setId),
      totalFrames,
      worldSolids
    );
    const solidErr = solidCheck.errors.find((e) => e.includes('CAMERA_IN_SOLID'));
    if (solidErr) {
      warnings.push({
        code: 'CAMERA_IN_SOLID',
        severity: 'warning',
        path: 'shots',
        message: solidErr,
      });
    }
  }

  const subtitleNames = spec.cast.map((c) => c.castId[0].toUpperCase() + c.castId.slice(1)).join(', ');

  const story: DemoStory = {
    id: slugId(spec.title),
    title: spec.title,
    subtitle: `${setDef.name} (${spec.hour}) · ${subtitleNames}`,
    setId: spec.setId,
    hour: spec.hour,
    frames: totalFrames,
    track: directed.track,
    camMid,
    words: finalWords,
    actors,
    ...(propTimelines.length > 0 ? { props: propTimelines } : {}),
    ...(storyFx.length > 0 ? { fx: storyFx } : {}),
    ...(storyInserts.length > 0 ? { inserts: storyInserts } : {}),
    lang: spec.language,
    generated: true,
  };

  return {
    story,
    report: {
      fixed,
      warnings,
      cameraCheck,
    },
  };
}
