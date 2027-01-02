import {
  Beat,
  DurationPref,
  PLAN_LIMITS,
  PlanStage,
  roundOneDecimal,
  VideoPlan,
} from '@/lib/engine/plan';
import { PackSnapshotSchema, type PackSnapshot } from '@/lib/packs/types';
import { parseRememberedVoiceChoice, toPlanVoice, type VoiceChoiceMode } from './voiceChoice';

export const DRAFT_STORAGE_KEY = 'jexra_new_project_draft_v1';
export const MAX_UNDO_VERSIONS = 3;

export type NewProjectStep = 'idea' | 'plan' | 'build' | 'preview';

export interface PlanErrorBanner {
  message: string;
  action: 'settings_keys' | 'model_picker' | 'retry';
}

export interface DraftVoiceMeta {
  assetId: string;
  fileName: string;
  durationSec: number;
}

export interface PersistedDraft {
  projectId?: string;
  idea: string;
  durationPref: DurationPref;
  voiceChoice?: VoiceChoiceMode;
  narrationScript?: string;
  draftVoiceMeta?: DraftVoiceMeta | null;
  plan: VideoPlan | null;
  history: VideoPlan[];
  answers: Record<number, string>;
  modelUsed: string | null;
  confirmedAt?: string;
  packSnapshot?: PackSnapshot | null;
  updatedAt: number;
}

export interface NewProjectState {
  step: NewProjectStep;
  projectId?: string;
  idea: string;
  durationPref: DurationPref;
  voiceChoice: VoiceChoiceMode;
  narrationScript: string;
  draftVoiceMeta: DraftVoiceMeta | null;
  plan: VideoPlan | null;
  history: VideoPlan[];
  fixedNotes: string[];
  warnings: string[];
  lastChanges: string[];
  answers: Record<number, string>;
  reviseInput: string;
  modelUsed: string | null;
  confirmedAt?: string;
  packSnapshot: PackSnapshot | null;

  planning: boolean;
  revising: boolean;
  planStage: PlanStage;
  retryNotice: string | null;
  error: PlanErrorBanner | null;
  savedProjectId?: string;
}

export const INITIAL_NEW_PROJECT_STATE: NewProjectState = {
  step: 'idea',
  idea: '',
  durationPref: 'auto',
  voiceChoice: 'ai',
  narrationScript: '',
  draftVoiceMeta: null,
  plan: null,
  history: [],
  fixedNotes: [],
  warnings: [],
  lastChanges: [],
  answers: {},
  reviseInput: '',
  modelUsed: null,
  packSnapshot: null,
  planning: false,
  revising: false,
  planStage: 'thinking',
  retryNotice: null,
  error: null,
};

function recalcDuration(beats: Beat[]): number {
  return roundOneDecimal(beats.reduce((sum, b) => sum + b.seconds, 0));
}

function withRecalc(plan: VideoPlan, beats: Beat[]): VideoPlan {
  const reindexed = beats.map((b, i) => ({ ...b, id: `b${i + 1}` }));
  return {
    ...plan,
    beats: reindexed,
    format: {
      ...plan.format,
      durationSec: recalcDuration(reindexed),
    },
  };
}

