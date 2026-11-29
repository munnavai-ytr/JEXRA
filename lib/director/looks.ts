import { getPaletteForStyle, ReadyVideoStyleId, StylePalette } from '@/lib/styles';

export type DirectorLookId = 'midnight' | 'warm-paper' | 'fresh-day' | 'bold';

export type DirectorKitShortName =
  | 'kinetic'
  | 'infographic'
  | 'lineart'
  | 'whiteboard'
  | 'screencast'
  | 'character';

export interface DirectorLook {
  id: DirectorLookId;
  label: string;
  mood: string;
  kitPaletteIds: Record<DirectorKitShortName, string>;
  customPalette: {
    bg: [string, string];
    text: string;
    muted: string;
    accent: string;
    accent2: string;
    card: string;
  };
}

const STYLE_TO_KIT: Record<ReadyVideoStyleId, DirectorKitShortName> = {
  'kinetic-typography': 'kinetic',
  'animated-infographic': 'infographic',
  'line-art': 'lineart',
  whiteboard: 'whiteboard',
  screencast: 'screencast',
  '2d-character': 'character',
};

const KIT_TO_STYLE: Record<DirectorKitShortName, ReadyVideoStyleId> = {
  kinetic: 'kinetic-typography',
  infographic: 'animated-infographic',
  lineart: 'line-art',
  whiteboard: 'whiteboard',
  screencast: 'screencast',
  character: '2d-character',
};

function makeCustomPalette(kineticPaletteId: string) {
  const p = getPaletteForStyle('kinetic-typography', kineticPaletteId);
  return {
    bg: [p.bg[0], p.bg[1] ?? p.bg[0]] as [string, string],
    text: p.text,
    muted: p.muted,
    accent: p.accent,
    accent2: p.accent2,
    card: p.card,
  };
}

export const DIRECTOR_LOOKS: Record<DirectorLookId, DirectorLook> = {
  midnight: {
    id: 'midnight',
    label: 'Midnight',
    mood: 'Deep dark night, warm gold & cool blue highlights — tech, focus, finance, reflection',
    kitPaletteIds: {
      kinetic: 'gold-night',
      infographic: 'dark-slate',
      lineart: 'moon-night',
      whiteboard: 'chalkboard',
      screencast: 'midnight-ui',
      character: 'night-story',
    },
    customPalette: makeCustomPalette('gold-night'),
  },
  'warm-paper': {
    id: 'warm-paper',
    label: 'Warm Paper',
    mood: 'Cream parchment, ink text, terracotta & teal — essays, Islam, history, mindful advice',
    kitPaletteIds: {
      kinetic: 'paper',
      infographic: 'cream-pro',
      lineart: 'parchment',
      whiteboard: 'warm-paper',
      screencast: 'warm-product',
      character: 'cream-storybook',
    },
    customPalette: makeCustomPalette('paper'),
  },
  'fresh-day': {
    id: 'fresh-day',
    label: 'Fresh Day',
    mood: 'Crisp daylight whites, sage & clean blue — study, productivity, SaaS, tutorials',
    kitPaletteIds: {
      kinetic: 'paper',
      infographic: 'clean-blue',
      lineart: 'sage',
      whiteboard: 'classic',
      screencast: 'clean-light',
      character: 'fresh-day',
    },
    customPalette: makeCustomPalette('paper'),
  },
  bold: {
    id: 'bold',
    label: 'Bold',
    mood: 'High-contrast dark stage with electric red/amber/cyan — urgent hooks, debate, motivation',
    kitPaletteIds: {
      kinetic: 'midnight-red',
      infographic: 'dark-slate',
      lineart: 'moon-night',
      whiteboard: 'chalkboard',
      screencast: 'neon-dev',
      character: 'sunset-bazaar',
    },
    customPalette: makeCustomPalette('midnight-red'),
  },
};

export const DIRECTOR_LOOK_IDS: DirectorLookId[] = [
  'midnight',
  'warm-paper',
  'fresh-day',
  'bold',
];

export function resolveLookId(raw?: unknown): DirectorLookId {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase() as DirectorLookId;
    if (clean in DIRECTOR_LOOKS) return clean;
  }
  return 'midnight';
}

export function getLook(raw?: unknown): DirectorLook {
  return DIRECTOR_LOOKS[resolveLookId(raw)];
}

export function paletteForKit(
  lookId: DirectorLookId,
  kitOrStyle: DirectorKitShortName | ReadyVideoStyleId
): StylePalette {
  const look = getLook(lookId);
  const shortKit: DirectorKitShortName =
    kitOrStyle in KIT_TO_STYLE
      ? (kitOrStyle as DirectorKitShortName)
      : STYLE_TO_KIT[kitOrStyle as ReadyVideoStyleId] ?? 'kinetic';
  const styleId = KIT_TO_STYLE[shortKit];
  const paletteId = look.kitPaletteIds[shortKit];
  return getPaletteForStyle(styleId, paletteId);
}

export function looksForPrompt(): string {
  return DIRECTOR_LOOK_IDS.map((id) => `${id}: ${DIRECTOR_LOOKS[id].mood}`).join('\n');
}
