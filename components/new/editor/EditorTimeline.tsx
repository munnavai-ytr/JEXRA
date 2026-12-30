'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Film, Mic, Subtitles } from 'lucide-react';
import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { clampFadeSec, fadeGainAt } from '@/lib/engine/voice';
import type { ChangeLogEntry } from '@/lib/edit';
import {
  buildCaptionChips,
  buildEditMarks,
  buildSceneBlocks,
  clampPxPerSecond,
  contentWidthPx,
  EDITOR_DEFAULT_PX_PER_SEC,
  EDITOR_DRAG_THRESHOLD_PX,
  EDITOR_FLING_FRAME_MS,
  EDITOR_FLING_FRICTION,
  EDITOR_FLING_MAX_MS,
  EDITOR_FLING_MIN_VELOCITY,
  flingSteps,
  isHorizontalDrag,
  pinchZoomPxPerSecond,
  rulerTicks,
  sceneSignature,
  scrollLeftForTime,
  thumbnailTimes,
  timeForScrollLeft,
  type TimelineEditMark,
} from '@/lib/editor/timeline';
import { WaveformCanvas } from '@/components/new/WaveformCanvas';

export interface EditorTimelineHandle {
  updatePlayhead: (timeSec: number) => void;
}

interface EditorTimelineProps {
  spec: VideoSpec;
  plan?: VideoPlan;
  changeLog?: ChangeLogEntry[];
  voicePeaks: Float32Array | null;
  voiceOffsetSec: number;
  voiceFadeInSec?: number;
  voiceFadeOutSec?: number;
  voiceDurationSec?: number;
  durationSec: number;
  selectedSceneIndex: number;
  initialTimeSec: number;
  thumbnails: Record<string, string>;
  thumbnailsEnabled: boolean;
  compact?: boolean;
  onSeek: (timeSec: number) => void;
  onRequestPause: () => void;
  onInteractingChange?: (interacting: boolean) => void;
  onSelectScene: (index: number) => void;
  onSelectCaption?: (lineIndex: number, t0: number) => void;
  onMarkerClick?: (mark: TimelineEditMark) => void;
}

const GUTTER_W = 28;
const NORMAL_RULER_H = 20;
const NORMAL_VIDEO_H = 44;
const NORMAL_CAPTIONS_H = 32;
const NORMAL_VOICE_H = 36;
const NORMAL_GAP = 6;
const NORMAL_PAD_Y = 8;
const COMPACT_RULER_H = 16;
const COMPACT_VIDEO_H = 28;
const COMPACT_CAPTIONS_H = 22;
const COMPACT_VOICE_H = 22;
const COMPACT_GAP = 4;
const COMPACT_PAD_Y = 2;
const SEEK_INTERVAL_MS = 33;

type GestureState =
  | { mode: 'idle' }
  | {
      mode: 'pending';
      pointerId: number;
      startX: number;
      startY: number;
      startScrollLeft: number;
      lastX: number;
      lastTs: number;
      velocityPxPerMs: number;
    }
  | {
      mode: 'dragging';
      pointerId: number;
      startX: number;
      startScrollLeft: number;
      lastX: number;
      lastTs: number;
      velocityPxPerMs: number;
    }
  | {
      mode: 'pinching';
      startDistance: number;
      startPxPerSec: number;
      focusTimeSec: number;
    };

