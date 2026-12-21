import type { Face } from '../kit/character/skeleton';

export const EXPRESSION_IDS = [
  'neutral',
  'smirk',
  'grin',
  'shocked',
  'angry',
  'worried',
  'happyClosed',
  'sleepy',
  'cool',
  'talk',
] as const;

export type ExpressionId = (typeof EXPRESSION_IDS)[number];

export interface ExpressionMeta {
  id: ExpressionId;
  label: string;
  note: string;
}

export const EXPRESSION_META: Record<ExpressionId, ExpressionMeta> = {
  neutral: {
    id: 'neutral',
    label: 'Neutral',
    note: 'Character resting face',
  },
  smirk: {
    id: 'smirk',
    label: 'Smirk',
    note: 'Side smirk, calm lids',
  },
  grin: {
    id: 'grin',
    label: 'Grin',
    note: 'Big laughing grin with arc eyes',
  },
  shocked: {
    id: 'shocked',
    label: 'Shocked',
    note: 'Wide O eyes, open o mouth, raised brows',
  },
  angry: {
    id: 'angry',
    label: 'Angry',
    note: 'Tilted brows down, tight line mouth',
  },
  worried: {
    id: 'worried',
    label: 'Worried',
    note: 'Wavy mouth, upturned brows (sweat drop not yet in engine)',
  },
  happyClosed: {
    id: 'happyClosed',
    label: 'Happy',
    note: 'Closed arc eyes and warm smile',
  },
  sleepy: {
    id: 'sleepy',
    label: 'Sleepy',
    note: 'Heavy half-lidded moon eyes, flat mouth',
  },
  cool: {
    id: 'cool',
    label: 'Cool',
    note: 'Half-lidded line/moon eyes and smirk (sunglasses not yet in engine)',
  },
  talk: {
    id: 'talk',
    label: 'Talk',
    note: 'Mid-syllable open mouth for speaking beats',
  },
};

/**
 * Pure Face field patches mapped strictly to existing engine `Face` capabilities.
 * `neutral` leaves the character's own resting face intact.
 */
export const EXPRESSION_PRESETS: Record<ExpressionId, Partial<Face>> = {
  neutral: {},
  smirk: {
    eyes: 'moon',
    lid: 0.45,
    blink: 0,
    mouth: 'smirk',
    mouthTilt: 0.14,
    mouthScale: 1.05,
    mouthOpen: 1,
    brows: { ang: -0.06, height: 0.015 },
  },
  grin: {
    eyes: 'arc',
    blink: 0,
    mouth: 'laugh',
    mouthOpen: 0.9,
    mouthScale: 1.05,
    mouthTilt: 0,
    brows: { ang: 0.14, height: 0.045 },
  },
  shocked: {
    eyes: 'O',
    blink: 0,
    mouth: 'o',
    mouthOpen: 1,
    mouthScale: 1.15,
    mouthTilt: 0,
    brows: { ang: 0.08, height: 0.075 },
  },
  angry: {
    eyes: 'moon',
    lid: 0.65,
    blink: 0,
    mouth: 'line',
    mouthTilt: -0.06,
    mouthScale: 1.1,
    mouthOpen: 0.9,
    brows: { ang: -0.28, height: -0.025 },
  },
  worried: {
    eyes: 'O',
    blink: 0,
    mouth: 'wavy',
    mouthTilt: 0,
    mouthScale: 0.95,
    mouthOpen: 1,
    brows: { ang: 0.24, height: 0.045 },
  },
  happyClosed: {
    eyes: 'arc',
    blink: 0,
    mouth: 'smile',
    mouthTilt: 0,
    mouthScale: 1.05,
    mouthOpen: 1,
    brows: { ang: 0.12, height: 0.04 },
  },
  sleepy: {
    eyes: 'moon',
    lid: 0.24,
    blink: 0.35,
    mouth: 'line',
    mouthTilt: 0,
    mouthScale: 0.85,
    mouthOpen: 0.6,
    brows: { ang: 0.04, height: -0.02 },
  },
  cool: {
    eyes: 'line',
    blink: 0,
    mouth: 'smirk',
    mouthTilt: 0.12,
    mouthScale: 1.0,
    mouthOpen: 1,
    brows: { ang: -0.08, height: 0.01 },
  },
  talk: {
    eyes: 'O',
    blink: 0,
    mouth: 'talk',
    mouthTilt: 0,
    mouthScale: 1,
    mouthOpen: 1,
    talk: { w: 0.2, h: 0.14, teeth: 1, tongue: 1 },
    brows: { ang: 0.06, height: 0.025 },
  },
};

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

function clampFace(raw: Face): Face {
  const out: Face = { ...raw };
  if (out.lid !== undefined) out.lid = clampNum(out.lid, 0, 1);
  if (out.blink !== undefined) out.blink = clampNum(out.blink, 0, 1);
  if (out.mouthScale !== undefined) out.mouthScale = clampNum(out.mouthScale, 0.2, 2.0);
  if (out.mouthTilt !== undefined) out.mouthTilt = clampNum(out.mouthTilt, -0.8, 0.8);
  if (out.mouthX !== undefined) out.mouthX = clampNum(out.mouthX, -0.35, 0.35);
  if (out.mouthOpen !== undefined) out.mouthOpen = clampNum(out.mouthOpen, 0, 1);
  if (out.eyesY !== undefined) out.eyesY = clampNum(out.eyesY, -0.25, 0.25);
  if (out.brows) {
    out.brows = {
      ang: clampNum(out.brows.ang, -0.8, 0.8),
      height: clampNum(out.brows.height, -0.15, 0.2),
    };
  }
  if (out.talk) {
    out.talk = {
      w: clampNum(out.talk.w, 0.02, 0.4),
      h: clampNum(out.talk.h, 0, 0.3),
      ...(out.talk.teeth !== undefined ? { teeth: clampNum(out.talk.teeth, 0, 1) } : {}),
      ...(out.talk.tongue !== undefined ? { tongue: clampNum(out.talk.tongue, 0, 1) } : {}),
      ...(out.talk.round !== undefined ? { round: clampNum(out.talk.round, 0, 1) } : {}),
    };
  }
  if (out.look) {
    out.look = [clampNum(out.look[0], -1, 1), clampNum(out.look[1], -1, 1)];
  }
  return out;
}

/**
 * Purely merges an expression preset and optional per-character override onto a resting `Face`.
 * Always returns a fresh `Face` object with numeric fields clamped to safe engine ranges.
 */
export function applyExpression(
  baseFace: Face,
  id: ExpressionId,
  overrides?: Partial<Face>
): Face {
  const preset = EXPRESSION_PRESETS[id] ?? {};
  const merged: Face = {
    ...baseFace,
    ...preset,
    ...(overrides ?? {}),
  };

  if (baseFace.brows || preset.brows || overrides?.brows) {
    if (overrides && 'brows' in overrides && overrides.brows === null) {
      merged.brows = null;
    } else if (!overrides?.brows && 'brows' in preset && preset.brows === null) {
      merged.brows = null;
    } else if (overrides?.brows) {
      merged.brows = { ...overrides.brows };
    } else if (preset.brows) {
      merged.brows = { ...preset.brows };
    } else if (baseFace.brows) {
      merged.brows = { ...baseFace.brows };
    }
  }

  if (merged.talk) merged.talk = { ...merged.talk };
  if (merged.look) merged.look = [merged.look[0], merged.look[1]];
  if (merged.patch) merged.patch = { ...merged.patch };
  if (merged.markEye) merged.markEye = { ...merged.markEye };
  if (merged.cigar) merged.cigar = { ...merged.cigar };

  return clampFace(merged);
}
