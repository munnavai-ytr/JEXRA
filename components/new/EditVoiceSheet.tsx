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
  Send,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { VideoSpec, VoiceRejectReason } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { VOICE_ACCEPT_ATTR } from '@/lib/audio/voiceStore';
import { computeDiscreteProgressPct, formatElapsedSec } from '@/lib/gfx/safeMode';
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
import { WaveformCanvas } from './WaveformCanvas';
import type {
  AiVoiceErrorState,
  GenerateAiVoiceRequest,
  VoiceErrorState,
  VoiceProcessingStage,
} from './VoiceCard';

interface EditVoiceSheetProps {
  open: boolean;
  plan: VideoPlan;
  spec: VideoSpec;
  fileName?: string;
  voiceSource?: 'upload' | 'ai';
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
  onClose: () => void;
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
  onAskAiEdit: (requestText: string) => void;
}

const SLIDER_CLASS =
  'relative z-10 w-full min-h-[44px] bg-transparent cursor-pointer appearance-none disabled:opacity-40 focus-visible:outline-none ' +
  '[&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-transparent ' +
  '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-[18px] [&::-webkit-slider-thumb]:h-[18px] [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:border-0 [&::-webkit-slider-thumb]:-mt-[7px] ' +
  '[&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-transparent ' +
  '[&::-moz-range-thumb]:w-[18px] [&::-moz-range-thumb]:h-[18px] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:border-0';

function SheetSlider({
  id,
  min,
  max,
  step,
  value,
  disabled,
  defaultTickPct,
  onChangeValue,
}: {
  id: string;
  min: number;
  max: number;
  step: number;
  value: number;
  disabled: boolean;
  defaultTickPct?: number;
  onChangeValue: (val: number) => void;
}) {
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  return (
    <div className="relative flex-1 min-w-0 flex items-center h-11">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-0 right-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-white/[0.14] overflow-hidden"
      >
        <div
          className="h-full rounded-full bg-[var(--jx-accent)]"
          style={{ width: `${pct}%` }}
        />
      </div>
      {defaultTickPct !== undefined && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[2px] h-2.5 rounded-full bg-[var(--jx-text-3)]"
          style={{ left: `calc(9px + (100% - 18px) * ${defaultTickPct / 100})` }}
        />
      )}
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChangeValue(Number(e.target.value))}
        className={SLIDER_CLASS}
      />
    </div>
  );
}

