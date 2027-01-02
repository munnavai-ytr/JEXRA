import {
  clamp,
  ease,
  evaluateCaptionsAt,
  isValidCaptionPhraseStyleId,
  stripStyleResetLookKeys,
  type CaptionLook,
  type CaptionPhraseStyleId,
  type FrameCaptionWord,
  type VideoSpec,
} from '@/lib/engine';
import {
  FONT_CATALOG,
  NOTO_FALLBACK_FONTS,
  getCatalogFont,
  getDefaultScriptCatalogFont,
  type CaptionCatalogFontId,
} from '@/lib/fonts/catalog';
import {
  detectScriptsInText,
  detectTextDirection,
  getFallbackScriptsForFont,
} from '@/lib/fonts/scripts';
import {
  CAPTION_IN_ANIMS,
  CAPTION_OUT_ANIMS,
  GLITCH_COPY_CYAN,
  GLITCH_COPY_MAGENTA,
  computeAnimClipRect,
  computeGraphemeReveal,
  computeTypewriterClipRect,
  evalCaptionAnim,
  type CaptionAnimId,
  type CaptionOutAnimId,
} from './captionAnims';
import {
  computePhraseContentBounds,
  drawPhraseCaptions,
  getPhraseStyleDefaultFontId,
  getPhraseStyleSecondaryFontId,
  resolvePhraseStyleLanguageTab,
  type PhraseMeasureContext,
} from './phraseStyles';

export interface CaptionPreset {
  fontFamily: string;
  fontWeight: number;
  baseHeightRatio: number;
  maxWidthRatio: number;
  yRatio: number;
  strokeWidthRatio: number;
  fillColor: string;
  strokeColor: string;
  popWindow: number;
  popStartScale: number;
}

export const CAPTION_FONT_STACK =
  '"Noto Sans Bengali","Hind Siliguri","Noto Sans","Segoe UI",system-ui,sans-serif';

export const CAPTION_SIZES = ['s', 'm', 'l', 'xl'] as const;
export type CaptionSize = (typeof CAPTION_SIZES)[number];

export const CAPTION_COLORS = [
  'white',
  'yellow',
  'cyan',
  'green',
  'pink',
  'orange',
] as const;
export type CaptionColor = (typeof CAPTION_COLORS)[number];

export const CAPTION_POSITIONS = ['top', 'middle', 'lower', 'bottom'] as const;
export type CaptionPosition = (typeof CAPTION_POSITIONS)[number];

export const CAPTION_FONTS = ['standard', 'modern', 'clean', 'light'] as const;
export type CaptionFontId = CaptionCatalogFontId;

export const CAPTION_ANIMS = CAPTION_IN_ANIMS;
export { CAPTION_OUT_ANIMS };
export type { CaptionAnimId, CaptionOutAnimId };

export const CAPTION_OUTLINES = ['none', 'thin', 'normal', 'thick'] as const;
export type CaptionOutlineId = (typeof CAPTION_OUTLINES)[number];

export const CAPTION_BOXES = ['none', 'dark', 'light', 'yellow'] as const;
export type CaptionBoxId = (typeof CAPTION_BOXES)[number];

export interface CaptionFontSpec {
  id: CaptionFontId;
  label: string;
  fontFamily: string;
  fontWeight: number;
}

const BUILT_IN_LEGACY_SPECS: Record<(typeof CAPTION_FONTS)[number], CaptionFontSpec> = {
  standard: {
    id: 'standard',
    label: 'Standard',
    fontFamily: CAPTION_FONT_STACK,
    fontWeight: 800,
  },
  modern: {
    id: 'modern',
    label: 'Modern',
    fontFamily: '"Montserrat","Noto Sans Bengali","Hind Siliguri",system-ui,sans-serif',
    fontWeight: 700,
  },
  clean: {
    id: 'clean',
    label: 'Clean',
    fontFamily: '"Noto Sans Bengali","Hind Siliguri","Inter","Segoe UI",system-ui,sans-serif',
    fontWeight: 600,
  },
  light: {
    id: 'light',
    label: 'Light',
    fontFamily: '"Noto Sans Bengali","Montserrat",system-ui,sans-serif',
    fontWeight: 400,
  },
};

export const CAPTION_FONT_SPECS: Record<CaptionFontId, CaptionFontSpec> = Object.fromEntries(
  FONT_CATALOG.map((entry) => {
    const id = entry.id as CaptionFontId;
    if (entry.builtIn && Object.prototype.hasOwnProperty.call(BUILT_IN_LEGACY_SPECS, id)) {
      return [id, BUILT_IN_LEGACY_SPECS[id as (typeof CAPTION_FONTS)[number]]];
    }
    return [
      id,
      {
        id,
        label: entry.name,
        fontFamily: `"${entry.registeredFamily}",${CAPTION_FONT_STACK}`,
        fontWeight: entry.weight,
      },
    ];
  })
) as Record<CaptionFontId, CaptionFontSpec>;

export const CAPTION_OUTLINE_RATIOS: Record<CaptionOutlineId, number> = {
  none: 0,
  thin: 0.06,
  normal: 0.12,
  thick: 0.2,
};

export const CAPTION_BOX_COLORS: Record<Exclude<CaptionBoxId, 'none'>, string> = {
  dark: 'rgba(0,0,0,0.6)',
  light: 'rgba(255,255,255,0.88)',
  yellow: '#fde047',
};

export interface CaptionStyleSpec {
  size: CaptionSize;
  color: CaptionColor;
  position: CaptionPosition;
}

