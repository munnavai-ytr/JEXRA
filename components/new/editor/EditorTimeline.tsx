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
import { Blend, Columns2, Film, Mic, Subtitles } from 'lucide-react';
import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import { clampFadeSec, fadeGainAt } from '@/lib/engine/voice';
import type { ChangeLogEntry } from '@/lib/edit';
import { getClipTrimBounds } from '@/lib/editor/clipOps';
import {
  buildCaptionChips,
  buildClipBlocks,
  buildEditMarks,
  clampPxPerSecond,
  clipThumbSlices,
  computeReorderTargetIndex,
  contentWidthPx,
  EDITOR_DEFAULT_PX_PER_SEC,
  EDITOR_DRAG_THRESHOLD_PX,
  EDITOR_FLING_FRAME_MS,
  EDITOR_FLING_FRICTION,
  EDITOR_FLING_MAX_MS,
  EDITOR_FLING_MIN_VELOCITY,
  flingSteps,
  getSpecDurationSec,
  isHorizontalDrag,
  pinchZoomPxPerSecond,
  REORDER_CANCEL_MOVE_PX,
  REORDER_GAP_PX,
  REORDER_LONG_PRESS_MS,
  REORDER_SQUARE_PX,
  rulerTicks,
  sceneSignature,
  scrollLeftForTime,
  thumbnailTimes,
  timeForScrollLeft,
  type TimelineEditMark,
} from '@/lib/editor/timeline';
import { WaveformCanvas } from '@/components/new/WaveformCanvas';
import { readReducedMotionOrLowEnd } from './CaptionStyleSheet';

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
  selectedClipId?: string | null;
  initialTimeSec: number;
  thumbnails: Record<string, string>;
  thumbnailsEnabled: boolean;
  compact?: boolean;
  onSeek: (timeSec: number) => void;
  onRequestPause: () => void;
  onInteractingChange?: (interacting: boolean) => void;
  onSelectScene: (index: number) => void;
  onSelectClip?: (clipId: string, sceneIndex: number) => void;
  onClearSelectedClip?: () => void;
  onOpenTransition?: (clipId: string) => void;
  onSelectKeyframe?: (clipId: string, keyLocalT: number, outputT: number) => void;
  activeKeyframeLocalT?: number | null;
  onTrimClip?: (clipId: string, nextIn: number, nextOut: number) => boolean;
  onPreviewTrimEdge?: (sceneIndex: number, localSec: number) => void;
  onMoveClip?: (clipId: string, toIndex: number) => void;
  onSelectCaption?: (lineIndex: number, t0: number) => void;
  onMarkerClick?: (mark: TimelineEditMark) => void;
  disabled?: boolean;
}

