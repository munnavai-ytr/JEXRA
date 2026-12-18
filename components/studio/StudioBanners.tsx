'use client';

import React from 'react';
import {
  AlertTriangle,
  Flame,
  Gauge,
  Play,
  RotateCcw,
  ThermometerSnowflake,
  X,
} from 'lucide-react';
import type { ActiveJobRecord } from '@/lib/shortkit/engine/jobStorage';
import type { Heat } from '@/lib/shortkit/engine/safety';

export const CrashRecoveryBanner = React.memo(function CrashRecoveryBanner({
  job,
  onResume,
  onDismiss,
}: {
  job: ActiveJobRecord;
  onResume: () => void;
  onDismiss: () => void;
}) {
  const segLabel =
    typeof job.segmentIndex === 'number' && typeof job.totalSegments === 'number'
      ? ` (segment ${job.segmentIndex + 1}/${job.totalSegments})`
      : typeof job.frame === 'number' && typeof job.totalFrames === 'number'
        ? ` (frame ${job.frame}/${job.totalFrames})`
        : '';

  return (
    <div
      role="status"
      className="rounded-2xl border border-amber-500/50 bg-amber-500/15 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-300 space-y-2"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div className="flex-1">
          <div className="font-semibold">
            Last {job.kind} job was interrupted before finishing{segLabel}.
          </div>
          <div className="opacity-85 mt-0.5">
            The browser may have closed the tab due to memory or heat.
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {job.kind === 'export' && (
          <button
            type="button"
            onClick={onResume}
            className="min-h-[34px] rounded-xl bg-amber-600 text-white px-3 py-1.5 font-semibold inline-flex items-center gap-1.5 hover:opacity-90"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Resume export</span>
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[34px] rounded-xl bg-[var(--jx-surface)] border border-amber-500/40 px-3 py-1.5 font-medium inline-flex items-center gap-1"
        >
          <X className="w-3.5 h-3.5" />
          <span>Dismiss</span>
        </button>
      </div>
    </div>
  );
});

export const SlowPreviewBanner = React.memo(function SlowPreviewBanner({
  avgMs,
  onSwitch360,
}: {
  avgMs: number;
  onSwitch360: () => void;
}) {
  return (
    <div className="rounded-2xl border border-sky-500/40 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-800 dark:text-sky-300 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Gauge className="w-4 h-4 shrink-0" />
        <span>
          Slow draw ({avgMs.toFixed(0)} ms/f &gt; 150 ms). Use 360×640 preview for smoother phone safety.
        </span>
      </div>
      <button
        type="button"
        onClick={onSwitch360}
        className="shrink-0 min-h-[32px] rounded-xl bg-sky-600 text-white px-2.5 py-1 text-[11px] font-semibold"
      >
        Switch to 360×640
      </button>
    </div>
  );
});

export const HeatBanner = React.memo(function HeatBanner({
  heat,
  coolingSec,
  hotPaused,
  onResumeHot,
  onCancelHot,
}: {
  heat: Heat;
  coolingSec: number;
  hotPaused: boolean;
  onResumeHot?: () => void;
  onCancelHot?: () => void;
}) {
  if (heat === 'cool' && coolingSec <= 0 && !hotPaused) return null;

  return (
    <div
      role="status"
      className={`rounded-2xl border px-3.5 py-2.5 text-xs space-y-2 ${
        hotPaused || heat === 'critical' || heat === 'hot'
          ? 'border-orange-500/50 bg-orange-500/15 text-orange-800 dark:text-orange-300'
          : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
      }`}
    >
      <div className="flex items-center gap-2 font-semibold">
        {coolingSec > 0 ? (
          <ThermometerSnowflake className="w-4 h-4 shrink-0" />
        ) : (
          <Flame className="w-4 h-4 shrink-0" />
        )}
        <span>
          {hotPaused
            ? `Device got warm (${heat}) — paused to protect your phone.`
            : coolingSec > 0
              ? `Cooling phone… ${coolingSec}s (${heat})`
              : `Thermal status: ${heat} — pacing bursts automatically`}
        </span>
      </div>

      {hotPaused && onResumeHot && onCancelHot && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onResumeHot}
            className="min-h-[34px] rounded-xl bg-orange-600 text-white px-3 py-1.5 font-semibold inline-flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Resume now</span>
          </button>
          <button
            type="button"
            onClick={onCancelHot}
            className="min-h-[34px] rounded-xl bg-[var(--jx-surface)] border border-orange-500/40 px-3 py-1.5 font-medium"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
});
