'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Hand,
  Pause,
  Play,
  RotateCw,
  Search,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import {
  createLabStudioStage,
  detectWebGLAvailable,
  type StudioStageHandle,
} from '@/lib/lab/characterRender';
import { getAllLabNotes, getLabNote, saveLabNote } from '@/lib/lab/db';
import {
  hydrateLabAnimations,
  hydrateLabCharacters,
  hydrateLabProps,
  removeUserPropFromStore,
} from '@/lib/lab/hydrate';
import { hydratePropThumbs } from '@/lib/lab/thumbs';
import {
  ANIM_FPS,
  ANIM_NEUTRAL_BASE,
  applyClip,
  listAnimClips,
  sampleClip,
  type AnimClipDef,
  type CharacterDef,
} from '@/lib/shortkit/library';
import type { Pose3, V3 } from '@/lib/shortkit/kit/character/skeleton';
import type { PropDef } from '@/lib/shortkit/library/props/types';
import { CopyLabNotesButton } from './CopyLabNotesButton';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

type ViewerMode = 'prop' | 'hold' | 'clip';

function makeNeutralPose(def: CharacterDef): Pose3 {
  const hips0: V3 = [0, ANIM_NEUTRAL_BASE.hipY, 0];
  return {
    hips: hips0,
    turn: 0,
    footR: {
      p: [ANIM_NEUTRAL_BASE.footR.right, ANIM_NEUTRAL_BASE.ankleY, ANIM_NEUTRAL_BASE.footR.front],
      heading: ANIM_NEUTRAL_BASE.footR.heading,
      toe: 0,
    },
    footL: {
      p: [ANIM_NEUTRAL_BASE.footL.right, ANIM_NEUTRAL_BASE.ankleY, ANIM_NEUTRAL_BASE.footL.front],
      heading: ANIM_NEUTRAL_BASE.footL.heading,
      toe: 0,
    },
    handR: [...ANIM_NEUTRAL_BASE.handR],
    handL: [...ANIM_NEUTRAL_BASE.handL],
    face: { ...def.face },
  };
}

function PropThumb({
  def,
  blob,
  pending,
}: {
  def: PropDef;
  blob: Blob | null;
  pending: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blob) {
      return;
    }
    const objUrl = URL.createObjectURL(blob);
    const id = window.requestAnimationFrame(() => setUrl(objUrl));
    return () => {
      window.cancelAnimationFrame(id);
      URL.revokeObjectURL(objUrl);
      setUrl(null);
    };
  }, [blob]);

  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={def.name}
        className="w-full h-full object-contain"
        draggable={false}
      />
    );
  }

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-[var(--jx-text-3)]">
      <Box className={`w-7 h-7 ${pending ? 'animate-pulse opacity-60' : 'opacity-45'}`} />
      <span className="text-[10px] font-mono">{def.id}</span>
    </div>
  );
}