export const CAPTION_SIZE_RATIOS: Record<CaptionSize, number> = {
  s: 0.06,
  m: 0.075,
  l: 0.095,
  xl: 0.115,
};

export const CAPTION_COLOR_HEX: Record<CaptionColor, string> = {
  white: '#ffffff',
  yellow: '#fde047',
  cyan: '#22d3ee',
  green: '#4ade80',
  pink: '#f472b6',
  orange: '#fb923c',
};

export const CAPTION_POSITION_Y: Record<CaptionPosition, number> = {
  top: 0.22,
  middle: 0.5,
  lower: 0.7,
  bottom: 0.8,
};

export const DEFAULT_CAPTION_STYLE: CaptionStyleSpec = {
  size: 'm',
  color: 'white',
  position: 'lower',
};

export const MAX_CAPTION_STYLE_ID_LEN = 48;

const CAPTION_SAFE_MIN_Y = 0.12;
const CAPTION_SAFE_MAX_Y = 0.88;

const SIZE_SET = new Set<string>(CAPTION_SIZES);
const COLOR_SET = new Set<string>(CAPTION_COLORS);
const POSITION_SET = new Set<string>(CAPTION_POSITIONS);

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 1;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function strokeForFill(fillHex: string): string {
  return hexLuminance(fillHex) >= 0.42 ? '#0b0b10' : '#ffffff';
}

export function clampCaptionSizeStep(base: CaptionSize, delta: number): CaptionSize {
  const idx = CAPTION_SIZES.indexOf(base);
  const safeIdx = idx >= 0 ? idx : 1;
  const nextIdx = Math.max(0, Math.min(CAPTION_SIZES.length - 1, safeIdx + Math.trunc(delta)));
  return CAPTION_SIZES[nextIdx];
}

export function parseCaptionStyleId(id?: string): CaptionStyleSpec | null {
  if (!id || typeof id !== 'string') return null;
  const clean = id.trim().toLowerCase();
  if (!clean || clean.length > MAX_CAPTION_STYLE_ID_LEN) return null;
  if (clean === 'default') return { ...DEFAULT_CAPTION_STYLE };
  const parts = clean.split('-');
  if (parts.length !== 3) return null;
  const [size, color, position] = parts;
  if (!SIZE_SET.has(size) || !COLOR_SET.has(color) || !POSITION_SET.has(position)) {
    return null;
  }
  return {
    size: size as CaptionSize,
    color: color as CaptionColor,
    position: position as CaptionPosition,
  };
}

export function captionStyleId(spec: Partial<CaptionStyleSpec>): string {
  const size = spec.size && SIZE_SET.has(spec.size) ? spec.size : DEFAULT_CAPTION_STYLE.size;
  const color = spec.color && COLOR_SET.has(spec.color) ? spec.color : DEFAULT_CAPTION_STYLE.color;
  const position =
    spec.position && POSITION_SET.has(spec.position)
      ? spec.position
      : DEFAULT_CAPTION_STYLE.position;
  return `${size}-${color}-${position}`;
}

export const CAPTION_PRESETS: Record<string, CaptionPreset> = {
  default: {
    fontFamily: CAPTION_FONT_STACK,
    fontWeight: 800,
    baseHeightRatio: 0.075,
    maxWidthRatio: 0.86,
    yRatio: 0.7,
    strokeWidthRatio: 0.12,
    fillColor: '#ffffff',
    strokeColor: '#0b0b10',
    popWindow: 0.3,
    popStartScale: 0.85,
  },
};

function buildPresetFromStyle(style: CaptionStyleSpec): CaptionPreset {
  const baseHeightRatio = CAPTION_SIZE_RATIOS[style.size];
  const halfHeight = baseHeightRatio * 0.5;
  const rawY = CAPTION_POSITION_Y[style.position];
  const yRatio = Math.max(
    CAPTION_SAFE_MIN_Y + halfHeight,
    Math.min(CAPTION_SAFE_MAX_Y - halfHeight, rawY)
  );
  const fillColor = CAPTION_COLOR_HEX[style.color];
  return {
    fontFamily: CAPTION_FONT_STACK,
    fontWeight: 800,
    baseHeightRatio,
    maxWidthRatio: 0.86,
    yRatio,
    strokeWidthRatio: 0.12,
    fillColor,
    strokeColor: strokeForFill(fillColor),
    popWindow: 0.3,
    popStartScale: 0.85,
  };
}

export function getCaptionPreset(name?: string): CaptionPreset {
  if (name && Object.prototype.hasOwnProperty.call(CAPTION_PRESETS, name)) {
    return CAPTION_PRESETS[name];
  }
  const parsed = parseCaptionStyleId(name);
  if (parsed) {
    if (
      parsed.size === DEFAULT_CAPTION_STYLE.size &&
      parsed.color === DEFAULT_CAPTION_STYLE.color &&
      parsed.position === DEFAULT_CAPTION_STYLE.position
    ) {
      return CAPTION_PRESETS.default;
    }
    return buildPresetFromStyle(parsed);
  }
  return CAPTION_PRESETS.default;
}

/**
 * Pure helper: shrinks `basePx` until `measureWidth(fontSize) <= maxWidthPx` (min 10px).
 */
export function fitFontSize(
  measureWidth: (fontPx: number) => number,
  text: string,
  basePx: number,
  maxWidthPx: number
): number {
  const minPx = 10;
  if (!text) return Math.max(minPx, basePx);
  let size = Math.max(minPx, basePx);
  const measured = measureWidth(size);
  if (measured <= maxWidthPx || measured <= 0) {
    return size;
  }
  size = Math.max(minPx, size * (maxWidthPx / measured));
  // Guard rounding/hinting with one extra check
  let safety = 0;
  while (size > minPx && measureWidth(size) > maxWidthPx && safety < 6) {
    size = Math.max(minPx, size * 0.94);
    safety += 1;
  }
  return size;
}

