'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Pause, Play, RefreshCw, RotateCcw } from 'lucide-react';
import { getLabNote, saveLabNote } from '@/lib/lab/db';
import { checkCameraTrack } from '@/lib/shortkit/engine/camera/check';
import { createCompositor, type Compositor } from '@/lib/shortkit/engine/compose';
import { createSetScene } from '@/lib/shortkit/engine/scenes/setScene';
import type { ShortScene } from '@/lib/shortkit/engine/types';
import { compileSpec } from '@/lib/shortkit/spec/compile';
import { getCameraLimits } from '@/lib/shortkit/spec/limits';
import { FRAMING, MOVE, type ShortSpec, type ShotSpec } from '@/lib/shortkit/spec/schema';
import { buildSceneConfigFromStory } from '@/lib/story/sceneConfig';
import { CopyLabNotesButton } from './CopyLabNotesButton';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

type SetOption = { id: 'pirate-deck' | 'town-street' | 'canyon-railway'; label: string; anchors: [string, string] };

const SET_OPTIONS: SetOption[] = [
  { id: 'pirate-deck', label: 'Pirate Deck', anchors: ['captain', 'deckhandTo'] },
  { id: 'town-street', label: 'Town Street', anchors: ['center', 'shopLeft'] },
  { id: 'canyon-railway', label: 'Canyon Rail', anchors: ['platform', 'signalPost'] },
];

const FRAMING_BLURBS: Record<ShotSpec['framing'], string> = {
  wide: 'Full stage establishing view',
  medium: 'Classic waist-up story framing',
  close: 'Tight head & face expression',
  extreme: 'Macro eye-line reaction shot',
  drone: 'High elevated wide opener',
  ots: 'Over listener shoulder toward speaker',
};

const MOVE_BLURBS: Record<ShotSpec['move'], string> = {
  push: 'Smooth dolly toward subject',
  pull: 'Reveal dolly pulling back',
  arcL: 'Curve gently left around target',
  arcR: 'Curve gently right around target',
  drift: 'Calm slow linear glide',
  shake: 'Short decaying impact jolt',
  truckL: 'Lateral slide left keeping target',
  truckR: 'Lateral slide right keeping target',
  craneUp: 'Rise vertically looking at target',
  craneDown: 'Drop vertically looking at target',
  zoomIn: 'Lens tightens without moving',
  zoomOut: 'Lens widens without moving',
  dutch: 'Tilted horizon for unease',
  handheld: 'Subtle raw organic sway',
  orbit: 'Dramatic wide horizontal sweep',
  punch: 'Fast 5–8f snap-in with jolt',
  dollyZoom: 'Opposite dolly + zoom vertigo',
};

const SPEEDS = [0.25, 0.5, 1] as const;

function buildPreviewSpec(
  setOpt: SetOption,
  framing: ShotSpec['framing'],
  move: ShotSpec['move']
): ShortSpec {
  const middleShot: ShotSpec = {
    seconds: 2.5,
    framing,
    focus: 'a',
    ...(framing === 'ots' ? { from: 'b' } : {}),
    side: 'center',
    height: framing === 'drone' ? 'high' : 'eye',
    move,
    transition: 'cut',
    acts: [{ actor: 'a', do: 'wave', at: 0.1, span: 0.7 }],
  };
  return {
    version: 1,
    title: 'Lab Camera Preview',
    language: 'en',
    setId: setOpt.id,
    hour: 'afternoon',
    seconds: 6.5,
    cast: [
      { id: 'a', castId: 'captain', start: setOpt.anchors[0] },
      { id: 'b', castId: 'deckhand', start: setOpt.anchors[1] },
    ],
    shots: [
      {
        seconds: 2.0,
        framing: framing === 'wide' ? 'medium' : 'wide',
        focus: 'group',
        side: 'left',
        height: 'eye',
        move: 'drift',
        transition: 'cut',
        acts: [],
      },
      middleShot,
      {
        seconds: 2.0,
        framing: framing === 'close' ? 'medium' : 'close',
        focus: 'a',
        side: 'right',
        height: 'eye',
        move: 'pull',
        transition: 'cut',
        acts: [],
      },
    ],
  };
}

