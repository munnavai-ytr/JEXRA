'use client';

import { Database } from 'lucide-react';

export function AdminSetupCard({
  compact = false,
  reason = 'not-setup',
  onRetry,
}: {
  compact?: boolean;
  reason?: 'not-setup' | 'not-authorized' | 'offline' | 'other';
  onRetry?: () => void;
}) {
  const title =
    reason === 'not-authorized'
      ? 'Admin permission required'
      : reason === 'offline'
        ? 'Offline — cannot reach Supabase'
        : 'Setup needed — run jexra_usage_setup.sql in Supabase SQL Editor';

  const body =
    reason === 'not-authorized'
      ? 'This account is not authorized to read usage analytics. Confirm is_current_user_admin() returns true.'
      : reason === 'offline'
        ? 'Check your internet connection and tap Retry.'
        : 'Once jexra_usage_setup.sql has been run in your Supabase SQL Editor, AI & Story metrics, exports, funnel, and retention pruning activate automatically. The rest of the Admin Panel continues working normally.';

  if (compact) {
    return (
      <div
        role="status"
        className="rounded-[18px] bg-amber-500/10 border border-amber-500/30 p-3.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200 leading-[1.45]"
      >
        <Database className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold">{title}</p>
          <p className="opacity-90 break-words">{body}</p>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[36px] px-3 rounded-lg bg-amber-500/20 text-[11px] font-semibold shrink-0 hover:bg-amber-500/30"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      role="status"
      className="rounded-[18px] bg-[var(--jx-surface)] border border-amber-500/35 p-6 text-center space-y-3"
    >
      <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center mx-auto">
        <Database className="w-5 h-5" />
      </div>
      <div className="space-y-1 max-w-md mx-auto">
        <h3 className="text-sm font-display font-bold text-[var(--jx-text)]">{title}</h3>
        <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">{body}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50"
        >
          Check again
        </button>
      )}
    </div>
  );
}
