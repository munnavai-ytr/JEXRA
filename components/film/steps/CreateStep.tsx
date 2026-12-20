'use client';

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  Film,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  SunMedium,
  X,
} from 'lucide-react';
import {
  EXPORT_RESOLUTIONS,
  type ExportResolutionId,
} from '@/lib/shortkit/engine/export/mp4Helpers';
import type { DeviceTier } from '@/lib/story/deviceTier';
import type { PerfEntry } from '@/lib/story/perfHistory';
import {
  estimateExport,
  resolutionSupportForTier,
  type FilmExportErrorKind,
  type FilmExportProgress,
} from '@/lib/film/export';
import { formatMmSs, type FilmPlan, type Lang } from '@/lib/film/types';
import { FilmActionBar, FilmActionBarSpacer } from '../FilmActionBar';
import { FilmPlayer } from '../create/FilmPlayer';

const RESOLUTION_ORDER: readonly ExportResolutionId[] = ['360p', '540p', '720p', '1080p'];

export interface CreateStepProps {
  plan: FilmPlan;
  voiceBlob: Blob | null;
  voiceFileName?: string;
  language: Lang;
  deviceTier: DeviceTier;
  perfHistory: readonly PerfEntry[];
  webCodecsSupported: boolean;
  resolution: ExportResolutionId;
  gentle: boolean;
  exporting: boolean;
  previewActive: boolean;
  progress: FilmExportProgress | null;
  coolingSeconds: number | null;
  hotPaused: boolean;
  warnings: string[];
  exportError: { kind: FilmExportErrorKind; message: string } | null;
  resumeInfo: { doneCount: number; totalScenes: number } | null;
  onChangeResolution: (res: ExportResolutionId) => void;
  onToggleGentle: (next: boolean) => void;
  onPreviewWebGLChange: (active: boolean) => void;
  onStartExport: (opts?: { videoOnly?: boolean }) => void;
  onCancelExport: () => void;
  onHotPauseDecision: (decision: 'resume' | 'cancel') => void;
  onDownloadVoice: () => void;
  onBack: () => void;
}