function formatRejectMessage(err: VoiceErrorState): string {
  switch (err.reason as VoiceRejectReason) {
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

export function EditVoiceSheet({
  open,
  plan,
  spec,
  fileName,
  voiceSource,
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
  onClose,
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
  onAskAiEdit,
}: EditVoiceSheetProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragStartRef = useRef<{ y: number; t: number } | null>(null);

  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [askText, setAskText] = useState('');
  const [scriptOpen, setScriptOpen] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedErrDetails, setCopiedErrDetails] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  const [aiPanelOpen, setAiPanelOpen] = useState(
    plan.needs.voice === 'tts' && isElevenMetaConnected(elevenMeta)
  );
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [regenConfirmOpen, setRegenConfirmOpen] = useState(false);
  const [elapsedState, setElapsedState] = useState<{
    stage: VoiceProcessingStage;
    sec: number;
  }>({ stage: null, sec: 0 });

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setReplaceOpen(false);
    }
  }

  useEffect(() => {
    onSheetOpenChange?.(voicePickerOpen || regenConfirmOpen);
  }, [voicePickerOpen, regenConfirmOpen, onSheetOpenChange]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && processingStage === null) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, processingStage, onClose]);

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
      ? computeDiscreteProgressPct(elapsedSec, processingStage === 'generating' ? 18 : 6)
      : 0;

  const attachedVoice = spec.audio.voice;
  const voiceAsset = attachedVoice ? spec.assets?.[attachedVoice.assetId] : undefined;
  const busy = processingStage !== null;
  const inputDisabled = disabled || busy;
  const isConnected = isElevenMetaConnected(elevenMeta);

  const scriptLines = useMemo(
    () => plan.beats.map((b) => b.narration.trim()).filter((line) => line.length > 0),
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

  if (!open) return null;

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busy) return;
    dragStartRef.current = { y: e.clientY, t: performance.now() };
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    setDragY(Math.max(0, e.clientY - dragStartRef.current.y));
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) {
      setDragging(false);
      setDragY(0);
      return;
    }
    const dy = Math.max(0, e.clientY - start.y);
    const dt = Math.max(1, performance.now() - start.t);
    const vel = dy / dt;
    setDragging(false);
    setDragY(0);
    if (dy > 80 || vel > 0.45) {
      onClose();
    }
  };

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
    setReplaceOpen(false);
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

  const handleReplaceWithAi = () => {
    setReplaceOpen(false);
    onClearAiVoiceError();
    if (!isConnected) {
      onConnectElevenLabs();
      return;
    }
    setAiPanelOpen(true);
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

  const handleAskSubmit = () => {
    const clean = askText.trim();
    if (!clean) return;
    setAskText('');
    onClose();
    onAskAiEdit(clean);
  };

  const sceneStarts = spec.scenes.map((s) => s.start);

  const aiGeneratorPanel = (
    <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="px-2 py-0.5 rounded-md bg-[var(--jx-surface)] border border-[var(--jx-border)] font-medium text-[var(--jx-text)]">
            {detectedLang.label} · {detectedLang.code}
          </span>
          {pickedModel.ok && (
            <span className="text-[11px] text-[var(--jx-text-2)] truncate">
              {pickedModel.modelName}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={catalogRefreshing || inputDisabled}
            onClick={onRefreshElevenCatalog}
            className="min-h-[44px] px-2 text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg"
          >
            <RefreshCw className="w-3 h-3" />
            <span>{catalogRefreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>
          {attachedVoice && (
            <button
              type="button"
              disabled={inputDisabled}
              onClick={() => setAiPanelOpen(false)}
              aria-label="Close AI voice generator"
              className="w-11 h-11 min-w-[44px] min-h-[44px] -mr-1.5 rounded-lg flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {!fullScript.trim() ? (
        <p className="text-xs text-[var(--jx-text-2)]">
          Your plan has no spoken narration lines yet. Add narration in Plan first.
        </p>
      ) : !pickedModel.ok ? (
        <div className="rounded-xl bg-[#E3A63F]/10 border border-[#E3A63F]/25 p-3 text-xs text-[#E3A63F] space-y-1.5">
          <p>{pickedModel.message}</p>
          <button
            type="button"
            onClick={onRefreshElevenCatalog}
            className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
          >
            Re-check models
          </button>
        </div>
      ) : (
        <>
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
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Volume2 className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>Choose voice</span>
            </button>
          </div>

          {pickedModel.supportsSpeed && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-2)]">
                <span>Speed</span>
                <span className="font-mono tabular-nums">{speed}x</span>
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
                      className={`min-h-[44px] rounded-lg border text-xs font-mono font-semibold disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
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

          <div className="space-y-2 pt-1">
            <p
              className={`text-[11px] ${
                creditEstimate.overLimit
                  ? 'text-[#EF4444] font-medium'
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
              className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Sparkles className="w-4 h-4" />
              <span>{attachedVoice ? 'Generate replacement voice' : 'Generate AI voice'}</span>
            </button>
          </div>
        </>
      )}
    </div>
  );

  const replaceChooser = replaceOpen ? (
    <div
      role="region"
      aria-label="Replace voice options"
      className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-2.5 space-y-2"
    >
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={inputDisabled}
          onClick={handleReplaceWithAi}
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Sparkles className="w-4 h-4 text-[var(--jx-accent)] shrink-0" strokeWidth={1.75} />
          <span className="truncate">AI voice</span>
        </button>
        <button
          type="button"
          disabled={inputDisabled}
          onClick={() => {
            setReplaceOpen(false);
            triggerPicker();
          }}
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Upload className="w-4 h-4 shrink-0" strokeWidth={1.75} />
          <span className="truncate">Upload voice</span>
        </button>
      </div>
      <button
        type="button"
        onClick={() => setReplaceOpen(false)}
        className="w-full min-h-[44px] rounded-xl text-[12.5px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)] jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        Cancel
      </button>
    </div>
  ) : null;

  return (
    <div
      className="jx-backdrop-enter fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Voice"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="jx-sheet-enter w-full max-w-lg max-h-[86dvh] flex flex-col rounded-t-[16px] sm:rounded-[16px] bg-[var(--jx-surface)] border-t sm:border border-[var(--jx-border)] overflow-hidden"
        style={{
          paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
          transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={VOICE_ACCEPT_ATTR}
          onChange={handleFileChange}
          className="hidden"
          aria-hidden="true"
        />

        {/* Drag handle */}
        <div
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          className="pt-2.5 pb-1 flex justify-center cursor-grab active:cursor-grabbing touch-none sm:hidden shrink-0"
        >
          <div className="w-9 h-1 rounded-full bg-white/25" />
        </div>

        {/* Crisp header */}
        <header className="h-[52px] px-4 border-b border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
          <h2 className="text-[15px] font-display font-semibold text-[var(--jx-text)] leading-none">
            Voice
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="w-11 h-11 min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" strokeWidth={2} />
          </button>
        </header>

        {/* Scrollable flat body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-3.5 space-y-3.5">
          {/* Active processing progress strip */}
          {processingStage && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 space-y-2 text-xs text-[var(--jx-text-2)]"
            >
              <div className="flex items-center justify-between gap-2">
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
                    className="min-h-[36px] px-2.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1 shrink-0"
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
                className="w-full h-1 rounded-full bg-white/[0.12] overflow-hidden"
              >
                <div
                  className="h-full rounded-full bg-[var(--jx-accent)]"
                  style={{ width: `${discreteProgressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* OAuth session expired banner */}
          {elevenMeta.needsReconnect && !busy && (
            <div
              role="alert"
              className="rounded-xl bg-[#E3A63F]/10 border border-[#E3A63F]/25 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#E3A63F]"
            >
              <p className="leading-relaxed min-w-0 flex-1">
                Your ElevenLabs sign-in expired — sign in again.
              </p>
              <button
                type="button"
                onClick={onConnectElevenLabs}
                className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] shrink-0"
              >
                Sign in again
              </button>
            </div>
          )}

          {/* Inline file error */}
          {error && !busy && (
            <div
              role="alert"
              className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/25 px-3 py-2.5 flex items-start gap-2 text-xs text-[#EF4444]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed">{formatRejectMessage(error)}</p>
            </div>
          )}

          {/* Inline AI voice error */}
          {aiVoiceError && !busy && (
            <div
              role="alert"
              className="rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/25 p-3 space-y-2 text-xs text-[#EF4444]"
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
                    className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Check in Settings</span>
                  </button>
                )}
                {aiVoiceError.details && (
                  <button
                    type="button"
                    onClick={() => void handleCopyAiErrorDetails()}
                    className="min-h-[44px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
                  >
                    {copiedErrDetails ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                        <span>Copied details</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy details</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Over 60 s duration warning */}
          {aiOverDurationSec !== null && !busy && (
            <div
              role="alert"
              className="rounded-xl bg-[#E3A63F]/10 border border-[#E3A63F]/25 p-3 space-y-2.5 text-xs text-[#E3A63F]"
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
                      className="min-h-[44px] px-3.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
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
            <p className="text-[11.5px] text-emerald-400">
              Reused your last voice — no credits used.
            </p>
          )}

          {/* State A: No voice attached */}
          {!attachedVoice && (
            <div className="space-y-3">
              {plan.needs.voice === 'none' ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-[var(--jx-text-2)]">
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
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={inputDisabled}
                    onClick={handlePressAiVoice}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span className="truncate">{isConnected ? 'AI voice' : 'Connect'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={inputDisabled}
                    onClick={triggerPicker}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <span className="truncate">Add your voice</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={inputDisabled}
                    onClick={triggerPicker}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <span className="truncate">Add your voice</span>
                  </button>
                  <button
                    type="button"
                    disabled={inputDisabled}
                    onClick={handlePressAiVoice}
                    className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
                  >
                    <Sparkles className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
                    <span className="truncate">AI voice</span>
                  </button>
                </div>
              )}

              {/* AI Voice Generator panel */}
              {isConnected && aiPanelOpen && aiGeneratorPanel}

              {/* Collapsible script helper */}
              {scriptLines.length > 0 && plan.needs.voice !== 'none' && (
                <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] overflow-hidden">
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
                    <div className="px-3 pb-3 pt-2 border-t border-[var(--jx-border)] space-y-2.5">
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

          {/* State B: Voice attached — sleek flat CapCut-pro summary */}
          {attachedVoice && (
            <div className="space-y-3">
              {/* Compact clip summary row + thin waveform strip */}
              <div className="rounded-xl bg-[var(--jx-surface-2)] px-3 py-2.5 space-y-2">
                <div className="min-h-[40px] flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[var(--jx-accent)]/15 flex items-center justify-center shrink-0">
                    <Mic className="w-4 h-4 text-[var(--jx-accent)]" strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium text-[var(--jx-text)] truncate leading-tight">
                      {fileName || 'Voice recording'}
                    </p>
                    <div className="flex items-center gap-2 mt-0.5 text-[11px] text-[var(--jx-text-3)] leading-tight">
                      <span className="font-mono tabular-nums text-[12px] text-[var(--jx-text-2)] shrink-0">
                        {(voiceAsset?.durationSec ?? spec.meta.durationSec).toFixed(1)} s
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">
                        {voiceSource === 'ai' ? 'Generated with ElevenLabs' : 'Stays on this device'}
                      </span>
                    </div>
                  </div>
                </div>

                {voiceSource === 'ai' && voiceLanguage && (
                  <p className="text-[11px] text-[var(--jx-text-3)] truncate">
                    {voiceLanguage}
                  </p>
                )}

                <div className="pt-0.5">
                  <WaveformCanvas
                    peaks={voiceMissing ? null : peaks}
                    sceneStarts={sceneStarts}
                    durationSec={spec.meta.durationSec}
                    heightClass="h-9"
                    transparent
                    thinBars
                  />
                </div>
              </div>

              {voiceMissing ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-[#E3A63F]">
                    Voice file isn&apos;t on this device — add or regenerate it to hear it
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={inputDisabled}
                      aria-expanded={replaceOpen}
                      onClick={() => setReplaceOpen((v) => !v)}
                      className={`min-h-[44px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        replaceOpen
                          ? 'bg-[var(--jx-surface-2)] border border-[var(--jx-accent)] text-[var(--jx-text)]'
                          : 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                      }`}
                    >
                      <Upload className="w-4 h-4" strokeWidth={1.75} />
                      <span>Replace</span>
                    </button>
                    <button
                      type="button"
                      disabled={inputDisabled}
                      onClick={onRemove}
                      className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[#EF4444] inline-flex items-center justify-center gap-1.5 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                      <span>Remove voice</span>
                    </button>
                  </div>
                  {replaceChooser}
                  {isConnected && aiPanelOpen && aiGeneratorPanel}
                </div>
              ) : (
                <>
                  {/* Lightweight flat Sync & Volume sliders separated by thin divider */}
                  <div className="divide-y divide-[var(--jx-border)] border-t border-b border-[var(--jx-border)]">
                    <div className="py-1.5 flex items-center gap-3 min-h-[48px]">
                      <label
                        htmlFor="jx-voice-sync"
                        className="w-[54px] text-[12.5px] font-medium text-[var(--jx-text-2)] shrink-0"
                      >
                        Sync
                      </label>
                      <SheetSlider
                        id="jx-voice-sync"
                        min={-1}
                        max={1}
                        step={0.05}
                        value={Math.max(-1, Math.min(1, attachedVoice.offsetSec))}
                        disabled={inputDisabled}
                        defaultTickPct={50}
                        onChangeValue={(v) => onSyncChange(v, attachedVoice.gain)}
                      />
                      <span className="w-16 text-right text-[12.5px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
                        {formatOffset(attachedVoice.offsetSec)}
                      </span>
                    </div>

                    <div className="py-1.5 flex items-center gap-3 min-h-[48px]">
                      <label
                        htmlFor="jx-voice-gain"
                        className="w-[54px] text-[12.5px] font-medium text-[var(--jx-text-2)] shrink-0"
                      >
                        Volume
                      </label>
                      <SheetSlider
                        id="jx-voice-gain"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={Math.max(0, Math.min(1.5, attachedVoice.gain))}
                        disabled={inputDisabled}
                        defaultTickPct={66.67}
                        onChangeValue={(v) => onSyncChange(attachedVoice.offsetSec, v)}
                      />
                      <span className="w-16 text-right text-[12.5px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
                        {Math.round(attachedVoice.gain * 100)}%
                      </span>
                    </div>
                  </div>

                  {/* Side-by-side Re-sync / Regenerate and Replace */}
                  <div className="space-y-1 pt-0.5">
                    <div className="grid grid-cols-2 gap-2">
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
                          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          <Sparkles className="w-4 h-4 text-[var(--jx-accent)] shrink-0" strokeWidth={1.75} />
                          <span>Regenerate</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={inputDisabled}
                          onClick={onResync}
                          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        >
                          <RefreshCw className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                          <span>Re-sync</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={inputDisabled}
                        aria-expanded={replaceOpen}
                        onClick={() => setReplaceOpen((v) => !v)}
                        className={`min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border text-[13px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                          replaceOpen
                            ? 'border-[var(--jx-accent)]'
                            : 'border-[var(--jx-border)]'
                        }`}
                      >
                        <Upload className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                        <span>Replace</span>
                      </button>
                    </div>

                    {replaceChooser}
                    {isConnected && aiPanelOpen && aiGeneratorPanel}

                    {/* Clean subtle destructive action row */}
                    <button
                      type="button"
                      disabled={inputDisabled}
                      onClick={onRemove}
                      className="w-full min-h-[44px] rounded-xl text-[13px] font-medium text-[#EF4444] inline-flex items-center justify-center gap-1.5 hover:bg-[#EF4444]/10 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                      <span>Remove voice</span>
                    </button>
                  </div>
                </>
              )}

              {/* Subtle bottom status line */}
              <div className="space-y-1">
                <p className="text-[11.5px] text-[var(--jx-text-3)] text-center">
                  {voiceSource === 'ai'
                    ? `Captions matched to ElevenLabs word timing · ${spec.scenes.length} scenes · ${spec.meta.durationSec.toFixed(1)} s`
                    : `Captions matched to your voice · ${spec.scenes.length} scenes · ${spec.meta.durationSec.toFixed(1)} s`}
                </p>
                {confidence !== undefined && confidence < 0.35 && (
                  <p className="text-[11.5px] text-[#E3A63F] text-center">
                    Your voice may not match the script. Captions are best-effort.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Describe a change input */}
          <div className="pt-3 border-t border-[var(--jx-border)] flex items-center gap-2">
            <input
              type="text"
              value={askText}
              onChange={(e) => setAskText(e.target.value)}
              maxLength={240}
              placeholder="Ask AI to adjust voice…"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && askText.trim() && !disabled) {
                  handleAskSubmit();
                }
              }}
              className="flex-1 min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-[13px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            />
            <button
              type="button"
              disabled={disabled || !askText.trim()}
              onClick={handleAskSubmit}
              aria-label="Ask AI to edit voice"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] flex items-center justify-center disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Send className="w-4 h-4" strokeWidth={2} />
            </button>
          </div>
        </div>
      </div>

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
          setReplaceOpen(false);
          setAiPanelOpen(true);
        }}
      />
    </div>
  );
}
