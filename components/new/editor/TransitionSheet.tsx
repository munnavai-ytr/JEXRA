'use client';

import {
  ArrowRightLeft,
  Blend,
  Check,
  PanelRightClose,
  Scissors,
  ZoomIn,
} from 'lucide-react';
import type { ClipTransitionType } from '@/lib/editor/clipOps';

interface TransitionSheetProps {
  open: boolean;
  selectedType: ClipTransitionType;
  disabled?: boolean;
  onSelectType: (type: ClipTransitionType) => void;
  onApplyToAll: () => void;
  onClose: () => void;
}

const TRANSITION_OPTIONS: ReadonlyArray<{
  id: ClipTransitionType;
  label: string;
  Icon: typeof Scissors;
}> = [
  { id: 'cut', label: 'Cut', Icon: Scissors },
  { id: 'fade', label: 'Fade', Icon: Blend },
  { id: 'slide', label: 'Slide', Icon: ArrowRightLeft },
  { id: 'zoom', label: 'Zoom', Icon: ZoomIn },
  { id: 'wipe', label: 'Wipe', Icon: PanelRightClose },
] as const;

export function TransitionSheet({
  open,
  selectedType,
  disabled = false,
  onSelectType,
  onApplyToAll,
  onClose,
}: TransitionSheetProps) {
  if (!open) return null;

  return (
    <div
      role="region"
      aria-label="Transition sheet"
      className="absolute inset-x-0 bottom-0 z-30 rounded-t-[16px] bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col overflow-hidden"
      style={{
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Header: title + Check button */}
      <div className="h-12 px-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
        <h3 className="px-1 text-[14px] font-semibold text-[var(--jx-text)] truncate min-w-0">
          Transition
        </h3>

        <button
          type="button"
          aria-label="Done"
          onClick={onClose}
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] shrink-0"
        >
          <Check className="w-5 h-5" strokeWidth={2} />
        </button>
      </div>

      {/* One row of 5 square tiles */}
      <div className="px-3 pt-4 pb-3 space-y-3">
        <div className="grid grid-cols-5 gap-2">
          {TRANSITION_OPTIONS.map(({ id, label, Icon }) => {
            const active = selectedType === id;
            return (
              <button
                key={id}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => onSelectType(id)}
                className={`aspect-square min-h-[44px] min-w-[44px] rounded-xl bg-[var(--jx-surface-2)] flex flex-col items-center justify-center gap-1.5 text-[11px] font-medium jx-press disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active
                    ? 'border-2 border-[var(--jx-accent)] text-[var(--jx-text)]'
                    : 'border border-[var(--jx-border)] text-[var(--jx-text-2)]'
                }`}
              >
                <Icon
                  strokeWidth={1.75}
                  className={`w-5 h-5 shrink-0 ${
                    active ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
                  }`}
                />
                <span className="leading-none truncate max-w-full px-0.5">{label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={onApplyToAll}
          className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Apply to all
        </button>
      </div>
    </div>
  );
}
