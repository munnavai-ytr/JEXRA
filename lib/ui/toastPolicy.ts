import type { ToastItem } from '@/lib/types';

export const STORE_DEFAULT_TOAST_MS = 4500;
export const SHORT_TOAST_MS = 2600;
export const ACTION_TOAST_MS = 5000;
export const WARN_ERROR_TOAST_MS = 4500;

export type ToastTimingInput = Pick<ToastItem, 'type' | 'durationMs' | 'actionLabel' | 'onAction'>;

export function toastDurationMs(toast: ToastTimingInput): number | null {
  if (toast.durationMs === 0) return null;
  if (
    typeof toast.durationMs === 'number' &&
    Number.isFinite(toast.durationMs) &&
    toast.durationMs > 0 &&
    toast.durationMs !== STORE_DEFAULT_TOAST_MS
  ) {
    return toast.durationMs;
  }
  if (toast.actionLabel && toast.onAction) {
    return ACTION_TOAST_MS;
  }
  if (toast.type === 'success' || toast.type === 'info') {
    return SHORT_TOAST_MS;
  }
  return WARN_ERROR_TOAST_MS;
}

export function pickVisibleToast<T extends { id: string }>(toasts: readonly T[]): T | null {
  if (toasts.length === 0) return null;
  return toasts[toasts.length - 1] ?? null;
}

export function olderToastIds<T extends { id: string }>(toasts: readonly T[]): string[] {
  if (toasts.length <= 1) return [];
  return toasts.slice(0, -1).map((t) => t.id);
}

export function isSameToast(
  a: Pick<ToastItem, 'type' | 'title'> | null | undefined,
  b: Pick<ToastItem, 'type' | 'title'> | null | undefined
): boolean {
  if (!a || !b) return false;
  return a.type === b.type && a.title === b.title;
}
