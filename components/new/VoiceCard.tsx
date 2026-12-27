'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Link2,
  Mic,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { VideoSpec, VoiceRejectReason } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { VOICE_ACCEPT_ATTR } from '@/lib/audio/voiceStore';
import {
  computeDiscreteProgressPct,
  formatElapsedSec,
} from '@/lib/gfx/safeMode';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import {
  buildNarrationScript,
  estimateCredits,
  SPEED_PRESETS,
} from '@/lib/connections/elevenlabs/cost';
import { detectLanguage } from '@/lib/connections/elevenlabs/language';
import { pickTtsModel } from '@/lib/connections/elevenlabs/models';
import type { ElevenLabsVoiceSummary } from '@/lib/connections/elevenlabs/browser/api';
import {
  isElevenMetaConnected,
  type ElevenLabsConnectionMeta,
  type SavedVoicePref,
} from '@/lib/connections/useConnectionsStore';
import { VoicePickerSheet } from './VoicePickerSheet';

export type VoiceProcessingStage = 'reading' | 'matching' | 'generating' | null;

export interface VoiceErrorState {
  reason: VoiceRejectReason;
  durationSec?: number;
}

export interface AiVoiceErrorState {
  message: string;
  details?: string;
  kind?: string;
}

export interface GenerateAiVoiceRequest {
  script: string;
  voiceId: string;
  voiceName: string;
  modelId: string;
  languageCode: string;
  speed: number;
}

interface VoiceCardProps {
  plan: VideoPlan;
  spec: VideoSpec;
  fileName?: string;
  voiceSource?: 'upload' | 'ai';
  voiceModelId?: string;
  voiceLanguage?: string;
  confidence?: number;
  peaks: Float32Array | null;
  voiceMissing: boolean;
  processingStage: VoiceProcessingStage;
  error: VoiceErrorState | null;
  elevenMeta: ElevenLabsConnectionMeta;
  aiVoiceError: AiVoiceErrorState | null;
  aiVoiceReused: boolean;
  aiOverDurationSec: number | null;
  catalogRefreshing: boolean;
  disabled?: boolean;
  onAttachFile: (file: File) => void;
  onResync: () => void;
  onSyncChange: (offsetSec: number, gain: number) => void;
  onRemove: () => void;
  onClearError: () => void;
  onConnectElevenLabs: () => void;
  onRefreshElevenCatalog: () => void;
  onSelectVoiceForLanguage: (languageCode: string, voice: SavedVoicePref) => void;
  onGenerateAiVoice: (req: GenerateAiVoiceRequest) => void;
  onCancelAiVoice: () => void;
  onClearAiVoiceError: () => void;
  onSheetOpenChange?: (open: boolean) => void;
}

function formatRejectMessage(err: VoiceErrorState): string {
  switch (err.reason) {
    case 'too_long': {
      const secs = err.durationSec !== undefined ? err.durationSec.toFixed(1) : '60+';
      return `Your voice is ${secs} s. JEXRA videos are up to 60 s right now — trim it and add again.`;
    }
    case 'too_short':
    case 'silent':
      return "We couldn't hear speech in this file.";
    case 'too_big':
      return 'This file is over 25 MB. Trim or compress it and try again.';
    case 'unsupported':
    default:
      return "This audio format isn't supported on this device. Try m4a, mp3 or wav.";
  }
}

