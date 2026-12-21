'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  createLabStudioStage,
  detectWebGLAvailable,
  type LabCameraPreset,
  type StudioStageHandle,
} from '@/lib/lab/characterRender';
import { getAnimNote, saveAnimNote } from '@/lib/lab/db';
import {
  hydrateLabAnimations,
  hydrateLabCharacters,
  removeCustomAnimClipFromStore,
} from '@/lib/lab/hydrate';
import {
  ANIM_FPS,
  ANIM_NEUTRAL_BASE,
  EXPRESSION_IDS,
  EXPRESSION_META,
  applyClip,
  applyExpression,
  checkClipAllRigs,
  getAnimClip,
  isStoryReadyAnimClip,
  sampleClip,
  type AnimClipDef,
  type CharacterDef,
  type ExpressionId,
} from '@/lib/shortkit/library';
import type { Pose3, V3 } from '@/lib/shortkit/kit/character/skeleton';
import { CopyAnimNotesButton } from './CopyAnimNotesButton';
import { LabOwnerGate } from './LabOwnerGate';
import { LabTopBar } from './LabTopBar';

const SPEED_OPTIONS = [0.25, 0.5, 1] as const;
const CAMERA_PRESETS: Array<{ id: LabCameraPreset; label: string }> = [
  { id: 'front', label: 'Front' },
  { id: 'threeQuarter', label: '3/4' },
  { id: 'side', label: 'Side' },
  { id: 'close', label: 'Close' },
];

function makeNeutralPoseForChar(def: CharacterDef, face: ExpressionId | null): Pose3 {
  const hips0: V3 = [0, ANIM_NEUTRAL_BASE.hipY, 0];
  const exprFace = face
    ? applyExpression(def.face, face, def.expressions?.[face])
    : { ...def.face };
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
    face: exprFace,
  };
}

