import {
  CAPTION_ANIM_SPEED_DEFAULT,
  CAPTION_ANIM_SPEED_MAX,
  CAPTION_ANIM_SPEED_MIN,
  CAPTION_IN_ANIM_IDS,
  CAPTION_OUT_ANIM_IDS,
  clamp,
  ease,
  type CaptionAnim,
  type CaptionAnimOut,
} from '@/lib/engine';

export const CAPTION_IN_ANIMS = CAPTION_IN_ANIM_IDS;
export type CaptionAnimId = CaptionAnim;

export const CAPTION_OUT_ANIMS = CAPTION_OUT_ANIM_IDS;
export type CaptionOutAnimId = CaptionAnimOut;

export {
  CAPTION_ANIM_SPEED_DEFAULT,
  CAPTION_ANIM_SPEED_MAX,
  CAPTION_ANIM_SPEED_MIN,
};

export const CAPTION_IN_WINDOW_MAX = 0.6;
export const CAPTION_OUT_BASE_WINDOW = 0.25;
export const CAPTION_OUT_WINDOW_MAX = 0.4;

export const CAPTION_IN_ANIM_LABELS: Record<CaptionAnimId, string> = {
  none: 'None',
  fade: 'Fade',
  pop: 'Pop',
  rise: 'Rise',
  drop: 'Drop',
  slide_left: 'Slide left',
  slide_right: 'Slide right',
  zoom_in: 'Zoom in',
  bounce: 'Bounce',
  spin: 'Spin',
  typewriter: 'Typewriter',
};

export const CAPTION_OUT_ANIM_LABELS: Record<CaptionOutAnimId, string> = {
  none: 'None',
  fade: 'Fade',
  shrink: 'Shrink',
  slide_up: 'Slide up',
  slide_down: 'Slide down',
  zoom_out: 'Zoom out',
  spin: 'Spin',
};

export const CAPTION_IN_ANIM_BASE_WINDOWS: Record<CaptionAnimId, number> = {
  none: 0,
  fade: 0.25,
  pop: 0.3,
  rise: 0.3,
  drop: 0.3,
  slide_left: 0.3,
  slide_right: 0.3,
  zoom_in: 0.3,
  bounce: 0.42,
  spin: 0.35,
  typewriter: 0.55,
};

export interface CaptionAnimTransform {
  scale: number;
  alpha: number;
  /** Horizontal offset as a fraction of `fontPx`. */
  offsetX: number;
  /** Vertical offset as a fraction of `fontPx`. */
  offsetY: number;
  /** Rotation offset in radians. */
  rotationRad: number;
  /** Typewriter reveal fraction (0..1; 1 = fully revealed). */
  reveal: number;
}

export const IDENTITY_ANIM_TRANSFORM: CaptionAnimTransform = {
  scale: 1,
  alpha: 1,
  offsetX: 0,
  offsetY: 0,
  rotationRad: 0,
  reveal: 1,
};

export function clampAnimSpeed(speed?: number): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed)) {
    return CAPTION_ANIM_SPEED_DEFAULT;
  }
  return clamp(speed, CAPTION_ANIM_SPEED_MIN, CAPTION_ANIM_SPEED_MAX);
}

/**
 * Pure window length for an In animation: `baseWindow / speed`, capped at `0.6`.
 */
export function computeInAnimWindow(
  anim: CaptionAnimId,
  speed = CAPTION_ANIM_SPEED_DEFAULT,
  popWindowOverride?: number
): number {
  const base =
    anim === 'pop' && typeof popWindowOverride === 'number' && Number.isFinite(popWindowOverride)
      ? popWindowOverride
      : CAPTION_IN_ANIM_BASE_WINDOWS[anim];
  if (base <= 0) return 0;
  const s = clampAnimSpeed(speed);
  return Math.min(CAPTION_IN_WINDOW_MAX, base / s);
}

/**
 * Pure window length for an Out animation: `0.25 / speed`, capped at `0.4`.
 */
export function computeOutAnimWindow(
  animOut: CaptionOutAnimId,
  speed = CAPTION_ANIM_SPEED_DEFAULT
): number {
  if (animOut === 'none') return 0;
  const s = clampAnimSpeed(speed);
  return Math.min(CAPTION_OUT_WINDOW_MAX, CAPTION_OUT_BASE_WINDOW / s);
}

/**
 * Pure evaluation of an In animation at word progress `p` (0..1).
 * Preserves exact legacy behavior for `pop`, `fade`, `rise`, and `none` at speed 1.
 */
