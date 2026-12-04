import type {
  AspectRatio,
  DurationPreset,
  SkillCategory,
  SkillInput,
  SkillPlatform,
  SkillRecord,
} from './types';

export const SKILL_CATEGORIES: readonly SkillCategory[] = [
  'General',
  'Kids Story',
  'Religious Story',
  'Educational Story',
  'Science Story',
  'Music',
  'Business',
  'Technology',
  'Others',
] as const;

export const SKILL_PLATFORMS: readonly SkillPlatform[] = [
  'YouTube Shorts',
  'YouTube Video',
  'TikTok',
  'Instagram Reels',
  'Facebook',
  'Others',
] as const;

export const SKILL_LIMITS = {
  nameMax: 100,
  descriptionMax: 1000,
  polishingPromptMax: 3000,
  maxSkills: 30,
} as const;

export interface PlatformSuggestion {
  aspect: AspectRatio;
  duration: DurationPreset;
  customDurationSeconds?: number;
  maxSeconds?: number;
  label: string;
}

export const PLATFORM_SUGGESTIONS: Record<SkillPlatform, PlatformSuggestion | null> = {
  'YouTube Shorts': {
    aspect: '9:16',
    duration: '60s',
    maxSeconds: 60,
    label: '9:16 · up to 60s',
  },
  'YouTube Video': {
    aspect: '16:9',
    duration: 'custom',
    customDurationSeconds: 120,
    label: '16:9 · 2 min',
  },
  TikTok: {
    aspect: '9:16',
    duration: '30s',
    maxSeconds: 60,
    label: '9:16 · 30s (up to 60s)',
  },
  'Instagram Reels': {
    aspect: '9:16',
    duration: '30s',
    maxSeconds: 60,
    label: '9:16 · 30s (up to 60s)',
  },
  Facebook: {
    aspect: '4:5',
    duration: '60s',
    maxSeconds: 60,
    label: '4:5 · up to 60s',
  },
  Others: null,
};

export const CATEGORY_TRYOUT_SAMPLES: Record<SkillCategory, string> = {
  General:
    'Most people waste their first 30 minutes scrolling on their phone. Try drinking a glass of water and stepping into sunlight before touching any screen — focus improves noticeably within 7 days.',
  'Kids Story':
    'Little rabbit Mimi found a glowing blue acorn under the old banyan tree. Instead of hiding it, she shared the warm light with three shivering sparrows during the winter storm.',
  'Religious Story':
    'When a traveler asked how to find peace amid daily hardship, the wise teacher pointed to a quiet river: patience does not fight the rocks, it flows steadily until the valley opens.',
  'Educational Story':
    'Why do airplanes leave white trails in the sky? Hot water vapor from the jet engines meets freezing air at 35,000 feet and turns instantly into tiny ice crystals called contrails.',
  'Science Story':
    'An octopus has 3 hearts and 9 brains. Two hearts pump blood to the gills, the third pumps it to the body, and two-thirds of its neurons live directly inside its eight arms.',
  Music:
    'Lo-fi beats feel calming because producers keep the tempo around 75 BPM, trim harsh high frequencies, and add subtle vinyl crackle that mimics rain on a quiet evening.',
  Business:
    'A local Dhaka bakery doubled repeat orders in 90 days without spending extra on ads. They simply included a handwritten thank-you card and a 48-hour reorder code in every box.',
  Technology:
    'Your phone camera uses computational photography to merge up to 9 exposures in under 200 milliseconds, keeping bright neon signs crisp while lifting shadow details at night.',
  Others:
    'Three small habits changed how I spend Sunday evenings: prep Monday clothes, write 3 priorities on paper, and set my phone across the room before 10 PM.',
};

export function generateSkillId(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  // RFC4122 v4 fallback for environments without randomUUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function isValidSkillCategory(value: unknown): value is SkillCategory {
  return typeof value === 'string' && (SKILL_CATEGORIES as readonly string[]).includes(value);
}

export function isValidSkillPlatform(value: unknown): value is SkillPlatform {
  return typeof value === 'string' && (SKILL_PLATFORMS as readonly string[]).includes(value);
}

