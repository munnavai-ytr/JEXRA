export const FONT_CATEGORIES = ['Clean', 'Bold', 'Stylish', 'Handwriting'] as const;
export type FontCategory = (typeof FONT_CATEGORIES)[number];

export const BUILT_IN_CAPTION_FONT_IDS = ['standard', 'modern', 'clean', 'light'] as const;
export type BuiltInCaptionFontId = (typeof BUILT_IN_CAPTION_FONT_IDS)[number];

export const SCRIPT_IDS = [
  'latin',
  'cyrillic',
  'greek',
  'bengali',
  'devanagari',
  'arabic',
  'hebrew',
  'thai',
  'tamil',
  'telugu',
  'kannada',
  'malayalam',
  'gujarati',
  'gurmukhi',
  'oriya',
  'sinhala',
  'myanmar',
  'khmer',
  'lao',
  'ethiopic',
  'georgian',
  'armenian',
  'japanese',
  'korean',
  'hans',
  'hant',
] as const;

export type ScriptId = (typeof SCRIPT_IDS)[number];

export const SCRIPT_LABELS: Record<ScriptId, string> = {
  latin: 'Latin',
  cyrillic: 'Cyrillic',
  greek: 'Greek',
  bengali: 'Bengali',
  devanagari: 'Devanagari',
  arabic: 'Arabic',
  hebrew: 'Hebrew',
  thai: 'Thai',
  tamil: 'Tamil',
  telugu: 'Telugu',
  kannada: 'Kannada',
  malayalam: 'Malayalam',
  gujarati: 'Gujarati',
  gurmukhi: 'Gurmukhi',
  oriya: 'Oriya',
  sinhala: 'Sinhala',
  myanmar: 'Myanmar',
  khmer: 'Khmer',
  lao: 'Lao',
  ethiopic: 'Ethiopic',
  georgian: 'Georgian',
  armenian: 'Armenian',
  japanese: 'Japanese',
  korean: 'Korean',
  hans: 'Simplified Chinese',
  hant: 'Traditional Chinese',
};

export interface CatalogFontEntry {
  id: string;
  name: string;
  family: string;
  /** Unique FontFace family name prefixed with "JX " for downloaded fonts */
  registeredFamily: string;
  category: FontCategory;
  weight: number;
  scripts: readonly ScriptId[];
  builtIn: boolean;
  /** Google Fonts css2 family query parameter (downloadable fonts only) */
  googleFamily?: string;
  /** Exact legacy CSS font stack (built-in fonts only) */
  legacyFontStack?: string;
}

export interface NotoFallbackEntry {
  script: ScriptId;
  family: string;
  registeredFamily: string;
  googleFamily: string;
  weight: number;
}

export const BUILT_IN_FONT_STACK =
  '"Noto Sans Bengali","Hind Siliguri","Noto Sans","Segoe UI",system-ui,sans-serif';

/**
 * Built-in caption fonts preserve their exact legacy IDs, weights, and stacks
 * so existing saved projects render identically with zero downloads.
 *
 * Downloadable Google Fonts weights and subsets were verified live against the
 * Google Fonts css2 API before adding each entry.
 */
