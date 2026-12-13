import { wcagContrast } from './components/helpers';

export type LookId =
  | 'midnight'
  | 'paper'
  | 'fresh'
  | 'bold'
  | 'ocean'
  | 'sunset'
  | 'paper-pop'
  | 'indigo-pop'
  | 'mono-bold'
  | 'mint-fresh';

export interface EngineLook {
  id: LookId;
  name: string;
  mood: string;
  bg: [string, string, string];
  surface: string;
  surfaceAlt: string;
  surface3: string;
  text: string;
  muted: string;
  accent: string;
  accent2: string;
  line: string;
  isLight: boolean;
  fontFamily: string;
}

export const ENGINE_LOOKS: Record<LookId, EngineLook> = {
  midnight: {
    id: 'midnight',
    name: 'Midnight Studio',
    mood: 'Deep slate night studio with warm amber & sky-blue highlights for tech & creator tutorials.',
    bg: ['#0A0C14', '#131828', '#1A2035'],
    surface: '#1C2233',
    surfaceAlt: '#242B40',
    surface3: '#2D3650',
    text: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#F5C451',
    accent2: '#60A5FA',
    line: '#2E3750',
    isLight: false,
    fontFamily: 'Inter',
  },
  paper: {
    id: 'paper',
    name: 'Editorial Paper',
    mood: 'Warm archival cream paper with ink typography for stories, essays & calm explainers.',
    bg: ['#FAF7F0', '#F1EBDC', '#E6DEC9'],
    surface: '#FFFFFF',
    surfaceAlt: '#EDE6D6',
    surface3: '#DFD6C2',
    text: '#18181B',
    muted: '#4B4B55',
    accent: '#B45309',
    accent2: '#1D4ED8',
    line: '#CFC7B5',
    isLight: true,
    fontFamily: 'Plus Jakarta Sans',
  },
  fresh: {
    id: 'fresh',
    name: 'Fresh Forest',
    mood: 'Rich botanical dark emerald with crisp mint & gold accents for finance & growth topics.',
    bg: ['#071915', '#0D2A23', '#133A31'],
    surface: '#143B32',
    surfaceAlt: '#1B4B40',
    surface3: '#235C4F',
    text: '#F0FDF9',
    muted: '#99F6E4',
    accent: '#34D399',
    accent2: '#FBBF24',
    line: '#22594C',
    isLight: false,
    fontFamily: 'Inter',
  },
  bold: {
    id: 'bold',
    name: 'Bold Contrast',
    mood: 'High-impact charcoal noir with crimson & electric yellow accents for hooks & hot takes.',
    bg: ['#09090B', '#141418', '#1E1E26'],
    surface: '#202026',
    surfaceAlt: '#2A2A32',
    surface3: '#353540',
    text: '#FFFFFF',
    muted: '#B4B4BD',
    accent: '#F43F5E',
    accent2: '#FACC15',
    line: '#3F3F46',
    isLight: false,
    fontFamily: 'Space Grotesk',
  },
  ocean: {
    id: 'ocean',
    name: 'Deep Ocean',
    mood: 'Crisp deep cobalt navy with cyan & violet accents for software, data & SaaS demos.',
    bg: ['#061224', '#0B203C', '#122E54'],
    surface: '#123056',
    surfaceAlt: '#1A3E6C',
    surface3: '#234C80',
    text: '#F0F9FF',
    muted: '#93C5FD',
    accent: '#38BDF8',
    accent2: '#A78BFA',
    line: '#244F85',
    isLight: false,
    fontFamily: 'Inter',
  },
  sunset: {
    id: 'sunset',
    name: 'Warm Sunset',
    mood: 'Plum twilight gradient with tangerine & rose accents for personal stories & culture.',
    bg: ['#180C15', '#291320', '#381A2B'],
    surface: '#3A1C2A',
    surfaceAlt: '#4A2435',
    surface3: '#5A2C41',
    text: '#FFF7ED',
    muted: '#FDBA74',
    accent: '#FB923C',
    accent2: '#F472B6',
    line: '#5E2E43',
    isLight: false,
    fontFamily: 'Plus Jakarta Sans',
  },
  'paper-pop': {
    id: 'paper-pop',
    name: 'Paper Pop',
    mood: 'Bright editorial cream with punchy crimson-red & cobalt pops for energetic explainers.',
    bg: ['#FCF9F2', '#F4ECE0', '#EAE0CE'],
    surface: '#FFFFFF',
    surfaceAlt: '#F3ECE0',
    surface3: '#E4D8C5',
    text: '#141417',
    muted: '#4B5563',
    accent: '#E11D48',
    accent2: '#1D4ED8',
    line: '#D6CBB8',
    isLight: true,
    fontFamily: 'Plus Jakarta Sans',
  },
  'indigo-pop': {
    id: 'indigo-pop',
    name: 'Indigo Pop',
    mood: 'Vibrant electric indigo with sunlit gold & sky highlights for AI, productivity & tips.',
    bg: ['#1A1746', '#28236E', '#352E8F'],
    surface: '#262163',
    surfaceAlt: '#322C7D',
    surface3: '#3E3896',
    text: '#FFFFFF',
    muted: '#C7D2FE',
    accent: '#FACC15',
    accent2: '#38BDF8',
    line: '#4F46A8',
    isLight: false,
    fontFamily: 'Space Grotesk',
  },
  'mono-bold': {
    id: 'mono-bold',
    name: 'Mono Bold',
    mood: 'Stark white-and-ink Swiss magazine look with bold red accents for sharp statements.',
    bg: ['#FAFAFA', '#F0F0F2', '#E4E4E7'],
    surface: '#FFFFFF',
    surfaceAlt: '#F4F4F5',
    surface3: '#E4E4E7',
    text: '#09090B',
    muted: '#3F3F46',
    accent: '#DC2626',
    accent2: '#18181B',
    line: '#D4D4D8',
    isLight: true,
    fontFamily: 'Space Grotesk',
  },
  'mint-fresh': {
    id: 'mint-fresh',
    name: 'Mint Fresh',
    mood: 'Bright sunlit mint daylight look with deep emerald & azure tones for wellness & money.',
    bg: ['#F0FDF8', '#DCFCEB', '#C2F6DC'],
    surface: '#FFFFFF',
    surfaceAlt: '#E2FAEE',
    surface3: '#C8F4DF',
    text: '#064E3B',
    muted: '#065F46',
    accent: '#047857',
    accent2: '#0369A1',
    line: '#A7E8CB',
    isLight: true,
    fontFamily: 'Plus Jakarta Sans',
  },
};

