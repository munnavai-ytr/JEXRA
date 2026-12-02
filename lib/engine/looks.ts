export type LookId = 'midnight' | 'paper' | 'fresh' | 'bold' | 'ocean' | 'sunset';

export interface EngineLook {
  id: LookId;
  name: string;
  bg: [string, string];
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
    bg: ['#0B0D14', '#151926'],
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
    bg: ['#F7F4EC', '#ECE6D8'],
    surface: '#FFFFFF',
    surfaceAlt: '#E6DFCE',
    surface3: '#DAD2BF',
    text: '#18181B',
    muted: '#52525B',
    accent: '#D97706',
    accent2: '#2563EB',
    line: '#CFC7B5',
    isLight: true,
    fontFamily: 'Plus Jakarta Sans',
  },
  fresh: {
    id: 'fresh',
    name: 'Fresh Mint',
    bg: ['#081C18', '#0F2E27'],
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
    bg: ['#09090B', '#18181B'],
    surface: '#202026',
    surfaceAlt: '#2A2A32',
    surface3: '#353540',
    text: '#FFFFFF',
    muted: '#A1A1AA',
    accent: '#F43F5E',
    accent2: '#FACC15',
    line: '#3F3F46',
    isLight: false,
    fontFamily: 'Space Grotesk',
  },
  ocean: {
    id: 'ocean',
    name: 'Deep Ocean',
    bg: ['#071426', '#0D2442'],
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
    bg: ['#1A0E17', '#2D1520'],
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
};

export const LOOK_IDS: LookId[] = ['midnight', 'paper', 'fresh', 'bold', 'ocean', 'sunset'];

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