function pointerDistance(
  a: { x: number; y: number },
  b: { x: number; y: number }
): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function VoiceFadeOverlay({
  widthPx,
  heightPx,
  durationSec,
  fadeInSec,
  fadeOutSec,
}: {
  widthPx: number;
  heightPx: number;
  durationSec: number;
  fadeInSec: number;
  fadeOutSec: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const fin = clampFadeSec(fadeInSec);
    const fout = clampFadeSec(fadeOutSec);
    const w = Math.max(1, Math.round(widthPx));
    const h = Math.max(1, Math.round(heightPx));
    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);

    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if ((fin <= 0 && fout <= 0) || durationSec <= 0) return;

    const padY = 2;
    const usableH = Math.max(4, h - padY * 2);

    // Keyframe x positions across the exact fade envelope so overlapping fades stay accurate
    const times = new Set<number>([0, durationSec]);
    if (fin > 0 && fin < durationSec) times.add(fin);
    if (fout > 0 && durationSec - fout > 0 && durationSec - fout < durationSec) {
      times.add(durationSec - fout);
    }
    if (fin > 0 && fout > 0 && fin + fout > durationSec) {
      // Exact intersection of linear ramp-in (t/fin) and ramp-out ((D-t)/fout)
      const peakT = (durationSec * fin) / (fin + fout);
      if (peakT > 0 && peakT < durationSec) times.add(peakT);
    }
    const sorted = Array.from(times).sort((a, b) => a - b);

    const pts = sorted.map((t) => {
      const g = fadeGainAt(t, durationSec, fin, fout);
      return {
        x: (t / durationSec) * w,
        y: padY + (1 - g) * usableH,
      };
    });

    // Translucent dark scrim above the envelope curve to visually dim attenuated waveform bars
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, 0);
    for (let i = pts.length - 1; i >= 0; i -= 1) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(14, 37, 35, 0.72)';
    ctx.fill();

    // Crisp CapCut-style ramp stroke only along attenuated fade segments
    ctx.strokeStyle = 'rgba(227, 166, 63, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      if (a.y > padY + 0.2 || b.y > padY + 0.2) {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
    }
    ctx.stroke();
  }, [widthPx, heightPx, durationSec, fadeInSec, fadeOutSec]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 left-0 block"
      style={{ width: `${Math.max(1, widthPx)}px`, height: `${Math.max(1, heightPx)}px` }}
    />
  );
}

