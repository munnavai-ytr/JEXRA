import {
  FONT_CATALOG,
  NOTO_FALLBACK_FONTS,
  getCatalogFontOrDefault,
  getDefaultScriptCatalogFont,
  getPreviewFamilyName,
  type CatalogFontEntry,
  type ScriptId,
} from './catalog';
import {
  collectUniqueCodePoints,
  detectScriptsInText,
  getFallbackScriptsForFont,
  matchesUnicodeRange,
  parseUnicodeRange,
} from './scripts';

export const FONT_CACHE_NAME = 'jexra-fonts-v1';
export const MAX_CONCURRENT_FONT_DOWNLOADS = 2;

const GOOGLE_FONTS_CSS_ORIGIN = 'https://fonts.googleapis.com';
const GOOGLE_FONTS_FILE_ORIGIN = 'https://fonts.gstatic.com';

export interface ParsedFontFaceRule {
  family: string;
  weight: number;
  style: string;
  srcUrl: string;
  unicodeRange?: string;
}

export interface FontLoadResult {
  ok: boolean;
  fontId: string;
  fallbackUsed: boolean;
  failedFont: boolean;
  failedFallbackScripts: ScriptId[];
  error?: string;
}

function isAllowedFontUrl(url: string, allowedOrigin: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === allowedOrigin && parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildGoogleFontsCssUrl(
  googleFamily: string,
  weight: number,
  previewText?: string
): string {
  const base = `${GOOGLE_FONTS_CSS_ORIGIN}/css2?family=${googleFamily}:wght@${weight}&display=swap`;
  if (previewText && previewText.trim().length > 0) {
    return `${base}&text=${encodeURIComponent(previewText.trim())}`;
  }
  return base;
}

/**
 * Parses Google Fonts `@font-face` blocks safely into structured rules.
 * Keeps only `https://fonts.gstatic.com` woff2/font URLs.
 */
export function parseCssFontFaces(cssText: string): ParsedFontFaceRule[] {
  if (!cssText) return [];
  const rules: ParsedFontFaceRule[] = [];
  const blockRe = /@font-face\s*\{([^}]*)\}/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRe.exec(cssText)) !== null) {
    const body = match[1];
    const familyMatch = /font-family:\s*['"]?([^'";}]+)['"]?/i.exec(body);
    const weightMatch = /font-weight:\s*(\d+)/i.exec(body);
    const styleMatch = /font-style:\s*([a-z-]+)/i.exec(body);
    const srcMatch = /src:\s*url\(\s*['"]?([^'")\s]+)['"]?\s*\)/i.exec(body);
    const rangeMatch = /unicode-range:\s*([^;]+)/i.exec(body);

    const family = familyMatch?.[1]?.trim() ?? '';
    const weight = weightMatch ? Number.parseInt(weightMatch[1], 10) : 400;
    const style = styleMatch?.[1]?.trim().toLowerCase() ?? 'normal';
    const srcUrl = srcMatch?.[1]?.trim() ?? '';
    const unicodeRange = rangeMatch?.[1]?.trim();

    if (!family || !srcUrl || !isAllowedFontUrl(srcUrl, GOOGLE_FONTS_FILE_ORIGIN)) {
      continue;
    }

    rules.push({
      family,
      weight: Number.isFinite(weight) ? weight : 400,
      style,
      srcUrl,
      ...(unicodeRange ? { unicodeRange } : {}),
    });
  }

  return rules;
}

// ---------------------------------------------------------------------------
// Concurrency limiter (strictly at most 2 active network downloads at once)
// ---------------------------------------------------------------------------
let activeDownloads = 0;
const downloadQueue: Array<() => void> = [];

function withDownloadSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      activeDownloads += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeDownloads = Math.max(0, activeDownloads - 1);
          const next = downloadQueue.shift();
          if (next) next();
        });
    };

    if (activeDownloads < MAX_CONCURRENT_FONT_DOWNLOADS) {
      run();
    } else {
      downloadQueue.push(run);
    }
  });
}

