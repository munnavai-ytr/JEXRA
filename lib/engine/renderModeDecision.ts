import type { CreativeBrief, VideoKind } from '@/lib/engine/creativeBriefSchema';
import type { ThreeCapabilityResult } from '@/lib/three/capability';
import type { LookPreference } from '@/lib/types';

export interface RenderModeDecisionInput {
  brief?: CreativeBrief | null;
  videoKind?: VideoKind | string;
  subject?: string;
  metaphors?: string[];
  mustShow?: string[];
  userText?: string;
  lookSetting?: LookPreference;
  capability?: ThreeCapabilityResult | { supported: boolean; reason?: string } | null;
  lowMemory?: boolean;
  lowEndMode?: boolean;
}

export interface RenderModeDecision {
  mode: '2d' | '3d';
  reason: string;
}

export function detectDeviceLowMemoryHint(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 2;
}

const STRONG_2D_PATTERN =
  /\b(?:chart|charts|bar\s+chart|line\s+chart|pie\s+chart|graph|graphs|analytics|statistics|spreadsheet|dashboard|diagram|diagrams|flowchart|mind\s*map|org\s*chart|timeline|infographic|whiteboard|ui\s*demo|app\s*screen|mobile\s*app|software\s*demo|saas|browser\s*ui|login\s*screen|checkout\s*flow|kinetic\s*typography|kinetic\s*text|lyric\s*video|typography|text-only|flashcards?)\b/i;

const PHYSICAL_OBJECT_OR_SCENE_PATTERN =
  /\b(?:product|products|bottle|can|shoe|sneaker|watch|timepiece|phone|smartphone|laptop|desktop|headphones|earbuds|camera|lens|drone|gadget|wearable|perfume|cosmetic|mug|cup|furniture|chair|sofa|desk|lamp|trophy|box|package|packaging|car|cars|supercar|lamborghini|ferrari|porsche|sedan|suv|truck|bike|motorcycle|bicycle|airplane|jet|helicopter|rocket|spaceship|engine|turbine|robot|machine|machinery|gear|gears|exploded|mechanical|building|buildings|house|apartment|villa|tower|bridge|architecture|interior|room|office|museum|cityscape|shop\s*front|storefront|warehouse|factory|mountain|mountains|forest|ocean|sea|island|landscape|terrain|planet|planet\s+earth|globe|solar\s*system|crystal|sculpture|hologram|orb|metallic|isometric|low-poly|3d|coin|coins|coin\s*stacks?|gold\s*bars?|vault|pedestal)\b/i;

const PHYSICAL_BN_OR_MULTILINGUAL_PATTERN =
  /গাড়ি|গাড়ি|ল্যাম্বরগিনি|প্রোডাক্ট|পণ্য|ভবন|বাড়ি|দোকান|পাহাড়|সমুদ্র|গ্রহ|পৃথিবী|মোবাইল|ঘড়ি|যন্ত্র|রোবট|ইঞ্জিন/;

const CINEMATIC_PATTERN =
  /\b(?:cinematic|dramatic\s+lighting|studio\s+reveal|turntable|orbit\s+shot|3d\s+reveal|showreel|commercial)\b/i;

const CINEMATIC_MULTILINGUAL_PATTERN = /সিনেমাটিক|স্টুডিও/;

const ABSTRACT_BUSINESS_FINANCE_PATTERN =
  /\b(?:profit|business|finance|financial|revenue|margin|accounting|economics|economy|investment|invest|savings|marketing|strategy|budget|tax|interest\s*rate|inflation|compound)\b/i;

const ABSTRACT_BUSINESS_BN_PATTERN = /ব্যবসা|লাভ|মুনাফা|অর্থনীতি|বিনিয়োগ|বিনিয়োগ|হিসাব/;

const PHYSICAL_METAPHOR_PATTERN =
  /\b(?:coin|coins|coin\s*stack|coin\s*stacks|gold\s*bars?|3d\s*bars?|building|buildings|shop\s*front|storefront|vault|warehouse|factory|pedestal|trophy|briefcase|cube|blocks|tower)\b/i;