function computeTrimHandleRects(
  leftPx: number,
  wPx: number
): { leftX: number; rightX: number; width: number } {
  const outer = 10;
  const inward = Math.min(34, Math.max(10, Math.floor(wPx / 2)));
  const width = outer + inward;
  return {
    leftX: leftPx - outer,
    rightX: leftPx + wPx - inward,
    width,
  };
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
    }
  | { mode: 'trimming' }
  | { mode: 'reordering' };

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
      selectedClipId = null,
      initialTimeSec,
      thumbnails,
      thumbnailsEnabled,
      compact = false,
      onSeek,
      onRequestPause,
      onInteractingChange,
      onSelectScene,
      onSelectClip,
      onClearSelectedClip,
      onOpenTransition,
      onSelectKeyframe,
      activeKeyframeLocalT = null,
      onTrimClip,
      onPreviewTrimEdge,
      onMoveClip,
      onSelectCaption,
      onMarkerClick,
      disabled = false,
    },
    ref
  ) {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const clipElMapRef = useRef<Map<string, HTMLButtonElement>>(new Map());
    const leftHandleElRef = useRef<HTMLButtonElement | null>(null);
    const rightHandleElRef = useRef<HTMLButtonElement | null>(null);
    const trimDurBadgeRef = useRef<HTMLSpanElement | null>(null);

    const [viewportWidth, setViewportWidth] = useState(332);
    const [pxPerSec, setPxPerSec] = useState(EDITOR_DEFAULT_PX_PER_SEC);
    const [selectedCaptionKey, setSelectedCaptionKey] = useState<string | null>(null);
    const [reorderState, setReorderState] = useState<{
      clipId: string;
      fromIndex: number;
      toIndex: number;
      pointerId: number;
      dragXInRow: number;
      scrollX: number;
    } | null>(null);
    const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
      readReducedMotionOrLowEnd()
    );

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

    const trimDragRef = useRef<{
      pointerId: number;
      clipId: string;
      sceneIndex: number;
      edge: 'left' | 'right';
      startX: number;
      startIn: number;
      startOut: number;
      minIn: number;
      maxOut: number;
      startLeftPx: number;
      startWidthPx: number;
      latestIn: number;
      latestOut: number;
      lastEdgePreviewTs: number;
    } | null>(null);
    const trimRafRef = useRef<number | null>(null);
    const pendingTrimEdgeRef = useRef<number | null>(null);

    const longPressTimerRef = useRef<number | null>(null);
    const longPressCandidateRef = useRef<{
      pointerId: number;
      clipId: string;
      fromIndex: number;
      startX: number;
      startY: number;
    } | null>(null);
    const reorderStateRef = useRef(reorderState);
    const reorderRowRef = useRef<HTMLDivElement | null>(null);
    const reorderPointerXRef = useRef<number>(0);
    const reorderAutoScrollRafRef = useRef<number | null>(null);
    const reorderStartOffsetRef = useRef<number>(0);
    const reorderClipCountRef = useRef<number>(0);

    useEffect(() => {
      reorderStateRef.current = reorderState;
    }, [reorderState]);

    useEffect(() => {
      if (typeof window === 'undefined') return;
      const sync = () => setReducedMotion(readReducedMotionOrLowEnd());
      sync();
      let mq: MediaQueryList | null = null;
      try {
        mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        mq.addEventListener?.('change', sync);
      } catch {
        mq = null;
      }
      return () => mq?.removeEventListener?.('change', sync);
    }, []);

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

    const cancelFling = useCallback(
      (notifyIdle = false) => {
        if (flingRafRef.current !== null) {
          window.cancelAnimationFrame(flingRafRef.current);
          flingRafRef.current = null;
          if (notifyIdle) {
            onInteractingChange?.(false);
          }
        }
      },
      [onInteractingChange]
    );

    const cancelLongPress = useCallback(() => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      longPressCandidateRef.current = null;
    }, []);

    const cancelReorderAutoScroll = useCallback(() => {
      if (reorderAutoScrollRafRef.current !== null) {
        window.cancelAnimationFrame(reorderAutoScrollRafRef.current);
        reorderAutoScrollRafRef.current = null;
      }
    }, []);

    useEffect(() => {
      return () => {
        cancelFling(false);
        cancelLongPress();
        cancelReorderAutoScroll();
        if (trimRafRef.current !== null) {
          window.cancelAnimationFrame(trimRafRef.current);
          trimRafRef.current = null;
        }
        if (seekRafRef.current !== null) {
          window.cancelAnimationFrame(seekRafRef.current);
          seekRafRef.current = null;
        }
        if (suppressResetTimerRef.current !== null) {
          window.clearTimeout(suppressResetTimerRef.current);
          suppressResetTimerRef.current = null;
        }
      };
    }, [cancelFling, cancelLongPress, cancelReorderAutoScroll]);

    const halfVw = viewportWidth / 2;
    const baseDur = useMemo(() => {
      const full = getSpecDurationSec(spec);
      return full > 0 ? Math.max(safeDur, full) : safeDur;
    }, [spec, safeDur]);
    const hasCutTail = baseDur > safeDur + 0.01;
    const totalContentW = useMemo(
      () => contentWidthPx(Math.max(safeDur, baseDur), pxPerSec, viewportWidth),
      [safeDur, baseDur, pxPerSec, viewportWidth]
    );
    const trackBodyW = Math.max(1, safeDur * pxPerSec);
    const fullTrackW = Math.max(trackBodyW, baseDur * pxPerSec);

    const clipBlocks = useMemo(() => buildClipBlocks(spec, plan), [spec, plan]);
    useEffect(() => {
      reorderClipCountRef.current = clipBlocks.length;
    }, [clipBlocks.length]);
    useEffect(() => {
      reorderClipCountRef.current = clipBlocks.length;
    }, [clipBlocks.length]);
    const sceneBaseStarts = useMemo(() => {
      const starts: number[] = [];
      let cursor = 0;
      for (const sc of spec.scenes) {
        starts.push(cursor);
        cursor += Number.isFinite(sc.dur) && sc.dur > 0 ? sc.dur : 0;
      }
      return starts;
    }, [spec.scenes]);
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

    const triggerVibrate = useCallback(() => {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(10);
        } catch {
          // Ignore unsupported vibration API
        }
      }
    }, []);

    const updateReorderFromPointer = useCallback((clientX: number, scrollOverride?: number) => {
      const cur = reorderStateRef.current;
      const vpEl = viewportRef.current;
      if (!cur || !vpEl) return;
      const rect = vpEl.getBoundingClientRect();
      const scrollX = scrollOverride ?? cur.scrollX;
      const relX = clientX - rect.left + scrollX;
      const dragXInRow = relX - reorderStartOffsetRef.current;
      const centerX = dragXInRow + REORDER_SQUARE_PX / 2;
      const toIndex = computeReorderTargetIndex(
        centerX,
        reorderClipCountRef.current,
        REORDER_SQUARE_PX,
        REORDER_GAP_PX
      );
      if (
        Math.abs(dragXInRow - cur.dragXInRow) > 0.25 ||
        toIndex !== cur.toIndex ||
        Math.abs(scrollX - cur.scrollX) > 0.25
      ) {
        const next = { ...cur, dragXInRow, toIndex, scrollX };
        reorderStateRef.current = next;
        setReorderState(next);
      }
    }, []);

    const ensureReorderAutoScroll = useCallback(() => {
      if (reorderAutoScrollRafRef.current !== null) return;
      const tick = () => {
        const cur = reorderStateRef.current;
        const vpEl = viewportRef.current;
        if (!cur || !vpEl) {
          reorderAutoScrollRafRef.current = null;
          return;
        }
        const rect = vpEl.getBoundingClientRect();
        const stride = REORDER_SQUARE_PX + REORDER_GAP_PX;
        const rowW = Math.max(0, reorderClipCountRef.current * stride - REORDER_GAP_PX + 24);
        const maxScroll = Math.max(0, rowW - rect.width);
        if (maxScroll > 0) {
          const edgeZone = 44;
          const px = reorderPointerXRef.current;
          let delta = 0;
          if (px < rect.left + edgeZone) {
            delta = -Math.max(2, ((rect.left + edgeZone - px) / edgeZone) * 8);
          } else if (px > rect.right - edgeZone) {
            delta = Math.max(2, ((px - (rect.right - edgeZone)) / edgeZone) * 8);
          }
          if (delta !== 0) {
            const nextScroll = Math.max(0, Math.min(maxScroll, cur.scrollX + delta));
            if (Math.abs(nextScroll - cur.scrollX) > 0.1) {
              updateReorderFromPointer(px, nextScroll);
            }
          }
        }
        reorderAutoScrollRafRef.current = window.requestAnimationFrame(tick);
      };
      reorderAutoScrollRafRef.current = window.requestAnimationFrame(tick);
    }, [updateReorderFromPointer]);

    const reorderPointerId = reorderState?.pointerId ?? null;

    useEffect(() => {
      if (reorderPointerId === null) return;
      const activePointerId = reorderPointerId;
      ensureReorderAutoScroll();

      const onWinMove = (e: PointerEvent) => {
        if (e.pointerId !== activePointerId) return;
        reorderPointerXRef.current = e.clientX;
        updateReorderFromPointer(e.clientX);
      };

      const finish = (e: PointerEvent, cancelled: boolean) => {
        if (e.pointerId !== activePointerId) return;
        cancelReorderAutoScroll();
        const cur = reorderStateRef.current;
        reorderStateRef.current = null;
        setReorderState(null);
        gestureRef.current = { mode: 'idle' };
        onInteractingChange?.(false);
        scheduleClearSuppressClick(80);
        if (!cancelled && cur && cur.toIndex !== cur.fromIndex) {
          onMoveClip?.(cur.clipId, cur.toIndex);
        }
      };

      const onWinUp = (e: PointerEvent) => finish(e, false);
      const onWinCancel = (e: PointerEvent) => finish(e, true);

      window.addEventListener('pointermove', onWinMove);
      window.addEventListener('pointerup', onWinUp);
      window.addEventListener('pointercancel', onWinCancel);
      return () => {
        cancelReorderAutoScroll();
        window.removeEventListener('pointermove', onWinMove);
        window.removeEventListener('pointerup', onWinUp);
        window.removeEventListener('pointercancel', onWinCancel);
      };
    }, [
      reorderPointerId,
      ensureReorderAutoScroll,
      cancelReorderAutoScroll,
      updateReorderFromPointer,
      onInteractingChange,
      scheduleClearSuppressClick,
      onMoveClip,
    ]);

    const applyTrimDomFrame = useCallback(() => {
      trimRafRef.current = null;
      const drag = trimDragRef.current;
      if (!drag) return;
      const clipEl = clipElMapRef.current.get(drag.clipId);
      const pps = ppsRef.current;
      const dur = Math.max(0.5, drag.latestOut - drag.latestIn);
      const wPx = Math.max(20, dur * pps - 2);
      const leftPx =
        drag.edge === 'left'
          ? drag.startLeftPx + (drag.latestIn - drag.startIn) * pps
          : drag.startLeftPx;

      if (clipEl) {
        clipEl.style.left = `${leftPx}px`;
        clipEl.style.width = `${wPx}px`;
      }
      const handleRects = computeTrimHandleRects(leftPx, wPx);
      if (leftHandleElRef.current) {
        leftHandleElRef.current.style.left = `${handleRects.leftX}px`;
        leftHandleElRef.current.style.width = `${handleRects.width}px`;
      }
      if (rightHandleElRef.current) {
        rightHandleElRef.current.style.left = `${handleRects.rightX}px`;
        rightHandleElRef.current.style.width = `${handleRects.width}px`;
      }
      if (trimDurBadgeRef.current) {
        trimDurBadgeRef.current.textContent = `${dur.toFixed(1)}s`;
        trimDurBadgeRef.current.style.left = `${leftPx + wPx / 2}px`;
        trimDurBadgeRef.current.style.opacity = '1';
      }

      const edgeLocal = pendingTrimEdgeRef.current;
      if (edgeLocal !== null) {
        const now = performance.now();
        if (now - drag.lastEdgePreviewTs >= SEEK_INTERVAL_MS) {
          drag.lastEdgePreviewTs = now;
          pendingTrimEdgeRef.current = null;
          onPreviewTrimEdge?.(drag.sceneIndex, edgeLocal);
        }
      }
    }, [onPreviewTrimEdge]);

    const handleTrimPointerDown = (
      e: React.PointerEvent<HTMLButtonElement>,
      block: (typeof clipBlocks)[number],
      edge: 'left' | 'right'
    ) => {
      if (disabled || reorderStateRef.current) return;
      const bounds = getClipTrimBounds(spec, block.id);
      if (!bounds) return;

      e.stopPropagation();
      e.preventDefault();
      cancelFling();
      cancelLongPress();
      onRequestPause();
      onInteractingChange?.(true);
      suppressClickRef.current = true;
      gestureRef.current = { mode: 'trimming' };

      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture
      }

      const pps = ppsRef.current;
      const startLeftPx = block.start * pps;
      const startWidthPx = Math.max(20, block.dur * pps - 2);

      trimDragRef.current = {
        pointerId: e.pointerId,
        clipId: block.id,
        sceneIndex: block.sceneIndex,
        edge,
        startX: e.clientX,
        startIn: bounds.curIn,
        startOut: bounds.curOut,
        minIn: bounds.minIn,
        maxOut: bounds.maxOut,
        startLeftPx,
        startWidthPx,
        latestIn: bounds.curIn,
        latestOut: bounds.curOut,
        lastEdgePreviewTs: 0,
      };
      pendingTrimEdgeRef.current = edge === 'left' ? bounds.curIn : bounds.curOut;
      if (trimDurBadgeRef.current) {
        trimDurBadgeRef.current.textContent = `${(bounds.curOut - bounds.curIn).toFixed(1)}s`;
        trimDurBadgeRef.current.style.left = `${startLeftPx + startWidthPx / 2}px`;
        trimDurBadgeRef.current.style.opacity = '1';
      }
    };

    const handleTrimPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
      const drag = trimDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();

      const dx = e.clientX - drag.startX;
      const dt = dx / Math.max(1, ppsRef.current);
      if (drag.edge === 'left') {
        const raw = drag.startIn + dt;
        const maxIn = Math.max(drag.minIn, drag.startOut - 0.5);
        drag.latestIn = Math.max(drag.minIn, Math.min(maxIn, raw));
        pendingTrimEdgeRef.current = drag.latestIn;
      } else {
        const raw = drag.startOut + dt;
        const minOut = Math.min(drag.maxOut, drag.startIn + 0.5);
        drag.latestOut = Math.max(minOut, Math.min(drag.maxOut, raw));
        pendingTrimEdgeRef.current = drag.latestOut;
      }

      if (trimRafRef.current === null) {
        trimRafRef.current = window.requestAnimationFrame(applyTrimDomFrame);
      }
    };

    const finishTrim = (
      e: React.PointerEvent<HTMLButtonElement>,
      cancelled: boolean
    ) => {
      const drag = trimDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();

      if (trimRafRef.current !== null) {
        window.cancelAnimationFrame(trimRafRef.current);
        trimRafRef.current = null;
      }
      pendingTrimEdgeRef.current = null;
      trimDragRef.current = null;

      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        }
      } catch {
        // Ignore unsupported pointer capture
      }

      // Restore inline DOM styles so React's committed values take over cleanly
      const clipEl = clipElMapRef.current.get(drag.clipId);
      if (clipEl) {
        clipEl.style.left = `${drag.startLeftPx}px`;
        clipEl.style.width = `${drag.startWidthPx}px`;
      }
      const restoreRects = computeTrimHandleRects(drag.startLeftPx, drag.startWidthPx);
      if (leftHandleElRef.current) {
        leftHandleElRef.current.style.left = `${restoreRects.leftX}px`;
        leftHandleElRef.current.style.width = `${restoreRects.width}px`;
      }
      if (rightHandleElRef.current) {
        rightHandleElRef.current.style.left = `${restoreRects.rightX}px`;
        rightHandleElRef.current.style.width = `${restoreRects.width}px`;
      }
      if (trimDurBadgeRef.current) {
        trimDurBadgeRef.current.style.opacity = '0';
      }

      gestureRef.current = { mode: 'idle' };
      onInteractingChange?.(false);
      scheduleClearSuppressClick(60);

      if (cancelled) {
        onSeek(lastTimeRef.current);
        return;
      }

      const applied = onTrimClip?.(drag.clipId, drag.latestIn, drag.latestOut) ?? false;
      if (!applied) {
        onSeek(lastTimeRef.current);
      }
    };

    const handleClipPointerDown = (
      e: React.PointerEvent<HTMLButtonElement>,
      block: (typeof clipBlocks)[number]
    ) => {
      if (disabled || reorderStateRef.current || trimDragRef.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelLongPress();

      const candidate = {
        pointerId: e.pointerId,
        clipId: block.id,
        fromIndex: block.clipIndex,
        startX: e.clientX,
        startY: e.clientY,
      };
      longPressCandidateRef.current = candidate;

      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        const c = longPressCandidateRef.current;
        if (!c || c.pointerId !== candidate.pointerId || trimDragRef.current) return;
        if (pointersRef.current.size > 1) return;

        longPressCandidateRef.current = null;
        cancelFling();
        onRequestPause();
        onInteractingChange?.(true);
        suppressClickRef.current = true;
        gestureRef.current = { mode: 'reordering' };
        triggerVibrate();

        const vpEl = viewportRef.current;
        const stride = REORDER_SQUARE_PX + REORDER_GAP_PX;
        const totalRowW = Math.max(
          0,
          reorderClipCountRef.current * stride - REORDER_GAP_PX + 24
        );
        const vpW = vpEl ? vpEl.getBoundingClientRect().width : 332;
        const maxScroll = Math.max(0, totalRowW - vpW);
        const desiredScroll = Math.max(
          0,
          Math.min(maxScroll, c.fromIndex * stride + REORDER_SQUARE_PX / 2 - vpW / 2)
        );
        const startSlotX = c.fromIndex * stride;
        const rectLeft = vpEl ? vpEl.getBoundingClientRect().left : 0;
        reorderStartOffsetRef.current =
          c.startX - rectLeft + desiredScroll - startSlotX;
        reorderPointerXRef.current = c.startX;

        const nextReorder = {
          clipId: c.clipId,
          fromIndex: c.fromIndex,
          toIndex: c.fromIndex,
          pointerId: c.pointerId,
          dragXInRow: startSlotX,
          scrollX: desiredScroll,
        };
        reorderStateRef.current = nextReorder;
        setReorderState(nextReorder);
      }, REORDER_LONG_PRESS_MS);
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (gestureRef.current.mode === 'trimming' || gestureRef.current.mode === 'reordering') {
        return;
      }
      cancelFling(true);
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 2) {
        cancelLongPress();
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
      if (gestureRef.current.mode === 'trimming' || gestureRef.current.mode === 'reordering') {
        return;
      }
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const lp = longPressCandidateRef.current;
      if (lp && lp.pointerId === e.pointerId) {
        if (Math.hypot(e.clientX - lp.startX, e.clientY - lp.startY) > REORDER_CANCEL_MOVE_PX) {
          cancelLongPress();
        }
      }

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
          cancelLongPress();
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
      const lp = longPressCandidateRef.current;
      if (lp && lp.pointerId === e.pointerId) {
        cancelLongPress();
      }
      const g = gestureRef.current;
      if (g.mode === 'trimming' || g.mode === 'reordering') return;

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
      if (suppressClickRef.current) {
        e.stopPropagation();
        e.preventDefault();
        scheduleClearSuppressClick(0);
      }
    };

    const handleEmptyTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
      if (suppressClickRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-tl-button="true"]')) {
        return;
      }
      setSelectedCaptionKey(null);
      onClearSelectedClip?.();
    };

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      if (safeDur <= 0) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 0.5) return;
      cancelFling(true);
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
            onClick={handleEmptyTimelineClick}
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
                className="relative flex flex-col"
                style={{
                  width: `${fullTrackW}px`,
                  gap: `${trackGap}px`,
                  paddingTop: `${trackPadY}px`,
                  paddingBottom: `${trackPadY}px`,
                }}
              >
                {/* Video track */}
                <div
                  className="relative"
                  style={{
                    height: `${reorderState ? REORDER_SQUARE_PX : videoH}px`,
                    width: `${trackBodyW}px`,
                  }}
                >
                  {!reorderState &&
                    clipBlocks.map((block) => {
                      const leftPx = block.start * pxPerSec;
                      const wPx = Math.max(20, block.dur * pxPerSec - 2);
                      const selected =
                        selectedClipId !== null
                          ? block.id === selectedClipId
                          : false;
                      const sceneActive =
                        selectedClipId === null && block.sceneIndex === selectedSceneIndex;
                      const sig = sceneSigs[block.sceneIndex] ?? block.sceneId;
                      const sceneSlots = thumbSlotsByScene.get(block.sceneIndex) ?? [];
                      const baseStart = sceneBaseStarts[block.sceneIndex] ?? 0;
                      const slices = clipThumbSlices(sceneSlots, baseStart, block.in, block.out);

                      return (
                        <button
                          key={block.id}
                          ref={(el) => {
                            if (el) clipElMapRef.current.set(block.id, el);
                            else clipElMapRef.current.delete(block.id);
                          }}
                          type="button"
                          data-tl-button="true"
                          onPointerDown={(e) => handleClipPointerDown(e, block)}
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerVibrate();
                            onSelectScene(block.sceneIndex);
                            onSelectClip?.(block.id, block.sceneIndex);
                          }}
                          style={{
                            left: `${leftPx}px`,
                            width: `${wPx}px`,
                            backgroundColor: block.bgHex,
                          }}
                          aria-label={`Scene ${block.number}: ${block.title}`}
                          aria-pressed={selected}
                          className={`absolute inset-y-0 rounded-[6px] text-left overflow-hidden jx-clip-ring ${
                            selected
                              ? 'border-[2px] border-[var(--jx-accent)] z-10'
                              : sceneActive
                                ? 'border-[1.5px] border-white/40'
                                : 'border border-white/10'
                          }`}
                        >
                          {/* Frame thumbnail strip sliced by scene-local clip range */}
                          {thumbnailsEnabled &&
                            block.dur > 0 &&
                            slices.map(({ slot, leftPct, widthPct }) => {
                              const cacheKey = `${sig}:${slot.t}`;
                              const imgUrl = thumbnails[cacheKey];
                              return (
                                <span
                                  key={`${block.id}:${cacheKey}`}
                                  aria-hidden="true"
                                  className="pointer-events-none absolute inset-y-0 block transition-opacity duration-150"
                                  style={{
                                    left: `${leftPct}%`,
                                    width: `${widthPct}%`,
                                    backgroundImage: imgUrl ? `url(${imgUrl})` : undefined,
                                    backgroundSize: 'cover',
                                    backgroundPosition: 'center',
                                    opacity: imgUrl ? 1 : 0,
                                  }}
                                />
                              );
                            })}

                          {/* Subtle bottom scrim for readable badge (original scene number) */}
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-[18px] bg-black/45 px-1 flex items-center gap-1"
                          >
                            <span className="inline-flex items-center justify-center min-w-[14px] h-[14px] px-1 rounded-[3px] bg-black/65 text-[10px] font-semibold leading-none tabular-nums text-white shrink-0">
                              {block.number}
                            </span>
                            {(selected || sceneActive) && (
                              <span className="text-[10.5px] font-medium leading-none text-white truncate">
                                {block.title}
                              </span>
                            )}
                          </span>
                        </button>
                      );
                    })}

                  {/* Selected clip trim handles (12px wide visual pill, 44px touch target) */}
                  {!reorderState &&
                    !disabled &&
                    (() => {
                      const sel = selectedClipId
                        ? clipBlocks.find((b) => b.id === selectedClipId)
                        : undefined;
                      if (!sel) return null;
                      const leftPx = sel.start * pxPerSec;
                      const wPx = Math.max(20, sel.dur * pxPerSec - 2);
                      const handleRects = computeTrimHandleRects(leftPx, wPx);
                      return (
                        <>
                          <button
                            ref={leftHandleElRef}
                            type="button"
                            data-tl-button="true"
                            data-tl-handle="left"
                            aria-label={`Trim start of Scene ${sel.number}`}
                            onPointerDown={(e) => handleTrimPointerDown(e, sel, 'left')}
                            onPointerMove={handleTrimPointerMove}
                            onPointerUp={(e) => finishTrim(e, false)}
                            onPointerCancel={(e) => finishTrim(e, true)}
                            style={{ left: `${handleRects.leftX}px`, width: `${handleRects.width}px` }}
                            className="absolute inset-y-0 min-h-[44px] flex items-center justify-start pl-[10px] z-30 touch-none cursor-ew-resize focus-visible:outline-none"
                          >
                            <span className="pointer-events-none w-3 shrink-0 h-full rounded-l-[6px] bg-[var(--jx-accent)] flex items-center justify-center">
                              <span className="w-[2px] h-4 rounded-full bg-[var(--jx-on-accent)]" />
                            </span>
                          </button>

                          <button
                            ref={rightHandleElRef}
                            type="button"
                            data-tl-button="true"
                            data-tl-handle="right"
                            aria-label={`Trim end of Scene ${sel.number}`}
                            onPointerDown={(e) => handleTrimPointerDown(e, sel, 'right')}
                            onPointerMove={handleTrimPointerMove}
                            onPointerUp={(e) => finishTrim(e, false)}
                            onPointerCancel={(e) => finishTrim(e, true)}
                            style={{ left: `${handleRects.rightX}px`, width: `${handleRects.width}px` }}
                            className="absolute inset-y-0 min-h-[44px] flex items-center justify-end pr-[10px] z-30 touch-none cursor-ew-resize focus-visible:outline-none"
                          >
                            <span className="pointer-events-none w-3 shrink-0 h-full rounded-r-[6px] bg-[var(--jx-accent)] flex items-center justify-center">
                              <span className="w-[2px] h-4 rounded-full bg-[var(--jx-on-accent)]" />
                            </span>
                          </button>

                          <span
                            ref={trimDurBadgeRef}
                            aria-hidden="true"
                            style={{
                              left: `${leftPx + wPx / 2}px`,
                              opacity: 0,
                            }}
                            className="pointer-events-none absolute -top-6 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[10px] font-mono font-bold tabular-nums leading-none whitespace-nowrap z-30"
                          >
                            {sel.dur.toFixed(1)}s
                          </span>
                        </>
                      );
                    })()}

                  {/* Small diamond keyframe markers on the selected clip */}
                  {!reorderState &&
                    (() => {
                      const sel = selectedClipId
                        ? clipBlocks.find((b) => b.id === selectedClipId)
                        : undefined;
                      if (!sel || !sel.keys || sel.keys.length === 0) return null;
                      return sel.keys
                        .filter((k) => k.t >= sel.in - 1e-4 && k.t <= sel.out + 1e-4)
                        .map((k, kIdx) => {
                          const outputT = Math.max(
                            sel.start,
                            Math.min(sel.end, sel.start + (k.t - sel.in))
                          );
                          const xPx = (k.t - sel.in) * pxPerSec;
                          const isActive =
                            activeKeyframeLocalT !== null &&
                            Math.abs(k.t - activeKeyframeLocalT) <= 0.1;
                          return (
                            <button
                              key={`kf-${sel.id}-${kIdx}-${k.t}`}
                              type="button"
                              data-tl-button="true"
                              aria-label={`Keyframe at ${outputT.toFixed(1)}s`}
                              aria-pressed={isActive}
                              onClick={(e) => {
                                e.stopPropagation();
                                triggerVibrate();
                                onSelectKeyframe?.(sel.id, k.t, outputT);
                              }}
                              style={{ left: `${sel.start * pxPerSec + xPx}px` }}
                              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center z-25 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                            >
                              <span
                                aria-hidden="true"
                                className={`block w-2.5 h-2.5 rotate-45 border transition-colors ${
                                  isActive
                                    ? 'bg-[var(--jx-accent)] border-white scale-110'
                                    : 'bg-white border-[var(--jx-accent)]'
                                }`}
                              />
                            </button>
                          );
                        });
                    })()}

                  {/* Junction transition buttons (24px visual square, 44px touch target) */}
                  {!reorderState &&
                    clipBlocks.map((block) => {
                      if (block.clipIndex === 0) return null;
                      const junctionLeftPx = block.start * pxPerSec - 1;
                      const trType = block.transition?.type ?? 'cut';
                      const hasTransition = trType !== 'cut';
                      return (
                        <button
                          key={`tr-${block.id}`}
                          type="button"
                          data-tl-button="true"
                          aria-label={`Transition before Scene ${block.number}: ${trType}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            triggerVibrate();
                            onOpenTransition?.(block.id);
                          }}
                          style={{ left: `${junctionLeftPx}px` }}
                          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-md"
                        >
                          <span
                            className={`w-6 h-6 rounded-[6px] bg-[var(--jx-surface)] flex items-center justify-center border ${
                              hasTransition
                                ? 'border-[var(--jx-accent)] text-[var(--jx-accent)]'
                                : 'border-white/30 text-[var(--jx-text-2)]'
                            }`}
                          >
                            {hasTransition ? (
                              <Blend className="w-3.5 h-3.5" strokeWidth={2} />
                            ) : (
                              <Columns2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                            )}
                          </span>
                        </button>
                      );
                    })}
                </div>

                {/* Captions track (full base length) */}
                <div
                  className="relative"
                  style={{ height: `${captionsH}px`, width: `${fullTrackW}px` }}
                >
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
                        onClick={(e) => {
                          e.stopPropagation();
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

                {/* Voice track (full base length) */}
                <div
                  className="relative rounded-[6px] overflow-hidden flex items-center"
                  style={{
                    height: `${voiceH}px`,
                    width: `${fullTrackW}px`,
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
                          durationSec={baseDur}
                          heightClass="h-8"
                          color="#34D1BF"
                          transparent
                          thinBars
                        />
                        {(clampFadeSec(voiceFadeInSec) > 0 || clampFadeSec(voiceFadeOutSec) > 0) && (
                          <VoiceFadeOverlay
                            widthPx={
                              (voiceDurationSec && voiceDurationSec > 0 ? voiceDurationSec : baseDur) *
                              pxPerSec
                            }
                            heightPx={voiceH}
                            durationSec={
                              voiceDurationSec && voiceDurationSec > 0 ? voiceDurationSec : baseDur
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

                {/* Dimmed post-end tail (35% visibility) + thin accent end line */}
                {hasCutTail && (
                  <>
                    <div
                      aria-hidden="true"
                      style={{
                        left: `${trackBodyW}px`,
                        width: `${Math.max(0, fullTrackW - trackBodyW)}px`,
                        opacity: 0.65,
                      }}
                      className="pointer-events-none absolute inset-y-0 bg-[var(--jx-surface)] z-10"
                    />
                    <div
                      aria-hidden="true"
                      style={{ left: `${trackBodyW}px` }}
                      className="pointer-events-none absolute inset-y-0 w-[1.5px] bg-[var(--jx-accent)] z-20"
                    >
                      <span className="absolute -top-0.5 left-1 text-[9px] font-medium leading-none uppercase tracking-wider text-[var(--jx-accent)] whitespace-nowrap">
                        end
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Reorder overlay: equal 56px squares, lifted held clip, captions/voice untouched */}
            {reorderState && (
              <div
                aria-label="Reorder clips"
                className="absolute inset-x-0 top-0 bottom-0 z-30 flex flex-col justify-start bg-[var(--jx-surface)]/95 overflow-hidden touch-none"
                style={{ paddingTop: `${rulerH + trackPadY}px` }}
              >
                <div
                  ref={reorderRowRef}
                  className="relative px-3"
                  style={{
                    height: `${REORDER_SQUARE_PX}px`,
                    transform: `translate3d(${-reorderState.scrollX}px, 0, 0)`,
                  }}
                >
                  {clipBlocks.map((block, idx) => {
                    const isDragged = block.id === reorderState.clipId;
                    const stride = REORDER_SQUARE_PX + REORDER_GAP_PX;
                    let visualIdx = idx;
                    if (!isDragged) {
                      if (reorderState.fromIndex < reorderState.toIndex) {
                        if (idx > reorderState.fromIndex && idx <= reorderState.toIndex) {
                          visualIdx = idx - 1;
                        }
                      } else if (reorderState.fromIndex > reorderState.toIndex) {
                        if (idx >= reorderState.toIndex && idx < reorderState.fromIndex) {
                          visualIdx = idx + 1;
                        }
                      }
                    }
                    const xPx = isDragged ? reorderState.dragXInRow : visualIdx * stride;
                    const sig = sceneSigs[block.sceneIndex] ?? block.sceneId;
                    const sceneSlots = thumbSlotsByScene.get(block.sceneIndex) ?? [];
                    const baseStart = sceneBaseStarts[block.sceneIndex] ?? 0;
                    const firstSlice = clipThumbSlices(
                      sceneSlots,
                      baseStart,
                      block.in,
                      block.out
                    )[0];
                    const imgUrl = firstSlice
                      ? thumbnails[`${sig}:${firstSlice.slot.t}`]
                      : undefined;

                    return (
                      <div
                        key={`reorder-${block.id}`}
                        style={{
                          width: `${REORDER_SQUARE_PX}px`,
                          height: `${REORDER_SQUARE_PX}px`,
                          backgroundColor: block.bgHex,
                          backgroundImage:
                            thumbnailsEnabled && imgUrl ? `url(${imgUrl})` : undefined,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                          transform: isDragged
                            ? reducedMotion
                              ? `translate3d(${xPx}px, -4px, 0)`
                              : `translate3d(${xPx}px, -6px, 0) scale(1.06)`
                            : `translate3d(${xPx}px, 0, 0)`,
                          transition:
                            isDragged || reducedMotion
                              ? 'none'
                              : 'transform 140ms cubic-bezier(0.22, 1, 0.36, 1)',
                        }}
                        className={`absolute left-3 top-0 rounded-[8px] overflow-hidden select-none ${
                          isDragged
                            ? 'border-2 border-[var(--jx-accent)] z-20 shadow-lg'
                            : 'border border-white/15 z-10'
                        }`}
                      >
                        <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-[4px] bg-black/75 text-[11px] font-semibold leading-none tabular-nums text-white absolute bottom-1 left-1">
                          {block.number}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <p className="px-3 pt-2 text-[11px] text-[var(--jx-text-2)] leading-none">
                  Drag left or right to reorder · Release to drop
                </p>
              </div>
            )}

            {/* White 2px playhead (pointer-events-none so taps underneath reach clips and chips) */}
            {!reorderState && (
              <div
                data-tl-playhead="true"
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-11 flex justify-center z-20"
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
            )}
          </div>
        </div>
      </section>
    );
  }
);
