import type { SetSkyPreset } from '../../engine/sets/setLights';
import type { V3, WorldDef, WorldHour, WorldWeather } from './types';

export interface ResolvedWorldLighting extends SetSkyPreset {
  skyMode: 'hdr' | 'painted';
}

const BASE_PRESETS: Record<WorldHour, SetSkyPreset> = {
  // Copied from townStreet.ts (afternoon)
  afternoon: {
    hdr: 'sky/kloppenheim_06_puresky_2k.hdr',
    sun: [0.58, 0.68, -0.44],
    sunStrength: 3.4,
    sunColor: '#fff0d4',
    sunSoft: 1.5,
    skyFill: 1.4,
    skyCol: '#d6e5ff',
    groundCol: '#f2d9be',
    env: 0.28,
    bg: 1.0,
    skyTint: '#ffffff',
    fog: [32, 220],
    fogColor: '#d9e7f3',
    paintedTop: '#3c8be2',
    paintedHor: '#ffe5c6',
    paintedHalo: 0.85,
    charShadow: '#2c386e',
    charShadowStrength: 0.5,
    charShadowLength: 1.35,
    charLitColor: '#fff1e2',
    charAmbient: '#b6c4e4',
    inkColor: '#2a1812',
  },
  // Copied from townStreet.ts (night)
  night: {
    hdr: 'sky/rogland_moonlit_night_2k.hdr',
    sun: [-0.62, 0.48, -0.62],
    sunStrength: 1.1,
    sunColor: '#8ea8ff',
    sunSoft: 2.2,
    skyFill: 0.95,
    skyCol: '#4268d8',
    groundCol: '#243476',
    env: 0.24,
    bg: 0.55,
    skyTint: '#cad8ff',
    fog: [24, 160],
    fogColor: '#274082',
    paintedTop: '#16276d',
    paintedHor: '#446cc4',
    paintedHalo: 0,
    charShadow: '#0a1024',
    charShadowStrength: 0.55,
    charShadowLength: 1.1,
    charLitColor: '#c4d2fa',
    charAmbient: '#6e80bc',
    inkColor: '#090e22',
  },
  // Copied from canyonRailway.ts (dawn)
  dawn: {
    hdr: 'sky/spruit_sunrise_2k.hdr',
    sun: [-0.36, 0.31, 0.88],
    sunStrength: 3.5,
    sunColor: '#ffe0c0',
    sunSoft: 1.8,
    skyFill: 1.3,
    skyCol: '#d6def8',
    groundCol: '#f5d2be',
    env: 0.25,
    bg: 1.0,
    skyTint: '#ffffff',
    fog: [28, 220],
    fogColor: '#ecdcd6',
    paintedTop: '#4c94e4',
    paintedHor: '#ffd0c0',
    paintedHalo: 0.9,
    charShadow: '#302b58',
    charShadowStrength: 0.52,
    charShadowLength: 2.0,
    charLitColor: '#ffeedc',
    charAmbient: '#b4badc',
    inkColor: '#251412',
  },
};

