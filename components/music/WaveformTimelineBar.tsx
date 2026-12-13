'use client';

import { useMemo, useRef } from 'react';
import type { MusicSection } from '@/lib/music/types';

interface MiniWaveformProps {
  peaks?: number[];
  className?: string;
}

export function MiniWaveform({ peaks, className = '' }: MiniWaveformProps) {
  const bars = useMemo(() => {
    if (peaks && peaks.length > 0) {
      const target = 28;
      const out: number[] = [];
      for (let i = 0; i < target; i++) {
        const idx = Math.min(peaks.length - 1, Math.floor((i / target) * peaks.length));
        out.push(Math.max(0.18, Math.min(1, peaks[idx] ?? 0.3)));
      }
      return out;
    }
    return [
      0.35, 0.55, 0.42, 0.72, 0.88, 0.61, 0.45, 0.79, 0.92, 0.68, 0.52, 0.84, 0.65, 0.4,
      0.58, 0.76, 0.9, 0.71, 0.49, 0.66, 0.81, 0.53, 0.38, 0.62, 0.74, 0.5, 0.41, 0.32,
    ];
  }, [peaks]);

  return (
    <div
      className={`flex items-center gap-[2px] h-5 shrink-0 ${className}`}
      aria-hidden="true"
    >
      {bars.map((val, idx) => (
        <span
          key={idx}
          className="w-[2px] rounded-full bg-[var(--jx-accent)]/75"
          style={{ height: `${Math.round(val * 100)}%` }}
        />
      ))}
    </div>
  );
}

interface WaveformTimelineBarProps {
  duration: number;
  currentTime: number;
  peaks?: number[];
  energyCurve?: number[];
  beats?: number[];
  downbeats?: number[];
  sections?: MusicSection[];
  onSeek: (timeSec: number) => void;
}

const SECTION_STYLE_MAP: Record<MusicSection['label'], string> = {
  intro: 'bg-[var(--jx-surface-2)] text-[var(--jx-text-3)]',
  verse: 'bg-[var(--jx-surface-2)]/80 text-[var(--jx-text-2)]',
  chorus: 'bg-[var(--jx-accent)]/16 text-[var(--jx-accent)]',
  bridge: 'bg-sky-500/10 text-sky-300',
  outro: 'bg-[var(--jx-surface-2)] text-[var(--jx-text-3)]',
};

export function WaveformTimelineBar({
  duration,
  currentTime,
  peaks,
  energyCurve,
  beats = [],
  downbeats = [],
  sections = [],
  onSeek,
}: WaveformTimelineBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const safeDur = Math.max(0.5, duration || 1);
  const progressPct = Math.max(0, Math.min(100, (currentTime / safeDur) * 100));

  const bars = useMemo(() => {
    const target = 64;
    const source =
      peaks && peaks.length >= 16
        ? peaks
        : energyCurve && energyCurve.length > 0
          ? energyCurve
          : null;
    if (!source) {
      return new Array<number>(target).fill(0.35);
    }
    const out: number[] = [];
    for (let i = 0; i < target; i++) {
      const idx = Math.min(source.length - 1, Math.floor((i / target) * source.length));
      out.push(Math.max(0.12, Math.min(1, source[idx] ?? 0.25)));
    }
    return out;
  }, [peaks, energyCurve]);

  const downbeatSet = useMemo(() => {
    const set = new Set<number>();
    for (const d of downbeats) set.add(Math.round(d * 20));
    return set;
  }, [downbeats]);

  // Decimate beat ticks cleanly if song is long so DOM stays crisp
  const visibleBeats = useMemo(() => {
    if (beats.length <= 180) return beats;
    const stride = Math.ceil(beats.length / 180);
    return beats.filter((_, i) => i % stride === 0);
  }, [beats]);

  const handlePointerSeek = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeDur);
  };

  return (
    <div className="space-y-1.5 select-none">
      {/* Section bands */}
      {sections.length > 0 && (
        <div
          className="relative h-5 w-full rounded-lg overflow-hidden flex border border-[var(--jx-border)]"
          aria-label="Song sections"
        >
          {sections.map((sec) => {
            const widthPct = Math.max(
              2,
              ((Math.max(sec.start, Math.min(safeDur, sec.end)) - sec.start) / safeDur) * 100
            );
            return (
              <button
                key={`${sec.index}-${sec.label}`}
                type="button"
                onClick={() => onSeek(sec.start)}
                style={{ width: `${widthPct}%` }}
                title={`${sec.label} (${sec.start.toFixed(1)}s)`}
                className={`h-full px-1 border-r last:border-r-0 border-[var(--jx-border)]/70 flex items-center justify-center text-[10px] font-medium uppercase tracking-wider truncate hover:brightness-110 transition ${
                  SECTION_STYLE_MAP[sec.label]
                }`}
              >
                <span className="truncate">{sec.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Scrubbable waveform + beat ticks */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Audio timeline position"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDur)}
        aria-valuenow={Math.round(currentTime)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId);
          handlePointerSeek(e.clientX);
        }}
        onPointerMove={(e) => {
          if ((e.buttons & 1) === 1) {
            handlePointerSeek(e.clientX);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onSeek(Math.max(0, currentTime - 2));
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            onSeek(Math.min(safeDur, currentTime + 2));
          }
        }}
        className="relative h-14 w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2 py-2 cursor-pointer touch-none overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
      >
        {/* Waveform bars */}
        <div className="relative z-10 w-full h-8 flex items-center justify-between gap-[2px]">
          {bars.map((val, idx) => {
            const barPct = ((idx + 0.5) / bars.length) * 100;
            const passed = barPct <= progressPct;
            return (
              <span
                key={idx}
                className={`flex-1 max-w-[4px] rounded-full transition-colors duration-75 ${
                  passed ? 'bg-[var(--jx-accent)]' : 'bg-[var(--jx-text-3)]/40'
                }`}
                style={{ height: `${Math.round(val * 100)}%` }}
              />
            );
          })}
        </div>

        {/* Beat ticks row */}
        <div className="absolute left-2 right-2 bottom-1 h-2 pointer-events-none">
          {visibleBeats.map((b, idx) => {
            const leftPct = Math.max(0, Math.min(100, (b / safeDur) * 100));
            const isDown = downbeatSet.has(Math.round(b * 20));
            return (
              <span
                key={`${idx}-${b}`}
                className={`absolute bottom-0 w-px ${
                  isDown
                    ? 'h-2 bg-[var(--jx-accent)]/80'
                    : 'h-1 bg-[var(--jx-text-3)]/50'
                }`}
                style={{ left: `${leftPct}%` }}
              />
            );
          })}
        </div>

        {/* Playhead line */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-[var(--jx-text)] pointer-events-none z-20"
          style={{ left: `${progressPct}%` }}
        />
      </div>
    </div>
  );
}
