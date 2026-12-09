'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  Pause,
  Play,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  createDefaultProjectAudioSettings,
  getAudioKeyForProject,
  loadProjectAudioSettings,
  type ProjectAudioSettings,
  saveProjectAudioSettings,
  subscribeProjectAudioChanges,
} from '@/lib/audio/audioStore';
import {
  createWebAudioContext,
  decodeAudioBlobDuration,
  decodeAudioBytes,
} from '@/lib/audio/mixer';
import type { SfxStyle } from '@/lib/audio/sfx';
import {
  discoverTtsModels,
  generateGeminiTtsAudio,
  MAX_VOICE_UPLOAD_BYTES,
  PREBUILT_GEMINI_VOICES,
  TtsQuotaError,
} from '@/lib/audio/tts';
import { resolveProjectNarrationText } from '@/lib/audio/autoVoice';
import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import type { GeminiModel } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';

export interface AudioControlsPanelProps {
  projectId?: string;
  defaultScriptText?: string;
  describeNarrations?: string[];
  availableModels: GeminiModel[];
  totalVideoDuration?: number;
  compact?: boolean;
  onAudioUpdated?: () => void;
}

const SFX_STYLE_OPTIONS: Array<{ value: SfxStyle; label: string }> = [
  { value: 'off', label: 'বন্ধ' },
  { value: 'subtle', label: 'হালকা' },
  { value: 'punchy', label: 'জোরালো' },
];

