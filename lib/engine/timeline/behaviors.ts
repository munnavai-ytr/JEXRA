import type { Behavior } from '../spec/types';
import { clamp, noise1, type Vec3 } from '../util/rng';

export interface BehaviorTransformState {
  pos: Vec3;
  rotDeg: Vec3;
  scale: Vec3;
}

export interface BehaviorContext {
  localT: number;
  seed: number;
  nodeId: string;
  lookupNodePos?: (nodeId: string) => Vec3 | undefined;
}

const TWO_PI = Math.PI * 2;

function axisIndex(axis: 'x' | 'y' | 'z'): 0 | 1 | 2 {
  return axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
}

/**
 * Pure evaluator for one behavior applied on top of a transform state.
 * Mutates a cloned result and returns it.
 */
export function evaluateBehavior(
  behavior: Behavior,
  state: BehaviorTransformState,
  ctx: BehaviorContext
): BehaviorTransformState {
  const pos: Vec3 = [state.pos[0], state.pos[1], state.pos[2]];
  const rotDeg: Vec3 = [state.rotDeg[0], state.rotDeg[1], state.rotDeg[2]];
  const scale: Vec3 = [state.scale[0], state.scale[1], state.scale[2]];

  switch (behavior.type) {
    case 'spin': {
      const idx = axisIndex(behavior.axis);
      rotDeg[idx] += behavior.rps * 360 * ctx.localT;
      break;
    }
    case 'bob': {
      const idx = axisIndex(behavior.axis);
      const offset = behavior.amp * Math.sin(TWO_PI * behavior.hz * ctx.localT + (behavior.phase ?? 0));
      pos[idx] += offset;
      break;
    }
    case 'orbit': {
      const angle = TWO_PI * behavior.rps * ctx.localT + (behavior.phase ?? 0);
      const hOffset = behavior.heightAmp ? behavior.heightAmp * Math.sin(angle) : 0;
      pos[0] = behavior.center[0] + Math.cos(angle) * behavior.radius;
      pos[1] = behavior.center[1] + hOffset;
      pos[2] = behavior.center[2] + Math.sin(angle) * behavior.radius;
      break;
    }
    case 'shake': {
      const x = ctx.localT * behavior.hz;
      pos[0] += noise1(ctx.seed, `${ctx.nodeId}:x`, x) * behavior.amp;
      pos[1] += noise1(ctx.seed, `${ctx.nodeId}:y`, x) * behavior.amp;
      pos[2] += noise1(ctx.seed, `${ctx.nodeId}:z`, x) * behavior.amp;
      break;
    }
    case 'pulse': {
      const mult = clamp(1 + behavior.amp * Math.sin(TWO_PI * behavior.hz * ctx.localT), 0.001, 100);
      scale[0] *= mult;
      scale[1] *= mult;
      scale[2] *= mult;
      break;
    }
    case 'follow': {
      const targetPos = ctx.lookupNodePos?.(behavior.nodeId);
      if (targetPos) {
        pos[0] = targetPos[0] + behavior.offset[0];
        pos[1] = targetPos[1] + behavior.offset[1];
        pos[2] = targetPos[2] + behavior.offset[2];
      }
      break;
    }
  }

  return { pos, rotDeg, scale };
}

export function applyBehaviors(
  behaviors: readonly Behavior[] | undefined,
  initial: BehaviorTransformState,
  ctx: BehaviorContext
): BehaviorTransformState {
  if (!behaviors || behaviors.length === 0) {
    return initial;
  }
  let current = initial;
  for (let i = 0; i < behaviors.length; i += 1) {
    current = evaluateBehavior(behaviors[i], current, ctx);
  }
  return current;
}
