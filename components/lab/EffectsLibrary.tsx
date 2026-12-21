'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, Repeat, RotateCcw } from 'lucide-react';
import { getLabNote, saveLabNote } from '@/lib/lab/db';
import {
  FX_LIST,
  drawFx,
  getFxDef,
  particleCountForFx,
  type FxEvent,
  type FxId,
  type FxTier,
} from '@/lib/shortkit/library/fx';
import type { CamFrame, V3 } from '@/lib/shortkit/engine/types';
import { CopyLabNotesButton } from './CopyLabNotesButton';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

type AnchorMode = 'centre' | 'ground' | 'high';
const SPEEDS = [0.25, 0.5, 1] as const;
const TIERS: FxTier[] = ['low', 'mid', 'high'];

const PREVIEW_CAM: CamFrame = {
  pos: [0, 1.5, 4.2],
  target: [0, 1.0, 0],
  fov: 46,
  roll: 0,
};

function anchorToWorld(mode: AnchorMode): V3 {
  if (mode === 'ground') return [0, 0.08, 0];
  if (mode === 'high') return [0, 1.85, 0];
  return [0, 1.0, 0];
}

function EffectsLibraryInner() {
  const [selectedId, setSelectedId] = useState<FxId>('explosion');
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [intensity, setIntensity] = useState(1.0);
  const [tier, setTier] = useState<FxTier>('mid');
  const [anchor, setAnchor] = useState<AnchorMode>('centre');
  const [frame, setFrame] = useState(0);
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef(0);
  const playingRef = useRef(true);
  const loopRef = useRef(true);
  const speedRef = useRef(1);

  const def = getFxDef(selectedId);
  const noteKey = `fx:${selectedId}`;
  const particleCount = particleCountForFx(selectedId, tier);

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    loopRef.current = loop;
  }, [loop]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    let active = true;
    void getLabNote(noteKey).then((val) => {
      if (!active) return;
      setNote(val);
      setNoteSaved(false);
    });
    return () => {
      active = false;
    };
  }, [noteKey]);

  const handleNoteChange = useCallback(
    (next: string) => {
      setNote(next);
      setNoteSaved(false);
      void saveLabNote(noteKey, next).then(() => setNoteSaved(true));
    },
    [noteKey]
  );

  // Pure 2D canvas draw loop (zero WebGL contexts)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = 360;
    const height = 640;
    canvas.width = width;
    canvas.height = height;

    let raf = 0;
    let last = performance.now();
    const totalFrames = Math.max(12, def.defaultFrames);

    const renderFrame = (f: number) => {
      // Soft gradient sky + ground backdrop
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#365578');
      sky.addColorStop(0.58, '#87b1cf');
      sky.addColorStop(0.62, '#c8a97e');
      sky.addColorStop(1, '#7a5d3b');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);

      // Subtle horizon line + target marker
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height * 0.62);
      ctx.lineTo(width, height * 0.62);
      ctx.stroke();

      const markerY = anchor === 'ground' ? height * 0.68 : anchor === 'high' ? height * 0.34 : height * 0.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(width * 0.5, markerY, 10, 0, Math.PI * 2);
      ctx.stroke();

      const ev: FxEvent = {
        id: selectedId,
        f0: 0,
        f1: totalFrames,
        at: anchorToWorld(anchor),
        intensity,
        seed: 42,
      };
      drawFx(ctx, [ev], f, {
        width,
        height,
        cam: PREVIEW_CAM,
        tier,
      });
    };

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playingRef.current) {
        let next = frameRef.current + dt * 30 * speedRef.current;
        if (next > totalFrames) {
          if (loopRef.current) {
            next = 0;
          } else {
            next = totalFrames;
            playingRef.current = false;
            setPlaying(false);
          }
        }
        frameRef.current = next;
        setFrame(Math.round(next));
      }
      renderFrame(frameRef.current);
      raf = window.requestAnimationFrame(tick);
    };

    renderFrame(frameRef.current);
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [selectedId, def.defaultFrames, intensity, tier, anchor]);

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title="Effects"
        subtitle={`${FX_LIST.length} 2D effects (zero WebGL)`}
        backHref="/lab"
        backLabel="Back to Engine Lab"
        extraAction={<CopyLabNotesButton prefix="fx:" compact />}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-5 items-start">
        {/* Preview column */}
        <div className="space-y-3 lg:sticky lg:top-6">
          <div className="rounded-[22px] overflow-hidden border border-[var(--jx-border)] bg-black/80 aspect-[9/16] max-h-[520px] mx-auto w-full relative">
            <canvas ref={canvasRef} className="block w-full h-full object-cover" />
            <div className="absolute top-3 left-3 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-mono text-white tabular-nums">
              {def.id} · f{frame}/{def.defaultFrames}
            </div>
            <div className="absolute top-3 right-3 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-mono text-white tabular-nums">
              {particleCount > 0 ? `${particleCount} pts` : def.kind}
            </div>
          </div>

          {/* Controls */}
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (frameRef.current >= def.defaultFrames) frameRef.current = 0;
                  setPlaying((p) => !p);
                }}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-accent)] text-white inline-flex items-center justify-center"
                aria-label={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  frameRef.current = 0;
                  setFrame(0);
                  setPlaying(true);
                }}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] inline-flex items-center justify-center"
                aria-label="Replay"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLoop((l) => !l)}
                className={`min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center ${
                  loop
                    ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
                aria-label="Toggle loop"
              >
                <Repeat className="w-4 h-4" />
              </button>
              <div className="flex gap-1 ml-auto">
                {SPEEDS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSpeed(s)}
                    className={`min-h-[44px] px-2.5 rounded-xl border text-[11px] font-semibold tabular-nums ${
                      speed === s
                        ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    {s}×
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[var(--jx-text-2)]">
                <span>Intensity</span>
                <span className="tabular-nums font-semibold">{intensity.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={0.4}
                max={1.5}
                step={0.05}
                value={intensity}
                onChange={(e) => setIntensity(Number(e.target.value))}
                className="w-full accent-[var(--jx-accent)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <p className="text-[11px] text-[var(--jx-text-2)] font-semibold">Tier</p>
                <div className="grid grid-cols-3 gap-1">
                  {TIERS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTier(t)}
                      className={`min-h-[38px] rounded-lg border text-[11px] font-semibold capitalize ${
                        tier === t
                          ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <p className="text-[11px] text-[var(--jx-text-2)] font-semibold">Anchor</p>
                <div className="grid grid-cols-3 gap-1">
                  {(['centre', 'ground', 'high'] as const).map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => setAnchor(a)}
                      className={`min-h-[38px] rounded-lg border text-[10px] font-semibold capitalize ${
                        anchor === a
                          ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Review note */}
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--jx-text)]">Note: {noteKey}</span>
              {noteSaved && <span className="text-[11px] text-emerald-500">Saved</span>}
            </div>
            <textarea
              value={note}
              onChange={(e) => handleNoteChange(e.target.value)}
              rows={2}
              placeholder="Write phone review notes for this effect..."
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>
        </div>

        {/* FX selector grid */}
        <div className="space-y-2.5">
          <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
            All effects ({FX_LIST.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {FX_LIST.map((fx) => {
              const active = fx.id === selectedId;
              const pts = particleCountForFx(fx.id, tier);
              return (
                <button
                  key={fx.id}
                  type="button"
                  onClick={() => {
                    frameRef.current = 0;
                    setFrame(0);
                    setPlaying(true);
                    setSelectedId(fx.id);
                  }}
                  className={`min-h-[64px] rounded-2xl border p-3 text-left flex flex-col gap-1 transition-colors ${
                    active
                      ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface)] border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-[var(--jx-text)]">{fx.id}</span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] capitalize">
                      {fx.kind}{pts > 0 ? ` · ${pts}` : ''}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--jx-text-2)] leading-snug">{fx.blurb}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function EffectsLibrary() {
  return (
    <LabOwnerGate>
      <EffectsLibraryInner />
    </LabOwnerGate>
  );
}
