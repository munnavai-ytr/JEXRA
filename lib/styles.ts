export type VideoStyleId =
  | 'auto'
  | 'kinetic-typography'
  | 'animated-infographic'
  | 'whiteboard'
  | 'line-art'
  | '2d-character'
  | 'screencast'
  | 'documentary';

export type ReadyVideoStyleId = 'kinetic-typography' | 'animated-infographic';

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

export const VIDEO_STYLES: VideoStyleDefinition[] = [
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
    id: 'whiteboard',
    name: 'Whiteboard',
    tagBn: 'হাত দিয়ে আঁকার মতো করে বোঝানো',
    tags: ['Sketch', 'Explainer'],
    status: 'soon',
    palettes: [],
    templates: [],
  },
  {
    id: 'line-art',
    name: 'Line Art',
    tagBn: 'সরল রেখার শান্ত আঁকা',
    tags: ['Minimal', 'Calm'],
    status: 'soon',
    palettes: [],
    templates: [],
  },
  {
    id: '2d-character',
    name: '2D Character Animation',
    tagBn: 'আঁকা চরিত্রের গল্প',
    tags: ['Story', 'Character'],
    status: 'soon',
    palettes: [],
    templates: [],
  },
  {
    id: 'screencast',
    name: 'Screencast / App Demo',
    tagBn: 'অ্যাপ বা ওয়েবসাইট দেখানো',
    tags: ['UI Demo', 'Product'],
    status: 'soon',
    palettes: [],
    templates: [],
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

export const READY_VIDEO_STYLE_IDS: ReadyVideoStyleId[] = [
  'kinetic-typography',
  'animated-infographic',
];

export function isValidStyleId(val: unknown): val is VideoStyleId {
  return (
    typeof val === 'string' &&
    VIDEO_STYLES.some((s) => s.id === val)
  );
}

export function isReadyConcreteStyleId(val: unknown): val is ReadyVideoStyleId {
  return val === 'kinetic-typography' || val === 'animated-infographic';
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
      : styleId === 'animated-infographic'
        ? INFOGRAPHIC_PALETTES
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
