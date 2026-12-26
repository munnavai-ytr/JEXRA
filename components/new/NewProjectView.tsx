'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, FileText, FolderOpen, Plus } from 'lucide-react';
import {
  diffPlans,
  getBlockingPlanErrors,
  normalizePlan,
  planVideo,
  revisePlan,
} from '@/lib/engine/plan';
import { useAiStore } from '@/lib/ai/useAiStore';
import {
  clearPersistedDraft,
  composeReviseInstruction,
  INITIAL_NEW_PROJECT_STATE,
  newProjectReducer,
  PersistedDraft,
  readPersistedDraft,
  writePersistedDraft,
} from '@/lib/newProject/draftReducer';
import { buildPlanProjectPayload, readPlanFromProject } from '@/lib/newProject/projectPlan';
import { createPlanLlmAdapter, mapLlmErrorToUiError } from '@/lib/planLlmAdapter';
import type { ProjectRecord } from '@/lib/types';
import { fetchAndMergeUserProjects, saveProjectWithLocalMirror } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { KeyPickerSheet } from '@/components/ai/KeyPickerSheet';
import { ModelPickerSheet } from '@/components/ai/ModelPickerSheet';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { ConfirmPlanSheet } from './ConfirmPlanSheet';
import { IdeaStep } from './IdeaStep';
import { PlanErrorCard } from './PlanErrorCard';
import { PlanningCard } from './PlanningCard';
import { PlanStep } from './PlanStep';
import { PlanStepper } from './PlanStepper';

