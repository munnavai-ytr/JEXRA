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
import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import type { ChangeLogEntry } from '@/lib/edit';
import {
  buildCaptionChips,
  buildEditMarks,
  buildSceneBlocks,
  EDITOR_LONG_VIDEO_THRESHOLD_SEC,
  formatTime,
  timelineWidthPx,
  timeToX,
  xToTime,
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
  onSelectScene: (index: number, startSec: number) => void;
  onMarkerClick?: (mark: TimelineEditMark) => void;
}

const LABEL_COL_W = 54;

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
      onSelectScene,
      onMarkerClick,
    },
    ref
  ) {
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const trackAreaRef = useRef<HTMLDivElement | null>(null);
    const playheadRef = useRef<HTMLDivElement | null>(null);
    const clockRef = useRef<HTMLSpanElement | null>(null);
    const draggingRef = useRef(false);
    const lastTimeRef = useRef(initialTimeSec);
    const [viewportWidth, setViewportWidth] = useState(320);

    const safeDur = durationSec > 0 ? durationSec : 0;
    const isScrollable = safeDur > EDITOR_LONG_VIDEO_THRESHOLD_SEC;

    useEffect(() => {
      const el = scrollRef.current;
      if (!el) return;
      const update = () => {
        const w = Math.max(120, Math.floor(el.clientWidth));
        setViewportWidth(w);
      };
      update();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    const trackWidth = useMemo(
      () => Math.max(120, timelineWidthPx(safeDur, viewportWidth)),
      [safeDur, viewportWidth]
    );

    const sceneBlocks = useMemo(() => buildSceneBlocks(spec, plan), [spec, plan]);
    const captionChips = useMemo(() => buildCaptionChips(spec), [spec]);
    const editMarks = useMemo(
      () => buildEditMarks(changeLog, safeDur),
      [changeLog, safeDur]
    );

    const applyPlayheadDom = useCallback(
      (t: number, allowAutoScroll: boolean) => {
        lastTimeRef.current = t;
        const x = timeToX(t, safeDur, trackWidth);
        if (playheadRef.current) {
          playheadRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
        }
        if (clockRef.current) {
          clockRef.current.textContent = `${formatTime(t)} / ${formatTime(safeDur)}`;
        }
        if (allowAutoScroll && isScrollable && !draggingRef.current && scrollRef.current) {
          const scroller = scrollRef.current;
          const viewW = scroller.clientWidth;
          const left = scroller.scrollLeft;
          const right = left + viewW;
          if (x < left + 24 || x > right - 36) {
            scroller.scrollLeft = Math.max(0, x - viewW * 0.35);
          }
        }
      },
      [safeDur, trackWidth, isScrollable]
    );

    useImperativeHandle(
      ref,
      () => ({
        updatePlayhead: (t: number) => applyPlayheadDom(t, true),
      }),
      [applyPlayheadDom]
    );

    useEffect(() => {
      applyPlayheadDom(lastTimeRef.current, false);
    }, [applyPlayheadDom]);

    const seekFromClientX = useCallback(
      (clientX: number) => {
        const el = trackAreaRef.current;
        if (!el || safeDur <= 0) return;
        const rect = el.getBoundingClientRect();
        const localX = clientX - rect.left;
        const t = xToTime(localX, safeDur, trackWidth);
        applyPlayheadDom(t, false);
        onSeek(t);
      },
      [safeDur, trackWidth, applyPlayheadDom, onSeek]
    );

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-tl-button="true"]')) return;
      draggingRef.current = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      seekFromClientX(e.clientX);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      seekFromClientX(e.clientX);
    };

    const handlePointerUp = () => {
      draggingRef.current = false;
    };

    const voiceOffsetPx =
      safeDur > 0 ? (voiceOffsetSec / safeDur) * trackWidth : 0;

    return (
      <section
        aria-label="Editor timeline"
        className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] select-none"
      >
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--jx-border)] text-[11px]">
          <span className="font-semibold text-[var(--jx-text-2)]">Timeline</span>
          <span
            ref={clockRef}
            className="font-mono tabular-nums text-[var(--jx-text-2)]"
          >
            {formatTime(initialTimeSec)} / {formatTime(safeDur)}
          </span>
        </div>

        <div className="flex items-stretch">
          {/* Fixed track labels column */}
          <div
            className="shrink-0 bg-[var(--jx-surface)] border-r border-[var(--jx-border)] flex flex-col text-[10px] font-medium text-[var(--jx-text-3)]"
            style={{ width: `${LABEL_COL_W}px` }}
          >
            <div className="h-3.5 px-1.5 flex items-center" aria-hidden="true" />
            <div className="h-11 px-1.5 flex items-center">Video</div>
            <div className="h-8 px-1.5 flex items-center border-t border-[var(--jx-border)]">
              Text
            </div>
            <div className="h-10 px-1.5 flex items-center border-t border-[var(--jx-border)]">
              Voice
            </div>
          </div>

          {/* Scrollable tracks area */}
          <div
            ref={scrollRef}
            className={`flex-1 min-w-0 ${
              isScrollable ? 'overflow-x-auto overflow-y-hidden' : 'overflow-hidden'
            }`}
          >
            <div
              ref={trackAreaRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="relative touch-pan-x"
              style={{ width: `${trackWidth}px` }}
            >
              {/* Edit marks strip */}
              <div className="relative h-3.5 bg-[var(--jx-surface)]">
                {editMarks.map((mark) => (
                  <button
                    key={mark.id}
                    type="button"
                    data-tl-button="true"
                    aria-label={mark.ariaLabel}
                    onClick={() => {
                      applyPlayheadDom(mark.t0, false);
                      onSeek(mark.t0);
                      onMarkerClick?.(mark);
                    }}
                    style={{
                      left: `${mark.leftPct}%`,
                      width: `${Math.max(1.5, mark.widthPct)}%`,
                    }}
                    className="absolute top-1 h-1.5 rounded-full bg-[#EF4444]"
                  />
                ))}
              </div>

              {/* Video track (scene blocks) */}
              <div className="relative h-11 bg-[var(--jx-surface-2)]/60 flex items-center">
                {sceneBlocks.map((block) => {
                  const leftPx = timeToX(block.start, safeDur, trackWidth);
                  const wPx = Math.max(
                    18,
                    timeToX(block.end, safeDur, trackWidth) - leftPx
                  );
                  const selected = block.index === selectedSceneIndex;
                  return (
                    <button
                      key={block.id}
                      type="button"
                      data-tl-button="true"
                      onClick={() => {
                        applyPlayheadDom(block.start, false);
                        onSelectScene(block.index, block.start);
                      }}
                      style={{
                        left: `${leftPx}px`,
                        width: `${Math.max(8, wPx - 2)}px`,
                        backgroundColor: block.bgHex,
                      }}
                      aria-label={`Scene ${block.number}: ${block.title}`}
                      aria-pressed={selected}
                      className={`absolute top-1 bottom-1 rounded-md px-1.5 text-left overflow-hidden flex flex-col justify-center text-white ${
                        selected
                          ? 'ring-2 ring-[var(--jx-accent)] z-10'
                          : 'border border-white/10'
                      }`}
                    >
                      <span className="text-[10px] font-bold leading-tight truncate">
                        {block.number}. {block.title}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Captions track */}
              <div className="relative h-8 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] overflow-hidden">
                {captionChips.map((chip) => {
                  const leftPx = timeToX(chip.t0, safeDur, trackWidth);
                  const wPx = Math.max(
                    24,
                    timeToX(chip.t1, safeDur, trackWidth) - leftPx
                  );
                  return (
                    <button
                      key={`${chip.index}-${chip.t0}`}
                      type="button"
                      data-tl-button="true"
                      onClick={() => {
                        applyPlayheadDom(chip.t0, false);
                        onSeek(chip.t0);
                      }}
                      style={{
                        left: `${leftPx}px`,
                        width: `${Math.max(16, wPx - 2)}px`,
                      }}
                      className="absolute top-1 bottom-1 rounded bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-1.5 text-[10px] text-[var(--jx-text)] truncate text-left leading-none flex items-center"
                    >
                      {chip.text}
                    </button>
                  );
                })}
              </div>

              {/* Voice track */}
              <div className="relative h-10 border-t border-[var(--jx-border)] bg-[var(--jx-surface-2)]/40 overflow-hidden flex items-center">
                {voicePeaks && voicePeaks.length > 0 ? (
                  <div
                    className="w-full px-0.5"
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
                    />
                  </div>
                ) : (
                  <span className="px-2 text-[11px] text-[var(--jx-text-3)]">
                    No voice
                  </span>
                )}
              </div>

              {/* Amber playhead line (moved via ref/transform, zero React re-renders per frame) */}
              <div
                ref={playheadRef}
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 left-0 w-[2px] bg-[var(--jx-accent)] z-20 will-change-transform"
              >
                <div className="w-2.5 h-2.5 -ml-[4px] rounded-b-sm bg-[var(--jx-accent)]" />
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }
);
