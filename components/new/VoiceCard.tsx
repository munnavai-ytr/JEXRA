'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Mic,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { VideoSpec, VoiceRejectReason } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { VOICE_ACCEPT_ATTR } from '@/lib/audio/voiceStore';

export type VoiceProcessingStage = 'reading' | 'matching' | null;

export interface VoiceErrorState {
  reason: VoiceRejectReason;
  durationSec?: number;
}

interface VoiceCardProps {
  plan: VideoPlan;
  spec: VideoSpec;
  fileName?: string;
  confidence?: number;
  peaks: Float32Array | null;
  voiceMissing: boolean;
  processingStage: VoiceProcessingStage;
  error: VoiceErrorState | null;
  disabled?: boolean;
  onAttachFile: (file: File) => void;
  onResync: () => void;
  onSyncChange: (offsetSec: number, gain: number) => void;
  onRemove: () => void;
  onClearError: () => void;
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
      // Flat placeholder waveform when audio file is missing on this device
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

    // Scene boundary ticks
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
  confidence,
  peaks,
  voiceMissing,
  processingStage,
  error,
  disabled = false,
  onAttachFile,
  onResync,
  onSyncChange,
  onRemove,
  onClearError,
}: VoiceCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [scriptOpen, setScriptOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const attachedVoice = spec.audio.voice;
  const voiceAsset = attachedVoice ? spec.assets?.[attachedVoice.assetId] : undefined;
  const busy = processingStage !== null;
  const inputDisabled = disabled || busy;

  const scriptLines = plan.beats
    .map((b) => b.narration.trim())
    .filter((line) => line.length > 0);
  const fullScript = scriptLines.join('\n\n');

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
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable — ignore silently
    }
  };

  const sceneStarts = spec.scenes.map((s) => s.start);

  return (
    <section
      aria-label="Voice"
      className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3"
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
          Stays on this device
        </span>
      </div>

      {/* Inline processing state */}
      {processingStage && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 flex items-center gap-2 text-xs text-[var(--jx-text-2)]"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)] shrink-0" />
          <span>
            {processingStage === 'reading' ? 'Reading your voice…' : 'Matching captions…'}
          </span>
        </div>
      )}

      {/* Inline error / rejection notice */}
      {error && !busy && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-400"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">{formatRejectMessage(error)}</p>
        </div>
      )}

      {/* State A: No voice attached */}
      {!attachedVoice && (
        <div className="space-y-3">
          {plan.needs.voice === 'none' ? (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-[var(--jx-text-2)]">
                This plan is set to no voice.
              </p>
              <button
                type="button"
                disabled={inputDisabled}
                onClick={triggerPicker}
                className="min-h-[44px] px-2 text-xs font-medium text-[var(--jx-accent)] underline underline-offset-4 disabled:opacity-50 shrink-0"
              >
                Add a voice anyway
              </button>
            </div>
          ) : plan.needs.voice === 'tts' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled
                className="min-h-[46px] px-3 rounded-xl bg-[var(--jx-surface-2)]/60 border border-dashed border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-3)] inline-flex items-center justify-center gap-1.5 cursor-not-allowed"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>AI voice — coming soon</span>
              </button>
              <button
                type="button"
                disabled={inputDisabled}
                onClick={triggerPicker}
                className="min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                <span>Add your voice</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={inputDisabled}
              onClick={triggerPicker}
              className="w-full min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Upload className="w-4 h-4" />
              <span>Add your voice</span>
            </button>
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
                    {copied ? (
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
            <span className="font-medium text-[var(--jx-text)] truncate">
              {fileName || 'Voice recording'}
            </span>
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
                Voice file isn&apos;t on this device — add it again to hear it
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
                <button
                  type="button"
                  disabled={inputDisabled}
                  onClick={onResync}
                  className="flex-1 min-h-[44px] min-w-[96px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Re-sync</span>
                </button>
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
              Captions matched to your voice · {spec.scenes.length} scenes ·{' '}
              {spec.meta.durationSec.toFixed(1)} s
            </p>
            {confidence !== undefined && confidence < 0.35 && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Your voice may not match the script. Captions are best-effort.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