export const FONT_CATALOG: readonly CatalogFontEntry[] = [
  // Built-in fonts (no download required)
  {
    id: 'standard',
    name: 'Standard',
    family: 'Noto Sans Bengali',
    registeredFamily: 'Noto Sans Bengali',
    category: 'Clean',
    weight: 800,
    scripts: ['latin', 'bengali'],
    builtIn: true,
    legacyFontStack: BUILT_IN_FONT_STACK,
  },
  {
    id: 'modern',
    name: 'Modern',
    family: 'Montserrat',
    registeredFamily: 'Montserrat',
    category: 'Bold',
    weight: 700,
    scripts: ['latin', 'bengali'],
    builtIn: true,
    legacyFontStack: '"Montserrat","Noto Sans Bengali","Hind Siliguri",system-ui,sans-serif',
  },
  {
    id: 'clean',
    name: 'Clean',
    family: 'Inter',
    registeredFamily: 'Inter',
    category: 'Clean',
    weight: 600,
    scripts: ['latin', 'bengali'],
    builtIn: true,
    legacyFontStack: '"Noto Sans Bengali","Hind Siliguri","Inter","Segoe UI",system-ui,sans-serif',
  },
  {
    id: 'light',
    name: 'Light',
    family: 'Montserrat',
    registeredFamily: 'Montserrat',
    category: 'Clean',
    weight: 400,
    scripts: ['latin', 'bengali'],
    builtIn: true,
    legacyFontStack: '"Noto Sans Bengali","Montserrat",system-ui,sans-serif',
  },

  // Latin downloadable fonts
  {
    id: 'anton',
    name: 'Anton',
    family: 'Anton',
    registeredFamily: 'JX Anton',
    category: 'Bold',
    weight: 400,
    scripts: ['latin'],
    builtIn: false,
    googleFamily: 'Anton',
  },
  {
    id: 'bebas-neue',
    name: 'Bebas Neue',
    family: 'Bebas Neue',
    registeredFamily: 'JX Bebas Neue',
    category: 'Bold',
    weight: 400,
    scripts: ['latin'],
    builtIn: false,
    googleFamily: 'Bebas+Neue',
  },
  {
    id: 'oswald',
    name: 'Oswald',
    family: 'Oswald',
    registeredFamily: 'JX Oswald',
    category: 'Bold',
    weight: 700,
    scripts: ['latin', 'cyrillic'],
    builtIn: false,
    googleFamily: 'Oswald',
  },
  {
    id: 'poppins',
    name: 'Poppins',
    family: 'Poppins',
    registeredFamily: 'JX Poppins',
    category: 'Clean',
    weight: 700,
    scripts: ['latin', 'devanagari'],
    builtIn: false,
    googleFamily: 'Poppins',
  },
  {
    id: 'playfair-display',
    name: 'Playfair Display',
    family: 'Playfair Display',
    registeredFamily: 'JX Playfair Display',
    category: 'Stylish',
    weight: 700,
    scripts: ['latin', 'cyrillic'],
    builtIn: false,
    googleFamily: 'Playfair+Display',
  },
  {
    id: 'pacifico',
    name: 'Pacifico',
    family: 'Pacifico',
    registeredFamily: 'JX Pacifico',
    category: 'Handwriting',
    weight: 400,
    scripts: ['latin', 'cyrillic'],
    builtIn: false,
    googleFamily: 'Pacifico',
  },
  {
    id: 'lobster',
    name: 'Lobster',
    family: 'Lobster',
    registeredFamily: 'JX Lobster',
    category: 'Stylish',
    weight: 400,
    scripts: ['latin', 'cyrillic'],
    builtIn: false,
    googleFamily: 'Lobster',
  },
  {
    id: 'archivo-black',
    name: 'Archivo Black',
    family: 'Archivo Black',
    registeredFamily: 'JX Archivo Black',
    category: 'Bold',
    weight: 400,
    scripts: ['latin'],
    builtIn: false,
    googleFamily: 'Archivo+Black',
  },
  {
    id: 'bangers',
    name: 'Bangers',
    family: 'Bangers',
    registeredFamily: 'JX Bangers',
    category: 'Bold',
    weight: 400,
    scripts: ['latin'],
    builtIn: false,
    googleFamily: 'Bangers',
  },
  {
    id: 'luckiest-guy',
    name: 'Luckiest Guy',
    family: 'Luckiest Guy',
    registeredFamily: 'JX Luckiest Guy',
    category: 'Bold',
    weight: 400,
    scripts: ['latin'],
    builtIn: false,
    googleFamily: 'Luckiest+Guy',
  },
  {
    id: 'permanent-marker',
    name: 'Permanent Marker',
    family: 'Permanent Marker',
    registeredFamily: 'JX Permanent Marker',
    category: 'Handwriting',
    weight: 400,
    scripts: ['latin'],
    builtIn: false,
    googleFamily: 'Permanent+Marker',
  },

  // Bengali downloadable fonts
  {
    id: 'hind-siliguri',
    name: 'Hind Siliguri',
    family: 'Hind Siliguri',
    registeredFamily: 'JX Hind Siliguri',
    category: 'Clean',
    weight: 700,
    scripts: ['bengali', 'latin'],
    builtIn: false,
    googleFamily: 'Hind+Siliguri',
  },
  {
    id: 'atma',
    name: 'Atma',
    family: 'Atma',
    registeredFamily: 'JX Atma',
    category: 'Handwriting',
    weight: 700,
    scripts: ['bengali', 'latin'],
    builtIn: false,
    googleFamily: 'Atma',
  },
  {
    id: 'baloo-da-2',
    name: 'Baloo Da 2',
    family: 'Baloo Da 2',
    registeredFamily: 'JX Baloo Da 2',
    category: 'Bold',
    weight: 700,
    scripts: ['bengali', 'latin'],
    builtIn: false,
    googleFamily: 'Baloo+Da+2',
  },
  {
    id: 'galada',
    name: 'Galada',
    family: 'Galada',
    registeredFamily: 'JX Galada',
    category: 'Handwriting',
    weight: 400,
    scripts: ['bengali', 'latin'],
    builtIn: false,
    googleFamily: 'Galada',
  },
  {
    id: 'anek-bangla',
    name: 'Anek Bangla',
    family: 'Anek Bangla',
    registeredFamily: 'JX Anek Bangla',
    category: 'Clean',
    weight: 700,
    scripts: ['bengali', 'latin'],
    builtIn: false,
    googleFamily: 'Anek+Bangla',
  },
  {
    id: 'tiro-bangla',
    name: 'Tiro Bangla',
    family: 'Tiro Bangla',
    registeredFamily: 'JX Tiro Bangla',
    category: 'Stylish',
    weight: 400,
    scripts: ['bengali', 'latin'],
    builtIn: false,
    googleFamily: 'Tiro+Bangla',
  },
  {
    id: 'alkatra',
    name: 'Alkatra',
    family: 'Alkatra',
    registeredFamily: 'JX Alkatra',
    category: 'Stylish',
    weight: 700,
    scripts: ['bengali', 'devanagari', 'latin'],
    builtIn: false,
    googleFamily: 'Alkatra',
  },
  {
    id: 'noto-serif-bengali',
    name: 'Noto Serif Bengali',
    family: 'Noto Serif Bengali',
    registeredFamily: 'JX Noto Serif Bengali',
    category: 'Stylish',
    weight: 800,
    scripts: ['bengali', 'latin'],
    builtIn: false,
    googleFamily: 'Noto+Serif+Bengali',
  },
  {
    id: 'mina',
    name: 'Mina',
    family: 'Mina',
    registeredFamily: 'JX Mina',
    category: 'Clean',
    weight: 700,
    scripts: ['bengali', 'latin'],
    builtIn: false,
    googleFamily: 'Mina',
  },

  // Arabic downloadable font
  {
    id: 'cairo',
    name: 'Cairo',
    family: 'Cairo',
    registeredFamily: 'JX Cairo',
    category: 'Clean',
    weight: 700,
    scripts: ['arabic', 'latin'],
    builtIn: false,
    googleFamily: 'Cairo',
  },

  // Hindi / Devanagari downloadable fonts
  {
    id: 'baloo-2',
    name: 'Baloo 2',
    family: 'Baloo 2',
    registeredFamily: 'JX Baloo 2',
    category: 'Bold',
    weight: 700,
    scripts: ['devanagari', 'latin'],
    builtIn: false,
    googleFamily: 'Baloo+2',
  },
  {
    id: 'hind',
    name: 'Hind',
    family: 'Hind',
    registeredFamily: 'JX Hind',
    category: 'Clean',
    weight: 700,
    scripts: ['devanagari', 'latin'],
    builtIn: false,
    googleFamily: 'Hind',
  },
  {
    id: 'teko',
    name: 'Teko',
    family: 'Teko',
    registeredFamily: 'JX Teko',
    category: 'Bold',
    weight: 600,
    scripts: ['devanagari', 'latin'],
    builtIn: false,
    googleFamily: 'Teko',
  },
  {
    id: 'kalam',
    name: 'Kalam',
    family: 'Kalam',
    registeredFamily: 'JX Kalam',
    category: 'Handwriting',
    weight: 700,
    scripts: ['devanagari', 'latin'],
    builtIn: false,
    googleFamily: 'Kalam',
  },
  {
    id: 'rozha-one',
    name: 'Rozha One',
    family: 'Rozha One',
    registeredFamily: 'JX Rozha One',
    category: 'Stylish',
    weight: 400,
    scripts: ['devanagari', 'latin'],
    builtIn: false,
    googleFamily: 'Rozha+One',
  },
] as const;

