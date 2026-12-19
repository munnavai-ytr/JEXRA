'use client';

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Loader2 } from 'lucide-react';
import {
  clearJobHeartbeat,
  readInterruptedJob,
  type ActiveJobRecord,
} from '@/lib/shortkit/engine/jobStorage';
import { createChatClient } from '@/lib/ai/client';
import { keyVault } from '@/lib/ai/keyVault';
import { defaultModelFor, getCachedModelEntry } from '@/lib/ai/models';
import { getProvider } from '@/lib/ai/providers';
import type { ChatProgress, SavedKey } from '@/lib/ai/types';
import { useAiStore } from '@/lib/ai/useAiStore';
import { trackFunnel } from '@/lib/ai/usage/share';
import { generateShortSpec, type GenerateStage } from '@/lib/shortkit/llm/generate';
import { LlmError } from '@/lib/shortkit/llm/openrouter';
import { isRetryableForStory, withRetry } from '@/lib/shortkit/llm/resilience';
import { SpecError } from '@/lib/shortkit/spec/issues';
import { SAMPLE_SPECS } from '@/lib/shortkit/spec/samples';
import { LIMITS, type ShortSpec } from '@/lib/shortkit/spec/schema';
import type { SetHour } from '@/lib/shortkit/engine/sets/types';
import {
  clearStoryDraft,
  loadStoryDraft,
  saveStoryDraft,
  type StoryDraftStep,
} from '@/lib/story/draft';
import {
  applyHourChange,
  applyLineEdit,
  applySetChange,
  applyTitleEdit,
  evaluateSpec,
  type SpecEvaluation,
} from '@/lib/story/edit';
import { mapLlmErrorToMessage, type MappedStoryError } from '@/lib/story/errors';
import { recordPerfEntry, type StoryResId } from '@/lib/story/perfHistory';
import { isStoryProject, parseStoryScene, toProjectPayload } from '@/lib/story/scene';
import { requestPersistOnce } from '@/lib/story/storage';
import { logStoryEvent } from '@/lib/story/telemetry';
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
import { AddKeyFlow } from '@/components/settings/keys/AddKeyFlow';
import { KeyPickerSheet } from './KeyPickerSheet';
import { LeaveConfirmSheet } from './LeaveConfirmSheet';
import { ModelPickerSheet } from './ModelPickerSheet';
import { StoryErrorBoundary } from './StoryErrorBoundary';
import { StoryStage } from './StoryStage';
import { StoryStepper, type WizardStep } from './StoryStepper';
import type { ExportFinishedPayload } from './useStoryEngine';
import { VideosSheet } from './VideosSheet';
import { DoneStep } from './steps/DoneStep';
import { IdeaStep, type IdeaFormValues } from './steps/IdeaStep';
import { ReviewStep } from './steps/ReviewStep';
import { ScriptStep, type RetryStatusInfo } from './steps/ScriptStep';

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
  llmProvider: string | null;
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
  llmProvider: null,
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
  | {
      type: 'GEN_SUCCESS';
      spec: ShortSpec;
      evaluation: SpecEvaluation;
      llmProvider: string;
      llmModel: string;
    }
  | { type: 'GEN_ERROR'; error: MappedStoryError }
  | { type: 'CANCEL_GEN' }
  | { type: 'LOAD_SAMPLE'; spec: ShortSpec; evaluation: SpecEvaluation }
  | {
      type: 'LOAD_PROJECT';
      projectId: string;
      spec: ShortSpec;
      evaluation: SpecEvaluation;
      prompt?: StoryPromptMeta;
      llmProvider?: string;
      llmModel?: string;
      videoMeta?: StoryVideoMeta;
      videoBlob: Blob | null;
    }
  | { type: 'UPDATE_SPEC'; spec: ShortSpec; evaluation?: SpecEvaluation; dirty?: boolean }
  | { type: 'SET_EVALUATION'; evaluation: SpecEvaluation }
  | { type: 'SET_SAVING'; saving: boolean }
  | { type: 'SAVED_PROJECT'; projectId: string }
  | {
      type: 'RESTORE_DRAFT';
      step: WizardStep;
      ideaForm: IdeaFormValues;
      spec: ShortSpec | null;
      evaluation: SpecEvaluation | null;
      llmModel: string | null;
    }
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
        llmProvider: action.llmProvider,
        llmModel: action.llmModel,
        dirty: true,
        videoBlob: null,
        videoMeta: null,
        storageWarning: null,
      };
    case 'GEN_ERROR':
      return { ...state, genBusy: false, genError: action.error };
    case 'CANCEL_GEN':
      return { ...state, step: 'idea', genBusy: false, genError: null };
    case 'LOAD_SAMPLE':
      return {
        ...state,
        step: 'review',
        maxReached: Math.max(state.maxReached, 2),
        projectId: null,
        spec: action.spec,
        evaluation: action.evaluation,
        llmProvider: null,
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
        llmProvider: action.llmProvider ?? null,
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
    case 'RESTORE_DRAFT':
      return {
        ...state,
        step: action.step,
        maxReached: Math.max(state.maxReached, STEP_INDEX[action.step]),
        ideaForm: action.ideaForm,
        spec: action.spec,
        evaluation: action.evaluation,
        llmModel: action.llmModel,
        dirty: Boolean(action.spec),
      };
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

  const aiKeys = useAiStore((s) => s.keys);
  const aiMissingSecrets = useAiStore((s) => s.missingSecrets);
  const activeKeyId = useAiStore((s) => s.activeKeyId);
  const lastModelId = useAiStore((s) => s.lastModelId);
  const hydrateAi = useAiStore((s) => s.hydrate);
  const setActiveKey = useAiStore((s) => s.setActiveKey);
  const setActiveModel = useAiStore((s) => s.setActiveModel);
  const recordTest = useAiStore((s) => s.recordTest);
  const touchKeyUsed = useAiStore((s) => s.touchKeyUsed);

  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const [keyPickerOpen, setKeyPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [addKeyOpen, setAddKeyOpen] = useState(false);
  const [replaceKeyTarget, setReplaceKeyTarget] = useState<SavedKey | null>(null);
  const [videosOpen, setVideosOpen] = useState(false);
  const [autoGenerateAfterKey, setAutoGenerateAfterKey] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const [retryStatus, setRetryStatus] = useState<RetryStatusInfo | null>(null);
  const [streamProgress, setStreamProgress] = useState<ChatProgress | null>(null);
  const [cooldownSec, setCooldownSec] = useState<number>(0);
  const [fallbackModels, setFallbackModels] = useState<string[]>([]);
  const [interruptedJob, setInterruptedJob] = useState<ActiveJobRecord | null>(null);
  const [boundaryResetKey, setBoundaryResetKey] = useState(0);
  const [projectLoadState, setProjectLoadState] = useState<'idle' | 'loading' | 'error'>(() =>
    requestedProjectId ? 'loading' : 'idle'
  );
  const [projectLoadError, setProjectLoadError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const loadedIdRef = useRef<string | null>(null);
  const genInFlightRef = useRef(false);
  const gotStreamBytesRef = useRef(false);
  const lastStreamEmitRef = useRef(0);
  const interruptedCheckedRef = useRef(false);
  const draftHydratedRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const cooldownTimerRef = useRef<number | null>(null);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearInterval(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setRetryStatus(null);
  }, []);

  const startCooldown = useCallback((seconds: number) => {
    if (cooldownTimerRef.current !== null) {
      window.clearInterval(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
    const clamped = Math.max(1, Math.min(120, Math.round(seconds)));
    const until = Date.now() + clamped * 1000;
    setCooldownSec(clamped);
    cooldownTimerRef.current = window.setInterval(() => {
      const rem = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setCooldownSec(rem);
      if (rem <= 0 && cooldownTimerRef.current !== null) {
        window.clearInterval(cooldownTimerRef.current);
        cooldownTimerRef.current = null;
      }
    }, 1000);
  }, []);

  const clearCooldown = useCallback(() => {
    if (cooldownTimerRef.current !== null) {
      window.clearInterval(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
    setCooldownSec(0);
  }, []);

  useEffect(() => {
    void hydrateAi();
  }, [hydrateAi]);

  const activeSavedKey = useMemo(
    () => (activeKeyId ? aiKeys.find((k) => k.id === activeKeyId) ?? null : null),
    [activeKeyId, aiKeys]
  );
  const activeKeyMissingSecret = Boolean(activeSavedKey && aiMissingSecrets[activeSavedKey.id]);
  const currentModel = useMemo(() => {
    if (lastModelId && lastModelId.trim()) return lastModelId.trim();
    if (activeSavedKey?.lastModelId) return activeSavedKey.lastModelId;
    if (activeSavedKey?.manualModelId) return activeSavedKey.manualModelId;
    if (activeSavedKey) {
      const cached = getCachedModelEntry(activeSavedKey.id);
      if (cached && cached.models.length > 0) {
        return defaultModelFor(activeSavedKey.providerId, cached.models);
      }
      const stat = getProvider(activeSavedKey.providerId).staticModels?.[0];
      if (stat) return stat;
    }
    return '';
  }, [activeSavedKey, lastModelId]);
  const otherReadyKeys = useMemo(
    () =>
      aiKeys
        .filter((k) => k.id !== activeSavedKey?.id && !aiMissingSecrets[k.id])
        .map((k) => ({ id: k.id, label: k.label })),
    [activeSavedKey?.id, aiKeys, aiMissingSecrets]
  );

  // Track browser online/offline state
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Interrupted-export detection on wizard mount (R6)
  const checkInterruptedExport = useCallback(() => {
    if (interruptedCheckedRef.current) return;
    const job = readInterruptedJob();
    if (!job || job.kind !== 'export') return;
    interruptedCheckedRef.current = true;
    const resId: StoryResId =
      job.resId === '360p' || job.resId === '540p' || job.resId === '720p'
        ? job.resId
        : '540p';
    recordPerfEntry({
      ts: Date.now(),
      resId,
      frames: typeof job.frame === 'number' ? job.frame : 0,
      msPerFrame: 0,
      ok: false,
      reason: 'interrupted',
    });
    logStoryEvent('story_export', 'EXPORT_INTERRUPTED', 'warn', {
      setId: job.setId,
      resId,
      frames: typeof job.frame === 'number' ? job.frame : undefined,
      segment: typeof job.segmentIndex === 'number' ? job.segmentIndex : undefined,
    });
    clearJobHeartbeat();
    void Promise.resolve().then(() => setInterruptedJob(job));
  }, []);

  useEffect(() => {
    checkInterruptedExport();
  }, [checkInterruptedExport]);

  // Restore sessionStorage draft once on mount when creating a new story
  useEffect(() => {
    if (requestedProjectId || draftHydratedRef.current) return;
    draftHydratedRef.current = true;
    const draft = loadStoryDraft();
    if (!draft) return;
    const hasContent = Boolean(draft.idea.trim() || draft.spec);
    if (!hasContent) return;

    void Promise.resolve().then(() => {
      const evalRes = draft.spec ? evaluateSpec(draft.spec) : null;
      const stepMap: Record<StoryDraftStep, WizardStep> = {
        1: 'idea',
        2: 'idea',
        3: evalRes ? 'review' : 'idea',
        4: evalRes?.ok ? 'preview' : evalRes ? 'review' : 'idea',
        5: evalRes ? 'review' : 'idea',
      };
      dispatch({
        type: 'RESTORE_DRAFT',
        step: stepMap[draft.step],
        ideaForm: {
          idea: draft.idea,
          seconds: draft.seconds,
          language: draft.language,
          preferredSetId: draft.setId,
          note: draft.note,
        },
        spec: evalRes ? evalRes.spec : null,
        evaluation: evalRes,
        llmModel: draft.model || null,
      });
    });
  }, [requestedProjectId]);

  // Debounced 400ms sessionStorage draft persistence (never stores API key)
  useEffect(() => {
    if (requestedProjectId || state.step === 'done') return;
    const hasContent = Boolean(state.ideaForm.idea.trim() || state.spec);
    if (!hasContent) return;

    const timer = window.setTimeout(() => {
      const stepNum: StoryDraftStep =
        state.step === 'idea'
          ? 1
          : state.step === 'script'
            ? 2
            : state.step === 'review'
              ? 3
              : state.step === 'preview'
                ? 4
                : 5;
      saveStoryDraft({
        step: stepNum,
        idea: state.ideaForm.idea,
        language: state.ideaForm.language,
        seconds: state.ideaForm.seconds,
        setId: state.ideaForm.preferredSetId,
        hour: state.spec?.hour ?? 'afternoon',
        model: state.llmModel ?? currentModel,
        note: state.ideaForm.note,
        spec: state.spec,
      });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [currentModel, requestedProjectId, state.ideaForm, state.llmModel, state.spec, state.step]);

  // Abort any in-flight generation & clear timers on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      clearRetryTimer();
      clearCooldown();
    };
  }, [clearCooldown, clearRetryTimer]);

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
        llmProvider: parsed.data.llmProvider,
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
    async (keyOverride?: SavedKey | null, modelOverride?: string) => {
      if (genInFlightRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setFallbackModels([]);
        dispatch({
          type: 'GEN_ERROR',
          error: mapLlmErrorToMessage('network', {
            detail: 'You are offline.',
          }),
        });
        return;
      }

      const targetKey = keyOverride ?? activeSavedKey;
      if (!targetKey) {
        setAutoGenerateAfterKey(true);
        setReplaceKeyTarget(null);
        setAddKeyOpen(true);
        return;
      }

      const providerDef = getProvider(targetKey.providerId);
      const providerLabel =
        targetKey.providerId === 'custom' ? targetKey.label || 'Custom provider' : providerDef.name;

      const secret = await keyVault.getSecret(targetKey.id);
      if (!secret) {
        setAutoGenerateAfterKey(true);
        setReplaceKeyTarget(targetKey);
        setAddKeyOpen(true);
        return;
      }

      let model = (modelOverride ?? currentModel).trim();
      if (!model) {
        const cached = getCachedModelEntry(targetKey.id);
        if (cached && cached.models.length > 0) {
          model = defaultModelFor(targetKey.providerId, cached.models);
        } else if (targetKey.manualModelId) {
          model = targetKey.manualModelId.trim();
        } else if (providerDef.staticModels?.[0]) {
          model = providerDef.staticModels[0];
        }
      }
      if (!model) {
        setModelPickerOpen(true);
        return;
      }

      genInFlightRef.current = true;
      gotStreamBytesRef.current = false;
      lastStreamEmitRef.current = 0;
      setStreamProgress({ phase: 'connecting', elapsedMs: 0, chars: 0 });
      clearRetryTimer();
      setFallbackModels([]);
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const client = createChatClient(targetKey, secret);
      const genStartMs = performance.now();
      let retryAttemptsMade = 0;

      dispatch({ type: 'START_GEN' });
      try {
        trackFunnel('idea', state.projectId ?? 'new-story');
      } catch {
        // ignore
      }
      try {
        const res = await withRetry(
          () => {
            gotStreamBytesRef.current = false;
            lastStreamEmitRef.current = 0;
            return generateShortSpec({
              client,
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
              stream: true,
              onProgress: (stage) => {
                clearRetryTimer();
                dispatch({ type: 'GEN_PROGRESS', stage });
              },
              onLlmProgress: (p) => {
                if (p.phase === 'streaming' || p.chars > 0) {
                  gotStreamBytesRef.current = true;
                }
                const nowMs = performance.now();
                if (
                  p.phase === 'streaming' &&
                  nowMs - lastStreamEmitRef.current < 250
                ) {
                  return;
                }
                lastStreamEmitRef.current = nowMs;
                const roundedChars = Math.round(p.chars / 50) * 50;
                setStreamProgress({
                  phase: p.phase,
                  elapsedMs: p.elapsedMs,
                  chars: roundedChars,
                });
              },
            });
          },
          {
            maxRetries: 2,
            signal: controller.signal,
            shouldRetry: (err) =>
              isRetryableForStory(err, { gotBytes: gotStreamBytesRef.current }),
            maxRetriesForError: (err) =>
              err instanceof LlmError && err.kind === 'timeout' ? 1 : 2,
            onRetry: (info) => {
              retryAttemptsMade = info.attempt;
              setStreamProgress({ phase: 'connecting', elapsedMs: 0, chars: 0 });
              logStoryEvent('story_llm', 'LLM_RETRY', 'info', {
                provider: targetKey.providerId,
                model,
                kind: info.kind,
                status: info.status,
                attempts: info.attempt,
                retryAfterSec: info.retryAfterSec,
              });
              const waitUntil = Date.now() + info.delayMs;
              const updateWait = () => {
                const rem = Math.max(1, Math.ceil((waitUntil - Date.now()) / 1000));
                setRetryStatus({
                  attempt: info.attempt,
                  maxRetries: info.maxRetries,
                  remainingSec: rem,
                });
              };
              if (retryTimerRef.current !== null) {
                window.clearInterval(retryTimerRef.current);
              }
              updateWait();
              retryTimerRef.current = window.setInterval(updateWait, 500);
            },
          }
        );
        clearRetryTimer();
        clearCooldown();
        setStreamProgress(null);
        void touchKeyUsed(targetKey.id, model);
        void recordTest(targetKey.id, { ok: true });
        if (res.attempts > 1) {
          logStoryEvent('story_llm', 'LLM_REPAIR_USED', 'info', {
            provider: targetKey.providerId,
            model,
            attempts: res.attempts,
            ms: Math.round(performance.now() - genStartMs),
          });
        }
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
          llmProvider: targetKey.providerId,
          llmModel: model,
        });
        try {
          trackFunnel('script_ok', state.projectId ?? 'new-story');
          trackFunnel('review', state.projectId ?? 'new-story');
        } catch {
          // ignore
        }
      } catch (err) {
        clearRetryTimer();
        setStreamProgress(null);
        const elapsedMs = Math.round(performance.now() - genStartMs);
        if (controller.signal.aborted || (err instanceof LlmError && err.kind === 'abort')) {
          dispatch({ type: 'CANCEL_GEN' });
          return;
        }
        if (err instanceof LlmError) {
          if (err.kind === 'rate') {
            startCooldown(err.retryAfterSec ?? 15);
          }
          if (err.kind === 'auth' || err.kind === 'cors') {
            void recordTest(targetKey.id, { ok: false, error: err.message });
          }
          if (err.kind === 'rate' || err.kind === 'model' || err.kind === 'credits') {
            const cached = getCachedModelEntry(targetKey.id)?.models ?? [];
            const alternatives = [
              ...cached.filter((m) => m.chat && m.recommended && m.id !== model),
              ...cached.filter((m) => m.chat && m.free && !m.recommended && m.id !== model),
              ...cached.filter((m) => m.chat && !m.free && !m.recommended && m.id !== model),
            ];
            const uniq: string[] = [];
            for (const m of alternatives) {
              if (uniq.length >= 3) break;
              if (!uniq.includes(m.id)) uniq.push(m.id);
            }
            setFallbackModels(uniq);
          }
          logStoryEvent(
            'story_llm',
            err.kind === 'cors' ? 'CORS_BLOCKED' : 'LLM_FAILED',
            err.kind === 'cors' ? 'warn' : 'error',
            {
              provider: targetKey.providerId,
              model,
              kind: err.kind,
              status: err.status,
              attempts: retryAttemptsMade + 1,
              ms: elapsedMs,
              retryAfterSec: err.retryAfterSec,
            }
          );
          dispatch({
            type: 'GEN_ERROR',
            error: mapLlmErrorToMessage(err.kind, {
              detail: err.message,
              key: secret,
              providerName: providerLabel,
            }),
          });
          return;
        }
        if (err instanceof SpecError) {
          logStoryEvent('story_llm', 'LLM_FAILED', 'error', {
            provider: targetKey.providerId,
            model,
            kind: 'parse',
            attempts: retryAttemptsMade + 1,
            ms: elapsedMs,
          });
          dispatch({
            type: 'GEN_ERROR',
            error: mapLlmErrorToMessage('parse', {
              detail: err.message,
              key: secret,
              providerName: providerLabel,
            }),
          });
          return;
        }
        logStoryEvent('story_llm', 'LLM_FAILED', 'error', {
          provider: targetKey.providerId,
          model,
          kind: 'unknown',
          attempts: retryAttemptsMade + 1,
          ms: elapsedMs,
        });
        dispatch({
          type: 'GEN_ERROR',
          error: mapLlmErrorToMessage('unknown', {
            detail: err instanceof Error ? err.message : undefined,
            key: secret,
            providerName: providerLabel,
          }),
        });
      } finally {
        genInFlightRef.current = false;
      }
    },
    [
      activeSavedKey,
      clearCooldown,
      clearRetryTimer,
      currentModel,
      recordTest,
      startCooldown,
      state.ideaForm,
      touchKeyUsed,
    ]
  );

  const handlePickFallbackModel = (nextModel: string) => {
    setActiveModel(nextModel);
    clearCooldown();
    setFallbackModels([]);
    void runGeneration(activeSavedKey, nextModel);
  };

  const handleSwitchKey = (nextKeyId: string) => {
    const nextKey = aiKeys.find((k) => k.id === nextKeyId);
    if (!nextKey) return;
    const cached = getCachedModelEntry(nextKey.id);
    const nextModel =
      nextKey.lastModelId ??
      nextKey.manualModelId ??
      (cached && cached.models.length > 0
        ? defaultModelFor(nextKey.providerId, cached.models)
        : getProvider(nextKey.providerId).staticModels?.[0] ?? '');
    setActiveKey(nextKey.id, nextModel || null);
    clearCooldown();
    setFallbackModels([]);
    void runGeneration(nextKey, nextModel || undefined);
  };

  const handleIdeaSubmit = () => {
    if (!isOnline) {
      addToast({ type: 'warning', title: "You're offline — try a sample story or reconnect." });
      return;
    }
    if (!activeSavedKey) {
      setAutoGenerateAfterKey(true);
      setReplaceKeyTarget(null);
      setAddKeyOpen(true);
      return;
    }
    if (activeKeyMissingSecret) {
      setAutoGenerateAfterKey(true);
      setReplaceKeyTarget(activeSavedKey);
      setAddKeyOpen(true);
      return;
    }
    void runGeneration();
  };

  const handleKeyFlowSaved = (savedKey: SavedKey, suggestedModelId?: string) => {
    const chosenModel = suggestedModelId || savedKey.lastModelId || savedKey.manualModelId || '';
    setActiveKey(savedKey.id, chosenModel || null);
    setAddKeyOpen(false);
    setReplaceKeyTarget(null);
    if (autoGenerateAfterKey) {
      setAutoGenerateAfterKey(false);
      void runGeneration(savedKey, chosenModel || undefined);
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
        llmProvider: state.llmProvider ?? undefined,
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
      try {
        trackFunnel('saved', res.record.id);
      } catch {
        // ignore
      }
      clearStoryDraft();
      void requestPersistOnce();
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
  }, [addToast, state.ideaForm, state.llmModel, state.llmProvider, state.projectId, state.spec, state.videoMeta, upsertStoreProject, user]);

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
            llmProvider: state.llmProvider ?? undefined,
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
          if (stored.reason === 'quota') {
            logStoryEvent('story_export', 'STORAGE_QUOTA', 'warn', {
              resId: res.resId,
              frames: res.frames,
            });
          }
          storageWarning = "Couldn't keep a copy on this device — download the MP4 before closing this page.";
        } else {
          clearStoryDraft();
          void requestPersistOnce();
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
    [addToast, state.ideaForm, state.llmModel, state.llmProvider, state.projectId, state.spec, upsertStoreProject, user]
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

      {interruptedJob && state.step !== 'preview' && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2 text-xs text-amber-800 dark:text-amber-200"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold leading-[1.45]">Your last export didn&apos;t finish</p>
              <p className="text-[11px] leading-[1.45] opacity-90">
                The tab closed or ran out of memory
                {interruptedJob.resId ? ` during ${interruptedJob.resId}` : ''}. When you export
                again, we&apos;ll suggest a lighter setting.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {state.evaluation?.story && (
              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_STEP', step: 'preview' })}
                className="min-h-[44px] px-3.5 rounded-xl bg-amber-600 text-white font-semibold"
              >
                Open preview
              </button>
            )}
            <button
              type="button"
              onClick={() => setInterruptedJob(null)}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text)] font-semibold"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {state.step === 'idea' && (
        <IdeaStep
          values={state.ideaForm}
          hasKey={Boolean(activeSavedKey)}
          providerId={activeSavedKey?.providerId}
          apiLabel={activeSavedKey?.label}
          apiLast4={activeSavedKey?.last4}
          keyNeedsReentry={activeKeyMissingSecret}
          modelId={currentModel}
          busy={state.genBusy}
          isOnline={isOnline}
          hasDraft={Boolean(state.ideaForm.idea.trim() || state.spec)}
          onChange={(patch) => dispatch({ type: 'PATCH_IDEA', patch })}
          onOpenApiPicker={() => {
            setAutoGenerateAfterKey(false);
            setKeyPickerOpen(true);
          }}
          onOpenModelPicker={() => {
            setAutoGenerateAfterKey(false);
            setModelPickerOpen(true);
          }}
          onAddKey={() => {
            setAutoGenerateAfterKey(false);
            setReplaceKeyTarget(null);
            setAddKeyOpen(true);
          }}
          onSubmit={handleIdeaSubmit}
          onPickSample={handlePickSample}
          onOpenVideos={() => setVideosOpen(true)}
          onStartOver={() => {
            clearStoryDraft();
            clearCooldown();
            setFallbackModels([]);
            dispatch({ type: 'RESET' });
          }}
        />
      )}

      {state.step === 'script' && (
        <ScriptStep
          busy={state.genBusy}
          stage={state.genStage}
          startedAtMs={state.genStartedAt}
          streamProgress={streamProgress}
          error={state.genError}
          retryStatus={retryStatus}
          cooldownSec={cooldownSec}
          fallbackModels={fallbackModels}
          otherKeys={otherReadyKeys}
          onCancel={() => {
            clearRetryTimer();
            setStreamProgress(null);
            abortRef.current?.abort();
            dispatch({ type: 'CANCEL_GEN' });
          }}
          onRetry={() => void runGeneration()}
          onChangeKey={() => {
            setAutoGenerateAfterKey(false);
            setKeyPickerOpen(true);
          }}
          onPickFallbackModel={handlePickFallbackModel}
          onSwitchKey={handleSwitchKey}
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
        <StoryErrorBoundary
          key={boundaryResetKey}
          onResetEngine={() => setBoundaryResetKey((k) => k + 1)}
          onBackToScript={() => dispatch({ type: 'SET_STEP', step: 'review' })}
        >
          <StoryStage
            story={state.evaluation.story}
            interruptedJob={interruptedJob}
            onDismissInterrupted={() => setInterruptedJob(null)}
            onBackToReview={() => dispatch({ type: 'SET_STEP', step: 'review' })}
            onExportFinished={handleExportFinished}
          />
        </StoryErrorBoundary>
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
            clearStoryDraft();
            clearCooldown();
            setFallbackModels([]);
            dispatch({ type: 'RESET' });
            router.replace('/new');
          }}
          onBackToPreview={() => dispatch({ type: 'SET_STEP', step: 'preview' })}
          onBackToReview={() => dispatch({ type: 'SET_STEP', step: 'review' })}
          onOpenVideos={() => setVideosOpen(true)}
        />
      )}

      <VideosSheet open={videosOpen} onClose={() => setVideosOpen(false)} />

      <KeyPickerSheet
        open={keyPickerOpen}
        keys={aiKeys}
        missingSecrets={aiMissingSecrets}
        activeKeyId={activeKeyId}
        onSelect={(k) => {
          const cached = getCachedModelEntry(k.id);
          const nextModel =
            k.lastModelId ??
            k.manualModelId ??
            (cached && cached.models.length > 0
              ? defaultModelFor(k.providerId, cached.models)
              : getProvider(k.providerId).staticModels?.[0] ?? null);
          setActiveKey(k.id, nextModel);
          if (aiMissingSecrets[k.id]) {
            setReplaceKeyTarget(k);
            setAddKeyOpen(true);
          }
        }}
        onAddKey={() => {
          setReplaceKeyTarget(null);
          setAddKeyOpen(true);
        }}
        onClose={() => setKeyPickerOpen(false)}
      />

      <ModelPickerSheet
        open={modelPickerOpen}
        savedKey={activeSavedKey}
        selectedModelId={currentModel}
        onSelect={(modelId) => {
          setActiveModel(modelId);
        }}
        onRequestReplaceKey={(k) => {
          setReplaceKeyTarget(k);
          setAddKeyOpen(true);
        }}
        onClose={() => setModelPickerOpen(false)}
      />

      <AddKeyFlow
        open={addKeyOpen}
        replaceKey={replaceKeyTarget}
        onSaved={handleKeyFlowSaved}
        onClose={() => {
          setAddKeyOpen(false);
          setReplaceKeyTarget(null);
          setAutoGenerateAfterKey(false);
        }}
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
