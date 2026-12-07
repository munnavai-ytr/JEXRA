import { SceneKind } from './types';

export const BUILTIN_ICONS = [
  'ear',
  'mic',
  'play',
  'star',
  'check',
  'cross',
  'bulb',
  'clock',
  'book',
  'heart',
  'lock',
  'moon',
  'chart',
  'user',
  'phone',
  'globe',
  'arrow',
  'target',
  'trophy',
  'fire',
  'sparkles',
  'warning',
  'question',
  'coin',
  'camera',
] as const;

export type BuiltinIconName = (typeof BUILTIN_ICONS)[number];

export interface IconPickResult {
  name: BuiltinIconName | null;
  confidence: number;
}

export interface PickIconOptions {
  lang?: string;
  kind?: SceneKind;
  recentIcons?: string[];
}

interface ConceptRule {
  icon: BuiltinIconName;
  keywords: string[];
}

function normalizeMatchText(s: string): string {
  return s
    .normalize('NFC')
    .replace(/\u09AF\u09BC/g, '\u09DF')
    .replace(/\u09AC\u09BC/g, '\u09F0')
    .toLowerCase();
}

const CONCEPT_RULES: ConceptRule[] = [
  {
    icon: 'camera',
    keywords: [
      'camera', 'photo', 'lens', 'shoot', 'selfie', 'portrait', 'aperture', 'shutter',
      'megapixel', 'mp', 'dslr', 'mirrorless', 'zoom lens', 'sensor', 'frame rate',
      'ক্যামেরা', 'ছবি', 'ফটো', 'লেন্স', 'শুট', 'মেগাপিক্সেল', 'ফটোগ্রাফি', 'ভিডিও কোয়ালিটি',
    ],
  },
  {
    icon: 'coin',
    keywords: [
      'money', 'cash', 'income', 'revenue', 'profit', 'salary', 'price', 'cost', 'budget',
      'invest', 'dollar', 'earn', 'pay', 'finance', 'wealth', 'taka', 'bdt', 'rupee',
      'savings', 'bank', 'loan', 'emi', 'tax', 'worth', 'expensive', 'cheap',
      'টাকা', 'টাকার', 'অর্থ', 'আয়', 'লাভ', 'দাম', 'মূল্য', 'বাজেট', 'খরচ', 'বেতন',
      'হাজার', 'লাখ', 'কোটি', 'সঞ্চয়', 'ব্যাংক', 'ঋণ', 'কিস্তি',
    ],
  },
  {
    icon: 'phone',
    keywords: [
      'phone', 'smartphone', 'mobile', 'app', 'device', 'screen', 'tap', 'swipe',
      'android', 'ios', 'iphone', 'samsung', 'pixel', 'call', 'whatsapp', 'display',
      'battery', 'charger', 'ফোন', 'স্মার্টফোন', 'মোবাইল', 'অ্যাপ', 'স্ক্রিন',
      'ডিসপ্লে', 'ব্যাটারি', 'চার্জিং', 'কল', 'মেসেজ',
    ],
  },
  {
    icon: 'clock',
    keywords: [
      'time', 'hour', 'minute', 'second', 'schedule', 'daily', 'morning', 'deadline',
      'wait', 'delay', 'week', 'month', 'year', 'today', 'tomorrow', 'timer',
      'সময়', 'ঘণ্টা', 'মিনিট', 'প্রতিদিন', 'সকাল', 'সপ্তাহ', 'মাস', 'বছর', 'আজ', 'অপেক্ষা',
    ],
  },
  {
    icon: 'fire',
    keywords: [
      'speed', 'fast', 'quick', 'instant', 'turbo', 'rapid', 'viral', 'trend', 'hot',
      'energy', 'power', 'boost', 'hook', 'momentum', 'performance', 'processor',
      'দ্রুত', 'গতি', 'স্পিড', 'তাড়াতাড়ি', 'তাত্ক্ষণিক', 'ভাইরাল', 'ট্রেন্ড', 'শক্তি', 'হুক',
    ],
  },
  {
    icon: 'chart',
    keywords: [
      'growth', 'grow', 'analytics', 'metric', 'data', 'percent', 'rate', 'scale',
      'increase', 'boost', 'trend', 'traffic', 'views', 'ctr', 'roi', 'revenue growth',
      'chart', 'graph', 'statistics', 'বৃদ্ধি', 'উন্নতি', 'বেড়েছে', 'গ্রাফ', 'চার্ট',
      'হিসাব', 'ডেটা', 'সাফল্য', 'প্রবৃদ্ধি', 'আয় বৃদ্ধি',
    ],
  },
  {
    icon: 'warning',
    keywords: [
      'warning', 'mistake', 'error', 'danger', 'risk', 'avoid', 'never', 'stop',
      'problem', 'trap', 'fail', 'alert', 'scam', 'fake', 'careful', 'issue', 'bug',
      'সতর্ক', 'সতর্কতা', 'ভুল', 'ঝুঁকি', 'বিপদ', 'সমস্যা', 'সাবধান', 'সাবধানতা', 'ক্ষতি', 'প্রতারণা', 'জাল',
    ],
  },
  {
    icon: 'heart',
    keywords: [
      'health', 'love', 'care', 'passion', 'wellness', 'happy', 'life', 'fit',
      'fitness', 'doctor', 'medicine', 'exercise', 'diet', 'hospital', 'heart', 'blood',
      'স্বাস্থ্য', 'হৃদয়', 'ভালোবাসা', 'যত্ন', 'সুখ', 'জীবন', 'ডাক্তার', 'ওষুধ', 'ব্যায়াম', 'ফিটনেস',
    ],
  },
  {
    icon: 'user',
    keywords: [
      'people', 'person', 'audience', 'viewer', 'user', 'customer', 'team', 'creator',
      'subscriber', 'profile', 'account', 'student', 'teacher', 'family', 'friend', 'follower',
      'মানুষ', 'লোক', 'জন', 'দর্শক', 'গ্রাহক', 'টিম', 'ক্রিয়েটর', 'সাবস্ক্রাইবার',
      'প্রোফাইল', 'ছাত্র', 'শিক্ষক', 'পরিবার', 'বন্ধু',
    ],
  },
  {
    icon: 'lock',
    keywords: [
      'security', 'secure', 'safe', 'safety', 'privacy', 'password', 'protect',
      'encrypt', 'trust', 'verify', 'backup', 'otp', 'pin', 'lock', 'shield',
      'নিরাপদ', 'নিরাপত্তা', 'সুরক্ষা', 'সুরক্ষিত', 'গোপন', 'গোপনীয়', 'পাসওয়ার্ড', 'পিন', 'বিশ্বাস',
    ],
  },
  {
    icon: 'target',
    keywords: [
      'target', 'goal', 'focus', 'niche', 'aim', 'mission', 'strategy', 'plan',
      'objective', 'exact', 'accurate', 'নির্দিষ্ট', 'লক্ষ্য', 'উদ্দেশ্য', 'ফোকাস', 'টার্গেট', 'পরিকল্পনা',
    ],
  },
  {
    icon: 'bulb',
    keywords: [
      'idea', 'tip', 'tips', 'secret', 'hack', 'insight', 'creative', 'brain',
      'think', 'smart', 'solution', 'trick', 'method', 'genius',
      'আইডিয়া', 'ধারণা', 'বুদ্ধি', 'টিপস', 'কৌশল', 'উপায়', 'সমাধান', 'চিন্তা', 'রহস্য',
    ],
  },
  {
    icon: 'play',
    keywords: [
      'video', 'youtube', 'channel', 'watch', 'stream', 'film', 'clip', 'record',
      'publish', 'edit', 'thumbnail', 'upload', 'reel', 'short',
      'ভিডিও', 'ইউটিউব', 'চ্যানেল', 'রেকর্ড', 'দেখুন', 'এডিট', 'থাম্বনেইল', 'আপলোড',
    ],
  },
  {
    icon: 'check',
    keywords: [
      'check', 'done', 'ready', 'correct', 'right', 'pass', 'approve', 'habit',
      'checklist', 'verify', 'confirmed', 'tested',
      'সঠিক', 'সম্পন্ন', 'যাচাই', 'প্রস্তুত', 'চেকলিস্ট',
    ],
  },
  {
    icon: 'cross',
    keywords: [
      'wrong', 'bad', 'myth', 'remove', 'delete', 'cancel', 'reject', 'clutter',
      'ban', 'blocked', 'বাদ', 'নয়', 'বাতিল',
    ],
  },
  {
    icon: 'book',
    keywords: [
      'learn', 'study', 'book', 'guide', 'course', 'lesson', 'tutorial', 'read',
      'story', 'script', 'note', 'education', 'exam',
      'শিক্ষা', 'পড়া', 'বই', 'গাইড', 'কোর্স', 'গল্প', 'স্ক্রিপ্ট', 'শিখুন', 'পরীক্ষা',
    ],
  },
  {
    icon: 'globe',
    keywords: [
      'world', 'global', 'internet', 'web', 'online', 'website', 'browser', 'url',
      'social', 'search', 'network', 'wifi', '5g',
      'বিশ্ব', 'ইন্টারনেট', 'ওয়েব', 'অনলাইন', 'ওয়েবসাইট', 'সার্চ', 'নেটওয়ার্ক',
    ],
  },
  {
    icon: 'trophy',
    keywords: [
      'win', 'winner', 'best', 'top', 'award', 'rank', 'champion', 'success',
      'master', 'achieve', 'medal', 'victory',
      'জয়', 'সেরা', 'পুরস্কার', 'চ্যাম্পিয়ন', 'অর্জন', 'বিজয়',
    ],
  },
  {
    icon: 'star',
    keywords: [
      'star', 'feature', 'highlight', 'quality', 'premium', 'favorite', 'review',
      'rating', 'standout', 'flagship',
      'তারকা', 'মান', 'গুরুত্বপূর্ণ', 'ফিচার', 'রিভিউ', 'রেটিং', 'প্রিমিয়াম',
    ],
  },
  {
    icon: 'moon',
    keywords: [
      'night', 'sleep', 'calm', 'rest', 'dark', 'evening', 'relax', 'peace',
      'রাত', 'ঘুম', 'শান্ত', 'বিশ্রাম', 'অন্ধকার',
    ],
  },
  {
    icon: 'ear',
    keywords: [
      'listen', 'audio', 'sound', 'hear', 'music', 'ear', 'headphone', 'speaker',
      'শোনা', 'অডিও', 'সাউন্ড', 'গান', 'স্পিকার', 'হেডফোন',
    ],
  },
  {
    icon: 'mic',
    keywords: [
      'voice', 'speak', 'mic', 'microphone', 'podcast', 'talk', 'narration',
      'ভয়েস', 'কথা', 'মাইক', 'বলা', 'পডকাস্ট',
    ],
  },
  {
    icon: 'question',
    keywords: [
      'why', 'how', 'what', 'question', 'ask', 'discover', 'mystery', 'curious',
      'কেন', 'কিভাবে', 'কীভাবে', 'প্রশ্ন', 'জানুন',
    ],
  },
  {
    icon: 'arrow',
    keywords: [
      'next', 'start', 'launch', 'step', 'move', 'forward', 'cta', 'join', 'subscribe',
      'follow', 'পরবর্তী', 'ধাপ', 'লঞ্চ', 'সাবস্ক্রাইব', 'এখনই',
    ],
  },
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function keywordMatchesWordBoundary(hay: string, kw: string): boolean {
  const isAscii = /^[a-z0-9 ]+$/i.test(kw);
  if (isAscii) {
    const re = new RegExp(`(^|[^a-z0-9])${escapeRegExp(kw)}($|[^a-z0-9])`, 'i');
    return re.test(hay);
  }
  const re = new RegExp(`(^|[\\s.,;:!?()\\[\\]"'—–\\-])${escapeRegExp(kw)}($|[\\s.,;:!?()\\[\\]"'—–।\\-])`, 'i');
  return re.test(hay);
}

/**
 * Picks the most confident concept icon and returns `{ name, confidence }`.
 * - Never defaults to 'sparkles'.
 * - If confidence < 0.6, returns `{ name: null, confidence }` so callers omit the icon.
 * - Never repeats any icon present in the trailing 4-shot window (`recentIcons`).
 */
export function pickIcon(
  text: string | undefined,
  langOrOpts?: string | PickIconOptions,
  kindArg?: SceneKind,
  recentIconsArg?: string[]
): IconPickResult {
  const opts: PickIconOptions =
    typeof langOrOpts === 'object' && langOrOpts !== null
      ? langOrOpts
      : { lang: langOrOpts, kind: kindArg, recentIcons: recentIconsArg };

  const hay = normalizeMatchText(text || '').trim();
  const recentSet = new Set((opts.recentIcons ?? []).slice(-4).map((x) => x.toLowerCase()));

  if (!hay) {
    return { name: null, confidence: 0 };
  }

  const scored: Array<{ icon: BuiltinIconName; confidence: number }> = [];

  for (const rule of CONCEPT_RULES) {
    let exactHits = 0;
    let partialHits = 0;

    for (const rawKw of rule.keywords) {
      const kw = normalizeMatchText(rawKw);
      if (!hay.includes(kw)) continue;
      if (keywordMatchesWordBoundary(hay, kw)) {
        exactHits += 1;
      } else {
        partialHits += 1;
      }
    }

    if (exactHits === 0 && partialHits === 0) continue;

    const baseConf = exactHits > 0 ? 0.78 : kwSubstringConfidence(hay, rule.keywords);
    const bonus = Math.min(0.18, Math.max(0, exactHits - 1) * 0.1 + partialHits * 0.05);
    const confidence = Math.min(0.99, Number((baseConf + bonus).toFixed(2)));
    scored.push({ icon: rule.icon, confidence });
  }

  if (scored.length === 0) {
    return { name: null, confidence: 0.2 };
  }

  scored.sort((a, b) => b.confidence - a.confidence);
  const confident = scored.filter((c) => c.confidence >= 0.6);

  if (confident.length === 0) {
    return { name: null, confidence: scored[0].confidence };
  }

  const fresh = confident.find((c) => !recentSet.has(c.icon));
  if (!fresh) {
    return { name: null, confidence: confident[0].confidence };
  }

  return { name: fresh.icon, confidence: fresh.confidence };
}

function kwSubstringConfidence(hay: string, keywords: string[]): number {
  for (const rawKw of keywords) {
    const kw = normalizeMatchText(rawKw);
    if (kw.length >= 4 && hay.includes(kw)) {
      return 0.66;
    }
  }
  return 0.52;
}
