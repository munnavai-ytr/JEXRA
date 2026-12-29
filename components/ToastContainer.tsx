'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { isUiMotionActive } from '@/lib/gfx/uiMotionPref';
import { useAppStore } from '@/store/useAppStore';

export function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);
  const [exitingIds, setExitingIds] = useState<Record<string, true>>({});
  const timersRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      Object.values(timers).forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const handleDismiss = (id: string) => {
    if (!isUiMotionActive()) {
      dismissToast(id);
      return;
    }
    if (exitingIds[id]) return;
    setExitingIds((prev) => ({ ...prev, [id]: true }));
    const t = window.setTimeout(() => {
      delete timersRef.current[id];
      setExitingIds((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      dismissToast(id);
    }, 145);
    timersRef.current[id] = t;
  };

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-4 right-4 left-4 md:left-auto md:w-96 z-50 flex flex-col gap-2 pointer-events-none"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.type === 'success'
            ? CheckCircle2
            : toast.type === 'error' || toast.type === 'warning'
              ? AlertCircle
              : Info;

        const iconColor =
          toast.type === 'success'
            ? 'text-emerald-500'
            : toast.type === 'warning'
              ? 'text-amber-400'
              : toast.type === 'error'
                ? 'text-rose-500'
                : 'text-sky-400';

        const isExiting = Boolean(exitingIds[toast.id]);

        return (
          <div
            key={toast.id}
            role="status"
            className={`${
              isExiting ? 'jx-toast-exit' : 'jx-toast-enter'
            } pointer-events-auto flex items-start gap-3 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 shadow-xl shadow-black/20`}
          >
            <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${iconColor}`} />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.45]">
                {toast.title}
              </p>
              {toast.message && (
                <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {toast.message}
                </p>
              )}
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    toast.onAction?.();
                    handleDismiss(toast.id);
                  }}
                  className="mt-2 min-h-[44px] px-3.5 rounded-xl jexra-gradient text-zinc-950 text-xs font-semibold"
                >
                  {toast.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="min-h-[44px] min-w-[44px] -my-2 -mr-2 flex items-center justify-center rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors duration-150"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
