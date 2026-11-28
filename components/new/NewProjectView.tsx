'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Edit3,
  FileText,
  Film,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LayoutList,
  Lightbulb,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  AspectRatio,
  DurationPreset,
  ExportedVideoRecord,
  ProjectMode,
  ProjectSceneData,
} from '@/lib/types';
import {
  getDimensionsForAspect,
  SceneDocument,
  SceneItem,
} from '@/lib/sceneSchema';
import { fetchGeminiModels, filterModelsByKeyType } from '@/services/gemini';
import {
  formatGeneratorError,
  generateVideoProject,
  GenerationProgress,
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
import { SceneListEditor } from '@/components/preview/SceneListEditor';

const ASPECT_OPTIONS: { value: AspectRatio; label: string; hint: string }[] = [
  { value: '9:16', label: '9:16', hint: 'Vertical' },
  { value: '16:9', label: '16:9', hint: 'Landscape' },
  { value: '1:1', label: '1:1', hint: 'Square' },
  { value: '4:5', label: '4:5', hint: 'Portrait' },
];

const DURATION_OPTIONS: { value: DurationPreset; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: '15s', label: '15s' },
  { value: '30s', label: '30s' },
  { value: '60s', label: '60s' },
  { value: 'custom', label: 'Custom' },
];

const MODE_TABS: { value: ProjectMode; label: string }[] = [
  { value: 'idea', label: 'Idea' },
  { value: 'script', label: 'Script' },
];

const MAX_TEXT_BYTES = 200 * 1024; // 200 KB
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB

const PIPELINE_STEPS = [
  {
    id: 'analyse',
    label: 'Analysing idea',
    subtitle: 'Understanding topic, mood & pacing',
    Icon: Lightbulb,
  },
  {
    id: 'plan',
    label: 'Planning scenes',
    subtitle: 'Structuring story beats & narration',
    Icon: LayoutList,
  },
  {
    id: 'scenes',
    label: 'Building layers',
    subtitle: 'Composing typography, shapes & motion',
    Icon: Layers,
  },
  {
    id: 'preview',
    label: 'Finalising preview',
    subtitle: 'Preparing interactive Canvas playback',
    Icon: Play,
  },
] as const;

