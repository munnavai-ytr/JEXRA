'use client';

import {
  Blend,
  ChevronLeft,
  Gauge,
  RotateCcw,
  Scissors,
  Trash2,
} from 'lucide-react';

interface ClipToolBarProps {
  disabled?: boolean;
  canSplit: boolean;
  canTransition: boolean;
  canDelete: boolean;
  hasEdit: boolean;
  transitionActive?: boolean;
  speedActive?: boolean;
  onBack: () => void;
  onSplit: () => void;
  onOpenSpeed: () => void;
  onOpenTransition: () => void;
  onDelete: () => void;
  onResetAll: () => void;
}

export function ClipToolBar({
  disabled = false,
  canSplit,
  canTransition,
  canDelete,
  hasEdit,
  transitionActive = false,
  speedActive = false,
  onBack,
  onSplit,
  onOpenSpeed,
  onOpenTransition,
  onDelete,
  onResetAll,
}: ClipToolBarProps) {
  const items = [
    {
      id: 'split',
      label: 'Split',
      disabled: disabled || !canSplit,
      active: false,
      onClick: onSplit,
      Icon: Scissors,
    },
    {
      id: 'speed',
      label: 'Speed',
      disabled,
      active: speedActive,
      onClick: onOpenSpeed,
      Icon: Gauge,
    },
    {
      id: 'transition',
      label: 'Transition',
      disabled: disabled || !canTransition,
      active: transitionActive,
      onClick: onOpenTransition,
      Icon: Blend,
    },
    {
      id: 'delete',
      label: 'Delete',
      disabled: disabled || !canDelete,
      active: false,
      onClick: onDelete,
      Icon: Trash2,
    },
    {
      id: 'reset_all',
      label: 'Reset all',
      disabled: disabled || !hasEdit,
      active: false,
      onClick: onResetAll,
      Icon: RotateCcw,
    },
  ] as const;

  return (
    <nav
      aria-label="Clip tools"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex items-stretch"
      style={{
        minHeight: 'calc(64px + env(safe-area-inset-bottom))',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <button
        type="button"
        onClick={onBack}
        aria-label="Back to editor tools"
        className="shrink-0 w-12 min-w-[44px] min-h-[64px] flex items-center justify-center text-[var(--jx-text)] border-r border-[var(--jx-border)] jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
      >
        <ChevronLeft className="w-5 h-5" strokeWidth={2} />
      </button>

      <div className="relative flex-1 min-w-0">
        <div className="overflow-x-auto h-full">
          <div className="flex items-center justify-between min-w-max sm:min-w-full h-16 px-1 gap-0.5">
            {items.map(({ id, label, disabled: itemDisabled, active, onClick, Icon }) => (
              <button
                key={id}
                type="button"
                disabled={itemDisabled}
                aria-pressed={active || undefined}
                onClick={onClick}
                className="relative min-w-[60px] min-h-[52px] px-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-[var(--jx-text-2)] shrink-0 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <Icon
                  strokeWidth={1.75}
                  className={`w-[20px] h-[20px] ${
                    active ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-2)]'
                  }`}
                />
                <span className={`leading-none whitespace-nowrap ${active ? 'text-[var(--jx-text)]' : ''}`}>
                  {label}
                </span>
                <span
                  aria-hidden="true"
                  className={`w-4 h-[2px] rounded-full bg-[var(--jx-accent)] ${
                    active ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            ))}
          </div>
        </div>
      </div>
    </nav>
  );
}
