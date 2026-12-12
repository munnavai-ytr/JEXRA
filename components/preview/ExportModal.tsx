'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Film,
  Loader2,
  RotateCcw,
  Share2,
  Volume2,
  X,
} from 'lucide-react';
import type { GeneratedVideoCode } from '@/lib/codeVideo/types';
import type { SceneDocument } from '@/lib/sceneSchema';
import type { ExportErrorInfo } from '@/lib/types';
import type { ExportProgress, ExportResult } from '@/services/mp4Exporter';
import type { CaptionSettings } from '@/lib/captions/types';
import type { VoiceTimeline } from '@/lib/sync/voiceTimeline';
import {
  getAudioKeyForProject,
  hasPlayableProjectVoice,
  loadProjectAudioSettings,
  resolveAiVoiceEnabled,
} from '@/lib/audio/audioStore';
import { useAppStore } from '@/store/useAppStore';

interface ExportModalProps {
  open: boolean;
  projectId?: string;
  sceneDoc?: SceneDocument | null;
  videoCode?: GeneratedVideoCode | null;
  captionSettings?: Partial<CaptionSettings> | null;
  timeline?: VoiceTimeline | null;
  voiceExpectedOn?: boolean;
  onRetryVoice?: () => void;
  onClose: () => void;
  onExportSaved?: (result: ExportResult) => void;
}

function formatEta(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0s';
  if (sec < 60) return `${Math.ceil(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.ceil(sec % 60);
  return `${m}m ${s}s`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildTechnicalDetailsText(
  errors: ExportErrorInfo[],
  resolution: string,
  fps: number,
  lowEndMode: boolean
): string {
  const nav = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number })
    : null;

  const header = [
    'JEXRA Export Technical Details',
    `Resolution: ${resolution} · FPS: ${fps} · Low-end mode: ${lowEndMode ? 'on' : 'off'}`,
    `User Agent: ${nav?.userAgent ?? 'unknown'}`,
    `CPU Cores: ${nav?.hardwareConcurrency ?? 'unknown'} · Memory (GB): ${nav?.deviceMemory ?? 'unknown'}`,
    '',
    'Attempts:',
  ];

  const lines = errors.map((err, idx) => {
    const attemptNum = err.attempt ?? idx + 1;
    const frameLabel = err.frameIndex >= 0 ? String(err.frameIndex) : 'n/a';
    return [
      `#${attemptNum} (${err.attemptLabel || 'Export attempt'})`,
      `  Phase: ${err.phase}`,
      `  Frame Index: ${frameLabel}`,
      `  Error: ${err.errorName}: ${err.errorMessage}`,
      err.codec ? `  Codec: ${err.codec}` : '',
      `  Time: ${err.timestamp}`,
    ]
      .filter(Boolean)
      .join('\n');
  });

  return [...header, ...lines].join('\n');
}

