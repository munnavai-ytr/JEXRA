import {
  CreativeBriefSchema,
  VIDEO_KIND_VALUES,
  type CreativeBrief,
  type CreativeBriefStructureBeat,
  type CreativeBriefSubjectSpec,
  type VideoKind,
} from '@/lib/engine/creativeBriefSchema';
import type { AspectRatio, GeminiModel, ProjectMode } from '@/lib/types';
import type { DetectedLanguage } from '@/lib/engine/analysis';
import { resolveCappedModelOutputTokenLimit } from '@/lib/engine/planTokenBudget';
import type { LlmProvider } from '@/lib/llm/provider';
import {
  executeStreamTextCall,
  extractJsonObjectText,
  GlobalDeadline,
  type GeminiStreamTransport,
  ReportAccumulator,
} from './reliableGemini';

export {
  CreativeBriefSchema,
  VIDEO_KIND_VALUES,
  type CreativeBrief,
  type CreativeBriefStructureBeat,
  type CreativeBriefSubjectSpec,
  type VideoKind,
};

const DEFAULT_STRUCTURE_BY_KIND: Record<VideoKind, CreativeBriefStructureBeat[]> = {
  ad: [
    { beat: 'hook', share: 0.16 },
    { beat: 'reveal', share: 0.18 },
    { beat: 'feature', share: 0.18 },
    { beat: 'feature', share: 0.18 },
    { beat: 'hero', share: 0.15 },
    { beat: 'call to action', share: 0.15 },
  ],
  promo: [
    { beat: 'hook', share: 0.16 },
    { beat: 'reveal', share: 0.18 },
    { beat: 'feature', share: 0.22 },
    { beat: 'hero', share: 0.24 },
    { beat: 'call to action', share: 0.2 },
  ],
  explainer: [
    { beat: 'hook question', share: 0.2 },
    { beat: 'core idea', share: 0.25 },
    { beat: 'step breakdown', share: 0.35 },
    { beat: 'recap', share: 0.2 },
  ],
  story: [
    { beat: 'setup', share: 0.25 },
    { beat: 'rising action', share: 0.25 },
    { beat: 'tension peak', share: 0.25 },
    { beat: 'resolution', share: 0.25 },
  ],
  tutorial: [
    { beat: 'goal', share: 0.2 },
    { beat: 'step 1', share: 0.25 },
    { beat: 'step 2', share: 0.3 },
    { beat: 'final result', share: 0.25 },
  ],
  news: [
    { beat: 'headline hook', share: 0.25 },
    { beat: 'key facts', share: 0.45 },
    { beat: 'takeaway', share: 0.3 },
  ],
  social: [
    { beat: 'thumb-stop hook', share: 0.25 },
    { beat: 'main punch', share: 0.5 },
    { beat: 'closing tag', share: 0.25 },
  ],
  music: [
    { beat: 'intro mood', share: 0.25 },
    { beat: 'build', share: 0.25 },
    { beat: 'climax', share: 0.3 },
    { beat: 'outro', share: 0.2 },
  ],
  portfolio: [
    { beat: 'identity opener', share: 0.2 },
    { beat: 'signature work', share: 0.55 },
    { beat: 'contact cta', share: 0.25 },
  ],
  other: [
    { beat: 'opening hook', share: 0.25 },
    { beat: 'main body', share: 0.5 },
    { beat: 'closing takeaway', share: 0.25 },
  ],
};

function cleanPhrase(raw: string, maxLen = 120): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function normalizeStructureShares(
  beats: CreativeBriefStructureBeat[],
  fallbackKind: VideoKind
): CreativeBriefStructureBeat[] {
  const cleanBeats = beats
    .map((b) => ({
      beat: cleanPhrase(b.beat || '', 48),
      share: Number.isFinite(b.share) && b.share > 0 ? b.share : 0.2,
    }))
    .filter((b) => b.beat.length > 0)
    .slice(0, 8);

  if (cleanBeats.length === 0) {
    return DEFAULT_STRUCTURE_BY_KIND[fallbackKind].map((b) => ({ ...b }));
  }

  const sum = cleanBeats.reduce((acc, b) => acc + b.share, 0) || 1;
  return cleanBeats.map((b) => ({
    beat: b.beat,
    share: Number((b.share / sum).toFixed(3)),
  }));
}