export function CreateStep({
  plan,
  voiceBlob,
  language,
  deviceTier,
  perfHistory,
  webCodecsSupported,
  resolution,
  gentle,
  exporting,
  previewActive,
  progress,
  coolingSeconds,
  hotPaused,
  warnings,
  exportError,
  resumeInfo,
  onChangeResolution,
  onToggleGentle,
  onPreviewWebGLChange,
  onStartExport,
  onCancelExport,
  onHotPauseDecision,
  onDownloadVoice,
  onBack,
}: CreateStepProps) {
  const estimate = useMemo(
    () => estimateExport(plan, resolution, deviceTier, perfHistory),
    [plan, resolution, deviceTier, perfHistory]
  );

  const selectedSupport = useMemo(
    () => resolutionSupportForTier(resolution, deviceTier),
    [resolution, deviceTier]
  );

  const canMakeMp4 = webCodecsSupported && selectedSupport.supported && !exporting && !previewActive;

  const disabledReason = useMemo(() => {
    if (exporting) return 'Exporting video…';
    if (!webCodecsSupported) return 'MP4 export is not supported in this browser';
    if (!selectedSupport.supported) return selectedSupport.reason;
    if (previewActive) return 'Close preview before exporting (automatic when you tap Make MP4)';
    return null;
  }, [exporting, webCodecsSupported, selectedSupport, previewActive]);

  const lowerResSuggestion = useMemo<ExportResolutionId | null>(() => {
    if (resolution === '1080p') return '720p';
    if (resolution === '720p') return '540p';
    if (resolution === '540p') return '360p';
    return null;
  }, [resolution]);

  const langAttr = language === 'bn' ? 'bn' : undefined;

  const phaseText = useMemo(() => {
    if (!progress) return 'Starting export…';
    switch (progress.phase) {
      case 'preparing':
        return 'Getting ready…';
      case 'audio':
        return 'Preparing your voice track…';
      case 'scene':
        return `Rendering scene ${progress.sceneIndex + 1} of ${progress.totalScenes}`;
      case 'muxing':
        return 'Combining video and voice…';
      case 'saving':
        return 'Saving MP4 to your device…';
    }
  }, [progress]);

  // Allow clicking Make MP4 even while preview is active so FilmWizard can suspend preview first,
  // unless blocked by unsupported browser/resolution or already exporting.
  const triggerEnabled = webCodecsSupported && selectedSupport.supported && !exporting;

  return (
    <div className="space-y-4" lang={langAttr}>
      {/* Title */}
      <div>
        <h1 className="text-xl font-display font-bold text-[var(--jx-text)] leading-tight">
          Create video
        </h1>
        <p className="text-xs text-[var(--jx-text-2)] mt-0.5 leading-[1.5]">
          Preview with your voice, then export one MP4 ready to save and share.
        </p>
      </div>

      {/* Preview player — suspended automatically while exporting so only one WebGL context exists */}
      {!exporting && (
        <FilmPlayer
          plan={plan}
          voiceBlob={voiceBlob}
          deviceTier={deviceTier}
          language={language}
          suspended={exporting}
          onWebGLStateChange={onPreviewWebGLChange}
        />
      )}

      {/* Active export progress */}
      {exporting && (
        <div
          className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3.5"
          aria-live="polite"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-display font-semibold text-[var(--jx-text)] leading-[1.4] flex items-center gap-2">
                <Loader2 className="w-4 h-4 text-[var(--jx-accent)] animate-spin shrink-0" />
                <span>{phaseText}</span>
              </p>
              <p className="text-xs text-[var(--jx-text-2)] tabular-nums leading-[1.4]">
                {progress ? `${progress.percent}%` : '0%'}
                {progress?.etaSec ? ` · ${formatMmSs(progress.etaSec)} left` : ''}
                {progress?.hasAudio && progress.audioCodec
                  ? ` · ${progress.audioCodec.toUpperCase()} voice`
                  : ''}
              </p>
            </div>
            <span className="text-sm font-display font-bold text-[var(--jx-accent)] tabular-nums shrink-0">
              {progress?.percent ?? 0}%
            </span>
          </div>

          <div className="h-2.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
            <div
              className="h-full rounded-full jexra-gradient transition-[width] duration-200"
              style={{ width: `${Math.max(2, progress?.percent ?? 0)}%` }}
            />
          </div>

          <p className="text-xs text-[var(--jx-text-2)] flex items-center gap-1.5 leading-[1.5]">
            <SunMedium className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>Keep this screen on — your phone will stay awake</span>
          </p>

          {coolingSeconds !== null && coolingSeconds > 0 && (
            <p className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-xs text-amber-800 dark:text-amber-300 leading-[1.5]">
              Cooling pause ({coolingSeconds}s) to keep your phone comfortable…
            </p>
          )}

          {hotPaused && (
            <div className="rounded-xl bg-amber-500/15 border border-amber-500/35 p-3 space-y-2.5">
              <p className="text-xs text-amber-900 dark:text-amber-200 font-medium leading-[1.5]">
                Your phone is getting warm. You can let it cool for a moment and continue, or stop now and resume later.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onHotPauseDecision('cancel')}
                  className="flex-1 min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                >
                  Stop for now
                </button>
                <button
                  type="button"
                  onClick={() => onHotPauseDecision('resume')}
                  className="flex-1 min-h-[44px] rounded-xl jexra-gradient text-xs font-semibold"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={onCancelExport}
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <X className="w-4 h-4" />
            Cancel export
          </button>
        </div>
      )}

      {/* Unsupported browser warning (preview still works) */}
      {!webCodecsSupported && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-900 dark:text-amber-200 leading-[1.55]">
            This browser can&apos;t make MP4 here. Try Chrome on Android or a newer iPhone browser. Your preview above still works.
          </p>
        </div>
      )}

      {/* Resume notice */}
      {!exporting && resumeInfo && resumeInfo.doneCount > 0 && (
        <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-accent)]/40 p-3.5 flex items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <p className="text-xs font-semibold text-[var(--jx-text)]">
              Continue export ({resumeInfo.doneCount} of {resumeInfo.totalScenes} scenes done)
            </p>
            <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.45]">
              Tap Make MP4 to pick up right where you left off.
            </p>
          </div>
          <Sparkles className="w-4 h-4 text-[var(--jx-accent)] shrink-0 mt-0.5" />
        </div>
      )}

      {/* Export warnings (e.g. video-only fallback when no audio encoder) */}
      {warnings.length > 0 && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-3.5 space-y-2.5">
          {warnings.map((w, i) => (
            <p key={i} className="text-xs text-amber-900 dark:text-amber-200 leading-[1.5]">
              {w}
            </p>
          ))}
          {voiceBlob && (
            <button
              type="button"
              onClick={onDownloadVoice}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-2"
            >
              <Download className="w-3.5 h-3.5" />
              Download voice
            </button>
          )}
        </div>
      )}

      {/* Error panel */}
      {!exporting && exportError && (
        <div
          role="alert"
          className="rounded-2xl bg-red-500/10 border border-red-500/30 p-3.5 space-y-2.5"
        >
          <p className="text-xs font-medium text-red-700 dark:text-red-300 leading-[1.55]">
            {exportError.message}
          </p>
          <div className="flex flex-wrap gap-2">
            {exportError.kind === 'audio' && (
              <>
                <button
                  type="button"
                  onClick={() => onStartExport({ videoOnly: true })}
                  className="min-h-[44px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold"
                >
                  Export without voice
                </button>
                {voiceBlob && (
                  <button
                    type="button"
                    onClick={onDownloadVoice}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-2"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download voice
                  </button>
                )}
              </>
            )}
            {(exportError.kind === 'memory' || exportError.kind === 'encoder') &&
              lowerResSuggestion && (
                <button
                  type="button"
                  onClick={() => {
                    onChangeResolution(lowerResSuggestion);
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold"
                >
                  Switch to {lowerResSuggestion}
                </button>
              )}
            {exportError.kind !== 'unsupported' && (
              <button
                type="button"
                onClick={() => onStartExport()}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-2"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {exportError.kind === 'contextLost' ? 'Retry scene' : 'Retry'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Export settings panel */}
      {!exporting && (
        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-[var(--jx-accent)]" />
              <h2 className="text-sm font-display font-semibold text-[var(--jx-text)]">
                Export settings
              </h2>
            </div>
            <span className="text-xs text-[var(--jx-text-2)] tabular-nums">
              {estimate.label} · ~{estimate.estimatedSizeMb} MB
            </span>
          </div>

          {/* Resolution chooser */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-[var(--jx-text-2)]">Quality</p>
            <div className="grid grid-cols-2 gap-2">
              {RESOLUTION_ORDER.map((resId) => {
                const preset = EXPORT_RESOLUTIONS[resId];
                const support = resolutionSupportForTier(resId, deviceTier);
                const selected = resolution === resId;
                return (
                  <button
                    key={resId}
                    type="button"
                    disabled={!support.supported}
                    onClick={() => onChangeResolution(resId)}
                    className={`min-h-[48px] px-3 py-2 rounded-xl border text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                      selected
                        ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-text)]'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50'
                    } disabled:opacity-45 disabled:cursor-not-allowed`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold">{resId}</span>
                      <span className="text-[10px] text-[var(--jx-text-2)] tabular-nums">
                        {preset.label}
                      </span>
                    </div>
                    {!support.supported && support.reason && (
                      <p className="text-[10px] text-[var(--jx-text-2)] mt-0.5 leading-snug">
                        {support.reason}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Gentle mode toggle */}
          <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer min-h-[44px]">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-[var(--jx-text)] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                Gentle mode
              </p>
              <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.45]">
                Takes short cooling pauses between scenes to keep your phone cool.
              </p>
            </div>
            <input
              type="checkbox"
              checked={gentle}
              onChange={(e) => onToggleGentle(e.target.checked)}
              className="w-5 h-5 accent-[var(--jx-accent)] shrink-0 cursor-pointer"
            />
          </label>
        </section>
      )}

      {/* Honest limits */}
      <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.55] px-1">
        3 locations, up to 3 characters on screen at once, background crowd is 1–2 people, scenes switch with hard cuts, up to 1 minute.
      </p>

      <FilmActionBarSpacer />

      <FilmActionBar disabledReason={triggerEnabled ? null : disabledReason}>
        <button
          type="button"
          onClick={onBack}
          disabled={exporting}
          className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] flex items-center gap-1.5 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <button
          type="button"
          disabled={!triggerEnabled}
          onClick={() => onStartExport()}
          className="flex-1 min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          title={canMakeMp4 ? 'Create MP4 file' : disabledReason ?? undefined}
        >
          <Film className="w-4 h-4" />
          {resumeInfo && resumeInfo.doneCount > 0 ? 'Continue MP4' : 'Make MP4'}
        </button>
      </FilmActionBar>
    </div>
  );
}
