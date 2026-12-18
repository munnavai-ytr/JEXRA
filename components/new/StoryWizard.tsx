'use client';

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Loader2 } from 'lucide-react';
import { generateShortSpec, type GenerateStage } from '@/lib/shortkit/llm/generate';
import { getKey, getModel, maskKey } from '@/lib/shortkit/llm/keyStore';
import { LlmError } from '@/lib/shortkit/llm/openrouter';
import { SpecError } from '@/lib/shortkit/spec/issues';
import { SAMPLE_SPECS } from '@/lib/shortkit/spec/samples';
import { LIMITS, type ShortSpec } from '@/lib/shortkit/spec/schema';
import type { SetHour } from '@/lib/shortkit/engine/sets/types';
import {
  applyHourChange,
  applyLineEdit,
  applySetChange,
  applyTitleEdit,
  evaluateSpec,
  type SpecEvaluation,
} from '@/lib/story/edit';
import { mapLlmErrorToMessage, type MappedStoryError } from '@/lib/story/errors';
import { isStoryProject, parseStoryScene, toProjectPayload } from '@/lib/story/scene';
import type { StoryPromptMeta, StoryVideoMeta } from '@/lib/story/types';
import {
  getStoryVideo,
  migrateStoryVideoId,
  putStoryVideo,
} from '@/lib/story/videoStore';
import {
  fetchAndMergeUserProjects,
  saveProjectWithLocalMirror,
} from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { KeySetupSheet } from './KeySetupSheet';
import { LeaveConfirmSheet } from './LeaveConfirmSheet';
import { StoryStage } from './StoryStage';
import { StoryStepper, type WizardStep } from './StoryStepper';
import type { ExportFinishedPayload } from './useStoryEngine';
import { DoneStep } from './steps/DoneStep';
import { IdeaStep, type IdeaFormValues } from './steps/IdeaStep';
import { ReviewStep } from './steps/ReviewStep';
import { ScriptStep } from './steps/ScriptStep';

const STEP_INDEX: Record<WizardStep, number> = {
  idea: 0,
  script: 1,
  review: 2,
  preview: 3,
  done: 4,
};

interface WizardState {
  step: WizardStep;
  maxReached: number;
  projectId: string | null;
  ideaForm: IdeaFormValues;
  spec: ShortSpec | null;
  evaluation: SpecEvaluation | null;
  llmModel: string | null;
  dirty: boolean;
  genBusy: boolean;
  genStage: GenerateStage;
  genStartedAt: number | null;
  genError: MappedStoryError | null;
  videoBlob: Blob | null;
  videoMeta: StoryVideoMeta | null;
  storageWarning: string | null;
  savingDraft: boolean;
}

const DEFAULT_IDEA_FORM: IdeaFormValues = {
  idea: '',
  seconds: 20,
  language: 'en',
  preferredSetId: 'auto',
  note: '',
};

const INITIAL_STATE: WizardState = {
  step: 'idea',
  maxReached: 0,
  projectId: null,
  ideaForm: DEFAULT_IDEA_FORM,
  spec: null,
  evaluation: null,
  llmModel: null,
  dirty: false,
  genBusy: false,
  genStage: 'generating',
  genStartedAt: null,
  genError: null,
  videoBlob: null,
  videoMeta: null,
  storageWarning: null,
  savingDraft: false,
};

