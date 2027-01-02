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
import {
  formatSpeedBadge,
  getClipOutputDuration,
  getClipSourceDuration,
  isDefaultSpeed,
  type VideoSpec,
} from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import {
  clampFadeSec,
  voicePieceFadeGainAt,
  voicePieceFadeKeyTimes,
} from '@/lib/engine/voice';
import {
  getCaptionMoveBounds,
  getCaptionTrimBounds,
  groupCaptionLines,
  MIN_CAPTION_TRIM_SEC,
  moveCaptionLine,
  retimeCaptionLine,
  type ChangeLogEntry,
} from '@/lib/edit';
import { getClipTrimBounds } from '@/lib/editor/clipOps';
import {
  filterVoiceClipsByLane,
  getEffectiveVoiceClips,
  getVoiceClipLane,
  getVoiceClipMoveBounds,
  getVoiceClipTrimBounds,
  MIN_VOICE_CLIP_SEC,
  resolveVoiceFileDuration,
  type VoiceLane,
} from '@/lib/editor/voiceClipOps';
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
  selectedCaptionLine?: number | null;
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
  onSelectCaption?: (lineIndex: number, t0: number, t1: number) => void;
  onClearSelectedCaption?: () => void;
  onTrimCaption?: (lineIndex: number, nextT0: number, nextT1: number) => boolean;
  onMoveCaption?: (lineIndex: number, nextT0: number) => boolean;
  onPreviewCaptionSpec?: (overrideSpec: VideoSpec | null, atTimeSec?: number) => void;
  selectedVoiceClipId?: string | null;
  voiceMissing?: boolean;
  onVoiceMissingClick?: () => void;
  onSelectVoiceClip?: (voiceClipId: string) => void;
  onClearSelectedVoiceClip?: () => void;
  onTrimVoiceClip?: (voiceClipId: string, nextIn: number, nextOut: number) => boolean;
  onMoveVoiceClip?: (voiceClipId: string, nextAt: number, nextLane?: VoiceLane) => boolean;
  onMarkerClick?: (mark: TimelineEditMark) => void;
  disabled?: boolean;
}

