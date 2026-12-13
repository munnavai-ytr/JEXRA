'use client';

import { motion, useReducedMotion } from 'motion/react';
import type { BeatMultiplier } from '@/lib/music/types';

interface BeatGridControlProps {
  value: BeatMultiplier;
  onChange: (next: BeatMultiplier) => void;
  layoutId?: string;
}

const BEAT_OPTIONS: Array<{ value: BeatMultiplier; label: string }> = [
  { value: 1, label: 'Normal' },
  { value: 0.5, label: 'Half' },
  { value: 2, label: 'Double' },
];

export function BeatGridControl({
  value,
  onChange,
  layoutId = 'music-beat-grid-pill',
}: BeatGridControlProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div className="flex items-center justify-between gap-2.5 flex-wrap">
      <span className="text-[12px] font-medium text-[var(--jx-text-3)]">
        Beat grid
      </span>
      <div
        role="radiogroup"
        aria-label="Beat grid speed"
        className="inline-grid grid-cols-3 gap-0.5 p-0.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
      >
        {BEAT_OPTIONS.map((opt) => {
          const selected = value === opt.value;
          return (
            <motion.button
              key={String(opt.value)}
              type="button"
              role="radio"
              aria-checked={selected}
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              onClick={() => onChange(opt.value)}
              className={`relative min-h-[34px] px-3 rounded-[10px] text-[12px] font-medium whitespace-nowrap transition-colors ${
                selected
                  ? 'text-[var(--jx-text)] font-semibold'
                  : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              {selected && (
                <motion.span
                  layoutId={layoutId}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 460, damping: 34 }
                  }
                  className="absolute inset-0 rounded-[10px] bg-[var(--jx-surface)] border border-[var(--jx-accent)]/45 shadow-xs"
                  aria-hidden="true"
                />
              )}
              <span className="relative z-10">{opt.label}</span>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}