function mixHex(a: string, b: string, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ar = (pa >> 16) & 0xff;
  const ag = (pa >> 8) & 0xff;
  const ab = pa & 0xff;
  const br = (pb >> 16) & 0xff;
  const bg = (pb >> 8) & 0xff;
  const bb = pb & 0xff;
  const r = Math.round(ar + (br - ar) * k);
  const g = Math.round(ag + (bg - ag) * k);
  const bl = Math.round(ab + (bb - ab) * k);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1)}`;
}

function normalizeVec3(v: V3): V3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-6) return [0.5, 0.7, 0.3];
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Pure lighting resolver combining base hour preset, indoor handling, weather modifier,
 * and optional per-hour WorldDef overrides. Zero Three.js runtime imports.
 */
export function resolveLighting(
  def: WorldDef,
  hour: WorldHour,
  weatherOverride?: WorldWeather
): ResolvedWorldLighting {
  const basePreset = BASE_PRESETS[hour] ?? BASE_PRESETS.afternoon;
  const p: ResolvedWorldLighting = {
    ...basePreset,
    sun: [...basePreset.sun] as V3,
    fog: [...basePreset.fog] as [number, number],
    skyMode: 'hdr',
  };

  const isIndoor = def.lighting?.base === 'indoor';
  if (isIndoor) {
    p.skyMode = 'painted';
    p.fog = [200, 900];
    p.sunStrength *= 0.5;
    p.skyFill += 0.3;
    p.paintedHalo = 0;
    if (hour === 'night') {
      p.paintedTop = '#191b24';
      p.paintedHor = '#2a2f42';
      p.fogColor = '#191b24';
    } else if (hour === 'dawn') {
      p.paintedTop = '#a89ea2';
      p.paintedHor = '#d6c4be';
      p.fogColor = '#c8bab4';
    } else {
      p.paintedTop = '#c8c0b4';
      p.paintedHor = '#e4ddd2';
      p.fogColor = '#d2cbc2';
    }
  }

  const weather: WorldWeather = weatherOverride ?? def.lighting?.weather ?? 'clear';
  switch (weather) {
    case 'overcast':
      p.sunStrength *= 0.5;
      p.sunSoft *= 1.6;
      p.skyFill *= 1.15;
      p.env *= 0.85;
      p.fog = [Math.max(8, p.fog[0] * 0.85), Math.max(40, p.fog[1] * 0.85)];
      p.fogColor = mixHex(p.fogColor, '#b8c0c8', 0.45);
      p.paintedTop = mixHex(p.paintedTop, '#7d8a9a', 0.55);
      p.paintedHor = mixHex(p.paintedHor, '#c5ccd4', 0.55);
      p.paintedHalo *= 0.25;
      break;
    case 'foggy':
      p.fog = isIndoor ? [140, 600] : [8, 70];
      p.fogColor = mixHex(p.fogColor, '#cfd8df', 0.65);
      p.sunStrength *= 0.6;
      p.skyFill *= 1.1;
      p.paintedHalo *= 0.35;
      p.paintedHor = mixHex(p.paintedHor, p.fogColor, 0.7);
      break;
    case 'dusk': {
      const lowered: V3 = [p.sun[0], Math.min(p.sun[1], 0.22), p.sun[2]];
      p.sun = normalizeVec3(lowered);
      p.sunColor = '#ffaa6e';
      p.sunStrength *= 0.82;
      p.paintedTop = '#2c3d7a';
      p.paintedHor = '#f48e66';
      p.paintedHalo = 0.65;
      p.fogColor = mixHex(p.fogColor, '#b58d8c', 0.55);
      p.charLitColor = '#ffd4b5';
      p.charShadowLength = Math.max(p.charShadowLength, 1.8);
      break;
    }
    case 'storm':
      p.sunStrength *= 0.32;
      p.sunSoft *= 1.9;
      p.skyFill *= 0.72;
      p.bg *= 0.55;
      p.env *= 0.65;
      p.fog = isIndoor ? [120, 480] : [10, 85];
      p.fogColor = '#4e5c72';
      p.paintedTop = '#253145';
      p.paintedHor = '#5a6a82';
      p.paintedHalo = 0.1;
      p.charLitColor = '#b4c2d8';
      p.charAmbient = '#6b7994';
      p.inkColor = '#0e1320';
      break;
    case 'clear':
    default:
      break;
  }

  const ov = def.lighting?.overrides?.[hour];
  if (ov) {
    if (ov.fog && ov.fog[0] < ov.fog[1]) {
      p.fog = [ov.fog[0], ov.fog[1]];
    }
    if (ov.fogColor) p.fogColor = ov.fogColor;
    if (ov.sun) p.sun = normalizeVec3(ov.sun);
    if (ov.sunStrength !== undefined) p.sunStrength = ov.sunStrength;
    if (ov.sunColor) p.sunColor = ov.sunColor;
    if (ov.skyFill !== undefined) p.skyFill = ov.skyFill;
    if (ov.paintedTop) p.paintedTop = ov.paintedTop;
    if (ov.paintedHor) p.paintedHor = ov.paintedHor;
  }

  return p;
}