export const CAPTION_FONT_IDS = [
  'standard',
  'modern',
  'clean',
  'light',
  'anton',
  'bebas-neue',
  'oswald',
  'poppins',
  'playfair-display',
  'pacifico',
  'lobster',
  'archivo-black',
  'bangers',
  'luckiest-guy',
  'permanent-marker',
  'hind-siliguri',
  'atma',
  'baloo-da-2',
  'galada',
  'anek-bangla',
  'tiro-bangla',
  'alkatra',
  'noto-serif-bengali',
  'mina',
  'cairo',
  'baloo-2',
  'hind',
  'teko',
  'kalam',
  'rozha-one',
] as const;

export type CaptionCatalogFontId = (typeof CAPTION_FONT_IDS)[number];

const CATALOG_BY_ID = new Map<string, CatalogFontEntry>(
  FONT_CATALOG.map((entry) => [entry.id, entry])
);

export const DEFAULT_SCRIPT_FONT_ID: Partial<Record<ScriptId, CaptionCatalogFontId>> = {
  devanagari: 'hind',
  arabic: 'cairo',
};

export function getDefaultScriptCatalogFont(script: ScriptId): CatalogFontEntry | undefined {
  const mappedId = DEFAULT_SCRIPT_FONT_ID[script];
  return mappedId ? CATALOG_BY_ID.get(mappedId) : undefined;
}