type WizardAction =
  | { type: 'PATCH_IDEA'; patch: Partial<IdeaFormValues> }
  | { type: 'SET_STEP'; step: WizardStep }
  | { type: 'START_GEN' }
  | { type: 'GEN_PROGRESS'; stage: GenerateStage }
  | { type: 'GEN_SUCCESS'; spec: ShortSpec; evaluation: SpecEvaluation; llmModel: string }
  | { type: 'GEN_ERROR'; error: MappedStoryError }
  | { type: 'LOAD_SAMPLE'; spec: ShortSpec; evaluation: SpecEvaluation }
  | {
      type: 'LOAD_PROJECT';
      projectId: string;
      spec: ShortSpec;
      evaluation: SpecEvaluation;
      prompt?: StoryPromptMeta;
      llmModel?: string;
      videoMeta?: StoryVideoMeta;
      videoBlob: Blob | null;
    }
  | { type: 'UPDATE_SPEC'; spec: ShortSpec; evaluation?: SpecEvaluation; dirty?: boolean }
  | { type: 'SET_EVALUATION'; evaluation: SpecEvaluation }
  | { type: 'SET_SAVING'; saving: boolean }
  | { type: 'SAVED_PROJECT'; projectId: string }
  | {
      type: 'VIDEO_FINISHED';
      blob: Blob;
      meta: StoryVideoMeta;
      storageWarning: string | null;
      projectId: string | null;
    }
  | { type: 'RESET' };

function reducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'PATCH_IDEA':
      return { ...state, ideaForm: { ...state.ideaForm, ...action.patch } };
    case 'SET_STEP':
      return {
        ...state,
        step: action.step,
        maxReached: Math.max(state.maxReached, STEP_INDEX[action.step]),
      };
    case 'START_GEN':
      return {
        ...state,
        step: 'script',
        maxReached: Math.max(state.maxReached, 1),
        genBusy: true,
        genStage: 'generating',
        genStartedAt: Date.now(),
        genError: null,
      };
    case 'GEN_PROGRESS':
      return { ...state, genStage: action.stage };
    case 'GEN_SUCCESS':
      return {
        ...state,
        step: 'review',
        maxReached: Math.max(state.maxReached, 2),
        genBusy: false,
        genError: null,
        spec: action.spec,
        evaluation: action.evaluation,
        llmModel: action.llmModel,
        dirty: true,
        videoBlob: null,
        videoMeta: null,
        storageWarning: null,
      };
    case 'GEN_ERROR':
      return { ...state, genBusy: false, genError: action.error };
    case 'LOAD_SAMPLE':
      return {
        ...state,
        step: 'review',
        maxReached: Math.max(state.maxReached, 2),
        projectId: null,
        spec: action.spec,
        evaluation: action.evaluation,
        llmModel: null,
        dirty: true,
        videoBlob: null,
        videoMeta: null,
        storageWarning: null,
      };
    case 'LOAD_PROJECT':
      return {
        ...state,
        step: 'review',
        maxReached: action.videoBlob ? 4 : 3,
        projectId: action.projectId,
        spec: action.spec,
        evaluation: action.evaluation,
        ideaForm: action.prompt
          ? {
              idea: action.prompt.idea,
              seconds: action.prompt.seconds,
              language: action.prompt.language,
              preferredSetId: action.prompt.preferredSetId,
              note: action.prompt.note ?? '',
            }
          : state.ideaForm,
        llmModel: action.llmModel ?? null,
        videoMeta: action.videoMeta ?? null,
        videoBlob: action.videoBlob,
        storageWarning: null,
        dirty: false,
      };
    case 'UPDATE_SPEC':
      return {
        ...state,
        spec: action.spec,
        evaluation: action.evaluation ?? state.evaluation,
        dirty: action.dirty ?? true,
      };
    case 'SET_EVALUATION':
      return { ...state, evaluation: action.evaluation };
    case 'SET_SAVING':
      return { ...state, savingDraft: action.saving };
    case 'SAVED_PROJECT':
      return { ...state, projectId: action.projectId, dirty: false, savingDraft: false };
    case 'VIDEO_FINISHED':
      return {
        ...state,
        step: 'done',
        maxReached: 4,
        videoBlob: action.blob,
        videoMeta: action.meta,
        storageWarning: action.storageWarning,
        projectId: action.projectId ?? state.projectId,
        dirty: false,
      };
    case 'RESET':
      return INITIAL_STATE;
  }
}