function containsUnrequestedSpecificClaim(text: string, userText: string): boolean {
  const lower = text.toLowerCase();
  const userLower = userText.toLowerCase();

  const priceMatch = text.match(
    /(?:[$€£¥₹৳]\s*\d[\d,.]*|\b\d[\d,.]*\s*(?:usd|eur|gbp|bdt|inr|taka|টাকা)\b)/gi
  );
  if (priceMatch) {
    for (const token of priceMatch) {
      if (!userLower.includes(token.toLowerCase().trim())) {
        return true;
      }
    }
  }

  const phoneMatch = text.match(/(?:\+?\d[\d\s\-()]{6,}\d)/g);
  if (phoneMatch) {
    const userCompact = userText.replace(/\D/g, '');
    for (const token of phoneMatch) {
      const compact = token.replace(/\D/g, '');
      if (compact.length >= 7 && !userCompact.includes(compact)) {
        return true;
      }
    }
  }

  if (
    (/\b(?:hotline|call\s+\+?\d|free\s+shipping\s+code|\d{2}%\s*off)\b/i.test(lower) ||
      /\b\d+\s*year\s*warranty\b/i.test(lower)) &&
    !userLower.includes('warranty') &&
    !userLower.includes('off')
  ) {
    return true;
  }

  return false;
}

export function sanitizeCreativeBrief(
  raw: CreativeBrief,
  userText: string,
  supports3D = false
): CreativeBrief {
  const videoKind: VideoKind = VIDEO_KIND_VALUES.includes(raw.videoKind)
    ? raw.videoKind
    : 'other';
  const subject = cleanPhrase(raw.subject || 'Visual subject', 100) || 'Visual subject';
  const audience = cleanPhrase(raw.audience || 'General viewers', 80) || 'General viewers';
  const tone = cleanPhrase(raw.tone || 'Clear and engaging', 80) || 'Clear and engaging';

  const dedupe = (items: string[], filterClaims: boolean): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const cleaned = cleanPhrase(item, 90);
      if (!cleaned) continue;
      if (filterClaims && containsUnrequestedSpecificClaim(cleaned, userText)) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
      if (out.length >= 8) break;
    }
    return out;
  };

  const coreMessage = cleanPhrase(raw.coreMessage || '', 180) || '';
  const metaphors = dedupe(raw.metaphors ?? [], false).slice(0, 4);
  const avoid = dedupe(raw.avoid ?? [], false).slice(0, 8);
  const mustShow = dedupe(raw.mustShow ?? [], false);
  const assumed = dedupe(raw.assumed ?? [], true);
  const structure = normalizeStructureShares(raw.structure ?? [], videoKind);
  const visualStrategy =
    cleanPhrase(
      raw.visualStrategy ||
        'Keep the main subject clearly framed inside the safe area across every beat with purposeful transitions.',
      240
    ) ||
    'Keep the main subject clearly framed inside the safe area across every beat with purposeful transitions.';

  let subjectSpec: CreativeBriefSubjectSpec | null = null;
  if (raw.subjectSpec && cleanPhrase(raw.subjectSpec.name, 60)) {
    const parts = dedupe(raw.subjectSpec.parts ?? [], false).slice(0, 12);
    if (parts.length > 0) {
      subjectSpec = {
        name: cleanPhrase(raw.subjectSpec.name, 60),
        parts,
        proportions:
          cleanPhrase(raw.subjectSpec.proportions || 'Balanced recognizable proportions', 120) ||
          'Balanced recognizable proportions',
      };
    }
  }

  const preferredRenderMode: '2d' | '3d' =
    supports3D && raw.preferredRenderMode === '3d' ? '3d' : '2d';

  return {
    videoKind,
    subject,
    ...(coreMessage ? { coreMessage } : {}),
    ...(metaphors.length > 0 ? { metaphors } : {}),
    ...(avoid.length > 0 ? { avoid } : {}),
    audience,
    tone,
    mustShow,
    assumed,
    structure,
    visualStrategy,
    subjectSpec,
    preferredRenderMode,
  };
}

