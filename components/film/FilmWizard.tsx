'use client';

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, FileAudio2 } from 'lucide-react';
import { KeyPickerSheet } from '@/components/new/KeyPickerSheet';
import { LeaveConfirmSheet } from '@/components/new/LeaveConfirmSheet';
import { ModelPickerSheet } from '@/components/new/ModelPickerSheet';
import { AddKeyFlow } from '@/components/settings/keys/AddKeyFlow';
import { createChatClient } from '@/lib/ai/client';
import { keyVault } from '@/lib/ai/keyVault';
import type { ChatProgress, SavedKey } from '@/lib/ai/types';
import { trackFunnel } from '@/lib/ai/usage/share';
import { mapAnalysisError, runAnalysis, type AnalysisError } from '@/lib/film/analysis';
import { fallbackAnalysis } from '@/lib/film/analysis/fallback';
import { alignScript } from '@/lib/film/audio/align';
import { computeScriptHash, effectiveScriptHash } from '@/lib/film/castLooks';
import {
  applyAddCharacter,
  applyPatchCharacter,
  applyRemoveCharacter,
  applySceneLocation,
  applySetAutoAi,
  clampStepForDraft,
  hasManualCharacterEdits,
  type AddCharacterInput,
  type PatchCharacterInput,
} from '@/lib/film/reducerHelpers';
import {
  createEmptyDraft,
  deleteAsset,
  deleteDraft,
  isDraftMeaningful,
  isFilmStoragePersistent,
  loadLatestDraft,
  pruneFilmStorage,
  saveDraft,
} from '@/lib/film/store';
import { detectLanguage } from '@/lib/film/text/lang';
import { splitSentences } from '@/lib/film/text/sentences';
import {
  computePlanBasedOn,
  createInitialPlan,
  isPlanStale as checkPlanStale,
  mapPlanErrorMessage,
  planAll,
  rebuildBasicScene,
  replanScene,
} from '@/lib/film/plan';
import { applyShotEdit, type ShotEditPatch } from '@/lib/film/plan/edit';
import { buildTimeline } from '@/lib/film/plan/timeline';
import {
  FILM_LIMITS,
  FILM_STEPS_ORDER,
  formatMmSs,
  type CharRole,
  type FilmDraft,
  type FilmHour,
  type FilmPlan,
  type FilmSetId,
  type FilmStep,
  type ScenePlan,
  type ScriptAnalysis,
  type TimingResult,
  type VoiceAnalysis,
  type VoiceInfo,
} from '@/lib/film/types';
import { ComingNextStep } from './ComingNextStep';
import { FilmStepper } from './FilmStepper';
import { CharactersStep } from './steps/CharactersStep';
import { PlanStep } from './steps/PlanStep';
import { ScriptVoiceStep } from './steps/ScriptVoiceStep';
import { resolveModelForKey, useAiSelection } from './useAiSelection';

interface WizardState {
  draft: FilmDraft;
  maxReached: number;
  busy: boolean;
  error: string | null;
}

type WizardAction =
  | { type: 'LOAD'; draft: FilmDraft }
  | { type: 'PATCH'; patch: Partial<FilmDraft>; now: number }
  | { type: 'SET_STEP'; step: FilmStep; now: number }
  | {
      type: 'SET_VOICE';
      voice: VoiceInfo | undefined;
      voiceAnalysis: VoiceAnalysis | undefined;
      timing: TimingResult | undefined;
      now: number;
    }
  | { type: 'SET_TIMING'; timing: TimingResult | undefined; nudged?: boolean; now: number }
  | { type: 'SET_ANALYSIS'; analysis: ScriptAnalysis; now: number }
  | { type: 'PATCH_CHARACTER'; characterId: string; patch: PatchCharacterInput; now: number }
  | { type: 'ADD_CHARACTER_INPUT'; input: AddCharacterInput; now: number }
  | { type: 'REMOVE_CHARACTER'; characterId: string; now: number }
  | { type: 'SET_AUTO_AI'; autoAi: boolean; now: number }
  | { type: 'SET_SCENE_LOCATION'; sceneId: string; setId: FilmSetId; hour: FilmHour; now: number }
  | { type: 'ACCEPT_STALE_ANALYSIS'; hash: string; bounds?: Array<[number, number]>; now: number }
  | { type: 'CONFIRM_CHARACTERS'; now: number }
  | { type: 'SET_PLAN'; plan: FilmPlan; now: number }
  | { type: 'PATCH_SCENE_PLAN'; scenePlan: ScenePlan; editedPlan?: boolean; now: number }
  | { type: 'SET_PLAN_CONFIRMED'; confirmed: boolean; step?: FilmStep; now: number }
  | { type: 'SET_BUSY'; busy: boolean }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'RESET'; draft: FilmDraft };

function reducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'LOAD': {
      const clampedStep = clampStepForDraft(action.draft);
      const nextDraft: FilmDraft =
        clampedStep === action.draft.step
          ? action.draft
          : { ...action.draft, step: clampedStep };
      const idx = Math.max(0, FILM_STEPS_ORDER.indexOf(clampedStep));
      return {
        draft: nextDraft,
        maxReached: idx,
        busy: false,
        error: null,
      };
    }
    case 'PATCH': {
      const scriptEdited =
        action.patch.scriptText !== undefined &&
        action.patch.scriptText !== state.draft.scriptText;
      return {
        ...state,
        draft: {
          ...state.draft,
          ...action.patch,
          ...(scriptEdited ? { characterStepConfirmed: undefined, planConfirmed: undefined } : {}),
          updatedAt: action.now,
        },
      };
    }
    case 'SET_STEP': {
      const idx = Math.max(0, FILM_STEPS_ORDER.indexOf(action.step));
      return {
        ...state,
        draft: { ...state.draft, step: action.step, updatedAt: action.now },
        maxReached: Math.max(state.maxReached, idx),
        error: null,
      };
    }
    case 'SET_VOICE':
      return {
        ...state,
        draft: {
          ...state.draft,
          voice: action.voice,
          voiceAnalysis: action.voiceAnalysis,
          timing: action.timing,
          timingNudged: false,
          characterStepConfirmed: undefined,
          planConfirmed: undefined,
          updatedAt: action.now,
        },
        error: null,
      };
    case 'SET_TIMING':
      return {
        ...state,
        draft: {
          ...state.draft,
          timing: action.timing,
          ...(action.nudged !== undefined ? { timingNudged: action.nudged } : {}),
          characterStepConfirmed: undefined,
          planConfirmed: undefined,
          updatedAt: action.now,
        },
      };
    case 'SET_ANALYSIS':
      return {
        ...state,
        draft: {
          ...state.draft,
          analysis: action.analysis,
          scriptHash: action.analysis.scriptHash,
          characterStepConfirmed: undefined,
          planConfirmed: undefined,
          updatedAt: action.now,
        },
        error: null,
      };
    case 'PATCH_CHARACTER': {
      if (!state.draft.analysis) return state;
      const res = applyPatchCharacter(
        state.draft.analysis,
        action.characterId,
        action.patch,
        state.draft.scriptText,
        state.draft.timing
      );
      if (res.error) return state;
      return {
        ...state,
        draft: { ...state.draft, analysis: res.analysis, updatedAt: action.now },
      };
    }
    case 'ADD_CHARACTER_INPUT': {
      if (!state.draft.analysis) return state;
      const res = applyAddCharacter(
        state.draft.analysis,
        action.input,
        state.draft.scriptText,
        state.draft.timing
      );
      if (res.error) return state;
      return {
        ...state,
        draft: { ...state.draft, analysis: res.analysis, updatedAt: action.now },
      };
    }
    case 'REMOVE_CHARACTER': {
      if (!state.draft.analysis) return state;
      const next = applyRemoveCharacter(state.draft.analysis, action.characterId);
      return {
        ...state,
        draft: { ...state.draft, analysis: next, updatedAt: action.now },
      };
    }
    case 'SET_AUTO_AI': {
      if (!state.draft.analysis) return state;
      const next = applySetAutoAi(state.draft.analysis, action.autoAi);
      return {
        ...state,
        draft: { ...state.draft, analysis: next, planConfirmed: undefined, updatedAt: action.now },
      };
    }
    case 'SET_SCENE_LOCATION': {
      if (!state.draft.analysis) return state;
      const next = applySceneLocation(
        state.draft.analysis,
        action.sceneId,
        action.setId,
        action.hour
      );
      return {
        ...state,
        draft: { ...state.draft, analysis: next, planConfirmed: undefined, updatedAt: action.now },
      };
    }
    case 'ACCEPT_STALE_ANALYSIS': {
      if (!state.draft.analysis) return state;
      const nextAnalysis: ScriptAnalysis = {
        ...state.draft.analysis,
        scriptHash: action.hash,
        ...(action.bounds ? { analyzedBounds: action.bounds } : {}),
      };
      return {
        ...state,
        draft: {
          ...state.draft,
          analysis: nextAnalysis,
          scriptHash: action.hash,
          updatedAt: action.now,
        },
        error: null,
      };
    }
    case 'CONFIRM_CHARACTERS': {
      const planIdx = FILM_STEPS_ORDER.indexOf('plan');
      return {
        ...state,
        draft: {
          ...state.draft,
          characterStepConfirmed: true,
          step: 'plan',
          updatedAt: action.now,
        },
        maxReached: Math.max(state.maxReached, planIdx),
        error: null,
      };
    }
    case 'SET_PLAN':
      return {
        ...state,
        draft: {
          ...state.draft,
          plan: action.plan,
          planConfirmed: undefined,
          updatedAt: action.now,
        },
        error: null,
      };
    case 'PATCH_SCENE_PLAN': {
      if (!state.draft.plan) return state;
      const nextScenes = state.draft.plan.scenes.map((sc) =>
        sc.sceneId === action.scenePlan.sceneId ? action.scenePlan : sc
      );
      const nextPlan: FilmPlan = {
        ...state.draft.plan,
        scenes: nextScenes,
        edited: action.editedPlan ?? nextScenes.some((s) => s.edited),
      };
      return {
        ...state,
        draft: {
          ...state.draft,
          plan: nextPlan,
          planConfirmed: undefined,
          updatedAt: action.now,
        },
      };
    }
    case 'SET_PLAN_CONFIRMED': {
      const nextStep = action.step ?? state.draft.step;
      const stepIdx = FILM_STEPS_ORDER.indexOf(nextStep);
      return {
        ...state,
        draft: {
          ...state.draft,
          planConfirmed: action.confirmed,
          step: nextStep,
          updatedAt: action.now,
        },
        maxReached: Math.max(state.maxReached, stepIdx),
        error: null,
      };
    }
    case 'SET_BUSY':
      return { ...state, busy: action.busy };
    case 'SET_ERROR':
      return { ...state, error: action.error };
    case 'RESET':
      return { draft: action.draft, maxReached: 0, busy: false, error: null };
  }
}

function isVoiceStepValid(draft: FilmDraft): boolean {
  return (
    draft.scriptText.trim().length >= FILM_LIMITS.minScriptChars &&
    Boolean(draft.voice && draft.voiceAnalysis)
  );
}