export function ExportModal({
  open,
  projectId,
  sceneDoc,
  videoCode,
  captionSettings,
  timeline,
  voiceExpectedOn,
  onRetryVoice,
  onClose,
  onExportSaved,
}: ExportModalProps) {
  const settings = useAppStore((s) => s.settings);
  const addToast = useAppStore((s) => s.addToast);
  const setLastExportError = useAppStore((s) => s.setLastExportError);

  const abortRef = useRef<AbortController | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const wavUrlRef = useRef<string | null>(null);
  const confirmedNoVoiceRef = useRef(false);

  const [status, setStatus] = useState<
    'confirm_no_voice' | 'exporting' | 'done' | 'error'
  >('exporting');
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [wavDownloadUrl, setWavDownloadUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [attemptErrors, setAttemptErrors] = useState<ExportErrorInfo[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [sharing, setSharing] = useState(false);

  const revokeUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (wavUrlRef.current) {
      URL.revokeObjectURL(wavUrlRef.current);
      wavUrlRef.current = null;
    }
    setDownloadUrl(null);
    setWavDownloadUrl(null);
  }, []);

  const startExport = useCallback(async () => {
    abortRef.current?.abort();
    revokeUrl();

    const controller = new AbortController();
    abortRef.current = controller;

    setStatus('exporting');
    setErrorMsg('');
    setAttemptErrors([]);
    setDetailsOpen(false);
    setResult(null);
    setProgress(null);

    try {
      // Lazy-load export engine + mp4-muxer only when user exports
      const { exportSceneToVideo } = await import('@/services/mp4Exporter');

      const res = await exportSceneToVideo({
        projectId,
        sceneDoc,
        videoCode,
        captionSettings,
        timeline,
        resolution: settings.defaultResolution,
        fps: settings.defaultFps,
        lowEndMode: settings.lowEndMode,
        signal: controller.signal,
        onProgress: (p) => {
          if (!controller.signal.aborted) {
            setProgress(p);
            if (p.attemptErrors.length > 0) {
              setAttemptErrors(p.attemptErrors);
            }
          }
        },
        onError: (errInfo) => {
          setLastExportError(errInfo);
          setAttemptErrors((prev) => [...prev, errInfo]);
        },
      });

      if (controller.signal.aborted) return;

      const url = URL.createObjectURL(res.blob);
      objectUrlRef.current = url;
      setDownloadUrl(url);
      if (res.audioFallbackWavBlob) {
        const wUrl = URL.createObjectURL(res.audioFallbackWavBlob);
        wavUrlRef.current = wUrl;
        setWavDownloadUrl(wUrl);
      }
      setResult(res);
      setAttemptErrors(res.attemptErrors);
      setStatus('done');
      onExportSaved?.(res);
      addToast({
        type: 'success',
        title: 'Video exported',
        message: `${res.filename} (${formatSize(res.sizeBytes)}) saved locally.`,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }

      const { ExportAggregateError, ExportPhaseError } = await import('@/services/mp4Exporter');
      if (err instanceof ExportAggregateError) {
        setLastExportError(err.lastError);
        setAttemptErrors(err.attemptErrors);
        setErrorMsg(
          `Video export failed after ${err.attemptErrors.length} attempts (${err.lastError.phase} phase): ${err.lastError.errorMessage}`
        );
      } else if (err instanceof ExportPhaseError) {
        const info: ExportErrorInfo = {
          phase: err.phase,
          frameIndex: err.frameIndex,
          errorName: err.errorName,
          errorMessage: err.message,
          timestamp: new Date().toISOString(),
        };
        setLastExportError(info);
        setAttemptErrors((prev) => (prev.length > 0 ? prev : [info]));
        setErrorMsg(
          err.phase === 'configure' && /sandbox/i.test(err.message)
            ? err.message
            : `${err.phase} error: ${err.message}`
        );
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'Your browser could not encode this video. Try 720p or 480p in Settings.';
        const info: ExportErrorInfo = {
          phase: 'configure',
          frameIndex: -1,
          errorName: err instanceof Error ? err.name : 'Error',
          errorMessage: msg,
          timestamp: new Date().toISOString(),
        };
        setLastExportError(info);
        setAttemptErrors((prev) => (prev.length > 0 ? prev : [info]));
        setErrorMsg(msg);
      }
      setStatus('error');
    }
  }, [
    projectId,
    sceneDoc,
    videoCode,
    captionSettings,
    timeline,
    settings.defaultResolution,
    settings.defaultFps,
    settings.lowEndMode,
    revokeUrl,
    onExportSaved,
    addToast,
    setLastExportError,
  ]);

  useEffect(() => {
    if (!open) {
      confirmedNoVoiceRef.current = false;
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        if (!confirmedNoVoiceRef.current) {
          try {
            const audio = await loadProjectAudioSettings(
              getAudioKeyForProject(projectId)
            );
            if (cancelled) return;
            const globalVoice = settings.autoVoiceOnCreate !== false;
            const expected =
              voiceExpectedOn ?? resolveAiVoiceEnabled(audio, globalVoice);
            const hasVoice = hasPlayableProjectVoice(audio, globalVoice);
            if (expected && !hasVoice) {
              setStatus('confirm_no_voice');
              return;
            }
          } catch {
            // Proceed directly to export if local audio lookup fails
          }
        }
        if (!cancelled) {
          void startExport();
        }
      })();
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      abortRef.current?.abort();
      revokeUrl();
    };
  }, [
    open,
    projectId,
    voiceExpectedOn,
    settings.autoVoiceOnCreate,
    startExport,
    revokeUrl,
  ]);

  const handleCancel = () => {
    abortRef.current?.abort();
    revokeUrl();
    addToast({ type: 'info', title: 'Export cancelled' });
    onClose();
  };

  const handleDownload = () => {
    if (!downloadUrl || !result) return;
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = result.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleDownloadWav = () => {
    if (!wavDownloadUrl || !result) return;
    const base = result.filename.replace(/\.[^.]+$/, '');
    const a = document.createElement('a');
    a.href = wavDownloadUrl;
    a.download = `${base}-audio.wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleCopyDetails = async () => {
    const text = buildTechnicalDetailsText(
      attemptErrors,
      settings.defaultResolution,
      settings.defaultFps,
      settings.lowEndMode
    );
    try {
      await navigator.clipboard?.writeText(text);
      addToast({ type: 'success', title: 'Technical details copied' });
    } catch {
      addToast({ type: 'error', title: 'Could not copy to clipboard' });
    }
  };

  const handleShare = async () => {
    if (!result) return;
    setSharing(true);
    try {
      const file = new File([result.blob], result.filename, { type: result.mimeType });
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        (!navigator.canShare || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({
          title: videoCode?.meta.title || sceneDoc?.meta.title || 'JEXRA Video',
          text: `Created with JEXRA (${result.width}x${result.height})`,
          files: [file],
        });
      } else {
        handleDownload();
        addToast({
          type: 'info',
          title: 'File sharing unavailable here',
          message: 'Downloaded the video to your device instead.',
        });
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        addToast({
          type: 'error',
          title: 'Share failed',
          message: err instanceof Error ? err.message : 'Try Download instead.',
        });
      }
    } finally {
      setSharing(false);
    }
  };

  if (!open) return null;

  const canWebShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const effectiveResLabel =
    settings.lowEndMode && settings.defaultResolution === '1080p'
      ? '720p (Low-end cap)'
      : settings.defaultResolution;
  const effectiveFpsLabel = settings.lowEndMode ? '24fps (Low-end cap)' : `${settings.defaultFps}fps`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.1] p-5 sm:p-6 shadow-2xl space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center shrink-0">
              <Film className="w-5 h-5 text-[#F5C451]" />
            </div>
            <div className="min-w-0">
              <h3
                id="export-modal-title"
                className="text-base font-display font-semibold text-zinc-900 dark:text-zinc-50 truncate"
              >
                Export Video
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono truncate">
                {effectiveResLabel} · {effectiveFpsLabel} ·{' '}
                {result?.hasAudio || progress?.hasAudio
                  ? 'With audio'
                  : result?.audioFallbackWavBlob
                    ? 'Silent video + WAV'
                    : 'Silent'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={status === 'exporting' ? handleCancel : onClose}
            aria-label="Close export modal"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 rounded-xl flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Pre-export missing voice confirmation */}
        {status === 'confirm_no_voice' && (
          <div className="space-y-4">
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200">
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Voice is not attached. Export without voice?
                </p>
                <p className="text-amber-700 dark:text-amber-300/80 leading-relaxed">
                  Voice was expected for this project, so exporting now will produce a video without voice audio.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              {onRetryVoice ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRetryVoice();
                  }}
                  className="flex-1 min-h-[44px] px-4 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Retry voice</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.08] text-sm font-medium text-zinc-800 dark:text-zinc-200"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  confirmedNoVoiceRef.current = true;
                  void startExport();
                }}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.08] hover:bg-zinc-200 dark:hover:bg-white/[0.14] text-sm font-medium text-zinc-900 dark:text-zinc-100"
              >
                Export anyway
              </button>
            </div>
          </div>
        )}

        {/* Exporting State */}
        {status === 'exporting' && (
          <div className="space-y-4">
            {progress?.attemptLabel && (
              <div className="rounded-xl bg-zinc-100 dark:bg-white/[0.05] border border-zinc-200 dark:border-white/[0.08] px-3.5 py-2.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                {progress.attemptLabel}
              </div>
            )}

            {progress?.isRealtimeFallback && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-600 dark:text-amber-300">
                Real-time mode, takes as long as the video — please keep this tab active.
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
                <span className="inline-flex items-center gap-2 font-sans font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F5C451]" />
                  {progress?.percent ?? 0}% complete
                </span>
                <span>ETA {formatEta(progress?.etaSec ?? 0)}</span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-zinc-100 dark:bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full jexra-gradient transition-all duration-150"
                  style={{ width: `${progress?.percent ?? 0}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                <span>
                  Frame {progress?.currentFrame ?? 0} / {progress?.totalFrames ?? '...'}
                </span>
                <span>
                  {progress ? `${progress.width}×${progress.height}` : ''}
                </span>
              </div>
            </div>

            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {progress?.statusMessage ?? 'Preparing frame renderer...'}
            </p>

            {attemptErrors.length > 0 && (
              <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#1a1b23] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setDetailsOpen((v) => !v)}
                  className="w-full min-h-[44px] px-3.5 flex items-center justify-between text-xs font-medium text-zinc-600 dark:text-zinc-300"
                >
                  <span>Technical details ({attemptErrors.length})</span>
                  {detailsOpen ? (
                    <ChevronUp className="w-4 h-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-zinc-400" />
                  )}
                </button>
                {detailsOpen && (
                  <div className="px-3.5 pb-3 pt-1 border-t border-zinc-200 dark:border-white/[0.06] space-y-2 max-h-40 overflow-y-auto font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                    {attemptErrors.map((item, idx) => (
                      <div key={`${item.timestamp}-${idx}`} className="space-y-0.5">
                        <p className="text-zinc-800 dark:text-zinc-200 font-semibold">
                          Attempt {item.attempt ?? idx + 1} · {item.phase} · frame{' '}
                          {item.frameIndex >= 0 ? item.frameIndex : 'n/a'}
                        </p>
                        <p className="break-all">
                          {item.errorName}: {item.errorMessage}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleCancel}
              className="w-full min-h-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.08] hover:bg-zinc-200 dark:hover:bg-white/[0.14] text-sm font-medium text-zinc-800 dark:text-zinc-100 transition-colors"
            >
              Cancel Export
            </button>
          </div>
        )}

        {/* Done State */}
        {status === 'done' && result && (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-3.5 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 text-xs">
                <p className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {result.filename}
                </p>
                <p className="mt-0.5 text-zinc-600 dark:text-zinc-400 font-mono tabular-nums">
                  {result.width}×{result.height} · {result.fps}fps · {formatSize(result.sizeBytes)} ·{' '}
                  {result.engine === 'webcodecs' ? 'MP4 (H.264)' : result.mimeType.split(';')[0]}
                </p>
              </div>
            </div>

            {result.audioFallbackWavBlob && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3.5 space-y-2.5 text-xs text-amber-800 dark:text-amber-200">
                <p className="leading-relaxed">
                  {result.audioFallbackNotice ||
                    'Could not encode audio inside MP4 on this device, so a separate WAV audio file is provided.'}
                </p>
                {wavDownloadUrl && (
                  <button
                    type="button"
                    onClick={handleDownloadWav}
                    className="min-h-[40px] px-3.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-100 font-semibold inline-flex items-center gap-2 transition-colors"
                  >
                    <Volume2 className="w-4 h-4" />
                    <span>Download WAV audio</span>
                  </button>
                )}
              </div>
            )}

            {downloadUrl && (
              <video
                src={downloadUrl}
                controls
                playsInline
                muted={!result.hasAudio}
                className="w-full max-h-56 rounded-xl bg-black object-contain"
              />
            )}

            <div className={`grid gap-2.5 ${canWebShare ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                onClick={handleDownload}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
              >
                <Download className="w-4 h-4" />
                <span>Download</span>
              </button>

              {canWebShare && (
                <button
                  type="button"
                  onClick={handleShare}
                  disabled={sharing}
                  className="min-h-[44px] px-4 rounded-xl bg-zinc-100 dark:bg-white/[0.08] hover:bg-zinc-200 dark:hover:bg-white/[0.14] text-zinc-900 dark:text-zinc-100 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  <Share2 className="w-4 h-4 text-[#60A5FA]" />
                  <span>{sharing ? 'Sharing...' : 'Share'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Error State */}
        {status === 'error' && (
          <div className="space-y-4">
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-3.5 flex items-start gap-2.5 text-xs text-rose-600 dark:text-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed break-words">{errorMsg}</p>
            </div>

            {attemptErrors.length > 0 && (
              <div className="rounded-xl border border-zinc-200 dark:border-white/[0.08] bg-zinc-50 dark:bg-[#1a1b23] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setDetailsOpen((v) => !v)}
                  aria-expanded={detailsOpen}
                  className="w-full min-h-[44px] px-3.5 flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-200"
                >
                  <span>Technical details ({attemptErrors.length})</span>
                  {detailsOpen ? (
                    <ChevronUp className="w-4 h-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-zinc-400" />
                  )}
                </button>

                {detailsOpen && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-zinc-200 dark:border-white/[0.06] space-y-2.5 max-h-48 overflow-y-auto font-mono text-[11px] text-zinc-600 dark:text-zinc-400">
                    {attemptErrors.map((item, idx) => (
                      <div
                        key={`${item.timestamp}-${idx}`}
                        className="rounded-lg bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.06] p-2.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 text-zinc-900 dark:text-zinc-100 font-semibold">
                          <span>Attempt {item.attempt ?? idx + 1}</span>
                          <span>
                            {item.phase} · frame {item.frameIndex >= 0 ? item.frameIndex : 'n/a'}
                          </span>
                        </div>
                        <p className="text-rose-600 dark:text-rose-400 break-all">
                          {item.errorName}: {item.errorMessage}
                        </p>
                        {item.codec && (
                          <p className="text-[10px] text-zinc-500">Codec: {item.codec}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2.5">
              {attemptErrors.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleCopyDetails()}
                  className="min-h-[44px] px-3.5 rounded-xl bg-zinc-100 dark:bg-white/[0.08] text-xs font-medium text-zinc-800 dark:text-zinc-200 inline-flex items-center justify-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy details</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] rounded-xl bg-zinc-100 dark:bg-white/[0.08] text-sm font-medium text-zinc-800 dark:text-zinc-200"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void startExport()}
                className="flex-1 min-h-[44px] rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Retry</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
