import {
  CAPTION_ANIM_SPEED_DEFAULT,
  CAPTION_ANIM_SPEED_MAX,
  CAPTION_ANIM_SPEED_MIN,
  CaptionLookSchema,
  CaptionsSchema,
  type CaptionAnim,
  type CaptionAnimOut,
  type CaptionBox,
  type CaptionFont,
  type CaptionLook,
  type CaptionOutline,
  type Captions,
} from '@/lib/engine';
import {
  CAPTION_COLORS,
  CAPTION_POSITIONS,
  CAPTION_SIZES,
  DEFAULT_CAPTION_STYLE,
  MAX_CAPTION_STYLE_ID_LEN,
  captionStyleId,
  clampCaptionSizeStep,
  parseCaptionStyleId,
  type CaptionColor,
  type CaptionPosition,
  type CaptionSize,
  type CaptionStyleSpec,
} from '@/lib/render3d/captions';

export type AiCaptionLookResetKey =
  | 'font'
  | 'anim'
  | 'animOut'
  | 'animSpeed'
  | 'outline'
  | 'box'
  | 'basic';

export interface AiCaptionStyleInput {
  mode?: 'none' | 'words';
  preset?: string;
  size?: CaptionSize;
  color?: CaptionColor;
  position?: CaptionPosition;
  sizeDelta?: -2 | -1 | 1 | 2;
}

export interface AiCaptionLookInput {
  font?: CaptionFont;
  anim?: CaptionAnim;
  animOut?: CaptionAnimOut;
  animSpeed?: number;
  outline?: CaptionOutline;
  box?: CaptionBox;
  dx?: number;
  dy?: number;
  zoom?: number;
  rotate?: number;
  reset?: readonly AiCaptionLookResetKey[];
}

export type AiCaptionUpdateResult =
  | { ok: true; captions: Captions; changed: boolean; label: string }
  | { ok: false; error: string };

const VALID_SIZE_SET = new Set<string>(CAPTION_SIZES);
const VALID_COLOR_SET = new Set<string>(CAPTION_COLORS);
const VALID_POS_SET = new Set<string>(CAPTION_POSITIONS);

function roundTo(n: number, decimals: number): number {
  const factor = 10 ** decimals;
  const r = Math.round(n * factor) / factor;
  return Object.is(r, -0) ? 0 : r;
}

export function normalizeAiCaptionLook(raw: CaptionLook | undefined): CaptionLook | undefined {
  if (!raw) return undefined;
  const check = CaptionLookSchema.safeParse(raw);
  if (!check.success) return undefined;
  const v = check.data;
  const out: CaptionLook = {};

  if (v.font && v.font !== 'standard') out.font = v.font;
  if (v.anim && v.anim !== 'none') out.anim = v.anim;
  if (v.animOut && v.animOut !== 'none') out.animOut = v.animOut;
  if (
    v.animSpeed !== undefined &&
    Math.abs(v.animSpeed - CAPTION_ANIM_SPEED_DEFAULT) >= 0.01
  ) {
    out.animSpeed = Math.max(
      CAPTION_ANIM_SPEED_MIN,
      Math.min(CAPTION_ANIM_SPEED_MAX, roundTo(v.animSpeed, 2))
    );
  }
  if (v.outline && v.outline !== 'normal') out.outline = v.outline;
  if (v.box && v.box !== 'none') out.box = v.box;
  if (v.dx !== undefined && Math.abs(v.dx) >= 0.001) out.dx = roundTo(v.dx, 3);
  if (v.dy !== undefined && Math.abs(v.dy) >= 0.001) out.dy = roundTo(v.dy, 3);
  if (v.zoom !== undefined && Math.abs(v.zoom - 1) >= 0.005) out.zoom = roundTo(v.zoom, 2);
  if (v.rotate !== undefined && Math.abs(v.rotate) >= 0.1) out.rotate = roundTo(v.rotate, 1);

  return Object.keys(out).length > 0 ? out : undefined;
}

function resolveStylePreset(
  currentPreset: string | undefined,
  input: AiCaptionStyleInput
): { ok: true; nextPreset: string } | { ok: false; error: string } {
  if (input.preset !== undefined) {
    const clean = input.preset.trim().toLowerCase();
    if (!clean || clean.length > MAX_CAPTION_STYLE_ID_LEN) {
      return { ok: false, error: 'Caption style preset is not valid.' };
    }
    const parsed = parseCaptionStyleId(clean);
    if (!parsed) {
      return { ok: false, error: `Unknown caption style "${input.preset}".` };
    }
    return {
      ok: true,
      nextPreset: clean === 'default' ? 'default' : captionStyleId(parsed),
    };
  }

  const base: CaptionStyleSpec =
    parseCaptionStyleId(currentPreset) ?? { ...DEFAULT_CAPTION_STYLE };

  let nextSize = input.size && VALID_SIZE_SET.has(input.size) ? input.size : base.size;
  if (input.sizeDelta !== undefined) {
    nextSize = clampCaptionSizeStep(nextSize, input.sizeDelta);
  }
  const nextColor =
    input.color && VALID_COLOR_SET.has(input.color) ? input.color : base.color;
  const nextPosition =
    input.position && VALID_POS_SET.has(input.position)
      ? input.position
      : base.position;

  const nextSpec: CaptionStyleSpec = {
    size: nextSize,
    color: nextColor,
    position: nextPosition,
  };

  if (
    nextSpec.size === DEFAULT_CAPTION_STYLE.size &&
    nextSpec.color === DEFAULT_CAPTION_STYLE.color &&
    nextSpec.position === DEFAULT_CAPTION_STYLE.position
  ) {
    return { ok: true, nextPreset: 'default' };
  }

  return { ok: true, nextPreset: captionStyleId(nextSpec) };
}