export function NewProjectView() {
  const user = useAppStore((s) => s.user);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const models = useAppStore((s) => s.models);
  const modelsLoading = useAppStore((s) => s.modelsLoading);
  const settings = useAppStore((s) => s.settings);
  const draft = useAppStore((s) => s.draft);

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
  const [indexedDbPreviewUrl, setIndexedDbPreviewUrl] = useState('');

  // UI-only disclosure & screen state
  const [generating, setGenerating] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  useEffect(() => {
    if (genProgress.stage === 'idle' && draft.generatedScene) {
      Promise.resolve().then(() => {
        setGenerating(false);
      });
    }
  }, [genProgress.stage, draft.generatedScene]);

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

  const persistProjectToSupabase = useCallback(
    async (
      overrides?: Partial<{
        title: string;
        generatedScene: SceneDocument | null;
        modelUsed: string | null;
        status: 'draft' | 'ready';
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

  const handleGenerate = async () => {
    if (!activeModel) {
      setGenerating(false);
      addToast({
        type: 'error',
        title: 'No model selected',
        message: 'Go to Settings and test your API key to load models.',
      });
      return;
    }
    setGenError('');
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setGenProgress({
      stage: 'plan',
      message: 'Saving draft & analysing your creative brief...',
      percent: 5,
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
      const { sceneDoc, modelUsed } = await generateVideoProject({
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
        model: activeModel || undefined,
        signal: controller.signal,
        onProgress: (p) => setGenProgress(p),
      });

      setDraft({
        title: draft.title.trim() || sceneDoc.meta.title,
        generatedScene: sceneDoc,
        generatedModelUsed: modelUsed,
      });
      setCurrentTime(0);
      setShowEditorPane(false);
      setGenProgress({ stage: 'idle', message: '', percent: 100, modelUsed });

      // Update project row to status "ready" with generated scene JSON
      if (user) {
        try {
          const readySave = await persistProjectToSupabase({
            title: draft.title.trim() || sceneDoc.meta.title,
            generatedScene: sceneDoc,
            modelUsed,
            status: 'ready',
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
      const friendly = formatGeneratorError(err);
      addToast({ type: 'error', title: 'Generation failed', message: friendly });
      setGenError(friendly);
      setGenProgress({ stage: 'error', message: friendly, percent: 0 });
    }
  };

  const handleCancelGeneration = () => {
    abortRef.current?.abort();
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

  const activePipelineStep = useMemo(() => {
    if (genProgress.stage === 'preview') return 3;
    if (genProgress.stage === 'scenes') return 2;
    if (genProgress.stage === 'plan') {
      const msg = genProgress.message.toLowerCase();
      if (msg.includes('plan') || msg.includes('scene') || msg.includes('story')) {
        return 1;
      }
      return 0;
    }
    return -1;
  }, [genProgress.stage, genProgress.message]);

  const hasCreativeInput = Boolean(
    draft.promptText.trim() ||
      draft.scriptText.trim() ||
      draft.uploadedTextContent.trim() ||
      draft.uploadedImageId
  );

  if (generating) {
    const isErrorStage = genProgress.stage === 'error';
    const cardSizeClass =
      draft.aspect === '16:9'
        ? 'w-72 h-48'
        : draft.aspect === '1:1'
          ? 'w-64 h-64'
          : 'w-48 h-80';

    return (
      <div className="fixed inset-0 z-50 bg-[#09090b] flex flex-col items-center justify-center p-6 gap-8">
        {/* [1] TOP BAR */}
        <div className="absolute top-0 left-0 right-0 flex items-center justify-between px-6 py-5">
          <span className="text-xs font-mono text-zinc-600 tracking-wider">JEXRA</span>
          <button
            type="button"
            onClick={() => {
              handleCancelGeneration();
              setGenerating(false);
            }}
            className="text-xs text-zinc-500 border border-white/[0.08] rounded-xl px-4 py-2 hover:text-zinc-200 transition-colors"
          >
            Cancel
          </button>
        </div>

        {/* [2] MAIN VIDEO PREVIEW CARD */}
        <div
          className={`${cardSizeClass} rounded-[20px] bg-[#13141a] border border-white/[0.08] overflow-hidden relative shrink-0`}
        >
          <div className="absolute inset-0 bg-gradient-to-br from-zinc-800 via-zinc-700 to-zinc-800 animate-pulse" />
          <div className="absolute inset-0 bg-[#09090b]/60" />

          <div className="absolute top-3 right-3 bg-black/60 backdrop-blur-sm rounded-lg px-2 py-1 font-mono text-sm text-white font-bold">
            {genProgress.percent ?? 0}%
          </div>

          <div className="absolute bottom-3 left-3 text-white text-xs font-medium truncate max-w-[80%]">
            {draft.title || 'Untitled Video'}
          </div>

          <div className="absolute bottom-0 left-0 right-0 bg-white/10 w-full h-1">
            <div
              className="h-1 jexra-gradient transition-all duration-500"
              style={{ width: `${genProgress.percent ?? 0}%` }}
            />
          </div>
        </div>

        {/* [3] STEP INDICATOR */}
        <div className="flex items-center gap-6" aria-label="Generation progress">
          {PIPELINE_STEPS.map((step, idx) => {
            const done = !isErrorStage && activePipelineStep > idx;
            const active = !isErrorStage && activePipelineStep === idx;
            const label = (['Analyse', 'Plan', 'Build', 'Ready'] as const)[idx];
            return (
              <div key={step.id} className="flex flex-col items-center gap-2">
                <div className="h-3 flex items-center justify-center">
                  <span
                    className={
                      done
                        ? 'w-2 h-2 rounded-full bg-emerald-500 transition-all duration-200'
                        : active
                          ? 'w-3 h-3 rounded-full jexra-gradient scale-110 animate-pulse transition-all duration-200'
                          : 'w-2 h-2 rounded-full bg-white/15 transition-all duration-200'
                    }
                  />
                </div>
                <span className="text-[10px] text-zinc-600">{label}</span>
              </div>
            );
          })}
        </div>

        {/* [4] STATUS TEXT */}
        <p className="text-sm text-zinc-300 text-center max-w-xs">
          {genProgress.message || 'AI is working on your video...'}
        </p>

        {/* [5] MODEL BADGE */}
        <span className="font-mono text-[11px] text-zinc-600 bg-white/[0.04] border border-white/[0.06] px-3 py-1 rounded-full">
          {genProgress.modelUsed || activeModel || 'Gemini'}
        </span>

        {/* [6] ERROR STATE */}
        {isErrorStage && (
          <div
            role="alert"
            className="w-full max-w-sm rounded-2xl bg-rose-500/10 border border-rose-500/20 p-4 space-y-3 text-center"
          >
            <div className="flex items-center justify-center gap-2 text-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <p className="text-xs sm:text-sm font-medium">
                {genError || genProgress.message || 'Video generation failed.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => handleGenerate()}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Retry</span>
              </button>
              <Link
                href="/settings"
                className="min-h-[44px] px-4 rounded-xl bg-white/[0.06] border border-white/[0.1] text-xs font-semibold text-[#F5C451] inline-flex items-center"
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
    return (
      <div className="min-h-screen flex flex-col gap-4 pb-8">
        {/* [1] MODEL BAR */}
        <section
          aria-label="Model Select Bar"
          className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] px-4 py-2.5 flex items-center justify-between gap-2.5"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                hasApiKey && activeModel ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase shrink-0 ${
                settings.keyType === 'free'
                  ? 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                  : 'bg-[#60A5FA]/10 text-[#60A5FA] border border-[#60A5FA]/20'
              }`}
            >
              {settings.keyType === 'free' ? 'FREE' : 'PAID'}
            </span>
            <span className="text-[11px] text-zinc-500 hidden sm:inline truncate">
              Gemini Engine
            </span>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            {eligibleModels.length > 0 ? (
              <div className="relative min-w-0 max-w-[200px] sm:max-w-[240px]">
                <select
                  aria-label="Select Gemini Model"
                  value={activeModel}
                  onChange={(e) => updateSettings({ selectedModel: e.target.value })}
                  className="w-full min-h-[44px] appearance-none rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] pl-3 pr-8 font-mono text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                >
                  {eligibleModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.id}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            ) : (
              <Link
                href="/settings"
                className="min-h-[44px] px-3 rounded-xl bg-[#F5C451]/10 border border-[#F5C451]/30 text-xs font-semibold text-[#F5C451] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{hasApiKey ? 'Load Models' : 'Configure Key'}</span>
              </Link>
            )}

            {hasApiKey && (
              <button
                type="button"
                onClick={handleRefreshModels}
                disabled={modelsLoading}
                aria-label="Refresh available Gemini models"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${modelsLoading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </section>

        {/* [2] HERO INPUT CARD */}
        <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#F5C451]" />
              <span className="text-xs font-semibold text-zinc-400 uppercase tracking-widest">
                Your video
              </span>
            </div>

            <div className="flex items-center gap-1.5" role="tablist" aria-label="Input mode">
              {MODE_TABS.map((tab) => {
                const active =
                  draft.mode === tab.value || (tab.value === 'idea' && draft.mode === 'upload');
                return (
                  <button
                    key={tab.value}
                    role="tab"
                    aria-selected={active}
                    type="button"
                    onClick={() => setDraft({ mode: tab.value })}
                    className={`min-h-[44px] px-3.5 rounded-xl text-xs transition-colors ${
                      active
                        ? 'bg-[#F5C451]/10 border border-[#F5C451]/40 text-[#F5C451] font-semibold'
                        : 'bg-zinc-100 dark:bg-white/[0.04] border border-zinc-200 dark:border-white/[0.06] text-zinc-500'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            id="proj-title"
            type="text"
            placeholder="Project title (optional)"
            value={draft.title}
            onChange={(e) => setDraft({ title: e.target.value })}
            className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] px-3.5 py-2.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
          />

          {draft.mode === 'script' ? (
            <div className="space-y-1.5">
              <textarea
                id="proj-script"
                rows={7}
                placeholder="Paste your full script here — AI will follow it closely..."
                value={draft.scriptText}
                onChange={(e) => setDraft({ scriptText: e.target.value })}
                className="w-full rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 leading-relaxed resize-none focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
              />
              <p className="text-right font-mono text-[11px] text-zinc-500">
                {draft.scriptText.length} / 12000
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              <textarea
                id="proj-idea"
                rows={6}
                placeholder={
                  'Describe your video — topic, story, mood, style...\nযেকোনো ভাষায় লিখুন। AI বুঝবে।\nकिसी भी भाषा में लिखें।'
                }
                value={draft.promptText}
                onChange={(e) => setDraft({ promptText: e.target.value })}
                className="w-full rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 leading-relaxed resize-none focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
              />
              <p className="text-right font-mono text-[11px] text-zinc-500">
                {draft.promptText.length} / 12000
              </p>
            </div>
          )}
        </section>

        {/* [3] UPLOAD ROW */}
        <section className="rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] overflow-hidden">
          <div className="px-4 py-1 flex items-center justify-between gap-2 min-h-[44px]">
            <button
              type="button"
              onClick={() => setUploadOpen((v) => !v)}
              aria-expanded={uploadOpen}
              className="flex-1 min-h-[44px] flex items-center gap-2.5 text-left min-w-0"
            >
              <Upload className="w-4 h-4 text-zinc-500 shrink-0" />
              <span className="text-[13px] text-zinc-400 shrink-0">Reference file</span>
              {draft.uploadedFileName && (
                <span className="px-2 py-0.5 rounded-md bg-[#F5C451]/10 border border-[#F5C451]/30 text-[#F5C451] text-xs font-medium truncate">
                  {draft.uploadedFileName}
                </span>
              )}
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {draft.uploadedFileName && (
                <button
                  type="button"
                  onClick={() => {
                    setIndexedDbPreviewUrl('');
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
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-rose-400"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setUploadOpen((v) => !v)}
                aria-label={uploadOpen ? 'Collapse reference file' : 'Expand reference file'}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400"
              >
                {uploadOpen ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {uploadOpen && (
            <div className="px-4 pb-4 pt-2 border-t border-zinc-200 dark:border-white/[0.06] space-y-3">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.srt,.vtt,image/png,image/jpeg,image/webp"
                onChange={handleFileUpload}
                className="hidden"
              />

              {!draft.uploadedFileName ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[128px] rounded-xl border-2 border-dashed border-zinc-300 dark:border-white/[0.12] hover:border-[#F5C451]/60 bg-zinc-50 dark:bg-[#1a1b23] p-4 flex flex-col items-center justify-center text-center transition-colors"
                >
                  <Upload className="w-5 h-5 text-[#F5C451] mb-2" />
                  <p className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Tap to upload a script or reference image
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    .txt, .md, .srt, .vtt (200 KB) · PNG, JPG, WebP (4 MB)
                  </p>
                </button>
              ) : (
                <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 space-y-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {draft.uploadedFileType === 'image' ? (
                      <ImageIcon className="w-4 h-4 text-[#60A5FA] shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-[#F5C451] shrink-0" />
                    )}
                    <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {draft.uploadedFileName}
                    </span>
                  </div>

                  {draft.uploadedFileType === 'image' && imagePreviewSrc && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={imagePreviewSrc}
                      alt={draft.uploadedFileName}
                      referrerPolicy="no-referrer"
                      className="w-full max-h-52 object-contain rounded-xl bg-black/40"
                    />
                  )}

                  {draft.uploadedFileType === 'text' && draft.uploadedTextContent && (
                    <pre className="max-h-40 overflow-y-auto rounded-xl bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.06] p-3 text-xs font-mono text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                      {draft.uploadedTextContent}
                    </pre>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* [4] VIDEO SETTINGS CARD */}
        <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] px-4 py-4 space-y-3.5">
          {/* Row 1: Aspect */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
              Aspect
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {ASPECT_OPTIONS.map((opt) => {
                const active = draft.aspect === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleAspectChange(opt.value)}
                    className={`min-h-[44px] px-3 rounded-lg font-mono text-xs transition-colors ${
                      active
                        ? 'bg-[#F5C451]/10 border border-[#F5C451]/40 text-[#F5C451] font-semibold'
                        : 'bg-zinc-100 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.06] text-zinc-500'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 2: Duration */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                Duration
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {DURATION_OPTIONS.map((opt) => {
                  const active = draft.duration === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraft({ duration: opt.value })}
                      className={`min-h-[44px] px-3 rounded-lg font-mono text-xs transition-colors ${
                        active
                          ? 'bg-[#F5C451]/10 border border-[#F5C451]/40 text-[#F5C451] font-semibold'
                          : 'bg-zinc-100 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.06] text-zinc-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {draft.duration === 'custom' && (
              <div className="flex items-center justify-end gap-2">
                <Clock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <input
                  type="number"
                  min={5}
                  max={180}
                  aria-label="Custom duration in seconds"
                  value={draft.customDurationSeconds}
                  onChange={(e) =>
                    setDraft({ customDurationSeconds: Number(e.target.value) || 30 })
                  }
                  className="px-2 py-1 w-20 min-h-[44px] rounded-lg bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                />
                <span className="text-xs text-zinc-500">sec</span>
              </div>
            )}
          </div>

          {/* Row 3: Output Info */}
          <p className="text-[11px] text-zinc-500 dark:text-zinc-600 font-mono text-right">
            Output: {settings.defaultResolution} · {settings.defaultFps}fps · {draft.aspect}
          </p>
        </section>

        {/* [5] GENERATE BUTTON */}
        <div className="space-y-2.5">
          <button
            type="button"
            disabled={isGenerating || !hasApiKey || !hasCreativeInput}
            onClick={() => {
              setGenerating(true);
              handleGenerate();
            }}
            className="w-full min-h-[56px] rounded-2xl jexra-gradient text-zinc-950 font-bold text-base flex items-center justify-center transition-opacity disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                <span>Generating...</span>
              </>
            ) : (
              <>
                <Wand2 className="w-5 h-5 mr-2" />
                <span>{draft.generatedScene ? 'Regenerate Preview' : 'Generate Video'}</span>
              </>
            )}
          </button>

          {!hasApiKey ? (
            <p className="text-center text-xs text-rose-400">
              <Link href="/settings" className="hover:underline">
                No API key — add in Settings ↗
              </Link>
            </p>
          ) : !hasCreativeInput ? (
            <p className="text-center text-xs text-zinc-500">Add your topic above</p>
          ) : null}

          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleSaveDraft}
              disabled={savingDraft || autosaving}
              className="min-h-[44px] px-4 rounded-xl text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 inline-flex items-center gap-1.5 disabled:opacity-50"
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
    );
  }

  return (
    <div className="space-y-5 pb-8">
      {/* [Success Banner] */}
      <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
            Video ready
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {draft.generatedModelUsed && (
            <span className="font-mono text-[10px] bg-zinc-200/70 dark:bg-white/[0.06] px-2 py-0.5 rounded-md text-zinc-600 dark:text-zinc-400">
              {draft.generatedModelUsed}
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              setShowEditorPane(true);
              setGenerating(false);
            }}
            className="min-h-[44px] px-3.5 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1.5"
          >
            <Edit3 className="w-3.5 h-3.5 text-[#60A5FA]" />
            <span>Edit</span>
          </button>

          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={savingDraft || autosaving}
            className="min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5 text-[#F5C451]" />
            <span>
              {autosaving
                ? 'Autosaving...'
                : savingDraft
                  ? 'Saving...'
                  : 'Save Project'}
            </span>
          </button>
        </div>
      </div>

      {/* [Aspect Switcher] */}
      <div className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
          Aspect
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {ASPECT_OPTIONS.map((opt) => {
            const active = draft.generatedScene?.meta.aspect === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleAspectChange(opt.value)}
                className={`min-h-[44px] px-3 rounded-lg font-mono text-xs transition-colors ${
                  active
                    ? 'bg-[#F5C451]/10 border border-[#F5C451]/40 text-[#F5C451] font-semibold'
                    : 'bg-zinc-100 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.06] text-zinc-500'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {draft.generatedScene && (
        <>
          <PreviewPlayer
            projectId={draft.id}
            sceneDoc={draft.generatedScene}
            currentTime={currentTime}
            onTimeChange={setCurrentTime}
            onExportSaved={() => refreshProjectExports(draft.id)}
          />

          <SceneListEditor
            sceneDoc={draft.generatedScene}
            currentTime={currentTime}
            regeneratingIndex={regeneratingIndex}
            onJumpToTime={(t) => setCurrentTime(t)}
            onUpdateScene={handleUpdateScene}
            onMoveScene={handleMoveScene}
            onDeleteScene={handleDeleteScene}
            onRegenerateScene={handleRegenerateScene}
          />
        </>
      )}

      {projectExports.length > 0 && (
        <section
          aria-label="Saved project exports"
          className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-3 shadow-sm"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
                Saved Exports
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Stored locally in IndexedDB for instant re-download.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
              {projectExports.length} {projectExports.length === 1 ? 'file' : 'files'}
            </span>
          </div>

          <div className="space-y-2">
            {projectExports.map((exp) => (
              <div
                key={exp.id}
                className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Film className="w-4 h-4 text-[#F5C451] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {exp.filename}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                      {exp.width}×{exp.height} · {exp.fps}fps ·{' '}
                      {(exp.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      const stored = await loadExportedVideoBlob(exp.id);
                      if (!stored?.blob) {
                        addToast({ type: 'error', title: 'Export file missing from IndexedDB' });
                        return;
                      }
                      const url = URL.createObjectURL(stored.blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = stored.filename;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    }}
                    aria-label={`Download ${exp.filename}`}
                    className="min-h-[44px] px-3 rounded-xl bg-zinc-200/70 dark:bg-white/[0.06] border border-transparent dark:border-white/[0.1] hover:bg-zinc-200 dark:hover:bg-white/[0.12] text-xs font-medium text-zinc-900 dark:text-zinc-200 inline-flex items-center gap-1.5 transition-all duration-150"
                  >
                    <Download className="w-4 h-4 text-[#F5C451]" />
                    <span>Download</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await deleteExportedVideo(exp.id);
                      refreshProjectExports(draft.id);
                      addToast({ type: 'info', title: 'Export removed' });
                    }}
                    aria-label={`Delete export ${exp.filename}`}
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500/20 flex items-center justify-center transition-all duration-150"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
