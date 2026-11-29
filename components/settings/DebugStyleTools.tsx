'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Layers, Shapes, Users } from 'lucide-react';
import {
  CHARACTER_EXPRESSIONS,
  CHARACTER_POSES,
  CharacterExpression,
  CharacterPose,
  CharacterSpec,
  DEFAULT_SAMPLE_CAST,
  drawCharacter,
} from '@/lib/characters';
import { IllustrationDef, ILLUSTRATIONS } from '@/lib/illustrations';
import { SceneDocument } from '@/lib/sceneSchema';
import { getAllStyleKits } from '@/lib/styleKits';
import { getStyleById } from '@/lib/styles';
import { AspectRatio } from '@/lib/types';
import { createRendererCache, renderFrame } from '@/src/lib/renderer';
import { StylePreviewCanvas } from '@/components/new/StylePreviewCanvas';

function buildIllustrationDoc(illo: IllustrationDef, pxSize: number): SceneDocument {
  const dur = 2.4;
  return {
    meta: {
      title: illo.name,
      aspect: '1:1',
      width: pxSize,
      height: pxSize,
      fps: 24,
      totalDuration: dur,
      language: 'en',
      palette: ['#13141a', '#F5C451', '#60A5FA', '#F8FAFC'],
      fontFamily: 'Inter',
    },
    scenes: [
      {
        id: `illo_${illo.name}_${pxSize}`,
        duration: dur,
        narration: '',
        background: {
          type: 'solid',
          colors: ['#13141a'],
          vignette: false,
          pattern: 'none',
        },
        layers: illo.strokes.map((st, idx) => ({
          id: `g_${illo.name}_${pxSize}_s${idx}`,
          type: 'path',
          d: st.d,
          viewBox: '0 0 100 100',
          x: 0.5,
          y: 0.5,
          size: 720,
          anchor: 'center',
          stroke: idx === illo.strokes.length - 1 && illo.strokes.length > 1 ? '#F5C451' : '#F8FAFC',
          strokeWidth: (st.w ?? 2.8) * 1.4,
          lineCap: 'round',
          start: 0,
          end: dur,
          animations: [
            {
              preset: 'drawOn',
              start: idx * 0.22,
              duration: 0.85,
              easing: 'easeInOut',
            },
          ],
        })),
        transitionOut: { type: 'none', duration: 0.4 },
      },
    ],
  };
}

function IllustrationDualPreview({ illo }: { illo: IllustrationDef }) {
  const smallRef = useRef<HTMLCanvasElement>(null);
  const largeRef = useRef<HTMLCanvasElement>(null);

  const docs = useMemo(
    () => ({
      small: buildIllustrationDoc(illo, 88),
      large: buildIllustrationDoc(illo, 176),
    }),
    [illo]
  );

  useEffect(() => {
    const cSmall = smallRef.current;
    const cLarge = largeRef.current;
    if (!cSmall || !cLarge) return;
    const ctxSmall = cSmall.getContext('2d');
    const ctxLarge = cLarge.getContext('2d');
    if (!ctxSmall || !ctxLarge) return;

    const cacheSmall = createRendererCache();
    const cacheLarge = createRendererCache();
    let visible = true;
    let rafId = 0;
    let lastTs = 0;
    const startTs = performance.now();

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              visible = Boolean(entries[0]?.isIntersecting);
            },
            { threshold: 0.1 }
          )
        : null;
    observer?.observe(cLarge);

    const drawAt = (t: number) => {
      renderFrame(ctxSmall, docs.small, t, 88, 88, { cache: cacheSmall });
      renderFrame(ctxLarge, docs.large, t, 176, 176, { cache: cacheLarge });
    };

    drawAt(1.4);

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (!visible) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (now - lastTs < 1000 / 24) return;
      lastTs = now;
      const t = ((now - startTs) / 1000) % 2.4;
      drawAt(t);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [docs]);

  return (
    <div className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-2.5 flex flex-col items-center gap-2">
      <div className="flex items-end justify-center gap-2">
        <canvas
          ref={smallRef}
          width={88}
          height={88}
          className="w-11 h-11 rounded-lg border border-white/[0.06] bg-[#13141a]"
        />
        <canvas
          ref={largeRef}
          width={176}
          height={176}
          className="w-[88px] h-[88px] rounded-lg border border-white/[0.06] bg-[#13141a]"
        />
      </div>
      <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 truncate max-w-full">
        {illo.name}
      </span>
    </div>
  );
}