export const LOOK_IDS: LookId[] = [
  'midnight',
  'paper',
  'fresh',
  'bold',
  'ocean',
  'sunset',
  'paper-pop',
  'indigo-pop',
  'mono-bold',
  'mint-fresh',
];

const LAST_LOOK_STORAGE_KEY = 'jexra_last_used_look';

const STRONG_MOOD_HINTS: Array<{ re: RegExp; looks: LookId[] }> = [
  { re: /\b(editorial|book|story|essay|history|write|journal|ইতিহাস|গল্প)\b/i, looks: ['paper', 'paper-pop'] },
  { re: /\b(health|wellness|habit|money|finance|save|mint|স্বাস্থ্য|টাকা|বাজেট)\b/i, looks: ['mint-fresh', 'fresh'] },
  { re: /\b(ai|code|software|app|tech|future|saas|startup|এআই|সফটওয়্যার)\b/i, looks: ['indigo-pop', 'ocean', 'midnight'] },
  { re: /\b(news|bold|warning|mistake|truth|stop|swiss|ভুল|সতর্ক)\b/i, looks: ['mono-bold', 'bold'] },
  { re: /\b(life|emotion|culture|love|inspire|sunset|মন|অনুপ্রেরণা)\b/i, looks: ['sunset', 'paper-pop'] },
];

function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getLastUsedLook(): LookId | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LAST_LOOK_STORAGE_KEY);
    if (raw && (LOOK_IDS as readonly string[]).includes(raw)) {
      return raw as LookId;
    }
  } catch {
    // Ignore storage errors in worker/SSR/private contexts
  }
  return null;
}

export function rememberLookUsed(lookId: LookId): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(LAST_LOOK_STORAGE_KEY, lookId);
  } catch {
    // Ignore storage errors
  }
}

export function pickNonRepeatingLook(
  candidate?: string | null,
  contextHint = '',
  explicitLastUsed?: LookId | null
): LookId {
  const clean = (candidate || '').trim().toLowerCase();
  const isValid = (LOOK_IDS as readonly string[]).includes(clean);
  const lastUsed = explicitLastUsed !== undefined ? explicitLastUsed : getLastUsedLook();
  const strongMatch = STRONG_MOOD_HINTS.find((entry) => entry.re.test(contextHint));
  const seed = deterministicHash(contextHint || 'jexra');

  // If valid and either no repeat or topic strongly asks for a look in its family
  if (isValid) {
    const candLook = clean as LookId;
    if (candLook !== lastUsed) return candLook;
    if (strongMatch && strongMatch.looks.includes(candLook)) return candLook;
  }

  // When candidate is ambiguous or repeats last-used without strong mood anchor, pick a fresh non-repeating look
  const pool = LOOK_IDS.filter((id) => id !== lastUsed);
  if (strongMatch) {
    const preferredFromMood = strongMatch.looks.find((id) => id !== lastUsed);
    if (preferredFromMood) return preferredFromMood;
  }
  return pool[seed % pool.length] ?? 'paper-pop';
}

export function formatLooksForPrompt(): string {
  return LOOK_IDS.map((id) => `- "${id}": ${ENGINE_LOOKS[id].mood}`).join('\n');
}

export function measureMinLookSurfaceContrast(look: EngineLook): number {
  const surfaces = [...look.bg, look.surface, look.surfaceAlt, look.surface3];
  let minRatio = Infinity;
  for (const s of surfaces) {
    minRatio = Math.min(minRatio, wcagContrast(look.text, s));
  }
  return Number(minRatio.toFixed(2));
}

export function resolveSurfaceTone(look: EngineLook, index: number): string {
  const tones = [look.surface, look.surfaceAlt, look.surface3];
  const idx = ((index % tones.length) + tones.length) % tones.length;
  return tones[idx];
}

export function resolveLook(lookId?: string | null, accentOverride?: string): EngineLook {
  const key = (lookId || '').trim().toLowerCase() as LookId;
  const base = ENGINE_LOOKS[key] ?? ENGINE_LOOKS.midnight;
  if (
    accentOverride &&
    /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(accentOverride.trim())
  ) {
    return { ...base, accent: accentOverride.trim() };
  }
  return base;
}

export function fontForLanguageAndLook(lang: string, look: EngineLook): string {
  if (lang === 'bn') return 'Noto Sans Bengali';
  if (lang === 'hi') return 'Noto Sans Devanagari';
  if (lang === 'ar') return 'Noto Sans Arabic';
  return look.fontFamily || 'Inter';
}