function formatDurationBn(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '00:00.0';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const t = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${t}`;
}

export function AudioControlsPanel({
  projectId,
  defaultScriptText,
  describeNarrations,
  availableModels,
  totalVideoDuration = 0,
  compact = false,
  onAudioUpdated,
}: AudioControlsPanelProps) {
  const audioKey = useMemo(() => getAudioKeyForProject(projectId), [projectId]);
  const ttsModels = useMemo(() => discoverTtsModels(availableModels), [availableModels]);
  const autoVoiceOnCreate = useAppStore((s) => s.settings.autoVoiceOnCreate ?? true);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const [audioState, setAudioState] = useState<ProjectAudioSettings>(() =>
    createDefaultProjectAudioSettings(audioKey)
  );
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'ai' | 'upload'>('ai');
  const [narrationText, setNarrationText] = useState('');
  const [selectedTtsModel, setSelectedTtsModel] = useState('');
  const [ttsGenerating, setTtsGenerating] = useState(false);
  const [ttsStatusMsg, setTtsStatusMsg] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const [quotaHit, setQuotaHit] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [isPlayingVoice, setIsPlayingVoice] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortTtsRef = useRef<AbortController | null>(null);
  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const [hasEditedNarration, setHasEditedNarration] = useState(false);

  const fallbackSeedText = useMemo(() => {
    const script = (defaultScriptText || '').trim();
    if (script) return script;
    return resolveProjectNarrationText({
      mode: 'describe',
      describeNarrations,
    });
  }, [defaultScriptText, describeNarrations]);

  const stopVoicePreview = useCallback(() => {
    if (previewSrcRef.current) {
      try {
        previewSrcRef.current.onended = null;
        previewSrcRef.current.stop();
        previewSrcRef.current.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      previewSrcRef.current = null;
    }
    setIsPlayingVoice(false);
  }, []);

  useEffect(() => {
    return () => {
      abortTtsRef.current?.abort();
      stopVoicePreview();
      if (previewCtxRef.current) {
        void previewCtxRef.current.close().catch(() => undefined);
        previewCtxRef.current = null;
      }
    };
  }, [stopVoicePreview]);

  useEffect(() => {
    let active = true;
    const refreshFromDb = () => {
      void loadProjectAudioSettings(audioKey).then((loaded) => {
        if (!active) return;
        setAudioState(loaded);
        setLoadedKey(audioKey);
        if (loaded.voiceSource === 'upload') {
          setActiveTab('upload');
        }
        if (typeof loaded.voiceText === 'string' && loaded.voiceText.trim()) {
          setNarrationText(loaded.voiceText);
        } else if (fallbackSeedText) {
          setNarrationText((prev) => prev || fallbackSeedText);
        }
        if (loaded.voiceModel) {
          setSelectedTtsModel(loaded.voiceModel);
        }
      });
    };

    refreshFromDb();
    const unsub = subscribeProjectAudioChanges((changedKey) => {
      if (changedKey === audioKey) {
        refreshFromDb();
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [audioKey, fallbackSeedText]);

  const effectiveTtsModel = useMemo(() => {
    if (selectedTtsModel && ttsModels.some((m) => m.id === selectedTtsModel)) {
      return selectedTtsModel;
    }
    return ttsModels[0]?.id ?? '';
  }, [selectedTtsModel, ttsModels]);

  const effectiveNarrationText = useMemo(() => {
    if (narrationText || hasEditedNarration) return narrationText;
    return fallbackSeedText;
  }, [narrationText, hasEditedNarration, fallbackSeedText]);

  const persistAudioPatch = useCallback(
    async (patch: Partial<ProjectAudioSettings>) => {
      const next: ProjectAudioSettings = {
        ...audioState,
        ...patch,
        projectId: audioKey,
        updatedAt: new Date().toISOString(),
      };
      setAudioState(next);
      await saveProjectAudioSettings(next);
      onAudioUpdated?.();
    },
    [audioState, audioKey, onAudioUpdated]
  );

  const handleToggleSfx = () => {
    const nextEnabled = !audioState.sfxEnabled;
    const nextStyle: SfxStyle =
      nextEnabled && audioState.sfxStyle === 'off'
        ? 'subtle'
        : !nextEnabled
          ? audioState.sfxStyle
          : audioState.sfxStyle;
    void persistAudioPatch({
      sfxEnabled: nextEnabled,
      sfxStyle: nextStyle,
    });
  };

  const handleSelectSfxStyle = (style: SfxStyle) => {
    void persistAudioPatch({
      sfxStyle: style,
      sfxEnabled: style !== 'off',
    });
  };

  const handleGenerateAiVoice = async () => {
    const textToSpeak = effectiveNarrationText.trim();
    setVoiceError('');
    setQuotaHit(false);
    setTtsStatusMsg('');

    if (!textToSpeak) {
      setVoiceError('ভয়েস তৈরি করতে ন্যারেশন টেক্সট লিখুন।');
      return;
    }
    if (!effectiveTtsModel) {
      setVoiceError(
        'লোড করা মডেলের তালিকায় কোনো Gemini TTS মডেল পাওয়া যায়নি।'
      );
      return;
    }

    abortTtsRef.current?.abort();
    const controller = new AbortController();
    abortTtsRef.current = controller;
    stopVoicePreview();
    setTtsGenerating(true);

    try {
      const apiKey = await loadEncryptedApiKey();
      if (!apiKey) {
        throw new Error('সেটিংসে গিয়ে প্রথমে আপনার Gemini API কী সংরক্ষণ করুন।');
      }

      setTtsStatusMsg('AI ভয়েস তৈরি হচ্ছে...');
      const res = await generateGeminiTtsAudio({
        text: textToSpeak,
        modelId: effectiveTtsModel,
        voiceName: audioState.voiceName || 'Zephyr',
        style: audioState.voiceStyle || '',
        apiKey,
        signal: controller.signal,
        onStatus: (msg) => setTtsStatusMsg(msg),
      });

      const wavBlob = new Blob([res.bytes], { type: res.mimeType || 'audio/wav' });
      const decoded = await decodeAudioBlobDuration(wavBlob);

      await persistAudioPatch({
        voiceSource: 'ai',
        voiceText: textToSpeak,
        voiceModel: effectiveTtsModel,
        voiceName: audioState.voiceName || 'Zephyr',
        voiceStyle: audioState.voiceStyle || '',
        voiceMimeType: res.mimeType || 'audio/wav',
        voiceFileName: undefined,
        voiceDurationSec: decoded.durationSec,
        voiceBytes: res.bytes,
      });

      setTtsStatusMsg(
        res.cached
          ? 'সংরক্ষিত ক্যাশ থেকে ভয়েস লোড হয়েছে।'
          : 'AI ভয়েস তৈরি ও সংরক্ষণ সম্পন্ন হয়েছে।'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof TtsQuotaError) {
        setQuotaHit(true);
      }
      setVoiceError(
        err instanceof Error
          ? err.message
          : 'AI ভয়েস তৈরি করা যায়নি। আবার চেষ্টা করুন।'
      );
    } finally {
      setTtsGenerating(false);
    }
  };

  const handleUploadVoiceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (!file) return;

    setVoiceError('');
    setQuotaHit(false);
    setTtsStatusMsg('');

    if (file.size > MAX_VOICE_UPLOAD_BYTES) {
      setVoiceError('ফাইলের আকার ২৫ মেগাবাইটের বেশি হওয়া যাবে না।');
      return;
    }

    stopVoicePreview();
    setUploading(true);
    try {
      const decoded = await decodeAudioBlobDuration(file);
      await persistAudioPatch({
        voiceSource: 'upload',
        voiceFileName: file.name,
        voiceMimeType: file.type || 'audio/mpeg',
        voiceDurationSec: decoded.durationSec,
        voiceBytes: decoded.bytes,
      });
    } catch (err) {
      setVoiceError(
        err instanceof Error
          ? err.message
          : 'এই অডিও ফাইলটি পড়া যায়নি। অনুগ্রহ করে MP3, WAV, M4A, OGG বা WebM ফাইল দিন।'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleTogglePlayVoice = async () => {
    if (isPlayingVoice) {
      stopVoicePreview();
      return;
    }
    if (!audioState.voiceBytes) return;

    try {
      if (!previewCtxRef.current || previewCtxRef.current.state === 'closed') {
        previewCtxRef.current = createWebAudioContext();
      }
      const ctx = previewCtxRef.current;
      if (!ctx) {
        setVoiceError('এই ব্রাউজারে অডিও প্লেব্যাক সাপোর্ট নেই।');
        return;
      }
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const buf = await decodeAudioBytes(ctx, audioState.voiceBytes);
      stopVoicePreview();

      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1.5, audioState.voiceGain));
      src.connect(gain);
      gain.connect(ctx.destination);
      src.onended = () => {
        if (previewSrcRef.current === src) {
          previewSrcRef.current = null;
          setIsPlayingVoice(false);
        }
      };
      previewSrcRef.current = src;
      setIsPlayingVoice(true);
      src.start(0);
    } catch {
      setVoiceError('ভয়েস শোনানো যায়নি।');
      setIsPlayingVoice(false);
    }
  };

  const handleRemoveVoice = () => {
    stopVoicePreview();
    setVoiceError('');
    setTtsStatusMsg('');
    void persistAudioPatch({
      voiceSource: null,
      voiceBytes: undefined,
      voiceDurationSec: undefined,
      voiceFileName: undefined,
      voiceMimeType: undefined,
    });
  };

  const hasVoiceAudio = Boolean(
    audioState.voiceBytes && audioState.voiceBytes.byteLength > 0
  );
  const sfxActive = audioState.sfxEnabled && audioState.sfxStyle !== 'off';
  const voiceExceedsVideo =
    hasVoiceAudio &&
    totalVideoDuration > 0 &&
    (audioState.voiceDurationSec ?? 0) > totalVideoDuration + 0.05;

  return (
    <section
      aria-label="অডিও ও ভয়েস"
      data-loaded-key={loadedKey}
      className="rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Volume2 className="w-4 h-4 text-[#F5C451] shrink-0" />
          <h3 className="text-sm font-semibold text-[var(--jx-text)] truncate">
            অডিও ও ভয়েস
          </h3>
        </div>
        <span className="text-[11px] font-medium text-[var(--jx-text-3)] shrink-0">
          {hasVoiceAudio && sfxActive
            ? 'ভয়েস + সাউন্ড সহ প্রস্তুত'
            : hasVoiceAudio
              ? 'ভয়েস যুক্ত'
              : sfxActive
                ? 'সাউন্ড ইফেক্ট চালু'
                : 'নীরব'}
        </span>
      </div>

      {/* SECTION 1: সাউন্ড ইফেক্টস */}
      <div className="rounded-xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sliders className="w-3.5 h-3.5 text-[#60A5FA]" />
            <span className="text-xs font-semibold text-[var(--jx-text)]">
              সাউন্ড ইফেক্টস
            </span>
          </div>
          <button
            type="button"
            onClick={handleToggleSfx}
            aria-pressed={sfxActive}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors ${
              sfxActive
                ? 'bg-[#F5C451] text-zinc-950'
                : 'bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)]'
            }`}
          >
            {sfxActive ? 'চালু আছে' : 'বন্ধ'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="সাউন্ড ইফেক্টের ধরন">
          {SFX_STYLE_OPTIONS.map((opt) => {
            const active =
              opt.value === 'off'
                ? !audioState.sfxEnabled || audioState.sfxStyle === 'off'
                : audioState.sfxEnabled && audioState.sfxStyle === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleSelectSfxStyle(opt.value)}
                className={`min-h-[36px] rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] border border-[#F5C451]/60'
                    : 'bg-transparent text-[var(--jx-text-3)] hover:text-[var(--jx-text)] border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] font-medium text-[var(--jx-text-2)] shrink-0">
            ভলিউম
          </span>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.05}
            aria-label="সাউন্ড ইফেক্টস ভলিউম"
            value={audioState.sfxGain}
            disabled={!sfxActive}
            onChange={(e) => {
              void persistAudioPatch({ sfxGain: Number(e.target.value) });
            }}
            className="flex-1 h-1.5 rounded-lg accent-[#F5C451] cursor-pointer disabled:opacity-40"
          />
          <span className="w-10 text-right font-mono text-[11px] text-[var(--jx-text-2)]">
            {Math.round(audioState.sfxGain * 100)}%
          </span>
        </div>
      </div>

      {/* SECTION 2: ভয়েস */}
      <div className="rounded-xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mic className="w-3.5 h-3.5 text-[#F5C451]" />
            <span className="text-xs font-semibold text-[var(--jx-text)]">
              ভয়েস
            </span>
          </div>

          {/* Tabs: AI ভয়েস | আপলোড */}
          <div className="inline-flex rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-0.5">
            <button
              type="button"
              onClick={() => {
                setActiveTab('ai');
                setVoiceError('');
              }}
              className={`min-h-[30px] px-2.5 rounded-md text-xs font-medium transition-colors ${
                activeTab === 'ai'
                  ? 'bg-[#F5C451] text-zinc-950 font-semibold'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              AI ভয়েস
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('upload');
                setVoiceError('');
                setQuotaHit(false);
              }}
              className={`min-h-[30px] px-2.5 rounded-md text-xs font-medium transition-colors ${
                activeTab === 'upload'
                  ? 'bg-[#F5C451] text-zinc-950 font-semibold'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              আপলোড
            </button>
          </div>
        </div>

        {/* Auto-generate voice switch on Create */}
        <div className="flex items-center justify-between gap-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--jx-text)]">
              Create করলে ভয়েস অটো তৈরি হবে
            </p>
            <p className="text-[11px] text-[var(--jx-text-3)]">
              প্রতি Create-এ ১টা TTS অনুরোধ লাগে
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoVoiceOnCreate}
            aria-label="Create করলে ভয়েস অটো তৈরি হবে"
            onClick={() => updateSettings({ autoVoiceOnCreate: !autoVoiceOnCreate })}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] ${
              autoVoiceOnCreate ? 'bg-[#F5C451]' : 'bg-zinc-600/50'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-150 ${
                autoVoiceOnCreate ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Alignment & Timing Note */}
        <p className="text-[11px] leading-relaxed text-[var(--jx-text-3)]">
          বিঃদ্রঃ ভয়েস ০:০০ থেকে শুরু হয়; এই ভার্সনে দৃশ্য অনুযায়ী আলাদাভাবে সিঙ্ক করা নেই।
          {voiceExceedsVideo
            ? ' ভয়েসের দৈর্ঘ্য ভিডিওর চেয়ে বেশি হওয়ায় এক্সপোর্টে শেষ ফ্রেম ধরে রেখে দৈর্ঘ্য বাড়বে।'
            : ''}
        </p>

        {/* Active Voice Preview Card */}
        {hasVoiceAudio && (
          <div className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--jx-text)] truncate">
                  {audioState.voiceSource === 'upload'
                    ? audioState.voiceFileName || 'আপলোড করা ভয়েস'
                    : `AI ভয়েস (${audioState.voiceName || 'Zephyr'})`}
                </p>
                <p className="text-[11px] font-mono text-[var(--jx-text-3)]">
                  দৈর্ঘ্য: {formatDurationBn(audioState.voiceDurationSec)}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleTogglePlayVoice()}
                  className="min-h-[36px] px-3 rounded-lg bg-[#F5C451]/15 border border-[#F5C451]/35 text-xs font-semibold text-[#F5C451] inline-flex items-center gap-1.5 hover:bg-[#F5C451]/25 transition-colors"
                >
                  {isPlayingVoice ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>থামুন</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>শুনুন</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleRemoveVoice}
                  aria-label="ভয়েস বাদ দিন"
                  className="min-h-[36px] min-w-[36px] rounded-lg bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 flex items-center justify-center transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-[11px] font-medium text-[var(--jx-text-2)] shrink-0">
                ভয়েস ভলিউম
              </span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                aria-label="ভয়েস ভলিউম"
                value={audioState.voiceGain}
                onChange={(e) => {
                  void persistAudioPatch({ voiceGain: Number(e.target.value) });
                }}
                className="flex-1 h-1.5 rounded-lg accent-[#F5C451] cursor-pointer"
              />
              <span className="w-10 text-right font-mono text-[11px] text-[var(--jx-text-2)]">
                {Math.round(audioState.voiceGain * 100)}%
              </span>
            </div>
          </div>
        )}

        {/* TAB: AI ভয়েস */}
        {activeTab === 'ai' && (
          <div className="space-y-2.5">
            {ttsModels.length === 0 ? (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-2.5 text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                লোড করা মডেলের তালিকায় কোনো Gemini TTS মডেল পাওয়া যায়নি। সেটিংস থেকে আপনার API কী যাচাই করে মডেল তালিকা রিফ্রেশ করুন, অথবা নিজের ভয়েস আপলোড করুন।
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-[var(--jx-text-2)] mb-1">
                    TTS মডেল
                  </label>
                  <select
                    aria-label="Gemini TTS মডেল"
                    value={effectiveTtsModel}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedTtsModel(val);
                      void persistAudioPatch({ voiceModel: val });
                    }}
                    className="w-full min-h-[38px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 font-mono text-xs text-[var(--jx-text)] focus:outline-none"
                  >
                    {ttsModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-[var(--jx-text-2)] mb-1">
                    কণ্ঠস্বর (৩০টি)
                  </label>
                  <select
                    aria-label="কণ্ঠস্বর নির্বাচন করুন"
                    value={audioState.voiceName || 'Zephyr'}
                    onChange={(e) => {
                      void persistAudioPatch({ voiceName: e.target.value });
                    }}
                    className="w-full min-h-[38px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 text-xs text-[var(--jx-text)] focus:outline-none"
                  >
                    {PREBUILT_GEMINI_VOICES.map((voice) => (
                      <option key={voice} value={voice}>
                        {voice}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium text-[var(--jx-text-2)] mb-1">
                স্টাইল নির্দেশনা (ঐচ্ছিক)
              </label>
              <input
                type="text"
                value={audioState.voiceStyle || ''}
                onChange={(e) => {
                  void persistAudioPatch({ voiceStyle: e.target.value });
                }}
                placeholder="যেমন: শান্ত, স্পষ্ট ও উষ্ণ কণ্ঠে পড়ুন"
                className="w-full min-h-[38px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)] placeholder-[var(--jx-text-3)] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[var(--jx-text-2)] mb-1">
                ন্যারেশন টেক্সট
              </label>
              <textarea
                rows={compact ? 3 : 4}
                value={effectiveNarrationText}
                onChange={(e) => {
                  setHasEditedNarration(true);
                  setNarrationText(e.target.value);
                }}
                placeholder="যে কথাগুলো ভয়েস-ওভারে শোনাতে চান তা এখানে লিখুন বা পেস্ট করুন..."
                className="w-full rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2 text-xs leading-relaxed text-[var(--jx-text)] placeholder-[var(--jx-text-3)] resize-y focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={ttsGenerating || ttsModels.length === 0}
              onClick={() => void handleGenerateAiVoice()}
              className="w-full min-h-[42px] rounded-xl jexra-gradient text-zinc-950 text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-opacity"
            >
              {ttsGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{ttsStatusMsg || 'AI ভয়েস তৈরি হচ্ছে...'}</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {hasVoiceAudio && audioState.voiceSource === 'ai'
                      ? 'AI ভয়েস পুনরায় তৈরি করুন'
                      : 'AI ভয়েস তৈরি করুন'}
                  </span>
                </>
              )}
            </button>
          </div>
        )}

        {/* TAB: আপলোড */}
        {activeTab === 'upload' && (
          <div className="space-y-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.wav,.m4a,.ogg,.webm,audio/*"
              onChange={(e) => void handleUploadVoiceFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[46px] px-4 rounded-xl border border-dashed border-[var(--jx-border)] bg-[var(--jx-surface)] hover:border-[#F5C451]/60 text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              {uploading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#F5C451]" />
                  <span>অডিও ফাইল যাচাই করা হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4 text-[#F5C451]" />
                  <span>
                    {hasVoiceAudio && audioState.voiceSource === 'upload'
                      ? 'ভয়েস ফাইল পরিবর্তন করুন'
                      : 'অডিও ফাইল আপলোড করুন (.mp3, .wav, .m4a, .ogg, .webm)'}
                  </span>
                </>
              )}
            </button>
            <p className="text-[11px] text-[var(--jx-text-3)] leading-relaxed">
              সর্বোচ্চ ফাইল সাইজ ২৫ মেগাবাইট। আপলোড করা অডিও শুধু এই ডিভাইসের ব্রাউজারে সংরক্ষিত থাকবে।
            </p>
          </div>
        )}

        {/* Status / Quota Error Messages */}
        {ttsStatusMsg && !ttsGenerating && !voiceError && (
          <p className="text-[11px] text-emerald-500 font-medium">{ttsStatusMsg}</p>
        )}

        {voiceError && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/25 p-2.5 space-y-2 text-[11px] text-rose-400">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{voiceError}</p>
            </div>
            {quotaHit && (
              <div className="flex flex-wrap gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => void handleGenerateAiVoice()}
                  className="min-h-[32px] px-2.5 rounded-md bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold transition-colors"
                >
                  আবার চেষ্টা করুন
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('upload');
                    setQuotaHit(false);
                    setVoiceError('');
                  }}
                  className="min-h-[32px] px-2.5 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text)] font-semibold transition-colors"
                >
                  নিজের ভয়েস আপলোড করুন
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {!hasVoiceAudio && !sfxActive && (
        <div className="flex items-center gap-1.5 text-[11px] text-[var(--jx-text-3)]">
          <VolumeX className="w-3.5 h-3.5 shrink-0" />
          <span>বর্তমানে ভিডিওটি নীরব অবস্থায় প্রিভিউ ও এক্সপোর্ট হবে।</span>
        </div>
      )}
    </section>
  );
}
