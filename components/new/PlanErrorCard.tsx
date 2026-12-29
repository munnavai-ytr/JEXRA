'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Check, ChevronRight, Copy } from 'lucide-react';
import type { PlanErrorBanner } from '@/lib/newProject/draftReducer';

export interface PlanErrorCardData extends PlanErrorBanner {
  details?: string;
  lastWorkingModel?: string;
}

interface PlanErrorCardProps {
  error: PlanErrorCardData;
  onRetry: () => void;
  onOpenModelPicker: () => void;
  onSwitchModel?: (modelId: string) => void;
  onDismiss: () => void;
}

export function PlanErrorCard({
  error,
  onRetry,
  onOpenModelPicker,
  onSwitchModel,
  onDismiss,
}: PlanErrorCardProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopyDetails = async () => {
    if (!error.details) return;
    try {
      await navigator.clipboard.writeText(error.details);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const canSwitchToLastWorking = Boolean(error.lastWorkingModel && onSwitchModel);

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="jx-shake rounded-[18px] bg-rose-500/10 border border-rose-500/25 p-4 space-y-3"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
        <p className="text-xs sm:text-sm text-[var(--jx-text)] leading-[1.5] break-words min-w-0">
          {error.message}
        </p>
      </div>

      {/* Max 2 primary buttons + compact link */}
      <div className="flex flex-wrap items-center gap-2">
        {error.action === 'settings_keys' ? (
          <Link
            href="/settings"
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Open API Keys
          </Link>
        ) : error.action === 'model_picker' ? (
          <button
            type="button"
            onClick={onOpenModelPicker}
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Change model
          </button>
        ) : (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Try again
          </button>
        )}

        {canSwitchToLastWorking && error.lastWorkingModel ? (
          <button
            type="button"
            onClick={() => onSwitchModel?.(error.lastWorkingModel!)}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] max-w-full truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Use {error.lastWorkingModel}
          </button>
        ) : (
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Dismiss
          </button>
        )}

        {error.action !== 'model_picker' && (
          <button
            type="button"
            onClick={onOpenModelPicker}
            className="min-h-[44px] px-2 text-xs font-medium text-[var(--jx-text-2)] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg"
          >
            Change model
          </button>
        )}

        {canSwitchToLastWorking && (
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-[44px] px-2 text-xs font-medium text-[var(--jx-text-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg"
          >
            Dismiss
          </button>
        )}
      </div>

      {/* Expandable scrubbed diagnostic details */}
      {error.details && (
        <div className="pt-1 border-t border-rose-500/15">
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((prev) => !prev)}
            className="min-h-[36px] inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-md"
          >
            <ChevronRight
              data-open={detailsOpen ? 'true' : 'false'}
              className="jx-chevron w-3.5 h-3.5"
            />
            <span>Details</span>
          </button>

          {detailsOpen && (
            <div className="jx-accordion-enter mt-2 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 space-y-2">
              <p className="text-[11px] font-mono text-[var(--jx-text-2)] break-all leading-[1.5]">
                {error.details}
              </p>
              <button
                type="button"
                onClick={() => void handleCopyDetails()}
                className="min-h-[36px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[11px] font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {copied ? <Check className="w-3 h-3 jx-pop text-emerald-500" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy details'}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
