'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import {
  formatSpeedBadge,
  isDefaultSpeed,
  normalizeClipSpeed,
  sliderToSpeed,
  SPEED_QUICK_CHIPS,
  speedToSlider,
} from '@/lib/engine';

export interface SpeedSheetProps {
  open: boolean;
  kind: 'video' | 'voice';
  currentSpeed: number;
  currentChangePitch?: boolean;
  applyToAll: boolean;
  baseDurationSec: number;
  computeProjectedDuration: (speed: number, applyAll: boolean) => number;
  processingAudio?: boolean;
  error?: string | null;
  disabled?: boolean;
  onCommit: (params: {
    speed: number;
    changePitch: boolean;
    applyAll: boolean;
  }) => void;
  onToggleApplyToAll: (next: boolean) => void;
  onClose: () => void;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.0s';
  return `${sec.toFixed(1)}s`;
}

export function SpeedSheet({
  open,
  kind,
  currentSpeed,
  currentChangePitch = false,
  applyToAll,
  baseDurationSec,
  computeProjectedDuration,
  processingAudio = false,
  error = null,
  disabled = false,
  onCommit,
  onToggleApplyToAll,
  onClose,
}: SpeedSheetProps) {
  const [draftSpeed, setDraftSpeed] = useState<number>(() =>
    normalizeClipSpeed(currentSpeed)
  );
  const [draftChangePitch, setDraftChangePitch] = useState<boolean>(
    Boolean(currentChangePitch)
  );
  const draggingRef = useRef(false);

  // Sync local draft when sheet opens or target changes while not dragging
  useEffect(() => {
    if (!open || draggingRef.current) return;
    setDraftSpeed(normalizeClipSpeed(currentSpeed));
    setDraftChangePitch(Boolean(currentChangePitch));
  }, [open, currentSpeed, currentChangePitch]);

  if (!open) return null;

  const sliderPos = speedToSlider(draftSpeed);
  const projectedDurationSec = computeProjectedDuration(draftSpeed, applyToAll);
  const canCommitPitch = kind === 'voice' || applyToAll;

  const commitValue = (
    nextSpeed: number,
    nextChangePitch: boolean,
    nextApplyAll: boolean
  ) => {
    onCommit({
      speed: normalizeClipSpeed(nextSpeed),
      changePitch: canCommitPitch ? nextChangePitch : false,
      applyAll: nextApplyAll,
    });
  };

  const handleSliderChange = (raw: string) => {
    const pos = Number(raw);
    if (!Number.isFinite(pos)) return;
    setDraftSpeed(sliderToSpeed(pos));
  };

  const handleSliderRelease = () => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    commitValue(draftSpeed, draftChangePitch, applyToAll);
  };

  return (
    <div
      role="region"
      aria-label="Speed sheet"
      className="absolute inset-x-0 bottom-0 z-30 rounded-t-[16px] bg-[var(--jx-surface)] border-t border-[var(--jx-border)] flex flex-col overflow-hidden"
      style={{
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Header: title + Check button */}
      <div className="h-12 px-3 border-b border-[var(--jx-border)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 px-1">
          <h3 className="text-[14px] font-semibold text-[var(--jx-text)] truncate">
            Speed
          </h3>
          {processingAudio && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--jx-text-2)] shrink-0"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
              <span>Processing audio</span>
            </span>
          )}
        </div>

        <button
          type="button"
          aria-label="Apply speed"
          disabled={disabled}
          onClick={() => {
            draggingRef.current = false;
            commitValue(draftSpeed, draftChangePitch, applyToAll);
            onClose();
          }}
          className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--jx-text)] flex items-center justify-center jx-press disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] shrink-0"
        >
          <Check className="w-5 h-5" strokeWidth={2} />
        </button>
      </div>

      <div className="px-4 pt-3.5 pb-4 space-y-3.5">
        {/* Live duration preview + numeric speed */}
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-[var(--jx-text-2)] tabular-nums">
            Duration: {formatSec(baseDurationSec)} {'->'} {formatSec(projectedDurationSec)}
          </p>
          <span className="text-[15px] font-bold font-mono tabular-nums text-[var(--jx-accent)]">
            {formatSpeedBadge(draftSpeed)}
          </span>
        </div>

        {/* Logarithmic slider (0.25x to 4x, 1x centered and snapped) */}
        <div className="space-y-1">
          <div className="relative flex items-center h-11">
            {/* Subtle center tick marking 1x */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-3 rounded-full bg-[var(--jx-text-3)]/70"
            />
            <input
              type="range"
              min={0}
              max={1}
              step={0.005}
              value={sliderPos}
              disabled={disabled}
              aria-label="Playback speed"
              aria-valuetext={formatSpeedBadge(draftSpeed)}
              onPointerDown={() => {
                draggingRef.current = true;
              }}
              onTouchStart={() => {
                draggingRef.current = true;
              }}
              onChange={(e) => handleSliderChange(e.target.value)}
              onPointerUp={handleSliderRelease}
              onPointerCancel={handleSliderRelease}
              onTouchEnd={handleSliderRelease}
              onKeyUp={() => {
                commitValue(draftSpeed, draftChangePitch, applyToAll);
              }}
              className="relative z-10 w-full h-11 cursor-pointer accent-[var(--jx-accent)] bg-transparent"
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[var(--jx-text-3)] px-0.5">
            <span>0.25x</span>
            <span>1x</span>
            <span>4x</span>
          </div>
        </div>

        {/* Quick speed chips */}
        <div className="grid grid-cols-4 gap-2">
          {SPEED_QUICK_CHIPS.map((chip) => {
            const active =
              Math.abs(draftSpeed - chip) < 0.015 ||
              (chip === 1 && isDefaultSpeed(draftSpeed));
            return (
              <button
                key={chip}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => {
                  draggingRef.current = false;
                  setDraftSpeed(chip);
                  commitValue(chip, draftChangePitch, applyToAll);
                }}
                className={`min-h-[44px] rounded-xl text-[13px] font-mono font-semibold tabular-nums jx-press disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active
                    ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border border-[var(--jx-accent)]'
                    : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border border-[var(--jx-border)]'
                }`}
              >
                {formatSpeedBadge(chip)}
              </button>
            );
          })}
        </div>

        {/* Switches */}
        <div className="space-y-2 pt-0.5">
          {kind === 'voice' && (
            <button
              type="button"
              role="switch"
              aria-checked={draftChangePitch}
              disabled={disabled}
              onClick={() => {
                const next = !draftChangePitch;
                setDraftChangePitch(next);
                commitValue(draftSpeed, next, applyToAll);
              }}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-between gap-3 text-left disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <span className="text-[13px] font-medium text-[var(--jx-text)]">
                Change audio pitch
              </span>
              <span
                aria-hidden="true"
                className={`w-10 h-6 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                  draftChangePitch
                    ? 'bg-[var(--jx-accent)] justify-end'
                    : 'bg-[var(--jx-border)] justify-start'
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
              </span>
            </button>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={applyToAll}
            disabled={disabled}
            onClick={() => {
              const next = !applyToAll;
              onToggleApplyToAll(next);
              commitValue(draftSpeed, draftChangePitch, next);
            }}
            className="w-full min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-between gap-3 text-left disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <span className="text-[13px] font-medium text-[var(--jx-text)]">
              Apply to whole video
            </span>
            <span
              aria-hidden="true"
              className={`w-10 h-6 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                applyToAll
                  ? 'bg-[var(--jx-accent)] justify-end'
                  : 'bg-[var(--jx-border)] justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
            </span>
          </button>
        </div>

        {/* Inline validation error (e.g. exceeds 180s) */}
        {error && (
          <p
            role="alert"
            className="text-[12px] font-medium text-[#EF4444] leading-snug"
          >
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