function detectVideoKindDeterministic(text: string, mode?: ProjectMode): VideoKind {
  const lower = text.toLowerCase();

  if (
    /\b(?:ad|ads|advert|advertisement|commercial|spot|product\s+ad|car\s+ad|launch\s+ad|promo|promotion|showcase|campaign)\b/i.test(
      lower
    ) ||
    /বিজ্ঞাপন|অ্যাড|প্রোমো|প্রচার|কমার্সিয়াল|কমারশিয়াল/.test(text)
  ) {
    if (/\bpromo|promotion\b/i.test(lower) || /প্রোমো/.test(text)) {
      return 'promo';
    }
    return 'ad';
  }

  if (
    /\b(?:tutorial|how\s+to|step[\s-]+by[\s-]+step|guide|walkthrough|diy|lesson)\b/i.test(lower) ||
    /টিউটোরিয়াল|কিভাবে|কীভাবে|ধাপে\s*ধাপে|শেখ/.test(text)
  ) {
    return 'tutorial';
  }

  if (
    /\b(?:story|tale|narrative|drama|short\s+film|folktale|fable)\b/i.test(lower) ||
    /গল্প|কাহিনী|কাহিনি|নাটক/.test(text)
  ) {
    return 'story';
  }

  if (
    /\b(?:explain|explainer|why|what\s+is|science|overview|summary|architecture|working\s+of)\b/i.test(
      lower
    ) ||
    /ব্যাখ্যা|কেন|কীভাবে\s*কাজ|ধারণা/.test(text)
  ) {
    return 'explainer';
  }

  if (/\b(?:news|breaking|headline|update|report|announcement)\b/i.test(lower) || /খবর|সংবাদ/.test(text)) {
    return 'news';
  }

  if (/\b(?:music|song|lyric|beat|concert|album)\b/i.test(lower) || /গান|সংগীত|মিউজিক/.test(text)) {
    return 'music';
  }

  if (/\b(?:portfolio|reel|showreel|studio\s+work|case\s+study)\b/i.test(lower)) {
    return 'portfolio';
  }

  if (/\b(?:reel|short|tiktok|viral|hook|trend)\b/i.test(lower) || (mode === 'idea' && /\bshort\b/i.test(lower))) {
    return 'social';
  }

  return 'other';
}

function extractFallbackMustShow(text: string, videoKind: VideoKind): string[] {
  const items: string[] = [];

  if (/parts?\s+opening|exploded\s+view|open\s+one\s+by\s+one|অংশ\s*খোলা|পার্টস\s*খোলা/i.test(text)) {
    items.push('Parts opening and separating one by one');
  }
  if (/cinematic|dramatic\s+lighting|সিনেমাটিক/i.test(text)) {
    items.push('Cinematic lighting and dramatic camera reveals');
  }
  if (/car|lamborghini|supercar|sports\s+car|গাড়ি|গাড়ি|ল্যাম্বরগিনি/i.test(text)) {
    items.push('Consistent sleek sports car hero subject across every scene');
  }
  if (videoKind === 'ad' || videoKind === 'promo') {
    items.push('Strong opening hook, feature highlights, and clean closing end card');
  }

  if (items.length < 2) {
    const clauses = text
      .split(/[,.;\n|।]+/)
      .map((c) => cleanPhrase(c, 72))
      .filter((c) => c.length >= 4 && !/^(?:make|create|a|an|the)$/i.test(c));
    for (const c of clauses.slice(0, 3)) {
      if (!items.some((x) => x.toLowerCase() === c.toLowerCase())) {
        items.push(c);
      }
    }
  }

  if (items.length === 0 && text.trim().length > 0) {
    items.push(cleanPhrase(text, 72));
  }

  return items.slice(0, 6);
}

function detectFallbackSubjectSpec(text: string): CreativeBriefSubjectSpec | null {
  const lower = text.toLowerCase();
  if (
    /\b(?:car|lamborghini|supercar|sports\s*car|sedan|suv|vehicle)\b/i.test(lower) ||
    /গাড়ি|গাড়ি|ল্যাম্বরগিনি/.test(text)
  ) {
    return {
      name: 'Aerodynamic sports car',
      parts: [
        'Low-slung wedge body shell',
        'Scissor gullwing doors',
        'Front aero splitter and hood',
        'Tinted canopy windshield',
        'Rear engine bay cover and V12 core',
        'Multi-spoke alloy wheels and brake calipers',
        'LED blade headlights and rear diffuser wing',
      ],
      proportions: 'Low wide stance, 4.4:1 length-to-height silhouette, sharp angular facets',
    };
  }
  if (/\b(?:phone|smartphone|laptop|watch|headphones|earbuds|camera|drone|gadget)\b/i.test(lower)) {
    const match = lower.match(/\b(smartphone|phone|laptop|watch|headphones|earbuds|camera|drone|gadget)\b/i);
    const label = match ? match[1] : 'hardware product';
    return {
      name: `Precision ${label}`,
      parts: [
        'Outer machined chassis',
        'Glass display assembly',
        'Main processor board',
        'Optical sensor module',
        'Cooling fins and thermal layer',
        'Power battery cell and aluminum frame',
      ],
      proportions: 'Clean industrial design with bevels, balanced aspect ratio, and crisp highlights',
    };
  }
  return null;
}

