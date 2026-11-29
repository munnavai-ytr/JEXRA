export type VideoStyleId =
  | 'director'
  | 'auto'
  | 'kinetic-typography'
  | 'animated-infographic'
  | 'whiteboard'
  | 'line-art'
  | '2d-character'
  | 'screencast'
  | 'documentary';

export type ReadyVideoStyleId =
  | 'kinetic-typography'
  | 'animated-infographic'
  | 'line-art'
  | 'whiteboard'
  | 'screencast'
  | '2d-character';

export type VideoPace = 'calm' | 'normal' | 'fast';

export interface StylePalette {
  id: string;
  name: string;
  bg: [string, string];
  text: string;
  muted: string;
  accent: string;
  accent2: string;
  card: string;
  outline?: boolean;
  sky?: string;
  ground?: string;
}

export interface VideoStyleDefinition {
  id: VideoStyleId;
  name: string;
  tagBn: string;
  tags: string[];
  status: 'ready' | 'soon';
  palettes: StylePalette[];
  templates: string[];
}

export const KINETIC_PALETTES: StylePalette[] = [
  {
    id: 'midnight-red',
    name: 'Midnight Red',
    bg: ['#0b0b10', '#16161d'],
    text: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#FF4D4D',
    accent2: '#F59E0B',
    card: '#1d1e28',
  },
  {
    id: 'gold-night',
    name: 'Gold Night',
    bg: ['#09090b', '#18181b'],
    text: '#FAFAFA',
    muted: '#A1A1AA',
    accent: '#F5C451',
    accent2: '#60A5FA',
    card: '#1c1d24',
  },
  {
    id: 'ocean',
    name: 'Ocean',
    bg: ['#071a2b', '#0c2a44'],
    text: '#F0F9FF',
    muted: '#93C5FD',
    accent: '#38BDF8',
    accent2: '#F5C451',
    card: '#103454',
  },
  {
    id: 'paper',
    name: 'Paper',
    bg: ['#F6F1E7', '#EFE6D5'],
    text: '#1C1917',
    muted: '#57534E',
    accent: '#C2410C',
    accent2: '#0F766E',
    card: '#FFFFFF',
  },
];

export const INFOGRAPHIC_PALETTES: StylePalette[] = [
  {
    id: 'cream-pro',
    name: 'Cream Pro',
    bg: ['#F4EFE6', '#EADFCB'],
    text: '#1E293B',
    muted: '#64748B',
    accent: '#D1495B',
    accent2: '#2B7A78',
    card: '#FFFFFF',
  },
  {
    id: 'clean-blue',
    name: 'Clean Blue',
    bg: ['#F1F6FF', '#DCE9FF'],
    text: '#0F172A',
    muted: '#475569',
    accent: '#2563EB',
    accent2: '#0EA5E9',
    card: '#FFFFFF',
  },
  {
    id: 'dark-slate',
    name: 'Dark Slate',
    bg: ['#0f172a', '#1e293b'],
    text: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#F5C451',
    accent2: '#38BDF8',
    card: '#273549',
  },
  {
    id: 'mint',
    name: 'Mint',
    bg: ['#ECFDF5', '#D1FAE5'],
    text: '#064E3B',
    muted: '#3B7A66',
    accent: '#059669',
    accent2: '#0D9488',
    card: '#FFFFFF',
  },
];

export const LINE_ART_PALETTES: StylePalette[] = [
  {
    id: 'parchment',
    name: 'Parchment',
    bg: ['#F7F1E3', '#ECE2CC'],
    text: '#1F2421',
    muted: '#6B6E68',
    accent: '#B85D3B',
    accent2: '#2F6F5E',
    card: '#FFFDF7',
  },
  {
    id: 'moon-night',
    name: 'Moon Night',
    bg: ['#0D1321', '#162033'],
    text: '#F4F1EA',
    muted: '#94A3B8',
    accent: '#F5C451',
    accent2: '#7DD3FC',
    card: '#192438',
  },
  {
    id: 'sage',
    name: 'Sage',
    bg: ['#EEF3EC', '#DCE7D9'],
    text: '#1A2E22',
    muted: '#556B5D',
    accent: '#2D6A4F',
    accent2: '#B07D4F',
    card: '#F9FCF8',
  },
  {
    id: 'blush',
    name: 'Blush',
    bg: ['#FAF0EE', '#F1DFDC'],
    text: '#2B1D20',
    muted: '#785E63',
    accent: '#C85A6A',
    accent2: '#6D597A',
    card: '#FFF9F8',
  },
];