function formatOffset(sec: number): string {
  const rounded = Math.round(sec * 100) / 100;
  if (Math.abs(rounded) < 0.005) return '0.00 s';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)} s`;
}

function WaveformCanvas({
  peaks,
  sceneStarts,
  durationSec,
}: {
  peaks: Float32Array | null;
  sceneStarts: number[];
  durationSec: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, canvas.clientWidth || 300);
    const height = Math.max(1, canvas.clientHeight || 48);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const styles = getComputedStyle(canvas);
    const accent = styles.getPropertyValue('--jx-accent').trim() || '#6366f1';
    const border = styles.getPropertyValue('--jx-border').trim() || 'rgba(148,163,184,0.35)';
    const muted = styles.getPropertyValue('--jx-text-3').trim() || 'rgba(148,163,184,0.5)';

    ctx.clearRect(0, 0, width, height);

    const midY = height / 2;

    if (!peaks || peaks.length === 0) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(width, midY);
      ctx.stroke();
    } else {
      const barCount = Math.min(peaks.length, Math.max(40, Math.floor(width / 3)));
      const step = width / barCount;
      const barWidth = Math.max(1.2, step * 0.58);
      ctx.fillStyle = accent;

      for (let i = 0; i < barCount; i += 1) {
        const srcIdx = Math.min(peaks.length - 1, Math.floor((i / barCount) * peaks.length));
        const val = Math.max(0.06, peaks[srcIdx]);
        const barH = val * (height - 10);
        const x = i * step + (step - barWidth) * 0.5;
        ctx.globalAlpha = 0.25 + val * 0.7;
        ctx.fillRect(x, midY - barH * 0.5, barWidth, barH);
      }
      ctx.globalAlpha = 1;
    }

    if (durationSec > 0 && sceneStarts.length > 1) {
      ctx.strokeStyle = muted;
      ctx.lineWidth = 1;
      for (let i = 1; i < sceneStarts.length; i += 1) {
        const x = Math.round((sceneStarts[i] / durationSec) * width) + 0.5;
        if (x > 1 && x < width - 1) {
          ctx.beginPath();
          ctx.moveTo(x, 2);
          ctx.lineTo(x, height - 2);
          ctx.stroke();
        }
      }
    }
  }, [peaks, sceneStarts, durationSec]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Voice waveform with scene boundaries"
      className="block w-full h-12 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
    />
  );
}

export function VoiceCard({
  plan,
  spec,
  fileName,
  voiceSource,
  voiceModelId,
  voiceLanguage,
  confidence,
  peaks,
  voiceMissing,
  processingStage,
  error,
  elevenMeta,
  aiVoiceError,
  aiVoiceReused,
  aiOverDurationSec,
  catalogRefreshing,
  disabled = false,
  onAttachFile,
  onResync,
  onSyncChange,
  onRemove,
  onClearError,
  onConnectElevenLabs,
  onRefreshElevenCatalog,
  onSelectVoiceForLanguage,
  onGenerateAiVoice,
  onCancelAiVoice,
  onClearAiVoiceError,
  onSheetOpenChange,
}: VoiceCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [scriptOpen, setScriptOpen] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedErrDetails, setCopiedErrDetails] = useState(false);
  const [aiPanelOpen, setAiPanelOpen] = useState(
    plan.needs.voice === 'tts' && isElevenMetaConnected(elevenMeta)
  );
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [elapsedState, setElapsedState] = useState<{
    stage: VoiceProcessingStage;
    sec: number;
  }>({ stage: null, sec: 0 });

  useEffect(() => {
    onSheetOpenChange?.(voicePickerOpen || regenConfirmOpen);
  }, [voicePickerOpen, regenConfirmOpen, onSheetOpenChange]);

  useEffect(() => {
    if (!processingStage) return;
    const timer = window.setInterval(() => {
      setElapsedState((prev) => ({
        stage: processingStage,
        sec: prev.stage === processingStage ? prev.sec + 1 : 1,
      }));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [processingStage]);

  const elapsedSec =
    processingStage !== null && elapsedState.stage === processingStage
      ? elapsedState.sec
      : 0;
  const discreteProgressPct =
    processingStage !== null
      ? computeDiscreteProgressPct(
          elapsedSec,
          processingStage === 'generating' ? 18 : 6
        )
      : 0;

  const attachedVoice = spec.audio.voice;
  const voiceAsset = attachedVoice ? spec.assets?.[attachedVoice.assetId] : undefined;
  const busy = processingStage !== null;
  const inputDisabled = disabled || busy;
  const isConnected = isElevenMetaConnected(elevenMeta);

  const scriptLines = useMemo(
    () =>
      plan.beats
        .map((b) => b.narration.trim())
        .filter((line) => line.length > 0),
    [plan.beats]
  );
  const fullScript = useMemo(() => buildNarrationScript(plan.beats), [plan.beats]);
  const detectedLang = useMemo(
    () => detectLanguage(fullScript, plan.language),
    [fullScript, plan.language]
  );
  const pickedModel = useMemo(
    () =>
      pickTtsModel({
        models: elevenMeta.modelsCache,
        languageCode: detectedLang.code,
      }),
    [elevenMeta.modelsCache, detectedLang.code]
  );
  const creditEstimate = useMemo(
    () => estimateCredits(fullScript, pickedModel.ok ? pickedModel.maxChars : undefined),
    [fullScript, pickedModel]
  );

  const voices = elevenMeta.voicesCache;
  const rememberedVoice = elevenMeta.voiceByLanguage[detectedLang.code.toLowerCase()];
  const activeVoice = useMemo<SavedVoicePref | null>(() => {
    if (rememberedVoice) {
      const stillExists = voices.find((v) => v.voice_id === rememberedVoice.voiceId);
      if (stillExists) {
        return {
          voiceId: stillExists.voice_id,
          voiceName: stillExists.name,
          previewUrl: stillExists.preview_url,
        };
      }
      return rememberedVoice;
    }
    if (voices.length > 0) {
      return {
        voiceId: voices[0].voice_id,
        voiceName: voices[0].name,
        previewUrl: voices[0].preview_url,
      };
    }
    return null;
  }, [rememberedVoice, voices]);

  const triggerPicker = () => {
    if (inputDisabled) return;
    onClearError();
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onAttachFile(file);
  };

  const handleCopyScript = async () => {
    if (!fullScript) return;
    try {
      await navigator.clipboard.writeText(fullScript);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCopyAiErrorDetails = async () => {
    if (!aiVoiceError?.details) return;
    try {
      await navigator.clipboard.writeText(aiVoiceError.details);
      setCopiedErrDetails(true);
      window.setTimeout(() => setCopiedErrDetails(false), 1800);
    } catch {
      // ignore
    }
  };

  const handlePressAiVoice = () => {
    onClearAiVoiceError();
    if (!isConnected) {
      onConnectElevenLabs();
      return;
    }
    setAiPanelOpen((v) => !v);
    if (elevenMeta.modelsCache.length === 0 || elevenMeta.voicesCache.length === 0) {
      onRefreshElevenCatalog();
    }
  };

  const handleGenerateClick = (overrideSpeed?: number) => {
    if (!fullScript.trim() || creditEstimate.overLimit) return;
    if (!pickedModel.ok || !activeVoice) return;
    onGenerateAiVoice({
      script: fullScript,
      voiceId: activeVoice.voiceId,
      voiceName: activeVoice.voiceName,
      modelId: pickedModel.modelId,
      languageCode: detectedLang.code,
      speed: overrideSpeed ?? speed,
    });
  };

  const handleSelectVoice = (v: ElevenLabsVoiceSummary) => {
    onSelectVoiceForLanguage(detectedLang.code, {
      voiceId: v.voice_id,
      voiceName: v.name,
      previewUrl: v.preview_url,
    });
  };

  const sceneStarts = spec.scenes.map((s) => s.start);

  return (
    <section
      aria-label="Voice"
      className="jx-contain rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={VOICE_ACCEPT_ATTR}
        onChange={handleFileChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Mic className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
          <h2 className="text-sm font-semibold text-[var(--jx-text)] truncate">Voice</h2>
        </div>
        <span className="text-[11px] text-[var(--jx-text-3)] shrink-0">
          {voiceSource === 'ai'
            ? 'Generated with ElevenLabs'
            : 'Stays on this device'}
        </span>
      </div>

      {/* Reserved fixed-height processing status slot (zero layout shift) */}
      <div
        className={`h-[64px] shrink-0 overflow-hidden rounded-xl border px-3 py-2 flex flex-col justify-center ${
          processingStage
            ? 'bg-[var(--jx-surface-2)] border-[var(--jx-border)]'
            : 'border-transparent'
        }`}
        aria-hidden={processingStage === null}
      >
        {processingStage && (
          <div
            role="status"
            aria-live="polite"
            className="space-y-1.5 text-xs text-[var(--jx-text-2)]"
          >
            <div className="flex items-center justify-between gap-2 min-h-[32px]">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
                <span className="truncate font-medium text-[var(--jx-text)]">
                  {processingStage === 'generating'
                    ? 'Generating AI voice…'
                    : processingStage === 'reading'
                      ? 'Reading your voice…'
                      : 'Matching captions…'}
                </span>
                <span className="font-mono tabular-nums text-[11px] text-[var(--jx-text-3)] shrink-0">
                  {formatElapsedSec(elapsedSec)}
                </span>
              </div>
              {processingStage === 'generating' && (
                <button
                  type="button"
                  onClick={onCancelAiVoice}
                  className="h-[32px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              )}
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={discreteProgressPct}
              className="w-full h-1.5 rounded-full bg-[var(--jx-surface)] overflow-hidden border border-[var(--jx-border)]"
            >
              <div
                className="h-full jexra-gradient"
                style={{ width: `${discreteProgressPct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* OAuth session expired reconnect banner */}
      {elevenMeta.needsReconnect && !busy && (
        <div
          role="alert"
          className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300"
        >
          <p className="leading-relaxed min-w-0 flex-1">
            Your ElevenLabs sign-in expired — sign in again.
          </p>
          <button
            type="button"
            onClick={onConnectElevenLabs}
            className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)] shrink-0"
          >
            Sign in again
          </button>
        </div>
      )}

      {/* Inline file error */}
      {error && !busy && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-400"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{formatRejectMessage(error)}</p>
        </div>
      )}

      {/* Inline AI voice error */}
      {aiVoiceError && !busy && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 space-y-2 text-xs text-rose-500 dark:text-rose-400"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="leading-relaxed">{aiVoiceError.message}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(aiVoiceError.kind === 'auth' || aiVoiceError.kind === 'missing_permission') && (
              <button
                type="button"
                onClick={onConnectElevenLabs}
                className="min-h-[36px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center gap-1"
              >
                <Link2 className="w-3 h-3" />
                <span>Check in Settings</span>
              </button>
            )}
            {aiVoiceError.details && (
              <button
                type="button"
                onClick={() => void handleCopyAiErrorDetails()}
                className="min-h-[36px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
              >
                {copiedErrDetails ? (
                  <>
                    <Check className="w-3 h-3 text-[var(--jx-accent)]" />
                    <span>Copied details</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy details</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Over 60 s duration warning with Speed helpers */}
      {aiOverDurationSec !== null && !busy && (
        <div
          role="alert"
          className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 space-y-2.5 text-xs text-amber-700 dark:text-amber-300"
        >
          <p className="leading-relaxed">
            This AI voice is {aiOverDurationSec.toFixed(1)} s — over JEXRA&apos;s 60 s limit.
            {pickedModel.ok && pickedModel.supportsSpeed
              ? ' Try 1.1x or 1.2x speed, or shorten the script in Plan.'
              : ' Shorten the script in Plan to fit under 60 s.'}
          </p>
          {pickedModel.ok && pickedModel.supportsSpeed && (
            <div className="flex flex-wrap gap-2">
              {[1.1, 1.2].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => {
                    setSpeed(sp);
                    handleGenerateClick(sp);
                  }}
                  className="min-h-[38px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                >
                  Try {sp}x speed
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Cache reuse notice */}
      {aiVoiceReused && attachedVoice && !busy && (
        <p className="text-[11px] text-emerald-600 dark:text-emerald-400 px-1">
          Reused your last voice — no credits used.
        </p>
      )}

      {/* State A: No voice attached */}
      {!attachedVoice && (
        <div className="space-y-3">
          {plan.needs.voice === 'none' ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[var(--jx-text-2)]">
                This plan is set to no voice.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={inputDisabled}
                  onClick={handlePressAiVoice}
                  className="min-h-[44px] px-2 text-xs font-medium text-[var(--jx-accent)] underline underline-offset-4 disabled:opacity-50"
                >
                  AI voice
                </button>
                <button
                  type="button"
                  disabled={inputDisabled}
                  onClick={triggerPicker}
                  className="min-h-[44px] px-2 text-xs font-medium text-[var(--jx-accent)] underline underline-offset-4 disabled:opacity-50"
                >
                  Add a voice anyway
                </button>
              </div>
            </div>
          ) : plan.needs.voice === 'tts' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={inputDisabled}
                onClick={handlePressAiVoice}
                className="min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                <span>{isConnected ? 'AI voice' : 'Connect ElevenLabs'}</span>
              </button>
              <button
                type="button"
                disabled={inputDisabled}
                onClick={triggerPicker}
                className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                <span>Add your voice</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={inputDisabled}
                onClick={triggerPicker}
                className="min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                <span>Add your voice</span>
              </button>
              <button
                type="button"
                disabled={inputDisabled}
                onClick={handlePressAiVoice}
                className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4 text-[var(--jx-accent)]" />
                <span>{isConnected ? 'AI voice' : 'AI voice (ElevenLabs)'}</span>
              </button>
            </div>
          )}

          {/* AI Voice Generator Box (when ElevenLabs is connected and panel is open) */}
          {isConnected && aiPanelOpen && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] font-medium text-[var(--jx-text)]">
                    {detectedLang.label} · {detectedLang.code}
                  </span>
                  {pickedModel.ok && (
                    <span className="text-[11px] text-[var(--jx-text-2)]">
                      {pickedModel.modelName}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={catalogRefreshing || inputDisabled}
                  onClick={onRefreshElevenCatalog}
                  className="text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{catalogRefreshing ? 'Refreshing…' : 'Refresh'}</span>
                </button>
              </div>

              {!fullScript.trim() ? (
                <p className="text-xs text-[var(--jx-text-2)]">
                  Your plan has no spoken narration lines yet. Add narration in Plan first.
                </p>
              ) : !pickedModel.ok ? (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs text-amber-700 dark:text-amber-300 space-y-1.5">
                  <p>{pickedModel.message}</p>
                  <button
                    type="button"
                    onClick={onRefreshElevenCatalog}
                    className="min-h-[36px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)]"
                  >
                    Re-check models
                  </button>
                </div>
              ) : (
                <>
                  {/* Voice Picker Row */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[var(--jx-text-3)]">Voice</p>
                      <p className="text-xs font-semibold text-[var(--jx-text)] truncate">
                        {activeVoice?.voiceName || 'No voices available'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={inputDisabled}
                      onClick={() => setVoicePickerOpen(true)}
                      className="min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                      <span>Choose voice</span>
                    </button>
                  </div>

                  {/* Speed control when model supports speed */}
                  {pickedModel.supportsSpeed && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-2)]">
                        <span>Speed</span>
                        <span className="font-mono">{speed}x</span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {SPEED_PRESETS.map((sp) => {
                          const active = speed === sp;
                          return (
                            <button
                              key={sp}
                              type="button"
                              disabled={inputDisabled}
                              onClick={() => setSpeed(sp)}
                              className={`min-h-[38px] rounded-lg border text-xs font-mono font-semibold disabled:opacity-50 ${
                                active
                                  ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/15 text-[var(--jx-accent)]'
                                  : 'border-[var(--jx-border)] bg-[var(--jx-surface)] text-[var(--jx-text-2)]'
                              }`}
                            >
                              {sp}x
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Credit estimate & Generate CTA */}
                  <div className="space-y-2 pt-1">
                    <p
                      className={`text-[11px] ${
                        creditEstimate.overLimit
                          ? 'text-rose-500 dark:text-rose-400 font-medium'
                          : 'text-[var(--jx-text-2)]'
                      }`}
                    >
                      {creditEstimate.overLimit
                        ? `Script is ${creditEstimate.chars} characters (limit ${creditEstimate.maxChars}). Shorten it in Plan.`
                        : `Uses ${creditEstimate.label} of your ElevenLabs quota`}
                    </p>

                    <button
                      type="button"
                      disabled={
                        inputDisabled ||
                        !activeVoice ||
                        creditEstimate.overLimit ||
                        creditEstimate.chars === 0
                      }
                      onClick={() => handleGenerateClick()}
                      className="w-full min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>Generate AI voice</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Collapsible script helper */}
          {scriptLines.length > 0 && plan.needs.voice !== 'none' && (
            <div className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] overflow-hidden">
              <button
                type="button"
                aria-expanded={scriptOpen}
                onClick={() => setScriptOpen((v) => !v)}
                className="w-full min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 text-xs font-medium text-[var(--jx-text)]"
              >
                <span>Your script ({scriptLines.length} scenes)</span>
                {scriptOpen ? (
                  <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
                )}
              </button>
              {scriptOpen && (
                <div className="px-3 pb-3 pt-1 border-t border-[var(--jx-border)] space-y-2.5">
                  <div className="space-y-2 text-xs text-[var(--jx-text-2)] leading-relaxed">
                    {plan.beats.map((beat, idx) =>
                      beat.narration.trim() ? (
                        <p key={beat.id}>
                          <span className="font-mono text-[10px] text-[var(--jx-text-3)] mr-1.5">
                            #{idx + 1}
                          </span>
                          {beat.narration.trim()}
                        </p>
                      ) : null
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyScript()}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
                  >
                    {copiedScript ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy script</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* State B: Voice attached */}
      {attachedVoice && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <p className="font-medium text-[var(--jx-text)] truncate">
                {fileName || 'Voice recording'}
              </p>
              {voiceSource === 'ai' && (voiceModelId || voiceLanguage) && (
                <p className="text-[11px] text-[var(--jx-text-3)] truncate">
                  {[voiceModelId, voiceLanguage].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>
            <span className="font-mono tabular-nums text-[var(--jx-text-3)] shrink-0">
              {(voiceAsset?.durationSec ?? spec.meta.durationSec).toFixed(1)} s
            </span>
          </div>

          <WaveformCanvas
            peaks={voiceMissing ? null : peaks}
            sceneStarts={sceneStarts}
            durationSec={spec.meta.durationSec}
          />

          {voiceMissing ? (
            <div className="space-y-2.5">
              <p className="text-xs text-amber-600 dark:text-amber-400">
                Voice file isn&apos;t on this device — add or regenerate it to hear it
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={inputDisabled}
                  onClick={triggerPicker}
                  className="min-h-[44px] px-3 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Replace</span>
                </button>
                <button
                  type="button"
                  disabled={inputDisabled}
                  onClick={onRemove}
                  className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove voice</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-2.5 pt-0.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-2)]">
                    <label htmlFor="jx-voice-sync">Sync</label>
                    <span className="font-mono tabular-nums text-[var(--jx-text)]">
                      {formatOffset(attachedVoice.offsetSec)}
                    </span>
                  </div>
                  <input
                    id="jx-voice-sync"
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    value={Math.max(-1, Math.min(1, attachedVoice.offsetSec))}
                    disabled={inputDisabled}
                    onChange={(e) =>
                      onSyncChange(Number(e.target.value), attachedVoice.gain)
                    }
                    className="w-full accent-[var(--jx-accent)] min-h-[40px] cursor-pointer disabled:opacity-40"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-2)]">
                    <label htmlFor="jx-voice-gain">Volume</label>
                    <span className="font-mono tabular-nums text-[var(--jx-text)]">
                      {Math.round(attachedVoice.gain * 100)}%
                    </span>
                  </div>
                  <input
                    id="jx-voice-gain"
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={Math.max(0, Math.min(1.5, attachedVoice.gain))}
                    disabled={inputDisabled}
                    onChange={(e) =>
                      onSyncChange(attachedVoice.offsetSec, Number(e.target.value))
                    }
                    className="w-full accent-[var(--jx-accent)] min-h-[40px] cursor-pointer disabled:opacity-40"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {voiceSource === 'ai' ? (
                  <button
                    type="button"
                    disabled={inputDisabled}
                    onClick={() => {
                      if (!isConnected) {
                        onConnectElevenLabs();
                        return;
                      }
                      setRegenConfirmOpen(true);
                    }}
                    className="flex-1 min-h-[44px] min-w-[104px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                    <span>Regenerate</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={inputDisabled}
                    onClick={onResync}
                    className="flex-1 min-h-[44px] min-w-[96px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Re-sync</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={inputDisabled}
                  onClick={triggerPicker}
                  className="flex-1 min-h-[44px] min-w-[96px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Replace</span>
                </button>
                <button
                  type="button"
                  disabled={inputDisabled}
                  onClick={onRemove}
                  className="flex-1 min-h-[44px] min-w-[116px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove voice</span>
                </button>
              </div>
            </>
          )}

          {/* Status & confidence hint */}
          <div className="space-y-1 pt-1 border-t border-[var(--jx-border)]">
            <p className="text-[11px] text-[var(--jx-text-2)]">
              {voiceSource === 'ai'
                ? `Captions matched to ElevenLabs word timing · ${spec.scenes.length} scenes · ${spec.meta.durationSec.toFixed(1)} s`
                : `Captions matched to your voice · ${spec.scenes.length} scenes · ${spec.meta.durationSec.toFixed(1)} s`}
            </p>
            {confidence !== undefined && confidence < 0.35 && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Your voice may not match the script. Captions are best-effort.
              </p>
            )}
          </div>
        </div>
      )}

      <VoicePickerSheet
        open={voicePickerOpen}
        voices={voices}
        selectedVoiceId={activeVoice?.voiceId ?? null}
        languageLabel={detectedLang.label}
        loading={catalogRefreshing}
        onRefresh={onRefreshElevenCatalog}
        onSelect={handleSelectVoice}
        onClose={() => setVoicePickerOpen(false)}
      />

      <ConfirmBottomSheet
        open={regenConfirmOpen}
        title="Regenerate AI voice?"
        description={`This calls ElevenLabs using ${creditEstimate.label} (${activeVoice?.voiceName || 'selected voice'}) if your script, voice, or speed changed.`}
        confirmLabel="Regenerate"
        destructive={false}
        onCancel={() => setRegenConfirmOpen(false)}
        onConfirm={() => {
          setRegenConfirmOpen(false);
          onRemove();
          setAiPanelOpen(true);
        }}
      />
    </section>
  );
}