export function applyAiCaptionStyle(
  captions: Captions,
  input: AiCaptionStyleInput
): AiCaptionUpdateResult {
  const hasStyleChange =
    input.preset !== undefined ||
    input.size !== undefined ||
    input.color !== undefined ||
    input.position !== undefined ||
    input.sizeDelta !== undefined;

  const nextMode = input.mode ?? captions.mode;
  let nextPreset = captions.stylePreset ?? 'default';

  if (hasStyleChange) {
    const resolved = resolveStylePreset(captions.stylePreset, input);
    if (!resolved.ok) return resolved;
    nextPreset = resolved.nextPreset;
  }

  const prevPreset = captions.stylePreset ?? 'default';
  const changed = nextMode !== captions.mode || nextPreset !== prevPreset;

  if (!changed) {
    return {
      ok: true,
      captions,
      changed: false,
      label: 'Captions already match that style.',
    };
  }

  const candidate: Captions = {
    ...captions,
    mode: nextMode,
    ...(nextPreset && nextPreset !== 'default'
      ? { stylePreset: nextPreset }
      : { stylePreset: 'default' }),
  };

  const parsed = CaptionsSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Caption style is not valid.',
    };
  }

  const descParts: string[] = [];
  if (input.mode === 'none') descParts.push('hide captions');
  else if (input.mode === 'words' && captions.mode === 'none') descParts.push('show captions');
  if (typeof input.color === 'string' && VALID_COLOR_SET.has(input.color)) {
    descParts.push(input.color);
  }
  if (typeof input.size === 'string' && VALID_SIZE_SET.has(input.size)) {
    descParts.push(`size ${input.size.toUpperCase()}`);
  } else if (input.sizeDelta !== undefined) {
    descParts.push(input.sizeDelta > 0 ? 'bigger' : 'smaller');
  }
  if (typeof input.position === 'string' && VALID_POS_SET.has(input.position)) {
    descParts.push(input.position);
  }
  if (typeof input.preset === 'string' && descParts.length === 0) descParts.push(input.preset);

  return {
    ok: true,
    captions: parsed.data,
    changed: true,
    label:
      descParts.length > 0
        ? `Update captions (${descParts.join(', ')})`
        : 'Update caption style',
  };
}

export function applyAiCaptionLook(
  captions: Captions,
  input: AiCaptionLookInput
): AiCaptionUpdateResult {
  const { reset, ...patchFields } = input;
  const check = CaptionLookSchema.safeParse(patchFields);
  if (!check.success) {
    return {
      ok: false,
      error: check.error.issues[0]?.message ?? 'Caption look setting is not valid.',
    };
  }

  const prevNormalized = normalizeAiCaptionLook(captions.look);
  const draft: CaptionLook = prevNormalized ? { ...prevNormalized } : {};

  if (reset) {
    for (const key of reset) {
      if (key === 'basic') {
        delete draft.dx;
        delete draft.dy;
        delete draft.zoom;
        delete draft.rotate;
      } else {
        delete draft[key];
      }
    }
  }

  Object.assign(draft, check.data);
  const nextNormalized = normalizeAiCaptionLook(draft);

  const same = JSON.stringify(prevNormalized ?? {}) === JSON.stringify(nextNormalized ?? {});
  if (same) {
    return {
      ok: true,
      captions,
      changed: false,
      label: 'Caption look already matches that setting.',
    };
  }

  const candidate: Captions = {
    ...captions,
    ...(nextNormalized ? { look: nextNormalized } : {}),
  };
  if (!nextNormalized) {
    delete candidate.look;
  }

  const parsed = CaptionsSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Caption look could not be validated.',
    };
  }

  const details: string[] = [];
  if (check.data.font) details.push(`font ${check.data.font}`);
  if (check.data.anim) details.push(`${check.data.anim.replace('_', ' ')} in`);
  if (check.data.animOut) details.push(`${check.data.animOut.replace('_', ' ')} out`);
  if (check.data.animSpeed !== undefined) details.push(`${check.data.animSpeed}x speed`);
  if (check.data.outline) details.push(`${check.data.outline} outline`);
  if (check.data.box) details.push(`${check.data.box} box`);
  if (check.data.zoom !== undefined) details.push(`${check.data.zoom}x zoom`);
  if (check.data.rotate !== undefined) details.push(`rotate ${check.data.rotate}deg`);
  if (check.data.dx !== undefined || check.data.dy !== undefined) details.push('position');

  return {
    ok: true,
    captions: parsed.data,
    changed: true,
    label:
      details.length > 0
        ? `Update caption look (${details.join(', ')})`
        : 'Update caption look',
  };
}