export const WHITEBOARD_PALETTES: StylePalette[] = [
  {
    id: 'classic',
    name: 'Classic',
    bg: ['#FFFFFF', '#F3F4F6'],
    text: '#111827',
    muted: '#6B7280',
    accent: '#DC2626',
    accent2: '#2563EB',
    card: '#FFFFFF',
  },
  {
    id: 'chalkboard',
    name: 'Chalkboard',
    bg: ['#16241F', '#1E3029'],
    text: '#F8FAFC',
    muted: '#A7C4B5',
    accent: '#FBBF24',
    accent2: '#34D399',
    card: '#21352E',
  },
  {
    id: 'warm-paper',
    name: 'Warm Paper',
    bg: ['#FDF8EE', '#F3E9D4'],
    text: '#1C1917',
    muted: '#78716C',
    accent: '#EA580C',
    accent2: '#0D9488',
    card: '#FFFDF8',
  },
];

export const SCREENCAST_PALETTES: StylePalette[] = [
  {
    id: 'midnight-ui',
    name: 'Midnight UI',
    bg: ['#09090B', '#141620'],
    text: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#60A5FA',
    accent2: '#F5C451',
    card: '#181A24',
  },
  {
    id: 'clean-light',
    name: 'Clean Light',
    bg: ['#F8FAFC', '#E2E8F0'],
    text: '#0F172A',
    muted: '#64748B',
    accent: '#2563EB',
    accent2: '#0EA5E9',
    card: '#FFFFFF',
  },
  {
    id: 'neon-dev',
    name: 'Neon Dev',
    bg: ['#070B14', '#101729'],
    text: '#E2E8F0',
    muted: '#94A3B8',
    accent: '#22D3EE',
    accent2: '#A855F7',
    card: '#131C31',
  },
  {
    id: 'warm-product',
    name: 'Warm',
    bg: ['#1A1412', '#281E1A'],
    text: '#FAF5F0',
    muted: '#B8A99A',
    accent: '#F97316',
    accent2: '#FBBF24',
    card: '#2E221D',
  },
];

export const CHARACTER_2D_PALETTES: StylePalette[] = [
  {
    id: 'sunset-bazaar',
    name: 'Sunset Bazaar',
    bg: ['#F9A86A', '#FDE1A9'],
    sky: '#F9A86A',
    ground: '#C78652',
    text: '#1E1B18',
    muted: '#6B4F3B',
    accent: '#D94E41',
    accent2: '#2A7B76',
    card: '#FFF8ED',
    outline: false,
  },
  {
    id: 'cream-storybook',
    name: 'Cream Storybook',
    bg: ['#F7EFE2', '#E8DBC5'],
    sky: '#F7EFE2',
    ground: '#D5BFA0',
    text: '#1C1917',
    muted: '#57534E',
    accent: '#C2410C',
    accent2: '#0F766E',
    card: '#FFFDF9',
    outline: true,
  },
  {
    id: 'night-story',
    name: 'Night Story',
    bg: ['#11182C', '#1D2947'],
    sky: '#11182C',
    ground: '#26324D',
    text: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#F5C451',
    accent2: '#38BDF8',
    card: '#1D2842',
    outline: false,
  },
  {
    id: 'fresh-day',
    name: 'Fresh Day',
    bg: ['#BAE6FD', '#E0F2FE'],
    sky: '#BAE6FD',
    ground: '#86B87A',
    text: '#0F172A',
    muted: '#475569',
    accent: '#EA580C',
    accent2: '#2563EB',
    card: '#FFFFFF',
    outline: false,
  },
];

