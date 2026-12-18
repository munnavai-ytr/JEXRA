import { checkTrack } from '../engine/camera/check';
import type { Action, ActorTrack } from '../engine/acting/actions';
import { CAST } from '../engine/cast/cast';
import type { DemoStory } from '../engine/demos/types';
import { SETS } from '../engine/sets/registry';
import type { V3, WordCue } from '../engine/types';
import { evalTrack } from '../engine/camera/moves';
import { buildActorPositionLookup, buildCameraTrack, type ShotFrameSpan } from './director';
import { SpecError, type SpecIssue } from './issues';
import { getCameraLimits, isPointInCameraBox } from './limits';
import { normalizeSpec } from './normalize';
import type { ActSpec, ShortSpec } from './schema';
import { validateSpec } from './validate';
import { lineWindowForShot, wordsForLine } from './words';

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

export function compileSpec(rawSpec: ShortSpec): {
  story: DemoStory;
  report: CompileReport;
} {
  const { spec, fixed } = normalizeSpec(rawSpec);
  const allIssues = validateSpec(spec);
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

  // Spread actors starting at the same anchor by ±0.4m along x
  const startPositions = new Map<string, V3>();
  const anchorBuckets = new Map<string, string[]>();
  for (const c of spec.cast) {
    const list = anchorBuckets.get(c.start) ?? [];
    list.push(c.id);
    anchorBuckets.set(c.start, list);
  }
  for (const [anchorId, ids] of anchorBuckets.entries()) {
    const base = anchors[anchorId].pos;
    if (ids.length === 1) {
      startPositions.set(ids[0], [...base]);
    } else {
      for (let idx = 0; idx < ids.length; idx++) {
        const offset = (idx - (ids.length - 1) / 2) * 0.8; // e.g. 2 actors -> -0.4, +0.4
        startPositions.set(ids[idx], [base[0] + offset, base[1], base[2]]);
      }
      fixed.push({
        code: 'ACTORS_SPREAD',
        severity: 'fixed',
        path: 'cast',
        message: `Spread ${ids.length} actors sharing start anchor "${anchorId}" by ±0.4 m on x.`,
      });
    }
  }

  // Track directed camera & compute camMid
  const directed = buildCameraTrack(spec, shotSpans);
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

  // Build walk-aware position lookup for every actor, then offset start collisions and track current positions cleanly
  const actorPosAt = buildActorPositionLookup(spec, shotSpans);

  // Per-actor action construction
  const actionsByActor = new Map<string, Action[]>();
  const runningPos = new Map<string, V3>();
  for (const c of spec.cast) {
    actionsByActor.set(c.id, []);
    runningPos.set(c.id, [...(startPositions.get(c.id) ?? anchors[c.start].pos)]);
  }

  const allWords: WordCue[] = [];

  for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
    const shot = spec.shots[sIdx];
    const span = shotSpans[sIdx];
    const shotLen = Math.max(1, span.f1 - span.f0);
    const shotMid = (span.f0 + span.f1) * 0.5;

    const resolveTargetPos = (to: string): V3 => {
      if (anchors[to]) return [...anchors[to].pos];
      return actorPosAt(to, shotMid);
    };

    const occupiedOrSpeaking = new Set<string>();
    if (shot.line) {
      occupiedOrSpeaking.add(shot.line.actor);
    }
    for (const act of shot.acts) {
      occupiedOrSpeaking.add(act.actor);
    }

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

    for (const act of shot.acts as ActSpec[]) {
      const at = act.at ?? 0;
      const aSpan = act.span ?? 0.7;
      const f0 = span.f0 + Math.round(at * shotLen);
      const f1 = Math.max(f0 + 1, span.f0 + Math.round(Math.min(1, at + aSpan) * shotLen));
      const actorActions = actionsByActor.get(act.actor)!;
      const curPos = runningPos.get(act.actor)!;

      if (act.do === 'walk' && act.to) {
        const dest: V3 = [...anchors[act.to].pos];
        actorActions.push({
          type: 'walk',
          f0,
          f1,
          from: [...curPos],
          to: dest,
        });
        runningPos.set(act.actor, dest);

        // Unless actor has an explicit turn/point within 15 frames after f1, add turn toward camMid
        const nextExplicit = explicitTurnOrPointStartByActor.get(act.actor) ?? [];
        const hasNearbyTurnOrPoint = nextExplicit.some(
          (tf0) => tf0 >= f1 - 5 && tf0 <= f1 + 15
        );
        if (!hasNearbyTurnOrPoint && f1 + 12 <= totalFrames) {
          actorActions.push({
            type: 'turn',
            f0: Math.max(0, f1 - 2),
            f1: Math.min(totalFrames, f1 + 12),
            toFace: towardsXZ([dest[0], dest[2]], [camMid[0], camMid[2]]),
          });
        }
      } else if (act.do === 'turn' && act.to) {
        const targetPos = resolveTargetPos(act.to);
        const pos = runningPos.get(act.actor)!;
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
      }
    }

    // Dialogue -> talk action + global subtitles
    if (shot.line) {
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

      // Reaction look: other silent/unoccupied actors look toward the speaker
      const speakerPos = actorPosAt(shot.line.actor, shotMid);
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
  }

  allWords.sort((a, b) => a.f0 - b.f0);

  const actors: ActorTrack[] = spec.cast.map((entry) => {
    const member = CAST[entry.castId];
    const startAt = startPositions.get(entry.id) ?? anchors[entry.start].pos;
    const acts = [...(actionsByActor.get(entry.id) ?? [])].sort((a, b) => a.f0 - b.f0);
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
    words: allWords,
    actors,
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