export function evalInAnim(
  anim: CaptionAnimId,
  progress: number,
  speed = CAPTION_ANIM_SPEED_DEFAULT,
  opts?: { popWindow?: number; popStartScale?: number }
): CaptionAnimTransform {
  const p = clamp(progress, 0, 1);
  if (anim === 'none') return IDENTITY_ANIM_TRANSFORM;

  const win = computeInAnimWindow(anim, speed, opts?.popWindow);
  if (win <= 0 || p >= win) return IDENTITY_ANIM_TRANSFORM;
  const u = clamp(p / win, 0, 1);

  switch (anim) {
    case 'pop': {
      const startScale = opts?.popStartScale ?? 0.85;
      const k = ease('outBack', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        scale: startScale + (1 - startScale) * k,
      };
    }
    case 'fade':
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        alpha: u,
      };
    case 'rise': {
      const k = ease('outCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        alpha: k,
        offsetY: 0.35 * (1 - k),
      };
    }
    case 'drop': {
      const k = ease('outCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        alpha: k,
        offsetY: -0.35 * (1 - k),
      };
    }
    case 'slide_left': {
      const k = ease('outCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        alpha: clamp(u / 0.55, 0, 1),
        offsetX: 0.7 * (1 - k),
      };
    }
    case 'slide_right': {
      const k = ease('outCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        alpha: clamp(u / 0.55, 0, 1),
        offsetX: -0.7 * (1 - k),
      };
    }
    case 'zoom_in': {
      const k = ease('outCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        scale: 0.4 + 0.6 * k,
        alpha: clamp(u / 0.45, 0, 1),
      };
    }
    case 'bounce': {
      const k = ease('outBounce', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        scale: 0.9 + 0.1 * clamp(u / 0.3, 0, 1),
        alpha: clamp(u / 0.25, 0, 1),
        offsetY: -0.45 * (1 - k),
      };
    }
    case 'spin': {
      const k = ease('outCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        scale: 0.75 + 0.25 * k,
        alpha: clamp(u / 0.35, 0, 1),
        rotationRad: -Math.PI * 0.5 * (1 - k),
      };
    }
    case 'typewriter':
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        reveal: u,
      };
    default:
      return IDENTITY_ANIM_TRANSFORM;
  }
}

/**
 * Pure evaluation of an Out animation at word progress `p` (0..1),
 * running over the final `computeOutAnimWindow(animOut, speed)` of the word.
 */
export function evalOutAnim(
  animOut: CaptionOutAnimId,
  progress: number,
  speed = CAPTION_ANIM_SPEED_DEFAULT
): CaptionAnimTransform {
  const p = clamp(progress, 0, 1);
  if (animOut === 'none') return IDENTITY_ANIM_TRANSFORM;

  const win = computeOutAnimWindow(animOut, speed);
  if (win <= 0) return IDENTITY_ANIM_TRANSFORM;
  const start = 1 - win;
  if (p <= start) return IDENTITY_ANIM_TRANSFORM;
  const u = clamp((p - start) / win, 0, 1);

  switch (animOut) {
    case 'fade':
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        alpha: 1 - u,
      };
    case 'shrink': {
      const k = ease('inCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        scale: 1 - 0.55 * k,
        alpha: 1 - clamp(u / 0.85, 0, 1),
      };
    }
    case 'slide_up': {
      const k = ease('inCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        offsetY: -0.45 * k,
        alpha: 1 - u,
      };
    }
    case 'slide_down': {
      const k = ease('inCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        offsetY: 0.45 * k,
        alpha: 1 - u,
      };
    }
    case 'zoom_out': {
      const k = ease('inCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        scale: 1 + 0.5 * k,
        alpha: 1 - u,
      };
    }
    case 'spin': {
      const k = ease('inCubic', u);
      return {
        ...IDENTITY_ANIM_TRANSFORM,
        scale: 1 - 0.25 * k,
        alpha: 1 - u,
        rotationRad: Math.PI * 0.5 * k,
      };
    }
    default:
      return IDENTITY_ANIM_TRANSFORM;
  }
}

/**
 * Combines In and Out animation transforms deterministically for a word at progress `p`.
 * Because In window <= 0.6 and Out window <= 0.4, they never overlap even on short words at 0.5x.
 */
