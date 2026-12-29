'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, X } from 'lucide-react';
import { isUiMotionActive } from '@/lib/gfx/uiMotionPref';

export function SettingsGroup({
  label,
  children,
  className = '',
  style,
}: {
  label?: string;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <section className={`space-y-2 ${className}`} style={style}>
      {label && (
        <h2 className="px-2 text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
          {label}
        </h2>
      )}
      <div
        role="list"
        className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden divide-y divide-[var(--jx-border)]"
      >
        {children}
      </div>
    </section>
  );
}

interface SettingsRowProps {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  value?: string;
  badge?: React.ReactNode;
  onClick?: () => void;
  rightSlot?: React.ReactNode;
  destructive?: boolean;
  showChevron?: boolean;
  ariaLabel?: string;
}

export const SettingsRow = memo(function SettingsRow({
  icon,
  title,
  subtitle,
  value,
  badge,
  onClick,
  rightSlot,
  destructive = false,
  showChevron = true,
  ariaLabel,
}: SettingsRowProps) {
  const content = (
    <div className="flex items-center justify-between gap-3 w-full min-w-0">
      <div className="flex items-center gap-3 min-w-0 flex-1">
        {icon && (
          <div className="w-8 h-8 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
            {icon}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`text-sm font-medium leading-[1.45] truncate ${
                destructive
                  ? 'text-rose-500 dark:text-rose-400'
                  : 'text-[var(--jx-text)]'
              }`}
            >
              {title}
            </span>
            {badge}
          </div>
          {subtitle && (
            <p className="text-xs text-[var(--jx-text-2)] leading-[1.45] truncate mt-0.5">
              {subtitle}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0 max-w-[48%]">
        {value && (
          <span className="text-xs text-[var(--jx-text-2)] leading-[1.4] truncate">
            {value}
          </span>
        )}
        {rightSlot}
        {onClick && showChevron && !rightSlot && (
          <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
        )}
      </div>
    </div>
  );

  if (onClick) {
    return (
      <div role="listitem">
        <button
          type="button"
          onClick={onClick}
          aria-label={ariaLabel || title}
          className="w-full min-h-[52px] px-4 py-3 text-left flex items-center hover:bg-[var(--jx-surface-2)]/65 active:scale-[0.985] transition-transform duration-100 ease-out motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
        >
          {content}
        </button>
      </div>
    );
  }

  return (
    <div role="listitem" className="w-full min-h-[52px] px-4 py-3 flex items-center">
      {content}
    </div>
  );
});

export const SpringSwitch = memo(function SpringSwitch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="min-w-[52px] min-h-[44px] inline-flex items-center justify-end shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-xl"
    >
      <span
        className={`relative inline-flex h-7 w-12 items-center rounded-full border transition-colors duration-200 ease-out motion-reduce:transition-none ${
          checked
            ? 'bg-[var(--jx-accent)] border-[var(--jx-accent)]'
            : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)]'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 rounded-full shadow-sm transition-transform duration-200 motion-reduce:transition-none ${
            checked ? 'bg-[var(--jx-on-accent)]' : 'bg-[var(--jx-text-2)]'
          }`}
          style={{
            transform: checked ? 'translate3d(24px, 0, 0)' : 'translate3d(3px, 0, 0)',
            transitionTimingFunction: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
          }}
        />
      </span>
    </button>
  );
});

export function SmoothAccordion({
  open,
  children,
}: {
  open: boolean;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="jx-accordion-enter" aria-hidden={false}>
      {children}
    </div>
  );
}

interface SubScreenShellProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onBack: () => void;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}