/**
 * Pure helper: pop-in scale 0.85 -> 1.0 using `outBack` over the first 30% of word progress.
 */
export function captionPopScale(
  progress: number,
  popWindow = 0.3,
  startScale = 0.85
): number {
  const p = clamp(progress, 0, 1);
  if (p >= popWindow) return 1;
  const u = popWindow > 0 ? p / popWindow : 1;
  const k = ease('outBack', u);
  return startScale + (1 - startScale) * k;
}

export interface CaptionTextMeasureResult {
  width: number;
  actualBoundingBoxAscent?: number;
  actualBoundingBoxDescent?: number;
}

export type CaptionTextMeasurer = (
  fontCss: string,
  text: string
) => CaptionTextMeasureResult | number;

export interface CaptionLayout {
  cx: number;
  cy: number;
  fontCss: string;
  fontPx: number;
  textW: number;
  textH: number;
  boxW: number;
  boxH: number;
  rotationRad: number;
  zoom: number;
}

function toMeasureResult(raw: CaptionTextMeasureResult | number): CaptionTextMeasureResult {
  if (typeof raw === 'number') {
    return { width: Number.isFinite(raw) ? Math.max(0, raw) : 0 };
  }
  return raw && typeof raw.width === 'number'
    ? raw
    : { width: 0 };
}

function buildFallbackFamiliesForText(
  fontId: CaptionFontId,
  text: string | undefined,
  language: string | undefined
): string[] {
  if (!text) return [];
  const entry = getCatalogFont(fontId);
  if (!entry) return [];
  const usedScripts = detectScriptsInText(text, language);
  const missingScripts = getFallbackScriptsForFont(entry, usedScripts);
  const seen = new Set<string>();
  const families: string[] = [];
  for (const script of missingScripts) {
    const scriptDefault = fontId === 'standard' ? getDefaultScriptCatalogFont(script) : undefined;
    const fb = NOTO_FALLBACK_FONTS[script];
    const targetFamily =
      scriptDefault && !scriptDefault.builtIn
        ? scriptDefault.registeredFamily
        : fb?.registeredFamily;
    if (!targetFamily) continue;
    const quoted = `"${targetFamily}"`;
    if (!seen.has(quoted)) {
      seen.add(quoted);
      families.push(quoted);
    }
  }
  return families;
}

export const PHRASE_FONT_SIZE_SCALE = 1.2;
export const PHRASE_DEFAULT_STROKE_RATIO = 0.14;

export function resolveEffectiveCaptionFontId(
  look?: CaptionLook,
  phraseStyle?: CaptionPhraseStyleId,
  text?: string,
  language?: string
): { fontId: CaptionFontId; useCatalogSpec: boolean } {
  if (
    look?.font &&
    look.font !== 'standard' &&
    Object.prototype.hasOwnProperty.call(CAPTION_FONT_SPECS, look.font)
  ) {
    return { fontId: look.font, useCatalogSpec: true };
  }
  if (phraseStyle && isValidCaptionPhraseStyleId(phraseStyle)) {
    const langTab = resolvePhraseStyleLanguageTab(text, language);
    return { fontId: getPhraseStyleDefaultFontId(phraseStyle, langTab), useCatalogSpec: true };
  }
  const hasExplicitStandard = look?.font === 'standard';
  return { fontId: 'standard', useCatalogSpec: hasExplicitStandard };
}

export function resolveFontConfig(
  preset: CaptionPreset,
  look?: CaptionLook,
  text?: string,
  language?: string,
  phraseStyle?: CaptionPhraseStyleId
): {
  fontFamily: string;
  fontWeight: number;
} {
  const { fontId, useCatalogSpec } = resolveEffectiveCaptionFontId(
    look,
    phraseStyle,
    text,
    language
  );
  const entry = getCatalogFont(fontId);
  const baseFamily = useCatalogSpec ? CAPTION_FONT_SPECS[fontId].fontFamily : preset.fontFamily;
  const baseWeight = useCatalogSpec ? CAPTION_FONT_SPECS[fontId].fontWeight : preset.fontWeight;

  const fallbackFamilies = buildFallbackFamiliesForText(fontId, text, language);
  if (fallbackFamilies.length === 0) {
    return { fontFamily: baseFamily, fontWeight: baseWeight };
  }

  // For built-in fonts, preserve primary legacy stack and insert missing-script Noto fonts
  // right before generic system fallbacks so Latin/Bengali look stays identical.
  if (entry?.builtIn) {
    const insertToken = ',"Segoe UI"';
    const altToken = ',system-ui';
    const idx = baseFamily.includes(insertToken)
      ? baseFamily.indexOf(insertToken)
      : baseFamily.indexOf(altToken);
    if (idx >= 0) {
      return {
        fontFamily: `${baseFamily.slice(0, idx)},${fallbackFamilies.join(',')}${baseFamily.slice(idx)}`,
        fontWeight: baseWeight,
      };
    }
    return {
      fontFamily: `${baseFamily},${fallbackFamilies.join(',')}`,
      fontWeight: baseWeight,
    };
  }

  const primary = entry ? `"${entry.registeredFamily}"` : `"${fontId}"`;
  return {
    fontFamily: `${primary},${fallbackFamilies.join(',')},${CAPTION_FONT_STACK}`,
    fontWeight: baseWeight,
  };
}

