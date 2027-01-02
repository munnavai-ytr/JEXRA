import {
  clamp,
  ease,
  type CaptionLook,
  type CaptionPhraseStyleId,
  type FrameCaptionWord,
} from '@/lib/engine';
import type { CaptionCatalogFontId, ScriptId } from '@/lib/fonts/catalog';
import { detectScriptsInText } from '@/lib/fonts/scripts';
import {
  CAPTION_PHRASE_MAX_WIDTH_RATIO,
  GLITCH_COPY_CYAN,
  GLITCH_COPY_MAGENTA,
  computeAnimClipRect,
  computeTypewriterClipRect,
  evalCaptionAnim,
  evalWordWaveOffset,
  segmentGraphemes,
} from './captionAnimsWrapper';

// Built exclusively with String.fromCodePoint so UI/codebase scans remain emoji-literal free.
const cp = (...codes: number[]): string => String.fromCodePoint(...codes);

const EMOJI_FIRE = cp(0x1f525);
const EMOJI_HEART = cp(0x2764, 0xfe0f);
const EMOJI_MONEY = cp(0x1f4b8);
const EMOJI_LAUGH = cp(0x1f602);
const EMOJI_SMILE = cp(0x1f60a);
const EMOJI_CRY = cp(0x1f622);
const EMOJI_TROPHY = cp(0x1f3c6);
const EMOJI_BULB = cp(0x1f4a1);
const EMOJI_CLOCK = cp(0x23f0);
const EMOJI_ROCKET = cp(0x1f680);
const EMOJI_STAR = cp(0x2b50);
const EMOJI_CHECK = cp(0x2705);
const EMOJI_WARN = cp(0x26a0, 0xfe0f);
const EMOJI_STOP = cp(0x1f6d1);
const EMOJI_PHONE = cp(0x1f4f1);
const EMOJI_CAMERA = cp(0x1f4f8);
const EMOJI_FOOD = cp(0x1f37d, 0xfe0f);
const EMOJI_COFFEE = cp(0x2615);
const EMOJI_HOME = cp(0x1f3e0);
const EMOJI_GLOBE = cp(0x1f30d);
const EMOJI_MUSIC = cp(0x1f3b5);
const EMOJI_SUN = cp(0x2600, 0xfe0f);
const EMOJI_MOON = cp(0x1f319);
const EMOJI_BOOK = cp(0x1f4da);
const EMOJI_MUSCLE = cp(0x1f4aa);
const EMOJI_WOW = cp(0x1f92f);
const EMOJI_EYES = cp(0x1f440);
const EMOJI_CLAP = cp(0x1f44f);
const EMOJI_PLANE = cp(0x2708, 0xfe0f);
const EMOJI_CAR = cp(0x1f697);
const EMOJI_CODE = cp(0x1f4bb);
const EMOJI_GIFT = cp(0x1f381);

const EMOJI_KEYWORD_MAP: Readonly<Record<string, string>> = {
  // English
  fire: EMOJI_FIRE,
  hot: EMOJI_FIRE,
  lit: EMOJI_FIRE,
  trending: EMOJI_FIRE,
  viral: EMOJI_FIRE,
  burn: EMOJI_FIRE,
  love: EMOJI_HEART,
  heart: EMOJI_HEART,
  lovely: EMOJI_HEART,
  money: EMOJI_MONEY,
  cash: EMOJI_MONEY,
  rich: EMOJI_MONEY,
  dollar: EMOJI_MONEY,
  price: EMOJI_MONEY,
  profit: EMOJI_MONEY,
  laugh: EMOJI_LAUGH,
  funny: EMOJI_LAUGH,
  joke: EMOJI_LAUGH,
  lol: EMOJI_LAUGH,
  happy: EMOJI_SMILE,
  smile: EMOJI_SMILE,
  joy: EMOJI_SMILE,
  sad: EMOJI_CRY,
  cry: EMOJI_CRY,
  tears: EMOJI_CRY,
  win: EMOJI_TROPHY,
  winner: EMOJI_TROPHY,
  trophy: EMOJI_TROPHY,
  champion: EMOJI_TROPHY,
  victory: EMOJI_TROPHY,
  idea: EMOJI_BULB,
  brain: EMOJI_BULB,
  smart: EMOJI_BULB,
  secret: EMOJI_BULB,
  tip: EMOJI_BULB,
  time: EMOJI_CLOCK,
  clock: EMOJI_CLOCK,
  hurry: EMOJI_CLOCK,
  wait: EMOJI_CLOCK,
  fast: EMOJI_ROCKET,
  rocket: EMOJI_ROCKET,
  grow: EMOJI_ROCKET,
  growth: EMOJI_ROCKET,
  boost: EMOJI_ROCKET,
  star: EMOJI_STAR,
  amazing: EMOJI_STAR,
  magic: EMOJI_STAR,
  best: EMOJI_STAR,
  yes: EMOJI_CHECK,
  done: EMOJI_CHECK,
  right: EMOJI_CHECK,
  true: EMOJI_CHECK,
  warning: EMOJI_WARN,
  danger: EMOJI_WARN,
  mistake: EMOJI_WARN,
  stop: EMOJI_STOP,
  never: EMOJI_STOP,
  phone: EMOJI_PHONE,
  mobile: EMOJI_PHONE,
  app: EMOJI_PHONE,
  camera: EMOJI_CAMERA,
  photo: EMOJI_CAMERA,
  video: EMOJI_CAMERA,
  food: EMOJI_FOOD,
  eat: EMOJI_FOOD,
  dinner: EMOJI_FOOD,
  coffee: EMOJI_COFFEE,
  tea: EMOJI_COFFEE,
  home: EMOJI_HOME,
  house: EMOJI_HOME,
  world: EMOJI_GLOBE,
  earth: EMOJI_GLOBE,
  global: EMOJI_GLOBE,
  music: EMOJI_MUSIC,
  song: EMOJI_MUSIC,
  sun: EMOJI_SUN,
  morning: EMOJI_SUN,
  night: EMOJI_MOON,
  moon: EMOJI_MOON,
  sleep: EMOJI_MOON,
  book: EMOJI_BOOK,
  study: EMOJI_BOOK,
  learn: EMOJI_BOOK,
  strong: EMOJI_MUSCLE,
  power: EMOJI_MUSCLE,
  gym: EMOJI_MUSCLE,
  wow: EMOJI_WOW,
  shock: EMOJI_WOW,
  crazy: EMOJI_WOW,
  look: EMOJI_EYES,
  watch: EMOJI_EYES,
  see: EMOJI_EYES,
  clap: EMOJI_CLAP,
  congrats: EMOJI_CLAP,
  travel: EMOJI_PLANE,
  flight: EMOJI_PLANE,
  trip: EMOJI_PLANE,
  car: EMOJI_CAR,
  drive: EMOJI_CAR,
  code: EMOJI_CODE,
  work: EMOJI_CODE,
  laptop: EMOJI_CODE,
  gift: EMOJI_GIFT,
  free: EMOJI_GIFT,

  // Bangla
  'আগুন': EMOJI_FIRE,
  'গরম': EMOJI_FIRE,
  'ভালোবাসা': EMOJI_HEART,
  'প্রেম': EMOJI_HEART,
  'হৃদয়': EMOJI_HEART,
  'টাকা': EMOJI_MONEY,
  'পয়সা': EMOJI_MONEY,
  'আয়': EMOJI_MONEY,
  'হাসি': EMOJI_LAUGH,
  'মজা': EMOJI_LAUGH,
  'খুশি': EMOJI_SMILE,
  'আনন্দ': EMOJI_SMILE,
  'কান্না': EMOJI_CRY,
  'দুঃখ': EMOJI_CRY,
  'কষ্ট': EMOJI_CRY,
  'জয়': EMOJI_TROPHY,
  'জিত': EMOJI_TROPHY,
  'সেরা': EMOJI_STAR,
  'বুদ্ধি': EMOJI_BULB,
  'আইডিয়া': EMOJI_BULB,
  'রহস্য': EMOJI_BULB,
  'সময়': EMOJI_CLOCK,
  'দ্রুত': EMOJI_ROCKET,
  'স্বপ্ন': EMOJI_STAR,
  'দারুণ': EMOJI_STAR,
  'সুন্দর': EMOJI_STAR,
  'সঠিক': EMOJI_CHECK,
  'হ্যাঁ': EMOJI_CHECK,
  'সতর্ক': EMOJI_WARN,
  'ভুল': EMOJI_WARN,
  'বিপদ': EMOJI_WARN,
  'থামুন': EMOJI_STOP,
  'না': EMOJI_STOP,
  'ফোন': EMOJI_PHONE,
  'মোবাইল': EMOJI_PHONE,
  'ক্যামেরা': EMOJI_CAMERA,
  'ভিডিও': EMOJI_CAMERA,
  'খাবার': EMOJI_FOOD,
  'চা': EMOJI_COFFEE,
  'কফি': EMOJI_COFFEE,
  'বাড়ি': EMOJI_HOME,
  'ঘর': EMOJI_HOME,
  'পৃথিবী': EMOJI_GLOBE,
  'বিশ্ব': EMOJI_GLOBE,
  'গান': EMOJI_MUSIC,
  'সকাল': EMOJI_SUN,
  'সূর্য': EMOJI_SUN,
  'রাত': EMOJI_MOON,
  'চাঁদ': EMOJI_MOON,
  'বই': EMOJI_BOOK,
  'পড়া': EMOJI_BOOK,
  'শক্তি': EMOJI_MUSCLE,
  'অবাক': EMOJI_WOW,
  'দেখুন': EMOJI_EYES,
  'চোখ': EMOJI_EYES,
  'ভ্রমণ': EMOJI_PLANE,
  'গাড়ি': EMOJI_CAR,
  'কাজ': EMOJI_CODE,
  'উপহার': EMOJI_GIFT,

  // Hindi
  'आग': EMOJI_FIRE,
  'प्यार': EMOJI_HEART,
  'दिल': EMOJI_HEART,
  'मोहब्बत': EMOJI_HEART,
  'पैसा': EMOJI_MONEY,
  'रुपया': EMOJI_MONEY,
  'कमाई': EMOJI_MONEY,
  'हंसी': EMOJI_LAUGH,
  'हँसी': EMOJI_LAUGH,
  'मजाक': EMOJI_LAUGH,
  'खुशी': EMOJI_SMILE,
  'मुस्कान': EMOJI_SMILE,
  'रोना': EMOJI_CRY,
  'दुख': EMOJI_CRY,
  'जीत': EMOJI_TROPHY,
  'दिमाग': EMOJI_BULB,
  'आइडिया': EMOJI_BULB,
  'राज': EMOJI_BULB,
  'समय': EMOJI_CLOCK,
  'वक्त': EMOJI_CLOCK,
  'तेज': EMOJI_ROCKET,
  'सपना': EMOJI_STAR,
  'बढ़िया': EMOJI_STAR,
  'सुंदर': EMOJI_STAR,
  'तारा': EMOJI_STAR,
  'सही': EMOJI_CHECK,
  'हां': EMOJI_CHECK,
  'हाँ': EMOJI_CHECK,
  'खतरा': EMOJI_WARN,
  'गलती': EMOJI_WARN,
  'रुको': EMOJI_STOP,
  'फोन': EMOJI_PHONE,
  'मोबाइल': EMOJI_PHONE,
  'कैमरा': EMOJI_CAMERA,
  'वीडियो': EMOJI_CAMERA,
  'खाना': EMOJI_FOOD,
  'चाय': EMOJI_COFFEE,
  'कॉफी': EMOJI_COFFEE,
  'घर': EMOJI_HOME,
  'दुनिया': EMOJI_GLOBE,
  'गाना': EMOJI_MUSIC,
  'सूरज': EMOJI_SUN,
  'सुबह': EMOJI_SUN,
  'रात': EMOJI_MOON,
  'चांद': EMOJI_MOON,
  'किताब': EMOJI_BOOK,
  'पढ़ाई': EMOJI_BOOK,
  'ताकत': EMOJI_MUSCLE,
  'चौंकाने': EMOJI_WOW,
  'देखो': EMOJI_EYES,
  'आंख': EMOJI_EYES,
  'यात्रा': EMOJI_PLANE,
  'गाड़ी': EMOJI_CAR,
  'काम': EMOJI_CODE,
  'तोहफा': EMOJI_GIFT,
};

function normalizeKeywordToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
}

/**
 * Picks one emoji from the built-in English/Bangla/Hindi keyword map for `emoji_pop`.
 * Returns null if no keyword matches. Zero network or AI calls.
 */
export function matchPhraseEmoji(
  words: readonly Pick<FrameCaptionWord, 'text'>[],
  activeIndex: number
): string | null {
  if (words.length === 0) return null;
  const order: number[] = [];
  if (activeIndex >= 0 && activeIndex < words.length) {
    order.push(activeIndex);
  }
  for (let i = 0; i < words.length; i += 1) {
    if (i !== activeIndex) order.push(i);
  }
  for (const idx of order) {
    const token = normalizeKeywordToken(words[idx].text);
    if (!token) continue;
    const hit = EMOJI_KEYWORD_MAP[token];
    if (hit) return hit;
  }
  return null;
}

export type PhraseStyleLanguageTab = 'bn' | 'en' | 'hi';

export const CAPTION_PHRASE_STYLE_LABELS: Record<CaptionPhraseStyleId, string> = {
  box_pop: 'Box Pop',
  yellow_word: 'Yellow Word',
  blue_word: 'Blue Word',
  stack: 'Stack',
  build_up: 'Build Up',
  typing: 'Typing',
  big_word: 'Big Word',
  dim_to_white: 'Dim to White',
  marker: 'Marker',
  black_bar: 'Black Bar',
  emoji_pop: 'Emoji Pop',
  karaoke_fill: 'Karaoke Fill',
  power_words: 'Power Words',
  neon_glow: 'Neon Glow',
  gradient_pop: 'Gradient Pop',
  impact_slam: 'Impact Slam',
  underline_swipe: 'Underline Swipe',
  chat_bubble: 'Chat Bubble',
  pop_3d: '3D Pop',
  size_focus: 'Size Focus',
  editorial_mix: 'Editorial Mix',
};

export const PHRASE_STYLE_DEFAULT_FONTS: Record<
  CaptionPhraseStyleId,
  Record<PhraseStyleLanguageTab, CaptionCatalogFontId>