function CharacterTileCanvas({
  cast,
  pose,
  expression,
  facing,
  outline,
  speaking,
  lowEndMode,
}: {
  cast: CharacterSpec;
  pose: CharacterPose;
  expression: CharacterExpression;
  facing: 'left' | 'right';
  outline: boolean;
  speaking: boolean;
  lowEndMode: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = 132;
    const h = 148;
    let visible = true;
    let rafId = 0;
    let lastTs = 0;
    const startTs = performance.now();

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              visible = Boolean(entries[0]?.isIntersecting);
            },
            { threshold: 0.05 }
          )
        : null;
    observer?.observe(canvas);

    const drawAt = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = outline ? '#F7EFE2' : '#13141a';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = outline ? '#D5BFA0' : '#1E2230';
      ctx.fillRect(0, h - 22, w, 22);

      ctx.save();
      ctx.translate(w / 2, h - 20);
      drawCharacter(ctx, {
        cast,
        pose,
        expression,
        facing,
        speak: speaking ? [[0, 999]] : undefined,
        localTime: t,
        heightPx: 112,
        anchor: 'bottomCenter',
        outline,
        lowEndMode,
        seedKey: `${cast.id}_${pose}_${expression}`,
      });
      ctx.restore();
    };

    drawAt(0.7);
    if (lowEndMode) {
      return () => observer?.disconnect();
    }

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (!visible) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (now - lastTs < 1000 / 24) return;
      lastTs = now;
      drawAt((now - startTs) / 1000);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [cast, pose, expression, facing, outline, speaking, lowEndMode]);

  return (
    <canvas
      ref={canvasRef}
      width={132}
      height={148}
      className="w-full aspect-[132/148] rounded-lg border border-white/[0.08]"
    />
  );
}

const SAMPLE_LABELS = ['Child', 'Adult M', 'Adult F', 'Elder M', 'Elder F', 'Turban'];

const ASPECT_LIST: AspectRatio[] = ['9:16', '16:9', '1:1', '4:5'];

