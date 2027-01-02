'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import type { ToastItem } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';
import {
  isSameToast,
  olderToastIds,
  pickVisibleToast,
  toastDurationMs,
} from '@/lib/ui/toastPolicy';

const EXIT_MS = 150;
const SWIPE_DISMISS_PX = 40;
const FLING_VELOCITY_PX_PER_MS = 0.45;
const FLING_MIN_PX = 16;

export function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  const visible = pickVisibleToast(toasts);
  const visibleId = visible?.id ?? null;

  const [exitingId, setExitingId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragStartRef = useRef<{ y: number; t: number; pointerId: number } | null>(null);
  const lastVisibleRef = useRef<ToastItem | null>(null);
  const swipedRef = useRef(false);

  // Dismiss any older queued toasts so only one stays active.
  useEffect(() => {
    const stale = olderToastIds(toasts);
    if (stale.length === 0) return;
    for (const id of stale) {
      dismissToast(id);
    }
  }, [toasts, dismissToast]);

  const clearAutoTimer = useCallback(() => {
    if (autoTimerRef.current !== null) {
      clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }, []);

  const clearExitTimer = useCallback(() => {
    if (exitTimerRef.current !== null) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
  }, []);

  const beginDismiss = useCallback(
    (id: string) => {
      clearAutoTimer();
      setExitingId((prev) => (prev === id ? prev : id));
      clearExitTimer();
      exitTimerRef.current = setTimeout(() => {
        exitTimerRef.current = null;
        setExitingId((prev) => (prev === id ? null : prev));
        setDragY(0);
        setDragging(false);
        dismissToast(id);
      }, EXIT_MS);
    },
    [clearAutoTimer, clearExitTimer, dismissToast]
  );

  // Clean up timers on unmount.
  useEffect(() => {
    return () => {
      clearAutoTimer();
      clearExitTimer();
    };
  }, [clearAutoTimer, clearExitTimer]);

  // Reset drag/exit state when a new toast arrives (including rapid same-toast repeats).
  useEffect(() => {
    if (!visible) {
      lastVisibleRef.current = null;
      return;
    }
    const prev = lastVisibleRef.current;
    if (!prev || prev.id !== visible.id || isSameToast(prev, visible)) {
      if (prev && prev.id !== visible.id) {
        clearExitTimer();
        setExitingId(null);
        setDragY(0);
        setDragging(false);
        setPaused(false);
      }
      lastVisibleRef.current = visible;
    }
  }, [visible, clearExitTimer]);

  // Auto-dismiss timer; pauses while pressed or dragged.
  useEffect(() => {
    clearAutoTimer();
    if (!visible || !visibleId || exitingId === visibleId || paused || dragging) {
      return;
    }
    const ms = toastDurationMs(visible);
    if (ms === null) return;
    autoTimerRef.current = setTimeout(() => {
      autoTimerRef.current = null;
      beginDismiss(visibleId);
    }, ms);
    return clearAutoTimer;
  }, [visible, visibleId, exitingId, paused, dragging, clearAutoTimer, beginDismiss]);

  if (!visible) return null;

  const isExiting = exitingId === visible.id;
  const hasAction = Boolean(visible.actionLabel && visible.onAction);

  const Icon =
    visible.type === 'success'
      ? CheckCircle2
      : visible.type === 'error' || visible.type === 'warning'
        ? AlertCircle
        : Info;

  const iconColor =
    visible.type === 'success'
      ? 'text-emerald-500'
      : visible.type === 'warning'
        ? 'text-amber-500'
        : visible.type === 'error'
          ? 'text-rose-500'
          : 'text-sky-500';

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    swipedRef.current = false;
    setPaused(true);
    dragStartRef.current = { y: e.clientY, t: Date.now(), pointerId: e.pointerId };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors on synthetic events
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const dy = e.clientY - start.y;
    if (dy > 4) {
      swipedRef.current = true;
      setDragging(true);
      setDragY(dy);
    } else if (dy <= 0 && dragging) {
      setDragY(0);
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start || start.pointerId !== e.pointerId) return;
    const dy = e.clientY - start.y;
    const dt = Math.max(1, Date.now() - start.t);
    const vy = dy / dt;
    setPaused(false);

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors
    }

    if (dy > SWIPE_DISMISS_PX || (vy > FLING_VELOCITY_PX_PER_MS && dy > FLING_MIN_PX)) {
      setDragging(false);
      beginDismiss(visible.id);
      return;
    }

    setDragging(false);
    setDragY(0);
  };

  const handlePillClick = () => {
    if (swipedRef.current) {
      swipedRef.current = false;
      return;
    }
    if (!hasAction) {
      beginDismiss(visible.id);
    }
  };

  const handleActionClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const action = visible.onAction;
    clearAutoTimer();
    clearExitTimer();
    setExitingId(null);
    setDragY(0);
    setDragging(false);
    dismissToast(visible.id);
    action?.();
  };

  return (
    <div
      aria-live="polite"
      className="fixed inset-x-0 z-[80] flex justify-center px-3 pointer-events-none"
      style={{ bottom: 'calc(env(safe-area-inset-bottom) + 84px)' }}
    >
      <div
        key={visible.id}
        role={visible.type === 'error' ? 'alert' : 'status'}
        onClick={handlePillClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        style={{
          touchAction: 'pan-x',
          ...(dragY > 0 ? { transform: `translate3d(0, ${dragY}px, 0)` } : {}),
        }}
        className={`${
          isExiting ? 'jx-toast-out' : 'jx-toast-in'
        } pointer-events-auto max-w-[min(92vw,360px)] min-h-[44px] rounded-2xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] shadow-lg shadow-black/25 px-3.5 py-2.5 flex items-center gap-2.5 select-none ${
          hasAction ? '' : 'cursor-pointer'
        }`}
      >
        <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} strokeWidth={2} />
        <div className="flex-1 min-w-0">
          <p className="text-[13px] font-medium text-[var(--jx-text)] leading-[1.35] line-clamp-2">
            {visible.title}
          </p>
          {visible.message && (
            <p className="mt-0.5 text-[12px] text-[var(--jx-text-2)] leading-[1.35] line-clamp-2">
              {visible.message}
            </p>
          )}
        </div>
        {hasAction && (
          <button
            type="button"
            onClick={handleActionClick}
            className="shrink-0 min-h-[44px] min-w-[44px] -my-2 -mr-1.5 px-2 flex items-center justify-center text-[13px] font-semibold text-[var(--jx-accent)] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-xl"
          >
            {visible.actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}