function isAbortLike(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

export function NewProjectView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectParam = searchParams.get('project');

  const user = useAppStore((s) => s.user);
  const addToast = useAppStore((s) => s.addToast);

  const hydrated = useAiStore((s) => s.hydrated);
  const hydrate = useAiStore((s) => s.hydrate);
  const keys = useAiStore((s) => s.keys);
  const activeKeyId = useAiStore((s) => s.activeKeyId);
  const modelByKey = useAiStore((s) => s.modelByKey);
  const favoriteModels = useAiStore((s) => s.favoriteModels);
  const modelCache = useAiStore((s) => s.modelCache);
  const setActiveKey = useAiStore((s) => s.setActiveKey);
  const setModel = useAiStore((s) => s.setModel);
  const toggleFavorite = useAiStore((s) => s.toggleFavorite);
  const refreshModels = useAiStore((s) => s.refreshModels);

  const [state, dispatch] = useReducer(newProjectReducer, INITIAL_NEW_PROJECT_STATE);
  const [resumeCandidate, setResumeCandidate] = useState<PersistedDraft | null>(null);
  const [loadingProject, setLoadingProject] = useState(false);

  const [keyPickerOpen, setKeyPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelRefreshing, setModelRefreshing] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [savingConfirm, setSavingConfirm] = useState(false);
  const [regenerateConfirmOpen, setRegenerateConfirmOpen] = useState(false);
  const [lastSyncNote, setLastSyncNote] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const firstBeatTitleRef = useRef<HTMLInputElement | null>(null);
  const shouldFocusFirstBeatRef = useRef(false);
  const lastLoadedParamRef = useRef<string | null>(null);
  const checkedResumeRef = useRef(false);

  // Hydrate BYOK store on mount
  useEffect(() => {
    if (!hydrated) {
      hydrate();
    }
  }, [hydrated, hydrate]);

  // Abort any in-flight AI call on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Warn before unloading while planning or revising
  useEffect(() => {
    if (!state.planning && !state.revising) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [state.planning, state.revising]);

  // Focus first beat title after AI produces a plan
  useEffect(() => {
    if (!shouldFocusFirstBeatRef.current || state.step !== 'plan' || !state.plan) return;
    shouldFocusFirstBeatRef.current = false;
    const raf = window.requestAnimationFrame(() => {
      firstBeatTitleRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [state.step, state.plan]);

  // Load saved project when ?project=<id> is provided, or check for local draft resume
  useEffect(() => {
    let active = true;

    if (projectParam) {
      if (lastLoadedParamRef.current === projectParam) return;
      lastLoadedParamRef.current = projectParam;

      Promise.resolve().then(async () => {
        if (!active) return;
        setLoadingProject(true);
        setResumeCandidate(null);
        try {
          const fromStore = useAppStore
            .getState()
            .projects.find((p) => p.id === projectParam);

          let found: ProjectRecord | undefined = fromStore;

          if (!found && user?.id) {
            const merged = await fetchAndMergeUserProjects(user.id);
            found = merged.projects.find((p) => p.id === projectParam);
          }

          if (!found) {
            const { loadLocalProjects } = await import('@/lib/cryptoVault');
            const localList = await loadLocalProjects(user?.id || 'local-device');
            found = localList.find((p) => p.id === projectParam);
          }

          if (!active) return;

          if (!found) {
            addToast({
              type: 'warning',
              title: 'Saved plan not found',
            });
            return;
          }

          const stored = readPlanFromProject(found);
          if (!stored) {
            addToast({
              type: 'info',
              title: "This project doesn't have an editable plan yet",
            });
            return;
          }

          dispatch({
            type: 'LOAD_DRAFT',
            draft: {
              projectId: found.id,
              idea: stored.idea,
              durationPref: stored.durationPref,
              plan: stored.plan,
              history: [],
              answers: {},
              modelUsed: found.model,
              confirmedAt: stored.confirmedAt,
              updatedAt: Date.now(),
            },
          });
        } catch {
          if (active) {
            addToast({
              type: 'error',
              title: 'Could not open saved plan',
            });
          }
        } finally {
          if (active) {
            setLoadingProject(false);
          }
        }
      });

      return () => {
        active = false;
      };
    }

    if (checkedResumeRef.current) return;
    checkedResumeRef.current = true;

    Promise.resolve().then(() => {
      if (!active) return;
      const saved = readPersistedDraft();
      if (!saved) return;
      const hasContent = Boolean(saved.idea.trim() || saved.plan);
      if (hasContent && !saved.confirmedAt) {
        setResumeCandidate(saved);
      }
    });

    return () => {
      active = false;
    };
  }, [projectParam, user?.id, addToast]);

  // Debounced auto-save to localStorage (600ms)
  useEffect(() => {
    if (resumeCandidate || loadingProject || state.step === 'confirmed') return;
    const hasContent = Boolean(state.idea.trim() || state.plan);
    if (!hasContent) return;

    const timer = window.setTimeout(() => {
      writePersistedDraft({
        projectId: state.projectId,
        idea: state.idea,
        durationPref: state.durationPref,
        plan: state.plan,
        history: state.history,
        answers: state.answers,
        modelUsed: state.modelUsed,
        confirmedAt: state.confirmedAt,
        updatedAt: Date.now(),
      });
    }, 600);

    return () => window.clearTimeout(timer);
  }, [
    resumeCandidate,
    loadingProject,
    state.step,
    state.projectId,
    state.idea,
    state.durationPref,
    state.plan,
    state.history,
    state.answers,
    state.modelUsed,
    state.confirmedAt,
  ]);

  const activeKeyMeta = useMemo(
    () => keys.find((k) => k.id === activeKeyId) ?? null,
    [keys, activeKeyId]
  );

  const activeModel = useMemo(() => {
    if (!activeKeyId) return null;
    if (modelByKey[activeKeyId]) return modelByKey[activeKeyId];
    return modelCache[activeKeyId]?.models[0]?.id ?? null;
  }, [activeKeyId, modelByKey, modelCache]);

  const activeModelsList = useMemo(
    () => (activeKeyId ? modelCache[activeKeyId]?.models ?? [] : []),
    [activeKeyId, modelCache]
  );

  const blockingErrors = useMemo(
    () => (state.plan ? getBlockingPlanErrors(state.plan) : []),
    [state.plan]
  );

  const handleRefreshModels = useCallback(async () => {
    if (!activeKeyId) return;
    setModelRefreshing(true);
    setModelError(null);
    try {
      await refreshModels(activeKeyId);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : 'Could not load models.');
    } finally {
      setModelRefreshing(false);
    }
  }, [activeKeyId, refreshModels]);

  const handleOpenModelPicker = useCallback(() => {
    setModelError(null);
    setModelPickerOpen(true);
    if (activeKeyId && activeModelsList.length === 0 && !modelRefreshing) {
      void handleRefreshModels();
    }
  }, [activeKeyId, activeModelsList.length, modelRefreshing, handleRefreshModels]);

  const handleRunPlan = useCallback(async () => {
    const trimmedIdea = state.idea.trim();
    if (trimmedIdea.length < 12) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    dispatch({ type: 'START_PLANNING' });
    setResumeCandidate(null);

    try {
      const adapter = await createPlanLlmAdapter({
        onNotice: (notice) => dispatch({ type: 'SET_RETRY_NOTICE', notice }),
      });

      const result = await planVideo(
        {
          idea: trimmedIdea,
          durationPref: state.durationPref,
        },
        {
          llm: adapter.llm,
          signal: controller.signal,
          onStage: (stage) => dispatch({ type: 'SET_STAGE', stage }),
        }
      );

      if (controller.signal.aborted) return;

      shouldFocusFirstBeatRef.current = true;
      dispatch({
        type: 'PLAN_SUCCEEDED',
        plan: result.plan,
        fixed: result.fixed,
        warnings: result.warnings,
        model: adapter.model,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortLike(err)) {
        dispatch({ type: 'PLAN_CANCELED' });
        return;
      }
      const mapped = mapLlmErrorToUiError(err);
      dispatch({
        type: 'PLAN_FAILED',
        error: { message: mapped.message, action: mapped.action },
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [state.idea, state.durationPref]);

  const handleRunRevise = useCallback(async () => {
    if (!state.plan) return;
    const instruction = composeReviseInstruction(
      state.reviseInput,
      state.plan.questions,
      state.answers
    );
    if (!instruction) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const previousPlan = state.plan;
    dispatch({ type: 'START_REVISING' });

    try {
      const adapter = await createPlanLlmAdapter({
        onNotice: (notice) => dispatch({ type: 'SET_RETRY_NOTICE', notice }),
      });

      const result = await revisePlan(
        {
          plan: previousPlan,
          instruction,
        },
        {
          llm: adapter.llm,
          signal: controller.signal,
          onStage: (stage) => dispatch({ type: 'SET_STAGE', stage }),
        }
      );

      if (controller.signal.aborted) return;

      const changes = diffPlans(previousPlan, result.plan);
      dispatch({
        type: 'REVISE_SUCCEEDED',
        plan: result.plan,
        fixed: result.fixed,
        warnings: result.warnings,
        changes: changes.length > 0 ? changes : ['Refined the plan wording and structure'],
        model: adapter.model,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortLike(err)) {
        dispatch({ type: 'PLAN_CANCELED' });
        return;
      }
      const mapped = mapLlmErrorToUiError(err);
      dispatch({
        type: 'REVISE_FAILED',
        error: { message: mapped.message, action: mapped.action },
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [state.plan, state.reviseInput, state.answers]);

  const handleCancelActive = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    dispatch({ type: 'PLAN_CANCELED' });
  }, []);

  const handleConfirmPlan = useCallback(async () => {
    if (!state.plan) return;
    const normalized = normalizePlan(state.plan, { durationPref: state.durationPref }).plan;
    const errors = getBlockingPlanErrors(normalized);
    if (errors.length > 0) return;

    setSavingConfirm(true);
    setLastSyncNote(null);

    try {
      const confirmedAt = new Date().toISOString();
      const payload = buildPlanProjectPayload({
        id: state.projectId,
        plan: normalized,
        idea: state.idea,
        durationPref: state.durationPref,
        model: state.modelUsed ?? activeModel,
        confirmedAt,
      });

      const ownerId = user?.id || 'local-device';
      const saved = await saveProjectWithLocalMirror(ownerId, payload);

      if (user?.id) {
        const currentProjects = useAppStore.getState().projects;
        useAppStore
          .getState()
          .setProjects([
            saved.record,
            ...currentProjects.filter(
              (p) => p.id !== saved.record.id && p.id !== state.projectId
            ),
          ]);
      }

      clearPersistedDraft();
      setConfirmOpen(false);
      setLastSyncNote(
        saved.synced
          ? 'Saved to your account and this device.'
          : 'Saved on this device. Cloud sync will retry when online.'
      );
      dispatch({
        type: 'CONFIRM_SAVED',
        projectId: saved.record.id,
        confirmedAt,
      });
      addToast({
        type: 'success',
        title: 'Plan confirmed and saved',
      });
    } catch {
      addToast({
        type: 'error',
        title: 'Could not save plan',
        message: 'Please try again.',
      });
    } finally {
      setSavingConfirm(false);
    }
  }, [state.plan, state.durationPref, state.projectId, state.idea, state.modelUsed, activeModel, user, addToast]);

  const handleStartNew = useCallback(() => {
    abortRef.current?.abort();
    clearPersistedDraft();
    setResumeCandidate(null);
    setLastSyncNote(null);
    dispatch({ type: 'RESET' });
    if (projectParam) {
      lastLoadedParamRef.current = null;
      router.replace('/new');
    }
  }, [projectParam, router]);

  const handleResumeDraft = useCallback(() => {
    if (!resumeCandidate) return;
    dispatch({ type: 'LOAD_DRAFT', draft: resumeCandidate });
    setResumeCandidate(null);
  }, [resumeCandidate]);

  const handleRetryFromError = useCallback(() => {
    if (state.step === 'plan' && state.plan) {
      void handleRunRevise();
    } else {
      void handleRunPlan();
    }
  }, [state.step, state.plan, handleRunRevise, handleRunPlan]);

  return (
    <div
      className="max-w-3xl mx-auto space-y-5"
      style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
    >
      <header className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-display font-bold text-[var(--jx-text)] leading-[1.3]">
          New video
        </h1>
        <p className="text-xs sm:text-sm text-[var(--jx-text-2)] leading-[1.5]">
          Turn an idea into a beat-by-beat plan you control before anything is built.
        </p>
      </header>

      <PlanStepper
        step={state.step}
        hasPlan={Boolean(state.plan)}
        disabled={state.planning || state.revising}
        onBackTo={(nextStep) => dispatch({ type: 'GO_TO_STEP', step: nextStep })}
      />

      {/* Resume local draft prompt */}
      {resumeCandidate && state.step === 'idea' && !state.planning && (
        <section className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-accent)]/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--jx-accent)]/15 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4 text-[var(--jx-accent)]" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--jx-text)]">Resume draft?</p>
              <p className="text-xs text-[var(--jx-text-2)] truncate">
                {resumeCandidate.plan?.title || resumeCandidate.idea.slice(0, 80)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                clearPersistedDraft();
                setResumeCandidate(null);
              }}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)]"
            >
              Start new
            </button>
            <button
              type="button"
              onClick={handleResumeDraft}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold"
            >
              Resume
            </button>
          </div>
        </section>
      )}

      {loadingProject && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 text-center text-sm text-[var(--jx-text-2)]"
        >
          Loading saved plan…
        </div>
      )}

      {!loadingProject && state.error && !state.planning && !state.revising && (
        <PlanErrorCard
          error={state.error}
          onRetry={handleRetryFromError}
          onOpenModelPicker={handleOpenModelPicker}
          onDismiss={() => dispatch({ type: 'PLAN_CANCELED' })}
        />
      )}

      {/* Step 1: Idea */}
      {!loadingProject && state.step === 'idea' && (
        state.planning ? (
          <PlanningCard
            stage={state.planStage}
            retryNotice={state.retryNotice}
            label="Planning your video"
            onCancel={handleCancelActive}
          />
        ) : (
          <IdeaStep
            idea={state.idea}
            durationPref={state.durationPref}
            activeKeyLabel={activeKeyMeta?.label ?? null}
            activeModel={activeModel}
            hasKey={keys.length > 0 && Boolean(activeKeyId)}
            planning={state.planning}
            onIdeaChange={(val) => dispatch({ type: 'SET_IDEA', idea: val })}
            onDurationPrefChange={(pref) =>
              dispatch({ type: 'SET_DURATION_PREF', durationPref: pref })
            }
            onOpenKeyPicker={() => setKeyPickerOpen(true)}
            onOpenModelPicker={handleOpenModelPicker}
            onPlan={() => void handleRunPlan()}
          />
        )
      )}

      {/* Step 2: Plan */}
      {!loadingProject && state.step === 'plan' && state.plan && (
        <div className="space-y-4">
          {state.revising && (
            <PlanningCard
              stage={state.planStage}
              retryNotice={state.retryNotice}
              label="Revising your plan"
              onCancel={handleCancelActive}
            />
          )}
          <PlanStep
            plan={state.plan}
            answers={state.answers}
            reviseInput={state.reviseInput}
            revising={state.revising}
            canUndo={state.history.length > 0}
            lastChanges={state.lastChanges}
            fixedNotes={state.fixedNotes}
            firstBeatTitleRef={firstBeatTitleRef}
            onUpdateMeta={(patch) => dispatch({ type: 'UPDATE_PLAN_META', patch })}
            onUpdatePacing={(pacing) => dispatch({ type: 'UPDATE_PACING', pacing })}
            onUpdateVoice={(voice) => dispatch({ type: 'UPDATE_VOICE', voice })}
            onUpdateBeat={(index, patch) => dispatch({ type: 'UPDATE_BEAT', index, patch })}
            onMoveBeat={(index, direction) =>
              dispatch({ type: 'MOVE_BEAT', index, direction })
            }
            onDeleteBeat={(index) => dispatch({ type: 'DELETE_BEAT', index })}
            onAddBeatAfter={(index) => dispatch({ type: 'ADD_BEAT_AFTER', index })}
            onFitTo60={() => dispatch({ type: 'FIT_TO_60' })}
            onSetAnswer={(index, value) => dispatch({ type: 'SET_ANSWER', index, value })}
            onReviseInputChange={(value) => dispatch({ type: 'SET_REVISE_INPUT', value })}
            onRevise={() => void handleRunRevise()}
            onUndo={() => dispatch({ type: 'UNDO_PLAN' })}
            onRequestRegenerate={() => setRegenerateConfirmOpen(true)}
            onBack={() => dispatch({ type: 'GO_TO_STEP', step: 'idea' })}
            onGenerate={() => setConfirmOpen(true)}
          />
        </div>
      )}

      {/* Step 3: Confirmed */}
      {!loadingProject && state.step === 'confirmed' && state.plan && (
        <section className="rounded-[22px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 space-y-5 text-center">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6 text-emerald-500" />
          </div>

          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-lg font-display font-bold text-[var(--jx-text)]">
              Plan saved
            </h2>
            <p className="text-sm text-[var(--jx-text-2)] leading-[1.5]">
              &ldquo;{state.plan.title}&rdquo; ({state.plan.beats.length} beats ·{' '}
              {state.plan.format.durationSec.toFixed(1)}s · 9:16) is confirmed.
            </p>
            <p className="text-xs text-[var(--jx-text-3)] leading-[1.5]">
              The video builder arrives in the next update — your plan is ready and saved.
            </p>
            {lastSyncNote && (
              <p className="text-xs text-[var(--jx-text-2)] pt-1">{lastSyncNote}</p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
            <Link
              href="/profile"
              className="min-h-[46px] px-5 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Open Profile</span>
            </Link>
            <button
              type="button"
              onClick={() => dispatch({ type: 'GO_TO_STEP', step: 'plan' })}
              className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
            >
              Back to plan
            </button>
            <button
              type="button"
              onClick={handleStartNew}
              className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>New idea</span>
            </button>
          </div>
        </section>
      )}

      {/* Sheets */}
      {state.plan && (
        <ConfirmPlanSheet
          open={confirmOpen}
          plan={state.plan}
          blockingErrors={blockingErrors}
          saving={savingConfirm}
          onConfirm={() => void handleConfirmPlan()}
          onClose={() => setConfirmOpen(false)}
        />
      )}

      <ConfirmBottomSheet
        open={regenerateConfirmOpen}
        title="Regenerate plan?"
        description="This replaces your current plan and edits with a fresh plan from your idea."
        confirmLabel="Regenerate"
        destructive={true}
        onCancel={() => setRegenerateConfirmOpen(false)}
        onConfirm={() => {
          setRegenerateConfirmOpen(false);
          dispatch({ type: 'GO_TO_STEP', step: 'idea' });
          void handleRunPlan();
        }}
      />

      <KeyPickerSheet
        open={keyPickerOpen}
        keys={keys}
        activeKeyId={activeKeyId}
        modelByKey={modelByKey}
        onSelect={(id) => setActiveKey(id)}
        onManageKeys={() => router.push('/settings')}
        onClose={() => setKeyPickerOpen(false)}
      />

      <ModelPickerSheet
        open={modelPickerOpen}
        models={activeModelsList}
        selectedModelId={activeModel}
        favoriteIds={favoriteModels}
        refreshing={modelRefreshing}
        error={modelError}
        onSelect={(modelId) => {
          if (activeKeyId) setModel(activeKeyId, modelId);
        }}
        onToggleFavorite={(modelId) => toggleFavorite(modelId)}
        onRefresh={() => void handleRefreshModels()}
        onClose={() => setModelPickerOpen(false)}
      />
    </div>
  );
}
