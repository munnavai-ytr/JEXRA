'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ProjectAudioSettings } from '@/lib/audio/audioStore';
import { createWebAudioContext, decodeAudioBytes } from '@/lib/audio/mixer';
import {
  discoverTtsModels,
  generateGeminiVoicePreviewAudio,
  PREBUILT_GEMINI_VOICES,
  TtsQuotaError,
} from '@/lib/audio/tts';
import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import type { GeminiModel } from '@/lib/types';

export function formatVoiceDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '0:00';
  const totalSec = Math.round(sec);
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

interface VoiceSettingsCardProps {
  audioState: ProjectAudioSettings;
  voiceEnabled: boolean;
  voiceMode: 'ai' | 'upload';
  availableModels: GeminiModel[];
  uploadingVoice: boolean;
  voiceUploadError: string;
  onToggleVoice: () => void;
  onSelectVoiceMode: (mode: 'ai' | 'upload') => void;
  onPatchAudio: (patch: Partial<ProjectAudioSettings>) => Promise<void> | void;
  onUploadVoiceFile: (file: File) => Promise<void> | void;
  onRemoveVoiceFile: () => void;
}

export function VoiceSettingsCard({
  audioState,
  voiceEnabled,
  voiceMode,
  availableModels,
  uploadingVoice,
  voiceUploadError,
  onToggleVoice,
  onSelectVoiceMode,
  onPatchAudio,
  onUploadVoiceFile,
  onRemoveVoiceFile,
}: VoiceSettingsCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const ttsModels = useMemo(() => discoverTtsModels(availableModels), [availableModels]);

  const effectiveTtsModel = useMemo(() => {
    if (audioState.voiceModel && ttsModels.some((m) => m.id === audioState.voiceModel)) {
      return audioState.voiceModel;
    }
    return ttsModels[0]?.id ?? '';
  }, [audioState.voiceModel, ttsModels]);

  const selectedVoiceName = audioState.voiceName || 'Zephyr';
  const hasUploadedVoice = Boolean(
    audioState.voiceSource === 'upload' &&
      audioState.voiceBytes &&
      audioState.voiceBytes.byteLength > 0
  );

  const [loadingPreviewVoice, setLoadingPreviewVoice] = useState<string | null>(null);
  const [playingPreviewVoice, setPlayingPreviewVoice] = useState<string | null>(null);
  const [isPlayingUploaded, setIsPlayingUploaded] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [playbackError, setPlaybackError] = useState('');

  const uploadInputRef = useRef<HTMLInputElement>(null);
  const abortPreviewRef = useRef<AbortController | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const isMountedRef = useRef(true);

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
    abortPreviewRef.current?.abort();
    abortPreviewRef.current = null;
    setLoadingPreviewVoice(null);
    stopActiveSourceNode();
    setPlayingPreviewVoice(null);
    setIsPlayingUploaded(false);
  }, [stopActiveSourceNode]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortPreviewRef.current?.abort();
      stopActiveSourceNode();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, [stopActiveSourceNode]);

  useEffect(() => {
    if (!voiceEnabled) {
      abortPreviewRef.current?.abort();
      abortPreviewRef.current = null;
      stopActiveSourceNode();
    }
  }, [voiceEnabled, stopActiveSourceNode]);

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

  const handlePreviewCharacter = async (voice: string) => {
    if (playingPreviewVoice === voice || loadingPreviewVoice === voice) {
      stopAllPlayback();
      return;
    }

    setPreviewError('');
    if (!effectiveTtsModel) {
      setPreviewError('No Gemini TTS model loaded. Refresh models below or use My Voice.');
      return;
    }

    stopAllPlayback();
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
        audioState.voiceGain,
        () => setPlayingPreviewVoice(voice),
        () => setPlayingPreviewVoice((curr) => (curr === voice ? null : curr))
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof TtsQuotaError) {
        setPreviewError('Voice preview quota limit reached. Wait a moment or upload your own voice.');
      } else {
        setPreviewError(
          err instanceof Error ? err.message : `Could not preview ${voice}.`
        );
      }
    } finally {
      if (abortPreviewRef.current === controller) {
        abortPreviewRef.current = null;
        setLoadingPreviewVoice((curr) => (curr === voice ? null : curr));
      }
    }
  };

  const handleTogglePlayUploaded = async () => {
    if (isPlayingUploaded) {
      stopAllPlayback();
      return;
    }
    if (!audioState.voiceBytes) return;
    setPlaybackError('');

    try {
      await playAudioBytes(
        audioState.voiceBytes,
        audioState.voiceGain,
        () => setIsPlayingUploaded(true),
        () => setIsPlayingUploaded(false)
      );
    } catch {
      setPlaybackError('Could not play this audio file.');
      setIsPlayingUploaded(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (uploadInputRef.current) {
      uploadInputRef.current.value = '';
    }
    if (!file) return;
    stopAllPlayback();
    void onUploadVoiceFile(file);
  };

  const headerSublabel = useMemo(() => {
    if (!voiceEnabled) return 'Off';
    if (voiceMode === 'upload') {
      return hasUploadedVoice
        ? `My Voice - ${formatVoiceDuration(audioState.voiceDurationSec)}`
        : 'My Voice - No file yet';
    }
    return `AI Voice - ${selectedVoiceName}`;
  }, [voiceEnabled, voiceMode, hasUploadedVoice, audioState.voiceDurationSec, selectedVoiceName]);

  const voiceGainPct = Math.round(
    Math.max(0, Math.min(1, Number.isFinite(audioState.voiceGain) ? audioState.voiceGain : 1)) * 100
  );

  return (
    <section
      aria-label="Voice"
      className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
    >
      <input
        ref={uploadInputRef}
        type="file"
        accept=".mp3,.wav,.m4a,.ogg,.webm,audio/*"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {/* Toggle Header */}
      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-[var(--jx-surface-2)] flex items-center justify-center shrink-0 text-[var(--jx-accent)]">
            <Mic className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-[var(--jx-text)] leading-tight">
              Voice
            </h2>
            <p className="text-[12px] text-[var(--jx-text-3)] mt-0.5 tabular-nums truncate">
              {headerSublabel}
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={voiceEnabled}
          aria-label="Voice"
          onClick={() => {
            if (voiceEnabled) {
              stopAllPlayback();
            }
            onToggleVoice();
          }}
          className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
            voiceEnabled ? 'bg-[var(--jx-accent)]' : 'bg-zinc-600/45'
          }`}
        >
          <motion.span
            initial={false}
            animate={{ x: voiceEnabled ? 20 : 0 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 520, damping: 34 }
            }
            className="inline-block h-6 w-6 rounded-full bg-white shadow-sm"
          />
        </button>
      </div>

      {/* Expandable Body */}
      <AnimatePresence initial={false}>
        {voiceEnabled && (
          <motion.div
            key="voice-body"
            initial={prefersReducedMotion ? { height: 'auto', opacity: 1 } : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={prefersReducedMotion ? { height: 0, opacity: 0 } : { height: 0, opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 pt-3 border-t border-[var(--jx-border)] space-y-4">
              {/* Segmented AI Voice | My Voice */}
              <div
                role="tablist"
                aria-label="Voice source"
                className="relative grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
              >
                {(['ai', 'upload'] as const).map((tab) => {
                  const selected = voiceMode === tab;
                  return (
                    <motion.button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      onClick={() => {
                        if (voiceMode !== tab) {
                          stopAllPlayback();
                          setPreviewError('');
                          setPlaybackError('');
                          onSelectVoiceMode(tab);
                        }
                      }}
                      className={`relative min-h-[40px] rounded-lg text-[13px] font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        selected ? 'text-[var(--jx-text)] font-semibold' : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                      }`}
                    >
                      {selected && (
                        <motion.span
                          layoutId="voice-mode-pill"
                          transition={
                            prefersReducedMotion
                              ? { duration: 0 }
                              : { type: 'spring', stiffness: 460, damping: 34 }
                          }
                          className="absolute inset-0 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-xs"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">
                        {tab === 'ai' ? 'AI Voice' : 'My Voice'}
                      </span>
                    </motion.button>
                  );
                })}
              </div>

              {voiceMode === 'ai' ? (
                <div role="tabpanel" aria-label="AI Voice" className="space-y-3.5">
                  {/* Model Select */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="voice-tts-model-select"
                      className="block text-[12px] font-medium text-[var(--jx-text-2)]"
                    >
                      Voice model
                    </label>
                    {ttsModels.length === 0 ? (
                      <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 text-[12px] text-[var(--jx-text-2)] leading-relaxed">
                        No Gemini TTS model available. Refresh models below or switch to My Voice.
                      </div>
                    ) : (
                      <div className="relative">
                        <select
                          id="voice-tts-model-select"
                          aria-label="Gemini TTS model"
                          value={effectiveTtsModel}
                          onChange={(e) => void onPatchAudio({ voiceModel: e.target.value })}
                          className="w-full min-h-[44px] appearance-none rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3 pr-9 font-mono text-[12px] text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          {ttsModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      </div>
                    )}
                  </div>

                  {/* Character List */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[var(--jx-text-2)]">
                        Character
                      </span>
                      <span className="text-[12px] text-[var(--jx-text-3)] tabular-nums">
                        {selectedVoiceName}
                      </span>
                    </div>

                    {previewError && (
                      <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-start gap-2 text-[12px] text-rose-400">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <p className="flex-1 leading-relaxed">{previewError}</p>
                        <button
                          type="button"
                          onClick={() => setPreviewError('')}
                          aria-label="Dismiss preview error"
                          className="p-0.5 rounded hover:bg-rose-500/20 text-rose-300"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <div
                      role="listbox"
                      aria-label="Voice characters"
                      className="rounded-xl bg-[var(--jx-surface-2)]/60 border border-[var(--jx-border)] max-h-[224px] overflow-y-auto divide-y divide-[var(--jx-border)]"
                    >
                      {PREBUILT_GEMINI_VOICES.map((voice) => {
                        const isSelected = selectedVoiceName === voice;
                        const isLoadingThis = loadingPreviewVoice === voice;
                        const isPlayingThis = playingPreviewVoice === voice;

                        return (
                          <div
                            key={voice}
                            className={`flex items-center transition-colors duration-150 ${
                              isSelected ? 'bg-[var(--jx-surface-2)]' : ''
                            }`}
                          >
                            <button
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => {
                                setPreviewError('');
                                void onPatchAudio({ voiceName: voice });
                              }}
                              className="flex-1 min-w-0 min-h-[44px] pl-3 pr-2 flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
                            >
                              <span
                                className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border transition-colors ${
                                  isSelected
                                    ? 'bg-[var(--jx-accent)] border-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                                    : 'border-[var(--jx-border)]'
                                }`}
                                aria-hidden="true"
                              >
                                {isSelected && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                              </span>
                              <span
                                className={`text-[13px] truncate ${
                                  isSelected
                                    ? 'font-semibold text-[var(--jx-text)]'
                                    : 'font-medium text-[var(--jx-text-2)]'
                                }`}
                              >
                                {voice}
                              </span>
                            </button>

                            <motion.button
                              type="button"
                              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                              onClick={() => void handlePreviewCharacter(voice)}
                              aria-label={
                                isLoadingThis
                                  ? `Cancel ${voice} preview`
                                  : isPlayingThis
                                    ? `Stop ${voice} preview`
                                    : `Preview ${voice}`
                              }
                              className={`mr-1.5 min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                                isPlayingThis
                                  ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                                  : isLoadingThis
                                    ? 'text-[var(--jx-accent)]'
                                    : 'text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)]'
                              }`}
                            >
                              {isLoadingThis ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : isPlayingThis ? (
                                <Square className="w-3 h-3 fill-current" />
                              ) : (
                                <Play className="w-3.5 h-3.5 fill-current" />
                              )}
                            </motion.button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Direction Field */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="voice-direction-input"
                      className="block text-[12px] font-medium text-[var(--jx-text-2)]"
                    >
                      Direction
                    </label>
                    <input
                      id="voice-direction-input"
                      type="text"
                      value={audioState.voiceStyle || ''}
                      onChange={(e) => void onPatchAudio({ voiceStyle: e.target.value })}
                      placeholder="Describe how the voice should sound, e.g. calm, warm, slow"
                      className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-[13px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    />
                  </div>
                </div>
              ) : (
                <div role="tabpanel" aria-label="My Voice" className="space-y-3">
                  {hasUploadedVoice ? (
                    <div className="rounded-xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-3 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-[var(--jx-text)] truncate">
                            {audioState.voiceFileName || 'Uploaded voice'}
                          </p>
                          <p className="text-[12px] font-mono tabular-nums text-[var(--jx-text-3)] mt-0.5">
                            {formatVoiceDuration(audioState.voiceDurationSec)}
                          </p>
                        </div>

                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                          onClick={() => {
                            stopAllPlayback();
                            onRemoveVoiceFile();
                          }}
                          aria-label="Remove uploaded voice"
                          className="min-h-[36px] min-w-[36px] rounded-lg text-[var(--jx-text-3)] hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center shrink-0 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </motion.button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                          onClick={() => void handleTogglePlayUploaded()}
                          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/60 text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          {isPlayingUploaded ? (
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
                        </motion.button>

                        <motion.button
                          type="button"
                          whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                          disabled={uploadingVoice}
                          onClick={() => uploadInputRef.current?.click()}
                          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] hover:border-[var(--jx-accent)]/60 text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                        >
                          {uploadingVoice ? (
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
                        </motion.button>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="my-voice-volume-slider"
                            className="text-[12px] font-medium text-[var(--jx-text-2)]"
                          >
                            Voice volume
                          </label>
                          <span className="text-[12px] font-mono tabular-nums text-[var(--jx-text)]">
                            {voiceGainPct}%
                          </span>
                        </div>
                        <div className="min-h-[36px] flex items-center">
                          <input
                            id="my-voice-volume-slider"
                            type="range"
                            min={0}
                            max={100}
                            step={5}
                            aria-label="My voice volume"
                            value={voiceGainPct}
                            onChange={(e) => {
                              const pct = Number(e.target.value);
                              void onPatchAudio({ voiceGain: Math.max(0, Math.min(1, pct / 100)) });
                            }}
                            className="w-full h-2 rounded-lg accent-[var(--jx-accent)] cursor-pointer"
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      disabled={uploadingVoice}
                      onClick={() => uploadInputRef.current?.click()}
                      className="w-full min-h-[48px] px-4 rounded-xl border border-dashed border-[var(--jx-border)] bg-[var(--jx-surface-2)]/60 hover:border-[var(--jx-accent)]/60 text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                    >
                      {uploadingVoice ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                          <span>Reading audio...</span>
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4 text-[var(--jx-accent)]" />
                          <span>Upload voice file</span>
                        </>
                      )}
                    </motion.button>
                  )}

                  {(voiceUploadError || playbackError) && (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 flex items-start gap-2 text-[12px] text-rose-400">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <p className="leading-relaxed">{voiceUploadError || playbackError}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
