'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, Repeat, RotateCcw } from 'lucide-react';
import { getLabNote, saveLabNote } from '@/lib/lab/db';
import {
  INSERT_DEFS,
  drawInserts,
  getInsertDef,
  type InsertEvent,
  type InsertId,
  type InsertTone,
} from '@/lib/shortkit/library/inserts';
import type { CamFrame } from '@/lib/shortkit/engine/types';
import { CopyLabNotesButton } from './CopyLabNotesButton';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

const PREVIEW_CAM: CamFrame = {
  pos: [0, 1.5, 4.2],
  target: [0, 1.0, 0],
  fov: 46,
  roll: 0,
};

const SAMPLES: Record<
  InsertId,
  {
    en: Partial<InsertEvent>;
    bn: Partial<InsertEvent>;
  }
> = {
  label: {
    en: { text: 'FRESH LOAF', pos: 'top', anchor: [0, 1.1, 0] },
    bn: { text: 'তাজা পাউরুটি', pos: 'top', anchor: [0, 1.1, 0] },
  },
  arrow: {
    en: { text: 'LOOK HERE', pos: 'top', anchor: [0, 1.05, 0] },
    bn: { text: 'এখানে দেখো', pos: 'top', anchor: [0, 1.05, 0] },
  },
  counter: {
    en: { text: 'COINS EARNED', value: { from: 0, to: 250, prefix: '+' }, pos: 'center' },
    bn: { text: 'মোট আয়', value: { from: 0, to: 250, suffix: ' টাকা' }, pos: 'center' },
  },
  bar: {
    en: { text: 'TRUST METER', value: { from: 15, to: 88, suffix: '%' }, pos: 'top' },
    bn: { text: 'বিশ্বাস মাত্রা', value: { from: 15, to: 88, suffix: '%' }, pos: 'top' },
  },
  board: {
    en: {
      text: 'THE 3 RULES',
      lines: ['1. Measure the bread', '2. Keep fair weight', '3. Earn double trust'],
      pos: 'center',
    },
    bn: {
      text: '৩টি নিয়ম',
      lines: ['১. সঠিক মাপ রাখো', '২. ন্যায্য দাম দাও', '৩. সবার আস্থা জিতো'],
      pos: 'center',
    },
  },
  flow: {
    en: { nodes: ['Idea', 'Bake', 'Sell', 'Boom!'], pos: 'center' },
    bn: { nodes: ['পরিকল্পনা', 'তৈরি', 'বিক্রি', 'সাফল্য'], pos: 'center' },
  },
  stamp: {
    en: { text: 'BUSTED!', tone: 'warn', pos: 'center' },
    bn: { text: 'ধরা পড়েছে!', tone: 'warn', pos: 'center' },
  },
  sign: {
    en: { text: 'BAKERY OPEN', lines: ['Half price today'], pos: 'top' },
    bn: { text: 'বেকারি খোলা', lines: ['আজ ৫০% ছাড়'], pos: 'top' },
  },
};

