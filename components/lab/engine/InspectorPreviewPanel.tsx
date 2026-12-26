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
  type AssetResolver,
  type RenderQuality,
} from '@/lib/render3d';

interface InspectorPreviewPanelProps {
  spec: VideoSpec;
  registry: ModuleRegistry;
}

interface BenchmarkResult {
  frames: number;
  quality: RenderQuality;
  avgMs: number;
  p95Ms: number;
  calls: number;
  triangles: number;
  estExportSec: number;
}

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

    const totalFrames = 120;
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
      const samples: number[] = [];
      let lastCalls = 0;
      let lastTriangles = 0;

      for (let i = 0; i < totalFrames; i += 1) {
        if (cancelledRef.current) return;
        const t = (i / totalFrames) * dur;
        const t0 = performance.now();
        renderer.renderAt(t);
        const dt = performance.now() - t0;
        samples.push(dt);
        lastCalls = renderer.info.calls;
        lastTriangles = renderer.info.triangles;

        if ((i + 1) % 10 === 0) {
          setBenchProgress(Math.round(((i + 1) / totalFrames) * 100));
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
      }

      samples.sort((a, b) => a - b);
      const sum = samples.reduce((acc, v) => acc + v, 0);
      const avgMs = sum / samples.length;
      const p95Idx = Math.min(samples.length - 1, Math.floor(samples.length * 0.95));
      const p95Ms = samples[p95Idx];

      setBenchResult({
        frames: totalFrames,
        quality: benchQuality,
        avgMs,
        p95Ms,
        calls: lastCalls,
        triangles: lastTriangles,
        estExportSec: (1800 * avgMs) / 1000,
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
              Frame Benchmark
            </h2>
            <p className="text-[11px] text-[var(--jx-text-2)]">
              Renders 120 frames across this spec to estimate export speed.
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
                p95 / frame
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.p95Ms.toFixed(2)} ms
              </p>
            </div>
            <div className="rounded-xl bg-[var(--jx-surface-2)] p-2.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                Calls / Tris
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.calls} / {benchResult.triangles.toLocaleString()}
              </p>
            </div>
            <div className="col-span-2 sm:col-span-3 rounded-xl bg-[var(--jx-surface-2)] p-2.5">
              <p className="text-[10px] font-sans uppercase tracking-wider text-[var(--jx-text-3)]">
                Estimated export time (60 s @ 30 fps = 1,800 frames)
              </p>
              <p className="text-[var(--jx-text)] font-semibold">
                {benchResult.estExportSec.toFixed(1)} s ({(benchResult.estExportSec / 60).toFixed(2)}{' '}
                min) at {benchResult.quality}
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