export function buildFallbackCreativeBrief(params: {
  userText: string;
  mode?: ProjectMode;
  language?: DetectedLanguage;
  durationSec?: number;
  aspect?: AspectRatio;
  voiceEnabled?: boolean;
  styleName?: string;
}): CreativeBrief {
  const trimmed = (params.userText || '').trim();
  const videoKind = detectVideoKindDeterministic(trimmed, params.mode);
  const subjectSpec = detectFallbackSubjectSpec(trimmed);
  const mustShow = extractFallbackMustShow(trimmed, videoKind);

  const subject =
    subjectSpec?.name ||
    cleanPhrase(trimmed.split(/[,.;\n।]/)[0] || '', 72) ||
    'Visual story subject';

  const tone = /cinematic|dramatic|luxury|সিনেমাটিক/i.test(trimmed)
    ? 'Cinematic, sleek, high-contrast studio mood'
    : videoKind === 'ad' || videoKind === 'promo'
      ? 'Bold, crisp, high-energy product showcase'
      : 'Clear, engaging, well-paced';

  const visualStrategy = subjectSpec
    ? `Render ${subjectSpec.name} using one shared modular drawing routine across every scene inside api.getSafeRect, separating named parts cleanly on feature/explode beats.`
    : videoKind === 'ad' || videoKind === 'promo'
      ? 'Lead with a visual hook, showcase key features with varied framing, deliver a hero reveal, and close on a clean title/CTA card.'
      : 'Visualize the concrete subject in every scene within api.getSafeRect with clear visual hierarchy.';

  const isBusinessOrFinance =
    /\b(?:profit|business|revenue|income|margin|cost|price|finance|company|startup|sales|shop|store|earn|money)\b/i.test(
      trimmed
    ) || /ব্যবসা|লাভ|মুনাফা|টাকা|আয়|আয়|বিক্রি|দোকান/.test(trimmed);

  const metaphors = subjectSpec
    ? [
        `${subjectSpec.name} hero silhouette`,
        ...(subjectSpec.parts.slice(0, 3)),
      ]
    : isBusinessOrFinance
      ? ['growing value bars', 'coin stacks', 'clean shop front', 'rising upward arrow']
      : mustShow.slice(0, 3).length >= 2
        ? mustShow.slice(0, 3)
        : [
            `central ${subject} visual`,
            'step-by-step visual progression',
            'clear closing summary visual',
          ];

  const coreMessage = isBusinessOrFinance
    ? 'Delivering more customer value than your operating cost builds steady business profit.'
    : `Communicate ${subject} clearly through concrete visual scenes.`;

  const avoid = subjectSpec
    ? ['off-topic random objects', 'generic stock clip-art']
    : [
        'unrelated vehicles or cars unless the user asked for one',
        'random characters not present in the topic',
      ];

  const assumed = [
    'High-contrast studio backdrop matching the target tone',
    ...(videoKind === 'ad' || videoKind === 'promo'
      ? ['Generic showcase brand badge and concise closing call to action']
      : []),
    ...(params.styleName ? [`Harmonize palette with ${params.styleName}`] : []),
  ];

  return sanitizeCreativeBrief(
    {
      videoKind,
      subject,
      coreMessage,
      metaphors,
      avoid,
      audience:
        videoKind === 'ad' || videoKind === 'promo'
          ? 'Prospective buyers and enthusiasts'
          : 'General viewers',
      tone,
      mustShow,
      assumed,
      structure: DEFAULT_STRUCTURE_BY_KIND[videoKind],
      visualStrategy,
      subjectSpec,
      preferredRenderMode: '2d',
    },
    trimmed,
    false
  );
}

