'use client';

import { useEffect, useRef } from 'react';

interface WaveformCanvasProps {
  peaks: Float32Array | null;
  sceneStarts?: number[];
  durationSec?: number;
  heightClass?: string;
  color?: string;
  transparent?: boolean;
  thinBars?: boolean;
}

export function WaveformCanvas({
  peaks,
  sceneStarts = [],
  durationSec = 0,
  heightClass = 'h-12',
  color,
  transparent = false,
  thinBars = false,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = () => {
      const rectW = canvas.clientWidth;
      const rectH = canvas.clientHeight;
      if (rectW <= 0 || rectH <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, rectW);
      const height = Math.max(1, rectH);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const styles = getComputedStyle(canvas);
      const accent = color || styles.getPropertyValue('--jx-accent').trim() || '#6366f1';
      const border = styles.getPropertyValue('--jx-border').trim() || 'rgba(148,163,184,0.35)';
      const muted = styles.getPropertyValue('--jx-text-3').trim() || 'rgba(148,163,184,0.5)';

      ctx.clearRect(0, 0, width, height);

      const midY = height / 2;
      const padV = Math.min(8, Math.max(4, height * 0.18));

      if (!peaks || peaks.length === 0) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, midY);
        ctx.lineTo(width, midY);
        ctx.stroke();
      } else if (thinBars) {
        const step = 2.5;
        const barWidth = 1.5;
        const barCount = Math.max(1, Math.floor(width / step));
        ctx.fillStyle = accent;

        for (let i = 0; i < barCount; i += 1) {
          const srcIdx = Math.min(peaks.length - 1, Math.floor((i / barCount) * peaks.length));
          const val = Math.max(0.08, peaks[srcIdx]);
          const barH = val * Math.max(4, height - padV * 2);
          const x = i * step;
          ctx.globalAlpha = 0.4 + val * 0.6;
          ctx.fillRect(x, midY - barH * 0.5, barWidth, barH);
        }
        ctx.globalAlpha = 1;
      } else {
        const barCount = Math.min(peaks.length, Math.max(40, Math.floor(width / 3)));
        const step = width / barCount;
        const barWidth = Math.max(1.2, step * 0.58);
        ctx.fillStyle = accent;

        for (let i = 0; i < barCount; i += 1) {
          const srcIdx = Math.min(peaks.length - 1, Math.floor((i / barCount) * peaks.length));
          const val = Math.max(0.06, peaks[srcIdx]);
          const barH = val * Math.max(4, height - padV * 2);
          const x = i * step + (step - barWidth) * 0.5;
          ctx.globalAlpha = 0.35 + val * 0.65;
          ctx.fillRect(x, midY - barH * 0.5, barWidth, barH);
        }
        ctx.globalAlpha = 1;
      }

      if (durationSec > 0 && sceneStarts.length > 1) {
        ctx.strokeStyle = muted;
        ctx.lineWidth = 1;
        for (let i = 1; i < sceneStarts.length; i += 1) {
          const x = Math.round((sceneStarts[i] / durationSec) * width) + 0.5;
          if (x > 1 && x < width - 1) {
            ctx.beginPath();
            ctx.moveTo(x, 2);
            ctx.lineTo(x, height - 2);
            ctx.stroke();
          }
        }
      }
    };

    draw();

    if (typeof ResizeObserver === 'undefined') return;
    let ro: ResizeObserver | null = null;
    try {
      ro = new ResizeObserver(draw);
      ro.observe(canvas);
    } catch {
      ro = null;
    }
    return () => {
      ro?.disconnect();
    };
  }, [peaks, sceneStarts, durationSec, color, thinBars]);

  return (
    <canvas
      ref={canvasRef}
      aria-label="Voice waveform"
      className={
        transparent
          ? `block w-full ${heightClass}`
          : `block w-full ${heightClass} rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]`
      }
    />
  );
}
