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
  Share2,
  X,
} from 'lucide-react';
import { getOutputDurationSec, type ModuleRegistry, type VideoSpec } from '@/lib/engine';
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
  advancedDetails?: boolean;
  variant?: 'card' | 'sheet';
  initialQuality?: ExportTier;
  onQualityChange?: (tier: ExportTier) => void;
  onBackToVideo?: () => void;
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
  advancedDetails = false,
  variant = 'card',
  initialQuality,
  onQualityChange,
  onBackToVideo,
  onExportingChange,
}: ExportCardProps) {
  const [quality, setQuality] = useState<ExportTier>(initialQuality ?? 'medium');
  const [supported, setSupported] = useState<boolean | null>(null);
  const [support1080p, setSupport1080p] = useState<boolean>(true);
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
  const qualityProbedRef = useRef(Boolean(initialQuality));

  const outputDurationSec = useMemo(() => getOutputDurationSec(spec), [spec]);

  const currentPlan = useMemo(
    () =>
      planExport({
        durationSec: outputDurationSec,
        fps: spec.meta.fps,
        quality,
      }),
    [outputDurationSec, spec.meta.fps, quality]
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

  // Lightweight capability + estimate check (1080p vs 720p) without spinning GPU heavily
  const updateTierEstimate = useCallback(
    async (tier: ExportTier, signal: AbortSignal) => {
      setCalibrating(true);
      try {
        const [{ getCachedExportTimings }, { isWebCodecsExportSupported, pickVideoEncoderConfig }] =
          await Promise.all([
            import('@/lib/export/browser/calibrate'),
            import('@/lib/export/browser/support'),
          ]);
        if (signal.aborted) return;

        const ok = await isWebCodecsExportSupported();
        if (signal.aborted) return;
        setSupported(ok);
        if (!ok) {
          setSupport1080p(false);
          setEstimateText(null);
          return;
        }

        const highPlan = planExport({
          durationSec: outputDurationSec,
          fps: spec.meta.fps,
          quality: 'high',
        });
        const highSupport = await pickVideoEncoderConfig(highPlan);
        if (signal.aborted) return;
        const can1080 = Boolean(highSupport);
        setSupport1080p(can1080);

        let chosenTier = tier;
        if (!qualityProbedRef.current) {
          qualityProbedRef.current = true;
          const cachedHigh = getCachedExportTimings('high');
          if (!can1080) {
            chosenTier = 'medium';
            setQuality('medium');
            onQualityChange?.('medium');
          } else if (cachedHigh) {
            chosenTier = defaultExportQuality(cachedHigh.achievableFps);
            setQuality(chosenTier);
            onQualityChange?.(chosenTier);
          } else {
            chosenTier = 'medium';
            setQuality('medium');
            onQualityChange?.('medium');
          }
        } else if (tier === 'high' && !can1080) {
          chosenTier = 'medium';
          setQuality('medium');
          onQualityChange?.('medium');
        }

        const cal = getCachedExportTimings(chosenTier);
        if (cal) {
          const p = planExport({
            durationSec: outputDurationSec,
            fps: spec.meta.fps,
            quality: chosenTier,
          });
          const est = estimateExport({
            frames: p.frames,
            msPerFrameRender: cal.msPerFrameRender,
            msPerFrameEncode: cal.msPerFrameEncode,
            audioSec: hasVoice ? p.durationSec : 0,
          });
          setEstimateText(formatEstimateRange(est.lowSec, est.highSec));
        } else {
          setEstimateText(null);
        }
      } catch {
        // leave defaults gracefully
      } finally {
        if (!signal.aborted) {
          setCalibrating(false);
        }
      }
    },
    [outputDurationSec, spec.meta.fps, hasVoice, onQualityChange]
  );

  useEffect(() => {
    if (exporting || doneInfo) return;
    calAbortRef.current?.abort();
    const ctrl = new AbortController();
    calAbortRef.current = ctrl;
    void Promise.resolve().then(() => {
      if (!ctrl.signal.aborted) {
        void updateTierEstimate(quality, ctrl.signal);
      }
    });
    return () => ctrl.abort();
  }, [quality, exporting, doneInfo, updateTierEstimate]);

  const handleSelectQuality = (nextTier: ExportTier) => {
    if (exporting || nextTier === quality) return;
    if (nextTier === 'high' && !support1080p) return;
    setQuality(nextTier);
    onQualityChange?.(nextTier);
    setError(null);
  };

  const handleStartExport = useCallback(
    async (overrideQuality?: ExportTier, allowFontFallback = false) => {
      if (exporting || disabled) return;
      const targetTier = overrideQuality ?? quality;
      if (overrideQuality) {
        setQuality(overrideQuality);
        onQualityChange?.(overrideQuality);
      }

      calAbortRef.current?.abort();
      setCalibrating(false);
      setError(null);
      setShowDetails(false);
      setCopiedDiag(false);
      setWentBackground(false);
      revokeDoneUrl();
      setDoneInfo(null);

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
        let voiceBlob: Blob | null = null;
        if (spec.audio.voice && !voiceMissing) {
          const rec = await getVoice(projectScopeId, spec.audio.voice.assetId);
          voiceBlob = rec?.blob ?? null;
        }

        const { exportVideoToMp4, CaptionFontLoadError } = await import('@/lib/export/browser/exportMp4');
        let result;
        try {
          result = await exportVideoToMp4({
            spec,
            registry,
            quality: targetTier,
            look: 'standard',
            language: plan.language,
            allowFontFallback,
            voiceBlob,
            signal: ctrl.signal,
            onProgress: (p) => setProgress(p),
          });
        } catch (exportErr) {
          if (exportErr instanceof CaptionFontLoadError) {
            revokeDoneUrl();
            setDoneInfo(null);
            setError({
              kind: 'unknown',
              message: exportErr.message,
              action: 'Try again',
              secondaryAction: 'Export with fallback',
            });
            return;
          }
          throw exportErr;
        }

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
      plan.language,
      hasVoice,
      releaseWakeLock,
      onQualityChange,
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
      // ignore
    }
  };

  const handleErrorAction = (actionLabel: string | null | undefined) => {
    if (!actionLabel) {
      setError(null);
      return;
    }
    if (actionLabel === 'Export with fallback') {
      void handleStartExport(quality, true);
    } else if (actionLabel.includes('720p')) {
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
      // ignore
    }
  };

  const phaseText = formatPhaseLabel(progress);
  const progressPct = Math.round(Math.max(0, Math.min(1, progress.ratio)) * 100);
  const etaText =
    progress.phase === 'rendering' && progress.etaSec !== null && progress.etaSec > 0
      ? formatEstimateRange(progress.etaSec, Math.ceil(progress.etaSec * 1.25))
      : null;

  const isSheet = variant === 'sheet';

  return (
    <section
      aria-label="Export MP4"
      className={
        isSheet
          ? 'jx-contain space-y-3'
          : 'jx-contain rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3'
      }
    >
      {/* Header row (card variant only; sheet uses BottomSheetFrame title) */}
      {!isSheet && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Film className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />
            <h2 className="text-sm font-semibold text-[var(--jx-text)] truncate">Export</h2>
          </div>
          <span className="text-[11px] font-mono text-[var(--jx-text-3)] shrink-0">
            {currentPlan.width}×{currentPlan.height}
          </span>
        </div>
      )}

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
            {advancedDetails && doneInfo.diagnosticsText && (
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
          {onBackToVideo && (
            <button
              type="button"
              onClick={onBackToVideo}
              className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
            >
              Back to video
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
                <Film className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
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
                className="h-full jexra-gradient"
                style={{ width: `${progressPct >= 100 ? 100 : Math.floor(progressPct / 5) * 5}%` }}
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

      {/* Idle state: always simple 1080p / 720p quality picker + Download MP4 */}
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

          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Export quality">
              {(
                [
                  { tier: 'high', text: '1080p (Best)' },
                  { tier: 'medium', text: '720p (Fast)' },
                ] as const
              ).map(({ tier, text }) => {
                const active = quality === tier;
                const isDisabled = tier === 'high' && !support1080p;
                return (
                  <button
                    key={tier}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={isDisabled}
                    onClick={() => handleSelectQuality(tier)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      active
                        ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)]/12 text-[var(--jx-text)]'
                        : 'border-[var(--jx-border)] bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    {text}
                  </button>
                );
              })}
            </div>
            {!support1080p && supported !== false && (
              <p className="text-[11px] text-[var(--jx-text-3)]">
                1080p encoding isn&apos;t supported on this device — using 720p.
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={disabled || supported === false}
            onClick={() => void handleStartExport()}
            className="w-full min-h-[46px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>Download MP4</span>
          </button>

          <p className="text-center text-[11px] text-[var(--jx-text-3)]">
            {currentPlan.width}×{currentPlan.height} · {currentPlan.fps} fps
            {calibrating
              ? ' · checking device…'
              : estimateText
                ? ` · ${estimateText} on this device`
                : hasVoice
                  ? ' · rendered with voice on this device'
                  : ' · silent video rendered on this device'}
          </p>
        </div>
      )}
    </section>
  );
}
