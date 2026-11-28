'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  Clock,
  FileText,
  Image as ImageIcon,
  KeyRound,
  Lock,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { AspectRatio, DurationPreset, ProjectMode, ProjectSceneData } from '@/lib/types';
import { fetchGeminiModels, filterModelsByKeyType } from '@/services/gemini';
import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import { saveProjectDraft } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';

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
  const addToast = useAppStore((s) => s.addToast);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [savingDraft, setSavingDraft] = useState(false);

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
      file.type.startsWith('text/') ||
      /\.(txt|md|srt|vtt)$/i.test(file.name);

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
      const reader = new FileReader();
      reader.onload = () => {
        setDraft({
          uploadedFileName: file.name,
          uploadedFileType: 'image',
          uploadedImageDataUrl: typeof reader.result === 'string' ? reader.result : '',
          uploadedTextContent: '',
          title: draft.title || file.name.replace(/\.[^.]+$/, ''),
        });
        addToast({ type: 'success', title: `Attached ${file.name}` });
      };
      reader.readAsDataURL(file);
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSaveDraft = async () => {
    if (!user) return;
    const resolvedTitle =
      draft.title.trim() ||
      (draft.mode === 'idea' && draft.promptText.trim().slice(0, 42)) ||
      (draft.mode === 'script' && draft.scriptText.trim().slice(0, 42)) ||
      draft.uploadedFileName ||
      'Untitled Studio Draft';

    const resolvedDuration =
      draft.duration === 'custom'
        ? `${Math.max(5, Math.min(300, draft.customDurationSeconds || 30))}s`
        : draft.duration;

    const scenePayload: ProjectSceneData = {
      prompt: draft.promptText,
      script: draft.scriptText,
      uploadedFileName: draft.uploadedFileName || undefined,
      uploadedFileType: draft.uploadedFileType || undefined,
      uploadedTextPreview: draft.uploadedTextContent ? draft.uploadedTextContent.slice(0, 4000) : undefined,
      customDurationSeconds: draft.duration === 'custom' ? draft.customDurationSeconds : undefined,
      resolution: settings.defaultResolution,
      fps: settings.defaultFps,
      templateId: draft.templateId,
    };

    setSavingDraft(true);
    try {
      const saved = await saveProjectDraft(user.id, {
        id: draft.id,
        title: resolvedTitle,
        mode: draft.mode,
        aspect: draft.aspect,
        duration: resolvedDuration,
        model: activeModel || null,
        scene: scenePayload,
        status: 'draft',
      });
      setDraft({ id: saved.id, title: saved.title });
      addToast({
        type: 'success',
        title: 'Project draft saved',
        message: 'View or resume it anytime from your Profile.',
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Failed to save draft',
        message: err instanceof Error ? err.message : 'Check your Supabase connection.',
      });
    } finally {
      setSavingDraft(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            New Project
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
            Configure your scene input, model, aspect ratio, and duration.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSaveDraft}
          disabled={savingDraft}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.1] hover:bg-zinc-50 dark:hover:bg-white/[0.06] text-zinc-800 dark:text-zinc-100 text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150 disabled:opacity-60"
        >
          <Save className="w-4 h-4 text-[#F5C451]" />
          <span>{savingDraft ? 'Saving...' : draft.id ? 'Update Draft' : 'Save Draft'}</span>
        </button>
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
                Active Gemini Model · {settings.keyType === 'free' ? 'Free Tier Filter' : 'Paid Tier (All)'}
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

      {/* Main Editor Card */}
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
            <label htmlFor="proj-title" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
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
              <label htmlFor="proj-idea" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Describe your video idea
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
              <label htmlFor="proj-script" className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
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
                    Supports .txt, .md, .srt (max 200 KB) or PNG, JPG, WebP (max 4 MB)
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
                      onClick={() =>
                        setDraft({
                          uploadedFileName: '',
                          uploadedFileType: null,
                          uploadedTextContent: '',
                          uploadedImageDataUrl: '',
                        })
                      }
                      aria-label="Remove uploaded file"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {draft.uploadedFileType === 'image' && draft.uploadedImageDataUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={draft.uploadedImageDataUrl}
                      alt={draft.uploadedFileName}
                      referrerPolicy="no-referrer"
                      className="w-full max-h-60 object-contain rounded-xl bg-black/40"
                    />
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
                    onClick={() => setDraft({ aspect: opt.value })}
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
                  max={300}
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
              {settings.defaultResolution} · {settings.defaultFps}fps · {draft.aspect}
            </span>
          </div>

          {/* Disabled Generate Button */}
          <div className="pt-1">
            <button
              type="button"
              disabled
              aria-disabled="true"
              className="w-full min-h-[48px] px-5 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold flex items-center justify-center gap-2 opacity-50 cursor-not-allowed"
            >
              <Lock className="w-4 h-4" />
              <span>Generate — Coming in next step</span>
            </button>
            <p className="mt-2.5 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Video synthesis &amp; export arrive in the next milestone. Save drafts anytime.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
