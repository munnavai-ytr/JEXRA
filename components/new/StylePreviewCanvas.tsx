'use client';

import { useEffect, useMemo, useRef } from 'react';
import { ReadyVideoStyleId } from '@/lib/styles';
import { buildSampleDoc } from '@/lib/templates/index';
import { AspectRatio } from '@/lib/types';
import {
  createRendererCache,
  ensureRendererFontsLoaded,
  renderFrame,
} from '@/src/lib/renderer';

interface StylePreviewCanvasProps {
  styleId: ReadyVideoStyleId;
  aspect: AspectRatio;
  paletteId?: string;
  lowEndMode?: boolean;
  className?: string;
}

export function StylePreviewCanvas({
  styleId,
  aspect,
  paletteId,
  lowEndMode = false,
  className = '',
}: StylePreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cacheRef = useRef(createRendererCache());
  const isInViewRef = useRef(true);

  const sampleDoc = useMemo(
    () => buildSampleDoc(styleId, aspect, paletteId),
    [styleId, aspect, paletteId]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Reset cache when doc/palette changes so gradients & layouts recompute cleanly
    cacheRef.current = createRendererCache();

    const dpr =
      typeof window !== 'undefined'
        ? Math.min(lowEndMode ? 1 : 1.5, window.devicePixelRatio || 1)
        : 1;
    const cssWidth = 200;
    const ratio = sampleDoc.meta.height / Math.max(1, sampleDoc.meta.width);
    const targetW = Math.max(2, Math.round((cssWidth * dpr) / 2) * 2);
    const targetH = Math.max(2, Math.round((cssWidth * ratio * dpr) / 2) * 2);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const totalDuration = Math.max(
      1,
      sampleDoc.scenes.reduce((sum, s) => sum + s.duration, 0)
    );

    let cancelled = false;
    let rafId = 0;
    let lastDrawTs = 0;
    let startTs = performance.now();
    const frameIntervalMs = 1000 / 24;

    const drawFrameAt = (timeSec: number) => {
      if (cancelled) return;
      renderFrame(ctx, sampleDoc, timeSec, targetW, targetH, {
        cache: cacheRef.current,
        lowEndMode,
      });
    };

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const entry = entries[0];
              const visible = Boolean(entry?.isIntersecting);
              isInViewRef.current = visible;
            },
            { threshold: 0.1 }
          )
        : null;

    observer?.observe(canvas);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        lastDrawTs = 0;
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    ensureRendererFontsLoaded().then(() => {
      if (cancelled) return;

      if (lowEndMode) {
        // Draw one clean static frame with hero copy fully revealed
        drawFrameAt(1.35);
        return;
      }

      startTs = performance.now();
      drawFrameAt(0.9);

      const tick = (now: number) => {
        if (cancelled) return;
        rafId = requestAnimationFrame(tick);

        if (!isInViewRef.current) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        if (now - lastDrawTs < frameIntervalMs) return;
        lastDrawTs = now;

        const elapsedSec = ((now - startTs) / 1000) % totalDuration;
        drawFrameAt(elapsedSec);
      };

      rafId = requestAnimationFrame(tick);
    });

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [sampleDoc, lowEndMode]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`w-full h-full object-cover block ${className}`}
    />
  );
}