export const EditorTimeline = forwardRef<EditorTimelineHandle, EditorTimelineProps>(
  function EditorTimeline(
    {
      spec,
      plan,
      changeLog,
      voicePeaks,
      voiceOffsetSec,
      voiceFadeInSec = 0,
      voiceFadeOutSec = 0,
      voiceDurationSec,
      durationSec,
      selectedSceneIndex,
      initialTimeSec,
      thumbnails,
      thumbnailsEnabled,
      compact = false,
      onSeek,
      onRequestPause,
      onInteractingChange,
      onSelectScene,
      onSelectCaption,
      onMarkerClick,
    },
    ref
  ) {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const [viewportWidth, setViewportWidth] = useState(332);
    const [pxPerSec, setPxPerSec] = useState(EDITOR_DEFAULT_PX_PER_SEC);
    const [selectedCaptionKey, setSelectedCaptionKey] = useState<string | null>(null);

    const safeDur = durationSec > 0 ? durationSec : 0;
    const ppsRef = useRef(pxPerSec);
    const lastTimeRef = useRef(initialTimeSec);
    const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
    const gestureRef = useRef<GestureState>({ mode: 'idle' });
    const suppressClickRef = useRef<boolean>(false);
    const suppressResetTimerRef = useRef<number | null>(null);
    const seekRafRef = useRef<number | null>(null);
    const pendingSeekRef = useRef<number | null>(null);
    const lastSeekSentTsRef = useRef<number>(0);
    const flingRafRef = useRef<number | null>(null);

    useEffect(() => {
      ppsRef.current = pxPerSec;
    }, [pxPerSec]);

    useEffect(() => {
      const el = viewportRef.current;
      if (!el) return;
      const update = () => {
        setViewportWidth(Math.max(120, Math.floor(el.clientWidth)));
      };
      update();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    const cancelFling = useCallback(() => {
      if (flingRafRef.current !== null) {
        window.cancelAnimationFrame(flingRafRef.current);
        flingRafRef.current = null;
      }
    }, []);

    useEffect(() => {
      return () => {
        cancelFling();
        if (seekRafRef.current !== null) {
          window.cancelAnimationFrame(seekRafRef.current);
          seekRafRef.current = null;
        }
        if (suppressResetTimerRef.current !== null) {
          window.clearTimeout(suppressResetTimerRef.current);
          suppressResetTimerRef.current = null;
        }
      };
    }, [cancelFling]);

    const halfVw = viewportWidth / 2;
    const totalContentW = useMemo(
      () => contentWidthPx(safeDur, pxPerSec, viewportWidth),
      [safeDur, pxPerSec, viewportWidth]
    );
    const trackBodyW = Math.max(1, safeDur * pxPerSec);

    const sceneBlocks = useMemo(() => buildSceneBlocks(spec, plan), [spec, plan]);
    const sceneSigs = useMemo(
      () => spec.scenes.map((s) => sceneSignature(s)),
      [spec.scenes]
    );
    const thumbSlotsByScene = useMemo(() => {
      const slots = thumbnailTimes(spec.scenes, 1.5, 24);
      const map = new Map<number, typeof slots>();
      for (const s of slots) {
        const list = map.get(s.sceneIndex);
        if (list) list.push(s);
        else map.set(s.sceneIndex, [s]);
      }
      return map;
    }, [spec.scenes]);
    const captionChips = useMemo(() => buildCaptionChips(spec), [spec]);
    const editMarks = useMemo(
      () => buildEditMarks(changeLog, safeDur),
      [changeLog, safeDur]
    );
    const ticks = useMemo(() => rulerTicks(safeDur, pxPerSec), [safeDur, pxPerSec]);

    const applyTransformForTime = useCallback(
      (t: number, activePps?: number) => {
        const clampedT =
          safeDur > 0 ? Math.max(0, Math.min(safeDur, Number.isFinite(t) ? t : 0)) : 0;
        lastTimeRef.current = clampedT;
        const pps = activePps ?? ppsRef.current;
        const scrollX = scrollLeftForTime(clampedT, pps, safeDur);
        if (contentRef.current) {
          contentRef.current.style.transform = `translate3d(${-scrollX}px, 0, 0)`;
        }
      },
      [safeDur]
    );

    useImperativeHandle(
      ref,
      () => ({
        updatePlayhead: (t: number) => {
          const mode = gestureRef.current.mode;
          if (mode === 'dragging' || mode === 'pinching' || flingRafRef.current !== null) {
            return;
          }
          applyTransformForTime(t);
        },
      }),
      [applyTransformForTime]
    );

    useEffect(() => {
      applyTransformForTime(lastTimeRef.current, pxPerSec);
    }, [applyTransformForTime, pxPerSec, viewportWidth]);

    const scheduleSeek = useCallback(
      (t: number, flush = false) => {
        pendingSeekRef.current = t;
        if (flush) {
          if (seekRafRef.current !== null) {
            window.cancelAnimationFrame(seekRafRef.current);
            seekRafRef.current = null;
          }
          lastSeekSentTsRef.current = performance.now();
          pendingSeekRef.current = null;
          onSeek(t);
          return;
        }

        if (seekRafRef.current !== null) return;
        const step = () => {
          seekRafRef.current = null;
          const next = pendingSeekRef.current;
          if (next === null) return;
          const now = performance.now();
          if (now - lastSeekSentTsRef.current >= SEEK_INTERVAL_MS) {
            lastSeekSentTsRef.current = now;
            pendingSeekRef.current = null;
            onSeek(next);
          } else {
            seekRafRef.current = window.requestAnimationFrame(step);
          }
        };
        seekRafRef.current = window.requestAnimationFrame(step);
      },
      [onSeek]
    );

    const startFling = useCallback(
      (scrollVelocityPxPerMs: number) => {
        cancelFling();
        const steps = flingSteps(
          scrollVelocityPxPerMs,
          EDITOR_FLING_FRICTION,
          EDITOR_FLING_FRAME_MS,
          EDITOR_FLING_MAX_MS
        );
        if (steps.length === 0 || safeDur <= 0) {
          scheduleSeek(lastTimeRef.current, true);
          onInteractingChange?.(false);
          return;
        }

        let idx = 0;
        let lastTs = performance.now();

        const stepLoop = (now: number) => {
          const dt = Math.max(1, now - lastTs);
          lastTs = now;
          // Advance step proportional to elapsed ~16ms frames cleanly
          const frameSpan = dt / EDITOR_FLING_FRAME_MS;
          const deltaPx = steps[idx] * Math.min(2, frameSpan);
          idx += 1;

          const curScroll = scrollLeftForTime(lastTimeRef.current, ppsRef.current, safeDur);
          const nextT = timeForScrollLeft(curScroll + deltaPx, ppsRef.current, safeDur);
          const atEdge = nextT <= 0 || nextT >= safeDur;
          applyTransformForTime(nextT);

          if (idx >= steps.length || atEdge) {
            flingRafRef.current = null;
            scheduleSeek(nextT, true);
            onInteractingChange?.(false);
            return;
          }

          scheduleSeek(nextT);
          flingRafRef.current = window.requestAnimationFrame(stepLoop);
        };

        flingRafRef.current = window.requestAnimationFrame(stepLoop);
      },
      [cancelFling, safeDur, applyTransformForTime, scheduleSeek, onInteractingChange]
    );

    const scheduleClearSuppressClick = useCallback((delayMs: number) => {
      if (suppressResetTimerRef.current !== null) {
        window.clearTimeout(suppressResetTimerRef.current);
      }
      suppressResetTimerRef.current = window.setTimeout(() => {
        suppressResetTimerRef.current = null;
        suppressClickRef.current = false;
      }, delayMs);
    }, []);

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      cancelFling();
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 2) {
        const pts = Array.from(pointersRef.current.values());
        suppressClickRef.current = true;
        onRequestPause();
        onInteractingChange?.(true);
        gestureRef.current = {
          mode: 'pinching',
          startDistance: pointerDistance(pts[0], pts[1]),
          startPxPerSec: ppsRef.current,
          focusTimeSec: lastTimeRef.current,
        };
        return;
      }

      if (pointersRef.current.size === 1) {
        const now = performance.now();
        gestureRef.current = {
          mode: 'pending',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startScrollLeft: scrollLeftForTime(lastTimeRef.current, ppsRef.current, safeDur),
          lastX: e.clientX,
          lastTs: now,
          velocityPxPerMs: 0,
        };
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const g = gestureRef.current;

      if (pointersRef.current.size >= 2 && g.mode === 'pinching') {
        const pts = Array.from(pointersRef.current.values());
        const dist = pointerDistance(pts[0], pts[1]);
        const nextPps = clampPxPerSecond(
          pinchZoomPxPerSecond(g.startPxPerSec, g.startDistance, dist)
        );
        if (Math.abs(nextPps - ppsRef.current) >= 0.5) {
          lastTimeRef.current = g.focusTimeSec;
          ppsRef.current = nextPps;
          setPxPerSec(nextPps);
          applyTransformForTime(g.focusTimeSec, nextPps);
        }
        return;
      }

      if (g.mode === 'pending' && g.pointerId === e.pointerId) {
        const dx = e.clientX - g.startX;
        const dy = e.clientY - g.startY;
        if (isHorizontalDrag(dx, dy, EDITOR_DRAG_THRESHOLD_PX)) {
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            // ignore unsupported pointer capture
          }
          suppressClickRef.current = true;
          onRequestPause();
          onInteractingChange?.(true);
          const now = performance.now();
          const dt = Math.max(1, now - g.lastTs);
          const instV = (e.clientX - g.lastX) / dt;
          gestureRef.current = {
            mode: 'dragging',
            pointerId: e.pointerId,
            startX: g.startX,
            startScrollLeft: g.startScrollLeft,
            lastX: e.clientX,
            lastTs: now,
            velocityPxPerMs: instV,
          };
          if (safeDur > 0) {
            const nextScrollLeft = g.startScrollLeft - dx;
            const nextT = timeForScrollLeft(nextScrollLeft, ppsRef.current, safeDur);
            applyTransformForTime(nextT);
            scheduleSeek(nextT);
          }
        }
        return;
      }

      if (g.mode === 'dragging' && g.pointerId === e.pointerId && safeDur > 0) {
        const now = performance.now();
        const dt = Math.max(1, now - g.lastTs);
        const instV = (e.clientX - g.lastX) / dt;
        g.velocityPxPerMs = g.velocityPxPerMs * 0.4 + instV * 0.6;
        g.lastX = e.clientX;
        g.lastTs = now;

        const dx = e.clientX - g.startX;
        const nextScrollLeft = g.startScrollLeft - dx;
        const nextT = timeForScrollLeft(nextScrollLeft, ppsRef.current, safeDur);
        applyTransformForTime(nextT);
        scheduleSeek(nextT);
      }
    };

    const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
      pointersRef.current.delete(e.pointerId);
      const g = gestureRef.current;

      if (g.mode === 'pinching' && pointersRef.current.size < 2) {
        gestureRef.current = { mode: 'idle' };
        onInteractingChange?.(false);
        scheduleClearSuppressClick(60);
        return;
      }

      if (g.mode === 'dragging' && g.pointerId === e.pointerId) {
        const stale = performance.now() - g.lastTs > 80;
        const scrollVel = stale ? 0 : -g.velocityPxPerMs;
        gestureRef.current = { mode: 'idle' };
        try {
          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
            e.currentTarget.releasePointerCapture?.(e.pointerId);
          }
        } catch {
          // ignore
        }
        scheduleClearSuppressClick(60);
        if (Math.abs(scrollVel) > EDITOR_FLING_MIN_VELOCITY) {
          startFling(scrollVel);
        } else {
          if (pendingSeekRef.current !== null) {
            scheduleSeek(pendingSeekRef.current, true);
          } else {
            scheduleSeek(lastTimeRef.current, true);
          }
          onInteractingChange?.(false);
        }
        return;
      }

      if (g.mode === 'pending' && g.pointerId === e.pointerId) {
        gestureRef.current = { mode: 'idle' };
      }
    };

    const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (suppressClickRef.current) {
        e.stopPropagation();
        e.preventDefault();
        scheduleClearSuppressClick(0);
        return;
      }
      if (target?.closest('[data-tl-playhead="true"]')) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      if (safeDur <= 0) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 0.5) return;
      cancelFling();
      onRequestPause();
      const curScroll = scrollLeftForTime(lastTimeRef.current, ppsRef.current, safeDur);
      const nextT = timeForScrollLeft(curScroll + delta, ppsRef.current, safeDur);
      applyTransformForTime(nextT);
      scheduleSeek(nextT);
    };

    const voiceOffsetPx = voiceOffsetSec * pxPerSec;
    const rulerH = compact ? COMPACT_RULER_H : NORMAL_RULER_H;
    const videoH = compact ? COMPACT_VIDEO_H : NORMAL_VIDEO_H;
    const captionsH = compact ? COMPACT_CAPTIONS_H : NORMAL_CAPTIONS_H;
    const voiceH = compact ? COMPACT_VOICE_H : NORMAL_VOICE_H;
    const trackGap = compact ? COMPACT_GAP : NORMAL_GAP;
    const trackPadY = compact ? COMPACT_PAD_Y : NORMAL_PAD_Y;

    return (
      <section
        aria-label="Editor timeline"
        className={`shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] select-none flex flex-col overflow-x-hidden ${
          compact ? 'h-[100px] overflow-y-hidden justify-center' : 'h-[164px] justify-center overflow-hidden'
        }`}
      >
        <div className="flex items-start w-full">
          {/* Fixed 28px icon gutter */}
          <div
            className="shrink-0 bg-[var(--jx-surface)] border-r border-[var(--jx-border)] flex flex-col items-center text-[var(--jx-text-3)]"
            style={{ width: `${GUTTER_W}px` }}
            aria-hidden="true"
          >
            <div style={{ height: `${rulerH}px` }} />
            <div
              className="flex flex-col"
              style={{ gap: `${trackGap}px`, paddingTop: `${trackPadY}px`, paddingBottom: `${trackPadY}px` }}
            >
              <div
                className="flex items-center justify-center"
                style={{ height: `${videoH}px` }}
              >
                <Film className="w-3.5 h-3.5" />
              </div>
              <div
                className="flex items-center justify-center"
                style={{ height: `${captionsH}px` }}
              >
                <Subtitles className="w-3.5 h-3.5" />
              </div>
              <div
                className="flex items-center justify-center"
                style={{ height: `${voiceH}px` }}
              >
                <Mic className="w-3.5 h-3.5" />
              </div>
            </div>
          </div>

          {/* Centered-playhead scrolling viewport */}
          <div
            ref={viewportRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onClickCapture={handleClickCapture}
            onWheel={handleWheel}
            className="relative flex-1 min-w-0 overflow-hidden touch-none cursor-grab active:cursor-grabbing"
          >
            <div
              ref={contentRef}
              className="relative will-change-transform"
              style={{
                width: `${totalContentW}px`,
                paddingLeft: `${halfVw}px`,
                paddingRight: `${halfVw}px`,
              }}
            >
              {/* Ruler (borderless, subtle ticks) */}
              <div
                className="relative"
                style={{ height: `${rulerH}px`, width: `${trackBodyW}px` }}
              >
                {ticks.map((tick) => {
                  const leftPx = tick.t * pxPerSec;
                  return (
                    <div
                      key={tick.t}
                      className="absolute bottom-0 flex flex-col items-start pointer-events-none"
                      style={{ left: `${leftPx}px` }}
                    >
                      {tick.isMajor && (
                        <span className="text-[10px] font-mono tabular-nums text-[var(--jx-text-3)] leading-none mb-0.5 -translate-x-1/2">
                          {tick.label}
                        </span>
                      )}
                      <span
                        className={
                          tick.isMajor
                            ? 'block w-px h-2 bg-[var(--jx-text-3)]/40'
                            : 'block w-px h-1 bg-[var(--jx-text-3)]/25'
                        }
                      />
                    </div>
                  );
                })}

                {editMarks.map((mark) => {
                  const leftPx = mark.t0 * pxPerSec;
                  return (
                    <button
                      key={mark.id}
                      type="button"
                      data-tl-button="true"
                      aria-label={mark.ariaLabel}
                      onClick={() => {
                        onRequestPause();
                        applyTransformForTime(mark.t0);
                        onSeek(mark.t0);
                        onMarkerClick?.(mark);
                      }}
                      style={{ left: `${leftPx}px` }}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center cursor-pointer z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-full"
                    >
                      <span className="block w-1.5 h-1.5 rounded-full bg-[#EF4444]" />
                    </button>
                  );
                })}
              </div>

              {/* Tracks stack */}
              <div
                className="flex flex-col"
                style={{
                  width: `${trackBodyW}px`,
                  gap: `${trackGap}px`,
                  paddingTop: `${trackPadY}px`,
                  paddingBottom: `${trackPadY}px`,
                }}
              >
                {/* Video track */}
                <div className="relative" style={{ height: `${videoH}px` }}>
                  {sceneBlocks.map((block) => {
                    const leftPx = block.start * pxPerSec;
                    const wPx = Math.max(20, block.dur * pxPerSec - 2);
                    const selected = block.index === selectedSceneIndex;
                    const sig = sceneSigs[block.index] ?? block.id;
                    const sceneSlots = thumbSlotsByScene.get(block.index) ?? [];

                    return (
                      <button
                        key={block.id}
                        type="button"
                        data-tl-button="true"
                        onClick={() => onSelectScene(block.index)}
                        style={{
                          left: `${leftPx}px`,
                          width: `${wPx}px`,
                          backgroundColor: block.bgHex,
                        }}
                        aria-label={`Scene ${block.number}: ${block.title}`}
                        aria-pressed={selected}
                        className={`absolute inset-y-0 rounded-[6px] text-left overflow-hidden jx-clip-ring ${
                          selected
                            ? 'border-[1.5px] border-[var(--jx-accent)] z-10'
                            : 'border border-white/10'
                        }`}
                      >
                        {/* Frame thumbnail strip */}
                        {thumbnailsEnabled &&
                          block.dur > 0 &&
                          sceneSlots.map((slot) => {
                            const cacheKey = `${sig}:${slot.t}`;
                            const imgUrl = thumbnails[cacheKey];
                            const tileLeftPct =
                              ((slot.windowStart - block.start) / block.dur) * 100;
                            const tileWidthPct =
                              ((slot.windowEnd - slot.windowStart) / block.dur) * 100;
                            return (
                              <span
                                key={cacheKey}
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-y-0 block transition-opacity duration-150"
                                style={{
                                  left: `${tileLeftPct}%`,
                                  width: `${tileWidthPct}%`,
                                  backgroundImage: imgUrl ? `url(${imgUrl})` : undefined,
                                  backgroundSize: 'cover',
                                  backgroundPosition: 'center',
                                  opacity: imgUrl ? 1 : 0,
                                }}
                              />
                            );
                          })}

                        {/* Subtle bottom scrim for readable badge (and title only when selected) */}
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-[18px] bg-black/45 px-1 flex items-center gap-1"
                        >
                          <span className="inline-flex items-center justify-center min-w-[14px] h-[14px] px-1 rounded-[3px] bg-black/65 text-[10px] font-semibold leading-none tabular-nums text-white shrink-0">
                            {block.number}
                          </span>
                          {selected && (
                            <span className="text-[10.5px] font-medium leading-none text-white truncate">
                              {block.title}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Captions track */}
                <div className="relative" style={{ height: `${captionsH}px` }}>
                  {captionChips.map((chip) => {
                    const key = `${chip.index}-${chip.t0}`;
                    const leftPx = chip.t0 * pxPerSec;
                    const wPx = Math.max(24, chip.dur * pxPerSec - 2);
                    const selected = selectedCaptionKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        data-tl-button="true"
                        onClick={() => {
                          setSelectedCaptionKey(key);
                          onSelectCaption?.(chip.index, chip.t0);
                        }}
                        aria-pressed={selected}
                        style={{
                          left: `${leftPx}px`,
                          width: `${wPx}px`,
                          backgroundColor: '#2B2214',
                          borderColor: selected
                            ? 'var(--jx-accent)'
                            : 'rgba(227,166,63,0.35)',
                        }}
                        className={`absolute inset-y-0 rounded-[6px] px-2 text-[10.5px] text-[#F3DDAE] truncate text-left flex items-center jx-clip-ring ${
                          selected ? 'border-[1.5px] z-10' : 'border'
                        }`}
                      >
                        {chip.text}
                      </button>
                    );
                  })}
                </div>

                {/* Voice track */}
                <div
                  className="relative rounded-[6px] overflow-hidden flex items-center"
                  style={{
                    height: `${voiceH}px`,
                    backgroundColor: '#0E2523',
                  }}
                >
                  {voicePeaks && voicePeaks.length > 0 ? (
                    <>
                      <div
                        className="relative w-full h-full flex items-center"
                        style={{
                          transform:
                            voiceOffsetPx !== 0
                              ? `translate3d(${voiceOffsetPx}px, 0, 0)`
                              : undefined,
                        }}
                      >
                        <WaveformCanvas
                          peaks={voicePeaks}
                          durationSec={safeDur}
                          heightClass="h-8"
                          color="#34D1BF"
                          transparent
                          thinBars
                        />
                        {(clampFadeSec(voiceFadeInSec) > 0 || clampFadeSec(voiceFadeOutSec) > 0) && (
                          <VoiceFadeOverlay
                            widthPx={
                              (voiceDurationSec && voiceDurationSec > 0 ? voiceDurationSec : safeDur) *
                              pxPerSec
                            }
                            heightPx={voiceH}
                            durationSec={
                              voiceDurationSec && voiceDurationSec > 0 ? voiceDurationSec : safeDur
                            }
                            fadeInSec={voiceFadeInSec}
                            fadeOutSec={voiceFadeOutSec}
                          />
                        )}
                      </div>
                      <span className="pointer-events-none absolute left-2 top-1 text-[10px] font-medium text-white/70 leading-none">
                        Voice
                      </span>
                    </>
                  ) : (
                    <span className="px-2.5 text-[11px] text-white/55">
                      No voice
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* White 2px playhead with 44px transparent hit zone */}
            <div
              data-tl-playhead="true"
              aria-hidden="true"
              className="pointer-events-auto absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-11 flex justify-center z-20 cursor-grab active:cursor-grabbing"
            >
              <div
                className="relative h-full w-[2px]"
                style={{ backgroundColor: 'rgba(255,255,255,0.94)' }}
              >
                <div
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-2.5 h-1.5 rounded-full"
                  style={{ backgroundColor: 'rgba(255,255,255,0.98)' }}
                />
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }
);
