// Pure sRGB <-> linear <-> HSL color math (zero Three.js imports).

export type RGB = [number, number, number];
export type HSL = [number, number, number]; // h in [0, 360), s in [0, 1], l in [0, 1]

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function hexToSrgb(hex: string): RGB {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#9aa0a6';
  const n = parseInt(clean.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function srgbToHex(rgb: RGB): string {
  const r = Math.round(clamp01(rgb[0]) * 255);
  const g = Math.round(clamp01(rgb[1]) * 255);
  const b = Math.round(clamp01(rgb[2]) * 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export function srgbChanToLinear(c: number): number {
  const v = clamp01(c);
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearChanToSrgb(c: number): number {
  const v = clamp01(c);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

export function hexToLinear(hex: string): RGB {
  const [r, g, b] = hexToSrgb(hex);
  return [srgbChanToLinear(r), srgbChanToLinear(g), srgbChanToLinear(b)];
}

export function linearToHex(rgb: RGB): string {
  return srgbToHex([
    linearChanToSrgb(rgb[0]),
    linearChanToSrgb(rgb[1]),
    linearChanToSrgb(rgb[2]),
  ]);
}

/**
 * Applies a lightness tint shift in linear space (-0.12..+0.12 typical):
 * >0 blends toward linear white, <0 blends toward linear black.
 */
export function applyLinearTint(rgb: RGB, tint: number): RGB {
  const t = Math.max(-0.5, Math.min(0.5, tint));
  if (Math.abs(t) < 1e-6) return [rgb[0], rgb[1], rgb[2]];
  if (t > 0) {
    return [
      rgb[0] + (1 - rgb[0]) * t,
      rgb[1] + (1 - rgb[1]) * t,
      rgb[2] + (1 - rgb[2]) * t,
    ];
  }
  const k = 1 + t;
  return [rgb[0] * k, rgb[1] * k, rgb[2] * k];
}

export function rgbToHsl(rgb: RGB): HSL {
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) * 0.5;
  if (d < 1e-6) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;
  return [(h + 360) % 360, s, l];
}

export function hslToRgb(hsl: HSL): RGB {
  const h = ((hsl[0] % 360) + 360) % 360;
  const s = clamp01(hsl[1]);
  const l = clamp01(hsl[2]);
  if (s < 1e-6) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hk = h / 360;
  const hue2rgb = (t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hue2rgb(hk + 1 / 3), hue2rgb(hk), hue2rgb(hk - 1 / 3)];
}

export function hexToHsl(hex: string): HSL {
  return rgbToHsl(hexToSrgb(hex));
}

export function hslToHex(hsl: HSL): string {
  return srgbToHex(hslToRgb(hsl));
}

export function shiftHexLightness(hex: string, deltaL: number): string {
  const [h, s, l] = hexToHsl(hex);
  return hslToHex([h, s, clamp01(l + deltaL)]);
}

export function mixHex(a: string, b: string, t: number): string {
  const k = clamp01(t);
  const ra = hexToSrgb(a);
  const rb = hexToSrgb(b);
  return srgbToHex([
    ra[0] + (rb[0] - ra[0]) * k,
    ra[1] + (rb[1] - ra[1]) * k,
    ra[2] + (rb[2] - ra[2]) * k,
  ]);
}

export function hexColorDist(a: string, b: string): number {
  const ra = hexToSrgb(a);
  const rb = hexToSrgb(b);
  return Math.hypot(ra[0] - rb[0], ra[1] - rb[1], ra[2] - rb[2]);
}

export function hueDistanceDeg(a: number, b: number): number {
  const d = Math.abs(((a % 360) + 360) % 360 - ((b % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/**
 * Counts distinct hue families (clustered within `thresholdDeg` degrees),
 * ignoring near-neutral colors (s < neutralSat).
 */
export function countHueFamilies(
  hexes: readonly string[],
  thresholdDeg = 25,
  neutralSat = 0.14
): number {
  const hues: number[] = [];
  for (const hex of hexes) {
    const [h, s, l] = hexToHsl(hex);
    if (s < neutralSat || l < 0.08 || l > 0.94) continue;
    hues.push(h);
  }
  const clusters: number[] = [];
  for (const h of hues) {
    const found = clusters.some((c) => hueDistanceDeg(c, h) <= thresholdDeg);
    if (!found) clusters.push(h);
  }
  return clusters.length;
}
