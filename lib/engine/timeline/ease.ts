import type { Ease, NumAnim, SpecPalette, Vec3Anim } from '../spec/types';
import { clamp, isHexColor, lerpColorHex, type Vec3 } from '../util/rng';

export function ease(name: Ease | undefined, rawX: number): number {
  const x = clamp(rawX, 0, 1);
  if (!name || name === 'linear') return x;

  switch (name) {
    case 'in':
      return x * x;
    case 'out':
      return 1 - (1 - x) * (1 - x);
    case 'inOut':
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    case 'inCubic':
      return x * x * x;
    case 'outCubic':
      return 1 - Math.pow(1 - x, 3);
    case 'inOutCubic':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'outBack': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
    case 'inBack': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return c3 * x * x * x - c1 * x * x;
    }
    case 'outElastic': {
      if (x === 0 || x === 1) return x;
      const c4 = (2 * Math.PI) / 3;
      return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
    }
    case 'outBounce': {
      const n1 = 7.5625;
      const d1 = 2.75;
      if (x < 1 / d1) {
        return n1 * x * x;
      }
      if (x < 2 / d1) {
        const t = x - 1.5 / d1;
        return n1 * t * t + 0.75;
      }
      if (x < 2.5 / d1) {
        const t = x - 2.25 / d1;
        return n1 * t * t + 0.9375;
      }
      const t = x - 2.625 / d1;
      return n1 * t * t + 0.984375;
    }
    case 'step':
      return x < 1 ? 0 : 1;
  }
}

export function interpolateNumber(a: number, b: number, rawT: number, easeName?: Ease): number {
  const k = ease(easeName, rawT);
  return a + (b - a) * k;
}

export function interpolateVec3(a: Vec3, b: Vec3, rawT: number, easeName?: Ease): Vec3 {
  const k = ease(easeName, rawT);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

export function resolveColor(color: string, palette: SpecPalette): string {
  if (color === '$bg') {
    return palette.bg.toLowerCase();
  }
  if (color.startsWith('$') && color.length === 2) {
    const idx = color.charCodeAt(1) - 48;
    if (idx >= 0 && idx < palette.colors.length) {
      return palette.colors[idx].toLowerCase();
    }
    return (palette.colors[0] ?? palette.bg).toLowerCase();
  }
  if (isHexColor(color)) {
    return color.toLowerCase();
  }
  return (palette.colors[0] ?? palette.bg).toLowerCase();
}

export function interpolateColor(
  colorA: string,
  colorB: string,
  rawT: number,
  palette: SpecPalette,
  easeName?: Ease
): string {
  const hexA = resolveColor(colorA, palette);
  const hexB = resolveColor(colorB, palette);
  const k = ease(easeName, rawT);
  return lerpColorHex(hexA, hexB, k);
}

export function evalNumAnim(anim: NumAnim | undefined, t: number, fallback: number): number {
  if (anim === undefined) return fallback;
  if (typeof anim === 'number') return anim;
  const keys = anim.keys;
  if (keys.length === 0) return fallback;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;

  for (let i = 0; i < keys.length - 1; i += 1) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (t >= k0.t && t <= k1.t) {
      const span = k1.t - k0.t;
      const u = span > 0 ? (t - k0.t) / span : 1;
      return interpolateNumber(k0.v, k1.v, u, k1.ease ?? k0.ease);
    }
  }
  return last.v;
}

export function evalVec3Anim(anim: Vec3Anim | undefined, t: number, fallback: Vec3): Vec3 {
  if (anim === undefined) return [fallback[0], fallback[1], fallback[2]];
  if (Array.isArray(anim)) return [anim[0], anim[1], anim[2]];
  const keys = anim.keys;
  if (keys.length === 0) return [fallback[0], fallback[1], fallback[2]];
  if (t <= keys[0].t) return [keys[0].v[0], keys[0].v[1], keys[0].v[2]];
  const last = keys[keys.length - 1];
  if (t >= last.t) return [last.v[0], last.v[1], last.v[2]];

  for (let i = 0; i < keys.length - 1; i += 1) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (t >= k0.t && t <= k1.t) {
      const span = k1.t - k0.t;
      const u = span > 0 ? (t - k0.t) / span : 1;
      return interpolateVec3(k0.v, k1.v, u, k1.ease ?? k0.ease);
    }
  }
  return [last.v[0], last.v[1], last.v[2]];
}

export function evalScaleAnim(
  anim: Vec3Anim | NumAnim | undefined,
  t: number
): Vec3 {
  if (anim === undefined) return [1, 1, 1];
  if (typeof anim === 'number') return [anim, anim, anim];
  if (Array.isArray(anim)) return [anim[0], anim[1], anim[2]];
  const keys = anim.keys;
  if (keys.length === 0) return [1, 1, 1];
  const firstVal = keys[0].v;
  if (typeof firstVal === 'number') {
    const s = evalNumAnim(anim as NumAnim, t, 1);
    return [s, s, s];
  }
  return evalVec3Anim(anim as Vec3Anim, t, [1, 1, 1]);
}

export function resolvePropsColors(
  props: Record<string, unknown>,
  palette: SpecPalette
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key in props) {
    const val = props[key];
    if (typeof val === 'string' && (val === '$bg' || /^\$[0-7]$/.test(val))) {
      out[key] = resolveColor(val, palette);
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out[key] = resolvePropsColors(val as Record<string, unknown>, palette);
    } else {
      out[key] = val;
    }
  }
  return out;
}
