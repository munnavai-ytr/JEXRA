'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { X } from 'lucide-react';
import {
  clampRectToStage,
  moveRect,
  resizeRectFromCorner,
  type NormalizedRect,
  type ResizeCorner,
} from '@/lib/edit';

interface SelectionBoxProps {
  rect: NormalizedRect;
  disabled?: boolean;
  onCommit: (rect: NormalizedRect) => void;
  onClear: () => void;
}

type DragState =
  | {
      mode: 'move';
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startRect: NormalizedRect;
      stageW: number;
      stageH: number;
    }
  | {
      mode: 'resize';
      corner: ResizeCorner;
      pointerId: number;
      originLeft: number;
      originTop: number;
      startRect: NormalizedRect;
      stageW: number;
      stageH: number;
    };

const CORNERS: readonly { id: ResizeCorner; posClass: string; cursorClass: string; label: string }[] = [
  { id: 'nw', posClass: 'top-0 left-0 -translate-x-1/2 -translate-y-1/2', cursorClass: 'cursor-nwse-resize', label: 'Resize top left' },
  { id: 'ne', posClass: 'top-0 right-0 translate-x-1/2 -translate-y-1/2', cursorClass: 'cursor-nesw-resize', label: 'Resize top right' },
  { id: 'sw', posClass: 'bottom-0 left-0 -translate-x-1/2 translate-y-1/2', cursorClass: 'cursor-nesw-resize', label: 'Resize bottom left' },
  { id: 'se', posClass: 'bottom-0 right-0 translate-x-1/2 translate-y-1/2', cursorClass: 'cursor-nwse-resize', label: 'Resize bottom right' },
];

export function SelectionBox({
  rect,
  disabled = false,
  onCommit,
  onClear,
}: SelectionBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const latestDraftRef = useRef<NormalizedRect | null>(null);
  const rafRef = useRef<number | null>(null);

  const [dragRect, setDragRect] = useState<NormalizedRect | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const bounds = el.getBoundingClientRect();
      if (bounds.width > 0 && bounds.height > 0) {
        setStageSize((prev) =>
          prev.w === bounds.width && prev.h === bounds.height
            ? prev
            : { w: bounds.width, h: bounds.height }
        );
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const scheduleDraft = useCallback((next: NormalizedRect) => {
    latestDraftRef.current = next;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      if (latestDraftRef.current) {
        setDragRect(latestDraftRef.current);
      }
    });
  }, []);

  const clearRaf = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const capturePointer = (target: EventTarget & HTMLElement, pointerId: number) => {
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }
  };

  const releasePointer = (target: EventTarget & HTMLElement, pointerId: number) => {
    try {
      target.releasePointerCapture(pointerId);
    } catch {
      // Ignore release errors
    }
  };

  const startMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

    e.stopPropagation();
    e.preventDefault();

    setStageSize({ w: bounds.width, h: bounds.height });
    const startRect = clampRectToStage(rect);
    dragRef.current = {
      mode: 'move',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect,
      stageW: bounds.width,
      stageH: bounds.height,
    };
    latestDraftRef.current = startRect;
    setDragRect(startRect);
    capturePointer(e.currentTarget, e.pointerId);
  };

  const startResize = (corner: ResizeCorner, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;

    e.stopPropagation();
    e.preventDefault();

    setStageSize({ w: bounds.width, h: bounds.height });
    const startRect = clampRectToStage(rect);
    dragRef.current = {
      mode: 'resize',
      corner,
      pointerId: e.pointerId,
      originLeft: bounds.left,
      originTop: bounds.top,
      startRect,
      stageW: bounds.width,
      stageH: bounds.height,
    };
    latestDraftRef.current = startRect;
    setDragRect(startRect);
    capturePointer(e.currentTarget, e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();

    if (drag.mode === 'move') {
      const dnx = (e.clientX - drag.startClientX) / drag.stageW;
      const dny = (e.clientY - drag.startClientY) / drag.stageH;
      scheduleDraft(moveRect(drag.startRect, dnx, dny));
    } else {
      const pointerNx = (e.clientX - drag.originLeft) / drag.stageW;
      const pointerNy = (e.clientY - drag.originTop) / drag.stageH;
      scheduleDraft(
        resizeRectFromCorner(
          drag.startRect,
          drag.corner,
          pointerNx,
          pointerNy,
          drag.stageW,
          drag.stageH
        )
      );
    }
  };

  const finishDrag = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    dragRef.current = null;
    clearRaf();
    releasePointer(e.currentTarget, e.pointerId);

    const finalRect = latestDraftRef.current;
    latestDraftRef.current = null;
    setDragRect(null);

    if (!cancelled && finalRect) {
      onCommit(finalRect);
    }
  };

  const shown = clampRectToStage(dragRect ?? rect);
  const isPoint = shown.nx0 === shown.nx1 && shown.ny0 === shown.ny1;
  const boxLeftPx = stageSize.w > 0 ? shown.nx0 * stageSize.w : 0;
  const boxTopPx = stageSize.h > 0 ? shown.ny0 * stageSize.h : 0;
  const placeCloseInside = stageSize.w > 0 && (boxTopPx < 32 || boxLeftPx < 32);

  const boxStyle = isPoint
    ? {
        left: `${shown.nx0 * 100}%`,
        top: `${shown.ny0 * 100}%`,
        width: '28px',
        height: '28px',
        transform: 'translate(-50%, -50%)',
        touchAction: 'none' as const,
      }
    : {
        left: `${shown.nx0 * 100}%`,
        top: `${shown.ny0 * 100}%`,
        width: `${(shown.nx1 - shown.nx0) * 100}%`,
        height: `${(shown.ny1 - shown.ny0) * 100}%`,
        touchAction: 'none' as const,
      };

  return (
    <div
      ref={containerRef}
      aria-label="Adjustable selection box"
      className="pointer-events-none absolute inset-0 z-10"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerDown={startMove}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishDrag(e, false)}
        onPointerCancel={(e) => finishDrag(e, true)}
        style={boxStyle}
        className={`absolute rounded-[6px] border-2 border-[var(--jx-accent)] bg-[var(--jx-accent)]/15 ${
          disabled
            ? 'pointer-events-none opacity-55'
            : 'pointer-events-auto cursor-move'
        }`}
      >
        {!disabled &&
          CORNERS.map((corner) => (
            <button
              key={corner.id}
              type="button"
              aria-label={corner.label}
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => startResize(corner.id, e)}
              onPointerMove={handlePointerMove}
              onPointerUp={(e) => finishDrag(e, false)}
              onPointerCancel={(e) => finishDrag(e, true)}
              style={{ touchAction: 'none' }}
              className={`pointer-events-auto absolute ${corner.posClass} w-11 h-11 flex items-center justify-center bg-transparent border-0 ${corner.cursorClass} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-full`}
            >
              <span className="w-3.5 h-3.5 rounded-full bg-white border-2 border-[var(--jx-accent)] shadow-sm" />
            </button>
          ))}

        {!disabled && (
          <button
            type="button"
            aria-label="Clear selection"
            onClick={(e) => {
              e.stopPropagation();
              onClear();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`pointer-events-auto absolute ${
              placeCloseInside ? 'top-0 left-0 -translate-x-1 -translate-y-1' : '-top-10 -left-10'
            } w-11 h-11 flex items-center justify-center bg-transparent border-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-full`}
          >
            <span className="w-7 h-7 rounded-full bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text)] flex items-center justify-center shadow-md">
              <X className="w-3.5 h-3.5" strokeWidth={2.25} />
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
