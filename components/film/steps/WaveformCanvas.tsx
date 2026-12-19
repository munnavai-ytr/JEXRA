'use client';

import React, { useEffect, useRef, useState } from 'react';
import { formatMmSs, type SentenceTime, type VoiceAnalysis } from '@/lib/film/types';

function readCssVar(el: HTMLElement, name: string, fallback: string): string {
  const val = getComputedStyle(el).getPropertyValue(name).trim();
  return val || fallback;
}

export function WaveformCanvas({
  analysis,
  sentences,
  playheadRef,
  onSeek,
}: {
  analysis: VoiceAnalysis;
  sentences?: SentenceTime[];
  playheadRef: React.RefObject<HTMLDivElement | null>;
  onSeek?: (timeSec: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [widthPx, setWidthPx] = useState(0);
  const [themeRev, setThemeRev] = useState(0);

  // Track container width via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setWidthPx(Math.floor(el.clientWidth));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const next = Math.floor(entries[0]?.contentRect.width ?? el.clientWidth);
      setWidthPx((prev) => (prev === next ? prev : next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Redraw when light/dark class toggles on <html>
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => {
      setThemeRev((v) => v + 1);
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);

  // Draw waveform bars once per data/width/theme change (no per-frame redraws)
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || widthPx <= 0) return;

    const heightPx = 72;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(widthPx * dpr);
    canvas.height = Math.round(heightPx * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, widthPx, heightPx);

    const accent = readCssVar(container, '--jx-accent', '#9A5B0C');
    const muted = readCssVar(container, '--jx-text-3', '#71717a');
    const border = readCssVar(container, '--jx-border', 'rgba(24,24,27,0.12)');
    const dur = Math.max(0.01, analysis.durationSec);

    // Highlight trimmed speech window softly
    const winX = (analysis.speechStart / dur) * widthPx;
    const winW = Math.max(2, ((analysis.speechEnd - analysis.speechStart) / dur) * widthPx);
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = accent;
    ctx.fillRect(winX, 4, winW, heightPx - 14);
    ctx.restore();

    // Subtle gaps for detected pauses
    const pauses = analysis.pauses;
    const isInPause = (t: number) => {
      for (let i = 0; i < pauses.length; i += 1) {
        if (t >= pauses[i].start && t <= pauses[i].end) return true;
      }
      return false;
    };

    const peaks = analysis.peaks;
    const maxBars = Math.min(peaks.length || 1, Math.max(24, Math.floor(widthPx / 3.5)), 300);
    const step = widthPx / maxBars;
    const barW = Math.max(1.5, Math.min(3, step * 0.58));
    const midY = (heightPx - 10) / 2 + 2;
    const maxHalfH = (heightPx - 20) / 2;

    for (let i = 0; i < maxBars; i += 1) {
      const t = ((i + 0.5) / maxBars) * dur;
      const peakIdx = Math.min(peaks.length - 1, Math.floor((i / maxBars) * peaks.length));
      const amp = peaks.length > 0 ? peaks[peakIdx] : 0;
      const inSpeech = t >= analysis.speechStart && t <= analysis.speechEnd;
      const paused = inSpeech && isInPause(t);

      const x = i * step + (step - barW) / 2;
      const h = paused ? 3 : Math.max(4, amp * maxHalfH * 2);
      const y = midY - h / 2;

      ctx.save();
      if (paused) {
        ctx.fillStyle = border;
        ctx.globalAlpha = 0.85;
      } else if (inSpeech) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.72;
      } else {
        ctx.fillStyle = muted;
        ctx.globalAlpha = 0.28;
      }
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, barW, h, barW / 2);
      } else {
        ctx.rect(x, y, barW, h);
      }
      ctx.fill();
      ctx.restore();
    }

    // Small sentence boundary ticks along the bottom edge
    if (sentences && sentences.length > 1) {
      ctx.save();
      ctx.fillStyle = muted;
      ctx.globalAlpha = 0.75;
      for (let i = 1; i < sentences.length; i += 1) {
        const tx = Math.round((sentences[i].start / dur) * widthPx);
        ctx.fillRect(tx, heightPx - 8, 1.5, 6);
      }
      ctx.restore();
    }
  }, [analysis, sentences, widthPx, themeRev]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onSeek || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * analysis.durationSec);
  };

  const altText = `Voice waveform, ${Math.round(analysis.durationSec)} seconds, ${
    analysis.pauses.length
  } ${analysis.pauses.length === 1 ? 'pause' : 'pauses'} found`;

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      role="img"
      aria-label={altText}
      title={`Click to seek (${formatMmSs(analysis.durationSec)})`}
      className="relative w-full h-[72px] rounded-xl bg-[var(--jx-surface-2)] overflow-hidden cursor-pointer select-none"
    >
      <canvas ref={canvasRef} className="block w-full h-[72px]" />
      <div
        ref={playheadRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0 bottom-0 left-0 w-[2px] bg-[var(--jx-text)] opacity-85"
        style={{ transform: 'translateX(0px)', willChange: 'transform' }}
      />
    </div>
  );
}
