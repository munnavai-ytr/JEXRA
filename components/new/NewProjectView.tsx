'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileText, Sparkles } from 'lucide-react';
import {
  alignFromCharTimings,
  alignNarration,
  buildEnvelope,
  clearVoice,
  createRegistry,
  detectSpeech,
  DIRECTOR_PROMPT_VERSION,
  directVideo,
  redoScene,
  registerCoreModules,
  retimeSpec,
  updateVoiceSync,
  validateSpec,
  type CaptionWord,
  type DirectedScene,
  type DirectorStage,
  type ElevenCharAlignment,
  type VideoSpec,
} from '@/lib/engine';
import { decodeVoiceFile } from '@/lib/audio/decode';
import { deleteVoice, getVoice, putVoice } from '@/lib/audio/voiceStore';
import {
  getCachedAiVoice,
  putCachedAiVoice,
} from '@/lib/connections/browser/aiVoiceCache';
import { ensureFreshCredentials } from '@/lib/connections/elevenlabs/oauth/browser/tokenStore';
import {
  listModels,
  listVoices,
  textToSpeechWithTimestamps,
} from '@/lib/connections/elevenlabs/browser/api';
import { ConnectionError } from '@/lib/connections/elevenlabs/errors';
import {
  buildConnectSettingsUrl,
  buildNewProjectResumeUrl,
  buildNewProjectReturnUrl,
} from '@/lib/connections/redirect';
import {
  installConnectionsWindowSync,
  isElevenMetaConnected,
  useConnectionsStore,
} from '@/lib/connections/useConnectionsStore';
import {
  diffPlans,
  getBlockingPlanErrors,
  normalizePlan,
  planVideo,
  revisePlan,
  type VideoPlan,
} from '@/lib/engine/plan';
import { useAiStore } from '@/lib/ai/useAiStore';
import { makePackSnapshot } from '@/lib/packs/compose';
import { usePacksStore } from '@/lib/packs/usePacksStore';
import type { PackSnapshot } from '@/lib/packs/types';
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
import {
  buildVideoProjectPayload,
  readVideoFromProject,
  type StoredBuildMeta,
} from '@/lib/newProject/projectVideo';
import { createPlanLlmAdapter, mapLlmErrorToUiError } from '@/lib/planLlmAdapter';
import type { ProjectRecord } from '@/lib/types';
import { fetchAndMergeUserProjects, saveProjectWithLocalMirror } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import { KeyPickerSheet } from '@/components/ai/KeyPickerSheet';
import { ModelPickerSheet } from '@/components/ai/ModelPickerSheet';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import { BuildStep } from './BuildStep';
import { ConfirmPlanSheet } from './ConfirmPlanSheet';
import { IdeaStep } from './IdeaStep';
import { PlanErrorCard, type PlanErrorCardData } from './PlanErrorCard';
import { PlanningCard } from './PlanningCard';
import { PlanStep } from './PlanStep';
import { PlanStepper } from './PlanStepper';
import { PreviewStep } from './PreviewStep';
import type {
  AiVoiceErrorState,
  GenerateAiVoiceRequest,
  VoiceErrorState,
  VoiceProcessingStage,
} from './VoiceCard';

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
  const resumeParam = searchParams.get('resume');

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

  const connectionsHydrated = useConnectionsStore((s) => s.hydrated);
  const hydrateConnections = useConnectionsStore((s) => s.hydrate);
  const elevenMeta = useConnectionsStore((s) => s.elevenlabs);
  const setElevenLabsCatalog = useConnectionsStore((s) => s.setElevenLabsCatalog);
  const setElevenLabsProblem = useConnectionsStore((s) => s.setElevenLabsProblem);
  const setElevenLabsNeedsReconnect = useConnectionsStore(
    (s) => s.setElevenLabsNeedsReconnect
  );
  const setElevenLabsTokenExpiry = useConnectionsStore(
    (s) => s.setElevenLabsTokenExpiry
  );
  const setPreferredVoiceForLanguage = useConnectionsStore(
    (s) => s.setPreferredVoiceForLanguage
  );

  const packsHydrated = usePacksStore((s) => s.hydrated);
  const hydratePacks = usePacksStore((s) => s.hydrate);
  const allPacks = usePacksStore((s) => s.packs);
  const lastUsedPackId = usePacksStore((s) => s.lastUsedId);
  const setLastUsedPackId = usePacksStore((s) => s.setLastUsed);

  const registry = useMemo(() => {
    const r = createRegistry();
    registerCoreModules(r);
    return r;
  }, []);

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

  // Director build & preview state
  const [builtSpec, setBuiltSpec] = useState<VideoSpec | null>(null);
  const [buildMeta, setBuildMeta] = useState<StoredBuildMeta | undefined>(undefined);
  const [building, setBuilding] = useState(false);
  const [redoing, setRedoing] = useState(false);
  const [sceneStatuses, setSceneStatuses] = useState<Record<string, DirectorStage>>({});
  const [buildCallsUsed, setBuildCallsUsed] = useState(0);
  const [buildMaxCalls, setBuildMaxCalls] = useState(0);
  const [buildStartedAt, setBuildStartedAt] = useState<number | null>(null);
  const [buildModelName, setBuildModelName] = useState<string | null>(null);
  const [buildRetryNotice, setBuildRetryNotice] = useState<string | null>(null);
  const [buildError, setBuildError] = useState<PlanErrorCardData | null>(null);
  const [planErrorMeta, setPlanErrorMeta] = useState<{
    details?: string;
    lastWorkingModel?: string;
  } | null>(null);
  const [resumeCompletedCount, setResumeCompletedCount] = useState(0);

  // Device-local voice & AI voice state (blobs stay strictly in IndexedDB)
  const [voiceUrl, setVoiceUrl] = useState<string | null>(null);
  const [voicePeaks, setVoicePeaks] = useState<Float32Array | null>(null);
  const [voiceMissing, setVoiceMissing] = useState(false);
  const [voiceProcessingStage, setVoiceProcessingStage] =
    useState<VoiceProcessingStage>(null);
  const [voiceError, setVoiceError] = useState<VoiceErrorState | null>(null);
  const [aiVoiceError, setAiVoiceError] = useState<AiVoiceErrorState | null>(null);
  const [aiVoiceReused, setAiVoiceReused] = useState(false);
  const [aiOverDurationSec, setAiOverDurationSec] = useState<number | null>(null);
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);

  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const durationTouchedRef = useRef(false);
  const selectedPackTouchedRef = useRef(false);
  const restoredLastPackRef = useRef(false);

  const abortRef = useRef<AbortController | null>(null);
  const aiVoiceAbortRef = useRef<AbortController | null>(null);
  const buildingGuardRef = useRef(false);
  const resumeScenesRef = useRef<Record<string, DirectedScene>>({});
  const firstBeatTitleRef = useRef<HTMLInputElement | null>(null);
  const shouldFocusFirstBeatRef = useRef(false);
  const lastLoadedParamRef = useRef<string | null>(null);
  const checkedResumeRef = useRef(false);
  const voiceUrlRef = useRef<string | null>(null);
  const loadedVoiceKeyRef = useRef<string | null>(null);
  const voiceBaseWordsRef = useRef<CaptionWord[]>([]);
  const voiceSaveTimerRef = useRef<number | null>(null);
  const builtSpecRef = useRef<VideoSpec | null>(null);
  const buildMetaRef = useRef<StoredBuildMeta | undefined>(undefined);

  useEffect(() => {
    builtSpecRef.current = builtSpec;
  }, [builtSpec]);

  useEffect(() => {
    buildMetaRef.current = buildMeta;
  }, [buildMeta]);

  const replaceVoiceUrl = useCallback((nextUrl: string | null) => {
    if (voiceUrlRef.current && voiceUrlRef.current !== nextUrl) {
      try {
        URL.revokeObjectURL(voiceUrlRef.current);
      } catch {
        // ignore revoke errors
      }
    }
    voiceUrlRef.current = nextUrl;
    setVoiceUrl(nextUrl);
  }, []);

  // Hydrate BYOK, Connections & Packs stores on mount
  useEffect(() => {
    if (!hydrated) {
      hydrate();
    }
    if (!connectionsHydrated) {
      hydrateConnections();
    }
    if (!packsHydrated) {
      hydratePacks();
    }
  }, [hydrated, hydrate, connectionsHydrated, hydrateConnections, packsHydrated, hydratePacks]);

  // Sync ElevenLabs connection metadata across windows after OAuth callback completes
  useEffect(() => {
    return installConnectionsWindowSync();
  }, []);

  // Restore last used pack only if it still exists
  useEffect(() => {
    if (!packsHydrated || restoredLastPackRef.current || selectedPackTouchedRef.current) return;
    restoredLastPackRef.current = true;
    if (!lastUsedPackId) return;
    const exists = allPacks.find((item) => item.pack.id === lastUsedPackId);
    if (!exists) return;
    Promise.resolve().then(() => {
      if (selectedPackTouchedRef.current) return;
      setSelectedPackId(exists.pack.id);
    });
  }, [packsHydrated, lastUsedPackId, allPacks]);

  // Abort any in-flight AI call, clear timers, and revoke object URL on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      aiVoiceAbortRef.current?.abort();
      if (voiceSaveTimerRef.current !== null) {
        window.clearTimeout(voiceSaveTimerRef.current);
      }
      if (voiceUrlRef.current) {
        try {
          URL.revokeObjectURL(voiceUrlRef.current);
        } catch {
          // ignore
        }
        voiceUrlRef.current = null;
      }
    };
  }, []);

  // Warn before unloading while planning, revising, building, or redoing
  useEffect(() => {
    if (!state.planning && !state.revising && !building && !redoing) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [state.planning, state.revising, building, redoing]);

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
              title: 'Saved project not found',
            });
            return;
          }

          // Check spec-v1 first
          const storedVideo = readVideoFromProject(found);
          if (storedVideo) {
            setBuiltSpec(storedVideo.spec);
            setBuildMeta(storedVideo.build);
            resumeScenesRef.current = {};
            setResumeCompletedCount(0);
            dispatch({
              type: 'LOAD_DRAFT',
              draft: {
                projectId: found.id,
                idea: storedVideo.idea,
                durationPref: storedVideo.durationPref,
                plan: storedVideo.plan,
                history: [],
                answers: {},
                modelUsed: found.model,
                confirmedAt: storedVideo.confirmedAt,
                packSnapshot: storedVideo.pack ?? null,
                updatedAt: Date.now(),
              },
            });
            dispatch({ type: 'ENTER_PREVIEW', projectId: found.id });
            return;
          }

          // Fall back to plan-only (including corrupt spec-v1 gracefully)
          const stored = readPlanFromProject(found);
          if (!stored) {
            addToast({
              type: 'info',
              title: "This project doesn't have an editable plan yet",
            });
            return;
          }

          setBuiltSpec(null);
          setBuildMeta(undefined);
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
              packSnapshot: stored.pack ?? null,
              updatedAt: Date.now(),
            },
          });
        } catch {
          if (active) {
            addToast({
              type: 'error',
              title: 'Could not open saved project',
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
      if (!hasContent) return;
      if (resumeParam === '1') {
        dispatch({ type: 'LOAD_DRAFT', draft: saved });
        router.replace('/new');
        return;
      }
      if (!saved.confirmedAt) {
        setResumeCandidate(saved);
      }
    });

    return () => {
      active = false;
    };
  }, [projectParam, resumeParam, router, user?.id, addToast]);

  // Hydrate voice blob from IndexedDB when previewing a project with an attached voice asset
  const attachedVoiceAssetId = builtSpec?.audio.voice?.assetId ?? null;
  const currentVoiceScopeId = state.projectId || 'draft';
  useEffect(() => {
    let active = true;
    if (state.step !== 'preview' || !attachedVoiceAssetId) {
      if (!attachedVoiceAssetId && loadedVoiceKeyRef.current !== null) {
        loadedVoiceKeyRef.current = null;
        Promise.resolve().then(() => {
          if (!active) return;
          replaceVoiceUrl(null);
          setVoicePeaks(null);
          setVoiceMissing(false);
        });
      }
      return () => {
        active = false;
      };
    }

    const key = `${currentVoiceScopeId}::${attachedVoiceAssetId}`;
    if (loadedVoiceKeyRef.current === key) {
      return () => {
        active = false;
      };
    }
    loadedVoiceKeyRef.current = key;

    Promise.resolve().then(async () => {
      const record = await getVoice(currentVoiceScopeId, attachedVoiceAssetId);
      if (!active) return;
      if (!record) {
        replaceVoiceUrl(null);
        setVoicePeaks(null);
        setVoiceMissing(true);
        return;
      }
      const nextUrl = URL.createObjectURL(record.blob);
      replaceVoiceUrl(nextUrl);
      setVoiceMissing(false);
      // Reset baseWords from current spec offset so sync slider starts cleanly
      const specNow = builtSpecRef.current;
      if (specNow?.audio.voice) {
        const off = specNow.audio.voice.offsetSec;
        voiceBaseWordsRef.current = (specNow.captions.words ?? []).map((w) => ({
          t0: Math.max(0, w.t0 - off),
          t1: Math.max(0.001, w.t1 - off),
          text: w.text,
        }));
      }
      const decoded = await decodeVoiceFile(record.blob);
      if (!active) return;
      if (decoded.ok) {
        setVoicePeaks(decoded.peaks);
      } else {
        setVoicePeaks(null);
      }
    });

    return () => {
      active = false;
    };
  }, [state.step, attachedVoiceAssetId, currentVoiceScopeId, replaceVoiceUrl]);

  // Debounced auto-save to localStorage (600ms) for idea/plan drafts only
  useEffect(() => {
    if (resumeCandidate || loadingProject || state.step === 'build' || state.step === 'preview') {
      return;
    }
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
        packSnapshot: state.packSnapshot,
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
    state.packSnapshot,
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

  const syncProjectRecordToStore = useCallback(
    (record: ProjectRecord, previousId?: string) => {
      if (!user?.id) return;
      const currentProjects = useAppStore.getState().projects;
      useAppStore
        .getState()
        .setProjects([
          record,
          ...currentProjects.filter((p) => p.id !== record.id && p.id !== previousId),
        ]);
    },
    [user?.id]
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
    setPlanErrorMeta(null);
    setResumeCandidate(null);

    try {
      const adapter = await createPlanLlmAdapter({
        purpose: 'plan',
        onNotice: (notice) => dispatch({ type: 'SET_RETRY_NOTICE', notice }),
      });

      const chosenPack = selectedPackId
        ? allPacks.find((p) => p.pack.id === selectedPackId) ?? null
        : null;
      const packSnapshot: PackSnapshot | null = chosenPack
        ? makePackSnapshot(chosenPack.pack)
        : null;

      const result = await planVideo(
        {
          idea: trimmedIdea,
          durationPref: state.durationPref,
          ...(packSnapshot && packSnapshot.planGuides.length > 0
            ? { packGuides: packSnapshot.planGuides }
            : {}),
        },
        {
          llm: adapter.llm,
          signal: controller.signal,
          onStage: (stage) => dispatch({ type: 'SET_STAGE', stage }),
        }
      );

      if (controller.signal.aborted) return;

      shouldFocusFirstBeatRef.current = true;
      setPlanErrorMeta(null);
      dispatch({
        type: 'PLAN_SUCCEEDED',
        plan: result.plan,
        fixed: result.fixed,
        warnings: result.warnings,
        model: adapter.model,
        packSnapshot,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortLike(err)) {
        setPlanErrorMeta(null);
        dispatch({ type: 'PLAN_CANCELED' });
        return;
      }
      const mapped = mapLlmErrorToUiError(err, {
        keyId: activeKeyId,
        currentModel: activeModel,
      });
      setPlanErrorMeta({
        details: mapped.details,
        lastWorkingModel: mapped.lastWorkingModel,
      });
      dispatch({
        type: 'PLAN_FAILED',
        error: { message: mapped.message, action: mapped.action },
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [state.idea, state.durationPref, selectedPackId, allPacks, activeKeyId, activeModel]);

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
    setPlanErrorMeta(null);

    try {
      const adapter = await createPlanLlmAdapter({
        purpose: 'revise',
        onNotice: (notice) => dispatch({ type: 'SET_RETRY_NOTICE', notice }),
      });

      const result = await revisePlan(
        {
          plan: previousPlan,
          instruction,
          ...(state.packSnapshot && state.packSnapshot.planGuides.length > 0
            ? { packGuides: state.packSnapshot.planGuides }
            : {}),
        },
        {
          llm: adapter.llm,
          signal: controller.signal,
          onStage: (stage) => dispatch({ type: 'SET_STAGE', stage }),
        }
      );

      if (controller.signal.aborted) return;

      const changes = diffPlans(previousPlan, result.plan);
      setPlanErrorMeta(null);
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
        setPlanErrorMeta(null);
        dispatch({ type: 'PLAN_CANCELED' });
        return;
      }
      const mapped = mapLlmErrorToUiError(err, {
        keyId: activeKeyId,
        currentModel: activeModel,
      });
      setPlanErrorMeta({
        details: mapped.details,
        lastWorkingModel: mapped.lastWorkingModel,
      });
      dispatch({
        type: 'REVISE_FAILED',
        error: { message: mapped.message, action: mapped.action },
      });
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  }, [state.plan, state.reviseInput, state.answers, state.packSnapshot, activeKeyId, activeModel]);

  const runDirectorBuild = useCallback(
    async (input: {
      plan: VideoPlan;
      projectId: string;
      confirmedAt: string;
      fresh: boolean;
      packSnapshot?: PackSnapshot | null;
    }) => {
      if (buildingGuardRef.current) return;
      buildingGuardRef.current = true;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (input.fresh) {
        resumeScenesRef.current = {};
        setResumeCompletedCount(0);
      }

      const initialStatuses: Record<string, DirectorStage> = {};
      for (const beat of input.plan.beats) {
        initialStatuses[beat.id] = resumeScenesRef.current[beat.id] ? 'done' : 'waiting';
      }

      const maxCalls = input.plan.beats.length * 2 + 2;
      setSceneStatuses(initialStatuses);
      setBuildCallsUsed(0);
      setBuildMaxCalls(maxCalls);
      setBuildStartedAt(Date.now());
      setBuildModelName(activeModel);
      setBuildRetryNotice(null);
      setBuildError(null);
      setBuilding(true);

      try {
        const adapter = await createPlanLlmAdapter({
          purpose: 'scene',
          onNotice: (notice) => setBuildRetryNotice(notice),
        });
        setBuildModelName(adapter.model ?? activeModel);

        const result = await directVideo(
          input.plan,
          {
            llm: adapter.llm,
            registry,
            signal: controller.signal,
            onProgress: (ev) => {
              setBuildCallsUsed(ev.callsUsed);
              setBuildMaxCalls(ev.maxCalls);
              if (ev.retryNotice) {
                setBuildRetryNotice(ev.retryNotice);
              }
              setSceneStatuses((prev) => ({
                ...prev,
                [ev.beatId]: ev.stage,
              }));
            },
          },
          {
            maxCalls,
            resume: input.fresh ? undefined : resumeScenesRef.current,
            ...(input.packSnapshot && input.packSnapshot.directorSections.length > 0
              ? { extraPromptSections: input.packSnapshot.directorSections }
              : {}),
            onSceneDone: (directed) => {
              resumeScenesRef.current = {
                ...resumeScenesRef.current,
                [directed.beatId]: directed,
              };
              setResumeCompletedCount(Object.keys(resumeScenesRef.current).length);
            },
          }
        );

        if (controller.signal.aborted) return;

        const nextMeta: StoredBuildMeta = {
          callsUsed: result.callsUsed,
          maxCalls: result.maxCalls,
          fixed: result.fixed,
          warnings: result.warnings,
          lintWarnings: result.lintWarnings,
          fallbackBeatIds: result.fallbackBeatIds,
          model: adapter.model ?? activeModel,
          builtAt: new Date().toISOString(),
          promptVersion: DIRECTOR_PROMPT_VERSION,
          originalDurations: result.spec.scenes.map((s) => s.dur),
        };

        const ownerId = user?.id || 'local-device';
        const videoPayload = buildVideoProjectPayload({
          id: input.projectId,
          plan: input.plan,
          spec: result.spec,
          idea: state.idea,
          durationPref: state.durationPref,
          model: adapter.model ?? activeModel,
          confirmedAt: input.confirmedAt,
          build: nextMeta,
          pack: input.packSnapshot ?? undefined,
        });
        const saved = await saveProjectWithLocalMirror(ownerId, videoPayload);
        syncProjectRecordToStore(saved.record, input.projectId);

        resumeScenesRef.current = {};
        setResumeCompletedCount(0);
        setBuiltSpec(result.spec);
        setBuildMeta(nextMeta);
        setBuildRetryNotice(null);
        setLastSyncNote(
          saved.synced
            ? 'Saved to your account and this device.'
            : 'Saved on this device. Cloud sync will retry when online.'
        );
        dispatch({ type: 'ENTER_PREVIEW', projectId: saved.record.id });
        addToast({
          type: 'success',
          title:
            result.fallbackBeatIds.length > 0
              ? 'Video ready (some simple scenes used)'
              : 'Video built and saved',
        });
      } catch (err) {
        if (controller.signal.aborted || isAbortLike(err)) {
          setBuildRetryNotice(null);
          return;
        }
        const mapped = mapLlmErrorToUiError(err, {
          keyId: activeKeyId,
          currentModel: activeModel,
        });
        setBuildError({
          message: mapped.message,
          action: mapped.action,
          details: mapped.details,
          lastWorkingModel: mapped.lastWorkingModel,
        });
        setBuildRetryNotice(null);
      } finally {
        buildingGuardRef.current = false;
        setBuilding(false);
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [activeKeyId, activeModel, registry, user, state.idea, state.durationPref, syncProjectRecordToStore, addToast]
  );

  const handleConfirmAndBuild = useCallback(async () => {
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
        pack: state.packSnapshot ?? undefined,
      });

      const ownerId = user?.id || 'local-device';
      const saved = await saveProjectWithLocalMirror(ownerId, payload);
      syncProjectRecordToStore(saved.record, state.projectId);

      clearPersistedDraft();
      setConfirmOpen(false);
      dispatch({
        type: 'CONFIRM_SAVED',
        projectId: saved.record.id,
        confirmedAt,
      });

      void runDirectorBuild({
        plan: normalized,
        projectId: saved.record.id,
        confirmedAt,
        fresh: true,
        packSnapshot: state.packSnapshot,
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
  }, [
    state.plan,
    state.durationPref,
    state.projectId,
    state.idea,
    state.modelUsed,
    state.packSnapshot,
    activeModel,
    user,
    syncProjectRecordToStore,
    addToast,
    runDirectorBuild,
  ]);

  const handleRetryRemainingBuild = useCallback(() => {
    if (!state.plan || !state.projectId) return;
    const normalized = normalizePlan(state.plan, { durationPref: state.durationPref }).plan;
    void runDirectorBuild({
      plan: normalized,
      projectId: state.projectId,
      confirmedAt: state.confirmedAt ?? new Date().toISOString(),
      fresh: false,
      packSnapshot: state.packSnapshot,
    });
  }, [state.plan, state.projectId, state.durationPref, state.confirmedAt, state.packSnapshot, runDirectorBuild]);

  const handleRegenerateAll = useCallback(() => {
    if (!state.plan || !state.projectId) return;
    const normalized = normalizePlan(state.plan, { durationPref: state.durationPref }).plan;
    const confirmedAt = state.confirmedAt ?? new Date().toISOString();
    dispatch({ type: 'GO_TO_STEP', step: 'build' });
    void runDirectorBuild({
      plan: normalized,
      projectId: state.projectId,
      confirmedAt,
      fresh: true,
      packSnapshot: state.packSnapshot,
    });
  }, [state.plan, state.projectId, state.durationPref, state.confirmedAt, state.packSnapshot, runDirectorBuild]);

  const handleRedoScene = useCallback(
    async (beatId: string, instruction: string) => {
      if (!builtSpec || !state.plan || redoing) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setRedoing(true);
      try {
        const adapter = await createPlanLlmAdapter({
          purpose: 'scene',
          onNotice: (notice) => {
            if (notice) addToast({ type: 'info', title: notice });
          },
        });

        const res = await redoScene(
          builtSpec,
          state.plan,
          beatId,
          {
            llm: adapter.llm,
            registry,
            signal: controller.signal,
          },
          {
            instruction: instruction || undefined,
            ...(state.packSnapshot && state.packSnapshot.directorSections.length > 0
              ? { extraPromptSections: state.packSnapshot.directorSections }
              : {}),
          }
        );

        if (controller.signal.aborted) return;

        const nextFallbackIds =
          res.sceneReport.source === 'fallback'
            ? Array.from(new Set([...(buildMeta?.fallbackBeatIds ?? []), beatId]))
            : (buildMeta?.fallbackBeatIds ?? []).filter((id) => id !== beatId);

        const nextMeta: StoredBuildMeta = {
          callsUsed: (buildMeta?.callsUsed ?? 0) + res.callsUsed,
          maxCalls: (buildMeta?.maxCalls ?? 0) + 2,
          fixed: Array.from(new Set([...(buildMeta?.fixed ?? []), ...res.fixed])),
          warnings: Array.from(new Set([...(buildMeta?.warnings ?? []), ...res.warnings])),
          lintWarnings: res.lintWarnings,
          fallbackBeatIds: nextFallbackIds,
          model: adapter.model ?? activeModel,
          builtAt: new Date().toISOString(),
          promptVersion: DIRECTOR_PROMPT_VERSION,
          ...(buildMeta?.originalDurations ? { originalDurations: buildMeta.originalDurations } : {}),
          ...(buildMeta?.voiceFileName ? { voiceFileName: buildMeta.voiceFileName } : {}),
          ...(buildMeta?.voiceConfidence !== undefined
            ? { voiceConfidence: buildMeta.voiceConfidence }
            : {}),
          ...(buildMeta?.voiceSource ? { voiceSource: buildMeta.voiceSource } : {}),
          ...(buildMeta?.voiceModelId ? { voiceModelId: buildMeta.voiceModelId } : {}),
          ...(buildMeta?.voiceLanguage ? { voiceLanguage: buildMeta.voiceLanguage } : {}),
        };

        const ownerId = user?.id || 'local-device';
        const confirmedAt = state.confirmedAt ?? new Date().toISOString();
        const saved = await saveProjectWithLocalMirror(
          ownerId,
          buildVideoProjectPayload({
            id: state.projectId,
            plan: state.plan,
            spec: res.spec,
            idea: state.idea,
            durationPref: state.durationPref,
            model: adapter.model ?? activeModel,
            confirmedAt,
            build: nextMeta,
            pack: state.packSnapshot ?? undefined,
          })
        );
        syncProjectRecordToStore(saved.record, state.projectId);

        setBuiltSpec(res.spec);
        setBuildMeta(nextMeta);
        setLastSyncNote(
          saved.synced
            ? 'Scene updated and saved.'
            : 'Scene updated on this device.'
        );
        addToast({
          type: 'success',
          title:
            res.sceneReport.source === 'fallback'
              ? 'Scene updated (simple scene used)'
              : 'Scene updated',
        });
      } catch (err) {
        if (controller.signal.aborted || isAbortLike(err)) return;
        const mapped = mapLlmErrorToUiError(err);
        addToast({
          type: 'error',
          title: 'Could not redo scene',
          message: mapped.message,
        });
      } finally {
        setRedoing(false);
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [
      builtSpec,
      state.plan,
      state.projectId,
      state.idea,
      state.durationPref,
      state.confirmedAt,
      state.packSnapshot,
      redoing,
      buildMeta,
      activeModel,
      registry,
      user,
      syncProjectRecordToStore,
      addToast,
    ]
  );

  const handleCancelActive = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBuilding(false);
    setBuildRetryNotice(null);
    dispatch({ type: 'PLAN_CANCELED' });
  }, []);

  const persistVoiceProject = useCallback(
    async (specToSave: VideoSpec, metaToSave: StoredBuildMeta | undefined) => {
      if (!state.plan) return;
      const ownerId = user?.id || 'local-device';
      const confirmedAt = state.confirmedAt ?? new Date().toISOString();
      const saved = await saveProjectWithLocalMirror(
        ownerId,
        buildVideoProjectPayload({
          id: state.projectId,
          plan: state.plan,
          spec: specToSave,
          idea: state.idea,
          durationPref: state.durationPref,
          model: metaToSave?.model ?? activeModel,
          confirmedAt,
          build: metaToSave,
          pack: state.packSnapshot ?? undefined,
        })
      );
      syncProjectRecordToStore(saved.record, state.projectId);
      setLastSyncNote(
        saved.synced
          ? 'Saved to your account and this device.'
          : 'Saved on this device. Cloud sync will retry when online.'
      );
    },
    [
      state.plan,
      state.confirmedAt,
      state.projectId,
      state.idea,
      state.durationPref,
      state.packSnapshot,
      activeModel,
      user,
      syncProjectRecordToStore,
    ]
  );

  const runVoiceAlignment = useCallback(
    async (blob: Blob, fileName: string) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = state.plan;
      if (!currentSpec || !currentPlan) return;

      const scopeId = state.projectId || 'draft';
      const prevAssetId = currentSpec.audio.voice?.assetId;
      const prevMeta = buildMetaRef.current;

      setVoiceError(null);
      setVoiceProcessingStage('reading');

      const decoded = await decodeVoiceFile(blob);
      if (!decoded.ok) {
        setVoiceProcessingStage(null);
        setVoiceError({ reason: decoded.reason, durationSec: decoded.durationSec });
        return;
      }

      setVoiceProcessingStage('matching');

      const env = buildEnvelope(decoded.samplesMono16k, decoded.sampleRate);
      const detection = detectSpeech(env);
      if (detection.segments.length === 0) {
        setVoiceProcessingStage(null);
        setVoiceError({ reason: 'silent', durationSec: decoded.durationSec });
        return;
      }

      const alignment = alignNarration({
        beats: currentPlan.beats.map((b) => ({ id: b.id, narration: b.narration })),
        segments: detection.segments,
        pauses: detection.pauses,
        speechStart: detection.speechStart,
        speechEnd: detection.speechEnd,
        locale: currentPlan.language,
      });

      const originalDurations =
        prevMeta?.originalDurations && prevMeta.originalDurations.length === currentSpec.scenes.length
          ? prevMeta.originalDurations
          : currentSpec.scenes.map((s) => s.dur);

      const retimed = retimeSpec(currentSpec, alignment, {
        assetId: decoded.assetId,
        mime: decoded.mime,
        bytes: decoded.bytes,
        audioDurationSec: decoded.durationSec,
        offsetSec: 0,
        gain: currentSpec.audio.voice?.gain ?? 1,
      });

      const validated = validateSpec(retimed.spec, registry);
      const finalSpec = validated.spec ?? retimed.spec;

      const stored = await putVoice(scopeId, decoded.assetId, blob, {
        fileName,
        mime: decoded.mime,
        bytes: decoded.bytes,
        durationSec: decoded.durationSec,
        updatedAt: Date.now(),
      });

      if (prevAssetId && prevAssetId !== decoded.assetId) {
        await deleteVoice(scopeId, prevAssetId);
      }

      const nextMeta: StoredBuildMeta = {
        callsUsed: prevMeta?.callsUsed ?? 0,
        maxCalls: prevMeta?.maxCalls ?? 0,
        fixed: prevMeta?.fixed ?? [],
        warnings: prevMeta?.warnings ?? [],
        lintWarnings: prevMeta?.lintWarnings ?? [],
        fallbackBeatIds: prevMeta?.fallbackBeatIds ?? [],
        model: prevMeta?.model ?? activeModel,
        builtAt: prevMeta?.builtAt ?? new Date().toISOString(),
        promptVersion: prevMeta?.promptVersion ?? DIRECTOR_PROMPT_VERSION,
        originalDurations,
        voiceFileName: fileName,
        voiceConfidence: alignment.confidence,
        voiceSource: 'upload',
      };

      voiceBaseWordsRef.current = alignment.words;
      loadedVoiceKeyRef.current = `${scopeId}::${decoded.assetId}`;
      const nextUrl = URL.createObjectURL(blob);
      replaceVoiceUrl(nextUrl);
      setVoicePeaks(decoded.peaks);
      setVoiceMissing(false);
      setAiVoiceError(null);
      setAiVoiceReused(false);
      setAiOverDurationSec(null);
      setBuiltSpec(finalSpec);
      setBuildMeta(nextMeta);
      setVoiceProcessingStage(null);

      await persistVoiceProject(finalSpec, nextMeta);

      addToast({
        type: stored ? 'success' : 'warning',
        title: stored
          ? 'Voice matched to captions'
          : 'Voice matched (could not persist locally on this browser)',
      });
    },
    [state.plan, state.projectId, registry, activeModel, replaceVoiceUrl, persistVoiceProject, addToast]
  );

  const handleAttachVoice = useCallback(
    (file: File) => {
      void runVoiceAlignment(file, file.name || 'Voice recording');
    },
    [runVoiceAlignment]
  );

  const handleConnectElevenLabsFromPlan = useCallback(() => {
    setConfirmOpen(false);
    writePersistedDraft({
      projectId: state.projectId,
      idea: state.idea,
      durationPref: state.durationPref,
      plan: state.plan,
      history: state.history,
      answers: state.answers,
      modelUsed: state.modelUsed,
      confirmedAt: state.confirmedAt,
      packSnapshot: state.packSnapshot,
      updatedAt: Date.now(),
    });
    router.push(buildConnectSettingsUrl('elevenlabs', buildNewProjectResumeUrl()));
  }, [
    state.projectId,
    state.idea,
    state.durationPref,
    state.plan,
    state.history,
    state.answers,
    state.modelUsed,
    state.confirmedAt,
    state.packSnapshot,
    router,
  ]);

  const handleConnectElevenLabsFromPreview = useCallback(() => {
    if (!state.projectId) {
      handleConnectElevenLabsFromPlan();
      return;
    }
    router.push(
      buildConnectSettingsUrl('elevenlabs', buildNewProjectReturnUrl(state.projectId))
    );
  }, [state.projectId, handleConnectElevenLabsFromPlan, router]);

  const handleRefreshElevenCatalog = useCallback(async () => {
    setCatalogRefreshing(true);
    setAiVoiceError(null);
    try {
      const fresh = await ensureFreshCredentials({
        onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
        onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
      });
      if (!fresh.ok) {
        if (fresh.reason === 'needs_reconnect') {
          setElevenLabsNeedsReconnect(fresh.message);
        } else {
          setElevenLabsProblem({
            message: fresh.message,
            details: fresh.reason,
          });
        }
        setAiVoiceError({
          kind: fresh.reason === 'network' ? 'network' : 'auth',
          message: fresh.message,
        });
        return;
      }
      const onUnauthorizedRefresh = async () => {
        const retried = await ensureFreshCredentials({
          forceRefresh: true,
          onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
          onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
        });
        if (!retried.ok) {
          if (retried.reason === 'needs_reconnect') {
            setElevenLabsNeedsReconnect(retried.message);
          }
          return null;
        }
        return retried.creds;
      };
      const [models, voices] = await Promise.all([
        listModels(fresh.creds, { onUnauthorizedRefresh }),
        listVoices(fresh.creds, { onUnauthorizedRefresh }),
      ]);
      setElevenLabsCatalog({ models, voices });
    } catch (err) {
      const ce =
        err instanceof ConnectionError
          ? err
          : new ConnectionError({
              kind: 'unknown',
              userMessage: 'Could not refresh ElevenLabs models and voices.',
              details: err instanceof Error ? err.message : 'Refresh failed',
            });
      if (ce.kind === 'auth' || ce.kind === 'missing_permission') {
        setElevenLabsProblem({ message: ce.userMessage, details: ce.details });
      }
      setAiVoiceError({
        kind: ce.kind,
        message: ce.userMessage,
        details: ce.details,
      });
    } finally {
      setCatalogRefreshing(false);
    }
  }, [
    setElevenLabsCatalog,
    setElevenLabsProblem,
    setElevenLabsNeedsReconnect,
    setElevenLabsTokenExpiry,
  ]);

  const handleCancelAiVoice = useCallback(() => {
    aiVoiceAbortRef.current?.abort();
    aiVoiceAbortRef.current = null;
    setVoiceProcessingStage(null);
  }, []);

  const handleGenerateAiVoice = useCallback(
    async (req: GenerateAiVoiceRequest) => {
      const currentSpec = builtSpecRef.current;
      const currentPlan = state.plan;
      if (!currentSpec || !currentPlan) return;

      const scopeId = state.projectId || 'draft';
      const prevAssetId = currentSpec.audio.voice?.assetId;
      const prevMeta = buildMetaRef.current;

      setVoiceError(null);
      setAiVoiceError(null);
      setAiVoiceReused(false);
      setAiOverDurationSec(null);

      aiVoiceAbortRef.current?.abort();
      const controller = new AbortController();
      aiVoiceAbortRef.current = controller;

      try {
        const cacheParams = {
          projectId: scopeId,
          script: req.script,
          voiceId: req.voiceId,
          modelId: req.modelId,
          languageCode: req.languageCode,
          speed: req.speed,
        };

        let audioBlob: Blob;
        let alignment: ElevenCharAlignment | null = null;
        let normalizedAlignment: ElevenCharAlignment | null = null;
        let reused = false;

        const cached = await getCachedAiVoice(cacheParams);
        if (controller.signal.aborted) return;

        if (cached) {
          audioBlob = cached.blob;
          alignment = cached.alignment;
          normalizedAlignment = cached.normalizedAlignment;
          reused = true;
        } else {
          const fresh = await ensureFreshCredentials({
            onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
            onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
          });
          if (!fresh.ok) {
            if (fresh.reason === 'needs_reconnect') {
              setElevenLabsNeedsReconnect(fresh.message);
            } else {
              setElevenLabsProblem({
                message: fresh.message,
                details: fresh.reason,
              });
            }
            setAiVoiceError({
              kind: fresh.reason === 'network' ? 'network' : 'auth',
              message: fresh.message,
            });
            return;
          }

          const onUnauthorizedRefresh = async () => {
            const retried = await ensureFreshCredentials({
              forceRefresh: true,
              onRefreshed: (creds) => setElevenLabsTokenExpiry(creds.expiresAt ?? null),
              onNeedsReconnect: () => setElevenLabsNeedsReconnect(),
            });
            if (!retried.ok) {
              if (retried.reason === 'needs_reconnect') {
                setElevenLabsNeedsReconnect(retried.message);
              }
              return null;
            }
            return retried.creds;
          };

          setVoiceProcessingStage('generating');
          const tts = await textToSpeechWithTimestamps(
            fresh.creds,
            {
              voiceId: req.voiceId,
              text: req.script,
              modelId: req.modelId,
              languageCode: req.languageCode,
              speed: req.speed,
            },
            { signal: controller.signal, onUnauthorizedRefresh }
          );
          if (controller.signal.aborted) return;

          audioBlob = tts.audioBlob;
          alignment = tts.alignment;
          normalizedAlignment = tts.normalizedAlignment;

          await putCachedAiVoice(cacheParams, {
            blob: audioBlob,
            mime: tts.mime,
            alignment,
            normalizedAlignment,
            voiceId: req.voiceId,
            voiceName: req.voiceName,
            modelId: req.modelId,
            languageCode: req.languageCode,
            speed: req.speed,
          });
        }

        setVoiceProcessingStage('reading');
        const decoded = await decodeVoiceFile(audioBlob);
        if (controller.signal.aborted) return;

        if (!decoded.ok) {
          setVoiceProcessingStage(null);
          if (decoded.reason === 'too_long' && decoded.durationSec !== undefined) {
            setAiOverDurationSec(decoded.durationSec);
          } else {
            setAiVoiceError({
              kind: 'unknown',
              message: 'Generated audio could not be decoded on this browser.',
            });
          }
          return;
        }

        setVoiceProcessingStage('matching');

        const charAligned = alignFromCharTimings({
          beats: currentPlan.beats.map((b) => ({ id: b.id, narration: b.narration })),
          text: req.script,
          alignment,
          normalizedAlignment,
          audioDurationSec: decoded.durationSec,
          locale: req.languageCode,
        });

        const originalDurations =
          prevMeta?.originalDurations &&
          prevMeta.originalDurations.length === currentSpec.scenes.length
            ? prevMeta.originalDurations
            : currentSpec.scenes.map((s) => s.dur);

        const retimed = retimeSpec(currentSpec, charAligned, {
          assetId: decoded.assetId,
          mime: decoded.mime,
          bytes: decoded.bytes,
          audioDurationSec: decoded.durationSec,
          offsetSec: 0,
          gain: currentSpec.audio.voice?.gain ?? 1,
        });

        const validated = validateSpec(retimed.spec, registry);
        const finalSpec = validated.spec ?? retimed.spec;

        const fileLabel = `AI voice · ${req.voiceName}`;
        const stored = await putVoice(scopeId, decoded.assetId, audioBlob, {
          fileName: fileLabel,
          mime: decoded.mime,
          bytes: decoded.bytes,
          durationSec: decoded.durationSec,
          updatedAt: Date.now(),
        });

        if (prevAssetId && prevAssetId !== decoded.assetId) {
          await deleteVoice(scopeId, prevAssetId);
        }

        const nextMeta: StoredBuildMeta = {
          callsUsed: prevMeta?.callsUsed ?? 0,
          maxCalls: prevMeta?.maxCalls ?? 0,
          fixed: prevMeta?.fixed ?? [],
          warnings: prevMeta?.warnings ?? [],
          lintWarnings: prevMeta?.lintWarnings ?? [],
          fallbackBeatIds: prevMeta?.fallbackBeatIds ?? [],
          model: prevMeta?.model ?? activeModel,
          builtAt: prevMeta?.builtAt ?? new Date().toISOString(),
          promptVersion: prevMeta?.promptVersion ?? DIRECTOR_PROMPT_VERSION,
          originalDurations,
          voiceFileName: fileLabel,
          voiceConfidence: charAligned.confidence,
          voiceSource: 'ai',
          voiceModelId: req.modelId,
          voiceLanguage: req.languageCode,
        };

        voiceBaseWordsRef.current = charAligned.words;
        loadedVoiceKeyRef.current = `${scopeId}::${decoded.assetId}`;
        const nextUrl = URL.createObjectURL(audioBlob);
        replaceVoiceUrl(nextUrl);
        setVoicePeaks(decoded.peaks);
        setVoiceMissing(false);
        setAiVoiceReused(reused);
        setBuiltSpec(finalSpec);
        setBuildMeta(nextMeta);
        setVoiceProcessingStage(null);

        await persistVoiceProject(finalSpec, nextMeta);

        addToast({
          type: stored ? 'success' : 'warning',
          title: reused
            ? 'Reused last AI voice (0 credits)'
            : 'AI voice ready with exact captions',
        });
      } catch (err) {
        if (controller.signal.aborted) {
          setVoiceProcessingStage(null);
          return;
        }
        const ce =
          err instanceof ConnectionError
            ? err
            : new ConnectionError({
                kind: 'unknown',
                userMessage: 'Could not generate AI voice. Please try again.',
                details: err instanceof Error ? err.message : 'Unknown error',
              });
        if (ce.kind === 'abort') {
          setVoiceProcessingStage(null);
          return;
        }
        if (ce.kind === 'auth' || ce.kind === 'missing_permission') {
          setElevenLabsProblem({ message: ce.userMessage, details: ce.details });
        }
        setVoiceProcessingStage(null);
        setAiVoiceError({
          kind: ce.kind,
          message: ce.userMessage,
          details: ce.details,
        });
      } finally {
        if (aiVoiceAbortRef.current === controller) {
          aiVoiceAbortRef.current = null;
        }
      }
    },
    [
      state.plan,
      state.projectId,
      registry,
      activeModel,
      replaceVoiceUrl,
      persistVoiceProject,
      setElevenLabsProblem,
      setElevenLabsNeedsReconnect,
      setElevenLabsTokenExpiry,
      addToast,
    ]
  );

  const handleResyncVoice = useCallback(async () => {
    const assetId = builtSpecRef.current?.audio.voice?.assetId;
    if (!assetId) return;
    const scopeId = state.projectId || 'draft';
    const record = await getVoice(scopeId, assetId);
    if (!record) {
      replaceVoiceUrl(null);
      setVoicePeaks(null);
      setVoiceMissing(true);
      return;
    }
    const name = record.meta?.fileName ?? buildMetaRef.current?.voiceFileName ?? 'Voice recording';
    await runVoiceAlignment(record.blob, name);
  }, [state.projectId, replaceVoiceUrl, runVoiceAlignment]);

  const handleVoiceSyncChange = useCallback(
    (offsetSec: number, gain: number) => {
      const currentSpec = builtSpecRef.current;
      if (!currentSpec?.audio.voice) return;
      const updated = updateVoiceSync(currentSpec, voiceBaseWordsRef.current, {
        offsetSec,
        gain,
      });
      builtSpecRef.current = updated;
      setBuiltSpec(updated);

      if (voiceSaveTimerRef.current !== null) {
        window.clearTimeout(voiceSaveTimerRef.current);
      }
      voiceSaveTimerRef.current = window.setTimeout(() => {
        voiceSaveTimerRef.current = null;
        if (builtSpecRef.current) {
          void persistVoiceProject(builtSpecRef.current, buildMetaRef.current);
        }
      }, 450);
    },
    [persistVoiceProject]
  );

  const handleRemoveVoice = useCallback(async () => {
    const currentSpec = builtSpecRef.current;
    if (!currentSpec) return;

    if (voiceSaveTimerRef.current !== null) {
      window.clearTimeout(voiceSaveTimerRef.current);
      voiceSaveTimerRef.current = null;
    }

    const assetId = currentSpec.audio.voice?.assetId;
    const scopeId = state.projectId || 'draft';
    if (assetId) {
      await deleteVoice(scopeId, assetId);
    }

    const prevMeta = buildMetaRef.current;
    const cleared = clearVoice(currentSpec, {
      plan: state.plan ?? undefined,
      originalDurations: prevMeta?.originalDurations,
    });

    const nextMeta: StoredBuildMeta | undefined = prevMeta
      ? {
          callsUsed: prevMeta.callsUsed,
          maxCalls: prevMeta.maxCalls,
          fixed: prevMeta.fixed,
          warnings: prevMeta.warnings,
          lintWarnings: prevMeta.lintWarnings,
          fallbackBeatIds: prevMeta.fallbackBeatIds,
          model: prevMeta.model,
          builtAt: prevMeta.builtAt,
          promptVersion: prevMeta.promptVersion,
          ...(prevMeta.originalDurations ? { originalDurations: prevMeta.originalDurations } : {}),
        }
      : undefined;

    voiceBaseWordsRef.current = [];
    loadedVoiceKeyRef.current = null;
    replaceVoiceUrl(null);
    setVoicePeaks(null);
    setVoiceMissing(false);
    setVoiceError(null);
    setAiVoiceError(null);
    setAiVoiceReused(false);
    setAiOverDurationSec(null);
    setBuiltSpec(cleared);
    setBuildMeta(nextMeta);

    await persistVoiceProject(cleared, nextMeta);
    addToast({ type: 'info', title: 'Voice removed' });
  }, [state.plan, state.projectId, replaceVoiceUrl, persistVoiceProject, addToast]);

  const handleStartNew = useCallback(() => {
    abortRef.current?.abort();
    clearPersistedDraft();
    resumeScenesRef.current = {};
    voiceBaseWordsRef.current = [];
    loadedVoiceKeyRef.current = null;
    replaceVoiceUrl(null);
    setVoicePeaks(null);
    setVoiceMissing(false);
    setVoiceError(null);
    setVoiceProcessingStage(null);
    setResumeCompletedCount(0);
    setBuiltSpec(null);
    setBuildMeta(undefined);
    setResumeCandidate(null);
    setLastSyncNote(null);
    setBuildError(null);
    durationTouchedRef.current = false;
    dispatch({ type: 'RESET' });
    if (projectParam) {
      lastLoadedParamRef.current = null;
      router.replace('/new');
    }
  }, [projectParam, router, replaceVoiceUrl]);

  const handleResumeDraft = useCallback(() => {
    if (!resumeCandidate) return;
    dispatch({ type: 'LOAD_DRAFT', draft: resumeCandidate });
    setResumeCandidate(null);
  }, [resumeCandidate]);

  const handleRetryFromError = useCallback(() => {
    setPlanErrorMeta(null);
    if (state.step === 'plan' && state.plan) {
      void handleRunRevise();
    } else {
      void handleRunPlan();
    }
  }, [state.step, state.plan, handleRunRevise, handleRunPlan]);

  const handleSwitchModelOneTap = useCallback(
    (modelId: string) => {
      if (!activeKeyId) return;
      setModel(activeKeyId, modelId);
      setPlanErrorMeta(null);
      setBuildError((prev) => (prev ? { ...prev, lastWorkingModel: undefined } : null));
      addToast({ type: 'success', title: `Switched to ${modelId}` });
    },
    [activeKeyId, setModel, addToast]
  );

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
          Turn an idea into a confirmed plan, then build and preview your 3D video.
        </p>
      </header>

      <PlanStepper
        step={state.step}
        hasPlan={Boolean(state.plan)}
        disabled={state.planning || state.revising || building || redoing}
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
          Loading saved project…
        </div>
      )}

      {!loadingProject && state.error && state.step !== 'build' && !state.planning && !state.revising && (
        <PlanErrorCard
          error={{
            ...state.error,
            details: planErrorMeta?.details,
            lastWorkingModel: planErrorMeta?.lastWorkingModel,
          }}
          onRetry={handleRetryFromError}
          onOpenModelPicker={handleOpenModelPicker}
          onSwitchModel={activeKeyId ? handleSwitchModelOneTap : undefined}
          onDismiss={() => {
            setPlanErrorMeta(null);
            dispatch({ type: 'PLAN_CANCELED' });
          }}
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
            packs={allPacks.map((item) => ({ id: item.pack.id, name: item.pack.name }))}
            selectedPackId={selectedPackId}
            activeKeyLabel={activeKeyMeta?.label ?? null}
            activeModel={activeModel}
            hasKey={keys.length > 0 && Boolean(activeKeyId)}
            planning={state.planning}
            onIdeaChange={(val) => dispatch({ type: 'SET_IDEA', idea: val })}
            onDurationPrefChange={(pref) => {
              durationTouchedRef.current = true;
              dispatch({ type: 'SET_DURATION_PREF', durationPref: pref });
            }}
            onSelectPackId={(id) => {
              selectedPackTouchedRef.current = true;
              setSelectedPackId(id);
              setLastUsedPackId(id);
              if (id && !durationTouchedRef.current) {
                const chosen = allPacks.find((item) => item.pack.id === id);
                if (chosen?.pack.defaults.durationSec) {
                  dispatch({
                    type: 'SET_DURATION_PREF',
                    durationPref: chosen.pack.defaults.durationSec,
                  });
                }
              }
            }}
            onOpenKeyPicker={() => setKeyPickerOpen(true)}
            onOpenModelPicker={handleOpenModelPicker}
            onPlan={() => void handleRunPlan()}
          />
        )
      )}

      {/* Step 2: Plan */}
      {!loadingProject && state.step === 'plan' && state.plan && (
        <div className="space-y-4">
          {state.confirmedAt && !builtSpec && !state.revising && (
            <section className="rounded-[18px] bg-[var(--jx-accent)]/10 border border-[var(--jx-accent)]/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <p className="text-sm font-semibold text-[var(--jx-text)]">Plan confirmed</p>
                <p className="text-xs text-[var(--jx-text-2)]">
                  Ready to turn these {state.plan.beats.length} beats into a 3D video.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Sparkles className="w-4 h-4" />
                <span>Build video</span>
              </button>
            </section>
          )}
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
            packName={state.packSnapshot?.name ?? null}
            elevenLabsConnected={isElevenMetaConnected(elevenMeta)}
            onConnectElevenLabs={handleConnectElevenLabsFromPlan}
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

      {/* Step 3: Build */}
      {!loadingProject && state.step === 'build' && state.plan && (
        <BuildStep
          plan={state.plan}
          sceneStatuses={sceneStatuses}
          building={building}
          callsUsed={buildCallsUsed}
          maxCalls={buildMaxCalls}
          startedAt={buildStartedAt}
          modelName={buildModelName}
          retryNotice={buildRetryNotice}
          error={buildError}
          completedCount={resumeCompletedCount}
          onCancel={handleCancelActive}
          onRetryRemaining={handleRetryRemainingBuild}
          onOpenModelPicker={handleOpenModelPicker}
          onSwitchModel={activeKeyId ? handleSwitchModelOneTap : undefined}
          onBackToPlan={() => {
            setBuildError(null);
            dispatch({ type: 'GO_TO_STEP', step: 'plan' });
          }}
        />
      )}

      {/* Step 4: Preview */}
      {!loadingProject && state.step === 'preview' && state.plan && builtSpec && (
        <PreviewStep
          plan={state.plan}
          spec={builtSpec}
          buildMeta={buildMeta}
          activeModel={activeModel}
          redoing={redoing}
          lastSyncNote={lastSyncNote}
          voiceUrl={voiceUrl}
          voicePeaks={voicePeaks}
          voiceMissing={voiceMissing}
          voiceProcessingStage={voiceProcessingStage}
          voiceError={voiceError}
          elevenMeta={elevenMeta}
          aiVoiceError={aiVoiceError}
          aiVoiceReused={aiVoiceReused}
          aiOverDurationSec={aiOverDurationSec}
          catalogRefreshing={catalogRefreshing}
          onAttachVoice={handleAttachVoice}
          onResyncVoice={() => void handleResyncVoice()}
          onVoiceSyncChange={handleVoiceSyncChange}
          onRemoveVoice={() => void handleRemoveVoice()}
          onClearVoiceError={() => setVoiceError(null)}
          onConnectElevenLabs={handleConnectElevenLabsFromPreview}
          onRefreshElevenCatalog={() => void handleRefreshElevenCatalog()}
          onSelectVoiceForLanguage={setPreferredVoiceForLanguage}
          onGenerateAiVoice={(req) => void handleGenerateAiVoice(req)}
          onCancelAiVoice={handleCancelAiVoice}
          onClearAiVoiceError={() => {
            setAiVoiceError(null);
            setAiOverDurationSec(null);
          }}
          onRedoScene={(beatId, instruction) => void handleRedoScene(beatId, instruction)}
          onEditPlan={() => dispatch({ type: 'GO_TO_STEP', step: 'plan' })}
          onRegenerateAll={handleRegenerateAll}
          onNewIdea={handleStartNew}
          projectScopeId={currentVoiceScopeId}
        />
      )}

      {/* Sheets */}
      {state.plan && (
        <ConfirmPlanSheet
          open={confirmOpen}
          plan={state.plan}
          blockingErrors={blockingErrors}
          saving={savingConfirm}
          activeModel={activeModel}
          elevenLabsConnected={isElevenMetaConnected(elevenMeta)}
          onConnectElevenLabs={handleConnectElevenLabsFromPlan}
          onConfirm={() => void handleConfirmAndBuild()}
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