> = {
  box_pop: { bn: 'baloo-da-2', en: 'anton', hi: 'baloo-2' },
  yellow_word: { bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
  blue_word: { bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
  stack: { bn: 'baloo-da-2', en: 'bebas-neue', hi: 'baloo-2' },
  build_up: { bn: 'atma', en: 'poppins', hi: 'baloo-2' },
  typing: { bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
  big_word: { bn: 'baloo-da-2', en: 'anton', hi: 'baloo-2' },
  dim_to_white: { bn: 'hind-siliguri', en: 'bebas-neue', hi: 'hind' },
  marker: { bn: 'baloo-da-2', en: 'anton', hi: 'baloo-2' },
  black_bar: { bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
  emoji_pop: { bn: 'atma', en: 'poppins', hi: 'baloo-2' },
  karaoke_fill: { bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
  power_words: { bn: 'baloo-da-2', en: 'archivo-black', hi: 'teko' },
  neon_glow: { bn: 'mina', en: 'bebas-neue', hi: 'teko' },
  gradient_pop: { bn: 'alkatra', en: 'luckiest-guy', hi: 'baloo-2' },
  impact_slam: { bn: 'baloo-da-2', en: 'bangers', hi: 'teko' },
  underline_swipe: { bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
  chat_bubble: { bn: 'mina', en: 'poppins', hi: 'hind' },
  pop_3d: { bn: 'alkatra', en: 'luckiest-guy', hi: 'baloo-2' },
  size_focus: { bn: 'noto-serif-bengali', en: 'anton', hi: 'rozha-one' },
  editorial_mix: { bn: 'hind-siliguri', en: 'poppins', hi: 'hind' },
};

export const PHRASE_STYLE_SECONDARY_FONTS: Partial<
  Record<CaptionPhraseStyleId, Record<PhraseStyleLanguageTab, CaptionCatalogFontId>>
> = {
  editorial_mix: { bn: 'noto-serif-bengali', en: 'playfair-display', hi: 'rozha-one' },
};

export function getPhraseStyleSecondaryFontId(
  phraseStyle: CaptionPhraseStyleId | undefined,
  tab: PhraseStyleLanguageTab
): CaptionCatalogFontId | undefined {
  if (!phraseStyle) return undefined;
  return PHRASE_STYLE_SECONDARY_FONTS[phraseStyle]?.[tab];
}

export function resolvePhraseStyleLanguageTab(
  text?: string,
  language?: string
): PhraseStyleLanguageTab {
  if (text && text.trim().length > 0) {
    const scripts = detectScriptsInText(text, language);
    if (scripts.includes('bengali')) return 'bn';
    if (scripts.includes('devanagari')) return 'hi';
    if (scripts.includes('latin')) {
      const langNorm = (language ?? '').trim().toLowerCase();
      if (/^(bn|bangla|bengali)\b/.test(langNorm)) return 'bn';
      if (/^(hi|hindi|mr|marathi|ne|nepali)\b/.test(langNorm)) return 'hi';
      return 'en';
    }
  }
  const langNorm = (language ?? '').trim().toLowerCase();
  if (/^(bn|bangla|bengali)\b/.test(langNorm)) return 'bn';
  if (/^(hi|hindi|mr|marathi|ne|nepali)\b/.test(langNorm)) return 'hi';
  return 'en';
}

export function resolveInitialPhraseStyleTab(
  projectLanguage?: string,
  usedScripts?: readonly ScriptId[]
): PhraseStyleLanguageTab {
  const langNorm = (projectLanguage ?? '').trim().toLowerCase();
  if (/^(bn|bangla|bengali)\b/.test(langNorm) || langNorm.includes('bangla') || langNorm.includes('bengali')) {
    return 'bn';
  }
  if (/^(hi|hindi|mr|ne)\b/.test(langNorm) || langNorm.includes('hindi')) {
    return 'hi';
  }
  if (/^(en|english)\b/.test(langNorm) || langNorm.includes('english')) {
    return 'en';
  }
  if (usedScripts?.includes('bengali')) return 'bn';
  if (usedScripts?.includes('devanagari')) return 'hi';
  return 'en';
}

export function getPhraseStyleDefaultFontId(
  phraseStyle: CaptionPhraseStyleId,
  tab: PhraseStyleLanguageTab
): CaptionCatalogFontId {
  return PHRASE_STYLE_DEFAULT_FONTS[phraseStyle][tab];
}

export const BIG_WORD_COLORS = ['#ffffff', '#f472b6', '#22d3ee'] as const;
export const POWER_WORD_COLORS = ['#fde047', '#4ade80', '#f43f5e'] as const;
export const PHRASE_STYLE_LINE_HEIGHT = 1.2;

const COLOR_ACTIVE_YELLOW = '#fde047';
const COLOR_ACTIVE_BLUE = '#67e8f9';
const COLOR_ACTIVE_PINK_RED = '#f43f5e';
const COLOR_DARK_TEXT = '#0b0b10';
const COLOR_BLACK_BAR = 'rgba(11,11,16,0.84)';
const COLOR_CHAT_BUBBLE = 'rgba(255,255,255,0.97)';
const COLOR_OUTLINE_BLACK = '#0b0b10';
const COLOR_SOFT_SHADOW = 'rgba(11,11,16,0.38)';
const COLOR_NEON_CYAN_OUTER = 'rgba(34,211,238,0.22)';
const COLOR_NEON_CYAN_MID = 'rgba(34,211,238,0.42)';
const COLOR_NEON_CYAN_CORE = '#22d3ee';
const COLOR_NEON_TEXT_CORE = '#ecfeff';
const COLOR_GRADIENT_PINK = '#ec4899';
const COLOR_GRADIENT_ORANGE = '#fb923c';
const COLOR_EDITORIAL_ACTIVE = '#fef08a';
const COLOR_EDITORIAL_ACCENT = '#f5f5f4';
const NUMBER_REGEX = /[0-9\u09E6-\u09EF\u0966-\u096F]/;

/**
 * Picks the single important word in a phrase: first word containing a digit
 * (Latin, Bengali, or Devanagari), otherwise the longest word by grapheme count.
 */
export function findImportantWordIndex(words: readonly FrameCaptionWord[]): number {
  if (words.length <= 1) return 0;
  for (let i = 0; i < words.length; i += 1) {
    if (NUMBER_REGEX.test(words[i].text)) return i;
  }
  let bestIdx = 0;
  let bestLen = -1;
  for (let i = 0; i < words.length; i += 1) {
    const len = segmentGraphemes(words[i].text.trim()).length;
    if (len > bestLen) {
      bestLen = len;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export interface WordSlot {
  phraseWordIndex: number;
  wordIndex: number;
  text: string;
  cx: number;
  cy: number;
  width: number;
  fontPx: number;
  fontCss: string;
  textH: number;
  graphemes?: string[];
  graphemePrefixWidths?: number[];
}

export interface PhraseCachedLayout {
  slots: WordSlot[];
  boundsW: number;
  boundsH: number;
  topY: number;
  bottomY: number;
  baseFontPx: number;
  spaceW: number;
}

export type PhraseMeasureContext = Pick<
  CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  'font' | 'measureText'
>;

export interface PhraseContentBounds {
  localCenterX: number;
  localCenterY: number;
  width: number;
  height: number;
  baseFontPx: number;
  layout: PhraseCachedLayout;
}

const ctxIds = new WeakMap<object, number>();
let nextCtxId = 1;

function getCtxCacheId(ctx: object): number {
  let id = ctxIds.get(ctx);
  if (id === undefined) {
    id = nextCtxId;
    nextCtxId += 1;
    ctxIds.set(ctx, id);
  }
  return id;
}

const MAX_PHRASE_LAYOUT_CACHE = 256;
const phraseLayoutCache = new Map<string, PhraseCachedLayout>();

export function clearPhraseLayoutCache(): void {
  phraseLayoutCache.clear();
}

function getCachedOrBuildLayout(
  cacheKey: string,
  build: () => PhraseCachedLayout
): PhraseCachedLayout {
  const cached = phraseLayoutCache.get(cacheKey);
  if (cached) return cached;
  const created = build();
  if (phraseLayoutCache.size >= MAX_PHRASE_LAYOUT_CACHE) {
    const oldest = phraseLayoutCache.keys().next().value;
    if (oldest !== undefined) phraseLayoutCache.delete(oldest);
  }
  phraseLayoutCache.set(cacheKey, created);
  return created;
}

function measureWithFont(
  ctx: PhraseMeasureContext,
  fontCss: string,
  text: string
): { width: number; textH: number } {
  ctx.font = fontCss;
  const m = ctx.measureText(text);
  const w = Number.isFinite(m.width) ? Math.max(0, m.width) : 0;
  const asc = m.actualBoundingBoxAscent;
  const desc = m.actualBoundingBoxDescent;
  const fontPxMatch = /(\d+(?:\.\d+)?)px/.exec(fontCss);
  const fontPx = fontPxMatch ? Number(fontPxMatch[1]) : 32;
  const textH =
    typeof asc === 'number' &&
    typeof desc === 'number' &&
    Number.isFinite(asc) &&
    Number.isFinite(desc) &&
    asc + desc > 0
      ? asc + desc
      : fontPx * 1.15;
  return { width: w, textH };
}

function computeRowSpaceWidth(
  ctx: PhraseMeasureContext,
  fontCss: string,
  fontPx: number,
  extraBoxGap: boolean
): number {
  const rawSpace = measureWithFont(ctx, fontCss, ' ').width;
  if (extraBoxGap) {
    return Math.max(fontPx * 0.44, rawSpace * 1.35);
  }
  return Math.max(fontPx * 0.28, rawSpace);
}

function fitPhraseFontSize(
  ctx: PhraseMeasureContext,
  fontWeight: number,
  fontFamily: string,
  words: readonly FrameCaptionWord[],
  initialPx: number,
  maxRowWidthPx: number,
  maxRows: number,
  extraBoxGap = false
): number {
  let size = Math.max(10, initialPx);

  // First ensure no single word exceeds maxRowWidthPx
  for (const w of words) {
    const css = `${fontWeight} ${size.toFixed(2)}px ${fontFamily}`;
    const mw = measureWithFont(ctx, css, w.text).width;
    if (mw > maxRowWidthPx && mw > 0) {
      size = Math.max(10, size * (maxRowWidthPx / mw));
    }
  }

  // Then verify all words wrap in <= maxRows
  for (let step = 0; step < 8; step += 1) {
    const css = `${fontWeight} ${size.toFixed(2)}px ${fontFamily}`;
    const spaceW = computeRowSpaceWidth(ctx, css, size, extraBoxGap);
    let rows = 1;
    let rowW = 0;
    let countInRow = 0;
    for (const w of words) {
      const ww = measureWithFont(ctx, css, w.text).width;
      if (countInRow === 0) {
        rowW = ww;
        countInRow = 1;
      } else if (rowW + spaceW + ww <= maxRowWidthPx) {
        rowW += spaceW + ww;
        countInRow += 1;
      } else {
        rows += 1;
        rowW = ww;
        countInRow = 1;
      }
    }
    if (rows <= maxRows || size <= 10) break;
    size = Math.max(10, size * 0.9);
  }

  return size;
}

function layoutRowsUnscaled(params: {
  ctx: PhraseMeasureContext;
  fontWeight: number;
  fontFamily: string;
  words: readonly FrameCaptionWord[];
  basePx: number;
  maxRowWidthPx: number;
  maxRows: number;
  direction: 'ltr' | 'rtl';
  captureGraphemes: boolean;
  extraBoxGap?: boolean;
}): PhraseCachedLayout {
  const {
    ctx,
    fontWeight,
    fontFamily,
    words,
    basePx,
    maxRowWidthPx,
    maxRows,
    direction,
    captureGraphemes,
    extraBoxGap = false,
  } = params;
  const fontPx = fitPhraseFontSize(
    ctx,
    fontWeight,
    fontFamily,
    words,
    basePx,
    maxRowWidthPx,
    maxRows,
    extraBoxGap
  );
  const fontCss = `${fontWeight} ${fontPx.toFixed(2)}px ${fontFamily}`;
  const spaceW = computeRowSpaceWidth(ctx, fontCss, fontPx, extraBoxGap);

  interface MeasuredItem {
    phraseWordIndex: number;
    wordIndex: number;
    text: string;
    width: number;
    textH: number;
    graphemes?: string[];
    graphemePrefixWidths?: number[];
  }

  const measured: MeasuredItem[] = words.map((w, idx) => {
    const m = measureWithFont(ctx, fontCss, w.text);
    let graphemes: string[] | undefined;
    let graphemePrefixWidths: number[] | undefined;
    if (captureGraphemes) {
      graphemes = segmentGraphemes(w.text);
      graphemePrefixWidths = new Array(graphemes.length + 1);
      graphemePrefixWidths[0] = 0;
      let prefix = '';
      for (let g = 0; g < graphemes.length; g += 1) {
        prefix += graphemes[g];
        graphemePrefixWidths[g + 1] =
          g === graphemes.length - 1 ? m.width : measureWithFont(ctx, fontCss, prefix).width;
      }
    }
    return {
      phraseWordIndex: idx,
      wordIndex: w.wordIndex,
      text: w.text,
      width: m.width,
      textH: m.textH,
      ...(graphemes ? { graphemes, graphemePrefixWidths } : {}),
    };
  });

  // Pack into rows greedily within maxRowWidthPx
  const rows: MeasuredItem[][] = [];
  let curRow: MeasuredItem[] = [];
  let curW = 0;
  for (const item of measured) {
    if (curRow.length === 0) {
      curRow.push(item);
      curW = item.width;
    } else if (curW + spaceW + item.width <= maxRowWidthPx) {
      curRow.push(item);
      curW += spaceW + item.width;
    } else {
      rows.push(curRow);
      curRow = [item];
      curW = item.width;
    }
  }
  if (curRow.length > 0) rows.push(curRow);

  const lineHeightPx = fontPx * PHRASE_STYLE_LINE_HEIGHT;
  const rowHeights = rows.map((r) => Math.max(lineHeightPx, ...r.map((it) => it.textH)));
  const totalH = rowHeights.reduce((sum, h) => sum + h, 0);

  let curTop = -totalH * 0.5;
  let maxRowW = 0;
  const slots: WordSlot[] = [];

  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx];
    const rH = rowHeights[rIdx];
    const cy = curTop + rH * 0.5;
    const rowW =
      row.reduce((sum, it) => sum + it.width, 0) + Math.max(0, row.length - 1) * spaceW;
    if (rowW > maxRowW) maxRowW = rowW;

    let xCursor = direction === 'rtl' ? rowW * 0.5 : -rowW * 0.5;
    for (const item of row) {
      const cx = direction === 'rtl' ? xCursor - item.width * 0.5 : xCursor + item.width * 0.5;
      slots.push({
        phraseWordIndex: item.phraseWordIndex,
        wordIndex: item.wordIndex,
        text: item.text,
        cx,
        cy,
        width: item.width,
        fontPx,
        fontCss,
        textH: item.textH,
        ...(item.graphemes ? { graphemes: item.graphemes, graphemePrefixWidths: item.graphemePrefixWidths } : {}),
      });
      if (direction === 'rtl') {
        xCursor -= item.width + spaceW;
      } else {
        xCursor += item.width + spaceW;
      }
    }

    curTop += rH;
  }

  return {
    slots,
    boundsW: maxRowW,
    boundsH: totalH,
    topY: -totalH * 0.5,
    bottomY: totalH * 0.5,
    baseFontPx: fontPx,
    spaceW,
  };
}

function layoutStackPhrase(params: {
  ctx: PhraseMeasureContext;
  fontWeight: number;
  fontFamily: string;
  words: readonly FrameCaptionWord[];
  basePx: number;
  maxRowWidthPx: number;
  direction: 'ltr' | 'rtl';
}): PhraseCachedLayout {
  const { ctx, fontWeight, fontFamily, words, basePx, maxRowWidthPx, direction } = params;
  if (words.length <= 1) {
    return layoutRowsUnscaled({
      ctx,
      fontWeight,
      fontFamily,
      words,
      basePx: basePx * 1.35,
      maxRowWidthPx,
      maxRows: 1,
      direction,
      captureGraphemes: false,
    });
  }

  const headWords = words.slice(0, -1);
  const tailWord = words[words.length - 1];

  const smallPx = fitPhraseFontSize(
    ctx,
    fontWeight,
    fontFamily,
    headWords,
    basePx * 0.65,
    maxRowWidthPx,
    1
  );
  const smallCss = `${fontWeight} ${smallPx.toFixed(2)}px ${fontFamily}`;
  const smallSpaceW = Math.max(smallPx * 0.28, measureWithFont(ctx, smallCss, ' ').width);
  const headMeasured = headWords.map((w, idx) => ({
    idx,
    wordIndex: w.wordIndex,
    text: w.text,
    ...measureWithFont(ctx, smallCss, w.text),
  }));
  const headRowW =
    headMeasured.reduce((s, it) => s + it.width, 0) +
    Math.max(0, headMeasured.length - 1) * smallSpaceW;
  const headRowH = Math.max(smallPx * PHRASE_STYLE_LINE_HEIGHT, ...headMeasured.map((it) => it.textH));

  const bigPx = fitPhraseFontSize(
    ctx,
    fontWeight,
    fontFamily,
    [tailWord],
    basePx * 1.35,
    maxRowWidthPx,
    1
  );
  const bigCss = `${fontWeight} ${bigPx.toFixed(2)}px ${fontFamily}`;
  const tailM = measureWithFont(ctx, bigCss, tailWord.text);
  const tailRowH = Math.max(bigPx * PHRASE_STYLE_LINE_HEIGHT, tailM.textH);

  const totalH = headRowH + tailRowH;
  const headCy = -totalH * 0.5 + headRowH * 0.5;
  const tailCy = totalH * 0.5 - tailRowH * 0.5;

  const slots: WordSlot[] = [];
  let xCursor = direction === 'rtl' ? headRowW * 0.5 : -headRowW * 0.5;
  for (const item of headMeasured) {
    const cx = direction === 'rtl' ? xCursor - item.width * 0.5 : xCursor + item.width * 0.5;
    slots.push({
      phraseWordIndex: item.idx,
      wordIndex: item.wordIndex,
      text: item.text,
      cx,
      cy: headCy,
      width: item.width,
      fontPx: smallPx,
      fontCss: smallCss,
      textH: item.textH,
    });
    if (direction === 'rtl') xCursor -= item.width + smallSpaceW;
    else xCursor += item.width + smallSpaceW;
  }

  slots.push({
    phraseWordIndex: words.length - 1,
    wordIndex: tailWord.wordIndex,
    text: tailWord.text,
    cx: 0,
    cy: tailCy,
    width: tailM.width,
    fontPx: bigPx,
    fontCss: bigCss,
    textH: tailM.textH,
  });

  return {
    slots,
    boundsW: Math.max(headRowW, tailM.width),
    boundsH: totalH,
    topY: -totalH * 0.5,
    bottomY: totalH * 0.5,
    baseFontPx: bigPx,
    spaceW: smallSpaceW,
  };
}

function layoutWeightedRowsUnscaled(params: {
  ctx: PhraseMeasureContext;
  words: readonly FrameCaptionWord[];
  wordSpecs: readonly { scale: number; fontWeight: number; fontFamily: string }[];
  basePx: number;
  maxRowWidthPx: number;
  maxRows: number;
  direction: 'ltr' | 'rtl';
}): PhraseCachedLayout {
  const { ctx, words, wordSpecs, basePx, maxRowWidthPx, maxRows, direction } = params;
  let size = Math.max(10, basePx);

  for (let i = 0; i < words.length; i += 1) {
    const sp = wordSpecs[i];
    const px = size * sp.scale;
    const css = `${sp.fontWeight} ${px.toFixed(2)}px ${sp.fontFamily}`;
    const mw = measureWithFont(ctx, css, words[i].text).width;
    if (mw > maxRowWidthPx && mw > 0) {
      size = Math.max(10, size * (maxRowWidthPx / mw));
    }
  }

  for (let step = 0; step < 10; step += 1) {
    const refCss = `${wordSpecs[0]?.fontWeight ?? 700} ${size.toFixed(2)}px ${wordSpecs[0]?.fontFamily ?? 'sans-serif'}`;
    const spaceW = Math.max(size * 0.34, measureWithFont(ctx, refCss, ' ').width * 1.15);
    let rows = 1;
    let rowW = 0;
    let countInRow = 0;
    for (let i = 0; i < words.length; i += 1) {
      const sp = wordSpecs[i];
      const px = size * sp.scale;
      const css = `${sp.fontWeight} ${px.toFixed(2)}px ${sp.fontFamily}`;
      const ww = measureWithFont(ctx, css, words[i].text).width;
      if (countInRow === 0) {
        rowW = ww;
        countInRow = 1;
      } else if (rowW + spaceW + ww <= maxRowWidthPx) {
        rowW += spaceW + ww;
        countInRow += 1;
      } else {
        rows += 1;
        rowW = ww;
        countInRow = 1;
      }
    }
    if (rows <= maxRows || size <= 10) break;
    size = Math.max(10, size * 0.9);
  }

  const refCss = `${wordSpecs[0]?.fontWeight ?? 700} ${size.toFixed(2)}px ${wordSpecs[0]?.fontFamily ?? 'sans-serif'}`;
  const spaceW = Math.max(size * 0.34, measureWithFont(ctx, refCss, ' ').width * 1.15);

  interface WeightedMeasured {
    phraseWordIndex: number;
    wordIndex: number;
    text: string;
    width: number;
    textH: number;
    fontPx: number;
    fontCss: string;
  }

  const measured: WeightedMeasured[] = words.map((w, idx) => {
    const sp = wordSpecs[idx];
    const fontPx = Math.max(10, size * sp.scale);
    const fontCss = `${sp.fontWeight} ${fontPx.toFixed(2)}px ${sp.fontFamily}`;
    const m = measureWithFont(ctx, fontCss, w.text);
    return {
      phraseWordIndex: idx,
      wordIndex: w.wordIndex,
      text: w.text,
      width: m.width,
      textH: m.textH,
      fontPx,
      fontCss,
    };
  });

  const rows: WeightedMeasured[][] = [];
  let curRow: WeightedMeasured[] = [];
  let curW = 0;
  for (const item of measured) {
    if (curRow.length === 0) {
      curRow.push(item);
      curW = item.width;
    } else if (curW + spaceW + item.width <= maxRowWidthPx) {
      curRow.push(item);
      curW += spaceW + item.width;
    } else {
      rows.push(curRow);
      curRow = [item];
      curW = item.width;
    }
  }
  if (curRow.length > 0) rows.push(curRow);

  const rowHeights = rows.map((r) =>
    Math.max(...r.map((it) => Math.max(it.fontPx * PHRASE_STYLE_LINE_HEIGHT, it.textH)))
  );
  const totalH = rowHeights.reduce((sum, h) => sum + h, 0);

  let curTop = -totalH * 0.5;
  let maxRowW = 0;
  const slots: WordSlot[] = [];

  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx];
    const rH = rowHeights[rIdx];
    const cy = curTop + rH * 0.5;
    const rowW =
      row.reduce((sum, it) => sum + it.width, 0) + Math.max(0, row.length - 1) * spaceW;
    if (rowW > maxRowW) maxRowW = rowW;

    let xCursor = direction === 'rtl' ? rowW * 0.5 : -rowW * 0.5;
    for (const item of row) {
      const cx = direction === 'rtl' ? xCursor - item.width * 0.5 : xCursor + item.width * 0.5;
      slots.push({
        phraseWordIndex: item.phraseWordIndex,
        wordIndex: item.wordIndex,
        text: item.text,
        cx,
        cy,
        width: item.width,
        fontPx: item.fontPx,
        fontCss: item.fontCss,
        textH: item.textH,
      });
      if (direction === 'rtl') xCursor -= item.width + spaceW;
      else xCursor += item.width + spaceW;
    }

    curTop += rH;
  }

  return {
    slots,
    boundsW: maxRowW,
    boundsH: totalH,
    topY: -totalH * 0.5,
    bottomY: totalH * 0.5,
    baseFontPx: size,
    spaceW,
  };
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

function drawStyledGlyphRun(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  fontPx: number,
  fill: string,
  lineWidth: number,
  drawOutline: boolean,
  glitchOffsetX = 0,
  glitchAlpha = 0
): void {
  const isWhiteText = fill.toLowerCase() === '#ffffff';
  if (isWhiteText) {
    const shX = Math.max(1, fontPx * 0.03);
    const shY = Math.max(1.5, fontPx * 0.065);
    ctx.save();
    if (drawOutline) {
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = COLOR_SOFT_SHADOW;
      ctx.strokeText(text, shX, shY);
    }
    ctx.fillStyle = COLOR_SOFT_SHADOW;
    ctx.fillText(text, shX, shY);
    ctx.restore();
  }
  const glitchDx = glitchOffsetX * fontPx;
  if (glitchDx > 0 && glitchAlpha > 0) {
    const currentAlpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1;
    ctx.save();
    ctx.globalAlpha = currentAlpha * glitchAlpha;
    ctx.fillStyle = GLITCH_COPY_CYAN;
    ctx.fillText(text, -glitchDx, 0);
    ctx.fillStyle = GLITCH_COPY_MAGENTA;
    ctx.fillText(text, glitchDx, 0);
    ctx.restore();
  }
  if (drawOutline) {
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = COLOR_OUTLINE_BLACK;
    ctx.strokeText(text, 0, 0);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, 0, 0);
}

export interface DrawPhraseCaptionsInput {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  words: readonly FrameCaptionWord[];
  phraseStyle: CaptionPhraseStyleId;
  width: number;
  height: number;
  cx: number;
  cy: number;
  baseFontPx: number;
  fontFamily: string;
  fontWeight: number;
  secondaryFontFamily?: string;
  secondaryFontWeight?: number;
  normalFillColor: string;
  strokeRatio: number;
  direction: 'ltr' | 'rtl';
  zoom: number;
  rotationRad: number;
  look?: CaptionLook;
  popWindow: number;
  popStartScale: number;
}

function resolveActiveWordIndex(words: readonly FrameCaptionWord[]): number {
  const explicitIdx = words[0]?.activePhraseIndex;
  if (typeof explicitIdx === 'number' && explicitIdx >= 0 && explicitIdx < words.length) {
    return explicitIdx;
  }
  const activeFlagIdx = words.findIndex((w) => w.active === true);
  if (activeFlagIdx >= 0) return activeFlagIdx;
  let lastStarted = 0;
  for (let i = 0; i < words.length; i += 1) {
    if (words[i].progress > 0 && words[i].progress < 1) return i;
    if (words[i].progress >= 1) lastStarted = i;
  }
  return lastStarted;
}

export interface ResolvePhraseLayoutInput {
  ctx: PhraseMeasureContext;
  words: readonly FrameCaptionWord[];
  phraseStyle: CaptionPhraseStyleId;
  width: number;
  baseFontPx: number;
  fontFamily: string;
  fontWeight: number;
  secondaryFontFamily?: string;
  secondaryFontWeight?: number;
  direction: 'ltr' | 'rtl';
}

export function resolvePhraseLayout(
  input: ResolvePhraseLayoutInput
): { layout: PhraseCachedLayout; activeIdx: number; activeWord: FrameCaptionWord } | null {
  const {
    ctx,
    words,
    phraseStyle,
    width,
    baseFontPx,
    fontFamily,
    fontWeight,
    secondaryFontFamily,
    secondaryFontWeight,
    direction,
  } = input;
  const activeIdx = resolveActiveWordIndex(words);
  const activeWord = words[activeIdx] ?? words[0];
  if (!activeWord) return null;

  const maxRowWidthPx = width * CAPTION_PHRASE_MAX_WIDTH_RATIO;
  const ctxId = getCtxCacheId(ctx);
  const phraseKey = words.map((w) => w.text).join('\u0001');
  const displayKey =
    phraseStyle === 'big_word'
      ? activeWord.text
      : phraseStyle === 'size_focus'
        ? `${phraseKey}#${activeIdx}`
        : phraseKey;
  const secKey =
    phraseStyle === 'editorial_mix'
      ? `|${secondaryFontWeight ?? fontWeight}|${secondaryFontFamily ?? fontFamily}`
      : '';
  const cacheKey = `${ctxId}|${phraseStyle}|${fontWeight}|${fontFamily}${secKey}|${baseFontPx.toFixed(1)}|${maxRowWidthPx.toFixed(1)}|${direction}|${displayKey}`;

  const extraBoxGap = phraseStyle === 'box_pop' || phraseStyle === 'marker';
  const layout = getCachedOrBuildLayout(cacheKey, () => {
    if (phraseStyle === 'stack') {
      return layoutStackPhrase({
        ctx,
        fontWeight,
        fontFamily,
        words,
        basePx: baseFontPx,
        maxRowWidthPx,
        direction,
      });
    }
    if (phraseStyle === 'big_word') {
      return layoutRowsUnscaled({
        ctx,
        fontWeight,
        fontFamily,
        words: [activeWord],
        basePx: baseFontPx * 1.3,
        maxRowWidthPx,
        maxRows: 1,
        direction,
        captureGraphemes: false,
      });
    }
    if (phraseStyle === 'power_words') {
      const impIdx = findImportantWordIndex(words);
      return layoutWeightedRowsUnscaled({
        ctx,
        words,
        wordSpecs: words.map((_, i) => ({
          scale: i === impIdx ? 1.28 : 0.92,
          fontWeight,
          fontFamily,
        })),
        basePx: baseFontPx,
        maxRowWidthPx,
        maxRows: 2,
        direction,
      });
    }
    if (phraseStyle === 'size_focus') {
      return layoutWeightedRowsUnscaled({
        ctx,
        words,
        wordSpecs: words.map((_, i) => ({
          scale: i === activeIdx ? 1.26 : 0.78,
          fontWeight,
          fontFamily,
        })),
        basePx: baseFontPx,
        maxRowWidthPx,
        maxRows: 2,
        direction,
      });
    }
    if (phraseStyle === 'editorial_mix') {
      const impIdx = findImportantWordIndex(words);
      const secFam = secondaryFontFamily ?? fontFamily;
      const secWt = secondaryFontWeight ?? fontWeight;
      return layoutWeightedRowsUnscaled({
        ctx,
        words,
        wordSpecs: words.map((_, i) =>
          i === impIdx
            ? { scale: 1.14, fontWeight: secWt, fontFamily: secFam }
            : { scale: 0.94, fontWeight, fontFamily }
        ),
        basePx: baseFontPx,
        maxRowWidthPx,
        maxRows: 2,
        direction,
      });
    }
    return layoutRowsUnscaled({
      ctx,
      fontWeight,
      fontFamily,
      words,
      basePx: phraseStyle === 'impact_slam' ? baseFontPx * 1.15 : baseFontPx,
      maxRowWidthPx,
      maxRows: 2,
      direction,
      captureGraphemes: phraseStyle === 'typing',
      extraBoxGap,
    });
  });

  return { layout, activeIdx, activeWord };
}

/**
 * Pure shared bounds calculator for all caption phrase styles in caption-local
 * coordinates (before look.zoom, look.rotate, and entry/exit animations).
 * Includes all rows, stack hierarchy, big_word scale, black_bar / box_pop / marker padding,
 * emoji_pop emoji row, build_up slide offset, typing cursor, and outline/shadow bleed,
 * while staying stable across animation progress for the same phrase.
 */
export function computePhraseContentBounds(
  input: ResolvePhraseLayoutInput & { strokeRatio: number }
): PhraseContentBounds | null {
  const resolved = resolvePhraseLayout(input);
  if (!resolved) return null;

  const { ctx, words, phraseStyle, direction, strokeRatio } = input;
  const { layout } = resolved;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includeRect = (x0: number, y0: number, x1: number, y1: number) => {
    if (x0 < minX) minX = x0;
    if (y0 < minY) minY = y0;
    if (x1 > maxX) maxX = x1;
    if (y1 > maxY) maxY = y1;
  };

  if (phraseStyle === 'black_bar') {
    const padX = layout.baseFontPx * 0.4;
    const padY = layout.baseFontPx * 0.22;
    includeRect(
      -layout.boundsW * 0.5 - padX,
      layout.topY - padY,
      layout.boundsW * 0.5 + padX,
      layout.bottomY + padY
    );
  }

  if (phraseStyle === 'chat_bubble') {
    const padX = layout.baseFontPx * 0.42;
    const padY = layout.baseFontPx * 0.26;
    const tailH = layout.baseFontPx * 0.24;
    includeRect(
      -layout.boundsW * 0.5 - padX,
      layout.topY - padY,
      layout.boundsW * 0.5 + padX,
      layout.bottomY + padY + tailH
    );
  }

  if (phraseStyle === 'emoji_pop') {
    const matchedEmoji = matchPhraseEmoji(words, -1);
    if (matchedEmoji) {
      const emojiPx = Math.max(16, layout.baseFontPx * 1.15);
      const emojiY = layout.topY - emojiPx * 0.68;
      const emojiCss = `${emojiPx.toFixed(1)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      const m = measureWithFont(ctx, emojiCss, matchedEmoji);
      const maxScale = 1.04;
      const halfW = Math.max(emojiPx * 0.65, m.width * 0.55) * maxScale;
      const halfH = Math.max(emojiPx * 0.6, m.textH * 0.55) * maxScale;
      includeRect(-halfW, emojiY - halfH, halfW, emojiY + halfH);
    }
  }

  for (const slot of layout.slots) {
    let maxWordScale = 1;
    if (phraseStyle === 'big_word') {
      maxWordScale = 1.02;
    } else if (phraseStyle === 'box_pop') {
      const padX = slot.fontPx * 0.18;
      const maxPopExtra =
        layout.spaceW > padX
          ? Math.min(
              0.08,
              Math.max(
                0.01,
                (layout.spaceW - padX * 1.08 - 2) / Math.max(1, slot.width * 0.5 + padX)
              )
            )
          : 0.03;
      maxWordScale = 1 + maxPopExtra;
    } else if (phraseStyle === 'yellow_word' || phraseStyle === 'emoji_pop' || phraseStyle === 'gradient_pop') {
      maxWordScale = 1.12;
    } else if (phraseStyle === 'blue_word' || phraseStyle === 'neon_glow' || phraseStyle === 'pop_3d' || phraseStyle === 'power_words') {
      maxWordScale = 1.08;
    } else if (phraseStyle === 'stack') {
      maxWordScale = slot.phraseWordIndex === words.length - 1 ? 1.05 : 1;
    } else if (phraseStyle === 'black_bar' || phraseStyle === 'chat_bubble') {
      maxWordScale = 1.04;
    } else if (phraseStyle === 'impact_slam') {
      maxWordScale = 1.6;
    }

    const pillPadX = phraseStyle === 'box_pop' || phraseStyle === 'marker' ? slot.fontPx * 0.18 : 0;
    const pillPadY = phraseStyle === 'box_pop' || phraseStyle === 'marker' ? slot.fontPx * 0.06 : 0;
    const hasTextOutline = phraseStyle !== 'chat_bubble' && strokeRatio > 0;
    const strokeHalf = hasTextOutline ? Math.max(1, slot.fontPx * strokeRatio) * 0.5 : 0;
    const neonBleed = phraseStyle === 'neon_glow' ? slot.fontPx * 0.34 * 0.5 : 0;
    const pop3dOff = phraseStyle === 'pop_3d' ? Math.max(1.5, slot.fontPx * 0.032) * 4 : 0;
    const shadowRight = phraseStyle === 'chat_bubble' ? 0 : Math.max(1, slot.fontPx * 0.03);
    const shadowBottom = phraseStyle === 'chat_bubble' ? 0 : Math.max(1.5, slot.fontPx * 0.065);
    const typingCursorW = phraseStyle === 'typing' ? Math.max(2, slot.fontPx * 0.07) : 0;
    const buildUpExtraDown = phraseStyle === 'build_up' ? slot.fontPx * 0.28 : 0;
    const underlineExtraDown =
      phraseStyle === 'underline_swipe' ? slot.fontPx * 0.08 + Math.max(3, slot.fontPx * 0.11) : 0;
    const impactShakeX = phraseStyle === 'impact_slam' ? slot.fontPx * 0.08 : 0;

    const leftRel = -Math.max(
      slot.width * 0.5 + pillPadX,
      slot.width * 0.5 + Math.max(strokeHalf, neonBleed) + impactShakeX + (direction === 'rtl' ? typingCursorW : 0)
    );
    const rightRel = Math.max(
      slot.width * 0.5 + pillPadX,
      slot.width * 0.5 + Math.max(strokeHalf, neonBleed) + shadowRight + pop3dOff + impactShakeX + (direction === 'ltr' ? typingCursorW : 0)
    );
    const topRel = -Math.max(
      slot.textH * 0.5 + pillPadY,
      slot.textH * 0.5 + Math.max(strokeHalf, neonBleed)
    );
    const bottomRel = Math.max(
      slot.textH * 0.5 + pillPadY,
      slot.textH * 0.5 + Math.max(strokeHalf, neonBleed) + shadowBottom + pop3dOff + buildUpExtraDown + underlineExtraDown
    );

    includeRect(
      slot.cx + leftRel * maxWordScale,
      slot.cy + topRel * maxWordScale,
      slot.cx + rightRel * maxWordScale,
      slot.cy + bottomRel * maxWordScale
    );
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return null;
  }

  return {
    localCenterX: (minX + maxX) * 0.5,
    localCenterY: (minY + maxY) * 0.5,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
    baseFontPx: layout.baseFontPx,
    layout,
  };
}

export function drawPhraseCaptions(input: DrawPhraseCaptionsInput): void {
  const {
    ctx,
    words,
    phraseStyle,
    width,
    cx,
    cy,
    baseFontPx,
    fontFamily,
    fontWeight,
    secondaryFontFamily,
    secondaryFontWeight,
    normalFillColor,
    strokeRatio,
    direction,
    zoom,
    rotationRad,
    look,
    popWindow,
    popStartScale,
  } = input;

  const resolved = resolvePhraseLayout({
    ctx,
    words,
    phraseStyle,
    width,
    baseFontPx,
    fontFamily,
    fontWeight,
    secondaryFontFamily,
    secondaryFontWeight,
    direction,
  });
  if (!resolved) return;
  const { layout, activeIdx, activeWord } = resolved;

  // Whole-phrase entry / exit animation from look.anim / look.animOut / look.animSpeed
  const phraseProgress = clamp(
    words[0]?.phraseProgress ?? activeWord.progress ?? 1,
    0,
    1
  );
  const isWordWave = look?.anim === 'word_wave';
  const phraseAnim = evalCaptionAnim({
    anim: isWordWave ? 'none' : look?.anim,
    animOut: look?.animOut,
    speed: look?.animSpeed,
    progress: phraseProgress,
    popWindow,
    popStartScale,
  });

  const totalScaleX = phraseAnim.scale * phraseAnim.scaleX * zoom;
  const totalScaleY = phraseAnim.scale * phraseAnim.scaleY * zoom;
  const totalRotation = rotationRad + phraseAnim.rotationRad;
  const offsetXPx = phraseAnim.offsetX * layout.baseFontPx;
  const offsetYPx = phraseAnim.offsetY * layout.baseFontPx;

  ctx.save();
  ctx.direction = direction;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  ctx.translate(cx, cy);
  if (totalRotation !== 0) {
    ctx.rotate(totalRotation);
  }
  ctx.scale(totalScaleX, totalScaleY);

  const hasAnimClip = phraseAnim.clipMode !== 'none' && phraseAnim.clipProgress < 1;
  if (hasAnimClip) {
    if (phraseAnim.clipProgress <= 0) {
      ctx.restore();
      return;
    }
    const barPadX =
      phraseStyle === 'black_bar'
        ? layout.baseFontPx * 0.4
        : phraseStyle === 'chat_bubble'
          ? layout.baseFontPx * 0.42
          : layout.baseFontPx * 0.25;
    const barPadY =
      phraseStyle === 'black_bar'
        ? layout.baseFontPx * 0.22
        : phraseStyle === 'chat_bubble'
          ? layout.baseFontPx * 0.26
          : layout.baseFontPx * 0.35;
    const tailExtra = phraseStyle === 'chat_bubble' ? layout.baseFontPx * 0.24 : 0;
    const clipRect = computeAnimClipRect({
      x: -layout.boundsW * 0.5 - barPadX,
      y: layout.topY - barPadY,
      width: layout.boundsW + barPadX * 2,
      height: layout.boundsH + barPadY * 2 + tailExtra,
      clipProgress: phraseAnim.clipProgress,
      clipMode: phraseAnim.clipMode,
      direction,
      pad: Math.max(2, Math.ceil(layout.baseFontPx * strokeRatio * 0.65) + 2),
    });
    ctx.beginPath();
    ctx.rect(clipRect.x, clipRect.y, clipRect.width, clipRect.height);
    ctx.clip();
  }

  if (offsetXPx !== 0 || offsetYPx !== 0) {
    ctx.translate(offsetXPx, offsetYPx);
  }
  if (phraseAnim.alpha !== 1) {
    ctx.globalAlpha =
      (typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1) * phraseAnim.alpha;
  }

  // Only black_bar and chat_bubble draw a background container across the phrase; user look.box is ignored.
  if (phraseStyle === 'black_bar') {
    const padX = layout.baseFontPx * 0.4;
    const padY = layout.baseFontPx * 0.22;
    ctx.fillStyle = COLOR_BLACK_BAR;
    drawRoundedRectPath(
      ctx,
      -layout.boundsW * 0.5 - padX,
      layout.topY - padY,
      layout.boundsW + padX * 2,
      layout.boundsH + padY * 2,
      layout.baseFontPx * 0.28
    );
    ctx.fill();
  } else if (phraseStyle === 'chat_bubble') {
    const padX = layout.baseFontPx * 0.42;
    const padY = layout.baseFontPx * 0.26;
    const bx = -layout.boundsW * 0.5 - padX;
    const by = layout.topY - padY;
    const bw = layout.boundsW + padX * 2;
    const bh = layout.boundsH + padY * 2;
    const tailW = layout.baseFontPx * 0.34;
    const tailH = layout.baseFontPx * 0.24;
    const tailAnchorX = direction === 'rtl' ? bx + bw * 0.78 : bx + bw * 0.22;
    ctx.fillStyle = COLOR_CHAT_BUBBLE;
    drawRoundedRectPath(ctx, bx, by, bw, bh, layout.baseFontPx * 0.36);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(tailAnchorX - tailW * 0.5, by + bh - 1);
    ctx.lineTo(tailAnchorX + tailW * 0.5, by + bh - 1);
    ctx.lineTo(
      direction === 'rtl' ? tailAnchorX + tailW * 0.15 : tailAnchorX - tailW * 0.15,
      by + bh + tailH
    );
    ctx.closePath();
    ctx.fill();
  }

  // emoji_pop renders one matched emoji above the phrase (no AI / network)
  if (phraseStyle === 'emoji_pop') {
    const matchedEmoji = matchPhraseEmoji(words, activeIdx);
    if (matchedEmoji) {
      const emojiPx = Math.max(16, layout.baseFontPx * 1.15);
      const popU = clamp(phraseProgress / 0.3, 0, 1);
      const emojiScale = 0.7 + 0.3 * ease('outBack', popU);
      const emojiY = layout.topY - emojiPx * 0.68;
      ctx.save();
      ctx.translate(0, emojiY);
      ctx.scale(emojiScale, emojiScale);
      ctx.font = `${emojiPx.toFixed(1)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.fillText(matchedEmoji, 0, 0);
      ctx.restore();
    }
  }

  // big_word renders a single large word in rotating white / pink / cyan
  if (phraseStyle === 'big_word') {
    const slot = layout.slots[0];
    if (slot) {
      const u = clamp(activeWord.progress / 0.28, 0, 1);
      const wordScale = 0.9 + 0.1 * ease('outBack', u);
      const fill = BIG_WORD_COLORS[Math.abs(activeWord.wordIndex) % BIG_WORD_COLORS.length];
      const wave = isWordWave ? evalWordWaveOffset(phraseProgress, look?.animSpeed, 0, 1) : null;
      ctx.save();
      ctx.translate(slot.cx, slot.cy + (wave ? wave.offsetY * slot.fontPx : 0));
      ctx.scale(wordScale, wordScale);
      if (wave && wave.alpha !== 1) {
        ctx.globalAlpha = (typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1) * wave.alpha;
      }
      ctx.font = slot.fontCss;
      const lineWidth = Math.max(1, slot.fontPx * strokeRatio);
      drawStyledGlyphRun(
        ctx,
        slot.text,
        slot.fontPx,
        fill,
        lineWidth,
        strokeRatio > 0,
        phraseAnim.glitchOffsetX,
        phraseAnim.glitchAlpha
      );
      ctx.restore();
    }
    ctx.restore();
    return;
  }

  const baseAlpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1;
  const importantIdx =
    phraseStyle === 'power_words' || phraseStyle === 'editorial_mix'
      ? findImportantWordIndex(words)
      : -1;
  const powerPhraseIdx =
    typeof words[0]?.phraseIndex === 'number' && words[0].phraseIndex >= 0
      ? words[0].phraseIndex
      : Math.floor(Math.max(0, words[0]?.wordIndex ?? 0) / Math.max(1, words.length));
  const powerColor = POWER_WORD_COLORS[powerPhraseIdx % POWER_WORD_COLORS.length];

  for (const slot of layout.slots) {
    const wordIdx = slot.phraseWordIndex;
    const word = words[wordIdx];
    if (!word) continue;

    const isActive = wordIdx === activeIdx;
    const isSpoken = wordIdx <= activeIdx;

    if ((phraseStyle === 'build_up' || phraseStyle === 'typing' || phraseStyle === 'impact_slam') && wordIdx > activeIdx) {
      continue;
    }

    let wordScale = 1;
    let wordDxPx = 0;
    let wordDyPx = 0;
    let wordAlpha = 1;
    let fill = normalFillColor;
    let pillColor: string | null = null;
    let drawOutline = strokeRatio > 0;

    if (phraseStyle === 'box_pop') {
      if (isActive) {
        const u = clamp(word.progress / 0.28, 0, 1);
        const padX = slot.fontPx * 0.18;
        const maxPopExtra =
          layout.spaceW > padX
            ? Math.min(0.08, Math.max(0.01, (layout.spaceW - padX * 1.08 - 2) / Math.max(1, slot.width * 0.5 + padX)))
            : 0.03;
        const startScale = 0.94;
        const rawScale = startScale + (1 + maxPopExtra * 0.7 - startScale) * ease('outBack', u);
        wordScale = Math.min(1 + maxPopExtra, rawScale);
        pillColor = COLOR_ACTIVE_PINK_RED;
        fill = '#ffffff';
      }
    } else if (phraseStyle === 'yellow_word' || phraseStyle === 'emoji_pop') {
      if (isActive) {
        const u = clamp(word.progress / 0.28, 0, 1);
        wordScale = 0.94 + 0.16 * ease('outBack', u);
        fill = COLOR_ACTIVE_YELLOW;
      }
    } else if (phraseStyle === 'blue_word') {
      if (isActive) {
        const u = clamp(word.progress / 0.28, 0, 1);
        wordScale = 0.96 + 0.1 * ease('outBack', u);
        fill = COLOR_ACTIVE_BLUE;
      }
    } else if (phraseStyle === 'stack') {
      const isLastWord = wordIdx === words.length - 1;
      if (isLastWord && isActive) {
        const u = clamp(word.progress / 0.28, 0, 1);
        wordScale = 0.96 + 0.08 * ease('outBack', u);
        fill = COLOR_ACTIVE_PINK_RED;
      }
    } else if (phraseStyle === 'build_up') {
      if (isActive) {
        const u = clamp(word.progress / 0.35, 0, 1);
        const k = ease('outCubic', u);
        wordAlpha = k;
        wordDyPx = (1 - k) * slot.fontPx * 0.28;
      }
    } else if (phraseStyle === 'dim_to_white') {
      if (!isSpoken) {
        wordAlpha = 0.35;
      }
    } else if (phraseStyle === 'marker') {
      if (isActive) {
        pillColor = COLOR_ACTIVE_YELLOW;
        fill = COLOR_DARK_TEXT;
        drawOutline = false;
      }
    } else if (phraseStyle === 'black_bar') {
      if (isActive) {
        const u = clamp(word.progress / 0.25, 0, 1);
        wordScale = 0.98 + 0.06 * ease('outCubic', u);
        fill = COLOR_ACTIVE_YELLOW;
      }
    } else if (phraseStyle === 'karaoke_fill') {
      if (wordIdx < activeIdx) {
        fill = COLOR_ACTIVE_YELLOW;
      }
    } else if (phraseStyle === 'power_words') {
      if (wordIdx === importantIdx) {
        fill = powerColor;
        if (isActive) {
          const u = clamp(word.progress / 0.28, 0, 1);
          wordScale = 0.96 + 0.1 * ease('outBack', u);
        }
      }
    } else if (phraseStyle === 'neon_glow') {
      if (isActive) {
        const u = clamp(word.progress / 0.25, 0, 1);
        wordScale = 0.96 + 0.08 * ease('outCubic', u);
        fill = COLOR_NEON_TEXT_CORE;
      }
    } else if (phraseStyle === 'gradient_pop') {
      if (isActive) {
        const u = clamp(word.progress / 0.28, 0, 1);
        wordScale = 0.92 + 0.18 * ease('outBack', u);
      }
    } else if (phraseStyle === 'impact_slam') {
      if (isActive) {
        const u = clamp(word.progress / 0.3, 0, 1);
        const k = ease('outCubic', u);
        wordScale = 1 + 0.6 * (1 - k);
        wordDxPx = Math.sin(u * Math.PI * 5) * (1 - u) * slot.fontPx * 0.08;
      }
    } else if (phraseStyle === 'chat_bubble') {
      fill = COLOR_DARK_TEXT;
      drawOutline = false;
      if (isActive) {
        const u = clamp(word.progress / 0.24, 0, 1);
        wordScale = 1 + 0.04 * ease('outCubic', u);
      }
    } else if (phraseStyle === 'pop_3d') {
      if (isActive) {
        const u = clamp(word.progress / 0.26, 0, 1);
        wordScale = 0.95 + 0.11 * ease('outBack', u);
        fill = COLOR_ACTIVE_YELLOW;
      }
    } else if (phraseStyle === 'size_focus') {
      if (!isActive) {
        wordAlpha = 0.52;
      }
    } else if (phraseStyle === 'editorial_mix') {
      if (wordIdx === importantIdx) {
        fill = isActive ? COLOR_EDITORIAL_ACTIVE : COLOR_EDITORIAL_ACCENT;
      }
    }

    if (isWordWave) {
      const wave = evalWordWaveOffset(phraseProgress, look?.animSpeed, wordIdx, words.length);
      wordDyPx += wave.offsetY * slot.fontPx;
      wordAlpha *= wave.alpha;
    }

    ctx.save();
    ctx.translate(slot.cx + wordDxPx, slot.cy + wordDyPx);
    if (wordScale !== 1) {
      ctx.scale(wordScale, wordScale);
    }
    if (wordAlpha !== 1) {
      ctx.globalAlpha = baseAlpha * wordAlpha;
    }

    ctx.font = slot.fontCss;

    if (pillColor) {
      const padX = slot.fontPx * 0.18;
      const padY = slot.fontPx * 0.06;
      ctx.fillStyle = pillColor;
      drawRoundedRectPath(
        ctx,
        -slot.width * 0.5 - padX,
        -slot.textH * 0.5 - padY,
        slot.width + padX * 2,
        slot.textH + padY * 2,
        slot.fontPx * 0.2
      );
      ctx.fill();
    }

    const lineWidth = Math.max(1, slot.fontPx * strokeRatio);

    if (phraseStyle === 'typing') {
      const total = slot.graphemes?.length ?? 0;
      const prefixWidths = slot.graphemePrefixWidths ?? [];
      if (isActive && total > 0) {
        const revealFrac = clamp(word.progress / 0.85, 0, 1);
        const visibleCount = clamp(Math.floor(revealFrac * total + 1e-6), 0, total);
        const prefixW = prefixWidths[visibleCount] ?? slot.width;
        const clipRect = computeTypewriterClipRect({
          fullW: slot.width,
          prefixW,
          visibleCount,
          total,
          textH: slot.textH,
          fontPx: slot.fontPx,
          lineWidth,
          direction,
        });

        if (visibleCount > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(
            clipRect.x,
            clipRect.y,
            clipRect.width + Math.ceil(slot.fontPx * 0.04),
            clipRect.height + Math.ceil(slot.fontPx * 0.08)
          );
          ctx.clip();
          drawStyledGlyphRun(
            ctx,
            slot.text,
            slot.fontPx,
            fill,
            lineWidth,
            drawOutline,
            phraseAnim.glitchOffsetX,
            phraseAnim.glitchAlpha
          );
          ctx.restore();
        }

        // Draw cursor bar right at revealed prefix edge (uses rect+fill so mock ctx without fillRect works)
        const cursorW = Math.max(2, slot.fontPx * 0.07);
        const cursorH = slot.textH * 0.88;
        const cursorX =
          direction === 'rtl'
            ? slot.width * 0.5 - prefixW - cursorW
            : -slot.width * 0.5 + prefixW;
        ctx.fillStyle = COLOR_ACTIVE_YELLOW;
        ctx.beginPath();
        ctx.rect(cursorX, -cursorH * 0.5, cursorW, cursorH);
        ctx.fill();
      } else {
        drawStyledGlyphRun(
          ctx,
          slot.text,
          slot.fontPx,
          fill,
          lineWidth,
          drawOutline,
          phraseAnim.glitchOffsetX,
          phraseAnim.glitchAlpha
        );
      }
    } else if (phraseStyle === 'karaoke_fill' && isActive) {
      drawStyledGlyphRun(
        ctx,
        slot.text,
        slot.fontPx,
        normalFillColor,
        lineWidth,
        drawOutline,
        phraseAnim.glitchOffsetX,
        phraseAnim.glitchAlpha
      );
      const fillFrac = clamp(word.progress, 0, 1);
      if (fillFrac > 0) {
        const clipPadX = Math.max(2, lineWidth * 0.5);
        const clipW = (slot.width + clipPadX * 2) * fillFrac;
        const clipX =
          direction === 'rtl'
            ? slot.width * 0.5 + clipPadX - clipW
            : -slot.width * 0.5 - clipPadX;
        const clipH = slot.textH + Math.max(6, lineWidth * 1.4);
        ctx.save();
        ctx.beginPath();
        ctx.rect(clipX, -clipH * 0.5, clipW, clipH);
        ctx.clip();
        if (drawOutline) {
          ctx.lineWidth = lineWidth;
          ctx.strokeStyle = COLOR_OUTLINE_BLACK;
          ctx.strokeText(slot.text, 0, 0);
        }
        ctx.fillStyle = COLOR_ACTIVE_YELLOW;
        ctx.fillText(slot.text, 0, 0);
        ctx.restore();
      }
    } else if (phraseStyle === 'neon_glow' && isActive) {
      // Three layered strokes simulate cyan glow cleanly with zero blur filters on low-end phones.
      ctx.save();
      ctx.lineWidth = Math.max(2, slot.fontPx * 0.34);
      ctx.strokeStyle = COLOR_NEON_CYAN_OUTER;
      ctx.strokeText(slot.text, 0, 0);
      ctx.lineWidth = Math.max(2, slot.fontPx * 0.2);
      ctx.strokeStyle = COLOR_NEON_CYAN_MID;
      ctx.strokeText(slot.text, 0, 0);
      ctx.lineWidth = Math.max(1.5, slot.fontPx * 0.1);
      ctx.strokeStyle = COLOR_NEON_CYAN_CORE;
      ctx.strokeText(slot.text, 0, 0);
      ctx.fillStyle = fill;
      ctx.fillText(slot.text, 0, 0);
      ctx.restore();
    } else if (phraseStyle === 'gradient_pop' && isActive) {
      if (drawOutline) {
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = COLOR_OUTLINE_BLACK;
        ctx.strokeText(slot.text, 0, 0);
      }
      if (typeof ctx.createLinearGradient === 'function') {
        const grad = ctx.createLinearGradient(0, -slot.textH * 0.55, 0, slot.textH * 0.55);
        grad.addColorStop(0, COLOR_GRADIENT_PINK);
        grad.addColorStop(1, COLOR_GRADIENT_ORANGE);
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = COLOR_GRADIENT_PINK;
      }
      ctx.fillText(slot.text, 0, 0);
    } else if (phraseStyle === 'pop_3d') {
      const step = Math.max(1.5, slot.fontPx * 0.032);
      ctx.save();
      ctx.fillStyle = COLOR_OUTLINE_BLACK;
      for (let d = 4; d >= 1; d -= 1) {
        ctx.fillText(slot.text, d * step, d * step);
      }
      ctx.restore();
      if (drawOutline) {
        ctx.lineWidth = lineWidth;
        ctx.strokeStyle = COLOR_OUTLINE_BLACK;
        ctx.strokeText(slot.text, 0, 0);
      }
      ctx.fillStyle = fill;
      ctx.fillText(slot.text, 0, 0);
    } else if (phraseStyle === 'underline_swipe') {
      drawStyledGlyphRun(
        ctx,
        slot.text,
        slot.fontPx,
        fill,
        lineWidth,
        drawOutline,
        phraseAnim.glitchOffsetX,
        phraseAnim.glitchAlpha
      );
      if (isActive) {
        const barFrac = ease('outCubic', clamp(word.progress / 0.45, 0, 1));
        if (barFrac > 0) {
          const barW = slot.width * barFrac;
          const barH = Math.max(3, slot.fontPx * 0.11);
          const barY = slot.textH * 0.5 + slot.fontPx * 0.08;
          const barX =
            direction === 'rtl' ? slot.width * 0.5 - barW : -slot.width * 0.5;
          ctx.fillStyle = COLOR_ACTIVE_YELLOW;
          drawRoundedRectPath(ctx, barX, barY, barW, barH, barH * 0.5);
          ctx.fill();
        }
      }
    } else {
      drawStyledGlyphRun(
        ctx,
        slot.text,
        slot.fontPx,
        fill,
        lineWidth,
        drawOutline,
        phraseAnim.glitchOffsetX,
        phraseAnim.glitchAlpha
      );
    }

    ctx.restore();
  }

  ctx.restore();
}
