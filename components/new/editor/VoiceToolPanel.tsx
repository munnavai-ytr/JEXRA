'use client';

import { useState } from 'react';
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
  hasSelectedClip?: boolean;
  applyToAll?: boolean;
  onToggleApplyToAll?: (next: boolean) => void;
  onChange: (offsetSec: number, gain: number, commit?: boolean) => void;
  onFadeChange: (fadeInSec: number, fadeOutSec: number, commit?: boolean) => void;
}

const SLIDER_CLASS =
  'relative z-10 w-full min-h-[44px] bg-transparent cursor-pointer appearance-none disabled:opacity-40 focus-visible:outline-none ' +
  '[&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-transparent ' +
  '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-[18px] [&::-webkit-slider-thumb]:h-[18px] [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:border-0 [&::-webkit-slider-thumb]:-mt-[7px] ' +
  '[&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-transparent ' +
  '[&::-moz-range-thumb]:w-[18px] [&::-moz-range-thumb]:h-[18px] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:border-0';

function TrackSlider({
  min,
  max,
  step,
  value,
  disabled,
  ariaLabel,
  defaultTickPct,
  floatingLabel,
  onChangeValue,
  onCommitValue,
}: {
  min: number;
  max: number;
  step: number;
  value: number;
  disabled: boolean;
  ariaLabel: string;
  defaultTickPct?: number;
  floatingLabel?: string;
  onChangeValue: (val: number) => void;
  onCommitValue: (val: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  const thumbPos = `calc(9px + (100% - 18px) * ${pct / 100})`;
  return (
    <div className="relative flex-1 min-w-0 flex items-center h-11">
      {dragging && floatingLabel && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-5 -translate-x-1/2 px-1.5 py-0.5 rounded-md bg-[var(--jx-surface-2)] border border-white/15 text-[10.5px] font-mono font-semibold leading-none text-[var(--jx-text)] tabular-nums whitespace-nowrap z-20"
          style={{ left: thumbPos }}
        >
          {floatingLabel}
        </span>
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-0 right-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-white/[0.14] overflow-hidden"
      >
        <div
          className="h-full rounded-full bg-[var(--jx-accent)]"
          style={{ width: `${pct}%` }}
        />
      </div>
      {defaultTickPct !== undefined && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[2px] h-2.5 rounded-full bg-[var(--jx-text-3)]"
          style={{ left: `calc(9px + (100% - 18px) * ${defaultTickPct / 100})` }}
        />
      )}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onPointerDown={() => {
          if (!disabled) setDragging(true);
        }}
        onTouchStart={() => {
          if (!disabled) setDragging(true);
        }}
        onChange={(e) => onChangeValue(Number(e.target.value))}
        onPointerUp={(e) => {
          setDragging(false);
          onCommitValue(Number(e.currentTarget.value));
        }}
        onPointerCancel={() => setDragging(false)}
        onTouchEnd={(e) => {
          setDragging(false);
          onCommitValue(Number(e.currentTarget.value));
        }}
        onTouchCancel={() => setDragging(false)}
        onBlur={() => setDragging(false)}
        onKeyUp={(e) => onCommitValue(Number(e.currentTarget.value))}
        className={SLIDER_CLASS}
      />
    </div>
  );
}

function ApplyToAllSwitch({
  checked,
  disabled,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onToggle(!checked)}
      className="min-h-[44px] flex items-center gap-2 px-1 rounded-[10px] text-[12px] font-medium text-[var(--jx-text-2)] disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
    >
      <span className="whitespace-nowrap">Apply to all</span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'bg-[var(--jx-accent)] border-[var(--jx-accent)]'
            : 'bg-white/[0.10] border-white/[0.18]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
          }`}
        />
      </span>
    </button>
  );
}

export function VoiceToolPanel({
  tool,
  gain,
  offsetSec,
  fadeInSec,
  fadeOutSec,
  voiceDurationSec,
  totalDurationSec,
  disabled = false,
  hasSelectedClip = false,
  applyToAll = false,
  onToggleApplyToAll,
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
        className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 pt-1.5 pb-3 overflow-y-auto max-h-[224px] space-y-2"
      >
        <div className="min-h-[44px] flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[var(--jx-text)] shrink-0">Volume</h3>
          <div className="flex items-center gap-2 min-w-0">
            {hasSelectedClip && onToggleApplyToAll && (
              <ApplyToAllSwitch
                checked={applyToAll}
                disabled={disabled}
                onToggle={onToggleApplyToAll}
              />
            )}
            <button
              type="button"
              disabled={disabled || Math.abs(safeGain - 1) < 0.005}
              onClick={() => onChange(safeOffset, 1, true)}
              className="relative h-8 px-3 rounded-[10px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text)] disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
            >
              Reset
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <TrackSlider
            min={VOICE_GAIN_MIN}
            max={VOICE_GAIN_MAX}
            step={0.01}
            value={safeGain}
            disabled={disabled}
            ariaLabel="Voice volume"
            defaultTickPct={66.67}
            onChangeValue={(v) => onChange(safeOffset, clampVoiceGain(v), false)}
            onCommitValue={(v) => onChange(safeOffset, clampVoiceGain(v), true)}
          />
          <span className="w-16 text-right text-[18px] font-semibold leading-tight text-[var(--jx-text)] font-mono tabular-nums shrink-0">
            {formatGainPercent(safeGain)}
          </span>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-3)] font-mono tabular-nums pr-[76px]">
          <span>0 %</span>
          <span className="pl-[16%]">100 %</span>
          <span>150 %</span>
        </div>
      </div>
    );
  }

  if (tool === 'fade') {
    const fadeInLabel = formatFadeSeconds(safeFadeIn);
    const fadeOutLabel = formatFadeSeconds(safeFadeOut);
    return (
      <div
        role="region"
        aria-label="Voice fade"
        className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 pt-1.5 pb-3 overflow-y-auto max-h-[224px] space-y-2.5"
      >
        <div className="min-h-[44px] flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-[var(--jx-text)] shrink-0">Fade</h3>
          <div className="flex items-center gap-2 min-w-0">
            {hasSelectedClip && onToggleApplyToAll && (
              <ApplyToAllSwitch
                checked={applyToAll}
                disabled={disabled}
                onToggle={onToggleApplyToAll}
              />
            )}
            <button
              type="button"
              disabled={disabled || (safeFadeIn === 0 && safeFadeOut === 0)}
              onClick={() => onFadeChange(0, 0, true)}
              className="relative h-8 px-3 rounded-[10px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text)] disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
            >
              Reset
            </button>
          </div>
        </div>

        <div className="space-y-2 pt-1">
          <div className="flex items-center gap-3 min-h-[44px]">
            <span className="w-[62px] text-[12.5px] font-medium text-[var(--jx-text)] shrink-0">
              Fade in
            </span>
            <TrackSlider
              min={0}
              max={VOICE_FADE_MAX_SEC}
              step={VOICE_FADE_STEP_SEC}
              value={safeFadeIn}
              disabled={disabled}
              ariaLabel="Voice fade in"
              floatingLabel={fadeInLabel}
              onChangeValue={(v) => onFadeChange(clampFadeSec(v), safeFadeOut, false)}
              onCommitValue={(v) => onFadeChange(clampFadeSec(v), safeFadeOut, true)}
            />
            <span className="w-14 text-right text-[13px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
              {fadeInLabel}
            </span>
          </div>

          <div className="flex items-center gap-3 min-h-[44px]">
            <span className="w-[62px] text-[12.5px] font-medium text-[var(--jx-text)] shrink-0">
              Fade out
            </span>
            <TrackSlider
              min={0}
              max={VOICE_FADE_MAX_SEC}
              step={VOICE_FADE_STEP_SEC}
              value={safeFadeOut}
              disabled={disabled}
              ariaLabel="Voice fade out"
              floatingLabel={fadeOutLabel}
              onChangeValue={(v) => onFadeChange(safeFadeIn, clampFadeSec(v), false)}
              onCommitValue={(v) => onFadeChange(safeFadeIn, clampFadeSec(v), true)}
            />
            <span className="w-14 text-right text-[13px] font-semibold text-[var(--jx-text)] font-mono tabular-nums shrink-0">
              {fadeOutLabel}
            </span>
          </div>
        </div>

        {fadesOverlap && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[10px] bg-[#E3A63F]/10 border border-[#E3A63F]/25 px-3 py-2 text-[12px] text-[#E3A63F]"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="leading-snug">
              The two fades overlap, so the voice never reaches full volume.
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Voice sync"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-4 pt-1.5 pb-3 overflow-y-auto max-h-[224px] space-y-2"
    >
      <div className="h-9 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <h3 className="text-[13px] font-semibold text-[var(--jx-text)]">Sync</h3>
          <span className="text-[13px] font-semibold text-[var(--jx-text)] font-mono tabular-nums">
            {formatSignedSeconds(safeOffset)}
          </span>
        </div>
        <button
          type="button"
          disabled={disabled || Math.abs(safeOffset) < 0.005}
          onClick={() => onChange(0, safeGain, true)}
          className="relative h-8 px-3 rounded-[10px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-text)] disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] before:content-[''] before:absolute before:-inset-y-1.5 before:inset-x-0"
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

        <TrackSlider
          min={VOICE_OFFSET_MIN}
          max={VOICE_OFFSET_MAX}
          step={VOICE_OFFSET_STEP}
          value={safeOffset}
          disabled={disabled}
          ariaLabel="Voice sync offset"
          defaultTickPct={50}
          onChangeValue={(v) => onChange(clampVoiceOffset(v), safeGain, false)}
          onCommitValue={(v) => onChange(clampVoiceOffset(v), safeGain, true)}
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
          className="flex items-start gap-2 rounded-[10px] bg-[#E3A63F]/10 border border-[#E3A63F]/25 px-3 py-2 text-[12px] text-[#E3A63F]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <p className="leading-snug">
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