export function StoryWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedProjectId = searchParams.get('project');

  const user = useAppStore((s) => s.user);
  const projects = useAppStore((s) => s.projects);
  const setProjects = useAppStore((s) => s.setProjects);
  const addToast = useAppStore((s) => s.addToast);

  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const [keyVersion, setKeyVersion] = useState(0);
  const [keySheetOpen, setKeySheetOpen] = useState(false);
  const [autoGenerateAfterKey, setAutoGenerateAfterKey] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [projectLoadState, setProjectLoadState] = useState<'idle' | 'loading' | 'error'>(() =>
    requestedProjectId ? 'loading' : 'idle'
  );
  const [projectLoadError, setProjectLoadError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const loadedIdRef = useRef<string | null>(null);

  const currentKey = useMemo(() => {
    void keyVersion;
    return typeof window === 'undefined' ? '' : getKey();
  }, [keyVersion]);
  const currentModel = useMemo(() => {
    void keyVersion;
    return typeof window === 'undefined' ? '' : getModel();
  }, [keyVersion]);

  // Abort any in-flight generation on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Warn before unloading tab when there are unsaved changes
  useEffect(() => {
    if (!state.dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [state.dirty]);

  // Open existing project via /new?project=<id>
  useEffect(() => {
    if (!requestedProjectId || loadedIdRef.current === requestedProjectId) return;
    let active = true;

    const loadExisting = async () => {
      setProjectLoadState('loading');
      setProjectLoadError(null);

      let target = projects.find((p) => p.id === requestedProjectId) ?? null;
      if (!target && user) {
        try {
          const merged = await fetchAndMergeUserProjects(user.id);
          if (!active) return;
          setProjects(merged.projects);
          target = merged.projects.find((p) => p.id === requestedProjectId) ?? null;
        } catch {
          // handled below as not found
        }
      }

      if (!active) return;
      if (!target) {
        loadedIdRef.current = requestedProjectId;
        setProjectLoadState('error');
        setProjectLoadError('Could not find that project. It may have been deleted.');
        return;
      }
      if (!isStoryProject(target)) {
        loadedIdRef.current = requestedProjectId;
        setProjectLoadState('error');
        setProjectLoadError('This saved project is not a Story Video project.');
        return;
      }

      const parsed = parseStoryScene(target);
      if (!parsed.ok) {
        loadedIdRef.current = requestedProjectId;
        setProjectLoadState('error');
        setProjectLoadError(parsed.error);
        return;
      }

      const blob = await getStoryVideo(target.id);
      if (!active) return;

      loadedIdRef.current = requestedProjectId;
      dispatch({
        type: 'LOAD_PROJECT',
        projectId: target.id,
        spec: parsed.data.spec,
        evaluation: {
          ok: true,
          spec: parsed.data.spec,
          errors: [],
          warnings: parsed.report.warnings,
          fixed: parsed.report.fixed,
          report: parsed.report,
          story: parsed.story,
        },
        prompt: parsed.data.prompt,
        llmModel: parsed.data.llmModel,
        videoMeta: parsed.data.video,
        videoBlob: blob,
      });
      setProjectLoadState('idle');
    };

    void loadExisting();
    return () => {
      active = false;
    };
  }, [requestedProjectId, projects, user, setProjects]);

  // Debounced 400ms re-evaluation after any spec edit in Review
  useEffect(() => {
    if (state.step !== 'review' || !state.spec) return;
    const specSnapshot = state.spec;
    const timer = window.setTimeout(() => {
      const nextEval = evaluateSpec(specSnapshot);
      dispatch({ type: 'SET_EVALUATION', evaluation: nextEval });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [state.spec, state.step]);

  const runGeneration = useCallback(
    async (keyOverride?: string, modelOverride?: string) => {
      const key = (keyOverride ?? getKey()).trim();
      const model = (modelOverride ?? getModel()).trim();
      if (!key || !model) {
        setAutoGenerateAfterKey(true);
        setKeySheetOpen(true);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      dispatch({ type: 'START_GEN' });
      try {
        const res = await generateShortSpec({
          key,
          model,
          idea: state.ideaForm.idea.trim(),
          seconds: state.ideaForm.seconds,
          language: state.ideaForm.language,
          preferredSetId:
            state.ideaForm.preferredSetId !== 'auto'
              ? state.ideaForm.preferredSetId
              : undefined,
          note: state.ideaForm.note.trim() || undefined,
          signal: controller.signal,
          onProgress: (stage) => {
            dispatch({ type: 'GEN_PROGRESS', stage });
          },
        });
        dispatch({
          type: 'GEN_SUCCESS',
          spec: res.spec,
          evaluation: {
            ok: true,
            spec: res.spec,
            errors: [],
            warnings: res.report.warnings,
            fixed: res.report.fixed,
            report: res.report,
            story: res.story,
          },
          llmModel: model,
        });
      } catch (err) {
        if (controller.signal.aborted) {
          dispatch({ type: 'GEN_ERROR', error: mapLlmErrorToMessage('abort') });
          return;
        }
        if (err instanceof LlmError) {
          dispatch({
            type: 'GEN_ERROR',
            error: mapLlmErrorToMessage(err.kind, { detail: err.message, key }),
          });
          return;
        }
        if (err instanceof SpecError) {
          dispatch({
            type: 'GEN_ERROR',
            error: mapLlmErrorToMessage('parse', { detail: err.message, key }),
          });
          return;
        }
        dispatch({
          type: 'GEN_ERROR',
          error: mapLlmErrorToMessage('unknown', {
            detail: err instanceof Error ? err.message : undefined,
            key,
          }),
        });
      }
    },
    [state.ideaForm]
  );

  const handleIdeaSubmit = () => {
    if (!getKey().trim() || !getModel().trim()) {
      setAutoGenerateAfterKey(true);
      setKeySheetOpen(true);
      return;
    }
    void runGeneration();
  };

  const handleKeySaved = (args: { key: string; model: string }) => {
    setKeyVersion((v) => v + 1);
    setKeySheetOpen(false);
    if (autoGenerateAfterKey) {
      setAutoGenerateAfterKey(false);
      void runGeneration(args.key, args.model);
    }
  };

  const handlePickSample = (sample: ShortSpec) => {
    const evalRes = evaluateSpec(sample);
    dispatch({ type: 'LOAD_SAMPLE', spec: evalRes.spec, evaluation: evalRes });
  };

  const upsertStoreProject = useCallback(
    (recordId: string, prevId: string | null, nextRecord: (typeof projects)[number]) => {
      const current = useAppStore.getState().projects;
      const idx = current.findIndex((p) => p.id === recordId || (prevId && p.id === prevId));
      if (idx >= 0) {
        const next = [...current];
        next[idx] = nextRecord;
        setProjects(next);
      } else {
        setProjects([nextRecord, ...current]);
      }
    },
    [setProjects]
  );

  const handleSaveDraft = useCallback(async () => {
    if (!user || !state.spec) return;
    dispatch({ type: 'SET_SAVING', saving: true });
    try {
      const prevId = state.projectId;
      const payload = toProjectPayload({
        id: prevId ?? undefined,
        spec: state.spec,
        prompt: state.ideaForm.idea.trim()
          ? {
              idea: state.ideaForm.idea.trim(),
              seconds: state.ideaForm.seconds,
              language: state.ideaForm.language,
              preferredSetId: state.ideaForm.preferredSetId,
              ...(state.ideaForm.note.trim() ? { note: state.ideaForm.note.trim() } : {}),
            }
          : undefined,
        llmModel: state.llmModel ?? undefined,
        video: state.videoMeta ?? undefined,
        status: state.videoMeta ? 'ready' : 'draft',
      });
      const res = await saveProjectWithLocalMirror(user.id, payload);
      if (prevId && prevId !== res.record.id) {
        await migrateStoryVideoId(prevId, res.record.id);
      }
      upsertStoreProject(res.record.id, prevId, res.record);
      dispatch({ type: 'SAVED_PROJECT', projectId: res.record.id });
      if (!res.synced) {
        addToast({
          type: 'warning',
          title: 'Saved locally — sync failed',
          message: res.error?.formatted,
        });
      } else {
        addToast({ type: 'success', title: 'Draft saved' });
      }
    } catch (err) {
      dispatch({ type: 'SET_SAVING', saving: false });
      addToast({
        type: 'error',
        title: 'Save failed',
        message: err instanceof Error ? err.message : 'Could not save draft.',
      });
    }
  }, [addToast, state.ideaForm, state.llmModel, state.projectId, state.spec, state.videoMeta, upsertStoreProject, user]);

  const handleExportFinished = useCallback(
    async (res: ExportFinishedPayload) => {
      if (!state.spec) return;
      const meta: StoryVideoMeta = {
        exportedAt: new Date().toISOString(),
        width: res.width,
        height: res.height,
        frames: res.frames,
        fps: res.fps,
        sizeBytes: res.blob.size,
        resId: res.resId,
      };

      let finalId = state.projectId;
      let storageWarning: string | null = null;

      if (user) {
        try {
          const payload = toProjectPayload({
            id: state.projectId ?? undefined,
            spec: state.spec,
            prompt: state.ideaForm.idea.trim()
              ? {
                  idea: state.ideaForm.idea.trim(),
                  seconds: state.ideaForm.seconds,
                  language: state.ideaForm.language,
                  preferredSetId: state.ideaForm.preferredSetId,
                  ...(state.ideaForm.note.trim() ? { note: state.ideaForm.note.trim() } : {}),
                }
              : undefined,
            llmModel: state.llmModel ?? undefined,
            video: meta,
            status: 'ready',
          });
          const saved = await saveProjectWithLocalMirror(user.id, payload);
          const prevId = state.projectId;
          finalId = saved.record.id;
          if (prevId && prevId !== finalId) {
            await migrateStoryVideoId(prevId, finalId);
          }
          upsertStoreProject(finalId, prevId, saved.record);

          if (!saved.synced) {
            addToast({
              type: 'warning',
              title: 'Saved locally — sync failed',
              message: saved.error?.formatted,
            });
          } else {
            addToast({ type: 'success', title: 'Story project saved' });
          }
        } catch (err) {
          addToast({
            type: 'warning',
            title: 'Video created, project save failed',
            message: err instanceof Error ? err.message : 'Download your video now.',
          });
        }
      }

      if (finalId) {
        const stored = await putStoryVideo({
          projectId: finalId,
          blob: res.blob,
          resId: res.resId,
          createdAt: meta.exportedAt,
        });
        if (!stored.ok) {
          storageWarning = "Couldn't keep a copy on this device — download the MP4 before closing this page.";
        }
      } else {
        storageWarning = "Couldn't keep a copy on this device — download the MP4 before closing this page.";
      }

      dispatch({
        type: 'VIDEO_FINISHED',
        blob: res.blob,
        meta,
        storageWarning,
        projectId: finalId,
      });
    },
    [addToast, state.ideaForm, state.llmModel, state.projectId, state.spec, upsertStoreProject, user]
  );

  const handleTitleChange = (title: string) => {
    if (!state.spec) return;
    const res = applyTitleEdit(state.spec, title);
    if (res.ok) {
      dispatch({ type: 'UPDATE_SPEC', spec: res.spec });
    } else {
      const nextSpec = { ...state.spec, title: title.slice(0, LIMITS.maxTitle) };
      dispatch({
        type: 'UPDATE_SPEC',
        spec: nextSpec,
        evaluation: {
          ok: false,
          spec: nextSpec,
          errors: [
            {
              code: 'INVALID_TITLE',
              severity: 'error',
              path: 'title',
              message: res.reason,
            },
          ],
          warnings: state.evaluation?.warnings ?? [],
          fixed: state.evaluation?.fixed ?? [],
          report: state.evaluation?.report ?? null,
          story: state.evaluation?.story ?? null,
        },
      });
    }
  };

  const handleLineChange = (shotIndex: number, text: string) => {
    if (!state.spec) return;
    const res = applyLineEdit(state.spec, shotIndex, text);
    if (res.ok) {
      dispatch({ type: 'UPDATE_SPEC', spec: res.spec });
    } else {
      const nextShots = state.spec.shots.map((s, i) =>
        i === shotIndex && s.line ? { ...s, line: { ...s.line, text } } : s
      );
      const nextSpec = { ...state.spec, shots: nextShots };
      dispatch({
        type: 'UPDATE_SPEC',
        spec: nextSpec,
        evaluation: {
          ok: false,
          spec: nextSpec,
          errors: [
            {
              code: 'INVALID_LINE',
              severity: 'error',
              path: `shots[${shotIndex}].line.text`,
              message: res.reason,
            },
          ],
          warnings: state.evaluation?.warnings ?? [],
          fixed: state.evaluation?.fixed ?? [],
          report: state.evaluation?.report ?? null,
          story: state.evaluation?.story ?? null,
        },
      });
    }
  };

  const handleHourChange = (hour: SetHour) => {
    if (!state.spec) return;
    const res = applyHourChange(state.spec, hour);
    if (res.ok) {
      dispatch({ type: 'UPDATE_SPEC', spec: res.spec, evaluation: res.evaluation });
    }
  };

  const handleSetChange = (setId: string) => {
    if (!state.spec) return;
    const res = applySetChange(state.spec, setId);
    if (res.ok) {
      dispatch({ type: 'UPDATE_SPEC', spec: res.spec, evaluation: res.evaluation });
    } else {
      addToast({ type: 'warning', title: res.reason });
    }
  };

  const handleBackNav = () => {
    if (state.dirty) {
      setLeaveConfirmOpen(true);
    } else {
      router.push('/');
    }
  };

  if (projectLoadState === 'loading') {
    return (
      <div className="max-w-xl mx-auto py-16 px-4 text-center space-y-3">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--jx-accent)] mx-auto" />
        <p className="text-sm text-[var(--jx-text-2)]">Opening your story project…</p>
      </div>
    );
  }

  if (projectLoadState === 'error') {
    return (
      <div className="max-w-xl mx-auto py-12 px-4">
        <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-6 text-center space-y-4">
          <AlertTriangle className="w-7 h-7 text-amber-500 mx-auto" />
          <div className="space-y-1">
            <h1 className="text-base font-display font-semibold text-[var(--jx-text)]">
              Couldn&apos;t open project
            </h1>
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
              {projectLoadError ?? 'This project could not be loaded.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              loadedIdRef.current = null;
              setProjectLoadState('idle');
              setProjectLoadError(null);
              dispatch({ type: 'RESET' });
              router.replace('/new');
            }}
            className="min-h-[44px] px-5 rounded-xl jexra-gradient text-xs sm:text-sm font-semibold text-zinc-950"
          >
            Start a new project
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="max-w-xl mx-auto space-y-4"
      style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
    >
      {/* Top header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleBackNav}
          className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
        <span className="text-xs font-display font-semibold text-[var(--jx-text)]">
          Story Video
        </span>
        <div className="w-14" aria-hidden="true" />
      </div>

      <StoryStepper
        current={state.step}
        maxReached={state.maxReached}
        onSelect={(step) => dispatch({ type: 'SET_STEP', step })}
      />

      {state.step === 'idea' && (
        <IdeaStep
          values={state.ideaForm}
          hasKey={Boolean(currentKey)}
          maskedKey={maskKey(currentKey)}
          modelId={currentModel}
          busy={state.genBusy}
          onChange={(patch) => dispatch({ type: 'PATCH_IDEA', patch })}
          onOpenKeySheet={() => {
            setAutoGenerateAfterKey(false);
            setKeySheetOpen(true);
          }}
          onSubmit={handleIdeaSubmit}
          onPickSample={handlePickSample}
        />
      )}

      {state.step === 'script' && (
        <ScriptStep
          busy={state.genBusy}
          stage={state.genStage}
          startedAtMs={state.genStartedAt}
          error={state.genError}
          onCancel={() => abortRef.current?.abort()}
          onRetry={() => void runGeneration()}
          onChangeKey={() => {
            setAutoGenerateAfterKey(true);
            setKeySheetOpen(true);
          }}
          onUseSample={() => handlePickSample(SAMPLE_SPECS[0])}
          onBackToIdea={() => dispatch({ type: 'SET_STEP', step: 'idea' })}
        />
      )}

      {state.step === 'review' && state.spec && state.evaluation && (
        <ReviewStep
          spec={state.spec}
          evaluation={state.evaluation}
          savingDraft={state.savingDraft}
          canSave={Boolean(user)}
          hasVideoBlob={Boolean(state.videoBlob)}
          videoMeta={state.videoMeta}
          dirty={state.dirty}
          onTitleChange={handleTitleChange}
          onLineChange={handleLineChange}
          onHourChange={handleHourChange}
          onSetChange={handleSetChange}
          onRegenerate={() => {
            if (state.dirty) setRegenConfirmOpen(true);
            else void runGeneration();
          }}
          onChangeIdea={() => dispatch({ type: 'SET_STEP', step: 'idea' })}
          onSaveDraft={() => void handleSaveDraft()}
          onContinue={() => dispatch({ type: 'SET_STEP', step: 'preview' })}
          onWatchVideo={() => dispatch({ type: 'SET_STEP', step: 'done' })}
          onMakeVideoMissing={() => dispatch({ type: 'SET_STEP', step: 'preview' })}
        />
      )}

      {state.step === 'preview' && state.evaluation?.story && (
        <StoryStage
          story={state.evaluation.story}
          onBackToReview={() => dispatch({ type: 'SET_STEP', step: 'review' })}
          onExportFinished={handleExportFinished}
        />
      )}

      {state.step === 'done' && state.spec && (
        <DoneStep
          title={state.spec.title}
          videoBlob={state.videoBlob}
          videoMeta={state.videoMeta}
          storageWarning={state.storageWarning}
          savedProjectId={state.projectId}
          onMakeAnother={() => {
            loadedIdRef.current = null;
            dispatch({ type: 'RESET' });
            router.replace('/new');
          }}
          onBackToPreview={() => dispatch({ type: 'SET_STEP', step: 'preview' })}
          onBackToReview={() => dispatch({ type: 'SET_STEP', step: 'review' })}
        />
      )}

      <KeySetupSheet
        open={keySheetOpen}
        onClose={() => {
          setKeySheetOpen(false);
          setAutoGenerateAfterKey(false);
        }}
        onSaved={handleKeySaved}
        submitLabel={autoGenerateAfterKey ? 'Save & write story' : 'Save key & model'}
      />

      <LeaveConfirmSheet
        open={leaveConfirmOpen}
        onCancel={() => setLeaveConfirmOpen(false)}
        onConfirm={() => {
          setLeaveConfirmOpen(false);
          router.push('/');
        }}
      />

      <LeaveConfirmSheet
        open={regenConfirmOpen}
        title="Regenerate script?"
        message="This will replace your current script and any edits you made."
        confirmLabel="Regenerate"
        cancelLabel="Keep editing"
        onCancel={() => setRegenConfirmOpen(false)}
        onConfirm={() => {
          setRegenConfirmOpen(false);
          void runGeneration();
        }}
      />
    </div>
  );
}