function hashBriefString(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeCreativeBriefHash(brief?: CreativeBrief | null): string | null {
  if (!brief) return null;
  return hashBriefString(JSON.stringify(brief));
}

export function getVideoKindPlaybook(videoKind: VideoKind): string {
  switch (videoKind) {
    case 'ad':
    case 'promo':
      return 'ad/promo = hook in the first 2-3 s, reveal, 3-5 feature beats each with a different shot size/move, one hero moment, closing end card with product name and call to action';
    case 'explainer':
      return 'explainer = hook question, steps, recap';
    case 'story':
      return 'story = setup, tension, resolution';
    case 'tutorial':
      return 'tutorial = goal, steps, result';
    default:
      return `${videoKind} = clear hook, structured visual progression with varied framing, concise closing beat`;
  }
}

export function formatCreativeBriefContract(brief: CreativeBrief): string {
  const beats = brief.structure
    .map((b) => `${b.beat} (${Math.round(b.share * 100)}%)`)
    .join(' -> ');

  const lines = [
    'USER INTENT CONTRACT (Extracted Creative Brief — follow every item faithfully; keep chosen language, script facts, safety rules, duration, aspect, and style intact):',
    `- Video kind: ${brief.videoKind}`,
    `- Subject: ${brief.subject}`,
    ...(brief.coreMessage ? [`- Core message: ${brief.coreMessage}`] : []),
    ...(brief.metaphors && brief.metaphors.length > 0
      ? [`- Visual metaphors (build scenes from these): ${brief.metaphors.join('; ')}`]
      : []),
    ...(brief.avoid && brief.avoid.length > 0
      ? [`- Avoid (off-topic subjects): ${brief.avoid.join('; ')}`]
      : []),
    `- Audience: ${brief.audience}`,
    `- Tone: ${brief.tone}`,
    `- Narrative arc: ${beats}`,
    `- Visual strategy: ${brief.visualStrategy}`,
  ];

  if (brief.mustShow.length > 0) {
    lines.push(
      `- Must show (cover ALL in scenes): ${brief.mustShow.map((m) => `"${m}"`).join('; ')}`
    );
  }
  if (brief.assumed.length > 0) {
    lines.push(`- Safe generic assumptions: ${brief.assumed.join('; ')}`);
  }
  if (brief.subjectSpec) {
    lines.push(
      `- Shared subject model "${brief.subjectSpec.name}" (${brief.subjectSpec.proportions}) — parts (${brief.subjectSpec.parts.length}): ${brief.subjectSpec.parts.join(', ')}`
    );
  }

  return lines.join('\n');
}

export interface GenerateCreativeBriefParams {
  userText: string;
  mode?: ProjectMode;
  language?: DetectedLanguage;
  targetSeconds?: number;
  durationSec?: number;
  aspect?: AspectRatio;
  voiceEnabled?: boolean;
  styleName?: string;
  primaryModel?: string;
  availableModels?: GeminiModel[];
  backupEnabled?: boolean;
  fallbackOrder?: string[];
  modelChain?: string[];
  provider?: LlmProvider;
  transport?: GeminiStreamTransport;
  report?: ReportAccumulator;
  signal?: AbortSignal;
  deadline?: GlobalDeadline;
  suppressSwitchToast?: boolean;
  supports3D?: boolean;
}

export async function generateCreativeBrief(
  params: GenerateCreativeBriefParams,
  extraOpts?: Partial<GenerateCreativeBriefParams>
): Promise<{
  brief: CreativeBrief;
  usedAi: boolean;
  source: 'ai' | 'fallback';
  modelUsed?: string;
  warning?: string;
}> {
  const merged = extraOpts ? { ...params, ...extraOpts } : params;
  const mode: ProjectMode = merged.mode ?? 'idea';
  const language: DetectedLanguage = merged.language ?? 'en';
  const targetSeconds = merged.targetSeconds ?? merged.durationSec ?? 15;
  const aspect: AspectRatio = merged.aspect ?? '16:9';
  const voiceEnabled = merged.voiceEnabled !== false;
  const availableModels = merged.availableModels ?? [];
  const backupEnabled = Boolean(merged.backupEnabled);
  const fallbackOrder = merged.fallbackOrder ?? merged.modelChain ?? [];
  const primaryModel = merged.primaryModel ?? fallbackOrder[0];
  const report = merged.report ?? new ReportAccumulator();
  const deadline = merged.deadline ?? new GlobalDeadline(18_000);

  const fallbackBrief = buildFallbackCreativeBrief({
    userText: merged.userText,
    mode,
    language,
    durationSec: targetSeconds,
    aspect,
    voiceEnabled,
    styleName: merged.styleName,
  });

  if (!merged.userText.trim()) {
    return { brief: fallbackBrief, usedAi: false, source: 'fallback' };
  }

  const systemInstruction = [
    'You are a creative brief extractor for a video production engine.',
    'Read the user input (which may be in any language such as English, Bengali, Hindi, or Arabic) and output STRICT JSON only (no markdown fences).',
    'Never invent real prices, real phone numbers, street addresses, or false factual claims. Keep any filled brand/CTA defaults generic.',
    'Do NOT change the requested target language, script facts, length, format, or user style.',
    'Derive metaphors from the user\'s topic. Never use a vehicle, character or object unless the topic is about it or the user asked.',
    'Schema:',
    '{',
    '  "videoKind": "ad|promo|explainer|story|tutorial|news|social|music|portfolio|other",',
    '  "subject": "short subject name in English",',
    '  "coreMessage": "one concise sentence explaining what the viewer must learn or feel",',
    '  "metaphors": ["2-4 concrete visual metaphors derived strictly from the topic"],',
    '  "avoid": ["unrelated subjects or objects that would be wrong for this topic"],',
    '  "audience": "intended viewer",',
    '  "tone": "visual and emotional tone",',
    '  "mustShow": ["explicit user requirements as short phrases"],',
    '  "assumed": ["generic art/brand/CTA defaults filled in cleanly"],',
    '  "structure": [{"beat": "hook", "share": 0.2}, ...],',
    '  "visualStrategy": "concrete visual plan for showing the subject",',
    '  "subjectSpec": {"name": "string", "parts": ["at least 6 distinct named parts for complex objects"], "proportions": "string"} | null,',
    '  "preferredRenderMode": "2d" | "3d"',
    '}',
  ].join('\n');

  const prompt = [
    `Mode: ${mode}`,
    `Target language: ${language}`,
    `Duration: ${Math.round(targetSeconds)}s | Aspect: ${aspect}`,
    `Voiceover enabled: ${voiceEnabled ? 'yes' : 'no'}`,
    merged.styleName ? `Selected style: ${merged.styleName}` : '',
    `User input:\n"""\n${merged.userText.slice(0, 1800)}\n"""`,
  ]
    .filter(Boolean)
    .join('\n');

  const maxOutputTokens = resolveCappedModelOutputTokenLimit(
    primaryModel,
    availableModels,
    900
  );
  const briefDeadlineBudgetMs = Math.min(18_000, Math.max(1500, deadline.remainingMs() - 1500));
  if (briefDeadlineBudgetMs < 2000) {
    return {
      brief: fallbackBrief,
      usedAi: false,
      source: 'fallback',
      warning: 'Creative brief step skipped due to low remaining time budget; used deterministic brief.',
    };
  }
  const briefDeadline = new GlobalDeadline(briefDeadlineBudgetMs);

  let lastErrorMsg = '';
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    if (merged.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (briefDeadline.isExpired(1200)) break;

    try {
      const call = await executeStreamTextCall({
        label: attempt === 1 ? 'creative-brief' : 'creative-brief-retry',
        stage: 'Understanding your idea',
        prompt,
        systemInstruction,
        model: primaryModel,
        maxOutputTokens,
        temperature: 0.25,
        responseMimeType: 'application/json',
        signal: merged.signal,
        suppressSwitchToast: merged.suppressSwitchToast,
        backupEnabled: attempt === 1 ? backupEnabled : false,
        fallbackOrder,
        deadline: briefDeadline,
        report,
        provider: merged.provider,
        transport: merged.transport,
        callTimeoutMs: 18_000,
        firstTokenTimeoutMs: 14_000,
        idleTimeoutMs: 12_000,
      });
      report.recordCall(
        call.res,
        attempt === 1 ? 'creative-brief' : 'creative-brief-retry',
        call.startAbsMs,
        false,
        'Understanding your idea',
        maxOutputTokens
      );

      const jsonText = extractJsonObjectText(call.res.text);
      const parsedRaw = JSON.parse(jsonText) as unknown;
      const parsedZod = CreativeBriefSchema.safeParse(parsedRaw);
      if (!parsedZod.success) {
        throw new Error('Creative brief JSON failed schema validation.');
      }

      const sanitized = sanitizeCreativeBrief(
        parsedZod.data,
        merged.userText,
        Boolean(merged.supports3D)
      );
      return {
        brief: sanitized,
        usedAi: true,
        source: 'ai',
        modelUsed: call.res.modelUsed || primaryModel,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastErrorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    brief: fallbackBrief,
    usedAi: false,
    source: 'fallback',
    warning: `Creative brief AI step fell back to deterministic rules${lastErrorMsg ? `: ${lastErrorMsg}` : ''}.`,
  };
}
