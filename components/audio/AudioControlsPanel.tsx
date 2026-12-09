'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  createDefaultProjectAudioSettings,
  getAudioKeyForProject,
  loadProjectAudioSettings,
  type ProjectAudioSettings,
  resolveAiVoiceEnabled,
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
  generateGeminiVoicePreviewAudio,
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
  embedded?: boolean;
  onAudioUpdated?: () => void;
}

const SFX_STYLE_OPTIONS: Array<{ value: SfxStyle; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'subtle', label: 'Subtle' },
  { value: 'punchy', label: 'Punchy' },
];

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '00:00.0';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const t = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${t}`;
}

export function AudioControlsPanel(props: AudioControlsPanelProps) {
  const audioKey = useMemo(
    () => getAudioKeyForProject(props.projectId),
    [props.projectId]
  );
  return <AudioControlsPanelInner key={audioKey} audioKey={audioKey} {...props} />;
}

interface AudioControlsPanelInnerProps extends AudioControlsPanelProps {
  audioKey: string;
}

function AudioControlsPanelInner({
  audioKey,
  defaultScriptText,
  describeNarrations,
  availableModels,
  totalVideoDuration = 0,
  compact = false,
  embedded = false,
  onAudioUpdated,
}: AudioControlsPanelInnerProps) {
  const ttsModels = useMemo(() => discoverTtsModels(availableModels), [availableModels]);
  const autoVoiceOnCreate = useAppStore((s) => s.settings.autoVoiceOnCreate ?? true);

  const [audioState, setAudioState] = useState<ProjectAudioSettings>(() =>
    createDefaultProjectAudioSettings(audioKey)
  );
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [activeTab, setActiveTab] = useState<'ai' | 'upload'>('ai');

  // Voice Settings modal/sheet state
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);

  // Narration & TTS generation state
  const [narrationText, setNarrationText] = useState('');
  const [hasEditedNarration, setHasEditedNarration] = useState(false);
  const [selectedTtsModel, setSelectedTtsModel] = useState('');
  const [ttsGenerating, setTtsGenerating] = useState(false);
  const [ttsStatusMsg, setTtsStatusMsg] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const [quotaHit, setQuotaHit] = useState(false);

  // Character voice preview state
  const [loadingPreviewVoice, setLoadingPreviewVoice] = useState<string | null>(null);
  const [playingPreviewVoice, setPlayingPreviewVoice] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [previewQuotaHit, setPreviewQuotaHit] = useState(false);

  // Saved/uploaded voice playback & upload state
  const [isPlayingSavedVoice, setIsPlayingSavedVoice] = useState(false);
  const [uploading, setUploading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortTtsRef = useRef<AbortController | null>(null);
  const abortPreviewRef = useRef<AbortController | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const isMountedRef = useRef(true);
  const audioStateRef = useRef<ProjectAudioSettings>(audioState);
  const lastActiveSfxStyleRef = useRef<Exclude<SfxStyle, 'off'>>('subtle');

  const fallbackSeedText = useMemo(() => {
    const script = (defaultScriptText || '').trim();
    if (script) return script;
    return resolveProjectNarrationText({
      mode: 'describe',
      describeNarrations,
    });
  }, [defaultScriptText, describeNarrations]);

  const stopActiveSourceNode = useCallback(() => {
    if (activeSrcRef.current) {
      try {
        activeSrcRef.current.onended = null;
        activeSrcRef.current.stop();
        activeSrcRef.current.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      activeSrcRef.current = null;
    }
  }, []);

  const stopAllPlayback = useCallback(() => {
    stopActiveSourceNode();
    setIsPlayingSavedVoice(false);
    setPlayingPreviewVoice(null);
  }, [stopActiveSourceNode]);

  const stopPreviewRequestsAndPlayback = useCallback(() => {
    abortPreviewRef.current?.abort();
    abortPreviewRef.current = null;
    setLoadingPreviewVoice(null);
    stopAllPlayback();
  }, [stopAllPlayback]);

  // Cleanup on unmount (also runs automatically when key={audioKey} remounts)
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortTtsRef.current?.abort();
      abortPreviewRef.current?.abort();
      stopActiveSourceNode();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, [stopActiveSourceNode]);

  // Load & subscribe to project audio settings
  useEffect(() => {
    let active = true;

    const refreshFromDb = () => {
      void loadProjectAudioSettings(audioKey).then((loaded) => {
        if (!active) return;
        audioStateRef.current = loaded;
        setAudioState(loaded);
        setLoadedKey(audioKey);
        if (loaded.sfxStyle === 'subtle' || loaded.sfxStyle === 'punchy') {
          lastActiveSfxStyleRef.current = loaded.sfxStyle;
        }
        setActiveTab(loaded.voiceSource === 'upload' ? 'upload' : 'ai');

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

  // Escape key closes Voice Settings sheet/modal
  useEffect(() => {
    if (!voiceSettingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setVoiceSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [voiceSettingsOpen]);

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
        ...audioStateRef.current,
        ...patch,
        projectId: audioKey,
        updatedAt: new Date().toISOString(),
      };
      audioStateRef.current = next;
      setAudioState(next);
      await saveProjectAudioSettings(next);
      onAudioUpdated?.();
    },
    [audioKey, onAudioUpdated]
  );

  const ensureAudioContext = useCallback(async (): Promise<AudioContext | null> => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      audioCtxRef.current = createWebAudioContext();
    }
    const ctx = audioCtxRef.current;
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx;
  }, []);

  const playAudioBytes = useCallback(
    async (
      bytes: ArrayBuffer,
      gainValue: number,
      onStarted: () => void,
      onEnded: () => void
    ) => {
      const ctx = await ensureAudioContext();
      if (!ctx) {
        throw new Error('Audio playback is not supported in this browser.');
      }
      const buf = await decodeAudioBytes(ctx, bytes);
      stopAllPlayback();

      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1.5, gainValue));
      src.connect(gain);
      gain.connect(ctx.destination);
      src.onended = () => {
        if (activeSrcRef.current === src) {
          activeSrcRef.current = null;
          onEnded();
        }
      };
      activeSrcRef.current = src;
      onStarted();
      src.start(0);
    },
    [ensureAudioContext, stopAllPlayback]
  );

  // Derived audio flags
  const sfxActive = audioState.sfxEnabled && audioState.sfxStyle !== 'off';
  const aiVoiceOn = resolveAiVoiceEnabled(audioState, autoVoiceOnCreate);
  const selectedVoiceName = audioState.voiceName || 'Zephyr';

  const hasSavedAiVoice = Boolean(
    audioState.voiceSource === 'ai' &&
      audioState.voiceBytes &&
      audioState.voiceBytes.byteLength > 0
  );
  const hasUploadedVoice = Boolean(
    audioState.voiceSource === 'upload' &&
      audioState.voiceBytes &&
      audioState.voiceBytes.byteLength > 0
  );
  const hasActivePlayableVoice =
    hasUploadedVoice || (hasSavedAiVoice && aiVoiceOn);

  const voiceExceedsVideo =
    hasActivePlayableVoice &&
    totalVideoDuration > 0 &&
    (audioState.voiceDurationSec ?? 0) > totalVideoDuration + 0.05;

  const uploadedExceedsVideo =
    hasUploadedVoice &&
    totalVideoDuration > 0 &&
    (audioState.voiceDurationSec ?? 0) > totalVideoDuration + 0.05;

  // Handlers: Sound Effects
  const handleToggleSfx = () => {
    if (sfxActive) {
      if (audioState.sfxStyle === 'subtle' || audioState.sfxStyle === 'punchy') {
        lastActiveSfxStyleRef.current = audioState.sfxStyle;
      }
      void persistAudioPatch({
        sfxEnabled: false,
      });
      return;
    }
    const restoredStyle =
      audioState.sfxStyle === 'subtle' || audioState.sfxStyle === 'punchy'
        ? audioState.sfxStyle
        : lastActiveSfxStyleRef.current;
    void persistAudioPatch({
      sfxEnabled: true,
      sfxStyle: restoredStyle,
    });
  };

  const handleSelectSfxStyle = (style: SfxStyle) => {
    if (!sfxActive) return;
    if (style === 'off') {
      void persistAudioPatch({
        sfxEnabled: false,
        sfxStyle: 'off',
      });
      return;
    }
    lastActiveSfxStyleRef.current = style;
    void persistAudioPatch({
      sfxEnabled: true,
      sfxStyle: style,
    });
  };

  // Handlers: Voice Tabs & AI Voice ON/OFF
  const handleSelectVoiceTab = (tab: 'ai' | 'upload') => {
    if (tab === activeTab) return;
    stopPreviewRequestsAndPlayback();
    setVoiceError('');
    setQuotaHit(false);
    setPreviewError('');
    setPreviewQuotaHit(false);
    setActiveTab(tab);
  };

  const handleToggleAiVoice = () => {
    const nextEnabled = !aiVoiceOn;
    if (!nextEnabled) {
      abortTtsRef.current?.abort();
      stopPreviewRequestsAndPlayback();
      setVoiceSettingsOpen(false);
      setPreviewError('');
      setPreviewQuotaHit(false);
    }
    void persistAudioPatch({
      aiVoiceEnabled: nextEnabled,
    });
  };

  // Handlers: Voice Character Selection & Preview
  const handleSelectVoiceCharacter = (voice: string) => {
    setPreviewError('');
    setPreviewQuotaHit(false);
    void persistAudioPatch({
      voiceName: voice,
    });
  };

  const handleToggleCharacterPreview = async (voice: string) => {
    // Clicking Stop on the currently playing character stops playback immediately
    if (playingPreviewVoice === voice) {
      stopPreviewRequestsAndPlayback();
      return;
    }

    // Clicking the currently loading character cancels the pending request
    if (loadingPreviewVoice === voice) {
      stopPreviewRequestsAndPlayback();
      return;
    }

    setPreviewError('');
    setPreviewQuotaHit(false);

    if (!effectiveTtsModel) {
      setPreviewError(
        'No Gemini TTS model found in your loaded models. Refresh models in Settings first.'
      );
      return;
    }

    stopPreviewRequestsAndPlayback();
    const controller = new AbortController();
    abortPreviewRef.current = controller;
    setLoadingPreviewVoice(voice);

    try {
      const apiKey = (await loadEncryptedApiKey()) ?? '';
      const res = await generateGeminiVoicePreviewAudio({
        voiceName: voice,
        modelId: effectiveTtsModel,
        apiKey,
        signal: controller.signal,
      });

      if (controller.signal.aborted || !isMountedRef.current) return;

      setLoadingPreviewVoice(null);
      await playAudioBytes(
        res.bytes,
        audioStateRef.current.voiceGain,
        () => {
          setPlayingPreviewVoice(voice);
        },
        () => {
          setPlayingPreviewVoice((curr) => (curr === voice ? null : curr));
        }
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof TtsQuotaError) {
        setPreviewQuotaHit(true);
      }
      setPreviewError(
        err instanceof Error
          ? err.message
          : `Could not preview ${voice}. Please try again.`
      );
    } finally {
      if (abortPreviewRef.current === controller) {
        abortPreviewRef.current = null;
        setLoadingPreviewVoice((curr) => (curr === voice ? null : curr));
      }
    }
  };

  // Handlers: Generate AI Narration
  const handleGenerateAiVoice = async () => {
    const textToSpeak = effectiveNarrationText.trim();
    setVoiceError('');
    setQuotaHit(false);
    setTtsStatusMsg('');

    if (!textToSpeak) {
      setVoiceError('Enter narration text to generate a voice-over.');
      return;
    }
    if (!effectiveTtsModel) {
      setVoiceError('No Gemini TTS model found in the loaded model list.');
      return;
    }

    abortTtsRef.current?.abort();
    const controller = new AbortController();
    abortTtsRef.current = controller;
    stopPreviewRequestsAndPlayback();
    setTtsGenerating(true);

    try {
      const apiKey = await loadEncryptedApiKey();
      if (!apiKey) {
        throw new Error('Save your Gemini API key in Settings first.');
      }

      setTtsStatusMsg('Generating AI voice...');
      const res = await generateGeminiTtsAudio({
        text: textToSpeak,
        modelId: effectiveTtsModel,
        voiceName: selectedVoiceName,
        style: audioStateRef.current.voiceStyle || '',
        apiKey,
        signal: controller.signal,
        onStatus: (msg) => setTtsStatusMsg(msg),
      });

      const wavBlob = new Blob([res.bytes], { type: res.mimeType || 'audio/wav' });
      const decoded = await decodeAudioBlobDuration(wavBlob);

      await persistAudioPatch({
        aiVoiceEnabled: true,
        voiceSource: 'ai',
        voiceText: textToSpeak,
        voiceModel: effectiveTtsModel,
        voiceName: selectedVoiceName,
        voiceStyle: audioStateRef.current.voiceStyle || '',
        voiceMimeType: res.mimeType || 'audio/wav',
        voiceFileName: undefined,
        voiceDurationSec: decoded.durationSec,
        voiceBytes: res.bytes,
      });

      setTtsStatusMsg(
        res.cached ? 'Loaded voice from cache.' : 'AI voice generated and saved.'
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof TtsQuotaError) {
        setQuotaHit(true);
      }
      setVoiceError(
        err instanceof Error
          ? err.message
          : 'Could not generate AI voice. Please try again.'
      );
    } finally {
      setTtsGenerating(false);
    }
  };

  // Handlers: Upload Voice & Saved Playback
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
      setVoiceError('File size cannot exceed 25 MB.');
      return;
    }

    stopPreviewRequestsAndPlayback();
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
          : 'Could not read this audio file. Please choose an MP3, WAV, M4A, OGG, or WebM file.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleTogglePlaySavedVoice = async () => {
    if (isPlayingSavedVoice) {
      stopAllPlayback();
      return;
    }
    if (!audioState.voiceBytes) return;

    try {
      stopPreviewRequestsAndPlayback();
      await playAudioBytes(
        audioState.voiceBytes,
        audioState.voiceGain,
        () => setIsPlayingSavedVoice(true),
        () => setIsPlayingSavedVoice(false)
      );
    } catch {
      setVoiceError('Could not play voice preview.');
      setIsPlayingSavedVoice(false);
    }
  };

  const handleRemoveVoice = () => {
    stopPreviewRequestsAndPlayback();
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

  const headerStatusText = useMemo(() => {
    if (hasActivePlayableVoice && sfxActive) return 'Voice + SFX ready';
    if (hasActivePlayableVoice) {
      return hasUploadedVoice ? 'Uploaded voice' : 'AI voice ready';
    }
    if (sfxActive) return 'SFX only';
    return 'Muted';
  }, [hasActivePlayableVoice, hasUploadedVoice, sfxActive]);

  return (
    <section
      aria-label="Audio & Voice"
      data-loaded-key={loadedKey}
      className={
        embedded
          ? 'space-y-4'
          : 'rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4'
      }
    >
      {/* Panel Header (shown standalone; embedded parent already renders section header) */}
      {!embedded && (
        <div className="flex items-center justify-between gap-2 pb-1">
          <div className="flex items-center gap-2 min-w-0">
            <Volume2 className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <h3 className="text-sm font-semibold text-[var(--jx-text)] truncate">
              Audio &amp; Voice
            </h3>
          </div>
          <span className="text-[11px] font-medium text-[var(--jx-text-3)] shrink-0">
            {headerStatusText}
          </span>
        </div>
      )}

      {/* =====================================================================
          SECTION A: SOUND EFFECTS
         ===================================================================== */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Sliders className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--jx-text)]">
                Sound Effects
              </p>
              <p className="text-[11px] text-[var(--jx-text-3)]">
                Scene transitions &amp; subtle kinetic cues
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={sfxActive}
            aria-label="Sound Effects"
            onClick={handleToggleSfx}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-150 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              sfxActive ? 'bg-[var(--jx-accent)]' : 'bg-zinc-600/45'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-150 motion-reduce:transition-none ${
                sfxActive ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* SFX Style + Volume controls cleanly disabled when OFF */}
        <div
          className={`space-y-3 transition-opacity duration-150 motion-reduce:transition-none ${
            sfxActive ? 'opacity-100' : 'opacity-45'
          }`}
        >
          <div
            className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-1"
            role="radiogroup"
            aria-label="Sound effect style"
          >
            {SFX_STYLE_OPTIONS.map((opt) => {
              const active =
                opt.value === 'off'
                  ? !sfxActive
                  : sfxActive && audioState.sfxStyle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!sfxActive}
                  onClick={() => handleSelectSfxStyle(opt.value)}
                  className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] disabled:cursor-not-allowed ${
                    active
                      ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] shadow-xs border border-[var(--jx-border)] font-semibold'
                      : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)] border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 min-h-[36px]">
            <label
              htmlFor={`sfx-volume-${audioKey}`}
              className="text-[11px] font-medium text-[var(--jx-text-2)] shrink-0"
            >
              Volume
            </label>
            <input
              id={`sfx-volume-${audioKey}`}
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              aria-label="Sound effects volume"
              value={audioState.sfxGain}
              disabled={!sfxActive}
              onChange={(e) => {
                void persistAudioPatch({ sfxGain: Number(e.target.value) });
              }}
              className="flex-1 h-2 rounded-lg accent-[var(--jx-accent)] cursor-pointer disabled:cursor-not-allowed"
            />
            <span className="w-11 text-right font-mono tabular-nums text-[11px] text-[var(--jx-text-2)]">
              {Math.round(audioState.sfxGain * 100)}%
            </span>
          </div>
        </div>
      </div>

      {/* Hairline section divider */}
      <div className="border-t border-[var(--jx-border)]" />

      {/* =====================================================================
          SECTION B: VOICE SEGMENTED TABS (AI Voice | Upload Voice)
         ===================================================================== */}
      <div className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Mic className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <span className="text-xs font-semibold text-[var(--jx-text)]">
              Voice
            </span>
          </div>
          <span className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
            {hasUploadedVoice
              ? `${formatDuration(audioState.voiceDurationSec)} uploaded`
              : hasSavedAiVoice
                ? aiVoiceOn
                  ? `${selectedVoiceName} · ${formatDuration(audioState.voiceDurationSec)}`
                  : `${selectedVoiceName} saved (off)`
                : aiVoiceOn
                  ? selectedVoiceName
                  : 'Off'}
          </span>
        </div>

        {/* Segmented Control */}
        <div
          role="tablist"
          aria-label="Voice source"
          className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ai'}
            onClick={() => handleSelectVoiceTab('ai')}
            className={`min-h-[40px] px-3 rounded-lg text-xs transition-all duration-150 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              activeTab === 'ai'
                ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] font-semibold shadow-xs border border-[var(--jx-border)]'
                : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)] font-medium border border-transparent'
            }`}
          >
            AI Voice
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'upload'}
            onClick={() => handleSelectVoiceTab('upload')}
            className={`min-h-[40px] px-3 rounded-lg text-xs transition-all duration-150 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
              activeTab === 'upload'
                ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] font-semibold shadow-xs border border-[var(--jx-border)]'
                : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)] font-medium border border-transparent'
            }`}
          >
            Upload Voice
          </button>
        </div>

        {/* ===================================================================
            TAB PANEL 1: AI VOICE
           =================================================================== */}
        {activeTab === 'ai' && (
          <div role="tabpanel" aria-label="AI Voice" className="space-y-3.5">
            {/* C. AI Voice ON/OFF Toggle */}
            <div className="flex items-center justify-between gap-3 py-1">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--jx-text)]">
                  AI Voice
                </p>
                <p className="text-[11px] text-[var(--jx-text-3)] leading-snug">
                  {aiVoiceOn
                    ? 'On — generates & plays AI narration for this video'
                    : 'Off — skips AI narration in Create, Preview & Export'}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={aiVoiceOn}
                aria-label="AI Voice"
                onClick={handleToggleAiVoice}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-150 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  aiVoiceOn ? 'bg-[var(--jx-accent)]' : 'bg-zinc-600/45'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform duration-150 motion-reduce:transition-none ${
                    aiVoiceOn ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {!aiVoiceOn ? (
              <div className="rounded-xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] px-3.5 py-3 text-[11px] leading-relaxed text-[var(--jx-text-2)]">
                {hasSavedAiVoice
                  ? `AI voice is turned off for this project. Your saved ${selectedVoiceName} narration (${formatDuration(audioState.voiceDurationSec)}) is preserved and will resume if you turn AI Voice back on.`
                  : 'AI voice is turned off. Turn it on to pick a character voice or configure narration settings.'}
              </div>
            ) : (
              <div className="space-y-3.5">
                {/* Compact Saved AI Narration Playback Row (when already generated) */}
                {hasSavedAiVoice && (
                  <div className="rounded-xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] px-3 py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[var(--jx-text)] truncate">
                        Saved narration · {selectedVoiceName}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)]">
                        {formatDuration(audioState.voiceDurationSec)}
                        {voiceExceedsVideo ? ' · holds final frame on export' : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleTogglePlaySavedVoice()}
                        className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 hover:border-[var(--jx-accent)]/60 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                      >
                        {isPlayingSavedVoice ? (
                          <>
                            <Square className="w-3 h-3 fill-current text-[var(--jx-accent)]" />
                            <span>Stop</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                            <span>Play</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleRemoveVoice}
                        aria-label="Remove saved AI voice"
                        className="min-h-[36px] min-w-[36px] rounded-lg text-[var(--jx-text-3)] hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* D. Voice Character Header + E. Voice Settings Trigger */}
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-xs font-semibold text-[var(--jx-text)]">
                      Voice Character
                    </h4>
                    <p className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
                      Selected: <span className="font-medium text-[var(--jx-text-2)]">{selectedVoiceName}</span> · {PREBUILT_GEMINI_VOICES.length} voices
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setVoiceSettingsOpen(true)}
                    className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/50 text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 transition-colors duration-150 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                    <span>Voice Settings</span>
                  </button>
                </div>

                {/* Preview Error Banner */}
                {previewError && (
                  <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 space-y-2 text-[11px] text-rose-400">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <p className="flex-1 leading-relaxed">{previewError}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewError('');
                          setPreviewQuotaHit(false);
                        }}
                        aria-label="Dismiss preview error"
                        className="p-0.5 rounded hover:bg-rose-500/20 text-rose-300"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {previewQuotaHit && (
                      <button
                        type="button"
                        onClick={() => handleSelectVoiceTab('upload')}
                        className="min-h-[32px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text)] font-medium transition-colors"
                      >
                        Switch to Upload Voice
                      </button>
                    )}
                  </div>
                )}

                {/* 30-Voice Character Selector Grid (NO nested buttons) */}
                <div
                  role="listbox"
                  aria-label="Gemini voice characters"
                  className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-1.5 max-h-[296px] overflow-y-auto pr-0.5"
                >
                  {PREBUILT_GEMINI_VOICES.map((voice) => {
                    const isSelected = selectedVoiceName === voice;
                    const isLoadingThis = loadingPreviewVoice === voice;
                    const isPlayingThis = playingPreviewVoice === voice;

                    return (
                      <div
                        key={voice}
                        className={`flex items-center rounded-xl border transition-colors duration-150 motion-reduce:transition-none ${
                          isSelected
                            ? 'bg-[var(--jx-surface-2)] border-[var(--jx-accent)]/70'
                            : 'bg-[var(--jx-surface)] border-[var(--jx-border)] hover:border-[var(--jx-text-3)]/40'
                        }`}
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => handleSelectVoiceCharacter(voice)}
                          className="flex-1 min-w-0 min-h-[44px] pl-3 pr-1.5 py-2 flex items-center gap-2 text-left rounded-l-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
                        >
                          <span
                            className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                              isSelected
                                ? 'bg-[var(--jx-accent)] border-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                                : 'border-[var(--jx-border)] bg-transparent'
                            }`}
                            aria-hidden="true"
                          >
                            {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <span
                            className={`text-xs truncate ${
                              isSelected
                                ? 'font-semibold text-[var(--jx-text)]'
                                : 'font-medium text-[var(--jx-text-2)]'
                            }`}
                          >
                            {voice}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleCharacterPreview(voice)}
                          aria-label={
                            isLoadingThis
                              ? `Cancel ${voice} preview`
                              : isPlayingThis
                                ? `Stop ${voice} preview`
                                : `Preview ${voice}`
                          }
                          title={
                            isPlayingThis
                              ? `Stop ${voice}`
                              : `Preview ${voice}`
                          }
                          className={`mr-1 min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center shrink-0 transition-colors duration-150 motion-reduce:transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                            isPlayingThis
                              ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                              : isLoadingThis
                                ? 'bg-[var(--jx-surface-2)] text-[var(--jx-accent)]'
                                : 'text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]'
                          }`}
                        >
                          {isLoadingThis ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isPlayingThis ? (
                            <Square className="w-3 h-3 fill-current" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Compact generation status notice if user generated in sheet */}
                {ttsStatusMsg && !ttsGenerating && !voiceError && (
                  <p className="text-[11px] text-emerald-500 font-medium">
                    {ttsStatusMsg}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB PANEL 2: UPLOAD VOICE
           =================================================================== */}
        {activeTab === 'upload' && (
          <div role="tabpanel" aria-label="Upload Voice" className="space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.wav,.m4a,.ogg,.webm,audio/*"
              onChange={(e) => void handleUploadVoiceFile(e)}
              className="hidden"
            />

            {hasUploadedVoice ? (
              <div className="rounded-xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-3 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--jx-text)] truncate">
                      {audioState.voiceFileName || 'Uploaded audio'}
                    </p>
                    <p className="text-[11px] font-mono tabular-nums text-[var(--jx-text-3)] mt-0.5">
                      {formatDuration(audioState.voiceDurationSec)}
                      {uploadedExceedsVideo
                        ? ' · longer than video (holds final frame)'
                        : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleRemoveVoice}
                    aria-label="Remove uploaded voice"
                    className="min-h-[36px] min-w-[36px] rounded-lg text-[var(--jx-text-3)] hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTogglePlaySavedVoice()}
                    className="min-h-[42px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/60 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    {isPlayingSavedVoice ? (
                      <>
                        <Pause className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                        <span>Stop</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                        <span>Play</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[42px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/60 text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    {uploading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)]" />
                        <span>Reading...</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 text-[var(--jx-text-2)]" />
                        <span>Replace</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-3 min-h-[36px]">
                  <label
                    htmlFor={`upload-voice-volume-${audioKey}`}
                    className="text-[11px] font-medium text-[var(--jx-text-2)] shrink-0"
                  >
                    Voice volume
                  </label>
                  <input
                    id={`upload-voice-volume-${audioKey}`}
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    aria-label="Uploaded voice volume"
                    value={audioState.voiceGain}
                    onChange={(e) => {
                      void persistAudioPatch({ voiceGain: Number(e.target.value) });
                    }}
                    className="flex-1 h-2 rounded-lg accent-[var(--jx-accent)] cursor-pointer"
                  />
                  <span className="w-11 text-right font-mono tabular-nums text-[11px] text-[var(--jx-text-2)]">
                    {Math.round(audioState.voiceGain * 100)}%
                  </span>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-[var(--jx-border)] bg-[var(--jx-surface-2)]/60 hover:border-[var(--jx-accent)]/60 text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                      <span>Checking audio file...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4 text-[var(--jx-accent)]" />
                      <span>Upload Audio</span>
                    </>
                  )}
                </button>
                <p className="text-[11px] text-[var(--jx-text-3)] leading-relaxed">
                  MP3, WAV, M4A, OGG, or WebM up to 25 MB. Stored privately in this browser.
                </p>
              </div>
            )}

            {voiceError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 flex items-start gap-2 text-[11px] text-rose-400">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{voiceError}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Silent video footer notice when neither playable voice nor SFX is active */}
      {!hasActivePlayableVoice && !sfxActive && (
        <div className="flex items-center gap-1.5 pt-1 text-[11px] text-[var(--jx-text-3)]">
          <VolumeX className="w-3.5 h-3.5 shrink-0" />
          <span>Video currently previews and exports silent.</span>
        </div>
      )}

      {/* =====================================================================
          SECTION E: VOICE SETTINGS MODAL / MOBILE BOTTOM SHEET
         ===================================================================== */}
      {voiceSettingsOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/65 jx-backdrop-enter flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Voice Settings"
          onClick={() => setVoiceSettingsOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[88dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4 shadow-2xl jx-sheet-enter"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile bottom-sheet drag indicator */}
            <div
              className="sm:hidden w-10 h-1 rounded-full bg-[var(--jx-border)] mx-auto"
              aria-hidden="true"
            />

            {/* Header */}
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[var(--jx-text)]">
                  Voice Settings
                </h3>
                <p className="text-[11px] text-[var(--jx-text-3)]">
                  Character: <span className="font-medium text-[var(--jx-text-2)]">{selectedVoiceName}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVoiceSettingsOpen(false)}
                aria-label="Close voice settings"
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Gemini TTS Model Selector */}
            {ttsModels.length === 0 ? (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-[11px] text-amber-700 dark:text-amber-300 leading-relaxed">
                No Gemini TTS model found in your loaded models. Verify your API key and refresh models in Settings, or switch to Upload Voice.
              </div>
            ) : (
              <div>
                <label
                  htmlFor={`tts-model-${audioKey}`}
                  className="block text-[11px] font-medium text-[var(--jx-text-2)] mb-1.5"
                >
                  Gemini TTS model
                </label>
                <select
                  id={`tts-model-${audioKey}`}
                  aria-label="Gemini TTS model"
                  value={effectiveTtsModel}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedTtsModel(val);
                    void persistAudioPatch({ voiceModel: val });
                  }}
                  className="w-full min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 font-mono text-xs text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  {ttsModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Voice Volume Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`ai-voice-volume-${audioKey}`}
                  className="text-[11px] font-medium text-[var(--jx-text-2)]"
                >
                  Voice volume
                </label>
                <span className="font-mono tabular-nums text-[11px] text-[var(--jx-text-2)]">
                  {Math.round(audioState.voiceGain * 100)}%
                </span>
              </div>
              <input
                id={`ai-voice-volume-${audioKey}`}
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                aria-label="AI voice volume"
                value={audioState.voiceGain}
                onChange={(e) => {
                  void persistAudioPatch({ voiceGain: Number(e.target.value) });
                }}
                className="w-full h-2 rounded-lg accent-[var(--jx-accent)] cursor-pointer"
              />
            </div>

            {/* Voice Style Instruction */}
            <div>
              <label
                htmlFor={`voice-style-${audioKey}`}
                className="block text-[11px] font-medium text-[var(--jx-text-2)] mb-1.5"
              >
                Voice style instruction (optional)
              </label>
              <input
                id={`voice-style-${audioKey}`}
                type="text"
                value={audioState.voiceStyle || ''}
                onChange={(e) => {
                  void persistAudioPatch({ voiceStyle: e.target.value });
                }}
                placeholder="e.g. Calm, clear, and warm tone"
                className="w-full min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)] placeholder-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
            </div>

            {/* Narration Text */}
            <div>
              <label
                htmlFor={`narration-text-${audioKey}`}
                className="block text-[11px] font-medium text-[var(--jx-text-2)] mb-1.5"
              >
                Narration text
              </label>
              <textarea
                id={`narration-text-${audioKey}`}
                rows={compact ? 4 : 5}
                value={effectiveNarrationText}
                onChange={(e) => {
                  setHasEditedNarration(true);
                  setNarrationText(e.target.value);
                }}
                placeholder="Type or paste the narration for your voice-over..."
                className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 text-xs leading-relaxed text-[var(--jx-text)] placeholder-[var(--jx-text-3)] resize-y focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
              <p className="mt-1.5 text-[11px] text-[var(--jx-text-3)] leading-relaxed">
                Voice plays from 0:00 across the timeline.
                {voiceExceedsVideo
                  ? ' Narration exceeds current video length, so export will hold the last frame.'
                  : ''}
              </p>
            </div>

            {/* Generate / Regenerate Button */}
            <button
              type="button"
              disabled={ttsGenerating || ttsModels.length === 0}
              onClick={() => void handleGenerateAiVoice()}
              className="w-full min-h-[44px] rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {ttsGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{ttsStatusMsg || 'Generating AI voice...'}</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {hasSavedAiVoice ? 'Regenerate AI Voice' : 'Generate AI Voice'}
                  </span>
                </>
              )}
            </button>

            {/* Saved AI Voice Playback inside sheet */}
            {hasSavedAiVoice && (
              <div className="pt-2 border-t border-[var(--jx-border)] flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono tabular-nums text-[var(--jx-text-2)]">
                  Saved audio · {formatDuration(audioState.voiceDurationSec)}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleTogglePlaySavedVoice()}
                    className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
                  >
                    {isPlayingSavedVoice ? (
                      <>
                        <Square className="w-3 h-3 fill-current text-[var(--jx-accent)]" />
                        <span>Stop</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                        <span>Play</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveVoice}
                    aria-label="Remove generated voice"
                    className="min-h-[36px] min-w-[36px] rounded-lg text-[var(--jx-text-3)] hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Status & Error Recovery */}
            {ttsStatusMsg && !ttsGenerating && !voiceError && (
              <p className="text-[11px] text-emerald-500 font-medium">
                {ttsStatusMsg}
              </p>
            )}

            {voiceError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 space-y-2 text-[11px] text-rose-400">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{voiceError}</p>
                </div>
                {quotaHit && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleGenerateAiVoice()}
                      className="min-h-[34px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold transition-colors"
                    >
                      Try again
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setVoiceSettingsOpen(false);
                        handleSelectVoiceTab('upload');
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] font-semibold transition-colors"
                    >
                      Upload Voice
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