export function SubScreenShell({
  open,
  title,
  subtitle,
  onBack,
  headerRight,
  children,
}: SubScreenShellProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<{
    active: boolean;
    lockedHorizontal: boolean;
    startX: number;
    startY: number;
    startTime: number;
    lastX: number;
  } | null>(null);

  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onBack]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!open || e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = containerRef.current?.getBoundingClientRect();
    const localX = rect ? e.clientX - rect.left : e.clientX;
    // Left-edge swipe back gesture (28px edge zone)
    if (localX > 28) return;
    gestureRef.current = {
      active: true,
      lockedHorizontal: false,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      lastX: e.clientX,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || !g.active) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (!g.lockedHorizontal) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        gestureRef.current = null;
        setDragging(false);
        setDragOffsetX(0);
        return;
      }
      if (dx > 8) {
        g.lockedHorizontal = true;
        setDragging(true);
      } else {
        return;
      }
    }
    g.lastX = e.clientX;
    setDragOffsetX(Math.max(0, dx));
  };

  const finishSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g || !g.lockedHorizontal) {
      setDragging(false);
      setDragOffsetX(0);
      return;
    }
    const dx = Math.max(0, e.clientX - g.startX);
    const dt = Math.max(1, performance.now() - g.startTime);
    const velocity = dx / dt;
    setDragging(false);
    setDragOffsetX(0);
    if (dx > 78 || velocity > 0.45) {
      onBack();
    }
  };

  const computedTransform = open
    ? `translate3d(${dragOffsetX}px, 0, 0)`
    : 'translate3d(100%, 0, 0)';

  return (
    <div
      ref={containerRef}
      aria-hidden={!open}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishSwipe}
      onPointerCancel={finishSwipe}
      className={`fixed inset-0 z-40 md:left-64 bg-[var(--jx-page)] flex flex-col motion-reduce:transition-none ${
        open ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      style={{
        transform: computedTransform,
        opacity: open ? Math.max(0.25, 1 - dragOffsetX / 480) : 0,
        transition: dragging
          ? 'none'
          : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 240ms ease-out',
        touchAction: 'pan-y',
      }}
    >
      {/* Top Sub-screen Header */}
      <header className="shrink-0 bg-[var(--jx-surface)] border-b border-[var(--jx-border)] px-3 sm:px-6 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Settings"
            className="min-w-[44px] min-h-[44px] -ml-1 rounded-xl flex items-center justify-center text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] active:scale-95 transition-transform duration-100 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-base sm:text-lg font-display font-bold text-[var(--jx-text)] leading-[1.35] truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="text-xs text-[var(--jx-text-2)] leading-[1.4] truncate">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {headerRight && <div className="shrink-0">{headerRight}</div>}
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto overscroll-contain">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 pb-28 md:pb-12">
          {open ? children : null}
        </div>
      </div>
    </div>
  );
}

interface ConfirmBottomSheetProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmBottomSheet({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = true,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmBottomSheetProps) {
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
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open && !exiting) return null;

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busy || exiting) return;
    dragStartRef.current = { y: e.clientY, t: performance.now() };
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dy = Math.max(0, e.clientY - dragStartRef.current.y);
    setDragY(dy);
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
    if (dy > 76 || vel > 0.45) {
      onCancel();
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
        if (!busy && !exiting) onCancel();
      }}
    >
      <div
        className={`${
          exiting ? 'jx-sheet-exit' : 'jx-sheet-enter'
        } w-full max-w-sm rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden`}
        style={{
          paddingBottom: 'max(16px, env(safe-area-inset-bottom))',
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
          className="pt-3 pb-1 flex justify-center cursor-grab active:cursor-grabbing touch-none sm:hidden"
        >
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <h2 className="text-base font-display font-semibold text-[var(--jx-text)] leading-[1.4]">
                {title}
              </h2>
              <p className="text-xs sm:text-sm text-[var(--jx-text-2)] leading-[1.5] break-words">
                {description}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              disabled={busy || exiting}
              aria-label="Close dialog"
              className="min-w-[44px] min-h-[44px] -mt-2 -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy || exiting}
              onClick={onCancel}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={busy || exiting}
              onClick={onConfirm}
              className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                destructive
                  ? 'bg-rose-500/15 border border-rose-500/30 text-rose-500 dark:text-rose-400'
                  : 'jexra-gradient'
              }`}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