// ---------------------------------------------------------------------------
// In-memory runtime registries (hydrated lazily on first call, never at boot)
// ---------------------------------------------------------------------------
const registeredFaceKeys = new Set<string>();
const parsedCssMemory = new Map<string, ParsedFontFaceRule[]>();
const inFlightCss = new Map<string, Promise<ParsedFontFaceRule[]>>();
const inFlightBinary = new Map<string, Promise<ArrayBuffer>>();
const inFlightPreview = new Map<string, Promise<boolean>>();
const downloadedIdsMemory = new Set<string>();
let cacheIdsHydrated = false;

async function openFontCache(): Promise<Cache | null> {
  if (typeof window === 'undefined' || !('caches' in window)) return null;
  try {
    return await window.caches.open(FONT_CACHE_NAME);
  } catch {
    return null;
  }
}

async function fetchTextWithCache(url: string): Promise<string> {
  if (!isAllowedFontUrl(url, GOOGLE_FONTS_CSS_ORIGIN)) {
    throw new Error('Blocked font stylesheet URL');
  }
  const cache = await openFontCache();
  if (cache) {
    try {
      const cached = await cache.match(url);
      if (cached && cached.ok) {
        return await cached.text();
      }
    } catch {
      // fall through to network
    }
  }

  const text = await withDownloadSlot(async () => {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) {
      throw new Error(`Font stylesheet request failed (${res.status})`);
    }
    const clone = res.clone();
    if (cache) {
      try {
        await cache.put(url, clone);
      } catch {
        // ignore quota errors
      }
    }
    return await res.text();
  });

  return text;
}

async function fetchBinaryWithCache(url: string): Promise<ArrayBuffer> {
  if (!isAllowedFontUrl(url, GOOGLE_FONTS_FILE_ORIGIN)) {
    throw new Error('Blocked font file URL');
  }
  const existing = inFlightBinary.get(url);
  if (existing) return existing;

  const task = (async () => {
    const cache = await openFontCache();
    if (cache) {
      try {
        const cached = await cache.match(url);
        if (cached && cached.ok) {
          return await cached.arrayBuffer();
        }
      } catch {
        // fall through to network
      }
    }

    return await withDownloadSlot(async () => {
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) {
        throw new Error(`Font file request failed (${res.status})`);
      }
      const clone = res.clone();
      if (cache) {
        try {
          await cache.put(url, clone);
        } catch {
          // ignore quota errors
        }
      }
      return await res.arrayBuffer();
    });
  })();

  inFlightBinary.set(url, task);
  try {
    return await task;
  } finally {
    inFlightBinary.delete(url);
  }
}

async function getParsedRulesForCssUrl(cssUrl: string): Promise<ParsedFontFaceRule[]> {
  const mem = parsedCssMemory.get(cssUrl);
  if (mem) return mem;

  const pending = inFlightCss.get(cssUrl);
  if (pending) return pending;

  const task = (async () => {
    const cssText = await fetchTextWithCache(cssUrl);
    const rules = parseCssFontFaces(cssText);
    if (rules.length === 0) {
      throw new Error('No font files found in stylesheet');
    }
    parsedCssMemory.set(cssUrl, rules);
    return rules;
  })();

  inFlightCss.set(cssUrl, task);
  try {
    return await task;
  } finally {
    inFlightCss.delete(cssUrl);
  }
}

