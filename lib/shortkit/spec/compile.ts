import { getAnimClip } from '../library/animations/registry';
import { fxSeed } from '../library/fx/rand';
import { getFxDef } from '../library/fx/registry';
import type { FxEvent } from '../library/fx/types';
import { checkTrack } from '../engine/camera/check';
import type { Action, ActorTrack } from '../engine/acting/actions';
import { CAST } from '../engine/cast/cast';
import type { DemoStory } from '../engine/demos/types';
import { SETS } from '../engine/sets/registry';
import type { V3, WordCue } from '../engine/types';
import { evalTrack } from '../engine/camera/moves';
import { buildCameraTrack } from './director';
import { SpecError, type SpecIssue } from './issues';
import { resolveActorLayout, type ShotFrameSpan } from './layout';
import { getCameraLimits, isPointInCameraBox } from './limits';
import { normalizeSpec } from './normalize';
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

  const setDef = SETS[spec.setId];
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
  const actorIds = new Set(spec.cast.map((c) => c.id));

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
  }

  const finalWords = opts?.voice
    ? opts.voice.words
    : allWords.sort((a, b) => a.f0 - b.f0);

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
    return {
      id: entry.id,
      castId: entry.castId,
      baseFace: member.face,
      defaultAt: [...startAt] as V3,
      // Omit defaultTurn so actorPose aims cleanly toward camMid
      dScale: setDef.dScale,
      actions: acts,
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
    ...(storyFx.length > 0 ? { fx: storyFx } : {}),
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
