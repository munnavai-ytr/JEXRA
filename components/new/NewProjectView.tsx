'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { motion, MotionConfig, useReducedMotion } from 'motion/react';
import { LEGACY_GENERATOR_ENABLED } from '@/lib/config/featureFlags';
import { MusicCreateFlowView } from '@/components/music/MusicCreateFlowView';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  KeyRound,
  Lightbulb,
  Loader2,
  Mic,
  Monitor,
  Palette,
  RectangleVertical,
  RefreshCw,
  RotateCcw,
  Save,
  ScrollText,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import {
  AspectRatio,
  ContentInputMode,
  DirectorNotes,
  ExportedVideoRecord,
  LookPreference,
  ProjectSceneData,
  ProjectSkillBriefSummary,
  SkillRecord,
  toContentInputMode,
  toProjectMode,
} from '@/lib/types';
import {
  type GeneratedVideoCode,
  normalizeGeneratedVideoCode,
} from '@/lib/codeVideo/types';
import { renderCodeVideoThumbnailDataUrl } from '@/lib/codeVideo/sandboxHost';
import { checkThreeCapability } from '@/lib/three/capability';
import { detectDeviceLowMemoryHint } from '@/lib/engine/renderModeDecision';
import {
  getDimensionsForAspect,
  SceneDocument,
} from '@/lib/sceneSchema';
import {
  classifyFatalGenerationError,
  clearUnavailableModelsForKey,
  fetchGeminiModels,
  filterAvailableModelsForKey,
} from '@/services/gemini';
import {
  describeGeneratorError,
  editCodeVideoProject,
  enforceVoiceDurationCap,
  formatGeneratorError,
  generateBasicFallbackProject,
  generateVideoProject,
  GenerationProgress,
  GeneratorErrorActionInfo,
} from '@/services/videoGenerator';
import {
  clearActiveCheckpointRef,
  DIRECTOR_STAGE_ORDER,
  type DirectorStageId,
  type GenerationCheckpoint,
  type GenerationStageId,
  loadActiveCheckpointRef,
  PIPELINE_STAGE_ORDER,
  saveActiveCheckpointRef,
  validateCheckpointCompatibility,
} from '@/lib/codeVideo/checkpoint';
import {
  createIndexedDbCheckpointStore,
  loadEncryptedApiKey,
  loadExportsForProject,
  loadGenerationCheckpoint,
  loadLatestGenerationCheckpoint,
  saveGenerationCheckpoint,
  saveProjectThumbnail,
} from '@/lib/cryptoVault';
import { saveProjectWithLocalMirror } from '@/services/supabase';
import { renderSceneThumbnailDataUrl } from '@/src/lib/renderer';
import { useAppStore } from '@/store/useAppStore';
import { logAppError } from '@/lib/logging/errorLogger';
import { PreviewPlayer } from '@/components/preview/PreviewPlayer';
import { ExportModal } from '@/components/preview/ExportModal';
import { BottomSheet } from './BottomSheet';
import { formatVoiceDuration, VoiceSettingsCard } from './VoiceSettingsCard';
import { SoundEffectsCard } from './SoundEffectsCard';
import {
  createDefaultProjectAudioSettings,
  getAudioKeyForProject,
  loadProjectAudioSettings,
  migrateDraftAudioToProject,
  type ProjectAudioSettings,
  resolveAiVoiceEnabled,
  saveProjectAudioSettings,
  subscribeProjectAudioChanges,
} from '@/lib/audio/audioStore';
import { decodeAudioBlobDuration } from '@/lib/audio/mixer';
import { MAX_VOICE_UPLOAD_BYTES } from '@/lib/audio/tts';
import {
  formatVoiceFailureReasonLabel,
  runAutoVoiceForProject,
} from '@/lib/audio/autoVoice';
import {
  buildScriptFallbackTimeline,
  buildTimelineFromAudioBuffer,
  buildTimelineFromAudioBytes,
} from '@/lib/sync/projectTimeline';
import { computeTimelineHash, runSyncCheck, type VoiceTimeline } from '@/lib/sync/voiceTimeline';
import { discoverTtsModels } from '@/lib/audio/tts';
import type { TerminalLogEntry, TerminalSceneSpan } from '@/lib/terminal/commandRegistry';
import { appendTerminalLog } from '@/lib/terminal/progressLog';
import { ToolTerminalPanel } from './ToolTerminalPanel';
import { CaptionsCard } from './CaptionsCard';
import { resolveCaptionTimeline } from '@/lib/captions/captionOverlay';
import {
  type CaptionSettings,
  DEFAULT_CAPTION_SETTINGS,
  normalizeCaptionSettings,
} from '@/lib/captions/types';

const SkillSheet = dynamic(
  () => import('@/components/skills/SkillSheet').then((m) => m.SkillSheet),
  { ssr: false }
);
const StyleSheet = dynamic(
  () => import('@/components/styles/StyleSheet').then((m) => m.StyleSheet),
  { ssr: false }
);
const SkillUploadSheet = dynamic(
  () => import('@/components/skills/SkillUploadSheet').then((m) => m.SkillUploadSheet),
  { ssr: false }
);
const SkillProjectDetailsModal = dynamic(
  () =>
    import('@/components/skills/SkillProjectDetailsModal').then(
      (m) => m.SkillProjectDetailsModal
    ),
  { ssr: false }
);

const ASPECT_OPTIONS: {
  value: AspectRatio;
  label: string;
  subtitle: string;
  Icon: typeof Smartphone;
}[] = [
  { value: '9:16', label: '9:16', subtitle: 'Vertical for Reels & Shorts', Icon: Smartphone },
  { value: '16:9', label: '16:9', subtitle: 'Widescreen for YouTube', Icon: Monitor },
  { value: '1:1', label: '1:1', subtitle: 'Square feed format', Icon: Square },
  { value: '4:5', label: '4:5', subtitle: 'Portrait social post', Icon: RectangleVertical },
];

type LengthOptionKey = 'auto' | '30s' | '1m' | '2m' | 'custom';

const LENGTH_OPTIONS: { key: LengthOptionKey; label: string; shortLabel: string; subtitle: string }[] = [
  { key: 'auto', label: 'Auto', shortLabel: 'Auto', subtitle: 'Matches script or idea pacing' },
  { key: '30s', label: '30 seconds', shortLabel: '30s', subtitle: 'Short and punchy' },
  { key: '1m', label: '1 minute', shortLabel: '60s', subtitle: 'Standard explainer length' },
  { key: '2m', label: '2 minutes', shortLabel: '2m', subtitle: 'Deep-dive story' },
  { key: 'custom', label: 'Custom', shortLabel: 'Custom', subtitle: 'Choose 10 to 180 seconds' },
];

const GENERATION_CHECKLIST_STEPS: { id: DirectorStageId; label: string }[] = [
  { id: 'understand', label: 'Understand' },
  { id: 'direct', label: 'Direct' },
  { id: 'storyboard', label: 'Storyboard' },
  { id: 'build', label: 'Build' },
  { id: 'polish', label: 'Polish' },
];

export function NewProjectView() {
  const draft = useAppStore((s) => s.draft);
  const isLegacySavedProject =
    draft.kind !== 'music' &&
    Boolean(draft.generatedVideoCode || draft.generatedScene);

  if (!LEGACY_GENERATOR_ENABLED && !isLegacySavedProject) {
    return <MusicCreateFlowView />;
  }
  return <LegacyNewProjectView />;
}

