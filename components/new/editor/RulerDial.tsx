'use client';

import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

interface RulerDialProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  defaultValue: number;
  majorEvery?: number;
  pxPerUnit?: number;
  snapRadius?: number;
  disabled?: boolean;
  ariaLabel: string;
  valueText?: string;
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
  onCancel?: (restoreValue: number) => void;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

export function RulerDial({
  min,
  max,
  step = 1,
  value,
  defaultValue,
  majorEvery = 10,
  pxPerUnit = 5,
  snapRadius = 2,
  disabled = false,
  ariaLabel,
  valueText,
  onPreview,
  onCommit,
  onCancel,
}: RulerDialProps) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startValue: number;
    lastValue: number;
  } | null>(null);
  const pendingRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  const onPreviewRef = useRef(onPreview);
  const onCommitRef = useRef(onCommit);
  const onCancelRef = useRef(onCancel);

  useEffect(() => {
    onPreviewRef.current = onPreview;
  }, [onPreview]);

  useEffect(() => {
    onCommitRef.current = onCommit;
  }, [onCommit]);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  const clearRaf = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingRef.current = null;
  }, []);

  useEffect(() => {
    return clearRaf;
  }, [clearRaf]);

  const quantize = useCallback(
    (raw: number, allowSnap: boolean): number => {
      const clamped = clamp(raw, min, max);
      const stepped = Math.round((clamped - min) / step) * step + min;
      const safe = clamp(Math.round(stepped * 1000) / 1000, min, max);
      if (allowSnap && Math.abs(safe - defaultValue) <= snapRadius) {
        return defaultValue;
      }
      return safe;
    },
    [min, max, step, defaultValue, snapRadius]
  );

  const schedulePreview = useCallback((nextVal: number) => {
    pendingRef.current = nextVal;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      if (pendingRef.current !== null) {
        const val = pendingRef.current;
        pendingRef.current = null;
        onPreviewRef.current(val);
      }
    });
  }, []);

  const capturePointer = (el: HTMLElement, pointerId: number) => {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic pointer capture failures
    }
  };

  const releasePointer = (el: HTMLElement, pointerId: number) => {
    try {
      if (el.hasPointerCapture?.(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore synthetic pointer release failures
    }
  };

  const safeValue = clamp(value, min, max);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    clearRaf();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startValue: safeValue,
      lastValue: safeValue,
    };
    capturePointer(e.currentTarget, e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();

    const deltaX = e.clientX - drag.startX;
    // Drag left (negative deltaX) => value goes up
    const rawNext = drag.startValue - deltaX / pxPerUnit;
    const nextVal = quantize(rawNext, true);
    if (nextVal !== drag.lastValue) {
      drag.lastValue = nextVal;
      schedulePreview(nextVal);
    }
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();
    dragRef.current = null;
    clearRaf();
    releasePointer(e.currentTarget, e.pointerId);

    if (cancelled) {
      if (onCancelRef.current) {
        onCancelRef.current(drag.startValue);
      } else {
        onPreviewRef.current(drag.startValue);
      }
      return;
    }

    if (drag.lastValue !== drag.startValue) {
      onCommitRef.current(drag.lastValue);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const mult = e.shiftKey ? majorEvery : 1;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      next = quantize(safeValue + step * mult, false);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      next = quantize(safeValue - step * mult, false);
    } else if (e.key === 'Home') {
      next = min;
    } else if (e.key === 'End') {
      next = max;
    }
    if (next === null) return;
    e.preventDefault();
    if (next !== safeValue) {
      onPreviewRef.current(next);
      onCommitRef.current(next);
    }
  };

  const trackWidthPx = Math.max(1, (max - min) * pxPerUnit + 1);
  const translateXPx = -(safeValue - min) * pxPerUnit;
  const minorPeriod = pxPerUnit;
  const majorPeriod = pxPerUnit * majorEvery;

  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={safeValue}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishDrag(e, false)}
      onPointerCancel={(e) => finishDrag(e, true)}
      onKeyDown={handleKeyDown}
      style={{
        touchAction: 'none',
        maskImage:
          'linear-gradient(to right, transparent 0%, black 22%, black 78%, transparent 100%)',
        WebkitMaskImage:
          'linear-gradient(to right, transparent 0%, black 22%, black 78%, transparent 100%)',
      }}
      className={`relative flex-1 min-w-0 h-11 overflow-hidden select-none rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
        disabled ? 'opacity-40 cursor-default' : 'cursor-ew-resize'
      }`}
    >
      {/* Minor ticks (1px every unit, 9px tall) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-2 left-1/2 h-[9px] will-change-transform"
        style={{
          width: `${trackWidthPx}px`,
          transform: `translate3d(${translateXPx}px, 0, 0)`,
          backgroundImage: `repeating-linear-gradient(to right, rgba(255,255,255,0.28) 0px, rgba(255,255,255,0.28) 1px, transparent 1px, transparent ${minorPeriod}px)`,
        }}
      />

      {/* Major ticks (1px every 10 units, 17px tall, brighter) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-2 left-1/2 h-[17px] will-change-transform"
        style={{
          width: `${trackWidthPx}px`,
          transform: `translate3d(${translateXPx}px, 0, 0)`,
          backgroundImage: `repeating-linear-gradient(to right, rgba(255,255,255,0.72) 0px, rgba(255,255,255,0.72) 1px, transparent 1px, transparent ${majorPeriod}px)`,
        }}
      />

      {/* Fixed center amber indicator */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 w-[2px] h-6 rounded-full bg-[var(--jx-accent)]"
      />
    </div>
  );
}