function selectRulesForText(
  rules: readonly ParsedFontFaceRule[],
  weight: number,
  text: string
): ParsedFontFaceRule[] {
  const matchingWeight = rules.filter((r) => r.style === 'normal' && r.weight === weight);
  const candidates = matchingWeight.length > 0 ? matchingWeight : rules.filter((r) => r.style === 'normal');
  const pool = candidates.length > 0 ? candidates : [...rules];

  const codePoints = collectUniqueCodePoints(text);
  if (codePoints.length === 0) {
    // When there are no caption characters yet, prefer Latin/basic subsets or first rule
    const sampleCps = collectUniqueCodePoints('Aa0');
    const matched = pool.filter((r) => matchesUnicodeRange(parseUnicodeRange(r.unicodeRange), sampleCps));
    return matched.length > 0 ? matched : pool.slice(0, 1);
  }

  const matched = pool.filter((r) => matchesUnicodeRange(parseUnicodeRange(r.unicodeRange), codePoints));
  return matched;
}

async function registerRule(
  registeredFamily: string,
  rule: ParsedFontFaceRule
): Promise<void> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;

  const faceKey = `${registeredFamily}::${rule.weight}::${rule.srcUrl}`;
  if (registeredFaceKeys.has(faceKey)) return;

  const buffer = await fetchBinaryWithCache(rule.srcUrl);
  const face = new FontFace(registeredFamily, buffer, {
    weight: String(rule.weight),
    style: rule.style || 'normal',
    ...(rule.unicodeRange ? { unicodeRange: rule.unicodeRange } : {}),
  });
  const loaded = await face.load();
  document.fonts.add(loaded);
  registeredFaceKeys.add(faceKey);
}

async function loadGoogleFontForText(
  googleFamily: string,
  registeredFamily: string,
  weight: number,
  text: string
): Promise<void> {
  const cssUrl = buildGoogleFontsCssUrl(googleFamily, weight);
  const rules = await getParsedRulesForCssUrl(cssUrl);
  const needed = selectRulesForText(rules, weight, text);
  if (needed.length === 0) {
    // Nothing matches these code points (e.g. font lacks that script); fallbacks handle it.
    return;
  }
  await Promise.all(needed.map((rule) => registerRule(registeredFamily, rule)));
}

/**
 * Checks which catalog fonts already have their stylesheet saved in Cache Storage.
 * Safe in SSR (returns empty set). Does NOT trigger any network fetches.
 */
export async function getDownloadedFontIds(): Promise<Set<string>> {
  if (cacheIdsHydrated) {
    return new Set(downloadedIdsMemory);
  }
  const cache = await openFontCache();
  if (!cache) {
    return new Set(downloadedIdsMemory);
  }
  try {
    const keys = await cache.keys();
    const keyUrls = new Set(keys.map((req) => req.url));
    for (const entry of FONT_CATALOG) {
      if (entry.builtIn || !entry.googleFamily) continue;
      const cssUrl = buildGoogleFontsCssUrl(entry.googleFamily, entry.weight);
      if (keyUrls.has(cssUrl)) {
        downloadedIdsMemory.add(entry.id);
      }
    }
    cacheIdsHydrated = true;
  } catch {
    // ignore cache read failures
  }
  return new Set(downloadedIdsMemory);
}

export function markFontDownloadedInMemory(fontId: string): void {
  downloadedIdsMemory.add(fontId);
}

export function isFontDownloadedSync(fontId: string): boolean {
  return downloadedIdsMemory.has(fontId);
}

/**
 * Downloads (if needed) and registers the selected caption font plus any Noto
 * fallback fonts needed for scripts present in `text` that the font lacks.
 * Only woff2 subsets matching characters actually used in `text` are fetched.
 */