function AnimationPlayerInner({ clipId }: { clipId: string }) {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<StudioStageHandle | null>(null);
  const frameRef = useRef(0);
  const playingRef = useRef(true);
  const loopRef = useRef(true);
  const speedRef = useRef<number>(1);
  const cameraRef = useRef<LabCameraPreset>('threeQuarter');
  const exprOverrideRef = useRef<ExpressionId | null>(null);
  const charRef = useRef<CharacterDef | null>(null);
  const clipRef = useRef<AnimClipDef | null>(null);
  const lastUiFrameRef = useRef(-1);
  const noteSaveTimerRef = useRef<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [clip, setClip] = useState<AnimClipDef | null>(null);
  const [characters, setCharacters] = useState<CharacterDef[]>([]);
  const [selectedCharId, setSelectedCharId] = useState('captain');
  const [playing, setPlaying] = useState(true);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  const [frame, setFrame] = useState(0);
  const [cameraPreset, setCameraPreset] = useState<LabCameraPreset>('threeQuarter');
  const [exprOverride, setExprOverride] = useState<ExpressionId | null>(null);
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const loadData = useCallback(() => {
    void Promise.all([hydrateLabCharacters(), hydrateLabAnimations(), getAnimNote(clipId)]).then(
      ([charList, , savedNote]) => {
        const foundClip = getAnimClip(clipId) ?? null;
        setCharacters(charList);
        setClip(foundClip);
        clipRef.current = foundClip;
        setNote(savedNote);
        if (foundClip) {
          setLoop(foundClip.loop);
          loopRef.current = foundClip.loop;
        }
        const preferred =
          charList.find((c) => c.id === 'captain') ?? charList[0] ?? null;
        if (preferred) {
          setSelectedCharId((prev) =>
            charList.some((c) => c.id === prev) ? prev : preferred.id
          );
          charRef.current =
            charList.find((c) => c.id === selectedCharId) ?? preferred;
        }
        setLoading(false);
      }
    );
  }, [clipId, selectedCharId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeChar = useMemo(
    () => characters.find((c) => c.id === selectedCharId) ?? characters[0] ?? null,
    [characters, selectedCharId]
  );

  useEffect(() => {
    charRef.current = activeChar;
  }, [activeChar]);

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
    cameraRef.current = cameraPreset;
  }, [cameraPreset]);

  useEffect(() => {
    exprOverrideRef.current = exprOverride;
  }, [exprOverride]);

  const checkResult = useMemo(() => (clip ? checkClipAllRigs(clip) : null), [clip]);
  const jsonText = useMemo(() => (clip ? JSON.stringify(clip, null, 2) : ''), [clip]);

  // Single WebGL context for interactive playback
  useEffect(() => {
    if (!clip || !activeChar) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!detectWebGLAvailable()) {
      queueMicrotask(() => setWebglUnavailable(true));
      return;
    }

    let stage: StudioStageHandle | null = null;
    try {
      stage = createLabStudioStage({
        width: 520,
        height: 560,
        canvas,
        label: `lab-anim:${clip.id}`,
        onContextLost: () => setContextLost(true),
      });
      stageRef.current = stage;
      queueMicrotask(() => setContextLost(false));
    } catch {
      queueMicrotask(() => setWebglUnavailable(true));
      return;
    }

    let rafId = 0;
    let lastNow = performance.now();

    const tick = (now: number) => {
      const curClip = clipRef.current;
      const curChar = charRef.current;
      const curStage = stageRef.current;
      if (!curClip || !curChar || !curStage) return;

      const dtSec = Math.min(0.08, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;

      if (playingRef.current) {
        let nextF = frameRef.current + dtSec * ANIM_FPS * speedRef.current;
        if (loopRef.current) {
          nextF = ((nextF % curClip.frames) + curClip.frames) % curClip.frames;
        } else if (nextF >= curClip.frames) {
          nextF = curClip.frames;
          playingRef.current = false;
          setPlaying(false);
        }
        frameRef.current = nextF;
      }

      const displayF = Math.round(frameRef.current);
      if (displayF !== lastUiFrameRef.current) {
        lastUiFrameRef.current = displayF;
        setFrame(displayF);
      }

      const cp = sampleClip(curClip, frameRef.current, { loop: loopRef.current });
      const override = exprOverrideRef.current;
      const basePose = makeNeutralPoseForChar(curChar, override);
      const hips0: V3 = [0, ANIM_NEUTRAL_BASE.hipY, 0];
      const pose = applyClip(basePose, cp, {
        turn0: 0,
        hips0,
        floorY: 0,
        baseFace: curChar.face,
        overrideFace: override
          ? applyExpression(curChar.face, override, curChar.expressions?.[override])
          : undefined,
      });

      curStage.renderCharacterFrame(curChar, pose.face, pose.turn, 0, 0.06, {
        poseOverride: pose,
        cameraPreset: cameraRef.current,
        propHint: curClip.needsProp ?? null,
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      stageRef.current = null;
      stage?.dispose();
    };
  }, [clip, activeChar, retryTick]);

  const handleScrub = (val: number) => {
    frameRef.current = val;
    lastUiFrameRef.current = val;
    setFrame(val);
  };

  const handleTogglePlay = () => {
    if (!clip) return;
    if (!playing && !loop && frameRef.current >= clip.frames - 0.1) {
      frameRef.current = 0;
      setFrame(0);
    }
    setPlaying((p) => !p);
  };

  const handleNoteChange = (val: string) => {
    setNote(val);
    setNoteSaved(false);
    if (noteSaveTimerRef.current) window.clearTimeout(noteSaveTimerRef.current);
    noteSaveTimerRef.current = window.setTimeout(() => {
      void saveAnimNote(clipId, val).then(() => setNoteSaved(true));
    }, 350);
  };

  useEffect(() => {
    return () => {
      if (noteSaveTimerRef.current) window.clearTimeout(noteSaveTimerRef.current);
    };
  }, []);

  const handleCopyJson = async () => {
    if (!jsonText) return;
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDelete = async () => {
    if (!clip || clip.source !== 'custom') return;
    await removeCustomAnimClipFromStore(clip.id);
    router.replace('/lab/animations');
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
        <LabTopBar
          title="Animation"
          backHref="/lab/animations"
          backLabel="Back to Animations"
          defaultPackKind="animations"
        />
        <div className="rounded-[22px] bg-[var(--jx-surface)] border border-[var(--jx-border)] h-80 animate-pulse" />
      </div>
    );
  }

  if (!clip) {
    return (
      <div className="max-w-3xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
        <LabTopBar
          title="Not found"
          backHref="/lab/animations"
          backLabel="Back to Animations"
          defaultPackKind="animations"
        />
        <div className="rounded-[22px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-[var(--jx-text)]">
            Animation &ldquo;{clipId}&rdquo; was not found.
          </p>
          <p className="text-xs text-[var(--jx-text-2)]">
            It may have been removed or not imported yet.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-[calc(7rem+env(safe-area-inset-bottom))] sm:pb-12">
      <LabTopBar
        title={clip.name}
        subtitle={`${clip.id} · ${clip.category} · ${(clip.frames / ANIM_FPS).toFixed(2)}s`}
        backHref="/lab/animations"
        backLabel="Back to Animations"
        defaultPackKind="animations"
        onPackChanged={loadData}
        extraAction={<CopyAnimNotesButton compact />}
      />

      {/* Preview stage */}
      <div className="relative mx-auto w-full max-w-[390px] aspect-[13/14] rounded-[24px] overflow-hidden bg-[#E9E5DF] border border-[var(--jx-border)]">
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          aria-label={`Animation preview of ${clip.name}`}
        />

        <span
          className={`pointer-events-none absolute top-2.5 right-2.5 rounded-lg px-2.5 py-1 text-[10px] font-semibold ${
            isStoryReadyAnimClip(clip.id)
              ? 'bg-emerald-600/85 text-white'
              : 'bg-amber-600/85 text-white'
          }`}
        >
          {isStoryReadyAnimClip(clip.id)
            ? 'Story-ready'
            : 'Needs props (not in stories yet)'}
        </span>

        {clip.needsProp && (
          <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-lg bg-black/55 px-2.5 py-1 text-[10px] font-medium text-white/95">
            Placeholder prop: {clip.needsProp}
          </span>
        )}

        <span className="pointer-events-none absolute bottom-2.5 right-2.5 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-mono text-white/95 tabular-nums">
          {frame} / {clip.frames} f
        </span>

        {webglUnavailable && (
          <div className="absolute inset-0 bg-[var(--jx-surface)]/95 p-6 flex items-center justify-center text-center text-sm text-[var(--jx-text-2)]">
            WebGL preview is unavailable on this browser. You can still inspect checker status, JSON, and review notes below.
          </div>
        )}

        {contextLost && (
          <div className="absolute inset-0 bg-black/80 p-6 flex flex-col items-center justify-center text-center gap-3">
            <p className="text-sm font-semibold text-white">Graphics paused on this phone.</p>
            <button
              type="button"
              onClick={() => setRetryTick((n) => n + 1)}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry player</span>
            </button>
          </div>
        )}
      </div>

      {/* Transport controls */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={clip.frames}
            step={1}
            value={Math.min(clip.frames, frame)}
            onChange={(e) => handleScrub(Number(e.target.value))}
            aria-label="Frame scrubber"
            className="flex-1 accent-[var(--jx-accent)] min-h-[36px]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5"
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span>{playing ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={() => setLoop((l) => !l)}
            className={`min-h-[44px] px-3 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 ${
              loop
                ? 'bg-[var(--jx-accent)]/12 border-[var(--jx-accent)]/50 text-[var(--jx-accent)]'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>Loop</span>
          </button>

          <div className="flex items-center gap-1 ml-auto">
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => setSpeed(sp)}
                className={`min-h-[40px] min-w-[48px] px-2 rounded-xl text-xs font-semibold border tabular-nums ${
                  speed === sp
                    ? 'jexra-gradient border-transparent'
                    : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                {sp}×
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[var(--jx-border)]">
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-[var(--jx-text-2)]">Character</span>
            <select
              value={selectedCharId}
              onChange={(e) => setSelectedCharId(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            >
              {characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.source})
                </option>
              ))}
            </select>
          </label>

          <div className="space-y-1">
            <span className="text-[11px] font-semibold text-[var(--jx-text-2)]">Camera</span>
            <div className="grid grid-cols-4 gap-1">
              {CAMERA_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setCameraPreset(preset.id)}
                  className={`min-h-[44px] rounded-xl text-[11px] font-semibold border ${
                    cameraPreset === preset.id
                      ? 'jexra-gradient border-transparent'
                      : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Expression override */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[var(--jx-text)] uppercase tracking-wide">
            Expression override
          </h2>
          <span className="text-[11px] text-[var(--jx-text-2)]">
            {exprOverride ? EXPRESSION_META[exprOverride].label : 'Clip default'}
          </span>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setExprOverride(null)}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border ${
              exprOverride === null
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
            }`}
          >
            Clip face
          </button>
          {EXPRESSION_IDS.map((exprId) => (
            <button
              key={exprId}
              type="button"
              onClick={() => setExprOverride(exprId)}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border ${
                exprOverride === exprId
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {EXPRESSION_META[exprId].label}
            </button>
          ))}
        </div>
      </section>

      {/* Autosaved review notes */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="anim-review-note"
            className="text-xs font-semibold text-[var(--jx-text)] uppercase tracking-wide"
          >
            Review notes (saved locally)
          </label>
          {noteSaved && (
            <span className="text-[11px] text-emerald-600 dark:text-emerald-400">Saved</span>
          )}
        </div>
        <textarea
          id="anim-review-note"
          rows={3}
          value={note}
          onChange={(e) => handleNoteChange(e.target.value)}
          placeholder="Example: right elbow looks stiff at frame 14, slow down the recovery..."
          className="w-full rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] leading-[1.6] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
        />
      </section>

      {/* Checker results */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-[var(--jx-text)] uppercase tracking-wide">
            Automatic quality check (3 rigs)
          </h2>
          {checkResult?.ok && checkResult.warnings.length === 0 ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4" /> All clear
            </span>
          ) : checkResult?.ok ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-4 h-4" /> {checkResult.warnings.length} warning
              {checkResult.warnings.length === 1 ? '' : 's'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-500">
              <XCircle className="w-4 h-4" /> {checkResult?.errors.length ?? 0} error
              {checkResult?.errors.length === 1 ? '' : 's'}
            </span>
          )}
        </div>

        <p className="text-xs text-[var(--jx-text-2)] leading-[1.55]">{clip.blurb}</p>

        {checkResult && (checkResult.errors.length > 0 || checkResult.warnings.length > 0) && (
          <ul className="space-y-1.5 text-xs">
            {checkResult.errors.map((err, i) => (
              <li
                key={`e-${i}`}
                className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-rose-600 dark:text-rose-400"
              >
                <span className="font-mono font-semibold">{err.code}</span>
                {err.rig ? ` (${err.rig})` : ''}
                {err.frame !== undefined ? ` @f${err.frame}` : ''}: {err.message}
              </li>
            ))}
            {checkResult.warnings.map((w, i) => (
              <li
                key={`w-${i}`}
                className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-amber-700 dark:text-amber-300"
              >
                <span className="font-mono font-semibold">{w.code}</span>
                {w.rig ? ` (${w.rig})` : ''}
                {w.frame !== undefined ? ` @f${w.frame}` : ''}: {w.message}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Collapsible JSON */}
      <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2">
          <button
            type="button"
            onClick={() => setJsonOpen((o) => !o)}
            className="min-h-[44px] flex-1 flex items-center gap-2 text-xs font-semibold text-[var(--jx-text)] text-left"
          >
            {jsonOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            <span>Clip JSON (v{clip.version})</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyJson()}
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5"
          >
            {copiedJson ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedJson ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        {jsonOpen && (
          <pre className="max-h-80 overflow-auto px-4 pb-4 text-[11px] font-mono text-[var(--jx-text-2)] leading-[1.5]">
            {jsonText}
          </pre>
        )}
      </section>

      {/* Delete custom clip */}
      {clip.source === 'custom' && (
        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-rose-500/25 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.5]">
            {confirmDelete
              ? 'Remove this custom clip from local storage?'
              : 'Custom clip stored locally in Engine Lab.'}
          </p>
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="min-h-[44px] px-3.5 rounded-xl bg-rose-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirm delete</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="min-h-[44px] px-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-500 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
        </section>
      )}
    </div>
  );
}

export function AnimationPlayer({ clipId }: { clipId: string }) {
  return (
    <LabOwnerGate>
      <AnimationPlayerInner clipId={clipId} />
    </LabOwnerGate>
  );
}
