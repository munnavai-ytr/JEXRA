'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Lightbulb,
  Loader2,
  Monitor,
  Palette,
  Paperclip,
  RectangleVertical,
  RefreshCw,
  RotateCcw,
  Save,
  ScrollText,
  Smartphone,
  Sparkles,
  Square,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  AspectRatio,
  ContentInputMode,
  ExportedVideoRecord,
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
  formatGeneratorError,
  generateBasicFallbackProject,
  generateVideoProject,
  GenerationProgress,
  GeneratorErrorActionInfo,
} from '@/services/videoGenerator';
import {
  deleteExportedVideo,
  loadEncryptedApiKey,
  loadExportedVideoBlob,
  loadExportsForProject,
  loadGenerationCheckpoint,
  loadLatestGenerationCheckpoint,
  loadUploadedImageBlob,
  saveGenerationCheckpoint,
  saveProjectThumbnail,
  saveUploadedImageBlob,
  createIndexedDbCheckpointStore,
} from '@/lib/cryptoVault';
import {
  clearActiveCheckpointRef,
  type GenerationCheckpoint,
  type GenerationStageId,
  loadActiveCheckpointRef,
  PIPELINE_STAGE_ORDER,
  saveActiveCheckpointRef,
  validateCheckpointCompatibility,
} from '@/lib/codeVideo/checkpoint';
import { saveProjectWithLocalMirror } from '@/services/supabase';
import { renderSceneThumbnailDataUrl } from '@/src/lib/renderer';
import { useAppStore } from '@/store/useAppStore';
import { PreviewPlayer } from '@/components/preview/PreviewPlayer';
import { ExportModal } from '@/components/preview/ExportModal';
import { ProjectSettingsList, ProjectSettingRow } from './ProjectSettingsList';
import { AudioControlsPanel } from '@/components/audio/AudioControlsPanel';
import {
  getAudioKeyForProject,
  hasPlayableProjectVoice,
  loadProjectAudioSettings,
  migrateDraftAudioToProject,
  resolveAiVoiceEnabled,
  subscribeProjectAudioChanges,
} from '@/lib/audio/audioStore';
import { runAutoVoiceForProject } from '@/lib/audio/autoVoice';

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
  Icon: typeof Smartphone;
}[] = [
  { value: '9:16', label: '9:16', Icon: Smartphone },
  { value: '16:9', label: '16:9', Icon: Monitor },
  { value: '1:1', label: '1:1', Icon: Square },
  { value: '4:5', label: '4:5', Icon: RectangleVertical },
];

type LengthOptionKey = 'auto' | '30s' | '1m' | '2m' | 'custom';

const LENGTH_OPTIONS: { key: LengthOptionKey; label: string }[] = [
  { key: 'auto', label: 'Auto' },
  { key: '30s', label: '30s' },
  { key: '1m', label: '1 min' },
  { key: '2m', label: '2 min' },
  { key: 'custom', label: 'Custom' },
];

const MAX_TEXT_BYTES = 200 * 1024; // 200 KB
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB

const GENERATION_CHECKLIST_STEPS = [
  { id: 'understand', label: 'Understanding your idea' },
  { id: 'plan', label: 'Planning the shots' },
  { id: 'build', label: 'Building scenes' },
  { id: 'polish', label: 'Polishing' },
] as const;

