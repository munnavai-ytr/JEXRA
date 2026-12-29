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
import type { ChangeLogEntry } from '@/lib/edit';
import {
  buildCaptionChips,
  buildEditMarks,
  buildSceneBlocks,
  clampPxPerSecond,
  contentWidthPx,
  EDITOR_DEFAULT_PX_PER_SEC,
  pinchZoomPxPerSecond,
  rulerTicks,
  sceneGradientCss,
  scrollLeftForTime,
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
  durationSec: number;
  selectedSceneIndex: number;
  initialTimeSec: number;
  onSeek: (timeSec: number) => void;
  onRequestPause: () => void;
  onSelectScene: (index: number) => void;
  onMarkerClick?: (mark: TimelineEditMark) => void;
}

const GUTTER_W = 28;
const RULER_H = 24;
const VIDEO_H = 56;
const CAPTIONS_H = 36;
const VOICE_H = 40;
const SEEK_INTERVAL_MS = 33;

function pointerDistance(
  a: { x: number; y: number },
  b: { x: number; y: number }
): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export const EditorTimeline = forwardRef<EditorTimelineHandle, EditorTimelineProps>(
  function EditorTimeline(
    {
      spec,
      plan,
      changeLog,
      voicePeaks,
      voiceOffsetSec,
      durationSec,
      selectedSceneIndex,
      initialTimeSec,
      onSeek,
      onRequestPause,
      onSelectScene,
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
    const dragRef = useRef<{ startX: number; startScrollLeft: number } | null>(null);
    const pinchRef = useRef<{
      startDistance: number;
      startPxPerSec: number;
      focusTimeSec: number;
    } | null>(null);
    const seekRafRef = useRef<number | null>(null);
    const pendingSeekRef = useRef<number | null>(null);
    const lastSeekSentTsRef = useRef<number>(0);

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

    useEffect(() => {
      return () => {
        if (seekRafRef.current !== null) {
          window.cancelAnimationFrame(seekRafRef.current);
          seekRafRef.current = null;
        }
      };
    }, []);

    const halfVw = viewportWidth / 2;
    const totalContentW = useMemo(
      () => contentWidthPx(safeDur, pxPerSec, viewportWidth),
      [safeDur, pxPerSec, viewportWidth]
    );
    const trackBodyW = Math.max(1, safeDur * pxPerSec);

    const sceneBlocks = useMemo(() => buildSceneBlocks(spec, plan), [spec, plan]);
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
          if (dragRef.current || pinchRef.current) return;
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

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-tl-button="true"]')) return;

      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      e.currentTarget.setPointerCapture?.(e.pointerId);

      if (pointersRef.current.size === 2) {
        const pts = Array.from(pointersRef.current.values());
        dragRef.current = null;
        pinchRef.current = {
          startDistance: pointerDistance(pts[0], pts[1]),
          startPxPerSec: ppsRef.current,
          focusTimeSec: lastTimeRef.current,
        };
        onRequestPause();
        return;
      }

      if (pointersRef.current.size === 1) {
        onRequestPause();
        dragRef.current = {
          startX: e.clientX,
          startScrollLeft: scrollLeftForTime(lastTimeRef.current, ppsRef.current, safeDur),
        };
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size >= 2 && pinchRef.current) {
        const pts = Array.from(pointersRef.current.values());
        const dist = pointerDistance(pts[0], pts[1]);
        const nextPps = clampPxPerSecond(
          pinchZoomPxPerSecond(
            pinchRef.current.startPxPerSec,
            pinchRef.current.startDistance,
            dist
          )
        );
        if (Math.abs(nextPps - ppsRef.current) >= 0.5) {
          lastTimeRef.current = pinchRef.current.focusTimeSec;
          ppsRef.current = nextPps;
          setPxPerSec(nextPps);
          applyTransformForTime(pinchRef.current.focusTimeSec, nextPps);
        }
        return;
      }

      if (dragRef.current && safeDur > 0) {
        const dx = e.clientX - dragRef.current.startX;
        const nextScrollLeft = dragRef.current.startScrollLeft - dx;
        const nextT = timeForScrollLeft(nextScrollLeft, ppsRef.current, safeDur);
        applyTransformForTime(nextT);
        scheduleSeek(nextT);
      }
    };

    const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) {
        pinchRef.current = null;
      }
      if (pointersRef.current.size === 0 && dragRef.current) {
        dragRef.current = null;
        if (pendingSeekRef.current !== null) {
          scheduleSeek(pendingSeekRef.current, true);
        } else {
          scheduleSeek(lastTimeRef.current, true);
        }
      }
    };

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      if (safeDur <= 0) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 0.5) return;
      onRequestPause();
      const curScroll = scrollLeftForTime(lastTimeRef.current, ppsRef.current, safeDur);
      const nextT = timeForScrollLeft(curScroll + delta, ppsRef.current, safeDur);
      applyTransformForTime(nextT);
      scheduleSeek(nextT);
    };

    const voiceOffsetPx = voiceOffsetSec * pxPerSec;

    return (
      <section
        aria-label="Editor timeline"
        className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] select-none flex flex-col justify-center overflow-hidden"
        style={{ height: 'clamp(190px, 27dvh, 250px)' }}
      >
        <div className="flex items-start w-full">
          {/* Fixed 28px icon gutter */}
          <div
            className="shrink-0 bg-[var(--jx-surface)] border-r border-[var(--jx-border)] flex flex-col items-center text-[var(--jx-text-3)]"
            style={{ width: `${GUTTER_W}px` }}
            aria-hidden="true"
          >
            <div style={{ height: `${RULER_H}px` }} />
            <div className="flex flex-col gap-[6px] py-[8px]">
              <div
                className="flex items-center justify-center"
                style={{ height: `${VIDEO_H}px` }}
              >
                <Film className="w-3.5 h-3.5" />
              </div>
              <div
                className="flex items-center justify-center"
                style={{ height: `${CAPTIONS_H}px` }}
              >
                <Subtitles className="w-3.5 h-3.5" />
              </div>
              <div
                className="flex items-center justify-center"
                style={{ height: `${VOICE_H}px` }}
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
              {/* Ruler (24px) with adaptive ticks and red edit marks */}
              <div
                className="relative border-b border-[var(--jx-border)]"
                style={{ height: `${RULER_H}px`, width: `${trackBodyW}px` }}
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
                            ? 'block w-px h-2 bg-[var(--jx-text-3)]/70'
                            : 'block w-px h-1 bg-[var(--jx-text-3)]/40'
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
                      className="absolute bottom-0 -translate-x-1/2 w-5 h-5 flex items-end justify-center pb-0.5 cursor-pointer z-10"
                    >
                      <span className="block w-1.5 h-1.5 rounded-full bg-[#EF4444]" />
                    </button>
                  );
                })}
              </div>

              {/* Tracks stack */}
              <div
                className="flex flex-col gap-[6px] py-[8px]"
                style={{ width: `${trackBodyW}px` }}
              >
                {/* Video track (56px) */}
                <div className="relative" style={{ height: `${VIDEO_H}px` }}>
                  {sceneBlocks.map((block) => {
                    const leftPx = block.start * pxPerSec;
                    const wPx = Math.max(20, block.dur * pxPerSec - 2);
                    const selected = block.index === selectedSceneIndex;
                    return (
                      <button
                        key={block.id}
                        type="button"
                        data-tl-button="true"
                        onClick={() => onSelectScene(block.index)}
                        style={{
                          left: `${leftPx}px`,
                          width: `${wPx}px`,
                          backgroundImage: sceneGradientCss(block.bgHex),
                        }}
                        aria-label={`Scene ${block.number}: ${block.title}`}
                        aria-pressed={selected}
                        className={`absolute inset-y-0 rounded-lg px-2 text-left overflow-hidden flex flex-col justify-between py-1.5 text-white jx-clip-ring ${
                          selected
                            ? 'jx-clip-selected z-10'
                            : 'border border-white/10'
                        }`}
                      >
                        <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-black/45 text-[10px] font-bold leading-none tabular-nums">
                          {block.number}
                        </span>
                        <span className="text-[11px] font-medium leading-tight truncate drop-shadow-none">
                          {block.title}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Captions track (36px) */}
                <div className="relative" style={{ height: `${CAPTIONS_H}px` }}>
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
                        onClick={() => setSelectedCaptionKey(key)}
                        aria-pressed={selected}
                        style={{
                          left: `${leftPx}px`,
                          width: `${wPx}px`,
                          backgroundColor: 'rgba(227,166,63,0.22)',
                          borderColor: selected
                            ? 'var(--jx-accent)'
                            : 'rgba(227,166,63,0.40)',
                        }}
                        className={`absolute inset-y-0 rounded-lg border px-2 text-[11px] text-[var(--jx-text)] truncate text-left flex items-center jx-clip-ring ${
                          selected ? 'jx-clip-selected z-10' : ''
                        }`}
                      >
                        {chip.text}
                      </button>
                    );
                  })}
                </div>

                {/* Voice track (40px) */}
                <div
                  className="relative rounded-lg border overflow-hidden flex items-center"
                  style={{
                    height: `${VOICE_H}px`,
                    backgroundColor: 'rgba(45,212,191,0.14)',
                    borderColor: 'rgba(45,212,191,0.28)',
                  }}
                >
                  {voicePeaks && voicePeaks.length > 0 ? (
                    <>
                      <div
                        className="w-full h-full flex items-center"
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
                          color="#2dd4bf"
                          transparent
                        />
                      </div>
                      <span className="pointer-events-none absolute left-2 top-1 text-[10px] font-semibold text-teal-200/90 leading-none">
                        Voice
                      </span>
                    </>
                  ) : (
                    <span className="px-2.5 text-[11px] text-[var(--jx-text-3)]">
                      No voice
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Fixed centered amber playhead */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-[2px] bg-[var(--jx-accent)] z-20 jx-playhead-glow"
            >
              <div className="w-2 h-2 rounded-full bg-[var(--jx-accent)] -ml-[3px] jx-playhead-glow" />
            </div>
          </div>
        </div>
      </section>
    );
  }
);
