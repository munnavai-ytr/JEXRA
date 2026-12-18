'use client';

import React from 'react';
import {
  AlertTriangle,
  Download,
  Film,
  ThermometerSnowflake,
  X,
} from 'lucide-react';
import {
  EXPORT_DURATIONS,
  EXPORT_RESOLUTIONS,
  estimateFileSizeMb,
  resolveExportFrames,
  type ExportDurationId,
  type ExportResolutionId,
} from '@/lib/shortkit/engine/export/mp4Helpers';
import type { ExportProgress } from '@/lib/shortkit/engine/export/mp4';

export interface ExportResultInfo {
  url: string;
  sizeMb: number;
  codec: string;
  label: string;
  elapsedSec: number;
  filename: string;
  resumed: boolean;
}

export interface ExportEstimateInfo {
  resId: ExportResolutionId;
  durationId: ExportDurationId;
  estSec: number;
  estMb: number;
  msPerFrame: number;
}

export const StudioExportPanel = React.memo(function StudioExportPanel({
  resId,
  durationId,
  storyFrames = 300,
  hasGeneratedStory = false,
  gentle,
  anyBusy,
  isPhoneHot,
  hotReason,
  webgl2Available,
  webcodecsSupported,
  exportLock,
  estimatingExport,
  exportEstimate,
  exportProgress,
  coolingSec,
  exportNotice,
  exportError,
  exportResult,
  videoDecodeError,
  onResChange,
  onDurationChange,
  onGentleChange,
  onEstimate,
  onStartExport,
  onCancelExport,
  onVideoDecodeError,
}: {
  resId: ExportResolutionId;
  durationId: ExportDurationId;
  storyFrames?: number;
  hasGeneratedStory?: boolean;
  gentle: boolean;
  anyBusy: boolean;
  isPhoneHot?: boolean;
  hotReason?: string | null;
  webgl2Available: boolean;
  webcodecsSupported: boolean;
  exportLock: boolean;
  estimatingExport: boolean;
  exportEstimate: ExportEstimateInfo | null;
  exportProgress: ExportProgress | null;
  coolingSec: number;
  exportNotice: string | null;
  exportError: string | null;
  exportResult: ExportResultInfo | null;
  videoDecodeError: string | null;
  onResChange: (id: ExportResolutionId) => void;
  onDurationChange: (id: ExportDurationId) => void;
  onGentleChange: (checked: boolean) => void;
  onEstimate: () => void;
  onStartExport: () => void;
  onCancelExport: () => void;
  onVideoDecodeError: (msg: string) => void;
}) {
  const selectedPreset = EXPORT_RESOLUTIONS[resId];
  const fullPresetId: ExportDurationId = hasGeneratedStory || storyFrames !== 300 ? 'full' : '10s';
  const durationChoices: ExportDurationId[] = ['2s', fullPresetId];
  const effectiveDurationId: ExportDurationId = isPhoneHot
    ? '2s'
    : durationId === '2s'
      ? '2s'
      : fullPresetId;
  const effectiveGentle = isPhoneHot ? true : gentle;
  const targetFrames = resolveExportFrames(effectiveDurationId, storyFrames);
  const fullSec = Math.round(storyFrames / 30);
  const staticSizeMb = estimateFileSizeMb(
    targetFrames,
    30,
    selectedPreset.bitrate
  );

  return (
    <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)] flex items-center gap-1.5">
          <Film className="w-3.5 h-3.5" />
          <span>Export MP4 (Resumable H.264)</span>
        </h2>
        <span className="font-mono text-[11px] text-[var(--jx-text-2)]">
          ~{staticSizeMb.toFixed(1)} MB
        </span>
      </div>

      {/* Resolution presets (360p safe phone default) */}
      <div className="grid grid-cols-4 gap-1.5">
        {(['360p', '540p', '720p', '1080p'] as ExportResolutionId[]).map((id) => {
          const preset = EXPORT_RESOLUTIONS[id];
          return (
            <button
              key={id}
              type="button"
              disabled={anyBusy}
              onClick={() => onResChange(id)}
              className={`min-h-[36px] rounded-xl px-1.5 py-1.5 text-[11px] font-mono font-semibold border transition-colors disabled:opacity-50 ${
                resId === id
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {selectedPreset.heavyWarning && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{selectedPreset.heavyWarning}</span>
        </div>
      )}

      {/* Duration presets ('2s' test default vs '10s'/'full') */}
      <div className="grid grid-cols-2 gap-2">
        {durationChoices.map((id) => {
          const dur = EXPORT_DURATIONS[id];
          const label =
            id === 'full'
              ? `Full story (${fullSec}s · ${storyFrames}f)`
              : dur.label;
          const lockedByHeat = Boolean(isPhoneHot) && id !== '2s';
          return (
            <button
              key={id}
              type="button"
              disabled={anyBusy || lockedByHeat}
              onClick={() => onDurationChange(id)}
              className={`min-h-[36px] rounded-xl px-2.5 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-50 ${
                effectiveDurationId === id
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      {/* Gentle export toggle (default ON, forced ON when hot) */}
      <label className="flex items-center gap-2 text-xs text-[var(--jx-text)] cursor-pointer select-none">
        <input
          type="checkbox"
          checked={effectiveGentle}
          disabled={anyBusy || Boolean(isPhoneHot)}
          onChange={(e) => onGentleChange(e.target.checked)}
          className="h-4 w-4 rounded accent-[var(--jx-accent)]"
        />
        <span>Gentle export — recommended on phones (60f bursts + cooling)</span>
      </label>

      {isPhoneHot && hotReason && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
          {hotReason} (Only 2s test gentle export stays enabled.)
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={anyBusy || !webgl2Available || !webcodecsSupported}
          onClick={onEstimate}
          className="min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] disabled:opacity-50"
        >
          {estimatingExport ? 'Sampling…' : 'Estimate (5f)'}
        </button>

        {exportLock && !estimatingExport ? (
          <button
            type="button"
            onClick={onCancelExport}
            className="flex-1 min-h-[40px] rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400 inline-flex items-center justify-center gap-1.5"
          >
            <X className="w-4 h-4" />
            <span>Cancel export</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={
              anyBusy ||
              !webgl2Available ||
              !webcodecsSupported ||
              (Boolean(isPhoneHot) && effectiveDurationId !== '2s')
            }
            onClick={onStartExport}
            className="flex-1 min-h-[40px] rounded-xl jexra-gradient px-3 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Film className="w-4 h-4" />
            <span>Export MP4 ({targetFrames}f)</span>
          </button>
        )}
      </div>

      {!webcodecsSupported && (
        <div className="text-xs text-red-600 dark:text-red-400">
          WebCodecs VideoEncoder is not supported in this browser.
        </div>
      )}

      {exportEstimate &&
        exportEstimate.resId === resId &&
        exportEstimate.durationId === effectiveDurationId && (
          <div className="text-[11px] font-mono text-[var(--jx-text-2)]">
            5f estimate ({selectedPreset.label}, {targetFrames}f): ~
            {exportEstimate.estSec.toFixed(1)}s ({exportEstimate.msPerFrame.toFixed(0)} ms/f) · ~
            {exportEstimate.estMb.toFixed(1)} MB
          </div>
        )}

      {exportLock && exportProgress && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between font-mono text-[11px] text-[var(--jx-text)]">
            <span>
              Seg {exportProgress.segmentIndex + 1}/{exportProgress.totalSegments} · f
              {exportProgress.frame}/{exportProgress.total} (
              {Math.round((exportProgress.frame / exportProgress.total) * 100)}%)
            </span>
            <span>
              {coolingSec > 0 ? (
                <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                  <ThermometerSnowflake className="w-3 h-3" />
                  Cooling {coolingSec}s
                </span>
              ) : (
                `${exportProgress.msPerFrame.toFixed(0)} ms/f · ETA ${exportProgress.etaSec.toFixed(1)}s`
              )}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
            <div
              className="h-full jexra-gradient transition-all duration-100"
              style={{
                width: `${Math.min(100, (exportProgress.frame / exportProgress.total) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {exportNotice && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          {exportNotice}
        </div>
      )}

      {exportError && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400 break-words">
          {exportError}
        </div>
      )}

      {exportResult && (
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
            <span>
              Ready{exportResult.resumed ? ' (resumed)' : ''}: {exportResult.label} ·{' '}
              {exportResult.sizeMb.toFixed(2)} MB
            </span>
            <span>
              {exportResult.codec} · {exportResult.elapsedSec.toFixed(1)}s
            </span>
          </div>

          <video
            controls
            playsInline
            src={exportResult.url}
            onError={(e) => {
              const mediaErr = e.currentTarget.error;
              onVideoDecodeError(
                `Video playback error (code ${mediaErr?.code ?? 'unknown'}, codec ${exportResult.codec}). Try downloading the MP4 file directly.`
              );
            }}
            className="w-full max-w-[260px] mx-auto aspect-[9/16] rounded-xl border border-[var(--jx-border)] bg-black"
          />

          {videoDecodeError && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
              {videoDecodeError}
            </div>
          )}

          <a
            href={exportResult.url}
            download={exportResult.filename}
            className="w-full min-h-[40px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:opacity-90"
          >
            <Download className="w-4 h-4" />
            <span>Download MP4 ({exportResult.filename})</span>
          </a>
        </div>
      )}
    </section>
  );
});
