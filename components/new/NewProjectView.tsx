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
  Loader2,
  Monitor,
  Paperclip,
  RectangleVertical,
  RefreshCw,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import {
  AspectRatio,
  DurationPreset,
  ExportedVideoRecord,
  ProjectSceneData,
  SkillRecord,
} from '@/lib/types';
import {
  isDurationWithinPlatformSuggestion,
  PLATFORM_SUGGESTIONS,
} from '@/lib/skills';
import {
  getDimensionsForAspect,
  SceneDocument,
  SceneItem,
} from '@/lib/sceneSchema';
import { fetchGeminiModels, filterModelsByKeyType } from '@/services/gemini';
import {
  describeGeneratorError,
  formatGeneratorError,
  generateBasicFallbackProject,
  generateVideoProject,
  GenerationProgress,
  GeneratorErrorActionInfo,
  regenerateSingleScene,
} from '@/services/videoGenerator';
import {
  deleteExportedVideo,
  loadEncryptedApiKey,
  loadExportedVideoBlob,
  loadExportsForProject,
  loadUploadedImageBlob,
  saveProjectThumbnail,
  saveUploadedImageBlob,
} from '@/lib/cryptoVault';
import { saveProjectWithLocalMirror } from '@/services/supabase';
import { renderSceneThumbnailDataUrl } from '@/src/lib/renderer';
import { useAppStore } from '@/store/useAppStore';
import { PreviewPlayer } from '@/components/preview/PreviewPlayer';
import { ExportModal } from '@/components/preview/ExportModal';
import { SceneListEditor } from '@/components/preview/SceneListEditor';
import { ProjectSettingsList, ProjectSettingRow } from './ProjectSettingsList';