function fitFontSizeAndCaptureMetrics(
  measure: CaptionTextMeasurer,
  fontWeight: number,
  fontFamily: string,
  text: string,
  basePx: number,
  maxWidthPx: number,
  needBoxMetrics: boolean
): { fontPx: number; fontCss: string; metrics: CaptionTextMeasureResult } {
  const minPx = 10;
  let lastMetrics: CaptionTextMeasureResult = { width: 0 };
  let lastMeasuredPx = -1;
  let lastFontCss = `${fontWeight} ${Math.max(minPx, basePx).toFixed(2)}px ${fontFamily}`;

  const measurePx = (px: number): number => {
    const css = `${fontWeight} ${px.toFixed(2)}px ${fontFamily}`;
    lastFontCss = css;
    lastMeasuredPx = px;
    lastMetrics = toMeasureResult(measure(css, text));
    return lastMetrics.width;
  };

  if (!text) {
    const px = Math.max(minPx, basePx);
    return {
      fontPx: px,
      fontCss: `${fontWeight} ${px.toFixed(2)}px ${fontFamily}`,
      metrics: { width: 0 },
    };
  }

  let size = Math.max(minPx, basePx);
  const measured = measurePx(size);
  if (measured > maxWidthPx && measured > 0) {
    size = Math.max(minPx, size * (maxWidthPx / measured));
    let safety = 0;
    while (size > minPx && measurePx(size) > maxWidthPx && safety < 6) {
      size = Math.max(minPx, size * 0.94);
      safety += 1;
    }
  }

  const finalCss = `${fontWeight} ${size.toFixed(2)}px ${fontFamily}`;
  if (needBoxMetrics && (lastMeasuredPx !== size || lastFontCss !== finalCss)) {
    lastMetrics = toMeasureResult(measure(finalCss, text));
  }

  return { fontPx: size, fontCss: finalCss, metrics: lastMetrics };
}

export interface CaptionPlacement {
  cx: number;
  cy: number;
  zoom: number;
  rotateDeg: number;
  rotationRad: number;
}

export function resolveCaptionPlacement(
  width: number,
  height: number,
  preset: CaptionPreset,
  look?: CaptionLook
): CaptionPlacement {
  const dx = look?.dx !== undefined && Number.isFinite(look.dx) ? clamp(look.dx, -0.45, 0.45) : 0;
  const dy = look?.dy !== undefined && Number.isFinite(look.dy) ? clamp(look.dy, -0.45, 0.45) : 0;
  const cx = dx === 0 ? width * 0.5 : clamp(width * (0.5 + dx), width * 0.05, width * 0.95);
  const cy =
    dy === 0
      ? height * preset.yRatio
      : clamp(height * (preset.yRatio + dy), height * 0.05, height * 0.95);

  const zoom =
    look?.zoom !== undefined && Number.isFinite(look.zoom) ? clamp(look.zoom, 0.5, 2.0) : 1;
  const rotateDeg =
    look?.rotate !== undefined && Number.isFinite(look.rotate) ? clamp(look.rotate, -180, 180) : 0;
  const rotationRad = rotateDeg === 0 ? 0 : (rotateDeg * Math.PI) / 180;

  return { cx, cy, zoom, rotateDeg, rotationRad };
}

export function resolvePhraseBaseFontPx(height: number, preset: CaptionPreset): number {
  return Math.max(10, height * preset.baseHeightRatio * PHRASE_FONT_SIZE_SCALE);
}

function computeCaptionLayoutInternal(
  measure: CaptionTextMeasurer,
  text: string,
  width: number,
  height: number,
  presetName: string | undefined,
  look: CaptionLook | undefined,
  needBoxMetrics: boolean,
  language?: string
): CaptionLayout {
  const preset = getCaptionPreset(presetName);
  const { fontFamily, fontWeight } = resolveFontConfig(preset, look, text, language);
  const basePx = height * preset.baseHeightRatio;
  const maxWidthPx = width * preset.maxWidthRatio;

  const { fontPx, fontCss, metrics } = fitFontSizeAndCaptureMetrics(
    measure,
    fontWeight,
    fontFamily,
    text,
    basePx,
    maxWidthPx,
    needBoxMetrics
  );

  const textW = Math.max(0, Number.isFinite(metrics.width) ? metrics.width : 0);
  const asc = metrics.actualBoundingBoxAscent;
  const desc = metrics.actualBoundingBoxDescent;
  const textH =
    typeof asc === 'number' &&
    typeof desc === 'number' &&
    Number.isFinite(asc) &&
    Number.isFinite(desc) &&
    asc + desc > 0
      ? asc + desc
      : fontPx * 1.15;

  const boxW = textW + fontPx * 0.7;
  const boxH = textH + fontPx * 0.4;

  const placement = resolveCaptionPlacement(width, height, preset, look);

  return {
    cx: placement.cx,
    cy: placement.cy,
    fontCss,
    fontPx,
    textW,
    textH,
    boxW,
    boxH,
    rotationRad: placement.rotationRad,
    zoom: placement.zoom,
  };
}

/**
 * Pure shared caption layout calculator used by both `drawCaptions` and the
 * editor's on-video box overlay so text position, fitted size, box bounds,
 * zoom, and rotation stay aligned.
 */
export function computeCaptionLayout(
  measure: CaptionTextMeasurer,
  text: string,
  width: number,
  height: number,
  presetName?: string,
  look?: CaptionLook,
  language?: string
): CaptionLayout {
  return computeCaptionLayoutInternal(measure, text, width, height, presetName, look, true, language);
}

export interface CaptionFontFaceLoader {
  load?: (font: string) => Promise<unknown>;
  ready?: Promise<unknown>;
}