function LegacyNewProjectView() {
  const hydrated = useAppStore((s) => s.hydrated);
  const user = useAppStore((s) => s.user);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const models = useAppStore((s) => s.models);
  const modelsLoading = useAppStore((s) => s.modelsLoading);
  const unavailableModels = useAppStore((s) => s.unavailableModels);
  const settings = useAppStore((s) => s.settings);
  const draft = useAppStore((s) => s.draft);
  const skills = useAppStore((s) => s.skills);
  const styles = useAppStore((s) => s.styles);

  const setDraft = useAppStore((s) => s.setDraft);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setModels = useAppStore((s) => s.setModels);
  const setModelsLoading = useAppStore((s) => s.setModelsLoading);
  const syncUnavailableModelsForKey = useAppStore((s) => s.syncUnavailableModelsForKey);
  const setLastSaveError = useAppStore((s) => s.setLastSaveError);
  const addToast = useAppStore((s) => s.addToast);

  const prefersReducedMotion = useReducedMotion();
  const voiceFileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkpointStore = useMemo(() => createIndexedDbCheckpointStore(), []);
  const activeCheckpointRef = useRef<GenerationCheckpoint | null>(null);
  const recoveryCheckedRef = useRef(false);

  const [savingDraft, setSavingDraft] = useState(false);
  const [autosaving, setAutosaving] = useState(false);
  const [showEditorPane, setShowEditorPane] = useState(
    !draft.generatedVideoCode && !draft.generatedScene
  );
  const [currentTime, setCurrentTime] = useState(0);
  const [projectExports, setProjectExports] = useState<ExportedVideoRecord[]>([]);
  const [activeCheckpoint, setActiveCheckpoint] = useState<GenerationCheckpoint | null>(null);

  const [genProgress, setGenProgress] = useState<GenerationProgress>({
    stage: 'idle',
    message: '',
    percent: 0,
  });
  const [genError, setGenError] = useState('');
  const [genErrorInfo, setGenErrorInfo] = useState<GeneratorErrorActionInfo | null>(null);
  const [techDetailsOpen, setTechDetailsOpen] = useState(false);
  const [changeModelOpen, setChangeModelOpen] = useState(false);
  const [testingKeyInline, setTestingKeyInline] = useState(false);

  // UI-only disclosure & screen state
  const [generating, setGenerating] = useState(false);
  const [makingBasicVersion, setMakingBasicVersion] = useState(false);
  const [inputError, setInputError] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [activeSheet, setActiveSheet] = useState<'length' | 'format' | 'quality' | null>(null);
  const [customSecondsDraft, setCustomSecondsDraft] = useState(
    draft.duration === '15s' ? 15 : draft.customDurationSeconds || 45
  );
  const [genElapsedSec, setGenElapsedSec] = useState(0);
  const [terminalLogs, setTerminalLogs] = useState<TerminalLogEntry[]>([]);
  const [liveTimeline, setLiveTimeline] = useState<VoiceTimeline | null>(null);
  const genStartMsRef = useRef<number>(0);
  const loggedCompletedStagesRef = useRef<Set<string>>(new Set());
  const loggedBriefJobIdsRef = useRef<Set<string>>(new Set());
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const submitLockRef = useRef(false);
  const [exportOpen, setExportOpen] = useState(false);

  const pushTerminalLog = useCallback(
    (
      level: TerminalLogEntry['level'],
      source: string,
      message: string
    ) => {
      const elapsedSec =
        genStartMsRef.current > 0
          ? Math.max(0, Math.floor((Date.now() - genStartMsRef.current) / 1000))
          : undefined;
      setTerminalLogs((prev) =>
        appendTerminalLog(prev, { level, source, message, elapsedSec })
      );
    },
    []
  );

  const activeAudioKey = useMemo(() => getAudioKeyForProject(draft.id), [draft.id]);
  const [audioState, setAudioState] = useState<ProjectAudioSettings>(() =>
    createDefaultProjectAudioSettings(activeAudioKey)
  );
  const audioStateRef = useRef<ProjectAudioSettings>(audioState);
  const [voiceMode, setVoiceMode] = useState<'ai' | 'upload'>('ai');
  const voiceModeRef = useRef<'ai' | 'upload'>('ai');
  const [uploadingVoice, setUploadingVoice] = useState(false);
  const [voiceUploadError, setVoiceUploadError] = useState('');
  const [voiceWarning, setVoiceWarning] = useState<{
    message: string;
    retryParams: {
      projectId?: string;
      mode: ContentInputMode;
      scriptText: string;
      describeNarrations?: string[];
    };
  } | null>(null);
  const [retryingVoiceBanner, setRetryingVoiceBanner] = useState(false);

  const [aiEditPrompt, setAiEditPrompt] = useState('');
  const [isAiEditing, setIsAiEditing] = useState(false);
  const [aiEditScanY, setAiEditScanY] = useState(0);

  // Skill & Style UI state (local device)
  const [skillSheetOpen, setSkillSheetOpen] = useState(false);
  const [styleSheetOpen, setStyleSheetOpen] = useState(false);
  const [skillUploadOpen, setSkillUploadOpen] = useState(false);
  const [replaceTargetSkill, setReplaceTargetSkill] = useState<SkillRecord | null>(null);
  const [skillDetailsOpen, setSkillDetailsOpen] = useState(false);
  const [generatingWithSkill, setGeneratingWithSkill] = useState(false);

  const updateVoiceMode = useCallback((nextMode: 'ai' | 'upload') => {
    voiceModeRef.current = nextMode;
    setVoiceMode(nextMode);
  }, []);

  const prevAudioKeyRef = useRef<string>(activeAudioKey);

  useEffect(() => {
    let active = true;
    const keyChanged = prevAudioKeyRef.current !== activeAudioKey;
    prevAudioKeyRef.current = activeAudioKey;

    const syncAudioState = (isInitialOrKeyChange: boolean) => {
      void loadProjectAudioSettings(activeAudioKey).then((cfg) => {
        if (!active) return;
        audioStateRef.current = cfg;
        setAudioState(cfg);
        const hasUpload = Boolean(
          cfg.voiceSource === 'upload' && cfg.voiceBytes && cfg.voiceBytes.byteLength > 0
        );
        if (hasUpload) {
          updateVoiceMode('upload');
        } else if (isInitialOrKeyChange) {
          updateVoiceMode('ai');
        }
      });
    };
    syncAudioState(keyChanged);
    const unsub = subscribeProjectAudioChanges((k) => {
      if (k === activeAudioKey) syncAudioState(false);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [activeAudioKey, settings.autoVoiceOnCreate, updateVoiceMode]);

  const hasUploadedVoice = Boolean(
    audioState.voiceSource === 'upload' &&
      audioState.voiceBytes &&
      audioState.voiceBytes.byteLength > 0
  );
  const voiceEnabled =
    hasUploadedVoice || resolveAiVoiceEnabled(audioState, settings.autoVoiceOnCreate !== false);
  const projectAiVoiceEnabled = voiceEnabled && voiceMode === 'ai' && !hasUploadedVoice;

  const patchAudioSettings = useCallback(
    async (patch: Partial<ProjectAudioSettings>) => {
      const next: ProjectAudioSettings = {
        ...audioStateRef.current,
        ...patch,
        projectId: activeAudioKey,
        updatedAt: new Date().toISOString(),
      };
      audioStateRef.current = next;
      setAudioState(next);
      await saveProjectAudioSettings(next);
    },
    [activeAudioKey]
  );

  const handleToggleVoice = useCallback(() => {
    setVoiceUploadError('');
    if (voiceEnabled) {
      if (hasUploadedVoice) {
        updateVoiceMode('ai');
        void patchAudioSettings({
          aiVoiceEnabled: false,
          voiceSource: null,
          voiceBytes: undefined,
          voiceDurationSec: undefined,
          voiceFileName: undefined,
          voiceMimeType: undefined,
          lastVoiceError: undefined,
          lastVoiceErrorReason: undefined,
        });
      } else {
        void patchAudioSettings({
          aiVoiceEnabled: false,
          lastVoiceError: undefined,
          lastVoiceErrorReason: undefined,
        });
      }
      return;
    }
    void patchAudioSettings({
      aiVoiceEnabled: true,
      lastVoiceError: undefined,
      lastVoiceErrorReason: undefined,
    });
  }, [voiceEnabled, hasUploadedVoice, patchAudioSettings, updateVoiceMode]);

  const handleSelectVoiceMode = useCallback(
    (nextMode: 'ai' | 'upload') => {
      setVoiceUploadError('');
      updateVoiceMode(nextMode);
      if (nextMode === 'ai' && !resolveAiVoiceEnabled(audioStateRef.current, settings.autoVoiceOnCreate !== false)) {
        void patchAudioSettings({
          aiVoiceEnabled: true,
          lastVoiceError: undefined,
          lastVoiceErrorReason: undefined,
        });
      }
    },
    [patchAudioSettings, settings.autoVoiceOnCreate, updateVoiceMode]
  );

  const handleUploadMyVoiceFile = useCallback(
    async (file: File) => {
      setVoiceUploadError('');
      if (file.size > MAX_VOICE_UPLOAD_BYTES) {
        const msg = 'Audio file must be 25 MB or smaller.';
        setVoiceUploadError(msg);
        addToast({ type: 'error', title: 'File too large', message: msg });
        return;
      }

      setUploadingVoice(true);
      try {
        const decoded = await decodeAudioBlobDuration(file);
        updateVoiceMode('upload');
        await patchAudioSettings({
          aiVoiceEnabled: true,
          voiceSource: 'upload',
          voiceFileName: file.name,
          voiceMimeType: file.type || 'audio/mpeg',
          voiceDurationSec: decoded.durationSec,
          voiceBytes: decoded.bytes,
          lastVoiceError: undefined,
          lastVoiceErrorReason: undefined,
        });

        const cur = useAppStore.getState().draft;
        const curMode = toContentInputMode(cur.mode);
        const scriptForAlign =
          curMode === 'script'
            ? cur.scriptText
            : cur.generatedNarrations?.length
              ? undefined
              : cur.promptText;
        const uploadedTimeline = buildTimelineFromAudioBuffer({
          buffer: decoded.buffer,
          scriptText: scriptForAlign,
          sentences: cur.generatedNarrations,
        });
        const updatedVideoCode = cur.generatedVideoCode
          ? {
              ...cur.generatedVideoCode,
              meta: {
                ...cur.generatedVideoCode.meta,
                timeline: uploadedTimeline,
              },
            }
          : cur.generatedVideoCode;
        setDraft({
          timeline: uploadedTimeline,
          ...(updatedVideoCode ? { generatedVideoCode: updatedVideoCode } : {}),
        });
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Could not read this audio file. Choose an MP3, WAV, M4A, OGG, or WebM file.';
        setVoiceUploadError(msg);
        addToast({ type: 'error', title: 'Unsupported audio file', message: msg });
      } finally {
        setUploadingVoice(false);
      }
    },
    [addToast, patchAudioSettings, setDraft, updateVoiceMode]
  );

  const handleRemoveUploadedVoice = useCallback(() => {
    setVoiceUploadError('');
    updateVoiceMode('ai');
    void patchAudioSettings({
      voiceSource: null,
      voiceBytes: undefined,
      voiceDurationSec: undefined,
      voiceFileName: undefined,
      voiceMimeType: undefined,
      lastVoiceError: undefined,
      lastVoiceErrorReason: undefined,
    });
    const cur = useAppStore.getState().draft;
    const curMode = toContentInputMode(cur.mode);
    const activeTxt = curMode === 'script' ? cur.scriptText : cur.promptText;
    const fallbackTimeline =
      activeTxt.trim() || (cur.generatedNarrations && cur.generatedNarrations.length > 0)
        ? buildScriptFallbackTimeline({
            scriptText: activeTxt,
            sentences: cur.generatedNarrations,
            targetDuration: cur.generatedVideoCode?.meta.totalDuration,
          })
        : undefined;
    const updatedVideoCode = cur.generatedVideoCode
      ? {
          ...cur.generatedVideoCode,
          meta: {
            ...cur.generatedVideoCode.meta,
            timeline: fallbackTimeline,
          },
        }
      : cur.generatedVideoCode;
    setDraft({
      timeline: fallbackTimeline,
      ...(updatedVideoCode ? { generatedVideoCode: updatedVideoCode } : {}),
    });
  }, [patchAudioSettings, setDraft, updateVoiceMode]);

  useEffect(() => {
    if (genProgress.stage === 'idle' && (draft.generatedVideoCode || draft.generatedScene)) {
      Promise.resolve().then(() => {
        setGenerating(false);
      });
    }
  }, [genProgress.stage, draft.generatedVideoCode, draft.generatedScene]);

  // Recover failed/interrupted or completed generation checkpoint on browser reload
  useEffect(() => {
    if (!hydrated || recoveryCheckedRef.current) return;
    recoveryCheckedRef.current = true;
    let active = true;

    (async () => {
      try {
        const ref = loadActiveCheckpointRef();
        const cp = ref?.jobId
          ? await loadGenerationCheckpoint(ref.jobId)
          : await loadLatestGenerationCheckpoint();
        if (!active || !cp) return;

        const st = useAppStore.getState();
        const curDraft = st.draft;
        const curSettings = st.settings;
        const activeMode = toContentInputMode(curDraft.mode);
        const activeContent =
          activeMode === 'script'
            ? curDraft.scriptText
            : curDraft.mode === 'upload'
              ? curDraft.uploadedTextContent || curDraft.promptText
              : curDraft.promptText;
        if (!activeContent.trim()) return;

        const chosenSkill = curDraft.selectedSkillId
          ? st.skills.find((s) => s.id === curDraft.selectedSkillId && !s.deleted) ?? null
          : null;
        const chosenStyle = curDraft.selectedStyleId
          ? st.styles.find((s) => s.id === curDraft.selectedStyleId) ?? null
          : null;
        const qualityMode: 'best' | 'fast' =
          curSettings.quality === 'best' || curSettings.reviewWithAi ? 'best' : 'fast';
        const fps = curSettings.lowEndMode ? 24 : curSettings.defaultFps;
        const resolution =
          curSettings.lowEndMode && curSettings.defaultResolution === '1080p'
            ? '720p'
            : curSettings.defaultResolution;

        let recoveryTimelineHash: string | undefined;
        try {
          const recAudio = await loadProjectAudioSettings(getAudioKeyForProject(curDraft.id));
          if (recAudio.voiceSource === 'upload' && recAudio.voiceBytes && recAudio.voiceBytes.byteLength > 0) {
            const recTimeline = await buildTimelineFromAudioBytes({
              bytes: recAudio.voiceBytes,
              scriptText: activeContent,
              sentences: curDraft.generatedNarrations,
            });
            recoveryTimelineHash = computeTimelineHash(recTimeline);
          }
        } catch {
          recoveryTimelineHash = undefined;
        }

        const fpInput = {
          title: curDraft.title,
          inputMode: activeMode,
          activeRawText: activeContent,
          aspect: curDraft.aspect,
          duration: curDraft.duration,
          customDurationSeconds: curDraft.customDurationSeconds,
          resolution,
          fps,
          qualityMode,
          lookSetting: curDraft.lookSetting ?? 'auto',
          skillId: chosenSkill?.id ?? null,
          skillContentHash: chosenSkill?.contentHash ?? null,
          styleId: chosenStyle?.id ?? null,
          uploadedImageId: curDraft.uploadedImageId || null,
          projectId: curDraft.id,
          ...(recoveryTimelineHash ? { timelineHash: recoveryTimelineHash } : {}),
        };

        if (cp.status === 'COMPLETED' && cp.resultVideoCode) {
          if (!curDraft.generatedVideoCode && !curDraft.generatedScene) {
            const compatDone = validateCheckpointCompatibility(cp, fpInput, {
              allowCompleted: true,
            });
            if (compatDone.compatible) {
              setDraft({
                generatedVideoCode: cp.resultVideoCode,
                generatedModelUsed: cp.modelUsed ?? curDraft.generatedModelUsed ?? null,
                ...(cp.directorNotes ? { directorNotes: cp.directorNotes } : {}),
              });
              setShowEditorPane(false);
            }
          }
          return;
        }

        if (cp.status === 'FAILED' || cp.status === 'RUNNING') {
          const compat = validateCheckpointCompatibility(cp, fpInput, {
            allowCompleted: false,
            allowCancelled: false,
          });
          if (!compat.compatible || !compat.checkpoint) return;

          const recovered = compat.checkpoint;
          if (recovered.status === 'RUNNING') {
            recovered.status = 'FAILED';
            const interruptedStage = recovered.currentStage || 'understand';
            if (recovered.stages[interruptedStage].status === 'RUNNING') {
              recovered.stages[interruptedStage].status = 'FAILED';
            }
            recovered.lastError = recovered.lastError ?? {
              errorClass: 'InterruptedError',
              message: 'Generation was interrupted. Tap Try again to resume from the last saved stage.',
              isRetryable: true,
              actionRequired: 'none',
              stage: interruptedStage,
              timestamp: new Date().toISOString(),
            };
          }

          activeCheckpointRef.current = recovered;
          setActiveCheckpoint(recovered);
          const completedStages = PIPELINE_STAGE_ORDER.filter(
            (id) => recovered.stages[id].status === 'COMPLETED'
          );
          const lastMsg =
            recovered.lastError?.message ||
            'Previous generation did not finish. Tap Try again to resume.';

          setGeneratingWithSkill(Boolean(chosenSkill));
          setGenError(lastMsg);
          setGenErrorInfo({
            errorClass: recovered.lastError?.errorClass || 'Error',
            message: lastMsg,
            isAuthError: recovered.lastError?.actionRequired === 'fix_key',
            isRateLimit: recovered.lastError?.errorClass === 'LlmRateLimitError',
            isOverloaded: recovered.lastError?.errorClass === 'LlmOverloadedError',
            isTimeout: recovered.lastError?.errorClass === 'LlmTimeoutError',
            stage: recovered.lastError?.stage,
            callLabel: recovered.lastError?.callLabel,
            model: recovered.lastError?.model || recovered.modelUsed,
            modelChain: recovered.lastError?.modelChain,
            attempts: recovered.lastError?.attempts,
            isRetryable: recovered.lastError?.isRetryable ?? true,
            actionRequired: recovered.lastError?.actionRequired ?? 'none',
            technicalDetails: recovered.lastError?.technicalDetails,
          });
          setGenProgress({
            stage: 'error',
            message: lastMsg,
            percent: Math.max(1, Math.min(99, recovered.lastPercent || 0)),
            modelUsed: recovered.modelUsed,
            completedStages,
          });
          setGenerating(true);
        }
      } catch {
        // Non-fatal recovery failure
      }
    })();

    return () => {
      active = false;
    };
  }, [hydrated, setDraft]);

  useEffect(() => {
    if (!generating || genProgress.stage === 'error') {
      return;
    }
    const startedAt = Date.now();
    Promise.resolve().then(() => setGenElapsedSec(0));
    const id = setInterval(() => {
      setGenElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [generating, genProgress.stage]);

  const refreshProjectExports = useCallback((projectId?: string) => {
    if (!projectId) {
      setProjectExports([]);
      return;
    }
    loadExportsForProject(projectId).then((items) => setProjectExports(items));
  }, []);

  useEffect(() => {
    let active = true;
    if (!draft.id) {
      Promise.resolve().then(() => {
        if (active) setProjectExports([]);
      });
      return () => {
        active = false;
      };
    }
    loadExportsForProject(draft.id).then((items) => {
      if (active) setProjectExports(items);
    });
    return () => {
      active = false;
    };
  }, [draft.id]);

  useEffect(() => {
    if (!hydrated) return;
    loadEncryptedApiKey()
      .then((key) => {
        syncUnavailableModelsForKey(key || '');
      })
      .catch(() => undefined);
  }, [hydrated, hasApiKey, syncUnavailableModelsForKey]);

  const { available: eligibleModels, hiddenCount: hiddenUnavailableCount } = useMemo(
    () => filterAvailableModelsForKey(models, unavailableModels),
    [models, unavailableModels]
  );

  const activeModel = useMemo(() => {
    if (eligibleModels.some((m) => m.id === settings.selectedModel)) {
      return settings.selectedModel;
    }
    return eligibleModels[0]?.id ?? '';
  }, [eligibleModels, settings.selectedModel]);

  const selectedSkill = useMemo(
    () =>
      draft.selectedSkillId
        ? skills.find((s) => s.id === draft.selectedSkillId && !s.deleted) ?? null
        : null,
    [skills, draft.selectedSkillId]
  );

  const selectedStyle = useMemo(
    () =>
      draft.selectedStyleId
        ? styles.find((st) => st.id === draft.selectedStyleId) ?? null
        : null,
    [styles, draft.selectedStyleId]
  );

  const persistProjectToSupabase = useCallback(
    async (
      overrides?: Partial<{
        title: string;
        generatedScene: SceneDocument | null;
        generatedVideoCode: GeneratedVideoCode | null;
        generatedNarrations: string[] | undefined;
        timeline: VoiceTimeline | undefined;
        modelUsed: string | null;
        status: 'draft' | 'ready';
        skillId: string | null;
        skillNameSnapshot: string | undefined;
        skillContentHash: string | undefined;
        skillBrief: ProjectSkillBriefSummary | undefined;
        skillPromptSnapshot: string | undefined;
        originalInputText: string | undefined;
        polishedInputText: string | undefined;
        renderMode: '2d' | '3d' | undefined;
        directorNotes: DirectorNotes | undefined;
      }>
    ) => {
      if (!user) return null;
      const latestDraft = useAppStore.getState().draft;
      const sceneDoc =
        overrides && 'generatedScene' in overrides
          ? overrides.generatedScene
          : latestDraft.generatedScene;
      const videoCode =
        overrides && 'generatedVideoCode' in overrides
          ? overrides.generatedVideoCode
          : latestDraft.generatedVideoCode;
      const resolvedTitle =
        overrides?.title?.trim() ||
        videoCode?.meta.title ||
        sceneDoc?.meta.title ||
        latestDraft.title.trim() ||
        (toContentInputMode(latestDraft.mode) === 'script'
          ? latestDraft.scriptText.trim().slice(0, 42)
          : latestDraft.promptText.trim().slice(0, 42)) ||
        latestDraft.uploadedFileName ||
        'Untitled Studio Project';

      const resolvedDuration = videoCode
        ? `${Math.round(videoCode.meta.totalDuration)}s`
        : sceneDoc
          ? `${Math.round(sceneDoc.meta.totalDuration)}s`
          : latestDraft.duration === 'custom'
            ? `${Math.max(5, Math.min(300, latestDraft.customDurationSeconds || 30))}s`
            : latestDraft.duration;

      const resolvedSkillId =
        overrides && 'skillId' in overrides ? overrides.skillId : latestDraft.skillId;
      const resolvedSkillName =
        overrides && 'skillNameSnapshot' in overrides
          ? overrides.skillNameSnapshot
          : latestDraft.skillNameSnapshot;
      const resolvedSkillHash =
        overrides && 'skillContentHash' in overrides
          ? overrides.skillContentHash
          : latestDraft.skillContentHash;
      const resolvedSkillBrief =
        overrides && 'skillBrief' in overrides
          ? overrides.skillBrief
          : latestDraft.skillBrief;
      const resolvedSkillPrompt =
        overrides && 'skillPromptSnapshot' in overrides
          ? overrides.skillPromptSnapshot
          : latestDraft.skillPromptSnapshot;
      const resolvedOriginalInput =
        overrides && 'originalInputText' in overrides
          ? overrides.originalInputText
          : latestDraft.originalInputText;
      const resolvedPolishedInput =
        overrides && 'polishedInputText' in overrides
          ? overrides.polishedInputText
          : latestDraft.polishedInputText;

      const scenePayload: ProjectSceneData = {
        prompt: latestDraft.promptText,
        script: latestDraft.scriptText,
        uploadedFileName: latestDraft.uploadedFileName || undefined,
        uploadedFileType: latestDraft.uploadedFileType || undefined,
        uploadedImageId: latestDraft.uploadedImageId || undefined,
        uploadedTextPreview: latestDraft.uploadedTextContent
          ? latestDraft.uploadedTextContent.slice(0, 4000)
          : undefined,
        customDurationSeconds:
          latestDraft.duration === 'custom' ? latestDraft.customDurationSeconds : undefined,
        resolution: settings.defaultResolution,
        fps: settings.defaultFps,
        templateId: latestDraft.templateId,
        selectedStyleId: latestDraft.selectedStyleId ?? null,
        ...(resolvedSkillId !== undefined ? { skillId: resolvedSkillId } : {}),
        ...(resolvedSkillName ? { skillNameSnapshot: resolvedSkillName } : {}),
        ...(resolvedSkillHash ? { skillContentHash: resolvedSkillHash } : {}),
        ...(resolvedSkillBrief ? { skillBrief: resolvedSkillBrief } : {}),
        ...(resolvedSkillPrompt ? { skillPromptSnapshot: resolvedSkillPrompt } : {}),
        ...(resolvedOriginalInput ? { originalInputText: resolvedOriginalInput } : {}),
        ...(resolvedPolishedInput ? { polishedInputText: resolvedPolishedInput } : {}),
        generatedScene: sceneDoc ?? undefined,
        generatedVideoCode: videoCode ?? undefined,
        generatedNarrations:
          overrides && 'generatedNarrations' in overrides
            ? overrides.generatedNarrations
            : latestDraft.generatedNarrations,
        timeline:
          overrides && 'timeline' in overrides ? overrides.timeline : latestDraft.timeline,
        captions: normalizeCaptionSettings(latestDraft.captions),
        lookSetting: latestDraft.lookSetting ?? 'auto',
        renderMode:
          overrides && 'renderMode' in overrides
            ? overrides.renderMode
            : videoCode?.meta.renderMode ?? latestDraft.directorNotes?.renderMode,
        directorNotes:
          overrides && 'directorNotes' in overrides
            ? overrides.directorNotes
            : latestDraft.directorNotes,
        generatedModelUsed:
          overrides?.modelUsed ?? latestDraft.generatedModelUsed ?? (activeModel || undefined),
      };

      const status = overrides?.status ?? (videoCode || sceneDoc ? 'ready' : 'draft');

      const result = await saveProjectWithLocalMirror(user.id, {
        id: latestDraft.id,
        title: resolvedTitle,
        mode: latestDraft.mode,
        aspect: videoCode?.meta.aspect ?? sceneDoc?.meta.aspect ?? latestDraft.aspect,
        duration: resolvedDuration,
        model: overrides?.modelUsed ?? latestDraft.generatedModelUsed ?? (activeModel || null),
        scene: scenePayload,
        status,
      });

      if (!latestDraft.id && result.record.id) {
        await migrateDraftAudioToProject(result.record.id).catch(() => undefined);
      }
      setDraft({ id: result.record.id, title: result.record.title });

      if (videoCode) {
        renderCodeVideoThumbnailDataUrl(videoCode)
          .then((dataUrl) => {
            if (dataUrl) {
              return saveProjectThumbnail(result.record.id, dataUrl);
            }
          })
          .catch(() => {
            // Non-fatal thumbnail caching error
          });
      } else if (sceneDoc) {
        renderSceneThumbnailDataUrl(sceneDoc)
          .then((dataUrl) => {
            if (dataUrl) {
              return saveProjectThumbnail(result.record.id, dataUrl);
            }
          })
          .catch(() => {
            // Non-fatal thumbnail caching error
          });
      }

      if (!result.synced && result.error) {
        setLastSaveError({
          code: result.error.code,
          message: result.error.message,
          timestamp: new Date().toISOString(),
        });
      } else {
        setLastSaveError(null);
      }

      return result;
    },
    [
      user,
      settings.defaultResolution,
      settings.defaultFps,
      activeModel,
      setDraft,
      setLastSaveError,
    ]
  );

  const scheduleAutosave = useCallback(
    (target: { sceneDoc?: SceneDocument | null; videoCode?: GeneratedVideoCode | null }) => {
      if (!user) return;
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = setTimeout(async () => {
        setAutosaving(true);
        try {
          const res = await persistProjectToSupabase({
            generatedScene: target.sceneDoc ?? null,
            generatedVideoCode: target.videoCode ?? null,
            status: 'ready',
          });
          if (res && !res.synced && res.error) {
            addToast({
              type: 'error',
              title: 'Autosave failed to sync (saved locally)',
              message: res.error.formatted,
            });
          }
        } catch (err) {
          console.error('[JEXRA Autosave Error]', err);
          const msg = err instanceof Error ? err.message : 'Autosave failed.';
          void logAppError({
            level: 'warn',
            source: 'autosave',
            message: msg,
            detail: {
              projectId: useAppStore.getState().draft.id ?? null,
              errorName: err instanceof Error ? err.name : 'Error',
            },
          });
          setLastSaveError({
            code: 'AUTOSAVE_ERR',
            message: msg,
            timestamp: new Date().toISOString(),
          });
          addToast({
            type: 'error',
            title: 'Autosave error',
            message: msg,
          });
        } finally {
          setAutosaving(false);
        }
      }, 1000);
    },
    [user, persistProjectToSupabase, addToast, setLastSaveError]
  );

  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const handleRefreshModels = async () => {
    setModelsLoading(true);
    try {
      const apiKey = await loadEncryptedApiKey();
      if (!apiKey) {
        addToast({
          type: 'warning',
          title: 'Gemini API key required',
          message: 'Add and test your key in Settings first.',
        });
        return;
      }
      clearUnavailableModelsForKey(apiKey);
      syncUnavailableModelsForKey(apiKey);
      const fetched = await fetchGeminiModels(apiKey);
      await setModels(fetched);
      addToast({
        type: 'success',
        title: `Loaded ${fetched.length} models`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Could not load models',
        message: err instanceof Error ? err.message : 'Check your Gemini key in Settings.',
      });
    } finally {
      setModelsLoading(false);
    }
  };

  const handleVoiceFooterFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (voiceFileInputRef.current) {
      voiceFileInputRef.current.value = '';
    }
    if (!file) return;
    void handleUploadMyVoiceFile(file);
  };

  const handleSaveDraft = async () => {
    if (!user) return;
    setSavingDraft(true);
    try {
      const res = await persistProjectToSupabase();
      if (res && !res.synced && res.error) {
        addToast({
          type: 'error',
          title: 'Saved locally — Supabase sync failed',
          message: res.error.formatted,
        });
      } else {
        addToast({
          type: 'success',
          title:
            draft.generatedVideoCode || draft.generatedScene
              ? 'Project saved'
              : 'Project draft saved',
          message: 'Accessible anytime from your Profile.',
        });
      }
    } catch (err) {
      console.error('[JEXRA Save Draft Error]', err);
      const msg = err instanceof Error ? err.message : 'Check your Supabase connection.';
      addToast({
        type: 'error',
        title: 'Failed to save project',
        message: msg,
      });
    } finally {
      setSavingDraft(false);
    }
  };

  const handleRetryVoice = useCallback(
    async (retryParams: {
      projectId?: string;
      mode: ContentInputMode;
      scriptText: string;
      describeNarrations?: string[];
    }): Promise<boolean> => {
      setRetryingVoiceBanner(true);
      try {
        const currentModels = useAppStore.getState().models;
        const targetPid = retryParams.projectId ?? useAppStore.getState().draft.id;
        const res = await runAutoVoiceForProject({
          projectId: targetPid,
          mode: retryParams.mode,
          scriptText: retryParams.scriptText,
          describeNarrations: retryParams.describeNarrations,
          availableModels: currentModels,
          autoVoiceOnCreate: true,
          isManualRetry: true,
        });

        if (res.status === 'generated' || res.status === 'reused_cache' || res.status === 'already_ready' || res.status === 'skipped_upload') {
          setVoiceWarning(null);
          try {
            const refreshedAudio = await loadProjectAudioSettings(getAudioKeyForProject(targetPid));
            if (refreshedAudio.voiceBytes && refreshedAudio.voiceBytes.byteLength > 0) {
              const cur = useAppStore.getState().draft;
              const voiceTimeline = await buildTimelineFromAudioBytes({
                bytes: refreshedAudio.voiceBytes,
                scriptText: retryParams.mode === 'script' ? retryParams.scriptText : undefined,
                sentences: retryParams.describeNarrations ?? cur.generatedNarrations,
              });
              if (voiceTimeline) {
                const updatedVideoCode = cur.generatedVideoCode
                  ? {
                      ...cur.generatedVideoCode,
                      meta: {
                        ...cur.generatedVideoCode.meta,
                        timeline: voiceTimeline,
                      },
                    }
                  : cur.generatedVideoCode;
                setDraft({
                  timeline: voiceTimeline,
                  ...(updatedVideoCode ? { generatedVideoCode: updatedVideoCode } : {}),
                });
                if (user) {
                  await persistProjectToSupabase({
                    timeline: voiceTimeline,
                    ...(updatedVideoCode ? { generatedVideoCode: updatedVideoCode } : {}),
                    status: 'ready',
                  });
                }
              }
            }
          } catch {
            // Keep existing timeline if post-voice rebuild fails
          }
          addToast({
            type: 'success',
            title: 'Voice added',
            message:
              res.status === 'reused_cache'
                ? 'Voice loaded from cache.'
                : 'AI voice attached to video.',
          });
          return true;
        }
        if (res.status === 'error') {
          const formattedErr = res.reason
            ? `${formatVoiceFailureReasonLabel(res.reason)}: ${res.errorMessage}`
            : res.errorMessage;
          setVoiceWarning({
            message: formattedErr,
            retryParams,
          });
          return false;
        }
        return false;
      } finally {
        setRetryingVoiceBanner(false);
      }
    },
    [addToast, persistProjectToSupabase, setDraft, user]
  );

  const handlePreviewRetryVoice = useCallback(() => {
    const cur = useAppStore.getState().draft;
    void handleRetryVoice({
      projectId: cur.id,
      mode: toContentInputMode(cur.mode),
      scriptText: cur.scriptText,
      describeNarrations: cur.generatedNarrations,
    });
  }, [handleRetryVoice]);

  const handleGenerate = async (opts?: {
    overrideModel?: string;
    skipSkill?: boolean;
    resume?: boolean;
  }) => {
    if (submitLockRef.current) return;

    const latestDraft = useAppStore.getState().draft;
    const latestSettings = useAppStore.getState().settings;
    const activeMode = toContentInputMode(latestDraft.mode);
    const activeContent =
      activeMode === 'script'
        ? latestDraft.scriptText
        : latestDraft.mode === 'upload'
          ? latestDraft.uploadedTextContent || latestDraft.promptText
          : latestDraft.promptText;

    if (!activeContent.trim()) {
      const validationMsg =
        activeMode === 'script'
          ? 'Paste your complete video script or narration before creating a video.'
          : 'Describe your video idea, topic, or story before creating a video.';
      setInputError(validationMsg);
      setGenerating(false);
      textareaRef.current?.focus();
      return;
    }

    const modelToUse = opts?.overrideModel?.trim() || activeModel;
    if (!modelToUse) {
      setGenerating(false);
      addToast({
        type: 'error',
        title: 'No model selected',
        message: 'Go to Settings and test your API key to load models.',
      });
      return;
    }
    if (opts?.overrideModel?.trim() && opts.overrideModel.trim() !== latestSettings.selectedModel) {
      updateSettings({ selectedModel: opts.overrideModel.trim() });
    }

    submitLockRef.current = true;
    setInputError('');

    const chosenSkill =
      opts?.skipSkill || !latestDraft.selectedSkillId
        ? null
        : skills.find((s) => s.id === latestDraft.selectedSkillId && !s.deleted) ?? null;

    const chosenStyle = latestDraft.selectedStyleId
      ? styles.find((st) => st.id === latestDraft.selectedStyleId) ?? null
      : null;

    const qualityMode =
      latestSettings.quality === 'best' || latestSettings.reviewWithAi ? 'best' : 'fast';
    const fps = latestSettings.lowEndMode ? 24 : latestSettings.defaultFps;
    const effectiveResolution =
      latestSettings.lowEndMode && latestSettings.defaultResolution === '1080p'
        ? '720p'
        : latestSettings.defaultResolution;

    const initialAudioCfg = await loadProjectAudioSettings(
      getAudioKeyForProject(latestDraft.id)
    );
    const initialAiVoiceOn = resolveAiVoiceEnabled(
      initialAudioCfg,
      latestSettings.autoVoiceOnCreate !== false
    );
    const hasInitialUploadVoice =
      initialAudioCfg.voiceSource === 'upload' &&
      Boolean(initialAudioCfg.voiceBytes && initialAudioCfg.voiceBytes.byteLength > 0);
    const willAttemptAutoVoice =
      initialAiVoiceOn && !hasInitialUploadVoice && voiceModeRef.current === 'ai';

    let preVoiceTimeline: VoiceTimeline | undefined;
    if (hasInitialUploadVoice && initialAudioCfg.voiceBytes) {
      try {
        preVoiceTimeline =
          (await buildTimelineFromAudioBytes({
            bytes: initialAudioCfg.voiceBytes,
            scriptText: activeContent,
            sentences: latestDraft.generatedNarrations,
          })) ?? undefined;
      } catch {
        preVoiceTimeline = undefined;
      }
    }
    const preVoiceTimelineHash = computeTimelineHash(preVoiceTimeline);

    let candidateCheckpoint = activeCheckpointRef.current;
    if (!candidateCheckpoint) {
      try {
        const ref = loadActiveCheckpointRef();
        candidateCheckpoint = ref?.jobId
          ? await checkpointStore.load(ref.jobId)
          : await checkpointStore.loadLatest();
      } catch {
        candidateCheckpoint = null;
      }
    }

    let resumableCheckpoint: GenerationCheckpoint | null = null;
    if (
      candidateCheckpoint &&
      (candidateCheckpoint.status === 'FAILED' || candidateCheckpoint.status === 'RUNNING')
    ) {
      const compat = validateCheckpointCompatibility(
        candidateCheckpoint,
        {
          title: latestDraft.title,
          inputMode: activeMode,
          activeRawText: activeContent,
          aspect: latestDraft.aspect,
          duration: latestDraft.duration,
          customDurationSeconds: latestDraft.customDurationSeconds,
          resolution: effectiveResolution,
          fps,
          qualityMode,
          lookSetting: latestDraft.lookSetting ?? 'auto',
          skillId: chosenSkill?.id ?? null,
          skillContentHash: chosenSkill?.contentHash ?? null,
          styleId: chosenStyle?.id ?? null,
          uploadedImageId: latestDraft.uploadedImageId || null,
          projectId: latestDraft.id,
          ...(preVoiceTimelineHash ? { timelineHash: preVoiceTimelineHash } : {}),
        },
        { allowCompleted: false, allowCancelled: false }
      );
      if (compat.compatible && compat.checkpoint) {
        resumableCheckpoint = compat.checkpoint;
      } else if (compat.reason) {
        addToast({
          type: 'info',
          title: 'Starting fresh',
          message: compat.reason,
        });
      }
    }

    setGeneratingWithSkill(Boolean(chosenSkill));
    setGenerating(true);
    setGenError('');
    setGenErrorInfo(null);
    setVoiceWarning(null);
    setTechDetailsOpen(false);
    setChangeModelOpen(false);
    genStartMsRef.current = Date.now();
    loggedCompletedStagesRef.current = new Set(
      resumableCheckpoint
        ? PIPELINE_STAGE_ORDER.filter(
            (id) => resumableCheckpoint!.stages[id].status === 'COMPLETED'
          )
        : []
    );
    setLiveTimeline(preVoiceTimeline ?? null);
    setTerminalLogs(() => {
      let seed: TerminalLogEntry[] = [];
      seed = appendTerminalLog(seed, {
        level: 'tool',
        source: 'start',
        message: `Starting generation (${activeMode}, ${latestDraft.aspect}, ${qualityMode}, model=${modelToUse})`,
        elapsedSec: 0,
      });
      if (preVoiceTimeline) {
        seed = appendTerminalLog(seed, {
          level: 'success',
          source: 'sync',
          message: `Pre-analyzed uploaded voice timeline (${preVoiceTimeline.duration.toFixed(2)}s, ${preVoiceTimeline.sentences.length} sentences)`,
          elapsedSec: 0,
        });
      }
      if (resumableCheckpoint) {
        const doneList = Array.from(loggedCompletedStagesRef.current);
        seed = appendTerminalLog(seed, {
          level: 'info',
          source: 'checkpoint',
          message: `Resuming saved checkpoint (${doneList.length > 0 ? `done: ${doneList.join(', ')}` : 'fresh start'})`,
          elapsedSec: 0,
        });
      }
      return seed;
    });
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const resumedCompletedStages: GenerationStageId[] = resumableCheckpoint
      ? PIPELINE_STAGE_ORDER.filter(
          (id) => resumableCheckpoint!.stages[id].status === 'COMPLETED'
        )
      : [];
    const startingPercent = resumableCheckpoint
      ? Math.max(chosenSkill ? 1 : 5, Math.min(99, resumableCheckpoint.lastPercent || 0))
      : chosenSkill
        ? 1
        : 5;

    setGenProgress({
      stage: 'plan',
      stageLabel: resumableCheckpoint ? 'Resuming...' : undefined,
      message: resumableCheckpoint
        ? 'Resuming from last saved stage...'
        : chosenSkill
          ? 'Reading your Skill...'
          : activeMode === 'script'
            ? 'Saving draft & analysing your script...'
            : 'Saving draft & analysing your idea...',
      percent: startingPercent,
      modelUsed: modelToUse,
      completedStages: resumedCompletedStages,
    });

    // Immediately upsert project row with status "draft"
    if (user) {
      try {
        const draftSave = await persistProjectToSupabase({ status: 'draft' });
        if (draftSave && !draftSave.synced && draftSave.error) {
          addToast({
            type: 'error',
            title: 'Draft sync error (saved locally)',
            message: draftSave.error.formatted,
          });
        }
      } catch (err) {
        console.error('[JEXRA Generate Draft Upsert Error]', err);
        addToast({
          type: 'error',
          title: 'Failed to save initial draft',
          message: err instanceof Error ? err.message : 'Supabase error',
        });
      }
    }

    const latestProjectId = useAppStore.getState().draft.id;
    const reportBeforeRun = useAppStore.getState().lastGenerationReport;
    const configuredChain = Array.from(
      new Set(
        [
          modelToUse,
          ...(latestSettings.backupEnabled !== false ? latestSettings.fallbackOrder ?? [] : []),
        ].filter(Boolean)
      )
    );

    let lastObservedStage = 'start';

    const measuredThreeCap = await checkThreeCapability().catch(() => null);
    const detectedLowMem = detectDeviceLowMemoryHint();

    try {
      let generatedResult: Awaited<ReturnType<typeof generateVideoProject>> | undefined;
      let autoRecoveryAttempts = 0;
      const maxAutoRecoveries = 2;

      while (true) {
        try {
          generatedResult = await generateVideoProject({
            title: latestDraft.title,
            mode: toProjectMode(activeMode),
            inputMode: activeMode,
            inputContent: activeContent,
            promptText: activeMode === 'describe' ? activeContent : '',
            scriptText: activeMode === 'script' ? activeContent : '',
            uploadedFileName: latestDraft.uploadedFileName,
            uploadedFileType: latestDraft.uploadedFileType,
            uploadedImageId: latestDraft.uploadedImageId,
            uploadedTextContent: '',
            aspect: latestDraft.aspect,
            duration: latestDraft.duration,
            customDurationSeconds: latestDraft.customDurationSeconds,
            resolution: latestSettings.defaultResolution,
            model: modelToUse || undefined,
            lowEndMode: latestSettings.lowEndMode,
            lookSetting: latestDraft.lookSetting ?? 'auto',
            threeCapability: measuredThreeCap,
            lowMemoryHint: detectedLowMem,
            skill: chosenSkill ? { skill: chosenSkill } : null,
            styleCard: chosenStyle,
            signal: controller.signal,
            projectId: latestProjectId,
            checkpointStore,
            resumeCheckpoint: resumableCheckpoint,
            forceRestart: !resumableCheckpoint,
            modelSwitched: Boolean(opts?.overrideModel?.trim()),
            voiceEnabled: hasInitialUploadVoice || initialAiVoiceOn,
            ...(preVoiceTimeline
              ? { timeline: preVoiceTimeline, voiceDurationSec: preVoiceTimeline.duration }
              : {}),
            onCheckpointUpdate: (cp) => {
              activeCheckpointRef.current = cp;
              setActiveCheckpoint(cp);
              saveActiveCheckpointRef({
                jobId: cp.jobId,
                projectId: cp.projectId,
                inputFingerprint: cp.inputFingerprint,
                status: cp.status,
                updatedAt: cp.updatedAt,
              });
              const cpTl =
                cp.stages.plan.output?.creativePlan?.timeline ??
                cp.stages.understand.output?.timeline;
              if (cpTl) {
                setLiveTimeline(cpTl);
              }
              const cpBrief = cp.stages.understand.output?.creativeBrief;
              if (cpBrief && !loggedBriefJobIdsRef.current.has(cp.jobId)) {
                loggedBriefJobIdsRef.current.add(cp.jobId);
                const mustText =
                  cpBrief.mustShow.length > 0
                    ? ` | mustShow: ${cpBrief.mustShow.join(', ')}`
                    : '';
                pushTerminalLog(
                  'info',
                  'brief',
                  `Brief: ${cpBrief.videoKind} — ${cpBrief.subject}${mustText}`
                );
              }
              for (const stageId of PIPELINE_STAGE_ORDER) {
                if (
                  cp.stages[stageId].status === 'COMPLETED' &&
                  !loggedCompletedStagesRef.current.has(stageId)
                ) {
                  loggedCompletedStagesRef.current.add(stageId);
                  pushTerminalLog('success', 'checkpoint', `Stage "${stageId}" completed`);
                  if (stageId === 'plan') {
                    const planned = cp.stages.plan.output?.creativePlan;
                    if (planned && planned.scenes.length > 0 && cpTl) {
                      const syncRes = runSyncCheck({
                        timeline: cpTl,
                        scenes: planned.scenes,
                      });
                      pushTerminalLog(
                        syncRes.pass ? 'success' : 'warn',
                        'sync-check',
                        syncRes.summary
                      );
                    }
                  }
                }
              }
            },
            onProgress: (p) => {
              if (p.stage) {
                lastObservedStage = p.stage;
              }
              const reserveVoicePct = willAttemptAutoVoice ? 95 : 99;
              if (p.message) {
                const lvl =
                  p.stage === 'error'
                    ? 'error'
                    : /switch|backup/i.test(p.message)
                      ? 'warn'
                      : 'info';
                pushTerminalLog(
                  lvl,
                  p.stage || 'engine',
                  `${p.message}${p.modelUsed ? ` (${p.modelUsed})` : ''}`
                );
              }
              setGenProgress((prev) => ({
                ...p,
                percent:
                  p.stage === 'error'
                    ? Math.max(prev.percent ?? 0, activeCheckpointRef.current?.lastPercent ?? 0)
                    : p.percent >= 100
                      ? reserveVoicePct
                      : Math.min(reserveVoicePct, Math.max(prev.percent ?? 0, p.percent)),
              }));
            },
            onToast: addToast,
          });
          break;
        } catch (attemptErr) {
          if (attemptErr instanceof DOMException && attemptErr.name === 'AbortError') {
            throw attemptErr;
          }
          const fatalCheck = classifyFatalGenerationError(attemptErr, {
            configuredModels: configuredChain,
          });
          if (
            fatalCheck.fatal ||
            autoRecoveryAttempts >= maxAutoRecoveries ||
            controller.signal.aborted
          ) {
            throw attemptErr;
          }
          autoRecoveryAttempts += 1;
          resumableCheckpoint = activeCheckpointRef.current ?? resumableCheckpoint;
          const retryAfter =
            typeof (attemptErr as { retryAfterSec?: unknown })?.retryAfterSec === 'number'
              ? (attemptErr as { retryAfterSec: number }).retryAfterSec
              : undefined;
          const waitMs =
            retryAfter !== undefined
              ? Math.min(25_000, Math.max(3000, Math.round(retryAfter * 1000)))
              : 4000;
          const pauseMsg = `AI took a brief pause — resuming automatically (attempt ${autoRecoveryAttempts} of ${maxAutoRecoveries})...`;
          pushTerminalLog('warn', 'retry', pauseMsg);
          setGenProgress((prev) => ({
            ...prev,
            stage: prev.stage === 'idle' || prev.stage === 'error' ? 'plan' : prev.stage,
            checkpointStage: activeCheckpointRef.current?.currentStage ?? prev.checkpointStage,
            stageLabel: 'Resuming...',
            message: pauseMsg,
            percent: Math.max(prev.percent ?? 0, activeCheckpointRef.current?.lastPercent ?? 0),
          }));
          await new Promise<void>((resolve, reject) => {
            if (controller.signal.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            const timer = setTimeout(() => {
              controller.signal.removeEventListener('abort', onAbort);
              resolve();
            }, waitMs);
            const onAbort = () => {
              clearTimeout(timer);
              reject(new DOMException('Aborted', 'AbortError'));
            };
            controller.signal.addEventListener('abort', onAbort, { once: true });
          });
        }
      }

      const { videoCode, sceneDoc, plan, modelUsed, polishMeta } = generatedResult;

      const provenancePatch = polishMeta
        ? {
            skillId: polishMeta.skillId,
            skillNameSnapshot: polishMeta.skillNameSnapshot,
            skillContentHash: polishMeta.skillContentHash,
            skillBrief: polishMeta.skillBrief,
            skillPromptSnapshot: undefined,
            originalInputText: polishMeta.originalInputText,
            polishedInputText: polishMeta.polishedInputText,
          }
        : {
            skillId: null,
            skillNameSnapshot: undefined,
            skillContentHash: undefined,
            skillBrief: undefined,
            skillPromptSnapshot: undefined,
            originalInputText: undefined,
            polishedInputText: undefined,
          };

      const resolvedProjectTitle =
        latestDraft.title.trim() ||
        videoCode?.meta.title ||
        sceneDoc?.meta.title ||
        'Untitled Video';

      const generatedNarrations =
        plan?.describeNarrations && plan.describeNarrations.length > 0
          ? plan.describeNarrations
          : undefined;
      const generatedTimeline =
        plan?.timeline ?? videoCode?.meta.timeline ?? preVoiceTimeline;
      if (generatedTimeline) {
        setLiveTimeline(generatedTimeline);
      }

      const resolvedDirectorNotes =
        plan?.directorNotes ?? activeCheckpointRef.current?.directorNotes;
      const resolvedRenderMode =
        plan?.renderMode ??
        videoCode?.meta.renderMode ??
        resolvedDirectorNotes?.renderMode;

      setDraft({
        title: resolvedProjectTitle,
        generatedVideoCode: videoCode ?? null,
        generatedScene: sceneDoc ?? null,
        generatedNarrations,
        timeline: generatedTimeline,
        generatedModelUsed: modelUsed,
        directorNotes: resolvedDirectorNotes,
        ...provenancePatch,
      });
      pushTerminalLog('success', 'build', `Video ready via ${modelUsed}`);

      // Update project row to status "ready" BEFORE voice attachment so finalProjectId & draft migration are settled
      if (user) {
        try {
          const readySave = await persistProjectToSupabase({
            title: resolvedProjectTitle,
            generatedVideoCode: videoCode ?? null,
            generatedScene: sceneDoc ?? null,
            generatedNarrations,
            timeline: generatedTimeline,
            modelUsed,
            renderMode: resolvedRenderMode,
            directorNotes: resolvedDirectorNotes,
            status: 'ready',
            ...provenancePatch,
          });
          if (readySave && !readySave.synced && readySave.error) {
            addToast({
              type: 'error',
              title: 'Saved locally — Supabase sync failed',
              message: readySave.error.formatted,
            });
          }
        } catch (err) {
          console.error('[JEXRA Ready Save Error]', err);
          addToast({
            type: 'error',
            title: 'Could not sync ready project',
            message: err instanceof Error ? err.message : 'Supabase error',
          });
        }
      }

      setVoiceWarning(null);
      const finalProjectId = useAppStore.getState().draft.id;
      const finalAudioCfg = await loadProjectAudioSettings(
        getAudioKeyForProject(finalProjectId)
      );
      const finalAutoVoiceGlobal =
        useAppStore.getState().settings.autoVoiceOnCreate !== false;
      const hasFinalUploadVoice =
        finalAudioCfg.voiceSource === 'upload' &&
        Boolean(finalAudioCfg.voiceBytes && finalAudioCfg.voiceBytes.byteLength > 0);
      const willRunAutoVoice =
        resolveAiVoiceEnabled(finalAudioCfg, finalAutoVoiceGlobal) &&
        !hasFinalUploadVoice &&
        voiceModeRef.current === 'ai';

      if (willRunAutoVoice) {
        pushTerminalLog('tool', 'voice', 'Generating AI voiceover...');
        setGenProgress({
          stage: 'voice',
          stageLabel: 'Generating voice',
          message: 'Generating AI voice...',
          percent: 96,
          modelUsed,
          completedStages: [...PIPELINE_STAGE_ORDER],
        });

        const voiceNarrations =
          generatedNarrations ??
          sceneDoc?.scenes.map((s) => s.narration).filter(Boolean);

        const voiceRetryParams = {
          projectId: finalProjectId,
          mode: activeMode,
          scriptText: latestDraft.scriptText,
          describeNarrations: voiceNarrations,
        };

        const voiceResult = await runAutoVoiceForProject({
          projectId: finalProjectId,
          mode: activeMode,
          scriptText: latestDraft.scriptText,
          describeNarrations: voiceNarrations,
          availableModels: useAppStore.getState().models,
          autoVoiceOnCreate: finalAutoVoiceGlobal,
          signal: controller.signal,
          onStatus: (voiceMsg) => {
            pushTerminalLog('info', 'voice', voiceMsg);
            setGenProgress({
              stage: 'voice',
              stageLabel: 'Generating voice',
              message: voiceMsg,
              percent: 97,
              modelUsed,
              completedStages: [...PIPELINE_STAGE_ORDER],
            });
          },
        });

        if (voiceResult.status === 'generated' || voiceResult.status === 'reused_cache') {
          try {
            const postAudioCfg = await loadProjectAudioSettings(
              getAudioKeyForProject(finalProjectId)
            );
            if (postAudioCfg.voiceBytes && postAudioCfg.voiceBytes.byteLength > 0) {
              const ttsTimeline = await buildTimelineFromAudioBytes({
                bytes: postAudioCfg.voiceBytes,
                scriptText: activeMode === 'script' ? latestDraft.scriptText : undefined,
                sentences: voiceNarrations,
              });
              if (ttsTimeline) {
                setLiveTimeline(ttsTimeline);
                pushTerminalLog(
                  'success',
                  'sync',
                  `Aligned voice timeline (${ttsTimeline.duration.toFixed(2)}s, ${ttsTimeline.sentences.length} sentences)`
                );
                let updatedVideoCode = videoCode
                  ? {
                      ...videoCode,
                      meta: {
                        ...videoCode.meta,
                        timeline: ttsTimeline,
                      },
                    }
                  : null;
                if (updatedVideoCode && updatedVideoCode.scenesSummary.length > 0) {
                  const capRes = enforceVoiceDurationCap({
                    scenes: updatedVideoCode.scenesSummary,
                    plannedDuration: updatedVideoCode.meta.totalDuration,
                    voiceDurationSec: ttsTimeline.duration,
                    timeline: ttsTimeline,
                    maxTailSec: 1.5,
                  });
                  if (capRes.adjusted) {
                    updatedVideoCode = {
                      ...updatedVideoCode,
                      meta: {
                        ...updatedVideoCode.meta,
                        totalDuration: capRes.totalDuration,
                      },
                      scenesSummary: capRes.scenes,
                    };
                    if (capRes.changeLog) {
                      pushTerminalLog('info', 'sync', capRes.changeLog);
                    }
                  }
                }
                setDraft({
                  timeline: ttsTimeline,
                  ...(updatedVideoCode ? { generatedVideoCode: updatedVideoCode } : {}),
                });
                if (user) {
                  await persistProjectToSupabase({
                    timeline: ttsTimeline,
                    ...(updatedVideoCode ? { generatedVideoCode: updatedVideoCode } : {}),
                    status: 'ready',
                  });
                }
              }
            }
          } catch {
            // Keep existing script timeline if post-TTS audio decode fails
          }
        } else if (voiceResult.status === 'skipped_empty') {
          addToast({
            type: 'info',
            title: 'No narration text for voice',
            message: 'Narration text is empty, so video was created without voice.',
          });
        } else if (
          voiceResult.status === 'error' ||
          voiceResult.status === 'cancelled' ||
          voiceResult.status === 'skipped_no_tts_model'
        ) {
          const voiceFailureText =
            voiceResult.status === 'error'
              ? `Voice failed (${formatVoiceFailureReasonLabel(voiceResult.reason)}): ${voiceResult.errorMessage}`
              : voiceResult.status === 'skipped_no_tts_model'
                ? `Voice failed (${formatVoiceFailureReasonLabel('no_tts_model')}): No Gemini TTS model found. Refresh models or retry later.`
                : 'Voice generation was interrupted.';
          pushTerminalLog('warn', 'voice', voiceFailureText);
          setVoiceWarning({
            message: voiceFailureText,
            retryParams: voiceRetryParams,
          });
        }
      }

      setCurrentTime(0);
      setShowEditorPane(false);
      setGenProgress({ stage: 'idle', message: '', percent: 100, modelUsed });
      setGenerating(false);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        clearActiveCheckpointRef();
        setGenProgress({ stage: 'idle', message: '', percent: 0 });
        addToast({ type: 'info', title: 'Generation cancelled' });
        return;
      }
      console.error('[JEXRA Generation Error]', err);
      let latestReport = useAppStore.getState().lastGenerationReport;
      if (latestReport === reportBeforeRun) {
        const errObj = err as { name?: string; message?: string; errorClass?: string };
        const errMsg = err instanceof Error ? err.message : String(err);
        useAppStore.getState().setLastGenerationReport({
          createdAt: new Date().toISOString(),
          modelUsed: modelToUse || 'unknown',
          modelChain: modelToUse ? [modelToUse] : [],
          calls: 0,
          promptTokens: 0,
          outputTokens: 0,
          thoughtTokens: 0,
          totalTokens: 0,
          finishReason: 'UNKNOWN',
          usedFallback: false,
          fallbackUsed: false,
          switchReasons: [],
          shotsPerKind: {},
          qualityFixes: 0,
          componentsUsed: {},
          stageTimesMs: {},
          look: 'midnight',
          errorClass: errObj?.errorClass || (err instanceof Error ? err.name : 'Error'),
          lastError: errMsg,
          callTimeline: [],
        });
        latestReport = useAppStore.getState().lastGenerationReport;
      }
      const fatalCheck = classifyFatalGenerationError(err, {
        configuredModels: configuredChain,
      });
      const info = describeGeneratorError(err, {
        currentModel: modelToUse,
        availableModels: models,
        lastReport: latestReport,
      });
      const friendly = fatalCheck.fatal
        ? fatalCheck.userMessage
        : info.message || formatGeneratorError(err);
      const savedCp = activeCheckpointRef.current;
      const preservedPct = Math.max(0, Math.min(99, savedCp?.lastPercent ?? 0));
      const completedStages = savedCp
        ? PIPELINE_STAGE_ORDER.filter((id) => savedCp.stages[id].status === 'COMPLETED')
        : [];
      void logAppError({
        level: 'error',
        source: 'generation_pipeline',
        message: friendly,
        detail: {
          stage: savedCp?.currentStage ?? lastObservedStage,
          modelChain: latestReport?.modelChain?.length
            ? latestReport.modelChain
            : configuredChain,
          modelUsed: savedCp?.modelUsed || modelToUse || 'unknown',
          errorType: fatalCheck.fatal
            ? 'fatal'
            : (err as { errorClass?: string })?.errorClass ||
              (err instanceof Error ? err.name : 'Error'),
          rawMessage: err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500),
        },
      });
      addToast({ type: 'error', title: 'Generation failed', message: friendly });
      pushTerminalLog('error', 'error', friendly);
      setGenError(friendly);
      setGenErrorInfo(info);
      setGenProgress({
        stage: 'error',
        message: friendly,
        percent: preservedPct,
        modelUsed: savedCp?.modelUsed || modelToUse,
        completedStages,
      });
    } finally {
      submitLockRef.current = false;
    }
  };

  const handleGenerateWithoutSkill = () => {
    const latestDraft = useAppStore.getState().draft;
    const activeMode = toContentInputMode(latestDraft.mode);
    const orig = latestDraft.originalInputText?.trim();
    const restorePatch: Partial<typeof latestDraft> = {
      selectedSkillId: null,
      skillId: null,
      skillNameSnapshot: undefined,
      skillContentHash: undefined,
      skillBrief: undefined,
      skillPromptSnapshot: undefined,
      originalInputText: undefined,
      polishedInputText: undefined,
    };
    if (orig) {
      if (activeMode === 'script') {
        restorePatch.scriptText = orig;
      } else {
        restorePatch.promptText = orig;
      }
    }
    setDraft(restorePatch);
    void handleGenerate({ skipSkill: true });
  };

  const handleQuickTestKey = async () => {
    if (testingKeyInline) return;
    setTestingKeyInline(true);
    try {
      const savedKey = await loadEncryptedApiKey();
      if (!savedKey) {
        addToast({
          type: 'warning',
          title: 'No API key saved',
          message: 'Open Settings to paste and save your Gemini API key.',
        });
        return;
      }
      clearUnavailableModelsForKey(savedKey);
      syncUnavailableModelsForKey(savedKey);
      const fetched = await fetchGeminiModels(savedKey);
      await setModels(fetched);
      addToast({
        type: 'success',
        title: 'API key verified',
        message: `Loaded ${fetched.length} models. Tap Try again.`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Your API key was rejected',
        message: err instanceof Error ? err.message : 'Open Settings to update your key.',
      });
    } finally {
      setTestingKeyInline(false);
    }
  };

  const handleCancelGeneration = () => {
    abortRef.current?.abort();
    clearActiveCheckpointRef();
    const curCp = activeCheckpointRef.current;
    if (curCp && curCp.status === 'FAILED') {
      const cancelled: GenerationCheckpoint = {
        ...curCp,
        status: 'CANCELLED',
        updatedAt: new Date().toISOString(),
      };
      activeCheckpointRef.current = cancelled;
      setActiveCheckpoint(cancelled);
      void saveGenerationCheckpoint(cancelled);
    }
  };

  const handleMakeBasicVersion = async () => {
    if (makingBasicVersion) return;
    const latestDraft = useAppStore.getState().draft;
    const activeMode = toContentInputMode(latestDraft.mode);
    const activeContent =
      activeMode === 'script'
        ? latestDraft.scriptText
        : latestDraft.mode === 'upload'
          ? latestDraft.uploadedTextContent || latestDraft.promptText
          : latestDraft.promptText;

    if (!activeContent.trim()) {
      setGenerating(false);
      setInputError(
        activeMode === 'script'
          ? 'Paste your complete video script or narration before creating a video.'
          : 'Describe your video idea, topic, or story before creating a video.'
      );
      return;
    }

    setMakingBasicVersion(true);
    try {
      const { sceneDoc, modelUsed } = await generateBasicFallbackProject({
        title: latestDraft.title,
        mode: toProjectMode(activeMode),
        inputMode: activeMode,
        inputContent: activeContent,
        promptText: activeMode === 'describe' ? activeContent : '',
        scriptText: activeMode === 'script' ? activeContent : '',
        uploadedFileName: latestDraft.uploadedFileName,
        uploadedFileType: latestDraft.uploadedFileType,
        uploadedImageId: latestDraft.uploadedImageId,
        uploadedTextContent: '',
        aspect: latestDraft.aspect,
        duration: latestDraft.duration,
        customDurationSeconds: latestDraft.customDurationSeconds,
        resolution: settings.defaultResolution,
      });

      setDraft({
        title: latestDraft.title.trim() || sceneDoc.meta.title,
        generatedScene: sceneDoc,
        generatedVideoCode: null,
        generatedModelUsed: modelUsed,
      });
      setCurrentTime(0);
      setVoiceWarning(null);
      setShowEditorPane(false);
      setGenError('');
      setGenProgress({ stage: 'idle', message: '', percent: 100, modelUsed });
      setGenerating(false);

      addToast({
        type: 'info',
        title: 'Created basic version',
        message: `${sceneDoc.scenes.length} clean scenes built locally.`,
      });

      if (user) {
        try {
          await persistProjectToSupabase({
            title: latestDraft.title.trim() || sceneDoc.meta.title,
            generatedScene: sceneDoc,
            generatedVideoCode: null,
            modelUsed,
            status: 'ready',
          });
        } catch {
          // Local mirror already saved
        }
      }
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Could not build basic version',
        message: err instanceof Error ? err.message : 'Unexpected error',
      });
    } finally {
      setMakingBasicVersion(false);
    }
  };

  const handleAiEdit = async () => {
    if (
      !aiEditPrompt.trim() ||
      (!draft.generatedVideoCode && !draft.generatedScene) ||
      isAiEditing
    ) {
      return;
    }
    setIsAiEditing(true);
    setAiEditScanY(0);

    // Animate scan line 0→100 over ~2 seconds while AI works
    const scanInterval = setInterval(() => {
      setAiEditScanY((prev) => {
        if (prev >= 100) {
          clearInterval(scanInterval);
          return 100;
        }
        return prev + 1.5;
      });
    }, 30);

    try {
      const instruction = aiEditPrompt.trim();
      if (draft.generatedVideoCode) {
        const edited = await editCodeVideoProject({
          videoCode: draft.generatedVideoCode,
          instruction,
          model: activeModel || undefined,
        });
        clearInterval(scanInterval);
        setAiEditScanY(100);
        setDraft({
          generatedVideoCode: edited.videoCode,
          generatedModelUsed: edited.modelUsed,
        });
        scheduleAutosave({ videoCode: edited.videoCode, sceneDoc: null });
        setAiEditPrompt('');
        addToast({ type: 'success', title: 'AI edit applied', message: instruction });
        return;
      }

      if (draft.generatedScene) {
        const { callGemini } = await import('@/services/gemini');
        const currentSceneJson = JSON.stringify(draft.generatedScene, null, 2);
        const editPrompt = `You are editing a video's Scene JSON for JEXRA.
The user wants: "${instruction}"
Current Scene JSON:
${currentSceneJson}

Rules:
1. Only change exactly what the user asked. Do not touch anything else.
2. Return ONLY the complete updated Scene JSON — no explanation, no markdown, no extra text.
3. Keep all scene IDs, layer IDs, and the meta structure identical.
4. Valid JSON only.`;

        const result = await callGemini(editPrompt, {
          maxOutputTokens: 8192,
          temperature: 0.3,
          responseMimeType: 'application/json',
        });

        clearInterval(scanInterval);
        setAiEditScanY(100);

        const cleaned = result.text.replace(/```json|```/g, '').trim();
        const updatedDoc = JSON.parse(cleaned) as SceneDocument;
        updateSceneDocAndAutosave(updatedDoc);
        setAiEditPrompt('');
        addToast({ type: 'success', title: 'AI edit applied', message: instruction });
      }
    } catch (err) {
      clearInterval(scanInterval);
      const msg = err instanceof Error ? err.message : 'AI edit failed';
      addToast({ type: 'error', title: 'Edit failed', message: msg });
    } finally {
      setIsAiEditing(false);
      setAiEditScanY(0);
    }
  };

  const updateSceneDocAndAutosave = (nextDoc: SceneDocument) => {
    const recalculatedTotal = Number(
      nextDoc.scenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2)
    );
    const updated: SceneDocument = {
      ...nextDoc,
      meta: {
        ...nextDoc.meta,
        totalDuration: recalculatedTotal,
      },
    };
    setDraft({ generatedScene: updated });
    scheduleAutosave({ sceneDoc: updated, videoCode: null });
  };

  const handleAspectChange = (aspect: AspectRatio) => {
    setDraft({ aspect });
    if (draft.generatedVideoCode) {
      const { width, height } = getDimensionsForAspect(aspect, settings.defaultResolution);
      const nextVideoCode = normalizeGeneratedVideoCode({
        ...draft.generatedVideoCode,
        meta: { ...draft.generatedVideoCode.meta, aspect, width, height },
      });
      setDraft({ aspect, generatedVideoCode: nextVideoCode });
      scheduleAutosave({ videoCode: nextVideoCode, sceneDoc: null });
    } else if (draft.generatedScene) {
      const { width, height } = getDimensionsForAspect(aspect, settings.defaultResolution);
      const nextDoc: SceneDocument = {
        ...draft.generatedScene,
        meta: { ...draft.generatedScene.meta, aspect, width, height },
      };
      setDraft({ aspect, generatedScene: nextDoc });
      scheduleAutosave({ sceneDoc: nextDoc, videoCode: null });
    }
  };

  const isGenerating =
    genProgress.stage === 'plan' ||
    genProgress.stage === 'scenes' ||
    genProgress.stage === 'preview' ||
    genProgress.stage === 'voice';

  const activeChecklistStep = useMemo(() => {
    if (genProgress.directorStage) {
      const dIdx = DIRECTOR_STAGE_ORDER.indexOf(genProgress.directorStage);
      if (dIdx >= 0) return dIdx;
    }
    if (genProgress.checkpointStage) {
      if (genProgress.checkpointStage === 'understand') return 0;
      if (genProgress.checkpointStage === 'plan') {
        return (genProgress.percent ?? 0) >= 22 ? 2 : 1;
      }
      if (genProgress.checkpointStage === 'build') return 3;
      if (genProgress.checkpointStage === 'polish') return 4;
    }
    const pct = genProgress.percent ?? 0;
    if (pct >= 88) return 4;
    if (pct >= 35) return 3;
    if (pct >= 22) return 2;
    if (pct >= 12) return 1;
    return 0;
  }, [genProgress.directorStage, genProgress.checkpointStage, genProgress.percent]);

  const activeInputMode: ContentInputMode = toContentInputMode(draft.mode);
  const isScriptMode = activeInputMode === 'script';
  const activeInputText = isScriptMode
    ? draft.scriptText
    : draft.mode === 'upload' && !draft.promptText && draft.uploadedTextContent
      ? draft.uploadedTextContent
      : draft.promptText;

  const activeWordCount = useMemo(
    () => (activeInputText.trim() ? activeInputText.trim().split(/\s+/).filter(Boolean).length : 0),
    [activeInputText]
  );

  const handleSelectInputMode = (nextMode: ContentInputMode) => {
    const nextProjectMode = toProjectMode(nextMode);
    if (draft.mode !== nextProjectMode) {
      activeCheckpointRef.current = null;
      setActiveCheckpoint(null);
      clearActiveCheckpointRef();
      setDraft({ mode: nextProjectMode });
    }
    if (inputError) setInputError('');
  };

  const handleCreativeTextChange = (val: string) => {
    if (inputError && val.trim()) {
      setInputError('');
    }
    if (isScriptMode) {
      setDraft({ mode: 'script', scriptText: val });
    } else {
      setDraft({ mode: 'idea', promptText: val });
    }
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(360, Math.max(isScriptMode ? 176 : 144, el.scrollHeight))}px`;
    }
  };

  const activeLengthKey: LengthOptionKey = useMemo(() => {
    if (draft.duration === 'auto') return 'auto';
    if (draft.duration === '30s') return '30s';
    if (draft.duration === '60s') return '1m';
    if (draft.duration === 'custom' && draft.customDurationSeconds === 120) return '2m';
    return 'custom';
  }, [draft.duration, draft.customDurationSeconds]);

  const lengthShortValue = useMemo(() => {
    if (draft.duration === 'auto') return 'Auto';
    if (draft.duration === '15s') return '15s';
    if (draft.duration === '30s') return '30s';
    if (draft.duration === '60s') return '60s';
    if (draft.duration === 'custom' && draft.customDurationSeconds === 120) return '2m';
    return `${Math.min(180, Math.max(10, draft.customDurationSeconds || 45))}s`;
  }, [draft.duration, draft.customDurationSeconds]);

  const selectLengthOption = (key: LengthOptionKey) => {
    if (key === 'auto') {
      setDraft({ duration: 'auto' });
      setActiveSheet(null);
    } else if (key === '30s') {
      setDraft({ duration: '30s' });
      setActiveSheet(null);
    } else if (key === '1m') {
      setDraft({ duration: '60s' });
      setActiveSheet(null);
    } else if (key === '2m') {
      setDraft({ duration: 'custom', customDurationSeconds: 120 });
      setActiveSheet(null);
    } else {
      const nextVal =
        draft.duration === '15s'
          ? 15
          : Math.min(180, Math.max(10, draft.customDurationSeconds || 45));
      setCustomSecondsDraft(nextVal);
      setDraft({ duration: 'custom', customDurationSeconds: nextVal });
    }
  };

  const estimatedGenerationLabel = useMemo(() => {
    const text = activeInputText.trim();
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;

    let targetSec = 45;
    if (draft.duration === '15s') targetSec = 15;
    else if (draft.duration === '30s') targetSec = 30;
    else if (draft.duration === '60s') targetSec = 60;
    else if (draft.duration === 'custom') {
      targetSec = Math.min(180, Math.max(10, draft.customDurationSeconds || 45));
    } else {
      targetSec = isScriptMode
        ? Math.min(180, Math.max(20, Math.round(words / 2.4)))
        : words < 12
          ? 30
          : 45;
    }

    const estSec = Math.round(10 + 0.35 * targetSec);
    if (estSec >= 60) {
      return `About ${Math.max(1, Math.round(estSec / 60))} min`;
    }
    return `About ${estSec} seconds`;
  }, [
    activeInputText,
    isScriptMode,
    draft.duration,
    draft.customDurationSeconds,
  ]);

  const hasCreativeInput = Boolean(activeInputText.trim());

  const resolvedPreviewTimeline = useMemo(
    () =>
      resolveCaptionTimeline({
        timeline: draft.timeline,
        videoCode: draft.generatedVideoCode,
        sceneDoc: draft.generatedScene,
        scriptText: draft.scriptText,
        promptText: draft.promptText,
        narrations: draft.generatedNarrations,
        durationSec:
          draft.generatedVideoCode?.meta.totalDuration ??
          (draft.generatedScene
            ? draft.generatedScene.scenes.reduce((sum, s) => sum + s.duration, 0)
            : undefined),
      }),
    [
      draft.timeline,
      draft.generatedVideoCode,
      draft.generatedScene,
      draft.scriptText,
      draft.promptText,
      draft.generatedNarrations,
    ]
  );

  const handleCaptionsChange = useCallback(
    (next: CaptionSettings) => {
      const normalized = normalizeCaptionSettings(next);
      setDraft({ captions: normalized });
      if ((draft.generatedVideoCode || draft.generatedScene) && user) {
        scheduleAutosave({
          sceneDoc: draft.generatedScene,
          videoCode: draft.generatedVideoCode,
        });
      }
    },
    [setDraft, draft.generatedVideoCode, draft.generatedScene, user, scheduleAutosave]
  );

  if (generating) {
    const isErrorStage = genProgress.stage === 'error';
    const pct = Math.max(0, Math.min(100, genProgress.percent ?? 0));

    const frameSizeClass =
      draft.aspect === '16:9'
        ? 'w-64 h-36'
        : draft.aspect === '1:1'
          ? 'w-44 h-44'
          : draft.aspect === '4:5'
            ? 'w-40 h-50'
            : 'w-36 h-64';

    const errMsg = genError || genProgress.message || 'Could not finish creating your video.';
    const isAuthErr =
      Boolean(genErrorInfo?.isAuthError) ||
      /rejected|api key|403|401|permission/i.test(errMsg);
    const isKeyOrQuotaErr =
      isAuthErr ||
      Boolean(genErrorInfo?.isRateLimit) ||
      /key|quota|limit|backup|429|403|permission|settings/i.test(errMsg);

    const terminalScenes: TerminalSceneSpan[] = (() => {
      const cpScenes = activeCheckpoint?.stages?.plan?.output?.creativePlan?.scenes;
      if (Array.isArray(cpScenes) && cpScenes.length > 0) {
        return cpScenes.map((s) => ({ id: s.id, label: s.label, start: s.start, end: s.end }));
      }
      if (draft.generatedVideoCode?.scenesSummary?.length) {
        return draft.generatedVideoCode.scenesSummary.map((s) => ({
          id: s.id,
          label: s.label,
          start: s.start,
          end: s.end,
        }));
      }
      return [];
    })();
    const terminalBackupModels =
      settings.backupEnabled !== false
        ? (settings.fallbackOrder ?? []).filter((id) => id && id !== activeModel)
        : [];
    const terminalTtsCount = discoverTtsModels(models).length;

    return (
      <div className="fixed inset-0 z-50 bg-[var(--jx-page)] text-[var(--jx-text)] overflow-y-auto">
        <div className="min-h-full flex flex-col items-center justify-center p-6 pt-16 pb-10 gap-6 relative">
          {/* Top bar */}
          <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-6 py-5 max-w-2xl mx-auto">
            <span className="text-xs font-mono text-[var(--jx-text-3)] tracking-wider">
              JEXRA
            </span>
            <button
              type="button"
              onClick={() => {
                handleCancelGeneration();
                if (genProgress.stage === 'voice' && (draft.generatedVideoCode || draft.generatedScene)) {
                  setShowEditorPane(false);
                  setGenProgress({ stage: 'idle', message: '', percent: 100 });
                }
                setGenerating(false);
              }}
              className="text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] px-3 py-2 transition-colors duration-150 ease-out"
            >
              Cancel
            </button>
          </div>

          {/* Aspect-matched calm skeleton frame */}
          <div
            className={`${frameSizeClass} rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden relative shrink-0`}
          >
            <div className="absolute inset-0 bg-[var(--jx-surface-2)] animate-pulse" />
            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[var(--jx-text-2)] truncate">
                {draft.title || 'New video'}
              </span>
              <span className="text-[11px] font-mono text-[var(--jx-text)] shrink-0">
                {pct}%
              </span>
            </div>
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--jx-border)]">
              <div
                className="h-1 jexra-gradient transition-all duration-300 ease-out"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          {/* 5-Stage Director Checklist */}
          <MotionConfig reducedMotion="user">
            <div className="w-full max-w-sm space-y-2" aria-label="Generation progress">
              {GENERATION_CHECKLIST_STEPS.map((step, idx) => {
                const cpStageDone =
                  step.id === 'understand'
                    ? activeCheckpoint?.stages.understand.status === 'COMPLETED'
                    : step.id === 'direct'
                      ? activeCheckpoint?.stages.direct?.status === 'COMPLETED' ||
                        activeCheckpoint?.stages.plan.status === 'COMPLETED'
                      : step.id === 'storyboard'
                        ? activeCheckpoint?.stages.storyboard?.status === 'COMPLETED' ||
                          activeCheckpoint?.stages.plan.status === 'COMPLETED'
                        : step.id === 'build'
                          ? activeCheckpoint?.stages.build.status === 'COMPLETED'
                          : activeCheckpoint?.stages.polish.status === 'COMPLETED';
                const completedFromProgress =
                  step.id !== 'direct' &&
                  step.id !== 'storyboard' &&
                  Boolean(genProgress.completedStages?.includes(step.id));
                const done =
                  genProgress.stage === 'voice' ||
                  cpStageDone ||
                  completedFromProgress ||
                  (!isErrorStage && (pct >= 100 || activeChecklistStep > idx));
                const active =
                  genProgress.stage !== 'voice' &&
                  !isErrorStage &&
                  !done &&
                  pct < 100 &&
                  activeChecklistStep === idx;
                const stageSummary =
                  genProgress.stageSummaries?.[step.id] ||
                  activeCheckpoint?.directorNotes?.stageSummaries?.[step.id] ||
                  (step.id === 'direct'
                    ? activeCheckpoint?.stages.direct?.output?.summary
                    : step.id === 'storyboard'
                      ? activeCheckpoint?.stages.storyboard?.output?.summary
                      : undefined);
                const label =
                  idx === 0 && generatingWithSkill
                    ? done
                      ? 'Understand (Skill applied)'
                      : pct < 4
                        ? 'Applying your Skill'
                        : step.label
                    : step.label;
                return (
                  <motion.div
                    key={step.id}
                    layout={!prefersReducedMotion}
                    animate={
                      prefersReducedMotion
                        ? undefined
                        : active
                          ? { opacity: 1, x: 0 }
                          : { opacity: done ? 1 : 0.7, x: 0 }
                    }
                    transition={{ duration: prefersReducedMotion ? 0 : 0.22, ease: 'easeOut' }}
                    className={`rounded-xl px-3 py-2 transition-colors duration-200 ${
                      active
                        ? 'bg-[var(--jx-surface)] border border-[var(--jx-accent)]/35 shadow-xs'
                        : 'border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-3 text-sm">
                      <span className="w-5 h-5 flex items-center justify-center shrink-0">
                        {done ? (
                          <Check className="w-4 h-4 text-[var(--jx-accent)]" />
                        ) : active ? (
                          <motion.span
                            className="w-2.5 h-2.5 rounded-full bg-[var(--jx-accent)]"
                            animate={
                              prefersReducedMotion
                                ? undefined
                                : { scale: [1, 1.3, 1], opacity: [0.8, 1, 0.8] }
                            }
                            transition={{
                              duration: 1.4,
                              repeat: Infinity,
                              ease: 'easeInOut',
                            }}
                          />
                        ) : (
                          <span className="w-2 h-2 rounded-full bg-[var(--jx-border)]" />
                        )}
                      </span>
                      <span
                        className={
                          done || active
                            ? 'font-medium text-[var(--jx-text)]'
                            : 'text-[var(--jx-text-3)]'
                        }
                      >
                        {label}
                      </span>
                    </div>
                    {done && stageSummary && (
                      <p className="pl-8 mt-0.5 text-[11px] leading-snug text-[var(--jx-text-3)] truncate">
                        {stageSummary}
                      </p>
                    )}
                  </motion.div>
                );
              })}

              {(projectAiVoiceEnabled || genProgress.stage === 'voice') && (
                <div className="pl-8 pr-3 py-1 flex items-center gap-2 text-xs text-[var(--jx-text-2)]">
                  <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                    {!isErrorStage && pct >= 100 ? (
                      <Check className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                    ) : !isErrorStage && genProgress.stage === 'voice' ? (
                      <span className="w-2 h-2 rounded-full bg-[var(--jx-accent)] animate-pulse" />
                    ) : (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--jx-border)]" />
                    )}
                  </span>
                  <span
                    className={
                      genProgress.stage === 'voice' || (!isErrorStage && pct >= 100)
                        ? 'font-medium text-[var(--jx-text)]'
                        : 'text-[var(--jx-text-3)]'
                    }
                  >
                    Voice: {genProgress.stage === 'voice' && genProgress.subStatus ? genProgress.subStatus : 'Generating voice'}
                  </span>
                </div>
              )}
            </div>
          </MotionConfig>

          {/* Percent + remaining time + model name */}
          {!isErrorStage && (
            <div className="text-center space-y-1">
              {genProgress.stageLabel && (
                <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--jx-accent)]">
                  {genProgress.stageLabel}
                </p>
              )}
              {genProgress.message && (
                <p className="text-xs font-medium text-[var(--jx-text)]">
                  {genProgress.message}
                </p>
              )}
              <p className="text-xs text-[var(--jx-text-2)]">
                {pct}% complete{genElapsedSec > 0 ? ` · ${genElapsedSec}s elapsed` : ''}
              </p>
              <p className="font-mono text-[11px] text-[var(--jx-text-3)]">
                {genProgress.modelUsed || activeModel || 'Gemini'}
              </p>
            </div>
          )}

          {/* Calm error card */}
          {isErrorStage && (
            <div
              role="alert"
              className="w-full max-w-md rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3 text-center"
            >
              <div className="flex items-start justify-center gap-2 text-[var(--jx-text)]">
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <p className="text-xs sm:text-sm text-[var(--jx-text-2)] text-left">
                  {errMsg}
                </p>
              </div>
              {genErrorInfo?.technicalDetails && genErrorInfo.technicalDetails.length > 0 && (
                <div className="text-left border-t border-[var(--jx-border)] pt-2">
                  <button
                    type="button"
                    onClick={() => setTechDetailsOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--jx-text-3)] hover:text-[var(--jx-text-2)] py-1"
                  >
                    {techDetailsOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                    <span>Technical details</span>
                  </button>
                  {techDetailsOpen && (
                    <div className="mt-1.5 rounded-lg bg-[var(--jx-surface-2)] px-2.5 py-2 space-y-0.5 font-mono text-[11px] text-[var(--jx-text-3)] break-words">
                      {genErrorInfo.technicalDetails.map((line, idx) => (
                        <p key={idx}>{line}</p>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {isAuthErr && (
                  <button
                    type="button"
                    onClick={() => void handleQuickTestKey()}
                    disabled={testingKeyInline}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-accent)] inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {testingKeyInline && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{testingKeyInline ? 'Testing key...' : 'Test key'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleGenerate({ resume: true })}
                  className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Try again</span>
                </button>
                {eligibleModels.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setChangeModelOpen((v) => !v)}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Change model</span>
                  </button>
                )}
                {genErrorInfo?.suggestedLiteModel &&
                  (genErrorInfo.isOverloaded || genErrorInfo.isRateLimit || genErrorInfo.isTimeout) && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleGenerate({
                          overrideModel: genErrorInfo.suggestedLiteModel,
                          resume: true,
                        })
                      }
                      className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-accent)] inline-flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Use {genErrorInfo.suggestedLiteModel}</span>
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => void handleMakeBasicVersion()}
                  disabled={makingBasicVersion}
                  className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {makingBasicVersion && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{makingBasicVersion ? 'Building...' : 'Basic layout (no AI)'}</span>
                </button>
                <Link
                  href={isAuthErr ? '/settings?testKey=1' : '/settings'}
                  className={`min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] text-xs font-medium inline-flex items-center ${
                    isKeyOrQuotaErr ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
                  }`}
                >
                  Open Settings
                </Link>
              </div>
              {changeModelOpen && eligibleModels.length > 0 && (
                <div className="pt-2 border-t border-[var(--jx-border)] text-left space-y-1.5">
                  <p className="text-[11px] font-medium text-[var(--jx-text-3)]">
                    Pick a model and resume from saved stage:
                  </p>
                  <div className="max-h-40 overflow-y-auto rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] divide-y divide-[var(--jx-border)]">
                    {eligibleModels.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          void handleGenerate({
                            overrideModel: m.id,
                            resume: true,
                          })
                        }
                        className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs font-mono hover:bg-[var(--jx-surface)] ${
                          m.id === activeModel ? 'text-[var(--jx-accent)] font-semibold' : 'text-[var(--jx-text)]'
                        }`}
                      >
                        <span className="truncate">{m.id}</span>
                        {m.id === activeModel && <span className="text-[10px] shrink-0">Current</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Collapsible Tool Terminal with Live Progress */}
          <ToolTerminalPanel
            logs={terminalLogs}
            onClearLogs={() => setTerminalLogs([])}
            context={{
              timeline: liveTimeline ?? draft.timeline ?? null,
              scenes: terminalScenes,
              checkpoint: activeCheckpoint,
              voiceDurationSec: audioState.voiceDurationSec,
              progress: {
                stage: genProgress.stage,
                stageLabel: genProgress.stageLabel,
                message: genProgress.message,
                percent: pct,
                modelUsed: genProgress.modelUsed || activeModel,
                elapsedSec: genElapsedSec,
              },
              models: {
                activeModel: activeModel || genProgress.modelUsed,
                backupModels: terminalBackupModels,
                availableCount: models.length,
                ttsModelCount: terminalTtsCount,
              },
            }}
          />
        </div>
      </div>
    );
  }

  if ((!draft.generatedVideoCode && !draft.generatedScene) || showEditorPane) {
    const currentQuality = settings.quality ?? (settings.reviewWithAi ? 'best' : 'fast');
    const qualityLabel = currentQuality === 'best' ? 'Best' : 'Fast';
    const resolutionLabel =
      settings.defaultResolution === '1080p'
        ? '1080p'
        : settings.defaultResolution === '480p'
          ? '480p'
          : 'HD';
    const sfxOn = audioState.sfxEnabled && audioState.sfxStyle !== 'off';
    const voiceSummary = !voiceEnabled
      ? 'Voice off'
      : hasUploadedVoice || voiceMode === 'upload'
        ? 'My voice'
        : 'AI voice';
    const captionMode = normalizeCaptionSettings(draft.captions).mode;
    const captionSummary =
      captionMode === 'smart'
        ? ' · Smart Caption'
        : captionMode === 'subtitle'
          ? ' · Subtitle'
          : '';
    const lookPref: LookPreference = draft.lookSetting ?? 'auto';
    const lookSummary =
      lookPref === '3d' ? ' - Look: 3D' : lookPref === '2d' ? ' - Look: Flat 2D' : '';
    const summaryLine = `${lengthShortValue} - ${draft.aspect} - ${resolutionLabel} - ${voiceSummary} - ${sfxOn ? 'Effects on' : 'Effects off'}${captionSummary}${lookSummary}`;

    const otherModeSavedText = isScriptMode
      ? draft.promptText.trim().length > 0
      : draft.scriptText.trim().length > 0;

    return (
      <MotionConfig reducedMotion="user">
        <div className="max-w-5xl mx-auto flex flex-col gap-4 pb-6">
          {/* 1. Header: New project + Style chip */}
          <header className="flex items-center justify-between gap-3 pt-0.5">
            <h1 className="text-[20px] sm:text-[22px] font-semibold text-[var(--jx-text)] tracking-tight truncate">
              New project
            </h1>

            <div className="inline-flex items-center gap-1 shrink-0 rounded-full bg-[var(--jx-surface)] border border-[var(--jx-border)] p-1">
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                onClick={() => setStyleSheetOpen(true)}
                className="min-h-[38px] px-3 rounded-full inline-flex items-center gap-2 text-[13px] font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Palette
                  className={`w-4 h-4 shrink-0 ${
                    selectedStyle ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                  }`}
                />
                <span className="max-w-[130px] truncate">
                  {selectedStyle ? selectedStyle.name : 'Style'}
                </span>
              </motion.button>
              {selectedStyle && (
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => setDraft({ selectedStyleId: null })}
                  aria-label="Clear selected Style"
                  className="min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </motion.button>
              )}
            </div>
          </header>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left column on desktop / Top flow on mobile */}
            <div className="lg:col-span-7 flex flex-col gap-4 min-w-0">
              {/* 2. Segmented control: Describe | Script */}
              <div
                role="tablist"
                aria-label="Video content input mode"
                className="relative grid grid-cols-2 gap-1 p-1 rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)]"
              >
                <motion.button
                  type="button"
                  role="tab"
                  id="tab-describe"
                  aria-selected={!isScriptMode}
                  aria-controls="panel-content-input"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => handleSelectInputMode('describe')}
                  className={`relative min-h-[44px] px-3 rounded-[12px] text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    !isScriptMode ? 'text-[var(--jx-text)] font-semibold' : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {!isScriptMode && (
                    <motion.span
                      layoutId="input-mode-pill"
                      transition={
                        prefersReducedMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 460, damping: 34 }
                      }
                      className="absolute inset-0 rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-accent)]/40 shadow-xs"
                      aria-hidden="true"
                    />
                  )}
                  <Lightbulb
                    className={`relative z-10 w-4 h-4 shrink-0 ${
                      !isScriptMode ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                    }`}
                  />
                  <span className="relative z-10">Describe</span>
                </motion.button>

                <motion.button
                  type="button"
                  role="tab"
                  id="tab-script"
                  aria-selected={isScriptMode}
                  aria-controls="panel-content-input"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => handleSelectInputMode('script')}
                  className={`relative min-h-[44px] px-3 rounded-[12px] text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    isScriptMode ? 'text-[var(--jx-text)] font-semibold' : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {isScriptMode && (
                    <motion.span
                      layoutId="input-mode-pill"
                      transition={
                        prefersReducedMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 460, damping: 34 }
                      }
                      className="absolute inset-0 rounded-[12px] bg-[var(--jx-surface-2)] border border-[var(--jx-accent)]/40 shadow-xs"
                      aria-hidden="true"
                    />
                  )}
                  <ScrollText
                    className={`relative z-10 w-4 h-4 shrink-0 ${
                      isScriptMode ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                    }`}
                  />
                  <span className="relative z-10">Script</span>
                </motion.button>
              </div>

              {/* 3. Input Card */}
              <section
                id="panel-content-input"
                role="tabpanel"
                aria-labelledby={isScriptMode ? 'tab-script' : 'tab-describe'}
                className={`rounded-[18px] bg-[var(--jx-surface)] border p-4 space-y-3 transition-colors duration-200 ${
                  inputError ? 'border-rose-500/70' : 'border-[var(--jx-border)]'
                }`}
              >
                <input
                  ref={voiceFileInputRef}
                  type="file"
                  accept=".mp3,.wav,.m4a,.ogg,.webm,audio/*"
                  onChange={handleVoiceFooterFileChange}
                  className="hidden"
                />

                <div className="flex items-start justify-between gap-3">
                  <p className="text-[12px] leading-relaxed text-[var(--jx-text-3)]">
                    {isScriptMode
                      ? 'Paste your narration or script. Each line becomes timed scenes.'
                      : 'Describe your idea or topic. AI writes the narrative and directs the shots.'}
                  </p>
                  {otherModeSavedText && (
                    <span className="text-[12px] text-[var(--jx-text-3)] shrink-0 whitespace-nowrap">
                      {isScriptMode ? 'Describe saved' : 'Script saved'}
                    </span>
                  )}
                </div>

                <input
                  id="proj-title"
                  type="text"
                  placeholder="Title (optional)"
                  value={draft.title}
                  onChange={(e) => setDraft({ title: e.target.value })}
                  className="w-full min-h-[40px] bg-transparent border-b border-[var(--jx-border)] pb-2 text-[14px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none"
                />

                <textarea
                  ref={textareaRef}
                  id={isScriptMode ? 'proj-input-script' : 'proj-input-describe'}
                  aria-label={isScriptMode ? 'Video script input' : 'Video idea description input'}
                  aria-invalid={Boolean(inputError)}
                  rows={isScriptMode ? 7 : 5}
                  maxLength={12000}
                  placeholder={
                    isScriptMode
                      ? 'Paste your complete video script or narration here...'
                      : 'Describe your video idea, topic, or story...'
                  }
                  value={activeInputText}
                  onChange={(e) => handleCreativeTextChange(e.target.value)}
                  className={`w-full ${
                    isScriptMode ? 'min-h-[176px]' : 'min-h-[144px]'
                  } max-h-[360px] bg-transparent text-[14px] sm:text-[15px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-relaxed resize-y focus:outline-none`}
                />

                {inputError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-[12px] text-rose-500 font-medium pt-0.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{inputError}</span>
                  </div>
                )}

                {voiceUploadError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-[12px] text-rose-400 font-medium pt-0.5"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{voiceUploadError}</span>
                  </div>
                )}

                {/* Card footer: Add my voice chip (left) + counters (right) */}
                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--jx-border)]">
                  {hasUploadedVoice ? (
                    <div className="inline-flex items-center gap-1.5 min-w-0 max-w-[70%] rounded-full bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3 pr-1 py-1">
                      <Mic className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
                      <span className="text-[12px] font-medium text-[var(--jx-text)] truncate">
                        {audioState.voiceFileName || 'My voice'}
                      </span>
                      <span className="text-[12px] font-mono tabular-nums text-[var(--jx-text-3)] shrink-0">
                        {formatVoiceDuration(audioState.voiceDurationSec)}
                      </span>
                      <button
                        type="button"
                        onClick={handleRemoveUploadedVoice}
                        aria-label="Remove uploaded voice"
                        className="min-w-[30px] min-h-[30px] rounded-full flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)] shrink-0 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      disabled={uploadingVoice}
                      onClick={() => voiceFileInputRef.current?.click()}
                      className="min-h-[38px] px-3 rounded-full bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-[12px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      {uploadingVoice ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)]" />
                      ) : (
                        <Upload className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                      )}
                      <span>{uploadingVoice ? 'Reading...' : 'Add my voice'}</span>
                    </motion.button>
                  )}

                  <span className="font-mono tabular-nums text-[12px] text-[var(--jx-text-3)] shrink-0">
                    {isScriptMode ? `${activeWordCount} words · ` : ''}
                    {activeInputText.length} / 12000
                  </span>
                </div>
              </section>

              {/* 4. Video Row: Length, Format, Quality pills */}
              <section aria-label="Video options" className="grid grid-cols-3 gap-2">
                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => {
                    setCustomSecondsDraft(
                      draft.duration === '15s' ? 15 : Math.min(180, Math.max(10, draft.customDurationSeconds || 45))
                    );
                    setActiveSheet('length');
                  }}
                  className="min-h-[44px] px-3 py-2 rounded-full bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40 flex items-center justify-between gap-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <span className="min-w-0 truncate text-[12px] text-[var(--jx-text-3)]">
                    Length{' '}
                    <span className="font-semibold text-[var(--jx-text)] tabular-nums">
                      {lengthShortValue}
                    </span>
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => setActiveSheet('format')}
                  className="min-h-[44px] px-3 py-2 rounded-full bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40 flex items-center justify-between gap-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <span className="min-w-0 truncate text-[12px] text-[var(--jx-text-3)]">
                    Format{' '}
                    <span className="font-semibold text-[var(--jx-text)] tabular-nums">
                      {draft.aspect}
                    </span>
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                  onClick={() => setActiveSheet('quality')}
                  className="min-h-[44px] px-3 py-2 rounded-full bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40 flex items-center justify-between gap-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <span className="min-w-0 truncate text-[12px] text-[var(--jx-text-3)]">
                    Quality{' '}
                    <span className="font-semibold text-[var(--jx-text)]">
                      {qualityLabel}
                    </span>
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
                </motion.button>
              </section>

              {/* 4b. Advanced: Look setting (Auto / 3D / Flat 2D) */}
              <section
                aria-label="Advanced video options"
                className="rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((v) => !v)}
                  aria-expanded={advancedOpen}
                  className="w-full min-h-[42px] px-3.5 py-2 flex items-center justify-between gap-2 text-left text-[12px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--jx-text-3)]" />
                    <span>Advanced</span>
                    {(draft.lookSetting ?? 'auto') !== 'auto' && (
                      <span className="text-[var(--jx-accent)] font-semibold">
                        · Look: {draft.lookSetting === '3d' ? '3D' : 'Flat 2D'}
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[var(--jx-text-3)] transition-transform duration-150 ${
                      advancedOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {advancedOpen && (
                  <div className="px-3.5 pb-3 pt-2 border-t border-[var(--jx-border)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[var(--jx-text)]">
                        Look
                      </span>
                      <span className="text-[11px] text-[var(--jx-text-3)]">
                        Render style preference
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]">
                      {(
                        [
                          { value: 'auto', label: 'Auto' },
                          { value: '3d', label: '3D' },
                          { value: '2d', label: 'Flat 2D' },
                        ] as const
                      ).map((opt) => {
                        const selected = (draft.lookSetting ?? 'auto') === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setDraft({ lookSetting: opt.value })}
                            aria-pressed={selected}
                            className={`min-h-[36px] px-2 rounded-lg text-[12px] font-medium transition-colors ${
                              selected
                                ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] font-semibold border border-[var(--jx-accent)]/50 shadow-xs'
                                : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            </div>

            {/* Right column on desktop / Lower flow on mobile */}
            <div className="lg:col-span-5 flex flex-col gap-4 min-w-0">
              {/* 5. Voice Card */}
              <VoiceSettingsCard
                audioState={audioState}
                voiceEnabled={voiceEnabled}
                voiceMode={voiceMode}
                availableModels={models}
                uploadingVoice={uploadingVoice}
                voiceUploadError={voiceUploadError}
                onToggleVoice={handleToggleVoice}
                onSelectVoiceMode={handleSelectVoiceMode}
                onPatchAudio={patchAudioSettings}
                onUploadVoiceFile={handleUploadMyVoiceFile}
                onRemoveVoiceFile={handleRemoveUploadedVoice}
              />

              {/* 6. Sound Effects Card */}
              <SoundEffectsCard
                audioState={audioState}
                onPatchAudio={patchAudioSettings}
              />

              {/* 7. Captions Card */}
              <CaptionsCard
                captions={draft.captions ?? DEFAULT_CAPTION_SETTINGS}
                onChange={handleCaptionsChange}
              />

              {/* Compact Skill + Model + Export Output card */}
              <section
                aria-label="Project tools and model"
                className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] divide-y divide-[var(--jx-border)]"
              >
                {/* Skill Row */}
                <div className="px-4 py-3 flex items-center justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSkillSheetOpen(true)}
                    className="flex-1 min-w-0 min-h-[38px] flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg"
                  >
                    <Sparkles
                      className={`w-4 h-4 shrink-0 ${
                        selectedSkill ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                      }`}
                    />
                    <span className="text-[13px] font-semibold text-[var(--jx-text)]">
                      Skill
                    </span>
                    <span className="text-[13px] text-[var(--jx-text-2)] truncate ml-auto">
                      {selectedSkill ? selectedSkill.name : 'None'}
                    </span>
                    {!selectedSkill && (
                      <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
                    )}
                  </button>
                  {selectedSkill && (
                    <button
                      type="button"
                      onClick={() => setDraft({ selectedSkillId: null })}
                      aria-label="Clear selected Skill"
                      className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Model Row */}
                <div className="px-4 py-3 flex items-center justify-between gap-2.5">
                  <span className="text-[13px] font-semibold text-[var(--jx-text)] shrink-0">
                    Model
                  </span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    {eligibleModels.length > 0 ? (
                      <div className="relative min-w-0 max-w-[180px] sm:max-w-[220px]">
                        <select
                          aria-label="Select Gemini Model"
                          value={activeModel}
                          onChange={(e) => updateSettings({ selectedModel: e.target.value })}
                          className="w-full min-h-[38px] appearance-none rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3 pr-7 font-mono text-[12px] text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          {eligibleModels.map((model) => (
                            <option key={model.id} value={model.id}>
                              {model.id}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-3.5 h-3.5 text-[var(--jx-text-3)] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                    ) : (
                      <Link
                        href="/settings"
                        className="min-h-[38px] px-3 rounded-xl bg-[var(--jx-surface-2)] text-[12px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-[var(--jx-text-2)]" />
                        <span>{hasApiKey ? 'Load models' : 'Add API key'}</span>
                      </Link>
                    )}
                    {hasApiKey && (
                      <button
                        type="button"
                        onClick={handleRefreshModels}
                        disabled={modelsLoading}
                        aria-label="Refresh available Gemini models"
                        className="min-h-[38px] min-w-[38px] rounded-xl bg-[var(--jx-surface-2)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0 disabled:opacity-50 transition-colors"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Export output & Save draft */}
                <div className="px-4 py-3 flex items-center justify-between gap-2 text-[12px]">
                  <div className="inline-flex items-center gap-2 text-[var(--jx-text-3)]">
                    <span className="font-mono tabular-nums text-[var(--jx-text-2)]">
                      {settings.defaultResolution} · {settings.defaultFps} fps
                    </span>
                    <Link
                      href="/settings"
                      className="text-[var(--jx-accent)] font-medium hover:underline"
                    >
                      Settings
                    </Link>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveDraft}
                    disabled={savingDraft || autosaving}
                    className="min-h-[32px] px-2 rounded-lg text-[12px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {autosaving ? 'Saving...' : savingDraft ? 'Saving...' : 'Save draft'}
                    </span>
                  </button>
                </div>
              </section>

              {(draft.polishedInputText || draft.skillNameSnapshot || draft.skillBrief) && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setSkillDetailsOpen(true)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                    <span>View Skill details</span>
                  </button>
                </div>
              )}

              {hiddenUnavailableCount > 0 && (
                <p className="px-1 text-[12px] text-[var(--jx-text-3)]">
                  {hiddenUnavailableCount} model{hiddenUnavailableCount === 1 ? '' : 's'} hidden (not available for your key)
                </p>
              )}
            </div>
          </div>

          {/* 8. Sticky Bottom CTA Bar */}
          <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4 z-20 pt-1">
            <div className="rounded-[18px] bg-[var(--jx-surface)]/95 backdrop-blur-md border border-[var(--jx-border)] px-3.5 py-3 shadow-xl space-y-2">
              <div className="text-center text-[12px] text-[var(--jx-text-2)] truncate tabular-nums">
                {!hasApiKey ? (
                  <Link href="/settings" className="hover:underline text-[var(--jx-accent)] font-medium">
                    Add your Gemini API key in Settings to create a video
                  </Link>
                ) : (
                  <span>
                    {summaryLine} · {estimatedGenerationLabel}
                  </span>
                )}
              </div>

              <motion.button
                type="button"
                whileTap={prefersReducedMotion || isGenerating || !hasApiKey ? undefined : { scale: 0.97 }}
                disabled={isGenerating || !hasApiKey}
                onClick={() => {
                  void handleGenerate();
                }}
                className={`w-full min-h-[48px] rounded-[14px] jexra-gradient font-semibold text-[14px] flex items-center justify-center gap-2 transition-opacity duration-200 disabled:opacity-50 disabled:cursor-not-allowed ${
                  !hasCreativeInput && hasApiKey && !isGenerating ? 'opacity-90' : ''
                }`}
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Creating video...</span>
                  </>
                ) : (
                  <span>Create video</span>
                )}
              </motion.button>
            </div>
          </div>

          {/* Video Option Bottom Sheets */}
          <BottomSheet
            open={activeSheet === 'length'}
            title="Video length"
            subtitle="Target runtime for your video"
            onClose={() => setActiveSheet(null)}
          >
            <div className="space-y-2">
              {LENGTH_OPTIONS.map((opt) => {
                const selected = activeLengthKey === opt.key;
                return (
                  <motion.button
                    key={opt.key}
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() => selectLengthOption(opt.key)}
                    className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors ${
                      selected
                        ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/60'
                        : 'bg-transparent border-[var(--jx-border)] hover:bg-[var(--jx-surface-2)]/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium text-[var(--jx-text)]">{opt.label}</p>
                      <p className="text-[12px] text-[var(--jx-text-3)]">{opt.subtitle}</p>
                    </div>
                    {selected && <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />}
                  </motion.button>
                );
              })}

              {activeLengthKey === 'custom' && (
                <div className="pt-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={10}
                      max={180}
                      aria-label="Custom length in seconds"
                      value={customSecondsDraft}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        setCustomSecondsDraft(Number.isFinite(raw) ? raw : 45);
                      }}
                      onBlur={() => {
                        const clamped = Math.min(180, Math.max(10, Math.round(customSecondsDraft || 45)));
                        setCustomSecondsDraft(clamped);
                        setDraft({ duration: 'custom', customDurationSeconds: clamped });
                      }}
                      className="w-24 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[14px] font-mono tabular-nums text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    />
                    <span className="text-[13px] text-[var(--jx-text-3)]">sec (10-180)</span>
                  </div>
                  <motion.button
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() => {
                      const clamped = Math.min(180, Math.max(10, Math.round(customSecondsDraft || 45)));
                      setCustomSecondsDraft(clamped);
                      setDraft({ duration: 'custom', customDurationSeconds: clamped });
                      setActiveSheet(null);
                    }}
                    className="min-h-[44px] px-4 rounded-xl jexra-gradient text-[13px] font-semibold"
                  >
                    Done
                  </motion.button>
                </div>
              )}
            </div>
          </BottomSheet>

          <BottomSheet
            open={activeSheet === 'format'}
            title="Video format"
            subtitle="Aspect ratio for your canvas"
            onClose={() => setActiveSheet(null)}
          >
            <div className="space-y-2">
              {ASPECT_OPTIONS.map((opt) => {
                const selected = draft.aspect === opt.value;
                const Icon = opt.Icon;
                return (
                  <motion.button
                    key={opt.value}
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() => {
                      handleAspectChange(opt.value);
                      setActiveSheet(null);
                    }}
                    className={`w-full min-h-[54px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors ${
                      selected
                        ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/60'
                        : 'bg-transparent border-[var(--jx-border)] hover:bg-[var(--jx-surface-2)]/60'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-[var(--jx-surface-2)] flex items-center justify-center shrink-0 text-[var(--jx-accent)]">
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[14px] font-semibold text-[var(--jx-text)] tabular-nums">
                          {opt.label}
                        </p>
                        <p className="text-[12px] text-[var(--jx-text-3)]">{opt.subtitle}</p>
                      </div>
                    </div>
                    {selected && <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />}
                  </motion.button>
                );
              })}
            </div>
          </BottomSheet>

          <BottomSheet
            open={activeSheet === 'quality'}
            title="Generation quality"
            subtitle="Speed versus AI self-review"
            onClose={() => setActiveSheet(null)}
          >
            <div className="space-y-2">
              {(
                [
                  {
                    value: 'fast',
                    title: 'Fast',
                    desc: 'Faster generation with lower token usage',
                  },
                  {
                    value: 'best',
                    title: 'Best',
                    desc: 'Checks its own work and uses more tokens',
                  },
                ] as const
              ).map((opt) => {
                const selected = currentQuality === opt.value;
                return (
                  <motion.button
                    key={opt.value}
                    type="button"
                    whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                    onClick={() => {
                      updateSettings({ quality: opt.value });
                      setActiveSheet(null);
                    }}
                    className={`w-full min-h-[56px] px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors ${
                      selected
                        ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/60'
                        : 'bg-transparent border-[var(--jx-border)] hover:bg-[var(--jx-surface-2)]/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-[var(--jx-text)]">{opt.title}</p>
                      <p className="text-[12px] text-[var(--jx-text-3)]">{opt.desc}</p>
                    </div>
                    {selected && <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />}
                  </motion.button>
                );
              })}
            </div>
          </BottomSheet>

          {/* Lazy-loaded Skill & Style Sheets */}
          {skillSheetOpen && (
            <SkillSheet
              open={skillSheetOpen}
              selectedSkillId={draft.selectedSkillId ?? null}
              onSelectSkill={(id) => {
                setDraft({ selectedSkillId: id });
              }}
              onUploadSkill={() => {
                setSkillSheetOpen(false);
                setReplaceTargetSkill(null);
                setSkillUploadOpen(true);
              }}
              onReplaceSkillFile={(skill) => {
                setSkillSheetOpen(false);
                setReplaceTargetSkill(skill);
                setSkillUploadOpen(true);
              }}
              onClose={() => setSkillSheetOpen(false)}
            />
          )}

          {styleSheetOpen && (
            <StyleSheet
              open={styleSheetOpen}
              selectedStyleId={selectedStyle ? selectedStyle.id : null}
              onSelectStyle={(id) => {
                setDraft({ selectedStyleId: id });
              }}
              onClose={() => setStyleSheetOpen(false)}
            />
          )}

          {skillUploadOpen && (
            <SkillUploadSheet
              key={replaceTargetSkill?.id ?? 'new'}
              open={skillUploadOpen}
              replaceSkill={replaceTargetSkill}
              onSaved={(saved) => {
                setDraft({ selectedSkillId: saved.id });
              }}
              onClose={() => {
                setSkillUploadOpen(false);
                setReplaceTargetSkill(null);
              }}
            />
          )}

          {skillDetailsOpen && (
            <SkillProjectDetailsModal
              open={skillDetailsOpen}
              projectTitle={draft.title || 'Current Project'}
              skillNameSnapshot={draft.skillNameSnapshot}
              skillContentHash={draft.skillContentHash}
              skillBrief={draft.skillBrief}
              skillPromptSnapshot={draft.skillPromptSnapshot}
              originalInputText={draft.originalInputText}
              polishedInputText={draft.polishedInputText}
              onGenerateWithoutSkill={handleGenerateWithoutSkill}
              onClose={() => setSkillDetailsOpen(false)}
            />
          )}
        </div>
      </MotionConfig>
    );
  }

  const previewAspect =
    draft.generatedVideoCode?.meta.aspect ?? draft.generatedScene?.meta.aspect ?? draft.aspect;
  const aspectRatioValue =
    previewAspect === '16:9'
      ? '16/9'
      : previewAspect === '1:1'
        ? '1/1'
        : previewAspect === '4:5'
          ? '4/5'
          : '9/16';

  return (
    <div className="flex flex-col h-screen bg-[#09090b] overflow-hidden">
      {/* [1] TOP BAR */}
      <div className="flex items-center justify-between px-4 h-12 shrink-0 border-b border-white/[0.06]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              setShowEditorPane(true);
              setGenerating(false);
            }}
            aria-label="Back to editor"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-zinc-200 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="text-sm font-medium text-zinc-300 truncate max-w-[140px]">
            {draft.title || 'Preview'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {(draft.polishedInputText || draft.skillNameSnapshot || draft.skillBrief) && (
            <button
              type="button"
              onClick={() => setSkillDetailsOpen(true)}
              aria-label="View Skill project details"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center hover:bg-white/[0.1] transition-colors"
            >
              <Sparkles className="w-4 h-4 text-[#F5C451]" />
            </button>
          )}

          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={savingDraft || autosaving}
            aria-label="Save project"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center hover:bg-white/[0.1] transition-colors disabled:opacity-60"
          >
            {autosaving ? (
              <Loader2 className="w-4 h-4 text-[#F5C451] animate-spin" />
            ) : (
              <Save className="w-4 h-4 text-[#F5C451]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            aria-label="Export MP4"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center justify-center hover:bg-white/[0.1] transition-colors"
          >
            <Download className="w-4 h-4 text-zinc-400" />
          </button>

          {draft.generatedModelUsed && (
            <span className="hidden sm:flex items-center font-mono text-[10px] text-zinc-600 bg-white/[0.04] px-2 py-1 rounded-lg">
              {draft.generatedModelUsed}
            </span>
          )}
        </div>
      </div>

      {/* Non-blocking voice fallback banner */}
      {voiceWarning && (
        <div
          role="status"
          className="shrink-0 bg-amber-500/10 border-b border-amber-500/20 px-4 py-2 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
            <p className="text-[12px] text-zinc-200 truncate">
              Voice could not be generated
              {voiceWarning.message ? ` — ${voiceWarning.message}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={retryingVoiceBanner}
              onClick={() => void handleRetryVoice(voiceWarning.retryParams)}
              className="min-h-[34px] px-3 rounded-lg bg-[#E3A63F] text-[#1A1203] text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {retryingVoiceBanner && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{retryingVoiceBanner ? 'Retrying...' : 'Retry voice'}</span>
            </button>
            <button
              type="button"
              onClick={() => setVoiceWarning(null)}
              aria-label="Dismiss voice notice"
              className="min-h-[34px] min-w-[34px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* [2] VIDEO AREA */}
      <div className="flex-1 flex items-center justify-center relative overflow-hidden bg-black min-h-0">
        <div
          className="relative"
          style={{ aspectRatio: aspectRatioValue, maxHeight: '100%', maxWidth: '100%' }}
        >
          <PreviewPlayer
            projectId={draft.id}
            sceneDoc={draft.generatedScene}
            videoCode={draft.generatedVideoCode}
            captionSettings={draft.captions}
            timeline={resolvedPreviewTimeline}
            currentTime={currentTime}
            onTimeChange={setCurrentTime}
            voiceExpectedOn={voiceEnabled}
            onRetryVoice={handlePreviewRetryVoice}
            onExportSaved={() => refreshProjectExports(draft.id)}
            exportActive={exportOpen}
            onThreeFallback={(reason) => {
              addToast({
                type: 'info',
                title: 'Used flat 2D for this video',
                message: reason,
              });
            }}
          />

          {/* AI SCAN ANIMATION OVERLAY */}
          <div
            className={`absolute inset-0 pointer-events-none transition-opacity duration-300 ${
              isAiEditing ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div className="absolute inset-0 bg-[#09090b]/40" />

            <div
              className="absolute left-0 right-0 h-[2px] transition-none"
              style={{ top: `${aiEditScanY}%` }}
            >
              <div className="w-full h-[2px] bg-gradient-to-r from-transparent via-[#F5C451] to-transparent" />
              <div className="w-full h-8 bg-gradient-to-b from-[#F5C451]/20 to-transparent -mt-4" />
            </div>

            {aiEditScanY < 90 && (
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="bg-[#09090b]/80 backdrop-blur-sm border border-[#F5C451]/30 rounded-2xl px-5 py-3 flex items-center gap-3">
                  <div className="w-2 h-2 rounded-full bg-[#F5C451] animate-pulse" />
                  <span className="text-sm font-medium text-zinc-200">AI is editing...</span>
                  <span className="text-xs font-mono text-zinc-500 max-w-[120px] truncate">
                    &ldquo;{aiEditPrompt}&rdquo;
                  </span>
                </div>
              </div>
            )}

            <div
              className={`absolute inset-0 bg-[#F5C451]/5 transition-opacity duration-500 ${
                aiEditScanY >= 95 ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </div>
        </div>
      </div>

      {/* [3] AI EDIT BAR */}
      <div
        className="shrink-0 border-t border-white/[0.06] bg-[#09090b]/95 backdrop-blur-md px-4 py-3"
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center gap-2 bg-[#13141a] border border-white/[0.08] rounded-2xl px-4 py-2.5">
          <Sparkles className="w-4 h-4 text-[#F5C451]/60 shrink-0" />
          <input
            type="text"
            value={aiEditPrompt}
            onChange={(e) => setAiEditPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleAiEdit();
              }
            }}
            placeholder="Tell AI what to change... (e.g. make text bigger, change background to red)"
            disabled={isAiEditing}
            className="flex-1 bg-transparent text-sm text-zinc-200 placeholder-zinc-600 outline-none min-w-0 disabled:opacity-50"
          />
          <button
            type="button"
            onClick={handleAiEdit}
            disabled={!aiEditPrompt.trim() || isAiEditing}
            aria-label="Apply AI edit"
            className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-150 disabled:opacity-30 disabled:cursor-not-allowed enabled:bg-[#F5C451]/10 enabled:border enabled:border-[#F5C451]/30 enabled:hover:bg-[#F5C451]/20"
          >
            {isAiEditing ? (
              <Loader2 className="w-4 h-4 text-[#F5C451] animate-spin" />
            ) : (
              <ArrowRight className="w-4 h-4 text-[#F5C451]" />
            )}
          </button>
        </div>

        {!isAiEditing && (
          <p className="text-[11px] text-zinc-700 text-center mt-2">
            AI will only change what you ask — nothing else
          </p>
        )}
      </div>

      {/* [4] EXPORT MODAL */}
      <ExportModal
        open={exportOpen}
        projectId={draft.id}
        sceneDoc={draft.generatedScene}
        videoCode={draft.generatedVideoCode}
        captionSettings={draft.captions}
        timeline={resolvedPreviewTimeline}
        voiceExpectedOn={voiceEnabled}
        onRetryVoice={handlePreviewRetryVoice}
        onClose={() => setExportOpen(false)}
        onExportSaved={() => refreshProjectExports(draft.id)}
      />

      {skillDetailsOpen && (
        <SkillProjectDetailsModal
          open={skillDetailsOpen}
          projectTitle={draft.title || 'Current Project'}
          skillNameSnapshot={draft.skillNameSnapshot}
          skillContentHash={draft.skillContentHash}
          skillBrief={draft.skillBrief}
          skillPromptSnapshot={draft.skillPromptSnapshot}
          originalInputText={draft.originalInputText}
          polishedInputText={draft.polishedInputText}
          onGenerateWithoutSkill={handleGenerateWithoutSkill}
          onClose={() => setSkillDetailsOpen(false)}
        />
      )}
    </div>
  );
}
