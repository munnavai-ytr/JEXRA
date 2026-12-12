'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  CheckCircle2,
  Download,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { PreviewPlayer } from '@/components/preview/PreviewPlayer';
import {
  checkThreeCapability,
  clearThreeCapabilityCache,
  type ThreeCapabilityResult,
} from '@/lib/three/capability';
import { createThreeTestVideoCode } from '@/lib/three/testScene';
import type { ExportProgress, ExportResult } from '@/services/mp4Exporter';
import { useAppStore } from '@/store/useAppStore';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ThreeTestPanel() {
  const settings = useAppStore((s) => s.settings);

  const [capability, setCapability] = useState<ThreeCapabilityResult | null>(null);
  const [checkingCapability, setCheckingCapability] = useState(true);
  const [testTime, setTestTime] = useState(0);
  const [previewFallbackError, setPreviewFallbackError] = useState<string | null>(null);

  const [lastFrameMs, setLastFrameMs] = useState<number | null>(null);
  const [avgFrameMs, setAvgFrameMs] = useState<number | null>(null);
  const timingSamplesRef = useRef<number[]>([]);

  const [quality, setQuality] = useState<'720p' | '1080p'>('720p');
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportResult, setExportResult] = useState<ExportResult | null>(null);
  const [exportTotalMs, setExportTotalMs] = useState<number | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const downloadUrlRef = useRef<string | null>(null);

  const testVideoCode = useMemo(
    () =>
      createThreeTestVideoCode({
        width: quality === '1080p' ? 1080 : 720,
        height: quality === '1080p' ? 1920 : 1280,
        fps: settings.lowEndMode ? 24 : 30,
      }),
    [quality, settings.lowEndMode]
  );

  const revokeDownload = useCallback(() => {
    if (downloadUrlRef.current) {
      URL.revokeObjectURL(downloadUrlRef.current);
      downloadUrlRef.current = null;
    }
    setDownloadUrl(null);
  }, []);

  const runCapabilityCheck = useCallback(async (forceRefresh = false) => {
    setCheckingCapability(true);
    setPreviewFallbackError(null);
    if (forceRefresh) {
      clearThreeCapabilityCache();
    }
    try {
      const res = await checkThreeCapability({ forceRefresh });
      setCapability(res);
      if (typeof res.testFrameMs === 'number') {
        timingSamplesRef.current = [res.testFrameMs];
        setLastFrameMs(res.testFrameMs);
        setAvgFrameMs(res.testFrameMs);
      }
    } catch (err) {
      setCapability({
        supported: false,
        webglVersion: null,
        maxTextureSize: null,
        testFrameMs: null,
        reason: err instanceof Error ? err.message : '3D is not supported on this device.',
      });
    } finally {
      setCheckingCapability(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    checkThreeCapability({ forceRefresh: false })
      .then((res) => {
        if (!active) return;
        setCapability(res);
        if (typeof res.testFrameMs === 'number') {
          timingSamplesRef.current = [res.testFrameMs];
          setLastFrameMs(res.testFrameMs);
          setAvgFrameMs(res.testFrameMs);
        }
      })
      .catch((err) => {
        if (!active) return;
        setCapability({
          supported: false,
          webglVersion: null,
          maxTextureSize: null,
          testFrameMs: null,
          reason: err instanceof Error ? err.message : '3D is not supported on this device.',
        });
      })
      .finally(() => {
        if (active) {
          setCheckingCapability(false);
        }
      });
    return () => {
      active = false;
      abortRef.current?.abort();
      revokeDownload();
    };
  }, [revokeDownload]);

  const handleRenderTiming = useCallback((ms: number) => {
    if (!Number.isFinite(ms) || ms < 0) return;
    const rounded = Number(ms.toFixed(2));
    setLastFrameMs(rounded);
    const list = timingSamplesRef.current;
    list.push(rounded);
    if (list.length > 60) {
      list.shift();
    }
    const sum = list.reduce((a, b) => a + b, 0);
    setAvgFrameMs(Number((sum / list.length).toFixed(2)));
  }, []);

  const handleThreeFallback = useCallback((reason: string) => {
    setPreviewFallbackError(reason || '3D is not supported on this device');
  }, []);

  const handleExportTestMp4 = async () => {
    abortRef.current?.abort();
    revokeDownload();

    const controller = new AbortController();
    abortRef.current = controller;

    setExporting(true);
    setExportError(null);
    setExportResult(null);
    setExportTotalMs(null);
    setExportProgress(null);

    const startedAt = performance.now();

    try {
      const { exportSceneToVideo } = await import('@/services/mp4Exporter');
      const res = await exportSceneToVideo({
        videoCode: testVideoCode,
        resolution: quality,
        fps: settings.lowEndMode ? 24 : 30,
        lowEndMode: settings.lowEndMode,
        signal: controller.signal,
        onProgress: (p) => {
          if (!controller.signal.aborted) {
            setExportProgress(p);
          }
        },
      });

      if (controller.signal.aborted) return;

      const totalMs = Math.max(0, Math.round(performance.now() - startedAt));
      const url = URL.createObjectURL(res.blob);
      downloadUrlRef.current = url;
      setDownloadUrl(url);
      setExportResult(res);
      setExportTotalMs(totalMs);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setExportError(err instanceof Error ? err.message : 'Test MP4 export failed.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
              <Box className="w-4 h-4 text-[var(--jx-accent)]" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--jx-text)]">
                3D Capability Check
              </p>
              <p className="text-[11px] text-[var(--jx-text-3)] truncate">
                8s 9:16 studio scene (3D toolkit + overlay compositing)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void runCapabilityCheck(true)}
            disabled={checkingCapability}
            className="min-h-[34px] px-2.5 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-60 shrink-0"
          >
            {checkingCapability ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" />
            )}
            <span>Re-check</span>
          </button>
        </div>

        <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-xs space-y-1.5">
          {checkingCapability ? (
            <div className="flex items-center gap-2 text-[var(--jx-text-2)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--jx-accent)] shrink-0" />
              <span>Checking WebGL support and running 1-frame sandbox render...</span>
            </div>
          ) : capability ? (
            <>
              <div className="flex items-start gap-2">
                {capability.supported ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium text-[var(--jx-text)]">
                    {capability.supported ? 'Supported' : 'Unsupported'}
                  </p>
                  <p className="text-[11px] text-[var(--jx-text-2)] leading-[1.4]">
                    {capability.reason}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 mt-1 border-t border-[var(--jx-border)] text-[11px]">
                <div>
                  <span className="block text-[var(--jx-text-3)]">WebGL</span>
                  <span className="font-mono text-[var(--jx-text)]">
                    {capability.webglVersion ?? 'None'}
                  </span>
                </div>
                <div>
                  <span className="block text-[var(--jx-text-3)]">Max texture</span>
                  <span className="font-mono text-[var(--jx-text)]">
                    {capability.maxTextureSize ? `${capability.maxTextureSize}px` : 'N/A'}
                  </span>
                </div>
                <div>
                  <span className="block text-[var(--jx-text-3)]">Frame render</span>
                  <span className="font-mono text-[var(--jx-text)]">
                    {avgFrameMs !== null
                      ? `${avgFrameMs} ms/f`
                      : lastFrameMs !== null
                        ? `${lastFrameMs} ms/f`
                        : 'Pending'}
                  </span>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      {previewFallbackError && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-300"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{previewFallbackError}</span>
        </div>
      )}

      {capability?.supported && (
        <PreviewPlayer
          videoCode={testVideoCode}
          currentTime={testTime}
          onTimeChange={setTestTime}
          onRenderTiming={handleRenderTiming}
          onThreeFallback={handleThreeFallback}
        />
      )}

      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[var(--jx-text)]">
              Test MP4 Export
            </p>
            <p className="text-[11px] text-[var(--jx-text-3)]">
              Exports the 8-second 9:16 3D studio scene through the standard MP4 exporter
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleExportTestMp4()}
            disabled={checkingCapability || !capability?.supported || exporting}
            className="min-h-[40px] px-3.5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{exporting ? 'Exporting test MP4...' : 'Export test MP4'}</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-[11px] font-medium text-[var(--jx-text-2)]">
            Quality
          </span>
          <div
            role="group"
            aria-label="3D Test Quality"
            className="inline-flex rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-0.5"
          >
            <button
              type="button"
              disabled={exporting}
              onClick={() => setQuality('720p')}
              className={`px-3 py-1 rounded-[10px] text-[11px] font-medium transition-colors disabled:opacity-50 ${
                quality === '720p'
                  ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] shadow-sm'
                  : 'text-[var(--jx-text-3)] hover:text-[var(--jx-text-2)]'
              }`}
            >
              Standard 720p
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => setQuality('1080p')}
              className={`px-3 py-1 rounded-[10px] text-[11px] font-medium transition-colors disabled:opacity-50 ${
                quality === '1080p'
                  ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] shadow-sm'
                  : 'text-[var(--jx-text-3)] hover:text-[var(--jx-text-2)]'
              }`}
            >
              High 1080p
            </button>
          </div>
        </div>

        {exportProgress && exporting && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-[var(--jx-text-2)]">
              <span>{exportProgress.statusMessage}</span>
              <span>
                {exportProgress.currentFrame}/{exportProgress.totalFrames} ({exportProgress.percent}%)
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--jx-surface-2)] overflow-hidden">
              <div
                className="h-full bg-[var(--jx-accent)] transition-all duration-150"
                style={{ width: `${Math.max(2, exportProgress.percent)}%` }}
              />
            </div>
          </div>
        )}

        {exportError && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-300"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{exportError}</span>
          </div>
        )}

        {exportResult && exportTotalMs !== null && (
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Test MP4 exported</span>
              </div>
              <span className="font-mono text-[11px] text-[var(--jx-text-2)]">
                Total export time: {(exportTotalMs / 1000).toFixed(2)}s ({exportTotalMs} ms)
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-[11px] pt-1 border-t border-[var(--jx-border)]">
              <div>
                <span className="block text-[var(--jx-text-3)]">Dimensions</span>
                <span className="font-mono text-[var(--jx-text)]">
                  {exportResult.width}x{exportResult.height}
                </span>
              </div>
              <div>
                <span className="block text-[var(--jx-text-3)]">Size</span>
                <span className="font-mono text-[var(--jx-text)]">
                  {formatBytes(exportResult.sizeBytes)}
                </span>
              </div>
              <div>
                <span className="block text-[var(--jx-text-3)]">Engine</span>
                <span className="font-mono text-[var(--jx-text)]">
                  {exportResult.engine}
                </span>
              </div>
            </div>

            {downloadUrl && (
              <div className="pt-1">
                <a
                  href={downloadUrl}
                  download={exportResult.filename}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] hover:opacity-90"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Save {exportResult.filename}</span>
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