export function decideRenderMode(input: RenderModeDecisionInput): RenderModeDecision {
  const setting: LookPreference = input.lookSetting ?? 'auto';
  const capability = input.capability;
  const supported = capability ? Boolean(capability.supported) : true;
  const unsupportedReason =
    capability && !capability.supported
      ? capability.reason || '3D WebGL rendering is not supported on this device; using flat 2D.'
      : '';

  if (setting === '2d') {
    return {
      mode: '2d',
      reason: 'Flat 2D selected in Advanced Look setting.',
    };
  }

  if (setting === '3d') {
    if (!supported) {
      return {
        mode: '2d',
        reason: unsupportedReason || '3D selected, but WebGL is unavailable on this device; using 2D.',
      };
    }
    return {
      mode: '3d',
      reason: '3D selected in Advanced Look setting.',
    };
  }

  if (!supported) {
    return {
      mode: '2d',
      reason: unsupportedReason || '3D unsupported on this device; using flat 2D.',
    };
  }

  if (input.lowMemory || input.lowEndMode) {
    return {
      mode: '2d',
      reason: 'Low-memory or low-end device detected; using flat 2D for smooth playback.',
    };
  }

  const brief = input.brief;
  const videoKind = (input.videoKind ?? brief?.videoKind ?? 'other').toString().toLowerCase();
  const subject = input.subject ?? brief?.subject ?? '';
  const metaphors = input.metaphors ?? brief?.metaphors ?? [];
  const mustShow = input.mustShow ?? brief?.mustShow ?? [];
  const userText = input.userText ?? '';
  const hasSubjectSpec = Boolean(brief?.subjectSpec && brief.subjectSpec.parts.length > 0);

  const combinedCorpus = [
    subject,
    ...metaphors,
    ...mustShow,
    userText,
    brief?.visualStrategy ?? '',
    brief?.subjectSpec?.name ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const metaphorsAndMustShow = [...metaphors, ...mustShow, brief?.subjectSpec?.name ?? '']
    .filter(Boolean)
    .join(' ');

  const isAbstractBusiness =
    ABSTRACT_BUSINESS_FINANCE_PATTERN.test(combinedCorpus) ||
    ABSTRACT_BUSINESS_BN_PATTERN.test(combinedCorpus);

  const hasStrong2DCue =
    STRONG_2D_PATTERN.test(combinedCorpus) ||
    (!hasSubjectSpec &&
      (videoKind === 'explainer' || videoKind === 'tutorial' || videoKind === 'news') &&
      /\b(?:steps|rules|tips|checklist|slides|comparison|data|numbers|text)\b/i.test(combinedCorpus));

  const hasPhysicalCue =
    hasSubjectSpec ||
    PHYSICAL_OBJECT_OR_SCENE_PATTERN.test(combinedCorpus) ||
    PHYSICAL_BN_OR_MULTILINGUAL_PATTERN.test(combinedCorpus);

  const hasPhysicalMetaphor =
    hasSubjectSpec || PHYSICAL_METAPHOR_PATTERN.test(metaphorsAndMustShow);

  const isPhysicalAdOrPromo =
    (videoKind === 'ad' || videoKind === 'promo') && hasPhysicalCue && !STRONG_2D_PATTERN.test(combinedCorpus);

  const isCinematicRequest =
    (CINEMATIC_PATTERN.test(combinedCorpus) || CINEMATIC_MULTILINGUAL_PATTERN.test(combinedCorpus)) &&
    !STRONG_2D_PATTERN.test(combinedCorpus);

  if (STRONG_2D_PATTERN.test(userText) || STRONG_2D_PATTERN.test(subject)) {
    return {
      mode: '2d',
      reason: 'Charts, diagrams, UI demos, or typography-led topics render best in flat 2D.',
    };
  }

  if (isAbstractBusiness) {
    if (hasPhysicalMetaphor) {
      return {
        mode: '3d',
        reason: 'Abstract business topic uses concrete physical 3D metaphors (coins, buildings, or bars).',
      };
    }
    return {
      mode: '2d',
      reason: 'Abstract business or finance topic without physical object metaphors uses clean 2D.',
    };
  }

  if (hasStrong2DCue && !isPhysicalAdOrPromo) {
    return {
      mode: '2d',
      reason: 'Structured explainer, data, or UI-focused topic uses crisp flat 2D.',
    };
  }

  if (isPhysicalAdOrPromo) {
    return {
      mode: '3d',
      reason: 'Physical product or vehicle showcase ad fits real-time 3D.',
    };
  }

  if (hasPhysicalCue) {
    return {
      mode: '3d',
      reason: 'Physical objects, vehicles, architecture, or spatial landscapes fit real-time 3D.',
    };
  }

  if (isCinematicRequest) {
    return {
      mode: '3d',
      reason: 'Cinematic studio lighting request fits real-time 3D.',
    };
  }

  return {
    mode: '2d',
    reason: 'Defaulting to flat 2D for clear storytelling and lightweight framing.',
  };
}
