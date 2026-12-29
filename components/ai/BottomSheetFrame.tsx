'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { isUiMotionActive } from '@/lib/gfx/uiMotionPref';

interface BottomSheetFrameProps {
  open: boolean;
  title: string;
  subtitle?: string;
  busy?: boolean;
  onClose: () => void;
  maxWidthClass?: string;
  headerLeft?: React.ReactNode;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function BottomSheetFrame({
  open,
  title,
  subtitle,
  busy = false,
  onClose,
  maxWidthClass = 'max-w-lg',
  headerLeft,
  headerRight,
  footer,
  children,
}: BottomSheetFrameProps) {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  const dragStartRef = useRef<{ y: number; t: number } | null>(null);

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) {
      setExiting(true);
      setDragging(false);
      setDragY(0);
    } else {
      setExiting(false);
    }
  }

  useEffect(() => {
    if (!exiting) return;
    const delay = isUiMotionActive() ? 165 : 0;
    const t = window.setTimeout(() => setExiting(false), delay);
    return () => window.clearTimeout(t);
  }, [exiting]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open && !exiting) return null;

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busy || exiting) return;
    dragStartRef.current = { y: e.clientY, t: performance.now() };
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    setDragY(Math.max(0, e.clientY - dragStartRef.current.y));
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) {
      setDragging(false);
      setDragY(0);
      return;
    }
    const dy = Math.max(0, e.clientY - start.y);
    const dt = Math.max(1, performance.now() - start.t);
    const vel = dy / dt;
    setDragging(false);
    setDragY(0);
    if (dy > 80 || vel > 0.45) {
      onClose();
    }
  };

  return (
    <div
      className={`${
        exiting ? 'jx-backdrop-exit pointer-events-none' : 'jx-backdrop-enter'
      } fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={() => {
        if (!busy && !exiting) onClose();
      }}
    >
      <div
        className={`${
          exiting ? 'jx-sheet-exit' : 'jx-sheet-enter'
        } w-full ${maxWidthClass} max-h-[88dvh] flex flex-col rounded-t-[16px] sm:rounded-[16px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden`}
        style={{
          paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
          transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
          transition: dragging ? 'none' : 'transform 180ms var(--jx-ease-out)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          className="pt-3 pb-1 flex justify-center cursor-grab active:cursor-grabbing touch-none sm:hidden shrink-0"
        >
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        <div className="px-4 sm:px-5 pt-2 pb-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {headerLeft}
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-display font-bold text-[var(--jx-text)] leading-[1.35] truncate">
                {title}
              </h2>
              {subtitle && (
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.35] truncate mt-0.5">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={onClose}
              disabled={busy || exiting}
              aria-label="Close"
              className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4">
          {children}
        </div>

        {footer && (
          <div className="px-4 sm:px-5 pt-3 pb-1 border-t border-[var(--jx-border)] shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