const SkillSheet = dynamic(
  () => import('@/components/skills/SkillSheet').then((m) => m.SkillSheet),
  { ssr: false }
);
const SkillCreatorSheet = dynamic(
  () => import('@/components/skills/SkillCreatorSheet').then((m) => m.SkillCreatorSheet),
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
  const user = useAppStore((s) => s.user);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const models = useAppStore((s) => s.models);
  const modelsLoading = useAppStore((s) => s.modelsLoading);
  const settings = useAppStore((s) => s.settings);
  const draft = useAppStore((s) => s.draft);
  const skills = useAppStore((s) => s.skills);

  const setDraft = useAppStore((s) => s.setDraft);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setModels = useAppStore((s) => s.setModels);
  const setModelsLoading = useAppStore((s) => s.setModelsLoading);
  const setLastSaveError = useAppStore((s) => s.setLastSaveError);
  const addToast = useAppStore((s) => s.addToast);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [savingDraft, setSavingDraft] = useState(false);
  const [autosaving, setAutosaving] = useState(false);
  const [showEditorPane, setShowEditorPane] = useState(!draft.generatedScene);
  const [currentTime, setCurrentTime] = useState(0);
  const [regeneratingIndex, setRegeneratingIndex] = useState<number | null>(null);
  const [projectExports, setProjectExports] = useState<ExportedVideoRecord[]>([]);

  const [genProgress, setGenProgress] = useState<GenerationProgress>({
    stage: 'idle',
    message: '',
    percent: 0,
  });
  const [genError, setGenError] = useState('');
  const [genErrorInfo, setGenErrorInfo] = useState<GeneratorErrorActionInfo | null>(null);
  const [testingKeyInline, setTestingKeyInline] = useState(false);
  const [indexedDbPreviewUrl, setIndexedDbPreviewUrl] = useState('');

  // UI-only disclosure & screen state
  const [generating, setGenerating] = useState(false);
  const [makingBasicVersion, setMakingBasicVersion] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [customLengthOpen, setCustomLengthOpen] = useState(
    draft.duration === '15s' ||
      (draft.duration === 'custom' && draft.customDurationSeconds !== 120)
  );
  const [genElapsedSec, setGenElapsedSec] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [aiEditPrompt, setAiEditPrompt] = useState('');
  const [isAiEditing, setIsAiEditing] = useState(false);
  const [aiEditScanY, setAiEditScanY] = useState(0);

  // Skill Creator UI state
  const [skillSheetOpen, setSkillSheetOpen] = useState(false);
  const [skillCreatorOpen, setSkillCreatorOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState<SkillRecord | null>(null);
  const [skillDetailsOpen, setSkillDetailsOpen] = useState(false);
  const [platformUndo, setPlatformUndo] = useState<{
    skillId: string;
    aspect: AspectRatio;
    duration: DurationPreset;
    customDurationSeconds: number;
  } | null>(null);

  useEffect(() => {
    if (genProgress.stage === 'idle' && draft.generatedScene) {
      Promise.resolve().then(() => {
        setGenerating(false);
      });
    }
  }, [genProgress.stage, draft.generatedScene]);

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

  const eligibleModels = useMemo(
    () => filterModelsByKeyType(models, settings.keyType),
    [models, settings.keyType]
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

  const activePlatformSuggestion = useMemo(
    () => (selectedSkill ? PLATFORM_SUGGESTIONS[selectedSkill.targetPlatform] : null),
    [selectedSkill]
  );

  const shouldOfferPlatformSuggestion = useMemo(() => {
    if (!selectedSkill || !activePlatformSuggestion) return false;
    const aspectMatches = draft.aspect === activePlatformSuggestion.aspect;
    const durationMatches = isDurationWithinPlatformSuggestion(
      draft.duration,
      draft.customDurationSeconds,
      activePlatformSuggestion
    );
    return !(aspectMatches && durationMatches);
  }, [
    selectedSkill,
    activePlatformSuggestion,
    draft.aspect,
    draft.duration,
    draft.customDurationSeconds,
  ]);

  const persistProjectToSupabase = useCallback(
    async (
      overrides?: Partial<{
        title: string;
        generatedScene: SceneDocument | null;
        modelUsed: string | null;
        status: 'draft' | 'ready';
        skillId: string | null;
        skillNameSnapshot: string | undefined;
        skillPromptSnapshot: string | undefined;
        originalInputText: string | undefined;
        polishedInputText: string | undefined;
      }>
    ) => {
      if (!user) return null;
      const latestDraft = useAppStore.getState().draft;
      const sceneDoc =
        overrides?.generatedScene !== undefined
          ? overrides.generatedScene
          : latestDraft.generatedScene;
      const resolvedTitle =
        overrides?.title?.trim() ||
        sceneDoc?.meta.title ||
        latestDraft.title.trim() ||
        (latestDraft.mode === 'idea' && latestDraft.promptText.trim().slice(0, 42)) ||
        (latestDraft.mode === 'script' && latestDraft.scriptText.trim().slice(0, 42)) ||
        latestDraft.uploadedFileName ||
        'Untitled Studio Project';

      const resolvedDuration = sceneDoc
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
        ...(resolvedSkillId !== undefined ? { skillId: resolvedSkillId } : {}),
        ...(resolvedSkillName ? { skillNameSnapshot: resolvedSkillName } : {}),
        ...(resolvedSkillPrompt ? { skillPromptSnapshot: resolvedSkillPrompt } : {}),
        ...(resolvedOriginalInput ? { originalInputText: resolvedOriginalInput } : {}),
        ...(resolvedPolishedInput ? { polishedInputText: resolvedPolishedInput } : {}),
        generatedScene: sceneDoc ?? undefined,
        generatedModelUsed:
          overrides?.modelUsed ?? latestDraft.generatedModelUsed ?? (activeModel || undefined),
      };

      const status = overrides?.status ?? (sceneDoc ? 'ready' : 'draft');

      const result = await saveProjectWithLocalMirror(user.id, {
        id: latestDraft.id,
        title: resolvedTitle,
        mode: latestDraft.mode,
        aspect: sceneDoc?.meta.aspect ?? latestDraft.aspect,
        duration: resolvedDuration,
        model: overrides?.modelUsed ?? latestDraft.generatedModelUsed ?? (activeModel || null),
        scene: scenePayload,
        status,
      });

      setDraft({ id: result.record.id, title: result.record.title });

      if (sceneDoc) {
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
    (nextSceneDoc: SceneDocument) => {
      if (!user) return;
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = setTimeout(async () => {
        setAutosaving(true);
        try {
          const res = await persistProjectToSupabase({
            generatedScene: nextSceneDoc,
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
      const content = await file.text();
      setDraft({
        mode: 'upload',
        uploadedFileName: file.name,
        uploadedFileType: 'text',
        uploadedImageId: '',
        uploadedTextContent: content.slice(0, 12000),
        uploadedImageDataUrl: '',
        title: draft.title || file.name.replace(/\.[^.]+$/, ''),
      });
      setUploadOpen(true);
      addToast({ type: 'success', title: `Attached ${file.name}` });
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
        mode: 'upload',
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
        message: `Stored in IndexedDB (${imageId}).`,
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
          title: draft.generatedScene ? 'Project saved' : 'Project draft saved',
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

  const handleGenerate = async (opts?: { overrideModel?: string; skipSkill?: boolean }) => {
    const latestDraft = useAppStore.getState().draft;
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
    if (opts?.overrideModel?.trim() && opts.overrideModel.trim() !== settings.selectedModel) {
      updateSettings({ selectedModel: opts.overrideModel.trim() });
    }

    const chosenSkill =
      opts?.skipSkill || !latestDraft.selectedSkillId
        ? null
        : skills.find((s) => s.id === latestDraft.selectedSkillId && !s.deleted) ?? null;

    setGenerating(true);
    setGenError('');
    setGenErrorInfo(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setGenProgress({
      stage: 'plan',
      message: chosenSkill
        ? `Polishing with ${chosenSkill.name}...`
        : 'Saving draft & analysing your creative brief...',
      percent: chosenSkill ? 2 : 5,
      modelUsed: modelToUse,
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

    try {
      const { sceneDoc, modelUsed, polishMeta } = await generateVideoProject({
        title: latestDraft.title,
        mode: latestDraft.mode,
        promptText: latestDraft.promptText,
        scriptText: latestDraft.scriptText,
        uploadedFileName: latestDraft.uploadedFileName,
        uploadedFileType: latestDraft.uploadedFileType,
        uploadedImageId: latestDraft.uploadedImageId,
        uploadedTextContent: latestDraft.uploadedTextContent,
        aspect: latestDraft.aspect,
        duration: latestDraft.duration,
        customDurationSeconds: latestDraft.customDurationSeconds,
        resolution: settings.defaultResolution,
        model: modelToUse || undefined,
        skill: chosenSkill
          ? {
              id: chosenSkill.id,
              name: chosenSkill.name,
              polishingPrompt: chosenSkill.polishingPrompt,
              category: chosenSkill.category,
              targetPlatform: chosenSkill.targetPlatform,
            }
          : null,
        signal: controller.signal,
        onProgress: (p) => setGenProgress(p),
        onToast: addToast,
      });

      const provenancePatch = polishMeta
        ? {
            skillId: polishMeta.skillId,
            skillNameSnapshot: polishMeta.skillNameSnapshot,
            skillPromptSnapshot: polishMeta.skillPromptSnapshot,
            originalInputText: polishMeta.originalInputText,
            polishedInputText: polishMeta.polishedInputText,
          }
        : {
            skillId: null,
            skillNameSnapshot: undefined,
            skillPromptSnapshot: undefined,
            originalInputText: undefined,
            polishedInputText: undefined,
          };

      setDraft({
        title: latestDraft.title.trim() || sceneDoc.meta.title,
        generatedScene: sceneDoc,
        generatedModelUsed: modelUsed,
        ...provenancePatch,
      });
      setCurrentTime(0);
      setShowEditorPane(false);
      setGenProgress({ stage: 'idle', message: '', percent: 100, modelUsed });

      // Update project row to status "ready" with generated scene JSON
      if (user) {
        try {
          const readySave = await persistProjectToSupabase({
            title: latestDraft.title.trim() || sceneDoc.meta.title,
            generatedScene: sceneDoc,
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
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setGenProgress({ stage: 'idle', message: '', percent: 0 });
        addToast({ type: 'info', title: 'Generation cancelled' });
        return;
      }
      console.error('[JEXRA Generation Error]', err);
      const info = describeGeneratorError(err, {
        currentModel: modelToUse,
        availableModels: models,
        keyType: settings.keyType,
      });
      const friendly = info.message || formatGeneratorError(err);
      addToast({ type: 'error', title: 'Generation failed', message: friendly });
      setGenError(friendly);
      setGenErrorInfo(info);
      setGenProgress({ stage: 'error', message: friendly, percent: 0 });
    }
  };

  const handleGenerateWithoutSkill = () => {
    const latestDraft = useAppStore.getState().draft;
    const orig = latestDraft.originalInputText?.trim();
    const restorePatch: Partial<typeof latestDraft> = {
      selectedSkillId: null,
      skillId: null,
      skillNameSnapshot: undefined,
      skillPromptSnapshot: undefined,
      originalInputText: undefined,
      polishedInputText: undefined,
    };
    if (orig) {
      if (latestDraft.mode === 'script') {
        restorePatch.scriptText = orig;
      } else if (latestDraft.mode === 'upload' && latestDraft.uploadedTextContent.trim()) {
        restorePatch.uploadedTextContent = orig;
      } else {
        restorePatch.promptText = orig;
      }
    }
    setDraft(restorePatch);
    void handleGenerate({ skipSkill: true });
  };

  const handleApplyPlatformSuggestion = () => {
    if (!selectedSkill || !activePlatformSuggestion) return;
    setPlatformUndo({
      skillId: selectedSkill.id,
      aspect: draft.aspect,
      duration: draft.duration,
      customDurationSeconds: draft.customDurationSeconds,
    });
    setCustomLengthOpen(activePlatformSuggestion.duration === 'custom');
    setDraft({
      aspect: activePlatformSuggestion.aspect,
      duration: activePlatformSuggestion.duration,
      ...(activePlatformSuggestion.customDurationSeconds
        ? { customDurationSeconds: activePlatformSuggestion.customDurationSeconds }
        : {}),
    });
  };

  const handleUndoPlatformSuggestion = () => {
    if (!platformUndo) return;
    setCustomLengthOpen(
      platformUndo.duration === '15s' ||
        (platformUndo.duration === 'custom' && platformUndo.customDurationSeconds !== 120)
    );
    setDraft({
      aspect: platformUndo.aspect,
      duration: platformUndo.duration,
      customDurationSeconds: platformUndo.customDurationSeconds,
    });
    setPlatformUndo(null);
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
      const fetched = await fetchGeminiModels(savedKey);
      await setModels(fetched);
      const visible = filterModelsByKeyType(fetched, settings.keyType);
      addToast({
        type: 'success',
        title: 'API key verified',
        message: `Loaded ${visible.length} compatible models. Tap Try again.`,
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
  };

  const handleMakeBasicVersion = async () => {
    if (makingBasicVersion) return;
    setMakingBasicVersion(true);
    try {
      const { sceneDoc, modelUsed } = await generateBasicFallbackProject({
        title: draft.title,
        mode: draft.mode,
        promptText: draft.promptText,
        scriptText: draft.scriptText,
        uploadedFileName: draft.uploadedFileName,
        uploadedFileType: draft.uploadedFileType,
        uploadedImageId: draft.uploadedImageId,
        uploadedTextContent: draft.uploadedTextContent,
        aspect: draft.aspect,
        duration: draft.duration,
        customDurationSeconds: draft.customDurationSeconds,
        resolution: settings.defaultResolution,
      });

      setDraft({
        title: draft.title.trim() || sceneDoc.meta.title,
        generatedScene: sceneDoc,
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
            title: draft.title.trim() || sceneDoc.meta.title,
            generatedScene: sceneDoc,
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
    if (!aiEditPrompt.trim() || !draft.generatedScene || isAiEditing) return;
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
      const { callGemini } = await import('@/services/gemini');
      const currentSceneJson = JSON.stringify(draft.generatedScene, null, 2);
      const editPrompt = `You are editing a video's Scene JSON for JEXRA.
The user wants: "${aiEditPrompt.trim()}"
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
      addToast({ type: 'success', title: 'AI edit applied', message: aiEditPrompt });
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
    scheduleAutosave(updated);
  };

  const handleUpdateScene = (index: number, updatedScene: SceneItem) => {
    if (!draft.generatedScene) return;
    const nextScenes = draft.generatedScene.scenes.map((s, i) =>
      i === index ? updatedScene : s
    );
    updateSceneDocAndAutosave({ ...draft.generatedScene, scenes: nextScenes });
  };

  const handleMoveScene = (index: number, direction: -1 | 1) => {
    if (!draft.generatedScene) return;
    const target = index + direction;
    if (target < 0 || target >= draft.generatedScene.scenes.length) return;
    const nextScenes = [...draft.generatedScene.scenes];
    const [moved] = nextScenes.splice(index, 1);
    nextScenes.splice(target, 0, moved);
    updateSceneDocAndAutosave({ ...draft.generatedScene, scenes: nextScenes });
  };

  const handleDeleteScene = (index: number) => {
    if (!draft.generatedScene || draft.generatedScene.scenes.length <= 1) return;
    const nextScenes = draft.generatedScene.scenes.filter((_, i) => i !== index);
    setCurrentTime(0);
    updateSceneDocAndAutosave({ ...draft.generatedScene, scenes: nextScenes });
  };

  const handleRegenerateScene = async (index: number) => {
    if (!draft.generatedScene) return;
    setRegeneratingIndex(index);
    try {
      const { scene, modelUsed } = await regenerateSingleScene({
        sceneDoc: draft.generatedScene,
        sceneIndex: index,
        uploadedImageId: draft.uploadedImageId || undefined,
        model: activeModel || undefined,
      });
      const nextScenes = draft.generatedScene.scenes.map((s, i) =>
        i === index ? scene : s
      );
      const nextDoc: SceneDocument = {
        ...draft.generatedScene,
        scenes: nextScenes,
        meta: {
          ...draft.generatedScene.meta,
          totalDuration: Number(
            nextScenes.reduce((acc, s) => acc + s.duration, 0).toFixed(2)
          ),
        },
      };
      setDraft({ generatedScene: nextDoc, generatedModelUsed: modelUsed });
      scheduleAutosave(nextDoc);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Scene regeneration failed',
        message: formatGeneratorError(err),
      });
    } finally {
      setRegeneratingIndex(null);
    }
  };

  const handleAspectChange = (aspect: AspectRatio) => {
    setDraft({ aspect });
    if (draft.generatedScene) {
      const { width, height } = getDimensionsForAspect(aspect, settings.defaultResolution);
      const nextDoc: SceneDocument = {
        ...draft.generatedScene,
        meta: { ...draft.generatedScene.meta, aspect, width, height },
      };
      setDraft({ aspect, generatedScene: nextDoc });
      scheduleAutosave(nextDoc);
    }
  };

  const isGenerating =
    genProgress.stage === 'plan' ||
    genProgress.stage === 'scenes' ||
    genProgress.stage === 'preview';

  const imagePreviewSrc = draft.uploadedImageDataUrl || indexedDbPreviewUrl;

  const activeChecklistStep = useMemo(() => {
    const pct = genProgress.percent ?? 0;
    if (pct >= 85) return 3;
    if (pct >= 15) return 2;
    if (pct >= 5) return 1;
    return 0;
  }, [genProgress.percent]);

  const activeInputText = draft.mode === 'script' ? draft.scriptText : draft.promptText;

  const handleCreativeTextChange = (val: string) => {
    if (draft.mode === 'script') {
      setDraft({ scriptText: val });
    } else {
      setDraft({ promptText: val });
    }
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(320, Math.max(120, el.scrollHeight))}px`;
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
    const text = (
      activeInputText ||
      draft.uploadedTextContent ||
      ''
    ).trim();
    const words = text.split(/\s+/).filter(Boolean).length;
    const isScriptInput =
      draft.mode === 'script' ||
      draft.uploadedFileType === 'text' ||
      (text.length >= 180 && (text.match(/[.!?।؟\n]+/g)?.length ?? 0) >= 3);

    let targetSec = 45;
    if (draft.duration === '15s') targetSec = 15;
    else if (draft.duration === '30s') targetSec = 30;
    else if (draft.duration === '60s') targetSec = 60;
    else if (draft.duration === 'custom') {
      targetSec = Math.min(180, Math.max(10, draft.customDurationSeconds || 45));
    } else {
      targetSec = isScriptInput
        ? Math.min(180, Math.max(15, Math.round(words / 2.4)))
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
    draft.uploadedTextContent,
    draft.mode,
    draft.uploadedFileType,
    draft.duration,
    draft.customDurationSeconds,
  ]);

  const hasCreativeInput = Boolean(
    draft.promptText.trim() ||
      draft.scriptText.trim() ||
      draft.uploadedTextContent.trim() ||
      draft.uploadedImageId
  );

  if (generating) {
    const isErrorStage = genProgress.stage === 'error';
    const pct = Math.max(0, Math.min(100, genProgress.percent ?? 0));
    const remainingSec =
      !isErrorStage && pct < 100
        ? genProgress.estimatedRemainingSec !== undefined
          ? genProgress.estimatedRemainingSec
          : pct >= 5 && genElapsedSec > 0
            ? Math.max(1, Math.round((genElapsedSec * (100 - pct)) / pct))
            : null
        : null;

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
      /key|quota|429|403|permission|settings/i.test(errMsg);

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

        {/* Vertical 4-stage checklist */}
        <div className="w-full max-w-xs space-y-2.5" aria-label="Generation progress">
          {GENERATION_CHECKLIST_STEPS.map((step, idx) => {
            const done = !isErrorStage && (pct >= 100 || activeChecklistStep > idx);
            const active = !isErrorStage && pct < 100 && activeChecklistStep === idx;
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
                  {step.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Percent + remaining time + model name */}
        {!isErrorStage && (
          <div className="text-center space-y-1">
            {genProgress.message && (
              <p className="text-xs font-medium text-[var(--jx-text)]">
                {genProgress.message}
              </p>
            )}
            <p className="text-xs text-[var(--jx-text-2)]">
              {pct}% complete
              {remainingSec !== null ? ` · ~${remainingSec}s remaining` : ''}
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
                onClick={() => void handleGenerate()}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Try again</span>
              </button>
              {genErrorInfo?.suggestedLiteModel &&
                (genErrorInfo.isOverloaded || genErrorInfo.isRateLimit || genErrorInfo.isTimeout) && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleGenerate({ overrideModel: genErrorInfo.suggestedLiteModel })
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
          </div>
        )}
      </div>
    );
  }

  if (!draft.generatedScene || showEditorPane) {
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
    ];

    return (
      <div className="max-w-2xl mx-auto flex flex-col gap-5 pb-10">
        {/* Flat Model Bar */}
        <section
          aria-label="Model Select Bar"
          className="rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-2 flex items-center justify-between gap-2.5"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] text-[11px] font-medium text-[var(--jx-text-2)] shrink-0">
              {settings.keyType === 'free' ? 'Free' : 'Paid'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 min-w-0">
            {eligibleModels.length > 0 ? (
              <div className="relative min-w-0 max-w-[200px] sm:max-w-[260px]">
                <select
                  aria-label="Select Gemini Model"
                  value={activeModel}
                  onChange={(e) => updateSettings({ selectedModel: e.target.value })}
                  className="w-full min-h-[38px] appearance-none rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3 pr-7 font-mono text-xs text-[var(--jx-text)] focus:outline-none"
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

        {/* Page Heading */}
        <header className="space-y-1 pt-1">
          <p className="text-xs font-medium text-[var(--jx-text-3)]">New video</p>
          <h1 className="text-[18px] font-medium text-[var(--jx-text)] tracking-tight">
            What&apos;s your video about?
          </h1>
        </header>

        {/* Compact Skill Row */}
        <section aria-label="Skill Selection" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSkillSheetOpen(true)}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-text-3)] inline-flex items-center gap-2 text-xs transition-colors duration-150 ease-out max-w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
            >
              <Sparkles
                className={`w-3.5 h-3.5 shrink-0 ${
                  selectedSkill ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                }`}
              />
              <span className="text-[var(--jx-text-3)] shrink-0">Skill:</span>
              <span className="font-semibold text-[var(--jx-text)] truncate max-w-[180px] sm:max-w-[260px]">
                {selectedSkill ? selectedSkill.name : 'No Skill'}
              </span>
              {selectedSkill && (
                <span className="hidden sm:inline px-1.5 py-0.5 rounded-md bg-[var(--jx-surface-2)] text-[10px] text-[var(--jx-text-2)] shrink-0">
                  {selectedSkill.targetPlatform}
                </span>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-[var(--jx-text-3)] shrink-0" />
            </button>

            {(draft.polishedInputText || draft.skillNameSnapshot) && (
              <button
                type="button"
                onClick={() => setSkillDetailsOpen(true)}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                <span>Original / Polished</span>
              </button>
            )}
          </div>

          {selectedSkill && activePlatformSuggestion && shouldOfferPlatformSuggestion && (
            <div className="rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[var(--jx-text-2)]">
                Suggested for {selectedSkill.targetPlatform}:{' '}
                <strong className="font-medium text-[var(--jx-text)]">
                  {activePlatformSuggestion.label}
                </strong>
              </span>
              <button
                type="button"
                onClick={handleApplyPlatformSuggestion}
                className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-semibold text-[var(--jx-accent)] hover:border-[var(--jx-accent)]/50"
              >
                Apply suggestion
              </button>
            </div>
          )}

          {platformUndo && selectedSkill?.id === platformUndo.skillId && (
            <div className="rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2 flex items-center justify-between gap-2 text-xs">
              <span className="text-[var(--jx-text-2)]">
                Applied {selectedSkill.targetPlatform} format &amp; length
              </span>
              <button
                type="button"
                onClick={handleUndoPlatformSuggestion}
                className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-semibold text-[var(--jx-text)] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Undo</span>
              </button>
            </div>
          )}
        </section>

        {/* Flat Hero Input Card */}
        <section className="rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.srt,.vtt,image/png,image/jpeg,image/webp"
            onChange={handleFileUpload}
            className="hidden"
          />

          <input
            id="proj-title"
            type="text"
            placeholder="Title (optional)"
            value={draft.title}
            onChange={(e) => setDraft({ title: e.target.value })}
            className="w-full min-h-[38px] bg-transparent border-b border-[var(--jx-border)] pb-2 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none"
          />

          <textarea
            ref={textareaRef}
            id="proj-input"
            rows={5}
            maxLength={12000}
            placeholder="Type an idea, a topic or paste a full script"
            value={activeInputText}
            onChange={(e) => handleCreativeTextChange(e.target.value)}
            className="w-full min-h-[120px] max-h-[320px] bg-transparent text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-relaxed resize-none focus:outline-none"
          />

          {/* Attached file preview if present or upload drawer opened */}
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
                    Choose script (.txt, .md, .srt) or image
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
                          mode: draft.mode === 'upload' ? 'idea' : draft.mode,
                          uploadedFileName: '',
                          uploadedFileType: null,
                          uploadedImageId: '',
                          uploadedTextContent: '',
                          uploadedImageDataUrl: '',
                        });
                      }}
                      aria-label="Remove uploaded file"
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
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

                  {draft.uploadedFileType === 'text' && draft.uploadedTextContent && (
                    <pre className="max-h-32 overflow-y-auto rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5 text-xs font-mono text-[var(--jx-text-2)] whitespace-pre-wrap">
                      {draft.uploadedTextContent}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Card footer: Add file (left) + char counter (right) */}
          <div className="flex items-center justify-between pt-1 border-t border-[var(--jx-border)]">
            <button
              type="button"
              onClick={() => {
                if (draft.uploadedFileName) {
                  setUploadOpen((v) => !v);
                } else {
                  fileInputRef.current?.click();
                }
              }}
              className="min-h-[36px] px-2 -ml-2 rounded-lg text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 transition-colors duration-150 ease-out"
            >
              <Paperclip className="w-3.5 h-3.5" />
              <span>{draft.uploadedFileName ? 'Attached file' : 'Add file'}</span>
            </button>

            <span className="font-mono text-[11px] text-[var(--jx-text-3)]">
              {activeInputText.length} / 12000
            </span>
          </div>
        </section>

        {/* Hairline Settings List */}
        <ProjectSettingsList rows={settingRows} />

        {/* Create Video CTA + Estimate */}
        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            disabled={isGenerating || !hasApiKey || !hasCreativeInput}
            onClick={() => {
              setGenerating(true);
              handleGenerate();
            }}
            className="w-full min-h-[48px] rounded-xl jexra-gradient font-semibold text-sm flex items-center justify-center transition-opacity duration-150 ease-out disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                <span>Creating video...</span>
              </>
            ) : (
              <span>Create video</span>
            )}
          </button>

          <p className="text-center text-xs text-[var(--jx-text-3)]">
            {!hasApiKey ? (
              <Link href="/settings" className="hover:underline text-[var(--jx-text-2)]">
                Add your Gemini API key in Settings to create a video
              </Link>
            ) : !hasCreativeInput ? (
              estimatedGenerationLabel
            ) : (
              estimatedGenerationLabel
            )}
          </p>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleSaveDraft}
              disabled={savingDraft || autosaving}
              className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-[var(--jx-text-3)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors duration-150 ease-out"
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

        {/* Lazy-loaded Skill Sheets */}
        {skillSheetOpen && (
          <SkillSheet
            open={skillSheetOpen}
            selectedSkillId={draft.selectedSkillId ?? null}
            onSelectSkill={(id) => {
              setPlatformUndo(null);
              setDraft({ selectedSkillId: id });
            }}
            onCreateSkill={() => {
              setSkillSheetOpen(false);
              setEditingSkill(null);
              setSkillCreatorOpen(true);
            }}
            onEditSkill={(skill) => {
              setSkillSheetOpen(false);
              setEditingSkill(skill);
              setSkillCreatorOpen(true);
            }}
            onClose={() => setSkillSheetOpen(false)}
          />
        )}

        {skillCreatorOpen && (
          <SkillCreatorSheet
            key={editingSkill?.id ?? 'new'}
            open={skillCreatorOpen}
            editingSkill={editingSkill}
            onSaved={(saved) => {
              setPlatformUndo(null);
              setDraft({ selectedSkillId: saved.id });
            }}
            onClose={() => {
              setSkillCreatorOpen(false);
              setEditingSkill(null);
            }}
          />
        )}

        {skillDetailsOpen && (
          <SkillProjectDetailsModal
            open={skillDetailsOpen}
            projectTitle={draft.title || 'Current Project'}
            skillNameSnapshot={draft.skillNameSnapshot}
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

  const aspectRatioValue =
    draft.generatedScene.meta.aspect === '16:9'
      ? '16/9'
      : draft.generatedScene.meta.aspect === '1:1'
        ? '1/1'
        : draft.generatedScene.meta.aspect === '4:5'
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
          {(draft.polishedInputText || draft.skillNameSnapshot) && (
            <button
              type="button"
              onClick={() => setSkillDetailsOpen(true)}
              aria-label="View original and polished text"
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

      {/* [2] VIDEO AREA */}
      <div className="flex-1 flex items-center justify-center relative overflow-hidden bg-black min-h-0">
        <div
          className="relative"
          style={{ aspectRatio: aspectRatioValue, maxHeight: '100%', maxWidth: '100%' }}
        >
          <PreviewPlayer
            projectId={draft.id}
            sceneDoc={draft.generatedScene}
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
        onClose={() => setExportOpen(false)}
        onExportSaved={() => refreshProjectExports(draft.id)}
      />

      {skillDetailsOpen && (
        <SkillProjectDetailsModal
          open={skillDetailsOpen}
          projectTitle={draft.title || 'Current Project'}
          skillNameSnapshot={draft.skillNameSnapshot}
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
