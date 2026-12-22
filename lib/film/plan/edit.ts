// Pure shot camera editor: only framing, move, focus, side, height, transition are editable.
import { compileSpec } from '../../shortkit/spec/compile.ts';
import {
  FRAMING,
  HEIGHT,
  MOVE,
  SIDE,
  TRANSITION,
  type ShotSpec,
} from '../../shortkit/spec/schema.ts';
import { validateSpec } from '../../shortkit/spec/validate.ts';
import type { ScenePlan } from '../types.ts';

export interface ShotEditPatch {
  framing?: ShotSpec['framing'];
  move?: ShotSpec['move'];
  focus?: string;
  from?: string;
  side?: ShotSpec['side'];
  height?: ShotSpec['height'];
  transition?: ShotSpec['transition'];
}

export interface ShotEditResult {
  ok: boolean;
  scenePlan: ScenePlan;
  error?: string;
}

function inList<T extends string>(arr: readonly T[], v: unknown): v is T {
  return typeof v === 'string' && (arr as readonly string[]).includes(v);
}

/**
 * Applies a camera-only edit to a single shot inside a ScenePlan.
 * Timing, spoken text, dialogue speaker, and word cues are NEVER changed.
 */
export function applyShotEdit(
  scenePlan: ScenePlan,
  shotIndex: number,
  patch: ShotEditPatch
): ShotEditResult {
  if (!scenePlan.spec) {
    return { ok: false, scenePlan, error: 'This scene does not have a plan yet.' };
  }
  const spec = scenePlan.spec;
  if (shotIndex < 0 || shotIndex >= spec.shots.length) {
    return { ok: false, scenePlan, error: 'Shot index is out of range.' };
  }

  const current = spec.shots[shotIndex];
  const nextShot: ShotSpec = {
    ...current,
    ...(inList(FRAMING, patch.framing) ? { framing: patch.framing } : {}),
    ...(inList(MOVE, patch.move) ? { move: patch.move } : {}),
    ...(inList(SIDE, patch.side) ? { side: patch.side } : {}),
    ...(inList(HEIGHT, patch.height) ? { height: patch.height } : {}),
    ...(inList(TRANSITION, patch.transition)
      ? { transition: shotIndex === 0 ? 'cut' : patch.transition }
      : {}),
    ...(typeof patch.focus === 'string' && patch.focus.trim().length > 0
      ? { focus: patch.focus.trim().slice(0, 24) }
      : {}),
    ...(patch.from !== undefined
      ? { from: patch.from.trim().slice(0, 16) || undefined }
      : {}),
  };

  if (nextShot.framing !== 'ots') {
    delete nextShot.from;
  }

  // Enforce immutability of timing/lines/acts/fx/insert
  nextShot.seconds = current.seconds;
  nextShot.line = current.line;
  nextShot.acts = current.acts;
  nextShot.fx = current.fx;
  nextShot.insert = current.insert;

  const candidateSpec = {
    ...spec,
    shots: spec.shots.map((s, idx) => (idx === shotIndex ? nextShot : s)),
  };

  const issues = validateSpec(candidateSpec, { voiceSynced: true });
  const errors = issues.filter((i) => i.severity === 'error');
  if (errors.length > 0) {
    return {
      ok: false,
      scenePlan,
      error: errors[0].message,
    };
  }

  try {
    compileSpec(candidateSpec, { voice: { words: scenePlan.words } });
  } catch (err) {
    return {
      ok: false,
      scenePlan,
      error: err instanceof Error ? err.message : 'Camera change could not be compiled.',
    };
  }

  const warnings = issues.filter((i) => i.severity === 'warning').length;
  return {
    ok: true,
    scenePlan: {
      ...scenePlan,
      spec: candidateSpec,
      warnings,
      edited: true,
    },
  };
}
