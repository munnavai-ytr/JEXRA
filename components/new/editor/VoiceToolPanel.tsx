'use client';

import { AlertTriangle, Minus, Plus } from 'lucide-react';
import {
  clampVoiceGain,
  clampVoiceOffset,
  formatFadeSeconds,
  formatGainPercent,
  formatSignedSeconds,
  VOICE_GAIN_MAX,
  VOICE_GAIN_MIN,
  VOICE_OFFSET_MAX,
  VOICE_OFFSET_MIN,
  VOICE_OFFSET_STEP,
  voiceEndsAfterVideo,
} from '@/lib/edit';
import {
  clampFadeSec,
  VOICE_FADE_MAX_SEC,
  VOICE_FADE_STEP_SEC,
} from '@/lib/engine/voice';
import type { VoiceToolId } from './VoiceToolBar';

interface VoiceToolPanelProps {
  tool: VoiceToolId;
  gain: number;
  offsetSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  voiceDurationSec?: number;
  totalDurationSec: number;
  disabled?: boolean;
  onChange: (offsetSec: number, gain: number, commit?: boolean) => void;
  onFadeChange: (fadeInSec: number, fadeOutSec: number, commit?: boolean) => void;
}

const SLIDER_CLASS =
  'w-full min-h-[44px] bg-transparent cursor-pointer accent-[var(--jx-accent)] disabled:opacity-40 ' +
  '[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[var(--jx-surface-2)] ' +
  '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-7 [&::-webkit-slider-thumb]:h-7 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[var(--jx-accent)] [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-[var(--jx-surface)] [&::-webkit-slider-thumb]:-mt-[11px] ' +
  '[&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[var(--jx-surface-2)] ' +
  '[&::-moz-range-thumb]:w-7 [&::-moz-range-thumb]:h-7 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[var(--jx-accent)] [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-[var(--jx-surface)]';