function CameraLibraryInner() {
  const [setId, setSetId] = useState<SetOption['id']>('pirate-deck');
  const [selectedKind, setSelectedKind] = useState<'framing' | 'move'>('move');
  const [selectedFraming, setSelectedFraming] = useState<ShotSpec['framing']>('medium');
  const [selectedMove, setSelectedMove] = useState<ShotSpec['move']>('orbit');
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [frame, setFrame] = useState(60);
  const [contextLost, setContextLost] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ShortScene | null>(null);
  const compRef = useRef<Compositor | null>(null);
  const frameRef = useRef(60);
  const playingRef = useRef(true);
  const speedRef = useRef(1);

  const noteKey = selectedKind === 'framing' ? `camera:${selectedFraming}` : `camera:${selectedMove}`;
  const setOpt = SET_OPTIONS.find((s) => s.id === setId) ?? SET_OPTIONS[0];

  const compiled = useMemo(() => {
    try {
      const spec = buildPreviewSpec(setOpt, selectedFraming, selectedMove);
      const { story } = compileSpec(spec, { voice: { words: [] } });
      const check = checkCameraTrack(story.track, getCameraLimits(setOpt.id), story.frames);
      return { story, check, error: null as string | null };
    } catch (err) {
      return {
        story: null,
        check: null,
        error: err instanceof Error ? err.message : 'Preview compile failed.',
      };
    }
  }, [setOpt, selectedFraming, selectedMove]);

  // Precompute ✓/⚠ badges for all 6 framings and 17 moves on current set
  const badges = useMemo(() => {
    const box = getCameraLimits(setOpt.id);
    const out: Record<string, boolean> = {};
    for (const f of FRAMING) {
      try {
        const { story } = compileSpec(buildPreviewSpec(setOpt, f, 'drift'), { voice: { words: [] } });
        out[`f:${f}`] = checkCameraTrack(story.track, box, story.frames).pass;
      } catch {
        out[`f:${f}`] = false;
      }
    }
    for (const m of MOVE) {
      try {
        const { story } = compileSpec(buildPreviewSpec(setOpt, 'medium', m), { voice: { words: [] } });
        out[`m:${m}`] = checkCameraTrack(story.track, box, story.frames).pass;
      } catch {
        out[`m:${m}`] = false;
      }
    }
    return out;
  }, [setOpt]);

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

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

  // Build single WebGL scene for selected set & preview story
  useEffect(() => {
    const story = compiled.story;
    const host = canvasHostRef.current;
    if (!story || !host) return;

    let cancelled = false;
    const disposeCurrent = () => {
      if (compRef.current) {
        compRef.current.canvas.width = 0;
        compRef.current.canvas.height = 0;
        compRef.current = null;
      }
      if (sceneRef.current) {
        sceneRef.current.dispose();
        sceneRef.current = null;
      }
    };

    disposeCurrent();

    const cfg = buildSceneConfigFromStory(story);
    const scale = 0.34;
    let scene: ShortScene | null = null;

    void (async () => {
      setLoading(true);
      setLoadError(null);
      setContextLost(false);
      try {
        scene = await createSetScene({
          setId: story.setId,
          scale,
          antialias: true,
          shadow: 1024,
          frames: story.frames,
          words: [],
          actors: cfg.actors,
          defaultCam: cfg.defaultCam,
          includeDefaultActors: false,
          onContextLost: () => {
            if (!cancelled) {
              setContextLost(true);
              setPlaying(false);
            }
          },
        });
        if (cancelled) {
          scene.dispose();
          return;
        }
        await scene.load();
        if (cancelled) {
          scene.dispose();
          return;
        }
        const comp = createCompositor(scene, scale);
        comp.canvas.className = 'block w-full h-full object-cover';
        host.replaceChildren(comp.canvas);
        sceneRef.current = scene;
        compRef.current = comp;

        // Jump right to middle shot start (frame 60)
        frameRef.current = 60;
        setFrame(60);
        comp.draw(60, { hour: story.hour, subtitles: false });
        setLoading(false);
      } catch {
        if (scene) scene.dispose();
        if (!cancelled) {
          setLoading(false);
          setLoadError('Could not load 3D camera preview.');
        }
      }
    })();

    return () => {
      cancelled = true;
      disposeCurrent();
    };
  }, [compiled.story, reloadTick]);

  // Playback loop restricted to middle shot (60..134) so owner watches the exact move
  useEffect(() => {
    const story = compiled.story;
    if (!story) return;
    let raf = 0;
    let last = performance.now();
    const loopStart = 60;
    const loopEnd = Math.min(story.frames - 1, 134);

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playingRef.current && compRef.current && !contextLost) {
        let next = frameRef.current + dt * 30 * speedRef.current;
        if (next > loopEnd || next < loopStart) next = loopStart;
        frameRef.current = next;
        const intF = Math.round(next);
        setFrame(intF);
        compRef.current.draw(intF, { hour: story.hour, subtitles: false });
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [compiled.story, contextLost]);

  const scrub = (val: number) => {
    frameRef.current = val;
    setFrame(val);
    if (compRef.current && compiled.story) {
      compRef.current.draw(val, { hour: compiled.story.hour, subtitles: false });
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title="Camera"
        subtitle={`${FRAMING.length} framings · ${MOVE.length} moves`}
        backHref="/lab"
        backLabel="Back to Engine Lab"
        extraAction={<CopyLabNotesButton prefix="camera:" compact />}
      />

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-5 items-start">
        {/* Preview column */}
        <div className="space-y-3 lg:sticky lg:top-6">
          <div className="rounded-[22px] overflow-hidden bg-black/90 border border-[var(--jx-border)] relative aspect-[9/16] max-h-[520px] mx-auto w-full">
            <div ref={canvasHostRef} className="w-full h-full" />
            {(loading || contextLost || loadError || compiled.error) && (
              <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center p-4 text-center gap-3 text-white text-xs">
                <p>
                  {contextLost
                    ? 'Graphics paused on this phone.'
                    : loadError ?? compiled.error ?? 'Loading set preview…'}
                </p>
                {(contextLost || loadError) && (
                  <button
                    type="button"
                    onClick={() => setReloadTick((t) => t + 1)}
                    className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-accent)] text-white font-semibold inline-flex items-center gap-2"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Retry
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Set switcher */}
          <div className="grid grid-cols-3 gap-1.5">
            {SET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSetId(opt.id)}
                className={`min-h-[44px] px-2 rounded-xl border text-[11px] font-semibold transition-colors ${
                  setId === opt.id
                    ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Controls */}
          <div className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-accent)] text-white inline-flex items-center justify-center"
                aria-label={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  scrub(60);
                  setPlaying(true);
                }}
                className="min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] inline-flex items-center justify-center"
                aria-label="Replay"
              >
                <RotateCcw className="w-4 h-4" />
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
              <input
                type="range"
                min={60}
                max={Math.min((compiled.story?.frames ?? 135) - 1, 134)}
                value={Math.min(Math.max(60, frame), Math.min((compiled.story?.frames ?? 135) - 1, 134))}
                onChange={(e) => {
                  setPlaying(false);
                  scrub(Number(e.target.value));
                }}
                className="w-full accent-[var(--jx-accent)]"
                aria-label="Shot frame scrubber"
              />
              <div className="flex justify-between text-[11px] text-[var(--jx-text-2)] tabular-nums">
                <span>Frame {frame}</span>
                <span>
                  {compiled.check?.pass ? 'Track OK' : 'Check warning'}
                </span>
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
              placeholder="Write phone review notes for this framing or move..."
              className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>
        </div>

        {/* Selector lists */}
        <div className="space-y-5">
          <section className="space-y-2.5">
            <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
              Framings ({FRAMING.length})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {FRAMING.map((f) => {
                const ok = badges[`f:${f}`] !== false;
                const active = selectedFraming === f;
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setSelectedKind('framing');
                      setSelectedFraming(f);
                    }}
                    className={`min-h-[56px] rounded-2xl border p-3 text-left flex items-start justify-between gap-2 transition-colors ${
                      active
                        ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-semibold text-[var(--jx-text)]">{f}</p>
                      <p className="text-[11px] text-[var(--jx-text-2)] leading-snug mt-0.5">
                        {FRAMING_BLURBS[f]}
                      </p>
                    </div>
                    {ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-2.5">
            <h2 className="text-sm font-display font-bold text-[var(--jx-text)]">
              Moves ({MOVE.length})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {MOVE.map((m) => {
                const ok = badges[`m:${m}`] !== false;
                const active = selectedMove === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setSelectedKind('move');
                      setSelectedMove(m);
                    }}
                    className={`min-h-[56px] rounded-2xl border p-3 text-left flex items-start justify-between gap-2 transition-colors ${
                      active
                        ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface)] border-[var(--jx-border)] hover:border-[var(--jx-accent)]/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-semibold text-[var(--jx-text)]">{m}</p>
                      <p className="text-[11px] text-[var(--jx-text-2)] leading-snug mt-0.5">
                        {MOVE_BLURBS[m]}
                      </p>
                    </div>
                    {ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {compiled.check && compiled.check.lines.length > 0 && (
            <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-1 text-[11px] font-mono text-[var(--jx-text-2)]">
              {compiled.check.lines.slice(0, 5).map((line, idx) => (
                <p key={idx}>{line}</p>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function CameraLibrary() {
  return (
    <LabOwnerGate>
      <CameraLibraryInner />
    </LabOwnerGate>
  );
}
