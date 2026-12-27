'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, X } from 'lucide-react';
import { composeDirectorSections, composePlanGuides } from '@/lib/packs/compose';
import type { PackV1 } from '@/lib/packs/types';

interface PackImportSheetProps {
  open: boolean;
  pack: PackV1 | null;
  warnings: string[];
  collisionKind: 'none' | 'builtin' | 'user';
  onInstall: (mode: 'fail' | 'replace' | 'keep_both') => void;
  onClose: () => void;
}

export function PackImportSheet({
  open,
  pack,
  warnings,
  collisionKind,
  onInstall,
  onClose,
}: PackImportSheetProps) {
  const [showPrompt, setShowPrompt] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const composed = useMemo(() => {
    if (!pack) return { planGuides: [], directorSections: [] };
    return {
      planGuides: composePlanGuides(pack),
      directorSections: composeDirectorSections(pack),
    };
  }, [pack]);

  if (!open || !pack) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Import video type"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[85vh] flex flex-col rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 px-5 pt-4 pb-3 border-b border-[var(--jx-border)] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-display font-bold text-[var(--jx-text)] truncate">
              Import &ldquo;{pack.name}&rdquo;
            </h2>
            <p className="text-xs font-mono text-[var(--jx-text-3)] mt-0.5">
              {pack.id} · rev {pack.rev}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-w-[40px] min-h-[40px] -mt-1 -mr-1 rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-5 space-y-4">
          {pack.summary && (
            <p className="text-sm text-[var(--jx-text)] leading-relaxed">{pack.summary}</p>
          )}

          {warnings.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-3 space-y-1 text-xs text-amber-700 dark:text-amber-300">
              <p className="font-semibold inline-flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Warnings ({warnings.length})</span>
              </p>
              <ul className="list-disc pl-4 space-y-0.5 text-[var(--jx-text-2)]">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {collisionKind !== 'none' && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-accent)]/40 p-3 text-xs text-[var(--jx-text-2)] leading-relaxed">
              {collisionKind === 'builtin'
                ? 'A built-in video type already uses this ID. Choose Keep both to install it with a new ID.'
                : 'A saved video type already uses this ID. You can replace it or keep both.'}
            </div>
          )}

          <div className="rounded-xl border border-[var(--jx-border)] bg-[var(--jx-surface-2)] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowPrompt((v) => !v)}
              aria-expanded={showPrompt}
              className="w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--jx-text)]"
            >
              <span>What will be sent to the AI</span>
              {showPrompt ? (
                <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)]" />
              ) : (
                <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)]" />
              )}
            </button>
            {showPrompt && (
              <div className="px-3.5 pb-3.5 pt-1 border-t border-[var(--jx-border)] space-y-2.5 text-[11px] font-mono text-[var(--jx-text-2)] whitespace-pre-wrap break-words">
                <p className="text-[10px] font-sans font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
                  Planner guides ({composed.planGuides.length})
                </p>
                {composed.planGuides.map((g, idx) => (
                  <div key={idx} className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2">
                    {g}
                  </div>
                ))}
                <p className="text-[10px] font-sans font-semibold uppercase tracking-wider text-[var(--jx-text-3)] pt-1">
                  Director sections ({composed.directorSections.length})
                </p>
                {composed.directorSections.map((s, idx) => (
                  <div key={idx} className="rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] p-2">
                    {s}
                  </div>
                ))}
              </div>
            )}
          </div>

          {collisionKind === 'none' ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => onInstall('fail')}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold"
              >
                Install
              </button>
            </div>
          ) : collisionKind === 'builtin' ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-medium text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => onInstall('keep_both')}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-sm font-semibold"
              >
                Keep both
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => onInstall('keep_both')}
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Keep both
              </button>
              <button
                type="button"
                onClick={() => onInstall('replace')}
                className="min-h-[44px] px-3 rounded-xl jexra-gradient text-xs font-semibold"
              >
                Replace
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
