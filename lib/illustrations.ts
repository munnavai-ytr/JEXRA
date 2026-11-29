export interface IllustrationStroke {
  d: string;
  w?: number;
}

export interface IllustrationDef {
  name: string;
  strokes: IllustrationStroke[];
}

export const ILLUSTRATIONS: IllustrationDef[] = [
  {
    name: 'window-moon',
    strokes: [
      { d: 'M20 86 V42 A30 30 0 0 1 80 42 V86 Z', w: 2.8 },
      { d: 'M14 86 H86', w: 2.8 },
      { d: 'M50 12 V86', w: 1.8 },
      { d: 'M20 52 H80', w: 1.8 },
      { d: 'M64 26 A10 10 0 1 0 74 38 A8 8 0 1 1 64 26 Z', w: 2.2 },
    ],
  },
  {
    name: 'lamp',
    strokes: [
      { d: 'M32 48 L40 20 H60 L68 48 Z', w: 2.8 },
      { d: 'M50 48 V78', w: 2.6 },
      { d: 'M34 78 H66', w: 2.8 },
      { d: 'M57 48 V57', w: 1.8 },
      { d: 'M30 84 H70', w: 2.2 },
    ],
  },
  {
    name: 'lock',
    strokes: [
      { d: 'M24 44 H76 V84 H24 Z', w: 2.8 },
      { d: 'M34 44 V32 A16 16 0 0 1 66 32 V44', w: 2.8 },
      { d: 'M50 56 A5 5 0 1 0 50.1 56 Z', w: 2.2 },
      { d: 'M50 66 V75', w: 2.4 },
    ],
  },
  {
    name: 'key',
    strokes: [
      { d: 'M32 34 A16 16 0 1 0 32.1 34 Z', w: 2.8 },
      { d: 'M32 44 A6 6 0 1 0 32.1 44 Z', w: 2 },
      { d: 'M48 50 H86 V62', w: 2.8 },
      { d: 'M72 50 V60', w: 2.6 },
    ],
  },
  {
    name: 'door',
    strokes: [
      { d: 'M24 88 V16 H76 V88', w: 2.8 },
      { d: 'M16 88 H84', w: 2.8 },
      { d: 'M32 88 V24 H64 L48 80 V88', w: 2.2 },
      { d: 'M65 53 A2.5 2.5 0 1 0 65.1 53 Z', w: 2.4 },
    ],
  },
  {
    name: 'book-open',
    strokes: [
      { d: 'M50 28 C38 22 22 22 12 26 V76 C22 72 38 72 50 78 C62 72 78 72 88 76 V26 C78 22 62 22 50 28 Z', w: 2.8 },
      { d: 'M50 28 V78', w: 2.4 },
      { d: 'M22 40 H40 M22 52 H40 M60 40 H78 M60 52 H78', w: 1.9 },
    ],
  },
  {
    name: 'hourglass',
    strokes: [
      { d: 'M26 16 H74 M26 84 H74', w: 2.8 },
      { d: 'M32 16 V28 C32 42 50 46 50 50 C50 54 32 58 32 72 V84', w: 2.6 },
      { d: 'M68 16 V28 C68 42 50 46 50 50 C50 54 68 58 68 72 V84', w: 2.6 },
      { d: 'M38 78 L50 66 L62 78 Z', w: 2 },
    ],
  },
  {
    name: 'sprout',
    strokes: [
      { d: 'M24 84 Q50 80 76 84', w: 2.6 },
      { d: 'M50 82 V40', w: 2.8 },
      { d: 'M50 56 C32 56 22 44 26 28 C42 28 50 38 50 56 Z', w: 2.6 },
      { d: 'M50 46 C50 30 60 20 76 22 C76 38 66 46 50 46 Z', w: 2.6 },
    ],
  },
  {
    name: 'tree',
    strokes: [
      { d: 'M50 86 V48', w: 3 },
      { d: 'M50 64 L38 54 M50 58 L62 50', w: 2.2 },
      { d: 'M50 14 C30 14 20 30 24 46 C18 54 24 68 38 68 H62 C76 68 82 54 76 46 C80 30 70 14 50 14 Z', w: 2.8 },
      { d: 'M32 86 H68', w: 2.4 },
    ],
  },
  {
    name: 'sun',
    strokes: [
      { d: 'M50 32 A18 18 0 1 0 50.1 32 Z', w: 2.8 },
      { d: 'M50 12 V22 M50 78 V88 M12 50 H22 M78 50 H88', w: 2.6 },
      { d: 'M23 23 L30 30 M70 70 L77 77 M77 23 L70 30 M30 70 L23 77', w: 2.6 },
    ],
  },
  {
    name: 'mountain',
    strokes: [
      { d: 'M12 80 L40 28 L64 80 Z', w: 2.8 },
      { d: 'M50 80 L68 42 L88 80 Z', w: 2.6 },
      { d: 'M31 44 L38 50 L44 45 L49 49', w: 2 },
      { d: 'M72 18 A6 6 0 1 0 72.1 18 Z', w: 2.2 },
    ],
  },
  {
    name: 'road',
    strokes: [
      { d: 'M14 86 L40 16 M86 86 L60 16', w: 2.8 },
      { d: 'M50 22 V32 M50 42 V54 M50 66 V82', w: 2.4 },
      { d: 'M18 16 H82', w: 1.8 },
    ],
  },
  {
    name: 'compass',
    strokes: [
      { d: 'M50 14 A36 36 0 1 0 50.1 14 Z', w: 2.8 },
      { d: 'M64 36 L55 55 L36 64 L45 45 Z', w: 2.6 },
      { d: 'M50 14 V20 M50 80 V86 M14 50 H20 M80 50 H86', w: 2 },
      { d: 'M50 48 A2 2 0 1 0 50.1 48 Z', w: 2 },
    ],
  },
  {
    name: 'brain',
    strokes: [
      { d: 'M50 24 C36 20 22 28 22 42 C16 48 18 62 28 66 C28 76 40 82 50 76', w: 2.8 },
      { d: 'M50 24 C64 20 78 28 78 42 C84 48 82 62 72 66 C72 76 60 82 50 76', w: 2.8 },
      { d: 'M50 24 V78', w: 2.2 },
      { d: 'M34 38 Q42 44 34 52 M66 38 Q58 44 66 52 M36 62 Q44 58 44 66 M64 62 Q56 58 56 66', w: 2 },
    ],
  },
  {
    name: 'bulb',
    strokes: [
      { d: 'M50 16 A22 22 0 0 0 35 55 C38 59 40 64 40 68 H60 C60 64 62 59 65 55 A22 22 0 0 0 50 16 Z', w: 2.8 },
      { d: 'M42 75 H58 M44 82 H56', w: 2.6 },
      { d: 'M44 46 L50 38 L56 46 M50 38 V60', w: 2 },
    ],
  },
  {
    name: 'heart',
    strokes: [
      { d: 'M50 82 C26 66 16 52 16 36 A18 18 0 0 1 50 28 A18 18 0 0 1 84 36 C84 52 74 66 50 82 Z', w: 2.8 },
      { d: 'M28 36 A8 8 0 0 1 36 28', w: 1.9 },
    ],
  },
  {
    name: 'scale',
    strokes: [
      { d: 'M50 18 V82 M32 82 H68', w: 2.8 },
      { d: 'M20 30 H80', w: 2.8 },
      { d: 'M24 30 L16 54 H32 Z M76 30 L68 54 H84 Z', w: 2.3 },
      { d: 'M14 54 A10 10 0 0 0 34 54 M66 54 A10 10 0 0 0 86 54', w: 2.4 },
    ],
  },
  {
    name: 'ladder',
    strokes: [
      { d: 'M32 86 L40 14 M60 86 L68 14', w: 2.8 },
      { d: 'M38 28 H66 M36 44 H64 M34 60 H62 M33 74 H61', w: 2.5 },
    ],
  },
  {
    name: 'flag',
    strokes: [
      { d: 'M26 86 V16', w: 2.8 },
      { d: 'M26 20 Q46 14 56 22 Q68 28 82 20 V50 Q68 58 56 52 Q46 44 26 50', w: 2.8 },
      { d: 'M18 86 H36', w: 2.6 },
    ],
  },
  {
    name: 'house',
    strokes: [
      { d: 'M14 48 L50 18 L86 48', w: 2.8 },
      { d: 'M24 44 V84 H76 V44', w: 2.8 },
      { d: 'M42 84 V58 H58 V84', w: 2.4 },
      { d: 'M64 29 V18 H72 V36', w: 2.2 },
    ],
  },
  {
    name: 'laptop',
    strokes: [
      { d: 'M20 24 H80 V66 H20 Z', w: 2.8 },
      { d: 'M12 66 H88 L82 78 H18 Z', w: 2.8 },
      { d: 'M34 40 H66 M34 50 H54', w: 2 },
    ],
  },
  {
    name: 'chat',
    strokes: [
      { d: 'M18 22 H82 V64 H44 L26 78 V64 H18 Z', w: 2.8 },
      { d: 'M34 43 A2.5 2.5 0 1 0 34.1 43 Z M50 43 A2.5 2.5 0 1 0 50.1 43 Z M66 43 A2.5 2.5 0 1 0 66.1 43 Z', w: 2.4 },
    ],
  },
  {
    name: 'magnifier',
    strokes: [
      { d: 'M42 18 A24 24 0 1 0 42.1 18 Z', w: 2.8 },
      { d: 'M60 60 L84 84', w: 3.4 },
      { d: 'M32 34 A12 12 0 0 1 46 28', w: 2 },
    ],
  },
  {
    name: 'gear',
    strokes: [
      { d: 'M50 36 A14 14 0 1 0 50.1 36 Z', w: 2.8 },
      { d: 'M44 14 H56 L58 24 A26 26 0 0 1 66 28 L74 22 L82 30 L76 38 A26 26 0 0 1 78 46 L86 48 V56 L78 58 A26 26 0 0 1 74 66 L80 74 L72 82 L64 76 A26 26 0 0 1 56 78 L54 86 H46 L44 78 A26 26 0 0 1 36 74 L28 80 L20 72 L26 64 A26 26 0 0 1 22 56 L14 54 V46 L22 44 A26 26 0 0 1 26 36 L20 28 L28 20 L36 26 A26 26 0 0 1 44 22 Z', w: 2.4 },
    ],
  },
  {
    name: 'shield',
    strokes: [
      { d: 'M50 14 L82 24 V48 C82 68 68 80 50 88 C32 80 18 68 18 48 V24 Z', w: 2.8 },
      { d: 'M36 50 L46 60 L66 38', w: 2.6 },
    ],
  },
  {
    name: 'clock',
    strokes: [
      { d: 'M50 14 A36 36 0 1 0 50.1 14 Z', w: 2.8 },
      { d: 'M50 28 V50 L66 60', w: 2.8 },
      { d: 'M50 20 V24 M50 76 V80 M20 50 H24 M76 50 H80', w: 2 },
    ],
  },
  {
    name: 'calendar',
    strokes: [
      { d: 'M18 26 H82 V84 H18 Z', w: 2.8 },
      { d: 'M18 42 H82', w: 2.4 },
      { d: 'M34 16 V30 M66 16 V30', w: 2.8 },
      { d: 'M32 56 H42 M58 56 H68 M32 70 H42 M58 70 H68', w: 2.4 },
    ],
  },
  {
    name: 'coins',
    strokes: [
      { d: 'M20 34 A20 8 0 1 0 60 34 A20 8 0 1 0 20 34 Z', w: 2.6 },
      { d: 'M20 34 V66 A20 8 0 0 0 60 66 V34', w: 2.6 },
      { d: 'M20 50 A20 8 0 0 0 60 50', w: 2.2 },
      { d: 'M62 48 A14 6 0 1 0 88 48 A14 6 0 1 0 62 48 Z', w: 2.4 },
      { d: 'M62 48 V72 A14 6 0 0 0 88 72 V48', w: 2.4 },
    ],
  },
  {
    name: 'trophy',
    strokes: [
      { d: 'M28 18 H72 V40 A22 22 0 0 1 28 40 Z', w: 2.8 },
      { d: 'M28 24 H16 V36 A12 12 0 0 0 28 46 M72 24 H84 V36 A12 12 0 0 1 72 46', w: 2.4 },
      { d: 'M50 62 V78 M34 78 H66 M30 86 H70', w: 2.8 },
    ],
  },
  {
    name: 'ear',
    strokes: [
      { d: 'M30 42 A20 20 0 0 1 70 42 C70 56 60 64 58 72 A10 10 0 0 1 38 72', w: 2.8 },
      { d: 'M42 42 A8 8 0 0 1 58 42 C58 50 50 54 48 60', w: 2.4 },
    ],
  },
  {
    name: 'mic',
    strokes: [
      { d: 'M40 16 H60 A10 10 0 0 1 60 56 H40 A10 10 0 0 1 40 16 Z', w: 2.8 },
      { d: 'M28 44 A22 22 0 0 0 72 44', w: 2.8 },
      { d: 'M50 66 V84 M34 84 H66', w: 2.8 },
    ],
  },
  {
    name: 'question',
    strokes: [
      { d: 'M50 14 A36 36 0 1 0 50.1 14 Z', w: 2.6 },
      { d: 'M38 38 A12 12 0 0 1 62 38 C62 46 50 48 50 58', w: 2.8 },
      { d: 'M50 70 A2.5 2.5 0 1 0 50.1 70 Z', w: 2.8 },
    ],
  },
  {
    name: 'check',
    strokes: [
      { d: 'M50 14 A36 36 0 1 0 50.1 14 Z', w: 2.6 },
      { d: 'M32 52 L45 65 L70 36', w: 3 },
    ],
  },
  {
    name: 'rocket',
    strokes: [
      { d: 'M50 14 C64 26 68 44 64 66 H36 C32 44 36 26 50 14 Z', w: 2.8 },
      { d: 'M36 52 L22 68 H36 M64 52 L78 68 H64', w: 2.5 },
      { d: 'M50 34 A6 6 0 1 0 50.1 34 Z', w: 2.4 },
      { d: 'M44 66 L50 86 L56 66', w: 2.4 },
    ],
  },
  {
    name: 'lantern',
    strokes: [
      { d: 'M50 10 V20 M38 20 H62', w: 2.6 },
      { d: 'M34 32 H66 L62 72 H38 Z', w: 2.8 },
      { d: 'M38 20 L34 32 M62 20 L66 32 M34 78 H66', w: 2.4 },
      { d: 'M50 42 C45 50 46 58 50 60 C54 58 55 50 50 42 Z', w: 2.2 },
    ],
  },
  {
    name: 'prayer-mat',
    strokes: [
      { d: 'M28 16 H72 V80 H28 Z', w: 2.8 },
      { d: 'M28 80 V88 M38 80 V88 M50 80 V88 M62 80 V88 M72 80 V88', w: 2 },
      { d: 'M38 68 V42 A12 12 0 0 1 62 42 V68 Z', w: 2.3 },
    ],
  },
  {
    name: 'crescent',
    strokes: [
      { d: 'M60 18 A32 32 0 1 0 78 72 A26 26 0 1 1 60 18 Z', w: 2.8 },
      { d: 'M68 26 L71 33 L78 34 L73 39 L74 46 L68 42 L62 46 L63 39 L58 34 L65 33 Z', w: 2.2 },
    ],
  },
  {
    name: 'path-fork',
    strokes: [
      { d: 'M50 86 V52', w: 3 },
      { d: 'M50 52 L28 24 M50 52 L72 24', w: 2.8 },
      { d: 'M20 32 L28 22 L38 28 M62 28 L72 22 L80 32', w: 2.6 },
    ],
  },
];