export const CAPTION_FONT_ID_SET: ReadonlySet<string> = new Set<string>(CAPTION_FONT_IDS);

export function isValidCaptionFontId(id: string | undefined | null): id is CaptionCatalogFontId {
  return typeof id === 'string' && CAPTION_FONT_ID_SET.has(id);
}

export function getCatalogFont(id: string | undefined | null): CatalogFontEntry | undefined {
  if (!id) return undefined;
  return CATALOG_BY_ID.get(id);
}

export function getCatalogFontOrDefault(id: string | undefined | null): CatalogFontEntry {
  return getCatalogFont(id) ?? FONT_CATALOG[0];
}

export function getPreviewFamilyName(entry: CatalogFontEntry): string {
  return entry.builtIn ? entry.registeredFamily : `JX Preview ${entry.name}`;
}

const SCRIPT_PREVIEW_SAMPLES: Partial<Record<ScriptId, string>> = {
  bengali: 'কখগ',
  devanagari: 'कखग',
  arabic: 'أبجد',
};

/**
 * Returns a short sample string in the font's primary non-Latin script (for FontPanel preview tiles),
 * or undefined when the font name itself already renders in its primary script.
 */
export function getFontPreviewSample(entry: CatalogFontEntry): string | undefined {
  if (entry.builtIn) return undefined;
  for (const script of entry.scripts) {
    if (script === 'latin') continue;
    const sample = SCRIPT_PREVIEW_SAMPLES[script];
    if (sample) return sample;
  }
  return undefined;
}

/**
 * Returns the full text subset to request from Google Fonts when loading a font preview tile
 * (always includes the font name plus its native script sample when applicable).
 */
export function getFontPreviewRequestText(entry: CatalogFontEntry): string {
  const sample = getFontPreviewSample(entry);
  return sample ? `${entry.name} ${sample}` : entry.name;
}

/**
 * Noto fallback fonts downloaded on demand when captions contain scripts
 * not supported by the selected font. All verified against Google Fonts css2.
 */
const NOTO_SANS_ENTRY: Omit<NotoFallbackEntry, 'script'> = {
  family: 'Noto Sans',
  registeredFamily: 'JX Noto Sans',
  googleFamily: 'Noto+Sans',
  weight: 700,
};