/**
 * Returns font descriptor strings to preload for the active caption font.
 */
export function getCaptionFontRequests(
  look?: CaptionLook,
  sampleText?: string,
  language?: string,
  phraseStyle?: CaptionPhraseStyleId
): string[] {
  const { fontId } = resolveEffectiveCaptionFontId(look, phraseStyle, sampleText, language);
  const entry = getCatalogFont(fontId);
  const weight = CAPTION_FONT_SPECS[fontId].fontWeight;

  const requests: string[] = [];
  if (!entry || entry.builtIn) {
    requests.push(`${weight} 32px "Noto Sans Bengali"`);
    if (fontId === 'modern' || fontId === 'light') {
      requests.push(`${weight} 32px "Montserrat"`);
    } else if (fontId === 'clean') {
      requests.push(`${weight} 32px "Inter"`);
    }
  } else {
    requests.push(`${weight} 32px "${entry.registeredFamily}"`);
  }

  const secFontId = getPhraseStyleSecondaryFontId(
    phraseStyle,
    resolvePhraseStyleLanguageTab(sampleText, language)
  );
  if (secFontId) {
    const secEntry = getCatalogFont(secFontId);
    const secWeight = CAPTION_FONT_SPECS[secFontId].fontWeight;
    if (!secEntry || secEntry.builtIn) {
      requests.push(`${secWeight} 32px "Noto Sans Bengali"`);
    } else {
      requests.push(`${secWeight} 32px "${secEntry.registeredFamily}"`);
    }
  }

  if (sampleText) {
    for (const fbFamily of buildFallbackFamiliesForText(fontId, sampleText, language)) {
      const cleanName = fbFamily.replace(/^"|"$/g, '');
      requests.push(`700 32px "${cleanName}"`);
    }
  }

  return requests;
}

/**
 * Returns the deduplicated `(fontId, text)` pairs needed so both custom font choices
 * and per-style default fonts are preloaded for preview and export.
 */
export function collectRequiredCaptionFontLoads(
  captions: {
    phraseStyle?: CaptionPhraseStyleId;
    look?: CaptionLook;
    words?: readonly { text: string; phraseStyle?: CaptionPhraseStyleId }[];
  },
  language?: string
): Array<{ fontId: CaptionFontId | undefined; text: string; phraseStyle?: CaptionPhraseStyleId }> {
  const words = captions.words ?? [];
  const fullText = words
    .map((w) => w.text.trim())
    .filter(Boolean)
    .join(' ');
  const explicitFont = captions.look?.font;
  const globalStyle = isValidCaptionPhraseStyleId(captions.phraseStyle)
    ? captions.phraseStyle
    : undefined;
  const hasWordStyles = words.some((w) => isValidCaptionPhraseStyleId(w.phraseStyle));

  if (explicitFont && explicitFont !== 'standard' && !hasWordStyles) {
    const result: Array<{ fontId: CaptionFontId | undefined; text: string; phraseStyle?: CaptionPhraseStyleId }> = [
      { fontId: explicitFont, text: fullText, phraseStyle: captions.phraseStyle },
    ];
    if (globalStyle) {
      const secId = getPhraseStyleSecondaryFontId(
        globalStyle,
        resolvePhraseStyleLanguageTab(fullText, language)
      );
      if (secId && secId !== explicitFont) {
        result.push({ fontId: secId, text: fullText, phraseStyle: globalStyle });
      }
    }
    return result;
  }

  if (!globalStyle && !hasWordStyles) {
    return [{ fontId: explicitFont, text: fullText }];
  }

  if (words.length === 0 && globalStyle) {
    const langTab = resolvePhraseStyleLanguageTab('', language);
    const primaryId = getPhraseStyleDefaultFontId(globalStyle, langTab);
    const secId = getPhraseStyleSecondaryFontId(globalStyle, langTab);
    const out: Array<{ fontId: CaptionFontId | undefined; text: string; phraseStyle?: CaptionPhraseStyleId }> = [
      { fontId: primaryId, text: '', phraseStyle: globalStyle },
    ];
    if (secId && secId !== primaryId) {
      out.push({ fontId: secId, text: '', phraseStyle: globalStyle });
    }
    return out;
  }

  const grouped = new Map<
    string,
    { fontId: CaptionFontId; texts: string[]; phraseStyle?: CaptionPhraseStyleId }
  >();
  const addBucket = (fontId: CaptionFontId, text: string, style?: CaptionPhraseStyleId) => {
    const key = `${fontId}|${style ?? ''}`;
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = { fontId, texts: [], ...(style ? { phraseStyle: style } : {}) };
      grouped.set(key, bucket);
    }
    bucket.texts.push(text);
  };
  for (const w of words) {
    const trimmed = w.text.trim();
    if (!trimmed) continue;
    const wordStyle = isValidCaptionPhraseStyleId(w.phraseStyle) ? w.phraseStyle : undefined;
    const style = wordStyle ?? globalStyle;
    const langTab = resolvePhraseStyleLanguageTab(trimmed, language);
    const fontId: CaptionFontId = wordStyle
      ? getPhraseStyleDefaultFontId(wordStyle, langTab)
      : explicitFont && explicitFont !== 'standard'
        ? explicitFont
        : style
          ? getPhraseStyleDefaultFontId(style, langTab)
          : 'standard';
    addBucket(fontId, trimmed, style);
    if (style) {
      const secId = getPhraseStyleSecondaryFontId(style, langTab);
      if (secId && secId !== fontId) {
        addBucket(secId, trimmed, style);
      }
    }
  }

  if (grouped.size === 0) {
    const fallbackStyle = globalStyle;
    const langTab = resolvePhraseStyleLanguageTab('', language);
    const fontId: CaptionFontId | undefined = fallbackStyle
      ? getPhraseStyleDefaultFontId(fallbackStyle, langTab)
      : explicitFont;
    const out: Array<{ fontId: CaptionFontId | undefined; text: string; phraseStyle?: CaptionPhraseStyleId }> = [
      { fontId, text: fullText, ...(fallbackStyle ? { phraseStyle: fallbackStyle } : {}) },
    ];
    if (fallbackStyle) {
      const secId = getPhraseStyleSecondaryFontId(fallbackStyle, langTab);
      if (secId && secId !== fontId) {
        out.push({ fontId: secId, text: fullText, phraseStyle: fallbackStyle });
      }
    }
    return out;
  }

  return Array.from(grouped.values()).map((entry) => ({
    fontId: entry.fontId,
    text: entry.texts.join(' '),
    ...(entry.phraseStyle ? { phraseStyle: entry.phraseStyle } : {}),
  }));
}

