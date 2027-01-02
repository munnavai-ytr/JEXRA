'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gauge, Loader2 } from 'lucide-react';
import type { ModuleRegistry, VideoSpec } from '@/lib/engine';
import { VideoPreviewPlayer } from '@/components/engine';
import {
  createProceduralAssetCanvas,
  createVideoRenderer,
  QUALITY_TIERS,
  RendererInitError,
  summarizeBenchmark,
  type AssetResolver,
  type BenchmarkSummary,
  type RenderQuality,
} from '@/lib/render3d';

interface InspectorPreviewPanelProps {
  spec: VideoSpec;
  registry: ModuleRegistry;
}

interface BenchmarkResult extends BenchmarkSummary {
  quality: RenderQuality;
  calls: number;
  scenePassCalls: number;
  triangles: number;
  scenePassTriangles: number;
}

const WARMUP_FRAMES = 8;
const MEASURED_FRAMES = 120;

export function InspectorPreviewPanel({ spec, registry }: InspectorPreviewPanelProps) {
  const assetCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchProgress, setBenchProgress] = useState(0);
  const [benchError, setBenchError] = useState<string | null>(null);
  const [benchResult, setBenchResult] = useState<BenchmarkResult | null>(null);
  const [benchQuality, setBenchQuality] = useState<RenderQuality>('medium');
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  // Build procedural AssetResolver backed by deterministic offscreen canvases
  const assets = useMemo<AssetResolver>(() => {
    const cache = assetCacheRef.current;
    return {
      getImage(assetId: string) {
        const meta = spec.assets?.[assetId];
        const w = Math.max(64, Math.min(1024, Math.round(meta?.width ?? 256)));
        const h = Math.max(64, Math.min(1024, Math.round(meta?.height ?? 256)));
        const key = `${assetId}:${w}x${h}`;
        const existing = cache.get(key);
        if (existing) return existing;
        const canvas = createProceduralAssetCanvas(assetId, w, h);
        cache.set(key, canvas);
        return canvas;
      },
    };
  }, [spec.assets]);

  const handleRunBenchmark = useCallback(async () => {
    if (benchRunning) return;
    setBenchRunning(true);
    setBenchProgress(0);
    setBenchError(null);
    setBenchResult(null);

    const tier = QUALITY_TIERS[benchQuality];
    const offscreen = document.createElement('canvas');
    offscreen.width = tier.width;
    offscreen.height = tier.height;

    let renderer = null;
    try {
      renderer = createVideoRenderer({
        canvas: offscreen,
        registry,
        quality: benchQuality,
        look: 'standard',
        assets,
      });
      renderer.setSpec(spec);

      const dur = Math.max(0.05, spec.meta.durationSec);

      // Warm-up frames (includes initial shader compilation; not included in measured stats)
      const warmupStart = performance.now();
      for (let i = 0; i < WARMUP_FRAMES; i += 1) {
        if (cancelledRef.current) return;
        const t = (i / WARMUP_FRAMES) * dur;
        renderer.renderAt(t);
        renderer.syncGpu();
      }
      const warmupMs = performance.now() - warmupStart;

      // Measured GPU-synced frames
      const samples: number[] = [];
      let lastCalls = 0;
      let lastSceneCalls = 0;
      let lastTriangles = 0;
      let lastSceneTriangles = 0;

      for (let i = 0; i < MEASURED_FRAMES; i += 1) {
        if (cancelledRef.current) return;
        const t = (i / MEASURED_FRAMES) * dur;
        const t0 = performance.now();
        renderer.renderAt(t);
        renderer.syncGpu();
        const dt = performance.now() - t0;
        samples.push(dt);
        lastCalls = renderer.info.calls;
        lastSceneCalls = renderer.info.scenePassCalls;
        lastTriangles = renderer.info.triangles;
        lastSceneTriangles = renderer.info.scenePassTriangles;

        if ((i + 1) % 10 === 0) {
          setBenchProgress(Math.round(((i + 1) / MEASURED_FRAMES) * 100));
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
      }

      const summary = summarizeBenchmark(samples, warmupMs);
      setBenchResult({
        ...summary,
        quality: benchQuality,
        calls: lastCalls,
        scenePassCalls: lastSceneCalls,
        triangles: lastTriangles,
        scenePassTriangles: lastSceneTriangles,
      });
    } catch (err) {
      setBenchError(
        err instanceof RendererInitError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Benchmark failed.'
      );
    } finally {
      renderer?.dispose();
      if (!cancelledRef.current) {
        setBenchRunning(false);
        setBenchProgress(0);
      }
    }
  }, [benchRunning, benchQuality, registry, assets, spec]);

  return (
    <section className="space-y-4">
      <VideoPreviewPlayer
        spec={spec}
        registry={registry}
        assets={assets}
        quality="medium"
        look="standard"
      />

      <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
              GPU-Synced Frame Benchmark
            </h2>
            <p className="text-[11px] text-[var(--jx-text-2)]">
              {WARMUP_FRAMES} warm-up + {MEASURED_FRAMES} GPU-synced frames across this spec.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Benchmark quality"
              value={benchQuality}
              disabled={benchRunning}
              onChange={(e) => setBenchQuality(e.target.value as RenderQuality)}
              className="min-h-[44px] rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] px-2.5 text-xs font-medium text-[var(--jx-text)]"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
            <button
              type="button"
              disabled={benchRunning}
              onClick={() => void handleRunBenchmark()}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {benchRunning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                  <span>{benchProgress}%</span>
                </>
              ) : (
                <>
                  <Gauge className="w-4 h-4 text-[var(--jx-accent)]" />
                  <span>Run benchmark</span>
                </>
              )}
            </button>
          </div>
        </div>

        {benchError && (
          <p role="alert" className="text-xs text-rose-500">
            {benchError}
          </p>
        )}

        {benchResult && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-[var(--jx-border)] text-xs font-mono tabular-nums">
            <div className="rounded-xl bg-[var(--jx-surface-2)] p-2.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                Avg / frame
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.avgMs.toFixed(2)} ms
              </p>
            </div>
            <div className="rounded-xl bg-[var(--jx-surface-2)] p-2.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                Median / p95
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.medianMs.toFixed(2)} / {benchResult.p95Ms.toFixed(2)} ms
              </p>
            </div>
            <div className="rounded-xl bg-[var(--jx-surface-2)] p-2.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                Max / frame
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.maxMs.toFixed(2)} ms
              </p>
            </div>
            <div className="rounded-xl bg-[var(--jx-surface-2)] p-2.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                ≈ Achievable FPS
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.achievableFps.toFixed(1)} fps
              </p>
            </div>
            <div className="rounded-xl bg-[var(--jx-surface-2)] p-2.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                Warm-up ({WARMUP_FRAMES}f)
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.warmupMs.toFixed(0)} ms
              </p>
            </div>
            <div className="rounded-xl bg-[var(--jx-surface-2)] p-2.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                Calls (total / scene)
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.calls} / {benchResult.scenePassCalls}
              </p>
            </div>
            <div className="col-span-2 sm:col-span-3 rounded-xl bg-[var(--jx-surface-2)] p-2.5 space-y-0.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                Tris (total / scene): {benchResult.triangles.toLocaleString()} /{' '}
                {benchResult.scenePassTriangles.toLocaleString()}
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                Est. export render time (60 s @ 30 fps):{' '}
                {benchResult.estExportRenderSec.toFixed(1)} s (
                {(benchResult.estExportRenderSec / 60).toFixed(2)} min) at {benchResult.quality}
              </p>
              <p className="text-[10px] font-sans text-[var(--jx-text-3)]">
                rendering only — excludes video encoding
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