export function NewProjectView() {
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

  const fileInputRef = useRef<HTMLInputElement>(null);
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
  const [indexedDbPreviewUrl, setIndexedDbPreviewUrl] = useState('');

  // UI-only disclosure & screen state
  const [generating, setGenerating] = useState(false);
  const [makingBasicVersion, setMakingBasicVersion] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [inputError, setInputError] = useState('');
  const [customLengthOpen, setCustomLengthOpen] = useState(
    draft.duration === '15s' ||
      (draft.duration === 'custom' && draft.customDurationSeconds !== 120)
  );
  const [genElapsedSec, setGenElapsedSec] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const submitLockRef = useRef(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [audioEditorOpen, setAudioEditorOpen] = useState(false);
  const [audioModalOpen, setAudioModalOpen] = useState(false);
  const [hasProjectAudio, setHasProjectAudio] = useState(false);
  const [hasVoiceAndSfx, setHasVoiceAndSfx] = useState(false);
  const [projectAiVoiceEnabled, setProjectAiVoiceEnabled] = useState(
    settings.autoVoiceOnCreate !== false
  );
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

  const activeAudioKey = useMemo(() => getAudioKeyForProject(draft.id), [draft.id]);

  useEffect(() => {
    let active = true;
    const syncAudioBadge = () => {
      void loadProjectAudioSettings(activeAudioKey).then((cfg) => {
        if (!active) return;
        const globalAuto = useAppStore.getState().settings.autoVoiceOnCreate !== false;
        setProjectAiVoiceEnabled(resolveAiVoiceEnabled(cfg, globalAuto));
        const hasV = hasPlayableProjectVoice(cfg, globalAuto);
        const hasS = cfg.sfxEnabled && cfg.sfxStyle !== 'off';
        setHasProjectAudio(hasV || hasS);
        setHasVoiceAndSfx(hasV && hasS);
      });
    };
    syncAudioBadge();
    const unsub = subscribeProjectAudioChanges((k) => {
      if (k === activeAudioKey) syncAudioBadge();
    });
    return () => {
      active = false;
      unsub();
    };
  }, [activeAudioKey, settings.autoVoiceOnCreate]);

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
          skillId: chosenSkill?.id ?? null,
          skillContentHash: chosenSkill?.contentHash ?? null,
          styleId: chosenStyle?.id ?? null,
          uploadedImageId: curDraft.uploadedImageId || null,
          projectId: curDraft.id,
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

  // Load image blob preview from IndexedDB when reopening a project with uploadedImageId
  useEffect(() => {
    if (!draft.uploadedImageId || draft.uploadedImageDataUrl) return;
    let active = true;
    let objUrl = '';

    loadUploadedImageBlob(draft.uploadedImageId).then((res) => {
      if (!active || !res?.blob) return;
      objUrl = URL.createObjectURL(res.blob);
      setIndexedDbPreviewUrl(objUrl);
    });

    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [draft.uploadedImageId, draft.uploadedImageDataUrl]);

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
        modelUsed: string | null;
        status: 'draft' | 'ready';
        skillId: string | null;
        skillNameSnapshot: string | undefined;
        skillContentHash: string | undefined;
        skillBrief: ProjectSkillBriefSummary | undefined;
        skillPromptSnapshot: string | undefined;
        originalInputText: string | undefined;
        polishedInputText: string | undefined;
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

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const currentMode = toContentInputMode(useAppStore.getState().draft.mode);
    const isImage = file.type.startsWith('image/');
    const isText =
      file.type.startsWith('text/') || /\.(txt|md|srt|vtt)$/i.test(file.name);

    if (!isImage && !isText) {
      addToast({
        type: 'error',
        title: 'Unsupported file type',
        message: 'Upload a .txt, .md, .srt file or a PNG/JPG/WebP image.',
      });
      return;
    }

    if (isText) {
      if (file.size > MAX_TEXT_BYTES) {
        addToast({
          type: 'error',
          title: 'Text file too large',
          message: 'Please keep text files under 200 KB.',
        });
        return;
      }
      const content = (await file.text()).slice(0, 12000);
      setInputError('');
      setDraft({
        mode: toProjectMode(currentMode),
        ...(currentMode === 'script' ? { scriptText: content } : { promptText: content }),
        uploadedFileName: file.name,
        uploadedFileType: 'text',
        uploadedImageId: '',
        uploadedTextContent: '',
        uploadedImageDataUrl: '',
        title: draft.title || file.name.replace(/\.[^.]+$/, ''),
      });
      addToast({
        type: 'success',
        title: `Loaded ${file.name}`,
        message: `Added text to ${currentMode === 'script' ? 'Script' : 'Describe'} mode.`,
      });
    } else {
      if (file.size > MAX_IMAGE_BYTES) {
        addToast({
          type: 'error',
          title: 'Image too large',
          message: 'Please keep reference images under 4 MB.',
        });
        return;
      }
      const imageId = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await saveUploadedImageBlob(imageId, file, file.name);
      const previewUrl = URL.createObjectURL(file);
      setIndexedDbPreviewUrl(previewUrl);
      setDraft({
        mode: toProjectMode(currentMode),
        uploadedFileName: file.name,
        uploadedFileType: 'image',
        uploadedImageId: imageId,
        uploadedImageDataUrl: '',
        uploadedTextContent: '',
        title: draft.title || file.name.replace(/\.[^.]+$/, ''),
      });
      setUploadOpen(true);
      addToast({
        type: 'success',
        title: `Saved ${file.name} locally`,
        message: `Attached as reference in ${currentMode === 'script' ? 'Script' : 'Describe'} mode.`,
      });
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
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
    }) => {
      async function executeRetry(): Promise<void> {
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

        if (res.status === 'generated' || res.status === 'reused_cache') {
          addToast({
            type: 'success',
            title: 'Voice added',
            message:
              res.status === 'reused_cache'
                ? 'Voice loaded from cache.'
                : 'AI voice attached to video.',
          });
        } else if (res.status === 'error') {
          addToast({
            type: 'warning',
            durationMs: 9000,
            title: res.isQuotaError
              ? 'Could not generate voice (Quota limit)'
              : 'Could not generate voice',
            message: res.errorMessage,
            actionLabel: 'Retry voice',
            onAction: () => {
              void executeRetry();
            },
          });
        }
      }

      await executeRetry();
    },
    [addToast]
  );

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
    const willAttemptAutoVoice = initialAiVoiceOn && !hasInitialUploadVoice;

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
          skillId: chosenSkill?.id ?? null,
          skillContentHash: chosenSkill?.contentHash ?? null,
          styleId: chosenStyle?.id ?? null,
          uploadedImageId: latestDraft.uploadedImageId || null,
          projectId: latestDraft.id,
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
    setTechDetailsOpen(false);
    setChangeModelOpen(false);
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
            skill: chosenSkill ? { skill: chosenSkill } : null,
            styleCard: chosenStyle,
            signal: controller.signal,
            projectId: latestProjectId,
            checkpointStore,
            resumeCheckpoint: resumableCheckpoint,
            forceRestart: !resumableCheckpoint,
            modelSwitched: Boolean(opts?.overrideModel?.trim()),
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
            },
            onProgress: (p) => {
              const reserveVoicePct = willAttemptAutoVoice ? 95 : 99;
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
          setGenProgress((prev) => ({
            ...prev,
            stage: prev.stage === 'idle' || prev.stage === 'error' ? 'plan' : prev.stage,
            checkpointStage: activeCheckpointRef.current?.currentStage ?? prev.checkpointStage,
            stageLabel: 'Resuming...',
            message: `AI took a brief pause — resuming automatically (attempt ${autoRecoveryAttempts} of ${maxAutoRecoveries})...`,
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

      setDraft({
        title: resolvedProjectTitle,
        generatedVideoCode: videoCode ?? null,
        generatedScene: sceneDoc ?? null,
        generatedNarrations,
        generatedModelUsed: modelUsed,
        ...provenancePatch,
      });

      // Update project row to status "ready" BEFORE voice attachment so finalProjectId & draft migration are settled
      if (user) {
        try {
          const readySave = await persistProjectToSupabase({
            title: resolvedProjectTitle,
            generatedVideoCode: videoCode ?? null,
            generatedScene: sceneDoc ?? null,
            generatedNarrations,
            modelUsed,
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
            message: err instanceof Error ? err.message : 'Supabase save error',
          });
        }
      }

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
        resolveAiVoiceEnabled(finalAudioCfg, finalAutoVoiceGlobal) && !hasFinalUploadVoice;
      if (willRunAutoVoice) {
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

        const voiceResult = await runAutoVoiceForProject({
          projectId: finalProjectId,
          mode: activeMode,
          scriptText: latestDraft.scriptText,
          describeNarrations: voiceNarrations,
          availableModels: useAppStore.getState().models,
          autoVoiceOnCreate: finalAutoVoiceGlobal,
          signal: controller.signal,
          onStatus: (voiceMsg) => {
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

        if (voiceResult.status === 'skipped_empty') {
          addToast({
            type: 'info',
            title: 'No narration text for voice',
            message: 'Narration text is empty, so video was created without voice.',
          });
        } else if (voiceResult.status === 'error' || voiceResult.status === 'cancelled') {
          addToast({
            type: 'warning',
            durationMs: 9000,
            title:
              voiceResult.status === 'cancelled'
                ? 'Voice generation cancelled'
                : voiceResult.isQuotaError
                  ? 'Could not generate voice (Quota limit)'
                  : 'Could not generate voice',
            message:
              voiceResult.status === 'cancelled'
                ? 'Video is ready; you can generate the voice again from Preview.'
                : voiceResult.errorMessage,
            actionLabel: 'Retry voice',
            onAction: () => {
              void handleRetryVoice({
                projectId: finalProjectId,
                mode: activeMode,
                scriptText: latestDraft.scriptText,
                describeNarrations: voiceNarrations,
              });
            },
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
      addToast({ type: 'error', title: 'Generation failed', message: friendly });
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

  const imagePreviewSrc = draft.uploadedImageDataUrl || indexedDbPreviewUrl;

  const activeChecklistStep = useMemo(() => {
    if (genProgress.checkpointStage) {
      const idx = PIPELINE_STAGE_ORDER.indexOf(genProgress.checkpointStage);
      if (idx >= 0) return idx;
    }
    const pct = genProgress.percent ?? 0;
    if (pct >= 90) return 3;
    if (pct >= 24) return 2;
    if (pct >= 8) return 1;
    return 0;
  }, [genProgress.checkpointStage, genProgress.percent]);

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
    if (customLengthOpen) return 'custom';
    if (draft.duration === 'auto') return 'auto';
    if (draft.duration === '30s') return '30s';
    if (draft.duration === '60s') return '1m';
    if (draft.duration === 'custom' && draft.customDurationSeconds === 120) return '2m';
    return 'custom';
  }, [customLengthOpen, draft.duration, draft.customDurationSeconds]);

  const selectLengthOption = (key: LengthOptionKey) => {
    if (key === 'auto') {
      setCustomLengthOpen(false);
      setDraft({ duration: 'auto' });
    } else if (key === '30s') {
      setCustomLengthOpen(false);
      setDraft({ duration: '30s' });
    } else if (key === '1m') {
      setCustomLengthOpen(false);
      setDraft({ duration: '60s' });
    } else if (key === '2m') {
      setCustomLengthOpen(false);
      setDraft({ duration: 'custom', customDurationSeconds: 120 });
    } else {
      setCustomLengthOpen(true);
      const nextVal =
        draft.duration === '15s'
          ? 15
          : Math.min(180, Math.max(10, draft.customDurationSeconds || 45));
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

    return (
      <div className="fixed inset-0 z-50 bg-[var(--jx-page)] text-[var(--jx-text)] flex flex-col items-center justify-center p-6 gap-7">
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

        {/* Vertical checklist */}
        <div className="w-full max-w-xs space-y-2.5" aria-label="Generation progress">
          {GENERATION_CHECKLIST_STEPS.map((step, idx) => {
            const savedStatus = activeCheckpoint?.stages[step.id]?.status;
            const completedInProgress = Boolean(
              genProgress.completedStages?.includes(step.id)
            );
            const done =
              genProgress.stage === 'voice' ||
              savedStatus === 'COMPLETED' ||
              completedInProgress ||
              (!isErrorStage && (pct >= 100 || activeChecklistStep > idx));
            const active =
              genProgress.stage !== 'voice' &&
              !isErrorStage &&
              !done &&
              pct < 100 &&
              activeChecklistStep === idx;
            const label =
              idx === 0 && generatingWithSkill
                ? done
                  ? 'Applied Skill & understanding brief'
                  : pct < 3
                    ? 'Reading your Skill'
                    : pct < 4
                      ? 'Applying your Skill'
                      : 'Applied Skill & understanding brief'
                : step.label;
            return (
              <div
                key={step.id}
                className="flex items-center gap-3 text-sm transition-colors duration-150 ease-out"
              >
                <span className="w-5 h-5 flex items-center justify-center shrink-0">
                  {done ? (
                    <Check className="w-4 h-4 text-[var(--jx-accent)]" />
                  ) : active ? (
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--jx-accent)] animate-pulse" />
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
            );
          })}
          {(projectAiVoiceEnabled || genProgress.stage === 'voice') && (
            <div className="flex items-center gap-3 text-sm transition-colors duration-150 ease-out">
              <span className="w-5 h-5 flex items-center justify-center shrink-0">
                {!isErrorStage && pct >= 100 ? (
                  <Check className="w-4 h-4 text-[var(--jx-accent)]" />
                ) : !isErrorStage && genProgress.stage === 'voice' ? (
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--jx-accent)] animate-pulse" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-[var(--jx-border)]" />
                )}
              </span>
              <span
                className={
                  genProgress.stage === 'voice' || (!isErrorStage && pct >= 100)
                    ? 'font-medium text-[var(--jx-text)]'
                    : 'text-[var(--jx-text-3)]'
                }
              >
                Generating voice
              </span>
            </div>
          )}
        </div>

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
      </div>
    );
  }

  if ((!draft.generatedVideoCode && !draft.generatedScene) || showEditorPane) {
    const settingRows: ProjectSettingRow[] = [
      {
        id: 'length',
        label: 'Length',
        control: (
          <div className="inline-flex flex-wrap items-center gap-1">
            {LENGTH_OPTIONS.map((opt) => {
              const active = activeLengthKey === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => selectLengthOption(opt.key)}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs transition-colors duration-150 ease-out ${
                    active
                      ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] font-medium'
                      : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        ),
        extra:
          activeLengthKey === 'custom' ? (
            <div className="flex items-center justify-end gap-2 pt-0.5">
              <input
                type="number"
                min={10}
                max={180}
                aria-label="Custom length in seconds"
                value={draft.duration === '15s' ? 15 : draft.customDurationSeconds}
                onChange={(e) => {
                  const raw = Number(e.target.value);
                  setDraft({
                    duration: 'custom',
                    customDurationSeconds: Number.isFinite(raw) ? raw : 45,
                  });
                }}
                onBlur={() => {
                  const cur =
                    draft.duration === '15s' ? 15 : draft.customDurationSeconds;
                  const clamped = Math.min(180, Math.max(10, Math.round(cur || 45)));
                  if (clamped !== draft.customDurationSeconds || draft.duration === '15s') {
                    setDraft({ duration: 'custom', customDurationSeconds: clamped });
                  }
                }}
                className="w-20 min-h-[38px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-mono text-[var(--jx-text)] focus:outline-none"
              />
              <span className="text-xs text-[var(--jx-text-3)]">sec (10–180)</span>
            </div>
          ) : undefined,
      },
      {
        id: 'format',
        label: 'Format',
        control: (
          <div className="inline-flex flex-wrap items-center gap-1">
            {ASPECT_OPTIONS.map((opt) => {
              const active = draft.aspect === opt.value;
              const Icon = opt.Icon;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleAspectChange(opt.value)}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs inline-flex items-center gap-1.5 transition-colors duration-150 ease-out ${
                    active
                      ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] font-medium'
                      : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        ),
      },
      {
        id: 'quality',
        label: 'Quality',
        control: (
          <div
            className="inline-flex items-center gap-1"
            role="radiogroup"
            aria-label="Generation quality"
          >
            {(['fast', 'best'] as const).map((q) => {
              const currentQuality =
                settings.quality ?? (settings.reviewWithAi ? 'best' : 'fast');
              const active = currentQuality === q;
              return (
                <button
                  key={q}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => updateSettings({ quality: q })}
                  className={`min-h-[36px] px-3 rounded-lg text-xs transition-colors duration-150 ease-out ${
                    active
                      ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] font-medium'
                      : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  {q === 'fast' ? 'Fast' : 'Best'}
                </button>
              );
            })}
          </div>
        ),
        extra: (
          <p className="text-[11px] text-[var(--jx-text-3)] text-right">
            Best checks its own work and uses more tokens
          </p>
        ),
      },
      {
        id: 'resolution',
        label: 'Export output',
        control: (
          <div className="inline-flex items-center gap-2.5 text-xs">
            <span className="font-mono text-[var(--jx-text)]">
              {settings.defaultResolution} · {settings.defaultFps} fps
            </span>
            <Link
              href="/settings"
              className="min-h-[36px] inline-flex items-center text-[var(--jx-accent)] font-medium hover:underline"
            >
              Settings
            </Link>
          </div>
        ),
      },
    ];

    const otherModeSavedText = isScriptMode
      ? draft.promptText.trim().length > 0
      : draft.scriptText.trim().length > 0;

    return (
      <div className="max-w-5xl mx-auto flex flex-col gap-5 pb-12">
        {/* Flat Model Bar */}
        <section
          aria-label="Model Select Bar"
          className="rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-2 flex items-center justify-between gap-2.5"
        >
          <span className="text-xs font-medium text-[var(--jx-text-2)] shrink-0">
            Model
          </span>

          <div className="flex items-center gap-1.5 min-w-0">
            {eligibleModels.length > 0 ? (
              <div className="relative min-w-0 max-w-[190px] sm:max-w-[260px]">
                <select
                  aria-label="Select Gemini Model"
                  value={activeModel}
                  onChange={(e) => updateSettings({ selectedModel: e.target.value })}
                  className="w-full min-h-[38px] appearance-none rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3 pr-7 font-mono text-xs text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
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
                className="min-h-[38px] px-3 rounded-lg bg-[var(--jx-surface-2)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 whitespace-nowrap"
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
                className="min-h-[38px] min-w-[38px] rounded-lg bg-[var(--jx-surface-2)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0 disabled:opacity-50 transition-colors duration-150 ease-out"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </section>

        {hiddenUnavailableCount > 0 && (
          <p className="-mt-3 px-1 text-[11px] text-[var(--jx-text-3)]">
            {hiddenUnavailableCount} model{hiddenUnavailableCount === 1 ? '' : 's'} hidden (not available for your key)
          </p>
        )}

        {/* 1. New Project Header */}
        <header className="space-y-1 pt-0.5">
          <p className="text-xs font-medium text-[var(--jx-text-3)]">New project</p>
          <h1 className="text-xl sm:text-2xl font-semibold text-[var(--jx-text)] tracking-tight">
            Create your motion video
          </h1>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left / Primary Creation Flow */}
          <div className="lg:col-span-7 flex flex-col gap-4 min-w-0">
            {/* 2. Skill & Style Selection Chips */}
            <section aria-label="Skill and Style Selection" className="space-y-2">
              <div className="grid grid-cols-2 gap-2.5">
                {/* Skill Chip */}
                <div
                  className={`rounded-[16px] bg-[var(--jx-surface)] border transition-colors duration-150 ease-out flex items-center gap-1 pr-1 min-w-0 ${
                    selectedSkill
                      ? 'border-[var(--jx-accent)]/45'
                      : 'border-[var(--jx-border)] hover:border-[var(--jx-text-3)]/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSkillSheetOpen(true)}
                    className="flex-1 min-w-0 min-h-[58px] px-3 py-2.5 rounded-[16px] flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <span
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-150 ${
                        selectedSkill
                          ? 'bg-[var(--jx-accent)]/15 text-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-3)]'
                      }`}
                    >
                      <Sparkles className="w-4 h-4" />
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--jx-text-3)]">
                          Skill
                        </span>
                        {selectedSkill && (
                          <span className="text-[10px] text-[var(--jx-accent)] font-medium">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-[var(--jx-text)] truncate">
                        {selectedSkill ? selectedSkill.name : 'No Skill'}
                      </p>
                    </div>

                    {!selectedSkill && (
                      <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
                    )}
                  </button>

                  {selectedSkill && (
                    <button
                      type="button"
                      onClick={() => setDraft({ selectedSkillId: null })}
                      aria-label="Clear selected Skill"
                      title="Clear Skill"
                      className="min-w-[36px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Style Chip */}
                <div
                  className={`rounded-[16px] bg-[var(--jx-surface)] border transition-colors duration-150 ease-out flex items-center gap-1 pr-1 min-w-0 ${
                    selectedStyle
                      ? 'border-[var(--jx-accent)]/45'
                      : 'border-[var(--jx-border)] hover:border-[var(--jx-text-3)]/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setStyleSheetOpen(true)}
                    className="flex-1 min-w-0 min-h-[58px] px-3 py-2.5 rounded-[16px] flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <span
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-150 ${
                        selectedStyle
                          ? 'bg-[var(--jx-accent)]/15 text-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-3)]'
                      }`}
                    >
                      <Palette className="w-4 h-4" />
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--jx-text-3)]">
                          Style
                        </span>
                        {selectedStyle && (
                          <span className="text-[10px] text-[var(--jx-accent)] font-medium">
                            Active
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-[var(--jx-text)] truncate">
                        {selectedStyle ? selectedStyle.name : 'Auto'}
                      </p>
                    </div>

                    {!selectedStyle && (
                      <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
                    )}
                  </button>

                  {selectedStyle && (
                    <button
                      type="button"
                      onClick={() => setDraft({ selectedStyleId: null })}
                      aria-label="Clear selected Style"
                      title="Auto (No Style)"
                      className="min-w-[36px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {(draft.polishedInputText || draft.skillNameSnapshot || draft.skillBrief) && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setSkillDetailsOpen(true)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <FileText className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                    <span>View Skill details</span>
                  </button>
                </div>
              )}
            </section>

            {/* 3. Input Mode Selector: [ Describe ] | [ Script ] */}
            <div
              role="tablist"
              aria-label="Video content input mode"
              className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)]"
            >
              <button
                type="button"
                role="tab"
                id="tab-describe"
                aria-selected={!isScriptMode}
                aria-controls="panel-content-input"
                onClick={() => handleSelectInputMode('describe')}
                className={`min-h-[44px] px-3 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 transition-all duration-150 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  !isScriptMode
                    ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border border-[var(--jx-accent)]/50 shadow-sm'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)] border border-transparent'
                }`}
              >
                <Lightbulb
                  className={`w-4 h-4 shrink-0 ${
                    !isScriptMode ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                  }`}
                />
                <span>Describe</span>
              </button>

              <button
                type="button"
                role="tab"
                id="tab-script"
                aria-selected={isScriptMode}
                aria-controls="panel-content-input"
                onClick={() => handleSelectInputMode('script')}
                className={`min-h-[44px] px-3 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 transition-all duration-150 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  isScriptMode
                    ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border border-[var(--jx-accent)]/50 shadow-sm'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)] border border-transparent'
                }`}
              >
                <ScrollText
                  className={`w-4 h-4 shrink-0 ${
                    isScriptMode ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                  }`}
                />
                <span>Script</span>
              </button>
            </div>

            {/* 4. Active Mode Input Card */}
            <section
              id="panel-content-input"
              role="tabpanel"
              aria-labelledby={isScriptMode ? 'tab-script' : 'tab-describe'}
              className={`rounded-[16px] bg-[var(--jx-surface)] border p-4 space-y-3 transition-colors duration-150 ${
                inputError
                  ? 'border-rose-500/70'
                  : 'border-[var(--jx-border)]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.srt,.vtt,image/png,image/jpeg,image/webp"
                onChange={handleFileUpload}
                className="hidden"
              />

              {/* Mode Helper Explanation */}
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs leading-relaxed text-[var(--jx-text-2)]">
                  {isScriptMode
                    ? 'Paste your full narration or script. AI preserves your exact meaning and turns every sentence into visual motion graphics.'
                    : 'Share your topic, idea, or story. AI writes the narrative and builds a complete motion graphics video using your selected Skill.'}
                </p>
                {otherModeSavedText && (
                  <span className="text-[11px] text-[var(--jx-text-3)] shrink-0 whitespace-nowrap">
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
                className="w-full min-h-[40px] bg-transparent border-b border-[var(--jx-border)] pb-2 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none"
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
                    : 'Describe your video idea, topic, message, or the story you want to create...'
                }
                value={activeInputText}
                onChange={(e) => handleCreativeTextChange(e.target.value)}
                className={`w-full ${
                  isScriptMode ? 'min-h-[176px]' : 'min-h-[144px]'
                } max-h-[360px] bg-transparent text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-relaxed resize-y focus:outline-none`}
              />

              {inputError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 text-xs text-rose-500 font-medium pt-0.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{inputError}</span>
                </div>
              )}

              {/* Attached reference preview if present or upload drawer opened */}
              {(draft.uploadedFileName || uploadOpen) && (
                <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
                  {!draft.uploadedFileName ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full min-h-[84px] rounded-lg border border-dashed border-[var(--jx-border)] flex flex-col items-center justify-center text-center gap-1 p-3 hover:border-[var(--jx-text-3)] transition-colors duration-150 ease-out"
                    >
                      <Upload className="w-4 h-4 text-[var(--jx-text-2)]" />
                      <span className="text-xs font-medium text-[var(--jx-text)]">
                        Choose script (.txt, .md, .srt) or reference image
                      </span>
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {draft.uploadedFileType === 'image' ? (
                            <ImageIcon className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
                          ) : (
                            <FileText className="w-4 h-4 text-[var(--jx-text-2)] shrink-0" />
                          )}
                          <span className="text-xs font-medium text-[var(--jx-text)] truncate">
                            {draft.uploadedFileName}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setIndexedDbPreviewUrl('');
                            setUploadOpen(false);
                            setDraft({
                              mode: toProjectMode(activeInputMode),
                              uploadedFileName: '',
                              uploadedFileType: null,
                              uploadedImageId: '',
                              uploadedTextContent: '',
                              uploadedImageDataUrl: '',
                            });
                          }}
                          aria-label="Remove uploaded file"
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {draft.uploadedFileType === 'image' && imagePreviewSrc && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imagePreviewSrc}
                          alt={draft.uploadedFileName}
                          referrerPolicy="no-referrer"
                          className="w-full max-h-40 object-contain rounded-lg bg-black/20"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Card footer: Add file (left) + counters (right) */}
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--jx-border)]">
                <button
                  type="button"
                  onClick={() => {
                    if (draft.uploadedFileName) {
                      setUploadOpen((v) => !v);
                    } else {
                      fileInputRef.current?.click();
                    }
                  }}
                  className="min-h-[40px] px-2 -ml-2 rounded-lg text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 transition-colors duration-150 ease-out"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>
                    {draft.uploadedFileName
                      ? 'Attached file'
                      : isScriptMode
                        ? 'Import script file'
                        : 'Add file'}
                  </span>
                </button>

                <span className="font-mono text-[11px] text-[var(--jx-text-3)]">
                  {isScriptMode ? `${activeWordCount} words · ` : ''}
                  {activeInputText.length} / 12000
                </span>
              </div>
            </section>
          </div>

          {/* Right / Settings & Create CTA */}
          <div className="lg:col-span-5 flex flex-col gap-4 min-w-0">
            {/* 5. Hairline Settings List */}
            <ProjectSettingsList rows={settingRows} />

            {/* 5b. Collapsible Bengali Audio & Voice Controls */}
            <div className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface)] overflow-hidden">
              <button
                type="button"
                onClick={() => setAudioEditorOpen((v) => !v)}
                aria-expanded={audioEditorOpen}
                className="w-full min-h-[44px] px-4 flex items-center justify-between gap-2 text-xs font-medium text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]/60 transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <Volume2 className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                  <span>Audio &amp; Voice</span>
                  {hasVoiceAndSfx ? (
                    <span className="text-[11px] font-medium text-emerald-500 truncate">
                      Voice + SFX ready
                    </span>
                  ) : (
                    hasProjectAudio && (
                      <span className="text-[11px] font-medium text-[var(--jx-text-3)] truncate">
                        Configured
                      </span>
                    )
                  )}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-[var(--jx-text-3)] transition-transform ${
                    audioEditorOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {audioEditorOpen && (
                <div className="border-t border-[var(--jx-border)] p-3 sm:p-4">
                  <AudioControlsPanel
                    projectId={draft.id}
                    defaultScriptText={isScriptMode ? draft.scriptText : ''}
                    describeNarrations={
                      draft.generatedNarrations ??
                      draft.generatedScene?.scenes.map((s) => s.narration).filter(Boolean)
                    }
                    availableModels={models}
                    totalVideoDuration={
                      draft.generatedVideoCode?.meta.totalDuration ??
                      draft.generatedScene?.meta.totalDuration ??
                      0
                    }
                    compact
                    embedded
                  />
                </div>
              )}
            </div>

            {/* 6. Create Video CTA + Estimate */}
            <div className="space-y-2.5 pt-0.5">
              <button
                type="button"
                disabled={isGenerating || !hasApiKey}
                onClick={() => {
                  void handleGenerate();
                }}
                className={`w-full min-h-[48px] rounded-xl jexra-gradient font-semibold text-sm flex items-center justify-center transition-opacity duration-150 ease-out disabled:opacity-50 disabled:cursor-not-allowed ${
                  !hasCreativeInput && hasApiKey && !isGenerating ? 'opacity-90' : ''
                }`}
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    <span>Creating video...</span>
                  </>
                ) : (
                  <span>
                    {isScriptMode ? 'Create video from script' : 'Create video'}
                  </span>
                )}
              </button>

              <p className="text-center text-xs text-[var(--jx-text-3)]">
                {!hasApiKey ? (
                  <Link href="/settings" className="hover:underline text-[var(--jx-text-2)]">
                    Add your Gemini API key in Settings to create a video
                  </Link>
                ) : (
                  estimatedGenerationLabel
                )}
              </p>

              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={savingDraft || autosaving}
                  className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-[var(--jx-text-3)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors duration-150 ease-out"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {autosaving
                      ? 'Autosaving...'
                      : savingDraft
                        ? 'Saving...'
                        : 'Save draft'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Lazy-loaded Skill Sheets */}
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
            onClick={() => setAudioModalOpen(true)}
            aria-label="Audio & Voice settings"
            className="min-h-[44px] px-3 rounded-xl bg-white/[0.06] border border-white/[0.08] flex items-center gap-1.5 hover:bg-white/[0.1] transition-colors text-xs font-medium text-zinc-200 relative"
          >
            <Volume2 className="w-4 h-4 text-[#F5C451]" />
            <span>Audio</span>
            {hasProjectAudio && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#F5C451]" aria-hidden="true" />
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
            currentTime={currentTime}
            onTimeChange={setCurrentTime}
            onExportSaved={() => refreshProjectExports(draft.id)}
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
        onClose={() => setExportOpen(false)}
        onExportSaved={() => refreshProjectExports(draft.id)}
      />

      {audioModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Audio & Voice"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setAudioModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[88vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[var(--jx-bg)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[var(--jx-text)]">
                Video Audio Settings
              </span>
              <button
                type="button"
                onClick={() => setAudioModalOpen(false)}
                aria-label="Close"
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <AudioControlsPanel
              projectId={draft.id}
              defaultScriptText={isScriptMode ? draft.scriptText : ''}
              describeNarrations={
                draft.generatedNarrations ??
                draft.generatedScene?.scenes.map((s) => s.narration).filter(Boolean)
              }
              availableModels={models}
              totalVideoDuration={
                draft.generatedVideoCode?.meta.totalDuration ??
                draft.generatedScene?.meta.totalDuration ??
                0
              }
              embedded
            />
          </div>
        </div>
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
  );
}
