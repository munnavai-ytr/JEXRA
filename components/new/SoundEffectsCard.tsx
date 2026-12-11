'use client';

import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Sliders } from 'lucide-react';
import type { ProjectAudioSettings } from '@/lib/audio/audioStore';
import type { SfxStyle } from '@/lib/audio/sfx';

interface SoundEffectsCardProps {
  audioState: ProjectAudioSettings;
  onPatchAudio: (patch: Partial<ProjectAudioSettings>) => Promise<void> | void;
}

const SFX_MODES: Array<{ value: Exclude<SfxStyle, 'off'>; label: string }> = [
  { value: 'subtle', label: 'Subtle' },
  { value: 'punchy', label: 'Punchy' },
];

export function SoundEffectsCard({
  audioState,
  onPatchAudio,
}: SoundEffectsCardProps) {
  const prefersReducedMotion = useReducedMotion();
  const [lastStyle, setLastStyle] = useState<Exclude<SfxStyle, 'off'>>(() =>
    audioState.sfxStyle === 'punchy' ? 'punchy' : 'subtle'
  );

  const sfxOn = audioState.sfxEnabled && audioState.sfxStyle !== 'off';
  const activeStyle: Exclude<SfxStyle, 'off'> =
    audioState.sfxStyle === 'punchy' ? 'punchy' : audioState.sfxStyle === 'subtle' ? 'subtle' : lastStyle;

  const normalizedGain = Math.max(0, Math.min(1, Number.isFinite(audioState.sfxGain) ? audioState.sfxGain : 0.6));
  const volumePct = Math.round(normalizedGain * 100);

  const handleToggle = () => {
    if (sfxOn) {
      if (audioState.sfxStyle === 'subtle' || audioState.sfxStyle === 'punchy') {
        setLastStyle(audioState.sfxStyle);
      }
      void onPatchAudio({ sfxEnabled: false });
      return;
    }
    const nextStyle =
      audioState.sfxStyle === 'subtle' || audioState.sfxStyle === 'punchy'
        ? audioState.sfxStyle
        : lastStyle;
    void onPatchAudio({ sfxEnabled: true, sfxStyle: nextStyle });
  };

  const handleSelectStyle = (style: Exclude<SfxStyle, 'off'>) => {
    setLastStyle(style);
    void onPatchAudio({ sfxEnabled: true, sfxStyle: style });
  };

  return (
    <section
      aria-label="Sound Effects"
      className="rounded-[18px] bg-[var(--jx-surface)] border border-[var(--jx-border)] overflow-hidden"
    >
      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-[var(--jx-surface-2)] flex items-center justify-center shrink-0 text-[var(--jx-accent)]">
            <Sliders className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-[var(--jx-text)] leading-tight">
              Sound Effects
            </h2>
            <p className="text-[12px] text-[var(--jx-text-3)] mt-0.5 tabular-nums truncate">
              {sfxOn ? `${activeStyle === 'punchy' ? 'Punchy' : 'Subtle'} - ${volumePct}%` : 'Off'}
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={sfxOn}
          aria-label="Sound Effects"
          onClick={handleToggle}
          className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
            sfxOn ? 'bg-[var(--jx-accent)]' : 'bg-zinc-600/45'
          }`}
        >
          <motion.span
            initial={false}
            animate={{ x: sfxOn ? 20 : 0 }}
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 520, damping: 34 }
            }
            className="inline-block h-6 w-6 rounded-full bg-white shadow-sm"
          />
        </button>
      </div>

      <AnimatePresence initial={false}>
        {sfxOn && (
          <motion.div
            key="sfx-body"
            initial={prefersReducedMotion ? { height: 'auto', opacity: 1 } : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={prefersReducedMotion ? { height: 0, opacity: 0 } : { height: 0, opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 pt-3 border-t border-[var(--jx-border)] space-y-3.5">
              {/* Segmented Subtle | Punchy */}
              <div
                role="radiogroup"
                aria-label="Sound effect style"
                className="relative grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
              >
                {SFX_MODES.map((opt) => {
                  const selected = activeStyle === opt.value;
                  return (
                    <motion.button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                      onClick={() => handleSelectStyle(opt.value)}
                      className={`relative min-h-[40px] rounded-lg text-[13px] font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        selected ? 'text-[var(--jx-text)] font-semibold' : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                      }`}
                    >
                      {selected && (
                        <motion.span
                          layoutId="sfx-style-pill"
                          transition={
                            prefersReducedMotion
                              ? { duration: 0 }
                              : { type: 'spring', stiffness: 460, damping: 34 }
                          }
                          className="absolute inset-0 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] shadow-xs"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{opt.label}</span>
                    </motion.button>
                  );
                })}
              </div>

              {/* Volume 0-100% slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="sfx-volume-slider"
                    className="text-[12px] font-medium text-[var(--jx-text-2)]"
                  >
                    Volume
                  </label>
                  <span className="text-[12px] font-mono tabular-nums text-[var(--jx-text)]">
                    {volumePct}%
                  </span>
                </div>
                <div className="min-h-[36px] flex items-center">
                  <input
                    id="sfx-volume-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    aria-label="Sound effects volume"
                    value={volumePct}
                    onChange={(e) => {
                      const pct = Number(e.target.value);
                      void onPatchAudio({ sfxGain: Math.max(0, Math.min(1, pct / 100)) });
                    }}
                    className="w-full h-2 rounded-lg accent-[var(--jx-accent)] cursor-pointer"
                  />
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