function InsertsLibraryInner() {
  const [selectedId, setSelectedId] = useState<InsertId>('label');
  const [lang, setLang] = useState<'en' | 'bn'>('en');
  const [tone, setTone] = useState<InsertTone>('info');
  const [pos, setPos] = useState<'top' | 'center' | 'bottom'>('center');
  const [customText, setCustomText] = useState<string>('');
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [frame, setFrame] = useState(0);
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef(0);
  const playingRef = useRef(true);
  const loopRef = useRef(true);

  const def = getInsertDef(selectedId);
  const totalFrames = def.defaultFrames;
  const noteKey = `inserts:${selectedId}`;

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    loopRef.current = loop;
  }, [loop]);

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

    const renderFrame = (f: number) => {
      // Flat gradient backdrop matching vertical 9:16 video stage
      const grad = ctx.createLinearGradient(0, 0, 0, height);
      grad.addColorStop(0, '#1E293B');
      grad.addColorStop(0.55, '#334155');
      grad.addColorStop(1, '#0F172A');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Anchor target marker for label & arrow previews
      const sample = SAMPLES[selectedId][lang];
      const anchor = sample.anchor;
      if (anchor) {
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(width * 0.5, height * 0.46, 9, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Subtitle zone reference bar (y ~ 0.7 * h)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(24, height * 0.67, width - 48, 72);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.font =
        lang === 'bn'
          ? '600 16px "Noto Sans Bengali", sans-serif'
          : '600 15px "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        lang === 'bn' ? 'সাবটাইটেল এলাকা (স্পষ্ট থাকে)' : 'Subtitle safe zone (kept clear)',
        width / 2,
        height * 0.7 + 16
      );

      const ev: InsertEvent = {
        id: selectedId,
        f0: 0,
        f1: totalFrames,
        text: customText.trim() ? customText.trim() : sample.text,
        lines: sample.lines ? [...sample.lines] : undefined,
        nodes: sample.nodes ? [...sample.nodes] : undefined,
        value: sample.value ? { ...sample.value } : undefined,
        anchor,
        pos,
        tone,
        seed: 1,
      };

      drawInserts(ctx, [ev], f, { width, height, cam: PREVIEW_CAM, language: lang });
    };

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playingRef.current) {
        let next = frameRef.current + dt * 30;
        if (next > totalFrames) {
          if (loopRef.current) next = 0;
          else {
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
  }, [selectedId, lang, tone, pos, customText, totalFrames]);

  const selectTemplate = (id: InsertId) => {
    const s = SAMPLES[id][lang];
    frameRef.current = 0;
    setFrame(0);
    setPlaying(true);
    setSelectedId(id);
    setPos(s.pos ?? 'center');
    setTone(s.tone ?? 'info');
    setCustomText('');
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title="Inserts"
        subtitle={`${INSERT_DEFS.length} 2D explainer templates (zero WebGL)`}
        backHref="/lab"
        backLabel="Back to Engine Lab"
        extraAction={<CopyLabNotesButton prefix="inserts:" compact />}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-5 items-start">
        {/* 2D Canvas Preview */}
        <div className="space-y-3 lg:sticky lg:top-6">
          <div className="rounded-[22px] overflow-hidden border border-[var(--jx-border)] bg-slate-900 aspect-[9/16] max-h-[520px] mx-auto w-full relative">
            <canvas ref={canvasRef} className="block w-full h-full object-cover" />
            <div className="absolute top-3 left-3 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-mono text-white tabular-nums">
              {def.id} · f{frame}/{totalFrames}
            </div>
            <div className="absolute top-3 right-3 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-mono text-white uppercase">
              {lang}
            </div>
          </div>

          {/* Playback & Options */}
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (frameRef.current >= totalFrames) frameRef.current = 0;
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

              <div className="grid grid-cols-2 gap-1 ml-auto">
                {(['en', 'bn'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLang(code)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold uppercase ${
                      lang === code
                        ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="range"
              aria-label="Frame scrubber"
              min={0}
              max={totalFrames}
              step={1}
              value={frame}
              onChange={(e) => {
                const f = Number(e.target.value);
                setPlaying(false);
                frameRef.current = f;
                setFrame(f);
              }}
              className="w-full accent-[var(--jx-accent)]"
            />

            <input
              type="text"
              value={customText}
              maxLength={32}
              lang={lang === 'bn' ? 'bn' : undefined}
              onChange={(e) => setCustomText(e.target.value)}
              placeholder={SAMPLES[selectedId][lang].text ?? 'Custom headline (max 32 chars)'}
              className="w-full min-h-[40px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs text-[var(--jx-text)] leading-[1.65]"
            />

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-[var(--jx-text-2)]">Tone</p>
                <div className="grid grid-cols-3 gap-1">
                  {(['info', 'warn', 'good'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTone(t)}
                      className={`min-h-[36px] rounded-lg border text-[11px] font-semibold capitalize ${
                        tone === t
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
                <p className="text-[11px] font-semibold text-[var(--jx-text-2)]">Position</p>
                <div className="grid grid-cols-3 gap-1">
                  {(['top', 'center', 'bottom'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPos(p)}
                      className={`min-h-[36px] rounded-lg border text-[10px] font-semibold capitalize ${
                        pos === p
                          ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                      }`}
                    >
                      {p}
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
              placeholder="Write phone review notes for this insert template..."
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>
        </div>

        {/* Insert selector list */}
        <div className="space-y-2.5">
          <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
            All explainer inserts ({INSERT_DEFS.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {INSERT_DEFS.map((item) => {
              const active = item.id === selectedId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTemplate(item.id)}
                  className={`min-h-[70px] rounded-2xl border p-3 text-left flex flex-col gap-1 transition-colors ${
                    active
                      ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface)] border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-[var(--jx-text)]">
                      {item.id}
                    </span>
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] capitalize">
                      {item.kind} · {item.defaultFrames}f
                    </span>
                  </div>
                  <p className="text-[11px] font-semibold text-[var(--jx-text)]">{item.name}</p>
                  <p className="text-[11px] text-[var(--jx-text-2)] leading-snug">{item.blurb}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function InsertsLibrary() {
  return (
    <LabOwnerGate>
      <InsertsLibraryInner />
    </LabOwnerGate>
  );
}