export function DebugStyleTools({ lowEndMode }: { lowEndMode: boolean }) {
  const [activeTab, setActiveTab] = useState<'none' | 'illustrations' | 'sampler' | 'characters'>('none');
  const [samplerAspect, setSamplerAspect] = useState<AspectRatio>('9:16');
  const [charMode, setCharMode] = useState<'idle' | 'walk' | 'talk'>('idle');
  const [charFacing, setCharFacing] = useState<'right' | 'left'>('right');
  const [charOutline, setCharOutline] = useState(false);
  const [selectedCharIdx, setSelectedCharIdx] = useState(1);

  const kits = useMemo(() => getAllStyleKits(), []);
  const selectedChar = DEFAULT_SAMPLE_CAST[selectedCharIdx] ?? DEFAULT_SAMPLE_CAST[0];

  return (
    <div className="pt-3 border-t border-zinc-200 dark:border-white/[0.08] space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() =>
            setActiveTab((prev) => (prev === 'illustrations' ? 'none' : 'illustrations'))
          }
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
            activeTab === 'illustrations'
              ? 'bg-[#F5C451]/15 border-[#F5C451]/50 text-[#F5C451]'
              : 'bg-zinc-100 dark:bg-white/[0.06] border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-200'
          }`}
        >
          <Shapes className="w-4 h-4" />
          <span>Illustration gallery ({ILLUSTRATIONS.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab((prev) => (prev === 'sampler' ? 'none' : 'sampler'))}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
            activeTab === 'sampler'
              ? 'bg-[#60A5FA]/15 border-[#60A5FA]/50 text-[#60A5FA]'
              : 'bg-zinc-100 dark:bg-white/[0.06] border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-200'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Style sampler ({kits.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab((prev) => (prev === 'characters' ? 'none' : 'characters'))}
          className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
            activeTab === 'characters'
              ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-400'
              : 'bg-zinc-100 dark:bg-white/[0.06] border-zinc-200 dark:border-white/[0.1] text-zinc-800 dark:text-zinc-200'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Character gallery ({DEFAULT_SAMPLE_CAST.length})</span>
        </button>
      </div>

      {activeTab === 'illustrations' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
          {ILLUSTRATIONS.map((illo) => (
            <IllustrationDualPreview key={illo.name} illo={illo} />
          ))}
        </div>
      )}

      {activeTab === 'sampler' && (
        <div className="space-y-3 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-zinc-500">Aspect ratio</span>
            <div className="flex items-center gap-1.5">
              {ASPECT_LIST.map((asp) => (
                <button
                  key={asp}
                  type="button"
                  onClick={() => setSamplerAspect(asp)}
                  className={`min-h-[36px] px-2.5 rounded-lg font-mono text-xs border transition-colors ${
                    samplerAspect === asp
                      ? 'bg-[#F5C451]/15 border-[#F5C451]/50 text-[#F5C451] font-semibold'
                      : 'bg-zinc-100 dark:bg-[#1a1b23] border-zinc-200 dark:border-white/[0.08] text-zinc-500'
                  }`}
                >
                  {asp}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {kits.map((kit) => {
              const def = getStyleById(kit.id);
              const boxAspectClass =
                samplerAspect === '16:9'
                  ? 'aspect-video'
                  : samplerAspect === '1:1'
                    ? 'aspect-square'
                    : samplerAspect === '4:5'
                      ? 'aspect-[4/5]'
                      : 'aspect-[9/16] max-h-[340px] mx-auto';
              return (
                <div
                  key={kit.id}
                  className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      {def.name}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-500">{kit.id}</span>
                  </div>
                  <div
                    className={`w-full ${boxAspectClass} rounded-lg overflow-hidden bg-[#09090b] border border-white/[0.06]`}
                  >
                    <StylePreviewCanvas
                      styleId={kit.id}
                      aspect={samplerAspect}
                      lowEndMode={lowEndMode}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {activeTab === 'characters' && (
        <div className="space-y-4 pt-1">
          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(['idle', 'walk', 'talk'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setCharMode(m)}
                  className={`min-h-[36px] px-3 rounded-lg font-mono text-xs border transition-colors ${
                    charMode === m
                      ? 'bg-[#F5C451]/15 border-[#F5C451]/50 text-[#F5C451] font-semibold'
                      : 'bg-zinc-100 dark:bg-[#1a1b23] border-zinc-200 dark:border-white/[0.08] text-zinc-500'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCharFacing((f) => (f === 'right' ? 'left' : 'right'))}
                className="min-h-[36px] px-3 rounded-lg font-mono text-xs border bg-zinc-100 dark:bg-[#1a1b23] border-zinc-200 dark:border-white/[0.08] text-zinc-700 dark:text-zinc-300"
              >
                facing: {charFacing}
              </button>
              <button
                type="button"
                onClick={() => setCharOutline((o) => !o)}
                className={`min-h-[36px] px-3 rounded-lg font-mono text-xs border transition-colors ${
                  charOutline
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400 font-semibold'
                    : 'bg-zinc-100 dark:bg-[#1a1b23] border-zinc-200 dark:border-white/[0.08] text-zinc-500'
                }`}
              >
                outline: {charOutline ? 'on' : 'off'}
              </button>
            </div>
          </div>

          {/* 6 Sample Characters */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-mono text-zinc-500">
              6 Sample Characters (tap one to inspect poses & expressions)
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {DEFAULT_SAMPLE_CAST.map((c, idx) => (
                <button
                  key={c.id || idx}
                  type="button"
                  onClick={() => setSelectedCharIdx(idx)}
                  className={`rounded-xl p-1.5 border text-center space-y-1 transition-colors ${
                    selectedCharIdx === idx
                      ? 'bg-[#F5C451]/10 border-[#F5C451]/60'
                      : 'bg-zinc-50 dark:bg-[#1a1b23] border-zinc-200 dark:border-white/[0.08]'
                  }`}
                >
                  <CharacterTileCanvas
                    cast={c}
                    pose={charMode}
                    expression="neutral"
                    facing={charFacing}
                    outline={charOutline}
                    speaking={charMode === 'talk'}
                    lowEndMode={lowEndMode}
                  />
                  <span className="block text-[10px] font-mono text-zinc-600 dark:text-zinc-300 truncate">
                    {SAMPLE_LABELS[idx]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* All 10 Poses */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-mono text-zinc-500">
              All 10 Poses ({SAMPLE_LABELS[selectedCharIdx]})
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {CHARACTER_POSES.map((pose) => (
                <div
                  key={pose}
                  className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-1.5 text-center space-y-1"
                >
                  <CharacterTileCanvas
                    cast={selectedChar}
                    pose={pose}
                    expression={pose === 'surprised' ? 'surprised' : pose === 'cheer' ? 'happy' : 'neutral'}
                    facing={charFacing}
                    outline={charOutline}
                    speaking={pose === 'talk'}
                    lowEndMode={lowEndMode}
                  />
                  <span className="block text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                    {pose}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* All 6 Expressions */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-mono text-zinc-500">
              All 6 Expressions ({SAMPLE_LABELS[selectedCharIdx]})
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {CHARACTER_EXPRESSIONS.map((expr) => (
                <div
                  key={expr}
                  className="rounded-xl bg-zinc-50 dark:bg-[#1a1b23] border border-zinc-200 dark:border-white/[0.08] p-1.5 text-center space-y-1"
                >
                  <CharacterTileCanvas
                    cast={selectedChar}
                    pose="idle"
                    expression={expr}
                    facing={charFacing}
                    outline={charOutline}
                    speaking={charMode === 'talk'}
                    lowEndMode={lowEndMode}
                  />
                  <span className="block text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                    {expr}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

