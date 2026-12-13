import type { MusicMood, MusicSectionLabel } from './types';

export type FiveColorPalette = [string, string, string, string, string];

export function hashPaletteSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 0x9e3779b9;
}

export function createPaletteRng(seed: string | number): () => number {
  let a = typeof seed === 'number' ? seed >>> 0 : hashPaletteSeed(seed);
  if (a === 0) a = 0x6d2b79f5;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function wrapHue(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

export function hslToHex(hDeg: number, sPct: number, lPct: number): string {
  const h = wrapHue(hDeg) / 360;
  const s = clamp(sPct, 0, 100) / 100;
  const l = clamp(lPct, 0, 100) / 100;

  if (s === 0) {
    const v = Math.round(l * 255)
      .toString(16)
      .padStart(2, '0');
    return `#${v}${v}${v}`;
  }

  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = Math.round(hue2rgb(p, q, h + 1 / 3) * 255);
  const g = Math.round(hue2rgb(p, q, h) * 255);
  const b = Math.round(hue2rgb(p, q, h - 1 / 3) * 255);

  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b
    .toString(16)
    .padStart(2, '0')}`;
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.replace('#', '').trim();
  let r = 20;
  let g = 24;
  let b = 34;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16) || 0;
    g = parseInt(clean[1] + clean[1], 16) || 0;
    b = parseInt(clean[2] + clean[2], 16) || 0;
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16) || 0;
    g = parseInt(clean.slice(2, 4), 16) || 0;
    b = parseInt(clean.slice(4, 6), 16) || 0;
  }

  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }

  return { h: wrapHue(h), s: s * 100, l: l * 100 };
}

/**
 * Circular hue standard deviation normalized to [0, 1] across a set of hex colors.
 * Flat single-hue/blue+red locked videos measured ~0.012; well-varied arcs measure >= 0.08.
 */
export function circularHueStd(hexColors: string[]): number {
  const huesRad: number[] = [];
  for (const hex of hexColors) {
    if (!hex || typeof hex !== 'string') continue;
    const { h, s } = hexToHsl(hex);
    if (s < 6) continue; // ignore near-achromatic blacks/whites
    huesRad.push((h * Math.PI) / 180);
  }
  if (huesRad.length < 2) return 0;

  let cosSum = 0;
  let sinSum = 0;
  for (const rad of huesRad) {
    cosSum += Math.cos(rad);
    sinSum += Math.sin(rad);
  }
  const n = huesRad.length;
  const r = Math.hypot(cosSum / n, sinSum / n);
  if (r >= 0.999999) return 0;
  const circStdRad = Math.sqrt(-2 * Math.log(Math.max(1e-6, r)));
  return Number(Math.min(1, circStdRad / (Math.PI * 2)).toFixed(4));
}

const DIRECTION_COLOR_HINTS: Array<{ pattern: RegExp; baseHue: number; accentOffset: number; satBoost: number }> = [
  { pattern: /\b(emerald|forest|jungle|jade|moss|meadow|leaf|leaves|green)\b/i, baseHue: 148, accentOffset: -38, satBoost: 8 },
  { pattern: /\b(teal|turquoise|aqua|lagoon|seafoam|mint|ocean|sea)\b/i, baseHue: 184, accentOffset: 42, satBoost: 10 },
  { pattern: /\b(cyan|cyber|neon|electric|synthwave|laser|hologram)\b/i, baseHue: 196, accentOffset: 118, satBoost: 18 },
  { pattern: /\b(indigo|midnight|sapphire|cobalt|cobalt|navy|blueberry)\b/i, baseHue: 226, accentOffset: 54, satBoost: 8 },
  { pattern: /\b(violet|purple|lavender|amethyst|lilac|plum|twilight)\b/i, baseHue: 274, accentOffset: -44, satBoost: 10 },
  { pattern: /\b(magenta|fuchsia|orchid|berry)\b/i, baseHue: 312, accentOffset: -120, satBoost: 16 },
  { pattern: /\b(rose|pink|blush|cherry|sakura|blossom|peach)\b/i, baseHue: 344, accentOffset: 44, satBoost: 10 },
  { pattern: /\b(crimson|red|scarlet|ruby|blood|flame|inferno)\b/i, baseHue: 4, accentOffset: 34, satBoost: 16 },
  { pattern: /\b(orange|sunset|tangerine|apricot|copper|terracotta|autumn)\b/i, baseHue: 24, accentOffset: 38, satBoost: 14 },
  { pattern: /\b(gold|golden|amber|honey|dawn|sunrise|sunlit|sun|warm)\b/i, baseHue: 42, accentOffset: -28, satBoost: 12 },
  { pattern: /\b(silver|ice|frost|snow|winter|glacier|moon|moonlight)\b/i, baseHue: 204, accentOffset: 48, satBoost: -12 },
];

const MOOD_ARCHETYPES: Record<
  MusicMood,
  {
    primaryHues: number[];
    accentOffsets: number[];
    satRange: [number, number];
    baseLight: number;
    deepLight: number;
    accentLight: number;
    glowLight: number;
  }
> = {
  calm: {
    primaryHues: [168, 195, 214, 152],
    accentOffsets: [36, -34, 52],
    satRange: [34, 58],
    baseLight: 8,
    deepLight: 17,
    accentLight: 54,
    glowLight: 66,
  },
  sad: {
    primaryHues: [212, 228, 248, 192],
    accentOffsets: [-28, 32, 46],
    satRange: [30, 52],
    baseLight: 7,
    deepLight: 15,
    accentLight: 48,
    glowLight: 64,
  },
  romantic: {
    primaryHues: [336, 352, 296, 18],
    accentOffsets: [38, -42, 54],
    satRange: [48, 74],
    baseLight: 9,
    deepLight: 20,
    accentLight: 58,
    glowLight: 68,
  },
  nostalgic: {
    primaryHues: [28, 38, 16, 354],
    accentOffsets: [34, 165, -24],
    satRange: [42, 66],
    baseLight: 9,
    deepLight: 20,
    accentLight: 56,
    glowLight: 66,
  },
  hopeful: {
    primaryHues: [42, 194, 156, 26],
    accentOffsets: [152, -36, 48],
    satRange: [52, 78],
    baseLight: 9,
    deepLight: 21,
    accentLight: 58,
    glowLight: 70,
  },
  joyful: {
    primaryHues: [46, 18, 330, 164],
    accentOffsets: [130, -45, 58],
    satRange: [62, 86],
    baseLight: 10,
    deepLight: 22,
    accentLight: 60,
    glowLight: 68,
  },
  energetic: {
    primaryHues: [298, 188, 24, 146],
    accentOffsets: [-110, 132, 52],
    satRange: [68, 90],
    baseLight: 8,
    deepLight: 18,
    accentLight: 56,
    glowLight: 64,
  },
  intense: {
    primaryHues: [4, 22, 344, 272],
    accentOffsets: [34, 168, -32],
    satRange: [66, 90],
    baseLight: 6,
    deepLight: 15,
    accentLight: 52,
    glowLight: 60,
  },
  dark: {
    primaryHues: [162, 256, 206, 338],
    accentOffsets: [54, -48, 140],
    satRange: [34, 62],
    baseLight: 5,
    deepLight: 12,
    accentLight: 44,
    glowLight: 58,
  },
  epic: {
    primaryHues: [36, 218, 12, 278],
    accentOffsets: [165, -36, 44],
    satRange: [56, 82],
    baseLight: 7,
    deepLight: 17,
    accentLight: 52,
    glowLight: 64,
  },
  dreamy: {
    primaryHues: [268, 198, 314, 174],
    accentOffsets: [-58, 62, 134],
    satRange: [44, 70],
    baseLight: 8,
    deepLight: 19,
    accentLight: 60,
    glowLight: 70,
  },
};

export interface BuildProjectPaletteParams {
  seed: string;
  direction?: string;
  mood: MusicMood;
  avgEnergy?: number;
  bpm?: number;
}

/**
 * Synthesizes a cohesive 5-color palette [base, deep, accent, highlight, glow]
 * from project seed, Describe color/mood words, and track energy/tempo.
 */
export function buildProjectPalette(params: BuildProjectPaletteParams): FiveColorPalette {
  const rand = createPaletteRng(`pal:${params.seed}:${params.mood}`);
  const arch = MOOD_ARCHETYPES[params.mood] ?? MOOD_ARCHETYPES.calm;
  const dir = (params.direction || '').toLowerCase();
  const energy = clamp(params.avgEnergy ?? 0.5, 0, 1);
  const bpm = clamp(params.bpm ?? 100, 45, 220);

  // Detect any explicit color cues from user's Describe text
  const matchedHints = DIRECTION_COLOR_HINTS.filter((h) => h.pattern.test(dir));

  let anchorHue: number;
  let accentOffset: number;
  let satBoost = 0;

  if (matchedHints.length > 0) {
    const primary = matchedHints[Math.floor(rand() * matchedHints.length)];
    anchorHue = primary.baseHue + (rand() - 0.5) * 18;
    if (matchedHints.length > 1) {
      const secondary = matchedHints[(matchedHints.indexOf(primary) + 1) % matchedHints.length];
      accentOffset = secondary.baseHue - anchorHue + (rand() - 0.5) * 16;
    } else {
      accentOffset = primary.accentOffset + (rand() - 0.5) * 20;
    }
    satBoost = primary.satBoost;
  } else if (/\bnight|city|street|urban|cyber\b/i.test(dir)) {
    const cityHues = [248, 286, 192, 326];
    anchorHue = cityHues[Math.floor(rand() * cityHues.length)] + (rand() - 0.5) * 20;
    accentOffset = rand() > 0.5 ? 112 : -118;
    satBoost = 12;
  } else {
    anchorHue =
      arch.primaryHues[Math.floor(rand() * arch.primaryHues.length)] + (rand() - 0.5) * 24;
    accentOffset =
      arch.accentOffsets[Math.floor(rand() * arch.accentOffsets.length)] + (rand() - 0.5) * 16;
  }

  // Slight deterministic tempo/energy modulation so even same mood & prompt diverged tracks stay unique
  const energyHueNudge = (energy - 0.5) * 14 + ((bpm - 100) / 100) * 10;
  const baseHue = wrapHue(anchorHue + energyHueNudge);
  const deepHue = wrapHue(baseHue + (rand() > 0.5 ? 14 : -14));
  const accentHue = wrapHue(baseHue + (Math.abs(accentOffset) < 22 ? 42 : accentOffset));
  const glowHue = wrapHue(accentHue + (rand() > 0.5 ? 28 : -28));
  const highlightHue = wrapHue(glowHue + 12);

  const sat = clamp(
    arch.satRange[0] +
      (arch.satRange[1] - arch.satRange[0]) * (0.35 + energy * 0.55) +
      satBoost,
    24,
    92
  );

  const base = hslToHex(baseHue, Math.max(18, sat * 0.72), arch.baseLight);
  const deep = hslToHex(deepHue, Math.max(24, sat * 0.84), arch.deepLight);
  const accent = hslToHex(accentHue, Math.min(92, sat + 6), arch.accentLight);
  const highlight = hslToHex(highlightHue, Math.min(62, Math.max(22, sat * 0.52)), 88);
  const glow = hslToHex(glowHue, Math.min(94, sat + 10), arch.glowLight);

  return [base, deep, accent, highlight, glow];
}

const SECTION_HUE_ROTATIONS: Record<MusicSectionLabel, [number, number]> = {
  intro: [-28, -18],
  verse: [18, 32],
  chorus: [42, 60],
  bridge: [-58, -36],
  outro: [-34, -22],
};

/**
 * Generates a contrasted section/scene palette by rotating the base palette hues
 * by 20-60 deg and tuning brightness/saturation by section energy and role.
 */
export function shiftPaletteForSection(
  basePalette: FiveColorPalette,
  sectionLabel: MusicSectionLabel,
  sectionIndex: number,
  energy: number,
  seed: string
): FiveColorPalette {
  const rand = createPaletteRng(`shift:${seed}:${sectionLabel}:${sectionIndex}`);
  const [minRot, maxRot] = SECTION_HUE_ROTATIONS[sectionLabel] ?? [20, 44];
  const dirSign = sectionIndex % 2 === 0 ? 1 : -1;
  const baseMag = Math.abs(minRot + rand() * (maxRot - minRot));
  const rawAngle = minRot < 0 && maxRot < 0 ? -baseMag : minRot > 0 && maxRot > 0 ? baseMag : dirSign * baseMag;
  // Add section-occurrence variation so chorus 2 / verse 2 breathe vs chorus 1 / verse 1
  const occurrenceNudge = ((sectionIndex % 4) - 1.5) * 9;
  const deltaHue = rawAngle + occurrenceNudge;

  const isChorus = sectionLabel === 'chorus';
  const isBridge = sectionLabel === 'bridge';
  const isQuiet = sectionLabel === 'intro' || sectionLabel === 'outro';

  const satDelta = isChorus ? 10 : isBridge ? -4 : isQuiet ? -6 : energy * 5;
  const lightDelta = isChorus ? 4 : isQuiet ? -1.5 : 0;

  return basePalette.map((hex, roleIdx) => {
    const hsl = hexToHsl(hex);
    // Role-specific harmonic twist prevents every color moving in lockstep
    const roleTwist = roleIdx === 0 ? deltaHue * 0.85 : roleIdx === 2 ? deltaHue * 1.15 : roleIdx === 4 ? deltaHue * 1.3 : deltaHue;
    const nextHue = wrapHue(hsl.h + roleTwist);
    const nextSat = clamp(hsl.s + satDelta, roleIdx === 3 ? 18 : 22, roleIdx === 3 ? 68 : 94);
    const minL = roleIdx === 0 ? 5 : roleIdx === 1 ? 12 : roleIdx === 3 ? 80 : 38;
    const maxL = roleIdx === 0 ? 15 : roleIdx === 1 ? 26 : roleIdx === 3 ? 93 : 74;
    const nextLight = clamp(hsl.l + (roleIdx >= 2 ? lightDelta : lightDelta * 0.4), minL, maxL);
    return hslToHex(nextHue, nextSat, nextLight);
  }) as FiveColorPalette;
}