export function fitPlanBeatsToCap(plan: VideoPlan, capSec = PLAN_LIMITS.maxSeconds): VideoPlan {
  const total = recalcDuration(plan.beats);
  if (total <= capSec) return plan;

  const hookMin = plan.beats.length > 0 && capSec >= plan.beats.length + 1 ? 2 : 1;
  const minFor = (idx: number) => (idx === 0 ? hookMin : 1);

  const scaled = plan.beats.map((b, idx) => ({
    ...b,
    seconds: roundOneDecimal(Math.min(30, Math.max(minFor(idx), (b.seconds / total) * capSec))),
  }));

  let diff = roundOneDecimal(capSec - recalcDuration(scaled));
  let guard = 0;
  while (diff < -0.05 && guard < 120) {
    guard += 1;
    const sorted = scaled
      .map((b, idx) => ({ idx, sec: b.seconds }))
      .sort((a, b) => b.sec - a.sec || b.idx - a.idx);
    let moved = false;
    for (const c of sorted) {
      const next = roundOneDecimal(scaled[c.idx].seconds - 0.1);
      if (next >= minFor(c.idx)) {
        scaled[c.idx].seconds = next;
        diff = roundOneDecimal(capSec - recalcDuration(scaled));
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }

  return withRecalc(plan, scaled);
}

export type NewProjectAction =
  | { type: 'SET_IDEA'; idea: string }
  | { type: 'SET_DURATION_PREF'; durationPref: DurationPref }
  | { type: 'SET_VOICE_CHOICE'; voiceChoice: VoiceChoiceMode }
  | { type: 'SET_NARRATION_SCRIPT'; script: string }
  | { type: 'SET_DRAFT_VOICE_META'; meta: DraftVoiceMeta | null }
  | { type: 'START_PLANNING' }
  | { type: 'SET_STAGE'; stage: PlanStage }
  | { type: 'SET_RETRY_NOTICE'; notice: string | null }
  | { type: 'PLAN_FAILED'; error: PlanErrorBanner }
  | { type: 'PLAN_CANCELED' }
  | {
      type: 'PLAN_SUCCEEDED';
      plan: VideoPlan;
      fixed: string[];
      warnings: string[];
      model: string | null;
      packSnapshot?: PackSnapshot | null;
    }
  | { type: 'SET_PACK_SNAPSHOT'; packSnapshot: PackSnapshot | null }
  | { type: 'START_REVISING' }
  | {
      type: 'REVISE_SUCCEEDED';
      plan: VideoPlan;
      fixed: string[];
      warnings: string[];
      changes: string[];
      model: string | null;
    }
  | { type: 'REVISE_FAILED'; error: PlanErrorBanner }
  | { type: 'UNDO_PLAN' }
  | { type: 'SET_REVISE_INPUT'; value: string }
  | { type: 'SET_ANSWER'; index: number; value: string }
  | { type: 'UPDATE_PLAN_META'; patch: Partial<Pick<VideoPlan, 'title' | 'logline' | 'tone'>> }
  | { type: 'UPDATE_PACING'; pacing: VideoPlan['style']['pacing'] }
  | { type: 'UPDATE_VOICE'; voice: VideoPlan['needs']['voice'] }
  | { type: 'UPDATE_BEAT'; index: number; patch: Partial<Omit<Beat, 'id'>> }
  | { type: 'MOVE_BEAT'; index: number; direction: 'up' | 'down' }
  | { type: 'DELETE_BEAT'; index: number }
  | { type: 'ADD_BEAT_AFTER'; index: number }
  | { type: 'FIT_TO_60' }
  | { type: 'SET_PREVIEW_PLAN'; plan: VideoPlan }
  | { type: 'GO_TO_STEP'; step: 'idea' | 'plan' | 'build' | 'preview' }
  | { type: 'CONFIRM_SAVED'; projectId: string; confirmedAt: string }
  | { type: 'ENTER_PREVIEW'; projectId?: string }
  | { type: 'SET_PROJECT_ID'; projectId: string }
  | { type: 'LOAD_DRAFT'; draft: PersistedDraft }
  | { type: 'RESET' };

export function newProjectReducer(
  state: NewProjectState,
  action: NewProjectAction
): NewProjectState {
  switch (action.type) {
    case 'SET_IDEA':
      return {
        ...state,
        idea: action.idea.slice(0, PLAN_LIMITS.ideaMaxChars),
        error: null,
      };
    case 'SET_DURATION_PREF':
      return { ...state, durationPref: action.durationPref };
    case 'SET_VOICE_CHOICE':
      return {
        ...state,
        voiceChoice: action.voiceChoice,
        ...(state.plan
          ? {
              plan: {
                ...state.plan,
                needs: { ...state.plan.needs, voice: toPlanVoice(action.voiceChoice) },
              },
              confirmedAt: undefined,
            }
          : {}),
      };
    case 'SET_NARRATION_SCRIPT':
      return {
        ...state,
        narrationScript: action.script.slice(0, PLAN_LIMITS.narrationScriptMaxChars),
      };
    case 'SET_DRAFT_VOICE_META':
      return {
        ...state,
        draftVoiceMeta: action.meta,
      };
    case 'START_PLANNING':
      return {
        ...state,
        planning: true,
        planStage: 'thinking',
        retryNotice: null,
        error: null,
      };
    case 'SET_STAGE':
      return { ...state, planStage: action.stage };
    case 'SET_RETRY_NOTICE':
      return { ...state, retryNotice: action.notice };
    case 'PLAN_FAILED':
      return {
        ...state,
        planning: false,
        retryNotice: null,
        error: action.error,
      };
    case 'PLAN_CANCELED':
      return {
        ...state,
        planning: false,
        revising: false,
        retryNotice: null,
        error: null,
      };
    case 'PLAN_SUCCEEDED':
      return {
        ...state,
        step: 'plan',
        planning: false,
        revising: false,
        retryNotice: null,
        error: null,
        plan: action.plan,
        history: [],
        fixedNotes: action.fixed,
        warnings: action.warnings,
        lastChanges: [],
        answers: {},
        reviseInput: '',
        modelUsed: action.model,
        packSnapshot:
          action.packSnapshot !== undefined ? action.packSnapshot : state.packSnapshot,
        confirmedAt: undefined,
      };
    case 'SET_PACK_SNAPSHOT':
      return { ...state, packSnapshot: action.packSnapshot };
    case 'START_REVISING':
      return {
        ...state,
        revising: true,
        planStage: 'thinking',
        retryNotice: null,
        error: null,
      };
    case 'REVISE_SUCCEEDED': {
      const nextHistory = state.plan
        ? [state.plan, ...state.history].slice(0, MAX_UNDO_VERSIONS)
        : state.history;
      return {
        ...state,
        revising: false,
        retryNotice: null,
        error: null,
        plan: action.plan,
        history: nextHistory,
        fixedNotes: action.fixed,
        warnings: action.warnings,
        lastChanges: action.changes,
        reviseInput: '',
        modelUsed: action.model ?? state.modelUsed,
        confirmedAt: undefined,
      };
    }
    case 'REVISE_FAILED':
      return {
        ...state,
        revising: false,
        retryNotice: null,
        error: action.error,
      };
    case 'UNDO_PLAN': {
      if (state.history.length === 0) return state;
      const [prev, ...rest] = state.history;
      return {
        ...state,
        plan: prev,
        history: rest,
        lastChanges: ['Restored previous plan version'],
        confirmedAt: undefined,
      };
    }
    case 'SET_REVISE_INPUT':
      return { ...state, reviseInput: action.value };
    case 'SET_ANSWER':
      return {
        ...state,
        answers: { ...state.answers, [action.index]: action.value },
      };
    case 'UPDATE_PLAN_META': {
      if (!state.plan) return state;
      return {
        ...state,
        plan: { ...state.plan, ...action.patch },
        confirmedAt: undefined,
      };
    }
    case 'UPDATE_PACING': {
      if (!state.plan) return state;
      return {
        ...state,
        plan: {
          ...state.plan,
          style: { ...state.plan.style, pacing: action.pacing },
        },
        confirmedAt: undefined,
      };
    }
    case 'UPDATE_VOICE': {
      if (!state.plan) return state;
      const nextChoice: VoiceChoiceMode =
        action.voice === 'user' ? 'upload' : action.voice === 'none' ? 'none' : 'ai';
      return {
        ...state,
        voiceChoice: nextChoice,
        plan: {
          ...state.plan,
          needs: { ...state.plan.needs, voice: action.voice },
        },
        confirmedAt: undefined,
      };
    }
    case 'UPDATE_BEAT': {
      if (!state.plan) return state;
      const beats = state.plan.beats.map((b, i) => {
        if (i !== action.index) return b;
        const nextSeconds =
          action.patch.seconds !== undefined
            ? roundOneDecimal(Math.min(30, Math.max(1, action.patch.seconds)))
            : b.seconds;
        return {
          ...b,
          ...action.patch,
          seconds: nextSeconds,
        };
      });
      return {
        ...state,
        plan: withRecalc(state.plan, beats),
        confirmedAt: undefined,
      };
    }
    case 'MOVE_BEAT': {
      if (!state.plan) return state;
      const target = action.direction === 'up' ? action.index - 1 : action.index + 1;
      if (target < 0 || target >= state.plan.beats.length) return state;
      const beats = [...state.plan.beats];
      const [moved] = beats.splice(action.index, 1);
      beats.splice(target, 0, moved);
      return {
        ...state,
        plan: withRecalc(state.plan, beats),
        confirmedAt: undefined,
      };
    }
    case 'DELETE_BEAT': {
      if (!state.plan || state.plan.beats.length <= PLAN_LIMITS.minBeats) return state;
      const beats = state.plan.beats.filter((_, i) => i !== action.index);
      return {
        ...state,
        plan: withRecalc(state.plan, beats),
        confirmedAt: undefined,
      };
    }
    case 'ADD_BEAT_AFTER': {
      if (!state.plan || state.plan.beats.length >= PLAN_LIMITS.maxBeats) return state;
      const newBeat: Beat = {
        id: 'b_new',
        title: `Beat ${action.index + 2}`,
        seconds: 3,
        narration: '',
        visuals: '',
      };
      const beats = [...state.plan.beats];
      beats.splice(action.index + 1, 0, newBeat);
      return {
        ...state,
        plan: withRecalc(state.plan, beats),
        confirmedAt: undefined,
      };
    }
    case 'FIT_TO_60': {
      if (!state.plan) return state;
      return {
        ...state,
        plan: fitPlanBeatsToCap(state.plan, PLAN_LIMITS.maxSeconds),
        confirmedAt: undefined,
      };
    }
    case 'SET_PREVIEW_PLAN': {
      return {
        ...state,
        plan: action.plan,
      };
    }
    case 'GO_TO_STEP': {
      // Never allow jumping forward to 'plan', 'build', or 'preview' when no plan exists.
      if ((action.step === 'plan' || action.step === 'build' || action.step === 'preview') && !state.plan) {
        return state;
      }
      return { ...state, step: action.step, error: null };
    }
    case 'SET_PROJECT_ID':
      return { ...state, projectId: action.projectId };
    case 'CONFIRM_SAVED':
      return {
        ...state,
        step: 'build',
        projectId: action.projectId,
        savedProjectId: action.projectId,
        confirmedAt: action.confirmedAt,
        error: null,
      };
    case 'ENTER_PREVIEW':
      return {
        ...state,
        step: 'preview',
        projectId: action.projectId ?? state.projectId,
        savedProjectId: action.projectId ?? state.savedProjectId,
        error: null,
      };
    case 'LOAD_DRAFT':
      return {
        ...INITIAL_NEW_PROJECT_STATE,
        step: action.draft.plan ? 'plan' : 'idea',
        projectId: action.draft.projectId,
        idea: action.draft.idea,
        durationPref: action.draft.durationPref,
        voiceChoice: action.draft.voiceChoice
          ? parseRememberedVoiceChoice(action.draft.voiceChoice)
          : action.draft.plan
            ? action.draft.plan.needs.voice === 'user'
              ? 'upload'
              : action.draft.plan.needs.voice === 'none'
                ? 'none'
                : 'ai'
            : 'ai',
        narrationScript:
          typeof action.draft.narrationScript === 'string'
            ? action.draft.narrationScript.slice(0, PLAN_LIMITS.narrationScriptMaxChars)
            : '',
        draftVoiceMeta: action.draft.draftVoiceMeta ?? null,
        plan: action.draft.plan,
        history: action.draft.history.slice(0, MAX_UNDO_VERSIONS),
        answers: action.draft.answers ?? {},
        modelUsed: action.draft.modelUsed ?? null,
        packSnapshot: action.draft.packSnapshot ?? null,
        confirmedAt: action.draft.confirmedAt,
      };
    case 'RESET':
      return { ...INITIAL_NEW_PROJECT_STATE };
    default:
      return state;
  }
}

export function composeReviseInstruction(
  baseInstruction: string,
  questions: readonly string[] | undefined,
  answers: Record<number, string>
): string {
  const parts: string[] = [];
  const trimmedBase = baseInstruction.trim();
  if (trimmedBase) {
    parts.push(trimmedBase);
  }
  if (questions && questions.length > 0) {
    const answered = questions
      .map((q, idx) => {
        const a = (answers[idx] || '').trim();
        return a ? `Q: ${q} -> A: ${a}` : '';
      })
      .filter(Boolean);
    if (answered.length > 0) {
      parts.push(`Answers to your questions:\n${answered.join('\n')}`);
    }
  }
  return parts.join('\n\n').trim();
}

export function readPersistedDraft(): PersistedDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.idea !== 'string') return null;
    return {
      projectId: typeof obj.projectId === 'string' ? obj.projectId : undefined,
      idea: obj.idea,
      durationPref:
        obj.durationPref === 15 || obj.durationPref === 30 || obj.durationPref === 60
          ? obj.durationPref
          : 'auto',
      voiceChoice:
        obj.voiceChoice === 'ai' || obj.voiceChoice === 'upload' || obj.voiceChoice === 'none'
          ? obj.voiceChoice
          : undefined,
      narrationScript:
        typeof obj.narrationScript === 'string'
          ? obj.narrationScript.slice(0, PLAN_LIMITS.narrationScriptMaxChars)
          : undefined,
      draftVoiceMeta: (() => {
        const m = obj.draftVoiceMeta as Record<string, unknown> | undefined;
        if (
          m &&
          typeof m === 'object' &&
          typeof m.assetId === 'string' &&
          typeof m.fileName === 'string' &&
          typeof m.durationSec === 'number' &&
          Number.isFinite(m.durationSec)
        ) {
          return {
            assetId: m.assetId,
            fileName: m.fileName,
            durationSec: m.durationSec,
          };
        }
        return null;
      })(),
      plan: (obj.plan as VideoPlan | null) ?? null,
      history: Array.isArray(obj.history) ? (obj.history as VideoPlan[]).slice(0, MAX_UNDO_VERSIONS) : [],
      answers:
        obj.answers && typeof obj.answers === 'object'
          ? (obj.answers as Record<number, string>)
          : {},
      modelUsed: typeof obj.modelUsed === 'string' ? obj.modelUsed : null,
      confirmedAt: typeof obj.confirmedAt === 'string' ? obj.confirmedAt : undefined,
      packSnapshot: (() => {
        if (!obj.packSnapshot || typeof obj.packSnapshot !== 'object') return null;
        const parsed = PackSnapshotSchema.safeParse(obj.packSnapshot);
        return parsed.success ? parsed.data : null;
      })(),
      updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function writePersistedDraft(draft: PersistedDraft): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearPersistedDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