export function evalCaptionAnim(params: {
  anim?: CaptionAnimId;
  animOut?: CaptionOutAnimId;
  speed?: number;
  progress: number;
  popWindow?: number;
  popStartScale?: number;
}): CaptionAnimTransform {
  const animIn: CaptionAnimId =
    params.anim && (CAPTION_IN_ANIM_IDS as readonly string[]).includes(params.anim)
      ? params.anim
      : 'pop';
  const animOut: CaptionOutAnimId =
    params.animOut && (CAPTION_OUT_ANIM_IDS as readonly string[]).includes(params.animOut)
      ? params.animOut
      : 'none';
  const speed = clampAnimSpeed(params.speed);

  const inT = evalInAnim(animIn, params.progress, speed, {
    popWindow: params.popWindow,
    popStartScale: params.popStartScale,
  });
  if (animOut === 'none') return inT;

  const outT = evalOutAnim(animOut, params.progress, speed);
  return {
    scale: inT.scale * outT.scale,
    alpha: clamp(inT.alpha * outT.alpha, 0, 1),
    offsetX: inT.offsetX + outT.offsetX,
    offsetY: inT.offsetY + outT.offsetY,
    rotationRad: inT.rotationRad + outT.rotationRad,
    reveal: Math.min(inT.reveal, outT.reveal),
  };
}

let cachedSegmenter: Intl.Segmenter | null | undefined;

function getGraphemeSegmenter(): Intl.Segmenter | null {
  if (cachedSegmenter !== undefined) return cachedSegmenter;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      cachedSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    } else {
      cachedSegmenter = null;
    }
  } catch {
    cachedSegmenter = null;
  }
  return cachedSegmenter;
}

/**
 * Splits text into grapheme clusters so Bengali conjuncts, combining marks,
 * and Arabic shaping clusters stay intact during typewriter reveal.
 */
export function segmentGraphemes(text: string): string[] {
  if (!text) return [];
  const segmenter = getGraphemeSegmenter();
  if (segmenter) {
    const out: string[] = [];
    for (const part of segmenter.segment(text)) {
      if (part.segment) out.push(part.segment);
    }
    return out;
  }
  return Array.from(text);
}

export interface GraphemeRevealInfo {
  total: number;
  visibleCount: number;
  revealedPrefix: string;
}

export function computeGraphemeReveal(text: string, reveal: number): GraphemeRevealInfo {
  const clusters = segmentGraphemes(text);
  const total = clusters.length;
  if (total === 0 || reveal <= 0) {
    return { total, visibleCount: 0, revealedPrefix: '' };
  }
  if (reveal >= 1) {
    return { total, visibleCount: total, revealedPrefix: text };
  }
  const visibleCount = clamp(Math.floor(reveal * total + 1e-6), 0, total);
  return {
    total,
    visibleCount,
    revealedPrefix: visibleCount === 0 ? '' : clusters.slice(0, visibleCount).join(''),
  };
}

export interface TypewriterClipRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes a clip rectangle in centered word coordinates `(0, 0)` that reveals the
 * already-shaped word (including stroke outline and vertical diacritics) from the
 * left (LTR) or right (RTL).
 */
export function computeTypewriterClipRect(params: {
  fullW: number;
  prefixW: number;
  visibleCount: number;
  total: number;
  textH: number;
  fontPx: number;
  lineWidth: number;
  direction: 'ltr' | 'rtl';
}): TypewriterClipRect {
  const { fullW, prefixW, visibleCount, total, textH, fontPx, lineWidth, direction } = params;
  const pad = Math.max(2, Math.ceil(lineWidth * 0.65) + 2);
  const safeFullW = Math.max(0, Number.isFinite(fullW) ? fullW : 0);
  const y = -textH * 0.5 - fontPx * 0.5 - pad;
  const height = textH + fontPx + pad * 2;

  if (total <= 0 || visibleCount <= 0) {
    return {
      x: direction === 'rtl' ? safeFullW * 0.5 : -safeFullW * 0.5 - pad,
      y,
      width: 0,
      height,
    };
  }

  if (visibleCount >= total) {
    return {
      x: -safeFullW * 0.5 - pad,
      y,
      width: safeFullW + pad * 2,
      height,
    };
  }

  const ratio =
    safeFullW > 0
      ? clamp((Number.isFinite(prefixW) ? prefixW : 0) / safeFullW, 0, 1)
      : clamp(visibleCount / total, 0, 1);
  const visibleW = safeFullW * ratio;

  if (direction === 'rtl') {
    return {
      x: safeFullW * 0.5 - visibleW,
      y,
      width: visibleW + pad,
      height,
    };
  }

  return {
    x: -safeFullW * 0.5 - pad,
    y,
    width: visibleW + pad,
    height,
  };
}
