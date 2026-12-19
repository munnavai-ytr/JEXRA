'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Film,
  Flame,
  Loader2,
  Pause,
  Play,
  Power,
  RotateCcw,
  ThermometerSnowflake,
  X,
} from 'lucide-react';
import type { DemoStory } from '@/lib/shortkit/engine/demos/types';
import {
  EXPORT_RESOLUTIONS,
  estimateFileSizeMb,
  resolveExportFrames,
} from '@/lib/shortkit/engine/export/mp4Helpers';
import type { Heat } from '@/lib/shortkit/engine/safety';
import type { ActiveJobRecord } from '@/lib/shortkit/engine/jobStorage';
import { StudioDiagnosticsPanel } from '@/components/studio/StudioDiagnosticsPanel';
import {
  capResToMax,
  detectTier,
  estimateExportSeconds,
  formatEtaHint,
  nextLighterSetting,
  readBrowserTierInput,
  settingsForTier,
} from '@/lib/story/deviceTier';
import {
  loadPerfHistory,
  medianMsPerFrameForRes,
  type StoryResId,
} from '@/lib/story/perfHistory';
import {
  formatBytes,
  getStorageInfo,
  isLowStorageForExport,
  type StorageInfo,
} from '@/lib/story/storage';
import { useAppStore } from '@/store/useAppStore';
import {
  HOT_COOL_MESSAGE,
  useStoryEngine,
  type ExportFinishedPayload,
} from './useStoryEngine';

const RES_OPTIONS: readonly StoryResId[] = ['360p', '540p', '720p'];

function pickInitialRes(
  lowEndMode: boolean,
  defaultResolution: string,
  tierDefault: StoryResId,
  maxRes: StoryResId
): StoryResId {
  if (lowEndMode) return '360p';
  const fromSettings: StoryResId =
    defaultResolution === '480p'
      ? '540p'
      : defaultResolution === '720p' || defaultResolution === '1080p'
        ? '720p'
        : tierDefault;
  // Prefer the lighter of device tier default and user setting, capped at maxRes
  const rank: Record<StoryResId, number> = { '360p': 0, '540p': 1, '720p': 2 };
  const chosen = rank[tierDefault] < rank[fromSettings] ? tierDefault : fromSettings;
  return capResToMax(chosen, maxRes);
}

