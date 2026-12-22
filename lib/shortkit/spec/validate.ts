import { getAnimClip } from '../library/animations/registry';
import { isGradeFx } from '../library/fx/registry';
import { getProp } from '../library/props/registry';
import { CAST } from '../engine/cast/cast';
import { findSet, listRegisteredSetIds } from '../engine/sets/registry';
import type { SetHour } from '../engine/sets/types';
import type { SpecIssue } from './issues';
import { PROP_REF_ACTS, propMatchesAct } from './propTimeline';
import { LIMITS, type ActSpec, type ShortSpec } from './schema';
import { lineWindowForShot, wordsForLine } from './words';

const BENGALI_CHAR_RE = /[\u0980-\u09FF]/;
const WALK_SPEED_LIMIT_M_PER_S = 1.8;

const NEEDS_TARGET_ACTS = new Set<ActSpec['do']>(['walk', 'point', 'look', 'turn']);
const FALL_ACTS = new Set<ActSpec['do']>(['fallBack', 'trip', 'diveCover']);

const CLASSIC_DEFAULT_ACT_WINDOW: Partial<Record<ActSpec['do'], { at: number; span: number }>> = {
  walk: { at: 0, span: 0.9 },
  turn: { at: 0, span: 0.25 },
  point: { at: 0.1, span: 0.7 },
  look: { at: 0.1, span: 0.7 },
  wave: { at: 0.1, span: 0.7 },
  nod: { at: 0.1, span: 0.7 },
  shakeHead: { at: 0.1, span: 0.7 },
  carry: { at: 0.1, span: 0.7 },
};

function isStationaryClipAct(actDo: ActSpec['do']): boolean {
  return CLASSIC_DEFAULT_ACT_WINDOW[actDo] === undefined;
}

function getDefaultActWindow(actDo: ActSpec['do'], shotSeconds: number): { at: number; span: number } {
  const classic = CLASSIC_DEFAULT_ACT_WINDOW[actDo];
  if (classic) return classic;
  const clip = getAnimClip(actDo);
  const clipSec = clip ? clip.frames / 30 : 1.0;
  return {
    at: 0.05,
    span: Math.min(1, Math.max(0.1, clipSec / Math.max(0.1, shotSeconds))),
  };
}

export interface ValidateSpecOptions {
  voiceSynced?: boolean;
}