function slicePeaksForRange(
  peaks: Float32Array | null,
  fileDurSec: number,
  inSec: number,
  outSec: number
): Float32Array | null {
  if (!peaks || peaks.length === 0) return null;
  if (!Number.isFinite(fileDurSec) || fileDurSec <= 0) return peaks;
  const startRatio = Math.max(0, Math.min(1, inSec / fileDurSec));
  const endRatio = Math.max(startRatio, Math.min(1, outSec / fileDurSec));
  const startIdx = Math.floor(startRatio * peaks.length);
  const endIdx = Math.min(peaks.length, Math.max(startIdx + 1, Math.ceil(endRatio * peaks.length)));
  return peaks.subarray(startIdx, endIdx);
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

interface SelectionTrimHandlesProps {
  leftPx: number;
  widthPx: number;
  leftRef: React.RefObject<HTMLButtonElement | null>;
  rightRef: React.RefObject<HTMLButtonElement | null>;
  leftDataAttr: Record<string, string>;
  rightDataAttr: Record<string, string>;
  leftAriaLabel: string;
  rightAriaLabel: string;
  onLeftPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onRightPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => void;
}

/**
 * Shared amber outer trim handles (14px wide, row height + 2px) with a
 * comfortable touch zone that extends at most 10px over a neighbour and
 * never bleeds vertically into another row.
 */
function SelectionTrimHandles({
  leftPx,
  widthPx,
  leftRef,
  rightRef,
  leftDataAttr,
  rightDataAttr,
  leftAriaLabel,
  rightAriaLabel,
  onLeftPointerDown,
  onRightPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: SelectionTrimHandlesProps) {
  const handleRects = computeTrimHandleRects(leftPx, widthPx);
  return (
    <>
      <button
        ref={leftRef}
        type="button"
        data-tl-button="true"
        {...leftDataAttr}
        aria-label={leftAriaLabel}
        onPointerDown={onLeftPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        style={{
          left: `${handleRects.leftX}px`,
          width: `${handleRects.width}px`,
          top: '-1px',
          bottom: '-1px',
        }}
        className="absolute z-30 touch-none cursor-ew-resize focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          style={{ left: '-4px', width: '14px', top: '0px', bottom: '0px' }}
          className="pointer-events-none absolute rounded-l-[6px] bg-[var(--jx-accent)] flex items-center justify-center shadow-sm"
        >
          <span className="w-[2px] h-3.5 rounded-full bg-[var(--jx-on-accent)]" />
        </span>
      </button>

      <button
        ref={rightRef}
        type="button"
        data-tl-button="true"
        {...rightDataAttr}
        aria-label={rightAriaLabel}
        onPointerDown={onRightPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        style={{
          left: `${handleRects.rightX}px`,
          width: `${handleRects.width}px`,
          top: '-1px',
          bottom: '-1px',
        }}
        className="absolute z-30 touch-none cursor-ew-resize focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          style={{ right: '-4px', width: '14px', top: '0px', bottom: '0px' }}
          className="pointer-events-none absolute rounded-r-[6px] bg-[var(--jx-accent)] flex items-center justify-center shadow-sm"
        >
          <span className="w-[2px] h-3.5 rounded-full bg-[var(--jx-on-accent)]" />
        </span>
      </button>
    </>
  );
}

function findBestSnapTime(
  edgeTimes: readonly number[],
  targets: readonly number[],
  pps: number,
  thresholdPx: number
): { deltaSec: number; snapTimeSec: number } | null {
  if (pps <= 0 || edgeTimes.length === 0 || targets.length === 0) return null;
  const maxDeltaSec = thresholdPx / pps;
  let bestAbs = maxDeltaSec + 1e-9;
  let bestDelta = 0;
  let bestTarget = 0;
  let found = false;

  for (let i = 0; i < edgeTimes.length; i += 1) {
    const edge = edgeTimes[i];
    for (let j = 0; j < targets.length; j += 1) {
      const target = targets[j];
      const delta = target - edge;
      const abs = Math.abs(delta);
      if (abs <= maxDeltaSec && abs < bestAbs) {
        bestAbs = abs;
        bestDelta = delta;
        bestTarget = target;
        found = true;
      }
    }
  }
  return found ? { deltaSec: bestDelta, snapTimeSec: bestTarget } : null;
}

const GUTTER_W = 28;
const NORMAL_RULER_H = 20;
const NORMAL_VIDEO_H = 52;
const NORMAL_VOICE_H = 34;
const NORMAL_CAPTIONS_H = 30;
const NORMAL_GAP = 7;
const NORMAL_PAD_Y = 8;
const COMPACT_RULER_H = 16;
const COMPACT_VIDEO_H = 30;
const COMPACT_VOICE_H = 22;
const COMPACT_CAPTIONS_H = 20;
const COMPACT_GAP = 5;
const COMPACT_PAD_Y = 4;
const SEEK_INTERVAL_MS = 33;
const PICKUP_LONG_PRESS_MS = 300;
const SNAP_THRESHOLD_PX = 8;
const AUTO_SCROLL_EDGE_PX = 36;
const SETTLE_TRANSITION_MS = 150;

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
  | { mode: 'reordering' }
  | { mode: 'caption_trimming' }
  | { mode: 'caption_moving' }
  | { mode: 'voice_trimming' }
  | { mode: 'voice_moving' };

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
  clipFadeInSec,
  clipFadeOutSec,
  trackFadeInSec = 0,
  trackFadeOutSec = 0,
  trackOffsetSec = 0,
  trackDurationSec,
}: {
  widthPx: number;
  heightPx: number;
  durationSec: number;
  clipFadeInSec?: number;
  clipFadeOutSec?: number;
  trackFadeInSec?: number;
  trackFadeOutSec?: number;
  trackOffsetSec?: number;
  trackDurationSec?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = Math.max(1, Math.round(widthPx));
    const h = Math.max(1, Math.round(heightPx));
    const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);

    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const effTrackDur = trackDurationSec ?? durationSec;
    const hasClipFade =
      (clipFadeInSec !== undefined && clampFadeSec(clipFadeInSec) > 0) ||
      (clipFadeOutSec !== undefined && clampFadeSec(clipFadeOutSec) > 0);
    const hasTrackFade =
      (clipFadeInSec === undefined && clampFadeSec(trackFadeInSec) > 0) ||
      (clipFadeOutSec === undefined && clampFadeSec(trackFadeOutSec) > 0);
    if ((!hasClipFade && !hasTrackFade) || durationSec <= 0) return;

    const padY = 2;
    const usableH = Math.max(4, h - padY * 2);

    const fadeParams = {
      durationSec,
      clipFadeInSec,
      clipFadeOutSec,
      trackFadeInSec,
      trackFadeOutSec,
      trackOffsetSec,
      trackDurationSec: effTrackDur,
    };
    const sorted = voicePieceFadeKeyTimes(fadeParams);
    const pts = sorted.map((t) => {
      const g = voicePieceFadeGainAt(t, fadeParams);
      return {
        x: (t / durationSec) * w,
        y: padY + (1 - g) * usableH,
      };
    });

    const hasAttenuation = pts.some((pt) => pt.y > padY + 0.2);
    if (!hasAttenuation) return;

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
  }, [
    widthPx,
    heightPx,
    durationSec,
    clipFadeInSec,
    clipFadeOutSec,
    trackFadeInSec,
    trackFadeOutSec,
    trackOffsetSec,
    trackDurationSec,
  ]);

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
      selectedCaptionLine,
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
      onClearSelectedCaption,
      onTrimCaption,
      onMoveCaption,
      onPreviewCaptionSpec,
      selectedVoiceClipId = null,
      voiceMissing = false,
      onVoiceMissingClick,
      onSelectVoiceClip,
      onClearSelectedVoiceClip,
      onTrimVoiceClip,
      onMoveVoiceClip,
      onMarkerClick,
      disabled = false,
    },
    ref
  ) {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const clipElMapRef = useRef<Map<string, HTMLButtonElement>>(new Map());
    const capChipElMapRef = useRef<Map<number, HTMLButtonElement>>(new Map());
    const voiceElMapRef = useRef<Map<string, HTMLButtonElement>>(new Map());
    const leftHandleElRef = useRef<HTMLButtonElement | null>(null);
    const rightHandleElRef = useRef<HTMLButtonElement | null>(null);
    const trimDurBadgeRef = useRef<HTMLSpanElement | null>(null);
    const capLeftHandleElRef = useRef<HTMLButtonElement | null>(null);
    const capRightHandleElRef = useRef<HTMLButtonElement | null>(null);
    const capTrimDurBadgeRef = useRef<HTMLSpanElement | null>(null);
    const capGhostElRef = useRef<HTMLDivElement | null>(null);
    const voiceLeftHandleElRef = useRef<HTMLButtonElement | null>(null);
    const voiceRightHandleElRef = useRef<HTMLButtonElement | null>(null);
    const voiceTrimDurBadgeRef = useRef<HTMLSpanElement | null>(null);
    const voiceGhostElRef = useRef<HTMLDivElement | null>(null);
    const voiceLane0RowRef = useRef<HTMLDivElement | null>(null);
    const voiceLane1RowRef = useRef<HTMLDivElement | null>(null);
    const snapGuideElRef = useRef<HTMLDivElement | null>(null);
    const dragAutoScrollRafRef = useRef<number | null>(null);
    const activeDragPointerXRef = useRef<number>(0);
    const settleTimersRef = useRef<number[]>([]);

    const [viewportWidth, setViewportWidth] = useState(332);
    const [pxPerSec, setPxPerSec] = useState(EDITOR_DEFAULT_PX_PER_SEC);
    const [internalSelectedCaptionLine, setInternalSelectedCaptionLine] = useState<number | null>(
      null
    );
    const activeCaptionLine =
      selectedCaptionLine !== undefined ? selectedCaptionLine : internalSelectedCaptionLine;
    const [movingCaptionState, setMovingCaptionState] = useState<{
      lineIndex: number;
      pointerId: number;
    } | null>(null);
    const [movingVoiceState, setMovingVoiceState] = useState<{
      voiceClipId: string;
      pointerId: number;
      startLane: VoiceLane;
    } | null>(null);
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
      speed: number;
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

    const capTrimDragRef = useRef<{
      pointerId: number;
      lineIndex: number;
      edge: 'left' | 'right';
      startX: number;
      startT0: number;
      startT1: number;
      minStart: number;
      maxStart: number;
      minEnd: number;
      maxEnd: number;
      startLeftPx: number;
      startWidthPx: number;
      latestT0: number;
      latestT1: number;
      lastPreviewTs: number;
    } | null>(null);
    const capTrimRafRef = useRef<number | null>(null);
    const pendingCapTrimPreviewRef = useRef<{ t0: number; t1: number; atTime: number } | null>(
      null
    );

    const capLongPressTimerRef = useRef<number | null>(null);
    const capLongPressCandidateRef = useRef<{
      pointerId: number;
      lineIndex: number;
      startX: number;
      startY: number;
      startT0: number;
      startT1: number;
      dur: number;
      minT0: number;
      maxT0: number;
    } | null>(null);
    const capMoveDragRef = useRef<{
      pointerId: number;
      lineIndex: number;
      startX: number;
      startScrollX: number;
      startT0: number;
      dur: number;
      minT0: number;
      maxT0: number;
      startLeftPx: number;
      widthPx: number;
      latestT0: number;
      lastPreviewTs: number;
    } | null>(null);
    const capMoveRafRef = useRef<number | null>(null);
    const pendingCapMovePreviewRef = useRef<{ t0: number; atTime: number } | null>(null);

    const voiceTrimDragRef = useRef<{
      pointerId: number;
      voiceClipId: string;
      edge: 'left' | 'right';
      speed: number;
      startX: number;
      startIn: number;
      startOut: number;
      startAt: number;
      minIn: number;
      maxOut: number;
      startLeftPx: number;
      startWidthPx: number;
      latestIn: number;
      latestOut: number;
    } | null>(null);
    const voiceTrimRafRef = useRef<number | null>(null);

    const voiceLongPressTimerRef = useRef<number | null>(null);
    const voiceLongPressCandidateRef = useRef<{
      pointerId: number;
      voiceClipId: string;
      startX: number;
      startY: number;
      startAt: number;
      dur: number;
      minAt: number;
      maxAt: number;
    } | null>(null);
    const voiceMoveDragRef = useRef<{
      pointerId: number;
      voiceClipId: string;
      startX: number;
      startY: number;
      startScrollX: number;
      startAt: number;
      startLane: VoiceLane;
      latestLane: VoiceLane;
      rowStridePx: number;
      maxSpan: number;
      dur: number;
      minAt: number;
      maxAt: number;
      startLeftPx: number;
      widthPx: number;
      latestAt: number;
    } | null>(null);
    const voiceMoveRafRef = useRef<number | null>(null);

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

    const cancelCapLongPress = useCallback(() => {
      if (capLongPressTimerRef.current !== null) {
        window.clearTimeout(capLongPressTimerRef.current);
        capLongPressTimerRef.current = null;
      }
      capLongPressCandidateRef.current = null;
    }, []);

    const cancelVoiceLongPress = useCallback(() => {
      if (voiceLongPressTimerRef.current !== null) {
        window.clearTimeout(voiceLongPressTimerRef.current);
        voiceLongPressTimerRef.current = null;
      }
      voiceLongPressCandidateRef.current = null;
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
        cancelCapLongPress();
        cancelVoiceLongPress();
        cancelReorderAutoScroll();
        if (trimRafRef.current !== null) {
          window.cancelAnimationFrame(trimRafRef.current);
          trimRafRef.current = null;
        }
        if (capTrimRafRef.current !== null) {
          window.cancelAnimationFrame(capTrimRafRef.current);
          capTrimRafRef.current = null;
        }
        if (capMoveRafRef.current !== null) {
          window.cancelAnimationFrame(capMoveRafRef.current);
          capMoveRafRef.current = null;
        }
        if (voiceTrimRafRef.current !== null) {
          window.cancelAnimationFrame(voiceTrimRafRef.current);
          voiceTrimRafRef.current = null;
        }
        if (voiceMoveRafRef.current !== null) {
          window.cancelAnimationFrame(voiceMoveRafRef.current);
          voiceMoveRafRef.current = null;
        }
        if (seekRafRef.current !== null) {
          window.cancelAnimationFrame(seekRafRef.current);
          seekRafRef.current = null;
        }
        if (suppressResetTimerRef.current !== null) {
          window.clearTimeout(suppressResetTimerRef.current);
          suppressResetTimerRef.current = null;
        }
        if (dragAutoScrollRafRef.current !== null) {
          window.cancelAnimationFrame(dragAutoScrollRafRef.current);
          dragAutoScrollRafRef.current = null;
        }
        for (const id of settleTimersRef.current) {
          window.clearTimeout(id);
        }
        settleTimersRef.current = [];
      };
    }, [cancelFling, cancelLongPress, cancelCapLongPress, cancelVoiceLongPress, cancelReorderAutoScroll]);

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
    const captionLines = useMemo(
      () => groupCaptionLines(spec.captions.words),
      [spec.captions.words]
    );
    const captionChips = useMemo(() => buildCaptionChips(spec), [spec]);
    const effectiveVoiceFileDur = useMemo(() => {
      const resolved = resolveVoiceFileDuration(spec, voiceDurationSec);
      return resolved > 0 ? resolved : baseDur;
    }, [spec, voiceDurationSec, baseDur]);
    const voicePieces = useMemo(
      () => getEffectiveVoiceClips(spec, effectiveVoiceFileDur),
      [spec, effectiveVoiceFileDur]
    );
    const voiceTrackSpan = useMemo(() => {
      let start = Infinity;
      let end = -Infinity;
      for (const piece of voicePieces) {
        const pieceDur = getClipOutputDuration(piece.in, piece.out, piece.speed);
        if (pieceDur <= 0) continue;
        if (piece.at < start) start = piece.at;
        if (piece.at + pieceDur > end) end = piece.at + pieceDur;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        return { startSec: 0, durationSec: effectiveVoiceFileDur };
      }
      return { startSec: start, durationSec: end - start };
    }, [voicePieces, effectiveVoiceFileDur]);
    const voiceLane0Pieces = useMemo(
      () => filterVoiceClipsByLane(voicePieces, 0),
      [voicePieces]
    );
    const voiceLane1Pieces = useMemo(
      () => filterVoiceClipsByLane(voicePieces, 1),
      [voicePieces]
    );
    const hasLane1Pieces = !voiceMissing && voiceLane1Pieces.length > 0;
    const showVoiceLane1 = !voiceMissing && (hasLane1Pieces || movingVoiceState !== null);
    const hasVoiceAttached = Boolean(spec.audio.voice);
    const allVoiceDeleted =
      hasVoiceAttached &&
      spec.edit?.voiceClips !== undefined &&
      spec.edit.voiceClips.length === 0;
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

    const showSnapGuide = useCallback((timeSec: number | null) => {
      const el = snapGuideElRef.current;
      if (!el) return;
      if (timeSec === null || !Number.isFinite(timeSec)) {
        el.style.opacity = '0';
        return;
      }
      el.style.transform = `translate3d(${timeSec * ppsRef.current}px, 0, 0)`;
      el.style.opacity = '1';
    }, []);

    const getSnapTargets = useCallback(
      (exclude?: { clipId?: string; captionIndex?: number; voiceClipId?: string }): number[] => {
        const targets: number[] = [lastTimeRef.current];
        for (const b of clipBlocks) {
          if (exclude?.clipId && b.id === exclude.clipId) continue;
          targets.push(b.start, b.end);
        }
        for (const c of captionChips) {
          if (exclude?.captionIndex !== undefined && c.index === exclude.captionIndex) continue;
          targets.push(c.t0, c.t1);
        }
        for (const v of voicePieces) {
          if (exclude?.voiceClipId && v.id === exclude.voiceClipId) continue;
          const s = v.at + voiceOffsetSec;
          targets.push(s, s + getClipOutputDuration(v.in, v.out, v.speed));
        }
        return targets;
      },
      [clipBlocks, captionChips, voicePieces, voiceOffsetSec]
    );

    const stopDragAutoScroll = useCallback(() => {
      if (dragAutoScrollRafRef.current !== null) {
        window.cancelAnimationFrame(dragAutoScrollRafRef.current);
        dragAutoScrollRafRef.current = null;
      }
    }, []);

    const ensureDragAutoScroll = useCallback(
      (onScrolled: () => void) => {
        if (dragAutoScrollRafRef.current !== null) return;
        const tick = () => {
          const vpEl = viewportRef.current;
          const active =
            capMoveDragRef.current !== null || voiceMoveDragRef.current !== null;
          if (!vpEl || !active || safeDur <= 0) {
            dragAutoScrollRafRef.current = null;
            return;
          }
          const rect = vpEl.getBoundingClientRect();
          const px = activeDragPointerXRef.current;
          let deltaPx = 0;
          if (px < rect.left + AUTO_SCROLL_EDGE_PX) {
            deltaPx = -Math.max(2, ((rect.left + AUTO_SCROLL_EDGE_PX - px) / AUTO_SCROLL_EDGE_PX) * 7);
          } else if (px > rect.right - AUTO_SCROLL_EDGE_PX) {
            deltaPx = Math.max(2, ((px - (rect.right - AUTO_SCROLL_EDGE_PX)) / AUTO_SCROLL_EDGE_PX) * 7);
          }
          if (deltaPx !== 0) {
            const pps = ppsRef.current;
            const curScroll = scrollLeftForTime(lastTimeRef.current, pps, safeDur);
            const nextT = timeForScrollLeft(curScroll + deltaPx, pps, safeDur);
            if (Math.abs(nextT - lastTimeRef.current) > 1e-4) {
              applyTransformForTime(nextT, pps);
              onScrolled();
            }
          }
          dragAutoScrollRafRef.current = window.requestAnimationFrame(tick);
        };
        dragAutoScrollRafRef.current = window.requestAnimationFrame(tick);
      },
      [safeDur, applyTransformForTime]
    );

    const triggerSettleAnim = useCallback(
      (el: HTMLElement | null, fromDx: number, fromDy: number) => {
        if (!el) return;
        if (reducedMotion) {
          el.style.transition = '';
          el.style.transform = '';
          return;
        }
        el.style.transition = 'none';
        el.style.transform = `translate3d(${fromDx}px, ${fromDy}px, 0)`;
        void el.offsetWidth;
        el.style.transition = `transform ${SETTLE_TRANSITION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        el.style.transform = 'translate3d(0px, 0px, 0)';
        const timerId = window.setTimeout(() => {
          settleTimersRef.current = settleTimersRef.current.filter((id) => id !== timerId);
          el.style.transition = '';
          el.style.transform = '';
        }, SETTLE_TRANSITION_MS + 20);
        settleTimersRef.current.push(timerId);
      },
      [reducedMotion]
    );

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
      const dur = getClipOutputDuration(drag.latestIn, drag.latestOut, drag.speed);
      const wPx = Math.max(20, dur * pps - 2);
      const leftPx =
        drag.edge === 'left'
          ? drag.startLeftPx +
            getClipOutputDuration(drag.startIn, drag.latestIn, drag.speed) *
              (drag.latestIn >= drag.startIn ? 1 : -1) *
              pps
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
        speed: bounds.speed,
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
        trimDurBadgeRef.current.textContent = `${getClipOutputDuration(bounds.curIn, bounds.curOut, bounds.speed).toFixed(1)}s`;
        trimDurBadgeRef.current.style.left = `${startLeftPx + startWidthPx / 2}px`;
        trimDurBadgeRef.current.style.opacity = '1';
      }
    };

    const handleTrimPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
      const drag = trimDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();

      const pps = Math.max(1, ppsRef.current);
      const dx = e.clientX - drag.startX;
      const dtOut = dx / pps;
      const dt = getClipSourceDuration(dtOut, drag.speed);
      const targets = getSnapTargets({ clipId: drag.clipId });
      const blockStart = drag.startLeftPx / pps;

      if (drag.edge === 'left') {
        const raw = drag.startIn + dt;
        const maxIn = Math.max(drag.minIn, drag.startOut - 0.5);
        let nextIn = Math.max(drag.minIn, Math.min(maxIn, raw));
        const edgeTime = blockStart + (nextIn - drag.startIn) / drag.speed;
        const snap = findBestSnapTime([edgeTime], targets, pps, SNAP_THRESHOLD_PX);
        if (snap) {
          const snapDeltaSrc = getClipSourceDuration(snap.deltaSec, drag.speed);
          const snappedIn = Math.max(drag.minIn, Math.min(maxIn, nextIn + snapDeltaSrc));
          if (Math.abs(snappedIn - (nextIn + snapDeltaSrc)) < 1e-3) {
            nextIn = snappedIn;
            showSnapGuide(snap.snapTimeSec);
          } else {
            showSnapGuide(null);
          }
        } else {
          showSnapGuide(null);
        }
        drag.latestIn = nextIn;
        pendingTrimEdgeRef.current = drag.latestIn;
      } else {
        const raw = drag.startOut + dt;
        const minOut = Math.min(drag.maxOut, drag.startIn + 0.5);
        let nextOut = Math.max(minOut, Math.min(drag.maxOut, raw));
        const edgeTime = blockStart + (nextOut - drag.startIn) / drag.speed;
        const snap = findBestSnapTime([edgeTime], targets, pps, SNAP_THRESHOLD_PX);
        if (snap) {
          const snapDeltaSrc = getClipSourceDuration(snap.deltaSec, drag.speed);
          const snappedOut = Math.max(minOut, Math.min(drag.maxOut, nextOut + snapDeltaSrc));
          if (Math.abs(snappedOut - (nextOut + snapDeltaSrc)) < 1e-3) {
            nextOut = snappedOut;
            showSnapGuide(snap.snapTimeSec);
          } else {
            showSnapGuide(null);
          }
        } else {
          showSnapGuide(null);
        }
        drag.latestOut = nextOut;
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
      showSnapGuide(null);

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

    const applyCapTrimDomFrame = useCallback(() => {
      capTrimRafRef.current = null;
      const drag = capTrimDragRef.current;
      if (!drag) return;
      const chipEl = capChipElMapRef.current.get(drag.lineIndex);
      const pps = ppsRef.current;
      const dur = Math.max(0.01, drag.latestT1 - drag.latestT0);
      const wPx = Math.max(24, dur * pps - 2);
      const leftPx =
        drag.edge === 'left'
          ? drag.startLeftPx + (drag.latestT0 - drag.startT0) * pps
          : drag.startLeftPx;

      if (chipEl) {
        chipEl.style.left = `${leftPx}px`;
        chipEl.style.width = `${wPx}px`;
      }
      const handleRects = computeTrimHandleRects(leftPx, wPx);
      if (capLeftHandleElRef.current) {
        capLeftHandleElRef.current.style.left = `${handleRects.leftX}px`;
        capLeftHandleElRef.current.style.width = `${handleRects.width}px`;
      }
      if (capRightHandleElRef.current) {
        capRightHandleElRef.current.style.left = `${handleRects.rightX}px`;
        capRightHandleElRef.current.style.width = `${handleRects.width}px`;
      }
      if (capTrimDurBadgeRef.current) {
        capTrimDurBadgeRef.current.textContent = `${dur.toFixed(1)}s`;
        capTrimDurBadgeRef.current.style.left = `${leftPx + wPx / 2}px`;
        capTrimDurBadgeRef.current.style.opacity = '1';
      }

      const previewReq = pendingCapTrimPreviewRef.current;
      if (previewReq && onPreviewCaptionSpec) {
        const now = performance.now();
        if (now - drag.lastPreviewTs >= SEEK_INTERVAL_MS) {
          drag.lastPreviewTs = now;
          pendingCapTrimPreviewRef.current = null;
          const res = retimeCaptionLine(
            spec.captions.words ?? [],
            drag.lineIndex,
            previewReq.t0,
            previewReq.t1,
            baseDur,
            { minDurSec: MIN_CAPTION_TRIM_SEC }
          );
          if (res.ok) {
            onPreviewCaptionSpec(
              {
                ...spec,
                captions: {
                  ...spec.captions,
                  words: res.words,
                },
              },
              previewReq.atTime
            );
          }
        }
      }
    }, [baseDur, onPreviewCaptionSpec, spec]);

    const handleCaptionTrimPointerDown = (
      e: React.PointerEvent<HTMLButtonElement>,
      chip: (typeof captionChips)[number],
      edge: 'left' | 'right'
    ) => {
      if (disabled || reorderStateRef.current || capMoveDragRef.current) return;
      const bounds = getCaptionTrimBounds(captionLines, chip.index, baseDur, MIN_CAPTION_TRIM_SEC);
      if (!bounds) return;

      e.stopPropagation();
      e.preventDefault();
      cancelFling();
      cancelLongPress();
      cancelCapLongPress();
      onRequestPause();
      onInteractingChange?.(true);
      suppressClickRef.current = true;
      gestureRef.current = { mode: 'caption_trimming' };

      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture
      }

      const pps = ppsRef.current;
      const startLeftPx = chip.t0 * pps;
      const startWidthPx = Math.max(24, chip.dur * pps - 2);

      capTrimDragRef.current = {
        pointerId: e.pointerId,
        lineIndex: chip.index,
        edge,
        startX: e.clientX,
        startT0: chip.t0,
        startT1: chip.t1,
        minStart: bounds.minStart,
        maxStart: bounds.maxStart,
        minEnd: bounds.minEnd,
        maxEnd: bounds.maxEnd,
        startLeftPx,
        startWidthPx,
        latestT0: chip.t0,
        latestT1: chip.t1,
        lastPreviewTs: 0,
      };
      const edgeT =
        edge === 'left'
          ? chip.t0 + Math.min(0.02, chip.dur * 0.2)
          : Math.max(chip.t0, chip.t1 - Math.min(0.02, chip.dur * 0.2));
      pendingCapTrimPreviewRef.current = {
        t0: chip.t0,
        t1: chip.t1,
        atTime: edgeT,
      };
      if (capTrimDurBadgeRef.current) {
        capTrimDurBadgeRef.current.textContent = `${(chip.t1 - chip.t0).toFixed(1)}s`;
        capTrimDurBadgeRef.current.style.left = `${startLeftPx + startWidthPx / 2}px`;
        capTrimDurBadgeRef.current.style.opacity = '1';
      }
      onPreviewCaptionSpec?.(spec, edgeT);
    };

    const handleCaptionTrimPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
      const drag = capTrimDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();

      const pps = Math.max(1, ppsRef.current);
      const dx = e.clientX - drag.startX;
      const dt = dx / pps;
      const targets = getSnapTargets({ captionIndex: drag.lineIndex });

      if (drag.edge === 'left') {
        const raw = drag.startT0 + dt;
        let nextT0 = Math.max(drag.minStart, Math.min(drag.maxStart, raw));
        const snap = findBestSnapTime([nextT0], targets, pps, SNAP_THRESHOLD_PX);
        if (snap) {
          const snapped = Math.max(drag.minStart, Math.min(drag.maxStart, nextT0 + snap.deltaSec));
          if (Math.abs(snapped - (nextT0 + snap.deltaSec)) < 1e-3) {
            nextT0 = snapped;
            showSnapGuide(snap.snapTimeSec);
          } else {
            showSnapGuide(null);
          }
        } else {
          showSnapGuide(null);
        }
        drag.latestT0 = nextT0;
        pendingCapTrimPreviewRef.current = {
          t0: drag.latestT0,
          t1: drag.latestT1,
          atTime: Math.min(
            Math.max(drag.latestT0, drag.latestT1 - 0.02),
            drag.latestT0 + 0.02
          ),
        };
      } else {
        const raw = drag.startT1 + dt;
        let nextT1 = Math.max(drag.minEnd, Math.min(drag.maxEnd, raw));
        const snap = findBestSnapTime([nextT1], targets, pps, SNAP_THRESHOLD_PX);
        if (snap) {
          const snapped = Math.max(drag.minEnd, Math.min(drag.maxEnd, nextT1 + snap.deltaSec));
          if (Math.abs(snapped - (nextT1 + snap.deltaSec)) < 1e-3) {
            nextT1 = snapped;
            showSnapGuide(snap.snapTimeSec);
          } else {
            showSnapGuide(null);
          }
        } else {
          showSnapGuide(null);
        }
        drag.latestT1 = nextT1;
        pendingCapTrimPreviewRef.current = {
          t0: drag.latestT0,
          t1: drag.latestT1,
          atTime: Math.max(drag.latestT0, drag.latestT1 - 0.02),
        };
      }

      if (capTrimRafRef.current === null) {
        capTrimRafRef.current = window.requestAnimationFrame(applyCapTrimDomFrame);
      }
    };

    const finishCaptionTrim = (
      e: React.PointerEvent<HTMLButtonElement>,
      cancelled: boolean
    ) => {
      const drag = capTrimDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();

      if (capTrimRafRef.current !== null) {
        window.cancelAnimationFrame(capTrimRafRef.current);
        capTrimRafRef.current = null;
      }
      pendingCapTrimPreviewRef.current = null;
      capTrimDragRef.current = null;
      showSnapGuide(null);

      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        }
      } catch {
        // Ignore unsupported pointer capture
      }

      const chipEl = capChipElMapRef.current.get(drag.lineIndex);
      if (chipEl) {
        chipEl.style.left = `${drag.startLeftPx}px`;
        chipEl.style.width = `${drag.startWidthPx}px`;
      }
      const restoreRects = computeTrimHandleRects(drag.startLeftPx, drag.startWidthPx);
      if (capLeftHandleElRef.current) {
        capLeftHandleElRef.current.style.left = `${restoreRects.leftX}px`;
        capLeftHandleElRef.current.style.width = `${restoreRects.width}px`;
      }
      if (capRightHandleElRef.current) {
        capRightHandleElRef.current.style.left = `${restoreRects.rightX}px`;
        capRightHandleElRef.current.style.width = `${restoreRects.width}px`;
      }
      if (capTrimDurBadgeRef.current) {
        capTrimDurBadgeRef.current.style.opacity = '0';
      }

      gestureRef.current = { mode: 'idle' };
      onInteractingChange?.(false);
      scheduleClearSuppressClick(60);

      if (cancelled) {
        onPreviewCaptionSpec?.(null, lastTimeRef.current);
        return;
      }

      const changed =
        Math.abs(drag.latestT0 - drag.startT0) >= 0.005 ||
        Math.abs(drag.latestT1 - drag.startT1) >= 0.005;
      if (!changed) {
        onPreviewCaptionSpec?.(null, lastTimeRef.current);
        return;
      }

      const applied = onTrimCaption?.(drag.lineIndex, drag.latestT0, drag.latestT1) ?? false;
      if (!applied) {
        onPreviewCaptionSpec?.(null, lastTimeRef.current);
      }
    };

    const applyCapMoveDomFrame = useCallback(() => {
      capMoveRafRef.current = null;
      const drag = capMoveDragRef.current;
      if (!drag) return;
      const chipEl = capChipElMapRef.current.get(drag.lineIndex);
      const pps = ppsRef.current;
      const dxPx = (drag.latestT0 - drag.startT0) * pps;
      const liftY = reducedMotion ? -2 : -4;

      if (chipEl) {
        chipEl.style.transform = `translate3d(${dxPx}px, ${liftY}px, 0)`;
      }
      if (capTrimDurBadgeRef.current) {
        capTrimDurBadgeRef.current.textContent = `${drag.latestT0.toFixed(1)}s`;
        capTrimDurBadgeRef.current.style.left = `${drag.startLeftPx + dxPx + drag.widthPx / 2}px`;
        capTrimDurBadgeRef.current.style.opacity = '1';
      }

      const previewReq = pendingCapMovePreviewRef.current;
      if (previewReq && onPreviewCaptionSpec) {
        const now = performance.now();
        if (now - drag.lastPreviewTs >= SEEK_INTERVAL_MS) {
          drag.lastPreviewTs = now;
          pendingCapMovePreviewRef.current = null;
          const res = moveCaptionLine(
            spec.captions.words ?? [],
            drag.lineIndex,
            previewReq.t0,
            baseDur
          );
          if (res.ok) {
            onPreviewCaptionSpec(
              {
                ...spec,
                captions: {
                  ...spec.captions,
                  words: res.words,
                },
              },
              previewReq.atTime
            );
          }
        }
      }
    }, [baseDur, onPreviewCaptionSpec, reducedMotion, spec]);

    const movingCaptionPointerId = movingCaptionState?.pointerId ?? null;
    useEffect(() => {
      if (movingCaptionPointerId === null) return;
      const activePointerId = movingCaptionPointerId;

      const updateCapMove = (clientX: number) => {
        const drag = capMoveDragRef.current;
        if (!drag) return;
        const pps = Math.max(1, ppsRef.current);
        const curScrollX = scrollLeftForTime(lastTimeRef.current, pps, safeDur);
        const dx = clientX - drag.startX + (curScrollX - drag.startScrollX);
        const rawT0 = drag.startT0 + dx / pps;
        let nextT0 = Math.max(drag.minT0, Math.min(drag.maxT0, rawT0));

        const targets = getSnapTargets({ captionIndex: drag.lineIndex });
        const snap = findBestSnapTime(
          [nextT0, nextT0 + drag.dur],
          targets,
          pps,
          SNAP_THRESHOLD_PX
        );
        if (snap) {
          const snapped = Math.max(drag.minT0, Math.min(drag.maxT0, nextT0 + snap.deltaSec));
          if (Math.abs(snapped - (nextT0 + snap.deltaSec)) < 1e-3) {
            nextT0 = snapped;
            showSnapGuide(snap.snapTimeSec);
          } else {
            showSnapGuide(null);
          }
        } else {
          showSnapGuide(null);
        }

        drag.latestT0 = nextT0;
        pendingCapMovePreviewRef.current = {
          t0: drag.latestT0,
          atTime: drag.latestT0 + Math.min(0.1, drag.dur * 0.5),
        };
        if (capMoveRafRef.current === null) {
          capMoveRafRef.current = window.requestAnimationFrame(applyCapMoveDomFrame);
        }
      };

      const onWinMove = (e: PointerEvent) => {
        if (e.pointerId !== activePointerId) return;
        activeDragPointerXRef.current = e.clientX;
        updateCapMove(e.clientX);
      };

      ensureDragAutoScroll(() => {
        updateCapMove(activeDragPointerXRef.current);
      });

      const finish = (e: PointerEvent, cancelled: boolean) => {
        if (e.pointerId !== activePointerId) return;
        stopDragAutoScroll();
        const drag = capMoveDragRef.current;
        if (capMoveRafRef.current !== null) {
          window.cancelAnimationFrame(capMoveRafRef.current);
          capMoveRafRef.current = null;
        }
        pendingCapMovePreviewRef.current = null;
        capMoveDragRef.current = null;
        showSnapGuide(null);
        if (capGhostElRef.current) {
          capGhostElRef.current.style.opacity = '0';
        }
        if (capTrimDurBadgeRef.current) {
          capTrimDurBadgeRef.current.style.opacity = '0';
        }
        setMovingCaptionState(null);
        gestureRef.current = { mode: 'idle' };
        onInteractingChange?.(false);
        scheduleClearSuppressClick(80);

        const liftY = reducedMotion ? -2 : -4;
        if (cancelled || !drag) {
          if (drag) {
            const chipEl = capChipElMapRef.current.get(drag.lineIndex);
            triggerSettleAnim(chipEl ?? null, (drag.latestT0 - drag.startT0) * ppsRef.current, liftY);
          }
          onPreviewCaptionSpec?.(null, lastTimeRef.current);
          return;
        }

        const chipEl = capChipElMapRef.current.get(drag.lineIndex);
        if (Math.abs(drag.latestT0 - drag.startT0) < 0.005) {
          triggerSettleAnim(chipEl ?? null, (drag.latestT0 - drag.startT0) * ppsRef.current, liftY);
          onPreviewCaptionSpec?.(null, lastTimeRef.current);
          return;
        }

        const applied = onMoveCaption?.(drag.lineIndex, drag.latestT0) ?? false;
        if (applied) {
          triggerSettleAnim(chipEl ?? null, 0, liftY);
        } else {
          triggerSettleAnim(chipEl ?? null, (drag.latestT0 - drag.startT0) * ppsRef.current, liftY);
          onPreviewCaptionSpec?.(null, lastTimeRef.current);
        }
      };

      const onWinUp = (e: PointerEvent) => finish(e, false);
      const onWinCancel = (e: PointerEvent) => finish(e, true);

      window.addEventListener('pointermove', onWinMove);
      window.addEventListener('pointerup', onWinUp);
      window.addEventListener('pointercancel', onWinCancel);
      return () => {
        stopDragAutoScroll();
        window.removeEventListener('pointermove', onWinMove);
        window.removeEventListener('pointerup', onWinUp);
        window.removeEventListener('pointercancel', onWinCancel);
      };
    }, [
      movingCaptionPointerId,
      applyCapMoveDomFrame,
      ensureDragAutoScroll,
      getSnapTargets,
      onInteractingChange,
      onMoveCaption,
      onPreviewCaptionSpec,
      reducedMotion,
      safeDur,
      scheduleClearSuppressClick,
      showSnapGuide,
      stopDragAutoScroll,
      triggerSettleAnim,
    ]);

    const applyVoiceTrimDomFrame = useCallback(() => {
      voiceTrimRafRef.current = null;
      const drag = voiceTrimDragRef.current;
      if (!drag) return;
      const el = voiceElMapRef.current.get(drag.voiceClipId);
      const pps = ppsRef.current;
      const dur = getClipOutputDuration(drag.latestIn, drag.latestOut, drag.speed);
      const wPx = Math.max(16, dur * pps - 1);
      const leftPx =
        drag.edge === 'left'
          ? drag.startLeftPx +
            getClipOutputDuration(drag.startIn, drag.latestIn, drag.speed) *
              (drag.latestIn >= drag.startIn ? 1 : -1) *
              pps
          : drag.startLeftPx;

      if (el) {
        el.style.left = `${leftPx}px`;
        el.style.width = `${wPx}px`;
      }
      const handleRects = computeTrimHandleRects(leftPx, wPx);
      if (voiceLeftHandleElRef.current) {
        voiceLeftHandleElRef.current.style.left = `${handleRects.leftX}px`;
        voiceLeftHandleElRef.current.style.width = `${handleRects.width}px`;
      }
      if (voiceRightHandleElRef.current) {
        voiceRightHandleElRef.current.style.left = `${handleRects.rightX}px`;
        voiceRightHandleElRef.current.style.width = `${handleRects.width}px`;
      }
      if (voiceTrimDurBadgeRef.current) {
        voiceTrimDurBadgeRef.current.textContent = `${dur.toFixed(1)}s`;
        voiceTrimDurBadgeRef.current.style.left = `${leftPx + wPx / 2}px`;
        voiceTrimDurBadgeRef.current.style.opacity = '1';
      }
    }, []);

    const handleVoiceTrimPointerDown = (
      e: React.PointerEvent<HTMLButtonElement>,
      piece: (typeof voicePieces)[number],
      edge: 'left' | 'right'
    ) => {
      if (
        disabled ||
        reorderStateRef.current ||
        trimDragRef.current ||
        capTrimDragRef.current ||
        capMoveDragRef.current ||
        voiceMoveDragRef.current
      ) {
        return;
      }
      const bounds = getVoiceClipTrimBounds(spec, piece.id, effectiveVoiceFileDur);
      if (!bounds) return;

      e.stopPropagation();
      e.preventDefault();
      cancelFling();
      cancelLongPress();
      cancelCapLongPress();
      cancelVoiceLongPress();
      onRequestPause();
      onInteractingChange?.(true);
      suppressClickRef.current = true;
      gestureRef.current = { mode: 'voice_trimming' };

      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore unsupported pointer capture
      }

      const pps = ppsRef.current;
      const startLeftPx = (piece.at + voiceOffsetSec) * pps;
      const startWidthPx = Math.max(16, getClipOutputDuration(piece.in, piece.out, piece.speed) * pps - 1);

      voiceTrimDragRef.current = {
        pointerId: e.pointerId,
        voiceClipId: piece.id,
        edge,
        speed: bounds.speed,
        startX: e.clientX,
        startIn: bounds.curIn,
        startOut: bounds.curOut,
        startAt: bounds.curAt,
        minIn: bounds.minIn,
        maxOut: bounds.maxOut,
        startLeftPx,
        startWidthPx,
        latestIn: bounds.curIn,
        latestOut: bounds.curOut,
      };
      if (voiceTrimDurBadgeRef.current) {
        voiceTrimDurBadgeRef.current.textContent = `${bounds.dur.toFixed(1)}s`;
        voiceTrimDurBadgeRef.current.style.left = `${startLeftPx + startWidthPx / 2}px`;
        voiceTrimDurBadgeRef.current.style.opacity = '1';
      }
    };

    const handleVoiceTrimPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
      const drag = voiceTrimDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();

      const pps = Math.max(1, ppsRef.current);
      const dx = e.clientX - drag.startX;
      const dtOut = dx / pps;
      const dt = getClipSourceDuration(dtOut, drag.speed);
      const targets = getSnapTargets({ voiceClipId: drag.voiceClipId });

      if (drag.edge === 'left') {
        const raw = drag.startIn + dt;
        const maxIn = Math.max(drag.minIn, drag.startOut - MIN_VOICE_CLIP_SEC);
        let nextIn = Math.max(drag.minIn, Math.min(maxIn, raw));
        const edgeTime = drag.startAt + voiceOffsetSec + (nextIn - drag.startIn) / drag.speed;
        const snap = findBestSnapTime([edgeTime], targets, pps, SNAP_THRESHOLD_PX);
        if (snap) {
          const snapDeltaSrc = getClipSourceDuration(snap.deltaSec, drag.speed);
          const snappedIn = Math.max(drag.minIn, Math.min(maxIn, nextIn + snapDeltaSrc));
          if (Math.abs(snappedIn - (nextIn + snapDeltaSrc)) < 1e-3) {
            nextIn = snappedIn;
            showSnapGuide(snap.snapTimeSec);
          } else {
            showSnapGuide(null);
          }
        } else {
          showSnapGuide(null);
        }
        drag.latestIn = nextIn;
      } else {
        const raw = drag.startOut + dt;
        const minOut = Math.min(drag.maxOut, drag.startIn + MIN_VOICE_CLIP_SEC);
        let nextOut = Math.max(minOut, Math.min(drag.maxOut, raw));
        const edgeTime = drag.startAt + voiceOffsetSec + (nextOut - drag.startIn) / drag.speed;
        const snap = findBestSnapTime([edgeTime], targets, pps, SNAP_THRESHOLD_PX);
        if (snap) {
          const snapDeltaSrc = getClipSourceDuration(snap.deltaSec, drag.speed);
          const snappedOut = Math.max(minOut, Math.min(drag.maxOut, nextOut + snapDeltaSrc));
          if (Math.abs(snappedOut - (nextOut + snapDeltaSrc)) < 1e-3) {
            nextOut = snappedOut;
            showSnapGuide(snap.snapTimeSec);
          } else {
            showSnapGuide(null);
          }
        } else {
          showSnapGuide(null);
        }
        drag.latestOut = nextOut;
      }

      if (voiceTrimRafRef.current === null) {
        voiceTrimRafRef.current = window.requestAnimationFrame(applyVoiceTrimDomFrame);
      }
    };

    const finishVoiceTrim = (
      e: React.PointerEvent<HTMLButtonElement>,
      cancelled: boolean
    ) => {
      const drag = voiceTrimDragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopPropagation();
      e.preventDefault();

      if (voiceTrimRafRef.current !== null) {
        window.cancelAnimationFrame(voiceTrimRafRef.current);
        voiceTrimRafRef.current = null;
      }
      voiceTrimDragRef.current = null;
      showSnapGuide(null);

      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture?.(e.pointerId);
        }
      } catch {
        // Ignore unsupported pointer capture
      }

      const el = voiceElMapRef.current.get(drag.voiceClipId);
      if (el) {
        el.style.left = `${drag.startLeftPx}px`;
        el.style.width = `${drag.startWidthPx}px`;
      }
      const restoreRects = computeTrimHandleRects(drag.startLeftPx, drag.startWidthPx);
      if (voiceLeftHandleElRef.current) {
        voiceLeftHandleElRef.current.style.left = `${restoreRects.leftX}px`;
        voiceLeftHandleElRef.current.style.width = `${restoreRects.width}px`;
      }
      if (voiceRightHandleElRef.current) {
        voiceRightHandleElRef.current.style.left = `${restoreRects.rightX}px`;
        voiceRightHandleElRef.current.style.width = `${restoreRects.width}px`;
      }
      if (voiceTrimDurBadgeRef.current) {
        voiceTrimDurBadgeRef.current.style.opacity = '0';
      }

      gestureRef.current = { mode: 'idle' };
      onInteractingChange?.(false);
      scheduleClearSuppressClick(60);

      if (cancelled) return;
      const changed =
        Math.abs(drag.latestIn - drag.startIn) >= 0.005 ||
        Math.abs(drag.latestOut - drag.startOut) >= 0.005;
      if (!changed) return;
      onTrimVoiceClip?.(drag.voiceClipId, drag.latestIn, drag.latestOut);
    };

    const applyVoiceMoveDomFrame = useCallback(() => {
      voiceMoveRafRef.current = null;
      const drag = voiceMoveDragRef.current;
      if (!drag) return;
      const el = voiceElMapRef.current.get(drag.voiceClipId);
      const pps = ppsRef.current;
      const dxPx = (drag.latestAt - drag.startAt) * pps;
      const dyLanePx = (drag.latestLane - drag.startLane) * drag.rowStridePx;
      const liftY = reducedMotion ? -2 : -4;
      if (el) {
        el.style.transform = `translate3d(${dxPx}px, ${dyLanePx + liftY}px, 0)`;
      }
      if (voiceLane0RowRef.current) {
        voiceLane0RowRef.current.style.outline =
          drag.latestLane === 0 && drag.latestLane !== drag.startLane
            ? '1.5px solid rgba(227, 166, 63, 0.7)'
            : '';
      }
      if (voiceLane1RowRef.current) {
        voiceLane1RowRef.current.style.outline =
          drag.latestLane === 1
            ? '1.5px solid rgba(227, 166, 63, 0.75)'
            : '';
      }
      if (voiceTrimDurBadgeRef.current) {
        voiceTrimDurBadgeRef.current.textContent = `${Math.max(0, drag.latestAt + voiceOffsetSec).toFixed(1)}s`;
        voiceTrimDurBadgeRef.current.style.left = `${drag.startLeftPx + dxPx + drag.widthPx / 2}px`;
        voiceTrimDurBadgeRef.current.style.top = `${drag.latestLane * drag.rowStridePx - 24}px`;
        voiceTrimDurBadgeRef.current.style.opacity = '1';
      }
    }, [reducedMotion, voiceOffsetSec]);

    const movingVoicePointerId = movingVoiceState?.pointerId ?? null;
    useEffect(() => {
      if (movingVoicePointerId === null) return;
      const activePointerId = movingVoicePointerId;
      let lastClientY = voiceMoveDragRef.current?.startY ?? 0;

      const updateVoiceMove = (clientX: number, clientY: number) => {
        const drag = voiceMoveDragRef.current;
        if (!drag) return;
        const dy = clientY - drag.startY;
        const threshold = drag.rowStridePx * 0.45;
        let nextLane: VoiceLane = drag.startLane;
        if (drag.startLane === 0 && dy > threshold) nextLane = 1;
        else if (drag.startLane === 1 && dy < -threshold) nextLane = 0;

        if (nextLane !== drag.latestLane) {
          drag.latestLane = nextLane;
          triggerVibrate();
        }

        const pps = Math.max(1, ppsRef.current);
        const curScrollX = scrollLeftForTime(lastTimeRef.current, pps, safeDur);
        const dx = clientX - drag.startX + (curScrollX - drag.startScrollX);
        const rawAt = drag.startAt + dx / pps;
        const minAt = nextLane === drag.startLane ? drag.minAt : 0;
        const maxAt =
          nextLane === drag.startLane
            ? drag.maxAt
            : Math.max(0, drag.maxSpan - drag.dur);
        let nextAt = Math.max(minAt, Math.min(maxAt, rawAt));

        const targets = getSnapTargets({ voiceClipId: drag.voiceClipId });
        const timelineStart = nextAt + voiceOffsetSec;
        const snap = findBestSnapTime(
          [timelineStart, timelineStart + drag.dur],
          targets,
          pps,
          SNAP_THRESHOLD_PX
        );
        if (snap) {
          const snappedAt = Math.max(minAt, Math.min(maxAt, nextAt + snap.deltaSec));
          if (Math.abs(snappedAt - (nextAt + snap.deltaSec)) < 1e-3) {
            nextAt = snappedAt;
            showSnapGuide(snap.snapTimeSec);
          } else {
            showSnapGuide(null);
          }
        } else {
          showSnapGuide(null);
        }

        drag.latestAt = nextAt;
        if (voiceMoveRafRef.current === null) {
          voiceMoveRafRef.current = window.requestAnimationFrame(applyVoiceMoveDomFrame);
        }
      };

      const onWinMove = (e: PointerEvent) => {
        if (e.pointerId !== activePointerId) return;
        activeDragPointerXRef.current = e.clientX;
        lastClientY = e.clientY;
        updateVoiceMove(e.clientX, e.clientY);
      };

      ensureDragAutoScroll(() => {
        updateVoiceMove(activeDragPointerXRef.current, lastClientY);
      });

      const finish = (e: PointerEvent, cancelled: boolean) => {
        if (e.pointerId !== activePointerId) return;
        stopDragAutoScroll();
        const drag = voiceMoveDragRef.current;
        if (voiceMoveRafRef.current !== null) {
          window.cancelAnimationFrame(voiceMoveRafRef.current);
          voiceMoveRafRef.current = null;
        }
        voiceMoveDragRef.current = null;
        showSnapGuide(null);
        if (voiceLane0RowRef.current) voiceLane0RowRef.current.style.outline = '';
        if (voiceLane1RowRef.current) voiceLane1RowRef.current.style.outline = '';
        if (voiceGhostElRef.current) {
          voiceGhostElRef.current.style.opacity = '0';
        }
        if (voiceTrimDurBadgeRef.current) {
          voiceTrimDurBadgeRef.current.style.opacity = '0';
        }
        setMovingVoiceState(null);
        gestureRef.current = { mode: 'idle' };
        onInteractingChange?.(false);
        scheduleClearSuppressClick(80);

        const liftY = reducedMotion ? -2 : -4;
        if (cancelled || !drag) {
          if (drag) {
            const el = voiceElMapRef.current.get(drag.voiceClipId);
            const dyLanePx = (drag.latestLane - drag.startLane) * drag.rowStridePx;
            triggerSettleAnim(
              el ?? null,
              (drag.latestAt - drag.startAt) * ppsRef.current,
              dyLanePx + liftY
            );
          }
          return;
        }

        const el = voiceElMapRef.current.get(drag.voiceClipId);
        const laneChanged = drag.latestLane !== drag.startLane;
        const atChanged = Math.abs(drag.latestAt - drag.startAt) >= 0.005;
        if (!laneChanged && !atChanged) {
          triggerSettleAnim(el ?? null, (drag.latestAt - drag.startAt) * ppsRef.current, liftY);
          return;
        }

        const applied =
          onMoveVoiceClip?.(drag.voiceClipId, drag.latestAt, drag.latestLane) ?? false;
        if (applied) {
          if (!laneChanged) {
            triggerSettleAnim(el ?? null, 0, liftY);
          } else if (el) {
            el.style.transition = '';
            el.style.transform = '';
          }
        } else {
          const dyLanePx = (drag.latestLane - drag.startLane) * drag.rowStridePx;
          triggerSettleAnim(
            el ?? null,
            (drag.latestAt - drag.startAt) * ppsRef.current,
            dyLanePx + liftY
          );
        }
      };

      const onWinUp = (e: PointerEvent) => finish(e, false);
      const onWinCancel = (e: PointerEvent) => finish(e, true);

      window.addEventListener('pointermove', onWinMove);
      window.addEventListener('pointerup', onWinUp);
      window.addEventListener('pointercancel', onWinCancel);
      return () => {
        stopDragAutoScroll();
        window.removeEventListener('pointermove', onWinMove);
        window.removeEventListener('pointerup', onWinUp);
        window.removeEventListener('pointercancel', onWinCancel);
      };
    }, [
      movingVoicePointerId,
      applyVoiceMoveDomFrame,
      ensureDragAutoScroll,
      getSnapTargets,
      onInteractingChange,
      onMoveVoiceClip,
      reducedMotion,
      safeDur,
      scheduleClearSuppressClick,
      showSnapGuide,
      stopDragAutoScroll,
      triggerSettleAnim,
      triggerVibrate,
      voiceOffsetSec,
    ]);

    const handleVoiceClipPointerDown = (
      e: React.PointerEvent<HTMLButtonElement>,
      piece: (typeof voicePieces)[number]
    ) => {
      if (
        disabled ||
        reorderStateRef.current ||
        trimDragRef.current ||
        capTrimDragRef.current ||
        capMoveDragRef.current ||
        voiceTrimDragRef.current ||
        voiceMoveDragRef.current
      ) {
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelLongPress();
      cancelCapLongPress();
      cancelVoiceLongPress();

      const maxSpan = Math.max(
        baseDur,
        effectiveVoiceFileDur,
        piece.at + getClipOutputDuration(piece.in, piece.out, piece.speed)
      );
      const bounds = getVoiceClipMoveBounds(spec, piece.id, maxSpan, effectiveVoiceFileDur);
      if (!bounds) return;

      const candidate = {
        pointerId: e.pointerId,
        voiceClipId: piece.id,
        startX: e.clientX,
        startY: e.clientY,
        startAt: bounds.curAt,
        dur: bounds.dur,
        minAt: bounds.minAt,
        maxAt: bounds.maxAt,
      };
      voiceLongPressCandidateRef.current = candidate;

      voiceLongPressTimerRef.current = window.setTimeout(() => {
        voiceLongPressTimerRef.current = null;
        const c = voiceLongPressCandidateRef.current;
        if (
          !c ||
          c.pointerId !== candidate.pointerId ||
          trimDragRef.current ||
          capTrimDragRef.current ||
          voiceTrimDragRef.current ||
          reorderStateRef.current
        ) {
          return;
        }
        if (pointersRef.current.size > 1) return;

        voiceLongPressCandidateRef.current = null;
        cancelFling();
        onRequestPause();
        onInteractingChange?.(true);
        suppressClickRef.current = true;
        gestureRef.current = { mode: 'voice_moving' };
        triggerVibrate();
        onSelectVoiceClip?.(c.voiceClipId);

        const pps = ppsRef.current;
        const startLane = getVoiceClipLane(piece);
        const curVoiceH = compact ? COMPACT_VOICE_H : NORMAL_VOICE_H;
        const curGap = compact ? COMPACT_GAP : NORMAL_GAP;
        const rowStridePx = curVoiceH + curGap;
        const startScrollX = scrollLeftForTime(lastTimeRef.current, pps, safeDur);
        const startLeftPx = (c.startAt + voiceOffsetSec) * pps;
        const widthPx = Math.max(16, c.dur * pps - 1);
        activeDragPointerXRef.current = c.startX;
        voiceMoveDragRef.current = {
          pointerId: c.pointerId,
          voiceClipId: c.voiceClipId,
          startX: c.startX,
          startY: c.startY,
          startScrollX,
          startAt: c.startAt,
          startLane,
          latestLane: startLane,
          rowStridePx,
          maxSpan,
          dur: c.dur,
          minAt: c.minAt,
          maxAt: c.maxAt,
          startLeftPx,
          widthPx,
          latestAt: c.startAt,
        };
        const el = voiceElMapRef.current.get(c.voiceClipId);
        if (el) {
          el.style.transition = 'none';
          el.style.transform = `translate3d(0px, ${reducedMotion ? -2 : -4}px, 0)`;
        }
        if (voiceGhostElRef.current) {
          voiceGhostElRef.current.style.left = `${startLeftPx}px`;
          voiceGhostElRef.current.style.width = `${widthPx}px`;
          voiceGhostElRef.current.style.top = `${startLane * rowStridePx}px`;
          voiceGhostElRef.current.style.height = `${curVoiceH}px`;
          voiceGhostElRef.current.style.opacity = '1';
        }
        if (voiceTrimDurBadgeRef.current) {
          voiceTrimDurBadgeRef.current.textContent = `${Math.max(0, c.startAt + voiceOffsetSec).toFixed(1)}s`;
          voiceTrimDurBadgeRef.current.style.left = `${startLeftPx + widthPx / 2}px`;
          voiceTrimDurBadgeRef.current.style.top = `${startLane * rowStridePx - 24}px`;
          voiceTrimDurBadgeRef.current.style.opacity = '1';
        }
        setMovingVoiceState({
          voiceClipId: c.voiceClipId,
          pointerId: c.pointerId,
          startLane,
        });
      }, PICKUP_LONG_PRESS_MS);
    };

    const handleCaptionPointerDown = (
      e: React.PointerEvent<HTMLButtonElement>,
      chip: (typeof captionChips)[number]
    ) => {
      if (
        disabled ||
        reorderStateRef.current ||
        trimDragRef.current ||
        capTrimDragRef.current ||
        capMoveDragRef.current ||
        voiceTrimDragRef.current ||
        voiceMoveDragRef.current
      ) {
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelLongPress();
      cancelCapLongPress();
      cancelVoiceLongPress();

      const bounds = getCaptionMoveBounds(captionLines, chip.index, baseDur);
      if (!bounds) return;

      const candidate = {
        pointerId: e.pointerId,
        lineIndex: chip.index,
        startX: e.clientX,
        startY: e.clientY,
        startT0: chip.t0,
        startT1: chip.t1,
        dur: bounds.dur,
        minT0: bounds.minT0,
        maxT0: bounds.maxT0,
      };
      capLongPressCandidateRef.current = candidate;

      capLongPressTimerRef.current = window.setTimeout(() => {
        capLongPressTimerRef.current = null;
        const c = capLongPressCandidateRef.current;
        if (
          !c ||
          c.pointerId !== candidate.pointerId ||
          trimDragRef.current ||
          capTrimDragRef.current ||
          reorderStateRef.current
        ) {
          return;
        }
        if (pointersRef.current.size > 1) return;

        capLongPressCandidateRef.current = null;
        cancelFling();
        onRequestPause();
        onInteractingChange?.(true);
        suppressClickRef.current = true;
        gestureRef.current = { mode: 'caption_moving' };
        triggerVibrate();
        setInternalSelectedCaptionLine(c.lineIndex);
        onSelectCaption?.(c.lineIndex, c.startT0, c.startT1);

        const pps = ppsRef.current;
        const startScrollX = scrollLeftForTime(lastTimeRef.current, pps, safeDur);
        const startLeftPx = c.startT0 * pps;
        const widthPx = Math.max(24, (c.startT1 - c.startT0) * pps - 2);
        activeDragPointerXRef.current = c.startX;
        capMoveDragRef.current = {
          pointerId: c.pointerId,
          lineIndex: c.lineIndex,
          startX: c.startX,
          startScrollX,
          startT0: c.startT0,
          dur: c.dur,
          minT0: c.minT0,
          maxT0: c.maxT0,
          startLeftPx,
          widthPx,
          latestT0: c.startT0,
          lastPreviewTs: 0,
        };
        const chipEl = capChipElMapRef.current.get(c.lineIndex);
        if (chipEl) {
          chipEl.style.transition = 'none';
          chipEl.style.transform = `translate3d(0px, ${reducedMotion ? -2 : -4}px, 0)`;
        }
        if (capGhostElRef.current) {
          capGhostElRef.current.style.left = `${startLeftPx}px`;
          capGhostElRef.current.style.width = `${widthPx}px`;
          capGhostElRef.current.style.opacity = '1';
        }
        if (capTrimDurBadgeRef.current) {
          capTrimDurBadgeRef.current.textContent = `${c.startT0.toFixed(1)}s`;
          capTrimDurBadgeRef.current.style.left = `${startLeftPx + widthPx / 2}px`;
          capTrimDurBadgeRef.current.style.opacity = '1';
        }
        setMovingCaptionState({ lineIndex: c.lineIndex, pointerId: c.pointerId });
      }, PICKUP_LONG_PRESS_MS);
    };

    const handleClipPointerDown = (
      e: React.PointerEvent<HTMLButtonElement>,
      block: (typeof clipBlocks)[number]
    ) => {
      if (
        disabled ||
        reorderStateRef.current ||
        trimDragRef.current ||
        capTrimDragRef.current ||
        capMoveDragRef.current ||
        voiceTrimDragRef.current ||
        voiceMoveDragRef.current
      ) {
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelLongPress();
      cancelCapLongPress();
      cancelVoiceLongPress();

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
      if (
        gestureRef.current.mode === 'trimming' ||
        gestureRef.current.mode === 'reordering' ||
        gestureRef.current.mode === 'caption_trimming' ||
        gestureRef.current.mode === 'caption_moving' ||
        gestureRef.current.mode === 'voice_trimming' ||
        gestureRef.current.mode === 'voice_moving'
      ) {
        return;
      }
      cancelFling(true);
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 2) {
        cancelLongPress();
        cancelCapLongPress();
        cancelVoiceLongPress();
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
      if (
        gestureRef.current.mode === 'trimming' ||
        gestureRef.current.mode === 'reordering' ||
        gestureRef.current.mode === 'caption_trimming' ||
        gestureRef.current.mode === 'caption_moving' ||
        gestureRef.current.mode === 'voice_trimming' ||
        gestureRef.current.mode === 'voice_moving'
      ) {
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
      const clp = capLongPressCandidateRef.current;
      if (clp && clp.pointerId === e.pointerId) {
        if (Math.hypot(e.clientX - clp.startX, e.clientY - clp.startY) > REORDER_CANCEL_MOVE_PX) {
          cancelCapLongPress();
        }
      }
      const vlp = voiceLongPressCandidateRef.current;
      if (vlp && vlp.pointerId === e.pointerId) {
        if (Math.hypot(e.clientX - vlp.startX, e.clientY - vlp.startY) > REORDER_CANCEL_MOVE_PX) {
          cancelVoiceLongPress();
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
          cancelCapLongPress();
          cancelVoiceLongPress();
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
      const clp = capLongPressCandidateRef.current;
      if (clp && clp.pointerId === e.pointerId) {
        cancelCapLongPress();
      }
      const vlp = voiceLongPressCandidateRef.current;
      if (vlp && vlp.pointerId === e.pointerId) {
        cancelVoiceLongPress();
      }
      const g = gestureRef.current;
      if (
        g.mode === 'trimming' ||
        g.mode === 'reordering' ||
        g.mode === 'caption_trimming' ||
        g.mode === 'caption_moving' ||
        g.mode === 'voice_trimming' ||
        g.mode === 'voice_moving'
      ) {
        return;
      }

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
      setInternalSelectedCaptionLine(null);
      onClearSelectedCaption?.();
      onClearSelectedClip?.();
      onClearSelectedVoiceClip?.();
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
          compact
            ? showVoiceLane1
              ? 'h-[138px] overflow-y-hidden justify-center'
              : 'h-[112px] overflow-y-hidden justify-center'
            : showVoiceLane1
              ? 'h-[212px] justify-center overflow-hidden'
              : 'h-[172px] justify-center overflow-hidden'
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
                style={{ height: `${voiceH}px` }}
              >
                <Mic className="w-3.5 h-3.5" />
              </div>
              {showVoiceLane1 && (
                <div
                  className="flex items-center justify-center opacity-60"
                  style={{ height: `${voiceH}px` }}
                >
                  <Mic className="w-3 h-3" />
                </div>
              )}
              <div
                className="flex items-center justify-center"
                style={{ height: `${captionsH}px` }}
              >
                <Subtitles className="w-3.5 h-3.5" />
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
                            if (selected) {
                              onClearSelectedClip?.();
                            } else {
                              onSelectScene(block.sceneIndex);
                              onSelectClip?.(block.id, block.sceneIndex);
                            }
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

                          {/* Speed badge when clip speed differs from 1x */}
                          {!isDefaultSpeed(block.speed) && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute top-1 right-1 px-1 py-0.5 rounded bg-black/75 border border-white/15 text-[9.5px] font-mono font-semibold leading-none tabular-nums text-[var(--jx-accent)] z-10"
                            >
                              {formatSpeedBadge(block.speed)}
                            </span>
                          )}

                          {/* Subtle bottom scrim for readable badge (length when selected, else scene number) */}
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 bottom-0 h-[18px] bg-black/45 px-1 flex items-center gap-1"
                          >
                            <span className="inline-flex items-center justify-center min-w-[14px] h-[14px] px-1 rounded-[3px] bg-black/65 text-[10px] font-semibold leading-none tabular-nums text-white shrink-0">
                              {selected ? `${block.dur.toFixed(1)}s` : block.number}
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

                  {/* Selected clip outer trim handles (shared component) */}
                  {!reorderState &&
                    !disabled &&
                    (() => {
                      const sel = selectedClipId
                        ? clipBlocks.find((b) => b.id === selectedClipId)
                        : undefined;
                      if (!sel) return null;
                      const leftPx = sel.start * pxPerSec;
                      const wPx = Math.max(20, sel.dur * pxPerSec - 2);
                      return (
                        <>
                          <SelectionTrimHandles
                            leftPx={leftPx}
                            widthPx={wPx}
                            leftRef={leftHandleElRef}
                            rightRef={rightHandleElRef}
                            leftDataAttr={{ 'data-tl-handle': 'left' }}
                            rightDataAttr={{ 'data-tl-handle': 'right' }}
                            leftAriaLabel={`Trim start of Scene ${sel.number}`}
                            rightAriaLabel={`Trim end of Scene ${sel.number}`}
                            onLeftPointerDown={(e) => handleTrimPointerDown(e, sel, 'left')}
                            onRightPointerDown={(e) => handleTrimPointerDown(e, sel, 'right')}
                            onPointerMove={handleTrimPointerMove}
                            onPointerUp={(e) => finishTrim(e, false)}
                            onPointerCancel={(e) => finishTrim(e, true)}
                          />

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

                  {/* Junction transition buttons (22px light rounded square, 44px touch target, hidden when touching selected clip) */}
                  {!reorderState &&
                    clipBlocks.map((block) => {
                      if (block.clipIndex === 0) return null;
                      const prevBlock = clipBlocks[block.clipIndex - 1];
                      if (
                        selectedClipId !== null &&
                        (block.id === selectedClipId || prevBlock?.id === selectedClipId)
                      ) {
                        return null;
                      }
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
                            className={`w-[22px] h-[22px] rounded-[5px] flex items-center justify-center shadow-sm ${
                              hasTransition
                                ? 'bg-[#FFF3DC] text-[#5C3D18] border border-[var(--jx-accent)]'
                                : 'bg-white/90 text-[#111318] border border-black/10'
                            }`}
                          >
                            {hasTransition ? (
                              <Blend className="w-3 h-3" strokeWidth={2} />
                            ) : (
                              <Columns2 className="w-3 h-3" strokeWidth={1.75} />
                            )}
                          </span>
                        </button>
                      );
                    })}
                </div>

                {/* Voice tracks (lane 0 + optional lane 1 layered between voice and captions) */}
                <div
                  className="relative flex flex-col"
                  style={{ gap: `${trackGap}px`, width: `${fullTrackW}px` }}
                >
                  <div
                    ref={voiceGhostElRef}
                    aria-hidden="true"
                    style={{ opacity: 0, height: `${voiceH}px` }}
                    className="pointer-events-none absolute rounded-[6px] border-[1.5px] border-dashed border-[var(--jx-accent)]/65 bg-[var(--jx-accent)]/10 z-0"
                  />

                  <span
                    ref={voiceTrimDurBadgeRef}
                    aria-hidden="true"
                    style={{ opacity: 0, top: '-24px' }}
                    className="pointer-events-none absolute -translate-x-1/2 px-1.5 py-0.5 rounded bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[10px] font-mono font-bold tabular-nums leading-none whitespace-nowrap z-40"
                  />

                  {/* Voice lane 0 */}
                  <div
                    ref={voiceLane0RowRef}
                    data-tl-voice-lane="0"
                    className="relative rounded-[6px]"
                    style={{
                      height: `${voiceH}px`,
                      width: `${fullTrackW}px`,
                      backgroundColor: '#0A1A18',
                    }}
                  >
                    {hasVoiceAttached && voiceMissing ? (
                      <button
                        type="button"
                        data-tl-button="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerVibrate();
                          onVoiceMissingClick?.();
                        }}
                        className="w-full h-full rounded-[6px] border border-[#E3A63F]/55 bg-[#2A1F0A]/75 px-2.5 flex items-center text-left text-[11px] font-medium text-[#FDE68A] truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                      >
                        Voice file is missing on this device. Add it again.
                      </button>
                    ) : hasVoiceAttached && voicePieces.length > 0 ? (
                      <>
                        {voiceLane0Pieces.map((piece) => {
                          const dur = Math.max(0.01, getClipOutputDuration(piece.in, piece.out, piece.speed));
                          const leftPx = (piece.at + voiceOffsetSec) * pxPerSec;
                          const wPx = Math.max(16, dur * pxPerSec - 1);
                          const selected = selectedVoiceClipId === piece.id;
                          const isMoving = movingVoiceState?.voiceClipId === piece.id;
                          const piecePeaks = slicePeaksForRange(
                            voicePeaks,
                            effectiveVoiceFileDur,
                            piece.in,
                            piece.out
                          );
                          const hasPiecePeaks = Boolean(piecePeaks && piecePeaks.length > 0);
                          const trackOffsetSec = piece.at - voiceTrackSpan.startSec;
                          const trackFadeInForPiece = piece.fadeInSec === undefined ? clampFadeSec(voiceFadeInSec) : 0;
                          const trackFadeOutForPiece = piece.fadeOutSec === undefined ? clampFadeSec(voiceFadeOutSec) : 0;
                          const hasClipFade =
                            (piece.fadeInSec !== undefined && clampFadeSec(piece.fadeInSec) > 0) ||
                            (piece.fadeOutSec !== undefined && clampFadeSec(piece.fadeOutSec) > 0);
                          const hasTrackFadeOverlap =
                            (trackFadeInForPiece > 0 && trackOffsetSec < trackFadeInForPiece) ||
                            (trackFadeOutForPiece > 0 &&
                              trackOffsetSec + dur > voiceTrackSpan.durationSec - trackFadeOutForPiece);
                          const hasFade = hasClipFade || hasTrackFadeOverlap;
                          return (
                            <button
                              key={piece.id}
                              ref={(el) => {
                                if (el) voiceElMapRef.current.set(piece.id, el);
                                else voiceElMapRef.current.delete(piece.id);
                              }}
                              type="button"
                              data-tl-button="true"
                              aria-label={`Voice piece from ${Math.max(0, piece.at + voiceOffsetSec).toFixed(1)}s`}
                              aria-pressed={selected}
                              onPointerDown={(e) => handleVoiceClipPointerDown(e, piece)}
                              onClick={(e) => {
                                e.stopPropagation();
                                triggerVibrate();
                                if (selected) {
                                  onClearSelectedVoiceClip?.();
                                } else {
                                  onSelectVoiceClip?.(piece.id);
                                }
                              }}
                              style={{
                                left: `${leftPx}px`,
                                width: `${wPx}px`,
                                backgroundColor: '#0E2523',
                                borderColor:
                                  selected || isMoving
                                    ? 'var(--jx-accent)'
                                    : 'rgba(52, 209, 191, 0.35)',
                              }}
                              className={`absolute inset-y-0 rounded-[6px] overflow-hidden flex items-center text-left jx-clip-ring ${
                                isMoving
                                  ? 'border-[2px] z-30 shadow-lg'
                                  : selected
                                    ? 'border-[2px] z-10'
                                    : 'border'
                              }`}
                            >
                              {hasPiecePeaks && piecePeaks ? (
                                <div className="pointer-events-none relative w-full h-full flex items-center">
                                  <WaveformCanvas
                                    peaks={piecePeaks}
                                    durationSec={dur}
                                    heightClass="h-full"
                                    color="#34D1BF"
                                    transparent
                                    thinBars
                                  />
                                  {hasFade && (
                                    <div
                                      aria-hidden="true"
                                      className="pointer-events-none absolute inset-y-0 left-0"
                                    >
                                      <VoiceFadeOverlay
                                        widthPx={wPx}
                                        heightPx={voiceH}
                                        durationSec={dur}
                                        clipFadeInSec={piece.fadeInSec}
                                        clipFadeOutSec={piece.fadeOutSec}
                                        trackFadeInSec={voiceFadeInSec}
                                        trackFadeOutSec={voiceFadeOutSec}
                                        trackOffsetSec={trackOffsetSec}
                                        trackDurationSec={voiceTrackSpan.durationSec}
                                      />
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="px-1.5 text-[10px] text-white/60 truncate">
                                  Voice
                                </span>
                              )}
                              {!isDefaultSpeed(piece.speed) && (
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute top-0.5 right-1 px-1 py-0.5 rounded bg-black/75 border border-white/15 text-[9px] font-mono font-semibold leading-none tabular-nums text-[var(--jx-accent)] z-10"
                                >
                                  {formatSpeedBadge(piece.speed)}
                                </span>
                              )}
                            </button>
                          );
                        })}

                        {!reorderState &&
                          !disabled &&
                          movingVoiceState === null &&
                          selectedVoiceClipId !== null &&
                          (() => {
                            const sel = voiceLane0Pieces.find((p) => p.id === selectedVoiceClipId);
                            if (!sel) return null;
                            const dur = Math.max(0.01, getClipOutputDuration(sel.in, sel.out, sel.speed));
                            const leftPx = (sel.at + voiceOffsetSec) * pxPerSec;
                            const wPx = Math.max(16, dur * pxPerSec - 1);
                            return (
                              <SelectionTrimHandles
                                leftPx={leftPx}
                                widthPx={wPx}
                                leftRef={voiceLeftHandleElRef}
                                rightRef={voiceRightHandleElRef}
                                leftDataAttr={{ 'data-tl-voice-handle': 'left' }}
                                rightDataAttr={{ 'data-tl-voice-handle': 'right' }}
                                leftAriaLabel="Trim start of voice piece"
                                rightAriaLabel="Trim end of voice piece"
                                onLeftPointerDown={(e) => handleVoiceTrimPointerDown(e, sel, 'left')}
                                onRightPointerDown={(e) => handleVoiceTrimPointerDown(e, sel, 'right')}
                                onPointerMove={handleVoiceTrimPointerMove}
                                onPointerUp={(e) => finishVoiceTrim(e, false)}
                                onPointerCancel={(e) => finishVoiceTrim(e, true)}
                              />
                            );
                          })()}
                      </>
                    ) : hasVoiceAttached && allVoiceDeleted ? (
                      <div className="h-full flex items-center px-2.5 text-[11px] text-white/55">
                        Voice deleted
                      </div>
                    ) : voicePeaks && voicePeaks.length > 0 ? (
                      <div
                        className="relative w-full h-full flex items-center overflow-hidden rounded-[6px]"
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
                          heightClass="h-full"
                          color="#34D1BF"
                          transparent
                          thinBars
                        />
                        {(clampFadeSec(voiceFadeInSec) > 0 || clampFadeSec(voiceFadeOutSec) > 0) && (
                          <VoiceFadeOverlay
                            widthPx={effectiveVoiceFileDur * pxPerSec}
                            heightPx={voiceH}
                            durationSec={effectiveVoiceFileDur}
                            trackFadeInSec={voiceFadeInSec}
                            trackFadeOutSec={voiceFadeOutSec}
                            trackOffsetSec={0}
                            trackDurationSec={effectiveVoiceFileDur}
                          />
                        )}
                      </div>
                    ) : (
                      <div className="h-full flex items-center px-2.5 text-[11px] text-white/55">
                        {hasVoiceAttached ? 'Voice' : 'No voice'}
                      </div>
                    )}
                  </div>

                  {/* Voice lane 1 (shown only when lane 1 has pieces or while dragging a voice piece) */}
                  {showVoiceLane1 && (
                    <div
                      ref={voiceLane1RowRef}
                      data-tl-voice-lane="1"
                      className={`relative rounded-[6px] ${
                        hasLane1Pieces
                          ? 'bg-[#0A1A18]'
                          : 'border-[1.5px] border-dashed border-[#34D1BF]/45 bg-[#0A1A18]/65'
                      }`}
                      style={{
                        height: `${voiceH}px`,
                        width: `${fullTrackW}px`,
                      }}
                    >
                      {voiceLane1Pieces.map((piece) => {
                        const dur = Math.max(0.01, getClipOutputDuration(piece.in, piece.out, piece.speed));
                        const leftPx = (piece.at + voiceOffsetSec) * pxPerSec;
                        const wPx = Math.max(16, dur * pxPerSec - 1);
                        const selected = selectedVoiceClipId === piece.id;
                        const isMoving = movingVoiceState?.voiceClipId === piece.id;
                        const piecePeaks = slicePeaksForRange(
                          voicePeaks,
                          effectiveVoiceFileDur,
                          piece.in,
                          piece.out
                        );
                        const hasPiecePeaks = Boolean(piecePeaks && piecePeaks.length > 0);
                        const trackOffsetSec = piece.at - voiceTrackSpan.startSec;
                        const trackFadeInForPiece = piece.fadeInSec === undefined ? clampFadeSec(voiceFadeInSec) : 0;
                        const trackFadeOutForPiece = piece.fadeOutSec === undefined ? clampFadeSec(voiceFadeOutSec) : 0;
                        const hasClipFade =
                          (piece.fadeInSec !== undefined && clampFadeSec(piece.fadeInSec) > 0) ||
                          (piece.fadeOutSec !== undefined && clampFadeSec(piece.fadeOutSec) > 0);
                        const hasTrackFadeOverlap =
                          (trackFadeInForPiece > 0 && trackOffsetSec < trackFadeInForPiece) ||
                          (trackFadeOutForPiece > 0 &&
                            trackOffsetSec + dur > voiceTrackSpan.durationSec - trackFadeOutForPiece);
                        const hasFade = hasClipFade || hasTrackFadeOverlap;
                        return (
                          <button
                            key={piece.id}
                            ref={(el) => {
                              if (el) voiceElMapRef.current.set(piece.id, el);
                              else voiceElMapRef.current.delete(piece.id);
                            }}
                            type="button"
                            data-tl-button="true"
                            aria-label={`Voice layer piece from ${Math.max(0, piece.at + voiceOffsetSec).toFixed(1)}s`}
                            aria-pressed={selected}
                            onPointerDown={(e) => handleVoiceClipPointerDown(e, piece)}
                            onClick={(e) => {
                              e.stopPropagation();
                              triggerVibrate();
                              if (selected) {
                                onClearSelectedVoiceClip?.();
                              } else {
                                onSelectVoiceClip?.(piece.id);
                              }
                            }}
                            style={{
                              left: `${leftPx}px`,
                              width: `${wPx}px`,
                              backgroundColor: '#0E2523',
                              borderColor:
                                selected || isMoving
                                  ? 'var(--jx-accent)'
                                  : 'rgba(52, 209, 191, 0.35)',
                            }}
                            className={`absolute inset-y-0 rounded-[6px] overflow-hidden flex items-center text-left jx-clip-ring ${
                              isMoving
                                ? 'border-[2px] z-30 shadow-lg'
                                : selected
                                  ? 'border-[2px] z-10'
                                  : 'border'
                            }`}
                          >
                            {hasPiecePeaks && piecePeaks ? (
                              <div className="pointer-events-none relative w-full h-full flex items-center">
                                <WaveformCanvas
                                  peaks={piecePeaks}
                                  durationSec={dur}
                                  heightClass="h-full"
                                  color="#34D1BF"
                                  transparent
                                  thinBars
                                />
                                {hasFade && (
                                  <div
                                    aria-hidden="true"
                                    className="pointer-events-none absolute inset-y-0 left-0"
                                  >
                                    <VoiceFadeOverlay
                                      widthPx={wPx}
                                      heightPx={voiceH}
                                      durationSec={dur}
                                      clipFadeInSec={piece.fadeInSec}
                                      clipFadeOutSec={piece.fadeOutSec}
                                      trackFadeInSec={voiceFadeInSec}
                                      trackFadeOutSec={voiceFadeOutSec}
                                      trackOffsetSec={trackOffsetSec}
                                      trackDurationSec={voiceTrackSpan.durationSec}
                                    />
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="px-1.5 text-[10px] text-white/60 truncate">
                                Voice
                              </span>
                            )}
                            {!isDefaultSpeed(piece.speed) && (
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-0.5 right-1 px-1 py-0.5 rounded bg-black/75 border border-white/15 text-[9px] font-mono font-semibold leading-none tabular-nums text-[var(--jx-accent)] z-10"
                              >
                                {formatSpeedBadge(piece.speed)}
                              </span>
                            )}
                          </button>
                        );
                      })}

                      {!reorderState &&
                        !disabled &&
                        movingVoiceState === null &&
                        selectedVoiceClipId !== null &&
                        (() => {
                          const sel = voiceLane1Pieces.find((p) => p.id === selectedVoiceClipId);
                          if (!sel) return null;
                          const dur = Math.max(0.01, getClipOutputDuration(sel.in, sel.out, sel.speed));
                          const leftPx = (sel.at + voiceOffsetSec) * pxPerSec;
                          const wPx = Math.max(16, dur * pxPerSec - 1);
                          return (
                            <SelectionTrimHandles
                              leftPx={leftPx}
                              widthPx={wPx}
                              leftRef={voiceLeftHandleElRef}
                              rightRef={voiceRightHandleElRef}
                              leftDataAttr={{ 'data-tl-voice-handle': 'left' }}
                              rightDataAttr={{ 'data-tl-voice-handle': 'right' }}
                              leftAriaLabel="Trim start of voice piece"
                              rightAriaLabel="Trim end of voice piece"
                              onLeftPointerDown={(e) => handleVoiceTrimPointerDown(e, sel, 'left')}
                              onRightPointerDown={(e) => handleVoiceTrimPointerDown(e, sel, 'right')}
                              onPointerMove={handleVoiceTrimPointerMove}
                              onPointerUp={(e) => finishVoiceTrim(e, false)}
                              onPointerCancel={(e) => finishVoiceTrim(e, true)}
                            />
                          );
                        })()}
                    </div>
                  )}
                </div>

                {/* Captions track (bottom row, single row only) */}
                <div
                  className="relative"
                  style={{ height: `${captionsH}px`, width: `${fullTrackW}px` }}
                >
                  <div
                    ref={capGhostElRef}
                    aria-hidden="true"
                    style={{ opacity: 0 }}
                    className="pointer-events-none absolute inset-y-0 rounded-[6px] border-[1.5px] border-dashed border-[var(--jx-accent)]/65 bg-[var(--jx-accent)]/10 z-0"
                  />

                  {captionChips.map((chip) => {
                    const key = `${chip.index}-${chip.t0}`;
                    const leftPx = chip.t0 * pxPerSec;
                    const wPx = Math.max(24, chip.dur * pxPerSec - 2);
                    const selected = activeCaptionLine === chip.index;
                    const isMoving = movingCaptionState?.lineIndex === chip.index;
                    return (
                      <button
                        key={key}
                        ref={(el) => {
                          if (el) capChipElMapRef.current.set(chip.index, el);
                          else capChipElMapRef.current.delete(chip.index);
                        }}
                        type="button"
                        data-tl-button="true"
                        onPointerDown={(e) => handleCaptionPointerDown(e, chip)}
                        onClick={(e) => {
                          e.stopPropagation();
                          triggerVibrate();
                          if (selected) {
                            setInternalSelectedCaptionLine(null);
                            onClearSelectedCaption?.();
                          } else {
                            setInternalSelectedCaptionLine(chip.index);
                            onSelectCaption?.(chip.index, chip.t0, chip.t1);
                          }
                        }}
                        aria-pressed={selected}
                        style={{
                          left: `${leftPx}px`,
                          width: `${wPx}px`,
                          backgroundColor: '#5C3D18',
                          borderColor:
                            selected || isMoving
                              ? 'var(--jx-accent)'
                              : 'rgba(227,166,63,0.45)',
                        }}
                        className={`absolute inset-y-0 rounded-[6px] px-2 text-[10.5px] text-[#FFF3DC] truncate whitespace-nowrap text-left flex items-center jx-clip-ring ${
                          isMoving
                            ? 'border-[2px] z-30 shadow-lg'
                            : selected
                              ? 'border-[2px] z-10'
                              : 'border'
                        }`}
                      >
                        {chip.text}
                      </button>
                    );
                  })}

                  {/* Selected caption outer trim handles (shared component) */}
                  {!reorderState &&
                    !disabled &&
                    movingCaptionState === null &&
                    activeCaptionLine !== null &&
                    (() => {
                      const sel = captionChips.find((c) => c.index === activeCaptionLine);
                      if (!sel) return null;
                      const leftPx = sel.t0 * pxPerSec;
                      const wPx = Math.max(24, sel.dur * pxPerSec - 2);
                      return (
                        <SelectionTrimHandles
                          leftPx={leftPx}
                          widthPx={wPx}
                          leftRef={capLeftHandleElRef}
                          rightRef={capRightHandleElRef}
                          leftDataAttr={{ 'data-tl-cap-handle': 'left' }}
                          rightDataAttr={{ 'data-tl-cap-handle': 'right' }}
                          leftAriaLabel={`Trim start of caption ${sel.index + 1}`}
                          rightAriaLabel={`Trim end of caption ${sel.index + 1}`}
                          onLeftPointerDown={(e) => handleCaptionTrimPointerDown(e, sel, 'left')}
                          onRightPointerDown={(e) => handleCaptionTrimPointerDown(e, sel, 'right')}
                          onPointerMove={handleCaptionTrimPointerMove}
                          onPointerUp={(e) => finishCaptionTrim(e, false)}
                          onPointerCancel={(e) => finishCaptionTrim(e, true)}
                        />
                      );
                    })()}

                  <span
                    ref={capTrimDurBadgeRef}
                    aria-hidden="true"
                    style={{ opacity: 0 }}
                    className="pointer-events-none absolute -top-6 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[10px] font-mono font-bold tabular-nums leading-none whitespace-nowrap z-30"
                  />
                </div>

                {/* Thin amber snap guide line */}
                <div
                  ref={snapGuideElRef}
                  aria-hidden="true"
                  style={{ opacity: 0 }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-[1.5px] bg-[var(--jx-accent)] z-40"
                />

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