export const NOTO_FALLBACK_FONTS: Record<ScriptId, NotoFallbackEntry> = {
  latin: { script: 'latin', ...NOTO_SANS_ENTRY },
  cyrillic: { script: 'cyrillic', ...NOTO_SANS_ENTRY },
  greek: { script: 'greek', ...NOTO_SANS_ENTRY },
  bengali: {
    script: 'bengali',
    family: 'Noto Sans Bengali',
    registeredFamily: 'JX Noto Sans Bengali',
    googleFamily: 'Noto+Sans+Bengali',
    weight: 700,
  },
  devanagari: {
    script: 'devanagari',
    family: 'Noto Sans Devanagari',
    registeredFamily: 'JX Noto Sans Devanagari',
    googleFamily: 'Noto+Sans+Devanagari',
    weight: 700,
  },
  arabic: {
    script: 'arabic',
    family: 'Noto Sans Arabic',
    registeredFamily: 'JX Noto Sans Arabic',
    googleFamily: 'Noto+Sans+Arabic',
    weight: 700,
  },
  hebrew: {
    script: 'hebrew',
    family: 'Noto Sans Hebrew',
    registeredFamily: 'JX Noto Sans Hebrew',
    googleFamily: 'Noto+Sans+Hebrew',
    weight: 700,
  },
  thai: {
    script: 'thai',
    family: 'Noto Sans Thai',
    registeredFamily: 'JX Noto Sans Thai',
    googleFamily: 'Noto+Sans+Thai',
    weight: 700,
  },
  tamil: {
    script: 'tamil',
    family: 'Noto Sans Tamil',
    registeredFamily: 'JX Noto Sans Tamil',
    googleFamily: 'Noto+Sans+Tamil',
    weight: 700,
  },
  telugu: {
    script: 'telugu',
    family: 'Noto Sans Telugu',
    registeredFamily: 'JX Noto Sans Telugu',
    googleFamily: 'Noto+Sans+Telugu',
    weight: 700,
  },
  kannada: {
    script: 'kannada',
    family: 'Noto Sans Kannada',
    registeredFamily: 'JX Noto Sans Kannada',
    googleFamily: 'Noto+Sans+Kannada',
    weight: 700,
  },
  malayalam: {
    script: 'malayalam',
    family: 'Noto Sans Malayalam',
    registeredFamily: 'JX Noto Sans Malayalam',
    googleFamily: 'Noto+Sans+Malayalam',
    weight: 700,
  },
  gujarati: {
    script: 'gujarati',
    family: 'Noto Sans Gujarati',
    registeredFamily: 'JX Noto Sans Gujarati',
    googleFamily: 'Noto+Sans+Gujarati',
    weight: 700,
  },
  gurmukhi: {
    script: 'gurmukhi',
    family: 'Noto Sans Gurmukhi',
    registeredFamily: 'JX Noto Sans Gurmukhi',
    googleFamily: 'Noto+Sans+Gurmukhi',
    weight: 700,
  },
  oriya: {
    script: 'oriya',
    family: 'Noto Sans Oriya',
    registeredFamily: 'JX Noto Sans Oriya',
    googleFamily: 'Noto+Sans+Oriya',
    weight: 700,
  },
  sinhala: {
    script: 'sinhala',
    family: 'Noto Sans Sinhala',
    registeredFamily: 'JX Noto Sans Sinhala',
    googleFamily: 'Noto+Sans+Sinhala',
    weight: 700,
  },
  myanmar: {
    script: 'myanmar',
    family: 'Noto Sans Myanmar',
    registeredFamily: 'JX Noto Sans Myanmar',
    googleFamily: 'Noto+Sans+Myanmar',
    weight: 700,
  },
  khmer: {
    script: 'khmer',
    family: 'Noto Sans Khmer',
    registeredFamily: 'JX Noto Sans Khmer',
    googleFamily: 'Noto+Sans+Khmer',
    weight: 700,
  },
  lao: {
    script: 'lao',
    family: 'Noto Sans Lao',
    registeredFamily: 'JX Noto Sans Lao',
    googleFamily: 'Noto+Sans+Lao',
    weight: 700,
  },
  ethiopic: {
    script: 'ethiopic',
    family: 'Noto Sans Ethiopic',
    registeredFamily: 'JX Noto Sans Ethiopic',
    googleFamily: 'Noto+Sans+Ethiopic',
    weight: 700,
  },
  georgian: {
    script: 'georgian',
    family: 'Noto Sans Georgian',
    registeredFamily: 'JX Noto Sans Georgian',
    googleFamily: 'Noto+Sans+Georgian',
    weight: 700,
  },
  armenian: {
    script: 'armenian',
    family: 'Noto Sans Armenian',
    registeredFamily: 'JX Noto Sans Armenian',
    googleFamily: 'Noto+Sans+Armenian',
    weight: 700,
  },
  japanese: {
    script: 'japanese',
    family: 'Noto Sans JP',
    registeredFamily: 'JX Noto Sans JP',
    googleFamily: 'Noto+Sans+JP',
    weight: 700,
  },
  korean: {
    script: 'korean',
    family: 'Noto Sans KR',
    registeredFamily: 'JX Noto Sans KR',
    googleFamily: 'Noto+Sans+KR',
    weight: 700,
  },
  hans: {
    script: 'hans',
    family: 'Noto Sans SC',
    registeredFamily: 'JX Noto Sans SC',
    googleFamily: 'Noto+Sans+SC',
    weight: 700,
  },
  hant: {
    script: 'hant',
    family: 'Noto Sans TC',
    registeredFamily: 'JX Noto Sans TC',
    googleFamily: 'Noto+Sans+TC',
    weight: 700,
  },
};
