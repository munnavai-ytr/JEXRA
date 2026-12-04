'use client';

import { useEffect, useState } from 'react';
import { RotateCcw, Sparkles, X } from 'lucide-react';

interface SkillProjectDetailsModalProps {
  open: boolean;
  projectTitle: string;
  skillNameSnapshot?: string;
  skillPromptSnapshot?: string;
  originalInputText?: string;
  polishedInputText?: string;
  onGenerateWithoutSkill?: () => void;
  onClose: () => void;
}

export function SkillProjectDetailsModal({
  open,
  projectTitle,
  skillNameSnapshot,
  skillPromptSnapshot,
  originalInputText,
  polishedInputText,
  onGenerateWithoutSkill,
  onClose,
}: SkillProjectDetailsModalProps) {
  const [viewMode, setViewMode] = useState<'polished' | 'original'>(
    polishedInputText ? 'polished' : 'original'
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const hasDiff = Boolean(
    originalInputText &&
      polishedInputText &&
      originalInputText.trim() !== polishedInputText.trim()
  );
  const shownText =
    viewMode === 'polished'
      ? polishedInputText || originalInputText || ''
      : originalInputText || polishedInputText || '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4 transition-opacity duration-200 ease-out motion-reduce:transition-none"
      role="dialog"
      aria-modal="true"
      aria-label="Skill input comparison"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88vh] rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--jx-border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-[var(--jx-text)] truncate">
              {projectTitle || 'Project Skill Details'}
            </h2>
            {skillNameSnapshot && (
              <p className="text-xs text-[var(--jx-text-3)] flex items-center gap-1 mt-0.5 truncate">
                <Sparkles className="w-3 h-3 text-[var(--jx-accent)] shrink-0" />
                <span className="truncate">Polished with {skillNameSnapshot}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          <div
            className="inline-flex p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
            role="tablist"
            aria-label="Input version"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'polished'}
              onClick={() => setViewMode('polished')}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-medium transition-colors ${
                viewMode === 'polished'
                  ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] font-semibold shadow-xs'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              View polished
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'original'}
              onClick={() => setViewMode('original')}
              className={`min-h-[38px] px-3.5 rounded-lg text-xs font-medium transition-colors ${
                viewMode === 'original'
                  ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] font-semibold shadow-xs'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              View original
            </button>
          </div>

          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 text-sm text-[var(--jx-text)] leading-[1.7] whitespace-pre-wrap break-words max-h-64 overflow-y-auto">
            {shownText || 'No recorded text snapshot for this project.'}
          </div>

          {!hasDiff && originalInputText && (
            <p className="text-xs text-[var(--jx-text-3)]">
              Polished text matched your original text.
            </p>
          )}

          {skillPromptSnapshot && (
            <details className="rounded-xl bg-[var(--jx-surface-2)]/60 border border-[var(--jx-border)] px-3.5 py-2.5 text-xs">
              <summary className="cursor-pointer font-medium text-[var(--jx-text-2)] select-none">
                Skill polishing prompt snapshot
              </summary>
              <p className="mt-2 text-[var(--jx-text-3)] leading-[1.7] whitespace-pre-wrap break-words">
                {skillPromptSnapshot}
              </p>
            </details>
          )}
        </div>

        {onGenerateWithoutSkill && (
          <div
            className="px-4 sm:px-5 py-3 border-t border-[var(--jx-border)] bg-[var(--jx-surface)] flex items-center justify-end gap-2 shrink-0"
            style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
          >
            <button
              type="button"
              onClick={() => {
                onClose();
                onGenerateWithoutSkill();
              }}
              className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 hover:border-[var(--jx-accent)]/50"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>Generate without Skill</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
