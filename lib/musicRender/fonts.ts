import type { MusicLyricLanguage, MusicTypographyStyle } from '@/lib/music/types';

export const MUSIC_FONT_FAMILIES = {
  latin: 'Montserrat',
  bengali: 'Noto Sans Bengali',
  devanagari: 'Noto Sans Devanagari',
} as const;

let fontsLoadedPromise: Promise<void> | null = null;
const loadedScopes = new WeakSet<FontFaceSet>();

interface BundledFontSpec {
  family: string;
  weight: string;
  url: string;
}

function getBundledFontSpecs(): BundledFontSpec[] {
  try {
    return [
      {
        family: MUSIC_FONT_FAMILIES.latin,
        weight: '400',
        url: new URL(
          '@fontsource/montserrat/files/montserrat-latin-400-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.latin,
        weight: '600',
        url: new URL(
          '@fontsource/montserrat/files/montserrat-latin-600-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.latin,
        weight: '700',
        url: new URL(
          '@fontsource/montserrat/files/montserrat-latin-700-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.latin,
        weight: '800',
        url: new URL(
          '@fontsource/montserrat/files/montserrat-latin-800-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.bengali,
        weight: '400',
        url: new URL(
          '@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-400-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.bengali,
        weight: '600',
        url: new URL(
          '@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-600-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.bengali,
        weight: '700',
        url: new URL(
          '@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.devanagari,
        weight: '400',
        url: new URL(
          '@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.devanagari,
        weight: '600',
        url: new URL(
          '@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-600-normal.woff2',
          import.meta.url
        ).href,
      },
      {
        family: MUSIC_FONT_FAMILIES.devanagari,
        weight: '700',
        url: new URL(
          '@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff2',
          import.meta.url
        ).href,
      },
    ];
  } catch {
    return [];
  }
}

function getActiveFontFaceSet(): FontFaceSet | null {
  if (typeof document !== 'undefined' && document.fonts) {
    return document.fonts;
  }
  if (
    typeof self !== 'undefined' &&
    'fonts' in self &&
    (self as unknown as { fonts?: FontFaceSet }).fonts
  ) {
    return (self as unknown as { fonts: FontFaceSet }).fonts;
  }
  return null;
}

/**
 * Registers and loads offline-bundled Montserrat, Noto Sans Bengali, and Noto Sans Devanagari
 * in both window `document.fonts` AND Web Worker `self.fonts` with zero external requests.
 */
export async function ensureMusicRendererFontsLoaded(): Promise<void> {
  const fontSet = getActiveFontFaceSet();
  if (!fontSet || typeof FontFace === 'undefined') return;
  if (loadedScopes.has(fontSet) && fontsLoadedPromise) {
    return fontsLoadedPromise;
  }

  loadedScopes.add(fontSet);
  const task = (async () => {
    const specs = getBundledFontSpecs();
    const loads: Promise<FontFace>[] = [];
    for (const spec of specs) {
      try {
        const ff = new FontFace(spec.family, `url("${spec.url}")`, {
          weight: spec.weight,
          style: 'normal',
        });
        fontSet.add(ff);
        loads.push(ff.load());
      } catch {
        // Ignore font registration error on restricted WebViews
      }
    }
    await Promise.allSettled(loads);
    if ('ready' in fontSet) {
      await fontSet.ready.catch(() => undefined);
    }
  })();

  fontsLoadedPromise = task;
  return task;
}

export function selectMusicFontStack(language: MusicLyricLanguage, sampleText?: string): string {
  const hasBengali =
    language === 'bn' || (typeof sampleText === 'string' && /[\u0980-\u09FF]/.test(sampleText));
  const hasDevanagari =
    language === 'hi' || (typeof sampleText === 'string' && /[\u0900-\u097F]/.test(sampleText));

  if (hasBengali && hasDevanagari) {
    return `"${MUSIC_FONT_FAMILIES.bengali}", "${MUSIC_FONT_FAMILIES.devanagari}", "${MUSIC_FONT_FAMILIES.latin}", sans-serif`;
  }
  if (hasBengali) {
    return `"${MUSIC_FONT_FAMILIES.bengali}", "${MUSIC_FONT_FAMILIES.latin}", sans-serif`;
  }
  if (hasDevanagari) {
    return `"${MUSIC_FONT_FAMILIES.devanagari}", "${MUSIC_FONT_FAMILIES.latin}", sans-serif`;
  }
  return `"${MUSIC_FONT_FAMILIES.latin}", "${MUSIC_FONT_FAMILIES.bengali}", "${MUSIC_FONT_FAMILIES.devanagari}", sans-serif`;
}

export function buildMusicLyricFont(params: {
  weight: number;
  sizePx: number;
  style: MusicTypographyStyle;
  language: MusicLyricLanguage;
  text: string;
}): string {
  const stack = selectMusicFontStack(params.language, params.text);
  const italic = params.style === 'handwritten-reveal' ? 'italic ' : '';
  return `${italic}${params.weight} ${Math.max(12, Math.round(params.sizePx))}px ${stack}`;
}