export function FilmWizard() {
  const router = useRouter();
  const ai = useAiSelection();
  const aiRef = useRef(ai);
  useEffect(() => {
    aiRef.current = ai;
  }, [ai]);

  const [state, dispatch] = useReducer(reducer, undefined, () => ({
    draft: createEmptyDraft(),
    maxReached: 0,
    busy: false,
    error: null,
  }));

  const [draftHydrated, setDraftHydrated] = useState(false);
  const [pendingResume, setPendingResume] = useState<FilmDraft | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [reanalyzeConfirmOpen, setReanalyzeConfirmOpen] = useState(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  // N2 AI analysis transient state
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState<ChatProgress | null>(null);
  const [analysisError, setAnalysisError] = useState<AnalysisError | null>(null);

  // N3 Plan transient state
  const [planning, setPlanning] = useState(false);
  const [activeSceneIds, setActiveSceneIds] = useState<string[]>([]);
  const [replanningSceneId, setReplanningSceneId] = useState<string | null>(null);
  const [planProgress, setPlanProgress] = useState<ChatProgress | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [replanConfirmOpen, setReplanConfirmOpen] = useState(false);

  // K1 sheets
  const [keyPickerOpen, setKeyPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [addKeyOpen, setAddKeyOpen] = useState(false);
  const [replaceKeyTarget, setReplaceKeyTarget] = useState<SavedKey | null>(null);

  const hydratedRef = useRef(false);
  const persistedDraftRef = useRef(false);
  const draftRef = useRef<FilmDraft>(state.draft);
  const busyRef = useRef(state.busy);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceFunnelSentRef = useRef(false);
  const charFunnelSentRef = useRef(false);
  const planFunnelSentRef = useRef(false);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const inFlightAnalysisRef = useRef(false);
  const autoAnalyzedHashRef = useRef<string | null>(null);
  const planAbortRef = useRef<AbortController | null>(null);
  const inFlightPlanRef = useRef(false);
  const autoPlannedBasedOnRef = useRef<string | null>(null);
  const lastPlanSaveAtRef = useRef(0);

  useEffect(() => {
    draftRef.current = state.draft;
  }, [state.draft]);

  useEffect(() => {
    busyRef.current = state.busy;
  }, [state.busy]);

  // Cleanup in-flight analysis & planning on unmount
  useEffect(() => {
    return () => {
      analysisAbortRef.current?.abort();
      planAbortRef.current?.abort();
    };
  }, []);

  // Initial load + storage pruning with 3 s timeout fallback
  useEffect(() => {
    let active = true;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const loadTask = (async () => {
      const latest = await loadLatestDraft();
      if (!active) return;
      await pruneFilmStorage({ currentDraftId: latest?.id });
      if (!active) return;
      if (!isFilmStoragePersistent()) {
        setStorageWarning("Draft won't survive a reload on this browser.");
      }
      if (latest && isDraftMeaningful(latest)) {
        persistedDraftRef.current = true;
        setPendingResume(latest);
      } else {
        hydratedRef.current = true;
      }
      setDraftHydrated(true);
    })();

    const timeoutTask = new Promise<void>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('IDB timeout')), 3000);
    });

    Promise.race([loadTask, timeoutTask])
      .catch(() => {
        if (!active) return;
        hydratedRef.current = true;
        setDraftHydrated(true);
        setStorageWarning("Couldn't read browser draft storage. Working in temporary session mode.");
      })
      .finally(() => {
        if (timeoutId) clearTimeout(timeoutId);
      });

    return () => {
      active = false;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  const flushSaveNow = useCallback(async (override?: FilmDraft): Promise<boolean> => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const target = override ?? draftRef.current;
    if (!isDraftMeaningful(target)) {
      dirtyRef.current = false;
      if (persistedDraftRef.current) {
        persistedDraftRef.current = false;
        try {
          await deleteDraft(target.id);
        } catch {
          // ignore cleanup failure
        }
      }
      return true;
    }

    dirtyRef.current = false;
    try {
      const res = await saveDraft(target);
      persistedDraftRef.current = res.saved;
      if (res.droppedSections) {
        setStorageWarning('Some draft details were trimmed to fit storage.');
      } else if (!isFilmStoragePersistent()) {
        setStorageWarning("Draft won't survive a reload on this browser.");
      }
      return res.saved;
    } catch {
      setStorageWarning("Couldn't save your draft right now.");
      return false;
    }
  }, []);

  const scheduleAutosave = useCallback(() => {
    if (!hydratedRef.current) return;
    dirtyRef.current = true;
    if (busyRef.current) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      if (!busyRef.current) {
        void flushSaveNow();
      }
    }, 800);
  }, [flushSaveNow]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    if (isDraftMeaningful(state.draft) || persistedDraftRef.current) {
      scheduleAutosave();
    }
  }, [state.draft, scheduleAutosave]);

  // Flush pending autosave when busy finishes
  useEffect(() => {
    if (!state.busy && hydratedRef.current && dirtyRef.current) {
      scheduleAutosave();
    }
  }, [state.busy, scheduleAutosave]);

  // Flush on pagehide, visibilitychange (hidden), and unmount
  useEffect(() => {
    const flushIfDirty = () => {
      if (hydratedRef.current && dirtyRef.current && !busyRef.current) {
        void flushSaveNow();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushIfDirty();
    };
    const onPageHide = () => {
      flushIfDirty();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      flushIfDirty();
    };
  }, [flushSaveNow]);

  const executeAnalysis = useCallback(
    async (overrideKey?: SavedKey | null, overrideModelId?: string) => {
      if (inFlightAnalysisRef.current) return;
      const targetDraft = draftRef.current;
      const timing = targetDraft.timing;
      if (!timing || timing.sentences.length === 0) return;

      const curAi = aiRef.current;
      const key = overrideKey ?? curAi.activeKey;
      const modelId = overrideModelId ?? curAi.activeModelId;
      if (!key) {
        setAddKeyOpen(true);
        return;
      }
      if (!overrideKey && curAi.missingSecrets[key.id]) {
        setReplaceKeyTarget(key);
        setAddKeyOpen(true);
        return;
      }
      if (!modelId) {
        setModelPickerOpen(true);
        return;
      }

      analysisAbortRef.current?.abort();
      const controller = new AbortController();
      analysisAbortRef.current = controller;
      inFlightAnalysisRef.current = true;
      setAnalyzing(true);
      setAnalysisProgress(null);
      setAnalysisError(null);

      try {
        const secret = await keyVault.getSecret(key.id);
        if (controller.signal.aborted) {
          autoAnalyzedHashRef.current = null;
          return;
        }
        if (!secret) {
          setReplaceKeyTarget(key);
          setAddKeyOpen(true);
          return;
        }

        const client = createChatClient(key, secret);
        const result = await runAnalysis({
          client,
          modelId,
          scriptText: targetDraft.scriptText,
          timing,
          voiceAnalysis: targetDraft.voiceAnalysis,
          language: targetDraft.language,
          signal: controller.signal,
          onProgress: (p) => setAnalysisProgress(p),
        });
        if (controller.signal.aborted) {
          autoAnalyzedHashRef.current = null;
          return;
        }

        autoAnalyzedHashRef.current = result.scriptHash;
        const now = Date.now();
        dispatch({ type: 'SET_ANALYSIS', analysis: result, now });
        void flushSaveNow({
          ...draftRef.current,
          analysis: result,
          scriptHash: result.scriptHash,
          characterStepConfirmed: undefined,
          updatedAt: now,
        });
        void curAi.touchKeyUsed(key.id, modelId);
        void curAi.recordTest(key.id, { ok: true });
        try {
          trackFunnel('analysis_ok', targetDraft.id);
        } catch {
          // ignore telemetry errors
        }
      } catch (err) {
        if (controller.signal.aborted) {
          autoAnalyzedHashRef.current = null;
          return;
        }
        const mapped = mapAnalysisError(err);
        if (mapped.kind === 'abort') {
          autoAnalyzedHashRef.current = null;
          return;
        }
        setAnalysisError(mapped);
        if (mapped.kind === 'auth') {
          void curAi.recordTest(key.id, { ok: false, error: mapped.friendlyMessage });
        }
      } finally {
        if (analysisAbortRef.current === controller) {
          analysisAbortRef.current = null;
          inFlightAnalysisRef.current = false;
          setAnalyzing(false);
          setAnalysisProgress(null);
        }
      }
    },
    [flushSaveNow]
  );

  const handleCancelAnalysis = useCallback(() => {
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
    inFlightAnalysisRef.current = false;
    autoAnalyzedHashRef.current = null;
    setAnalyzing(false);
    setAnalysisProgress(null);
  }, []);

  const handleUseFallback = useCallback(() => {
    const targetDraft = draftRef.current;
    if (!targetDraft.timing) return;
    handleCancelAnalysis();
    setAnalysisError(null);
    const fb = fallbackAnalysis({
      scriptText: targetDraft.scriptText,
      timing: targetDraft.timing,
      voiceAnalysis: targetDraft.voiceAnalysis,
      language: targetDraft.language,
    });
    autoAnalyzedHashRef.current = fb.scriptHash;
    const now = Date.now();
    dispatch({ type: 'SET_ANALYSIS', analysis: fb, now });
    void flushSaveNow({
      ...draftRef.current,
      analysis: fb,
      scriptHash: fb.scriptHash,
      characterStepConfirmed: undefined,
      updatedAt: now,
    });
  }, [flushSaveNow, handleCancelAnalysis]);

  const currentScriptHash = useMemo(
    () => effectiveScriptHash(state.draft.scriptText, state.draft.timing, state.draft.analysis),
    [state.draft.scriptText, state.draft.timing, state.draft.analysis]
  );

  const isAnalysisStale = Boolean(
    state.draft.analysis && state.draft.analysis.scriptHash !== currentScriptHash
  );

  // Auto-run analysis on entering Characters when no existing analysis exists (or unedited analysis is stale)
  useEffect(() => {
    if (state.draft.step !== 'characters') return;
    if (!hydratedRef.current || !ai.hydrated) return;
    if (analyzing || inFlightAnalysisRef.current || reanalyzeConfirmOpen || analysisError) return;
    if (!state.draft.timing || state.draft.timing.sentences.length === 0) return;

    const existing = state.draft.analysis;
    if (existing && existing.scriptHash === currentScriptHash) {
      return;
    }
    if (autoAnalyzedHashRef.current === currentScriptHash) {
      return;
    }
    // If user manually edited cast/scenes and it became stale, let the inline amber banner prompt them cleanly
    if (existing && hasManualCharacterEdits(existing)) {
      return;
    }
    if (!ai.isReady) {
      return;
    }

    autoAnalyzedHashRef.current = currentScriptHash;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void executeAnalysis();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    state.draft.step,
    state.draft.timing,
    state.draft.analysis,
    currentScriptHash,
    ai.hydrated,
    ai.isReady,
    analyzing,
    reanalyzeConfirmOpen,
    analysisError,
    executeAnalysis,
  ]);

  const isPlanStale = useMemo(
    () => checkPlanStale(state.draft.plan, state.draft),
    [state.draft]
  );

  const executePlan = useCallback(
    async (opts?: {
      forceFresh?: boolean;
      basicOnly?: boolean;
      overrideKey?: SavedKey | null;
      overrideModelId?: string;
    }) => {
      if (inFlightPlanRef.current) return;
      const targetDraft = draftRef.current;
      if (!targetDraft.analysis || !targetDraft.timing) return;

      const curAi = aiRef.current;
      const basicOnly = Boolean(opts?.basicOnly);
      const key = opts?.overrideKey ?? curAi.activeKey;
      const modelId = opts?.overrideModelId ?? curAi.activeModelId;

      if (!basicOnly) {
        if (!key) {
          setAddKeyOpen(true);
          return;
        }
        if (!opts?.overrideKey && curAi.missingSecrets[key.id]) {
          setReplaceKeyTarget(key);
          setAddKeyOpen(true);
          return;
        }
        if (!modelId) {
          setModelPickerOpen(true);
          return;
        }
      }

      planAbortRef.current?.abort();
      const controller = new AbortController();
      planAbortRef.current = controller;
      inFlightPlanRef.current = true;
      setPlanning(true);
      setPlanError(null);
      setPlanProgress(null);
      setActiveSceneIds([]);

      // Ensure skeleton placeholder exists immediately so UI shows scene list right away
      const basePlan =
        !opts?.forceFresh && targetDraft.plan && !checkPlanStale(targetDraft.plan, targetDraft)
          ? targetDraft.plan
          : createInitialPlan(targetDraft);
      if (basePlan) {
        dispatch({ type: 'SET_PLAN', plan: basePlan, now: Date.now() });
      }

      try {
        let client: ReturnType<typeof createChatClient> | undefined;
        if (!basicOnly && key) {
          const secret = await keyVault.getSecret(key.id);
          if (controller.signal.aborted) return;
          if (!secret) {
            setReplaceKeyTarget(key);
            setAddKeyOpen(true);
            return;
          }
          client = createChatClient(key, secret);
        }

        const finalPlan = await planAll({
          draft: targetDraft,
          client,
          model: basicOnly ? undefined : modelId,
          providerId: basicOnly ? undefined : key?.providerId,
          existingPlan: opts?.forceFresh ? undefined : basePlan ?? undefined,
          basicOnly,
          concurrency: 2,
          signal: controller.signal,
          onSceneStart: (sceneId) => {
            setActiveSceneIds((prev) => (prev.includes(sceneId) ? prev : [...prev, sceneId]));
          },
          onSceneDone: (scenePlan, _idx, partialPlan) => {
            setActiveSceneIds((prev) => prev.filter((id) => id !== scenePlan.sceneId));
            const now = Date.now();
            dispatch({ type: 'SET_PLAN', plan: partialPlan, now });
            // Throttle intermediate IndexedDB saves to <= 1 per 1.5 s
            if (now - lastPlanSaveAtRef.current >= 1500) {
              lastPlanSaveAtRef.current = now;
              void flushSaveNow({
                ...draftRef.current,
                plan: partialPlan,
                planConfirmed: undefined,
                updatedAt: now,
              });
            }
          },
          onProgress: (_sceneId, p) => setPlanProgress(p),
        });

        if (controller.signal.aborted) return;
        autoPlannedBasedOnRef.current = finalPlan.basedOn;
        const now = Date.now();
        dispatch({ type: 'SET_PLAN', plan: finalPlan, now });
        lastPlanSaveAtRef.current = now;
        void flushSaveNow({
          ...draftRef.current,
          plan: finalPlan,
          planConfirmed: undefined,
          updatedAt: now,
        });

        if (!basicOnly && key && modelId) {
          void curAi.touchKeyUsed(key.id, modelId);
          void curAi.recordTest(key.id, { ok: true });
        }
        if (
          !planFunnelSentRef.current &&
          finalPlan.scenes.every((s) => s.status === 'ready' || s.status === 'basic')
        ) {
          planFunnelSentRef.current = true;
          try {
            trackFunnel('plan_ok', targetDraft.id);
          } catch {
            // ignore telemetry errors
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setPlanError(mapPlanErrorMessage(err));
      } finally {
        if (planAbortRef.current === controller) {
          planAbortRef.current = null;
          inFlightPlanRef.current = false;
          setPlanning(false);
          setActiveSceneIds([]);
          setPlanProgress(null);
        }
      }
    },
    [flushSaveNow]
  );

  const handleCancelPlanning = useCallback(() => {
    planAbortRef.current?.abort();
    planAbortRef.current = null;
    inFlightPlanRef.current = false;
    setPlanning(false);
    setActiveSceneIds([]);
    setPlanProgress(null);
  }, []);

  const handleReplanScene = useCallback(
    async (sceneId: string, note: string) => {
      if (inFlightPlanRef.current) return;
      const cur = draftRef.current;
      if (!cur.analysis || !cur.timing || !cur.plan) return;
      const curAi = aiRef.current;
      const key = curAi.activeKey;
      const modelId = curAi.activeModelId;
      if (!key) {
        setAddKeyOpen(true);
        return;
      }
      if (curAi.missingSecrets[key.id]) {
        setReplaceKeyTarget(key);
        setAddKeyOpen(true);
        return;
      }
      if (!modelId) {
        setModelPickerOpen(true);
        return;
      }

      const timeline = buildTimeline(cur.timing, cur.analysis, cur.analysis.scenes, {
        speechStart: cur.voiceAnalysis?.speechStart,
        speechEnd: cur.voiceAnalysis?.speechEnd,
        voiceDurationSec: cur.voiceAnalysis?.durationSec ?? cur.voice?.durationSec,
      });
      const idx = timeline.scenes.findIndex((s) => s.sceneId === sceneId);
      if (idx < 0) return;

      planAbortRef.current?.abort();
      const controller = new AbortController();
      planAbortRef.current = controller;
      inFlightPlanRef.current = true;
      setReplanningSceneId(sceneId);
      setPlanError(null);

      try {
        const secret = await keyVault.getSecret(key.id);
        if (controller.signal.aborted) return;
        if (!secret) {
          setReplaceKeyTarget(key);
          setAddKeyOpen(true);
          return;
        }
        const client = createChatClient(key, secret);
        const updated = await replanScene({
          client,
          model: modelId,
          providerId: key.providerId,
          timelineScene: timeline.scenes[idx],
          sceneIndex: idx,
          allScenes: cur.analysis.scenes,
          analysis: cur.analysis,
          timing: cur.timing,
          characters: cur.analysis.characters,
          timeline,
          language: cur.language,
          note: note || undefined,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        dispatch({ type: 'PATCH_SCENE_PLAN', scenePlan: updated, now: Date.now() });
      } catch (err) {
        if (!controller.signal.aborted) {
          setPlanError(mapPlanErrorMessage(err));
        }
      } finally {
        if (planAbortRef.current === controller) {
          planAbortRef.current = null;
          inFlightPlanRef.current = false;
          setReplanningSceneId(null);
        }
      }
    },
    []
  );

  const handleUseBasicScene = useCallback((sceneId: string) => {
    const cur = draftRef.current;
    if (!cur.analysis || !cur.timing || !cur.plan) return;
    const timeline = buildTimeline(cur.timing, cur.analysis, cur.analysis.scenes, {
      speechStart: cur.voiceAnalysis?.speechStart,
      speechEnd: cur.voiceAnalysis?.speechEnd,
      voiceDurationSec: cur.voiceAnalysis?.durationSec ?? cur.voice?.durationSec,
    });
    const idx = timeline.scenes.findIndex((s) => s.sceneId === sceneId);
    if (idx < 0) return;
    const sp = rebuildBasicScene({
      timelineScene: timeline.scenes[idx],
      sceneIndex: idx,
      allScenes: cur.analysis.scenes,
      analysis: cur.analysis,
      timing: cur.timing,
      characters: cur.analysis.characters,
      timeline,
      language: cur.language,
    });
    dispatch({ type: 'PATCH_SCENE_PLAN', scenePlan: sp, now: Date.now() });
  }, []);

  const handleEditShot = useCallback(
    (sceneId: string, shotIndex: number, patch: ShotEditPatch): string | null => {
      const curPlan = draftRef.current.plan;
      const target = curPlan?.scenes.find((s) => s.sceneId === sceneId);
      if (!target) return 'Scene plan not found.';
      const res = applyShotEdit(target, shotIndex, patch);
      if (!res.ok) return res.error ?? 'Could not apply camera edit.';
      dispatch({ type: 'PATCH_SCENE_PLAN', scenePlan: res.scenePlan, editedPlan: true, now: Date.now() });
      return null;
    },
    []
  );

  const handleRequestReplanAll = useCallback(() => {
    if (draftRef.current.plan?.edited) {
      setReplanConfirmOpen(true);
      return;
    }
    autoPlannedBasedOnRef.current = null;
    void executePlan({ forceFresh: true });
  }, [executePlan]);

  const handleUseBasicAll = useCallback(() => {
    handleCancelPlanning();
    setPlanError(null);
    void executePlan({ forceFresh: true, basicOnly: true });
  }, [executePlan, handleCancelPlanning]);

  const handleCreateVideo = useCallback(async () => {
    const cur = draftRef.current;
    if (!cur.plan || cur.plan.scenes.length === 0) return;
    if (!cur.plan.scenes.every((s) => s.status === 'ready' || s.status === 'basic')) return;
    if (checkPlanStale(cur.plan, cur)) return;

    const now = Date.now();
    dispatch({ type: 'SET_PLAN_CONFIRMED', confirmed: true, step: 'create', now });
    await flushSaveNow({
      ...cur,
      planConfirmed: true,
      step: 'create',
      updatedAt: now,
    });
  }, [flushSaveNow]);

  // Auto-plan once on entering Plan when missing or stale (never restarts a canceled partial plan)
  useEffect(() => {
    if (state.draft.step !== 'plan') return;
    if (!hydratedRef.current || !ai.hydrated) return;
    if (planning || inFlightPlanRef.current || planError || replanConfirmOpen) return;
    if (!state.draft.analysis || !state.draft.timing) return;

    const expected = computePlanBasedOn(
      state.draft.analysis,
      state.draft.analysis.scenes,
      state.draft.analysis.characters
    );
    const existing = state.draft.plan;
    if (existing && existing.basedOn === expected) {
      // Either already complete OR partially finished/canceled -> don't auto-restart
      return;
    }
    if (autoPlannedBasedOnRef.current === expected) {
      return;
    }
    if (existing && existing.edited) {
      let openCancelled = false;
      queueMicrotask(() => {
        if (!openCancelled) setReplanConfirmOpen(true);
      });
      return () => {
        openCancelled = true;
      };
    }
    if (!ai.isReady) return;

    autoPlannedBasedOnRef.current = expected;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void executePlan({ forceFresh: Boolean(existing) });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    state.draft.step,
    state.draft.analysis,
    state.draft.timing,
    state.draft.plan,
    ai.hydrated,
    ai.isReady,
    planning,
    planError,
    replanConfirmOpen,
    executePlan,
  ]);

  const handleResumeDraft = useCallback(() => {
    if (!pendingResume) return;
    hydratedRef.current = true;
    dispatch({ type: 'LOAD', draft: pendingResume });
    setPendingResume(null);
  }, [pendingResume]);

  const handleStartFresh = useCallback(async () => {
    const oldId = pendingResume?.id;
    setPendingResume(null);
    hydratedRef.current = true;
    persistedDraftRef.current = false;
    autoAnalyzedHashRef.current = null;
    const fresh = createEmptyDraft();
    dispatch({ type: 'RESET', draft: fresh });
    if (oldId) {
      try {
        await deleteDraft(oldId);
      } catch {
        // ignore cleanup error
      }
    }
  }, [pendingResume]);

  const handlePatch = useCallback((patch: Partial<FilmDraft>) => {
    dispatch({ type: 'PATCH', patch, now: Date.now() });
  }, []);

  const handleSetVoice = useCallback(
    (
      voice: VoiceInfo | undefined,
      voiceAnalysis: VoiceAnalysis | undefined,
      timing: TimingResult | undefined
    ) => {
      const prevKey = draftRef.current.voice?.assetKey;
      const now = Date.now();
      const merged: FilmDraft = {
        ...draftRef.current,
        voice,
        voiceAnalysis,
        timing,
        timingNudged: false,
        characterStepConfirmed: undefined,
        updatedAt: now,
      };
      draftRef.current = merged;
      dispatch({ type: 'SET_VOICE', voice, voiceAnalysis, timing, now });

      if (hydratedRef.current) {
        void flushSaveNow(merged).then((saved) => {
          if (saved && prevKey && prevKey !== voice?.assetKey) {
            void deleteAsset(prevKey).catch(() => undefined);
          }
        });
      }
    },
    [flushSaveNow]
  );

  const handleSetTiming = useCallback((timing: TimingResult | undefined, nudged?: boolean) => {
    dispatch({ type: 'SET_TIMING', timing, nudged, now: Date.now() });
  }, []);

  const handleSetBusy = useCallback((busy: boolean) => {
    dispatch({ type: 'SET_BUSY', busy });
  }, []);

  const handleContinueFromVoice = useCallback(() => {
    const cur = draftRef.current;
    if (!isVoiceStepValid(cur) || busyRef.current || !cur.voiceAnalysis) return;

    const now = Date.now();
    const text = cur.scriptText.trim();
    const lang = cur.languageAuto ? detectLanguage(text) : cur.language;
    const splitNow = splitSentences(text, lang);
    const matchesTiming =
      Boolean(cur.timing && cur.timing.sentences.length > 0) &&
      splitNow.length === cur.timing!.sentences.length &&
      splitNow.every((s, idx) => s.text === cur.timing!.sentences[idx]?.text);

    let ensuredTiming = cur.timing;
    let ensuredNudged = cur.timingNudged;
    if (!ensuredTiming || (!matchesTiming && !cur.timingNudged)) {
      ensuredTiming = alignScript(splitNow, cur.voiceAnalysis, lang);
      ensuredNudged = false;
      dispatch({ type: 'SET_TIMING', timing: ensuredTiming, nudged: false, now });
    }

    if (!voiceFunnelSentRef.current) {
      voiceFunnelSentRef.current = true;
      try {
        trackFunnel('voice_ok', cur.id);
      } catch {
        // never block flow
      }
    }

    const nextDraft: FilmDraft = {
      ...cur,
      timing: ensuredTiming,
      timingNudged: ensuredNudged,
      step: 'characters',
      updatedAt: now,
    };
    draftRef.current = nextDraft;
    dispatch({ type: 'SET_STEP', step: 'characters', now });
    void flushSaveNow(nextDraft);
  }, [flushSaveNow]);

  const handleAddCharacter = useCallback(
    (input: { name: string; role: CharRole; lookId?: string }): string | null => {
      const cur = draftRef.current.analysis;
      if (!cur) return 'Run analysis first.';
      const res = applyAddCharacter(
        cur,
        input,
        draftRef.current.scriptText,
        draftRef.current.timing
      );
      if (res.error) return res.error;
      dispatch({ type: 'ADD_CHARACTER_INPUT', input, now: Date.now() });
      return null;
    },
    []
  );

  const handlePatchCharacter = useCallback(
    (characterId: string, patch: PatchCharacterInput): string | null => {
      const cur = draftRef.current.analysis;
      if (!cur) return 'No characters loaded.';
      const res = applyPatchCharacter(
        cur,
        characterId,
        patch,
        draftRef.current.scriptText,
        draftRef.current.timing
      );
      if (res.error) return res.error;
      dispatch({ type: 'PATCH_CHARACTER', characterId, patch, now: Date.now() });
      return null;
    },
    []
  );

  const handleRemoveCharacter = useCallback((characterId: string) => {
    dispatch({ type: 'REMOVE_CHARACTER', characterId, now: Date.now() });
  }, []);

  const handleToggleAutoAi = useCallback((next: boolean) => {
    dispatch({ type: 'SET_AUTO_AI', autoAi: next, now: Date.now() });
  }, []);

  const handleChangeSceneLocation = useCallback(
    (sceneId: string, setId: FilmSetId, hour: FilmHour) => {
      dispatch({ type: 'SET_SCENE_LOCATION', sceneId, setId, hour, now: Date.now() });
    },
    []
  );

  const handleRequestReanalyze = useCallback(() => {
    if (hasManualCharacterEdits(draftRef.current.analysis)) {
      setReanalyzeConfirmOpen(true);
      return;
    }
    autoAnalyzedHashRef.current = null;
    void executeAnalysis();
  }, [executeAnalysis]);

  const handleRefreshAnalysisDirect = useCallback(() => {
    if (hasManualCharacterEdits(draftRef.current.analysis)) {
      setReanalyzeConfirmOpen(true);
      return;
    }
    autoAnalyzedHashRef.current = null;
    void executeAnalysis();
  }, [executeAnalysis]);

  const handleAcceptStaleAnalysis = useCallback(() => {
    const cur = draftRef.current;
    const timing = cur.timing;
    if (!cur.analysis) return;
    const bounds: Array<[number, number]> | undefined = timing
      ? timing.sentences.map((s) => [Math.round(s.start * 10) / 10, Math.round(s.end * 10) / 10])
      : cur.analysis.analyzedBounds;
    const hash = computeScriptHash(cur.scriptText, timing, bounds);
    autoAnalyzedHashRef.current = hash;
    setAnalysisError(null);
    dispatch({ type: 'ACCEPT_STALE_ANALYSIS', hash, bounds, now: Date.now() });
  }, []);

  const handleConfirmCharacters = useCallback(() => {
    const cur = draftRef.current;
    const analysis = cur.analysis;
    if (!analysis || analysis.characters.length < 1 || analyzing) return;
    const hash = effectiveScriptHash(cur.scriptText, cur.timing, analysis);
    if (analysis.scriptHash !== hash) {
      return;
    }
    if (!charFunnelSentRef.current) {
      charFunnelSentRef.current = true;
      try {
        trackFunnel('characters_ok', cur.id);
      } catch {
        // ignore telemetry errors
      }
    }
    const now = Date.now();
    dispatch({ type: 'CONFIRM_CHARACTERS', now });
    void flushSaveNow({
      ...cur,
      characterStepConfirmed: true,
      step: 'plan',
      updatedAt: now,
    });
  }, [analyzing, flushSaveNow]);

  // Stepper pills allow backward navigation only; forward progression goes through explicit Next/Continue buttons
  const handleSelectStep = useCallback((step: FilmStep) => {
    const targetIdx = FILM_STEPS_ORDER.indexOf(step);
    const currentIdx = FILM_STEPS_ORDER.indexOf(draftRef.current.step);
    if (targetIdx < currentIdx) {
      dispatch({ type: 'SET_STEP', step, now: Date.now() });
    }
  }, []);

  const handleRequestExit = useCallback(() => {
    if (isDraftMeaningful(draftRef.current)) {
      setLeaveOpen(true);
    } else {
      router.push('/');
    }
  }, [router]);

  const handleSaveAndExit = useCallback(async () => {
    await flushSaveNow();
    setLeaveOpen(false);
    router.push('/');
  }, [flushSaveNow, router]);

  const resumeWords = pendingResume
    ? pendingResume.scriptText.trim().split(/\s+/).filter(Boolean).length
    : 0;

  return (
    <div id="film-wizard-root" className="w-full max-w-xl mx-auto px-4 pt-2 space-y-4 -mb-24 md:mb-0">
      <header className="flex items-center gap-2 min-h-[48px]">
        <button
          type="button"
          onClick={handleRequestExit}
          aria-label="Back to home"
          className="min-h-[44px] min-w-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-display font-semibold text-[var(--jx-text)] truncate">
            New Video
          </p>
        </div>
      </header>

      <FilmStepper
        current={state.draft.step}
        maxReached={state.maxReached}
        onSelect={handleSelectStep}
      />

      {storageWarning && (
        <p
          role="status"
          className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 leading-[1.5]"
        >
          {storageWarning}
        </p>
      )}

      {!draftHydrated ? (
        <div className="space-y-4" aria-hidden="true">
          <div className="h-48 rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] animate-pulse" />
          <div className="h-36 rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] animate-pulse" />
        </div>
      ) : state.draft.step === 'voice' ? (
        <ScriptVoiceStep
          key={state.draft.id}
          draft={state.draft}
          busy={state.busy}
          onPatch={handlePatch}
          onSetVoice={handleSetVoice}
          onSetTiming={handleSetTiming}
          onSetBusy={handleSetBusy}
          onContinue={handleContinueFromVoice}
          onSaveExit={handleSaveAndExit}
        />
      ) : state.draft.step === 'characters' ? (
        <CharactersStep
          analysis={state.draft.analysis}
          isAnalysisStale={isAnalysisStale}
          analyzing={analyzing}
          progress={analysisProgress}
          analysisError={analysisError}
          activeKey={ai.activeKey}
          activeModelId={ai.activeModelId}
          needsSecret={ai.needsSecret}
          onOpenKeyPicker={() => setKeyPickerOpen(true)}
          onOpenModelPicker={() => setModelPickerOpen(true)}
          onAddKey={() => {
            setReplaceKeyTarget(null);
            setAddKeyOpen(true);
          }}
          onRunAnalysis={handleRequestReanalyze}
          onRefreshAnalysisDirect={handleRefreshAnalysisDirect}
          onAcceptStaleAnalysis={handleAcceptStaleAnalysis}
          onCancelAnalysis={handleCancelAnalysis}
          onUseFallback={handleUseFallback}
          onAddCharacter={handleAddCharacter}
          onPatchCharacter={handlePatchCharacter}
          onRemoveCharacter={handleRemoveCharacter}
          onToggleAutoAi={handleToggleAutoAi}
          onChangeSceneLocation={handleChangeSceneLocation}
          onBack={() => dispatch({ type: 'SET_STEP', step: 'voice', now: Date.now() })}
          onNext={handleConfirmCharacters}
        />
      ) : state.draft.step === 'plan' ? (
        <PlanStep
          analysis={state.draft.analysis}
          plan={state.draft.plan}
          isPlanStale={isPlanStale}
          planning={planning}
          activeSceneIds={activeSceneIds}
          replanningSceneId={replanningSceneId}
          progress={planProgress}
          planError={planError}
          activeKey={ai.activeKey}
          activeModelId={ai.activeModelId}
          needsSecret={ai.needsSecret}
          onOpenKeyPicker={() => setKeyPickerOpen(true)}
          onOpenModelPicker={() => setModelPickerOpen(true)}
          onAddKey={() => {
            setReplaceKeyTarget(null);
            setAddKeyOpen(true);
          }}
          onStartPlanning={() => {
            setPlanError(null);
            void executePlan();
          }}
          onReplanAll={handleRequestReplanAll}
          onUseBasicAll={handleUseBasicAll}
          onCancelPlanning={handleCancelPlanning}
          onReplanScene={handleReplanScene}
          onUseBasicScene={handleUseBasicScene}
          onEditShot={handleEditShot}
          onChangeSceneLocation={handleChangeSceneLocation}
          onBack={() => dispatch({ type: 'SET_STEP', step: 'characters', now: Date.now() })}
          onCreate={handleCreateVideo}
        />
      ) : (
        <ComingNextStep
          step={state.draft.step}
          draft={state.draft}
          onBack={() =>
            dispatch({
              type: 'SET_STEP',
              step: state.draft.step === 'create' ? 'plan' : 'characters',
              now: Date.now(),
            })
          }
        />
      )}

      {/* Resume Draft Sheet */}
      {pendingResume && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 jx-backdrop-enter"
          role="dialog"
          aria-modal="true"
          aria-labelledby="resume-draft-title"
        >
          <div
            className="w-full max-w-sm rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4 jx-sheet-enter"
            style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
                <FileAudio2 className="w-5 h-5 text-[var(--jx-accent)]" />
              </div>
              <div className="min-w-0 space-y-1">
                <h2
                  id="resume-draft-title"
                  className="text-base font-display font-semibold text-[var(--jx-text)]"
                >
                  Continue your draft?
                </h2>
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.5] tabular-nums">
                  {resumeWords} words
                  {pendingResume.voice
                    ? ` · ${formatMmSs(pendingResume.voice.durationSec)} voice`
                    : ' · no voice yet'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleStartFresh}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Start new
              </button>
              <button
                type="button"
                onClick={handleResumeDraft}
                className="flex-1 min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

      {/* K1 Key & Model Sheets */}
      <KeyPickerSheet
        open={keyPickerOpen}
        keys={ai.keys}
        missingSecrets={ai.missingSecrets}
        activeKeyId={ai.activeKeyId}
        onSelect={(savedKey) => {
          ai.setActiveKey(savedKey.id);
          setAnalysisError(null);
        }}
        onAddKey={() => {
          setReplaceKeyTarget(null);
          setAddKeyOpen(true);
        }}
        onClose={() => setKeyPickerOpen(false)}
      />

      <ModelPickerSheet
        open={modelPickerOpen}
        savedKey={ai.activeKey}
        selectedModelId={ai.activeModelId}
        onSelect={(modelId) => {
          ai.setActiveModel(modelId);
          setAnalysisError(null);
        }}
        onRequestReplaceKey={(savedKey) => {
          setReplaceKeyTarget(savedKey);
          setAddKeyOpen(true);
        }}
        onClose={() => setModelPickerOpen(false)}
      />

      <AddKeyFlow
        open={addKeyOpen}
        replaceKey={replaceKeyTarget}
        onSaved={(savedKey) => {
          const resolvedModel = resolveModelForKey(savedKey, null);
          ai.setActiveKey(savedKey.id, resolvedModel || undefined);
          setReplaceKeyTarget(null);
          setAnalysisError(null);
          if (state.draft.step === 'characters' && !state.draft.analysis && resolvedModel) {
            void executeAnalysis(savedKey, resolvedModel);
          } else if (state.draft.step === 'plan' && !state.draft.plan && resolvedModel) {
            void executePlan({ overrideKey: savedKey, overrideModelId: resolvedModel });
          }
        }}
        onClose={() => {
          setAddKeyOpen(false);
          setReplaceKeyTarget(null);
        }}
      />

      <LeaveConfirmSheet
        open={reanalyzeConfirmOpen}
        title="Re-analyze your script?"
        message="You edited characters manually. Re-analyzing will replace your current cast and scene breakdown."
        confirmLabel="Re-analyze"
        cancelLabel="Keep current"
        onConfirm={() => {
          setReanalyzeConfirmOpen(false);
          autoAnalyzedHashRef.current = null;
          void executeAnalysis();
        }}
        onCancel={() => {
          setReanalyzeConfirmOpen(false);
          autoAnalyzedHashRef.current = currentScriptHash;
        }}
      />

      <LeaveConfirmSheet
        open={replanConfirmOpen}
        title="Update your shot plan?"
        message="Your characters or script changed. Updating the plan will replace your shot camera edits."
        confirmLabel="Update plan"
        cancelLabel="Keep current"
        onConfirm={() => {
          setReplanConfirmOpen(false);
          autoPlannedBasedOnRef.current = null;
          void executePlan({ forceFresh: true });
        }}
        onCancel={() => {
          setReplanConfirmOpen(false);
          if (state.draft.analysis) {
            autoPlannedBasedOnRef.current = computePlanBasedOn(
              state.draft.analysis,
              state.draft.analysis.scenes,
              state.draft.analysis.characters
            );
          }
        }}
      />

      <LeaveConfirmSheet
        open={leaveOpen}
        title="Leave this project?"
        message="Your draft is saved on this phone so you can continue anytime."
        confirmLabel="Exit"
        cancelLabel="Stay here"
        onConfirm={handleSaveAndExit}
        onCancel={() => setLeaveOpen(false)}
      />
    </div>
  );
}