export function normalizeSkillCategory(value: unknown): SkillCategory {
  return isValidSkillCategory(value) ? value : 'General';
}

export function normalizeSkillPlatform(value: unknown): SkillPlatform {
  return isValidSkillPlatform(value) ? value : 'Others';
}

export interface SkillValidationResult {
  valid: boolean;
  errors: {
    name?: string;
    description?: string;
    category?: string;
    targetPlatform?: string;
    polishingPrompt?: string;
    limit?: string;
  };
  normalized?: SkillInput;
}

export function validateSkillInput(
  input: Partial<SkillInput>,
  existingSkills: SkillRecord[] = [],
  editingSkillId?: string | null
): SkillValidationResult {
  const errors: SkillValidationResult['errors'] = {};

  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const polishingPrompt =
    typeof input.polishingPrompt === 'string' ? input.polishingPrompt.trim() : '';

  if (!name) {
    errors.name = 'Skill name is required.';
  } else if (name.length > SKILL_LIMITS.nameMax) {
    errors.name = `Name must be ${SKILL_LIMITS.nameMax} characters or fewer.`;
  }

  if (description.length > SKILL_LIMITS.descriptionMax) {
    errors.description = `Description must be ${SKILL_LIMITS.descriptionMax} characters or fewer.`;
  }

  if (!isValidSkillCategory(input.category)) {
    errors.category = 'Choose a valid category.';
  }

  if (!isValidSkillPlatform(input.targetPlatform)) {
    errors.targetPlatform = 'Choose a valid target platform.';
  }

  if (!polishingPrompt) {
    errors.polishingPrompt = 'Polishing prompt is required.';
  } else if (polishingPrompt.length > SKILL_LIMITS.polishingPromptMax) {
    errors.polishingPrompt = `Polishing prompt must be ${SKILL_LIMITS.polishingPromptMax} characters or fewer.`;
  }

  if (!editingSkillId) {
    const activeCount = existingSkills.filter((s) => !s.deleted).length;
    if (activeCount >= SKILL_LIMITS.maxSkills) {
      errors.limit = `You can save up to ${SKILL_LIMITS.maxSkills} Skills. Delete one to add another.`;
    }
  }

  const valid = Object.keys(errors).length === 0;
  return {
    valid,
    errors,
    ...(valid
      ? {
          normalized: {
            name,
            description,
            category: input.category as SkillCategory,
            targetPlatform: input.targetPlatform as SkillPlatform,
            polishingPrompt,
          },
        }
      : {}),
  };
}

export function createSkillRecord(
  input: SkillInput,
  options?: { id?: string; userId?: string | null; nowIso?: string }
): SkillRecord {
  const nowIso = options?.nowIso || new Date().toISOString();
  return {
    id: options?.id || generateSkillId(),
    userId: options?.userId ?? 'guest',
    name: input.name.trim().slice(0, SKILL_LIMITS.nameMax),
    description: input.description.trim().slice(0, SKILL_LIMITS.descriptionMax),
    category: normalizeSkillCategory(input.category),
    targetPlatform: normalizeSkillPlatform(input.targetPlatform),
    polishingPrompt: input.polishingPrompt.trim().slice(0, SKILL_LIMITS.polishingPromptMax),
    createdAt: nowIso,
    updatedAt: nowIso,
    deleted: false,
    synced: false,
  };
}

export function isDurationWithinPlatformSuggestion(
  duration: DurationPreset,
  customDurationSeconds: number,
  suggestion: PlatformSuggestion
): boolean {
  if (suggestion.maxSeconds) {
    const effectiveSec =
      duration === '15s'
        ? 15
        : duration === '30s'
          ? 30
          : duration === '60s'
            ? 60
            : duration === 'custom'
              ? customDurationSeconds
              : 0;
    if (duration === 'auto') return false;
    return effectiveSec > 0 && effectiveSec <= suggestion.maxSeconds;
  }
  if (suggestion.duration === 'custom' && suggestion.customDurationSeconds) {
    return duration === 'custom' && customDurationSeconds === suggestion.customDurationSeconds;
  }
  return duration === suggestion.duration;
}
