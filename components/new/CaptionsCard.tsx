'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Captions } from 'lucide-react';
import {
  type CaptionMode,
  type CaptionPosition,
  type CaptionSettings,
  type CaptionSize,
  normalizeCaptionSettings,
} from '@/lib/captions/types';

interface CaptionsCardProps {
  captions?: Partial<CaptionSettings> | null;
  onChange: (next: CaptionSettings) => void;
}

const CAPTION_MODES: Array<{ value: CaptionMode; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'smart', label: 'Smart Caption' },
  { value: 'subtitle', label: 'Subtitle' },
];

const CAPTION_POSITIONS: Array<{ value: CaptionPosition; label: string }> = [
  { value: 'bottom', label: 'Bottom' },
  { value: 'center', label: 'Center' },
  { value: 'top', label: 'Top' },
];

const CAPTION_SIZES: Array<{ value: CaptionSize; label: string }> = [
  { value: 'sm', label: 'Small' },
  { value: 'md', label: 'Medium' },
  { value: 'lg', label: 'Large' },
];

function formatModeSummary(mode: CaptionMode): string {
  if (mode === 'smart') return 'Smart Caption';
  if (mode === 'subtitle') return 'Subtitle';
  return 'Off';
}

export function CaptionsCard({ captions, onChange }: CaptionsCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const cfg = normalizeCaptionSettings(captions);

  return (
    <section
      aria-label="Captions"
      className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`w-9 h-9 rounded-xl bg-[var(--jx-surface-2)] flex items-center justify-center shrink-0 ${
              cfg.mode === 'off' ? 'text-[var(--jx-text-3)]' : 'text-[var(--jx-accent)]'
            }`}
          >
            <Captions className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-[var(--jx-text)] leading-tight">
              Captions
            </h2>
            <p className="text-[12px] text-[var(--jx-text-3)] mt-0.5 truncate">
              {formatModeSummary(cfg.mode)}
            </p>
          </div>
        </div>
      </div>

      {/* Mode Segmented Control */}
      <div className="px-4 pb-3.5">
        <div
          role="radiogroup"
          aria-label="Caption mode"
          className="relative grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
        >
          {CAPTION_MODES.map((opt) => {
            const selected = cfg.mode === opt.value;
            return (
              <motion.button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={selected}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                onClick={() => onChange({ ...cfg, mode: opt.value })}
                className={`relative min-h-[40px] px-2 rounded-lg text-[12px] sm:text-[13px] font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  selected
                    ? 'text-[var(--jx-text)] font-semibold'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="captions-mode-pill"
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 460, damping: 34 }
                    }
                    className="absolute inset-0 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-xs"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 truncate">{opt.label}</span>
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Expandable Options when Smart Caption or Subtitle is enabled */}
      <AnimatePresence initial={false}>
        {cfg.mode !== 'off' && (
          <motion.div
            key="captions-options-body"
            initial={prefersReducedMotion ? { height: 'auto', opacity: 1 } : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 pt-3 border-t border-[var(--jx-border)] space-y-3.5">
              <p className="text-[12px] text-[var(--jx-text-2)] leading-relaxed">
                {cfg.mode === 'smart'
                  ? 'Highlights each spoken word in short phrases synced to the voice timeline.'
                  : 'Displays full timed sentences at the selected position.'}
              </p>

              {/* Position */}
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[var(--jx-text-2)]">
                  Position
                </span>
                <div
                  role="radiogroup"
                  aria-label="Caption position"
                  className="relative grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
                >
                  {CAPTION_POSITIONS.map((pos) => {
                    const selected = cfg.position === pos.value;
                    return (
                      <motion.button
                        key={pos.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                        onClick={() => onChange({ ...cfg, position: pos.value })}
                        className={`relative min-h-[36px] rounded-lg text-[12px] font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                          selected
                            ? 'text-[var(--jx-text)] font-semibold'
                            : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                        }`}
                      >
                        {selected && (
                          <motion.span
                            layoutId="captions-position-pill"
                            transition={
                              prefersReducedMotion
                                ? { duration: 0 }
                                : { type: 'spring', stiffness: 460, damping: 34 }
                            }
                            className="absolute inset-0 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-xs"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10">{pos.label}</span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* Size */}
              <div className="space-y-1.5">
                <span className="block text-[12px] font-medium text-[var(--jx-text-2)]">
                  Size
                </span>
                <div
                  role="radiogroup"
                  aria-label="Caption size"
                  className="relative grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
                >
                  {CAPTION_SIZES.map((sz) => {
                    const selected = cfg.size === sz.value;
                    return (
                      <motion.button
                        key={sz.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                        onClick={() => onChange({ ...cfg, size: sz.value })}
                        className={`relative min-h-[36px] rounded-lg text-[12px] font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                          selected
                            ? 'text-[var(--jx-text)] font-semibold'
                            : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                        }`}
                      >
                        {selected && (
                          <motion.span
                            layoutId="captions-size-pill"
                            transition={
                              prefersReducedMotion
                                ? { duration: 0 }
                                : { type: 'spring', stiffness: 460, damping: 34 }
                            }
                            className="absolute inset-0 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-xs"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative z-10">{sz.label}</span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
