'use client';

import React, { useCallback, useEffect, useReducer, useRef, useState } from 'react';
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
import { computeScriptHash } from '@/lib/film/castLooks';
import {
  applyAddCharacter,
  applyPatchCharacter,
  applyRemoveCharacter,
  applySceneLocation,
  applySetAutoAi,
  hasManualCharacterEdits,
  type PatchCharacterInput,
} from '@/lib/film/reducerHelpers';
import {
  createEmptyDraft,
  deleteDraft,
  isDraftMeaningful,
  isFilmStoragePersistent,
  loadLatestDraft,
  pruneFilmStorage,
  saveDraft,
} from '@/lib/film/store';
import {
  FILM_LIMITS,
  FILM_STEPS_ORDER,
  formatMmSs,
  type CharRole,
  type FilmDraft,
  type FilmHour,
  type FilmSetId,
  type FilmStep,
  type ScriptAnalysis,
  type TimingResult,
  type VoiceAnalysis,
  type VoiceInfo,
} from '@/lib/film/types';
import { ComingNextStep } from './ComingNextStep';
import { FilmStepper } from './FilmStepper';
import { CharactersStep } from './steps/CharactersStep';
import { ScriptVoiceStep } from './steps/ScriptVoiceStep';
import { useAiSelection } from './useAiSelection';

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
  | { type: 'SET_TIMING'; timing: TimingResult | undefined; now: number }
  | { type: 'SET_ANALYSIS'; analysis: ScriptAnalysis; now: number }
  | { type: 'PATCH_CHARACTER'; characterId: string; patch: PatchCharacterInput; now: number }
  | { type: 'ADD_CHARACTER'; analysis: ScriptAnalysis; now: number }
  | { type: 'REMOVE_CHARACTER'; characterId: string; now: number }
  | { type: 'SET_AUTO_AI'; autoAi: boolean; now: number }
  | { type: 'SET_SCENE_LOCATION'; sceneId: string; setId: FilmSetId; hour: FilmHour; now: number }
  | { type: 'CONFIRM_CHARACTERS'; now: number }
  | { type: 'SET_BUSY'; busy: boolean }
  | { type: 'SET_ERROR'; error: string | null }
  | { type: 'RESET'; draft: FilmDraft };

function reducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'LOAD': {
      const idx = Math.max(0, FILM_STEPS_ORDER.indexOf(action.draft.step));
      return {
        draft: action.draft,
        maxReached: idx,
        busy: false,
        error: null,
      };
    }
    case 'PATCH':
      return {
        ...state,
        draft: { ...state.draft, ...action.patch, updatedAt: action.now },
      };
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
          updatedAt: action.now,
        },
        error: null,
      };
    case 'SET_TIMING':
      return {
        ...state,
        draft: { ...state.draft, timing: action.timing, updatedAt: action.now },
      };
    case 'SET_ANALYSIS':
      return {
        ...state,
        draft: {
          ...state.draft,
          analysis: action.analysis,
          scriptHash: action.analysis.scriptHash,
          updatedAt: action.now,
        },
        error: null,
      };
    case 'PATCH_CHARACTER': {
      if (!state.draft.analysis) return state;
      const next = applyPatchCharacter(
        state.draft.analysis,
        action.characterId,
        action.patch,
        state.draft.scriptText,
        state.draft.timing
      );
      return {
        ...state,
        draft: { ...state.draft, analysis: next, updatedAt: action.now },
      };
    }
    case 'ADD_CHARACTER':
      return {
        ...state,
        draft: { ...state.draft, analysis: action.analysis, updatedAt: action.now },
      };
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
        draft: { ...state.draft, analysis: next, updatedAt: action.now },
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
        draft: { ...state.draft, analysis: next, updatedAt: action.now },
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

  const [state, dispatch] = useReducer(reducer, undefined, () => ({
    draft: createEmptyDraft(),
    maxReached: 0,
    busy: false,
    error: null,
  }));

  const [pendingResume, setPendingResume] = useState<FilmDraft | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [reanalyzeConfirmOpen, setReanalyzeConfirmOpen] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);

  // N2 AI analysis transient state
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState<ChatProgress | null>(null);
  const [analysisError, setAnalysisError] = useState<AnalysisError | null>(null);

  // K1 sheets
  const [keyPickerOpen, setKeyPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [addKeyOpen, setAddKeyOpen] = useState(false);
  const [replaceKeyTarget, setReplaceKeyTarget] = useState<SavedKey | null>(null);

  const hydratedRef = useRef(false);
  const draftRef = useRef<FilmDraft>(state.draft);
  const busyRef = useRef(state.busy);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceFunnelSentRef = useRef(false);
  const charFunnelSentRef = useRef(false);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const autoAnalyzedHashRef = useRef<string | null>(null);

  useEffect(() => {
    draftRef.current = state.draft;
  }, [state.draft]);

  useEffect(() => {
    busyRef.current = state.busy;
  }, [state.busy]);

  // Cleanup in-flight analysis on unmount
  useEffect(() => {
    return () => {
      analysisAbortRef.current?.abort();
    };
  }, []);

  // Initial load + storage pruning
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const latest = await loadLatestDraft();
        if (!active) return;
        await pruneFilmStorage({ currentDraftId: latest?.id });
        if (!active) return;
        if (!isFilmStoragePersistent()) {
          setStorageWarning(true);
        }
        if (latest && isDraftMeaningful(latest)) {
          setPendingResume(latest);
        } else {
          hydratedRef.current = true;
        }
      } catch {
        if (active) {
          hydratedRef.current = true;
          setStorageWarning(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const flushSaveNow = useCallback(async (override?: FilmDraft) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const target = override ?? draftRef.current;
    if (!isDraftMeaningful(target)) return;
    dirtyRef.current = false;
    try {
      await saveDraft(target);
      if (!isFilmStoragePersistent()) setStorageWarning(true);
    } catch {
      setStorageWarning(true);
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
    if (!isDraftMeaningful(state.draft)) return;
    scheduleAutosave();
  }, [state.draft, scheduleAutosave]);

  useEffect(() => {
    const onVisibility = () => {
      if (
        document.visibilityState === 'hidden' &&
        hydratedRef.current &&
        dirtyRef.current &&
        !busyRef.current
      ) {
        void flushSaveNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [flushSaveNow]);

  const executeAnalysis = useCallback(
    async (overrideKey?: SavedKey | null, overrideModelId?: string) => {
      const targetDraft = draftRef.current;
      const timing = targetDraft.timing;
      if (!timing || timing.sentences.length === 0) return;

      const key = overrideKey ?? ai.activeKey;
      const modelId = overrideModelId ?? ai.activeModelId;
      if (!key) {
        setAddKeyOpen(true);
        return;
      }
      if (!overrideKey && ai.missingSecrets[key.id]) {
        setReplaceKeyTarget(key);
        setAddKeyOpen(true);
        return;
      }
      if (!modelId) {
        setModelPickerOpen(true);
        return;
      }

      const secret = await keyVault.getSecret(key.id);
      if (!secret) {
        setReplaceKeyTarget(key);
        setAddKeyOpen(true);
        return;
      }

      analysisAbortRef.current?.abort();
      const controller = new AbortController();
      analysisAbortRef.current = controller;

      setAnalyzing(true);
      setAnalysisProgress(null);
      setAnalysisError(null);

      try {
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
        if (controller.signal.aborted) return;

        autoAnalyzedHashRef.current = result.scriptHash;
        const now = Date.now();
        dispatch({ type: 'SET_ANALYSIS', analysis: result, now });
        void flushSaveNow({
          ...draftRef.current,
          analysis: result,
          scriptHash: result.scriptHash,
          updatedAt: now,
        });
        void ai.touchKeyUsed(key.id, modelId);
        void ai.recordTest(key.id, { ok: true });
        try {
          trackFunnel('analysis_ok', targetDraft.id);
        } catch {
          // ignore telemetry errors
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const mapped = mapAnalysisError(err);
        if (mapped.kind === 'abort') return;
        setAnalysisError(mapped);
        if (mapped.kind === 'auth') {
          void ai.recordTest(key.id, { ok: false, error: mapped.friendlyMessage });
        }
      } finally {
        if (analysisAbortRef.current === controller) {
          analysisAbortRef.current = null;
          setAnalyzing(false);
          setAnalysisProgress(null);
        }
      }
    },
    [ai, flushSaveNow]
  );

  const handleCancelAnalysis = useCallback(() => {
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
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
      updatedAt: now,
    });
  }, [flushSaveNow, handleCancelAnalysis]);

  // Auto-run analysis when entering the Characters step if missing or hash changed
  useEffect(() => {
    if (state.draft.step !== 'characters') return;
    if (!hydratedRef.current || !ai.hydrated) return;
    if (analyzing || reanalyzeConfirmOpen || analysisError) return;
    if (!state.draft.timing || state.draft.timing.sentences.length === 0) return;

    const currentHash = computeScriptHash(state.draft.scriptText, state.draft.timing);
    const existing = state.draft.analysis;

    if (existing && existing.scriptHash === currentHash) {
      return;
    }
    if (autoAnalyzedHashRef.current === currentHash) {
      return;
    }

    if (existing && existing.scriptHash !== currentHash && hasManualCharacterEdits(existing)) {
      const t = setTimeout(() => setReanalyzeConfirmOpen(true), 0);
      return () => clearTimeout(t);
    }

    if (!ai.isReady) {
      return;
    }

    autoAnalyzedHashRef.current = currentHash;
    const t = setTimeout(() => {
      void executeAnalysis();
    }, 0);
    return () => clearTimeout(t);
  }, [
    state.draft.step,
    state.draft.scriptText,
    state.draft.timing,
    state.draft.analysis,
    ai.hydrated,
    ai.isReady,
    analyzing,
    reanalyzeConfirmOpen,
    analysisError,
    executeAnalysis,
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
      const now = Date.now();
      dispatch({ type: 'SET_VOICE', voice, voiceAnalysis, timing, now });
      if (voice && voiceAnalysis) {
        const merged: FilmDraft = {
          ...draftRef.current,
          voice,
          voiceAnalysis,
          timing,
          updatedAt: now,
        };
        draftRef.current = merged;
        if (hydratedRef.current) {
          void flushSaveNow(merged);
        }
      }
    },
    [flushSaveNow]
  );

  const handleSetTiming = useCallback((timing: TimingResult | undefined) => {
    dispatch({ type: 'SET_TIMING', timing, now: Date.now() });
  }, []);

  const handleSetBusy = useCallback((busy: boolean) => {
    dispatch({ type: 'SET_BUSY', busy });
  }, []);

  const handleContinueFromVoice = useCallback(() => {
    if (!isVoiceStepValid(draftRef.current) || busyRef.current) return;
    if (!voiceFunnelSentRef.current) {
      voiceFunnelSentRef.current = true;
      try {
        trackFunnel('voice_ok', draftRef.current.id);
      } catch {
        // never block flow
      }
    }
    const now = Date.now();
    const nextDraft: FilmDraft = { ...draftRef.current, step: 'characters', updatedAt: now };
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
      dispatch({ type: 'ADD_CHARACTER', analysis: res.analysis, now: Date.now() });
      return null;
    },
    []
  );

  const handlePatchCharacter = useCallback(
    (characterId: string, patch: PatchCharacterInput) => {
      dispatch({ type: 'PATCH_CHARACTER', characterId, patch, now: Date.now() });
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
    void executeAnalysis();
  }, [executeAnalysis]);

  const handleConfirmCharacters = useCallback(() => {
    const cur = draftRef.current.analysis;
    if (!cur || cur.characters.length < 1 || analyzing) return;
    if (!charFunnelSentRef.current) {
      charFunnelSentRef.current = true;
      try {
        trackFunnel('characters_ok', draftRef.current.id);
      } catch {
        // ignore telemetry errors
      }
    }
    const now = Date.now();
    dispatch({ type: 'CONFIRM_CHARACTERS', now });
    void flushSaveNow({
      ...draftRef.current,
      characterStepConfirmed: true,
      step: 'plan',
      updatedAt: now,
    });
  }, [analyzing, flushSaveNow]);

  const handleSelectStep = useCallback((step: FilmStep) => {
    const targetIdx = FILM_STEPS_ORDER.indexOf(step);
    const currentIdx = FILM_STEPS_ORDER.indexOf(draftRef.current.step);
    if (targetIdx < currentIdx) {
      dispatch({ type: 'SET_STEP', step, now: Date.now() });
      return;
    }
    if (targetIdx === 1 && isVoiceStepValid(draftRef.current)) {
      dispatch({ type: 'SET_STEP', step, now: Date.now() });
      return;
    }
    if (targetIdx >= 2 && isVoiceStepValid(draftRef.current) && draftRef.current.analysis) {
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
    <div className="w-full max-w-xl mx-auto px-4 pt-2 space-y-4">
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
          Draft won&apos;t survive a reload on this browser.
        </p>
      )}

      {state.draft.step === 'voice' ? (
        <ScriptVoiceStep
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
      ) : (
        <ComingNextStep
          step={state.draft.step}
          draft={state.draft}
          onBack={() => dispatch({ type: 'SET_STEP', step: 'characters', now: Date.now() })}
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
        onSaved={(savedKey, suggestedModelId) => {
          ai.setActiveKey(savedKey.id, suggestedModelId ?? savedKey.lastModelId ?? undefined);
          setReplaceKeyTarget(null);
          setAnalysisError(null);
          if (state.draft.step === 'characters' && !state.draft.analysis) {
            void executeAnalysis(savedKey, suggestedModelId ?? savedKey.lastModelId ?? undefined);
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
          void executeAnalysis();
        }}
        onCancel={() => {
          setReanalyzeConfirmOpen(false);
          autoAnalyzedHashRef.current = computeScriptHash(
            draftRef.current.scriptText,
            draftRef.current.timing
          );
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
