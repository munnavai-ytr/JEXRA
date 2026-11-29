import { CharacterSpec } from '@/lib/characters';
import { SceneBackground, SceneLayer, SceneTransition, TextRun } from '@/lib/sceneSchema';
import { SetName } from '@/lib/sets';
import { getPaceMultiplier, StylePalette, VideoPace } from '@/lib/styles';
import { AspectRatio } from '@/lib/types';

export interface TemplateBuildContext {
  palette: StylePalette;
  aspect: AspectRatio;
  width: number;
  height: number;
  pace: VideoPace;
  language: string;
  sceneIndex?: number;
  duration?: number;
  narration?: string;
  transitionOut?: SceneTransition;
  uploadedImageId?: string;
  cast?: CharacterSpec[];
  set?: SetName;
}

export function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const cleaned = val.replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

export function stripAsterisks(text: string): string {
  return text.replace(/\*\*/g, '');
}

export function isBengaliLang(lang: string): boolean {
  return lang.trim().toLowerCase().startsWith('bn');
}

function getLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6 && clean.length !== 3) return 0.2;
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

export function getContrastOnHex(bgHex: string): string {
  return getLuminance(bgHex) > 0.55 ? '#09090b' : '#FFFFFF';
}

export function isLightPalette(palette: StylePalette): boolean {
  return getLuminance(palette.bg[0]) > 0.55;
}

/**
 * Converts **double asterisk** segments into rich TextRuns.
 * If pillBg is provided, highlighted spans receive a rounded highlight pill behind them.
 */
export function parseHighlightRuns(
  rawText: string,
  baseColor: string,
  baseWeight: number | string,
  accentColor: string,
  pillBg?: string
): TextRun[] {
  const text = rawText.trim();
  if (!text) return [{ text: ' ', color: baseColor, weight: baseWeight }];

  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  const runs: TextRun[] = [];

  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const inner = part.slice(2, -2);
      if (pillBg) {
        runs.push({
          text: inner,
          color: getContrastOnHex(pillBg),
          weight: 800,
          bg: pillBg,
        });
      } else {
        runs.push({
          text: inner,
          color: accentColor,
          weight: 800,
        });
      }
    } else {
      runs.push({
        text: part,
        color: baseColor,
        weight: baseWeight,
      });
    }
  }

  return runs.length > 0 ? runs : [{ text, color: baseColor, weight: baseWeight }];
}

export function makeTemplateBackground(
  palette: StylePalette,
  pattern: 'none' | 'dots' | 'grid',
  seedIdx = 0
): SceneBackground {
  const angle = (130 + (seedIdx % 4) * 18) % 360;
  return {
    type: 'gradient',
    colors: [...palette.bg],
    angle,
    drift: true,
    vignette: true,
    pattern,
    blobs: [
      {
        x: seedIdx % 2 === 0 ? 0.18 : 0.82,
        y: seedIdx % 3 === 0 ? 0.2 : 0.78,
        r: 0.58,
        color: palette.accent,
        opacity: isLightPalette(palette) ? 0.12 : 0.16,
      },
      {
        x: seedIdx % 2 === 0 ? 0.85 : 0.15,
        y: seedIdx % 3 === 0 ? 0.82 : 0.22,
        r: 0.52,
        color: palette.accent2,
        opacity: isLightPalette(palette) ? 0.1 : 0.13,
      },
    ],
  };
}

export function makeHeaderAccentLayers(
  sceneKey: string,
  palette: StylePalette,
  aspect: AspectRatio,
  pace: VideoPace,
  duration: number
): SceneLayer[] {
  const m = getPaceMultiplier(pace);
  const isWide = aspect === '16:9';
  return [
    {
      id: `${sceneKey}_top_bar`,
      type: 'line',
      x: isWide ? 0.08 : 0.5,
      y: 0.075,
      w: isWide ? 0.09 : 0.14,
      h: 0.005,
      anchor: isWide ? 'topLeft' : 'center',
      fill: palette.accent,
      start: 0,
      end: duration,
      animations: [
        { preset: 'drawOn', start: 0, duration: 0.45 * m, easing: 'easeOut' },
      ],
    },
  ];
}

export function resolveAnimDuration(baseSec: number, pace: VideoPace): number {
  return Number(Math.max(0.18, baseSec * getPaceMultiplier(pace)).toFixed(2));
}
