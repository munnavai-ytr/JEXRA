'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Film,
  Loader2,
  Share2,
  X,
} from 'lucide-react';
import type { ModuleRegistry, VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { getVoice } from '@/lib/audio/voiceStore';
import {
  buildExportFileName,
  defaultExportQuality,
  describeExportError,
  estimateExport,
  formatEstimateRange,
  planExport,
  type DescribedExportError,
  type ExportTier,
} from '@/lib/export';
import type { ExportProgress } from '@/lib/export/browser/exportMp4';

interface ExportCardProps {
  plan: VideoPlan;
  spec: VideoSpec;
  registry: ModuleRegistry;
  projectScopeId: string;
  voiceMissing: boolean;
  disabled?: boolean;
  onExportingChange: (exporting: boolean) => void;
}

interface ExportDoneInfo {
  blobUrl: string;
  file: File;
  fileName: string;
  sizeBytes: number;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  fellBackFrom: ExportTier | null;
  audioCodec: 'aac' | 'opus' | null;
  audioMissing: boolean;
  canShareFile: boolean;
  verifiedPictureOk: boolean;
  diagnosticsText: string;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatPhaseLabel(p: ExportProgress): string {
  switch (p.phase) {
    case 'preparing':
      return 'Preparing…';
    case 'rendering':
      return `Rendering frames ${p.done} / ${p.total}`;
    case 'audio':
      return 'Encoding audio…';
    case 'finishing':
      return 'Finishing file…';
  }
}

function checkCanShareFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export function ExportCard({
  plan,
  spec,
  registry,
  projectScopeId,
  voiceMissing,
  disabled = false,
  onExportingChange,
}: ExportCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [quality, setQuality] = useState<ExportTier>('medium');
  const [supported, setSupported] = useState<boolean | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [estimateText, setEstimateText] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress>({
    phase: 'preparing',
    done: 0,
    total: 0,
    ratio: 0,
    etaSec: null,
  });
  const [wentBackground, setWentBackground] = useState(false);
  const [error, setError] = useState<DescribedExportError | null>(null);
  const [doneInfo, setDoneInfo] = useState<ExportDoneInfo | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [copiedDiag, setCopiedDiag] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const calAbortRef = useRef<AbortController | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const doneUrlRef = useRef<string | null>(null);
  const calibratedOnceRef = useRef(false);

  const currentPlan = useMemo(
    () =>
      planExport({
        durationSec: spec.meta.durationSec,
        fps: spec.meta.fps,
        quality,
      }),
    [spec.meta.durationSec, spec.meta.fps, quality]
  );

  const hasVoice = Boolean(spec.audio.voice) && !voiceMissing;

  const revokeDoneUrl = useCallback(() => {
    if (doneUrlRef.current) {
      try {
        URL.revokeObjectURL(doneUrlRef.current);
      } catch {
        // ignore
      }
      doneUrlRef.current = null;
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // ignore
      }
      wakeLockRef.current = null;
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      calAbortRef.current?.abort();
      void releaseWakeLock();
      revokeDoneUrl();
    };
  }, [releaseWakeLock, revokeDoneUrl]);

  // Warn on tab close only while actively exporting
  useEffect(() => {
    if (!exporting) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [exporting]);

  // Detect backgrounding during export
  useEffect(() => {
    if (!exporting) return;
    const onVisibility = () => {
      if (document.hidden) {
        setWentBackground(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [exporting]);

  // Run GPU-synced calibration (lazy-loaded) for a specific quality tier
  const runCalibration = useCallback(
    async (tier: ExportTier, pickDefaultFrom1080p: boolean) => {
      calAbortRef.current?.abort();
      const ctrl = new AbortController();
      calAbortRef.current = ctrl;
      setCalibrating(true);

      try {
        const [{ calibrateExportTier, getCachedExportTimings }, { isWebCodecsExportSupported }] =
          await Promise.all([
            import('@/lib/export/browser/calibrate'),
            import('@/lib/export/browser/support'),
          ]);

        if (ctrl.signal.aborted) return;

        const isOk = await isWebCodecsExportSupported();
        if (ctrl.signal.aborted) return;
        setSupported(isOk);

        if (!isOk) {
          setEstimateText(null);
          return;
        }

        let targetTier = tier;
        let cal = getCachedExportTimings(targetTier);

        if (pickDefaultFrom1080p && !calibratedOnceRef.current) {
          calibratedOnceRef.current = true;
          const highRes = await calibrateExportTier(spec, registry, 'high', ctrl.signal);
          if (ctrl.signal.aborted) return;
          const preferred = defaultExportQuality(highRes.achievableFps);
          targetTier = preferred;
          setQuality(preferred);
          cal =
            preferred === 'high'
              ? highRes
              : await calibrateExportTier(spec, registry, preferred, ctrl.signal);
        } else if (!cal) {
          cal = await calibrateExportTier(spec, registry, targetTier, ctrl.signal);
        }

        if (ctrl.signal.aborted || !cal) return;
        const p = planExport({
          durationSec: spec.meta.durationSec,
          fps: spec.meta.fps,
          quality: targetTier,
        });
        const est = estimateExport({
          frames: p.frames,
          msPerFrameRender: cal.msPerFrameRender,
          msPerFrameEncode: cal.msPerFrameEncode,
          audioSec: hasVoice ? p.durationSec : 0,
        });
        setEstimateText(formatEstimateRange(est.lowSec, est.highSec));
      } catch {
        // Leave fallback estimate copy cleanly
      } finally {
        if (calAbortRef.current === ctrl) {
          calAbortRef.current = null;
          setCalibrating(false);
        }
      }
    },
    [spec, registry, hasVoice]
  );

  // Trigger lazy calibration when user opens the card
  const handleToggleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && !calibratedOnceRef.current && !exporting) {
      void runCalibration('high', true);
    }
  };

  const handleSelectQuality = (nextTier: ExportTier) => {
    if (exporting || nextTier === quality) return;
    setQuality(nextTier);
    setError(null);
    void runCalibration(nextTier, false);
  };

  const handleStartExport = useCallback(
    async (overrideQuality?: ExportTier) => {
      if (exporting || disabled) return;
      const targetTier = overrideQuality ?? quality;
      if (overrideQuality) setQuality(overrideQuality);

      calAbortRef.current?.abort();
      setCalibrating(false);
      setError(null);
      setShowDetails(false);
      setCopiedDiag(false);
      setWentBackground(false);
      revokeDoneUrl();
      setDoneInfo(null);

      // Quick browser support check before switching UI state
      try {
        const { isWebCodecsExportSupported } = await import('@/lib/export/browser/support');
        const ok = await isWebCodecsExportSupported();
        setSupported(ok);
        if (!ok) {
          setError(describeExportError({ name: 'Error', message: 'not supported' }, { quality: targetTier }));
          return;
        }
      } catch {
        setSupported(false);
        setError(describeExportError({ name: 'Error', message: 'not supported' }, { quality: targetTier }));
        return;
      }

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setExporting(true);
      onExportingChange(true);
      setProgress({ phase: 'preparing', done: 0, total: currentPlan.frames, ratio: 0.02, etaSec: null });

      // Request Wake Lock when supported (never fail export if denied)
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinel> };
        };
        if (nav.wakeLock?.request) {
          wakeLockRef.current = await nav.wakeLock.request('screen');
        }
      } catch {
        // ignore wake lock denial
      }

      try {
        // Read voice blob strictly from IndexedDB if attached
        let voiceBlob: Blob | null = null;
        if (spec.audio.voice && !voiceMissing) {
          const rec = await getVoice(projectScopeId, spec.audio.voice.assetId);
          voiceBlob = rec?.blob ?? null;
        }

        const { exportVideoToMp4 } = await import('@/lib/export/browser/exportMp4');
        const result = await exportVideoToMp4({
          spec,
          registry,
          quality: targetTier,
          look: 'standard',
          voiceBlob,
          signal: ctrl.signal,
          onProgress: (p) => setProgress(p),
        });

        if (ctrl.signal.aborted) return;

        const fileName = buildExportFileName(plan.title, new Date());
        const file = new File([result.blob], fileName, { type: 'video/mp4' });
        const blobUrl = URL.createObjectURL(result.blob);
        doneUrlRef.current = blobUrl;

        setDoneInfo({
          blobUrl,
          file,
          fileName,
          sizeBytes: result.blob.size,
          width: result.width,
          height: result.height,
          fps: result.fps,
          durationSec: result.durationSec,
          fellBackFrom: result.fellBackFrom,
          audioCodec: result.audioCodec,
          audioMissing: result.audioMissing,
          canShareFile: checkCanShareFile(file),
          verifiedPictureOk: result.verifiedPictureOk,
          diagnosticsText: result.diagnostics.summaryText,
        });
        setExpanded(true);

        // Update estimate range from real measured export timings
        const est = estimateExport({
          frames: currentPlan.frames,
          msPerFrameRender: result.measuredRenderMs,
          msPerFrameEncode: result.measuredEncodeMs,
          audioSec: hasVoice ? result.durationSec : 0,
        });
        setEstimateText(formatEstimateRange(est.lowSec, est.highSec));
      } catch (err) {
        revokeDoneUrl();
        setDoneInfo(null);
        const desc = describeExportError(err, { quality: targetTier });
        if (desc) {
          setError(desc);
        }
      } finally {
        abortRef.current = null;
        setExporting(false);
        setWentBackground(false);
        onExportingChange(false);
        void releaseWakeLock();
      }
    },
    [
      exporting,
      disabled,
      quality,
      revokeDoneUrl,
      onExportingChange,
      currentPlan.frames,
      spec,
      voiceMissing,
      projectScopeId,
      registry,
      plan.title,
      hasVoice,
      releaseWakeLock,
    ]
  );

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleShare = async () => {
    if (!doneInfo || !doneInfo.canShareFile) return;
    try {
      await navigator.share({
        files: [doneInfo.file],
        title: plan.title,
      });
    } catch {
      // User dismissed share sheet — ignore silently
    }
  };

  const handleErrorAction = (actionLabel: string | null | undefined) => {
    if (!actionLabel) {
      setError(null);
      return;
    }
    if (actionLabel.includes('720p')) {
      void handleStartExport('medium');
    } else {
      void handleStartExport(quality);
    }
  };

  const handleCopyDiagnostics = async (text: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedDiag(true);
        window.setTimeout(() => setCopiedDiag(false), 1800);
      }
    } catch {
      // ignore clipboard errors
    }
  };

  const phaseText = formatPhaseLabel(progress);
  const progressPct = Math.round(Math.max(0, Math.min(1, progress.ratio)) * 100);
  const etaText =
    progress.phase === 'rendering' && progress.etaSec !== null && progress.etaSec > 0
      ? formatEstimateRange(progress.etaSec, Math.ceil(progress.etaSec * 1.25))
      : null;

  return (
    <section
      aria-label="Export MP4"
      className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3"
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
          <h2 className="text-sm font-semibold text-[var(--jx-text)] truncate">Export</h2>
        </div>
        {!exporting && !doneInfo && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={handleToggleExpand}
            className="min-h-[36px] px-2 text-[11px] font-medium text-[var(--jx-text-2)] inline-flex items-center gap-1"
          >
            <span>{expanded ? 'Hide options' : 'Quality'}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>

      {/* Done state */}
      {doneInfo && !exporting && (
        <div className="space-y-3">
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--jx-text)]">
              <CheckCircle2 className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
              <span className="truncate">{doneInfo.fileName}</span>
            </div>
            <p className="text-[11px] font-mono text-[var(--jx-text-2)]">
              {formatBytes(doneInfo.sizeBytes)} · {doneInfo.durationSec.toFixed(1)} s ·{' '}
              {doneInfo.width}×{doneInfo.height} · {doneInfo.fps} fps
              {doneInfo.audioCodec === 'opus' ? ' · audio encoded as Opus' : ''}
            </p>
            {doneInfo.verifiedPictureOk && (
              <p className="text-[11px] font-medium text-[var(--jx-accent)]">
                Checked: picture OK
              </p>
            )}
            {doneInfo.fellBackFrom && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Adjusted to {doneInfo.width}×{doneInfo.height} for this device.
              </p>
            )}
            {doneInfo.audioMissing && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400">
                Voice file wasn&apos;t on this device — exported without sound.
              </p>
            )}
            {doneInfo.diagnosticsText && (
              <div className="pt-1">
                <button
                  type="button"
                  aria-expanded={showDetails}
                  onClick={() => setShowDetails((prev) => !prev)}
                  className="min-h-[32px] text-[11px] font-medium text-[var(--jx-text-3)] inline-flex items-center gap-1"
                >
                  <span>Details</span>
                  {showDetails ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
                {showDetails && (
                  <div className="mt-1.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5 space-y-2">
                    <pre className="text-[10px] font-mono text-[var(--jx-text-2)] whitespace-pre-wrap break-all leading-relaxed">
                      {doneInfo.diagnosticsText}
                    </pre>
                    <button
                      type="button"
                      onClick={() => void handleCopyDiagnostics(doneInfo.diagnosticsText)}
                      className="min-h-[32px] px-2.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
                    >
                      {copiedDiag ? (
                        <>
                          <Check className="w-3 h-3 text-[var(--jx-accent)]" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy details</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="w-full flex justify-center">
            <video
              src={doneInfo.blobUrl}
              controls
              playsInline
              aria-label="Exported video preview"
              className="w-full max-w-[220px] aspect-[9/16] rounded-xl border border-[var(--jx-border)] bg-black"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <a
              href={doneInfo.blobUrl}
              download={doneInfo.fileName}
              className="min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Save to phone</span>
            </a>
            {doneInfo.canShareFile ? (
              <button
                type="button"
                onClick={() => void handleShare()}
                className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2"
              >
                <Share2 className="w-4 h-4" />
                <span>Share</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  revokeDoneUrl();
                  setDoneInfo(null);
                  setShowDetails(false);
                }}
                className="min-h-[46px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-2"
              >
                <Film className="w-4 h-4" />
                <span>Export again</span>
              </button>
            )}
          </div>
          {doneInfo.canShareFile && (
            <button
              type="button"
              onClick={() => {
                revokeDoneUrl();
                setDoneInfo(null);
                setShowDetails(false);
              }}
              className="w-full min-h-[40px] text-xs font-medium text-[var(--jx-text-2)]"
            >
              Export again
            </button>
          )}
        </div>
      )}

      {/* Active export progress state */}
      {exporting && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 min-w-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)] shrink-0" />
                <span className="truncate">{phaseText}</span>
              </span>
              <span className="font-mono tabular-nums text-[var(--jx-text-3)] shrink-0">
                {progressPct}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPct}
              className="w-full h-2.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden border border-[var(--jx-border)]"
            >
              <div
                className="h-full jexra-gradient transition-[width] duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--jx-text-3)]">
              <span>{etaText ? `${etaText} left` : 'Keep this screen open'}</span>
              <span>
                {currentPlan.width}×{currentPlan.height} · {currentPlan.fps} fps
              </span>
            </div>
          </div>

          {wentBackground && (
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              Keep this screen open until the export finishes.
            </p>
          )}

          <button
            type="button"
            onClick={handleCancel}
            className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cancel</span>
          </button>
        </div>
      )}

      {/* Idle / collapsed state */}
      {!exporting && !doneInfo && (
        <div className="space-y-3">
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2.5 space-y-2 text-xs text-rose-500 dark:text-rose-400"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{error.message}</p>
              </div>
              {(error.action || error.secondaryAction) && (
                <div className="flex flex-wrap gap-2">
                  {error.action && (
                    <button
                      type="button"
                      onClick={() => handleErrorAction(error.action)}
                      className="min-h-[40px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
                    >
                      {error.action}
                    </button>
                  )}
                  {error.secondaryAction && (
                    <button
                      type="button"
                      onClick={() => handleErrorAction(error.secondaryAction)}
                      className="min-h-[40px] px-3 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)]"
                    >
                      {error.secondaryAction}
                    </button>
                  )}
                </div>
              )}
              {error.diagnostics && (
                <div>
                  <button
                    type="button"
                    aria-expanded={showDetails}
                    onClick={() => setShowDetails((prev) => !prev)}
                    className="min-h-[32px] text-[11px] font-medium text-[var(--jx-text-3)] inline-flex items-center gap-1"
                  >
                    <span>Details</span>
                    {showDetails ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                  {showDetails && (
                    <div className="mt-1.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2.5 space-y-2">
                      <pre className="text-[10px] font-mono text-[var(--jx-text-2)] whitespace-pre-wrap break-all leading-relaxed">
                        {error.diagnostics}
                      </pre>
                      <button
                        type="button"
                        onClick={() => void handleCopyDiagnostics(error.diagnostics!)}
                        className="min-h-[32px] px-2.5 rounded-md bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5"
                      >
                        {copiedDiag ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--jx-accent)]" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy details</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {expanded && (
            <div className="grid grid-cols-2 gap-2">
              {(['medium', 'high'] as const).map((tier) => {
                const active = quality === tier;
                const label = tier === 'medium' ? 'Fast (720p)' : 'Best (1080p)';
                return (
                  <button
                    key={tier}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleSelectQuality(tier)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-text)]'
                        : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            disabled={disabled || supported === false}
            onClick={() => void handleStartExport()}
            className="w-full min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>Export MP4</span>
          </button>

          <p className="text-center text-[11px] text-[var(--jx-text-3)]">
            {currentPlan.width}×{currentPlan.height} · {currentPlan.fps} fps
            {calibrating
              ? ' · estimating speed…'
              : estimateText
                ? ` · ${estimateText} on this phone`
                : ' · rendered on this device'}
          </p>

          {!hasVoice && (
            <p className="text-center text-[11px] text-[var(--jx-text-3)]">
              No voice added — the video will be silent.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