export function validateSpec(spec: ShortSpec, opts?: ValidateSpecOptions): SpecIssue[] {
  const voiceSynced = Boolean(opts?.voiceSynced);
  const issues: SpecIssue[] = [];

  if (!voiceSynced) {
    if (spec.seconds < LIMITS.minSeconds || !Number.isInteger(spec.seconds)) {
      issues.push({
        code: 'SECONDS_RANGE',
        severity: 'error',
        path: 'seconds',
        message: `Scene seconds ${spec.seconds} must be an integer between ${LIMITS.minSeconds} and ${LIMITS.maxSeconds}.`,
        hint: `Use an integer from ${LIMITS.minSeconds} to ${LIMITS.maxSeconds}.`,
      });
    }
  } else {
    const oneDecimal = Math.abs(Math.round(spec.seconds * 10) - spec.seconds * 10) <= 1e-6;
    if (spec.seconds < 4.5 || spec.seconds > LIMITS.maxSeconds || !oneDecimal) {
      issues.push({
        code: 'SECONDS_RANGE',
        severity: 'error',
        path: 'seconds',
        message: `Voice-synced scene seconds ${spec.seconds} must be 4.5..${LIMITS.maxSeconds} with at most one decimal.`,
        hint: `Round scene duration to 0.1s inside 4.5..${LIMITS.maxSeconds}.`,
      });
    }
  }

  // 1. Set & hour checks
  const setDef = findSet(spec.setId);
  if (!setDef) {
    issues.push({
      code: 'UNKNOWN_SET',
      severity: 'error',
      path: 'setId',
      message: `Unknown set "${spec.setId}".`,
      hint: `Pick one of: ${listRegisteredSetIds().join(', ')}.`,
    });
  } else if (!setDef.hours.includes(spec.hour as SetHour)) {
    issues.push({
      code: 'HOUR_NOT_IN_SET',
      severity: 'error',
      path: 'hour',
      message: `Set "${spec.setId}" does not support hour "${spec.hour}".`,
      hint: `Use one of: ${setDef.hours.join(', ')}.`,
    });
  }

  const anchors = setDef?.anchors ?? {};

  // 2. Cast checks
  const actorIds = new Set<string>();
  const actorAnchor = new Map<string, string>();
  const actorPosXZ = new Map<string, readonly [number, number]>();

  for (let i = 0; i < spec.cast.length; i++) {
    const entry = spec.cast[i];
    const basePath = `cast[${i}]`;

    if (actorIds.has(entry.id)) {
      issues.push({
        code: 'DUPLICATE_ACTOR_ID',
        severity: 'error',
        path: `${basePath}.id`,
        message: `Duplicate actor id "${entry.id}".`,
        hint: 'Give every cast entry a unique id.',
      });
    } else {
      actorIds.add(entry.id);
      actorAnchor.set(entry.id, entry.start);
    }

    if (!CAST[entry.castId]) {
      issues.push({
        code: 'UNKNOWN_CAST',
        severity: 'error',
        path: `${basePath}.castId`,
        message: `Unknown cast member "${entry.castId}".`,
        hint: `Pick one of: ${Object.keys(CAST).join(', ')}.`,
      });
    }

    if (setDef && !anchors[entry.start]) {
      issues.push({
        code: 'UNKNOWN_ANCHOR',
        severity: 'error',
        path: `${basePath}.start`,
        message: `Unknown start anchor "${entry.start}" on set "${spec.setId}".`,
        hint: `Available anchors: ${Object.keys(anchors).join(', ')}.`,
      });
    } else if (anchors[entry.start]) {
      const pos = anchors[entry.start].pos;
      actorPosXZ.set(entry.id, [pos[0], pos[2]]);
    }
  }

  // 2b. Props validation
  const propIds = new Map<string, string>(); // instance id -> library prop id
  const propPosXZ = new Map<string, readonly [number, number]>();
  const propPlacedAnchor = new Map<string, string>();
  const usedPropAnchors = new Set<string>();
  const dScale = setDef?.dScale ?? 0.5;

  if (spec.props) {
    for (let i = 0; i < spec.props.length; i++) {
      const p = spec.props[i];
      const basePath = `props[${i}]`;
      if (propIds.has(p.id)) {
        issues.push({
          code: 'DUPLICATE_PROP_ID',
          severity: 'error',
          path: `${basePath}.id`,
          message: `Duplicate prop instance id "${p.id}".`,
        });
      } else {
        propIds.set(p.id, p.prop);
      }

      const hasAt = Boolean(p.at);
      const hasHeld = Boolean(p.heldBy);
      if (hasAt === hasHeld) {
        issues.push({
          code: 'PROP_PLACEMENT',
          severity: 'error',
          path: basePath,
          message: `Prop "${p.id}" must specify exactly one of "at" or "heldBy".`,
        });
      }

      const def = getProp(p.prop);
      if (!def) {
        issues.push({
          code: 'UNKNOWN_PROP',
          severity: 'error',
          path: `${basePath}.prop`,
          message: `Unknown prop library id "${p.prop}".`,
        });
      } else if (!def.storyReady) {
        issues.push({
          code: 'PROP_NOT_READY',
          severity: 'error',
          path: `${basePath}.prop`,
          message: `Prop "${p.prop}" is not marked storyReady.`,
        });
      }

      if (p.at) {
        if (setDef && !anchors[p.at]) {
          issues.push({
            code: 'UNKNOWN_ANCHOR',
            severity: 'error',
            path: `${basePath}.at`,
            message: `Prop "${p.id}" references unknown anchor "${p.at}" on set "${spec.setId}".`,
          });
        } else {
          if (usedPropAnchors.has(p.at)) {
            issues.push({
              code: 'PROP_OVERLAP',
              severity: 'warning',
              path: `${basePath}.at`,
              message: `Multiple props are placed at anchor "${p.at}".`,
            });
          }
          usedPropAnchors.add(p.at);
          propPlacedAnchor.set(p.id, p.at);
          if (anchors[p.at]) {
            propPosXZ.set(p.id, [anchors[p.at].pos[0], anchors[p.at].pos[2]]);
          }
        }
      }

      if (p.heldBy) {
        if (!actorIds.has(p.heldBy)) {
          issues.push({
            code: 'UNKNOWN_ACTOR',
            severity: 'error',
            path: `${basePath}.heldBy`,
            message: `Prop "${p.id}" heldBy references unknown actor "${p.heldBy}".`,
          });
        } else {
          const ap = actorPosXZ.get(p.heldBy);
          if (ap) propPosXZ.set(p.id, ap);
        }
      }
    }
  }

  // 3. Shot count vs total seconds
  const minShotsAllowed = voiceSynced
    ? Math.max(LIMITS.minShots, Math.ceil(spec.seconds / LIMITS.maxShotSec - 1e-9))
    : Math.max(LIMITS.minShots, Math.floor(spec.seconds / LIMITS.maxShotSec));
  const maxShotsAllowed = voiceSynced
    ? Math.min(LIMITS.maxShots, Math.floor(spec.seconds / LIMITS.minShotSec + 1e-9))
    : Math.min(LIMITS.maxShots, Math.ceil(spec.seconds / LIMITS.minShotSec));
  if (spec.shots.length < minShotsAllowed || spec.shots.length > maxShotsAllowed) {
    issues.push({
      code: 'SHOT_COUNT_FOR_DURATION',
      severity: 'error',
      path: 'shots',
      message: `Shot count ${spec.shots.length} is invalid for ${spec.seconds}s (must be ${minShotsAllowed}..${maxShotsAllowed}).`,
      hint: `Each shot is ${LIMITS.minShotSec}..${LIMITS.maxShotSec}s; adjust shot count or seconds.`,
    });
  }

  // 4. Duration sum
  const sumSec = spec.shots.reduce((acc, s) => acc + s.seconds, 0);
  if (Math.abs(sumSec - spec.seconds) > 0.05) {
    issues.push({
      code: 'SECONDS_MISMATCH',
      severity: 'error',
      path: 'shots',
      message: `Shot durations sum to ${sumSec.toFixed(2)}s, expected ${spec.seconds}s (±0.05s).`,
      hint: 'Adjust shot durations so they add up to seconds.',
    });
  }

  // 5. Whip transitions & framing runs & dialogue checks
  let whipCount = 0;
  let punchCount = 0;
  let tiringRun = 0;
  let fxShotCount = 0;
  let explosionCount = 0;
  let rainCount = 0;
  let lineCount = 0;
  let sameFramingRun = 1;
  let anyBengaliLine = false;
  let anyNonEmptyLine = false;

  if (!voiceSynced) {
    if (spec.shots.length > 0 && spec.shots[0].seconds > 3.2) {
      issues.push({
        code: 'LONG_FIRST_SHOT',
        severity: 'warning',
        path: 'shots[0].seconds',
        message: `Opening shot is ${spec.shots[0].seconds}s (> 3.2s hook guideline).`,
        hint: 'Shorten the first shot to 1.8–3.0s for a stronger opening hook.',
      });
    } else if (spec.shots.length > 0 && spec.shots[0].seconds > 2.2) {
      issues.push({
        code: 'OPENING_TOO_LONG',
        severity: 'warning',
        path: 'shots[0].seconds',
        message: `Opening shot is ${spec.shots[0].seconds}s (> 2.2s fast-hook target).`,
        hint: 'Keep shot 0 at 2.0s or shorter for fast short-form retention.',
      });
    }

    if (spec.shots.length > 0) {
      const avgShotSec = sumSec / spec.shots.length;
      if (avgShotSec > 2.4) {
        issues.push({
          code: 'PACING_SLOW',
          severity: 'warning',
          path: 'shots',
          message: `Average shot length is ${avgShotSec.toFixed(2)}s (> 2.4s fast-pacing target).`,
          hint: 'Aim for 1.6–2.2s per shot (about 9–12 shots for 20s).',
        });
      }
    }
  }

  // Cumulative frame ranges for frame-accurate overlap & line fit checks
  const totalFrames = Math.round(spec.seconds * 30);
  let cumSec = 0;
  let prevFrameEnd = 0;

  // Per-actor walk frame intervals for locomotion overlap across shots
  const actorWalkFrames = new Map<string, Array<{ f0: number; f1: number; path: string }>>();
  // Actors who performed a fall/dive in an earlier shot and have not done getUp yet
  const pendingGetUp = new Set<string>();

  for (let sIdx = 0; sIdx < spec.shots.length; sIdx++) {
    const shot = spec.shots[sIdx];
    const shotPath = `shots[${sIdx}]`;

    cumSec += shot.seconds;
    const shotStart = prevFrameEnd;
    const shotEnd =
      sIdx === spec.shots.length - 1
        ? totalFrames
        : Math.min(totalFrames, Math.round(cumSec * 30));
    prevFrameEnd = shotEnd;
    const shotFrameLen = Math.max(1, shotEnd - shotStart);

    // Focus validation
    if (shot.focus !== 'group') {
      const isActor = actorIds.has(shot.focus);
      const isAnchor = Boolean(setDef && anchors[shot.focus]);
      if (!isActor && !isAnchor) {
        issues.push({
          code: 'UNKNOWN_ANCHOR',
          severity: 'error',
          path: `${shotPath}.focus`,
          message: `Focus "${shot.focus}" is not "group", a cast actor id, or a set anchor.`,
          hint: 'Use "group", an actor id, or a set anchor id.',
        });
      }
    }

    // Framing run warning
    if (sIdx > 0) {
      if (shot.framing === spec.shots[sIdx - 1].framing) {
        sameFramingRun++;
        if (sameFramingRun === 4) {
          issues.push({
            code: 'SAME_FRAMING_RUN',
            severity: 'warning',
            path: `${shotPath}.framing`,
            message: `4+ consecutive shots use "${shot.framing}" framing.`,
            hint: 'Mix wide, medium, and close framings for visual variety.',
          });
        }
      } else {
        sameFramingRun = 1;
      }
    }

    // Whip transition count (ignored on shot 0)
    if (sIdx > 0 && shot.transition === 'whip') {
      whipCount++;
      if (whipCount > LIMITS.maxWhips) {
        issues.push({
          code: 'TOO_MANY_WHIPS',
          severity: 'error',
          path: `${shotPath}.transition`,
          message: `More than ${LIMITS.maxWhips} whip transitions in one short.`,
          hint: 'Switch extra transitions to "cut".',
        });
      }
    }

    // Over-the-shoulder "from" actor validation
    if (shot.from !== undefined && !actorIds.has(shot.from)) {
      issues.push({
        code: 'UNKNOWN_ACTOR',
        severity: 'error',
        path: `${shotPath}.from`,
        message: `Over-the-shoulder "from" references unknown actor "${shot.from}".`,
        hint: 'Pick one of the cast actor ids or omit "from".',
      });
    }

    // Drone move compatibility warning
    if (
      shot.framing === 'drone' &&
      shot.move !== 'push' &&
      shot.move !== 'pull' &&
      shot.move !== 'orbit' &&
      shot.move !== 'craneDown' &&
      shot.move !== 'drift'
    ) {
      issues.push({
        code: 'DRONE_MOVE',
        severity: 'warning',
        path: `${shotPath}.move`,
        message: `Drone shot uses "${shot.move}" which may feel unnatural from high altitude.`,
        hint: 'Prefer push, pull, orbit, craneDown, or drift on drone shots.',
      });
    }

    // Handheld/dutch run warning (> 2 consecutive)
    if (shot.move === 'handheld' || shot.move === 'dutch') {
      tiringRun++;
      if (tiringRun === 3) {
        issues.push({
          code: 'CAMERA_TIRING_RUN',
          severity: 'warning',
          path: `${shotPath}.move`,
          message: '3+ consecutive shots use handheld or dutch camera moves.',
          hint: 'Mix in a calmer push, pull, or drift shot.',
        });
      }
    } else {
      tiringRun = 0;
    }

    // Punch-in count warning (> 2 per spec)
    if (shot.move === 'punch') {
      punchCount++;
      if (punchCount === 3) {
        issues.push({
          code: 'TOO_MANY_PUNCHES',
          severity: 'warning',
          path: `${shotPath}.move`,
          message: 'More than 2 "punch" moves in one short.',
          hint: 'Save punch-in for the sharpest surprise or reveal beats.',
        });
      }
    }

    // FX validation
    if (shot.fx && shot.fx.length > 0) {
      fxShotCount++;
      let gradeCount = 0;
      for (let fxIdx = 0; fxIdx < shot.fx.length; fxIdx++) {
        const fx = shot.fx[fxIdx];
        const fxPath = `${shotPath}.fx[${fxIdx}]`;
        if (fx.on !== undefined) {
          const validOn = actorIds.has(fx.on) || Boolean(setDef && anchors[fx.on]);
          if (!validOn) {
            issues.push({
              code: 'UNKNOWN_FX_TARGET',
              severity: 'error',
              path: `${fxPath}.on`,
              message: `FX "${fx.id}" target "${fx.on}" is neither a cast actor id nor a set anchor.`,
              hint: 'Use an actor id, an anchor id, or omit "on".',
            });
          }
        }
        if (isGradeFx(fx.id)) {
          gradeCount++;
          if (gradeCount === 2) {
            issues.push({
              code: 'DUPLICATE_GRADE_FX',
              severity: 'warning',
              path: fxPath,
              message: `Shot ${sIdx} stacks multiple colour grades.`,
              hint: 'Keep at most one grade* effect per shot.',
            });
          }
        }
        if (fx.id === 'explosion') {
          explosionCount++;
          if (explosionCount === 2) {
            issues.push({
              code: 'TOO_MANY_EXPLOSIONS',
              severity: 'warning',
              path: fxPath,
              message: 'More than 1 "explosion" effect in one short.',
              hint: 'Keep explosions to the single biggest moment.',
            });
          }
        }
        if (fx.id === 'rain') {
          rainCount++;
          if (rainCount === 2) {
            issues.push({
              code: 'TOO_MANY_RAIN',
              severity: 'warning',
              path: fxPath,
              message: 'More than 1 "rain" effect in one short.',
              hint: 'Use rain once for the stormy beat.',
            });
          }
        }
      }
    }

    // Explainer insert target validation
    if (shot.insert && shot.insert.length > 0) {
      for (let iIdx = 0; iIdx < shot.insert.length; iIdx++) {
        const ins = shot.insert[iIdx];
        if (ins.on !== undefined) {
          const validOn =
            actorIds.has(ins.on) ||
            propIds.has(ins.on) ||
            Boolean(setDef && anchors[ins.on]);
          if (!validOn) {
            issues.push({
              code: 'UNKNOWN_INSERT_TARGET',
              severity: 'error',
              path: `${shotPath}.insert[${iIdx}].on`,
              message: `Insert "${ins.id}" target "${ins.on}" is not an actor, prop instance, or set anchor.`,
            });
          }
        }
      }
    }

    // Per-shot walk & stationary clip normalized ranges for intra-shot overlap check
    const shotWalkRanges = new Map<string, Array<{ a0: number; a1: number; path: string }>>();
    const shotClipRanges = new Map<string, Array<{ a0: number; a1: number; path: string }>>();

    // Check pending getUp warning for actors who fell in an earlier shot
    if (pendingGetUp.size > 0) {
      for (const actorId of [...pendingGetUp]) {
        const hasGetUp = shot.acts.some((a) => a.actor === actorId && a.do === 'getUp');
        if (hasGetUp) {
          pendingGetUp.delete(actorId);
          continue;
        }
        const isActive =
          shot.acts.some((a) => a.actor === actorId) ||
          shot.line?.actor === actorId ||
          shot.focus === actorId ||
          shot.focus === 'group' ||
          shot.framing === 'wide';
        if (isActive) {
          issues.push({
            code: 'ACT_NEEDS_GET_UP',
            severity: 'warning',
            path: shotPath,
            message: `Actor "${actorId}" fell in an earlier shot and appears here without "getUp".`,
            hint: `Add a "getUp" act for "${actorId}" before resuming standing action.`,
          });
          pendingGetUp.delete(actorId);
        }
      }
    }

    for (let aIdx = 0; aIdx < shot.acts.length; aIdx++) {
      const act = shot.acts[aIdx];
      const actPath = `${shotPath}.acts[${aIdx}]`;

      if (!actorIds.has(act.actor)) {
        issues.push({
          code: 'UNKNOWN_ACTOR',
          severity: 'error',
          path: `${actPath}.actor`,
          message: `Act references unknown actor "${act.actor}".`,
        });
      }

      const target = act.to;
      if (NEEDS_TARGET_ACTS.has(act.do)) {
        if (!target || target.trim().length === 0) {
          issues.push({
            code: 'ACT_NEEDS_TARGET',
            severity: 'error',
            path: `${actPath}.to`,
            message: `Action "${act.do}" requires a "to" target.`,
          });
        } else if (act.do === 'walk') {
          if (actorIds.has(target) && (!setDef || !anchors[target])) {
            issues.push({
              code: 'ACT_TARGET_INVALID',
              severity: 'error',
              path: `${actPath}.to`,
              message: `Walk target "${target}" is an actor id, but "walk" requires a set anchor id.`,
              hint: `Pick an anchor on ${spec.setId}: ${Object.keys(anchors).join(', ')}.`,
            });
          } else if (setDef && !anchors[target]) {
            issues.push({
              code: 'UNKNOWN_ANCHOR',
              severity: 'error',
              path: `${actPath}.to`,
              message: `Unknown walk target anchor "${target}" on set "${spec.setId}".`,
            });
          }
        } else {
          // point / look / turn accept anchor id OR actor id
          const validTarget = actorIds.has(target) || Boolean(setDef && anchors[target]);
          if (setDef && !validTarget) {
            issues.push({
              code: 'UNKNOWN_ANCHOR',
              severity: 'error',
              path: `${actPath}.to`,
              message: `Target "${target}" for "${act.do}" is neither an actor id nor an anchor id.`,
            });
          }
        }
      }

      if (act.style !== undefined && act.do !== 'walk') {
        issues.push({
          code: 'ACT_STYLE_ONLY_WALK',
          severity: 'error',
          path: `${actPath}.style`,
          message: `Act "${act.do}" cannot use "style"; only "walk" accepts style ("run", "sneak", "crawl").`,
          hint: 'Remove "style" or change "do" to "walk".',
        });
      }

      // Prop-aware act checks
      if (PROP_REF_ACTS.has(act.do)) {
        const refId = act.to;
        if (!refId || !propIds.has(refId)) {
          issues.push({
            code: 'UNKNOWN_PROP_REF',
            severity: 'error',
            path: `${actPath}.to`,
            message: `Prop act "${act.do}" references unknown prop instance "${refId ?? ''}".`,
            hint: 'Add the prop instance to top-level props[] and reference its id.',
          });
        } else {
          const def = getProp(propIds.get(refId)!);
          if (!propMatchesAct(def, act.do)) {
            issues.push({
              code: 'PROP_MISMATCH',
              severity: 'warning',
              path: `${actPath}.to`,
              message: `Prop "${refId}" (${propIds.get(refId)}) may not match act "${act.do}".`,
            });
          }
          if (act.do === 'pickUp') {
            const actorP = actorPosXZ.get(act.actor);
            const propP = propPosXZ.get(refId);
            if (actorP && propP) {
              const distD = Math.hypot(actorP[0] - propP[0], actorP[1] - propP[1]) / dScale;
              if (distD > 1.4) {
                issues.push({
                  code: 'PROP_FAR',
                  severity: 'warning',
                  path: actPath,
                  message: `Actor "${act.actor}" is ${distD.toFixed(1)} D from prop "${refId}" during pickUp (> 1.4 D).`,
                });
              }
            }
          }
          if (act.do === 'climbLadder' && !propPlacedAnchor.has(refId)) {
            issues.push({
              code: 'PROP_NOT_AVAILABLE',
              severity: 'warning',
              path: actPath,
              message: `climbLadder expects "${refId}" to be placed at an anchor.`,
            });
          }
        }
      }

      const defWin = getDefaultActWindow(act.do, shot.seconds);
      const at = act.at ?? defWin.at;
      const span = act.span ?? defWin.span;
      const a0 = at;
      const a1 = Math.min(1, at + span);

      if (isStationaryClipAct(act.do)) {
        const existingClips = shotClipRanges.get(act.actor) ?? [];
        for (const prev of existingClips) {
          if (a0 < prev.a1 - 1e-6 && prev.a0 < a1 - 1e-6) {
            issues.push({
              code: 'ACT_CLIP_OVERLAP',
              severity: 'warning',
              path: actPath,
              message: `Actor "${act.actor}" has overlapping clip acts in shot ${sIdx}.`,
              hint: 'Stagger "at" / "span" so clips play one after another.',
            });
            break;
          }
        }
        existingClips.push({ a0, a1, path: actPath });
        shotClipRanges.set(act.actor, existingClips);
      }

      if (act.do === 'walk') {
        // Overlap within shot
        const existingNorm = shotWalkRanges.get(act.actor) ?? [];
        for (const prev of existingNorm) {
          if (a0 < prev.a1 - 1e-6 && prev.a0 < a1 - 1e-6) {
            issues.push({
              code: 'LOCOMOTION_OVERLAP',
              severity: 'error',
              path: actPath,
              message: `Actor "${act.actor}" has overlapping walk acts in shot ${sIdx}.`,
            });
            break;
          }
        }
        existingNorm.push({ a0, a1, path: actPath });
        shotWalkRanges.set(act.actor, existingNorm);

        // Overlap in frame space
        const wf0 = shotStart + Math.round(a0 * shotFrameLen);
        const wf1 = Math.max(wf0 + 1, shotStart + Math.round(a1 * shotFrameLen));
        const existingFrames = actorWalkFrames.get(act.actor) ?? [];
        for (const prev of existingFrames) {
          if (wf0 < prev.f1 && prev.f0 < wf1) {
            issues.push({
              code: 'LOCOMOTION_OVERLAP',
              severity: 'error',
              path: actPath,
              message: `Actor "${act.actor}" walk frame window [${wf0}, ${wf1}] overlaps an earlier walk.`,
            });
            break;
          }
        }
        existingFrames.push({ f0: wf0, f1: wf1, path: actPath });
        actorWalkFrames.set(act.actor, existingFrames);

        // Speed check & position tracking
        if (target && anchors[target]) {
          const dest = anchors[target].pos;
          const prevPos = actorPosXZ.get(act.actor);
          if (prevPos) {
            const dist = Math.hypot(dest[0] - prevPos[0], dest[2] - prevPos[1]);
            const walkSec = shot.seconds * Math.max(0.05, span);
            const speed = dist / walkSec;
            if (speed > WALK_SPEED_LIMIT_M_PER_S) {
              issues.push({
                code: 'WALK_TOO_FAST',
                severity: 'error',
                path: actPath,
                message: `Walk distance ${dist.toFixed(2)}m in ${walkSec.toFixed(2)}s (${speed.toFixed(2)} m/s) exceeds ${WALK_SPEED_LIMIT_M_PER_S} m/s.`,
                hint: 'Increase shot.seconds, widen walk span, or pick a closer anchor.',
              });
            }
          }
          actorPosXZ.set(act.actor, [dest[0], dest[2]]);
          actorAnchor.set(act.actor, target);
        }
      }
    }

    // Update fall / getUp recovery state after scanning this shot's acts
    const sortedShotActs = [...shot.acts].sort(
      (x, y) =>
        (x.at ?? getDefaultActWindow(x.do, shot.seconds).at) -
        (y.at ?? getDefaultActWindow(y.do, shot.seconds).at)
    );
    for (const act of sortedShotActs) {
      if (!actorIds.has(act.actor)) continue;
      if (FALL_ACTS.has(act.do)) {
        pendingGetUp.add(act.actor);
      } else if (act.do === 'getUp') {
        pendingGetUp.delete(act.actor);
      }
    }

    // Line checks
    if (shot.line) {
      lineCount++;
      const trimmed = shot.line.text.trim();
      if (trimmed.length > 0) {
        anyNonEmptyLine = true;
        if (BENGALI_CHAR_RE.test(trimmed)) {
          anyBengaliLine = true;
          if (spec.language === 'en') {
            issues.push({
              code: 'LANGUAGE_MISMATCH',
              severity: 'warning',
              path: `${shotPath}.line.text`,
              message: 'Line contains Bengali script while language is "en".',
            });
          }
        }
      }

      if (!actorIds.has(shot.line.actor)) {
        issues.push({
          code: 'UNKNOWN_ACTOR',
          severity: 'error',
          path: `${shotPath}.line.actor`,
          message: `Line references unknown actor "${shot.line.actor}".`,
        });
      }

      if (!voiceSynced) {
        const win = lineWindowForShot(shotStart, shotEnd, shot.line.at ?? 0.08);
        const cues = wordsForLine(trimmed, win.f0, win.f1);
        const winSec = Math.max(0.1, (win.f1 - win.f0) / 30);
        const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
        if (cues === null || wordCount / winSec > LIMITS.maxWordsPerSecond) {
          issues.push({
            code: 'LINE_TOO_LONG',
            severity: 'error',
            path: `${shotPath}.line.text`,
            message: `Line has too many words (${wordCount}) for ${shot.seconds}s shot (max ${LIMITS.maxWordsPerSecond} words/s and >= 8f/word).`,
            hint: 'Shorten the line or lengthen the shot.',
          });
        }
      }

      // Speaker visibility warning
      const speakerAtAnchor = actorAnchor.get(shot.line.actor);
      const focusCoversSpeaker =
        shot.focus === 'group' ||
        shot.focus === shot.line.actor ||
        (speakerAtAnchor !== undefined && shot.focus === speakerAtAnchor);
      if (!focusCoversSpeaker && shot.framing !== 'wide') {
        issues.push({
          code: 'SPEAKER_NOT_VISIBLE',
          severity: 'warning',
          path: `${shotPath}.focus`,
          message: `Speaker "${shot.line.actor}" may not be framed when focus is "${shot.focus}" (${shot.framing}).`,
          hint: 'Focus on the speaker, "group", or use "wide" framing.',
        });
      }
    }
  }

  if (lineCount === 0) {
    issues.push({
      code: 'NO_DIALOGUE',
      severity: 'warning',
      path: 'shots',
      message: 'None of the shots have dialogue lines.',
      hint: 'Add at least 2 spoken lines for subtitle pacing.',
    });
  } else if (spec.language === 'bn' && anyNonEmptyLine && !anyBengaliLine) {
    issues.push({
      code: 'LANGUAGE_MISMATCH',
      severity: 'warning',
      path: 'language',
      message: 'Language is "bn" but no dialogue line contains Bengali script.',
    });
  }

  if (spec.shots.length > 0) {
    const lastShot = spec.shots[spec.shots.length - 1];
    if (lastShot.acts.length === 0 && !lastShot.line) {
      issues.push({
        code: 'STATIC_ENDING',
        severity: 'warning',
        path: `shots[${spec.shots.length - 1}]`,
        message: 'Final shot has no acts and no dialogue line.',
        hint: 'Add a closing reaction, wave, nod, or final line.',
      });
    }
  }

  if (spec.shots.length > 0 && fxShotCount / spec.shots.length > 0.4) {
    issues.push({
      code: 'FX_TOO_MANY',
      severity: 'warning',
      path: 'shots',
      message: `${fxShotCount}/${spec.shots.length} shots use effects (> 40% guideline).`,
      hint: 'Keep effects selective so key beats stand out.',
    });
  }

  return issues;
}