export function VoiceToolPanel({
  tool,
  gain,
  offsetSec,
  fadeInSec,
  fadeOutSec,
  voiceDurationSec,
  totalDurationSec,
  disabled = false,
  onChange,
  onFadeChange,
}: VoiceToolPanelProps) {
  const safeGain = clampVoiceGain(gain);
  const safeOffset = clampVoiceOffset(offsetSec);
  const safeFadeIn = clampFadeSec(fadeInSec);
  const safeFadeOut = clampFadeSec(fadeOutSec);
  const endsAfter = voiceEndsAfterVideo(voiceDurationSec, safeOffset, totalDurationSec);
  const fadesOverlap =
    typeof voiceDurationSec === 'number' &&
    Number.isFinite(voiceDurationSec) &&
    voiceDurationSec > 0 &&
    safeFadeIn + safeFadeOut > voiceDurationSec;

  if (tool === 'volume') {
    return (
      <div
        role="region"
        aria-label="Voice volume"
        className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 py-3 overflow-y-auto max-h-[232px] space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-0.5">
            <p className="text-[11.5px] font-medium text-[var(--jx-text-3)]">Volume</p>
            <p className="text-[22px] font-semibold leading-tight text-[var(--jx-text)] tabular-nums">
              {formatGainPercent(safeGain)}
            </p>
          </div>
          <button
            type="button"
            disabled={disabled || Math.abs(safeGain - 1) < 0.005}
            onClick={() => onChange(safeOffset, 1, true)}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12.5px] font-medium text-[var(--jx-text)] disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Reset
          </button>
        </div>

        <div className="relative pt-1">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-[18px] left-[calc(14px+(100%-28px)*0.6667)] w-0.5 h-3.5 -translate-x-1/2 rounded-full bg-[var(--jx-text-3)]"
          />
          <input
            type="range"
            min={VOICE_GAIN_MIN}
            max={VOICE_GAIN_MAX}
            step={0.01}
            value={safeGain}
            disabled={disabled}
            aria-label="Voice volume"
            onChange={(e) => onChange(safeOffset, clampVoiceGain(Number(e.target.value)), false)}
            onPointerUp={(e) =>
              onChange(safeOffset, clampVoiceGain(Number(e.currentTarget.value)), true)
            }
            onTouchEnd={(e) =>
              onChange(safeOffset, clampVoiceGain(Number(e.currentTarget.value)), true)
            }
            onKeyUp={(e) =>
              onChange(safeOffset, clampVoiceGain(Number(e.currentTarget.value)), true)
            }
            className={SLIDER_CLASS}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-3)] tabular-nums">
          <span>0 %</span>
          <span className="pl-[16%]">100 %</span>
          <span>150 %</span>
        </div>
      </div>
    );
  }

  if (tool === 'fade') {
    return (
      <div
        role="region"
        aria-label="Voice fade"
        className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 py-3 overflow-y-auto max-h-[232px] space-y-2"
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11.5px] font-medium text-[var(--jx-text-3)]">Fade</p>
          <button
            type="button"
            disabled={disabled || (safeFadeIn === 0 && safeFadeOut === 0)}
            onClick={() => onFadeChange(0, 0, true)}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12.5px] font-medium text-[var(--jx-text)] disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Reset
          </button>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium text-[var(--jx-text)]">Fade in</span>
            <span className="font-semibold text-[var(--jx-text)] tabular-nums">
              {formatFadeSeconds(safeFadeIn)}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={VOICE_FADE_MAX_SEC}
            step={VOICE_FADE_STEP_SEC}
            value={safeFadeIn}
            disabled={disabled}
            aria-label="Voice fade in"
            onChange={(e) =>
              onFadeChange(clampFadeSec(Number(e.target.value)), safeFadeOut, false)
            }
            onPointerUp={(e) =>
              onFadeChange(clampFadeSec(Number(e.currentTarget.value)), safeFadeOut, true)
            }
            onTouchEnd={(e) =>
              onFadeChange(clampFadeSec(Number(e.currentTarget.value)), safeFadeOut, true)
            }
            onKeyUp={(e) =>
              onFadeChange(clampFadeSec(Number(e.currentTarget.value)), safeFadeOut, true)
            }
            className={SLIDER_CLASS}
          />
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium text-[var(--jx-text)]">Fade out</span>
            <span className="font-semibold text-[var(--jx-text)] tabular-nums">
              {formatFadeSeconds(safeFadeOut)}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={VOICE_FADE_MAX_SEC}
            step={VOICE_FADE_STEP_SEC}
            value={safeFadeOut}
            disabled={disabled}
            aria-label="Voice fade out"
            onChange={(e) =>
              onFadeChange(safeFadeIn, clampFadeSec(Number(e.target.value)), false)
            }
            onPointerUp={(e) =>
              onFadeChange(safeFadeIn, clampFadeSec(Number(e.currentTarget.value)), true)
            }
            onTouchEnd={(e) =>
              onFadeChange(safeFadeIn, clampFadeSec(Number(e.currentTarget.value)), true)
            }
            onKeyUp={(e) =>
              onFadeChange(safeFadeIn, clampFadeSec(Number(e.currentTarget.value)), true)
            }
            className={SLIDER_CLASS}
          />
        </div>

        {fadesOverlap && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-500/30 px-2.5 py-2"
          >
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <p className="text-[11.5px] text-[var(--jx-text)] leading-snug">
              The two fades overlap, so the voice never reaches full volume.
            </p>
          </div>
        )}

        <p className="text-[11px] text-[var(--jx-text-3)] leading-snug">
          Fade in: the voice starts softly. Fade out: the voice ends softly. The video length does not change.
        </p>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Voice sync"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 py-3 overflow-y-auto max-h-[232px] space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-[11.5px] font-medium text-[var(--jx-text-3)]">Sync</p>
          <p className="text-[22px] font-semibold leading-tight text-[var(--jx-text)] tabular-nums">
            {formatSignedSeconds(safeOffset)}
          </p>
        </div>
        <button
          type="button"
          disabled={disabled || Math.abs(safeOffset) < 0.005}
          onClick={() => onChange(0, safeGain, true)}
          className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12.5px] font-medium text-[var(--jx-text)] disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          Reset
        </button>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={disabled || safeOffset <= VOICE_OFFSET_MIN + 0.001}
          aria-label="Nudge voice earlier"
          onClick={() => onChange(clampVoiceOffset(safeOffset - VOICE_OFFSET_STEP), safeGain, true)}
          className="shrink-0 w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] flex items-center justify-center disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Minus className="w-4 h-4" strokeWidth={2} />
        </button>

        <input
          type="range"
          min={VOICE_OFFSET_MIN}
          max={VOICE_OFFSET_MAX}
          step={VOICE_OFFSET_STEP}
          value={safeOffset}
          disabled={disabled}
          aria-label="Voice sync offset"
          onChange={(e) => onChange(clampVoiceOffset(Number(e.target.value)), safeGain, false)}
          onPointerUp={(e) =>
            onChange(clampVoiceOffset(Number(e.currentTarget.value)), safeGain, true)
          }
          onTouchEnd={(e) =>
            onChange(clampVoiceOffset(Number(e.currentTarget.value)), safeGain, true)
          }
          onKeyUp={(e) =>
            onChange(clampVoiceOffset(Number(e.currentTarget.value)), safeGain, true)
          }
          className={`flex-1 min-w-0 ${SLIDER_CLASS}`}
        />

        <button
          type="button"
          disabled={disabled || safeOffset >= VOICE_OFFSET_MAX - 0.001}
          aria-label="Nudge voice later"
          onClick={() => onChange(clampVoiceOffset(safeOffset + VOICE_OFFSET_STEP), safeGain, true)}
          className="shrink-0 w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] flex items-center justify-center disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <Plus className="w-4 h-4" strokeWidth={2} />
        </button>
      </div>

      {endsAfter && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-500/30 px-2.5 py-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <p className="text-[11.5px] text-[var(--jx-text)] leading-snug">
            The end of the voice will be cut off.
          </p>
        </div>
      )}

      <p className="text-[11px] text-[var(--jx-text-3)] leading-snug">
        Shifts the voice a little against the picture. The video length does not change.
      </p>
    </div>
  );
}