export const ILLUSTRATION_NAMES: string[] = ILLUSTRATIONS.map((item) => item.name);

const ILLUSTRATION_MAP = new Map<string, IllustrationDef>(
  ILLUSTRATIONS.map((item) => [item.name, item])
);

const ILLUSTRATION_ALIASES: Record<string, string> = {
  moon: 'crescent',
  window: 'window-moon',
  night: 'window-moon',
  light: 'lamp',
  study: 'book-open',
  book: 'book-open',
  read: 'book-open',
  time: 'hourglass',
  growth: 'sprout',
  plant: 'sprout',
  nature: 'tree',
  morning: 'sun',
  goal: 'flag',
  target: 'compass',
  idea: 'bulb',
  mind: 'brain',
  think: 'brain',
  love: 'heart',
  balance: 'scale',
  justice: 'scale',
  step: 'ladder',
  climb: 'ladder',
  home: 'house',
  computer: 'laptop',
  app: 'laptop',
  talk: 'chat',
  search: 'magnifier',
  find: 'magnifier',
  work: 'gear',
  protect: 'shield',
  safe: 'shield',
  money: 'coins',
  win: 'trophy',
  success: 'trophy',
  listen: 'ear',
  voice: 'mic',
  speak: 'mic',
  ask: 'question',
  why: 'question',
  done: 'check',
  fast: 'rocket',
  launch: 'rocket',
  ramadan: 'lantern',
  prayer: 'prayer-mat',
  salah: 'prayer-mat',
  choice: 'path-fork',
  decision: 'path-fork',
};

export function matchIllustrationName(raw?: unknown): string {
  if (typeof raw !== 'string') return 'bulb';
  const clean = raw.trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!clean) return 'bulb';
  if (ILLUSTRATION_MAP.has(clean)) return clean;
  if (ILLUSTRATION_ALIASES[clean]) return ILLUSTRATION_ALIASES[clean];
  for (const name of ILLUSTRATION_NAMES) {
    if (clean.includes(name) || name.includes(clean)) {
      return name;
    }
  }
  for (const [alias, target] of Object.entries(ILLUSTRATION_ALIASES)) {
    if (clean.includes(alias)) return target;
  }
  return 'bulb';
}

export function getIllustration(name?: string): IllustrationDef {
  const matched = matchIllustrationName(name);
  return ILLUSTRATION_MAP.get(matched) ?? ILLUSTRATIONS[14];
}