function PropViewerSheet({
  prop,
  characters,
  clips,
  onClose,
  onDeleted,
  onNoteSaved,
}: {
  prop: PropDef;
  characters: CharacterDef[];
  clips: AnimClipDef[];
  onClose: () => void;
  onDeleted: () => void;
  onNoteSaved: (propId: string, hasNote: boolean) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<StudioStageHandle | null>(null);

  const matchingClips = useMemo(
    () => (prop.hint ? clips.filter((c) => c.needsProp === prop.hint) : []),
    [clips, prop.hint]
  );

  const [mode, setMode] = useState<ViewerMode>('prop');
  const [charId, setCharId] = useState<string>(characters[0]?.id ?? 'captain');
  const [clipId, setClipId] = useState<string>(matchingClips[0]?.id ?? '');
  const [autoRotate, setAutoRotate] = useState(true);
  const [yaw, setYaw] = useState(0.55);
  const [playing, setPlaying] = useState(true);
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const modeRef = useRef<ViewerMode>(mode);
  const autoRotateRef = useRef(autoRotate);
  const yawRef = useRef(yaw);
  const playingRef = useRef(playing);
  const charIdRef = useRef(charId);
  const clipIdRef = useRef(clipId);
  const frameRef = useRef(0);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);
  useEffect(() => {
    yawRef.current = yaw;
  }, [yaw]);
  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);
  useEffect(() => {
    charIdRef.current = charId;
  }, [charId]);
  useEffect(() => {
    clipIdRef.current = clipId;
  }, [clipId]);

  const noteKey = `props:${prop.id}`;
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
      void saveLabNote(noteKey, next).then(() => {
        setNoteSaved(true);
        onNoteSaved(prop.id, next.trim().length > 0);
      });
    },
    [noteKey, onNoteSaved, prop.id]
  );

  // Single WebGL context for interactive inspection & clip-with-prop playback
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!detectWebGLAvailable()) {
      const id = window.requestAnimationFrame(() => setWebglUnavailable(true));
      return () => window.cancelAnimationFrame(id);
    }

    let stage: StudioStageHandle | null = null;
    try {
      stage = createLabStudioStage({
        width: 340,
        height: 360,
        canvas,
        label: `lab-prop-viewer:${prop.id}`,
      });
      stageRef.current = stage;
    } catch {
      const id = window.requestAnimationFrame(() => setWebglUnavailable(true));
      return () => window.cancelAnimationFrame(id);
    }

    let raf = 0;
    let last = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;

      if (autoRotateRef.current) {
        yawRef.current = (yawRef.current + dt * 0.9) % (Math.PI * 2);
        setYaw(yawRef.current);
      }

      const curMode = modeRef.current;
      const selectedChar =
        characters.find((c) => c.id === charIdRef.current) ?? characters[0];

      if (curMode === 'prop' || !selectedChar) {
        stage?.renderPropFrame(prop, yawRef.current, 0.28);
      } else if (curMode === 'hold') {
        stage?.renderPropFrame(prop, yawRef.current, 0.14, {
          character: selectedChar,
          held: true,
        });
      } else {
        const activeClip =
          clips.find((c) => c.id === clipIdRef.current) ?? matchingClips[0];
        if (!activeClip) {
          stage?.renderPropFrame(prop, yawRef.current, 0.14, {
            character: selectedChar,
            held: true,
          });
        } else {
          if (playingRef.current) {
            frameRef.current = (frameRef.current + dt * ANIM_FPS) % Math.max(1, activeClip.frames);
          }
          const clipPose = sampleClip(activeClip, frameRef.current, { loop: true });
          const basePose = makeNeutralPose(selectedChar);
          const pose = applyClip(basePose, clipPose, {
            turn0: 0,
            hips0: [0, ANIM_NEUTRAL_BASE.hipY, 0],
            floorY: 0,
            baseFace: selectedChar.face,
          });

          const u = frameRef.current / Math.max(1, activeClip.frames);
          const grabU = activeClip.propEvents?.grab;
          const releaseU = activeClip.propEvents?.release;
          const held =
            grabU !== undefined
              ? u >= grabU
              : releaseU !== undefined
                ? u < releaseU
                : true;

          stage?.renderPropFrame(prop, yawRef.current, 0.12, {
            character: selectedChar,
            pose,
            held,
          });
        }
      }

      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(raf);
      stage?.dispose();
      stageRef.current = null;
    };
  }, [prop, characters, clips, matchingClips]);

  const handleDelete = async () => {
    setDeleting(true);
    await removeUserPropFromStore(prop.id);
    onDeleted();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={prop.name}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-t-[24px] sm:rounded-[24px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 space-y-4 max-h-[90vh] overflow-y-auto pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-display font-bold text-[var(--jx-text)] truncate">
              {prop.name}
            </h2>
            <p className="text-xs text-[var(--jx-text-2)] font-mono truncate">
              {prop.id} · {prop.height.toFixed(2)}m · {prop.grip?.mode ?? 'one'}-hand
              {prop.hint ? ` · hint=${prop.hint}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close prop viewer"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3D Canvas */}
        <div className="rounded-2xl overflow-hidden border border-[var(--jx-border)] bg-[#E9E5DF] aspect-[17/18] max-h-[340px] mx-auto w-full flex items-center justify-center">
          {webglUnavailable ? (
            <p className="text-xs text-neutral-600 px-4 text-center">
              3D WebGL preview is unavailable on this browser.
            </p>
          ) : (
            <canvas ref={canvasRef} className="w-full h-full object-contain" />
          )}
        </div>

        {/* Mode buttons */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--jx-surface-2)] p-1 border border-[var(--jx-border)]">
          <button
            type="button"
            onClick={() => setMode('prop')}
            className={`min-h-[40px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 ${
              mode === 'prop' ? 'jexra-gradient' : 'text-[var(--jx-text-2)]'
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            <span>3D Prop</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('hold')}
            className={`min-h-[40px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 ${
              mode === 'hold' ? 'jexra-gradient' : 'text-[var(--jx-text-2)]'
            }`}
          >
            <Hand className="w-3.5 h-3.5" />
            <span>Hold test</span>
          </button>
          <button
            type="button"
            disabled={matchingClips.length === 0}
            onClick={() => {
              if (!clipId && matchingClips[0]) setClipId(matchingClips[0].id);
              frameRef.current = 0;
              setPlaying(true);
              setMode('clip');
            }}
            className={`min-h-[40px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-40 ${
              mode === 'clip' ? 'jexra-gradient' : 'text-[var(--jx-text-2)]'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            <span>Play clip</span>
          </button>
        </div>

        {/* Orbit & character/clip controls */}
        <div className="rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoRotate((v) => !v)}
              className={`min-h-[38px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                autoRotate
                  ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)] text-[var(--jx-accent)]'
                  : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
              }`}
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Spin</span>
            </button>
            <input
              type="range"
              aria-label="Orbit angle"
              min={0}
              max={6.28}
              step={0.04}
              value={yaw}
              onChange={(e) => {
                setAutoRotate(false);
                setYaw(Number(e.target.value));
              }}
              className="flex-1 accent-[var(--jx-accent)]"
            />
          </div>

          {mode !== 'prop' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                aria-label="Test character"
                value={charId}
                onChange={(e) => setCharId(e.target.value)}
                className="min-h-[40px] px-2.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)]"
              >
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              {mode === 'clip' && matchingClips.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Prop animation clip"
                    value={clipId || matchingClips[0].id}
                    onChange={(e) => {
                      frameRef.current = 0;
                      setClipId(e.target.value);
                    }}
                    className="flex-1 min-h-[40px] px-2.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)]"
                  >
                    {matchingClips.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.id})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setPlaying((p) => !p)}
                    aria-label={playing ? 'Pause clip' : 'Play clip'}
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text)]"
                  >
                    {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Review note */}
        <div className="rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--jx-text)]">Note: {noteKey}</span>
            {noteSaved && <span className="text-[11px] text-emerald-500">Saved</span>}
          </div>
          <textarea
            value={note}
            onChange={(e) => handleNoteChange(e.target.value)}
            rows={2}
            placeholder="Write phone review notes for this prop..."
            className="w-full rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 py-2 text-xs text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
        </div>

        {prop.source === 'user' && (
          <button
            type="button"
            disabled={deleting}
            onClick={() => void handleDelete()}
            className="w-full min-h-[44px] px-4 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs font-semibold text-rose-500 inline-flex items-center justify-center gap-2 hover:bg-rose-500/15 disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" />
            <span>{deleting ? 'Removing...' : 'Remove imported prop'}</span>
          </button>
        )}
      </div>
    </div>
  );
}

function PropsLibraryInner() {
  const [propsList, setPropsList] = useState<PropDef[]>([]);
  const [characters, setCharacters] = useState<CharacterDef[]>([]);
  const [clips, setClips] = useState<AnimClipDef[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, Blob>>({});
  const [thumbsDone, setThumbsDone] = useState(false);
  const [noteIds, setNoteIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [selectedProp, setSelectedProp] = useState<PropDef | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const thumbAbortRef = useRef<AbortController | null>(null);

  const reload = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    thumbAbortRef.current = controller;
    let active = true;

    void Promise.all([
      hydrateLabProps(),
      hydrateLabCharacters(),
      hydrateLabAnimations(),
      getAllLabNotes('props:'),
    ]).then(([loadedProps, loadedChars, loadedClips, notes]) => {
      if (!active) return;
      setPropsList(loadedProps);
      setCharacters(loadedChars);
      setClips(loadedClips.length > 0 ? loadedClips : listAnimClips());
      setNoteIds(new Set(notes.map((n) => n.id.replace(/^props:/, ''))));
      setThumbsDone(false);

      void hydratePropThumbs(loadedProps, {
        signal: controller.signal,
        onThumb: (id, blob) => {
          if (!active) return;
          setThumbs((prev) => ({ ...prev, [id]: blob }));
        },
      }).finally(() => {
        if (active) setThumbsDone(true);
      });
    });

    return () => {
      active = false;
      controller.abort();
      thumbAbortRef.current = null;
    };
  }, [refreshTick]);

  const tags = useMemo(() => {
    const set = new Set<string>();
    for (const p of propsList) {
      for (const t of p.tags) set.add(t);
    }
    return [...set].sort();
  }, [propsList]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return propsList.filter((p) => {
      if (tagFilter !== 'all' && !p.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.hint ?? '').toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [propsList, query, tagFilter]);

  const handleOpenProp = (prop: PropDef) => {
    // Ensure background thumbnail WebGL stage is aborted and disposed before viewer opens
    thumbAbortRef.current?.abort();
    setThumbsDone(true);
    setSelectedProp(prop);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title="Props"
        subtitle={`${propsList.length} procedural 3D props`}
        backHref="/lab"
        backLabel="Back to Engine Lab"
        defaultPackKind="props"
        onPackChanged={reload}
        extraAction={<CopyLabNotesButton prefix="props:" compact />}
      />

      <p className="text-xs text-[var(--jx-text-2)] leading-[1.6] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3.5 py-2.5">
        Tap any prop to orbit it in 3D, test hand attachment on any character, play linked prop animation clips, and save review notes.
      </p>

      {/* Search & Tag Filters */}
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search props by name, id, hint, or tag..."
            className="w-full min-h-[44px] pl-9 pr-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
          />
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setTagFilter('all')}
            className={`min-h-[36px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
              tagFilter === 'all'
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
            }`}
          >
            All ({propsList.length})
          </button>
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setTagFilter(tag)}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                tagFilter === tag
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

      {/* Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center text-sm text-[var(--jx-text-2)]">
          No props match your filter.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {filtered.map((prop) => {
            const hasNote = noteIds.has(prop.id);
            return (
              <button
                key={prop.id}
                type="button"
                onClick={() => handleOpenProp(prop)}
                className="text-left rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden flex flex-col hover:border-[var(--jx-accent)]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <div className="aspect-square bg-[#E9E5DF] overflow-hidden w-full">
                  <PropThumb
                    def={prop}
                    blob={thumbs[prop.id] ?? null}
                    pending={!thumbsDone && !thumbs[prop.id]}
                  />
                </div>

                {/* Metadata & USER badge strictly UNDER thumbnail */}
                <div className="p-3 space-y-1.5 flex-1 flex flex-col w-full">
                  <div className="flex items-center justify-between gap-1.5">
                    <h2 className="text-sm font-display font-bold text-[var(--jx-text)] truncate leading-[1.3]">
                      {prop.name}
                    </h2>
                    {hasNote && (
                      <StickyNote
                        className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0"
                        aria-label="Has saved note"
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1 text-[10px]">
                    <span className="font-mono text-[var(--jx-text-3)]">{prop.id}</span>
                    {prop.source !== 'builtin' && (
                      <span className="rounded-md bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] px-1.5 py-0.5 font-semibold uppercase">
                        user
                      </span>
                    )}
                    {prop.hint && (
                      <span className="ml-auto rounded-md bg-[var(--jx-surface-2)] px-1.5 py-0.5 text-[var(--jx-text-2)]">
                        {prop.hint}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selectedProp && (
        <PropViewerSheet
          prop={selectedProp}
          characters={characters}
          clips={clips}
          onClose={() => setSelectedProp(null)}
          onDeleted={reload}
          onNoteSaved={(id, has) => {
            setNoteIds((prev) => {
              const next = new Set(prev);
              if (has) next.add(id);
              else next.delete(id);
              return next;
            });
          }}
        />
      )}
    </div>
  );
}

export function PropsLibrary() {
  return (
    <LabOwnerGate>
      <PropsLibraryInner />
    </LabOwnerGate>
  );
}