export const VIDEO_STYLES: VideoStyleDefinition[] = [
  {
    id: 'director',
    name: 'AI Director',
    tagBn: 'একটি ভিডিওতে সব স্টাইলের সেরা সমন্বয়',
    tags: ['Director', 'Mixed'],
    status: 'ready',
    palettes: [],
    templates: [],
  },
  {
    id: 'auto',
    name: 'Auto',
    tagBn: 'টপিক দেখে AI নিজেই স্টাইল বাছবে',
    tags: ['AI Pick', 'Smart'],
    status: 'ready',
    palettes: [],
    templates: [],
  },
  {
    id: 'kinetic-typography',
    name: 'Kinetic Typography',
    tagBn: 'লেখা নেচে ওঠে — মোটিভেশন, কোট, টিপস',
    tags: ['Bold Text', 'Motion'],
    status: 'ready',
    palettes: KINETIC_PALETTES,
    templates: ['hook', 'statement', 'list', 'quote', 'emphasis', 'cta'],
  },
  {
    id: 'animated-infographic',
    name: 'Animated Infographic',
    tagBn: 'তথ্য, তুলনা ও চার্ট অ্যানিমেশনে',
    tags: ['Data', 'Charts'],
    status: 'ready',
    palettes: INFOGRAPHIC_PALETTES,
    templates: ['title', 'stat', 'compare', 'bars', 'steps', 'takeaway'],
  },
  {
    id: 'line-art',
    name: 'Line Art',
    tagBn: 'সরল রেখার শান্ত আঁকা',
    tags: ['Minimal', 'Calm'],
    status: 'ready',
    palettes: LINE_ART_PALETTES,
    templates: ['title', 'scene', 'quote', 'list', 'question', 'closing'],
  },
  {
    id: 'whiteboard',
    name: 'Whiteboard',
    tagBn: 'হাত দিয়ে আঁকার মতো করে বোঝানো',
    tags: ['Sketch', 'Explainer'],
    status: 'ready',
    palettes: WHITEBOARD_PALETTES,
    templates: ['title', 'point', 'diagram', 'list', 'compare', 'summary'],
  },
  {
    id: 'screencast',
    name: 'Screencast / App Demo',
    tagBn: 'অ্যাপ বা ওয়েবসাইট দেখানো',
    tags: ['UI Demo', 'Product'],
    status: 'ready',
    palettes: SCREENCAST_PALETTES,
    templates: ['intro', 'phone', 'browser', 'feature', 'steps', 'tools', 'cta'],
  },
  {
    id: '2d-character',
    name: '2D Character Animation',
    tagBn: 'আঁকা চরিত্রের গল্প',
    tags: ['Story', 'Character'],
    status: 'ready',
    palettes: CHARACTER_2D_PALETTES,
    templates: ['establishing', 'dialogue', 'monologue', 'thought', 'reaction', 'walk', 'crowd'],
  },
  {
    id: 'documentary',
    name: 'Documentary',
    tagBn: 'ম্যাপ, ইতিহাস ও খবর',
    tags: ['History', 'News'],
    status: 'soon',
    palettes: [],
    templates: [],
  },
];

export const READY_VIDEO_STYLE_IDS: ReadyVideoStyleId[] = VIDEO_STYLES.filter(
  (s): s is VideoStyleDefinition & { id: ReadyVideoStyleId } =>
    s.id !== 'auto' && s.id !== 'director' && s.status === 'ready'
).map((s) => s.id);

export function isValidStyleId(val: unknown): val is VideoStyleId {
  return (
    typeof val === 'string' &&
    VIDEO_STYLES.some((s) => s.id === val)
  );
}

export function isReadyConcreteStyleId(val: unknown): val is ReadyVideoStyleId {
  return (
    typeof val === 'string' &&
    READY_VIDEO_STYLE_IDS.includes(val as ReadyVideoStyleId)
  );
}

export function getStyleById(styleId?: string | null): VideoStyleDefinition {
  const found = VIDEO_STYLES.find((s) => s.id === styleId);
  return found ?? VIDEO_STYLES[0];
}

export function getPaletteForStyle(
  styleId: VideoStyleId | string | undefined,
  paletteId?: string | null
): StylePalette {
  const style = getStyleById(styleId);
  const pool =
    style.palettes.length > 0
      ? style.palettes
      : KINETIC_PALETTES;
  if (paletteId) {
    const match = pool.find((p) => p.id === paletteId);
    if (match) return match;
  }
  return pool[0];
}

export function getPaceMultiplier(pace?: VideoPace | string | null): number {
  switch (pace) {
    case 'calm':
      return 1.25;
    case 'fast':
      return 0.8;
    case 'normal':
    default:
      return 1;
  }
}
