'use client';

import { useEffect } from 'react';
import { Check, X } from 'lucide-react';

export interface SkillOptionItem<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

interface SkillOptionSheetProps<T extends string> {
  open: boolean;
  title: string;
  options: readonly SkillOptionItem<T>[];
  selected: T;
  onSelect: (value: T) => void;
  onClose: () => void;
}

export function SkillOptionSheet<T extends string>({
  open,
  title,
  options,
  selected,
  onSelect,
  onClose,
}: SkillOptionSheetProps<T>) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4 transition-opacity duration-200 ease-out motion-reduce:transition-none"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[85vh] rounded-t-[24px] sm:rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] flex flex-col overflow-hidden shadow-2xl transition-transform duration-200 ease-out motion-reduce:transition-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-2.5 pb-1 flex justify-center sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-[var(--jx-border)]" />
        </div>

        <div className="px-4 py-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-3 shrink-0">
          <h3 className="text-sm font-semibold text-[var(--jx-text)] truncate">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-2 overflow-y-auto overscroll-contain space-y-1">
          {options.map((opt) => {
            const isSelected = opt.value === selected;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onSelect(opt.value);
                  onClose();
                }}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-left flex items-center justify-between gap-3 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60 ${
                  isSelected
                    ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] font-semibold'
                    : 'text-[var(--jx-text-2)] hover:bg-[var(--jx-surface-2)]/60 hover:text-[var(--jx-text)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm truncate">{opt.label}</p>
                  {opt.hint && (
                    <p className="text-[11px] text-[var(--jx-text-3)] truncate mt-0.5">
                      {opt.hint}
                    </p>
                  )}
                </div>
                {isSelected && <Check className="w-4 h-4 text-[var(--jx-accent)] shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
