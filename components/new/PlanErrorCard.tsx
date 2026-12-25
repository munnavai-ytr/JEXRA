'use client';

import Link from 'next/link';
import { AlertCircle } from 'lucide-react';
import type { PlanErrorBanner } from '@/lib/newProject/draftReducer';

interface PlanErrorCardProps {
  error: PlanErrorBanner;
  onRetry: () => void;
  onOpenModelPicker: () => void;
  onDismiss: () => void;
}

export function PlanErrorCard({
  error,
  onRetry,
  onOpenModelPicker,
  onDismiss,
}: PlanErrorCardProps) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="rounded-[18px] bg-rose-500/10 border border-rose-500/25 p-4 space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
        <p className="text-xs sm:text-sm text-[var(--jx-text)] leading-[1.5] break-words">
          {error.message}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {error.action === 'settings_keys' && (
          <Link
            href="/settings"
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Open API Keys
          </Link>
        )}
        {error.action === 'model_picker' && (
          <button
            type="button"
            onClick={onOpenModelPicker}
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Change model
          </button>
        )}
        {error.action === 'retry' && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Try again
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