function formatClock(frames: number, fps = 30): string {
  const totalSec = Math.max(0, Math.floor(frames / fps));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function heatChipClass(heat: Heat): string {
  switch (heat) {
    case 'cool':
      return 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    case 'warm':
      return 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300';
    case 'hot':
    case 'critical':
      return 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-400';
  }
}

export function StoryStage({
  story,
  interruptedJob,
  onDismissInterrupted,
  onBackToReview,
  onExportFinished,
}: {
  story: DemoStory;
  interruptedJob?: ActiveJobRecord | null;
  onDismissInterrupted?: () => void;
  onBackToReview: () => void;
  onExportFinished: (res: ExportFinishedPayload) => Promise<void> | void;
}) {
  const settings = useAppStore((s) => s.settings);

  const initialPerf = useMemo(() => loadPerfHistory(), []);
  const tierSettings = useMemo(() => {
    const tier = detectTier(readBrowserTierInput(settings.lowEndMode, initialPerf));
    return settingsForTier(tier);
  }, [settings.lowEndMode, initialPerf]);

  const [resId, setResId] = useState<StoryResId>(() =>
    pickInitialRes(
      settings.lowEndMode,
      settings.defaultResolution,
      tierSettings.resId,
      tierSettings.maxRes
    )
  );
  const [gentle, setGentle] = useState<boolean>(() => tierSettings.gentle);
  const [quickTestBlobUrl, setQuickTestBlobUrl] = useState<string | null>(null);
  const [storageInfo, setStorageInfo] = useState<StorageInfo>({
    usage: null,
    quota: null,
    persisted: null,
  });

  useEffect(() => {
    let active = true;
    void getStorageInfo().then((info) => {
      if (active) setStorageInfo(info);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (quickTestBlobUrl) URL.revokeObjectURL(quickTestBlobUrl);
    };
  }, [quickTestBlobUrl]);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const engine = useStoryEngine(story, mountRef, {
    tier: tierSettings.tier,
    previewScale: tierSettings.previewScale,
    shadow: tierSettings.shadow,
  });

  const isHot = engine.heat === 'hot' || engine.heat === 'critical';
  const preset = EXPORT_RESOLUTIONS[resId];
  const fullFrames = resolveExportFrames('full', story.frames);
  const estMb = useMemo(
    () => estimateFileSizeMb(fullFrames, 30, preset.bitrate),
    [fullFrames, preset.bitrate]
  );
  const estBytes = estMb * 1024 * 1024;
  const lowStorage = isLowStorageForExport(storageInfo, estBytes);

  const etaHint = useMemo(() => {
    const median = medianMsPerFrameForRes(initialPerf, resId);
    const secs = estimateExportSeconds(fullFrames, median);
    return formatEtaHint(secs);
  }, [initialPerf, resId, fullFrames]);

  const fallbackOption = useMemo(() => nextLighterSetting(resId, gentle), [resId, gentle]);
  const interruptedFallback = useMemo(() => {
    if (!interruptedJob) return null;
    const prevRes: StoryResId =
      interruptedJob.resId === '360p' ||
      interruptedJob.resId === '540p' ||
      interruptedJob.resId === '720p'
        ? interruptedJob.resId
        : resId;
    return nextLighterSetting(prevRes, Boolean(interruptedJob.gentle));
  }, [interruptedJob, resId]);

  const navInfo = useMemo(() => {
    if (typeof navigator === 'undefined') {
      return { cores: 'n/a', memory: 'n/a' };
    }
    const nav = navigator as Navigator & { deviceMemory?: number };
    return {
      cores:
        typeof nav.hardwareConcurrency === 'number' ? String(nav.hardwareConcurrency) : 'n/a',
      memory: typeof nav.deviceMemory === 'number' ? `${nav.deviceMemory} GB` : 'n/a',
    };
  }, []);

  const pct =
    engine.exportProgress && engine.exportProgress.total > 0
      ? Math.min(100, Math.round((engine.exportProgress.frame / engine.exportProgress.total) * 100))
      : 0;

  const runExportWith = (targetRes: StoryResId, targetGentle: boolean) => {
    setQuickTestBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    void engine.startExport({
      resId: targetRes,
      durationId: 'full',
      gentle: targetGentle,
      onFinished: async (res) => {
        await onExportFinished(res);
      },
    });
  };

  const handleMakeVideo = () => {
    runExportWith(resId, gentle);
  };

  const handleFallbackRetry = (targetRes: StoryResId, targetGentle: boolean) => {
    onDismissInterrupted?.();
    setResId(targetRes);
    setGentle(targetGentle);
    runExportWith(targetRes, targetGentle);
  };

  const handleQuickTest = () => {
    setQuickTestBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    void engine.startExport({
      resId,
      durationId: '2s',
      gentle,
      onFinished: (res) => {
        const url = URL.createObjectURL(res.blob);
        setQuickTestBlobUrl(url);
      },
    });
  };

  return (
    <div className="space-y-4">
      {/* Top info bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={engine.exporting}
          onClick={onBackToReview}
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to review</span>
        </button>

        <span
          aria-label={`Phone temperature status: ${engine.heat}`}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold capitalize ${heatChipClass(
            engine.heat
          )}`}
        >
          <Flame className="w-3 h-3" />
          <span>{engine.heat}</span>
        </span>
      </div>

      {/* Interrupted export recovery card (R6) */}
      {interruptedJob && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2.5 text-xs text-amber-800 dark:text-amber-200"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold leading-[1.45]">Your last export didn&apos;t finish</p>
              <p className="text-[11px] leading-[1.45] opacity-90 break-words">
                The tab closed or ran out of memory
                {interruptedJob.resId ? ` during ${interruptedJob.resId}` : ''}. Try a lighter
                setting so it finishes smoothly.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {interruptedFallback && (
              <button
                type="button"
                disabled={engine.exporting || isHot || !engine.webgl2Available}
                onClick={() =>
                  handleFallbackRetry(interruptedFallback.resId, interruptedFallback.gentle)
                }
                className="min-h-[44px] px-3.5 rounded-xl bg-amber-600 text-white font-semibold disabled:opacity-50"
              >
                {interruptedFallback.label}
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismissInterrupted?.()}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text)] font-semibold"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Preview stage (never auto-started) */}
      <div className="mx-auto w-full max-w-[340px]">
        <div
          className="relative w-full aspect-[9/16] max-h-[70vh] overflow-hidden rounded-2xl border border-[var(--jx-border)] bg-[var(--jx-surface)]"
        >
          <div ref={mountRef} className="w-full h-full" />

          {!engine.engineRunning && !engine.exporting && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[var(--jx-surface)]">
              <div className="w-12 h-12 rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center">
                <Power className="w-5 h-5 text-[var(--jx-accent)]" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-display font-semibold text-[var(--jx-text)] leading-[1.4]">
                  Tap to load preview
                </p>
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] break-words">
                  {story.title} · {Math.round(story.frames / 30)}s
                </p>
                {isHot && (
                  <p className="text-xs font-medium text-rose-500 pt-1">{HOT_COOL_MESSAGE}</p>
                )}
              </div>
              <button
                type="button"
                disabled={!engine.webgl2Available || isHot}
                onClick={engine.startPreview}
                className="min-h-[44px] px-5 rounded-xl jexra-gradient text-sm font-semibold text-zinc-950 inline-flex items-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Play className="w-4 h-4" />
                <span>Start preview</span>
              </button>
            </div>
          )}

          {(engine.loading || engine.exporting) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-black/55 text-white px-5 text-center">
              <Loader2 className="w-6 h-6 animate-spin" />
              <p className="text-xs font-medium">
                {engine.exporting
                  ? 'Making MP4 video (preview paused to save memory)…'
                  : 'Loading preview…'}
              </p>
              {engine.coolingSec > 0 && (
                <p className="text-xs font-mono inline-flex items-center gap-1.5 text-amber-300">
                  <ThermometerSnowflake className="w-3.5 h-3.5" />
                  <span>Cooling {engine.coolingSec}s…</span>
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Preview error / notice */}
      {engine.error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-2.5 text-xs text-rose-600 dark:text-rose-400"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="break-words">{engine.error}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isHot || !engine.webgl2Available}
              onClick={engine.startPreview}
              className="min-h-[44px] px-3.5 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-50"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => void engine.resetEngine()}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text)] font-semibold"
            >
              Reset engine
            </button>
          </div>
        </div>
      )}

      {engine.notice && (
        <div
          role="status"
          className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300"
        >
          {engine.notice}
        </div>
      )}

      {/* Playback controls */}
      {engine.engineRunning && !engine.exporting && (
        <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={engine.loading}
              onClick={engine.togglePlay}
              className="flex-1 min-h-[44px] px-4 rounded-xl jexra-gradient text-xs sm:text-sm font-semibold text-zinc-950 inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {engine.playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{engine.playing ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              disabled={engine.loading}
              onClick={engine.restart}
              aria-label="Restart preview"
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void engine.resetEngine()}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Reset
            </button>
          </div>

          <div className="space-y-1">
            <input
              type="range"
              aria-label="Seek story frame"
              min={0}
              max={Math.max(1, story.frames - 1)}
              value={engine.frame}
              disabled={engine.loading}
              onChange={(e) => engine.seek(Number(e.target.value))}
              className="w-full accent-[var(--jx-accent)] min-h-[36px]"
            />
            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--jx-text-2)]">
              <span>
                {formatClock(engine.frame)} / {formatClock(story.frames)}
              </span>
              <span>
                f{engine.frame}/{story.frames}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Make video (MP4) card */}
      <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3.5">
        <div className="flex items-center gap-2">
          <Film className="w-4 h-4 text-[var(--jx-accent)]" />
          <h2 className="text-sm font-display font-semibold text-[var(--jx-text)]">
            Make MP4 video
          </h2>
        </div>

        {!engine.webcodecsSupported ? (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 leading-[1.5]">
            This browser can&apos;t make MP4 videos yet. You can still preview.
          </div>
        ) : (
          <>
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[var(--jx-text)]">Resolution</span>
              <div className="grid grid-cols-3 gap-2">
                {RES_OPTIONS.map((opt) => {
                  const active = resId === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={engine.exporting}
                      aria-pressed={active}
                      onClick={() => setResId(opt)}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        active
                          ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
                          : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.45]">
                Est. size ~{estMb.toFixed(1)} MB · {preset.label} · Phones may take several minutes
                — keep the screen on.
              </p>
              {(tierSettings.tier === 'low' || etaHint) && (
                <p className="text-[11px] text-[var(--jx-accent)] leading-[1.45]">
                  {tierSettings.tier === 'low'
                    ? `Recommended for this phone: ${tierSettings.resId} with Gentle mode.`
                    : ''}
                  {tierSettings.tier === 'low' && etaHint ? ' · ' : ''}
                  {etaHint ?? ''}
                </p>
              )}
            </div>

            {lowStorage && (
              <div
                role="status"
                className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2 leading-[1.45]"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Storage looks low on this device. You can still export, or delete old videos to
                  make room.
                </span>
              </div>
            )}

            <label className="flex items-center gap-2.5 min-h-[44px] text-xs text-[var(--jx-text)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={gentle}
                disabled={engine.exporting}
                onChange={(e) => setGentle(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--jx-accent)]"
              />
              <span>Gentle (cooler phone, slower)</span>
            </label>

            {engine.exporting && (
              <div className="space-y-2 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3">
                <div className="h-2 w-full rounded-full bg-black/15 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full jexra-gradient transition-[width] duration-200"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-[var(--jx-text-2)]">
                  <span>
                    {pct}% · {engine.exportProgress?.frame ?? 0}/{engine.exportProgress?.total ?? fullFrames}
                  </span>
                  <span>
                    Seg {(engine.exportProgress?.segmentIndex ?? 0) + 1}/
                    {engine.exportProgress?.totalSegments ?? 1}
                    {engine.exportProgress && engine.exportProgress.etaSec > 0
                      ? ` · ~${Math.round(engine.exportProgress.etaSec)}s`
                      : ''}
                  </span>
                </div>
                {engine.coolingSec > 0 && (
                  <p className="text-xs font-medium text-amber-600 dark:text-amber-300 inline-flex items-center gap-1.5">
                    <ThermometerSnowflake className="w-3.5 h-3.5" />
                    <span>Cooling phone… {engine.coolingSec}s</span>
                  </p>
                )}
                <button
                  type="button"
                  onClick={engine.cancelExport}
                  className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              </div>
            )}

            {engine.exportNotice && (
              <p className="text-xs text-amber-700 dark:text-amber-300 break-words">
                {engine.exportNotice}
              </p>
            )}

            {engine.exportError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 space-y-2 text-xs text-rose-600 dark:text-rose-400"
              >
                <p className="break-words leading-[1.45]">{engine.exportError}</p>
                {engine.lastExportFailureKind && !engine.exporting && (
                  fallbackOption ? (
                    <button
                      type="button"
                      disabled={isHot || !engine.webgl2Available}
                      onClick={() => handleFallbackRetry(fallbackOption.resId, fallbackOption.gentle)}
                      className="min-h-[44px] px-3.5 rounded-xl bg-rose-600 text-white font-semibold disabled:opacity-50"
                    >
                      {fallbackOption.label}
                    </button>
                  ) : (
                    <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.45]">
                      This phone is already on the lightest setting (360p + Gentle). Close other
                      tabs, let the phone cool down, or open Diagnostics below and tap Copy
                      diagnostics to share details.
                    </p>
                  )
                )}
              </div>
            )}

            {isHot && (
              <p className="text-xs font-medium text-rose-500">{HOT_COOL_MESSAGE}</p>
            )}

            {!engine.exporting && (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!engine.webgl2Available || isHot}
                  onClick={handleMakeVideo}
                  className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold text-zinc-950 inline-flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <Film className="w-4 h-4" />
                  <span>Make video ({Math.round(fullFrames / 30)}s MP4)</span>
                </button>

                <button
                  type="button"
                  disabled={!engine.webgl2Available || isHot}
                  onClick={handleQuickTest}
                  className="w-full min-h-[44px] rounded-xl text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] underline-offset-4 hover:underline disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Quick test (2 s)
                </button>
              </div>
            )}

            {quickTestBlobUrl && (
              <div className="pt-2 border-t border-[var(--jx-border)] space-y-2">
                <p className="text-xs font-medium text-[var(--jx-text)]">Quick 2s test preview</p>
                <video
                  src={quickTestBlobUrl}
                  controls
                  playsInline
                  className="w-full max-w-[240px] mx-auto rounded-xl border border-[var(--jx-border)] bg-black"
                />
              </div>
            )}
          </>
        )}
      </section>

      {/* Diagnostics (reuses tested StudioDiagnosticsPanel) */}
      <StudioDiagnosticsPanel
        textures={engine.stats.textures}
        geometries={engine.stats.geometries}
        heapMb={engine.stats.heapMb}
      />

      {/* Collapsed Device info row */}
      <details className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-4 py-3 text-xs text-[var(--jx-text-2)]">
        <summary className="cursor-pointer font-medium text-[var(--jx-text)] min-h-[32px] flex items-center select-none">
          Device
        </summary>
        <div className="pt-2.5 mt-2 border-t border-[var(--jx-border)] grid grid-cols-2 gap-y-1.5 gap-x-3 font-mono text-[11px]">
          <span>Tier: {tierSettings.tier}</span>
          <span>Cores: {navInfo.cores}</span>
          <span>RAM: {navInfo.memory}</span>
          <span>History: {initialPerf.length} runs</span>
          <span>
            Used: {storageInfo.usage !== null ? formatBytes(storageInfo.usage) : 'n/a'}
          </span>
          <span>
            Quota: {storageInfo.quota !== null ? formatBytes(storageInfo.quota) : 'n/a'}
          </span>
        </div>
      </details>

      {/* Hot-pause modal */}
      {engine.hotPaused && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="hot-pause-title"
        >
          <div className="w-full max-w-sm rounded-2xl bg-[var(--jx-surface)] border border-orange-500/40 p-5 space-y-4">
            <div className="flex items-start gap-3">
              <Flame className="w-5 h-5 text-orange-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 id="hot-pause-title" className="text-sm font-display font-semibold text-[var(--jx-text)]">
                  Phone got warm — paused
                </h3>
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
                  Let the phone cool down for a minute, then tap Resume to continue from the last
                  saved segment.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={engine.cancelExport}
                className="flex-1 min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={engine.resumeHotPause}
                className="flex-1 min-h-[44px] rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-500"
              >
                Resume
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
