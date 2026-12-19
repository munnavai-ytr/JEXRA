import type { ShortSpec } from '../shortkit/spec/schema.ts';
import type { SetHour } from '../shortkit/engine/sets/types.ts';

export const STORY_DRAFT_KEY = 'jexra.story.draft.v1';

export type StoryDraftStep = 1 | 2 | 3 | 4 | 5;

export interface StoryDraft {
  v: 1;
  savedAt: number;
  step: StoryDraftStep;
  idea: string;
  language: 'en' | 'bn';
  seconds: number;
  setId: string;
  hour: SetHour;
  model: string;
  note: string;
  spec: ShortSpec | null;
}

/**
 * Pure parser that validates a draft payload and guarantees no secret/key field
 * is ever surfaced even if injected externally.
 */
export function parseStoryDraft(raw: string | null | undefined): StoryDraft | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const d = JSON.parse(raw) as Partial<StoryDraft>;
    if (!d || d.v !== 1) return null;
    if (typeof d.idea !== 'string') return null;
    const step: StoryDraftStep =
      d.step === 1 || d.step === 2 || d.step === 3 || d.step === 4 || d.step === 5
        ? d.step
        : 1;
    const language: 'en' | 'bn' = d.language === 'bn' ? 'bn' : 'en';
    const seconds =
      typeof d.seconds === 'number' && Number.isFinite(d.seconds) && d.seconds >= 10 && d.seconds <= 60
        ? Math.round(d.seconds)
        : 20;
    const hour: SetHour =
      d.hour === 'dawn' || d.hour === 'night' ? d.hour : 'afternoon';
    const setId = typeof d.setId === 'string' && d.setId.trim() ? d.setId.trim() : 'auto';
    const model = typeof d.model === 'string' ? d.model.trim() : '';
    const note = typeof d.note === 'string' ? d.note : '';
    const savedAt = typeof d.savedAt === 'number' && Number.isFinite(d.savedAt) ? d.savedAt : Date.now();
    const spec = d.spec && typeof d.spec === 'object' ? (d.spec as ShortSpec) : null;

    return {
      v: 1,
      savedAt,
      step,
      idea: d.idea,
      language,
      seconds,
      setId,
      hour,
      model,
      note,
      spec,
    };
  } catch {
    return null;
  }
}

export function loadStoryDraft(): StoryDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseStoryDraft(window.sessionStorage.getItem(STORY_DRAFT_KEY));
  } catch {
    return null;
  }
}

export function saveStoryDraft(draft: Omit<StoryDraft, 'v' | 'savedAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    // Explicit allowlist — never persists API keys or arbitrary fields.
    const clean: StoryDraft = {
      v: 1,
      savedAt: Date.now(),
      step: draft.step,
      idea: draft.idea,
      language: draft.language,
      seconds: draft.seconds,
      setId: draft.setId,
      hour: draft.hour,
      model: draft.model,
      note: draft.note,
      spec: draft.spec,
    };
    window.sessionStorage.setItem(STORY_DRAFT_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota or privacy-mode errors
  }
}

export function clearStoryDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(STORY_DRAFT_KEY);
  } catch {
    // ignore
  }
}