/**
 * Preloads the web fonts needed for caption rendering (Montserrat / Noto Sans Bengali).
 * Safe to call in SSR or headless tests (resolves immediately when no FontFaceSet is passed).
 */
export async function ensureCaptionFontsLoaded(
  look?: CaptionLook,
  fonts?: CaptionFontFaceLoader | null,
  sampleText?: string,
  language?: string,
  phraseStyle?: CaptionPhraseStyleId
): Promise<void> {
  if (!fonts) return;

  const loads: Promise<unknown>[] = [];
  if (typeof fonts.load === 'function') {
    for (const req of getCaptionFontRequests(look, sampleText, language, phraseStyle)) {
      loads.push(fonts.load(req));
    }
  }
  try {
    if (loads.length > 0) {
      await Promise.allSettled(loads);
    }
    if (fonts.ready) {
      await fonts.ready;
    }
  } catch {
    // Ignore font loading errors on offline/headless devices
  }
}

function drawRoundedRectPath(
  ctx: Pick<
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    'beginPath' | 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'closePath'
  >,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export function resolveCaptionStrokeRatio(
  preset: CaptionPreset,
  look?: CaptionLook,
  phraseStyle?: CaptionPhraseStyleId
): number {
  if (phraseStyle && isValidCaptionPhraseStyleId(phraseStyle)) {
    if (look?.outline && Object.prototype.hasOwnProperty.call(CAPTION_OUTLINE_RATIOS, look.outline)) {
      return CAPTION_OUTLINE_RATIOS[look.outline];
    }
    return PHRASE_DEFAULT_STROKE_RATIO;
  }
  if (look?.outline && Object.prototype.hasOwnProperty.call(CAPTION_OUTLINE_RATIOS, look.outline)) {
    return CAPTION_OUTLINE_RATIOS[look.outline];
  }
  const box: CaptionBoxId = look?.box ?? 'none';
  if ((box === 'light' || box === 'yellow') && preset.fillColor.toLowerCase() === '#ffffff') {
    return 0;
  }
  return preset.strokeWidthRatio;
}

export interface CaptionBounds {
  /** Center X of the adjust rectangle in stage/video pixels (accounts for asymmetric content such as emoji_pop). */
  cx: number;
  /** Center Y of the adjust rectangle in stage/video pixels. */
  cy: number;
  /** Anchor pivot X (`dx`-adjusted) used by the renderer for zoom and rotation. */
  anchorCx: number;
  /** Anchor pivot Y (`dy`-adjusted) used by the renderer for zoom and rotation. */
  anchorCy: number;
  /** Full adjust rectangle width in stage/video pixels (already includes `zoom` and phrase `paddingPx * 2`). */
  width: number;
  /** Full adjust rectangle height in stage/video pixels (already includes `zoom` and phrase `paddingPx * 2`). */
  height: number;
  zoom: number;
  rotationRad: number;
  isPhrase: boolean;
  phraseStyle?: CaptionPhraseStyleId;
  baseYRatio: number;
}

/**
 * Shared pure bounds calculator used by both `CaptionBoxOverlay` and tests.
 * Uses the exact same layout code (`resolvePhraseLayout` / `computeCaptionLayoutInternal`),
 * font config (`resolveFontConfig`), font sizing, 85% phrase max width, and `dx`/`dy`/`zoom`/`rotate`
 * placement rules (`resolveCaptionPlacement`) as `drawCaptions`.
 */
export function computeCaptionBounds(
  ctx: PhraseMeasureContext,
  words: readonly FrameCaptionWord[] | undefined,
  opts: {
    width: number;
    height: number;
    preset?: string;
    look?: CaptionLook;
    language?: string;
    phraseStyle?: CaptionPhraseStyleId;
    paddingPx?: number;
  }
): CaptionBounds | null {
  const { width, height, look, language, paddingPx = 8 } = opts;
  if (!words || words.length === 0 || width <= 0 || height <= 0) return null;

  const active = words[0];
  if (!active || !active.text) return null;

  const preset = getCaptionPreset(opts.preset);
  const resolvedPhraseStyle = words[0]?.phraseStyle ?? opts.phraseStyle;

  if (isValidCaptionPhraseStyleId(resolvedPhraseStyle)) {
    const effectiveLook = words[0]?.isWordPhraseStyle ? stripStyleResetLookKeys(look) : look;
    const fullText = words.map((w) => w.text).join(' ');
    const { fontFamily, fontWeight } = resolveFontConfig(
      preset,
      effectiveLook,
      fullText,
      language,
      resolvedPhraseStyle
    );
    const baseFontPx = resolvePhraseBaseFontPx(height, preset);
    const placement = resolveCaptionPlacement(width, height, preset, effectiveLook);
    const strokeRatio = resolveCaptionStrokeRatio(preset, effectiveLook, resolvedPhraseStyle);
    const secFontId = getPhraseStyleSecondaryFontId(
      resolvedPhraseStyle,
      resolvePhraseStyleLanguageTab(fullText, language)
    );
    const secCfg = secFontId
      ? resolveFontConfig(preset, { ...(effectiveLook ?? {}), font: secFontId }, fullText, language)
      : null;
    const content = computePhraseContentBounds({
      ctx,
      words,
      phraseStyle: resolvedPhraseStyle,
      width,
      baseFontPx,
      fontFamily,
      fontWeight,
      ...(secCfg
        ? { secondaryFontFamily: secCfg.fontFamily, secondaryFontWeight: secCfg.fontWeight }
        : {}),
      strokeRatio,
      direction: detectTextDirection(fullText),
    });
    if (!content) return null;

    const cos = placement.rotationRad === 0 ? 1 : Math.cos(placement.rotationRad);
    const sin = placement.rotationRad === 0 ? 0 : Math.sin(placement.rotationRad);
    const scaledX = content.localCenterX * placement.zoom;
    const scaledY = content.localCenterY * placement.zoom;
    const boxCx = placement.cx + scaledX * cos - scaledY * sin;
    const boxCy = placement.cy + scaledX * sin + scaledY * cos;
    const pad = Math.max(0, paddingPx);

    return {
      cx: boxCx,
      cy: boxCy,
      anchorCx: placement.cx,
      anchorCy: placement.cy,
      width: content.width * placement.zoom + pad * 2,
      height: content.height * placement.zoom + pad * 2,
      zoom: placement.zoom,
      rotationRad: placement.rotationRad,
      isPhrase: true,
      phraseStyle: resolvedPhraseStyle,
      baseYRatio: preset.yRatio,
    };
  }

  const layout = computeCaptionLayoutInternal(
    (fontCss, text) => {
      ctx.font = fontCss;
      return ctx.measureText(text);
    },
    active.text,
    width,
    height,
    opts.preset,
    look,
    true,
    language
  );

  return {
    cx: layout.cx,
    cy: layout.cy,
    anchorCx: layout.cx,
    anchorCy: layout.cy,
    width: layout.boxW * layout.zoom,
    height: layout.boxH * layout.zoom,
    zoom: layout.zoom,
    rotationRad: layout.rotationRad,
    isPhrase: false,
    baseYRatio: preset.yRatio,
  };
}

/**
 * Evaluates the active caption/phrase at `timeSec` via `evaluateCaptionsAt` (matching preview & export)
 * and returns the exact adjust box bounds via `computeCaptionBounds`.
 */
export function computeCaptionBoundsForSpec(params: {
  ctx: PhraseMeasureContext;
  spec: VideoSpec;
  timeSec: number;
  width: number;
  height: number;
  language?: string;
  paddingPx?: number;
}): CaptionBounds | null {
  const { ctx, spec, timeSec, width, height, language, paddingPx } = params;
  const words = evaluateCaptionsAt(spec, timeSec);
  if (!words || words.length === 0) return null;
  return computeCaptionBounds(ctx, words, {
    width,
    height,
    preset: spec.captions.stylePreset,
    look: spec.captions.look,
    language,
    phraseStyle: spec.captions.phraseStyle,
    paddingPx,
  });
}

/**
 * Draws active caption word onto a 2D canvas context.
 * Defaults to clearing the canvas (`clear !== false`) for Preview overlay canvases;
 * pass `clear: false` when compositing onto an already-rendered export frame.
 */
export function drawCaptions(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  words: readonly FrameCaptionWord[] | undefined,
  opts: {
    width: number;
    height: number;
    preset?: string;
    clear?: boolean;
    look?: CaptionLook;
    language?: string;
    phraseStyle?: CaptionPhraseStyleId;
  }
): void {
  const { width, height, clear = true, look, language } = opts;
  if (clear !== false) {
    ctx.clearRect(0, 0, width, height);
  }
  if (!words || words.length === 0 || width <= 0 || height <= 0) return;

  const active = words[0];
  if (!active || !active.text) return;

  const preset = getCaptionPreset(opts.preset);
  const box: CaptionBoxId =
    look?.box && Object.prototype.hasOwnProperty.call(CAPTION_BOX_COLORS, look.box)
      ? look.box
      : 'none';
  const hasBox = box !== 'none';

  const resolvedPhraseStyle = words[0]?.phraseStyle ?? opts.phraseStyle;
  if (isValidCaptionPhraseStyleId(resolvedPhraseStyle)) {
    const effectiveLook = words[0]?.isWordPhraseStyle ? stripStyleResetLookKeys(look) : look;
    const fullText = words.map((w) => w.text).join(' ');
    const { fontFamily, fontWeight } = resolveFontConfig(
      preset,
      effectiveLook,
      fullText,
      language,
      resolvedPhraseStyle
    );
    const baseFontPx = resolvePhraseBaseFontPx(height, preset);
    const placement = resolveCaptionPlacement(width, height, preset, effectiveLook);
    const strokeRatio = resolveCaptionStrokeRatio(preset, effectiveLook, resolvedPhraseStyle);
    const secFontId = getPhraseStyleSecondaryFontId(
      resolvedPhraseStyle,
      resolvePhraseStyleLanguageTab(fullText, language)
    );
    const secCfg = secFontId
      ? resolveFontConfig(preset, { ...(effectiveLook ?? {}), font: secFontId }, fullText, language)
      : null;
    drawPhraseCaptions({
      ctx,
      words,
      phraseStyle: resolvedPhraseStyle,
      width,
      height,
      cx: placement.cx,
      cy: placement.cy,
      baseFontPx,
      fontFamily,
      fontWeight,
      ...(secCfg
        ? { secondaryFontFamily: secCfg.fontFamily, secondaryFontWeight: secCfg.fontWeight }
        : {}),
      normalFillColor: preset.fillColor,
      strokeRatio,
      direction: detectTextDirection(fullText),
      zoom: placement.zoom,
      rotationRad: placement.rotationRad,
      look: effectiveLook,
      popWindow: preset.popWindow,
      popStartScale: preset.popStartScale,
    });
    return;
  }

  ctx.save();
  ctx.direction = detectTextDirection(active.text);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const layout = computeCaptionLayoutInternal(
    (fontCss, text) => {
      ctx.font = fontCss;
      return ctx.measureText(text);
    },
    active.text,
    width,
    height,
    opts.preset,
    look,
    hasBox,
    language
  );

  ctx.font = layout.fontCss;

  const p = clamp(active.progress, 0, 1);
  const animTransform = evalCaptionAnim({
    anim: look?.anim,
    animOut: look?.animOut,
    speed: look?.animSpeed,
    progress: p,
    popWindow: preset.popWindow,
    popStartScale: preset.popStartScale,
  });

  const totalScaleX = animTransform.scale * animTransform.scaleX * layout.zoom;
  const totalScaleY = animTransform.scale * animTransform.scaleY * layout.zoom;
  const totalRotation = layout.rotationRad + animTransform.rotationRad;
  const offsetXPx = animTransform.offsetX * layout.fontPx;
  const offsetYPx = animTransform.offsetY * layout.fontPx;
  const direction = detectTextDirection(active.text);

  ctx.translate(layout.cx, layout.cy);
  if (totalRotation !== 0) {
    ctx.rotate(totalRotation);
  }
  ctx.scale(totalScaleX, totalScaleY);

  const strokeRatio = resolveCaptionStrokeRatio(preset, look);
  const lineWidth = Math.max(1, layout.fontPx * strokeRatio);
  const hasAnimClip = animTransform.clipMode !== 'none' && animTransform.clipProgress < 1;
  if (hasAnimClip) {
    if (animTransform.clipProgress <= 0) {
      ctx.restore();
      return;
    }
    const baseW = hasBox ? layout.boxW : layout.textW;
    const baseH = hasBox ? layout.boxH : layout.textH + layout.fontPx * 0.4;
    const clipPad = Math.max(2, Math.ceil(lineWidth * 0.65) + 2);
    const clipRect = computeAnimClipRect({
      x: -baseW * 0.5,
      y: -baseH * 0.5,
      width: baseW,
      height: baseH,
      clipProgress: animTransform.clipProgress,
      clipMode: animTransform.clipMode,
      direction,
      pad: clipPad,
    });
    ctx.beginPath();
    ctx.rect(clipRect.x, clipRect.y, clipRect.width, clipRect.height);
    ctx.clip();
  }

  if (offsetXPx !== 0 || offsetYPx !== 0) {
    ctx.translate(offsetXPx, offsetYPx);
  }
  const baseGlobalAlpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1;
  if (animTransform.alpha !== 1) {
    ctx.globalAlpha = baseGlobalAlpha * animTransform.alpha;
  }

  if (hasBox) {
    ctx.fillStyle = CAPTION_BOX_COLORS[box];
    drawRoundedRectPath(
      ctx,
      -layout.boxW * 0.5,
      -layout.boxH * 0.5,
      layout.boxW,
      layout.boxH,
      layout.fontPx * 0.3
    );
    ctx.fill();
  }

  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = preset.strokeColor;
  ctx.fillStyle = preset.fillColor;

  const drawTextWithGlitch = () => {
    const glitchDx = animTransform.glitchOffsetX * layout.fontPx;
    if (glitchDx > 0 && animTransform.glitchAlpha > 0) {
      const currentAlpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1;
      ctx.save();
      ctx.globalAlpha = currentAlpha * animTransform.glitchAlpha;
      ctx.fillStyle = GLITCH_COPY_CYAN;
      ctx.fillText(active.text, -glitchDx, 0);
      ctx.fillStyle = GLITCH_COPY_MAGENTA;
      ctx.fillText(active.text, glitchDx, 0);
      ctx.restore();
      ctx.fillStyle = preset.fillColor;
    }
    if (strokeRatio > 0) {
      ctx.strokeText(active.text, 0, 0);
    }
    ctx.fillText(active.text, 0, 0);
  };

  if (animTransform.reveal < 1) {
    const revealInfo = computeGraphemeReveal(active.text, animTransform.reveal);
    if (revealInfo.visibleCount > 0) {
      const fullW = ctx.measureText(active.text).width;
      const prefixW =
        revealInfo.visibleCount >= revealInfo.total
          ? fullW
          : ctx.measureText(revealInfo.revealedPrefix).width;
      const clipRect = computeTypewriterClipRect({
        fullW,
        prefixW,
        visibleCount: revealInfo.visibleCount,
        total: revealInfo.total,
        textH: layout.textH,
        fontPx: layout.fontPx,
        lineWidth,
        direction,
      });
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipRect.x, clipRect.y, clipRect.width, clipRect.height);
      ctx.clip();
      drawTextWithGlitch();
      ctx.restore();
    }
  } else {
    drawTextWithGlitch();
  }
  ctx.restore();
}
