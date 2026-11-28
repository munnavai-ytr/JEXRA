'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Edit3,
  FileText,
  Film,
  Image as ImageIcon,
  KeyRound,
  Loader2,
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

const ASPECT_OPTIONS: { value: AspectRatio; label: string }[] = [
  { value: '9:16', label: '9:16' },
  { value: '16:9', label: '16:9' },
  { value: '1:1', label: '1:1' },
  { value: '4:5', label: '4:5' },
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
  { value: 'upload', label: 'Upload' },
];

const MAX_TEXT_BYTES = 200 * 1024; // 200 KB
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB

const PIPELINE_STEPS: { key: 'plan' | 'scenes' | 'preview'; label: string }[] = [
  { key: 'plan', label: 'Plan' },
  { key: 'scenes', label: 'Scenes' },
  { key: 'preview', label: 'Preview' },
];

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
        uploadedFileName: file.name,
        uploadedFileType: 'text',
        uploadedImageId: '',
        uploadedTextContent: content.slice(0, 12000),
        uploadedImageDataUrl: '',
        title: draft.title || file.name.replace(/\.[^.]+$/, ''),
      });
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
        uploadedFileName: file.name,
        uploadedFileType: 'image',
        uploadedImageId: imageId,
        uploadedImageDataUrl: '',
        uploadedTextContent: '',
        title: draft.title || file.name.replace(/\.[^.]+$/, ''),
      });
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
      message: 'Saving draft & starting video planning...',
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

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            {draft.generatedScene && !showEditorPane ? 'Preview Studio' : 'New Project'}
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            {draft.generatedScene && !showEditorPane
              ? `Live Canvas preview${draft.generatedModelUsed ? ` · Generated with ${draft.generatedModelUsed}` : ''}`
              : 'Configure your scene input, model, aspect ratio, and duration.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {draft.generatedScene && (
            <button
              type="button"
              onClick={() => setShowEditorPane((v) => !v)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.07] hover:bg-zinc-200 dark:hover:bg-white/[0.12] text-zinc-900 dark:text-zinc-100 text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-colors"
            >
              <Edit3 className="w-4 h-4 text-[#60A5FA]" />
              <span>{showEditorPane ? 'Back to Preview' : 'Edit Prompt'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSaveDraft}
            disabled={savingDraft || autosaving}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-50 dark:hover:bg-white/[0.06] text-zinc-800 dark:text-zinc-100 text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-60"
          >
            <Save className="w-4 h-4 text-[#F5C451]" />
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
      </div>

      {/* Top MODEL SELECT BAR */}
      <section
        aria-label="Model Select Bar"
        className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-4 shadow-sm"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-[#F5C451]" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                Active Gemini Model ·{' '}
                {settings.keyType === 'free' ? 'Free Tier Filter' : 'Paid Tier (All)'}
              </p>
              <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {activeModel || 'No models loaded yet'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {eligibleModels.length > 0 ? (
              <div className="relative flex-1 sm:flex-none sm:min-w-[240px]">
                <select
                  aria-label="Select Gemini Model"
                  value={activeModel}
                  onChange={(e) => updateSettings({ selectedModel: e.target.value })}
                  className="w-full min-h-[44px] appearance-none rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] pl-3.5 pr-10 text-sm font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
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
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] text-xs font-medium text-zinc-800 dark:text-zinc-100 inline-flex items-center gap-2 whitespace-nowrap"
              >
                <KeyRound className="w-4 h-4 text-[#F5C451]" />
                <span>{hasApiKey ? 'Load Models in Settings' : 'Configure API Key'}</span>
              </Link>
            )}

            {hasApiKey && (
              <button
                type="button"
                onClick={handleRefreshModels}
                disabled={modelsLoading}
                aria-label="Refresh available Gemini models"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] flex items-center justify-center text-zinc-700 dark:text-zinc-300 transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${modelsLoading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Step-Progress UI (Plan -> Scenes -> Preview) */}
      {(isGenerating || genProgress.stage === 'error') && (
        <section
          aria-live="polite"
          className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 space-y-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 sm:gap-4">
              {PIPELINE_STEPS.map((step, idx) => {
                const stepOrder = ['plan', 'scenes', 'preview'];
                const currentIdx = stepOrder.indexOf(genProgress.stage);
                const done = currentIdx > idx;
                const active = currentIdx === idx;
                return (
                  <div key={step.key} className="flex items-center gap-2">
                    <div
                      className={`w-7 h-7 rounded-lg text-xs font-mono font-bold flex items-center justify-center ${
                        done
                          ? 'bg-emerald-500/20 text-emerald-500'
                          : active
                            ? 'jexra-gradient text-zinc-950'
                            : 'bg-zinc-100 dark:bg-white/[0.06] text-zinc-400'
                      }`}
                    >
                      {done ? <CheckCircle2 className="w-4 h-4" /> : idx + 1}
                    </div>
                    <span
                      className={`text-xs sm:text-sm font-medium ${
                        active || done
                          ? 'text-zinc-900 dark:text-zinc-100'
                          : 'text-zinc-400 dark:text-zinc-500'
                      }`}
                    >
                      {step.label}
                    </span>
                    {idx < PIPELINE_STEPS.length - 1 && (
                      <span className="text-zinc-300 dark:text-zinc-700">/</span>
                    )}
                  </div>
                );
              })}
            </div>

            {isGenerating ? (
              <button
                type="button"
                onClick={handleCancelGeneration}
                className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.07] hover:bg-zinc-200 dark:hover:bg-white/[0.12] text-xs font-semibold text-zinc-800 dark:text-zinc-200"
              >
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={handleGenerate}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            )}
          </div>

          {isGenerating ? (
            <div className="flex items-center gap-2.5 text-xs sm:text-sm text-zinc-600 dark:text-zinc-300">
              <Loader2 className="w-4 h-4 animate-spin text-[#F5C451] shrink-0" />
              <span>{genProgress.message}</span>
              {genProgress.modelUsed && (
                <span className="text-xs font-mono text-zinc-400 ml-auto">
                  {genProgress.modelUsed}
                </span>
              )}
            </div>
          ) : (
            genError && (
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
            )
          )}
        </section>
      )}

      {/* PREVIEW PLAYER + SCENE LIST EDITOR (when generatedScene exists and not editing inputs) */}
      {draft.generatedScene && !showEditorPane ? (
        <div className="space-y-5">
          {/* Quick Aspect Switcher while previewing */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] px-4 py-3">
            <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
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
                    className={`min-h-[40px] px-3 rounded-lg text-xs font-mono font-medium border transition-colors ${
                      active
                        ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white'
                        : 'bg-zinc-50 dark:bg-[#09090b] text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-white/[0.08]'
                    }`}
                  >
                    {opt.label}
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
              className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-4 sm:p-5 space-y-3 shadow-sm"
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
                    className="rounded-xl bg-zinc-50 dark:bg-[#0d0e13] border border-zinc-200 dark:border-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3"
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

                    <div className="flex items-center gap-1 shrink-0">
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
                        className="min-h-[44px] px-3 rounded-xl bg-zinc-200/70 dark:bg-white/[0.07] hover:bg-zinc-200 dark:hover:bg-white/[0.14] text-xs font-medium text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5 text-[#F5C451]" />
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
                        className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-rose-500"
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
        /* INPUT / CONFIGURATION EDITOR */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Mode Tabs & Input */}
          <section className="lg:col-span-7 rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 sm:p-6 space-y-5 shadow-sm">
            {/* Mode Tabs: Idea / Script / Upload */}
            <div
              role="tablist"
              aria-label="Input mode"
              className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-zinc-100 dark:bg-[#09090b] border border-zinc-200/70 dark:border-white/[0.06]"
            >
              {MODE_TABS.map((tab) => {
                const active = draft.mode === tab.value;
                return (
                  <button
                    key={tab.value}
                    role="tab"
                    aria-selected={active}
                    type="button"
                    onClick={() => setDraft({ mode: tab.value })}
                    className={`min-h-[44px] rounded-lg text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
                      active
                        ? 'bg-white dark:bg-[#1c1d26] text-zinc-900 dark:text-zinc-50 shadow-sm'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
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
                className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] px-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
              />
            </div>

            {/* Tab Content */}
            {draft.mode === 'idea' && (
              <div>
                <label
                  htmlFor="proj-idea"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5"
                >
                  Describe your video idea (supports English, বাংলা, हिन्दी &amp; emoji)
                </label>
                <textarea
                  id="proj-idea"
                  rows={7}
                  placeholder="Describe the mood, camera motion, subjects, lighting, and story arc..."
                  value={draft.promptText}
                  onChange={(e) => setDraft({ promptText: e.target.value })}
                  className="w-full rounded-2xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] p-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60 resize-y"
                />
              </div>
            )}

            {draft.mode === 'script' && (
              <div>
                <label
                  htmlFor="proj-script"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5"
                >
                  Scene-by-scene script or narration
                </label>
                <textarea
                  id="proj-script"
                  rows={8}
                  placeholder="[0:00-0:05] Opening wide shot...&#10;Narration: ..."
                  value={draft.scriptText}
                  onChange={(e) => setDraft({ scriptText: e.target.value })}
                  className="w-full rounded-2xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] p-3.5 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60 resize-y"
                />
              </div>
            )}

            {draft.mode === 'upload' && (
              <div className="space-y-4">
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
                    className="w-full min-h-[180px] rounded-2xl border-2 border-dashed border-zinc-300 dark:border-white/[0.14] hover:border-[#F5C451]/60 bg-zinc-50 dark:bg-[#09090b] p-6 flex flex-col items-center justify-center text-center transition-colors duration-150"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-zinc-200/70 dark:bg-white/[0.06] flex items-center justify-center mb-3">
                      <Upload className="w-5 h-5 text-[#F5C451]" />
                    </div>
                    <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      Tap to upload a script or reference image
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      Text files become your script · Images stay in IndexedDB for canvas layers
                    </p>
                  </button>
                ) : (
                  <div className="rounded-2xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {draft.uploadedFileType === 'image' ? (
                          <ImageIcon className="w-5 h-5 text-[#60A5FA] shrink-0" />
                        ) : (
                          <FileText className="w-5 h-5 text-[#F5C451] shrink-0" />
                        )}
                        <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {draft.uploadedFileName}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIndexedDbPreviewUrl('');
                          setDraft({
                            uploadedFileName: '',
                            uploadedFileType: null,
                            uploadedImageId: '',
                            uploadedTextContent: '',
                            uploadedImageDataUrl: '',
                          });
                        }}
                        aria-label="Remove uploaded file"
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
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
                        className="w-full max-h-60 object-contain rounded-xl bg-black/40"
                      />
                    )}

                    {draft.uploadedFileType === 'image' && (
                      <div>
                        <label
                          htmlFor="upload-notes"
                          className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1"
                        >
                          Optional story prompt for this image
                        </label>
                        <input
                          id="upload-notes"
                          type="text"
                          placeholder="e.g., Showcase this product with bold kinetic headlines"
                          value={draft.promptText}
                          onChange={(e) => setDraft({ promptText: e.target.value })}
                          className="w-full min-h-[44px] rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.1] px-3 text-sm text-zinc-900 dark:text-zinc-100"
                        />
                      </div>
                    )}

                    {draft.uploadedFileType === 'text' && draft.uploadedTextContent && (
                      <pre className="max-h-48 overflow-y-auto rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.06] p-3 text-xs font-mono text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                        {draft.uploadedTextContent}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Right: Aspect Ratio, Duration & Generate Button */}
          <section className="lg:col-span-5 rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-5 sm:p-6 space-y-6 shadow-sm">
            {/* Aspect Ratio Chips */}
            <div>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-2.5">
                Aspect Ratio
              </p>
              <div className="grid grid-cols-4 gap-2">
                {ASPECT_OPTIONS.map((opt) => {
                  const active = draft.aspect === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleAspectChange(opt.value)}
                      className={`min-h-[44px] rounded-xl text-xs font-mono font-medium transition-colors duration-150 border ${
                        active
                          ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white'
                          : 'bg-zinc-50 dark:bg-[#09090b] text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-white/[0.08] hover:border-zinc-400 dark:hover:border-white/[0.2]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Duration Chips */}
            <div>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-2.5">
                Target Duration
              </p>
              <div className="flex flex-wrap gap-2">
                {DURATION_OPTIONS.map((opt) => {
                  const active = draft.duration === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDraft({ duration: opt.value })}
                      className={`min-h-[44px] px-3.5 rounded-xl text-xs font-medium transition-colors duration-150 border whitespace-nowrap ${
                        active
                          ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white'
                          : 'bg-zinc-50 dark:bg-[#09090b] text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-white/[0.08] hover:border-zinc-400 dark:hover:border-white/[0.2]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {draft.duration === 'custom' && (
                <div className="mt-3 flex items-center gap-3">
                  <Clock className="w-4 h-4 text-zinc-400 shrink-0" />
                  <input
                    type="number"
                    min={5}
                    max={180}
                    aria-label="Custom duration in seconds"
                    value={draft.customDurationSeconds}
                    onChange={(e) =>
                      setDraft({ customDurationSeconds: Number(e.target.value) || 30 })
                    }
                    className="w-28 min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] px-3 text-sm font-mono tabular-nums text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
                  />
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">seconds</span>
                </div>
              )}
            </div>

            {/* Output Summary Metadata */}
            <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.07] flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
              <span>Output Profile</span>
              <span>
                {settings.defaultResolution} · 30fps · {draft.aspect}
              </span>
            </div>

            {/* Enabled Generate Button */}
            <div className="pt-1 space-y-2.5">
              <button
                type="button"
                disabled={isGenerating}
                onClick={handleGenerate}
                className="w-full min-h-[48px] px-5 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold flex items-center justify-center gap-2 hover:opacity-90 transition-opacity disabled:opacity-60"
              >
                {isGenerating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Wand2 className="w-4 h-4" />
                )}
                <span>
                  {isGenerating
                    ? 'Generating Preview...'
                    : draft.generatedScene
                      ? 'Regenerate Preview'
                      : 'Generate'}
                </span>
              </button>

              <p className="text-center text-xs text-zinc-500 dark:text-zinc-400">
                Builds an editable multi-scene Canvas preview ready for MP4 export.
              </p>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
