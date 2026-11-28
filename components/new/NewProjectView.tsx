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
  });
  const [genError, setGenError] = useState('');
  const [indexedDbPreviewUrl, setIndexedDbPreviewUrl] = useState('');

  // UI-only disclosure states
  const [showOptionalScript, setShowOptionalScript] = useState(
    Boolean(draft.scriptText.trim() && draft.mode !== 'script')
  );
  const [showUploadCard, setShowUploadCard] = useState(
    Boolean(draft.uploadedFileName || draft.mode === 'upload')
  );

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
      setShowUploadCard(true);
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
      setShowUploadCard(true);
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
    setGenError('');
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setGenProgress({
      stage: 'plan',
      message: 'Saving draft & analysing your creative brief...',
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
      setGenProgress({ stage: 'idle', message: '', modelUsed });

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
        setGenProgress({ stage: 'idle', message: '' });
        addToast({ type: 'info', title: 'Generation cancelled' });
        return;
      }
      const friendly = formatGeneratorError(err);
      setGenError(friendly);
      setGenProgress({ stage: 'error', message: friendly });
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

  return (
    <div className="space-y-5 sm:space-y-6 pb-8">
      {/* [A] PAGE HEADER */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            {draft.generatedScene && !showEditorPane ? 'Preview Studio' : 'New Project'}
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            {draft.generatedScene && !showEditorPane
              ? `Live Canvas preview${draft.generatedModelUsed ? ` · ${draft.generatedModelUsed}` : ''}`
              : 'Turn an idea, script, or reference file into a multi-scene video.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {draft.generatedScene && (
            <button
              type="button"
              onClick={() => setShowEditorPane((v) => !v)}
              className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-zinc-900 dark:text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-all duration-150"
            >
              <Edit3 className="w-4 h-4 text-[#60A5FA]" />
              <span>{showEditorPane ? 'Back to Preview' : 'Edit Prompt'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={savingDraft || autosaving}
            className="min-h-[44px] px-4 rounded-xl bg-white dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-50 dark:hover:bg-white/[0.1] text-zinc-800 dark:text-zinc-200 text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all duration-150 disabled:opacity-60 shadow-sm"
          >
            {autosaving || savingDraft ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#F5C451]" />
            ) : (
              <Save className="w-4 h-4 text-[#F5C451]" />
            )}
            <span>
              {autosaving
                ? 'Autosaving...'
                : savingDraft
                  ? 'Saving...'
                  : draft.id
                    ? 'Save Project'
                    : 'Save Draft'}
            </span>
          </button>
        </div>
      </header>

      {/* [B] STICKY MODEL BAR */}
      <section
        aria-label="Model Select Bar"
        className="sticky top-2 z-20 rounded-2xl bg-white/95 dark:bg-[#13141a]/95 backdrop-blur-md border border-zinc-200 dark:border-white/[0.08] p-3.5 sm:px-4 shadow-sm transition-all duration-150"
      >
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                hasApiKey && activeModel
                  ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]'
                  : 'bg-amber-500'
              }`}
            />
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold tracking-wider uppercase shrink-0 border ${
                settings.keyType === 'free'
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400'
                  : 'bg-[#60A5FA]/10 border-[#60A5FA]/25 text-[#60A5FA]'
              }`}
            >
              {settings.keyType === 'free' ? 'FREE' : 'PAID'}
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400 truncate hidden sm:inline">
              Gemini Engine
            </span>
          </div>

          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end min-w-0">
            {eligibleModels.length > 0 ? (
              <div className="relative flex-1 sm:flex-none sm:min-w-[230px] max-w-full">
                <select
                  aria-label="Select Gemini Model"
                  value={activeModel}
                  onChange={(e) => updateSettings({ selectedModel: e.target.value })}
                  className="w-full min-h-[44px] appearance-none rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] pl-3.5 pr-9 text-xs sm:text-sm font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50 transition-all duration-150"
                >
                  {eligibleModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.id}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-zinc-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            ) : (
              <Link
                href="/settings"
                className="min-h-[44px] px-3.5 rounded-xl bg-[#F5C451]/10 border border-[#F5C451]/30 hover:bg-[#F5C451]/15 text-xs font-semibold text-zinc-900 dark:text-[#F5C451] inline-flex items-center gap-2 whitespace-nowrap transition-all duration-150"
              >
                <KeyRound className="w-4 h-4 text-[#F5C451]" />
                <span>{hasApiKey ? 'Load Models' : 'Configure Key'}</span>
              </Link>
            )}

            {hasApiKey && (
              <button
                type="button"
                onClick={handleRefreshModels}
                disabled={modelsLoading}
                aria-label="Refresh available Gemini models"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.08] hover:bg-zinc-200 dark:hover:bg-white/[0.1] flex items-center justify-center text-zinc-700 dark:text-zinc-300 transition-all duration-150 shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${modelsLoading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* [C] GENERATION PIPELINE (vertical 4-step animated stepper) */}
      {(isGenerating || genProgress.stage === 'error') && (
        <section
          aria-live="polite"
          className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 space-y-4 shadow-sm transition-all duration-200"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-zinc-200 dark:border-white/[0.08]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl jexra-gradient text-zinc-950 flex items-center justify-center shrink-0">
                {isGenerating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <AlertCircle className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-display font-semibold text-zinc-900 dark:text-zinc-50">
                  {isGenerating ? 'Generating your video' : 'Generation paused'}
                </h2>
                <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400 truncate">
                  {genProgress.modelUsed || activeModel || 'Gemini BYOK'}
                </p>
              </div>
            </div>

            {isGenerating ? (
              <button
                type="button"
                onClick={handleCancelGeneration}
                className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.06] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-200 dark:hover:bg-white/[0.12] text-xs font-semibold text-zinc-800 dark:text-zinc-200 transition-all duration-150"
              >
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGenerate}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-all duration-150"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Retry</span>
              </button>
            )}
          </div>

          {/* 4-Step Vertical Stepper */}
          <div className="space-y-2.5">
            {PIPELINE_STEPS.map((step, idx) => {
              const Icon = step.Icon;
              const isErrorStage = genProgress.stage === 'error';
              const done = !isErrorStage && activePipelineStep > idx;
              const active = !isErrorStage && activePipelineStep === idx;
              return (
                <div
                  key={step.id}
                  className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-3 transition-all duration-200 ${
                    active
                      ? 'bg-[#F5C451]/[0.07] border-[#F5C451]/40'
                      : done
                        ? 'bg-emerald-500/[0.06] border-emerald-500/20'
                        : 'bg-zinc-50/70 dark:bg-[#1a1b23]/60 border-zinc-200/70 dark:border-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-all duration-200 ${
                        done
                          ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                          : active
                            ? 'jexra-gradient text-zinc-950 animate-pulse'
                            : 'bg-zinc-200/70 dark:bg-white/[0.05] text-zinc-500'
                      }`}
                    >
                      {done ? <Check className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                    </div>

                    <div className="min-w-0">
                      <p
                        className={`text-xs sm:text-sm font-medium ${
                          active || done
                            ? 'text-zinc-900 dark:text-zinc-100'
                            : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {step.label}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {active && genProgress.message ? genProgress.message : step.subtitle}
                      </p>
                    </div>
                  </div>

                  <span className="text-[11px] font-mono shrink-0">
                    {done ? (
                      <span className="text-emerald-500 font-semibold">Done</span>
                    ) : active ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#F5C451]" />
                    ) : (
                      <span className="text-zinc-400 dark:text-zinc-600">Wait</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          {!isGenerating && genError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-rose-600 dark:text-rose-400"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-medium">{genError}</p>
                {!hasApiKey && (
                  <Link
                    href="/settings"
                    className="inline-block underline font-semibold text-[#F5C451]"
                  >
                    Open Settings to configure your API key
                  </Link>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {/* [G] PREVIEW AREA */}
      {draft.generatedScene && !showEditorPane ? (
        <div className="space-y-5">
          {/* Quick Aspect Switcher */}
          <div className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <span className="text-[10px] font-semibold tracking-widest uppercase text-zinc-500">
              Preview Aspect Ratio
            </span>
            <div className="flex items-center gap-1.5">
              {ASPECT_OPTIONS.map((opt) => {
                const active = draft.generatedScene?.meta.aspect === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleAspectChange(opt.value)}
                    className={`min-h-[44px] px-3 rounded-xl text-xs font-mono font-medium border transition-all duration-150 ${
                      active
                        ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                        : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:border-zinc-400 dark:hover:border-white/[0.2]'
                    }`}
                  >
                    <span className={active ? 'jexra-gradient-text font-semibold' : ''}>
                      {opt.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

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
      ) : (
        /* [D] + [E] + [F] COMPOSER WORKFLOW */
        <div className="space-y-5">
          {/* Card 1: Idea & Script */}
          <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#F5C451]" />
                <span className="text-[10px] font-semibold tracking-widest uppercase text-zinc-500">
                  Creative Brief
                </span>
              </div>

              {/* Idea | Script Segmented Pill */}
              <div
                role="tablist"
                aria-label="Input mode"
                className="inline-grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#09090b] border border-zinc-200/70 dark:border-white/[0.08]"
              >
                {MODE_TABS.map((tab) => {
                  const active =
                    draft.mode === tab.value ||
                    (tab.value === 'idea' && draft.mode === 'upload');
                  return (
                    <button
                      key={tab.value}
                      role="tab"
                      aria-selected={active}
                      type="button"
                      onClick={() => setDraft({ mode: tab.value })}
                      className={`min-h-[36px] px-3.5 rounded-lg text-xs font-medium transition-all duration-150 whitespace-nowrap ${
                        active
                          ? 'bg-white dark:bg-[#1a1b23] text-zinc-900 dark:text-zinc-50 border border-zinc-200/80 dark:border-white/[0.1] shadow-sm'
                          : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 border border-transparent'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Project Title */}
            <div>
              <label
                htmlFor="proj-title"
                className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5"
              >
                Project Title
              </label>
              <input
                id="proj-title"
                type="text"
                placeholder="e.g., Midnight Product Launch Teaser"
                value={draft.title}
                onChange={(e) => setDraft({ title: e.target.value })}
                className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] px-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50 transition-all duration-150"
              />
            </div>

            {draft.mode === 'script' ? (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="proj-script"
                    className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
                  >
                    Scene-by-scene script or narration
                  </label>
                  <span className="text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500">
                    {draft.scriptText.length} chars
                  </span>
                </div>
                <div className="relative">
                  <textarea
                    id="proj-script"
                    rows={7}
                    placeholder="[0:00-0:05] Opening wide shot...&#10;Narration: ..."
                    value={draft.scriptText}
                    onChange={(e) => setDraft({ scriptText: e.target.value })}
                    className="w-full min-h-[160px] rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50 resize-y transition-all duration-150"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="proj-idea"
                      className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
                    >
                      Video Idea (English, বাংলা, हिन्दी &amp; emoji)
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500">
                      {draft.promptText.length} chars
                    </span>
                  </div>
                  <textarea
                    id="proj-idea"
                    rows={5}
                    placeholder="Describe the story, mood, motion, subjects, and visual rhythm..."
                    value={draft.promptText}
                    onChange={(e) => setDraft({ promptText: e.target.value })}
                    className="w-full min-h-[120px] rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50 resize-y transition-all duration-150"
                  />
                </div>

                {/* Collapsible Optional Script below Idea */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowOptionalScript((v) => !v)}
                    className="min-h-[44px] w-full rounded-xl px-3.5 bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200 dark:border-white/[0.07] hover:border-zinc-300 dark:hover:border-white/[0.14] flex items-center justify-between text-xs font-medium text-zinc-600 dark:text-zinc-300 transition-all duration-150"
                  >
                    <span>
                      Optional Script / Narration Notes
                      {draft.scriptText.trim() ? ` (${draft.scriptText.length} chars)` : ''}
                    </span>
                    {showOptionalScript ? (
                      <ChevronUp className="w-4 h-4 text-zinc-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-zinc-400" />
                    )}
                  </button>

                  {showOptionalScript && (
                    <div className="mt-2.5">
                      <textarea
                        id="proj-optional-script"
                        rows={4}
                        placeholder="Optional exact narration lines or scene cues..."
                        value={draft.scriptText}
                        onChange={(e) => setDraft({ scriptText: e.target.value })}
                        className="w-full rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3.5 text-xs sm:text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50 resize-y"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Card 2: Reference File (Upload) — collapsed by default */}
          <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] overflow-hidden shadow-sm">
            <button
              type="button"
              onClick={() => setShowUploadCard((v) => !v)}
              aria-expanded={showUploadCard}
              className="w-full min-h-[52px] px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-zinc-50 dark:hover:bg-white/[0.02] transition-all duration-150"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-zinc-100 dark:bg-white/[0.05] flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4 text-[#60A5FA]" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    Reference File / Upload
                  </p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                    {draft.uploadedFileName
                      ? `Attached: ${draft.uploadedFileName}`
                      : 'Attach .txt, .md, .srt script or PNG/JPG/WebP image'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {draft.uploadedFileName && (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-[#60A5FA]/10 border border-[#60A5FA]/25 text-[#60A5FA]">
                    Attached
                  </span>
                )}
                {showUploadCard ? (
                  <ChevronUp className="w-4 h-4 text-zinc-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-zinc-400" />
                )}
              </div>
            </button>

            {showUploadCard && (
              <div className="px-4 sm:px-5 pb-5 pt-2 border-t border-zinc-200 dark:border-white/[0.06] space-y-3">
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
                    className="w-full min-h-[140px] rounded-xl border-2 border-dashed border-zinc-300 dark:border-white/[0.12] hover:border-[#F5C451]/60 bg-zinc-50 dark:bg-[#1a1b23] p-5 flex flex-col items-center justify-center text-center transition-all duration-150"
                  >
                    <div className="w-10 h-10 rounded-xl bg-zinc-200/70 dark:bg-white/[0.06] flex items-center justify-center mb-2.5">
                      <Upload className="w-4 h-4 text-[#F5C451]" />
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Tap to upload a script or reference image
                    </p>
                    <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
                      Supports .txt, .md, .srt, .vtt (200 KB) · PNG, JPG, WebP (4 MB)
                    </p>
                  </button>
                ) : (
                  <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {draft.uploadedFileType === 'image' ? (
                          <ImageIcon className="w-4 h-4 text-[#60A5FA] shrink-0" />
                        ) : (
                          <FileText className="w-4 h-4 text-[#F5C451] shrink-0" />
                        )}
                        <span className="text-xs sm:text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {draft.uploadedFileName}
                        </span>
                      </div>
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
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-rose-400 hover:bg-rose-500/10 transition-all duration-150"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {draft.uploadedFileType === 'image' && imagePreviewSrc && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={imagePreviewSrc}
                        alt={draft.uploadedFileName}
                        referrerPolicy="no-referrer"
                        className="w-full max-h-56 object-contain rounded-xl bg-black/40"
                      />
                    )}

                    {draft.uploadedFileType === 'text' && draft.uploadedTextContent && (
                      <pre className="max-h-44 overflow-y-auto rounded-xl bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.06] p-3 text-xs font-mono text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                        {draft.uploadedTextContent}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* [E] VIDEO SETTINGS ROW */}
          <section className="rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-5 shadow-sm">
            {/* Aspect Ratio Chips */}
            <div>
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-[10px] font-semibold tracking-widest uppercase text-zinc-500">
                  Aspect Ratio
                </span>
                <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                  {ASPECT_OPTIONS.find((a) => a.value === draft.aspect)?.hint}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {ASPECT_OPTIONS.map((opt) => {
                  const active = draft.aspect === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleAspectChange(opt.value)}
                      className={`min-h-[44px] rounded-xl text-xs font-mono font-medium border transition-all duration-150 ${
                        active
                          ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                          : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-white/[0.16]'
                      }`}
                    >
                      <span className={active ? 'jexra-gradient-text font-semibold' : ''}>
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Duration Chips */}
            <div>
              <span className="block text-[10px] font-semibold tracking-widest uppercase text-zinc-500 mb-2.5">
                Target Duration
              </span>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {DURATION_OPTIONS.map((opt) => {
                  const active = draft.duration === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraft({ duration: opt.value })}
                      className={`min-h-[44px] px-3 rounded-xl text-xs font-medium border transition-all duration-150 whitespace-nowrap ${
                        active
                          ? 'border-[#F5C451]/50 bg-[#F5C451]/10'
                          : 'bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-white/[0.16]'
                      }`}
                    >
                      <span className={active ? 'jexra-gradient-text font-semibold' : ''}>
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {draft.duration === 'custom' && (
                <div className="mt-3 flex items-center gap-3 rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] px-3.5 py-2">
                  <Clock className="w-4 h-4 text-[#F5C451] shrink-0" />
                  <input
                    type="number"
                    min={5}
                    max={180}
                    aria-label="Custom duration in seconds"
                    value={draft.customDurationSeconds}
                    onChange={(e) =>
                      setDraft({ customDurationSeconds: Number(e.target.value) || 30 })
                    }
                    className="w-24 min-h-[44px] rounded-xl bg-white dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] px-3 text-sm font-mono tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
                  />
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    seconds (5 – 180s)
                  </span>
                </div>
              )}
            </div>

            {/* Output Summary Strip */}
            <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.08] flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
              <span>Output Defaults</span>
              <span>
                {settings.defaultResolution} · {settings.defaultFps}fps · {draft.aspect}
              </span>
            </div>
          </section>

          {/* [F] GENERATE BUTTON */}
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={isGenerating}
              onClick={handleGenerate}
              className="w-full min-h-[56px] px-6 rounded-2xl jexra-gradient text-zinc-950 text-base font-semibold flex items-center justify-center gap-2.5 shadow-sm hover:opacity-95 active:scale-[0.99] transition-all duration-150 disabled:opacity-60"
            >
              {isGenerating ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Wand2 className="w-5 h-5" />
              )}
              <span>
                {isGenerating
                  ? 'Generating Preview...'
                  : draft.generatedScene
                    ? 'Regenerate Preview'
                    : 'Generate Video'}
              </span>
            </button>

            {!hasApiKey ? (
              <p className="text-center text-xs text-amber-600 dark:text-amber-400">
                No Gemini API key saved yet.{' '}
                <Link href="/settings" className="underline font-semibold text-[#F5C451]">
                  Add your key in Settings
                </Link>{' '}
                to generate videos.
              </p>
            ) : !hasCreativeInput ? (
              <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
                Enter an idea, paste a script, or attach a reference file above to begin.
              </p>
            ) : (
              <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
                Builds an editable multi-scene Canvas preview ready for MP4 export.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