export async function ensureFontLoaded(
  fontId: string | undefined,
  text: string,
  opts?: { projectLanguage?: string }
): Promise<FontLoadResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof FontFace === 'undefined') {
    return {
      ok: true,
      fontId: fontId ?? 'standard',
      fallbackUsed: false,
      failedFont: false,
      failedFallbackScripts: [],
    };
  }

  const entry: CatalogFontEntry = getCatalogFontOrDefault(fontId);
  let failedFont = false;
  let firstError: string | undefined;

  if (!entry.builtIn && entry.googleFamily) {
    try {
      await loadGoogleFontForText(entry.googleFamily, entry.registeredFamily, entry.weight, text);
      downloadedIdsMemory.add(entry.id);
    } catch (err) {
      failedFont = true;
      firstError = err instanceof Error ? err.message : 'Font download failed';
    }
  }

  const usedScripts = detectScriptsInText(text, opts?.projectLanguage);
  const missingScripts = getFallbackScriptsForFont(entry, usedScripts);
  const seenFallbackFamilies = new Set<string>();
  const failedFallbackScripts: ScriptId[] = [];

  for (const script of missingScripts) {
    const scriptDefault = entry.id === 'standard' ? getDefaultScriptCatalogFont(script) : undefined;
    const fallback = NOTO_FALLBACK_FONTS[script];
    const targetFamily =
      scriptDefault && !scriptDefault.builtIn && scriptDefault.googleFamily
        ? scriptDefault.registeredFamily
        : fallback?.registeredFamily;
    const targetGoogle =
      scriptDefault && !scriptDefault.builtIn && scriptDefault.googleFamily
        ? scriptDefault.googleFamily
        : fallback?.googleFamily;
    const targetWeight =
      scriptDefault && !scriptDefault.builtIn && scriptDefault.googleFamily
        ? scriptDefault.weight
        : fallback?.weight ?? 700;

    if (!targetFamily || !targetGoogle) continue;
    // Note: latin, cyrillic, greek share Noto Sans; call once per script with full text
    // so unicode-range picks all needed subsets cleanly.
    const familyKey = `${targetFamily}::${script}`;
    if (seenFallbackFamilies.has(familyKey)) continue;
    seenFallbackFamilies.add(familyKey);

    try {
      await loadGoogleFontForText(targetGoogle, targetFamily, targetWeight, text);
    } catch (err) {
      failedFallbackScripts.push(script);
      if (!firstError) {
        firstError = err instanceof Error ? err.message : 'Language font download failed';
      }
    }
  }

  const ok = !failedFont && failedFallbackScripts.length === 0;
  return {
    ok,
    fontId: entry.id,
    fallbackUsed: failedFont || failedFallbackScripts.length > 0,
    failedFont,
    failedFallbackScripts,
    ...(firstError ? { error: firstError } : {}),
  };
}

/**
 * Lazily downloads a tiny subsetted preview font for a visible tile in FontPanel
 * using Google Fonts css2 `text=` parameter. Registered under `"JX Preview <name>"`
 * so it never collides with full fonts or app fonts in layout.tsx.
 */
export async function ensurePreviewFontLoaded(
  entry: CatalogFontEntry,
  previewText?: string
): Promise<boolean> {
  if (entry.builtIn || !entry.googleFamily) return true;
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof FontFace === 'undefined') {
    return false;
  }

  const text = (previewText ?? entry.name).trim();
  const previewFamily = getPreviewFamilyName(entry);
  const cssUrl = buildGoogleFontsCssUrl(entry.googleFamily, entry.weight, text);
  const memKey = `${previewFamily}::${cssUrl}`;

  if (registeredFaceKeys.has(memKey)) return true;
  const existing = inFlightPreview.get(memKey);
  if (existing) return existing;

  const task = (async () => {
    try {
      const rules = await getParsedRulesForCssUrl(cssUrl);
      const matching = rules.filter((r) => r.style === 'normal' && r.weight === entry.weight);
      const target = matching.length > 0 ? matching : rules;
      await Promise.all(target.map((rule) => registerRule(previewFamily, rule)));
      registeredFaceKeys.add(memKey);
      return true;
    } catch {
      return false;
    } finally {
      inFlightPreview.delete(memKey);
    }
  })();

  inFlightPreview.set(memKey, task);
  return task;
}

/**
 * Helper to fetch the exact FontFace descriptors needed for a caption draw
 * after `ensureFontLoaded` has registered them.
 */
export function isAnyFontDownloadPending(): boolean {
  return activeDownloads > 0 || downloadQueue.length > 0;
}
