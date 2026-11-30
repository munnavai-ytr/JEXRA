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
] as const;

export type BuiltinIconName = (typeof BUILTIN_ICONS)[number];

interface ConceptRule {
  icon: BuiltinIconName;
  keywords: string[];
}

// 40+ English & Bengali concepts mapped to the 24 built-in icons
const CONCEPT_RULES: ConceptRule[] = [
  {
    icon: 'coin',
    keywords: [
      'money', 'cash', 'income', 'revenue', 'profit', 'salary', 'price', 'cost', 'budget', 'invest',
      'dollar', 'earn', 'pay', 'finance', 'wealth', 'টাকা', 'অর্থ', 'আয়', 'লাভ', 'দাম', 'বাজেট', 'খরচ', 'বেতন',
    ],
  },
  {
    icon: 'clock',
    keywords: [
      'time', 'hour', 'minute', 'second', 'fast', 'quick', 'speed', 'schedule', 'daily', 'morning',
      'deadline', 'wait', 'delay', 'সময়', 'ঘণ্টা', 'মিনিট', 'দ্রুত', 'তাড়াতাড়ি', 'প্রতিদিন', 'সকাল',
    ],
  },
  {
    icon: 'chart',
    keywords: [
      'growth', 'grow', 'analytics', 'metric', 'data', 'percent', 'rate', 'scale', 'increase', 'boost',
      'trend', 'traffic', 'views', 'ctr', 'বৃদ্ধি', 'বেড়েছে', 'গ্রাফ', 'চার্ট', 'হিসাব', 'ডেটা', 'সাফল্য',
    ],
  },
  {
    icon: 'warning',
    keywords: [
      'warning', 'mistake', 'error', 'danger', 'risk', 'avoid', 'never', 'stop', 'problem', 'trap',
      'fail', 'alert', 'সতর্ক', 'ভুল', 'ঝুঁকি', 'বিপদ', 'সমস্যা', 'সাবধান', 'ক্ষতি',
    ],
  },
  {
    icon: 'bulb',
    keywords: [
      'idea', 'tip', 'tips', 'secret', 'hack', 'insight', 'creative', 'brain', 'think', 'smart',
      'solution', 'আইডিয়া', 'ধারণা', 'বুদ্ধি', 'টিপস', 'কৌশল', 'সমাধান', 'চিন্তা',
    ],
  },
  {
    icon: 'play',
    keywords: [
      'video', 'youtube', 'channel', 'watch', 'stream', 'film', 'clip', 'record', 'publish', 'edit',
      'thumbnail', 'ভিডিও', 'ইউটিউব', 'চ্যানেল', 'রেকর্ড', 'দেখুন', 'এডিট', 'থাম্বনেইল',
    ],
  },
  {
    icon: 'user',
    keywords: [
      'people', 'person', 'audience', 'viewer', 'user', 'customer', 'team', 'creator', 'subscriber',
      'profile', 'account', 'মানুষ', 'দর্শক', 'গ্রাহক', 'টিম', 'ক্রিয়েটর', 'সাবস্ক্রাইবার', 'প্রোফাইল',
    ],
  },
  {
    icon: 'lock',
    keywords: [
      'secure', 'security', 'safe', 'privacy', 'password', 'protect', 'encrypt', 'trust', 'verify',
      'নিরাপদ', 'সুরক্ষা', 'গোপন', 'পাসওয়ার্ড', 'বিশ্বাস', 'নিরাপত্তা',
    ],
  },
  {
    icon: 'target',
    keywords: [
      'goal', 'target', 'focus', 'niche', 'aim', 'mission', 'strategy', 'plan', 'objective',
      'লক্ষ্য', 'উদ্দেশ্য', 'ফোকাস', 'টার্গেট', 'পরিকল্পনা',
    ],
  },
  {
    icon: 'check',
    keywords: [
      'check', 'done', 'ready', 'correct', 'right', 'pass', 'approve', 'habit', 'checklist', 'yes',
      'সঠিক', 'সম্পন্ন', 'হ্যাঁ', 'যাচাই', 'প্রস্তুত', 'চেকলিস্ট',
    ],
  },
  {
    icon: 'cross',
    keywords: [
      'wrong', 'bad', 'myth', 'remove', 'delete', 'cancel', 'reject', 'no', 'clutter', 'বাদ', 'ভুল', 'নয়', 'বন্ধ',
    ],
  },
  {
    icon: 'book',
    keywords: [
      'learn', 'study', 'book', 'guide', 'course', 'lesson', 'tutorial', 'read', 'story', 'script',
      'শিক্ষা', 'পড়া', 'বই', 'গাইড', 'কোর্স', 'গল্প', 'স্ক্রিপ্ট', 'শিখুন',
    ],
  },
  {
    icon: 'phone',
    keywords: [
      'phone', 'mobile', 'app', 'device', 'screen', 'tap', 'swipe', 'android', 'ios',
      'ফোন', 'মোবাইল', 'অ্যাপ', 'স্ক্রিন',
    ],
  },
  {
    icon: 'globe',
    keywords: [
      'world', 'global', 'internet', 'web', 'online', 'website', 'browser', 'url', 'social', 'search',
      'বিশ্ব', 'ইন্টারনেট', 'ওয়েব', 'অনলাইন', 'ওয়েবসাইট',
    ],
  },
  {
    icon: 'trophy',
    keywords: [
      'win', 'winner', 'best', 'top', 'award', 'rank', 'champion', 'success', 'master', 'achieve',
      'জয়', 'সেরা', 'পুরস্কার', 'চ্যাম্পিয়ন', 'অর্জন',
    ],
  },
  {
    icon: 'fire',
    keywords: [
      'viral', 'trend', 'hot', 'energy', 'power', 'boost', 'hook', 'attention', 'momentum',
      'ভাইরাল', 'ট্রেন্ড', 'শক্তি', 'গতি', 'হুক',
    ],
  },
  {
    icon: 'star',
    keywords: [
      'star', 'feature', 'highlight', 'quality', 'premium', 'favorite', 'review', 'rating', 'standout',
      'তারকা', 'মান', 'গুরুত্বপূর্ণ', 'ফিচার', 'রিভিউ',
    ],
  },
  {
    icon: 'heart',
    keywords: [
      'love', 'health', 'care', 'passion', 'wellness', 'happy', 'life', 'fit', 'community',
      'ভালোবাসা', 'স্বাস্থ্য', 'যত্ন', 'সুখ', 'জীবন',
    ],
  },
  {
    icon: 'moon',
    keywords: [
      'night', 'sleep', 'calm', 'rest', 'dark', 'evening', 'relax', 'peace',
      'রাত', 'ঘুম', 'শান্ত', 'বিশ্রাম',
    ],
  },
  {
    icon: 'ear',
    keywords: [
      'listen', 'audio', 'sound', 'hear', 'music', 'ear', 'শোনা', 'অডিও', 'সাউন্ড', 'গান',
    ],
  },
  {
    icon: 'mic',
    keywords: [
      'voice', 'speak', 'mic', 'podcast', 'talk', 'narration', 'ভয়েস', 'কথা', 'মাইক', 'বলা',
    ],
  },
  {
    icon: 'question',
    keywords: [
      'why', 'how', 'what', 'question', 'ask', 'discover', 'mystery', 'curious',
      'কেন', 'কিভাবে', 'কীভাবে', 'কী', 'প্রশ্ন', 'জানুন',
    ],
  },
  {
    icon: 'arrow',
    keywords: [
      'next', 'start', 'launch', 'action', 'step', 'move', 'forward', 'cta', 'join', 'subscribe',
      'শুরু', 'পরবর্তী', 'ধাপ', 'লঞ্চ', 'সাবস্ক্রাইব', 'এখনই',
    ],
  },
  {
    icon: 'sparkles',
    keywords: [
      'ai', 'magic', 'new', 'future', 'design', 'clean', 'polish', 'studio', 'brand',
      'এআই', 'নতুন', 'ভবিষ্যৎ', 'ডিজাইন', 'সুন্দর',
    ],
  },
];

const KIND_DEFAULT_ICONS: Record<SceneKind, BuiltinIconName> = {
  hook: 'fire',
  statement: 'bulb',
  steps: 'arrow',
  compare: 'target',
  stat: 'chart',
  chart: 'chart',
  timeline: 'clock',
  flow: 'arrow',
  checklist: 'check',
  quote: 'star',
  split: 'target',
  gallery: 'sparkles',
  title: 'play',
  cta: 'arrow',
  'ui-demo': 'phone',
};

export function pickIcon(
  text: string | undefined,
  _lang?: string,
  kind?: SceneKind
): BuiltinIconName {
  const hay = (text || '').toLowerCase();
  if (hay) {
    for (const rule of CONCEPT_RULES) {
      for (const kw of rule.keywords) {
        if (hay.includes(kw)) {
          return rule.icon;
        }
      }
    }
  }
  return (kind && KIND_DEFAULT_ICONS[kind]) || 'sparkles';
}
